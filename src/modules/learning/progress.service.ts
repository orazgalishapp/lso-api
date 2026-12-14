import { Inject, Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Clock } from '../../common/clock.js';
import { CLOCK, DB } from '../../common/tokens.js';
import { RULES } from '../../config/config.js';
import { localDate } from '../../common/text.js';
import type { Db } from '../../infra/db/db.js';
import { bookings, dailyActivity, gameResults, testAttempts, userMistakes, userWords } from '../../infra/db/schema.js';

export const activitySchema = z.strictObject({
  minutes: z.number().int().min(1).max(RULES.progress.maxMinutesPerPing),
  /** Speaking minutes (AI voice, club, lessons) are counted inside `minutes` too. */
  speakingMinutes: z.number().int().min(0).max(RULES.progress.maxMinutesPerPing).default(0),
});

const addDays = (day: string, n: number) => new Date(Date.parse(day + 'T00:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);

/** The progress page: streak, minutes, lessons done, words, mistakes, level history (vault `02 Ученик/Прогресс и мои ошибки`). */
@Injectable()
export class ProgressService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private today() {
    return localDate(this.clock.now(), RULES.timezone);
  }

  /** The app reports practice time in small pieces (at most 30 min at once). */
  async record(userId: string, input: z.output<typeof activitySchema>) {
    const day = this.today();
    const speaking = Math.min(input.speakingMinutes, input.minutes);
    await this.db
      .insert(dailyActivity)
      .values({ userId, day, minutes: input.minutes, speakingMinutes: speaking, activities: 1, updatedAt: this.clock.now() })
      .onConflictDoUpdate({
        target: [dailyActivity.userId, dailyActivity.day],
        set: {
          // A day has 1440 minutes; anything above is a broken client.
          minutes: sql`least(1440, ${dailyActivity.minutes} + ${input.minutes})`,
          speakingMinutes: sql`least(1440, ${dailyActivity.speakingMinutes} + ${speaking})`,
          activities: sql`${dailyActivity.activities} + 1`,
          updatedAt: this.clock.now(),
        },
      });
    return this.get(userId);
  }

  async get(userId: string) {
    const today = this.today();
    const from = addDays(today, -7 * RULES.progress.weeks + 1);
    const days = await this.db
      .select()
      .from(dailyActivity)
      .where(and(eq(dailyActivity.userId, userId), gte(dailyActivity.day, addDays(today, -400))))
      .orderBy(desc(dailyActivity.day));
    const active = new Set(days.filter((d) => d.minutes > 0).map((d) => d.day));
    // Streak: consecutive days up to today (today not done yet does not break it).
    let streak = 0;
    for (let d = active.has(today) ? today : addDays(today, -1); active.has(d); d = addDays(d, -1)) streak++;
    const weeks: Array<{ weekStart: string; minutes: number; speakingMinutes: number }> = [];
    for (let w = 0; w < RULES.progress.weeks; w++) {
      const start = addDays(from, w * 7);
      const end = addDays(start, 7);
      const inWeek = days.filter((d) => d.day >= start && d.day < end);
      weeks.push({ weekStart: start, minutes: inWeek.reduce((s, d) => s + d.minutes, 0), speakingMinutes: inWeek.reduce((s, d) => s + d.speakingMinutes, 0) });
    }
    const [[lessons], [words], [mistakes], levels, [games]] = await Promise.all([
      this.db.select({ n: count() }).from(bookings).where(and(eq(bookings.studentId, userId), inArray(bookings.status, ['completed']))),
      this.db.select({ n: count() }).from(userWords).where(eq(userWords.userId, userId)),
      this.db.select({ n: count() }).from(userMistakes).where(eq(userMistakes.userId, userId)),
      this.db
        .select({ level: testAttempts.resultLevel, at: testAttempts.finishedAt })
        .from(testAttempts)
        .where(and(eq(testAttempts.userId, userId), eq(testAttempts.status, 'finished')))
        .orderBy(asc(testAttempts.finishedAt)),
      this.db.select({ n: count() }).from(gameResults).where(eq(gameResults.userId, userId)),
    ]);
    const todayRow = days.find((d) => d.day === today);
    return {
      today: { day: today, minutes: todayRow?.minutes ?? 0 },
      streakDays: streak,
      totalMinutes: days.reduce((s, d) => s + d.minutes, 0),
      weeks,
      lessonsCompleted: Number(lessons?.n ?? 0),
      words: Number(words?.n ?? 0),
      mistakes: Number(mistakes?.n ?? 0),
      gamesPlayed: Number(games?.n ?? 0),
      levelHistory: levels.filter((l) => l.level && l.at).map((l) => ({ level: l.level!, at: l.at!.toISOString() })),
    };
  }
}
