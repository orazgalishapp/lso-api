import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { describeDevice, maskIp } from '../src/common/device.js';
import { api, createTestApp, expectContract, freshPhone, lastCode, profile, sessionCookie, type TestApp } from './helpers.js';

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
afterAll(async () => t.close());

const IPHONE_CHROME =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/120.0 Mobile/15E148 Safari/604.1';
const WINDOWS_EDGE =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36 Edg/120.0';
const MAC_SAFARI =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15';

const SESSIONS = '/v1/me/sessions';
const REVOKE_ALL = '/v1/me/sessions/revoke-all';

/** Signs up on one "device", then logs in on two more. Returns the three cookies. */
async function threeDevices() {
  const phone = freshPhone();
  const c = api(t);
  const ua = (v: string) => ({ headers: { 'User-Agent': v } });

  const start = await c.post('/v1/auth/phone/start', { purpose: 'signup', phone, profile: profile() }, ua(IPHONE_CHROME));
  expect(start.status, JSON.stringify(start.body)).toBe(201);
  const v1 = await c.post(`/v1/auth/challenges/${start.body.challengeId}/verify`, { code: lastCode(t.sms, phone) }, ua(IPHONE_CHROME));
  expect(v1.status).toBe(200);

  const cookies = [sessionCookie(v1)];
  for (const agent of [WINDOWS_EDGE, MAC_SAFARI]) {
    t.clock.advance(46); // resend pause between codes to one phone
    const s = await c.post('/v1/auth/phone/start', { purpose: 'login', phone }, ua(agent));
    expect(s.status, JSON.stringify(s.body)).toBe(201);
    const v = await c.post(`/v1/auth/challenges/${s.body.challengeId}/verify`, { code: lastCode(t.sms, phone) }, ua(agent));
    expect(v.status, JSON.stringify(v.body)).toBe(200);
    cookies.push(sessionCookie(v));
  }
  return { c, cookies: cookies as [string, string, string] };
}

function del(path: string, cookie: string, withClientHeader = true) {
  let r = request(t.app.getHttpServer()).delete(path).set('Cookie', cookie);
  if (withClientHeader) r = r.set('X-LSO-Client', 'web');
  return r;
}

describe('active sessions', () => {
  it('lists live sessions with device labels and marks the current one', async () => {
    const { c, cookies } = await threeDevices();
    const res = await c.get(SESSIONS, cookies[2]);
    expect(res.status).toBe(200);
    expectContract(res, 'get', SESSIONS);
    expect(res.headers['cache-control']).toBe('private, no-store');

    const items = res.body.items as { current: boolean; device: { label: string } }[];
    expect(items).toHaveLength(3);
    expect(items.filter((s) => s.current)).toHaveLength(1);
    expect(items.find((s) => s.current)!.device.label).toBe('Safari, macOS');
    expect(items.map((s) => s.device.label).sort()).toEqual(['Chrome, iPhone', 'Edge, Windows', 'Safari, macOS']);
  });

  it('"log out everywhere" ends the other sessions and keeps this one', async () => {
    const { c, cookies } = await threeDevices();
    const res = await c.post(REVOKE_ALL, undefined, { cookie: cookies[0] });
    expect(res.status).toBe(200);
    expectContract(res, 'post', REVOKE_ALL);
    expect(res.body.revoked).toBe(2);

    expect((await c.get('/v1/me', cookies[0])).status).toBe(200);
    expect((await c.get('/v1/me', cookies[1])).status).toBe(401);
    expect((await c.get('/v1/me', cookies[2])).status).toBe(401);
    expect((await c.get(SESSIONS, cookies[0])).body.items).toHaveLength(1);

    // nothing left to end
    expect((await c.post(REVOKE_ALL, undefined, { cookie: cookies[0] })).body.revoked).toBe(0);
  });

  it('ends one other session; a second try, a foreign id or a bad id is 404', async () => {
    const { c, cookies } = await threeDevices();
    const other = await threeDevices(); // a different user
    const list = (await c.get(SESSIONS, cookies[0])).body.items as { id: string; current: boolean }[];
    const target = list.find((s) => !s.current)!;

    const res = await del(`${SESSIONS}/${target.id}`, cookies[0]);
    expect(res.status).toBe(204);
    expectContract(res, 'delete', `${SESSIONS}/{sessionId}`);
    expect((await c.get(SESSIONS, cookies[0])).body.items).toHaveLength(2);

    const again = await del(`${SESSIONS}/${target.id}`, cookies[0]);
    expect(again.status).toBe(404);
    expectContract(again, 'delete', `${SESSIONS}/{sessionId}`);
    expect(again.body.error.code).toBe('not_found');

    const foreignId = ((await other.c.get(SESSIONS, other.cookies[0])).body.items as { id: string }[])[0]!.id;
    expect((await del(`${SESSIONS}/${foreignId}`, cookies[0])).status).toBe(404);
    expect((await other.c.get('/v1/me', other.cookies[0])).status).toBe(200);

    expect((await del(`${SESSIONS}/not-a-uuid`, cookies[0])).status).toBe(404);
  });

  it('ending the current session clears the cookie', async () => {
    const { c, cookies } = await threeDevices();
    const current = ((await c.get(SESSIONS, cookies[1])).body.items as { id: string; current: boolean }[]).find((s) => s.current)!;
    const res = await del(`${SESSIONS}/${current.id}`, cookies[1]);
    expect(res.status).toBe(204);
    expect(String(res.headers['set-cookie'])).toMatch(/lso_session=;/);
    expect((await c.get('/v1/me', cookies[1])).status).toBe(401);
    expect((await c.get('/v1/me', cookies[0])).status).toBe(200);
  });

  it('expired sessions stop working', async () => {
    const { c, cookies } = await threeDevices();
    t.clock.advance(61 * 86400); // past the 60-day sliding window for all three
    expect((await c.get(SESSIONS, cookies[0])).status).toBe(401);
  });

  it('needs a session and the client header', async () => {
    const { c, cookies } = await threeDevices();
    const anon = await c.get(SESSIONS);
    expect(anon.status).toBe(401);
    expectContract(anon, 'get', SESSIONS);

    const noHeader = await request(t.app.getHttpServer()).post(REVOKE_ALL).set('Cookie', cookies[0]);
    expect(noHeader.status).toBe(403);
    expect(noHeader.body.error.code).toBe('client_header_missing');
    expect((await del(`${SESSIONS}/00000000-0000-4000-8000-000000000000`, cookies[0], false)).status).toBe(403);
  });
});

describe('device labels', () => {
  it('recognises common browsers and systems', () => {
    expect(describeDevice(IPHONE_CHROME).label).toBe('Chrome, iPhone');
    expect(describeDevice(WINDOWS_EDGE).label).toBe('Edge, Windows');
    expect(describeDevice(MAC_SAFARI).label).toBe('Safari, macOS');
    expect(
      describeDevice('Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120.0 YaBrowser/24.1 Mobile Safari/537.36').label,
    ).toBe('Yandex Browser, Android');
    expect(describeDevice(null)).toEqual({ browser: null, os: null, label: 'Unknown device' });
  });

  it('masks IPs', () => {
    expect(maskIp('95.56.12.7')).toBe('95.56.x.x');
    expect(maskIp('::ffff:10.0.0.5')).toBe('10.0.x.x');
    expect(maskIp('2a03:32c0:1:2::5')).toBe('2a03:32c0:…');
    expect(maskIp('::1')).toBeNull();
    expect(maskIp(null)).toBeNull();
  });
});
