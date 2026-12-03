import { Controller, Get, Inject } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DB, KV } from '../../common/tokens.js';
import type { Db } from '../../infra/db/db.js';
import type { Kv } from '../../infra/kv/kv.js';

/** For the load balancer and monitoring. Not part of the public API contract. */
@Controller('health')
export class HealthController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(KV) private readonly kv: Kv,
  ) {}

  @Get()
  async check() {
    await this.db.execute(sql`select 1`);
    await this.kv.get('health');
    return { status: 'ok' };
  }
}
