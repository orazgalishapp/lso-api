import type { Request } from 'express';

export interface AuthContext {
  userId: string;
  sessionId: string;
  kind: 'user' | 'impersonation';
  /** `deleting` = waiting 30 days for deletion: only restoring, downloading data and logout are allowed. */
  userStatus: 'active' | 'deleting';
}

export type AppRequest = Request & { id: string; auth?: AuthContext };

export function clientIp(req: Request): string {
  return req.ip ?? req.socket.remoteAddress ?? 'unknown';
}

export function userAgent(req: Request): string | null {
  const ua = req.headers['user-agent'];
  return ua ? ua.slice(0, 300) : null;
}

export function acceptLang(req: Request): 'kk' | 'ru' {
  const h = String(req.headers['accept-language'] ?? '').toLowerCase();
  return h.startsWith('kk') ? 'kk' : 'ru';
}
