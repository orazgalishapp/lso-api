import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, gte, sql } from 'drizzle-orm';
import { z } from 'zod';
import { ApiError } from '../../common/errors.js';
import { RateLimitService } from '../../common/rate-limit.service.js';
import { CONFIG, DB } from '../../common/tokens.js';
import type { Db } from '../../infra/db/db.js';
import { aiUsage } from '../../infra/db/schema.js';
import type { AppConfig } from '../../config/config.js';
import { AiGatewayService } from '../ai/ai-gateway.service.js';
import { scrubPii } from '../ai/pii.js';
import { AZURE_FREE_CHARS, AZURE_USD_PER_MILLION, azureRequest, azureVoice, ssml } from './azure-voice.js';
import { partners } from './kit/club/partners.js';
import { CLUB_SYSTEM, prompt, type ClubReply, type Emotion } from './kit/club/prompt.js';
import { getClubTopic } from './kit/club/topics.js';

/** Partner lines read aloud per person per hour (a turn is usually 1–2 lines; repeats come from memory). */
const TTS_PER_HOUR = 200;
/** Lines kept in memory (~30 KB each): lesson lines are the same for every student. */
const VOICE_CACHE = 1000;

const EMOTIONS = ['happy', 'proud', 'thinking', 'surprised', 'laughing', 'encouraging'] as const satisfies readonly Emotion[];

export const clubReplySchema = z.strictObject({
  topic: z.string().trim().min(1).max(60),
  partner: z.string().trim().min(1).max(40),
  mode: z.enum(['discuss', 'debate']).default('discuss'),
  side: z.union([z.literal(0), z.literal(1)]).default(0),
  strict: z.enum(['soft', 'balanced', 'strict']).default('balanced'),
  /** The talk so far (the student's words as recognised from speech, contacts already hidden by the site). */
  history: z
    .array(z.strictObject({ who: z.enum(['student', 'partner']), text: z.string().max(1000) }))
    .max(60)
    .default([]),
  /** What the student just said. */
  text: z.string().trim().min(1).max(600),
});

export const clubTtsSchema = z.strictObject({
  partner: z.string().trim().min(1).max(40),
  text: z.string().min(1).max(2000),
  slow: z.boolean().default(false),
  /** ru / kk: Асель explains in the student's language (English words inside stay English). */
  lang: z.enum(['en', 'ru', 'kk']).default('en'),
});

/** The AI's answer: the shape is fixed by CLUB_SCHEMA, lengths are checked here. */
const clubAnswer = z.object({
  reply: z.object({ en: z.string().trim().min(1).max(400), ru: z.string().max(500), kk: z.string().max(500) }),
  fixed: z.string().max(600),
  fixes: z.array(z.object({ wrong: z.string().max(120), right: z.string().max(120), ru: z.string().max(300), kk: z.string().max(300) })).max(10),
  emotion: z.enum(EMOTIONS),
  argument: z.boolean(),
});

const str = { type: 'string' } as const;
const CLUB_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['reply', 'fixed', 'fixes', 'emotion', 'argument'],
  properties: {
    reply: { type: 'object', additionalProperties: false, required: ['en', 'ru', 'kk'], properties: { en: str, ru: str, kk: str } },
    fixed: str,
    fixes: {
      type: 'array',
      items: { type: 'object', additionalProperties: false, required: ['wrong', 'right', 'ru', 'kk'], properties: { wrong: str, right: str, ru: str, kk: str } },
    },
    emotion: { type: 'string', enum: [...EMOTIONS] },
    argument: { type: 'boolean' },
  },
};

/** Why the site answers with its built-in rules this turn (the talk never stops). */
export type ClubNote = 'demo' | 'consent_required' | 'limit_reached' | 'ai_failed';
export type ClubReplyResponse =
  | ({ source: 'ai'; remaining: { used: number; max: number | null } } & ClubReply)
  | { source: 'demo'; note: ClubNote; remaining?: { used: number; max: number | null } };

export type TtsResult = { audio: Buffer } | { fallback: 'no_key' | 'no_voice' | 'month_limit' | `${'az' | 'el'}_${number}` | `${'az' | 'el'}_failed` };

/**
 * The speaking club (vault `02 Ученик/Разговорный клуб`): the AI partner's turn through the AI gateway (consent,
 * contacts removed, pseudonym, daily limit, usage log without text — decision №5), and the partner's voice.
 * Every failure becomes `source: demo` with a note: the site then answers with its built-in rules, so the talk goes on.
 */
@Injectable()
export class ClubService {
  private readonly log = new Logger('Club');
  /** Same line, same voice, same speed → from memory: greetings and «Повторить» cost nothing. */
  private readonly voiceCache = new Map<string, Buffer>();

  constructor(
    @Inject(AiGatewayService) private readonly gateway: AiGatewayService,
    @Inject(RateLimitService) private readonly limits: RateLimitService,
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(DB) private readonly db: Db,
  ) {}

  async reply(userId: string, input: z.infer<typeof clubReplySchema>): Promise<ClubReplyResponse> {
    const topic = getClubTopic(input.topic);
    const partner = partners.find((p) => p.id === input.partner);
    if (!topic || !partner) throw ApiError.validation([{ field: topic ? 'partner' : 'topic', code: 'not_found' }]);

    const ready = await this.gateway.readiness(userId);
    if (ready === 'fake') return { source: 'demo', note: 'demo' };
    if (ready === 'consent_required') return { source: 'demo', note: 'consent_required' };

    const strict = input.strict;
    const history = input.history.slice(-12).map((t) => ({ who: t.who, text: t.text.slice(0, 600) }));
    let data: z.infer<typeof clubAnswer>;
    try {
      ({ data } = await this.gateway.json({
        userId,
        feature: 'club',
        system: CLUB_SYSTEM,
        prompt: prompt({ topic, partner, mode: input.mode === 'debate' && topic.sides ? 'debate' : 'discuss', side: input.side, strict, history, text: input.text }),
        schema: CLUB_SCHEMA,
        validate: clubAnswer,
        effort: 'low',
      }));
    } catch (err) {
      if (err instanceof ApiError && err.code === 'limit_reached') {
        return { source: 'demo', note: 'limit_reached', remaining: await this.gateway.remainingToday(userId, 'club') };
      }
      if (err instanceof ApiError && err.code === 'consent_required') return { source: 'demo', note: 'consent_required' };
      if (err instanceof ApiError && err.code === 'ai_failed') return { source: 'demo', note: 'ai_failed' };
      throw err;
    }

    const fixes = data.fixes
      .map((f) => ({ wrong: f.wrong.trim(), right: f.right.trim(), why: { ru: f.ru.trim(), kk: f.kk.trim() } }))
      .filter((f) => f.wrong && f.right && f.wrong.toLowerCase() !== f.right.toLowerCase())
      .slice(0, strict === 'soft' ? 1 : 5);
    return {
      source: 'ai',
      lines: [{ en: data.reply.en.trim(), ru: data.reply.ru.trim(), kk: data.reply.kk.trim() }],
      fixed: fixes.length ? data.fixed.trim() || input.text : input.text,
      fixes,
      emotion: data.emotion,
      argument: data.argument,
      remaining: await this.gateway.remainingToday(userId, 'club'),
    };
  }

  /**
   * A line read aloud: a club partner's, or Асель's in a lesson (`lang` = the language of the explanation). Azure when
   * its key is set, else ElevenLabs (English only). The voice is looked up here by partner id, so nobody can ask for
   * another one. Contacts are removed again; the student's voice is never sent.
   */
  async voice(userId: string, input: z.infer<typeof clubTtsSchema>): Promise<TtsResult> {
    const partner = partners.find((p) => p.id === input.partner);
    if (!partner) throw ApiError.validation([{ field: 'partner', code: 'not_found' }]);
    const text = scrubPii(input.text.replace(/…/g, '').replace(/\s+/g, ' ').trim()).slice(0, 1500);
    if (!text) throw ApiError.validation([{ field: 'text', code: 'validation_failed' }]);

    const { AZURE_SPEECH_KEY: azureKey, AZURE_SPEECH_REGION: region, ELEVENLABS_API_KEY: elevenKey } = this.config;
    const azure = azureKey && region ? azureVoice(partner.id) : undefined;
    let provider: 'azure' | 'elevenlabs';
    let voiceName: string;
    let request: () => Promise<Response>;
    if (azureKey && region && azure) {
      provider = 'azure';
      voiceName = azure.name;
      request = () => azureRequest(region, azureKey, ssml(azure, text, input.slow, input.lang));
    } else {
      if (!elevenKey) return { fallback: 'no_key' };
      if (!partner.voiceId || input.lang !== 'en') return { fallback: 'no_voice' };
      provider = 'elevenlabs';
      voiceName = partner.voiceId;
      request = () => this.elevenLabs(elevenKey, voiceName, text, input.slow);
    }
    const tag = provider === 'azure' ? 'az' : 'el';

    const cacheKey = `${partner.id}|${voiceName}|${input.lang}|${input.slow ? 1 : 0}|${text}`;
    const hit = this.voiceCache.get(cacheKey);
    if (hit) return { audio: hit };
    await this.limits.hit([{ key: `club_tts:${userId}`, max: TTS_PER_HOUR, windowSec: 3600 }]);

    let costTiyn = 0;
    if (provider === 'azure') {
      const total = (await this.azureCharsThisMonth()) + text.length;
      if (total > this.config.AZURE_SPEECH_MONTHLY_CHARS) return { fallback: 'month_limit' };
      if (total > AZURE_FREE_CHARS) costTiyn = Math.ceil((text.length / 1_000_000) * AZURE_USD_PER_MILLION * this.config.AI_USD_KZT * 100);
    }

    const started = Date.now();
    // Voice use for «Аналитика → Расходы»: characters go in input_tokens. The ElevenLabs plan is a fixed expense.
    const logUse = (ok: boolean, error: string | null) =>
      this.db
        .insert(aiUsage)
        .values({
          userId,
          feature: 'voice',
          provider,
          model: provider === 'azure' ? voiceName : this.config.ELEVENLABS_MODEL,
          inputTokens: text.length,
          outputTokens: 0,
          costTiyn: ok ? costTiyn : 0,
          latencyMs: Date.now() - started,
          ok,
          error,
        })
        .catch(() => undefined);
    try {
      const res = await request();
      if (!res.ok) {
        // 401/402/403: key or plan; 404: the author removed the ElevenLabs voice; 429: too many at once or the free tier ran out.
        this.log.warn(`voice ${partner.id}: ${provider} ${res.status}`);
        await logUse(false, `http_${res.status}`);
        return { fallback: `${tag}_${res.status}` };
      }
      const audio = Buffer.from(await res.arrayBuffer());
      if (this.voiceCache.size >= VOICE_CACHE) this.voiceCache.delete(this.voiceCache.keys().next().value!);
      this.voiceCache.set(cacheKey, audio);
      await logUse(true, null);
      return { audio };
    } catch {
      this.log.warn(`voice ${partner.id}: ${provider} unreachable`);
      await logUse(false, 'unreachable');
      return { fallback: `${tag}_failed` };
    }
  }

  private elevenLabs(key: string, voiceId: string, text: string, slow: boolean): Promise<Response> {
    return fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voiceId}?output_format=mp3_44100_64`, {
      method: 'POST',
      headers: { 'xi-api-key': key, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
      body: JSON.stringify({ text, model_id: this.config.ELEVENLABS_MODEL, voice_settings: { speed: slow ? 0.8 : 1 } }),
      signal: AbortSignal.timeout(20_000),
    });
  }

  private async azureCharsThisMonth(): Promise<number> {
    const now = new Date();
    const [row] = await this.db
      .select({ chars: sql<string>`coalesce(sum(${aiUsage.inputTokens}), 0)` })
      .from(aiUsage)
      .where(
        and(
          eq(aiUsage.feature, 'voice'),
          eq(aiUsage.provider, 'azure'),
          eq(aiUsage.ok, true),
          gte(aiUsage.createdAt, new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))),
        ),
      );
    return Number(row?.chars ?? 0);
  }
}
