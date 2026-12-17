import type { Localized } from '../../infra/db/schema.js';

/**
 * The launch plan shown in the admin «Статус платформы». Edit this file when a step or a feature changes:
 * the page, the weekly history and the tests read it from here.
 *
 * `auto` steps are checked live (the page ticks them itself the first time they pass); the others an admin ticks.
 */
export type AutoCheck =
  | 'server'
  | 'email'
  | 'teachersListed'
  | 'teacherHours'
  | 'teacherPrice'
  | 'teacherKaspi'
  | 'realStudent'
  | 'firstLesson'
  | 'codesByEmail'
  | 'siteOpen'
  | 'aiOn'
  | 'firstPaidSubscription'
  | 'tenLessons';

export type LaunchItem = { key: string; title: Localized; hint: Localized; auto?: AutoCheck };
export type LaunchStage = { key: string; title: Localized; goal: Localized; items: LaunchItem[] };

const t = (ru: string, kk: string): Localized => ({ ru, kk });

export const LAUNCH_PLAN: LaunchStage[] = [
  {
    key: 'beta',
    title: t('Закрытая бета', 'Жабық бета'),
    goal: t('Сайт работает на своём сервере в Казахстане, вход по паролю беты.', 'Сайт Қазақстандағы өз серверінде жұмыс істейді, бета құпиясөзімен кіру.'),
    items: [
      { key: 'server', auto: 'server', title: t('Сервер и сайт работают', 'Сервер мен сайт жұмыс істейді'), hint: t('PS Cloud, Алматы. Сайт, база, видео — на одном сервере.', 'PS Cloud, Алматы. Сайт, база, бейне — бір серверде.') },
      { key: 'email', auto: 'email', title: t('Письма уходят по почте', 'Хаттар поштамен кетеді'), hint: t('Коды и напоминания с noreply@uilearn.kz.', 'Кодтар мен еске салғыштар noreply@uilearn.kz арқылы.') },
      { key: 'teachersListed', auto: 'teachersListed', title: t('Преподаватели в списке', 'Мұғалімдер тізімде'), hint: t('Хотя бы один одобрен и с активной подпиской.', 'Кемінде біреуі мақұлданған және жазылымы белсенді.') },
    ],
  },
  {
    key: 'firstLesson',
    title: t('Первый настоящий урок', 'Алғашқы нақты сабақ'),
    goal: t('Ученик сам записался и прошёл урок с преподавателем на uilearn.kz.', 'Оқушы өзі жазылып, uilearn.kz-те мұғаліммен сабақ өтті.'),
    items: [
      { key: 'teacherHours', auto: 'teacherHours', title: t('Преподаватель указал часы', 'Мұғалім сағаттарын көрсетті'), hint: t('«Мои уроки» → «Моё расписание».', '«Менің сабақтарым» → «Менің кестем».') },
      { key: 'teacherPrice', auto: 'teacherPrice', title: t('Указана цена урока', 'Сабақ бағасы көрсетілген'), hint: t('В настройках преподавателя.', 'Мұғалім баптауларында.') },
      { key: 'teacherKaspi', auto: 'teacherKaspi', title: t('Указан Kaspi для оплаты', 'Төлем үшін Kaspi көрсетілген'), hint: t('Номер или ссылка Kaspi Pay.', 'Нөмір немесе Kaspi Pay сілтемесі.') },
      { key: 'realStudent', auto: 'realStudent', title: t('Ученик зарегистрировался сам', 'Оқушы өзі тіркелді'), hint: t('С настоящей почтой, код пришёл письмом.', 'Нақты поштамен, код хатпен келді.') },
      { key: 'firstLesson', auto: 'firstLesson', title: t('Проведён первый урок', 'Алғашқы сабақ өтті'), hint: t('Урок завершён в комнате урока.', 'Сабақ сабақ бөлмесінде аяқталды.') },
    ],
  },
  {
    key: 'readyToOpen',
    title: t('Готово к открытию', 'Ашуға дайын'),
    goal: t('Деньги, данные и документы защищены — можно звать людей.', 'Ақша, деректер мен құжаттар қорғалған — адамдарды шақыруға болады.'),
    items: [
      { key: 'psBalance', title: t('Баланс PS пополнен на 3+ месяца', 'PS балансы 3+ айға толтырылды'), hint: t('Сервер ≈ 31 700 ₸ в месяц. При нуле PS отключает сервер.', 'Сервер ≈ айына 31 700 ₸. Нөлде PS серверді өшіреді.') },
      { key: 'offsiteBackups', title: t('Копии базы в другом месте', 'База көшірмелері басқа жерде'), hint: t('Хранилище S3 в Казахстане, set-backup-storage.sh.', 'Қазақстандағы S3 қоймасы, set-backup-storage.sh.') },
      { key: 'twoFactor', title: t('Двухэтапный вход на аккаунтах', 'Аккаунттарда екі қадамды кіру'), hint: t('GitHub, PS, регистратор домена, почта, Apple ID.', 'GitHub, PS, домен тіркеушісі, пошта, Apple ID.') },
      { key: 'sshPassphrase', title: t('Пароль на ключе сервера', 'Сервер кілтінде құпиясөз'), hint: t('Ключ ~/.ssh открывает сервер как root.', '~/.ssh кілті серверді root ретінде ашады.') },
      { key: 'securityFixes', title: t('Исправления из проверки безопасности', 'Қауіпсіздік тексерісіндегі түзетулер'), hint: t('Регистрация преподавателей, доступы после отмены, CSP и др.', 'Мұғалімдерді тіркеу, болдырмаудан кейінгі қолжетімділік, CSP т.б.') },
      { key: 'legalApproved', title: t('Юрист одобрил документы', 'Заңгер құжаттарды мақұлдады'), hint: t('Оферта, политика данных, согласия.', 'Оферта, деректер саясаты, келісімдер.') },
      { key: 'legalPublished', title: t('Документы опубликованы на сайте', 'Құжаттар сайтта жарияланды'), hint: t('Команда publish-documents после одобрения.', 'Мақұлданғаннан кейін publish-documents командасы.') },
      { key: 'codesByEmail', auto: 'codesByEmail', title: t('Коды только письмом', 'Кодтар тек хатпен'), hint: t('Показ кода на экране выключен (DEV_SHOW_CODES=false).', 'Кодты экранда көрсету өшірілген (DEV_SHOW_CODES=false).') },
      { key: 'videoRelay', title: t('Видео-ретранслятор (TURN)', 'Бейне ретрансляторы (TURN)'), hint: t('Для сетей офисов и школ. Нужна DNS-запись turn.uilearn.kz.', 'Кеңсе мен мектеп желілері үшін. turn.uilearn.kz DNS жазбасы керек.') },
      { key: 'kkCheck', title: t('Казахские тексты проверены', 'Қазақша мәтіндер тексерілді'), hint: t('Носитель языка прочитал сайт и письма.', 'Ана тілі иесі сайт пен хаттарды оқып шықты.') },
    ],
  },
  {
    key: 'open',
    title: t('Открыто для всех', 'Барлығына ашық'),
    goal: t('Сайт открыт, ученики приходят сами, школа зарабатывает.', 'Сайт ашық, оқушылар өздері келеді, мектеп табыс табады.'),
    items: [
      { key: 'siteOpen', auto: 'siteOpen', title: t('Пароль беты снят', 'Бета құпиясөзі алынды'), hint: t('ACCESS=open на сервере.', 'Серверде ACCESS=open.') },
      { key: 'googleIndex', title: t('Сайт виден в Google', 'Сайт Google-да көрінеді'), hint: t('Убрать noindex, добавить сайт в Search Console.', 'noindex алып тастау, сайтты Search Console-ға қосу.') },
      { key: 'mailLimit', title: t('Лимит писем увеличен', 'Хат лимиті көбейтілді'), hint: t('Сейчас 50 писем в час с noreply@.', 'Қазір noreply@ арқылы сағатына 50 хат.') },
      { key: 'aiOn', auto: 'aiOn', title: t('ИИ-учитель Асель включён', 'ЖИ-мұғалім Әсел қосылды'), hint: t('Ключ ИИ и одобрение (решение №4).', 'ЖИ кілті мен мақұлдау (№4 шешім).') },
      { key: 'firstPaidSubscription', auto: 'firstPaidSubscription', title: t('Первая оплаченная подписка', 'Алғашқы төленген жазылым'), hint: t('Преподаватель оплатил 14 673 ₸.', 'Мұғалім 14 673 ₸ төледі.') },
      { key: 'tenLessons', auto: 'tenLessons', title: t('10 проведённых уроков', '10 өткізілген сабақ'), hint: t('Всего на платформе.', 'Платформада барлығы.') },
    ],
  },
];

export const LAUNCH_ITEM_KEYS = new Set(LAUNCH_PLAN.flatMap((s) => s.items.map((i) => i.key)));
export const MANUAL_ITEM_KEYS = new Set(LAUNCH_PLAN.flatMap((s) => s.items.filter((i) => !i.auto).map((i) => i.key)));

/** What the site has, for the «Что есть на платформе» map. `live` = on uilearn.kz; `partial` = works with a limit; `later` = not built. */
export type FeatureStatus = 'live' | 'partial' | 'later';
export type Feature = { area: 'student' | 'teacher' | 'admin' | 'site'; title: Localized; status: FeatureStatus; note?: Localized };

export const FEATURES: Feature[] = [
  { area: 'site', status: 'live', title: t('Регистрация и вход по почте', 'Поштамен тіркелу және кіру') },
  { area: 'site', status: 'live', title: t('Русский и казахский', 'Орыс және қазақ тілдері'), note: t('Новые казахские тексты ждут проверки.', 'Жаңа қазақша мәтіндер тексеруді күтуде.') },
  { area: 'site', status: 'live', title: t('Скачать свои данные и удалить аккаунт', 'Деректерді жүктеу және аккаунтты жою') },
  { area: 'site', status: 'later', title: t('Сообщения', 'Хабарламалар') },
  {
    area: 'student',
    status: 'live',
    title: t('Тест уровня и программа курса', 'Деңгей тесті және курс бағдарламасы'),
    note: t('С 2026-12-17 тест ставит уровни A1–C1 (22 вопроса): B2 → Upper-Intermediate, C1 → Advanced. Вопросы B2 и C1 — черновик, ждут методиста и носителя казахского.', '2026-12-17 бастап тест A1–C1 деңгейлерін қояды (22 сұрақ): B2 → Upper-Intermediate, C1 → Advanced. B2 мен C1 сұрақтары — жоба, әдіскер мен қазақ тілі иесін күтеді.'),
  },
  { area: 'student', status: 'live', title: t('Повторение слов и «Мои ошибки»', 'Сөздерді қайталау және «Менің қателерім»') },
  { area: 'student', status: 'live', title: t('Игры и истории', 'Ойындар мен әңгімелер') },
  { area: 'student', status: 'live', title: t('Запись к преподавателю, перенос, отмена', 'Мұғалімге жазылу, ауыстыру, болдырмау') },
  { area: 'student', status: 'live', title: t('Урок по видео со слайдами', 'Слайдтармен бейне сабақ'), note: t('В сетях офисов может не соединиться без TURN.', 'TURN-сіз кеңсе желілерінде қосылмауы мүмкін.') },
  { area: 'student', status: 'live', title: t('Оценка урока', 'Сабақты бағалау') },
  { area: 'student', status: 'live', title: t('Слова и квиз после урока', 'Сабақтан кейінгі сөздер мен квиз') },
  { area: 'student', status: 'live', title: t('Задания от преподавателя и «Где это?»', 'Мұғалім тапсырмалары және «Бұл қайда?»') },
  { area: 'student', status: 'partial', title: t('Разговорный клуб', 'Сөйлесу клубы'), note: t('Голоса с акцентами — на платном тарифе ElevenLabs.', 'Акцентті дауыстар — ElevenLabs ақылы тарифінде.') },
  { area: 'student', status: 'later', title: t('ИИ-учитель Асель', 'ЖИ-мұғалім Әсел'), note: t('Ждёт ключ ИИ.', 'ЖИ кілтін күтуде.') },
  { area: 'student', status: 'later', title: t('Подготовка к IELTS', 'IELTS-ке дайындық') },
  { area: 'teacher', status: 'live', title: t('Расписание, цена, Kaspi', 'Кесте, баға, Kaspi') },
  { area: 'teacher', status: 'live', title: t('Планы уроков и библиотека курса', 'Сабақ жоспарлары және курс кітапханасы') },
  { area: 'teacher', status: 'live', title: t('Комната урока и итоги урока', 'Сабақ бөлмесі және сабақ қорытындысы') },
  { area: 'teacher', status: 'live', title: t('Профиль ученика: слабые темы', 'Оқушы профилі: әлсіз тақырыптар') },
  { area: 'teacher', status: 'live', title: t('Наборы слов и картинки с подписями', 'Сөз жиындары және белгілі суреттер') },
  { area: 'teacher', status: 'partial', title: t('Игры в уроке', 'Сабақтағы ойындар'), note: t('6 игр, одинаковые для всех уроков.', '6 ойын, барлық сабаққа бірдей.') },
  { area: 'teacher', status: 'later', title: t('Средняя оценка на карточке', 'Карточкадағы орташа баға') },
  {
    area: 'teacher',
    status: 'live',
    title: t('Курс Elementary: все 66 уроков', 'Elementary курсы: барлық 66 сабақ'),
    note: t('Блоки 0–10 на сайте; ждут проверки методиста и носителя казахского.', '0–10 блоктар сайтта; әдіскер мен қазақ тілі иесінің тексеруін күтеді.'),
  },
  {
    area: 'teacher',
    status: 'live',
    title: t('Курс Pre-Intermediate: все 65 уроков', 'Pre-Intermediate курсы: барлық 65 сабақ'),
    note: t('10 блоков и 5 повторений на сайте; сайт показывает ученику его уровень (по тесту и пройденным урокам, можно переключить). Ждут проверки методиста и носителя казахского.', '10 блок пен 5 қайталау сайтта; сайт оқушыға өз деңгейін көрсетеді (тест пен өтілген сабақтар бойынша, ауыстыруға болады). Әдіскер мен қазақ тілі иесінің тексеруін күтеді.'),
  },
  {
    area: 'teacher',
    status: 'live',
    title: t('Курс Intermediate: все 65 уроков', 'Intermediate курсы: барлық 65 сабақ'),
    note: t('10 блоков и 5 повторений на сайте (уроки 132–196); ученик с тестом B1 начинает прямо с Intermediate. Ждут проверки методиста и носителя казахского.', '10 блок пен 5 қайталау сайтта (132–196 сабақтар); B1 тестімен оқушы бірден Intermediate-тен бастайды. Әдіскер мен қазақ тілі иесінің тексеруін күтеді.'),
  },
  {
    area: 'teacher',
    status: 'live',
    title: t('Курс Upper-Intermediate: все 65 уроков', 'Upper-Intermediate курсы: барлық 65 сабақ'),
    note: t('10 блоков и 5 повторений на сайте (уроки 197–261), уровень B2. Ни один урок уровня ещё не прогонялся на настоящем ИИ; ждут проверки методиста и носителя казахского. Тест уровня с 2026-12-17 ставит B2 и отправляет сюда.', '10 блок пен 5 қайталау сайтта (197–261 сабақтар), B2 деңгейі. Деңгей сабақтары әлі нақты ЖИ-да тексерілмеген; әдіскер мен қазақ тілі иесінің тексеруін күтеді. 2026-12-17 бастап деңгей тесті B2 қояды және осында жібереді.'),
  },
  {
    area: 'teacher',
    status: 'live',
    title: t('Курс Advanced: все 65 уроков', 'Advanced курсы: барлық 65 сабақ'),
    note: t('10 блоков и 5 повторений на сайте (уроки 262–326), уровень C1, книга — Solutions Advanced 2-е издание. Ни один урок уровня ещё не прогонялся на настоящем ИИ; ждут проверки методиста и носителя казахского. Тест уровня с 2026-12-17 ставит C1 и отправляет сюда.', '10 блок пен 5 қайталау сайтта (262–326 сабақтар), C1 деңгейі, кітап — Solutions Advanced 2-басылым. Деңгей сабақтары әлі нақты ЖИ-да тексерілмеген; әдіскер мен қазақ тілі иесінің тексеруін күтеді. 2026-12-17 бастап деңгей тесті C1 қояды және осында жібереді.'),
  },
  { area: 'admin', status: 'live', title: t('Люди, преподаватели, подписки', 'Адамдар, мұғалімдер, жазылымдар') },
  { area: 'admin', status: 'live', title: t('Жалобы, запросы данных, журнал', 'Шағымдар, деректер сұраулары, журнал') },
  { area: 'admin', status: 'live', title: t('Статус платформы и прогресс по неделям', 'Платформа күйі және апталық прогресс') },
];
