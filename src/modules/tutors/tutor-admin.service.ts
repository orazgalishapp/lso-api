import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';
import { assertTutorAge } from '../../common/age.js';
import type { Clock } from '../../common/clock.js';
import { ApiError } from '../../common/errors.js';
import { normalizeEmail, normalizeKzPhone } from '../../common/text.js';
import { CLOCK, DB } from '../../common/tokens.js';
import { RULES } from '../../config/config.js';
import type { Db } from '../../infra/db/db.js';
import { tutorProfiles, tutorSubscriptionPayments, userRoles, users } from '../../infra/db/schema.js';

const DAY = 86_400_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type TutorStatus = 'applicant' | 'approved' | 'suspended' | 'disabled';

/** Adds months in calendar terms (31 Jan + 1 month → 28/29 Feb), in UTC. */
export function addMonths(d: Date, months: number): Date {
  const r = new Date(d);
  const day = r.getUTCDate();
  r.setUTCDate(1);
  r.setUTCMonth(r.getUTCMonth() + months);
  const last = new Date(Date.UTC(r.getUTCFullYear(), r.getUTCMonth() + 1, 0)).getUTCDate();
  r.setUTCDate(Math.min(day, last));
  return r;
}

/**
 * Admin actions on tutors, run from the command line (`npm run admin`) until there is an admin screen:
 * approve or suspend a tutor, record a subscription payment or a free trial.
 */
@Injectable()
export class TutorAdminService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async list() {
    const rows = await this.db
      .select({
        id: users.id,
        displayName: users.displayName,
        phone: users.phoneE164,
        email: users.email,
        status: tutorProfiles.status,
        paidUntil: tutorProfiles.subscriptionPaidUntil,
        price: tutorProfiles.lessonPriceKzt,
        kaspiPhone: tutorProfiles.kaspiPhone,
        kaspiPayUrl: tutorProfiles.kaspiPayUrl,
      })
      .from(users)
      .innerJoin(tutorProfiles, eq(tutorProfiles.userId, users.id))
      .innerJoin(userRoles, and(eq(userRoles.userId, users.id), eq(userRoles.role, 'tutor')))
      .where(eq(users.status, 'active'))
      .orderBy(asc(users.createdAt));
    return rows;
  }

  /**
   * Gives an existing account the tutor role (status "applicant": not visible until approved and paid).
   * The account keeps any student role it had. Safe to run twice.
   */
  /** Gives an existing account a role (admin, methodist…). Safe to run twice. */
  async makeRole(contact: string, role: 'admin' | 'methodist') {
    const phone = normalizeKzPhone(contact);
    const where = UUID.test(contact) ? eq(users.id, contact) : phone ? eq(users.phoneE164, phone) : eq(users.email, normalizeEmail(contact));
    const [u] = await this.db.select({ id: users.id }).from(users).where(and(where, eq(users.status, 'active')));
    if (!u) throw new ApiError(404, 'not_found', `No active account with ${contact}`);
    await this.db.insert(userRoles).values({ userId: u.id, role }).onConflictDoNothing();
    return { id: u.id };
  }

  async makeTutor(contact: string) {
    const phone = normalizeKzPhone(contact);
    const where = UUID.test(contact) ? eq(users.id, contact) : phone ? eq(users.phoneE164, phone) : eq(users.email, normalizeEmail(contact));
    const [u] = await this.db
      .select({ id: users.id, birthDate: users.birthDate })
      .from(users)
      .where(and(where, eq(users.status, 'active')));
    if (!u) throw new ApiError(404, 'not_found', `No active account with ${contact}`);
    assertTutorAge(u.birthDate, this.clock.now());
    await this.db.insert(userRoles).values({ userId: u.id, role: 'tutor' }).onConflictDoNothing();
    await this.db.insert(tutorProfiles).values({ userId: u.id }).onConflictDoNothing();
    return { id: u.id };
  }

  async setStatus(contact: string, status: TutorStatus) {
    const id = await this.find(contact);
    await this.db.update(tutorProfiles).set({ status, updatedAt: this.clock.now() }).where(eq(tutorProfiles.userId, id));
    return { id, status };
  }

  /**
   * Records a payment (or a free trial) and moves "paid until" forward. A payment made before the end
   * continues from the old end date; after a gap it starts today.
   */
  async addSubscription(contact: string, months: number, amountKzt: number, method: 'manual' | 'trial', note?: string) {
    if (!Number.isInteger(months) || months < 1 || months > 24) throw new Error('months must be 1…24');
    if (!Number.isInteger(amountKzt) || amountKzt < 0) throw new Error('amount must be a whole number of tenge ≥ 0');
    const id = await this.find(contact);
    const now = this.clock.now();
    return this.db.transaction(async (tx) => {
      const [p] = await tx.select().from(tutorProfiles).where(eq(tutorProfiles.userId, id)).for('update');
      const from = p?.subscriptionPaidUntil && p.subscriptionPaidUntil > now ? p.subscriptionPaidUntil : now;
      const to = addMonths(from, months);
      await tx.insert(tutorSubscriptionPayments).values({
        tutorId: id,
        amountKzt,
        months,
        periodFrom: from,
        periodTo: to,
        method,
        note: note ?? null,
        createdAt: now,
        updatedAt: now,
      });
      await tx.update(tutorProfiles).set({ subscriptionPaidUntil: to, updatedAt: now }).where(eq(tutorProfiles.userId, id));
      const expected = RULES.tutorSubscription.priceKzt * months;
      return { id, paidUntil: to, warning: method === 'manual' && amountKzt !== expected ? `expected ${expected} ₸ for ${months} month(s)` : null };
    });
  }

  /**
   * Lawyer task Б5: records that an admin saw the tutor's identity document. Only the type and the last 4 characters
   * are kept, never a copy. `adminId` is null when run from the server command line.
   */
  async documentCheck(contact: string, type: 'id_card' | 'passport' | 'residence_permit', last4: string, adminId: string | null) {
    const value = last4.trim().toUpperCase();
    if (!/^[0-9A-Z]{4}$/.test(value)) throw ApiError.validation([{ field: 'last4', code: 'validation_failed' }]);
    const id = await this.find(contact);
    const now = this.clock.now();
    const [before] = await this.db.select().from(tutorProfiles).where(eq(tutorProfiles.userId, id));
    await this.db
      .update(tutorProfiles)
      .set({ documentType: type, documentLast4: value, documentCheckedAt: now, documentCheckedBy: adminId, updatedAt: now })
      .where(eq(tutorProfiles.userId, id));
    return { id, before: before?.documentType ? { type: before.documentType, last4: before.documentLast4 } : null, after: { type, last4: value } };
  }

  /**
   * Lawyer task Б7: money returned for one subscription payment. The paid period is shortened in proportion
   * (the whole amount → the whole period that payment bought). Several partial refunds are allowed up to the amount paid.
   * `hint` tells the admin about the 7-day rule in the tutor offer (full refund within 7 days of paying); it is advice, not automatic.
   */
  async refund(paymentId: string, amountKzt: number, reason: string) {
    if (!UUID.test(paymentId)) throw new ApiError(404, 'not_found', 'Payment not found');
    if (!Number.isInteger(amountKzt) || amountKzt < 1) throw ApiError.validation([{ field: 'amountKzt', code: 'validation_failed' }]);
    const now = this.clock.now();
    return this.db.transaction(async (tx) => {
      const [p] = await tx.select().from(tutorSubscriptionPayments).where(eq(tutorSubscriptionPayments.id, paymentId)).for('update');
      if (!p || p.method !== 'manual') throw new ApiError(404, 'not_found', 'Payment not found');
      const done = await tx
        .select({ amount: tutorSubscriptionPayments.amountKzt })
        .from(tutorSubscriptionPayments)
        .where(eq(tutorSubscriptionPayments.refundOf, p.id));
      const left = p.amountKzt - done.reduce((a, r) => a + r.amount, 0);
      if (amountKzt > left) throw new ApiError(422, 'validation_failed', 'More than was paid', { maxKzt: left });
      const [tp] = await tx.select().from(tutorProfiles).where(eq(tutorProfiles.userId, p.tutorId)).for('update');
      const oldUntil = tp?.subscriptionPaidUntil ?? now;
      const removeMs = p.amountKzt > 0 ? Math.round(((p.periodTo.getTime() - p.periodFrom.getTime()) * amountKzt) / p.amountKzt) : 0;
      const newUntil = new Date(oldUntil.getTime() - removeMs);
      await tx.insert(tutorSubscriptionPayments).values({
        tutorId: p.tutorId,
        amountKzt,
        months: 0,
        periodFrom: newUntil,
        periodTo: oldUntil,
        method: 'refund',
        refundOf: p.id,
        note: reason,
        createdAt: now,
        updatedAt: now,
      });
      await tx.update(tutorProfiles).set({ subscriptionPaidUntil: newUntil, updatedAt: now }).where(eq(tutorProfiles.userId, p.tutorId));
      const daysSincePayment = Math.floor((now.getTime() - p.createdAt.getTime()) / DAY);
      return {
        tutorId: p.tutorId,
        paidUntilBefore: oldUntil,
        paidUntil: newUntil,
        daysSincePayment,
        hint: daysSincePayment <= 7 ? ('within_7_days' as const) : ('after_7_days' as const),
      };
    });
  }

  /** Tutors whose subscription ends within `days` (for a reminder). */
  async endingSoon(days: number) {
    const now = this.clock.now().getTime();
    return (await this.list()).filter((t) => t.paidUntil && t.paidUntil.getTime() > now && t.paidUntil.getTime() - now <= days * DAY);
  }

  /** A tutor by user id, phone (+7…/8…) or email. */
  private async find(contact: string): Promise<string> {
    const phone = normalizeKzPhone(contact);
    const where = UUID.test(contact) ? eq(users.id, contact) : phone ? eq(users.phoneE164, phone) : eq(users.email, normalizeEmail(contact));
    const [u] = await this.db
      .select({ id: users.id })
      .from(users)
      .innerJoin(userRoles, and(eq(userRoles.userId, users.id), eq(userRoles.role, 'tutor')))
      .where(and(where, eq(users.status, 'active')));
    if (!u) throw new ApiError(404, 'not_found', `No active tutor with ${contact}`);
    // Older tutor accounts may have no profile row yet.
    await this.db.insert(tutorProfiles).values({ userId: u.id }).onConflictDoNothing();
    return u.id;
  }
}
