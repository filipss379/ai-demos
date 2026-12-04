import { Column, Entity, PrimaryColumn } from 'typeorm';
import { numeric } from './numeric.js';

/** Limits of one team. No row, or no monthly limit, blocks the team; null rate limits fall back to the configured defaults. */
@Entity('ai_team_settings')
export class AiTeamSettings {
  @PrimaryColumn({ name: 'team_id', type: 'uuid' })
  teamId: string;

  @Column({
    name: 'monthly_limit_usd',
    type: 'numeric',
    precision: 18,
    scale: 6,
    nullable: true,
    transformer: numeric,
  })
  monthlyLimitUsd: number | null;

  /** Messages per minute of the whole team. */
  @Column({ name: 'team_rpm', type: 'int', nullable: true })
  teamRpm: number | null;

  /** Tokens per minute of the whole team. */
  @Column({ name: 'team_tpm', type: 'int', nullable: true })
  teamTpm: number | null;

  /** Messages per minute of each user of the team. */
  @Column({ name: 'user_rpm', type: 'int', nullable: true })
  userRpm: number | null;

  /** Tokens per minute of each user of the team. */
  @Column({ name: 'user_tpm', type: 'int', nullable: true })
  userTpm: number | null;

  /** Set from the Clock (not by the database), like every time in the app; the default covers seeds. */
  @Column({ name: 'updated_at', type: 'timestamptz', default: () => 'now()' })
  updatedAt: Date;
}
