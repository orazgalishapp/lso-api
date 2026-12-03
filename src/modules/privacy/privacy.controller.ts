import { Body, Controller, HttpCode, Inject, Param, Post, Req, Res, StreamableFile, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { type AppRequest, clientIp } from '../../common/http.js';
import { parseBody } from '../../common/validation.js';
import { verifyCode } from '../auth/auth.schemas.js';
import { SessionGuard } from '../auth/session.guard.js';
import { AccountDeletionService } from './account-deletion.service.js';
import { DataExportService } from './data-export.service.js';
import { ReauthService } from './reauth.service.js';

const reauthStart = z
  .object({ channel: z.enum(['sms', 'email']).optional(), captchaToken: z.string().max(4096).optional() })
  .strict();

/** Fresh-code confirmation, account deletion and "download my data". */
@Controller('v1/me')
@UseGuards(SessionGuard)
export class PrivacyController {
  constructor(
    @Inject(ReauthService) private readonly reauth: ReauthService,
    @Inject(AccountDeletionService) private readonly deletion: AccountDeletionService,
    @Inject(DataExportService) private readonly exports: DataExportService,
  ) {}

  @Post('reauth')
  @HttpCode(201)
  async startReauth(@Body() body: unknown, @Req() req: AppRequest) {
    const input = parseBody(reauthStart, body);
    return this.reauth.start(req.auth!.userId, req.auth!.sessionId, input.channel, clientIp(req), input.captchaToken);
  }

  @Post('reauth/:challengeId/verify')
  @HttpCode(200)
  async verifyReauth(@Param('challengeId') challengeId: string, @Body() body: unknown, @Req() req: AppRequest) {
    const { code } = parseBody(verifyCode, body);
    return this.reauth.verify(req.auth!.sessionId, challengeId, code);
  }

  @Post('deletion')
  @HttpCode(200)
  async requestDeletion(@Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    return this.deletion.request(req.auth!.userId, req.auth!.sessionId, res);
  }

  @Post('deletion/cancel')
  @HttpCode(200)
  async cancelDeletion(@Req() req: AppRequest) {
    return this.deletion.cancel(req.auth!.userId);
  }

  @Post('data-export')
  @HttpCode(200)
  async exportData(@Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    const { filename, zip } = await this.exports.build(req.auth!.userId);
    res.setHeader('Cache-Control', 'private, no-store');
    return new StreamableFile(zip, { type: 'application/zip', disposition: `attachment; filename="${filename}"` });
  }
}
