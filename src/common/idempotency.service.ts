import { Inject, Injectable } from '@nestjs/common';
import { RULES } from '../config/config.js';
import type { Kv } from '../infra/kv/kv.js';
import { ApiError } from './errors.js';
import { sha256 } from './text.js';
import { KV } from './tokens.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Idempotency-Key support: a retry with the same key and the same body gets
 * the stored result; the same key with another body → 409.
 */
@Injectable()
export class IdempotencyService {
  constructor(@Inject(KV) private readonly kv: Kv) {}

  async run<T>(scope: string, key: string | undefined, body: unknown, fn: () => Promise<T>): Promise<T> {
    if (key === undefined) return fn();
    if (!UUID.test(key)) throw ApiError.validation([{ field: 'Idempotency-Key', code: 'validation_failed' }]);
    const k = `idem:${scope}:${key}`;
    const bodyHash = sha256(JSON.stringify(body ?? null));
    const pending = JSON.stringify({ state: 'pending', bodyHash });
    if (!(await this.kv.setIfAbsent(k, pending, RULES.idempotencyTtlSec))) {
      const stored = JSON.parse((await this.kv.get(k)) ?? '{}') as { state?: string; bodyHash?: string; result?: T };
      if (stored.bodyHash !== bodyHash) throw new ApiError(409, 'idempotency_key_reused', 'Idempotency-Key reused with a different body');
      if (stored.state === 'done') return stored.result as T;
      throw ApiError.tooMany('rate_limited', 1); // first request still running
    }
    try {
      const result = await fn();
      await this.kv.set(k, JSON.stringify({ state: 'done', bodyHash, result }), RULES.idempotencyTtlSec);
      return result;
    } catch (e) {
      await this.kv.del(k);
      throw e;
    }
  }
}
