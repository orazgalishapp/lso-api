import { Logger } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../src/config/config.js';
import { LogEmailSender, LogSmsSender } from '../src/infra/messaging/senders.js';
import { recordingStorageFor, S3RecordingStorage } from '../src/infra/storage/recording-storage.js';
import { PasswordPolicy } from '../src/modules/auth/password.policy.js';

const base = {
  NODE_ENV: 'development',
  DATABASE_URL: 'postgres://x',
  REDIS_URL: 'redis://x',
  OTP_PEPPER: 'p'.repeat(40),
};
const prod = {
  ...base,
  NODE_ENV: 'production',
  SMS_PROVIDER: 'log',
  EMAIL_PROVIDER: 'smtp',
  SMTP_HOST: 'smtp.example.kz',
  SMTP_USER: 'noreply@uilearn.kz',
  SMTP_PASS: 'x',
  CONSENT_EMAIL_PEPPER: 'c'.repeat(40),
  LIVEKIT_URL: 'http://livekit:7880',
  LIVEKIT_PUBLIC_URL: 'wss://rtc.uilearn.kz',
  LIVEKIT_API_KEY: 'k',
  LIVEKIT_API_SECRET: 's'.repeat(40),
};

describe('production refuses development settings', () => {
  it('codes on screen, missing consent secret, local recordings, half S3 settings', () => {
    const msg = (env: Record<string, string>) => {
      try {
        loadConfig(env);
        return '';
      } catch (e) {
        return (e as Error).message;
      }
    };
    expect(msg({ ...prod, DEV_SHOW_CODES: 'true' })).toContain('DEV_SHOW_CODES');
    expect(msg({ ...prod, CONSENT_EMAIL_PEPPER: '' })).toContain('CONSENT_EMAIL_PEPPER');
    expect(msg({ ...prod, RECORDINGS_DIR: '/tmp/rec' })).toContain('RECORDINGS_DIR');
    expect(msg({ ...base, RECORDINGS_STORAGE: 's3', S3_ENDPOINT: 'https://s3.ps.kz' })).toContain('RECORDINGS_STORAGE=s3');
    expect(msg({ ...prod, LIVEKIT_PUBLIC_URL: 'ws://rtc.uilearn.kz' })).toContain('wss://');
  });
});

describe('common passwords', () => {
  it('the shipped list (data/common-passwords.txt) refuses well-known passwords', () => {
    const p = new PasswordPolicy('data/common-passwords.txt');
    for (const weak of ['superman1', 'qwerty1234', 'ILOVEYOU2']) expect(() => p.assertStrong(weak)).toThrow();
    expect(() => p.assertStrong('Tau-Samal-2026')).not.toThrow();
  });
});

describe('no personal data in logs', () => {
  it('development senders mask the address and hide codes and texts', async () => {
    const lines: string[] = [];
    const spy = vi.spyOn(Logger.prototype, 'log').mockImplementation((m: unknown) => void lines.push(String(m)));
    try {
      await new LogEmailSender(false).send({ to: 'aigerim.nurlanovna@mail.kz', subject: 'UiLearn: код', text: 'Ваш код: 481516', code: '481516' });
      await new LogSmsSender(false).send({ to: '+77011234567', text: 'UiLearn: ваш код 481516', code: '481516' });
    } finally {
      spy.mockRestore();
    }
    const all = lines.join('\n');
    expect(all).not.toContain('481516');
    expect(all).not.toContain('aigerim.nurlanovna@mail.kz');
    expect(all).not.toContain('+77011234567');
  });
});

describe('recording storage', () => {
  it('S3: Egress uploads into the bucket; people watch through a short signed link', async () => {
    const s = recordingStorageFor(
      loadConfig({ ...base, RECORDINGS_STORAGE: 's3', S3_ENDPOINT: 'https://s3.ps.kz', S3_RECORDINGS_BUCKET: 'uilearn-rec', S3_ACCESS_KEY_ID: 'AK', S3_SECRET_ACCESS_KEY: 'SK' }),
    );
    expect(s).toBeInstanceOf(S3RecordingStorage);
    const out = s!.egressOutput('../../etc/x.mp4');
    expect(out.filepath).toBe('recordings/x.mp4'); // names never leave the folder
    expect(out.output.case).toBe('s3');
    const url = new URL(await s!.signedUrl!('abc.mp4', 600));
    expect(url.host + url.pathname).toBe('s3.ps.kz/uilearn-rec/recordings/abc.mp4');
    expect(url.searchParams.get('X-Amz-Expires')).toBe('600');
    expect(url.searchParams.get('X-Amz-Signature')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('off without a folder or S3', () => {
    expect(recordingStorageFor(loadConfig(base))).toBeNull();
  });
});
