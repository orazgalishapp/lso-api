import { Inject, Injectable } from '@nestjs/common';
import { and, count, desc, eq, gt, gte, inArray, isNotNull, isNull, like, notInArray, notLike, or, sql, sum } from 'drizzle-orm';
import type { Clock } from '../../common/clock.js';
import { ApiError } from '../../common/errors.js';
import { CLOCK, CONFIG, DB } from '../../common/tokens.js';
import type { AppConfig } from '../../config/config.js';
import type { Db } from '../../infra/db/db.js';
import {
  bookings,
  dailyActivity,
  gameResults,
  launchItems,
  lessonQuizResults,
  platformStatusWeeks,
  studySets,
  tutorAvailabilityRules,
  tutorProfiles,
  tutorSubscriptionPayments,
  userRoles,
  users,
} from '../../infra/db/schema.js';
import { bookableTutor } from '../tutors/tutors.service.js';
import { type AutoCheck, FEATURES, LAUNCH_PLAN, MANUAL_ITEM_KEYS } from './launch-plan.js';

const DAY = 86_400_000;
/** Monday of the week in Almaty (UTC+5), as YYYY-MM-DD. */
export function weekStartOf(now: Date): string {
  const local = new Date(now.getTime() + 5 * 3_600_000);
  const back = (local.getUTCDay() + 6) % 7;
  return new Date(local.getTime() - back * DAY).toISOString().slice(0, 10);
}

type Numbers = Awaited<ReturnType<PlatformStatusService['numbers']>>;
type WeekData = { pct: number; done: number; total: number; stages: Record<string, { done: number; total: number }>; numbers: Numbers };

/**
 * Admin «Статус платформы»: live health, the launch plan with what is done, the feature map and a weekly history.
 * Automatic steps are written down the first time their check passes, so the date a stage moved stays visible.
 */
@Injectable()
export class PlatformStatusService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(CONFIG) private readonly config: AppConfig,
  ) {}

  private n = async (q: Promise<{ n: number | string | null }[]>) => Number((await q)[0]?.n ?? 0);

  async numbers() {
    const now = this.clock.now();
    const weekAgo = new Date(now.getTime() - 7 * DAY);
    const staff = this.db.select({ id: userRoles.userId }).from(userRoles).where(inArray(userRoles.role, ['tutor', 'admin']));
    const students = this.db
      .select({ n: count() })
      .from(userRoles)
      .innerJoin(users, eq(users.id, userRoles.userId))
      .where(and(eq(userRoles.role, 'student'), eq(users.status, 'active'), notInArray(users.id, staff), or(isNull(users.email), notLike(users.email, '%.test'))));
    // Lessons with a test account (…@uilearn.test etc.) do not count as real progress.
    const testers = this.db.select({ id: users.id }).from(users).where(like(users.email, '%.test'));
    const real = and(notInArray(bookings.studentId, testers), notInArray(bookings.tutorId, testers));
    const bookable = this.db.select({ id: tutorProfiles.userId }).from(tutorProfiles).innerJoin(users, eq(users.id, tutorProfiles.userId)).where(bookableTutor(now));
    const [usersAll, newUsers7d, realStudents, teachersListed, teachersWithHours, teachersWithPrice, teachersWithKaspi, lessonsDone, lessons7d, upcoming, sets, quizzes, games7d, minutes7d, paidSubs] =
      await Promise.all([
        this.n(this.db.select({ n: count() }).from(users).where(eq(users.status, 'active'))),
        this.n(this.db.select({ n: count() }).from(users).where(and(eq(users.status, 'active'), gt(users.createdAt, weekAgo)))),
        this.n(students),
        this.n(this.db.select({ n: count() }).from(tutorProfiles).innerJoin(users, eq(users.id, tutorProfiles.userId)).where(bookableTutor(now))),
        this.n(this.db.select({ n: sql<number>`count(distinct ${tutorAvailabilityRules.tutorId})` }).from(tutorAvailabilityRules).where(inArray(tutorAvailabilityRules.tutorId, bookable))),
        this.n(this.db.select({ n: count() }).from(tutorProfiles).where(and(inArray(tutorProfiles.userId, bookable), isNotNull(tutorProfiles.lessonPriceKzt)))),
        this.n(this.db.select({ n: count() }).from(tutorProfiles).where(and(inArray(tutorProfiles.userId, bookable), or(isNotNull(tutorProfiles.kaspiPhone), isNotNull(tutorProfiles.kaspiPayUrl))))),
        this.n(this.db.select({ n: count() }).from(bookings).where(and(eq(bookings.status, 'completed'), real))),
        this.n(this.db.select({ n: count() }).from(bookings).where(and(eq(bookings.status, 'completed'), real, gt(bookings.startsAt, weekAgo)))),
        this.n(this.db.select({ n: count() }).from(bookings).where(and(inArray(bookings.status, ['booked', 'in_progress']), real, gt(bookings.endsAt, now)))),
        this.n(this.db.select({ n: count() }).from(studySets)),
        this.n(this.db.select({ n: count() }).from(lessonQuizResults)),
        this.n(this.db.select({ n: count() }).from(gameResults).where(gt(gameResults.createdAt, weekAgo))),
        this.n(this.db.select({ n: sum(dailyActivity.minutes) }).from(dailyActivity).where(gte(dailyActivity.day, weekAgo.toISOString().slice(0, 10)))),
        this.n(this.db.select({ n: count() }).from(tutorSubscriptionPayments).where(and(eq(tutorSubscriptionPayments.method, 'manual'), gt(tutorSubscriptionPayments.amountKzt, 0)))),
      ]);
    return { usersAll, newUsers7d, realStudents, teachersListed, teachersWithHours, teachersWithPrice, teachersWithKaspi, lessonsDone, lessons7d, upcoming, sets, quizzes, games7d, minutes7d, paidSubs };
  }

  private checks(x: Numbers): Record<AutoCheck, boolean> {
    const c = this.config;
    return {
      server: true,
      email: c.EMAIL_PROVIDER === 'smtp',
      teachersListed: x.teachersListed > 0,
      teacherHours: x.teachersWithHours > 0,
      teacherPrice: x.teachersWithPrice > 0,
      teacherKaspi: x.teachersWithKaspi > 0,
      realStudent: x.realStudents > 0,
      firstLesson: x.lessonsDone > 0,
      codesByEmail: !c.DEV_SHOW_CODES,
      secBreach: c.EMAIL_PROVIDER === 'smtp',
      siteOpen: c.SITE_ACCESS === 'open',
      aiOn: Boolean(c.ANTHROPIC_API_KEY) && c.AI_EXTERNAL_APPROVED,
      firstPaidSubscription: x.paidSubs > 0,
      tenLessons: x.lessonsDone >= 10,
    };
  }

  /** Writes the first date an automatic step passed (and clears it if it stops passing, e.g. email switched off). */
  private async recordAuto(passed: Record<AutoCheck, boolean>) {
    const now = this.clock.now();
    const rows = await this.db.select().from(launchItems);
    const known = new Map(rows.map((r) => [r.key, r]));
    for (const stage of LAUNCH_PLAN)
      for (const item of stage.items) {
        if (!item.auto) continue;
        const ok = passed[item.auto];
        const row = known.get(item.key);
        if (ok && !row?.doneAt) {
          await this.db
            .insert(launchItems)
            .values({ key: item.key, doneAt: now, updatedAt: now })
            .onConflictDoUpdate({ target: launchItems.key, set: { doneAt: now, updatedAt: now } });
          known.set(item.key, { key: item.key, doneAt: now, doneBy: null, note: row?.note ?? '', updatedAt: now });
        } else if (!ok && row?.doneAt) {
          await this.db.update(launchItems).set({ doneAt: null, updatedAt: now }).where(eq(launchItems.key, item.key));
          known.set(item.key, { ...row, doneAt: null });
        }
      }
    return known;
  }

  /** Pre-fills a manual item as done (with a note) the first time, for facts verified by hand. Never overrides an existing row, so an admin's untick stays. */
  private async recordSeed() {
    const now = this.clock.now();
    const have = new Set((await this.db.select({ key: launchItems.key }).from(launchItems)).map((r) => r.key));
    for (const stage of LAUNCH_PLAN)
      for (const item of stage.items)
        if (item.seed && !have.has(item.key))
          await this.db
            .insert(launchItems)
            .values({ key: item.key, doneAt: new Date(item.seed.at), note: item.seed.note, updatedAt: now })
            .onConflictDoNothing();
  }

  private async build() {
    const numbers = await this.numbers();
    const passed = this.checks(numbers);
    await this.recordSeed();
    const rows = await this.recordAuto(passed);
    const stages = LAUNCH_PLAN.map((s) => {
      const items = s.items.map((i) => {
        const r = rows.get(i.key);
        return {
          key: i.key,
          title: i.title,
          hint: i.hint,
          auto: Boolean(i.auto),
          done: Boolean(r?.doneAt),
          doneAt: r?.doneAt?.toISOString() ?? null,
          note: r?.note ?? '',
        };
      });
      return { key: s.key, title: s.title, goal: s.goal, items, done: items.filter((i) => i.done).length, total: items.length };
    });
    const done = stages.reduce((a, s) => a + s.done, 0);
    const total = stages.reduce((a, s) => a + s.total, 0);
    const current = stages.find((s) => s.done < s.total)?.key ?? null;
    return { numbers, passed, stages, done, total, pct: Math.round((done / Math.max(total, 1)) * 100), current };
  }

  private weekData(b: Awaited<ReturnType<PlatformStatusService['build']>>): WeekData {
    return {
      pct: b.pct,
      done: b.done,
      total: b.total,
      stages: Object.fromEntries(b.stages.map((s) => [s.key, { done: s.done, total: s.total }])),
      numbers: b.numbers,
    };
  }

  /** The admin page. */
  async status() {
    const b = await this.build();
    const now = this.clock.now();
    const thisWeek = weekStartOf(now);
    const weeks = await this.db.select().from(platformStatusWeeks).orderBy(desc(platformStatusWeeks.weekStart)).limit(26);
    // This week is always shown live; earlier weeks as they were saved.
    const history = [
      { weekStart: thisWeek, ...this.weekData(b), live: true },
      ...weeks.filter((w) => w.weekStart !== thisWeek).map((w) => ({ weekStart: w.weekStart, ...(w.data as WeekData), live: false })),
    ].reverse();
    const weekAgo = now.getTime() - 7 * DAY;
    const recent = b.stages
      .flatMap((s) => s.items.filter((i) => i.doneAt && Date.parse(i.doneAt) > weekAgo).map((i) => ({ key: i.key, title: i.title, stage: s.title, doneAt: i.doneAt! })))
      .sort((x, y) => y.doneAt.localeCompare(x.doneAt));
    const c = this.config;
    return {
      generatedAt: now.toISOString(),
      health: {
        api: true,
        database: true,
        email: c.EMAIL_PROVIDER,
        codesOnScreen: c.DEV_SHOW_CODES,
        access: c.SITE_ACCESS,
        video: Boolean(c.LIVEKIT_URL),
        ai: b.passed.aiOn,
      },
      numbers: b.numbers,
      pct: b.pct,
      done: b.done,
      total: b.total,
      current: b.current,
      stages: b.stages,
      recent,
      weeks: history,
      features: FEATURES,
    };
  }

  /** An admin ticks (or unticks) a manual step. */
  async setItem(key: string, done: boolean, note: string | undefined, adminId: string) {
    if (!MANUAL_ITEM_KEYS.has(key)) throw new ApiError(404, 'not_found', 'Unknown or automatic step');
    const now = this.clock.now();
    const set = { doneAt: done ? now : null, doneBy: done ? adminId : null, updatedAt: now, ...(note !== undefined ? { note } : {}) };
    await this.db
      .insert(launchItems)
      .values({ key, ...set, note: note ?? '' })
      .onConflictDoUpdate({ target: launchItems.key, set });
  }

  /** Background job: once per week (Monday, Almaty) saves how things stood. Cheap when already saved. */
  async snapshotWeek() {
    const week = weekStartOf(this.clock.now());
    const [have] = await this.db.select({ w: platformStatusWeeks.weekStart }).from(platformStatusWeeks).where(eq(platformStatusWeeks.weekStart, week));
    if (have) return { saved: false, week };
    const b = await this.build();
    await this.db.insert(platformStatusWeeks).values({ weekStart: week, data: this.weekData(b) }).onConflictDoNothing();
    return { saved: true, week };
  }
}
