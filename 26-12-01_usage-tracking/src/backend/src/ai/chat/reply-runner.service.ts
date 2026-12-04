import { Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import { Clock } from '../../common/clock/index.js';
import { InjectEntityManager } from '@nestjs/typeorm';
import { EntityManager } from 'typeorm';
import { AiConfig } from '../ai.config.js';
import { ModelCooldownService } from '../limits/model-cooldown.service.js';
import {
  ProviderQuotaExceededError,
  ProviderRateLimitedError,
} from '../providers/provider-errors.js';
import {
  AiConversation,
  AiMessage,
  type AiModel,
  type MessageStatus,
} from '../entities/index.js';
import {
  type ChatProvider,
  type ChatTurn,
  type TokenUsage,
  totalTokens,
} from '../providers/chat-provider.js';
import { estimateTokens } from '../usage/estimate.js';
import { AsyncQueue } from './async-queue.js';
import { type MessageDto, toMessageDto } from './dto.js';

export type ReplyEvent =
  | { event: 'delta'; data: { text: string } }
  | { event: 'done'; data: MessageDto };

export interface ReplyJob {
  reply: AiMessage;
  model: AiModel;
  provider: ChatProvider;
  history: ChatTurn[];
}

type StopCause = 'cancelled' | 'timeout' | 'shutdown';

/**
 * Generates assistant replies in the background, independently of the HTTP request that asked for one: the request only
 * reads the reply's events. When the client goes away the reply is still generated and saved with its usage, because the
 * provider bills it anyway. A reply stops early only when the user cancels it, it times out or the API shuts down; it
 * is then saved with what was generated and the usage reported so far, plus an estimate of what was not reported.
 * Cancelling works on the instance that generates the reply (in-memory registry).
 */
@Injectable()
export class ReplyRunnerService implements OnApplicationShutdown {
  private readonly logger = new Logger(ReplyRunnerService.name);
  private readonly running = new Map<
    string,
    { controller: AbortController; done: Promise<void> }
  >();

  constructor(
    @InjectEntityManager() private readonly db: EntityManager,
    private readonly config: AiConfig,
    private readonly clock: Clock,
    private readonly cooldowns: ModelCooldownService,
  ) {}

  start(job: ReplyJob): AsyncQueue<ReplyEvent> {
    const events = new AsyncQueue<ReplyEvent>();
    const controller = new AbortController();
    const done = this.run(job, controller, events).finally(() => {
      this.running.delete(job.reply.id);
      events.close();
    });
    this.running.set(job.reply.id, { controller, done });
    return events;
  }

  /** False when the reply is not being generated on this instance. */
  cancel(replyId: string): boolean {
    const entry = this.running.get(replyId);
    if (!entry) return false;
    entry.controller.abort('cancelled' satisfies StopCause);
    return true;
  }

  async onApplicationShutdown() {
    for (const { controller } of this.running.values())
      controller.abort('shutdown' satisfies StopCause);
    await Promise.allSettled([...this.running.values()].map((r) => r.done));
  }

  private async run(
    job: ReplyJob,
    controller: AbortController,
    events: AsyncQueue<ReplyEvent>,
  ) {
    const { reply, model, provider, history } = job;
    const timeout = setTimeout(
      () => controller.abort('timeout' satisfies StopCause),
      this.config.replyTimeoutMs,
    );
    const system = this.config.systemPrompt;

    let content = '';
    let usage: Partial<TokenUsage> = {};
    let started = false;
    let finalUsage = false;
    let stopReason: string | undefined;
    let error: unknown;
    try {
      const stream = provider.stream(
        {
          model: model.name,
          system,
          messages: history,
          maxOutputTokens: this.config.maxOutputTokens,
          cacheKey: reply.conversationId,
        },
        controller.signal,
      );
      for await (const event of stream) {
        switch (event.type) {
          case 'started':
            started = true;
            reply.providerResponseId = event.responseId;
            break;
          case 'delta':
            reply.firstTokenAt ??= this.clock.now();
            content += event.text;
            events.push({ event: 'delta', data: { text: event.text } });
            break;
          case 'usage':
            usage = { ...usage, ...event.usage };
            break;
          case 'done':
            finalUsage = true;
            stopReason = event.stopReason;
            break;
        }
      }
      if (!finalUsage)
        throw new Error('The stream ended without a final event');
    } catch (caught) {
      error = caught;
    } finally {
      clearTimeout(timeout);
    }

    const cause = controller.signal.aborted
      ? (controller.signal.reason as StopCause)
      : undefined;
    let status: MessageStatus = 'completed';
    let message: string | null = null;
    if (error !== undefined) {
      status = cause === 'cancelled' ? 'cancelled' : 'failed';
      message =
        cause === 'cancelled'
          ? 'Cancelled by the user.'
          : cause === 'timeout'
            ? 'The reply took too long and was stopped.'
            : cause === 'shutdown'
              ? 'The server stopped while generating the reply.'
              : 'The model call failed.';
      if (!cause && error instanceof ProviderRateLimitedError) {
        // Pushback that outlasted the SDK's retries: no one calls this model until the provider's Retry-After.
        const seconds = error.retryAfterSeconds;
        message = `${model.displayName} is busy at the provider (rate limit). Try again in ${seconds}s.`;
        this.logger.warn(
          `Reply ${reply.id}: ${model.provider}/${model.name} rate-limited, cooling down for ${seconds}s`,
        );
        await this.cooldowns
          .coolDown(model.id, seconds, 'rate_limited')
          .catch((e: unknown) =>
            this.logger.error(
              `Cooldown of model ${model.id} not recorded`,
              e as Error,
            ),
          );
      } else if (!cause && error instanceof ProviderQuotaExceededError) {
        // Billing, not load: waiting doesn't help, so no cooldown; every call fails fast at the provider until fixed.
        message =
          'The AI provider account has no quota left. Ask an administrator to check its billing.';
        this.logger.error(
          `Reply ${reply.id}: ${model.provider} quota exhausted`,
          error,
        );
      } else if (!cause) {
        this.logger.error(
          `Reply ${reply.id} (${model.provider}/${model.name}) failed`,
          error as Error,
        );
      }
    } else if (stopReason === 'refusal') {
      status = 'failed';
      message = 'The model declined to answer.';
    } else if (stopReason === 'max_tokens') {
      message = 'The reply hit the output token limit.';
    }

    // Partial usage: what the provider reported, and an estimate of what it would have reported. Only once it accepted
    // the request (`started`): a request rejected up front is not billed.
    let estimated = false;
    const final: TokenUsage = {
      inputTokens: usage.inputTokens ?? 0,
      cachedInputTokens: usage.cachedInputTokens ?? 0,
      cacheWriteInputTokens: usage.cacheWriteInputTokens ?? 0,
      outputTokens: usage.outputTokens ?? 0,
    };
    if (started && !finalUsage) {
      if (!usage.inputTokens) {
        final.inputTokens = estimateTokens(
          system + history.map((t) => t.content).join('\n'),
        );
        estimated = true;
      }
      const outputEstimate = estimateTokens(content);
      if (outputEstimate > final.outputTokens) {
        final.outputTokens = outputEstimate;
        estimated = true;
      }
    }

    reply.status = status;
    reply.content = content;
    reply.error = message;
    reply.inputTokens = final.inputTokens;
    reply.cachedInputTokens = final.cachedInputTokens;
    reply.cacheWriteInputTokens = final.cacheWriteInputTokens;
    reply.outputTokens = final.outputTokens;
    reply.totalTokens = totalTokens(final);
    reply.usageEstimated = estimated;
    reply.completedAt = this.clock.now();
    try {
      await this.db.transaction(async (db) => {
        await db.save(AiMessage, reply);
        await db.update(
          AiConversation,
          { id: reply.conversationId },
          { updatedAt: reply.completedAt! },
        );
      });
    } catch (saveError) {
      this.logger.error(`Could not save reply ${reply.id}`, saveError as Error);
    }
    events.push({ event: 'done', data: toMessageDto(reply) });
  }
}
