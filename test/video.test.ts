import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { AccessToken, TokenVerifier } from 'livekit-server-sdk';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { webhookEvents } from '../src/infra/db/schema.js';
import { WebhookEventsService } from '../src/modules/webhooks/webhook-events.service.js';
import { api, createTestApp, expectContract, freshPhone, lastCode, profile, sessionCookie, type TestApp } from './helpers.js';

const KEY = 'test-key';
const SECRET = 'test-livekit-secret-test-livekit-secret-00';
const LIVEKIT_ENV = {
  LIVEKIT_URL: 'http://localhost:7880',
  LIVEKIT_PUBLIC_URL: 'ws://localhost:7880',
  LIVEKIT_API_KEY: KEY,
  LIVEKIT_API_SECRET: SECRET,
};

let t: TestApp;
let off: TestApp;
beforeAll(async () => {
  t = await createTestApp(LIVEKIT_ENV);
  off = await createTestApp();
});
afterAll(async () => {
  await t.close();
  await off.close();
});

async function signIn(app: TestApp) {
  const c = api(app);
  const phone = freshPhone();
  const start = await c.post('/v1/auth/phone/start', { purpose: 'signup', phone, profile: profile() });
  expect(start.status, JSON.stringify(start.body)).toBe(201);
  const v = await c.post(`/v1/auth/challenges/${start.body.challengeId}/verify`, { code: lastCode(app.sms, phone) });
  return { c, cookie: sessionCookie(v), userId: v.body.user.id as string };
}

/** Builds a webhook exactly as a LiveKit server would: JSON body + JWT carrying its SHA-256. */
async function signedWebhook(event: Record<string, unknown>, secret = SECRET) {
  const body = JSON.stringify(event);
  const at = new AccessToken(KEY, secret);
  at.sha256 = createHash('sha256').update(body).digest('base64');
  return { body, auth: await at.toJwt() };
}

function postWebhook(app: TestApp, body: string, auth?: string) {
  let r = request(app.app.getHttpServer()).post('/v1/webhooks/livekit').set('Content-Type', 'application/webhook+json');
  if (auth) r = r.set('Authorization', auth);
  return r.send(body);
}

describe('device check room', () => {
  it('gives a one-person ticket for a private room, signed for this user only', async () => {
    const u = await signIn(t);
    const res = await u.c.post('/v1/video/device-check', undefined, { cookie: u.cookie });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expectContract(res, 'post', '/v1/video/device-check');
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body.serverUrl).toBe('ws://localhost:7880');
    expect(res.body.roomName).toMatch(/^check_[0-9a-f-]{36}$/);

    const claims = await new TokenVerifier(KEY, SECRET).verify(res.body.token);
    expect(claims.sub).toBe(u.userId);
    expect(claims.video).toMatchObject({ room: res.body.roomName, roomJoin: true, canPublish: true, canSubscribe: true, canPublishData: false });
    expect(claims.roomConfig?.maxParticipants).toBe(1);
    expect(claims.exp! - claims.nbf!).toBe(15 * 60);
    // No personal data in the token
    expect(JSON.stringify(claims)).not.toMatch(/\+7|@/);

    const again = await u.c.post('/v1/video/device-check', undefined, { cookie: u.cookie });
    expect(again.body.roomName).not.toBe(res.body.roomName);
  });

  it('needs a session and the client header', async () => {
    const c = api(t);
    const res = await c.post('/v1/video/device-check');
    expect(res.status).toBe(401);
    expectContract(res, 'post', '/v1/video/device-check');
    const u = await signIn(t);
    const noHeader = await request(t.app.getHttpServer()).post('/v1/video/device-check').set('Cookie', u.cookie);
    expect(noHeader.status).toBe(403);
    expect(noHeader.body.error.code).toBe('client_header_missing');
  });

  it('is limited to 20 per hour per user', async () => {
    const u = await signIn(t);
    for (let i = 0; i < 20; i++) expect((await u.c.post('/v1/video/device-check', undefined, { cookie: u.cookie })).status).toBe(201);
    const res = await u.c.post('/v1/video/device-check', undefined, { cookie: u.cookie });
    expect(res.status).toBe(429);
    expectContract(res, 'post', '/v1/video/device-check');
    t.clock.advance(3600);
    expect((await u.c.post('/v1/video/device-check', undefined, { cookie: u.cookie })).status).toBe(201);
  });

  it('answers 503 when video is not configured', async () => {
    const u = await signIn(off);
    const res = await u.c.post('/v1/video/device-check', undefined, { cookie: u.cookie });
    expect(res.status).toBe(503);
    expectContract(res, 'post', '/v1/video/device-check');
    expect(res.body.error.code).toBe('service_unavailable');
  });
});

describe('LiveKit webhooks', () => {
  const event = (id: string) => ({
    event: 'participant_joined',
    id,
    createdAt: '1796000000',
    room: { name: 'check_x', sid: 'RM_1' },
    participant: { identity: 'user-1', sid: 'PA_1' },
  });

  it('saves a signed event once, even if LiveKit sends it twice', async () => {
    const { body, auth } = await signedWebhook(event('EV_one'));
    const res = await postWebhook(t, body, auth);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expectContract(res, 'post', '/v1/webhooks/livekit');
    expect((await postWebhook(t, body, auth)).status).toBe(200);

    const rows = await t.db.select().from(webhookEvents).where(eq(webhookEvents.eventId, 'EV_one'));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ provider: 'livekit', type: 'participant_joined', processedAt: null });
    expect(rows[0]!.occurredAt?.toISOString()).toBe(new Date(1_796_000_000_000).toISOString());
    expect((rows[0]!.payload as { room: { name: string } }).room.name).toBe('check_x');
  });

  it('rejects unsigned, wrongly signed and tampered events', async () => {
    const { body, auth } = await signedWebhook(event('EV_bad'));
    expect((await postWebhook(t, body)).status).toBe(401);
    const wrong = await signedWebhook(event('EV_bad'), 'another-secret-another-secret-another-00');
    const res = await postWebhook(t, wrong.body, wrong.auth);
    expect(res.status).toBe(401);
    expectContract(res, 'post', '/v1/webhooks/livekit');
    expect((await postWebhook(t, body.replace('check_x', 'check_y'), auth)).status).toBe(401);
    expect(await t.db.select().from(webhookEvents).where(eq(webhookEvents.eventId, 'EV_bad'))).toHaveLength(0);
  });

  it('old events are deleted after 30 days', async () => {
    const { body, auth } = await signedWebhook(event('EV_old'));
    await postWebhook(t, body, auth);
    const svc = t.app.get(WebhookEventsService);
    t.clock.advance(29 * 86_400);
    await svc.purgeOld();
    expect(await t.db.select().from(webhookEvents).where(eq(webhookEvents.eventId, 'EV_old'))).toHaveLength(1);
    t.clock.advance(2 * 86_400);
    await svc.purgeOld();
    expect(await t.db.select().from(webhookEvents).where(eq(webhookEvents.eventId, 'EV_old'))).toHaveLength(0);
  });
});

describe('LiveKit config', () => {
  it('half-configured LiveKit is refused at start', async () => {
    await expect(createTestApp({ LIVEKIT_URL: 'http://localhost:7880' })).rejects.toThrow(/all four LIVEKIT_/);
  });
});
