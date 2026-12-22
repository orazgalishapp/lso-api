import { Controller, Get, HttpCode, Inject, Param, Post, Req, UseGuards } from '@nestjs/common';
import type { AppRequest } from '../../common/http.js';
import { SessionGuard } from '../auth/session.guard.js';
import { LessonOffersService } from './lesson-offers.service.js';

/** Lesson times a tutor suggested to me (the tutor suggests them in the Telegram bot). */
@Controller('v1/lesson-offers')
@UseGuards(SessionGuard)
export class LessonOffersController {
  constructor(@Inject(LessonOffersService) private readonly offers: LessonOffersService) {}

  @Get()
  async list(@Req() req: AppRequest) {
    return { items: await this.offers.list(req.auth!.userId) };
  }

  @Post(':id/accept')
  @HttpCode(200)
  accept(@Param('id') id: string, @Req() req: AppRequest) {
    return this.offers.accept(req.auth!.userId, id);
  }

  @Post(':id/decline')
  @HttpCode(204)
  async decline(@Param('id') id: string, @Req() req: AppRequest) {
    await this.offers.decline(req.auth!.userId, id);
  }
}
