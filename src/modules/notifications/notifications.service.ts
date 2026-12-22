import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { and, eq, gt, inArray, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Clock } from '../../common/clock.js';
import { CLOCK, CONFIG, DB, EMAIL_SENDER } from '../../common/tokens.js';
import { type AppConfig, RULES } from '../../config/config.js';
import type { Db } from '../../infra/db/db.js';
import { bookings, lessonNotes, notifications, notificationSettings, tutorProfiles, userRoles, users } from '../../infra/db/schema.js';
import type { EmailSender, Lang } from '../../infra/messaging/senders.js';
import { type BookingEvent, BookingsService } from '../bookings/bookings.service.js';
import { LessonOffersService, type OfferEvent } from '../bookings/lesson-offers.service.js';
import { type ComplaintEvent, ComplaintsService } from '../complaints/complaints.service.js';
import type { TgKeyboard } from '../../infra/telegram/telegram-client.js';
import { TelegramService } from '../telegram/telegram.service.js';
import { BOT, offerButtons } from '../telegram/telegram.texts.js';
import { notice, telegramText } from './texts.js';
import { localDay, localWhen } from './when.js';
import { ApiError } from '../../common/errors.js';

const N = RULES.notifications;
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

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
  booking_cancelled_admin: null,
  lesson_reminder_24h: 'lessonReminders',
  lesson_reminder_1h: 'lessonReminders',
  lesson_room_open: 'lessonReminders',
  /** Sent because the admin started a test call: always. */
  lesson_test: null,
  subscription_7d: 'subscriptionReminders',
  subscription_1d: 'subscriptionReminders',
  subscription_ended: 'subscriptionReminders',
  complaint_received: null,
  complaint_status: null,
  admin_complaint: null,
  admin_tutor_strikes: null,
  admin_subscription_urgent: null,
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
    }
    if (e.type === 'booking.paid_marked') await this.enqueue(b.tutorId, 'booking_paid_marked', `booking_paid_marked:${b.id}`, { bookingId: b.id });
  }

  private async onOffer(e: OfferEvent) {
    // Accepted: the ordinary «new lesson» messages go out, so there is no separate one.
    if (e.type === 'offer.created') await this.enqueue(e.studentId, 'lesson_offer', `lesson_offer:${e.offerId}`, { offerId: e.offerId });
    else await this.enqueue(e.tutorId, 'lesson_offer_declined', `lesson_offer_declined:${e.offerId}`, { offerId: e.offerId });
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

  /** Lesson reminders (24 h and 1 h before) and tutor subscription reminders (7 days, 1 day, the end). */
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
    return n;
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
      const channel = tg && (await this.telegram.notify(row.userId, tg.text, tg)) ? 'telegram' : 'email';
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
    const site = this.config.SITE_URL.replace(/\/$/, '');
    const p = row.payload as { bookingId?: string; fromId?: string; until?: string; tutorId?: string; strikes?: number; setId?: string; offerId?: string };
    let vars: Parameters<(typeof notice)[string]>[1] = { link: `${site}/${lang}/app/lessons` };
    if (p.bookingId) {
      const [b] = await this.db.select().from(bookings).where(eq(bookings.id, p.bookingId));
      if (!b) return null;
      // A reminder (or «join now») for a lesson that was cancelled or moved meanwhile is not sent.
      if ((row.kind.startsWith('lesson_reminder') || row.kind === 'lesson_room_open' || row.kind === 'lesson_test' || row.kind === 'booking_confirmed') && b.status !== 'booked') return null;
      const otherId = b.studentId === u.id ? b.tutorId : b.studentId;
      const [o] = await this.db.select({ displayName: users.displayName }).from(users).where(eq(users.id, otherId));
      vars = { ...vars, name: firstName(o?.displayName ?? ''), when: localWhen(b.startsAt), reason: b.cancelReason ?? '' };
      // Straight into the call: the tutor's room, or the student's camera check before it.
      if (ROOM_LINK_KINDS.has(row.kind)) vars = { ...vars, link: `${site}/${lang}/${u.id === b.tutorId ? `tutor/room/${b.id}` : `app/room/${b.id}/check`}` };
    }
    if (row.kind === 'lesson_homework' && p.bookingId) {
      // Nothing to practise (no words or mistakes marked, no plan): no email.
      const [b] = await this.db.select({ planId: bookings.planId }).from(bookings).where(eq(bookings.id, p.bookingId));
      const [n] = await this.db
        .select({ n: sql<number>`count(*)` })
        .from(lessonNotes)
        .where(and(eq(lessonNotes.bookingId, p.bookingId), inArray(lessonNotes.kind, ['word', 'mistake'])));
      if (!b?.planId && !Number(n?.n ?? 0)) return null;
      vars = { ...vars, link: `${site}/${lang}/app/lessons/practice?id=${p.bookingId}` };
    }
    if (p.fromId) {
      const [from] = await this.db.select({ startsAt: bookings.startsAt }).from(bookings).where(eq(bookings.id, p.fromId));
      if (from) vars = { ...vars, fromWhen: localWhen(from.startsAt) };
    }
    if (p.until) vars = { ...vars, until: localDay(new Date(p.until)), link: `${site}/${lang}/app/lessons/schedule` };
    let buttons: TgKeyboard | undefined;
    if (p.offerId) {
      const offer = await this.offers.byId(p.offerId);
      // Withdrawn, answered on the site or too old by now: nothing to say.
      if (!offer || (row.kind === 'lesson_offer' && !this.offers.isOpen(offer))) return null;
      const [o] = await this.db.select({ displayName: users.displayName }).from(users).where(eq(users.id, offer.studentId === u.id ? offer.tutorId : offer.studentId));
      vars = { ...vars, name: firstName(o?.displayName ?? ''), when: localWhen(offer.startsAt), until: localWhen(offer.expiresAt) };
      if (row.kind === 'lesson_offer') buttons = offerButtons(lang, offer.id);
      else buttons = [[{ text: BOT[lang].offerAnother, data: `od:${offer.studentId}` }]];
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
    if (row.kind === 'admin_complaint') vars = { ...vars, link: `${site}/ru/admin` };
    const make = notice[row.kind];
    if (!make) return null;
    const { subject, text } = make(lang, vars);
    const short = telegramText(row.kind, lang, vars);
    return { to: u.email, subject, text, telegram: short ? { text: short, url: vars.link, join: ROOM_LINK_KINDS.has(row.kind), buttons } : null };
  }

  /** One pass for the jobs runner. */
  async tick() {
    const scheduled = await this.scheduleDue();
    return { scheduled, ...(await this.sendDue()) };
  }
}

