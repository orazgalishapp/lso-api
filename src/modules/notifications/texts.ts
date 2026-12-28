import type { Lang } from '../../infra/messaging/senders.js';

/**
 * Notification emails (kk / ru). Drafts: the Kazakh texts need a native speaker's review.
 * Only first names, times and links: no phone numbers, emails or Kaspi details in emails.
 */
export interface NoticeVars {
  /** How late the other person will be. */
  minutes?: number;
  /** The other person's first name. */
  name?: string;
  /** Admin emails only: the tutor's email, so the admin can write back. */
  email?: string;
  /** Lesson start, Almaty time, e.g. "15.12, 19:00". */
  when?: string;
  /** Subscription end date, e.g. "15.12.2026". */
  until?: string;
  strikes?: number;
  /** A set of lessons with Асель: lessons left, the payment code, the sum. */
  lessons?: number;
  code?: string;
  amountKzt?: number;
  /** Why the lesson was cancelled (the admin's or the person's words). */
  reason?: string;
  /** A moved lesson: the old start time. */
  fromWhen?: string;
  /** Security alert to admins: a one-line summary and the fuller details. */
  summary?: string;
  detail?: string;
  link: string;
}

type Text = { subject: string; text: string };
const footer = (lang: Lang, link: string) =>
  lang === 'kk'
    ? `\n\n${link}\n\nХабарламаларды баптауларда өшіруге болады. UiLearn`
    : `\n\n${link}\n\nУведомления можно отключить в настройках. UiLearn`;

export const notice: Record<string, (lang: Lang, v: NoticeVars) => Text> = {
  booking_created: (lang, v) =>
    lang === 'kk'
      ? { subject: `UiLearn: жаңа сабақ — ${v.when}`, text: `${v.name} сізге ${v.when} сабаққа жазылды. Сабаққа кіру сілтемесі төменде.${footer(lang, v.link)}` }
      : { subject: `UiLearn: новый урок — ${v.when}`, text: `${v.name} записался(-ась) к вам на урок ${v.when}. Ссылка на урок — ниже.${footer(lang, v.link)}` },
  booking_cancelled: (lang, v) =>
    lang === 'kk'
      ? { subject: `UiLearn: сабақ болмайды — ${v.when}`, text: `${v.name} ${v.when} сабақты болдырмады.${v.reason ? ` Себебі: ${v.reason}` : ''}${footer(lang, v.link)}` }
      : { subject: `UiLearn: урок отменён — ${v.when}`, text: `${v.name} отменил(а) урок ${v.when}.${v.reason ? ` Причина: ${v.reason}` : ''}${footer(lang, v.link)}` },
  booking_rescheduled: (lang, v) =>
    lang === 'kk'
      ? { subject: `UiLearn: сабақ ауыстырылды — ${v.when}`, text: `${v.name} ${v.fromWhen} сабағын ${v.when} уақытына ауыстырды.${footer(lang, v.link)}` }
      : { subject: `UiLearn: урок перенесён — ${v.when}`, text: `${v.name} перенес(ла) урок с ${v.fromWhen} на ${v.when}.${footer(lang, v.link)}` },
  booking_cancelled_admin: (lang, v) =>
    lang === 'kk'
      ? { subject: `UiLearn: сабақ болмайды — ${v.when}`, text: `UiLearn ${v.when} сабағын (${v.name}) болдырмады.${v.reason ? ` Себебі: ${v.reason}` : ''}\nСұрақтар болса, осы хатқа жауап беріңіз.${footer(lang, v.link)}` }
      : { subject: `UiLearn: урок отменён — ${v.when}`, text: `UiLearn отменил урок ${v.when} (${v.name}).${v.reason ? ` Причина: ${v.reason}` : ''}\nЕсли есть вопросы, ответьте на это письмо.${footer(lang, v.link)}` },
  lesson_homework: (lang, v) =>
    lang === 'kk'
      ? {
          subject: 'UiLearn: сабақ бойынша үй тапсырмасы',
          text: `${v.when} сабағының сөздері мен қысқа квиз дайын (мұғалім: ${v.name}). 5 минут — және сөздер есте қалады.${footer(lang, v.link)}`,
        }
      : {
          subject: 'UiLearn: домашнее задание по уроку',
          text: `Слова урока с ${v.name} (${v.when}) и короткий квиз готовы. 5 минут — и слова запомнятся.${footer(lang, v.link)}`,
        },
  set_assigned: (lang, v) =>
    lang === 'kk'
      ? { subject: 'UiLearn: мұғалімнен жаңа тапсырма', text: `Мұғалім ${v.name} сізге жаттығу жиынын жіберді: карточкалар, үйрену режимі және квиз.${footer(lang, v.link)}` }
      : { subject: 'UiLearn: новое задание от преподавателя', text: `${v.name} отправил(а) вам набор для практики: карточки, режим «Учить» и квиз.${footer(lang, v.link)}` },
  lesson_late: (lang, v) =>
    lang === 'kk'
      ? { subject: `UiLearn: ${v.name} ${v.minutes} минутқа кешігеді`, text: `${v.name} ${v.when} сабағына ${v.minutes} минутқа кешігеді. Сабақ болады.${footer(lang, v.link)}` }
      : { subject: `UiLearn: ${v.name} — опоздание на ${v.minutes} минут`, text: `${v.name} опоздает на ${v.minutes} минут на урок ${v.when}. Урок не отменён.${footer(lang, v.link)}` },
  lesson_offer: (lang, v) =>
    lang === 'kk'
      ? { subject: `UiLearn: ${v.name} сабақ ұсынады — ${v.when}`, text: `Оқытушы ${v.name} сізге сабақ ұсынады: ${v.when}. Қабылдасаңыз, сабақ жазылады. Жауап беру мерзімі: ${v.until} дейін.${footer(lang, v.link)}` }
      : { subject: `UiLearn: ${v.name} предлагает урок — ${v.when}`, text: `Преподаватель ${v.name} предлагает урок: ${v.when}. Урок запишется, когда вы его примете. Ответить можно до ${v.until}.${footer(lang, v.link)}` },
  lesson_offer_declined: (lang, v) =>
    lang === 'kk'
      ? { subject: `UiLearn: ұсыныс қабылданбады — ${v.when}`, text: `${v.name} ${v.when} уақытындағы сабақтан бас тартты. Басқа уақыт ұсынуға болады.${footer(lang, v.link)}` }
      : { subject: `UiLearn: предложение отклонено — ${v.when}`, text: `${v.name} не может на урок ${v.when}. Можно предложить другое время.${footer(lang, v.link)}` },
  booking_paid_marked: (lang, v) =>
    lang === 'kk'
      ? { subject: 'UiLearn: оқушы төлегенін белгіледі', text: `${v.name} ${v.when} сабағы үшін «Төледім» деп белгіледі. Kaspi-ді тексеріп, «Төлем алдым» басыңыз.${footer(lang, v.link)}` }
      : { subject: 'UiLearn: ученик отметил оплату', text: `${v.name} отметил(а) «Я оплатил(а)» за урок ${v.when}. Проверьте Kaspi и нажмите «Оплату получил(а)».${footer(lang, v.link)}` },
  lesson_reminder_24h: (lang, v) =>
    lang === 'kk'
      ? { subject: `UiLearn: ертең сабақ — ${v.when}`, text: `Еске саламыз: ${v.name} екеуіңіздің сабағыңыз ${v.when}.\nСабаққа кіру сілтемесі төменде (бөлме 10 минут бұрын ашылады).${footer(lang, v.link)}` }
      : { subject: `UiLearn: завтра урок — ${v.when}`, text: `Напоминаем: урок с ${v.name} — ${v.when}.\nСсылка на урок — ниже (комната откроется за 10 минут).${footer(lang, v.link)}` },
  lesson_reminder_1h: (lang, v) =>
    lang === 'kk'
      ? { subject: 'UiLearn: сабақ бір сағаттан кейін', text: `${v.name} екеуіңіздің сабағыңыз ${v.when} басталады. Бөлме 10 минут бұрын ашылады — сабаққа кіру сілтемесі төменде.${footer(lang, v.link)}` }
      : { subject: 'UiLearn: урок через час', text: `Урок с ${v.name} начнётся в ${v.when}. Комната откроется за 10 минут — ссылка на урок ниже.${footer(lang, v.link)}` },
  lesson_room_open: (lang, v) =>
    lang === 'kk'
      ? { subject: 'UiLearn: бөлме ашық — сабаққа кіріңіз', text: `${v.name} екеуіңіздің сабағыңыз — ${v.when}. Бөлме ашық — төмендегі сілтеме арқылы кіріңіз.${footer(lang, v.link)}` }
      : { subject: 'UiLearn: комната открыта — заходите на урок', text: `Урок с ${v.name} — ${v.when}. Комната уже открыта — войдите по ссылке ниже.${footer(lang, v.link)}` },
  lesson_test: (lang, v) =>
    lang === 'kk'
      ? { subject: 'UiLearn: сынақ бейнесабақ — кіріңіз', text: `${v.name} екеуіңіздің сынақ бейнесабағыңыз қазір басталады. Төмендегі сілтеме арқылы кіріңіз.${footer(lang, v.link)}` }
      : { subject: 'UiLearn: тестовый видеоурок — заходите', text: `Тестовый видеоурок с ${v.name} начинается сейчас. Войдите по ссылке ниже.${footer(lang, v.link)}` },
  booking_confirmed: (lang, v) =>
    lang === 'kk'
      ? { subject: `UiLearn: сіз сабаққа жазылдыңыз — ${v.when}`, text: `${v.name} мұғаліммен сабақ: ${v.when}. Бөлме 10 минут бұрын ашылады — сабаққа кіру сілтемесі төменде. Сабақтың алдында тағы еске саламыз.${footer(lang, v.link)}` }
      : { subject: `UiLearn: вы записаны на урок — ${v.when}`, text: `Урок с преподавателем ${v.name}: ${v.when}. Комната откроется за 10 минут — ссылка на урок ниже. Перед уроком мы ещё напомним.${footer(lang, v.link)}` },
  subscription_7d: (lang, v) =>
    lang === 'kk'
      ? { subject: 'UiLearn: жазылым 7 күннен кейін аяқталады', text: `UiLearn жазылымыңыз ${v.until} дейін төленген. Оқушылар сізді каталогта көре беруі үшін уақытында төлеңіз.${footer(lang, v.link)}` }
      : { subject: 'UiLearn: подписка закончится через 7 дней', text: `Ваша подписка UiLearn оплачена до ${v.until}. Оплатите вовремя, чтобы ученики продолжали видеть вас в каталоге.${footer(lang, v.link)}` },
  subscription_1d: (lang, v) =>
    lang === 'kk'
      ? { subject: 'UiLearn: жазылым ертең аяқталады', text: `UiLearn жазылымыңыз ${v.until} аяқталады. Содан кейін жаңа оқушылар сізге жазыла алмайды (бұрынғы сабақтар қалады).${footer(lang, v.link)}` }
      : { subject: 'UiLearn: подписка заканчивается завтра', text: `Ваша подписка UiLearn заканчивается ${v.until}. После этого новые ученики не смогут записаться (уже назначенные уроки останутся).${footer(lang, v.link)}` },
  subscription_ended: (lang, v) =>
    lang === 'kk'
      ? { subject: 'UiLearn: жазылым аяқталды', text: `UiLearn жазылымыңыз аяқталды, сіз каталогта көрінбейсіз. Бұрын жазылған сабақтар өтеді. Төлегеннен кейін профиль қайта көрінеді.${footer(lang, v.link)}` }
      : { subject: 'UiLearn: подписка закончилась', text: `Ваша подписка UiLearn закончилась, вас не видно в каталоге. Уже назначенные уроки состоятся. После оплаты профиль снова появится.${footer(lang, v.link)}` },
  plan_started: (lang, v) =>
    lang === 'kk'
      ? { subject: 'UiLearn: төлем алынды', text: `Рақмет! Төлеміңізді алдық. Әсельмен сабақтар ашық. Сабақ саны: ${v.lessons}. Мерзімі аяқталады: ${v.until}. Ақша автоматты түрде алынбайды — келесі жинақты өзіңіз қалаған кезде аласыз.${footer(lang, v.link)}` }
      : { subject: 'UiLearn: оплата получена', text: `Спасибо! Оплата получена. Уроки с Асель открыты: доступно ${v.lessons}, до ${v.until}. Автоматических списаний нет — следующий набор вы купите сами, когда захотите.${footer(lang, v.link)}` },
  plan_gift: (lang, v) =>
    lang === 'kk'
      ? { subject: 'UiLearn: сізге тегін сабақтар ашылды', text: `Сізге Әсельмен тегін сабақтар ашылды. Сабақ саны: ${v.lessons}. Мерзімі аяқталады: ${v.until}. Ештеңе төлеудің қажеті жоқ, ақша автоматты түрде алынбайды.${footer(lang, v.link)}` }
      : { subject: 'UiLearn: вам открыты бесплатные уроки', text: `Вам открыты бесплатные уроки с Асель: доступно ${v.lessons}, до ${v.until}. Платить ничего не нужно, автоматических списаний нет.${footer(lang, v.link)}` },
  plan_trial_1d: (lang, v) =>
    lang === 'kk'
      ? { subject: 'UiLearn: сынақ кезеңі аяқталып келеді', text: `Сынақ кезеңіңіз ${v.until} аяқталады. Содан кейін Әсельмен сабақтар тоқтап тұрады, ал нәтижелеріңіз сақталады. Жалғастырғыңыз келсе, сабақтар жинағын таңдаңыз.${footer(lang, v.link)}` }
      : { subject: 'UiLearn: пробный период заканчивается', text: `Ваш пробный период заканчивается ${v.until}. После этого уроки с Асель встанут на паузу, а ваш прогресс сохранится. Захотите продолжить — выберите набор уроков.${footer(lang, v.link)}` },
  plan_3d: (lang, v) =>
    lang === 'kk'
      ? { subject: 'UiLearn: сабақтар жинағы 3 күннен кейін аяқталады', text: `Жинағыңызда қалған сабақ саны: ${v.lessons}. Мерзімі аяқталады: ${v.until}. Соған дейін өтіп үлгеріңіз. Келесі жинақты алдын ала алсаңыз, қалған сабақтар мен күндер жоғалмайды.${footer(lang, v.link)}` }
      : { subject: 'UiLearn: набор уроков закончится через 3 дня', text: `В вашем наборе осталось уроков: ${v.lessons}. Их можно пройти до ${v.until}. Если купить следующий набор заранее, оставшиеся уроки и дни не сгорят.${footer(lang, v.link)}` },
  plan_1d: (lang, v) =>
    lang === 'kk'
      ? { subject: 'UiLearn: сабақтар жинағы аяқталып келеді', text: `Жинағыңыздың мерзімі ${v.until} аяқталады, қалған сабақ саны: ${v.lessons}. Содан кейін өтілмеген сабақтар жойылады, ал нәтижелеріңіз сақталады.${footer(lang, v.link)}` }
      : { subject: 'UiLearn: набор уроков заканчивается', text: `Срок вашего набора заканчивается ${v.until}, осталось уроков: ${v.lessons}. После этого непройденные уроки сгорят, а ваш прогресс сохранится.${footer(lang, v.link)}` },
  plan_ended: (lang, v) =>
    lang === 'kk'
      ? { subject: 'UiLearn: Әсельмен сабақтар тоқтап тұр', text: `Жинақтың мерзімі аяқталды, Әсельмен сабақтар тоқтап тұр. Нәтижелеріңіз сақталды. Қалаған кезде жаңа жинақ алып, тоқтаған жерден жалғастырыңыз.${footer(lang, v.link)}` }
      : { subject: 'UiLearn: уроки с Асель на паузе', text: `Срок набора закончился, уроки с Асель на паузе. Ваш прогресс сохранён. Купите новый набор, когда захотите, и продолжите с того же места.${footer(lang, v.link)}` },
  plan_last_lesson: (lang, v) =>
    lang === 'kk'
      ? { subject: 'UiLearn: бұл жинақтағы соңғы сабақ', text: `Сіз жинақтағы соңғы сабақты бастадыңыз — оны асықпай аяқтай аласыз. Содан кейін Әсельмен сабақтар тоқтап тұрады. Жалғастырғыңыз келсе, жаңа жинақ алыңыз.${footer(lang, v.link)}` }
      : { subject: 'UiLearn: это последний урок набора', text: `Вы начали последний урок из набора — его можно спокойно закончить. После него уроки с Асель встанут на паузу. Захотите продолжить — купите новый набор.${footer(lang, v.link)}` },
  plan_comeback: (lang, v) =>
    lang === 'kk'
      ? { subject: 'UiLearn: нәтижелеріңіз сақтаулы', text: `Әсельмен сабақтарды тоқтаған жеріңізден жалғастыруға болады — нәтижелеріңіз сақтаулы. Дайын болғанда, жаңа жинақ таңдаңыз. Бұл туралы басқа еске салмаймыз.${footer(lang, v.link)}` }
      : { subject: 'UiLearn: ваш прогресс сохранён', text: `Уроки с Асель можно продолжить с того же места — ваш прогресс сохранён. Когда будете готовы, выберите новый набор. Больше напоминать об этом не будем.${footer(lang, v.link)}` },
  plan_not_found: (lang, v) =>
    lang === 'kk'
      ? { subject: 'UiLearn: төлем әзірге табылмады', text: `Kaspi-ден ${v.code} коды бар ${v.amountKzt} ₸ төлемді таппадық. Төлем өткенін және хабарламада код бар-жоғын тексеріп, төлем бетінде «Мен төледім» батырмасын қайта басыңыз.\n\nТөлеген болсаңыз, осы хатқа жауап беріп, чекті жіберіңіз.${footer(lang, v.link)}` }
      : { subject: 'UiLearn: оплата пока не найдена', text: `Мы не нашли в Kaspi оплату ${v.amountKzt} ₸ с кодом ${v.code}. Проверьте, прошёл ли платёж и есть ли код в сообщении, и нажмите «Я оплатил» ещё раз.\n\nЕсли вы точно оплатили, ответьте на это письмо и пришлите чек.${footer(lang, v.link)}` },
  complaint_received: (lang, v) =>
    lang === 'kk'
      ? { subject: 'UiLearn: сабақ туралы шағым', text: `${v.when} сабағы туралы шағым келді. Жауап жазуға болады — әкімші екі жақты да қарайды.${footer(lang, v.link)}` }
      : { subject: 'UiLearn: жалоба по уроку', text: `По уроку ${v.when} поступила жалоба. Вы можете ответить — администратор рассмотрит обе стороны.${footer(lang, v.link)}` },
  complaint_status: (lang, v) =>
    lang === 'kk'
      ? { subject: 'UiLearn: шағым бойынша шешім', text: `${v.when} сабағы туралы шағым бойынша әкімші шешім қабылдады.${footer(lang, v.link)}` }
      : { subject: 'UiLearn: решение по жалобе', text: `Администратор принял решение по жалобе на урок ${v.when}.${footer(lang, v.link)}` },
  admin_complaint: (_lang, v) => ({ subject: 'UiLearn админ: новая жалоба', text: `Новая жалоба по уроку ${v.when}.\n\n${v.link}` }),
  admin_subscription_urgent: (_lang, v) => ({
    subject: 'UiLearn админ: СРОЧНО — преподаватель хочет оплатить подписку',
    text: `${v.name} (${v.email}) нажал(а) «Срочно» на странице подписки: пришлите реквизиты и откройте доступ после оплаты.\n\n${v.link}`,
  }),
  admin_plan_payment: (_lang, v) => ({
    subject: `UiLearn админ: проверьте оплату ${v.code} — ${v.amountKzt} ₸`,
    text: `${v.name} (${v.email}) нажал(а) «Я оплатил»: набор на ${v.lessons} ур., ${v.amountKzt} ₸, код ${v.code}.\n\nНайдите оплату в Kaspi Pay (История → Оплачено), сверьте сумму и код в сообщении, затем подтвердите её в админ-панели на вкладке «Оплаты». Уроки откроются сразу.\n\n${v.link}`,
  }),
  admin_tutor_strikes: (_lang, v) => ({
    subject: 'UiLearn админ: преподаватель пропускает уроки',
    text: `${v.name}: ${v.strikes} неявки или поздние отмены за 30 дней. Решение за вами (автоматически ничего не отключено).\n\n${v.link}`,
  }),
  admin_security_alert: (_lang, v) => ({
    subject: `UiLearn безопасность: ${v.summary}`,
    text: `${v.detail}\n\nЕсли это были не вы — смените пароли и ключи, включите двухэтапный вход и проверьте журнал действий администратора.\n\n${v.link}`,
  }),
};

/**
 * Lesson and subscription messages that may also go through Telegram. Complaints and admin messages stay in email:
 * Telegram's servers are abroad.
 */
const TELEGRAM_KINDS = new Set([
  'booking_created', 'booking_confirmed', 'booking_cancelled', 'booking_cancelled_admin', 'booking_rescheduled', 'booking_paid_marked',
  'lesson_reminder_24h', 'lesson_reminder_1h', 'lesson_room_open', 'lesson_test', 'lesson_homework', 'set_assigned', 'lesson_offer', 'lesson_offer_declined',
  'subscription_7d', 'subscription_1d', 'subscription_ended',
  'plan_started', 'plan_gift', 'plan_trial_1d', 'plan_3d', 'plan_1d', 'plan_ended', 'plan_last_lesson', 'plan_comeback', 'plan_not_found',
]);

/** The same message for Telegram (the link becomes a button), or null for email only. */
export function telegramText(kind: string, lang: Lang, v: NoticeVars): string | null {
  const make = notice[kind];
  if (!make || !TELEGRAM_KINDS.has(kind)) return null;
  // The reason is free text a person typed: it stays on the site and in emails.
  if (kind === 'booking_cancelled_admin')
    return lang === 'kk' ? `UiLearn ${v.when} сабағын (${v.name}) болдырмады. Толығырақ — сайтта.` : `UiLearn отменил урок ${v.when} (${v.name}). Подробности — на сайте.`;
  return make(lang, { ...v, reason: '' }).text.split('\n\n')[0]!;
}
