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

const root = process.argv[2];
if (!root) throw new Error('usage: import-course.ts <vault>/06 ИИ-учитель [lso-web]');

type Text = { ru: string; kk: string };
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
      'IN-00': { ru: 'Новая глава', kk: 'Жаңа тарау' },
      'IN-01': { ru: 'Три поколения', kk: 'Үш буын' },
      'IN-02': { ru: 'Свободное время', kk: 'Бос уақыт' },
      'IN-R1': { ru: 'Повторение 1: блоки 0–2', kk: '1-қайталау: 0–2 блоктар' },
      'IN-03': { ru: 'Тело и здоровье', kk: 'Дене және денсаулық' },
      'IN-04': { ru: 'Свой дом', kk: 'Өз үйің' },
      'IN-R2': { ru: 'Повторение 2: блоки 3–4', kk: '2-қайталау: 3–4 блоктар' },
      'IN-05': { ru: 'Технологии', kk: 'Технологиялар' },
      'IN-06': { ru: 'Люди, которые вдохновляют', kk: 'Шабыттандыратын адамдар' },
      'IN-R3': { ru: 'Повторение 3: блоки 5–6', kk: '3-қайталау: 5–6 блоктар' },
      'IN-07': { ru: 'Искусство вокруг нас', kk: 'Айналадағы өнер' },
      'IN-08': { ru: 'Сообщения', kk: 'Хабарламалар' },
      'IN-09': { ru: 'Путешествие Элли и Тома', kk: 'Элли мен Томның саяхаты' },
      'IN-R4': { ru: 'Повторение 4: блоки 7–9', kk: '4-қайталау: 7–9 блоктар' },
      'IN-R5': { ru: 'Повторение 5: итог уровня', kk: '5-қайталау: деңгей қорытындысы' },
    },
  },
  {
    id: 'upper-intermediate',
    dir: 'Upper-Intermediate',
    prefix: 'UP',
    title: { ru: 'Upper-Intermediate (B1+ → B2)', kk: 'Upper-Intermediate (B1+ → B2)' },
    modules: {
      'UP-00': { ru: 'Снова вместе', kk: 'Қайта бірге' },
      'UP-01': { ru: 'Слава и блоги', kk: 'Атақ және блогтар' },
      'UP-02': { ru: 'Нервы и стресс', kk: 'Жүйке және стресс' },
      'UP-R1': { ru: 'Повторение 1: блоки 0–2', kk: '1-қайталау: 0–2 блоктар' },
      'UP-03': { ru: 'Обычаи и этикет', kk: 'Салт-дәстүр және әдеп' },
      'UP-04': { ru: 'Туризм Ерика', kk: 'Еріктің туризмі' },
      'UP-R2': { ru: 'Повторение 2: блоки 3–4', kk: '2-қайталау: 3–4 блоктар' },
      'UP-05': { ru: 'Отношения', kk: 'Қарым-қатынас' },
      'UP-06': { ru: 'Здоровье и спорт', kk: 'Денсаулық және спорт' },
      'UP-R3': { ru: 'Повторение 3: блоки 5–6', kk: '3-қайталау: 5–6 блоктар' },
      'UP-07': { ru: 'Правда и выдумки', kk: 'Шындық пен өтірік' },
      'UP-08': { ru: 'Изменить мир — рядом с домом', kk: 'Әлемді өзгерту — үйдің жанында' },
      'UP-09': { ru: 'Деньги и реклама', kk: 'Ақша және жарнама' },
      'UP-R4': { ru: 'Повторение 4: блоки 7–9', kk: '4-қайталау: 7–9 блоктар' },
      'UP-R5': { ru: 'Повторение 5: итог уровня', kk: '5-қайталау: деңгей қорытындысы' },
    },
  },
  {
    id: 'advanced',
    dir: 'Advanced',
    prefix: 'AD',
    title: { ru: 'Advanced (B2 → C1)', kk: 'Advanced (B2 → C1)' },
    modules: {
      'AD-01': { ru: 'Память и истоки', kk: 'Жад және тамырлар' },
      'AD-02': { ru: 'Истории на экране и в книгах', kk: 'Экран мен кітаптағы әңгімелер' },
      'AD-R1': { ru: 'Повторение 1: блоки 1–2', kk: '1-қайталау: 1–2 блоктар' },
      'AD-03': { ru: 'Люди рядом', kk: 'Жанымыздағы адамдар' },
      'AD-04': { ru: 'Перемены', kk: 'Өзгерістер' },
      'AD-R2': { ru: 'Повторение 2: блоки 3–4', kk: '2-қайталау: 3–4 блоктар' },
      'AD-05': { ru: 'Спор без ссоры', kk: 'Ұрыссыз дау' },
      'AD-06': { ru: 'Будущее и мечты', kk: 'Болашақ пен арман' },
      'AD-R3': { ru: 'Повторение 3: блоки 5–6', kk: '3-қайталау: 5–6 блоктар' },
      'AD-07': { ru: 'Путешествия с умом', kk: 'Ақылмен саяхат' },
      'AD-08': { ru: 'Мода, еда, поколения', kk: 'Сән, тағам, ұрпақтар' },
      'AD-R4': { ru: 'Повторение 4: блоки 7–8', kk: '4-қайталау: 7–8 блоктар' },
      'AD-09': { ru: 'Слухи и доверие', kk: 'Өсек және сенім' },
      'AD-10': { ru: 'Наука и вечные вопросы', kk: 'Ғылым және мәңгілік сұрақтар' },
      'AD-R5': { ru: 'Повторение 5: итог уровня', kk: '5-қайталау: деңгей қорытындысы' },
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
