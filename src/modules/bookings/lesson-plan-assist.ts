import { z } from 'zod';
import { PLAN_LEVELS } from './lesson-plans.service.js';

/**
 * «ИИ» buttons inside the plan editor: the tutor writes the plan themself and asks the AI to fill one part
 * (the goal, one stage, slides, words, grammar, an exercise, checklist and homework) from what is already written.
 */
export const ASSIST_PARTS = ['goal', 'stage', 'slides', 'words', 'grammar', 'exercises', 'wrapup'] as const;
export type AssistPart = (typeof ASSIST_PARTS)[number];

const short = (max: number) => z.string().trim().max(max);
export const assistSchema = z.strictObject({
  part: z.enum(ASSIST_PARTS),
  /** Which stage (0–4) for `part: "stage"`. */
  stage: z.number().int().min(0).max(4).optional(),
  /** An optional wish for this part («про еду», «more speaking»). */
  ask: short(200).default(''),
  explainLang: z.enum(['kk', 'ru']).default('ru'),
  /** What the tutor has written so far (only the text; the AI never gets the tutor's name). */
  plan: z.strictObject({
    title: z.string().trim().min(3).max(120),
    level: z.enum(PLAN_LEVELS).nullable().default(null),
    goal: short(300).default(''),
    durationMin: z.number().int().min(15).max(120).nullable().default(null),
    stages: z.array(z.array(short(300)).max(10)).max(5).default([]),
    words: z.array(short(60)).max(60).default([]),
    grammar: short(120).default(''),
  }),
}).refine((v) => v.part !== 'stage' || v.stage !== undefined, { message: 'Say which stage', path: ['stage'] });
export type AssistInput = z.output<typeof assistSchema>;

const line = (max: number) => z.string().trim().min(1).max(max);
const str = { type: 'string' } as const;
const arr = (items: unknown) => ({ type: 'array', items });
const obj = (properties: Record<string, unknown>) => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties });

/** What the model returns for each part (checked again here), its JSON Schema and what to ask for. */
export const ASSIST = {
  goal: {
    validate: z.object({ goal: line(300) }),
    schema: obj({ goal: str }),
    ask: 'Write the lesson goal: one sentence in English, "Student can ..." style, concrete and checkable.',
  },
  stage: {
    validate: z.object({ say: z.array(line(300)).min(2).max(8), student: line(300), keys: z.array(line(300)).max(8) }),
    schema: obj({ say: arr(str), student: str, keys: arr(str) }),
    ask: 'Fill this one stage of the lesson. "say": 3-6 short lines the teacher says or asks (English, at the level). "student": one line, what the student does. "keys": 2-5 model answers or typical mistakes with the correction ("I busy → I am busy").',
  },
  slides: {
    validate: z.object({ slides: z.array(z.object({ title: line(120), lines: z.array(line(200)).min(1).max(8) })).min(2).max(6) }),
    schema: obj({ slides: arr(obj({ title: str, lines: arr(str) })) }),
    ask: 'Make 3-5 slides the student sees: a short title and 2-6 short lines each (English; words, examples, questions). Not repeating what is already planned word for word.',
  },
  words: {
    validate: z.object({ words: z.array(z.object({ en: line(60), kk: line(80), ru: line(80), example: line(200) })).min(3).max(12) }),
    schema: obj({ words: arr(obj({ en: str, kk: str, ru: str, example: str })) }),
    ask: 'Give 6-10 useful words or short phrases for this lesson that are NOT in the list of words already there. Each with a short, correct, everyday Kazakh and Russian gloss and one example sentence at the level.',
  },
  grammar: {
    validate: z.object({ title: line(120), explain_kk: line(600), explain_ru: line(600), examples: z.array(line(200)).min(2).max(8) }),
    schema: obj({ title: str, explain_kk: str, explain_ru: str, examples: arr(str) }),
    ask: 'Explain the grammar point of this lesson (the one the teacher named, or the one that fits the lesson best): a short title, 2-4 simple sentences in Kazakh and the same in Russian, 3-5 English examples.',
  },
  exercises: {
    validate: z.object({ exercises: z.array(z.object({ instruction: line(200), items: z.array(z.object({ prompt: line(200), answer: line(200) })).min(3).max(10) })).min(1).max(2) }),
    schema: obj({ exercises: arr(obj({ instruction: str, items: arr(obj({ prompt: str, answer: str })) })) }),
    ask: 'Make 1 exercise (2 if the wish asks for more) on the words and grammar of this lesson: a short English instruction and 5-6 items, each with exactly one correct answer.',
  },
  wrapup: {
    validate: z.object({ checklist: z.array(line(200)).min(2).max(6), homework: z.array(line(300)).min(1).max(4) }),
    schema: obj({ checklist: arr(str), homework: arr(str) }),
    ask: 'Write a checklist of 3-4 things the student should be able to do by the end (short, checkable) and 2 homework tasks (English, clear, 10-20 minutes in total).',
  },
} satisfies Record<AssistPart, { validate: z.ZodType; schema: unknown; ask: string }>;

export type AssistResult = { [P in AssistPart]: { part: P } & z.output<(typeof ASSIST)[P]['validate']> }[AssistPart];

export const ASSIST_SYSTEM = `You help an English teacher at UiLearn, a school in Kazakhstan, write a one-to-one online lesson plan.
Students speak Kazakh or Russian. The plan follows the school template: 1 warm-up 5 min, 2 new topic (explanation) 10,
3 practice 20, 4 speaking 10, 5 wrap-up 5. The teacher writes the plan and asks you to fill one part. Keep to the lesson's
title, level and goal, and to what the teacher has already written: add to it, do not repeat it. Simple, natural English at
the given CEFR level. Never include real people's names, phone numbers, emails or links. Answer only with JSON that matches the schema.`;

const STAGES = ['1 Warm-up', '2 New topic (explanation)', '3 Practice', '4 Speaking', '5 Wrap-up'];

export function assistPrompt(input: AssistInput): string {
  const p = input.plan;
  const written = p.stages
    .map((s, i) => (s.length ? `${STAGES[i]}: ${s.join(' / ')}` : ''))
    .filter(Boolean)
    .join('\n');
  return [
    `Lesson title: ${p.title}`,
    `CEFR level: ${p.level ?? 'not set (assume A2)'}`,
    p.goal ? `Goal: ${p.goal}` : '',
    p.durationMin ? `Length: ${p.durationMin} minutes` : '',
    p.grammar ? `Grammar point: ${p.grammar}` : '',
    p.words.length ? `Words already in the plan: ${p.words.join(', ')}` : '',
    written ? `What the teacher wrote in the stages so far:\n${written}` : '',
    input.part === 'stage' ? `The stage to fill: ${STAGES[input.stage!]}` : '',
    `Explanation language of the teacher: ${input.explainLang === 'kk' ? 'Kazakh' : 'Russian'}`,
    `Task: ${ASSIST[input.part].ask}`,
    input.ask ? `The teacher's wish: ${input.ask}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/** Built-in answer for `AI_PROVIDER=fake`. */
export function fakeAssist(part: AssistPart, title: string, stage: number): unknown {
  const t = title.replace(/\s+/g, ' ').trim();
  switch (part) {
    case 'goal':
      return { goal: `Student can talk about ${t} in 5-6 sentences using new words.` };
    case 'stage':
      return {
        say: [`Stage ${stage + 1}: let's talk about ${t}.`, `What do you think about ${t}?`, 'Can you give me an example?'],
        student: 'Answers in short sentences',
        keys: ['I like it very much → I like it very much ✓', 'I very like it → I like it very much'],
      };
    case 'slides':
      return {
        slides: [
          { title: t, lines: [`Today: ${t}`, 'New words', 'Speaking'] },
          { title: 'Questions', lines: [`Do you like ${t}?`, 'Why? Why not?'] },
        ],
      };
    case 'words':
      return {
        words: [
          { en: 'favourite', kk: 'сүйікті', ru: 'любимый', example: `My favourite part of ${t} is the start.` },
          { en: 'enjoy', kk: 'ләззат алу', ru: 'наслаждаться', example: 'I enjoy it a lot.' },
          { en: 'boring', kk: 'іш пыстырарлық', ru: 'скучный', example: 'It is not boring at all.' },
        ],
      };
    case 'grammar':
      return {
        title: 'Present Simple',
        explain_kk: 'Үнемі болатын істер үшін Present Simple қолданамыз.',
        explain_ru: 'Present Simple — для регулярных действий и фактов.',
        examples: ['I play football on Sundays.', 'She works in a bank.'],
      };
    case 'exercises':
      return {
        exercises: [
          {
            instruction: 'Choose the right word',
            items: [
              { prompt: 'I ___ (enjoy / enjoys) it.', answer: 'enjoy' },
              { prompt: 'She ___ (like / likes) it.', answer: 'likes' },
              { prompt: 'They ___ (play / plays) every day.', answer: 'play' },
            ],
          },
        ],
      };
    case 'wrapup':
      return { checklist: ['Used 5 new words', 'Asked 3 questions'], homework: [`Write 5 sentences about ${t}.`] };
  }
}
