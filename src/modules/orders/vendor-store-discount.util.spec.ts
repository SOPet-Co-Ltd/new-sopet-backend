import { PromotionScope } from '../../database/entities/promotion.entity';
import { computeViewerStoreDiscountAmount } from './vendor-store-discount.util';

describe('computeViewerStoreDiscountAmount', () => {
  const items = [
    { storeId: 'qa-limit', subtotal: 300 } as const,
    { storeId: 'xhappy', subtotal: 300 } as const,
  ];

  it('attributes own store coupon in full and splits platform discount (QA repro)', () => {
    const usages = [
      {
        discountAmount: 300,
        promotion: { storeId: 'qa-limit', scope: PromotionScope.STORE },
      },
      {
        discountAmount: 100,
        promotion: { storeId: 'xhappy', scope: PromotionScope.STORE },
      },
      {
        discountAmount: 50,
        promotion: { storeId: null, scope: PromotionScope.PLATFORM },
      },
    ];

    expect(
      computeViewerStoreDiscountAmount({
        orderSubtotal: 600,
        orderDiscountAmount: 450,
        storeId: 'qa-limit',
        items: items as never,
        promotionUsages: usages,
        promotionUsagesLoaded: true,
      }),
    ).toBe(325);

    expect(
      computeViewerStoreDiscountAmount({
        orderSubtotal: 600,
        orderDiscountAmount: 450,
        storeId: 'xhappy',
        items: items as never,
        promotionUsages: usages,
        promotionUsagesLoaded: true,
      }),
    ).toBe(125);
  });

  it('does not include another store’s coupon', () => {
    const usages = [
      {
        discountAmount: 100,
        promotion: { storeId: 'xhappy', scope: PromotionScope.STORE },
      },
    ];

    expect(
      computeViewerStoreDiscountAmount({
        orderSubtotal: 600,
        orderDiscountAmount: 100,
        storeId: 'qa-limit',
        items: items as never,
        promotionUsages: usages,
        promotionUsagesLoaded: true,
      }),
    ).toBe(0);

    expect(
      computeViewerStoreDiscountAmount({
        orderSubtotal: 600,
        orderDiscountAmount: 100,
        storeId: 'xhappy',
        items: items as never,
        promotionUsages: usages,
        promotionUsagesLoaded: true,
      }),
    ).toBe(100);
  });

  it('returns full discount for single-store orders', () => {
    const singleItem = [{ storeId: 'store-1', subtotal: 500 }];

    expect(
      computeViewerStoreDiscountAmount({
        orderSubtotal: 500,
        orderDiscountAmount: 80,
        storeId: 'store-1',
        items: singleItem as never,
        promotionUsages: [
          {
            discountAmount: 80,
            promotion: { storeId: 'store-1', scope: PromotionScope.STORE },
          },
        ],
        promotionUsagesLoaded: true,
      }),
    ).toBe(80);
  });

  it('falls back to full-order proration when usages were not loaded', () => {
    expect(
      computeViewerStoreDiscountAmount({
        orderSubtotal: 600,
        orderDiscountAmount: 450,
        storeId: 'qa-limit',
        items: items as never,
        promotionUsagesLoaded: false,
      }),
    ).toBe(225);
  });

  it('prorates unclassified remainder when usages sum short of order discount', () => {
    const usages = [
      {
        discountAmount: 300,
        promotion: { storeId: 'qa-limit', scope: PromotionScope.STORE },
      },
    ];

    expect(
      computeViewerStoreDiscountAmount({
        orderSubtotal: 600,
        orderDiscountAmount: 450,
        storeId: 'qa-limit',
        items: items as never,
        promotionUsages: usages,
        promotionUsagesLoaded: true,
      }),
    ).toBe(300 + 75);
  });
});
