import { CEFR, type L10n } from "../games/types.js";
import { FORMATS, type Story, type StoryBlock, type StoryFormat } from "./types.js";

/**
 * Checks a story from the AI. Broken notes, choices and questions are dropped; the story is rejected
 * only if the core is broken (no text, target grammar not marked, too few questions left).
 */

type R = Record<string, unknown>;
const isObj = (v: unknown): v is R => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, max = 1200): v is string => typeof v === "string" && v.trim().length > 0 && v.length <= max;
const l10n = (v: unknown): v is L10n => isObj(v) && str(v.ru, 600) && str(v.kk, 600);
const balanced = (s: string) => (s.match(/\[\[/g) ?? []).length === (s.match(/\]\]/g) ?? []).length;

/** How many times the target grammar is marked with [[…]] in the story text. */
export const countTargets = (blocks: StoryBlock[]) =>
  blocks.reduce((n, b) => {
    const texts = b.type === "p" || b.type === "msg" ? [b.text] : b.type === "choice" ? [b.prompt, ...b.options.map((o) => o.outcome)] : [];
    return n + texts.reduce((m, t) => m + (t.match(/\[\[[^\]]+\]\]/g) ?? []).length, 0);
  }, 0);

function block(b: unknown): StoryBlock | null {
  if (!isObj(b)) return null;
  switch (b.type) {
    case "p":
      return str(b.text) && balanced(b.text as string) ? { type: "p", text: b.text as string } : null;
    case "msg":
      return str(b.from, 40) && str(b.text, 400) && balanced(b.text as string) ? { type: "msg", from: b.from as string, text: b.text as string, me: b.me === true } : null;
    case "note":
      return l10n(b.text) ? { type: "note", text: b.text } : null;
    case "choice": {
      const o = b.options;
      if (!str(b.prompt, 400) || !(b.prompt as string).includes("___") || !Array.isArray(o) || o.length < 2 || o.length > 4) return null;
      const ok = o.every((x) => isObj(x) && str(x.text, 80) && typeof x.correct === "boolean" && str(x.outcome, 500) && l10n(x.why));
      if (!ok || o.filter((x) => (x as R).correct).length !== 1) return null;
      return { type: "choice", prompt: b.prompt as string, options: o as Extract<StoryBlock, { type: "choice" }>["options"] };
    }
    default:
      return null;
  }
}

export type ValidatedStory = { ok: true; story: Story; dropped: string[] } | { ok: false; error: string };

export function validateStory(input: unknown, expect?: StoryFormat): ValidatedStory {
  if (!isObj(input)) return { ok: false, error: "not an object" };
  if (!(FORMATS as readonly unknown[]).includes(input.format)) return { ok: false, error: "unknown format" };
  if (expect && input.format !== expect) return { ok: false, error: `format ${String(input.format)} ≠ ${expect}` };
  if (!str(input.topic, 80) || !str(input.title, 120) || !(CEFR as readonly unknown[]).includes(input.level) || !l10n(input.rule))
    return { ok: false, error: "topic/title/level/rule" };
  const pass = input.passport;
  if (!isObj(pass) || !Array.isArray(pass.characters) || !pass.characters.every((c) => str(c, 80)) || !str(pass.setting, 200) || !str(pass.summary, 800))
    return { ok: false, error: "passport" };
  if (!Array.isArray(input.blocks)) return { ok: false, error: "blocks" };

  const dropped: string[] = [];
  const blocks = input.blocks.slice(0, 60).flatMap((b, i) => {
    const v = block(b);
    if (!v) dropped.push(`block ${i + 1}`);
    return v ? [v] : [];
  });
  if (blocks.filter((b) => b.type === "p" || b.type === "msg").length < 2) return { ok: false, error: "too little text" };
  if (input.format === "branching" && !blocks.some((b) => b.type === "choice")) return { ok: false, error: "branching story without choices" };
  if (countTargets(blocks) < 3) return { ok: false, error: "target grammar marked fewer than 3 times" };

  const glossary = (Array.isArray(input.glossary) ? input.glossary : [])
    .filter((g): g is { word: string; ru: string; kk: string } => isObj(g) && str(g.word, 40) && str(g.ru, 80) && str(g.kk, 80))
    .slice(0, 15);
  const questions = (Array.isArray(input.questions) ? input.questions : []).filter((q, i) => {
    const ok =
      isObj(q) && str(q.q, 300) && Array.isArray(q.options) && q.options.length >= 2 && q.options.length <= 4 && q.options.every((o) => str(o, 200)) &&
      Number.isInteger(q.answer) && (q.answer as number) >= 0 && (q.answer as number) < q.options.length && l10n(q.why);
    if (!ok) dropped.push(`question ${i + 1}`);
    return ok;
  }) as Story["questions"];
  if (questions.length < 2) return { ok: false, error: "fewer than 2 valid questions" };

  return {
    ok: true,
    dropped,
    story: {
      format: input.format as StoryFormat,
      topic: (input.topic as string).trim(),
      level: input.level as Story["level"],
      title: (input.title as string).trim(),
      rule: input.rule,
      chapter: Number.isInteger(input.chapter) && (input.chapter as number) > 0 ? (input.chapter as number) : 1,
      passport: { characters: pass.characters as string[], setting: pass.setting as string, summary: pass.summary as string },
      blocks,
      glossary,
      questions: questions.slice(0, 5),
    },
  };
}
