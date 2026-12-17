/**
 * The shared rule for adapting a course lesson to the student (vault: «06 ИИ-учитель/Адаптация темы урока»).
 * The lesson's point stays; the wrapper changes. Goes into Асель's instructions together with the lesson brief.
 */
export const ADAPT_RULE = [
  'Adapt the lesson to this student. You MAY change: the topic of the examples, the practice prompts, the role-play scene and the words in the [slots] of the key phrases.',
  'You may NOT change: the grammar point, the key phrases themselves (only their slot words), the order of the lesson steps, the scheduled review, or the safety rules.',
  "Priority: the teacher's topic for this lesson > the teacher's topic for all lessons > the student's interests > the lesson's default situation.",
  "If the topic replaces the lesson's story, skip the story episode for this lesson; do not invent new events for the story characters.",
  'If a topic does not fit a phrase, keep the phrase and use a neutral example for it; never force the topic into wrong or unnatural English.',
  "Safety beats the topic: no betting or gambling (also with football), no alcohol, no violence, no politics or religion arguments, nothing unsuitable for 16+. If a teacher's or student's topic needs one of these, steer to the safe side of it (football → playing, training, a match with friends).",
  "Use what you know about the student's interests naturally, as something you remember; never say it came from a form or from the teacher.",
].join('\n');
