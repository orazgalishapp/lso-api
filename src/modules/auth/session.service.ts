import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, gt, isNull, ne } from 'drizzle-orm';
import type { CookieOptions, Response } from 'express';
import { type AppConfig, RULES } from '../../config/config.js';
import type { Clock } from '../../common/clock.js';
import type { AuthContext } from '../../common/http.js';
import { describeDevice, maskIp } from '../../common/device.js';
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
    return {
      userId: session.userId,
      sessionId: session.id,
      kind: session.kind === 'impersonation' ? 'impersonation' : 'user',
      userStatus: row.userStatus === 'deleting' ? 'deleting' : 'active',
    };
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

  /** Conditions for "a live session of this user that they can see and manage". */
  private liveOwn(userId: string) {
    const now = this.clock.now();
    return and(
      eq(authSessions.userId, userId),
      eq(authSessions.kind, 'user'),
      isNull(authSessions.revokedAt),
      gt(authSessions.expiresAt, now),
      gt(authSessions.absoluteExpiresAt, now),
    );
  }

  /** "Active sessions" screen: the user's live sessions, most recently used first. */
  async listActive(userId: string, currentSessionId: string) {
    const rows = await this.db
      .select()
      .from(authSessions)
      .where(this.liveOwn(userId))
      .orderBy(desc(authSessions.lastSeenAt));
    return rows.map((s) => ({
      id: s.id,
      current: s.id === currentSessionId,
      device: describeDevice(s.userAgent),
      ipMasked: maskIp(s.ip),
      createdAt: s.createdAt.toISOString(),
      lastSeenAt: s.lastSeenAt.toISOString(),
    }));
  }

  /** End one of the user's own sessions. Returns false if there is no such live session. */
  async revokeOwn(userId: string, sessionId: string) {
    const ended = await this.db
      .update(authSessions)
      .set({ revokedAt: this.clock.now() })
      .where(and(this.liveOwn(userId), eq(authSessions.id, sessionId)))
      .returning({ id: authSessions.id });
    return ended.length > 0;
  }

  /** "Log out everywhere": end every live session except the current one. */
  async revokeOthers(userId: string, currentSessionId: string) {
    const ended = await this.db
      .update(authSessions)
      .set({ revokedAt: this.clock.now() })
      .where(and(this.liveOwn(userId), ne(authSessions.id, currentSessionId)))
      .returning({ id: authSessions.id });
    return ended.length;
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
