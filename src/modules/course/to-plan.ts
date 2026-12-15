import { type LessonPlanContent, lessonPlanContentSchema } from '../bookings/lesson-plans.service.js';

/** The parts of a course lesson (AI-teacher format) that a tutor's plan is built from. */
export interface CourseLessonBody {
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

const cut = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 1).trimEnd()}…`);
/** "I really like [boxing]" → "I really like boxing" (the slot shows its first value). */
export const phrase = (chunk: string) => chunk.replace(/\[([^\]]+)\]/g, '$1');
const take = <T>(xs: T[] | undefined, n: number) => (xs ?? []).slice(0, n);

/**
 * Turns a platform lesson into a plan in the school template (5 stages, slides, checklist, homework, grammar, exercises),
 * so the tutor can teach it as is or edit it like any own plan.
 */
export function lessonToPlan(l: CourseLessonBody): LessonPlanContent {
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
        say: review.length ? ['Разминка: вспомним фразы прошлых уроков.', ...review.map((r) => cut(r, 300))] : ['Разминка: короткий разговор о дне ученика.'],
        student: 'Отвечает на 2–3 вопроса, используя фразы прошлых уроков.',
        keys: [],
      },
      {
        say: [l.lso_story?.context_ru ? cut(l.lso_story.context_ru, 300) : 'Короткая история урока.', ...take(episode, 9).map((x) => cut(x, 300))],
        student: 'Слушает или читает историю и находит в ней новые фразы.',
        keys: l.metadata?.notes ? [cut(l.metadata.notes, 300)] : [],
      },
      {
        say: take(chunks, 10).map((c) => cut(c, 300)),
        student: 'Говорит каждую фразу два раза: по образцу, затем о себе, с другими словами.',
        keys: take(traps, 10),
      },
      {
        say: l.teacher_freedom?.situation_constraint ? [cut(l.teacher_freedom.situation_constraint, 300)] : ['Ролевая игра на тему урока.'],
        student: 'Разговор или ролевая игра: использует все фразы урока о своей жизни.',
        keys: take(l.lso_examples_kz, 10).map((x) => cut(`Идея: ${x}`, 300)),
      },
      {
        say: ['Какие фразы сегодня были новыми? Назовите 2–3.', ...(l.preview_next_ru ? [cut(l.preview_next_ru, 300)] : [])],
        student: 'Называет новые фразы и получает домашнее задание.',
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
    homework: [cut(`Напишите 5 предложений о себе с фразами урока: ${take(chunks, 4).join('; ')}.`, 300)],
    grammar: { title: cut(l.title_en, 120), explain: { ru: cut(l.objective_ru, 600), kk: cut(l.objective_kk ?? '', 600) }, examples: take(chunks, 8).map((c) => cut(c, 200)) },
    exercises: items.length ? [{ instruction: 'Составьте фразу с новым словом.', items: take(items, 12) }] : [],
    images: [],
    durationMin: null,
  };
  return lessonPlanContentSchema.parse(draft);
}
