/**
 * The levels of the platform course, in the order a student goes through them. The lessons themselves are in
 * `src/seed/course/` (one generated file per level, same ids and order — a test checks that they match).
 */
export const COURSE_LEVELS = [
  { id: 'elementary', title: { ru: 'Elementary (A1 → A2)', kk: 'Elementary (A1 → A2)' } },
  { id: 'pre-intermediate', title: { ru: 'Pre-Intermediate (A2 → B1)', kk: 'Pre-Intermediate (A2 → B1)' } },
] as const;

export type CourseId = (typeof COURSE_LEVELS)[number]['id'];
export const COURSE_IDS = COURSE_LEVELS.map((c) => c.id) as [CourseId, ...CourseId[]];

/** Where a student starts by their level (the level test or what they chose): A1 → Elementary, A2 and above → Pre-Intermediate. */
export const START_BY_LEVEL: Record<string, CourseId> = { A1: 'elementary', A2: 'pre-intermediate', B1: 'pre-intermediate' };
