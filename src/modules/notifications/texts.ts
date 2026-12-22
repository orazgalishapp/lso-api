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
  /** Why the lesson was cancelled (the admin's or the person's words). */
  reason?: string;
  /** A moved lesson: the old start time. */
  fromWhen?: string;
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
  admin_tutor_strikes: (_lang, v) => ({
    subject: 'UiLearn админ: преподаватель пропускает уроки',
    text: `${v.name}: ${v.strikes} неявки или поздние отмены за 30 дней. Решение за вами (автоматически ничего не отключено).\n\n${v.link}`,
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
