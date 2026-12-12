import { Inject, Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import type { Clock } from '../../common/clock.js';
import { ApiError } from '../../common/errors.js';
import { CLOCK, DB } from '../../common/tokens.js';
import type { Db } from '../../infra/db/db.js';
import { tariffLimits, tutorProfiles, users } from '../../infra/db/schema.js';

const DAY = 86_400_000;

/**
 * One answer to "what may this person use": every limited feature asks here (decision №2, free tier, is still a
 * placeholder in `tariff_limits`). Until students can pay: the `ai` tariff for the trial days after sign-up, then `free`.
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
    const [u] = await this.db.select({ createdAt: users.createdAt }).from(users).where(eq(users.id, userId));
    if (!u) return 'none';
    const [trial] = await this.db
      .select({ value: tariffLimits.value })
      .from(tariffLimits)
      .where(and(eq(tariffLimits.tariffCode, 'free'), eq(tariffLimits.feature, 'trial_days')));
    const days = trial?.value ?? 0;
    return days > 0 && this.clock.now().getTime() < u.createdAt.getTime() + days * DAY ? 'ai' : 'free';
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
