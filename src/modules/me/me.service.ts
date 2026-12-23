import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type { Clock } from '../../common/clock.js';
import { ApiError } from '../../common/errors.js';
import { maskEmail, maskPhone } from '../../common/text.js';
import { CLOCK, DB } from '../../common/tokens.js';
import type { Db } from '../../infra/db/db.js';
import { studentProfiles, tariffLimits, tutorProfiles, userRoles, users } from '../../infra/db/schema.js';
import { LegalService, toApiDocument } from '../legal/legal.service.js';
import { EntitlementsService } from '../learning/entitlements.service.js';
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

@Injectable()
export class MeService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(LegalService) private readonly legal: LegalService,
    @Inject(EntitlementsService) private readonly plans: EntitlementsService,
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
      entitlements: await this.entitlements(user.id),
      deletion: user.deletionScheduledAt ? { scheduledAt: user.deletionScheduledAt.toISOString() } : null,
      documentsToAccept: documentsToAccept.map(toApiDocument),
      impersonated,
    };
  }

  /** The student's plan as the site shows it: a set of lessons, the trial, or the free limits (EntitlementsService decides). */
  private async entitlements(userId: string) {
    const p = await this.plans.studentPlan(userId);
    const on = p.state === 'paid' || p.state === 'trial';
    const limits = await this.db.select().from(tariffLimits).where(eq(tariffLimits.tariffCode, on ? 'ai' : 'free'));
    const lapsed = p.state === 'free' && p.paidUntil !== null;
    return {
      tariffCode: on ? 'ai' : 'free',
      source: p.state === 'paid' ? ('personal' as const) : p.state === 'trial' ? ('trial' as const) : ('free' as const),
      status: p.state === 'paid' ? ('active' as const) : p.state === 'trial' ? ('trialing' as const) : lapsed ? ('expired' as const) : ('none' as const),
      periodEnd: p.state === 'trial' ? p.trialEndsAt.toISOString() : (p.paidUntil?.toISOString() ?? null),
      cancelAtPeriodEnd: false,
      limits: p.state === 'paid' && p.lessonsLeft === 0 && this.clock.now() >= p.trialEndsAt ? { ...toApiLimits(limits), aiChatSessionsPerDay: 0 } : toApiLimits(limits),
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
