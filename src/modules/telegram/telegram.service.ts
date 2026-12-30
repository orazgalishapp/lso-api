import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, or } from 'drizzle-orm';
import { z } from 'zod';
import type { Clock } from '../../common/clock.js';
import { ApiError } from '../../common/errors.js';
import { hasContact } from '../../common/text.js';
import { RateLimitService } from '../../common/rate-limit.service.js';
import { CLOCK, CONFIG, DB, KV, TELEGRAM } from '../../common/tokens.js';
import { type AppConfig, RULES } from '../../config/config.js';
import type { Db, DbOrTx } from '../../infra/db/db.js';
import { studentProfiles, telegramLessonMessages, telegramLinks, tutorProfiles, userConsents, userRoles, users } from '../../infra/db/schema.js';
import type { Kv } from '../../infra/kv/kv.js';
import type { Lang } from '../../infra/messaging/senders.js';
import { type TelegramClient, TelegramError, type TgButton, type TgKeyboard, type TgSendOptions, type TgUpdate } from '../../infra/telegram/telegram-client.js';
import { LegalService } from '../legal/legal.service.js';
import { TelegramDeskService } from './telegram-desk.service.js';
import type { Screen } from './telegram-cards.js';
import { BOT, esc, studentCard, tutorCard } from './telegram.texts.js';

export const CONSENT_KIND = 'telegram_link';
export const linkSchema = z.strictObject({ consentVersion: z.string().min(1).max(40) });

type User = typeof users.$inferSelect;
type Link = typeof telegramLinks.$inferSelect;
const firstName = (s: string) => s.trim().split(/\s+/)[0] ?? '';
const linkKey = (code: string) => `tg:link:${createHash('sha256').update(code).digest('hex')}`;

/**
 * The UiLearn Telegram bot: one bot for students and teachers, linked from the website settings. It shows a small profile
 * card and the lesson desk (telegram-desk.service.ts), and delivers the lesson messages (email when Telegram did not work).
 * Telegram's servers are abroad: only the first name, the learning profile, lesson times and links go there, and only
 * while the person's `telegram_link` consent stands. Messages between a student and their tutor (`write`) go through the bot
 * without contacts. What people write to the bot is not stored or logged.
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
    @Inject(TelegramDeskService) private readonly desk: TelegramDeskService,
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
    await tx.delete(telegramLessonMessages).where(eq(telegramLessonMessages.userId, userId));
    await tx.delete(telegramLinks).where(eq(telegramLinks.userId, userId));
  }

  /** Whose linked Telegram this is (sign-in from the lesson button). */
  async personOf(telegramId: string): Promise<User | null> {
    return this.tg ? ((await this.userOf(telegramId))?.user ?? null) : null;
  }

  // ------------------------------------------------------------ notifications

  /** Sends one message to a linked person. False = not delivered, so the caller sends the email. Never throws. */
  async notify(userId: string, message: Screen): Promise<boolean> {
    if (!this.tg) return false;
    try {
      const l = await this.linkOf(userId);
      if (!l || !l.notifications || l.blockedAt) return false;
      const [u] = await this.db.select().from(users).where(eq(users.id, userId));
      if (!u || u.status !== 'active' || !(await this.legal.granted(userId, CONSENT_KIND))) return false;
      const messageId = await this.tg.send(l.chatId, message.text, message.buttons, { effect: message.effect });
      if (message.lessonId) await this.replaceLesson(userId, l.chatId, message.lessonId, messageId);
      return true;
    } catch (err) {
      if (err instanceof TelegramError && err.unreachable) {
        await this.db.update(telegramLinks).set({ blockedAt: this.clock.now(), updatedAt: this.clock.now() }).where(eq(telegramLinks.userId, userId));
      } else this.log.warn(`message not delivered, email instead: ${(err as Error).message}`);
      return false;
    }
  }

  /** Has this person got a message about this lesson already? */
  async hasLessonMessage(userId: string, bookingId: string): Promise<boolean> {
    return (await this.lessonMessageOf(userId, bookingId)) !== null;
  }

  /** The lesson is cancelled or moved: its message, with the button into the room, goes away. */
  async dropLesson(userId: string, bookingId: string): Promise<void> {
    const old = await this.lessonMessageOf(userId, bookingId);
    const l = old && (await this.linkOf(userId));
    if (!old || !l) return;
    await this.db.delete(telegramLessonMessages).where(and(eq(telegramLessonMessages.userId, userId), eq(telegramLessonMessages.bookingId, bookingId)));
    await this.removeMessage(l.chatId, old.messageId, userId);
  }

  /** One message per lesson: the new one stays, the previous one is removed. Failures here never matter to the caller. */
  private async replaceLesson(userId: string, chatId: string, bookingId: string, messageId: number): Promise<void> {
    try {
      const old = await this.lessonMessageOf(userId, bookingId);
      const now = this.clock.now();
      await this.db
        .insert(telegramLessonMessages)
        .values({ userId, bookingId, messageId, createdAt: now, updatedAt: now })
        .onConflictDoUpdate({ target: [telegramLessonMessages.userId, telegramLessonMessages.bookingId], set: { messageId, updatedAt: now } });
      if (old && old.messageId !== messageId) await this.removeMessage(chatId, old.messageId, userId);
    } catch (err) {
      this.log.warn(`old lesson message stays: ${(err as Error).message}`);
    }
  }

  private async removeMessage(chatId: string, messageId: number, userId: string): Promise<void> {
    if (!this.tg) return;
    try {
      await this.tg.remove(chatId, messageId);
    } catch {
      // Older than 48 hours: Telegram refuses, so at least its buttons go.
      const [u] = await this.db.select({ lang: users.uiLang }).from(users).where(eq(users.id, userId));
      await this.tg.edit(chatId, messageId, BOT[(u?.lang ?? 'ru') as Lang].newerBelow).catch(() => undefined);
    }
  }

  private async lessonMessageOf(userId: string, bookingId: string) {
    const [m] = await this.db
      .select()
      .from(telegramLessonMessages)
      .where(and(eq(telegramLessonMessages.userId, userId), eq(telegramLessonMessages.bookingId, bookingId)));
    return m ?? null;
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
    const reply = async (text: string, keyboard?: TgKeyboard) => {
      if (u.callback_query) await this.tg!.edit(chatId, message.message_id, text, keyboard);
      else await this.tg!.send(chatId, text, keyboard);
    };

    const [command, arg] = (u.message?.text ?? '').trim().split(/\s+/);
    if (command === '/start' && arg) {
      const user = await this.finishLink(chatId, arg);
      if (!user) return reply(BOT[phoneLang].badLink, [[this.settingsButton(phoneLang)]]);
      const lang = user.uiLang as Lang;
      const hello: TgSendOptions = { photo: `${this.config.SITE_URL.replace(/\/$/, '')}/brand/telegram-banner.png` };
      await this.tg.send(chatId, BOT[lang].linked(esc(firstName(user.displayName))), undefined, hello);
      const m = await this.menu(user);
      await this.tg.send(chatId, m.text, m.buttons);
      return;
    }

    const known = await this.userOf(chatId);
    if (!known) return reply(BOT[phoneLang].connect, [[this.settingsButton(phoneLang)]]);
    const { user } = known;
    const lang = user.uiLang as Lang;
    const t = BOT[lang];
    let link = known.link;
    if (link.blockedAt) link = await this.patch(link, { blockedAt: null });
    const back: TgButton[] = [{ text: t.back, data: 'menu' }];

    // «Написать» / «Ответить», then the text itself. New messages only: the message being answered must stay readable.
    if (await this.write(user, lang, chatId, u)) return;

    // The lesson message turned into another screen: it is not the lesson's message any more, so nothing may delete it later.
    if (u.callback_query && !/^(y|lt|r):/.test(u.callback_query.data ?? '')) {
      await this.db.delete(telegramLessonMessages).where(and(eq(telegramLessonMessages.userId, user.id), eq(telegramLessonMessages.messageId, message.message_id)));
    }

    switch (u.callback_query?.data ?? command) {
      case 'profile':
      case '/profile': {
        const p = await this.profile(user);
        return reply(p.text, [...p.buttons, back]);
      }
      case 'notify':
        link = await this.patch(link, { notifications: !link.notifications });
        return this.settings(lang, link, reply, back);
      case 'settings':
        return this.settings(lang, link, reply, back);
      case 'stop':
      case '/stop':
        return reply(t.askDisconnect, [[{ text: t.yesDisconnect, data: 'stop!', style: 'danger' }], back]);
      case 'stop!':
        await this.unlink(user.id);
        return reply(t.disconnected);
      default: {
        const screen = await this.desk.open(user, u.callback_query?.data ?? command ?? '');
        if (!screen) {
          const m = await this.menu(user);
          return reply(m.text, m.buttons);
        }
        const buttons = screen.lessonId ? screen.buttons : [...screen.buttons, back];
        if (screen.effect) {
          // Animations play only on new messages: send one, and take away the message whose button was pressed.
          const id = await this.tg.send(chatId, screen.text, buttons, { effect: screen.effect });
          if (u.callback_query) await this.removeMessage(chatId, message.message_id, user.id);
          if (screen.lessonId) await this.replaceLesson(user.id, chatId, screen.lessonId, id);
          return;
        }
        return reply(screen.text, buttons);
      }
    }
  }

  // ------------------------------------------------------------ student ↔ tutor messages

  /**
   * The bot carries a text from a student to their tutor and back. Each side sees only the other's first name: no Telegram
   * name, phone or profile, because the bot sends a new message instead of forwarding. The text is not saved or logged.
   * True = this update was about writing.
   */
  private async write(user: User, lang: Lang, chatId: string, u: TgUpdate): Promise<boolean> {
    const t = BOT[lang];
    const T = RULES.telegram;
    const key = `tg:write:${user.id}`;
    const say = async (text: string, buttons?: TgKeyboard) => {
      await this.tg!.send(chatId, text, buttons);
      return true;
    };
    const data = u.callback_query?.data;
    if (data !== undefined) {
      // Any other button means the person changed their mind.
      const waiting = await this.kv.get(key);
      if (waiting) await this.kv.del(key);
      if (data === 'w!') return say(t.writeCancelled);
      if (!data.startsWith('w:')) return false;
      const to = (await this.desk.contacts(user.id)).find((p) => p.id === data.slice(2));
      if (!to) return say(t.errors.other!);
      if (!(await this.reachable(to.id))) return say(t.writeOff(esc(to.name)));
      await this.kv.set(key, to.id, T.writeTtlSec);
      return say(t.writeNow(esc(to.name)), [[{ text: t.writeCancel, data: 'w!' }]]);
    }

    const toId = await this.kv.get(key);
    if (!toId) return false;
    const text = u.message?.text?.trim();
    if (text?.startsWith('/')) {
      await this.kv.del(key);
      return false;
    }
    if (!text) return say(t.writeTextOnly);
    if (text.length > T.writeMaxChars) return say(t.writeLong(T.writeMaxChars));
    if (hasContact(text)) return say(t.writeNoContacts);
    const to = (await this.desk.contacts(user.id)).find((p) => p.id === toId);
    if (!to) {
      await this.kv.del(key);
      return say(t.errors.other!);
    }
    if ((await this.limits.count({ key: `tgwrite:${user.id}`, max: T.writesPerHour, windowSec: 3600 })) > T.writesPerHour) return say(t.errors.rate_limited!);
    await this.kv.del(key);
    const [other] = await this.db.select({ lang: users.uiLang }).from(users).where(eq(users.id, to.id));
    const theirs = BOT[(other?.lang ?? 'ru') as Lang];
    const sent = await this.notify(to.id, {
      text: `${theirs.writeFrom(esc(firstName(user.displayName)), !to.tutor)}\n<blockquote>${esc(text)}</blockquote>`,
      buttons: [[{ text: theirs.writeReply, data: `w:${user.id}`, style: 'primary' }]],
    });
    if (!sent) return say(t.writeOff(esc(to.name)));
    return say(t.writeSent(esc(to.name)), [[{ text: t.writeMore, data: `w:${to.id}` }, { text: t.back, data: 'menu' }]]);
  }

  /** Would a message reach this person in Telegram now? */
  private async reachable(userId: string): Promise<boolean> {
    const l = await this.linkOf(userId);
    return !!l && l.notifications && !l.blockedAt && (await this.legal.granted(userId, CONSENT_KIND));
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
      // Message numbers belong to the chat they were sent in.
      await tx.delete(telegramLessonMessages).where(eq(telegramLessonMessages.userId, userId));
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
  private async menu(user: User): Promise<Screen> {
    const t = BOT[user.uiLang as Lang];
    const m = await this.desk.menu(user);
    return { text: m.text, buttons: [...m.buttons, [{ text: t.profile, data: 'profile' }, { text: t.settings, data: 'settings' }]] };
  }

  private settings(lang: Lang, link: Link, reply: (text: string, keyboard?: TgKeyboard) => Promise<void>, back: TgButton[]) {
    const t = BOT[lang];
    return reply(`${t.settingsTitle}\n${link.notifications ? t.notifyIsOn : t.notifyIsOff}`, [
      [{ text: link.notifications ? t.turnOff : t.turnOn, data: 'notify', ...(link.notifications ? {} : { style: 'success' as const }) }],
      [{ text: t.disconnect, data: 'stop' }],
      back,
    ]);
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
}
