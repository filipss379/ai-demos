import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { AiConfig } from '../ai.config.js';

export interface LiteLlmTeamBudget {
  /** USD spent in the current budget period */
  spend: number;
  /** USD per budget period; null = no budget (unlimited) */
  maxBudget: number | null;
  budgetResetAt: string | null;
}

export interface LiteLlmModelGroup {
  name: string;
  providers: string[];
}

/** Thrown when LiteLLM answers a management call with an error. */
export class LiteLlmAdminError extends Error {
  constructor(
    readonly status: number,
    readonly body: unknown,
    message: string,
  ) {
    super(message);
  }
}

/**
 * LiteLLM's management API (https://docs.litellm.ai/docs/proxy/virtual_keys), called with the master key. The app uses
 * only what it needs: give a tenant's team its service-account key, read the team's and a user's budget.
 */
@Injectable()
export class LiteLlmAdminService {
  private readonly logger = new Logger(LiteLlmAdminService.name);

  constructor(private readonly config: AiConfig) {}

  /** null when LiteLLM has no team with this id (the tenant has no AI access). */
  async team(
    teamId: string,
  ): Promise<{ budget: LiteLlmTeamBudget; blocked: boolean } | null> {
    const res = await this.getOrNull(
      `/team/info?team_id=${encodeURIComponent(teamId)}`,
    );
    if (!res) return null;
    const { team_info: info } = res as {
      team_info: {
        spend: number | null;
        max_budget: number | null;
        budget_reset_at: string | null;
        blocked: boolean;
      };
    };
    return {
      budget: {
        spend: info.spend ?? 0,
        maxBudget: info.max_budget,
        budgetResetAt: info.budget_reset_at,
      },
      blocked: info.blocked,
    };
  }

  /**
   * The end user (LiteLLM "customer") the app sends as `user`; null until LiteLLM has recorded their first call. Their
   * limits come from a budget record: the default one (`max_end_user_budget_id` in LiteLLM's config: RPM/TPM only) or
   * one an admin linked to them. `maxBudget` is set only if an admin gave the user a USD budget of their own.
   */
  async endUser(
    userId: string,
  ): Promise<{ spend: number; maxBudget: number | null } | null> {
    const res = (await this.getOrNull(
      `/customer/info?end_user_id=${encodeURIComponent(userId)}`,
    )) as {
      spend: number | null;
      litellm_budget_table: { max_budget: number | null } | null;
    } | null;
    if (!res) return null;
    return {
      spend: res.spend ?? 0,
      maxBudget: res.litellm_budget_table?.max_budget ?? null,
    };
  }

  /**
   * A new service-account key of the tenant's team (https://docs.litellm.ai/docs/proxy/service_accounts): owned by the
   * team, not by a user, so it applies the team's budget and limits and survives the deletion of any user.
   */
  async generateServiceAccountKey(
    teamId: string,
  ): Promise<{ key: string; token: string }> {
    const res = (await this.call('POST', '/key/service-account/generate', {
      team_id: teamId,
      key_alias: `chat-backend:${teamId}:${randomUUID().slice(0, 8)}`,
      metadata: {
        service_account_id: 'chat-backend',
        created_by: 'ai-demo-backend',
      },
    })) as { key: string; token: string };
    return { key: res.key, token: res.token };
  }

  /** GET that answers null when LiteLLM doesn't know the object (400/404). */
  private async getOrNull(path: string): Promise<unknown> {
    return this.call('GET', path).catch((error: unknown) => {
      if (
        error instanceof LiteLlmAdminError &&
        [400, 404].includes(error.status)
      )
        return null;
      throw error;
    });
  }

  private async call(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
  ): Promise<unknown> {
    const headers = { Authorization: `Bearer ${this.config.litellmMasterKey}` };
    const res = await fetch(
      `${this.config.litellmUrl}${path}`,
      method === 'GET'
        ? { method, headers, signal: AbortSignal.timeout(10_000) }
        : {
            method,
            headers: { ...headers, 'Content-Type': 'application/json' },
            body: JSON.stringify(body ?? {}),
            signal: AbortSignal.timeout(10_000),
          },
    );
    const json: unknown = await res.json().catch(() => null);
    if (!res.ok) {
      const message =
        (json as { error?: { message?: string } } | null)?.error?.message ??
        `LiteLLM ${method} ${path} answered ${res.status}`;
      this.logger.debug(`${method} ${path} → ${res.status}: ${message}`);
      throw new LiteLlmAdminError(res.status, json, message);
    }
    return json;
  }
}
