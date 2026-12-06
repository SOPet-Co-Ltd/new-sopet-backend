import { EntityManager } from 'typeorm';
import { Promotion } from '../../database/entities/promotion.entity';
import { PromotionUsage } from '../../database/entities/promotion-usage.entity';

/**
 * Gives back the coupon entitlement consumed by an order that is cancelled or refunded.
 *
 * Removes the order's promotion_usages rows (so per-customer limits stop counting them)
 * and decrements promotions.usage_count once per removed row. The DELETE ... RETURNING is
 * atomic, so calling this again for the same order (or concurrently) releases nothing twice.
 * Must run inside the same transaction as the order status change.
 */
export async function releaseOrderPromotionUsages(
  manager: EntityManager,
  orderId: string,
): Promise<number> {
  const result = await manager
    .createQueryBuilder()
    .delete()
    .from(PromotionUsage)
    .where('order_id = :orderId', { orderId })
    .returning('promotion_id')
    .execute();

  const released = ((result.raw ?? []) as Array<{ promotion_id: string }>).map(
    (row) => row.promotion_id,
  );

  for (const promotionId of released) {
    await manager
      .createQueryBuilder()
      .update(Promotion)
      .set({ usageCount: () => 'GREATEST(usage_count - 1, 0)' })
      .where('id = :promotionId', { promotionId })
      .execute();
  }

  return released.length;
}
