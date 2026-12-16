import { Inject, Injectable } from '@nestjs/common';
import {
  AccessToken,
  EgressClient,
  EncodedFileOutput,
  EncodedFileType,
  RoomConfiguration,
  RoomServiceClient,
  type TrackSource,
  type WebhookEvent,
  WebhookReceiver,
} from 'livekit-server-sdk';
import type { Clock } from '../../common/clock.js';
import { ApiError } from '../../common/errors.js';
import { CLOCK, CONFIG } from '../../common/tokens.js';
import type { AppConfig } from '../../config/config.js';

export interface JoinOptions {
  room: string;
  /** Our user id. Never a phone, email or name: LiveKit logs it. */
  identity: string;
  /** Shown to the other person in the room (first name for lessons). */
  name?: string;
  ttlSec: number;
  /** Which tracks the person may send; default camera, microphone, screen. */
  publishSources?: TrackSource[];
  canPublishData?: boolean;
  /** Visible to everyone in the room (e.g. role: tutor). No personal data. */
  attributes?: Record<string, string>;
  /** Applied when the token creates the room (the first person to join). */
  roomConfig?: { maxParticipants?: number; emptyTimeoutSec?: number };
}

export interface JoinTicket {
  serverUrl: string;
  token: string;
  roomName: string;
  expiresAt: string;
}

/**
 * The only place that talks to LiveKit. Everything else asks it for a join ticket or hands it a webhook.
 * Works offline: tokens and webhook checks are just signatures with the API secret.
 */
@Injectable()
export class LiveKitService {
  private readonly receiver?: WebhookReceiver;
  private readonly egress?: EgressClient;
  private readonly rooms?: RoomServiceClient;

  constructor(
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {
    if (this.enabled) {
      this.receiver = new WebhookReceiver(config.LIVEKIT_API_KEY!, config.LIVEKIT_API_SECRET!);
      this.egress = new EgressClient(config.LIVEKIT_URL!, config.LIVEKIT_API_KEY!, config.LIVEKIT_API_SECRET!);
      this.rooms = new RoomServiceClient(config.LIVEKIT_URL!, config.LIVEKIT_API_KEY!, config.LIVEKIT_API_SECRET!);
    }
  }

  get enabled(): boolean {
    const c = this.config;
    return Boolean(c.LIVEKIT_URL && c.LIVEKIT_PUBLIC_URL && c.LIVEKIT_API_KEY && c.LIVEKIT_API_SECRET);
  }

  private requireEnabled() {
    if (!this.enabled) throw new ApiError(503, 'service_unavailable', 'Video is not configured');
  }

  async joinTicket(o: JoinOptions): Promise<JoinTicket> {
    this.requireEnabled();
    const at = new AccessToken(this.config.LIVEKIT_API_KEY!, this.config.LIVEKIT_API_SECRET!, {
      identity: o.identity,
      name: o.name,
      ttl: o.ttlSec,
      ...(o.attributes ? { attributes: o.attributes } : {}),
    });
    at.addGrant({
      room: o.room,
      roomJoin: true,
      canSubscribe: true,
      canPublish: true,
      ...(o.publishSources ? { canPublishSources: o.publishSources } : {}),
      canPublishData: o.canPublishData ?? false,
      canUpdateOwnMetadata: false,
    });
    if (o.roomConfig) {
      at.roomConfig = new RoomConfiguration({
        maxParticipants: o.roomConfig.maxParticipants ?? 0,
        emptyTimeout: o.roomConfig.emptyTimeoutSec ?? 0,
      });
    }
    const token = await at.toJwt();
    return {
      serverUrl: this.config.LIVEKIT_PUBLIC_URL!,
      token,
      roomName: o.room,
      // The JWT's own clock is the real system clock; this is close enough for the client to know when to refresh.
      expiresAt: new Date(this.clock.now().getTime() + o.ttlSec * 1000).toISOString(),
    };
  }

  /** Checks the signature (Authorization header = JWT with the body's SHA-256). Throws 401 if it is wrong. */
  async verifyWebhook(rawBody: string, authHeader: string | undefined): Promise<WebhookEvent> {
    this.requireEnabled();
    if (!authHeader) throw new ApiError(401, 'unauthenticated', 'Missing webhook signature');
    try {
      return await this.receiver!.receive(rawBody, authHeader);
    } catch {
      throw new ApiError(401, 'unauthenticated', 'Invalid webhook signature');
    }
  }

  /**
   * Starts recording a room into one MP4 (both people side by side). `file` says where Egress puts it (folder or S3 bucket).
   * Returns LiveKit's id for the recording job.
   */
  async startRecording(room: string, file: EncodedFileOutput, layout: string): Promise<string> {
    this.requireEnabled();
    const info = await this.egress!.startRoomCompositeEgress(room, { file }, { layout });
    return info.egressId;
  }

  /** Stops a recording job. Already finished → fine. */
  async stopRecording(egressId: string): Promise<void> {
    this.requireEnabled();
    try {
      await this.egress!.stopEgress(egressId);
    } catch {
      // "egress already ended / not found": nothing to stop.
    }
  }

  /** Closes a room: everyone in it is disconnected (their app shows "the lesson has ended"). Missing room → fine. */
  async endRoom(room: string): Promise<void> {
    if (!this.enabled) return;
    try {
      await this.rooms!.deleteRoom(room);
    } catch {
      // Nobody joined yet or it already closed.
    }
  }
}
