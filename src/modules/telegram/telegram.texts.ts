import type { Lang } from '../../infra/messaging/senders.js';

/** Bot texts (kk / ru). Drafts: the Kazakh texts need a native speaker's review. Only first names, never contacts. */
const LANG_NAMES: Record<string, Record<Lang, string>> = {
  kk: { ru: 'казахский', kk: 'қазақша' },
  ru: { ru: 'русский', kk: 'орысша' },
  en: { ru: 'английский', kk: 'ағылшынша' },
  uz: { ru: 'узбекский', kk: 'өзбекше' },
  ky: { ru: 'кыргызский', kk: 'қырғызша' },
  tr: { ru: 'турецкий', kk: 'түрікше' },
  zh: { ru: 'китайский', kk: 'қытайша' },
};
const SPECIALTY: Record<string, Record<Lang, string>> = {
  general: { ru: 'общий английский', kk: 'жалпы ағылшын' },
  speaking: { ru: 'разговорный', kk: 'ауызекі тіл' },
  grammar: { ru: 'грамматика', kk: 'грамматика' },
  beginners: { ru: 'с нуля', kk: 'нөлден бастау' },
  ielts: { ru: 'IELTS', kk: 'IELTS' },
  toefl: { ru: 'TOEFL', kk: 'TOEFL' },
  cambridge: { ru: 'Cambridge', kk: 'Cambridge' },
  ent: { ru: 'ЕНТ', kk: 'ҰБТ' },
  business: { ru: 'бизнес', kk: 'бизнес' },
  it: { ru: 'IT', kk: 'IT' },
  kids: { ru: 'дети', kk: 'балалар' },
  teens: { ru: 'подростки', kk: 'жасөспірімдер' },
  interview: { ru: 'собеседование', kk: 'сұхбатқа дайындық' },
  travel: { ru: 'путешествия', kk: 'саяхат' },
};
const ENGLISH: Record<string, Record<Lang, string>> = {
  b2: { ru: 'B2', kk: 'B2' },
  c1: { ru: 'C1', kk: 'C1' },
  c2: { ru: 'C2', kk: 'C2' },
  native: { ru: 'носитель языка', kk: 'ана тілі' },
};
const names = (map: Record<string, Record<Lang, string>>, codes: string[], lang: Lang) => codes.map((c) => map[c]?.[lang] ?? c).join(', ');

export interface TutorCard {
  name: string;
  englishLevel: string | null;
  specialties: string[];
  certificates: Array<{ name: string; detail?: string }>;
  explainLanguages: string[];
}
export interface StudentCard {
  name: string;
  level: string | null;
  explainLang: string;
  spokenLanguages: string[];
}

export const BOT = {
  ru: {
    connect: 'Это бот UiLearn. Чтобы видеть свой профиль и получать напоминания об уроках, подключите Telegram в настройках на сайте: «Уведомления» → «Подключить Telegram».',
    openSettings: 'Открыть настройки',
    badLink: 'Эта ссылка уже не работает. Откройте настройки на сайте и нажмите «Подключить Telegram» ещё раз.',
    linked: (name: string) => `${name}, Telegram подключён к UiLearn ✅\nНапоминания об уроках теперь приходят сюда. Если сообщение не дойдёт, мы отправим письмо.`,
    menu: 'Что показать?',
    profile: '👤 Мой профиль',
    lessons: '📅 Мои уроки',
    notifyOn: '🔔 Уведомления: включены',
    notifyOff: '🔕 Уведомления: выключены',
    disconnect: 'Отключить Telegram',
    back: '← Меню',
    edit: 'Изменить на сайте',
    takeTest: 'Пройти тест уровня',
    tutorTitle: 'преподаватель',
    studentTitle: 'ученик',
    noCard: 'У этого аккаунта нет карточки ученика или преподавателя.',
    noLessons: 'Ближайших уроков нет.',
    lessonsTitle: 'Ближайшие уроки (время Астаны):',
    lessonWith: (when: string, name: string) => `• ${when} — ${name}`,
    allLessons: 'Все уроки на сайте',
    enter: (when: string) => `Войти на урок ${when}`,
    askDisconnect: 'Отключить Telegram? Напоминания снова будут приходить на email.',
    yesDisconnect: 'Да, отключить',
    disconnected: 'Telegram отключён. Напоминания снова приходят на email.',
    open: 'Открыть на UiLearn',
    join: 'Войти на урок',
  },
  kk: {
    connect: 'Бұл — UiLearn боты. Профиліңізді көру және сабақ туралы еске салуларды алу үшін сайттағы баптауларда Telegram-ды қосыңыз: «Хабарландырулар» → «Telegram-ды қосу».',
    openSettings: 'Баптауларды ашу',
    badLink: 'Бұл сілтеме енді жұмыс істемейді. Сайттағы баптауларды ашып, «Telegram-ды қосу» түймесін қайта басыңыз.',
    linked: (name: string) => `${name}, Telegram UiLearn-ге қосылды ✅\nСабақ туралы еске салулар енді осында келеді. Хабарлама жетпесе, хат жібереміз.`,
    menu: 'Не көрсетейін?',
    profile: '👤 Менің профилім',
    lessons: '📅 Менің сабақтарым',
    notifyOn: '🔔 Хабарландырулар: қосулы',
    notifyOff: '🔕 Хабарландырулар: өшірулі',
    disconnect: 'Telegram-ды ажырату',
    back: '← Мәзір',
    edit: 'Сайтта өзгерту',
    takeTest: 'Деңгей тестін тапсыру',
    tutorTitle: 'оқытушы',
    studentTitle: 'оқушы',
    noCard: 'Бұл аккаунтта оқушы немесе оқытушы карточкасы жоқ.',
    noLessons: 'Жақын арада сабақ жоқ.',
    lessonsTitle: 'Жақын сабақтар (Астана уақыты):',
    lessonWith: (when: string, name: string) => `• ${when} — ${name}`,
    allLessons: 'Сайттағы барлық сабақ',
    enter: (when: string) => `Сабаққа кіру ${when}`,
    askDisconnect: 'Telegram-ды ажыратасыз ба? Еске салулар қайтадан email-ға келеді.',
    yesDisconnect: 'Иә, ажырату',
    disconnected: 'Telegram ажыратылды. Еске салулар қайтадан email-ға келеді.',
    open: 'UiLearn-де ашу',
    join: 'Сабаққа кіру',
  },
} as const;

export const COMMANDS = {
  ru: [
    { command: 'profile', description: 'Мой профиль' },
    { command: 'lessons', description: 'Мои уроки' },
    { command: 'menu', description: 'Меню' },
    { command: 'stop', description: 'Отключить Telegram' },
  ],
  kk: [
    { command: 'profile', description: 'Менің профилім' },
    { command: 'lessons', description: 'Менің сабақтарым' },
    { command: 'menu', description: 'Мәзір' },
    { command: 'stop', description: 'Telegram-ды ажырату' },
  ],
};

export function tutorCard(lang: Lang, c: TutorCard): string {
  const kk = lang === 'kk';
  const none = kk ? 'көрсетілмеген' : 'не указано';
  // UiLearn does not check the certificates, so the card says whose words these are.
  const certs = c.certificates.length
    ? `${kk ? 'Сертификаттар (оқытушының айтуынша)' : 'Сертификаты (со слов преподавателя)'}:\n${c.certificates.map((x) => `• ${x.name}${x.detail ? ` — ${x.detail}` : ''}`).join('\n')}`
    : `${kk ? 'Сертификаттар' : 'Сертификаты'}: ${none}`;
  return [
    `👤 ${c.name} · ${BOT[lang].tutorTitle}`,
    '',
    `${kk ? 'Ағылшын деңгейі' : 'Уровень английского'}: ${c.englishLevel ? names(ENGLISH, [c.englishLevel], lang) : none}`,
    `${kk ? 'Нені үйретеді' : 'Чему учит'}: ${names(SPECIALTY, c.specialties, lang) || none}`,
    `${kk ? 'Түсіндіру тілі' : 'Объясняет на'}: ${names(LANG_NAMES, c.explainLanguages, lang) || none}`,
    certs,
  ].join('\n');
}

export function studentCard(lang: Lang, c: StudentCard): string {
  const kk = lang === 'kk';
  return [
    `👤 ${c.name} · ${BOT[lang].studentTitle}`,
    '',
    `${kk ? 'Ағылшын деңгейі' : 'Уровень английского'}: ${c.level ?? (kk ? 'әлі анықталмаған' : 'пока не определён')}`,
    `${kk ? 'Сабақты түсіндіру тілі' : 'Объяснять уроки на'}: ${names(LANG_NAMES, [c.explainLang], lang)}`,
    `${kk ? 'Қай тілдерде сөйлейді' : 'Говорит на'}: ${names(LANG_NAMES, c.spokenLanguages, lang) || (kk ? 'көрсетілмеген' : 'не указано')}`,
  ].join('\n');
}
