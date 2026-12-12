import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adminAuditLog, authSessions, bookings, otpRequests, tutorAvailabilityRules, tutorProfiles, userConsents, userRoles, users } from '../src/infra/db/schema.js';
import { runJobs } from '../src/jobs/run-jobs.js';
import { BookingsService } from '../src/modules/bookings/bookings.service.js';
import { LegalService } from '../src/modules/legal/legal.service.js';
import { TutorAdminService } from '../src/modules/tutors/tutor-admin.service.js';
import { api, createTestApp, expectContract, freshPhone, lastCode, profile, sessionCookie, type TestApp } from './helpers.js';

/** Lawyer tasks Б1–Б9 (vault `11 Юрист/07 Задания другим чатам`). Fake clock starts 2026-12-03 06:00 UTC. */
let t: TestApp;
beforeAll(async () => {
  t = await createTestApp({ CONSENT_EMAIL_PEPPER: 'consent-pepper-consent-pepper-consent-00' });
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

describe('Б4, Б8: my consents, new document versions', () => {
  it('lists my answers; accepts new versions; refuses withdrawing the main documents and old versions', async () => {
    const p = await person();
    const list = await p.get('/v1/me/consents');
    expect(list.status).toBe(200);
    expectContract(list, 'get', '/v1/me/consents');
    const byKind = Object.fromEntries(list.body.items.map((i: { kind: string }) => [i.kind, i]));
    expect(byKind.offer).toMatchObject({ granted: true, required: true, version: '2026-12-01' });
    expect(byKind.tutor_payment_display).toMatchObject({ granted: null, required: false });

    const no = await p.post('/v1/me/consents', { documents: [{ kind: 'offer', version: '2026-12-01', granted: false }] });
    expect(no.status).toBe(422);
    expectContract(no, 'post', '/v1/me/consents');
    const old = await p.post('/v1/me/consents', { documents: [{ kind: 'marketing', version: '2020-01-01', granted: true }] });
    expect(old.body.error.code).toBe('consent_outdated');
    const news = await p.post('/v1/me/consents', { documents: [{ kind: 'marketing', version: '2026-12-01', granted: true }] });
    expect(news.status).toBe(200);
    expectContract(news, 'post', '/v1/me/consents');
    expect(news.body.items.find((i: { kind: string }) => i.kind === 'marketing').granted).toBe(true);

  });

  it('after the lawyer approves new texts, the admin publishes them and everyone accepts again', async () => {
    const own = await createTestApp();
    try {
      const c = api(own);
      const phone = freshPhone();
      const start = await c.post('/v1/auth/phone/start', { purpose: 'signup', phone, profile: profile() });
      const cookie = sessionCookie(await c.post(`/v1/auth/challenges/${start.body.challengeId}/verify`, { code: lastCode(own.sms, phone) }));
      const legal = own.app.get(LegalService);
      expect(await legal.publishVersion('2027-01-15', ['offer'])).toEqual(['offer']);
      expect(await legal.publishVersion('2027-01-15', ['offer'])).toEqual([]); // twice is fine
      const me = await c.get('/v1/me', cookie);
      expect(me.body.documentsToAccept.map((d: { kind: string }) => d.kind)).toEqual(['offer']);
      const ok = await c.post('/v1/me/consents', { documents: [{ kind: 'offer', version: '2027-01-15', granted: true }] }, { cookie });
      expect(ok.status).toBe(200);
      expect((await c.get('/v1/me', cookie)).body.documentsToAccept).toEqual([]);
    } finally {
      await own.close();
    }
  });
});

describe('Б4: Kaspi number only with the tutor’s consent', () => {
  it('a withdrawn consent hides the number from students at once', async () => {
    const tu = await tutor();
    const s = await person('Асхат');
    await tu.post('/v1/me/consents', { documents: [{ kind: 'tutor_payment_display', version: '2026-12-01', granted: true }] });
    expect((await tu.put('/v1/me/tutor-profile', { kaspiPhone: '+7 701 111 22 33' })).body.kaspiPhoneShown).toBe(true);
    const b = await book(s, tu.userId);
    expect((await s.get(`/v1/bookings/${b.id}`)).body.payment.kaspiPhone).toBe('+77011112233');
    expect((await s.get(`/v1/tutors/${tu.userId}`)).body.paymentMethods).toEqual(['kaspi_transfer']);
    await tu.post('/v1/me/consents', { documents: [{ kind: 'tutor_payment_display', version: '2026-12-01', granted: false }] });
    expect((await s.get(`/v1/bookings/${b.id}`)).body.payment.kaspiPhone).toBeNull();
    expect((await s.get(`/v1/tutors/${tu.userId}`)).body.paymentMethods).toEqual([]);
    expect((await tu.get('/v1/me/tutor-profile')).body).toMatchObject({ kaspiPhone: '+77011112233', kaspiPhoneShown: false });
  });
});

describe('Б1: where the student came from', () => {
  it('the invite link marks the lesson and later lessons of the same pair; others stay "catalog"', async () => {
    const tu = await tutor();
    const invited = await person('Мадина');
    const other = await person('Берік');
    const { inviteCode } = (await tu.get('/v1/me/tutor-profile')).body;
    expect((await tu.get('/v1/me/tutor-profile')).body.inviteCode).toBe(inviteCode); // stable
    const first = await book(invited, tu.userId, { inviteCode });
    expect(first.source).toBe('tutor_invite');
    expect((await book(invited, tu.userId)).source).toBe('tutor_invite');
    expect((await book(other, tu.userId, { inviteCode: 'wrong-code' })).source).toBe('catalog');
    const view = await invited.get(`/v1/bookings/${first.id}`);
    expectContract(view, 'get', '/v1/bookings/{bookingId}');
  });
});

describe('lesson outcome and Б2: tutor reliability', () => {
  it('closes lessons by who came; 3 tutor no-shows or late cancels in 30 days → one alert for the admin, nothing switched off', async () => {
    const tu = await tutor('Сұлтан');
    const s = await person('Әсем');
    const both = await book(s, tu.userId);
    const studentOnly = await book(s, tu.userId);
    const nobody = await book(s, tu.userId);
    const studentOnly2 = await book(s, tu.userId);
    const late = await book(s, tu.userId);

    goTo(both.startsAt);
    await joined(both, s.userId);
    await joined(both, tu.userId);
    goTo(studentOnly.startsAt);
    await joined(studentOnly, s.userId);
    goTo(studentOnly2.startsAt);
    await joined(studentOnly2, s.userId);
    goTo(late.startsAt, -3600); // cancels one hour before → late
    expect((await tu.post(`/v1/bookings/${late.id}/cancel`, {})).body.lateCancel).toBe(true);
    goTo(late.endsAt, 3600);
    const report = await runJobs(t.app);
    expect(report.lessonsClosed).toBeGreaterThanOrEqual(4);
    const status = async (id: string) => (await t.db.select().from(bookings).where(eq(bookings.id, id)))[0]!.status;
    expect(await status(both.id)).toBe('completed');
    expect(await status(studentOnly.id)).toBe('no_show_tutor');
    expect(await status(nobody.id)).toBe('missed');

    const alerts = await t.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'tutor.strikes_alert'));
    expect(alerts.filter((a) => a.targetUserId === tu.userId)).toHaveLength(1);
    expect(alerts.find((a) => a.targetUserId === tu.userId)!.details).toMatchObject({ strikes: 3, windowDays: 30 });
    expect((await t.db.select().from(tutorProfiles).where(eq(tutorProfiles.userId, tu.userId)))[0]!.status).toBe('approved');

    const boss = await adminPerson();
    const ov = await boss.get('/v1/admin/overview');
    expectContract(ov, 'get', '/v1/admin/overview');
    expect(ov.body.tutorStrikeAlerts).toEqual([{ tutor: { id: tu.userId, displayName: 'Сұлтан' }, strikes: 3, windowDays: 30 }]);
    await runJobs(t.app); // running again writes no second alert
    expect((await t.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'tutor.strikes_alert'))).filter((a) => a.targetUserId === tu.userId)).toHaveLength(1);
  });
});

describe('Б3: complaints', () => {
  it('from the lesson start to 14 days after; one each; the other side answers once; the admin handles it (logged)', async () => {
    const tu = await tutor('Ерлан');
    const s = await person('Жанар');
    const stranger = await person('Бөтен');
    const b = await book(s, tu.userId);
    const body = { type: 'paid_no_lesson', text: 'Я оплатила, но преподаватель не пришёл.' };

    const early = await s.post(`/v1/bookings/${b.id}/complaints`, body);
    expect(early.status).toBe(422);
    expectContract(early, 'post', '/v1/bookings/{bookingId}/complaints');
    expect(early.body.error).toMatchObject({ code: 'complaint_not_allowed', params: { reason: 'too_early' } });

    goTo(b.endsAt, 3600);
    expect((await stranger.post(`/v1/bookings/${b.id}/complaints`, body)).status).toBe(404);
    expect((await s.post(`/v1/bookings/${b.id}/complaints`, { type: 'paid_no_lesson', text: 'short' })).status).toBe(400);
    const made = await s.post(`/v1/bookings/${b.id}/complaints`, body);
    expect(made.status).toBe(201);
    expectContract(made, 'post', '/v1/bookings/{bookingId}/complaints');
    expect(made.body).toMatchObject({ mine: true, status: 'new', reply: null });
    expect((await s.post(`/v1/bookings/${b.id}/complaints`, body)).body.error.params.reason).toBe('exists');

    const theirs = await tu.get(`/v1/bookings/${b.id}/complaints`);
    expectContract(theirs, 'get', '/v1/bookings/{bookingId}/complaints');
    expect(theirs.body.items).toHaveLength(1);
    expect(theirs.body.items[0].mine).toBe(false);
    expect((await s.post(`/v1/complaints/${made.body.id}/reply`, { text: 'нет' })).status).toBe(404); // only the other side
    const reply = await tu.post(`/v1/complaints/${made.body.id}/reply`, { text: 'Я ждал в комнате 15 минут.' });
    expect(reply.status).toBe(200);
    expectContract(reply, 'post', '/v1/complaints/{complaintId}/reply');
    expect((await tu.post(`/v1/complaints/${made.body.id}/reply`, { text: 'ещё' })).body.error.params.reason).toBe('replied');

    const boss = await adminPerson();
    const q = await boss.get('/v1/admin/complaints?status=new');
    expect(q.status).toBe(200);
    expectContract(q, 'get', '/v1/admin/complaints');
    expect(q.body.items[0]).toMatchObject({ authorRole: 'student', author: { id: s.userId }, against: { id: tu.userId } });
    const done = await boss.post(`/v1/admin/complaints/${made.body.id}/status`, { status: 'resolved', resolution: 'Урок перенесён, деньги учтены.' });
    expect(done.status).toBe(200);
    expectContract(done, 'post', '/v1/admin/complaints/{id}/status');
    const [entry] = await t.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'complaint.status'));
    expect(entry!.details).toMatchObject({ before: { status: 'new' }, after: { status: 'resolved' } });
    expect((await s.get(`/v1/bookings/${b.id}/complaints`)).body.items[0]).toMatchObject({ status: 'resolved', resolution: 'Урок перенесён, деньги учтены.' });

    // Too late: 14 days after the end.
    const b2 = await book(s, tu.userId);
    goTo(b2.endsAt, 15 * DAY);
    expect((await s.post(`/v1/bookings/${b2.id}/complaints`, body)).body.error.params).toMatchObject({ reason: 'too_late', windowDays: 14 });
  });
});

describe('Б5, Б7: document check and subscription refund', () => {
  it('keeps only type + last 4; refunds shorten the paid period in proportion; logged with before/after', async () => {
    const boss = await adminPerson();
    const tu = await person('Гүлнар');
    await t.app.get(TutorAdminService).makeTutor(tu.phone);
    const doc = await boss.post(`/v1/admin/tutors/${tu.userId}/document-check`, { documentType: 'id_card', last4: '12ab' });
    expect(doc.status).toBe(200);
    expectContract(doc, 'post', '/v1/admin/tutors/{id}/document-check');
    expect(doc.body.tutor.documentCheck).toMatchObject({ documentType: 'id_card', last4: '12AB' });
    expect((await boss.post(`/v1/admin/tutors/${tu.userId}/document-check`, { documentType: 'id_card', last4: '12345' })).status).toBe(400);

    const before = t.clock.now().getTime();
    await boss.post(`/v1/admin/tutors/${tu.userId}/subscription`, { months: 2, amountKzt: 29_346, method: 'manual' });
    const pays = await boss.get('/v1/admin/subscription-payments');
    const pay = pays.body.items.find((p: { tutor: { id: string } }) => p.tutor.id === tu.userId);
    const fullUntil = new Date(pay.periodTo).getTime();
    t.clock.advance(3 * DAY);
    await boss.relogin(); // the admin session lasts 12 hours
    const half = await boss.post(`/v1/admin/subscription-payments/${pay.id}/refund`, { amountKzt: 14_673, reason: 'Kaspi 15.12, по просьбе' });
    expect(half.status).toBe(200);
    expectContract(half, 'post', '/v1/admin/subscription-payments/{id}/refund');
    expect(half.body).toMatchObject({ hint: 'within_7_days', daysSincePayment: 3 });
    const halfUntil = new Date(half.body.paidUntil).getTime();
    expect(halfUntil).toBe(fullUntil - (fullUntil - before) / 2);
    const tooMuch = await boss.post(`/v1/admin/subscription-payments/${pay.id}/refund`, { amountKzt: 20_000, reason: 'ещё' });
    expect(tooMuch.status).toBe(422);
    expect(tooMuch.body.error.params).toEqual({ maxKzt: 14_673 });
    const [log] = await t.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'tutor.subscription_refund'));
    expect(log!.details).toMatchObject({ before: { paidUntil: new Date(fullUntil).toISOString() }, after: { paidUntil: half.body.paidUntil } });
    const ov = await boss.get('/v1/admin/overview');
    expect(ov.body.subscriptionRevenue30dKzt).toBeGreaterThanOrEqual(14_673);
    const list = await boss.get('/v1/admin/subscription-payments');
    expectContract(list, 'get', '/v1/admin/subscription-payments');
    expect(list.body.items[0]).toMatchObject({ method: 'refund', months: 0, refundOf: pay.id });
  });
});

describe('Б6: keeping periods', () => {
  it('anonymised accounts keep a keyed hash in the consent journal; journals are trimmed after their periods', async () => {
    const p = await person('Кетемін');
    const [u] = await t.db.select().from(users).where(eq(users.id, p.userId));
    await t.db.update(users).set({ status: 'deleting', deletionScheduledAt: t.clock.now() }).where(eq(users.id, p.userId));
    await runJobs(t.app);
    const rows = await t.db.select().from(userConsents).where(eq(userConsents.userId, p.userId));
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => /^[0-9a-f]{64}$/.test(r.subjectHash ?? ''))).toBe(true);
    expect(JSON.stringify(rows)).not.toContain(u!.phoneE164!);

    t.clock.advance(4 * 365 * DAY);
    const r = (await runJobs(t.app)).journalsTrimmed as Record<string, number>;
    expect(r.consents).toBeGreaterThan(0);
    expect(await t.db.select().from(userConsents).where(eq(userConsents.userId, p.userId))).toHaveLength(0);
    expect(await t.db.select().from(otpRequests)).toHaveLength(0);
    expect((await t.db.select().from(adminAuditLog)).length).toBe(0);
    expect((await t.db.select().from(authSessions)).length).toBe(0);
  });
});

describe('Phase C: a tutor cannot delete the account with future lessons', () => {
  it('asks to cancel them first', async () => {
    const tu = await tutor('Кетпейтін');
    const s = await person();
    const b = await book(s, tu.userId);
    const start = await tu.post('/v1/me/reauth', {});
    expect(start.status, JSON.stringify(start.body)).toBe(201);
    await tu.post(`/v1/me/reauth/${start.body.challengeId}/verify`, { code: lastCode(t.sms, tu.phone) });
    const del = await tu.post('/v1/me/deletion', {});
    expect(del.status).toBe(422);
    expectContract(del, 'post', '/v1/me/deletion');
    expect(del.body.error).toMatchObject({ code: 'account_has_future_lessons', params: { lessons: 1 } });
    await tu.post(`/v1/bookings/${b.id}/cancel`, {});
    expect((await tu.post('/v1/me/deletion', {})).status).toBe(200);
  });
});
