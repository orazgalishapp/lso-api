import { Inject, Injectable } from '@nestjs/common';
import { and, count, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Clock } from '../../common/clock.js';
import { ApiError } from '../../common/errors.js';
import { RateLimitService } from '../../common/rate-limit.service.js';
import { CLOCK, DB } from '../../common/tokens.js';
import { RULES } from '../../config/config.js';
import type { Db } from '../../infra/db/db.js';
import { lessonPlans, tutorProfiles, userRoles } from '../../infra/db/schema.js';

/** A trimmed, non-empty line of at most `max` characters. */
const text = (max: number) => z.string().trim().min(1).max(max);
const optText = (max: number) => z.string().trim().max(max).default('');

/**
 * The body of a plan, following the school template (`08 Методика/Шаблон плана урока`):
 * always 5 stages (warm-up, new topic, practice, speaking, wrap-up — names and minutes are fixed by the school),
 * plus the slides and words the student sees, and the tutor's checklist and homework.
 */
export const lessonPlanContentSchema = z.strictObject({
  goal: optText(300),
  stages: z
    .array(
      z.strictObject({
        /** What the tutor says (the tutor's own script). */
        say: z.array(text(300)).max(10).default([]),
        /** What the student does in this stage. */
        student: optText(300),
        /** Model answers and corrections the tutor keeps at hand. */
        keys: z.array(text(300)).max(10).default([]),
      }),
    )
    .length(5),
  slides: z
    .array(z.strictObject({ title: text(120), lines: z.array(text(200)).max(8).default([]) }))
    .max(20)
    .default([]),
  vocab: z
    .array(
      z.strictObject({
        en: text(60),
        tr: text(80),
        /** Both glosses, when known (AI plans fill them). */
        kk: text(80).optional(),
        ru: text(80).optional(),
        example: text(200).optional(),
        /** "Find in video": a YouGlish search link (link only, no API). */
        youglishUrl: z
          .url()
          .max(300)
          .refine(
            (u) => {
              try {
                const h = new URL(u);
                return h.protocol === 'https:' && (h.hostname === 'youglish.com' || h.hostname === 'www.youglish.com');
              } catch {
                return false;
              }
            },
            { message: 'youglishUrl must be an https youglish.com link' },
          )
          .optional(),
      }),
    )
    .max(60)
    .default([]),
  checklist: z.array(text(200)).max(10).default([]),
  homework: z.array(text(300)).max(10).default([]),
  /** The grammar point of the lesson, explained in both languages. */
  grammar: z
    .strictObject({ title: text(120), explain: z.strictObject({ kk: optText(600), ru: optText(600) }), examples: z.array(text(200)).max(8).default([]) })
    .nullable()
    .default(null),
  /** Exercises with answers (answers are the tutor's only). */
  exercises: z
    .array(z.strictObject({ instruction: text(200), items: z.array(z.strictObject({ prompt: text(200), answer: text(200) })).max(12).default([]) }))
    .max(8)
    .default([]),
  /** Picture ideas for slides (a description for the tutor; no images are generated). */
  images: z
    .array(z.strictObject({ slide: z.number().int().min(0).max(19), prompt: text(200) }))
    .max(20)
    .default([]),
  durationMin: z.number().int().min(15).max(120).nullable().default(null),
});
export type LessonPlanContent = z.output<typeof lessonPlanContentSchema>;

export const PLAN_LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1'] as const;

export const lessonPlanInputSchema = z.strictObject({
  title: text(120),
  level: z.enum(PLAN_LEVELS).nullable().default(null),
  content: lessonPlanContentSchema,
});
export type LessonPlanInput = z.output<typeof lessonPlanInputSchema>;

type PlanRow = typeof lessonPlans.$inferSelect;

export interface LessonPlanSummary {
  id: string;
  title: string;
  level: string | null;
  counts: { slides: number; words: number };
  aiMade: boolean;
  createdAt: string;
  updatedAt: string;
}
export interface LessonPlanView extends LessonPlanSummary {
  content: LessonPlanContent;
}

/** Plans saved before the AI fields existed get the defaults. */
const content = (row: PlanRow): LessonPlanContent => {
  const c = row.content as Partial<LessonPlanContent>;
  return { grammar: null, exercises: [], images: [], durationMin: null, ...c } as LessonPlanContent;
};

export function planSummary(row: PlanRow): LessonPlanSummary {
  const c = content(row);
  return {
    id: row.id,
    title: row.title,
    level: row.level,
    counts: { slides: c.slides.length, words: c.vocab.length },
    aiMade: row.aiMade,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * The plan as one person in the lesson may see it. The student gets only what appears on the shared screen
 * (title, goal, slides, words); the tutor's script, model answers, checklist and homework draft stay with the tutor.
 */
export function planView(row: PlanRow, as: 'tutor' | 'student', opts: { answers?: boolean } = {}): LessonPlanView {
  const c = content(row);
  const shown: LessonPlanContent =
    as === 'tutor'
      ? c
      : {
          goal: c.goal,
          slides: c.slides,
          vocab: c.vocab,
          grammar: c.grammar ?? null,
          stages: c.stages.map(() => ({ say: [], student: '', keys: [] })),
          checklist: [],
          homework: [],
          // Exercises without the answers during the lesson; with them afterwards (to practise on the lesson page).
          exercises: (c.exercises ?? []).map((e) => ({ instruction: e.instruction, items: e.items.map((i) => ({ prompt: i.prompt, answer: opts.answers ? i.answer : '' })) })),
          images: [],
          durationMin: c.durationMin ?? null,
        };
  return { ...planSummary(row), content: shown };
}

/** A tutor's own lesson plans: write once, use in many lessons. */
@Injectable()
export class LessonPlansService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(RateLimitService) private readonly limits: RateLimitService,
  ) {}

  async list(tutorId: string): Promise<LessonPlanSummary[]> {
    await this.mustBeTutor(tutorId);
    const rows = await this.db
      .select()
      .from(lessonPlans)
      .where(eq(lessonPlans.tutorId, tutorId))
      .orderBy(desc(lessonPlans.updatedAt))
      .limit(RULES.lessons.maxPlansPerTutor);
    return rows.map(planSummary);
  }

  async create(tutorId: string, input: LessonPlanInput, opts: { aiMade?: boolean } = {}): Promise<LessonPlanView> {
    await this.writeLimit(tutorId);
    await this.mustBeTutor(tutorId);
    const [{ n } = { n: 0 }] = await this.db.select({ n: count() }).from(lessonPlans).where(eq(lessonPlans.tutorId, tutorId));
    if (n >= RULES.lessons.maxPlansPerTutor) {
      throw new ApiError(422, 'limit_reached', 'Too many lesson plans', { max: RULES.lessons.maxPlansPerTutor });
    }
    const now = this.clock.now();
    const [row] = await this.db
      .insert(lessonPlans)
      .values({ tutorId, title: input.title, level: input.level, content: input.content, aiMade: opts.aiMade ?? false, createdAt: now, updatedAt: now })
      .returning();
    return planView(row!, 'tutor');
  }

  async get(tutorId: string, id: string): Promise<LessonPlanView> {
    return planView(await this.own(tutorId, id), 'tutor');
  }

  async update(tutorId: string, id: string, input: LessonPlanInput): Promise<LessonPlanView> {
    await this.writeLimit(tutorId);
    await this.own(tutorId, id);
    const [row] = await this.db
      .update(lessonPlans)
      .set({ title: input.title, level: input.level, content: input.content, updatedAt: this.clock.now() })
      .where(and(eq(lessonPlans.id, id), eq(lessonPlans.tutorId, tutorId)))
      .returning();
    return planView(row!, 'tutor');
  }

  /** Lessons that used the plan keep going without one (bookings.plan_id → null). */
  async remove(tutorId: string, id: string): Promise<void> {
    await this.own(tutorId, id);
    await this.db.delete(lessonPlans).where(and(eq(lessonPlans.id, id), eq(lessonPlans.tutorId, tutorId)));
  }

  /** The plan if this tutor owns it; otherwise 404 (other tutors' plans are private). */
  async own(tutorId: string, id: string): Promise<PlanRow> {
    if (!z.uuid().safeParse(id).success) throw new ApiError(404, 'not_found', 'Lesson plan not found');
    const [row] = await this.db
      .select()
      .from(lessonPlans)
      .where(and(eq(lessonPlans.id, id), eq(lessonPlans.tutorId, tutorId)));
    if (!row) throw new ApiError(404, 'not_found', 'Lesson plan not found');
    return row;
  }

  /** Only an approved tutor (role + approved profile). Applicants/suspended/disabled are refused. */
  private async mustBeTutor(userId: string) {
    const rows = await this.db
      .select({ u: userRoles.userId })
      .from(userRoles)
      .innerJoin(tutorProfiles, eq(tutorProfiles.userId, userRoles.userId))
      .where(and(eq(userRoles.userId, userId), eq(userRoles.role, 'tutor'), eq(tutorProfiles.status, 'approved')));
    if (!rows.length) throw new ApiError(403, 'forbidden', 'Only approved tutors have lesson plans');
  }

  private writeLimit(tutorId: string) {
    return this.limits.hit([{ key: `plans:write:${tutorId}`, max: 120, windowSec: 3600 }]);
  }
}
