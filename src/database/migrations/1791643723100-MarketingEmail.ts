import { MigrationInterface, QueryRunner } from 'typeorm';
import {
  MARKETING_AUTOMATION_SEEDS,
  MARKETING_TEMPLATE_SEEDS,
} from '../../modules/marketing-email/marketing-email.seed-data';

export class MarketingEmail1791643723100 implements MigrationInterface {
  name = 'MarketingEmail1791643723100';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "customers"
        ADD COLUMN IF NOT EXISTS "marketing_email_opt_in" boolean NOT NULL DEFAULT false,
        ADD COLUMN IF NOT EXISTS "marketing_email_opt_in_at" TIMESTAMP,
        ADD COLUMN IF NOT EXISTS "marketing_email_unsubscribed_at" TIMESTAMP
    `);

    await queryRunner.query(`
      CREATE TYPE "marketing_campaign_status_enum" AS ENUM (
        'draft', 'scheduled', 'sending', 'sent', 'cancelled', 'failed'
      )
    `);
    await queryRunner.query(`
      CREATE TYPE "marketing_campaign_audience_enum" AS ENUM (
        'all_subscribers', 'segment', 'manual'
      )
    `);
    await queryRunner.query(`
      CREATE TYPE "marketing_delivery_source_enum" AS ENUM ('campaign', 'automation')
    `);
    await queryRunner.query(`
      CREATE TYPE "marketing_delivery_status_enum" AS ENUM (
        'queued', 'sent', 'delivered', 'opened', 'clicked', 'bounced', 'failed', 'skipped'
      )
    `);
    await queryRunner.query(`
      CREATE TYPE "marketing_automation_key_enum" AS ENUM ('welcome', 'abandoned_cart')
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "marketing_email_templates" (
        "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        "name" character varying(255) NOT NULL,
        "subject_template" text NOT NULL,
        "preview_text" character varying(500),
        "body_html" text NOT NULL,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP NOT NULL DEFAULT now()
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "marketing_email_segments" (
        "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        "name" character varying(255) NOT NULL,
        "filter" jsonb NOT NULL DEFAULT '{}',
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP NOT NULL DEFAULT now()
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "marketing_email_campaigns" (
        "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        "name" character varying(255) NOT NULL,
        "subject" text NOT NULL,
        "preview_text" character varying(500),
        "body_html" text NOT NULL,
        "template_id" uuid REFERENCES "marketing_email_templates"("id") ON DELETE SET NULL,
        "status" "marketing_campaign_status_enum" NOT NULL DEFAULT 'draft',
        "audience" "marketing_campaign_audience_enum" NOT NULL DEFAULT 'all_subscribers',
        "segment_id" uuid REFERENCES "marketing_email_segments"("id") ON DELETE SET NULL,
        "manual_customer_ids" uuid[] NOT NULL DEFAULT '{}',
        "scheduled_at" TIMESTAMP,
        "started_at" TIMESTAMP,
        "completed_at" TIMESTAMP,
        "created_by_user_id" uuid,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP NOT NULL DEFAULT now()
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "marketing_email_deliveries" (
        "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        "source_type" "marketing_delivery_source_enum" NOT NULL,
        "campaign_id" uuid REFERENCES "marketing_email_campaigns"("id") ON DELETE CASCADE,
        "automation_key" "marketing_automation_key_enum",
        "dedupe_key" character varying(255),
        "customer_id" uuid NOT NULL REFERENCES "customers"("id") ON DELETE CASCADE,
        "email" character varying(255) NOT NULL,
        "status" "marketing_delivery_status_enum" NOT NULL DEFAULT 'queued',
        "resend_email_id" character varying(64),
        "skip_reason" character varying(255),
        "fail_reason" character varying(500),
        "sent_at" TIMESTAMP,
        "delivered_at" TIMESTAMP,
        "opened_at" TIMESTAMP,
        "clicked_at" TIMESTAMP,
        "bounced_at" TIMESTAMP,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP NOT NULL DEFAULT now()
      )
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_marketing_delivery_campaign_customer"
        ON "marketing_email_deliveries" ("campaign_id", "customer_id")
        WHERE "campaign_id" IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_marketing_delivery_automation_dedupe"
        ON "marketing_email_deliveries" ("automation_key", "dedupe_key")
        WHERE "automation_key" IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_marketing_delivery_resend"
        ON "marketing_email_deliveries" ("resend_email_id")
        WHERE "resend_email_id" IS NOT NULL
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "marketing_email_automations" (
        "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        "key" "marketing_automation_key_enum" NOT NULL UNIQUE,
        "enabled" boolean NOT NULL DEFAULT false,
        "delay_minutes" int NOT NULL DEFAULT 0,
        "subject" text NOT NULL,
        "preview_text" character varying(500),
        "body_html" text NOT NULL,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP NOT NULL DEFAULT now()
      )
    `);

    for (const seed of MARKETING_TEMPLATE_SEEDS) {
      await queryRunner.query(
        `
        INSERT INTO "marketing_email_templates" ("name", "subject_template", "preview_text", "body_html")
        SELECT $1::varchar, $2::text, $3::varchar, $4::text
        WHERE NOT EXISTS (
          SELECT 1 FROM "marketing_email_templates" WHERE "name" = $1::varchar
        )
      `,
        [seed.name, seed.subjectTemplate, seed.previewText, seed.bodyHtml],
      );
    }

    for (const seed of MARKETING_AUTOMATION_SEEDS) {
      await queryRunner.query(
        `
        INSERT INTO "marketing_email_automations"
          ("key", "enabled", "delay_minutes", "subject", "preview_text", "body_html")
        VALUES ($1, $2, $3, $4, $5, $6)
        ON CONFLICT ("key") DO NOTHING
      `,
        [seed.key, seed.enabled, seed.delayMinutes, seed.subject, seed.previewText, seed.bodyHtml],
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "marketing_email_automations"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "marketing_email_deliveries"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "marketing_email_campaigns"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "marketing_email_segments"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "marketing_email_templates"`);
    await queryRunner.query(
      `ALTER TABLE "customers"
        DROP COLUMN IF EXISTS "marketing_email_unsubscribed_at",
        DROP COLUMN IF EXISTS "marketing_email_opt_in_at",
        DROP COLUMN IF EXISTS "marketing_email_opt_in"`,
    );
    await queryRunner.query(`DROP TYPE IF EXISTS "marketing_automation_key_enum"`);
    await queryRunner.query(`DROP TYPE IF EXISTS "marketing_delivery_status_enum"`);
    await queryRunner.query(`DROP TYPE IF EXISTS "marketing_delivery_source_enum"`);
    await queryRunner.query(`DROP TYPE IF EXISTS "marketing_campaign_audience_enum"`);
    await queryRunner.query(`DROP TYPE IF EXISTS "marketing_campaign_status_enum"`);
  }
}
