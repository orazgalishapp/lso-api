import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { b2bLeads } from '../src/infra/db/schema.js';
import { api, createTestApp, expectContract, type TestApp } from './helpers.js';

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
afterAll(async () => t.close());

describe('GET /v1/tariffs', () => {
  it('lists public tariffs with server-computed totals', async () => {
    const res = await api(t).get('/v1/tariffs');
    expect(res.status).toBe(200);
    expectContract(res, 'get', '/v1/tariffs');
    expect(res.headers['cache-control']).toBe('public, max-age=300');
    const codes = res.body.items.map((x: { code: string }) => x.code);
    expect(codes).toEqual(['ai', 'hybrid', 'tutor', 'team', 'team-tutor', 'enterprise']);

    const ai = res.body.items[0];
    expect(ai.title).toEqual({ kk: 'ЖИ-жазылым', ru: 'ИИ-подписка' });
    expect(ai.prices).toMatchObject([
      { period: 'month', totalTenge: 4990, perMonthTenge: 4990 },
      { period: '3_months', discountPercent: 15, totalTenge: 12724, perMonthTenge: 4241 },
    ]);
    expect(ai.limits).toMatchObject({ aiChatSessionsPerDay: null, aiVoiceMinutesPerMonth: 60, gamesPerDay: 10, offlineCache: true });

    const tutor = res.body.items.find((x: { code: string }) => x.code === 'tutor');
    expect(tutor.prices.map((p: { packSize: number; totalTenge: number }) => [p.packSize, p.totalTenge])).toEqual([
      [4, 16000],
      [8, 32000],
      [12, 48000],
    ]);
    expect(res.body.items.find((x: { code: string }) => x.code === 'hybrid').highlighted).toBe(true);
  });

  it('filters by audience; enterprise has no price', async () => {
    const res = await api(t).get('/v1/tariffs?audience=business');
    expectContract(res, 'get', '/v1/tariffs');
    const [team, , enterprise] = res.body.items;
    expect(team.prices[1]).toMatchObject({ period: 'year', perSeat: true, minSeats: 5, totalTenge: 40698, perMonthTenge: 3391 });
    expect(enterprise).toMatchObject({ code: 'enterprise', priceOnRequest: true, prices: [], minSeats: 50 });
  });

  it('rejects an unknown audience', async () => {
    expect((await api(t).get('/v1/tariffs?audience=vip')).body.error.code).toBe('validation_failed');
  });
});

describe('POST /v1/b2b-leads', () => {
  const PATH = '/v1/b2b-leads';
  const lead = (over: Record<string, unknown> = {}) => ({
    companyName: 'ТОО «Тест»',
    contactName: 'Данияр',
    contactRole: 'HR-директор',
    email: 'hr@test.kz',
    phone: null,
    teamSize: '21-50',
    goal: 'Переговоры с партнёрами',
    lang: 'ru',
    acceptedDocument: { kind: 'b2b_lead_processing', version: '2026-12-01' },
    ...over,
  });

  it('saves the request and notifies sales', async () => {
    const res = await api(t).post(PATH, lead({ phone: '8 (727) 300-00-00' }));
    expect(res.status).toBe(201);
    expectContract(res, 'post', PATH);
    expect(res.body.status).toBe('new');
    const rows = await t.db.select().from(b2bLeads);
    const row = rows.find((r) => r.id === res.body.id)!;
    expect(row).toMatchObject({ teamSize: '21-50', phone: '+77273000000', email: 'hr@test.kz', status: 'new' });
    expect(row.ipHash).toMatch(/^[0-9a-f]{64}$/);
    expect(t.leads.at(-1)?.id).toBe(res.body.id);
  });

  it('needs email or phone', async () => {
    const res = await api(t).post(PATH, lead({ email: '', phone: '' }));
    expect(res.status).toBe(400);
    expectContract(res, 'post', PATH);
    expect(res.body.error.fields.map((f: { field: string }) => f.field).sort()).toEqual(['email', 'phone']);
  });

  it('validates team size codes and the consent version', async () => {
    expect((await api(t).post(PATH, lead({ teamSize: '5–20' }))).body.error.code).toBe('validation_failed');
    const old = await api(t).post(PATH, lead({ acceptedDocument: { kind: 'b2b_lead_processing', version: '2020-01-01' } }));
    expect(old.status).toBe(422);
    expectContract(old, 'post', PATH);
    expect(old.body.error.code).toBe('consent_outdated');
  });

  it('drops bot submissions (honeypot) without telling them', async () => {
    const before = (await t.db.select().from(b2bLeads)).length;
    const res = await api(t).post(PATH, lead({ website: 'http://spam.example' }));
    expect(res.status).toBe(201);
    expect((await t.db.select().from(b2bLeads)).length).toBe(before);
  });

  it('Idempotency-Key: a retry returns the same request; another body → 409', async () => {
    const c = api(t);
    const key = randomUUID();
    const before = (await t.db.select().from(b2bLeads)).length;
    const a = await c.post(PATH, lead(), { headers: { 'Idempotency-Key': key } });
    const b = await c.post(PATH, lead(), { headers: { 'Idempotency-Key': key } });
    expect(b.body.id).toBe(a.body.id);
    expect((await t.db.select().from(b2bLeads)).length).toBe(before + 1);
    const conflict = await c.post(PATH, lead({ companyName: 'Другая' }), { headers: { 'Idempotency-Key': key } });
    expect(conflict.status).toBe(409);
    expectContract(conflict, 'post', PATH);
    expect(conflict.body.error.code).toBe('idempotency_key_reused');
  });

  it('at most 5 requests per hour from one address', async () => {
    const c = api(t);
    for (let i = 0; i < 5; i++) expect((await c.post(PATH, lead())).status).toBe(201);
    const sixth = await c.post(PATH, lead());
    expect(sixth.status).toBe(429);
    expectContract(sixth, 'post', PATH);
    expect(sixth.headers['retry-after']).toBeDefined();
  });
});
