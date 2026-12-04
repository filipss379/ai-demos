import { Entity, PrimaryColumn } from 'typeorm';

/** A model the team is allowed to use; a team without rows has no models. */
@Entity('ai_team_models')
export class AiTeamModel {
  @PrimaryColumn({ name: 'team_id', type: 'uuid' })
  teamId: string;

  @PrimaryColumn({ name: 'model_id', type: 'uuid' })
  modelId: string;
}
