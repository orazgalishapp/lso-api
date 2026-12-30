import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { bookings, courseLessons, studentProfiles, testAttempts, tutorAvailabilityRules, tutorProfiles, userMistakes, userRoles } from '../src/infra/db/schema.js';
import { LESSONS_FOR_TOPIC } from '../src/modules/course/student-profile.service.js';
import { lessonPlanContentSchema } from '../src/modules/bookings/lesson-plans.service.js';
import { lessonToPlan } from '../src/modules/course/to-plan.js';
import { isEnglishOnly } from '../src/modules/course/levels.js';
import { COURSE as ADVANCED } from '../src/seed/course/advanced.js';
import { COURSE as ELEMENTARY } from '../src/seed/course/elementary.js';
import { COURSE as ENGLISH_FOR_WORK } from '../src/seed/course/english-for-work.js';
import { COURSE as INTERMEDIATE } from '../src/seed/course/intermediate.js';
import { COURSE as PRE_INTERMEDIATE } from '../src/seed/course/pre-intermediate.js';
import { COURSE as UPPER_INTERMEDIATE } from '../src/seed/course/upper-intermediate.js';
const ELEMENTARY_LESSONS = ELEMENTARY.lessons;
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
    put: (p: string, body: unknown) => c.put(p, body, { cookie }),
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

  it('from Intermediate up: goals, topic titles, previews and plans have no Russian or Kazakh; below they do', () => {
    // «Әже» (grandma) is what the characters call her in the stories, so it is not a translation.
    const cyrillic = (x: unknown) => /[а-яёәғқңөұүһі]/i.test(JSON.stringify(x).replace(/Әже/g, ''));
    for (const c of [INTERMEDIATE, UPPER_INTERMEDIATE, ADVANCED, ENGLISH_FOR_WORK]) {
      expect(isEnglishOnly(c.id)).toBe(true);
      expect(cyrillic(c.modules)).toBe(false);
      for (const raw of c.lessons) {
        const l = raw as unknown as Record<string, unknown> & { lso_lesson: string };
        expect(cyrillic([l.objective_ru, l.objective_kk, l.preview_next_ru, l.preview_next_kk, l.lso_module_title]), l.lso_lesson).toBe(false);
        const plan = lessonToPlan(l as never);
        expect(lessonPlanContentSchema.safeParse(plan).success, l.lso_lesson).toBe(true);
        // `keys` are the teacher's private notes: typical mistakes are explained through Russian and Kazakh.
        expect(cyrillic({ ...plan, stages: plan.stages.map((s) => ({ ...s, keys: [] })) }), l.lso_lesson).toBe(false);
      }
    }
    for (const c of [ELEMENTARY, PRE_INTERMEDIATE]) {
      expect(isEnglishOnly(c.id)).toBe(false);
      for (const l of c.lessons) expect(cyrillic(lessonToPlan(l as never).goal)).toBe(true);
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

  it('a cancelled lesson does not keep the tutor in the student course', async () => {
    const s = await person();
    const tu = await tutor('Отменённый Учитель');
    const lesson = await book(s, tu);
    expect((await tu.get(`/v1/course/students/${s.userId}`)).status).toBe(200);
    await t.db.update(bookings).set({ status: 'cancelled_by_student' }).where(eq(bookings.id, lesson.id));
    // The only link is now a cancelled lesson: access is gone.
    expect((await tu.get(`/v1/course/students/${s.userId}`)).status).toBe(404);
  });

  it('a lesson plan rejects a vocab link that is not an https youglish.com URL', () => {
    const base = lessonToPlan(ELEMENTARY.lessons[1] as never);
    const withLink = (u: string) => lessonPlanContentSchema.safeParse({ ...base, vocab: [{ en: 'tea', tr: 'шай', youglishUrl: u }] }).success;
    expect(withLink('https://youglish.com/pronounce/tea/english')).toBe(true);
    expect(withLink('javascript:alert(1)')).toBe(false);
    expect(withLink('https://evil.example.com/phish')).toBe(false);
    expect(withLink('http://youglish.com/x')).toBe(false);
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
    expect(seen.body.steps[0]).toMatchObject({ status: 'partial', stoppedAt: 'остановились на «I am from»', by: { displayName: 'Первый' }, mine: false });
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

  it('lesson topics: a tutor sets a topic for all lessons or one lesson; Асель\'s brief picks the lesson one, then «all», with the interests', async () => {
    const s = await person();
    const a = await tutor('Первый Учитель');
    const other = await tutor('Чужой Учитель');
    await book(s, a);
    expect((await s.put('/v1/me/onboarding', { interests: ['football'], interestsOther: 'Formula 1' })).status).toBe(200);

    let brief = await s.get('/v1/course/me/lessons/EL-02-02/brief');
    expectContract(brief, 'get', '/v1/course/me/lessons/{lessonId}/brief');
    expect(brief.body).toMatchObject({ lesson: { id: 'EL-02-02' }, interests: ['football'], interestsOther: 'Formula 1', topic: null });
    expect(brief.body.rule).toContain('You may NOT change');

    let r = await a.put(`/v1/course/students/${s.userId}/topic`, { topic: 'job interviews' });
    expectContract(r, 'put', '/v1/course/students/{studentId}/topic');
    expect(r.body.items).toEqual([expect.objectContaining({ lessonId: null, topic: 'job interviews' })]);
    r = await a.put(`/v1/course/students/${s.userId}/topic`, { lessonId: 'EL-02-02', topic: 'a football club' });
    expect(r.body.items).toHaveLength(2);

    brief = await s.get('/v1/course/me/lessons/EL-02-02/brief');
    expect(brief.body.topic).toEqual({ text: 'a football club', scope: 'lesson', by: 'Первый' });
    expect((await s.get('/v1/course/me/lessons/EL-02-03/brief')).body.topic).toMatchObject({ text: 'job interviews', scope: 'all' });

    // The tutor sees the interests and their topics in the student profile.
    const prof = await a.get(`/v1/course/students/${s.userId}/profile`);
    expectContract(prof, 'get', '/v1/course/students/{studentId}/profile');
    expect(prof.body.student).toMatchObject({ interests: ['football'], interestsOther: 'Formula 1' });
    expect(prof.body.topics).toHaveLength(2);

    // An empty topic removes it; unknown lesson → 404; a tutor without lessons with the student → 404.
    r = await a.put(`/v1/course/students/${s.userId}/topic`, { lessonId: 'EL-02-02', topic: '' });
    expect(r.body.items).toEqual([expect.objectContaining({ lessonId: null })]);
    expect((await s.get('/v1/course/me/lessons/EL-02-02/brief')).body.topic).toMatchObject({ scope: 'all' });
    expect((await a.put(`/v1/course/students/${s.userId}/topic`, { lessonId: 'NOPE-1', topic: 'x' })).status).toBe(404);
    expect((await other.put(`/v1/course/students/${s.userId}/topic`, { topic: 'x' })).status).toBe(404);
    expect((await other.get(`/v1/course/students/${s.userId}/topics`)).status).toBe(404);
    const mine = await a.get(`/v1/course/students/${s.userId}/topics`);
    expectContract(mine, 'get', '/v1/course/students/{studentId}/topics');
    expect(mine.body.items).toHaveLength(1);
    expect((await a.put(`/v1/course/students/${s.userId}/topic`, { topic: 'x'.repeat(201) })).status).toBe(400);
    expect((await s.get('/v1/course/me/lessons/NOPE-1/brief')).status).toBe(404);
  });

  it('self-study: the student marks lessons done alone (once each; unknown ids skipped)', async () => {
    const s = await person();
    const r = await s.post('/v1/course/me/steps', { lessonIds: ['EL-00-01', 'EL-00-02', 'EL-00-01', 'NOPE-1'] });
    expectContract(r, 'post', '/v1/course/me/steps');
    expect(r.body.steps.map((x: { lesson: { id: string } }) => x.lesson.id).sort()).toEqual(['EL-00-01', 'EL-00-02']);
    expect(r.body.steps[0].by).toBeNull();
    expect(r.body.next.lesson.id).toBe('EL-00-03');
    const again = await s.post('/v1/course/me/steps', { lessonIds: ['EL-00-02'] });
    expect(again.body.steps).toHaveLength(2);
    expect((await s.post('/v1/course/me/steps', { lessonIds: [] })).status).toBe(400);
    // Two tabs sending at the same moment still make one step.
    await Promise.all([s.post('/v1/course/me/steps', { lessonIds: ['EL-00-05'] }), s.post('/v1/course/me/steps', { lessonIds: ['EL-00-05'] })]);
    const me = await s.get('/v1/course/me');
    expect(me.body.steps.filter((x: { lesson: { id: string } }) => x.lesson.id === 'EL-00-05')).toHaveLength(1);
  });

  it('levels: picked by the student\'s level, by progress (next level once all done); the student cannot pick it', async () => {
    const levels = new Set((await t.db.select({ c: courseLessons.course }).from(courseLessons)).map((r) => r.c));
    expect([...levels].sort()).toEqual(['advanced', 'elementary', 'english-for-work', 'intermediate', 'pre-intermediate', 'upper-intermediate']);
    const pi = (await t.db.select().from(courseLessons).where(eq(courseLessons.course, 'pre-intermediate'))).map((l) => l.position);
    expect(Math.min(...pi)).toBe(67); // lesson numbers run on after Elementary (Асель's language milestones)
    const inter = (await t.db.select().from(courseLessons).where(eq(courseLessons.course, 'intermediate'))).map((l) => l.position);
    expect(Math.min(...inter)).toBe(Math.max(...pi) + 1); // … and after Pre-Intermediate
    const up = (await t.db.select().from(courseLessons).where(eq(courseLessons.course, 'upper-intermediate'))).map((l) => l.position);
    expect(Math.min(...up)).toBe(Math.max(...inter) + 1); // … and after Intermediate
    const adv = (await t.db.select().from(courseLessons).where(eq(courseLessons.course, 'advanced'))).map((l) => l.position);
    expect(Math.min(...adv)).toBe(Math.max(...up) + 1); // … and after Upper-Intermediate

    const a = await person();
    const me = await a.get('/v1/course/me');
    expectContract(me, 'get', '/v1/course/me');
    expect(me.body.course).toEqual({ id: 'elementary', basis: 'none', testLevel: null });
    expect(me.body.courses.map((c: { id: string }) => c.id)).toEqual(['elementary', 'pre-intermediate', 'intermediate', 'upper-intermediate', 'advanced']);
    expect(me.body.next.lesson.id).toBe('EL-00-01');

    // A2 by the level test → Pre-Intermediate from its first lesson.
    const b = await person();
    await t.db.update(studentProfiles).set({ level: 'A2', levelSource: 'test' }).where(eq(studentProfiles.userId, b.userId));
    const mb = await b.get('/v1/course/me');
    expect(mb.body.course).toEqual({ id: 'pre-intermediate', basis: 'test', testLevel: 'A2' });
    expect(mb.body.next).toMatchObject({ lesson: { id: 'PI-00-01', position: 67 }, reason: 'start' });
    expect(mb.body.total).toBe(mb.body.courses[1].total);

    // B1 by the level test → Intermediate from its first lesson.
    const b1 = await person();
    await t.db.update(studentProfiles).set({ level: 'B1', levelSource: 'test' }).where(eq(studentProfiles.userId, b1.userId));
    const m1 = await b1.get('/v1/course/me');
    expect(m1.body.course.id).toBe('intermediate');
    expect(m1.body.next).toMatchObject({ lesson: { id: 'IN-00-01', position: 132 }, reason: 'start' });

    // All of Elementary done → moves on to Pre-Intermediate by itself.
    const c = await person();
    const el = (await t.db.select({ id: courseLessons.id }).from(courseLessons).where(eq(courseLessons.course, 'elementary'))).map((r) => r.id);
    const r = await c.post('/v1/course/me/steps', { lessonIds: el });
    expect(r.body.course.id).toBe('pre-intermediate');
    expect(r.body.courses[0]).toMatchObject({ id: 'elementary', doneCount: el.length, total: el.length });
    expect(r.body.next.lesson.id).toBe('PI-00-01');

    // No way to pick a level by hand, and one picked before 2026-12-30 no longer counts.
    expect((await c.put('/v1/course/me/course', { course: 'elementary' })).status).toBe(404);
    await t.db.update(studentProfiles).set({ course: 'advanced' }).where(eq(studentProfiles.userId, a.userId));
    expect((await a.get('/v1/course/me')).body.course).toEqual({ id: 'elementary', basis: 'none', testLevel: null });
  });

  it('a test after lessons sets the level again; old lessons repeated alone do not pull the student down', async () => {
    const s = await person();
    await s.post('/v1/course/me/steps', { lessonIds: ['EL-00-01'] });
    expect((await s.get('/v1/course/me')).body.course).toMatchObject({ id: 'elementary', basis: 'progress' });
    t.clock.advance(60);
    const at = t.clock.now();
    await t.db.insert(testAttempts).values({ userId: s.userId, status: 'finished', currentLevel: 'B1', resultLevel: 'B1', finishedAt: at, expiresAt: at, createdAt: at, updatedAt: at });
    await t.db.update(studentProfiles).set({ level: 'B1', levelSource: 'test' }).where(eq(studentProfiles.userId, s.userId));
    expect((await s.get('/v1/course/me')).body.course).toEqual({ id: 'intermediate', basis: 'test', testLevel: 'B1' });
    t.clock.advance(60);
    const again = await s.post('/v1/course/me/steps', { lessonIds: ['EL-00-02'] });
    expect(again.body.course.id).toBe('intermediate');
    expect(again.body.next.lesson.id).toBe('IN-00-01');

    // «С нуля» in the questionnaire → Elementary without the test.
    const b = await person();
    await t.db.update(studentProfiles).set({ level: 'A1', levelSource: 'beginner' }).where(eq(studentProfiles.userId, b.userId));
    expect((await b.get('/v1/course/me')).body.course).toEqual({ id: 'elementary', basis: 'beginner', testLevel: null });
  });

  it('optional courses: listed with their own progress, but never picked and never move the student off their level', async () => {
    const ew = (await t.db.select().from(courseLessons).where(eq(courseLessons.course, 'english-for-work')).orderBy(courseLessons.position)).map((l) => l.id);
    expect(ew).toHaveLength(12);

    // A student in the middle of Elementary tries one lesson for work: still Elementary, next is still theirs.
    const s = await person();
    await s.post('/v1/course/me/steps', { lessonIds: ['EL-00-01'] });
    t.clock.advance(60);
    const one = await s.post('/v1/course/me/steps', { lessonIds: [ew[0]] });
    expectContract(one, 'post', '/v1/course/me/steps');
    expect(one.body.course).toEqual({ id: 'elementary', basis: 'progress', testLevel: null });
    expect(one.body.next.lesson.id).toBe('EL-00-02');
    expect(one.body.doneCount).toBe(1);
    expect(one.body.extras).toEqual([{ id: 'english-for-work', title: { ru: 'English for Work (B1+ → B2)', kk: 'English for Work (B1+ → B2)' }, total: 12, doneCount: 1 }]);
    expect(one.body.courses.map((c: { id: string }) => c.id)).not.toContain('english-for-work');

    // The whole of Advanced done: the course is finished, the optional one does not open by itself.
    const d = await person();
    const ad = (await t.db.select({ id: courseLessons.id }).from(courseLessons).where(eq(courseLessons.course, 'advanced'))).map((r) => r.id);
    const all = await d.post('/v1/course/me/steps', { lessonIds: ad });
    expect(all.body.course.id).toBe('advanced');
    expect(all.body.next).toBeNull();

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

describe('student profile for the tutor (weak spots)', () => {
  it('every lesson in the topic map exists in the course', async () => {
    const ids = new Set((await t.db.select({ id: courseLessons.id }).from(courseLessons)).map((l) => l.id));
    for (const list of Object.values(LESSONS_FOR_TOPIC)) for (const id of list) expect(ids.has(id), id).toBe(true);
  });

  it('shows weak spots with lessons to teach; respects «do not share my mistakes»; strangers get 404', async () => {
    const s = await person('Айгерим Нурланқызы');
    const a = await tutor('Данияр');
    const b = await tutor('Самал');
    const stranger = await tutor('Ерлан');
    const withA = await book(s, a);
    const withB = await book(s, b);
    const now = t.clock.now();
    await t.db.insert(userMistakes).values([
      { userId: s.userId, tag: 'articles', source: 'self', wrong: 'I have cat', right: 'I have a cat', markedBy: 'self', createdAt: now },
      { userId: s.userId, tag: 'articles', source: 'game', wrong: 'a apple', right: 'an apple', markedBy: 'system', createdAt: now },
      { userId: s.userId, tag: 'to_be', source: 'lesson', sourceId: withA.id, wrong: 'I from Almaty', right: 'I am from Almaty', markedBy: 'tutor', createdAt: now },
      { userId: s.userId, tag: 'tenses', source: 'lesson', sourceId: withB.id, wrong: 'He work', right: 'He works', markedBy: 'tutor', createdAt: now },
    ]);
    await a.post(`/v1/course/students/${s.userId}/steps`, { lessonId: 'EL-00-01', status: 'done' });

    const res = await a.get(`/v1/course/students/${s.userId}/profile`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expectContract(res, 'get', '/v1/course/students/{studentId}/profile');
    expect(res.body.student).toMatchObject({ firstName: 'Айгерим', sharesMistakes: true });
    const tags = res.body.weakSpots.map((w: { tag: string }) => w.tag);
    expect(tags[0]).toBe('articles');
    expect([...tags].sort()).toEqual(['articles', 'tenses', 'to_be']);
    const toBe = res.body.weakSpots.find((w: { tag: string }) => w.tag === 'to_be');
    expect(toBe.examples).toEqual([{ wrong: 'I from Almaty', right: 'I am from Almaty' }]);
    expect(toBe.lessons[0]).toMatchObject({ id: 'EL-00-01', done: true });
    expect(res.body.weakSpots[0].lessons[0]).toMatchObject({ id: 'EL-00-04', done: false });
    expect(res.body.course.doneCount).toBe(1);

    expect((await stranger.get(`/v1/course/students/${s.userId}/profile`)).status).toBe(404);
    expect((await s.get(`/v1/course/students/${a.userId}/profile`)).status).toBe(404);

    await t.db.update(studentProfiles).set({ shareMistakesWithTutor: false }).where(eq(studentProfiles.userId, s.userId));
    const priv = await a.get(`/v1/course/students/${s.userId}/profile`);
    expect(priv.body.student.sharesMistakes).toBe(false);
    expect(priv.body.weakSpots.map((w: { tag: string }) => w.tag)).toEqual(['to_be']);
  });
});
