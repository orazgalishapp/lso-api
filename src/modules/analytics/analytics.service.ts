import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import type { Clock } from '../../common/clock.js';
import { RateLimitService } from '../../common/rate-limit.service.js';
import { CLOCK, DB } from '../../common/tokens.js';
import { RULES } from '../../config/config.js';
import type { Db } from '../../infra/db/db.js';
import { siteEvents } from '../../infra/db/schema.js';

const short = (max: number) => z.string().trim().max(max).optional();

export const eventsSchema = z.strictObject({
  visitorId: z.uuid(),
  sessionId: z.uuid(),
  screenW: z.number().int().min(0).max(10_000).optional(),
  /** Full referrer URL of the first page of the visit; only its host is kept. */
  referrer: short(500),
  utmSource: short(100),
  utmMedium: short(100),
  utmCampaign: short(100),
  events: z
    .array(
      z.strictObject({
        type: z.enum(['view', 'leave', 'click']),
        /** Page path as the browser shows it (with /ru or /kk); the query is dropped here. */
        path: z.string().max(500),
        /** How long ago it happened, ms (events are sent in batches). */
        ago: z.number().int().min(0).max(3_600_000).default(0),
        durationMs: z.number().int().min(0).max(86_400_000).optional(),
        scrollPct: z.number().int().min(0).max(100).optional(),
        label: short(200),
        target: short(500),
      }),
    )
    .min(1)
    .max(RULES.analytics.maxBatch),
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** "/ru/tutors/0b6f…?x=1" → { path: "/tutors/:id", lang: "ru" }. Ids and numbers become :id so pages group. */
export function normalizePath(raw: string): { path: string; lang: string | null } {
  let p = raw.split(/[?#]/)[0] || '/';
  try {
    p = decodeURI(p);
  } catch {
    /* keep as is */
  }
  const parts = p.split('/').filter(Boolean);
  let lang: string | null = null;
  if (parts[0] === 'ru' || parts[0] === 'kk') lang = parts.shift()!;
  const norm = parts.map((s) => (UUID.test(s) || /^\d+$/.test(s) || /^L-\d+$/.test(s) ? ':id' : s.slice(0, 60)));
  return { path: ('/' + norm.join('/')).slice(0, 200), lang };
}

export function hostOf(url: string | undefined, ownHosts: string[]): string | null {
  if (!url) return null;
  try {
    const h = new URL(url).hostname.replace(/^www\./, '').toLowerCase();
    return !h || ownHosts.includes(h) ? null : h.slice(0, 100);
  } catch {
    return null;
  }
}

/** Rough device, browser and OS from the user agent (no fingerprinting, only these three words are kept). */
export function parseAgent(ua: string | null, screenW?: number) {
  const s = ua ?? '';
  const os = /iPhone|iPad|iPod/.test(s) ? 'iOS' : /Android/.test(s) ? 'Android' : /Windows/.test(s) ? 'Windows' : /Mac OS X|Macintosh/.test(s) ? 'macOS' : /CrOS/.test(s) ? 'ChromeOS' : /Linux/.test(s) ? 'Linux' : 'Другое';
  const browser = /YaBrowser/.test(s)
    ? 'Яндекс'
    : /Edg\//.test(s)
      ? 'Edge'
      : /OPR\/|Opera/.test(s)
        ? 'Opera'
        : /SamsungBrowser/.test(s)
          ? 'Samsung'
          : /Firefox|FxiOS/.test(s)
            ? 'Firefox'
            : /Chrome|CriOS/.test(s)
              ? 'Chrome'
              : /Safari/.test(s)
                ? 'Safari'
                : 'Другой';
  const tablet = /iPad|Tablet/.test(s) || (/Android/.test(s) && !/Mobile/.test(s));
  const mobile = !tablet && /Mobi|iPhone|Android/.test(s);
  const device = tablet ? 'tablet' : mobile ? 'mobile' : screenW && screenW < 768 ? 'mobile' : 'desktop';
  return { device, browser, os };
}

/** Takes page views, leaves and clicks from the site and writes them to site_events. */
@Injectable()
export class AnalyticsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(RateLimitService) private readonly limits: RateLimitService,
  ) {}

  async collect(input: z.output<typeof eventsSchema>, meta: { ip: string; userAgent: string | null; userId: string | null; ownHosts: string[] }) {
    const L = RULES.analytics;
    await this.limits.hit([
      { key: `an:v:${input.visitorId}`, max: L.perVisitorPerHour, windowSec: 3600 },
      { key: `an:ip:${meta.ip}`, max: L.perIpPerHour, windowSec: 3600 },
    ]);
    const now = this.clock.now().getTime();
    const agent = parseAgent(meta.userAgent, input.screenW);
    // Where the visit came from belongs to its first page view only.
    const firstView = input.events.findIndex((e) => e.type === 'view');
    const rows = input.events
      .map((e, i) => {
        const { path, lang } = normalizePath(e.path);
        if (path.startsWith('/admin')) return null; // the admin's own clicks are not site traffic
        const first = i === firstView;
        return {
          visitorId: input.visitorId,
          sessionId: input.sessionId,
          userId: meta.userId,
          type: e.type,
          path,
          lang,
          referrer: first ? hostOf(input.referrer, meta.ownHosts) : null,
          utmSource: first ? (input.utmSource ?? null) : null,
          utmMedium: first ? (input.utmMedium ?? null) : null,
          utmCampaign: first ? (input.utmCampaign ?? null) : null,
          device: agent.device,
          browser: agent.browser,
          os: agent.os,
          screenW: input.screenW ?? null,
          durationMs: e.type === 'leave' ? (e.durationMs ?? null) : null,
          scrollPct: e.type === 'leave' ? (e.scrollPct ?? null) : null,
          label: e.type === 'click' ? (e.label?.replace(/\s+/g, ' ').slice(0, 60) ?? null) : null,
          target: e.type === 'click' && e.target ? normalizePath(e.target.startsWith('http') ? safePath(e.target) : e.target).path : null,
          createdAt: new Date(now - e.ago),
        };
      })
      .filter((r): r is NonNullable<typeof r> => r !== null);
    if (rows.length) await this.db.insert(siteEvents).values(rows);
  }
}

function safePath(url: string): string {
  try {
    const u = new URL(url);
    return u.hostname.endsWith('uilearn.kz') || u.hostname === 'localhost' ? u.pathname : `/external/${u.hostname}`;
  } catch {
    return '/';
  }
}
