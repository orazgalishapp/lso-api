import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { consentDocuments, studentPlanOrders, userRoles, users } from '../src/infra/db/schema.js';
import type { EmailMessage } from '../src/infra/messaging/senders.js';
import { runJobs } from '../src/jobs/run-jobs.js';
import { AiGatewayService } from '../src/modules/ai/ai-gateway.service.js';
import type { AiProvider } from '../src/modules/ai/ai-provider.js';
import { api, createTestApp, expectContract, lastCode, profile, sessionCookie, type TestApp } from './helpers.js';

/** Sets of lessons: pick → pay by Kaspi with the code → «Я оплатил» → an admin confirms → lessons are counted → pause. */
let t: TestApp;
beforeAll(async () => {
  t = await createTestApp({ PHONE_AUTH: 'off', STUDENT_PLAN: 'on', KASPI_PAY_URL: 'https://pay.kaspi.kz/pay/test1234', SITE_URL: 'https://uilearn.kz' });
});
afterAll(() => t.close());

const DAY = 86_400;
const PASSWORD = 'Tau-Samal-2026';
let n = 0;
async function person(name: string, app = t, uiLang: 'kk' | 'ru' = 'ru') {
  const c = api(app);
  const email = `plan${++n}@mail.kz`;
  const s = await c.post('/v1/auth/email/signup', { email, password: PASSWORD, profile: profile({ displayName: name, uiLang }) });
  const v = await c.post(`/v1/auth/challenges/${s.body.challengeId}/verify`, { code: lastCode(app.email, email) });
  const userId = v.body.user.id as string;
  await app.db.update(users).set({ createdAt: app.clock.now() }).where(eq(users.id, userId));
  let cookie = sessionCookie(v);
  return {
    email,
    userId,
    login: async () => void (cookie = sessionCookie(await c.post('/v1/auth/email/login', { email, password: PASSWORD }))),
    get: (p: string) => c.get(p, cookie),
    post: (p: string, b?: unknown) => c.post(p, b ?? {}, { cookie }),
  };
}
async function makeAdmin(app = t) {
  const a = await person('Boss', app);
  await app.db.insert(userRoles).values({ userId: a.userId, role: 'admin' });
  await a.login();
  return a;
}
const mail = (email: string, app = t) => (app.email.sent as EmailMessage[]).filter((m) => m.to === email && !m.code).map((m) => m.subject);

const AI_ANSWER = { json: { say: 'Hi', fixes: [], stage: 'teach', done: false, endReason: 'none' }, model: 'm', inputTokens: 1, outputTokens: 1 };
const CLUB_ANSWER = { json: { reply: { en: 'Hi!', ru: 'Привет!', kk: 'Сәлем!' }, fixed: '', fixes: [], emotion: 'happy', argument: false }, model: 'm', inputTokens: 1, outputTokens: 1 };
/** A real-looking AI for one test. `fail` makes it not answer. */
async function withAi(run: (ai: { fail: boolean }) => Promise<void>, app = t) {
  const gw = app.app.get(AiGatewayService);
  const old = gw.provider;
  const ai = { fail: false };
  gw.provider = {
    name: 'anthropic',
    json: async (r: { task: string }) => {
      if (ai.fail) throw new Error('down');
      return r.task === 'club' ? CLUB_ANSWER : AI_ANSWER;
    },
  } as unknown as AiProvider;
  try {
    await run(ai);
  } finally {
    gw.provider = old;
  }
}
type Person = Awaited<ReturnType<typeof person>>;
async function allowAi(s: Person, app = t) {
  const [doc] = await app.db.select().from(consentDocuments).where(eq(consentDocuments.kind, 'ai_external_processing'));
  await s.post('/v1/me/consents', { documents: [{ kind: 'ai_external_processing', version: doc!.version, granted: true }] });
}
const CLUB_TURN = { topic: 'almaty-astana', partner: 'assel', mode: 'discuss', strict: 'balanced', history: [], text: 'I like apples' };
const turn = (s: Person, lesson: string, going = false) => s.post(`/v1/course/me/lessons/${lesson}/turn`, going ? { history: [{ who: 'assel', text: 'Hi' }], text: 'Hello' } : {});
const planOf = async (s: Person) => (await s.get('/v1/me/plan')).body;
/** Out of the trial, with a set recorded by an admin. */
async function withSet(name: string, lessons: 3 | 6 | 9 | 12 = 3) {
  const s = await person(name);
  await allowAi(s);
  t.clock.advance(7 * DAY);
  const admin = await makeAdmin();
  const r = await admin.post(`/v1/admin/students/${s.userId}/plan`, { lessons, amountKzt: { 3: 3_990, 6: 6_990, 9: 8_990, 12: 10_690 }[lessons], method: 'manual' });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  await s.login();
  return { s, admin, first: r.body };
}

describe('sets of lessons', () => {
  it('trial → paused → picks a set → pays with the code → «Я оплатил» opens nothing → an admin confirms → reminders → pause', async () => {
    const s = await person('Айгерим');
    const first = await s.get('/v1/me/plan');
    expectContract(first, 'get', '/v1/me/plan');
    expect(first.body).toMatchObject({ enabled: true, status: 'trial', endsAt: '2026-12-10T06:00:00.000Z', wasPaid: false, lessonsLeft: 0, validDays: 30, payUrl: 'https://pay.kaspi.kz/pay/test1234', order: null });
    expect(first.body.sets.map((x: { priceKzt: number }) => x.priceKzt)).toEqual([3_990, 6_990, 8_990, 10_690]);

    t.clock.advance(6.25 * DAY);
    await runJobs(t.app);
    await runJobs(t.app);
    expect(mail(s.email).filter((m) => m.includes('пробный'))).toEqual(['UiLearn: пробный период заканчивается']);
    t.clock.advance(0.75 * DAY - 1);
    expect((await planOf(s)).status).toBe('trial');
    t.clock.advance(1); // the very moment, with no job run
    expect((await planOf(s)).status).toBe('paused');

    const admin = await makeAdmin();
    expect((await s.post('/v1/me/plan/order/paid')).status).toBe(404);
    expect((await s.post('/v1/me/plan/order', { lessons: 5 })).status).toBe(400);
    const a = await s.post('/v1/me/plan/order', { lessons: 3 });
    expectContract(a, 'post', '/v1/me/plan/order');
    expect(a.body.order).toMatchObject({ lessons: 3, amountKzt: 3_990, clubPasses: 1, status: 'new' });
    expect(a.body.order.code).toMatch(/^UL-\d{5}$/);
    const b = await s.post('/v1/me/plan/order', { lessons: 6 }); // changed their mind: the same code
    expect(b.body.order).toMatchObject({ lessons: 6, amountKzt: 6_990, code: a.body.order.code });

    const claimed = await s.post('/v1/me/plan/order/paid');
    expectContract(claimed, 'post', '/v1/me/plan/order/paid');
    await s.post('/v1/me/plan/order/paid');
    await runJobs(t.app);
    expect(mail(admin.email).filter((m) => m.includes(a.body.order.code))).toHaveLength(1);
    expect(claimed.body).toMatchObject({ status: 'paused', lessonsLeft: 0, order: { status: 'claimed' } }); // opens nothing
    expect((await s.post('/v1/me/plan/order', { lessons: 12 })).status).toBe(422); // not while it is being checked

    const list = await admin.get('/v1/admin/plan-orders');
    expectContract(list, 'get', '/v1/admin/plan-orders');
    expect(list.body.items[0]).toMatchObject({ code: a.body.order.code, email: s.email, student: { id: s.userId } });
    const id = list.body.items[0].id as string;
    const overview = await admin.get('/v1/admin/overview');
    expectContract(overview, 'get', '/v1/admin/overview');
    expect(overview.body.planPaymentsToCheck).toBe(1);

    // Not found at first; the student presses again.
    const no = await admin.post(`/v1/admin/plan-orders/${id}/reject`);
    expectContract(no, 'post', '/v1/admin/plan-orders/{id}/reject');
    await runJobs(t.app);
    expect(mail(s.email)).toContain('UiLearn: оплата пока не найдена');
    expect((await planOf(s)).order.status).toBe('rejected');
    t.clock.advance(60);
    expect((await s.post('/v1/me/plan/order/paid')).body.order.status).toBe('claimed');

    const yes = await admin.post(`/v1/admin/plan-orders/${id}/confirm`, {});
    expectContract(yes, 'post', '/v1/admin/plan-orders/{id}/confirm');
    expect(yes.body).toEqual({ paidUntil: '2027-01-09T06:01:00.000Z', lessonsLeft: 6, warning: null });
    expect((await admin.post(`/v1/admin/plan-orders/${id}/confirm`, {})).status).toBe(422); // never twice
    expect(await planOf(s)).toMatchObject({ status: 'active', lessonsLeft: 6, clubPassesLeft: 2, order: null, wasPaid: true });
    expect((await s.get('/v1/me')).body.entitlements).toMatchObject({ tariffCode: 'ai', source: 'personal', status: 'active' });
    await runJobs(t.app);
    expect(mail(s.email)).toContain('UiLearn: оплата получена');

    t.clock.advance(27.25 * DAY);
    await runJobs(t.app);
    expect((await planOf(s)).status).toBe('expiring');
    t.clock.advance(2 * DAY);
    await runJobs(t.app);
    t.clock.advance(0.75 * DAY);
    expect(await planOf(s)).toMatchObject({ status: 'paused', lessonsLeft: 0, clubPassesLeft: 0 });
    await runJobs(t.app);
    await runJobs(t.app);
    expect(mail(s.email).slice(-3)).toEqual(['UiLearn: набор уроков закончится через 3 дня', 'UiLearn: набор уроков заканчивается', 'UiLearn: уроки с Асель на паузе']);

    // Comes back later: a new code, and the lessons that ran out of time do not come back.
    t.clock.advance(10 * DAY);
    await s.login();
    const again = await s.post('/v1/me/plan/order', { lessons: 3 });
    expect(again.body.order.code).not.toBe(a.body.order.code);
    await s.post('/v1/me/plan/order/paid');
    await admin.login();
    const next = (await admin.get('/v1/admin/plan-orders')).body.items[0];
    // The student typed another sum: the admin records what arrived and is warned.
    expect((await admin.post(`/v1/admin/plan-orders/${next.id}/confirm`, { amountKzt: 3_900 })).body).toEqual({ paidUntil: '2027-02-18T06:01:00.000Z', lessonsLeft: 3, warning: 'expected 3990 ₸' });
  });

  it('a lesson is taken when Асель answers; the same lesson again is free; two at once cannot share the last one', async () => {
    const { s } = await withSet('Данияр');
    await withAi(async (ai) => {
      const left = async () => (await planOf(s)).lessonsLeft;
      ai.fail = true;
      expect((await turn(s, 'EL-02-02')).body).toMatchObject({ source: 'demo', note: 'ai_failed' });
      expect(await left()).toBe(3); // no answer, no charge
      ai.fail = false;
      expect((await turn(s, 'EL-02-02')).body.source).toBe('ai');
      expect(await left()).toBe(2);
      expect((await turn(s, 'EL-02-02', true)).body.source).toBe('ai');
      expect((await turn(s, 'EL-02-02')).body.source).toBe('ai'); // the page was opened again
      expect(await left()).toBe(2);
      // A made-up history does not open another lesson for free.
      expect((await turn(s, 'EL-02-03', true)).body.source).toBe('ai');
      expect(await left()).toBe(1);
      const both = await Promise.all([turn(s, 'EL-02-04'), turn(s, 'EL-02-05')]);
      expect(both.map((r) => r.body.source).sort()).toEqual(['ai', 'demo']);
      expect(await left()).toBe(0);
      const status = await s.get('/v1/course/me/lesson-chat');
      expectContract(status, 'get', '/v1/course/me/lesson-chat');
      expect(status.body.set.lessonsLeft).toBe(0);
      expect(status.body.set.openLessonIds).toContain('EL-02-02');
      expect(await planOf(s)).toMatchObject({ status: 'paused' });
      expect((await s.get('/v1/me')).body.entitlements.limits.aiChatSessionsPerDay).toBe(0);
      await runJobs(t.app);
      expect(mail(s.email).filter((m) => m.includes('последний урок'))).toHaveLength(0); // not in the middle of the lesson
      t.clock.advance(12 * 3600); // an hour later, or in the morning
      await runJobs(t.app);
      expect(mail(s.email).filter((m) => m.includes('последний урок'))).toHaveLength(1);
      expect((await turn(s, 'EL-02-02', true)).body.source).toBe('ai'); // still paid for
      t.clock.advance(2 * DAY + 60);
      expect((await turn(s, 'EL-02-02', true)).body).toMatchObject({ source: 'demo', note: 'limit_reached' });
    });
  });

  it('one reminder 3 days after the lessons run out, by day only, and none for those who have paid again', async () => {
    const back = (p: Person) => mail(p.email).filter((m) => m.includes('прогресс сохранён')).length;
    const { s, admin } = await withSet('Арман');
    const other = await person('Салтанат');
    await allowAi(other);
    await admin.post(`/v1/admin/students/${other.userId}/plan`, { lessons: 3, amountKzt: 3_990, method: 'manual' });
    t.clock.advance(7 * DAY); // out of the trial, so that lessons count
    await s.login();
    await other.login();
    await withAi(async () => {
      for (const p of [s, other]) for (const l of ['EL-02-02', 'EL-02-03', 'EL-02-04']) expect((await turn(p, l)).body.source).toBe('ai');
    });
    t.clock.advance(2.9 * DAY);
    await runJobs(t.app);
    expect(back(s)).toBe(0);
    // Three days have passed, but it is night in Almaty: the message waits for 9:00.
    const now = t.clock.now().getTime();
    const night = new Date(now + 5 * 3_600_000).setUTCHours(26, 0, 0, 0) - 5 * 3_600_000; // the next 2:00 there
    t.clock.advance((night - now) / 1000);
    await runJobs(t.app);
    expect(back(s)).toBe(0);
    await other.post('/v1/me/plan/order', { lessons: 6 });
    await other.post('/v1/me/plan/order/paid'); // says it is paid before the morning
    t.clock.advance(7.1 * 3600);
    await runJobs(t.app);
    expect(back(s)).toBe(1);
    expect(back(other)).toBe(0);
    for (let i = 0; i < 6; i++) {
      t.clock.advance(DAY);
      await runJobs(t.app);
    }
    expect(back(s)).toBe(1); // and never again
  });

  it('the trial takes nothing from a set bought early; a lesson the trial ended in may be finished', async () => {
    const s = await person('Ерлан', t, 'kk');
    await allowAi(s);
    const admin = await makeAdmin();
    const end = Date.parse((await planOf(s)).endsAt);
    await withAi(async () => {
      t.clock.advance(6 * DAY);
      await admin.login();
      const r = await admin.post(`/v1/admin/students/${s.userId}/plan`, { lessons: 12, amountKzt: 10_690, method: 'manual' });
      expectContract(r, 'post', '/v1/admin/students/{id}/plan');
      expect(r.body.paidUntil).toBe(new Date(end + 30 * DAY * 1000).toISOString());
      t.clock.advance(DAY - 600);
      expect((await turn(s, 'EL-02-02')).body.source).toBe('ai');
      t.clock.advance(1200);
      expect((await turn(s, 'EL-02-02', true)).body.source).toBe('ai');
      expect((await planOf(s)).lessonsLeft).toBe(12);
      expect((await turn(s, 'EL-02-03')).body.source).toBe('ai');
      expect((await planOf(s)).lessonsLeft).toBe(11);
    });
    // Without a set: finishing is fine, a new lesson and an old one later are not.
    const poor = await person('Без набора');
    await allowAi(poor);
    await withAi(async () => {
      t.clock.advance(7 * DAY - 600);
      await turn(poor, 'EL-02-02');
      t.clock.advance(1200);
      expect((await turn(poor, 'EL-02-02', true)).body.source).toBe('ai');
      expect((await turn(poor, 'EL-02-02')).body).toMatchObject({ source: 'demo', note: 'limit_reached' });
      t.clock.advance(3 * 3600);
      expect((await turn(poor, 'EL-02-02', true)).body).toMatchObject({ source: 'demo', note: 'limit_reached' });
    });
  });

  it('buying early adds lessons and days; refunds take them back; a wrong refund is refused', async () => {
    const { s, admin, first } = await withSet('Сауле', 6);
    t.clock.advance(60);
    const second = (await admin.post(`/v1/admin/students/${s.userId}/plan`, { lessons: 3, amountKzt: 3_000, method: 'manual' })).body;
    expect(second.warning).toBe('expected 3990 ₸');
    expect(Date.parse(second.paidUntil) - Date.parse(first.paidUntil)).toBe(30 * DAY * 1000);
    expect(second.detail.plan).toMatchObject({ lessonsLeft: 9, clubPassesLeft: 3 });
    const list = await admin.get('/v1/admin/student-payments');
    expectContract(list, 'get', '/v1/admin/student-payments');
    const [b, a] = second.detail.planPayments as { id: string }[];
    const refund = (id: string, amountKzt: number) => admin.post(`/v1/admin/student-payments/${id}/refund`, { amountKzt, reason: 'ошибка' });
    expect((await refund(b!.id, 3_001)).status).toBe(422);
    const r = await refund(b!.id, 3_000);
    expectContract(r, 'post', '/v1/admin/student-payments/{id}/refund');
    expect(r.body.paidUntil).toBe(first.paidUntil);
    expect(r.body.detail.plan).toMatchObject({ lessonsLeft: 6, clubPassesLeft: 2 });
    expect((await refund(b!.id, 1)).status).toBe(422);
    const half = await refund(a!.id, 3_495); // half the money: half the lessons, the same date
    expect(half.body.paidUntil).toBe(first.paidUntil);
    expect(half.body.detail.plan).toMatchObject({ lessonsLeft: 3, clubPassesLeft: 1 });
    expect((await refund(a!.id, 3_495)).body.detail.plan).toMatchObject({ lessonsLeft: 0, clubPassesLeft: 0, status: 'paused' });
  });

  it('a club pass opens the AI partner for 30 minutes; without one the rules answer', async () => {
    const { s } = await withSet('Мадина');
    const say = () => s.post('/v1/club/reply', CLUB_TURN);
    await withAi(async (ai) => {
      ai.fail = true;
      await say();
      expect(await planOf(s)).toMatchObject({ clubPassesLeft: 1, clubPassUntil: null });
      ai.fail = false;
      const a = await say();
      expectContract(a, 'post', '/v1/club/reply');
      expect(a.body.source).toBe('ai');
      expect((await planOf(s)).clubPassesLeft).toBe(0);
      expect((await planOf(s)).clubPassUntil).not.toBeNull();
      t.clock.advance(29 * 60);
      expect((await say()).body.source).toBe('ai');
      t.clock.advance(120);
      const none = await say();
      expectContract(none, 'post', '/v1/club/reply');
      expect(none.body).toEqual({ source: 'demo', note: 'pass_required' });
    });
  });

  it('students cannot give themselves lessons or see the payments', async () => {
    const s = await person('Хитрый');
    expect((await s.post(`/v1/admin/students/${s.userId}/plan`, { lessons: 12, amountKzt: 0, method: 'trial' })).status).toBe(404);
    expect((await s.get('/v1/admin/plan-orders')).status).toBe(404);
    await s.post('/v1/me/plan/order', { lessons: 12 });
    const [o] = await t.db.select().from(studentPlanOrders).where(eq(studentPlanOrders.studentId, s.userId));
    expect((await s.post(`/v1/admin/plan-orders/${o!.id}/confirm`, {})).status).toBe(404);
    expect(await planOf(s)).toMatchObject({ status: 'trial', lessonsLeft: 0 });
  });

  it('without a Kaspi link nothing is offered: no trial emails, the club works as before', async () => {
    const off = await createTestApp({ PHONE_AUTH: 'off', STUDENT_PLAN: 'on' });
    try {
      const s = await person('Тихий', off);
      expect((await s.get('/v1/me/plan')).body).toMatchObject({ enabled: false, payUrl: null });
      expect((await s.post('/v1/me/plan/order', { lessons: 3 })).status).toBe(403);
      off.clock.advance(6.5 * DAY);
      await runJobs(off.app);
      expect(mail(s.email, off).filter((m) => m.includes('пробный'))).toEqual([]);
      off.clock.advance(DAY);
      await allowAi(s, off);
      await withAi(async () => {
        expect((await s.post('/v1/club/reply', CLUB_TURN)).body.source).toBe('ai');
      }, off);
    } finally {
      await off.close();
    }
  });
});
