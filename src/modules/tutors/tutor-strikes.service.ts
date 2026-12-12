import { Inject, Injectable } from '@nestjs/common';
import { and, count, desc, eq, gt, inArray, or, sql } from 'drizzle-orm';
import type { Clock } from '../../common/clock.js';
import { CLOCK, DB } from '../../common/tokens.js';
import { RULES } from '../../config/config.js';
import type { Db } from '../../infra/db/db.js';
import { adminAuditLog, bookings, users } from '../../infra/db/schema.js';

const DAY = 86_400_000;
const S = RULES.tutorStrikes;

/** A tutor no-show, or a tutor's own cancellation less than RULES.lessons.freeCancelHours before the start. */
const strike = or(eq(bookings.status, 'no_show_tutor'), and(eq(bookings.status, 'cancelled_by_tutor'), eq(bookings.lateCancel, true)))!;

/**
 * Tutor reliability (lawyer task Б2, tutor offer п. 9.3). Counts strikes in the last 30 days; at the 3rd the admin
 * is told (a `tutor.strikes_alert` line in the admin log and on the overview; an email once notifications exist).
 * Never switches a tutor off: the admin decides.
 */
@Injectable()
export class TutorStrikesService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private since() {
    return new Date(this.clock.now().getTime() - S.windowDays * DAY);
  }

  /** Strikes per tutor in the window, only tutors with at least `min`. */
  async counts(min = 1, tutorIds?: string[]): Promise<Map<string, number>> {
    const rows = await this.db
      .select({ tutorId: bookings.tutorId, n: count() })
      .from(bookings)
      .where(and(strike, gt(bookings.startsAt, this.since()), tutorIds ? inArray(bookings.tutorId, tutorIds) : undefined))
      .groupBy(bookings.tutorId)
      .having(sql`count(*) >= ${min}`);
    return new Map(rows.map((r) => [r.tutorId, Number(r.n)]));
  }

  /** Tutors at or over the alert level, for the admin overview. */
  async alerts() {
    const map = await this.counts(S.alertAt);
    if (!map.size) return [];
    const names = await this.db.select({ id: users.id, displayName: users.displayName }).from(users).where(inArray(users.id, [...map.keys()]));
    return names.map((u) => ({ tutor: { id: u.id, displayName: u.displayName }, strikes: map.get(u.id)!, windowDays: S.windowDays })).sort((a, b) => b.strikes - a.strikes);
  }

  /**
   * After a new strike: if the tutor has reached the alert level and was not reported in this window, writes the alert.
   * Returns the strike count when an alert was written (so the caller can email the admin), else null.
   */
  async check(tutorId: string): Promise<number | null> {
    const n = (await this.counts(1, [tutorId])).get(tutorId) ?? 0;
    if (n < S.alertAt) return null;
    const [recent] = await this.db
      .select({ id: adminAuditLog.id })
      .from(adminAuditLog)
      .where(and(eq(adminAuditLog.action, 'tutor.strikes_alert'), eq(adminAuditLog.targetUserId, tutorId), gt(adminAuditLog.createdAt, this.since())))
      .orderBy(desc(adminAuditLog.createdAt))
      .limit(1);
    if (recent) return null;
    await this.db.insert(adminAuditLog).values({
      adminId: null,
      action: 'tutor.strikes_alert',
      targetUserId: tutorId,
      details: { strikes: n, windowDays: S.windowDays },
      createdAt: this.clock.now(),
    });
    return n;
  }
}
