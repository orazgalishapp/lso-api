import { Inject, Injectable } from '@nestjs/common';
import type { Kv } from '../infra/kv/kv.js';
import { ApiError } from './errors.js';
import { KV } from './tokens.js';

export interface Limit {
  key: string;
  max: number;
  windowSec: number;
}

/** Fixed-window counters in Kv. */
@Injectable()
export class RateLimitService {
  constructor(@Inject(KV) private readonly kv: Kv) {}

  /** Counts one hit on every limit; throws 429 rate_limited if any is exceeded. */
  async hit(limits: Limit[]): Promise<void> {
    for (const l of limits) {
      const n = await this.kv.incr(`rl:${l.key}`, l.windowSec);
      if (n > l.max) throw ApiError.tooMany('rate_limited', await this.kv.ttl(`rl:${l.key}`));
    }
  }

  /** Throws without counting if the limit is already reached. */
  async check(l: Limit, code: 'rate_limited' | 'too_many_attempts' = 'rate_limited'): Promise<void> {
    const v = Number((await this.kv.get(`rl:${l.key}`)) ?? 0);
    if (v >= l.max) throw ApiError.tooMany(code, await this.kv.ttl(`rl:${l.key}`));
  }

  async count(l: Limit): Promise<number> {
    return this.kv.incr(`rl:${l.key}`, l.windowSec);
  }

  async reset(key: string): Promise<void> {
    await this.kv.del(`rl:${key}`);
  }
}
