/** Maps tariff_limits rows to the API `Limits` object. */
const FEATURE_TO_FIELD: Record<string, string> = {
  ai_chat_sessions_per_day: 'aiChatSessionsPerDay',
  ai_voice_minutes_per_month: 'aiVoiceMinutesPerMonth',
  games_per_day: 'gamesPerDay',
  stories_per_day: 'storiesPerDay',
  tutor_lessons_per_month: 'tutorLessonsPerMonth',
};

export interface ApiLimits {
  aiChatSessionsPerDay?: number | null;
  aiVoiceMinutesPerMonth?: number | null;
  gamesPerDay?: number | null;
  storiesPerDay?: number | null;
  tutorLessonsPerMonth?: number | null;
  offlineCache?: boolean;
}

export function toApiLimits(rows: Array<{ feature: string; value: number | null }>): ApiLimits {
  const out: Record<string, number | null | boolean> = {};
  for (const r of rows) {
    if (r.feature === 'offline_cache') out.offlineCache = r.value === null || r.value > 0;
    else if (FEATURE_TO_FIELD[r.feature]) out[FEATURE_TO_FIELD[r.feature]!] = r.value;
  }
  return out as ApiLimits;
}
