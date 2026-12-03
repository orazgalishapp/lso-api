import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { RateLimitService } from '../../common/rate-limit.service.js';
import { RULES } from '../../config/config.js';
import { type JoinTicket, LiveKitService } from './livekit.service.js';

/**
 * Video rooms. Now: the private "check camera and microphone" room.
 * Next (with the bookings module): lesson rooms for a student and a tutor, recording only with both consents.
 * Later: voice AI teacher rooms, where an AI agent joins instead of a tutor.
 */
@Injectable()
export class VideoService {
  constructor(
    @Inject(LiveKitService) private readonly livekit: LiveKitService,
    @Inject(RateLimitService) private readonly limits: RateLimitService,
  ) {}

  /** A room for one person only: see your camera, hear your microphone, measure the connection. Nobody else can join. */
  async deviceCheck(userId: string): Promise<JoinTicket> {
    await this.limits.hit([{ key: `video:check:${userId}`, max: RULES.video.deviceChecksPerUserPerHour, windowSec: 3600 }]);
    return this.livekit.joinTicket({
      room: `check_${randomUUID()}`,
      identity: userId,
      ttlSec: RULES.video.deviceCheckTtlSec,
      roomConfig: { maxParticipants: 1, emptyTimeoutSec: RULES.video.deviceCheckEmptyTimeoutSec },
    });
  }
}
