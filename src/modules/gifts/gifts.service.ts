import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, arrayOverlaps, asc, count, desc, eq, exists, gt, gte, inArray, isNull, lte, max, not, notExists, or, type SQL, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Clock } from '../../common/clock.js';
import { ApiError } from '../../common/errors.js';
import { CLOCK, DB } from '../../common/tokens.js';
import type { Db } from '../../infra/db/db.js';
import { dailyActivity, giftCampaigns, giftGrants, studentPlanLessons, studentPlanPayments, studentProfiles, studentTags, trialSettings, userRoles, users } from '../../infra/db/schema.js';
import { EntitlementsService } from '../learning/entitlements.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { GOALS, INTERESTS } from '../onboarding/onboarding.schemas.js';
import { StudentPlanService } from '../plan/student-plan.service.js';

const DAY = 86_400_000;
/** What one lesson with Асель costs us in AI, for the estimate before giving (measured on one test lesson, 2026-12-28; voice not included). */
export const LESSON_COST_KZT = 270;

const tagSchema = z.string().trim().toLowerCase().min(1).max(40);
const days = z.number().int().min(1).max(365);
const age = z.number().int().min(16).max(100);

/** Every condition that is set must be true (inside one list — any of the values). */
export const filterSchema = z
  .strictObject({
    who: z.literal('filter'),
    tags: z.array(tagSchema).max(20).optional(),
    notTags: z.array(tagSchema).max(20).optional(),
    /** `none` = the level is not known yet. */
    levels: z.array(z.enum(['A1', 'A2', 'B1', 'B2', 'C1', 'none'])).max(6).optional(),
    interests: z.array(z.enum(INTERESTS)).max(INTERESTS.length).optional(),
    goals: z.array(z.enum(GOALS)).max(GOALS.length).optional(),
    explainLang: z.enum(['ru', 'kk']).optional(),
    birthday: z.enum(['today', 'week', 'month']).optional(),
    ageMin: age.optional(),
    ageMax: age.optional(),
    /** Signed up in the last N days / longer than N days ago. */
    newerThanDays: days.optional(),
    olderThanDays: days.optional(),
    /** Did not study for N days. */
    inactiveDays: days.optional(),
    neverPaid: z.literal(true).optional(),
    /** No free lessons from us in the last N days. */
    noGiftDays: days.optional(),
  })
  .refine((f) => f.ageMin === undefined || f.ageMax === undefined || f.ageMin <= f.ageMax, { path: ['ageMax'], message: 'ageMax is below ageMin' })
  .refine((f) => Object.entries(f).some(([k, v]) => k !== 'who' && k !== 'noGiftDays' && v !== undefined && !(Array.isArray(v) && !v.length)), { message: 'Set at least one condition' });
export const audienceSchema = z.union([
  z.strictObject({ who: z.literal('all'), noGiftDays: days.optional() }),
  filterSchema,
  z.strictObject({ who: z.literal('people'), ids: z.array(z.uuid()).min(1).max(200) }),
]);
export type Audience = z.output<typeof audienceSchema>;

export const previewSchema = z.strictObject({ audience: audienceSchema });
export const giftSchema = z
  .strictObject({
    name: z.string().trim().min(2).max(80),
    lessons: z.number().int().min(1).max(12),
    clubPasses: z.number().int().min(0).max(4).default(0),
    validDays: z.number().int().min(1).max(90),
    maxGifts: z.number().int().min(1).max(10_000),
    auto: z.boolean(),
    audience: audienceSchema,
  })
  .refine((g) => !g.auto || g.audience.who !== 'people', { path: ['auto'], message: 'Chosen people get the lessons once' });
export const giftStatusSchema = z.strictObject({ status: z.enum(['active', 'paused', 'finished']) });
export const trialSchema = z.strictObject({ days: z.number().int().min(0).max(60) });
export const tagsSchema = z.strictObject({ tags: z.array(tagSchema).max(20) });

/** «MM-DD» → the year of that birthday, for the days the choice covers (Almaty calendar). */
export function birthdayDays(when: 'today' | 'week' | 'month', now: Date): Map<string, string> {
  const today = new Date(now.getTime() + 5 * 3_600_000);
  const at = (add: number) => new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + add));
  const list: Date[] = [];
  if (when === 'month') {
    for (let d = at(1 - today.getUTCDate()); d.getUTCMonth() === today.getUTCMonth(); d = new Date(d.getTime() + DAY)) list.push(d);
  } else for (let i = 0; i < (when === 'today' ? 1 : 7); i++) list.push(at(i));
  const out = new Map<string, string>();
  for (const d of list) {
    const year = d.getUTCFullYear();
    const key = d.toISOString().slice(5, 10);
    out.set(key, String(year));
    // Born on 29 February: on the 28th when the year has no 29th.
    if (key === '02-28' && new Date(Date.UTC(year, 1, 29)).getUTCMonth() !== 1) out.set('02-29', String(year));
  }
  return out;
}

/**
 * Free lessons the admins give: to everyone, to students who fit conditions (labels, level, birthday …) or to chosen
 * people; once, or automatically from now on. The lessons go into the same counter as bought sets, with 0 ₸ paid.
 */
@Injectable()
export class GiftsService {
  private readonly log = new Logger('Gifts');

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(StudentPlanService) private readonly plan: StudentPlanService,
    @Inject(EntitlementsService) private readonly entitlements: EntitlementsService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
  ) {}

  // ------------------------------------------------------------ who

  /** Active students who fit, oldest accounts first. */
  private async find(a: Audience): Promise<{ id: string; displayName: string; level: string | null; period: string }[]> {
    const now = this.clock.now();
    const ago = (d: number) => new Date(now.getTime() - d * DAY);
    const conds: (SQL | undefined)[] = [
      eq(users.status, 'active'),
      exists(this.db.select({ x: sql`1` }).from(userRoles).where(and(eq(userRoles.userId, users.id), eq(userRoles.role, 'student')))),
    ];
    if (a.who === 'people') conds.push(inArray(users.id, a.ids));
    // Admins often have a student role too, to look around: they get a gift only when chosen by name.
    else conds.push(notExists(this.db.select({ x: sql`1` }).from(userRoles).where(and(eq(userRoles.userId, users.id), eq(userRoles.role, 'admin')))));
    if (a.who !== 'people' && a.noGiftDays) {
      conds.push(
        notExists(
          this.db.select({ x: sql`1` }).from(studentPlanPayments).where(and(eq(studentPlanPayments.studentId, users.id), eq(studentPlanPayments.method, 'trial'), gt(studentPlanPayments.createdAt, ago(a.noGiftDays)))),
        ),
      );
    }
    let birthdays: Map<string, string> | null = null;
    if (a.who === 'filter') {
      const tagged = (tags: string[]) => this.db.select({ x: sql`1` }).from(studentTags).where(and(eq(studentTags.studentId, users.id), inArray(studentTags.tag, tags)));
      if (a.tags?.length) conds.push(exists(tagged(a.tags)));
      if (a.notTags?.length) conds.push(notExists(tagged(a.notTags)));
      if (a.levels?.length) {
        const known = a.levels.filter((l) => l !== 'none');
        conds.push(or(known.length ? inArray(studentProfiles.level, known) : undefined, a.levels.includes('none') ? isNull(studentProfiles.level) : undefined));
      }
      if (a.interests?.length) conds.push(arrayOverlaps(studentProfiles.interests, a.interests));
      if (a.goals?.length) conds.push(arrayOverlaps(studentProfiles.goals, a.goals));
      if (a.explainLang) conds.push(eq(studentProfiles.explainLang, a.explainLang));
      if (a.birthday) {
        birthdays = birthdayDays(a.birthday, now);
        conds.push(inArray(sql`to_char(${users.birthDate}, 'MM-DD')`, [...birthdays.keys()]));
      }
      const born = (years: number) => {
        const d = new Date(now.getTime() + 5 * 3_600_000);
        d.setUTCFullYear(d.getUTCFullYear() - years);
        return d.toISOString().slice(0, 10);
      };
      if (a.ageMin !== undefined) conds.push(lte(users.birthDate, born(a.ageMin)));
      if (a.ageMax !== undefined) conds.push(gt(users.birthDate, born(a.ageMax + 1)));
      if (a.newerThanDays) conds.push(gte(users.createdAt, ago(a.newerThanDays)));
      if (a.olderThanDays) conds.push(lte(users.createdAt, ago(a.olderThanDays)));
      if (a.inactiveDays) {
        const since = new Date(ago(a.inactiveDays).getTime() + 5 * 3_600_000).toISOString().slice(0, 10);
        conds.push(lte(users.createdAt, ago(a.inactiveDays)), notExists(this.db.select({ x: sql`1` }).from(dailyActivity).where(and(eq(dailyActivity.userId, users.id), gt(dailyActivity.day, since)))));
      }
      if (a.neverPaid) {
        conds.push(not(exists(this.db.select({ x: sql`1` }).from(studentPlanPayments).where(and(eq(studentPlanPayments.studentId, users.id), eq(studentPlanPayments.method, 'manual'), gt(studentPlanPayments.amountKzt, 0))))));
      }
    }
    const rows = await this.db
      .select({ id: users.id, displayName: users.displayName, level: studentProfiles.level, birthDate: users.birthDate })
      .from(users)
      .leftJoin(studentProfiles, eq(studentProfiles.userId, users.id))
      .where(and(...conds))
      .orderBy(asc(users.createdAt), asc(users.id));
    return rows.map(({ birthDate, ...r }) => ({ ...r, period: birthdays?.get(birthDate?.slice(5) ?? '') ?? '' }));
  }

  async preview(a: Audience) {
    const found = await this.find(a);
    return { total: found.length, sample: found.slice(0, 100).map((p) => ({ id: p.id, displayName: p.displayName, level: p.level })), lessonCostKzt: LESSON_COST_KZT };
  }

  // ------------------------------------------------------------ campaigns

  async create(adminId: string, g: z.output<typeof giftSchema>) {
    const now = this.clock.now();
    const [row] = await this.db.insert(giftCampaigns).values({ ...g, createdBy: adminId, createdAt: now, updatedAt: now }).returning();
    const given = await this.run(row!.id);
    return { id: row!.id, given };
  }

  /** Paused campaigns give nothing; a finished one never starts again. */
  async setStatus(id: string, status: z.output<typeof giftStatusSchema>['status']) {
    if (!z.uuid().safeParse(id).success) throw new ApiError(404, 'not_found', 'Not found');
    return this.db.transaction(async (tx) => {
      const [c] = await tx.select().from(giftCampaigns).where(eq(giftCampaigns.id, id)).for('update');
      if (!c) throw new ApiError(404, 'not_found', 'Not found');
      if (c.status === 'finished') throw new ApiError(422, 'offer_closed', 'Already finished');
      await tx.update(giftCampaigns).set({ status, updatedAt: this.clock.now() }).where(eq(giftCampaigns.id, id));
      return { name: c.name, before: c.status };
    });
  }

  /** Background job: automatic campaigns, and a one-time gift that was interrupted. */
  async tick(): Promise<number> {
    const active = await this.db.select({ id: giftCampaigns.id }).from(giftCampaigns).where(eq(giftCampaigns.status, 'active'));
    let n = 0;
    for (const c of active) {
      try {
        n += await this.run(c.id);
      } catch (err) {
        this.log.error(`campaign ${c.id}: ${(err as Error).message}`);
      }
    }
    return n;
  }

  private async run(id: string): Promise<number> {
    const [c] = await this.db.select().from(giftCampaigns).where(eq(giftCampaigns.id, id));
    if (!c || c.status !== 'active') return 0;
    const had = new Set((await this.db.select({ s: giftGrants.studentId, p: giftGrants.period }).from(giftGrants).where(eq(giftGrants.campaignId, id))).map((r) => `${r.s}|${r.p}`));
    let given = 0;
    let more = true;
    for (const s of await this.find(audienceSchema.parse(c.audience))) {
      if (had.has(`${s.id}|${s.period}`)) continue;
      const r = await this.give(id, s.id, s.period);
      if (r === 'stop') {
        more = false;
        break;
      }
      if (r === 'given') given++;
    }
    if (!c.auto && more) await this.db.update(giftCampaigns).set({ status: 'finished', updatedAt: this.clock.now() }).where(and(eq(giftCampaigns.id, id), eq(giftCampaigns.status, 'active')));
    return given;
  }

  /** One student. The campaign row is locked, so a pause works at once and the maximum is never passed. */
  private async give(campaignId: string, studentId: string, period: string): Promise<'given' | 'had' | 'stop'> {
    const now = this.clock.now();
    const r = await this.db.transaction(async (tx) => {
      const [c] = await tx.select().from(giftCampaigns).where(eq(giftCampaigns.id, campaignId)).for('update');
      if (!c || c.status !== 'active') return 'stop' as const;
      const [n] = await tx.select({ n: count() }).from(giftGrants).where(eq(giftGrants.campaignId, campaignId));
      if (Number(n!.n) >= c.maxGifts) {
        await tx.update(giftCampaigns).set({ status: 'finished', updatedAt: now }).where(eq(giftCampaigns.id, campaignId));
        return 'stop' as const;
      }
      const [grant] = await tx.insert(giftGrants).values({ campaignId, studentId, period, createdAt: now }).onConflictDoNothing().returning({ id: giftGrants.id });
      if (!grant) return 'had' as const;
      return this.plan.gift(tx as unknown as Db, studentId, { lessons: c.lessons, clubPasses: c.clubPasses, validDays: c.validDays, note: c.name });
    });
    if (typeof r === 'string') return r;
    await this.notifications.planGift(studentId, r);
    return 'given';
  }

  /** The admin page: the free days after sign-up, every campaign with its results, the labels in use. */
  async page() {
    const trial = (await this.entitlements.trialRule())(this.clock.now());
    const rows = await this.db.select().from(giftCampaigns).orderBy(desc(giftCampaigns.createdAt)).limit(100);
    const after = (t: SQL) => sql<number>`count(distinct ${giftGrants.studentId}) filter (where ${t})::int`;
    const stats = rows.length
      ? await this.db
          .select({
            id: giftGrants.campaignId,
            given: count(),
            last: max(giftGrants.createdAt),
            started: after(sql`exists (select 1 from ${studentPlanLessons} where ${studentPlanLessons.studentId} = ${giftGrants.studentId} and ${studentPlanLessons.startedAt} >= ${giftGrants.createdAt})`),
            bought: after(sql`exists (select 1 from ${studentPlanPayments} where ${studentPlanPayments.studentId} = ${giftGrants.studentId} and ${studentPlanPayments.method} = 'manual' and ${studentPlanPayments.amountKzt} > 0 and ${studentPlanPayments.createdAt} >= ${giftGrants.createdAt})`),
          })
          .from(giftGrants)
          .where(inArray(giftGrants.campaignId, rows.map((r) => r.id)))
          .groupBy(giftGrants.campaignId)
      : [];
    const by = new Map(stats.map((s) => [s.id, s]));
    const tags = await this.db.select({ tag: studentTags.tag, students: count() }).from(studentTags).groupBy(studentTags.tag).orderBy(asc(studentTags.tag));
    return {
      trialDays: trial,
      lessonCostKzt: LESSON_COST_KZT,
      tags,
      items: rows.map((c) => {
        const s = by.get(c.id);
        return {
          id: c.id,
          name: c.name,
          lessons: c.lessons,
          clubPasses: c.clubPasses,
          validDays: c.validDays,
          maxGifts: c.maxGifts,
          auto: c.auto,
          status: c.status as 'active' | 'paused' | 'finished',
          audience: c.audience as Audience,
          createdAt: c.createdAt.toISOString(),
          given: s?.given ?? 0,
          started: s?.started ?? 0,
          bought: s?.bought ?? 0,
          lastGivenAt: s?.last?.toISOString() ?? null,
        };
      }),
    };
  }

  // ------------------------------------------------------------ free days after sign-up, labels

  /** For accounts created from this moment on. Trials that are running stay as they are. */
  async setTrial(adminId: string, trialDays: number) {
    const now = this.clock.now();
    const before = (await this.entitlements.trialRule())(now);
    if (before !== trialDays) await this.db.insert(trialSettings).values({ days: trialDays, since: now, createdBy: adminId });
    return { before, days: trialDays };
  }

  async tagsOf(studentId: string): Promise<string[]> {
    if (!z.uuid().safeParse(studentId).success) throw new ApiError(404, 'not_found', 'Student not found');
    return (await this.db.select({ tag: studentTags.tag }).from(studentTags).where(eq(studentTags.studentId, studentId)).orderBy(asc(studentTags.tag))).map((r) => r.tag);
  }

  async setTags(studentId: string, tags: string[]) {
    if (!z.uuid().safeParse(studentId).success) throw new ApiError(404, 'not_found', 'Student not found');
    const [u] = await this.db.select({ id: userRoles.userId }).from(userRoles).where(and(eq(userRoles.userId, studentId), eq(userRoles.role, 'student')));
    if (!u) throw new ApiError(404, 'not_found', 'Student not found');
    const before = await this.tagsOf(studentId);
    const after = [...new Set(tags)].sort();
    await this.db.transaction(async (tx) => {
      await tx.delete(studentTags).where(eq(studentTags.studentId, studentId));
      if (after.length) await tx.insert(studentTags).values(after.map((tag) => ({ studentId, tag, createdAt: this.clock.now() })));
    });
    return { before, after };
  }
}
