import { Redis } from 'ioredis';
import type { Kv } from './kv.js';

const INCR_WITH_TTL = `
local n = redis.call('INCR', KEYS[1])
if redis.call('TTL', KEYS[1]) < 0 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return n`;

export class RedisKv implements Kv {
  private readonly redis: Redis;

  constructor(url: string) {
    this.redis = new Redis(url, { maxRetriesPerRequest: 2, keyPrefix: 'lso:' });
  }

  get(key: string) {
    return this.redis.get(key);
  }

  async set(key: string, value: string, ttlSec: number) {
    await this.redis.set(key, value, 'EX', ttlSec);
  }

  async setIfAbsent(key: string, value: string, ttlSec: number) {
    return (await this.redis.set(key, value, 'EX', ttlSec, 'NX')) === 'OK';
  }

  async del(key: string) {
    await this.redis.del(key);
  }

  // Atomic "increment, and set the expiry only if there is none". A Lua script instead of
  // `EXPIRE … NX`, because NX needs Redis 7 and KeyDB (offered by PS Cloud) speaks Redis 6.
  async incr(key: string, ttlSec: number) {
    return Number(await this.redis.eval(INCR_WITH_TTL, 1, key, ttlSec));
  }

  async ttl(key: string) {
    const t = await this.redis.ttl(key);
    return t < 0 ? -1 : t;
  }

  async close() {
    await this.redis.quit();
  }
}
