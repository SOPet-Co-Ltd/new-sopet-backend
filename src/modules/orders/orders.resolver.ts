import { Args, Context, Int, Mutation, Query, Resolver } from '@nestjs/graphql';
import { Throttle } from '@nestjs/throttler';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OrdersService } from './orders.service';
import { OrderFulfillmentService } from './order-fulfillment.service';
import { PaymentsService } from '../payments/payments.service';
import { ProductsService } from '../products/products.service';
import { StoresService } from '../stores/stores.service';
import {
  AdminOrder,
  AdminOrderConnection,
  OrderTrackingType,
  OrderType,
  ProductType,
  OrderConnection,
  VendorOrderConnection,
} from '../../graphql/models/types';
import { mapProduct } from '../../graphql/models/mappers';
import { isPublicRecommendationListingProduct } from '../products/product-listing-kind.util';
import { mapOrder, mapOrderTracking } from './order.mapper';
import { CurrentUser, Public, RequireAdminPermission, Roles } from '../../common/decorators';
import { OrderTrackingThrottlerGuard } from '../../common/guards/order-tracking-throttler.guard';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import {
  AdminMarkOrderPaidManualInput,
  ConfirmOrderDeliveredInput,
  CreateOrderInput,
  ShipVendorOrderInput,
  UpdateOrderShippingAddressAsAdminInput,
  UpdateOrderStatusInput,
} from './orders.inputs';
import { OrderStatus, PaymentMethod } from '../../database/entities/order.entity';
import { normalizeCheckoutPaymentMethod } from '../../common/utils/checkout-payment.util';
import { CustomerOrderListFilter } from './order-list-filter.util';
import { VendorOrderQueueFilter } from './vendor-order-action-queue.util';
import type { AdminOrderRecord } from './orders.service';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { AuditAction, AuditResourceType } from '../audit-logs/audit-log.constants';
import { getAuditRequestContext } from '../audit-logs/audit-request-context';
import { AuditActorType } from '../../database/entities/audit-log.entity';
import type { GraphqlContext } from '../../graphql/loaders/graphql-context.types';
import { resolveAdminBeamChargeFields } from '../beam/beam-lighthouse.util';

function mapAdminOrder(
  record: AdminOrderRecord,
  lighthouseBaseUrl: string,
  merchantId: string,
): AdminOrder {
  const order = mapOrder(record.order);
  order.guestPayToken = null;
  const beam = resolveAdminBeamChargeFields(
    record.order.paymentReference,
    lighthouseBaseUrl,
    merchantId,
  );
  return {
    order,
    stores: record.stores,
    customer: record.customer,
    beamChargeId: beam.beamChargeId,
    beamTransactionUrl: beam.beamTransactionUrl,
  };
}

@Resolver()
export class OrdersResolver {
  constructor(
    private readonly ordersService: OrdersService,
    private readonly auditLogsService: AuditLogsService,
    private readonly orderFulfillmentService: OrderFulfillmentService,
    private readonly paymentsService: PaymentsService,
    private readonly productsService: ProductsService,
    private readonly storesService: StoresService,
    private readonly configService: ConfigService,
  ) {}

  private getBeamLighthouseBaseUrl(): string {
    return (
      this.configService.get<string>('beam.lighthouseBaseUrl') ||
      'https://lighthouse.beamcheckout.com'
    );
  }

  private getBeamMerchantId(): string {
    return this.configService.get<string>('beam.merchantId') || '';
  }

  @Query(() => ProductType, { nullable: true })
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('customer')
  async latestPurchaseProduct(@CurrentUser('id') customerId: string): Promise<ProductType | null> {
    const productId = await this.ordersService.findLatestPurchaseProductId(customerId);
    if (!productId) {
      return null;
    }

    try {
      const product = await this.productsService.findOnePublished(productId);
      if (!isPublicRecommendationListingProduct(product)) {
        return null;
      }
      return mapProduct(product);
    } catch (error) {
      if (error instanceof NotFoundException) {
        return null;
      }
      throw error;
    }
  }

  @Query(() => [ProductType])
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('customer')
  async latestPurchaseProducts(
    @CurrentUser('id') customerId: string,
    @Args('limit', { type: () => Int, nullable: true, defaultValue: 10 }) limit?: number,
  ): Promise<ProductType[]> {
    const cappedLimit = Math.min(Math.max(limit ?? 10, 1), 20);
    const productIds = await this.ordersService.findLatestPurchaseProductIds(
      customerId,
      cappedLimit,
    );
    const products = await this.productsService.findPublishedByIds(productIds);
    return products.filter(isPublicRecommendationListingProduct).map(mapProduct);
  }

  @Query(() => OrderConnection)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('customer')
  async orders(
    @CurrentUser('id') customerId: string,
    @Args('page', { type: () => Int, nullable: true, defaultValue: 1 }) page?: number,
    @Args('limit', { type: () => Int, nullable: true, defaultValue: 10 }) limit?: number,
    @Args('filter', {
      type: () => CustomerOrderListFilter,
      nullable: true,
      defaultValue: CustomerOrderListFilter.ALL,
    })
    filter?: CustomerOrderListFilter,
  ): Promise<OrderConnection> {
    const result = await this.ordersService.findByCustomerPaginated(customerId, {
      page,
      limit,
      filter,
    });
    return {
      items: result.items.map((order) => mapOrder(order)),
      pagination: result.pagination,
    };
  }

  @Query(() => OrderType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('customer')
  async order(@Args('id') id: string, @CurrentUser('id') customerId: string): Promise<OrderType> {
    const order = await this.ordersService.findOne(id);
    if (order.customerId !== customerId) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'You do not have access to this order',
      });
    }
    return mapOrder(order);
  }

  @Query(() => OrderTrackingType)
  @Public()
  @UseGuards(OrderTrackingThrottlerGuard)
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  async orderTracking(
    @Args('orderNumber') orderNumber: string,
    @Args('phoneLast4') phoneLast4: string,
  ): Promise<OrderTrackingType> {
    const order = await this.ordersService.findByOrderNumberForTracking(
      orderNumber.trim(),
      phoneLast4,
    );
    return mapOrderTracking(order);
  }

  @Query(() => VendorOrderConnection)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'vendor')
  async vendorOrders(
    @Args('storeId') storeId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Args('page', { type: () => Int, nullable: true, defaultValue: 1 }) page?: number,
    @Args('limit', { type: () => Int, nullable: true, defaultValue: 20 }) limit?: number,
    @Args('queue', {
      type: () => VendorOrderQueueFilter,
      nullable: true,
      defaultValue: VendorOrderQueueFilter.ALL,
    })
    queue?: VendorOrderQueueFilter,
    @Args('status', { type: () => String, nullable: true }) status?: string,
    @Args('paymentMethod', { type: () => String, nullable: true }) paymentMethod?: string,
    @Args('search', { type: () => String, nullable: true }) search?: string,
  ): Promise<VendorOrderConnection> {
    await this.storesService.assertStoreAccessIfVendor(role, userId, storeId);

    let parsedStatus: OrderStatus | undefined;
    if (status) {
      const allowed = Object.values(OrderStatus) as string[];
      if (!allowed.includes(status)) {
        throw new BadRequestException({
          code: 'INVALID_ORDER_STATUS',
          message: 'Invalid order status filter',
        });
      }
      parsedStatus = status as OrderStatus;
    }

    let parsedPayment: PaymentMethod | undefined;
    if (paymentMethod) {
      const allowed = Object.values(PaymentMethod) as string[];
      if (!allowed.includes(paymentMethod)) {
        throw new BadRequestException({
          code: 'INVALID_PAYMENT_METHOD',
          message: 'Invalid payment method filter',
        });
      }
      parsedPayment = paymentMethod as PaymentMethod;
    }

    const result = await this.ordersService.findByStorePage(storeId, {
      page,
      limit,
      queue,
      status: parsedStatus,
      paymentMethod: parsedPayment,
      search,
    });

    return {
      items: result.items.map((order) => mapOrder(order, storeId)),
      pagination: result.pagination,
      actionableCount: result.actionableCount,
    };
  }

  @Query(() => OrderType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'vendor')
  async vendorOrder(
    @Args('storeId') storeId: string,
    @Args('id') id: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
  ): Promise<OrderType> {
    await this.storesService.assertStoreAccessIfVendor(role, userId, storeId);
    const order = await this.ordersService.findOneForVendor(storeId, id);
    return mapOrder(order, storeId);
  }

  @Query(() => AdminOrderConnection)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.orders.read')
  async adminOrders(
    @Args('page', { type: () => Int, nullable: true, defaultValue: 1 }) page?: number,
    @Args('limit', { type: () => Int, nullable: true, defaultValue: 20 }) limit?: number,
    @Args('search', { type: () => String, nullable: true }) search?: string,
    @Args('status', { type: () => String, nullable: true }) status?: string,
  ): Promise<AdminOrderConnection> {
    let parsedStatus: OrderStatus | undefined;
    if (status) {
      const allowed = Object.values(OrderStatus) as string[];
      if (!allowed.includes(status)) {
        throw new BadRequestException({
          code: 'INVALID_ORDER_STATUS',
          message: 'Invalid order status filter',
        });
      }
      parsedStatus = status as OrderStatus;
    }

    const result = await this.ordersService.findForAdmin({
      page,
      limit,
      search,
      status: parsedStatus,
    });
    const lighthouseBaseUrl = this.getBeamLighthouseBaseUrl();
    const merchantId = this.getBeamMerchantId();
    return {
      items: result.items.map((item) => mapAdminOrder(item, lighthouseBaseUrl, merchantId)),
      pagination: result.pagination,
    };
  }

  @Query(() => AdminOrder)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.orders.read')
  async adminOrder(@Args('id') id: string): Promise<AdminOrder> {
    const record = await this.ordersService.findOneForAdmin(id);
    return mapAdminOrder(record, this.getBeamLighthouseBaseUrl(), this.getBeamMerchantId());
  }

  @Query(() => OrderConnection)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.bank_transfers.read')
  async pendingBankTransferOrders(
    @Args('page', { type: () => Int, nullable: true, defaultValue: 1 }) page?: number,
    @Args('limit', { type: () => Int, nullable: true, defaultValue: 20 }) limit?: number,
  ): Promise<OrderConnection> {
    const result = await this.ordersService.findPendingBankTransferOrders({ page, limit });
    return {
      items: result.items.map((order) => mapOrder(order)),
      pagination: result.pagination,
    };
  }

  @Mutation(() => OrderType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.bank_transfers.confirm')
  async confirmBankTransferPaid(
    @Args('orderId') orderId: string,
    @CurrentUser('id') userId: string,
    @Args('note', { type: () => String, nullable: true }) note?: string,
  ): Promise<OrderType> {
    const updated = await this.paymentsService.confirmBankTransferPaid(orderId, userId, note);
    return mapOrder(updated);
  }

  @Mutation(() => OrderType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  async adminMarkOrderPaidManual(
    @Args('input') input: AdminMarkOrderPaidManualInput,
    @CurrentUser('id') userId: string,
    @CurrentUser('email') adminEmail?: string,
    @Context() context?: GraphqlContext,
  ): Promise<OrderType> {
    const updated = await this.paymentsService.adminMarkOrderPaidManual(
      input.orderId,
      userId,
      input.note,
      input.externalReference,
    );

    await this.auditLogsService.log({
      actorType: AuditActorType.ADMIN,
      actorId: userId,
      actorLabel: adminEmail ?? null,
      action: AuditAction.ORDER_PAYMENT_MARKED_PAID_MANUAL,
      resourceType: AuditResourceType.ORDER,
      resourceId: updated.id,
      metadata: {
        paymentMethod: updated.paymentMethod,
        note: input.note.trim(),
        externalReference: input.externalReference?.trim() || null,
      },
      ...getAuditRequestContext(context?.req),
    });

    return mapOrder(updated);
  }

  @Mutation(() => OrderType)
  @Public()
  async createOrder(
    @Args('input') input: CreateOrderInput,
    @CurrentUser('id') customerId?: string,
    @CurrentUser('role') role?: string,
  ): Promise<OrderType> {
    const effectiveCustomerId = role === 'customer' ? customerId : undefined;

    const order = await this.ordersService.create(
      {
        items: input.items,
        savedAddressId: input.savedAddressId,
        shippingAddress: input.shippingAddress
          ? {
              recipientName: input.shippingAddress.recipientName,
              recipientPhone: input.shippingAddress.recipientPhone,
              addressLine1: input.shippingAddress.addressLine1,
              addressLine2: input.shippingAddress.addressLine2,
              tumbon: input.shippingAddress.tumbon,
              amphoe: input.shippingAddress.amphoe ?? input.shippingAddress.city ?? '',
              province: input.shippingAddress.province,
              postalCode: input.shippingAddress.postalCode,
            }
          : undefined,
        promotionCode: input.promotionCode,
        platformPromotionCode: input.platformPromotionCode,
        platformPromotionCodes: input.platformPromotionCodes,
        storePromotionCodes: input.storePromotionCodes,
        storeShipping: input.storeShipping,
        guestPhone: input.guestPhone,
        guestName: input.guestName,
        guestEmail: input.guestEmail,
        notes: input.notes,
        paymentMethod: normalizeCheckoutPaymentMethod(input.paymentMethod),
        cartItemIds: input.cartItemIds,
        sessionId: input.sessionId,
      },
      effectiveCustomerId,
    );

    return mapOrder(order);
  }

  @Mutation(() => OrderType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  async updateOrderStatus(
    @Args('input') input: UpdateOrderStatusInput,
    @CurrentUser('id') userId: string,
    @CurrentUser('email') adminEmail?: string,
    @Context() context?: GraphqlContext,
  ): Promise<OrderType> {
    const order = await this.ordersService.findOne(input.orderId);
    if (!order) {
      throw new NotFoundException({
        code: 'ORDER_NOT_FOUND',
        message: 'Order not found',
      });
    }

    const previousStatus = order.status;
    const updated = await this.ordersService.updateStatus(
      input.orderId,
      input.status as OrderStatus,
      userId,
      {
        trackingNumber: input.trackingNumber,
        fulfillmentProvider: input.fulfillmentProvider,
        trackingUrl: input.trackingUrl,
      },
    );

    await this.auditLogsService.log({
      actorType: AuditActorType.ADMIN,
      actorId: userId,
      actorLabel: adminEmail ?? null,
      action: AuditAction.ORDER_STATUS_UPDATED,
      resourceType: AuditResourceType.ORDER,
      resourceId: updated.id,
      metadata: { previousStatus, status: input.status },
      ...getAuditRequestContext(context?.req),
    });

    return mapOrder(updated);
  }

  @Mutation(() => OrderType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  async updateOrderShippingAddressAsAdmin(
    @Args('input') input: UpdateOrderShippingAddressAsAdminInput,
    @CurrentUser('id') adminId: string,
    @CurrentUser('email') adminEmail?: string,
    @Context() context?: GraphqlContext,
  ): Promise<OrderType> {
    const updated = await this.ordersService.updateShippingAddressAsAdmin(input.orderId, {
      fullName: input.fullName,
      phone: input.phone,
      addressLine1: input.addressLine1,
      addressLine2: input.addressLine2,
      tumbon: input.tumbon,
      amphoe: input.amphoe,
      province: input.province,
      postalCode: input.postalCode,
    });

    await this.auditLogsService.log({
      actorType: AuditActorType.ADMIN,
      actorId: adminId,
      actorLabel: adminEmail ?? null,
      action: AuditAction.ORDER_SHIPPING_UPDATED,
      resourceType: AuditResourceType.ORDER,
      resourceId: updated.id,
      metadata: { operation: 'shipping_address_update' },
      ...getAuditRequestContext(context?.req),
    });

    return mapOrder(updated);
  }

  @Mutation(() => OrderType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'vendor')
  async markVendorOrderPaid(
    @Args('orderId') orderId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @CurrentUser('storeId') jwtStoreId?: string,
    @Args('storeId', { nullable: true }) argsStoreId?: string,
  ): Promise<OrderType> {
    const storeId = await this.storesService.resolveActorStoreId(
      role,
      userId,
      jwtStoreId,
      argsStoreId,
    );
    await this.storesService.assertStoreSalesWriteIfVendor(role, userId, storeId);
    const updated = await this.orderFulfillmentService.markVendorOrderPaid(
      userId,
      storeId,
      orderId,
    );
    return mapOrder(updated, storeId);
  }

  @Mutation(() => OrderType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'vendor')
  async acknowledgeVendorOrder(
    @Args('orderId') orderId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @CurrentUser('storeId') jwtStoreId?: string,
    @Args('storeId', { nullable: true }) argsStoreId?: string,
  ): Promise<OrderType> {
    const storeId = await this.storesService.resolveActorStoreId(
      role,
      userId,
      jwtStoreId,
      argsStoreId,
    );
    await this.storesService.assertStoreSalesWriteIfVendor(role, userId, storeId);
    const updated = await this.orderFulfillmentService.acknowledgeVendorOrder(
      userId,
      storeId,
      orderId,
    );
    return mapOrder(updated, storeId);
  }

  @Mutation(() => OrderType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'vendor')
  async shipVendorOrder(
    @Args('input') input: ShipVendorOrderInput,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @CurrentUser('storeId') jwtStoreId?: string,
    @Args('storeId', { nullable: true }) argsStoreId?: string,
  ): Promise<OrderType> {
    const storeId = await this.storesService.resolveActorStoreId(
      role,
      userId,
      jwtStoreId,
      argsStoreId,
    );
    await this.storesService.assertStoreSalesWriteIfVendor(role, userId, storeId);
    const updated = await this.orderFulfillmentService.shipVendorOrder(
      userId,
      storeId,
      input.orderId,
      input.trackingNumber,
      input.fulfillmentProvider,
      input.trackingUrl,
    );
    return mapOrder(updated, storeId);
  }

  @Mutation(() => OrderType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('customer')
  async confirmOrderDelivered(
    @Args('input') input: ConfirmOrderDeliveredInput,
    @CurrentUser('id') customerId: string,
  ): Promise<OrderType> {
    const updated = await this.orderFulfillmentService.confirmOrderDelivered(
      input.orderId,
      customerId,
    );
    return mapOrder(updated);
  }

  @Mutation(() => OrderType)
  @Public()
  async confirmGuestOrderDelivered(
    @Args('input') input: ConfirmOrderDeliveredInput,
  ): Promise<OrderType> {
    if (!input.guestPhone) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Guest phone is required to confirm delivery',
      });
    }
    const updated = await this.orderFulfillmentService.confirmOrderDelivered(
      input.orderId,
      undefined,
      input.guestPhone,
      input.guestPayToken,
    );
    return mapOrder(updated);
  }

  @Mutation(() => OrderType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'vendor')
  async cancelVendorOrder(
    @Args('orderId') orderId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @CurrentUser('storeId') jwtStoreId?: string,
    @Args('storeId', { nullable: true }) argsStoreId?: string,
  ): Promise<OrderType> {
    const storeId = await this.storesService.resolveActorStoreId(
      role,
      userId,
      jwtStoreId,
      argsStoreId,
    );
    await this.storesService.assertStoreSalesWriteIfVendor(role, userId, storeId);
    const updated = await this.orderFulfillmentService.cancelVendorOrder(userId, storeId, orderId);
    return mapOrder(updated, storeId);
  }
}
