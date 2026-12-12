import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { AccessToken } from 'livekit-server-sdk';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { lessonRecordings, tutorAvailabilityRules, tutorProfiles, userRoles } from '../src/infra/db/schema.js';
import { RecordingsService } from '../src/modules/bookings/recordings.service.js';
import { LiveKitService } from '../src/modules/video/livekit.service.js';
import { api, createTestApp, expectContract, freshPhone, lastCode, profile, sessionCookie, type TestApp } from './helpers.js';

const KEY = 'test-key';
const SECRET = 'test-livekit-secret-test-livekit-secret-00';
const DIR = mkdtempSync(path.join(tmpdir(), 'lso-rec-'));

let t: TestApp;
let start: ReturnType<typeof vi.fn>;
let stop: ReturnType<typeof vi.fn>;
let egressN = 0;
beforeAll(async () => {
  t = await createTestApp({
    LIVEKIT_URL: 'http://localhost:7880',
    LIVEKIT_PUBLIC_URL: 'ws://localhost:7880',
    LIVEKIT_API_KEY: KEY,
    LIVEKIT_API_SECRET: SECRET,
    RECORDINGS_DIR: DIR,
  });
  // No real LiveKit in tests: the recorder calls are fakes that remember what they were asked.
  const lk = t.app.get(LiveKitService);
  start = vi.fn(async () => `EG_${++egressN}`);
  stop = vi.fn(async () => undefined);
  lk.startRecording = start as unknown as LiveKitService['startRecording'];
  lk.stopRecording = stop as unknown as LiveKitService['stopRecording'];
});
afterAll(() => t.close());

let dayOffset = 1;
function slot() {
  const d = new Date(t.clock.now());
  d.setUTCDate(d.getUTCDate() + dayOffset++);
  d.setUTCHours(13, 0, 0, 0);
  return d.toISOString();
}

async function person(displayName = 'Айгерим Нурланқызы') {
  const c = api(t);
  const phone = freshPhone();
  const s = await c.post('/v1/auth/phone/start', { purpose: 'signup', phone, profile: profile({ displayName }) });
  const v = await c.post(`/v1/auth/challenges/${s.body.challengeId}/verify`, { code: lastCode(t.sms, phone) });
  const cookie = sessionCookie(v);
  return {
    userId: v.body.user.id as string,
    cookie,
    post: (p: string, body?: unknown) => c.post(p, body, { cookie }),
    put: (p: string, body: unknown) => c.put(p, body, { cookie }),
    get: (p: string) => c.get(p, cookie),
    del: (p: string) => c.del(p, cookie),
  };
}

async function lesson() {
  const s = await person();
  const tu = await person('Данияр Серікұлы');
  await t.db.insert(userRoles).values({ userId: tu.userId, role: 'tutor' });
  await t.db.insert(tutorProfiles).values({ userId: tu.userId, status: 'approved', subscriptionPaidUntil: new Date('2030-01-01T00:00:00Z') });
  await t.db.insert(tutorAvailabilityRules).values([1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ tutorId: tu.userId, weekday, startMin: 0, endMin: 1440 })));
  const res = await s.post('/v1/bookings', { tutorId: tu.userId, startsAt: slot() });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return { s, tu, b: res.body as { id: string; startsAt: string } };
}

function goTo(iso: string, plusSec = 0) {
  const diff = (new Date(iso).getTime() + plusSec * 1000 - t.clock.now().getTime()) / 1000;
  if (diff < 0) throw new Error('clock cannot go back');
  t.clock.advance(diff);
}

let eventN = 0;
async function webhook(payload: Record<string, unknown>) {
  const body = JSON.stringify({ id: `EV_rec_${++eventN}`, createdAt: String(Math.floor(t.clock.now().getTime() / 1000)), ...payload });
  const at = new AccessToken(KEY, SECRET);
  at.sha256 = createHash('sha256').update(body).digest('base64');
  const res = await request(t.app.getHttpServer())
    .post('/v1/webhooks/livekit')
    .set('Content-Type', 'application/webhook+json')
    .set('Authorization', await at.toJwt())
    .send(body);
  expect(res.status).toBe(200);
}
const joined = (bookingId: string, identity: string) =>
  webhook({ event: 'participant_joined', room: { name: `lesson_${bookingId}`, sid: 'RM_1' }, participant: { identity, sid: 'PA_1' } });
const egressEnded = (egressId: string, extra: Record<string, unknown>) => webhook({ event: 'egress_ended', egressInfo: { egressId, roomName: 'x', ...extra } });

const rows = (bookingId: string) => t.db.select().from(lessonRecordings).where(eq(lessonRecordings.bookingId, bookingId));

describe('recording a lesson', () => {
  it('starts only when both said yes AND the lesson is running; stops at the first "no"', async () => {
    const { s, tu, b } = await lesson();
    // Both agree before the lesson: nothing is recorded yet (no room).
    expect((await s.put(`/v1/bookings/${b.id}/recording-consent`, { granted: true })).status).toBe(200);
    expect((await tu.put(`/v1/bookings/${b.id}/recording-consent`, { granted: true })).body.recording.allowed).toBe(true);
    expect(start).not.toHaveBeenCalled();

    // The tutor enters → the lesson runs → recording starts, once (a second "entered" changes nothing).
    goTo(b.startsAt, -5 * 60);
    await joined(b.id, tu.userId);
    await joined(b.id, s.userId);
    expect(start).toHaveBeenCalledTimes(1);
    expect(start.mock.calls[0]![0]).toBe(`lesson_${b.id}`);
    expect((start.mock.calls[0]![1] as { filepath: string }).filepath).toMatch(/^\/out\/[0-9a-f-]{36}\.mp4$/);
    const [rec] = await rows(b.id);
    expect(rec).toMatchObject({ status: 'recording', egressId: `EG_${egressN}` });

    // The student says "no" → it stops at once.
    await s.put(`/v1/bookings/${b.id}/recording-consent`, { granted: false });
    expect(stop).toHaveBeenCalledWith(rec!.egressId);
    expect((await rows(b.id))[0]!.status).toBe('processing');

    // "Yes" again → a second part starts.
    await s.put(`/v1/bookings/${b.id}/recording-consent`, { granted: true });
    expect(await rows(b.id)).toHaveLength(2);
  });

  it('one "no" from the start means no recording at all', async () => {
    const { s, tu, b } = await lesson();
    start.mockClear();
    await s.put(`/v1/bookings/${b.id}/recording-consent`, { granted: true });
    await tu.put(`/v1/bookings/${b.id}/recording-consent`, { granted: false });
    goTo(b.startsAt, -5 * 60);
    await joined(b.id, tu.userId);
    expect(start).not.toHaveBeenCalled();
  });

  it('when the file is ready both people can list and watch it (with seeking), others get 404; either can delete it', async () => {
    const { s, tu, b } = await lesson();
    await s.put(`/v1/bookings/${b.id}/recording-consent`, { granted: true });
    await tu.put(`/v1/bookings/${b.id}/recording-consent`, { granted: true });
    goTo(b.startsAt, -60);
    await joined(b.id, s.userId);
    const [rec] = await rows(b.id);

    const listed = await s.get(`/v1/bookings/${b.id}/recordings`);
    expect(listed.status).toBe(200);
    expectContract(listed, 'get', '/v1/bookings/{bookingId}/recordings');
    expect(listed.body.items).toEqual([expect.objectContaining({ id: rec!.id, status: 'recording', durationSec: null })]);
    expect((await s.get(`/v1/bookings/${b.id}/recordings/${rec!.id}/file`)).status).toBe(404);

    // LiveKit says the file is done.
    writeFileSync(path.join(DIR, rec!.fileKey), Buffer.from('0123456789'));
    await egressEnded(rec!.egressId, { status: 'EGRESS_COMPLETE', fileResults: [{ filename: `/out/${rec!.fileKey}`, size: '10', duration: '3000000000' }] });
    const ready = (await tu.get(`/v1/bookings/${b.id}/recordings`)).body.items[0];
    expect(ready).toMatchObject({ status: 'ready', durationSec: 3, sizeBytes: 10 });
    expect(new Date(ready.deleteAfter).getTime() - new Date(ready.startedAt).getTime()).toBe(30 * 86_400_000);

    const whole = await request(t.app.getHttpServer()).get(`/v1/bookings/${b.id}/recordings/${rec!.id}/file`).set('Cookie', tu.cookie).set('X-LSO-Client', 'web');
    expect(whole.status).toBe(200);
    expect(whole.headers['content-type']).toBe('video/mp4');
    expect(whole.headers['cache-control']).toBe('private, no-store');
    const part = await request(t.app.getHttpServer())
      .get(`/v1/bookings/${b.id}/recordings/${rec!.id}/file`)
      .set('Cookie', s.cookie)
      .set('X-LSO-Client', 'web')
      .set('Range', 'bytes=2-5')
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(part.status).toBe(206);
    expect(part.headers['content-range']).toBe('bytes 2-5/10');
    expect((part.body as Buffer).toString()).toBe('2345');

    const stranger = await person();
    expect((await stranger.get(`/v1/bookings/${b.id}/recordings`)).status).toBe(404);
    expect((await stranger.del(`/v1/bookings/${b.id}/recordings/${rec!.id}`)).status).toBe(404);

    expect((await s.del(`/v1/bookings/${b.id}/recordings/${rec!.id}`)).status).toBe(204);
    expect(existsSync(path.join(DIR, rec!.fileKey))).toBe(false);
    expect((await tu.get(`/v1/bookings/${b.id}/recordings`)).body.items).toEqual([]);
  });

  it('a failed recording is marked failed; expired recordings are deleted by the purge job', async () => {
    const { s, tu, b } = await lesson();
    await s.put(`/v1/bookings/${b.id}/recording-consent`, { granted: true });
    await tu.put(`/v1/bookings/${b.id}/recording-consent`, { granted: true });
    goTo(b.startsAt, -60);
    await joined(b.id, s.userId);
    const [rec] = await rows(b.id);
    await egressEnded(rec!.egressId, { status: 'EGRESS_FAILED', error: 'no tracks' });
    expect((await rows(b.id))[0]).toMatchObject({ status: 'failed', error: 'no tracks' });

    t.clock.advance(31 * 86_400);
    expect(await t.app.get(RecordingsService).purgeExpired()).toBeGreaterThanOrEqual(1);
    expect(await rows(b.id)).toEqual([]);
  });
});
