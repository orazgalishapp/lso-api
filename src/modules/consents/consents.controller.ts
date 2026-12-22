import { Body, Controller, Get, HttpCode, Inject, Post, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { ApiError } from '../../common/errors.js';
import { type AppRequest, clientIp, userAgent } from '../../common/http.js';
import { DB } from '../../common/tokens.js';
import { parseBody } from '../../common/validation.js';
import type { Db } from '../../infra/db/db.js';
import { userConsents } from '../../infra/db/schema.js';
import { REQUIRED_SIGNUP_KINDS } from '../../seed/data.js';
import { TelegramService } from '../telegram/telegram.service.js';
import { SessionGuard } from '../auth/session.guard.js';
import { LegalService } from '../legal/legal.service.js';

/** Kinds a person answers for themselves here. B2B lead consent belongs to the lead form; lesson recording to each lesson. */
const SELF_KINDS = ['personal_data', 'offer', 'rules', 'marketing', 'ai_external_processing', 'tutor_contract', 'tutor_payment_display', 'telegram_link'] as const;

export const setConsentsSchema = z.strictObject({
  documents: z
    .array(z.strictObject({ kind: z.enum(SELF_KINDS), version: z.string().min(1).max(40), granted: z.boolean() }))
    .min(1)
    .max(SELF_KINDS.length),
});

/**
 * "My consents": the current version of each document and my answer. Used to accept new versions after the lawyer
 * changes a text (`next.kind = accept_terms`), to switch the newsletter on/off, and by tutors for showing their Kaspi number.
 * Every answer is a new row in the journal (append-only); nothing is overwritten.
 */
@Controller('v1/me/consents')
@UseGuards(SessionGuard)
export class ConsentsController {
  constructor(
    @Inject(LegalService) private readonly legal: LegalService,
    @Inject(DB) private readonly db: Db,
    @Inject(TelegramService) private readonly telegram: TelegramService,
  ) {}

  @Get()
  async list(@Req() req: AppRequest) {
    const answers = await this.legal.answers(req.auth!.userId, [...SELF_KINDS]);
    return {
      items: [...answers.values()].map(({ doc, granted, at }) => ({
        kind: doc.kind,
        version: doc.version,
        title: doc.title,
        url: doc.url,
        required: (REQUIRED_SIGNUP_KINDS as readonly string[]).includes(doc.kind),
        granted,
        answeredAt: at?.toISOString() ?? null,
      })),
    };
  }

  @Post()
  @HttpCode(200)
  async set(@Body() body: unknown, @Req() req: AppRequest) {
    const { documents } = parseBody(setConsentsSchema, body);
    const withdrawn = documents.filter((d) => !d.granted && (REQUIRED_SIGNUP_KINDS as readonly string[]).includes(d.kind)).map((d) => d.kind);
    if (withdrawn.length) {
      // Saying "no" to the main documents means leaving the platform: that is account deletion, not a switch.
      throw new ApiError(422, 'validation_failed', 'Required documents cannot be withdrawn; delete the account instead', { kinds: withdrawn });
    }
    const docs = await this.legal.resolveAccepted(documents, [], 'documents');
    const userId = req.auth!.userId;
    await this.db.insert(userConsents).values(
      docs.map((d, i) => ({
        userId,
        documentId: d.id,
        granted: documents[i]!.granted,
        source: 'settings',
        ip: clientIp(req),
        userAgent: userAgent(req),
      })),
    );
    if (documents.some((d) => d.kind === 'telegram_link' && !d.granted)) await this.telegram.forget(userId);
    return this.list(req);
  }
}
