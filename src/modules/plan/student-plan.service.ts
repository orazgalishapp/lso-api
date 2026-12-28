import { randomInt } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { and, count, desc, eq, gt, inArray, lt } from 'drizzle-orm';
import { z } from 'zod';
import type { Clock } from '../../common/clock.js';
import { ApiError } from '../../common/errors.js';
import { CLOCK, CONFIG, DB } from '../../common/tokens.js';
import { type AppConfig, RULES } from '../../config/config.js';
import type { Db } from '../../infra/db/db.js';
import { aiUsage, studentPlanLessons, studentPlanOrders, studentPlanPayments, studentProfiles, userRoles, users } from '../../infra/db/schema.js';
import { EntitlementsService } from '../learning/entitlements.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';

const DAY = 86_400_000;
const HOUR = 3_600_000;
const P = RULES.studentPlan;

const lessonsSchema = z.number().int().refine((n) => P.sets.some((s) => s.lessons === n), 'No such set');
export const planOrderSchema = z.strictObject({ lessons: lessonsSchema });
export const addPlanSchema = z.strictObject({
  lessons: lessonsSchema,
  amountKzt: z.number().int().min(0).max(10_000_000),
  method: z.enum(['manual', 'trial']),
  note: z.string().trim().max(300).optional(),
});
export const confirmOrderSchema = z.strictObject({
  /** What really arrived in Kaspi (the student types the sum there). Default: the price of the set. */
  amountKzt: z.number().int().min(1).max(10_000_000).optional(),
});

type Order = typeof studentPlanOrders.$inferSelect;
const setOf = (lessons: number) => P.sets.find((s) => s.lessons === lessons)!;

/**
 * Sets of lessons with Асель (3 / 6 / 9 / 12) and club passes. Nothing is charged automatically: the student picks a
 * set, pays by the Kaspi link or QR with a personal code in the message, presses «Я оплатил», and an admin who sees
 * the money confirms. «Я оплатил» alone opens nothing.
 *
 * Access pauses by itself: a lesson needs one left in the set and time left, both read at the moment of the lesson.
 */
@Injectable()
export class StudentPlanService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(EntitlementsService) private readonly entitlements: EntitlementsService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
  ) {}

  /** Offered on the site: switched on, and there is a link to pay by. */
  get enabled(): boolean {
    return this.config.STUDENT_PLAN === 'on' && !!this.config.KASPI_PAY_URL;
  }

  async mine(userId: string) {
    const now = this.clock.now().getTime();
    const p = await this.entitlements.studentPlan(userId);
    const inTrial = now < p.trialEndsAt.getTime();
    const paid = p.state === 'paid';
    const ends = paid ? p.paidUntil! : inTrial ? p.trialEndsAt : (p.paidUntil ?? p.trialEndsAt);
    const outOfLessons = paid && !inTrial && p.lessonsLeft === 0;
    const status = outOfLessons
      ? ('paused' as const)
      : paid
        ? ends.getTime() - now <= P.warnDays * DAY || p.lessonsLeft <= 1
          ? ('expiring' as const)
          : ('active' as const)
        : inTrial
          ? ('trial' as const)
          : ('paused' as const);
    const [last] = await this.db.select().from(studentPlanOrders).where(eq(studentPlanOrders.studentId, userId)).orderBy(desc(studentPlanOrders.createdAt)).limit(1);
    const show = last && (last.status === 'new' || last.status === 'claimed' || (last.status === 'rejected' && last.updatedAt.getTime() > now - 7 * DAY));
    return {
      /** Off = the site does not offer the sets yet. */
      enabled: this.enabled,
      status,
      endsAt: ends.toISOString(),
      wasPaid: p.paidUntil !== null,
      lessonsLeft: p.lessonsLeft,
      clubPassesLeft: p.clubPassesLeft,
      clubPassUntil: p.clubPassUntil && p.clubPassUntil.getTime() > now ? p.clubPassUntil.toISOString() : null,
      sets: P.sets.map((s) => ({ ...s })),
      validDays: P.validDays,
      payUrl: this.enabled ? this.config.KASPI_PAY_URL! : null,
      order: show ? orderView(last) : null,
    };
  }

  // ------------------------------------------------------------ buying a set

  /** Picks a set. The code stays the same while the student changes their mind; it is new for the next payment. */
  async order(userId: string, lessons: number) {
    if (!this.enabled) throw new ApiError(403, 'forbidden', 'The sets are not on sale yet');
    if (!(await this.isStudent(userId))) throw new ApiError(403, 'forbidden', 'Only students buy sets');
    const now = this.clock.now();
    const set = setOf(lessons);
    const values = { lessons: set.lessons, clubPasses: set.clubPasses, amountKzt: set.priceKzt, updatedAt: now };
    await this.db.transaction(async (tx) => {
      await this.profile(tx as unknown as Db, userId); // one order at a time per student
      const [open] = await tx.select().from(studentPlanOrders).where(and(eq(studentPlanOrders.studentId, userId), inArray(studentPlanOrders.status, ['new', 'claimed'])));
      if (open?.status === 'claimed') throw new ApiError(422, 'limit_reached', 'A payment is already being checked');
      if (open) return void (await tx.update(studentPlanOrders).set(values).where(eq(studentPlanOrders.id, open.id)));
      for (let i = 0; i < 20; i++) {
        const [row] = await tx
          .insert(studentPlanOrders)
          .values({ ...values, studentId: userId, code: `UL-${randomInt(10_000, 100_000)}`, createdAt: now })
          .onConflictDoNothing()
          .returning({ id: studentPlanOrders.id });
        if (row) return;
      }
      throw new ApiError(503, 'service_unavailable', 'No free payment code, try again');
    });
    return this.mine(userId);
  }

  /** «Я оплатил»: the admins get an email with the code to look for in Kaspi. Opens nothing by itself. */
  async claim(userId: string) {
    if (!this.enabled) throw new ApiError(403, 'forbidden', 'The sets are not on sale yet');
    const now = this.clock.now();
    const [last] = await this.db.select().from(studentPlanOrders).where(eq(studentPlanOrders.studentId, userId)).orderBy(desc(studentPlanOrders.createdAt)).limit(1);
    if (!last || last.status === 'confirmed') throw new ApiError(404, 'not_found', 'Pick a set first');
    const [row] = await this.db
      .update(studentPlanOrders)
      .set({ status: 'claimed', claimedAt: now, updatedAt: now })
      .where(and(eq(studentPlanOrders.id, last.id), inArray(studentPlanOrders.status, ['new', 'rejected'])))
      .returning();
    if (row) await this.notifications.planPaymentClaimed({ orderId: row.id, studentId: userId, at: now });
    return this.mine(userId);
  }

  /** For the admins: payments to check first (oldest first), then sets picked but not paid. */
  async openOrders() {
    const rows = await this.db
      .select({ o: studentPlanOrders, name: users.displayName, email: users.email })
      .from(studentPlanOrders)
      .innerJoin(users, eq(users.id, studentPlanOrders.studentId))
      .where(inArray(studentPlanOrders.status, ['new', 'claimed']))
      .orderBy(studentPlanOrders.status, studentPlanOrders.claimedAt, studentPlanOrders.createdAt)
      .limit(200);
    return rows.map((r) => ({ id: r.o.id, ...orderView(r.o), student: { id: r.o.studentId, displayName: r.name }, email: r.email }));
  }

  async waiting(): Promise<number> {
    const [r] = await this.db.select({ n: count() }).from(studentPlanOrders).where(eq(studentPlanOrders.status, 'claimed'));
    return Number(r?.n ?? 0);
  }

  /** The admin found the money in Kaspi: the lessons open at once. A second press does nothing. */
  async confirm(orderId: string, amountKzt?: number) {
    const now = this.clock.now();
    const r = await this.db.transaction(async (tx) => {
      const [o] = await tx.select().from(studentPlanOrders).where(eq(studentPlanOrders.id, orderId)).for('update');
      if (!o) throw new ApiError(404, 'not_found', 'Order not found');
      if (o.status === 'confirmed') throw new ApiError(422, 'offer_closed', 'Already confirmed');
      const added = await this.addIn(tx as unknown as Db, o.studentId, { lessons: o.lessons, clubPasses: o.clubPasses, amountKzt: amountKzt ?? o.amountKzt, method: 'manual', note: o.code });
      await tx.update(studentPlanOrders).set({ status: 'confirmed', paymentId: added.id, updatedAt: now }).where(eq(studentPlanOrders.id, o.id));
      return { ...added, studentId: o.studentId, code: o.code, warning: warn(amountKzt ?? o.amountKzt, o.amountKzt) };
    });
    await this.started(r.studentId, r);
    return r;
  }

  /** The admin did not find the money. The student is told and may press «Я оплатил» again. */
  async reject(orderId: string) {
    const [o] = await this.db
      .update(studentPlanOrders)
      .set({ status: 'rejected', updatedAt: this.clock.now() })
      .where(and(eq(studentPlanOrders.id, orderId), eq(studentPlanOrders.status, 'claimed')))
      .returning();
    if (!o) throw new ApiError(404, 'not_found', 'No payment to check with this id');
    await this.notifications.enqueue(o.studentId, 'plan_not_found', `plan_not_found:${o.id}:${o.claimedAt!.toISOString()}`, { code: o.code, amountKzt: o.amountKzt });
    return { studentId: o.studentId, code: o.code };
  }

  payments(userId: string) {
    return this.db.select().from(studentPlanPayments).where(eq(studentPlanPayments.studentId, userId)).orderBy(desc(studentPlanPayments.createdAt));
  }

  /** Records a set without an order (cash, a gift from the school). */
  async add(userId: string, input: z.output<typeof addPlanSchema>) {
    if (!(await this.isStudent(userId))) throw new ApiError(404, 'not_found', 'No active student with this id');
    const set = setOf(input.lessons);
    const r = await this.db.transaction((tx) =>
      this.addIn(tx as unknown as Db, userId, { lessons: set.lessons, clubPasses: set.clubPasses, amountKzt: input.method === 'trial' ? 0 : input.amountKzt, method: input.method, note: input.note ?? null }),
    );
    await this.started(userId, r);
    return { ...r, warning: input.method === 'manual' ? warn(input.amountKzt, set.priceKzt) : null };
  }

  /** Free lessons from a campaign, inside its transaction (GiftsService). Any number, not only the sets on sale. */
  gift(tx: Db, userId: string, v: { lessons: number; clubPasses: number; validDays: number; note: string }) {
    return this.addIn(tx, userId, { lessons: v.lessons, clubPasses: v.clubPasses, amountKzt: 0, method: 'trial', note: v.note }, v.validDays);
  }

  /**
   * Lessons are added to what is left, and the time runs 30 days from now, or from the end of the trial or of a set
   * that still has lessons: buying early never costs days or lessons. What was left when the time ran out is gone.
   */
  private async addIn(tx: Db, userId: string, v: { lessons: number; clubPasses: number; amountKzt: number; method: 'manual' | 'trial'; note: string | null }, validDays: number = P.validDays) {
    const now = this.clock.now();
    const sp = await this.profile(tx, userId);
    const plan = await this.entitlements.studentPlan(userId, tx);
    const running = plan.state === 'paid' && plan.lessonsLeft > 0 ? plan.paidUntil!.getTime() : 0;
    const from = new Date(Math.max(now.getTime(), plan.trialEndsAt.getTime(), running));
    const to = new Date(from.getTime() + validDays * DAY);
    // Two sets used up quickly leave a later date behind; a new set never shortens it.
    const paidUntil = new Date(Math.max(to.getTime(), plan.paidUntil?.getTime() ?? 0));
    const lessonsLeft = plan.lessonsLeft + v.lessons;
    const [row] = await tx
      .insert(studentPlanPayments)
      .values({ ...v, studentId: userId, periodFrom: from, periodTo: to, createdAt: now, updatedAt: now })
      .returning({ id: studentPlanPayments.id });
    await tx
      .update(studentProfiles)
      .set({ planPaidUntil: paidUntil, planLessonsLeft: lessonsLeft, planClubPassesLeft: plan.clubPassesLeft + v.clubPasses, updatedAt: now })
      .where(eq(studentProfiles.userId, userId));
    return { id: row!.id, before: sp.planPaidUntil, paidUntil, lessonsLeft };
  }

  private started(userId: string, r: { id: string; paidUntil: Date; lessonsLeft: number }) {
    return this.notifications.enqueue(userId, 'plan_started', `plan_started:${r.id}`, { until: r.paidUntil.toISOString(), lessons: r.lessonsLeft });
  }

  /**
   * Money returned for one payment (also how a payment recorded by mistake is undone): lessons and passes go back in
   * proportion, never below zero; the 30 days go back when the whole sum has been returned.
   */
  async refund(paymentId: string, amountKzt: number, reason: string) {
    const now = this.clock.now();
    return this.db.transaction(async (tx) => {
      const [p] = await tx.select().from(studentPlanPayments).where(eq(studentPlanPayments.id, paymentId)).for('update');
      if (!p || p.method !== 'manual' || p.amountKzt === 0) throw new ApiError(404, 'not_found', 'Payment not found');
      const done = await tx.select().from(studentPlanPayments).where(eq(studentPlanPayments.refundOf, p.id));
      const sum = (k: 'amountKzt' | 'lessons' | 'clubPasses') => done.reduce((a, r) => a + r[k], 0);
      const left = p.amountKzt - sum('amountKzt');
      if (amountKzt > left) throw new ApiError(422, 'validation_failed', 'More than was paid', { maxKzt: left });
      const sp = await this.profile(tx as unknown as Db, p.studentId);
      const whole = amountKzt === left;
      const share = (total: number, back: number) => (whole ? total - back : Math.min(total - back, Math.round((total * amountKzt) / p.amountKzt)));
      const lessons = share(p.lessons, sum('lessons'));
      const clubPasses = share(p.clubPasses, sum('clubPasses'));
      const before = sp.planPaidUntil ?? now;
      const paidUntil = whole ? new Date(before.getTime() - (p.periodTo.getTime() - p.periodFrom.getTime())) : before;
      await tx.insert(studentPlanPayments).values({
        studentId: p.studentId, amountKzt, lessons, clubPasses, periodFrom: paidUntil, periodTo: before, method: 'refund', refundOf: p.id, note: reason, createdAt: now, updatedAt: now,
      });
      await tx
        .update(studentProfiles)
        .set({ planPaidUntil: paidUntil, planLessonsLeft: Math.max(0, sp.planLessonsLeft - lessons), planClubPassesLeft: Math.max(0, sp.planClubPassesLeft - clubPasses), updatedAt: now })
        .where(eq(studentProfiles.userId, p.studentId));
      const daysSincePayment = Math.floor((now.getTime() - p.createdAt.getTime()) / DAY);
      return { studentId: p.studentId, before, paidUntil, daysSincePayment, hint: daysSincePayment <= 7 ? ('within_7_days' as const) : ('after_7_days' as const) };
    });
  }

  // ------------------------------------------------------------ using a set

  /**
   * One lesson from the set, or a lesson that is already paid for: the same course lesson opened again within 48 hours
   * (a closed tab, a lost connection) costs nothing more, up to a sane number of messages.
   * `free` = the trial. `none` = not on a set, the tariff limits decide. `empty` = the set is used up.
   */
  async openLesson(userId: string, lessonId: string, starting: boolean): Promise<{ kind: 'free' | 'covered' | 'none' | 'empty' } | { kind: 'new'; id: string }> {
    const now = this.clock.now();
    const plan = await this.entitlements.studentPlan(userId);
    if (now < plan.trialEndsAt) return { kind: 'free' };
    if (plan.paidUntil === null) return { kind: 'none' };
    // The trial ended in the middle of this lesson: it may be finished.
    if (!starting && now.getTime() - plan.trialEndsAt.getTime() < 2 * HOUR && (await this.talked(userId, new Date(now.getTime() - 2 * HOUR), plan.trialEndsAt))) return { kind: 'free' };
    return this.db.transaction(async (tx) => {
      const sp = await this.profile(tx as unknown as Db, userId);
      const [open] = await tx
        .select()
        .from(studentPlanLessons)
        .where(and(eq(studentPlanLessons.studentId, userId), eq(studentPlanLessons.lessonId, lessonId), gt(studentPlanLessons.startedAt, new Date(now.getTime() - P.lessonOpenHours * HOUR))))
        .orderBy(desc(studentPlanLessons.startedAt))
        .limit(1);
      if (open && open.turns < P.turnsPerLesson) {
        await tx.update(studentPlanLessons).set({ turns: open.turns + 1 }).where(eq(studentPlanLessons.id, open.id));
        return { kind: 'covered' as const };
      }
      if (!sp.planPaidUntil || sp.planPaidUntil <= now) return { kind: 'none' as const };
      if (sp.planLessonsLeft <= 0) return { kind: 'empty' as const };
      const [row] = await tx.insert(studentPlanLessons).values({ studentId: userId, lessonId, startedAt: now }).returning({ id: studentPlanLessons.id });
      await tx.update(studentProfiles).set({ planLessonsLeft: sp.planLessonsLeft - 1, updatedAt: now }).where(eq(studentProfiles.userId, userId));
      return { kind: 'new' as const, id: row!.id };
    });
  }

  /** Асель did not answer: the lesson goes back to the set. */
  async giveLessonBack(userId: string, id: string) {
    await this.db.transaction(async (tx) => {
      const sp = await this.profile(tx as unknown as Db, userId);
      const gone = await tx.delete(studentPlanLessons).where(eq(studentPlanLessons.id, id)).returning({ id: studentPlanLessons.id });
      if (gone.length) await tx.update(studentProfiles).set({ planLessonsLeft: sp.planLessonsLeft + 1 }).where(eq(studentProfiles.userId, userId));
    });
  }

  /** After Асель answered in a new lesson: says so when it was the last one. */
  async lessonStarted(userId: string, id: string) {
    const plan = await this.entitlements.studentPlan(userId);
    if (plan.lessonsLeft === 0) await this.notifications.planLastLesson(userId, id);
  }

  /** For the lesson page: lessons left in the set (null = the set does not count now) and lessons that may be opened again for free. */
  async lessonAccess(userId: string): Promise<{ lessonsLeft: number | null; openLessonIds: string[] }> {
    const now = this.clock.now();
    const plan = await this.entitlements.studentPlan(userId);
    if (now < plan.trialEndsAt || plan.paidUntil === null) return { lessonsLeft: null, openLessonIds: [] };
    const rows = await this.db
      .select({ id: studentPlanLessons.lessonId, turns: studentPlanLessons.turns })
      .from(studentPlanLessons)
      .where(and(eq(studentPlanLessons.studentId, userId), gt(studentPlanLessons.startedAt, new Date(now.getTime() - P.lessonOpenHours * HOUR))));
    return { lessonsLeft: plan.lessonsLeft, openLessonIds: [...new Set(rows.filter((r) => r.turns < P.turnsPerLesson).map((r) => r.id))] };
  }

  /**
   * A talk with an AI partner in the club: a pass opens it for 30 minutes. While the sets are not on sale, and for
   * people who are not students, the daily limit alone decides, as before.
   */
  async openClub(userId: string): Promise<'ok' | 'new' | 'none'> {
    if (!this.enabled) return 'ok';
    const now = this.clock.now();
    const plan = await this.entitlements.studentPlan(userId);
    if (now < plan.trialEndsAt || (plan.clubPassUntil && plan.clubPassUntil > now) || !(await this.isStudent(userId))) return 'ok';
    return this.db.transaction(async (tx) => {
      const sp = await this.profile(tx as unknown as Db, userId);
      if (sp.clubPassUntil && sp.clubPassUntil > now) return 'ok' as const;
      if (!sp.planPaidUntil || sp.planPaidUntil <= now || sp.planClubPassesLeft <= 0) return 'none' as const;
      await tx
        .update(studentProfiles)
        .set({ planClubPassesLeft: sp.planClubPassesLeft - 1, clubPassUntil: new Date(now.getTime() + P.clubPassMin * 60_000), updatedAt: now })
        .where(eq(studentProfiles.userId, userId));
      return 'new' as const;
    });
  }

  /** The partner did not answer the first phrase: the pass goes back. */
  async giveClubPassBack(userId: string) {
    await this.db.transaction(async (tx) => {
      const sp = await this.profile(tx as unknown as Db, userId);
      if (sp.clubPassUntil) await tx.update(studentProfiles).set({ planClubPassesLeft: sp.planClubPassesLeft + 1, clubPassUntil: null }).where(eq(studentProfiles.userId, userId));
    });
  }

  // ------------------------------------------------------------ helpers

  /** The student's profile, locked until the transaction ends (two lessons at once cannot spend the same one). */
  private async profile(tx: Db, userId: string) {
    await tx.insert(studentProfiles).values({ userId, explainLang: 'ru' }).onConflictDoNothing();
    const [sp] = await tx.select().from(studentProfiles).where(eq(studentProfiles.userId, userId)).for('update');
    return sp!;
  }

  private async isStudent(userId: string): Promise<boolean> {
    const [u] = await this.db
      .select({ id: users.id })
      .from(users)
      .innerJoin(userRoles, and(eq(userRoles.userId, users.id), eq(userRoles.role, 'student')))
      .where(and(eq(users.id, userId), eq(users.status, 'active')));
    return !!u;
  }

  private async talked(userId: string, from: Date, to: Date): Promise<boolean> {
    const [r] = await this.db
      .select({ n: count() })
      .from(aiUsage)
      .where(and(eq(aiUsage.userId, userId), inArray(aiUsage.feature, ['chat', 'chat_extra']), eq(aiUsage.ok, true), gt(aiUsage.createdAt, from), lt(aiUsage.createdAt, to)));
    return Number(r?.n ?? 0) > 0;
  }
}

const warn = (got: number, expected: number) => (got === expected ? null : `expected ${expected} ₸`);

const orderView = (o: Order) => ({
  code: o.code,
  lessons: o.lessons,
  clubPasses: o.clubPasses,
  amountKzt: o.amountKzt,
  status: o.status as 'new' | 'claimed' | 'rejected',
  createdAt: o.createdAt.toISOString(),
  claimedAt: o.claimedAt?.toISOString() ?? null,
});
