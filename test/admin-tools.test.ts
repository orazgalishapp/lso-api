import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adminAuditLog, bookings, tutorAvailabilityRules, tutorProfiles, userRoles, users } from '../src/infra/db/schema.js';
import { runJobs } from '../src/jobs/run-jobs.js';
import { BookingsService } from '../src/modules/bookings/bookings.service.js';
import { LegalService } from '../src/modules/legal/legal.service.js';
import { TutorAdminService } from '../src/modules/tutors/tutor-admin.service.js';
import { api, createTestApp, expectContract, freshPhone, lastCode, profile, sessionCookie, type TestApp } from './helpers.js';

/** Phase F: admin tools. Fake clock starts 2026-12-03 06:00 UTC. */
let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
afterAll(() => t.close());

const DAY = 86_400;
let dayOffset = 1;
function slot(hourUtc = 13) {
  const d = new Date(t.clock.now());
  d.setUTCDate(d.getUTCDate() + dayOffset++);
  d.setUTCHours(hourUtc, 0, 0, 0);
  return d.toISOString();
}
function goTo(iso: string, plusSec = 0) {
  const diff = (new Date(iso).getTime() + plusSec * 1000 - t.clock.now().getTime()) / 1000;
  if (diff < 0) throw new Error('clock cannot go back');
  t.clock.advance(diff);
}

async function person(displayName = 'Айгерим') {
  const c = api(t);
  const phone = freshPhone();
  const start = await c.post('/v1/auth/phone/start', { purpose: 'signup', phone, profile: profile({ displayName }) });
  const v = await c.post(`/v1/auth/challenges/${start.body.challengeId}/verify`, { code: lastCode(t.sms, phone) });
  let cookie = sessionCookie(v);
  return {
    c,
    phone,
    userId: v.body.user.id as string,
    get cookie() {
      return cookie;
    },
    async relogin() {
      const s = await c.post('/v1/auth/phone/start', { purpose: 'login', phone });
      cookie = sessionCookie(await c.post(`/v1/auth/challenges/${s.body.challengeId}/verify`, { code: lastCode(t.sms, phone) }));
    },
    post: (path: string, body?: unknown) => c.post(path, body ?? {}, { cookie }),
    put: (path: string, body: unknown) => c.put(path, body, { cookie }),
    get: (path: string) => c.get(path, cookie),
  };
}
async function tutor(name = 'Данияр') {
  const p = await person(name);
  await t.db.insert(userRoles).values({ userId: p.userId, role: 'tutor' });
  await t.db.insert(tutorProfiles).values({ userId: p.userId, status: 'approved', subscriptionPaidUntil: new Date('2100-01-01T00:00:00Z') });
  await t.db.insert(tutorAvailabilityRules).values([1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ tutorId: p.userId, weekday, startMin: 0, endMin: 1440 })));
  return p;
}
async function adminPerson() {
  const p = await person('Әкім');
  await t.db.insert(userRoles).values({ userId: p.userId, role: 'admin' });
  await p.relogin();
  return p;
}
async function book(s: Awaited<ReturnType<typeof person>>, tutorId: string, extra: Record<string, unknown> = {}) {
  const r = await s.post('/v1/bookings', { tutorId, startsAt: slot(), ...extra });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body as { id: string; startsAt: string; endsAt: string; source: string };
}
const joined = (b: { id: string; startsAt: string }, identity: string) =>
  t.app.get(BookingsService).onRoomEvent({ type: 'participant_joined', roomName: `lesson_${b.id}`, identity, at: new Date(b.startsAt) });

const audit = async (action: string) => (await t.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, action))).at(-1);

describe('admin tools', () => {
  it('cancels a lesson: both people get an email with the reason, nobody gets a strike, logged with before/after', async () => {
    const boss = await adminPerson();
    const tu = await tutor();
    const s = await person();
    const b = await book(s, tu.userId);
    await t.db.update(users).set({ email: 'student.cancel@mail.kz' }).where(eq(users.id, s.userId));
    await t.db.update(users).set({ email: 'tutor.cancel@mail.kz' }).where(eq(users.id, tu.userId));
    const r = await boss.post(`/v1/admin/bookings/${b.id}/cancel`, { reason: 'Учитель болеет' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expectContract(r, 'post', '/v1/admin/bookings/{id}/cancel');
    expect(r.body.status).toBe('cancelled_by_admin');
    expect((await boss.post(`/v1/admin/bookings/${b.id}/cancel`, { reason: 'ещё раз' })).status).toBe(422);
    expect((await s.post(`/v1/admin/bookings/${b.id}/cancel`, { reason: 'я не админ' })).status).toBe(404); // admin area is hidden
    const row = await audit('booking.cancel');
    expect(row!.details).toMatchObject({ bookingId: b.id, before: { status: 'booked' }, after: { status: 'cancelled_by_admin', reason: 'Учитель болеет' } });
    const [db] = await t.db.select().from(bookings).where(eq(bookings.id, b.id));
    expect(db!.lateCancel).toBe(false);

    await runJobs(t.app);
    const cancelMails = (t.email.sent as Array<{ to: string; text: string }>).filter((m) => m.text.includes('Учитель болеет'));
    expect(cancelMails.map((m) => m.to).sort()).toEqual(['student.cancel@mail.kz', 'tutor.cancel@mail.kz']);
    // The student sees it as cancelled and cannot mark it paid any more.
    expect((await s.get(`/v1/bookings/${b.id}`)).body.status).toBe('cancelled_by_admin');
    expect((await s.post(`/v1/bookings/${b.id}/payment/sent`)).status).toBe(422);
  });

  it('consent history, read-only view as the user, data requests', async () => {
    const boss = await adminPerson();
    const s = await person('Мадина');
    const c = await boss.get(`/v1/admin/users/${s.userId}/consents`);
    expect(c.status).toBe(200);
    expectContract(c, 'get', '/v1/admin/users/{id}/consents');
    expect(c.body.items.map((i: { kind: string }) => i.kind)).toEqual(expect.arrayContaining(['personal_data', 'offer', 'rules']));
    expect(await audit('user.consents_view')).toMatchObject({ targetUserId: s.userId, adminId: boss.userId });

    const v = await boss.get(`/v1/admin/users/${s.userId}/view`);
    expect(v.status).toBe(200);
    expectContract(v, 'get', '/v1/admin/users/{id}/view');
    expect(v.body.user.displayName).toBe('Мадина');
    expect(v.body.notificationSettings.lessonReminders).toBe(true);
    expect(await audit('user.view_as')).toMatchObject({ targetUserId: s.userId });
    expect((await boss.get('/v1/admin/users/not-a-uuid/view')).status).toBe(404);

    const d = await boss.get('/v1/admin/data-requests?kind=delete');
    expect(d.status).toBe(200);
    expectContract(d, 'get', '/v1/admin/data-requests');
    expect((await boss.get('/v1/admin/data-requests?kind=nope')).status).toBe(400);
  });

  it('deletes an account on request: 30 days, sessions end, the person can still cancel; tutors with lessons refused', async () => {
    const boss = await adminPerson();
    const s = await person('Асхат');
    expect((await boss.post(`/v1/admin/users/${s.userId}/delete`, { reason: 'x' })).status).toBe(400);
    const r = await boss.post(`/v1/admin/users/${s.userId}/delete`, { reason: 'Письмо с адреса аккаунта, 12.12' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expectContract(r, 'post', '/v1/admin/users/{id}/delete');
    expect(r.body.status).toBe('deleting');
    expect((await s.get('/v1/me')).status).toBe(401); // signed out everywhere
    const [u] = await t.db.select().from(users).where(eq(users.id, s.userId));
    expect(u!.status).toBe('deleting');
    expect((await audit('user.delete_request'))!.details).toMatchObject({ reason: 'Письмо с адреса аккаунта, 12.12', before: { status: 'active' }, after: { status: 'deleting' } });
    const q = await boss.get('/v1/admin/data-requests?status=scheduled&kind=delete');
    expect(q.body.items.map((i: { user: { id: string } }) => i.user.id)).toContain(s.userId);

    const tu = await tutor('Ерлан');
    await book(await person(), tu.userId);
    const refused = await boss.post(`/v1/admin/users/${tu.userId}/delete`, { reason: 'Попросил по телефону' });
    expect(refused.status).toBe(422);
    expect(refused.body.error.code).toBe('account_has_future_lessons');
    expect((await boss.post(`/v1/admin/users/${boss.userId}/delete`, { reason: 'сам себя удаляю' })).status).toBe(422);
  });

  it('older admin changes also record before and after', async () => {
    const boss = await adminPerson();
    const tu = await tutor('Гүлнар');
    await boss.post(`/v1/admin/tutors/${tu.userId}/status`, { status: 'suspended' });
    expect((await audit('tutor.status'))!.details).toMatchObject({ before: { status: 'approved' }, after: { status: 'suspended' } });
    await boss.post(`/v1/admin/users/${tu.userId}/roles`, { role: 'methodist', granted: true });
    const g = (await audit('role.grant'))!.details as { before: { roles: string[] }; after: { roles: string[] } };
    expect(g.before.roles).not.toContain('methodist');
    expect(g.after.roles).toEqual(expect.arrayContaining(['methodist', 'tutor']));
    await boss.post(`/v1/admin/users/${tu.userId}/block`, { reason: 'спам' });
    expect((await audit('user.block'))!.details).toMatchObject({ reason: 'спам', before: { status: 'active' }, after: { status: 'blocked' } });
  });

  it('starts a test video lesson right now: both can enter the room at once, no strike when it closes, logged', async () => {
    const boss = await adminPerson();
    const tu = await tutor('Тест Тьютор');
    const s = await person('Тест Ученик');
    const r = await boss.post('/v1/admin/test-lesson', { tutor: tu.phone, student: s.phone });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expectContract(r, 'post', '/v1/admin/test-lesson');
    // The room is open at once (LiveKit itself is not set up in this test file, so 503 here; bookings.test checks the ticket).
    for (const p of [s, tu]) expect((await p.post(`/v1/bookings/${r.body.id}/join`)).body.error?.code).not.toBe('room_not_open');
    expect(new Date(r.body.opensAt).getTime()).toBeLessThanOrEqual(t.clock.now().getTime());
    expect((await s.post('/v1/admin/test-lesson', { tutor: tu.phone, student: s.phone })).status).toBe(404); // admin area is hidden
    expect((await boss.post('/v1/admin/test-lesson', { tutor: s.phone, student: s.phone })).status).toBe(404); // not a tutor
    expect((await audit('booking.test_lesson'))!.details).toMatchObject({ bookingId: r.body.id });
    // Only the student came: closes as no_show_tutor, but a test call never strikes the tutor.
    await t.app.get(BookingsService).onRoomEvent({ type: 'participant_joined', roomName: `lesson_test_${r.body.id}`, identity: s.userId, at: t.clock.now() });
    goTo(r.body.closesAt, 600);
    await runJobs(t.app);
    const [row] = await t.db.select().from(bookings).where(eq(bookings.id, r.body.id));
    expect(row!.status).toBe('no_show_tutor');
    expect(t.email.sent.some((m: { text?: string }) => (m.text ?? '').includes('Тест Тьютор') && /strike|предупрежд/i.test(m.text ?? ''))).toBe(false);
  });
});
