/**
 * Background jobs, run every few minutes (the `jobs` service in deploy/compose.yaml): `npm run jobs`.
 * Each step is safe to run twice at once and keeps going if another step fails.
 *   - close lessons whose room has closed (completed / no-show / missed)
 *   - anonymise accounts whose 30-day deletion period is over
 *   - delete expired lesson recordings and old webhook events
 *   - delete journal rows whose keeping period is over (RULES.retention)
 *   - send due notifications (lesson reminders, subscription reminders)
 */
import { createApp } from '../src/bootstrap.js';
import { DevCaptchaVerifier } from '../src/common/captcha.js';
import { systemClock } from '../src/common/clock.js';
import { loadConfig } from '../src/config/config.js';
import { createDb } from '../src/infra/db/db.js';
import { RedisKv } from '../src/infra/kv/redis-kv.js';
import { LogLeadNotifier } from '../src/infra/messaging/lead-notifier.js';
import { LogSmsSender } from '../src/infra/messaging/senders.js';
import { HttpTelegramClient } from '../src/infra/telegram/telegram-client.js';
import { emailSenderFor } from '../src/infra/messaging/smtp-email.js';
import { runJobs } from '../src/jobs/run-jobs.js';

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
    email: emailSenderFor(config),
    captcha: new DevCaptchaVerifier(false),
    leadNotifier: new LogLeadNotifier(),
    telegram: config.TELEGRAM_BOT_TOKEN ? new HttpTelegramClient(config.TELEGRAM_BOT_TOKEN) : null,
  },
  { logger: false },
);
const report = await runJobs(app);
for (const [step, result] of Object.entries(report)) console.log(`${step}: ${JSON.stringify(result)}`);
await app.close();
await kv.close();
await close();
