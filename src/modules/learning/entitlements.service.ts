import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq } from 'drizzle-orm';
import type { Clock } from '../../common/clock.js';
import { ApiError } from '../../common/errors.js';
import { CLOCK, DB } from '../../common/tokens.js';
import type { Db } from '../../infra/db/db.js';
import { studentProfiles, tariffLimits, trialSettings, tutorProfiles, users } from '../../infra/db/schema.js';

const DAY = 86_400_000;

/**
 * One answer to "what may this person use": every limited feature asks here (decision №2, free tier, is still a
 * placeholder in `tariff_limits`). Students: the `ai` tariff for the trial days after sign-up and while a set of
 * lessons runs (StudentPlanService counts the lessons), otherwise `free` — so access pauses at the exact moment the time is over.
 * Tutors with an active subscription: the `teacher` tariff for tutor features.
 */
@Injectable()
export class EntitlementsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** The tariff whose limits apply to this person for a feature. */
  async tariffFor(userId: string, feature: string): Promise<string> {
    if (feature === 'ai_lesson_plans_per_day') {
      const [p] = await this.db.select({ until: tutorProfiles.subscriptionPaidUntil }).from(tutorProfiles).where(eq(tutorProfiles.userId, userId));
      return p?.until && p.until > this.clock.now() ? 'teacher' : 'none';
    }
    const { state } = await this.studentPlan(userId);
    return state === 'none' ? 'none' : state === 'free' ? 'free' : 'ai';
  }

  /** Free days after sign-up for an account created at a given time: the admin's setting of that time, else the tariff table. */
  async trialRule(db: Db = this.db): Promise<(createdAt: Date) => number> {
    const rows = await db.select().from(trialSettings).orderBy(desc(trialSettings.since));
    const [base] = await db
      .select({ value: tariffLimits.value })
      .from(tariffLimits)
      .where(and(eq(tariffLimits.tariffCode, 'free'), eq(tariffLimits.feature, 'trial_days')));
    return (createdAt) => rows.find((r) => r.since <= createdAt)?.days ?? base?.value ?? 0;
  }

  /** A set of lessons, the trial, or neither. `none` = no such account. What is left counts only while the set runs. */
  async studentPlan(
    userId: string,
    db: Db = this.db,
  ): Promise<{ state: 'paid' | 'trial' | 'free' | 'none'; paidUntil: Date | null; trialEndsAt: Date; lessonsLeft: number; clubPassesLeft: number; clubPassUntil: Date | null }> {
    const [u] = await db
      .select({ createdAt: users.createdAt, paidUntil: studentProfiles.planPaidUntil, lessons: studentProfiles.planLessonsLeft, passes: studentProfiles.planClubPassesLeft, clubPassUntil: studentProfiles.clubPassUntil })
      .from(users)
      .leftJoin(studentProfiles, eq(studentProfiles.userId, users.id))
      .where(eq(users.id, userId));
    if (!u) return { state: 'none', paidUntil: null, trialEndsAt: new Date(0), lessonsLeft: 0, clubPassesLeft: 0, clubPassUntil: null };
    const now = this.clock.now();
    const trialEndsAt = new Date(u.createdAt.getTime() + (await this.trialRule(db))(u.createdAt) * DAY);
    const paid = !!u.paidUntil && u.paidUntil > now;
    const state = paid ? 'paid' : now < trialEndsAt ? 'trial' : 'free';
    return { state, paidUntil: u.paidUntil, trialEndsAt, lessonsLeft: paid ? (u.lessons ?? 0) : 0, clubPassesLeft: paid ? (u.passes ?? 0) : 0, clubPassUntil: u.clubPassUntil };
  }

  /** The limit (null = unlimited, 0 = not included). */
  async limit(userId: string, feature: string): Promise<{ tariff: string; max: number | null }> {
    const tariff = await this.tariffFor(userId, feature);
    if (tariff === 'none') return { tariff, max: 0 };
    const [row] = await this.db
      .select({ value: tariffLimits.value })
      .from(tariffLimits)
      .where(and(eq(tariffLimits.tariffCode, tariff), eq(tariffLimits.feature, feature)));
    return { tariff, max: row ? row.value : 0 };
  }

  /** Throws 422 limit_reached when `used` has reached the limit. */
  async assertWithin(userId: string, feature: string, used: number): Promise<void> {
    const { tariff, max } = await this.limit(userId, feature);
    if (max !== null && used >= max) throw new ApiError(422, 'limit_reached', 'Limit of your plan reached', { feature, max, tariff });
  }
}
