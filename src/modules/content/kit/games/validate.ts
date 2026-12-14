import { SCENES, SCENE_IDS } from "./scenes/index.js";
import { CEFR, PLACES, TEMPLATE_IDS, THINGS, type AnyGame, type L10n, type TemplateId } from "./types.js";

/**
 * Checks a game that came from the AI. Bad rounds are dropped (with a reason); the game is rejected
 * only if a stage ends up empty or the envelope itself is broken. Pure function — used by the API route
 * and by the built-in samples' self-check.
 */

type R = Record<string, unknown>;
const isObj = (v: unknown): v is R => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, max = 300): v is string => typeof v === "string" && v.trim().length > 0 && v.length <= max;
const strs = (v: unknown, min: number, max: number): v is string[] =>
  Array.isArray(v) && v.length >= min && v.length <= max && v.every((x) => str(x, 120));
const l10n = (v: unknown): v is L10n => isObj(v) && str(v.ru, 400) && str(v.kk, 400);
const idx = (v: unknown, len: number): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) < len;
const unique = (a: string[]) => new Set(a.map((x) => x.trim().toLowerCase())).size === a.length;

/** "I {go|went} to {the |}work" → parts. Shared with the detective screen. */
/** `after` keeps the space that was inside the mark ("{the |}work"), so the text doesn't glue together. */
export type DetPart = { text: string } | { wrong: string; right: string; after: string };
export function parseDetective(text: string): DetPart[] | null {
  const parts: DetPart[] = [];
  const re = /\{([^{}|]*)\|([^{}|]*)\}/g;
  let last = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > last) parts.push({ text: text.slice(last, m.index) });
    if (!m[1]!.trim() || m[1]!.trim() === m[2]!.trim()) return null;
    parts.push({ wrong: m[1]!.trim(), right: m[2]!.trim(), after: /\s$/.test(m[1]!) ? " " : "" });
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  if (/[{}|]/.test(parts.map((p) => ("text" in p ? p.text : "")).join(""))) return null;
  return parts;
}

/** Returns null if the round is fine, otherwise the reason. */
function checkRound(t: TemplateId, r: R): string | null {
  if (!l10n(r.tip)) return "tip ru/kk missing";
  switch (t) {
    case "builder":
      if (!strs(r.tiles, 2, 10)) return "tiles";
      if (r.extra !== undefined && !strs(r.extra, 0, 3)) return "extra";
      if (r.prompt !== undefined && !l10n(r.prompt)) return "prompt";
      return null;
    case "timeline":
      return str(r.sentence) && strs(r.events, 2, 4) && unique(r.events as string[]) ? null : "sentence/events";
    case "detective": {
      if (!str(r.text, 500)) return "text";
      const p = parseDetective(r.text as string);
      return p && p.some((x) => "wrong" in x) ? null : "no {wrong|right} marks";
    }
    case "pairs": {
      const p = r.pairs;
      if (!Array.isArray(p) || p.length < 3 || p.length > 6) return "pairs count";
      if (!p.every((x) => Array.isArray(x) && x.length === 2 && str(x[0], 60) && str(x[1], 60))) return "pair shape";
      return unique((p as string[][]).flat()) ? null : "cards must be unique";
    }
    case "truefalse":
      if (!str(r.sentence) || typeof r.correct !== "boolean") return "sentence/correct";
      return r.correct || str(r.fix) ? null : "fix required when false";
    case "sort": {
      if (!strs(r.buckets, 2, 3)) return "buckets";
      const n = (r.buckets as string[]).length;
      const items = r.items;
      if (!Array.isArray(items) || items.length < 3 || items.length > 8) return "items count";
      return items.every((i) => isObj(i) && str(i.text, 60) && idx(i.bucket, n)) ? null : "item shape";
    }
    case "spell":
      return l10n(r.clue) && typeof r.word === "string" && /^[a-z]{2,12}$/i.test(r.word) ? null : "clue/word";
    case "machine":
      if (!str(r.source) || !str(r.change, 60) || !strs(r.tiles, 2, 10)) return "source/change/tiles";
      return r.extra === undefined || strs(r.extra, 0, 3) ? null : "extra";
    case "headline":
      if (!str(r.headline, 120) || !str(r.sentence) || !(r.sentence as string).includes("___")) return "headline/sentence";
      return strs(r.options, 2, 4) && unique(r.options as string[]) && idx(r.answer, (r.options as string[]).length) ? null : "options/answer";
    case "domino":
      if (!str(r.sentence) || !(r.sentence as string).includes("___")) return "sentence gap";
      return strs(r.options, 2, 4) && unique(r.options as string[]) && idx(r.answer, (r.options as string[]).length) ? null : "options/answer";
    case "where": {
      if (!(THINGS as readonly unknown[]).includes(r.thing) || !(PLACES as readonly unknown[]).includes(r.place)) return "thing/place";
      if (r.mode !== "pick" && r.mode !== "place") return "mode";
      if (r.mode === "place" && (r.place === "in" || r.place === "between")) return "place mode can't use in/between";
      if (r.mode === "pick") {
        const o = r.options;
        if (!Array.isArray(o) || o.length < 2 || o.length > 4 || !o.includes(r.place)) return "options";
        if (!o.every((x) => (PLACES as readonly unknown[]).includes(x)) || new Set(o).size !== o.length) return "options";
      }
      return null;
    }
    case "ruler":
      if (!str(r.phrase, 60) || (r.sentence !== undefined && !str(r.sentence))) return "phrase/sentence";
      return strs(r.zones, 2, 4) && unique(r.zones as string[]) && idx(r.answer, (r.zones as string[]).length) ? null : "zones/answer";
    case "ladder": {
      const f = r.forms;
      if (!l10n(r.meaning) || !Array.isArray(f) || f.length !== 3 || !f.every((x) => str(x, 30))) return "meaning/forms";
      if (r.ask !== 1 && r.ask !== 2) return "ask";
      const o = r.options;
      return strs(o, 2, 4) && unique(o as string[]) && (o as string[]).includes(f[r.ask] as string) ? null : "options";
    }
    case "scene": {
      if (!(SCENE_IDS as readonly unknown[]).includes(r.scene)) return "unknown scene";
      if (r.mode !== "word" && r.mode !== "clue") return "mode";
      const kinds = SCENES[r.scene as keyof typeof SCENES].kinds;
      const f = r.find;
      if (!Array.isArray(f) || f.length < 2 || f.length > 5) return "find count";
      if (!f.every((x) => isObj(x) && typeof x.thing === "string" && x.thing in kinds && str(x.clue, 160))) return "thing not in picture / clue";
      if (!unique(f.map((x) => (x as R).thing as string))) return "same thing twice";
      // In "clue" mode the description must not give the word away.
      if (r.mode === "clue" && f.some((x) => ((x as R).clue as string).toLowerCase().includes(((x as R).thing as string).toLowerCase()))) return "clue contains the word";
      return null;
    }
  }
}

export type Validated = { ok: true; game: AnyGame; dropped: string[] } | { ok: false; error: string };

export function validateGame(input: unknown, expect?: TemplateId): Validated {
  if (!isObj(input)) return { ok: false, error: "not an object" };
  const t = input.template;
  if (!(TEMPLATE_IDS as readonly unknown[]).includes(t)) return { ok: false, error: "unknown template" };
  if (expect && t !== expect) return { ok: false, error: `template ${String(t)} ≠ ${expect}` };
  if (!str(input.topic, 80) || !(CEFR as readonly unknown[]).includes(input.level) || !l10n(input.rule))
    return { ok: false, error: "topic/level/rule" };
  const stages = input.stages;
  if (!Array.isArray(stages) || stages.length !== 4) return { ok: false, error: "need exactly 4 stages" };

  const dropped: string[] = [];
  const clean = stages.map((s, si) => {
    const rounds = isObj(s) && Array.isArray(s.rounds) ? s.rounds : [];
    return {
      rounds: rounds.slice(0, 6).filter((r, ri) => {
        const why = isObj(r) ? checkRound(t as TemplateId, r) : "not an object";
        if (why) dropped.push(`stage ${si + 1} round ${ri + 1}: ${why}`);
        return !why;
      }),
    };
  });
  // «Find it»: the whole game is played on one picture — rounds for another picture are dropped.
  if (t === "scene") {
    const main = (clean.flatMap((s) => s.rounds)[0] as R | undefined)?.scene;
    for (const [si, s] of clean.entries())
      s.rounds = s.rounds.filter((r, ri) => (r as R).scene === main || (dropped.push(`stage ${si + 1} round ${ri + 1}: other picture`), false));
  }
  if (clean.some((s) => s.rounds.length === 0)) return { ok: false, error: `empty stage after checks (${dropped.join("; ")})` };

  return {
    ok: true,
    game: { template: t, topic: (input.topic as string).trim(), level: input.level, rule: input.rule, stages: clean } as AnyGame,
    dropped,
  };
}
