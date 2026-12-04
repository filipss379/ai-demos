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
 * A message of the user or the assistant. The assistant reply is saved as `in_progress` before the model is called and
 * finished with the usage the provider reported, also when it fails or is cancelled (partial usage). Token counts have
 * one shape for every provider: `inputTokens` includes `cachedInputTokens` (read from the prompt cache) and
 * `cacheWriteInputTokens` (written to it).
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

  /** The catalog model that answered (assistant replies). */
  @Column({ name: 'model_id', type: 'uuid', nullable: true })
  modelId: string | null;

  /** The provider's id of the response, to match it with the provider's logs. */
  @Column({
    name: 'provider_response_id',
    type: 'varchar',
    length: 200,
    nullable: true,
  })
  providerResponseId: string | null;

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

  /** Part of the usage was estimated: the stream ended before the provider reported it. */
  @Column({ name: 'usage_estimated', type: 'boolean', default: false })
  usageEstimated: boolean;

  /** Set from the Clock (not by the database), like every time in the app; the default covers seeds. */
  @Column({ name: 'created_at', type: 'timestamptz', default: () => 'now()' })
  createdAt: Date;

  @Column({ name: 'first_token_at', type: 'timestamptz', nullable: true })
  firstTokenAt: Date | null;

  @Column({ name: 'completed_at', type: 'timestamptz', nullable: true })
  completedAt: Date | null;

  /** Set by the cost job once the reply is priced (ai_usage_records). */
  @Column({ name: 'usage_processed_at', type: 'timestamptz', nullable: true })
  usageProcessedAt: Date | null;
}
