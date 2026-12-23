import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * Асель's Russian in lessons: Elena Gromova from the ElevenLabs voice library (owner's choice, 2026-12-23), needs a
 * paid plan. English words inside the line stay with Асель's own Azure voice.
 */
export const RUSSIAN_VOICE = '0ArNnoIAWKlT4WweaVMY';

/** Same sound format as Azure's answer (24 kHz mono), so the pieces can be put one after another in one MP3. */
export const JOINABLE_MP3 = 'mp3_24000_48';

/**
 * Sound frames only. ElevenLabs puts an ID3 tag and an «Info» frame with the length of its own piece in front; in the
 * joined file the browser would take that length for the whole line and stop early.
 */
export function mp3Frames(b: Buffer): Buffer {
  let at = 0;
  if (b.length > 10 && b.toString('latin1', 0, 3) === 'ID3')
    at = 10 + ((b[6]! & 127) << 21) + ((b[7]! & 127) << 14) + ((b[8]! & 127) << 7) + (b[9]! & 127);
  const head = b.toString('latin1', at, at + 64);
  if (b[at] === 0xff && (head.includes('Info') || head.includes('Xing'))) {
    // MPEG-2 layer III, 24 kHz: 72 × bitrate / sample rate, plus one byte when padded.
    const kbps = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160][b[at + 2]! >> 4] ?? 0;
    at += (72 * kbps * 1000) / 24_000 + ((b[at + 2]! >> 1) & 1);
  }
  return b.subarray(at);
}

/**
 * Recordings of ready-made lesson lines on the server's disk: every line is paid for once, not once per student or per
 * restart. AI chat lines are never stored here. Without a folder (tests, development) nothing is kept.
 */
export class VoiceStore {
  private count: number | null = null;
  constructor(
    private readonly dir: string | undefined,
    private readonly max = 10_000,
  ) {}

  private file(key: string) {
    return join(this.dir!, `${createHash('sha256').update(key).digest('hex')}.mp3`);
  }

  async get(key: string): Promise<Buffer | null> {
    if (!this.dir) return null;
    return readFile(this.file(key)).catch(() => null);
  }

  /** A full or read-only disk must not stop the lesson: errors are ignored. */
  async put(key: string, audio: Buffer): Promise<void> {
    if (!this.dir || !audio.length) return;
    try {
      await mkdir(this.dir, { recursive: true });
      this.count ??= (await readdir(this.dir)).length;
      if (this.count >= this.max) return;
      const file = this.file(key);
      const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}`;
      await writeFile(tmp, audio);
      await rename(tmp, file);
      this.count++;
    } catch {
      /* not kept */
    }
  }
}
