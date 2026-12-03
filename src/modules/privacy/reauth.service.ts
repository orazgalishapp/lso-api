import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { RULES } from '../../config/config.js';
import { ApiError } from '../../common/errors.js';
import { KV, DB } from '../../common/tokens.js';
import type { Db } from '../../infra/db/db.js';
import { users } from '../../infra/db/schema.js';
import type { Kv } from '../../infra/kv/kv.js';
import type { Lang } from '../../infra/messaging/senders.js';
import { ChallengeService } from '../auth/challenge.service.js';

/**
 * "Fresh code" before dangerous actions (delete account; later: change phone/email/password, payout details).
 * The code goes to the user's own phone or email and only unlocks the session that asked for it, for 10 minutes.
 */
@Injectable()
export class ReauthService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(KV) private readonly kv: Kv,
    @Inject(ChallengeService) private readonly challenges: ChallengeService,
  ) {}

  async start(userId: string, sessionId: string, channel: 'sms' | 'email' | undefined, ip: string, captchaToken?: string) {
    const [user] = await this.db.select().from(users).where(eq(users.id, userId));
    if (!user) throw new ApiError(401, 'unauthenticated', 'Not signed in');
    const use = channel ?? (user.phoneE164 ? 'sms' : 'email');
    const destination = use === 'sms' ? user.phoneE164 : user.email;
    if (!destination) {
      throw ApiError.validation([{ field: 'channel', code: 'validation_failed', params: { reason: 'no_contact' } }]);
    }
    return this.challenges.start({
      channel: use,
      purpose: 'reauth',
      destination,
      lang: user.uiLang as Lang,
      ip,
      userId,
      sessionId,
      ...(captchaToken ? { captchaToken } : {}),
    });
  }

  async verify(sessionId: string, challengeId: string, code: string) {
    const v = await this.challenges.verify(challengeId, code, ['reauth']);
    // A code asked for by another session (another device) does not unlock this one.
    if (v.sessionId !== sessionId) throw new ApiError(404, 'challenge_not_found', 'Challenge not found');
    await this.kv.set(this.key(sessionId), '1', RULES.reauthTtlSec);
    return { reauthenticated: true as const, expiresInSec: RULES.reauthTtlSec };
  }

  /** Throws 403 reauth_required unless this session confirmed a fresh code in the last 10 minutes. */
  async require(sessionId: string) {
    if (!(await this.kv.get(this.key(sessionId)))) throw new ApiError(403, 'reauth_required', 'Confirm with a fresh code');
  }

  /** One fresh code = one dangerous action. */
  async consume(sessionId: string) {
    await this.kv.del(this.key(sessionId));
  }

  private key(sessionId: string) {
    return `reauth:${sessionId}`;
  }
}
