import { Column, Entity, PrimaryColumn } from 'typeorm';
import type { MessageStatus } from './message.entity.js';
import { numeric } from './numeric.js';

/** Cost of one reply, calculated once (the key is the message). */
@Entity('ai_usage_records')
export class AiUsageRecord {
  @PrimaryColumn({ name: 'message_id', type: 'uuid' })
  messageId: string;

  @Column({ name: 'conversation_id', type: 'uuid' })
  conversationId: string;

  @Column({ name: 'team_id', type: 'uuid' })
  teamId: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @Column({ name: 'model_id', type: 'uuid' })
  modelId: string;

  @Column({ type: 'varchar', length: 20 })
  status: MessageStatus;

  @Column({ name: 'input_tokens', type: 'int' })
  inputTokens: number;

  @Column({ name: 'cached_input_tokens', type: 'int' })
  cachedInputTokens: number;

  @Column({ name: 'cache_write_input_tokens', type: 'int' })
  cacheWriteInputTokens: number;

  @Column({ name: 'output_tokens', type: 'int' })
  outputTokens: number;

  @Column({ name: 'total_tokens', type: 'int' })
  totalTokens: number;

  @Column({ name: 'usage_estimated', type: 'boolean' })
  usageEstimated: boolean;

  @Column({
    name: 'cost_usd',
    type: 'numeric',
    precision: 18,
    scale: 6,
    transformer: numeric,
  })
  costUsd: number;

  /** First day of the (UTC) month, `YYYY-MM-DD`. */
  @Column({ type: 'date' })
  month: string;

  @Column({ name: 'occurred_at', type: 'timestamptz' })
  occurredAt: Date;

  @Column({ name: 'processed_at', type: 'timestamptz' })
  processedAt: Date;
}
