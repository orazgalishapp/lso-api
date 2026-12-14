import type { L10n } from "../games/types.js";
import { FORMATS, type Answers, type Learn, type Minutes, type Mood, type StoryFormat } from "./types.js";

export type FormatInfo = {
  id: StoryFormat;
  name: L10n & { en: string };
  /** Shown after the questionnaire: «Мы выбрали … потому что …». */
  because: L10n;
  /** How to write this format — goes into the AI prompt. */
  spec: string;
};

export const FORMAT_INFO: Record<StoryFormat, FormatInfo> = {
  classic: {
    id: "classic",
    name: { en: "Story with the grammar", ru: "История с грамматикой", kk: "Грамматикасы бар әңгіме" },
    because: { ru: "вы хотите просто почитать интересную историю — тема будет встречаться в ней много раз", kk: "сіз жай ғана қызық әңгіме оқығыңыз келеді — тақырып онда көп рет кездеседі" },
    spec: "A normal, engaging story in the chosen genre. The target grammar appears naturally 6–10 times. Add 2–3 notes from the teacher right after the first uses of the grammar.",
  },
  fairytale: {
    id: "fairytale",
    name: { en: "Grammar fairy tale", ru: "Сказка о грамматике", kk: "Грамматика туралы ертегі" },
    because: { ru: "вы хотите, чтобы история объяснила правило — здесь сами слова становятся героями", kk: "әңгіме ережені түсіндіргенін қалайсыз — мұнда сөздердің өздері кейіпкер болады" },
    spec: 'A fairy tale where grammar words or forms are the characters (e.g. "a little word called Had", "three sisters A, An and The", "King Will and Prince Would"). Their adventure and personality show HOW the rule works and WHY. Start with "Once upon a time". The rule must become obvious from the plot; still use the target grammar 6–10 times in normal sentences, marked.',
  },
  metaphor: {
    id: "metaphor",
    name: { en: "The plot is the rule", ru: "Сюжет — это правило", kk: "Сюжет — бұл ереже" },
    because: { ru: "вам интересно понять правило — сюжет работает как метафора: машина времени, мечта, расследование", kk: "ережені түсіну сізге қызық — сюжет метафора сияқты: уақыт машинасы, арман, тергеу" },
    spec: "The plot itself is a metaphor for the rule: e.g. third conditional = a time machine that shows how the past could have been different; second conditional = a dreamer imagining an unreal present; Past Perfect = going back to what happened before; future forms = a fortune-teller. The meaning of the rule must be felt through the events. Use the target grammar 6–10 times, marked.",
  },
  branching: {
    id: "branching",
    name: { en: "Grammar changes the plot", ru: "Грамматика меняет сюжет", kk: "Грамматика сюжетті өзгертеді" },
    because: { ru: "вы любите выбирать сами — от вашего выбора формы будет зависеть, что случится дальше", kk: "сіз өзіңіз таңдағанды ұнатасыз — форманы таңдауыңызға қарай әрі қарай не болатыны өзгереді" },
    spec: 'An interactive story with 3–4 "choice" blocks. At each fork the reader completes a sentence with one of 3 forms. The correct form continues the story; each wrong form gives a short "outcome" (1–2 sentences, English) that shows what that wrong grammar would actually MEAN — often funny or confusing — and "why" explains it in Russian and Kazakh. Exactly one correct option per choice. Narration paragraphs go between the choices.',
  },
  messenger: {
    id: "messenger",
    name: { en: "Messenger story", ru: "История в переписке", kk: "Хат алмасудағы әңгіме" },
    because: { ru: "вам ближе короткие живые сообщения — история идёт как переписка в мессенджере", kk: "сізге қысқа, жанды хабарламалар жақын — әңгіме мессенджердегі хат алмасу сияқты өтеді" },
    spec: 'The story is a chat between 2–3 characters, told with "msg" blocks (short, natural, everyday messages; one character has "me": true). At most 1–2 short "p" blocks for scene-setting. The target grammar appears 6–10 times in the messages. 2–3 teacher notes between messages.',
  },
  mystery: {
    id: "mystery",
    name: { en: "Grammar mystery", ru: "Грамматическая загадка", kk: "Грамматикалық жұмбақ" },
    because: { ru: "вы любите загадки — детектив раскроет дело благодаря одной грамматической детали, а вы попробуете найти её первым", kk: "сіз жұмбақты ұнатасыз — детектив істі бір грамматикалық деталь арқылы ашады, ал сіз оны бірінші табуға тырысасыз" },
    spec: 'A short detective mystery where the case is solved thanks to a grammar detail (e.g. "I was sleeping when it happened" vs "I slept", "had left" vs "left", "has lived" vs "lived"). Give the reader the clue in the text but explain it only at the very end. The LAST question must be "What was the grammar clue?" with the explanation in "why". Use the target grammar 6–10 times, marked.',
  },
};

/* ───── Questionnaire options (labels for the screen) ───── */

export const LEARN_OPTIONS: { id: Learn; label: L10n; hint: L10n }[] = [
  { id: "read", label: { ru: "Просто почитать интересную историю", kk: "Жай ғана қызық әңгіме оқу" }, hint: { ru: "Правило увижу в живых примерах", kk: "Ережені жанды мысалдардан көремін" } },
  { id: "explain", label: { ru: "Чтобы история объяснила правило", kk: "Әңгіме ережені түсіндірсін" }, hint: { ru: "Понять, почему так говорят", kk: "Неге солай айтылатынын түсіну" } },
  { id: "choose", label: { ru: "Самому выбирать, что будет дальше", kk: "Әрі қарай не болатынын өзім таңдау" }, hint: { ru: "Мой выбор формы меняет сюжет", kk: "Форманы таңдауым сюжетті өзгертеді" } },
  { id: "solve", label: { ru: "Разгадать загадку", kk: "Жұмбақты шешу" }, hint: { ru: "Найти подсказку раньше детектива", kk: "Кеңесті детективтен бұрын табу" } },
];

export const MOOD_OPTIONS: { id: Mood; label: L10n; emoji: string }[] = [
  { id: "real", label: { ru: "Реальная жизнь: работа, семья, город", kk: "Шынайы өмір: жұмыс, отбасы, қала" }, emoji: "🏙️" },
  { id: "fairy", label: { ru: "Сказка и волшебство", kk: "Ертегі мен сиқыр" }, emoji: "🪄" },
  { id: "chat", label: { ru: "Коротко, как переписка", kk: "Қысқа, хат алмасу сияқты" }, emoji: "💬" },
  { id: "mystery", label: { ru: "Детектив и тайна", kk: "Детектив және құпия" }, emoji: "🔍" },
  { id: "scifi", label: { ru: "Фантастика и будущее", kk: "Фантастика және болашақ" }, emoji: "🚀" },
];

export const CITY_OPTIONS = ["Almaty", "Astana", "Shymkent", "Turkistan", "London", "New York", "any"] as const;

export const MINUTE_OPTIONS: Minutes[] = [1, 3, 5];
/** Rough reading speed for adult learners: words per minute of story. */
export const WORDS_PER_MINUTE = 110;

/* ───── Picking the format ───── */

type Weights = Partial<Record<StoryFormat, number>>;

/** How they like to learn — the strongest signal. */
const BY_LEARN: Record<Learn, Weights> = {
  read: { classic: 3, messenger: 1 },
  explain: { fairytale: 3, metaphor: 3 },
  choose: { branching: 4 },
  solve: { mystery: 4, branching: 1 },
};

const BY_MOOD: Record<Mood, Weights> = {
  real: { classic: 2, branching: 1, messenger: 1 },
  fairy: { fairytale: 3, metaphor: 1 },
  chat: { messenger: 4 },
  mystery: { mystery: 3, classic: 1 },
  scifi: { metaphor: 3, branching: 1 },
};

/** Short reads suit chats; long reads suit tales and mysteries. */
const BY_MINUTES: Record<Minutes, Weights> = { 1: { messenger: 1 }, 3: {}, 5: { mystery: 1, fairytale: 1 } };

/** Some topics fit some formats better (matched on the student's own words). */
const BY_TOPIC: [RegExp, Weights][] = [
  [/conditional|\bif\b|would|если бы|егер|шарт|wish/, { metaphor: 2, branching: 1 }],
  [/past perfect|past continuous|прошедш|өткен|\bhad\b|was \w+ing/, { mystery: 1 }],
  [/continuous|going to|plans?|план|future|будущ|болашақ|\bwill\b/, { messenger: 1 }],
  [/article|артикл|preposition|предлог|септеулік/, { fairytale: 2 }],
  [/present perfect|\bvs\b|или|difference|разниц|айырма/, { branching: 1 }],
];

/**
 * Scores every format from the answers and the topic; the highest wins.
 * Ties go to the earlier format in FORMATS order (classic first — the safest).
 */
export function pickFormat(a: Answers): StoryFormat {
  const score: Record<StoryFormat, number> = { classic: 0, fairytale: 0, metaphor: 0, branching: 0, messenger: 0, mystery: 0 };
  const add = (w: Weights) => {
    for (const [f, n] of Object.entries(w) as [StoryFormat, number][]) score[f] += n;
  };
  add(BY_LEARN[a.learn]);
  add(BY_MOOD[a.mood]);
  add(BY_MINUTES[a.minutes]);
  const topic = a.topic.toLowerCase();
  for (const [re, w] of BY_TOPIC) if (re.test(topic)) add(w);
  return FORMATS.reduce((best, f) => (score[f] > score[best] ? f : best), FORMATS[0]);
}
