import { Injectable } from '@nestjs/common';
import { Clock } from '../../common/clock/index.js';
import { InjectEntityManager } from '@nestjs/typeorm';
import { EntityManager } from 'typeorm';
import { AiConfig } from '../ai.config.js';
import { AiTeamSettings } from '../entities/index.js';

export interface EffectiveLimits {
  teamRpm: number;
  teamTpm: number;
  userRpm: number;
  userTpm: number;
}

export type RateLimitCheck =
  | { ok: true }
  | {
      ok: false;
      limit: keyof EffectiveLimits;
      max: number;
      used: number;
      retryAfterSeconds: number;
    };

/**
 * Per-team and per-user rate limits over a sliding 60-second window, counted in the database so every API instance
 * sees the same numbers:
 * - RPM: user messages sent in the last minute;
 * - TPM: tokens (input + output) of replies finished in the last minute, partial ones included.
 * Tokens are known only after a reply, so TPM is checked before a call against what was already used: the call that
 * crosses the limit goes through, the next ones wait. The caller holds the team's advisory lock, so concurrent messages
 * of one team are checked one at a time.
 */
@Injectable()
export class RateLimitService {
  private static readonly WINDOW_SECONDS = 60;

  constructor(
    @InjectEntityManager() private readonly db: EntityManager,
    private readonly config: AiConfig,
    private readonly clock: Clock,
  ) {}

  effectiveLimits(settings: AiTeamSettings | null): EffectiveLimits {
    const defaults = this.config.defaultLimits;
    return {
      teamRpm: settings?.teamRpm ?? defaults.teamRpm,
      teamTpm: settings?.teamTpm ?? defaults.teamTpm,
      userRpm: settings?.userRpm ?? defaults.userRpm,
      userTpm: settings?.userTpm ?? defaults.userTpm,
    };
  }

  async check(
    teamId: string,
    userId: string,
    limits: EffectiveLimits,
    now: Date = this.clock.now(),
    db: EntityManager = this.db,
  ): Promise<RateLimitCheck> {
    const window = RateLimitService.WINDOW_SECONDS;
    // Retry-After: when the oldest entry counted against the limit leaves the window.
    const [usage] = await db.query<Record<string, string | null>[]>(
      `SELECT
         COUNT(*) FILTER (WHERE role = 'user' AND created_at > $4::timestamptz - make_interval(secs => $3)) AS team_requests,
         COUNT(*) FILTER (WHERE role = 'user' AND user_id = $2 AND created_at > $4::timestamptz - make_interval(secs => $3)) AS user_requests,
         COALESCE(SUM(total_tokens) FILTER (WHERE role = 'assistant' AND completed_at > $4::timestamptz - make_interval(secs => $3)), 0) AS team_tokens,
         COALESCE(SUM(total_tokens) FILTER (WHERE role = 'assistant' AND user_id = $2 AND completed_at > $4::timestamptz - make_interval(secs => $3)), 0) AS user_tokens,
         EXTRACT(EPOCH FROM MIN(created_at) FILTER (WHERE role = 'user' AND created_at > $4::timestamptz - make_interval(secs => $3)) + make_interval(secs => $3) - $4::timestamptz) AS team_requests_retry,
         EXTRACT(EPOCH FROM MIN(created_at) FILTER (WHERE role = 'user' AND user_id = $2 AND created_at > $4::timestamptz - make_interval(secs => $3)) + make_interval(secs => $3) - $4::timestamptz) AS user_requests_retry,
         EXTRACT(EPOCH FROM MIN(completed_at) FILTER (WHERE role = 'assistant' AND total_tokens > 0 AND completed_at > $4::timestamptz - make_interval(secs => $3)) + make_interval(secs => $3) - $4::timestamptz) AS team_tokens_retry,
         EXTRACT(EPOCH FROM MIN(completed_at) FILTER (WHERE role = 'assistant' AND total_tokens > 0 AND user_id = $2 AND completed_at > $4::timestamptz - make_interval(secs => $3)) + make_interval(secs => $3) - $4::timestamptz) AS user_tokens_retry
       FROM ai_messages
       WHERE team_id = $1 AND (created_at > $4::timestamptz - make_interval(secs => $3) OR completed_at > $4::timestamptz - make_interval(secs => $3))`,
      [teamId, userId, window, now],
    );

    const checks: [keyof EffectiveLimits, string, string][] = [
      ['userRpm', 'user_requests', 'user_requests_retry'],
      ['userTpm', 'user_tokens', 'user_tokens_retry'],
      ['teamRpm', 'team_requests', 'team_requests_retry'],
      ['teamTpm', 'team_tokens', 'team_tokens_retry'],
    ];
    for (const [limit, used, retry] of checks) {
      const count = Number(usage[used] ?? 0);
      if (count >= limits[limit]) {
        const retryAfterSeconds = Math.max(
          1,
          Math.ceil(Number(usage[retry] ?? window)),
        );
        return {
          ok: false,
          limit,
          max: limits[limit],
          used: count,
          retryAfterSeconds,
        };
      }
    }
    return { ok: true };
  }
}
