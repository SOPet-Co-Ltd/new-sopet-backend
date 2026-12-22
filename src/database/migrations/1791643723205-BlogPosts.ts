import { MigrationInterface, QueryRunner } from 'typeorm';

export class BlogPosts1791643723205 implements MigrationInterface {
  name = 'BlogPosts1791643723205';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "blog_posts" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "title" varchar(255) NOT NULL,
        "slug" varchar(255) NOT NULL,
        "excerpt" varchar(500) NOT NULL,
        "body_markdown" text NOT NULL,
        "cover_image_url" varchar(500),
        "status" varchar(20) NOT NULL DEFAULT 'draft',
        "published_at" timestamp,
        "created_at" timestamp NOT NULL DEFAULT now(),
        "updated_at" timestamp NOT NULL DEFAULT now(),
        "deleted_at" timestamp
      )
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX "idx_blog_posts_slug_unique"
        ON "blog_posts" ("slug")
        WHERE "deleted_at" IS NULL
    `);

    await queryRunner.query(`
      CREATE INDEX "idx_blog_posts_status_published_at"
        ON "blog_posts" ("status", "published_at" DESC)
        WHERE "deleted_at" IS NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "blog_posts" CASCADE`);
  }
}
