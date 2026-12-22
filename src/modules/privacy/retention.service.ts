import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, isNotNull, lt, or } from 'drizzle-orm';
import type { Clock } from '../../common/clock.js';
import { CLOCK, DB } from '../../common/tokens.js';
import { RULES } from '../../config/config.js';
import type { Db } from '../../infra/db/db.js';
import { adminAuditLog, authSessions, otpRequests, siteEvents, telegramLessonMessages, userConsents, users } from '../../infra/db/schema.js';

const DAY = 86_400_000;
const R = RULES.retention;

/**
 * Deletes journal rows whose keeping period is over (lawyer task Б6; periods in RULES.retention):
 * consent journal 3 years after the account was anonymised, admin log 3 years per entry,
 * code journal 90 days, ended sessions 30 days. Lesson recordings and webhook events have their own jobs.
 */
@Injectable()
export class RetentionService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async purge() {
    const now = this.clock.now().getTime();
    const ago = (days: number) => new Date(now - days * DAY);
    const deletedLongAgo = this.db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.status, 'deleted'), lt(users.deletedAt, ago(R.consentYearsAfterDeletion * 365))));
    const consents = await this.db.delete(userConsents).where(inArray(userConsents.userId, deletedLongAgo)).returning({ id: userConsents.id });
    const adminLog = await this.db.delete(adminAuditLog).where(lt(adminAuditLog.createdAt, ago(R.adminLogYears * 365))).returning({ id: adminAuditLog.id });
    const codes = await this.db.delete(otpRequests).where(lt(otpRequests.createdAt, ago(R.otpDays))).returning({ id: otpRequests.id });
    const cutoff = ago(R.endedSessionDays);
    const sessions = await this.db
      .delete(authSessions)
      .where(or(lt(authSessions.expiresAt, cutoff), lt(authSessions.absoluteExpiresAt, cutoff), and(isNotNull(authSessions.revokedAt), lt(authSessions.revokedAt, cutoff))))
      .returning({ id: authSessions.id });
    const events = await this.db.delete(siteEvents).where(lt(siteEvents.createdAt, ago(R.siteEventsDays))).returning({ id: siteEvents.id });
    // Numbers of old bot messages: no use once the lesson is long over (a lesson is booked at most 60 days ahead).
    await this.db.delete(telegramLessonMessages).where(lt(telegramLessonMessages.updatedAt, ago(90)));
    return { consents: consents.length, adminLog: adminLog.length, codes: codes.length, sessions: sessions.length, siteEvents: events.length };
  }
}
