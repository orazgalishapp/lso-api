import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';
import { RULES } from '../../config/config.js';
import type { AppConfig } from '../../config/config.js';
import type { Clock } from '../../common/clock.js';
import { ApiError } from '../../common/errors.js';
import { RateLimitService } from '../../common/rate-limit.service.js';
import { hmac, normalizeEmail, normalizeKzPhone } from '../../common/text.js';
import { CLOCK, CONFIG, DB, LEAD_NOTIFIER } from '../../common/tokens.js';
import { lang } from '../../common/validation.js';
import type { Db } from '../../infra/db/db.js';
import { b2bLeads } from '../../infra/db/schema.js';
import type { LeadNotifier } from '../../infra/messaging/lead-notifier.js';
import { LegalService } from '../legal/legal.service.js';

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));

export const leadSchema = z
  .object({
    companyName: z.string().trim().min(1).max(200),
    contactName: z.string().trim().min(1).max(120),
    contactRole: optionalText(120),
    email: z
      .string()
      .trim()
      .max(254)
      .nullish()
      .transform((v) => (v ? v : null))
      .pipe(z.email().nullable()),
    phone: optionalText(32),
    teamSize: z.enum(['5-20', '21-50', '51-200', '200+']),
    goal: optionalText(2000),
    lang,
    acceptedDocument: z.object({ kind: z.string().max(64), version: z.string().max(32) }),
    utm: z.record(z.string().max(40), z.string().max(200)).optional(),
    website: z.string().max(500).optional(),
    captchaToken: z.string().max(4096).optional(),
  })
  .superRefine((v, ctx) => {
    if (!v.email && !v.phone) {
      ctx.addIssue({ code: 'custom', path: ['email'], message: 'email or phone required' });
      ctx.addIssue({ code: 'custom', path: ['phone'], message: 'email or phone required' });
    }
  });

@Injectable()
export class LeadsService {
  private readonly log = new Logger('B2B');

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(LEAD_NOTIFIER) private readonly notifier: LeadNotifier,
    @Inject(LegalService) private readonly legal: LegalService,
    @Inject(RateLimitService) private readonly limits: RateLimitService,
  ) {}

  async create(input: z.infer<typeof leadSchema>, meta: { ip: string; userAgent: string | null }) {
    await this.limits.hit([{ key: `lead:ip:${meta.ip}`, max: RULES.leadsPerIpPerHour, windowSec: 3600 }]);

    // Honeypot filled → a bot. Answer as usual, store nothing.
    if (input.website) {
      this.log.warn('honeypot lead dropped');
      return { id: randomUUID(), status: 'new' as const };
    }

    let phone: string | null = null;
    if (input.phone) {
      phone = normalizeKzPhone(input.phone);
      if (!phone) throw ApiError.validation([{ field: 'phone', code: 'phone_invalid' }], 'phone_invalid');
    }
    if (input.acceptedDocument.kind !== 'b2b_lead_processing') {
      throw new ApiError(422, 'consent_required', 'Consent required', { kinds: ['b2b_lead_processing'] }, [
        { field: 'acceptedDocument', code: 'consent_required' },
      ]);
    }
    const [doc] = await this.legal.resolveAccepted([input.acceptedDocument], ['b2b_lead_processing'], 'acceptedDocument');

    const [lead] = await this.db
      .insert(b2bLeads)
      .values({
        companyName: input.companyName,
        contactName: input.contactName,
        contactRole: input.contactRole,
        email: input.email ? normalizeEmail(input.email) : null,
        phone,
        teamSize: input.teamSize,
        goal: input.goal,
        lang: input.lang,
        consentDocumentId: doc!.id,
        consentedAt: this.clock.now(),
        utm: input.utm ?? null,
        ipHash: hmac(this.config.OTP_PEPPER, `ip:${meta.ip}`),
        userAgent: meta.userAgent,
      })
      .returning({ id: b2bLeads.id, companyName: b2bLeads.companyName, teamSize: b2bLeads.teamSize });

    // A failed notification must not lose the lead: it is already saved and visible in the admin panel.
    await this.notifier.newLead(lead!).catch((e: unknown) => this.log.error(`lead notification failed: ${String(e)}`));
    return { id: lead!.id, status: 'new' as const };
  }
}
