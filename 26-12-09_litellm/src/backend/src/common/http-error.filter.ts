import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Response } from 'express';

/** Thrown with a Retry-After (seconds); the filter sets the header. */
export interface RetryAfter {
  readonly retryAfterSeconds: number;
}

/**
 * Every error answers with one body: `{ code, message, ...details }`.
 * - An exception thrown with `{ code, message, ... }` (the services' errors) keeps that body.
 * - Other HttpExceptions (validation pipe, guards, Nest's own 404) get a code derived from the status, e.g. `not_found`;
 *   validation errors are `validation_failed`, the individual messages in `errors`.
 * - Anything else is logged and answers a generic 500.
 */
@Catch()
export class HttpErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpErrorFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    if (res.headersSent) {
      // A streamed response already started: the status can't change any more, so just end it.
      this.logger.error('Error after the response started', exception as Error);
      res.end();
      return;
    }

    // A route's @Header('Content-Type', ...) (e.g. text/event-stream) is already set, and res.json() keeps it.
    res.type('application/json');

    if (!(exception instanceof HttpException)) {
      this.logger.error('Unexpected error', exception as Error);
      res
        .status(HttpStatus.INTERNAL_SERVER_ERROR)
        .json({ code: 'internal_error', message: 'Internal server error' });
      return;
    }

    const status = exception.getStatus();
    if (
      typeof (exception as Partial<RetryAfter>).retryAfterSeconds === 'number'
    ) {
      res.setHeader(
        'Retry-After',
        String((exception as unknown as RetryAfter).retryAfterSeconds),
      );
    }
    res.status(status).json(toErrorBody(exception.getResponse(), status));
  }
}

export function toErrorBody(
  response: string | object,
  status: number,
): Record<string, unknown> {
  if (typeof response === 'string')
    return { code: codeOf(status), message: response };
  const {
    code,
    message,
    statusCode: _status,
    error: _error,
    ...details
  } = response as Record<string, unknown>;
  if (typeof code === 'string') return { code, message, ...details };
  if (Array.isArray(message))
    return {
      code: 'validation_failed',
      message: message.join('; '),
      errors: message,
      ...details,
    };
  return {
    code: codeOf(status),
    message: typeof message === 'string' ? message : 'Request failed',
    ...details,
  };
}

/** 404 → `not_found`, 429 → `too_many_requests`. */
function codeOf(status: number): string {
  const name = (HttpStatus as unknown as Record<number, string>)[status];
  return name ? name.toLowerCase() : 'error';
}
