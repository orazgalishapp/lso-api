import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { and, desc, eq, gt, inArray, isNotNull, isNull, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Clock } from '../../common/clock.js';
import { CLOCK, CONFIG, DB, EMAIL_SENDER } from '../../common/tokens.js';
import { type AppConfig, RULES } from '../../config/config.js';
import type { Db } from '../../infra/db/db.js';
import { bookings, lessonNotes, notifications, notificationSettings, studentPlanLessons, studentPlanOrders, studentPlanPayments, studentProfiles, tutorProfiles, userRoles, users } from '../../infra/db/schema.js';
import type { EmailSender, Lang } from '../../infra/messaging/senders.js';
import { type BookingEvent, BookingsService } from '../bookings/bookings.service.js';
import { LessonOffersService, type OfferEvent } from '../bookings/lesson-offers.service.js';
import { type ComplaintEvent, ComplaintsService } from '../complaints/complaints.service.js';
import { EntitlementsService } from '../learning/entitlements.service.js';
import { TelegramService } from '../telegram/telegram.service.js';
import { afterLesson, dayOf, type LessonStage, lessonMessage, packTime, roomButton, type Screen, timeBox, when } from '../telegram/telegram-cards.js';
import { BOT, esc, offerButtons } from '../telegram/telegram.texts.js';
import { notice, telegramText } from './texts.js';
import { localDay, localWhen } from './when.js';
import { ApiError } from '../../common/errors.js';

const N = RULES.notifications;
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** Reminders about sets of lessons come between 9:00 and 21:00 in Almaty (UTC+5), never at night. */
function daytime(at: Date): Date {
  const local = new Date(at.getTime() + 5 * HOUR);
  const h = local.getUTCHours();
  if (h >= 9 && h < 21) return at;
  const morning = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + (h >= 21 ? 1 : 0), 9);
  return new Date(morning - 5 * HOUR);
}

export const settingsSchema = z.strictObject({
  lessonReminders: z.boolean().optional(),
  lessonUpdates: z.boolean().optional(),
  subscriptionReminders: z.boolean().optional(),
});

/** Which setting switches a kind off. Admin and complaint messages cannot be switched off. */
const SETTING_OF: Record<string, keyof Settings | null> = {
  booking_created: 'lessonUpdates',
  booking_confirmed: 'lessonUpdates',
  booking_cancelled: 'lessonUpdates',
  booking_rescheduled: 'lessonUpdates',
  booking_paid_marked: 'lessonUpdates',
  lesson_homework: 'lessonUpdates',
  set_assigned: 'lessonUpdates',
  lesson_offer: 'lessonUpdates',
  lesson_offer_declined: 'lessonUpdates',
  lesson_late: 'lessonUpdates',
  lesson_waiting: 'lessonReminders',
  lesson_next: 'lessonUpdates',
  booking_cancelled_admin: null,
  lesson_reminder_24h: 'lessonReminders',
  lesson_reminder_1h: 'lessonReminders',
  lesson_room_open: 'lessonReminders',
  /** Sent because the admin started a test call: always. */
  lesson_test: null,
  subscription_7d: 'subscriptionReminders',
  subscription_1d: 'subscriptionReminders',
  subscription_ended: 'subscriptionReminders',
  plan_started: null,
  plan_gift: 'subscriptionReminders',
  plan_trial_1d: 'subscriptionReminders',
  plan_3d: 'subscriptionReminders',
  plan_1d: 'subscriptionReminders',
  plan_ended: 'subscriptionReminders',
  complaint_received: null,
  complaint_status: null,
  admin_complaint: null,
  admin_tutor_strikes: null,
  admin_subscription_urgent: null,
  plan_last_lesson: 'subscriptionReminders',
  plan_comeback: 'subscriptionReminders',
  plan_not_found: null,
  admin_plan_payment: null,
  admin_security_alert: null,
};
interface Settings {
  lessonReminders: boolean;
  lessonUpdates: boolean;
  subscriptionReminders: boolean;
}
const DEFAULTS: Settings = { lessonReminders: true, lessonUpdates: true, subscriptionReminders: true };

const firstName = (s: string) => s.trim().split(/\s+/)[0] ?? '';
/** Test calls from the admin panel (`lesson_test_` rooms): no reminders or «room open» emails. */
const isTest = (b: { roomName: string }) => b.roomName.startsWith('lesson_test_');
/** Emails that carry each person's own link straight into the call. */
const ROOM_LINK_KINDS = new Set(['booking_created', 'booking_confirmed', 'booking_rescheduled', 'lesson_reminder_24h', 'lesson_reminder_1h', 'lesson_room_open', 'lesson_test']);

/** These lesson messages are one and the same message in Telegram, at different stages. */
const STAGE_OF: Record<string, LessonStage> = {
  booking_created: 'new', booking_confirmed: 'booked', booking_rescheduled: 'moved', lesson_reminder_24h: 'reminder', lesson_reminder_1h: 'soon',
  lesson_room_open: 'open', lesson_waiting: 'waiting', lesson_late: 'late',
};
/** Helpful in a chat, too much as an email: people without Telegram do not get these. */
const TELEGRAM_ONLY = new Set(['lesson_waiting', 'lesson_next']);

/**
 * Notifications by email, or by Telegram for people who linked it. Events from other modules and the scheduler put rows in the `notifications` queue
 * (one per dedupe key, so nothing is sent twice); `sendDue` sends them with retries. Runs inside the jobs runner.
 */
@Injectable()
export class NotificationsService implements OnModuleInit {
  private readonly log = new Logger('Notifications');

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(EMAIL_SENDER) private readonly email: EmailSender,
    @Inject(BookingsService) private readonly bookingsSvc: BookingsService,
    @Inject(ComplaintsService) private readonly complaintsSvc: ComplaintsService,
    @Inject(TelegramService) private readonly telegram: TelegramService,
    @Inject(LessonOffersService) private readonly offers: LessonOffersService,
    @Inject(EntitlementsService) private readonly entitlements: EntitlementsService,
  ) {}

  onModuleInit() {
    this.bookingsSvc.onEvent = (e) => this.safe(() => this.onBooking(e));
    this.complaintsSvc.onEvent = (e) => this.safe(() => this.onComplaint(e));
    this.offers.onEvent = (e) => this.safe(() => this.onOffer(e));
  }

  /** A failure to queue a message must never break the action that caused it. */
  private async safe(fn: () => Promise<void>) {
    try {
      await fn();
    } catch (err) {
      this.log.error(`queueing failed: ${(err as Error).message}`);
    }
  }

  // ------------------------------------------------------------ settings

  async getSettings(userId: string): Promise<Settings> {
    const [r] = await this.db.select().from(notificationSettings).where(eq(notificationSettings.userId, userId));
    return r ? { lessonReminders: r.lessonReminders, lessonUpdates: r.lessonUpdates, subscriptionReminders: r.subscriptionReminders } : { ...DEFAULTS };
  }

  async setSettings(userId: string, input: z.output<typeof settingsSchema>): Promise<Settings> {
    const now = this.clock.now();
    const next = { ...(await this.getSettings(userId)), ...Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)) };
    await this.db
      .insert(notificationSettings)
      .values({ userId, ...next, createdAt: now, updatedAt: now })
      .onConflictDoUpdate({ target: notificationSettings.userId, set: { ...next, updatedAt: now } });
    return next;
  }

  // ------------------------------------------------------------ queueing

  async enqueue(userId: string, kind: string, dedupeKey: string, payload: Record<string, unknown>, sendAfter = this.clock.now()) {
    const now = this.clock.now();
    await this.db
      .insert(notifications)
      .values({ userId, kind, dedupeKey, payload, sendAfter, createdAt: now, updatedAt: now })
      .onConflictDoNothing();
  }

  /** Queues a message that cannot wait for the next run of the jobs, and sends it. If that fails, the jobs try again. */
  private async enqueueNow(userId: string, kind: string, dedupeKey: string, payload: Record<string, unknown>) {
    await this.enqueue(userId, kind, dedupeKey, payload);
    const [row] = await this.db
      .update(notifications)
      .set({ status: 'sending', updatedAt: this.clock.now() })
      .where(and(eq(notifications.dedupeKey, dedupeKey), eq(notifications.status, 'queued')))
      .returning();
    if (row) await this.sendOne(row);
  }

  /**
   * «Срочно»: a tutor whose subscription is not paid asks the admin to send the payment details now. Every admin gets
   * an email (once an hour per tutor at most). Returns false when the tutor is already paid up.
   */
  async subscriptionUrgent(tutorId: string): Promise<{ sent: boolean }> {
    const [p] = await this.db.select({ until: tutorProfiles.subscriptionPaidUntil }).from(tutorProfiles).where(eq(tutorProfiles.userId, tutorId));
    if (!p) throw new ApiError(403, 'forbidden', 'Only tutors have a subscription');
    const now = this.clock.now();
    if (p.until && p.until > now) return { sent: false };
    const hour = now.toISOString().slice(0, 13);
    for (const a of await this.admins()) await this.enqueue(a, 'admin_subscription_urgent', `sub_urgent:${tutorId}:${hour}:${a}`, { tutorId });
    return { sent: true };
  }

  /** The last lesson of a set has begun: told an hour later, not in the middle of the lesson. */
  async planLastLesson(userId: string, lessonRowId: string): Promise<void> {
    await this.enqueue(userId, 'plan_last_lesson', `plan_last_lesson:${lessonRowId}`, {}, daytime(new Date(this.clock.now().getTime() + HOUR)));
  }

  /** «Я оплатил»: the admins get the code to look for in Kaspi. */
  async planPaymentClaimed(c: { orderId: string; studentId: string; at: Date }): Promise<void> {
    for (const a of await this.admins()) await this.enqueue(a, 'admin_plan_payment', `plan_paid:${c.orderId}:${c.at.toISOString()}:${a}`, { studentId: c.studentId, orderId: c.orderId });
  }

  /** Breach detection: email every admin about a security event. `dedupeKey` keeps a repeating signal (same burst, same hour) to one email. */
  async securityAlert(dedupeKey: string, v: { summary: string; detail: string }): Promise<void> {
    for (const a of await this.admins()) await this.enqueue(a, 'admin_security_alert', `sec:${dedupeKey}:${a}`, { summary: v.summary, detail: v.detail });
  }

  private async admins(): Promise<string[]> {
    const rows = await this.db
      .select({ id: users.id })
      .from(userRoles)
      .innerJoin(users, eq(users.id, userRoles.userId))
      .where(and(eq(userRoles.role, 'admin'), eq(users.status, 'active')));
    return rows.map((r) => r.id);
  }

  private async onBooking(e: BookingEvent) {
    if (e.type === 'tutor.strikes_alert') {
      const day = this.clock.now().toISOString().slice(0, 10);
      for (const a of await this.admins()) await this.enqueue(a, 'admin_tutor_strikes', `strikes:${e.tutorId}:${day}:${a}`, { tutorId: e.tutorId, strikes: e.strikes });
      return;
    }
    const [b] = await this.db.select().from(bookings).where(eq(bookings.id, e.bookingId));
    if (!b) return;
    const other = e.actorId === b.studentId ? b.tutorId : b.studentId;
    // The old message has a button into a lesson that is off: whoever gets no new message about it loses it here.
    if (e.type === 'booking.cancelled') for (const u of b.status === 'cancelled_by_admin' ? [b.studentId, b.tutorId] : [e.actorId]) if (u) await this.telegram.dropLesson(u, b.id);
    if (e.type === 'booking.rescheduled') for (const u of [b.studentId, b.tutorId]) await this.telegram.dropLesson(u, e.fromId);
    if (e.type === 'booking.late') await this.enqueueNow(other, 'lesson_late', `late:${b.id}:${e.actorId}:${e.minutes}`, { bookingId: b.id, minutes: e.minutes });
    if (e.type === 'booking.joined' && !isTest(b)) await this.enqueueNow(other, 'lesson_waiting', `waiting:${b.id}:${other}`, { bookingId: b.id });
    if (e.type === 'booking.created') {
      await this.enqueue(b.tutorId, 'booking_created', `booking_created:${b.id}`, { bookingId: b.id });
      // The student gets a confirmation with the link into the call.
      await this.enqueue(b.studentId, 'booking_confirmed', `booking_confirmed:${b.id}`, { bookingId: b.id });
    }
    if (e.type === 'booking.test_created') {
      for (const u of [b.studentId, b.tutorId]) await this.enqueue(u, 'lesson_test', `lesson_test:${b.id}:${u}`, { bookingId: b.id });
    }
    if (e.type === 'booking.cancelled' && b.status === 'cancelled_by_admin') {
      // Cancelled by UiLearn: both people hear, with the reason.
      for (const u of [b.studentId, b.tutorId]) await this.enqueue(u, 'booking_cancelled_admin', `booking_cancelled_admin:${b.id}:${u}`, { bookingId: b.id });
    } else if (e.type === 'booking.cancelled') await this.enqueue(other, 'booking_cancelled', `booking_cancelled:${b.id}`, { bookingId: b.id });
    if (e.type === 'booking.rescheduled') await this.enqueue(b.tutorId, 'booking_rescheduled', `booking_rescheduled:${b.id}`, { bookingId: b.id, fromId: e.fromId });
    // After a lesson: the student's homework (the lesson's words and a short quiz), a little later.
    if (e.type === 'booking.completed') {
      const later = new Date(this.clock.now().getTime() + 15 * 60_000);
      await this.enqueue(b.studentId, 'lesson_homework', `lesson_homework:${b.id}`, { bookingId: b.id }, later);
      if (!isTest(b)) await this.enqueue(b.tutorId, 'lesson_next', `lesson_next:${b.id}`, { bookingId: b.id });
    }
    if (e.type === 'booking.paid_marked') await this.enqueue(b.tutorId, 'booking_paid_marked', `booking_paid_marked:${b.id}`, { bookingId: b.id });
  }

  private async onOffer(e: OfferEvent) {
    // Accepted: the ordinary «new lesson» messages go out, so there is no separate one.
    if (e.type === 'offer.created') await this.enqueueNow(e.studentId, 'lesson_offer', `lesson_offer:${e.offerId}`, { offerId: e.offerId });
    else await this.enqueueNow(e.tutorId, 'lesson_offer_declined', `lesson_offer_declined:${e.offerId}`, { offerId: e.offerId });
  }

  private async onComplaint(e: ComplaintEvent) {
    const c = await this.complaintsSvc.get(e.complaintId);
    if (!c) return;
    if (e.type === 'complaint.created') {
      await this.enqueue(c.againstId, 'complaint_received', `complaint_received:${c.id}`, { bookingId: c.bookingId, complaintId: c.id });
      for (const a of await this.admins()) await this.enqueue(a, 'admin_complaint', `admin_complaint:${c.id}:${a}`, { bookingId: c.bookingId, complaintId: c.id });
    }
    if (e.type === 'complaint.status' && (c.status === 'resolved' || c.status === 'rejected')) {
      for (const u of [c.authorId, c.againstId]) {
        await this.enqueue(u, 'complaint_status', `complaint_status:${c.id}:${c.status}:${u}`, { bookingId: c.bookingId, complaintId: c.id });
      }
    }
  }

  /** Lesson reminders (24 h and 1 h before), tutor subscription reminders (7 days, 1 day, the end), student plan reminders. */
  async scheduleDue(): Promise<number> {
    const now = this.clock.now();
    let n = 0;
    const maxH = Math.max(...N.reminderHours);
    const soon = await this.db
      .select()
      .from(bookings)
      .where(and(eq(bookings.status, 'booked'), gt(bookings.startsAt, now), lte(bookings.startsAt, new Date(now.getTime() + maxH * HOUR))));
    const openMs = RULES.lessons.roomOpensBeforeMin * MIN;
    for (const b of soon) {
      if (isTest(b)) continue;
      const left = b.startsAt.getTime() - now.getTime();
      // The room has opened: «join now» with the link. Not for a lesson booked after the room opened
      // (its confirmation already came with the link).
      if (left <= openMs && b.createdAt.getTime() < b.startsAt.getTime() - openMs) {
        for (const u of [b.studentId, b.tutorId]) {
          await this.enqueue(u, 'lesson_room_open', `open:${b.id}:${u}`, { bookingId: b.id });
          n += 1;
        }
      }
      // The nearest reminder that is due; one booked late gets only the reminders still ahead of it.
      const h = [...N.reminderHours].sort((a, c) => a - c).find((x) => left <= x * HOUR && b.createdAt.getTime() <= b.startsAt.getTime() - x * HOUR);
      if (h === undefined) continue;
      for (const u of [b.studentId, b.tutorId]) {
        await this.enqueue(u, `lesson_reminder_${h}h`, `rem${h}:${b.id}:${u}`, { bookingId: b.id });
        n += 1;
      }
    }
    const maxD = Math.max(...N.subscriptionDays);
    const tutors = await this.db
      .select({ id: tutorProfiles.userId, until: tutorProfiles.subscriptionPaidUntil })
      .from(tutorProfiles)
      .innerJoin(users, eq(users.id, tutorProfiles.userId))
      .where(
        and(
          eq(users.status, 'active'),
          inArray(tutorProfiles.status, ['approved', 'applicant']),
          gt(tutorProfiles.subscriptionPaidUntil, new Date(now.getTime() - 2 * DAY)),
          lte(tutorProfiles.subscriptionPaidUntil, new Date(now.getTime() + maxD * DAY)),
        ),
      );
    for (const t of tutors) {
      const left = t.until!.getTime() - now.getTime();
      const d = [...N.subscriptionDays].sort((a, c) => a - c).find((x) => left > 0 && left <= x * DAY);
      const kind = left <= 0 ? 'subscription_ended' : d !== undefined ? `subscription_${d}d` : null;
      if (!kind) continue;
      await this.enqueue(t.id, kind, `${kind}:${t.id}:${t.until!.toISOString()}`, { until: t.until!.toISOString() });
      n += 1;
    }
    return n + (await this.schedulePlans(now));
  }

  /** Free lessons from an admin's campaign: told in the daytime, even when an automatic one gives them at midnight. */
  planGift(userId: string, r: { id: string; paidUntil: Date; lessonsLeft: number }) {
    return this.enqueue(userId, 'plan_gift', `plan_gift:${r.id}`, { until: r.paidUntil.toISOString(), lessons: r.lessonsLeft }, daytime(this.clock.now()));
  }

  /** Student plan: 3 days and 1 day before a set with lessons left ends, when it has ended, and the last day of the trial. */
  private async schedulePlans(now: Date): Promise<number> {
    let n = 0;
    const paid = await this.db
      .select({ id: studentProfiles.userId, until: studentProfiles.planPaidUntil, lessons: studentProfiles.planLessonsLeft })
      .from(studentProfiles)
      .innerJoin(users, eq(users.id, studentProfiles.userId))
      .where(
        and(
          eq(users.status, 'active'),
          gt(studentProfiles.planLessonsLeft, 0), // a used-up set had its own message
          gt(studentProfiles.planPaidUntil, new Date(now.getTime() - 2 * DAY)),
          lte(studentProfiles.planPaidUntil, new Date(now.getTime() + Math.max(...N.planDays) * DAY)),
        ),
      );
    for (const s of paid) {
      const left = s.until!.getTime() - now.getTime();
      const d = [...N.planDays].sort((a, c) => a - c).find((x) => left <= x * DAY);
      const kind = left <= 0 ? 'plan_ended' : `plan_${d}d`;
      await this.enqueue(s.id, kind, `${kind}:${s.id}:${s.until!.toISOString()}`, { until: s.until!.toISOString(), lessons: s.lessons }, daytime(now));
      n += 1;
    }
    if (this.config.STUDENT_PLAN !== 'on' || !this.config.KASPI_PAY_URL) return n;
    // One reminder, a few days after the lessons of a set were used up. Nothing after it.
    const lastAt = sql<string>`max(${studentPlanLessons.startedAt})`;
    const usedUp = await this.db
      .select({ id: studentProfiles.userId, last: sql<string>`to_char(${lastAt} at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS')` })
      .from(studentProfiles)
      .innerJoin(users, eq(users.id, studentProfiles.userId))
      .innerJoin(studentPlanLessons, eq(studentPlanLessons.studentId, studentProfiles.userId))
      .where(and(eq(users.status, 'active'), eq(studentProfiles.planLessonsLeft, 0), isNotNull(studentProfiles.planPaidUntil)))
      .groupBy(studentProfiles.userId)
      .having(and(lte(lastAt, new Date(now.getTime() - N.planComebackDays * DAY)), gt(lastAt, new Date(now.getTime() - (N.planComebackDays + 2) * DAY))));
    for (const s of usedUp) {
      await this.enqueue(s.id, 'plan_comeback', `plan_comeback:${s.id}:${s.last}`, {}, daytime(now));
      n += 1;
    }
    const trialDays = await this.entitlements.trialRule();
    const recent = await this.db
      .select({ id: users.id, createdAt: users.createdAt })
      .from(users)
      .innerJoin(userRoles, and(eq(userRoles.userId, users.id), eq(userRoles.role, 'student')))
      .leftJoin(studentProfiles, eq(studentProfiles.userId, users.id))
      .where(and(eq(users.status, 'active'), isNull(studentProfiles.planPaidUntil), gt(users.createdAt, new Date(now.getTime() - 61 * DAY))));
    for (const s of recent) {
      const until = s.createdAt.getTime() + trialDays(s.createdAt) * DAY;
      if (until === s.createdAt.getTime() || until <= now.getTime() || until - now.getTime() > DAY) continue;
      await this.enqueue(s.id, 'plan_trial_1d', `plan_trial_1d:${s.id}`, { until: new Date(until).toISOString() }, daytime(now));
      n += 1;
    }
    return n;
  }

  /** A reminder that waited for the morning is dropped when the student has bought a set, or is waiting for us to check a payment. */
  private async planChanged(kind: string, userId: string, until?: string): Promise<boolean> {
    if (kind === 'plan_started' || kind === 'plan_gift' || kind === 'plan_not_found') return false;
    const [sp] = await this.db.select({ until: studentProfiles.planPaidUntil, lessons: studentProfiles.planLessonsLeft }).from(studentProfiles).where(eq(studentProfiles.userId, userId));
    if (kind === 'plan_trial_1d' ? sp?.until : kind === 'plan_last_lesson' || kind === 'plan_comeback' ? sp && sp.lessons > 0 : sp?.until?.toISOString() !== until) return true;
    const [claimed] = await this.db
      .select({ id: studentPlanOrders.id })
      .from(studentPlanOrders)
      .where(and(eq(studentPlanOrders.studentId, userId), eq(studentPlanOrders.status, 'claimed')));
    if (claimed) return true;
    if (kind !== 'plan_comeback') return false;
    // Money given back since: they have left, no calling back.
    const [last] = await this.db.select({ method: studentPlanPayments.method }).from(studentPlanPayments).where(eq(studentPlanPayments.studentId, userId)).orderBy(desc(studentPlanPayments.createdAt)).limit(1);
    return last?.method === 'refund';
  }

  // ------------------------------------------------------------ sending

  /** Sends due messages. Safe to run in parallel (rows are claimed with SKIP LOCKED). */
  async sendDue(): Promise<{ sent: number; skipped: number; failed: number }> {
    const now = this.clock.now();
    // Rows stuck in "sending" (a crashed run) go back to the queue.
    await this.db
      .update(notifications)
      .set({ status: 'queued', updatedAt: now })
      .where(and(eq(notifications.status, 'sending'), lte(notifications.updatedAt, new Date(now.getTime() - 15 * MIN))));
    const claimed = await this.db
      .update(notifications)
      .set({ status: 'sending', updatedAt: now })
      .where(
        inArray(
          notifications.id,
          sql`(select ${notifications.id} from ${notifications} where ${notifications.status} = 'queued' and ${notifications.sendAfter} <= ${now} order by ${notifications.sendAfter} limit ${N.batch} for update skip locked)`,
        ),
      )
      .returning();
    const out = { sent: 0, skipped: 0, failed: 0 };
    claimed.sort((a, b) => a.sendAfter.getTime() - b.sendAfter.getTime());
    for (const row of claimed) {
      const r = await this.sendOne(row);
      out[r] += 1;
    }
    return out;
  }

  private async sendOne(row: typeof notifications.$inferSelect): Promise<'sent' | 'skipped' | 'failed'> {
    const now = this.clock.now();
    const finish = (status: 'sent' | 'skipped' | 'failed' | 'queued', extra: Partial<typeof notifications.$inferInsert> = {}) =>
      this.db.update(notifications).set({ status, updatedAt: now, ...extra }).where(eq(notifications.id, row.id));
    try {
      const msg = await this.render(row);
      if (!msg) {
        await finish('skipped');
        return 'skipped';
      }
      // Telegram first if the person linked it; the email goes when Telegram is off, blocked or down.
      const tg = msg.telegram;
      const channel = tg && (await this.telegram.notify(row.userId, tg)) ? 'telegram' : 'email';
      if (channel === 'email' && msg.telegramOnly) {
        await finish('skipped');
        return 'skipped';
      }
      if (channel === 'email') await this.email.send({ to: msg.to, subject: msg.subject, text: msg.text });
      await finish('sent', { channel, sentAt: now, attempts: row.attempts + 1, lastError: null });
      return 'sent';
    } catch (err) {
      const attempts = row.attempts + 1;
      const error = (err as Error).message.slice(0, 300);
      if (attempts >= N.maxAttempts) {
        await finish('failed', { attempts, lastError: error });
        return 'failed';
      }
      await finish('queued', { attempts, lastError: error, sendAfter: new Date(now.getTime() + N.retryBaseMin * 2 ** (attempts - 1) * MIN) });
      return 'failed';
    }
  }

  /** The email for one row, or null when it should not be sent (no email, account gone, switched off, lesson changed). */
  private async render(row: typeof notifications.$inferSelect) {
    const [u] = await this.db.select().from(users).where(eq(users.id, row.userId));
    if (!u || u.status !== 'active' || !u.email) return null;
    const setting = SETTING_OF[row.kind];
    if (setting && !(await this.getSettings(u.id))[setting]) return null;
    const lang = u.uiLang as Lang;
    const now = this.clock.now();
    const site = this.config.SITE_URL.replace(/\/$/, '');
    const p = row.payload as { bookingId?: string; fromId?: string; until?: string; tutorId?: string; studentId?: string; strikes?: number; setId?: string; offerId?: string; minutes?: number; orderId?: string; lessons?: number; code?: string; amountKzt?: number; summary?: string; detail?: string };
    let vars: Parameters<(typeof notice)[string]>[1] = { link: `${site}/${lang}/app/lessons` };
    let card: Screen | null = null;
    let telegramOnly = TELEGRAM_ONLY.has(row.kind);
    if (p.bookingId) {
      const [b] = await this.db.select().from(bookings).where(eq(bookings.id, p.bookingId));
      if (!b) return null;
      // A reminder (or «join now») for a lesson that was cancelled or moved meanwhile is not sent.
      if ((row.kind.startsWith('lesson_reminder') || row.kind === 'lesson_room_open' || row.kind === 'lesson_test' || row.kind === 'booking_confirmed') && b.status !== 'booked') return null;
      const otherId = b.studentId === u.id ? b.tutorId : b.studentId;
      const [o] = await this.db.select({ displayName: users.displayName }).from(users).where(eq(users.id, otherId));
      vars = { ...vars, name: firstName(o?.displayName ?? ''), when: localWhen(b.startsAt), reason: b.cancelReason ?? '' };
      if (row.kind === 'lesson_waiting' || row.kind === 'lesson_late') {
        const [mine, theirs] = u.id === b.tutorId ? [b.tutorJoinedAt, b.studentJoinedAt] : [b.studentJoinedAt, b.tutorJoinedAt];
        if (!['booked', 'in_progress'].includes(b.status) || now >= b.endsAt) return null;
        // Both are in the room, or the late one has come: nothing to tell.
        if (row.kind === 'lesson_waiting' ? mine || !theirs : theirs) return null;
      }
      // Accepted in the bot a moment ago: that answer already is this message.
      if (row.kind === 'booking_confirmed' && (await this.telegram.hasLessonMessage(u.id, b.id))) return null;
      const name = firstName(o?.displayName ?? '');
      const stage = STAGE_OF[row.kind];
      if (stage) {
        const [from] = p.fromId ? await this.db.select({ startsAt: bookings.startsAt }).from(bookings).where(eq(bookings.id, p.fromId)) : [];
        card = lessonMessage({ site, lang, now, me: u.id, name, b, stage, minutes: p.minutes, movedFrom: from?.startsAt });
        vars = { ...vars, minutes: p.minutes };
      }
      if (row.kind === 'lesson_homework') {
        const practice = await this.bookingsSvc.hasPractice(b.id);
        const view = await this.bookingsSvc.get(u.id, b.id);
        card = afterLesson({ site, lang, b, name, stars: view.rating?.stars ?? null, canRate: view.canRate, practice });
        // Nothing to practise (no words or mistakes marked, no plan): no email, only the stars in Telegram.
        if (!practice) telegramOnly = true;
      }
      if (row.kind === 'lesson_next') {
        card = await this.nextLesson(lang, b, name);
        if (!card) return null;
      }
      if (row.kind === 'booking_cancelled') {
        const asTutor = u.id === b.tutorId;
        card = {
          text: [BOT[lang].cancelled, timeBox(lang, b.startsAt, b.endsAt, asTutor ? BOT[lang].withStudent(esc(name)) : BOT[lang].withTutor(esc(name))), BOT[lang].cancelledBy(esc(name))].join('\n'),
          buttons: [asTutor ? [{ text: BOT[lang].offerAnother, data: `od:${b.studentId}`, style: 'primary' }] : [{ text: BOT[lang].book, url: `${site}/${lang}/app/tutors/book?id=${b.tutorId}`, style: 'primary' }]],
          lessonId: b.id,
        };
      }
      if (row.kind === 'lesson_test') card = { text: '', buttons: [[roomButton(site, lang, u.id, b, BOT[lang].join, 'success')]] };
      // Straight into the call: the tutor's room, or the student's camera check before it.
      if (ROOM_LINK_KINDS.has(row.kind)) vars = { ...vars, link: `${site}/${lang}/${u.id === b.tutorId ? `tutor/room/${b.id}` : `app/room/${b.id}/check`}` };
    }
    if (row.kind === 'lesson_homework' && p.bookingId) {
      vars = { ...vars, link: `${site}/${lang}/app/lessons/practice?id=${p.bookingId}` };
    }
    if (p.fromId) {
      const [from] = await this.db.select({ startsAt: bookings.startsAt }).from(bookings).where(eq(bookings.id, p.fromId));
      if (from) vars = { ...vars, fromWhen: localWhen(from.startsAt) };
    }
    if (p.until) vars = { ...vars, until: localDay(new Date(p.until)), link: `${site}/${lang}/app/lessons/schedule` };
    if (row.kind.startsWith('plan_') && (await this.planChanged(row.kind, row.userId, p.until))) return null;
    if (row.kind.startsWith('plan_')) vars = { ...vars, lessons: p.lessons, code: p.code, amountKzt: p.amountKzt, link: `${site}/${lang}/app/billing` };
    if (p.offerId) {
      const offer = await this.offers.byId(p.offerId);
      // Withdrawn, answered on the site or too old by now: nothing to say.
      if (!offer || (row.kind === 'lesson_offer' && !this.offers.isOpen(offer))) return null;
      const [o] = await this.db.select({ displayName: users.displayName }).from(users).where(eq(users.id, offer.studentId === u.id ? offer.tutorId : offer.studentId));
      vars = { ...vars, name: firstName(o?.displayName ?? ''), when: localWhen(offer.startsAt), until: localWhen(offer.expiresAt) };
      const t = BOT[lang];
      const name = esc(vars.name ?? '');
      const box = timeBox(lang, offer.startsAt, new Date(offer.startsAt.getTime() + RULES.lessons.durationMin * MIN));
      card =
        row.kind === 'lesson_offer'
          ? { text: `${t.offers(name)}\n${box}\n${t.answerBy}: ${when(lang, offer.expiresAt)}`, buttons: offerButtons(lang, offer.id) }
          : { text: `${t.offerRefused(name)}\n${box}`, buttons: [[{ text: t.offerAnother, data: `od:${offer.studentId}`, style: 'primary' }]] };
    }
    if (row.kind === 'admin_tutor_strikes' && p.tutorId) {
      const [o] = await this.db.select({ displayName: users.displayName }).from(users).where(eq(users.id, p.tutorId));
      vars = { ...vars, name: o?.displayName ?? '', strikes: p.strikes, link: `${site}/ru/admin` };
    }
    if (row.kind === 'set_assigned' && p.setId && p.tutorId) {
      const [o] = await this.db.select({ displayName: users.displayName }).from(users).where(eq(users.id, p.tutorId));
      vars = { ...vars, name: firstName(o?.displayName ?? ''), link: `${site}/${lang}/app/lessons/practice?set=${p.setId}` };
    }
    if (row.kind === 'admin_subscription_urgent' && p.tutorId) {
      const [o] = await this.db.select({ displayName: users.displayName, email: users.email }).from(users).where(eq(users.id, p.tutorId));
      vars = { ...vars, name: o?.displayName ?? '', email: o?.email ?? '', link: `${site}/ru/admin` };
    }
    if (row.kind === 'admin_plan_payment' && p.orderId) {
      const [o] = await this.db
        .select({ name: users.displayName, email: users.email, code: studentPlanOrders.code, amountKzt: studentPlanOrders.amountKzt, lessons: studentPlanOrders.lessons })
        .from(studentPlanOrders)
        .innerJoin(users, eq(users.id, studentPlanOrders.studentId))
        .where(eq(studentPlanOrders.id, p.orderId));
      if (!o) return null;
      vars = { ...vars, ...o, email: o.email ?? '', link: `${site}/ru/admin` };
    }
    if (row.kind === 'admin_complaint') vars = { ...vars, link: `${site}/ru/admin` };
    if (row.kind === 'admin_security_alert') vars = { ...vars, summary: p.summary ?? '', detail: p.detail ?? '', link: `${site}/ru/admin` };
    const make = notice[row.kind];
    if (!make && !card) return null;
    const { subject, text } = make ? make(lang, vars) : { subject: '', text: '' };
    const short = telegramText(row.kind, lang, vars);
    const plain: Screen | null = short ? { text: esc(short), buttons: [[{ text: BOT[lang].open, url: vars.link, style: 'primary' }]] } : null;
    const telegram = card ? { ...card, text: card.text || (plain?.text ?? '') } : plain;
    return { to: u.email, subject, text, telegram, telegramOnly };
  }

  /** For the tutor, right after a lesson: the same time next week, if both are free then and nothing is booked yet. */
  private async nextLesson(lang: Lang, b: typeof bookings.$inferSelect, name: string): Promise<Screen | null> {
    const t = BOT[lang];
    const week = new Date(b.startsAt.getTime() + 7 * DAY);
    let free: boolean;
    try {
      const [s] = await this.offers.students(b.tutorId, b.studentId);
      if (!s || s.next) return null;
      free = (await this.offers.slots(b.tutorId, b.studentId, dayOf(week), 1)).some((d) => d.getTime() === week.getTime());
    } catch (err) {
      if (err instanceof ApiError) return null; // students cannot book this tutor now
      throw err;
    }
    return {
      text: [t.finished, timeBox(lang, b.startsAt, b.endsAt, t.withStudent(esc(name))), t.nextAsk].join('\n'),
      buttons: [
        ...(free ? [[{ text: t.sameTime(when(lang, week)), data: `os:${b.studentId}:${packTime(week)}`, style: 'primary' as const }]] : []),
        [{ text: t.offerAnother, data: `od:${b.studentId}` }],
      ],
      lessonId: b.id,
    };
  }

  /** One pass for the jobs runner. */
  async tick() {
    const scheduled = await this.scheduleDue();
    return { scheduled, ...(await this.sendDue()) };
  }
}

