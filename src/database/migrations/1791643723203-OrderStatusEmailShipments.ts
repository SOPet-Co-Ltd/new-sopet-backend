import { MigrationInterface, QueryRunner } from 'typeorm';
import { EmailTemplateKey } from '../../database/entities/enums/email-template.enums';
import { CONTENT_TEMPLATE_SEEDS } from '../../modules/email/email-cms.seed-data';

export class OrderStatusEmailShipments1791643723203 implements MigrationInterface {
  name = 'OrderStatusEmailShipments1791643723203';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const statusSeed = CONTENT_TEMPLATE_SEEDS.find(
      (s) => s.key === EmailTemplateKey.ORDER_STATUS_CHANGED,
    );
    const shippedSeed = CONTENT_TEMPLATE_SEEDS.find(
      (s) => s.key === EmailTemplateKey.ORDER_SHIPPED,
    );
    if (!statusSeed || !shippedSeed) {
      return;
    }

    const containerRows = (await queryRunner.query(
      `SELECT "id" FROM "email_containers" WHERE "is_default" = true LIMIT 1`,
    )) as Array<{ id: string }>;
    const containerId = containerRows[0]?.id;
    if (!containerId) {
      return;
    }

    await queryRunner.query(
      `
      INSERT INTO "email_content_templates"
        ("key", "name", "subject_template", "body_html", "text_template", "container_id", "enabled")
      VALUES ($1, $2, $3, $4, $5, $6, $7)
      ON CONFLICT ("key") DO NOTHING
    `,
      [
        shippedSeed.key,
        shippedSeed.name,
        shippedSeed.subjectTemplate,
        shippedSeed.bodyHtml,
        shippedSeed.textTemplate,
        containerId,
        shippedSeed.enabled,
      ],
    );

    await queryRunner.query(
      `
      UPDATE "email_content_templates"
      SET "body_html" = $1,
          "text_template" = $2,
          "updated_at" = now()
      WHERE "key" = $3
    `,
      [statusSeed.bodyHtml, statusSeed.textTemplate, EmailTemplateKey.ORDER_STATUS_CHANGED],
    );
  }

  public async down(): Promise<void> {
    // Non-destructive: do not remove customized templates or order_shipped rows.
  }
}
