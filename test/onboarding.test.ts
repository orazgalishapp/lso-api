import request from 'supertest';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { userRoles } from '../src/infra/db/schema.js';
import { api, createTestApp, expectContract, freshPhone, lastCode, profile, sessionCookie, type TestApp } from './helpers.js';

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
afterAll(async () => t.close());

const PATH = '/v1/me/onboarding';

async function newStudent() {
  const c = api(t);
  const phone = freshPhone();
  const start = await c.post('/v1/auth/phone/start', { purpose: 'signup', phone, profile: profile() });
  expect(start.status, JSON.stringify(start.body)).toBe(201);
  const v = await c.post(`/v1/auth/challenges/${start.body.challengeId}/verify`, { code: lastCode(t.sms, phone) });
  expect(v.status).toBe(200);
  const cookie = sessionCookie(v);
  return { c, cookie, userId: v.body.user.id as string, put: (body: unknown) => put(cookie, body) };
}

function put(cookie: string, body: unknown, clientHeader = true) {
  let r = request(t.app.getHttpServer()).put(PATH).set('Cookie', cookie);
  if (clientHeader) r = r.set('X-LSO-Client', 'web');
  return r.send(body as object);
}

const FULL = {
  goals: ['career', 'travel'],
  minutesPerDay: 20,
  reminderTime: '19:30',
  pastObstacles: ['fear_of_speaking', 'no_time'],
  interests: ['football', 'music'],
  interestsOther: 'Formula 1',
};

describe('onboarding questionnaire', () => {
  it('is empty before saving, and /me sends a new student to it', async () => {
    const s = await newStudent();
    const res = await s.c.get(PATH, s.cookie);
    expect(res.status).toBe(200);
    expectContract(res, 'get', PATH);
    expect(res.body).toEqual({ completed: false, goals: [], minutesPerDay: null, reminderTime: null, pastObstacles: [], interests: [], interestsOther: '', level: null });
    expect((await s.c.get('/v1/me', s.cookie)).body.onboardingCompleted).toBe(false);
  });

  it('"Готово": saves answers, next step is the level test', async () => {
    const s = await newStudent();
    const res = await s.put(FULL);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expectContract(res, 'put', PATH);
    expect(res.body.onboarding).toEqual({ completed: true, ...FULL, level: null });
    expect(res.body.next).toEqual({ kind: 'test' });

    expect((await s.c.get(PATH, s.cookie)).body).toEqual({ completed: true, ...FULL, level: null });
    expect((await s.c.get('/v1/me', s.cookie)).body.onboardingCompleted).toBe(true);
  });

  it('"Пропустить": an empty body counts as done', async () => {
    const s = await newStudent();
    const res = await s.put({});
    expect(res.status).toBe(200);
    expect(res.body.onboarding.completed).toBe(true);
    expect(res.body.onboarding.goals).toEqual([]);
    expect(res.body.next).toEqual({ kind: 'test' });
  });

  it('"Я новичок": sets level A1 and goes straight to the course', async () => {
    const s = await newStudent();
    const res = await s.put({ goals: ['conversation'], startFrom: 'beginner' });
    expect(res.status).toBe(200);
    expectContract(res, 'put', PATH);
    expect(res.body.onboarding.level).toBe('A1');
    expect(res.body.next).toEqual({ kind: 'app' });
    expect((await s.c.get('/v1/me', s.cookie)).body.level).toBe('A1');
  });

  it('saving again replaces the answers but keeps the level', async () => {
    const s = await newStudent();
    await s.put({ ...FULL, startFrom: 'beginner' });
    const res = await s.put({ goals: ['relocation_study'], minutesPerDay: 60 });
    expect(res.body.onboarding).toEqual({
      completed: true,
      goals: ['relocation_study'],
      minutesPerDay: 60,
      reminderTime: null,
      pastObstacles: [],
      interests: [],
      interestsOther: '',
      level: 'A1',
    });
    expect(res.body.next).toEqual({ kind: 'app' });
  });

  it.each([
    [{ goals: ['money'] }, 'goals.0'],
    [{ goals: ['career', 'career'] }, 'goals'],
    [{ minutesPerDay: 15 }, 'minutesPerDay'],
    [{ reminderTime: '25:00' }, 'reminderTime'],
    [{ reminderTime: '19:32' }, 'reminderTime'],
    [{ pastObstacles: ['lazy'] }, 'pastObstacles.0'],
    [{ startFrom: 'expert' }, 'startFrom'],
    [{ interests: ['betting'] }, 'interests.0'],
    [{ interestsOther: 'x'.repeat(101) }, 'interestsOther'],
    [{ extra: 1 }, 'body'],
  ])('rejects %j', async (body, field) => {
    const s = await newStudent();
    const res = await s.put(body);
    expect(res.status).toBe(400);
    expectContract(res, 'put', PATH);
    expect(res.body.error.code).toBe('validation_failed');
    expect(res.body.error.fields.map((f: { field: string }) => f.field)).toContain(field);
    expect((await s.c.get(PATH, s.cookie)).body.completed).toBe(false);
  });

  it('is for students only, needs a session and the client header', async () => {
    const s = await newStudent();
    await t.db.delete(userRoles).where(eq(userRoles.userId, s.userId));
    await t.db.insert(userRoles).values({ userId: s.userId, role: 'tutor' });
    const res = await s.put(FULL);
    expect(res.status).toBe(403);
    expectContract(res, 'put', PATH);
    expect(res.body.error.code).toBe('forbidden');

    const anon = await request(t.app.getHttpServer()).put(PATH).set('X-LSO-Client', 'web').send(FULL);
    expect(anon.status).toBe(401);

    const other = await newStudent();
    const noHeader = await put(other.cookie, FULL, false);
    expect(noHeader.status).toBe(403);
    expect(noHeader.body.error.code).toBe('client_header_missing');
  });
});
