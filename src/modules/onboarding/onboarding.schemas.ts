import { z } from 'zod';

/** Option codes match the 3-step questionnaire (vault: «02 Ученик/Анкета после регистрации»). */
export const GOALS = ['career', 'relocation_study', 'travel', 'conversation'] as const;
export const OBSTACLES = ['fear_of_speaking', 'no_time', 'expensive', 'unclear_explanations', 'boring'] as const;
export const MINUTES = [10, 20, 30, 60] as const;
/** What the student likes: Асель builds lesson examples and role-plays around it. */
export const INTERESTS = ['football', 'sport', 'music', 'films', 'games', 'cooking', 'travel', 'tech', 'business', 'fashion', 'books', 'science'] as const;

const uniqueList = <T extends readonly [string, ...string[]]>(values: T, max: number) =>
  z
    .array(z.enum(values))
    .max(max)
    .refine((xs) => new Set(xs).size === xs.length, 'duplicates');

export const onboardingRequest = z
  .object({
    goals: uniqueList(GOALS, GOALS.length).optional().default([]),
    minutesPerDay: z
      .union(MINUTES.map((m) => z.literal(m)) as unknown as [z.ZodLiteral<10>, z.ZodLiteral<20>, z.ZodLiteral<30>, z.ZodLiteral<60>])
      .nullable()
      .optional()
      .default(null),
    /** Local "HH:MM" in the user's timezone, 5-minute steps. */
    reminderTime: z
      .string()
      .regex(/^([01][0-9]|2[0-3]):[0-5][05]$/)
      .nullable()
      .optional()
      .default(null),
    pastObstacles: uniqueList(OBSTACLES, OBSTACLES.length).optional().default([]),
    interests: uniqueList(INTERESTS, INTERESTS.length).optional().default([]),
    /** Interests in the student's own words ("Formula 1, K-pop"). */
    interestsOther: z.string().trim().max(100).optional().default(''),
    startFrom: z.enum(['test', 'beginner']).optional().default('test'),
  })
  .strict();

export type OnboardingRequest = z.output<typeof onboardingRequest>;

/** The same codes as the tutors' TUTOR_EXPLAIN_LANGS (a test checks it). */
export const SPOKEN_LANGS = ['kk', 'ru', 'en', 'uz', 'ky', 'tr', 'zh'] as const;
export const languagesRequest = z.strictObject({
  explainLang: z.enum(['kk', 'ru']),
  spokenLanguages: uniqueList(SPOKEN_LANGS, SPOKEN_LANGS.length),
});
