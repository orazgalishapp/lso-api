import { Inject, Injectable } from '@nestjs/common';
import { and, count, desc, eq, gte, inArray, isNotNull, sql } from 'drizzle-orm';
import type { Clock } from '../../common/clock.js';
import { CLOCK, DB } from '../../common/tokens.js';
import type { Db } from '../../infra/db/db.js';
import {
  bookings,
  courseLessons,
  courseSteps,
  dailyActivity,
  gameResults,
  studentProfiles,
  testAttempts,
  userMistakes,
  userWords,
  users,
} from '../../infra/db/schema.js';
import { CourseService } from './course.service.js';

const DAY = 86_400_000;

/**
 * Which platform lessons teach each mistake topic (the tutor room's mistake buttons, plus topic codes the AI uses).
 * The course content has no grammar labels, so this map is kept by hand next to the course.
 */
export const LESSONS_FOR_TOPIC: Record<string, string[]> = {
  to_be: ['EL-00-01', 'EL-00-02', 'EL-01-04'],
  articles: ['EL-00-04'],
  tenses: ['EL-01-02', 'EL-01-04', 'EL-02-02'],
  present_simple: ['EL-01-02', 'EL-01-04', 'EL-02-02'],
  third_person_s: ['EL-01-02', 'EL-01-04'],
  questions: ['EL-02-02', 'EL-02-03'],
  word_order: ['EL-02-03', 'EL-02-04'],
  prepositions: ['EL-00-06', 'EL-01-06', 'EL-02-01'],
  pronouns: ['EL-00-03', 'EL-02-05'],
  possessives: ['EL-00-03', 'EL-01-01'],
  have_got: ['EL-00-05'],
  imperative: ['EL-02-06'],
};

/**
 * «Профиль ученика» for a tutor: who the student is, how the lessons and self-study go, and the weak spots
 * (mistake topics) with the platform lessons that teach them. Only for a tutor who has (or had) lessons with
 * the student. If the student turned off «share my mistakes with tutors», the tutor sees only the mistakes
 * marked in their own lessons together.
 */
@Injectable()
export class StudentProfileService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(CourseService) private readonly course: CourseService,
  ) {}

  async get(tutorId: string, studentId: string) {
    const path = await this.course.student(tutorId, studentId); // also checks that they have lessons together
    const now = this.clock.now();
    const since30 = new Date(now.getTime() - 30 * DAY);
    const since28 = new Date(now.getTime() - 28 * DAY).toISOString().slice(0, 10);

    const [[user], [profile], [test]] = await Promise.all([
      this.db.select({ displayName: users.displayName }).from(users).where(eq(users.id, studentId)),
      this.db.select().from(studentProfiles).where(eq(studentProfiles.userId, studentId)),
      this.db
        .select({ level: testAttempts.resultLevel, at: testAttempts.finishedAt })
        .from(testAttempts)
        .where(and(eq(testAttempts.userId, studentId), eq(testAttempts.status, 'finished'), isNotNull(testAttempts.resultLevel)))
        .orderBy(desc(testAttempts.finishedAt))
        .limit(1),
    ]);

    // Lessons: with me, with anyone, and how they ended.
    const all = await this.db
      .select({ id: bookings.id, tutorId: bookings.tutorId, status: bookings.status, startsAt: bookings.startsAt })
      .from(bookings)
      .where(eq(bookings.studentId, studentId));
    const mine = all.filter((b) => b.tutorId === tutorId);
    const done = (xs: typeof all) => xs.filter((b) => b.status === 'completed').length;
    const upcoming = mine.filter((b) => b.status === 'booked' && b.startsAt > now).sort((a, b) => +a.startsAt - +b.startsAt)[0];
    const lastMine = mine.filter((b) => b.status === 'completed').sort((a, b) => +b.startsAt - +a.startsAt)[0];

    // Mistakes: everything, or only from our lessons together when the student does not share.
    const shares = profile?.shareMistakesWithTutor ?? true;
    const mineIds = mine.map((b) => b.id);
    const scope = shares
      ? eq(userMistakes.userId, studentId)
      : and(eq(userMistakes.userId, studentId), eq(userMistakes.source, 'lesson'), mineIds.length ? inArray(userMistakes.sourceId, mineIds) : sql`false`);
    const topics = await this.db
      .select({
        tag: userMistakes.tag,
        total: count(),
        last30: sql<number>`count(*) filter (where ${userMistakes.createdAt} >= ${since30})`,
        lastAt: sql<Date>`max(${userMistakes.createdAt})`,
      })
      .from(userMistakes)
      .where(scope)
      .groupBy(userMistakes.tag);
    // Recent topics weigh more: a mistake from this month counts three times.
    const ranked = topics
      .map((t) => ({ tag: t.tag, total: Number(t.total), last30Days: Number(t.last30), lastAt: new Date(t.lastAt) }))
      .sort((a, b) => b.total + 2 * b.last30Days - (a.total + 2 * a.last30Days) || +b.lastAt - +a.lastAt)
      .slice(0, 5);
    const examples = ranked.length
      ? await this.db
          .select({ tag: userMistakes.tag, wrong: userMistakes.wrong, right: userMistakes.right, createdAt: userMistakes.createdAt })
          .from(userMistakes)
          .where(and(scope, inArray(userMistakes.tag, ranked.map((t) => t.tag))))
          .orderBy(desc(userMistakes.createdAt))
          .limit(100)
      : [];

    // Which of the suggested lessons the student has already finished (then: repeat; else: teach).
    const lessonIds = [...new Set(ranked.flatMap((t) => LESSONS_FOR_TOPIC[t.tag] ?? []))];
    const [lessons, doneSteps] = lessonIds.length
      ? await Promise.all([
          this.db
            .select({ id: courseLessons.id, position: courseLessons.position, title: courseLessons.title })
            .from(courseLessons)
            .where(and(inArray(courseLessons.id, lessonIds), eq(courseLessons.active, true))),
          this.db
            .select({ lessonId: courseSteps.lessonId })
            .from(courseSteps)
            .where(and(eq(courseSteps.studentId, studentId), eq(courseSteps.status, 'done'), inArray(courseSteps.lessonId, lessonIds))),
        ])
      : [[], []];
    const doneSet = new Set(doneSteps.map((s) => s.lessonId));
    const byId = new Map(lessons.map((l) => [l.id, l]));

    // Self-study (only totals; what exactly the student practised stays theirs).
    const [[minutes], [words], [games]] = await Promise.all([
      this.db
        .select({ n: sql<number>`coalesce(sum(${dailyActivity.minutes}), 0)` })
        .from(dailyActivity)
        .where(and(eq(dailyActivity.userId, studentId), gte(dailyActivity.day, since28))),
      this.db.select({ n: count() }).from(userWords).where(eq(userWords.userId, studentId)),
      this.db
        .select({ n: count() })
        .from(gameResults)
        .where(and(eq(gameResults.userId, studentId), gte(gameResults.createdAt, new Date(now.getTime() - 28 * DAY)))),
    ]);

    return {
      student: {
        id: studentId,
        firstName: (user?.displayName ?? '').trim().split(/\s+/)[0] ?? '',
        level: test?.level ?? profile?.level ?? null,
        goals: profile?.goals ?? [],
        interests: profile?.interests ?? [],
        interestsOther: profile?.interestsOther ?? '',
        sharesMistakes: shares,
      },
      lessons: {
        withYou: done(mine),
        total: done(all),
        studentNoShows: all.filter((b) => b.status === 'no_show_student').length,
        lastWithYouAt: lastMine?.startsAt.toISOString() ?? null,
        nextWithYouAt: upcoming?.startsAt.toISOString() ?? null,
      },
      selfStudy: { minutesLast4Weeks: Number(minutes?.n ?? 0), words: Number(words?.n ?? 0), gamesLast4Weeks: Number(games?.n ?? 0) },
      weakSpots: ranked.map((t) => ({
        tag: t.tag,
        total: t.total,
        last30Days: t.last30Days,
        lastAt: t.lastAt.toISOString(),
        examples: examples
          .filter((e) => e.tag === t.tag)
          .slice(0, 3)
          .map((e) => ({ wrong: e.wrong, right: e.right })),
        lessons: (LESSONS_FOR_TOPIC[t.tag] ?? [])
          .map((id) => byId.get(id))
          .filter((l) => l !== undefined)
          .map((l) => ({ id: l.id, position: l.position, title: l.title, done: doneSet.has(l.id) })),
      })),
      course: { doneCount: path.doneCount, total: path.total, next: path.next },
      topics: await this.course.topicList(tutorId, studentId),
    };
  }
}
