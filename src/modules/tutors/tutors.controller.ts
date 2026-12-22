import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put, Query, Req, Res, StreamableFile, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import type { AppRequest } from '../../common/http.js';
import { parseBody } from '../../common/validation.js';
import { SessionGuard } from '../auth/session.guard.js';
import { scheduleSchema, slotsQuerySchema, timeOffSchema, tutorProfileSchema, TutorsService } from './tutors.service.js';

/** Students: the tutor catalogue and free times. */
@Controller('v1/tutors')
@UseGuards(SessionGuard)
export class TutorsController {
  constructor(@Inject(TutorsService) private readonly tutors: TutorsService) {}

  @Get()
  async list(@Req() req: AppRequest) {
    return { items: await this.tutors.list(req.auth!.userId) };
  }

  @Get(':id')
  get(@Param('id') id: string, @Req() req: AppRequest) {
    return this.tutors.get(req.auth!.userId, id);
  }

  /** The tutor's profile photo (the CV); `?v=` in the URL changes with every new photo. */
  @Get(':id/photo')
  async photo(@Param('id') id: string, @Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    const p = await this.tutors.photo(req.auth!.userId, id);
    res.setHeader('Cache-Control', 'private, max-age=604800');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(p.bytes, { type: p.mime });
  }

  @Get(':id/slots')
  slots(@Param('id') id: string, @Query() query: unknown, @Req() req: AppRequest) {
    const { from, days } = parseBody(slotsQuerySchema, query);
    return this.tutors.slots(req.auth!.userId, id, from, days);
  }
}

/** Tutors: own week template, time off and "about me". */
@Controller('v1/me')
@UseGuards(SessionGuard)
export class MyScheduleController {
  constructor(@Inject(TutorsService) private readonly tutors: TutorsService) {}

  @Get('schedule')
  schedule(@Req() req: AppRequest) {
    return this.tutors.mySchedule(req.auth!.userId);
  }

  @Put('schedule')
  setSchedule(@Body() body: unknown, @Req() req: AppRequest) {
    return this.tutors.setRules(req.auth!.userId, parseBody(scheduleSchema, body));
  }

  @Post('schedule/time-off')
  @HttpCode(201)
  addTimeOff(@Body() body: unknown, @Req() req: AppRequest) {
    return this.tutors.addTimeOff(req.auth!.userId, parseBody(timeOffSchema, body));
  }

  @Delete('schedule/time-off/:id')
  removeTimeOff(@Param('id') id: string, @Req() req: AppRequest) {
    return this.tutors.removeTimeOff(req.auth!.userId, id);
  }

  @Get('tutor-profile')
  profile(@Req() req: AppRequest) {
    return this.tutors.myProfile(req.auth!.userId);
  }

  @Put('tutor-profile')
  setProfile(@Body() body: unknown, @Req() req: AppRequest) {
    return this.tutors.setProfile(req.auth!.userId, parseBody(tutorProfileSchema, body));
  }

  /** The profile photo as the request body (image/jpeg, image/png or image/webp, ≤ 1 MB). */
  @Put('tutor-photo')
  setPhoto(@Body() body: unknown, @Req() req: AppRequest) {
    return this.tutors.setPhoto(req.auth!.userId, body);
  }

  @Delete('tutor-photo')
  removePhoto(@Req() req: AppRequest) {
    return this.tutors.removePhoto(req.auth!.userId);
  }
}
