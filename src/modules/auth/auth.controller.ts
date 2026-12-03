import { Body, Controller, HttpCode, Inject, Param, Post, Req, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { acceptLang, type AppRequest, clientIp, userAgent } from '../../common/http.js';
import { parseBody } from '../../common/validation.js';
import { emailLogin, emailSignup, phoneStart, resend, resetComplete, resetStart, verifyCode } from './auth.schemas.js';
import { AuthService, type RequestMeta } from './auth.service.js';
import { SessionGuard } from './session.guard.js';

function meta(req: AppRequest): RequestMeta {
  return { ip: clientIp(req), userAgent: userAgent(req), lang: acceptLang(req) };
}

@Controller('v1/auth')
export class AuthController {
  constructor(@Inject(AuthService) private readonly auth: AuthService) {}

  @Post('phone/start')
  @HttpCode(201)
  startPhone(@Body() body: unknown, @Req() req: AppRequest) {
    const input = parseBody(phoneStart, body);
    return input.purpose === 'signup'
      ? this.auth.startPhoneSignup(input.phone, input.profile, meta(req), input.captchaToken)
      : this.auth.startPhoneLogin(input.phone, meta(req), input.captchaToken);
  }

  @Post('email/signup')
  @HttpCode(201)
  emailSignup(@Body() body: unknown, @Req() req: AppRequest) {
    const input = parseBody(emailSignup, body);
    return this.auth.startEmailSignup(input.email, input.password, input.profile, meta(req), input.captchaToken);
  }

  @Post('email/login')
  @HttpCode(200)
  emailLogin(@Body() body: unknown, @Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    const input = parseBody(emailLogin, body);
    return this.auth.loginWithEmail(input.email, input.password, meta(req), res);
  }

  @Post('challenges/:challengeId/verify')
  @HttpCode(200)
  verify(
    @Param('challengeId') challengeId: string,
    @Body() body: unknown,
    @Req() req: AppRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const input = parseBody(verifyCode, body);
    return this.auth.verify(challengeId, input.code, meta(req), res);
  }

  @Post('challenges/:challengeId/resend')
  @HttpCode(200)
  resend(@Param('challengeId') challengeId: string, @Body() body: unknown, @Req() req: AppRequest) {
    const input = parseBody(resend, body);
    return this.auth.resend(challengeId, meta(req), input?.captchaToken);
  }

  @Post('password-reset/start')
  @HttpCode(200)
  resetStart(@Body() body: unknown, @Req() req: AppRequest) {
    const input = parseBody(resetStart, body);
    return this.auth.startReset(input.contact, meta(req), input.captchaToken);
  }

  @Post('password-reset/complete')
  @HttpCode(200)
  resetComplete(@Body() body: unknown, @Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    const input = parseBody(resetComplete, body);
    return this.auth.completeReset(input.resetToken, input.newPassword, meta(req), res);
  }

  @Post('logout')
  @HttpCode(204)
  @UseGuards(SessionGuard)
  async logout(@Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(req.auth!.sessionId, res);
  }
}
