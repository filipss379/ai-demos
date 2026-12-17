import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectEntityManager } from '@nestjs/typeorm';
import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions';
import { EntityManager } from 'typeorm';
import { Clock } from '../../common/clock/index.js';
import type { RequestIdentity } from '../../common/identity/index.js';
import { AiConfig } from '../ai.config.js';
import { AiConversation, AiMessage } from '../entities/index.js';
import {
  type ChatModel,
  LiteLlmChatService,
  type StartedStream,
} from '../litellm/litellm-chat.service.js';
import { isInvalidKey, toHttpException } from '../litellm/litellm-errors.js';
import { TenantKeysService } from '../litellm/tenant-keys.service.js';
import type { SendMessageDto } from './dto.js';
import { ReplyRunnerService } from './reply-runner.service.js';

/**
 * Sending a message. The app checks nothing about money or limits: it calls LiteLLM with the tenant's key and the user's
 * id, and LiteLLM accepts or refuses the call (team budget, team and user RPM/TPM, model access) before anything is saved here. Only once it accepted are
 * the user message and the in-progress reply saved, and the reply is streamed in the background.
 */
@Injectable()
export class ChatService {
  constructor(
    @InjectEntityManager() private readonly db: EntityManager,
    private readonly keys: TenantKeysService,
    private readonly litellm: LiteLlmChatService,
    private readonly runner: ReplyRunnerService,
    private readonly config: AiConfig,
    private readonly clock: Clock,
  ) {}

  /** The models the user's team may use; the first is the default. */
  async models({ tenantId }: RequestIdentity): Promise<ChatModel[]> {
    return this.withKey(tenantId, (key) => this.litellm.models(key));
  }

  async send(identity: RequestIdentity, dto: SendMessageDto) {
    const { tenantId: teamId, userId } = identity;
    const content = dto.content.trim();
    if (!content)
      throw new BadRequestException({
        code: 'message_empty',
        message: 'The message is empty.',
      });

    let conversation: AiConversation | null = null;
    let history: AiMessage[] = [];
    if (dto.conversationId) {
      conversation = await this.db.findOneBy(AiConversation, {
        id: dto.conversationId,
        teamId,
        userId,
      });
      if (!conversation)
        throw new NotFoundException({
          code: 'conversation_not_found',
          message: 'Conversation not found.',
        });
      history = await this.db.find(AiMessage, {
        where: { conversationId: conversation.id, status: 'completed' },
        order: MESSAGE_ORDER,
      });
    }

    const controller = new AbortController();
    const { model, started } = await this.withKey(teamId, async (key) => {
      const model = dto.modelId ?? (await this.litellm.models(key))[0]?.name;
      if (!model)
        throw new BadRequestException({
          code: 'no_model_available',
          message: 'No AI model is available for your team.',
        });
      const started: StartedStream = await this.litellm.stream(
        key,
        {
          model,
          messages: [
            { role: 'system', content: this.config.systemPrompt },
            ...toTurns([...history, { role: 'user', content }]),
          ],
          maxOutputTokens: this.config.maxOutputTokens,
          userId,
          teamId,
          conversationId: conversation?.id,
        },
        controller.signal,
      );
      return { model, started };
    });

    // LiteLLM accepted the call: from here on it is billed, so the reply is saved whatever happens to the stream.
    const now = this.clock.now();
    let saved: {
      conversation: AiConversation;
      userMessage: AiMessage;
      reply: AiMessage;
    };
    try {
      saved = await this.db.transaction(async (db) => {
        let conv = conversation;
        if (conv) {
          conv.updatedAt = now;
          conv = await db.save(conv);
        } else {
          conv = await db.save(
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
            conversationId: conv.id,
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
            conversationId: conv.id,
            teamId,
            userId,
            role: 'assistant',
            status: 'in_progress',
            content: '',
            modelId: model,
            servedModel: started.servedModel,
            litellmCallId: started.callId,
            createdAt: now,
          }),
        );
        return { conversation: conv, userMessage, reply };
      });
    } catch (error) {
      controller.abort();
      throw error;
    }

    const events = this.runner.start({
      reply: saved.reply,
      chunks: started.chunks,
      controller,
    });
    return { ...saved, model, events };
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

  /**
   * Runs a LiteLLM call with the tenant's key and turns LiteLLM's refusals into the app's errors. A key that LiteLLM no
   * longer knows (deleted in the admin UI) is replaced once.
   */
  private async withKey<T>(
    teamId: string,
    call: (key: string) => Promise<T>,
  ): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const key = await this.keys.keyOf(teamId);
      try {
        return await call(key);
      } catch (error) {
        if (attempt === 0 && isInvalidKey(error)) {
          await this.keys.forget(teamId);
          continue;
        }
        if (error instanceof Error && 'getStatus' in error) throw error;
        throw toHttpException(error);
      }
    }
  }
}

/**
 * A message and its reply are saved in one transaction with the same timestamp: on a tie the user message comes first
 * ('user' > 'assistant').
 */
export const MESSAGE_ORDER = { createdAt: 'ASC', role: 'DESC' } as const;

/** Completed messages as model turns; consecutive turns of one role (e.g. after a failed reply) are merged. */
function toTurns(
  messages: Pick<AiMessage, 'role' | 'content'>[],
): ChatCompletionMessageParam[] {
  const turns: { role: 'user' | 'assistant'; content: string }[] = [];
  for (const { role, content } of messages) {
    if (!content) continue;
    const last = turns.at(-1);
    if (last?.role === role) last.content += `\n\n${content}`;
    else turns.push({ role, content });
  }
  return turns;
}
