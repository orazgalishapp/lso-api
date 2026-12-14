import Anthropic from '@anthropic-ai/sdk';
import type { AppConfig } from '../../config/config.js';
import { RULES } from '../../config/config.js';

/** A request for JSON that follows `schema`. The gateway has already removed personal data. */
export interface AiJsonRequest {
  /** What it is for; the fake provider answers by this. */
  task: string;
  system: string;
  prompt: string;
  /** JSON Schema of the answer (structured outputs). */
  schema: Record<string, unknown>;
  /** Pseudonym of the person (HMAC), for the provider's abuse checks. Never a name, email or id. */
  pseudonym: string;
  /** Extra values the fake provider may use (never sent anywhere). */
  hints?: Record<string, unknown>;
  /** Thinking effort; default medium. */
  effort?: 'low' | 'medium';
}

export interface AiJsonResult {
  json: unknown;
  model: string;
  inputTokens: number;
  outputTokens: number;
}

export class AiProviderError extends Error {
  constructor(
    readonly kind: 'refused' | 'truncated' | 'invalid_json' | 'unavailable' | 'rate_limited' | 'auth',
    message: string = kind,
  ) {
    super(message);
  }
}

/** The only things that talk to a model. Chosen by AI_PROVIDER. */
export interface AiProvider {
  readonly name: 'fake' | 'anthropic';
  json(req: AiJsonRequest): Promise<AiJsonResult>;
}

/**
 * Deterministic answers for development and tests: nothing leaves the server, costs nothing.
 * Generators are registered per task (the lesson builder registers `lesson_plan`).
 */
export class FakeAiProvider implements AiProvider {
  readonly name = 'fake' as const;
  private readonly tasks = new Map<string, (req: AiJsonRequest) => unknown>();

  register(task: string, fn: (req: AiJsonRequest) => unknown) {
    this.tasks.set(task, fn);
  }

  async json(req: AiJsonRequest): Promise<AiJsonResult> {
    const fn = this.tasks.get(req.task);
    if (!fn) throw new AiProviderError('unavailable', `fake provider has no task ${req.task}`);
    const json = fn(req);
    return { json, model: 'fake', inputTokens: Math.ceil((req.system.length + req.prompt.length) / 4), outputTokens: Math.ceil(JSON.stringify(json).length / 4) };
  }
}

/**
 * Claude through the official SDK. Structured outputs (JSON schema), adaptive thinking at medium effort,
 * server-side fallback on a policy refusal. Only switched on after decision №4 (config refuses otherwise).
 */
export class AnthropicAiProvider implements AiProvider {
  readonly name = 'anthropic' as const;
  private readonly client: Anthropic;

  constructor(
    apiKey: string,
    private readonly model: string,
  ) {
    this.client = new Anthropic({ apiKey, timeout: RULES.ai.timeoutMs, maxRetries: 2 });
  }

  async json(req: AiJsonRequest): Promise<AiJsonResult> {
    let res;
    try {
      const stream = this.client.beta.messages.stream({
        model: this.model,
        max_tokens: RULES.ai.maxOutputTokens,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        thinking: { type: 'adaptive' },
        output_config: { effort: req.effort ?? 'medium', format: { type: 'json_schema', schema: req.schema } },
        metadata: { user_id: req.pseudonym },
        system: req.system,
        messages: [{ role: 'user', content: req.prompt }],
      });
      res = await stream.finalMessage();
    } catch (err) {
      if (err instanceof Anthropic.RateLimitError) throw new AiProviderError('rate_limited');
      if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) throw new AiProviderError('auth');
      if (err instanceof Anthropic.APIError) throw new AiProviderError('unavailable', `status ${err.status}`);
      throw new AiProviderError('unavailable', 'connection');
    }
    if (res.stop_reason === 'refusal') throw new AiProviderError('refused');
    if (res.stop_reason === 'max_tokens') throw new AiProviderError('truncated');
    const text = res.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new AiProviderError('invalid_json');
    }
    return { json, model: res.model, inputTokens: res.usage.input_tokens, outputTokens: res.usage.output_tokens };
  }
}

export function aiProviderFor(c: AppConfig): AiProvider {
  return c.AI_PROVIDER === 'anthropic' && c.AI_EXTERNAL_APPROVED ? new AnthropicAiProvider(c.ANTHROPIC_API_KEY!, c.AI_MODEL) : new FakeAiProvider();
}
