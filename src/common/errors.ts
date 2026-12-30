/** Stable error codes; must match ErrorCode in openapi/openapi.yaml. */
export const ERROR_CODES = [
  'validation_failed',
  'phone_invalid',
  'contacts_not_allowed',
  'email_invalid',
  'under_16',
  'under_18',
  'consent_required',
  'consent_outdated',
  'code_invalid',
  'code_expired',
  'too_many_attempts',
  'rate_limited',
  'phone_not_registered',
  'invalid_credentials',
  'email_not_verified',
  'password_weak',
  'challenge_required',
  'challenge_not_found',
  'reset_token_invalid',
  'account_blocked',
  'unauthenticated',
  'reauth_required',
  'forbidden',
  'not_found',
  'idempotency_key_reused',
  'client_header_missing',
  'payload_too_large',
  'internal_error',
  'service_unavailable',
  'slot_taken',
  'offer_closed',
  'booking_time_invalid',
  'booking_not_cancellable',
  'room_not_open',
  'lesson_not_editable',
  'limit_reached',
  'lesson_finished',
  'complaint_not_allowed',
  'account_has_future_lessons',
  'subscription_required',
  'ai_failed',
  'off_topic',
  'continue_needs_ai',
  'no_ready_story',
  'too_early_to_finish',
  'too_late_to_reschedule',
  'rating_closed',
  'lesson_not_completed',
  'picture_not_found',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export interface FieldError {
  field: string;
  code: ErrorCode;
  params?: Record<string, unknown>;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    message: string,
    readonly params?: Record<string, unknown>,
    readonly fields?: FieldError[],
  ) {
    super(message);
  }

  static validation(fields: FieldError[], code: ErrorCode = 'validation_failed') {
    return new ApiError(400, code, 'Request validation failed', undefined, fields);
  }

  static tooMany(code: 'rate_limited' | 'too_many_attempts', retryAfterSec: number) {
    return new ApiError(429, code, code === 'rate_limited' ? 'Too many requests' : 'Too many attempts', {
      retryAfterSec: Math.max(1, retryAfterSec),
    });
  }
}
