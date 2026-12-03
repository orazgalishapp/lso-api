import { readFileSync } from 'node:fs';
import { hash, verify } from '@node-rs/argon2';
import { RULES } from '../../config/config.js';
import { ApiError } from '../../common/errors.js';

/**
 * A short built-in list of the most common passwords. Production should point
 * PASSWORD_DENYLIST_PATH at a full list (~100k lines) stored with the app.
 */
const BUILT_IN = [
  '12345678', '123456789', '1234567890', '12345678910', '87654321', '11111111', '00000000', '88888888',
  '11223344', '12341234', '123123123', '11112222', '147258369', '123456789a', '1q2w3e4r', '1q2w3e4r5t',
  'qwertyui', 'qwerty123', 'qwertyuiop', 'asdfghjk', 'zxcvbnm1', 'password', 'password1', 'password123',
  'passw0rd', 'iloveyou', 'sunshine', 'princess', 'football', 'baseball', 'superman', 'whatever',
  'trustno1', 'abc12345', 'abcd1234', 'aa123456', 'q1w2e3r4', 'qazwsxedc', 'zaq12wsx', '1qaz2wsx',
  'kazakhstan', 'almaty123', 'astana123', 'qazaqstan', 'parol123', 'privet123', 'admin123', 'welcome1',
];

export class PasswordPolicy {
  private readonly deny: Set<string>;

  constructor(denylistPath?: string) {
    this.deny = new Set(BUILT_IN);
    if (denylistPath) {
      for (const line of readFileSync(denylistPath, 'utf8').split('\n')) {
        const p = line.trim().toLowerCase();
        if (p) this.deny.add(p);
      }
    }
  }

  assertStrong(password: string, field = 'password') {
    const tooShort = password.length < RULES.password.minLength;
    const common = this.deny.has(password.toLowerCase());
    const oneChar = new Set(password).size <= 2;
    if (tooShort || common || oneChar) {
      throw ApiError.validation([{ field, code: 'password_weak' }], 'password_weak');
    }
  }

  hash(password: string) {
    // Argon2id is the default algorithm of @node-rs/argon2 (OWASP minimum parameters).
    return hash(password, { memoryCost: 19456, timeCost: 2, parallelism: 1 });
  }

  private dummy?: Promise<string>;

  /** A real hash of a random string, computed once; used when the account does not exist. */
  dummyHash() {
    this.dummy ??= this.hash(`dummy-${Math.random()}-${Date.now()}`);
    return this.dummy;
  }

  verify(hashValue: string, password: string) {
    return verify(hashValue, password);
  }
}
