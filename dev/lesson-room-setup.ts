/**
 * DEV ONLY. Makes a lesson that starts now between two fixed test accounts, so you can sign in on the website
 * (tutor in one browser window, student in another) and enter the same room. Also writes passes for the bare test page.
 *   npm run dev:lesson-room
 * Uses the real API code in-process with the local Postgres, KeyDB and LiveKit from docker compose.
 */
import { randomInt } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { and, eq, gt, inArray } from 'drizzle-orm';
import request from 'supertest';
import { createApp } from '../src/bootstrap.js';
import { DevCaptchaVerifier } from '../src/common/captcha.js';
import { systemClock } from '../src/common/clock.js';
import { loadConfig } from '../src/config/config.js';
import { createDb } from '../src/infra/db/db.js';
import { bookings, consentDocuments, tutorAvailabilityRules, tutorProfiles, userRoles, users } from '../src/infra/db/schema.js';
import { RedisKv } from '../src/infra/kv/redis-kv.js';
import { LogLeadNotifier } from '../src/infra/messaging/lead-notifier.js';
import { OutboxSender } from '../src/infra/messaging/senders.js';

const PAGE = process.env.ROOM_TEST_PAGE ?? 'http://localhost:5174/';
const config = loadConfig();
if (config.NODE_ENV === 'production') throw new Error('dev only');
const { db, close } = createDb(config.DATABASE_URL);
const kv = new RedisKv(config.REDIS_URL);
const sms = new OutboxSender();
const app = await createApp(
  { config, db, kv, clock: systemClock, sms, email: new OutboxSender(), captcha: new DevCaptchaVerifier(true), leadNotifier: new LogLeadNotifier() },
  { logger: false },
);
const server = app.getHttpServer();
const ip = `10.99.${randomInt(250)}.${randomInt(1, 250)}`;
const docs = await db.select({ kind: consentDocuments.kind, version: consentDocuments.version }).from(consentDocuments);
const accepted = docs.filter((d) => ['personal_data', 'offer', 'rules'].includes(d.kind));

/** Fixed test accounts (Kazakh mobile format, never real people). */
export const TEST_STUDENT = { phone: '+77010000001', name: 'Айгерим Тест' };
export const TEST_TUTOR = { phone: '+77010000002', name: 'Данияр Тест' };

async function signUp(displayName: string, phone: string) {
  const start = await request(server)
    .post('/v1/auth/phone/start')
    .set('X-LSO-Client', 'web')
    .set('X-Forwarded-For', ip)
    .send({ purpose: 'signup', phone, profile: { displayName, birthDate: '1995-04-21', explainLang: 'ru', uiLang: 'ru', acceptedDocuments: accepted, marketingOptIn: false } });
  if (start.status !== 201) throw new Error(`signup: ${JSON.stringify(start.body)}`);
  const code = sms.lastTo(phone)!.code!;
  const v = await request(server).post(`/v1/auth/challenges/${start.body.challengeId}/verify`).set('X-LSO-Client', 'web').set('X-Forwarded-For', ip).send({ code });
  const cookie = ([] as string[]).concat(v.headers['set-cookie'] ?? []).find((c) => c.startsWith('lso_session='))!.split(';')[0]!;
  return { userId: v.body.user.id as string, cookie };
}

/** The account with this phone; created through the normal sign-up flow the first time. */
async function account(a: { phone: string; name: string }) {
  const [u] = await db.select({ id: users.id }).from(users).where(eq(users.phoneE164, a.phone));
  return u ? { userId: u.id, cookie: '' } : signUp(a.name, a.phone);
}
const student = await account(TEST_STUDENT);
const tutor = await account(TEST_TUTOR);
await db.insert(userRoles).values({ userId: tutor.userId, role: 'tutor' }).onConflictDoNothing();
await db
  .insert(tutorProfiles)
  .values({ userId: tutor.userId, status: 'approved', bio: 'Тестовый преподаватель: объясняю на казахском и русском.' })
  .onConflictDoNothing();
// Working hours for the booking screen: every day 09:00–21:00 (only if the tutor has not set their own).
const hasWeek = await db.select().from(tutorAvailabilityRules).where(eq(tutorAvailabilityRules.tutorId, tutor.userId));
if (!hasWeek.length) {
  await db.insert(tutorAvailabilityRules).values([1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ tutorId: tutor.userId, weekday, startMin: 9 * 60, endMin: 21 * 60 })));
}

// A lesson that is still running is reused; otherwise one is booked "now" directly (the API only books ≥ 2 hours ahead).
const [running] = await db
  .select()
  .from(bookings)
  .where(
    and(
      eq(bookings.studentId, student.userId),
      eq(bookings.tutorId, tutor.userId),
      inArray(bookings.status, ['booked', 'in_progress']),
      gt(bookings.endsAt, new Date(Date.now() + 15 * 60_000)),
    ),
  );
let id = running?.id;
let startsAt = running?.startsAt;
if (!id) {
  // Earlier test lessons that would overlap are closed first.
  await db
    .update(bookings)
    .set({ status: 'completed' })
    .where(and(inArray(bookings.studentId, [student.userId, tutor.userId]), inArray(bookings.status, ['booked', 'in_progress'])));
  await db
    .update(bookings)
    .set({ status: 'completed' })
    .where(and(inArray(bookings.tutorId, [student.userId, tutor.userId]), inArray(bookings.status, ['booked', 'in_progress'])));
  startsAt = new Date(Math.floor(Date.now() / 60_000) * 60_000);
  id = crypto.randomUUID();
  await db.insert(bookings).values({
    id,
    studentId: student.userId,
    tutorId: tutor.userId,
    startsAt,
    endsAt: new Date(startsAt.getTime() + 50 * 60_000),
    roomName: `lesson_${id}`,
  });
}

async function signedIn(who: { userId: string; cookie: string }, phone: string) {
  if (who.cookie) return who;
  const start = await request(server).post('/v1/auth/phone/start').set('X-LSO-Client', 'web').set('X-Forwarded-For', ip).send({ purpose: 'login', phone });
  if (start.status !== 201) throw new Error(`login: ${JSON.stringify(start.body)}`);
  const v = await request(server).post(`/v1/auth/challenges/${start.body.challengeId}/verify`).set('X-LSO-Client', 'web').set('X-Forwarded-For', ip).send({ code: sms.lastTo(phone)!.code! });
  return { ...who, cookie: ([] as string[]).concat(v.headers['set-cookie'] ?? []).find((c) => c.startsWith('lso_session='))!.split(';')[0]! };
}

async function ticket(who: { cookie: string }) {
  const res = await request(server).post(`/v1/bookings/${id}/join`).set('X-LSO-Client', 'web').set('X-Forwarded-For', ip).set('Cookie', who.cookie);
  if (res.status !== 201) throw new Error(`join: ${JSON.stringify(res.body)}`);
  return res.body as { serverUrl: string; token: string; role: string; expiresAt: string };
}
// Passes for the bare test page only (the website signs in by itself). Each sign-in sends a code, and a phone
// gets 5 codes an hour — so when the limit is hit, the lesson is still ready and only the bare page is skipped.
try {
  const tickets = {
    lessonId: id,
    startsAt: startsAt!.toISOString(),
    tutor: await ticket(await signedIn(tutor, TEST_TUTOR.phone)),
    student: await ticket(await signedIn(student, TEST_STUDENT.phone)),
  };
  // The test page reads this file; it is git-ignored (tokens inside).
  writeFileSync(new URL('./lesson-room-test/current.json', import.meta.url), JSON.stringify(tickets, null, 2));
} catch (err) {
  console.log(`(bare test page skipped: ${(err as Error).message.slice(0, 120)})`);
}

console.log(`\nLesson ${id} is open now (until ~${new Date(startsAt!.getTime() + 60 * 60_000).toLocaleTimeString('ru-RU')}).\n`);
console.log(`Website: sign in with phone ${TEST_TUTOR.phone} (tutor) in one window and ${TEST_STUDENT.phone} (student) in another`);
console.log(`(e.g. a normal and a private window). The code is shown on the code page. Then «Мои уроки» → «Войти».`);
console.log(`Bare test page: ${PAGE}\n`);
const [row] = await db.select({ status: bookings.status }).from(bookings).where(eq(bookings.id, id));
console.log(`status now: ${row!.status}`);
await app.close();
await kv.close();
await close();
