import { Body, Controller, Headers, HttpCode, Inject, Post, Req } from '@nestjs/common';
import { type AppRequest, clientIp, userAgent } from '../../common/http.js';
import { IdempotencyService } from '../../common/idempotency.service.js';
import { parseBody } from '../../common/validation.js';
import { leadSchema, LeadsService } from './leads.service.js';

@Controller('v1/b2b-leads')
export class LeadsController {
  constructor(
    @Inject(LeadsService) private readonly leads: LeadsService,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
  ) {}

  @Post()
  @HttpCode(201)
  create(@Body() body: unknown, @Req() req: AppRequest, @Headers('idempotency-key') key?: string) {
    const input = parseBody(leadSchema, body);
    return this.idempotency.run('b2b-lead', key, body, () =>
      this.leads.create(input, { ip: clientIp(req), userAgent: userAgent(req) }),
    );
  }
}
