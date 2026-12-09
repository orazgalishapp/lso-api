import { createReadStream } from 'node:fs';
import { rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, inArray, lt, or } from 'drizzle-orm';
import { EgressStatus, type EgressInfo } from 'livekit-server-sdk';
import { z } from 'zod';
import type { Clock } from '../../common/clock.js';
import { ApiError } from '../../common/errors.js';
import { CLOCK, CONFIG, DB } from '../../common/tokens.js';
import { type AppConfig, RULES } from '../../config/config.js';
import type { Db } from '../../infra/db/db.js';
import { bookings, lessonRecordings, recordingConsents } from '../../infra/db/schema.js';
import { LiveKitService } from '../video/livekit.service.js';

const R = RULES.recordings;
const MIN = 60_000;

type RecordingRow = typeof lessonRecordings.$inferSelect;

export interface RecordingView {
  id: string;
  status: 'recording' | 'processing' | 'ready' | 'failed';
  startedAt: string;
  endedAt: string | null;
  durationSec: number | null;
  sizeBytes: number | null;
  deleteAfter: string;
}

const view = (r: RecordingRow): RecordingView => ({
  id: r.id,
  status: r.status as RecordingView['status'],
  startedAt: r.startedAt.toISOString(),
  endedAt: r.endedAt?.toISOString() ?? null,
  durationSec: r.durationSec,
  sizeBytes: r.sizeBytes,
  deleteAfter: r.deleteAfter.toISOString(),
});

/**
 * Lesson recordings. The rule: a recording runs only while BOTH people say yes and the lesson is running.
 * - `sync(bookingId)` is called after every consent change and when someone enters the room: starts or stops.
 * - LiveKit's webhook (`egress_*`) says when the file is ready.
 * - Only the student and the tutor of the lesson can list, watch or delete it. Auto-deleted after `keepDays`.
 * Development: files in a local folder (RECORDINGS_DIR). Production: S3 storage in Kazakhstan (not built yet).
 */
@Injectable()
export class RecordingsService {
  private readonly log = new Logger('Recordings');

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(LiveKitService) private readonly livekit: LiveKitService,
  ) {}

  get enabled(): boolean {
    return this.livekit.enabled && Boolean(this.config.RECORDINGS_DIR);
  }

  /** Starts or stops the recording of one lesson so it matches the two consents. Never throws: consent is saved anyway. */
  async sync(bookingId: string): Promise<void> {
    if (!this.enabled) return;
    try {
      await this.db.transaction(async (tx) => {
        // Row lock: two "yes" at the same moment must not start two recordings.
        const [b] = await tx.select().from(bookings).where(eq(bookings.id, bookingId)).for('update');
        if (!b) return;
        const consents = await tx.select().from(recordingConsents).where(eq(recordingConsents.bookingId, b.id));
        const yes = (uid: string) => consents.some((c) => c.userId === uid && c.granted);
        const now = this.clock.now();
        const closesAt = new Date(b.endsAt.getTime() + RULES.lessons.roomClosesAfterMin * MIN);
        const wanted = yes(b.studentId) && yes(b.tutorId) && b.status === 'in_progress' && now < closesAt;
        const rows = await tx.select().from(lessonRecordings).where(eq(lessonRecordings.bookingId, b.id));
        const running = rows.filter((r) => r.status === 'recording');

        if (wanted && running.length === 0 && rows.filter((r) => r.status !== 'failed').length < R.maxPerLesson) {
          const id = crypto.randomUUID();
          const fileKey = `${id}.mp4`;
          const egressId = await this.livekit.startRecording(b.roomName, `${this.config.RECORDINGS_EGRESS_DIR}/${fileKey}`, R.layout);
          await tx.insert(lessonRecordings).values({
            id,
            bookingId: b.id,
            egressId,
            status: 'recording',
            fileKey,
            startedAt: now,
            deleteAfter: new Date(now.getTime() + R.keepDays * 1440 * MIN),
            createdAt: now,
            updatedAt: now,
          });
        } else if (!wanted) {
          for (const r of running) {
            await this.livekit.stopRecording(r.egressId);
            await tx.update(lessonRecordings).set({ status: 'processing', updatedAt: now }).where(eq(lessonRecordings.id, r.id));
          }
        }
      });
    } catch (err) {
      this.log.error(`recording sync failed: ${(err as Error).message}`);
    }
  }

  /** Same as `sync`, by room name (from LiveKit's "someone entered" event). */
  async syncRoom(roomName: string): Promise<void> {
    if (!this.enabled || !roomName.startsWith('lesson_')) return;
    const [b] = await this.db.select({ id: bookings.id }).from(bookings).where(eq(bookings.roomName, roomName));
    if (b) await this.sync(b.id);
  }

  /** From LiveKit's webhook: egress_started / egress_updated / egress_ended. Returns true if it acted. */
  async onEgressEvent(info: EgressInfo | undefined): Promise<boolean> {
    if (!info?.egressId) return false;
    const [r] = await this.db.select().from(lessonRecordings).where(eq(lessonRecordings.egressId, info.egressId));
    if (!r) return false;
    const now = this.clock.now();
    const file = info.fileResults?.[0];
    switch (info.status) {
      case EgressStatus.EGRESS_STARTING:
      case EgressStatus.EGRESS_ACTIVE:
        return true;
      case EgressStatus.EGRESS_ENDING:
        await this.db.update(lessonRecordings).set({ status: 'processing', updatedAt: now }).where(eq(lessonRecordings.id, r.id));
        return true;
      case EgressStatus.EGRESS_COMPLETE:
      case EgressStatus.EGRESS_LIMIT_REACHED: {
        await this.removeManifest(info.egressId);
        const sizeBytes = file ? Number(file.size) : null;
        const ok = Boolean(sizeBytes && sizeBytes > 0);
        await this.db
          .update(lessonRecordings)
          .set({
            status: ok ? 'ready' : 'failed',
            durationSec: file ? Math.round(Number(file.duration) / 1e9) : null,
            sizeBytes,
            endedAt: file && file.endedAt > 0n ? new Date(Number(file.endedAt / 1_000_000n)) : now,
            error: ok ? null : 'empty',
            updatedAt: now,
          })
          .where(eq(lessonRecordings.id, r.id));
        return true;
      }
      default:
        await this.db
          .update(lessonRecordings)
          .set({ status: 'failed', endedAt: now, error: (info.error || 'failed').slice(0, 300), updatedAt: now })
          .where(eq(lessonRecordings.id, r.id));
        await this.removeFile(r.fileKey);
        await this.removeManifest(info.egressId);
        return true;
    }
  }

  async list(bookingId: string): Promise<{ items: RecordingView[] }> {
    const rows = await this.db.select().from(lessonRecordings).where(eq(lessonRecordings.bookingId, bookingId));
    rows.sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime());
    return { items: rows.map(view) };
  }

  /** The ready file of one recording of this lesson (the caller has checked the person is in the lesson). */
  async file(bookingId: string, recordingId: string): Promise<{ path: string; size: number }> {
    const r = await this.one(bookingId, recordingId);
    if (r.status !== 'ready' || !this.config.RECORDINGS_DIR) throw new ApiError(404, 'not_found', 'Recording not found');
    const p = this.localPath(r.fileKey);
    const s = await stat(p).catch(() => null);
    if (!s?.isFile()) throw new ApiError(404, 'not_found', 'Recording not found');
    return { path: p, size: s.size };
  }

  /** Byte range reader for the HTTP layer (seeking in the video). */
  stream(p: string, range?: { start: number; end: number }) {
    return createReadStream(p, range);
  }

  /** Either person can delete a recording of their lesson at any time (stops it first if it is running). */
  async remove(bookingId: string, recordingId: string): Promise<void> {
    const r = await this.one(bookingId, recordingId);
    if (r.status === 'recording') await this.livekit.stopRecording(r.egressId);
    await this.db.delete(lessonRecordings).where(eq(lessonRecordings.id, r.id));
    await this.removeFile(r.fileKey);
  }

  /** jobs:purge — recordings past their delete date. */
  async purgeExpired(): Promise<number> {
    const rows = await this.db.select().from(lessonRecordings).where(lt(lessonRecordings.deleteAfter, this.clock.now()));
    for (const r of rows) {
      if (r.status === 'recording') await this.livekit.stopRecording(r.egressId);
      await this.db.delete(lessonRecordings).where(eq(lessonRecordings.id, r.id));
      await this.removeFile(r.fileKey);
    }
    return rows.length;
  }

  /** Account deletion: every recording of every lesson this person was in (their face and voice are in it). */
  async removeForUser(userId: string): Promise<number> {
    const mine = await this.db
      .select({ id: bookings.id })
      .from(bookings)
      .where(or(eq(bookings.studentId, userId), eq(bookings.tutorId, userId)));
    if (!mine.length) return 0;
    const rows = await this.db
      .select()
      .from(lessonRecordings)
      .where(inArray(lessonRecordings.bookingId, mine.map((b) => b.id)));
    for (const r of rows) {
      if (r.status === 'recording') await this.livekit.stopRecording(r.egressId);
      await this.db.delete(lessonRecordings).where(eq(lessonRecordings.id, r.id));
      await this.removeFile(r.fileKey);
    }
    return rows.length;
  }

  /** For the data export: what exists, not the video itself (that is watched or downloaded in the lesson). */
  async listForUser(userId: string): Promise<Array<RecordingView & { bookingId: string }>> {
    const rows = await this.db
      .select({ r: lessonRecordings })
      .from(lessonRecordings)
      .innerJoin(bookings, eq(bookings.id, lessonRecordings.bookingId))
      .where(or(eq(bookings.studentId, userId), eq(bookings.tutorId, userId)));
    return rows.map(({ r }) => ({ ...view(r), bookingId: r.bookingId }));
  }

  // ------------------------------------------------------------ helpers

  private async one(bookingId: string, recordingId: string): Promise<RecordingRow> {
    if (!z.uuid().safeParse(recordingId).success) throw new ApiError(404, 'not_found', 'Recording not found');
    const [r] = await this.db
      .select()
      .from(lessonRecordings)
      .where(and(eq(lessonRecordings.id, recordingId), eq(lessonRecordings.bookingId, bookingId)));
    if (!r) throw new ApiError(404, 'not_found', 'Recording not found');
    return r;
  }

  private localPath(fileKey: string): string {
    // fileKey is always "<uuid>.mp4" (made here), but never let a name leave the folder.
    const dir = path.resolve(this.config.RECORDINGS_DIR!);
    const p = path.resolve(dir, path.basename(fileKey));
    return p;
  }

  /** Egress writes "<egressId>.json" next to the file (room and people ids). We keep that in the database: drop it. */
  private async removeManifest(egressId: string): Promise<void> {
    if (!this.config.RECORDINGS_DIR || !/^EG_[A-Za-z0-9]+$/.test(egressId)) return;
    await rm(this.localPath(`${egressId}.json`), { force: true }).catch(() => undefined);
  }

  private async removeFile(fileKey: string): Promise<void> {
    if (!this.config.RECORDINGS_DIR) return;
    await rm(this.localPath(fileKey), { force: true }).catch(() => undefined);
  }
}
