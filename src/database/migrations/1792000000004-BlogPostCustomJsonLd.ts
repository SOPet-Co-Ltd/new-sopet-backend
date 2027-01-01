import { MigrationInterface, QueryRunner } from 'typeorm';

export class BlogPostCustomJsonLd1792000000004 implements MigrationInterface {
  name = 'BlogPostCustomJsonLd1792000000004';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "blog_posts"
        ADD COLUMN "custom_json_ld" text
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "blog_posts"
        DROP COLUMN IF EXISTS "custom_json_ld"
    `);
  }
}
