import { Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import { InjectEntityManager } from '@nestjs/typeorm';
import type { ChatCompletionChunk } from 'openai/resources/chat/completions';
import { EntityManager } from 'typeorm';
import { Clock } from '../../common/clock/index.js';
import { AiConfig } from '../ai.config.js';
import {
  AiConversation,
  AiMessage,
  type MessageStatus,
} from '../entities/index.js';
import { AsyncQueue } from './async-queue.js';
import { type MessageDto, toMessageDto } from './dto.js';

export type ReplyEvent =
  | { event: 'delta'; data: { text: string } }
  | { event: 'done'; data: MessageDto };

export interface ReplyJob {
  reply: AiMessage;
  /** The stream LiteLLM already accepted */
  chunks: AsyncIterable<ChatCompletionChunk>;
  /** Aborts the stream (the request to LiteLLM) */
  controller: AbortController;
}

type StopCause = 'cancelled' | 'timeout' | 'shutdown';

/**
 * Reads a reply's stream in the background, independently of the HTTP request that asked for it, and saves it with the
 * usage LiteLLM reported in the last chunk. Spend is not computed here: LiteLLM records it for the call (also for one
 * cut short) in its spend logs. Cancelling works on the instance that reads the stream (in-memory registry).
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
  ) {}

  start(job: ReplyJob): AsyncQueue<ReplyEvent> {
    const events = new AsyncQueue<ReplyEvent>();
    const done = this.run(job, events).finally(() => {
      this.running.delete(job.reply.id);
      events.close();
    });
    this.running.set(job.reply.id, { controller: job.controller, done });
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
    { reply, chunks, controller }: ReplyJob,
    events: AsyncQueue<ReplyEvent>,
  ) {
    const timeout = setTimeout(
      () => controller.abort('timeout' satisfies StopCause),
      this.config.replyTimeoutMs,
    );

    let content = '';
    let usage: ChatCompletionChunk['usage'] | undefined;
    let finishReason: string | null = null;
    let error: unknown;
    try {
      for await (const chunk of chunks) {
        if (chunk.usage) usage = chunk.usage;
        const choice = chunk.choices[0];
        if (choice?.finish_reason) finishReason = choice.finish_reason;
        const text = choice?.delta?.content;
        if (text) {
          reply.firstTokenAt ??= this.clock.now();
          content += text;
          events.push({ event: 'delta', data: { text } });
        }
      }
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
      if (!cause)
        this.logger.error(
          `Reply ${reply.id} (${reply.modelId}) failed`,
          error as Error,
        );
    } else if (finishReason === 'content_filter') {
      status = 'failed';
      message = 'The model declined to answer.';
    } else if (finishReason === 'length') {
      message = 'The reply hit the output token limit.';
    }

    const details = usage as
      | (NonNullable<typeof usage> & { cache_creation_input_tokens?: number })
      | undefined;
    reply.status = status;
    reply.content = content;
    reply.error = message;
    reply.inputTokens = details?.prompt_tokens ?? 0;
    reply.cachedInputTokens =
      details?.prompt_tokens_details?.cached_tokens ?? 0;
    reply.cacheWriteInputTokens = details?.cache_creation_input_tokens ?? 0;
    reply.outputTokens = details?.completion_tokens ?? 0;
    reply.totalTokens = details?.total_tokens ?? 0;
    reply.usageMissing = !details;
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
