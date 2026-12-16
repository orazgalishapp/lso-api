import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { type AppConfig, RULES } from '../../config/config.js';
import type { CaptchaVerifier } from '../../common/captcha.js';
import type { Clock } from '../../common/clock.js';
import { ApiError } from '../../common/errors.js';
import { RateLimitService } from '../../common/rate-limit.service.js';
import { hmac, localDate, maskEmail, maskPhone, randomCode, safeEqualHex } from '../../common/text.js';
import { CAPTCHA_VERIFIER, CLOCK, CONFIG, DB, EMAIL_SENDER, KV, SMS_SENDER } from '../../common/tokens.js';
import type { Db } from '../../infra/db/db.js';
import { otpRequests } from '../../infra/db/schema.js';
import type { Kv } from '../../infra/kv/kv.js';
import { type EmailSender, type Lang, type SmsSender, texts } from '../../infra/messaging/senders.js';

export type Channel = 'sms' | 'email';
/** reauth = fresh code before a dangerous action by a signed-in user; bound to that session. */
export type Purpose = 'signup' | 'login' | 'password_reset' | 'reauth';

/** Profile collected by the signup form, kept until the code is confirmed. */
export interface SignupDraft {
  displayName: string;
  birthDate: string;
  explainLang: Lang;
  uiLang: Lang;
  documentIds: string[];
  intent: { planCode?: string; next?: 'test'; role?: 'student' | 'tutor'; utm?: Record<string, string> };
  passwordHash?: string;
}

interface ChallengeRecord {
  id: string;
  channel: Channel;
  purpose: Purpose;
  destination: string;
  destHash: string;
  lang: Lang;
  /** null = decoy challenge: looks real, never verifies (no enumeration). */
  codeHash: string | null;
  attempts: number;
  expiresAt: number;
  resendAt: number;
  draft?: SignupDraft;
  /** Only for reauth: the session that asked for the code. */
  sessionId?: string;
}

export interface ChallengeView {
  challengeId: string;
  channel: Channel;
  purpose: Purpose;
  destinationMasked: string;
  codeLength: number;
  expiresInSec: number;
  resendAfterSec: number;
  /** Only when DEV_SHOW_CODES is on, and the address is in DEV_CODE_EMAILS when that list is set. */
  devCode?: string;
}

export interface VerifiedChallenge {
  purpose: Purpose;
  channel: Channel;
  destination: string;
  draft?: SignupDraft;
  sessionId?: string;
}

interface StartInput {
  channel: Channel;
  purpose: Purpose;
  destination: string;
  lang: Lang;
  ip: string;
  userId?: string | null;
  draft?: SignupDraft;
  sessionId?: string;
  captchaToken?: string;
  /** Decoy: same answer as a real challenge, but nothing is sent. */
  decoy?: boolean;
  /** Send a different email instead of the code (e.g. "you already have an account"). */
  substituteEmail?: { subject: string; text: string };
}

const KEEP_AFTER_EXPIRY_SEC = 60 * 60;

@Injectable()
export class ChallengeService {
  constructor(
    @Inject(KV) private readonly kv: Kv,
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(SMS_SENDER) private readonly sms: SmsSender,
    @Inject(EMAIL_SENDER) private readonly email: EmailSender,
    @Inject(CAPTCHA_VERIFIER) private readonly captcha: CaptchaVerifier,
    @Inject(RateLimitService) private readonly limits: RateLimitService,
  ) {}

  destinationHash(destination: string) {
    return hmac(this.config.OTP_PEPPER, `dest:${destination}`);
  }

  /** Throws 429 too_many_attempts while a destination is blocked after wrong codes. */
  async assertNotBlocked(destHash: string) {
    const ttl = await this.kv.ttl(`block:${destHash}`);
    if (ttl > 0) throw ApiError.tooMany('too_many_attempts', ttl);
  }

  async start(input: StartInput): Promise<ChallengeView> {
    const destHash = this.destinationHash(input.destination);
    await this.assertNotBlocked(destHash);
    await this.applySendLimits(input.channel, destHash, input.ip, input.captchaToken);

    const now = this.clock.now().getTime();
    const ttl = input.channel === 'sms' ? RULES.otp.smsTtlSec : RULES.otp.emailTtlSec;
    const id = randomUUID();
    const code = input.decoy ? null : randomCode(RULES.otp.codeLength);
    const record: ChallengeRecord = {
      id,
      channel: input.channel,
      purpose: input.purpose,
      destination: input.destination,
      destHash,
      lang: input.lang,
      codeHash: code ? this.codeHash(id, code) : null,
      attempts: 0,
      expiresAt: now + ttl * 1000,
      resendAt: now + RULES.otp.resendAfterSec * 1000,
      ...(input.draft ? { draft: input.draft } : {}),
      ...(input.sessionId ? { sessionId: input.sessionId } : {}),
    };
    await this.save(record);
    await this.deliver(record, code, input.ip, input.userId ?? null, input.substituteEmail);
    return this.withDevCode(record, code);
  }

  async resend(challengeId: string, ip: string, captchaToken?: string): Promise<ChallengeView> {
    const record = await this.load(challengeId);
    await this.assertNotBlocked(record.destHash);
    const now = this.clock.now().getTime();
    if (now < record.resendAt) throw ApiError.tooMany('rate_limited', Math.ceil((record.resendAt - now) / 1000));
    await this.applySendLimits(record.channel, record.destHash, ip, captchaToken);
    const ttl = record.channel === 'sms' ? RULES.otp.smsTtlSec : RULES.otp.emailTtlSec;
    const code = record.codeHash === null ? null : randomCode(RULES.otp.codeLength);
    record.codeHash = code ? this.codeHash(record.id, code) : null;
    record.attempts = 0;
    record.expiresAt = now + ttl * 1000;
    record.resendAt = now + RULES.otp.resendAfterSec * 1000;
    await this.save(record);
    await this.deliver(record, code, ip, null);
    return this.withDevCode(record, code);
  }

  /** `purposes`: which kinds this endpoint accepts; others look like an unknown challenge (and stay unused). */
  async verify(challengeId: string, code: string, purposes: readonly Purpose[]): Promise<VerifiedChallenge> {
    const record = await this.load(challengeId);
    if (!purposes.includes(record.purpose)) throw new ApiError(404, 'challenge_not_found', 'Challenge not found');
    await this.assertNotBlocked(record.destHash);
    const now = this.clock.now().getTime();
    if (now > record.expiresAt) throw new ApiError(400, 'code_expired', 'Code expired');

    const ok = record.codeHash !== null && safeEqualHex(record.codeHash, this.codeHash(record.id, code));
    if (!ok) {
      record.attempts += 1;
      const left = RULES.otp.maxWrongAttempts - record.attempts;
      if (left <= 0) {
        await this.kv.del(this.key(record.id));
        await this.kv.set(`block:${record.destHash}`, '1', RULES.otp.blockSec);
        throw ApiError.tooMany('too_many_attempts', RULES.otp.blockSec);
      }
      await this.save(record);
      throw new ApiError(400, 'code_invalid', 'Code is invalid', { attemptsLeft: left });
    }

    await this.kv.del(this.key(record.id));
    await this.db.update(otpRequests).set({ status: 'verified' }).where(eq(otpRequests.challengeId, record.id));
    return {
      purpose: record.purpose,
      channel: record.channel,
      destination: record.destination,
      ...(record.draft ? { draft: record.draft } : {}),
      ...(record.sessionId ? { sessionId: record.sessionId } : {}),
    };
  }

  // ---------------------------------------------------------------- internals

  private async applySendLimits(channel: Channel, destHash: string, ip: string, captchaToken?: string) {
    const o = RULES.otp;
    // Platform-wide SMS budget: above it, every new SMS needs the captcha.
    const budgetKey = `sms-budget:${localDate(this.clock.now(), RULES.timezone)}`;
    if (channel === 'sms') {
      const used = Number((await this.kv.get(`rl:${budgetKey}`)) ?? 0);
      if (used >= this.config.SMS_DAILY_BUDGET && !(await this.captcha.verify(captchaToken, ip))) {
        throw new ApiError(403, 'challenge_required', 'Captcha required');
      }
    }
    await this.limits.hit([
      { key: `otp:dest:h:${destHash}`, max: o.perDestinationPerHour, windowSec: 3600 },
      { key: `otp:dest:d:${destHash}`, max: o.perDestinationPerDay, windowSec: 86400 },
      {
        key: `otp:ip:${channel}:${ip}`,
        max: channel === 'sms' ? o.smsPerIpPerHour : o.emailPerIpPerHour,
        windowSec: 3600,
      },
    ]);
    if (channel === 'sms') await this.limits.count({ key: budgetKey, max: Infinity, windowSec: 86400 });
  }

  private async deliver(
    record: ChallengeRecord,
    code: string | null,
    ip: string,
    userId: string | null,
    substitute?: { subject: string; text: string },
  ) {
    let result: { providerMessageId: string | null; costTiyn: number | null } = { providerMessageId: null, costTiyn: null };
    let status = 'suppressed';
    if (record.channel === 'sms' && code) {
      result = await this.sms.send({ to: record.destination, text: texts.smsCode(record.lang, code), code });
      status = 'sent';
    } else if (record.channel === 'email' && (code || substitute)) {
      const minutes = Math.round(RULES.otp.emailTtlSec / 60);
      const msg = substitute
        ? { to: record.destination, subject: substitute.subject, text: substitute.text }
        : {
            to: record.destination,
            subject: record.purpose === 'password_reset' ? texts.emailResetSubject(record.lang) : texts.emailCodeSubject(record.lang),
            text:
              record.purpose === 'reauth'
                ? texts.emailReauth(record.lang, code!, minutes)
                : record.purpose === 'password_reset'
                  ? texts.emailReset(record.lang, code!, minutes)
                  : texts.emailCode(record.lang, code!, minutes),
            code: code!,
          };
      result = await this.email.send(msg);
      status = 'sent';
    }
    await this.db.insert(otpRequests).values({
      challengeId: record.id,
      channel: record.channel,
      purpose: record.purpose,
      destinationHash: record.destHash,
      userId,
      status,
      ip,
      providerMessageId: result.providerMessageId,
      costTiyn: result.costTiyn,
    });
  }

  private codeHash(challengeId: string, code: string) {
    return hmac(this.config.OTP_PEPPER, `code:${challengeId}:${code}`);
  }

  private key(id: string) {
    return `challenge:${id}`;
  }

  private async save(record: ChallengeRecord) {
    const ttlSec = Math.ceil((record.expiresAt - this.clock.now().getTime()) / 1000) + KEEP_AFTER_EXPIRY_SEC;
    await this.kv.set(this.key(record.id), JSON.stringify(record), ttlSec);
  }

  private async load(id: string): Promise<ChallengeRecord> {
    const raw = /^[0-9a-f-]{36}$/i.test(id) ? await this.kv.get(this.key(id)) : null;
    if (!raw) throw new ApiError(404, 'challenge_not_found', 'Challenge not found');
    return JSON.parse(raw) as ChallengeRecord;
  }

  private withDevCode(record: ChallengeRecord, code: string | null): ChallengeView {
    const view = this.view(record);
    if (!this.config.DEV_SHOW_CODES || !code) return view;
    const list = this.config.DEV_CODE_EMAILS;
    if (list.length > 0) {
      if (record.channel !== 'email') return view;
      const to = record.destination.toLowerCase();
      if (!list.some((e) => (e.startsWith('@') ? to.endsWith(e) : to === e))) return view;
    }
    return { ...view, devCode: code };
  }

  private view(r: ChallengeRecord): ChallengeView {
    const now = this.clock.now().getTime();
    return {
      challengeId: r.id,
      channel: r.channel,
      purpose: r.purpose,
      destinationMasked: r.channel === 'sms' ? maskPhone(r.destination) : maskEmail(r.destination),
      codeLength: RULES.otp.codeLength,
      expiresInSec: Math.max(0, Math.ceil((r.expiresAt - now) / 1000)),
      resendAfterSec: Math.max(0, Math.ceil((r.resendAt - now) / 1000)),
    };
  }
}
