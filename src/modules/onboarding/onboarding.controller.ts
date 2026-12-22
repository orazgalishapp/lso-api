import { Body, Controller, Get, Inject, Put, Req, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import type { AppRequest } from '../../common/http.js';
import { parseBody } from '../../common/validation.js';
import { SessionGuard } from '../auth/session.guard.js';
import { languagesRequest, onboardingRequest } from './onboarding.schemas.js';
import { OnboardingService } from './onboarding.service.js';

@Controller('v1/me/onboarding')
@UseGuards(SessionGuard)
export class OnboardingController {
  constructor(@Inject(OnboardingService) private readonly onboarding: OnboardingService) {}

  @Get()
  async get(@Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'private, no-store');
    return this.onboarding.get(req.auth!.userId);
  }

  @Put()
  async save(@Body() body: unknown, @Req() req: AppRequest) {
    return this.onboarding.save(req.auth!.userId, parseBody(onboardingRequest, body));
  }
}

/** Settings → profile: the language lessons are explained in, and the languages the student speaks. */
@Controller('v1/me/languages')
@UseGuards(SessionGuard)
export class LanguagesController {
  constructor(@Inject(OnboardingService) private readonly onboarding: OnboardingService) {}

  @Get()
  get(@Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'private, no-store');
    return this.onboarding.languages(req.auth!.userId);
  }

  @Put()
  save(@Body() body: unknown, @Req() req: AppRequest) {
    return this.onboarding.saveLanguages(req.auth!.userId, parseBody(languagesRequest, body));
  }
}
