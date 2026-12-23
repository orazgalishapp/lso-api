import { Body, Controller, Get, HttpCode, Inject, Post, Req, UseGuards } from '@nestjs/common';
import type { AppRequest } from '../../common/http.js';
import { parseBody } from '../../common/validation.js';
import { SessionGuard } from '../auth/session.guard.js';
import { planOrderSchema, StudentPlanService } from './student-plan.service.js';

/** The student's sets of lessons with Асель: what is left, picking a set, «Я оплатил». */
@Controller('v1/me/plan')
@UseGuards(SessionGuard)
export class StudentPlanController {
  constructor(@Inject(StudentPlanService) private readonly plan: StudentPlanService) {}

  @Get()
  get(@Req() req: AppRequest) {
    return this.plan.mine(req.auth!.userId);
  }

  @Post('order')
  @HttpCode(200)
  order(@Body() body: unknown, @Req() req: AppRequest) {
    return this.plan.order(req.auth!.userId, parseBody(planOrderSchema, body).lessons);
  }

  @Post('order/paid')
  @HttpCode(200)
  paid(@Req() req: AppRequest) {
    return this.plan.claim(req.auth!.userId);
  }
}
