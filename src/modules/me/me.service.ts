import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type { Clock } from '../../common/clock.js';
import { ApiError } from '../../common/errors.js';
import { maskEmail, maskPhone } from '../../common/text.js';
import { CLOCK, DB } from '../../common/tokens.js';
import type { Db } from '../../infra/db/db.js';
import { studentProfiles, tariffLimits, tutorProfiles, userRoles, users } from '../../infra/db/schema.js';
import { LegalService, toApiDocument } from '../legal/legal.service.js';
import { toApiLimits } from './entitlements.js';

export type Role = 'student' | 'tutor' | 'methodist' | 'admin' | 'company_hr';

export interface NextStep {
  kind:
    | 'onboarding'
    | 'test'
    | 'checkout'
    | 'tutor_apply'
    | 'app'
    | 'tutor_home'
    | 'admin_home'
    | 'restore_account'
    | 'accept_terms';
  planCode?: string;
}

export interface SignInContext {
  isNew: boolean;
  intent?: { planCode?: string; next?: 'test'; role?: 'student' | 'tutor' };
}

const DAY = 24 * 60 * 60 * 1000;

@Injectable()
export class MeService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(LegalService) private readonly legal: LegalService,
  ) {}

  async roles(userId: string): Promise<Role[]> {
    const rows = await this.db.select({ role: userRoles.role }).from(userRoles).where(eq(userRoles.userId, userId));
    return rows.map((r) => r.role as Role);
  }

  async build(userId: string, impersonated = false) {
    const [user] = await this.db.select().from(users).where(eq(users.id, userId));
    if (!user || user.status === 'deleted') throw new ApiError(401, 'unauthenticated', 'Not signed in');
    const [roles, [profile], [tutor], documentsToAccept] = await Promise.all([
      this.roles(userId),
      this.db.select().from(studentProfiles).where(eq(studentProfiles.userId, userId)),
      this.db.select().from(tutorProfiles).where(eq(tutorProfiles.userId, userId)),
      this.legal.toAccept(userId),
    ]);

    return {
      id: user.id,
      status: user.status === 'deleting' ? ('deleting' as const) : ('active' as const),
      displayName: user.displayName,
      phoneMasked: user.phoneE164 ? maskPhone(user.phoneE164) : null,
      emailMasked: user.email ? maskEmail(user.email) : null,
      roles,
      uiLang: user.uiLang as 'kk' | 'ru',
      explainLang: (profile?.explainLang ?? user.uiLang) as 'kk' | 'ru',
      timezone: user.timezone,
      onboardingCompleted: Boolean(profile?.onboardingCompletedAt),
      level: (profile?.level ?? null) as 'A1' | 'A2' | 'B1' | null,
      tutor: tutor ? { status: tutor.status as 'applicant' | 'approved' | 'suspended' | 'disabled' } : null,
      company: null, // companies module comes later
      entitlements: await this.entitlements(user.createdAt),
      deletion: user.deletionScheduledAt ? { scheduledAt: user.deletionScheduledAt.toISOString() } : null,
      documentsToAccept: documentsToAccept.map(toApiDocument),
      impersonated,
    };
  }

  /**
   * Until billing exists: the free tier, with a trial of the `ai` tariff for
   * `trial_days` after sign-up (as the website promises). Open decision №2.
   */
  private async entitlements(createdAt: Date) {
    const free = await this.db.select().from(tariffLimits).where(eq(tariffLimits.tariffCode, 'free'));
    const trialDays = free.find((l) => l.feature === 'trial_days')?.value ?? 0;
    const trialEnd = new Date(createdAt.getTime() + trialDays * DAY);
    const inTrial = trialDays > 0 && this.clock.now() < trialEnd;
    const limits = inTrial ? await this.db.select().from(tariffLimits).where(eq(tariffLimits.tariffCode, 'ai')) : free;
    return {
      tariffCode: inTrial ? 'ai' : 'free',
      source: inTrial ? ('trial' as const) : ('free' as const),
      status: inTrial ? ('trialing' as const) : ('none' as const),
      periodEnd: inTrial ? trialEnd.toISOString() : null,
      cancelAtPeriodEnd: false,
      limits: toApiLimits(limits),
      lessonCredits: { available: 0, nearestExpiry: null },
    };
  }

  nextStep(me: Awaited<ReturnType<MeService['build']>>, ctx: SignInContext): NextStep {
    if (me.status === 'deleting') return { kind: 'restore_account' };
    if (me.documentsToAccept.length) return { kind: 'accept_terms' };
    if (me.roles.includes('admin') || me.roles.includes('methodist')) return { kind: 'admin_home' };
    if (me.roles.includes('tutor') && !me.roles.includes('student')) {
      return { kind: me.tutor?.status === 'approved' ? 'tutor_home' : 'tutor_apply' };
    }
    if (ctx.isNew) {
      if (ctx.intent?.next === 'test') return { kind: 'test' };
      if (ctx.intent?.planCode) return { kind: 'checkout', planCode: ctx.intent.planCode };
      return { kind: 'onboarding' };
    }
    return { kind: me.onboardingCompleted ? 'app' : 'onboarding' };
  }
}
