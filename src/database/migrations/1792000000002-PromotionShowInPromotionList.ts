import { MigrationInterface, QueryRunner } from 'typeorm';

export class PromotionShowInPromotionList1792000000002 implements MigrationInterface {
  name = 'PromotionShowInPromotionList1792000000002';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "promotions"
        ADD COLUMN IF NOT EXISTS "show_in_promotion_list" boolean NOT NULL DEFAULT true
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "promotions"
        DROP COLUMN IF EXISTS "show_in_promotion_list"
    `);
  }
}
