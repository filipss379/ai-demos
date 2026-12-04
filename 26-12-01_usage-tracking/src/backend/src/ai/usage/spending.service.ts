import { Injectable } from '@nestjs/common';
import { InjectEntityManager } from '@nestjs/typeorm';
import { EntityManager } from 'typeorm';
import { AiTeamMonthlyUsage, AiTeamSettings } from '../entities/index.js';
import { monthOf, monthStart } from './month.js';

export type SpendingCheck =
  | { ok: true; spentUsd: number; limitUsd: number }
  | {
      ok: false;
      code:
        'spending_limit_missing' | 'spending_limit_exceeded' | 'price_missing';
      spentUsd?: number;
      limitUsd?: number;
    };

/**
 * The team's monthly budget. Spending = cost already recorded by the cost job (ai_team_monthly_usage) + finished replies
 * not priced yet, estimated at the current price, so the limit holds also while the job lags behind. Partial replies
 * (failed, cancelled) count like any other: their tokens were billed.
 */
@Injectable()
export class SpendingService {
  constructor(@InjectEntityManager() private readonly db: EntityManager) {}

  async check(
    teamId: string,
    now: Date,
    db: EntityManager = this.db,
  ): Promise<SpendingCheck> {
    const settings = await db.findOneBy(AiTeamSettings, { teamId });
    if (settings?.monthlyLimitUsd == null)
      return { ok: false, code: 'spending_limit_missing' };

    const spent = await this.monthSpending(teamId, now, db);
    if (spent === null) return { ok: false, code: 'price_missing' };
    const limitUsd = settings.monthlyLimitUsd;
    return spent >= limitUsd
      ? {
          ok: false,
          code: 'spending_limit_exceeded',
          spentUsd: spent,
          limitUsd,
        }
      : { ok: true, spentUsd: spent, limitUsd };
  }

  /** Recorded + estimated cost of the month; null when an unpriced reply's model has no price (spending unknown). */
  async monthSpending(
    teamId: string,
    now: Date,
    db: EntityManager = this.db,
  ): Promise<number | null> {
    // Unprocessed replies first: a reply processed in between is then counted twice for a moment (the safe side).
    const [pending] = await db.query<{ cost: string; unpriced: string }[]>(
      `SELECT
         COALESCE(SUM((
             (m.input_tokens - m.cached_input_tokens - m.cache_write_input_tokens) * p.input_per_million_usd
           + m.cached_input_tokens * p.cached_input_per_million_usd
           + m.cache_write_input_tokens * COALESCE(p.cache_write_per_million_usd, p.input_per_million_usd)
           + m.output_tokens * p.output_per_million_usd) / 1000000), 0) AS cost,
         COUNT(*) FILTER (WHERE p.model_id IS NULL) AS unpriced
       FROM ai_messages m
       LEFT JOIN ai_model_prices p ON p.model_id = m.model_id
       WHERE m.team_id = $1
         AND m.role = 'assistant'
         AND m.status <> 'in_progress'
         AND m.model_id IS NOT NULL
         AND m.usage_processed_at IS NULL
         AND m.total_tokens > 0
         AND m.completed_at >= $2`,
      [teamId, monthStart(now)],
    );
    if (Number(pending.unpriced) > 0) return null;

    const recorded = await db.findOneBy(AiTeamMonthlyUsage, {
      teamId,
      month: monthOf(now),
    });
    return (
      Math.round(((recorded?.costUsd ?? 0) + Number(pending.cost)) * 1e6) / 1e6
    );
  }
}
