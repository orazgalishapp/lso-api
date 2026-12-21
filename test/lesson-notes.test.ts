import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bookings, lessonPlans, tutorAvailabilityRules, tutorProfiles, userMistakes, userRoles, userWords } from '../src/infra/db/schema.js';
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
    put: (p: string, body: unknown) => c.put(p, body, { cookie }),
    get: (p: string) => c.get(p, cookie),
    del: (p: string) => c.del(p, cookie),
  };
}

async function tutor() {
  const tu = await person('Данияр Серікұлы');
  await t.db.insert(userRoles).values({ userId: tu.userId, role: 'tutor' });
  await t.db.insert(tutorProfiles).values({ userId: tu.userId, status: 'approved', subscriptionPaidUntil: new Date('2030-01-01T00:00:00Z') });
  await t.db.insert(tutorAvailabilityRules).values([1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ tutorId: tu.userId, weekday, startMin: 0, endMin: 1440 })));
  return tu;
}

async function book(s: Awaited<ReturnType<typeof person>>, tu: Awaited<ReturnType<typeof person>>) {
  const res = await s.post('/v1/bookings', { tutorId: tu.userId, startsAt: slot() });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { id: string; startsAt: string; endsAt: string };
}

function goTo(iso: string, plusSec = 0) {
  const diff = (new Date(iso).getTime() + plusSec * 1000 - t.clock.now().getTime()) / 1000;
  if (diff < 0) throw new Error('clock cannot go back');
  t.clock.advance(diff);
}

describe('lesson notes («Конспект урока»)', () => {
  it('the tutor marks words, mistakes, slides and games during the lesson; both read them with their moments', async () => {
    const s = await person();
    const tu = await tutor();
    const b = await book(s, tu);

    // Before the room opens: nothing can be marked.
    const early = await tu.post(`/v1/bookings/${b.id}/notes`, { kind: 'slide', index: 0, title: 'Hello' });
    expect(early.status).toBe(422);
    expect(early.body.error.code).toBe('lesson_not_editable');

    goTo(b.startsAt, 60);
    const w = await tu.post(`/v1/bookings/${b.id}/notes`, { kind: 'word', en: 'deadline', tr: 'срок' });
    expect(w.status).toBe(201);
    expectContract(w, 'post', '/v1/bookings/{bookingId}/notes');
    t.clock.advance(30);
    const m = await tu.post(`/v1/bookings/${b.id}/notes`, { kind: 'mistake', wrong: 'I busy', right: 'I am busy', tag: 'to_be' });
    expect(m.status).toBe(201);
    await tu.post(`/v1/bookings/${b.id}/notes`, { kind: 'slide', index: 1, title: 'Small talk' });
    await tu.post(`/v1/bookings/${b.id}/notes`, { kind: 'stage', index: 2 });
    await tu.post(`/v1/bookings/${b.id}/notes`, { kind: 'game', game: 'spell', prompt: 'deadline', correct: true });

    // The same word again → the first note, not a second one.
    const again = await tu.post(`/v1/bookings/${b.id}/notes`, { kind: 'word', en: 'Deadline', tr: 'мерзім' });
    expect(again.body.id).toBe(w.body.id);

    // The student cannot write, but reads the same list, oldest first, each with its time.
    expect((await s.post(`/v1/bookings/${b.id}/notes`, { kind: 'stage', index: 3 })).status).toBe(403);
    const list = await s.get(`/v1/bookings/${b.id}/notes`);
    expect(list.status).toBe(200);
    expectContract(list, 'get', '/v1/bookings/{bookingId}/notes');
    expect(list.body.items.map((n: { kind: string }) => n.kind)).toEqual(['word', 'mistake', 'slide', 'stage', 'game']);
    expect(new Date(list.body.items[1].at).getTime() - new Date(list.body.items[0].at).getTime()).toBe(30_000);
    expect(list.body.items[1]).toMatchObject({ wrong: 'I busy', right: 'I am busy', tag: 'to_be' });

    // Someone else: 404. Bad input: 400.
    const other = await person();
    expect((await other.get(`/v1/bookings/${b.id}/notes`)).status).toBe(404);
    expect((await tu.post(`/v1/bookings/${b.id}/notes`, { kind: 'word', en: '' })).status).toBe(400);
  });

  it('the whiteboard is saved as one note per board, replaced on every save, and kept after the lesson', async () => {
    const s = await person();
    const tu = await tutor();
    const b = await book(s, tu);
    goTo(b.startsAt, 60);
    const line = { id: 'a1', t: 'pen', c: '#1f1d2b', w: 4, p: [100, 100, 300, 120, 500, 160] };
    const first = await tu.post(`/v1/bookings/${b.id}/notes`, { kind: 'board', board: 0, items: [line] });
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    expectContract(first, 'post', '/v1/bookings/{bookingId}/notes');
    t.clock.advance(60);
    const text = { id: 'b2', t: 'text', c: '#e5484d', x: 120, y: 300, s: 48, v: 'I have been → I’ve been' };
    const second = await tu.post(`/v1/bookings/${b.id}/notes`, { kind: 'board', board: 0, items: [line, text] });
    expect(second.body.id).toBe(first.body.id);
    await tu.post(`/v1/bookings/${b.id}/notes`, { kind: 'board', board: 1, items: [] });

    const list = await s.get(`/v1/bookings/${b.id}/notes`);
    expectContract(list, 'get', '/v1/bookings/{bookingId}/notes');
    const boards = list.body.items.filter((n: { kind: string }) => n.kind === 'board');
    expect(boards).toHaveLength(2);
    expect(boards[0]).toMatchObject({ board: 0, items: [line, text], at: first.body.at });

    // Odd points, unknown tool, a colour that is not hex → 400.
    for (const bad of [{ ...line, p: [1, 2, 3] }, { ...line, t: 'laser' }, { ...line, c: 'red' }]) {
      expect((await tu.post(`/v1/bookings/${b.id}/notes`, { kind: 'board', board: 2, items: [bad] })).status).toBe(400);
    }
    // After the room closes the board can still be saved for a while (the tutor's last autosave).
    goTo(b.startsAt, 60 * 60 * 3);
    expect((await tu.post(`/v1/bookings/${b.id}/notes`, { kind: 'board', board: 0, items: [line] })).status).toBe(201);
  });

  it('words and mistakes go to the student’s own lists; taking a note back removes the copy too', async () => {
    const s = await person();
    const tu = await tutor();
    const b = await book(s, tu);
    goTo(b.startsAt, 60);
    const w = await tu.post(`/v1/bookings/${b.id}/notes`, { kind: 'word', en: 'colleague', tr: 'коллега' });
    const m = await tu.post(`/v1/bookings/${b.id}/notes`, { kind: 'mistake', wrong: 'in bank', right: 'in a bank', tag: 'articles' });

    const words = await t.db.select().from(userWords).where(eq(userWords.userId, s.userId));
    expect(words).toHaveLength(1);
    expect(words[0]).toMatchObject({ en: 'colleague', tr: 'коллега', source: 'lesson' });
    const mistakes = await t.db.select().from(userMistakes).where(eq(userMistakes.userId, s.userId));
    expect(mistakes[0]).toMatchObject({ source: 'lesson', sourceId: b.id, markedBy: 'tutor', tag: 'articles' });

    expect((await tu.del(`/v1/bookings/${b.id}/notes/${w.body.id}`)).status).toBe(204);
    expect((await tu.del(`/v1/bookings/${b.id}/notes/${m.body.id}`)).status).toBe(204);
    expect(await t.db.select().from(userWords).where(eq(userWords.userId, s.userId))).toHaveLength(0);
    expect(await t.db.select().from(userMistakes).where(eq(userMistakes.userId, s.userId))).toHaveLength(0);
    expect((await s.get(`/v1/bookings/${b.id}/notes`)).body.items).toHaveLength(0);

    // A word the student had already practised stays in their list when the note goes.
    const w2 = await tu.post(`/v1/bookings/${b.id}/notes`, { kind: 'word', en: 'office', tr: 'офис' });
    const [mine] = await t.db.select().from(userWords).where(eq(userWords.userId, s.userId));
    await s.post(`/v1/me/words/${mine!.id}/review`, { grade: 'good' });
    await tu.del(`/v1/bookings/${b.id}/notes/${w2.body.id}`);
    expect(await t.db.select().from(userWords).where(eq(userWords.userId, s.userId))).toHaveLength(1);
  });

  it('after the lesson: slides no more, words and mistakes for 24 hours, then nothing', async () => {
    const s = await person();
    const tu = await tutor();
    const b = await book(s, tu);
    goTo(b.endsAt, 60 * 60); // an hour after the end: the room is closed
    expect((await tu.post(`/v1/bookings/${b.id}/notes`, { kind: 'slide', index: 0, title: 'x' })).status).toBe(422);
    expect((await tu.post(`/v1/bookings/${b.id}/notes`, { kind: 'word', en: 'meeting', tr: 'встреча' })).status).toBe(201);
    goTo(b.endsAt, 26 * 60 * 60);
    expect((await tu.post(`/v1/bookings/${b.id}/notes`, { kind: 'word', en: 'manager', tr: 'менеджер' })).status).toBe(422);
  });

  it('«Все уроки с …»: every lesson with one tutor and every word and mistake, words once', async () => {
    const s = await person();
    const tu = await tutor();
    const b1 = await book(s, tu);
    const b2 = await book(s, tu);
    goTo(b1.startsAt, 60);
    await tu.post(`/v1/bookings/${b1.id}/notes`, { kind: 'word', en: 'deadline', tr: 'срок' });
    await tu.post(`/v1/bookings/${b1.id}/notes`, { kind: 'mistake', wrong: 'He go', right: 'He goes', tag: 'present_simple' });
    goTo(b2.startsAt, 60);
    await tu.post(`/v1/bookings/${b2.id}/notes`, { kind: 'word', en: 'deadline', tr: 'срок' });
    await tu.post(`/v1/bookings/${b2.id}/notes`, { kind: 'word', en: 'meeting', tr: 'встреча' });

    const r = await s.get(`/v1/bookings/together?with=${tu.userId}`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expectContract(r, 'get', '/v1/bookings/together');
    expect(r.body.person).toMatchObject({ id: tu.userId, displayName: 'Данияр Серікұлы', role: 'tutor' });
    expect(r.body.lessons.map((l: { id: string }) => l.id)).toEqual([b2.id, b1.id]);
    expect(r.body.lessons[0]).toMatchObject({ words: 2, mistakes: 0 });
    expect(r.body.words.map((w: { en: string }) => w.en).sort()).toEqual(['deadline', 'meeting']);
    expect(r.body.mistakes).toHaveLength(1);

    // The tutor sees the same from their side; a stranger has no lessons together.
    expect((await tu.get(`/v1/bookings/together?with=${s.userId}`)).body.person.role).toBe('student');
    const stranger = await person();
    expect((await stranger.get(`/v1/bookings/together?with=${tu.userId}`)).status).toBe(404);
  });

  it('the student gets the exercise answers only after the lesson', async () => {
    const s = await person();
    const tu = await tutor();
    const b = await book(s, tu);
    const stage = { say: ['Hi!'], student: '', keys: [] };
    const [plan] = await t.db
      .insert(lessonPlans)
      .values({
        tutorId: tu.userId,
        title: 'Small talk',
        level: 'A2',
        content: {
          goal: 'Talk about the weekend',
          stages: [stage, stage, stage, stage, stage],
          slides: [],
          vocab: [],
          checklist: [],
          homework: [],
          exercises: [{ instruction: 'Fill in', items: [{ prompt: 'I ___ busy', answer: 'am' }] }],
        },
      })
      .returning();
    await t.db.update(bookings).set({ planId: plan!.id }).where(eq(bookings.id, b.id));
    const during = await s.get(`/v1/bookings/${b.id}/plan`);
    expect(during.body.plan.content.exercises[0].items[0]).toEqual({ prompt: 'I ___ busy', answer: '' });
    goTo(b.endsAt, 15 * 60);
    const after = await s.get(`/v1/bookings/${b.id}/plan`);
    expect(after.body.plan.content.exercises[0].items[0].answer).toBe('am');
    expect(after.body.plan.content.stages[0].say).toEqual([]);
  });
});
