import type { Cefr, L10n } from "../games/types.js";

/**
 * Stories and books for a grammar topic. Vault: 07 Игры и истории/Истории и книги под грамматику.md
 *
 * The student never picks the format: a 5-question questionnaire (how they like to learn, mood, hero,
 * place, length) → pickFormat() chooses one of the 6 formats. The AI writes the story in the JSON below;
 * a second pass checks the grammar, the level and the answers before the student reads it.
 *
 * Text marks inside any English string:  [[had escaped]] = the target grammar (highlighted / «find all»).
 */

export const FORMATS = ["classic", "fairytale", "metaphor", "branching", "messenger", "mystery"] as const;
export type StoryFormat = (typeof FORMATS)[number];

export type StoryBlock =
  /** A paragraph of narration. */
  | { type: "p"; text: string }
  /** A chat message (messenger format; other formats may use it for short dialogues). `me` = right side. */
  | { type: "msg"; from: string; text: string; me?: boolean }
  /** Асель's note in the margin: why this form is used here. Russian + Kazakh. */
  | { type: "note"; text: L10n }
  /**
   * A fork: `prompt` has one ___ gap. Every option continues the story differently; wrong grammar
   * leads to a different (often funny) meaning. The story goes on only after the correct option.
   */
  | { type: "choice"; prompt: string; options: { text: string; correct: boolean; outcome: string; why: L10n }[] };

export type StoryQuestion = { q: string; options: string[]; answer: number; why: L10n };

/** What the next chapter needs to continue the same book. */
export type Passport = { characters: string[]; setting: string; summary: string };

export type Story = {
  format: StoryFormat;
  /** Short English name of the grammar topic, e.g. "Past Perfect". */
  topic: string;
  level: Cefr;
  title: string;
  /** The rule in 1–2 lines, Russian + Kazakh. */
  rule: L10n;
  chapter: number;
  passport: Passport;
  blocks: StoryBlock[];
  /** Words above the level, with translations — tap a word in the text to see them. */
  glossary: { word: string; ru: string; kk: string }[];
  /** 3–5 questions after reading (comprehension + one on the grammar; mystery: «what was the clue?»). */
  questions: StoryQuestion[];
};

/* ───── Questionnaire ───── */

export type Learn = "read" | "explain" | "choose" | "solve";
export type Mood = "real" | "fairy" | "chat" | "mystery" | "scifi";
export type Hero = "me" | "character";
export type Minutes = 1 | 3 | 5;

export type Answers = {
  /** What grammar, in the student's words: «Past Perfect», «если бы», «артикли». */
  topic: string;
  learn: Learn;
  mood: Mood;
  hero: Hero;
  /** City or "any". */
  city: string;
  minutes: Minutes;
  level: Cefr;
};

export type StoryResponse = {
  story: Story;
  source: "ai" | "library" | "sample";
  note?: string;
  contentId?: string;
  /** The book this story is in (lso-api «Мои книги»). */
  book?: { id: string; answers: Answers; chapters: Story[]; updatedAt: string };
  remaining?: { used: number; max: number | null };
};
