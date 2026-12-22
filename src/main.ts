import { Logger } from '@nestjs/common';
import { createApp } from './bootstrap.js';
import { DevCaptchaVerifier } from './common/captcha.js';
import { systemClock } from './common/clock.js';
import { loadConfig } from './config/config.js';
import { createDb } from './infra/db/db.js';
import { RedisKv } from './infra/kv/redis-kv.js';
import { LogLeadNotifier } from './infra/messaging/lead-notifier.js';
import { LogSmsSender } from './infra/messaging/senders.js';
import { HttpTelegramClient } from './infra/telegram/telegram-client.js';
import { TelegramPoller } from './modules/telegram/telegram.poller.js';
import { TelegramService } from './modules/telegram/telegram.service.js';
import { emailSenderFor } from './infra/messaging/smtp-email.js';

const config = loadConfig();
const { db, close } = createDb(config.DATABASE_URL, config.DB_POOL_MAX);
const kv = new RedisKv(config.REDIS_URL);
const email = emailSenderFor(config);
const telegram = config.TELEGRAM_BOT_TOKEN ? new HttpTelegramClient(config.TELEGRAM_BOT_TOKEN) : null;
const app = await createApp({
  config,
  db,
  kv,
  clock: systemClock,
  sms: new LogSmsSender(config.DEV_LOG_CODES),
  email,
  captcha: new DevCaptchaVerifier(config.NODE_ENV !== 'production'),
  leadNotifier: new LogLeadNotifier(),
  telegram,
});

const poller = telegram ? new TelegramPoller(telegram, (u) => app.get(TelegramService).onUpdate(u)) : null;

const shutdown = async () => {
  await poller?.stop();
  await app.close();
  await kv.close();
  await close();
  process.exit(0);
};
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);

await app.listen(config.PORT);
poller?.start();
new Logger('Main').log(`lso-api listening on :${config.PORT}`);
