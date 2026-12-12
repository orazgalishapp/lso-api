import { rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { EncodedFileOutput, EncodedFileType, S3Upload } from 'livekit-server-sdk';
import type { AppConfig } from '../../config/config.js';

/**
 * Where lesson recordings live. One interface, two places:
 * - `local`: a folder (development; LiveKit Egress writes files into it);
 * - `s3`: S3-compatible object storage in Kazakhstan (PS Object Storage). Egress uploads straight into the bucket;
 *   people watch through a short-lived signed link, so the API never streams video itself.
 */
export interface RecordingStorage {
  readonly kind: 'local' | 's3';
  /** What to tell LiveKit Egress: where to put the MP4 for this key. */
  egressOutput(fileKey: string): EncodedFileOutput;
  /** Size in bytes, or null if the file is not there. */
  size(fileKey: string): Promise<number | null>;
  remove(fileKey: string): Promise<void>;
  /** Local only: absolute path for streaming. */
  localPath?(fileKey: string): string;
  /** S3 only: a signed link valid for `ttlSec`. */
  signedUrl?(fileKey: string, ttlSec: number): Promise<string>;
}

/** fileKey is always "<uuid>.mp4" or "EG_….json" (made by us); never let a name leave the folder or prefix. */
const safe = (fileKey: string) => path.basename(fileKey);

export class LocalRecordingStorage implements RecordingStorage {
  readonly kind = 'local' as const;
  constructor(
    private readonly dir: string,
    private readonly egressDir: string,
  ) {}
  egressOutput(fileKey: string) {
    return new EncodedFileOutput({ fileType: EncodedFileType.MP4, filepath: `${this.egressDir}/${safe(fileKey)}` });
  }
  localPath(fileKey: string) {
    return path.resolve(path.resolve(this.dir), safe(fileKey));
  }
  async size(fileKey: string) {
    const s = await stat(this.localPath(fileKey)).catch(() => null);
    return s?.isFile() ? s.size : null;
  }
  async remove(fileKey: string) {
    await rm(this.localPath(fileKey), { force: true }).catch(() => undefined);
  }
}

export interface S3Settings {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** Folder inside the bucket. */
  prefix: string;
}

export class S3RecordingStorage implements RecordingStorage {
  readonly kind = 's3' as const;
  private readonly client: S3Client;
  constructor(private readonly s: S3Settings) {
    this.client = new S3Client({
      endpoint: s.endpoint,
      region: s.region,
      forcePathStyle: true,
      credentials: { accessKeyId: s.accessKeyId, secretAccessKey: s.secretAccessKey },
    });
  }
  private key(fileKey: string) {
    return `${this.s.prefix.replace(/\/$/, '')}/${safe(fileKey)}`;
  }
  egressOutput(fileKey: string) {
    return new EncodedFileOutput({
      fileType: EncodedFileType.MP4,
      filepath: this.key(fileKey),
      output: {
        case: 's3',
        value: new S3Upload({
          accessKey: this.s.accessKeyId,
          secret: this.s.secretAccessKey,
          region: this.s.region,
          endpoint: this.s.endpoint,
          bucket: this.s.bucket,
          forcePathStyle: true,
        }),
      },
    });
  }
  async size(fileKey: string) {
    try {
      const r = await this.client.send(new HeadObjectCommand({ Bucket: this.s.bucket, Key: this.key(fileKey) }));
      return r.ContentLength ?? null;
    } catch {
      return null;
    }
  }
  async remove(fileKey: string) {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.s.bucket, Key: this.key(fileKey) })).catch(() => undefined);
  }
  signedUrl(fileKey: string, ttlSec: number) {
    return getSignedUrl(
      this.client,
      new GetObjectCommand({
        Bucket: this.s.bucket,
        Key: this.key(fileKey),
        ResponseContentType: 'video/mp4',
        ResponseContentDisposition: 'inline; filename="uilearn-lesson.mp4"',
        ResponseCacheControl: 'private, no-store',
      }),
      { expiresIn: ttlSec },
    );
  }
}

/** The storage the config asks for, or null (recording off). */
export function recordingStorageFor(c: AppConfig): RecordingStorage | null {
  if (c.RECORDINGS_STORAGE === 's3') {
    return new S3RecordingStorage({
      endpoint: c.S3_ENDPOINT!,
      region: c.S3_REGION,
      bucket: c.S3_RECORDINGS_BUCKET!,
      accessKeyId: c.S3_ACCESS_KEY_ID!,
      secretAccessKey: c.S3_SECRET_ACCESS_KEY!,
      prefix: 'recordings',
    });
  }
  return c.RECORDINGS_DIR ? new LocalRecordingStorage(c.RECORDINGS_DIR, c.RECORDINGS_EGRESS_DIR) : null;
}
