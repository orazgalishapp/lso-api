import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gt, inArray, isNull, lte, not, or, sql } from 'drizzle-orm';
import { TrackSource } from 'livekit-server-sdk';
import { z } from 'zod';
import type { Clock } from '../../common/clock.js';
import { ApiError } from '../../common/errors.js';
import { normalizeEmail, normalizeKzPhone } from '../../common/text.js';
import { RateLimitService } from '../../common/rate-limit.service.js';
import { CLOCK, DB } from '../../common/tokens.js';
import { RULES } from '../../config/config.js';
import { type Db, isExclusionViolation } from '../../infra/db/db.js';
import { bookings, lessonNotes, lessonPlans, lessonQuizResults, lessonRatings, recordingConsents, tutorProfiles, userMistakes, userRoles, users } from '../../infra/db/schema.js';
import { type JoinTicket, LiveKitService } from '../video/livekit.service.js';
import { LessonPlansService, type LessonPlanView, planView } from './lesson-plans.service.js';
import { RecordingsService } from './recordings.service.js';
import { fitsSchedule } from '../tutors/slots.js';
import { canBeLate } from '../telegram/telegram-cards.js';
import { bookableTutor, paymentMethodsOf, type PaymentMethod, TutorsService } from '../tutors/tutors.service.js';
import { TutorStrikesService } from '../tutors/tutor-strikes.service.js';

const L = RULES.lessons;
const MIN = 60_000;
const ACTIVE = ['booked', 'in_progress'] as const;

export const createBookingSchema = z.strictObject({
  tutorId: z.uuid(),
  startsAt: z.iso.datetime({ offset: true }),
  /** Only regular lessons for now; trial and B2B lessons come with payments. */
  kind: z.literal('regular').default('regular'),
  /** From the tutor's personal invite link (`?invite=…`): the lesson is marked `source: tutor_invite`. */
  inviteCode: z.string().trim().min(4).max(32).optional(),
});
export const cancelSchema = z.strictObject({ reason: z.string().trim().max(500).optional() });
export const consentSchema = z.strictObject({ granted: z.boolean() });
export const setPlanSchema = z.strictObject({ planId: z.uuid().nullable() });
export const rescheduleSchema = z.strictObject({ startsAt: z.iso.datetime({ offset: true }) });
export const rateSchema = z.strictObject({
  stars: z.number().int().min(1).max(5),
  tags: z.array(z.enum(RULES.ratings.tags)).max(RULES.ratings.tags.length).default([]),
  comment: z.string().trim().max(RULES.ratings.commentMax).default(''),
});
/** A finished practice quiz: the score, and what went wrong (mistakes with their topic feed the weak spots). */
export const quizSchema = z
  .strictObject({
    score: z.number().int().min(0),
    total: z.number().int().min(1).max(30),
    missed: z
      .array(
        z.discriminatedUnion('kind', [
          z.strictObject({ kind: z.literal('word'), en: z.string().trim().min(1).max(60), tr: z.string().trim().min(1).max(80) }),
          z.strictObject({
            kind: z.literal('mistake'),
            tag: z.string().regex(/^[a-z0-9_]{2,40}$/),
            wrong: z.string().trim().min(1).max(300),
            right: z.string().trim().min(1).max(300),
          }),
        ]),
      )
      .max(30)
      .default([]),
  })
  .refine((q) => q.score <= q.total, { message: 'score cannot be more than total', path: ['score'] });
export const listSchema = z.strictObject({ when: z.enum(['upcoming', 'past']).default('upcoming') });

type BookingRow = typeof bookings.$inferSelect;
type Role = 'student' | 'tutor';

export interface BookingView {
  id: string;
  kind: string;
  status: string;
  /** catalog | tutor_invite (lawyer task Б1). */
  source: string;
  startsAt: string;
  endsAt: string;
  myRole: Role;
  counterpart: { id: string; displayName: string };
  room: { opensAt: string; closesAt: string };
  recording: { mine: boolean | null; theirs: boolean | null; allowed: boolean };
  /** The tutor's plan for this lesson, if picked. `courseLessonId`: the plan was made from this library lesson. */
  plan: { id: string; title: string; courseLessonId: string | null } | null;
  /** The tutor pressed «Завершить урок» (null: the lesson ended on its own or has not ended). */
  endedAt: string | null;
  /** This lesson replaced an earlier one that the student moved. */
  rescheduledFromId: string | null;
  /** The student's rating (both people see it). `canRate`: this student may rate or change it now. */
  rating: { stars: number; tags: string[]; comment: string; updatedAt: string } | null;
  canRate: boolean;
  /** The student's practice quiz of this lesson (both see it). */
  quiz: { score: number; total: number; bestScore: number; attempts: number; updatedAt: string } | null;
  cancelledAt: string | null;
  lateCancel: boolean;
  /**
   * Students pay the tutor directly (Kaspi); UiLearn never holds the money. The Kaspi details are shown
   * only to this lesson's student and only while the lesson is not cancelled.
   */
  payment: {
    priceKzt: number | null;
    methods: PaymentMethod[];
    kaspiPhone: string | null;
    kaspiPayUrl: string | null;
    studentPaidAt: string | null;
    tutorReceivedAt: string | null;
  };
  createdAt: string;
}

const CANCELLED = ['cancelled_by_student', 'cancelled_by_tutor', 'cancelled_by_admin'];

/** Things other modules (notifications) react to. */
export type BookingEvent =
  | { type: 'booking.created' | 'booking.cancelled' | 'booking.paid_marked' | 'booking.rated' | 'booking.test_created'; bookingId: string; actorId: string | null }
  | { type: 'booking.rescheduled'; bookingId: string; fromId: string; actorId: string }
  | { type: 'booking.completed'; bookingId: string; actorId: string | null }
  /** Someone entered the room for the first time. */
  | { type: 'booking.joined'; bookingId: string; actorId: string }
  | { type: 'booking.late'; bookingId: string; actorId: string; minutes: number }
  | { type: 'tutor.strikes_alert'; tutorId: string; strikes: number };

export interface LessonJoinTicket extends JoinTicket {
  bookingId: string;
  role: Role;
}

/** First name only: the other person sees it in the room; LiveKit logs it. */
const firstName = (displayName: string) => displayName.trim().split(/\s+/)[0] ?? '';

function ratingView(r: typeof lessonRatings.$inferSelect | undefined): BookingView['rating'] {
  return r ? { stars: r.stars, tags: r.tags as string[], comment: r.comment, updatedAt: r.updatedAt.toISOString() } : null;
}

function quizView(q: typeof lessonQuizResults.$inferSelect | undefined): BookingView['quiz'] {
  return q ? { score: q.score, total: q.total, bestScore: q.bestScore, attempts: q.attempts, updatedAt: q.updatedAt.toISOString() } : null;
}

export function roomWindow(b: { startsAt: Date; endsAt: Date }) {
  return {
    opensAt: new Date(b.startsAt.getTime() - L.roomOpensBeforeMin * MIN),
    closesAt: new Date(b.endsAt.getTime() + L.roomClosesAfterMin * MIN),
  };
}

/**
 * Lessons with a tutor: book, list, cancel, consent to recording (recording itself: RecordingsService), and get into the video room.
 * The start must fall inside the tutor's week template and outside their time off (reason `not_available`).
 * Not yet: payment from a lesson package, transfer, outcomes.
 */
@Injectable()
export class BookingsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(RateLimitService) private readonly limits: RateLimitService,
    @Inject(LiveKitService) private readonly livekit: LiveKitService,
    @Inject(LessonPlansService) private readonly plans: LessonPlansService,
    @Inject(TutorsService) private readonly tutors: TutorsService,
    @Inject(RecordingsService) private readonly recordings: RecordingsService,
    @Inject(TutorStrikesService) private readonly strikes: TutorStrikesService,
  ) {}

  /** Optional hook: the notifications module tells people about changes. Set at start-up (avoids a circular import). */
  onEvent: (e: BookingEvent) => Promise<void> = async () => {};

  async create(studentId: string, input: z.output<typeof createBookingSchema>): Promise<BookingView> {
    await this.limits.hit([{ key: `bookings:create:${studentId}`, max: L.bookingsPerUserPerHour, windowSec: 3600 }]);
    if (!(await this.hasRole(studentId, 'student'))) throw new ApiError(403, 'forbidden', 'Only students can book lessons');
    if (input.tutorId === studentId) throw new ApiError(404, 'not_found', 'Tutor not found');
    const [tutor] = await this.db
      .select({ id: users.id, inviteCode: tutorProfiles.inviteCode })
      .from(users)
      .innerJoin(tutorProfiles, eq(tutorProfiles.userId, users.id))
      .innerJoin(userRoles, and(eq(userRoles.userId, users.id), eq(userRoles.role, 'tutor')))
      .where(and(eq(users.id, input.tutorId), bookableTutor(this.clock.now())));
    if (!tutor) throw new ApiError(404, 'not_found', 'Tutor not found');

    const now = this.clock.now();
    const startsAt = new Date(input.startsAt);
    await this.checkStart(tutor.id, startsAt, now);

    // Invited once → this student stays the tutor's own for later lessons too.
    let source: 'catalog' | 'tutor_invite' = 'catalog';
    if (input.inviteCode && tutor.inviteCode && input.inviteCode === tutor.inviteCode) source = 'tutor_invite';
    else {
      const [prev] = await this.db
        .select({ id: bookings.id })
        .from(bookings)
        .where(and(eq(bookings.studentId, studentId), eq(bookings.tutorId, tutor.id), eq(bookings.source, 'tutor_invite')))
        .limit(1);
      if (prev) source = 'tutor_invite';
    }

    const id = crypto.randomUUID();
    try {
      await this.db.insert(bookings).values({
        id,
        studentId,
        tutorId: tutor.id,
        kind: input.kind,
        source,
        startsAt,
        endsAt: new Date(startsAt.getTime() + L.durationMin * MIN),
        roomName: `lesson_${id}`,
        createdAt: now,
        updatedAt: now,
      });
    } catch (err) {
      if (isExclusionViolation(err)) throw new ApiError(409, 'slot_taken', 'The tutor or you already have a lesson at this time');
      throw err;
    }
    await this.onEvent({ type: 'booking.created', bookingId: id, actorId: studentId });
    return this.get(studentId, id);
  }

  async list(userId: string, when: 'upcoming' | 'past'): Promise<BookingView[]> {
    const now = this.clock.now();
    // A lesson stays "upcoming" until its room closes, so a running lesson is still on the home screen.
    const openUntil = new Date(now.getTime() - L.roomClosesAfterMin * MIN);
    const mine = or(eq(bookings.studentId, userId), eq(bookings.tutorId, userId));
    const upcoming = and(inArray(bookings.status, [...ACTIVE]), gt(bookings.endsAt, openUntil));
    const rows = await this.db
      .select()
      .from(bookings)
      .where(and(mine, when === 'upcoming' ? upcoming : not(upcoming!)))
      .orderBy(when === 'upcoming' ? asc(bookings.startsAt) : desc(bookings.startsAt))
      .limit(100);
    return this.views(userId, rows);
  }

  async get(userId: string, id: string): Promise<BookingView> {
    const [view] = await this.views(userId, [await this.own(userId, id)]);
    return view!;
  }

  async cancel(userId: string, id: string, reason?: string): Promise<BookingView> {
    if (!z.uuid().safeParse(id).success) throw new ApiError(404, 'not_found', 'Lesson not found');
    const now = this.clock.now();
    const byTutor = await this.db.transaction(async (tx) => {
      const [b] = await tx.select().from(bookings).where(eq(bookings.id, id)).for('update');
      const role = b && this.roleIn(b, userId);
      if (!b || !role) throw new ApiError(404, 'not_found', 'Lesson not found');
      if (b.status !== 'booked' || b.startsAt <= now) {
        throw new ApiError(422, 'booking_not_cancellable', 'Only a lesson that has not started can be cancelled', { status: b.status });
      }
      await tx
        .update(bookings)
        .set({
          status: role === 'student' ? 'cancelled_by_student' : 'cancelled_by_tutor',
          cancelledAt: now,
          cancelledBy: userId,
          cancelReason: reason || null,
          lateCancel: b.startsAt.getTime() - now.getTime() < L.freeCancelHours * 60 * MIN,
          updatedAt: now,
        })
        .where(eq(bookings.id, id));
      return role === 'tutor' ? b.tutorId : null;
    });
    if (byTutor) await this.strikeCheck(byTutor);
    await this.onEvent({ type: 'booking.cancelled', bookingId: id, actorId: userId });
    return this.get(userId, id);
  }

  /**
   * The tutor ends the lesson («Завершить урок»): the outcome is decided now (student came → completed, else
   * no_show_student), recording stops and the room is closed, so the student's app shows the end screen at once.
   * Without the student it is allowed only after the tutor waited RULES.lessons.finishNoStudentWaitMin.
   */
  async finish(userId: string, id: string): Promise<BookingView> {
    const b = await this.own(userId, id);
    if (this.roleIn(b, userId) !== 'tutor') throw new ApiError(403, 'forbidden', 'Only the tutor ends the lesson');
    const now = this.clock.now();
    const { opensAt, closesAt } = roomWindow(b);
    if (!(ACTIVE as readonly string[]).includes(b.status) || now < opensAt || now >= closesAt) {
      throw new ApiError(422, 'lesson_finished', 'Only a lesson whose room is open can be ended', { status: b.status });
    }
    const waitUntil = new Date(b.startsAt.getTime() + L.finishNoStudentWaitMin * MIN);
    if (!b.studentJoinedAt && now < waitUntil) {
      throw new ApiError(422, 'too_early_to_finish', 'The student has not come yet; wait a little before ending', { waitUntil: waitUntil.toISOString() });
    }
    const status = b.studentJoinedAt ? 'completed' : 'no_show_student';
    const done = await this.db
      .update(bookings)
      .set({ status, endedAt: now, tutorJoinedAt: b.tutorJoinedAt ?? now, updatedAt: now })
      .where(and(eq(bookings.id, id), inArray(bookings.status, [...ACTIVE])))
      .returning({ id: bookings.id });
    if (done.length) {
      await this.recordings.sync(id);
      await this.livekit.endRoom(b.roomName);
      if (status === 'completed') await this.onEvent({ type: 'booking.completed', bookingId: id, actorId: userId });
    }
    return this.get(userId, id);
  }

  /**
   * The student moves a lesson to another free time of the same tutor («Перенести»). Allowed while a free cancel is
   * still possible (RULES.lessons.freeCancelHours before the start). The old lesson becomes cancelled_by_student
   * (reason "rescheduled", not late), the new one keeps the plan, source and payment marks. One transaction: if the
   * new time is taken, nothing changes.
   */
  async reschedule(userId: string, id: string, startsAtIso: string): Promise<BookingView> {
    await this.limits.hit([{ key: `bookings:create:${userId}`, max: L.bookingsPerUserPerHour, windowSec: 3600 }]);
    const b = await this.own(userId, id);
    if (this.roleIn(b, userId) !== 'student') throw new ApiError(403, 'forbidden', 'Only the student moves a lesson; the tutor can cancel it');
    const now = this.clock.now();
    if (b.status !== 'booked' || b.startsAt <= now) {
      throw new ApiError(422, 'booking_not_cancellable', 'Only a lesson that has not started can be moved', { status: b.status });
    }
    if (b.startsAt.getTime() - now.getTime() < L.freeCancelHours * 60 * MIN) {
      throw new ApiError(422, 'too_late_to_reschedule', 'A lesson can be moved only until the free-cancel time', { freeCancelHours: L.freeCancelHours });
    }
    const startsAt = new Date(startsAtIso);
    if (startsAt.getTime() === b.startsAt.getTime()) throw ApiError.validation([{ field: 'startsAt', code: 'validation_failed' }]);
    await this.checkStart(b.tutorId, startsAt, now);
    const newId = crypto.randomUUID();
    try {
      await this.db.transaction(async (tx) => {
        const moved = await tx
          .update(bookings)
          .set({ status: 'cancelled_by_student', cancelledAt: now, cancelledBy: userId, cancelReason: 'rescheduled', lateCancel: false, updatedAt: now })
          .where(and(eq(bookings.id, id), eq(bookings.status, 'booked')))
          .returning({ id: bookings.id });
        if (!moved.length) throw new ApiError(422, 'booking_not_cancellable', 'Only a lesson that has not started can be moved', { status: b.status });
        await tx.insert(bookings).values({
          id: newId,
          studentId: b.studentId,
          tutorId: b.tutorId,
          kind: b.kind,
          source: b.source,
          planId: b.planId,
          studentPaidAt: b.studentPaidAt,
          tutorReceivedAt: b.tutorReceivedAt,
          rescheduledFromId: b.id,
          startsAt,
          endsAt: new Date(startsAt.getTime() + L.durationMin * MIN),
          roomName: `lesson_${newId}`,
          createdAt: now,
          updatedAt: now,
        });
      });
    } catch (err) {
      if (isExclusionViolation(err)) throw new ApiError(409, 'slot_taken', 'The tutor or you already have a lesson at this time');
      throw err;
    }
    await this.onEvent({ type: 'booking.rescheduled', bookingId: newId, fromId: id, actorId: userId });
    return this.get(userId, newId);
  }

  /** The student rates a completed lesson (or changes the rating within RULES.ratings.editDays). */
  async rate(userId: string, id: string, input: z.output<typeof rateSchema>): Promise<BookingView> {
    const b = await this.own(userId, id);
    if (this.roleIn(b, userId) !== 'student') throw new ApiError(403, 'forbidden', 'Only the student rates the lesson');
    if (!this.canRate(b)) {
      throw new ApiError(422, 'rating_closed', 'Only a completed lesson can be rated, within a few days', { status: b.status, editDays: RULES.ratings.editDays });
    }
    const now = this.clock.now();
    const tags = [...new Set(input.tags)];
    const [prev] = await this.db.select({ id: lessonRatings.bookingId }).from(lessonRatings).where(eq(lessonRatings.bookingId, id));
    await this.db
      .insert(lessonRatings)
      .values({ bookingId: id, studentId: b.studentId, tutorId: b.tutorId, stars: input.stars, tags, comment: input.comment, createdAt: now, updatedAt: now })
      .onConflictDoUpdate({ target: lessonRatings.bookingId, set: { stars: input.stars, tags, comment: input.comment, updatedAt: now } });
    if (!prev) await this.onEvent({ type: 'booking.rated', bookingId: id, actorId: userId });
    return this.get(userId, id);
  }

  /**
   * The student finished the lesson's practice quiz. Keeps the last and the best score. On the first try, the
   * sentences the student got wrong go to their mistakes (topic → weak spots); later tries do not add them again.
   */
  async saveQuiz(userId: string, id: string, input: z.output<typeof quizSchema>): Promise<BookingView> {
    const b = await this.own(userId, id);
    if (this.roleIn(b, userId) !== 'student') throw new ApiError(403, 'forbidden', 'Only the student takes the quiz');
    if (b.status !== 'completed') throw new ApiError(422, 'lesson_not_completed', 'The quiz opens after the lesson took place', { status: b.status });
    const now = this.clock.now();
    const [prev] = await this.db.select().from(lessonQuizResults).where(eq(lessonQuizResults.bookingId, id));
    await this.db
      .insert(lessonQuizResults)
      .values({ bookingId: id, studentId: b.studentId, score: input.score, total: input.total, bestScore: input.score, missed: input.missed, createdAt: now, updatedAt: now })
      .onConflictDoUpdate({
        target: lessonQuizResults.bookingId,
        set: {
          score: input.score,
          total: input.total,
          bestScore: Math.max(prev?.bestScore ?? 0, input.score),
          attempts: (prev?.attempts ?? 0) + 1,
          missed: input.missed,
          updatedAt: now,
        },
      });
    const wrong = input.missed.flatMap((m) => (m.kind === 'mistake' ? [m] : []));
    if (!prev && wrong.length) {
      await this.db
        .insert(userMistakes)
        .values(wrong.map((m) => ({ userId: b.studentId, tag: m.tag, source: 'exercise', sourceId: id, wrong: m.wrong, right: m.right, markedBy: 'system', createdAt: now })));
    }
    return this.get(userId, id);
  }

  private canRate(b: BookingRow): boolean {
    return b.status === 'completed' && this.clock.now().getTime() <= b.endsAt.getTime() + RULES.ratings.editDays * 1440 * MIN;
  }

  /**
   * Admin cancels a lesson (e.g. after a complaint, or a tutor who cannot be reached). Both people get an email.
   * Not a "late cancel" by anyone and no strike: the admin decided. Returns the row before and after for the audit log.
   */
  async adminCancel(adminId: string, id: string, reason: string) {
    const now = this.clock.now();
    const before = await this.db.transaction(async (tx) => {
      const [b] = await tx.select().from(bookings).where(eq(bookings.id, id)).for('update');
      if (!b) throw new ApiError(404, 'not_found', 'Lesson not found');
      if (!(ACTIVE as readonly string[]).includes(b.status) || b.endsAt <= now) {
        throw new ApiError(422, 'booking_not_cancellable', 'Only a lesson that is booked or running can be cancelled', { status: b.status });
      }
      await tx
        .update(bookings)
        .set({ status: 'cancelled_by_admin', cancelledAt: now, cancelledBy: adminId, cancelReason: reason, lateCancel: false, updatedAt: now })
        .where(eq(bookings.id, id));
      return b;
    });
    await this.recordings.sync(id);
    await this.onEvent({ type: 'booking.cancelled', bookingId: id, actorId: adminId });
    const [after] = await this.db.select().from(bookings).where(eq(bookings.id, id));
    return { before: { status: before.status }, after: { status: after!.status, reason }, studentId: before.studentId, tutorId: before.tutorId };
  }

  async setRecordingConsent(userId: string, id: string, granted: boolean): Promise<BookingView> {
    const b = await this.own(userId, id);
    if (!(ACTIVE as readonly string[]).includes(b.status)) {
      throw new ApiError(422, 'booking_not_cancellable', 'Recording can only be set for a lesson that is booked or running', { status: b.status });
    }
    const now = this.clock.now();
    await this.db
      .insert(recordingConsents)
      .values({ bookingId: id, userId, granted, createdAt: now, updatedAt: now })
      .onConflictDoUpdate({ target: [recordingConsents.bookingId, recordingConsents.userId], set: { granted, updatedAt: now } });
    // Both "yes" during the lesson → recording starts; any "no" → it stops at once.
    await this.recordings.sync(id);
    return this.get(userId, id);
  }

  /**
   * "I paid" (student) or "I received it" (tutor). Only marks; the money never passes through UiLearn.
   * Pressing again keeps the first time. Not for cancelled lessons.
   */
  async markPayment(userId: string, id: string, step: 'sent' | 'received'): Promise<BookingView> {
    const b = await this.own(userId, id);
    const need: Role = step === 'sent' ? 'student' : 'tutor';
    if (this.roleIn(b, userId) !== need) {
      throw new ApiError(403, 'forbidden', step === 'sent' ? 'Only the student marks the payment as sent' : 'Only the tutor confirms the payment');
    }
    if (CANCELLED.includes(b.status)) {
      throw new ApiError(422, 'booking_not_cancellable', 'The lesson is cancelled', { status: b.status });
    }
    const now = this.clock.now();
    const set = step === 'sent' ? (b.studentPaidAt ? null : { studentPaidAt: now }) : b.tutorReceivedAt ? null : { tutorReceivedAt: now };
    if (set) {
      await this.db.update(bookings).set({ ...set, updatedAt: now }).where(eq(bookings.id, id));
      if (step === 'sent') await this.onEvent({ type: 'booking.paid_marked', bookingId: id, actorId: userId });
    }
    return this.get(userId, id);
  }

  /** The tutor picks (or clears) the plan for a lesson that has not ended. */
  async setPlan(userId: string, id: string, planId: string | null): Promise<BookingView> {
    const b = await this.own(userId, id);
    if (this.roleIn(b, userId) !== 'tutor') throw new ApiError(403, 'forbidden', 'Only the tutor picks the lesson plan');
    if (!(ACTIVE as readonly string[]).includes(b.status)) {
      throw new ApiError(422, 'lesson_finished', 'The plan can only be changed before the lesson ends', { status: b.status });
    }
    if (planId) await this.plans.own(userId, planId);
    await this.db.update(bookings).set({ planId, updatedAt: this.clock.now() }).where(eq(bookings.id, id));
    return this.get(userId, id);
  }

  /** The lesson's plan as this person may see it (the student gets only the shared-screen part). */
  async getPlan(userId: string, id: string): Promise<{ plan: LessonPlanView | null }> {
    const b = await this.own(userId, id);
    if (!b.planId) return { plan: null };
    const [row] = await this.db.select().from(lessonPlans).where(eq(lessonPlans.id, b.planId));
    // After the room closes the student also gets the exercise answers (the lesson page lets them practise).
    const over = !(ACTIVE as readonly string[]).includes(b.status) || this.clock.now() >= roomWindow(b).closesAt;
    return { plan: row ? planView(row, this.roleIn(b, userId)!, { answers: over }) : null };
  }

  /** A ticket into this lesson's room: only the student and the tutor, only while the room is open. */
  /**
   * Admin/CLI only: a lesson that starts in a few minutes, for testing the video room with two real people.
   * Skips the "2 hours ahead", 30-minute grid and tutor-schedule rules; still refuses a clash with another lesson.
   */
  async createTestLesson(tutorContact: string, studentContact: string, startInMin: number) {
    if (!Number.isInteger(startInMin) || startInMin < 0 || startInMin > 120) {
      throw ApiError.validation([{ field: 'startInMin', code: 'validation_failed' }]);
    }
    const tutorId = await this.userWithRole(tutorContact, 'tutor');
    const studentId = await this.userWithRole(studentContact, 'student');
    if (tutorId === studentId) throw ApiError.validation([{ field: 'student', code: 'validation_failed' }]);
    const now = this.clock.now();
    const startsAt = new Date(Math.ceil((now.getTime() + startInMin * MIN) / MIN) * MIN);
    const id = crypto.randomUUID();
    try {
      await this.db.insert(bookings).values({
        id,
        studentId,
        tutorId,
        kind: 'regular',
        startsAt,
        endsAt: new Date(startsAt.getTime() + L.durationMin * MIN),
        // `lesson_test_` marks a test call: no strike, no rating or «lesson done» event when it closes.
        roomName: `lesson_test_${id}`,
        createdAt: now,
        updatedAt: now,
      });
    } catch (err) {
      if (isExclusionViolation(err)) throw new ApiError(409, 'slot_taken', 'The tutor or the student already has a lesson at this time');
      throw err;
    }
    const { opensAt, closesAt } = roomWindow({ startsAt, endsAt: new Date(startsAt.getTime() + L.durationMin * MIN) });
    // Both people get an email with their own link into the call.
    await this.onEvent({ type: 'booking.test_created', bookingId: id, actorId: null });
    return { id, startsAt, opensAt, closesAt };
  }

  private async userWithRole(contact: string, role: 'tutor' | 'student') {
    const phone = normalizeKzPhone(contact);
    const [u] = await this.db
      .select({ id: users.id })
      .from(users)
      .innerJoin(userRoles, and(eq(userRoles.userId, users.id), eq(userRoles.role, role)))
      .where(and(phone ? eq(users.phoneE164, phone) : eq(users.email, normalizeEmail(contact)), eq(users.status, 'active')));
    if (!u) throw new ApiError(404, 'not_found', `No active ${role} with ${contact}`);
    return u.id;
  }

  async join(userId: string, id: string): Promise<LessonJoinTicket> {
    await this.limits.hit([{ key: `bookings:join:${userId}`, max: L.joinsPerUserPerHour, windowSec: 3600 }]);
    const b = await this.own(userId, id);
    const role = this.roleIn(b, userId)!;
    const now = this.clock.now();
    const { opensAt, closesAt } = roomWindow(b);
    if (!(ACTIVE as readonly string[]).includes(b.status) || now < opensAt || now >= closesAt) {
      throw new ApiError(422, 'room_not_open', 'The lesson room is not open now', {
        status: b.status,
        opensAt: opensAt.toISOString(),
        closesAt: closesAt.toISOString(),
      });
    }
    const [me] = await this.db.select({ displayName: users.displayName }).from(users).where(eq(users.id, userId));
    // The token is only checked when connecting; LiveKit keeps a connected person in the room after it expires.
    const ttlSec = Math.max(60, Math.ceil((closesAt.getTime() - now.getTime()) / 1000));
    const ticket = await this.livekit.joinTicket({
      room: b.roomName,
      identity: userId,
      name: firstName(me?.displayName ?? ''),
      ttlSec,
      publishSources: [TrackSource.CAMERA, TrackSource.MICROPHONE, TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO],
      // Slides, timer, "mark a mistake", games and the shared video player all travel as data messages.
      canPublishData: true,
      attributes: { role, bookingId: b.id },
      roomConfig: { maxParticipants: L.roomMaxParticipants, emptyTimeoutSec: L.roomEmptyTimeoutSec },
    });
    return { ...ticket, bookingId: b.id, role };
  }

  /** «Буду»: the student confirms a lesson that is still ahead (the button under the reminder in Telegram). */
  async confirm(userId: string, id: string): Promise<void> {
    const b = await this.own(userId, id);
    if (this.roleIn(b, userId) !== 'student') throw new ApiError(403, 'forbidden', 'Only the student confirms');
    const now = this.clock.now();
    if (b.status !== 'booked' || b.startsAt <= now) throw new ApiError(422, 'lesson_finished', 'The lesson is not ahead any more');
    if (!b.studentConfirmedAt) await this.db.update(bookings).set({ studentConfirmedAt: now, updatedAt: now }).where(eq(bookings.id, id));
  }

  /** «Опоздаю на 5 минут»: tells the other person at once. The lesson itself does not change. */
  async late(userId: string, id: string, minutes: number): Promise<void> {
    const b = await this.own(userId, id);
    if (!canBeLate(b, userId, this.clock.now()) || !(RULES.telegram.lateMinutes as readonly number[]).includes(minutes)) {
      throw new ApiError(422, 'lesson_finished', 'Not possible now: too early, already in the room, or over');
    }
    await this.onEvent({ type: 'booking.late', bookingId: id, actorId: userId, minutes });
  }

  /** Is there anything to practise after this lesson: words or mistakes marked in it, or a plan. */
  async hasPractice(id: string): Promise<boolean> {
    const [b] = await this.db.select({ planId: bookings.planId }).from(bookings).where(eq(bookings.id, id));
    const [n] = await this.db
      .select({ n: sql<number>`count(*)` })
      .from(lessonNotes)
      .where(and(eq(lessonNotes.bookingId, id), inArray(lessonNotes.kind, ['word', 'mistake'])));
    return Boolean(b?.planId) || Number(n?.n ?? 0) > 0;
  }

  /** From the LiveKit webhook: the first person entering a lesson room starts the lesson. Returns true if it acted. */
  async onRoomEvent(e: { type: string; roomName?: string; identity?: string; at: Date }): Promise<boolean> {
    if (e.type !== 'participant_joined' || !e.roomName?.startsWith('lesson_') || !e.identity) return false;
    let came: string | null = null;
    // Who came (first time only): decides "completed" or "no-show" when the room closes.
    for (const [col, joined] of [
      [bookings.studentId, bookings.studentJoinedAt],
      [bookings.tutorId, bookings.tutorJoinedAt],
    ] as const) {
      const first = await this.db
        .update(bookings)
        .set(joined === bookings.studentJoinedAt ? { studentJoinedAt: e.at } : { tutorJoinedAt: e.at })
        .where(and(eq(bookings.roomName, e.roomName), eq(col, e.identity), isNull(joined)))
        .returning({ id: bookings.id });
      if (first.length) came = first[0]!.id;
    }
    const rows = await this.db
      .update(bookings)
      .set({ status: 'in_progress', startedAt: e.at, updatedAt: this.clock.now() })
      .where(
        and(
          eq(bookings.roomName, e.roomName),
          eq(bookings.status, 'booked'),
          or(eq(bookings.studentId, e.identity), eq(bookings.tutorId, e.identity)),
          lte(bookings.startsAt, new Date(e.at.getTime() + L.roomOpensBeforeMin * MIN)),
        ),
      )
      .returning({ id: bookings.id });
    if (came) await this.onEvent({ type: 'booking.joined', bookingId: came, actorId: e.identity });
    return rows.length > 0;
  }

  /**
   * Job (every few minutes): lessons whose room has closed get their outcome from who entered the room:
   * both → completed; only the student → no_show_tutor (a strike, lawyer task Б2); only the tutor → no_show_student;
   * nobody → missed. Returns how many lessons were closed.
   */
  async closeFinished(limit = 200): Promise<number> {
    const now = this.clock.now();
    const closedBefore = new Date(now.getTime() - L.roomClosesAfterMin * MIN);
    const due = await this.db
      .select()
      .from(bookings)
      .where(and(inArray(bookings.status, [...ACTIVE]), lte(bookings.endsAt, closedBefore)))
      .limit(limit);
    let n = 0;
    for (const b of due) {
      const status = b.studentJoinedAt && b.tutorJoinedAt ? 'completed' : b.studentJoinedAt ? 'no_show_tutor' : b.tutorJoinedAt ? 'no_show_student' : 'missed';
      const done = await this.db
        .update(bookings)
        .set({ status, updatedAt: now })
        .where(and(eq(bookings.id, b.id), inArray(bookings.status, [...ACTIVE])))
        .returning({ id: bookings.id });
      if (!done.length) continue;
      n += 1;
      if (b.roomName.startsWith('lesson_test_')) continue;
      if (status === 'no_show_tutor') await this.strikeCheck(b.tutorId);
      if (status === 'completed') await this.onEvent({ type: 'booking.completed', bookingId: b.id, actorId: null });
    }
    return n;
  }

  /** The rules for a new start time (grid, notice, how far ahead, the tutor's week and time off). Throws 422 with the reason. */
  private async checkStart(tutorId: string, startsAt: Date, now: Date) {
    let reason: string | null =
      startsAt.getTime() % (L.startStepMin * MIN) !== 0
        ? 'grid'
        : startsAt.getTime() < now.getTime() + L.minLeadMin * MIN
          ? 'too_soon'
          : startsAt.getTime() > now.getTime() + L.maxAheadDays * 1440 * MIN
            ? 'too_far'
            : null;
    if (!reason) {
      const { rules, timeOff } = await this.tutors.scheduleOf(tutorId);
      if (!fitsSchedule(startsAt, L.durationMin, rules, timeOff, L.tzOffsetMin)) reason = 'not_available';
    }
    if (reason) {
      throw new ApiError(422, 'booking_time_invalid', 'This start time cannot be booked', {
        reason,
        stepMin: L.startStepMin,
        minLeadMin: L.minLeadMin,
        maxAheadDays: L.maxAheadDays,
      });
    }
  }

  private async strikeCheck(tutorId: string) {
    const n = await this.strikes.check(tutorId);
    if (n !== null) await this.onEvent({ type: 'tutor.strikes_alert', tutorId, strikes: n });
  }

  /** Throws 404 unless this person is the lesson's student or tutor. */
  async assertInLesson(userId: string, id: string): Promise<void> {
    await this.own(userId, id);
  }

  // ------------------------------------------------------------ helpers

  private paymentView(
    b: BookingRow,
    myRole: Role,
    t: { lessonPriceKzt: number | null; kaspiPhone: string | null; kaspiPayUrl: string | null } | undefined,
  ): BookingView['payment'] {
    const show = myRole === 'student' && !CANCELLED.includes(b.status);
    return {
      priceKzt: t?.lessonPriceKzt ?? null,
      methods: t ? paymentMethodsOf(t) : [],
      kaspiPhone: show ? (t?.kaspiPhone ?? null) : null,
      kaspiPayUrl: show ? (t?.kaspiPayUrl ?? null) : null,
      studentPaidAt: b.studentPaidAt?.toISOString() ?? null,
      tutorReceivedAt: b.tutorReceivedAt?.toISOString() ?? null,
    };
  }

  private roleIn(b: BookingRow, userId: string): Role | null {
    return b.studentId === userId ? 'student' : b.tutorId === userId ? 'tutor' : null;
  }

  /** The booking if this user is in it; otherwise 404 (never reveal other people's lessons). */
  private async own(userId: string, id: string): Promise<BookingRow> {
    if (!z.uuid().safeParse(id).success) throw new ApiError(404, 'not_found', 'Lesson not found');
    const [b] = await this.db.select().from(bookings).where(eq(bookings.id, id));
    if (!b || !this.roleIn(b, userId)) throw new ApiError(404, 'not_found', 'Lesson not found');
    return b;
  }

  private async hasRole(userId: string, role: string) {
    const rows = await this.db.select().from(userRoles).where(and(eq(userRoles.userId, userId), eq(userRoles.role, role)));
    return rows.length > 0;
  }

  private async views(userId: string, rows: BookingRow[]): Promise<BookingView[]> {
    if (!rows.length) return [];
    const ids = rows.map((b) => b.id);
    const otherIds = [...new Set(rows.map((b) => (b.studentId === userId ? b.tutorId : b.studentId)))];
    const planIds = [...new Set(rows.map((b) => b.planId).filter((p): p is string => !!p))];
    const tutorIds = [...new Set(rows.map((b) => b.tutorId))];
    const [people, consents, plans, tutorRows, kaspiOk, ratings, quizzes] = await Promise.all([
      this.db.select({ id: users.id, displayName: users.displayName }).from(users).where(inArray(users.id, otherIds)),
      this.db.select().from(recordingConsents).where(inArray(recordingConsents.bookingId, ids)),
      planIds.length
        ? this.db
            .select({ id: lessonPlans.id, title: lessonPlans.title, courseLessonId: lessonPlans.courseLessonId })
            .from(lessonPlans)
            .where(inArray(lessonPlans.id, planIds))
        : Promise.resolve([]),
      this.db
        .select({
          userId: tutorProfiles.userId,
          lessonPriceKzt: tutorProfiles.lessonPriceKzt,
          kaspiPhone: tutorProfiles.kaspiPhone,
          kaspiPayUrl: tutorProfiles.kaspiPayUrl,
        })
        .from(tutorProfiles)
        .where(inArray(tutorProfiles.userId, tutorIds)),
      this.tutors.kaspiVisible(tutorIds),
      this.db.select().from(lessonRatings).where(inArray(lessonRatings.bookingId, ids)),
      this.db.select().from(lessonQuizResults).where(inArray(lessonQuizResults.bookingId, ids)),
    ]);
    for (const t of tutorRows) if (!kaspiOk.has(t.userId)) t.kaspiPhone = null;
    const nameOf = new Map(people.map((p) => [p.id, firstName(p.displayName)]));
    return rows.map((b) => {
      const myRole = this.roleIn(b, userId)!;
      const otherId = myRole === 'student' ? b.tutorId : b.studentId;
      const consentOf = (uid: string) => consents.find((c) => c.bookingId === b.id && c.userId === uid)?.granted ?? null;
      const mine = consentOf(userId);
      const theirs = consentOf(otherId);
      const { opensAt, closesAt } = roomWindow(b);
      return {
        id: b.id,
        kind: b.kind,
        status: b.status,
        source: b.source,
        startsAt: b.startsAt.toISOString(),
        endsAt: b.endsAt.toISOString(),
        myRole,
        counterpart: { id: otherId, displayName: nameOf.get(otherId) ?? '' },
        room: { opensAt: opensAt.toISOString(), closesAt: closesAt.toISOString() },
        recording: { mine, theirs, allowed: mine === true && theirs === true },
        plan: plans.find((p) => p.id === b.planId) ?? null,
        endedAt: b.endedAt?.toISOString() ?? null,
        rescheduledFromId: b.rescheduledFromId,
        rating: ratingView(ratings.find((r) => r.bookingId === b.id)),
        canRate: myRole === 'student' && this.canRate(b),
        quiz: quizView(quizzes.find((q) => q.bookingId === b.id)),
        cancelledAt: b.cancelledAt?.toISOString() ?? null,
        lateCancel: b.lateCancel,
        payment: this.paymentView(b, myRole, tutorRows.find((t) => t.userId === b.tutorId)),
        createdAt: b.createdAt.toISOString(),
      };
    });
  }
}
