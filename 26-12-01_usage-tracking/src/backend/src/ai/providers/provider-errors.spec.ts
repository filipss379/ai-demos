import Anthropic from '@anthropic-ai/sdk';
import OpenAI from 'openai';
import {
  limitRetryWaits,
  ProviderQuotaExceededError,
  ProviderRateLimitedError,
  retryAfterSeconds,
  toProviderError,
} from './provider-errors.js';

const now = new Date('2026-12-04T12:00:00Z');

describe('retryAfterSeconds', () => {
  it('reads retry-after-ms, retry-after in seconds, and retry-after as an HTTP date', () => {
    expect(
      retryAfterSeconds(new Headers({ 'retry-after-ms': '2500' }), now),
    ).toBe(3);
    expect(retryAfterSeconds(new Headers({ 'retry-after': '12' }), now)).toBe(
      12,
    );
    expect(
      retryAfterSeconds(
        new Headers({ 'retry-after': 'Fri, 04 Dec 2026 12:00:40 GMT' }),
        now,
      ),
    ).toBe(40);
    expect(retryAfterSeconds(new Headers(), now)).toBeUndefined();
  });
});

describe('toProviderError', () => {
  it("maps OpenAI's 429 to a rate limit with its Retry-After", () => {
    const error = new OpenAI.RateLimitError(
      429,
      { code: 'rate_limit_exceeded', message: 'Slow down' },
      'Slow down',
      new Headers({ 'retry-after': '12' }),
    );
    const mapped = toProviderError(error, 30, now);
    expect(mapped).toBeInstanceOf(ProviderRateLimitedError);
    expect((mapped as ProviderRateLimitedError).retryAfterSeconds).toBe(12);
  });

  it("maps OpenAI's insufficient_quota to an exhausted quota, not a rate limit", () => {
    const error = new OpenAI.RateLimitError(
      429,
      { code: 'insufficient_quota', message: 'No quota' },
      'No quota',
      new Headers({ 'retry-after': '12' }),
    );
    expect(toProviderError(error, 30, now)).toBeInstanceOf(
      ProviderQuotaExceededError,
    );
  });

  it("maps Anthropic's 429 and 529, using the default without a Retry-After", () => {
    const limited = new Anthropic.RateLimitError(
      429,
      {
        type: 'error',
        error: { type: 'rate_limit_error', message: 'Slow down' },
      },
      'Slow down',
      new Headers({ 'retry-after-ms': '2500' }),
    );
    expect(
      (toProviderError(limited, 30, now) as ProviderRateLimitedError)
        .retryAfterSeconds,
    ).toBe(3);

    const overloaded = new Anthropic.InternalServerError(
      529,
      {
        type: 'error',
        error: { type: 'overloaded_error', message: 'Overloaded' },
      },
      'Overloaded',
      new Headers(),
    );
    expect(
      (toProviderError(overloaded, 30, now) as ProviderRateLimitedError)
        .retryAfterSeconds,
    ).toBe(30);
  });

  it('leaves other errors alone', () => {
    const badRequest = new OpenAI.BadRequestError(
      400,
      { message: 'Bad' },
      'Bad',
      new Headers(),
    );
    expect(toProviderError(badRequest, 30, now)).toBe(badRequest);
    const network = new Error('socket hang up');
    expect(toProviderError(network, 30, now)).toBe(network);
  });
});

describe('limitRetryWaits', () => {
  const respond = (
    status: number,
    headers: Record<string, string>,
    body = '{}',
  ) =>
    limitRetryWaits(
      5,
      () => now,
      () => Promise.resolve(new Response(body, { status, headers })),
    );

  it('lets the SDK retry a 429 with a short or no Retry-After', async () => {
    expect(
      (await respond(429, { 'retry-after': '2' })('https://x')).headers.get(
        'x-should-retry',
      ),
    ).toBeNull();
    expect(
      (await respond(429, {})('https://x')).headers.get('x-should-retry'),
    ).toBeNull();
  });

  it('stops the SDK from waiting out a long Retry-After or retrying an exhausted quota', async () => {
    const long = await respond(429, { 'retry-after': '40' })('https://x');
    expect(long.headers.get('x-should-retry')).toBe('false');
    expect(long.headers.get('retry-after')).toBe('40');
    expect(long.status).toBe(429);

    const quota = await respond(
      429,
      {},
      '{"error":{"code":"insufficient_quota"}}',
    )('https://x');
    expect(quota.headers.get('x-should-retry')).toBe('false');
    expect(await quota.text()).toContain('insufficient_quota'); // the SDK still reads the body
  });

  it('leaves other responses alone', async () => {
    const ok = await respond(200, {})('https://x');
    expect(ok.headers.get('x-should-retry')).toBeNull();
    const unavailable = await respond(503, { 'retry-after': '40' })(
      'https://x',
    );
    expect(unavailable.headers.get('x-should-retry')).toBeNull();
  });
});

describe('limitRetryWaits with the real SDK client', () => {
  const clientAnswering429 = (retryAfter: string) => {
    let calls = 0;
    const fetch = limitRetryWaits(
      5,
      () => now,
      () => {
        calls++;
        return Promise.resolve(
          new Response(
            '{"error":{"code":"rate_limit_exceeded","message":"Slow down"}}',
            {
              status: 429,
              headers: {
                'retry-after': retryAfter,
                'content-type': 'application/json',
              },
            },
          ),
        );
      },
    );
    const client = new OpenAI({
      apiKey: 'test',
      baseURL: 'http://localhost:9',
      maxRetries: 2,
      fetch,
    });
    const call = client.responses.create({
      model: 'gpt-6-luna',
      input: 'Hi',
      stream: true,
    });
    return { call, calls: () => calls };
  };

  it('retries a short 429 the configured number of times', async () => {
    const { call, calls } = clientAnswering429('0');
    await expect(call).rejects.toBeInstanceOf(OpenAI.RateLimitError);
    expect(calls()).toBe(3);
  });

  it('fails a long 429 at once, keeping its Retry-After for the cooldown', async () => {
    const { call, calls } = clientAnswering429('40');
    const error = await call.catch((e: unknown) => e);
    expect(calls()).toBe(1);
    expect(
      (toProviderError(error, 30, now) as ProviderRateLimitedError)
        .retryAfterSeconds,
    ).toBe(40);
  });
});
