import { BadRequestException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { InventoryService } from './inventory.service';
import { OrderItem } from '../../database/entities/order-item.entity';
import { ProductVariant } from '../../database/entities/product-variant.entity';
import {
  InventoryTransaction,
  InventoryTransactionType,
} from '../../database/entities/inventory-transaction.entity';

describe('InventoryService', () => {
  let service: InventoryService;

  const manager = {
    find: jest.fn(),
    findOne: jest.fn(),
    update: jest.fn(),
    save: jest.fn(),
    create: jest.fn((_entity, data) => data),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module = await Test.createTestingModule({
      providers: [
        InventoryService,
        { provide: getRepositoryToken(OrderItem), useValue: {} },
        { provide: getRepositoryToken(ProductVariant), useValue: {} },
        { provide: getRepositoryToken(InventoryTransaction), useValue: {} },
      ],
    }).compile();

    service = module.get(InventoryService);
  });

  it('restores stock for each order item and logs RETURN transactions', async () => {
    manager.find.mockImplementation((entity: unknown) => {
      if (entity === OrderItem) {
        return Promise.resolve([
          { id: 'item-1', orderId: 'order-1', variantId: 'var-1', quantity: 2 },
        ]);
      }
      if (entity === InventoryTransaction) {
        return Promise.resolve([
          {
            variantId: 'var-1',
            type: InventoryTransactionType.SALE,
            quantityChange: -2,
          },
        ]);
      }
      return Promise.resolve([]);
    });
    manager.findOne.mockResolvedValue({ id: 'var-1', stockQuantity: 3 });
    manager.update.mockResolvedValue(undefined);
    manager.save.mockResolvedValue(undefined);

    const restored = await service.restoreOrderStock('order-1', manager as never, 'Payment failed');

    expect(restored).toBe(true);
    expect(manager.update).toHaveBeenCalledWith(ProductVariant, 'var-1', {
      stockQuantity: 5,
    });
    expect(manager.save).toHaveBeenCalledWith(
      InventoryTransaction,
      expect.objectContaining({
        variantId: 'var-1',
        type: InventoryTransactionType.RETURN,
        quantityChange: 2,
        quantityAfter: 5,
        referenceId: 'order-1',
        referenceType: 'order',
        notes: 'Payment failed',
      }),
    );
  });

  it('restores stock when order reserved without SALE ledger rows', async () => {
    manager.find.mockImplementation((entity: unknown) => {
      if (entity === OrderItem) {
        return Promise.resolve([
          { id: 'item-1', orderId: 'order-1', variantId: 'var-1', quantity: 2 },
        ]);
      }
      if (entity === InventoryTransaction) {
        return Promise.resolve([]);
      }
      return Promise.resolve([]);
    });
    manager.findOne.mockResolvedValue({ id: 'var-1', stockQuantity: 8 });
    manager.update.mockResolvedValue(undefined);
    manager.save.mockResolvedValue(undefined);

    const restored = await service.restoreOrderStock('order-1', manager as never, 'Stale cancel');

    expect(restored).toBe(true);
    expect(manager.update).toHaveBeenCalledWith(ProductVariant, 'var-1', {
      stockQuantity: 10,
    });
  });

  it('is idempotent when stock was already restored', async () => {
    manager.find.mockImplementation((entity: unknown) => {
      if (entity === OrderItem) {
        return Promise.resolve([
          { id: 'item-1', orderId: 'order-1', variantId: 'var-1', quantity: 2 },
        ]);
      }
      if (entity === InventoryTransaction) {
        return Promise.resolve([
          {
            variantId: 'var-1',
            type: InventoryTransactionType.SALE,
            quantityChange: -2,
          },
          {
            variantId: 'var-1',
            type: InventoryTransactionType.RETURN,
            quantityChange: 2,
          },
        ]);
      }
      return Promise.resolve([]);
    });

    const restored = await service.restoreOrderStock('order-1', manager as never);

    expect(restored).toBe(false);
    expect(manager.update).not.toHaveBeenCalled();
    expect(manager.save).not.toHaveBeenCalled();
  });

  describe('restoreItemStock', () => {
    it('restores stock only for the given item ids', async () => {
      manager.find.mockImplementation((entity: unknown) => {
        if (entity === OrderItem) {
          return Promise.resolve([
            { id: 'item-1', orderId: 'order-1', variantId: 'var-1', quantity: 2 },
          ]);
        }
        if (entity === InventoryTransaction) {
          return Promise.resolve([
            {
              variantId: 'var-1',
              type: InventoryTransactionType.SALE,
              quantityChange: -2,
            },
          ]);
        }
        return Promise.resolve([]);
      });
      manager.findOne.mockResolvedValue({ id: 'var-1', stockQuantity: 1 });
      manager.update.mockResolvedValue(undefined);
      manager.save.mockResolvedValue(undefined);

      const restored = await service.restoreItemStock(
        'order-1',
        ['item-1'],
        manager as never,
        'Hold SLA cancel',
      );

      expect(restored).toBe(true);
      expect(manager.find).toHaveBeenCalledWith(
        OrderItem,
        expect.objectContaining({
          where: expect.objectContaining({ orderId: 'order-1', id: expect.anything() }),
        }),
      );
      expect(manager.update).toHaveBeenCalledTimes(1);
      expect(manager.update).toHaveBeenCalledWith(ProductVariant, 'var-1', {
        stockQuantity: 3,
      });
    });

    it('returns false when itemIds is empty', async () => {
      const restored = await service.restoreItemStock('order-1', [], manager as never);

      expect(restored).toBe(false);
      expect(manager.find).not.toHaveBeenCalled();
    });
  });

  describe('redeductOrderStock', () => {
    it('re-deducts after cancel restored stock', async () => {
      manager.find.mockImplementation((entity: unknown) => {
        if (entity === OrderItem) {
          return Promise.resolve([
            { id: 'item-1', orderId: 'order-1', variantId: 'var-1', quantity: 2 },
          ]);
        }
        if (entity === InventoryTransaction) {
          return Promise.resolve([
            {
              variantId: 'var-1',
              type: InventoryTransactionType.SALE,
              quantityChange: -2,
            },
            {
              variantId: 'var-1',
              type: InventoryTransactionType.RETURN,
              quantityChange: 2,
            },
          ]);
        }
        return Promise.resolve([]);
      });
      manager.findOne.mockResolvedValue({ id: 'var-1', stockQuantity: 10 });
      manager.update.mockResolvedValue(undefined);
      manager.save.mockResolvedValue(undefined);

      const deducted = await service.redeductOrderStock('order-1', manager as never, 'Reopen');

      expect(deducted).toBe(true);
      expect(manager.update).toHaveBeenCalledWith(ProductVariant, 'var-1', {
        stockQuantity: 8,
      });
      expect(manager.save).toHaveBeenCalledWith(
        InventoryTransaction,
        expect.objectContaining({
          type: InventoryTransactionType.SALE,
          quantityChange: -2,
        }),
      );
    });

    it('allows restore again after reopen and re-cancel cycle', async () => {
      manager.find.mockImplementation((entity: unknown) => {
        if (entity === OrderItem) {
          return Promise.resolve([
            { id: 'item-1', orderId: 'order-1', variantId: 'var-1', quantity: 1 },
          ]);
        }
        if (entity === InventoryTransaction) {
          return Promise.resolve([
            { variantId: 'var-1', type: InventoryTransactionType.SALE, quantityChange: -1 },
            { variantId: 'var-1', type: InventoryTransactionType.RETURN, quantityChange: 1 },
            { variantId: 'var-1', type: InventoryTransactionType.SALE, quantityChange: -1 },
          ]);
        }
        return Promise.resolve([]);
      });
      manager.findOne.mockResolvedValue({ id: 'var-1', stockQuantity: 5 });
      manager.update.mockResolvedValue(undefined);
      manager.save.mockResolvedValue(undefined);

      const restored = await service.restoreOrderStock('order-1', manager as never, 'Cancel again');

      expect(restored).toBe(true);
      expect(manager.save).toHaveBeenCalledWith(
        InventoryTransaction,
        expect.objectContaining({ type: InventoryTransactionType.RETURN, quantityChange: 1 }),
      );
    });

    it('throws when stock is insufficient on re-deduct', async () => {
      manager.find.mockImplementation((entity: unknown) => {
        if (entity === OrderItem) {
          return Promise.resolve([
            { id: 'item-1', orderId: 'order-1', variantId: 'var-1', quantity: 5 },
          ]);
        }
        if (entity === InventoryTransaction) {
          return Promise.resolve([
            { variantId: 'var-1', type: InventoryTransactionType.SALE, quantityChange: -5 },
            { variantId: 'var-1', type: InventoryTransactionType.RETURN, quantityChange: 5 },
          ]);
        }
        return Promise.resolve([]);
      });
      manager.findOne.mockResolvedValue({ id: 'var-1', stockQuantity: 0 });

      await expect(service.redeductOrderStock('order-1', manager as never)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });
  });
});
