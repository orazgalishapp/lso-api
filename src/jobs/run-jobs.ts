import type { INestApplicationContext } from '@nestjs/common';
import { Logger } from '@nestjs/common';
import { BookingsService } from '../modules/bookings/bookings.service.js';
import { RecordingsService } from '../modules/bookings/recordings.service.js';
import { AccountDeletionService } from '../modules/privacy/account-deletion.service.js';
import { RetentionService } from '../modules/privacy/retention.service.js';
import { GiftsService } from '../modules/gifts/gifts.service.js';
import { NotificationsService } from '../modules/notifications/notifications.service.js';
import { WebhookEventsService } from '../modules/webhooks/webhook-events.service.js';
import { PlatformStatusService } from '../modules/admin/platform-status.service.js';
import { SecurityService } from '../modules/security/security.service.js';

/** Extra steps other modules add (notifications). Kept as a list so tests and the script run the same thing. */
export const extraJobs: Array<{ name: string; run: (app: INestApplicationContext) => Promise<unknown> }> = [];

/** One pass of every background job. Used by `npm run jobs` and by the tests (with a fake clock). */
export async function runJobs(app: INestApplicationContext): Promise<Record<string, unknown>> {
  const log = new Logger('Jobs');
  const steps: Array<[string, () => Promise<unknown>]> = [
    ['lessonsClosed', () => app.get(BookingsService).closeFinished()],
    [
      'accountsAnonymised',
      async () => {
        let total = 0;
        for (let n = -1; n !== 0; ) {
          n = await app.get(AccountDeletionService).purgeDue(100);
          total += n;
        }
        return total;
      },
    ],
    ['recordingsDeleted', () => app.get(RecordingsService).purgeExpired()],
    ['webhookEventsDeleted', () => app.get(WebhookEventsService).purgeOld()],
    ['journalsTrimmed', () => app.get(RetentionService).purge()],
    // Before the messages, so a birthday gift is announced in the same pass.
    ['giftsGiven', () => app.get(GiftsService).tick()],
    // Before the messages, so a security alert raised in the digest goes out in the same pass.
    ['securityDigest', () => app.get(SecurityService).dailyDigest()],
    ['notifications', () => app.get(NotificationsService).tick()],
    ['platformStatusWeek', () => app.get(PlatformStatusService).snapshotWeek()],
    ...extraJobs.map((j) => [j.name, () => j.run(app)] as [string, () => Promise<unknown>]),
  ];
  const report: Record<string, unknown> = {};
  for (const [name, run] of steps) {
    try {
      report[name] = await run();
    } catch (err) {
      log.error(`${name} failed: ${(err as Error).message}`);
      report[name] = { error: (err as Error).message };
    }
  }
  return report;
}
