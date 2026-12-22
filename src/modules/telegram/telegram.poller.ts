import { setTimeout as sleep } from 'node:timers/promises';
import { Logger } from '@nestjs/common';
import type { TelegramClient, TgUpdate } from '../../infra/telegram/telegram-client.js';
import { COMMANDS } from './telegram.texts.js';

/**
 * Asks Telegram for new messages (long polling), so nothing on our server has to be open to Telegram.
 * Runs in the API process only: one bot token allows one reader. `deploy/monitor.sh` needs its own, separate bot.
 */
export class TelegramPoller {
  private readonly log = new Logger('Telegram');
  private readonly stopping = new AbortController();
  private running: Promise<void> | null = null;

  constructor(
    private readonly client: TelegramClient,
    private readonly handle: (u: TgUpdate) => Promise<void>,
    private readonly pauseMs = 5_000,
  ) {}

  start() {
    this.running ??= this.loop();
  }

  async stop() {
    this.stopping.abort();
    await this.running;
  }

  private async loop() {
    const { signal } = this.stopping;
    for (const lang of ['ru', 'kk'] as const) await this.client.setCommands(lang, COMMANDS[lang]).catch((e: Error) => this.log.warn(e.message));
    let offset = 0;
    let quiet = false;
    while (!signal.aborted) {
      let updates: TgUpdate[];
      try {
        updates = await this.client.updates(offset, 25, signal);
        quiet = false;
      } catch (err) {
        if (signal.aborted) return;
        if (!quiet) this.log.warn(`waiting for Telegram: ${(err as Error).message}`); // once per outage
        quiet = true;
        await sleep(this.pauseMs, undefined, { signal }).catch(() => undefined);
        continue;
      }
      for (const u of updates) {
        offset = u.update_id + 1;
        // One bad message must not stop the bot, and is not asked for again.
        await this.handle(u).catch((e: Error) => this.log.error(`update failed: ${e.message}`));
      }
    }
  }
}
