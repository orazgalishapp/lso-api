import { Inject, Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { and, asc, eq, gt, inArray, or, sql, type SQL } from 'drizzle-orm';
import { normalizeKzPhone } from '../../common/text.js';
import { z } from 'zod';
import type { Clock } from '../../common/clock.js';
import { ApiError } from '../../common/errors.js';
import { RateLimitService } from '../../common/rate-limit.service.js';
import { CLOCK, DB } from '../../common/tokens.js';
import { RULES } from '../../config/config.js';
import type { Db } from '../../infra/db/db.js';
import { bookings, tutorAvailabilityRules, tutorProfiles, tutorTimeOff, userRoles, users } from '../../infra/db/schema.js';
import { LegalService } from '../legal/legal.service.js';
import { addDays, type Busy, freeSlots, localDate, type Rule, toHhmm, toMin } from './slots.js';

const L = RULES.lessons;
export const PAYMENT_DISPLAY = 'tutor_payment_display';
const MIN = 60_000;
const ACTIVE = ['booked', 'in_progress'];

const hhmm = z.string().regex(/^([01]\d|2[0-3]):(00|15|30|45)$|^24:00$/, 'HH:MM on a 15-minute grid');
export const scheduleSchema = z.strictObject({
  rules: z
    .array(z.strictObject({ weekday: z.number().int().min(1).max(7), start: hhmm, end: hhmm }))
    .max(L.maxAvailabilityRules),
});
export const timeOffSchema = z.strictObject({
  startsAt: z.iso.datetime({ offset: true }),
  endsAt: z.iso.datetime({ offset: true }),
});
/** Kaspi Pay remote-payment link: https on kaspi.kz or a subdomain (pay.kaspi.kz …). */
const kaspiPayUrl = z
  .string()
  .trim()
  .max(500)
  .refine((v) => {
    try {
      const u = new URL(v);
      return u.protocol === 'https:' && (u.hostname === 'kaspi.kz' || u.hostname.endsWith('.kaspi.kz'));
    } catch {
      return false;
    }
  }, 'A https link on kaspi.kz');
/** Languages a tutor can explain in: Kazakh, Russian, English only, Uzbek, Kyrgyz, Turkish, Chinese. */
export const TUTOR_EXPLAIN_LANGS = ['kk', 'ru', 'en', 'uz', 'ky', 'tr', 'zh'] as const;
export type ExplainLanguage = (typeof TUTOR_EXPLAIN_LANGS)[number];
/** Every field is optional: left out → unchanged, null → cleared. */
export const tutorProfileSchema = z.strictObject({
  bio: z.string().trim().max(600).optional(),
  explainLanguages: z
    .array(z.enum(TUTOR_EXPLAIN_LANGS))
    .max(TUTOR_EXPLAIN_LANGS.length)
    .refine((a) => new Set(a).size === a.length, 'No repeats')
    .optional(),
  lessonPriceKzt: z.number().int().min(0).max(1_000_000).nullable().optional(),
  kaspiPhone: z.string().trim().max(32).nullable().optional(),
  kaspiPayUrl: kaspiPayUrl.nullable().optional(),
});
export const slotsQuerySchema = z.strictObject({
  from: z.iso.date().optional(),
  days: z.coerce.number().int().min(1).max(L.slotsMaxDays).default(7),
});

export interface ScheduleView {
  timezone: string;
  rules: { weekday: number; start: string; end: string }[];
  timeOff: { id: string; startsAt: string; endsAt: string }[];
}
export interface TutorCard {
  id: string;
  displayName: string;
  bio: string;
  /** Languages the tutor explains in, the tutor's order (empty = not said). */
  explainLanguages: ExplainLanguage[];
  /** The first free start time in the next 14 days, or null. */
  nextSlotAt: string | null;
  /** Price of one lesson set by the tutor (paid to the tutor directly); null → not set. */
  lessonPriceKzt: number | null;
  /** How the tutor takes payment. The details themselves are shown only inside a booked lesson. */
  paymentMethods: ('kaspi_transfer' | 'kaspi_pay')[];
}

export type PaymentMethod = TutorCard['paymentMethods'][number];
export const paymentMethodsOf = (p: { kaspiPhone: string | null; kaspiPayUrl: string | null }): PaymentMethod[] => [
  ...(p.kaspiPhone ? (['kaspi_transfer'] as const) : []),
  ...(p.kaspiPayUrl ? (['kaspi_pay'] as const) : []),
];

export interface MyTutorProfile {
  status: string;
  bio: string;
  explainLanguages: ExplainLanguage[];
  lessonPriceKzt: number | null;
  kaspiPhone: string | null;
  kaspiPayUrl: string | null;
  /** False while the tutor has a Kaspi number but has not agreed to show it: students then do not see it. */
  kaspiPhoneShown: boolean;
  /** For the personal invite link `/tutors/{id}?invite=CODE` (students who book through it are the tutor's own). */
  inviteCode: string;
  documentChecked: boolean;
  subscription: {
    /** active: paid up; expiring: ends within warnDays; expired: ended; none: never paid. Students see the tutor only when active/expiring. */
    status: 'active' | 'expiring' | 'expired' | 'none';
    paidUntil: string | null;
    priceKzt: number;
  };
}

/** SQL condition: the tutor can be seen and booked now. Used by the catalogue and by booking. */
export const bookableTutor = (now: Date) =>
  and(eq(users.status, 'active'), eq(tutorProfiles.status, 'approved'), gt(tutorProfiles.subscriptionPaidUntil, now))!;

/** 10 characters from an alphabet without look-alikes (no 0/O, 1/l/I). */
export function newInviteCode(): string {
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789';
  return [...randomBytes(10)].map((b) => abc[b % abc.length]).join('');
}

const firstName = (displayName: string) => displayName.trim().split(/\s+/)[0] ?? '';

/**
 * Tutors for students (catalogue, free times) and the tutor's own week template and time off.
 * Not yet: photos, ratings, prices, filters, the "break between lessons" setting.
 */
@Injectable()
export class TutorsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(RateLimitService) private readonly limits: RateLimitService,
    @Inject(LegalService) private readonly legal: LegalService,
  ) {}

  /** Kaspi numbers students may see: only of tutors who agreed (consent `tutor_payment_display`, lawyer task Б4). */
  async kaspiVisible(tutorIds: string[]): Promise<Set<string>> {
    return this.legal.grantedUsers(tutorIds, PAYMENT_DISPLAY);
  }

  // ------------------------------------------------------------ for students

  /** Approved, active tutors (not the viewer), those with free time first. */
  async list(viewerId: string): Promise<TutorCard[]> {
    const rows = await this.approved();
    const others = rows.filter((r) => r.id !== viewerId);
    if (!others.length) return [];
    const ids = others.map((r) => r.id);
    const [rules, off, lessons, mine] = await Promise.all([
      this.db.select().from(tutorAvailabilityRules).where(inArray(tutorAvailabilityRules.tutorId, ids)),
      this.timeOffOf(ids),
      this.lessonsOf(ids),
      this.lessonsOf([viewerId]),
    ]);
    const now = this.clock.now();
    const cards = others.map((t) => {
      const busy = [...off.filter((o) => o.who === t.id), ...lessons.filter((l) => l.who === t.id), ...mine];
      const [next] = this.slotsFor(
        rules.filter((r) => r.tutorId === t.id),
        busy,
        localDate(now.getTime(), L.tzOffsetMin),
        L.slotsMaxDays,
      );
      return this.card(t, next?.toISOString() ?? null);
    });
    // Tutors with free time first, soonest first; then those without.
    const key = (c: TutorCard) => (c.nextSlotAt ? Date.parse(c.nextSlotAt) : Infinity);
    return cards.sort((a, b) => key(a) - key(b));
  }

  async get(viewerId: string, tutorId: string): Promise<TutorCard> {
    const t = await this.approvedOne(tutorId);
    if (t.id === viewerId) throw new ApiError(404, 'not_found', 'Tutor not found');
    const [first] = (await this.slots(viewerId, tutorId, undefined, L.slotsMaxDays)).slots;
    return this.card(t, first ?? null);
  }

  /** Free start times for this viewer: the tutor's free time that also does not clash with the viewer's own lessons. */
  async slots(viewerId: string, tutorId: string, from: string | undefined, days: number) {
    await this.limits.hit([{ key: `tutors:slots:${viewerId}`, max: 300, windowSec: 3600 }]);
    await this.approvedOne(tutorId);
    const today = localDate(this.clock.now().getTime(), L.tzOffsetMin);
    const start = from && from > today ? from : today;
    const [rules, off, lessons] = await Promise.all([
      this.db.select().from(tutorAvailabilityRules).where(eq(tutorAvailabilityRules.tutorId, tutorId)),
      this.timeOffOf([tutorId]),
      this.lessonsOf([tutorId, viewerId]),
    ]);
    return {
      timezone: L.tzName,
      from: start,
      to: addDays(start, days - 1),
      durationMin: L.durationMin,
      slots: this.slotsFor(rules, [...off, ...lessons], start, days).map((d) => d.toISOString()),
    };
  }

  /** Rules and time off of one tutor, for checking a booking. */
  async scheduleOf(tutorId: string): Promise<{ rules: Rule[]; timeOff: Busy[] }> {
    const [rules, timeOff] = await Promise.all([
      this.db.select().from(tutorAvailabilityRules).where(eq(tutorAvailabilityRules.tutorId, tutorId)),
      this.timeOffOf([tutorId]),
    ]);
    return { rules, timeOff };
  }

  // ------------------------------------------------------------ for the tutor

  async mySchedule(tutorId: string): Promise<ScheduleView> {
    await this.mustBeTutor(tutorId);
    const [rules, off] = await Promise.all([
      this.db
        .select()
        .from(tutorAvailabilityRules)
        .where(eq(tutorAvailabilityRules.tutorId, tutorId))
        .orderBy(asc(tutorAvailabilityRules.weekday), asc(tutorAvailabilityRules.startMin)),
      this.db
        .select()
        .from(tutorTimeOff)
        .where(and(eq(tutorTimeOff.tutorId, tutorId), gt(tutorTimeOff.endsAt, this.clock.now())))
        .orderBy(asc(tutorTimeOff.startsAt)),
    ]);
    return {
      timezone: L.tzName,
      rules: rules.map((r) => ({ weekday: r.weekday, start: toHhmm(r.startMin), end: toHhmm(r.endMin) })),
      timeOff: off.map((o) => ({ id: o.id, startsAt: o.startsAt.toISOString(), endsAt: o.endsAt.toISOString() })),
    };
  }

  /** Replaces the whole week template. Lessons already booked stay, even outside the new windows. */
  async setRules(tutorId: string, input: z.output<typeof scheduleSchema>): Promise<ScheduleView> {
    await this.writeLimit(tutorId);
    await this.mustBeTutor(tutorId);
    const rules = input.rules.map((r) => ({ weekday: r.weekday, startMin: toMin(r.start), endMin: toMin(r.end) }));
    const problems = rules.flatMap((r, i) => {
      if (r.endMin - r.startMin < L.durationMin) return [{ field: `rules.${i}`, code: 'validation_failed' as const, params: { reason: 'too_short', minMin: L.durationMin } }];
      const clash = rules.some((o, j) => j !== i && o.weekday === r.weekday && o.startMin < r.endMin && o.endMin > r.startMin);
      return clash ? [{ field: `rules.${i}`, code: 'validation_failed' as const, params: { reason: 'overlap' } }] : [];
    });
    if (problems.length) throw ApiError.validation(problems);
    const now = this.clock.now();
    await this.db.transaction(async (tx) => {
      await tx.delete(tutorAvailabilityRules).where(eq(tutorAvailabilityRules.tutorId, tutorId));
      if (rules.length) await tx.insert(tutorAvailabilityRules).values(rules.map((r) => ({ ...r, tutorId, createdAt: now, updatedAt: now })));
    });
    return this.mySchedule(tutorId);
  }

  async addTimeOff(tutorId: string, input: z.output<typeof timeOffSchema>): Promise<ScheduleView> {
    await this.writeLimit(tutorId);
    await this.mustBeTutor(tutorId);
    const startsAt = new Date(input.startsAt);
    const endsAt = new Date(input.endsAt);
    const now = this.clock.now();
    const bad =
      endsAt <= startsAt ? 'order' : endsAt <= now ? 'past' : endsAt.getTime() - startsAt.getTime() > 366 * 1440 * MIN ? 'too_long' : null;
    if (bad) throw ApiError.validation([{ field: 'endsAt', code: 'validation_failed', params: { reason: bad } }]);
    const current = await this.db
      .select({ id: tutorTimeOff.id })
      .from(tutorTimeOff)
      .where(and(eq(tutorTimeOff.tutorId, tutorId), gt(tutorTimeOff.endsAt, now)));
    if (current.length >= 50) throw new ApiError(422, 'limit_reached', 'Too many time-off periods', { max: 50 });
    await this.db.insert(tutorTimeOff).values({ tutorId, startsAt, endsAt, createdAt: now, updatedAt: now });
    return this.mySchedule(tutorId);
  }

  async removeTimeOff(tutorId: string, id: string): Promise<ScheduleView> {
    await this.mustBeTutor(tutorId);
    if (!z.uuid().safeParse(id).success) throw new ApiError(404, 'not_found', 'Not found');
    const gone = await this.db
      .delete(tutorTimeOff)
      .where(and(eq(tutorTimeOff.id, id), eq(tutorTimeOff.tutorId, tutorId)))
      .returning({ id: tutorTimeOff.id });
    if (!gone.length) throw new ApiError(404, 'not_found', 'Not found');
    return this.mySchedule(tutorId);
  }

  async myProfile(tutorId: string): Promise<MyTutorProfile> {
    await this.mustBeTutor(tutorId);
    let [p] = await this.db.select().from(tutorProfiles).where(eq(tutorProfiles.userId, tutorId));
    if (!p?.inviteCode) {
      const now = this.clock.now();
      await this.db
        .insert(tutorProfiles)
        .values({ userId: tutorId, inviteCode: newInviteCode(), createdAt: now, updatedAt: now })
        .onConflictDoUpdate({ target: tutorProfiles.userId, set: { inviteCode: newInviteCode(), updatedAt: now }, where: sql`${tutorProfiles.inviteCode} is null` });
      [p] = await this.db.select().from(tutorProfiles).where(eq(tutorProfiles.userId, tutorId));
    }
    const shown = !!p?.kaspiPhone && (await this.legal.granted(tutorId, PAYMENT_DISPLAY));
    const until = p?.subscriptionPaidUntil ?? null;
    const now = this.clock.now().getTime();
    const status = !until
      ? 'none'
      : until.getTime() <= now
        ? 'expired'
        : until.getTime() - now <= RULES.tutorSubscription.warnDays * 1440 * MIN
          ? 'expiring'
          : 'active';
    return {
      status: p?.status ?? 'applicant',
      bio: p?.bio ?? '',
      explainLanguages: (p?.explainLanguages ?? []) as ExplainLanguage[],
      lessonPriceKzt: p?.lessonPriceKzt ?? null,
      kaspiPhone: p?.kaspiPhone ?? null,
      kaspiPayUrl: p?.kaspiPayUrl ?? null,
      kaspiPhoneShown: shown,
      inviteCode: p!.inviteCode!,
      documentChecked: !!p?.documentCheckedAt,
      subscription: { status, paidUntil: until?.toISOString() ?? null, priceKzt: RULES.tutorSubscription.priceKzt },
    };
  }

  async setProfile(tutorId: string, input: z.output<typeof tutorProfileSchema>): Promise<MyTutorProfile> {
    await this.writeLimit(tutorId);
    await this.mustBeTutor(tutorId);
    const set: Partial<typeof tutorProfiles.$inferInsert> = {};
    if (input.bio !== undefined) set.bio = input.bio || null;
    if (input.explainLanguages !== undefined) set.explainLanguages = input.explainLanguages;
    if (input.lessonPriceKzt !== undefined) set.lessonPriceKzt = input.lessonPriceKzt;
    if (input.kaspiPayUrl !== undefined) set.kaspiPayUrl = input.kaspiPayUrl || null;
    if (input.kaspiPhone !== undefined) {
      if (input.kaspiPhone === null || input.kaspiPhone === '') set.kaspiPhone = null;
      else {
        const phone = normalizeKzPhone(input.kaspiPhone);
        if (!phone) throw ApiError.validation([{ field: 'kaspiPhone', code: 'phone_invalid' }]);
        if (!(await this.legal.granted(tutorId, PAYMENT_DISPLAY))) {
          // Ask first (checkbox → POST /v1/me/consents), then save the number.
          throw new ApiError(422, 'consent_required', 'Agree to show the Kaspi number to your students first', { kinds: [PAYMENT_DISPLAY] }, [
            { field: 'kaspiPhone', code: 'consent_required', params: { kinds: [PAYMENT_DISPLAY] } },
          ]);
        }
        set.kaspiPhone = phone;
      }
    }
    const now = this.clock.now();
    await this.db
      .insert(tutorProfiles)
      .values({ userId: tutorId, ...set, createdAt: now, updatedAt: now })
      .onConflictDoUpdate({ target: tutorProfiles.userId, set: { ...set, updatedAt: now } });
    return this.myProfile(tutorId);
  }

  // ------------------------------------------------------------ helpers

  private slotsFor(rules: Rule[], busy: Busy[], from: string, days: number) {
    return freeSlots({
      rules,
      busy,
      from,
      days,
      now: this.clock.now(),
      durationMin: L.durationMin,
      stepMin: L.slotStepMin,
      minLeadMin: L.minLeadMin,
      maxAheadDays: L.maxAheadDays,
      offsetMin: L.tzOffsetMin,
    });
  }

  private card(
    t: { id: string; displayName: string; bio: string | null; explainLanguages: string[]; lessonPriceKzt: number | null; kaspiPhone: string | null; kaspiPayUrl: string | null },
    nextSlotAt: string | null,
  ): TutorCard {
    return {
      id: t.id,
      displayName: firstName(t.displayName),
      bio: t.bio ?? '',
      explainLanguages: t.explainLanguages as ExplainLanguage[],
      nextSlotAt,
      lessonPriceKzt: t.lessonPriceKzt,
      paymentMethods: paymentMethodsOf(t),
    };
  }

  /** Tutors students can see and book: approved, active account, UiLearn subscription paid up. */
  private async approved(extra?: SQL) {
    const rows = await this.db
      .select({
        id: users.id,
        displayName: users.displayName,
        bio: tutorProfiles.bio,
        explainLanguages: tutorProfiles.explainLanguages,
        lessonPriceKzt: tutorProfiles.lessonPriceKzt,
        kaspiPhone: tutorProfiles.kaspiPhone,
        kaspiPayUrl: tutorProfiles.kaspiPayUrl,
      })
      .from(users)
      .innerJoin(tutorProfiles, eq(tutorProfiles.userId, users.id))
      .innerJoin(userRoles, and(eq(userRoles.userId, users.id), eq(userRoles.role, 'tutor')))
      .where(and(bookableTutor(this.clock.now()), extra))
      .limit(500);
    const ok = await this.kaspiVisible(rows.filter((r) => r.kaspiPhone).map((r) => r.id));
    return rows.map((r) => (ok.has(r.id) ? r : { ...r, kaspiPhone: null }));
  }

  private async approvedOne(tutorId: string) {
    if (!z.uuid().safeParse(tutorId).success) throw new ApiError(404, 'not_found', 'Tutor not found');
    const [t] = await this.approved(eq(users.id, tutorId));
    if (!t) throw new ApiError(404, 'not_found', 'Tutor not found');
    return t;
  }

  private async timeOffOf(ids: string[]) {
    const rows = await this.db
      .select()
      .from(tutorTimeOff)
      .where(and(inArray(tutorTimeOff.tutorId, ids), gt(tutorTimeOff.endsAt, this.clock.now())));
    return rows.map((r) => ({ who: r.tutorId, start: r.startsAt, end: r.endsAt }));
  }

  /** Active lessons (as tutor or student) of these people that have not ended. */
  private async lessonsOf(ids: string[]) {
    const rows = await this.db
      .select({ studentId: bookings.studentId, tutorId: bookings.tutorId, start: bookings.startsAt, end: bookings.endsAt })
      .from(bookings)
      .where(
        and(
          or(inArray(bookings.tutorId, ids), inArray(bookings.studentId, ids)),
          inArray(bookings.status, ACTIVE),
          gt(bookings.endsAt, this.clock.now()),
        ),
      );
    return rows.flatMap((r) =>
      [r.tutorId, r.studentId].filter((p) => ids.includes(p)).map((who) => ({ who, start: r.start, end: r.end })),
    );
  }

  private async mustBeTutor(userId: string) {
    const rows = await this.db
      .select()
      .from(userRoles)
      .where(and(eq(userRoles.userId, userId), eq(userRoles.role, 'tutor')));
    if (!rows.length) throw new ApiError(403, 'forbidden', 'Only tutors have a schedule');
  }

  private writeLimit(tutorId: string) {
    return this.limits.hit([{ key: `tutors:write:${tutorId}`, max: 120, windowSec: 3600 }]);
  }
}

