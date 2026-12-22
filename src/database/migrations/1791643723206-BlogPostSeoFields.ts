import { MigrationInterface, QueryRunner } from 'typeorm';

export class BlogPostSeoFields1791643723206 implements MigrationInterface {
  name = 'BlogPostSeoFields1791643723206';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "blog_posts"
        ADD COLUMN "tags" text[] NOT NULL DEFAULT '{}',
        ADD COLUMN "auto_tags" text[] NOT NULL DEFAULT '{}',
        ADD COLUMN "author_name" varchar(50) NOT NULL DEFAULT 'Sopet',
        ADD COLUMN "related_links" jsonb NOT NULL DEFAULT '[]',
        ADD COLUMN "seo_title" varchar(70),
        ADD COLUMN "seo_description" varchar(160),
        ADD COLUMN "faqs" jsonb NOT NULL DEFAULT '[]'
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "blog_posts"
        DROP COLUMN IF EXISTS "faqs",
        DROP COLUMN IF EXISTS "seo_description",
        DROP COLUMN IF EXISTS "seo_title",
        DROP COLUMN IF EXISTS "related_links",
        DROP COLUMN IF EXISTS "author_name",
        DROP COLUMN IF EXISTS "auto_tags",
        DROP COLUMN IF EXISTS "tags"
    `);
  }
}
