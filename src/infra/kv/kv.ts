/**
 * Short-lived key-value storage (Redis in production). Used for codes,
 * rate-limit counters, reset tokens and idempotency records.
 */
export interface Kv {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSec: number): Promise<void>;
  /** Set only if absent. Returns true when the key was set. */
  setIfAbsent(key: string, value: string, ttlSec: number): Promise<boolean>;
  del(key: string): Promise<void>;
  /** Increment a counter; the TTL is set when the counter is created. */
  incr(key: string, ttlSec: number): Promise<number>;
  /** Seconds left, or -1 when the key does not exist. */
  ttl(key: string): Promise<number>;
  close(): Promise<void>;
}
