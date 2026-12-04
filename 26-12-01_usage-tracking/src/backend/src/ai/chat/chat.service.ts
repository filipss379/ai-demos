import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Clock } from '../../common/clock/index.js';
import { InjectEntityManager } from '@nestjs/typeorm';
import { EntityManager } from 'typeorm';
import type { RetryAfter } from '../../common/http-error.filter.js';
import type { RequestIdentity } from '../../common/identity/index.js';
import { ModelCatalogService } from '../catalog/model-catalog.service.js';
import {
  AiConversation,
  AiMessage,
  AiTeamSettings,
} from '../entities/index.js';
import { ModelCooldownService } from '../limits/model-cooldown.service.js';
import { RateLimitService } from '../limits/rate-limit.service.js';
import type { ChatTurn } from '../providers/chat-provider.js';
import { ProviderRegistry } from '../providers/provider-registry.js';
import { SpendingService } from '../usage/spending.service.js';
import type { SendMessageDto } from './dto.js';
import { ReplyRunnerService, type ReplyJob } from './reply-runner.service.js';

/** 429; the global HttpErrorFilter turns `retryAfterSeconds` into the Retry-After header. */
export class RateLimitedException extends HttpException implements RetryAfter {
  constructor(
    readonly retryAfterSeconds: number,
    body: object,
  ) {
    super(body, HttpStatus.TOO_MANY_REQUESTS);
  }
}

/** 503: the provider asked us to stop calling the model for a while; the filter sets Retry-After. */
export class ProviderBusyException extends HttpException implements RetryAfter {
  constructor(
    readonly retryAfterSeconds: number,
    body: object,
  ) {
    super(body, HttpStatus.SERVICE_UNAVAILABLE);
  }
}

/**
 * Sending a message. Everything that can reject it is checked BEFORE anything is saved or any model is called, under the
 * team's advisory lock (so concurrent messages of a team are counted one at a time, across instances):
 * rate limits (RPM/TPM per user and per team), the monthly spending limit, the model (and whether the provider asked
 * us to pause it). Then the user message and an
 * in-progress assistant reply are saved, and the reply is generated in the background.
 */
@Injectable()
export class ChatService {
  constructor(
    @InjectEntityManager() private readonly db: EntityManager,
    private readonly catalog: ModelCatalogService,
    private readonly providers: ProviderRegistry,
    private readonly rateLimits: RateLimitService,
    private readonly spending: SpendingService,
    private readonly runner: ReplyRunnerService,
    private readonly cooldowns: ModelCooldownService,
    private readonly clock: Clock,
  ) {}

  async send(identity: RequestIdentity, dto: SendMessageDto) {
    const { tenantId: teamId, userId } = identity;
    const content = dto.content.trim();
    if (!content)
      throw new BadRequestException({
        code: 'message_empty',
        message: 'The message is empty.',
      });

    const job = await this.db.transaction(
      async (
        db,
      ): Promise<
        ReplyJob & { conversation: AiConversation; userMessage: AiMessage }
      > => {
        await db.query(
          `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`,
          [`ai-team:${teamId}`],
        );
        // One reading for the whole decision: limits, budget, model validity and the new rows' timestamps.
        const now = this.clock.now();

        const settings = await db.findOneBy(AiTeamSettings, { teamId });
        const limit = await this.rateLimits.check(
          teamId,
          userId,
          this.rateLimits.effectiveLimits(settings),
          now,
          db,
        );
        if (!limit.ok) {
          throw new RateLimitedException(limit.retryAfterSeconds, {
            code: 'rate_limited',
            message: `Rate limit reached (${limit.limit}: ${limit.used}/${limit.max} per minute). Try again in ${limit.retryAfterSeconds}s.`,
            limit: limit.limit,
            retryAfterSeconds: limit.retryAfterSeconds,
          });
        }

        const spending = await this.spending.check(teamId, now, db);
        if (!spending.ok) {
          const messages = {
            spending_limit_missing: 'Your team has no monthly AI budget.',
            spending_limit_exceeded:
              'Your team has used its monthly AI budget.',
            price_missing:
              'AI usage cannot be priced right now (a model has no price).',
          };
          throw new ForbiddenException({
            code: spending.code,
            message: messages[spending.code],
          });
        }

        const models = await this.catalog.forTeam(teamId, now, db);
        if (models.length === 0) {
          throw new BadRequestException({
            code: 'no_model_available',
            message: 'No AI model is available for your team.',
          });
        }
        const model = dto.modelId
          ? models.find((m) => m.id === dto.modelId)
          : models[0];
        if (!model) {
          throw new BadRequestException({
            code: 'model_unavailable',
            message: 'The selected model is not available.',
          });
        }
        const provider = this.providers.configured(model.provider)!;
        const busy = await this.cooldowns.retryAfterSeconds(model.id, now, db);
        if (busy) {
          throw new ProviderBusyException(busy, {
            code: 'provider_busy',
            message: `${model.displayName} is busy at the provider (rate limit). Try again in ${busy}s or pick another model.`,
            retryAfterSeconds: busy,
          });
        }

        let conversation: AiConversation;
        let history: AiMessage[] = [];
        if (dto.conversationId) {
          const found = await db.findOneBy(AiConversation, {
            id: dto.conversationId,
            teamId,
            userId,
          });
          if (!found)
            throw new NotFoundException({
              code: 'conversation_not_found',
              message: 'Conversation not found.',
            });
          conversation = found;
          history = await db.find(AiMessage, {
            where: { conversationId: conversation.id, status: 'completed' },
            order: MESSAGE_ORDER,
          });
          conversation.updatedAt = now;
          await db.save(conversation);
        } else {
          conversation = await db.save(
            db.create(AiConversation, {
              teamId,
              userId,
              title: AiConversation.titleFrom(content),
              createdAt: now,
              updatedAt: now,
            }),
          );
        }

        const userMessage = await db.save(
          db.create(AiMessage, {
            conversationId: conversation.id,
            teamId,
            userId,
            role: 'user',
            status: 'completed',
            content,
            createdAt: now,
            completedAt: now,
          }),
        );
        const reply = await db.save(
          db.create(AiMessage, {
            conversationId: conversation.id,
            teamId,
            userId,
            role: 'assistant',
            status: 'in_progress',
            content: '',
            modelId: model.id,
            createdAt: now,
          }),
        );

        return {
          conversation,
          userMessage,
          reply,
          model,
          provider,
          history: toTurns([...history, userMessage]),
        };
      },
    );

    // Generation starts only after the transaction committed: the in-progress reply exists for everyone else.
    const events = this.runner.start(job);
    return {
      conversation: job.conversation,
      userMessage: job.userMessage,
      reply: job.reply,
      model: job.model,
      events,
    };
  }

  async cancel(identity: RequestIdentity, messageId: string): Promise<void> {
    const reply = await this.db.findOneBy(AiMessage, {
      id: messageId,
      teamId: identity.tenantId,
      userId: identity.userId,
      role: 'assistant',
    });
    if (!reply)
      throw new NotFoundException({
        code: 'message_not_found',
        message: 'Message not found.',
      });
    if (reply.status !== 'in_progress' || !this.runner.cancel(reply.id)) {
      throw new BadRequestException({
        code: 'not_in_progress',
        message: 'The reply is not being generated.',
      });
    }
  }
}

/**
 * A message and its reply are saved in one transaction with the same timestamp: on a tie the user message comes first
 * ('user' > 'assistant').
 */
export const MESSAGE_ORDER = { createdAt: 'ASC', role: 'DESC' } as const;

/** Completed messages as model turns; consecutive turns of one role (e.g. after a failed reply) are merged. */
function toTurns(messages: AiMessage[]): ChatTurn[] {
  const turns: ChatTurn[] = [];
  for (const { role, content } of messages) {
    if (!content) continue;
    const last = turns.at(-1);
    if (last?.role === role) last.content += `\n\n${content}`;
    else turns.push({ role, content });
  }
  return turns;
}
