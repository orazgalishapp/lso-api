import { RULES } from '../../config/config.js';

const MIN = 60_000;

/** "15.12, 19:00" and "15.12.2026" in Kazakhstan time (one zone, UTC+5). */
const shift = (d: Date) => new Date(d.getTime() + RULES.lessons.tzOffsetMin * MIN);
const pad = (n: number) => String(n).padStart(2, '0');
export const localWhen = (d: Date) => {
  const x = shift(d);
  return `${pad(x.getUTCDate())}.${pad(x.getUTCMonth() + 1)}, ${pad(x.getUTCHours())}:${pad(x.getUTCMinutes())}`;
};
export const localDay = (d: Date) => {
  const x = shift(d);
  return `${pad(x.getUTCDate())}.${pad(x.getUTCMonth() + 1)}.${x.getUTCFullYear()}`;
};
