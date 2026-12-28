import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adminAuditLog, dailyActivity, giftGrants, notifications, studentPlanPayments, studentProfiles, studentTags, userRoles, users } from '../src/infra/db/schema.js';
import { runJobs } from '../src/jobs/run-jobs.js';
import { birthdayDays } from '../src/modules/gifts/gifts.service.js';
import { api, createTestApp, expectContract, lastCode, profile, sessionCookie, type TestApp } from './helpers.js';

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp({ PHONE_AUTH: 'off' });
});
afterAll(() => t.close());

const DAY = 86_400;
let n = 0;
async function person(name: string) {
  const c = api(t);
  const email = `gift${++n}@mail.kz`;
  const s = await c.post('/v1/auth/email/signup', { email, password: 'Tau-Samal-2026', profile: profile({ displayName: name }) });
  const v = await c.post(`/v1/auth/challenges/${s.body.challengeId}/verify`, { code: lastCode(t.email, email) });
  const userId = v.body.user.id as string;
  await t.db.update(users).set({ createdAt: t.clock.now() }).where(eq(users.id, userId));
  let cookie = sessionCookie(v);
  return {
    userId,
    login: async () => void (cookie = sessionCookie(await c.post('/v1/auth/email/login', { email, password: 'Tau-Samal-2026' }))),
    get: (p: string) => c.get(p, cookie),
    post: (p: string, b?: unknown) => c.post(p, b ?? {}, { cookie }),
  };
}
type P = Awaited<ReturnType<typeof person>>;
const left = async (s: P) => (await t.db.select({ n: studentProfiles.planLessonsLeft }).from(studentProfiles).where(eq(studentProfiles.userId, s.userId)))[0]?.n ?? 0;
const gift = (audience: unknown, more: object = {}) => ({ name: 'Подарок', lessons: 1, validDays: 14, maxGifts: 100, auto: false, audience, ...more });

describe('free lessons', () => {
  it('birthday days: today, a week over New Year, 29 February', () => {
    expect([...birthdayDays('today', new Date('2026-12-28T20:00:00Z'))]).toEqual([['12-29', '2026']]); // already the 29th in Almaty
    expect(birthdayDays('week', new Date('2026-12-29T06:00:00Z')).get('01-02')).toBe('2027');
    expect(birthdayDays('today', new Date('2027-02-28T06:00:00Z')).get('02-29')).toBe('2027');
    expect(birthdayDays('today', new Date('2028-02-28T06:00:00Z')).has('02-29')).toBe(false);
    expect(birthdayDays('month', new Date('2028-02-10T06:00:00Z')).size).toBe(29);
  });

  it('labels, conditions, preview, one-time and automatic gifts, pause, maximum', async () => {
    const boss = await person('Boss');
    const a = await person('Айгерим');
    const b = await person('Болат');
    expect((await a.get('/v1/admin/gifts')).status).toBe(404);
    expect((await a.post('/v1/admin/gifts', gift({ who: 'all' }))).status).toBe(404);
    await t.db.insert(userRoles).values({ userId: boss.userId, role: 'admin' });
    await boss.login();

    const tagged = await boss.post(`/v1/admin/students/${a.userId}/tags`, { tags: ['VIP', 'vip', 'Instagram'] });
    expectContract(tagged, 'post', '/v1/admin/students/{id}/tags');
    expect(tagged.body.tags).toEqual(['instagram', 'vip']);
    expect((await boss.post(`/v1/admin/students/${crypto.randomUUID()}/tags`, { tags: ['x'] })).status).toBe(404);
    await t.db.update(studentProfiles).set({ level: 'A2', interests: ['football'] }).where(eq(studentProfiles.userId, b.userId));

    const see = async (f: object) => {
      const r = await boss.post('/v1/admin/gifts/preview', { audience: { who: 'filter', ...f } });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expectContract(r, 'post', '/v1/admin/gifts/preview');
      return r.body.sample.map((p: { displayName: string }) => p.displayName).sort();
    };
    expect(await see({ tags: ['VIP'] })).toEqual(['Айгерим']);
    expect(await see({ notTags: ['vip'] })).toEqual(['Болат']);
    expect(await see({ levels: ['A2'] })).toEqual(['Болат']);
    expect(await see({ levels: ['none'] })).toEqual(['Айгерим']);
    expect(await see({ levels: ['A2', 'none'] })).toEqual(['Айгерим', 'Болат']);
    expect(await see({ interests: ['football', 'music'] })).toEqual(['Болат']);
    expect(await see({ interests: ['football'], tags: ['vip'] })).toEqual([]);
    expect(await see({ newerThanDays: 1 })).toHaveLength(2);
    expect(await see({ olderThanDays: 1 })).toHaveLength(0);
    expect(await see({ neverPaid: true })).toHaveLength(2);
    expect(await see({ ageMin: 90 })).toHaveLength(0);
    // No condition at all is a mistake, not «everyone».
    expect((await boss.post('/v1/admin/gifts/preview', { audience: { who: 'filter' } })).status).toBe(400);
    expect((await boss.post('/v1/admin/gifts/preview', { audience: { who: 'filter', tags: [], noGiftDays: 5 } })).status).toBe(400);
    expect((await boss.post('/v1/admin/gifts', gift({ who: 'people', ids: [a.userId] }, { auto: true }))).status).toBe(400);

    const once = await boss.post('/v1/admin/gifts', gift({ who: 'filter', tags: ['vip'] }, { lessons: 2 }));
    expect(once.status, JSON.stringify(once.body)).toBe(201);
    expectContract(once, 'post', '/v1/admin/gifts');
    expect(once.body.given).toBe(1);
    expect([await left(a), await left(b)]).toEqual([2, 0]);
    // The free days after sign-up are not lost: 7 + 14.
    const [pay] = await t.db.select().from(studentPlanPayments).where(eq(studentPlanPayments.studentId, a.userId));
    expect(pay).toMatchObject({ method: 'trial', amountKzt: 0, lessons: 2, note: 'Подарок' });
    expect(pay!.periodTo.getTime() - t.clock.now().getTime()).toBeGreaterThan(20.9 * DAY * 1000);
    expect(await t.db.select().from(notifications).where(eq(notifications.kind, 'plan_gift'))).toHaveLength(1);
    expect((await boss.post('/v1/admin/gifts/preview', { audience: { who: 'all', noGiftDays: 30 } })).body.total).toBe(1);

    // Automatic: now, then each new student once.
    t.clock.advance(1);
    const auto = await boss.post('/v1/admin/gifts', gift({ who: 'filter', newerThanDays: 3 }, { auto: true, maxGifts: 3 }));
    expect(auto.body.given).toBe(2);
    await runJobs(t.app);
    expect(await left(b)).toBe(1);
    const status = (s: string) => boss.post(`/v1/admin/gifts/${auto.body.id}/status`, { status: s });
    expectContract(await status('paused'), 'post', '/v1/admin/gifts/{id}/status');
    const c = await person('Сауле');
    await runJobs(t.app);
    expect(await left(c)).toBe(0);
    await status('active');
    await runJobs(t.app);
    expect(await left(c)).toBe(1);
    const d = await person('Дана');
    await runJobs(t.app);
    expect(await left(d)).toBe(0); // the maximum
    const page = await boss.get('/v1/admin/gifts');
    expectContract(page, 'get', '/v1/admin/gifts');
    expect(page.body.items.map((i: { given: number; status: string }) => [i.given, i.status])).toEqual([[3, 'finished'], [1, 'finished']]);
    expect(page.body.tags).toEqual([{ tag: 'instagram', students: 1 }, { tag: 'vip', students: 1 }]);
    expect((await status('active')).status).toBe(422);
    expect((await t.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'gift.create'))).length).toBe(2);

    // Not studied for 14 days.
    t.clock.advance(20 * DAY);
    await boss.login();
    await t.db.insert(dailyActivity).values({ userId: b.userId, day: t.clock.now().toISOString().slice(0, 10), minutes: 5 });
    expect(await see({ inactiveDays: 14 })).toEqual(['Айгерим', 'Дана', 'Сауле']);
  });

  it('birthday: once a year, every year', async () => {
    const boss = await person('Boss2');
    await t.db.insert(userRoles).values({ userId: boss.userId, role: 'admin' });
    await boss.login();
    const s = await person('Именинник');
    const local = new Date(t.clock.now().getTime() + 5 * 3_600_000).toISOString().slice(5, 10);
    await t.db.update(users).set({ birthDate: `1990-${local}` }).where(eq(users.id, s.userId));
    const r = await boss.post('/v1/admin/gifts', gift({ who: 'filter', birthday: 'today' }, { auto: true }));
    expect(r.body.given).toBe(1);
    await runJobs(t.app);
    const got = () => t.db.select().from(giftGrants).where(eq(giftGrants.studentId, s.userId));
    expect(await got()).toHaveLength(1);
    t.clock.advance(365 * DAY);
    await runJobs(t.app);
    expect((await got()).length).toBeGreaterThanOrEqual(1);
    const years = new Set((await got()).map((g) => g.period));
    expect(years.size).toBe((await got()).length);
    expect(years.size).toBe(2);
  });

  it('free days after sign-up change only for new accounts', async () => {
    const boss = await person('Boss3');
    await t.db.insert(userRoles).values({ userId: boss.userId, role: 'admin' });
    await boss.login();
    const old = await person('Старый');
    t.clock.advance(60);
    const r = await boss.post('/v1/admin/gifts/trial', { days: 0 });
    expectContract(r, 'post', '/v1/admin/gifts/trial');
    t.clock.advance(60);
    const fresh = await person('Новый');
    expect((await old.get('/v1/me/plan')).body.status).toBe('trial');
    expect((await fresh.get('/v1/me/plan')).body.status).toBe('paused');
    expect((await boss.get('/v1/admin/gifts')).body.trialDays).toBe(0);
    expect((await boss.post('/v1/admin/gifts/trial', { days: 61 })).status).toBe(400);
    expect(await t.db.select().from(studentTags)).not.toHaveLength(0);
  });
});
