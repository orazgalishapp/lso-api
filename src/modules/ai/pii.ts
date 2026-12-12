/**
 * Removes personal data from text before it goes to an AI model (vault 06 "Защита данных"):
 * e-mail addresses, phone numbers, card / IIN-like digit runs, links. Names cannot be found reliably by a pattern:
 * that is why the gateway never sends names at all (only a pseudonym), and users are told not to type them.
 */
const RULES: Array<[RegExp, string]> = [
  [/[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/gu, '[email]'],
  [/https?:\/\/\S+/giu, '[link]'],
  // 12-digit IIN, 16-digit cards (with spaces or dashes)
  [/\b(?:\d[ -]?){12,19}\b/gu, '[number]'],
  // Phones: +7 701 123 45 67, 8(701)1234567, 87011234567
  [/(?:\+?\d[\s()-]*){10,13}/gu, '[phone]'],
];

export function scrubPii(text: string): string {
  let out = text;
  for (const [re, label] of RULES) out = out.replace(re, label);
  return out;
}
