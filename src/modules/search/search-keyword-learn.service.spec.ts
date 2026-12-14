import { SearchKeywordLearnService } from './search-keyword-learn.service';
import type { Product } from '../../database/entities/product.entity';
import type { Repository } from 'typeorm';
import type { SearchKeywordService } from './search-keyword.service';
import type { SearchKeywordSignal } from '../../database/entities/search-keyword-signal.entity';

describe('SearchKeywordLearnService', () => {
  const product: Product = {
    id: 'prod-1',
    name: 'Royal Canin Indoor 7+',
    description: null,
    deletedAt: null,
    searchKeywords: [],
    searchKeywordsManual: [],
    searchKeywordsExcluded: [],
    searchKeywordsLearned: [],
    brandRelation: null,
  } as Product;

  const createService = (sessionCount: number) => {
    const signalRepository = {
      save: jest.fn(async () => ({ id: 'sig-1' })),
      create: jest.fn((value) => value),
      createQueryBuilder: jest.fn(() => ({
        select: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getRawOne: jest.fn(async () => ({ cnt: String(sessionCount) })),
      })),
    } as unknown as Repository<SearchKeywordSignal>;

    const productRepository = {
      findOne: jest.fn(async () => ({ ...product })),
      save: jest.fn(async (row: Product) => row),
    } as unknown as Repository<Product>;

    const assignKeywordsToProduct = jest.fn(async (row: Product) => {
      row.searchKeywords = [...(row.searchKeywordsLearned ?? [])];
    });
    const searchKeywordService = {
      assignKeywordsToProduct,
    } as unknown as SearchKeywordService;

    return {
      service: new SearchKeywordLearnService(
        signalRepository,
        productRepository,
        searchKeywordService,
      ),
      productRepository,
      assignKeywordsToProduct,
    };
  };

  it('does not promote before five distinct sessions', async () => {
    const { service, assignKeywordsToProduct } = createService(4);
    const result = await service.recordSignal({
      productId: 'prod-1',
      query: 'อาหารแมวสูงวัย',
      sessionId: 'session-4',
      source: 'product_view',
    });

    expect(result).toEqual({ recorded: true, promoted: false });
    expect(assignKeywordsToProduct).not.toHaveBeenCalled();
  });

  it('promotes learned keyword on fifth session', async () => {
    const { service, productRepository, assignKeywordsToProduct } = createService(5);
    const result = await service.recordSignal({
      productId: 'prod-1',
      query: 'อาหารแมวสูงวัย',
      sessionId: 'session-5',
      source: 'product_view',
    });

    expect(result).toEqual({ recorded: true, promoted: true });
    expect(assignKeywordsToProduct).toHaveBeenCalled();
    const saved = (productRepository.save as jest.Mock).mock.calls[0][0] as Product;
    expect(saved.searchKeywordsLearned).toEqual(['อาหารแมวสูงวัย']);
  });

  it('skips promotion when query is already in product name', async () => {
    const { service } = createService(5);
    const result = await service.recordSignal({
      productId: 'prod-1',
      query: 'Indoor',
      sessionId: 'session-1',
      source: 'product_view',
    });

    expect(result).toEqual({ recorded: false, promoted: false });
  });
});
