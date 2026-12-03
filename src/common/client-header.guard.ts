import { type CanActivate, type ExecutionContext, Inject, Injectable } from '@nestjs/common';
import type { AppConfig } from '../config/config.js';
import { ApiError } from './errors.js';
import type { AppRequest } from './http.js';
import { CONFIG } from './tokens.js';

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * CSRF protection: changing requests must carry X-LSO-Client: web and, when the
 * browser sends Origin, it must be ours. Webhooks are exempt (they are signed).
 */
@Injectable()
export class ClientHeaderGuard implements CanActivate {
  constructor(@Inject(CONFIG) private readonly config: AppConfig) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<AppRequest>();
    if (SAFE.has(req.method) || req.path.startsWith('/v1/webhooks/')) return true;
    if (req.headers['x-lso-client'] !== 'web') {
      throw new ApiError(403, 'client_header_missing', 'X-LSO-Client: web header is required');
    }
    const origin = req.headers.origin;
    if (origin && !this.config.ALLOWED_ORIGINS.includes(origin)) {
      throw new ApiError(403, 'forbidden', 'Origin not allowed');
    }
    return true;
  }
}
