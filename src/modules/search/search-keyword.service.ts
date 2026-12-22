import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Product } from '../../database/entities/product.entity';
import { SearchKeywordRule } from '../../database/entities/search-keyword-rule.entity';
import { RedisService } from '../redis/redis.service';
import {
  buildProductSearchText,
  computeAutoKeywords,
  diffProductKeywordsFromDesired,
  mergeEffectiveKeywords,
} from './search-keyword-match.util';

const KEYWORD_RULES_CACHE_KEY = 'search:keyword_rules:v1';
const KEYWORD_RULES_CACHE_TTL_SECONDS = 60;
const MAX_MATCH_TERMS = 50;
const REAPPLY_BATCH_SIZE = 100;

export type SearchKeywordRuleRecord = {
  id: string;
  keyword: string;
  matchTerms: string[];
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
};

export type CreateSearchKeywordRuleInput = {
  keyword: string;
  matchTerms: string[];
  isActive?: boolean;
};

export type UpdateSearchKeywordRuleInput = {
  keyword?: string;
  matchTerms?: string[];
  isActive?: boolean;
};

export type ProductSearchKeywordsRecord = {
  productId: string;
  productName: string;
  searchKeywords: string[];
  searchKeywordsManual: string[];
  searchKeywordsExcluded: string[];
  searchKeywordsLearned: string[];
};

@Injectable()
export class SearchKeywordService {
  constructor(
    @InjectRepository(SearchKeywordRule)
    private readonly ruleRepository: Repository<SearchKeywordRule>,
    @InjectRepository(Product)
    private readonly productRepository: Repository<Product>,
    private readonly redisService: RedisService,
  ) {}

  async findAll(): Promise<SearchKeywordRuleRecord[]> {
    const rows = await this.ruleRepository.find({ order: { updatedAt: 'DESC' } });
    return rows.map((row) => this.toRecord(row));
  }

  async create(input: CreateSearchKeywordRuleInput): Promise<SearchKeywordRuleRecord> {
    const keyword = this.sanitizeKeyword(input.keyword);
    const matchTerms = this.normalizeMatchTerms(input.matchTerms);

    await this.assertKeywordUnique(keyword);

    const row = await this.ruleRepository.save(
      this.ruleRepository.create({
        keyword,
        matchTerms,
        isActive: input.isActive ?? true,
      }),
    );

    await this.invalidateCache();
    return this.toRecord(row);
  }

  async update(id: string, input: UpdateSearchKeywordRuleInput): Promise<SearchKeywordRuleRecord> {
    const row = await this.ruleRepository.findOne({ where: { id } });
    if (!row) {
      throw new BadRequestException('Keyword rule not found');
    }

    if (input.keyword !== undefined) {
      const keyword = this.sanitizeKeyword(input.keyword);
      if (keyword.toLowerCase() !== row.keyword.toLowerCase()) {
        await this.assertKeywordUnique(keyword, id);
      }
      row.keyword = keyword;
    }
    if (input.matchTerms !== undefined) {
      row.matchTerms = this.normalizeMatchTerms(input.matchTerms);
    }
    if (input.isActive !== undefined) {
      row.isActive = input.isActive;
    }

    const saved = await this.ruleRepository.save(row);
    await this.invalidateCache();
    return this.toRecord(saved);
  }

  async delete(id: string): Promise<boolean> {
    const result = await this.ruleRepository.delete({ id });
    await this.invalidateCache();
    return (result.affected ?? 0) > 0;
  }

  async getProductKeywords(productId: string): Promise<ProductSearchKeywordsRecord> {
    const product = await this.productRepository.findOne({ where: { id: productId } });
    if (!product) {
      throw new BadRequestException('Product not found');
    }

    return {
      productId: product.id,
      productName: product.name,
      searchKeywords: product.searchKeywords ?? [],
      searchKeywordsManual: product.searchKeywordsManual ?? [],
      searchKeywordsExcluded: product.searchKeywordsExcluded ?? [],
      searchKeywordsLearned: product.searchKeywordsLearned ?? [],
    };
  }

  async searchProductsForKeywordAdmin(
    query: string,
    limit = 20,
  ): Promise<ProductSearchKeywordsRecord[]> {
    const trimmed = query.trim();
    if (!trimmed) {
      return [];
    }

    const capped = Math.min(Math.max(limit, 1), 50);
    const products = await this.productRepository
      .createQueryBuilder('product')
      .where('product.deleted_at IS NULL')
      .andWhere('product.name ILIKE :q', { q: `%${trimmed}%` })
      .orderBy('product.updated_at', 'DESC')
      .limit(capped)
      .getMany();

    return products.map((product) => ({
      productId: product.id,
      productName: product.name,
      searchKeywords: product.searchKeywords ?? [],
      searchKeywordsManual: product.searchKeywordsManual ?? [],
      searchKeywordsExcluded: product.searchKeywordsExcluded ?? [],
      searchKeywordsLearned: product.searchKeywordsLearned ?? [],
    }));
  }

  async applyManualKeywords(
    productId: string,
    desiredKeywords: string[],
  ): Promise<ProductSearchKeywordsRecord> {
    const product = await this.productRepository.findOne({
      where: { id: productId },
      relations: { brandRelation: true },
    });
    if (!product) {
      throw new BadRequestException('Product not found');
    }

    const rules = await this.loadActiveRules();
    const allowed = new Set(rules.map((rule) => rule.keyword));
    const learnedSet = new Set(product.searchKeywordsLearned ?? []);

    for (const keyword of desiredKeywords) {
      const trimmed = keyword.trim();
      if (trimmed && !allowed.has(trimmed) && !learnedSet.has(trimmed)) {
        throw new BadRequestException(`Unknown keyword: ${trimmed}`);
      }
    }

    const productText = buildProductSearchText({
      name: product.name,
      description: product.description,
      brandName: product.brandRelation?.name ?? null,
    });
    const autoKeywords = computeAutoKeywords(productText, rules);

    const { manual, excluded } = diffProductKeywordsFromDesired({
      desiredKeywords,
      autoKeywords,
      learnedKeywords: product.searchKeywordsLearned ?? [],
      previousManual: product.searchKeywordsManual ?? [],
      previousExcluded: product.searchKeywordsExcluded ?? [],
      allowedKeywords: allowed,
    });

    product.searchKeywordsManual = manual;
    product.searchKeywordsExcluded = excluded;
    product.searchKeywords = mergeEffectiveKeywords({
      autoKeywords,
      manualAdditions: manual,
      learnedKeywords: product.searchKeywordsLearned ?? [],
      excluded,
      allowedKeywords: allowed,
    });

    const saved = await this.productRepository.save(product);
    return {
      productId: saved.id,
      productName: saved.name,
      searchKeywords: saved.searchKeywords ?? [],
      searchKeywordsManual: saved.searchKeywordsManual ?? [],
      searchKeywordsExcluded: saved.searchKeywordsExcluded ?? [],
      searchKeywordsLearned: saved.searchKeywordsLearned ?? [],
    };
  }

  async assignKeywordsToProduct(product: Product): Promise<void> {
    const rules = await this.loadActiveRules();
    const productText = buildProductSearchText({
      name: product.name,
      description: product.description,
      brandName: product.brandRelation?.name ?? null,
    });

    const autoKeywords = computeAutoKeywords(productText, rules);
    const allowed = new Set(rules.map((rule) => rule.keyword));

    const manual = (product.searchKeywordsManual ?? []).filter((k) => allowed.has(k));

    product.searchKeywordsManual = manual;
    product.searchKeywords = mergeEffectiveKeywords({
      autoKeywords,
      manualAdditions: manual,
      learnedKeywords: product.searchKeywordsLearned ?? [],
      excluded: product.searchKeywordsExcluded ?? [],
      allowedKeywords: allowed,
    });
  }

  async reapplyAll(): Promise<{ updated: number }> {
    let updated = 0;
    let cursor: string | undefined;

    for (;;) {
      const qb = this.productRepository
        .createQueryBuilder('product')
        .leftJoinAndSelect('product.brandRelation', 'brand')
        .where('product.deleted_at IS NULL')
        .orderBy('product.id', 'ASC')
        .take(REAPPLY_BATCH_SIZE);

      if (cursor) {
        qb.andWhere('product.id > :cursor', { cursor });
      }

      const batch = await qb.getMany();
      if (batch.length === 0) {
        break;
      }

      for (const product of batch) {
        await this.assignKeywordsToProduct(product);
      }

      await this.productRepository.save(batch);
      updated += batch.length;
      cursor = batch[batch.length - 1]?.id;
    }

    return { updated };
  }

  private async assertKeywordUnique(keyword: string, excludeId?: string): Promise<void> {
    const qb = this.ruleRepository
      .createQueryBuilder('rule')
      .where('lower(trim(rule.keyword)) = lower(trim(:keyword))', { keyword });

    if (excludeId) {
      qb.andWhere('rule.id != :excludeId', { excludeId });
    }

    const existing = await qb.getOne();
    if (existing) {
      throw new BadRequestException('Keyword already exists');
    }
  }

  private sanitizeKeyword(keyword: string): string {
    const trimmed = keyword.trim().replace(/\s+/g, ' ');
    if (!trimmed) {
      throw new BadRequestException('Keyword is required');
    }
    if (/[<>;]/.test(trimmed)) {
      throw new BadRequestException('Keyword contains invalid characters');
    }
    return trimmed.slice(0, 100);
  }

  normalizeMatchTerms(terms: string[]): string[] {
    if (!Array.isArray(terms)) {
      throw new BadRequestException('Match terms are required');
    }

    const normalized = [
      ...new Set(
        terms
          .map((term) => term.trim().replace(/\s+/g, ' '))
          .filter(Boolean)
          .map((term) => term.slice(0, 100)),
      ),
    ];

    if (normalized.length > MAX_MATCH_TERMS) {
      throw new BadRequestException(`Match terms must not exceed ${MAX_MATCH_TERMS}`);
    }

    return normalized;
  }

  private async loadActiveRules(): Promise<SearchKeywordRuleRecord[]> {
    const cached = await this.redisService.get(KEYWORD_RULES_CACHE_KEY);
    if (cached) {
      return JSON.parse(cached) as SearchKeywordRuleRecord[];
    }

    const rows = await this.ruleRepository.find({
      where: { isActive: true },
      order: { keyword: 'ASC' },
    });

    const payload = rows.map((row) => this.toRecord(row));
    await this.redisService.set(
      KEYWORD_RULES_CACHE_KEY,
      JSON.stringify(payload),
      KEYWORD_RULES_CACHE_TTL_SECONDS,
    );

    return payload;
  }

  private async invalidateCache(): Promise<void> {
    await this.redisService.del(KEYWORD_RULES_CACHE_KEY);
  }

  private toRecord(row: SearchKeywordRule): SearchKeywordRuleRecord {
    return {
      id: row.id,
      keyword: row.keyword,
      matchTerms: row.matchTerms,
      isActive: row.isActive,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }
}
