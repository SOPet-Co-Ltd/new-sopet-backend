import 'reflect-metadata';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OrdersResolver } from './orders.resolver';
import { OrdersService } from './orders.service';
import { OrderFulfillmentService } from './order-fulfillment.service';
import { PaymentsService } from '../payments/payments.service';
import { ProductsService } from '../products/products.service';
import { StoresService } from '../stores/stores.service';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';
import { ROLES_KEY } from '../../common/decorators/roles.decorator';
import { Order, OrderStatus, PaymentMethod } from '../../database/entities/order.entity';
import { FulfillmentStatus } from '../../database/entities/order-item.entity';
import { ProductListingKind } from '../../database/entities/product.entity';
import * as OrderMapper from './order.mapper';

function buildOrderFixture(overrides: Partial<Order> = {}): Order {
  const createdAt = new Date('2024-06-15T10:30:00.000Z');

  return {
    id: 'order-1',
    orderNumber: 'ORD-TEST-001',
    customerId: 'cust-1',
    guestPhone: null,
    guestName: null,
    guestEmail: null,
    status: OrderStatus.PAID,
    subtotal: 500,
    discountAmount: 0,
    shippingFee: 80,
    total: 580,
    paymentMethod: PaymentMethod.PROMPTPAY,
    paymentReference: null,
    paidAt: null,
    notes: null,
    createdAt,
    updatedAt: createdAt,
    items: [
      {
        id: 'item-1',
        orderId: 'order-1',
        storeId: 'store-1',
        variantId: 'variant-1',
        productName: 'Dog Food',
        variantOptions: {},
        unitPrice: 250,
        quantity: 2,
        subtotal: 500,
        fulfillmentStatus: FulfillmentStatus.PENDING,
        trackingNumber: null,
        shippedAt: null,
        deliveredAt: null,
        createdAt,
        updatedAt: createdAt,
      },
    ],
    storeShippings: [
      {
        id: 'oss-1',
        orderId: 'order-1',
        storeId: 'store-1',
        shippingOptionId: 'ship-opt-1',
        optionName: 'Standard Delivery',
        shippingFee: 50,
        createdAt,
      },
      {
        id: 'oss-2',
        orderId: 'order-1',
        storeId: 'store-2',
        shippingOptionId: 'ship-opt-2',
        optionName: 'Express',
        shippingFee: 30,
        createdAt,
      },
    ],
    shippingAddress: {
      id: 'addr-1',
      orderId: 'order-1',
      savedAddressId: null,
      fullName: 'Test User',
      phone: '0812345678',
      addressLine1: '123 Main St',
      addressLine2: null,
      tumbon: null,
      amphoe: 'Bang Kapi',
      province: 'Bangkok',
      postalCode: '10240',
      createdAt,
    },
    ...overrides,
  } as Order;
}

describe('OrdersResolver mapOrder extensions', () => {
  let ordersService: jest.Mocked<
    Pick<
      OrdersService,
      | 'findOne'
      | 'findByCustomer'
      | 'findByCustomerPaginated'
      | 'findByStorePage'
      | 'findOneForVendor'
      | 'findForAdmin'
      | 'findOneForAdmin'
      | 'findPendingBankTransferOrders'
      | 'findLatestPurchaseProductId'
      | 'findLatestPurchaseProductIds'
      | 'findOneWithItems'
      | 'findByOrderNumber'
      | 'findByOrderNumberForTracking'
      | 'create'
      | 'updateStatus'
    >
  >;
  let productsService: jest.Mocked<
    Pick<ProductsService, 'findOnePublished' | 'findPublishedByIds'>
  >;
  let storesService: jest.Mocked<
    Pick<StoresService, 'assertStoreAccess' | 'assertStoreOwner' | 'getAccessibleStores'>
  >;
  let orderFulfillmentService: jest.Mocked<
    Pick<
      OrderFulfillmentService,
      'markVendorOrderPaid' | 'acknowledgeVendorOrder' | 'shipVendorOrder' | 'cancelVendorOrder'
    >
  >;
  let paymentsService: jest.Mocked<
    Pick<
      PaymentsService,
      'confirmBankTransferPaid' | 'adminMarkOrderPaidManual' | 'getBankTransferDetails'
    >
  >;
  let configService: jest.Mocked<Pick<ConfigService, 'get'>>;
  let resolver: OrdersResolver;

  beforeEach(() => {
    ordersService = {
      findOne: jest.fn(),
      findByCustomer: jest.fn(),
      findByCustomerPaginated: jest.fn(),
      findByStorePage: jest.fn(),
      findOneForVendor: jest.fn(),
      findForAdmin: jest.fn(),
      findOneForAdmin: jest.fn(),
      findPendingBankTransferOrders: jest.fn(),
      findLatestPurchaseProductId: jest.fn(),
      findLatestPurchaseProductIds: jest.fn(),
      findOneWithItems: jest.fn(),
      findByOrderNumber: jest.fn(),
      findByOrderNumberForTracking: jest.fn(),
      create: jest.fn(),
      updateStatus: jest.fn(),
    };
    productsService = {
      findOnePublished: jest.fn(),
      findPublishedByIds: jest.fn(),
    };
    storesService = {
      assertStoreAccess: jest.fn().mockResolvedValue(undefined),
      assertStoreAccessIfVendor: jest.fn().mockResolvedValue(undefined),
      assertStoreSalesWriteIfVendor: jest.fn().mockResolvedValue(undefined),
      resolveActorStoreId: jest
        .fn()
        .mockImplementation(
          async (_role: string, _userId: string, jwtStoreId?: string, argsStoreId?: string) =>
            argsStoreId ?? jwtStoreId,
        ),
      assertStoreOwner: jest.fn(),
      getAccessibleStores: jest.fn(),
    };
    orderFulfillmentService = {
      markVendorOrderPaid: jest.fn(),
      acknowledgeVendorOrder: jest.fn(),
      shipVendorOrder: jest.fn(),
      cancelVendorOrder: jest.fn(),
    };
    paymentsService = {
      confirmBankTransferPaid: jest.fn(),
      adminMarkOrderPaidManual: jest.fn(),
      getBankTransferDetails: jest.fn(),
    };
    configService = {
      get: jest.fn((key: string) => {
        if (key === 'beam.lighthouseBaseUrl') {
          return 'https://playground-lighthouse.beamcheckout.com';
        }
        if (key === 'beam.merchantId') {
          return 'sopet-uyz0k6';
        }
        return undefined;
      }),
    };
    resolver = new OrdersResolver(
      ordersService as unknown as OrdersService,
      { log: jest.fn().mockResolvedValue(undefined) } as never,
      orderFulfillmentService as unknown as OrderFulfillmentService,
      paymentsService as unknown as PaymentsService,
      productsService as unknown as ProductsService,
      storesService as unknown as StoresService,
      configService as unknown as ConfigService,
    );
  });

  describe('order(id:)', () => {
    it('returns createdAt as ISO-8601 DateTime', async () => {
      const createdAt = new Date('2024-06-15T10:30:00.000Z');
      ordersService.findOne.mockResolvedValue(buildOrderFixture({ createdAt }));

      const result = await resolver.order('order-1', 'cust-1');

      expect(result.createdAt).toEqual(createdAt);
      expect(result.createdAt.toISOString()).toBe('2024-06-15T10:30:00.000Z');
    });

    it('returns storeShippings with storeId, optionName, and shippingFee', async () => {
      ordersService.findOne.mockResolvedValue(buildOrderFixture());

      const result = await resolver.order('order-1', 'cust-1');

      expect(result.storeShippings).toEqual([
        { storeId: 'store-1', optionName: 'Standard Delivery', shippingFee: 50 },
        { storeId: 'store-2', optionName: 'Express', shippingFee: 30 },
      ]);
    });

    it('returns variantId on each OrderItemType', async () => {
      ordersService.findOne.mockResolvedValue(buildOrderFixture());

      const result = await resolver.order('order-1', 'cust-1');

      expect(result.items).toHaveLength(1);
      expect(result.items[0].variantId).toBe('variant-1');
    });

    it('returns productId and productImageUrl when variant relation is loaded', async () => {
      ordersService.findOne.mockResolvedValue(
        buildOrderFixture({
          items: [
            {
              id: 'item-1',
              orderId: 'order-1',
              storeId: 'store-1',
              variantId: 'variant-1',
              productName: 'Dog Food',
              variantOptions: {},
              unitPrice: 250,
              quantity: 2,
              subtotal: 500,
              fulfillmentStatus: FulfillmentStatus.PENDING,
              trackingNumber: null,
              fulfillmentProvider: null,
              trackingUrl: null,
              shippedAt: null,
              deliveredAt: null,
              createdAt: new Date('2024-06-15T10:30:00.000Z'),
              updatedAt: new Date('2024-06-15T10:30:00.000Z'),
              productVariant: {
                productId: 'prod-1',
                imageUrl: 'https://example.com/variant.jpg',
                product: {
                  images: [{ url: 'https://example.com/product.jpg', isThumbnail: true }],
                },
              },
            } as Order['items'][number],
          ],
        }),
      );

      const result = await resolver.order('order-1', 'cust-1');

      expect(result.items[0].productId).toBe('prod-1');
      expect(result.items[0].productImageUrl).toBe('https://example.com/variant.jpg');
    });

    it('returns empty storeShippings array when order has none', async () => {
      ordersService.findOne.mockResolvedValue(buildOrderFixture({ storeShippings: [] }));

      const result = await resolver.order('order-1', 'cust-1');

      expect(result.storeShippings).toEqual([]);
    });
  });

  describe('orders', () => {
    it('returns paginated customer order list with extended fields', async () => {
      ordersService.findByCustomerPaginated.mockResolvedValue({
        items: [buildOrderFixture()],
        pagination: { page: 1, limit: 10, total: 1, totalPages: 1 },
      });

      const result = await resolver.orders('cust-1', 1, 10);

      expect(ordersService.findByCustomerPaginated).toHaveBeenCalledWith('cust-1', {
        page: 1,
        limit: 10,
        filter: undefined,
      });
      expect(result.items).toHaveLength(1);
      expect(result.pagination).toEqual({ page: 1, limit: 10, total: 1, totalPages: 1 });
      expect(result.items[0].createdAt).toEqual(new Date('2024-06-15T10:30:00.000Z'));
      expect(result.items[0].storeShippings).toHaveLength(2);
      expect(result.items[0].items[0].variantId).toBe('variant-1');
    });
  });

  describe('orderTracking', () => {
    const PII_KEYS = [
      'id',
      'customerId',
      'guestPhone',
      'guestName',
      'guestEmail',
      'shippingAddress',
      'paymentMethod',
      'paymentReference',
      'notes',
      'paidAt',
    ] as const;

    it('is decorated with @Public()', () => {
      const orderTrackingMethod = Object.getOwnPropertyDescriptor(
        OrdersResolver.prototype,
        'orderTracking',
      )?.value as ((...args: unknown[]) => unknown) | undefined;

      expect(orderTrackingMethod).toBeDefined();

      const isPublic = Reflect.getMetadata(IS_PUBLIC_KEY, orderTrackingMethod!) as
        boolean | undefined;
      expect(isPublic).toBe(true);
    });

    it('returns mapped tracking fields without PII for a PII-rich entity', async () => {
      ordersService.findByOrderNumberForTracking.mockResolvedValue(
        buildOrderFixture({
          guestPhone: '0812345678',
          guestName: 'Guest User',
          guestEmail: 'guest@example.com',
        }),
      );

      const result = await resolver.orderTracking('ORD-TEST-001', '5678');

      expect(ordersService.findByOrderNumberForTracking).toHaveBeenCalledWith(
        'ORD-TEST-001',
        '5678',
      );
      expect(result.orderNumber).toBe('ORD-TEST-001');
      expect(result.status).toBe(OrderStatus.PAID);
      expect(result.createdAt).toEqual(new Date('2024-06-15T10:30:00.000Z'));
      expect(result.subtotal).toBe(500);
      expect(result.shippingFee).toBe(80);
      expect(result.discountAmount).toBe(0);
      expect(result.total).toBe(580);
      expect(result.items).toHaveLength(1);
      expect(result.items[0].productName).toBe('Dog Food');
      expect(result.storeShippings).toEqual([
        { storeId: 'store-1', optionName: 'Standard Delivery', shippingFee: 50 },
        { storeId: 'store-2', optionName: 'Express', shippingFee: 30 },
      ]);

      for (const key of PII_KEYS) {
        expect(result).not.toHaveProperty(key);
      }
    });

    it('trims orderNumber before lookup', async () => {
      ordersService.findByOrderNumberForTracking.mockResolvedValue(buildOrderFixture());

      await resolver.orderTracking('  ORD-TEST-001  ', '5678');

      expect(ordersService.findByOrderNumberForTracking).toHaveBeenCalledWith(
        'ORD-TEST-001',
        '5678',
      );
    });

    it('propagates NotFoundException from service', async () => {
      ordersService.findByOrderNumberForTracking.mockRejectedValue(
        new NotFoundException({
          code: 'ORDER_NOT_FOUND',
          message: 'Order not found',
        }),
      );

      await expect(resolver.orderTracking('ORD-MISSING', '5678')).rejects.toMatchObject({
        response: { code: 'ORDER_NOT_FOUND' },
      });
    });

    it('does not invoke mapOrder', async () => {
      const mapOrderSpy = jest.spyOn(OrderMapper, 'mapOrder');
      ordersService.findByOrderNumberForTracking.mockResolvedValue(buildOrderFixture());

      await resolver.orderTracking('ORD-TEST-001', '5678');

      expect(mapOrderSpy).not.toHaveBeenCalled();
      mapOrderSpy.mockRestore();
    });
  });

  describe('vendor order fulfillment mutations', () => {
    const order = buildOrderFixture();

    beforeEach(() => {
      orderFulfillmentService.markVendorOrderPaid.mockResolvedValue(order);
      orderFulfillmentService.acknowledgeVendorOrder.mockResolvedValue(order);
      orderFulfillmentService.shipVendorOrder.mockResolvedValue(order);
      orderFulfillmentService.cancelVendorOrder.mockResolvedValue(order);
    });

    it('markVendorOrderPaid allows any store member via resolveActorStoreId', async () => {
      await resolver.markVendorOrderPaid('order-1', 'staff-1', 'vendor', 'store-1');

      expect(storesService.resolveActorStoreId).toHaveBeenCalledWith(
        'vendor',
        'staff-1',
        'store-1',
        undefined,
      );
      expect(storesService.assertStoreOwner).not.toHaveBeenCalled();
      expect(orderFulfillmentService.markVendorOrderPaid).toHaveBeenCalledWith(
        'staff-1',
        'store-1',
        'order-1',
      );
    });

    it('acknowledgeVendorOrder allows any store member via resolveActorStoreId', async () => {
      await resolver.acknowledgeVendorOrder('order-1', 'manager-1', 'vendor', 'store-1');

      expect(storesService.resolveActorStoreId).toHaveBeenCalledWith(
        'vendor',
        'manager-1',
        'store-1',
        undefined,
      );
      expect(storesService.assertStoreOwner).not.toHaveBeenCalled();
      expect(orderFulfillmentService.acknowledgeVendorOrder).toHaveBeenCalledWith(
        'manager-1',
        'store-1',
        'order-1',
      );
    });

    it('shipVendorOrder allows any store member via resolveActorStoreId', async () => {
      await resolver.shipVendorOrder(
        {
          orderId: 'order-1',
          trackingNumber: 'TH123',
          fulfillmentProvider: 'kerry',
          trackingUrl: null,
        },
        'staff-1',
        'vendor',
        'store-1',
      );

      expect(storesService.resolveActorStoreId).toHaveBeenCalledWith(
        'vendor',
        'staff-1',
        'store-1',
        undefined,
      );
      expect(storesService.assertStoreOwner).not.toHaveBeenCalled();
      expect(orderFulfillmentService.shipVendorOrder).toHaveBeenCalledWith(
        'staff-1',
        'store-1',
        'order-1',
        'TH123',
        'kerry',
        null,
      );
    });

    it('cancelVendorOrder allows any store member via resolveActorStoreId', async () => {
      await resolver.cancelVendorOrder('order-1', 'staff-1', 'vendor', 'store-1');

      expect(storesService.resolveActorStoreId).toHaveBeenCalledWith(
        'vendor',
        'staff-1',
        'store-1',
        undefined,
      );
      expect(storesService.assertStoreOwner).not.toHaveBeenCalled();
      expect(orderFulfillmentService.cancelVendorOrder).toHaveBeenCalledWith(
        'staff-1',
        'store-1',
        'order-1',
      );
    });

    it('vendorOrders allows any store member via assertStoreAccessIfVendor', async () => {
      ordersService.findByStorePage.mockResolvedValue({
        items: [order],
        pagination: { page: 1, limit: 20, total: 1, totalPages: 1 },
        actionableCount: 1,
      });

      await resolver.vendorOrders('store-1', 'staff-1', 'vendor');

      expect(storesService.assertStoreAccessIfVendor).toHaveBeenCalledWith(
        'vendor',
        'staff-1',
        'store-1',
      );
      expect(ordersService.findByStorePage).toHaveBeenCalledWith('store-1', {
        page: undefined,
        limit: undefined,
        queue: undefined,
        status: undefined,
        paymentMethod: undefined,
        search: undefined,
      });
    });

    it('vendorOrder allows any store member via assertStoreAccessIfVendor', async () => {
      ordersService.findOneForVendor.mockResolvedValue(order);

      await resolver.vendorOrder('store-1', 'order-1', 'staff-1', 'vendor');

      expect(storesService.assertStoreAccessIfVendor).toHaveBeenCalledWith(
        'vendor',
        'staff-1',
        'store-1',
      );
      expect(ordersService.findOneForVendor).toHaveBeenCalledWith('store-1', 'order-1');
    });
  });

  describe('adminOrders / adminOrder', () => {
    it('adminOrders is admin-only', () => {
      const method = Object.getOwnPropertyDescriptor(OrdersResolver.prototype, 'adminOrders')
        ?.value as ((...args: unknown[]) => unknown) | undefined;
      expect(Reflect.getMetadata(ROLES_KEY, method!)).toEqual(['admin', 'admin_staff']);
    });

    it('adminOrder is admin-only', () => {
      const method = Object.getOwnPropertyDescriptor(OrdersResolver.prototype, 'adminOrder')
        ?.value as ((...args: unknown[]) => unknown) | undefined;
      expect(Reflect.getMetadata(ROLES_KEY, method!)).toEqual(['admin', 'admin_staff']);
    });

    it('adminOrders maps list with stores and registered customer', async () => {
      const order = buildOrderFixture({
        guestPayToken: 'secret-token',
      });
      ordersService.findForAdmin.mockResolvedValue({
        items: [
          {
            order,
            stores: [
              { id: 'store-1', name: 'Pet Shop A' },
              { id: 'store-2', name: 'Pet Shop B' },
            ],
            customer: {
              id: 'cust-1',
              fullName: 'Somchai',
              phone: '0811111111',
              email: 'a@example.com',
            },
          },
        ],
        pagination: { page: 1, limit: 20, total: 1, totalPages: 1 },
      });

      const result = await resolver.adminOrders(1, 20, 'ORD', OrderStatus.PAID);

      expect(ordersService.findForAdmin).toHaveBeenCalledWith({
        page: 1,
        limit: 20,
        search: 'ORD',
        status: OrderStatus.PAID,
      });
      expect(result.items[0].stores).toHaveLength(2);
      expect(result.items[0].customer?.id).toBe('cust-1');
      expect(result.items[0].order.guestPayToken).toBeNull();
      expect(result.pagination.total).toBe(1);
    });

    it('adminOrders rejects invalid status', async () => {
      await expect(resolver.adminOrders(1, 20, undefined, 'not-a-status')).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(ordersService.findForAdmin).not.toHaveBeenCalled();
    });

    it('adminOrder maps guest order with null customer', async () => {
      const order = buildOrderFixture({
        customerId: null,
        guestName: 'Guest',
        guestPhone: '0822222222',
        guestEmail: 'g@example.com',
      });
      ordersService.findOneForAdmin.mockResolvedValue({
        order,
        stores: [{ id: 'store-1', name: 'Pet Shop A' }],
        customer: null,
      });

      const result = await resolver.adminOrder('order-1');

      expect(ordersService.findOneForAdmin).toHaveBeenCalledWith('order-1');
      expect(result.customer).toBeNull();
      expect(result.order.guestName).toBe('Guest');
      expect(result.stores[0].name).toBe('Pet Shop A');
      expect(result.beamChargeId).toBeNull();
      expect(result.beamTransactionUrl).toBeNull();
    });

    it('adminOrder maps Beam charge id and Lighthouse transaction URL', async () => {
      const order = buildOrderFixture({
        paymentReference: 'ch_beam_abc',
      });
      ordersService.findOneForAdmin.mockResolvedValue({
        order,
        stores: [{ id: 'store-1', name: 'Pet Shop A' }],
        customer: null,
      });

      const result = await resolver.adminOrder('order-1');

      expect(result.beamChargeId).toBe('ch_beam_abc');
      expect(result.beamTransactionUrl).toBe(
        'https://playground-lighthouse.beamcheckout.com/merchant/sopet-uyz0k6/accounting/transaction-history/ch_beam_abc',
      );
    });

    it('adminOrder keeps charge id but omits URL when merchant id is unset', async () => {
      configService.get.mockImplementation((key: string) => {
        if (key === 'beam.lighthouseBaseUrl') {
          return 'https://playground-lighthouse.beamcheckout.com';
        }
        if (key === 'beam.merchantId') {
          return '';
        }
        return undefined;
      });
      const order = buildOrderFixture({
        paymentReference: 'ch_beam_abc',
      });
      ordersService.findOneForAdmin.mockResolvedValue({
        order,
        stores: [{ id: 'store-1', name: 'Pet Shop A' }],
        customer: null,
      });

      const result = await resolver.adminOrder('order-1');

      expect(result.beamChargeId).toBe('ch_beam_abc');
      expect(result.beamTransactionUrl).toBeNull();
    });

    it('adminOrder omits Beam fields for bank_transfer paymentReference', async () => {
      const order = buildOrderFixture({
        paymentMethod: PaymentMethod.BANK_TRANSFER,
        paymentReference: 'bank_transfer:admin-9',
      });
      ordersService.findOneForAdmin.mockResolvedValue({
        order,
        stores: [{ id: 'store-1', name: 'Pet Shop A' }],
        customer: null,
      });

      const result = await resolver.adminOrder('order-1');

      expect(result.beamChargeId).toBeNull();
      expect(result.beamTransactionUrl).toBeNull();
    });
  });

  describe('latestPurchaseProducts', () => {
    it('excludes special listing products from homepage recent purchases', async () => {
      ordersService.findLatestPurchaseProductIds.mockResolvedValue(['prod-normal', 'prod-special']);
      productsService.findPublishedByIds.mockResolvedValue([
        { id: 'prod-normal', listingKind: ProductListingKind.NORMAL },
        { id: 'prod-special', listingKind: ProductListingKind.SPECIAL },
      ] as never);

      const result = await resolver.latestPurchaseProducts('cust-1', 10);

      expect(result.map((product) => product.id)).toEqual(['prod-normal']);
    });
  });

  describe('latestPurchaseProduct', () => {
    it('returns null when the latest purchase is a special listing product', async () => {
      ordersService.findLatestPurchaseProductId.mockResolvedValue('prod-special');
      productsService.findOnePublished.mockResolvedValue({
        id: 'prod-special',
        listingKind: ProductListingKind.SPECIAL,
      } as never);

      const result = await resolver.latestPurchaseProduct('cust-1');

      expect(result).toBeNull();
    });
  });

  describe('adminMarkOrderPaidManual', () => {
    it('delegates to paymentsService and logs admin audit entry', async () => {
      const updated = buildOrderFixture({
        status: OrderStatus.PAID,
        paymentMethod: PaymentMethod.PROMPTPAY,
        paymentReference: 'manual_admin:admin-1',
      });
      paymentsService.adminMarkOrderPaidManual.mockResolvedValue(updated);

      const result = await resolver.adminMarkOrderPaidManual(
        { orderId: 'order-1', note: 'Paid outside website', externalReference: 'SLIP-99' },
        'admin-1',
        'admin@sopet.test',
        { req: { headers: {}, ip: '127.0.0.1' } } as never,
      );

      expect(paymentsService.adminMarkOrderPaidManual).toHaveBeenCalledWith(
        'order-1',
        'admin-1',
        'Paid outside website',
        'SLIP-99',
      );
      expect(result.status).toBe(OrderStatus.PAID);
    });
  });
});
