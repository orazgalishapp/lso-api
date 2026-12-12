import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, createTestApp, expectContract, type TestApp } from './helpers.js';

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
afterAll(async () => t.close());

describe('smoke', () => {
  it('serves health and legal documents', async () => {
    const c = api(t);
    expect((await c.get('/health')).body).toEqual({ status: 'ok', checks: { db: 'ok', kv: 'ok', livekit: 'off' } });
    const res = await c.get('/v1/legal/documents');
    expect(res.status).toBe(200);
    expect(res.headers['x-request-id']).toMatch(/^req_/);
    expectContract(res, 'get', '/v1/legal/documents');
  });
});
