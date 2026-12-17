import {
  BadGatewayException,
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { APIError } from 'openai';
import type { RetryAfter } from '../../common/http-error.filter.js';

/** 429; the global HttpErrorFilter turns `retryAfterSeconds` into the Retry-After header. */
export class RateLimitedException extends HttpException implements RetryAfter {
  constructor(
    readonly retryAfterSeconds: number,
    body: object,
  ) {
    super(body, HttpStatus.TOO_MANY_REQUESTS);
  }
}

/** LiteLLM rejected the key itself (deleted or unknown): a new key may fix it, unlike a blocked one. */
export function isInvalidKey(error: unknown): boolean {
  return (
    error instanceof APIError &&
    error.status === 401 &&
    !/blocked|model/i.test(error.message)
  );
}

/**
 * What LiteLLM answers when it refuses a call, as the app's errors. LiteLLM checks all of it before calling a provider
 * (budgets, rate limits, model access) and its error `type` says which one:
 * - `budget_exceeded` (422): the team's budget for the period is used up ("Team=..."), or the USD budget an admin gave
 *   one user ("End User=...")
 * - 429 `throttling_error`: an RPM/TPM limit of the team or of the user (end user) (with Retry-After); also when every
 *   deployment of the model and its fallbacks are cooling down after provider 429s
 * - `team_model_access_denied` (403) / 401 "not allowed to access model": the team may not use the model
 */
export function toHttpException(error: unknown): HttpException {
  if (!(error instanceof APIError) || error.status === undefined) {
    return new BadGatewayException({
      code: 'litellm_unreachable',
      message: 'The AI gateway is not reachable. Try again later.',
    });
  }
  const type = error.type ?? '';
  const message = error.message;

  if (type === 'budget_exceeded' || /budget has been exceeded/i.test(message)) {
    const team = /Team=/.test(message);
    return new ForbiddenException({
      code: 'spending_limit_exceeded',
      message: team
        ? 'Your team has used its AI budget for this period.'
        : 'You have used your AI budget for this period.',
    });
  }
  if (error.status === 429) {
    const retryAfter = Number(error.headers?.get('retry-after'));
    const seconds =
      Number.isFinite(retryAfter) && retryAfter > 0
        ? Math.ceil(retryAfter)
        : 60;
    const scope = /for (team_member|team|user|key|end_user)\b/i.exec(
      message,
    )?.[1];
    return new RateLimitedException(seconds, {
      code: scope ? 'rate_limited' : 'provider_busy',
      message: scope
        ? `Rate limit reached (${scope.replace('_', ' ')}). Try again in ${seconds}s.`
        : `The model is busy at the provider. Try again in ${seconds}s or pick another model.`,
      retryAfterSeconds: seconds,
    });
  }
  if (
    type === 'team_model_access_denied' ||
    /not allowed to access model|not available for this api key/i.test(message)
  ) {
    return new BadRequestException({
      code: 'model_unavailable',
      message: 'The selected model is not available for your team.',
    });
  }
  if (error.status === 401 || error.status === 403) {
    return new ForbiddenException({
      code: 'ai_access_denied',
      message: 'Your AI access is blocked. Ask an administrator.',
    });
  }
  return new BadGatewayException({
    code: 'model_call_failed',
    message: 'The model call failed.',
  });
}
