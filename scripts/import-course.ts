/**
 * Copies the platform course (Асель's lesson files from the methodology vault) into `src/seed/course/`.
 * Usage: npx tsx scripts/import-course.ts "<vault>/06 ИИ-учитель" [~/lso-web]
 * Every level in COURSES with a folder in the vault is imported (one generated file per level); the seed then loads
 * them into `course_lessons` on every start (the platform owns them; edits replace).
 * Internal fields are dropped: `lso_source` and `metadata.changes` (methodology notes), and the character sheet,
 * which is stored once per level instead of in every lesson. Each lesson gets `lso_course` (the level it belongs to).
 * With the website folder given, the same lessons are written to its `src/content/lessons/` (the student's
 * self-study lesson screen reads them at build time); old lesson files there are replaced.
 */
import { existsSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isEnglishOnly } from '../src/modules/course/levels.js';

const root = process.argv[2];
if (!root) throw new Error('usage: import-course.ts <vault>/06 ИИ-учитель [lso-web]');

type Text = { ru: string; kk: string };
/** Intermediate and higher are taught in English only (decision 2026-12-22): both site languages get the same text. */
const english = (s: string): Text => ({ ru: s, kk: s });
/** Levels in the order a student goes through them. `lesson_number` runs on across levels (Elementary 1–66, then 67…). */
const COURSES: Array<{ id: string; dir: string; prefix: string; title: Text; modules: Record<string, Text> }> = [
  {
    id: 'elementary',
    dir: 'Elementary',
    prefix: 'EL',
    title: { ru: 'Elementary (A1 → A2)', kk: 'Elementary (A1 → A2)' },
    // Topic titles (ru from the vault map; kk to be checked by a native speaker).
    modules: {
      'EL-00': { ru: 'Привет, я Дана', kk: 'Сәлем, мен Данамын' },
      'EL-01': { ru: 'Мои люди', kk: 'Менің адамдарым' },
      'EL-02': { ru: 'Свободное время', kk: 'Бос уақыт' },
      'EL-03': { ru: 'Учёба и общага', kk: 'Оқу және жатақхана' },
      'EL-04': { ru: 'Той и выходные', kk: 'Той және демалыс' },
      'EL-05': { ru: 'Казахстан: природа', kk: 'Қазақстан: табиғат' },
      'EL-06': { ru: 'Город вечером', kk: 'Кешкі қала' },
      'EL-07': { ru: 'Известные люди Казахстана', kk: 'Қазақстанның танымал адамдары' },
      'EL-08': { ru: 'Казахская кухня и кафе', kk: 'Қазақ асханасы және кафе' },
      'EL-09': { ru: 'Поездка Тимура', kk: 'Тимурдың сапары' },
      'EL-10': { ru: 'Первая работа', kk: 'Алғашқы жұмыс' },
    },
  },
  {
    id: 'pre-intermediate',
    dir: 'Pre-Intermediate',
    prefix: 'PI',
    title: { ru: 'Pre-Intermediate (A2 → B1)', kk: 'Pre-Intermediate (A2 → B1)' },
    modules: {
      'PI-00': { ru: 'Год спустя', kk: 'Бір жылдан кейін' },
      'PI-01': { ru: 'Что случилось?', kk: 'Не болды?' },
      'PI-02': { ru: 'Приключения на Алтае', kk: 'Алтайдағы шытырман оқиғалар' },
      'PI-03': { ru: 'Кино и сериалы', kk: 'Кино және сериалдар' },
      'PI-04': { ru: 'Наша планета: Арал и Балхаш', kk: 'Біздің планета: Арал мен Балқаш' },
      'PI-05': { ru: 'Мечты и профессии', kk: 'Арман және мамандықтар' },
      'PI-06': { ru: 'Дана в Манчестере', kk: 'Дана Манчестерде' },
      'PI-07': { ru: 'Деньги и покупки', kk: 'Ақша және сауда' },
      'PI-08': { ru: 'Загадка в общежитии', kk: 'Жатақханадағы құпия' },
      'PI-09': { ru: 'Изобретения и гаджеты', kk: 'Өнертабыстар мен гаджеттер' },
      'PI-R1': { ru: 'Повторение 1: блоки 0–2', kk: '1-қайталау: 0–2 блоктар' },
      'PI-R2': { ru: 'Повторение 2: блоки 3–4', kk: '2-қайталау: 3–4 блоктар' },
      'PI-R3': { ru: 'Повторение 3: блоки 5–6', kk: '3-қайталау: 5–6 блоктар' },
      'PI-R4': { ru: 'Повторение 4: блоки 7–9', kk: '4-қайталау: 7–9 блоктар' },
      'PI-R5': { ru: 'Повторение 5: итог уровня', kk: '5-қайталау: деңгей қорытындысы' },
    },
  },
  {
    id: 'intermediate',
    dir: 'Intermediate',
    prefix: 'IN',
    title: { ru: 'Intermediate (B1 → B1+)', kk: 'Intermediate (B1 → B1+)' },
    modules: {
      'IN-00': english('A New Chapter'),
      'IN-01': english('Three Generations'),
      'IN-02': english('Free Time'),
      'IN-R1': english('Review 1: topics 0–2'),
      'IN-03': english('Body and Health'),
      'IN-04': english('A Home of Your Own'),
      'IN-R2': english('Review 2: topics 3–4'),
      'IN-05': english('Technology'),
      'IN-06': english('People Who Inspire Us'),
      'IN-R3': english('Review 3: topics 5–6'),
      'IN-07': english('Art Around Us'),
      'IN-08': english('Messages'),
      'IN-09': english("Ellie and Tom's Trip"),
      'IN-R4': english('Review 4: topics 7–9'),
      'IN-R5': english('Review 5: the whole level'),
    },
  },
  {
    id: 'upper-intermediate',
    dir: 'Upper-Intermediate',
    prefix: 'UP',
    title: { ru: 'Upper-Intermediate (B1+ → B2)', kk: 'Upper-Intermediate (B1+ → B2)' },
    modules: {
      'UP-00': english('Together Again'),
      'UP-01': english('Fame and Blogs'),
      'UP-02': english('Nerves and Stress'),
      'UP-R1': english('Review 1: topics 0–2'),
      'UP-03': english('Customs and Manners'),
      'UP-04': english("Erik's Tours"),
      'UP-R2': english('Review 2: topics 3–4'),
      'UP-05': english('Relationships'),
      'UP-06': english('Health and Sport'),
      'UP-R3': english('Review 3: topics 5–6'),
      'UP-07': english('Truth and Fiction'),
      'UP-08': english('Changing the World Close to Home'),
      'UP-09': english('Money and Advertising'),
      'UP-R4': english('Review 4: topics 7–9'),
      'UP-R5': english('Review 5: the whole level'),
    },
  },
  {
    id: 'advanced',
    dir: 'Advanced',
    prefix: 'AD',
    title: { ru: 'Advanced (B2 → C1)', kk: 'Advanced (B2 → C1)' },
    modules: {
      'AD-01': english('Memory and Roots'),
      'AD-02': english('Stories on Screen and in Books'),
      'AD-R1': english('Review 1: topics 1–2'),
      'AD-03': english('People Close to Us'),
      'AD-04': english('Change'),
      'AD-R2': english('Review 2: topics 3–4'),
      'AD-05': english('Disagreeing Without a Fight'),
      'AD-06': english('The Future and Dreams'),
      'AD-R3': english('Review 3: topics 5–6'),
      'AD-07': english('Smart Travel'),
      'AD-08': english('Fashion, Food, Generations'),
      'AD-R4': english('Review 4: topics 7–8'),
      'AD-09': english('Rumours and Trust'),
      'AD-10': english('Science and Eternal Questions'),
      'AD-R5': english('Review 5: the whole level'),
    },
  },
  // Optional courses (EXTRA_COURSES in src/modules/course/levels.ts); numbers go on after Advanced (327…).
  {
    id: 'english-for-work',
    dir: 'English for Work',
    prefix: 'EW',
    title: { ru: 'English for Work (B1+ → B2)', kk: 'English for Work (B1+ → B2)' },
    modules: {
      'EW-01': english('Getting the Job'),
      'EW-R1': english("Review 1: the interview at Erik's"),
      'EW-02': english('On the Team'),
      'EW-R2': english('Review 2: the whole course'),
    },
  },
];

const all: Array<{ lso_lesson: string; lesson_number: number }> = [];
for (const c of COURSES) {
  const dir = join(root, c.dir);
  if (!existsSync(dir)) continue;
  const lessons: Array<{ lso_lesson: string; lesson_number: number }> = [];
  for (const sub of readdirSync(dir).sort()) {
    const p = join(dir, sub);
    if (!statSync(p).isDirectory()) continue;
    for (const f of readdirSync(p).sort()) {
      // Block lessons: PI-02-03_…; review lessons between blocks: PI-R1-01_….
      if (!new RegExp(`^${c.prefix}-(\\d\\d|R\\d)-\\d\\d_.*\\.json$`).test(f)) continue;
      const d = JSON.parse(readFileSync(join(p, f), 'utf8'));
      if (!c.modules[d.lso_module]) throw new Error(`no title for module ${d.lso_module}`);
      delete d.lso_source;
      delete d.lso_story?.characters;
      if (d.metadata) delete d.metadata.changes;
      if (isEnglishOnly(c.id)) {
        if (!d.objective_en || !d.preview_next_en) throw new Error(`${d.lso_lesson}: objective_en and preview_next_en are required at this level`);
        // What the student sees in either site language. The Russian originals stay in the vault.
        d.objective_ru = d.objective_kk = d.objective_en;
        d.preview_next_ru = d.preview_next_kk = d.preview_next_en;
      }
      delete d.objective_en;
      delete d.preview_next_en;
      d.lso_course = c.id;
      d.lso_module_title = c.modules[d.lso_module];
      lessons.push(d);
    }
  }
  lessons.sort((a, b) => a.lesson_number - b.lesson_number);
  const characters = JSON.parse(readFileSync(join(dir, 'characters.json'), 'utf8'));
  const out = `// Generated by scripts/import-course.ts from the methodology vault. Do not edit by hand.
/* eslint-disable */
import type { CourseSource } from './index.js';

export const COURSE: CourseSource = {
  id: ${JSON.stringify(c.id)},
  title: ${JSON.stringify(c.title)},
  modules: ${JSON.stringify(c.modules, null, 2)},
  characters: ${JSON.stringify(characters, null, 2)},
  lessons: ${JSON.stringify(lessons, null, 2)},
};
`;
  writeFileSync(new URL(`../src/seed/course/${c.id}.ts`, import.meta.url), out);
  console.log(`${c.id}: ${lessons.length} lessons`);
  all.push(...lessons);
}

const positions = all.map((l) => l.lesson_number);
if (new Set(positions).size !== positions.length) throw new Error('lesson_number repeats across levels');

const web = process.argv[3];
if (web) {
  const target = join(web, 'src', 'content', 'lessons');
  for (const f of readdirSync(target)) if (f.endsWith('.json')) unlinkSync(join(target, f));
  for (const l of all) writeFileSync(join(target, `${l.lso_lesson}.json`), `${JSON.stringify(l, null, 2)}\n`);
  console.log(`website: ${all.length} lessons in ${target}`);
}
