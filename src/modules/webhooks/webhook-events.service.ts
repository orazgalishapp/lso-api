import { Inject, Injectable } from '@nestjs/common';
import { and, eq, lt } from 'drizzle-orm';
import type { Clock } from '../../common/clock.js';
import { CLOCK, DB } from '../../common/tokens.js';
import { RULES } from '../../config/config.js';
import type { Db } from '../../infra/db/db.js';
import { webhookEvents } from '../../infra/db/schema.js';

export interface IncomingEvent {
  provider: string;
  eventId: string;
  type: string;
  payload: Record<string, unknown>;
  occurredAt: Date | null;
}

/** "Save first, act later" (API rules, section 9). A repeated delivery of the same event is ignored. */
@Injectable()
export class WebhookEventsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** Returns false if this event was already saved. */
  async record(e: IncomingEvent): Promise<boolean> {
    const rows = await this.db
      .insert(webhookEvents)
      .values({ ...e, receivedAt: this.clock.now() })
      .onConflictDoNothing({ target: [webhookEvents.provider, webhookEvents.eventId] })
      .returning({ id: webhookEvents.id });
    return rows.length > 0;
  }

  async markProcessed(provider: string, eventId: string): Promise<void> {
    await this.db
      .update(webhookEvents)
      .set({ processedAt: this.clock.now() })
      .where(and(eq(webhookEvents.provider, provider), eq(webhookEvents.eventId, eventId)));
  }

  /** Deletes events older than the retention period (they contain user ids). Called by jobs:purge. */
  async purgeOld(): Promise<number> {
    const cutoff = new Date(this.clock.now().getTime() - RULES.video.webhookRetentionDays * 86_400_000);
    const rows = await this.db
      .delete(webhookEvents)
      .where(lt(webhookEvents.receivedAt, cutoff))
      .returning({ id: webhookEvents.id });
    return rows.length;
  }
}
