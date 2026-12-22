import { createHmac } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, or } from 'drizzle-orm';
import type { Response } from 'express';
import { z } from 'zod';
import type { Clock } from '../../common/clock.js';
import { type AppRequest, clientIp, userAgent } from '../../common/http.js';
import { ApiError } from '../../common/errors.js';
import { RateLimitService } from '../../common/rate-limit.service.js';
import { safeEqualHex, sha256 } from '../../common/text.js';
import { CLOCK, CONFIG, DB, KV } from '../../common/tokens.js';
import { type AppConfig, RULES } from '../../config/config.js';
import type { Db } from '../../infra/db/db.js';
import { bookings, userRoles } from '../../infra/db/schema.js';
import type { Kv } from '../../infra/kv/kv.js';
import { SESSION_COOKIE, SessionService } from '../auth/session.service.js';
import { roomPath } from './telegram-cards.js';
import { TelegramService } from './telegram.service.js';

const T = RULES.telegram;
/** What Telegram signs. Our own parameters in the address are not part of the signature. */
const SIGNED = ['auth_date', 'first_name', 'id', 'last_name', 'photo_url', 'username'] as const;
const target = z.object({ lesson: z.uuid(), as: z.enum(['tutor', 'student']), lang: z.enum(['ru', 'kk']) });

/**
 * «Войти на урок» in the bot. Telegram opens this address with signed proof of who pressed the button; the person whose
 * linked Telegram it is gets a session and lands in their lesson room. Anyone else, an old or repeated address, or a
 * press without the proof just goes to the room page, which asks to sign in as always.
 *
 * Only for students and tutors, only into a lesson of theirs that is still on, for 12 hours. An existing session on
 * the device is never replaced, so nobody can be switched to another account by a link.
 */
@Injectable()
export class TelegramLoginService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(KV) private readonly kv: Kv,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(RateLimitService) private readonly limits: RateLimitService,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(TelegramService) private readonly telegram: TelegramService,
  ) {}

  async enter(req: AppRequest, res: Response): Promise<string> {
    const site = this.config.SITE_URL.replace(/\/$/, '');
    const to = target.safeParse(req.query);
    if (!to.success) return `${site}/ru/app/lessons`;
    const { lesson, as, lang } = to.data;
    try {
      if (typeof req.query.hash === 'string') await this.signIn(req, res, lesson);
    } catch (err) {
      if (!(err instanceof ApiError)) throw err; // too many tries: the room page, without signing in
    }
    return site + roomPath(lang, as, lesson);
  }

  private async signIn(req: AppRequest, res: Response, lessonId: string): Promise<void> {
    await this.limits.hit([{ key: `tgenter:${clientIp(req)}`, max: T.entersPerHour, windowSec: 3600 }]);
    if (await this.sessions.resolve((req.cookies as Record<string, string> | undefined)?.[SESSION_COOKIE], res)) return;
    const telegramId = await this.verified(req.query as Record<string, unknown>);
    if (!telegramId) return;
    // In a private chat with the bot the chat's number is the person's number.
    const user = await this.telegram.personOf(telegramId);
    if (!user) return;
    const roles = await this.db.select({ role: userRoles.role }).from(userRoles).where(eq(userRoles.userId, user.id));
    if (!roles.length || roles.some((r) => r.role !== 'student' && r.role !== 'tutor')) return; // staff sign in on the site
    const [b] = await this.db
      .select({ endsAt: bookings.endsAt })
      .from(bookings)
      .where(and(eq(bookings.id, lessonId), or(eq(bookings.studentId, user.id), eq(bookings.tutorId, user.id)), inArray(bookings.status, ['booked', 'in_progress'])));
    if (!b || b.endsAt.getTime() + RULES.lessons.roomClosesAfterMin * 60_000 <= this.clock.now().getTime()) return;
    // `staff` = the short, fixed kind of session (12 hours); every lesson button gives a new one.
    await this.sessions.create(user.id, { staff: true, ip: clientIp(req), userAgent: userAgent(req) }, res);
  }

  /** https://core.telegram.org/widgets/login-legacy#checking-authorization, plus: fresh, and works once. */
  private async verified(q: Record<string, unknown>): Promise<string | null> {
    const token = this.config.TELEGRAM_BOT_TOKEN;
    const hash = q.hash;
    if (!token || typeof hash !== 'string' || !/^[0-9a-f]{64}$/.test(hash)) return null;
    const lines: string[] = [];
    for (const k of SIGNED) {
      if (q[k] === undefined) continue;
      if (typeof q[k] !== 'string') return null;
      lines.push(`${k}=${q[k]}`);
    }
    const key = Buffer.from(sha256(token), 'hex');
    if (!safeEqualHex(createHmac('sha256', key).update(lines.join('\n')).digest('hex'), hash)) return null;
    const age = this.clock.now().getTime() / 1000 - Number(q.auth_date);
    if (!(age >= -60 && age <= T.enterMaxAgeSec)) return null;
    if (!(await this.kv.setIfAbsent(`tgenter:used:${hash}`, '1', T.enterMaxAgeSec + 120))) return null;
    return typeof q.id === 'string' ? q.id : null;
  }
}
