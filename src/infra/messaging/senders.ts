import { Logger } from '@nestjs/common';

export type Lang = 'kk' | 'ru';

export interface SmsMessage {
  to: string;
  text: string;
  /** Present only for code messages; used by the development logger and tests. */
  code?: string;
}
export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  code?: string;
}
export interface SendResult {
  providerMessageId: string | null;
  costTiyn: number | null;
}

/** Provider chosen later (Kazakh SMS aggregator). Swap the implementation, not the callers. */
export interface SmsSender {
  send(msg: SmsMessage): Promise<SendResult>;
}
export interface EmailSender {
  send(msg: EmailMessage): Promise<SendResult>;
}

function maskTo(to: string) {
  return to.length > 4 ? `${to.slice(0, 4)}***${to.slice(-2)}` : '***';
}

/** Development sender: writes to the console. Codes are printed only when DEV_LOG_CODES=true. */
export class LogSmsSender implements SmsSender {
  private readonly log = new Logger('SMS');
  constructor(private readonly logCodes: boolean) {}
  async send(msg: SmsMessage) {
    this.log.log(`to ${maskTo(msg.to)}: ${this.logCodes ? msg.text : '[text hidden]'}`);
    return { providerMessageId: null, costTiyn: null };
  }
}

export class LogEmailSender implements EmailSender {
  private readonly log = new Logger('Email');
  constructor(private readonly logCodes: boolean) {}
  async send(msg: EmailMessage) {
    this.log.log(`to ${maskTo(msg.to)}: "${msg.subject}"${this.logCodes && msg.code ? ` code=${msg.code}` : ''}`);
    return { providerMessageId: null, costTiyn: null };
  }
}

/** Test sender: keeps messages in memory. */
export class OutboxSender implements SmsSender, EmailSender {
  readonly sent: Array<SmsMessage | EmailMessage> = [];
  async send(msg: SmsMessage | EmailMessage) {
    this.sent.push(msg);
    return { providerMessageId: `test-${this.sent.length}`, costTiyn: 0 };
  }
  lastTo(to: string) {
    return [...this.sent].reverse().find((m) => m.to === to);
  }
}

// ---- message texts (kk / ru). Drafts: Kazakh texts need review by a native speaker.

export const texts = {
  smsCode: (lang: Lang, code: string) =>
    lang === 'kk'
      ? `UiLearn: кодыңыз ${code}. Оны ешкімге айтпаңыз.`
      : `UiLearn: ваш код ${code}. Никому его не сообщайте.`,
  emailCodeSubject: (lang: Lang) => (lang === 'kk' ? 'UiLearn: растау коды' : 'UiLearn: код подтверждения'),
  emailCode: (lang: Lang, code: string, minutes: number) =>
    lang === 'kk'
      ? `Сіздің кодыңыз: ${code}\nКод ${minutes} минут жарамды. Егер сіз UiLearn платформасында тіркелмесеңіз, бұл хатты елемеңіз.`
      : `Ваш код: ${code}\nКод действует ${minutes} минут. Если вы не регистрировались в UiLearn, просто проигнорируйте письмо.`,
  emailExistsSubject: (lang: Lang) => (lang === 'kk' ? 'UiLearn: сізде аккаунт бар' : 'UiLearn: у вас уже есть аккаунт'),
  emailExists: (lang: Lang) =>
    lang === 'kk'
      ? 'Бұл email-мен аккаунт бұрыннан бар. Кіріңіз немесе құпиясөзді қалпына келтіріңіз. Егер бұл сіз болмасаңыз, хатты елемеңіз.'
      : 'С этим email уже есть аккаунт. Войдите или восстановите пароль. Если это были не вы, просто проигнорируйте письмо.',
  emailResetSubject: (lang: Lang) => (lang === 'kk' ? 'UiLearn: құпиясөзді қалпына келтіру' : 'UiLearn: восстановление пароля'),
  emailReset: (lang: Lang, code: string, minutes: number) =>
    lang === 'kk'
      ? `Құпиясөзді қалпына келтіру коды: ${code}\nКод ${minutes} минут жарамды. Егер сіз сұрамасаңыз, хатты елемеңіз — құпиясөзіңіз өзгермейді.`
      : `Код для восстановления пароля: ${code}\nКод действует ${minutes} минут. Если вы его не запрашивали, просто проигнорируйте письмо — пароль не изменится.`,
  emailPasswordChangedSubject: (lang: Lang) => (lang === 'kk' ? 'UiLearn: құпиясөз өзгертілді' : 'UiLearn: пароль изменён'),
  emailPasswordChanged: (lang: Lang) =>
    lang === 'kk'
      ? 'Құпиясөзіңіз өзгертілді, басқа құрылғылардағы сессиялар жабылды. Егер бұл сіз болмасаңыз, қолдау қызметіне жазыңыз.'
      : 'Ваш пароль изменён, сессии на других устройствах закрыты. Если это были не вы, напишите в поддержку.',
  emailReauth: (lang: Lang, code: string, minutes: number) =>
    lang === 'kk'
      ? `Әрекетті растау коды: ${code}\nКод ${minutes} минут жарамды. Егер сіз ештеңе сұрамасаңыз, құпиясөзді ауыстырып, қолдау қызметіне жазыңыз.`
      : `Код для подтверждения действия: ${code}\nКод действует ${minutes} минут. Если вы ничего не запрашивали, смените пароль и напишите в поддержку.`,
  emailDeletionScheduledSubject: (lang: Lang) => (lang === 'kk' ? 'UiLearn: аккаунт жойылады' : 'UiLearn: аккаунт будет удалён'),
  emailDeletionScheduled: (lang: Lang, date: string) =>
    lang === 'kk'
      ? `Аккаунтыңыз ${date} күні толығымен жойылады. Ойыңызды өзгертсеңіз, сол күнге дейін кіріп, «Аккаунтты қалпына келтіру» батырмасын басыңыз.`
      : `Ваш аккаунт будет полностью удалён ${date}. Если передумаете, до этой даты войдите и нажмите «Восстановить аккаунт».`,
};
