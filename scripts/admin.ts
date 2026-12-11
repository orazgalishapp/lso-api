/**
 * Admin commands for tutors (until there is an admin screen). Contact = the tutor's phone or email.
 *
 *   npm run admin -- tutors                                   list tutors, status, "paid until"
 *   npm run admin -- make-tutor <contact>                      give an existing account the teacher role (then approve + trial)
 *   npm run admin -- approve  <contact>                       show the tutor to students (needs a paid subscription too)
 *   npm run admin -- suspend  <contact>                       hide the tutor
 *   npm run admin -- pay      <contact> <months> <amount₸> [note]   record a subscription payment (14 673 ₸ per month)
 *   npm run admin -- trial    <contact> <months>              free period, recorded as a trial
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
  } else if (cmd === 'make-tutor' && contact) {
    await admin.makeTutor(contact);
    console.log(`${contact}: is now a tutor (applicant). Next: approve, then trial or pay.`);
  } else if ((cmd === 'approve' || cmd === 'suspend') && contact) {
    await admin.setStatus(contact, cmd === 'approve' ? 'approved' : 'suspended');
    console.log(`${contact}: ${cmd === 'approve' ? 'approved' : 'suspended'}`);
  } else if (cmd === 'pay' && contact && a && b) {
    const r = await admin.addSubscription(contact, Number(a), Number(b), 'manual', rest.join(' ') || undefined);
    console.log(`${contact}: paid until ${day(r.paidUntil)}${r.warning ? `  (note: ${r.warning})` : ''}`);
  } else if (cmd === 'trial' && contact && a) {
    const r = await admin.addSubscription(contact, Number(a), 0, 'trial', 'trial');
    console.log(`${contact}: free until ${day(r.paidUntil)}`);
  } else {
    console.log('Usage: admin tutors | make-tutor <contact> | approve <contact> | suspend <contact> | pay <contact> <months> <amount> [note] | trial <contact> <months>');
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
