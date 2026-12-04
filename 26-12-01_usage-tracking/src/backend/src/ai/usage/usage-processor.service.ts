import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from '@nestjs/common';
import { Clock } from '../../common/clock/index.js';
import { SchedulerRegistry } from '@nestjs/schedule';
import { InjectEntityManager } from '@nestjs/typeorm';
import { EntityManager, IsNull } from 'typeorm';
import { AiConfig } from '../ai.config.js';
import { AiMessage, AiModelPrice, AiUsageRecord } from '../entities/index.js';
import { calculateCost } from './cost.js';
import { monthOf } from './month.js';

/**
 * The cost job: prices finished assistant replies (completed, failed or cancelled; partial ones included) once each.
 * The message itself is the queue (`usage_processed_at IS NULL`): claiming it, adding its ai_usage_records row and adding
 * it to the team's and the user's monthly totals happen in one transaction, so a reply is never priced twice, also with
 * several API instances. A reply whose model has no price stays unprocessed and is retried by the next run.
 * The same run fails replies left in progress by a crash.
 */
@Injectable()
export class UsageProcessorService
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private static readonly JOB = 'ai-usage-processor';
  private static readonly BATCH_SIZE = 100;
  private readonly logger = new Logger(UsageProcessorService.name);
  private running?: Promise<unknown>;

  constructor(
    @InjectEntityManager() private readonly db: EntityManager,
    private readonly config: AiConfig,
    private readonly scheduler: SchedulerRegistry,
    private readonly clock: Clock,
  ) {}

  onApplicationBootstrap() {
    if (process.env.AI_USAGE_PROCESSOR_DISABLED === 'true') return;
    const timer = setInterval(
      () => void this.tick(),
      this.config.usageProcessorIntervalMs,
    );
    this.scheduler.addInterval(UsageProcessorService.JOB, timer);
  }

  async onApplicationShutdown() {
    if (this.scheduler.doesExist('interval', UsageProcessorService.JOB)) {
      this.scheduler.deleteInterval(UsageProcessorService.JOB);
    }
    await this.running;
  }

  private async tick() {
    if (this.running) return;
    this.running = Promise.all([this.failStaleReplies(), this.processPending()])
      .then(([stale, { processed, skipped }]) => {
        if (stale + processed + skipped > 0) {
          this.logger.log(
            `Usage job: ${processed} replies priced, ${skipped} skipped, ${stale} stale replies failed`,
          );
        }
      })
      .catch((error: unknown) =>
        this.logger.error('Usage job failed', error as Error),
      )
      .finally(() => (this.running = undefined));
  }

  /** Prices up to one batch of unprocessed replies, oldest first. */
  async processPending(): Promise<{ processed: number; skipped: number }> {
    const replies = await this.db.find(AiMessage, {
      select: { id: true },
      where: { role: 'assistant', usageProcessedAt: IsNull() },
      order: { createdAt: 'ASC' },
      take: UsageProcessorService.BATCH_SIZE,
    });
    let processed = 0;
    let skipped = 0;
    for (const { id } of replies) {
      try {
        if (await this.record(id)) processed++;
        else skipped++;
      } catch (error) {
        skipped++;
        this.logger.error(
          `Cost of reply ${id} not recorded; it stays unprocessed`,
          error as Error,
        );
      }
    }
    return { processed, skipped };
  }

  /** False when the reply is still in progress, already processed, or its model has no price. */
  private record(messageId: string): Promise<boolean> {
    return this.db
      .transaction(async (db) => {
        const now = this.clock.now();
        // The claim locks the row: a second instance waits, then finds it processed.
        const claimed = await db
          .createQueryBuilder()
          .update(AiMessage)
          .set({ usageProcessedAt: now })
          .where(
            'id = :messageId AND usage_processed_at IS NULL AND status <> :inProgress AND model_id IS NOT NULL',
            {
              messageId,
              inProgress: 'in_progress',
            },
          )
          .returning('*')
          .execute();
        if (!claimed.affected) return false;
        const reply = await db.findOneByOrFail(AiMessage, { id: messageId });
        if (reply.totalTokens === 0) return true; // nothing billed (failed before the provider accepted it)

        const price = await db.findOneBy(AiModelPrice, {
          modelId: reply.modelId!,
        });
        if (!price) {
          this.logger.warn(
            `Model ${reply.modelId} has no price; reply ${reply.id} stays unprocessed until one is set`,
          );
          throw new PriceMissing(); // rolls the claim back
        }

        const costUsd = calculateCost(price, reply);
        const occurredAt = reply.completedAt ?? reply.createdAt;
        const month = monthOf(occurredAt);
        await db.insert(AiUsageRecord, {
          messageId: reply.id,
          conversationId: reply.conversationId,
          teamId: reply.teamId,
          userId: reply.userId,
          modelId: reply.modelId!,
          status: reply.status,
          inputTokens: reply.inputTokens,
          cachedInputTokens: reply.cachedInputTokens,
          cacheWriteInputTokens: reply.cacheWriteInputTokens,
          outputTokens: reply.outputTokens,
          totalTokens: reply.totalTokens,
          usageEstimated: reply.usageEstimated,
          costUsd,
          month,
          occurredAt,
          processedAt: now,
        });

        // Totals are incremented in SQL, never from a value read earlier.
        const values = [
          reply.inputTokens,
          reply.cachedInputTokens,
          reply.cacheWriteInputTokens,
          reply.outputTokens,
          reply.totalTokens,
          costUsd,
          now,
          reply.teamId,
          month,
        ];
        const columns = `requests, input_tokens, cached_input_tokens, cache_write_input_tokens, output_tokens, total_tokens, cost_usd, updated_at`;
        const increment = `
        requests = t.requests + 1,
        input_tokens = t.input_tokens + EXCLUDED.input_tokens,
        cached_input_tokens = t.cached_input_tokens + EXCLUDED.cached_input_tokens,
        cache_write_input_tokens = t.cache_write_input_tokens + EXCLUDED.cache_write_input_tokens,
        output_tokens = t.output_tokens + EXCLUDED.output_tokens,
        total_tokens = t.total_tokens + EXCLUDED.total_tokens,
        cost_usd = t.cost_usd + EXCLUDED.cost_usd,
        updated_at = EXCLUDED.updated_at`;
        await db.query(
          `INSERT INTO ai_team_monthly_usage AS t (${columns}, team_id, month)
         VALUES (1, $1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (team_id, month) DO UPDATE SET ${increment}`,
          values,
        );
        await db.query(
          `INSERT INTO ai_user_monthly_usage AS t (${columns}, team_id, month, user_id)
         VALUES (1, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT (team_id, user_id, month) DO UPDATE SET ${increment}`,
          [...values, reply.userId],
        );
        return true;
      })
      .catch((error: unknown) => {
        if (error instanceof PriceMissing) return false;
        throw error;
      });
  }

  /**
   * Replies still in progress well after the reply timeout (the API stopped while generating them) are failed, so they
   * get priced with whatever usage they have. A reply being generated is never touched: it is younger than that.
   */
  async failStaleReplies(): Promise<number> {
    const now = this.clock.now();
    const before = new Date(
      now.getTime() - this.config.replyTimeoutMs - 60_000,
    );
    const result = await this.db
      .createQueryBuilder()
      .update(AiMessage)
      .set({
        status: 'failed',
        error: 'The reply was interrupted (server restart).',
        completedAt: now,
      })
      .where(
        `role = 'assistant' AND status = 'in_progress' AND created_at < :before`,
        { before },
      )
      .execute();
    return result.affected ?? 0;
  }
}

class PriceMissing extends Error {}
