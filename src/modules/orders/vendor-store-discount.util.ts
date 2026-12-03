import { PromotionScope } from '../../database/entities/promotion.entity';
import type { PromotionUsage } from '../../database/entities/promotion-usage.entity';
import type { OrderItem } from '../../database/entities/order-item.entity';

export type PromotionUsageForDiscount = Pick<PromotionUsage, 'discountAmount'> & {
  promotion?: {
    storeId: string | null;
    scope: PromotionScope;
  } | null;
};

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

function sumStoreSubtotal(items: OrderItem[] | undefined, storeId: string): number {
  if (!items?.length) return 0;
  return items
    .filter((item) => item.storeId === storeId)
    .reduce((sum, item) => sum + Number(item.subtotal ?? 0), 0);
}

function uniqueStoreIds(items: OrderItem[] | undefined): string[] {
  if (!items?.length) return [];
  return [...new Set(items.map((item) => item.storeId))];
}

/** Legacy proration when promotion_usages are unavailable. */
function prorateFullOrderDiscount(
  orderDiscountAmount: number,
  orderSubtotal: number,
  storeSubtotal: number,
): number {
  if (orderDiscountAmount <= 0 || orderSubtotal <= 0) return 0;
  return roundMoney((orderDiscountAmount * storeSubtotal) / orderSubtotal);
}

/**
 * Discount shown in vendor "สรุปยอดร้านของคุณ" for one store on a (possibly) multi-store order.
 */
export function computeViewerStoreDiscountAmount(params: {
  orderSubtotal: number;
  orderDiscountAmount: number;
  storeId: string;
  items?: OrderItem[];
  promotionUsages?: PromotionUsageForDiscount[] | null;
  /** When true, usages were eagerly loaded (may be empty). When false/undefined, use legacy proration. */
  promotionUsagesLoaded?: boolean;
}): number {
  const {
    orderSubtotal,
    orderDiscountAmount,
    storeId,
    items,
    promotionUsages,
    promotionUsagesLoaded,
  } = params;

  if (orderDiscountAmount <= 0) return 0;

  const storeIds = uniqueStoreIds(items);
  if (storeIds.length <= 1) {
    return orderDiscountAmount;
  }

  const storeSubtotal = sumStoreSubtotal(items, storeId);
  if (storeSubtotal <= 0) return 0;

  if (!promotionUsagesLoaded) {
    return prorateFullOrderDiscount(orderDiscountAmount, orderSubtotal, storeSubtotal);
  }

  const usages = promotionUsages ?? [];

  let ownStoreDiscount = 0;
  let platformDiscount = 0;
  let classified = 0;

  for (const usage of usages) {
    const amount = Number(usage.discountAmount ?? 0);
    if (amount <= 0) continue;

    const promotion = usage.promotion;
    if (!promotion) {
      classified += amount;
      continue;
    }

    if (promotion.scope === PromotionScope.STORE) {
      if (promotion.storeId === storeId) {
        ownStoreDiscount += amount;
      }
      classified += amount;
      continue;
    }

    if (promotion.scope === PromotionScope.PLATFORM) {
      platformDiscount += amount;
      classified += amount;
    }
  }

  let result = ownStoreDiscount;

  if (platformDiscount > 0 && orderSubtotal > 0) {
    result += roundMoney((platformDiscount * storeSubtotal) / orderSubtotal);
  }

  const remainder = Math.max(0, orderDiscountAmount - classified);
  if (remainder > 0 && orderSubtotal > 0) {
    result += roundMoney((remainder * storeSubtotal) / orderSubtotal);
  }

  return roundMoney(Math.min(result, orderDiscountAmount));
}
