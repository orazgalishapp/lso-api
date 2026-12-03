import { Controller, Get, Inject, Req, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import type { AppRequest } from '../../common/http.js';
import { SessionGuard } from '../auth/session.guard.js';
import { MeService } from './me.service.js';

@Controller('v1/me')
@UseGuards(SessionGuard)
export class MeController {
  constructor(@Inject(MeService) private readonly me: MeService) {}

  @Get()
  async get(@Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'private, no-store');
    return this.me.build(req.auth!.userId, req.auth!.kind === 'impersonation');
  }
}
