import { MigrationInterface, QueryRunner } from 'typeorm';

export class UserHasVendorAccess1792000000005 implements MigrationInterface {
  name = 'UserHasVendorAccess1792000000005';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "users" ADD COLUMN "has_vendor_access" boolean NOT NULL DEFAULT false`,
    );
    await queryRunner.query(
      `UPDATE "users" SET "has_vendor_access" = true WHERE "role" = 'vendor'`,
    );
    await queryRunner.query(
      `UPDATE "users"
       SET "has_vendor_access" = true
       WHERE "id" IN (
         SELECT "owner_id" FROM "stores" WHERE "owner_id" IS NOT NULL
         UNION
         SELECT "user_id" FROM "store_members" WHERE "user_id" IS NOT NULL
       )`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "has_vendor_access"`);
  }
}
