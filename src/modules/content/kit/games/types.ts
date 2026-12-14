/**
 * Games from a topic the student doesn't understand («скажи, что непонятно — получи игру»).
 * Vault: 07 Игры и истории/Игры из непонятной темы.md
 *
 * The AI never writes game code. Each of the 14 games is a screen built once; the AI only returns
 * content in the format below, which is checked (validate.ts + a second AI pass) before a student sees it.
 *
 * Every game has 4 short stages, the same as in the lesson plan:
 *   1 — spot the rule, 2 — build it, 3 — trap (typical KZ/RU mistakes), 4 — boss round on a timer.
 * Every round carries a one-line tip in Russian and Kazakh, shown after a mistake.
 */

import type { SceneId } from "./scenes/index.js";

export type L10n = { ru: string; kk: string };

export const CEFR = ["A1", "A2", "B1", "B2"] as const;
export type Cefr = (typeof CEFR)[number];

export const TEMPLATE_IDS = [
  "builder",
  "timeline",
  "detective",
  "pairs",
  "truefalse",
  "sort",
  "spell",
  "machine",
  "headline",
  "domino",
  "where",
  "ruler",
  "ladder",
  "scene",
] as const;
export type TemplateId = (typeof TEMPLATE_IDS)[number];

type Base = { tip: L10n };

/** Sentence builder: tap tiles in order. `tiles` is the correct order; `extra` are wrong tiles (trap stage). */
export type BuilderRound = Base & { prompt?: L10n; tiles: string[]; extra?: string[] };

/** Timeline: put events in the order they happened. `events` is the correct (chronological) order. */
export type TimelineRound = Base & { sentence: string; events: string[] };

/** Error detective: a text where mistakes are marked {wrong|right}. Tap the wrong words. */
export type DetectiveRound = Base & { text: string };

/** Memory pairs: one board of 3–6 pairs (word ↔ meaning, start ↔ end of a phrase). */
export type PairsRound = Base & { pairs: [string, string][] };

/** True or false: is the sentence correct? `fix` is the correct version when it isn't. */
export type TrueFalseRound = Base & { sentence: string; correct: boolean; fix?: string };

/** Word sort: drop every item into one of 2–3 baskets. */
export type SortRound = Base & { buckets: string[]; items: { text: string; bucket: number }[] };

/** Spell it: build the word from letter tiles. `clue` is a translation or a short definition. */
export type SpellRound = Base & { clue: L10n; word: string };

/** Tense machine: rebuild `source` after the change (to passive, to past…). `tiles` = correct order. */
export type MachineRound = Base & { source: string; change: string; tiles: string[]; extra?: string[] };

/** Headline editor: a short headline → pick the right verb form for the full sentence. */
export type HeadlineRound = Base & { headline: string; sentence: string; options: string[]; answer: number };

/** Conditional domino: each link's result becomes the next link's "if". `sentence` has one ___ gap. */
export type DominoRound = Base & { sentence: string; options: string[]; answer: number };

/** Where is it? The object is drawn next to a box; pick the preposition, or place the object yourself. */
export const PLACES = ["in", "on", "under", "next to", "behind", "in front of", "above", "between"] as const;
export type Place = (typeof PLACES)[number];
export const THINGS = ["cat", "ball", "phone", "keys", "apple", "book"] as const;
export type Thing = (typeof THINGS)[number];
export type WhereRound = Base & { thing: Thing; place: Place; mode: "pick" | "place"; options?: Place[] };

/** Time ruler: drop a time phrase on the right zone (at / on / in, since / for, ago…). */
export type RulerRound = Base & { phrase: string; sentence?: string; zones: string[]; answer: number };

/** Verb ladder: give the asked form of an irregular verb. forms = [base, past, past participle]. */
export type LadderRound = Base & { meaning: L10n; forms: [string, string, string]; ask: 1 | 2; options: string[] };

/**
 * Find it in the picture (vocabulary). The picture is drawn by the app (lib/games/scenes.ts); `thing` is a
 * word from that picture. "word" mode: the list shows the word + description; "clue" mode: only the
 * description — the word appears once found.
 */
export type SceneRound = Base & { scene: SceneId; mode: "word" | "clue"; find: { thing: string; clue: string }[] };

export type RoundMap = {
  builder: BuilderRound;
  timeline: TimelineRound;
  detective: DetectiveRound;
  pairs: PairsRound;
  truefalse: TrueFalseRound;
  sort: SortRound;
  spell: SpellRound;
  machine: MachineRound;
  headline: HeadlineRound;
  domino: DominoRound;
  where: WhereRound;
  ruler: RulerRound;
  ladder: LadderRound;
  scene: SceneRound;
};

export type Game<T extends TemplateId = TemplateId> = {
  template: T;
  /** Short English name of the topic, e.g. "Present Perfect: since / for". */
  topic: string;
  level: Cefr;
  /** The rule in 1–2 lines, shown before the game and on the hint button. */
  rule: L10n;
  /** Exactly 4 stages: spot → build → trap → boss. */
  stages: { rounds: RoundMap[T][] }[];
};

export type AnyGame = { [T in TemplateId]: Game<T> }[TemplateId];

/** What the generate route returns. `source`: ai = fresh, cache = generated earlier, sample = built-in demo. */
export type GameResponse = {
  game: AnyGame;
  /** ai = written now; library = saved earlier for the same topic (no AI call); sample = built-in. */
  source: "ai" | "library" | "sample";
  /** Why a sample: demo (local fake AI), consent_required, ai_failed, offline (API unreachable). */
  note?: string;
  /** Saved game id in lso-api (results and reports point to it). */
  contentId?: string;
  remaining?: { used: number; max: number | null };
};

/** Sent to the parent page / native app when a game ends, as in the integration prompt. */
export type GameCompleteMessage = {
  type: "LESSON_GAME_COMPLETE";
  template: TemplateId;
  topic: string;
  level: Cefr;
  score: number;
  maxScore: number;
  correct: number;
  totalQuestions: number;
  mistakes: string[];
};
