import { MigrationInterface, QueryRunner } from 'typeorm';

export class SearchKeywordsLearned1791643723202 implements MigrationInterface {
  name = 'SearchKeywordsLearned1791643723202';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE products
        ADD COLUMN IF NOT EXISTS search_keywords_learned text[] NOT NULL DEFAULT '{}';
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS search_keyword_signals (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        normalized_query text NOT NULL,
        product_id uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
        session_id varchar(64) NOT NULL,
        source varchar(32) NOT NULL,
        created_at timestamp NOT NULL DEFAULT now()
      );
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_search_keyword_signals_unique_session
        ON search_keyword_signals (normalized_query, product_id, session_id);
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_search_keyword_signals_product_query
        ON search_keyword_signals (product_id, normalized_query);
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS idx_search_keyword_signals_product_query`);
    await queryRunner.query(`DROP INDEX IF EXISTS idx_search_keyword_signals_unique_session`);
    await queryRunner.query(`DROP TABLE IF EXISTS search_keyword_signals`);
    await queryRunner.query(`
      ALTER TABLE products
        DROP COLUMN IF EXISTS search_keywords_learned;
    `);
  }
}
