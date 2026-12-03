import { Controller, HttpCode, Inject, Post, Req, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import type { AppRequest } from '../../common/http.js';
import { SessionGuard } from '../auth/session.guard.js';
import { VideoService } from './video.service.js';

@Controller('v1/video')
@UseGuards(SessionGuard)
export class VideoController {
  constructor(@Inject(VideoService) private readonly video: VideoService) {}

  @Post('device-check')
  @HttpCode(201)
  async deviceCheck(@Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'private, no-store');
    return this.video.deviceCheck(req.auth!.userId);
  }
}
