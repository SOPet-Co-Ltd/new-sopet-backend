import { BadRequestException } from '@nestjs/common';
import { validate } from 'class-validator';
import {
  PromotionsService,
  PromotionCustomerIdentity,
  ValidateCodeOptions,
  ValidateCodeResult,
} from './promotions.service';
import {
  MAX_VALIDATE_PROMOTIONS_TARGETS,
  ValidatePromotionsInput,
  ValidatePromotionsTargetInput,
} from './promotions.inputs';
import { PromotionScope, PromotionType } from '../../database/entities/promotion.entity';
import { OrderStatus } from '../../database/entities/enums/order.enums';
import { mapPromotion } from '../../graphql/models/mappers';

/**
 * Call site for validateCode(…, options) with mode/lines/eligibility fields.
 */
async function validateCodeExtended(
  service: PromotionsService,
  code: string,
  subtotal: number,
  storeId: string | undefined,
  customer: PromotionCustomerIdentity | undefined,
  options: ValidateCodeOptions,
): Promise<ValidateCodeResult> {
  return service.validateCode(code, subtotal, storeId, customer, options);
}

type ApplyStackedResult = {
  promotions: unknown[];
  discountAmount: number;
  discountsByPromotionId: Record<string, number>;
  freeUnits: number;
};

/**
 * Call site for applyStackedPromotions(…, options with lines).
 */
async function applyStackedExtended(
  service: PromotionsService,
  subtotal: number,
  storeSubtotals: Map<string, number>,
  platformCode: string | undefined,
  storeCodes: string[] | undefined,
  customer: PromotionCustomerIdentity | undefined,
  options: ValidateCodeOptions,
): Promise<ApplyStackedResult> {
  return service.applyStackedPromotions(
    subtotal,
    storeSubtotals,
    platformCode,
    storeCodes,
    customer,
    options,
  );
}

describe('PromotionsService', () => {
  const mockPromotion = {
    id: 'promo-1',
    code: 'WELCOME10',
    name: 'Welcome 10%',
    type: PromotionType.PERCENTAGE,
    scope: PromotionScope.PLATFORM,
    discountValue: 10,
    minPurchaseAmount: null,
    maxDiscountAmount: null,
    usageLimit: null,
    usagePerCustomer: 1,
    usageCount: 0,
    isActive: true,
    autoApply: false,
    showInPromotionList: true,
    priority: 0,
    startsAt: null,
    expiresAt: null,
    storeId: null,
    deletedAt: null,
    conditions: {},
  };

  let service: PromotionsService;
  let promotionRepository: {
    findOne: jest.Mock;
    findAndCount: jest.Mock;
    createQueryBuilder: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
    softRemove: jest.Mock;
  };
  let promotionUsageRepository: {
    createQueryBuilder: jest.Mock;
  };
  let productRepository: {
    findOne: jest.Mock;
  };
  let customerRepository: {
    findOne: jest.Mock;
  };
  let orderRepository: {
    createQueryBuilder: jest.Mock;
  };
  let usageQueryBuilder: {
    innerJoin: jest.Mock;
    leftJoin: jest.Mock;
    where: jest.Mock;
    andWhere: jest.Mock;
    getCount: jest.Mock;
  };
  let orderQueryBuilder: {
    where: jest.Mock;
    andWhere: jest.Mock;
    getCount: jest.Mock;
  };

  const hoursAgo = (hours: number) => new Date(Date.now() - hours * 60 * 60 * 1000);
  const daysAgo = (days: number) => hoursAgo(days * 24);

  beforeEach(() => {
    usageQueryBuilder = {
      innerJoin: jest.fn().mockReturnThis(),
      leftJoin: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getCount: jest.fn().mockResolvedValue(0),
    };
    promotionUsageRepository = {
      createQueryBuilder: jest.fn().mockReturnValue(usageQueryBuilder),
    };
    promotionRepository = {
      findOne: jest.fn().mockResolvedValue(mockPromotion),
      findAndCount: jest.fn(),
      createQueryBuilder: jest.fn(),
      create: jest.fn(),
      save: jest.fn(),
      softRemove: jest.fn(),
    };
    productRepository = {
      findOne: jest.fn().mockResolvedValue({ id: 'product-p', storeId: 'store-1' }),
    };
    orderQueryBuilder = {
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getCount: jest.fn().mockResolvedValue(0),
    };
    orderRepository = {
      createQueryBuilder: jest.fn().mockReturnValue(orderQueryBuilder),
    };
    customerRepository = {
      findOne: jest.fn().mockImplementation(({ where }: { where: { id: string } }) => {
        const id = where?.id;
        if (id === 'cust-paid') {
          return Promise.resolve({ id, createdAt: daysAgo(1), deletedAt: null });
        }
        if (id === 'cust-non-paid-only') {
          return Promise.resolve({ id, createdAt: daysAgo(1), deletedAt: null });
        }
        if (id === 'cust-old') {
          return Promise.resolve({ id, createdAt: daysAgo(8), deletedAt: null });
        }
        if (id === 'cust-eligible') {
          return Promise.resolve({ id, createdAt: daysAgo(1), deletedAt: null });
        }
        if (id === 'cust-age-boundary') {
          // Exactly at inclusive end for nDays=7: createdAt = now - 7×24h
          return Promise.resolve({ id, createdAt: daysAgo(7), deletedAt: null });
        }
        return Promise.resolve(null);
      }),
    };
    // Default: no paid-path orders; cust-paid overrides in case-1 tests
    orderQueryBuilder.getCount.mockImplementation(() => {
      const calls = orderQueryBuilder.where.mock.calls as Array<
        [string, { customerId?: string } | undefined]
      >;
      const last = calls[calls.length - 1];
      const customerId = last?.[1]?.customerId;
      if (customerId === 'cust-paid') {
        return Promise.resolve(1);
      }
      return Promise.resolve(0);
    });

    service = new PromotionsService(
      promotionRepository as never,
      promotionUsageRepository as never,
      productRepository as never,
      customerRepository as never,
      orderRepository as never,
    );
  });

  it('paginates platform promotions and caps the page size', async () => {
    promotionRepository.findAndCount.mockResolvedValue([[mockPromotion], 1]);

    const result = await service.findPlatform(1, 500);

    expect(promotionRepository.findAndCount).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 0, take: 100 }),
    );
    expect(result.items).toEqual([mockPromotion]);
    expect(result.pagination).toEqual({ page: 1, limit: 100, total: 1, totalPages: 1 });
  });

  it('validates a percentage promotion', async () => {
    const result = await service.validateCode('WELCOME10', 1000);
    expect(result.discountAmount).toBe(100);
    expect(result.promotion.code).toBe('WELCOME10');
  });

  it('throws for invalid promotion code', async () => {
    promotionRepository.findOne.mockResolvedValue(null);
    await expect(service.validateCode('INVALID', 100)).rejects.toThrow(BadRequestException);
  });

  it('stacks platform and store promotions', async () => {
    const storePromo = {
      ...mockPromotion,
      id: 'promo-2',
      code: 'STORE5',
      scope: PromotionScope.STORE,
      storeId: 'store-1',
      discountValue: 5,
    };

    promotionRepository.findOne.mockImplementation(({ where }: { where: { code: string } }) => {
      if (where.code === 'WELCOME10') {
        return Promise.resolve(mockPromotion);
      }
      if (where.code === 'STORE5') {
        return Promise.resolve(storePromo);
      }
      return Promise.resolve(null);
    });

    const storeSubtotals = new Map([['store-1', 500]]);
    const result = await service.applyStackedPromotions(1000, storeSubtotals, 'WELCOME10', [
      'STORE5',
    ]);

    expect(result.promotions).toHaveLength(2);
    // Store 5% of 500 = 25; platform 10% of post-store order merchandise (975) = 97.5
    expect(result.discountsByPromotionId).toEqual({
      'promo-2': 25,
      'promo-1': 97.5,
    });
    expect(result.discountAmount).toBe(122.5);
  });

  it('MS-031: rejects platform code when minPurchase fails on post-store merchandise', async () => {
    const storeFixed = {
      ...mockPromotion,
      id: 'store-fix',
      code: 'STORE200',
      scope: PromotionScope.STORE,
      storeId: 'store-1',
      type: PromotionType.FIXED_AMOUNT,
      discountValue: 200,
    };
    const platformMin = {
      ...mockPromotion,
      id: 'plat-min',
      code: 'PLAT500',
      scope: PromotionScope.PLATFORM,
      type: PromotionType.FIXED_AMOUNT,
      discountValue: 150,
      minPurchaseAmount: 500,
    };

    promotionRepository.findOne.mockImplementation(({ where }: { where: { code: string } }) => {
      if (where.code === 'STORE200') return Promise.resolve(storeFixed);
      if (where.code === 'PLAT500') return Promise.resolve(platformMin);
      return Promise.resolve(null);
    });

    const storeSubtotals = new Map([['store-1', 600]]);
    await expect(
      service.applyStackedPromotions(600, storeSubtotals, 'PLAT500', ['STORE200']),
    ).rejects.toMatchObject({
      response: { code: 'PROMOTION_MIN_PURCHASE', promotionCode: 'PLAT500' },
    });
  });

  it('MS-031: applies platform code when post-store merchandise still meets minimum', async () => {
    const storeFixed = {
      ...mockPromotion,
      id: 'store-fix',
      code: 'STORE200',
      scope: PromotionScope.STORE,
      storeId: 'store-1',
      type: PromotionType.FIXED_AMOUNT,
      discountValue: 200,
    };
    const platformMin = {
      ...mockPromotion,
      id: 'plat-min',
      code: 'PLAT500',
      scope: PromotionScope.PLATFORM,
      type: PromotionType.FIXED_AMOUNT,
      discountValue: 150,
      minPurchaseAmount: 500,
    };

    promotionRepository.findOne.mockImplementation(({ where }: { where: { code: string } }) => {
      if (where.code === 'STORE200') return Promise.resolve(storeFixed);
      if (where.code === 'PLAT500') return Promise.resolve(platformMin);
      return Promise.resolve(null);
    });

    const storeSubtotals = new Map([['store-1', 750]]);
    const result = await service.applyStackedPromotions(750, storeSubtotals, 'PLAT500', [
      'STORE200',
    ]);

    expect(result.promotions).toHaveLength(2);
    expect(result.discountsByPromotionId).toEqual({
      'store-fix': 200,
      'plat-min': 150,
    });
    expect(result.discountAmount).toBe(350);
  });

  it('resolves a mixed-case stored code after the stack uppercases the request', async () => {
    const stored = { ...mockPromotion, code: 'Welcome10-stx-1' };
    promotionRepository.findOne.mockResolvedValue(null);
    const qb = {
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getOne: jest.fn().mockResolvedValue(stored),
    };
    promotionRepository.createQueryBuilder = jest.fn().mockReturnValue(qb);

    const result = await service.applyStackedPromotions(1000, new Map(), 'Welcome10-stx-1', []);

    expect(result.promotions).toEqual([stored]);
    expect(result.discountAmount).toBe(100);
    expect(qb.getOne).toHaveBeenCalled();
  });

  it('rejects duplicate platform codes in stack (MS-015)', async () => {
    await expect(
      service.applyStackedPromotions(1000, new Map(), ['SAVE10', 'SAVE10'], []),
    ).rejects.toMatchObject({
      response: { code: 'DUPLICATE_PROMOTION', promotionCode: 'SAVE10' },
    });
  });

  it('rejects two platform product codes in one lane (MS-010)', async () => {
    const pct10 = { ...mockPromotion, id: 'pct', code: 'PCT10', discountValue: 10 };
    const fix50 = {
      ...mockPromotion,
      id: 'fix',
      code: 'FIX50',
      type: PromotionType.FIXED_AMOUNT,
      discountValue: 50,
    };
    promotionRepository.findOne.mockImplementation(({ where }: { where: { code: string } }) => {
      if (where.code === 'PCT10') return Promise.resolve(pct10);
      if (where.code === 'FIX50') return Promise.resolve(fix50);
      return Promise.resolve(null);
    });

    await expect(
      service.applyStackedPromotions(1000, new Map(), ['PCT10', 'FIX50'], []),
    ).rejects.toMatchObject({
      response: { code: 'PROMOTION_STACK_LIMIT', promotionCode: 'FIX50' },
    });
  });

  it('allows one platform product and one platform shipping promo in the same lane', async () => {
    const pct10 = { ...mockPromotion, id: 'pct', code: 'PCT10', discountValue: 10 };
    const freeShip = {
      ...mockPromotion,
      id: 'ship',
      code: 'FREESHIP',
      type: PromotionType.FREE_SHIPPING,
      discountValue: 0,
    };
    promotionRepository.findOne.mockImplementation(({ where }: { where: { code: string } }) => {
      if (where.code === 'PCT10') return Promise.resolve(pct10);
      if (where.code === 'FREESHIP') return Promise.resolve(freeShip);
      return Promise.resolve(null);
    });

    const result = await applyStackedExtended(
      service,
      1000,
      new Map(),
      ['PCT10', 'FREESHIP'],
      [],
      undefined,
      { mode: 'apply', shippingFee: 80 },
    );

    expect(result.promotions).toHaveLength(2);
    expect(result.discountAmount).toBe(180);
  });

  it('rejects two store product codes on the same store lane', async () => {
    const s10 = {
      ...mockPromotion,
      id: 's10',
      code: 'S10',
      scope: PromotionScope.STORE,
      storeId: 'store-1',
      discountValue: 10,
    };
    const s50 = {
      ...mockPromotion,
      id: 's50',
      code: 'S50',
      type: PromotionType.FIXED_AMOUNT,
      scope: PromotionScope.STORE,
      storeId: 'store-1',
      discountValue: 50,
    };
    promotionRepository.findOne.mockImplementation(({ where }: { where: { code: string } }) => {
      if (where.code === 'S10') return Promise.resolve(s10);
      if (where.code === 'S50') return Promise.resolve(s50);
      return Promise.resolve(null);
    });

    await expect(
      service.applyStackedPromotions(500, new Map([['store-1', 500]]), [], ['S10', 'S50']),
    ).rejects.toMatchObject({
      response: { code: 'PROMOTION_STACK_LIMIT', promotionCode: 'S50' },
    });
  });

  it('allows one product promo per store when codes belong to different stores', async () => {
    const s1 = {
      ...mockPromotion,
      id: 's1',
      code: 'S1',
      scope: PromotionScope.STORE,
      storeId: 'store-a',
      discountValue: 10,
    };
    const t1 = {
      ...mockPromotion,
      id: 't1',
      code: 'T1',
      scope: PromotionScope.STORE,
      storeId: 'store-b',
      discountValue: 10,
    };
    promotionRepository.findOne.mockImplementation(({ where }: { where: { code: string } }) => {
      if (where.code === 'S1') return Promise.resolve(s1);
      if (where.code === 'T1') return Promise.resolve(t1);
      return Promise.resolve(null);
    });

    const result = await service.applyStackedPromotions(
      1000,
      new Map([
        ['store-a', 500],
        ['store-b', 500],
      ]),
      [],
      ['S1', 'T1'],
    );

    expect(result.promotions).toHaveLength(2);
    expect(result.discountAmount).toBe(100);
  });

  it('applyStackedPromotions skips BxGy freeUnits=0 without aborting (I001c)', async () => {
    const bxgyPromo = {
      ...mockPromotion,
      id: 'promo-bxgy-skip',
      code: 'BXGYSKIP',
      type: PromotionType.BUY_X_GET_Y,
      discountValue: 0,
      conditions: { productId: 'product-p', buyQuantity: 2, getQuantity: 1 },
    };
    promotionRepository.findOne.mockResolvedValue(bxgyPromo);

    const result = await applyStackedExtended(
      service,
      200,
      new Map(),
      'BXGYSKIP',
      undefined,
      undefined,
      {
        mode: 'apply',
        lines: [{ productId: 'product-p', variantId: 'a', quantity: 2, unitPrice: 100 }],
      },
    );

    expect(result.promotions).toHaveLength(0);
    expect(result.discountAmount).toBe(0);
    expect(result.discountsByPromotionId).toEqual({});
    expect(result.freeUnits).toBe(0);
  });

  it('rejects expired promotion', async () => {
    promotionRepository.findOne.mockResolvedValue({
      ...mockPromotion,
      expiresAt: new Date('2020-01-01'),
    });

    await expect(service.validateCode('WELCOME10', 100)).rejects.toMatchObject({
      response: { code: 'PROMOTION_EXPIRED' },
    });
  });

  it('rejects promotion below min purchase', async () => {
    promotionRepository.findOne.mockResolvedValue({
      ...mockPromotion,
      minPurchaseAmount: 500,
    });

    await expect(service.validateCode('WELCOME10', 100)).rejects.toMatchObject({
      response: {
        code: 'PROMOTION_MIN_PURCHASE',
        details: { minPurchaseAmount: 500, shortfall: 400 },
      },
    });
  });

  it('rejects free shipping when merchandise is under 2000 even if the fee would be discounted', async () => {
    promotionRepository.findOne.mockResolvedValue({
      ...mockPromotion,
      code: 'FREESHIP',
      type: PromotionType.FREE_SHIPPING,
      discountValue: 0,
      minPurchaseAmount: '2000.00',
    });

    await expect(
      validateCodeExtended(service, 'FREESHIP', 1647, undefined, undefined, { shippingFee: 35 }),
    ).rejects.toMatchObject({ response: { code: 'PROMOTION_MIN_PURCHASE' } });
  });

  it('rejects promotion when total usage limit is reached', async () => {
    promotionRepository.findOne.mockResolvedValue({
      ...mockPromotion,
      usageLimit: 10,
      usageCount: 10,
    });

    await expect(service.validateCode('WELCOME10', 100)).rejects.toMatchObject({
      response: { code: 'PROMOTION_LIMIT' },
    });
  });

  it('rejects promotion when customer usage limit is reached', async () => {
    promotionRepository.findOne.mockResolvedValue({
      ...mockPromotion,
      usagePerCustomer: 1,
    });
    usageQueryBuilder.getCount.mockResolvedValue(1);

    await expect(
      service.validateCode('WELCOME10', 100, undefined, { customerId: 'cust-1' }),
    ).rejects.toMatchObject({
      response: { code: 'PROMOTION_CUSTOMER_LIMIT' },
    });
  });

  it('iss-0085: ignores cancelled and refunded orders when counting per-customer usage', async () => {
    promotionRepository.findOne.mockResolvedValue({
      ...mockPromotion,
      usagePerCustomer: 1,
    });
    usageQueryBuilder.getCount.mockResolvedValue(0);

    const result = await service.validateCode('WELCOME10', 1000, undefined, {
      customerId: 'cust-1',
    });

    expect(result.discountAmount).toBe(100);
    expect(usageQueryBuilder.andWhere).toHaveBeenCalledWith(
      'placedOrder.status NOT IN (:...releasedStatuses)',
      { releasedStatuses: [OrderStatus.CANCELLED, OrderStatus.REFUNDED] },
    );
  });

  it('rejects promotion when guest phone usage limit is reached', async () => {
    promotionRepository.findOne.mockResolvedValue({
      ...mockPromotion,
      usagePerCustomer: 2,
    });
    usageQueryBuilder.getCount.mockResolvedValue(2);

    await expect(
      service.validateCode('WELCOME10', 100, undefined, { guestPhone: '+66812345678' }),
    ).rejects.toMatchObject({
      response: { code: 'PROMOTION_CUSTOMER_LIMIT' },
    });
  });

  it('guest phone usage limit matches local and legacy +66 order rows', async () => {
    promotionRepository.findOne.mockResolvedValue({
      ...mockPromotion,
      usagePerCustomer: 1,
    });
    usageQueryBuilder.getCount.mockResolvedValue(1);

    await service.validateCode(
      'WELCOME10',
      100,
      undefined,
      { guestPhone: '+66812345678' },
      {
        mode: 'preview',
      },
    );

    expect(usageQueryBuilder.andWhere).toHaveBeenCalledWith(
      expect.stringContaining('placedOrder.guest_phone IN (:...guestPhones)'),
      expect.objectContaining({
        guestPhones: expect.arrayContaining(['0812345678', '+66812345678', '081-234-5678']),
      }),
    );
    expect(usageQueryBuilder.andWhere).toHaveBeenCalledWith(
      expect.stringContaining('usageCustomer.phone IN (:...guestPhones)'),
      expect.anything(),
    );
    expect(usageQueryBuilder.andWhere).toHaveBeenCalledWith(
      expect.stringContaining('usageShipping.phone IN (:...guestPhones)'),
      expect.anything(),
    );
  });

  it('counts member orders and guest-phone orders together', async () => {
    promotionRepository.findOne.mockResolvedValue({
      ...mockPromotion,
      usagePerCustomer: 1,
    });
    usageQueryBuilder.getCount.mockResolvedValue(1);

    await service.validateCode(
      'WELCOME10',
      100,
      undefined,
      { customerId: 'cust-1', guestPhone: '0812345678' },
      { mode: 'preview' },
    );

    expect(usageQueryBuilder.andWhere).toHaveBeenCalledWith(
      expect.stringContaining('placedOrder.customer_id = :customerId'),
      expect.objectContaining({
        customerId: 'cust-1',
        guestPhones: expect.arrayContaining(['0812345678']),
      }),
    );
  });

  it('allows unlimited per-customer usage when usagePerCustomer is 0', async () => {
    promotionRepository.findOne.mockResolvedValue({
      ...mockPromotion,
      usagePerCustomer: 0,
    });
    usageQueryBuilder.getCount.mockResolvedValue(5);

    const result = await service.validateCode('WELCOME10', 1000, undefined, {
      customerId: 'cust-1',
    });

    expect(result.discountAmount).toBe(100);
    expect(promotionUsageRepository.createQueryBuilder).not.toHaveBeenCalled();
  });

  it('calculates fixed amount discount', async () => {
    promotionRepository.findOne.mockResolvedValue({
      ...mockPromotion,
      type: PromotionType.FIXED_AMOUNT,
      discountValue: 50,
    });

    const result = await service.validateCode('FIXED50', 1000);
    expect(result.discountAmount).toBe(50);
  });

  it('caps discount at maxDiscountAmount', async () => {
    promotionRepository.findOne.mockResolvedValue({
      ...mockPromotion,
      maxDiscountAmount: 50,
    });

    const result = await service.validateCode('WELCOME10', 10000);
    expect(result.discountAmount).toBe(50);
  });

  describe('shipping-type discounts (rows 24/25 regression)', () => {
    it('FREE_SHIPPING discounts the full shipping fee, not the subtotal', async () => {
      promotionRepository.findOne.mockResolvedValue({
        ...mockPromotion,
        type: PromotionType.FREE_SHIPPING,
        discountValue: 0,
      });

      const result = await validateCodeExtended(service, 'FREESHIP', 1000, undefined, undefined, {
        shippingFee: 40,
      });
      expect(result.discountAmount).toBe(40);
    });

    it('FREE_SHIPPING with no shippingFee supplied discounts nothing (defaults to 0, not subtotal)', async () => {
      promotionRepository.findOne.mockResolvedValue({
        ...mockPromotion,
        type: PromotionType.FREE_SHIPPING,
        discountValue: 0,
      });

      const result = await service.validateCode('FREESHIP', 1000);
      expect(result.discountAmount).toBe(0);
    });

    it('FIXED_SHIPPING_DISCOUNT deducts the flat amount, clamped to the shipping fee', async () => {
      promotionRepository.findOne.mockResolvedValue({
        ...mockPromotion,
        type: PromotionType.FIXED_SHIPPING_DISCOUNT,
        discountValue: 20,
      });

      const result = await validateCodeExtended(service, 'SHIP20', 1000, undefined, undefined, {
        shippingFee: 60,
      });
      expect(result.discountAmount).toBe(20);
    });

    it('FIXED_SHIPPING_DISCOUNT clamps to the shipping fee, not the (larger) subtotal', async () => {
      promotionRepository.findOne.mockResolvedValue({
        ...mockPromotion,
        type: PromotionType.FIXED_SHIPPING_DISCOUNT,
        discountValue: 100,
      });

      const result = await validateCodeExtended(service, 'SHIP100', 1000, undefined, undefined, {
        shippingFee: 40,
      });
      expect(result.discountAmount).toBe(40);
    });

    it('PERCENTAGE_SHIPPING_DISCOUNT computes a percentage of the shipping fee, not the subtotal', async () => {
      promotionRepository.findOne.mockResolvedValue({
        ...mockPromotion,
        type: PromotionType.PERCENTAGE_SHIPPING_DISCOUNT,
        discountValue: 50,
      });

      const result = await validateCodeExtended(service, 'SHIP50PCT', 1000, undefined, undefined, {
        shippingFee: 40,
      });
      expect(result.discountAmount).toBe(20);
    });

    it('STORE FREE_SHIPPING uses storeShippingFees for that store, not order-wide shippingFee', async () => {
      promotionRepository.findOne.mockResolvedValue({
        ...mockPromotion,
        id: 'promo-store-ship',
        code: 'STORESHIP',
        scope: PromotionScope.STORE,
        storeId: 'store-a',
        type: PromotionType.FREE_SHIPPING,
        discountValue: 0,
      });

      const result = await validateCodeExtended(service, 'STORESHIP', 1000, 'store-a', undefined, {
        shippingFee: 100,
        storeShippingFees: new Map([
          ['store-a', 35],
          ['store-b', 65],
        ]),
      });
      expect(result.discountAmount).toBe(35);
    });

    it('names the owning store when a store code is used on another store', async () => {
      promotionRepository.findOne.mockResolvedValue({
        ...mockPromotion,
        scope: PromotionScope.STORE,
        storeId: 'store-a',
      });
      promotionRepository.manager = {
        getRepository: () => ({
          findOne: jest.fn().mockResolvedValue({ id: 'store-a', name: 'QA Limit Test 24Nov' }),
        }),
      };

      await expect(service.validateCode('STORE10', 1000, 'store-b')).rejects.toMatchObject({
        response: {
          code: 'PROMOTION_STORE',
          message: 'โค้ดนี้ใช้ได้เฉพาะร้าน QA Limit Test 24Nov',
          details: { storeName: 'QA Limit Test 24Nov' },
        },
      });
    });

    it('names the owning store when a stacked store code is not in the cart', async () => {
      promotionRepository.findOne.mockResolvedValue({
        ...mockPromotion,
        scope: PromotionScope.STORE,
        storeId: 'store-a',
        code: 'QASHAWN999',
      });
      promotionRepository.manager = {
        getRepository: () => ({
          findOne: jest.fn().mockResolvedValue({ id: 'store-a', name: 'QA Limit Test 24Nov' }),
        }),
      };

      await expect(
        applyStackedExtended(
          service,
          1000,
          new Map([['store-b', 1000]]),
          undefined,
          ['QASHAWN999'],
          undefined,
          { mode: 'apply' },
        ),
      ).rejects.toMatchObject({
        response: {
          code: 'PROMOTION_STORE',
          message: 'โค้ดนี้ใช้ได้เฉพาะร้าน QA Limit Test 24Nov',
          promotionCode: 'QASHAWN999',
          details: { storeName: 'QA Limit Test 24Nov' },
        },
      });
    });

    it('rejects STORE promotion when validateCode is called without storeId', async () => {
      promotionRepository.findOne.mockResolvedValue({
        ...mockPromotion,
        scope: PromotionScope.STORE,
        storeId: 'store-a',
      });

      await expect(service.validateCode('STORE10', 1000)).rejects.toMatchObject({
        response: { code: 'PROMOTION_STORE' },
      });
    });

    it('rejects PLATFORM promotion when storeId is provided (store lane)', async () => {
      promotionRepository.findOne.mockResolvedValue(mockPromotion);

      await expect(service.validateCode('WELCOME10', 1000, 'store-a')).rejects.toMatchObject({
        response: { code: 'PROMOTION_SCOPE' },
      });
    });

    it('rejects STORE code on platform lane via requiredScope PLATFORM', async () => {
      promotionRepository.findOne.mockResolvedValue({
        ...mockPromotion,
        scope: PromotionScope.STORE,
        storeId: 'store-a',
      });

      await expect(
        validateCodeExtended(service, 'STORE10', 1000, undefined, undefined, {
          requiredScope: PromotionScope.PLATFORM,
        }),
      ).rejects.toMatchObject({
        response: { code: 'PROMOTION_SCOPE' },
      });
    });

    it('applyStackedPromotions clamps shipping and item discounts against separate bases', async () => {
      promotionRepository.findOne.mockResolvedValue({
        ...mockPromotion,
        code: 'FREESHIP',
        type: PromotionType.FREE_SHIPPING,
        discountValue: 0,
      });

      const result = await applyStackedExtended(
        service,
        1000,
        new Map(),
        'FREESHIP',
        undefined,
        undefined,
        { mode: 'apply', shippingFee: 40 },
      );
      // A free-shipping promo must not be clamped against the (much larger) subtotal.
      expect(result.discountAmount).toBe(40);
    });

    it('platform + store FREE_SHIPPING share one shipping fee (no double discount)', async () => {
      const platformFree = {
        ...mockPromotion,
        id: 'promo-plat-ship',
        code: 'PLATFREE',
        type: PromotionType.FREE_SHIPPING,
        scope: PromotionScope.PLATFORM,
        storeId: null,
        discountValue: 0,
      };
      const storeFree = {
        ...mockPromotion,
        id: 'promo-store-ship',
        code: 'STOREFREE',
        type: PromotionType.FREE_SHIPPING,
        scope: PromotionScope.STORE,
        storeId: 'store-1',
        discountValue: 0,
      };

      promotionRepository.findOne.mockImplementation(({ where }: { where: { code: string } }) => {
        if (where.code === 'PLATFREE') {
          return Promise.resolve(platformFree);
        }
        if (where.code === 'STOREFREE') {
          return Promise.resolve(storeFree);
        }
        return Promise.resolve(null);
      });

      const result = await applyStackedExtended(
        service,
        856,
        new Map([['store-1', 856]]),
        'PLATFREE',
        ['STOREFREE'],
        undefined,
        {
          mode: 'apply',
          shippingFee: 50,
          storeShippingFees: new Map([['store-1', 50]]),
        },
      );

      expect(result.discountAmount).toBe(50);
      expect(result.discountsByPromotionId).toEqual({
        'promo-store-ship': 50,
        'promo-plat-ship': 0,
      });
      expect(
        Object.values(result.discountsByPromotionId).reduce((sum, amount) => sum + amount, 0),
      ).toBe(50);
    });
  });

  it('finds active platform promotions', async () => {
    const qb = {
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([mockPromotion]),
    };
    promotionRepository.createQueryBuilder = jest.fn().mockReturnValue(qb);

    const result = await service.findActive();
    expect(result).toHaveLength(1);
  });

  it('creates a platform promotion', async () => {
    const created = { ...mockPromotion, code: 'NEW10' };
    promotionRepository.create = jest.fn().mockReturnValue(created);
    promotionRepository.save = jest.fn().mockResolvedValue(created);

    const result = await service.create(
      {
        code: 'new10',
        name: 'New 10%',
        type: PromotionType.PERCENTAGE,
        discountValue: 10,
      },
      PromotionScope.PLATFORM,
    );

    expect(result.code).toBe('NEW10');
    expect(promotionRepository.save).toHaveBeenCalled();
  });

  describe('promotion date-range validation (QA-hunt regression)', () => {
    it('rejects create() when expiresAt is before startsAt', async () => {
      await expect(
        service.create(
          {
            code: 'BADDATES',
            name: 'Bad dates',
            type: PromotionType.PERCENTAGE,
            discountValue: 10,
            startsAt: new Date('2026-06-15T00:00:00Z'),
            expiresAt: new Date('2026-06-01T00:00:00Z'),
          },
          PromotionScope.PLATFORM,
        ),
      ).rejects.toMatchObject({
        response: { code: 'INVALID_PROMOTION_DATE_RANGE' },
      });
    });

    it('rejects create() when expiresAt equals startsAt', async () => {
      const sameInstant = new Date('2026-06-15T00:00:00Z');
      await expect(
        service.create(
          {
            code: 'SAMEDATE',
            name: 'Same instant',
            type: PromotionType.PERCENTAGE,
            discountValue: 10,
            startsAt: sameInstant,
            expiresAt: sameInstant,
          },
          PromotionScope.PLATFORM,
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('allows create() when expiresAt is after startsAt', async () => {
      const created = { ...mockPromotion, code: 'GOODDATES' };
      promotionRepository.create = jest.fn().mockReturnValue(created);
      promotionRepository.save = jest.fn().mockResolvedValue(created);

      await expect(
        service.create(
          {
            code: 'GOODDATES',
            name: 'Good dates',
            type: PromotionType.PERCENTAGE,
            discountValue: 10,
            startsAt: new Date('2026-06-01T00:00:00Z'),
            expiresAt: new Date('2026-06-15T00:00:00Z'),
          },
          PromotionScope.PLATFORM,
        ),
      ).resolves.toMatchObject({ code: 'GOODDATES' });
    });

    it('rejects update() when the resulting date range is inverted, even mixing a stored startsAt with a new expiresAt', async () => {
      promotionRepository.findOne = jest.fn().mockResolvedValue({
        ...mockPromotion,
        startsAt: new Date('2026-06-15T00:00:00Z'),
        expiresAt: null,
      });

      await expect(
        service.update('promo-1', { expiresAt: new Date('2026-06-01T00:00:00Z') }),
      ).rejects.toMatchObject({
        response: { code: 'INVALID_PROMOTION_DATE_RANGE' },
      });
    });

    it('does not re-validate dates on update() when neither startsAt nor expiresAt is being changed', async () => {
      promotionRepository.findOne = jest.fn().mockResolvedValue({
        ...mockPromotion,
        startsAt: new Date('2026-06-15T00:00:00Z'),
        expiresAt: new Date('2026-06-01T00:00:00Z'),
      });
      promotionRepository.save = jest.fn().mockImplementation((p) => Promise.resolve(p));

      await expect(service.update('promo-1', { name: 'Renamed only' })).resolves.toMatchObject({
        name: 'Renamed only',
      });
    });
  });

  it('soft deletes a promotion', async () => {
    promotionRepository.findOne = jest.fn().mockResolvedValue(mockPromotion);
    promotionRepository.softRemove = jest.fn().mockResolvedValue(undefined);

    await service.softDelete('promo-1');
    expect(promotionRepository.softRemove).toHaveBeenCalled();
  });

  // -------------------------------------------------------------------------
  // Phase 0 Red scaffolds — integration case 1–3 proof obligations
  // Expected: FAIL until backend-task-02..07 (gates / BxGy / write / agreement).
  // Failures must be assertion mismatches, not compile/import errors.
  // -------------------------------------------------------------------------

  describe('case-1: new-customer dual gates (AC-003–012)', () => {
    const conditionedPromo = {
      ...mockPromotion,
      id: 'promo-newcust',
      code: 'NEWCUST10',
      type: PromotionType.PERCENTAGE,
      discountValue: 10,
      conditions: { newCustomer: { enabled: true, nDays: 7 } },
    };

    beforeEach(() => {
      promotionRepository.findOne.mockResolvedValue(conditionedPromo);
    });

    it('preview guest: discountAmount=0, ineligibilityReason=GUEST (AC-003)', async () => {
      const result = await validateCodeExtended(service, 'NEWCUST10', 1000, undefined, undefined, {
        mode: 'preview',
      });

      expect(result.discountAmount).toBe(0);
      expect(result.freeUnits ?? 0).toBe(0);
      expect(result.ineligibilityReason).toBe('GUEST');
    });

    it('apply guest: hard-throws GUEST (AC-003 create path)', async () => {
      await expect(
        validateCodeExtended(service, 'NEWCUST10', 1000, undefined, undefined, {
          mode: 'apply',
        }),
      ).rejects.toMatchObject({ response: { code: 'GUEST' } });
    });

    it('preview ORDER_HISTORY: soft reason, discountAmount=0 (AC-006)', async () => {
      const result = await validateCodeExtended(
        service,
        'NEWCUST10',
        1000,
        undefined,
        { customerId: 'cust-paid' },
        { mode: 'preview' },
      );

      expect(result.discountAmount).toBe(0);
      expect(result.ineligibilityReason).toBe('ORDER_HISTORY');
      expect(orderQueryBuilder.andWhere).toHaveBeenCalledWith('order.status IN (:...statuses)', {
        statuses: [
          OrderStatus.PAID,
          OrderStatus.PROCESSING,
          OrderStatus.SHIPPED,
          OrderStatus.DELIVERED,
        ],
      });
    });

    it('apply ORDER_HISTORY: hard-throws matching code (AC-006)', async () => {
      await expect(
        validateCodeExtended(
          service,
          'NEWCUST10',
          1000,
          undefined,
          { customerId: 'cust-paid' },
          { mode: 'apply' },
        ),
      ).rejects.toMatchObject({ response: { code: 'ORDER_HISTORY' } });
    });

    it('non-paid-path-only history does not set ORDER_HISTORY (AC-007 proof C)', async () => {
      // cancelled/pending-only orders → history gate still passes (not ORDER_HISTORY).
      const result = await validateCodeExtended(
        service,
        'NEWCUST10',
        1000,
        undefined,
        { customerId: 'cust-non-paid-only' },
        { mode: 'preview' },
      );

      expect(result.ineligibilityReason).not.toBe('ORDER_HISTORY');
      expect(result.discountAmount).toBe(100);
      expect(result.ineligibilityReason == null || result.ineligibilityReason === null).toBe(true);
    });

    it('preview ACCOUNT_AGE: soft reason when past nDays×24h window (AC-010)', async () => {
      const result = await validateCodeExtended(
        service,
        'NEWCUST10',
        1000,
        undefined,
        { customerId: 'cust-old' },
        { mode: 'preview' },
      );

      expect(result.discountAmount).toBe(0);
      expect(result.ineligibilityReason).toBe('ACCOUNT_AGE');
    });

    it('apply ACCOUNT_AGE: hard-throws ACCOUNT_AGE (AC-010)', async () => {
      await expect(
        validateCodeExtended(
          service,
          'NEWCUST10',
          1000,
          undefined,
          { customerId: 'cust-old' },
          { mode: 'apply' },
        ),
      ).rejects.toMatchObject({ response: { code: 'ACCOUNT_AGE' } });
    });

    it('enabled with invalid nDays fail-closes as ACCOUNT_AGE (preview)', async () => {
      promotionRepository.findOne.mockResolvedValue({
        ...mockPromotion,
        code: 'NEWCUST10',
        conditions: { newCustomer: { enabled: true, nDays: 0 } },
      });

      const result = await validateCodeExtended(
        service,
        'NEWCUST10',
        1000,
        undefined,
        { customerId: 'cust-eligible' },
        { mode: 'preview' },
      );

      expect(result.discountAmount).toBe(0);
      expect(result.ineligibilityReason).toBe('ACCOUNT_AGE');
    });

    it('enabled with missing nDays fail-closes as ACCOUNT_AGE (apply)', async () => {
      promotionRepository.findOne.mockResolvedValue({
        ...mockPromotion,
        code: 'NEWCUST10',
        conditions: { newCustomer: { enabled: true } },
      });

      await expect(
        validateCodeExtended(
          service,
          'NEWCUST10',
          1000,
          undefined,
          { customerId: 'cust-eligible' },
          { mode: 'apply' },
        ),
      ).rejects.toMatchObject({ response: { code: 'ACCOUNT_AGE' } });
    });

    it('age window inclusive of end instant (createdAt + N×24h)', async () => {
      jest.useFakeTimers();
      const fixedNow = new Date('2026-07-16T12:00:00.000Z');
      jest.setSystemTime(fixedNow);
      customerRepository.findOne.mockResolvedValue({
        id: 'cust-age-boundary',
        createdAt: new Date(fixedNow.getTime() - 7 * 24 * 60 * 60 * 1000),
        deletedAt: null,
      });

      try {
        const result = await validateCodeExtended(
          service,
          'NEWCUST10',
          1000,
          undefined,
          { customerId: 'cust-age-boundary' },
          { mode: 'preview' },
        );
        expect(result.discountAmount).toBe(100);
        expect(result.ineligibilityReason).toBeNull();
      } finally {
        jest.useRealTimers();
      }
    });

    it('either-gate failure never yields positive discountAmount (AC-011 AND)', async () => {
      const historyFail = await validateCodeExtended(
        service,
        'NEWCUST10',
        1000,
        undefined,
        { customerId: 'cust-paid' },
        { mode: 'preview' },
      );
      const ageFail = await validateCodeExtended(
        service,
        'NEWCUST10',
        1000,
        undefined,
        { customerId: 'cust-old' },
        { mode: 'preview' },
      );

      expect(historyFail.discountAmount).toBe(0);
      expect(ageFail.discountAmount).toBe(0);
      expect(historyFail.discountAmount).not.toBeGreaterThan(0);
      expect(ageFail.discountAmount).not.toBeGreaterThan(0);
    });

    it('both gates pass → discount applies for conditioned percentage (AC-005/009/012)', async () => {
      const result = await validateCodeExtended(
        service,
        'NEWCUST10',
        1000,
        undefined,
        { customerId: 'cust-eligible' },
        { mode: 'preview' },
      );

      expect(result.discountAmount).toBe(100);
      expect(result.ineligibilityReason == null || result.ineligibilityReason === null).toBe(true);
    });

    it('gates off (enabled=false) → skip; discount path unchanged (AC-002)', async () => {
      promotionRepository.findOne.mockResolvedValue({
        ...conditionedPromo,
        conditions: { newCustomer: { enabled: false, nDays: 7 } },
      });

      const result = await validateCodeExtended(service, 'NEWCUST10', 1000, undefined, undefined, {
        mode: 'preview',
      });

      expect(result.discountAmount).toBe(100);
      expect(result.ineligibilityReason).toBeNull();
    });
  });

  describe('loggedInOnly gate (AC-002–005, AC-008–009, AC-013–014, AC-018)', () => {
    const membersOnlyPromo = {
      ...mockPromotion,
      id: 'promo-members',
      code: 'MEMBERS10',
      type: PromotionType.PERCENTAGE,
      discountValue: 10,
      conditions: { loggedInOnly: { enabled: true } },
    };

    beforeEach(() => {
      promotionRepository.findOne.mockResolvedValue(membersOnlyPromo);
    });

    it('preview guest: discountAmount=0, ineligibilityReason=GUEST (AC-003/AC-018)', async () => {
      const result = await validateCodeExtended(service, 'MEMBERS10', 1000, undefined, undefined, {
        mode: 'preview',
      });

      expect(result.discountAmount).toBe(0);
      expect(result.freeUnits ?? 0).toBe(0);
      expect(result.ineligibilityReason).toBe('GUEST');
      expect(customerRepository.findOne).not.toHaveBeenCalled();
      expect(orderRepository.createQueryBuilder).not.toHaveBeenCalled();
    });

    it('apply guest: hard-throws GUEST (AC-005)', async () => {
      await expect(
        validateCodeExtended(service, 'MEMBERS10', 1000, undefined, undefined, {
          mode: 'apply',
        }),
      ).rejects.toMatchObject({ response: { code: 'GUEST' } });
    });

    it('guestPhone-only identity does not satisfy gate (apply → GUEST)', async () => {
      await expect(
        validateCodeExtended(
          service,
          'MEMBERS10',
          1000,
          undefined,
          { guestPhone: '+66812345678' },
          { mode: 'apply' },
        ),
      ).rejects.toMatchObject({ response: { code: 'GUEST' } });
      expect(customerRepository.findOne).not.toHaveBeenCalled();
    });

    it('authenticated customerId passes gate; discount applies (AC-006/007 unit)', async () => {
      const result = await validateCodeExtended(
        service,
        'MEMBERS10',
        1000,
        undefined,
        { customerId: 'cust-paid' },
        { mode: 'preview' },
      );

      expect(result.discountAmount).toBe(100);
      expect(result.ineligibilityReason).toBeNull();
      expect(customerRepository.findOne).not.toHaveBeenCalled();
      expect(orderRepository.createQueryBuilder).not.toHaveBeenCalled();
    });

    it('gate off when loggedInOnly absent → guest eligible on this gate (AC-014)', async () => {
      promotionRepository.findOne.mockResolvedValue({
        ...membersOnlyPromo,
        conditions: {},
      });

      const result = await validateCodeExtended(service, 'MEMBERS10', 1000, undefined, undefined, {
        mode: 'preview',
      });

      expect(result.discountAmount).toBe(100);
      expect(result.ineligibilityReason).toBeNull();
    });

    it('gate off when enabled !== true → no GUEST from this gate (AC-014)', async () => {
      promotionRepository.findOne.mockResolvedValue({
        ...membersOnlyPromo,
        conditions: { loggedInOnly: { enabled: false } },
      });

      const result = await validateCodeExtended(service, 'MEMBERS10', 1000, undefined, undefined, {
        mode: 'preview',
      });

      expect(result.discountAmount).toBe(100);
      expect(result.ineligibilityReason).toBeNull();
    });

    it('store-scoped promo hits same validateCode gate (shared evaluator)', async () => {
      promotionRepository.findOne.mockResolvedValue({
        ...membersOnlyPromo,
        scope: PromotionScope.STORE,
        storeId: 'store-1',
      });

      await expect(
        validateCodeExtended(service, 'MEMBERS10', 1000, 'store-1', undefined, {
          mode: 'apply',
        }),
      ).rejects.toMatchObject({ response: { code: 'GUEST' } });
    });

    it('write normalizes ON to exactly { enabled: true } (Rule L5 / AC-013)', async () => {
      const normalized = { loggedInOnly: { enabled: true } };
      const created = {
        ...mockPromotion,
        code: 'MEMBERSON',
        conditions: normalized,
      };
      promotionRepository.create = jest.fn().mockReturnValue(created);
      promotionRepository.save = jest.fn().mockResolvedValue(created);

      const result = await service.create(
        {
          code: 'memberson',
          name: 'Members only',
          type: PromotionType.PERCENTAGE,
          discountValue: 10,
          conditions: JSON.stringify({
            loggedInOnly: { enabled: true, unknownNested: 'strip-me' },
          }),
        },
        PromotionScope.PLATFORM,
      );

      expect(promotionRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({ conditions: normalized }),
      );
      expect(result.conditions).toEqual(normalized);
      expect(result.conditions.loggedInOnly).not.toHaveProperty('unknownNested');
    });

    it('write omits loggedInOnly when filter off (Rule L5 / AC-014)', async () => {
      const normalized = { otherKey: 1 };
      const created = {
        ...mockPromotion,
        code: 'MEMBERSOFF',
        conditions: normalized,
      };
      promotionRepository.create = jest.fn().mockReturnValue(created);
      promotionRepository.save = jest.fn().mockResolvedValue(created);

      const result = await service.create(
        {
          code: 'membersoff',
          name: 'Members off',
          type: PromotionType.PERCENTAGE,
          discountValue: 10,
          conditions: JSON.stringify({
            loggedInOnly: { enabled: false },
            otherKey: 1,
          }),
        },
        PromotionScope.PLATFORM,
      );

      expect(promotionRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({ conditions: normalized }),
      );
      expect(result.conditions).toEqual(normalized);
      expect(result.conditions).not.toHaveProperty('loggedInOnly');
    });

    it.each([null, [], 'yes', 1] as const)(
      'write rejects non-plain-object loggedInOnly=%j with INVALID_LOGGED_IN_ONLY_CONDITIONS',
      async (badValue) => {
        await expect(
          service.create(
            {
              code: 'members-bad',
              name: 'Members bad',
              type: PromotionType.PERCENTAGE,
              discountValue: 10,
              conditions: JSON.stringify({ loggedInOnly: badValue }),
            },
            PromotionScope.PLATFORM,
          ),
        ).rejects.toMatchObject({ response: { code: 'INVALID_LOGGED_IN_ONLY_CONDITIONS' } });
        expect(promotionRepository.save).not.toHaveBeenCalled();
      },
    );
  });

  describe('loggedInOnly × newCustomer composition matrix (AC-010–AC-012)', () => {
    const bothOnPromo = {
      ...mockPromotion,
      id: 'promo-both',
      code: 'BOTH10',
      type: PromotionType.PERCENTAGE,
      discountValue: 10,
      conditions: {
        loggedInOnly: { enabled: true },
        newCustomer: { enabled: true, nDays: 7 },
      },
    };

    const newCustomerOnlyPromo = {
      ...mockPromotion,
      id: 'promo-newcust',
      code: 'NEWCUST10',
      type: PromotionType.PERCENTAGE,
      discountValue: 10,
      conditions: { newCustomer: { enabled: true, nDays: 7 } },
    };

    it('newCustomer-only guest: GUEST without requiring loggedInOnly (AC-010)', async () => {
      promotionRepository.findOne.mockResolvedValue(newCustomerOnlyPromo);

      const result = await validateCodeExtended(service, 'NEWCUST10', 1000, undefined, undefined, {
        mode: 'preview',
      });

      expect(result.discountAmount).toBe(0);
      expect(result.ineligibilityReason).toBe('GUEST');
    });

    it('both on + guest: soft GUEST; short-circuits dual-gate queries (AC-011)', async () => {
      promotionRepository.findOne.mockResolvedValue(bothOnPromo);

      const result = await validateCodeExtended(service, 'BOTH10', 1000, undefined, undefined, {
        mode: 'preview',
      });

      expect(result.discountAmount).toBe(0);
      expect(result.ineligibilityReason).toBe('GUEST');
      expect(customerRepository.findOne).not.toHaveBeenCalled();
      expect(orderRepository.createQueryBuilder).not.toHaveBeenCalled();
    });

    it('both on + guest apply: hard-throws GUEST (AC-011)', async () => {
      promotionRepository.findOne.mockResolvedValue(bothOnPromo);

      await expect(
        validateCodeExtended(service, 'BOTH10', 1000, undefined, undefined, { mode: 'apply' }),
      ).rejects.toMatchObject({ response: { code: 'GUEST' } });
      expect(customerRepository.findOne).not.toHaveBeenCalled();
    });

    it('both on + paid-path: ORDER_HISTORY (AND composition; AC-012)', async () => {
      promotionRepository.findOne.mockResolvedValue(bothOnPromo);

      const result = await validateCodeExtended(
        service,
        'BOTH10',
        1000,
        undefined,
        { customerId: 'cust-paid' },
        { mode: 'preview' },
      );

      expect(result.discountAmount).toBe(0);
      expect(result.ineligibilityReason).toBe('ORDER_HISTORY');
      expect(customerRepository.findOne).toHaveBeenCalled();
      expect(orderRepository.createQueryBuilder).toHaveBeenCalled();
    });

    it('both on + old account: ACCOUNT_AGE (AND composition; AC-012)', async () => {
      promotionRepository.findOne.mockResolvedValue(bothOnPromo);

      const result = await validateCodeExtended(
        service,
        'BOTH10',
        1000,
        undefined,
        { customerId: 'cust-old' },
        { mode: 'preview' },
      );

      expect(result.discountAmount).toBe(0);
      expect(result.ineligibilityReason).toBe('ACCOUNT_AGE');
    });

    it('both on + eligible new customer: discount applies (AC-012)', async () => {
      promotionRepository.findOne.mockResolvedValue(bothOnPromo);

      const result = await validateCodeExtended(
        service,
        'BOTH10',
        1000,
        undefined,
        { customerId: 'cust-eligible' },
        { mode: 'preview' },
      );

      expect(result.discountAmount).toBe(100);
      expect(result.ineligibilityReason).toBeNull();
    });

    it('FIXED_AMOUNT both-on + eligible: type math still applies (adjacent unconditioned path)', async () => {
      promotionRepository.findOne.mockResolvedValue({
        ...bothOnPromo,
        type: PromotionType.FIXED_AMOUNT,
        discountValue: 50,
      });

      const result = await validateCodeExtended(
        service,
        'BOTH10',
        1000,
        undefined,
        { customerId: 'cust-eligible' },
        { mode: 'preview' },
      );

      expect(result.discountAmount).toBe(50);
      expect(result.ineligibilityReason).toBeNull();
    });
  });

  describe('case-2: BxGy Rules A/B + MISSING_LINES vs INSUFFICIENT_QTY (AC-019–022, AC-037–038)', () => {
    const bxgyPromo = {
      ...mockPromotion,
      id: 'promo-bxgy',
      code: 'BXGY21',
      type: PromotionType.BUY_X_GET_Y,
      discountValue: 0,
      conditions: {
        productId: 'product-p',
        buyQuantity: 2,
        getQuantity: 1,
      },
    };

    const linesForQ = (
      quantitiesAndPrices: Array<{ quantity: number; unitPrice: number; variantId?: string }>,
    ) =>
      quantitiesAndPrices.map((row, index) => ({
        productId: 'product-p',
        variantId: row.variantId ?? `var-${index}`,
        quantity: row.quantity,
        unitPrice: row.unitPrice,
      }));

    beforeEach(() => {
      promotionRepository.findOne.mockResolvedValue(bxgyPromo);
    });

    it.each([
      { Q: 2, freeUnits: 0 },
      { Q: 3, freeUnits: 1 },
      { Q: 5, freeUnits: 1 },
      { Q: 6, freeUnits: 2 },
    ])(
      'Rule A: Buy 2 Get 1 freeUnits for Q=$Q equals $freeUnits (AC-019)',
      async ({ Q, freeUnits }) => {
        const result = await validateCodeExtended(service, 'BXGY21', 1000, undefined, undefined, {
          mode: 'preview',
          lines: linesForQ([{ quantity: Q, unitPrice: 100 }]),
        });

        expect(result.freeUnits).toBe(freeUnits);
      },
    );

    it('Rule B: discountAmount equals sum of cheapest freeUnits unit prices (AC-020–022)', async () => {
      // Q=6 → freeUnits=2; multiset prices 50,80,100,110,120,130 → cheapest two = 50+80 = 130
      const result = await validateCodeExtended(service, 'BXGY21', 1000, undefined, undefined, {
        mode: 'preview',
        lines: [
          { productId: 'product-p', variantId: 'a', quantity: 1, unitPrice: 50 },
          { productId: 'product-p', variantId: 'b', quantity: 1, unitPrice: 80 },
          { productId: 'product-p', variantId: 'c', quantity: 1, unitPrice: 100 },
          { productId: 'product-p', variantId: 'd', quantity: 1, unitPrice: 110 },
          { productId: 'product-p', variantId: 'e', quantity: 1, unitPrice: 120 },
          { productId: 'product-p', variantId: 'f', quantity: 1, unitPrice: 130 },
          { productId: 'foreign', variantId: 'x', quantity: 10, unitPrice: 1 },
        ],
      });

      expect(result.freeUnits).toBe(2);
      expect(result.discountAmount).toBe(130);
    });

    it('preview missing lines: MISSING_LINES, freeUnits=0 (AC-037a)', async () => {
      const result = await validateCodeExtended(service, 'BXGY21', 1000, undefined, undefined, {
        mode: 'preview',
      });

      expect(result.discountAmount).toBe(0);
      expect(result.freeUnits ?? 0).toBe(0);
      expect(result.ineligibilityReason).toBe('MISSING_LINES');
    });

    it('apply missing lines: hard-throws MISSING_LINES (AC-037a)', async () => {
      await expect(
        validateCodeExtended(service, 'BXGY21', 1000, undefined, undefined, {
          mode: 'apply',
        }),
      ).rejects.toMatchObject({ response: { code: 'MISSING_LINES' } });
    });

    it('preview freeUnits=0 with lines: INSUFFICIENT_QTY soft (AC-037b)', async () => {
      const result = await validateCodeExtended(service, 'BXGY21', 1000, undefined, undefined, {
        mode: 'preview',
        lines: linesForQ([{ quantity: 2, unitPrice: 100 }]),
      });

      expect(result.discountAmount).toBe(0);
      expect(result.freeUnits ?? 0).toBe(0);
      expect(result.ineligibilityReason).toBe('INSUFFICIENT_QTY');
    });

    it('rejects when matching BxGy unit quantity exceeds MAX (QUANTITY_TOO_LARGE)', async () => {
      await expect(
        validateCodeExtended(service, 'BXGY21', 1000, undefined, undefined, {
          mode: 'preview',
          lines: linesForQ([{ quantity: 1000, unitPrice: 100 }]),
        }),
      ).rejects.toMatchObject({ response: { code: 'QUANTITY_TOO_LARGE' } });
    });

    it('rejects when summed matching lines exceed MAX (QUANTITY_TOO_LARGE)', async () => {
      await expect(
        validateCodeExtended(service, 'BXGY21', 1000, undefined, undefined, {
          mode: 'preview',
          lines: [
            { productId: 'product-p', variantId: 'a', quantity: 500, unitPrice: 100 },
            { productId: 'product-p', variantId: 'b', quantity: 500, unitPrice: 100 },
          ],
        }),
      ).rejects.toMatchObject({ response: { code: 'QUANTITY_TOO_LARGE' } });
    });

    it('allows matching quantity at MAX without QUANTITY_TOO_LARGE', async () => {
      const result = await validateCodeExtended(service, 'BXGY21', 99900, undefined, undefined, {
        mode: 'preview',
        lines: linesForQ([{ quantity: 999, unitPrice: 100 }]),
      });

      expect(result.freeUnits).toBe(333);
      expect(result.ineligibilityReason).toBeNull();
    });

    it('apply freeUnits=0 with lines: skip without throw (AC-037b/c)', async () => {
      await expect(
        validateCodeExtended(service, 'BXGY21', 1000, undefined, undefined, {
          mode: 'apply',
          lines: linesForQ([{ quantity: 2, unitPrice: 100 }]),
        }),
      ).resolves.toMatchObject({ discountAmount: 0 });
    });

    it('Rule B tie-break: equal prices prefer earlier line index over variantId (AC-020 step 6)', async () => {
      // Q=3 → freeUnits=1; both cheap lines @50 — line index 0 wins over lexicographically smaller variantId on line 1
      const result = await validateCodeExtended(service, 'BXGY21', 1000, undefined, undefined, {
        mode: 'preview',
        lines: [
          { productId: 'product-p', variantId: 'zzz', quantity: 1, unitPrice: 50 },
          { productId: 'product-p', variantId: 'aaa', quantity: 1, unitPrice: 50 },
          { productId: 'product-p', variantId: 'mid', quantity: 1, unitPrice: 200 },
        ],
      });

      expect(result.freeUnits).toBe(1);
      expect(result.discountAmount).toBe(50);
    });
  });

  describe('case-3: Rule C clamp + conditions write + preview/apply agreement (AC-015/016/036, AC-023/024, AC-035)', () => {
    it('Rule C: FIXED_AMOUNT V=100 B=60 → discountAmount=60 (AC-015/036)', async () => {
      promotionRepository.findOne.mockResolvedValue({
        ...mockPromotion,
        type: PromotionType.FIXED_AMOUNT,
        discountValue: 100,
      });

      const result = await service.validateCode('FIXED100', 60);
      expect(result.discountAmount).toBe(60);
    });

    it('Rule C: FIXED_AMOUNT V=40 B=60 → discountAmount=40 (AC-016)', async () => {
      promotionRepository.findOne.mockResolvedValue({
        ...mockPromotion,
        type: PromotionType.FIXED_AMOUNT,
        discountValue: 40,
      });

      const result = await service.validateCode('FIXED40', 60);
      expect(result.discountAmount).toBe(40);
    });

    it('write rejects BUY_X_GET_Y without productId (AC-023)', async () => {
      await expect(
        service.create(
          {
            code: 'bxgy-bad',
            name: 'BxGy missing product',
            type: PromotionType.BUY_X_GET_Y,
            discountValue: 0,
            conditions: JSON.stringify({ buyQuantity: 2, getQuantity: 1 }),
          },
          PromotionScope.PLATFORM,
        ),
      ).rejects.toMatchObject({ response: { code: 'INVALID_BXGY_CONDITIONS' } });
    });

    it('write persists productId, buyQuantity, getQuantity for valid BxGy (AC-024)', async () => {
      const conditions = {
        productId: 'product-p',
        buyQuantity: 2,
        getQuantity: 1,
      };
      const created = {
        ...mockPromotion,
        id: 'promo-bxgy-ok',
        code: 'BXGYOK',
        type: PromotionType.BUY_X_GET_Y,
        conditions,
      };
      promotionRepository.create = jest.fn().mockReturnValue(created);
      promotionRepository.save = jest.fn().mockResolvedValue(created);

      const result = await service.create(
        {
          code: 'bxgyok',
          name: 'BxGy ok',
          type: PromotionType.BUY_X_GET_Y,
          discountValue: 0,
          conditions: JSON.stringify(conditions),
        },
        PromotionScope.PLATFORM,
      );

      expect(result.conditions).toMatchObject({
        productId: 'product-p',
        buyQuantity: 2,
        getQuantity: 1,
      });
      expect(promotionRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          conditions,
        }),
      );
    });

    it('write rejects newCustomer.enabled without positive nDays (AC-008)', async () => {
      await expect(
        service.create(
          {
            code: 'newcust-bad',
            name: 'New customer bad',
            type: PromotionType.PERCENTAGE,
            discountValue: 10,
            conditions: JSON.stringify({ newCustomer: { enabled: true, nDays: 0 } }),
          },
          PromotionScope.PLATFORM,
        ),
      ).rejects.toMatchObject({ response: { code: 'INVALID_NEW_CUSTOMER_CONDITIONS' } });
    });

    it('write rejects malformed conditions JSON (INVALID_CONDITIONS)', async () => {
      await expect(
        service.create(
          {
            code: 'bad-json',
            name: 'Bad JSON',
            type: PromotionType.PERCENTAGE,
            discountValue: 10,
            conditions: '{not-json',
          },
          PromotionScope.PLATFORM,
        ),
      ).rejects.toMatchObject({ response: { code: 'INVALID_CONDITIONS' } });
    });

    it('write rejects BxGy when productId does not exist (PRODUCT_NOT_FOUND)', async () => {
      productRepository.findOne.mockResolvedValue(null);

      await expect(
        service.create(
          {
            code: 'bxgy-missing',
            name: 'BxGy missing product',
            type: PromotionType.BUY_X_GET_Y,
            discountValue: 0,
            conditions: JSON.stringify({
              productId: 'missing-product',
              buyQuantity: 2,
              getQuantity: 1,
            }),
          },
          PromotionScope.PLATFORM,
        ),
      ).rejects.toMatchObject({ response: { code: 'PRODUCT_NOT_FOUND' } });
    });

    it('write rejects store-scope BxGy when product belongs to another store (PRODUCT_STORE_MISMATCH)', async () => {
      productRepository.findOne.mockResolvedValue({ id: 'product-p', storeId: 'other-store' });

      await expect(
        service.create(
          {
            code: 'bxgy-mismatch',
            name: 'BxGy store mismatch',
            type: PromotionType.BUY_X_GET_Y,
            discountValue: 0,
            conditions: JSON.stringify({
              productId: 'product-p',
              buyQuantity: 2,
              getQuantity: 1,
            }),
          },
          PromotionScope.STORE,
          'store-1',
        ),
      ).rejects.toMatchObject({ response: { code: 'PRODUCT_STORE_MISMATCH' } });
    });

    it('update rejects BUY_X_GET_Y without productId (AC-023)', async () => {
      promotionRepository.findOne.mockResolvedValue({
        ...mockPromotion,
        type: PromotionType.BUY_X_GET_Y,
        scope: PromotionScope.PLATFORM,
        conditions: {},
      });

      await expect(
        service.update('promo-1', {
          conditions: JSON.stringify({ buyQuantity: 2, getQuantity: 1 }),
        }),
      ).rejects.toMatchObject({ response: { code: 'INVALID_BXGY_CONDITIONS' } });
    });

    it('write accepts ADR example JSON and ignores unknown keys', async () => {
      const conditions = {
        newCustomer: { enabled: true, nDays: 30 },
        productId: 'product-p',
        buyQuantity: 2,
        getQuantity: 1,
        futureKey: 'ignored',
      };
      const created = {
        ...mockPromotion,
        id: 'promo-adr',
        code: 'ADREX',
        type: PromotionType.PERCENTAGE,
        discountValue: 10,
        conditions,
      };
      promotionRepository.create = jest.fn().mockReturnValue(created);
      promotionRepository.save = jest.fn().mockResolvedValue(created);

      const result = await service.create(
        {
          code: 'adrex',
          name: 'ADR example',
          type: PromotionType.PERCENTAGE,
          discountValue: 10,
          conditions: JSON.stringify(conditions),
        },
        PromotionScope.PLATFORM,
      );

      expect(result.conditions).toMatchObject({
        newCustomer: { enabled: true, nDays: 30 },
        productId: 'product-p',
        buyQuantity: 2,
        getQuantity: 1,
      });
      expect(promotionRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          type: PromotionType.PERCENTAGE,
          conditions,
        }),
      );
      expect(productRepository.findOne).not.toHaveBeenCalled();
    });

    it('write persists newCustomer.enabled + positive nDays camelCase (AC-001/AC-008)', async () => {
      const conditions = { newCustomer: { enabled: true, nDays: 14 } };
      const created = {
        ...mockPromotion,
        id: 'promo-newcust-ok',
        code: 'NEWCUSTOK',
        type: PromotionType.PERCENTAGE,
        discountValue: 10,
        conditions,
      };
      promotionRepository.create = jest.fn().mockReturnValue(created);
      promotionRepository.save = jest.fn().mockResolvedValue(created);

      const result = await service.create(
        {
          code: 'newcustok',
          name: 'New customer ok',
          type: PromotionType.PERCENTAGE,
          discountValue: 10,
          conditions: JSON.stringify(conditions),
        },
        PromotionScope.PLATFORM,
      );

      expect(result.conditions).toMatchObject({
        newCustomer: { enabled: true, nDays: 14 },
      });
      expect(promotionRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          conditions,
        }),
      );
    });

    it('eligible validateCode(preview) and applyStackedPromotions agree on discountAmount and freeUnits (AC-035)', async () => {
      const bxgyPromo = {
        ...mockPromotion,
        id: 'promo-agree',
        code: 'AGREE21',
        type: PromotionType.BUY_X_GET_Y,
        discountValue: 0,
        conditions: {
          productId: 'product-p',
          buyQuantity: 2,
          getQuantity: 1,
        },
      };
      promotionRepository.findOne.mockResolvedValue(bxgyPromo);
      const lines = [{ productId: 'product-p', variantId: 'a', quantity: 3, unitPrice: 100 }];
      const customer = { customerId: 'cust-eligible' };
      const storeSubtotals = new Map<string, number>();

      const preview = await validateCodeExtended(service, 'AGREE21', 300, undefined, customer, {
        mode: 'preview',
        lines,
      });
      const stacked = await applyStackedExtended(
        service,
        300,
        storeSubtotals,
        'AGREE21',
        undefined,
        customer,
        { mode: 'apply', lines },
      );

      expect(preview.discountAmount).toBe(100);
      expect(preview.freeUnits).toBe(1);
      expect(stacked.discountAmount).toBe(preview.discountAmount);
      expect(stacked.freeUnits).toBe(preview.freeUnits);
    });
  });

  // -------------------------------------------------------------------------
  // ADR-0008 / Backend contract freeze — optional autoApply persist + map
  // -------------------------------------------------------------------------
  describe('autoApply persist and map (contract freeze)', () => {
    it('create persists autoApply true and priority when provided', async () => {
      const created = {
        ...mockPromotion,
        code: 'AUTO10',
        autoApply: true,
        priority: 10,
      };
      promotionRepository.create = jest.fn().mockReturnValue(created);
      promotionRepository.save = jest.fn().mockResolvedValue(created);

      const result = await service.create(
        {
          code: 'auto10',
          name: 'Auto 10%',
          type: PromotionType.PERCENTAGE,
          discountValue: 10,
          autoApply: true,
          priority: 10,
        },
        PromotionScope.PLATFORM,
      );

      expect(promotionRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({ autoApply: true, priority: 10 }),
      );
      expect(result.autoApply).toBe(true);
      expect(result.priority).toBe(10);
      expect(mapPromotion(result as never).autoApply).toBe(true);
      expect(mapPromotion(result as never).priority).toBe(10);
    });

    it('create defaults autoApply false and priority 0 when omitted', async () => {
      const created = {
        ...mockPromotion,
        code: 'MANUAL10',
        autoApply: false,
        priority: 0,
      };
      promotionRepository.create = jest.fn().mockReturnValue(created);
      promotionRepository.save = jest.fn().mockResolvedValue(created);

      const result = await service.create(
        {
          code: 'manual10',
          name: 'Manual 10%',
          type: PromotionType.PERCENTAGE,
          discountValue: 10,
        },
        PromotionScope.PLATFORM,
      );

      expect(promotionRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({ autoApply: false, priority: 0 }),
      );
      expect(result.autoApply).toBe(false);
      expect(result.priority).toBe(0);
      expect(mapPromotion(result as never).autoApply).toBe(false);
      expect(mapPromotion(result as never).priority).toBe(0);
    });

    it('update persists autoApply and priority when provided', async () => {
      const existing = {
        ...mockPromotion,
        autoApply: false,
        priority: 0,
      };
      promotionRepository.findOne.mockResolvedValue(existing);
      promotionRepository.save = jest
        .fn()
        .mockImplementation((entity: typeof existing) => Promise.resolve(entity));

      const result = await service.update('promo-1', { autoApply: true, priority: 5 });

      expect(result.autoApply).toBe(true);
      expect(result.priority).toBe(5);
      expect(mapPromotion(result as never).autoApply).toBe(true);
      expect(mapPromotion(result as never).priority).toBe(5);
    });

    it('findActive returns both autoApply true and false rows (no autoApply filter)', async () => {
      const mixed = [
        { ...mockPromotion, id: 'auto-1', code: 'AUTO', autoApply: true, priority: 2 },
        { ...mockPromotion, id: 'manual-1', code: 'MANUAL', autoApply: false, priority: 1 },
      ];
      const andWhere = jest.fn().mockReturnThis();
      const qb = {
        where: jest.fn().mockReturnThis(),
        andWhere,
        orderBy: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue(mixed),
      };
      promotionRepository.createQueryBuilder = jest.fn().mockReturnValue(qb);

      const result = await service.findActive();

      expect(result).toHaveLength(2);
      expect(result.map((p) => p.autoApply).sort()).toEqual([false, true]);
      const andWhereSql = andWhere.mock.calls.map((c: unknown[]) => String(c[0]));
      expect(andWhereSql.some((sql) => /auto_?apply/i.test(sql))).toBe(false);
      expect(mapPromotion(result[0] as never).autoApply).toBe(true);
      expect(mapPromotion(result[1] as never).autoApply).toBe(false);
    });

    it('findActiveForStore returns both autoApply true and false rows (no autoApply filter)', async () => {
      const mixed = [
        {
          ...mockPromotion,
          id: 'store-auto',
          code: 'SAUTO',
          scope: PromotionScope.STORE,
          storeId: 'store-1',
          autoApply: true,
          priority: 3,
        },
        {
          ...mockPromotion,
          id: 'store-manual',
          code: 'SMANUAL',
          scope: PromotionScope.STORE,
          storeId: 'store-1',
          autoApply: false,
          priority: 0,
        },
      ];
      const andWhere = jest.fn().mockReturnThis();
      const qb = {
        where: jest.fn().mockReturnThis(),
        andWhere,
        orderBy: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue(mixed),
      };
      promotionRepository.createQueryBuilder = jest.fn().mockReturnValue(qb);

      const result = await service.findActiveForStore('store-1');

      expect(result).toHaveLength(2);
      expect(result.some((p) => p.autoApply === true)).toBe(true);
      expect(result.some((p) => p.autoApply === false)).toBe(true);
      const andWhereSql = andWhere.mock.calls.map((c: unknown[]) => String(c[0]));
      expect(andWhereSql.some((sql) => /auto_?apply/i.test(sql))).toBe(false);
      expect(mapPromotion(result[0] as never).priority).toBe(3);
      expect(mapPromotion(result[1] as never).priority).toBe(0);
    });
  });

  // -------------------------------------------------------------------------
  // HC: hidden / private promo codes — showInPromotionList persist + list filter
  // -------------------------------------------------------------------------
  describe('showInPromotionList persist and map (hidden promo codes)', () => {
    it('create defaults showInPromotionList true when omitted (HC-006)', async () => {
      const created = { ...mockPromotion, code: 'VISIBLE10', showInPromotionList: true };
      promotionRepository.create = jest.fn().mockReturnValue(created);
      promotionRepository.save = jest.fn().mockResolvedValue(created);

      const result = await service.create(
        {
          code: 'visible10',
          name: 'Visible 10%',
          type: PromotionType.PERCENTAGE,
          discountValue: 10,
        },
        PromotionScope.PLATFORM,
      );

      expect(promotionRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({ showInPromotionList: true }),
      );
      expect(mapPromotion(result as never).showInPromotionList).toBe(true);
    });

    it('create and update persist showInPromotionList false (HC-070)', async () => {
      const created = {
        ...mockPromotion,
        code: 'SECRET50',
        showInPromotionList: false,
      };
      promotionRepository.create = jest.fn().mockReturnValue(created);
      promotionRepository.save = jest.fn().mockResolvedValue(created);

      const createdResult = await service.create(
        {
          code: 'secret50',
          name: 'Secret 50',
          type: PromotionType.PERCENTAGE,
          discountValue: 50,
          showInPromotionList: false,
        },
        PromotionScope.PLATFORM,
      );
      expect(createdResult.showInPromotionList).toBe(false);

      const existing = { ...mockPromotion, showInPromotionList: true };
      promotionRepository.findOne.mockResolvedValue(existing);
      promotionRepository.save = jest
        .fn()
        .mockImplementation((entity: typeof existing) => Promise.resolve(entity));

      const updated = await service.update('promo-1', { showInPromotionList: false });
      expect(updated.showInPromotionList).toBe(false);
      expect(mapPromotion(updated as never).showInPromotionList).toBe(false);
    });

    it('findActive filters out hidden promos (HC-071)', async () => {
      const visibleOnly = [{ ...mockPromotion, code: 'PUBLIC', showInPromotionList: true }];
      const andWhere = jest.fn().mockReturnThis();
      const qb = {
        where: jest.fn().mockReturnThis(),
        andWhere,
        orderBy: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue(visibleOnly),
      };
      promotionRepository.createQueryBuilder = jest.fn().mockReturnValue(qb);

      await service.findActive();

      const andWhereSql = andWhere.mock.calls.map((c: unknown[]) => String(c[0]));
      expect(andWhereSql.some((sql) => /show_in_promotion_list/i.test(sql))).toBe(true);
    });

    it('findActiveForStore filters out hidden promos (HC-072)', async () => {
      const andWhere = jest.fn().mockReturnThis();
      const qb = {
        where: jest.fn().mockReturnThis(),
        andWhere,
        orderBy: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([]),
      };
      promotionRepository.createQueryBuilder = jest.fn().mockReturnValue(qb);

      await service.findActiveForStore('store-1');

      const andWhereSql = andWhere.mock.calls.map((c: unknown[]) => String(c[0]));
      expect(andWhereSql.some((sql) => /show_in_promotion_list/i.test(sql))).toBe(true);
    });

    it('validateCode still resolves hidden active promo by code (HC-074)', async () => {
      const hidden = {
        ...mockPromotion,
        code: 'SECRET50',
        showInPromotionList: false,
      };
      promotionRepository.findOne.mockResolvedValue(hidden);

      const result = await service.validateCode('SECRET50', 1000);
      expect(result.promotion.code).toBe('SECRET50');
    });

    it('findPlatform includes hidden promos for operators (HC-073)', async () => {
      const hidden = {
        ...mockPromotion,
        scope: PromotionScope.PLATFORM,
        showInPromotionList: false,
      };
      promotionRepository.findAndCount.mockResolvedValue([[hidden], 1]);

      const result = await service.findPlatform(1, 20);
      expect(result.items).toHaveLength(1);
      expect(result.items[0]?.showInPromotionList).toBe(false);
    });
  });

  describe('validatePromotionsBatch (Decision 6 soft matrix)', () => {
    const percentPromo = {
      ...mockPromotion,
      id: 'promo-percent',
      code: 'WELCOME10',
      name: 'Welcome 10%',
      type: PromotionType.PERCENTAGE,
      discountValue: 10,
      conditions: {},
    };

    const newCustomerPromo = {
      ...mockPromotion,
      id: 'promo-newcust',
      code: 'NEWCUST10',
      name: 'New Customer 10%',
      type: PromotionType.PERCENTAGE,
      discountValue: 10,
      conditions: { newCustomer: { enabled: true, nDays: 7 } },
    };

    const minPurchasePromo = {
      ...mockPromotion,
      id: 'promo-min',
      code: 'MIN500',
      name: 'Min 500',
      type: PromotionType.PERCENTAGE,
      discountValue: 10,
      minPurchaseAmount: 500,
      conditions: {},
    };

    it('early verification: eligible %-off + ORDER_HISTORY soft; siblings not aborted (AC-041/046)', async () => {
      promotionRepository.findOne.mockImplementation(
        ({ where }: { where: { id?: string; code?: string } }) => {
          if (where?.id === percentPromo.id || where?.code === percentPromo.code) {
            return Promise.resolve(percentPromo);
          }
          if (where?.id === newCustomerPromo.id || where?.code === newCustomerPromo.code) {
            return Promise.resolve(newCustomerPromo);
          }
          return Promise.resolve(null);
        },
      );

      const result = await service.validatePromotionsBatch(
        [{ code: 'WELCOME10' }, { code: 'NEWCUST10' }],
        1000,
        undefined,
        { customerId: 'cust-paid' },
      );

      expect(result.items).toHaveLength(2);
      expect(result.items[0].eligible).toBe(true);
      expect(result.items[0].ineligibilityReason).toBeNull();
      expect(result.items[0].discountAmount).toBe(100);
      expect(result.items[1].eligible).toBe(false);
      expect(result.items[1].ineligibilityReason).toBe('ORDER_HISTORY');
      expect(result.items[1].discountAmount).toBe(0);
    });

    it('soft matrix: structural expired soft in batch; single preview still hard', async () => {
      const expired = {
        ...percentPromo,
        id: 'promo-expired',
        code: 'EXPIRED10',
        expiresAt: new Date('2020-01-01'),
      };
      promotionRepository.findOne.mockResolvedValue(expired);

      const batch = await service.validatePromotionsBatch([{ code: 'EXPIRED10' }], 1000);
      expect(batch.items).toHaveLength(1);
      expect(batch.items[0].eligible).toBe(false);
      expect(batch.items[0].ineligibilityReason).toBe('PROMOTION_EXPIRED');
      expect(batch.items[0].discountAmount).toBe(0);

      await expect(
        service.validateCode('EXPIRED10', 1000, undefined, undefined, {
          mode: 'preview',
        }),
      ).rejects.toMatchObject({ response: { code: 'PROMOTION_EXPIRED' } });
    });

    it('soft matrix: PROMOTION_MIN_PURCHASE soft in batch; single preview hard', async () => {
      promotionRepository.findOne.mockResolvedValue(minPurchasePromo);

      const batch = await service.validatePromotionsBatch([{ code: 'MIN500' }], 100);
      expect(batch.items[0].eligible).toBe(false);
      expect(batch.items[0].ineligibilityReason).toBe('PROMOTION_MIN_PURCHASE');

      await expect(
        service.validateCode('MIN500', 100, undefined, undefined, { mode: 'preview' }),
      ).rejects.toMatchObject({ response: { code: 'PROMOTION_MIN_PURCHASE' } });
    });

    it('SF-CHK-088: platform % with min spend met is eligible with null reason', async () => {
      const platformSixteen = {
        ...mockPromotion,
        id: 'promo-16',
        code: 'SAVE16',
        name: '16% off',
        type: PromotionType.PERCENTAGE,
        discountValue: 16,
        minPurchaseAmount: 200,
        usagePerCustomer: 0,
        conditions: {},
      };
      promotionRepository.findOne.mockResolvedValue(platformSixteen);

      const batch = await service.validatePromotionsBatch(
        [{ id: platformSixteen.id, code: 'SAVE16' }],
        459,
        undefined,
        { customerId: 'cust-1' },
      );

      expect(batch.items[0].eligible).toBe(true);
      expect(batch.items[0].ineligibilityReason).toBeNull();
      expect(batch.items[0].discountAmount).toBeCloseTo(73.44, 2);
    });

    it('SF-CHK-088: exhausted usagePerCustomer soft-maps PROMOTION_CUSTOMER_LIMIT (never null reason)', async () => {
      const oncePromo = {
        ...mockPromotion,
        id: 'promo-once',
        code: 'ONCE16',
        type: PromotionType.PERCENTAGE,
        discountValue: 16,
        minPurchaseAmount: 200,
        usagePerCustomer: 1,
        conditions: {},
      };
      promotionRepository.findOne.mockResolvedValue(oncePromo);
      usageQueryBuilder.getCount.mockResolvedValue(1);

      const batch = await service.validatePromotionsBatch([{ code: 'ONCE16' }], 459, undefined, {
        customerId: 'cust-1',
      });

      expect(batch.items[0].eligible).toBe(false);
      expect(batch.items[0].ineligibilityReason).toBe('PROMOTION_CUSTOMER_LIMIT');
      expect(batch.items[0].discountAmount).toBe(0);
    });

    it('unknown id → soft INVALID_PROMOTION; does not abort sibling', async () => {
      promotionRepository.findOne.mockImplementation(
        ({ where }: { where: { id?: string; code?: string } }) => {
          if (where?.id === 'missing-id') {
            return Promise.resolve(null);
          }
          if (where?.code === percentPromo.code || where?.id === percentPromo.id) {
            return Promise.resolve(percentPromo);
          }
          return Promise.resolve(null);
        },
      );

      const result = await service.validatePromotionsBatch(
        [{ id: 'missing-id' }, { code: 'WELCOME10' }],
        1000,
      );

      expect(result.items).toHaveLength(2);
      expect(result.items[0].eligible).toBe(false);
      expect(result.items[0].ineligibilityReason).toBe('INVALID_PROMOTION');
      expect(result.items[0].id).toBeNull();
      expect(result.items[0].code).toBe('');
      expect(result.items[1].eligible).toBe(true);
      expect(result.items[1].discountAmount).toBe(100);
    });

    it('id + mismatched code → soft INVALID_PROMOTION', async () => {
      promotionRepository.findOne.mockResolvedValue(percentPromo);

      const result = await service.validatePromotionsBatch(
        [{ id: percentPromo.id, code: 'WRONGCODE' }],
        1000,
      );

      expect(result.items).toHaveLength(1);
      expect(result.items[0].eligible).toBe(false);
      expect(result.items[0].ineligibilityReason).toBe('INVALID_PROMOTION');
    });

    it('duplicate slots: no server dedupe; items.length === promotions.length', async () => {
      promotionRepository.findOne.mockResolvedValue(percentPromo);

      const result = await service.validatePromotionsBatch(
        [{ code: 'WELCOME10' }, { code: 'WELCOME10' }, { id: percentPromo.id }],
        1000,
      );

      expect(result.items).toHaveLength(3);
      expect(result.items.every((i) => i.eligible && i.code === 'WELCOME10')).toBe(true);
    });

    it('identity-scoped newCustomer gate cache: Order COUNT once per customerId', async () => {
      const promoA = { ...newCustomerPromo, id: 'nc-a', code: 'NCA' };
      const promoB = { ...newCustomerPromo, id: 'nc-b', code: 'NCB' };
      promotionRepository.findOne.mockImplementation(
        ({ where }: { where: { id?: string; code?: string } }) => {
          if (where?.code === 'NCA' || where?.id === 'nc-a') {
            return Promise.resolve(promoA);
          }
          if (where?.code === 'NCB' || where?.id === 'nc-b') {
            return Promise.resolve(promoB);
          }
          return Promise.resolve(null);
        },
      );

      await service.validatePromotionsBatch([{ code: 'NCA' }, { code: 'NCB' }], 1000, undefined, {
        customerId: 'cust-paid',
      });

      expect(orderRepository.createQueryBuilder).toHaveBeenCalledTimes(1);
      expect(customerRepository.findOne).toHaveBeenCalledTimes(1);
    });

    it('AC-048: batch soft reason equals validateCode preview for ORDER_HISTORY', async () => {
      promotionRepository.findOne.mockResolvedValue(newCustomerPromo);
      const customer = { customerId: 'cust-paid' };

      const preview = await validateCodeExtended(service, 'NEWCUST10', 1000, undefined, customer, {
        mode: 'preview',
      });
      const batch = await service.validatePromotionsBatch(
        [{ code: 'NEWCUST10' }],
        1000,
        undefined,
        customer,
      );

      expect(batch.items[0].ineligibilityReason).toBe(preview.ineligibilityReason);
      expect(batch.items[0].discountAmount).toBe(preview.discountAmount);
      expect(batch.items[0].eligible).toBe(false);
      expect(preview.ineligibilityReason).toBe('ORDER_HISTORY');
    });

    it('empty targets → whole-query INVALID_VALIDATE_PROMOTIONS_INPUT', async () => {
      await expect(service.validatePromotionsBatch([], 1000)).rejects.toMatchObject({
        response: { code: 'INVALID_VALIDATE_PROMOTIONS_INPUT' },
      });
    });

    it('>20 targets → whole-query INVALID_VALIDATE_PROMOTIONS_INPUT', async () => {
      const targets = Array.from({ length: 21 }, (_, i) => ({ code: `C${i}` }));
      await expect(service.validatePromotionsBatch(targets, 1000)).rejects.toMatchObject({
        response: { code: 'INVALID_VALIDATE_PROMOTIONS_INPUT' },
      });
    });

    it('inactive resolved by id → soft INVALID_PROMOTION', async () => {
      promotionRepository.findOne.mockResolvedValue({
        ...percentPromo,
        isActive: false,
      });

      const result = await service.validatePromotionsBatch([{ id: percentPromo.id }], 1000);
      expect(result.items[0].eligible).toBe(false);
      expect(result.items[0].ineligibilityReason).toBe('INVALID_PROMOTION');
      expect(result.items[0].id).toBe(percentPromo.id);
      expect(result.items[0].code).toBe(percentPromo.code);
    });
  });
});

describe('ValidatePromotions* inputs (Decision 6)', () => {
  it('MAX_VALIDATE_PROMOTIONS_TARGETS equals 20', () => {
    expect(MAX_VALIDATE_PROMOTIONS_TARGETS).toBe(20);
  });

  it('rejects target missing both id and code (at-least-one-of)', async () => {
    const target = new ValidatePromotionsTargetInput();
    const errors = await validate(target);
    expect(errors.length).toBeGreaterThan(0);
    const messages = errors.flatMap((e) => Object.values(e.constraints ?? {}));
    expect(messages.some((m) => /id or code/i.test(m))).toBe(true);
  });

  it('accepts target with only code', async () => {
    const target = new ValidatePromotionsTargetInput();
    target.code = 'WELCOME10';
    const errors = await validate(target);
    expect(errors).toHaveLength(0);
  });

  it('rejects empty promotions array on ValidatePromotionsInput', async () => {
    const input = new ValidatePromotionsInput();
    input.promotions = [];
    input.subtotal = 100;
    const errors = await validate(input);
    expect(errors.some((e) => e.property === 'promotions')).toBe(true);
  });

  it('rejects >20 promotions on ValidatePromotionsInput', async () => {
    const input = new ValidatePromotionsInput();
    input.promotions = Array.from({ length: 21 }, (_, i) => {
      const t = new ValidatePromotionsTargetInput();
      t.code = `C${i}`;
      return t;
    });
    input.subtotal = 100;
    const errors = await validate(input);
    expect(errors.some((e) => e.property === 'promotions')).toBe(true);
  });

  it('rejects negative subtotal on ValidatePromotionsInput', async () => {
    const input = new ValidatePromotionsInput();
    const target = new ValidatePromotionsTargetInput();
    target.code = 'WELCOME10';
    input.promotions = [target];
    input.subtotal = -1;
    const errors = await validate(input);
    expect(errors.some((e) => e.property === 'subtotal')).toBe(true);
  });
});

describe('reservePromotionUsage (iss-0100 / MS-109)', () => {
  function service(): PromotionsService {
    return new PromotionsService({} as never, {} as never, {} as never, {} as never, {} as never);
  }

  it('rejects when the locked row is already at the global usage limit', async () => {
    const manager = {
      findOne: jest.fn().mockResolvedValue({
        id: 'promo-1',
        usageLimit: 1,
        usageCount: 1,
        usagePerCustomer: 1,
      }),
    };

    await expect(
      service().reservePromotionUsage(manager as never, 'promo-1'),
    ).rejects.toMatchObject({
      response: { code: 'PROMOTION_LIMIT' },
    });
    expect(manager.findOne).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ lock: { mode: 'pessimistic_write' } }),
    );
  });

  it('rejects when the same customer already used their allowance', async () => {
    const qb = {
      innerJoin: jest.fn().mockReturnThis(),
      leftJoin: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getCount: jest.fn().mockResolvedValue(1),
    };
    const manager = {
      findOne: jest.fn().mockResolvedValue({
        id: 'promo-1',
        usageLimit: 10,
        usageCount: 1,
        usagePerCustomer: 1,
      }),
      getRepository: jest.fn().mockReturnValue({
        createQueryBuilder: jest.fn().mockReturnValue(qb),
      }),
    };

    await expect(
      service().reservePromotionUsage(manager as never, 'promo-1', { customerId: 'cust-1' }),
    ).rejects.toMatchObject({
      response: { code: 'PROMOTION_CUSTOMER_LIMIT' },
    });
  });

  it('allows the reservation when both caps still have room', async () => {
    const manager = {
      findOne: jest.fn().mockResolvedValue({
        id: 'promo-1',
        usageLimit: 1,
        usageCount: 0,
        usagePerCustomer: 0,
      }),
    };

    await expect(
      service().reservePromotionUsage(manager as never, 'promo-1'),
    ).resolves.toBeUndefined();
  });
});
