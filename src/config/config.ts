import { z } from 'zod';

const bool = z
  .enum(['true', 'false', '1', '0'])
  .transform((v) => v === 'true' || v === '1');

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(3001),
    DATABASE_URL: z.string().min(1),
    REDIS_URL: z.string().min(1),
    OTP_PEPPER: z.string().min(32, 'OTP_PEPPER must be at least 32 characters'),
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
    TRUST_PROXY: z.string().default('loopback'),
    SMS_PROVIDER: z.enum(['log']).default('log'),
    EMAIL_PROVIDER: z.enum(['log']).default('log'),
    DEV_LOG_CODES: bool.default(false),
    SMS_DAILY_BUDGET: z.coerce.number().int().nonnegative().default(2000),
    PASSWORD_DENYLIST_PATH: z.string().optional(),
  })
  .superRefine((c, ctx) => {
    if (c.NODE_ENV === 'production' && c.DEV_LOG_CODES) {
      ctx.addIssue({ code: 'custom', message: 'DEV_LOG_CODES is not allowed in production', path: ['DEV_LOG_CODES'] });
    }
    if (c.NODE_ENV === 'production' && (c.SMS_PROVIDER === 'log' || c.EMAIL_PROVIDER === 'log')) {
      ctx.addIssue({ code: 'custom', message: 'Real SMS and email providers are required in production' });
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
  minAge: 18,
  password: { minLength: 8, maxLength: 128 },
  leadsPerIpPerHour: 5,
  idempotencyTtlSec: 24 * 60 * 60,
  /** Kazakh mobile prefixes that can receive SMS. */
  smsPhoneRegex: /^\+77(0[0-8]|47|5[01]|6[0-4]|7[15-8])\d{7}$/,
  timezone: 'Asia/Almaty',
} as const;
