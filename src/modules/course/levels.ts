/**
 * The levels of the platform course, in the order a student goes through them. The lessons themselves are in
 * `src/seed/course/` (one generated file per level, same ids and order — a test checks that they match).
 */
export const COURSE_LEVELS = [
  { id: 'elementary', title: { ru: 'Elementary (A1 → A2)', kk: 'Elementary (A1 → A2)' } },
  { id: 'pre-intermediate', title: { ru: 'Pre-Intermediate (A2 → B1)', kk: 'Pre-Intermediate (A2 → B1)' } },
  { id: 'intermediate', title: { ru: 'Intermediate (B1 → B1+)', kk: 'Intermediate (B1 → B1+)' } },
  { id: 'upper-intermediate', title: { ru: 'Upper-Intermediate (B1+ → B2)', kk: 'Upper-Intermediate (B1+ → B2)' } },
  { id: 'advanced', title: { ru: 'Advanced (B2 → C1)', kk: 'Advanced (B2 → C1)' } },
] as const;

export type CourseId = (typeof COURSE_LEVELS)[number]['id'];

/**
 * Short optional courses next to the levels (owner's decision 2026-12-29; map in the vault, «Дополнительные курсы — карта
 * уроков»). They use the same lessons and steps, but are never part of the automatic path: finishing Advanced does not
 * open them, and a lesson from one does not move the student off their level.
 */
export const EXTRA_COURSES = [
  { id: 'english-for-work', title: { ru: 'English for Work (B1+ → B2)', kk: 'English for Work (B1+ → B2)' } },
] as const;

/**
 * Levels taught in English only, without Russian or Kazakh (decision 2026-12-22): lesson screens, goals, topic titles,
 * plans made from the lessons and Асель's chat. The website has the same list in `src/lib/lesson-lang.ts`.
 */
const ENGLISH_ONLY: readonly string[] = ['intermediate', 'upper-intermediate', 'advanced', 'english-for-work'];
export const isEnglishOnly = (course: string | undefined) => !!course && ENGLISH_ONLY.includes(course);

export const COURSE_IDS = COURSE_LEVELS.map((c) => c.id) as [CourseId, ...CourseId[]];

/**
 * Where a student starts by their level (the level test or what they chose): A1 → Elementary, A2 → Pre-Intermediate, B1 → Intermediate
 * (switched 2026-12-17 once Intermediate blocks 0–2 and review 1 were on the site; decision in the vault's Intermediate map).
 */
/** Test result → first course. B2 starts with Upper-Intermediate (B1+ → B2) to make the B2 solid; C1 goes to Advanced. */
export const START_BY_LEVEL: Record<string, CourseId> = { A1: 'elementary', A2: 'pre-intermediate', B1: 'intermediate', B2: 'upper-intermediate', C1: 'advanced' };
