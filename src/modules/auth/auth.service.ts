import { Inject, Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import type { Response } from 'express';
import { RULES } from '../../config/config.js';
import type { Clock } from '../../common/clock.js';
import { ApiError } from '../../common/errors.js';
import { RateLimitService } from '../../common/rate-limit.service.js';
import { ageOn, canReceiveSms, hmac, isValidBirthDate, normalizeEmail, normalizeKzPhone, randomToken } from '../../common/text.js';
import { CLOCK, CONFIG, DB, EMAIL_SENDER, KV } from '../../common/tokens.js';
import type { AppConfig } from '../../config/config.js';
import { type Db, isUniqueViolation } from '../../infra/db/db.js';
import { studentProfiles, tariffs, tutorProfiles, userRoles, users } from '../../infra/db/schema.js';
import type { Kv } from '../../infra/kv/kv.js';
import { type EmailSender, type Lang, texts } from '../../infra/messaging/senders.js';
import { REQUIRED_SIGNUP_KINDS } from '../../seed/data.js';
import { LegalService } from '../legal/legal.service.js';
import { MeService, type SignInContext } from '../me/me.service.js';
import type { SignupProfileInput } from './auth.schemas.js';
import { ChallengeService, type SignupDraft } from './challenge.service.js';
import { PasswordPolicy } from './password.policy.js';
import { SessionService } from './session.service.js';

export interface RequestMeta {
  ip: string;
  userAgent: string | null;
  lang: Lang;
}

type UserRow = typeof users.$inferSelect;

@Injectable()
export class AuthService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(KV) private readonly kv: Kv,
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(EMAIL_SENDER) private readonly email: EmailSender,
    @Inject(ChallengeService) private readonly challenges: ChallengeService,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(LegalService) private readonly legal: LegalService,
    @Inject(MeService) private readonly me: MeService,
    @Inject(PasswordPolicy) private readonly passwords: PasswordPolicy,
    @Inject(RateLimitService) private readonly limits: RateLimitService,
  ) {}

  /** Breach detection hooks, set by SecurityService. Default no-ops; they must never throw into the auth path. */
  onStaffLogin: (e: { userId: string; roles: string[]; ip: string; userAgent: string | null }) => void = () => {};
  onLoginLockout: (e: { emailHmac: string; ip: string }) => void = () => {};

  // ---------------------------------------------------------------- phone

  async startPhoneSignup(rawPhone: string, profile: SignupProfileInput, meta: RequestMeta, captchaToken?: string) {
    // SMS costs money: email only for now (PHONE_AUTH=off), or phone only for tutors.
    if (this.config.PHONE_AUTH === 'off') this.phoneOff();
    if (this.config.PHONE_AUTH === 'tutors_only' && profile.intent?.role !== 'tutor') {
      throw ApiError.validation([{ field: 'phone', code: 'validation_failed', params: { reason: 'phone_signup_tutors_only' } }]);
    }
    const phone = this.smsPhone(rawPhone);
    const draft = await this.buildDraft(profile, phone, meta);
    return this.challenges.start({ channel: 'sms', purpose: 'signup', destination: phone, lang: draft.uiLang, ip: meta.ip, draft, ...(captchaToken ? { captchaToken } : {}) });
  }

  async startPhoneLogin(rawPhone: string, meta: RequestMeta, captchaToken?: string) {
    if (this.config.PHONE_AUTH === 'off') this.phoneOff();
    const phone = this.smsPhone(rawPhone);
    await this.limits.hit([{ key: `login:ip:${meta.ip}`, max: RULES.login.perIpPerHour, windowSec: 3600 }]);
    const user = await this.findBy('phone', phone);
    if (!user) throw new ApiError(404, 'phone_not_registered', 'No account with this phone');
    this.assertNotBlocked(user);
    return this.challenges.start({
      channel: 'sms',
      purpose: 'login',
      destination: phone,
      lang: user.uiLang as Lang,
      ip: meta.ip,
      userId: user.id,
      ...(captchaToken ? { captchaToken } : {}),
    });
  }

  // ---------------------------------------------------------------- email

  async startEmailSignup(rawEmail: string, password: string, profile: SignupProfileInput, meta: RequestMeta, captchaToken?: string) {
    const email = normalizeEmail(rawEmail);
    this.passwords.assertStrong(password);
    const draft = await this.buildDraft(profile, email, meta);
    // Hash in every case so the response time does not reveal whether the email exists.
    draft.passwordHash = await this.passwords.hash(password);
    const existing = await this.findBy('email', email);
    const common = { channel: 'email' as const, purpose: 'signup' as const, destination: email, lang: draft.uiLang, ip: meta.ip, ...(captchaToken ? { captchaToken } : {}) };
    if (existing) {
      // Same answer as a new account, but the email says "you already have an account".
      return this.challenges.start({
        ...common,
        decoy: true,
        userId: existing.id,
        substituteEmail: { subject: texts.emailExistsSubject(draft.uiLang), text: texts.emailExists(draft.uiLang) },
      });
    }
    return this.challenges.start({ ...common, draft });
  }

  async loginWithEmail(rawEmail: string, password: string, meta: RequestMeta, res: Response) {
    const email = normalizeEmail(rawEmail);
    const emailHmac = hmac(this.config.OTP_PEPPER, email);
    const failKey = `login:fail:${emailHmac}`;
    try {
      await this.limits.check({ key: failKey, max: RULES.login.failuresPerWindow, windowSec: RULES.login.windowSec }, 'too_many_attempts');
    } catch (e) {
      this.onLoginLockout({ emailHmac, ip: meta.ip });
      throw e;
    }
    await this.limits.hit([{ key: `login:ip:${meta.ip}`, max: RULES.login.perIpPerHour, windowSec: 3600 }]);

    const user = await this.findBy('email', email);
    // Unknown email: verify against a dummy hash so the response time is the same.
    const ok = await this.passwords.verify(user?.passwordHash ?? (await this.passwords.dummyHash()), password).catch(() => false);
    if (!user || !user.passwordHash || !ok) {
      await this.limits.count({ key: failKey, max: RULES.login.failuresPerWindow, windowSec: RULES.login.windowSec });
      throw new ApiError(400, 'invalid_credentials', 'Invalid email or password');
    }
    this.assertNotBlocked(user);
    await this.limits.reset(failKey);
    return this.signIn(user.id, { isNew: false }, meta, res, false);
  }

  // ---------------------------------------------------------------- codes

  async verify(challengeId: string, code: string, meta: RequestMeta, res: Response) {
    const v = await this.challenges.verify(challengeId, code, ['signup', 'login', 'password_reset']);

    if (v.purpose === 'password_reset') {
      const user = await this.findBy('email', v.destination);
      if (!user) throw new ApiError(404, 'challenge_not_found', 'Challenge not found');
      const resetToken = randomToken();
      await this.kv.set(`reset:${hmac(this.config.OTP_PEPPER, resetToken)}`, user.id, RULES.resetTokenTtlSec);
      return { result: 'reset_allowed' as const, resetToken, expiresInSec: RULES.resetTokenTtlSec };
    }

    const by = v.channel === 'sms' ? 'phone' : 'email';
    const existing = await this.findBy(by, v.destination);
    if (existing) {
      this.assertNotBlocked(existing);
      if (by === 'phone' && !existing.phoneVerifiedAt) {
        await this.db.update(users).set({ phoneVerifiedAt: this.clock.now() }).where(eq(users.id, existing.id));
      }
      return this.signIn(existing.id, { isNew: false }, meta, res, true);
    }
    if (v.purpose !== 'signup' || !v.draft) throw new ApiError(404, 'challenge_not_found', 'Challenge not found');

    const created = await this.createAccount(by, v.destination, v.draft, meta);
    if (!created) {
      // Lost a race with a parallel sign-up for the same contact: sign in to that account.
      const user = await this.findBy(by, v.destination);
      if (!user) throw new ApiError(500, 'internal_error', 'Account creation failed');
      return this.signIn(user.id, { isNew: false }, meta, res, true);
    }
    return this.signIn(created, { isNew: true, intent: v.draft.intent }, meta, res, false);
  }

  async resend(challengeId: string, meta: RequestMeta, captchaToken?: string) {
    return this.challenges.resend(challengeId, meta.ip, captchaToken);
  }

  // ---------------------------------------------------------------- password reset

  async startReset(contact: string, meta: RequestMeta, captchaToken?: string) {
    if (contact.includes('@')) {
      const email = normalizeEmail(contact);
      const user = await this.findBy('email', email);
      const real = Boolean(user?.passwordHash && user.status !== 'blocked' && user.status !== 'deleted');
      const challenge = await this.challenges.start({
        channel: 'email',
        purpose: 'password_reset',
        destination: email,
        lang: (user?.uiLang as Lang | undefined) ?? meta.lang,
        ip: meta.ip,
        userId: user?.id ?? null,
        decoy: !real,
        ...(captchaToken ? { captchaToken } : {}),
      });
      return { next: 'enter_code' as const, challenge };
    }
    if (normalizeKzPhone(contact)) return { next: 'login_by_code' as const };
    throw ApiError.validation([{ field: 'contact', code: 'validation_failed' }]);
  }

  async completeReset(resetToken: string, newPassword: string, meta: RequestMeta, res: Response) {
    const key = `reset:${hmac(this.config.OTP_PEPPER, resetToken)}`;
    const userId = await this.kv.get(key);
    if (!userId) throw new ApiError(400, 'reset_token_invalid', 'Reset token is invalid or expired');
    this.passwords.assertStrong(newPassword, 'newPassword');
    const [user] = await this.db.select().from(users).where(eq(users.id, userId));
    if (!user) throw new ApiError(400, 'reset_token_invalid', 'Reset token is invalid or expired');
    this.assertNotBlocked(user);
    const passwordHash = await this.passwords.hash(newPassword);
    await this.db.transaction(async (tx) => {
      await tx.update(users).set({ passwordHash }).where(eq(users.id, userId));
      await this.sessions.revokeAllForUser(userId, tx);
    });
    await this.kv.del(key);
    if (user.email) {
      const lang = user.uiLang as Lang;
      await this.email.send({ to: user.email, subject: texts.emailPasswordChangedSubject(lang), text: texts.emailPasswordChanged(lang) });
    }
    return this.signIn(userId, { isNew: false }, meta, res, false);
  }

  async logout(sessionId: string, res: Response) {
    await this.sessions.revoke(sessionId, res);
  }

  // ---------------------------------------------------------------- internals

  private smsPhone(raw: string): string {
    const phone = normalizeKzPhone(raw);
    if (!phone || !canReceiveSms(phone)) throw ApiError.validation([{ field: 'phone', code: 'phone_invalid' }], 'phone_invalid');
    return phone;
  }

  /** Validates the sign-up form: birth date, 16+ (teachers 18+), consents, chosen plan. Nothing is stored. */
  private async buildDraft(p: SignupProfileInput, destination: string, meta: RequestMeta): Promise<SignupDraft> {
    const now = this.clock.now();
    if (!isValidBirthDate(p.birthDate, now)) {
      throw ApiError.validation([{ field: 'profile.birthDate', code: 'validation_failed' }]);
    }
    const underageKey = `underage:${hmac(this.config.OTP_PEPPER, `dest:${destination}`)}`;
    if ((await this.kv.get(underageKey)) || ageOn(p.birthDate, now) < RULES.minAge) {
      await this.kv.set(underageKey, '1', RULES.underageBlockSec);
      throw new ApiError(422, 'under_16', `Sign-up is available from ${RULES.minAge}`, { minAge: RULES.minAge }, [{ field: 'profile.birthDate', code: 'under_16' }]);
    }
    if (p.intent?.role === 'tutor') {
      // Blocks only teacher sign-up with this contact: at 16–17 a student account is still fine.
      const tutorKey = `${underageKey}:tutor`;
      if ((await this.kv.get(tutorKey)) || ageOn(p.birthDate, now) < RULES.tutorMinAge) {
        await this.kv.set(tutorKey, '1', RULES.underageBlockSec);
        throw new ApiError(422, 'under_18', `Teachers must be ${RULES.tutorMinAge} or older`, { minAge: RULES.tutorMinAge }, [{ field: 'profile.birthDate', code: 'under_18' }]);
      }
    }
    const docs = await this.legal.resolveAccepted(
      p.acceptedDocuments.filter((d) => d.kind !== 'marketing'),
      REQUIRED_SIGNUP_KINDS,
      'profile.acceptedDocuments',
    );
    const documentIds = docs.map((d) => d.id);
    if (p.marketingOptIn) {
      const [marketing] = await this.legal.current(['marketing']);
      if (marketing) documentIds.push(marketing.id);
    }
    const intent = { ...(p.intent ?? {}) };
    if (intent.planCode) {
      const [plan] = await this.db
        .select({ code: tariffs.code })
        .from(tariffs)
        .where(and(eq(tariffs.code, intent.planCode), eq(tariffs.active, true), eq(tariffs.audience, 'individual'), eq(tariffs.public, true)));
      if (!plan) delete intent.planCode; // unknown plan in the URL: ignore, do not fail sign-up
    }
    return {
      displayName: p.displayName,
      birthDate: p.birthDate,
      explainLang: p.explainLang,
      uiLang: p.uiLang ?? meta.lang,
      documentIds,
      intent,
    };
  }

  /** Returns the new user id, or null if the contact was taken in the meantime. */
  private async createAccount(by: 'phone' | 'email', destination: string, d: SignupDraft, meta: RequestMeta): Promise<string | null> {
    const now = this.clock.now();
    const docs = (await this.legal.current()).filter((doc) => d.documentIds.includes(doc.id));
    try {
      return await this.db.transaction(async (tx) => {
        const [user] = await tx
          .insert(users)
          .values({
            ...(by === 'phone' ? { phoneE164: destination, phoneVerifiedAt: now } : { email: destination, emailVerifiedAt: now }),
            passwordHash: d.passwordHash ?? null,
            birthDate: d.birthDate,
            displayName: d.displayName,
            uiLang: d.uiLang,
            signupSource: { via: by, ...d.intent },
          })
          .returning({ id: users.id });
        const userId = user!.id;
        if (d.intent.role === 'tutor') {
          await tx.insert(userRoles).values({ userId, role: 'tutor' });
          await tx.insert(tutorProfiles).values({ userId });
        } else {
          await tx.insert(userRoles).values({ userId, role: 'student' });
          await tx.insert(studentProfiles).values({ userId, explainLang: d.explainLang });
        }
        await this.legal.record(tx, userId, docs, { source: 'signup', ip: meta.ip, userAgent: meta.userAgent });
        return userId;
      });
    } catch (e) {
      if (isUniqueViolation(e)) return null;
      throw e;
    }
  }

  private async signIn(userId: string, ctx: SignInContext, meta: RequestMeta, res: Response, accountExisted: boolean) {
    const roles = await this.me.roles(userId);
    const staff = roles.includes('admin') || roles.includes('methodist');
    await this.sessions.create(userId, { staff, ip: meta.ip, userAgent: meta.userAgent }, res);
    if (staff) this.onStaffLogin({ userId, roles, ip: meta.ip, userAgent: meta.userAgent });
    const user = await this.me.build(userId);
    return { result: 'signed_in' as const, user, next: this.me.nextStep(user, ctx), accountExisted };
  }

  private async findBy(by: 'phone' | 'email', value: string): Promise<UserRow | undefined> {
    const [user] = await this.db
      .select()
      .from(users)
      .where(by === 'phone' ? eq(users.phoneE164, value) : eq(users.email, value));
    return user && user.status !== 'deleted' ? user : undefined;
  }

  /** Before any SMS or account lookup, so nothing is sent and nothing is revealed. */
  private phoneOff(): never {
    throw ApiError.validation([{ field: 'phone', code: 'validation_failed', params: { reason: 'phone_auth_disabled' } }]);
  }

  private assertNotBlocked(user: UserRow) {
    if (user.status === 'blocked') throw new ApiError(403, 'account_blocked', 'Account is blocked');
  }
}
