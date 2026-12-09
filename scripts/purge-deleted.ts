/**
 * Anonymises accounts whose 30-day deletion grace period is over, deletes expired lesson recordings and old webhook events.
 * Run it every hour (cron / Kubernetes CronJob): `npm run jobs:purge`. Safe to run twice at once.
 */
import { createApp } from '../src/bootstrap.js';
import { DevCaptchaVerifier } from '../src/common/captcha.js';
import { systemClock } from '../src/common/clock.js';
import { loadConfig } from '../src/config/config.js';
import { createDb } from '../src/infra/db/db.js';
import { RedisKv } from '../src/infra/kv/redis-kv.js';
import { LogLeadNotifier } from '../src/infra/messaging/lead-notifier.js';
import { LogEmailSender, LogSmsSender } from '../src/infra/messaging/senders.js';
import { RecordingsService } from '../src/modules/bookings/recordings.service.js';
import { AccountDeletionService } from '../src/modules/privacy/account-deletion.service.js';
import { WebhookEventsService } from '../src/modules/webhooks/webhook-events.service.js';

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
let total = 0;
for (let n = -1; n !== 0; ) {
  n = await app.get(AccountDeletionService).purgeDue(100);
  total += n;
}
console.log(`accounts anonymised: ${total}`);
console.log(`expired lesson recordings deleted: ${await app.get(RecordingsService).purgeExpired()}`);
console.log(`old webhook events deleted: ${await app.get(WebhookEventsService).purgeOld()}`);
await app.close();
await kv.close();
await close();
