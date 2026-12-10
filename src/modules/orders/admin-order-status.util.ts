import { BadRequestException } from '@nestjs/common';
import { OrderStatus } from '../../database/entities/enums/order.enums';
import { FulfillmentStatus, OrderItem } from '../../database/entities/order-item.entity';
import {
  validateFulfillmentProvider,
  validateOptionalTrackingUrl,
  validateTrackingNumber,
} from './order-fulfillment.util';

export type AdminOrderStatusShipmentInput = {
  trackingNumber: string;
  fulfillmentProvider: string;
  trackingUrl?: string | null;
};

export function parseAdminShipmentInput(
  status: OrderStatus,
  input?: {
    trackingNumber?: string | null;
    fulfillmentProvider?: string | null;
    trackingUrl?: string | null;
  },
): AdminOrderStatusShipmentInput | undefined {
  if (status !== OrderStatus.SHIPPED) {
    return undefined;
  }

  const trackingNumber = input?.trackingNumber ?? '';
  const fulfillmentProvider = input?.fulfillmentProvider ?? '';
  if (!trackingNumber.trim() || !fulfillmentProvider.trim()) {
    if (!trackingNumber.trim()) {
      throw new BadRequestException({
        code: 'TRACKING_NUMBER_REQUIRED',
        message: 'Tracking number is required',
      });
    }
    throw new BadRequestException({
      code: 'FULFILLMENT_PROVIDER_REQUIRED',
      message: 'Fulfillment provider is required',
    });
  }

  return {
    trackingNumber: validateTrackingNumber(trackingNumber),
    fulfillmentProvider: validateFulfillmentProvider(fulfillmentProvider),
    trackingUrl: validateOptionalTrackingUrl(input?.trackingUrl),
  };
}

function clearShipmentFields(item: OrderItem): void {
  item.trackingNumber = null;
  item.fulfillmentProvider = null;
  item.trackingUrl = null;
  item.shippedAt = null;
  item.deliveredAt = null;
}

function clearHoldFields(item: OrderItem): void {
  item.previousFulfillmentStatus = null;
  item.holdStartedAt = null;
}

/**
 * Align every line item with an admin-selected order header status (support override).
 */
export function applyAdminStatusToOrderItems(
  items: OrderItem[],
  status: OrderStatus,
  shipment: AdminOrderStatusShipmentInput | undefined,
  now: Date,
): void {
  for (const item of items) {
    item.updatedAt = now;

    switch (status) {
      case OrderStatus.PENDING_PAYMENT:
      case OrderStatus.PAID:
        item.fulfillmentStatus = FulfillmentStatus.PENDING;
        clearHoldFields(item);
        clearShipmentFields(item);
        break;
      case OrderStatus.PROCESSING:
        item.fulfillmentStatus = FulfillmentStatus.PROCESSING;
        clearHoldFields(item);
        clearShipmentFields(item);
        break;
      case OrderStatus.SHIPPED: {
        item.fulfillmentStatus = FulfillmentStatus.SHIPPED;
        clearHoldFields(item);
        if (!shipment) {
          throw new BadRequestException({
            code: 'TRACKING_NUMBER_REQUIRED',
            message: 'Tracking number is required',
          });
        }
        item.trackingNumber = shipment.trackingNumber;
        item.fulfillmentProvider = shipment.fulfillmentProvider;
        item.trackingUrl = shipment.trackingUrl ?? null;
        item.shippedAt = now;
        item.deliveredAt = null;
        break;
      }
      case OrderStatus.DELIVERED:
        item.fulfillmentStatus = FulfillmentStatus.DELIVERED;
        clearHoldFields(item);
        item.deliveredAt = now;
        if (!item.shippedAt) {
          item.shippedAt = now;
        }
        break;
      case OrderStatus.CANCELLED:
      case OrderStatus.REFUNDED:
        item.fulfillmentStatus = FulfillmentStatus.CANCELLED;
        clearHoldFields(item);
        break;
      default:
        break;
    }
  }
}

export function isTerminalOrderStatus(status: OrderStatus): boolean {
  return status === OrderStatus.CANCELLED || status === OrderStatus.REFUNDED;
}

export function isReopeningFromTerminal(
  previousStatus: OrderStatus,
  nextStatus: OrderStatus,
): boolean {
  return (
    isTerminalOrderStatus(previousStatus) &&
    !isTerminalOrderStatus(nextStatus) &&
    nextStatus !== OrderStatus.ON_HOLD
  );
}

const ALREADY_FULFILLING = new Set<OrderStatus>([
  OrderStatus.PAID,
  OrderStatus.PROCESSING,
  OrderStatus.ON_HOLD,
  OrderStatus.SHIPPED,
  OrderStatus.DELIVERED,
]);

/**
 * Status override must not invent payment success, and must not start fulfillment
 * while the order is still unpaid (that blocks mark-paid / bank confirmation).
 */
export function orderStatusChangeRequiresSuccessfulPayment(
  previousStatus: OrderStatus,
  nextStatus: OrderStatus,
): boolean {
  if (previousStatus === nextStatus) {
    return false;
  }
  if (nextStatus === OrderStatus.PAID) {
    return true;
  }
  if (
    nextStatus === OrderStatus.PROCESSING ||
    nextStatus === OrderStatus.SHIPPED ||
    nextStatus === OrderStatus.DELIVERED
  ) {
    return !ALREADY_FULFILLING.has(previousStatus);
  }
  return false;
}

export function assertPaymentSuccessfulForOrderStatus(
  previousStatus: OrderStatus,
  nextStatus: OrderStatus,
  paymentStatus: string | null,
): void {
  if (!orderStatusChangeRequiresSuccessfulPayment(previousStatus, nextStatus)) {
    return;
  }
  if (paymentStatus === 'paid') {
    return;
  }
  throw new BadRequestException({
    code: 'PAYMENT_NOT_SUCCESSFUL',
    message: 'Order cannot move to this status until the payment is already successful',
  });
}
