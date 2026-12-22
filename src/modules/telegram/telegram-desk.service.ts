import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, gt, inArray, like, lt, not, or, type SQL } from 'drizzle-orm';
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
import { BOT, offerButtons, studentCard, WEEKDAYS } from './telegram.texts.js';

const L = RULES.lessons;
const T = RULES.telegram;
const MIN = 60_000;
const DAYS_SHOWN = 14;
const TZ = L.tzOffsetMin;

type User = typeof users.$inferSelect;
type Booking = typeof bookings.$inferSelect;
export type Screen = { text: string; buttons: TgKeyboard };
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

  /** The role's part of the main menu. */
  async menu(user: User): Promise<TgKeyboard> {
    const lang = user.uiLang as Lang;
    const t = BOT[lang];
    const top: TgKeyboard = [[{ text: t.today, data: 'today' }, { text: t.week, data: 'week' }]];
    if (await this.isTutor(user.id)) {
      return [...top, [{ text: t.students, data: 'students' }, { text: t.offer, data: 'offer' }], [{ text: t.daysOff, data: 'off' }]];
    }
    const open = await this.offers.list(user.id);
    if (open.length) top.unshift([{ text: t.offersIn(open.length), data: 'offers' }]);
    return [...top, [{ text: t.book, url: this.url(lang, '/app/tutors') }]];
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
      case 'offers':
        return () => this.offersIn(user, lang);
      case 'oa':
        return () => this.accept(user, lang, id);
      case 'on':
        return async () => {
          await this.offers.decline(user.id, id);
          return { text: BOT[lang].declined, buttons: [] };
        };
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

  private async today(user: User, lang: Lang): Promise<Screen> {
    const t = BOT[lang];
    const day = this.todayDate();
    const rows = await this.upcoming(user.id, lt(bookings.startsAt, new Date(localMidnight(addDays(day, 1), TZ))));
    const names = await this.namesOf(user.id, rows);
    const title = t.todayTitle(this.dayLabel(lang, day));
    if (!rows.length) return { text: `${title}\n\n${t.noToday}`, buttons: [[{ text: t.week, data: 'week' }]] };
    const shown = rows.slice(0, T.lessonsShown);
    const lines = shown.map((b) => `• ${this.time(b.startsAt)} — ${names.get(this.other(user.id, b)) ?? ''}`);
    if (rows.length > shown.length) lines.push(t.more(rows.length - shown.length));
    return {
      text: [title, '', ...lines].join('\n'),
      buttons: [
        ...shown.map((b) => this.lessonRow(lang, user.id, b, this.time(b.startsAt), names)),
        [{ text: t.week, data: 'week' }],
      ],
    };
  }

  private async week(user: User, lang: Lang): Promise<Screen> {
    const t = BOT[lang];
    const end = new Date(localMidnight(addDays(this.todayDate(), 7), TZ));
    const all: TgButton[] = [{ text: t.allLessons, url: this.url(lang, '/app/lessons') }];
    let rows = await this.upcoming(user.id, lt(bookings.startsAt, end));
    let title: string[] = [t.weekTitle];
    if (!rows.length) {
      rows = (await this.upcoming(user.id)).slice(0, 1);
      title = [t.noWeek, ...(rows.length ? ['', t.nextLesson] : [])];
    }
    const names = await this.namesOf(user.id, rows);
    const shown = rows.slice(0, T.lessonsShown);
    const lines: string[] = [];
    let day = '';
    for (const b of shown) {
      const d = localDate(b.startsAt.getTime(), TZ);
      if (d !== day) lines.push('', this.dayLabel(lang, d));
      day = d;
      lines.push(`• ${this.time(b.startsAt)} — ${names.get(this.other(user.id, b)) ?? ''}`);
    }
    if (rows.length > shown.length) lines.push('', t.more(rows.length - shown.length));
    return { text: [...title, ...lines].join('\n'), buttons: [...shown.map((b) => this.lessonRow(lang, user.id, b, this.when(lang, b.startsAt), names)), all] };
  }

  /** «Enter» (opens the room on the site) and «Details» (cancel, move) for one lesson. */
  private lessonRow(lang: Lang, userId: string, b: Booking, when: string, names: Map<string, string>): TgButton[] {
    return [
      { text: BOT[lang].enter(when, names.get(this.other(userId, b)) ?? ''), url: this.room(lang, userId, b) },
      { text: BOT[lang].details, data: `l:${b.id}` },
    ];
  }

  private async lesson(user: User, lang: Lang, id: string): Promise<Screen> {
    const t = BOT[lang];
    const b = await this.bookingsSvc.get(user.id, id);
    const start = new Date(b.startsAt);
    const now = this.clock.now();
    if (!['booked', 'in_progress'].includes(b.status) || now >= new Date(b.room.closesAt)) return { text: t.lessonOver, buttons: [[{ text: t.week, data: 'week' }]] };
    const name = firstName(b.counterpart.displayName);
    const asTutor = b.myRole === 'tutor';
    const buttons: TgKeyboard = [[{ text: t.enter(this.time(start), name), url: this.room(lang, user.id, { id: b.id, tutorId: asTutor ? user.id : b.counterpart.id }) }]];
    if (asTutor) buttons.push([{ text: `👤 ${name}`, data: `st:${b.counterpart.id}` }]);
    if (b.status === 'booked' && start > now) {
      if (!asTutor) buttons.push([{ text: t.move, url: this.url(lang, '/app/lessons') }]);
      buttons.push([{ text: t.cancel, data: `c:${b.id}` }]);
    }
    buttons.push([{ text: t.week, data: 'week' }]);
    return { text: [t.lessonTitle(this.when(lang, start), this.time(new Date(b.endsAt))), asTutor ? t.withStudent(name) : t.withTutor(name), t.roomNote].join('\n'), buttons };
  }

  private async askCancel(user: User, lang: Lang, id: string): Promise<Screen> {
    const t = BOT[lang];
    const b = await this.bookingsSvc.get(user.id, id);
    const start = new Date(b.startsAt);
    const now = this.clock.now();
    if (b.status !== 'booked' || start <= now) throw new ApiError(422, 'booking_not_cancellable', 'Too late');
    const late = start.getTime() - now.getTime() < L.freeCancelHours * 60 * MIN;
    return {
      text: [t.askCancel(this.when(lang, start), firstName(b.counterpart.displayName)), ...(late ? [t.lateCancel(L.freeCancelHours)] : [])].join('\n'),
      buttons: [[{ text: t.yesCancel, data: `c!:${b.id}` }, { text: t.no, data: `l:${b.id}` }]],
    };
  }

  private async cancel(user: User, lang: Lang, id: string): Promise<Screen> {
    const t = BOT[lang];
    const b = await this.bookingsSvc.cancel(user.id, id);
    const buttons: TgKeyboard = [[{ text: t.week, data: 'week' }]];
    if (b.myRole === 'tutor') buttons.unshift([{ text: t.offerAnother, data: `od:${b.counterpart.id}` }]);
    return { text: t.cancelled(this.when(lang, new Date(b.startsAt)), firstName(b.counterpart.displayName)), buttons };
  }

  // ------------------------------------------------------------ student: suggested lessons

  private async offersIn(user: User, lang: Lang): Promise<Screen> {
    const t = BOT[lang];
    const open = await this.offers.list(user.id);
    if (!open.length) return { text: t.noOffers, buttons: [] };
    const label = (o: (typeof open)[number]) => this.when(lang, new Date(o.startsAt));
    return {
      text: [t.offersTitle, ...open.map((o) => `• ${label(o)} — ${o.tutor.displayName}`)].join('\n'),
      buttons:
        open.length === 1
          ? offerButtons(lang, open[0]!.id)
          : open.map((o) => [{ text: t.acceptOne(label(o), o.tutor.displayName), data: `oa:${o.id}` }, { text: t.decline, data: `on:${o.id}` }]),
    };
  }

  private async accept(user: User, lang: Lang, id: string): Promise<Screen> {
    const t = BOT[lang];
    const b = await this.offers.accept(user.id, id);
    const start = new Date(b.startsAt);
    const name = firstName(b.counterpart.displayName);
    return {
      text: `${t.accepted(this.when(lang, start), name)}\n${t.roomNote}`,
      buttons: [[{ text: t.enter(this.time(start), name), url: this.room(lang, user.id, { id: b.id, tutorId: b.counterpart.id }) }]],
    };
  }

  // ------------------------------------------------------------ tutor: students

  private async students(user: User, lang: Lang, mode: 'students' | 'offer', page: number): Promise<Screen> {
    const t = BOT[lang];
    const all = await this.offers.students(user.id);
    if (!all.length) return { text: t.noStudents, buttons: [[{ text: t.schedule, url: this.url(lang, '/app/lessons/schedule') }]] };
    const pages = Math.ceil(all.length / T.studentsPerPage);
    const p = Math.min(Math.max(0, Math.trunc(page)), pages - 1);
    const short = (d: Date) => this.dayLabel(lang, localDate(d.getTime(), TZ));
    // First names only, so the lesson date tells two students with the same name apart.
    const label = (s: KnownStudent) => [s.name, s.next ? t.nextShort(this.when(lang, s.next)) : s.last ? t.lastShort(short(s.last)) : null].filter(Boolean).join(' · ');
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
      : `👤 ${s.name} · ${t.studentTitle}\n\n${t.levelOnSite}`;
    const waiting = await this.offers.sent(user.id, s.id);
    return {
      text: [
        card,
        '',
        t.lessonsCount(s.lessons),
        ...(s.next ? [t.nextAt(this.when(lang, s.next))] : []),
        ...(s.last ? [t.lastAt(this.when(lang, s.last))] : []),
        ...(waiting.length ? ['', t.waiting, ...waiting.map((o) => `• ${this.when(lang, o.startsAt)}`)] : []),
      ].join('\n'),
      buttons: [
        [{ text: t.offer, data: `od:${s.id}` }],
        ...waiting.map((o) => [{ text: t.withdraw(this.when(lang, o.startsAt)), data: `ow:${o.id}` }]),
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
      text: days.length ? t.pickDay(s.name) : `${t.pickDay(s.name)}\n\n${t.noSlots}`,
      buttons: [
        ...chunk(days.map((d) => ({ text: this.dayLabel(lang, d), data: `of:${s.id}:${packDay(d)}` })), 3),
        turn,
        ...(days.length ? [] : [[{ text: t.schedule, url: this.url(lang, '/app/lessons/schedule') }]]),
        [{ text: `👤 ${s.name}`, data: `st:${s.id}` }],
      ].filter((r) => r.length),
    };
  }

  private async pickTime(user: User, lang: Lang, id: string, day: string | null): Promise<Screen> {
    if (!day) return this.pickDay(user, lang, id, null);
    const t = BOT[lang];
    const s = await this.knownStudent(user.id, id);
    const slots = await this.free(user.id, s.id, day, 1);
    if (!slots?.length) return this.pickDay(user, lang, id, null);
    const times = slots.map((d) => ({ text: this.time(d), data: `os:${s.id}:${(d.getTime() / MIN).toString(36)}` }));
    return { text: t.pickTime(s.name, this.dayLabel(lang, day)), buttons: [...chunk(times, 4), [{ text: t.prevPage, data: `od:${s.id}` }]] };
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
        text: t.offerSent(s.name, this.when(lang, o.startsAt), this.when(lang, o.expiresAt)),
        buttons: [[{ text: t.withdraw(this.when(lang, o.startsAt)), data: `ow:${o.id}` }], another],
      };
    } catch (err) {
      if (err instanceof ApiError && err.code === 'slot_taken') return { text: t.errors.slot_taken!, buttons: [another] };
      if (err instanceof ApiError && err.code === 'limit_reached') return { text: t.errors.limit_reached!, buttons: [[{ text: `👤 ${s.name}`, data: `st:${s.id}` }]] };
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
      const label = this.dayLabel(lang, toggle);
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
      text: `${covering(d).length ? '🏖 ' : ''}${this.dayLabel(lang, d)}${lessonsOn(d) ? ` (${lessonsOn(d)})` : ''}`,
      data: `off:${packDay(d)}`,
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

  private room(lang: Lang, userId: string, b: Pick<Booking, 'id' | 'tutorId'>) {
    return this.url(lang, b.tutorId === userId ? `/tutor/room/${b.id}` : `/app/room/${b.id}/check`);
  }
  private url(lang: Lang, path: string) {
    return `${this.config.SITE_URL.replace(/\/$/, '')}/${lang}${path}`;
  }
  private todayDate() {
    return localDate(this.clock.now().getTime(), TZ);
  }
  /** "чт 25.12" */
  private dayLabel(lang: Lang, date: string) {
    return `${WEEKDAYS[lang][new Date(`${date}T00:00:00Z`).getUTCDay()]} ${date.slice(8)}.${date.slice(5, 7)}`;
  }
  private time(d: Date) {
    return new Date(d.getTime() + TZ * MIN).toISOString().slice(11, 16);
  }
  /** "чт 25.12, 15:00" */
  private when(lang: Lang, d: Date) {
    return `${this.dayLabel(lang, localDate(d.getTime(), TZ))}, ${this.time(d)}`;
  }
}
