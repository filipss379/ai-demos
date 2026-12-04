import { Column, Entity, PrimaryColumn } from 'typeorm';
import { numeric } from './numeric.js';

const bigint = { to: (v: number) => v, from: (v: string) => Number(v) };

abstract class MonthlyUsage {
  @PrimaryColumn({ name: 'team_id', type: 'uuid' })
  teamId: string;

  /** First day of the (UTC) month, `YYYY-MM-DD`. */
  @PrimaryColumn({ type: 'date' })
  month: string;

  @Column({ type: 'int' })
  requests: number;

  @Column({ name: 'input_tokens', type: 'bigint', transformer: bigint })
  inputTokens: number;

  @Column({ name: 'cached_input_tokens', type: 'bigint', transformer: bigint })
  cachedInputTokens: number;

  @Column({
    name: 'cache_write_input_tokens',
    type: 'bigint',
    transformer: bigint,
  })
  cacheWriteInputTokens: number;

  @Column({ name: 'output_tokens', type: 'bigint', transformer: bigint })
  outputTokens: number;

  @Column({ name: 'total_tokens', type: 'bigint', transformer: bigint })
  totalTokens: number;

  @Column({
    name: 'cost_usd',
    type: 'numeric',
    precision: 18,
    scale: 6,
    transformer: numeric,
  })
  costUsd: number;

  @Column({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

/** Priced usage of a team in a month. */
@Entity('ai_team_monthly_usage')
export class AiTeamMonthlyUsage extends MonthlyUsage {}

/** Priced usage of a user in a team in a month. */
@Entity('ai_user_monthly_usage')
export class AiUserMonthlyUsage extends MonthlyUsage {
  @PrimaryColumn({ name: 'user_id', type: 'uuid' })
  userId: string;
}
