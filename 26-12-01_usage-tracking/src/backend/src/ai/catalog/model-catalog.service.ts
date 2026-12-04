import { Injectable } from '@nestjs/common';
import { Clock } from '../../common/clock/index.js';
import { InjectEntityManager } from '@nestjs/typeorm';
import { EntityManager } from 'typeorm';
import { AiModel } from '../entities/index.js';
import { ProviderRegistry } from '../providers/provider-registry.js';

/**
 * The models a team can use now: valid (valid_from <= now < valid_to, now from the Clock), priced, of a provider with an API key, and
 * allowed for the team. Ordered by sort order: the first is the default.
 */
@Injectable()
export class ModelCatalogService {
  constructor(
    @InjectEntityManager() private readonly db: EntityManager,
    private readonly providers: ProviderRegistry,
    private readonly clock: Clock,
  ) {}

  async forTeam(
    teamId: string,
    now: Date = this.clock.now(),
    db: EntityManager = this.db,
  ): Promise<AiModel[]> {
    const models = await db
      .createQueryBuilder(AiModel, 'model')
      .innerJoinAndSelect('model.price', 'price')
      .innerJoin(
        'ai_team_models',
        'team_model',
        'team_model.model_id = model.id AND team_model.team_id = :teamId',
        {
          teamId,
        },
      )
      .where(
        'model.valid_from <= :now AND (model.valid_to IS NULL OR model.valid_to > :now)',
        { now },
      )
      .orderBy('model.sort_order', 'ASC')
      .addOrderBy('model.display_name', 'ASC')
      .getMany();
    return models.filter((m) => this.providers.configured(m.provider));
  }
}
