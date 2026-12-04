import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * AI chat with usage tracking: model catalog and prices, per-team settings (spending and rate limits, allowed models),
 * conversations and messages (each assistant reply carries the provider's token usage), and cost accounting (one usage
 * record per priced reply plus monthly totals per team and per user).
 *
 * "Team" is the tenant of the demo identity (X-Tenant-Id).
 */
export class CreateAiChat1796083200000 implements MigrationInterface {
  name = 'CreateAiChat1796083200000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // --- Model catalog ---------------------------------------------------------------------------------------------
    // A model is offered while valid now (valid_from <= now < valid_to), it has a price, its provider has an API key,
    // and the team is allowed to use it (ai_team_models). Rows stay after retirement: replies and costs point to them.
    await queryRunner.query(`
      CREATE TABLE "ai_models" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "provider" character varying(50) NOT NULL,
        "name" character varying(100) NOT NULL,
        "display_name" character varying(100) NOT NULL,
        "sort_order" integer NOT NULL DEFAULT 0,
        "valid_from" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "valid_to" TIMESTAMP WITH TIME ZONE NULL,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_ai_models" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_ai_models_provider_name" UNIQUE ("provider", "name"),
        CONSTRAINT "CK_ai_models_provider" CHECK ("provider" IN ('openai', 'anthropic')),
        CONSTRAINT "CK_ai_models_valid_to" CHECK ("valid_to" IS NULL OR "valid_to" > "valid_from")
      )
    `);

    // One price per model (no history): USD per 1M tokens. A model without a price is never offered or called.
    // cache_write_per_million_usd NULL = cache writes are priced as ordinary input.
    await queryRunner.query(`
      CREATE TABLE "ai_model_prices" (
        "model_id" uuid NOT NULL,
        "input_per_million_usd" numeric(18,6) NOT NULL,
        "cached_input_per_million_usd" numeric(18,6) NOT NULL,
        "cache_write_per_million_usd" numeric(18,6) NULL,
        "output_per_million_usd" numeric(18,6) NOT NULL,
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_ai_model_prices" PRIMARY KEY ("model_id"),
        CONSTRAINT "FK_ai_model_prices_model" FOREIGN KEY ("model_id") REFERENCES "ai_models"("id") ON DELETE CASCADE
      )
    `);

    // --- Team settings ---------------------------------------------------------------------------------------------
    // monthly_limit_usd NULL = the team is blocked (no budget). Rate limits NULL = the defaults from configuration.
    await queryRunner.query(`
      CREATE TABLE "ai_team_settings" (
        "team_id" uuid NOT NULL,
        "monthly_limit_usd" numeric(18,6) NULL,
        "team_rpm" integer NULL,
        "team_tpm" integer NULL,
        "user_rpm" integer NULL,
        "user_tpm" integer NULL,
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_ai_team_settings" PRIMARY KEY ("team_id")
      )
    `);

    // Models a team may use. A team without rows has no models.
    await queryRunner.query(`
      CREATE TABLE "ai_team_models" (
        "team_id" uuid NOT NULL,
        "model_id" uuid NOT NULL,
        CONSTRAINT "PK_ai_team_models" PRIMARY KEY ("team_id", "model_id"),
        CONSTRAINT "FK_ai_team_models_model" FOREIGN KEY ("model_id") REFERENCES "ai_models"("id") ON DELETE CASCADE
      )
    `);

    // --- Conversations and messages --------------------------------------------------------------------------------
    await queryRunner.query(`
      CREATE TABLE "ai_conversations" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "team_id" uuid NOT NULL,
        "user_id" uuid NOT NULL,
        "title" character varying(200) NOT NULL,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_ai_conversations" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_ai_conversations_owner" ON "ai_conversations" ("team_id", "user_id", "updated_at" DESC)`,
    );

    // The assistant reply is saved as in_progress before the model is called and completed (or failed / cancelled)
    // with the usage the provider reported, so a reply that was paid for is never lost. Token columns follow one shape
    // for every provider: input_tokens INCLUDES cached_input_tokens and cache_write_input_tokens.
    // usage_estimated: part of the usage was estimated (the stream ended before the provider reported it).
    // usage_processed_at: the cost job has recorded the reply (ai_usage_records). team_id/user_id are copied from the
    // conversation so rate limits and spend can be read without a join.
    await queryRunner.query(`
      CREATE TABLE "ai_messages" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "conversation_id" uuid NOT NULL,
        "team_id" uuid NOT NULL,
        "user_id" uuid NOT NULL,
        "role" character varying(20) NOT NULL,
        "status" character varying(20) NOT NULL,
        "content" text NOT NULL,
        "error" character varying(500) NULL,
        "model_id" uuid NULL,
        "provider_response_id" character varying(200) NULL,
        "input_tokens" integer NOT NULL DEFAULT 0,
        "cached_input_tokens" integer NOT NULL DEFAULT 0,
        "cache_write_input_tokens" integer NOT NULL DEFAULT 0,
        "output_tokens" integer NOT NULL DEFAULT 0,
        "total_tokens" integer NOT NULL DEFAULT 0,
        "usage_estimated" boolean NOT NULL DEFAULT false,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "first_token_at" TIMESTAMP WITH TIME ZONE NULL,
        "completed_at" TIMESTAMP WITH TIME ZONE NULL,
        "usage_processed_at" TIMESTAMP WITH TIME ZONE NULL,
        CONSTRAINT "PK_ai_messages" PRIMARY KEY ("id"),
        CONSTRAINT "FK_ai_messages_conversation" FOREIGN KEY ("conversation_id") REFERENCES "ai_conversations"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_ai_messages_model" FOREIGN KEY ("model_id") REFERENCES "ai_models"("id"),
        CONSTRAINT "CK_ai_messages_role" CHECK ("role" IN ('user', 'assistant')),
        CONSTRAINT "CK_ai_messages_status" CHECK ("status" IN ('in_progress', 'completed', 'failed', 'cancelled'))
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_ai_messages_conversation" ON "ai_messages" ("conversation_id", "created_at")`,
    );
    // Rate limits: requests (user messages) and tokens (finished replies) of the last minute.
    await queryRunner.query(
      `CREATE INDEX "IDX_ai_messages_team_created" ON "ai_messages" ("team_id", "created_at")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_ai_messages_team_completed" ON "ai_messages" ("team_id", "completed_at") WHERE "role" = 'assistant'`,
    );
    // The cost job's queue: finished replies with a model whose cost is not recorded yet.
    await queryRunner.query(
      `CREATE INDEX "IDX_ai_messages_unprocessed" ON "ai_messages" ("created_at") WHERE "usage_processed_at" IS NULL AND "role" = 'assistant' AND "model_id" IS NOT NULL`,
    );

    // --- Cost accounting -------------------------------------------------------------------------------------------
    // Cost of one reply, calculated once by the cost job with the price at that moment. message_id is the key, so the
    // same reply is never counted twice.
    await queryRunner.query(`
      CREATE TABLE "ai_usage_records" (
        "message_id" uuid NOT NULL,
        "conversation_id" uuid NOT NULL,
        "team_id" uuid NOT NULL,
        "user_id" uuid NOT NULL,
        "model_id" uuid NOT NULL,
        "status" character varying(20) NOT NULL,
        "input_tokens" integer NOT NULL,
        "cached_input_tokens" integer NOT NULL,
        "cache_write_input_tokens" integer NOT NULL,
        "output_tokens" integer NOT NULL,
        "total_tokens" integer NOT NULL,
        "usage_estimated" boolean NOT NULL,
        "cost_usd" numeric(18,6) NOT NULL,
        "month" date NOT NULL,
        "occurred_at" TIMESTAMP WITH TIME ZONE NOT NULL,
        "processed_at" TIMESTAMP WITH TIME ZONE NOT NULL,
        CONSTRAINT "PK_ai_usage_records" PRIMARY KEY ("message_id"),
        CONSTRAINT "FK_ai_usage_records_message" FOREIGN KEY ("message_id") REFERENCES "ai_messages"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_ai_usage_records_model" FOREIGN KEY ("model_id") REFERENCES "ai_models"("id")
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_ai_usage_records_team_month" ON "ai_usage_records" ("team_id", "month")`,
    );

    // Monthly totals (UTC months), updated in the same transaction as ai_usage_records.
    for (const [table, key] of [
      ['ai_team_monthly_usage', '"team_id", "month"'],
      ['ai_user_monthly_usage', '"team_id", "user_id", "month"'],
    ]) {
      await queryRunner.query(`
        CREATE TABLE "${table}" (
          "team_id" uuid NOT NULL,
          ${table === 'ai_user_monthly_usage' ? '"user_id" uuid NOT NULL,' : ''}
          "month" date NOT NULL,
          "requests" integer NOT NULL DEFAULT 0,
          "input_tokens" bigint NOT NULL DEFAULT 0,
          "cached_input_tokens" bigint NOT NULL DEFAULT 0,
          "cache_write_input_tokens" bigint NOT NULL DEFAULT 0,
          "output_tokens" bigint NOT NULL DEFAULT 0,
          "total_tokens" bigint NOT NULL DEFAULT 0,
          "cost_usd" numeric(18,6) NOT NULL DEFAULT 0,
          "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
          CONSTRAINT "PK_${table}" PRIMARY KEY (${key})
        )
      `);
    }

    // --- Seed: models, prices (USD / 1M tokens, standard tier, Dec 2026) and the demo team ------------------------
    // Cache writes: OpenAI 30-minute retention price; Anthropic 5-minute cache = 1.25x input.
    await queryRunner.query(`
      WITH m AS (
        INSERT INTO "ai_models" ("provider", "name", "display_name", "sort_order") VALUES
          ('openai', 'gpt-6.2-sol', 'GPT-6.2 Sol', 10),
          ('openai', 'gpt-6-luna', 'GPT-6 Luna', 20),
          ('anthropic', 'claude-sonnet-5-5', 'Claude Sonnet 5.5', 30),
          ('anthropic', 'claude-haiku-5-5', 'Claude Haiku 5.5', 40)
        RETURNING "id", "name"
      )
      INSERT INTO "ai_model_prices"
        ("model_id", "input_per_million_usd", "cached_input_per_million_usd", "cache_write_per_million_usd", "output_per_million_usd")
      SELECT m."id", p.input, p.cached, p.cache_write, p.output
      FROM m JOIN (VALUES
        ('gpt-6.2-sol', 2.00, 0.10, 2.50, 10.00),
        ('gpt-6-luna', 0.10, 0.01, 0.125, 0.50),
        ('claude-sonnet-5-5', 2.00, 0.10, 2.50, 10.00),
        ('claude-haiku-5-5', 0.10, 0.01, 0.125, 0.50)
      ) AS p(name, input, cached, cache_write, output) ON p.name = m."name"
    `);
    // The demo tenant from .env.example (DEMO_TENANT_ID): $5 a month and every model.
    await queryRunner.query(`
      INSERT INTO "ai_team_settings" ("team_id", "monthly_limit_usd")
      VALUES ('00000000-0000-4000-8000-0000000000a1', 5)
    `);
    await queryRunner.query(`
      INSERT INTO "ai_team_models" ("team_id", "model_id")
      SELECT '00000000-0000-4000-8000-0000000000a1', "id" FROM "ai_models"
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const table of [
      'ai_user_monthly_usage',
      'ai_team_monthly_usage',
      'ai_usage_records',
      'ai_messages',
      'ai_conversations',
      'ai_team_models',
      'ai_team_settings',
      'ai_model_prices',
      'ai_models',
    ]) {
      await queryRunner.query(`DROP TABLE "${table}"`);
    }
  }
}
