import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { QueryFailedError, Repository } from 'typeorm';
import { Product } from '../../database/entities/product.entity';
import { SearchKeywordSignal } from '../../database/entities/search-keyword-signal.entity';
import {
  isQueryRedundantWithProductName,
  normalizeSearchQueryForLearning,
  SEARCH_KEYWORD_LEARN_MAX_PER_PRODUCT,
  SEARCH_KEYWORD_LEARN_SESSION_THRESHOLD,
  type SearchKeywordSignalSource,
} from './search-keyword-learn.util';
import { SearchKeywordService } from './search-keyword.service';

export type RecordSearchKeywordSignalInput = {
  productId: string;
  query: string;
  sessionId: string;
  source: SearchKeywordSignalSource;
};

export type RecordSearchKeywordSignalResult = {
  recorded: boolean;
  promoted: boolean;
};

const ALLOWED_SOURCES = new Set<SearchKeywordSignalSource>([
  'product_view',
  'add_to_cart',
  'zero_result_followup',
]);

@Injectable()
export class SearchKeywordLearnService {
  constructor(
    @InjectRepository(SearchKeywordSignal)
    private readonly signalRepository: Repository<SearchKeywordSignal>,
    @InjectRepository(Product)
    private readonly productRepository: Repository<Product>,
    private readonly searchKeywordService: SearchKeywordService,
  ) {}

  async recordSignal(
    input: RecordSearchKeywordSignalInput,
  ): Promise<RecordSearchKeywordSignalResult> {
    const sessionId = input.sessionId?.trim().slice(0, 64);
    if (!sessionId) {
      return { recorded: false, promoted: false };
    }

    if (!ALLOWED_SOURCES.has(input.source)) {
      throw new BadRequestException('Invalid search keyword signal source');
    }

    const normalizedQuery = normalizeSearchQueryForLearning(input.query);
    if (!normalizedQuery) {
      return { recorded: false, promoted: false };
    }

    const product = await this.productRepository.findOne({
      where: { id: input.productId },
      relations: { brandRelation: true },
    });

    if (!product || product.deletedAt) {
      return { recorded: false, promoted: false };
    }

    if (isQueryRedundantWithProductName(normalizedQuery, product.name)) {
      return { recorded: false, promoted: false };
    }

    const learned = product.searchKeywordsLearned ?? [];
    const excluded = new Set(product.searchKeywordsExcluded ?? []);

    if (learned.includes(normalizedQuery) || excluded.has(normalizedQuery)) {
      return { recorded: false, promoted: false };
    }

    if (learned.length >= SEARCH_KEYWORD_LEARN_MAX_PER_PRODUCT) {
      await this.tryInsertSignal(normalizedQuery, product.id, sessionId, input.source);
      return { recorded: true, promoted: false };
    }

    const inserted = await this.tryInsertSignal(
      normalizedQuery,
      product.id,
      sessionId,
      input.source,
    );

    if (!inserted) {
      return { recorded: false, promoted: false };
    }

    const sessionCount = await this.countDistinctSessions(normalizedQuery, product.id);
    if (sessionCount < SEARCH_KEYWORD_LEARN_SESSION_THRESHOLD) {
      return { recorded: true, promoted: false };
    }

    await this.promoteLearnedKeyword(product, normalizedQuery);
    return { recorded: true, promoted: true };
  }

  private async tryInsertSignal(
    normalizedQuery: string,
    productId: string,
    sessionId: string,
    source: SearchKeywordSignalSource,
  ): Promise<boolean> {
    try {
      await this.signalRepository.save(
        this.signalRepository.create({
          normalizedQuery,
          productId,
          sessionId,
          source,
        }),
      );
      return true;
    } catch (error) {
      if (
        error instanceof QueryFailedError &&
        (error as QueryFailedError & { code?: string }).code === '23505'
      ) {
        return false;
      }
      if (
        error instanceof QueryFailedError &&
        (error.driverError as { code?: string } | undefined)?.code === '23505'
      ) {
        return false;
      }
      throw error;
    }
  }

  private async countDistinctSessions(normalizedQuery: string, productId: string): Promise<number> {
    const row = await this.signalRepository
      .createQueryBuilder('signal')
      .select('COUNT(DISTINCT signal.session_id)', 'cnt')
      .where('signal.normalized_query = :normalizedQuery', { normalizedQuery })
      .andWhere('signal.product_id = :productId', { productId })
      .getRawOne<{ cnt: string }>();

    return Number(row?.cnt ?? 0);
  }

  private async promoteLearnedKeyword(product: Product, normalizedQuery: string): Promise<void> {
    const learned = product.searchKeywordsLearned ?? [];
    if (
      learned.includes(normalizedQuery) ||
      learned.length >= SEARCH_KEYWORD_LEARN_MAX_PER_PRODUCT
    ) {
      return;
    }

    product.searchKeywordsLearned = [...learned, normalizedQuery].sort((a, b) =>
      a.localeCompare(b, 'th'),
    );

    await this.searchKeywordService.assignKeywordsToProduct(product);
    await this.productRepository.save(product);
  }
}
