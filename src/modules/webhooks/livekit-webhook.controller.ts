import { Controller, HttpCode, Inject, Post, type RawBodyRequest, Req } from '@nestjs/common';
import type { AppRequest } from '../../common/http.js';
import { BookingsService } from '../bookings/bookings.service.js';
import { RecordingsService } from '../bookings/recordings.service.js';
import { LiveKitService } from '../video/livekit.service.js';
import { WebhookEventsService } from './webhook-events.service.js';

/**
 * LiveKit tells us about rooms, participants, tracks and recordings. Signed with our API secret; unsigned → 401.
 * Answers 200 fast. Acts now on: a person entering a lesson room (the lesson becomes `in_progress`, and recording
 * starts if both agreed earlier) and recording jobs (`egress_*`: the file is ready or failed).
 * Later: rooms finished (no-shows), voice AI sessions.
 */
@Controller('v1/webhooks/livekit')
export class LiveKitWebhookController {
  constructor(
    @Inject(LiveKitService) private readonly livekit: LiveKitService,
    @Inject(WebhookEventsService) private readonly events: WebhookEventsService,
    @Inject(BookingsService) private readonly bookings: BookingsService,
    @Inject(RecordingsService) private readonly recordings: RecordingsService,
  ) {}

  @Post()
  @HttpCode(200)
  async receive(@Req() req: RawBodyRequest<AppRequest>) {
    const raw = req.rawBody?.toString('utf8') ?? '';
    const event = await this.livekit.verifyWebhook(raw, req.headers.authorization);
    const createdAt = Number(event.createdAt);
    const occurredAt = createdAt > 0 ? new Date(createdAt * 1000) : null;
    const isNew = await this.events.record({
      provider: 'livekit',
      eventId: event.id,
      type: event.event,
      payload: event.toJson() as Record<string, unknown>,
      occurredAt,
    });
    if (isNew) {
      let acted: boolean;
      if (event.event.startsWith('egress_')) {
        acted = await this.recordings.onEgressEvent(event.egressInfo);
      } else {
        acted = await this.bookings.onRoomEvent({
          type: event.event,
          roomName: event.room?.name,
          identity: event.participant?.identity,
          at: occurredAt ?? new Date(),
        });
        if (event.event === 'participant_joined' && event.room?.name) await this.recordings.syncRoom(event.room.name);
      }
      if (acted) await this.events.markProcessed('livekit', event.id);
    }
    return { received: true };
  }
}
