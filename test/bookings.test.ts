import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { strFromU8, unzipSync } from 'fflate';
import { AccessToken, TokenVerifier } from 'livekit-server-sdk';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bookings, tutorAvailabilityRules, tutorProfiles, userRoles, users, webhookEvents } from '../src/infra/db/schema.js';
import { AccountDeletionService } from '../src/modules/privacy/account-deletion.service.js';
import { BookingsService } from '../src/modules/bookings/bookings.service.js';
import { api, createTestApp, expectContract, freshPhone, lastCode, profile, sessionCookie, type TestApp } from './helpers.js';

const KEY = 'test-key';
const SECRET = 'test-livekit-secret-test-livekit-secret-00';

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp({
    LIVEKIT_URL: 'http://localhost:7880',
    LIVEKIT_PUBLIC_URL: 'ws://localhost:7880',
    LIVEKIT_API_KEY: KEY,
    LIVEKIT_API_SECRET: SECRET,
  });
});
afterAll(() => t.close());

const HOUR = 3600;
/** The fake clock starts 2026-12-03 06:00 UTC; each test books further ahead so lessons never collide by accident. */
let dayOffset = 1;
function slot(hourUtc = 13, minute = 0) {
  const d = new Date(t.clock.now());
  d.setUTCDate(d.getUTCDate() + dayOffset++);
  d.setUTCHours(hourUtc, minute, 0, 0);
  return d.toISOString();
}

async function person(displayName = 'Айгерим Нурланқызы') {
  const c = api(t);
  const phone = freshPhone();
  const start = await c.post('/v1/auth/phone/start', { purpose: 'signup', phone, profile: profile({ displayName }) });
  expect(start.status, JSON.stringify(start.body)).toBe(201);
  const v = await c.post(`/v1/auth/challenges/${start.body.challengeId}/verify`, { code: lastCode(t.sms, phone) });
  const userId = v.body.user.id as string;
  const cookie = sessionCookie(v);
  return {
    userId,
    phone,
    cookie,
    post: (path: string, body?: unknown, headers?: Record<string, string>) => c.post(path, body, { cookie, headers }),
    put: (path: string, body: unknown) => c.put(path, body, { cookie }),
    get: (path: string) => c.get(path, cookie),
  };
}

async function tutor(status = 'approved') {
  const p = await person('Данияр Серікұлы');
  await t.db.insert(userRoles).values({ userId: p.userId, role: 'tutor' });
  await t.db.insert(tutorProfiles).values({ userId: p.userId, status, subscriptionPaidUntil: new Date('2030-01-01T00:00:00Z') });
  // Free all day, every day: these tests are about booking rules, not the week template.
  await t.db.insert(tutorAvailabilityRules).values([1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ tutorId: p.userId, weekday, startMin: 0, endMin: 1440 })));
  return p;
}

async function book(student: Awaited<ReturnType<typeof person>>, tutorId: string, startsAt = slot()) {
  const res = await student.post('/v1/bookings', { tutorId, startsAt });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { id: string; startsAt: string; endsAt: string; room: { opensAt: string; closesAt: string } };
}

/** Moves the fake clock to a moment (never backwards). */
function goTo(iso: string, plusSec = 0) {
  const target = new Date(iso).getTime() + plusSec * 1000;
  const diff = (target - t.clock.now().getTime()) / 1000;
  if (diff < 0) throw new Error('clock cannot go back');
  t.clock.advance(diff);
}

describe('booking a lesson', () => {
  it('a student books an approved tutor; both see it with the other person’s first name', async () => {
    const s = await person();
    const tu = await tutor();
    const startsAt = slot(13, 15);
    const res = await s.post('/v1/bookings', { tutorId: tu.userId, startsAt });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expectContract(res, 'post', '/v1/bookings');
    expect(res.body).toMatchObject({
      status: 'booked',
      kind: 'regular',
      myRole: 'student',
      counterpart: { id: tu.userId, displayName: 'Данияр' },
      recording: { mine: null, theirs: null, allowed: false },
      lateCancel: false,
    });
    expect(new Date(res.body.endsAt).getTime() - new Date(res.body.startsAt).getTime()).toBe(50 * 60_000);
    expect(new Date(res.body.room.opensAt).getTime()).toBe(new Date(startsAt).getTime() - 10 * 60_000);

    const list = await tu.get('/v1/bookings');
    expect(list.status).toBe(200);
    expectContract(list, 'get', '/v1/bookings');
    expect(list.body.items).toHaveLength(1);
    expect(list.body.items[0]).toMatchObject({ id: res.body.id, myRole: 'tutor', counterpart: { id: s.userId, displayName: 'Айгерим' } });

    const one = await tu.get(`/v1/bookings/${res.body.id}`);
    expectContract(one, 'get', '/v1/bookings/{bookingId}');
    expect(one.body.id).toBe(res.body.id);
  });

  it('nobody else can see, cancel or join it', async () => {
    const s = await person();
    const tu = await tutor();
    const b = await book(s, tu.userId);
    const stranger = await person();
    for (const res of [
      await stranger.get(`/v1/bookings/${b.id}`),
      await stranger.post(`/v1/bookings/${b.id}/cancel`, {}),
      await stranger.post(`/v1/bookings/${b.id}/join`),
      await stranger.put(`/v1/bookings/${b.id}/recording-consent`, { granted: true }),
    ]) {
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('not_found');
    }
    expect((await stranger.get('/v1/bookings/not-a-uuid')).status).toBe(404);
    expect((await stranger.get('/v1/bookings')).body.items).toEqual([]);
  });

  it('only approved tutors can be booked, and only students can book', async () => {
    const s = await person();
    const applicant = await tutor('applicant');
    const res = await s.post('/v1/bookings', { tutorId: applicant.userId, startsAt: slot() });
    expect(res.status).toBe(404);
    expectContract(res, 'post', '/v1/bookings');
    // A plain student is not a tutor
    const other = await person();
    expect((await s.post('/v1/bookings', { tutorId: other.userId, startsAt: slot() })).status).toBe(404);
    // A tutor without the student role cannot book
    const tu = await tutor();
    await t.db.delete(userRoles).where(eq(userRoles.userId, tu.userId));
    await t.db.insert(userRoles).values({ userId: tu.userId, role: 'tutor' });
    const tu2 = await tutor();
    const forbidden = await tu.post('/v1/bookings', { tutorId: tu2.userId, startsAt: slot() });
    expect(forbidden.status).toBe(403);
    expectContract(forbidden, 'post', '/v1/bookings');
  });

  it('start time: 15-minute grid, at least 2 hours ahead, at most 60 days', async () => {
    const s = await person();
    const tu = await tutor();
    const now = t.clock.now().getTime();
    const at = (ms: number) => new Date(ms).toISOString();
    const cases: Array<[string, string]> = [
      [slot(13, 10), 'grid'],
      [at(now + HOUR * 1000), 'too_soon'],
      [at(Math.ceil((now + 61 * 86_400_000) / 900_000) * 900_000), 'too_far'],
    ];
    for (const [startsAt, reason] of cases) {
      const res = await s.post('/v1/bookings', { tutorId: tu.userId, startsAt });
      expect(res.status, startsAt).toBe(422);
      expectContract(res, 'post', '/v1/bookings');
      expect(res.body.error).toMatchObject({ code: 'booking_time_invalid', params: { reason } });
    }
    const bad = await s.post('/v1/bookings', { tutorId: tu.userId, startsAt: '2026-12-10 19:00' });
    expect(bad.status).toBe(400);
    // Kazakhstan time with offset works
    expect((await s.post('/v1/bookings', { tutorId: tu.userId, startsAt: '2026-12-20T19:00:00+05:00' })).status).toBe(201);
  });

  it('no double booking: same tutor or same student at overlapping times → 409, even in parallel', async () => {
    const tu = await tutor();
    const [a, b, c] = [await person(), await person(), await person()];
    const startsAt = slot(9);
    const results = await Promise.all([a, b, c].map((p) => p.post('/v1/bookings', { tutorId: tu.userId, startsAt })));
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    const conflict = results.find((r) => r.status === 409)!;
    expectContract(conflict, 'post', '/v1/bookings');
    expect(conflict.body.error.code).toBe('slot_taken');

    // 30 minutes later still overlaps a 50-minute lesson; one hour later is fine
    const later = new Date(new Date(startsAt).getTime() + 30 * 60_000).toISOString();
    expect((await a.post('/v1/bookings', { tutorId: tu.userId, startsAt: later })).status).toBe(409);
    const nextHour = new Date(new Date(startsAt).getTime() + 60 * 60_000).toISOString();
    expect((await a.post('/v1/bookings', { tutorId: tu.userId, startsAt: nextHour })).status).toBe(201);

    // The same student cannot be in two lessons at once, even with different tutors
    const winner = [a, b, c][results.findIndex((r) => r.status === 201)]!;
    const tu2 = await tutor();
    expect((await winner.post('/v1/bookings', { tutorId: tu2.userId, startsAt })).body.error.code).toBe('slot_taken');
  });

  it('a cancelled slot can be booked again; Idempotency-Key makes retries safe', async () => {
    const tu = await tutor();
    const s = await person();
    const startsAt = slot();
    const key = crypto.randomUUID();
    const first = await s.post('/v1/bookings', { tutorId: tu.userId, startsAt }, { 'Idempotency-Key': key });
    const retry = await s.post('/v1/bookings', { tutorId: tu.userId, startsAt }, { 'Idempotency-Key': key });
    expect(retry.status).toBe(201);
    expect(retry.body.id).toBe(first.body.id);
    await s.post(`/v1/bookings/${first.body.id}/cancel`, {});
    const other = await person();
    expect((await other.post('/v1/bookings', { tutorId: tu.userId, startsAt })).status).toBe(201);
  });
});

describe('cancelling', () => {
  it('free up to 12 hours before; later it is marked late; after the start it is refused', async () => {
    const s = await person();
    const tu = await tutor();
    const early = await book(s, tu.userId, slot(15));
    const res = await s.post(`/v1/bookings/${early.id}/cancel`, { reason: 'Заболела' });
    expect(res.status).toBe(200);
    expectContract(res, 'post', '/v1/bookings/{bookingId}/cancel');
    expect(res.body).toMatchObject({ status: 'cancelled_by_student', lateCancel: false });
    expect((await s.get('/v1/bookings?when=past')).body.items.map((b: { id: string }) => b.id)).toContain(early.id);

    const late = await book(s, tu.userId, slot(15));
    goTo(late.startsAt, -11 * HOUR);
    const byTutor = await tu.post(`/v1/bookings/${late.id}/cancel`);
    expect(byTutor.body).toMatchObject({ status: 'cancelled_by_tutor', lateCancel: true });

    const again = await s.post(`/v1/bookings/${late.id}/cancel`);
    expect(again.status).toBe(422);
    expectContract(again, 'post', '/v1/bookings/{bookingId}/cancel');
    expect(again.body.error.code).toBe('booking_not_cancellable');

    const started = await book(s, tu.userId, slot(15));
    goTo(started.startsAt, 60);
    expect((await s.post(`/v1/bookings/${started.id}/cancel`)).status).toBe(422);
  });
});

describe('recording consent', () => {
  it('recording is allowed only when both said yes; anyone can change their mind', async () => {
    const s = await person();
    const tu = await tutor();
    const b = await book(s, tu.userId);
    const r1 = await s.put(`/v1/bookings/${b.id}/recording-consent`, { granted: true });
    expect(r1.status).toBe(200);
    expectContract(r1, 'put', '/v1/bookings/{bookingId}/recording-consent');
    expect(r1.body.recording).toEqual({ mine: true, theirs: null, allowed: false });
    const r2 = await tu.put(`/v1/bookings/${b.id}/recording-consent`, { granted: true });
    expect(r2.body.recording).toEqual({ mine: true, theirs: true, allowed: true });
    const r3 = await s.put(`/v1/bookings/${b.id}/recording-consent`, { granted: false });
    expect(r3.body.recording).toEqual({ mine: false, theirs: true, allowed: false });
    expect((await s.put(`/v1/bookings/${b.id}/recording-consent`, { granted: 'yes' })).status).toBe(400);
  });
});

describe('lesson room', () => {
  it('opens 10 minutes before, gives each person a ticket with their role and data messages, closes 10 minutes after', async () => {
    const s = await person();
    const tu = await tutor();
    const b = await book(s, tu.userId, slot(14));

    goTo(b.room.opensAt, -60);
    const early = await s.post(`/v1/bookings/${b.id}/join`);
    expect(early.status).toBe(422);
    expectContract(early, 'post', '/v1/bookings/{bookingId}/join');
    expect(early.body.error).toMatchObject({ code: 'room_not_open', params: { opensAt: b.room.opensAt, closesAt: b.room.closesAt } });

    goTo(b.room.opensAt);
    const sj = await s.post(`/v1/bookings/${b.id}/join`);
    expect(sj.status, JSON.stringify(sj.body)).toBe(201);
    expectContract(sj, 'post', '/v1/bookings/{bookingId}/join');
    expect(sj.headers['cache-control']).toBe('private, no-store');
    expect(sj.body).toMatchObject({ bookingId: b.id, role: 'student', roomName: `lesson_${b.id}`, serverUrl: 'ws://localhost:7880' });
    const tj = await tu.post(`/v1/bookings/${b.id}/join`);
    expect(tj.body.role).toBe('tutor');
    expect(tj.body.roomName).toBe(sj.body.roomName);

    const verify = new TokenVerifier(KEY, SECRET);
    const sc = await verify.verify(sj.body.token);
    expect(sc.sub).toBe(s.userId);
    expect(sc.name).toBe('Айгерим');
    expect(sc.attributes).toEqual({ role: 'student', bookingId: b.id });
    expect(sc.video).toMatchObject({ room: `lesson_${b.id}`, roomJoin: true, canPublish: true, canSubscribe: true, canPublishData: true });
    expect(sc.video?.canPublishSources).toEqual(['camera', 'microphone', 'screen_share', 'screen_share_audio']);
    expect(sc.roomConfig?.maxParticipants).toBe(3);
    // Valid until the room closes (70 minutes from opening), no phone or email inside
    expect(sc.exp! - sc.nbf!).toBe(70 * 60);
    expect(JSON.stringify(sc)).not.toMatch(/\+7|@/);
    expect((await verify.verify(tj.body.token)).attributes?.role).toBe('tutor');

    goTo(b.room.closesAt);
    const closed = await s.post(`/v1/bookings/${b.id}/join`);
    expect(closed.body.error.code).toBe('room_not_open');
  });

  it('a cancelled lesson has no room', async () => {
    const s = await person();
    const tu = await tutor();
    const b = await book(s, tu.userId);
    await tu.post(`/v1/bookings/${b.id}/cancel`);
    goTo(b.room.opensAt, 60);
    expect((await s.post(`/v1/bookings/${b.id}/join`)).body.error.code).toBe('room_not_open');
  });

  it('the first person entering the room (LiveKit webhook) starts the lesson; strangers and repeats change nothing', async () => {
    const s = await person();
    const tu = await tutor();
    const b = await book(s, tu.userId);
    goTo(b.startsAt, -5 * 60);
    const send = async (id: string, identity: string, room = `lesson_${b.id}`) => {
      const body = JSON.stringify({
        event: 'participant_joined',
        id,
        createdAt: String(Math.floor(t.clock.now().getTime() / 1000)),
        room: { name: room, sid: 'RM_1' },
        participant: { identity, sid: 'PA_1' },
      });
      const at = new AccessToken(KEY, SECRET);
      at.sha256 = createHash('sha256').update(body).digest('base64');
      const res = await request(t.app.getHttpServer())
        .post('/v1/webhooks/livekit')
        .set('Content-Type', 'application/webhook+json')
        .set('Authorization', await at.toJwt())
        .send(body);
      expect(res.status).toBe(200);
    };
    const status = async () => (await t.db.select().from(bookings).where(eq(bookings.id, b.id)))[0]!;

    await send('EV_stranger', crypto.randomUUID());
    expect((await status()).status).toBe('booked');

    await send('EV_tutor_in', tu.userId);
    const row = await status();
    expect(row.status).toBe('in_progress');
    expect(row.startedAt?.toISOString()).toBe(t.clock.now().toISOString().replace(/\.\d+Z$/, '.000Z'));
    const [ev] = await t.db.select().from(webhookEvents).where(eq(webhookEvents.eventId, 'EV_tutor_in'));
    expect(ev!.processedAt).not.toBeNull();

    await send('EV_student_in', s.userId);
    expect((await status()).startedAt).toEqual(row.startedAt);

    // Still listed as upcoming while it runs, and the room still lets people in
    expect((await s.get('/v1/bookings')).body.items.map((x: { id: string }) => x.id)).toContain(b.id);
    expect((await s.post(`/v1/bookings/${b.id}/join`)).status).toBe(201);
    expect((await s.post(`/v1/bookings/${b.id}/cancel`)).status).toBe(422);
  });
});

describe('privacy', () => {
  it('"download my data" lists my lessons without the other person’s id or name', async () => {
    const s = await person();
    const tu = await tutor();
    await book(s, tu.userId);
    const res = await request(t.app.getHttpServer())
      .post('/v1/me/data-export')
      .set('Cookie', s.cookie)
      .set('X-LSO-Client', 'web')
      .buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(res.status).toBe(200);
    const lessons = strFromU8(unzipSync(new Uint8Array(res.body as Buffer))['lessons.csv']!);
    expect(lessons).toContain('my_role');
    expect(lessons).toContain('student,regular,booked');
    expect(lessons).not.toContain(tu.userId);
    expect(lessons).not.toContain('Данияр');
  });

  it('when an account is finally deleted, its booked lessons are cancelled and the tutor’s time is free again', async () => {
    const s = await person();
    const tu = await tutor();
    const startsAt = slot();
    const b = await book(s, tu.userId, startsAt);
    await t.db.update(users).set({ status: 'deleting', deletionScheduledAt: t.clock.now() }).where(eq(users.id, s.userId));
    expect(await t.app.get(AccountDeletionService).purgeDue()).toBeGreaterThanOrEqual(1);
    const [row] = await t.db.select().from(bookings).where(eq(bookings.id, b.id));
    expect(row).toMatchObject({ status: 'cancelled_by_student', cancelReason: 'account_deleted' });
    const other = await person();
    expect((await other.post('/v1/bookings', { tutorId: tu.userId, startsAt })).status).toBe(201);
    expect((await tu.get(`/v1/bookings/${b.id}`)).body.counterpart.displayName).toBe('deleted');
  });
});

describe('test lesson (admin command)', () => {
  it('starts in a few minutes, both can join right away; a clash is refused', async () => {
    const tu = await tutor();
    const st = await person();
    const svc = t.app.get(BookingsService);

    const r = await svc.createTestLesson(tu.phone, st.phone, 5);
    expect(r.startsAt.getTime() - t.clock.now().getTime()).toBeLessThanOrEqual(6 * 60_000);
    expect(r.opensAt.getTime()).toBeLessThanOrEqual(t.clock.now().getTime()); // room already open

    const sj = await st.post(`/v1/bookings/${r.id}/join`);
    expect(sj.status, JSON.stringify(sj.body)).toBe(201);
    expect(sj.body.role).toBe('student');
    const tj = await tu.post(`/v1/bookings/${r.id}/join`);
    expect(tj.status).toBe(201);
    expect(tj.body.role).toBe('tutor');

    await expect(svc.createTestLesson(tu.phone, st.phone, 10)).rejects.toMatchObject({ code: 'slot_taken' });
    await expect(svc.createTestLesson(st.phone, tu.phone, 5)).rejects.toMatchObject({ code: 'not_found' }); // roles swapped
    await expect(svc.createTestLesson(tu.phone, st.phone, 500)).rejects.toMatchObject({ code: 'validation_failed' });
  });
});
