import { Injectable } from '@nestjs/common';
import OpenAI from 'openai';
import type {
  ChatCompletionChunk,
  ChatCompletionMessageParam,
} from 'openai/resources/chat/completions';
import { AiConfig } from '../ai.config.js';

export interface ChatModel {
  name: string;
  provider: string;
}

export interface StartedStream {
  chunks: AsyncIterable<ChatCompletionChunk>;
  /** x-litellm-call-id: the call's row in LiteLLM's spend logs */
  callId: string | null;
  /** x-litellm-model-group: the model that answers (after a fallback, not the one asked for) */
  servedModel: string | null;
}

/**
 * Model calls through LiteLLM's OpenAI-compatible API, with the tenant's service-account key; the user goes in `user`. Every provider (OpenAI,
 * Anthropic, ...) looks the same here: one SDK, one request and stream shape, one usage shape.
 */
@Injectable()
export class LiteLlmChatService {
  private readonly clients = new Map<string, OpenAI>();

  constructor(private readonly config: AiConfig) {}

  /** The models the key may use (its team's), in LiteLLM's order. */
  async models(key: string): Promise<ChatModel[]> {
    const res = await fetch(`${this.config.litellmUrl}/model_group/info`, {
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      throw OpenAI.APIError.generate(
        res.status,
        (await res.json().catch(() => undefined)) as object | undefined,
        undefined,
        res.headers,
      );
    }
    const { data } = (await res.json()) as {
      data: { model_group: string; providers?: string[]; mode?: string }[];
    };
    return data
      .filter((m) => !m.mode || m.mode === 'chat')
      .map((m) => ({ name: m.model_group, provider: m.providers?.[0] ?? '' }));
  }

  /**
   * Starts a streamed completion. Resolves once LiteLLM accepted the call (its budget, rate limit and model checks
   * passed) and the response headers arrived; rejects with the SDK's APIError otherwise.
   */
  async stream(
    key: string,
    request: {
      model: string;
      messages: ChatCompletionMessageParam[];
      maxOutputTokens: number;
      /**
       * Sent as `user`: LiteLLM's end user of the call. It applies the user's RPM/TPM limits and records spend per user,
       * keyed by this id alone across all teams, so it must be unique system-wide (a UUID here).
       */
      userId: string;
      /** Sent as the `tenant:<id>` tag (Usage → Tag Usage) */
      teamId: string;
      conversationId: string | undefined;
    },
    signal: AbortSignal,
  ): Promise<StartedStream> {
    const { data, response } = await this.client(key)
      .chat.completions.create(
        {
          model: request.model,
          messages: request.messages,
          max_tokens: request.maxOutputTokens,
          stream: true,
          stream_options: { include_usage: true },
          user: request.userId,
        },
        {
          signal,
          // Retries, timeouts and fallbacks are LiteLLM's job (router_settings in its config)
          maxRetries: 0,
          headers: {
            // Spend per tag in LiteLLM (Usage → Tag Usage): which feature and which tenant spent it
            'x-litellm-tags': `chat,tenant:${request.teamId}`,
            ...(request.conversationId
              ? { 'x-litellm-session-id': request.conversationId }
              : {}),
          },
        },
      )
      .withResponse();
    return {
      chunks: data,
      callId: response.headers.get('x-litellm-call-id'),
      servedModel: response.headers.get('x-litellm-model-group'),
    };
  }

  private client(key: string): OpenAI {
    let client = this.clients.get(key);
    if (!client) {
      client = new OpenAI({
        apiKey: key,
        baseURL: `${this.config.litellmUrl}/v1`,
        timeout: this.config.replyTimeoutMs,
      });
      this.clients.set(key, client);
    }
    return client;
  }
}
