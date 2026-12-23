/**
 * Reference data that must exist in every environment.
 * Prices and limits are test values from the website (2026-12-03); the admin
 * panel will own them later. Kazakh texts are drafts copied from lso-web.
 */
import type { Localized } from '../infra/db/schema.js';

const DOCS_VERSION = '2026-12-01';
const page = (slug: string): Localized => ({ kk: `/kk/legal/${slug}`, ru: `/ru/legal/${slug}` });

export const consentDocumentsSeed = [
  {
    kind: 'personal_data',
    title: { kk: 'Жеке деректерді өңдеуге келісім', ru: 'Согласие на обработку персональных данных' },
    url: page('consent'),
    requiredForSignup: true,
  },
  { kind: 'offer', title: { kk: 'Жария оферта', ru: 'Публичная оферта' }, url: page('offer'), requiredForSignup: true },
  { kind: 'rules', title: { kk: 'Платформа ережелері', ru: 'Правила платформы' }, url: page('rules'), requiredForSignup: true },
  {
    kind: 'marketing',
    title: { kk: 'Жаңалықтар таратылымы', ru: 'Рассылка новостей' },
    url: page('privacy'),
    requiredForSignup: false,
  },
  {
    kind: 'b2b_lead_processing',
    title: { kk: 'Жеке деректерді өңдеуге келісім', ru: 'Согласие на обработку персональных данных' },
    url: page('consent'),
    requiredForSignup: false,
  },
  {
    kind: 'lesson_recording',
    title: { kk: 'Сабақтарды жазу', ru: 'Запись уроков' },
    url: page('recording'),
    requiredForSignup: false,
  },
  {
    kind: 'ai_external_processing',
    title: { kk: 'ЖИ-ді пайдалану', ru: 'Использование ИИ' },
    url: page('ai'),
    requiredForSignup: false,
  },
  {
    // Lawyer task Б4: the tutor agrees that their own students see the Kaspi number (asked when the number is entered).
    kind: 'tutor_payment_display',
    title: { kk: 'Kaspi нөмірін өз оқушыларыма көрсетуге келісім', ru: 'Согласие показывать номер Kaspi моим ученикам' },
    url: page('tutor-agreement'),
    requiredForSignup: false,
  },
  {
    // Telegram's servers are abroad: asked when a person links the bot. Draft text, waits for the lawyer.
    kind: 'telegram_link',
    title: { kk: 'Telegram-ботқа деректерді жіберуге келісім', ru: 'Согласие на передачу данных в Telegram-бот' },
    url: page('telegram'),
    requiredForSignup: false,
  },
  {
    kind: 'tutor_contract',
    title: { kk: 'Оқытушымен шарт', ru: 'Договор с преподавателем' },
    url: page('tutor-agreement'),
    requiredForSignup: false,
  },
].map((d) => ({ ...d, version: DOCS_VERSION, publishedAt: new Date('2026-12-01T00:00:00Z') }));

/** Documents every new account must accept. */
export const REQUIRED_SIGNUP_KINDS = ['personal_data', 'offer', 'rules'] as const;

type TariffSeed = {
  code: string;
  audience: 'individual' | 'business';
  kind: 'subscription' | 'lesson_pack' | 'seat_subscription';
  title: Localized;
  description: Localized | null;
  public: boolean;
  sort: number;
  highlighted?: boolean;
  priceOnRequest?: boolean;
  minSeats?: number;
  includedTutorLessonsPerMonth?: number;
  prices: Array<{
    period: 'month' | '3_months' | 'year' | 'pack';
    months: number;
    packSize?: number;
    priceTenge: number;
    discountPercent: number;
    perSeat?: boolean;
    minSeats?: number;
  }>;
  /** null = unlimited */
  limits: Record<string, number | null>;
};

const noAi = { ai_chat_sessions_per_day: 0, club_turns_per_day: 0, ai_voice_minutes_per_month: 0, games_per_day: 3, stories_per_day: 3, offline_cache: 0 };

export const tariffsSeed: TariffSeed[] = [
  {
    // The teacher's UiLearn subscription (paid via tutor_subscription_payments, not this table). Only its AI limits live here.
    code: 'teacher',
    audience: 'individual',
    kind: 'subscription',
    title: { kk: 'Оқытушы жазылымы', ru: 'Подписка преподавателя' },
    description: null,
    public: false,
    sort: 100,
    prices: [],
    limits: { ai_lesson_plans_per_day: 10 },
  },
  {
    code: 'free',
    audience: 'individual',
    kind: 'subscription',
    title: { kk: 'Тегін', ru: 'Бесплатно' },
    description: null,
    public: false,
    sort: 0,
    prices: [],
    // Open decision №2 (vault: 05 Решения на выбор). The AI session number is a placeholder.
    limits: {
      trial_days: 7,
      // Lessons with Асель belong to the paid plan (founder, 2026-12-18): they pause when the trial or the paid month ends.
      ai_chat_sessions_per_day: 0,
      // Speaking club AI turns (one student phrase = one turn). Placeholder until decision №2.
      club_turns_per_day: 30,
      ai_voice_minutes_per_month: 0,
      games_per_day: 3,
      stories_per_day: 3,
      tutor_lessons_per_month: 0,
      offline_cache: 0,
    },
  },
  {
    code: 'ai',
    audience: 'individual',
    kind: 'subscription',
    title: { kk: 'ЖИ-жазылым', ru: 'ИИ-подписка' },
    description: { kk: 'Күн сайын өз бетіңізше жаттығу үшін.', ru: 'Для самостоятельной практики каждый день.' },
    public: true,
    sort: 10,
    prices: [
      { period: 'month', months: 1, priceTenge: 4990, discountPercent: 0 },
      { period: '3_months', months: 3, priceTenge: 4990, discountPercent: 15 },
    ],
    limits: {
      ai_chat_sessions_per_day: null,
      club_turns_per_day: 300,
      ai_voice_minutes_per_month: 60,
      games_per_day: 10,
      stories_per_day: 10,
      tutor_lessons_per_month: 0,
      offline_cache: 1,
    },
  },
  {
    code: 'hybrid',
    audience: 'individual',
    kind: 'subscription',
    title: { kk: 'Гибрид', ru: 'Гибрид' },
    description: {
      kk: 'Жазылым және тірі сабақтар — ең жылдам нәтиже.',
      ru: 'Подписка и живые уроки — самый быстрый прогресс.',
    },
    public: true,
    sort: 20,
    highlighted: true,
    includedTutorLessonsPerMonth: 4,
    prices: [
      { period: 'month', months: 1, priceTenge: 15000, discountPercent: 0 },
      { period: '3_months', months: 3, priceTenge: 15000, discountPercent: 15 },
    ],
    limits: {
      ai_chat_sessions_per_day: null,
      club_turns_per_day: 300,
      ai_voice_minutes_per_month: 120,
      games_per_day: 10,
      stories_per_day: 10,
      tutor_lessons_per_month: 4,
      offline_cache: 1,
    },
  },
  {
    code: 'tutor',
    audience: 'individual',
    kind: 'lesson_pack',
    title: { kk: 'Оқытушымен сабақтар', ru: 'Уроки с преподавателем' },
    description: { kk: '50 минуттық 4, 8 немесе 12 сабақ пакеттері.', ru: 'Пакеты 4, 8 или 12 уроков по 50 минут.' },
    public: true,
    sort: 30,
    // Open question: is there a discount on 8 and 12 lessons? For now 4 000 ₸ per lesson.
    prices: [
      { period: 'pack', months: 0, packSize: 4, priceTenge: 16000, discountPercent: 0 },
      { period: 'pack', months: 0, packSize: 8, priceTenge: 32000, discountPercent: 0 },
      { period: 'pack', months: 0, packSize: 12, priceTenge: 48000, discountPercent: 0 },
    ],
    limits: { ...noAi, tutor_lessons_per_month: null },
  },
  {
    code: 'team',
    audience: 'business',
    kind: 'seat_subscription',
    title: { kk: 'Команда', ru: 'Команда' },
    description: null,
    public: true,
    sort: 110,
    minSeats: 5,
    prices: [
      { period: 'month', months: 1, priceTenge: 3990, discountPercent: 0, perSeat: true, minSeats: 5 },
      { period: 'year', months: 12, priceTenge: 3990, discountPercent: 15, perSeat: true, minSeats: 5 },
    ],
    limits: {
      ai_chat_sessions_per_day: null,
      club_turns_per_day: 300,
      ai_voice_minutes_per_month: 60,
      games_per_day: 10,
      stories_per_day: 10,
      tutor_lessons_per_month: 0,
      offline_cache: 1,
    },
  },
  {
    code: 'team-tutor',
    audience: 'business',
    kind: 'seat_subscription',
    title: { kk: 'Команда + оқытушы', ru: 'Команда + преподаватель' },
    description: null,
    public: true,
    sort: 120,
    highlighted: true,
    minSeats: 5,
    includedTutorLessonsPerMonth: 4,
    prices: [
      { period: 'month', months: 1, priceTenge: 12900, discountPercent: 0, perSeat: true, minSeats: 5 },
      { period: 'year', months: 12, priceTenge: 12900, discountPercent: 15, perSeat: true, minSeats: 5 },
    ],
    limits: {
      ai_chat_sessions_per_day: null,
      club_turns_per_day: 300,
      ai_voice_minutes_per_month: 120,
      games_per_day: 10,
      stories_per_day: 10,
      tutor_lessons_per_month: 4,
      offline_cache: 1,
    },
  },
  {
    code: 'enterprise',
    audience: 'business',
    kind: 'seat_subscription',
    title: { kk: 'Корпоративтік', ru: 'Корпоративный' },
    description: null,
    public: true,
    sort: 130,
    priceOnRequest: true,
    minSeats: 50,
    includedTutorLessonsPerMonth: 4,
    prices: [],
    limits: {
      ai_chat_sessions_per_day: null,
      club_turns_per_day: 300,
      ai_voice_minutes_per_month: 120,
      games_per_day: 10,
      stories_per_day: 10,
      tutor_lessons_per_month: 4,
      offline_cache: 1,
    },
  },
];
