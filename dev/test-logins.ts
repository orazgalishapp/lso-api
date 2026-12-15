/**
 * DEV ONLY. Gives the fixed test accounts from `dev:lesson-room` (phone-only) an email + password for the website login,
 * and adds a finished lesson between them yesterday (so «Ученики» shows a past lesson).
 * Logins go to dev/test-logins.local.txt (git-ignored). Run `npm run dev:lesson-room` first.
 *   npx tsx --env-file=.env dev/test-logins.ts
 */
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { eq } from 'drizzle-orm';
import { loadConfig } from '../src/config/config.js';
import { createDb } from '../src/infra/db/db.js';
import { bookings, users } from '../src/infra/db/schema.js';
import { PasswordPolicy } from '../src/modules/auth/password.policy.js';

const config = loadConfig();
if (config.NODE_ENV === 'production') throw new Error('dev only');
const { db, close } = createDb(config.DATABASE_URL);
const pw = new PasswordPolicy(config.PASSWORD_DENYLIST_PATH);
const out: string[] = [];
const ids: Record<string, string> = {};
for (const [who, phone] of [
  ['tutor', '+77010000002'],
  ['student', '+77010000001'],
] as const) {
  const [u] = await db.select().from(users).where(eq(users.phoneE164, phone));
  if (!u) throw new Error(`no ${who} ${phone}: run npm run dev:lesson-room first`);
  const email = `${who}@uilearn.test`;
  const password = `Test-${randomBytes(6).toString('hex')}`;
  await db.update(users).set({ email, emailVerifiedAt: new Date(), passwordHash: await pw.hash(password) }).where(eq(users.id, u.id));
  ids[who] = u.id;
  out.push(`${who}: ${email} / ${password}`);
}
const y = new Date(Date.now() - 24 * 3600 * 1000);
y.setUTCMinutes(0, 0, 0);
await db.insert(bookings).values({
  studentId: ids.student!,
  tutorId: ids.tutor!,
  startsAt: y,
  endsAt: new Date(y.getTime() + 3600 * 1000),
  status: 'completed',
  roomName: `lesson_dev_${randomBytes(4).toString('hex')}`,
});
writeFileSync(new URL('./test-logins.local.txt', import.meta.url), `${out.join('\n')}\n`);
console.log('written to dev/test-logins.local.txt');
await close();
