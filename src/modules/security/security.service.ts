import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, gt, sql } from 'drizzle-orm';
import type { Clock } from '../../common/clock.js';
import { CLOCK, DB } from '../../common/tokens.js';
import type { Db } from '../../infra/db/db.js';
import { securityEvents, userRoles, users } from '../../infra/db/schema.js';
import { AdminService } from '../admin/admin.service.js';
import { AuthService } from '../auth/auth.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';

const HOUR = 3_600_000;
const DAY = 86_400_000;

/** Admin actions that warrant an immediate email; impersonation is recorded but not emailed (admins do it routinely). */
const ALERT_ACTIONS: Record<string, string> = {
  'user.delete_request': 'запрос на удаление аккаунта',
  'tutor.subscription_refund': 'возврат за подписку преподавателя',
  'student.plan_refund': 'возврат за набор уроков',
  'role.grant': 'выдача роли',
  'role.revoke': 'снятие роли',
};
const RECORD_ACTIONS = new Set(['user.view_as']);

type EventType = 'admin_login' | 'admin_login_new' | 'failed_login_burst' | 'admin_sensitive' | 'new_admin' | 'digest';

/**
 * Breach detection (#12 of the security checklist). Watches for: an admin signing in from a new address, a burst of
 * failed logins, dangerous admin actions, and a brand-new admin. Warn/alert events email every admin at once (email
 * only — admin notices never go through Telegram, whose servers are abroad). A daily job sums the last 24h.
 *
 * Every hook is fire-and-forget and wrapped in `safe()`, so detection never slows or breaks a login or an admin action.
 */
@Injectable()
export class SecurityService {
  private readonly log = new Logger('Security');

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(AuthService) auth: AuthService,
    @Inject(AdminService) admin: AdminService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
  ) {
    auth.onStaffLogin = (e) => this.safe(() => this.onStaffLogin(e));
    auth.onLoginLockout = (e) => this.safe(() => this.onLoginLockout(e));
    admin.onAdminAction = (e) => this.safe(() => this.onAdminAction(e));
  }

  private safe(fn: () => Promise<unknown>) {
    fn().catch((err) => this.log.error(`hook failed: ${(err as Error).message}`));
  }

  private async record(type: EventType, severity: 'info' | 'warn' | 'alert', userId: string | null, ip: string | null, details: Record<string, unknown> = {}) {
    await this.db.insert(securityEvents).values({ type, severity, userId, ip, details });
  }

  private async name(userId: string): Promise<string> {
    const [u] = await this.db.select({ n: users.displayName }).from(users).where(eq(users.id, userId));
    return u?.n ?? userId;
  }

  /** An admin or methodist signed in: record it, and if the address is new (and not their very first login), alert. */
  private async onStaffLogin(e: { userId: string; roles: string[]; ip: string; userAgent: string | null }) {
    const prior = await this.db.select({ ip: securityEvents.ip }).from(securityEvents).where(and(eq(securityEvents.userId, e.userId), eq(securityEvents.type, 'admin_login')));
    const known = new Set(prior.map((r) => r.ip));
    await this.record('admin_login', 'info', e.userId, e.ip, { roles: e.roles, userAgent: e.userAgent });
    if (prior.length > 0 && e.ip && !known.has(e.ip)) {
      await this.record('admin_login_new', 'warn', e.userId, e.ip, { userAgent: e.userAgent });
      const who = await this.name(e.userId);
      await this.notifications.securityAlert(`login_new:${e.userId}:${e.ip}`, {
        summary: `новый вход администратора (${who})`,
        detail: `Вход в аккаунт администратора «${who}» с нового адреса ${e.ip}${e.userAgent ? ` (${e.userAgent})` : ''}. Прежде входов с этого адреса не было.`,
      });
    }
  }

  /** A login was refused for too many attempts — someone may be guessing a password. One email per account per hour. */
  private async onLoginLockout(e: { emailHmac: string; ip: string }) {
    const since = new Date(this.clock.now().getTime() - HOUR);
    const [recent] = await this.db
      .select({ id: securityEvents.id })
      .from(securityEvents)
      .where(and(eq(securityEvents.type, 'failed_login_burst'), gt(securityEvents.createdAt, since), sql`${securityEvents.details}->>'emailHmac' = ${e.emailHmac}`))
      .limit(1);
    if (recent) return;
    await this.record('failed_login_burst', 'warn', null, e.ip, { emailHmac: e.emailHmac });
    const hour = new Date(this.clock.now()).toISOString().slice(0, 13);
    await this.notifications.securityAlert(`burst:${e.emailHmac}:${hour}`, {
      summary: 'много неудачных попыток входа',
      detail: `В один аккаунт много раз подряд не смогли войти${e.ip ? ` (адрес ${e.ip})` : ''}, вход в него временно заблокирован. Если это были не вы — возможно, подбирают пароль.`,
    });
  }

  /** A logged admin action: record the dangerous ones, email on the most sensitive. */
  private async onAdminAction(e: { action: string; adminId: string | null; targetUserId: string | null; ip: string | null; details?: Record<string, unknown> }) {
    const alertName = ALERT_ACTIONS[e.action];
    if (!alertName && !RECORD_ACTIONS.has(e.action)) return;
    await this.record('admin_sensitive', alertName ? 'warn' : 'info', e.adminId, e.ip, { action: e.action, targetUserId: e.targetUserId });
    if (!alertName) return;
    const who = e.adminId ? await this.name(e.adminId) : 'аноним / сервер (CLI)';
    const hour = new Date(this.clock.now()).toISOString().slice(0, 13);
    await this.notifications.securityAlert(`action:${e.action}:${e.adminId ?? 'cli'}:${e.targetUserId ?? '-'}:${hour}`, {
      summary: `важное действие администратора: ${alertName}`,
      detail: `Администратор «${who}» выполнил действие «${alertName}»${e.targetUserId ? ` над пользователем ${e.targetUserId}` : ''}. Если это были не вы — аккаунт администратора мог быть взломан.`,
    });
  }

  /** Once a day (idempotent): alert on any brand-new admin, then email a one-line summary if anything notable happened. */
  async dailyDigest() {
    const now = this.clock.now();
    const dayKey = new Date(now.getTime() + 5 * HOUR).toISOString().slice(0, 10); // Almaty day
    const [marker] = await this.db
      .select({ id: securityEvents.id })
      .from(securityEvents)
      .where(and(eq(securityEvents.type, 'digest'), sql`${securityEvents.details}->>'day' = ${dayKey}`))
      .limit(1);
    if (marker) return { sent: false, day: dayKey };

    const since = new Date(now.getTime() - DAY);
    const events = await this.db.select({ type: securityEvents.type, severity: securityEvents.severity }).from(securityEvents).where(gt(securityEvents.createdAt, since));
    const notable = events.filter((e) => e.severity !== 'info');

    const newAdmins = await this.db
      .select({ id: users.id, name: users.displayName })
      .from(userRoles)
      .innerJoin(users, eq(users.id, userRoles.userId))
      .where(and(eq(userRoles.role, 'admin'), gt(users.createdAt, since)));
    for (const a of newAdmins) {
      await this.record('new_admin', 'alert', a.id, null, { name: a.name });
      await this.notifications.securityAlert(`new_admin:${a.id}`, {
        summary: 'появился новый администратор',
        detail: `Аккаунт «${a.name}» получил роль администратора за последние сутки. Если вы никого не назначали — это тревожный знак.`,
      });
    }

    if (notable.length > 0) {
      const by = new Map<string, number>();
      for (const e of notable) by.set(e.type, (by.get(e.type) ?? 0) + 1);
      const ru: Record<string, string> = { admin_login_new: 'необычных входов админа', failed_login_burst: 'всплесков неудачных входов', admin_sensitive: 'важных действий', new_admin: 'новых админов' };
      const parts = [...by].map(([t, n]) => `${n} ${ru[t] ?? t}`).join(', ');
      await this.notifications.securityAlert(`digest:${dayKey}`, { summary: 'сводка безопасности за сутки', detail: `За последние сутки: ${parts}. Подробности — в журнале действий администратора.` });
    }

    await this.record('digest', 'info', null, null, { day: dayKey, events: events.length, notable: notable.length, newAdmins: newAdmins.length });
    return { sent: notable.length > 0 || newAdmins.length > 0, day: dayKey, events: events.length, notable: notable.length, newAdmins: newAdmins.length };
  }
}
