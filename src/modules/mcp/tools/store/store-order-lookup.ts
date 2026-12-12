import type { ToolContext } from '../../graphql/client';
import { assertRole, type SopetToolDefinition } from '../types';
import { storeIdField, withStoreId } from '../helpers';
import { z } from 'zod';

const VENDOR_ORDERS_SEARCH_QUERY = `
  query VendorOrdersSearch($storeId: String!, $search: String!, $limit: Int) {
    vendorOrders(storeId: $storeId, page: 1, limit: $limit, search: $search) {
      items {
        id
        orderNumber
        status
        createdAt
        total
        guestName
      }
    }
  }
`;

export const VENDOR_ORDER_DETAIL_QUERY = `
  query VendorOrderDetail($storeId: String!, $id: String!, $orderId: String!) {
    vendorOrder(storeId: $storeId, id: $id) {
      id
      orderNumber
      status
      createdAt
      subtotal
      shippingFee
      discountAmount
      viewerStoreDiscountAmount
      promotionApplications {
        code
        name
        scope
        storeId
        discountAmount
      }
      total
      paymentMethod
      guestPhone
      guestName
      guestEmail
      promotionUsages {
        promotionId
        code
        name
        scope
        storeId
        discountAmount
      }
      items {
        id
        storeId
        productName
        unitPrice
        quantity
        subtotal
        fulfillmentStatus
        trackingNumber
        fulfillmentProvider
        trackingUrl
        variantOptions
      }
      storeShippings {
        storeId
        optionName
        shippingFee
      }
      shippingAddress {
        fullName
        phone
        addressLine1
        addressLine2
        tumbon
        amphoe
        province
        postalCode
      }
    }
    orderAuditLog(orderId: $orderId, storeId: $storeId) {
      orderId
      entries {
        id
        orderId
        eventType
        occurredAt
        actorType
        actorId
        actorLabel
        storeId
        details {
          paymentMethod
          previousPaymentMethod
          newPaymentMethod
          approvalMethod
          note
          storeId
        }
      }
    }
  }
`;

type OrderSearchRow = {
  id: string;
  orderNumber: string;
  status: string;
  createdAt: string;
  total: number;
  guestName?: string | null;
};

export type VendorOrderLookupResult =
  { kind: 'ambiguous'; matches: OrderSearchRow[] } | { kind: 'resolved'; orderId: string };

export function pickOrderIdFromSearch(
  searchTerm: string,
  items: OrderSearchRow[],
): VendorOrderLookupResult {
  const normalized = searchTerm.trim();
  const exact = items.filter((row) => row.orderNumber.toLowerCase() === normalized.toLowerCase());
  if (exact.length === 1) {
    return { kind: 'resolved', orderId: exact[0].id };
  }
  if (exact.length > 1) {
    return { kind: 'ambiguous', matches: exact };
  }
  if (items.length === 1) {
    return { kind: 'resolved', orderId: items[0].id };
  }
  if (items.length === 0) {
    throw new Error(`Order not found for this store (search: ${normalized})`);
  }
  return { kind: 'ambiguous', matches: items };
}

export function shapeVendorOrderDetailPayload(
  vendorOrder: Record<string, unknown>,
  orderAuditLog: Record<string, unknown>,
): Record<string, unknown> {
  const rawItems = (vendorOrder.items as Array<Record<string, unknown>> | undefined) ?? [];
  const redactedOtherStore = rawItems.some(
    (item) => typeof item.productName === 'string' && item.productName.trim() === '',
  );
  const items = rawItems.filter(
    (item) => typeof item.productName === 'string' && item.productName.trim() !== '',
  );

  return {
    ...vendorOrder,
    items,
    includesOtherStores: redactedOtherStore,
    auditLog: orderAuditLog,
  };
}

export async function resolveVendorOrderLookup(
  ctx: ToolContext,
  storeId: string,
  args: { id?: string; orderNumber?: string },
): Promise<VendorOrderLookupResult> {
  if (args.id?.trim()) {
    return { kind: 'resolved', orderId: args.id.trim() };
  }
  const orderNumber = args.orderNumber?.trim();
  if (!orderNumber) {
    throw new Error('Provide orderNumber (e.g. A54 or full order number) or id (UUID).');
  }

  const data = await ctx.gql.request<{
    vendorOrders: { items: OrderSearchRow[] };
  }>('vendor', VENDOR_ORDERS_SEARCH_QUERY, {
    storeId,
    search: orderNumber,
    limit: 50,
  });

  return pickOrderIdFromSearch(orderNumber, data.vendorOrders?.items ?? []);
}

export const storeGetOrderTool: SopetToolDefinition = {
  name: 'store_get_order',
  description:
    'Full vendor order for fulfillment Q&A: customer contact, shipping address, line items for this store, totals, promotions, and audit history. Use when the vendor asks about an order by number (e.g. A54) or id. You may share customer and ship-to data from this tool with the vendor.',
  role: 'store',
  inputSchema: {
    storeId: storeIdField.optional(),
    orderNumber: z
      .string()
      .min(1)
      .optional()
      .describe('Human order number or suffix, e.g. A54 or 121226A54'),
    id: z.string().uuid().optional().describe('Order UUID from list results'),
  },
  async execute(args, ctx) {
    const actor = assertRole(ctx, 'store');
    const withStore = withStoreId(actor, ctx, { ...args });
    const storeId = withStore.storeId as string;

    const id = typeof args.id === 'string' ? args.id.trim() : '';
    const orderNumber = typeof args.orderNumber === 'string' ? args.orderNumber.trim() : '';
    if (!id && !orderNumber) {
      throw new Error('Provide orderNumber (e.g. A54 or full order number) or id (UUID).');
    }

    const lookup = await resolveVendorOrderLookup(ctx, storeId, {
      id: id || undefined,
      orderNumber: orderNumber || undefined,
    });

    if (lookup.kind === 'ambiguous') {
      return {
        ambiguous: true,
        message: 'Multiple orders matched; ask the vendor to pick one or pass id.',
        matches: lookup.matches.map((row) => ({
          id: row.id,
          orderNumber: row.orderNumber,
          status: row.status,
          createdAt: row.createdAt,
          total: row.total,
          guestName: row.guestName ?? null,
        })),
      };
    }

    const orderId = lookup.orderId;
    const data = await ctx.gql.request<{
      vendorOrder: Record<string, unknown>;
      orderAuditLog: Record<string, unknown>;
    }>('vendor', VENDOR_ORDER_DETAIL_QUERY, { storeId, id: orderId, orderId });

    return shapeVendorOrderDetailPayload(data.vendorOrder, data.orderAuditLog);
  },
};
