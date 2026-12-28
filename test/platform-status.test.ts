import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { platformStatusWeeks, userRoles } from '../src/infra/db/schema.js';
import { runJobs } from '../src/jobs/run-jobs.js';
import { weekStartOf } from '../src/modules/admin/platform-status.service.js';
import { api, createTestApp, expectContract, lastCode, profile, sessionCookie, type TestApp } from './helpers.js';

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp({ PHONE_AUTH: 'off' });
});
afterAll(() => t.close());

let n = 0;
async function account(name: string, role: 'student' | 'tutor' = 'student') {
  const c = api(t);
  const email = `s${++n}-${Date.now()}@mail.kz`;
  const s = await c.post('/v1/auth/email/signup', { email, password: 'Tau-Samal-2026', profile: profile({ displayName: name, intent: role === 'tutor' ? { role } : {} }) });
  const v = await c.post(`/v1/auth/challenges/${s.body.challengeId}/verify`, { code: lastCode(t.email, email) });
  return { c, email, userId: v.body.user.id as string, cookie: sessionCookie(v) };
}

describe('admin «Статус платформы»', () => {
  it('weeks start on Monday in Almaty', () => {
    expect(weekStartOf(new Date('2026-12-16T12:00:00Z'))).toBe('2026-12-14'); // Wednesday
    expect(weekStartOf(new Date('2026-12-20T20:00:00Z'))).toBe('2026-12-21'); // Monday 01:00 in Almaty
  });

  it('shows the plan; ticks automatic steps itself; admins tick manual ones; a weekly snapshot is kept', async () => {
    const boss = await account('Әлішер');
    const student = await account('Асхат');
    expect((await student.c.get('/v1/admin/status', student.cookie)).status).toBe(404);
    await t.db.insert(userRoles).values({ userId: boss.userId, role: 'admin' });
    const cookie = sessionCookie(await boss.c.post('/v1/auth/email/login', { email: boss.email, password: 'Tau-Samal-2026' }));

    const s = await boss.c.get('/v1/admin/status', cookie);
    expectContract(s, 'get', '/v1/admin/status');
    const item2 = (resp: { body: { stages: { items: { key: string }[] }[] } }, key: string) =>
      resp.body.stages.flatMap((x) => x.items).find((i) => i.key === key);
    const item = (key: string) => item2(s, key);
    expect(item('server')).toMatchObject({ auto: true, done: true });
    expect(item('realStudent')).toMatchObject({ done: true }); // Асхат signed up himself
    expect(item('firstLesson')).toMatchObject({ done: false });
    expect(s.body.current).toBe('beta'); // email is "log" in tests, no teachers yet
    expect(s.body.recent.map((r: { key: string }) => r.key)).toContain('server');
    expect(s.body.features.length).toBeGreaterThan(10);

    // Security stage: hand-verified items are pre-seeded done; owner-only and open ones are not; breach detection is automatic.
    expect(s.body.stages.find((x: { key: string }) => x.key === 'security')).toBeTruthy();
    expect(item('sec_secrets')).toMatchObject({ done: true, auto: false });
    expect(item('offsiteBackups')).toMatchObject({ done: true });
    expect(item('sec_breach')).toMatchObject({ auto: true });
    expect(item('sec_access')).toMatchObject({ done: false });
    expect(item('twoFactor')).toMatchObject({ done: false });
    // A seeded item can still be unticked by an admin, and is not re-seeded on the next load.
    await boss.c.post('/v1/admin/status/items/sec_secrets', { done: false }, { cookie });
    expect(item2(await boss.c.get('/v1/admin/status', cookie), 'sec_secrets')).toMatchObject({ done: false });

    // Manual step: tick with a note, untick; automatic steps cannot be ticked by hand.
    const tick = await boss.c.post('/v1/admin/status/items/psBalance', { done: true, note: 'до марта' }, { cookie });
    expectContract(tick, 'post', '/v1/admin/status/items/{key}');
    expect(tick.body.stages[2].items[0]).toMatchObject({ key: 'psBalance', done: true, note: 'до марта' });
    expect((await boss.c.post('/v1/admin/status/items/server', { done: false }, { cookie })).status).toBe(404);
    expect((await boss.c.post('/v1/admin/status/items/psBalance', { done: false }, { cookie })).body.stages[2].items[0].done).toBe(false);

    // The background job saves this week once.
    await runJobs(t.app);
    await runJobs(t.app);
    const weeks = await t.db.select().from(platformStatusWeeks);
    expect(weeks).toHaveLength(1);
    const again = await boss.c.get('/v1/admin/status', cookie);
    expect(again.body.weeks.at(-1)).toMatchObject({ live: true });
  });
});
