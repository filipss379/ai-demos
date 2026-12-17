import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * AI chat on top of LiteLLM: conversations, messages and each user's LiteLLM key. There are no models, prices, budgets,
 * limits or usage totals here: those live in LiteLLM (its own database on the same Postgres server).
 *
 * "Team" is the tenant of the demo identity (X-Tenant-Id) and the id of its LiteLLM team.
 */
export class CreateAiChat1796774400000 implements MigrationInterface {
  name = 'CreateAiChat1796774400000';

  public async up(queryRunner: QueryRunner): Promise<void> {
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

    // model_id: the LiteLLM model asked for; served_model: the one that answered (differs after a fallback).
    // litellm_call_id: the reply's row in LiteLLM's spend logs, where its cost is.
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
        "model_id" character varying(200) NULL,
        "served_model" character varying(200) NULL,
        "litellm_call_id" character varying(200) NULL,
        "input_tokens" integer NOT NULL DEFAULT 0,
        "cached_input_tokens" integer NOT NULL DEFAULT 0,
        "cache_write_input_tokens" integer NOT NULL DEFAULT 0,
        "output_tokens" integer NOT NULL DEFAULT 0,
        "total_tokens" integer NOT NULL DEFAULT 0,
        "usage_missing" boolean NOT NULL DEFAULT false,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "first_token_at" TIMESTAMP WITH TIME ZONE NULL,
        "completed_at" TIMESTAMP WITH TIME ZONE NULL,
        CONSTRAINT "PK_ai_messages" PRIMARY KEY ("id"),
        CONSTRAINT "FK_ai_messages_conversation" FOREIGN KEY ("conversation_id") REFERENCES "ai_conversations"("id") ON DELETE CASCADE,
        CONSTRAINT "CK_ai_messages_role" CHECK ("role" IN ('user', 'assistant')),
        CONSTRAINT "CK_ai_messages_status" CHECK ("status" IN ('in_progress', 'completed', 'failed', 'cancelled'))
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_ai_messages_conversation" ON "ai_messages" ("conversation_id", "created_at")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_ai_messages_team_completed" ON "ai_messages" ("team_id", "completed_at")`,
    );

    await queryRunner.query(`
      CREATE TABLE "ai_tenant_keys" (
        "team_id" uuid NOT NULL,
        "key" character varying(200) NOT NULL,
        "key_id" character varying(200) NOT NULL,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL,
        CONSTRAINT "PK_ai_tenant_keys" PRIMARY KEY ("team_id")
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const table of ['ai_tenant_keys', 'ai_messages', 'ai_conversations'])
      await queryRunner.query(`DROP TABLE "${table}"`);
  }
}
