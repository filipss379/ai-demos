/**
 * Rough token count of a text (~4 characters per token). Used ONLY when a stream ends before the provider reported its
 * usage (cancelled, timed out, cut by an error): the provider still bills those tokens, so they are estimated rather
 * than lost, and the reply is flagged `usage_estimated`.
 */
export function estimateTokens(text: string): number {
  return text.length === 0 ? 0 : Math.ceil(text.length / 4);
}
