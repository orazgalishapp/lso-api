import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AiGatewayService } from '../ai/ai-gateway.service.js';
import { FORMAT_INFO, WORDS_PER_MINUTE } from './kit/stories/formats.js';
import { STORY_SAMPLES } from './kit/stories/samples.js';
import type { Answers, Story, StoryBlock, StoryFormat } from './kit/stories/types.js';
import { validateStory } from './kit/stories/validate.js';
import { STORY_ANSWER_SCHEMA, STORY_CHECK_SCHEMA } from './schemas.js';

/**
 * Two AI calls per story, both through the AI gateway:
 *   1. write — the story in the chosen format, as JSON;
 *   2. check — a second pass lists grammar mistakes in the text, wrong answers and bad forks;
 *      text mistakes are corrected, bad questions/forks/notes are dropped.
 * Sent to the model: the grammar topic in the student's words, level, genre, city, length.
 * «I am the hero» is written in the second person ("you") — the student's name is never sent.
 * Prompts are the ones the site used with Gemini (lso-web src/lib/stories/ai.ts); only the answer wrapper is new.
 */

const WRITER = `You are an award-winning writer of graded readers for adult learners of English, working for UiLearn, an English school for adults in Kazakhstan whose native languages are Kazakh and Russian. You write short, genuinely engaging stories that teach ONE grammar topic. You return JSON only.

Rules:
- Use vocabulary and sentence length that fit the CEFR level exactly. A1–A2: short sentences, the most common 1500 words. B1: up to ~3000 words. Never go above the level except words you put in "glossary".
- The target grammar appears 6–10 times, always correct and natural. Mark EVERY use with double brackets, only the grammar words: "the thief [[had]] already [[escaped]]", "I[['m meeting]] her". Do not mark anything else.
- "note" blocks are short teacher comments in Russian ("ru") and Kazakh ("kk"), 1–2 sentences, placed right after a use of the grammar: they say WHY this form is used here. English examples stay in English.
- "glossary": 3–8 words or short phrases from the text that may be new at this level, with Russian and Kazakh translations. Each must appear in the text exactly as written.
- "questions": 3–5 multiple-choice questions in simple English: comprehension + at least one about the grammar. "why" explains the answer in Russian and Kazakh.
- "rule": the rule in 1–2 short lines in Russian and Kazakh.
- "passport": characters, setting and a 2–3 sentence summary of what happened — used to write the next chapter.
- Kazakhstan-friendly: Almaty, Astana, Shymkent, tenge, Kazakh names (Aidos, Dana, Aliya, Nurlan, Saule, Timur) unless the student chose another place. Adult topics: work, family, city, travel, friendship, love — always respectful and safe.
- If the topic is not about English (or is offensive), answer {"off_topic": true, "story": null}.

Block types: {"type":"p","text"} narration · {"type":"msg","from","text","me"?:true} chat message · {"type":"note","text":{"ru","kk"}} teacher note · {"type":"choice","prompt": one sentence with ___ ,"options":[{"text","correct":boolean,"outcome","why":{"ru","kk"}}]} — only in the branching format.

Output: ONE JSON object {"off_topic": false, "story": <story>}, where <story> is: {"format","topic" (short English name of the grammar),"level","title","rule","chapter","passport":{"characters":[],"setting","summary"},"blocks":[],"glossary":[],"questions":[]}`;

const CHECKER = `You are a strict senior English editor checking a graded reader for adult learners before publication. Check:
1. Every English sentence is correct standard English (blocks are numbered from 0).
2. Every [[marked]] form really is the target grammar and is used correctly.
3. Every question's "answer" index points to the only correct option.
4. In "choice" blocks exactly the option with "correct": true is right, and each outcome matches what that grammar means.
5. Russian/Kazakh notes are true.
Return JSON only: {"text_fixes":[{"block":<index>,"wrong":"<exact substring>","right":"<replacement>"}],"bad_questions":[<question index from 0>],"bad_blocks":[<index of a wrong note or choice block>]} — empty lists if all is correct.`;

const MOOD_TEXT: Record<Answers['mood'], string> = {
  real: 'realistic everyday life: work, family, the city',
  fairy: 'a fairy tale with magic',
  chat: 'light and modern, short lines',
  mystery: 'a detective mystery',
  scifi: 'science fiction / the future',
};

function writerPrompt(a: Answers, format: StoryFormat, prev?: Story) {
  const words = Math.round(a.minutes * WORDS_PER_MINUTE * (a.level === 'A1' ? 0.7 : 1));
  const sample = STORY_SAMPLES[format];
  const example = { ...sample, blocks: sample.blocks.slice(0, 4), questions: sample.questions.slice(0, 1) };
  return [
    `Grammar topic (in the student's words, may be Russian/Kazakh/English): """${a.topic.slice(0, 200)}"""`,
    `Level: ${a.level}. Length: about ${words} words of story text.`,
    `Format "${format}" — ${FORMAT_INFO[format].name.en}: ${FORMAT_INFO[format].spec}`,
    `Mood / genre: ${MOOD_TEXT[a.mood]}. Place: ${a.city === 'any' ? 'your choice' : a.city}.`,
    a.hero === 'me'
      ? `The READER is the main hero: write in the second person ("You open the door…"). Do not give the hero a name or a gender.`
      : `Invent the main hero.`,
    prev
      ? `This is CHAPTER ${prev.chapter + 1} of an existing book "${prev.title}". Keep the same characters and world and continue the plot. Passport of the book so far: ${JSON.stringify(prev.passport)}. Update the passport summary to include this chapter. Set "chapter": ${prev.chapter + 1}.`
      : `This is chapter 1 of a new book.`,
    `Example of the JSON shape (shortened; do NOT copy its topic or plot):\n${JSON.stringify(example)}`,
  ].join('\n\n');
}

type Verdict = { text_fixes?: { block?: number; wrong?: string; right?: string }[]; bad_questions?: number[]; bad_blocks?: number[] };

function applyVerdict(story: Story, v: Verdict): { story: Story; changes: string[] } {
  const s = structuredClone(story);
  const changes: string[] = [];
  for (const f of v.text_fixes ?? []) {
    const b = s.blocks[f.block ?? -1];
    if (!b || !f.wrong || f.right === undefined) continue;
    if ((b.type === 'p' || b.type === 'msg') && b.text.includes(f.wrong)) {
      b.text = b.text.replace(f.wrong, f.right);
      changes.push(`fixed block ${f.block}: ${f.wrong} → ${f.right}`);
    } else if (b.type === 'choice' && b.prompt.includes(f.wrong)) {
      b.prompt = b.prompt.replace(f.wrong, f.right);
      changes.push(`fixed choice ${f.block}`);
    }
  }
  const badBlocks = new Set((v.bad_blocks ?? []).filter((i) => s.blocks[i]?.type === 'note' || s.blocks[i]?.type === 'choice'));
  s.blocks = s.blocks.filter((_, i) => !badBlocks.has(i)) as StoryBlock[];
  const badQ = new Set(v.bad_questions ?? []);
  s.questions = s.questions.filter((_, i) => !badQ.has(i));
  if (badBlocks.size) changes.push(`dropped blocks ${[...badBlocks].join(',')}`);
  if (badQ.size) changes.push(`dropped questions ${[...badQ].join(',')}`);
  return { story: s, changes };
}

const anyJson = z.unknown();

export class StoryError extends Error {}

@Injectable()
export class StoryWriterService {
  constructor(@Inject(AiGatewayService) private readonly ai: AiGatewayService) {}

  async write(userId: string, a: Answers, format: StoryFormat, prev?: Story): Promise<{ story: Story; changes: string[] }> {
    let last = '';
    for (let attempt = 0; attempt < 2; attempt++) {
      const { data } = await this.ai.json({
        userId,
        feature: 'story',
        extra: attempt > 0,
        system: WRITER,
        prompt: writerPrompt(a, format, prev),
        schema: STORY_ANSWER_SCHEMA,
        validate: anyJson,
        hints: { answers: a, format, chapter: (prev?.chapter ?? 0) + 1 },
      });
      const raw = (data && typeof data === 'object' ? data : {}) as { off_topic?: unknown; story?: unknown };
      if (raw.off_topic === true) throw new StoryError('off_topic');
      const v = validateStory(raw.story, format);
      if (!v.ok) {
        last = v.error;
        continue;
      }
      const { data: verdict } = await this.ai.json({
        userId,
        feature: 'story',
        extra: true,
        system: CHECKER,
        prompt: JSON.stringify(v.story),
        schema: STORY_CHECK_SCHEMA,
        validate: anyJson,
        hints: { check: true },
      });
      const { story, changes } = applyVerdict(v.story, verdict && typeof verdict === 'object' ? (verdict as Verdict) : {});
      // Re-validate after the fixes: a story that lost its core (questions, forks) is written again.
      const again = validateStory(story, format);
      if (again.ok) return { story: again.story, changes: [...v.dropped, ...changes] };
      last = `after check: ${again.error}`;
    }
    throw new StoryError(last || 'invalid story');
  }
}
