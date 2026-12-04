import {
  Column,
  Entity,
  OneToOne,
  PrimaryGeneratedColumn,
  type Relation,
} from 'typeorm';
import { AiModelPrice } from './ai-model-price.entity.js';

export const PROVIDERS = ['openai', 'anthropic'] as const;
export type ProviderName = (typeof PROVIDERS)[number];

/** A model of the catalog. Offered while valid now, priced, its provider configured and the team allowed to use it. */
@Entity('ai_models')
export class AiModel {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 50 })
  provider: ProviderName;

  /** The model id at the provider, e.g. `gpt-6-luna`, `claude-haiku-5-5`. */
  @Column({ type: 'varchar', length: 100 })
  name: string;

  @Column({ name: 'display_name', type: 'varchar', length: 100 })
  displayName: string;

  /** The lowest is the default model. */
  @Column({ name: 'sort_order', type: 'int', default: 0 })
  sortOrder: number;

  @Column({ name: 'valid_from', type: 'timestamptz' })
  validFrom: Date;

  /** Planned retirement; null = no end date. */
  @Column({ name: 'valid_to', type: 'timestamptz', nullable: true })
  validTo: Date | null;

  /** Set from the Clock (not by the database), like every time in the app; the default covers seeds. */
  @Column({ name: 'created_at', type: 'timestamptz', default: () => 'now()' })
  createdAt: Date;

  @OneToOne(() => AiModelPrice, (price) => price.model)
  price?: Relation<AiModelPrice> | null;
}
