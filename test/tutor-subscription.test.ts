import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { tutorAvailabilityRules, tutorSubscriptionPayments } from '../src/infra/db/schema.js';
import { addMonths, TutorAdminService } from '../src/modules/tutors/tutor-admin.service.js';
import { api, createTestApp, expectContract, freshPhone, lastCode, profile, sessionCookie, type TestApp } from './helpers.js';

/** Fake clock starts Thursday 2026-12-03 06:00 UTC. Model: vault `10 Бэкенд/09 Модель — подписка для преподавателей`. */
let t: TestApp;
let admin: TutorAdminService;
beforeAll(async () => {
  t = await createTestApp({ PHONE_AUTH: 'tutors_only' });
  admin = t.app.get(TutorAdminService);
});
afterAll(() => t.close());

async function signUp(role: 'student' | 'tutor', displayName: string) {
  const c = api(t);
  const phone = freshPhone();
  const start = await c.post('/v1/auth/phone/start', { purpose: 'signup', phone, profile: profile({ displayName, intent: { role } }) });
  expect(start.status, JSON.stringify(start.body)).toBe(201);
  const v = await c.post(`/v1/auth/challenges/${start.body.challengeId}/verify`, { code: lastCode(t.sms, phone) });
  const cookie = sessionCookie(v);
  return {
    phone,
    userId: v.body.user.id as string,
    post: (path: string, body?: unknown) => c.post(path, body, { cookie }),
    put: (path: string, body: unknown) => c.put(path, body, { cookie }),
    get: (path: string) => c.get(path, cookie),
  };
}

/** Students sign up by email in production; here a second app instance lets them use a phone for brevity. */
let everyone: TestApp;
beforeAll(async () => {
  everyone = await createTestApp();
});
afterAll(() => everyone.close());

describe('email only (PHONE_AUTH=off, the default)', () => {
  it('no sign-up or login by phone, no SMS; a teacher signs up by email; an admin can make any account a teacher', async () => {
    const off = await createTestApp({ PHONE_AUTH: 'off' });
    try {
      const c = api(off);
      const phone = freshPhone();
      const signup = await c.post('/v1/auth/phone/start', { purpose: 'signup', phone, profile: profile({ intent: { role: 'tutor' } }) });
      expect(signup.status).toBe(400);
      expect(signup.body.error.fields).toEqual([{ field: 'phone', code: 'validation_failed', params: { reason: 'phone_auth_disabled' } }]);
      const login = await c.post('/v1/auth/phone/start', { purpose: 'login', phone });
      expect(login.body.error.fields[0].params.reason).toBe('phone_auth_disabled');
      expect(off.sms.sent).toHaveLength(0);

      // Teacher by email ("Become a teacher" → sign-up with intent.role = tutor).
      const email = `teacher-${Date.now()}@mail.kz`;
      const s = await c.post('/v1/auth/email/signup', { email, password: 'Tau-Samal-2026', profile: profile({ intent: { role: 'tutor' } }) });
      expect(s.status).toBe(201);
      const v = await c.post(`/v1/auth/challenges/${s.body.challengeId}/verify`, { code: lastCode(off.email, email) });
      const cookie = sessionCookie(v);
      expect((await c.get('/v1/me/tutor-profile', cookie)).body.status).toBe('applicant');

      // A student account turned into a teacher by the admin; running it twice is fine.
      const st = `student-${Date.now()}@mail.kz`;
      const s2 = await c.post('/v1/auth/email/signup', { email: st, password: 'Tau-Samal-2026', profile: profile() });
      const v2 = await c.post(`/v1/auth/challenges/${s2.body.challengeId}/verify`, { code: lastCode(off.email, st) });
      const c2 = sessionCookie(v2);
      expect((await c.get('/v1/me/tutor-profile', c2)).status).toBe(403);
      const adm = off.app.get(TutorAdminService);
      await adm.makeTutor(st.toUpperCase());
      await adm.makeTutor(st);
      expect((await c.get('/v1/me/tutor-profile', c2)).body.status).toBe('applicant');
      await expect(adm.makeTutor('nobody@mail.kz')).rejects.toThrow('No active account');
    } finally {
      await off.close();
    }
  });
});

describe('SMS only for tutors', () => {
  it('a student cannot sign up by phone (no SMS is sent); a tutor can', async () => {
    const c = api(t);
    const phone = freshPhone();
    const res = await c.post('/v1/auth/phone/start', { purpose: 'signup', phone, profile: profile() });
    expect(res.status).toBe(400);
    expect(res.body.error.fields).toEqual([{ field: 'phone', code: 'validation_failed', params: { reason: 'phone_signup_tutors_only' } }]);
    expect(t.sms.sent.filter((m) => m.to === phone)).toHaveLength(0);

    const tutor = await signUp('tutor', 'Данияр');
    expect((await tutor.get('/v1/me/tutor-profile')).body.status).toBe('applicant');
  });
});

describe('tutor profile: price and Kaspi', () => {
  it('saves price, Kaspi phone and Kaspi Pay link; checks them; null clears', async () => {
    const tu = await signUp('tutor', 'Мадина');
    const empty = await tu.get('/v1/me/tutor-profile');
    expectContract(empty, 'get', '/v1/me/tutor-profile');
    expect(empty.body).toMatchObject({
      status: 'applicant',
      bio: '',
      lessonPriceKzt: null,
      kaspiPhone: null,
      kaspiPayUrl: null,
      kaspiPhoneShown: false,
      documentChecked: false,
      subscription: { status: 'none', paidUntil: null, priceKzt: 14_673 },
    });
    expect(empty.body.inviteCode).toMatch(/^[a-z2-9]{10}$/);

    // A Kaspi number needs the tutor's consent to show it to their students first (lawyer task Б4).
    const noConsent = await tu.put('/v1/me/tutor-profile', { kaspiPhone: '8 701 555 12 34' });
    expect(noConsent.status).toBe(422);
    expectContract(noConsent, 'put', '/v1/me/tutor-profile');
    expect(noConsent.body.error).toMatchObject({ code: 'consent_required', params: { kinds: ['tutor_payment_display'] } });
    await tu.post('/v1/me/consents', { documents: [{ kind: 'tutor_payment_display', version: '2026-12-01', granted: true }] });

    const ok = await tu.put('/v1/me/tutor-profile', { lessonPriceKzt: 5000, kaspiPhone: '8 701 555 12 34', kaspiPayUrl: 'https://pay.kaspi.kz/pay/abc123' });
    expect(ok.status).toBe(200);
    expectContract(ok, 'put', '/v1/me/tutor-profile');
    expect(ok.body).toMatchObject({ lessonPriceKzt: 5000, kaspiPhone: '+77015551234', kaspiPayUrl: 'https://pay.kaspi.kz/pay/abc123', bio: '' });

    // Only the fields sent change.
    const bio = await tu.put('/v1/me/tutor-profile', { bio: 'IELTS 8.0' });
    expect(bio.body).toMatchObject({ bio: 'IELTS 8.0', lessonPriceKzt: 5000, kaspiPhone: '+77015551234' });

    expect((await tu.put('/v1/me/tutor-profile', { kaspiPayUrl: 'https://evil.example/kaspi.kz' })).status).toBe(400);
    expect((await tu.put('/v1/me/tutor-profile', { kaspiPayUrl: 'http://pay.kaspi.kz/x' })).status).toBe(400);
    expect((await tu.put('/v1/me/tutor-profile', { kaspiPhone: '12345' })).body.error.fields[0]).toMatchObject({ field: 'kaspiPhone', code: 'phone_invalid' });
    expect((await tu.put('/v1/me/tutor-profile', { lessonPriceKzt: -1 })).status).toBe(400);

    const cleared = await tu.put('/v1/me/tutor-profile', { kaspiPhone: null, kaspiPayUrl: null, lessonPriceKzt: null });
    expect(cleared.body).toMatchObject({ kaspiPhone: null, kaspiPayUrl: null, lessonPriceKzt: null, bio: 'IELTS 8.0' });
  });
});

describe('subscription', () => {
  it('months are added in calendar terms', () => {
    expect(addMonths(new Date('2027-01-31T10:00:00Z'), 1).toISOString()).toBe('2027-02-28T10:00:00.000Z');
    expect(addMonths(new Date('2026-12-11T00:00:00Z'), 2).toISOString()).toBe('2027-02-11T00:00:00.000Z');
  });

  it('an approved tutor is hidden until the subscription is paid; payments extend from the old end; the end hides them again', async () => {
    const tu = await signUp('tutor', 'Ерлан');
    await tu.put('/v1/me/schedule', { rules: [{ weekday: 5, start: '18:00', end: '21:00' }] });
    await admin.setStatus(tu.phone, 'approved');
    // Students cannot sign up by phone on this instance; any signed-in person can view the catalogue.
    const viewer = await signUp('tutor', 'Viewer');
    const seen = async () => ((await viewer.get('/v1/tutors')).body.items as { id: string }[]).some((x) => x.id === tu.userId);

    expect(await seen()).toBe(false);
    expect((await viewer.get(`/v1/tutors/${tu.userId}`)).status).toBe(404);

    const trial = await admin.addSubscription(tu.phone, 1, 0, 'trial');
    expect(trial.paidUntil.toISOString()).toBe('2027-01-03T06:00:00.000Z');
    expect(await seen()).toBe(true);
    expect((await tu.get('/v1/me/tutor-profile')).body.subscription).toEqual({ status: 'active', paidUntil: '2027-01-03T06:00:00.000Z', priceKzt: 14_673 });

    // Paid before the end → continues from the old end. A wrong amount is accepted with a warning.
    const paid = await admin.addSubscription(tu.phone, 1, 14_000, 'manual', 'Kaspi 2026-12-20');
    expect(paid.paidUntil.toISOString()).toBe('2027-02-03T06:00:00.000Z');
    expect(paid.warning).toBe('expected 14673 ₸ for 1 month(s)');
    const rows = await t.db.select().from(tutorSubscriptionPayments).where(eq(tutorSubscriptionPayments.tutorId, tu.userId));
    expect(rows.map((r) => [r.method, r.amountKzt, r.months])).toEqual([
      ['trial', 0, 1],
      ['manual', 14_000, 1],
    ]);

    const toEnd = (Date.parse('2027-02-03T06:00:00Z') - t.clock.now().getTime()) / 1000;
    t.clock.advance(toEnd - 3 * 86_400); // 3 days before the end
    expect((await tu.get('/v1/me/tutor-profile')).body.subscription.status).toBe('expiring');
    t.clock.advance(3 * 86_400);
    expect((await tu.get('/v1/me/tutor-profile')).body.subscription.status).toBe('expired');
    // (The first viewer's session has lapsed after 60 idle days; a new person looks.)
    const later = await signUp('tutor', 'Later');
    expect(((await later.get('/v1/tutors')).body.items as { id: string }[]).some((x) => x.id === tu.userId)).toBe(false);

    await expect(admin.addSubscription('nobody@example.com', 1, 14_673, 'manual')).rejects.toThrow('No active tutor');
    await expect(admin.addSubscription(tu.phone, 0, 0, 'manual')).rejects.toThrow('months');
  });
});

describe('paying the tutor directly', () => {
  it('the student sees the Kaspi details inside the lesson; marks "paid"; the tutor confirms; cancelled lessons hide them', async () => {
    // Everyone may use phones on this instance, so a real student can book.
    const e = everyone;
    const eAdmin = e.app.get(TutorAdminService);
    const person = async (role: 'student' | 'tutor', name: string) => {
      const c = api(e);
      const phone = freshPhone();
      const start = await c.post('/v1/auth/phone/start', { purpose: 'signup', phone, profile: profile({ displayName: name, intent: { role } }) });
      const v = await c.post(`/v1/auth/challenges/${start.body.challengeId}/verify`, { code: lastCode(e.sms, phone) });
      const cookie = sessionCookie(v);
      return {
        phone,
        userId: v.body.user.id as string,
        post: (path: string, body?: unknown) => c.post(path, body, { cookie }),
        put: (path: string, body: unknown) => c.put(path, body, { cookie }),
        get: (path: string) => c.get(path, cookie),
      };
    };
    const tu = await person('tutor', 'Айжан Серікқызы');
    const st = await person('student', 'Асхат');
    const stranger = await person('student', 'Бөтен');
    await tu.put('/v1/me/schedule', { rules: [{ weekday: 5, start: '18:00', end: '21:00' }] });
    await tu.post('/v1/me/consents', { documents: [{ kind: 'tutor_payment_display', version: '2026-12-01', granted: true }] });
    await tu.put('/v1/me/tutor-profile', { lessonPriceKzt: 6000, kaspiPhone: '+7 701 555 99 88', kaspiPayUrl: 'https://kaspi.kz/pay/teacher-ip' });
    await eAdmin.setStatus(tu.phone, 'approved');
    await eAdmin.addSubscription(tu.phone, 1, 14_673, 'manual');
    expect(await e.db.select().from(tutorAvailabilityRules).where(eq(tutorAvailabilityRules.tutorId, tu.userId))).toHaveLength(1);

    const card = (await st.get('/v1/tutors')).body.items.find((x: { id: string }) => x.id === tu.userId);
    expect(card).toMatchObject({ lessonPriceKzt: 6000, paymentMethods: ['kaspi_transfer', 'kaspi_pay'] });
    expect(JSON.stringify(card)).not.toContain('555'); // no Kaspi number in the catalogue

    const booked = await st.post('/v1/bookings', { tutorId: tu.userId, startsAt: '2026-12-04T13:00:00.000Z' });
    expect(booked.status, JSON.stringify(booked.body)).toBe(201);
    expectContract(booked, 'post', '/v1/bookings');
    const id = booked.body.id as string;
    expect(booked.body.payment).toEqual({
      priceKzt: 6000,
      methods: ['kaspi_transfer', 'kaspi_pay'],
      kaspiPhone: '+77015559988',
      kaspiPayUrl: 'https://kaspi.kz/pay/teacher-ip',
      studentPaidAt: null,
      tutorReceivedAt: null,
    });
    // The tutor's own view does not repeat their details.
    expect((await tu.get(`/v1/bookings/${id}`)).body.payment).toMatchObject({ kaspiPhone: null, kaspiPayUrl: null });

    expect((await tu.post(`/v1/bookings/${id}/payment/sent`)).status).toBe(403);
    expect((await st.post(`/v1/bookings/${id}/payment/received`)).status).toBe(403);
    expect((await stranger.post(`/v1/bookings/${id}/payment/sent`)).status).toBe(404);

    const sent = await st.post(`/v1/bookings/${id}/payment/sent`);
    expect(sent.status).toBe(200);
    expectContract(sent, 'post', '/v1/bookings/{bookingId}/payment/sent');
    const sentAt = sent.body.payment.studentPaidAt;
    expect(sentAt).toBe(e.clock.now().toISOString());
    e.clock.advance(60);
    expect((await st.post(`/v1/bookings/${id}/payment/sent`)).body.payment.studentPaidAt).toBe(sentAt);
    const got = await tu.post(`/v1/bookings/${id}/payment/received`);
    expectContract(got, 'post', '/v1/bookings/{bookingId}/payment/received');
    expect(got.body.payment).toMatchObject({ studentPaidAt: sentAt, tutorReceivedAt: e.clock.now().toISOString() });

    // A second lesson, cancelled: no Kaspi details, no marks.
    const second = await st.post('/v1/bookings', { tutorId: tu.userId, startsAt: '2026-12-04T14:00:00.000Z' });
    await st.post(`/v1/bookings/${second.body.id}/cancel`, {});
    const cancelled = await st.get(`/v1/bookings/${second.body.id}`);
    expect(cancelled.body.payment).toMatchObject({ kaspiPhone: null, kaspiPayUrl: null });
    expect((await st.post(`/v1/bookings/${second.body.id}/payment/sent`)).status).toBe(422);
  });
});
