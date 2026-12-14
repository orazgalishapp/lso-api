import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AiGatewayService } from '../ai/ai-gateway.service.js';
import { TEMPLATES, TEMPLATE_BY_ID } from './kit/games/catalog.js';
import { SAMPLES } from './kit/games/samples.js';
import type { AnyGame, Cefr, TemplateId } from './kit/games/types.js';
import { validateGame } from './kit/games/validate.js';
import { GAME_CHECK_SCHEMA, gameAnswerSchema } from './schemas.js';

/**
 * Two AI calls per new game, both through the AI gateway (consent, scrubbing, pseudonym, limit, usage log):
 *   1. write — the model fills one of the 14 game formats with content for the student's topic;
 *   2. check — a second pass marks rounds whose answer is wrong or ambiguous; those rounds are dropped.
 * Only the topic text and the level are sent — no name, id or other personal data.
 * Prompts are the ones the site used with Gemini (lso-web src/lib/games/ai.ts); only the answer wrapper is new.
 */

const GENERATOR = `You are an expert ESL/EFL curriculum designer for UiLearn, a school for adults in Kazakhstan whose native languages are Kazakh and Russian. You write the CONTENT of short interactive grammar and vocabulary games. You never write code: the game screens already exist, you only return JSON in the exact format given.

Pedagogy:
- Target exactly the topic the student asked about, at their CEFR level. Use simple, natural, everyday English for adults (work, family, city life, travel, Kazakhstan: Almaty, Astana, tenge, common Kazakh names like Aidos, Dana, Aliya, Nurlan).
- Every game has EXACTLY 4 stages, each 30–60 seconds:
  1. Pattern recognition — clear, easy examples of the rule.
  2. Guided mechanics — the student builds or sorts the structure.
  3. Trap & nuance — contrast the rule with typical mistakes of Kazakh and Russian speakers (missing am/is/are, missing articles, no -s after he/she, do in questions, false friends, wrong tense with since/for/ago, wrong prepositions).
  4. Boss challenge — a real-life mini-scenario, slightly harder, played on a timer.
- 2–3 rounds per stage (stage 4: 3–4), except "pairs" and "sort" which have 1 round per stage.
- Every round has "tip": ONE short plain sentence that explains why a wrong answer is wrong, in Russian ("ru") and in Kazakh ("kk"). English examples inside the tip stay in English.
- "rule": the rule in 1–2 short lines, in Russian and Kazakh.
- Every answer must be 100% correct standard English and the ONLY correct option. No ambiguous rounds. Wrong options must be clearly wrong.

Safety: if the request is not about learning English (or is offensive), answer {"off_topic": true, "game": null}.

Output: ONE JSON object {"off_topic": false, "game": <game>}, where <game> is:
{"template": <id>, "topic": <short English topic name, max 60 chars>, "level": <A1|A2|B1|B2>, "rule": {"ru","kk"}, "stages": [{"rounds":[...]}, {"rounds":[...]}, {"rounds":[...]}, {"rounds":[...]}]}`;

const CHECKER = `You are a strict senior English teacher checking an interactive grammar game for adult learners before students see it. For EVERY round check: is the marked answer correct standard English; is it the ONLY correct answer (no other option or order is also acceptable); are wrong options clearly wrong; is the tip true. Ignore style. Return JSON only: {"bad":[{"stage":<1-4>,"round":<1-based>,"reason":"<short>"}]} — an empty list if everything is correct.`;

const spec = (t: TemplateId) => `"${t}" (${TEMPLATE_BY_ID[t].name.en}) — fits: ${TEMPLATE_BY_ID[t].fits}. Round format: ${TEMPLATE_BY_ID[t].spec}`;

function userPrompt(request: string, level: Cefr, template: TemplateId | null) {
  const example = SAMPLES[template ?? 'builder'];
  const choose = template ? `Game: ${spec(template)}` : `Choose the ONE game that fits the topic best:\n${TEMPLATES.map((t) => `- ${spec(t.id)}`).join('\n')}`;
  return `Student's request (may be in Kazakh, Russian or English): """${request.slice(0, 300)}"""
Student's level: ${level}

${choose}

Example of a finished game (format only — do NOT copy its topic):
${JSON.stringify({ ...example, stages: example.stages.map((s) => ({ rounds: s.rounds.slice(0, 1) })) })}`;
}

const anyJson = z.unknown();
const answerOf = (raw: unknown) => {
  const r = (raw && typeof raw === 'object' ? raw : {}) as { off_topic?: unknown; game?: unknown };
  return { offTopic: r.off_topic === true, game: r.game };
};

export class GameError extends Error {}

@Injectable()
export class GameWriterService {
  constructor(@Inject(AiGatewayService) private readonly ai: AiGatewayService) {}

  /** Write + check. Throws GameError('off_topic' | reason); gateway errors (limit, consent, ai_failed) pass through. */
  async write(userId: string, request: string, level: Cefr, template: TemplateId | null): Promise<{ game: AnyGame; dropped: string[]; model: string }> {
    let lastError = '';
    for (let attempt = 0; attempt < 2; attempt++) {
      const { data, model } = await this.ai.json({
        userId,
        feature: 'game',
        extra: attempt > 0,
        system: GENERATOR,
        prompt: userPrompt(request, level, template),
        schema: gameAnswerSchema(template),
        validate: anyJson,
        hints: { request, level, template },
      });
      const answer = answerOf(data);
      if (answer.offTopic) throw new GameError('off_topic');
      const first = validateGame(answer.game, template ?? undefined);
      if (!first.ok) {
        lastError = first.error;
        continue;
      }

      const { data: verdictRaw } = await this.ai.json({
        userId,
        feature: 'game',
        extra: true,
        system: CHECKER,
        prompt: JSON.stringify(first.game),
        schema: GAME_CHECK_SCHEMA,
        validate: anyJson,
        hints: { check: true },
      });
      const verdict = (verdictRaw ?? {}) as { bad?: { stage?: number; round?: number; reason?: string }[] };
      const seen = new Set<string>();
      const bad = (Array.isArray(verdict.bad) ? verdict.bad : []).filter((b) => {
        const k = `${b.stage}:${b.round}`;
        return !seen.has(k) && seen.add(k);
      });
      const game = structuredClone(first.game);
      const dropped = [...first.dropped];
      for (const b of [...bad].sort((x, y) => (y.round ?? 0) - (x.round ?? 0))) {
        const s = game.stages[(b.stage ?? 0) - 1];
        const i = (b.round ?? 0) - 1;
        if (s && i >= 0 && i < s.rounds.length) {
          (s.rounds as unknown[]).splice(i, 1);
          dropped.push(`checker: stage ${b.stage} round ${b.round}: ${b.reason ?? ''}`);
        }
      }
      if (game.stages.every((s) => s.rounds.length > 0)) return { game, dropped, model };
      lastError = 'checker removed a whole stage';
    }
    throw new GameError(lastError || 'invalid game');
  }
}
