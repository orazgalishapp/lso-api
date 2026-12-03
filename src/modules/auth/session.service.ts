import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import type { CookieOptions, Response } from 'express';
import { type AppConfig, RULES } from '../../config/config.js';
import type { Clock } from '../../common/clock.js';
import type { AuthContext } from '../../common/http.js';
import { randomToken, sha256 } from '../../common/text.js';
import { CLOCK, CONFIG, DB } from '../../common/tokens.js';
import type { Db, DbOrTx } from '../../infra/db/db.js';
import { authSessions, users } from '../../infra/db/schema.js';

export const SESSION_COOKIE = 'lso_session';
const DAY = 24 * 60 * 60 * 1000;

/**
 * Opaque session tokens in an HttpOnly cookie; only the SHA-256 is stored.
 * 60 days sliding, 180 days absolute; staff sessions 12 hours fixed.
 */
@Injectable()
export class SessionService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async create(
    userId: string,
    opts: { staff: boolean; ip: string | null; userAgent: string | null },
    res: Response,
    tx: DbOrTx = this.db,
  ) {
    const now = this.clock.now();
    const token = randomToken();
    const expiresAt = opts.staff
      ? new Date(now.getTime() + RULES.session.adminHours * 3600 * 1000)
      : new Date(now.getTime() + RULES.session.slidingDays * DAY);
    const absoluteExpiresAt = opts.staff ? expiresAt : new Date(now.getTime() + RULES.session.absoluteDays * DAY);
    await tx.insert(authSessions).values({
      userId,
      tokenHash: sha256(token),
      expiresAt,
      absoluteExpiresAt,
      lastSeenAt: now,
      ip: opts.ip,
      userAgent: opts.userAgent,
    });
    await tx.update(users).set({ lastLoginAt: now }).where(eq(users.id, userId));
    this.setCookie(res, token, expiresAt);
  }

  /** Resolve a cookie token; slides the expiry at most once an hour. */
  async resolve(token: string | undefined, res: Response): Promise<AuthContext | null> {
    if (!token || token.length > 100) return null;
    const [row] = await this.db
      .select({ session: authSessions, userStatus: users.status })
      .from(authSessions)
      .innerJoin(users, eq(users.id, authSessions.userId))
      .where(eq(authSessions.tokenHash, sha256(token)));
    if (!row) return null;
    const { session } = row;
    const now = this.clock.now();
    if (session.revokedAt || session.expiresAt <= now || session.absoluteExpiresAt <= now) return null;
    if (row.userStatus === 'blocked' || row.userStatus === 'deleted') return null;

    const isStaffSession = session.expiresAt.getTime() === session.absoluteExpiresAt.getTime();
    if (!isStaffSession && now.getTime() - session.lastSeenAt.getTime() > RULES.session.touchEverySec * 1000) {
      const expiresAt = new Date(Math.min(now.getTime() + RULES.session.slidingDays * DAY, session.absoluteExpiresAt.getTime()));
      await this.db.update(authSessions).set({ lastSeenAt: now, expiresAt }).where(eq(authSessions.id, session.id));
      this.setCookie(res, token, expiresAt);
    }
    return { userId: session.userId, sessionId: session.id, kind: session.kind === 'impersonation' ? 'impersonation' : 'user' };
  }

  async revoke(sessionId: string, res?: Response) {
    await this.db.update(authSessions).set({ revokedAt: this.clock.now() }).where(eq(authSessions.id, sessionId));
    if (res) this.clearCookie(res);
  }

  async revokeAllForUser(userId: string, tx: DbOrTx = this.db) {
    await tx
      .update(authSessions)
      .set({ revokedAt: this.clock.now() })
      .where(and(eq(authSessions.userId, userId), isNull(authSessions.revokedAt)));
  }

  private cookieOptions(): CookieOptions {
    return { httpOnly: true, secure: this.config.SESSION_COOKIE_SECURE, sameSite: 'lax', path: '/' };
  }

  private setCookie(res: Response, token: string, expiresAt: Date) {
    res.cookie(SESSION_COOKIE, token, {
      ...this.cookieOptions(),
      maxAge: Math.max(0, expiresAt.getTime() - this.clock.now().getTime()),
    });
  }

  clearCookie(res: Response) {
    res.clearCookie(SESSION_COOKIE, this.cookieOptions());
  }
}
