import { Logger } from '@nestjs/common';
import { createApp } from './bootstrap.js';
import { DevCaptchaVerifier } from './common/captcha.js';
import { systemClock } from './common/clock.js';
import { loadConfig } from './config/config.js';
import { createDb } from './infra/db/db.js';
import { RedisKv } from './infra/kv/redis-kv.js';
import { LogLeadNotifier } from './infra/messaging/lead-notifier.js';
import { LogSmsSender } from './infra/messaging/senders.js';
import { emailSenderFor } from './infra/messaging/smtp-email.js';

const config = loadConfig();
const { db, close } = createDb(config.DATABASE_URL, config.DB_POOL_MAX);
const kv = new RedisKv(config.REDIS_URL);
const email = emailSenderFor(config);
const app = await createApp({
  config,
  db,
  kv,
  clock: systemClock,
  sms: new LogSmsSender(config.DEV_LOG_CODES),
  email,
  captcha: new DevCaptchaVerifier(config.NODE_ENV !== 'production'),
  leadNotifier: new LogLeadNotifier(),
});

const shutdown = async () => {
  await app.close();
  await kv.close();
  await close();
  process.exit(0);
};
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);

await app.listen(config.PORT);
new Logger('Main').log(`lso-api listening on :${config.PORT}`);
