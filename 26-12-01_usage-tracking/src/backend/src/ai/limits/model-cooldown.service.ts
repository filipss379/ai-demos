import { Injectable } from '@nestjs/common';
import { InjectEntityManager } from '@nestjs/typeorm';
import { EntityManager } from 'typeorm';
import { Clock } from '../../common/clock/index.js';

/**
 * Cool-downs after provider pushback, per model (providers limit per model) and in the database (every API instance
 * stops calling the model, not just the one that got the 429). Overlapping cool-downs keep the later end.
 */
@Injectable()
export class ModelCooldownService {
  constructor(
    @InjectEntityManager() private readonly db: EntityManager,
    private readonly clock: Clock,
  ) {}

  async coolDown(
    modelId: string,
    seconds: number,
    reason: 'rate_limited',
  ): Promise<Date> {
    const now = this.clock.now();
    const until = new Date(now.getTime() + seconds * 1000);
    await this.db.query(
      `INSERT INTO ai_model_cooldowns (model_id, until, reason, updated_at) VALUES ($1, $2, $3, $4)
       ON CONFLICT (model_id) DO UPDATE SET
         until = GREATEST(ai_model_cooldowns.until, EXCLUDED.until),
         reason = EXCLUDED.reason,
         updated_at = EXCLUDED.updated_at`,
      [modelId, until, reason, now],
    );
    return until;
  }

  /** Seconds until the model may be called again, or undefined when it isn't cooling down. */
  async retryAfterSeconds(
    modelId: string,
    now: Date,
    db: EntityManager = this.db,
  ): Promise<number | undefined> {
    const [row] = await db.query<{ until: Date }[]>(
      `SELECT until FROM ai_model_cooldowns WHERE model_id = $1 AND until > $2`,
      [modelId, now],
    );
    return row
      ? Math.max(1, Math.ceil((row.until.getTime() - now.getTime()) / 1000))
      : undefined;
  }
}
