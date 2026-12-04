import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { Clock } from '../../common/clock/index.js';
import { InjectEntityManager } from '@nestjs/typeorm';
import { EntityManager } from 'typeorm';
import {
  CurrentIdentity,
  type RequestIdentity,
} from '../../common/identity/index.js';
import { ModelCatalogService } from '../catalog/model-catalog.service.js';
import { AiConversation, AiMessage } from '../entities/index.js';
import { monthOf, monthStart } from '../usage/month.js';
import { SpendingService } from '../usage/spending.service.js';
import { ChatService, MESSAGE_ORDER } from './chat.service.js';
import {
  SendMessageDto,
  toConversationListItemDto,
  toMessageDto,
  toModelDto,
} from './dto.js';

/** The chat of the caller (X-User-Id) in their team (X-Tenant-Id); only the caller's own conversations. */
@Controller('chat')
export class ChatController {
  constructor(
    @InjectEntityManager() private readonly db: EntityManager,
    private readonly chat: ChatService,
    private readonly catalog: ModelCatalogService,
    private readonly spending: SpendingService,
    private readonly clock: Clock,
  ) {}

  /** The models the caller can pick, the default first. */
  @Get('models')
  async models(@CurrentIdentity() identity: RequestIdentity) {
    return (
      await this.catalog.forTeam(identity.tenantId, this.clock.now())
    ).map(toModelDto);
  }

  @Get('conversations')
  async conversations(
    @CurrentIdentity() { tenantId, userId }: RequestIdentity,
    @Query('take') take = '50',
  ) {
    const conversations = await this.db.find(AiConversation, {
      where: { teamId: tenantId, userId },
      order: { updatedAt: 'DESC' },
      take: Math.min(Math.max(Number(take) || 50, 1), 100),
    });
    return conversations.map(toConversationListItemDto);
  }

  @Get('conversations/:id')
  async conversation(
    @CurrentIdentity() { tenantId, userId }: RequestIdentity,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const conversation = await this.db.findOneBy(AiConversation, {
      id,
      teamId: tenantId,
      userId,
    });
    if (!conversation)
      throw new NotFoundException({
        code: 'conversation_not_found',
        message: 'Conversation not found.',
      });
    const messages = await this.db.find(AiMessage, {
      where: { conversationId: id },
      order: MESSAGE_ORDER,
    });
    return {
      ...toConversationListItemDto(conversation),
      messages: messages.map(toMessageDto),
    };
  }

  /**
   * The team's share of its monthly budget and the tokens used this month. Amounts in USD are deliberately not part of
   * the response: users see only the percentage.
   */
  @Get('usage')
  async usage(@CurrentIdentity() { tenantId, userId }: RequestIdentity) {
    const now = this.clock.now();
    const check = await this.spending.check(tenantId, now);
    const spent = 'spentUsd' in check ? check.spentUsd : undefined;
    const limit = 'limitUsd' in check ? check.limitUsd : undefined;
    const [tokens] = await this.db.query<{ team: string; user: string }[]>(
      `SELECT COALESCE(SUM(total_tokens), 0) AS team,
              COALESCE(SUM(total_tokens) FILTER (WHERE user_id = $2), 0) AS user
       FROM ai_messages WHERE team_id = $1 AND role = 'assistant' AND completed_at >= $3`,
      [tenantId, userId, monthStart(now)],
    );
    return {
      month: monthOf(now).slice(0, 7),
      hasLimit: check.ok || check.code !== 'spending_limit_missing',
      usedPercent:
        spent !== undefined && limit
          ? Math.min(100, Math.floor((spent / limit) * 100))
          : check.ok
            ? 0
            : 100,
      limitReached: !check.ok,
      tokens: { team: Number(tokens.team), user: Number(tokens.user) },
    };
  }

  /**
   * Sends a message and streams the reply as server-sent events: `conversation` once, `delta` any number of times,
   * then `done` with the saved reply (completed, failed or cancelled, with its token usage). Rejections (rate limit 429,
   * budget 403, invalid model 400, unknown conversation 404) are thrown before the first event, so they are plain JSON
   * errors from the exception filter. If the client goes away Nest stops this generator; only the streaming stops, the
   * reply is still generated and saved with its usage.
   */
  @Post('messages')
  @HttpCode(200)
  @Header('Content-Type', 'text/event-stream')
  @Header('Cache-Control', 'no-cache')
  @Header('X-Accel-Buffering', 'no')
  async *send(
    @CurrentIdentity() identity: RequestIdentity,
    @Body() dto: SendMessageDto,
  ) {
    const started = await this.chat.send(identity, dto);
    yield sse('conversation', {
      conversation: toConversationListItemDto(started.conversation),
      userMessage: toMessageDto(started.userMessage),
      reply: toMessageDto(started.reply),
      model: toModelDto(started.model),
    });
    for await (const { event, data } of started.events) yield sse(event, data);
  }

  /** Stops generating a reply; it is saved as cancelled with the partial text and its (partly estimated) usage. */
  @Post('messages/:id/cancel')
  @HttpCode(204)
  async cancel(
    @CurrentIdentity() identity: RequestIdentity,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.chat.cancel(identity, id);
  }
}

function sse(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}
