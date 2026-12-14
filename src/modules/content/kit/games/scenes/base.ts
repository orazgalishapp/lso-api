import type { L10n } from "../types.js";

export const SCENE_IDS = ["street", "kitchen", "office", "airport"] as const;
export type SceneId = (typeof SCENE_IDS)[number];

/** A kind of thing in the picture: the English word the student learns, its translations, its base size. */
/** `also`: other kinds that also answer this word (a pigeon is a bird too). `facts` go to the AI prompt. */
export type SceneKind = { word: string; ru: string; kk: string; size: [number, number]; facts: string; also?: string[] };

/** One drawn object. `at` = top-left corner in picture units; `s` = scale of the base size. */
export type SceneObject = { kind: string; at: [number, number]; s?: number };

export type Scene = {
  id: SceneId;
  name: L10n & { en: string };
  /** Free-text match for the topic: «слова на кухне», «airport vocabulary». */
  keys: RegExp;
  /** Picture size in units (the SVG viewBox). */
  w: number;
  h: number;
  kinds: Record<string, SceneKind>;
  /** Drawing order: later objects are on top and get the tap first. */
  objects: SceneObject[];
};

export const k = (word: string, ru: string, kk: string, size: [number, number], facts: string, also?: string[]): SceneKind => ({ word, ru, kk, size, facts, also });

export const kindsOf = (list: SceneKind[]) => Object.fromEntries(list.map((x) => [x.word, x]));
