import { Inject, Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Clock } from '../../common/clock.js';
import { ApiError } from '../../common/errors.js';
import { CLOCK, DB } from '../../common/tokens.js';
import { RULES } from '../../config/config.js';
import type { Db } from '../../infra/db/db.js';
import { tutorProfiles } from '../../infra/db/schema.js';
import { AiGatewayService } from '../ai/ai-gateway.service.js';
import { FakeAiProvider } from '../ai/ai-provider.js';
import { ASSIST, ASSIST_SYSTEM, type AssistInput, assistPrompt, type AssistResult, fakeAssist } from './lesson-plan-assist.js';
import { type LessonPlanContent, lessonPlanContentSchema, LessonPlansService, type LessonPlanView, PLAN_LEVELS } from './lesson-plans.service.js';

const durationSchema = z.union([z.literal(30), z.literal(45), z.literal(50), z.literal(60)]).default(50);
/** Language of the explanations and of the main gloss (`tr`). */
const explainLangSchema = z.enum(['kk', 'ru']).default('ru');

/** One way of presenting the lesson, from «ideas»; the tutor picks one and the full plan follows it. */
const ideaSchema = z.strictObject({
  title: z.string().trim().min(1).max(120),
  approach: z.string().trim().min(1).max(200),
  summary: z.string().trim().min(1).max(500),
  activities: z.array(z.string().trim().min(1).max(200)).min(1).max(6),
  words: z.array(z.string().trim().min(1).max(60)).max(12).default([]),
});
export type LessonIdea = z.output<typeof ideaSchema>;

export const generatePlanSchema = z.strictObject({
  topic: z.string().trim().min(3).max(200),
  level: z.enum(PLAN_LEVELS),
  goal: z.string().trim().max(300).default(''),
  /** What the lesson should teach, in the tutor's words («Past Simple of irregular verbs, talking about a trip»). */
  teaches: z.string().trim().max(300).default(''),
  /** What the AI read from the tutor's photos («ideas» returns it), so the photos are sent only once. */
  material: z.string().trim().max(4000).default(''),
  /** The chosen way of presenting it. */
  idea: ideaSchema.optional(),
  durationMin: durationSchema,
  explainLang: explainLangSchema,
});
export type GeneratePlanInput = z.output<typeof generatePlanSchema>;

const photoSchema = z.strictObject({
  mediaType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  data: z
    .string()
    .min(100)
    .max(RULES.ai.lessonPhotos.maxBase64Chars)
    .regex(/^[A-Za-z0-9+/]+={0,2}$/, 'base64 without the data: prefix'),
});

/** Step 1 of «Сделать урок с ИИ»: a topic (and what it teaches), or photos of the tutor's material, or both. */
export const lessonIdeasSchema = z
  .strictObject({
    topic: z.string().trim().max(200).default(''),
    teaches: z.string().trim().max(300).default(''),
    level: z.enum(PLAN_LEVELS),
    durationMin: durationSchema,
    explainLang: explainLangSchema,
    photos: z.array(photoSchema).max(RULES.ai.lessonPhotos.max).default([]),
    /** «Ещё варианты»: titles already shown, so the next three are different. */
    avoid: z.array(z.string().trim().min(1).max(120)).max(12).default([]),
  })
  .refine((v) => v.topic.length >= 3 || v.photos.length > 0, { message: 'Give a topic or at least one photo', path: ['topic'] });
export type LessonIdeasInput = z.output<typeof lessonIdeasSchema>;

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

/** What the model returns for «ideas». */
const ideasGeneratedSchema = z.object({
  topic: line(200),
  material: z.string().trim().max(4000),
  ideas: z
    .array(z.object({ title: line(120), approach: line(200), summary: line(500), activities: z.array(line(200)).min(2).max(6), words: z.array(line(60)).max(12) }))
    .length(3),
});
type IdeasGenerated = z.output<typeof ideasGeneratedSchema>;
export const IDEAS_JSON_SCHEMA = obj({
  topic: str,
  material: str,
  ideas: arr(obj({ title: str, approach: str, summary: str, activities: arr(str), words: arr(str) })),
});

const IDEAS_SYSTEM = `You help English teachers at UiLearn, a school in Kazakhstan, plan one-to-one online lessons.
Students speak Kazakh or Russian. The teacher gives a topic (and what it should teach), or photos of their own material
(a textbook page, a worksheet, notes), or both.
1. "topic": a short lesson topic in English (from the teacher's words, or what the photos are about).
2. "material": if there are photos, write down what is useful in them for the lesson: the grammar point, the words, short
   texts or exercises (shortened, in English, at most about 600 words). Leave out people's names, faces, phone numbers,
   emails, school or class names. Without photos: an empty string.
3. "ideas": exactly 3 clearly different ways to present this lesson to the student, for example through a story, through a
   game or challenge, through talking about the student's own life, through a role-play, through a short video-style
   dialogue. Each: a catchy "title" (English, max 8 words), "approach" (one line, in the explanation language), "summary"
   (2-3 sentences in the explanation language: how the lesson goes), 3-4 "activities" (short, English), 4-8 key "words".
Keep the same learning goal in all three; only the way of presenting changes. Simple, natural English at the given CEFR
level. Answer only with JSON that matches the schema.`;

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

/** Built-in answer for `AI_PROVIDER=fake`: three ideas around the topic, skipping titles already shown (6 in all). */
export function fakeLessonIdeas(topic: string, photos: number, avoid: string[] = []): IdeasGenerated {
  const t = topic.replace(/\s+/g, ' ').trim() || 'my weekend';
  const words = ['usually', 'often', 'sometimes', 'never', 'weekend'];
  const all: LessonIdea[] = [
    { title: `The story of ${t}`, approach: 'Через историю', summary: `Ученик слушает короткую историю про «${t}», находит новые слова и пересказывает её.`, activities: ['Listen to a short story', 'Find 5 new words', 'Retell the story'], words },
    { title: `${t}: the challenge`, approach: 'Через игру', summary: 'Слова и грамматика в мини-соревновании: кто быстрее составит правильное предложение.', activities: ['Word race', 'Build the sentence', 'True or false?'], words },
    { title: `My own ${t}`, approach: 'Через разговор о себе', summary: 'Ученик говорит о своей жизни, учитель задаёт вопросы и поправляет.', activities: ['Warm-up questions', 'Interview each other', 'Tell about yourself'], words },
    { title: `${t}: a role-play`, approach: 'Через ролевую игру', summary: 'Ученик и учитель разыгрывают жизненную сцену, потом меняются ролями.', activities: ['Read the situation', 'Act it out', 'Swap roles'], words },
    { title: `${t} in pictures`, approach: 'Через картинки', summary: 'Ученик описывает картинки и находит отличия, новые слова — сразу в речи.', activities: ['Describe the picture', 'Spot the difference', 'Guess what happens next'], words },
    { title: `Plan your ${t}`, approach: 'Через задачу', summary: 'Ученик решает практическую задачу: составляет план и объясняет свой выбор.', activities: ['Read the task', 'Make a plan', 'Present your plan'], words },
  ];
  const seen = new Set(avoid.map((a) => a.toLowerCase()));
  const fresh = all.filter((i) => !seen.has(i.title.toLowerCase()));
  return {
    topic: t,
    material: photos ? `From ${photos} photo(s): a short text about ${t} with frequency adverbs (usually, often, never) and 6 gap-fill sentences.` : '',
    ideas: fresh.length >= 3 ? fresh.slice(0, 3) : all.slice(0, 3),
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
      ai.provider.register('lesson_assist', (req) => fakeAssist(String(req.hints?.part) as AssistInput['part'], String(req.hints?.title ?? ''), Number(req.hints?.stage ?? 0)));
      ai.provider.register('lesson_ideas', (req) => fakeLessonIdeas(String(req.hints?.topic ?? ''), req.images?.length ?? 0, Array.isArray(req.hints?.avoid) ? (req.hints.avoid as string[]) : []));
    }
  }

  private async mustSubscribe(tutorId: string) {
    const [p] = await this.db.select().from(tutorProfiles).where(and(eq(tutorProfiles.userId, tutorId)));
    if (!p) throw new ApiError(403, 'forbidden', 'Only tutors have lesson plans');
    if (!p.subscriptionPaidUntil || p.subscriptionPaidUntil <= this.clock.now()) {
      throw new ApiError(403, 'subscription_required', 'The AI lesson builder is part of the teacher subscription');
    }
  }

  /**
   * Step 1: three ways of presenting the lesson (and, from photos, what is in them). Not counted against the daily
   * limit: the plan the tutor then makes is the one that counts.
   */
  async ideas(tutorId: string, input: LessonIdeasInput): Promise<{ topic: string; material: string; ideas: LessonIdea[] }> {
    await this.mustSubscribe(tutorId);
    const prompt = [
      input.topic ? `Teacher's topic: ${input.topic}` : 'No topic given: take it from the photos.',
      input.teaches ? `What the lesson should teach: ${input.teaches}` : '',
      input.photos.length ? `Photos of the teacher's material: ${input.photos.length} (above).` : '',
      `CEFR level: ${input.level}`,
      `Lesson length: ${input.durationMin} minutes`,
      `Explanation language (for "approach" and "summary"): ${input.explainLang === 'kk' ? 'Kazakh' : 'Russian'}`,
      input.avoid.length
        ? `The teacher has already seen these ideas and wants different ones. Use other ways of presenting it, with new titles:\n- ${input.avoid.join('\n- ')}`
        : '',
    ]
      .filter(Boolean)
      .join('\n');
    const { data } = await this.ai.json({
      userId: tutorId,
      feature: 'lesson_plan',
      extra: true,
      task: 'lesson_ideas',
      system: IDEAS_SYSTEM,
      prompt,
      schema: IDEAS_JSON_SCHEMA,
      validate: ideasGeneratedSchema,
      images: input.photos,
      effort: 'low',
      hints: { topic: input.topic, avoid: input.avoid },
    });
    return { topic: data.topic, material: input.photos.length ? data.material : '', ideas: data.ideas };
  }

  /**
   * One «ИИ» button in the editor: fills one part of the plan the tutor is writing. Nothing is saved: the editor puts
   * the answer into the form and the tutor saves the plan as usual. Not counted against the daily plan limit.
   */
  async assist(tutorId: string, input: AssistInput): Promise<AssistResult> {
    await this.mustSubscribe(tutorId);
    const part = ASSIST[input.part];
    const { data } = await this.ai.json({
      userId: tutorId,
      feature: 'lesson_plan',
      extra: true,
      task: 'lesson_assist',
      system: ASSIST_SYSTEM,
      prompt: assistPrompt(input),
      schema: part.schema,
      validate: part.validate as typeof ASSIST.goal.validate,
      effort: 'low',
      hints: { part: input.part, title: input.plan.title, stage: input.stage ?? 0 },
    });
    return { part: input.part, ...(data as object) } as AssistResult;
  }

  async generate(tutorId: string, input: GeneratePlanInput): Promise<LessonPlanView> {
    await this.mustSubscribe(tutorId);
    const prompt = [
      `Topic: ${input.topic}`,
      input.teaches ? `What the lesson should teach: ${input.teaches}` : '',
      input.material ? `From the teacher's own material (use it: its words, grammar, texts and exercises):\n${input.material}` : '',
      input.idea
        ? `Present it this way (the teacher chose it): "${input.idea.title}" — ${input.idea.approach}. ${input.idea.summary} Activities: ${input.idea.activities.join('; ')}.${input.idea.words.length ? ` Key words: ${input.idea.words.join(', ')}.` : ''}`
        : '',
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
    return this.plans.create(tutorId, { title: data.title.slice(0, 120), level: input.level, content }, { aiMade: true });
  }
}
