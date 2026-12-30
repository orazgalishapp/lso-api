import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gt, inArray, like, lt, not, notInArray, or, type SQL } from 'drizzle-orm';
import type { Clock } from '../../common/clock.js';
import { ApiError } from '../../common/errors.js';
import { CLOCK, CONFIG, DB } from '../../common/tokens.js';
import { type AppConfig, RULES } from '../../config/config.js';
import type { Db } from '../../infra/db/db.js';
import { bookings, studentProfiles, userRoles, users } from '../../infra/db/schema.js';
import type { Lang } from '../../infra/messaging/senders.js';
import type { TgButton, TgKeyboard } from '../../infra/telegram/telegram-client.js';
import { BookingsService } from '../bookings/bookings.service.js';
import { type KnownStudent, LessonOffersService } from '../bookings/lesson-offers.service.js';
import { LegalService } from '../legal/legal.service.js';
import { addDays, localDate, localMidnight } from '../tutors/slots.js';
import { TutorsService } from '../tutors/tutors.service.js';
import { afterLesson, clockTime, countdown, dayLabel, lessonMessage, longDay, packTime, roomButton, roomIsOpen, type Screen, timeBox, when } from './telegram-cards.js';
import { BOT, esc, offerButtons, studentCard } from './telegram.texts.js';

const L = RULES.lessons;
const T = RULES.telegram;
const MIN = 60_000;
const DAYS_SHOWN = 14;
const TZ = L.tzOffsetMin;

type User = typeof users.$inferSelect;
type Booking = typeof bookings.$inferSelect;
const firstName = (s: string) => s.trim().split(/\s+/)[0] ?? '';
const chunk = <X>(xs: X[], n: number): X[][] => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

/** "20261225" in a button ↔ "2026-12-25". */
const packDay = (d: string) => d.replaceAll('-', '');
const unpackDay = (s: string | undefined) => {
  const d = s && /^\d{8}$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6)}` : null;
  return d && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) ? d : null;
};

/**
 * The bot's lesson desk: today and the week, a tutor's students, suggesting a lesson, cancelling, days off.
 * It only draws screens; every rule lives in the same services the website uses. Buttons come back from Telegram as
 * plain text, so each press is checked again: whose lesson it is, whose student, which role.
 */
@Injectable()
export class TelegramDeskService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(BookingsService) private readonly bookingsSvc: BookingsService,
    @Inject(LessonOffersService) private readonly offers: LessonOffersService,
    @Inject(TutorsService) private readonly tutors: TutorsService,
    @Inject(LegalService) private readonly legal: LegalService,
  ) {}

  /** The role's part of the main menu, with one main button. */
  async menu(user: User): Promise<Screen> {
    const lang = user.uiLang as Lang;
    const t = BOT[lang];
    const { rows } = await this.todayRows(user.id);
    const text = `${t.menu}\n${t.todayCount(rows.length)}`;
    const days: TgButton[] = [{ text: t.today, data: 'today' }, { text: t.week, data: 'week' }];
    if (await this.isTutor(user.id)) {
      return { text, buttons: [[{ text: t.offer, data: 'offer', style: 'primary' }], days, [{ text: t.students, data: 'students' }, { text: t.daysOff, data: 'off' }], [{ text: t.writeStudent, data: 'write' }]] };
    }
    const open = await this.offers.list(user.id);
    const book: TgButton[] = [{ text: t.book, url: this.url(lang, '/app/tutors'), ...(open.length ? {} : { style: 'primary' as const }) }];
    return { text, buttons: [...(open.length ? [[{ text: t.offersIn(open.length), data: 'offers', style: 'success' as const }]] : []), days, book, [{ text: t.writeTutor, data: 'write' }]] };
  }

  /** The screen for a button or command, or null when it is not one of ours. */
  async open(user: User, data: string): Promise<Screen | null> {
    const lang = user.uiLang as Lang;
    const [action, id = '', arg] = data.split(':');
    const run = this.actionOf(user, lang, action!, id, arg);
    if (!run) return null;
    try {
      return await run();
    } catch (err) {
      if (!(err instanceof ApiError) || err.status >= 500) throw err;
      return { text: BOT[lang].errors[err.code] ?? BOT[lang].errors.other!, buttons: [] };
    }
  }

  private actionOf(user: User, lang: Lang, action: string, id: string, arg: string | undefined): (() => Promise<Screen>) | null {
    const tutor = (fn: () => Promise<Screen>) => async () => {
      if (!(await this.isTutor(user.id))) throw new ApiError(403, 'forbidden', 'Tutors only');
      return fn();
    };
    switch (action) {
      case 'today':
      case '/today':
        return () => this.today(user, lang);
      case 'week':
      case 'lessons': // buttons of older messages
      case '/lessons':
        return () => this.week(user, lang);
      case 'l':
        return () => this.lesson(user, lang, id);
      case 'c':
        return () => this.askCancel(user, lang, id);
      case 'c!':
        return () => this.cancel(user, lang, id);
      case 'write':
      case '/write':
        return () => this.writeTo(user, lang);
      case 'offers':
        return () => this.offersIn(user, lang);
      case 'oa':
        return () => this.accept(user, lang, id);
      case 'on':
        return async () => {
          await this.offers.decline(user.id, id);
          return { text: BOT[lang].declined, buttons: [] };
        };
      case 'y':
        return async () => {
          await this.bookingsSvc.confirm(user.id, id);
          return this.liveLesson(user, lang, id);
        };
      case 'n':
        return () => this.askCancel(user, lang, id, true);
      case 'lt':
        return async () => {
          await this.bookingsSvc.late(user.id, id, Number(arg));
          return this.liveLesson(user, lang, id, Number(arg));
        };
      case 'r':
        return () => this.rate(user, lang, id, Number(arg));
      case 'students':
      case 'offer':
        return tutor(() => this.students(user, lang, action, Number(id) || 0));
      case 'st':
        return tutor(() => this.student(user, lang, id));
      case 'od':
        return tutor(() => this.pickDay(user, lang, id, unpackDay(arg)));
      case 'of':
        return tutor(() => this.pickTime(user, lang, id, unpackDay(arg)));
      case 'os':
        return tutor(() => this.send(user, lang, id, arg));
      case 'ow':
        return tutor(async () => {
          const o = await this.offers.withdraw(user.id, id);
          return { text: BOT[lang].withdrawn, buttons: [[{ text: BOT[lang].offerAnother, data: `od:${o.studentId}` }]] };
        });
      case 'off':
        return tutor(() => this.daysOff(user, lang, unpackDay(id)));
      default:
        return null;
    }
  }

  // ------------------------------------------------------------ lessons

  private async todayRows(userId: string) {
    const day = this.todayDate();
    return { day, rows: await this.upcoming(userId, lt(bookings.startsAt, new Date(localMidnight(addDays(day, 1), TZ)))) };
  }

  private async today(user: User, lang: Lang): Promise<Screen> {
    const t = BOT[lang];
    const { day, rows } = await this.todayRows(user.id);
    const title = t.todayTitle(longDay(lang, day));
    const week: TgButton[] = [{ text: t.week, data: 'week' }];
    if (!rows.length) return { text: `${title}\n${t.noToday}`, buttons: [week] };
    const names = await this.namesOf(user.id, rows);
    const shown = rows.slice(0, T.lessonsShown);
    const [next, ...later] = shown;
    const text = [title, this.nextBox(lang, user.id, next!, names), ...later.map((b) => this.line(lang, user.id, b, names))];
    if (rows.length > shown.length) text.push(t.more(rows.length - shown.length));
    text.push(t.astana);
    return { text: text.join('\n'), buttons: [...shown.map((b, i) => this.lessonRow(lang, user.id, b, `${clockTime(b.startsAt)} · ${names.get(this.other(user.id, b)) ?? ''}`, i === 0)), week] };
  }

  private async week(user: User, lang: Lang): Promise<Screen> {
    const t = BOT[lang];
    const end = new Date(localMidnight(addDays(this.todayDate(), 7), TZ));
    let rows = await this.upcoming(user.id, lt(bookings.startsAt, end));
    let title: string = t.weekTitle;
    if (!rows.length) {
      rows = (await this.upcoming(user.id)).slice(0, 1);
      title = [t.weekTitle, t.noWeek, ...(rows.length ? ['', t.nextLesson] : [])].join('\n');
    }
    const names = await this.namesOf(user.id, rows);
    const shown = rows.slice(0, T.lessonsShown);
    const days = new Map<string, string[]>();
    for (const b of shown) {
      const d = localDate(b.startsAt.getTime(), TZ);
      days.set(d, [...(days.get(d) ?? []), this.line(lang, user.id, b, names)]);
    }
    const text = [title, ...[...days].map(([d, lines]) => `<blockquote><b>${longDay(lang, d)}</b>\n${lines.join('\n')}</blockquote>`)];
    if (rows.length > shown.length) text.push(t.more(rows.length - shown.length));
    if (rows.length) text.push(t.astana);
    return {
      text: text.join('\n'),
      buttons: [...shown.map((b, i) => this.lessonRow(lang, user.id, b, when(lang, b.startsAt), i === 0)), [{ text: t.allLessons, url: this.url(lang, '/app/lessons') }]],
    };
  }

  /** "15:00 · Дана", and for the tutor whether the student said they are coming. */
  private line(lang: Lang, userId: string, b: Booking, names: Map<string, string>) {
    const sure = b.tutorId === userId && b.studentConfirmedAt ? ` · ${BOT[lang].coming}` : '';
    return `<b>${clockTime(b.startsAt)}</b> · ${esc(names.get(this.other(userId, b)) ?? '')}${sure}`;
  }
  private nextBox(lang: Lang, userId: string, b: Booking, names: Map<string, string>) {
    const left = b.startsAt > this.clock.now() ? `\n${BOT[lang].starts}: ${countdown(lang, b.startsAt)}` : '';
    return `<blockquote>${this.line(lang, userId, b, names)}${left}</blockquote>`;
  }

  /** «Enter» (opens the room on the site) and «Details» (cancel, move) for one lesson. The nearest one stands out. */
  private lessonRow(lang: Lang, userId: string, b: Booking, at: string, nearest: boolean): TgButton[] {
    const label = BOT[lang].enter(at);
    return [
      roomButton(this.config.SITE_URL, lang, userId, b, label, roomIsOpen(b, this.clock.now()) ? 'success' : nearest ? 'primary' : undefined),
      { text: BOT[lang].details, data: `l:${b.id}` },
    ];
  }

  /** One of my lessons with the other person's first name; 404 for anyone else's. */
  private async mine(user: User, id: string) {
    const view = await this.bookingsSvc.get(user.id, id);
    const [b] = await this.db.select().from(bookings).where(eq(bookings.id, view.id));
    return { b: b!, view, name: firstName(view.counterpart.displayName), asTutor: view.myRole === 'tutor' };
  }

  /** The lesson message again, after «Буду» or «Опоздаю». */
  private async liveLesson(user: User, lang: Lang, id: string, told?: number): Promise<Screen> {
    const { b, name } = await this.mine(user, id);
    const now = this.clock.now();
    const stage = roomIsOpen(b, now) ? 'open' : told ? 'soon' : 'reminder';
    return lessonMessage({ site: this.config.SITE_URL, lang, now, me: user.id, name, b, stage, told });
  }

  private async lesson(user: User, lang: Lang, id: string): Promise<Screen> {
    const t = BOT[lang];
    const { b, view, name, asTutor } = await this.mine(user, id);
    const now = this.clock.now();
    const week: TgButton[] = [{ text: t.week, data: 'week' }];
    if (!['booked', 'in_progress'].includes(b.status) || now >= new Date(view.room.closesAt)) return { text: t.lessonOver, buttons: [week] };
    const buttons: TgKeyboard = [[roomButton(this.config.SITE_URL, lang, user.id, b, t.join, roomIsOpen(b, now) ? 'success' : 'primary')]];
    if (asTutor) buttons.push([{ text: t.withStudent(name), data: `st:${b.studentId}` }]);
    if (b.status === 'booked' && b.startsAt > now) {
      buttons.push([...(asTutor ? [] : [{ text: t.move, url: this.url(lang, '/app/lessons') }]), { text: t.cancel, data: `c:${b.id}`, style: 'danger' }]);
    }
    const text = [
      `<b>${t.lesson}</b>`,
      timeBox(lang, b.startsAt, b.endsAt, asTutor ? t.withStudent(esc(name)) : t.withTutor(esc(name))),
      ...(b.startsAt > now ? [`${t.starts}: ${countdown(lang, b.startsAt)}`] : []),
      ...(b.studentConfirmedAt ? [asTutor ? t.studentConfirmed : t.confirmed] : []),
      ...(roomIsOpen(b, now) ? [] : [t.roomNote]),
    ];
    return { text: text.join('\n'), buttons: [...buttons, week] };
  }

  private async askCancel(user: User, lang: Lang, id: string, cannot = false): Promise<Screen> {
    const t = BOT[lang];
    const { b, name, asTutor } = await this.mine(user, id);
    const now = this.clock.now();
    if (b.status !== 'booked' || b.startsAt <= now) throw new ApiError(422, 'booking_not_cancellable', 'Too late');
    const late = b.startsAt.getTime() - now.getTime() < L.freeCancelHours * 60 * MIN;
    return {
      text: [
        cannot ? t.cannotTitle : t.askCancel,
        timeBox(lang, b.startsAt, b.endsAt, asTutor ? t.withStudent(esc(name)) : t.withTutor(esc(name))),
        t.willTell,
        ...(late ? [t.lateCancel(L.freeCancelHours)] : []),
      ].join('\n'),
      buttons: [
        // Moving is free only as long as cancelling is.
        ...(cannot && !late ? [[{ text: t.move, url: this.url(lang, '/app/lessons'), style: 'primary' as const }]] : []),
        [{ text: t.yesCancel, data: `c!:${b.id}`, style: 'danger' }, { text: t.no, data: `l:${b.id}` }],
      ],
    };
  }

  private async cancel(user: User, lang: Lang, id: string): Promise<Screen> {
    const t = BOT[lang];
    await this.bookingsSvc.cancel(user.id, id);
    const { b, name, asTutor } = await this.mine(user, id);
    const buttons: TgKeyboard = [[{ text: t.week, data: 'week' }]];
    if (asTutor) buttons.unshift([{ text: t.offerAnother, data: `od:${b.studentId}`, style: 'primary' }]);
    return { text: [t.cancelled, timeBox(lang, b.startsAt, b.endsAt, asTutor ? t.withStudent(esc(name)) : t.withTutor(esc(name))), t.toldOther].join('\n'), buttons };
  }

  /** Stars under the finished lesson. Words and tags the student already left on the site stay. */
  private async rate(user: User, lang: Lang, id: string, stars: number): Promise<Screen> {
    if (![1, 2, 3, 4, 5].includes(stars)) throw new ApiError(422, 'rating_closed', 'Bad rating');
    const { b, view, name } = await this.mine(user, id);
    await this.bookingsSvc.rate(user.id, id, { stars, tags: (view.rating?.tags ?? []) as never[], comment: view.rating?.comment ?? '' });
    return afterLesson({ site: this.config.SITE_URL, lang, b, name, stars, canRate: false, practice: await this.bookingsSvc.hasPractice(id) });
  }

  // ------------------------------------------------------------ student: suggested lessons

  private async offersIn(user: User, lang: Lang): Promise<Screen> {
    const t = BOT[lang];
    const open = await this.offers.list(user.id);
    if (!open.length) return { text: t.noOffers, buttons: [] };
    return {
      text: [`<b>${t.offersTitle}</b>`, ...open.map((o) => timeBox(lang, new Date(o.startsAt), new Date(o.endsAt), t.withTutor(esc(o.tutor.displayName))))].join('\n'),
      buttons:
        open.length === 1
          ? offerButtons(lang, open[0]!.id)
          : open.map((o) => [
              { text: `${when(lang, new Date(o.startsAt))} · ${o.tutor.displayName}`, data: `oa:${o.id}`, style: 'success' },
              { text: t.decline, data: `on:${o.id}` },
            ]),
    };
  }

  private async accept(user: User, lang: Lang, id: string): Promise<Screen> {
    const { id: lessonId } = await this.offers.accept(user.id, id);
    const { b, name } = await this.mine(user, lessonId);
    return { ...lessonMessage({ site: this.config.SITE_URL, lang, now: this.clock.now(), me: user.id, name, b, stage: 'booked' }), effect: 'confetti' };
  }

  // ------------------------------------------------------------ messages through the bot

  /** Whom this person may write to: people they share a lesson with that was not cancelled. The latest first. */
  async contacts(userId: string): Promise<Array<{ id: string; name: string; tutor: boolean }>> {
    const rows = await this.db
      .select({ studentId: bookings.studentId, tutorId: bookings.tutorId })
      .from(bookings)
      .where(
        and(
          or(eq(bookings.studentId, userId), eq(bookings.tutorId, userId)),
          notInArray(bookings.status, ['cancelled_by_student', 'cancelled_by_tutor', 'cancelled_by_admin']),
          not(like(bookings.roomName, 'lesson\\_test\\_%')),
        ),
      )
      .orderBy(desc(bookings.startsAt))
      .limit(500);
    const found = new Map<string, boolean>();
    for (const b of rows) {
      const id = this.other(userId, b);
      if (id !== userId && !found.has(id)) found.set(id, b.tutorId === id);
    }
    if (!found.size) return [];
    const people = await this.db
      .select({ id: users.id, displayName: users.displayName })
      .from(users)
      .where(and(inArray(users.id, [...found.keys()]), eq(users.status, 'active')));
    const names = new Map(people.map((p) => [p.id, firstName(p.displayName)]));
    return [...found].filter(([id]) => names.has(id)).map(([id, tutor]) => ({ id, name: names.get(id)!, tutor }));
  }

  private async writeTo(user: User, lang: Lang): Promise<Screen> {
    const t = BOT[lang];
    const list = await this.contacts(user.id);
    if (!list.length) {
      if (await this.isTutor(user.id)) return { text: t.noStudents, buttons: [] };
      return { text: t.noTutors, buttons: [[{ text: t.book, url: this.url(lang, '/app/tutors') }]] };
    }
    return { text: t.writeTo, buttons: list.slice(0, T.lessonsShown).map((p) => [{ text: p.name, data: `w:${p.id}` }]) };
  }

  // ------------------------------------------------------------ tutor: students

  private async students(user: User, lang: Lang, mode: 'students' | 'offer', page: number): Promise<Screen> {
    const t = BOT[lang];
    const all = await this.offers.students(user.id);
    if (!all.length) return { text: t.noStudents, buttons: [[{ text: t.schedule, url: this.url(lang, '/app/lessons/schedule') }]] };
    const pages = Math.ceil(all.length / T.studentsPerPage);
    const p = Math.min(Math.max(0, Math.trunc(page)), pages - 1);
    const short = (d: Date) => dayLabel(lang, localDate(d.getTime(), TZ));
    // First names only, so the lesson date tells two students with the same name apart.
    const label = (s: KnownStudent) => [s.name, s.next ? t.nextShort(when(lang, s.next)) : s.last ? t.lastShort(short(s.last)) : null].filter(Boolean).join(' · ');
    const rows: TgKeyboard = all
      .slice(p * T.studentsPerPage, (p + 1) * T.studentsPerPage)
      .map((s) => [{ text: label(s), data: `${mode === 'offer' ? 'od' : 'st'}:${s.id}` }]);
    const turn: TgButton[] = [];
    if (p > 0) turn.push({ text: t.prevPage, data: `${mode}:${p - 1}` });
    if (p < pages - 1) turn.push({ text: t.nextPage, data: `${mode}:${p + 1}` });
    if (turn.length) rows.push(turn);
    const title = mode === 'offer' ? t.offerTo : t.studentsTitle(all.length);
    return { text: pages > 1 ? `${title} (${p + 1}/${pages})` : title, buttons: rows };
  }

  private async student(user: User, lang: Lang, id: string): Promise<Screen> {
    const t = BOT[lang];
    const s = await this.knownStudent(user.id, id);
    // The learning profile goes through Telegram only for students who agreed to that themselves.
    const shared = await this.legal.granted(s.id, 'telegram_link');
    const [profile] = shared ? await this.db.select().from(studentProfiles).where(eq(studentProfiles.userId, s.id)) : [];
    const card = shared
      ? studentCard(lang, { name: s.name, level: profile?.level ?? null, explainLang: profile?.explainLang ?? lang, spokenLanguages: profile?.spokenLanguages ?? [] })
      : `<b>${esc(s.name)}</b> · ${t.studentTitle}\n${t.levelOnSite}`;
    const waiting = await this.offers.sent(user.id, s.id);
    return {
      text: [
        card,
        t.lessonsCount(s.lessons),
        ...(s.next ? [t.nextAt(when(lang, s.next))] : []),
        ...(s.last ? [t.lastAt(when(lang, s.last))] : []),
        ...(waiting.length ? ['', t.waiting, ...waiting.map((o) => `• ${when(lang, o.startsAt)}`)] : []),
      ].join('\n'),
      buttons: [
        [{ text: t.offer, data: `od:${s.id}`, style: 'primary' }],
        [{ text: t.writeStudent, data: `w:${s.id}` }],
        ...waiting.map((o) => [{ text: t.withdraw(when(lang, o.startsAt)), data: `ow:${o.id}` }]),
        [{ text: t.studentOnSite, url: this.url(lang, '/app/students') }],
        [{ text: t.students, data: 'students' }],
      ],
    };
  }

  // ------------------------------------------------------------ tutor: suggest a lesson

  private async pickDay(user: User, lang: Lang, id: string, from: string | null): Promise<Screen> {
    const t = BOT[lang];
    const s = await this.knownStudent(user.id, id);
    const today = this.todayDate();
    const start = from && from > today ? from : today;
    const slots = await this.free(user.id, s.id, start, DAYS_SHOWN);
    if (!slots) return { text: t.inactive, buttons: [[{ text: t.subscription, url: this.url(lang, '/app/billing') }]] };
    const days = [...new Set(slots.map((d) => localDate(d.getTime(), TZ)))];
    const turn: TgButton[] = [];
    if (start > today) turn.push({ text: t.earlier, data: `od:${s.id}:${packDay(addDays(start, -DAYS_SHOWN))}` });
    if (addDays(start, DAYS_SHOWN) <= addDays(today, L.maxAheadDays)) turn.push({ text: t.later, data: `od:${s.id}:${packDay(addDays(start, DAYS_SHOWN))}` });
    return {
      text: days.length ? t.pickDay(esc(s.name)) : `${t.pickDay(esc(s.name))}\n\n${t.noSlots}`,
      buttons: [
        ...chunk(days.map((d) => ({ text: dayLabel(lang, d), data: `of:${s.id}:${packDay(d)}` })), 3),
        turn,
        ...(days.length ? [] : [[{ text: t.schedule, url: this.url(lang, '/app/lessons/schedule') }]]),
        [{ text: t.withStudent(s.name), data: `st:${s.id}` }],
      ].filter((r) => r.length),
    };
  }

  private async pickTime(user: User, lang: Lang, id: string, day: string | null): Promise<Screen> {
    if (!day) return this.pickDay(user, lang, id, null);
    const t = BOT[lang];
    const s = await this.knownStudent(user.id, id);
    const slots = await this.free(user.id, s.id, day, 1);
    if (!slots?.length) return this.pickDay(user, lang, id, null);
    const times = slots.map((d) => ({ text: clockTime(d), data: `os:${s.id}:${packTime(d)}` }));
    return { text: t.pickTime(esc(s.name), dayLabel(lang, day)), buttons: [...chunk(times, 4), [{ text: t.prevPage, data: `od:${s.id}` }]] };
  }

  private async send(user: User, lang: Lang, id: string, at: string | undefined): Promise<Screen> {
    const t = BOT[lang];
    const s = await this.knownStudent(user.id, id);
    const ms = /^[0-9a-z]{1,8}$/.test(at ?? '') ? Number.parseInt(at!, 36) * MIN : Number.NaN;
    if (Number.isNaN(new Date(ms).getTime())) throw new ApiError(422, 'booking_time_invalid', 'Bad time');
    const another: TgButton[] = [{ text: t.offerAnother, data: `od:${s.id}` }];
    try {
      const o = await this.offers.create(user.id, s.id, new Date(ms));
      return {
        text: [t.offerSent, timeBox(lang, o.startsAt, new Date(o.startsAt.getTime() + L.durationMin * MIN), t.withStudent(esc(s.name))), t.offerWait(when(lang, o.expiresAt))].join('\n'),
        buttons: [[{ text: t.withdraw(when(lang, o.startsAt)), data: `ow:${o.id}` }], another],
      };
    } catch (err) {
      if (err instanceof ApiError && err.code === 'slot_taken') return { text: t.errors.slot_taken!, buttons: [another] };
      if (err instanceof ApiError && err.code === 'limit_reached') return { text: t.errors.limit_reached!, buttons: [[{ text: t.withStudent(s.name), data: `st:${s.id}` }]] };
      throw err;
    }
  }

  /** Free times for both, or null when students cannot book this tutor now (no paid subscription, not approved). */
  private async free(tutorId: string, studentId: string, from: string, days: number): Promise<Date[] | null> {
    try {
      return await this.offers.slots(tutorId, studentId, from, days);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'not_found') return null;
      throw err;
    }
  }

  // ------------------------------------------------------------ tutor: days off

  private async daysOff(user: User, lang: Lang, toggle: string | null): Promise<Screen> {
    const t = BOT[lang];
    const today = this.todayDate();
    const days = Array.from({ length: DAYS_SHOWN }, (_, i) => addDays(today, i));
    const span = (d: string) => ({ start: localMidnight(d, TZ), end: localMidnight(addDays(d, 1), TZ) });
    const rows = await this.upcoming(user.id, and(eq(bookings.tutorId, user.id), lt(bookings.startsAt, new Date(span(days.at(-1)!).end))));
    const lessonsOn = (d: string) => rows.filter((b) => localDate(b.startsAt.getTime(), TZ) === d).length;
    let { timeOff } = await this.tutors.mySchedule(user.id);
    const covering = (d: string) => timeOff.filter((o) => Date.parse(o.startsAt) <= span(d).start && Date.parse(o.endsAt) >= span(d).end);
    const note: string[] = [];
    if (toggle && days.includes(toggle)) {
      const { start, end } = span(toggle);
      const off = covering(toggle);
      const own = off.filter((o) => Date.parse(o.startsAt) === start && Date.parse(o.endsAt) === end);
      const label = dayLabel(lang, toggle);
      if (off.length > own.length) note.push(t.dayInHoliday, '');
      else if (own.length) {
        for (const o of own) ({ timeOff } = await this.tutors.removeTimeOff(user.id, o.id));
        note.push(t.dayOpened(label), '');
      } else {
        ({ timeOff } = await this.tutors.addTimeOff(user.id, { startsAt: new Date(start).toISOString(), endsAt: new Date(end).toISOString() }));
        note.push(t.dayClosed(label), ...(lessonsOn(toggle) ? [t.dayHasLessons(lessonsOn(toggle))] : []), '');
      }
    }
    const buttons = days.map((d) => ({
      text: `${dayLabel(lang, d)}${covering(d).length ? ` · ${t.dayOff}` : ''}${lessonsOn(d) ? ` (${lessonsOn(d)})` : ''}`,
      data: `off:${packDay(d)}`,
      ...(covering(d).length ? { style: 'danger' as const } : {}),
    }));
    return { text: [...note, t.daysOffTitle].join('\n'), buttons: [...chunk(buttons, 2), [{ text: t.schedule, url: this.url(lang, '/app/lessons/schedule') }]] };
  }

  // ------------------------------------------------------------ inside

  private async isTutor(userId: string): Promise<boolean> {
    const rows = await this.db.select({ role: userRoles.role }).from(userRoles).where(and(eq(userRoles.userId, userId), eq(userRoles.role, 'tutor')));
    return rows.length > 0;
  }

  private async knownStudent(tutorId: string, id: string): Promise<KnownStudent> {
    const [s] = await this.offers.students(tutorId, id);
    if (!s) throw new ApiError(404, 'not_found', 'Not your student');
    return s;
  }

  /** My lessons that have not ended, soonest first (test calls are left out). */
  private upcoming(userId: string, extra?: SQL): Promise<Booking[]> {
    return this.db
      .select()
      .from(bookings)
      .where(
        and(
          or(eq(bookings.studentId, userId), eq(bookings.tutorId, userId)),
          inArray(bookings.status, ['booked', 'in_progress']),
          gt(bookings.endsAt, this.clock.now()),
          not(like(bookings.roomName, 'lesson\\_test\\_%')),
          extra,
        ),
      )
      .orderBy(asc(bookings.startsAt))
      .limit(200);
  }

  private other(userId: string, b: Pick<Booking, 'studentId' | 'tutorId'>) {
    return b.studentId === userId ? b.tutorId : b.studentId;
  }

  private async namesOf(userId: string, rows: Booking[]): Promise<Map<string, string>> {
    if (!rows.length) return new Map();
    const others = await this.db
      .select({ id: users.id, displayName: users.displayName })
      .from(users)
      .where(inArray(users.id, rows.map((b) => this.other(userId, b))));
    return new Map(others.map((o) => [o.id, firstName(o.displayName)]));
  }

  private url(lang: Lang, path: string) {
    return `${this.config.SITE_URL.replace(/\/$/, '')}/${lang}${path}`;
  }
  private todayDate() {
    return localDate(this.clock.now().getTime(), TZ);
  }
}
