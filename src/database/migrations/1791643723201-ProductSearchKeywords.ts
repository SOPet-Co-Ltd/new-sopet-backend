import { MigrationInterface, QueryRunner } from 'typeorm';

export class ProductSearchKeywords1791643723201 implements MigrationInterface {
  name = 'ProductSearchKeywords1791643723201';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS search_keyword_rules (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        keyword text NOT NULL,
        match_terms text[] NOT NULL DEFAULT '{}',
        is_active boolean NOT NULL DEFAULT true,
        created_at timestamp NOT NULL DEFAULT now(),
        updated_at timestamp NOT NULL DEFAULT now()
      );
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_search_keyword_rules_keyword_lower
        ON search_keyword_rules (lower(trim(keyword)));
    `);

    await queryRunner.query(`
      ALTER TABLE products
        ADD COLUMN IF NOT EXISTS search_keywords text[] NOT NULL DEFAULT '{}',
        ADD COLUMN IF NOT EXISTS search_keywords_manual text[] NOT NULL DEFAULT '{}',
        ADD COLUMN IF NOT EXISTS search_keywords_excluded text[] NOT NULL DEFAULT '{}';
    `);

    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION update_product_search_vector()
      RETURNS trigger AS $$
      DECLARE
        ts_cfg regconfig;
        brand_text text := '';
        pet_type_text text := '';
        category_text text := '';
        taxonomy_text text := '';
        keywords_text text := '';
      BEGIN
        ts_cfg := sopet_search_ts_config();

        IF NEW.brand_id IS NOT NULL THEN
          SELECT coalesce(b.name, '') INTO brand_text FROM brands b WHERE b.id = NEW.brand_id;
        END IF;

        IF NEW.pet_type_id IS NOT NULL THEN
          SELECT coalesce(pt.name, '') INTO pet_type_text FROM pet_types pt WHERE pt.id = NEW.pet_type_id;
        END IF;

        IF NEW.category_id IS NOT NULL THEN
          SELECT coalesce(c.name, '') INTO category_text FROM categories c WHERE c.id = NEW.category_id;
        END IF;

        SELECT coalesce(string_agg(t.name, ' '), '') INTO taxonomy_text
        FROM product_tags pt
        INNER JOIN tags t ON t.id = pt.tag_id
        WHERE pt.product_id = NEW.id;

        IF taxonomy_text IS NULL THEN
          taxonomy_text := '';
        END IF;

        keywords_text := coalesce(array_to_string(NEW.search_keywords, ' '), '');

        NEW.search_vector :=
          setweight(to_tsvector(ts_cfg, coalesce(NEW.name, '')), 'A') ||
          setweight(to_tsvector(ts_cfg, keywords_text), 'A') ||
          setweight(to_tsvector(ts_cfg, coalesce(NEW.description, '')), 'B') ||
          setweight(
            to_tsvector(ts_cfg, trim(coalesce(brand_text, '') || ' ' || coalesce(pet_type_text, ''))),
            'B'
          ) ||
          setweight(
            to_tsvector(
              ts_cfg,
              trim(
                coalesce(array_to_string(NEW.tags, ' '), '') || ' ' ||
                coalesce(taxonomy_text, '') || ' ' ||
                coalesce(category_text, '')
              )
            ),
            'C'
          );

        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;
    `);

    await queryRunner.query(`
      UPDATE products
      SET name = name
      WHERE deleted_at IS NULL;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION update_product_search_vector()
      RETURNS trigger AS $$
      DECLARE
        ts_cfg regconfig;
        brand_text text := '';
        pet_type_text text := '';
        category_text text := '';
        taxonomy_text text := '';
      BEGIN
        ts_cfg := sopet_search_ts_config();

        IF NEW.brand_id IS NOT NULL THEN
          SELECT coalesce(b.name, '') INTO brand_text FROM brands b WHERE b.id = NEW.brand_id;
        END IF;

        IF NEW.pet_type_id IS NOT NULL THEN
          SELECT coalesce(pt.name, '') INTO pet_type_text FROM pet_types pt WHERE pt.id = NEW.pet_type_id;
        END IF;

        IF NEW.category_id IS NOT NULL THEN
          SELECT coalesce(c.name, '') INTO category_text FROM categories c WHERE c.id = NEW.category_id;
        END IF;

        SELECT coalesce(string_agg(t.name, ' '), '') INTO taxonomy_text
        FROM product_tags pt
        INNER JOIN tags t ON t.id = pt.tag_id
        WHERE pt.product_id = NEW.id;

        IF taxonomy_text IS NULL THEN
          taxonomy_text := '';
        END IF;

        NEW.search_vector :=
          setweight(to_tsvector(ts_cfg, coalesce(NEW.name, '')), 'A') ||
          setweight(to_tsvector(ts_cfg, coalesce(NEW.description, '')), 'B') ||
          setweight(
            to_tsvector(ts_cfg, trim(coalesce(brand_text, '') || ' ' || coalesce(pet_type_text, ''))),
            'B'
          ) ||
          setweight(
            to_tsvector(
              ts_cfg,
              trim(
                coalesce(array_to_string(NEW.tags, ' '), '') || ' ' ||
                coalesce(taxonomy_text, '') || ' ' ||
                coalesce(category_text, '')
              )
            ),
            'C'
          );

        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;
    `);

    await queryRunner.query(`
      ALTER TABLE products
        DROP COLUMN IF EXISTS search_keywords,
        DROP COLUMN IF EXISTS search_keywords_manual,
        DROP COLUMN IF EXISTS search_keywords_excluded;
    `);

    await queryRunner.query(`DROP TABLE IF EXISTS search_keyword_rules`);
  }
}
