import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { notifications, tutorAvailabilityRules, tutorProfiles, userRoles } from '../src/infra/db/schema.js';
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
    cookie,
    post: (p: string, body?: unknown) => c.post(p, body, { cookie }),
    put: (p: string, body: unknown) => c.put(p, body, { cookie }),
    get: (p: string) => c.get(p, cookie),
    del: (p: string) => c.del(p, cookie),
  };
}
async function tutor(name = 'Данияр Серікұлы') {
  const tu = await person(name);
  await t.db.insert(userRoles).values({ userId: tu.userId, role: 'tutor' });
  await t.db.insert(tutorProfiles).values({ userId: tu.userId, status: 'approved', subscriptionPaidUntil: new Date('2030-01-01T00:00:00Z') });
  await t.db.insert(tutorAvailabilityRules).values([1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ tutorId: tu.userId, weekday, startMin: 0, endMin: 1440 })));
  return tu;
}
/** A tutor who applied but has not been approved yet: has the tutor role, profile status 'applicant'. */
async function applicant(name = 'Асем Қайратқызы') {
  const tu = await person(name);
  await t.db.insert(userRoles).values({ userId: tu.userId, role: 'tutor' });
  await t.db.insert(tutorProfiles).values({ userId: tu.userId, status: 'applicant' });
  return tu;
}

/** A tiny valid PNG (1×1). */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
async function upload(cookie: string, body: Buffer, type = 'image/png') {
  return api(t).post('/v1/study-pictures', body, { cookie, headers: { 'Content-Type': type } });
}

describe('study sets', () => {
  it('a tutor makes a word set, shares it; another tutor copies it; a student gets it, practises it, the tutor sees the result', async () => {
    const a = await tutor('Данияр');
    const b = await tutor('Самал');
    const s = await person('Айгерим');
    const stranger = await person('Ерлан');

    expect((await s.post('/v1/study-sets', { kind: 'words', title: 'x', words: [{ en: 'a', tr: 'b' }, { en: 'c', tr: 'd' }] })).status).toBe(403);
    expect((await a.post('/v1/study-sets', { kind: 'words', title: 'Food', words: [{ en: 'apple', tr: 'яблоко' }] })).status).toBe(400);

    const made = await a.post('/v1/study-sets', {
      kind: 'words',
      title: 'Food',
      level: 'A1',
      words: [
        { en: 'apple', tr: 'яблоко' },
        { en: 'bread', tr: 'хлеб' },
      ],
      shared: true,
    });
    expectContract(made, 'post', '/v1/study-sets');
    expect(made.body).toMatchObject({ mine: true, shared: true, kind: 'words' });
    const id = made.body.id as string;

    const shared = await b.get('/v1/study-sets?scope=shared');
    expectContract(shared, 'get', '/v1/study-sets');
    expect(shared.body.items.map((x: { id: string }) => x.id)).toContain(id);
    expect((await b.put(`/v1/study-sets/${id}`, { kind: 'words', title: 'Mine now', words: made.body.words })).status).toBe(404);
    const copy = await b.post(`/v1/study-sets/${id}/copy`);
    expectContract(copy, 'post', '/v1/study-sets/{id}/copy');
    expect(copy.body).toMatchObject({ mine: true, shared: false, title: 'Food' });

    // Only a student I teach can get it.
    expect((await a.post(`/v1/study-sets/${id}/assign`, { studentId: s.userId })).status).toBe(404);
    expect((await s.post('/v1/bookings', { tutorId: a.userId, startsAt: slot() })).status).toBe(201);
    const given = await a.post(`/v1/study-sets/${id}/assign`, { studentId: s.userId });
    expectContract(given, 'post', '/v1/study-sets/{id}/assign');
    await a.post(`/v1/study-sets/${id}/assign`, { studentId: s.userId });
    const mail = await t.db.select().from(notifications).where(eq(notifications.dedupeKey, `set_assigned:${id}:${s.userId}`));
    expect(mail).toHaveLength(1);

    const mine = await s.get('/v1/study-sets/assigned');
    expectContract(mine, 'get', '/v1/study-sets/assigned');
    expect(mine.body.items[0]).toMatchObject({ id, by: 'Данияр', bestScore: null });
    expectContract(await s.get(`/v1/study-sets/${id}`), 'get', '/v1/study-sets/{id}');
    expect((await stranger.get(`/v1/study-sets/${id}`)).status).toBe(404);

    expectContract(await s.put(`/v1/study-sets/${id}/result`, { score: 1, total: 2 }), 'put', '/v1/study-sets/{id}/result');
    expect((await s.put(`/v1/study-sets/${id}/result`, { score: 0, total: 2 })).body).toEqual({ bestScore: 1, total: 2 });
    expect((await stranger.put(`/v1/study-sets/${id}/result`, { score: 1, total: 2 })).status).toBe(404);
    const who = await a.get(`/v1/study-sets/${id}/assignees`);
    expectContract(who, 'get', '/v1/study-sets/{id}/assignees');
    expect(who.body.items).toEqual([expect.objectContaining({ studentId: s.userId, bestScore: 1, total: 2 })]);

    expect((await a.del(`/v1/study-sets/${id}`)).status).toBe(204);
    expect((await s.get('/v1/study-sets/assigned')).body.items).toEqual([]);
  });

  it('a labelled picture: upload (real images only), labels, and the picture is visible only to people who may see the set', async () => {
    const a = await tutor('Данияр');
    const s = await person('Айгерим');
    const other = await person('Ерлан');

    expect((await upload(a.cookie, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'image/png')).status).toBe(400);
    expect((await upload(s.cookie, PNG)).status).toBe(403);
    const pic = await upload(a.cookie, PNG);
    expect(pic.status, JSON.stringify(pic.body)).toBe(201);
    expectContract(pic, 'post', '/v1/study-pictures');
    expect(pic.body.mime).toBe('image/png');

    const labels = [
      { x: 20, y: 30, en: 'lamp', tr: 'лампа' },
      { x: 70, y: 80, en: 'sofa', tr: 'диван' },
    ];
    expect((await a.post('/v1/study-sets', { kind: 'picture', title: 'Room', pictureId: pic.body.id, labels: labels.slice(0, 1) })).status).toBe(400);
    const set = await a.post('/v1/study-sets', { kind: 'picture', title: 'Room', pictureId: pic.body.id, labels });
    expect(set.status, JSON.stringify(set.body)).toBe(201);
    expect(set.body).toMatchObject({ kind: 'picture', words: [], labels });

    const foreign = await upload((await tutor('Самал')).cookie, PNG);
    expect((await a.post('/v1/study-sets', { kind: 'picture', title: 'X', pictureId: foreign.body.id, labels })).body.error.code).toBe('picture_not_found');

    expect((await s.get(`/v1/study-pictures/${pic.body.id}`)).status).toBe(404);
    await s.post('/v1/bookings', { tutorId: a.userId, startsAt: slot() });
    await a.post(`/v1/study-sets/${set.body.id}/assign`, { studentId: s.userId });
    const img = await s.get(`/v1/study-pictures/${pic.body.id}`);
    expect(img.status).toBe(200);
    expect(img.headers['content-type']).toContain('image/png');
    expect((await other.get(`/v1/study-pictures/${pic.body.id}`)).status).toBe(404);
  });

  it('a tutor applicant gets no access to shared sets until approved', async () => {
    const a = await tutor('Данияр');
    const ap = await applicant('Асем');

    const made = await a.post('/v1/study-sets', {
      kind: 'words',
      title: 'Food',
      level: 'A1',
      words: [
        { en: 'apple', tr: 'яблоко' },
        { en: 'bread', tr: 'хлеб' },
      ],
      shared: true,
    });
    expect(made.status).toBe(201);
    const id = made.body.id as string;

    // Applicant: the whole tutor study-set area is closed.
    expect((await ap.post('/v1/study-sets', { kind: 'words', title: 'Mine', level: 'A1', words: [{ en: 'x', tr: 'y' }, { en: 'z', tr: 'w' }] })).status).toBe(403);
    expect((await ap.get('/v1/study-sets?scope=shared')).status).toBe(403);
    expect((await ap.get(`/v1/study-sets/${id}`)).status).toBe(404);
    expect((await ap.post(`/v1/study-sets/${id}/copy`)).status).toBe(403);

    // The owner approves the applicant → now a full tutor.
    await t.db.update(tutorProfiles).set({ status: 'approved' }).where(eq(tutorProfiles.userId, ap.userId));

    expect((await ap.get('/v1/study-sets?scope=shared')).body.items.map((x: { id: string }) => x.id)).toContain(id);
    expect((await ap.post(`/v1/study-sets/${id}/copy`)).status).toBe(201);
    expect((await ap.post('/v1/study-sets', { kind: 'words', title: 'Mine', level: 'A1', words: [{ en: 'x', tr: 'y' }, { en: 'z', tr: 'w' }] })).status).toBe(201);
  });
});
