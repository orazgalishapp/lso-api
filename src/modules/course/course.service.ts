import { Inject, Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, inArray, or } from 'drizzle-orm';
import { z } from 'zod';
import type { Clock } from '../../common/clock.js';
import { ApiError } from '../../common/errors.js';
import { RateLimitService } from '../../common/rate-limit.service.js';
import { CLOCK, DB } from '../../common/tokens.js';
import { RULES } from '../../config/config.js';
import type { Db } from '../../infra/db/db.js';
import { bookings, courseLessons, courseSteps, lessonPlans, userRoles, users } from '../../infra/db/schema.js';
import { type LessonPlanView, planView } from '../bookings/lesson-plans.service.js';
import { type CourseLessonBody, lessonToPlan, phrase } from './to-plan.js';

const firstName = (displayName: string) => displayName.trim().split(/\s+/)[0] ?? '';

export const courseStepInputSchema = z.strictObject({
  lessonId: z.string().trim().min(1).max(40),
  bookingId: z.uuid().nullable().default(null),
  status: z.enum(['done', 'partial']),
  stoppedAt: z.string().trim().max(300).default(''),
  note: z.string().trim().max(500).default(''),
});
export type CourseStepInput = z.output<typeof courseStepInputSchema>;

type LessonRow = typeof courseLessons.$inferSelect;
type StepRow = typeof courseSteps.$inferSelect;

export interface CourseLessonSummary {
  id: string;
  course: string;
  level: string;
  module: string;
  moduleTitle: { ru: string; kk: string };
  position: number;
  title: string;
  objective: { ru: string; kk: string | null };
  phrases: string[];
}

const summary = (r: LessonRow): CourseLessonSummary => ({
  id: r.id,
  course: r.course,
  level: r.level,
  module: r.module,
  moduleTitle: r.moduleTitle,
  position: r.position,
  title: r.title,
  objective: r.objective,
  phrases: (r.content as CourseLessonBody).checklist.map((c) => phrase(c.chunk_en)),
});

/** What a tutor sees of a lesson: phrases with typical mistakes, the story, reviews and the situation. */
function detail(r: LessonRow) {
  const c = r.content as CourseLessonBody & { vocab_passive_allowed?: Array<{ chunk_en: string }> };
  return {
    ...summary(r),
    checklist: c.checklist.map((x) => ({
      phrase: phrase(x.chunk_en),
      pattern: x.chunk_en,
      options: x.slot_values ?? [],
      note: x.semantic_note ?? '',
      mistakes: { ru: x.l1_interference?.ru ?? '', kk: x.l1_interference?.kk ?? '' },
    })),
    story: { context: c.lso_story?.context_ru ?? '', lines: c.lso_story?.episode_en ?? [] },
    ideas: c.lso_examples_kz ?? [],
    review: (c.scheduled_review ?? []).map((x) => phrase(x.chunk_en)),
    situation: c.teacher_freedom?.situation_constraint ?? '',
    extraWords: (c.vocab_passive_allowed ?? []).map((x) => x.chunk_en),
    teacherNotes: c.metadata?.notes ?? '',
    next: c.preview_next_ru ?? '',
  };
}

/** The platform course: a shared library of ready lessons, and each student's way through it. */
@Injectable()
export class CourseService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(RateLimitService) private readonly limits: RateLimitService,
  ) {}

  async lessons(): Promise<CourseLessonSummary[]> {
    const rows = await this.db.select().from(courseLessons).where(eq(courseLessons.active, true)).orderBy(asc(courseLessons.course), asc(courseLessons.position));
    return rows.map(summary);
  }

  /** The full lesson is the tutor's material (typical mistakes, model answers). */
  async lesson(userId: string, id: string) {
    await this.mustBeTutor(userId);
    return detail(await this.find(id));
  }

  /** Copies a platform lesson into the tutor's own plans (the template stays untouched; the copy is theirs to edit). */
  async toPlan(tutorId: string, id: string): Promise<LessonPlanView> {
    await this.mustBeTutor(tutorId);
    await this.limits.hit([{ key: `plans:write:${tutorId}`, max: 120, windowSec: 3600 }]);
    const l = await this.find(id);
    const [{ n } = { n: 0 }] = await this.db.select({ n: count() }).from(lessonPlans).where(eq(lessonPlans.tutorId, tutorId));
    if (n >= RULES.lessons.maxPlansPerTutor) throw new ApiError(422, 'limit_reached', 'Too many lesson plans', { max: RULES.lessons.maxPlansPerTutor });
    const now = this.clock.now();
    const [row] = await this.db
      .insert(lessonPlans)
      .values({
        tutorId,
        title: `${l.id} · ${l.title}`.slice(0, 120),
        level: l.level,
        content: lessonToPlan(l.content as CourseLessonBody),
        courseLessonId: l.id,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    return planView(row!, 'tutor');
  }

  /** The student's own way through the course. */
  me(userId: string) {
    return this.path(userId, userId);
  }

  /** A tutor sees the course path of a student they have (or had) lessons with — including steps with other tutors. */
  async student(tutorId: string, studentId: string) {
    await this.mustTeach(tutorId, studentId);
    return this.path(studentId, tutorId);
  }

  /**
   * The student finished a course lesson alone (the self-study lesson board). Kept as a «done» step without a tutor;
   * once is enough — a lesson already done (alone or with a tutor) is not marked again. `lessonIds` lets the site move
   * lessons finished before this was saved to the account (they were kept only in the browser).
   */
  async markSelf(userId: string, lessonIds: string[]) {
    await this.limits.hit([{ key: `course:self:${userId}`, max: 200, windowSec: 86_400 }]);
    const ids = [...new Set(lessonIds)];
    const known = ids.length ? (await this.db.select({ id: courseLessons.id }).from(courseLessons).where(inArray(courseLessons.id, ids))).map((r) => r.id) : [];
    const done = known.length
      ? new Set(
          (
            await this.db
              .select({ id: courseSteps.lessonId })
              .from(courseSteps)
              .where(and(eq(courseSteps.studentId, userId), eq(courseSteps.status, 'done'), inArray(courseSteps.lessonId, known)))
          ).map((r) => r.id),
        )
      : new Set<string>();
    const fresh = known.filter((id) => !done.has(id));
    const now = this.clock.now();
    if (fresh.length)
      await this.db
        .insert(courseSteps)
        .values(fresh.map((lessonId) => ({ studentId: userId, tutorId: null, lessonId, status: 'done', createdAt: now, updatedAt: now })))
        .onConflictDoNothing();
    return this.path(userId, userId);
  }

  async addStep(tutorId: string, studentId: string, input: CourseStepInput) {
    await this.mustTeach(tutorId, studentId);
    await this.limits.hit([{ key: `course:steps:${tutorId}`, max: 120, windowSec: 3600 }]);
    await this.find(input.lessonId);
    if (input.bookingId) {
      const [b] = await this.db
        .select({ id: bookings.id })
        .from(bookings)
        .where(and(eq(bookings.id, input.bookingId), eq(bookings.tutorId, tutorId), eq(bookings.studentId, studentId)));
      if (!b) throw new ApiError(404, 'not_found', 'Lesson not found');
    }
    const now = this.clock.now();
    await this.db.insert(courseSteps).values({ studentId, tutorId, ...input, createdAt: now, updatedAt: now });
    return this.path(studentId, tutorId);
  }

  /** Only the tutor who wrote a step can take it back. */
  async removeStep(tutorId: string, id: string) {
    if (!z.uuid().safeParse(id).success) throw new ApiError(404, 'not_found', 'Step not found');
    const [row] = await this.db.select().from(courseSteps).where(and(eq(courseSteps.id, id), eq(courseSteps.tutorId, tutorId)));
    if (!row) throw new ApiError(404, 'not_found', 'Step not found');
    await this.db.delete(courseSteps).where(eq(courseSteps.id, id));
    return this.path(row.studentId, tutorId);
  }

  /** For the data export (as the student, and steps this person wrote as a tutor). */
  async forUser(userId: string) {
    const rows = await this.db
      .select()
      .from(courseSteps)
      .where(or(eq(courseSteps.studentId, userId), eq(courseSteps.tutorId, userId)))
      .orderBy(asc(courseSteps.createdAt));
    return rows.map((s) => ({ role: s.studentId === userId ? 'student' : 'tutor', lessonId: s.lessonId, bookingId: s.bookingId, status: s.status, stoppedAt: s.stoppedAt, note: s.note, createdAt: s.createdAt.toISOString() }));
  }

  /** Names are first names only, as everywhere else between tutors and students. */
  private async path(studentId: string, viewerId: string) {
    const [person] = await this.db.select({ id: users.id, displayName: users.displayName }).from(users).where(eq(users.id, studentId));
    const all = await this.db.select().from(courseLessons).where(eq(courseLessons.course, 'elementary')).orderBy(asc(courseLessons.position));
    const byId = new Map(all.map((l) => [l.id, l]));
    const steps: StepRow[] = await this.db.select().from(courseSteps).where(eq(courseSteps.studentId, studentId)).orderBy(desc(courseSteps.createdAt));
    const tutorIds = [...new Set(steps.map((s) => s.tutorId).filter((x): x is string => !!x))];
    const names = new Map(
      tutorIds.length ? (await this.db.select({ id: users.id, n: users.displayName }).from(users).where(inArray(users.id, tutorIds))).map((u) => [u.id, firstName(u.n)]) : [],
    );
    const done = new Set(steps.filter((s) => s.status === 'done').map((s) => s.lessonId));
    const active = all.filter((l) => l.active);

    let next: { lesson: CourseLessonSummary; reason: 'start' | 'continue' | 'next' } | null = null;
    const latest = steps[0];
    if (!latest) {
      if (active[0]) next = { lesson: summary(active[0]), reason: 'start' };
    } else if (latest.status === 'partial' && !done.has(latest.lessonId) && byId.get(latest.lessonId)?.active) {
      next = { lesson: summary(byId.get(latest.lessonId)!), reason: 'continue' };
    } else {
      const after = byId.get(latest.lessonId)?.position ?? 0;
      const pick = active.find((l) => l.position > after && !done.has(l.id)) ?? active.find((l) => !done.has(l.id));
      if (pick) next = { lesson: summary(pick), reason: 'next' };
    }

    return {
      student: { id: studentId, displayName: firstName(person?.displayName ?? '') },
      total: active.length,
      doneCount: active.filter((l) => done.has(l.id)).length,
      next,
      steps: steps.map((s) => {
        const l = byId.get(s.lessonId);
        return {
          id: s.id,
          lesson: { id: s.lessonId, title: l?.title ?? s.lessonId, module: l?.module ?? '', moduleTitle: l?.moduleTitle ?? { ru: '', kk: '' }, position: l?.position ?? 0 },
          status: s.status as 'done' | 'partial',
          stoppedAt: s.stoppedAt,
          note: s.note,
          bookingId: s.bookingId,
          by: s.tutorId ? { id: s.tutorId, displayName: names.get(s.tutorId) ?? '' } : null,
          mine: s.tutorId === viewerId,
          createdAt: s.createdAt.toISOString(),
        };
      }),
    };
  }

  private async find(id: string): Promise<LessonRow> {
    const [row] = await this.db.select().from(courseLessons).where(eq(courseLessons.id, id));
    if (!row) throw new ApiError(404, 'not_found', 'Course lesson not found');
    return row;
  }

  private async mustBeTutor(userId: string) {
    const rows = await this.db
      .select()
      .from(userRoles)
      .where(and(eq(userRoles.userId, userId), eq(userRoles.role, 'tutor')));
    if (!rows.length) throw new ApiError(403, 'forbidden', 'Only tutors can do this');
  }

  /** A tutor and a student are linked by at least one lesson together (any status). Otherwise 404: never reveal who studies here. */
  private async mustTeach(tutorId: string, studentId: string) {
    if (!z.uuid().safeParse(studentId).success || tutorId === studentId) throw new ApiError(404, 'not_found', 'Student not found');
    const [b] = await this.db
      .select({ id: bookings.id })
      .from(bookings)
      .where(and(eq(bookings.tutorId, tutorId), eq(bookings.studentId, studentId)))
      .limit(1);
    if (!b) throw new ApiError(404, 'not_found', 'Student not found');
  }
}
