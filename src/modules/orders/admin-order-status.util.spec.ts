import { BadRequestException } from '@nestjs/common';
import { OrderStatus } from '../../database/entities/enums/order.enums';
import { FulfillmentStatus, OrderItem } from '../../database/entities/order-item.entity';
import {
  applyAdminStatusToOrderItems,
  assertPaymentSuccessfulForOrderStatus,
  isReopeningFromTerminal,
  parseAdminShipmentInput,
} from './admin-order-status.util';

describe('admin-order-status.util', () => {
  const now = new Date('2026-02-01T12:00:00.000Z');

  function item(overrides: Partial<OrderItem> = {}): OrderItem {
    return {
      id: 'item-1',
      orderId: 'ord-1',
      storeId: 'store-1',
      variantId: 'var-1',
      productName: 'Product',
      variantOptions: {},
      unitPrice: 100,
      catalogUnitPrice: 100,
      saleCampaignId: null,
      saleDiscountPercent: null,
      quantity: 1,
      subtotal: 100,
      fulfillmentStatus: FulfillmentStatus.CANCELLED,
      previousFulfillmentStatus: FulfillmentStatus.PENDING,
      holdStartedAt: now,
      trackingNumber: 'OLD',
      fulfillmentProvider: 'OldCarrier',
      trackingUrl: 'https://example.com/old',
      shippedAt: now,
      deliveredAt: now,
      createdAt: now,
      updatedAt: now,
      order: {} as never,
      store: {} as never,
      productVariant: {} as never,
      ...overrides,
    };
  }

  it('parses shipment input when status is shipped', () => {
    expect(
      parseAdminShipmentInput(OrderStatus.SHIPPED, {
        trackingNumber: ' TH123 ',
        fulfillmentProvider: ' Kerry ',
      }),
    ).toEqual({
      trackingNumber: 'TH123',
      fulfillmentProvider: 'Kerry',
      trackingUrl: null,
    });
  });

  it('requires tracking when status is shipped', () => {
    expect(() => parseAdminShipmentInput(OrderStatus.SHIPPED, {})).toThrow(BadRequestException);
  });

  it('resets cancelled items to pending when reopening to paid', () => {
    const line = item();
    applyAdminStatusToOrderItems([line], OrderStatus.PAID, undefined, now);
    expect(line.fulfillmentStatus).toBe(FulfillmentStatus.PENDING);
    expect(line.previousFulfillmentStatus).toBeNull();
    expect(line.holdStartedAt).toBeNull();
    expect(line.trackingNumber).toBeNull();
    expect(line.shippedAt).toBeNull();
  });

  it('writes tracking when marking shipped', () => {
    const line = item({ fulfillmentStatus: FulfillmentStatus.PROCESSING });
    applyAdminStatusToOrderItems(
      [line],
      OrderStatus.SHIPPED,
      {
        trackingNumber: 'TH999',
        fulfillmentProvider: 'Flash',
        trackingUrl: null,
      },
      now,
    );
    expect(line.fulfillmentStatus).toBe(FulfillmentStatus.SHIPPED);
    expect(line.trackingNumber).toBe('TH999');
    expect(line.fulfillmentProvider).toBe('Flash');
    expect(line.shippedAt).toEqual(now);
  });

  it('detects reopening from terminal statuses', () => {
    expect(isReopeningFromTerminal(OrderStatus.CANCELLED, OrderStatus.PAID)).toBe(true);
    expect(isReopeningFromTerminal(OrderStatus.PAID, OrderStatus.PROCESSING)).toBe(false);
    expect(isReopeningFromTerminal(OrderStatus.CANCELLED, OrderStatus.CANCELLED)).toBe(false);
  });

  it('allows paid only when the payment is already successful', () => {
    expect(() =>
      assertPaymentSuccessfulForOrderStatus(OrderStatus.PENDING_PAYMENT, OrderStatus.PAID, 'paid'),
    ).not.toThrow();
    expect(() =>
      assertPaymentSuccessfulForOrderStatus(
        OrderStatus.PENDING_PAYMENT,
        OrderStatus.PAID,
        'pending',
      ),
    ).toThrow(BadRequestException);
    expect(() =>
      assertPaymentSuccessfulForOrderStatus(OrderStatus.CANCELLED, OrderStatus.PAID, 'refunded'),
    ).toThrow(BadRequestException);
  });

  it('blocks fulfillment from an unpaid order and allows it after payment', () => {
    expect(() =>
      assertPaymentSuccessfulForOrderStatus(
        OrderStatus.PENDING_PAYMENT,
        OrderStatus.PROCESSING,
        'pending',
      ),
    ).toThrow(BadRequestException);
    expect(() =>
      assertPaymentSuccessfulForOrderStatus(OrderStatus.PAID, OrderStatus.SHIPPED, null),
    ).not.toThrow();
    expect(() =>
      assertPaymentSuccessfulForOrderStatus(OrderStatus.PAID, OrderStatus.CANCELLED, 'pending'),
    ).not.toThrow();
  });
});
