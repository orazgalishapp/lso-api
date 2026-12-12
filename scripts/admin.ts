/**
 * Admin commands for tutors (until there is an admin screen). Contact = the tutor's phone or email.
 *
 *   npm run admin -- tutors                                   list tutors, status, "paid until"
 *   npm run admin -- make-admin <contact>                      give an account full admin access (website /admin)
 *   npm run admin -- make-tutor <contact>                      give an existing account the teacher role (then approve + trial)
 *   npm run admin -- approve  <contact>                       show the tutor to students (needs a paid subscription too)
 *   npm run admin -- suspend  <contact>                       hide the tutor
 *   npm run admin -- pay      <contact> <months> <amount₸> [note]   record a subscription payment (14 673 ₸ per month)
 *   npm run admin -- trial    <contact> <months>              free period, recorded as a trial
 *   npm run admin -- test-lesson <tutor> <student> [minutes]   a lesson starting in N minutes (default 5) to test the video room
 *
 * On the server: `docker compose exec api node dist/scripts/admin.js tutors`.
 */
import { createApp } from '../src/bootstrap.js';
import { DevCaptchaVerifier } from '../src/common/captcha.js';
import { systemClock } from '../src/common/clock.js';
import { loadConfig } from '../src/config/config.js';
import { createDb } from '../src/infra/db/db.js';
import { RedisKv } from '../src/infra/kv/redis-kv.js';
import { LogLeadNotifier } from '../src/infra/messaging/lead-notifier.js';
import { LogEmailSender, LogSmsSender } from '../src/infra/messaging/senders.js';
import { AdminService } from '../src/modules/admin/admin.service.js';
import { BookingsService } from '../src/modules/bookings/bookings.service.js';
import { TutorAdminService } from '../src/modules/tutors/tutor-admin.service.js';

const [cmd, contact, a, b, ...rest] = process.argv.slice(2);
const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : '—');

const config = loadConfig();
const { db, close } = createDb(config.DATABASE_URL);
const kv = new RedisKv(config.REDIS_URL);
const app = await createApp(
  {
    config,
    db,
    kv,
    clock: systemClock,
    sms: new LogSmsSender(false),
    email: new LogEmailSender(false),
    captcha: new DevCaptchaVerifier(false),
    leadNotifier: new LogLeadNotifier(),
  },
  { logger: false },
);
const admin = app.get(TutorAdminService);
/** Every change made here goes to the same admin log as the website (no admin user: it ran on the server). */
const log = (action: string, details: Record<string, unknown>) => app.get(AdminService).log(null, action, null, { contact, ...details });
let code = 0;
try {
  if (cmd === 'tutors') {
    const rows = await admin.list();
    console.table(
      rows.map((r) => ({
        name: r.displayName,
        contact: r.phone ?? r.email,
        status: r.status,
        paidUntil: day(r.paidUntil),
        price: r.price ?? '—',
        kaspi: [r.kaspiPhone ? 'phone' : '', r.kaspiPayUrl ? 'pay-link' : ''].filter(Boolean).join('+') || '—',
      })),
    );
  } else if (cmd === 'make-admin' && contact) {
    const { id } = await admin.makeRole(contact, 'admin');
    await app.get(AdminService).log(null, 'cli.make_admin', id);
    console.log(`${contact}: is now an admin. Log out and log in again on the website, then open /ru/admin.`);
  } else if (cmd === 'make-tutor' && contact) {
    await admin.makeTutor(contact);
    await log('cli.make_tutor', {});
    console.log(`${contact}: is now a tutor (applicant). Next: approve, then trial or pay.`);
  } else if ((cmd === 'approve' || cmd === 'suspend') && contact) {
    await admin.setStatus(contact, cmd === 'approve' ? 'approved' : 'suspended');
    await log('cli.tutor_status', { status: cmd === 'approve' ? 'approved' : 'suspended' });
    console.log(`${contact}: ${cmd === 'approve' ? 'approved' : 'suspended'}`);
  } else if (cmd === 'pay' && contact && a && b) {
    const r = await admin.addSubscription(contact, Number(a), Number(b), 'manual', rest.join(' ') || undefined);
    await log('cli.tutor_subscription', { method: 'manual', months: Number(a), amountKzt: Number(b), paidUntil: r.paidUntil.toISOString() });
    console.log(`${contact}: paid until ${day(r.paidUntil)}${r.warning ? `  (note: ${r.warning})` : ''}`);
  } else if (cmd === 'trial' && contact && a) {
    const r = await admin.addSubscription(contact, Number(a), 0, 'trial', 'trial');
    await log('cli.tutor_subscription', { method: 'trial', months: Number(a), paidUntil: r.paidUntil.toISOString() });
    console.log(`${contact}: free until ${day(r.paidUntil)}`);
  } else if (cmd === 'test-lesson' && contact && a) {
    const r = await app.get(BookingsService).createTestLesson(contact, a, b === undefined ? 5 : Number(b));
    await log('cli.test_lesson', { student: a, bookingId: r.id, startsAt: r.startsAt.toISOString() });
    const t = (d: Date) => d.toLocaleTimeString('ru-RU', { timeZone: 'Asia/Almaty', hour: '2-digit', minute: '2-digit' });
    console.log(`Test lesson ${r.id}`);
    console.log(`  starts ${t(r.startsAt)} Almaty time; the room is open ${t(r.opensAt)}–${t(r.closesAt)}`);
    console.log(`  both people: sign in and open "Мои уроки" → the lesson → "Войти в урок"`);
  } else {
    console.log('Usage: admin tutors | make-admin <contact> | make-tutor <contact> | approve <contact> | suspend <contact> | pay <contact> <months> <amount> [note] | trial <contact> <months> | test-lesson <tutor> <student> [minutes]');
    code = 2;
  }
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  code = 1;
}
await app.close();
await kv.close();
await close();
process.exit(code);
