import { Column, Entity, PrimaryColumn } from 'typeorm';

/** A model not to be called until `until` (provider rate limit); see ModelCooldownService. */
@Entity('ai_model_cooldowns')
export class AiModelCooldown {
  @PrimaryColumn({ name: 'model_id', type: 'uuid' })
  modelId: string;

  @Column({ type: 'timestamptz' })
  until: Date;

  @Column({ type: 'varchar', length: 32 })
  reason: string;

  @Column({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
