import { CEFR, PLACES, TEMPLATE_IDS, THINGS, type TemplateId } from './kit/games/types.js';
import { SCENE_IDS } from './kit/games/scenes/index.js';
import { FORMATS } from './kit/stories/types.js';

/**
 * JSON Schemas for the AI's structured output. They only fix the shape; lengths, counts and «the answer is really in
 * the options» are checked afterwards by the same validators the site uses (kit/…/validate.ts). The answer is wrapped
 * in `{ off_topic, game | story }` because a schema cannot say «either a game or {"error":"off_topic"}» at the root.
 */

const str = { type: 'string' } as const;
const int = { type: 'integer' } as const;
const bool = { type: 'boolean' } as const;
const arr = (items: unknown) => ({ type: 'array', items });
const oneOf = (values: readonly (string | number)[]) => ({ type: typeof values[0] === 'number' ? 'integer' : 'string', enum: [...values] });
/** All keys required except `optional`. */
const obj = (properties: Record<string, unknown>, optional: string[] = []) => ({
  type: 'object',
  additionalProperties: false,
  required: Object.keys(properties).filter((k) => !optional.includes(k)),
  properties,
});
const l10n = obj({ ru: str, kk: str });

const ROUND: Record<TemplateId, Record<string, unknown>> = {
  builder: obj({ tip: l10n, prompt: l10n, tiles: arr(str), extra: arr(str) }, ['prompt', 'extra']),
  timeline: obj({ tip: l10n, sentence: str, events: arr(str) }),
  detective: obj({ tip: l10n, text: str }),
  pairs: obj({ tip: l10n, pairs: arr(arr(str)) }),
  truefalse: obj({ tip: l10n, sentence: str, correct: bool, fix: str }, ['fix']),
  sort: obj({ tip: l10n, buckets: arr(str), items: arr(obj({ text: str, bucket: int })) }),
  spell: obj({ tip: l10n, clue: l10n, word: str }),
  machine: obj({ tip: l10n, source: str, change: str, tiles: arr(str), extra: arr(str) }, ['extra']),
  headline: obj({ tip: l10n, headline: str, sentence: str, options: arr(str), answer: int }),
  domino: obj({ tip: l10n, sentence: str, options: arr(str), answer: int }),
  where: obj({ tip: l10n, thing: oneOf(THINGS), place: oneOf(PLACES), mode: oneOf(['pick', 'place']), options: arr(oneOf(PLACES)) }, ['options']),
  ruler: obj({ tip: l10n, phrase: str, sentence: str, zones: arr(str), answer: int }, ['sentence']),
  ladder: obj({ tip: l10n, meaning: l10n, forms: arr(str), ask: oneOf([1, 2]), options: arr(str) }),
  scene: obj({ tip: l10n, scene: oneOf(SCENE_IDS), mode: oneOf(['word', 'clue']), find: arr(obj({ thing: str, clue: str })) }),
};

const gameOf = (t: TemplateId) =>
  obj({ template: { type: 'string', const: t }, topic: str, level: oneOf(CEFR), rule: l10n, stages: arr(obj({ rounds: arr(ROUND[t]) })) });

/** One template when the student chose it; all 14 when the AI picks. */
export function gameAnswerSchema(template: TemplateId | null) {
  const games = (template ? [template] : [...TEMPLATE_IDS]).map(gameOf);
  return obj({ off_topic: bool, game: { anyOf: [...games, { type: 'null' }] } });
}

export const GAME_CHECK_SCHEMA = obj({ bad: arr(obj({ stage: int, round: int, reason: str })) });

const block = {
  anyOf: [
    obj({ type: { type: 'string', const: 'p' }, text: str }),
    obj({ type: { type: 'string', const: 'msg' }, from: str, text: str, me: bool }, ['me']),
    obj({ type: { type: 'string', const: 'note' }, text: l10n }),
    obj({ type: { type: 'string', const: 'choice' }, prompt: str, options: arr(obj({ text: str, correct: bool, outcome: str, why: l10n })) }),
  ],
};

const story = obj({
  format: oneOf(FORMATS),
  topic: str,
  level: oneOf(CEFR),
  title: str,
  rule: l10n,
  chapter: int,
  passport: obj({ characters: arr(str), setting: str, summary: str }),
  blocks: arr(block),
  glossary: arr(obj({ word: str, ru: str, kk: str })),
  questions: arr(obj({ q: str, options: arr(str), answer: int, why: l10n })),
});

export const STORY_ANSWER_SCHEMA = obj({ off_topic: bool, story: { anyOf: [story, { type: 'null' }] } });

export const STORY_CHECK_SCHEMA = obj({
  text_fixes: arr(obj({ block: int, wrong: str, right: str })),
  bad_questions: arr(int),
  bad_blocks: arr(int),
});
