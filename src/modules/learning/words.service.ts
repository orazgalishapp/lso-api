import { Inject, Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, gte, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Clock } from '../../common/clock.js';
import { ApiError } from '../../common/errors.js';
import { RateLimitService } from '../../common/rate-limit.service.js';
import { CLOCK, DB } from '../../common/tokens.js';
import { RULES } from '../../config/config.js';
import type { Db } from '../../infra/db/db.js';
import { userMistakes, userWords } from '../../infra/db/schema.js';

const DAY = 86_400_000;
const SOURCES = ['lesson', 'ai_chat', 'story', 'game', 'tutor', 'self', 'test'] as const;
export const addWordSchema = z.strictObject({
  en: z.string().trim().min(1).max(60),
  tr: z.string().trim().min(1).max(80),
  example: z.string().trim().max(200).optional(),
  source: z.enum(SOURCES).default('self'),
});
export const reviewSchema = z.strictObject({ grade: z.enum(['again', 'hard', 'good', 'easy']) });
export const wordsQuerySchema = z.strictObject({
  due: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
export const addMistakeSchema = z.strictObject({
  tag: z.string().trim().regex(/^[a-z0-9_]{2,40}$/),
  wrong: z.string().trim().min(1).max(300),
  right: z.string().trim().min(1).max(300),
  explain: z.strictObject({ kk: z.string().trim().max(500).default(''), ru: z.string().trim().max(500).default('') }).optional(),
});

type WordRow = typeof userWords.$inferSelect;
const wordView = (w: WordRow) => ({
  id: w.id,
  en: w.en,
  tr: w.tr,
  example: w.example,
  source: w.source,
  dueAt: w.dueAt.toISOString(),
  intervalDays: Math.round(w.intervalDays * 10) / 10,
  reps: w.reps,
  lapses: w.lapses,
  lastGrade: w.lastGrade,
  youglishUrl: `https://youglish.com/pronounce/${encodeURIComponent(w.en)}/english`,
});

/**
 * "My words" with spaced repetition (SM-2 style: Не помню / Трудно / Помню / Легко) and "My mistakes".
 * Both are the student's own: only they see them (a tutor sees mistakes only with share_mistakes_with_tutor, later).
 */
@Injectable()
export class WordsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(RateLimitService) private readonly limits: RateLimitService,
  ) {}

  async list(userId: string, q: z.output<typeof wordsQuerySchema>) {
    const now = this.clock.now();
    const rows = await this.db
      .select()
      .from(userWords)
      .where(and(eq(userWords.userId, userId), q.due ? lte(userWords.dueAt, now) : undefined))
      .orderBy(q.due ? asc(userWords.dueAt) : desc(userWords.createdAt))
      .limit(q.limit);
    const [{ total = 0, due = 0 } = {}] = await this.db
      .select({ total: count(), due: sql<number>`count(*) filter (where ${userWords.dueAt} <= ${now})` })
      .from(userWords)
      .where(eq(userWords.userId, userId));
    return { items: rows.map(wordView), total: Number(total), dueNow: Number(due) };
  }

  /** Add a word; the same word twice keeps the first (returns it). */
  async add(userId: string, input: z.output<typeof addWordSchema>) {
    await this.limits.hit([{ key: `words:add:${userId}`, max: RULES.words.perDay, windowSec: 86_400 }]);
    const [{ n } = { n: 0 }] = await this.db.select({ n: count() }).from(userWords).where(eq(userWords.userId, userId));
    if (n >= RULES.words.maxPerUser) throw new ApiError(422, 'limit_reached', 'Too many words', { max: RULES.words.maxPerUser });
    const now = this.clock.now();
    const enKey = input.en.toLowerCase();
    await this.db
      .insert(userWords)
      .values({ userId, en: input.en, enKey, tr: input.tr, example: input.example ?? null, source: input.source, dueAt: now, createdAt: now, updatedAt: now })
      .onConflictDoNothing();
    const [w] = await this.db.select().from(userWords).where(and(eq(userWords.userId, userId), eq(userWords.enKey, enKey)));
    return wordView(w!);
  }

  /** One review. again → tomorrow-ish (10 min), interval grows with ease for the others. */
  async review(userId: string, id: string, grade: z.output<typeof reviewSchema>['grade']) {
    const w = await this.own(userId, id);
    const now = this.clock.now();
    let { ease, intervalDays, reps, lapses } = w;
    if (grade === 'again') {
      lapses += 1;
      reps = 0;
      ease = Math.max(1.3, ease - 0.2);
      intervalDays = 0;
    } else {
      reps += 1;
      const q = { hard: 3, good: 4, easy: 5 }[grade];
      ease = Math.max(1.3, ease + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02)));
      intervalDays = reps === 1 ? (grade === 'easy' ? 3 : 1) : reps === 2 ? (grade === 'hard' ? 3 : 6) : intervalDays * (grade === 'hard' ? 1.2 : ease) * (grade === 'easy' ? 1.3 : 1);
    }
    const dueAt = new Date(now.getTime() + (intervalDays === 0 ? 10 * 60_000 : intervalDays * DAY));
    const [u] = await this.db
      .update(userWords)
      .set({ ease, intervalDays, reps, lapses, lastGrade: grade, dueAt, updatedAt: now })
      .where(eq(userWords.id, w.id))
      .returning();
    return wordView(u!);
  }

  async remove(userId: string, id: string) {
    const w = await this.own(userId, id);
    await this.db.delete(userWords).where(eq(userWords.id, w.id));
  }

  // ------------------------------------------------------------ mistakes

  /** "My mistakes": by topic (all time, last 30 days, last seen) plus the latest examples. */
  async mistakes(userId: string) {
    const since = new Date(this.clock.now().getTime() - 30 * DAY);
    const topics = await this.db
      .select({
        tag: userMistakes.tag,
        total: count(),
        last30: sql<number>`count(*) filter (where ${userMistakes.createdAt} >= ${since})`,
        lastAt: sql<Date>`max(${userMistakes.createdAt})`,
      })
      .from(userMistakes)
      .where(eq(userMistakes.userId, userId))
      .groupBy(userMistakes.tag)
      .orderBy(desc(sql`count(*)`));
    const recent = await this.db.select().from(userMistakes).where(eq(userMistakes.userId, userId)).orderBy(desc(userMistakes.createdAt)).limit(30);
    return {
      topics: topics.map((t) => ({ tag: t.tag, total: Number(t.total), last30Days: Number(t.last30), lastAt: new Date(t.lastAt).toISOString() })),
      recent: recent.map((m) => ({
        id: m.id,
        tag: m.tag,
        source: m.source,
        wrong: m.wrong,
        right: m.right,
        explain: (m.explain as { kk: string; ru: string } | null) ?? null,
        markedBy: m.markedBy,
        createdAt: m.createdAt.toISOString(),
      })),
    };
  }

  async addMistake(userId: string, input: z.output<typeof addMistakeSchema>) {
    await this.limits.hit([{ key: `mistakes:add:${userId}`, max: 200, windowSec: 86_400 }]);
    const now = this.clock.now();
    await this.db.insert(userMistakes).values({ userId, tag: input.tag, source: 'self', wrong: input.wrong, right: input.right, explain: input.explain ?? null, markedBy: 'self', createdAt: now });
    return this.mistakes(userId);
  }

  async removeMistake(userId: string, id: string) {
    if (!z.uuid().safeParse(id).success) throw new ApiError(404, 'not_found', 'Mistake not found');
    const r = await this.db.delete(userMistakes).where(and(eq(userMistakes.id, id), eq(userMistakes.userId, userId))).returning({ id: userMistakes.id });
    if (!r.length) throw new ApiError(404, 'not_found', 'Mistake not found');
  }

  /** Words added since a moment (for the progress page). */
  async countSince(userId: string, since: Date) {
    const [r] = await this.db.select({ n: count() }).from(userWords).where(and(eq(userWords.userId, userId), gte(userWords.createdAt, since)));
    return Number(r?.n ?? 0);
  }

  private async own(userId: string, id: string): Promise<WordRow> {
    if (!z.uuid().safeParse(id).success) throw new ApiError(404, 'not_found', 'Word not found');
    const [w] = await this.db.select().from(userWords).where(and(eq(userWords.id, id), eq(userWords.userId, userId)));
    if (!w) throw new ApiError(404, 'not_found', 'Word not found');
    return w;
  }
}
