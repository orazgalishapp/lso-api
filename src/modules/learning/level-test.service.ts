import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Clock } from '../../common/clock.js';
import { ApiError } from '../../common/errors.js';
import { CLOCK, DB } from '../../common/tokens.js';
import { RULES } from '../../config/config.js';
import type { Db } from '../../infra/db/db.js';
import { studentProfiles, testAnswers, testAttempts, testQuestions, userMistakes, users } from '../../infra/db/schema.js';

const T = RULES.levelTest;
const HOUR = 3_600_000;
const SECTIONS = ['vocab', 'grammar'] as const;

type Attempt = typeof testAttempts.$inferSelect;
type Question = typeof testQuestions.$inferSelect;
type Answer = typeof testAnswers.$inferSelect;
interface Body {
  question: string;
  options: string[];
  answer: number;
  explain: { kk: string; ru: string };
}

export const answerSchema = z
  .strictObject({
    questionId: z.uuid(),
    /** Index of the chosen option. Leave out with `skipped: true` ("Не знаю"). */
    choice: z.number().int().min(0).max(9).optional(),
    skipped: z.boolean().default(false),
    listens: z.number().int().min(0).max(2).default(0),
    ms: z.number().int().min(0).max(3_600_000).optional(),
  })
  .refine((a) => a.skipped || a.choice !== undefined, { message: 'choice or skipped', path: ['choice'] });

export interface LevelTestView {
  id: string;
  status: 'in_progress' | 'finished' | 'expired';
  expiresAt: string;
  progress: { answered: number; total: number };
  question: { id: string; seq: number; section: string; type: string; question: string; options: string[] } | null;
  result: {
    level: string;
    scores: Record<string, number>;
    weakTags: string[];
    finishedAt: string;
    retakeAfter: string;
  } | null;
}

/**
 * Level test A1–C1 (vault `02 Ученик/Тест уровня`). Adaptive staircase, algorithm v1: start at A2, right answer → one
 * level up, wrong or "Не знаю" → one down; sections alternate. The next question is worked out from the answers so far,
 * so the test can be left and resumed (24 h) on any device. Result: the highest level with ≥60 % right (≥2 asked).
 */
@Injectable()
export class LevelTestService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** Start, or resume the open attempt. Once in 30 days after a finished one. */
  async start(userId: string): Promise<LevelTestView> {
    const open = await this.open(userId);
    if (open) return this.view(open);
    const [last] = await this.db
      .select()
      .from(testAttempts)
      .where(and(eq(testAttempts.userId, userId), eq(testAttempts.status, 'finished')))
      .orderBy(desc(testAttempts.finishedAt))
      .limit(1);
    if (last?.finishedAt) {
      const retake = new Date(last.finishedAt.getTime() + T.retakeDays * 24 * HOUR);
      if (retake > this.clock.now()) throw new ApiError(422, 'limit_reached', 'The level test can be retaken later', { retakeAfter: retake.toISOString() });
    }
    const now = this.clock.now();
    const [a] = await this.db
      .insert(testAttempts)
      .values({ userId, currentLevel: T.startLevel, expiresAt: new Date(now.getTime() + T.keepHours * HOUR), createdAt: now, updatedAt: now })
      .returning();
    return this.view(a!);
  }

  /** The attempt in progress, or the latest result. 404 if never started. */
  async current(userId: string): Promise<LevelTestView> {
    const open = await this.open(userId);
    if (open) return this.view(open);
    const [last] = await this.db.select().from(testAttempts).where(eq(testAttempts.userId, userId)).orderBy(desc(testAttempts.createdAt)).limit(1);
    if (!last) throw new ApiError(404, 'not_found', 'No level test yet');
    return this.view(last);
  }

  async answer(userId: string, attemptId: string, input: z.output<typeof answerSchema>): Promise<LevelTestView> {
    if (!z.uuid().safeParse(attemptId).success) throw new ApiError(404, 'not_found', 'Test not found');
    const now = this.clock.now();
    const updated = await this.db.transaction(async (tx) => {
      const [a] = await tx.select().from(testAttempts).where(and(eq(testAttempts.id, attemptId), eq(testAttempts.userId, userId))).for('update');
      if (!a) throw new ApiError(404, 'not_found', 'Test not found');
      if (a.status !== 'in_progress' || a.expiresAt <= now) throw new ApiError(422, 'validation_failed', 'This test is closed', { status: a.status === 'in_progress' ? 'expired' : a.status });
      const answers = await tx.select().from(testAnswers).where(eq(testAnswers.attemptId, a.id)).orderBy(asc(testAnswers.seq));
      const q = await this.next(a, answers, tx as unknown as Db);
      // Only the question on screen can be answered (a double tap or an old tab is refused).
      if (!q || q.id !== input.questionId) throw new ApiError(422, 'validation_failed', 'Not the current question', { questionId: q?.id ?? null });
      const body = q.body as Body;
      const correct = !input.skipped && input.choice === body.answer;
      await tx.insert(testAnswers).values({
        attemptId: a.id,
        questionId: q.id,
        seq: answers.length + 1,
        level: a.currentLevel,
        answer: input.skipped ? null : { choice: input.choice },
        isCorrect: correct,
        skipped: input.skipped,
        listens: input.listens,
        ms: input.ms ?? null,
        createdAt: now,
      });
      await tx
        .update(testQuestions)
        .set({ timesAnswered: sql`${testQuestions.timesAnswered} + 1`, timesCorrect: sql`${testQuestions.timesCorrect} + ${correct ? 1 : 0}` })
        .where(eq(testQuestions.id, q.id));
      const i = T.levels.indexOf(a.currentLevel);
      const nextLevel = T.levels[Math.min(T.levels.length - 1, Math.max(0, i + (correct ? 1 : -1)))]!;
      const all = [...answers, { questionId: q.id, level: a.currentLevel, isCorrect: correct } as Answer];
      const done = all.length >= T.questions || !(await this.next({ ...a, currentLevel: nextLevel }, all, tx as unknown as Db));
      if (!done) {
        const [u] = await tx.update(testAttempts).set({ currentLevel: nextLevel, updatedAt: now }).where(eq(testAttempts.id, a.id)).returning();
        return u!;
      }
      return this.finish(tx as unknown as Db, a, all, now);
    });
    return this.view(updated);
  }

  // ------------------------------------------------------------ helpers

  private async open(userId: string): Promise<Attempt | null> {
    const now = this.clock.now();
    const [a] = await this.db
      .select()
      .from(testAttempts)
      .where(and(eq(testAttempts.userId, userId), eq(testAttempts.status, 'in_progress')))
      .orderBy(desc(testAttempts.createdAt))
      .limit(1);
    if (!a) return null;
    if (a.expiresAt <= now) {
      await this.db.update(testAttempts).set({ status: 'expired', updatedAt: now }).where(eq(testAttempts.id, a.id));
      return null;
    }
    return a;
  }

  /** The next question: not asked yet, at the current level, sections taking turns; nearest level if that runs out. */
  private async next(a: Attempt, answers: Pick<Answer, 'questionId'>[], db: Db = this.db): Promise<Question | null> {
    const asked = new Set(answers.map((x) => x.questionId));
    const bank = (await db
      .select()
      .from(testQuestions)
      .where(and(eq(testQuestions.kind, a.kind), eq(testQuestions.status, 'active')))
      .orderBy(asc(testQuestions.code))).filter((q) => !asked.has(q.id) && q.section !== 'listening');
    const section = SECTIONS[answers.length % SECTIONS.length];
    const i = T.levels.indexOf(a.currentLevel);
    const byDistance = [...T.levels].sort((x, y) => Math.abs(T.levels.indexOf(x) - i) - Math.abs(T.levels.indexOf(y) - i));
    for (const level of byDistance) {
      const atLevel = bank.filter((q) => q.level === level);
      const pick = atLevel.find((q) => q.section === section) ?? atLevel[0];
      if (pick) return pick;
    }
    return null;
  }

  private async finish(tx: Db, a: Attempt, all: Pick<Answer, 'questionId' | 'level' | 'isCorrect'>[], now: Date): Promise<Attempt> {
    const qs = await tx.select().from(testQuestions).where(sql`${testQuestions.id} in ${all.map((x) => x.questionId)}`);
    const byId = new Map(qs.map((q) => [q.id, q]));
    // Level: the highest one with enough right answers.
    let level = T.levels[0]!;
    for (const l of T.levels) {
      const at = all.filter((x) => x.level === l);
      if (at.length >= T.minPerLevel && (at.filter((x) => x.isCorrect).length / at.length) * 100 >= T.passPercent) level = l;
    }
    const scores: Record<string, number> = {};
    for (const s of SECTIONS) {
      const at = all.filter((x) => byId.get(x.questionId)?.section === s);
      if (at.length) scores[s] = Math.round((at.filter((x) => x.isCorrect).length / at.length) * 100);
    }
    const wrongTags = new Map<string, number>();
    for (const x of all) if (!x.isCorrect) for (const tag of byId.get(x.questionId)?.grammarTags ?? []) wrongTags.set(tag, (wrongTags.get(tag) ?? 0) + 1);
    const weakTags = [...wrongTags.entries()].sort((p, q) => q[1] - p[1]).slice(0, 3).map(([t]) => t);

    const [u] = await tx
      .update(testAttempts)
      .set({ status: 'finished', resultLevel: level, scores, weakTags, finishedAt: now, updatedAt: now })
      .where(eq(testAttempts.id, a.id))
      .returning();
    // The level goes into the profile (source: test). No profile yet → made with the interface language.
    const [user] = await tx.select({ uiLang: users.uiLang }).from(users).where(eq(users.id, a.userId));
    await tx
      .insert(studentProfiles)
      .values({ userId: a.userId, explainLang: user?.uiLang ?? 'ru', level, levelSource: 'test', createdAt: now, updatedAt: now })
      .onConflictDoUpdate({ target: studentProfiles.userId, set: { level, levelSource: 'test', updatedAt: now } });
    // Wrong grammar answers start the mistakes profile.
    const mistakes = all
      .filter((x) => !x.isCorrect && byId.get(x.questionId)?.grammarTags.length)
      .map((x) => {
        const q = byId.get(x.questionId)!;
        const b = q.body as Body;
        return { userId: a.userId, tag: q.grammarTags[0]!, source: 'test', sourceId: a.id, wrong: b.question, right: b.options[b.answer]!, explain: b.explain, markedBy: 'system', createdAt: now };
      });
    if (mistakes.length) await tx.insert(userMistakes).values(mistakes);
    return u!;
  }

  private async view(a: Attempt): Promise<LevelTestView> {
    const answers = await this.db.select().from(testAnswers).where(eq(testAnswers.attemptId, a.id)).orderBy(asc(testAnswers.seq));
    const q = a.status === 'in_progress' ? await this.next(a, answers) : null;
    const b = q?.body as Body | undefined;
    return {
      id: a.id,
      status: a.status as LevelTestView['status'],
      expiresAt: a.expiresAt.toISOString(),
      progress: { answered: answers.length, total: T.questions },
      question: q && b ? { id: q.id, seq: answers.length + 1, section: q.section, type: q.type, question: b.question, options: b.options } : null,
      result:
        a.status === 'finished' && a.resultLevel && a.finishedAt
          ? {
              level: a.resultLevel,
              scores: (a.scores ?? {}) as Record<string, number>,
              weakTags: a.weakTags,
              finishedAt: a.finishedAt.toISOString(),
              retakeAfter: new Date(a.finishedAt.getTime() + T.retakeDays * 24 * HOUR).toISOString(),
            }
          : null,
    };
  }
}
