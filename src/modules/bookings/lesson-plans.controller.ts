import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put, Req, UseGuards } from '@nestjs/common';
import type { AppRequest } from '../../common/http.js';
import { parseBody } from '../../common/validation.js';
import { SessionGuard } from '../auth/session.guard.js';
import { assistSchema } from './lesson-plan-assist.js';
import { generatePlanSchema, LessonPlanGeneratorService, lessonIdeasSchema } from './lesson-plan-generator.service.js';
import { lessonPlanInputSchema, LessonPlansService } from './lesson-plans.service.js';

@Controller('v1/lesson-plans')
@UseGuards(SessionGuard)
export class LessonPlansController {
  constructor(
    @Inject(LessonPlansService) private readonly plans: LessonPlansService,
    @Inject(LessonPlanGeneratorService) private readonly generator: LessonPlanGeneratorService,
  ) {}

  /** AI drafts a plan from a topic; saved as the tutor's own plan (teacher subscription, daily limit). */
  @Post('generate')
  @HttpCode(201)
  generate(@Body() body: unknown, @Req() req: AppRequest) {
    return this.generator.generate(req.auth!.userId, parseBody(generatePlanSchema, body));
  }

  /** One «ИИ» button in the editor: fills one part of the plan the tutor is writing (nothing is saved). */
  @Post('assist')
  @HttpCode(200)
  assist(@Body() body: unknown, @Req() req: AppRequest) {
    return this.generator.assist(req.auth!.userId, parseBody(assistSchema, body));
  }

  /** Step 1: three ways of presenting the lesson, from a topic or photos of the tutor's material. */
  @Post('ideas')
  @HttpCode(200)
  ideas(@Body() body: unknown, @Req() req: AppRequest) {
    return this.generator.ideas(req.auth!.userId, parseBody(lessonIdeasSchema, body));
  }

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
