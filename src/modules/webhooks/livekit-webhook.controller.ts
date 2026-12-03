import { Controller, HttpCode, Inject, Post, type RawBodyRequest, Req } from '@nestjs/common';
import type { AppRequest } from '../../common/http.js';
import { LiveKitService } from '../video/livekit.service.js';
import { WebhookEventsService } from './webhook-events.service.js';

/**
 * LiveKit tells us about rooms, participants, tracks and recordings. Signed with our API secret; unsigned → 401.
 * Answers 200 fast; acting on the events comes with lesson rooms and voice AI sessions.
 */
@Controller('v1/webhooks/livekit')
export class LiveKitWebhookController {
  constructor(
    @Inject(LiveKitService) private readonly livekit: LiveKitService,
    @Inject(WebhookEventsService) private readonly events: WebhookEventsService,
  ) {}

  @Post()
  @HttpCode(200)
  async receive(@Req() req: RawBodyRequest<AppRequest>) {
    const raw = req.rawBody?.toString('utf8') ?? '';
    const event = await this.livekit.verifyWebhook(raw, req.headers.authorization);
    const createdAt = Number(event.createdAt);
    await this.events.record({
      provider: 'livekit',
      eventId: event.id,
      type: event.event,
      payload: event.toJson() as Record<string, unknown>,
      occurredAt: createdAt > 0 ? new Date(createdAt * 1000) : null,
    });
    return { received: true };
  }
}
