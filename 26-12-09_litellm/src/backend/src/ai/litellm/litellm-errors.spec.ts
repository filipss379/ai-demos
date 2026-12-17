import { APIError } from 'openai';
import { isInvalidKey, toHttpException } from './litellm-errors.js';

// Bodies as LiteLLM v1.112 answers them
const litellmError = (
  status: number,
  type: string,
  message: string,
  headers: Record<string, string> = {},
) =>
  APIError.generate(
    status,
    { error: { message, type, code: String(status) } },
    undefined,
    new Headers(headers),
  );

describe('toHttpException', () => {
  it('maps a team budget to 403 spending_limit_exceeded', () => {
    const e = toHttpException(
      litellmError(
        422,
        'budget_exceeded',
        'Budget has been exceeded! Team=t1 Current cost: 0.5, Max budget: 0.1',
      ),
    );
    expect(e.getStatus()).toBe(403);
    expect(e.getResponse()).toMatchObject({
      code: 'spending_limit_exceeded',
      message: 'Your team has used its AI budget for this period.',
    });
  });

  it('maps a USD budget of one user to the user message', () => {
    const e = toHttpException(
      litellmError(
        422,
        'budget_exceeded',
        'ExceededBudget: End User=u1 over budget. Spend=0.2, Budget=0.1',
      ),
    );
    expect(e.getResponse()).toMatchObject({
      code: 'spending_limit_exceeded',
      message: 'You have used your AI budget for this period.',
    });
  });

  it('maps a rate limit to 429 with LiteLLM Retry-After', () => {
    const e = toHttpException(
      litellmError(
        429,
        'throttling_error',
        'Rate limit exceeded for end_user: u1. Limit type: requests.',
        { 'retry-after': '42' },
      ),
    );
    expect(e.getStatus()).toBe(429);
    expect(e).toMatchObject({ retryAfterSeconds: 42 });
    expect(e.getResponse()).toMatchObject({ code: 'rate_limited' });
  });

  it('maps a 429 without a limit scope (all deployments cooling down) to provider_busy', () => {
    const e = toHttpException(
      litellmError(429, 'rate_limit_error', 'No deployments available'),
    );
    expect(e.getResponse()).toMatchObject({ code: 'provider_busy' });
  });

  it('maps a model the team may not use to 400 model_unavailable', () => {
    const e = toHttpException(
      litellmError(
        403,
        'team_model_access_denied',
        "The requested model 'x' is not available for this API key",
      ),
    );
    expect(e.getStatus()).toBe(400);
    expect(e.getResponse()).toMatchObject({ code: 'model_unavailable' });
  });

  it('maps a network error to 502', () => {
    expect(toHttpException(new TypeError('fetch failed')).getStatus()).toBe(
      502,
    );
  });
});

describe('isInvalidKey', () => {
  it('is true for an unknown key and false for a blocked one', () => {
    expect(
      isInvalidKey(
        litellmError(401, 'auth_error', 'Invalid proxy server token'),
      ),
    ).toBe(true);
    expect(
      isInvalidKey(litellmError(401, 'auth_error', 'Key is blocked')),
    ).toBe(false);
  });
});
