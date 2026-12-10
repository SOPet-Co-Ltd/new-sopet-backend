import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { EntityManager, In } from 'typeorm';
import { OrderItem } from '../../database/entities/order-item.entity';
import { ProductVariant } from '../../database/entities/product-variant.entity';
import {
  InventoryTransaction,
  InventoryTransactionType,
} from '../../database/entities/inventory-transaction.entity';

@Injectable()
export class InventoryService {
  private readonly logger = new Logger(InventoryService.name);

  /**
   * Returns stock deducted at order creation. Idempotent per order line quantity —
   * skips variants that are already fully restored for this order.
   */
  async restoreOrderStock(
    orderId: string,
    manager: EntityManager,
    notes?: string,
  ): Promise<boolean> {
    const items = await manager.find(OrderItem, { where: { orderId } });
    return this.restoreStockForItems(orderId, items, manager, notes ?? 'Order stock restored');
  }

  /**
   * Item-scoped stock restore for partial cancel (e.g. hold SLA). Idempotent per
   * order+variant RETURN — same keying as restoreOrderStock. Do not use whole-order
   * restore for partial held-item exits.
   */
  async restoreItemStock(
    orderId: string,
    itemIds: string[],
    manager: EntityManager,
    notes?: string,
  ): Promise<boolean> {
    if (itemIds.length === 0) {
      return false;
    }

    const items = await manager.find(OrderItem, {
      where: { orderId, id: In(itemIds) },
    });
    return this.restoreStockForItems(orderId, items, manager, notes ?? 'Order item stock restored');
  }

  /**
   * Re-deduct stock after admin reopens a cancelled/refunded order. Idempotent while
   * SALE quantity already covers line quantities for each variant.
   */
  async redeductOrderStock(
    orderId: string,
    manager: EntityManager,
    notes?: string,
  ): Promise<boolean> {
    const items = await manager.find(OrderItem, { where: { orderId } });
    if (items.length === 0) {
      return false;
    }

    let deductedAny = false;
    const pendingRedeductByVariant = new Map<string, number>();

    for (const item of items) {
      let redeductQty = pendingRedeductByVariant.get(item.variantId);
      if (redeductQty === undefined) {
        redeductQty = await this.getPendingRedeductQuantity(orderId, item.variantId, manager);
        pendingRedeductByVariant.set(item.variantId, redeductQty);
      }
      if (redeductQty <= 0) {
        continue;
      }

      const variant = await manager.findOne(ProductVariant, {
        where: { id: item.variantId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!variant) {
        this.logger.warn(
          `Skipping stock rededuct for order ${orderId}: variant ${item.variantId} not found`,
        );
        continue;
      }

      const deductQty = Math.min(item.quantity, redeductQty);
      const newStock = variant.stockQuantity - deductQty;
      if (newStock < 0) {
        throw new BadRequestException({
          code: 'INSUFFICIENT_STOCK',
          message: `Insufficient stock for variant ${item.variantId}`,
        });
      }

      await manager.update(ProductVariant, variant.id, {
        stockQuantity: newStock,
      });

      await manager.save(
        InventoryTransaction,
        manager.create(InventoryTransaction, {
          variantId: variant.id,
          type: InventoryTransactionType.SALE,
          quantityChange: -deductQty,
          quantityAfter: newStock,
          referenceId: orderId,
          referenceType: 'order',
          notes: notes ?? 'Order stock re-deducted after reopen',
        }),
      );

      pendingRedeductByVariant.set(item.variantId, redeductQty - deductQty);
      deductedAny = true;
    }

    return deductedAny;
  }

  /**
   * Quantity that can be re-sold after cancel/restock (RETURN caught up with SALE).
   */
  private async getPendingRedeductQuantity(
    orderId: string,
    variantId: string,
    manager: EntityManager,
  ): Promise<number> {
    const { saleQty, returnQty } = await this.sumOrderVariantMovements(orderId, variantId, manager);
    if (saleQty <= 0) {
      return 0;
    }
    const netAllocated = saleQty - returnQty;
    if (netAllocated > 0) {
      return 0;
    }
    return saleQty;
  }

  private async sumOrderVariantMovements(
    orderId: string,
    variantId: string,
    manager: EntityManager,
  ): Promise<{ saleQty: number; returnQty: number }> {
    const txs = await manager.find(InventoryTransaction, {
      where: {
        referenceId: orderId,
        referenceType: 'order',
        variantId,
      },
    });

    let saleQty = 0;
    let returnQty = 0;
    for (const tx of txs) {
      if (tx.type === InventoryTransactionType.SALE) {
        saleQty += Math.abs(tx.quantityChange);
      }
      if (tx.type === InventoryTransactionType.RETURN) {
        returnQty += tx.quantityChange;
      }
    }

    return { saleQty, returnQty };
  }

  /**
   * Quantity still to return for an order variant. Uses SALE/RETURN ledger when present;
   * otherwise falls back to order line quantity (e.g. stale-cancel e2e seeds).
   */
  private async getUnrestoredQuantity(
    orderId: string,
    variantId: string,
    orderedQty: number,
    manager: EntityManager,
  ): Promise<number> {
    const { saleQty, returnQty } = await this.sumOrderVariantMovements(orderId, variantId, manager);
    const baseQty = saleQty > 0 ? saleQty : orderedQty;
    return Math.max(0, baseQty - returnQty);
  }

  private async restoreStockForItems(
    orderId: string,
    items: OrderItem[],
    manager: EntityManager,
    notes: string,
  ): Promise<boolean> {
    if (items.length === 0) {
      return false;
    }

    let restoredAny = false;
    const pendingRestoreByVariant = new Map<string, number>();
    const orderedQtyByVariant = new Map<string, number>();
    for (const item of items) {
      orderedQtyByVariant.set(
        item.variantId,
        (orderedQtyByVariant.get(item.variantId) ?? 0) + item.quantity,
      );
    }

    for (const item of items) {
      let unrestoredSale = pendingRestoreByVariant.get(item.variantId);
      if (unrestoredSale === undefined) {
        const orderedQty = orderedQtyByVariant.get(item.variantId) ?? 0;
        unrestoredSale = await this.getUnrestoredQuantity(
          orderId,
          item.variantId,
          orderedQty,
          manager,
        );
        pendingRestoreByVariant.set(item.variantId, unrestoredSale);
      }

      if (unrestoredSale <= 0) {
        continue;
      }

      const variant = await manager.findOne(ProductVariant, {
        where: { id: item.variantId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!variant) {
        this.logger.warn(
          `Skipping stock restore for order ${orderId}: variant ${item.variantId} not found`,
        );
        continue;
      }

      const restoreQty = Math.min(item.quantity, unrestoredSale);
      const newStock = variant.stockQuantity + restoreQty;

      await manager.update(ProductVariant, variant.id, {
        stockQuantity: newStock,
      });

      await manager.save(
        InventoryTransaction,
        manager.create(InventoryTransaction, {
          variantId: variant.id,
          type: InventoryTransactionType.RETURN,
          quantityChange: restoreQty,
          quantityAfter: newStock,
          referenceId: orderId,
          referenceType: 'order',
          notes,
        }),
      );

      pendingRestoreByVariant.set(item.variantId, unrestoredSale - restoreQty);
      restoredAny = true;
    }

    return restoredAny;
  }
}
