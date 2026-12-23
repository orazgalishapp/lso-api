import { createHmac } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, count, eq, gt } from 'drizzle-orm';
import type { z } from 'zod';
import type { Clock } from '../../common/clock.js';
import { ApiError } from '../../common/errors.js';
import { RateLimitService } from '../../common/rate-limit.service.js';
import { CLOCK, CONFIG, DB } from '../../common/tokens.js';
import { type AppConfig, RULES } from '../../config/config.js';
import type { Db } from '../../infra/db/db.js';
import { aiUsage } from '../../infra/db/schema.js';
import { EntitlementsService } from '../learning/entitlements.service.js';
import { LegalService } from '../legal/legal.service.js';

/** Decision 1B (2026-12-12): data goes to the AI abroad only after this consent (scrubbed, pseudonym). */
export const AI_CONSENT = 'ai_external_processing';
import { type AiImage, type AiProvider, AiProviderError, type AiSystemBlock, aiProviderFor } from './ai-provider.js';
import { scrubPii } from './pii.js';

export type AiFeature = 'lesson_plan' | 'chat' | 'game' | 'story' | 'club';

/** Which tariff limit caps each feature per day (EntitlementsService picks the person's tariff). */
const DAILY: Record<AiFeature, string> = {
  lesson_plan: 'ai_lesson_plans_per_day',
  chat: 'ai_chat_sessions_per_day',
  game: 'games_per_day',
  story: 'stories_per_day',
  club: 'club_turns_per_day',
};

export interface AiCall<T> {
  userId: string;
  feature: AiFeature;
  system: string | AiSystemBlock[];
  prompt: string;
  schema: Record<string, unknown>;
  /** The answer must pass this too (lengths, counts) before anyone sees it. */
  validate: z.ZodType<T>;
  hints?: Record<string, unknown>;
  /** How hard the model thinks (default medium). The speaking club uses low: a turn must come back in seconds. */
  effort?: 'low' | 'medium';
  /**
   * A second pass or a retry inside the same request (the game checker, a rewrite): logged as `<feature>_extra`
   * and not counted against the daily limit, so one game is one game for the student.
   */
  extra?: boolean;
  /** Already paid for from the student's set: the daily limit does not apply (still logged as the feature). */
  covered?: boolean;
  /** The fake provider's answer for this call, when one feature has several kinds of extra calls. */
  task?: string;
  /** Pictures for the model (only with the person's consent, like any text). */
  images?: AiImage[];
}

/** What a feature may do for this person right now: the local fake AI, real AI, or real AI waiting for consent. */
export type AiReadiness = 'fake' | 'consent_required' | 'ready';

/**
 * The only door to AI models. Every call: daily limit → personal data removed → pseudonym instead of the person →
 * provider → answer checked against the schema → usage logged (model, tokens, cost in tiyn, time; never the text).
 */
@Injectable()
export class AiGatewayService {
  private readonly log = new Logger('AI');
  /** Swappable in tests. */
  provider: AiProvider;

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(RateLimitService) private readonly limits: RateLimitService,
    @Inject(EntitlementsService) private readonly entitlements: EntitlementsService,
    @Inject(LegalService) private readonly legal: LegalService,
  ) {
    this.provider = aiProviderFor(config);
  }

  pseudonym(userId: string): string {
    const pepper = this.config.AI_PSEUDONYM_PEPPER ?? this.config.OTP_PEPPER;
    return 'u_' + createHmac('sha256', pepper).update(`ai:${userId}`).digest('hex').slice(0, 24);
  }

  /** How many calls are left today for this feature (null = unlimited). */
  async remainingToday(userId: string, feature: AiFeature): Promise<{ used: number; max: number | null }> {
    const { max } = await this.entitlements.limit(userId, DAILY[feature]);
    const since = new Date(this.clock.now().getTime() - 86_400_000);
    const [used] = await this.db
      .select({ n: count() })
      .from(aiUsage)
      .where(and(eq(aiUsage.userId, userId), eq(aiUsage.feature, feature), eq(aiUsage.ok, true), gt(aiUsage.createdAt, since)));
    return { used: Number(used?.n ?? 0), max };
  }

  /** Whether this feature is paused for the person (not in their plan) and they are not in the middle of something they started while it was open. */
  async paused(userId: string, feature: AiFeature, graceMs = 2 * 3_600_000): Promise<boolean> {
    if ((await this.entitlements.limit(userId, DAILY[feature])).max !== 0) return false;
    const [started] = await this.db
      .select({ n: count() })
      .from(aiUsage)
      .where(and(eq(aiUsage.userId, userId), eq(aiUsage.feature, feature), eq(aiUsage.ok, true), gt(aiUsage.createdAt, new Date(this.clock.now().getTime() - graceMs))));
    return Number(started?.n ?? 0) === 0;
  }

  async readiness(userId: string): Promise<AiReadiness> {
    if (this.provider.name === 'fake') return 'fake';
    return (await this.legal.granted(userId, AI_CONSENT)) ? 'ready' : 'consent_required';
  }

  async json<T>(call: AiCall<T>): Promise<{ data: T; model: string }> {
    await this.limits.hit([{ key: `ai:${call.feature}${call.extra ? '_extra' : ''}:${call.userId}`, max: (call.feature === 'club' ? RULES.ai.clubTurnsPerHour : RULES.ai.lessonPlansPerHour) * (call.extra ? 3 : 1), windowSec: 3600 }]);
    if (!call.extra && !call.covered) {
      const { used, max } = await this.remainingToday(call.userId, call.feature);
      if (max !== null && used >= max) throw new ApiError(422, 'limit_reached', 'Daily AI limit reached', { feature: call.feature, max });
    }
    // The local fake AI sends nothing anywhere; a real provider abroad needs the person's consent.
    if (this.provider.name !== 'fake' && !(await this.legal.granted(call.userId, AI_CONSENT))) {
      throw new ApiError(422, 'consent_required', 'Agree to AI processing first', { kinds: [AI_CONSENT] });
    }

    const started = Date.now();
    const req = {
      task: call.task ?? (call.extra ? `${call.feature}_extra` : call.feature),
      system: call.system,
      prompt: scrubPii(call.prompt),
      schema: call.schema,
      pseudonym: this.pseudonym(call.userId),
      hints: call.hints,
      effort: call.effort,
      images: call.images,
    };
    const record = async (ok: boolean, model: string, inTok: number, outTok: number, error: string | null) => {
      const p = RULES.ai.priceByModel[model] ?? RULES.ai.priceUsdPerMTok;
      const usd = this.provider.name === 'fake' ? 0 : (inTok * p.input + outTok * p.output) / 1e6;
      await this.db.insert(aiUsage).values({
        userId: call.userId,
        feature: call.extra ? `${call.feature}_extra` : call.feature,
        provider: this.provider.name,
        model,
        inputTokens: inTok,
        outputTokens: outTok,
        costTiyn: Math.ceil(usd * this.config.AI_USD_KZT * 100),
        latencyMs: Date.now() - started,
        ok,
        error,
        createdAt: this.clock.now(),
      });
    };
    let res;
    try {
      res = await this.provider.json(req);
    } catch (err) {
      const kind = err instanceof AiProviderError ? err.kind : 'unavailable';
      await record(false, this.config.AI_MODEL, 0, 0, kind);
      this.log.warn(`${call.feature} failed: ${kind}`);
      throw new ApiError(kind === 'rate_limited' ? 503 : 502, 'ai_failed', 'The AI could not answer, try again', { reason: kind });
    }
    const parsed = call.validate.safeParse(res.json);
    if (!parsed.success) {
      await record(false, res.model, res.inputTokens, res.outputTokens, 'schema');
      throw new ApiError(502, 'ai_failed', 'The AI answer was not usable, try again', { reason: 'schema' });
    }
    await record(true, res.model, res.inputTokens, res.outputTokens, null);
    return { data: parsed.data, model: res.model };
  }
}
