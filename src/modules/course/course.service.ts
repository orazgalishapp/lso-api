import { Inject, Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, inArray, notInArray, or } from 'drizzle-orm';
import { z } from 'zod';
import type { Clock } from '../../common/clock.js';
import { ApiError } from '../../common/errors.js';
import { RateLimitService } from '../../common/rate-limit.service.js';
import { CLOCK, DB } from '../../common/tokens.js';
import { RULES } from '../../config/config.js';
import type { Db } from '../../infra/db/db.js';
import { bookings, courseLessons, courseSteps, lessonPlans, lessonTopics, studentProfiles, tutorProfiles, testAttempts, userRoles, users } from '../../infra/db/schema.js';
import { type LessonPlanView, planView } from '../bookings/lesson-plans.service.js';
import { ADAPT_RULE } from './adapt.js';
import { COURSE_LEVELS, type CourseId, EXTRA_COURSES, START_BY_LEVEL } from './levels.js';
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

/** A teacher's topic for a student's lessons; `lessonId` null = every lesson, an empty topic removes it. */
export const lessonTopicSchema = z.strictObject({
  lessonId: z.string().trim().min(1).max(40).nullable().default(null),
  topic: z.string().trim().max(200),
});
export type LessonTopicInput = z.output<typeof lessonTopicSchema>;
const MAX_TOPICS = 50;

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
    const rows = await this.db.select().from(courseLessons).where(eq(courseLessons.active, true)).orderBy(asc(courseLessons.position));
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

  /** The topics this tutor set for the student's lessons. */
  async topics(tutorId: string, studentId: string) {
    await this.mustTeach(tutorId, studentId);
    return { items: await this.topicList(tutorId, studentId) };
  }

  async topicList(tutorId: string, studentId: string) {
    const rows = await this.db
      .select()
      .from(lessonTopics)
      .where(and(eq(lessonTopics.studentId, studentId), eq(lessonTopics.tutorId, tutorId)))
      .orderBy(asc(lessonTopics.lessonId));
    return rows.map((r) => ({ lessonId: r.lessonId || null, topic: r.topic, updatedAt: r.updatedAt.toISOString() }));
  }

  /** A tutor sets (or with an empty topic, removes) the topic of a student's lessons: one lesson or all of them. */
  async setTopic(tutorId: string, studentId: string, input: LessonTopicInput) {
    await this.mustTeach(tutorId, studentId);
    await this.limits.hit([{ key: `course:topic:${tutorId}`, max: 120, windowSec: 3600 }]);
    const lessonId = input.lessonId ? (await this.find(input.lessonId)).id : '';
    const where = and(eq(lessonTopics.studentId, studentId), eq(lessonTopics.tutorId, tutorId), eq(lessonTopics.lessonId, lessonId));
    if (!input.topic) await this.db.delete(lessonTopics).where(where);
    else {
      const [{ n } = { n: 0 }] = await this.db
        .select({ n: count() })
        .from(lessonTopics)
        .where(and(eq(lessonTopics.studentId, studentId), eq(lessonTopics.tutorId, tutorId)));
      const [had] = await this.db.select({ id: lessonTopics.id }).from(lessonTopics).where(where);
      if (!had && n >= MAX_TOPICS) throw new ApiError(422, 'limit_reached', 'Too many lesson topics', { max: MAX_TOPICS });
      const now = this.clock.now();
      await this.db
        .insert(lessonTopics)
        .values({ studentId, tutorId, lessonId, topic: input.topic, createdAt: now, updatedAt: now })
        .onConflictDoUpdate({ target: [lessonTopics.studentId, lessonTopics.tutorId, lessonTopics.lessonId], set: { topic: input.topic, updatedAt: now } });
    }
    return { items: await this.topicList(tutorId, studentId) };
  }

  /**
   * The brief for Асель before a course lesson: the lesson's default situation, the student's interests, the teacher's
   * topic (this lesson's first, then «all lessons»; the latest one when several teachers set one) and the shared rule
   * of what may change. Only the student themself gets it.
   */
  async brief(studentId: string, lessonId: string) {
    const l = await this.find(lessonId);
    const c = l.content as CourseLessonBody;
    const [profile] = await this.db
      .select({ interests: studentProfiles.interests, interestsOther: studentProfiles.interestsOther })
      .from(studentProfiles)
      .where(eq(studentProfiles.userId, studentId));
    const rows = await this.db
      .select({ lessonId: lessonTopics.lessonId, topic: lessonTopics.topic, tutorId: lessonTopics.tutorId, updatedAt: lessonTopics.updatedAt })
      .from(lessonTopics)
      .where(and(eq(lessonTopics.studentId, studentId), inArray(lessonTopics.lessonId, [l.id, ''])))
      .orderBy(desc(lessonTopics.updatedAt));
    const pick = rows.find((r) => r.lessonId === l.id) ?? rows.find((r) => r.lessonId === '');
    let by = '';
    if (pick) {
      const [u] = await this.db.select({ n: users.displayName }).from(users).where(eq(users.id, pick.tutorId));
      by = firstName(u?.n ?? '');
    }
    return {
      lesson: { id: l.id, title: l.title, level: l.level, situation: c.teacher_freedom?.situation_constraint ?? '' },
      interests: (profile?.interests ?? []) as string[],
      interestsOther: profile?.interestsOther ?? '',
      topic: pick ? { text: pick.topic, scope: pick.lessonId ? ('lesson' as const) : ('all' as const), by } : null,
      rule: ADAPT_RULE,
    };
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

  /**
   * Names are first names only, as everywhere else between tutors and students.
   * The platform sets the level, the student never picks it (owner's decision 2026-12-30): the level test (or «с нуля»)
   * gives the first course; lessons after that can move it — see `level()`. `basis: 'none'` = nothing to go by yet:
   * the site offers the test before it shows the programme. The old hand-picked `student_profiles.course` is ignored.
   */
  private async path(studentId: string, viewerId: string) {
    const [person] = await this.db.select({ id: users.id, displayName: users.displayName }).from(users).where(eq(users.id, studentId));
    const [profile] = await this.db.select({ level: studentProfiles.level, source: studentProfiles.levelSource }).from(studentProfiles).where(eq(studentProfiles.userId, studentId));
    const every = await this.db.select().from(courseLessons).orderBy(asc(courseLessons.position));
    const byId = new Map(every.map((l) => [l.id, l]));
    const steps: StepRow[] = await this.db.select().from(courseSteps).where(eq(courseSteps.studentId, studentId)).orderBy(desc(courseSteps.createdAt));
    const tutorIds = [...new Set(steps.map((s) => s.tutorId).filter((x): x is string => !!x))];
    const names = new Map(
      tutorIds.length ? (await this.db.select({ id: users.id, n: users.displayName }).from(users).where(inArray(users.id, tutorIds))).map((u) => [u.id, firstName(u.n)]) : [],
    );
    const done = new Set(steps.filter((s) => s.status === 'done').map((s) => s.lessonId));
    const activeOf = (c: string) => every.filter((l) => l.course === c && l.active);
    const levels = COURSE_LEVELS.filter((c) => activeOf(c.id).length > 0);
    const [test] = await this.db
      .select({ at: testAttempts.finishedAt })
      .from(testAttempts)
      .where(and(eq(testAttempts.userId, studentId), eq(testAttempts.kind, 'placement'), eq(testAttempts.status, 'finished')))
      .orderBy(desc(testAttempts.finishedAt))
      .limit(1);
    const start = (profile?.level && START_BY_LEVEL[profile.level]) || null;
    const { course, basis } = this.level({
      levels: levels.map((c) => c.id),
      start,
      startBasis: profile?.source === 'test' ? 'test' : 'beginner',
      testAt: profile?.source === 'test' ? (test?.at ?? null) : null,
      steps: [...steps].reverse().map((s) => ({ course: byId.get(s.lessonId)?.course ?? '', byTutor: !!s.tutorId, at: s.createdAt })),
      finished: (c) => activeOf(c).every((l) => done.has(l.id)),
    });

    const active = activeOf(course);
    let next: { lesson: CourseLessonSummary; reason: 'start' | 'continue' | 'next' } | null = null;
    const latest = steps.find((s) => byId.get(s.lessonId)?.course === course);
    if (!latest) {
      const pick = active.find((l) => !done.has(l.id));
      if (pick) next = { lesson: summary(pick), reason: 'start' };
    } else if (latest.status === 'partial' && !done.has(latest.lessonId) && byId.get(latest.lessonId)?.active) {
      next = { lesson: summary(byId.get(latest.lessonId)!), reason: 'continue' };
    } else {
      const after = byId.get(latest.lessonId)?.position ?? 0;
      const pick = active.find((l) => l.position > after && !done.has(l.id)) ?? active.find((l) => !done.has(l.id));
      if (pick) next = { lesson: summary(pick), reason: 'next' };
    }

    return {
      student: { id: studentId, displayName: firstName(person?.displayName ?? '') },
      course: { id: course, basis, testLevel: profile?.source === 'test' ? (profile.level ?? null) : null },
      courses: levels.map((c) => ({ id: c.id, title: c.title, total: activeOf(c.id).length, doneCount: activeOf(c.id).filter((l) => done.has(l.id)).length })),
      // Optional courses: shown next to the level, never picked by the platform.
      extras: EXTRA_COURSES.filter((c) => activeOf(c.id).length > 0).map((c) => ({
        id: c.id,
        title: c.title,
        total: activeOf(c.id).length,
        doneCount: activeOf(c.id).filter((l) => done.has(l.id)).length,
      })),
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

  /**
   * Which level the student is on. Start: the level test («beginner» → Elementary). Then the lessons after the test, oldest
   * first: a tutor's step moves the student to that lesson's level; a lesson done alone never moves them down (an old
   * lesson repeated for practice is not a new level). A level that is all done → the next one.
   */
  private level(p: {
    levels: CourseId[];
    start: CourseId | null;
    startBasis: 'test' | 'beginner';
    testAt: Date | null;
    steps: Array<{ course: string; byTutor: boolean; at: Date }>;
    finished: (c: CourseId) => boolean;
  }): { course: CourseId; basis: 'test' | 'beginner' | 'progress' | 'none' } {
    let i = p.start ? p.levels.indexOf(p.start) : -1;
    let basis: 'test' | 'beginner' | 'progress' | 'none' = i >= 0 ? p.startBasis : 'none';
    for (const s of p.steps) {
      if (p.testAt && s.at <= p.testAt) continue;
      const at = p.levels.indexOf(s.course as CourseId);
      if (at < 0 || at === i || (!s.byTutor && at < i)) continue;
      i = at;
      basis = 'progress';
    }
    while (i >= 0 && i < p.levels.length - 1 && p.finished(p.levels[i]!)) {
      i += 1;
      basis = 'progress';
    }
    return { course: p.levels[Math.max(i, 0)] ?? 'elementary', basis };
  }

  private async find(id: string): Promise<LessonRow> {
    const [row] = await this.db.select().from(courseLessons).where(eq(courseLessons.id, id));
    if (!row) throw new ApiError(404, 'not_found', 'Course lesson not found');
    return row;
  }

  /** Only an approved tutor (role + approved profile). Applicants/suspended/disabled are refused. */
  private async mustBeTutor(userId: string) {
    const rows = await this.db
      .select({ u: userRoles.userId })
      .from(userRoles)
      .innerJoin(tutorProfiles, eq(tutorProfiles.userId, userRoles.userId))
      .where(and(eq(userRoles.userId, userId), eq(userRoles.role, 'tutor'), eq(tutorProfiles.status, 'approved')));
    if (!rows.length) throw new ApiError(403, 'forbidden', 'Only approved tutors can do this');
  }

  /** A tutor and a student are linked by at least one lesson that was not cancelled. Otherwise 404: never reveal who studies here. */
  async mustTeach(tutorId: string, studentId: string) {
    if (!z.uuid().safeParse(studentId).success || tutorId === studentId) throw new ApiError(404, 'not_found', 'Student not found');
    const [b] = await this.db
      .select({ id: bookings.id })
      .from(bookings)
      .where(
        and(
          eq(bookings.tutorId, tutorId),
          eq(bookings.studentId, studentId),
          notInArray(bookings.status, ['cancelled_by_student', 'cancelled_by_tutor', 'cancelled_by_admin']),
        ),
      )
      .limit(1);
    if (!b) throw new ApiError(404, 'not_found', 'Student not found');
  }
}
