import { Controller, Get, Inject, Res } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Response } from 'express';
import { CONFIG, DB, KV } from '../../common/tokens.js';
import type { AppConfig } from '../../config/config.js';
import type { Db } from '../../infra/db/db.js';
import type { Kv } from '../../infra/kv/kv.js';

type Check = 'ok' | 'fail' | 'off';

/** At most this long per check, so a stuck service cannot hang the health check itself. */
const within = <T>(p: Promise<T>, ms = 2_000) =>
  Promise.race([p, new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))]);

/**
 * For Docker, the uptime monitor and deploy/monitor.sh. Not part of the public API contract.
 * 200 when the database and KeyDB answer; 503 otherwise. LiveKit is reported but does not fail the check
 * (sign-in and lessons lists work without video).
 */
@Controller('health')
export class HealthController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(KV) private readonly kv: Kv,
    @Inject(CONFIG) private readonly config: AppConfig,
  ) {}

  @Get()
  async check(@Res({ passthrough: true }) res: Response) {
    const run = async (fn: () => Promise<unknown>): Promise<Check> => {
      try {
        await within(fn());
        return 'ok';
      } catch {
        return 'fail';
      }
    };
    const [db, kv, livekit] = await Promise.all([
      run(() => this.db.execute(sql`select 1`)),
      run(() => this.kv.get('health')),
      this.config.LIVEKIT_URL
        ? run(async () => {
            const r = await fetch(this.config.LIVEKIT_URL!, { signal: AbortSignal.timeout(2_000) });
            if (!r.ok) throw new Error(String(r.status));
          })
        : Promise.resolve<Check>('off'),
    ]);
    const ok = db === 'ok' && kv === 'ok';
    res.status(ok ? 200 : 503);
    res.setHeader('Cache-Control', 'no-store');
    return { status: ok ? 'ok' : 'fail', checks: { db, kv, livekit } };
  }
}
