/**
 * Provider pushback, the same for every provider: a rate limit (HTTP 429, or Anthropic's 529 "overloaded") or an
 * exhausted quota (OpenAI's 429 `insufficient_quota`: billing, not load, so waiting doesn't help). Providers turn the
 * SDK's errors into these (`mapProviderErrors`), so the rest of the app doesn't depend on an SDK.
 */
export class ProviderRateLimitedError extends Error {
  constructor(
    /** From the provider's Retry-After, or the configured default when it sent none. */
    readonly retryAfterSeconds: number,
    options?: { cause?: unknown },
  ) {
    super(
      `The provider rate-limited the request; retry in ${retryAfterSeconds}s`,
      options,
    );
    this.name = 'ProviderRateLimitedError';
  }
}

export class ProviderQuotaExceededError extends Error {
  constructor(options?: { cause?: unknown }) {
    super('The provider account has no quota left', options);
    this.name = 'ProviderQuotaExceededError';
  }
}

/** What both SDKs' `APIError` have in common. */
interface ApiErrorLike {
  status?: number;
  headers?: Headers;
  code?: string | null;
  error?: unknown;
}

const OVERLOADED = 529; // Anthropic

/** Seconds from `retry-after-ms` or `retry-after` (seconds or an HTTP date); undefined when there is neither. */
export function retryAfterSeconds(
  headers: Headers | undefined,
  now: Date,
): number | undefined {
  const millis = headers?.get('retry-after-ms');
  if (millis && Number.isFinite(Number(millis)))
    return Math.max(0, Math.ceil(Number(millis) / 1000));
  const value = headers?.get('retry-after');
  if (!value) return undefined;
  if (Number.isFinite(Number(value)))
    return Math.max(0, Math.ceil(Number(value)));
  const date = Date.parse(value);
  return Number.isNaN(date)
    ? undefined
    : Math.max(0, Math.ceil((date - now.getTime()) / 1000));
}

function isQuotaExhausted(error: ApiErrorLike): boolean {
  const body = error.error as { code?: unknown } | undefined;
  return (
    error.code === 'insufficient_quota' || body?.code === 'insufficient_quota'
  );
}

/** The SDK error as a provider error, or unchanged when it isn't pushback. */
export function toProviderError(
  error: unknown,
  defaultCooldownSeconds: number,
  now: Date,
): unknown {
  if (typeof error !== 'object' || error === null || !('status' in error))
    return error;
  const apiError = error as ApiErrorLike;
  if (apiError.status === 429 && isQuotaExhausted(apiError))
    return new ProviderQuotaExceededError({ cause: error });
  if (apiError.status === 429 || apiError.status === OVERLOADED) {
    const seconds =
      retryAfterSeconds(apiError.headers, now) ?? defaultCooldownSeconds;
    return new ProviderRateLimitedError(Math.max(1, seconds), { cause: error });
  }
  return error;
}

/** Re-throws the stream's SDK errors as provider errors. */
export async function* mapProviderErrors<T>(
  events: AsyncIterable<T>,
  defaultCooldownSeconds: number,
  now: () => Date,
): AsyncIterable<T> {
  try {
    yield* events;
  } catch (error) {
    throw toProviderError(error, defaultCooldownSeconds, now());
  }
}

/**
 * A `fetch` for the SDK clients that lets their built-in retries handle only SHORT rate limits. The SDKs honour a 429's
 * Retry-After, but wait up to 60 s per attempt, while the user stares at an empty reply. A 429 that asks for more than
 * `maxWaitSeconds`, or that means an exhausted quota, is marked `x-should-retry: false` (a header both SDKs obey), so
 * the call fails at once and the app cools the model down instead. Other errors (408, 409, 5xx, network) keep the
 * SDKs' retries. Retries only ever repeat the initial request, never a stream that has started.
 */
export function limitRetryWaits(
  maxWaitSeconds: number,
  now: () => Date,
  baseFetch: typeof fetch = fetch,
): typeof fetch {
  return async (input, init) => {
    const response = await baseFetch(input, init);
    if (response.status !== 429 || response.headers.has('x-should-retry'))
      return response;
    const wait = retryAfterSeconds(response.headers, now());
    const quota = (
      await response
        .clone()
        .text()
        .catch(() => '')
    ).includes('insufficient_quota');
    if (!quota && (wait === undefined || wait <= maxWaitSeconds))
      return response;
    const headers = new Headers(response.headers);
    headers.set('x-should-retry', 'false');
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  };
}
