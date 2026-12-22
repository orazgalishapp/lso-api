/** Dependency-injection tokens. Every constructor parameter uses @Inject(token) explicitly. */
export const CONFIG = Symbol('CONFIG');
export const DB = Symbol('DB');
export const KV = Symbol('KV');
export const SMS_SENDER = Symbol('SMS_SENDER');
export const EMAIL_SENDER = Symbol('EMAIL_SENDER');
export const TELEGRAM = Symbol('TELEGRAM');
export const CLOCK = Symbol('CLOCK');
export const LEAD_NOTIFIER = Symbol('LEAD_NOTIFIER');
export const CAPTCHA_VERIFIER = Symbol('CAPTCHA_VERIFIER');
