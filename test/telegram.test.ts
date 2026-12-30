import { createHash, createHmac } from 'node:crypto';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bookings, lessonRatings, notifications, telegramLessonMessages, telegramLinks, tutorAvailabilityRules, tutorProfiles, userRoles, users } from '../src/infra/db/schema.js';
import type { EmailMessage } from '../src/infra/messaging/senders.js';
import { HttpTelegramClient, TelegramError, type TgUpdate } from '../src/infra/telegram/telegram-client.js';
import { runJobs } from '../src/jobs/run-jobs.js';
import { SPOKEN_LANGS } from '../src/modules/onboarding/onboarding.schemas.js';
import { BookingsService } from '../src/modules/bookings/bookings.service.js';
import { TelegramPoller } from '../src/modules/telegram/telegram.poller.js';
import { TelegramService } from '../src/modules/telegram/telegram.service.js';
import { TUTOR_EXPLAIN_LANGS } from '../src/modules/tutors/tutors.service.js';
import { api, createTestApp, expectContract, FakeTelegram, lastCode, profile, sessionCookie, type TestApp } from './helpers.js';

/** Made up for the tests. */
const TOKEN = `1:${'t'.repeat(35)}`;
let t: TestApp;
beforeAll(async () => {
  t = await createTestApp({ PHONE_AUTH: 'off', SITE_URL: 'https://uilearn.kz', TELEGRAM_BOT_TOKEN: TOKEN });
});
afterAll(() => t.close());

const HOUR = 3600;
const V = '2026-12-01';
let n = 0;
async function person(name: string, uiLang: 'kk' | 'ru' = 'ru', app = t) {
  const c = api(app);
  const email = `tg${++n}@mail.kz`;
  const s = await c.post('/v1/auth/email/signup', { email, password: 'Tau-Samal-2026', profile: profile({ displayName: name, uiLang, explainLang: uiLang }) });
  const v = await c.post(`/v1/auth/challenges/${s.body.challengeId}/verify`, { code: lastCode(app.email, email) });
  const cookie = sessionCookie(v);
  return {
    email,
    chat: 1000 + n,
    userId: v.body.user.id as string,
    post: (p: string, b?: unknown) => c.post(p, b ?? {}, { cookie }),
    put: (p: string, b: unknown) => c.put(p, b, { cookie }),
    get: (p: string) => c.get(p, cookie),
    del: (p: string) => c.del(p, cookie),
  };
}
type P = Awaited<ReturnType<typeof person>>;
async function tutor(name: string) {
  const p = await person(name);
  await t.db.delete(userRoles).where(eq(userRoles.userId, p.userId));
  await t.db.insert(userRoles).values({ userId: p.userId, role: 'tutor' });
  await t.db.insert(tutorProfiles).values({
    userId: p.userId, status: 'approved', subscriptionPaidUntil: new Date('2100-01-01T00:00:00Z'),
    englishLevel: 'c1', specialties: ['ielts', 'toefl'], explainLanguages: ['kk', 'ru'], certificates: [{ name: 'CELTA', detail: '2021' }],
    kaspiPhone: '+77011234567', lessonPriceKzt: 7000,
  });
  await t.db.insert(tutorAvailabilityRules).values([1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ tutorId: p.userId, weekday, startMin: 0, endMin: 1440 })));
  return p;
}
const bot = (u: Omit<TgUpdate, 'update_id'>) => t.app.get(TelegramService).onUpdate({ update_id: 1, ...u });
const say = (chat: number, text: string, type = 'private', language_code = 'ru') => bot({ message: { message_id: 5, chat: { id: chat, type }, from: { language_code }, text } });
const press = (chat: number, data: string) => bot({ callback_query: { id: 'q', data, message: { message_id: 5, chat: { id: chat, type: 'private' } } } });
const code = async (p: P) => new URL((await p.post('/v1/me/telegram/link', { consentVersion: V })).body.url).searchParams.get('start')!;
const link = async (p: P) => say(p.chat, `/start ${await code(p)}`);
const mails = (p: P) => (t.email.sent as EmailMessage[]).filter((m) => m.to === p.email && !m.code);
const toChat = (p: P) => t.telegram.sent.filter((m) => m.chatId === String(p.chat));

describe('linking', () => {
  it('needs the current consent; the link works once; status follows the contract', async () => {
    const s = await person('Айгерим Серік', 'kk');
    const before = await s.get('/v1/me/telegram');
    expectContract(before, 'get', '/v1/me/telegram');
    expect(before.body).toMatchObject({ available: true, linked: false, consent: { version: V } });
    const old = await s.post('/v1/me/telegram/link', { consentVersion: '2020-01-01' });
    expect(old.body.error.code).toBe('consent_outdated');
    expectContract(old, 'post', '/v1/me/telegram/link');

    const res = await s.post('/v1/me/telegram/link', { consentVersion: V });
    expectContract(res, 'post', '/v1/me/telegram/link');
    expect(res.body.url).toMatch(/^https:\/\/t\.me\/uiLearn_bot\?start=[\w-]{32}$/); // Telegram allows 64 characters
    const start = new URL(res.body.url).searchParams.get('start')!;
    await say(s.chat, `/start ${start}`);
    expect(toChat(s)[0]!.text).toContain('Айгерим, Telegram қосылды');
    expect(toChat(s)[0]!.photo).toBe('https://uilearn.kz/brand/telegram-banner.png');
    expect(t.telegram.last.text).toContain('Бүгінгі сабақ саны: 0');
    expect((await s.get('/v1/me/telegram')).body.linked).toBe(true);

    await say(9999, `/start ${start}`); // someone else with the same link
    expect(t.telegram.last.text).toContain('ссылка уже не работает');
    expect(await t.db.select().from(telegramLinks).where(eq(telegramLinks.chatId, '9999'))).toHaveLength(0);
  });

  it('an expired link is refused; strangers and groups see nothing personal', async () => {
    const s = await person('Дана');
    const c = await code(s);
    t.clock.advance(11 * 60);
    await say(s.chat, `/start ${c}`);
    expect(t.telegram.last.text).toContain('уже не работает');
    await say(s.chat, '/profile');
    expect(t.telegram.last.text).toContain('Это бот UiLearn');
    expect(t.telegram.last.keyboard[0]![0]!.url).toBe('https://uilearn.kz/ru/app/settings?tab=notifications');
    await link(s);
    const count = t.telegram.sent.length;
    await say(s.chat, '/profile', 'group');
    expect(t.telegram.sent).toHaveLength(count);
  });

  it('one Telegram belongs to one account: the newest link wins', async () => {
    const a = await person('Анна');
    const b = await person('Бота');
    await link(a);
    await say(a.chat, `/start ${await code(b)}`);
    expect((await a.get('/v1/me/telegram')).body.linked).toBe(false);
    expect((await b.get('/v1/me/telegram')).body.linked).toBe(true);
  });

  it('disconnects from the site, from the bot and by withdrawing the consent', async () => {
    const s = await person('Дана');
    const linked = async () => (await s.get('/v1/me/telegram')).body.linked as boolean;
    const consent = async () => (await s.get('/v1/me/consents')).body.items.find((x: { kind: string }) => x.kind === 'telegram_link').granted;
    await link(s);
    const res = await s.del('/v1/me/telegram');
    expect(res.status).toBe(204);
    expectContract(res, 'delete', '/v1/me/telegram');
    expect([await linked(), await consent()]).toEqual([false, false]);
    await link(s);
    await press(s.chat, 'stop');
    expect(await linked()).toBe(true); // asks first
    await press(s.chat, 'stop!');
    expect([await linked(), await consent()]).toEqual([false, false]);
    await link(s);
    await s.post('/v1/me/consents', { documents: [{ kind: 'telegram_link', version: V, granted: false }] });
    expect(await linked()).toBe(false);
  });

  it('without a token the bot is off', async () => {
    const off = await createTestApp({ PHONE_AUTH: 'off' }, { telegram: false });
    const s = await person('Дана', 'ru', off);
    expect((await s.get('/v1/me/telegram')).body.available).toBe(false);
    const res = await s.post('/v1/me/telegram/link', { consentVersion: V });
    expect(res.status).toBe(503);
    expectContract(res, 'post', '/v1/me/telegram/link');
    await off.close();
  });
});

describe('profile cards', () => {
  it('teacher: first name, English level, subjects, languages, certificates; no surname, price or Kaspi', async () => {
    const tu = await tutor('Асель Нурланова');
    await link(tu);
    await say(tu.chat, '/profile');
    const { text, keyboard } = t.telegram.last;
    expect(text).toBe('Асель · преподаватель\nУровень английского: C1\nЧему учит: IELTS, TOEFL\nОбъясняет на: казахский, русский\nСертификаты (со слов преподавателя):\n• CELTA — 2021');
    expect(keyboard[0]![0]!.url).toBe('https://uilearn.kz/ru/app/lessons/profile');
  });

  it('student: first name, level, explanation language, spoken languages saved on the site', async () => {
    const s = await person('Дана Ким');
    const empty = await s.get('/v1/me/languages');
    expectContract(empty, 'get', '/v1/me/languages');
    expect(empty.body).toEqual({ explainLang: 'ru', spokenLanguages: [] });
    await link(s);
    await press(s.chat, 'profile');
    expect(t.telegram.last.text).toContain('пока не определён');
    const saved = await s.put('/v1/me/languages', { explainLang: 'kk', spokenLanguages: ['kk', 'ru'] });
    expectContract(saved, 'put', '/v1/me/languages');
    await s.put('/v1/me/onboarding', { startFrom: 'beginner' });
    await press(s.chat, 'profile');
    expect(t.telegram.last.text).toBe('Дана · ученик\nУровень английского: A1\nОбъяснять уроки на: казахский\nГоворит на: казахский, русский');
    expect((await s.put('/v1/me/languages', { explainLang: 'kk', spokenLanguages: ['kk', 'kk'] })).status).toBe(400);
    const tu = await tutor('Ерлан');
    expect((await tu.get('/v1/me/languages')).status).toBe(403);
    expect([...SPOKEN_LANGS]).toEqual([...TUTOR_EXPLAIN_LANGS]);
  });

  it('an account waiting for deletion shows nothing, and the chat is erased with it', async () => {
    const s = await person('Дана');
    await link(s);
    await t.db.update(users).set({ status: 'deleting', deletionScheduledAt: t.clock.now() }).where(eq(users.id, s.userId));
    await say(s.chat, '/profile');
    expect(t.telegram.last.text).toContain('Это бот UiLearn');
    await runJobs(t.app);
    expect(await t.db.select().from(telegramLinks).where(eq(telegramLinks.userId, s.userId))).toHaveLength(0);
  });
});

describe('lesson messages', () => {
  it('go to Telegram instead of email, with a button into the lesson; email when switched off, blocked or failing', async () => {
    const tu = await tutor('Данияр Серікұлы');
    const s = await person('Дана');
    await link(s);
    const book = async (days: number) => {
      const startsAt = new Date(t.clock.now().getTime() + days * 24 * HOUR * 1000);
      startsAt.setUTCHours(14, 0, 0, 0);
      const r = await s.post('/v1/bookings', { tutorId: tu.userId, startsAt: startsAt.toISOString() });
      expect(r.status).toBe(201);
      await runJobs(t.app);
      return r.body.id as string;
    };
    const mailCount = mails(s).length;
    const id = await book(3);
    const m = toChat(s).at(-1)!;
    expect(m.text).toMatch(/^Урок записан\n.*14:00|19:00–.*\nПреподаватель: Данияр/s);
    expect(m.text).not.toMatch(/Серікұлы|https?:/);
    expect(m.keyboard).toEqual([[{
      text: 'Войти на урок', style: 'primary', url: `https://uilearn.kz/ru/app/room/${id}/check`,
      loginUrl: `https://uilearn.kz/api/v1/telegram/enter?lesson=${id}&as=student&lang=ru`,
    }]]);
    expect(mails(s)).toHaveLength(mailCount);
    expect(mails(tu).some((x) => x.subject.includes('новый урок'))).toBe(true); // not linked: email
    const [row] = await t.db.select().from(notifications).where(eq(notifications.dedupeKey, `booking_confirmed:${id}`));
    expect(row).toMatchObject({ channel: 'telegram', status: 'sent' });

    await say(s.chat, '/lessons');
    expect(t.telegram.last.text).toContain('19:00 · Данияр');
    expect(t.telegram.last.keyboard[0]![0]!.url).toContain(`/ru/app/room/${id}/check`);

    // The tutor's own words stay out of Telegram.
    await tu.post(`/v1/bookings/${id}/cancel`, { reason: 'Позвоните мне' });
    await runJobs(t.app);
    expect(toChat(s).at(-1)!.text).toContain('отменил(а) урок');
    expect(toChat(s).at(-1)!.text).not.toContain('Позвоните');

    await press(s.chat, 'notify'); // off
    await book(4);
    expect(mails(s)).toHaveLength(mailCount + 1);
    await press(s.chat, 'notify'); // on

    t.telegram.fail = new TelegramError(500, 'down');
    await book(5);
    expect(mails(s)).toHaveLength(mailCount + 2);
    expect((await s.get('/v1/me/telegram')).body.blocked).toBe(false);

    t.telegram.fail = new TelegramError(403, 'bot was blocked by the user');
    await book(6);
    expect(mails(s)).toHaveLength(mailCount + 3);
    expect((await s.get('/v1/me/telegram')).body.blocked).toBe(true);
    t.telegram.fail = null;
    await say(s.chat, '/menu'); // unblocked and wrote again
    expect((await s.get('/v1/me/telegram')).body.blocked).toBe(false);
  });
});

describe('lesson desk', () => {
  const at = (days: number, utcHour: number) => {
    const d = new Date(t.clock.now().getTime() + days * 24 * HOUR * 1000);
    d.setUTCHours(utcHour, 0, 0, 0);
    return d;
  };
  const book = async (s: P, tu: P, start: Date) => {
    const r = await s.post('/v1/bookings', { tutorId: tu.userId, startsAt: start.toISOString() });
    expect(r.status).toBe(201);
    return r.body.id as string;
  };
  const buttons = () => t.telegram.last.keyboard.flat();
  const datas = () => buttons().map((b) => b.data ?? '');
  const find = (prefix: string) => datas().find((d) => d.startsWith(prefix))!;
  /** The tutor walks the menu: student → first day → last time of that day. Returns the pressed button. */
  const suggest = async (tu: P, s: P) => {
    await press(tu.chat, `od:${s.userId}`);
    await press(tu.chat, find(`of:${s.userId}`));
    const time = datas().filter((d) => d.startsWith('os:')).at(-1)!;
    await press(tu.chat, time);
    return time;
  };
  const upcoming = async (p: P) => (await p.get('/v1/bookings?when=upcoming')).body.items as { id: string; startsAt: string }[];
  async function pair() {
    const tu = await tutor('Данияр Серікұлы');
    const s = await person('Дана Ким');
    await link(tu);
    await link(s);
    const id = await book(s, tu, at(3, 14));
    await runJobs(t.app); // the booking messages go first
    return { tu, s, id };
  }

  it('menus follow the role; every lesson has its own way in; buttons fit Telegram', async () => {
    const { tu, s, id } = await pair();
    const second = await book(s, tu, at(4, 14));
    await say(tu.chat, '/menu');
    expect(datas()).toEqual(expect.arrayContaining(['today', 'week', 'students', 'offer', 'off']));
    await say(s.chat, '/menu');
    expect(datas()).not.toEqual(expect.arrayContaining(['students']));
    for (const [p, room] of [[tu, (x: string) => `/ru/tutor/room/${x}`], [s, (x: string) => `/ru/app/room/${x}/check`]] as const) {
      await press(p.chat, 'week');
      expect(buttons().filter((b) => b.url?.includes('/room/')).map((b) => b.url)).toEqual([id, second].map((x) => `https://uilearn.kz${room(x)}`));
      expect(t.telegram.last.text).not.toMatch(/Серікұлы|Ким/);
    }
    await press(tu.chat, 'today');
    expect(t.telegram.last.text).toContain('Сегодня уроков больше нет');
    // A student pressing a tutor's button (the button text comes from Telegram, so it can be anything).
    for (const d of ['students', 'off', `st:${s.userId}`, `od:${s.userId}`]) {
      await press(s.chat, d);
      expect(t.telegram.last.text).toContain('Не получилось');
    }
    for (const m of [...toChat(tu), ...toChat(s)]) for (const b of m.keyboard.flat()) expect(Buffer.byteLength(b.data ?? '')).toBeLessThanOrEqual(64);
  });

  it('messages: student → tutor and back through the bot, first names only, contacts refused, nothing saved', async () => {
    const { tu, s } = await pair();
    await say(s.chat, '/write');
    expect(datas()).toContain(`w:${tu.userId}`);
    await press(s.chat, `w:${tu.userId}`);
    expect(t.telegram.last.text).toContain('Данияр');
    await say(s.chat, 'Мой номер 8 701 123 45 67');
    expect(t.telegram.last).toMatchObject({ chatId: String(s.chat) });
    expect(t.telegram.last.text).toContain('Телефоны, почту');
    await say(s.chat, 'Можно <b>завтра</b> начать с диалога?');
    expect(t.telegram.last.text).toContain('Отправлено: Данияр');
    const got = toChat(tu).at(-1)!;
    expect(got.text).toBe('Сообщение от ученика: Дана\nМожно <b>завтра</b> начать с диалога?'); // as typed: escaped, not bold
    expect(got.keyboard.flat()).toEqual([expect.objectContaining({ text: 'Ответить', data: `w:${s.userId}` })]);
    // One press, one message: the next text is not sent to anybody.
    const count = toChat(tu).length;
    await say(s.chat, 'ещё текст');
    expect(toChat(tu)).toHaveLength(count);
    // The answer goes back; the message being answered is not changed.
    const edits = toChat(tu).length;
    await press(tu.chat, `w:${s.userId}`);
    expect(toChat(tu)).toHaveLength(edits + 1);
    await say(tu.chat, 'Да, начнём с диалога');
    expect(toChat(s).at(-1)!.text).toContain('Сообщение от преподавателя: Данияр');

    // Another button or «Не писать» = changed their mind.
    await press(s.chat, `w:${tu.userId}`);
    await press(s.chat, 'week');
    const after = toChat(tu).length;
    await say(s.chat, 'не туда');
    expect(toChat(tu)).toHaveLength(after);
    // Only people with a shared lesson; and only while the other person gets Telegram messages.
    const stranger = await person('Арман');
    await link(stranger);
    await press(stranger.chat, `w:${tu.userId}`);
    expect(t.telegram.last.text).toContain('Не получилось');
    await say(stranger.chat, '/write');
    expect(t.telegram.last.text).toContain('с которым у вас есть или был урок');
    await tu.del('/v1/me/telegram');
    await press(s.chat, `w:${tu.userId}`);
    expect(t.telegram.last.text).toContain('сейчас не получает сообщения');
  });

  it('students: first name, lessons; the level only when the student connected Telegram', async () => {
    const { tu, s } = await pair();
    const quiet = await person('Олжас Бек');
    await book(quiet, tu, at(5, 14));
    await press(tu.chat, 'students');
    expect(t.telegram.last.text).toContain('Ваши ученики: 2');
    expect(datas()).toEqual(expect.arrayContaining([`st:${s.userId}`, `st:${quiet.userId}`]));
    await press(tu.chat, `st:${s.userId}`);
    expect(t.telegram.last.text).toContain('Уровень английского');
    expect(t.telegram.last.text).toContain('Уроков с вами: 1');
    expect(t.telegram.last.text).not.toContain('Ким');
    await press(tu.chat, `st:${quiet.userId}`);
    expect(t.telegram.last.text).toContain('Олжас · ученик');
    expect(t.telegram.last.text).not.toContain('Уровень английского');
    // Someone else's student, and nonsense.
    const other = await tutor('Ерлан');
    await link(other);
    for (const d of [`st:${s.userId}`, `od:${s.userId}`, `os:${s.userId}:abc`, 'st:nope', 'ow:nope', 'l:nope']) {
      await press(other.chat, d);
      expect(t.telegram.last.text).toContain('Не получилось');
    }
  });

  it('suggest → accept: nothing is booked before the yes, one lesson after it', async () => {
    const { tu, s } = await pair();
    const time = await suggest(tu, s);
    expect(t.telegram.last.text).toMatch(/Предложение отправлено\n.*\n.*\nУченик: Дана/);
    await press(tu.chat, time); // pressed twice: still one suggestion
    expect(await upcoming(s)).toHaveLength(1);
    const list = await s.get('/v1/lesson-offers');
    expectContract(list, 'get', '/v1/lesson-offers');
    expect(list.body.items).toHaveLength(1);
    expect(list.body.items[0].tutor.displayName).toBe('Данияр');
    const offerId = list.body.items[0].id as string;

    await runJobs(t.app);
    const m = toChat(s).at(-1)!;
    expect(m.text).toContain('Данияр предлагает урок');
    expect(m.text).not.toMatch(/https?:|Серікұлы/);
    expect(m.keyboard.flat().map((b) => b.data)).toEqual([`oa:${offerId}`, `on:${offerId}`]);

    const stranger = await person('Чужой');
    await link(stranger);
    await press(stranger.chat, `oa:${offerId}`);
    await press(tu.chat, `oa:${offerId}`); // the tutor cannot accept for the student
    expect(await upcoming(s)).toHaveLength(1);

    await press(s.chat, `oa:${offerId}`);
    expect(t.telegram.last).toMatchObject({ effect: 'confetti', edited: false });
    expect(t.telegram.removed.at(-1)).toEqual({ chatId: String(s.chat), messageId: 5 }); // the pressed message
    expect(t.telegram.last.text).toContain('Урок записан');
    await press(s.chat, `oa:${offerId}`);
    expect(t.telegram.last.text).toContain('Урок записан');
    const lessons = await upcoming(s);
    expect(lessons).toHaveLength(2);
    expect(lessons.map((l) => l.startsAt)).toContain(list.body.items[0].startsAt);
    await runJobs(t.app);
    expect(toChat(tu).at(-1)!.text).toMatch(/Дана/);
  });

  it('decline tells the tutor; withdrawn, late and taken suggestions cannot be accepted', async () => {
    const { tu, s } = await pair();
    const offers = async () => (await s.get('/v1/lesson-offers')).body.items as { id: string; startsAt: string }[];
    await suggest(tu, s);
    const first = (await offers())[0]!.id;
    await press(s.chat, `on:${first}`);
    await runJobs(t.app);
    expect(toChat(tu).at(-1)!.text).toContain('Дана: предложение отклонено');
    expect(toChat(tu).at(-1)!.keyboard[0]![0]!.data).toBe(`od:${s.userId}`);

    await suggest(tu, s);
    const count = toChat(s).length; // the suggestion itself went out at once
    const withdrawn = (await offers())[0]!.id;
    await press(tu.chat, find('ow:'));
    await runJobs(t.app);
    expect(toChat(s)).toHaveLength(count);
    await press(s.chat, `oa:${withdrawn}`);
    expect(t.telegram.last.text).toContain('уже неактивно');

    await suggest(tu, s);
    const taken = (await offers())[0]!;
    await book(await person('Быстрый'), tu, new Date(taken.startsAt));
    await press(s.chat, `oa:${taken.id}`);
    expect(t.telegram.last.text).toContain('Это время уже занято');
    expect(await offers()).toHaveLength(0);

    await suggest(tu, s);
    const late = (await offers())[0]!.id;
    t.clock.advance(25 * HOUR);
    const res = await s.post(`/v1/lesson-offers/${late}/accept`);
    expect(res.body.error.code).toBe('offer_closed');
    expectContract(res, 'post', '/v1/lesson-offers/{offerId}/accept');
    expect(await upcoming(s)).toHaveLength(1);
  });

  it('without Telegram the student gets an email and answers on the site; an unpaid tutor cannot suggest', async () => {
    const tu = await tutor('Данияр');
    const s = await person('Дана');
    await link(tu);
    await book(s, tu, at(3, 14));
    await runJobs(t.app); // the booking messages go first
    await suggest(tu, s);
    await runJobs(t.app);
    expect(mails(s).at(-1)!.subject).toContain('Данияр предлагает урок');
    expect(mails(s).at(-1)!.text).toContain('/ru/app/lessons');
    const id = (await s.get('/v1/lesson-offers')).body.items[0].id;
    const no = await s.post(`/v1/lesson-offers/${id}/decline`);
    expectContract(no, 'post', '/v1/lesson-offers/{offerId}/decline');
    await suggest(tu, s);
    const yes = await s.post(`/v1/lesson-offers/${(await s.get('/v1/lesson-offers')).body.items[0].id}/accept`);
    expect(yes.status).toBe(200);
    expectContract(yes, 'post', '/v1/lesson-offers/{offerId}/accept');
    await t.db.update(tutorProfiles).set({ subscriptionPaidUntil: new Date('2020-01-01') }).where(eq(tutorProfiles.userId, tu.userId));
    await press(tu.chat, `od:${s.userId}`);
    expect(t.telegram.last.text).toContain('не могут записаться');
  });

  it('cancelling asks first and tells the other person', async () => {
    const { tu, s, id } = await pair();
    await runJobs(t.app);
    await press(tu.chat, `c:${id}`);
    expect(t.telegram.last.text).toContain('Отменить урок');
    expect(await upcoming(s)).toHaveLength(1);
    const other = await person('Чужой');
    await link(other);
    await press(other.chat, `c!:${id}`);
    expect(await upcoming(s)).toHaveLength(1);
    await press(tu.chat, `c!:${id}`);
    expect(t.telegram.last.text).toContain('отменён');
    expect(await upcoming(s)).toHaveLength(0);
    await runJobs(t.app);
    expect(toChat(s).at(-1)!.text).toContain('отменил(а) урок');
    await press(tu.chat, `c!:${id}`);
    expect(t.telegram.last.text).toContain('уже нельзя отменить');
  });

  it('days off: one press closes the day for students, another opens it; booked lessons stay', async () => {
    const { tu, s } = await pair();
    const day = new Date(at(3, 14).getTime() + 5 * HOUR * 1000).toISOString().slice(0, 10);
    const free = async () => (await s.get(`/v1/tutors/${tu.userId}/slots?from=${day}&days=1`)).body.slots.length as number;
    expect(await free()).toBeGreaterThan(0);
    await press(tu.chat, `off:${day.replaceAll('-', '')}`);
    expect(t.telegram.last.text).toContain('выходной');
    expect(t.telegram.last.text).toContain('в этот день остались: 1');
    expect(await free()).toBe(0);
    expect(await upcoming(s)).toHaveLength(1);
    await press(tu.chat, `off:${day.replaceAll('-', '')}`);
    expect(t.telegram.last.text).toContain('снова открыт');
    expect(await free()).toBeGreaterThan(0);
  });
});

describe('around the lesson', () => {
  const start = async (names: [string, string] = ['Данияр Серікұлы', 'Дана Ким']) => {
    const tu = await tutor(names[0]);
    const s = await person(names[1]);
    await link(tu);
    await link(s);
    const day = new Date(t.clock.now().getTime() + 3 * 24 * HOUR * 1000);
    day.setUTCHours(14, 0, 0, 0);
    const r = await s.post('/v1/bookings', { tutorId: tu.userId, startsAt: day.toISOString() });
    expect(r.status).toBe(201);
    await runJobs(t.app);
    return { tu, s, id: r.body.id as string, startsAt: day };
  };
  const goTo = (d: Date, min: number) => t.clock.advance((d.getTime() + min * 60_000 - t.clock.now().getTime()) / 1000);
  const row = async (id: string) => (await t.db.select().from(bookings).where(eq(bookings.id, id)))[0]!;
  const join = async (id: string, who: P) =>
    t.app.get(BookingsService).onRoomEvent({ type: 'participant_joined', roomName: (await row(id)).roomName!, identity: who.userId, at: t.clock.now() });
  const datas = (p: P) => toChat(p).at(-1)!.keyboard.flat().map((b) => b.data ?? '');
  const tracked = (p: P) => t.db.select().from(telegramLessonMessages).where(eq(telegramLessonMessages.userId, p.userId));

  it('one message per lesson: each new one replaces the last; «Буду» reaches the tutor', async () => {
    const { tu, s, id, startsAt } = await start();
    const first = toChat(s).at(-1)!;
    goTo(startsAt, -23 * 60);
    await runJobs(t.app);
    const reminder = toChat(s).at(-1)!;
    expect(reminder.text).toContain('Напоминание об уроке');
    expect(reminder.html).toMatch(/<tg-time unix="\d+" format="r">/);
    expect(t.telegram.removed).toContainEqual({ chatId: String(s.chat), messageId: first.id });
    expect(datas(s)).toEqual(['', `y:${id}`, `n:${id}`]);
    expect(datas(tu)).not.toContain(`y:${id}`);
    await press(tu.chat, `y:${id}`); // only the student confirms
    expect((await row(id)).studentConfirmedAt).toBeNull();
    await press(s.chat, `y:${id}`);
    expect(t.telegram.last.text).toContain('Вы подтвердили');
    expect(datas(s)).toEqual(['']);
    await press(tu.chat, 'week');
    expect(t.telegram.last.text).toContain('19:00 · Дана · будет');
    goTo(startsAt, -55);
    await runJobs(t.app);
    expect(toChat(tu).at(-1)!.text).toContain('Ученик подтвердил');
    goTo(startsAt, -9);
    await runJobs(t.app);
    expect(toChat(s).at(-1)!.text).toContain('Комната открыта');
    expect(toChat(s).at(-1)!.keyboard[0]![0]!.style).toBe('success');
    expect(await tracked(s)).toHaveLength(1);
  });

  it('«Не смогу» asks first; the tutor hears and can offer another time; a refused deletion only takes the buttons away', async () => {
    const { tu, s, id, startsAt } = await start();
    goTo(startsAt, -23 * 60);
    await runJobs(t.app);
    await press(s.chat, `n:${id}`);
    expect(t.telegram.last.text).toContain('Не получается прийти?');
    expect((await row(id)).status).toBe('booked');
    t.telegram.removeFails = true;
    await press(s.chat, `c!:${id}`);
    await runJobs(t.app);
    t.telegram.removeFails = false;
    const m = toChat(tu).filter((x) => !x.edited).at(-1)!;
    expect(m.text).toContain('Дана отменил(а) урок');
    expect(m.keyboard[0]![0]!.data).toBe(`od:${s.userId}`);
    expect(toChat(tu).at(-1)).toMatchObject({ edited: true, keyboard: [] });
  });

  it('«Опоздаю» tells the other person at once: not too early, not from strangers, not from inside the room', async () => {
    const { tu, s, id, startsAt } = await start();
    const count = toChat(tu).length;
    await press(s.chat, `lt:${id}:5`); // three days before
    expect(t.telegram.last.text).toContain('Вы уже в комнате, или урок закончился');
    goTo(startsAt, -8);
    await runJobs(t.app);
    const before = toChat(tu).length;
    expect(before).toBeGreaterThan(count);
    expect(datas(s)).toEqual(['', `lt:${id}:5`, `lt:${id}:10`]);
    const stranger = await person('Чужой');
    await link(stranger);
    await press(stranger.chat, `lt:${id}:5`);
    await press(s.chat, `lt:${id}:500`);
    expect(toChat(tu)).toHaveLength(before);
    await press(s.chat, `lt:${id}:5`);
    expect(t.telegram.last.text).toContain('вы опоздаете на 5 минут');
    expect(toChat(tu).at(-1)!.text).toContain('Дана: опоздание на 5 минут');
    await press(s.chat, `lt:${id}:5`); // twice: told once
    expect(toChat(tu)).toHaveLength(before + 1);
    await join(id, s);
    await press(s.chat, `lt:${id}:10`);
    expect(t.telegram.last.text).toContain('Вы уже в комнате, или урок закончился');
  });

  it('«уже в комнате» goes once, only to the one who is not there', async () => {
    const { tu, s, id, startsAt } = await start();
    goTo(startsAt, -2);
    await runJobs(t.app);
    const [a, b] = [toChat(s).length, toChat(tu).length];
    await join(id, tu);
    await join(id, tu); // the connection dropped and came back
    expect(toChat(s)).toHaveLength(a + 1);
    expect(toChat(s).at(-1)!.text).toContain('Данияр уже в комнате');
    expect(toChat(s).at(-1)!.keyboard[0]![0]!.style).toBe('success');
    await join(id, s);
    expect(toChat(tu)).toHaveLength(b);
  });

  it('after the lesson: stars for the student, next week for the tutor; no such emails without Telegram', async () => {
    const { tu, s, id, startsAt } = await start();
    goTo(startsAt, 0);
    await join(id, tu);
    await join(id, s);
    await press(s.chat, `r:${id}:5`); // not finished yet
    expect(t.telegram.last.text).toContain('уже нельзя оценить');
    goTo(new Date((await row(id)).endsAt), 11);
    await runJobs(t.app);
    await runJobs(t.app);
    const next = toChat(tu).at(-1)!;
    expect(next.text).toContain('Предложить следующий урок?');
    t.clock.advance(16 * 60);
    const mailCount = mails(s).length;
    await runJobs(t.app);
    expect(toChat(s).at(-1)!.text).toContain('Как прошёл урок?');
    expect(datas(s).slice(0, 5)).toEqual([1, 2, 3, 4, 5].map((x) => `r:${id}:${x}`));
    expect(mails(s)).toHaveLength(mailCount);
    for (const bad of [`r:${id}:6`, `r:${id}:x`]) {
      await press(s.chat, bad);
      expect(t.telegram.last.text).toContain('уже нельзя оценить');
    }
    await s.put(`/v1/bookings/${id}/rating`, { stars: 3, tags: [], comment: 'Спасибо за урок' });
    await press(s.chat, `r:${id}:4`);
    expect(t.telegram.last.text).toContain('★★★★☆');
    const [rating] = await t.db.select().from(lessonRatings).where(eq(lessonRatings.bookingId, id));
    expect(rating).toMatchObject({ stars: 4, comment: 'Спасибо за урок' });
    expect(next.keyboard[0]![0]!.data).toMatch(new RegExp(`^os:${s.userId}:`));
    await press(tu.chat, next.keyboard[0]![0]!.data!);
    const offer = (await s.get('/v1/lesson-offers')).body.items[0];
    expect(new Date(offer.startsAt).getTime()).toBe(startsAt.getTime() + 7 * 24 * HOUR * 1000);
  });

  it('names are shown as typed and never break a message', async () => {
    const { tu, s, id, startsAt } = await start(['<b>Тут&amp;', '</blockquote><a>&']);
    for (const p of [tu, s]) for (const d of ['menu', 'today', 'week', 'profile', 'settings', `l:${id}`, `c:${id}`, 'students', `st:${s.userId}`, `od:${s.userId}`]) await press(p.chat, d);
    goTo(startsAt, -9);
    await runJobs(t.app);
    await press(s.chat, `lt:${id}:10`);
    await join(id, s);
    expect(toChat(tu).at(-1)!.text).toContain('</blockquote><a>& уже в комнате');
    expect(await t.db.select().from(notifications).where(eq(notifications.status, 'failed'))).toHaveLength(0);
  });

  describe('the button signs the person in', () => {
    const sign = (id: number, over: Record<string, string> = {}, token = TOKEN) => {
      const q: Record<string, string> = { id: String(id), first_name: 'Дана', auth_date: String(Math.floor(t.clock.now().getTime() / 1000)), ...over };
      const lines = Object.keys(q).sort().map((k) => `${k}=${q[k]}`).join('\n');
      return { ...q, hash: createHmac('sha256', createHash('sha256').update(token).digest()).update(lines).digest('hex') };
    };
    const open = (lesson: string, q: Record<string, string> = {}, cookie = '') =>
      request(t.app.getHttpServer()).get('/v1/telegram/enter').query({ lesson, as: 'student', lang: 'ru', ...q }).set('Cookie', cookie).redirects(0);
    const signedIn = (r: request.Response) => String(r.headers['set-cookie'] ?? '').includes('lso_session=');

    it('works once, for the people of the lesson; everyone else just gets the room page', async () => {
      const { tu, s, id, startsAt } = await start();
      const good = sign(s.chat);
      const res = await open(id, good);
      expect(res.status).toBe(302);
      expect(res.headers.location).toBe(`https://uilearn.kz/ru/app/room/${id}/check`);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.headers['referrer-policy']).toBe('no-referrer');
      const me = await api(t).get('/v1/me', sessionCookie(res));
      expect(me.body.user?.id ?? me.body.id).toBe(s.userId);

      const stranger = await person('Чужой');
      await link(stranger);
      const no = {
        repeated: good,
        'no proof (a forwarded link)': {},
        'changed person': { ...sign(s.chat), id: String(tu.chat) },
        'another bot': sign(s.chat, {}, `2:${'x'.repeat(35)}`),
        old: sign(s.chat, { auth_date: String(Math.floor(t.clock.now().getTime() / 1000) - 600) }),
        'from the future': sign(s.chat, { auth_date: String(Math.floor(t.clock.now().getTime() / 1000) + 600) }),
        'not a date': sign(s.chat, { auth_date: 'x' }),
        'not linked': sign(777777),
        'not their lesson': sign(stranger.chat),
      };
      for (const [why, q] of Object.entries(no)) {
        const r = await open(id, q);
        expect([why, r.status, r.headers.location, signedIn(r)]).toEqual([why, 302, `https://uilearn.kz/ru/app/room/${id}/check`, false]);
      }
      // Someone is signed in on this device already: they stay.
      expect(signedIn(await open(id, sign(tu.chat), sessionCookie(res)))).toBe(false);
      // Broken or hostile addresses stay on our site.
      for (const q of [{ lesson: '//evil.example' }, { as: '../../x' }, { lang: 'en' }] as Record<string, string>[]) expect((await open(id, q)).headers.location).toBe('https://uilearn.kz/ru/app/lessons');

      await t.db.insert(userRoles).values({ userId: tu.userId, role: 'admin' });
      expect(signedIn(await open(id, sign(tu.chat, { username: 'a' })))).toBe(false); // staff never
      await t.db.delete(userRoles).where(eq(userRoles.role, 'admin'));
      expect(signedIn(await open(id, sign(tu.chat, { username: 'b' })))).toBe(true);
      goTo(startsAt, 24 * 60);
      expect(signedIn(await open(id, sign(s.chat)))).toBe(false); // the lesson is over
    });

    it('stops with the Telegram link, and after too many tries', async () => {
      const { s, id } = await start();
      await s.del('/v1/me/telegram');
      expect(signedIn(await open(id, sign(s.chat)))).toBe(false);
      await link(s);
      for (let i = 0; i < 70; i++) await open(id, { hash: '0'.repeat(64) });
      const r = await open(id, sign(s.chat));
      expect([r.status, signedIn(r)]).toEqual([302, false]);
    });
  });
});

describe('talking to Telegram', () => {
  it('sends plainly what Telegram refuses: the animation, the sign-in button, the picture', async () => {
    const calls: { method: string; body: Record<string, any> }[] = [];
    const real = globalThis.fetch;
    globalThis.fetch = (async (url: string, init: { body: string }) => {
      const method = String(url).split('/').pop()!;
      const body = JSON.parse(init.body);
      calls.push({ method, body });
      const login = JSON.stringify(body).includes('login_url');
      const why = method === 'sendPhoto' ? 'failed to get HTTP URL content' : body.message_effect_id ? 'EFFECT_ID_INVALID' : login ? 'BOT_DOMAIN_INVALID' : null;
      return new Response(JSON.stringify(why ? { ok: false, error_code: 400, description: `Bad Request: ${why}` } : { ok: true, result: { message_id: 9 } }), { status: why ? 400 : 200 });
    }) as never;
    try {
      const c = new HttpTelegramClient(TOKEN);
      const kb = [[{ text: 'Войти', url: 'https://a.kz/room', loginUrl: 'https://a.kz/enter', style: 'success' as const }]];
      expect(await c.send('1', '<b>x</b>', kb, { effect: 'confetti', photo: 'https://a.kz/p.png' })).toBe(9);
      expect(calls.at(-1)!.body).toMatchObject({ parse_mode: 'HTML', reply_markup: { inline_keyboard: [[{ text: 'Войти', style: 'success', url: 'https://a.kz/room' }]] } });
      expect(calls.at(-1)!.body.message_effect_id).toBeUndefined();
      const n = calls.length;
      await c.send('1', 'x', kb); // remembers that the domain is not set
      expect(calls).toHaveLength(n + 1);
    } finally {
      globalThis.fetch = real;
    }
  });
});

it('the poller moves past a message that fails, waits out an outage, and stops', async () => {
  const seen: number[] = [];
  const offsets: number[] = [];
  let call = 0;
  class Client extends FakeTelegram {
    override async updates(offset = 0, _timeout = 0, signal?: AbortSignal): Promise<never[]> {
      offsets.push(offset);
      call += 1;
      if (call === 1) return [{ update_id: 7 }, { update_id: 8 }] as never[];
      if (call === 2) throw new TelegramError(502, 'Bad Gateway');
      return new Promise((_, reject) => signal!.addEventListener('abort', () => reject(new Error('stopped'))));
    }
  }
  const poller = new TelegramPoller(new Client(), async (u) => {
    seen.push(u.update_id);
    if (u.update_id === 7) throw new Error('bad message');
  }, 1);
  poller.start();
  await expect.poll(() => call).toBe(3);
  await poller.stop();
  expect(seen).toEqual([7, 8]);
  expect(offsets).toEqual([0, 9, 9]);
});
