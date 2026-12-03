import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, lte } from 'drizzle-orm';
import type { Response } from 'express';
import { RULES } from '../../config/config.js';
import type { Clock } from '../../common/clock.js';
import { ApiError } from '../../common/errors.js';
import { localDate } from '../../common/text.js';
import { CLOCK, DB, EMAIL_SENDER } from '../../common/tokens.js';
import type { Db } from '../../infra/db/db.js';
import { authSessions, dataRequests, otpRequests, studentProfiles, tutorProfiles, userRoles, users } from '../../infra/db/schema.js';
import { type EmailSender, type Lang, texts } from '../../infra/messaging/senders.js';
import { SessionService } from '../auth/session.service.js';
import { ReauthService } from './reauth.service.js';

const DAY = 24 * 60 * 60 * 1000;

/**
 * Account deletion (vault: «02 Аккаунты и вход», section 8):
 * request → status `deleting`, all sessions end → 30 days to restore → the job anonymises the account.
 */
@Injectable()
export class AccountDeletionService {
  private readonly log = new Logger('AccountDeletion');

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(EMAIL_SENDER) private readonly email: EmailSender,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(ReauthService) private readonly reauth: ReauthService,
  ) {}

  async request(userId: string, sessionId: string, res: Response) {
    await this.reauth.require(sessionId);
    const now = this.clock.now();
    const scheduledAt = new Date(now.getTime() + RULES.deletionGraceDays * DAY);
    const user = await this.db.transaction(async (tx) => {
      const [u] = await tx.select().from(users).where(eq(users.id, userId)).for('update');
      if (!u || u.status !== 'active') throw new ApiError(403, 'forbidden', 'Account cannot be deleted in this state');
      // TODO(tutors/billing): refuse while a tutor has unpaid earnings or future lessons (spec, section 8.5).
      await tx.update(users).set({ status: 'deleting', deletionScheduledAt: scheduledAt, updatedAt: now }).where(eq(users.id, userId));
      await tx.insert(dataRequests).values({ userId, kind: 'delete', status: 'scheduled', scheduledFor: scheduledAt, createdAt: now, updatedAt: now });
      await this.sessions.revokeAllForUser(userId, tx);
      return u;
    });
    await this.reauth.consume(sessionId);
    this.sessions.clearCookie(res);
    if (user.email) {
      const lang = user.uiLang as Lang;
      const date = localDate(scheduledAt, RULES.timezone);
      await this.email.send({ to: user.email, subject: texts.emailDeletionScheduledSubject(lang), text: texts.emailDeletionScheduled(lang, date) });
    }
    return { status: 'deleting' as const, scheduledAt: scheduledAt.toISOString() };
  }

  async cancel(userId: string) {
    const now = this.clock.now();
    await this.db.transaction(async (tx) => {
      const [u] = await tx.select().from(users).where(eq(users.id, userId)).for('update');
      if (!u || u.status !== 'deleting') throw new ApiError(404, 'not_found', 'No deletion to cancel');
      await tx.update(users).set({ status: 'active', deletionScheduledAt: null, updatedAt: now }).where(eq(users.id, userId));
      await tx
        .update(dataRequests)
        .set({ status: 'cancelled', updatedAt: now })
        .where(and(eq(dataRequests.userId, userId), eq(dataRequests.kind, 'delete'), eq(dataRequests.status, 'scheduled')));
    });
    return { status: 'active' as const };
  }

  /**
   * Background job: anonymise accounts whose 30 days are over. Safe to run often and in parallel
   * (each account is locked and re-checked). Returns how many accounts were processed.
   */
  async purgeDue(limit = 100): Promise<number> {
    const now = this.clock.now();
    const due = await this.db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.status, 'deleting'), lte(users.deletionScheduledAt, now)))
      .limit(limit);
    let done = 0;
    for (const { id } of due) {
      try {
        if (await this.purgeOne(id, now)) done += 1;
      } catch (err) {
        this.log.error(`purge failed for one account: ${(err as Error).message}`); // id only in DB, not in logs
      }
    }
    return done;
  }

  /**
   * What is removed and what is kept is listed in the vault (section 8.4). Today the account has:
   * profile → removed; roles, student/tutor profiles, sessions → removed; code journal → unlinked;
   * consent journal → kept (lawyer sets the period). Later modules add their own steps here
   * (AI dialogs, words, messages → "Сообщение удалено", payments → anonymised, not removed).
   */
  private async purgeOne(userId: string, now: Date) {
    return this.db.transaction(async (tx) => {
      const [u] = await tx.select().from(users).where(eq(users.id, userId)).for('update');
      if (!u || u.status !== 'deleting' || !u.deletionScheduledAt || u.deletionScheduledAt > now) return false;
      await tx.delete(authSessions).where(eq(authSessions.userId, userId));
      await tx.delete(studentProfiles).where(eq(studentProfiles.userId, userId));
      await tx.delete(tutorProfiles).where(eq(tutorProfiles.userId, userId));
      await tx.delete(userRoles).where(eq(userRoles.userId, userId));
      await tx.update(otpRequests).set({ userId: null }).where(eq(otpRequests.userId, userId));
      await tx
        .update(users)
        .set({
          status: 'deleted',
          phoneE164: null,
          phoneVerifiedAt: null,
          email: null,
          emailVerifiedAt: null,
          passwordHash: null,
          birthDate: null,
          displayName: 'deleted',
          signupSource: null,
          blockedReason: null,
          lastLoginAt: null,
          aiPseudonym: randomUUID(), // old AI logs can no longer be linked to this row
          deletionScheduledAt: null,
          deletedAt: now,
          updatedAt: now,
        })
        .where(eq(users.id, userId));
      await tx
        .update(dataRequests)
        .set({ status: 'completed', completedAt: now, updatedAt: now })
        .where(and(eq(dataRequests.userId, userId), eq(dataRequests.kind, 'delete'), eq(dataRequests.status, 'scheduled')));
      return true;
    });
  }
}
