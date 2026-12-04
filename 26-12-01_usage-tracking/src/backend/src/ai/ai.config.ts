import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { ProviderName } from './entities/index.js';

export interface ProviderSettings {
  apiKey?: string;
  baseUrl?: string;
  /** OpenAI: `reasoning.effort`; Anthropic: `output_config.effort`. Empty = the model's default. */
  effort?: string;
}

/**
 * The `AI_*`, `OPENAI_*` and `ANTHROPIC_*` environment variables. Which models exist and what they cost is NOT here: it
 * is the model catalog in the database (managed through the admin API). Only secrets and technical limits are.
 */
@Injectable()
export class AiConfig {
  constructor(private readonly config: ConfigService) {}

  provider(name: ProviderName): ProviderSettings {
    const prefix = name === 'openai' ? 'OPENAI' : 'ANTHROPIC';
    return {
      apiKey: this.str(`${prefix}_API_KEY`),
      baseUrl: this.str(`${prefix}_BASE_URL`),
      effort: this.str(`${prefix}_EFFORT`),
    };
  }

  /** Development without API keys: every provider answers with canned text and synthetic usage. */
  get fakeProviders(): boolean {
    return this.str('AI_FAKE_PROVIDERS') === 'true';
  }

  get systemPrompt(): string {
    return (
      this.str('AI_SYSTEM_PROMPT') ??
      'You are a helpful assistant in a demo chat application. Answer concisely and use Markdown where it helps.'
    );
  }

  /** Output tokens of one model call. */
  get maxOutputTokens(): number {
    return this.int('AI_MAX_OUTPUT_TOKENS', 4000);
  }

  /** The longest a reply may be generated; it is then cancelled and saved as failed with its partial usage. */
  get replyTimeoutMs(): number {
    return this.int('AI_REPLY_TIMEOUT_MS', 120_000);
  }

  /** How often the cost job prices finished replies. */
  get usageProcessorIntervalMs(): number {
    return this.int('AI_USAGE_PROCESSOR_INTERVAL_MS', 15_000);
  }

  /** Rate limits of a team whose settings leave them empty. */
  get defaultLimits() {
    return {
      teamRpm: this.int('AI_DEFAULT_TEAM_RPM', 60),
      teamTpm: this.int('AI_DEFAULT_TEAM_TPM', 400_000),
      userRpm: this.int('AI_DEFAULT_USER_RPM', 10),
      userTpm: this.int('AI_DEFAULT_USER_TPM', 100_000),
    };
  }

  /**
   * Retries of a failed provider request by the SDK (408, 409, 429 with a short wait, 5xx, network errors). Only the
   * initial request is retried, never a stream that has started.
   */
  get providerMaxRetries(): number {
    return this.int('AI_PROVIDER_MAX_RETRIES', 2, 0);
  }

  /** The longest Retry-After of a 429 that the SDK may wait out; a longer one fails the reply and cools the model down. */
  get providerMaxRetryWaitSeconds(): number {
    return this.int('AI_PROVIDER_MAX_RETRY_WAIT_SECONDS', 5, 0);
  }

  /** How long a model is not called after a provider rate limit that came without a Retry-After. */
  get providerDefaultCooldownSeconds(): number {
    return this.int('AI_PROVIDER_DEFAULT_COOLDOWN_SECONDS', 30);
  }

  /** Key of the admin API (`X-Admin-Key`); the admin API is off without it. */
  get adminApiKey(): string | undefined {
    return this.str('ADMIN_API_KEY');
  }

  private str(key: string): string | undefined {
    const value = this.config.get<string>(key)?.trim();
    return value ? value : undefined;
  }

  private int(key: string, fallback: number, min = 1): number {
    const value = Number(this.str(key));
    return Number.isFinite(value) && value >= min
      ? Math.floor(value)
      : fallback;
  }
}
