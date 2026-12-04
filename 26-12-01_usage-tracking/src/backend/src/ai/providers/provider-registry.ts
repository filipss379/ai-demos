import { Inject, Injectable } from '@nestjs/common';
import type { ProviderName } from '../entities/index.js';
import { CHAT_PROVIDERS, type ChatProvider } from './chat-provider.js';

@Injectable()
export class ProviderRegistry {
  constructor(
    @Inject(CHAT_PROVIDERS) private readonly providers: ChatProvider[],
  ) {}

  /** The provider when it is known and has its API key; models of other providers are never offered. */
  configured(name: ProviderName): ChatProvider | undefined {
    const provider = this.providers.find((p) => p.name === name);
    return provider?.isConfigured() ? provider : undefined;
  }
}
