import { Inject, Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Clock } from '../../common/clock.js';
import { ApiError } from '../../common/errors.js';
import { CLOCK, DB } from '../../common/tokens.js';
import type { Db } from '../../infra/db/db.js';
import { tutorProfiles } from '../../infra/db/schema.js';
import { AiGatewayService } from '../ai/ai-gateway.service.js';
import { FakeAiProvider } from '../ai/ai-provider.js';
import { type LessonPlanContent, lessonPlanContentSchema, LessonPlansService, type LessonPlanView, PLAN_LEVELS } from './lesson-plans.service.js';

export const generatePlanSchema = z.strictObject({
  topic: z.string().trim().min(3).max(200),
  level: z.enum(PLAN_LEVELS),
  goal: z.string().trim().max(300).default(''),
  durationMin: z.union([z.literal(30), z.literal(45), z.literal(50), z.literal(60)]).default(50),
  /** Language of the explanations and of the main gloss (`tr`). */
  explainLang: z.enum(['kk', 'ru']).default('ru'),
});
export type GeneratePlanInput = z.output<typeof generatePlanSchema>;

const line = (max: number) => z.string().trim().min(1).max(max);
/** What the model must return (checked again here: lengths and counts). */
const generatedSchema = z.object({
  title: line(120),
  goal: line(300),
  warmup: z.array(line(300)).min(1).max(6),
  vocab: z.array(z.object({ en: line(60), kk: line(80), ru: line(80), example: line(200) })).min(3).max(20),
  grammar: z.object({ title: line(120), explain_kk: line(600), explain_ru: line(600), examples: z.array(line(200)).min(1).max(8) }),
  exercises: z.array(z.object({ instruction: line(200), items: z.array(z.object({ prompt: line(200), answer: line(200) })).min(1).max(12) })).min(1).max(6),
  speaking: z.array(line(300)).min(1).max(6),
  homework: z.array(line(300)).min(1).max(5),
  images: z.array(z.object({ slide_title: line(120), prompt: line(200) })).max(10),
});
type Generated = z.output<typeof generatedSchema>;

const str = { type: 'string' } as const;
const arr = (items: unknown) => ({ type: 'array', items });
const obj = (properties: Record<string, unknown>) => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties });
/** JSON Schema for structured outputs (same shape as `generatedSchema`). */
export const GENERATED_JSON_SCHEMA = obj({
  title: str,
  goal: str,
  warmup: arr(str),
  vocab: arr(obj({ en: str, kk: str, ru: str, example: str })),
  grammar: obj({ title: str, explain_kk: str, explain_ru: str, examples: arr(str) }),
  exercises: arr(obj({ instruction: str, items: arr(obj({ prompt: str, answer: str })) })),
  speaking: arr(str),
  homework: arr(str),
  images: arr(obj({ slide_title: str, prompt: str })),
});

const SYSTEM = `You write English lesson plans for one-to-one online lessons at UiLearn, a school in Kazakhstan.
Students speak Kazakh or Russian. Follow the school template: warm-up 5 min, new topic 10, practice 20, speaking 10, wrap-up 5
(scale to the given duration). Use simple, natural English at the given CEFR level. Give every word a Kazakh and a Russian
gloss (short, correct, everyday). Explain the grammar point briefly in both Kazakh and Russian. Exercises must have one clear
correct answer each. Never include real people's names, phone numbers, emails or links. Answer only with JSON that matches the schema.`;

export const youglishUrl = (en: string) => `https://youglish.com/pronounce/${encodeURIComponent(en.trim())}/english`;

/** The model's answer → a normal lesson plan the tutor edits like any other. */
export function toPlanContent(g: Generated, input: GeneratePlanInput): LessonPlanContent {
  const tr = (v: { kk: string; ru: string }) => (input.explainLang === 'kk' ? v.kk : v.ru);
  const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
  const slides = [
    { title: cut(g.title, 120), lines: [cut(g.goal, 200)] },
    { title: 'Words', lines: g.vocab.slice(0, 8).map((v) => cut(`${v.en} — ${tr(v)}`, 200)) },
    { title: cut(g.grammar.title, 120), lines: g.grammar.examples.slice(0, 8).map((e) => cut(e, 200)) },
    ...g.exercises.slice(0, 4).map((e) => ({ title: cut(e.instruction, 120), lines: e.items.slice(0, 8).map((i) => cut(i.prompt, 200)) })),
    { title: 'Speaking', lines: g.speaking.slice(0, 8).map((s) => cut(s, 200)) },
  ];
  const titles = slides.map((s) => s.title.toLowerCase());
  const content = {
    goal: input.goal || cut(g.goal, 300),
    stages: [
      { say: g.warmup.slice(0, 10).map((s) => cut(s, 300)), student: 'Answers the warm-up questions', keys: [] },
      {
        say: [cut(input.explainLang === 'kk' ? g.grammar.explain_kk : g.grammar.explain_ru, 300), ...g.grammar.examples.slice(0, 5).map((e) => cut(e, 300))],
        student: 'Reads the new words and the examples aloud',
        keys: g.vocab.slice(0, 10).map((v) => cut(`${v.en}: ${v.example}`, 300)),
      },
      {
        say: g.exercises.slice(0, 10).map((e) => cut(e.instruction, 300)),
        student: 'Does the exercises',
        keys: g.exercises.flatMap((e) => e.items.map((i) => cut(`${i.prompt} → ${i.answer}`, 300))).slice(0, 10),
      },
      { say: g.speaking.slice(0, 10).map((s) => cut(s, 300)), student: 'Speaks using the new words', keys: [] },
      { say: ['What new words do you remember?', 'Homework for next time'], student: 'Says 3 new words and a sentence with the grammar point', keys: [] },
    ],
    slides,
    vocab: g.vocab.map((v) => ({ en: cut(v.en, 60), tr: cut(tr(v), 80), kk: cut(v.kk, 80), ru: cut(v.ru, 80), example: cut(v.example, 200), youglishUrl: youglishUrl(v.en) })),
    checklist: ['Student used 5+ new words', 'Grammar point used correctly in speaking', 'Homework explained'],
    homework: g.homework.map((h) => cut(h, 300)),
    grammar: { title: cut(g.grammar.title, 120), explain: { kk: cut(g.grammar.explain_kk, 600), ru: cut(g.grammar.explain_ru, 600) }, examples: g.grammar.examples.map((e) => cut(e, 200)) },
    exercises: g.exercises.map((e) => ({ instruction: cut(e.instruction, 200), items: e.items.map((i) => ({ prompt: cut(i.prompt, 200), answer: cut(i.answer, 200) })) })),
    images: g.images
      .map((im) => ({ slide: Math.max(0, titles.indexOf(im.slide_title.toLowerCase())), prompt: cut(im.prompt, 200) }))
      .slice(0, 20),
    durationMin: input.durationMin,
  };
  return lessonPlanContentSchema.parse(content);
}

/** Built-in answer for `AI_PROVIDER=fake`: a small, valid plan around the topic. */
export function fakeLessonPlan(topic: string, level: string): Generated {
  const t = topic.replace(/\s+/g, ' ').trim();
  return {
    title: `${t} (${level})`,
    goal: `Talk about ${t} using new words and the Present Simple`,
    warmup: [`What do you know about ${t}?`, `When did you last think about ${t}?`],
    vocab: [
      { en: 'usually', kk: 'әдетте', ru: 'обычно', example: `I usually talk about ${t} with friends.` },
      { en: 'often', kk: 'жиі', ru: 'часто', example: 'We often practise English.' },
      { en: 'sometimes', kk: 'кейде', ru: 'иногда', example: 'Sometimes it is difficult.' },
      { en: 'never', kk: 'ешқашан', ru: 'никогда', example: 'I never give up.' },
    ],
    grammar: {
      title: 'Present Simple with adverbs of frequency',
      explain_kk: 'Үнемі болатын істер үшін Present Simple қолданамыз. Жиілік үстеуі етістіктің алдында тұрады.',
      explain_ru: 'Present Simple — для регулярных действий. Наречие частоты стоит перед глаголом.',
      examples: ['I usually get up at 7.', 'She often reads in English.'],
    },
    exercises: [
      {
        instruction: 'Put the word in the right place',
        items: [
          { prompt: 'I drink coffee. (usually)', answer: 'I usually drink coffee.' },
          { prompt: 'He is late. (never)', answer: 'He is never late.' },
        ],
      },
    ],
    speaking: [`Tell me about ${t}: what do you usually do?`, 'Ask me three questions with "how often".'],
    homework: [`Write 5 sentences about ${t} with usually / often / never.`],
    images: [{ slide_title: 'Words', prompt: 'A calendar with ticks on some days' }],
  };
}

/** "Make me a lesson": AI drafts a plan, it is saved as the tutor's own plan to edit. Part of the teacher subscription. */
@Injectable()
export class LessonPlanGeneratorService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(AiGatewayService) private readonly ai: AiGatewayService,
    @Inject(LessonPlansService) private readonly plans: LessonPlansService,
  ) {
    if (ai.provider instanceof FakeAiProvider) {
      ai.provider.register('lesson_plan', (req) => fakeLessonPlan(String(req.hints?.topic ?? 'my day'), String(req.hints?.level ?? 'A2')));
    }
  }

  async generate(tutorId: string, input: GeneratePlanInput): Promise<LessonPlanView> {
    const [p] = await this.db.select().from(tutorProfiles).where(and(eq(tutorProfiles.userId, tutorId)));
    if (!p) throw new ApiError(403, 'forbidden', 'Only tutors have lesson plans');
    if (!p.subscriptionPaidUntil || p.subscriptionPaidUntil <= this.clock.now()) {
      throw new ApiError(403, 'subscription_required', 'The AI lesson builder is part of the teacher subscription');
    }
    const prompt = [
      `Topic: ${input.topic}`,
      `CEFR level: ${input.level}`,
      `Lesson length: ${input.durationMin} minutes`,
      input.goal ? `Teacher's goal: ${input.goal}` : '',
      `Main explanation language: ${input.explainLang === 'kk' ? 'Kazakh' : 'Russian'}`,
      'Give 8-12 words, one grammar point, 2-3 exercises with 4-6 items each, 3 speaking tasks, 2 homework tasks and up to 4 picture ideas.',
    ]
      .filter(Boolean)
      .join('\n');
    const { data } = await this.ai.json({
      userId: tutorId,
      feature: 'lesson_plan',
      system: SYSTEM,
      prompt,
      schema: GENERATED_JSON_SCHEMA,
      validate: generatedSchema,
      hints: { topic: input.topic, level: input.level },
    });
    const content = toPlanContent(data, input);
    return this.plans.create(tutorId, { title: data.title.slice(0, 120), level: input.level, content });
  }
}
