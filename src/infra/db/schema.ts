/**
 * Database schema (Drizzle). Tables for step 4: accounts, consents, sessions,
 * code journal, tariffs and B2B leads. The full model lives in the vault:
 * `10 Бэкенд/01 Модель данных — обзор`.
 *
 * Keep this file free of local imports: drizzle-kit loads it on its own.
 */
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  customType,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  text,
  time,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

export type Localized = { kk: string; ru: string };

/** Raw bytes (small pictures of study sets). */
const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
};

// ---------------------------------------------------------------- accounts

export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** active | blocked | deleting | deleted */
    status: text('status').notNull().default('active'),
    phoneE164: text('phone_e164'),
    phoneVerifiedAt: timestamp('phone_verified_at', { withTimezone: true }),
    /** Always stored lower-case. */
    email: text('email'),
    emailVerifiedAt: timestamp('email_verified_at', { withTimezone: true }),
    passwordHash: text('password_hash'),
    /** Null only after the account is deleted (anonymised). */
    birthDate: date('birth_date', { mode: 'string' }),
    /** self_declared | document | iin */
    ageCheckMethod: text('age_check_method').notNull().default('self_declared'),
    displayName: text('display_name').notNull(),
    uiLang: text('ui_lang').notNull(),
    timezone: text('timezone').notNull().default('Asia/Almaty'),
    /** Random id sent to the AI gateway instead of anything personal. */
    aiPseudonym: uuid('ai_pseudonym').notNull().defaultRandom(),
    signupSource: jsonb('signup_source').$type<Record<string, unknown>>(),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    blockedReason: text('blocked_reason'),
    deletionScheduledAt: timestamp('deletion_scheduled_at', { withTimezone: true }),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('users_phone_uq').on(t.phoneE164),
    uniqueIndex('users_email_uq').on(t.email),
    uniqueIndex('users_ai_pseudonym_uq').on(t.aiPseudonym),
    check('users_contact_ck', sql`${t.phoneE164} is not null or ${t.email} is not null or ${t.status} = 'deleted'`),
    check('users_birth_date_ck', sql`${t.birthDate} is not null or ${t.status} = 'deleted'`),
    check('users_email_lower_ck', sql`${t.email} = lower(${t.email})`),
    check('users_status_ck', sql`${t.status} in ('active','blocked','deleting','deleted')`),
    check('users_ui_lang_ck', sql`${t.uiLang} in ('kk','ru')`),
  ],
);

export const userRoles = pgTable(
  'user_roles',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** student | tutor | methodist | admin | company_hr */
    role: text('role').notNull(),
    grantedBy: uuid('granted_by').references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.role] }),
    check('user_roles_role_ck', sql`${t.role} in ('student','tutor','methodist','admin','company_hr')`),
  ],
);

export const studentProfiles = pgTable(
  'student_profiles',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    explainLang: text('explain_lang').notNull(),
    goals: text('goals').array().notNull().default(sql`'{}'::text[]`),
    minutesPerDay: integer('minutes_per_day'),
    reminderTime: time('reminder_time'),
    pastObstacles: text('past_obstacles').array().notNull().default(sql`'{}'::text[]`),
    /** What the student likes (football, music …): Асель builds lesson examples and role-plays around it. */
    interests: text('interests').array().notNull().default(sql`'{}'::text[]`),
    /** Interests in the student's own words, beyond the list. */
    interestsOther: text('interests_other').notNull().default(''),
    /** Languages the student speaks (TUTOR_EXPLAIN_LANGS codes), in their order. */
    spokenLanguages: text('spoken_languages').array().notNull().default(sql`'{}'::text[]`),
    level: text('level'),
    /** test | beginner | tutor | manual */
    levelSource: text('level_source'),
    /** Not used since 2026-12-30: the level a student picked by hand. The platform sets it now (level test and progress). */
    course: text('course'),
    aiStrictness: text('ai_strictness').notNull().default('balanced'),
    aiPersona: text('ai_persona'),
    shareMistakesWithTutor: boolean('share_mistakes_with_tutor').notNull().default(true),
    allowLessonRecording: boolean('allow_lesson_recording').notNull().default(false),
    onboardingCompletedAt: timestamp('onboarding_completed_at', { withTimezone: true }),
    /** The set of lessons with Асель runs until this moment; after it the free limits apply. Null = never paid. */
    planPaidUntil: timestamp('plan_paid_until', { withTimezone: true }),
    /** Lessons and club passes left in the set; they count only until `planPaidUntil`. */
    planLessonsLeft: integer('plan_lessons_left').notNull().default(0),
    planClubPassesLeft: integer('plan_club_passes_left').notNull().default(0),
    /** A club pass in use runs until this moment. */
    clubPassUntil: timestamp('club_pass_until', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    check('student_profiles_spoken_languages_ck', sql`${t.spokenLanguages} <@ array['kk','ru','en','uz','ky','tr','zh']::text[]`),
    check('student_profiles_explain_lang_ck', sql`${t.explainLang} in ('kk','ru')`),
    check('student_profiles_level_ck', sql`${t.level} is null or ${t.level} in ('A1','A2','B1','B2','C1')`),
  ],
);

/**
 * A teacher's topic for a student's lessons ("make it about job interviews"): Асель uses it for the examples and the
 * role-play instead of the lesson's default situation. `lessonId` '' = every lesson; a lesson's own topic wins.
 */
export const lessonTopics = pgTable(
  'lesson_topics',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    studentId: uuid('student_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tutorId: uuid('tutor_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    lessonId: text('lesson_id').notNull().default(''),
    topic: text('topic').notNull(),
    ...timestamps,
  },
  (t) => [uniqueIndex('lesson_topics_ux').on(t.studentId, t.tutorId, t.lessonId)],
);

/** Minimal for now; the tutor module adds the application fields. */
export const tutorProfiles = pgTable(
  'tutor_profiles',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** applicant | approved | suspended | disabled */
    status: text('status').notNull().default('applicant'),
    /** "About me" shown to students in the catalogue (written by the tutor, up to 600 characters). */
    bio: text('bio'),
    /** Languages the tutor explains in (TUTOR_EXPLAIN_LANGS), in the tutor's order; shown in the catalogue. */
    explainLanguages: text('explain_languages').array().notNull().default(sql`'{}'::text[]`),
    /** The tutor's own price for one lesson, in tenge. Students pay the tutor directly; null → "price on request". */
    lessonPriceKzt: integer('lesson_price_kzt'),
    /** Kaspi phone (+7…) for a direct transfer. Shown only to the tutor's own students with a lesson. */
    kaspiPhone: text('kaspi_phone'),
    /** Kaspi Pay remote-payment link of the tutor's own ИП (https://…kaspi.kz/…). */
    kaspiPayUrl: text('kaspi_pay_url'),
    /** The UiLearn subscription (RULES.tutorSubscription) is paid up to this moment. Null or past → hidden from the catalogue. */
    subscriptionPaidUntil: timestamp('subscription_paid_until', { withTimezone: true }),
    /** Code in the tutor's personal invite link. Students who book through it are the tutor's own (`bookings.source = tutor_invite`). */
    inviteCode: text('invite_code'),
    /**
     * Identity document check (lawyer task Б5): only who checked, when, the type and the last 4 digits.
     * A copy or photo of the document is never stored.
     */
    documentType: text('document_type'),
    documentLast4: text('document_last4'),
    documentCheckedAt: timestamp('document_checked_at', { withTimezone: true }),
    documentCheckedBy: uuid('document_checked_by').references(() => users.id, { onDelete: 'set null' }),
    /** The tutor's CV, shown to students: one line under the name, e.g. "IELTS-тренер, 7 лет опыта". */
    headline: text('headline'),
    experienceYears: integer('experience_years'),
    /** b2 | c1 | c2 | native */
    englishLevel: text('english_level'),
    /** What the tutor teaches (TUTOR_SPECIALTIES), in the tutor's order. */
    specialties: text('specialties').array().notNull().default(sql`'{}'::text[]`),
    /** [{ name, detail }] — CELTA, TKT, IELTS 8.0 … */
    certificates: jsonb('certificates').notNull().default([]),
    /** [{ place, degree, year }] */
    education: jsonb('education').notNull().default([]),
    /** [{ place, role, years }] — where the tutor has taught. */
    workHistory: jsonb('work_history').notNull().default([]),
    /** «Как проходят мои уроки». */
    lessonStyle: text('lesson_style'),
    /** When the photo (tutor_photos) last changed; null → no photo. Part of the photo URL, so a new photo is not cached. */
    photoUpdatedAt: timestamp('photo_updated_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    check('tutor_profiles_experience_ck', sql`${t.experienceYears} is null or ${t.experienceYears} between 0 and 60`),
    check('tutor_profiles_english_ck', sql`${t.englishLevel} is null or ${t.englishLevel} in ('b2','c1','c2','native')`),
    uniqueIndex('tutor_profiles_invite_uq').on(t.inviteCode),
    check('tutor_profiles_document_ck', sql`${t.documentType} is null or (${t.documentType} in ('id_card','passport','residence_permit') and ${t.documentLast4} ~ '^[0-9A-Z]{4}$')`),
    check('tutor_profiles_status_ck', sql`${t.status} in ('applicant','approved','suspended','disabled')`),
    check('tutor_profiles_explain_languages_ck', sql`${t.explainLanguages} <@ array['kk','ru','en','uz','ky','tr','zh']::text[]`),
    check('tutor_profiles_price_ck', sql`${t.lessonPriceKzt} is null or ${t.lessonPriceKzt} between 0 and 1000000`),
  ],
);

/**
 * Payments of the tutor subscription to UiLearn (14 673 ₸/month). Recorded by an admin in January (`npm run admin`),
 * later by the payment provider. Vault: `10 Бэкенд/09 Модель — подписка для преподавателей`.
 */
export const tutorSubscriptionPayments = pgTable(
  'tutor_subscription_payments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tutorId: uuid('tutor_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    amountKzt: integer('amount_kzt').notNull(),
    months: integer('months').notNull(),
    /** The paid period: from → to (the new subscriptionPaidUntil). */
    periodFrom: timestamp('period_from', { withTimezone: true }).notNull(),
    periodTo: timestamp('period_to', { withTimezone: true }).notNull(),
    /** manual (admin) | trial (free period given by an admin) | refund (money returned; the period is shortened) */
    method: text('method').notNull().default('manual'),
    /** For a refund: the payment it returns money for. */
    refundOf: uuid('refund_of'),
    note: text('note'),
    ...timestamps,
  },
  (t) => [
    index('tutor_subscription_payments_tutor_ix').on(t.tutorId, t.createdAt),
    check('tutor_subscription_payments_method_ck', sql`${t.method} in ('manual','trial','refund')`),
    check(
      'tutor_subscription_payments_amount_ck',
      sql`${t.amountKzt} >= 0 and ((${t.method} = 'refund' and ${t.months} = 0) or (${t.method} <> 'refund' and ${t.months} between 1 and 24))`,
    ),
  ],
);

// ---------------------------------------------------------------- consents

export const consentDocuments = pgTable(
  'consent_documents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    kind: text('kind').notNull(),
    version: text('version').notNull(),
    title: jsonb('title').$type<Localized>().notNull(),
    /** Site path per language, e.g. {ru: "/ru/legal/offer"}. */
    url: jsonb('url').$type<Localized>().notNull(),
    /** Hash of the exact text the user saw (proof). */
    textHash: text('text_hash'),
    requiredForSignup: boolean('required_for_signup').notNull().default(false),
    publishedAt: timestamp('published_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('consent_documents_kind_version_uq').on(t.kind, t.version)],
);

/** Append-only. Withdrawal is a new row with granted = false. */
export const userConsents = pgTable(
  'user_consents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    documentId: uuid('document_id')
      .notNull()
      .references(() => consentDocuments.id),
    granted: boolean('granted').notNull(),
    /** signup | settings | lesson | company_join */
    source: text('source').notNull(),
    ip: text('ip'),
    userAgent: text('user_agent'),
    /**
     * Filled when the account is anonymised: HMAC of the email (or phone) with the server secret CONSENT_EMAIL_PEPPER,
     * so the consent can still be proven for RULES.retention.consentYearsAfterDeletion years without keeping the address.
     */
    subjectHash: text('subject_hash'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('user_consents_user_doc_ix').on(t.userId, t.documentId)],
);

// ---------------------------------------------------------------- sign-in

export const authSessions = pgTable(
  'auth_sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** SHA-256 of the cookie token; the token itself is never stored. */
    tokenHash: text('token_hash').notNull(),
    /** user | impersonation */
    kind: text('kind').notNull().default('user'),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    absoluteExpiresAt: timestamp('absolute_expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    ip: text('ip'),
    userAgent: text('user_agent'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('auth_sessions_token_uq').on(t.tokenHash),
    index('auth_sessions_user_ix').on(t.userId),
    index('auth_sessions_expires_ix').on(t.expiresAt),
  ],
);

/**
 * "Download my data" and "Delete my account" requests: the user's history and the admin queue.
 * Rows stay after the account is anonymised (no personal data in them).
 */
export const dataRequests = pgTable(
  'data_requests',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** export | delete */
    kind: text('kind').notNull(),
    /** export: completed. delete: scheduled → cancelled | completed */
    status: text('status').notNull(),
    scheduledFor: timestamp('scheduled_for', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    index('data_requests_user_ix').on(t.userId, t.kind, t.createdAt),
    index('data_requests_due_ix').on(t.kind, t.status, t.scheduledFor),
    check('data_requests_kind_ck', sql`${t.kind} in ('export','delete')`),
    check('data_requests_status_ck', sql`${t.status} in ('scheduled','cancelled','completed')`),
  ],
);

/** Journal of sent codes (the codes themselves live only in Redis). Kept 90 days. */
export const otpRequests = pgTable(
  'otp_requests',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    challengeId: uuid('challenge_id').notNull(),
    /** sms | email */
    channel: text('channel').notNull(),
    /** signup | login | password_reset | … */
    purpose: text('purpose').notNull(),
    /** HMAC of the phone/email, never the value itself. */
    destinationHash: text('destination_hash').notNull(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    /** sent | verified | failed | suppressed */
    status: text('status').notNull(),
    ip: text('ip'),
    providerMessageId: text('provider_message_id'),
    costTiyn: integer('cost_tiyn'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('otp_requests_dest_ix').on(t.destinationHash, t.createdAt),
    index('otp_requests_challenge_ix').on(t.challengeId),
    index('otp_requests_created_ix').on(t.createdAt),
  ],
);

/** Sets of lessons bought from UiLearn (Kaspi, confirmed by an admin). */
export const studentPlanPayments = pgTable(
  'student_plan_payments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    studentId: uuid('student_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    amountKzt: integer('amount_kzt').notNull(),
    /** For a refund: how many went back. */
    lessons: integer('lessons').notNull(),
    clubPasses: integer('club_passes').notNull(),
    periodFrom: timestamp('period_from', { withTimezone: true }).notNull(),
    periodTo: timestamp('period_to', { withTimezone: true }).notNull(),
    /** manual (paid, recorded by an admin) | trial (a set given for free) | refund */
    method: text('method').notNull().default('manual'),
    refundOf: uuid('refund_of'),
    note: text('note'),
    ...timestamps,
  },
  (t) => [
    index('student_plan_payments_student_ix').on(t.studentId, t.createdAt),
    check('student_plan_payments_method_ck', sql`${t.method} in ('manual','trial','refund')`),
    check('student_plan_payments_amount_ck', sql`${t.amountKzt} >= 0 and ${t.lessons} >= 0 and ${t.clubPasses} >= 0`),
  ],
);

/** A set the student picked: the code goes into the Kaspi message, so the admin finds the payment by it. */
export const studentPlanOrders = pgTable(
  'student_plan_orders',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    studentId: uuid('student_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    code: text('code').notNull().unique(),
    lessons: integer('lessons').notNull(),
    clubPasses: integer('club_passes').notNull(),
    amountKzt: integer('amount_kzt').notNull(),
    /** new → claimed («Я оплатил») → confirmed | rejected (not found in Kaspi; may be claimed again) */
    status: text('status').notNull().default('new'),
    claimedAt: timestamp('claimed_at', { withTimezone: true }),
    paymentId: uuid('payment_id').references(() => studentPlanPayments.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (t) => [
    index('student_plan_orders_student_ix').on(t.studentId, t.createdAt),
    uniqueIndex('student_plan_orders_open_uq').on(t.studentId).where(sql`${t.status} in ('new','claimed')`),
    check('student_plan_orders_status_ck', sql`${t.status} in ('new','claimed','confirmed','rejected')`),
  ],
);

/** Lessons with Асель taken from a set: one row = one lesson spent. No text of the lesson is kept. */
export const studentPlanLessons = pgTable(
  'student_plan_lessons',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    studentId: uuid('student_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    lessonId: text('lesson_id').notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    turns: integer('turns').notNull().default(1),
  },
  (t) => [index('student_plan_lessons_student_ix').on(t.studentId, t.lessonId, t.startedAt)],
);

/** Labels the admins put on students («VIP», «из Instagram») to choose them for free lessons. Admins only, never shown to teachers. */
export const studentTags = pgTable(
  'student_tags',
  {
    studentId: uuid('student_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Lower-case, so «VIP» and «vip» are one label. */
    tag: text('tag').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.studentId, t.tag] }), index('student_tags_tag_ix').on(t.tag)],
);

/** Free lessons for a group of students: given once, or automatically to everyone who fits from now on. */
export const giftCampaigns = pgTable(
  'gift_campaigns',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    lessons: integer('lessons').notNull(),
    clubPasses: integer('club_passes').notNull().default(0),
    validDays: integer('valid_days').notNull(),
    /** Who gets it (audienceSchema in gifts.service.ts). */
    audience: jsonb('audience').$type<Record<string, unknown>>().notNull(),
    auto: boolean('auto').notNull().default(false),
    /** active | paused | finished */
    status: text('status').notNull().default('active'),
    /** No more gifts than this. */
    maxGifts: integer('max_gifts').notNull(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (t) => [
    check('gift_campaigns_status_ck', sql`${t.status} in ('active','paused','finished')`),
    check('gift_campaigns_amount_ck', sql`${t.lessons} > 0 and ${t.clubPasses} >= 0 and ${t.validDays} > 0 and ${t.maxGifts} > 0`),
  ],
);

/** One gift to one student. `period` = the year of the birthday for birthday gifts, '' for the others: never twice. */
export const giftGrants = pgTable(
  'gift_grants',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    campaignId: uuid('campaign_id')
      .notNull()
      .references(() => giftCampaigns.id, { onDelete: 'cascade' }),
    studentId: uuid('student_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    period: text('period').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('gift_grants_once_uq').on(t.campaignId, t.studentId, t.period), index('gift_grants_student_ix').on(t.studentId, t.createdAt)],
);

/** Free days after sign-up, as set in the admin area: a row counts for accounts created since `since`, so nobody's running trial changes. */
export const trialSettings = pgTable(
  'trial_settings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    days: integer('days').notNull(),
    since: timestamp('since', { withTimezone: true }).notNull(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  },
  (t) => [index('trial_settings_since_ix').on(t.since), check('trial_settings_days_ck', sql`${t.days} between 0 and 60`)],
);

// ---------------------------------------------------------------- tariffs

export const tariffs = pgTable(
  'tariffs',
  {
    code: text('code').primaryKey(),
    /** individual | business */
    audience: text('audience').notNull(),
    /** subscription | lesson_pack | seat_subscription */
    kind: text('kind').notNull(),
    title: jsonb('title').$type<Localized>().notNull(),
    description: jsonb('description').$type<Localized>(),
    active: boolean('active').notNull().default(true),
    /** Hidden tariffs (e.g. `free`) are not listed publicly. */
    public: boolean('public').notNull().default(true),
    sort: integer('sort').notNull().default(0),
    highlighted: boolean('highlighted').notNull().default(false),
    priceOnRequest: boolean('price_on_request').notNull().default(false),
    minSeats: integer('min_seats'),
    includedTutorLessonsPerMonth: integer('included_tutor_lessons_per_month'),
    ...timestamps,
  },
  (t) => [
    check('tariffs_audience_ck', sql`${t.audience} in ('individual','business')`),
    check('tariffs_kind_ck', sql`${t.kind} in ('subscription','lesson_pack','seat_subscription')`),
  ],
);

export const tariffPrices = pgTable(
  'tariff_prices',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tariffCode: text('tariff_code')
      .notNull()
      .references(() => tariffs.code),
    /** month | 3_months | year | pack */
    period: text('period').notNull(),
    months: integer('months').notNull(),
    packSize: integer('pack_size'),
    /** Monthly price, pack price, or monthly price per seat. Integer tenge. */
    priceTenge: integer('price_tenge').notNull(),
    discountPercent: integer('discount_percent').notNull().default(0),
    perSeat: boolean('per_seat').notNull().default(false),
    minSeats: integer('min_seats'),
    sort: integer('sort').notNull().default(0),
    validFrom: timestamp('valid_from', { withTimezone: true }).notNull().defaultNow(),
    validTo: timestamp('valid_to', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('tariff_prices_tariff_ix').on(t.tariffCode),
    check('tariff_prices_period_ck', sql`${t.period} in ('month','3_months','year','pack')`),
    check('tariff_prices_price_ck', sql`${t.priceTenge} >= 0`),
    check('tariff_prices_discount_ck', sql`${t.discountPercent} between 0 and 100`),
  ],
);

/** What a tariff includes. value = null means unlimited; booleans are 0/1. */
export const tariffLimits = pgTable(
  'tariff_limits',
  {
    tariffCode: text('tariff_code')
      .notNull()
      .references(() => tariffs.code),
    feature: text('feature').notNull(),
    value: integer('value'),
  },
  (t) => [primaryKey({ columns: [t.tariffCode, t.feature] })],
);

// ---------------------------------------------------------------- B2B

export const b2bLeads = pgTable(
  'b2b_leads',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyName: text('company_name').notNull(),
    contactName: text('contact_name').notNull(),
    contactRole: text('contact_role'),
    email: text('email'),
    phone: text('phone'),
    /** 5-20 | 21-50 | 51-200 | 200+ */
    teamSize: text('team_size').notNull(),
    goal: text('goal'),
    lang: text('lang').notNull(),
    consentDocumentId: uuid('consent_document_id')
      .notNull()
      .references(() => consentDocuments.id),
    consentedAt: timestamp('consented_at', { withTimezone: true }).notNull(),
    /** new | contacted | qualified | team_test | won | lost */
    status: text('status').notNull().default('new'),
    assignedTo: uuid('assigned_to').references(() => users.id),
    notes: text('notes'),
    utm: jsonb('utm').$type<Record<string, string>>(),
    ipHash: text('ip_hash'),
    userAgent: text('user_agent'),
    ...timestamps,
  },
  (t) => [
    index('b2b_leads_status_ix').on(t.status, t.createdAt),
    check('b2b_leads_contact_ck', sql`${t.email} is not null or ${t.phone} is not null`),
    check('b2b_leads_team_size_ck', sql`${t.teamSize} in ('5-20','21-50','51-200','200+')`),
  ],
);

// ---------------------------------------------------------------- webhooks

/**
 * Every signed event from an outside service (LiveKit now; payments and SMS later), saved before it is acted on.
 * `(provider, event_id)` is unique, so a repeated delivery is ignored. `processed_at` stays null until a worker
 * handles the event (lesson rooms, recordings and voice AI sessions will). Deleted after RULES.video.webhookRetentionDays.
 */
export const webhookEvents = pgTable(
  'webhook_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** livekit | (later) kaspi, sms, … */
    provider: text('provider').notNull(),
    eventId: text('event_id').notNull(),
    /** e.g. room_started, participant_joined, egress_ended */
    type: text('type').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    /** Time the provider says the event happened. */
    occurredAt: timestamp('occurred_at', { withTimezone: true }),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
    processedAt: timestamp('processed_at', { withTimezone: true }),
    error: text('error'),
  },
  (t) => [
    uniqueIndex('webhook_events_provider_event_uq').on(t.provider, t.eventId),
    index('webhook_events_pending_ix').on(t.receivedAt).where(sql`${t.processedAt} is null`),
  ],
);

// ---------------------------------------------------------------- lessons with a tutor

/**
 * A tutor's week template: "Tuesday 18:00–21:00". Times are minutes from local midnight in Kazakhstan time
 * (one zone, UTC+5, no daylight saving). Free slots are never stored: they are worked out from these rules,
 * minus time off, minus lessons already booked (vault: `10 Бэкенд/01.3 Преподаватели и уроки`).
 */
export const tutorAvailabilityRules = pgTable(
  'tutor_availability_rules',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tutorId: uuid('tutor_id')
      .notNull()
      .references(() => users.id),
    /** 1 = Monday … 7 = Sunday (ISO). */
    weekday: integer('weekday').notNull(),
    startMin: integer('start_min').notNull(),
    endMin: integer('end_min').notNull(),
    ...timestamps,
  },
  (t) => [
    index('tutor_availability_tutor_ix').on(t.tutorId),
    check('tutor_availability_weekday_ck', sql`${t.weekday} between 1 and 7`),
    check('tutor_availability_time_ck', sql`${t.startMin} >= 0 and ${t.endMin} <= 1440 and ${t.startMin} < ${t.endMin}`),
  ],
);

/** Days the tutor is away (holiday, illness): no free slots inside. */
export const tutorTimeOff = pgTable(
  'tutor_time_off',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tutorId: uuid('tutor_id')
      .notNull()
      .references(() => users.id),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
    ...timestamps,
  },
  (t) => [index('tutor_time_off_tutor_ix').on(t.tutorId, t.endsAt), check('tutor_time_off_time_ck', sql`${t.endsAt} > ${t.startsAt}`)],
);

/**
 * A tutor's own lesson plan, reusable across lessons. The body follows the school template
 * (`08 Методика/Шаблон плана урока`): 5 stages, slides, words, checklist, homework — see
 * `lessonPlanContentSchema` in the bookings module for the exact shape and limits.
 */
export const lessonPlans = pgTable(
  'lesson_plans',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tutorId: uuid('tutor_id')
      .notNull()
      .references(() => users.id),
    title: text('title').notNull(),
    /** CEFR level the plan is for: A1 … C1, or null. */
    level: text('level'),
    content: jsonb('content').notNull(),
    /** Made from this platform library lesson («Сделать мой план»). After the lesson the tutor marks it in the student's course path. */
    courseLessonId: text('course_lesson_id').references((): AnyPgColumn => courseLessons.id, { onDelete: 'set null' }),
    /** Drafted by «Сделать урок с ИИ» (the tutor may have edited it since): shown as «Сделано ИИ». */
    aiMade: boolean('ai_made').notNull().default(false),
    ...timestamps,
  },
  (t) => [
    index('lesson_plans_tutor_ix').on(t.tutorId, t.updatedAt),
    check('lesson_plans_level_ck', sql`${t.level} is null or ${t.level} in ('A1','A2','B1','B2','C1')`),
  ],
);

/**
 * A lesson with a tutor, from booking to the end. Vault: `10 Бэкенд/01.3 Преподаватели и уроки`.
 * The database itself refuses two active lessons at overlapping times for one tutor or one student
 * (exclusion constraints in migration 0003; drizzle-kit cannot describe them, so they live only in SQL).
 * Not here yet: lesson credits (payment), availability rules, transfer and outcomes.
 */
export const bookings = pgTable(
  'bookings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    studentId: uuid('student_id')
      .notNull()
      .references(() => users.id),
    tutorId: uuid('tutor_id')
      .notNull()
      .references(() => users.id),
    /** regular | trial | admission_trial | b2b */
    kind: text('kind').notNull().default('regular'),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
    /** booked | in_progress | completed | cancelled_by_student | cancelled_by_tutor | cancelled_by_admin | no_show_student | no_show_tutor | missed (nobody came) | disputed */
    status: text('status').notNull().default('booked'),
    /** LiveKit room name: `lesson_<id>`. */
    roomName: text('room_name').notNull(),
    /** The tutor's plan for this lesson (slides, stages, words). Null → the tutor has not picked one yet. */
    planId: uuid('plan_id').references(() => lessonPlans.id, { onDelete: 'set null' }),
    /** When the first person entered the video room (from the LiveKit webhook). */
    startedAt: timestamp('started_at', { withTimezone: true }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelledBy: uuid('cancelled_by').references(() => users.id),
    cancelReason: text('cancel_reason'),
    /** Cancelled less than RULES.lessons.freeCancelHours before the start (the payment module decides what that costs). */
    lateCancel: boolean('late_cancel').notNull().default(false),
    /** catalog: the student found the tutor on UiLearn; tutor_invite: came through the tutor's own invite link (lawyer task Б1). */
    source: text('source').notNull().default('catalog'),
    /** First time each person entered the room (LiveKit webhook). Decides completed / no-show when the room closes. */
    studentJoinedAt: timestamp('student_joined_at', { withTimezone: true }),
    tutorJoinedAt: timestamp('tutor_joined_at', { withTimezone: true }),
    /** The student pressed «Буду» under the reminder in the Telegram bot. */
    studentConfirmedAt: timestamp('student_confirmed_at', { withTimezone: true }),
    /** The student pressed "I paid the tutor" (money goes directly to the tutor's Kaspi, never through UiLearn). */
    studentPaidAt: timestamp('student_paid_at', { withTimezone: true }),
    /** The tutor pressed "I received the payment". */
    tutorReceivedAt: timestamp('tutor_received_at', { withTimezone: true }),
    /** The tutor pressed «Завершить урок»: the room is closed for both and the outcome is decided at once. */
    endedAt: timestamp('ended_at', { withTimezone: true }),
    /** This lesson replaced an earlier one that the student moved («Перенести»). */
    rescheduledFromId: uuid('rescheduled_from_id').references((): AnyPgColumn => bookings.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('bookings_room_uq').on(t.roomName),
    index('bookings_student_starts_ix').on(t.studentId, t.startsAt),
    index('bookings_tutor_starts_ix').on(t.tutorId, t.startsAt),
    check('bookings_kind_ck', sql`${t.kind} in ('regular','trial','admission_trial','b2b')`),
    check(
      'bookings_status_ck',
      sql`${t.status} in ('booked','in_progress','completed','cancelled_by_student','cancelled_by_tutor','cancelled_by_admin','no_show_student','no_show_tutor','missed','disputed')`,
    ),
    check('bookings_source_ck', sql`${t.source} in ('catalog','tutor_invite')`),
    check('bookings_time_ck', sql`${t.endsAt} > ${t.startsAt}`),
    check('bookings_people_ck', sql`${t.studentId} <> ${t.tutorId}`),
  ],
);

/** A lesson time a tutor suggested to their student. Accepted → an ordinary booking; the time is not held before that. */
export const lessonOffers = pgTable(
  'lesson_offers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tutorId: uuid('tutor_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    studentId: uuid('student_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    /** pending | accepted | declined | withdrawn (by the tutor) | expired (also: the time went to someone else) */
    status: text('status').notNull().default('pending'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    bookingId: uuid('booking_id').references(() => bookings.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('lesson_offers_open_uq').on(t.tutorId, t.studentId, t.startsAt).where(sql`${t.status} = 'pending'`),
    index('lesson_offers_student_ix').on(t.studentId, t.status),
    check('lesson_offers_status_ck', sql`${t.status} in ('pending','accepted','declined','withdrawn','expired')`),
  ],
);

/** Each person's "yes"/"no" to recording one lesson. Recording starts only when both said yes. */
export const recordingConsents = pgTable(
  'recording_consents',
  {
    bookingId: uuid('booking_id')
      .notNull()
      .references(() => bookings.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    granted: boolean('granted').notNull(),
    ...timestamps,
  },
  (t) => [primaryKey({ columns: [t.bookingId, t.userId] })],
);

/**
 * A recording of (part of) one lesson. Only made while both people say yes; either can delete it.
 * `fileKey` is the file's name in recording storage (local folder in development, Kazakh S3 later).
 */
export const lessonRecordings = pgTable(
  'lesson_recordings',
  {
    id: uuid('id').primaryKey(),
    bookingId: uuid('booking_id')
      .notNull()
      .references(() => bookings.id, { onDelete: 'cascade' }),
    egressId: text('egress_id').notNull().unique(),
    status: text('status').notNull().default('recording'),
    fileKey: text('file_key').notNull(),
    durationSec: integer('duration_sec'),
    sizeBytes: bigint('size_bytes', { mode: 'number' }),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    deleteAfter: timestamp('delete_after', { withTimezone: true }).notNull(),
    error: text('error'),
    ...timestamps,
  },
  (t) => [
    index('lesson_recordings_booking_idx').on(t.bookingId),
    index('lesson_recordings_delete_after_idx').on(t.deleteAfter),
    check('lesson_recordings_status_ck', sql`${t.status} in ('recording','processing','ready','failed')`),
  ],
);

/**
 * What the tutor marked during a lesson, each with the moment it happened: words, mistakes, slides shown,
 * stage changes, game rounds. Feeds the student's lesson page («Конспект урока») and its recording bookmarks.
 * A word or mistake is also copied into the student's own lists (`user_words`, `user_mistakes`); the link
 * lets the tutor take it back if it was added by mistake.
 */
export const lessonNotes = pgTable(
  'lesson_notes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    bookingId: uuid('booking_id')
      .notNull()
      .references(() => bookings.id, { onDelete: 'cascade' }),
    /** word | mistake | slide | stage | game */
    kind: text('kind').notNull(),
    /** When it happened (server time): the recording bookmark is `at - recording.startedAt`. */
    at: timestamp('at', { withTimezone: true }).notNull(),
    data: jsonb('data').notNull(),
    userWordId: uuid('user_word_id').references(() => userWords.id, { onDelete: 'set null' }),
    userMistakeId: uuid('user_mistake_id').references(() => userMistakes.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('lesson_notes_booking_ix').on(t.bookingId, t.at),
    check('lesson_notes_kind_ck', sql`${t.kind} in ('word','mistake','slide','stage','game','board')`),
  ],
);

/**
 * The platform course: ready lessons that every tutor can use as a plan and Асель (the AI teacher) teaches from.
 * Owned by the platform, not by a tutor: the seed loads them from `src/seed/course/` on every start
 * (the methodology vault is the source; `scripts/import-course.ts` copies it). `content` is the full lesson
 * (phrases, typical mistakes, story, reviews) in the AI-teacher format, schema `5.1-declarative+lso.2`.
 */
export const courseLessons = pgTable(
  'course_lessons',
  {
    /** e.g. `EL-02-04`. */
    id: text('id').primaryKey(),
    /** elementary | … */
    course: text('course').notNull(),
    level: text('level').notNull(),
    /** Topic of the course, e.g. `EL-02`, and its title in both languages. */
    module: text('module').notNull(),
    moduleTitle: jsonb('module_title').$type<{ ru: string; kk: string }>().notNull(),
    /** Order across the whole course (1, 2, 3 …). */
    position: integer('position').notNull(),
    title: text('title').notNull(),
    objective: jsonb('objective').$type<{ ru: string; kk: string | null }>().notNull(),
    content: jsonb('content').notNull(),
    /** Hidden lessons stay for history (course steps point to them) but are not offered. */
    active: boolean('active').notNull().default(true),
    ...timestamps,
  },
  (t) => [uniqueIndex('course_lessons_position_uq').on(t.course, t.position), check('course_lessons_level_ck', sql`${t.level} in ('A1','A2','B1','B2','C1')`)],
);

/**
 * One student's way through the course: which platform lesson was taught, how far it got and where it stopped,
 * so the next lesson (with this or another tutor, or with Асель) picks up from there.
 * `tutorId` null → recorded by the AI teacher (later).
 */
export const courseSteps = pgTable(
  'course_steps',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    studentId: uuid('student_id')
      .notNull()
      .references(() => users.id),
    tutorId: uuid('tutor_id').references(() => users.id),
    lessonId: text('lesson_id')
      .notNull()
      .references(() => courseLessons.id),
    bookingId: uuid('booking_id').references(() => bookings.id, { onDelete: 'set null' }),
    /** done | partial */
    status: text('status').notNull(),
    /** Where the lesson stopped, in the tutor's words ("stopped at question words"). */
    stoppedAt: text('stopped_at').notNull().default(''),
    /** A note for the next lesson ("repeat does/doesn't"). */
    note: text('note').notNull().default(''),
    ...timestamps,
  },
  (t) => [
    index('course_steps_student_ix').on(t.studentId, t.createdAt),
    check('course_steps_status_ck', sql`${t.status} in ('done','partial')`),
    // A lesson finished alone is marked once (two tabs sending at the same time stay one step).
    uniqueIndex('course_steps_self_done_ux').on(t.studentId, t.lessonId).where(sql`${t.tutorId} is null and ${t.status} = 'done'`),
  ],
);

/**
 * The student's rating of a finished lesson (1–5 stars, optional tags and comment). One per lesson; the student
 * may change it for RULES.ratings.editDays after the lesson. The tutor sees it on the lesson card; the catalog shows the average.
 */
export const lessonRatings = pgTable(
  'lesson_ratings',
  {
    bookingId: uuid('booking_id')
      .primaryKey()
      .references(() => bookings.id, { onDelete: 'cascade' }),
    studentId: uuid('student_id')
      .notNull()
      .references(() => users.id),
    tutorId: uuid('tutor_id')
      .notNull()
      .references(() => users.id),
    stars: integer('stars').notNull(),
    /** Short tags from a fixed list (clear, useful, friendly, too_fast, tech_problems …). */
    tags: jsonb('tags').notNull().default([]),
    comment: text('comment').notNull().default(''),
    ...timestamps,
  },
  (t) => [index('lesson_ratings_tutor_ix').on(t.tutorId, t.createdAt), check('lesson_ratings_stars_ck', sql`${t.stars} between 1 and 5`)],
);

/**
 * The student's practice quiz after a lesson (words and the mistakes marked in it). One row per lesson: the last and
 * the best score; `missed` = what went wrong last time (to practise again).
 */
export const lessonQuizResults = pgTable(
  'lesson_quiz_results',
  {
    bookingId: uuid('booking_id')
      .primaryKey()
      .references(() => bookings.id, { onDelete: 'cascade' }),
    studentId: uuid('student_id')
      .notNull()
      .references(() => users.id),
    score: integer('score').notNull(),
    total: integer('total').notNull(),
    bestScore: integer('best_score').notNull(),
    attempts: integer('attempts').notNull().default(1),
    missed: jsonb('missed').notNull().default([]),
    ...timestamps,
  },
  (t) => [index('lesson_quiz_results_student_ix').on(t.studentId), check('lesson_quiz_results_score_ck', sql`${t.score} between 0 and ${t.total}`)],
);

/** The tutor's profile photo, seen by everyone who sees the tutor. In the database, so it stays in Kazakhstan. */
export const tutorPhotos = pgTable('tutor_photos', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  mime: text('mime').notNull(),
  bytes: bytea('bytes').notNull(),
  size: integer('size').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * A picture a tutor uploaded for a «labelled picture» set. Kept in the database (≤ 1 MB, JPEG/PNG/WebP, checked by
 * its first bytes), so it stays on our servers in Kazakhstan; served only to its owner and to people who may see a
 * set that uses it.
 */
export const studyPictures = pgTable('study_pictures', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerId: uuid('owner_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  mime: text('mime').notNull(),
  bytes: bytea('bytes').notNull(),
  size: integer('size').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * A tutor's own study set: words (`words`: en + translation) or a labelled picture (`picture`: a picture with points,
 * each with an English word). `shared` → other tutors see it in «Общие наборы» and can copy it.
 */
export const studySets = pgTable(
  'study_sets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    title: text('title').notNull(),
    level: text('level'),
    words: jsonb('words').notNull().default([]),
    pictureId: uuid('picture_id').references(() => studyPictures.id, { onDelete: 'set null' }),
    /** Points on the picture: x, y in percent of its size (0–100), the English word and its translation. */
    labels: jsonb('labels').notNull().default([]),
    shared: boolean('shared').notNull().default(false),
    ...timestamps,
  },
  (t) => [index('study_sets_owner_ix').on(t.ownerId), index('study_sets_shared_ix').on(t.shared), check('study_sets_kind_ck', sql`${t.kind} in ('words','picture')`)],
);

/** A tutor gave a set to a student (shows in the student's «Задания»). */
export const studySetAssignments = pgTable(
  'study_set_assignments',
  {
    setId: uuid('set_id')
      .notNull()
      .references(() => studySets.id, { onDelete: 'cascade' }),
    studentId: uuid('student_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tutorId: uuid('tutor_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** The student's best quiz result on this set (null = not tried yet). */
    bestScore: integer('best_score'),
    total: integer('total'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.setId, t.studentId] }), index('study_set_assignments_student_ix').on(t.studentId)],
);

/**
 * The launch plan in the admin «Статус платформы»: when each step was done. Manual steps are ticked by an admin;
 * automatic ones (email on, first lesson…) are recorded the first time the live check passes.
 */
export const launchItems = pgTable('launch_items', {
  key: text('key').primaryKey(),
  doneAt: timestamp('done_at', { withTimezone: true }),
  doneBy: uuid('done_by').references(() => users.id, { onDelete: 'set null' }),
  note: text('note').notNull().default(''),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** One row per week (Monday, Almaty): the platform status as it was, for «Прогресс по неделям». */
export const platformStatusWeeks = pgTable('platform_status_weeks', {
  weekStart: date('week_start').primaryKey(),
  data: jsonb('data').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Every admin action (and every look at one person's details): who, what, when, from where.
 * Required because admins see other people's personal data. Vault: `10 Бэкенд/10 …`.
 */
export const adminAuditLog = pgTable(
  'admin_audit_log',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    adminId: uuid('admin_id').references(() => users.id, { onDelete: 'set null' }),
    /** e.g. user.view, user.block, role.grant, tutor.status, tutor.subscription; cli.* when run on the server */
    action: text('action').notNull(),
    targetUserId: uuid('target_user_id').references(() => users.id, { onDelete: 'set null' }),
    details: jsonb('details').$type<Record<string, unknown>>(),
    ip: text('ip'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('admin_audit_log_created_ix').on(t.createdAt), index('admin_audit_log_target_ix').on(t.targetUserId, t.createdAt)],
);

/**
 * Breach detection: one row per security-relevant event (unusual admin login, failed-login burst, a dangerous admin
 * action, a brand-new admin). Admins are alerted by email the moment a `warn`/`alert` row is written; a daily job sums them up.
 */
export const securityEvents = pgTable(
  'security_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** admin_login | admin_login_new | failed_login_burst | admin_sensitive | new_admin */
    type: text('type').notNull(),
    severity: text('severity', { enum: ['info', 'warn', 'alert'] }).notNull(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    ip: text('ip'),
    details: jsonb('details').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('security_events_type_created_ix').on(t.type, t.createdAt), index('security_events_user_ix').on(t.userId, t.type)],
);

/**
 * A complaint about one lesson (lawyer task Б3, offer for students п. 5). Either person in the lesson can file one,
 * from the lesson start until RULES.complaints.windowDays after its end; the other person can answer once;
 * an admin moves it new → in_review → resolved | rejected.
 */
export const complaints = pgTable(
  'complaints',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    bookingId: uuid('booking_id')
      .notNull()
      .references(() => bookings.id, { onDelete: 'cascade' }),
    authorId: uuid('author_id')
      .notNull()
      .references(() => users.id),
    againstId: uuid('against_id')
      .notNull()
      .references(() => users.id),
    /** lesson_not_held | paid_no_lesson | behaviour | other */
    type: text('type').notNull(),
    text: text('text').notNull(),
    /** new | in_review | resolved | rejected */
    status: text('status').notNull().default('new'),
    reply: text('reply'),
    repliedAt: timestamp('replied_at', { withTimezone: true }),
    /** The admin's decision, shown to both people. */
    resolution: text('resolution'),
    handledBy: uuid('handled_by').references(() => users.id, { onDelete: 'set null' }),
    handledAt: timestamp('handled_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('complaints_booking_author_uq').on(t.bookingId, t.authorId),
    index('complaints_status_ix').on(t.status, t.createdAt),
    check('complaints_type_ck', sql`${t.type} in ('lesson_not_held','paid_no_lesson','behaviour','other')`),
    check('complaints_status_ck', sql`${t.status} in ('new','in_review','resolved','rejected')`),
  ],
);

// ---------------------------------------------------------------- notifications

/**
 * Outgoing notifications (email for now), a queue in Postgres: the jobs runner claims due rows with
 * FOR UPDATE SKIP LOCKED, sends, and retries with backoff. `dedupe_key` is unique, so the same event never sends twice.
 * Chosen over BullMQ: no extra process, works the same on KeyDB, survives restarts, easy to see for an admin.
 */
export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** booking_created | booking_cancelled | booking_paid_marked | lesson_reminder_24h | lesson_reminder_1h | subscription_7d | … */
    kind: text('kind').notNull(),
    dedupeKey: text('dedupe_key').notNull(),
    channel: text('channel').notNull().default('email'),
    /** Ids and times only (no names or contacts): the text is built when sending, in the person's language. */
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    /** queued | sending | sent | skipped | failed */
    status: text('status').notNull().default('queued'),
    attempts: integer('attempts').notNull().default(0),
    sendAfter: timestamp('send_after', { withTimezone: true }).notNull(),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    lastError: text('last_error'),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('notifications_dedupe_uq').on(t.dedupeKey),
    index('notifications_due_ix').on(t.status, t.sendAfter),
    index('notifications_user_ix').on(t.userId, t.createdAt),
    check('notifications_status_ck', sql`${t.status} in ('queued','sending','sent','skipped','failed')`),
    check('notifications_channel_ck', sql`${t.channel} in ('email','telegram')`),
  ],
);

/** A person's own Telegram chat with the UiLearn bot. The number only: no Telegram name, username or phone is kept. */
export const telegramLinks = pgTable(
  'telegram_links',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    chatId: text('chat_id').notNull(),
    /** Switched in the bot. Off = the messages go by email. */
    notifications: boolean('notifications').notNull().default(true),
    /** The person blocked the bot: emails again until they write to it. */
    blockedAt: timestamp('blocked_at', { withTimezone: true }),
    linkedAt: timestamp('linked_at', { withTimezone: true }).notNull(),
    ...timestamps,
  },
  (t) => [uniqueIndex('telegram_links_chat_uq').on(t.chatId)],
);

/** The one bot message about a lesson each person has now: a newer one replaces it, so the chat keeps a single working button. */
export const telegramLessonMessages = pgTable(
  'telegram_lesson_messages',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    bookingId: uuid('booking_id')
      .notNull()
      .references(() => bookings.id, { onDelete: 'cascade' }),
    messageId: bigint('message_id', { mode: 'number' }).notNull(),
    ...timestamps,
  },
  (t) => [primaryKey({ columns: [t.userId, t.bookingId] })],
);

/** What a person wants to receive. No row = defaults (everything on). */
export const notificationSettings = pgTable('notification_settings', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  lessonReminders: boolean('lesson_reminders').notNull().default(true),
  lessonUpdates: boolean('lesson_updates').notNull().default(true),
  subscriptionReminders: boolean('subscription_reminders').notNull().default(true),
  ...timestamps,
});

/**
 * One call to an AI model (vault `06 ИИ-учитель`). Never the prompt or the answer (decision №5 open): only who, what for,
 * which model, tokens, cost and time — for limits, the bill and spotting abuse. Kept with the account (deleted with it).
 */
export const aiUsage = pgTable(
  'ai_usage',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** lesson_plan | chat | game | story */
    feature: text('feature').notNull(),
    provider: text('provider').notNull(),
    model: text('model').notNull(),
    inputTokens: integer('input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    /** Cost in tiyn (1/100 tenge), rounded up. */
    costTiyn: integer('cost_tiyn').notNull().default(0),
    latencyMs: integer('latency_ms').notNull(),
    ok: boolean('ok').notNull(),
    /** Short error kind, never model text. */
    error: text('error'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('ai_usage_user_feature_ix').on(t.userId, t.feature, t.createdAt)],
);

// ---------------------------------------------------------------- learning (vault `01.2 Обучение`)

/** Level test question bank. `body` holds the question (English), options, key and explanation {kk, ru}. */
export const testQuestions = pgTable(
  'test_questions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Stable code from the seed, e.g. `pl-a1-g-01` (the seed adds missing ones by code). */
    code: text('code').notNull().unique(),
    /** placement | tutor_english */
    kind: text('kind').notNull().default('placement'),
    /** vocab | grammar | listening */
    section: text('section').notNull(),
    level: text('level').notNull(),
    /** choice | gap */
    type: text('type').notNull(),
    body: jsonb('body').notNull(),
    grammarTags: text('grammar_tags').array().notNull().default(sql`'{}'::text[]`),
    /** draft | active | disabled */
    status: text('status').notNull().default('active'),
    timesAnswered: integer('times_answered').notNull().default(0),
    timesCorrect: integer('times_correct').notNull().default(0),
    ...timestamps,
  },
  (t) => [
    index('test_questions_pick_ix').on(t.kind, t.status, t.level, t.section),
    check('test_questions_section_ck', sql`${t.section} in ('vocab','grammar','listening')`),
    check('test_questions_level_ck', sql`${t.level} in ('A1','A2','B1','B2','C1')`),
    check('test_questions_type_ck', sql`${t.type} in ('choice','gap')`),
    check('test_questions_status_ck', sql`${t.status} in ('draft','active','disabled')`),
  ],
);

export const testAttempts = pgTable(
  'test_attempts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull().default('placement'),
    /** in_progress | finished | expired */
    status: text('status').notNull().default('in_progress'),
    /** Where the adaptive walk is now. */
    currentLevel: text('current_level').notNull(),
    resultLevel: text('result_level'),
    /** Percent correct per section, e.g. {"vocab": 70, "grammar": 55}. */
    scores: jsonb('scores'),
    weakTags: text('weak_tags').array().notNull().default(sql`'{}'::text[]`),
    algoVersion: integer('algo_version').notNull().default(1),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    index('test_attempts_user_ix').on(t.userId, t.kind, t.createdAt),
    check('test_attempts_status_ck', sql`${t.status} in ('in_progress','finished','expired')`),
  ],
);

export const testAnswers = pgTable(
  'test_answers',
  {
    attemptId: uuid('attempt_id')
      .notNull()
      .references(() => testAttempts.id, { onDelete: 'cascade' }),
    questionId: uuid('question_id')
      .notNull()
      .references(() => testQuestions.id),
    seq: integer('seq').notNull(),
    /** The level the question was asked at (for the result). */
    level: text('level').notNull(),
    answer: jsonb('answer'),
    isCorrect: boolean('is_correct').notNull(),
    skipped: boolean('skipped').notNull().default(false),
    listens: integer('listens').notNull().default(0),
    ms: integer('ms'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.attemptId, t.questionId] }), uniqueIndex('test_answers_seq_ux').on(t.attemptId, t.seq)],
);

/** Spaced repetition: a word the student is learning (SM-2 style). */
export const userWords = pgTable(
  'user_words',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    en: text('en').notNull(),
    /** Lower-case `en` for "already in my words". */
    enKey: text('en_key').notNull(),
    tr: text('tr').notNull(),
    example: text('example'),
    /** lesson | ai_chat | story | game | tutor | self | test */
    source: text('source').notNull(),
    dueAt: timestamp('due_at', { withTimezone: true }).notNull(),
    intervalDays: real('interval_days').notNull().default(0),
    ease: real('ease').notNull().default(2.5),
    reps: integer('reps').notNull().default(0),
    lapses: integer('lapses').notNull().default(0),
    /** again | hard | good | easy */
    lastGrade: text('last_grade'),
    ...timestamps,
  },
  (t) => [uniqueIndex('user_words_key_ux').on(t.userId, t.enKey), index('user_words_due_ix').on(t.userId, t.dueAt)],
);

/** One marked mistake ("было → стало"). Vectors (pgvector) come with the AI chat. */
export const userMistakes = pgTable(
  'user_mistakes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Grammar topic code, e.g. `articles`, `present_perfect`. */
    tag: text('tag').notNull(),
    /** ai_chat | exercise | game | story | lesson | test | self */
    source: text('source').notNull(),
    sourceId: uuid('source_id'),
    wrong: text('wrong').notNull(),
    right: text('right').notNull(),
    explain: jsonb('explain'),
    /** ai | tutor | self | system */
    markedBy: text('marked_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('user_mistakes_user_ix').on(t.userId, t.tag, t.createdAt)],
);

/** One row per student per day (Almaty date): what feeds the streak and the 8-week chart. */
export const dailyActivity = pgTable(
  'daily_activity',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    day: date('day', { mode: 'string' }).notNull(),
    minutes: integer('minutes').notNull().default(0),
    speakingMinutes: integer('speaking_minutes').notNull().default(0),
    activities: integer('activities').notNull().default(0),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.day] })],
);

// ---------------------------------------------------------------- games and stories (vault `07 Игры и истории`)

/**
 * The shared library of AI-written games and stories. The same topic + level + format is served from here, so a
 * second student does not cost a new AI call. Only the topic text the student typed (scrubbed of contacts) is kept,
 * never who asked. `status`: checked = passed the second AI pass; approved = a methodologist pinned it;
 * hidden = taken down after a report (never served again).
 */
export const generatedContent = pgTable(
  'generated_content',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** game | story */
    kind: text('kind').notNull(),
    /** Lookup key: kind-specific (format, level, length… and the normalised topic). */
    key: text('key').notNull(),
    topic: text('topic').notNull(),
    level: text('level').notNull(),
    /** Game template id or story format. */
    template: text('template').notNull(),
    body: jsonb('body').notNull(),
    /** checked | approved | hidden */
    status: text('status').notNull().default('checked'),
    /** ai | sample */
    source: text('source').notNull().default('ai'),
    served: integer('served').notNull().default(0),
    ...timestamps,
  },
  (t) => [index('generated_content_key_ix').on(t.kind, t.key, t.status)],
);

/** A student's book: chapters of one story, continued with the AI (the passport keeps the plot). */
export const storyBooks = pgTable(
  'story_books',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    format: text('format').notNull(),
    level: text('level').notNull(),
    topic: text('topic').notNull(),
    /** The questionnaire answers (topic, mood, length…), used for the next chapter. */
    answers: jsonb('answers').notNull(),
    ...timestamps,
  },
  (t) => [index('story_books_user_ix').on(t.userId, t.updatedAt)],
);

export const storyChapters = pgTable(
  'story_chapters',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    bookId: uuid('book_id')
      .notNull()
      .references(() => storyBooks.id, { onDelete: 'cascade' }),
    chapter: integer('chapter').notNull(),
    story: jsonb('story').notNull(),
    contentId: uuid('content_id').references(() => generatedContent.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('story_chapters_book_ux').on(t.bookId, t.chapter)],
);

/** One finished game: feeds "games played" on the progress page (minutes go to daily_activity, mistakes to user_mistakes). */
export const gameResults = pgTable(
  'game_results',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    template: text('template').notNull(),
    topic: text('topic').notNull(),
    level: text('level').notNull(),
    score: integer('score').notNull(),
    maxScore: integer('max_score').notNull(),
    correct: integer('correct').notNull(),
    total: integer('total').notNull(),
    minutes: integer('minutes').notNull(),
    contentId: uuid('content_id').references(() => generatedContent.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('game_results_user_ix').on(t.userId, t.createdAt)],
);

/** «Сообщить об ошибке» in a game or story → the admin/methodologist queue, with a copy of what the student saw. */
export const contentReports = pgTable(
  'content_reports',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** game | story */
    kind: text('kind').notNull(),
    contentId: uuid('content_id').references(() => generatedContent.id, { onDelete: 'set null' }),
    /** The game or story JSON exactly as shown. */
    body: jsonb('body').notNull(),
    topic: text('topic').notNull(),
    level: text('level').notNull(),
    template: text('template').notNull(),
    /** Where (stage/round or block), optional. */
    place: text('place'),
    comment: text('comment'),
    /** open | hidden (content taken down) | dismissed */
    status: text('status').notNull().default('open'),
    resolvedBy: uuid('resolved_by').references(() => users.id, { onDelete: 'set null' }),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('content_reports_status_ix').on(t.status, t.createdAt)],
);

// ---------------------------------------------------------------- site analytics (admin «Аналитика»)

/**
 * What visitors do on the site: page views, time on a page, how far they scrolled, what they clicked.
 * `visitorId` is a random id kept in the browser (no cookie, no IP, no fingerprint); `userId` is set only when the
 * visitor is signed in. Never typed text or form values. Raw rows are deleted after RULES.analytics.keepDays.
 */
export const siteEvents = pgTable(
  'site_events',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    visitorId: uuid('visitor_id').notNull(),
    /** One visit: a new one starts after 30 minutes without activity. */
    sessionId: uuid('session_id').notNull(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    /** view | leave | click */
    type: text('type').notNull(),
    /** Path without the language prefix and without query, e.g. /tutors/123 → /tutors/:id */
    path: text('path').notNull(),
    lang: text('lang'),
    /** Host of the site the visitor came from (first view of a visit only). */
    referrer: text('referrer'),
    utmSource: text('utm_source'),
    utmMedium: text('utm_medium'),
    utmCampaign: text('utm_campaign'),
    /** mobile | tablet | desktop */
    device: text('device'),
    browser: text('browser'),
    os: text('os'),
    screenW: integer('screen_w'),
    /** leave: time on the page with the tab visible. */
    durationMs: integer('duration_ms'),
    /** leave: deepest scroll, 0–100. */
    scrollPct: integer('scroll_pct'),
    /** click: the button or link text (60 chars), or its aria-label. */
    label: text('label'),
    /** click: where a link goes (path only). */
    target: text('target'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('site_events_created_ix').on(t.createdAt),
    index('site_events_session_ix').on(t.sessionId, t.createdAt),
    index('site_events_user_ix').on(t.userId, t.createdAt),
    check('site_events_type_ck', sql`${t.type} in ('view','leave','click')`),
  ],
);

/**
 * Running costs of the platform the owner types in (server, domain, ElevenLabs plan, email…). AI calls are counted
 * on their own in ai_usage. `period`: monthly | yearly | once (once = paid on starts_on).
 */
export const platformExpenses = pgTable(
  'platform_expenses',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    /** server | domain | ai | voice | email | sms | video | design | legal | marketing | other */
    category: text('category').notNull(),
    amountKzt: integer('amount_kzt').notNull(),
    period: text('period').notNull(),
    startsOn: date('starts_on', { mode: 'string' }).notNull(),
    endsOn: date('ends_on', { mode: 'string' }),
    note: text('note').notNull().default(''),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (t) => [
    check('platform_expenses_period_ck', sql`${t.period} in ('monthly','yearly','once')`),
    check('platform_expenses_amount_ck', sql`${t.amountKzt} >= 0`),
  ],
);
