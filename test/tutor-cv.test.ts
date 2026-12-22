import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { tutorProfiles, userRoles } from '../src/infra/db/schema.js';
import { hasContact } from '../src/common/text.js';
import { api, createTestApp, expectContract, freshPhone, lastCode, profile, sessionCookie, type TestApp } from './helpers.js';

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
afterAll(() => t.close());

async function person(displayName: string) {
  const c = api(t);
  const phone = freshPhone();
  const start = await c.post('/v1/auth/phone/start', { purpose: 'signup', phone, profile: profile({ displayName }) });
  const v = await c.post(`/v1/auth/challenges/${start.body.challengeId}/verify`, { code: lastCode(t.sms, phone) });
  const cookie = sessionCookie(v);
  return {
    userId: v.body.user.id as string,
    cookie,
    put: (path: string, body: unknown) => c.put(path, body, { cookie }),
    get: (path: string) => c.get(path, cookie),
    del: (path: string) => c.del(path, cookie),
  };
}
async function tutor(name: string, paid = true) {
  const p = await person(name);
  await t.db.insert(userRoles).values({ userId: p.userId, role: 'tutor' });
  await t.db.insert(tutorProfiles).values({ userId: p.userId, status: paid ? 'approved' : 'applicant', subscriptionPaidUntil: paid ? new Date('2030-01-01T00:00:00Z') : null });
  return p;
}
/** A tiny valid PNG (1×1). */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

const CV = {
  headline: 'IELTS-тренер, 7 лет опыта',
  experienceYears: 7,
  englishLevel: 'c2',
  specialties: ['ielts', 'speaking', 'business'],
  certificates: [{ name: 'CELTA', detail: '2019' }, { name: 'IELTS', detail: '8.5' }],
  education: [{ place: 'КазУМОиМЯ имени Абылай хана', degree: 'Филолог, преподаватель английского', year: '2016' }],
  workHistory: [{ place: 'Языковая школа', role: 'Преподаватель', years: '2017–2023' }],
  lessonStyle: 'Говорим 70% урока, грамматику объясняю на примерах из вашей жизни.',
  bio: 'Люблю работать со взрослыми, которые давно не говорили по-английски.',
};

describe('tutor CV', () => {
  it('the tutor fills the CV and a photo; students see both on the card; contacts in the text are refused', async () => {
    const tu = await tutor('Мадина Ахметова');
    const saved = await tu.put('/v1/me/tutor-profile', CV);
    expect(saved.status).toBe(200);
    expectContract(saved, 'put', '/v1/me/tutor-profile');
    expect(saved.body).toMatchObject({ ...CV, photoUrl: null });

    const photo = await api(t).put('/v1/me/tutor-photo', PNG, { cookie: tu.cookie, headers: { 'Content-Type': 'image/png' } });
    expect(photo.status).toBe(200);
    expect(photo.body.photoUrl).toMatch(new RegExp(`^/v1/tutors/${tu.userId}/photo\\?v=\\d+$`));

    const s = await person('Асхат');
    const card = await s.get(`/v1/tutors/${tu.userId}`);
    expectContract(card, 'get', '/v1/tutors/{tutorId}');
    expect(card.body).toMatchObject({ headline: CV.headline, specialties: CV.specialties, certificates: CV.certificates, photoUrl: photo.body.photoUrl });
    const img = await s.get(photo.body.photoUrl);
    expect(img.status).toBe(200);
    expect(img.headers['content-type']).toBe('image/png');

    for (const bad of [{ bio: 'Пишите в WhatsApp +7 701 123 45 67' }, { headline: 'Мой инстаграм @madina_english' }, { lessonStyle: 'Подробнее на madina.kz' }]) {
      const r = await tu.put('/v1/me/tutor-profile', bad);
      expect(r.status).toBe(400);
      expect(r.body.error.code).toBe('contacts_not_allowed');
    }
    expect((await tu.put('/v1/me/tutor-profile', { certificates: [{ name: 'x' }] })).status).toBe(400);

    expect((await tu.del('/v1/me/tutor-photo')).body.photoUrl).toBeNull();
    expect((await s.get(photo.body.photoUrl)).status).toBe(404);
  });

  it('a tutor not yet in the catalogue sees the own photo; students do not', async () => {
    const tu = await tutor('Ерлан', false);
    const r = await api(t).put('/v1/me/tutor-photo', PNG, { cookie: tu.cookie, headers: { 'Content-Type': 'image/png' } });
    expect((await tu.get(r.body.photoUrl)).status).toBe(200);
    expect((await (await person('Дана')).get(r.body.photoUrl)).status).toBe(404);
    expect((await api(t).put('/v1/me/tutor-photo', Buffer.from('not an image at all'), { cookie: tu.cookie, headers: { 'Content-Type': 'image/png' } })).status).toBe(400);
  });

  it('spots contacts but lets ordinary CV text through', () => {
    for (const s of ['+7 (701) 123-45-67', 'mail me: a.b@gmail.com', 'https://x.kz', 't.me/abc', 'пишите в ватсап', '@english_pro'])
      expect(hasContact(s), s).toBe(true);
    for (const s of ['IELTS 8.0, CELTA 2019', 'Опыт 7 лет, 2017–2023', 'Past Simple и Present Perfect', 'КазНУ им. аль-Фараби, 2015'])
      expect(hasContact(s), s).toBe(false);
  });
});
