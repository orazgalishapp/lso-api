import { Body, Controller, Get, Inject, Put, Req, UseGuards } from '@nestjs/common';
import type { AppRequest } from '../../common/http.js';
import { parseBody } from '../../common/validation.js';
import { SessionGuard } from '../auth/session.guard.js';
import { NotificationsService, settingsSchema } from './notifications.service.js';

/** "Which emails I get". Messages about complaints and from the admin cannot be switched off. */
@Controller('v1/me/notification-settings')
@UseGuards(SessionGuard)
export class NotificationSettingsController {
  constructor(@Inject(NotificationsService) private readonly notifications: NotificationsService) {}

  @Get()
  get(@Req() req: AppRequest) {
    return this.notifications.getSettings(req.auth!.userId);
  }

  @Put()
  put(@Body() body: unknown, @Req() req: AppRequest) {
    return this.notifications.setSettings(req.auth!.userId, parseBody(settingsSchema, body));
  }
}
