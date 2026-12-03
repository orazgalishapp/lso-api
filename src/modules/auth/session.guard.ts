import { type CanActivate, type ExecutionContext, Inject, Injectable } from '@nestjs/common';
import type { Response } from 'express';
import { ApiError } from '../../common/errors.js';
import type { AppRequest } from '../../common/http.js';
import { SESSION_COOKIE, SessionService } from './session.service.js';

/** While an account waits for deletion, the user may only see it, restore it, download data or log out. */
const ALLOWED_WHILE_DELETING = new Set([
  'GET /v1/me',
  'POST /v1/me/deletion/cancel',
  'POST /v1/me/data-export',
  'POST /v1/auth/logout',
]);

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
    if (auth.userStatus === 'deleting' && !ALLOWED_WHILE_DELETING.has(`${req.method} ${req.path}`)) {
      throw new ApiError(403, 'forbidden', 'Account is waiting for deletion');
    }
    req.auth = auth;
    return true;
  }
}
