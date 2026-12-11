import { type CanActivate, type ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { ApiError } from '../../common/errors.js';
import type { AppRequest } from '../../common/http.js';
import { DB } from '../../common/tokens.js';
import type { Db } from '../../infra/db/db.js';
import { authSessions, userRoles } from '../../infra/db/schema.js';

/**
 * The admin area's special access (runs after SessionGuard):
 * 1. the account has the `admin` role — otherwise 404, so the admin area does not show that it exists;
 * 2. the session is a short staff session (12 hours, given at sign-in to admins). A long ordinary session from before
 *    the role was granted is refused with `reauth_required`: log out and log in again;
 * 3. no impersonation sessions.
 * Every action is written to admin_audit_log by AdminService.
 */
@Injectable()
export class AdminGuard implements CanActivate {
  constructor(@Inject(DB) private readonly db: Db) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AppRequest>();
    const auth = req.auth;
    if (!auth || auth.kind !== 'user') throw new ApiError(404, 'not_found', 'Not found');
    const [role] = await this.db
      .select()
      .from(userRoles)
      .where(and(eq(userRoles.userId, auth.userId), eq(userRoles.role, 'admin')));
    if (!role) throw new ApiError(404, 'not_found', 'Not found');
    const [s] = await this.db.select().from(authSessions).where(eq(authSessions.id, auth.sessionId));
    // Staff sessions have no sliding part: their absolute end equals their end.
    if (!s || s.absoluteExpiresAt.getTime() !== s.expiresAt.getTime()) {
      throw new ApiError(403, 'reauth_required', 'Log in again to open the admin area', { reason: 'admin_session_required' });
    }
    return true;
  }
}
