import type { Clock } from '../../common/clock.js';
import type { Kv } from './kv.js';

/** In-memory Kv for tests and quick local runs. Not for production. */
export class MemoryKv implements Kv {
  private readonly data = new Map<string, { value: string; expiresAt: number }>();

  constructor(private readonly clock: Clock) {}

  private live(key: string) {
    const item = this.data.get(key);
    if (!item) return undefined;
    if (item.expiresAt <= this.clock.now().getTime()) {
      this.data.delete(key);
      return undefined;
    }
    return item;
  }

  async get(key: string) {
    return this.live(key)?.value ?? null;
  }

  async set(key: string, value: string, ttlSec: number) {
    this.data.set(key, { value, expiresAt: this.clock.now().getTime() + ttlSec * 1000 });
  }

  async setIfAbsent(key: string, value: string, ttlSec: number) {
    if (this.live(key)) return false;
    await this.set(key, value, ttlSec);
    return true;
  }

  async del(key: string) {
    this.data.delete(key);
  }

  async incr(key: string, ttlSec: number) {
    const item = this.live(key);
    if (!item) {
      await this.set(key, '1', ttlSec);
      return 1;
    }
    item.value = String(Number(item.value) + 1);
    return Number(item.value);
  }

  async ttl(key: string) {
    const item = this.live(key);
    return item ? Math.ceil((item.expiresAt - this.clock.now().getTime()) / 1000) : -1;
  }

  async close() {
    this.data.clear();
  }
}
