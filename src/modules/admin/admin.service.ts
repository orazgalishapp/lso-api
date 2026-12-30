import { Inject, Injectable } from '@nestjs/common';
import { and, count, desc, eq, gt, ilike, inArray, isNotNull, lte, ne, notInArray, or, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { assertTutorAge } from '../../common/age.js';
import type { Clock } from '../../common/clock.js';
import { ApiError } from '../../common/errors.js';
import { CLOCK, DB } from '../../common/tokens.js';
import { RULES } from '../../config/config.js';
import type { Db } from '../../infra/db/db.js';
import {
  adminAuditLog,
  bookings,
  complaints,
  consentDocuments,
  dataRequests,
  userConsents,
  studentProfiles,
  tutorProfiles,
  studentPlanPayments,
  tutorSubscriptionPayments,
  userRoles,
  users,
} from '../../infra/db/schema.js';
import { SessionService } from '../auth/session.service.js';
import { TutorAdminService } from '../tutors/tutor-admin.service.js';
import { type addPlanSchema, type confirmOrderSchema, StudentPlanService } from '../plan/student-plan.service.js';
import { TutorStrikesService } from '../tutors/tutor-strikes.service.js';
import { adminListSchema, adminStatusSchema, ComplaintsService } from '../complaints/complaints.service.js';
import { BookingsService } from '../bookings/bookings.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { AccountDeletionService } from '../privacy/account-deletion.service.js';

const ROLES = ['student', 'tutor', 'methodist', 'admin'] as const;
export const listUsersSchema = z.strictObject({
  q: z.string().trim().max(100).optional(),
  role: z.enum(ROLES).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
export const roleSchema = z.strictObject({ role: z.enum(ROLES), granted: z.boolean() });
export const blockSchema = z.strictObject({ reason: z.string().trim().max(500).optional() });
export const tutorStatusSchema = z.strictObject({ status: z.enum(['applicant', 'approved', 'suspended', 'disabled']) });
export const subscriptionSchema = z.strictObject({
  months: z.number().int().min(1).max(24),
  amountKzt: z.number().int().min(0).max(10_000_000),
  method: z.enum(['manual', 'trial']),
  note: z.string().trim().max(300).optional(),
});
export const documentCheckSchema = z.strictObject({
  documentType: z.enum(['id_card', 'passport', 'residence_permit']),
  last4: z.string().trim().regex(/^[0-9A-Za-z]{4}$/),
});
export const refundSchema = z.strictObject({
  amountKzt: z.number().int().min(1).max(10_000_000),
  reason: z.string().trim().min(3).max(300),
});
export const adminCancelSchema = z.strictObject({ reason: z.string().trim().min(3).max(500) });
export const adminDeleteSchema = z.strictObject({
  /** How the person asked and how the admin checked it is them, e.g. "email from the account address 12.12". */
  reason: z.string().trim().min(5).max(500),
});
export const dataRequestsQuerySchema = z.strictObject({
  status: z.enum(['scheduled', 'cancelled', 'completed']).optional(),
  kind: z.enum(['export', 'delete']).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});
export { adminListSchema as complaintsQuerySchema, adminStatusSchema as complaintStatusSchema };
export const bookingsQuerySchema = z.strictObject({
  when: z.enum(['upcoming', 'past', 'all']).default('all'),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});

const iso = (d: Date | null | undefined) => d?.toISOString() ?? null;
const ACTIVE = ['booked', 'in_progress'];

export interface AdminCtx {
  adminId: string;
  ip: string;
}

/**
 * The admin area: see everything, fix things. Reads of one person's details and every change are logged.
 * Admins never see password hashes or session tokens.
 */
@Injectable()
export class AdminService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(TutorAdminService) private readonly tutorAdmin: TutorAdminService,
    @Inject(StudentPlanService) private readonly studentPlan: StudentPlanService,
    @Inject(TutorStrikesService) private readonly strikes: TutorStrikesService,
    @Inject(ComplaintsService) private readonly complaintsSvc: ComplaintsService,
    @Inject(BookingsService) private readonly bookingsSvc: BookingsService,
    @Inject(NotificationsService) private readonly notificationsSvc: NotificationsService,
    @Inject(AccountDeletionService) private readonly deletion: AccountDeletionService,
  ) {}

  /** Breach detection hook, set by SecurityService. Called for every logged admin action; never throws into the request. */
  onAdminAction: (e: { action: string; adminId: string | null; targetUserId: string | null; ip: string | null; details?: Record<string, unknown> }) => void = () => {};

  /** Admin cancels a lesson; both people get an email with the reason. */
  async cancelBooking(ctx: AdminCtx, id: string, input: z.output<typeof adminCancelSchema>) {
    if (!z.uuid().safeParse(id).success) throw new ApiError(404, 'not_found', 'Lesson not found');
    const r = await this.bookingsSvc.adminCancel(ctx.adminId, id, input.reason);
    await this.log(ctx, 'booking.cancel', r.studentId, { bookingId: id, tutorId: r.tutorId, before: r.before, after: r.after });
    const [b] = await this.db.select().from(bookings).where(eq(bookings.id, id));
    const names = await this.names([b!.studentId, b!.tutorId]);
    return this.bookingRow(b!, names);
  }

  /** Every consent answer of one person, newest first (what, which version, yes/no, when, from where). Logged. */
  async userConsents(ctx: AdminCtx, id: string) {
    await this.user(id);
    const rows = await this.db
      .select({ c: userConsents, d: consentDocuments })
      .from(userConsents)
      .innerJoin(consentDocuments, eq(consentDocuments.id, userConsents.documentId))
      .where(eq(userConsents.userId, id))
      .orderBy(desc(userConsents.createdAt));
    await this.log(ctx, 'user.consents_view', id);
    return {
      items: rows.map(({ c, d }) => ({
        kind: d.kind,
        version: d.version,
        granted: c.granted,
        source: c.source,
        ip: c.ip,
        createdAt: c.createdAt.toISOString(),
      })),
    };
  }

  /** Export and deletion requests: who, what, when it is due. Names only (no contacts). */
  async dataRequests(input: z.output<typeof dataRequestsQuerySchema>) {
    const where = and(
      input.status ? eq(dataRequests.status, input.status) : undefined,
      input.kind ? eq(dataRequests.kind, input.kind) : undefined,
    );
    const rows = await this.db.select().from(dataRequests).where(where).orderBy(desc(dataRequests.createdAt)).limit(input.limit);
    const names = await this.names(rows.map((r) => r.userId));
    return {
      items: rows.map((r) => ({
        id: r.id,
        user: { id: r.userId, displayName: names.get(r.userId) ?? '' },
        kind: r.kind,
        status: r.status,
        scheduledFor: iso(r.scheduledFor),
        completedAt: iso(r.completedAt),
        createdAt: r.createdAt.toISOString(),
      })),
    };
  }

  /** The person asked (outside the site) to delete their account: same 30-day path as doing it themselves. */
  async deleteUser(ctx: AdminCtx, id: string, input: z.output<typeof adminDeleteSchema>) {
    const u = await this.user(id);
    if (id === ctx.adminId) throw new ApiError(422, 'validation_failed', 'You cannot delete your own account here');
    const r = await this.deletion.requestByAdmin(id);
    await this.log(ctx, 'user.delete_request', id, { reason: input.reason, before: { status: u.status }, after: { status: r.status, scheduledAt: r.scheduledAt } });
    return r;
  }

  /**
   * Read-only look at what this person sees in the app (to help them on the phone): their lessons, settings, consents.
   * No way to act as them. Logged.
   */
  async viewAs(ctx: AdminCtx, id: string) {
    const u = await this.user(id);
    const [roles, upcoming, past, settings] = await Promise.all([
      this.rolesOf([id]),
      this.bookingsSvc.list(id, 'upcoming'),
      this.bookingsSvc.list(id, 'past'),
      this.notificationsSvc.getSettings(id),
    ]);
    await this.log(ctx, 'user.view_as', id);
    return {
      user: { id: u.id, displayName: u.displayName, uiLang: u.uiLang, status: u.status, roles: roles.get(id) ?? [] },
      lessons: { upcoming, past },
      notificationSettings: settings,
    };
  }

  async overview() {
    const now = this.clock.now();
    const monthAgo = new Date(now.getTime() - 30 * 86_400_000);
    const n = async (q: Promise<{ n: number }[]>) => Number((await q)[0]?.n ?? 0);
    const roleCount = (role: string) =>
      n(
        this.db
          .select({ n: count() })
          .from(userRoles)
          .innerJoin(users, eq(users.id, userRoles.userId))
          .where(and(eq(userRoles.role, role), ne(users.status, 'deleted'))),
      );
    const [allUsers, students, tutors, applicants, paidTutors, upcoming, done30, paidMarks, revenue30, studentRevenue30] = await Promise.all([
      n(this.db.select({ n: count() }).from(users).where(ne(users.status, 'deleted'))),
      roleCount('student'),
      roleCount('tutor'),
      n(this.db.select({ n: count() }).from(tutorProfiles).where(eq(tutorProfiles.status, 'applicant'))),
      n(this.db.select({ n: count() }).from(tutorProfiles).where(gt(tutorProfiles.subscriptionPaidUntil, now))),
      n(this.db.select({ n: count() }).from(bookings).where(and(inArray(bookings.status, ACTIVE), gt(bookings.endsAt, now)))),
      n(this.db.select({ n: count() }).from(bookings).where(and(eq(bookings.status, 'completed'), gt(bookings.startsAt, monthAgo)))),
      n(this.db.select({ n: count() }).from(bookings).where(and(isNotNull(bookings.studentPaidAt), gt(bookings.startsAt, monthAgo)))),
      n(
        this.db
          .select({
            n: sql<number>`coalesce(sum(case when ${tutorSubscriptionPayments.method} = 'refund' then -${tutorSubscriptionPayments.amountKzt} else ${tutorSubscriptionPayments.amountKzt} end), 0)`,
          })
          .from(tutorSubscriptionPayments)
          .where(gt(tutorSubscriptionPayments.createdAt, monthAgo)),
      ),
      n(
        this.db
          .select({
            n: sql<number>`coalesce(sum(case when ${studentPlanPayments.method} = 'refund' then -${studentPlanPayments.amountKzt} else ${studentPlanPayments.amountKzt} end), 0)`,
          })
          .from(studentPlanPayments)
          .where(gt(studentPlanPayments.createdAt, monthAgo)),
      ),
    ]);
    const [strikeAlerts, openComplaints, endingSoon] = await Promise.all([
      this.strikes.alerts(),
      n(this.db.select({ n: count() }).from(complaints).where(inArray(complaints.status, ['new', 'in_review']))),
      this.db
        .select({ id: users.id, displayName: users.displayName, paidUntil: tutorProfiles.subscriptionPaidUntil })
        .from(tutorProfiles)
        .innerJoin(users, eq(users.id, tutorProfiles.userId))
        .where(
          and(
            ne(users.status, 'deleted'),
            gt(tutorProfiles.subscriptionPaidUntil, now),
            lte(tutorProfiles.subscriptionPaidUntil, new Date(now.getTime() + 7 * 86_400_000)),
          ),
        )
        .orderBy(tutorProfiles.subscriptionPaidUntil),
    ]);
    return {
      users: allUsers,
      students,
      tutors,
      tutorApplicants: applicants,
      tutorsWithPaidSubscription: paidTutors,
      upcomingLessons: upcoming,
      lessonsCompleted30d: done30,
      lessonsMarkedPaid30d: paidMarks,
      subscriptionRevenue30dKzt: revenue30 + studentRevenue30,
      subscriptionPriceKzt: RULES.tutorSubscription.priceKzt,
      openComplaints,
      planPaymentsToCheck: await this.studentPlan.waiting(),
      tutorStrikeAlerts: strikeAlerts,
      subscriptionsEndingSoon: endingSoon.map((t) => ({ tutor: { id: t.id, displayName: t.displayName }, paidUntil: t.paidUntil!.toISOString() })),
    };
  }

  // ------------------------------------------------------------ complaints (lawyer task Б3)

  complaints(input: z.output<typeof adminListSchema>) {
    return this.complaintsSvc.adminList(input);
  }

  async setComplaintStatus(ctx: AdminCtx, id: string, input: z.output<typeof adminStatusSchema>) {
    const { before, item } = await this.complaintsSvc.adminSetStatus(ctx.adminId, id, input);
    await this.log(ctx, 'complaint.status', item.author.id, { complaintId: id, before, after: { status: item.status, resolution: item.resolution } });
    return item;
  }

  // ------------------------------------------------------------ tutor documents and refunds (Б5, Б7)

  async documentCheck(ctx: AdminCtx, id: string, input: z.output<typeof documentCheckSchema>) {
    const r = await this.tutorAdmin.documentCheck(id, input.documentType, input.last4, ctx.adminId);
    await this.log(ctx, 'tutor.document_check', r.id, { before: r.before, after: r.after });
    return this.userDetail(ctx, r.id);
  }

  async refund(ctx: AdminCtx, paymentId: string, input: z.output<typeof refundSchema>) {
    const r = await this.tutorAdmin.refund(paymentId, input.amountKzt, input.reason);
    await this.log(ctx, 'tutor.subscription_refund', r.tutorId, {
      paymentId,
      amountKzt: input.amountKzt,
      reason: input.reason,
      before: { paidUntil: r.paidUntilBefore.toISOString() },
      after: { paidUntil: r.paidUntil.toISOString() },
    });
    return { paidUntil: r.paidUntil.toISOString(), hint: r.hint, daysSincePayment: r.daysSincePayment, detail: await this.userDetail(ctx, r.tutorId) };
  }

  // ------------------------------------------------------------ student plan (Kaspi, recorded by hand)

  async addStudentPlan(ctx: AdminCtx, id: string, input: z.output<typeof addPlanSchema>) {
    await this.user(id);
    const r = await this.studentPlan.add(id, input);
    await this.log(ctx, 'student.plan', id, { ...input, before: { paidUntil: iso(r.before) }, after: { paidUntil: r.paidUntil.toISOString() } });
    return { paidUntil: r.paidUntil.toISOString(), warning: r.warning, detail: await this.userDetail(ctx, id) };
  }

  async listPlanOrders() {
    return { items: await this.studentPlan.openOrders() };
  }

  async confirmPlanOrder(ctx: AdminCtx, orderId: string, input: z.output<typeof confirmOrderSchema>) {
    if (!z.uuid().safeParse(orderId).success) throw new ApiError(404, 'not_found', 'Order not found');
    const r = await this.studentPlan.confirm(orderId, input.amountKzt);
    await this.log(ctx, 'student.plan_confirm', r.studentId, { orderId, code: r.code, ...input, before: { paidUntil: iso(r.before) }, after: { paidUntil: r.paidUntil.toISOString(), lessonsLeft: r.lessonsLeft } });
    return { paidUntil: r.paidUntil.toISOString(), lessonsLeft: r.lessonsLeft, warning: r.warning };
  }

  async rejectPlanOrder(ctx: AdminCtx, orderId: string) {
    if (!z.uuid().safeParse(orderId).success) throw new ApiError(404, 'not_found', 'Order not found');
    const r = await this.studentPlan.reject(orderId);
    await this.log(ctx, 'student.plan_reject', r.studentId, { orderId, code: r.code });
    return { ok: true };
  }

  async refundStudentPlan(ctx: AdminCtx, paymentId: string, input: z.output<typeof refundSchema>) {
    if (!z.uuid().safeParse(paymentId).success) throw new ApiError(404, 'not_found', 'Payment not found');
    const r = await this.studentPlan.refund(paymentId, input.amountKzt, input.reason);
    await this.log(ctx, 'student.plan_refund', r.studentId, { paymentId, ...input, before: { paidUntil: r.before.toISOString() }, after: { paidUntil: r.paidUntil.toISOString() } });
    return { paidUntil: r.paidUntil.toISOString(), hint: r.hint, daysSincePayment: r.daysSincePayment, detail: await this.userDetail(ctx, r.studentId) };
  }

  async listStudentPayments() {
    const rows = await this.db.select().from(studentPlanPayments).orderBy(desc(studentPlanPayments.createdAt)).limit(200);
    const names = await this.names(rows.map((r) => r.studentId));
    return { items: rows.map((p) => ({ ...this.planPaymentRow(p), student: { id: p.studentId, displayName: names.get(p.studentId) ?? '' } })) };
  }

  async listUsers(input: z.output<typeof listUsersSchema>) {
    const conds: SQL[] = [ne(users.status, 'deleted')];
    if (input.q) {
      const like = `%${input.q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
      conds.push(or(ilike(users.displayName, like), ilike(users.email, like), ilike(users.phoneE164, like))!);
    }
    if (input.role) {
      conds.push(inArray(users.id, this.db.select({ id: userRoles.userId }).from(userRoles).where(eq(userRoles.role, input.role))));
    }
    const rows = await this.db
      .select()
      .from(users)
      .where(and(...conds))
      .orderBy(desc(users.createdAt))
      .limit(input.limit);
    const roles = await this.rolesOf(rows.map((r) => r.id));
    return { items: rows.map((u) => this.userRow(u, roles.get(u.id) ?? [])) };
  }

  async userDetail(ctx: AdminCtx, id: string) {
    const u = await this.user(id);
    const [roles, [student], [tutor], lessons, payments] = await Promise.all([
      this.rolesOf([id]),
      this.db.select().from(studentProfiles).where(eq(studentProfiles.userId, id)),
      this.db.select().from(tutorProfiles).where(eq(tutorProfiles.userId, id)),
      this.db
        .select()
        .from(bookings)
        .where(or(eq(bookings.studentId, id), eq(bookings.tutorId, id)))
        .orderBy(desc(bookings.startsAt))
        .limit(50),
      this.db.select().from(tutorSubscriptionPayments).where(eq(tutorSubscriptionPayments.tutorId, id)).orderBy(desc(tutorSubscriptionPayments.createdAt)),
    ]);
    await this.log(ctx, 'user.view', id);
    const names = await this.names(lessons.flatMap((b) => [b.studentId, b.tutorId]));
    return {
      user: { ...this.userRow(u, roles.get(id) ?? []), birthDate: u.birthDate, lastLoginAt: iso(u.lastLoginAt), blockedReason: u.blockedReason },
      student: student
        ? { level: student.level, explainLang: student.explainLang, goals: student.goals, onboardingCompletedAt: iso(student.onboardingCompletedAt) }
        : null,
      tutor: tutor ? this.tutorRow(tutor) : null,
      lessons: lessons.map((b) => this.bookingRow(b, names)),
      plan: student ? await this.studentPlan.mine(id) : null,
      planPayments: student ? (await this.studentPlan.payments(id)).map((p) => this.planPaymentRow(p)) : [],
      subscriptionPayments: payments.map((p) => this.paymentRow(p)),
    };
  }

  async setRole(ctx: AdminCtx, id: string, role: (typeof ROLES)[number], granted: boolean) {
    const u = await this.user(id);
    if (granted && role === 'tutor') assertTutorAge(u.birthDate, this.clock.now());
    if (!granted && role === 'admin' && id === ctx.adminId) throw new ApiError(422, 'validation_failed', 'You cannot remove your own admin role');
    const before = (await this.rolesOf([id])).get(id) ?? [];
    if (granted) {
      await this.db.insert(userRoles).values({ userId: id, role, grantedBy: ctx.adminId }).onConflictDoNothing();
      if (role === 'tutor') await this.db.insert(tutorProfiles).values({ userId: id }).onConflictDoNothing();
      if (role === 'student') await this.db.insert(studentProfiles).values({ userId: id, explainLang: 'ru' }).onConflictDoNothing();
    } else {
      await this.db.delete(userRoles).where(and(eq(userRoles.userId, id), eq(userRoles.role, role)));
    }
    const after = (await this.rolesOf([id])).get(id) ?? [];
    await this.log(ctx, granted ? 'role.grant' : 'role.revoke', id, { role, before: { roles: before }, after: { roles: after } });
    return this.userDetail(ctx, id);
  }

  async setBlocked(ctx: AdminCtx, id: string, blocked: boolean, reason?: string) {
    const u = await this.user(id);
    if (id === ctx.adminId) throw new ApiError(422, 'validation_failed', 'You cannot block yourself');
    if (blocked && u.status !== 'active') throw new ApiError(422, 'validation_failed', `Account is ${u.status}`);
    if (!blocked && u.status !== 'blocked') throw new ApiError(422, 'validation_failed', `Account is ${u.status}`);
    const now = this.clock.now();
    await this.db.transaction(async (tx) => {
      await tx
        .update(users)
        .set({ status: blocked ? 'blocked' : 'active', blockedReason: blocked ? (reason ?? null) : null, updatedAt: now })
        .where(eq(users.id, id));
      if (blocked) await this.sessions.revokeAllForUser(id, tx);
    });
    await this.log(ctx, blocked ? 'user.block' : 'user.unblock', id, {
      ...(reason ? { reason } : {}),
      before: { status: u.status },
      after: { status: blocked ? 'blocked' : 'active' },
    });
    return this.userDetail(ctx, id);
  }

  async listTutors() {
    const rows = await this.db
      .select({ u: users, t: tutorProfiles })
      .from(tutorProfiles)
      .innerJoin(users, eq(users.id, tutorProfiles.userId))
      .where(ne(users.status, 'deleted'))
      .orderBy(desc(tutorProfiles.createdAt))
      .limit(500);
    const ids = rows.map((r) => r.u.id);
    const roles = await this.rolesOf(ids);
    const lessonCounts = ids.length
      ? await this.db
          .select({ tutorId: bookings.tutorId, n: count() })
          .from(bookings)
          .where(and(inArray(bookings.tutorId, ids), eq(bookings.status, 'completed')))
          .groupBy(bookings.tutorId)
      : [];
    return {
      items: rows.map(({ u, t }) => ({
        ...this.userRow(u, roles.get(u.id) ?? []),
        tutor: this.tutorRow(t),
        lessonsCompleted: Number(lessonCounts.find((c) => c.tutorId === u.id)?.n ?? 0),
      })),
    };
  }

  async setTutorStatus(ctx: AdminCtx, id: string, status: z.output<typeof tutorStatusSchema>['status']) {
    const [prev] = await this.db.select({ status: tutorProfiles.status }).from(tutorProfiles).where(eq(tutorProfiles.userId, id));
    await this.tutorAdmin.setStatus(id, status);
    await this.log(ctx, 'tutor.status', id, { status, before: { status: prev?.status ?? null }, after: { status } });
    return this.userDetail(ctx, id);
  }

  async addSubscription(ctx: AdminCtx, id: string, input: z.output<typeof subscriptionSchema>) {
    const [prev] = await this.db.select({ paidUntil: tutorProfiles.subscriptionPaidUntil }).from(tutorProfiles).where(eq(tutorProfiles.userId, id));
    const r = await this.tutorAdmin.addSubscription(id, input.months, input.amountKzt, input.method, input.note);
    await this.log(ctx, 'tutor.subscription', id, {
      ...input,
      paidUntil: r.paidUntil.toISOString(),
      before: { paidUntil: iso(prev?.paidUntil) },
      after: { paidUntil: r.paidUntil.toISOString() },
    });
    return { paidUntil: r.paidUntil.toISOString(), warning: r.warning, detail: await this.userDetail(ctx, id) };
  }

  async listBookings(input: z.output<typeof bookingsQuerySchema>) {
    const now = this.clock.now();
    const where =
      input.when === 'upcoming'
        ? and(inArray(bookings.status, ACTIVE), gt(bookings.endsAt, now))
        : input.when === 'past'
          ? or(sql`${bookings.endsAt} <= ${now}`, sql`${bookings.status} not in ('booked','in_progress')`)
          : undefined;
    const rows = await this.db.select().from(bookings).where(where).orderBy(desc(bookings.startsAt)).limit(input.limit);
    const names = await this.names(rows.flatMap((b) => [b.studentId, b.tutorId]));
    return { items: rows.map((b) => this.bookingRow(b, names)) };
  }

  async listPayments() {
    const rows = await this.db.select().from(tutorSubscriptionPayments).orderBy(desc(tutorSubscriptionPayments.createdAt)).limit(200);
    const names = await this.names(rows.map((r) => r.tutorId));
    return { items: rows.map((p) => ({ ...this.paymentRow(p), tutor: { id: p.tutorId, displayName: names.get(p.tutorId) ?? '' } })) };
  }

  /** `changesOnly`: without «opened a card», so that real changes are not pushed out of the last 200. */
  async auditLog(changesOnly = false) {
    const where = changesOnly ? notInArray(adminAuditLog.action, ['user.view', 'user.view_as', 'user.consents_view']) : undefined;
    const rows = await this.db.select().from(adminAuditLog).where(where).orderBy(desc(adminAuditLog.createdAt)).limit(200);
    const names = await this.names(rows.flatMap((r) => [r.adminId, r.targetUserId].filter((x): x is string => !!x)));
    return {
      items: rows.map((r) => ({
        id: r.id,
        action: r.action,
        admin: r.adminId ? { id: r.adminId, displayName: names.get(r.adminId) ?? '' } : null,
        target: r.targetUserId ? { id: r.targetUserId, displayName: names.get(r.targetUserId) ?? '' } : null,
        details: r.details ?? null,
        createdAt: r.createdAt.toISOString(),
      })),
    };
  }

  // ------------------------------------------------------------ helpers

  async log(ctx: AdminCtx | null, action: string, targetUserId: string | null, details?: Record<string, unknown>) {
    await this.db.insert(adminAuditLog).values({
      adminId: ctx?.adminId ?? null,
      action,
      targetUserId,
      details: details ?? null,
      ip: ctx?.ip ?? null,
      createdAt: this.clock.now(),
    });
    this.onAdminAction({ action, adminId: ctx?.adminId ?? null, targetUserId, ip: ctx?.ip ?? null, ...(details ? { details } : {}) });
  }

  private async user(id: string) {
    if (!z.uuid().safeParse(id).success) throw new ApiError(404, 'not_found', 'User not found');
    const [u] = await this.db.select().from(users).where(eq(users.id, id));
    if (!u || u.status === 'deleted') throw new ApiError(404, 'not_found', 'User not found');
    return u;
  }

  private async rolesOf(ids: string[]) {
    const map = new Map<string, string[]>();
    if (!ids.length) return map;
    for (const r of await this.db.select().from(userRoles).where(inArray(userRoles.userId, ids))) {
      map.set(r.userId, [...(map.get(r.userId) ?? []), r.role]);
    }
    return map;
  }

  private async names(ids: string[]) {
    const uniq = [...new Set(ids)];
    if (!uniq.length) return new Map<string, string>();
    const rows = await this.db.select({ id: users.id, displayName: users.displayName }).from(users).where(inArray(users.id, uniq));
    return new Map(rows.map((r) => [r.id, r.displayName]));
  }

  private userRow(u: typeof users.$inferSelect, roles: string[]) {
    return {
      id: u.id,
      displayName: u.displayName,
      email: u.email,
      phone: u.phoneE164,
      status: u.status,
      roles,
      uiLang: u.uiLang,
      createdAt: u.createdAt.toISOString(),
    };
  }

  private tutorRow(t: typeof tutorProfiles.$inferSelect) {
    const until = t.subscriptionPaidUntil;
    return {
      status: t.status,
      bio: t.bio ?? '',
      lessonPriceKzt: t.lessonPriceKzt,
      kaspiPhone: t.kaspiPhone,
      kaspiPayUrl: t.kaspiPayUrl,
      subscriptionPaidUntil: iso(until),
      subscriptionActive: !!until && until > this.clock.now(),
      documentCheck: t.documentType ? { documentType: t.documentType, last4: t.documentLast4 ?? '', checkedAt: iso(t.documentCheckedAt) } : null,
    };
  }

  private bookingRow(b: typeof bookings.$inferSelect, names: Map<string, string>) {
    return {
      id: b.id,
      status: b.status,
      startsAt: b.startsAt.toISOString(),
      endsAt: b.endsAt.toISOString(),
      student: { id: b.studentId, displayName: names.get(b.studentId) ?? '' },
      tutor: { id: b.tutorId, displayName: names.get(b.tutorId) ?? '' },
      studentPaidAt: iso(b.studentPaidAt),
      tutorReceivedAt: iso(b.tutorReceivedAt),
      cancelledAt: iso(b.cancelledAt),
      lateCancel: b.lateCancel,
    };
  }

  private paymentRow(p: typeof tutorSubscriptionPayments.$inferSelect) {
    return {
      id: p.id,
      amountKzt: p.amountKzt,
      months: p.months,
      method: p.method,
      periodFrom: p.periodFrom.toISOString(),
      periodTo: p.periodTo.toISOString(),
      note: p.note,
      refundOf: p.refundOf,
      createdAt: p.createdAt.toISOString(),
    };
  }

  private planPaymentRow(p: typeof studentPlanPayments.$inferSelect) {
    return {
      id: p.id,
      amountKzt: p.amountKzt,
      lessons: p.lessons,
      clubPasses: p.clubPasses,
      method: p.method,
      periodFrom: p.periodFrom.toISOString(),
      periodTo: p.periodTo.toISOString(),
      note: p.note,
      refundOf: p.refundOf,
      createdAt: p.createdAt.toISOString(),
    };
  }
}
