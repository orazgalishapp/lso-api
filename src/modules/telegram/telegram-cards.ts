import { RULES } from '../../config/config.js';
import type { Lang } from '../../infra/messaging/senders.js';
import type { TgButton, TgKeyboard, TgSendOptions } from '../../infra/telegram/telegram-client.js';
import { localDate } from '../tutors/slots.js';
import { BOT, esc, WEEKDAYS } from './telegram.texts.js';

const L = RULES.lessons;
const T = RULES.telegram;
const TZ = L.tzOffsetMin;
const MIN = 60_000;

const DAYS: Record<Lang, string[]> = {
  ru: ['Воскресенье', 'Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота'],
  kk: ['Жексенбі', 'Дүйсенбі', 'Сейсенбі', 'Сәрсенбі', 'Бейсенбі', 'Жұма', 'Сенбі'],
};
const MONTHS: Record<Lang, string[]> = {
  ru: ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'],
  kk: ['қаңтар', 'ақпан', 'наурыз', 'сәуір', 'мамыр', 'маусым', 'шілде', 'тамыз', 'қыркүйек', 'қазан', 'қараша', 'желтоқсан'],
};

export interface Screen {
  text: string;
  buttons: TgKeyboard;
  /** Sent as a new message with this animation; the pressed one is removed. */
  effect?: TgSendOptions['effect'];
  /** This becomes the person's one message about the lesson. */
  lessonId?: string;
}

/** "чт 25.12" */
export const dayLabel = (lang: Lang, date: string) => `${WEEKDAYS[lang][new Date(`${date}T00:00:00Z`).getUTCDay()]} ${date.slice(8)}.${date.slice(5, 7)}`;
/** "Четверг, 25 декабря" */
export function longDay(lang: Lang, date: string) {
  const d = new Date(`${date}T00:00:00Z`);
  return `${DAYS[lang][d.getUTCDay()]}, ${d.getUTCDate()} ${MONTHS[lang][d.getUTCMonth()]}`;
}
export const clockTime = (d: Date) => new Date(d.getTime() + TZ * MIN).toISOString().slice(11, 16);
export const dayOf = (d: Date) => localDate(d.getTime(), TZ);
/** "чт 25.12, 15:00" */
export const when = (lang: Lang, d: Date) => `${dayLabel(lang, dayOf(d))}, ${clockTime(d)}`;
/** Telegram shows and updates this by itself ("через 2 часа"), in the phone's language. */
export const countdown = (lang: Lang, d: Date) => `<tg-time unix="${Math.floor(d.getTime() / 1000)}" format="r">${when(lang, d)}</tg-time>`;

/** The time in a frame, the first thing people look for. `who` is ready HTML. */
export const timeBox = (lang: Lang, start: Date, end: Date, who?: string) =>
  `<blockquote><b>${longDay(lang, dayOf(start))}</b>\n${clockTime(start)}–${clockTime(end)} · ${BOT[lang].astana}${who ? `\n${who}` : ''}</blockquote>`;

export interface LessonFacts {
  id: string;
  tutorId: string;
  studentId: string;
  startsAt: Date;
  endsAt: Date;
  status: string;
  studentJoinedAt: Date | null;
  tutorJoinedAt: Date | null;
  studentConfirmedAt: Date | null;
}

/** The way into the room. With the bot's domain set, Telegram also proves who pressed it (telegram-login.service.ts). */
export function roomButton(site: string, lang: Lang, me: string, b: Pick<LessonFacts, 'id' | 'tutorId'>, text: string, style?: TgButton['style']): TgButton {
  const base = site.replace(/\/$/, '');
  const as = b.tutorId === me ? 'tutor' : 'student';
  return {
    text,
    style,
    url: base + roomPath(lang, as, b.id),
    ...(base.startsWith('https://') ? { loginUrl: `${base}/api/v1/telegram/enter?lesson=${b.id}&as=${as}&lang=${lang}` } : {}),
  };
}
export const roomPath = (lang: Lang, as: 'tutor' | 'student', id: string) => `/${lang}${as === 'tutor' ? `/tutor/room/${id}` : `/app/room/${id}/check`}`;

export const roomIsOpen = (b: Pick<LessonFacts, 'startsAt'>, now: Date) => now.getTime() >= b.startsAt.getTime() - L.roomOpensBeforeMin * MIN;
/** «Опоздаю»: from an hour before the start until the end, while this person is not in the room yet. */
export const canBeLate = (b: LessonFacts, me: string, now: Date) =>
  ['booked', 'in_progress'].includes(b.status) &&
  now.getTime() >= b.startsAt.getTime() - T.lateFromMin * MIN &&
  now < b.endsAt &&
  !(b.tutorId === me ? b.tutorJoinedAt : b.studentJoinedAt);

export type LessonStage = 'new' | 'booked' | 'reminder' | 'soon' | 'open' | 'waiting' | 'late' | 'moved';

/** The one message about a lesson, at every stage of its life. `name`: the other person's first name, as typed. */
export function lessonMessage(o: { site: string; lang: Lang; now: Date; me: string; name: string; b: LessonFacts; stage: LessonStage; minutes?: number; told?: number; movedFrom?: Date }): Screen {
  const { lang, b, me, now } = o;
  const t = BOT[lang];
  const name = esc(o.name);
  const asTutor = b.tutorId === me;
  const title = {
    new: t.newLesson, booked: t.accepted, reminder: t.reminder, soon: t.soon, open: t.roomOpen, moved: t.movedTitle,
    waiting: t.inRoom(name), late: t.late(name, o.minutes ?? 0),
  }[o.stage];
  const open = roomIsOpen(b, now);
  const text = [
    title,
    timeBox(lang, b.startsAt, b.endsAt, asTutor ? t.withStudent(name) : t.withTutor(name)),
    ...(now < b.startsAt ? [`${t.starts}: ${countdown(lang, b.startsAt)}`] : []),
    ...(o.movedFrom ? [t.movedFrom(when(lang, o.movedFrom))] : []),
    ...(o.stage === 'waiting' ? [t.waitingNote] : []),
    ...(o.stage === 'late' ? [t.lateNote] : []),
    ...(!open ? [t.roomNote] : []),
    ...(b.studentConfirmedAt ? [asTutor ? t.studentConfirmed : t.confirmed] : []),
    ...(o.told ? [t.lateTold(name, o.told)] : []),
  ];
  const buttons: TgKeyboard = [[roomButton(o.site, lang, me, b, t.join, open ? 'success' : 'primary')]];
  if (o.stage === 'reminder' && !asTutor && !b.studentConfirmedAt) buttons.push([{ text: t.willCome, data: `y:${b.id}`, style: 'success' }, { text: t.cannotCome, data: `n:${b.id}` }]);
  if (canBeLate(b, me, now)) buttons.push(T.lateMinutes.filter((m) => m !== o.told).map((m) => ({ text: t.iAmLate(m), data: `lt:${b.id}:${m}` })));
  return { text: text.join('\n'), buttons, lessonId: b.id };
}

/** After the lesson, for the student: stars, homework (if there is any), the next booking. */
export function afterLesson(o: { site: string; lang: Lang; b: LessonFacts; name: string; stars: number | null; canRate: boolean; practice: boolean }): Screen {
  const t = BOT[o.lang];
  const page = `${o.site.replace(/\/$/, '')}/${o.lang}`;
  const ask = o.stars === null && o.canRate;
  return {
    text: [t.finished, timeBox(o.lang, o.b.startsAt, o.b.endsAt, t.withTutor(esc(o.name))), ...(ask ? [t.rateAsk] : o.stars ? [t.rated('★'.repeat(o.stars) + '☆'.repeat(5 - o.stars))] : [])].join('\n'),
    buttons: [
      ...(ask ? [[1, 2, 3, 4, 5].map((n) => ({ text: `${n} ★`, data: `r:${o.b.id}:${n}` }))] : []),
      ...(o.practice ? [[{ text: t.homework, url: `${page}/app/lessons/practice?id=${o.b.id}`, style: 'primary' as const }]] : []),
      [{ text: t.bookAgain, url: `${page}/app/tutors/book?id=${o.b.tutorId}` }],
    ],
    lessonId: o.b.id,
  };
}

/** A start time in a button: minutes since 1970, short. */
export const packTime = (d: Date) => (d.getTime() / MIN).toString(36);
