import { eq } from 'drizzle-orm';
import { unzipSync, strFromU8 } from 'fflate';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dataRequests, studentProfiles, users } from '../src/infra/db/schema.js';
import { AccountDeletionService } from '../src/modules/privacy/account-deletion.service.js';
import { api, createTestApp, expectContract, freshPhone, lastCode, profile, sessionCookie, type TestApp } from './helpers.js';

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
afterAll(async () => t.close());

const DAY = 86400;

async function signUp() {
  const c = api(t);
  const phone = freshPhone();
  const start = await c.post('/v1/auth/phone/start', { purpose: 'signup', phone, profile: profile() });
  expect(start.status, JSON.stringify(start.body)).toBe(201);
  const v = await c.post(`/v1/auth/challenges/${start.body.challengeId}/verify`, { code: lastCode(t.sms, phone) });
  expect(v.status).toBe(200);
  return { c, phone, cookie: sessionCookie(v), userId: v.body.user.id as string };
}

async function logIn(c: ReturnType<typeof api>, phone: string) {
  t.clock.advance(46);
  const s = await c.post('/v1/auth/phone/start', { purpose: 'login', phone });
  expect(s.status, JSON.stringify(s.body)).toBe(201);
  const v = await c.post(`/v1/auth/challenges/${s.body.challengeId}/verify`, { code: lastCode(t.sms, phone) });
  expect(v.status, JSON.stringify(v.body)).toBe(200);
  return { cookie: sessionCookie(v), body: v.body };
}

/** Fresh code for this session. */
async function reauth(c: ReturnType<typeof api>, phone: string, cookie: string) {
  t.clock.advance(46);
  const start = await c.post('/v1/me/reauth', {}, { cookie });
  expect(start.status, JSON.stringify(start.body)).toBe(201);
  const verify = await c.post(`/v1/me/reauth/${start.body.challengeId}/verify`, { code: lastCode(t.sms, phone) }, { cookie });
  expect(verify.status, JSON.stringify(verify.body)).toBe(200);
  return { start, verify };
}

describe('fresh code (reauth)', () => {
  it('sends a code to the own phone and confirms it for this session', async () => {
    const u = await signUp();
    const { start, verify } = await reauth(u.c, u.phone, u.cookie);
    expectContract(start, 'post', '/v1/me/reauth');
    expect(start.body.purpose).toBe('reauth');
    expect(start.body.destinationMasked).toMatch(/\*\*\*/);
    expectContract(verify, 'post', '/v1/me/reauth/{challengeId}/verify');
    expect(verify.body).toEqual({ reauthenticated: true, expiresInSec: 600 });
  });

  it('a code asked for on another device does not unlock this one', async () => {
    const u = await signUp();
    const other = await logIn(u.c, u.phone);
    t.clock.advance(46);
    const start = await u.c.post('/v1/me/reauth', {}, { cookie: other.cookie });
    const res = await u.c.post(`/v1/me/reauth/${start.body.challengeId}/verify`, { code: lastCode(t.sms, u.phone) }, { cookie: u.cookie });
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('challenge_not_found');
  });

  it('a reauth code cannot be used to sign in', async () => {
    const u = await signUp();
    t.clock.advance(46);
    const start = await u.c.post('/v1/me/reauth', {}, { cookie: u.cookie });
    const code = lastCode(t.sms, u.phone);
    const asLogin = await api(t).post(`/v1/auth/challenges/${start.body.challengeId}/verify`, { code });
    expect(asLogin.status).toBe(404);
    expect(asLogin.headers['set-cookie']).toBeUndefined();
    // …and the code still works where it belongs
    const ok = await u.c.post(`/v1/me/reauth/${start.body.challengeId}/verify`, { code }, { cookie: u.cookie });
    expect(ok.status).toBe(200);
  });
});

describe('account deletion', () => {
  it('needs a fresh code', async () => {
    const u = await signUp();
    const res = await u.c.post('/v1/me/deletion', undefined, { cookie: u.cookie });
    expect(res.status).toBe(403);
    expectContract(res, 'post', '/v1/me/deletion');
    expect(res.body.error.code).toBe('reauth_required');
  });

  it('schedules deletion in 30 days, ends every session; restore within 30 days', async () => {
    const u = await signUp();
    const second = await logIn(u.c, u.phone);
    await reauth(u.c, u.phone, u.cookie);

    const del = await u.c.post('/v1/me/deletion', undefined, { cookie: u.cookie });
    expect(del.status, JSON.stringify(del.body)).toBe(200);
    expectContract(del, 'post', '/v1/me/deletion');
    expect(del.body.status).toBe('deleting');
    expect(new Date(del.body.scheduledAt).getTime() - t.clock.now().getTime()).toBe(30 * DAY * 1000);
    expect(String(del.headers['set-cookie'])).toMatch(/lso_session=;/);
    expect((await u.c.get('/v1/me', u.cookie)).status).toBe(401);
    expect((await u.c.get('/v1/me', second.cookie)).status).toBe(401);

    // signing in again offers "Восстановить аккаунт"
    const back = await logIn(u.c, u.phone);
    expect(back.body.next).toEqual({ kind: 'restore_account' });
    const me = await u.c.get('/v1/me', back.cookie);
    expect(me.body.status).toBe('deleting');
    expect(me.body.deletion.scheduledAt).toBe(del.body.scheduledAt);

    // everything else is closed while waiting
    const blocked = await u.c.get('/v1/me/sessions', back.cookie);
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('forbidden');

    const cancel = await u.c.post('/v1/me/deletion/cancel', undefined, { cookie: back.cookie });
    expect(cancel.status).toBe(200);
    expectContract(cancel, 'post', '/v1/me/deletion/cancel');
    expect(cancel.body).toEqual({ status: 'active' });
    expect((await u.c.get('/v1/me', back.cookie)).body.deletion).toBeNull();
    expect((await u.c.get('/v1/me/sessions', back.cookie)).status).toBe(200);

    const again = await u.c.post('/v1/me/deletion/cancel', undefined, { cookie: back.cookie });
    expect(again.status).toBe(404);

    const [req] = await t.db.select().from(dataRequests).where(eq(dataRequests.userId, u.userId));
    expect(req!.status).toBe('cancelled');
  });

  it('one fresh code = one dangerous action', async () => {
    const u = await signUp();
    await reauth(u.c, u.phone, u.cookie);
    expect((await u.c.post('/v1/me/deletion', undefined, { cookie: u.cookie })).status).toBe(200);
    const back = await logIn(u.c, u.phone);
    await u.c.post('/v1/me/deletion/cancel', undefined, { cookie: back.cookie });
    const res = await u.c.post('/v1/me/deletion', undefined, { cookie: back.cookie });
    expect(res.body.error.code).toBe('reauth_required');
  });

  it('after 30 days the job erases personal data; the phone can register again', async () => {
    const u = await signUp();
    await reauth(u.c, u.phone, u.cookie);
    await u.c.post('/v1/me/deletion', undefined, { cookie: u.cookie });
    const job = t.app.get(AccountDeletionService);

    t.clock.advance(29 * DAY);
    expect(await job.purgeDue()).toBe(0);

    t.clock.advance(DAY + 1);
    expect(await job.purgeDue()).toBe(1);
    expect(await job.purgeDue()).toBe(0); // idempotent

    const [row] = await t.db.select().from(users).where(eq(users.id, u.userId));
    expect(row).toMatchObject({ status: 'deleted', phoneE164: null, email: null, birthDate: null, passwordHash: null, displayName: 'deleted' });
    expect(row!.deletedAt).not.toBeNull();
    expect(await t.db.select().from(studentProfiles).where(eq(studentProfiles.userId, u.userId))).toHaveLength(0);
    const [req] = await t.db.select().from(dataRequests).where(eq(dataRequests.userId, u.userId));
    expect(req!.status).toBe('completed');

    // the number is free again: a new, separate account
    const login = await u.c.post('/v1/auth/phone/start', { purpose: 'login', phone: u.phone });
    expect(login.status).toBe(404);
    t.clock.advance(46);
    const start = await u.c.post('/v1/auth/phone/start', { purpose: 'signup', phone: u.phone, profile: profile() });
    const v = await u.c.post(`/v1/auth/challenges/${start.body.challengeId}/verify`, { code: lastCode(t.sms, u.phone) });
    expect(v.status).toBe(200);
    expect(v.body.user.id).not.toBe(u.userId);
    expect(v.body.accountExisted).toBe(false);
  });
});

describe('download my data', () => {
  function download(cookie: string) {
    return request(t.app.getHttpServer())
      .post('/v1/me/data-export')
      .set('Cookie', cookie)
      .set('X-LSO-Client', 'web')
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
  }

  it('returns a ZIP with JSON, CSV and README in kk and ru; once a day', async () => {
    const u = await signUp();
    const res = await download(u.cookie);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/zip');
    expect(res.headers['content-disposition']).toMatch(/attachment; filename="lso-my-data-\d{4}-\d{2}-\d{2}\.zip"/);
    expect(res.headers['cache-control']).toBe('private, no-store');

    const files = unzipSync(new Uint8Array(res.body as Buffer));
    expect(Object.keys(files).sort()).toEqual(
      ['README_kk.txt', 'README_ru.txt', 'account.json', 'codes_sent.csv', 'consents.csv', 'consents.json', 'learning_profile.json', 'lesson_plans.json', 'lesson_recordings.json', 'lesson_notes.json', 'course_steps.json', 'lesson_ratings.json',
      'lesson_quizzes.json', 'study_sets.json', 'lesson_sets.json', 'labels.json', 'telegram.json', 'lesson_offers.json', 'lessons.csv', 'sessions.csv', 'tutor_schedule.json', 'my_words.json', 'my_mistakes.json', 'level_tests.json', 'practice_days.json', 'ai_usage.json', 'my_books.json', 'games_played.json', 'reported_mistakes.json'].sort(),
    );
    const account = JSON.parse(strFromU8(files['account.json']!));
    expect(account.phone).toBe(u.phone);
    expect(account).not.toHaveProperty('passwordHash');
    expect(account.roles.map((r: { role: string }) => r.role)).toEqual(['student']);
    expect(JSON.parse(strFromU8(files['consents.json']!)).length).toBeGreaterThan(0);
    expect(strFromU8(files['codes_sent.csv']!)).toMatch(/sms,signup,verified/);
    expect(strFromU8(files['codes_sent.csv']!)).not.toMatch(/\b\d{6}\b,/); // no codes themselves

    const second = await download(u.cookie);
    expect(second.status).toBe(429);
    expect(JSON.parse(String(second.body)).error.code).toBe('rate_limited');
    expect(Number(second.headers['retry-after'])).toBeGreaterThan(0);

    t.clock.advance(DAY + 1);
    // sessions slide only once an hour, the 60-day window is far away: still signed in
    expect((await download(u.cookie)).status).toBe(200);
  });

  it('works while the account waits for deletion', async () => {
    const u = await signUp();
    await reauth(u.c, u.phone, u.cookie);
    await u.c.post('/v1/me/deletion', undefined, { cookie: u.cookie });
    const back = await logIn(u.c, u.phone);
    expect((await download(back.cookie)).status).toBe(200);
  });
});
