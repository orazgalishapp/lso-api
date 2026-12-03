import { Redis } from 'ioredis';
import type { Kv } from './kv.js';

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

  async incr(key: string, ttlSec: number) {
    const [[, count]] = (await this.redis.multi().incr(key).expire(key, ttlSec, 'NX').exec()) as [[null, number]];
    return count;
  }

  async ttl(key: string) {
    const t = await this.redis.ttl(key);
    return t < 0 ? -1 : t;
  }

  async close() {
    await this.redis.quit();
  }
}
