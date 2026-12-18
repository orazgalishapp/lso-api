import { z } from 'zod';
import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put, Req, UseGuards } from '@nestjs/common';
import type { AppRequest } from '../../common/http.js';
import { parseBody } from '../../common/validation.js';
import { SessionGuard } from '../auth/session.guard.js';
import { CourseService, courseChoiceSchema, courseStepInputSchema, lessonTopicSchema } from './course.service.js';
import { LessonChatService, lessonTurnSchema } from './lesson-chat.service.js';
import { StudentProfileService } from './student-profile.service.js';


const selfStepsSchema = z.strictObject({ lessonIds: z.array(z.string().trim().min(1).max(40)).min(1).max(200) });
@Controller('v1/course')
@UseGuards(SessionGuard)
export class CourseController {
  constructor(
    @Inject(CourseService) private readonly course: CourseService,
    @Inject(StudentProfileService) private readonly profiles: StudentProfileService,
    @Inject(LessonChatService) private readonly chat: LessonChatService,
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

  /** The student picks the level to study (null: by level test and progress). */
  @Put('me/course')
  choose(@Body() body: unknown, @Req() req: AppRequest) {
    return this.course.choose(req.auth!.userId, parseBody(courseChoiceSchema, body).course);
  }

  /** The student finished course lessons alone (self-study lesson board). */
  @Post('me/steps')
  @HttpCode(200)
  markSelf(@Body() body: unknown, @Req() req: AppRequest) {
    return this.course.markSelf(req.auth!.userId, parseBody(selfStepsSchema, body).lessonIds);
  }

  /** Асель's brief before a course lesson: interests, the teacher's topic and the rule of what may change. */
  @Get('me/lessons/:id/brief')
  brief(@Param('id') id: string, @Req() req: AppRequest) {
    return this.course.brief(req.auth!.userId, id);
  }

  @Get('me/lesson-chat')
  chatStatus(@Req() req: AppRequest) {
    return this.chat.status(req.auth!.userId);
  }

  /** Асель teaches a course lesson in text chat: one turn (the transcript is kept by the site). */
  @Post('me/lessons/:id/turn')
  @HttpCode(200)
  turn(@Param('id') id: string, @Body() body: unknown, @Req() req: AppRequest) {
    return this.chat.turn(req.auth!.userId, id, parseBody(lessonTurnSchema, body));
  }

  @Get('students/:id/topics')
  topics(@Param('id') id: string, @Req() req: AppRequest) {
    return this.course.topics(req.auth!.userId, id);
  }

  /** A tutor sets the topic of a student's lessons (one lesson or all); an empty topic removes it. */
  @Put('students/:id/topic')
  setTopic(@Param('id') id: string, @Body() body: unknown, @Req() req: AppRequest) {
    return this.course.setTopic(req.auth!.userId, id, parseBody(lessonTopicSchema, body));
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
