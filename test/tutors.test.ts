import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { tutorProfiles, userRoles } from '../src/infra/db/schema.js';
import { fitsSchedule, freeSlots } from '../src/modules/tutors/slots.js';
import { api, createTestApp, expectContract, freshPhone, lastCode, profile, sessionCookie, type TestApp } from './helpers.js';

/** The fake clock starts Thursday 2026-12-03 06:00 UTC = 11:00 in Kazakhstan (UTC+5). */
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

async function tutor(status = 'approved', name = 'Данияр Серікұлы') {
  const p = await person(name);
  await t.db.insert(userRoles).values({ userId: p.userId, role: 'tutor' });
  await t.db.insert(tutorProfiles).values({ userId: p.userId, status, subscriptionPaidUntil: new Date('2030-01-01T00:00:00Z') });
  return p;
}

/** Friday 4 Dec, 18:00–21:00 local → free starts 18:00 … 20:00 every 30 minutes. */
const FRIDAY_EVENING = { rules: [{ weekday: 5, start: '18:00', end: '21:00' }] };
const local = (hhmm: string, date = '2026-12-04') => new Date(`${date}T${hhmm}:00+05:00`).toISOString();

describe('free times (pure)', () => {
  const base = {
    rules: [{ weekday: 5, startMin: 18 * 60, endMin: 21 * 60 }],
    busy: [],
    from: '2026-12-04',
    days: 1,
    now: new Date('2026-12-03T06:00:00Z'),
    durationMin: 50,
    stepMin: 30,
    minLeadMin: 120,
    maxAheadDays: 60,
    offsetMin: 300,
  };
  it('offers every 30 minutes where the whole lesson fits', () => {
    expect(freeSlots(base).map((d) => d.toISOString())).toEqual(['18:00', '18:30', '19:00', '19:30', '20:00'].map((h) => local(h)));
  });
  it('skips busy time, the lead time and days without a window', () => {
    const busy = [{ start: new Date(local('18:30')), end: new Date(local('19:20')) }];
    expect(freeSlots({ ...base, busy }).map((d) => d.toISOString())).toEqual([local('19:30'), local('20:00')]);
    expect(freeSlots({ ...base, now: new Date(local('16:45')) }).map((d) => d.toISOString())).toEqual([local('19:00'), local('19:30'), local('20:00')]);
    expect(freeSlots({ ...base, from: '2026-12-05' })).toEqual([]);
  });
  it('checks one start against the template and time off', () => {
    const rules = base.rules;
    expect(fitsSchedule(new Date(local('20:00')), 50, rules, [], 300)).toBe(true);
    expect(fitsSchedule(new Date(local('20:15')), 50, rules, [], 300)).toBe(false);
    expect(fitsSchedule(new Date(local('17:45')), 50, rules, [], 300)).toBe(false);
    expect(fitsSchedule(new Date(local('19:00', '2026-12-05')), 50, rules, [], 300)).toBe(false);
    const away = [{ start: new Date('2026-12-04T00:00:00+05:00'), end: new Date('2026-12-05T00:00:00+05:00') }];
    expect(fitsSchedule(new Date(local('19:00')), 50, rules, away, 300)).toBe(false);
  });
});

describe('the tutor’s week', () => {
  it('a tutor saves the week template, adds and removes time off, writes "about me"', async () => {
    const tu = await tutor();
    const empty = await tu.get('/v1/me/schedule');
    expect(empty.status).toBe(200);
    expectContract(empty, 'get', '/v1/me/schedule');
    expect(empty.body).toEqual({ timezone: 'Asia/Almaty', rules: [], timeOff: [] });

    const saved = await tu.put('/v1/me/schedule', {
      rules: [
        { weekday: 2, start: '18:00', end: '21:00' },
        { weekday: 2, start: '09:00', end: '12:00' },
        { weekday: 6, start: '10:00', end: '24:00' },
      ],
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expectContract(saved, 'put', '/v1/me/schedule');
    expect(saved.body.rules).toEqual([
      { weekday: 2, start: '09:00', end: '12:00' },
      { weekday: 2, start: '18:00', end: '21:00' },
      { weekday: 6, start: '10:00', end: '24:00' },
    ]);

    const off = await tu.post('/v1/me/schedule/time-off', { startsAt: '2026-12-20T00:00:00+05:00', endsAt: '2027-01-03T00:00:00+05:00' });
    expect(off.status, JSON.stringify(off.body)).toBe(201);
    expectContract(off, 'post', '/v1/me/schedule/time-off');
    expect(off.body.timeOff).toHaveLength(1);
    const removed = await tu.del(`/v1/me/schedule/time-off/${off.body.timeOff[0].id}`);
    expect(removed.status).toBe(200);
    expectContract(removed, 'delete', '/v1/me/schedule/time-off/{timeOffId}');
    expect(removed.body.timeOff).toEqual([]);

    const bio = await tu.put('/v1/me/tutor-profile', { bio: '  Объясняю на казахском и русском.  ' });
    expect(bio.status).toBe(200);
    expectContract(bio, 'put', '/v1/me/tutor-profile');
    expect(bio.body).toMatchObject({ status: 'approved', bio: 'Объясняю на казахском и русском.', subscription: { status: 'active', priceKzt: 14_673 } });
    expectContract(await tu.get('/v1/me/tutor-profile'), 'get', '/v1/me/tutor-profile');
    expect(bio.body.explainLanguages).toEqual([]);

    const langs = await tu.put('/v1/me/tutor-profile', { explainLanguages: ['kk', 'ru', 'en'] });
    expect(langs.status).toBe(200);
    expectContract(langs, 'put', '/v1/me/tutor-profile');
    expect(langs.body).toMatchObject({ explainLanguages: ['kk', 'ru', 'en'], bio: 'Объясняю на казахском и русском.' });
    for (const bad of [['fr'], ['kk', 'kk']]) {
      expect((await tu.put('/v1/me/tutor-profile', { explainLanguages: bad })).status).toBe(400);
    }
  });

  it('refuses overlapping, too short or off-grid windows', async () => {
    const tu = await tutor();
    for (const rules of [
      [
        { weekday: 1, start: '10:00', end: '12:00' },
        { weekday: 1, start: '11:00', end: '13:00' },
      ],
      [{ weekday: 1, start: '10:00', end: '10:30' }],
      [{ weekday: 1, start: '10:10', end: '12:00' }],
      [{ weekday: 8, start: '10:00', end: '12:00' }],
      [{ weekday: 1, start: '12:00', end: '10:00' }],
    ]) {
      const res = await tu.put('/v1/me/schedule', { rules });
      expect(res.status, JSON.stringify(rules)).toBe(400);
      expect(res.body.error.code).toBe('validation_failed');
    }
    const past = await tu.post('/v1/me/schedule/time-off', { startsAt: '2026-11-01T00:00:00+05:00', endsAt: '2026-11-02T00:00:00+05:00' });
    expect(past.status).toBe(400);
  });

  it('only tutors have a week', async () => {
    const s = await person();
    expect((await s.get('/v1/me/schedule')).status).toBe(403);
    expect((await s.put('/v1/me/schedule', FRIDAY_EVENING)).status).toBe(403);
  });
});

describe('finding a time and booking it', () => {
  it('the student sees free times without the tutor’s other lessons, their own lessons or time off', async () => {
    const tu = await tutor();
    await tu.put('/v1/me/schedule', FRIDAY_EVENING);
    const s = await person();

    const res = await s.get(`/v1/tutors/${tu.userId}/slots?from=2026-12-04&days=1`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expectContract(res, 'get', '/v1/tutors/{tutorId}/slots');
    expect(res.body).toMatchObject({ timezone: 'Asia/Almaty', from: '2026-12-04', to: '2026-12-04', durationMin: 50 });
    expect(res.body.slots).toEqual(['18:00', '18:30', '19:00', '19:30', '20:00'].map((h) => local(h)));

    // Someone else books 18:30 → 18:00, 18:30 and 19:00 are gone.
    const other = await person();
    expect((await other.post('/v1/bookings', { tutorId: tu.userId, startsAt: local('18:30') })).status).toBe(201);
    expect((await s.get(`/v1/tutors/${tu.userId}/slots?from=2026-12-04&days=1`)).body.slots).toEqual([local('19:30'), local('20:00')]);

    // Time off on that day → nothing.
    await tu.post('/v1/me/schedule/time-off', { startsAt: '2026-12-04T00:00:00+05:00', endsAt: '2026-12-05T00:00:00+05:00' });
    expect((await s.get(`/v1/tutors/${tu.userId}/slots?from=2026-12-04&days=1`)).body.slots).toEqual([]);

    // The student's own lesson at 20:00 (with another tutor) hides 19:30 and 20:00 with a third tutor.
    const tu2 = await tutor();
    await tu2.put('/v1/me/schedule', FRIDAY_EVENING);
    expect((await s.post('/v1/bookings', { tutorId: tu2.userId, startsAt: local('20:00') })).status).toBe(201);
    const tu3 = await tutor();
    await tu3.put('/v1/me/schedule', FRIDAY_EVENING);
    expect((await s.get(`/v1/tutors/${tu3.userId}/slots?from=2026-12-04&days=1`)).body.slots).toEqual([local('18:00'), local('18:30'), local('19:00')]);
  });

  it('a booking must be inside the tutor’s week', async () => {
    const tu = await tutor();
    await tu.put('/v1/me/schedule', FRIDAY_EVENING);
    const s = await person();
    for (const startsAt of [local('17:00'), local('20:15'), local('19:00', '2026-12-05')]) {
      const res = await s.post('/v1/bookings', { tutorId: tu.userId, startsAt });
      expect(res.status, startsAt).toBe(422);
      expect(res.body.error).toMatchObject({ code: 'booking_time_invalid', params: { reason: 'not_available' } });
    }
    expect((await s.post('/v1/bookings', { tutorId: tu.userId, startsAt: local('20:00') })).status).toBe(201);
  });

  it('the catalogue lists approved tutors, those with free time first', async () => {
    const busy = await tutor('approved', 'Ербол Без Времени');
    const free = await tutor('approved', 'Мадина Свободная');
    await free.put('/v1/me/schedule', FRIDAY_EVENING);
    await free.put('/v1/me/tutor-profile', { bio: 'IELTS 8.0', explainLanguages: ['ru', 'en'] });
    const applicant = await tutor('applicant', 'Аружан Заявка');
    await applicant.put('/v1/me/schedule', FRIDAY_EVENING);

    const s = await person();
    const list = await s.get('/v1/tutors');
    expect(list.status).toBe(200);
    expectContract(list, 'get', '/v1/tutors');
    const ids = list.body.items.map((x: { id: string }) => x.id);
    expect(ids).toContain(busy.userId);
    expect(ids).not.toContain(applicant.userId);
    expect(ids.indexOf(free.userId)).toBeLessThan(ids.indexOf(busy.userId));
    expect(list.body.items.find((x: { id: string }) => x.id === free.userId).explainLanguages).toEqual(['ru', 'en']);
    const card = list.body.items.find((x: { id: string }) => x.id === free.userId);
    expect(card).toEqual({ id: free.userId, displayName: 'Мадина', bio: 'IELTS 8.0', explainLanguages: ['ru', 'en'], nextSlotAt: expect.any(String), lessonPriceKzt: null, paymentMethods: [], headline: '', experienceYears: null, englishLevel: null, specialties: [], certificates: [], education: [], workHistory: [], lessonStyle: '', photoUrl: null });
    expect(list.body.items.find((x: { id: string }) => x.id === busy.userId).nextSlotAt).toBeNull();

    // A tutor does not see themself; an applicant's page is not there.
    expect((await free.get('/v1/tutors')).body.items.map((x: { id: string }) => x.id)).not.toContain(free.userId);
    const one = await s.get(`/v1/tutors/${free.userId}`);
    expectContract(one, 'get', '/v1/tutors/{tutorId}');
    expect(one.body.displayName).toBe('Мадина');
    expect((await s.get(`/v1/tutors/${applicant.userId}`)).status).toBe(404);
    expect((await s.get(`/v1/tutors/${applicant.userId}/slots`)).status).toBe(404);
  });
});
