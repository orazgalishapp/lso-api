import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import type { Response } from 'express';
import { ApiError, type ErrorCode } from './errors.js';
import type { AppRequest } from './http.js';

/** Turns every error into the single error format from 03 Правила API. */
@Catch()
export class ErrorFilter implements ExceptionFilter {
  private readonly log = new Logger('Error');

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<AppRequest>();
    const res = ctx.getResponse<Response>();
    const err = this.toApiError(exception);
    if (err.status >= 500) {
      this.log.error(`${req.method} ${req.path} [${req.id}]`, exception instanceof Error ? exception.stack : String(exception));
    }
    if (err.status === 429 && typeof err.params?.retryAfterSec === 'number') {
      res.setHeader('Retry-After', String(err.params.retryAfterSec));
    }
    res.status(err.status).json({
      error: {
        code: err.code,
        message: err.message,
        status: err.status,
        requestId: req.id,
        ...(err.params ? { params: err.params } : {}),
        ...(err.fields ? { fields: err.fields } : {}),
      },
    });
  }

  private toApiError(e: unknown): ApiError {
    if (e instanceof ApiError) return e;
    // body-parser errors (bad JSON, too large) reach us as plain errors with a status
    const bp = e as { type?: string; status?: number };
    if (bp?.type === 'entity.too.large') return new ApiError(413, 'payload_too_large', 'Request body too large');
    if (bp?.type === 'entity.parse.failed') return ApiError.validation([{ field: 'body', code: 'validation_failed' }]);
    if (e instanceof HttpException) {
      const status = e.getStatus();
      const byStatus: Record<number, ErrorCode> = {
        400: 'validation_failed',
        401: 'unauthenticated',
        403: 'forbidden',
        404: 'not_found',
        413: 'payload_too_large',
        429: 'rate_limited',
      };
      return new ApiError(status, byStatus[status] ?? (status >= 500 ? 'internal_error' : 'validation_failed'), e.message);
    }
    return new ApiError(500, 'internal_error', 'Internal error');
  }
}
