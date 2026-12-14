import { BadRequestException } from '@nestjs/common';
import { SearchKeywordService } from './search-keyword.service';
import type { Repository } from 'typeorm';
import type { SearchKeywordRule } from '../../database/entities/search-keyword-rule.entity';
import type { Product } from '../../database/entities/product.entity';

describe('SearchKeywordService', () => {
  const tickRule: SearchKeywordRule = {
    id: 'rule-1',
    keyword: 'ยาเห็บ',
    matchTerms: ['bravecto'],
    isActive: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  const createService = ({
    rules = [tickRule],
    products = [] as Product[],
  }: {
    rules?: SearchKeywordRule[];
    products?: Product[];
  } = {}) => {
    const findRules = jest.fn(async () => rules);
    const ruleRepository = {
      find: findRules,
      findOne: jest.fn(
        async ({ where }: { where: { id?: string } }) =>
          rules.find((row) => row.id === where.id) ?? null,
      ),
      create: jest.fn((value) => value),
      save: jest.fn(async (value) => ({ id: 'new-rule', createdAt: new Date(), ...value })),
      delete: jest.fn(async () => ({ affected: 1 })),
      createQueryBuilder: jest.fn(() => ({
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getOne: jest.fn(async () => null),
      })),
    } as unknown as Repository<SearchKeywordRule>;

    const productRepository = {
      findOne: jest.fn(
        async ({ where }: { where: { id: string } }) =>
          products.find((p) => p.id === where.id) ?? null,
      ),
      save: jest.fn(async (product: Product) => product),
      createQueryBuilder: jest.fn(() => ({
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        leftJoin: jest.fn().mockReturnThis(),
        select: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        limit: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getMany: jest.fn(async () => []),
        getRawOne: jest.fn(async () => ({ brandName: null })),
      })),
    } as unknown as Repository<Product>;

    const redisService = {
      get: jest.fn(async () =>
        JSON.stringify(
          rules.map((r) => ({
            id: r.id,
            keyword: r.keyword,
            matchTerms: r.matchTerms,
            isActive: r.isActive,
            createdAt: r.createdAt,
            updatedAt: r.updatedAt,
          })),
        ),
      ),
      set: jest.fn(async () => undefined),
      del: jest.fn(async () => undefined),
    };

    return {
      service: new SearchKeywordService(ruleRepository, productRepository, redisService as never),
      productRepository,
    };
  };

  it('assigns keywords from rules on product save', async () => {
    const product: Product = {
      id: 'prod-1',
      name: 'Bravecto 2 เดือน',
      description: null,
      searchKeywords: [],
      searchKeywordsManual: [],
      searchKeywordsExcluded: [],
    } as Product;

    const { service } = createService();
    await service.assignKeywordsToProduct(product);

    expect(product.searchKeywords).toEqual(['ยาเห็บ']);
  });

  it('preserves learned keywords when reapplying dictionary rules', async () => {
    const product: Product = {
      id: 'prod-1',
      name: 'Bravecto 2 เดือน',
      description: null,
      searchKeywords: [],
      searchKeywordsManual: [],
      searchKeywordsExcluded: [],
      searchKeywordsLearned: ['อาหารแมวสูงวัย'],
    } as Product;

    const { service } = createService();
    await service.assignKeywordsToProduct(product);

    expect(product.searchKeywords).toEqual(['ยาเห็บ', 'อาหารแมวสูงวัย']);
  });

  it('rejects manual keyword not in active rule list', async () => {
    const product: Product = {
      id: 'prod-1',
      name: 'Test',
      description: null,
      brandRelation: null,
      searchKeywords: [],
      searchKeywordsManual: [],
      searchKeywordsExcluded: [],
      searchKeywordsLearned: [],
    } as Product;

    const { service, productRepository } = createService({ products: [product] });
    (productRepository.findOne as jest.Mock).mockResolvedValue(product);

    await expect(service.applyManualKeywords('prod-1', ['unknown'])).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});
