import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/**
 * The `LITELLM_*` and `AI_*` environment variables. Models, prices, budgets, rate limits, fallbacks and provider keys
 * are NOT here: they are LiteLLM's (its config file and admin UI). The app knows only where LiteLLM is and its admin key.
 */
@Injectable()
export class AiConfig {
  constructor(private readonly config: ConfigService) {}

  /** Base URL of the LiteLLM proxy, e.g. http://litellm:4000 */
  get litellmUrl(): string {
    return this.str('LITELLM_URL') ?? 'http://localhost:4002';
  }

  /**
   * LiteLLM's master key. Used only for management calls (adding a user to a team, creating their key, reading team
   * budgets); model calls are made with the user's own key, so LiteLLM applies that user's and team's limits.
   */
  get litellmMasterKey(): string {
    const key = this.str('LITELLM_MASTER_KEY');
    if (!key) throw new Error('LITELLM_MASTER_KEY is not set');
    return key;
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

  /** The longest a reply may be generated; it is then cancelled and saved as failed. */
  get replyTimeoutMs(): number {
    return this.int('AI_REPLY_TIMEOUT_MS', 120_000);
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
