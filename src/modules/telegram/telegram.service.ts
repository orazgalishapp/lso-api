import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, asc, eq, gt, inArray, not, like, or } from 'drizzle-orm';
import { z } from 'zod';
import type { Clock } from '../../common/clock.js';
import { ApiError } from '../../common/errors.js';
import { RateLimitService } from '../../common/rate-limit.service.js';
import { CLOCK, CONFIG, DB, KV, TELEGRAM } from '../../common/tokens.js';
import { type AppConfig, RULES } from '../../config/config.js';
import type { Db, DbOrTx } from '../../infra/db/db.js';
import { bookings, studentProfiles, telegramLinks, tutorProfiles, userConsents, userRoles, users } from '../../infra/db/schema.js';
import type { Kv } from '../../infra/kv/kv.js';
import type { Lang } from '../../infra/messaging/senders.js';
import { type TelegramClient, TelegramError, type TgButton, type TgKeyboard, type TgUpdate } from '../../infra/telegram/telegram-client.js';
import { LegalService } from '../legal/legal.service.js';
import { localWhen } from '../notifications/when.js';
import { BOT, studentCard, tutorCard } from './telegram.texts.js';

export const CONSENT_KIND = 'telegram_link';
export const linkSchema = z.strictObject({ consentVersion: z.string().min(1).max(40) });

type User = typeof users.$inferSelect;
type Link = typeof telegramLinks.$inferSelect;
const firstName = (s: string) => s.trim().split(/\s+/)[0] ?? '';
const linkKey = (code: string) => `tg:link:${createHash('sha256').update(code).digest('hex')}`;

/**
 * The UiLearn Telegram bot: one bot for students and teachers, linked from the website settings. It shows a small profile
 * card and the next lessons, and delivers the lesson messages (email when Telegram did not work).
 * Telegram's servers are abroad: only the first name, the learning profile, lesson times and links go there, and only
 * while the person's `telegram_link` consent stands. What people write to the bot is not stored or logged.
 */
@Injectable()
export class TelegramService {
  private readonly log = new Logger('Telegram');

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(KV) private readonly kv: Kv,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(TELEGRAM) private readonly tg: TelegramClient | null,
    @Inject(LegalService) private readonly legal: LegalService,
    @Inject(RateLimitService) private readonly limits: RateLimitService,
  ) {}

  // ------------------------------------------------------------ website

  async status(userId: string) {
    const link = await this.linkOf(userId);
    const [doc] = await this.legal.current([CONSENT_KIND]);
    return {
      available: this.tg !== null && doc !== undefined,
      botUsername: this.config.TELEGRAM_BOT_USERNAME,
      linked: link !== null,
      blocked: link?.blockedAt != null,
      notifications: link?.notifications ?? true,
      linkedAt: link?.linkedAt.toISOString() ?? null,
      consent: doc ? { version: doc.version, title: doc.title, url: doc.url } : null,
    };
  }

  /** Writes down the consent and gives a one-time link that opens the bot. */
  async startLink(userId: string, consentVersion: string, meta: { ip: string | null; userAgent: string | null }) {
    if (!this.tg) throw new ApiError(503, 'service_unavailable', 'Telegram is not connected');
    await this.limits.hit([{ key: `tglink:${userId}`, max: RULES.telegram.linksPerHour, windowSec: 3600 }]);
    const docs = await this.legal.resolveAccepted([{ kind: CONSENT_KIND, version: consentVersion }], [CONSENT_KIND], 'consentVersion');
    await this.legal.record(this.db, userId, docs, { source: 'telegram', ...meta });
    const code = randomBytes(24).toString('base64url');
    await this.kv.set(linkKey(code), userId, RULES.telegram.linkTtlSec);
    return {
      url: `https://t.me/${this.config.TELEGRAM_BOT_USERNAME}?start=${code}`,
      expiresAt: new Date(this.clock.now().getTime() + RULES.telegram.linkTtlSec * 1000).toISOString(),
    };
  }

  /** Forgets the Telegram chat and writes down that the consent is withdrawn. */
  async unlink(userId: string, meta: { ip: string | null; userAgent: string | null } = { ip: null, userAgent: null }) {
    const answer = (await this.legal.answers(userId, [CONSENT_KIND])).get(CONSENT_KIND);
    await this.db.transaction(async (tx) => {
      await this.forget(userId, tx);
      if (answer?.granted) await tx.insert(userConsents).values({ userId, documentId: answer.doc.id, granted: false, source: 'telegram', ...meta });
    });
  }

  async forget(userId: string, tx: DbOrTx = this.db) {
    await tx.delete(telegramLinks).where(eq(telegramLinks.userId, userId));
  }

  // ------------------------------------------------------------ notifications

  /** Sends one message to a linked person. False = not delivered, so the caller sends the email. Never throws. */
  async notify(userId: string, text: string, link: { url: string; join: boolean }): Promise<boolean> {
    if (!this.tg) return false;
    try {
      const l = await this.linkOf(userId);
      if (!l || !l.notifications || l.blockedAt) return false;
      const [u] = await this.db.select().from(users).where(eq(users.id, userId));
      if (!u || u.status !== 'active' || !(await this.legal.granted(userId, CONSENT_KIND))) return false;
      const t = BOT[u.uiLang as Lang];
      await this.tg.send(l.chatId, text, [[{ text: link.join ? t.join : t.open, url: link.url }]]);
      return true;
    } catch (err) {
      if (err instanceof TelegramError && err.unreachable) {
        await this.db.update(telegramLinks).set({ blockedAt: this.clock.now(), updatedAt: this.clock.now() }).where(eq(telegramLinks.userId, userId));
      } else this.log.warn(`message not delivered, email instead: ${(err as Error).message}`);
      return false;
    }
  }

  // ------------------------------------------------------------ bot

  /** One update from Telegram. Only private chats; messages in groups are ignored. */
  async onUpdate(u: TgUpdate): Promise<void> {
    if (!this.tg) return;
    const message = u.message ?? u.callback_query?.message;
    if (!message || message.chat.type !== 'private') return;
    const chatId = String(message.chat.id);
    if ((await this.limits.count({ key: `tgchat:${chatId}`, max: RULES.telegram.perChatPerMinute, windowSec: 60 })) > RULES.telegram.perChatPerMinute) return;
    // Telegram shows a spinner on the button until it gets an answer.
    if (u.callback_query) await this.tg.answerCallback(u.callback_query.id).catch(() => undefined);

    const phoneLang: Lang = (u.message?.from ?? u.callback_query?.from)?.language_code === 'kk' ? 'kk' : 'ru';
    const reply = (text: string, keyboard?: TgKeyboard) =>
      u.callback_query ? this.tg!.edit(chatId, message.message_id, text, keyboard) : this.tg!.send(chatId, text, keyboard);

    const [command, arg] = (u.message?.text ?? '').trim().split(/\s+/);
    if (command === '/start' && arg) {
      const user = await this.finishLink(chatId, arg);
      if (!user) return reply(BOT[phoneLang].badLink, [[this.settingsButton(phoneLang)]]);
      const lang = user.uiLang as Lang;
      await reply(BOT[lang].linked(firstName(user.displayName)));
      const p = await this.profile(user);
      return this.tg.send(chatId, p.text, [...p.buttons, ...this.menu(lang, true)]);
    }

    const known = await this.userOf(chatId);
    if (!known) return reply(BOT[phoneLang].connect, [[this.settingsButton(phoneLang)]]);
    const { user } = known;
    const lang = user.uiLang as Lang;
    const t = BOT[lang];
    let link = known.link;
    if (link.blockedAt) link = await this.patch(link, { blockedAt: null });
    const back: TgButton[] = [{ text: t.back, data: 'menu' }];

    switch (u.callback_query?.data ?? command) {
      case 'profile':
      case '/profile': {
        const p = await this.profile(user);
        return reply(p.text, [...p.buttons, back]);
      }
      case 'lessons':
      case '/lessons': {
        const l = await this.lessons(user);
        return reply(l.text, [...l.buttons, back]);
      }
      case 'notify':
        link = await this.patch(link, { notifications: !link.notifications });
        return reply(t.menu, this.menu(lang, link.notifications));
      case 'stop':
      case '/stop':
        return reply(t.askDisconnect, [[{ text: t.yesDisconnect, data: 'stop!' }], back]);
      case 'stop!':
        await this.unlink(user.id);
        return reply(t.disconnected);
      default:
        return reply(t.menu, this.menu(lang, link.notifications));
    }
  }

  private async finishLink(chatId: string, code: string): Promise<User | null> {
    if (!/^[\w-]{20,64}$/.test(code)) return null;
    const userId = await this.kv.get(linkKey(code));
    if (!userId) return null;
    await this.kv.del(linkKey(code)); // works once
    const [user] = await this.db.select().from(users).where(eq(users.id, userId));
    if (!user || user.status !== 'active' || !(await this.legal.granted(userId, CONSENT_KIND))) return null;
    const now = this.clock.now();
    await this.db.transaction(async (tx) => {
      // One Telegram for one account, both ways: the newest link wins.
      await tx.delete(telegramLinks).where(or(eq(telegramLinks.chatId, chatId), eq(telegramLinks.userId, userId)));
      await tx.insert(telegramLinks).values({ userId, chatId, linkedAt: now, createdAt: now, updatedAt: now });
    });
    return user;
  }

  /** The person behind a chat, only while the account is active and the consent stands. */
  private async userOf(chatId: string): Promise<{ user: User; link: Link } | null> {
    const [r] = await this.db
      .select({ user: users, link: telegramLinks })
      .from(telegramLinks)
      .innerJoin(users, eq(users.id, telegramLinks.userId))
      .where(and(eq(telegramLinks.chatId, chatId), eq(users.status, 'active')));
    return r && (await this.legal.granted(r.user.id, CONSENT_KIND)) ? r : null;
  }

  private async linkOf(userId: string): Promise<Link | null> {
    const [l] = await this.db.select().from(telegramLinks).where(eq(telegramLinks.userId, userId));
    return l ?? null;
  }

  private async patch(link: Link, set: Partial<Pick<Link, 'notifications' | 'blockedAt'>>): Promise<Link> {
    await this.db.update(telegramLinks).set({ ...set, updatedAt: this.clock.now() }).where(eq(telegramLinks.userId, link.userId));
    return { ...link, ...set };
  }

  private url(lang: Lang, path: string) {
    return `${this.config.SITE_URL.replace(/\/$/, '')}/${lang}${path}`;
  }
  private settingsButton(lang: Lang): TgButton {
    return { text: BOT[lang].openSettings, url: this.url(lang, '/app/settings?tab=notifications') };
  }
  private menu(lang: Lang, notifications: boolean): TgKeyboard {
    const t = BOT[lang];
    return [
      [{ text: t.profile, data: 'profile' }, { text: t.lessons, data: 'lessons' }],
      [{ text: notifications ? t.notifyOn : t.notifyOff, data: 'notify' }],
      [{ text: t.disconnect, data: 'stop' }],
    ];
  }

  private async profile(user: User): Promise<{ text: string; buttons: TgKeyboard }> {
    const lang = user.uiLang as Lang;
    const t = BOT[lang];
    const [roles, [tutor], [student]] = await Promise.all([
      this.db.select({ role: userRoles.role }).from(userRoles).where(eq(userRoles.userId, user.id)),
      this.db.select().from(tutorProfiles).where(eq(tutorProfiles.userId, user.id)),
      this.db.select().from(studentProfiles).where(eq(studentProfiles.userId, user.id)),
    ]);
    const has = (role: string) => roles.some((r) => r.role === role);
    const name = firstName(user.displayName);
    const cards: string[] = [];
    const buttons: TgKeyboard = [];
    if (has('tutor') && tutor) {
      cards.push(tutorCard(lang, { ...tutor, name, certificates: tutor.certificates as Array<{ name: string; detail?: string }> }));
      buttons.push([{ text: t.edit, url: this.url(lang, '/app/lessons/profile') }]);
    } else if (has('student')) {
      cards.push(studentCard(lang, { name, level: student?.level ?? null, explainLang: student?.explainLang ?? lang, spokenLanguages: student?.spokenLanguages ?? [] }));
      if (!student?.level) buttons.push([{ text: t.takeTest, url: this.url(lang, '/app/test') }]);
      buttons.push([{ text: t.edit, url: this.url(lang, '/app/settings?tab=profile') }]);
    }
    return { text: cards.join('\n\n') || t.noCard, buttons };
  }

  private async lessons(user: User): Promise<{ text: string; buttons: TgKeyboard }> {
    const lang = user.uiLang as Lang;
    const t = BOT[lang];
    const now = this.clock.now();
    const rows = await this.db
      .select()
      .from(bookings)
      .where(
        and(
          or(eq(bookings.studentId, user.id), eq(bookings.tutorId, user.id)),
          inArray(bookings.status, ['booked', 'in_progress']),
          gt(bookings.endsAt, now),
          not(like(bookings.roomName, 'lesson\\_test\\_%')),
        ),
      )
      .orderBy(asc(bookings.startsAt))
      .limit(RULES.telegram.lessonsShown);
    const all: TgButton[] = [{ text: t.allLessons, url: this.url(lang, '/app/lessons') }];
    const next = rows[0];
    if (!next) return { text: t.noLessons, buttons: [all] };
    const others = await this.db
      .select({ id: users.id, displayName: users.displayName })
      .from(users)
      .where(inArray(users.id, rows.map((b) => (b.studentId === user.id ? b.tutorId : b.studentId))));
    const nameOf = new Map(others.map((o) => [o.id, firstName(o.displayName)]));
    const lines = rows.map((b) => t.lessonWith(localWhen(b.startsAt), nameOf.get(b.studentId === user.id ? b.tutorId : b.studentId) ?? ''));
    const room = next.tutorId === user.id ? `/tutor/room/${next.id}` : `/app/room/${next.id}/check`;
    return { text: [t.lessonsTitle, ...lines].join('\n'), buttons: [[{ text: t.enter(localWhen(next.startsAt)), url: this.url(lang, room) }], all] };
  }
}
