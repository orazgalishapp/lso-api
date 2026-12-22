import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, gt, inArray, lte, not, like, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Clock } from '../../common/clock.js';
import { ApiError } from '../../common/errors.js';
import { RateLimitService } from '../../common/rate-limit.service.js';
import { CLOCK, DB } from '../../common/tokens.js';
import { RULES } from '../../config/config.js';
import type { Db } from '../../infra/db/db.js';
import { bookings, lessonOffers, tutorProfiles, userRoles, users } from '../../infra/db/schema.js';
import { localDate } from '../tutors/slots.js';
import { TutorsService } from '../tutors/tutors.service.js';
import { BookingsService, type BookingView } from './bookings.service.js';

const L = RULES.lessons;
const O = RULES.lessonOffers;
const MIN = 60_000;
const firstName = (s: string) => s.trim().split(/\s+/)[0] ?? '';

type OfferRow = typeof lessonOffers.$inferSelect;
export interface LessonOfferView {
  id: string;
  tutor: { id: string; displayName: string };
  startsAt: string;
  endsAt: string;
  /** Until when the student can answer. */
  expiresAt: string;
  priceKzt: number | null;
}
export interface KnownStudent {
  id: string;
  name: string;
  lessons: number;
  next: Date | null;
  last: Date | null;
}
export type OfferEvent = { type: 'offer.created' | 'offer.declined'; offerId: string; tutorId: string; studentId: string };

/**
 * «Предложить урок»: a tutor suggests a free time to a student who already had a lesson booked with them. Nothing is
 * booked until the student accepts; then it is an ordinary booking made by the student, with all the usual checks.
 * The time is not held meanwhile: whoever books it first gets it.
 */
@Injectable()
export class LessonOffersService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(RateLimitService) private readonly limits: RateLimitService,
    @Inject(TutorsService) private readonly tutors: TutorsService,
    @Inject(BookingsService) private readonly bookingsSvc: BookingsService,
  ) {}

  /** Set by the notifications module at start-up (avoids a circular import). */
  onEvent: (e: OfferEvent) => Promise<void> = async () => {};

  // ------------------------------------------------------------ tutor

  /** Everyone who has (or had) a lesson with this tutor: the soonest next lesson first, then the most recent. */
  async students(tutorId: string, only?: string): Promise<KnownStudent[]> {
    if (only && !z.uuid().safeParse(only).success) return [];
    const now = this.clock.now();
    const next = sql<Date | null>`min(${bookings.startsAt}) filter (where ${bookings.status} in ('booked','in_progress') and ${bookings.endsAt} > ${now.toISOString()}::timestamptz)`.mapWith(bookings.startsAt);
    const last = sql<Date | null>`max(${bookings.startsAt}) filter (where ${bookings.endsAt} <= ${now.toISOString()}::timestamptz)`.mapWith(bookings.startsAt);
    const rows = await this.db
      .select({ id: users.id, displayName: users.displayName, lessons: sql<number>`count(*)`.mapWith(Number), next, last })
      .from(bookings)
      .innerJoin(users, eq(users.id, bookings.studentId))
      .where(
        and(eq(bookings.tutorId, tutorId), eq(users.status, 'active'), not(like(bookings.roomName, 'lesson\\_test\\_%')), only ? eq(users.id, only) : undefined),
      )
      .groupBy(users.id, users.displayName);
    return rows
      .map(({ displayName, ...r }) => ({ ...r, name: firstName(displayName) }))
      .sort((a, b) =>
        a.next || b.next
          ? (a.next?.getTime() ?? Infinity) - (b.next?.getTime() ?? Infinity)
          : (b.last?.getTime() ?? 0) - (a.last?.getTime() ?? 0) || a.name.localeCompare(b.name),
      );
  }

  /** Times free for both, with enough time left for the student to answer. */
  async slots(tutorId: string, studentId: string, from: string | undefined, days: number): Promise<Date[]> {
    await this.known(tutorId, studentId);
    const { slots } = await this.tutors.slots(studentId, tutorId, from, days, tutorId);
    const earliest = this.clock.now().getTime() + (L.minLeadMin + O.minAnswerMin) * MIN;
    return slots.map((s) => new Date(s)).filter((s) => s.getTime() >= earliest);
  }

  async create(tutorId: string, studentId: string, startsAt: Date): Promise<OfferRow> {
    await this.limits.hit([{ key: `offers:${tutorId}`, max: O.perTutorPerHour, windowSec: 3600 }]);
    const free = await this.slots(tutorId, studentId, localDate(startsAt.getTime(), L.tzOffsetMin), 1);
    if (!free.some((s) => s.getTime() === startsAt.getTime())) throw new ApiError(409, 'slot_taken', 'This time is not free any more');
    const now = this.clock.now();
    await this.db
      .update(lessonOffers)
      .set({ status: 'expired', updatedAt: now })
      .where(and(eq(lessonOffers.tutorId, tutorId), eq(lessonOffers.status, 'pending'), lte(lessonOffers.expiresAt, now)));
    const open = await this.sent(tutorId, studentId);
    const same = open.find((o) => o.startsAt.getTime() === startsAt.getTime());
    if (same) return same;
    if (open.length >= O.maxOpenPerStudent) throw new ApiError(422, 'limit_reached', 'Too many unanswered suggestions for this student', { max: O.maxOpenPerStudent });
    const expiresAt = new Date(Math.min(now.getTime() + O.ttlHours * 60 * MIN, startsAt.getTime() - L.minLeadMin * MIN));
    const [row] = await this.db
      .insert(lessonOffers)
      .values({ tutorId, studentId, startsAt, expiresAt, createdAt: now, updatedAt: now })
      .onConflictDoNothing()
      .returning();
    // Pressed twice at once: the other press made it.
    if (!row) return (await this.sent(tutorId, studentId)).find((o) => o.startsAt.getTime() === startsAt.getTime())!;
    await this.onEvent({ type: 'offer.created', offerId: row.id, tutorId, studentId });
    return row;
  }

  /** This tutor's unanswered suggestions to one student. */
  async sent(tutorId: string, studentId: string): Promise<OfferRow[]> {
    return this.db
      .select()
      .from(lessonOffers)
      .where(and(eq(lessonOffers.tutorId, tutorId), eq(lessonOffers.studentId, studentId), this.open()))
      .orderBy(asc(lessonOffers.startsAt));
  }

  async withdraw(tutorId: string, id: string): Promise<OfferRow> {
    const o = await this.byId(id);
    if (!o || o.tutorId !== tutorId) throw new ApiError(404, 'not_found', 'Suggestion not found');
    return this.answer(o, 'withdrawn');
  }

  // ------------------------------------------------------------ student

  async list(studentId: string): Promise<LessonOfferView[]> {
    const rows = await this.db
      .select({ o: lessonOffers, displayName: users.displayName, priceKzt: tutorProfiles.lessonPriceKzt })
      .from(lessonOffers)
      .innerJoin(users, and(eq(users.id, lessonOffers.tutorId), eq(users.status, 'active')))
      .leftJoin(tutorProfiles, eq(tutorProfiles.userId, lessonOffers.tutorId))
      .where(and(eq(lessonOffers.studentId, studentId), this.open()))
      .orderBy(asc(lessonOffers.startsAt));
    return rows.map(({ o, displayName, priceKzt }) => ({
      id: o.id,
      tutor: { id: o.tutorId, displayName: firstName(displayName) },
      startsAt: o.startsAt.toISOString(),
      endsAt: new Date(o.startsAt.getTime() + L.durationMin * MIN).toISOString(),
      expiresAt: o.expiresAt.toISOString(),
      priceKzt,
    }));
  }

  async accept(studentId: string, id: string): Promise<BookingView> {
    const o = await this.mine(studentId, id);
    // Pressed twice: the lesson is already there.
    if (o.status === 'accepted' && o.bookingId) return this.bookingsSvc.get(studentId, o.bookingId);
    await this.answer(o, 'accepted');
    try {
      const b = await this.bookingsSvc.create(studentId, { tutorId: o.tutorId, startsAt: o.startsAt.toISOString(), kind: 'regular' });
      await this.set(o.id, { bookingId: b.id });
      return b;
    } catch (err) {
      // The time went to someone else (or cannot be booked now): the suggestion is over. Anything else: it stays open.
      const over = err instanceof ApiError && ['slot_taken', 'booking_time_invalid', 'not_found'].includes(err.code);
      await this.set(o.id, { status: over ? 'expired' : 'pending' });
      throw err;
    }
  }

  async decline(studentId: string, id: string): Promise<OfferRow> {
    const o = await this.mine(studentId, id);
    if (o.status === 'declined') return o;
    const done = await this.answer(o, 'declined');
    await this.onEvent({ type: 'offer.declined', offerId: o.id, tutorId: o.tutorId, studentId });
    return done;
  }

  // ------------------------------------------------------------ inside

  async byId(id: string): Promise<OfferRow | null> {
    if (!z.uuid().safeParse(id).success) return null;
    const [o] = await this.db.select().from(lessonOffers).where(eq(lessonOffers.id, id));
    return o ?? null;
  }

  isOpen(o: OfferRow): boolean {
    return o.status === 'pending' && o.expiresAt > this.clock.now();
  }

  private open() {
    return and(eq(lessonOffers.status, 'pending'), gt(lessonOffers.expiresAt, this.clock.now()));
  }

  private async mine(studentId: string, id: string): Promise<OfferRow> {
    const o = await this.byId(id);
    if (!o || o.studentId !== studentId) throw new ApiError(404, 'not_found', 'Suggestion not found');
    return o;
  }

  /** Only one answer counts, even when two arrive at once. */
  private async answer(o: OfferRow, status: 'accepted' | 'declined' | 'withdrawn'): Promise<OfferRow> {
    const [done] = await this.db
      .update(lessonOffers)
      .set({ status, updatedAt: this.clock.now() })
      .where(and(eq(lessonOffers.id, o.id), this.open()))
      .returning();
    if (!done) throw new ApiError(422, 'offer_closed', 'This suggestion was already answered, withdrawn or is too old');
    return done;
  }

  private async set(id: string, set: Partial<Pick<OfferRow, 'status' | 'bookingId'>>) {
    await this.db.update(lessonOffers).set({ ...set, updatedAt: this.clock.now() }).where(eq(lessonOffers.id, id));
  }

  private async known(tutorId: string, studentId: string) {
    const [s] = await this.students(tutorId, studentId);
    const roles = s ? await this.db.select({ role: userRoles.role }).from(userRoles).where(and(eq(userRoles.userId, studentId), inArray(userRoles.role, ['student']))) : [];
    if (!s || !roles.length) throw new ApiError(404, 'not_found', 'Not your student');
    return s;
  }
}
