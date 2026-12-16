import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Req, UseGuards } from '@nestjs/common';
import type { AppRequest } from '../../common/http.js';
import { parseBody } from '../../common/validation.js';
import { SessionGuard } from '../auth/session.guard.js';
import { CourseService, courseStepInputSchema } from './course.service.js';
import { StudentProfileService } from './student-profile.service.js';

@Controller('v1/course')
@UseGuards(SessionGuard)
export class CourseController {
  constructor(
    @Inject(CourseService) private readonly course: CourseService,
    @Inject(StudentProfileService) private readonly profiles: StudentProfileService,
  ) {}

  @Get('lessons')
  async lessons() {
    return { items: await this.course.lessons() };
  }

  @Get('lessons/:id')
  lesson(@Param('id') id: string, @Req() req: AppRequest) {
    return this.course.lesson(req.auth!.userId, id);
  }

  @Post('lessons/:id/plan')
  @HttpCode(201)
  toPlan(@Param('id') id: string, @Req() req: AppRequest) {
    return this.course.toPlan(req.auth!.userId, id);
  }

  @Get('me')
  me(@Req() req: AppRequest) {
    return this.course.me(req.auth!.userId);
  }

  @Get('students/:id')
  student(@Param('id') id: string, @Req() req: AppRequest) {
    return this.course.student(req.auth!.userId, id);
  }

  @Get('students/:id/profile')
  profile(@Param('id') id: string, @Req() req: AppRequest) {
    return this.profiles.get(req.auth!.userId, id);
  }

  @Post('students/:id/steps')
  @HttpCode(201)
  addStep(@Param('id') id: string, @Body() body: unknown, @Req() req: AppRequest) {
    return this.course.addStep(req.auth!.userId, id, parseBody(courseStepInputSchema, body));
  }

  @Delete('steps/:id')
  removeStep(@Param('id') id: string, @Req() req: AppRequest) {
    return this.course.removeStep(req.auth!.userId, id);
  }
}
