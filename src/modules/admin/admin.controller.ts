import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { type AppRequest, clientIp } from '../../common/http.js';
import { parseBody } from '../../common/validation.js';
import { SessionGuard } from '../auth/session.guard.js';
import { AdminGuard } from './admin.guard.js';
import { PlatformStatusService } from './platform-status.service.js';
import { z } from 'zod';
import {
  adminCancelSchema,
  adminDeleteSchema,
  dataRequestsQuerySchema,
  AdminService,
  blockSchema,
  bookingsQuerySchema,
  complaintStatusSchema,
  complaintsQuerySchema,
  documentCheckSchema,
  refundSchema,
  listUsersSchema,
  roleSchema,
  subscriptionSchema,
  tutorStatusSchema,
} from './admin.service.js';

const statusItemSchema = z.strictObject({ done: z.boolean(), note: z.string().trim().max(300).optional() });

/** Admin area. Special access: admin role + 12-hour admin session (AdminGuard); every action is logged. */
@Controller('v1/admin')
@UseGuards(SessionGuard, AdminGuard)
export class AdminController {
  constructor(
    @Inject(AdminService) private readonly admin: AdminService,
    @Inject(PlatformStatusService) private readonly platform: PlatformStatusService,
  ) {}

  private ctx(req: AppRequest, res: Response) {
    res.setHeader('Cache-Control', 'private, no-store');
    return { adminId: req.auth!.userId, ip: clientIp(req) };
  }

  /** «Статус платформы»: health, launch plan, feature map, weekly history. */
  @Get('status')
  status(@Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    this.ctx(req, res);
    return this.platform.status();
  }

  /** Tick or untick a manual launch step (logged). */
  @Post('status/items/:key')
  @HttpCode(200)
  async setStatusItem(@Param('key') key: string, @Body() body: unknown, @Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    const ctx = this.ctx(req, res);
    const input = parseBody(statusItemSchema, body);
    await this.platform.setItem(key, input.done, input.note, ctx.adminId);
    await this.admin.log(ctx, 'launch.item', null, { key, done: input.done });
    return this.platform.status();
  }

  @Get('overview')
  overview(@Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    this.ctx(req, res);
    return this.admin.overview();
  }

  @Get('users')
  users(@Query() q: unknown, @Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    this.ctx(req, res);
    return this.admin.listUsers(parseBody(listUsersSchema, q));
  }

  @Get('users/:id')
  user(@Param('id') id: string, @Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    return this.admin.userDetail(this.ctx(req, res), id);
  }

  @Post('users/:id/roles')
  @HttpCode(200)
  role(@Param('id') id: string, @Body() body: unknown, @Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    const { role, granted } = parseBody(roleSchema, body);
    return this.admin.setRole(this.ctx(req, res), id, role, granted);
  }

  @Post('users/:id/block')
  @HttpCode(200)
  block(@Param('id') id: string, @Body() body: unknown, @Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    return this.admin.setBlocked(this.ctx(req, res), id, true, parseBody(blockSchema, body ?? {}).reason);
  }

  @Post('users/:id/unblock')
  @HttpCode(200)
  unblock(@Param('id') id: string, @Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    return this.admin.setBlocked(this.ctx(req, res), id, false);
  }

  @Get('tutors')
  tutors(@Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    this.ctx(req, res);
    return this.admin.listTutors();
  }

  @Post('tutors/:id/status')
  @HttpCode(200)
  tutorStatus(@Param('id') id: string, @Body() body: unknown, @Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    return this.admin.setTutorStatus(this.ctx(req, res), id, parseBody(tutorStatusSchema, body).status);
  }

  @Post('tutors/:id/subscription')
  @HttpCode(200)
  subscription(@Param('id') id: string, @Body() body: unknown, @Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    return this.admin.addSubscription(this.ctx(req, res), id, parseBody(subscriptionSchema, body));
  }

  @Get('bookings')
  bookings(@Query() q: unknown, @Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    this.ctx(req, res);
    return this.admin.listBookings(parseBody(bookingsQuerySchema, q));
  }

  @Get('subscription-payments')
  payments(@Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    this.ctx(req, res);
    return this.admin.listPayments();
  }

  @Get('audit-log')
  audit(@Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    this.ctx(req, res);
    return this.admin.auditLog();
  }

  @Get('complaints')
  complaints(@Query() q: unknown, @Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    this.ctx(req, res);
    return this.admin.complaints(parseBody(complaintsQuerySchema, q));
  }

  @Post('complaints/:id/status')
  @HttpCode(200)
  complaintStatus(@Param('id') id: string, @Body() body: unknown, @Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    return this.admin.setComplaintStatus(this.ctx(req, res), id, parseBody(complaintStatusSchema, body));
  }

  @Post('tutors/:id/document-check')
  @HttpCode(200)
  documentCheck(@Param('id') id: string, @Body() body: unknown, @Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    return this.admin.documentCheck(this.ctx(req, res), id, parseBody(documentCheckSchema, body));
  }

  @Post('bookings/:id/cancel')
  @HttpCode(200)
  cancelBooking(@Param('id') id: string, @Body() body: unknown, @Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    return this.admin.cancelBooking(this.ctx(req, res), id, parseBody(adminCancelSchema, body));
  }

  @Get('users/:id/consents')
  userConsents(@Param('id') id: string, @Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    return this.admin.userConsents(this.ctx(req, res), id);
  }

  @Get('users/:id/view')
  viewAs(@Param('id') id: string, @Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    return this.admin.viewAs(this.ctx(req, res), id);
  }

  @Post('users/:id/delete')
  @HttpCode(200)
  deleteUser(@Param('id') id: string, @Body() body: unknown, @Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    return this.admin.deleteUser(this.ctx(req, res), id, parseBody(adminDeleteSchema, body));
  }

  @Get('data-requests')
  dataRequests(@Query() q: unknown, @Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    this.ctx(req, res);
    return this.admin.dataRequests(parseBody(dataRequestsQuerySchema, q));
  }

  @Post('subscription-payments/:id/refund')
  @HttpCode(200)
  refund(@Param('id') id: string, @Body() body: unknown, @Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    return this.admin.refund(this.ctx(req, res), id, parseBody(refundSchema, body));
  }
}
