import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adminAuditLog, userRoles, users } from '../src/infra/db/schema.js';
import { api, createTestApp, expectContract, lastCode, profile, sessionCookie, type TestApp } from './helpers.js';

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp({ PHONE_AUTH: 'off' });
});
afterAll(() => t.close());

let n = 0;
async function account(role: 'student' | 'tutor' = 'student', name = 'Айгерим') {
  const c = api(t);
  const email = `p${++n}-${Date.now()}@mail.kz`;
  const s = await c.post('/v1/auth/email/signup', { email, password: 'Tau-Samal-2026', profile: profile({ displayName: name, intent: role === 'tutor' ? { role } : {} }) });
  const v = await c.post(`/v1/auth/challenges/${s.body.challengeId}/verify`, { code: lastCode(t.email, email) });
  return { c, email, userId: v.body.user.id as string, cookie: sessionCookie(v) };
}
async function login(c: ReturnType<typeof api>, email: string) {
  return sessionCookie(await c.post('/v1/auth/email/login', { email, password: 'Tau-Samal-2026' }));
}

describe('admin area', () => {
  it('is invisible to others; needs a fresh admin session; sees and fixes everything; logs it', async () => {
    const boss = await account('student', 'Әлішер');
    const student = await account('student', 'Асхат');
    const teacher = await account('tutor', 'Мадина');

    // Not an admin → the area does not exist.
    expect((await boss.c.get('/v1/admin/overview', boss.cookie)).status).toBe(404);

    // Made an admin on the server; the old long session is not enough.
    await t.db.insert(userRoles).values({ userId: boss.userId, role: 'admin' });
    const old = await boss.c.get('/v1/admin/overview', boss.cookie);
    expect(old.status).toBe(403);
    expect(old.body.error.code).toBe('reauth_required');

    // Logging in again gives a 12-hour admin session.
    const cookie = await login(boss.c, boss.email);
    const get = (p: string) => boss.c.get(p, cookie);
    const post = (p: string, body?: unknown) => boss.c.post(p, body ?? {}, { cookie });

    const ov = await get('/v1/admin/overview');
    expect(ov.status).toBe(200);
    expectContract(ov, 'get', '/v1/admin/overview');
    expect(ov.body).toMatchObject({ tutorApplicants: 1, subscriptionPriceKzt: 14_673 });

    const found = await get('/v1/admin/users?q=Асхат');
    expectContract(found, 'get', '/v1/admin/users');
    expect(found.body.items.map((u: { id: string }) => u.id)).toEqual([student.userId]);
    expect(JSON.stringify(found.body)).not.toContain('password');
    expect((await get('/v1/admin/users?role=tutor')).body.items.map((u: { id: string }) => u.id)).toEqual([teacher.userId]);

    // Teacher: approve + free month → visible to students.
    expect((await student.c.get('/v1/tutors', student.cookie)).body.items).toHaveLength(0);
    const ap = await post(`/v1/admin/tutors/${teacher.userId}/status`, { status: 'approved' });
    expectContract(ap, 'post', '/v1/admin/tutors/{id}/status');
    const sub = await post(`/v1/admin/tutors/${teacher.userId}/subscription`, { months: 1, amountKzt: 0, method: 'trial' });
    expect(sub.status).toBe(200);
    expectContract(sub, 'post', '/v1/admin/tutors/{id}/subscription');
    expect(sub.body.detail.tutor).toMatchObject({ status: 'approved', subscriptionActive: true });
    expect((await student.c.get('/v1/tutors', student.cookie)).body.items).toHaveLength(1);
    expect((await post(`/v1/admin/tutors/${teacher.userId}/subscription`, { months: 0, amountKzt: 0, method: 'trial' })).status).toBe(400);

    const tutors = await get('/v1/admin/tutors');
    expectContract(tutors, 'get', '/v1/admin/tutors');
    const pays = await get('/v1/admin/subscription-payments');
    expectContract(pays, 'get', '/v1/admin/subscription-payments');
    expect(pays.body.items[0]).toMatchObject({ method: 'trial', tutor: { id: teacher.userId } });

    // A lesson appears in the admin list with payment marks.
    const slot = (await student.c.get(`/v1/tutors/${teacher.userId}/slots`, student.cookie)).body.slots;
    expect(slot).toEqual([]); // no schedule yet — the admin list is still empty
    const lessons = await get('/v1/admin/bookings?when=all');
    expectContract(lessons, 'get', '/v1/admin/bookings');

    // Roles: make the student a teacher too; cannot drop own admin role.
    await t.db.update(users).set({ birthDate: '2009-06-01' }).where(eq(users.id, student.userId));
    const young = await post(`/v1/admin/users/${student.userId}/roles`, { role: 'tutor', granted: true });
    expectContract(young, 'post', '/v1/admin/users/{id}/roles');
    expect(young.body.error.code).toBe('under_18');
    await t.db.update(users).set({ birthDate: '1995-04-21' }).where(eq(users.id, student.userId));
    const role = await post(`/v1/admin/users/${student.userId}/roles`, { role: 'tutor', granted: true });
    expectContract(role, 'post', '/v1/admin/users/{id}/roles');
    expect(role.body.user.roles.sort()).toEqual(['student', 'tutor']);
    expect(role.body.tutor).toMatchObject({ status: 'applicant' });
    expect((await post(`/v1/admin/users/${boss.userId}/roles`, { role: 'admin', granted: false })).status).toBe(422);

    // A teacher whose role is taken away is not in the list and cannot be booked by a saved link; the role back = visible again.
    const roleOf = (granted: boolean) => post(`/v1/admin/users/${teacher.userId}/roles`, { role: 'tutor', granted });
    const startsAt = new Date(t.clock.now().getTime() + 48 * 3600_000).toISOString();
    const book = () => student.c.post('/v1/bookings', { tutorId: teacher.userId, startsAt }, { cookie: student.cookie });
    const before = await book();
    await roleOf(false);
    expect((await student.c.get('/v1/tutors', student.cookie)).body.items).toHaveLength(0);
    const after = await book();
    expect(after.status).toBe(404);
    expect(before.status).not.toBe(404);
    await roleOf(true);
    expect((await student.c.get('/v1/tutors', student.cookie)).body.items).toHaveLength(1);

    // Block → the person is signed out at once; unblock.
    const blocked = await post(`/v1/admin/users/${student.userId}/block`, { reason: 'test' });
    expectContract(blocked, 'post', '/v1/admin/users/{id}/block');
    expect(blocked.body.user).toMatchObject({ status: 'blocked', blockedReason: 'test' });
    expect((await student.c.get('/v1/me', student.cookie)).status).toBe(401);
    expect((await post(`/v1/admin/users/${boss.userId}/block`)).status).toBe(422);
    expect((await post(`/v1/admin/users/${student.userId}/unblock`)).body.user.status).toBe('active');

    const detail = await get(`/v1/admin/users/${teacher.userId}`);
    expectContract(detail, 'get', '/v1/admin/users/{id}');
    expect(detail.body.subscriptionPayments).toHaveLength(1);
    expect((await get('/v1/admin/users/00000000-0000-0000-0000-000000000000')).status).toBe(404);

    // Everything above is in the log, newest first.
    const log = await get('/v1/admin/audit-log');
    expectContract(log, 'get', '/v1/admin/audit-log');
    const actions = (log.body.items as { action: string }[]).map((x) => x.action);
    for (const a of ['tutor.status', 'tutor.subscription', 'role.grant', 'user.block', 'user.unblock', 'user.view']) expect(actions).toContain(a);
    const changes = (await get('/v1/admin/audit-log?changes=1')).body.items as { action: string }[];
    expect(changes.map((x) => x.action)).toContain('role.grant');
    expect(changes.some((x) => x.action === 'user.view')).toBe(false);
    expect((tutors.body.items as { id: string; roles: string[] }[]).find((x) => x.id === teacher.userId)?.roles).toContain('tutor');
    const rows = await t.db.select().from(adminAuditLog).where(eq(adminAuditLog.adminId, boss.userId));
    expect(rows.every((r) => r.ip)).toBe(true);

    // The admin session is 12 hours long, then it is over.
    t.clock.advance(12 * 3600 + 1);
    expect((await get('/v1/admin/overview')).status).toBe(401);
  });
});
