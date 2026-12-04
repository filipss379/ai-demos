import type { ProviderName } from '../entities/index.js';

/**
 * Tokens of one model call in the provider-independent shape used for pricing: `inputTokens` INCLUDES
 * `cachedInputTokens` (read from the prompt cache) and `cacheWriteInputTokens` (written to it). OpenAI reports input
 * this way already; Anthropic reports uncached input alone, so its provider adds the cache reads and writes.
 */
export interface TokenUsage {
  inputTokens: number;
  cachedInputTokens: number;
  cacheWriteInputTokens: number;
  outputTokens: number;
}

export const NO_USAGE: TokenUsage = {
  inputTokens: 0,
  cachedInputTokens: 0,
  cacheWriteInputTokens: 0,
  outputTokens: 0,
};

export const totalTokens = (usage: TokenUsage) =>
  usage.inputTokens + usage.outputTokens;

export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface ChatRequest {
  model: string;
  system: string;
  /** Oldest first, ending with the user's new message; consecutive turns of the same role are already merged. */
  messages: ChatTurn[];
  maxOutputTokens: number;
  /** Lets the provider route repeated prefixes to the same cache (OpenAI `prompt_cache_key`). */
  cacheKey: string;
}

/**
 * What a provider stream yields. `usage` may come more than once: each is the usage of the call SO FAR (e.g. Anthropic
 * reports input at the start and output at the end), so the last one wins. A stream that ends normally always ends
 * with `done`; one that fails throws, and whatever usage was yielded before is kept as partial usage.
 */
export type ProviderEvent =
  | { type: 'started'; responseId: string }
  | { type: 'delta'; text: string }
  | { type: 'usage'; usage: Partial<TokenUsage> }
  | { type: 'done'; stopReason: 'end' | 'max_tokens' | 'refusal' | 'other' };

export interface ChatProvider {
  readonly name: ProviderName;
  isConfigured(): boolean;
  stream(
    request: ChatRequest,
    signal: AbortSignal,
  ): AsyncIterable<ProviderEvent>;
}

/** DI token of the providers (an array), so tests can replace them. */
export const CHAT_PROVIDERS = Symbol('CHAT_PROVIDERS');
