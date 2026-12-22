import { isEnglishOnly } from './levels.js';
import { type LessonPlanContent, lessonPlanContentSchema } from '../bookings/lesson-plans.service.js';

/** The parts of a course lesson (AI-teacher format) that a tutor's plan is built from. */
export interface CourseLessonBody {
  lso_course?: string;
  title_en: string;
  objective_ru: string;
  objective_kk: string | null;
  checklist: Array<{ chunk_en: string; semantic_note?: string; l1_interference?: { ru?: string; kk?: string }; slot_values?: string[] }>;
  lso_story?: { episode_en?: string[]; context_ru?: string };
  lso_examples_kz?: string[];
  scheduled_review?: Array<{ chunk_en: string }>;
  teacher_freedom?: { situation_constraint?: string };
  preview_next_ru?: string;
  metadata?: { notes?: string };
}

/** The fixed lines of a plan. Intermediate and higher: English only, like the lessons themselves. */
const PLAN_TEXT = {
  ru: {
    warmUp: 'Разминка: вспомним фразы прошлых уроков.',
    warmUpFirst: 'Разминка: короткий разговор о дне ученика.',
    warmUpStudent: 'Отвечает на 2–3 вопроса, используя фразы прошлых уроков.',
    story: 'Короткая история урока.',
    storyStudent: 'Слушает или читает историю и находит в ней новые фразы.',
    phrasesStudent: 'Говорит каждую фразу два раза: по образцу, затем о себе, с другими словами.',
    rolePlay: 'Ролевая игра на тему урока.',
    rolePlayStudent: 'Разговор или ролевая игра: использует все фразы урока о своей жизни.',
    idea: 'Идея',
    recall: 'Какие фразы сегодня были новыми? Назовите 2–3.',
    recallStudent: 'Называет новые фразы и получает домашнее задание.',
    homework: 'Напишите 5 предложений о себе с фразами урока',
    exercise: 'Составьте фразу с новым словом.',
  },
  en: {
    warmUp: "Warm-up: let's remember the phrases from past lessons.",
    warmUpFirst: "Warm-up: a short chat about the student's day.",
    warmUpStudent: 'Answers 2–3 questions using phrases from past lessons.',
    story: 'A short story for this lesson.',
    storyStudent: 'Listens to or reads the story and finds the new phrases in it.',
    phrasesStudent: 'Says each phrase twice: following the model, then about themselves with different words.',
    rolePlay: 'A role-play on the topic of the lesson.',
    rolePlayStudent: 'A conversation or role-play: uses all the phrases to talk about their own life.',
    idea: 'Idea',
    recall: 'Which phrases were new today? Name 2–3.',
    recallStudent: 'Names the new phrases and gets the homework.',
    homework: "Write 5 sentences about yourself with today's phrases",
    exercise: 'Make the phrase with the new word.',
  },
};

const cut = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 1).trimEnd()}…`);
/** "I really like [boxing]" → "I really like boxing" (the slot shows its first value). */
export const phrase = (chunk: string) => chunk.replace(/\[([^\]]+)\]/g, '$1');
const take = <T>(xs: T[] | undefined, n: number) => (xs ?? []).slice(0, n);

/**
 * Turns a platform lesson into a plan in the school template (5 stages, slides, checklist, homework, grammar, exercises),
 * so the tutor can teach it as is or edit it like any own plan.
 */
export function lessonToPlan(l: CourseLessonBody): LessonPlanContent {
  const en = isEnglishOnly(l.lso_course);
  const t = PLAN_TEXT[en ? 'en' : 'ru'];
  const chunks = l.checklist.map((c) => phrase(c.chunk_en));
  const review = take(l.scheduled_review, 6).map((r) => phrase(r.chunk_en));
  const episode = l.lso_story?.episode_en ?? [];
  const traps = l.checklist.filter((c) => c.l1_interference?.ru || c.l1_interference?.kk).map((c) => cut(`${phrase(c.chunk_en)} — ${c.l1_interference?.ru ?? c.l1_interference?.kk}`, 300));

  // "Make the phrase": a slot with a different word than the example.
  const items: Array<{ prompt: string; answer: string }> = [];
  for (const c of l.checklist) {
    const other = (c.slot_values ?? []).find((v) => !c.chunk_en.includes(`[${v}]`) && !/[()]/.test(v));
    if (!other || !/\[[^\]]+\]/.test(c.chunk_en)) continue;
    const answer = c.chunk_en.replace(/\[[^\]]+\]/, other).replace(/\[([^\]]+)\]/g, '$1');
    const prompt = `${c.chunk_en.replace(/\[[^\]]+\]/, '…').replace(/\[([^\]]+)\]/g, '$1')} (${other})`;
    items.push({ prompt: cut(prompt, 200), answer: cut(answer, 200) });
  }

  const draft = {
    goal: cut(l.objective_ru, 300),
    stages: [
      {
        say: review.length ? [t.warmUp, ...review.map((r) => cut(r, 300))] : [t.warmUpFirst],
        student: t.warmUpStudent,
        keys: [],
      },
      {
        say: [!en && l.lso_story?.context_ru ? cut(l.lso_story.context_ru, 300) : t.story, ...take(episode, 9).map((x) => cut(x, 300))],
        student: t.storyStudent,
        keys: l.metadata?.notes ? [cut(l.metadata.notes, 300)] : [],
      },
      {
        say: take(chunks, 10).map((c) => cut(c, 300)),
        student: t.phrasesStudent,
        keys: take(traps, 10),
      },
      {
        say: l.teacher_freedom?.situation_constraint ? [cut(l.teacher_freedom.situation_constraint, 300)] : [t.rolePlay],
        student: t.rolePlayStudent,
        keys: take(l.lso_examples_kz, 10).map((x) => cut(`${t.idea}: ${x}`, 300)),
      },
      {
        say: [t.recall, ...(l.preview_next_ru ? [cut(l.preview_next_ru, 300)] : [])],
        student: t.recallStudent,
        keys: [],
      },
    ],
    slides: [
      ...(episode.length ? [{ title: 'Story', lines: take(episode, 8).map((x) => cut(x, 200)) }] : []),
      { title: 'Phrases', lines: take(chunks, 8).map((c) => cut(c, 200)) },
      ...(chunks.length > 8 ? [{ title: 'Phrases (2)', lines: chunks.slice(8, 16).map((c) => cut(c, 200)) }] : []),
      { title: 'Your turn', lines: ['Tell me about you.', ...take(chunks, 3).map((c) => cut(`${c} …`, 200))] },
    ],
    vocab: [],
    checklist: take(chunks, 10).map((c) => cut(c, 200)),
    homework: [cut(`${t.homework}: ${take(chunks, 4).join('; ')}.`, 300)],
    grammar: { title: cut(l.title_en, 120), explain: { ru: cut(l.objective_ru, 600), kk: cut(l.objective_kk ?? '', 600) }, examples: take(chunks, 8).map((c) => cut(c, 200)) },
    exercises: items.length ? [{ instruction: t.exercise, items: take(items, 12) }] : [],
    images: [],
    durationMin: null,
  };
  return lessonPlanContentSchema.parse(draft);
}
