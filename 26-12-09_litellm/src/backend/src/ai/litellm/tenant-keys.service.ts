import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { InjectEntityManager } from '@nestjs/typeorm';
import { EntityManager } from 'typeorm';
import { Clock } from '../../common/clock/index.js';
import { AiTenantKey } from '../entities/index.js';
import { LiteLlmAdminService } from './litellm-admin.service.js';

/**
 * Each tenant calls LiteLLM with one service-account key of its LiteLLM team (team id = tenant id). The key is created
 * on the tenant's first call; in a real system this belongs in tenant onboarding. Teams themselves are created by an
 * admin in LiteLLM: a tenant without a team has no AI access. Users are not LiteLLM team members and have no keys:
 * they are sent as the request's `user` (LiteLLM's end user), which carries their RPM/TPM limits.
 */
@Injectable()
export class TenantKeysService {
  private readonly logger = new Logger(TenantKeysService.name);

  constructor(
    @InjectEntityManager() private readonly db: EntityManager,
    private readonly litellm: LiteLlmAdminService,
    private readonly clock: Clock,
  ) {}

  async keyOf(teamId: string): Promise<string> {
    const existing = await this.db.findOneBy(AiTenantKey, { teamId });
    if (existing) return existing.key;

    // One key per tenant, also when its first calls arrive at once on several instances
    return this.db.transaction(async (db) => {
      await db.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [
        `ai-tenant-key:${teamId}`,
      ]);
      const created = await db.findOneBy(AiTenantKey, { teamId });
      if (created) return created.key;

      const team = await this.litellm.team(teamId);
      if (!team || team.blocked) {
        throw new ForbiddenException({
          code: 'ai_not_enabled',
          message: 'AI is not enabled for your team.',
        });
      }
      const { key, token } =
        await this.litellm.generateServiceAccountKey(teamId);
      await db.save(
        db.create(AiTenantKey, {
          teamId,
          key,
          keyId: token,
          createdAt: this.clock.now(),
        }),
      );
      this.logger.log(
        `Created LiteLLM service-account key ${token} for ${teamId}`,
      );
      return key;
    });
  }

  /** The key no longer works (deleted or rotated in LiteLLM): the next call creates a new one. */
  async forget(teamId: string): Promise<void> {
    await this.db.delete(AiTenantKey, { teamId });
  }
}
