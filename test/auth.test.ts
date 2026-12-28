import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { otpRequests, userConsents, userRoles, users } from '../src/infra/db/schema.js';
import type { EmailMessage } from '../src/infra/messaging/senders.js';
import {
  api,
  createTestApp,
  DOCS,
  expectContract,
  freshEmail,
  freshPhone,
  lastCode,
  profile,
  sessionCookie,
  type TestApp,
} from './helpers.js';

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
afterAll(async () => t.close());

const START = '/v1/auth/phone/start';
const verifyPath = (id: string) => `/v1/auth/challenges/${id}/verify`;

async function phoneSignup(c: ReturnType<typeof api>, phone: string, over: Record<string, unknown> = {}) {
  const start = await c.post(START, { purpose: 'signup', phone, profile: profile(over) });
  expect(start.status, JSON.stringify(start.body)).toBe(201);
  const verify = await c.post(verifyPath(start.body.challengeId), { code: lastCode(t.sms, phone) });
  expect(verify.status, JSON.stringify(verify.body)).toBe(200);
  return { start, verify, cookie: sessionCookie(verify) };
}

describe('phone sign-up', () => {
  it('sends a code, creates the account, sets an HttpOnly cookie and serves /me', async () => {
    const c = api(t);
    const phone = freshPhone();
    const start = await c.post(START, { purpose: 'signup', phone: `8 ${phone.slice(2, 5)} ${phone.slice(5)}`, profile: profile() });
    expect(start.status).toBe(201);
    expectContract(start, 'post', START);
    expect(start.body.destinationMasked).toBe(`+7 ${phone.slice(2, 5)} *** ** ${phone.slice(-2)}`);
    expect(start.body.resendAfterSec).toBe(45);
    expect(t.sms.lastTo(phone)?.text).toContain('кодыңыз'); // uiLang kk

    const verify = await c.post(verifyPath(start.body.challengeId), { code: lastCode(t.sms, phone) });
    expect(verify.status).toBe(200);
    expectContract(verify, 'post', '/v1/auth/challenges/{challengeId}/verify');
    expect(verify.body).toMatchObject({ result: 'signed_in', accountExisted: false, next: { kind: 'onboarding' } });
    const setCookie = String(verify.headers['set-cookie']);
    expect(setCookie).toMatch(/lso_session=.+HttpOnly/);
    expect(setCookie).toMatch(/Secure/);
    expect(setCookie).toMatch(/SameSite=Lax/);

    const me = await c.get('/v1/me', sessionCookie(verify));
    expect(me.status).toBe(200);
    expectContract(me, 'get', '/v1/me');
    expect(me.headers['cache-control']).toBe('private, no-store');
    expect(me.body).toMatchObject({
      roles: ['student'],
      explainLang: 'kk',
      onboardingCompleted: false,
      entitlements: { source: 'trial', tariffCode: 'ai', status: 'trialing' },
    });

    const [user] = await t.db.select().from(users).where(eq(users.phoneE164, phone));
    expect(user?.phoneVerifiedAt).not.toBeNull();
    const consents = await t.db.select().from(userConsents).where(eq(userConsents.userId, user!.id));
    expect(consents).toHaveLength(3);
    const journal = await t.db.select().from(otpRequests).where(eq(otpRequests.challengeId, start.body.challengeId));
    expect(journal[0]?.status).toBe('verified');
    expect(JSON.stringify(journal)).not.toContain(phone.slice(2)); // only a hash of the number
  });

  it('refuses under-16 without sending an SMS, and blocks retries with another date for 24h', async () => {
    const c = api(t);
    const phone = freshPhone();
    const sent = t.sms.sent.length;
    const res = await c.post(START, { purpose: 'signup', phone, profile: profile({ birthDate: '2012-01-01' }) });
    expect(res.status).toBe(422);
    expectContract(res, 'post', START);
    expect(res.body.error.code).toBe('under_16');
    expect(t.sms.sent.length).toBe(sent);
    const retry = await c.post(START, { purpose: 'signup', phone, profile: profile() });
    expect(retry.body.error.code).toBe('under_16');
  });

  it('counts 16 years by the date in Almaty', async () => {
    // Clock is 2026-12-03 11:00 in Almaty. Born 2010-12-03 → exactly 16 today.
    const c = api(t);
    const ok = await c.post(START, { purpose: 'signup', phone: freshPhone(), profile: profile({ birthDate: '2010-12-03' }) });
    expect(ok.status).toBe(201);
    const young = await c.post(START, { purpose: 'signup', phone: freshPhone(), profile: profile({ birthDate: '2010-12-04' }) });
    expect(young.body.error.code).toBe('under_16');
  });

  it('teachers must be 18; at 16–17 a student account is still possible', async () => {
    const c = api(t);
    const tutor = { intent: { role: 'tutor' } };
    const phone = freshPhone();
    const young = await c.post(START, { purpose: 'signup', phone, profile: profile({ birthDate: '2008-12-04', ...tutor }) });
    expect(young.status).toBe(422);
    expectContract(young, 'post', START);
    expect(young.body.error).toMatchObject({ code: 'under_18', params: { minAge: 18 } });
    const retry = await c.post(START, { purpose: 'signup', phone, profile: profile(tutor) });
    expect(retry.body.error.code).toBe('under_18');
    expect((await c.post(START, { purpose: 'signup', phone, profile: profile({ birthDate: '2008-12-04' }) })).status).toBe(201);
    // 18 today in Almaty.
    expect((await c.post(START, { purpose: 'signup', phone: freshPhone(), profile: profile({ birthDate: '2008-12-03', ...tutor }) })).status).toBe(201);
  });

  it('requires the mandatory consents in their current versions', async () => {
    const c = api(t);
    const missing = await c.post(START, {
      purpose: 'signup',
      phone: freshPhone(),
      profile: profile({ acceptedDocuments: DOCS.slice(0, 2) }),
    });
    expect(missing.status).toBe(422);
    expect(missing.body.error).toMatchObject({ code: 'consent_required', params: { kinds: ['rules'] } });
    const outdated = await c.post(START, {
      purpose: 'signup',
      phone: freshPhone(),
      profile: profile({ acceptedDocuments: [...DOCS.slice(0, 2), { kind: 'rules', version: '2025-01-01' }] }),
    });
    expect(outdated.body.error.code).toBe('consent_outdated');
  });

  it('accepts only Kazakh mobile numbers', async () => {
    const c = api(t);
    for (const phone of ['+79161234567', '+7 727 123 45 67', '12345']) {
      const res = await c.post(START, { purpose: 'signup', phone, profile: profile() });
      expect(res.status, phone).toBe(400);
      expectContract(res, 'post', START);
      expect(res.body.error.code).toBe('phone_invalid');
      expect(res.body.error.fields).toEqual([{ field: 'phone', code: 'phone_invalid' }]);
    }
  });

  it('signs in to the existing account when the number is already registered', async () => {
    const c = api(t);
    const phone = freshPhone();
    await phoneSignup(c, phone);
    const again = await phoneSignup(c, phone, { displayName: 'Другое имя' });
    expect(again.verify.body.accountExisted).toBe(true);
    expect(again.verify.body.user.displayName).toBe('Айгерим');
    expect(await t.db.select().from(users).where(eq(users.phoneE164, phone))).toHaveLength(1);
  });

  it('routes new users by intent: test, checkout, tutor application', async () => {
    const c = api(t);
    const test = await phoneSignup(c, freshPhone(), { intent: { next: 'test' } });
    expect(test.verify.body.next).toEqual({ kind: 'test' });
    const plan = await phoneSignup(c, freshPhone(), { intent: { planCode: 'hybrid' } });
    expect(plan.verify.body.next).toEqual({ kind: 'checkout', planCode: 'hybrid' });
    const unknownPlan = await phoneSignup(c, freshPhone(), { intent: { planCode: 'nope' } });
    expect(unknownPlan.verify.body.next).toEqual({ kind: 'onboarding' });
    const tutor = await phoneSignup(c, freshPhone(), { intent: { role: 'tutor' } });
    expect(tutor.verify.body.next).toEqual({ kind: 'tutor_apply' });
    expect(tutor.verify.body.user).toMatchObject({ roles: ['tutor'], tutor: { status: 'applicant' } });
  });
});

describe('codes', () => {
  it('3 wrong codes burn the code and block the number for 10 minutes', async () => {
    const c = api(t);
    const phone = freshPhone();
    const start = await c.post(START, { purpose: 'signup', phone, profile: profile() });
    const right = lastCode(t.sms, phone);
    const wrong = right === '000000' ? '111111' : '000000';
    const r1 = await c.post(verifyPath(start.body.challengeId), { code: wrong });
    expect(r1.status).toBe(400);
    expectContract(r1, 'post', '/v1/auth/challenges/{challengeId}/verify');
    expect(r1.body.error).toMatchObject({ code: 'code_invalid', params: { attemptsLeft: 2 } });
    expect((await c.post(verifyPath(start.body.challengeId), { code: wrong })).body.error.params.attemptsLeft).toBe(1);
    const r3 = await c.post(verifyPath(start.body.challengeId), { code: wrong });
    expect(r3.status).toBe(429);
    expectContract(r3, 'post', '/v1/auth/challenges/{challengeId}/verify');
    expect(r3.body.error.code).toBe('too_many_attempts');
    expect(r3.headers['retry-after']).toBe('600');
    // The attempt is gone, so even the right code no longer works; the number is blocked for a new code.
    expect((await c.post(verifyPath(start.body.challengeId), { code: right })).body.error.code).toBe('challenge_not_found');
    expect((await c.post(START, { purpose: 'signup', phone, profile: profile() })).body.error.code).toBe('too_many_attempts');
    t.clock.advance(601);
    expect((await c.post(START, { purpose: 'signup', phone, profile: profile() })).status).toBe(201);
  });

  it('expires after 5 minutes', async () => {
    const c = api(t);
    const phone = freshPhone();
    const start = await c.post(START, { purpose: 'signup', phone, profile: profile() });
    t.clock.advance(301);
    const res = await c.post(verifyPath(start.body.challengeId), { code: lastCode(t.sms, phone) });
    expect(res.body.error.code).toBe('code_expired');
  });

  it('resend waits 45 seconds and replaces the old code', async () => {
    const c = api(t);
    const phone = freshPhone();
    const start = await c.post(START, { purpose: 'signup', phone, profile: profile() });
    const first = lastCode(t.sms, phone);
    const early = await c.post(`/v1/auth/challenges/${start.body.challengeId}/resend`);
    expect(early.status).toBe(429);
    expect(early.body.error.code).toBe('rate_limited');
    t.clock.advance(46);
    const again = await c.post(`/v1/auth/challenges/${start.body.challengeId}/resend`);
    expect(again.status).toBe(200);
    expectContract(again, 'post', '/v1/auth/challenges/{challengeId}/resend');
    const second = lastCode(t.sms, phone);
    if (first !== second) {
      expect((await c.post(verifyPath(start.body.challengeId), { code: first })).body.error.code).toBe('code_invalid');
    }
    expect((await c.post(verifyPath(start.body.challengeId), { code: second })).status).toBe(200);
  });

  it('limits SMS per number per hour', async () => {
    const phone = freshPhone();
    for (let i = 0; i < 5; i++) {
      expect((await api(t).post(START, { purpose: 'signup', phone, profile: profile() })).status).toBe(201);
    }
    const sixth = await api(t).post(START, { purpose: 'signup', phone, profile: profile() });
    expect(sixth.status).toBe(429);
    expect(sixth.body.error.code).toBe('rate_limited');
  });

  it('limits SMS per IP per hour', async () => {
    const c = api(t);
    for (let i = 0; i < 10; i++) await c.post(START, { purpose: 'signup', phone: freshPhone(), profile: profile() });
    const res = await c.post(START, { purpose: 'signup', phone: freshPhone(), profile: profile() });
    expect(res.body.error.code).toBe('rate_limited');
  });

  it('unknown challenge id → 404', async () => {
    const res = await api(t).post(verifyPath('00000000-0000-4000-8000-000000000000'), { code: '123456' });
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('challenge_not_found');
  });
});

describe('phone login', () => {
  it('unknown number → phone_not_registered, known number → signed in', async () => {
    const c = api(t);
    const unknown = await c.post(START, { purpose: 'login', phone: freshPhone() });
    expect(unknown.status).toBe(404);
    expectContract(unknown, 'post', START);
    expect(unknown.body.error.code).toBe('phone_not_registered');

    const phone = freshPhone();
    await phoneSignup(c, phone);
    const start = await c.post(START, { purpose: 'login', phone });
    expect(start.status).toBe(201);
    const v = await c.post(verifyPath(start.body.challengeId), { code: lastCode(t.sms, phone) });
    expect(v.body).toMatchObject({ result: 'signed_in', accountExisted: true, next: { kind: 'onboarding' } });
  });

  it('blocked account cannot log in', async () => {
    const c = api(t);
    const phone = freshPhone();
    await phoneSignup(c, phone);
    await t.db.update(users).set({ status: 'blocked' }).where(eq(users.phoneE164, phone));
    const res = await c.post(START, { purpose: 'login', phone });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('account_blocked');
  });
});

describe('email', () => {
  const SIGNUP = '/v1/auth/email/signup';
  const LOGIN = '/v1/auth/email/login';

  it('rejects weak passwords and bad emails', async () => {
    const c = api(t);
    const weak = await c.post(SIGNUP, { email: freshEmail(), password: 'qwerty123', profile: profile() });
    expect(weak.status).toBe(400);
    expectContract(weak, 'post', SIGNUP);
    expect(weak.body.error.code).toBe('password_weak');
    const short = await c.post(SIGNUP, { email: freshEmail(), password: 'Ab1!', profile: profile() });
    expect(short.body.error.code).toBe('password_weak');
    const bad = await c.post(SIGNUP, { email: 'not-an-email', password: 'long enough pass', profile: profile() });
    expect(bad.body.error.code).toBe('email_invalid');
  });

  it('signs up with an emailed code, then logs in with the password', async () => {
    const c = api(t);
    const email = freshEmail();
    const start = await c.post(SIGNUP, { email: email.toUpperCase(), password: 'Tau-Samal-2026', profile: profile({ uiLang: 'ru' }) });
    expect(start.status).toBe(201);
    expectContract(start, 'post', SIGNUP);
    expect(start.body).toMatchObject({ channel: 'email', destinationMasked: `u***@example.kz` });
    expect(t.email.lastTo(email)?.text).toContain('Ваш код');
    const v = await c.post(verifyPath(start.body.challengeId), { code: lastCode(t.email, email) });
    expect(v.body).toMatchObject({ result: 'signed_in', accountExisted: false });

    const login = await c.post(LOGIN, { email, password: 'Tau-Samal-2026' });
    expect(login.status).toBe(200);
    expectContract(login, 'post', LOGIN);
    expect(login.body.next).toEqual({ kind: 'onboarding' });
  });

  it('existing email: same answer, "you have an account" email, no usable code', async () => {
    const c = api(t);
    const email = freshEmail();
    const first = await c.post(SIGNUP, { email, password: 'Tau-Samal-2026', profile: profile() });
    await c.post(verifyPath(first.body.challengeId), { code: lastCode(t.email, email) });

    const again = await c.post(SIGNUP, { email, password: 'Another-Pass-77', profile: profile() });
    expect(again.status).toBe(201);
    expect(Object.keys(again.body).sort()).toEqual(Object.keys(first.body).sort());
    const mail = t.email.lastTo(email) as EmailMessage;
    expect(mail.code).toBeUndefined();
    expect(mail.subject).toContain('аккаунт');
    expect((await c.post(verifyPath(again.body.challengeId), { code: '123456' })).body.error.code).toBe('code_invalid');
  });

  it('wrong password → invalid_credentials; 5 failures → 15-minute pause', async () => {
    const c = api(t);
    const email = freshEmail();
    const s = await c.post(SIGNUP, { email, password: 'Tau-Samal-2026', profile: profile() });
    await c.post(verifyPath(s.body.challengeId), { code: lastCode(t.email, email) });
    for (let i = 0; i < 5; i++) {
      const r = await api(t).post(LOGIN, { email, password: 'wrong-password' });
      expect(r.status).toBe(400);
      expect(r.body.error.code).toBe('invalid_credentials');
    }
    const locked = await api(t).post(LOGIN, { email, password: 'Tau-Samal-2026' });
    expect(locked.status).toBe(429);
    expect(locked.body.error.code).toBe('too_many_attempts');
    t.clock.advance(15 * 60 + 1);
    expect((await api(t).post(LOGIN, { email, password: 'Tau-Samal-2026' })).status).toBe(200);
  });

  it('unknown email gives the same error as a wrong password', async () => {
    const res = await api(t).post(LOGIN, { email: freshEmail(), password: 'whatever-pass' });
    expect(res.body.error.code).toBe('invalid_credentials');
  });
});

describe('password reset', () => {
  const RESET = '/v1/auth/password-reset/start';
  const COMPLETE = '/v1/auth/password-reset/complete';

  it('email → code → new password; other sessions are closed', async () => {
    const c = api(t);
    const email = freshEmail();
    const s = await c.post('/v1/auth/email/signup', { email, password: 'Tau-Samal-2026', profile: profile() });
    const oldSession = sessionCookie(await c.post(verifyPath(s.body.challengeId), { code: lastCode(t.email, email) }));

    const start = await c.post(RESET, { contact: email });
    expect(start.status).toBe(200);
    expectContract(start, 'post', RESET);
    expect(start.body.next).toBe('enter_code');
    // The reset email says what the code is for (not "if you did not sign up").
    const resetMail = t.email.lastTo(email) as { subject: string; text: string };
    expect(resetMail.subject).toBe('UiLearn: құпиясөзді қалпына келтіру');
    expect(resetMail.text).toContain('Құпиясөзді қалпына келтіру коды');
    const v = await c.post(verifyPath(start.body.challenge.challengeId), { code: lastCode(t.email, email) });
    expect(v.body.result).toBe('reset_allowed');
    expectContract(v, 'post', '/v1/auth/challenges/{challengeId}/verify');

    const weak = await c.post(COMPLETE, { resetToken: v.body.resetToken, newPassword: 'password' });
    expect(weak.body.error.code).toBe('password_weak');
    const done = await c.post(COMPLETE, { resetToken: v.body.resetToken, newPassword: 'Kok-Tobe-2027' });
    expect(done.status).toBe(200);
    expectContract(done, 'post', COMPLETE);
    expect((await c.get('/v1/me', oldSession)).status).toBe(401);
    expect((await c.get('/v1/me', sessionCookie(done))).status).toBe(200);
    expect((await c.post(COMPLETE, { resetToken: v.body.resetToken, newPassword: 'Kok-Tobe-2028' })).body.error.code).toBe(
      'reset_token_invalid',
    );
    expect((await api(t).post('/v1/auth/email/login', { email, password: 'Kok-Tobe-2027' })).status).toBe(200);
  });

  it('phone → log in by code; unknown email → same answer, nothing sent', async () => {
    const c = api(t);
    const phone = await c.post(RESET, { contact: '+7 701 555 44 33' });
    expect(phone.body).toEqual({ next: 'login_by_code' });
    expectContract(phone, 'post', RESET);
    const email = freshEmail();
    const sent = t.email.sent.length;
    const unknown = await c.post(RESET, { contact: email });
    expect(unknown.body.next).toBe('enter_code');
    expect(t.email.sent.length).toBe(sent);
  });
});

describe('sessions', () => {
  it('logout closes the session', async () => {
    const c = api(t);
    const { cookie } = await phoneSignup(c, freshPhone());
    const out = await c.post('/v1/auth/logout', undefined, { cookie });
    expect(out.status).toBe(204);
    expect(String(out.headers['set-cookie'])).toMatch(/lso_session=;/);
    const me = await c.get('/v1/me', cookie);
    expect(me.status).toBe(401);
    expectContract(me, 'get', '/v1/me');
    expect(me.body.error.code).toBe('unauthenticated');
  });

  it('expires after 60 days without visits, stays alive with visits, ends at 180 days', async () => {
    const c = api(t);
    const { cookie } = await phoneSignup(c, freshPhone());
    for (let i = 0; i < 3; i++) {
      t.clock.advance(50 * 86400);
      expect((await c.get('/v1/me', cookie)).status, `visit ${i}`).toBe(200);
    }
    t.clock.advance(31 * 86400); // day 181
    expect((await c.get('/v1/me', cookie)).status).toBe(401);

    const other = await phoneSignup(c, freshPhone());
    t.clock.advance(61 * 86400);
    expect((await c.get('/v1/me', other.cookie)).status).toBe(401);
  });

  it('staff sessions last 12 hours', async () => {
    const c = api(t);
    const phone = freshPhone();
    const { verify } = await phoneSignup(c, phone);
    await t.db.insert(userRoles).values({ userId: verify.body.user.id, role: 'admin' });
    const start = await c.post(START, { purpose: 'login', phone });
    const v = await c.post(verifyPath(start.body.challengeId), { code: lastCode(t.sms, phone) });
    expect(v.body.next).toEqual({ kind: 'admin_home' });
    t.clock.advance(12 * 3600 + 1);
    expect((await c.get('/v1/me', sessionCookie(v))).status).toBe(401);
  });

  it('after the 7-day trial the user is on the free tier', async () => {
    const c = api(t);
    const { cookie } = await phoneSignup(c, freshPhone());
    t.clock.advance(7 * 86400 + 60);
    const me = await c.get('/v1/me', cookie);
    expect(me.body.entitlements).toMatchObject({ source: 'free', tariffCode: 'free', limits: { gamesPerDay: 3 } });
  });
});

describe('request rules', () => {
  it('changing requests need X-LSO-Client and our Origin', async () => {
    const server = t.app.getHttpServer();
    const { default: request } = await import('supertest');
    const noHeader = await request(server).post(START).send({ purpose: 'login', phone: freshPhone() });
    expect(noHeader.status).toBe(403);
    expect(noHeader.body.error.code).toBe('client_header_missing');
    const badOrigin = await request(server)
      .post(START)
      .set('X-LSO-Client', 'web')
      .set('Origin', 'https://evil.example')
      .send({ purpose: 'login', phone: freshPhone() });
    expect(badOrigin.body.error.code).toBe('forbidden');
  });

  it('broken JSON and unknown routes use the error format', async () => {
    const c = api(t);
    const broken = await c.post(START).set('Content-Type', 'application/json').send('{"purpose":');
    expect(broken.status).toBe(400);
    expect(broken.body.error).toMatchObject({ code: 'validation_failed', status: 400 });
    const missing = await c.get('/v1/nothing-here');
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('not_found');
    expect(missing.body.error.requestId).toBe(missing.headers['x-request-id']);
  });

  it('keeps a valid incoming X-Request-Id', async () => {
    const res = await api(t).get('/v1/legal/documents').set('X-Request-Id', 'web_abc12345');
    expect(res.headers['x-request-id']).toBe('web_abc12345');
  });
});

describe('SMS budget', () => {
  it('above the daily budget every new SMS needs the captcha', async () => {
    const small = await createTestApp({ SMS_DAILY_BUDGET: '1' });
    try {
      expect((await api(small).post(START, { purpose: 'signup', phone: freshPhone(), profile: profile() })).status).toBe(201);
      const blocked = await api(small).post(START, { purpose: 'signup', phone: freshPhone(), profile: profile() });
      expect(blocked.status).toBe(403);
      expect(blocked.body.error.code).toBe('challenge_required');
      const withCaptcha = await api(small).post(START, {
        purpose: 'signup',
        phone: freshPhone(),
        profile: profile(),
        captchaToken: 'dev-captcha-ok',
      });
      expect(withCaptcha.status).toBe(201);
    } finally {
      await small.close();
    }
  });
});

describe('DEV_SHOW_CODES (local testing without SMS)', () => {
  it('returns the code in the answer only when switched on', async () => {
    const { createTestApp: make } = await import('./helpers.js');
    const on = await make({ DEV_SHOW_CODES: 'true' });
    const off = await make();
    try {
      for (const [app, shown] of [[on, true], [off, false]] as const) {
        const phone = freshPhone();
        const res = await api(app).post('/v1/auth/phone/start', { purpose: 'signup', phone, profile: profile() });
        expect(res.status).toBe(201);
        expectContract(res, 'post', '/v1/auth/phone/start');
        if (shown) expect(res.body.devCode).toBe(lastCode(app.sms, phone));
        else expect(res.body).not.toHaveProperty('devCode');
      }
    } finally {
      await on.close();
      await off.close();
    }
  });

  it('is refused in production', async () => {
    const { loadConfig } = await import('../src/config/config.js');
    expect(() =>
      loadConfig({ NODE_ENV: 'production', DATABASE_URL: 'postgres://x', REDIS_URL: 'redis://x', OTP_PEPPER: 'p'.repeat(40), ALLOWED_ORIGINS: 'https://lso.kz', DEV_SHOW_CODES: 'true' }),
    ).toThrow(/DEV_SHOW_CODES/);
  });
});

describe('DEV_CODE_EMAILS (closed beta: on-screen codes only for test addresses)', () => {
  it('shows the code for a listed .test address and never for a real one, including password reset', async () => {
    const { createTestApp: make } = await import('./helpers.js');
    const beta = await make({ DEV_SHOW_CODES: 'true', DEV_CODE_EMAILS: '@uilearn.test' });
    try {
      const c = api(beta);
      const testEmail = `tester${Date.now()}@uilearn.test`;
      const listed = await c.post('/v1/auth/email/signup', { email: testEmail, password: 'Tau-Samal-2026', profile: profile() });
      expect(listed.status).toBe(201);
      expect(listed.body.devCode).toBe(lastCode(beta.email, testEmail));

      const real = freshEmail();
      const unlisted = await c.post('/v1/auth/email/signup', { email: real, password: 'Tau-Samal-2026', profile: profile() });
      expect(unlisted.status).toBe(201);
      expect(unlisted.body).not.toHaveProperty('devCode');
      await c.post(verifyPath(unlisted.body.challengeId), { code: lastCode(beta.email, real) });

      // The takeover path from the security review: reset someone else's password and read the code from the answer.
      const reset = await api(beta).post('/v1/auth/password-reset/start', { contact: real });
      expect(reset.status).toBe(200);
      expect(JSON.stringify(reset.body)).not.toContain('devCode');

      const phone = await api(beta).post('/v1/auth/phone/start', { purpose: 'signup', phone: freshPhone(), profile: profile() });
      expect(JSON.stringify(phone.body)).not.toContain('devCode');
    } finally {
      await beta.close();
    }
  });

  it('production allows on-screen codes only in closed beta with .test addresses, and needs NODE_ENV', async () => {
    const { loadConfig } = await import('../src/config/config.js');
    const prod = {
      NODE_ENV: 'production',
      DATABASE_URL: 'postgres://x',
      REDIS_URL: 'redis://x',
      OTP_PEPPER: 'p'.repeat(40),
      CONSENT_EMAIL_PEPPER: 'c'.repeat(40),
      LIVEKIT_URL: 'http://livekit:7880',
      LIVEKIT_PUBLIC_URL: 'wss://rtc.uilearn.kz',
      LIVEKIT_API_KEY: 'k',
      LIVEKIT_API_SECRET: 's'.repeat(40),
      EMAIL_PROVIDER: 'log',
    };
    const beta = { ...prod, CLOSED_BETA: 'true', DEV_SHOW_CODES: 'true' };
    expect(() => loadConfig(prod)).toThrow(/real email provider/);
    expect(loadConfig({ ...beta, DEV_CODE_EMAILS: '@uilearn.test' }).DEV_CODE_EMAILS).toEqual(['@uilearn.test']);
    expect(() => loadConfig(beta)).toThrow(/DEV_SHOW_CODES/);
    expect(() => loadConfig({ ...beta, DEV_CODE_EMAILS: '@uilearn.test,boss@gmail.com' })).toThrow(/DEV_SHOW_CODES/);
    expect(() => loadConfig({ ...prod, DEV_SHOW_CODES: 'true', DEV_CODE_EMAILS: '@uilearn.test' })).toThrow(/DEV_SHOW_CODES/);
    expect(() => loadConfig({ ...beta, DEV_CODE_EMAILS: '@uilearn.test', PHONE_AUTH: 'everyone' })).toThrow(/SMS provider/);
    const { NODE_ENV: _drop, ...noEnv } = prod;
    expect(() => loadConfig(noEnv)).toThrow(/NODE_ENV/);
  });
});
