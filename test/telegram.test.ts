import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { notifications, telegramLinks, tutorAvailabilityRules, tutorProfiles, userRoles, users } from '../src/infra/db/schema.js';
import type { EmailMessage } from '../src/infra/messaging/senders.js';
import { TelegramError, type TgUpdate } from '../src/infra/telegram/telegram-client.js';
import { runJobs } from '../src/jobs/run-jobs.js';
import { SPOKEN_LANGS } from '../src/modules/onboarding/onboarding.schemas.js';
import { TelegramPoller } from '../src/modules/telegram/telegram.poller.js';
import { TelegramService } from '../src/modules/telegram/telegram.service.js';
import { TUTOR_EXPLAIN_LANGS } from '../src/modules/tutors/tutors.service.js';
import { api, createTestApp, expectContract, FakeTelegram, lastCode, profile, sessionCookie, type TestApp } from './helpers.js';

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp({ PHONE_AUTH: 'off', SITE_URL: 'https://uilearn.kz' });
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
    expect(toChat(s)[0]!.text).toContain('Айгерим, Telegram UiLearn-ге қосылды');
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
    expect(text).toBe('👤 Асель · преподаватель\n\nУровень английского: C1\nЧему учит: IELTS, TOEFL\nОбъясняет на: казахский, русский\nСертификаты (со слов преподавателя):\n• CELTA — 2021');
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
    expect(t.telegram.last.text).toBe('👤 Дана · ученик\n\nУровень английского: A1\nОбъяснять уроки на: казахский\nГоворит на: казахский, русский');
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
    expect(m.text).toContain('Урок с преподавателем Данияр');
    expect(m.text).not.toMatch(/Серікұлы|https?:/);
    expect(m.keyboard).toEqual([[{ text: 'Войти на урок', url: `https://uilearn.kz/ru/app/room/${id}/check` }]]);
    expect(mails(s)).toHaveLength(mailCount);
    expect(mails(tu).some((x) => x.subject.includes('новый урок'))).toBe(true); // not linked: email
    const [row] = await t.db.select().from(notifications).where(eq(notifications.dedupeKey, `booking_confirmed:${id}`));
    expect(row).toMatchObject({ channel: 'telegram', status: 'sent' });

    await say(s.chat, '/lessons');
    expect(t.telegram.last.text).toContain('— Данияр');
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
