import { Body, Controller, Delete, Get, HttpCode, Inject, Post, Req, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { type AppRequest, clientIp, userAgent } from '../../common/http.js';
import { parseBody } from '../../common/validation.js';
import { SessionGuard } from '../auth/session.guard.js';
import { linkSchema, TelegramService } from './telegram.service.js';

/** Settings → notifications: connect or disconnect the UiLearn Telegram bot. */
@Controller('v1/me/telegram')
@UseGuards(SessionGuard)
export class TelegramController {
  constructor(@Inject(TelegramService) private readonly telegram: TelegramService) {}

  @Get()
  get(@Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'private, no-store');
    return this.telegram.status(req.auth!.userId);
  }

  @Post('link')
  @HttpCode(200)
  link(@Body() body: unknown, @Req() req: AppRequest) {
    return this.telegram.startLink(req.auth!.userId, parseBody(linkSchema, body).consentVersion, { ip: clientIp(req), userAgent: userAgent(req) });
  }

  @Delete()
  @HttpCode(204)
  async unlink(@Req() req: AppRequest) {
    await this.telegram.unlink(req.auth!.userId, { ip: clientIp(req), userAgent: userAgent(req) });
  }
}
