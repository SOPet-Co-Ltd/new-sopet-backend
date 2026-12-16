import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, In } from 'typeorm';
import { EmailDeliveryService } from '../email/email-delivery.service';
import { formatOrderStatus } from '../email/email-templates';
import { BANGKOK_ORDER_TIME_ZONE } from '../orders/order-number';
import { Order } from '../../database/entities/order.entity';
import { OrderItem } from '../../database/entities/order-item.entity';
import { Customer } from '../../database/entities/customer.entity';
import { UserNotification } from '../../database/entities/user-notification.entity';
import { NotificationChannel } from '../../database/entities/notification.entity';
import { Store } from '../../database/entities/store.entity';
import { StoreRequest } from '../../database/entities/store-request.entity';
import { User, UserRole } from '../../database/entities/user.entity';

/** Hold events already create dedicated in-app types; email-only via status notify. */
const EMAIL_ONLY_STATUS_NOTIFICATIONS = new Set(['on_hold', 'hold_resumed']);

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);
  private readonly storefrontUrl: string;

  constructor(
    private readonly emailDeliveryService: EmailDeliveryService,
    private readonly configService: ConfigService,
    @InjectRepository(Customer)
    private readonly customerRepository: Repository<Customer>,
    @InjectRepository(UserNotification)
    private readonly userNotificationRepository: Repository<UserNotification>,
    @InjectRepository(Store)
    private readonly storeRepository: Repository<Store>,
    @InjectRepository(StoreRequest)
    private readonly storeRequestRepository: Repository<StoreRequest>,
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    @InjectRepository(Order)
    private readonly orderRepository: Repository<Order>,
  ) {
    this.storefrontUrl =
      this.configService.get<string>('app.storefrontUrl') ||
      process.env.STOREFRONT_URL ||
      'http://localhost:3000';
  }

  private formatOrderDate(date: Date): string {
    return date.toLocaleString('th-TH', {
      dateStyle: 'long',
      timeStyle: 'short',
      timeZone: BANGKOK_ORDER_TIME_ZONE,
    });
  }

  private async resolveOrderWithItems(order: Order): Promise<Order> {
    if (order.items?.length) {
      return order;
    }

    const loaded = await this.orderRepository.findOne({
      where: { id: order.id },
      relations: ['items'],
    });

    return loaded ?? order;
  }

  private mapOrderItems(items: OrderItem[] = []) {
    return items.map((item) => ({
      productName: item.productName,
      variantOptions: item.variantOptions,
      quantity: item.quantity,
      unitPrice: Number(item.unitPrice),
      subtotal: Number(item.subtotal),
    }));
  }

  private buildCustomerOrderUrl(order: Order): string {
    if (order.customerId) {
      return `${this.storefrontUrl}/user/orders/${order.id}`;
    }
    return `${this.storefrontUrl}/track/${encodeURIComponent(order.orderNumber)}`;
  }

  async notifyOrderPaid(order: Order): Promise<void> {
    const orderWithItems = await this.resolveOrderWithItems(order);
    const customer = orderWithItems.customerId
      ? await this.customerRepository.findOne({ where: { id: orderWithItems.customerId } })
      : null;

    if (orderWithItems.customerId) {
      try {
        await this.createUserNotification(
          orderWithItems.customerId,
          'payment_received',
          `ชำระเงินสำเร็จสำหรับออเดอร์ #${orderWithItems.orderNumber}`,
          {
            orderId: orderWithItems.id,
            orderNumber: orderWithItems.orderNumber,
          },
          ['orderId'],
        );
      } catch (error) {
        this.logger.warn(
          `Paid in-app notify failed for order=${orderWithItems.orderNumber}`,
          error instanceof Error ? error.message : undefined,
        );
      }
    }

    const email = orderWithItems.guestEmail ?? customer?.email;
    if (!email) {
      this.logger.log(`No email for order ${orderWithItems.orderNumber} — skip paid email`);
      return;
    }

    const orderUrl = this.buildCustomerOrderUrl(orderWithItems);
    await this.emailDeliveryService.sendOrderPaid(email, {
      orderNumber: orderWithItems.orderNumber,
      orderDate: this.formatOrderDate(orderWithItems.paidAt ?? orderWithItems.createdAt),
      paymentMethod: orderWithItems.paymentMethod,
      customerName: customer?.fullName ?? orderWithItems.guestName ?? undefined,
      items: this.mapOrderItems(orderWithItems.items),
      subtotal: Number(orderWithItems.subtotal),
      discountAmount: Number(orderWithItems.discountAmount),
      shippingFee: Number(orderWithItems.shippingFee),
      total: Number(orderWithItems.total),
      orderUrl,
    });
  }

  async notifyOrderStatusChanged(order: Order, status: string): Promise<void> {
    const orderWithItems = await this.resolveOrderWithItems(order);
    const customer = orderWithItems.customerId
      ? await this.customerRepository.findOne({ where: { id: orderWithItems.customerId } })
      : null;

    if (orderWithItems.customerId && !EMAIL_ONLY_STATUS_NOTIFICATIONS.has(status)) {
      try {
        const statusLabel = formatOrderStatus(status);
        await this.createUserNotification(
          orderWithItems.customerId,
          'order_status_changed',
          `ออเดอร์ #${orderWithItems.orderNumber} เปลี่ยนเป็น "${statusLabel}"`,
          {
            orderId: orderWithItems.id,
            orderNumber: orderWithItems.orderNumber,
            status,
          },
          ['orderId', 'status'],
        );
      } catch (error) {
        this.logger.warn(
          `Status in-app notify failed for order=${orderWithItems.orderNumber}`,
          error instanceof Error ? error.message : undefined,
        );
      }
    }

    const email = orderWithItems.guestEmail ?? customer?.email;
    if (!email) {
      return;
    }

    const orderUrl = this.buildCustomerOrderUrl(orderWithItems);
    const emailParams = {
      orderNumber: orderWithItems.orderNumber,
      status,
      orderDate: this.formatOrderDate(orderWithItems.createdAt),
      orderUrl,
    };

    if (status === 'shipped') {
      const shipments = (orderWithItems.items ?? []).map((item) => ({
        storeId: item.storeId,
        trackingNumber: item.trackingNumber,
        fulfillmentProvider: item.fulfillmentProvider,
        trackingUrl: item.trackingUrl,
      }));
      await this.emailDeliveryService.sendOrderShipped(email, {
        ...emailParams,
        shipments,
      });
      return;
    }

    await this.emailDeliveryService.sendOrderStatusChanged(email, emailParams);
  }

  async createUserNotification(
    userId: string,
    type: string,
    message: string,
    metadata: Record<string, unknown> = {},
    dedupeMetadataKeys?: string[],
  ): Promise<UserNotification> {
    if (dedupeMetadataKeys?.length) {
      const match: Record<string, unknown> = {};
      for (const key of dedupeMetadataKeys) {
        if (key in metadata) {
          match[key] = metadata[key];
        }
      }
      const existing = await this.findExistingUserNotification(userId, type, match);
      if (existing) {
        return existing;
      }
    }

    const notification = this.userNotificationRepository.create({
      userId,
      type,
      message,
      metadata,
      channel: NotificationChannel.PUSH,
    });
    return this.userNotificationRepository.save(notification);
  }

  private async findExistingUserNotification(
    userId: string,
    type: string,
    metadataMatch: Record<string, unknown>,
  ): Promise<UserNotification | null> {
    if (Object.keys(metadataMatch).length === 0) {
      return null;
    }

    const qb = this.userNotificationRepository
      .createQueryBuilder('notification')
      .where('notification.user_id = :userId', { userId })
      .andWhere('notification.type = :type', { type });

    for (const [key, value] of Object.entries(metadataMatch)) {
      if (value === undefined || value === null) {
        continue;
      }
      const metaValue =
        typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
          ? String(value)
          : JSON.stringify(value);
      qb.andWhere(`notification.metadata->>'${key}' = :meta_${key}`, {
        [`meta_${key}`]: metaValue,
      });
    }

    return qb.getOne();
  }

  async findByUser(
    userId: string,
    unreadOnly?: boolean,
    page = 1,
    limit = 50,
  ): Promise<UserNotification[]> {
    const safePage = Math.max(page, 1);
    const safeLimit = Math.min(Math.max(limit, 1), 100);
    const qb = this.userNotificationRepository
      .createQueryBuilder('notification')
      .where('notification.user_id = :userId', { userId })
      .orderBy('notification.created_at', 'DESC')
      .addOrderBy('notification.id', 'DESC');

    if (unreadOnly) {
      qb.andWhere('notification.is_read = false');
    }

    return qb
      .skip((safePage - 1) * safeLimit)
      .take(safeLimit)
      .getMany();
  }

  async markAsRead(id: string, userId: string): Promise<boolean> {
    const notification = await this.userNotificationRepository.findOne({
      where: { id, userId },
    });
    if (!notification) {
      throw new NotFoundException({
        code: 'NOTIFICATION_NOT_FOUND',
        message: 'Notification not found',
      });
    }
    if (!notification.isRead) {
      notification.isRead = true;
      await this.userNotificationRepository.save(notification);
    }
    return true;
  }

  async markAllAsRead(userId: string): Promise<boolean> {
    await this.userNotificationRepository.update({ userId, isRead: false }, { isRead: true });
    return true;
  }

  async countUnread(userId: string): Promise<number> {
    const result = await this.userNotificationRepository
      .createQueryBuilder('notification')
      .select('COUNT(*)', 'count')
      .where('notification.user_id = :userId', { userId })
      .andWhere('notification.is_read = false')
      .getRawOne<{ count: string }>();
    return parseInt(result?.count ?? '0', 10);
  }

  /**
   * Notify a vendor that a store request has been submitted (for admin).
   * Actually this is for admin to see there's a pending request.
   */
  async notifyAdminAboutNewRequest(request: StoreRequest): Promise<UserNotification> {
    const admins = await this.userRepository.find({
      where: { role: UserRole.ADMIN, isActive: true },
    });

    const notifications: UserNotification[] = [];
    for (const admin of admins) {
      notifications.push(
        await this.createUserNotification(
          admin.id,
          'new_store_request',
          `ร้านใหม่ "${request.storeName}" กำลังรอการอนุมัติ`,
          { requestId: request.id, storeName: request.storeName, storeRequestId: request.id },
          ['requestId'],
        ),
      );
    }
    return notifications[0];
  }

  /**
   * Notify platform admins that a vendor requested a manual (bank) payout.
   */
  async notifyAdminsAboutManualPayoutRequest(input: {
    payoutId: string;
    storeId: string;
    storeName: string;
    amount: number;
  }): Promise<UserNotification | null> {
    const admins = await this.userRepository.find({
      where: { role: UserRole.ADMIN, isActive: true },
    });
    if (admins.length === 0) {
      return null;
    }

    const amountLabel = Number(input.amount).toLocaleString('th-TH', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    const message = `ร้าน "${input.storeName}" ขอรับเงิน Manual ฿${amountLabel} — รอแอดมินโอนและอนุมัติ`;

    const notifications: UserNotification[] = [];
    for (const admin of admins) {
      notifications.push(
        await this.createUserNotification(
          admin.id,
          'manual_payout_request',
          message,
          {
            payoutId: input.payoutId,
            storeId: input.storeId,
            storeName: input.storeName,
            amount: Number(input.amount),
          },
          ['payoutId'],
        ),
      );
    }
    return notifications[0] ?? null;
  }

  /**
   * Notify platform admins that a vendor cancelled their pending manual payout request.
   */
  async notifyAdminsAboutManualPayoutCancellation(input: {
    payoutId: string;
    storeId: string;
    storeName: string;
    amount: number;
  }): Promise<UserNotification | null> {
    const admins = await this.userRepository.find({
      where: { role: UserRole.ADMIN, isActive: true },
    });
    if (admins.length === 0) {
      return null;
    }

    const amountLabel = Number(input.amount).toLocaleString('th-TH', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    const message = `ร้าน "${input.storeName}" ยกเลิกคำขอรับเงิน ฿${amountLabel}`;

    const notifications: UserNotification[] = [];
    for (const admin of admins) {
      notifications.push(
        await this.createUserNotification(
          admin.id,
          'manual_payout_cancelled',
          message,
          {
            payoutId: input.payoutId,
            storeId: input.storeId,
            storeName: input.storeName,
            amount: Number(input.amount),
          },
          ['payoutId'],
        ),
      );
    }
    return notifications[0] ?? null;
  }

  /**
   * Notify the store owner that their manual payout request was approved or rejected.
   */
  async notifyVendorAboutManualPayoutOutcome(input: {
    vendorId: string;
    payoutId: string;
    storeId: string;
    storeName: string;
    amount: number;
    outcome: 'approved' | 'rejected';
    notes?: string | null;
  }): Promise<UserNotification | null> {
    if (!input.vendorId) {
      return null;
    }

    const amountLabel = Number(input.amount).toLocaleString('th-TH', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    const note = input.notes?.trim();
    const baseMessage =
      input.outcome === 'approved'
        ? `ร้านของคุณได้รับเงิน ฿${amountLabel} แล้ว`
        : `คำขอรับเงิน ฿${amountLabel} ถูกปฏิเสธ`;
    const message = note ? `${baseMessage} — ${note}` : baseMessage;

    return this.createUserNotification(
      input.vendorId,
      input.outcome === 'approved' ? 'manual_payout_approved' : 'manual_payout_rejected',
      message,
      {
        payoutId: input.payoutId,
        storeId: input.storeId,
        storeName: input.storeName,
        amount: Number(input.amount),
        outcome: input.outcome,
        notes: note ?? null,
      },
      ['payoutId', 'outcome'],
    );
  }

  /**
   * Notify a vendor that their store has been approved or rejected.
   */
  async notifyVendorAboutStoreStatus(
    vendorId: string,
    store: Store,
    status: 'approved' | 'rejected',
    rejectionReason?: string,
  ): Promise<UserNotification> {
    const subject =
      status === 'approved'
        ? `ร้าน "${store.name}" ของคุณได้รับการอนุมัติแล้ว`
        : `ร้าน "${store.name}" ได้รับการปฏิเสธ`;

    return this.createUserNotification(
      vendorId,
      'store_status_changed',
      subject,
      {
        storeId: store.id,
        storeName: store.name,
        status,
        rejectionReason,
      },
      ['storeId', 'status'],
    );
  }

  private uniqueStoreIdsFromOrder(order: Order): string[] {
    return [...new Set((order.items ?? []).map((item) => item.storeId))];
  }

  /**
   * Notify each affected vendor once per store about a new order.
   */
  async notifyVendorsAboutNewOrder(order: Order): Promise<void> {
    for (const storeId of this.uniqueStoreIdsFromOrder(order)) {
      await this.notifyVendorAboutNewOrder(storeId, order);
    }
  }

  /**
   * Notify each affected vendor once per store about an order status change.
   */
  async notifyVendorsAboutOrderStatus(order: Order, status: string): Promise<void> {
    for (const storeId of this.uniqueStoreIdsFromOrder(order)) {
      await this.notifyVendorAboutOrderStatus(storeId, order, status);
    }
  }

  /**
   * Notify a vendor about a new order on their store.
   */
  async notifyVendorAboutNewOrder(storeId: string, order: Order): Promise<UserNotification | null> {
    const store = await this.storeRepository.findOne({
      where: { id: storeId },
      relations: ['owner'],
    });
    if (!store?.owner) {
      return null;
    }

    return this.createUserNotification(
      store.owner.id,
      'new_order',
      `มีออเดอร์ใหม่ #${order.orderNumber} — ฿${Number(order.total).toLocaleString('th-TH')}`,
      { orderId: order.id, orderNumber: order.orderNumber, total: Number(order.total) },
      ['orderId'],
    );
  }

  /**
   * Notify a vendor about an order status change.
   */
  async notifyVendorAboutOrderStatus(
    storeId: string,
    order: Order,
    status: string,
  ): Promise<UserNotification | null> {
    const store = await this.storeRepository.findOne({
      where: { id: storeId },
      relations: ['owner'],
    });
    if (!store?.owner) {
      return null;
    }

    return this.createUserNotification(
      store.owner.id,
      'order_status_changed',
      `ออเดอร์ #${order.orderNumber} เปลี่ยนเป็น "${status.replace(/_/g, ' ')}"`,
      { orderId: order.id, orderNumber: order.orderNumber, status },
      ['orderId', 'status'],
    );
  }

  /**
   * Notify a vendor about the status of their request (store reactivation, etc.).
   */
  async notifyVendorAboutRequestStatus(
    vendorId: string,
    type: string,
    title: string,
    success: boolean,
    metadata?: Record<string, unknown>,
  ): Promise<UserNotification> {
    return this.createUserNotification(
      vendorId,
      'request_status_changed',
      title,
      {
        type,
        success,
        ...metadata,
      },
      ['requestId', 'type', 'success'],
    );
  }

  /**
   * Notify customer + vendor that store items on an order entered hold (AC-028, AC-038).
   * Best-effort: callers must catch — failure must not roll back hold (ADR-0010).
   */
  async notifyOrderItemsOnHold(orderId: string, storeId: string): Promise<void> {
    await this.notifyHoldEvent(orderId, storeId, 'enter');
  }

  /**
   * Notify customer + vendor that held store items resumed after reactivation (AC-019, AC-029).
   */
  async notifyOrderItemsHoldResumed(orderId: string, storeId: string): Promise<void> {
    await this.notifyHoldEvent(orderId, storeId, 'resume');
  }

  private async notifyHoldEvent(
    orderId: string,
    storeId: string,
    event: 'enter' | 'resume',
  ): Promise<void> {
    const order = await this.orderRepository.findOne({
      where: { id: orderId },
      relations: ['items'],
    });
    if (!order) {
      this.logger.warn(`Hold notify skipped — order not found order=${orderId}`);
      return;
    }

    const customerType = event === 'enter' ? 'order_items_on_hold' : 'order_items_hold_resumed';
    const vendorType =
      event === 'enter' ? 'vendor_order_items_on_hold' : 'vendor_order_items_hold_resumed';
    const customerMessage =
      event === 'enter'
        ? `ออเดอร์ #${order.orderNumber} มีรายการจากร้านที่ถูกระงับ — กำลังพักจัดส่งบางรายการ`
        : `ออเดอร์ #${order.orderNumber} — รายการที่พักไว้กลับมาดำเนินการต่อแล้ว`;
    const vendorMessage =
      event === 'enter'
        ? `ออเดอร์ #${order.orderNumber} — รายการของร้านถูกพักจัดส่งเนื่องจากร้านถูกระงับ`
        : `ออเดอร์ #${order.orderNumber} — รายการที่พักไว้กลับมาดำเนินการต่อแล้วหลังเปิดร้านอีกครั้ง`;
    const emailStatus = event === 'enter' ? 'on_hold' : 'hold_resumed';
    const metadata = {
      orderId: order.id,
      storeId,
      orderNumber: order.orderNumber,
    };

    if (order.customerId) {
      try {
        await this.createUserNotification(
          order.customerId,
          customerType,
          customerMessage,
          metadata,
          ['orderId', 'storeId'],
        );
      } catch (error) {
        this.logger.warn(
          `Hold customer notify failed for order=${order.orderNumber}`,
          error instanceof Error ? error.message : undefined,
        );
      }
    }

    try {
      await this.notifyOrderStatusChanged(order, emailStatus);
    } catch (error) {
      this.logger.warn(
        `Hold email notify failed for order=${order.orderNumber}`,
        error instanceof Error ? error.message : undefined,
      );
    }

    try {
      const store = await this.storeRepository.findOne({
        where: { id: storeId },
        relations: ['owner'],
      });
      if (store?.owner) {
        await this.createUserNotification(store.owner.id, vendorType, vendorMessage, metadata, [
          'orderId',
          'storeId',
        ]);
      }
    } catch (error) {
      this.logger.warn(
        `Hold vendor notify failed for order=${order.orderNumber} store=${storeId}`,
        error instanceof Error ? error.message : undefined,
      );
    }
  }

  /**
   * Notify store owners whose products were unbound after a taxonomy item was deleted.
   */
  async notifyVendorsAboutTaxonomyDeleted(
    storeIds: string[],
    kind: 'category' | 'tag' | 'pet_type' | 'brand',
    name: string,
  ): Promise<number> {
    if (!storeIds.length) {
      return 0;
    }

    const labels: Record<typeof kind, string> = {
      category: 'หมวดหมู่',
      tag: 'แท็ก',
      pet_type: 'ประเภทสัตว์เลี้ยง',
      brand: 'แบรนด์',
    };

    const stores = await this.storeRepository.find({
      where: { id: In(storeIds) },
      relations: ['owner'],
    });

    let notified = 0;
    for (const store of stores) {
      if (!store.owner) {
        continue;
      }

      await this.createUserNotification(
        store.owner.id,
        'taxonomy_deleted',
        `${labels[kind]} "${name}" ถูกลบออกจากระบบ — สินค้าของร้าน "${store.name}" ที่เชื่อมกับรายการนี้ถูกยกเลิกการเชื่อมแล้ว กรุณาตรวจสอบและอัปเดตสินค้า`,
        {
          storeId: store.id,
          storeName: store.name,
          taxonomyKind: kind,
          taxonomyName: name,
        },
        ['storeId', 'taxonomyKind', 'taxonomyName'],
      );
      notified++;
    }

    return notified;
  }
}
