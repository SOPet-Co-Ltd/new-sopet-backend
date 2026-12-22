import { MigrationInterface, QueryRunner } from 'typeorm';

export class MarketingDeveloperRoles1791643723208 implements MigrationInterface {
  name = 'MarketingDeveloperRoles1791643723208';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TYPE "user_role_enum" ADD VALUE IF NOT EXISTS 'marketing'
    `);
    await queryRunner.query(`
      ALTER TYPE "store_member_role_enum" ADD VALUE IF NOT EXISTS 'developer'
    `);
    // Postgres requires enum additions to commit before values appear in DML (55P04).
    await queryRunner.commitTransaction();
    await queryRunner.startTransaction();

    await queryRunner.query(`
      DO $$ BEGIN
        CREATE TYPE "admin_invitation_role_enum" AS ENUM('admin', 'marketing');
      EXCEPTION
        WHEN duplicate_object THEN NULL;
      END $$;
    `);
    await queryRunner.query(`
      ALTER TABLE "admin_invitations"
      ADD COLUMN IF NOT EXISTS "role" "admin_invitation_role_enum" NOT NULL DEFAULT 'admin'
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "admin_invitations" DROP COLUMN IF EXISTS "role"`);
    await queryRunner.query(`DROP TYPE IF EXISTS "admin_invitation_role_enum"`);
    // Postgres cannot remove enum values; downgrade leaves marketing/developer in DB enums.
  }
}
