import { type CanActivate, type ExecutionContext, Inject, Injectable } from '@nestjs/common';
import type { Response } from 'express';
import { ApiError } from '../../common/errors.js';
import type { AppRequest } from '../../common/http.js';
import { SESSION_COOKIE, SessionService } from './session.service.js';

/** Requires a valid session; puts it on req.auth. Impersonation sessions are read-only. */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(@Inject(SessionService) private readonly sessions: SessionService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp();
    const req = http.getRequest<AppRequest>();
    const auth = await this.sessions.resolve(req.cookies?.[SESSION_COOKIE], http.getResponse<Response>());
    if (!auth) throw new ApiError(401, 'unauthenticated', 'Not signed in');
    if (auth.kind === 'impersonation' && !['GET', 'HEAD'].includes(req.method) && req.path !== '/v1/auth/logout') {
      throw new ApiError(403, 'forbidden', 'Read-only session');
    }
    req.auth = auth;
    return true;
  }
}
