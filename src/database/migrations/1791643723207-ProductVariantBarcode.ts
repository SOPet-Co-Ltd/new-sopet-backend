import { MigrationInterface, QueryRunner } from 'typeorm';

export class ProductVariantBarcode1791643723207 implements MigrationInterface {
  name = 'ProductVariantBarcode1791643723207';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "product_variants"
        ADD COLUMN IF NOT EXISTS "barcode" character varying(64)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "product_variants" DROP COLUMN IF EXISTS "barcode"
    `);
  }
}
