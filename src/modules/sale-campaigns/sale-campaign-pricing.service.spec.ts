import { SaleCampaignPricingService } from './sale-campaign-pricing.service';

describe('SaleCampaignPricingService', () => {
  const itemRepository = {
    createQueryBuilder: jest.fn(),
  };

  let service: SaleCampaignPricingService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new SaleCampaignPricingService(itemRepository as never);
  });

  describe('findActiveItemsForProducts', () => {
    const VALID_PRODUCT_UUID = 'c880a541-d7d9-4566-a4a8-73c27e68d2e3';

    it('returns empty when productIds is empty', async () => {
      await expect(service.findActiveItemsForProducts([])).resolves.toEqual([]);
      expect(itemRepository.createQueryBuilder).not.toHaveBeenCalled();
    });

    it('returns empty for non-UUID product ids without querying Postgres', async () => {
      await expect(service.findActiveItemsForProducts(['prod-001'])).resolves.toEqual([]);
      expect(itemRepository.createQueryBuilder).not.toHaveBeenCalled();
    });

    it('queries only valid UUIDs when the list is mixed', async () => {
      const where = jest.fn().mockReturnThis();
      itemRepository.createQueryBuilder.mockReturnValue({
        innerJoinAndSelect: jest.fn().mockReturnThis(),
        where,
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([]),
      });

      await service.findActiveItemsForProducts(['prod-001', VALID_PRODUCT_UUID]);

      expect(where).toHaveBeenCalledWith('item.product_id IN (:...productIds)', {
        productIds: [VALID_PRODUCT_UUID],
      });
    });
  });

  describe('resolveEffectiveUnitPrices', () => {
    it('returns catalog when there are no product ids', async () => {
      const result = await service.resolveEffectiveUnitPrices([]);
      expect(result.size).toBe(0);
    });

    it('applies winning campaign percent to catalog unit', async () => {
      const productId = 'a1b2c3d4-e5f6-4789-a012-3456789abcde';
      itemRepository.createQueryBuilder.mockReturnValue({
        innerJoinAndSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([
          {
            productId,
            variantId: null,
            discountPercent: 20,
            compareAtPrice: null,
            campaign: {
              id: 'c1b2c3d4-e5f6-4789-a012-3456789abcde',
              priority: 10,
              createdAt: new Date('2026-08-01T00:00:00.000Z'),
            },
          },
        ]),
      });

      const result = await service.resolveEffectiveUnitPrices([
        { productId, variantId: 'var-1', catalogUnit: 279 },
      ]);

      expect(result.get('var-1')).toEqual({
        catalogUnitPrice: 279,
        unitPrice: 223.2,
        saleCampaignId: 'c1b2c3d4-e5f6-4789-a012-3456789abcde',
        saleDiscountPercent: 20,
        compareAtPrice: null,
      });
    });
  });
});
