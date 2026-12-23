import { MigrationInterface, QueryRunner } from 'typeorm';

export class ProductListingKind1792000000003 implements MigrationInterface {
  name = 'ProductListingKind1792000000003';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TYPE "product_listing_kind_enum" AS ENUM ('normal', 'special')
    `);
    await queryRunner.query(`
      ALTER TABLE "products"
        ADD COLUMN "listing_kind" "product_listing_kind_enum" NOT NULL DEFAULT 'normal'
    `);
    await queryRunner.query(`
      CREATE INDEX "idx_products_status_listing_kind"
        ON "products" ("status", "listing_kind")
        WHERE deleted_at IS NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_products_status_listing_kind"`);
    await queryRunner.query(`ALTER TABLE "products" DROP COLUMN IF EXISTS "listing_kind"`);
    await queryRunner.query(`DROP TYPE IF EXISTS "product_listing_kind_enum"`);
  }
}
