import { setTimeout as sleep } from 'node:timers/promises';
import type { ProviderName } from '../entities/index.js';
import type {
  ChatProvider,
  ChatRequest,
  ProviderEvent,
} from './chat-provider.js';
import { estimateTokens } from '../usage/estimate.js';

/**
 * Stands in for a provider when `AI_FAKE_PROVIDERS=true` (no API keys needed): streams a canned reply word by word and
 * reports usage the way Anthropic does (input at the start, output at the end), so partial usage can be tried too.
 */
export class FakeProvider implements ChatProvider {
  constructor(
    readonly name: ProviderName,
    private readonly delayMs = 40,
  ) {}

  isConfigured(): boolean {
    return true;
  }

  async *stream(
    request: ChatRequest,
    signal: AbortSignal,
  ): AsyncIterable<ProviderEvent> {
    const last = request.messages.at(-1)?.content ?? '';
    const input = estimateTokens(
      request.system + request.messages.map((m) => m.content).join('\n'),
    );
    yield { type: 'started', responseId: `fake_${crypto.randomUUID()}` };
    yield { type: 'usage', usage: { inputTokens: input } };

    const reply =
      `This is a **fake ${this.name}** reply from \`${request.model}\` (AI_FAKE_PROVIDERS=true). ` +
      `You wrote ${last.length} characters. ` +
      'Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore ' +
      'magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo.';
    let sent = '';
    for (const word of reply.split(/(?<= )/)) {
      await sleep(this.delayMs, undefined, { signal });
      sent += word;
      yield { type: 'delta', text: word };
    }
    yield {
      type: 'usage',
      usage: { inputTokens: input, outputTokens: estimateTokens(sent) },
    };
    yield { type: 'done', stopReason: 'end' };
  }
}
