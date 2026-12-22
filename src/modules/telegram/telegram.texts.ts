import type { Lang } from '../../infra/messaging/senders.js';
import type { TgKeyboard } from '../../infra/telegram/telegram-client.js';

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
    notifyOn: '🔔 Уведомления: включены',
    notifyOff: '🔕 Уведомления: выключены',
    disconnect: 'Отключить Telegram',
    back: '← Меню',
    edit: 'Изменить на сайте',
    takeTest: 'Пройти тест уровня',
    tutorTitle: 'преподаватель',
    studentTitle: 'ученик',
    noCard: 'У этого аккаунта нет карточки ученика или преподавателя.',
    today: '📅 Сегодня',
    week: '🗓 Неделя',
    students: '👥 Ученики',
    offer: '➕ Предложить урок',
    daysOff: '🏖 Выходные',
    book: '➕ Записаться на урок',
    offersIn: (n: number) => `✉️ Предложения уроков: ${n}`,
    todayTitle: (day: string) => `📅 Сегодня, ${day} (время Астаны)`,
    weekTitle: '🗓 Ближайшие 7 дней (время Астаны)',
    noToday: 'Сегодня уроков больше нет.',
    noWeek: 'На ближайшие 7 дней уроков нет.',
    nextLesson: 'Следующий урок:',
    more: (n: number) => `…и ещё ${n} — на сайте`,
    allLessons: 'Все уроки на сайте',
    enter: (time: string, name: string) => `▶ ${time} · ${name}`,
    details: 'Подробнее',
    lessonTitle: (when: string, end: string) => `Урок ${when}–${end}`,
    withStudent: (name: string) => `Ученик: ${name}`,
    withTutor: (name: string) => `Преподаватель: ${name}`,
    roomNote: 'Комната открывается за 10 минут до начала.',
    lessonOver: 'Этот урок уже прошёл или отменён.',
    move: 'Перенести на сайте',
    cancel: '❌ Отменить урок',
    askCancel: (when: string, name: string) => `Отменить урок ${when} (${name})? Мы сообщим об этом второму участнику.`,
    lateCancel: (h: number) => `⚠️ До урока меньше ${h} часов: это поздняя отмена.`,
    yesCancel: 'Да, отменить',
    no: 'Нет, оставить',
    cancelled: (when: string, name: string) => `Урок ${when} (${name}) отменён.`,
    studentsTitle: (n: number) => `👥 Ваши ученики: ${n}`,
    offerTo: '➕ Кому предложить урок?',
    noStudents: 'Учеников пока нет. Они появятся здесь после первой записи к вам.',
    nextShort: (d: string) => `урок ${d}`,
    lastShort: (d: string) => `был(а) ${d}`,
    prevPage: '← Назад',
    nextPage: 'Дальше →',
    lessonsCount: (n: number) => `Уроков с вами: ${n}`,
    nextAt: (when: string) => `Следующий: ${when}`,
    lastAt: (when: string) => `Последний: ${when}`,
    waiting: 'Ждём ответа:',
    withdraw: (when: string) => `Отозвать ${when}`,
    withdrawn: 'Предложение отозвано.',
    levelOnSite: 'Уровень и темы — на сайте.',
    studentOnSite: 'Ученики на сайте',
    pickDay: (name: string) => `Ученик: ${name}. Выберите день. Показано время, свободное у вас обоих.`,
    pickTime: (name: string, day: string) => `Ученик: ${name}, ${day}. Выберите время (Астана).`,
    noSlots: 'В эти дни общего свободного времени нет.',
    later: 'Позже →',
    earlier: '← Раньше',
    schedule: 'Моё расписание на сайте',
    offerSent: (name: string, when: string, until: string) => `✅ Предложили: ${name}, ${when}. Урок запишется, когда ученик примет. Ответа ждём до ${until}.`,
    offerAnother: 'Предложить другое время',
    offersTitle: 'Преподаватели предлагают уроки (время Астаны):',
    noOffers: 'Новых предложений нет.',
    accept: '✅ Принять',
    decline: 'Отклонить',
    acceptOne: (when: string, name: string) => `✅ ${when} · ${name}`,
    accepted: (when: string, name: string) => `✅ Урок записан: ${when}, ${name}.`,
    declined: 'Вы отклонили предложение. Мы сообщим преподавателю.',
    daysOffTitle: 'Нажмите на день, чтобы закрыть или открыть его. В закрытый день (🏖) ученики не могут записаться.',
    dayClosed: (day: string) => `🏖 ${day}: выходной.`,
    dayOpened: (day: string) => `${day}: день снова открыт.`,
    dayHasLessons: (n: number) => `Уже записанные уроки в этот день остались: ${n}. Их нужно отменить отдельно.`,
    dayInHoliday: 'Этот день входит в более длинный перерыв. Измените его на сайте.',
    inactive: 'Ученики сейчас не могут записаться к вам: проверьте подписку и профиль на сайте.',
    subscription: 'Подписка на сайте',
    errors: {
      slot_taken: 'Это время уже занято. Выберите другое.',
      booking_time_invalid: 'На это время уже нельзя записаться. Выберите другое.',
      booking_not_cancellable: 'Этот урок уже нельзя отменить: он начался, прошёл или отменён.',
      offer_closed: 'Это предложение уже неактивно.',
      limit_reached: 'У этого ученика уже есть предложения без ответа. Дождитесь ответа или отзовите одно.',
      rate_limited: 'Слишком много действий подряд. Попробуйте немного позже.',
      other: 'Не получилось. Откройте меню и попробуйте ещё раз.',
    } as Record<string, string>,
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
    notifyOn: '🔔 Хабарландырулар: қосулы',
    notifyOff: '🔕 Хабарландырулар: өшірулі',
    disconnect: 'Telegram-ды ажырату',
    back: '← Мәзір',
    edit: 'Сайтта өзгерту',
    takeTest: 'Деңгей тестін тапсыру',
    tutorTitle: 'оқытушы',
    studentTitle: 'оқушы',
    noCard: 'Бұл аккаунтта оқушы немесе оқытушы карточкасы жоқ.',
    today: '📅 Бүгін',
    week: '🗓 Апта',
    students: '👥 Оқушылар',
    offer: '➕ Сабақ ұсыну',
    daysOff: '🏖 Демалыс күндері',
    book: '➕ Сабаққа жазылу',
    offersIn: (n: number) => `✉️ Сабақ ұсыныстары: ${n}`,
    todayTitle: (day: string) => `📅 Бүгін, ${day} (Астана уақыты)`,
    weekTitle: '🗓 Алдағы 7 күн (Астана уақыты)',
    noToday: 'Бүгін басқа сабақ жоқ.',
    noWeek: 'Алдағы 7 күнде сабақ жоқ.',
    nextLesson: 'Келесі сабақ:',
    more: (n: number) => `…тағы ${n} — сайтта`,
    allLessons: 'Сайттағы барлық сабақ',
    enter: (time: string, name: string) => `▶ ${time} · ${name}`,
    details: 'Толығырақ',
    lessonTitle: (when: string, end: string) => `Сабақ ${when}–${end}`,
    withStudent: (name: string) => `Оқушы: ${name}`,
    withTutor: (name: string) => `Оқытушы: ${name}`,
    roomNote: 'Бөлме сабақ басталардан 10 минут бұрын ашылады.',
    lessonOver: 'Бұл сабақ өтіп кетті немесе болмайды.',
    move: 'Сайтта ауыстыру',
    cancel: '❌ Сабақты болдырмау',
    askCancel: (when: string, name: string) => `${when} сабағын (${name}) болдырмайсыз ба? Екінші қатысушыға хабарлаймыз.`,
    lateCancel: (h: number) => `⚠️ Сабаққа ${h} сағаттан аз қалды: бұл кеш болдырмау.`,
    yesCancel: 'Иә, болдырмау',
    no: 'Жоқ, қалдыру',
    cancelled: (when: string, name: string) => `${when} сабағы (${name}) болмайды.`,
    studentsTitle: (n: number) => `👥 Оқушыларыңыз: ${n}`,
    offerTo: '➕ Сабақты кімге ұсынасыз?',
    noStudents: 'Әзірге оқушы жоқ. Олар сізге алғаш жазылғаннан кейін осында пайда болады.',
    nextShort: (d: string) => `сабақ ${d}`,
    lastShort: (d: string) => `соңғы ${d}`,
    prevPage: '← Артқа',
    nextPage: 'Әрі қарай →',
    lessonsCount: (n: number) => `Сізбен сабақ саны: ${n}`,
    nextAt: (when: string) => `Келесі: ${when}`,
    lastAt: (when: string) => `Соңғы: ${when}`,
    waiting: 'Жауап күтеміз:',
    withdraw: (when: string) => `Қайтарып алу ${when}`,
    withdrawn: 'Ұсыныс қайтарып алынды.',
    levelOnSite: 'Деңгейі мен тақырыптары — сайтта.',
    studentOnSite: 'Сайттағы оқушылар',
    pickDay: (name: string) => `Оқушы: ${name}. Күнді таңдаңыз. Екеуіңізге де бос уақыт көрсетілген.`,
    pickTime: (name: string, day: string) => `Оқушы: ${name}, ${day}. Уақытты таңдаңыз (Астана).`,
    noSlots: 'Бұл күндері екеуіңізге де бос уақыт жоқ.',
    later: 'Кейінірек →',
    earlier: '← Ертерек',
    schedule: 'Сайттағы кестем',
    offerSent: (name: string, when: string, until: string) => `✅ Ұсындық: ${name}, ${when}. Оқушы қабылдағанда сабақ жазылады. Жауапты ${until} дейін күтеміз.`,
    offerAnother: 'Басқа уақыт ұсыну',
    offersTitle: 'Оқытушылар сабақ ұсынады (Астана уақыты):',
    noOffers: 'Жаңа ұсыныс жоқ.',
    accept: '✅ Қабылдау',
    decline: 'Бас тарту',
    acceptOne: (when: string, name: string) => `✅ ${when} · ${name}`,
    accepted: (when: string, name: string) => `✅ Сабақ жазылды: ${when}, ${name}.`,
    declined: 'Ұсыныстан бас тарттыңыз. Оқытушыға хабарлаймыз.',
    daysOffTitle: 'Күнді жабу немесе ашу үшін оны басыңыз. Жабық күнге (🏖) оқушылар жазыла алмайды.',
    dayClosed: (day: string) => `🏖 ${day}: демалыс.`,
    dayOpened: (day: string) => `${day}: күн қайта ашылды.`,
    dayHasLessons: (n: number) => `Осы күнге жазылған сабақтар қалды: ${n}. Оларды бөлек болдырмау керек.`,
    dayInHoliday: 'Бұл күн ұзағырақ үзіліске кіреді. Оны сайтта өзгертіңіз.',
    inactive: 'Қазір оқушылар сізге жазыла алмайды: сайтта жазылымыңыз бен профиліңізді тексеріңіз.',
    subscription: 'Сайттағы жазылым',
    errors: {
      slot_taken: 'Бұл уақыт бос емес. Басқасын таңдаңыз.',
      booking_time_invalid: 'Бұл уақытқа енді жазылуға болмайды. Басқасын таңдаңыз.',
      booking_not_cancellable: 'Бұл сабақты енді болдырмауға болмайды: ол басталды, өтті немесе болмайды.',
      offer_closed: 'Бұл ұсыныс енді белсенді емес.',
      limit_reached: 'Бұл оқушыда жауапсыз ұсыныстар бар. Жауабын күтіңіз немесе біреуін қайтарып алыңыз.',
      rate_limited: 'Әрекет тым көп. Сәл кейінірек қайталаңыз.',
      other: 'Болмады. Мәзірді ашып, қайталап көріңіз.',
    } as Record<string, string>,
    askDisconnect: 'Telegram-ды ажыратасыз ба? Еске салулар қайтадан email-ға келеді.',
    yesDisconnect: 'Иә, ажырату',
    disconnected: 'Telegram ажыратылды. Еске салулар қайтадан email-ға келеді.',
    open: 'UiLearn-де ашу',
    join: 'Сабаққа кіру',
  },
} as const;

/** The answer buttons under a suggested lesson. */
export const offerButtons = (lang: Lang, offerId: string): TgKeyboard => [
  [{ text: BOT[lang].accept, data: `oa:${offerId}` }, { text: BOT[lang].decline, data: `on:${offerId}` }],
];

export const WEEKDAYS: Record<Lang, string[]> = {
  ru: ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'],
  kk: ['жс', 'дс', 'сс', 'ср', 'бс', 'жм', 'сб'],
};

export const COMMANDS = {
  ru: [
    { command: 'today', description: 'Уроки сегодня' },
    { command: 'lessons', description: 'Уроки на неделю' },
    { command: 'profile', description: 'Мой профиль' },
    { command: 'menu', description: 'Меню' },
    { command: 'stop', description: 'Отключить Telegram' },
  ],
  kk: [
    { command: 'today', description: 'Бүгінгі сабақтар' },
    { command: 'lessons', description: 'Апталық сабақтар' },
    { command: 'profile', description: 'Менің профилім' },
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
