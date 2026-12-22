import { Controller, Get, Inject, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AppRequest } from '../../common/http.js';
import { TelegramLoginService } from './telegram-login.service.js';

/** Where «Войти на урок» in the Telegram bot leads: signs the person in if Telegram vouches for them, then the room. */
@Controller('v1/telegram')
export class TelegramEnterController {
  constructor(@Inject(TelegramLoginService) private readonly login: TelegramLoginService) {}

  @Get('enter')
  async enter(@Req() req: AppRequest, @Res() res: Response) {
    const to = await this.login.enter(req, res);
    // The address carries the signed proof: keep it out of caches and out of the next page's referrer.
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.redirect(302, to);
  }
}
