import { Inject, Injectable } from '@nestjs/common';
import { desc, eq, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import type { Clock } from '../../common/clock.js';
import { ApiError } from '../../common/errors.js';
import { CLOCK, DB } from '../../common/tokens.js';
import { RULES } from '../../config/config.js';
import type { Db } from '../../infra/db/db.js';
import { platformExpenses } from '../../infra/db/schema.js';

const DAY = 86_400_000;
/** Almaty is UTC+5 all year. */
const TZ = sql.raw(`interval '5 hours'`);

export const analyticsQuerySchema = z.strictObject({
  days: z.coerce.number().int().min(1).max(365).default(30),
});

const CATEGORIES = ['server', 'domain', 'ai', 'voice', 'email', 'sms', 'video', 'design', 'legal', 'marketing', 'other'] as const;
export const expenseSchema = z.strictObject({
  name: z.string().trim().min(2).max(120),
  category: z.enum(CATEGORIES),
  amountKzt: z.number().int().min(0).max(100_000_000),
  period: z.enum(['monthly', 'yearly', 'once']),
  startsOn: z.iso.date(),
  endsOn: z.iso.date().nullable().optional(),
  note: z.string().trim().max(300).optional(),
});

type Row = Record<string, unknown>;
const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
const round = (v: number, d = 1) => Math.round(v * 10 ** d) / 10 ** d;
const pct = (a: number, b: number) => (b > 0 ? round((a / b) * 100) : 0);

/**
 * Admin «Аналитика»: everything about the site and the platform for a chosen period — traffic, pages, where people
 * leave, clicks, sources, devices, the path from first visit to a paid lesson, retention, learning activity and
 * running costs against income. Staff (admins) are left out of site traffic.
 */
@Injectable()
export class AdminAnalyticsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private async q<T extends Row = Row>(query: SQL): Promise<T[]> {
    return (await this.db.execute(query)).rows as T[];
  }

  async report(days: number) {
    const now = this.clock.now();
    // A minute ahead so events written this very moment are in.
    const to = new Date(now.getTime() + 60_000);
    const from = new Date(now.getTime() - days * DAY);
    const prevFrom = new Date(from.getTime() - days * DAY);

    const [traffic, prevTraffic, live, daily, pages, transitions, clicks, sources, audience, heatmap, sessions, people, funnel, tutorFunnel, retention, platform, expenses, campaigns] =
      await Promise.all([
        this.traffic(from, to),
        this.traffic(prevFrom, from),
        this.liveCount(now),
        this.daily(from, to),
        this.pages(from, to),
        this.transitions(from, to),
        this.clicks(from, to),
        this.sources(from, to),
        this.audience(from, to),
        this.heatmap(from, to),
        this.recentSessions(from, to),
        this.people(from, to),
        this.funnel(from, to),
        this.tutorFunnel(from, to),
        this.retention(now),
        this.platform(from, to),
        this.expenses(from, to, days),
        this.campaigns(from, to),
      ]);

    return {
      period: { days, from: from.toISOString(), to: now.toISOString() },
      generatedAt: now.toISOString(),
      traffic: { ...traffic, live, previous: prevTraffic },
      daily,
      pages,
      transitions,
      clicks,
      sources,
      campaigns,
      audience,
      heatmap,
      sessions,
      people,
      funnel,
      tutorFunnel,
      retention,
      platform,
      expenses,
      keepDays: RULES.retention.siteEventsDays,
    };
  }

  // ---------------------------------------------------------------- site

  /** Events in the period, without admins. */
  private ev(from: Date, to: Date) {
    return sql`select * from site_events e where e.created_at >= ${from} and e.created_at < ${to}
      and (e.user_id is null or e.user_id not in (select user_id from user_roles where role = 'admin'))`;
  }

  /** One row per visit. */
  private sess(from: Date, to: Date) {
    return sql`select session_id,
        min(visitor_id::text) as visitor_id,
        max(user_id::text) as user_id,
        min(created_at) as started,
        max(created_at) as ended,
        count(*) filter (where type = 'view') as views,
        count(*) filter (where type = 'click') as clicks,
        coalesce(sum(duration_ms) filter (where type = 'leave'), 0) as active_ms,
        (array_agg(path order by created_at) filter (where type = 'view'))[1] as entry,
        (array_agg(path order by created_at desc) filter (where type = 'view'))[1] as exit,
        max(referrer) as referrer, max(utm_source) as utm_source, max(utm_campaign) as utm_campaign,
        max(device) as device, max(browser) as browser, max(os) as os, max(lang) as lang
      from (${this.ev(from, to)}) ev group by session_id`;
  }

  /** Visit length: time with the tab visible, or first-to-last event if longer. */
  private static readonly DUR = sql.raw(`greatest(extract(epoch from (ended - started)) * 1000, active_ms)`);

  private async traffic(from: Date, to: Date) {
    const [r] = await this.q(sql`with s as (${this.sess(from, to)})
      select count(*) as sessions,
        count(distinct visitor_id) as visitors,
        count(distinct user_id) as signed_in,
        coalesce(sum(views), 0) as views,
        coalesce(sum(clicks), 0) as clicks,
        coalesce(avg(${AdminAnalyticsService.DUR}), 0) as avg_ms,
        coalesce(percentile_cont(0.5) within group (order by ${AdminAnalyticsService.DUR}), 0) as median_ms,
        coalesce(sum(${AdminAnalyticsService.DUR}), 0) as total_ms,
        count(*) filter (where views <= 1) as bounces,
        coalesce(avg(views), 0) as views_per_session,
        count(distinct visitor_id) filter (where visitor_id in (
          select visitor_id::text from site_events where created_at < ${from})) as returning
      from s`);
    const sessions = num(r?.sessions);
    const visitors = num(r?.visitors);
    return {
      visitors,
      newVisitors: visitors - num(r?.returning),
      returningVisitors: num(r?.returning),
      signedInVisitors: num(r?.signed_in),
      sessions,
      pageViews: num(r?.views),
      clicks: num(r?.clicks),
      avgSessionSec: Math.round(num(r?.avg_ms) / 1000),
      medianSessionSec: Math.round(num(r?.median_ms) / 1000),
      totalHours: round(num(r?.total_ms) / 3_600_000),
      bounceRatePct: pct(num(r?.bounces), sessions),
      pagesPerSession: round(num(r?.views_per_session)),
    };
  }

  private async liveCount(now: Date) {
    const [r] = await this.q(sql`select count(distinct session_id) as n from site_events where created_at > ${new Date(now.getTime() - 5 * 60_000)}`);
    return num(r?.n);
  }

  private async daily(from: Date, to: Date) {
    const rows = await this.q(sql`with s as (${this.sess(from, to)})
      select to_char(date_trunc('day', started + ${TZ}), 'YYYY-MM-DD') as day,
        count(*) as sessions, count(distinct visitor_id) as visitors, sum(views) as views,
        coalesce(avg(${AdminAnalyticsService.DUR}), 0) as avg_ms,
        count(*) filter (where views <= 1) as bounces
      from s group by 1 order by 1`);
    const signups = await this.q(sql`select to_char(date_trunc('day', created_at + ${TZ}), 'YYYY-MM-DD') as day, count(*) as n
      from users where created_at >= ${from} and created_at < ${to} group by 1`);
    const su = new Map(signups.map((r) => [String(r.day), num(r.n)]));
    const byDay = new Map(rows.map((r) => [String(r.day), r]));
    const out: { day: string; visitors: number; sessions: number; pageViews: number; avgSessionSec: number; bounceRatePct: number; signups: number }[] = [];
    const lastDay = new Date(to.getTime() - 60_000 + 5 * 3_600_000).toISOString().slice(0, 10);
    for (let t = from.getTime(); ; t += DAY) {
      const day = new Date(t + 5 * 3_600_000).toISOString().slice(0, 10);
      if (day > lastDay) break;
      if (out.at(-1)?.day === day) continue;
      const r = byDay.get(day);
      out.push({
        day,
        visitors: num(r?.visitors),
        sessions: num(r?.sessions),
        pageViews: num(r?.views),
        avgSessionSec: Math.round(num(r?.avg_ms) / 1000),
        bounceRatePct: pct(num(r?.bounces), num(r?.sessions)),
        signups: su.get(day) ?? 0,
      });
    }
    return out;
  }

  /** Every page: views, people, time on it, scroll, how many visits start and end there. */
  private async pages(from: Date, to: Date) {
    const rows = await this.q(sql`with ev as (${this.ev(from, to)}), s as (${this.sess(from, to)}),
      v as (select path, count(*) as views, count(distinct visitor_id) as visitors from ev where type = 'view' group by path),
      l as (select path, avg(duration_ms) as avg_ms, percentile_cont(0.5) within group (order by duration_ms) as median_ms,
              avg(scroll_pct) as scroll, count(*) filter (where scroll_pct >= 90) as read_to_end, count(*) as leaves
            from ev where type = 'leave' group by path),
      c as (select path, count(*) as clicks from ev where type = 'click' group by path),
      en as (select entry as path, count(*) as entries, count(*) filter (where views <= 1) as bounces from s group by entry),
      ex as (select exit as path, count(*) as exits from s group by exit)
      select v.path, v.views, v.visitors, coalesce(l.avg_ms, 0) as avg_ms, coalesce(l.median_ms, 0) as median_ms,
        coalesce(l.scroll, 0) as scroll, coalesce(l.read_to_end, 0) as read_to_end, coalesce(l.leaves, 0) as leaves,
        coalesce(c.clicks, 0) as clicks, coalesce(en.entries, 0) as entries, coalesce(en.bounces, 0) as bounces, coalesce(ex.exits, 0) as exits
      from v left join l using (path) left join c using (path) left join en using (path) left join ex using (path)
      order by v.views desc limit 200`);
    return rows.map((r) => ({
      path: String(r.path),
      views: num(r.views),
      visitors: num(r.visitors),
      avgTimeSec: Math.round(num(r.avg_ms) / 1000),
      medianTimeSec: Math.round(num(r.median_ms) / 1000),
      avgScrollPct: Math.round(num(r.scroll)),
      readToEndPct: pct(num(r.read_to_end), num(r.leaves)),
      clicks: num(r.clicks),
      entries: num(r.entries),
      exits: num(r.exits),
      exitRatePct: pct(num(r.exits), num(r.views)),
      bounceRatePct: pct(num(r.bounces), num(r.entries)),
    }));
  }

  /** Where people go next from each page (and how many leave the site there). */
  private async transitions(from: Date, to: Date) {
    const rows = await this.q(sql`with v as (
        select session_id, path, lead(path) over (partition by session_id order by created_at) as next
        from (${this.ev(from, to)}) ev where type = 'view')
      select path as "from", coalesce(next, '') as "to", count(*) as n from v
      where next is null or next <> path group by 1, 2 order by n desc limit 150`);
    return rows.map((r) => ({ from: String(r.from), to: String(r.to), count: num(r.n) }));
  }

  private async clicks(from: Date, to: Date) {
    const rows = await this.q(sql`select path, coalesce(label, '') as label, coalesce(target, '') as target,
        count(*) as n, count(distinct visitor_id) as visitors
      from (${this.ev(from, to)}) ev where type = 'click' group by 1, 2, 3 order by n desc limit 150`);
    return rows.map((r) => ({ path: String(r.path), label: String(r.label), target: String(r.target), count: num(r.n), visitors: num(r.visitors) }));
  }

  private async sources(from: Date, to: Date) {
    const rows = await this.q(sql`with s as (${this.sess(from, to)})
      select coalesce(utm_source, referrer, '') as source, coalesce(utm_campaign, '') as campaign,
        count(*) as sessions, count(distinct visitor_id) as visitors, count(distinct user_id) as signed_in,
        coalesce(avg(${AdminAnalyticsService.DUR}), 0) as avg_ms, count(*) filter (where views <= 1) as bounces
      from s group by 1, 2 order by sessions desc limit 50`);
    return rows.map((r) => ({
      source: String(r.source),
      campaign: String(r.campaign),
      sessions: num(r.sessions),
      visitors: num(r.visitors),
      signedIn: num(r.signed_in),
      avgSessionSec: Math.round(num(r.avg_ms) / 1000),
      bounceRatePct: pct(num(r.bounces), num(r.sessions)),
    }));
  }

  private async audience(from: Date, to: Date) {
    const by = async (col: string) => {
      const rows = await this.q(sql`with s as (${this.sess(from, to)})
        select coalesce(${sql.raw(col)}, '') as k, count(*) as n, coalesce(avg(${AdminAnalyticsService.DUR}), 0) as avg_ms from s group by 1 order by n desc limit 20`);
      return rows.map((r) => ({ key: String(r.k), sessions: num(r.n), avgSessionSec: Math.round(num(r.avg_ms) / 1000) }));
    };
    const screens = await this.q(sql`select case when screen_w is null then '' when screen_w < 400 then '< 400'
        when screen_w < 768 then '400–767' when screen_w < 1024 then '768–1023' when screen_w < 1440 then '1024–1439' else '1440+' end as k,
        count(distinct session_id) as n from (${this.ev(from, to)}) ev group by 1 order by n desc`);
    const [devices, browsers, os, langs] = await Promise.all([by('device'), by('browser'), by('os'), by('lang')]);
    return { devices, browsers, os, langs, screens: screens.map((r) => ({ key: String(r.k), sessions: num(r.n), avgSessionSec: 0 })) };
  }

  /** Page views by weekday (1 = Monday) and hour, Almaty time. */
  private async heatmap(from: Date, to: Date) {
    const rows = await this.q(sql`select extract(isodow from created_at + ${TZ}) as d, extract(hour from created_at + ${TZ}) as h, count(*) as n
      from (${this.ev(from, to)}) ev where type = 'view' group by 1, 2`);
    return rows.map((r) => ({ weekday: num(r.d), hour: num(r.h), views: num(r.n) }));
  }

  /** The latest 100 visits, with the pages in order. */
  private async recentSessions(from: Date, to: Date) {
    const rows = await this.q(sql`with s as (${this.sess(from, to)}),
      last as (select * from s order by started desc limit 100)
      select last.*, ${AdminAnalyticsService.DUR} as dur_ms, u.display_name,
        (select string_agg(path, ' → ' order by created_at) from (select path, created_at from site_events
          where session_id = last.session_id and type = 'view' order by created_at limit 30) p) as journey
      from last left join users u on u.id::text = last.user_id order by started desc`);
    return rows.map((r) => ({
      id: String(r.session_id),
      startedAt: new Date(String(r.started)).toISOString(),
      durationSec: Math.round(num(r.dur_ms) / 1000),
      pageViews: num(r.views),
      clicks: num(r.clicks),
      entry: String(r.entry ?? ''),
      exit: String(r.exit ?? ''),
      journey: String(r.journey ?? ''),
      source: String(r.utm_source ?? r.referrer ?? ''),
      device: String(r.device ?? ''),
      browser: String(r.browser ?? ''),
      os: String(r.os ?? ''),
      lang: String(r.lang ?? ''),
      user: r.user_id ? { id: String(r.user_id), displayName: String(r.display_name ?? '') } : null,
    }));
  }

  /** Signed-in people: how long they stayed on the site and learned in the period. */
  private async people(from: Date, to: Date) {
    const fromDay = new Date(from.getTime() + 5 * 3_600_000).toISOString().slice(0, 10);
    const rows = await this.q(sql`with s as (${this.sess(from, to)}),
      site as (select user_id, count(*) as sessions, sum(views) as views, sum(${AdminAnalyticsService.DUR}) as ms, max(ended) as last_seen
        from s where user_id is not null group by user_id),
      learn as (select user_id::text as user_id, sum(minutes) as minutes, sum(activities) as activities
        from daily_activity where day >= ${fromDay} group by user_id)
      select coalesce(site.user_id, learn.user_id) as user_id, u.display_name,
        (select string_agg(role, ',') from user_roles r where r.user_id = u.id) as roles,
        coalesce(site.sessions, 0) as sessions, coalesce(site.views, 0) as views, coalesce(site.ms, 0) as ms, site.last_seen,
        coalesce(learn.minutes, 0) as minutes, coalesce(learn.activities, 0) as activities
      from site full join learn using (user_id) join users u on u.id::text = coalesce(site.user_id, learn.user_id)
      where u.id not in (select user_id from user_roles where role = 'admin')
      order by coalesce(site.ms, 0) + coalesce(learn.minutes, 0) * 60000 desc limit 100`);
    return rows.map((r) => ({
      user: { id: String(r.user_id), displayName: String(r.display_name ?? '') },
      roles: String(r.roles ?? '').split(',').filter(Boolean),
      sessions: num(r.sessions),
      pageViews: num(r.views),
      siteMinutes: Math.round(num(r.ms) / 60_000),
      learningMinutes: num(r.minutes),
      activities: num(r.activities),
      lastSeenAt: r.last_seen ? new Date(String(r.last_seen)).toISOString() : null,
    }));
  }

  // ---------------------------------------------------------------- marketing: what each source brings

  /**
   * For each source / campaign: visitors in the period, and the people who signed up in the period and came first
   * from there — how many filled the questionnaire, booked, had and paid a lesson. A person is traced back through
   * the browser they signed in on: its very first page view carries the referrer and utm tags.
   */
  private async campaigns(from: Date, to: Date) {
    const rows = await this.q(sql`with
      first_view as (
        select distinct on (visitor_id) visitor_id, coalesce(utm_source, referrer, '') as source, coalesce(utm_campaign, '') as campaign,
          coalesce(utm_medium, '') as medium
        from site_events where type = 'view' order by visitor_id, created_at),
      person as (
        select distinct on (e.user_id) e.user_id, f.source, f.campaign, f.medium
        from (select distinct user_id, visitor_id from site_events where user_id is not null) e
        join first_view f on f.visitor_id = e.visitor_id
        join (select visitor_id, min(created_at) as first_at from site_events group by visitor_id) v on v.visitor_id = e.visitor_id
        order by e.user_id, v.first_at),
      n as (
        select u.id, coalesce(p.source, '?') as source, coalesce(p.campaign, '') as campaign, coalesce(p.medium, '') as medium from users u
        left join person p on p.user_id = u.id
        where u.created_at >= ${from} and u.created_at < ${to} and u.status <> 'deleted'
          and u.id not in (select user_id from user_roles where role in ('admin', 'tutor'))),
      people as (
        select source, campaign, medium, count(*) as signups,
          count(*) filter (where exists (select 1 from student_profiles sp where sp.user_id = n.id and sp.onboarding_completed_at is not null)) as onboarded,
          count(*) filter (where exists (select 1 from bookings b where b.student_id = n.id)) as booked,
          count(*) filter (where exists (select 1 from bookings b where b.student_id = n.id and b.status = 'completed')) as completed,
          count(*) filter (where exists (select 1 from bookings b where b.student_id = n.id and b.student_paid_at is not null)) as paid
        from n group by 1, 2, 3),
      visits as (
        select f.source, f.campaign, f.medium, count(distinct ev.visitor_id) as visitors
        from (${this.ev(from, to)}) ev join first_view f on f.visitor_id = ev.visitor_id group by 1, 2, 3)
      select coalesce(v.source, p.source) as source, coalesce(v.campaign, p.campaign) as campaign, coalesce(v.medium, p.medium) as medium,
        coalesce(v.visitors, 0) as visitors, coalesce(p.signups, 0) as signups, coalesce(p.onboarded, 0) as onboarded,
        coalesce(p.booked, 0) as booked, coalesce(p.completed, 0) as completed, coalesce(p.paid, 0) as paid
      from visits v full join people p on p.source = v.source and p.campaign = v.campaign and p.medium = v.medium
      order by signups desc, visitors desc limit 100`);
    return rows.map((r) => {
      const visitors = num(r.visitors);
      const signups = num(r.signups);
      return {
        source: String(r.source),
        medium: String(r.medium),
        campaign: String(r.campaign),
        visitors,
        signups,
        onboarded: num(r.onboarded),
        booked: num(r.booked),
        completed: num(r.completed),
        paid: num(r.paid),
        signupRatePct: pct(signups, visitors),
        paidRatePct: pct(num(r.paid), signups),
      };
    });
  }

  // ---------------------------------------------------------------- live screen

  /** Who is on the site this minute, what just happened, and today so far. Polled every few seconds. */
  async liveScreen() {
    const now = this.clock.now();
    const ahead = new Date(now.getTime() + 60_000);
    const fiveMin = new Date(now.getTime() - 5 * 60_000);
    const dayAgo = new Date(now.getTime() - DAY);
    const local = new Date(now.getTime() + 5 * 3_600_000);
    const todayStart = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - 5 * 3_600_000);
    const halfHour = new Date(now.getTime() - 30 * 60_000);

    const [online, feed, joins, minutes, today] = await Promise.all([
      this.q(sql`with ev as (${this.ev(dayAgo, ahead)}),
        active as (select session_id from ev group by session_id having max(created_at) > ${fiveMin})
        select ev.session_id, max(ev.created_at) as last_at, min(ev.created_at) as started,
          count(*) filter (where ev.type = 'view') as views,
          (array_agg(ev.path order by ev.created_at desc) filter (where ev.type = 'view'))[1] as page,
          max(ev.device) as device, max(ev.os) as os, max(ev.browser) as browser, max(ev.lang) as lang,
          max(coalesce(ev.utm_source, ev.referrer)) as source, max(ev.user_id::text) as user_id, max(u.display_name) as name
        from ev join active using (session_id) left join users u on u.id = ev.user_id
        group by ev.session_id order by last_at desc limit 100`),
      this.q(sql`select ev.id, ev.type, ev.path, ev.label, ev.target, ev.created_at, ev.device, ev.session_id, ev.duration_ms,
          coalesce(ev.utm_source, ev.referrer) as source, u.display_name as name
        from (${this.ev(dayAgo, ahead)}) ev left join users u on u.id = ev.user_id
        where ev.type in ('view', 'click') order by ev.created_at desc, ev.id desc limit 80`),
      this.q(sql`select 'signup' as kind, u.created_at as at, u.display_name as name, '' as detail from users u where u.created_at > ${dayAgo}
        and u.id not in (select user_id from user_roles where role = 'admin')
        union all select 'booking', b.created_at, s.display_name, to_char(b.starts_at + ${TZ}, 'DD.MM HH24:MI') from bookings b join users s on s.id = b.student_id where b.created_at > ${dayAgo}
        union all select 'payment', p.created_at, t.display_name, p.amount_kzt::text from tutor_subscription_payments p join users t on t.id = p.tutor_id
          where p.created_at > ${dayAgo} and p.method = 'manual' and p.amount_kzt > 0
        union all select 'payment', p.created_at, s.display_name, p.amount_kzt::text from student_plan_payments p join users s on s.id = p.student_id
          where p.created_at > ${dayAgo} and p.method = 'manual' and p.amount_kzt > 0
        order by at desc limit 30`),
      this.q(sql`select floor(extract(epoch from (${ahead}::timestamptz - created_at)) / 60) as m, count(*) as n
        from (${this.ev(halfHour, ahead)}) ev where type = 'view' group by 1`),
      this.q(sql`select
        (select count(distinct visitor_id) from (${this.ev(todayStart, ahead)}) a) as visitors,
        (select count(*) from (${this.ev(todayStart, ahead)}) b where type = 'view') as views,
        (select count(*) from (${this.ev(todayStart, ahead)}) c where type = 'click') as clicks,
        (select count(*) from users where created_at >= ${todayStart} and id not in (select user_id from user_roles where role = 'admin')) as signups,
        (select count(*) from bookings where created_at >= ${todayStart}) as bookings`),
    ]);
    const perMin = new Map(minutes.map((r) => [num(r.m), num(r.n)]));
    const t = today[0];
    const iso = (v: unknown) => new Date(String(v)).toISOString();
    return {
      at: now.toISOString(),
      online: online.map((r) => ({
        session: String(r.session_id),
        page: String(r.page ?? ''),
        startedAt: iso(r.started),
        lastAt: iso(r.last_at),
        pageViews: num(r.views),
        device: String(r.device ?? ''),
        os: String(r.os ?? ''),
        browser: String(r.browser ?? ''),
        lang: String(r.lang ?? ''),
        source: String(r.source ?? ''),
        user: r.user_id ? { id: String(r.user_id), displayName: String(r.name ?? '') } : null,
      })),
      feed: feed.map((r) => ({
        id: String(r.id),
        type: String(r.type),
        path: String(r.path),
        label: String(r.label ?? ''),
        target: String(r.target ?? ''),
        at: iso(r.created_at),
        device: String(r.device ?? ''),
        session: String(r.session_id),
        source: String(r.source ?? ''),
        who: r.name ? String(r.name) : null,
      })),
      moments: joins.map((r) => ({ kind: String(r.kind), at: iso(r.at), who: String(r.name ?? ''), detail: String(r.detail ?? '') })),
      /** Page views per minute, oldest first (30 values, the last is this minute). */
      perMinute: Array.from({ length: 30 }, (_, i) => perMin.get(30 - i) ?? 0),
      today: { visitors: num(t?.visitors), pageViews: num(t?.views), clicks: num(t?.clicks), signups: num(t?.signups), bookings: num(t?.bookings) },
    };
  }

  // ---------------------------------------------------------------- funnel and retention

  /** From first visit to a completed, paid lesson. Steps after sign-up follow the people who signed up in the period. */
  private async funnel(from: Date, to: Date) {
    const [site] = await this.q(sql`with ev as (${this.ev(from, to)})
      select count(distinct visitor_id) as visitors,
        count(distinct visitor_id) filter (where type = 'view' and path <> '/') as went_deeper,
        count(distinct visitor_id) filter (where type = 'view' and (path like '/pricing%' or path like '/tutors%')) as looked_at_offer,
        count(distinct visitor_id) filter (where type = 'view' and path like '/signup%') as opened_signup
      from ev`);
    const [u] = await this.q(sql`with n as (select u.id from users u where u.created_at >= ${from} and u.created_at < ${to} and u.status <> 'deleted'
          and u.id not in (select user_id from user_roles where role in ('admin', 'tutor')))
      select count(*) as signed_up,
        count(*) filter (where exists (select 1 from student_profiles p where p.user_id = n.id and p.onboarding_completed_at is not null)) as onboarded,
        count(*) filter (where exists (select 1 from test_attempts a where a.user_id = n.id and a.status = 'finished')) as tested,
        count(*) filter (where exists (select 1 from daily_activity d where d.user_id = n.id and d.activities > 0)) as studied,
        count(*) filter (where exists (select 1 from bookings b where b.student_id = n.id)) as booked,
        count(*) filter (where exists (select 1 from bookings b where b.student_id = n.id and b.status = 'completed')) as completed,
        count(*) filter (where exists (select 1 from bookings b where b.student_id = n.id and b.student_paid_at is not null)) as paid,
        count(*) filter (where (select count(*) from bookings b where b.student_id = n.id and b.status = 'completed') >= 2) as came_back
      from n`);
    const steps: [string, number][] = [
      ['visited', num(site?.visitors)],
      ['wentDeeper', num(site?.went_deeper)],
      ['lookedAtOffer', num(site?.looked_at_offer)],
      ['openedSignup', num(site?.opened_signup)],
      ['signedUp', num(u?.signed_up)],
      ['onboarded', num(u?.onboarded)],
      ['levelTest', num(u?.tested)],
      ['studied', num(u?.studied)],
      ['bookedLesson', num(u?.booked)],
      ['completedLesson', num(u?.completed)],
      ['paidTutor', num(u?.paid)],
      ['secondLesson', num(u?.came_back)],
    ];
    return steps.map(([key, count], i) => ({
      key,
      count,
      ofFirstPct: pct(count, steps[0]![1]),
      ofPreviousPct: i === 0 ? 100 : pct(count, steps[i - 1]![1]),
      lost: i === 0 ? 0 : Math.max(0, steps[i - 1]![1] - count),
    }));
  }

  private async tutorFunnel(from: Date, to: Date) {
    const [r] = await this.q(sql`with n as (select u.id from users u join user_roles r on r.user_id = u.id and r.role = 'tutor'
        where u.created_at >= ${from} and u.created_at < ${to} and u.status <> 'deleted')
      select count(*) as applied,
        count(*) filter (where exists (select 1 from tutor_profiles t where t.user_id = n.id and t.status = 'approved')) as approved,
        count(*) filter (where exists (select 1 from tutor_availability_rules a where a.tutor_id = n.id)) as set_hours,
        count(*) filter (where exists (select 1 from tutor_subscription_payments p where p.tutor_id = n.id and p.method = 'manual' and p.amount_kzt > 0)) as paid,
        count(*) filter (where exists (select 1 from bookings b where b.tutor_id = n.id and b.status = 'completed')) as taught
      from n`);
    const steps: [string, number][] = [
      ['applied', num(r?.applied)],
      ['approved', num(r?.approved)],
      ['setHours', num(r?.set_hours)],
      ['paidSubscription', num(r?.paid)],
      ['taughtLesson', num(r?.taught)],
    ];
    return steps.map(([key, count], i) => ({ key, count, ofFirstPct: pct(count, steps[0]![1]), ofPreviousPct: i === 0 ? 100 : pct(count, steps[i - 1]![1]), lost: i === 0 ? 0 : Math.max(0, steps[i - 1]![1] - count) }));
  }

  /** Weekly sign-up cohorts (last 8 weeks): share who came back in week 1, 2, 3, 4 after signing up. */
  private async retention(now: Date) {
    const since = new Date(now.getTime() - 8 * 7 * DAY);
    const rows = await this.q(sql`with c as (
        select u.id, u.created_at, to_char(date_trunc('week', u.created_at + ${TZ}), 'YYYY-MM-DD') as week from users u
        where u.created_at >= ${since} and u.status <> 'deleted' and u.id not in (select user_id from user_roles where role = 'admin')),
      act as (
        select user_id, created_at as at from site_events where user_id is not null and created_at >= ${since}
        union all select user_id, (day::timestamp - ${TZ}) as at from daily_activity where day >= ${since.toISOString().slice(0, 10)} and activities > 0),
      w as (select c.week, c.id, floor(extract(epoch from (a.at - c.created_at)) / 604800) as wk from c join act a on a.user_id = c.id where a.at > c.created_at + interval '1 day')
      select c.week, count(distinct c.id) as size,
        count(distinct w.id) filter (where w.wk = 0) as w0, count(distinct w.id) filter (where w.wk = 1) as w1,
        count(distinct w.id) filter (where w.wk = 2) as w2, count(distinct w.id) filter (where w.wk = 3) as w3,
        count(distinct w.id) filter (where w.wk >= 4) as w4
      from c left join w on w.id = c.id and w.week = c.week group by c.week order by c.week`);
    return rows.map((r) => {
      const size = num(r.size);
      return { week: String(r.week), signups: size, weeksPct: [pct(num(r.w0), size), pct(num(r.w1), size), pct(num(r.w2), size), pct(num(r.w3), size), pct(num(r.w4), size)] };
    });
  }

  // ---------------------------------------------------------------- platform use

  private async platform(from: Date, to: Date) {
    const fromDay = new Date(from.getTime() + 5 * 3_600_000).toISOString().slice(0, 10);
    const [totals] = await this.q(sql`select
        (select count(*) from users where created_at >= ${from} and created_at < ${to}) as signups,
        (select count(distinct user_id) from daily_activity where day >= ${fromDay} and activities > 0) as learners,
        (select coalesce(sum(minutes), 0) from daily_activity where day >= ${fromDay}) as minutes,
        (select coalesce(sum(speaking_minutes), 0) from daily_activity where day >= ${fromDay}) as speaking,
        (select coalesce(sum(activities), 0) from daily_activity where day >= ${fromDay}) as activities,
        (select count(*) from bookings where created_at >= ${from} and created_at < ${to}) as booked,
        (select count(*) from bookings where status = 'completed' and starts_at >= ${from} and starts_at < ${to}) as completed,
        (select count(*) from bookings where status like 'cancelled%' and starts_at >= ${from} and starts_at < ${to}) as cancelled,
        (select count(*) from bookings where status like 'no_show%' and starts_at >= ${from} and starts_at < ${to}) as no_shows,
        (select count(*) from game_results where created_at >= ${from} and created_at < ${to}) as games,
        (select count(*) from lesson_quiz_results where updated_at >= ${from} and updated_at < ${to}) as quizzes,
        (select count(*) from test_attempts where status = 'finished' and finished_at >= ${from} and finished_at < ${to}) as tests,
        (select coalesce(avg(stars), 0) from lesson_ratings where created_at >= ${from} and created_at < ${to}) as rating,
        (select count(*) from complaints where created_at >= ${from} and created_at < ${to}) as complaints`);
    const days = await this.q(sql`select day::text as day, count(distinct user_id) filter (where activities > 0) as learners,
        sum(minutes) as minutes, sum(activities) as activities from daily_activity where day >= ${fromDay} group by day order by day`);
    return {
      signups: num(totals?.signups),
      activeLearners: num(totals?.learners),
      learningMinutes: num(totals?.minutes),
      speakingMinutes: num(totals?.speaking),
      activities: num(totals?.activities),
      lessonsBooked: num(totals?.booked),
      lessonsCompleted: num(totals?.completed),
      lessonsCancelled: num(totals?.cancelled),
      noShows: num(totals?.no_shows),
      games: num(totals?.games),
      quizzes: num(totals?.quizzes),
      levelTests: num(totals?.tests),
      avgRating: round(num(totals?.rating), 2),
      complaints: num(totals?.complaints),
      daily: days.map((r) => ({ day: String(r.day).slice(0, 10), learners: num(r.learners), minutes: num(r.minutes), activities: num(r.activities) })),
    };
  }

  // ---------------------------------------------------------------- money

  private async expenses(from: Date, to: Date, days: number) {
    const list = await this.db.select().from(platformExpenses).orderBy(desc(platformExpenses.createdAt));
    const fromT = from.getTime();
    const toT = to.getTime();
    /** The part of each cost that falls in the period, ₸. */
    const share = (e: (typeof list)[number]) => {
      const s = Date.parse(e.startsOn);
      const end = e.endsOn ? Date.parse(e.endsOn) + DAY : Infinity;
      if (e.period === 'once') return s >= fromT && s < toT ? e.amountKzt : 0;
      const overlap = Math.max(0, Math.min(end, toT) - Math.max(s, fromT)) / DAY;
      const perDay = e.period === 'monthly' ? e.amountKzt / 30.44 : e.amountKzt / 365;
      return Math.round(perDay * overlap);
    };
    const active = (e: (typeof list)[number]) => Date.parse(e.startsOn) <= toT && (!e.endsOn || Date.parse(e.endsOn) + DAY > toT);
    const fixed = list.map((e) => ({
      id: e.id,
      name: e.name,
      category: e.category,
      amountKzt: e.amountKzt,
      period: e.period,
      startsOn: e.startsOn,
      endsOn: e.endsOn,
      note: e.note,
      active: active(e),
      inPeriodKzt: share(e),
      perMonthKzt: !active(e) || e.period === 'once' ? 0 : e.period === 'monthly' ? e.amountKzt : Math.round(e.amountKzt / 12),
    }));

    const ai = await this.q(sql`select feature, provider, model, count(*) as calls, count(*) filter (where not ok) as errors,
        sum(input_tokens) as input, sum(output_tokens) as output, sum(cost_tiyn) as tiyn, avg(latency_ms) as latency, count(distinct user_id) as users
      from ai_usage where created_at >= ${from} and created_at < ${to} group by 1, 2, 3 order by tiyn desc`);
    const aiDaily = await this.q(sql`select to_char(date_trunc('day', created_at + ${TZ}), 'YYYY-MM-DD') as day, sum(cost_tiyn) as tiyn, count(*) as calls
      from ai_usage where created_at >= ${from} and created_at < ${to} group by 1 order by 1`);
    const [money] = await this.q(sql`select
        (select coalesce(sum(amount_kzt), 0) from (select amount_kzt, method, created_at from tutor_subscription_payments
          union all select amount_kzt, method, created_at from student_plan_payments) p
          where method = 'manual' and created_at >= ${from} and created_at < ${to}) as revenue,
        (select count(distinct user_id) from daily_activity where day >= ${new Date(fromT + 5 * 3_600_000).toISOString().slice(0, 10)} and activities > 0) as learners,
        (select count(distinct visitor_id) from site_events where created_at >= ${from} and created_at < ${to}) as visitors,
        (select count(*) from users where created_at >= ${from} and created_at < ${to}) as signups`);

    const aiRows = ai.map((r) => ({
      feature: String(r.feature),
      provider: String(r.provider),
      model: String(r.model),
      calls: num(r.calls),
      errors: num(r.errors),
      inputTokens: num(r.input),
      outputTokens: num(r.output),
      costKzt: round(num(r.tiyn) / 100, 0),
      avgLatencyMs: Math.round(num(r.latency)),
      users: num(r.users),
    }));
    const aiKzt = round(aiRows.reduce((a, r) => a + num(r.costKzt), 0), 0);
    const fixedKzt = fixed.reduce((a, r) => a + r.inPeriodKzt, 0);
    const total = fixedKzt + aiKzt;
    const revenue = num(money?.revenue);
    const byCategory = new Map<string, number>();
    for (const f of fixed) byCategory.set(f.category, (byCategory.get(f.category) ?? 0) + f.inPeriodKzt);
    if (aiKzt) byCategory.set('ai_usage', aiKzt);
    return {
      fixed,
      ai: aiRows,
      aiDaily: aiDaily.map((r) => ({ day: String(r.day), costKzt: round(num(r.tiyn) / 100, 0), calls: num(r.calls) })),
      byCategory: [...byCategory.entries()].map(([category, kzt]) => ({ category, kzt })).sort((a, b) => b.kzt - a.kzt),
      totals: {
        fixedKzt,
        aiKzt,
        totalKzt: total,
        perMonthNowKzt: fixed.reduce((a, r) => a + r.perMonthKzt, 0) + Math.round((aiKzt / days) * 30.44),
        revenueKzt: revenue,
        netKzt: revenue - total,
        perLearnerKzt: num(money?.learners) ? Math.round(total / num(money?.learners)) : null,
        perVisitorKzt: num(money?.visitors) ? round(total / num(money?.visitors), 0) : null,
        perSignupKzt: num(money?.signups) ? Math.round(total / num(money?.signups)) : null,
      },
    };
  }

  async addExpense(adminId: string, input: z.output<typeof expenseSchema>) {
    const [row] = await this.db
      .insert(platformExpenses)
      .values({ ...input, endsOn: input.endsOn ?? null, note: input.note ?? '', createdBy: adminId })
      .returning();
    return row!;
  }

  async updateExpense(id: string, input: z.output<typeof expenseSchema>) {
    if (!z.uuid().safeParse(id).success) throw new ApiError(404, 'not_found', 'Expense not found');
    const [row] = await this.db
      .update(platformExpenses)
      .set({ ...input, endsOn: input.endsOn ?? null, note: input.note ?? '' })
      .where(eq(platformExpenses.id, id))
      .returning();
    if (!row) throw new ApiError(404, 'not_found', 'Expense not found');
    return row;
  }

  async deleteExpense(id: string) {
    if (!z.uuid().safeParse(id).success) throw new ApiError(404, 'not_found', 'Expense not found');
    const [row] = await this.db.delete(platformExpenses).where(eq(platformExpenses.id, id)).returning();
    if (!row) throw new ApiError(404, 'not_found', 'Expense not found');
    return row;
  }
}
