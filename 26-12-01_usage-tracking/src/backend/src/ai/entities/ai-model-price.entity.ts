import {
  Column,
  Entity,
  JoinColumn,
  OneToOne,
  PrimaryColumn,
  type Relation,
} from 'typeorm';
import { AiModel } from './ai-model.entity.js';
import { numeric } from './numeric.js';

/** The one price of a model, USD per 1M tokens. No history: a change affects only replies priced after it. */
@Entity('ai_model_prices')
export class AiModelPrice {
  @PrimaryColumn({ name: 'model_id', type: 'uuid' })
  modelId: string;

  @OneToOne(() => AiModel, (model) => model.price, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'model_id' })
  model?: Relation<AiModel>;

  @Column({
    name: 'input_per_million_usd',
    type: 'numeric',
    precision: 18,
    scale: 6,
    transformer: numeric,
  })
  inputPerMillionUsd: number;

  @Column({
    name: 'cached_input_per_million_usd',
    type: 'numeric',
    precision: 18,
    scale: 6,
    transformer: numeric,
  })
  cachedInputPerMillionUsd: number;

  /** Null: cache writes are priced as ordinary input. */
  @Column({
    name: 'cache_write_per_million_usd',
    type: 'numeric',
    precision: 18,
    scale: 6,
    nullable: true,
    transformer: numeric,
  })
  cacheWritePerMillionUsd: number | null;

  @Column({
    name: 'output_per_million_usd',
    type: 'numeric',
    precision: 18,
    scale: 6,
    transformer: numeric,
  })
  outputPerMillionUsd: number;

  /** Set from the Clock (not by the database), like every time in the app; the default covers seeds. */
  @Column({ name: 'updated_at', type: 'timestamptz', default: () => 'now()' })
  updatedAt: Date;
}
