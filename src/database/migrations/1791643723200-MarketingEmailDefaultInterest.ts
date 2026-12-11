import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Customers who already have an email and have never chosen a preference
 * become marketing-email interested. Anyone who opted out, or who opted in
 * and later turned it off, stays out.
 */
export class MarketingEmailDefaultInterest1791643723200 implements MigrationInterface {
  name = 'MarketingEmailDefaultInterest1791643723200';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      UPDATE "customers"
      SET
        "marketing_email_opt_in" = true,
        "marketing_email_opt_in_at" = NOW()
      WHERE "deleted_at" IS NULL
        AND "marketing_email_opt_in" = false
        AND "marketing_email_unsubscribed_at" IS NULL
        AND "marketing_email_opt_in_at" IS NULL
        AND NULLIF(BTRIM(COALESCE("email", '')), '') IS NOT NULL
    `);
  }

  public async down(): Promise<void> {
    // A later manual opt-in looks the same as this backfill, so consent is left as-is.
  }
}
