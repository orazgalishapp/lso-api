import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put, Req, UseGuards } from '@nestjs/common';
import type { AppRequest } from '../../common/http.js';
import { parseBody } from '../../common/validation.js';
import { SessionGuard } from '../auth/session.guard.js';
import { lessonPlanInputSchema, LessonPlansService } from './lesson-plans.service.js';

@Controller('v1/lesson-plans')
@UseGuards(SessionGuard)
export class LessonPlansController {
  constructor(@Inject(LessonPlansService) private readonly plans: LessonPlansService) {}

  @Get()
  async list(@Req() req: AppRequest) {
    return { items: await this.plans.list(req.auth!.userId) };
  }

  @Post()
  @HttpCode(201)
  create(@Body() body: unknown, @Req() req: AppRequest) {
    return this.plans.create(req.auth!.userId, parseBody(lessonPlanInputSchema, body));
  }

  @Get(':id')
  get(@Param('id') id: string, @Req() req: AppRequest) {
    return this.plans.get(req.auth!.userId, id);
  }

  @Put(':id')
  update(@Param('id') id: string, @Body() body: unknown, @Req() req: AppRequest) {
    return this.plans.update(req.auth!.userId, id, parseBody(lessonPlanInputSchema, body));
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@Param('id') id: string, @Req() req: AppRequest) {
    await this.plans.remove(req.auth!.userId, id);
  }
}
