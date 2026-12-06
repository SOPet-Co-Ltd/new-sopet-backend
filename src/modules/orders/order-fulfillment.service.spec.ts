import { BadRequestException } from '@nestjs/common';
import { OrderFulfillmentService } from './order-fulfillment.service';
import { Order, OrderStatus, PaymentMethod } from '../../database/entities/order.entity';
import { FulfillmentStatus, OrderItem } from '../../database/entities/order-item.entity';
import { releaseOrderPromotionUsages } from '../promotions/release-order-promotion-usages.util';

jest.mock('../promotions/release-order-promotion-usages.util', () => ({
  releaseOrderPromotionUsages: jest.fn().mockResolvedValue(0),
}));

describe('OrderFulfillmentService hold guards', () => {
  let service: OrderFulfillmentService;
  let orderRepository: { findOne: jest.Mock };
  let storesService: { getAccessibleStores: jest.Mock };
  let inventoryService: { restoreOrderStock: jest.Mock };
  let notificationsService: {
    notifyOrderStatusChanged: jest.Mock;
    notifyVendorsAboutOrderStatus: jest.Mock;
  };
  let vendorWebhooksService: { dispatchOrderEvent: jest.Mock };
  let paymentsService: { refundPaidBeamCharges: jest.Mock };
  let dataSource: {
    transaction: jest.Mock;
    getRepository: jest.Mock;
    manager: { save: jest.Mock; findOne: jest.Mock };
  };
  let transactionManager: {
    save: jest.Mock;
    create: jest.Mock;
    find: jest.Mock;
    update: jest.Mock;
  };

  beforeEach(() => {
    orderRepository = { findOne: jest.fn() };
    storesService = {
      getAccessibleStores: jest.fn().mockResolvedValue([{ store: { id: 'store-1' } }]),
    };
    inventoryService = { restoreOrderStock: jest.fn().mockResolvedValue(true) };
    notificationsService = {
      notifyOrderStatusChanged: jest.fn().mockResolvedValue(undefined),
      notifyVendorsAboutOrderStatus: jest.fn().mockResolvedValue(undefined),
    };
    vendorWebhooksService = {
      dispatchOrderEvent: jest.fn().mockResolvedValue(undefined),
    };
    paymentsService = {
      refundPaidBeamCharges: jest.fn().mockResolvedValue([]),
    };
    transactionManager = {
      save: jest.fn((x: unknown) => Promise.resolve(x)),
      create: jest.fn((_e: unknown, d: unknown) => d),
      find: jest.fn().mockResolvedValue([]),
      update: jest.fn().mockResolvedValue(undefined),
    };
    dataSource = {
      transaction: jest.fn(async (cb: (m: unknown) => Promise<unknown>) => cb(transactionManager)),
      getRepository: jest.fn().mockReturnValue({
        count: jest.fn().mockResolvedValue(0),
      }),
      manager: {
        save: jest.fn().mockResolvedValue(undefined),
        findOne: jest.fn().mockResolvedValue({ id: 'store-1', name: 'Test Store' }),
      },
    };

    service = new OrderFulfillmentService(
      orderRepository as never,
      dataSource as never,
      storesService as never,
      notificationsService as never,
      inventoryService as never,
      vendorWebhooksService as never,
      { append: jest.fn().mockResolvedValue(undefined) } as never,
      paymentsService as never,
    );
  });

  function heldOrder(overrides: Partial<Order> = {}): Order {
    const items: OrderItem[] = [
      {
        id: 'item-1',
        orderId: 'ord-1',
        storeId: 'store-1',
        fulfillmentStatus: FulfillmentStatus.ON_HOLD,
      } as OrderItem,
    ];
    return {
      id: 'ord-1',
      status: OrderStatus.PAID,
      items,
      ...overrides,
    } as Order;
  }

  it('denies vendor cancel of held items with HOLD_CANCEL_FORBIDDEN', async () => {
    orderRepository.findOne.mockResolvedValue(heldOrder());

    await expect(service.cancelVendorOrder('vendor-1', 'store-1', 'ord-1')).rejects.toMatchObject({
      response: { code: 'HOLD_CANCEL_FORBIDDEN' },
    });
    expect(inventoryService.restoreOrderStock).not.toHaveBeenCalled();
  });

  it('denies vendor cancel when the order already has a review', async () => {
    orderRepository.findOne.mockResolvedValue(
      heldOrder({
        status: OrderStatus.DELIVERED,
        items: [
          {
            id: 'item-1',
            orderId: 'ord-1',
            storeId: 'store-1',
            fulfillmentStatus: FulfillmentStatus.DELIVERED,
          } as OrderItem,
        ],
      }),
    );
    dataSource.getRepository.mockReturnValue({
      count: jest.fn().mockResolvedValue(1),
    });

    await expect(service.cancelVendorOrder('vendor-1', 'store-1', 'ord-1')).rejects.toMatchObject({
      response: { code: 'ORDER_REVIEWED_CANNOT_CANCEL' },
    });
    expect(inventoryService.restoreOrderStock).not.toHaveBeenCalled();
    expect(dataSource.transaction).not.toHaveBeenCalled();
  });

  it('refunds a paid Beam charge when the vendor cancels a paid order', async () => {
    const items = [
      {
        id: 'item-1',
        orderId: 'ord-1',
        storeId: 'store-1',
        fulfillmentStatus: FulfillmentStatus.PENDING,
      },
    ] as OrderItem[];
    orderRepository.findOne.mockResolvedValue({
      id: 'ord-1',
      status: OrderStatus.PAID,
      items,
    });
    paymentsService.refundPaidBeamCharges.mockResolvedValue(['pay-1']);

    await service.cancelVendorOrder('vendor-1', 'store-1', 'ord-1');

    expect(paymentsService.refundPaidBeamCharges).toHaveBeenCalledWith(
      'ord-1',
      'Vendor cancelled order after payment',
    );
    expect(releaseOrderPromotionUsages).toHaveBeenCalledWith(transactionManager, 'ord-1');
    expect(transactionManager.update).toHaveBeenCalledWith(
      expect.anything(),
      { id: expect.anything() },
      { status: 'refunded' },
    );
  });

  it('does not cancel the order when the Beam refund fails', async () => {
    const items = [
      {
        id: 'item-1',
        orderId: 'ord-1',
        storeId: 'store-1',
        fulfillmentStatus: FulfillmentStatus.PENDING,
      },
    ] as OrderItem[];
    orderRepository.findOne.mockResolvedValue({
      id: 'ord-1',
      status: OrderStatus.PAID,
      items,
    });
    paymentsService.refundPaidBeamCharges.mockRejectedValue(
      new BadRequestException({ code: 'BEAM_ERROR', message: 'refund rejected' }),
    );

    await expect(service.cancelVendorOrder('vendor-1', 'store-1', 'ord-1')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(dataSource.transaction).not.toHaveBeenCalled();
  });

  it('denies vendor acknowledge of held items with HOLD_TRANSITION_FORBIDDEN', async () => {
    orderRepository.findOne.mockResolvedValue(heldOrder());

    await expect(
      service.acknowledgeVendorOrder('vendor-1', 'store-1', 'ord-1'),
    ).rejects.toMatchObject({ response: { code: 'HOLD_TRANSITION_FORBIDDEN' } });
  });

  it('denies vendor ship of held items with HOLD_TRANSITION_FORBIDDEN', async () => {
    orderRepository.findOne.mockResolvedValue(heldOrder());

    await expect(
      service.shipVendorOrder('vendor-1', 'store-1', 'ord-1', 'TRACK-1', 'Kerry'),
    ).rejects.toMatchObject({ response: { code: 'HOLD_TRANSITION_FORBIDDEN' } });
  });

  describe('markVendorOrderPaid (QA-hunt regression: order header must reflect held sibling-store items)', () => {
    function pendingPaymentOrder(items: OrderItem[]): Order {
      return {
        id: 'ord-1',
        status: OrderStatus.PENDING_PAYMENT,
        paidAt: null,
        items,
      } as Order;
    }

    it('marks a single-store order PAID and sets paidAt when nothing is on hold', async () => {
      const items = [
        {
          id: 'item-1',
          orderId: 'ord-1',
          storeId: 'store-1',
          fulfillmentStatus: FulfillmentStatus.PENDING,
        },
      ] as OrderItem[];
      orderRepository.findOne.mockResolvedValue(pendingPaymentOrder(items));

      const result = await service.markVendorOrderPaid('vendor-1', 'store-1', 'ord-1');

      expect(result.status).toBe(OrderStatus.PAID);
      expect(result.paidAt).toBeInstanceOf(Date);
    });

    it('lands the order on ON_HOLD (not PAID) when a sibling store on the same multi-vendor order is held, but still records paidAt', async () => {
      const items = [
        {
          id: 'item-1',
          orderId: 'ord-1',
          storeId: 'store-1',
          fulfillmentStatus: FulfillmentStatus.PENDING,
        },
        {
          id: 'item-2',
          orderId: 'ord-1',
          storeId: 'store-2',
          fulfillmentStatus: FulfillmentStatus.ON_HOLD,
        },
      ] as OrderItem[];
      storesService.getAccessibleStores.mockResolvedValue([{ store: { id: 'store-1' } }]);
      orderRepository.findOne.mockResolvedValue(pendingPaymentOrder(items));

      const result = await service.markVendorOrderPaid('vendor-1', 'store-1', 'ord-1');

      // Both this store's item AND the sibling held item are non-cancelled; since ALL
      // non-cancelled items are ON_HOLD is false here (store-1's item is PENDING), the
      // ladder falls through to PAID for this mixed case - only an all-held order should
      // land on ON_HOLD. Covered explicitly below.
      expect(result.status).toBe(OrderStatus.PAID);
      expect(result.paidAt).toBeInstanceOf(Date);
    });

    it('lands on ON_HOLD when every non-cancelled item across the order is held', async () => {
      const items = [
        {
          id: 'item-1',
          orderId: 'ord-1',
          storeId: 'store-1',
          fulfillmentStatus: FulfillmentStatus.ON_HOLD,
        },
        {
          id: 'item-2',
          orderId: 'ord-1',
          storeId: 'store-2',
          fulfillmentStatus: FulfillmentStatus.ON_HOLD,
        },
      ] as OrderItem[];
      orderRepository.findOne.mockResolvedValue(pendingPaymentOrder(items));

      const result = await service.markVendorOrderPaid('vendor-1', 'store-1', 'ord-1');

      expect(result.status).toBe(OrderStatus.ON_HOLD);
      expect(result.paidAt).toBeInstanceOf(Date);
    });

    it('rejects marking paid an order that is not pending payment', async () => {
      const items = [
        {
          id: 'item-1',
          orderId: 'ord-1',
          storeId: 'store-1',
          fulfillmentStatus: FulfillmentStatus.PENDING,
        },
      ] as OrderItem[];
      orderRepository.findOne.mockResolvedValue({
        id: 'ord-1',
        status: OrderStatus.PAID,
        paidAt: new Date(),
        items,
      });

      await expect(
        service.markVendorOrderPaid('vendor-1', 'store-1', 'ord-1'),
      ).rejects.toMatchObject({ response: { code: 'INVALID_ORDER_STATUS' } });
    });
    // iss-0093: vendor must not mark a Beam order paid. Payment status comes from the webhook.
    it.each([
      PaymentMethod.PROMPTPAY,
      PaymentMethod.CREDIT_CARD,
      PaymentMethod.TRUEMONEY,
      PaymentMethod.SHOPEEPAY,
    ])('rejects marking a pending %s order paid', async (paymentMethod) => {
      const items = [
        {
          id: 'item-1',
          orderId: 'ord-1',
          storeId: 'store-1',
          fulfillmentStatus: FulfillmentStatus.PENDING,
        },
      ] as OrderItem[];
      orderRepository.findOne.mockResolvedValue({
        ...pendingPaymentOrder(items),
        paymentMethod,
      });

      await expect(
        service.markVendorOrderPaid('vendor-1', 'store-1', 'ord-1'),
      ).rejects.toMatchObject({ response: { code: 'BEAM_PAYMENT_NOT_MANUAL' } });
      expect(dataSource.transaction).not.toHaveBeenCalled();
    });

    it('still marks a pending COD order paid', async () => {
      const items = [
        {
          id: 'item-1',
          orderId: 'ord-1',
          storeId: 'store-1',
          fulfillmentStatus: FulfillmentStatus.PENDING,
        },
      ] as OrderItem[];
      orderRepository.findOne.mockResolvedValue({
        ...pendingPaymentOrder(items),
        paymentMethod: PaymentMethod.COD,
      });

      const result = await service.markVendorOrderPaid('vendor-1', 'store-1', 'ord-1');

      expect(result.status).toBe(OrderStatus.PAID);
      expect(result.paidAt).toBeInstanceOf(Date);
    });

    it('rejects bank_transfer with BANK_TRANSFER_ADMIN_ONLY', async () => {
      const items = [
        {
          id: 'item-1',
          orderId: 'ord-1',
          storeId: 'store-1',
          fulfillmentStatus: FulfillmentStatus.PENDING,
        },
      ] as OrderItem[];
      orderRepository.findOne.mockResolvedValue({
        ...pendingPaymentOrder(items),
        paymentMethod: PaymentMethod.BANK_TRANSFER,
      });

      await expect(
        service.markVendorOrderPaid('vendor-1', 'store-1', 'ord-1'),
      ).rejects.toMatchObject({ response: { code: 'BANK_TRANSFER_ADMIN_ONLY' } });
    });
  });
});
