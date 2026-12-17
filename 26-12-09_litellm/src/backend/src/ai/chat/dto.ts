import {
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import type { AiConversation, AiMessage } from '../entities/index.js';
import type { ChatModel } from '../litellm/litellm-chat.service.js';

export class SendMessageDto {
  /** Continues this conversation; a new one is started when empty. */
  @IsOptional()
  @IsUUID()
  conversationId?: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(8000)
  content: string;

  /** A LiteLLM model name from GET /api/chat/models; empty = the team's default (first) model. */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  modelId?: string;
}

export const toModelDto = (model: ChatModel) => ({
  id: model.name,
  provider: model.provider,
  name: model.name,
  displayName: model.name,
});

export const toMessageDto = (message: AiMessage) => ({
  id: message.id,
  role: message.role,
  status: message.status,
  content: message.content,
  error: message.error,
  modelId: message.modelId,
  servedModel: message.servedModel,
  tokens: {
    input: message.inputTokens,
    cachedInput: message.cachedInputTokens,
    cacheWriteInput: message.cacheWriteInputTokens,
    output: message.outputTokens,
    total: message.totalTokens,
    missing: message.usageMissing,
  },
  createdAt: message.createdAt,
  firstTokenAt: message.firstTokenAt,
  completedAt: message.completedAt,
});

export type MessageDto = ReturnType<typeof toMessageDto>;

export const toConversationListItemDto = (conversation: AiConversation) => ({
  id: conversation.id,
  title: conversation.title,
  createdAt: conversation.createdAt,
  updatedAt: conversation.updatedAt,
});
