import { SCENES } from "./scenes/index.js";
import type { L10n, TemplateId } from "./types.js";

const { kitchen: KITCHEN, office: OFFICE, airport: AIRPORT } = SCENES;

/**
 * Quick topic chips on the games screen + a keyword matcher that picks the best game for free text
 * («путаю since и for», «не понимаю пассив»). Used when the student leaves «пусть ИИ выберет» on,
 * and as the whole topic logic in demo mode (no AI key).
 */

export type QuickTopic = { id: string; label: L10n; template: TemplateId; keys: RegExp };

export const QUICK_TOPICS: QuickTopic[] = [
  { id: "past-perfect", label: { ru: "Past Perfect", kk: "Past Perfect" }, template: "timeline", keys: /past perfect|had \w+ed|прошедш\w* соверш|прошлое в прошлом|өткеннің өткені/i },
  { id: "pp-vs-ps", label: { ru: "Present Perfect или Past Simple", kk: "Present Perfect пе, Past Simple ме" }, template: "truefalse", keys: /present perfect|have been|has been|have done|настоящ\w* соверш/i },
  { id: "passive", label: { ru: "Пассив", kk: "Ырықсыз етіс" }, template: "machine", keys: /passive|пассив|страдат|ырықсыз|was built|is made/i },
  { id: "news-passive", label: { ru: "Пассив в новостях", kk: "Жаңалықтағы пассив" }, template: "headline", keys: /news|новост|заголов|жаңалық/i },
  { id: "conditionals", label: { ru: "Условные предложения (if)", kk: "Шартты сөйлемдер (if)" }, template: "domino", keys: /conditional|\bif\b|если бы|условн|шартты|егер|would/i },
  { id: "time-prepositions", label: { ru: "at / on / in со временем", kk: "Уақытпен at / on / in" }, template: "ruler", keys: /since|for\b|\bago\b|at.{0,3}on.{0,3}in|предлог\w* времен|уақыт/i },
  { id: "place-prepositions", label: { ru: "Предлоги места", kk: "Орын септеуліктері" }, template: "where", keys: /under|behind|next to|in front|between|предлог\w* мест|где наход|орын|қайда/i },
  { id: "questions", label: { ru: "Вопросы с do / does", kk: "do / does сұрақтары" }, template: "builder", keys: /\bdo\b|\bdoes\b|вопрос|порядок слов|word order|сұрақ|сөз тәртібі/i },
  { id: "my-mistakes", label: { ru: "Мои типичные ошибки", kk: "Менің жиі қателерім" }, template: "detective", keys: /ошибк|mistake|артикл|article|am.{0,3}is.{0,3}are|қате/i },
  { id: "make-do", label: { ru: "make или do", kk: "make пе, do ма" }, template: "sort", keys: /make|countable|исчисл|uncountable|категор|санала/i },
  { id: "irregular", label: { ru: "Неправильные глаголы", kk: "Бұрыс етістіктер" }, template: "ladder", keys: /irregular|неправильн\w* глагол|бұрыс етістік|went|gone|3.? форм/i },
  { id: "phrasal", label: { ru: "Фразовые глаголы", kk: "Фразалық етістіктер" }, template: "pairs", keys: /phrasal|фразов|give up|look after|фразалық|idiom|идиом/i },
  { id: "spelling", label: { ru: "Как пишутся слова", kk: "Сөздердің жазылуы" }, template: "spell", keys: /spell|правописан|написан|как пишется|орфограф|жазылу/i },
  { id: "street-words", label: { ru: "Слова: город и улица", kk: "Сөздер: қала мен көше" }, template: "scene", keys: /улиц|город|транспорт|street|city|town|transport|көше|қала|найди на картин|find.{0,10}picture|суреттен/i },
  { id: "kitchen-words", label: { ru: "Слова: кухня", kk: "Сөздер: ас үй" }, template: "scene", keys: KITCHEN.keys },
  { id: "office-words", label: { ru: "Слова: офис", kk: "Сөздер: кеңсе" }, template: "scene", keys: OFFICE.keys },
  { id: "airport-words", label: { ru: "Слова: аэропорт", kk: "Сөздер: әуежай" }, template: "scene", keys: AIRPORT.keys },
  { id: "tenses", label: { ru: "Времена глаголов", kk: "Етістік шақтары" }, template: "machine", keys: /tense|время|времена|шақ/i },
];

/** Best game for free text, or null if nothing matched. */
export function matchTemplate(text: string): TemplateId | null {
  return QUICK_TOPICS.find((t) => t.keys.test(text))?.template ?? null;
}
