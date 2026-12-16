import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put, Query, Req, Res, StreamableFile, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import type { AppRequest } from '../../common/http.js';
import { parseBody } from '../../common/validation.js';
import { SessionGuard } from '../auth/session.guard.js';
import { assignSchema, setResultSchema, StudySetsService, studySetInputSchema } from './study-sets.service.js';

const scopeSchema = z.strictObject({ scope: z.enum(['mine', 'shared']).default('mine') });

/** Tutors' study sets (words, labelled pictures) and the sets given to students. */
@Controller('v1')
@UseGuards(SessionGuard)
export class StudySetsController {
  constructor(@Inject(StudySetsService) private readonly sets: StudySetsService) {}

  @Get('study-sets')
  async list(@Query() q: unknown, @Req() req: AppRequest) {
    return { items: await this.sets.list(req.auth!.userId, parseBody(scopeSchema, q).scope) };
  }

  @Post('study-sets')
  @HttpCode(201)
  create(@Body() body: unknown, @Req() req: AppRequest) {
    return this.sets.create(req.auth!.userId, parseBody(studySetInputSchema, body));
  }

  /** Student: the sets my tutors gave me. */
  @Get('study-sets/assigned')
  async assigned(@Req() req: AppRequest) {
    return { items: await this.sets.assigned(req.auth!.userId) };
  }

  @Get('study-sets/:id')
  get(@Param('id') id: string, @Req() req: AppRequest) {
    return this.sets.get(req.auth!.userId, id);
  }

  @Put('study-sets/:id')
  update(@Param('id') id: string, @Body() body: unknown, @Req() req: AppRequest) {
    return this.sets.update(req.auth!.userId, id, parseBody(studySetInputSchema, body));
  }

  @Delete('study-sets/:id')
  @HttpCode(204)
  async remove(@Param('id') id: string, @Req() req: AppRequest) {
    await this.sets.remove(req.auth!.userId, id);
  }

  @Post('study-sets/:id/copy')
  @HttpCode(201)
  copy(@Param('id') id: string, @Req() req: AppRequest) {
    return this.sets.copy(req.auth!.userId, id);
  }

  @Post('study-sets/:id/assign')
  @HttpCode(200)
  assign(@Param('id') id: string, @Body() body: unknown, @Req() req: AppRequest) {
    return this.sets.assign(req.auth!.userId, id, parseBody(assignSchema, body).studentId);
  }

  @Get('study-sets/:id/assignees')
  async assignees(@Param('id') id: string, @Req() req: AppRequest) {
    return { items: await this.sets.assignees(req.auth!.userId, id) };
  }

  @Put('study-sets/:id/result')
  result(@Param('id') id: string, @Body() body: unknown, @Req() req: AppRequest) {
    const r = parseBody(setResultSchema, body);
    return this.sets.result(req.auth!.userId, id, r.score, r.total);
  }

  /** The picture as the request body (image/jpeg, image/png or image/webp, ≤ 1 MB). */
  @Post('study-pictures')
  @HttpCode(201)
  upload(@Body() body: unknown, @Req() req: AppRequest) {
    return this.sets.uploadPicture(req.auth!.userId, body);
  }

  @Get('study-pictures/:id')
  async picture(@Param('id') id: string, @Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    const p = await this.sets.picture(req.auth!.userId, id);
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(p.bytes, { type: p.mime });
  }
}
