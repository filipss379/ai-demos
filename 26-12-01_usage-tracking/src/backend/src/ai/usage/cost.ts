import type { TokenUsage } from '../providers/chat-provider.js';

export interface Price {
  inputPerMillionUsd: number;
  cachedInputPerMillionUsd: number;
  cacheWritePerMillionUsd: number | null;
  outputPerMillionUsd: number;
}

/**
 * Cost of a reply in USD, rounded to 6 decimals (the precision of the cost columns). `inputTokens` include the cached
 * and the cache-write tokens: the cached part is charged at the cached price, the written part at the cache-write price
 * (the input price when the model has none), the rest at the input price. Counts above the input are capped.
 */
export function calculateCost(price: Price, usage: TokenUsage): number {
  const input = Math.max(usage.inputTokens, 0);
  const cached = Math.min(Math.max(usage.cachedInputTokens, 0), input);
  const cacheWrite = Math.min(
    Math.max(usage.cacheWriteInputTokens, 0),
    input - cached,
  );
  const uncached = input - cached - cacheWrite;
  const cost =
    (uncached * price.inputPerMillionUsd +
      cached * price.cachedInputPerMillionUsd +
      cacheWrite * (price.cacheWritePerMillionUsd ?? price.inputPerMillionUsd) +
      Math.max(usage.outputTokens, 0) * price.outputPerMillionUsd) /
    1_000_000;
  return Math.round(cost * 1e6) / 1e6;
}
