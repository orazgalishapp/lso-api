import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { tutorAvailabilityRules, tutorProfiles, userRoles } from '../src/infra/db/schema.js';
import { api, createTestApp, expectContract, freshPhone, lastCode, profile, sessionCookie, type TestApp } from './helpers.js';

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp({
    LIVEKIT_URL: 'http://localhost:7880',
    LIVEKIT_PUBLIC_URL: 'ws://localhost:7880',
    LIVEKIT_API_KEY: 'test-key',
    LIVEKIT_API_SECRET: 'test-livekit-secret-test-livekit-secret-00',
  });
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
  const start = await c.post('/v1/auth/phone/start', { purpose: 'signup', phone, profile: profile({ displayName }) });
  const v = await c.post(`/v1/auth/challenges/${start.body.challengeId}/verify`, { code: lastCode(t.sms, phone) });
  const cookie = sessionCookie(v);
  return {
    userId: v.body.user.id as string,
    post: (path: string, body?: unknown) => c.post(path, body, { cookie }),
    put: (path: string, body: unknown) => c.put(path, body, { cookie }),
    get: (path: string) => c.get(path, cookie),
    del: (path: string) => c.del(path, cookie),
  };
}

async function tutor() {
  const p = await person('Данияр Серікұлы');
  await t.db.insert(userRoles).values({ userId: p.userId, role: 'tutor' });
  await t.db.insert(tutorProfiles).values({ userId: p.userId, status: 'approved', subscriptionPaidUntil: new Date('2030-01-01T00:00:00Z') });
  await t.db.insert(tutorAvailabilityRules).values([1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ tutorId: p.userId, weekday, startMin: 0, endMin: 1440 })));
  return p;
}

const stage = (say: string[] = [], student = '', keys: string[] = []) => ({ say, student, keys });
function planBody(title = 'Small talk at work') {
  return {
    title,
    level: 'A2',
    content: {
      goal: '  Start a short talk with a colleague  ',
      stages: [
        stage(['How was your weekend?'], 'Warms up'),
        stage(['Small talk is a short, friendly talk.'], 'Repeats', ['Busy day? — Pretty busy, actually.']),
        stage(),
        stage(),
        stage(['What did you learn today?']),
      ],
      slides: [{ title: 'Small talk', lines: ['How was your weekend?', 'Busy day today?'] }],
      vocab: [
        { en: 'busy', tr: 'занятой' },
        { en: 'weekend', tr: 'выходные' },
      ],
      checklist: ['Asked 3 questions'],
      homework: ['AI lesson A1-01-06'],
    },
  };
}

describe('lesson plans', () => {
  it('a tutor creates, lists, opens, saves and deletes a plan', async () => {
    const tu = await tutor();
    const created = await tu.post('/v1/lesson-plans', planBody());
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expectContract(created, 'post', '/v1/lesson-plans');
    expect(created.body).toMatchObject({ title: 'Small talk at work', level: 'A2', counts: { slides: 1, words: 2 } });
    expect(created.body.content.goal).toBe('Start a short talk with a colleague');
    const id = created.body.id as string;

    const list = await tu.get('/v1/lesson-plans');
    expectContract(list, 'get', '/v1/lesson-plans');
    expect(list.body.items.map((p: { id: string }) => p.id)).toEqual([id]);

    const one = await tu.get(`/v1/lesson-plans/${id}`);
    expectContract(one, 'get', '/v1/lesson-plans/{planId}');
    expect(one.body.content.stages).toHaveLength(5);

    const body = planBody('Small talk 2');
    body.content.slides.push({ title: 'Your turn', lines: [] });
    const saved = await tu.put(`/v1/lesson-plans/${id}`, body);
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expectContract(saved, 'put', '/v1/lesson-plans/{planId}');
    expect(saved.body).toMatchObject({ title: 'Small talk 2', counts: { slides: 2 } });

    const gone = await tu.del(`/v1/lesson-plans/${id}`);
    expect(gone.status).toBe(204);
    expect((await tu.get(`/v1/lesson-plans/${id}`)).status).toBe(404);
  });

  it('only tutors have plans', async () => {
    const s = await person();
    expect((await s.get('/v1/lesson-plans')).status).toBe(403);
    const res = await s.post('/v1/lesson-plans', planBody());
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('forbidden');
  });

  it('refuses a plan that does not follow the template', async () => {
    const tu = await tutor();
    const fourStages = planBody();
    fourStages.content.stages.pop();
    const empty = planBody();
    empty.content.slides[0]!.title = '   ';
    const extra = { ...planBody(), owner: 'x' };
    for (const body of [fourStages, empty, extra, { ...planBody(), title: '' }, { ...planBody(), level: 'Z9' }]) {
      const res = await tu.post('/v1/lesson-plans', body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body.error.code).toBe('validation_failed');
    }
  });

  it("other tutors' plans are invisible", async () => {
    const a = await tutor();
    const b = await tutor();
    const { body } = await a.post('/v1/lesson-plans', planBody());
    expect((await b.get(`/v1/lesson-plans/${body.id}`)).status).toBe(404);
    expect((await b.put(`/v1/lesson-plans/${body.id}`, planBody())).status).toBe(404);
    expect((await b.del(`/v1/lesson-plans/${body.id}`)).status).toBe(404);
    expect((await b.get('/v1/lesson-plans')).body.items).toEqual([]);
    expect((await a.get('/v1/lesson-plans/not-a-uuid')).status).toBe(404);
  });
});

describe('plan of a lesson', () => {
  async function lesson() {
    const s = await person();
    const tu = await tutor();
    const res = await s.post('/v1/bookings', { tutorId: tu.userId, startsAt: slot() });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.plan).toBeNull();
    return { s, tu, id: res.body.id as string };
  }

  it('the tutor picks a plan; the student sees only the shared-screen part', async () => {
    const { s, tu, id } = await lesson();
    const none = await s.get(`/v1/bookings/${id}/plan`);
    expect(none.status).toBe(200);
    expectContract(none, 'get', '/v1/bookings/{bookingId}/plan');
    expect(none.body).toEqual({ plan: null });

    const { body: plan } = await tu.post('/v1/lesson-plans', planBody());
    const set = await tu.put(`/v1/bookings/${id}/plan`, { planId: plan.id });
    expect(set.status, JSON.stringify(set.body)).toBe(200);
    expectContract(set, 'put', '/v1/bookings/{bookingId}/plan');
    expect(set.body.plan).toEqual({ id: plan.id, title: 'Small talk at work', courseLessonId: null });
    expect((await s.get(`/v1/bookings/${id}`)).body.plan).toEqual({ id: plan.id, title: 'Small talk at work', courseLessonId: null });

    const forStudent = await s.get(`/v1/bookings/${id}/plan`);
    expectContract(forStudent, 'get', '/v1/bookings/{bookingId}/plan');
    const c = forStudent.body.plan.content;
    expect(c.slides).toHaveLength(1);
    expect(c.vocab).toHaveLength(2);
    expect(c.goal).toBe('Start a short talk with a colleague');
    expect(c.stages).toEqual(Array.from({ length: 5 }, () => ({ say: [], student: '', keys: [] })));
    expect(c.checklist).toEqual([]);
    expect(c.homework).toEqual([]);

    const forTutor = await tu.get(`/v1/bookings/${id}/plan`);
    expect(forTutor.body.plan.content.stages[1].keys).toEqual(['Busy day? — Pretty busy, actually.']);
    expect(forTutor.body.plan.content.homework).toEqual(['AI lesson A1-01-06']);

    // Deleting the plan leaves the lesson without one.
    await tu.del(`/v1/lesson-plans/${plan.id}`);
    expect((await s.get(`/v1/bookings/${id}`)).body.plan).toBeNull();
    expect((await tu.get(`/v1/bookings/${id}/plan`)).body).toEqual({ plan: null });
  });

  it('only the tutor picks, only their own plan, only before the lesson ends', async () => {
    const { s, tu, id } = await lesson();
    const other = await tutor();
    const { body: mine } = await tu.post('/v1/lesson-plans', planBody());
    const { body: theirs } = await other.post('/v1/lesson-plans', planBody());

    const byStudent = await s.put(`/v1/bookings/${id}/plan`, { planId: mine.id });
    expect(byStudent.status).toBe(403);
    expect((await tu.put(`/v1/bookings/${id}/plan`, { planId: theirs.id })).status).toBe(404);
    expect((await other.put(`/v1/bookings/${id}/plan`, { planId: theirs.id })).status).toBe(404);
    expect((await other.get(`/v1/bookings/${id}/plan`)).status).toBe(404);

    expect((await tu.put(`/v1/bookings/${id}/plan`, { planId: mine.id })).status).toBe(200);
    const cleared = await tu.put(`/v1/bookings/${id}/plan`, { planId: null });
    expect(cleared.body.plan).toBeNull();

    await s.post(`/v1/bookings/${id}/cancel`, {});
    const late = await tu.put(`/v1/bookings/${id}/plan`, { planId: mine.id });
    expect(late.status).toBe(422);
    expect(late.body.error.code).toBe('lesson_finished');
  });
});

