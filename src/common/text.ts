import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { RULES } from '../config/config.js';

// ---------------------------------------------------------------- phones and emails

/**
 * Normalize a Kazakh number written in any common way to E.164 (+77011234567).
 * Returns null when it is not a +7 7xx number.
 */
export function normalizeKzPhone(input: string): string | null {
  let digits = input.replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('8')) digits = `7${digits.slice(1)}`;
  if (digits.length === 10 && digits.startsWith('7')) digits = `7${digits}`;
  return /^77\d{9}$/.test(digits) ? `+${digits}` : null;
}

export function canReceiveSms(e164: string): boolean {
  return RULES.smsPhoneRegex.test(e164);
}

export function normalizeEmail(input: string): string {
  return input.trim().toLowerCase();
}

/** "+7 701 *** ** 13" */
export function maskPhone(e164: string): string {
  const d = e164.replace(/\D/g, '');
  return `+${d[0]} ${d.slice(1, 4)} *** ** ${d.slice(-2)}`;
}

/** "a***@mail.kz" */
export function maskEmail(email: string): string {
  const [local = '', domain = ''] = email.split('@');
  return `${local.slice(0, 1)}***@${domain}`;
}

// ---------------------------------------------------------------- hashing

export function hmac(pepper: string, value: string): string {
  return createHmac('sha256', pepper).update(value).digest('hex');
}

export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function safeEqualHex(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'hex');
  const bb = Buffer.from(b, 'hex');
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

export function randomCode(length: number): string {
  let s = '';
  for (let i = 0; i < length; i++) s += String(randomInt(0, 10));
  return s;
}

// ---------------------------------------------------------------- age

/** Today's date (YYYY-MM-DD) in the given time zone. */
export function localDate(now: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** Full years between birthDate and today in Almaty. */
export function ageOn(birthDate: string, now: Date, timeZone = RULES.timezone): number {
  const [by, bm, bd] = birthDate.split('-').map(Number) as [number, number, number];
  const [ty, tm, td] = localDate(now, timeZone).split('-').map(Number) as [number, number, number];
  let age = ty - by;
  if (tm < bm || (tm === bm && td < bd)) age -= 1;
  return age;
}

/** Real calendar date between 1900-01-01 and today. */
export function isValidBirthDate(value: string, now: Date): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value) return false;
  return value >= '1900-01-01' && value <= localDate(now, RULES.timezone);
}

/**
 * True when a profile text carries a way to reach the person off the platform: a phone number (7+ digits), an email,
 * a link or a messenger handle. Tutors' CVs are shown to students; contacts stay inside UiLearn.
 */
export function hasContact(text: string): boolean {
  const digits = text.replace(/[\s()+\-.]/g, '');
  if (/\d{7,}/.test(digits)) return true;
  if (/[^\s@]+@[^\s@]+\.[a-z]{2,}/i.test(text)) return true;
  if (/(https?:\/\/|www\.|\b[a-z0-9-]+\.(kz|com|ru|me|org|net|io|link)\b|t\.me|wa\.me|instagram|whatsapp|telegram|ватсап|вотсап|телеграм|инстаграм)/i.test(text)) return true;
  if (/(^|\s)@[a-z0-9_]{3,}/i.test(text)) return true;
  return false;
}
