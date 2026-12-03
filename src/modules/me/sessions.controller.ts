import { Controller, Delete, Get, HttpCode, Inject, Param, Post, Req, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { ApiError } from '../../common/errors.js';
import type { AppRequest } from '../../common/http.js';
import { SessionGuard } from '../auth/session.guard.js';
import { SessionService } from '../auth/session.service.js';

const NOT_FOUND = () => new ApiError(404, 'not_found', 'Session not found');

/** "Active sessions" screen and "Log out everywhere". */
@Controller('v1/me/sessions')
@UseGuards(SessionGuard)
export class SessionsController {
  constructor(@Inject(SessionService) private readonly sessions: SessionService) {}

  @Get()
  async list(@Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'private, no-store');
    return { items: await this.sessions.listActive(req.auth!.userId, req.auth!.sessionId) };
  }

  @Post('revoke-all')
  @HttpCode(200)
  async revokeOthers(@Req() req: AppRequest) {
    return { revoked: await this.sessions.revokeOthers(req.auth!.userId, req.auth!.sessionId) };
  }

  @Delete(':sessionId')
  @HttpCode(204)
  async revokeOne(@Param('sessionId') sessionId: string, @Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    if (!z.uuid().safeParse(sessionId).success) throw NOT_FOUND();
    const ended = await this.sessions.revokeOwn(req.auth!.userId, sessionId);
    if (!ended) throw NOT_FOUND();
    if (sessionId === req.auth!.sessionId) this.sessions.clearCookie(res);
  }
}
