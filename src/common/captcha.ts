/**
 * "I'm not a robot" check, asked only when something looks suspicious.
 * The real service is chosen with the Frontend chat (vault: 02 Аккаунты и вход, п. 3).
 */
export interface CaptchaVerifier {
  verify(token: string | undefined, ip: string): Promise<boolean>;
}

/** Until a service is chosen: accepts the fixed development token only outside production. */
export class DevCaptchaVerifier implements CaptchaVerifier {
  constructor(private readonly allowDevToken: boolean) {}
  async verify(token: string | undefined) {
    return this.allowDevToken && token === 'dev-captcha-ok';
  }
}
