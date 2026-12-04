import {
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { Clock } from '../../common/clock/index.js';
import { InjectEntityManager } from '@nestjs/typeorm';
import { EntityManager, In } from 'typeorm';
import { Public } from '../../common/identity/index.js';
import {
  AiModel,
  AiModelPrice,
  AiTeamModel,
  AiTeamSettings,
  AiUserMonthlyUsage,
} from '../entities/index.js';
import { RateLimitService } from '../limits/rate-limit.service.js';
import { monthOf } from '../usage/month.js';
import { SpendingService } from '../usage/spending.service.js';
import { UsageProcessorService } from '../usage/usage-processor.service.js';
import { AdminGuard } from './admin.guard.js';
import {
  CreateModelDto,
  PriceDto,
  TeamLimitsDto,
  TeamModelsDto,
  UpdateModelDto,
} from './dto.js';

/**
 * System admin API (no UI): the model catalog and prices, and per-team limits and models. This is where amounts in USD
 * are visible. Guarded by X-Admin-Key instead of the demo identity.
 */
@Public()
@UseGuards(AdminGuard)
@Controller('admin')
export class AdminController {
  constructor(
    @InjectEntityManager() private readonly db: EntityManager,
    private readonly spending: SpendingService,
    private readonly rateLimits: RateLimitService,
    private readonly usageProcessor: UsageProcessorService,
    private readonly clock: Clock,
  ) {}

  // --- Models and prices ---------------------------------------------------------------------------------------------

  @Get('models')
  models() {
    return this.db.find(AiModel, {
      relations: { price: true },
      order: { sortOrder: 'ASC', displayName: 'ASC' },
    });
  }

  @Post('models')
  async createModel(@Body() dto: CreateModelDto) {
    const id = await this.db.transaction(async (db) => {
      const model = await db.save(
        db.create(AiModel, {
          provider: dto.provider,
          name: dto.name,
          displayName: dto.displayName,
          sortOrder: dto.sortOrder ?? 0,
          validFrom: dto.validFrom ? new Date(dto.validFrom) : this.clock.now(),
          createdAt: this.clock.now(),
          validTo: dto.validTo ? new Date(dto.validTo) : null,
        }),
      );
      if (dto.price)
        await db.save(AiModelPrice, {
          modelId: model.id,
          ...priceOf(dto.price),
          updatedAt: this.clock.now(),
        });
      return model.id;
    });
    return this.model(id);
  }

  @Patch('models/:id')
  async updateModel(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateModelDto,
  ) {
    const model = await this.model(id);
    if (dto.displayName !== undefined) model.displayName = dto.displayName;
    if (dto.sortOrder !== undefined) model.sortOrder = dto.sortOrder;
    if (dto.validFrom !== undefined) model.validFrom = new Date(dto.validFrom);
    if (dto.validTo !== undefined)
      model.validTo = dto.validTo === null ? null : new Date(dto.validTo);
    const { price: _price, ...columns } = model;
    await this.db.save(AiModel, columns);
    return this.model(id);
  }

  /** Sets the model's one price. Replies already priced keep their cost; unpriced ones get the new price. */
  @Put('models/:id/price')
  async setPrice(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PriceDto,
  ) {
    await this.model(id);
    await this.db.save(AiModelPrice, {
      modelId: id,
      ...priceOf(dto),
      updatedAt: this.clock.now(),
    });
    return this.model(id);
  }

  // --- Teams ---------------------------------------------------------------------------------------------------------

  /** Limits, allowed models and this month's spend of a team, per user too. */
  @Get('teams/:teamId')
  async team(@Param('teamId', ParseUUIDPipe) teamId: string) {
    const now = this.clock.now();
    const settings = await this.db.findOneBy(AiTeamSettings, { teamId });
    const models = await this.db.find(AiTeamModel, { where: { teamId } });
    const users = await this.db.find(AiUserMonthlyUsage, {
      where: { teamId, month: monthOf(now) },
    });
    return {
      teamId,
      monthlyLimitUsd: settings?.monthlyLimitUsd ?? null,
      rateLimits: {
        configured: settings,
        effective: this.rateLimits.effectiveLimits(settings),
      },
      modelIds: models.map((m) => m.modelId),
      month: monthOf(now).slice(0, 7),
      // Recorded cost + estimate of replies not priced yet.
      spentUsd: await this.spending.monthSpending(teamId, now),
      users: users.map(({ teamId: _team, ...usage }) => usage),
    };
  }

  @Put('teams/:teamId/limits')
  async setLimits(
    @Param('teamId', ParseUUIDPipe) teamId: string,
    @Body() dto: TeamLimitsDto,
  ) {
    const current = await this.db.findOneBy(AiTeamSettings, { teamId });
    await this.db.save(AiTeamSettings, {
      teamId,
      monthlyLimitUsd:
        dto.monthlyLimitUsd !== undefined
          ? dto.monthlyLimitUsd
          : (current?.monthlyLimitUsd ?? null),
      teamRpm:
        dto.teamRpm !== undefined ? dto.teamRpm : (current?.teamRpm ?? null),
      teamTpm:
        dto.teamTpm !== undefined ? dto.teamTpm : (current?.teamTpm ?? null),
      userRpm:
        dto.userRpm !== undefined ? dto.userRpm : (current?.userRpm ?? null),
      userTpm:
        dto.userTpm !== undefined ? dto.userTpm : (current?.userTpm ?? null),
      updatedAt: this.clock.now(),
    });
    return this.team(teamId);
  }

  /** Replaces the models the team may use. */
  @Put('teams/:teamId/models')
  async setModels(
    @Param('teamId', ParseUUIDPipe) teamId: string,
    @Body() dto: TeamModelsDto,
  ) {
    const known = await this.db.countBy(AiModel, { id: In(dto.modelIds) });
    if (known !== dto.modelIds.length)
      throw new NotFoundException('Unknown model id.');
    await this.db.transaction(async (db) => {
      await db.delete(AiTeamModel, { teamId });
      if (dto.modelIds.length)
        await db.insert(
          AiTeamModel,
          dto.modelIds.map((modelId) => ({ teamId, modelId })),
        );
    });
    return this.team(teamId);
  }

  /** Runs the cost job now instead of waiting for its interval. */
  @Post('usage/process')
  processUsage() {
    return this.usageProcessor.processPending();
  }

  private async model(id: string) {
    const model = await this.db.findOne(AiModel, {
      where: { id },
      relations: { price: true },
    });
    if (!model) throw new NotFoundException('Model not found.');
    return model;
  }
}

const priceOf = (dto: PriceDto) => ({
  inputPerMillionUsd: dto.inputPerMillionUsd,
  cachedInputPerMillionUsd: dto.cachedInputPerMillionUsd,
  cacheWritePerMillionUsd: dto.cacheWritePerMillionUsd ?? null,
  outputPerMillionUsd: dto.outputPerMillionUsd,
});
