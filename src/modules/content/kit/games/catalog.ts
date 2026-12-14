import { sceneWordList } from "./scenes/index.js";
import type { L10n, TemplateId } from "./types.js";

export type TemplateInfo = {
  id: TemplateId;
  kind: "grammar" | "vocab" | "both";
  name: L10n & { en: string };
  /** One line: how to play. */
  how: L10n;
  /** Topics the game suits (shown on the card and given to the AI when it picks a game). */
  fits: string;
  /** Exact round format for the AI prompt. */
  spec: string;
};

export const TEMPLATES: TemplateInfo[] = [
  {
    id: "builder",
    kind: "grammar",
    name: { en: "Sentence builder", ru: "Собери предложение", kk: "Сөйлем құра" },
    how: { ru: "Нажимайте на слова по порядку и соберите предложение.", kk: "Сөздерді ретімен басып, сөйлем құраңыз." },
    fits: "word order, questions, negatives, passive, reported speech, adverbs of frequency",
    spec: `{"prompt"?: {"ru","kk"} translation of the target sentence, "tiles": string[] — the correct sentence split into 3–9 tiles IN CORRECT ORDER (the app shuffles), "extra"?: string[] — 1–2 wrong tiles (typical learner mistakes), only in stages 3–4}`,
  },
  {
    id: "timeline",
    kind: "grammar",
    name: { en: "Timeline", ru: "Лента времени", kk: "Уақыт таспасы" },
    how: { ru: "Прочитайте предложение и расставьте события в том порядке, как они случились.", kk: "Сөйлемді оқып, оқиғаларды болған ретімен қойыңыз." },
    fits: "Past Perfect, Past Simple vs Past Continuous, Present Perfect, before/after/when, future in the past",
    spec: `{"sentence": string, "events": string[] — 2–4 short events IN THE ORDER THEY HAPPENED (the app shuffles)}`,
  },
  {
    id: "detective",
    kind: "grammar",
    name: { en: "Error detective", ru: "Детектив ошибок", kk: "Қате іздеуші" },
    how: { ru: "В тексте спрятаны ошибки. Найдите и нажмите каждую.", kk: "Мәтінде қателер жасырылған. Әрқайсысын тауып, басыңыз." },
    fits: "typical Kazakh/Russian speaker mistakes, articles, tenses, am/is/are, 3rd person -s, prepositions",
    spec: `{"text": string — 1–3 sentences; mark EVERY mistake as {wrong|right}, e.g. "Yesterday I {go|went} to work." Use {wrong|} to mark an extra word that must be deleted. 1–2 mistakes in stages 1–2, 2–4 in stages 3–4}`,
  },
  {
    id: "pairs",
    kind: "vocab",
    name: { en: "Memory pairs", ru: "Пары", kk: "Жұптар" },
    how: { ru: "Открывайте карточки и находите пары.", kk: "Карталарды ашып, жұптарын табыңыз." },
    fits: "phrasal verbs, new words, idioms, collocations, verb ↔ meaning, start ↔ end of a phrase",
    spec: `{"pairs": [string, string][] — 3 pairs in stage 1, 4 in stage 2, 5 in stages 3–4; left = English, right = Russian meaning OR the matching English half. Every card text must be unique}`,
  },
  {
    id: "truefalse",
    kind: "both",
    name: { en: "True or false sprint", ru: "Правда или ошибка", kk: "Дұрыс па, қате ме" },
    how: { ru: "Правильно ли предложение? Отвечайте быстро — в конце таймер.", kk: "Сөйлем дұрыс па? Тез жауап беріңіз — соңында таймер бар." },
    fits: "quick review of any topic, typical mistakes, lesson warm-up",
    spec: `{"sentence": string, "correct": boolean, "fix"?: string — the corrected sentence, required when correct is false}. About half the rounds must be false`,
  },
  {
    id: "sort",
    kind: "both",
    name: { en: "Word sort", ru: "Разложи по корзинам", kk: "Себетке сала" },
    how: { ru: "Нажмите на слово, затем на нужную корзину.", kk: "Сөзді, сосын керек себетті басыңыз." },
    fits: "make/do, countable/uncountable, -ed/-ing adjectives, a/an, say/tell, regular/irregular verbs, word families",
    spec: `{"buckets": string[] — 2–3 short labels, "items": {"text": string, "bucket": number (index in buckets)}[] — 4–8 items}`,
  },
  {
    id: "spell",
    kind: "vocab",
    name: { en: "Spell it", ru: "Напиши слово", kk: "Сөзді жаз" },
    how: { ru: "Соберите английское слово из букв по подсказке.", kk: "Кеңес бойынша ағылшын сөзін әріптерден құраңыз." },
    fits: "spelling, new words of the lesson, confusing pairs (quite/quiet, then/than), irregular plurals",
    spec: `{"clue": {"ru","kk"} — translation or short definition, "word": string — ONE English word, letters a–z only, 3–12 letters}`,
  },
  {
    id: "machine",
    kind: "grammar",
    name: { en: "Tense machine", ru: "Машина времён", kk: "Шақ машинасы" },
    how: { ru: "Машина меняет предложение — соберите новую версию из слов.", kk: "Машина сөйлемді өзгертеді — жаңа нұсқасын сөздерден құраңыз." },
    fits: "active ↔ passive, changing tense, reported speech, statement → question, positive → negative",
    spec: `{"source": string — the original sentence, "change": string — short English label like "active → passive" or "Present Simple → Past Simple", "tiles": string[] — the CHANGED sentence in 3–9 tiles IN CORRECT ORDER, "extra"?: string[] — 1–2 wrong tiles, stages 3–4 only}`,
  },
  {
    id: "headline",
    kind: "grammar",
    name: { en: "Headline editor", ru: "Редактор новостей", kk: "Жаңалық редакторы" },
    how: { ru: "Превратите короткий заголовок в полное предложение в пассиве.", kk: "Қысқа тақырыпты пассивтегі толық сөйлемге айналдырыңыз." },
    fits: "passive voice in all tenses, by + agent, news vocabulary",
    spec: `{"headline": string — a short newspaper headline in CAPITALS, "sentence": string — the full sentence with ONE ___ gap for the verb, "options": string[] — 3–4 verb forms, "answer": number — index of the correct option}`,
  },
  {
    id: "domino",
    kind: "grammar",
    name: { en: "Conditional domino", ru: "Домино условий", kk: "Шарт доминосы" },
    how: { ru: "Каждый результат становится новым «если». Выберите форму глагола и продолжите цепочку.", kk: "Әр нәтиже жаңа «егер» болады. Етістік формасын таңдап, тізбекті жалғастырыңыз." },
    fits: "zero, first, second, third and mixed conditionals, wish, unless, in case",
    spec: `{"sentence": string — one conditional with ONE ___ gap, "options": string[] — 3–4 forms, "answer": number}. Inside a stage the rounds form ONE chain: the result of each sentence becomes the if-clause of the next one`,
  },
  {
    id: "where",
    kind: "grammar",
    name: { en: "Where is it?", ru: "Где это?", kk: "Бұл қайда?" },
    how: { ru: "Посмотрите на картинку и выберите предлог — или поставьте предмет сами.", kk: "Суретке қарап, септеулікті таңдаңыз — немесе затты өзіңіз қойыңыз." },
    fits: "prepositions of place: in, on, under, next to, behind, in front of, above, between",
    spec: `{"thing": one of "cat","ball","phone","keys","apple","book", "place": one of "in","on","under","next to","behind","in front of","above","between", "mode": "pick" (student sees the picture and picks the preposition; use in stages 1–2 and 4) or "place" (student reads the sentence and picks the matching picture out of four; stage 3; NOT with "in" or "between"), "options"?: 3–4 places for "pick" mode, must include "place"}. The picture shows a table ("in" → a box, "between" → two boxes)`,
  },
  {
    id: "ruler",
    kind: "grammar",
    name: { en: "Time ruler", ru: "Линейка времени", kk: "Уақыт сызғышы" },
    how: { ru: "Поставьте выражение времени в нужную зону.", kk: "Уақыт тіркесін керек аймаққа қойыңыз." },
    fits: "at/on/in for time, since/for, ago, signal words of tenses (already, yet, now, every day, tomorrow)",
    spec: `{"phrase": string — the time expression, "sentence"?: string — an example with ___ where the answer goes, "zones": string[] — 2–4 zones ordered from short to long time (e.g. ["at","on","in"]) or tense names, "answer": number}`,
  },
  {
    id: "ladder",
    kind: "vocab",
    name: { en: "Verb ladder", ru: "Лестница глаголов", kk: "Етістік баспалдағы" },
    how: { ru: "Поднимайтесь по лестнице: называйте формы неправильных глаголов. Ошибка — шаг вниз.", kk: "Баспалдақпен көтеріліңіз: бұрыс етістіктердің формасын атаңыз. Қате — бір саты төмен." },
    fits: "irregular verbs for Past Simple, Present Perfect and passive",
    spec: `{"meaning": {"ru","kk"}, "forms": [base, past simple, past participle], "ask": 1 (past simple) or 2 (past participle), "options": string[] — 3–4 choices incl. the right one and typical wrong forms like "writed"}`,
  },
  {
    id: "scene",
    kind: "vocab",
    name: { en: "Find it in the picture", ru: "Найди на картинке", kk: "Суреттен тап" },
    how: { ru: "Внизу — слова и их описания. Найдите каждый предмет на большой картинке и нажмите на него.", kk: "Төменде — сөздер мен сипаттамалары. Әр затты үлкен суреттен тауып, басыңыз." },
    fits: "everyday vocabulary with a picture: city street, kitchen, office, airport; describing things (colour, size, place, what it is for)",
    spec: `{"scene": one of "street", "kitchen", "office", "airport" — the picture that fits the topic best; ALL rounds of the game use the SAME picture, "mode": "word" (list shows the word and the description; stages 1–2) or "clue" (only the description, the word is hidden; stages 3–4), "find": 3–4 items (stage 4: 4–5) of {"thing": EXACTLY one word from that picture's list below, "clue": a short English description at the student's level — what it is or what it is for, plus colour or place in the picture, max 120 chars; in "clue" mode it must NOT contain the word}}. Every thing at most once per round. Stage 3: put confusable things together (man / boy, kettle / teapot, laptop / computer, pilot / flight attendant). Words in the pictures:\n${sceneWordList()}`,
  },
];

export const TEMPLATE_BY_ID = Object.fromEntries(TEMPLATES.map((t) => [t.id, t])) as Record<TemplateId, TemplateInfo>;
