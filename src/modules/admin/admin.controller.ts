import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import { addPlanSchema, confirmOrderSchema } from '../plan/student-plan.service.js';
import type { Response } from 'express';
import { type AppRequest, clientIp } from '../../common/http.js';
import { parseBody } from '../../common/validation.js';
import { SessionGuard } from '../auth/session.guard.js';
import { AdminGuard } from './admin.guard.js';
import { BookingsService } from '../bookings/bookings.service.js';
import { PlatformStatusService } from './platform-status.service.js';
import { AdminAnalyticsService, analyticsQuerySchema, expenseSchema } from '../analytics/admin-analytics.service.js';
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

const testLessonSchema = z.strictObject({
  tutor: z.string().trim().min(3).max(200),
  student: z.string().trim().min(3).max(200),
  startInMin: z.number().int().min(0).max(120).default(0),
});

const statusItemSchema = z.strictObject({ done: z.boolean(), note: z.string().trim().max(300).optional() });

/** Admin area. Special access: admin role + 12-hour admin session (AdminGuard); every action is logged. */
@Controller('v1/admin')
@UseGuards(SessionGuard, AdminGuard)
export class AdminController {
  constructor(
    @Inject(AdminService) private readonly admin: AdminService,
    @Inject(PlatformStatusService) private readonly platform: PlatformStatusService,
    @Inject(AdminAnalyticsService) private readonly analytics: AdminAnalyticsService,
    @Inject(BookingsService) private readonly bookingsSvc: BookingsService,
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

  /** «Аналитика»: site traffic, pages, drop-offs, funnel, retention, platform use, costs vs income for the last `days`. */
  @Get('analytics')
  analyticsReport(@Query() q: unknown, @Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    this.ctx(req, res);
    return this.analytics.report(parseBody(analyticsQuerySchema, q).days);
  }

  /** «Вживую»: who is on the site now, the last events, today's numbers. Polled every few seconds. */
  @Get('analytics/live')
  analyticsLive(@Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    this.ctx(req, res);
    return this.analytics.liveScreen();
  }

  /** A running cost of the platform (server, domain, plans…). Logged. */
  @Post('expenses')
  @HttpCode(201)
  async addExpense(@Body() body: unknown, @Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    const ctx = this.ctx(req, res);
    const row = await this.analytics.addExpense(ctx.adminId, parseBody(expenseSchema, body));
    await this.admin.log(ctx, 'expense.add', null, { id: row.id, name: row.name, amountKzt: row.amountKzt, period: row.period });
    return { id: row.id };
  }

  @Post('expenses/:id')
  @HttpCode(200)
  async updateExpense(@Param('id') id: string, @Body() body: unknown, @Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    const ctx = this.ctx(req, res);
    const row = await this.analytics.updateExpense(id, parseBody(expenseSchema, body));
    await this.admin.log(ctx, 'expense.update', null, { id, name: row.name, amountKzt: row.amountKzt, period: row.period });
    return { id: row.id };
  }

  @Delete('expenses/:id')
  @HttpCode(204)
  async deleteExpense(@Param('id') id: string, @Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    const ctx = this.ctx(req, res);
    const row = await this.analytics.deleteExpense(id);
    await this.admin.log(ctx, 'expense.delete', null, { id, name: row.name, amountKzt: row.amountKzt });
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

  /** A set of lessons recorded by hand (paid, or a gift): it opens at once and pauses by itself when it is used up or its time ends. */
  @Post('students/:id/plan')
  @HttpCode(200)
  studentPlan(@Param('id') id: string, @Body() body: unknown, @Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    return this.admin.addStudentPlan(this.ctx(req, res), id, parseBody(addPlanSchema, body));
  }

  /** Sets picked by students: «Я оплатил» first, to check in Kaspi by the code. */
  @Get('plan-orders')
  planOrders(@Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    this.ctx(req, res);
    return this.admin.listPlanOrders();
  }

  @Post('plan-orders/:id/confirm')
  @HttpCode(200)
  confirmPlanOrder(@Param('id') id: string, @Body() body: unknown, @Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    return this.admin.confirmPlanOrder(this.ctx(req, res), id, parseBody(confirmOrderSchema, body));
  }

  @Post('plan-orders/:id/reject')
  @HttpCode(200)
  rejectPlanOrder(@Param('id') id: string, @Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    return this.admin.rejectPlanOrder(this.ctx(req, res), id);
  }

  @Get('student-payments')
  studentPayments(@Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    this.ctx(req, res);
    return this.admin.listStudentPayments();
  }

  @Post('student-payments/:id/refund')
  @HttpCode(200)
  refundStudentPlan(@Param('id') id: string, @Body() body: unknown, @Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    return this.admin.refundStudentPlan(this.ctx(req, res), id, parseBody(refundSchema, body));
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
  audit(@Query('changes') changes: unknown, @Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    this.ctx(req, res);
    return this.admin.auditLog(changes === '1');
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

  /** A test video lesson between a tutor and a student, starting now (or in N minutes): skips the schedule rules. Logged. */
  @Post('test-lesson')
  @HttpCode(201)
  async testLesson(@Body() body: unknown, @Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    const ctx = this.ctx(req, res);
    const input = parseBody(testLessonSchema, body);
    const r = await this.bookingsSvc.createTestLesson(input.tutor, input.student, input.startInMin);
    await this.admin.log(ctx, 'booking.test_lesson', null, { bookingId: r.id, startInMin: input.startInMin });
    return r;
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
