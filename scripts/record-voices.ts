/**
 * Records every ready-made Russian lesson line once (data/lesson-lines-ru.json, made by lso-web/scripts/lesson-lines.ts),
 * so students hear the recordings and the ElevenLabs plan is needed only while recording.
 * On the server: `docker compose exec -d api node dist/scripts/record-voices.js`, progress: add `--check`.
 * Safe to run again: recorded pieces are skipped. Stops by itself when ElevenLabs refuses (plan or credits used up).
 */
import { readFileSync } from 'node:fs';
import { eq } from 'drizzle-orm';
import { loadConfig } from '../src/config/config.js';
import { createDb } from '../src/infra/db/db.js';
import { userRoles } from '../src/infra/db/schema.js';
import { AiGatewayService } from '../src/modules/ai/ai-gateway.service.js';
import { systemClock } from '../src/common/clock.js';
import { RateLimitService } from '../src/common/rate-limit.service.js';
import { MemoryKv } from '../src/infra/kv/memory-kv.js';
import { ClubService } from '../src/modules/content/club.service.js';

const config = loadConfig();
if (!config.VOICE_STORE_DIR) throw new Error('VOICE_STORE_DIR is not set: there is nowhere to keep the recordings');
const lines = JSON.parse(readFileSync('data/lesson-lines-ru.json', 'utf8')) as string[];
const { db, close } = createDb(config.DATABASE_URL);
const club = new ClubService(undefined as unknown as AiGatewayService, new RateLimitService(new MemoryKv(systemClock)), config, db, null as never);
const check = process.argv.includes('--check');
// The usage log needs a person: the first admin.
const [admin] = await db.select({ id: userRoles.userId }).from(userRoles).where(eq(userRoles.role, 'admin')).limit(1);
if (!admin) throw new Error('No admin account to write the usage to');

let done = 0;
let failedInRow = 0;
for (const line of lines) {
  const state = await club.recordLine(admin.id, line, check);
  if (state !== 'failed') {
    if (state !== 'missing') done++;
    failedInRow = 0;
    // Azure's free plan takes 20 requests a minute; leave room for the students.
    if (state === 'recorded') await new Promise((r) => setTimeout(r, 4_000));
  } else if (++failedInRow >= 5) {
    console.log('Stopped: five lines in a row could not be recorded (plan, credits or network).');
    break;
  } else await new Promise((r) => setTimeout(r, 20_000));
  if (!check && done % 50 === 0) console.log(`${done} of ${lines.length}`);
}
console.log(`${done} of ${lines.length} lines are recorded`);
await close();
process.exit(done === lines.length ? 0 : 1);
