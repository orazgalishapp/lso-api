import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { tutorAvailabilityRules, tutorProfiles, userRoles } from '../src/infra/db/schema.js';
import { lessonPlanContentSchema } from '../src/modules/bookings/lesson-plans.service.js';
import { lessonToPlan } from '../src/modules/course/to-plan.js';
import { ELEMENTARY_LESSONS } from '../src/seed/course/elementary.js';
import { api, createTestApp, expectContract, freshPhone, lastCode, profile, sessionCookie, type TestApp } from './helpers.js';

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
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
    post: (p: string, body?: unknown) => c.post(p, body, { cookie }),
    get: (p: string) => c.get(p, cookie),
    del: (p: string) => c.del(p, cookie),
  };
}
type P = Awaited<ReturnType<typeof person>>;

async function tutor(name = 'Данияр Серікұлы') {
  const tu = await person(name);
  await t.db.insert(userRoles).values({ userId: tu.userId, role: 'tutor' });
  await t.db.insert(tutorProfiles).values({ userId: tu.userId, status: 'approved', subscriptionPaidUntil: new Date('2030-01-01T00:00:00Z') });
  await t.db.insert(tutorAvailabilityRules).values([1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ tutorId: tu.userId, weekday, startMin: 0, endMin: 1440 })));
  return tu;
}

async function book(s: P, tu: P) {
  const res = await s.post('/v1/bookings', { tutorId: tu.userId, startsAt: slot() });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { id: string };
}

describe('platform course', () => {
  it('every course lesson turns into a valid plan in the school template', () => {
    expect(ELEMENTARY_LESSONS.length).toBeGreaterThanOrEqual(18);
    for (const l of ELEMENTARY_LESSONS) {
      const plan = lessonToPlan(l as never);
      expect(lessonPlanContentSchema.safeParse(plan).success).toBe(true);
      expect(plan.stages).toHaveLength(5);
      expect(plan.checklist.length).toBeGreaterThan(0);
    }
  });

  it('lists the lessons in order; the full lesson is for tutors only', async () => {
    const s = await person();
    const tu = await tutor();
    const list = await s.get('/v1/course/lessons');
    expectContract(list, 'get', '/v1/course/lessons');
    expect(list.body.items[0]).toMatchObject({ id: 'EL-00-01', position: 1, module: 'EL-00', moduleTitle: { ru: 'Привет, я Дана' } });
    expect(list.body.items.map((x: { position: number }) => x.position)).toEqual([...list.body.items.map((x: { position: number }) => x.position)].sort((a, b) => a - b));

    expect((await s.get('/v1/course/lessons/EL-02-04')).status).toBe(403);
    const one = await tu.get('/v1/course/lessons/EL-02-04');
    expectContract(one, 'get', '/v1/course/lessons/{lessonId}');
    expect(one.body.title).toBe('I Always Drink Tea');
    expect(one.body.checklist[0].mistakes.ru).toBeTruthy();
    expect((await tu.get('/v1/course/lessons/NOPE')).status).toBe(404);
  });

  it('a tutor copies a lesson into own plans and can edit the copy', async () => {
    const tu = await tutor();
    const res = await tu.post('/v1/course/lessons/EL-02-02/plan');
    expectContract(res, 'post', '/v1/course/lessons/{lessonId}/plan');
    expect(res.body.title).toBe('EL-02-02 · Do You Like Football?');
    expect(res.body.level).toBe('A1');
    const mine = await tu.get('/v1/lesson-plans');
    expect(mine.body.items.map((p: { id: string }) => p.id)).toContain(res.body.id);
  });

  it('the path: start → stopped half-way → continue → next; a new tutor sees where the last one stopped', async () => {
    const s = await person();
    const a = await tutor('Первый Учитель');
    const b = await tutor('Второй Учитель');
    const other = await tutor('Чужой Учитель');
    const lesson = await book(s, a);

    let path = await a.get(`/v1/course/students/${s.userId}`);
    expectContract(path, 'get', '/v1/course/students/{studentId}');
    expect(path.body.next).toMatchObject({ reason: 'start', lesson: { id: 'EL-00-01' } });

    path = await a.post(`/v1/course/students/${s.userId}/steps`, { lessonId: 'EL-00-01', bookingId: lesson.id, status: 'done' });
    expectContract(path, 'post', '/v1/course/students/{studentId}/steps');
    expect(path.body.next).toMatchObject({ reason: 'next', lesson: { id: 'EL-00-02' } });

    t.clock.advance(3600);
    path = await a.post(`/v1/course/students/${s.userId}/steps`, { lessonId: 'EL-00-02', status: 'partial', stoppedAt: 'остановились на «I am from»', note: 'повторить am/is' });
    expect(path.body.next).toMatchObject({ reason: 'continue', lesson: { id: 'EL-00-02' } });
    expect(path.body.doneCount).toBe(1);

    // Another tutor: nothing until they have a lesson with the student; then the whole history.
    expect((await b.get(`/v1/course/students/${s.userId}`)).status).toBe(404);
    await book(s, b);
    const seen = await b.get(`/v1/course/students/${s.userId}`);
    expect(seen.body.steps[0]).toMatchObject({ status: 'partial', stoppedAt: 'остановились на «I am from»', by: { displayName: 'Первый Учитель' }, mine: false });
    // Not someone else's booking, and only the author takes a step back.
    expect((await b.post(`/v1/course/students/${s.userId}/steps`, { lessonId: 'EL-00-02', bookingId: lesson.id, status: 'done' })).status).toBe(404);
    expect((await b.del(`/v1/course/steps/${seen.body.steps[0].id}`)).status).toBe(404);
    expect((await other.get(`/v1/course/students/${s.userId}`)).status).toBe(404);

    t.clock.advance(3600);
    const done = await b.post(`/v1/course/students/${s.userId}/steps`, { lessonId: 'EL-00-02', status: 'done' });
    expect(done.body.next).toMatchObject({ reason: 'next', lesson: { id: 'EL-00-03' } });
    const undo = await b.del(`/v1/course/steps/${done.body.steps[0].id}`);
    expectContract(undo, 'delete', '/v1/course/steps/{stepId}');
    expect(undo.body.next.reason).toBe('continue');

    // The student sees the same path.
    const me = await s.get('/v1/course/me');
    expectContract(me, 'get', '/v1/course/me');
    expect(me.body.steps).toHaveLength(2);
    expect((await s.post(`/v1/course/students/${a.userId}/steps`, { lessonId: 'EL-00-01', status: 'done' })).status).toBe(404);
  });

  it('rejects unknown lessons and bad input', async () => {
    const s = await person();
    const tu = await tutor();
    await book(s, tu);
    expect((await tu.post(`/v1/course/students/${s.userId}/steps`, { lessonId: 'XX', status: 'done' })).status).toBe(404);
    expect((await tu.post(`/v1/course/students/${s.userId}/steps`, { lessonId: 'EL-00-01', status: 'maybe' })).status).toBe(400);
    expect((await tu.post(`/v1/course/students/${s.userId}/steps`, { lessonId: 'EL-00-01', status: 'done', note: 'x'.repeat(501) })).status).toBe(400);
  });
});
