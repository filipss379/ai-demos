import OpenAI from 'openai';
import type { ResponseUsage } from 'openai/resources/responses/responses.js';
import { Clock } from '../../common/clock/index.js';
import { AiConfig } from '../ai.config.js';
import type {
  ChatProvider,
  ChatRequest,
  ProviderEvent,
  TokenUsage,
} from './chat-provider.js';
import { limitRetryWaits, mapProviderErrors } from './provider-errors.js';

/**
 * OpenAI Responses API, streamed. Usage comes once, with the final event (`response.completed`, or
 * `response.incomplete` / `response.failed`); a stream cut before that has no reported usage. Prompt caching is
 * automatic; `prompt_cache_key` keeps a conversation on the same cache.
 */
export class OpenAiProvider implements ChatProvider {
  readonly name = 'openai' as const;
  private client?: OpenAI;

  constructor(
    private readonly config: AiConfig,
    private readonly clock: Clock,
  ) {}

  isConfigured(): boolean {
    return !!this.config.provider('openai').apiKey;
  }

  /** Rate limits and exhausted quotas come out as ProviderRateLimitedError / ProviderQuotaExceededError. */
  stream(
    request: ChatRequest,
    signal: AbortSignal,
  ): AsyncIterable<ProviderEvent> {
    return mapProviderErrors(
      this.events(request, signal),
      this.config.providerDefaultCooldownSeconds,
      () => this.clock.now(),
    );
  }

  private async *events(
    request: ChatRequest,
    signal: AbortSignal,
  ): AsyncIterable<ProviderEvent> {
    const settings = this.config.provider('openai');
    this.client ??= new OpenAI({
      apiKey: settings.apiKey,
      baseURL: settings.baseUrl,
      // The SDK retries the initial request (short 429s, 5xx, network); a long 429 fails at once (limitRetryWaits).
      maxRetries: this.config.providerMaxRetries,
      fetch: limitRetryWaits(this.config.providerMaxRetryWaitSeconds, () =>
        this.clock.now(),
      ),
    });

    const stream = await this.client.responses.create(
      {
        model: request.model,
        instructions: request.system,
        input: request.messages.map((m) => ({
          role: m.role,
          content: m.content,
        })),
        max_output_tokens: request.maxOutputTokens,
        prompt_cache_key: request.cacheKey,
        store: false,
        stream: true,
        ...(settings.effort
          ? { reasoning: { effort: settings.effort as 'low' } }
          : {}),
      },
      { signal },
    );

    for await (const event of stream) {
      switch (event.type) {
        case 'response.created':
          yield { type: 'started', responseId: event.response.id };
          break;
        case 'response.output_text.delta':
          yield { type: 'delta', text: event.delta };
          break;
        case 'response.completed':
          if (event.response.usage)
            yield {
              type: 'usage',
              usage: OpenAiProvider.usageOf(event.response.usage),
            };
          yield { type: 'done', stopReason: 'end' };
          return;
        case 'response.incomplete': {
          if (event.response.usage)
            yield {
              type: 'usage',
              usage: OpenAiProvider.usageOf(event.response.usage),
            };
          const reason = event.response.incomplete_details?.reason;
          yield {
            type: 'done',
            stopReason:
              reason === 'max_output_tokens'
                ? 'max_tokens'
                : reason === 'content_filter'
                  ? 'refusal'
                  : 'other',
          };
          return;
        }
        case 'response.failed':
          if (event.response.usage)
            yield {
              type: 'usage',
              usage: OpenAiProvider.usageOf(event.response.usage),
            };
          throw new Error(
            `OpenAI response failed: ${event.response.error?.message ?? 'unknown error'}`,
          );
        case 'error':
          throw new Error(`OpenAI stream error: ${event.message}`);
      }
    }
    throw new Error('OpenAI stream ended without a final event');
  }

  /** OpenAI's input already includes cached tokens (`cached_tokens`) and cache writes (`cache_write_tokens`). */
  static usageOf(usage: ResponseUsage): TokenUsage {
    return {
      inputTokens: usage.input_tokens,
      cachedInputTokens: usage.input_tokens_details?.cached_tokens ?? 0,
      cacheWriteInputTokens:
        usage.input_tokens_details?.cache_write_tokens ?? 0,
      // Includes reasoning tokens, which are billed as output.
      outputTokens: usage.output_tokens,
    };
  }
}
