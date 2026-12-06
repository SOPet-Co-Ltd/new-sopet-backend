import { Promotion } from '../../database/entities/promotion.entity';
import { PromotionUsage } from '../../database/entities/promotion-usage.entity';
import { releaseOrderPromotionUsages } from './release-order-promotion-usages.util';

// iss-0085: cancelled / refunded orders must give coupon entitlement back.
describe('releaseOrderPromotionUsages', () => {
  function buildManager(deletedRows: Array<{ promotion_id: string }>) {
    const deleteChain = {
      delete: jest.fn().mockReturnThis(),
      from: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      returning: jest.fn().mockReturnThis(),
      execute: jest.fn().mockResolvedValue({ raw: deletedRows }),
    };
    const updateChain = {
      update: jest.fn().mockReturnThis(),
      set: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      execute: jest.fn().mockResolvedValue({}),
    };
    const manager = {
      createQueryBuilder: jest.fn().mockReturnValueOnce(deleteChain).mockReturnValue(updateChain),
    };
    return { manager, deleteChain, updateChain };
  }

  it('deletes the order usages and decrements usage_count per promotion', async () => {
    const { manager, deleteChain, updateChain } = buildManager([
      { promotion_id: 'promo-store' },
      { promotion_id: 'promo-platform' },
    ]);

    const released = await releaseOrderPromotionUsages(manager as never, 'ord-1');

    expect(released).toBe(2);
    expect(deleteChain.from).toHaveBeenCalledWith(PromotionUsage);
    expect(deleteChain.where).toHaveBeenCalledWith('order_id = :orderId', { orderId: 'ord-1' });
    expect(updateChain.update).toHaveBeenCalledWith(Promotion);
    expect(updateChain.where).toHaveBeenNthCalledWith(1, 'id = :promotionId', {
      promotionId: 'promo-store',
    });
    expect(updateChain.where).toHaveBeenNthCalledWith(2, 'id = :promotionId', {
      promotionId: 'promo-platform',
    });
    const setArg = updateChain.set.mock.calls[0][0] as { usageCount: () => string };
    expect(setArg.usageCount()).toBe('GREATEST(usage_count - 1, 0)');
  });

  it('does nothing when the order had no promotion usages (idempotent re-run)', async () => {
    const { manager, updateChain } = buildManager([]);

    const released = await releaseOrderPromotionUsages(manager as never, 'ord-1');

    expect(released).toBe(0);
    expect(updateChain.update).not.toHaveBeenCalled();
  });
});
