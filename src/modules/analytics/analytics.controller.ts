import { Body, Controller, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import { type AppRequest, clientIp, userAgent } from '../../common/http.js';
import { CONFIG } from '../../common/tokens.js';
import type { AppConfig } from '../../config/config.js';
import { parseBody } from '../../common/validation.js';
import { SESSION_COOKIE, SessionService } from '../auth/session.service.js';
import { AnalyticsService, eventsSchema } from './analytics.service.js';

/** Site analytics: the browser sends page views, time on page and clicks here (no sign-in needed). */
@Controller('v1/analytics')
export class AnalyticsController {
  constructor(
    @Inject(AnalyticsService) private readonly analytics: AnalyticsService,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(CONFIG) private readonly config: AppConfig,
  ) {}

  @Post('events')
  @HttpCode(204)
  async events(@Body() body: unknown, @Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    const input = parseBody(eventsSchema, body);
    // Signed in? Link the visit to the account so the funnel and retention can follow one person.
    const auth = await this.sessions.resolve(req.cookies?.[SESSION_COOKIE], res).catch(() => null);
    const ownHosts = this.config.ALLOWED_ORIGINS.map((o) => {
      try {
        return new URL(o).hostname.replace(/^www\./, '');
      } catch {
        return '';
      }
    });
    await this.analytics.collect(input, { ip: clientIp(req), userAgent: userAgent(req), userId: auth?.userId ?? null, ownHosts: [...ownHosts, 'uilearn.kz'] });
  }
}
