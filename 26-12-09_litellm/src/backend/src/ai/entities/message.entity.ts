import {
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  type Relation,
} from 'typeorm';
import { AiConversation } from './conversation.entity.js';

export type MessageRole = 'user' | 'assistant';
export type MessageStatus =
  'in_progress' | 'completed' | 'failed' | 'cancelled';

/**
 * A message of the user or the assistant. The assistant reply is saved as `in_progress` once LiteLLM accepted the call
 * and finished with the usage LiteLLM reported (OpenAI shape for every provider: `inputTokens` includes
 * `cachedInputTokens`). The tokens here are for display only: spend, budgets and billing are LiteLLM's (its spend logs,
 * found by `litellmCallId`).
 */
@Entity('ai_messages')
export class AiMessage {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'conversation_id', type: 'uuid' })
  conversationId: string;

  @ManyToOne(() => AiConversation, (conversation) => conversation.messages, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'conversation_id' })
  conversation?: Relation<AiConversation>;

  @Column({ name: 'team_id', type: 'uuid' })
  teamId: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @Column({ type: 'varchar', length: 20 })
  role: MessageRole;

  @Column({ type: 'varchar', length: 20 })
  status: MessageStatus;

  @Column({ type: 'text' })
  content: string;

  @Column({ type: 'varchar', length: 500, nullable: true })
  error: string | null;

  /** The model asked for (LiteLLM model name), assistant replies. */
  @Column({ name: 'model_id', type: 'varchar', length: 200, nullable: true })
  modelId: string | null;

  /** The model that answered: differs from `modelId` when LiteLLM fell back to another model. */
  @Column({
    name: 'served_model',
    type: 'varchar',
    length: 200,
    nullable: true,
  })
  servedModel: string | null;

  /** LiteLLM's id of the call (x-litellm-call-id): the row of this reply in LiteLLM's spend logs. */
  @Column({
    name: 'litellm_call_id',
    type: 'varchar',
    length: 200,
    nullable: true,
  })
  litellmCallId: string | null;

  @Column({ name: 'input_tokens', type: 'int', default: 0 })
  inputTokens: number;

  @Column({ name: 'cached_input_tokens', type: 'int', default: 0 })
  cachedInputTokens: number;

  @Column({ name: 'cache_write_input_tokens', type: 'int', default: 0 })
  cacheWriteInputTokens: number;

  @Column({ name: 'output_tokens', type: 'int', default: 0 })
  outputTokens: number;

  @Column({ name: 'total_tokens', type: 'int', default: 0 })
  totalTokens: number;

  /** The stream ended (cancelled, failed) before LiteLLM reported the usage: the token counts are unknown (0). */
  @Column({ name: 'usage_missing', type: 'boolean', default: false })
  usageMissing: boolean;

  /** Set from the Clock (not by the database), like every time in the app; the default covers seeds. */
  @Column({ name: 'created_at', type: 'timestamptz', default: () => 'now()' })
  createdAt: Date;

  @Column({ name: 'first_token_at', type: 'timestamptz', nullable: true })
  firstTokenAt: Date | null;

  @Column({ name: 'completed_at', type: 'timestamptz', nullable: true })
  completedAt: Date | null;
}
