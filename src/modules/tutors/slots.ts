/**
 * Free lesson times, worked out (never stored): the tutor's week template, minus time off, minus lessons already
 * booked. All template times are local Kazakhstan time (fixed offset, no daylight saving).
 */

const MIN = 60_000;
const DAY_MS = 1440 * MIN;

export type Rule = { weekday: number; startMin: number; endMin: number };
export type Busy = { start: Date; end: Date };

/** "YYYY-MM-DD" (local) → UTC milliseconds of that local midnight. */
export const localMidnight = (date: string, offsetMin: number) => Date.parse(`${date}T00:00:00Z`) - offsetMin * MIN;

/** UTC moment → local date "YYYY-MM-DD". */
export const localDate = (ms: number, offsetMin: number) => new Date(ms + offsetMin * MIN).toISOString().slice(0, 10);

/** 1 = Monday … 7 = Sunday. */
export function isoWeekday(date: string) {
  const d = new Date(`${date}T00:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
}

export const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

const overlaps = (s: number, e: number, b: Busy) => s < b.end.getTime() && e > b.start.getTime();

export interface SlotOptions {
  rules: Rule[];
  /** Time off and lessons (the tutor's, and the student's own) — nothing may overlap them. */
  busy: Busy[];
  /** First local date. */
  from: string;
  days: number;
  now: Date;
  durationMin: number;
  stepMin: number;
  minLeadMin: number;
  maxAheadDays: number;
  offsetMin: number;
}

/** Free start times, soonest first: every `stepMin` inside each window, where the whole lesson fits. */
export function freeSlots(o: SlotOptions): Date[] {
  const earliest = o.now.getTime() + o.minLeadMin * MIN;
  const latest = o.now.getTime() + o.maxAheadDays * DAY_MS;
  const out = new Set<number>();
  for (let i = 0; i < o.days; i++) {
    const date = addDays(o.from, i);
    const wd = isoWeekday(date);
    const midnight = localMidnight(date, o.offsetMin);
    for (const r of o.rules) {
      if (r.weekday !== wd) continue;
      for (let t = r.startMin; t + o.durationMin <= r.endMin; t += o.stepMin) {
        const s = midnight + t * MIN;
        const e = s + o.durationMin * MIN;
        if (s < earliest || s > latest) continue;
        if (o.busy.some((b) => overlaps(s, e, b))) continue;
        out.add(s);
      }
    }
  }
  return [...out].sort((a, b) => a - b).map((ms) => new Date(ms));
}

/** Does a lesson starting at `start` lie wholly inside one window of the template and outside all time off? */
export function fitsSchedule(start: Date, durationMin: number, rules: Rule[], timeOff: Busy[], offsetMin: number): boolean {
  const s = start.getTime();
  const e = s + durationMin * MIN;
  const date = localDate(s, offsetMin);
  const minute = (s - localMidnight(date, offsetMin)) / MIN;
  const wd = isoWeekday(date);
  const inWindow = rules.some((r) => r.weekday === wd && minute >= r.startMin && minute + durationMin <= r.endMin);
  return inWindow && !timeOff.some((b) => overlaps(s, e, b));
}

/** "18:30" ↔ 1110. "24:00" = 1440 (end of the day). */
export const toMin = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h! * 60 + m!;
};
export const toHhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
