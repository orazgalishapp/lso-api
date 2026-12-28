import { Body, Controller, Get, HttpCode, Inject, Param, Post, Req, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { type AppRequest, clientIp } from '../../common/http.js';
import { parseBody } from '../../common/validation.js';
import { AdminGuard } from '../admin/admin.guard.js';
import { AdminService } from '../admin/admin.service.js';
import { SessionGuard } from '../auth/session.guard.js';
import { GiftsService, giftSchema, giftStatusSchema, previewSchema, tagsSchema, trialSchema } from './gifts.service.js';

/** Admin «Бесплатные уроки». Same access as the rest of the admin area; every change is logged. */
@Controller('v1/admin')
@UseGuards(SessionGuard, AdminGuard)
export class GiftsController {
  constructor(
    @Inject(GiftsService) private readonly gifts: GiftsService,
    @Inject(AdminService) private readonly admin: AdminService,
  ) {}

  private ctx(req: AppRequest, res: Response) {
    res.setHeader('Cache-Control', 'private, no-store');
    return { adminId: req.auth!.userId, ip: clientIp(req) };
  }

  @Get('gifts')
  page(@Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    this.ctx(req, res);
    return this.gifts.page();
  }

  /** How many students fit, before anything is given. */
  @Post('gifts/preview')
  @HttpCode(200)
  preview(@Body() body: unknown, @Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    this.ctx(req, res);
    return this.gifts.preview(parseBody(previewSchema, body).audience);
  }

  @Post('gifts')
  @HttpCode(201)
  async create(@Body() body: unknown, @Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    const ctx = this.ctx(req, res);
    const input = parseBody(giftSchema, body);
    const r = await this.gifts.create(ctx.adminId, input);
    await this.admin.log(ctx, 'gift.create', null, { id: r.id, ...input, given: r.given });
    return r;
  }

  @Post('gifts/trial')
  @HttpCode(200)
  async trial(@Body() body: unknown, @Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    const ctx = this.ctx(req, res);
    const r = await this.gifts.setTrial(ctx.adminId, parseBody(trialSchema, body).days);
    await this.admin.log(ctx, 'gift.trial_days', null, { before: { days: r.before }, after: { days: r.days } });
    return { trialDays: r.days };
  }

  @Post('gifts/:id/status')
  @HttpCode(200)
  async status(@Param('id') id: string, @Body() body: unknown, @Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    const ctx = this.ctx(req, res);
    const { status } = parseBody(giftStatusSchema, body);
    const r = await this.gifts.setStatus(id, status);
    await this.admin.log(ctx, 'gift.status', null, { id, name: r.name, before: { status: r.before }, after: { status } });
    return { status };
  }

  @Get('students/:id/tags')
  async tags(@Param('id') id: string, @Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    this.ctx(req, res);
    return { tags: await this.gifts.tagsOf(id) };
  }

  @Post('students/:id/tags')
  @HttpCode(200)
  async setTags(@Param('id') id: string, @Body() body: unknown, @Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    const ctx = this.ctx(req, res);
    const r = await this.gifts.setTags(id, parseBody(tagsSchema, body).tags);
    await this.admin.log(ctx, 'student.tags', id, { before: { tags: r.before }, after: { tags: r.after } });
    return { tags: r.after };
  }
}
