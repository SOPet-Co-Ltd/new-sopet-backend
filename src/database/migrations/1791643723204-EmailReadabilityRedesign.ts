import { MigrationInterface, QueryRunner } from 'typeorm';
import {
  CONTENT_TEMPLATE_SEEDS,
  DEFAULT_CONTAINER_SEED,
} from '../../modules/email/email-cms.seed-data';

/**
 * Refreshes default container shell and all eight content templates with
 * mobile-readable HTML (stacked facts, item cards, 16px body type).
 */
export class EmailReadabilityRedesign1791643723204 implements MigrationInterface {
  name = 'EmailReadabilityRedesign1791643723204';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `
      UPDATE "email_containers"
      SET "html_shell" = $1,
          "updated_at" = now()
      WHERE "is_default" = true
    `,
      [DEFAULT_CONTAINER_SEED.htmlShell],
    );

    for (const seed of CONTENT_TEMPLATE_SEEDS) {
      await queryRunner.query(
        `
        UPDATE "email_content_templates"
        SET "body_html" = $1,
            "text_template" = $2,
            "updated_at" = now()
        WHERE "key" = $3
      `,
        [seed.bodyHtml, seed.textTemplate, seed.key],
      );
    }
  }

  public async down(): Promise<void> {
    // Non-destructive: prior HTML cannot be restored safely.
  }
}
