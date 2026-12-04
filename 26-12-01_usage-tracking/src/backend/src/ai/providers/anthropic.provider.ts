import Anthropic from '@anthropic-ai/sdk';
import { Clock } from '../../common/clock/index.js';
import { AiConfig } from '../ai.config.js';
import type {
  ChatProvider,
  ChatRequest,
  ProviderEvent,
  TokenUsage,
} from './chat-provider.js';
import { limitRetryWaits, mapProviderErrors } from './provider-errors.js';

type AnthropicUsage = {
  input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  output_tokens?: number | null;
};

/**
 * Anthropic Messages API, streamed. Usage comes twice: `message_start` carries the input (and cache) tokens, so a reply
 * cut later still has its input reported; `message_delta` at the end carries the final (cumulative) counts. Automatic
 * prompt caching (top-level `cache_control`) caches the conversation so far for the next turn.
 */
export class AnthropicProvider implements ChatProvider {
  readonly name = 'anthropic' as const;
  private client?: Anthropic;

  constructor(
    private readonly config: AiConfig,
    private readonly clock: Clock,
  ) {}

  isConfigured(): boolean {
    return !!this.config.provider('anthropic').apiKey;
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
    const settings = this.config.provider('anthropic');
    this.client ??= new Anthropic({
      apiKey: settings.apiKey,
      baseURL: settings.baseUrl,
      // The SDK retries the initial request (short 429s, 5xx, network); a long 429 fails at once (limitRetryWaits).
      maxRetries: this.config.providerMaxRetries,
      fetch: limitRetryWaits(this.config.providerMaxRetryWaitSeconds, () =>
        this.clock.now(),
      ),
    });

    const stream = this.client.messages.stream(
      {
        model: request.model,
        max_tokens: request.maxOutputTokens,
        system: request.system,
        messages: request.messages.map((m) => ({
          role: m.role,
          content: m.content,
        })),
        cache_control: { type: 'ephemeral' },
        ...(settings.effort
          ? { output_config: { effort: settings.effort as 'low' } }
          : {}),
      },
      { signal },
    );

    let usage: AnthropicUsage = {};
    for await (const event of stream) {
      switch (event.type) {
        case 'message_start':
          usage = { ...event.message.usage };
          yield { type: 'started', responseId: event.message.id };
          yield { type: 'usage', usage: AnthropicProvider.usageOf(usage) };
          break;
        case 'content_block_delta':
          if (event.delta.type === 'text_delta')
            yield { type: 'delta', text: event.delta.text };
          break;
        case 'message_delta': {
          // Cumulative counts; fields left null keep the value from message_start.
          const delta = event.usage as AnthropicUsage;
          usage = {
            input_tokens: delta.input_tokens ?? usage.input_tokens,
            cache_read_input_tokens:
              delta.cache_read_input_tokens ?? usage.cache_read_input_tokens,
            cache_creation_input_tokens:
              delta.cache_creation_input_tokens ??
              usage.cache_creation_input_tokens,
            output_tokens: delta.output_tokens ?? usage.output_tokens,
          };
          yield { type: 'usage', usage: AnthropicProvider.usageOf(usage) };
          const reason = event.delta.stop_reason;
          yield {
            type: 'done',
            stopReason:
              reason === 'end_turn' || reason === 'stop_sequence'
                ? 'end'
                : reason === 'max_tokens'
                  ? 'max_tokens'
                  : reason === 'refusal'
                    ? 'refusal'
                    : 'other',
          };
          break;
        }
      }
    }
  }

  /** Anthropic's `input_tokens` exclude cache reads and writes, which are reported separately and add to it. */
  static usageOf(usage: AnthropicUsage): TokenUsage {
    const cacheRead = usage.cache_read_input_tokens ?? 0;
    const cacheWrite = usage.cache_creation_input_tokens ?? 0;
    return {
      inputTokens: (usage.input_tokens ?? 0) + cacheRead + cacheWrite,
      cachedInputTokens: cacheRead,
      cacheWriteInputTokens: cacheWrite,
      outputTokens: usage.output_tokens ?? 0,
    };
  }
}
