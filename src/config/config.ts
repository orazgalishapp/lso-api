import { z } from 'zod';

const bool = z
  .enum(['true', 'false', '1', '0'])
  .transform((v) => v === 'true' || v === '1');

const schema = z
  .object({
    /** Required, no default: a lost setting must not silently switch off the production checks below. */
    NODE_ENV: z.enum(['development', 'test', 'production'], { message: 'NODE_ENV must be set to development, test or production' }),
    PORT: z.coerce.number().int().positive().default(3001),
    DATABASE_URL: z.string().min(1),
    REDIS_URL: z.string().min(1),
    OTP_PEPPER: z.string().min(32, 'OTP_PEPPER must be at least 32 characters'),
    /**
     * AI (vault 05, decision №4 "data to a foreign AI"). `fake` = built-in deterministic answers, nothing leaves the server.
     * `anthropic` needs the key AND AI_EXTERNAL_APPROVED=true (set only after decision №4 and the updated privacy policy).
     */
    AI_PROVIDER: z.enum(['fake', 'anthropic']).default('fake'),
    AI_EXTERNAL_APPROVED: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
    ANTHROPIC_API_KEY: z.string().min(10).optional(),
    AI_MODEL: z.string().min(3).default('claude-opus-5-5'),
    /** For the cost log only (USD → tenge). Update now and then. */
    AI_USD_KZT: z.coerce.number().positive().default(520),
    /**
     * Speaking club partner voices (ElevenLabs). Only the partner's English line is sent, never the student's voice or
     * words. No key = the site uses the browser's own voice.
     */
    ELEVENLABS_API_KEY: z.preprocess((v) => (v === '' ? undefined : v), z.string().min(10).optional()),
    ELEVENLABS_MODEL: z.string().min(3).default('eleven_flash_v2_5'),
    /** Асель's Russian in lessons (needs the Azure key too, for the English words): the more natural model. */
    ELEVENLABS_RU_MODEL: z.string().min(3).default('eleven_multilingual_v2'),
    /** No more ElevenLabs Russian than this many characters a month, then Azure reads it. Default = the $6 plan. */
    ELEVENLABS_RU_MONTHLY_CHARS: z.coerce.number().int().nonnegative().default(75_000),
    /** Folder for recordings of ready-made lesson lines (a Docker volume on the server). Empty = memory only. */
    VOICE_STORE_DIR: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
    /**
     * Azure AI Speech: used for every partner and for Асель in lessons when both are set (before ElevenLabs).
     * The region is part of the address, so only plain region names pass (e.g. westeurope).
     */
    AZURE_SPEECH_KEY: z.preprocess((v) => (v === '' ? undefined : v), z.string().min(10).optional()),
    AZURE_SPEECH_REGION: z.preprocess((v) => (v === '' ? undefined : v), z.string().regex(/^[a-z0-9]{3,40}$/).optional()),
    /** No more than this many characters a month for the whole site, then the browser voice. Default = the free tier. */
    AZURE_SPEECH_MONTHLY_CHARS: z.coerce.number().int().nonnegative().default(500_000),
    /** Secret for pseudonyms sent to the AI provider instead of user ids. Falls back to OTP_PEPPER. */
    AI_PSEUDONYM_PEPPER: z.string().min(32).optional(),
    ALLOWED_ORIGINS: z
      .string()
      .default('http://localhost:3000')
      .transform((v) =>
        v
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      ),
    SESSION_COOKIE_SECURE: bool.default(true),
    /** The website address, for links in emails. */
    SITE_URL: z.url().default('http://localhost:3000'),
    TRUST_PROXY: z.string().default('loopback'),
    SMS_PROVIDER: z.enum(['log']).default('log'),
    /**
     * Sign-in by phone (SMS costs money). off: email only, for everyone (founder's decision 2026-12-11);
     * tutors_only: phone sign-up only for tutors; everyone: phone for all.
     */
    PHONE_AUTH: z.enum(['off', 'tutors_only', 'everyone']).default('off'),
    EMAIL_PROVIDER: z.enum(['log', 'smtp']).default('log'),
    /** EMAIL_PROVIDER=smtp: any SMTP server (a Kazakh mail service in production, Mailpit from docker compose locally). */
    SMTP_HOST: z.string().min(1).optional(),
    SMTP_PORT: z.coerce.number().int().positive().default(587),
    SMTP_SECURE: bool.default(false),
    SMTP_USER: z.string().min(1).optional(),
    SMTP_PASS: z.string().min(1).optional(),
    EMAIL_FROM: z.string().min(3).default('UiLearn <no-reply@lso.local>'),
    DEV_LOG_CODES: bool.default(false),
    /**
     * Local testing without SMS/email: the code is returned in the API answer (`devCode`).
     * In production only with CLOSED_BETA=true and DEV_CODE_EMAILS limited to `.test` addresses.
     */
    DEV_SHOW_CODES: bool.default(false),
    /**
     * Who may see on-screen codes: exact emails and/or `@domain` endings, comma separated (e.g. `@uilearn.test`).
     * Empty = everyone (local development only). When set, phone codes are never shown.
     */
    DEV_CODE_EMAILS: z
      .string()
      .default('')
      .transform((v) =>
        v
          .split(',')
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean),
      ),
    /**
     * Closed beta on the live server (site behind a password, no email provider yet): allows EMAIL_PROVIDER=log and
     * allowlisted on-screen codes in production. Remove once real email is connected.
     */
    CLOSED_BETA: bool.default(false),
    /** What the web proxy does (deploy/.env ACCESS): `password` = closed beta behind the site password, `open` = public. For the admin status page only. */
    SITE_ACCESS: z.enum(['password', 'open']).default('password'),
    /**
     * The UiLearn bot for students and teachers. No token = the bot is off and the site hides it.
     * Set on the server with deploy/set-telegram-bot.sh, never in git. Not the monitoring bot (.env.monitor).
     */
    TELEGRAM_BOT_TOKEN: z.preprocess((v) => (v === '' ? undefined : v), z.string().regex(/^\d+:[\w-]{30,}$/, 'TELEGRAM_BOT_TOKEN does not look like a bot token').optional()),
    TELEGRAM_BOT_USERNAME: z.string().regex(/^\w{5,32}$/).default('uiLearn_bot'),
    /** Sets of lessons with Асель for students (and trial reminders). Off = the site does not offer them; recorded payments still count. */
    STUDENT_PLAN: z.enum(['off', 'on']).default('off'),
    /** The school's own Kaspi Pay link (button and QR on the payment page). Without it the sets are not offered. */
    KASPI_PAY_URL: z.preprocess((v) => (v === '' ? undefined : v), z.string().regex(/^https:\/\/pay\.kaspi\.kz\/pay\/\w+$/, 'KASPI_PAY_URL must look like https://pay.kaspi.kz/pay/…').optional()),
    SMS_DAILY_BUDGET: z.coerce.number().int().nonnegative().default(2000),
    PASSWORD_DENYLIST_PATH: z.string().optional(),
    /**
     * Secret for the hash kept in the consent journal after an account is anonymised (lawyer task Б6).
     * Never in git; set on the server with deploy/set-secret.sh. Required in production.
     */
    CONSENT_EMAIL_PEPPER: z.string().min(32, 'CONSENT_EMAIL_PEPPER must be at least 32 characters').optional(),
    /** Video (LiveKit). All four are needed; without them video endpoints answer 503 (refused in production). */
    LIVEKIT_URL: z.url().optional(),
    LIVEKIT_PUBLIC_URL: z.url().optional(),
    LIVEKIT_API_KEY: z.string().min(1).optional(),
    LIVEKIT_API_SECRET: z.string().min(32, 'LIVEKIT_API_SECRET must be at least 32 characters').optional(),
    /**
     * Lesson recordings, LOCAL DEVELOPMENT: the folder where LiveKit Egress writes files, as this API sees it
     * (docker compose mounts ./.recordings), and the same folder as Egress sees it. Without it recording is off.
     * Production will use S3-compatible storage in Kazakhstan instead (refused here until that exists).
     */
    RECORDINGS_DIR: z.string().min(1).optional(),
    RECORDINGS_EGRESS_DIR: z.string().min(1).default('/out'),
    /**
     * Where recordings are kept: local (the RECORDINGS_DIR folder, development) or s3 (S3-compatible storage in Kazakhstan,
     * e.g. PS Object Storage). With s3 the five S3_* values below are needed; keys are set on the server, never in git.
     */
    RECORDINGS_STORAGE: z.enum(['local', 's3']).default('local'),
    S3_ENDPOINT: z.url().optional(),
    S3_REGION: z.string().min(1).default('kz-ala-1'),
    S3_RECORDINGS_BUCKET: z.string().min(3).optional(),
    S3_ACCESS_KEY_ID: z.string().min(1).optional(),
    S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
    /** Database connections per process. */
    DB_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
  })
  .superRefine((c, ctx) => {
    if (c.NODE_ENV === 'production' && c.DEV_LOG_CODES) {
      ctx.addIssue({ code: 'custom', message: 'DEV_LOG_CODES is not allowed in production', path: ['DEV_LOG_CODES'] });
    }
    if (c.NODE_ENV === 'production' && c.DEV_SHOW_CODES) {
      // Only reserved `.test` addresses (they can never be a real inbox), so no real account can be taken over.
      const safe = c.DEV_CODE_EMAILS.length > 0 && c.DEV_CODE_EMAILS.every((e) => e.endsWith('.test'));
      if (!c.CLOSED_BETA || !safe) {
        ctx.addIssue({
          code: 'custom',
          message: 'DEV_SHOW_CODES in production needs CLOSED_BETA=true and DEV_CODE_EMAILS with only .test addresses',
          path: ['DEV_SHOW_CODES'],
        });
      }
    }
    if (c.NODE_ENV === 'production' && c.PHONE_AUTH !== 'off' && c.SMS_PROVIDER === 'log') {
      ctx.addIssue({ code: 'custom', message: 'A real SMS provider is required in production when PHONE_AUTH is on', path: ['SMS_PROVIDER'] });
    }
    if (c.NODE_ENV === 'production' && c.EMAIL_PROVIDER === 'log' && !c.CLOSED_BETA) {
      ctx.addIssue({ code: 'custom', message: 'A real email provider is required in production', path: ['EMAIL_PROVIDER'] });
    }
    if (c.NODE_ENV === 'production' && !c.CONSENT_EMAIL_PEPPER) {
      ctx.addIssue({ code: 'custom', message: 'CONSENT_EMAIL_PEPPER is required in production', path: ['CONSENT_EMAIL_PEPPER'] });
    }
    if (c.EMAIL_PROVIDER === 'smtp' && !c.SMTP_HOST) {
      ctx.addIssue({ code: 'custom', message: 'SMTP_HOST is required when EMAIL_PROVIDER=smtp', path: ['SMTP_HOST'] });
    }
    if (c.NODE_ENV === 'production' && c.EMAIL_PROVIDER === 'smtp' && !(c.SMTP_USER && c.SMTP_PASS)) {
      ctx.addIssue({ code: 'custom', message: 'SMTP_USER and SMTP_PASS are required in production', path: ['SMTP_USER'] });
    }
    const lk = [c.LIVEKIT_URL, c.LIVEKIT_PUBLIC_URL, c.LIVEKIT_API_KEY, c.LIVEKIT_API_SECRET];
    if (lk.some(Boolean) && !lk.every(Boolean)) {
      ctx.addIssue({ code: 'custom', message: 'Set all four LIVEKIT_* variables, or none', path: ['LIVEKIT_URL'] });
    }
    if (c.NODE_ENV === 'production' && !lk.every(Boolean)) {
      ctx.addIssue({ code: 'custom', message: 'LiveKit (LIVEKIT_*) is required in production', path: ['LIVEKIT_URL'] });
    }
    if (c.AI_PROVIDER === 'anthropic' && !c.ANTHROPIC_API_KEY) {
      ctx.addIssue({ code: 'custom', message: 'AI_PROVIDER=anthropic needs ANTHROPIC_API_KEY', path: ['ANTHROPIC_API_KEY'] });
    }
    if (c.AI_PROVIDER === 'anthropic' && !c.AI_EXTERNAL_APPROVED) {
      ctx.addIssue({ code: 'custom', message: 'AI_PROVIDER=anthropic needs AI_EXTERNAL_APPROVED=true (decision №4 first)', path: ['AI_PROVIDER'] });
    }
    if (c.RECORDINGS_STORAGE === 's3' && !(c.S3_ENDPOINT && c.S3_RECORDINGS_BUCKET && c.S3_ACCESS_KEY_ID && c.S3_SECRET_ACCESS_KEY)) {
      ctx.addIssue({ code: 'custom', message: 'RECORDINGS_STORAGE=s3 needs S3_ENDPOINT, S3_RECORDINGS_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY', path: ['RECORDINGS_STORAGE'] });
    }
    if (c.NODE_ENV === 'production' && c.RECORDINGS_DIR) {
      ctx.addIssue({ code: 'custom', message: 'Local recording files are for development only; production needs storage in Kazakhstan', path: ['RECORDINGS_DIR'] });
    }
    if (c.NODE_ENV === 'production' && c.LIVEKIT_PUBLIC_URL && !c.LIVEKIT_PUBLIC_URL.startsWith('wss://')) {
      ctx.addIssue({ code: 'custom', message: 'LIVEKIT_PUBLIC_URL must be wss:// in production', path: ['LIVEKIT_PUBLIC_URL'] });
    }
  });

export type AppConfig = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join('.') || '(config)'}: ${i.message}`);
    throw new Error(`Invalid configuration:\n${lines.join('\n')}`);
  }
  return parsed.data;
}

/** Product rules that the admin will later edit in app_settings. */
export const RULES = {
  levelTest: { questions: 22, retakeDays: 30, keepHours: 24, startLevel: 'A2', passPercent: 60, minPerLevel: 2, levels: ['A1', 'A2', 'B1', 'B2', 'C1'] as string[] },
  words: { maxPerUser: 5000, perDay: 200 },
  progress: { maxMinutesPerPing: 30, weeks: 8 },
  ai: {
    /** Daily AI lesson plans per tutor when the tariff table has no row (`teacher` tariff, feature ai_lesson_plans_per_day). */
    lessonPlansPerDay: 10,
    lessonPlansPerHour: 20,
    /** «Сделать урок с ИИ» from photos: at most this many per request, each at most this many base64 characters (~1.1 MB). */
    lessonPhotos: { max: 3, maxBase64Chars: 1_500_000 },
    /** Speaking club: AI turns per person per hour (the daily cap is the tariff's club_turns_per_day). */
    clubTurnsPerHour: 120,
    maxOutputTokens: 16_000,
    /** USD per million tokens, for the cost log (list prices; an unknown model is logged at the Opus price). */
    priceUsdPerMTok: { input: 4, output: 20 } as Record<'input' | 'output', number>,
    priceByModel: {
      'claude-opus-5-5': { input: 4, output: 20 },
      'claude-sonnet-5-5': { input: 2, output: 10 },
      'claude-haiku-5-5': { input: 0.1, output: 0.5 },
    } as Record<string, Record<'input' | 'output', number>>,
    timeoutMs: 120_000,
  },
  otp: {
    codeLength: 6,
    smsTtlSec: 5 * 60,
    emailTtlSec: 15 * 60,
    resendAfterSec: 45,
    maxWrongAttempts: 3,
    blockSec: 10 * 60,
    perDestinationPerHour: 5,
    perDestinationPerDay: 10,
    smsPerIpPerHour: 10,
    emailPerIpPerHour: 20,
  },
  login: { failuresPerWindow: 5, windowSec: 15 * 60, perIpPerHour: 20 },
  session: { slidingDays: 60, absoluteDays: 180, adminHours: 12, touchEverySec: 60 * 60 },
  resetTokenTtlSec: 10 * 60,
  /** After a fresh code, dangerous actions are allowed for this long. */
  reauthTtlSec: 10 * 60,
  deletionGraceDays: 30,
  exportsPerDay: 1,
  underageBlockSec: 24 * 60 * 60,
  /** Decision 4A (2026-12-12): 16+ only, no parent-consent flow. */
  minAge: 16,
  /** Teachers sign a contract with UiLearn: 18+. */
  tutorMinAge: 18,
  password: { minLength: 8, maxLength: 128 },
  leadsPerIpPerHour: 5,
  idempotencyTtlSec: 24 * 60 * 60,
  /** Kazakh mobile prefixes that can receive SMS. */
  smsPhoneRegex: /^\+77(0[0-8]|47|5[01]|6[0-4]|7[15-8])\d{7}$/,
  timezone: 'Asia/Almaty',
  video: {
    /** "Check camera and microphone" room: one person, short-lived. */
    deviceCheckTtlSec: 15 * 60,
    deviceCheckEmptyTimeoutSec: 60,
    deviceChecksPerUserPerHour: 20,
    /** Saved webhook events (contain user ids) are deleted after this many days by jobs:purge. */
    webhookRetentionDays: 30,
  },
  /** Lessons with a tutor. Values the vault calls "settings" live here until the admin settings screen exists. */
  /** What a tutor pays UiLearn. Vault: `10 Бэкенд/09 Модель — подписка для преподавателей`. */
  tutorSubscription: {
    priceKzt: 14_673,
    /** The catalogue warns the tutor this many days before the end. */
    warnDays: 5,
  },
  /** Sets of individual lessons with Асель + speaking club passes (founder, 2026-12-23). */
  studentPlan: {
    sets: [
      { lessons: 3, priceKzt: 3_990, clubPasses: 1 },
      { lessons: 6, priceKzt: 6_990, clubPasses: 2 },
      { lessons: 9, priceKzt: 8_990, clubPasses: 3 },
      { lessons: 12, priceKzt: 10_690, clubPasses: 4 },
    ],
    validDays: 30,
    warnDays: 3,
    /** One lesson of the set = this course lesson for so long, however many times the page is opened again … */
    lessonOpenHours: 48,
    /** … and at most so many messages (a normal lesson is about 40). */
    turnsPerLesson: 120,
    clubPassMin: 30,
  },
  lessons: {
    durationMin: 50,
    /** Start times on a 15-minute grid (09:00, 09:15, …). */
    startStepMin: 15,
    /** Book at least this long before the start. */
    minLeadMin: 120,
    maxAheadDays: 60,
    /** The room opens this many minutes before the start and stays open this long after the end. */
    roomOpensBeforeMin: 10,
    roomClosesAfterMin: 10,
    /** Cancelling later than this is a "late cancel" (what it costs is decided with payments). */
    freeCancelHours: 12,
    /** Student + tutor + one spare place for the recorder (and a reconnecting device). */
    roomMaxParticipants: 3,
    /** The room closes this long after the last person leaves. */
    roomEmptyTimeoutSec: 5 * 60,
    bookingsPerUserPerHour: 20,
    /** Kazakhstan time (one zone since 2024, no daylight saving): tutors' week templates are in it. */
    tzOffsetMin: 300,
    tzName: 'Asia/Almaty',
    /** Free start times offered to students: every 30 minutes inside the tutor's windows. */
    slotStepMin: 30,
    /** How far ahead one slots request may look. */
    slotsMaxDays: 14,
    /** Windows in one tutor's week template. */
    maxAvailabilityRules: 42,
    /** Lesson plans one tutor can keep. */
    maxPlansPerTutor: 200,
    joinsPerUserPerHour: 60,
    /** «Завершить урок» while the student never came: allowed only this long after the start (the tutor waited). */
    finishNoStudentWaitMin: 15,
  },
  /** «Предложить урок»: a tutor suggests a time, the student accepts. */
  lessonOffers: {
    /** The student can answer this long (and never later than the booking lead time before the lesson). */
    ttlHours: 24,
    /** A time is offered only if the student has at least this long to answer. */
    minAnswerMin: 30,
    maxOpenPerStudent: 3,
    perTutorPerHour: 40,
  },
  /** Students rate finished lessons. */
  ratings: {
    /** The student can rate (and change the rating) this many days after the lesson. */
    editDays: 7,
    /** The catalog shows a tutor's average only from this many ratings. */
    minForAverage: 3,
    tags: ['clear', 'useful', 'friendly', 'good_pace', 'too_fast', 'too_slow', 'tech_problems', 'late_start'] as const,
    commentMax: 500,
  },
  /** Notification emails. */
  telegram: {
    /** Student ↔ tutor messages through the bot: the bot waits this long for the text; longest text; how many an hour. */
    writeTtlSec: 15 * 60, writeMaxChars: 1500, writesPerHour: 30,
    linkTtlSec: 10 * 60, linksPerHour: 10, perChatPerMinute: 60, lessonsShown: 20, studentsPerPage: 8,
    /** «Опоздаю на … минут» in the lesson message, from this long before the start. */
    lateMinutes: [5, 10], lateFromMin: 70,
    /** «Войти на урок» signs the person in: the signed address from Telegram is accepted this long, once. */
    enterMaxAgeSec: 120, entersPerHour: 60 },
  notifications: {
    /** Lesson reminders: this long before the start (each only if the lesson was booked earlier than that). */
    reminderHours: [24, 1],
    /** Tutor subscription: days before the end (and on the day it ends). */
    subscriptionDays: [7, 1],
    /** Student plan: days before a set with lessons left ends (and when it has ended). */
    planDays: [3, 1],
    /** One reminder this many days after the last lesson of a set. */
    planComebackDays: 3,
    maxAttempts: 5,
    /** Retry after 5, 10, 20, 40 minutes. */
    retryBaseMin: 5,
    batch: 100,
  },
  /** Complaints about a lesson (offer for students п. 5). */
  complaints: { windowDays: 14, textMax: 2000, replyMax: 2000, perUserPerDay: 10 },
  /**
   * Tutor reliability (lawyer task Б2): no-shows and late cancellations by the tutor in the last `windowDays`.
   * At `alertAt` the admin is told; the platform never switches a tutor off by itself.
   */
  tutorStrikes: { windowDays: 30, alertAt: 3 },
  /** How long journals are kept (lawyer tasks Б6, Б9). Deleted by the hourly jobs. */
  retention: {
    /** Consent journal: this many years after the account was anonymised. */
    consentYearsAfterDeletion: 3,
    /** Admin action log: this many years from each entry. */
    adminLogYears: 3,
    /** Journal of sent codes. */
    otpDays: 90,
    /** Ended (expired or revoked) sign-in sessions. */
    endedSessionDays: 30,
    /** Raw site analytics events (pages, clicks, time). */
    siteEventsDays: 400,
  },
  /** Site analytics collector (admin «Аналитика»). */
  analytics: {
    /** Events in one request. */
    maxBatch: 50,
    /** Requests per browser id per hour, and per IP per hour (IP is used only for this counter, never stored). */
    perVisitorPerHour: 600,
    perIpPerHour: 3000,
  },
  /** What the tutor marks during a lesson (words, mistakes, slides, stages, games) for the lesson page. */
  lessonNotes: {
    /** Per lesson, all kinds together. */
    maxPerLesson: 300,
    /** The tutor can still add or take back words and mistakes this long after the room closes. */
    editHoursAfter: 24,
  },
  /** Lesson recordings (only when both people said yes). */
  recordings: {
    /** Deleted automatically after this many days. Placeholder until the lawyer names the period. */
    keepDays: 30,
    /** One lesson can be recorded in parts (consent withdrawn and given again); this caps the parts. */
    maxPerLesson: 5,
    /** "grid": both people side by side. */
    layout: 'grid',
  },
} as const;
