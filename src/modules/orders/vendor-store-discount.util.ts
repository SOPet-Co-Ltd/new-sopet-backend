import { PromotionScope } from '../../database/entities/promotion.entity';
import type { PromotionUsage } from '../../database/entities/promotion-usage.entity';
import type { OrderItem } from '../../database/entities/order-item.entity';

export type PromotionUsageForDiscount = Pick<PromotionUsage, 'discountAmount'> & {
  promotion?: {
    storeId: string | null;
    scope: PromotionScope;
  } | null;
};

export type StoreShippingForDiscount = {
  storeId: string;
  shippingFee: number;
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

function shippingFeeForStore(
  storeShippings: StoreShippingForDiscount[] | undefined | null,
  storeId: string,
): number {
  const row = storeShippings?.find((shipping) => shipping.storeId === storeId);
  return row ? Number(row.shippingFee ?? 0) : 0;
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

function distributePlatformPool(params: {
  pool: number;
  storeIds: string[];
  subtotalByStore: Map<string, number>;
  orderSubtotal: number;
  roomAfterOwn: Map<string, number>;
}): Map<string, number> {
  const { pool, storeIds, subtotalByStore, orderSubtotal, roomAfterOwn } = params;
  const rawAlloc = new Map<string, number>();
  for (const id of storeIds) rawAlloc.set(id, 0);

  if (pool <= 0 || orderSubtotal <= 0) {
    return rawAlloc;
  }

  let remaining = pool;
  const room = new Map(roomAfterOwn);

  while (remaining > 1e-9) {
    const eligible = storeIds.filter((id) => (room.get(id) ?? 0) > 1e-9);
    if (eligible.length === 0) break;

    const weightSum = eligible.reduce((sum, id) => sum + (subtotalByStore.get(id) ?? 0), 0);
    if (weightSum <= 0) break;

    let distributed = 0;
    for (const id of eligible) {
      const weight = subtotalByStore.get(id) ?? 0;
      const share = (remaining * weight) / weightSum;
      const applied = Math.min(share, room.get(id) ?? 0);
      rawAlloc.set(id, (rawAlloc.get(id) ?? 0) + applied);
      room.set(id, (room.get(id) ?? 0) - applied);
      distributed += applied;
    }

    if (distributed < 1e-9) break;
    remaining -= distributed;
  }

  const rounded = new Map<string, number>();
  let sumRounded = 0;
  for (const id of storeIds) {
    const value = roundMoney(rawAlloc.get(id) ?? 0);
    rounded.set(id, value);
    sumRounded += value;
  }

  let pennyDrift = roundMoney(pool - sumRounded);
  if (Math.abs(pennyDrift) >= 0.005) {
    const ranked = [...storeIds].sort((a, b) => {
      const roomLeftA = roundMoney((roomAfterOwn.get(a) ?? 0) - (rounded.get(a) ?? 0));
      const roomLeftB = roundMoney((roomAfterOwn.get(b) ?? 0) - (rounded.get(b) ?? 0));
      if (roomLeftB !== roomLeftA) return roomLeftB - roomLeftA;
      return a.localeCompare(b);
    });

    for (const id of ranked) {
      const roomLeft = roundMoney((roomAfterOwn.get(id) ?? 0) - (rounded.get(id) ?? 0));
      if (pennyDrift > 0 && roomLeft <= 0) continue;

      const adjust = pennyDrift > 0 ? Math.min(pennyDrift, Math.max(roomLeft, 0)) : pennyDrift;
      rounded.set(id, roundMoney((rounded.get(id) ?? 0) + adjust));
      pennyDrift = roundMoney(pennyDrift - adjust);
      if (Math.abs(pennyDrift) < 0.005) break;
    }
  }

  return rounded;
}

function computeMultiStoreViewerDiscount(params: {
  orderSubtotal: number;
  orderDiscountAmount: number;
  storeId: string;
  items: OrderItem[];
  promotionUsages: PromotionUsageForDiscount[];
  storeShippings?: StoreShippingForDiscount[] | null;
}): number {
  const { orderSubtotal, orderDiscountAmount, storeId, items, promotionUsages, storeShippings } =
    params;

  const storeIds = uniqueStoreIds(items);
  const ownCouponByStore = new Map<string, number>();
  for (const id of storeIds) ownCouponByStore.set(id, 0);

  let platformPool = 0;
  let classified = 0;

  for (const usage of promotionUsages) {
    const amount = Number(usage.discountAmount ?? 0);
    if (amount <= 0) continue;

    const promotion = usage.promotion;
    if (!promotion) {
      classified += amount;
      continue;
    }

    if (promotion.scope === PromotionScope.STORE) {
      if (promotion.storeId) {
        ownCouponByStore.set(
          promotion.storeId,
          (ownCouponByStore.get(promotion.storeId) ?? 0) + amount,
        );
      }
      classified += amount;
      continue;
    }

    if (promotion.scope === PromotionScope.PLATFORM) {
      platformPool += amount;
      classified += amount;
    }
  }

  platformPool += Math.max(0, orderDiscountAmount - classified);

  const subtotalByStore = new Map<string, number>();
  const roomAfterOwn = new Map<string, number>();
  const ownApplied = new Map<string, number>();

  for (const id of storeIds) {
    const subtotal = sumStoreSubtotal(items, id);
    const capacity = subtotal + shippingFeeForStore(storeShippings, id);
    const own = ownCouponByStore.get(id) ?? 0;
    const appliedOwn = Math.min(own, capacity);

    subtotalByStore.set(id, subtotal);
    ownApplied.set(id, appliedOwn);
    roomAfterOwn.set(id, Math.max(0, capacity - appliedOwn));
  }

  const platformAlloc = distributePlatformPool({
    pool: platformPool,
    storeIds,
    subtotalByStore,
    orderSubtotal,
    roomAfterOwn,
  });

  const totalForViewer = roundMoney(
    (ownApplied.get(storeId) ?? 0) + (platformAlloc.get(storeId) ?? 0),
  );

  return roundMoney(Math.min(totalForViewer, orderDiscountAmount));
}

/**
 * Discount shown in vendor "สรุปยอดร้านของคุณ" for one store on a (possibly) multi-store order.
 */
export function computeViewerStoreDiscountAmount(params: {
  orderSubtotal: number;
  orderDiscountAmount: number;
  storeId: string;
  items?: OrderItem[];
  storeShippings?: StoreShippingForDiscount[] | null;
  promotionUsages?: PromotionUsageForDiscount[] | null;
  /** When true, usages were eagerly loaded (may be empty). When false/undefined, use legacy proration. */
  promotionUsagesLoaded?: boolean;
}): number {
  const {
    orderSubtotal,
    orderDiscountAmount,
    storeId,
    items,
    storeShippings,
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

  return computeMultiStoreViewerDiscount({
    orderSubtotal,
    orderDiscountAmount,
    storeId,
    items: items ?? [],
    promotionUsages: promotionUsages ?? [],
    storeShippings,
  });
}
