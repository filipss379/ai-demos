import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Models the provider asked us to stop calling for a while (a 429 or 529 after the SDK's retries). Shared by every API
 * instance: while `until` is in the future, messages for the model are refused with 503 and Retry-After instead of
 * hitting the provider again.
 */
export class AddModelCooldowns1796342400000 implements MigrationInterface {
  name = 'AddModelCooldowns1796342400000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "ai_model_cooldowns" (
        "model_id" uuid NOT NULL,
        "until" TIMESTAMP WITH TIME ZONE NOT NULL,
        "reason" character varying(32) NOT NULL,
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL,
        CONSTRAINT "PK_ai_model_cooldowns" PRIMARY KEY ("model_id"),
        CONSTRAINT "FK_ai_model_cooldowns_model" FOREIGN KEY ("model_id") REFERENCES "ai_models"("id") ON DELETE CASCADE
      )`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "ai_model_cooldowns"`);
  }
}
