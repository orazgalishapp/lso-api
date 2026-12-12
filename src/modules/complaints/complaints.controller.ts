import { Body, Controller, Get, HttpCode, Inject, Param, Post, Req, UseGuards } from '@nestjs/common';
import type { AppRequest } from '../../common/http.js';
import { parseBody } from '../../common/validation.js';
import { SessionGuard } from '../auth/session.guard.js';
import { ComplaintsService, createComplaintSchema, replySchema } from './complaints.service.js';

@Controller('v1')
@UseGuards(SessionGuard)
export class ComplaintsController {
  constructor(@Inject(ComplaintsService) private readonly complaints: ComplaintsService) {}

  @Post('bookings/:id/complaints')
  @HttpCode(201)
  create(@Param('id') id: string, @Body() body: unknown, @Req() req: AppRequest) {
    return this.complaints.create(req.auth!.userId, id, parseBody(createComplaintSchema, body));
  }

  @Get('bookings/:id/complaints')
  list(@Param('id') id: string, @Req() req: AppRequest) {
    return this.complaints.listForBooking(req.auth!.userId, id);
  }

  @Post('complaints/:id/reply')
  @HttpCode(200)
  reply(@Param('id') id: string, @Body() body: unknown, @Req() req: AppRequest) {
    return this.complaints.reply(req.auth!.userId, id, parseBody(replySchema, body).text);
  }
}
