import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bookings, studentProfiles, testQuestions, userRoles } from '../src/infra/db/schema.js';
import { EntitlementsService } from '../src/modules/learning/entitlements.service.js';
import { api, createTestApp, expectContract, freshPhone, lastCode, profile, sessionCookie, type TestApp } from './helpers.js';

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
afterAll(() => t.close());

async function student() {
  const c = api(t);
  const phone = freshPhone();
  const start = await c.post('/v1/auth/phone/start', { purpose: 'signup', phone, profile: profile({ displayName: 'Айгерим' }) });
  const v = await c.post(`/v1/auth/challenges/${start.body.challengeId}/verify`, { code: lastCode(t.sms, phone) });
  const cookie = sessionCookie(v);
  return {
    userId: v.body.user.id as string,
    post: (p: string, b: unknown = {}) => c.post(p, b, { cookie }),
    get: (p: string) => c.get(p, cookie),
    del: (p: string) => c.del(p, cookie),
  };
}
type S = Awaited<ReturnType<typeof student>>;
/** Answers with a strategy until the test ends. */
async function takeTest(s: S, right: (seq: number, level: string) => boolean) {
  let v = (await s.post('/v1/level-test')).body;
  const bank = await t.db.select().from(testQuestions);
  const key = new Map(bank.map((q) => [q.id, q]));
  while (v.status === 'in_progress') {
    const q = key.get(v.question.id)!;
    const b = q.body as { answer: number };
    const ok = right(v.question.seq, q.level);
    const r = await s.post(`/v1/level-test/${v.id}/answers`, ok ? { questionId: q.id, choice: b.answer } : { questionId: q.id, skipped: true });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    v = r.body;
  }
  return v;
}

describe('level test', () => {
  it('places a student who knows B2 but not C1 at B2, and starts them on Upper-Intermediate', async () => {
    const s = await student();
    const done = await takeTest(s, (_seq, level) => level !== 'C1');
    expect(done.result.level).toBe('B2');
    const me = await s.get('/v1/course/me');
    expect(me.body.course.id).toBe('upper-intermediate');
  });

  it('starts at A2, can be left and resumed, refuses old questions, gives a result and sets the profile', async () => {
    const s = await student();
    expect((await s.get('/v1/level-test')).status).toBe(404);
    const a = await s.post('/v1/level-test');
    expect(a.status).toBe(200);
    expectContract(a, 'post', '/v1/level-test');
    expect(a.body.question).toMatchObject({ seq: 1, section: 'vocab' });
    expect(a.body.question).not.toHaveProperty('answer');
    const [q1] = await t.db.select().from(testQuestions).where(eq(testQuestions.id, a.body.question.id));
    expect(q1!.level).toBe('A2');
    // Leave and come back: same attempt, same question.
    const again = await s.post('/v1/level-test');
    expect(again.body.id).toBe(a.body.id);
    expect(again.body.question.id).toBe(a.body.question.id);
    const r1 = await s.post(`/v1/level-test/${a.body.id}/answers`, { questionId: a.body.question.id, choice: (q1!.body as { answer: number }).answer });
    expectContract(r1, 'post', '/v1/level-test/{id}/answers');
    expect(r1.body.question.section).toBe('grammar');
    const [q2] = await t.db.select().from(testQuestions).where(eq(testQuestions.id, r1.body.question.id));
    expect(q2!.level).toBe('B1'); // right answer → one level up
    // The old question again (double tap): refused.
    const dup = await s.post(`/v1/level-test/${a.body.id}/answers`, { questionId: a.body.question.id, choice: 0 });
    expect(dup.status).toBe(422);
    expect(dup.body.error.params.questionId).toBe(r1.body.question.id);
    expect((await s.post(`/v1/level-test/${a.body.id}/answers`, { questionId: r1.body.question.id })).status).toBe(400);

    // Everything right from here → C1 (the top of the test).
    const done = await takeTest(s, () => true);
    expect(done.status).toBe('finished');
    expect(done.progress.answered).toBe(22);
    expect(done.result.level).toBe('C1');
    expect(done.result.scores.vocab).toBeGreaterThanOrEqual(90);
    const [p] = await t.db.select().from(studentProfiles).where(eq(studentProfiles.userId, s.userId));
    expect(p).toMatchObject({ level: 'C1', levelSource: 'test' });
    expectContract(await s.get('/v1/level-test'), 'get', '/v1/level-test');

    // Once in 30 days.
    const retake = await s.post('/v1/level-test');
    expect(retake.status).toBe(422);
    expect(retake.body.error.params.retakeAfter).toBe(done.result.retakeAfter);
  });

  it('"Не знаю" everywhere → A1, weak topics and mistakes from the wrong grammar answers', async () => {
    const s = await student();
    const done = await takeTest(s, () => false);
    expect(done.result.level).toBe('A1');
    expect(done.result.weakTags.length).toBeGreaterThan(0);
    const m = await s.get('/v1/me/mistakes');
    expectContract(m, 'get', '/v1/me/mistakes');
    expect(m.body.topics.length).toBeGreaterThan(0);
    expect(m.body.recent[0]).toMatchObject({ source: 'test', markedBy: 'system' });
  });

  it('an unfinished test expires after 24 hours and a new one can start', async () => {
    const s = await student();
    const a = (await s.post('/v1/level-test')).body;
    t.clock.advance(25 * 3600);
    const late = await s.post(`/v1/level-test/${a.id}/answers`, { questionId: a.question.id, choice: 0 });
    expect(late.status).toBe(422);
    const b = (await s.post('/v1/level-test')).body;
    expect(b.id).not.toBe(a.id);
    expect(b.progress.answered).toBe(0);
  });
});

describe('my words and mistakes', () => {
  it('adds once, reviews with growing intervals, lists what is due, deletes', async () => {
    const s = await student();
    const w = await s.post('/v1/me/words', { en: 'Usually', tr: 'обычно', source: 'lesson' });
    expect(w.status).toBe(201);
    expectContract(w, 'post', '/v1/me/words');
    expect(w.body.youglishUrl).toBe('https://youglish.com/pronounce/Usually/english');
    expect((await s.post('/v1/me/words', { en: 'usually', tr: 'другое' })).body.id).toBe(w.body.id); // same word
    const due = await s.get('/v1/me/words?due=true');
    expectContract(due, 'get', '/v1/me/words');
    expect(due.body).toMatchObject({ total: 1, dueNow: 1 });

    const r1 = await s.post(`/v1/me/words/${w.body.id}/review`, { grade: 'good' });
    expectContract(r1, 'post', '/v1/me/words/{id}/review');
    expect(r1.body.intervalDays).toBe(1);
    const r2 = (await s.post(`/v1/me/words/${w.body.id}/review`, { grade: 'good' })).body;
    expect(r2.intervalDays).toBe(6);
    const r3 = (await s.post(`/v1/me/words/${w.body.id}/review`, { grade: 'good' })).body;
    expect(r3.intervalDays).toBeGreaterThan(14);
    const forgot = (await s.post(`/v1/me/words/${w.body.id}/review`, { grade: 'again' })).body;
    expect(forgot).toMatchObject({ intervalDays: 0, lapses: 1, reps: 0 });
    expect((await s.get('/v1/me/words?due=true')).body.dueNow).toBe(0); // due in 10 minutes
    t.clock.advance(11 * 60);
    expect((await s.get('/v1/me/words?due=true')).body.dueNow).toBe(1);

    const other = await student();
    expect((await other.post(`/v1/me/words/${w.body.id}/review`, { grade: 'easy' })).status).toBe(404);
    expect((await s.del(`/v1/me/words/${w.body.id}`)).status).toBe(204);
    expect((await s.get('/v1/me/words')).body.total).toBe(0);
  });

  it('"В мои ошибки": add and remove my own', async () => {
    const s = await student();
    const r = await s.post('/v1/me/mistakes', { tag: 'articles', wrong: 'I have apple', right: 'I have an apple' });
    expect(r.status).toBe(201);
    expectContract(r, 'post', '/v1/me/mistakes');
    expect(r.body.topics).toEqual([expect.objectContaining({ tag: 'articles', total: 1, last30Days: 1 })]);
    expect((await s.post('/v1/me/mistakes', { tag: 'Bad Tag!', wrong: 'a', right: 'b' })).status).toBe(400);
    const id = r.body.recent[0].id;
    expect((await (await student()).del(`/v1/me/mistakes/${id}`)).status).toBe(404);
    expect((await s.del(`/v1/me/mistakes/${id}`)).status).toBe(204);
  });
});

describe('progress', () => {
  it('streak counts consecutive Almaty days; minutes per week; lessons and level history', async () => {
    const s = await student();
    const p0 = await s.get('/v1/me/progress');
    expectContract(p0, 'get', '/v1/me/progress');
    expect(p0.body).toMatchObject({ streakDays: 0, totalMinutes: 0, lessonsCompleted: 0 });
    expect(p0.body.weeks).toHaveLength(8);
    for (let d = 0; d < 3; d++) {
      const r = await s.post('/v1/me/activity', { minutes: 15, speakingMinutes: 5 });
      expectContract(r, 'post', '/v1/me/activity');
      t.clock.advance(86_400);
    }
    // Today (4th day) not practised yet: the streak still holds.
    expect((await s.get('/v1/me/progress')).body.streakDays).toBe(3);
    t.clock.advance(86_400); // a day missed
    const p = (await s.get('/v1/me/progress')).body;
    expect(p.streakDays).toBe(0);
    expect(p.totalMinutes).toBe(45);
    expect(p.weeks.reduce((x: number, w: { speakingMinutes: number }) => x + w.speakingMinutes, 0)).toBe(15);
    expect((await s.post('/v1/me/activity', { minutes: 31 })).status).toBe(400);

    await t.db.insert(bookings).values({
      studentId: s.userId,
      tutorId: (await student()).userId,
      startsAt: new Date('2026-01-01T10:00:00Z'),
      endsAt: new Date('2026-01-01T10:50:00Z'),
      status: 'completed',
      roomName: `lesson_${crypto.randomUUID()}`,
    });
    await takeTest(s, () => true);
    const after = (await s.get('/v1/me/progress')).body;
    expect(after.lessonsCompleted).toBe(1);
    expect(after.levelHistory.map((l: { level: string }) => l.level)).toEqual(['C1']);
  });
});

describe('entitlements', () => {
  it('trial → ai tariff, then free; tutor features need the teacher subscription', async () => {
    const e = t.app.get(EntitlementsService);
    const s = await student();
    const { users } = await import('../src/infra/db/schema.js');
    await t.db.update(users).set({ createdAt: t.clock.now() }).where(eq(users.id, s.userId));
    expect(await e.limit(s.userId, 'games_per_day')).toEqual({ tariff: 'ai', max: 10 });
    t.clock.advance(8 * 86_400);
    expect(await e.limit(s.userId, 'games_per_day')).toEqual({ tariff: 'free', max: 3 });
    await expect(e.assertWithin(s.userId, 'games_per_day', 3)).rejects.toMatchObject({ code: 'limit_reached' });
    expect(await e.limit(s.userId, 'ai_lesson_plans_per_day')).toEqual({ tariff: 'none', max: 0 });
    await t.db.insert(userRoles).values({ userId: s.userId, role: 'tutor' });
    const { tutorProfiles } = await import('../src/infra/db/schema.js');
    await t.db.insert(tutorProfiles).values({ userId: s.userId, status: 'approved', subscriptionPaidUntil: new Date('2100-01-01T00:00:00Z') });
    expect(await e.limit(s.userId, 'ai_lesson_plans_per_day')).toEqual({ tariff: 'teacher', max: 10 });
  });
});
