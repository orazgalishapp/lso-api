import { z } from 'zod';
import { ApiError, ERROR_CODES, type ErrorCode, type FieldError } from './errors.js';

/**
 * Parse a request body with zod. Bad emails become email_invalid; custom issues
 * may carry an error code in `params.code`; everything else is validation_failed.
 */
export function parseBody<T extends z.ZodType>(schema: T, body: unknown): z.output<T> {
  const result = schema.safeParse(body ?? {});
  if (result.success) return result.data;
  const fields: FieldError[] = result.error.issues.map((issue) => {
    const custom = (issue as { params?: { code?: string } }).params?.code;
    const isEmail = issue.code === 'invalid_format' && (issue as { format?: string }).format === 'email';
    const code: ErrorCode = isEmail
      ? 'email_invalid'
      : (ERROR_CODES as readonly string[]).includes(custom ?? '')
        ? (custom as ErrorCode)
        : 'validation_failed';
    return { field: issue.path.join('.') || 'body', code };
  });
  // If all problems share one specific code (e.g. phone_invalid), surface it as the main code.
  const codes = new Set(fields.map((f) => f.code));
  const main = codes.size === 1 ? [...codes][0]! : 'validation_failed';
  throw ApiError.validation(fields, main);
}

export const lang = z.enum(['kk', 'ru']);
