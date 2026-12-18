import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { aiUsage, siteEvents, userRoles } from '../src/infra/db/schema.js';
import { normalizePath, parseAgent } from '../src/modules/analytics/analytics.service.js';
import { api, createTestApp, expectContract, lastCode, profile, sessionCookie, type TestApp } from './helpers.js';

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp({ PHONE_AUTH: 'off' });
  // Sign-ups get the database's own time; bring the test clock to the same day.
  t.clock.advance(Math.floor((Date.now() - t.clock.now().getTime()) / 1000));
});
afterAll(() => t.close());

let n = 0;
async function account(name: string) {
  const c = api(t);
  const email = `a${++n}-${Date.now()}@mail.kz`;
  const s = await c.post('/v1/auth/email/signup', { email, password: 'Tau-Samal-2026', profile: profile({ displayName: name }) });
  const v = await c.post(`/v1/auth/challenges/${s.body.challengeId}/verify`, { code: lastCode(t.email, email) });
  return { c, email, userId: v.body.user.id as string, cookie: sessionCookie(v) };
}

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

describe('site analytics', () => {
  it('groups pages and reads the browser', () => {
    expect(normalizePath('/ru/tutors/0b6f2c1e-1111-4222-8333-944455556666?x=1')).toEqual({ path: '/tutors/:id', lang: 'ru' });
    expect(normalizePath('/kk')).toEqual({ path: '/', lang: 'kk' });
    expect(parseAgent(IPHONE)).toEqual({ device: 'mobile', browser: 'Safari', os: 'iOS' });
  });

  it('collects visits without sign-in and shows them to the admin with costs', async () => {
    const anon = api(t);
    const visitorId = randomUUID();
    const sessionId = randomUUID();
    const send = (c: ReturnType<typeof api>, body: unknown, cookie?: string) =>
      c.post('/v1/analytics/events', body, { cookie, headers: { 'User-Agent': IPHONE } });

    const r = await send(anon, {
      visitorId,
      sessionId,
      screenW: 390,
      referrer: 'https://www.instagram.com/p/xyz',
      utmSource: 'instagram',
      events: [
        { type: 'view', path: '/ru', ago: 60_000 },
        { type: 'click', path: '/ru', label: '  Начать   бесплатно ', target: '/ru/signup', ago: 40_000 },
        { type: 'leave', path: '/ru', durationMs: 20_000, scrollPct: 95, ago: 40_000 },
        { type: 'view', path: '/ru/signup', ago: 39_000 },
        { type: 'leave', path: '/ru/signup', durationMs: 30_000, scrollPct: 40, ago: 9_000 },
        { type: 'view', path: '/ru/admin', ago: 1000 },
      ],
    });
    expect(r.status).toBe(204);
    // Bad input is refused.
    expect((await anon.post('/v1/analytics/events', { visitorId: 'x', sessionId, events: [] })).status).toBe(400);

    const student = await account('Дана');
    expect((await send(student.c, { visitorId: randomUUID(), sessionId: randomUUID(), events: [{ type: 'view', path: '/kk/app' }] }, student.cookie)).status).toBe(204);
    await t.db.insert(aiUsage).values({ userId: student.userId, feature: 'chat', provider: 'anthropic', model: 'claude', inputTokens: 1000, outputTokens: 200, costTiyn: 12_345, latencyMs: 900, ok: true });

    const rows = await t.db.select().from(siteEvents);
    expect(rows.find((e) => e.path.startsWith('/admin'))).toBeUndefined();
    expect(rows.find((e) => e.type === 'click')).toMatchObject({ label: 'Начать бесплатно', target: '/signup', device: 'mobile', os: 'iOS' });
    expect(rows.find((e) => e.type === 'view' && e.path === '/')).toMatchObject({ referrer: 'instagram.com', utmSource: 'instagram', lang: 'ru' });
    expect(rows.find((e) => e.path === '/app')!.userId).toBe(student.userId);

    // Only admins see the report.
    expect((await student.c.get('/v1/admin/analytics', student.cookie)).status).toBe(404);
    const boss = await account('Әлішер');
    await t.db.insert(userRoles).values({ userId: boss.userId, role: 'admin' });
    const cookie = sessionCookie(await boss.c.post('/v1/auth/email/login', { email: boss.email, password: 'Tau-Samal-2026' }));

    const added = await boss.c.post('/v1/admin/expenses', { name: 'ElevenLabs Creator', category: 'voice', amountKzt: 11_440, period: 'monthly', startsOn: '2026-01-01' }, { cookie });
    expectContract(added, 'post', '/v1/admin/expenses');
    expect((await boss.c.post('/v1/admin/expenses', { name: 'x', category: 'voice', amountKzt: -1, period: 'monthly', startsOn: '2026-01-01' }, { cookie })).status).toBe(400);

    const rep = await boss.c.get('/v1/admin/analytics?days=30', cookie);
    expectContract(rep, 'get', '/v1/admin/analytics');
    const b = rep.body;
    expect(b.traffic).toMatchObject({ visitors: 2, sessions: 2, pageViews: 3, clicks: 1, bounceRatePct: 50 });
    expect(b.traffic.live).toBe(2);
    expect(b.pages.find((p: { path: string }) => p.path === '/')).toMatchObject({ views: 1, avgTimeSec: 20, avgScrollPct: 95, entries: 1, exits: 0 });
    expect(b.pages.find((p: { path: string }) => p.path === '/signup')).toMatchObject({ exits: 1, exitRatePct: 100 });
    expect(b.transitions).toContainEqual({ from: '/', to: '/signup', count: 1 });
    expect(b.clicks[0]).toMatchObject({ label: 'Начать бесплатно', count: 1 });
    expect(b.sources.map((x: { source: string }) => x.source)).toEqual(expect.arrayContaining(['instagram', '']));
    expect(b.funnel[0]).toMatchObject({ key: 'visited', count: 2 });
    expect(b.funnel.find((s: { key: string }) => s.key === 'openedSignup').count).toBe(1);
    expect(b.funnel.find((s: { key: string }) => s.key === 'signedUp').count).toBe(1); // Дана (Әлішер is admin)
    expect(b.sessions[0].journey).toBeTruthy();
    expect(b.people.map((p: { user: { displayName: string } }) => p.user.displayName)).toContain('Дана');
    expect(b.retention.length).toBeGreaterThan(0);
    expect(b.expenses.ai[0]).toMatchObject({ feature: 'chat', costKzt: 123, calls: 1 });
    expect(b.expenses.fixed.map((f: { name: string }) => f.name)).toEqual(expect.arrayContaining(['ElevenLabs Creator']));
    expect(b.expenses.totals.totalKzt).toBeGreaterThan(11_000);
    expect(b.expenses.totals.perMonthNowKzt).toBeGreaterThan(11_440);

    // Marketing: Дана signed in on a browser whose first visit came from an Instagram ad.
    expect((await send(student.c, { visitorId, sessionId, events: [{ type: 'view', path: '/ru/app' }] }, student.cookie)).status).toBe(204);
    const rep2 = await boss.c.get('/v1/admin/analytics?days=30', cookie);
    expectContract(rep2, 'get', '/v1/admin/analytics');
    expect(rep2.body.campaigns.find((c: { source: string }) => c.source === 'instagram')).toMatchObject({ visitors: 1, signups: 1 });

    // Live screen: who is here, what just happened, today.
    const live = await boss.c.get('/v1/admin/analytics/live', cookie);
    expectContract(live, 'get', '/v1/admin/analytics/live');
    expect(live.body.online.length).toBe(2);
    expect(live.body.online.find((o: { user: { displayName: string } | null }) => o.user?.displayName === 'Дана').page).toBe('/app');
    expect(live.body.feed[0]).toMatchObject({ type: 'view', path: '/app', who: 'Дана' });
    expect(live.body.moments.map((m: { kind: string }) => m.kind)).toContain('signup');
    expect(live.body.perMinute.at(-1)).toBeGreaterThan(0);
    expect(live.body.today.clicks).toBe(1);
    expect((await student.c.get('/v1/admin/analytics/live', student.cookie)).status).toBe(404);

    const upd = await boss.c.post(`/v1/admin/expenses/${added.body.id}`, { name: 'ElevenLabs Creator', category: 'voice', amountKzt: 12_000, period: 'monthly', startsOn: '2026-01-01', endsOn: null }, { cookie });
    expect(upd.status).toBe(200);
    const del = await boss.c.del(`/v1/admin/expenses/${added.body.id}`, cookie);
    expect(del.status).toBe(204);
    expect((await boss.c.del(`/v1/admin/expenses/${added.body.id}`, cookie)).status).toBe(404);
  });
});
