import { describe, expect, it } from 'vitest';
import { ageOn, canReceiveSms, isValidBirthDate, maskEmail, maskPhone, normalizeKzPhone } from '../src/common/text.js';
import { ERROR_CODES } from '../src/common/errors.js';
import { priceTotal } from '../src/modules/tariffs/pricing.js';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

describe('phones', () => {
  it.each([
    ['+7 701 123 45 67', '+77011234567'],
    ['87011234567', '+77011234567'],
    ['8 (701) 123-45-67', '+77011234567'],
    ['7011234567', '+77011234567'],
    ['+79161234567', null],
    ['123', null],
  ])('%s → %s', (input, out) => expect(normalizeKzPhone(input)).toBe(out));

  it('SMS only to mobile prefixes', () => {
    expect(canReceiveSms('+77011234567')).toBe(true);
    expect(canReceiveSms('+77771234567')).toBe(true);
    expect(canReceiveSms('+77271234567')).toBe(false); // Almaty landline
  });

  it('masks', () => {
    expect(maskPhone('+77011234567')).toBe('+7 701 *** ** 67');
    expect(maskEmail('aigerim@mail.kz')).toBe('a***@mail.kz');
  });
});

describe('age in Almaty', () => {
  // 2026-12-02 20:00 UTC is already 2026-12-03 in Almaty (UTC+5).
  const lateEveningUtc = new Date('2026-12-02T20:00:00Z');
  it('uses the Almaty date, not UTC', () => {
    expect(ageOn('2008-12-03', lateEveningUtc)).toBe(18);
    expect(ageOn('2008-12-04', lateEveningUtc)).toBe(17);
  });
  it('validates real dates', () => {
    expect(isValidBirthDate('1995-02-29', lateEveningUtc)).toBe(false);
    expect(isValidBirthDate('1996-02-29', lateEveningUtc)).toBe(true);
    expect(isValidBirthDate('2030-01-01', lateEveningUtc)).toBe(false);
    expect(isValidBirthDate('1899-12-31', lateEveningUtc)).toBe(false);
  });
});

describe('prices', () => {
  it('rounds down to whole tenge', () => {
    expect(priceTotal({ priceTenge: 4990, months: 3, discountPercent: 15, period: '3_months' })).toEqual({ totalTenge: 12724, perMonthTenge: 4241 });
    expect(priceTotal({ priceTenge: 15000, months: 3, discountPercent: 15, period: '3_months' })).toEqual({ totalTenge: 38250, perMonthTenge: 12750 });
    expect(priceTotal({ priceTenge: 16000, months: 0, discountPercent: 0, period: 'pack' })).toEqual({ totalTenge: 16000, perMonthTenge: null });
  });
});

describe('contract', () => {
  it('error codes in code and in openapi.yaml are the same list', () => {
    const spec = parse(readFileSync('openapi/openapi.yaml', 'utf8'));
    expect([...spec.components.schemas.ErrorCode.enum].sort()).toEqual([...ERROR_CODES].sort());
  });
});
