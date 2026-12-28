import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { securityEvents, userRoles } from '../src/infra/db/schema.js';
import { runJobs } from '../src/jobs/run-jobs.js';
import { api, createTestApp, lastCode, profile, sessionCookie, type TestApp } from './helpers.js';

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp({ PHONE_AUTH: 'off' });
});
afterAll(() => t.close());

let n = 0;
async function account(name: string) {
  const c = api(t);
  const email = `sec${++n}-${Date.now()}@mail.kz`;
  const password = 'Tau-Samal-2026';
  const s = await c.post('/v1/auth/email/signup', { email, password, profile: profile({ displayName: name }) });
  const v = await c.post(`/v1/auth/challenges/${s.body.challengeId}/verify`, { code: lastCode(t.email, email) });
  return { email, password, userId: v.body.user.id as string };
}
const events = async (type?: string) => (await t.db.select().from(securityEvents)).filter((e) => !type || e.type === type);

describe('breach detection', () => {
  it('flags an admin login from a new address, but not the first one', async () => {
    const boss = await account('Әлішер');
    await t.db.insert(userRoles).values({ userId: boss.userId, role: 'admin' });

    // First admin login from one address: recorded, no alert.
    await api(t, '10.0.0.1').post('/v1/auth/email/login', { email: boss.email, password: boss.password });
    expect((await events('admin_login')).some((e) => e.userId === boss.userId && e.ip === '10.0.0.1')).toBe(true);
    expect((await events('admin_login_new')).filter((e) => e.userId === boss.userId)).toHaveLength(0);

    // Second login from a different address: alert.
    await api(t, '10.0.0.2').post('/v1/auth/email/login', { email: boss.email, password: boss.password });
    const unusual = (await events('admin_login_new')).filter((e) => e.userId === boss.userId);
    expect(unusual).toHaveLength(1);
    expect(unusual[0]).toMatchObject({ ip: '10.0.0.2', severity: 'warn' });

    // Logging in again from the known address raises nothing more.
    await api(t, '10.0.0.1').post('/v1/auth/email/login', { email: boss.email, password: boss.password });
    expect((await events('admin_login_new')).filter((e) => e.userId === boss.userId)).toHaveLength(1);
  });

  it('flags a burst of failed logins once the account is locked out', async () => {
    const c = api(t, '10.9.9.9');
    const email = `burst-${Date.now()}@mail.kz`;
    for (let i = 0; i < 7; i++) await c.post('/v1/auth/email/login', { email, password: 'wrong-pass-123' });
    const burst = await events('failed_login_burst');
    expect(burst.length).toBeGreaterThanOrEqual(1);
    // Deduped to one per account per hour, not one per attempt.
    expect(burst).toHaveLength(1);
  });

  it('daily digest alerts on a brand-new admin and emails the admins', async () => {
    const r = (await runJobs(t.app)).securityDigest as { sent: boolean; newAdmins: number };
    expect(r.newAdmins).toBeGreaterThanOrEqual(1); // the admin created above counts as new
    expect(r.sent).toBe(true);
    expect((await events('new_admin')).length).toBeGreaterThanOrEqual(1);
    expect((await events('digest')).length).toBe(1);

    // The alert reached an admin by email (admin notices never go through Telegram).
    const mail = t.email.sent.filter((m) => 'subject' in m && m.subject.includes('UiLearn безопасность'));
    expect(mail.length).toBeGreaterThanOrEqual(1);

    // Runs once per day: a second pass sends nothing new.
    const again = (await runJobs(t.app)).securityDigest as { sent: boolean };
    expect(again.sent).toBe(false);
  });
});
