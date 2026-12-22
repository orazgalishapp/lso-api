import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type { z } from 'zod';
import type { Clock } from '../../common/clock.js';
import { ApiError } from '../../common/errors.js';
import { CLOCK, DB } from '../../common/tokens.js';
import type { Db } from '../../infra/db/db.js';
import { studentProfiles, users } from '../../infra/db/schema.js';
import { MeService, type NextStep } from '../me/me.service.js';
import type { languagesRequest, OnboardingRequest } from './onboarding.schemas.js';

type Profile = typeof studentProfiles.$inferSelect;

/** The questionnaire after sign-up: goals, interests, daily rhythm, reminder time, past obstacles. */
@Injectable()
export class OnboardingService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(MeService) private readonly me: MeService,
  ) {}

  async get(userId: string) {
    await this.requireStudent(userId);
    const [profile] = await this.db.select().from(studentProfiles).where(eq(studentProfiles.userId, userId));
    return toApi(profile);
  }

  async save(userId: string, input: OnboardingRequest): Promise<{ onboarding: ReturnType<typeof toApi>; next: NextStep }> {
    await this.requireStudent(userId);
    const now = this.clock.now();
    const saved = await this.db.transaction(async (tx) => {
      let [profile] = await tx.select().from(studentProfiles).where(eq(studentProfiles.userId, userId)).for('update');
      if (!profile) {
        // Normally created at sign-up; e.g. a tutor who later became a student may not have one yet.
        const [user] = await tx.select({ uiLang: users.uiLang }).from(users).where(eq(users.id, userId));
        [profile] = await tx
          .insert(studentProfiles)
          .values({ userId, explainLang: user?.uiLang ?? 'ru' })
          .returning();
      }
      const beginner = input.startFrom === 'beginner' && !profile!.level;
      const [row] = await tx
        .update(studentProfiles)
        .set({
          goals: input.goals,
          minutesPerDay: input.minutesPerDay,
          reminderTime: input.reminderTime,
          pastObstacles: input.pastObstacles,
          interests: input.interests,
          interestsOther: input.interestsOther,
          onboardingCompletedAt: profile!.onboardingCompletedAt ?? now,
          ...(beginner ? { level: 'A1', levelSource: 'beginner' } : {}),
          updatedAt: now,
        })
        .where(eq(studentProfiles.userId, userId))
        .returning();
      return row!;
    });

    const next: NextStep = saved.level ? { kind: 'app' } : { kind: 'test' };
    return { onboarding: toApi(saved), next };
  }

  async languages(userId: string) {
    await this.requireStudent(userId);
    const [r] = await this.db
      .select({ uiLang: users.uiLang, explainLang: studentProfiles.explainLang, spokenLanguages: studentProfiles.spokenLanguages })
      .from(users)
      .leftJoin(studentProfiles, eq(studentProfiles.userId, users.id))
      .where(eq(users.id, userId));
    return { explainLang: r?.explainLang ?? r?.uiLang ?? 'ru', spokenLanguages: r?.spokenLanguages ?? [] };
  }

  async saveLanguages(userId: string, input: z.output<typeof languagesRequest>) {
    await this.requireStudent(userId);
    const now = this.clock.now();
    await this.db
      .insert(studentProfiles)
      .values({ userId, ...input, createdAt: now, updatedAt: now })
      .onConflictDoUpdate({ target: studentProfiles.userId, set: { ...input, updatedAt: now } });
    return input;
  }

  private async requireStudent(userId: string) {
    if (!(await this.me.roles(userId)).includes('student')) {
      throw new ApiError(403, 'forbidden', 'The questionnaire is for students');
    }
  }
}

function toApi(p: Profile | undefined) {
  return {
    completed: Boolean(p?.onboardingCompletedAt),
    goals: (p?.goals ?? []) as string[],
    minutesPerDay: p?.minutesPerDay ?? null,
    reminderTime: p?.reminderTime ? p.reminderTime.slice(0, 5) : null, // DB gives "HH:MM:SS"
    pastObstacles: (p?.pastObstacles ?? []) as string[],
    interests: (p?.interests ?? []) as string[],
    interestsOther: p?.interestsOther ?? '',
    level: (p?.level ?? null) as 'A1' | 'A2' | 'B1' | 'B2' | 'C1' | null,
  };
}
