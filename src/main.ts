import { Logger } from '@nestjs/common';
import { createApp } from './bootstrap.js';
import { DevCaptchaVerifier } from './common/captcha.js';
import { systemClock } from './common/clock.js';
import { loadConfig } from './config/config.js';
import { createDb } from './infra/db/db.js';
import { RedisKv } from './infra/kv/redis-kv.js';
import { LogLeadNotifier } from './infra/messaging/lead-notifier.js';
import { type EmailSender, LogEmailSender, LogSmsSender } from './infra/messaging/senders.js';
import { SmtpEmailSender } from './infra/messaging/smtp-email.js';

const config = loadConfig();
const { db, close } = createDb(config.DATABASE_URL);
const kv = new RedisKv(config.REDIS_URL);
const email: EmailSender =
  config.EMAIL_PROVIDER === 'smtp'
    ? new SmtpEmailSender({
        host: config.SMTP_HOST!,
        port: config.SMTP_PORT,
        secure: config.SMTP_SECURE,
        // In production the code must never travel unencrypted.
        requireTLS: config.NODE_ENV === 'production' && !config.SMTP_SECURE,
        user: config.SMTP_USER,
        pass: config.SMTP_PASS,
        from: config.EMAIL_FROM,
      })
    : new LogEmailSender(config.DEV_LOG_CODES);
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
