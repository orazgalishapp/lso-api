import { RULES } from '../config/config.js';
import { ApiError } from './errors.js';
import { ageOn } from './text.js';

/** Teachers must be 18+ (the contract with UiLearn); students 16+ (RULES.minAge). */
export function assertTutorAge(birthDate: string | null, now: Date): void {
  if (birthDate && ageOn(birthDate, now) >= RULES.tutorMinAge) return;
  throw new ApiError(422, 'under_18', `Teachers must be ${RULES.tutorMinAge} or older`, { minAge: RULES.tutorMinAge });
}
