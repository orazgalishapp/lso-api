import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';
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
      .select({ id: users.id })
      .from(users)
      .where(and(where, eq(users.status, 'active')));
    if (!u) throw new ApiError(404, 'not_found', `No active account with ${contact}`);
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
