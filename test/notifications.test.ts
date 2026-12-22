import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { notifications, tutorAvailabilityRules, tutorProfiles, userRoles } from '../src/infra/db/schema.js';
import type { EmailMessage } from '../src/infra/messaging/senders.js';
import { runJobs } from '../src/jobs/run-jobs.js';
import { BookingsService } from '../src/modules/bookings/bookings.service.js';
import { NotificationsService } from '../src/modules/notifications/notifications.service.js';
import { TutorAdminService } from '../src/modules/tutors/tutor-admin.service.js';
import { api, createTestApp, expectContract, lastCode, profile, sessionCookie, type TestApp } from './helpers.js';

/** Fake clock starts 2026-12-03 06:00 UTC (11:00 in Almaty). Everyone signs up by email, as in production. */
let t: TestApp;
beforeAll(async () => {
  t = await createTestApp({ PHONE_AUTH: 'off', SITE_URL: 'https://uilearn.kz' });
});
afterAll(() => t.close());

const HOUR = 3600;
let n = 0;
async function person(name: string, uiLang: 'kk' | 'ru' = 'ru') {
  const c = api(t);
  const email = `n${++n}@mail.kz`;
  const s = await c.post('/v1/auth/email/signup', { email, password: 'Tau-Samal-2026', profile: profile({ displayName: name, uiLang }) });
  const v = await c.post(`/v1/auth/challenges/${s.body.challengeId}/verify`, { code: lastCode(t.email, email) });
  const cookie = sessionCookie(v);
  return {
    email,
    userId: v.body.user.id as string,
    post: (p: string, b?: unknown) => c.post(p, b ?? {}, { cookie }),
    put: (p: string, b: unknown) => c.put(p, b, { cookie }),
    get: (p: string) => c.get(p, cookie),
  };
}
async function tutor(name: string) {
  const p = await person(name);
  await t.db.insert(userRoles).values({ userId: p.userId, role: 'tutor' });
  await t.db.insert(tutorProfiles).values({ userId: p.userId, status: 'approved', subscriptionPaidUntil: new Date('2100-01-01T00:00:00Z') });
  await t.db.insert(tutorAvailabilityRules).values([1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ tutorId: p.userId, weekday, startMin: 0, endMin: 1440 })));
  return p;
}
const inbox = (email: string) => (t.email.sent as EmailMessage[]).filter((m) => m.to === email && !m.code && !m.subject.includes('код'));

describe('notification emails', () => {
  it('new booking → tutor; "I paid" → tutor; reminders 24 h and 1 h → both; cancel → the other side; each once', async () => {
    const tu = await tutor('Данияр Серікұлы');
    const s = await person('Айгерим', 'kk');
    const startsAt = '2026-12-05T14:00:00Z'; // 19:00 in Almaty
    const b = (await s.post('/v1/bookings', { tutorId: tu.userId, startsAt })).body;
    await s.post(`/v1/bookings/${b.id}/payment/sent`);
    await runJobs(t.app);
    expect(inbox(tu.email).map((m) => m.subject).sort()).toEqual(['UiLearn: новый урок — 05.12, 19:00', 'UiLearn: ученик отметил оплату'].sort());
    const created = inbox(tu.email).find((m) => m.subject.includes('новый урок'))!;
    expect(created.text).toContain('Айгерим записался');
    // Each person's own link straight into the call.
    expect(created.text).toContain(`https://uilearn.kz/ru/tutor/room/${b.id}`);
    // The student gets a confirmation with the link too.
    const confirmed = inbox(s.email);
    expect(confirmed.map((m) => m.subject)).toEqual(['UiLearn: сіз сабаққа жазылдыңыз — 05.12, 19:00']);
    expect(confirmed[0]!.text).toContain(`https://uilearn.kz/kk/app/room/${b.id}/check`);

    t.clock.advance(32 * HOUR); // 24 h before the start
    await runJobs(t.app);
    await runJobs(t.app); // twice: still one reminder each
    const rem = inbox(s.email).filter((m) => m.subject.includes('ертең'));
    expect(rem.map((m) => m.subject)).toEqual(['UiLearn: ертең сабақ — 05.12, 19:00']);
    expect(rem[0]!.text).toContain('Данияр'); // first name only
    expect(rem[0]!.text).not.toContain('Серікұлы');
    expect(rem[0]!.text).toContain(`/kk/app/room/${b.id}/check`);
    t.clock.advance(23 * HOUR + 30 * 60); // 30 min before
    await runJobs(t.app);
    expect(inbox(tu.email).at(-1)!.subject).toBe('UiLearn: урок через час');
    expect(inbox(tu.email).at(-1)!.text).toContain(`/ru/tutor/room/${b.id}`);
    // The room opens 10 minutes before: «join now» to both, once.
    t.clock.advance(22 * 60);
    await runJobs(t.app);
    await runJobs(t.app);
    expect(inbox(tu.email).filter((m) => m.subject.includes('комната открыта'))).toHaveLength(1);
    const open = inbox(s.email).filter((m) => m.subject.includes('бөлме ашық'));
    expect(open).toHaveLength(1);
    expect(open[0]!.text).toContain(`https://uilearn.kz/kk/app/room/${b.id}/check`);

    // Another lesson, cancelled by the tutor → the student hears.
    const b2 = (await s.post('/v1/bookings', { tutorId: tu.userId, startsAt: '2026-12-09T14:00:00Z' })).body;
    await tu.post(`/v1/bookings/${b2.id}/cancel`, {});
    await runJobs(t.app);
    expect(inbox(s.email).at(-1)!.subject).toBe('UiLearn: сабақ болмайды — 09.12, 19:00');
    expect(inbox(tu.email).filter((m) => m.subject.includes('отменён'))).toHaveLength(0);
  });

  it('test call from the admin panel: both get their own link at once; no reminders or «room open» later', async () => {
    const tu = await tutor('Сәуле');
    const s = await person('Бекзат');
    const r = await t.app.get(BookingsService).createTestLesson(tu.email, s.email, 0);
    await runJobs(t.app);
    expect(inbox(tu.email).map((m) => m.subject)).toEqual(['UiLearn: тестовый видеоурок — заходите']);
    expect(inbox(tu.email)[0]!.text).toContain(`https://uilearn.kz/ru/tutor/room/${r.id}`);
    expect(inbox(tu.email)[0]!.text).toContain('Бекзат');
    expect(inbox(s.email).map((m) => m.subject)).toEqual(['UiLearn: тестовый видеоурок — заходите']);
    expect(inbox(s.email)[0]!.text).toContain(`https://uilearn.kz/ru/app/room/${r.id}/check`);
    t.clock.advance(5 * 60);
    await runJobs(t.app);
    expect(inbox(s.email)).toHaveLength(1);
    expect(inbox(tu.email)).toHaveLength(1);
  });

  it('settings switch groups off; a cancelled lesson gets no reminder', async () => {
    const tu = await tutor('Ерлан');
    const s = await person('Мадина');
    const get = await s.get('/v1/me/notification-settings');
    expectContract(get, 'get', '/v1/me/notification-settings');
    expect(get.body).toEqual({ lessonReminders: true, lessonUpdates: true, subscriptionReminders: true });
    const put = await s.put('/v1/me/notification-settings', { lessonReminders: false });
    expectContract(put, 'put', '/v1/me/notification-settings');
    expect(put.body.lessonReminders).toBe(false);
    expect((await s.put('/v1/me/notification-settings', { sms: true })).status).toBe(400);

    const start = new Date(t.clock.now().getTime() + 30 * HOUR * 1000);
    start.setUTCMinutes(0, 0, 0);
    const res = await s.post('/v1/bookings', { tutorId: tu.userId, startsAt: start.toISOString() });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const b = res.body;
    t.clock.advance(7 * HOUR);
    await runJobs(t.app);
    expect(inbox(s.email).filter((m) => m.subject.includes('завтра'))).toHaveLength(0); // switched off
    expect(inbox(tu.email).filter((m) => m.subject.includes('завтра'))).toHaveLength(1);
    const rows = await t.db.select().from(notifications).where(eq(notifications.userId, s.userId));
    expect(rows.find((r) => r.kind === 'lesson_reminder_24h')!.status).toBe('skipped');
    await s.post(`/v1/bookings/${b.id}/cancel`, {});
    t.clock.advance(23 * HOUR);
    await runJobs(t.app);
    expect(inbox(tu.email).filter((m) => m.subject.includes('через час'))).toHaveLength(0);
  });

  it('tutor subscription: 7 days, 1 day, the end; a lapsed tutor leaves the catalogue but keeps booked lessons', async () => {
    const tu = await tutor('Гүлнар');
    const s = await person('Асхат');
    const admin = t.app.get(TutorAdminService);
    const now = t.clock.now().getTime();
    await t.db.update(tutorProfiles).set({ subscriptionPaidUntil: new Date(now + 10 * 86_400_000) }).where(eq(tutorProfiles.userId, tu.userId));
    const start = new Date(now + 12 * 86_400_000);
    start.setUTCHours(13, 0, 0, 0);
    const lesson = (await s.post('/v1/bookings', { tutorId: tu.userId, startsAt: start.toISOString() })).body;
    expect(lesson.id).toBeDefined();
    t.clock.advance(4 * 86_400 - HOUR); // 6 days 1 hour left
    await runJobs(t.app);
    expect(inbox(tu.email).at(-1)!.subject).toBe('UiLearn: подписка закончится через 7 дней');
    t.clock.advance(5 * 86_400 + 2 * HOUR); // 23 h left
    await runJobs(t.app);
    expect(inbox(tu.email).at(-1)!.subject).toBe('UiLearn: подписка заканчивается завтра');
    t.clock.advance(24 * HOUR); // ended
    await runJobs(t.app);
    await runJobs(t.app);
    expect(inbox(tu.email).filter((m) => m.subject === 'UiLearn: подписка закончилась')).toHaveLength(1);

    expect((await s.get(`/v1/tutors/${tu.userId}`)).status).toBe(404);
    expect((await s.get('/v1/tutors')).body.items.map((x: { id: string }) => x.id)).not.toContain(tu.userId);
    expect((await s.get(`/v1/bookings/${lesson.id}`)).body.status).toBe('booked');
    expect((await tu.get('/v1/bookings')).body.items.map((x: { id: string }) => x.id)).toContain(lesson.id);

    // Paying again restarts the reminders for the new period.
    await admin.addSubscription(tu.userId, 1, 14_673, 'manual');
    expect((await s.get(`/v1/tutors/${tu.userId}`)).status).toBe(200);
  });

  it('«Срочно» on the subscription page: every admin gets one email an hour; a paid tutor or a student gets none', async () => {
    const boss = await person('Админ');
    await t.db.insert(userRoles).values({ userId: boss.userId, role: 'admin' });
    const tu = await tutor('Айнур');
    await t.db.update(tutorProfiles).set({ subscriptionPaidUntil: null }).where(eq(tutorProfiles.userId, tu.userId));
    const r = await tu.post('/v1/me/subscription-urgent');
    expect(r.status).toBe(200);
    expectContract(r, 'post', '/v1/me/subscription-urgent');
    expect(r.body).toEqual({ sent: true });
    expect((await tu.post('/v1/me/subscription-urgent')).body).toEqual({ sent: true });
    await runJobs(t.app);
    const mails = inbox(boss.email).filter((m) => m.subject.includes('СРОЧНО'));
    expect(mails).toHaveLength(1);
    expect(mails[0]!.text).toContain('Айнур');
    expect(mails[0]!.text).toContain(tu.email);

    const paid = await tutor('Ерлан');
    expect((await paid.post('/v1/me/subscription-urgent')).body).toEqual({ sent: false });
    expect((await (await person('Студент')).post('/v1/me/subscription-urgent')).status).toBe(403);
  });

  it('retries a failing email with backoff, then gives up', async () => {
    const svc = t.app.get(NotificationsService);
    const p = await person('Сынақ');
    const failing = { send: async () => Promise.reject(new Error('SMTP 421')) };
    const original = (svc as unknown as { email: unknown }).email;
    (svc as unknown as { email: unknown }).email = failing;
    try {
      await svc.enqueue(p.userId, 'subscription_ended', `test-retry:${p.userId}`, { until: t.clock.now().toISOString() });
      for (let i = 0; i < 5; i++) {
        await svc.sendDue();
        t.clock.advance(3 * HOUR);
      }
      const [row] = await t.db.select().from(notifications).where(eq(notifications.dedupeKey, `test-retry:${p.userId}`));
      expect(row).toMatchObject({ status: 'failed', attempts: 5, lastError: 'SMTP 421' });
    } finally {
      (svc as unknown as { email: unknown }).email = original;
    }
  });
});
