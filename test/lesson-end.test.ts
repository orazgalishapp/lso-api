import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { bookings, notifications, userMistakes, tutorAvailabilityRules, tutorProfiles, userRoles } from '../src/infra/db/schema.js';
import { BookingsService } from '../src/modules/bookings/bookings.service.js';
import { LiveKitService } from '../src/modules/video/livekit.service.js';
import { api, createTestApp, expectContract, freshPhone, lastCode, profile, sessionCookie, type TestApp } from './helpers.js';

let t: TestApp;
const endRoom = vi.fn(async () => {});
beforeAll(async () => {
  t = await createTestApp({
    LIVEKIT_URL: 'http://localhost:7880',
    LIVEKIT_PUBLIC_URL: 'ws://localhost:7880',
    LIVEKIT_API_KEY: 'test-key',
    LIVEKIT_API_SECRET: 'test-livekit-secret-test-livekit-secret-00',
  });
  t.app.get(LiveKitService).endRoom = endRoom;
});
afterAll(() => t.close());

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
  const v = await c.post(`/v1/auth/challenges/${start.body.challengeId}/verify`, { code: lastCode(t.sms, phone) });
  const cookie = sessionCookie(v);
  return {
    userId: v.body.user.id as string,
    post: (path: string, body?: unknown) => c.post(path, body, { cookie }),
    put: (path: string, body: unknown) => c.put(path, body, { cookie }),
    get: (path: string) => c.get(path, cookie),
  };
}

async function tutor() {
  const p = await person('Данияр Серікұлы');
  await t.db.insert(userRoles).values({ userId: p.userId, role: 'tutor' });
  await t.db.insert(tutorProfiles).values({ userId: p.userId, status: 'approved', subscriptionPaidUntil: new Date('2030-01-01T00:00:00Z') });
  await t.db.insert(tutorAvailabilityRules).values([1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ tutorId: p.userId, weekday, startMin: 0, endMin: 1440 })));
  return p;
}

async function book(s: Awaited<ReturnType<typeof person>>, tutorId: string, startsAt = slot()) {
  const res = await s.post('/v1/bookings', { tutorId, startsAt });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { id: string; startsAt: string; endsAt: string; room: { opensAt: string; closesAt: string } };
}

function goTo(iso: string, plusSec = 0) {
  const diff = (new Date(iso).getTime() + plusSec * 1000 - t.clock.now().getTime()) / 1000;
  if (diff < 0) throw new Error('clock cannot go back');
  t.clock.advance(diff);
}

const joined = (bookingId: string, identity: string) =>
  t.app.get(BookingsService).onRoomEvent({ type: 'participant_joined', roomName: `lesson_${bookingId}`, identity, at: t.clock.now() });

describe('«Завершить урок»', () => {
  it('the tutor ends a lesson the student came to: completed at once, room closed, nobody can join again', async () => {
    const s = await person();
    const tu = await tutor();
    const b = await book(s, tu.userId);
    goTo(b.startsAt, 60);
    await joined(b.id, tu.userId);
    await joined(b.id, s.userId);
    expect((await s.post(`/v1/bookings/${b.id}/finish`)).status).toBe(403);

    endRoom.mockClear();
    const res = await tu.post(`/v1/bookings/${b.id}/finish`);
    expectContract(res, 'post', '/v1/bookings/{bookingId}/finish');
    expect(res.body).toMatchObject({ status: 'completed', canRate: false });
    expect(res.body.endedAt).not.toBeNull();
    expect(endRoom).toHaveBeenCalledWith(`lesson_${b.id}`);
    expect((await s.post(`/v1/bookings/${b.id}/join`)).body.error.code).toBe('room_not_open');
    expect((await tu.post(`/v1/bookings/${b.id}/finish`)).body.error.code).toBe('lesson_finished');
    // It is a past lesson now for both, and the student may rate it.
    const past = await s.get('/v1/bookings?when=past');
    expect(past.body.items.find((x: { id: string }) => x.id === b.id)).toMatchObject({ status: 'completed', canRate: true });
  });

  it('without the student the tutor must wait 15 minutes; then the lesson is a student no-show', async () => {
    const s = await person();
    const tu = await tutor();
    const b = await book(s, tu.userId);
    goTo(b.startsAt, 5 * 60);
    await joined(b.id, tu.userId);
    const early = await tu.post(`/v1/bookings/${b.id}/finish`);
    expect(early.status).toBe(422);
    expect(early.body.error.code).toBe('too_early_to_finish');
    goTo(b.startsAt, 15 * 60);
    expect((await tu.post(`/v1/bookings/${b.id}/finish`)).body.status).toBe('no_show_student');
  });

  it('a lesson whose room has not opened cannot be ended', async () => {
    const s = await person();
    const tu = await tutor();
    const b = await book(s, tu.userId);
    expect((await tu.post(`/v1/bookings/${b.id}/finish`)).body.error.code).toBe('lesson_finished');
  });
});

describe('rating a lesson', () => {
  it('the student rates a completed lesson; the tutor sees it; it can be changed for 7 days', async () => {
    const s = await person();
    const tu = await tutor();
    const b = await book(s, tu.userId);
    expect((await s.put(`/v1/bookings/${b.id}/rating`, { stars: 5 })).body.error.code).toBe('rating_closed');
    goTo(b.startsAt, 60);
    await joined(b.id, tu.userId);
    await joined(b.id, s.userId);
    await tu.post(`/v1/bookings/${b.id}/finish`);

    expect((await tu.put(`/v1/bookings/${b.id}/rating`, { stars: 5 })).status).toBe(403);
    expect((await s.put(`/v1/bookings/${b.id}/rating`, { stars: 6 })).status).toBe(400);
    expect((await s.put(`/v1/bookings/${b.id}/rating`, { stars: 4, tags: ['nice'] })).status).toBe(400);

    const res = await s.put(`/v1/bookings/${b.id}/rating`, { stars: 4, tags: ['clear', 'too_fast', 'clear'], comment: '  Хорошо, но быстро ' });
    expectContract(res, 'put', '/v1/bookings/{bookingId}/rating');
    expect(res.body.rating).toMatchObject({ stars: 4, tags: ['clear', 'too_fast'], comment: 'Хорошо, но быстро' });
    const seen = await tu.get(`/v1/bookings/${b.id}`);
    expect(seen.body).toMatchObject({ rating: { stars: 4 }, canRate: false });

    expect((await s.put(`/v1/bookings/${b.id}/rating`, { stars: 5 })).body.rating).toMatchObject({ stars: 5, tags: [], comment: '' });
    goTo(b.endsAt, 8 * 86400);
    expect((await s.put(`/v1/bookings/${b.id}/rating`, { stars: 1 })).body.error.code).toBe('rating_closed');
    expect((await s.get(`/v1/bookings/${b.id}`)).body).toMatchObject({ rating: { stars: 5 }, canRate: false });
  });
});

describe('moving a lesson («Перенести»)', () => {
  it('the student moves a lesson: the old one is cancelled as "rescheduled", the new one keeps plan and payment marks', async () => {
    const s = await person();
    const tu = await tutor();
    const b = await book(s, tu.userId, slot(13, 0));
    const plan = await tu.post('/v1/course/lessons/EL-02-04/plan');
    await tu.put(`/v1/bookings/${b.id}/plan`, { planId: plan.body.id });
    await s.post(`/v1/bookings/${b.id}/payment/sent`);

    expect((await tu.post(`/v1/bookings/${b.id}/reschedule`, { startsAt: b.startsAt })).status).toBe(403);
    expect((await s.post(`/v1/bookings/${b.id}/reschedule`, { startsAt: b.startsAt })).status).toBe(400);
    // 30 minutes later overlaps the old time: fine, the old lesson is cancelled in the same step.
    const later = new Date(new Date(b.startsAt).getTime() + 30 * 60_000).toISOString();
    const res = await s.post(`/v1/bookings/${b.id}/reschedule`, { startsAt: later });
    expectContract(res, 'post', '/v1/bookings/{bookingId}/reschedule');
    expect(res.body).toMatchObject({ status: 'booked', startsAt: later, rescheduledFromId: b.id, plan: { id: plan.body.id, courseLessonId: 'EL-02-04' } });
    expect(res.body.payment.studentPaidAt).not.toBeNull();

    const [old] = await t.db.select().from(bookings).where(eq(bookings.id, b.id));
    expect(old).toMatchObject({ status: 'cancelled_by_student', cancelReason: 'rescheduled', lateCancel: false });
    const mail = await t.db.select().from(notifications).where(eq(notifications.dedupeKey, `booking_rescheduled:${res.body.id}`));
    expect(mail[0]).toMatchObject({ userId: tu.userId, kind: 'booking_rescheduled' });
  });

  it('refuses a taken time (nothing changes), a bad time, and moving later than 12 hours before the start', async () => {
    const s = await person();
    const other = await person('Самал');
    const tu = await tutor();
    const b = await book(s, tu.userId, slot(9, 0));
    const taken = new Date(new Date(b.startsAt).getTime() + 3 * 3600_000).toISOString();
    await book(other, tu.userId, taken);

    const clash = await s.post(`/v1/bookings/${b.id}/reschedule`, { startsAt: taken });
    expect(clash.status).toBe(409);
    expect((await s.get(`/v1/bookings/${b.id}`)).body.status).toBe('booked');

    const offGrid = new Date(new Date(b.startsAt).getTime() + 7 * 60_000).toISOString();
    expect((await s.post(`/v1/bookings/${b.id}/reschedule`, { startsAt: offGrid })).body.error.params.reason).toBe('grid');

    goTo(b.startsAt, -11 * 3600);
    const late = await s.post(`/v1/bookings/${b.id}/reschedule`, { startsAt: new Date(new Date(b.startsAt).getTime() + 86400_000).toISOString() });
    expect(late.body.error.code).toBe('too_late_to_reschedule');
  });
});

describe('lesson quiz (homework after the lesson)', () => {
  it('a completed lesson queues the homework email; the student saves quiz results; first-try mistakes feed weak spots', async () => {
    const s = await person();
    const tu = await tutor();
    const b = await book(s, tu.userId);
    goTo(b.startsAt, 60);
    await joined(b.id, tu.userId);
    await joined(b.id, s.userId);
    const early = await s.put(`/v1/bookings/${b.id}/quiz`, { score: 1, total: 2 });
    expect(early.body.error.code).toBe('lesson_not_completed');
    await tu.post(`/v1/bookings/${b.id}/notes`, { kind: 'mistake', wrong: 'He work', right: 'He works', tag: 'tenses' });
    await tu.post(`/v1/bookings/${b.id}/finish`);

    const [mail] = await t.db.select().from(notifications).where(eq(notifications.dedupeKey, `lesson_homework:${b.id}`));
    expect(mail).toMatchObject({ userId: s.userId, kind: 'lesson_homework' });

    expect((await tu.put(`/v1/bookings/${b.id}/quiz`, { score: 1, total: 2 })).status).toBe(403);
    expect((await s.put(`/v1/bookings/${b.id}/quiz`, { score: 3, total: 2 })).status).toBe(400);

    const missed = [
      { kind: 'mistake', tag: 'tenses', wrong: 'He work', right: 'He works' },
      { kind: 'word', en: 'always', tr: 'всегда' },
    ];
    const first = await s.put(`/v1/bookings/${b.id}/quiz`, { score: 6, total: 8, missed });
    expectContract(first, 'put', '/v1/bookings/{bookingId}/quiz');
    expect(first.body.quiz).toMatchObject({ score: 6, total: 8, bestScore: 6, attempts: 1 });
    const again = await s.put(`/v1/bookings/${b.id}/quiz`, { score: 5, total: 8, missed });
    expect(again.body.quiz).toMatchObject({ score: 5, bestScore: 6, attempts: 2 });
    expect((await tu.get(`/v1/bookings/${b.id}`)).body.quiz).toMatchObject({ bestScore: 6 });

    const added = await t.db.select().from(userMistakes).where(and(eq(userMistakes.userId, s.userId), eq(userMistakes.source, 'exercise')));
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ tag: 'tenses', sourceId: b.id });
  });
});
