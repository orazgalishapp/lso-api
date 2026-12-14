import { AIRPORT } from "./airport.js";
import type { Scene, SceneId, SceneObject } from "./base.js";
import { KITCHEN } from "./kitchen.js";
import { OFFICE } from "./office.js";
import { STREET } from "./street.js";

/**
 * Pictures for «Найди на картинке» (find-it vocabulary game).
 *
 * The pictures are drawn in code (components/games/scenes/*), so the app knows exactly where every
 * object is: a tap is checked against the object's box, never guessed. The AI only chooses which words
 * to ask for and writes the descriptions; it gets the word list and `facts`.
 * A new picture = a data file here + a drawing file there. An illustrator's PNG can later be plugged in
 * the same way: background image + the same list of boxes.
 */

export * from "./base.js";

export const SCENES: Record<SceneId, Scene> = { street: STREET, kitchen: KITCHEN, office: OFFICE, airport: AIRPORT };

/** Which picture fits the student's words («слова на кухне» → kitchen), or null. */
export const matchScene = (text: string): SceneId | null => (Object.values(SCENES).find((s) => s.keys.test(text))?.id ?? null);

/** Does a tap on an object of kind `tapped` answer «find `thing`»? (A pigeon is also a bird.) */
export const answers = (scene: Scene, thing: string, tapped: string) => tapped === thing || (scene.kinds[thing]?.also ?? []).includes(tapped);

/** Box of an object in picture units: [x, y, w, h]. */
export function objectBox(scene: Scene, o: SceneObject): [number, number, number, number] {
  const [w, h] = scene.kinds[o.kind]!.size;
  const s = o.s ?? 1;
  return [o.at[0], o.at[1], w * s, h * s];
}

/** For the AI prompt: every word of every picture, with what it looks like and where it is. */
export const sceneWordList = () =>
  Object.values(SCENES)
    .map((s) => `Picture "${s.id}" (${s.name.en}): ` + Object.values(s.kinds).map((x) => `"${x.word}" — ${x.facts}`).join("; "))
    .join("\n");
