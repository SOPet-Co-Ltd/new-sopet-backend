import {
  Injectable,
  Logger,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  Inject,
  forwardRef,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, IsNull, LessThanOrEqual, Not, Repository } from 'typeorm';
import { Payment } from '../../database/entities/payment.entity';
import { Order, OrderStatus, PaymentMethod } from '../../database/entities/order.entity';
import { OrderItem } from '../../database/entities/order-item.entity';
import { SavedPaymentMethod } from '../../database/entities/saved-payment-method.entity';
import { CreateChargeDto } from './dto';
import { NotificationsService } from '../notifications/notifications.service';
import { DashboardEventsService } from '../dashboard-events/dashboard-events.service';
import { DashboardActivityKind } from '../dashboard-events/dashboard-activity.constants';
import { PaymentEventsService } from './payment-events.service';
import { InventoryService } from '../inventory/inventory.service';
import { releaseOrderPromotionUsages } from '../promotions/release-order-promotion-usages.util';
import { PayoutsService } from '../payouts/payouts.service';
import { StoresService } from '../stores/stores.service';
import { UsersService } from '../users/users.service';
import { buildPaymentReturnUri } from './build-payment-return-uri';
import { verifyBeamWebhookSignature } from './beam-webhook.util';
import { BeamWebhookRetryableError } from './beam-webhook-retryable.error';
import {
  BeamService,
  type BeamActionRequired,
  type BeamCharge,
  type BeamCreateChargeBody,
} from '../beam/beam.service';
import {
  CheckoutPaymentMethod,
  isNonOmiseCheckoutPaymentMethod,
  normalizeCheckoutPaymentMethod,
} from '../../common/utils/checkout-payment.util';
import { encryptCardExpiry, encryptCardField } from '../../common/utils/card-data-crypto.util';
import {
  detectCardBrand,
  isValidLuhn,
  normalizePan,
  toBeamExpiryYearYy,
} from '../../common/utils/card-brand.util';
import { orderHasHeldItems } from '../orders/order-totals.util';
import { deriveOrderStatusFromFulfillment } from '../orders/order-fulfillment.util';
import { OrderStatusHistory } from '../../database/entities/order-status-history.entity';
import { VendorWebhooksService } from '../vendor-webhooks/vendor-webhooks.service';
import { assertGuestPayTokenAccess } from '../../common/utils/guest-pay-token.util';
import { BankTransferSettingsService } from '../platform/bank-transfer-settings.service';
import { OrderAuditLogsService } from '../order-audit-logs/order-audit-logs.service';
import {
  MANUAL_ADMIN_PAYMENT_OVERRIDE_APPROVAL,
  MANUAL_BANK_TRANSFER_APPROVAL,
  OrderAuditActorType,
  OrderAuditEventType,
  VENDOR_ADMIN_ACTOR_LABEL,
} from '../order-audit-logs/order-audit-log.constants';

const MANUAL_RAIL_PAYMENT_METHODS = new Set<PaymentMethod>([
  PaymentMethod.COD,
  PaymentMethod.BANK_TRANSFER,
]);

type SaveCardPayload = {
  cardholderNameEnc: string;
  panEnc: string;
  expiryEnc: string;
  lastFour: string;
  brand: string;
  expiryMonth: number;
  expiryYear: number;
  isDefault?: boolean;
  /** Authenticated payer. Used when the order row has no customer yet. */
  customerId?: string | null;
};

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  /** In-memory throttle for reconcile-on-read Beam GET charge (storefront polls ~5s). */
  private static readonly RECONCILE_MIN_INTERVAL_MS = 5_000;
  private readonly lastBeamReconcileAtByPaymentId = new Map<string, number>();

  constructor(
    @InjectRepository(Payment)
    private paymentRepository: Repository<Payment>,
    @InjectRepository(Order)
    private orderRepository: Repository<Order>,
    @InjectRepository(SavedPaymentMethod)
    private savedPaymentMethodRepository: Repository<SavedPaymentMethod>,
    private configService: ConfigService,
    private notificationsService: NotificationsService,
    private dashboardEventsService: DashboardEventsService,
    private paymentEventsService: PaymentEventsService,
    private inventoryService: InventoryService,
    private payoutsService: PayoutsService,
    private storesService: StoresService,
    private vendorWebhooksService: VendorWebhooksService,
    private bankTransferSettingsService: BankTransferSettingsService,
    private orderAuditLogsService: OrderAuditLogsService,
    private beamService: BeamService,
    @Inject(forwardRef(() => UsersService))
    private usersService: UsersService,
  ) {}

  private getQrExpiryMinutes(): number {
    const configured = this.configService.get<number>('payment.qrExpiryMinutes');
    return configured && configured > 0 ? configured : 15;
  }

  private computeQrExpiresAt(from: Date = new Date()): Date {
    return new Date(from.getTime() + this.getQrExpiryMinutes() * 60_000);
  }

  private parseBeamExpiry(raw: string | undefined): Date | null {
    if (!raw?.trim()) {
      return null;
    }
    const parsed = new Date(raw);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  private serializeSaveCardPayload(
    saveCard: CreateChargeDto['saveCard'] | undefined,
    customerId?: string,
  ): string | null {
    if (!saveCard?.cardholderName?.trim() || !saveCard?.pan?.trim()) {
      return null;
    }
    const pan = normalizePan(saveCard.pan);
    if (!isValidLuhn(pan)) {
      throw new BadRequestException({
        code: 'INVALID_CARD_NUMBER',
        message: 'Card number is invalid',
      });
    }
    const expiryYear = saveCard.expiryYear < 100 ? 2000 + saveCard.expiryYear : saveCard.expiryYear;
    const cardholderName = saveCard.cardholderName.trim();
    const payload: SaveCardPayload = {
      cardholderNameEnc: encryptCardField(cardholderName),
      panEnc: encryptCardField(pan),
      expiryEnc: encryptCardExpiry({ month: saveCard.expiryMonth, year: expiryYear }),
      lastFour: pan.slice(-4),
      brand: detectCardBrand(pan),
      expiryMonth: saveCard.expiryMonth,
      expiryYear,
      isDefault: saveCard.isDefault,
      customerId: customerId ?? null,
    };
    return JSON.stringify(payload);
  }

  private parseSaveCardPayload(raw: string | null): SaveCardPayload | null {
    if (!raw?.trim()) {
      return null;
    }
    try {
      const parsed = JSON.parse(raw) as SaveCardPayload;
      if (
        !parsed?.panEnc ||
        !parsed?.cardholderNameEnc ||
        !parsed?.expiryEnc ||
        !parsed?.lastFour
      ) {
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  private resolveActionRequired(charge: BeamCharge): BeamActionRequired {
    if (charge.actionRequired === 'REDIRECT' || charge.actionRequired === 'ENCODED_IMAGE') {
      return charge.actionRequired;
    }
    if (charge.actionRequired === 'NONE') {
      return 'NONE';
    }
    if (charge.redirect?.redirectUrl) {
      return 'REDIRECT';
    }
    if (charge.encodedImage?.imageBase64Encoded) {
      return 'ENCODED_IMAGE';
    }
    return 'NONE';
  }

  private getEffectiveExpiresAt(payment: Payment): Date | null {
    if (payment.expiresAt) {
      return payment.expiresAt;
    }

    if (payment.paymentMethod === PaymentMethod.PROMPTPAY && payment.status === 'pending') {
      return this.computeQrExpiresAt(payment.createdAt);
    }

    return null;
  }

  isQrPaymentExpired(payment: Payment, now: Date = new Date()): boolean {
    const expiresAt = this.getEffectiveExpiresAt(payment);
    return expiresAt !== null && expiresAt.getTime() <= now.getTime();
  }

  private getUnpaidOrderCancelAfterMs(): number {
    const configured = this.configService.get<number>('payment.unpaidOrderCancelAfterMs');
    return configured && configured > 0 ? configured : 86_400_000;
  }

  /**
   * Shared cancel+stock-restore transaction used by 24h unpaid cancel.
   * QR ~15m expiry fails the payment only (see finalizeExpiredPayment) so the customer can
   * create a new QR while the order remains pending_payment within the 24h window.
   */
  private async cancelOrderRestoreStockAndFailPayments(
    order: Order,
    paymentsToFail: Payment[],
    restoreReason: string,
  ): Promise<void> {
    await this.paymentRepository.manager.transaction(async (manager) => {
      for (const payment of paymentsToFail) {
        if (payment.status === 'pending') {
          payment.status = 'failed';
          await manager.save(payment);
        }
      }

      // Clear paymentReference so a late provider webhook cannot match and invent paid
      // (same orphan defense as card→COD).
      order.status = OrderStatus.CANCELLED;
      order.paymentReference = null;
      await manager.save(order);

      await this.inventoryService.restoreOrderStock(order.id, manager, restoreReason);
      await releaseOrderPromotionUsages(manager, order.id);
    });

    for (const payment of paymentsToFail) {
      if (payment.status === 'failed') {
        await this.paymentEventsService.publishPaymentStatusUpdated(payment);
      }
    }
    this.vendorWebhooksService.dispatchOrderEvent(order.id, 'order.cancelled').catch(() => {});
  }

  /**
   * PromptPay QR window elapsed: mark payment failed and clear paymentReference, but keep the
   * order pending_payment so the customer can createPayment for a new QR until the 24h job.
   */
  private async finalizeExpiredPayment(payment: Payment): Promise<Payment> {
    const order = await this.orderRepository.findOne({ where: { id: payment.orderId } });
    if (!order) {
      return payment;
    }

    if (
      order.status === OrderStatus.CANCELLED ||
      order.status === OrderStatus.REFUNDED ||
      payment.status !== 'pending'
    ) {
      return payment;
    }

    const providerChargeId = payment.pspChargeId ?? payment.omiseChargeId;

    await this.paymentRepository.manager.transaction(async (manager) => {
      payment.status = 'failed';
      await manager.save(payment);

      if (
        order.paymentReference &&
        (!providerChargeId || order.paymentReference === providerChargeId)
      ) {
        order.paymentReference = null;
        await manager.save(order);
      }
    });

    await this.paymentEventsService.publishPaymentStatusUpdated(payment);
    this.vendorWebhooksService.dispatchOrderEvent(order.id, 'order.payment_failed').catch(() => {});
    return payment;
  }

  /**
   * Cancel PENDING_PAYMENT orders older than unpaidOrderCancelAfterMs with no paid payment.
   * Also cancels unpaid legacy guest orders (null guestPayTokenHash) with no age cutoff.
   * This is the order-level 24h hygiene path (distinct from QR ~15m payment expiry).
   */
  async cancelStaleUnpaidOrders(now: Date = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - this.getUnpaidOrderCancelAfterMs());
    const candidates = await this.orderRepository.find({
      where: [
        {
          status: OrderStatus.PENDING_PAYMENT,
          createdAt: LessThanOrEqual(cutoff),
        },
        {
          status: OrderStatus.PENDING_PAYMENT,
          guestPhone: Not(IsNull()),
          guestPayTokenHash: IsNull(),
        },
      ],
      relations: ['items'],
    });

    let cancelledCount = 0;
    for (const order of candidates) {
      try {
        if (order.status !== OrderStatus.PENDING_PAYMENT) {
          continue;
        }

        if (orderHasHeldItems(order.items)) {
          this.logger.log(
            `Skipping stale unpaid cancel for order ${order.id}: one or more items on_hold`,
          );
          continue;
        }

        const paidPayment = await this.paymentRepository.findOne({
          where: { orderId: order.id, status: 'paid' },
        });
        if (paidPayment) {
          continue;
        }

        const orderPayments = await this.paymentRepository.find({
          where: { orderId: order.id },
        });

        // Before cancelling, GET any Beam charges that may already be SUCCEEDED.
        const beamCharges = orderPayments.filter(
          (p) => p.psp === 'beam' && !!p.pspChargeId?.trim(),
        );
        let beamLookupFailed = false;
        let collected = false;
        for (const beamPayment of beamCharges) {
          const chargeId = beamPayment.pspChargeId!.trim();
          try {
            await this.applyBeamChargeOutcome(order, beamPayment, chargeId);
          } catch (error) {
            if (error instanceof BeamWebhookRetryableError) {
              this.logger.warn(
                `Skipping stale unpaid cancel for order ${order.id}: Beam GET unavailable for ${chargeId}`,
              );
              beamLookupFailed = true;
              break;
            }
            throw error;
          }
          // markOrderPaid mutates order.status; TS still narrows the property to
          // PENDING_PAYMENT after the guard above, so read through a widened cast.
          const statusAfterApply = order.status as OrderStatus;
          if (beamPayment.status === 'paid' || statusAfterApply !== OrderStatus.PENDING_PAYMENT) {
            collected = true;
            break;
          }
        }
        if (beamLookupFailed) {
          continue;
        }
        if (collected) {
          continue;
        }

        const pendingPayments = orderPayments.filter((p) => p.status === 'pending');

        await this.cancelOrderRestoreStockAndFailPayments(
          order,
          pendingPayments,
          'Unpaid order expired',
        );
        cancelledCount += 1;
      } catch (error) {
        this.logger.error(
          `Failed to cancel stale unpaid order ${order.id}`,
          error instanceof Error ? error.stack : String(error),
        );
      }
    }

    return cancelledCount;
  }

  async expirePendingQrPaymentIfNeeded(payment: Payment): Promise<Payment> {
    if (
      payment.paymentMethod !== PaymentMethod.PROMPTPAY ||
      payment.status !== 'pending' ||
      !this.isQrPaymentExpired(payment)
    ) {
      return payment;
    }

    return this.finalizeExpiredPayment(payment);
  }

  /**
   * Local abandon of pending payments for an order before creating a replacement charge.
   * Does not cancel the order or restore stock. No PSP cancel call is made.
   */
  private async supersedePendingPaymentsForOrder(
    orderId: string,
    manager?: EntityManager,
  ): Promise<void> {
    const pendingPayments = manager
      ? await manager.find(Payment, { where: { orderId, status: 'pending' } })
      : await this.paymentRepository.find({ where: { orderId, status: 'pending' } });

    for (const pending of pendingPayments) {
      pending.status = 'failed';
      if (manager) {
        await manager.save(pending);
      } else {
        await this.paymentRepository.save(pending);
      }
      await this.paymentEventsService.publishPaymentStatusUpdated(pending);
    }
  }

  private assertOrderPayableForCreate(order: Order, latestPayment: Payment | null): void {
    if (order.status !== OrderStatus.PENDING_PAYMENT) {
      throw new BadRequestException({
        code: 'ORDER_NOT_PAYABLE',
        message: 'This order is no longer awaiting payment',
      });
    }
    if (latestPayment && latestPayment.status !== 'pending' && latestPayment.status !== 'failed') {
      throw new BadRequestException({
        code: 'ORDER_NOT_PAYABLE',
        message: 'This order is no longer awaiting payment',
      });
    }
    if (orderHasHeldItems(order.items)) {
      throw new BadRequestException({
        code: 'PAYMENT_HELD_PORTION_BLOCKED',
        message: 'Payment is blocked while any order item is on hold',
      });
    }
  }

  private async loadOrderItemsIfNeeded(
    order: Order,
    manager?: EntityManager,
  ): Promise<OrderItem[]> {
    if (order.items?.length) {
      return order.items;
    }
    const items = manager
      ? await manager.find(OrderItem, { where: { orderId: order.id } })
      : await this.orderRepository.manager.find(OrderItem, { where: { orderId: order.id } });
    order.items = items;
    return items;
  }

  private toOrderPaymentMethod(method: CheckoutPaymentMethod): PaymentMethod {
    if (method === 'promptpay') return PaymentMethod.PROMPTPAY;
    if (method === 'credit_card') return PaymentMethod.CREDIT_CARD;
    if (method === 'bank_transfer') return PaymentMethod.BANK_TRANSFER;
    if (method === 'truemoney') return PaymentMethod.TRUEMONEY;
    if (method === 'shopeepay') return PaymentMethod.SHOPEEPAY;
    return PaymentMethod.COD;
  }

  private applyPaymentReturnUri(paymentId: string): string {
    const storefrontUrl = this.configService.get<string>('app.storefrontUrl');
    if (!storefrontUrl?.trim()) {
      throw new BadRequestException({
        code: 'STOREFRONT_URL_NOT_CONFIGURED',
        message: 'Storefront URL is not configured',
      });
    }
    try {
      return buildPaymentReturnUri(storefrontUrl, paymentId);
    } catch {
      throw new BadRequestException({
        code: 'STOREFRONT_URL_NOT_CONFIGURED',
        message: 'Storefront URL is not configured',
      });
    }
  }

  async getBankTransferDetails(): Promise<{
    bankName: string;
    accountName: string;
    accountNumber: string;
    branchName: string | null;
  } | null> {
    const value = await this.bankTransferSettingsService.get();
    if (!this.bankTransferSettingsService.isAvailable(value)) {
      return null;
    }
    return {
      bankName: value.bankName,
      accountName: value.accountName,
      accountNumber: value.accountNumber,
      branchName: value.branchName,
    };
  }

  async assertBankTransferConfigured(): Promise<void> {
    await this.bankTransferSettingsService.getConfigured();
  }

  async expirePendingQrPayments(): Promise<number> {
    const pendingPayments = await this.paymentRepository.find({
      where: {
        paymentMethod: PaymentMethod.PROMPTPAY,
        status: 'pending',
      },
    });

    let expiredCount = 0;
    for (const payment of pendingPayments) {
      if (!this.isQrPaymentExpired(payment)) {
        continue;
      }

      const updated = await this.finalizeExpiredPayment(payment);
      if (updated.status === 'failed') {
        expiredCount += 1;
      }
    }

    return expiredCount;
  }

  async assertCanPayForOrder(
    orderId: string,
    customerId?: string,
    guestPayToken?: string,
  ): Promise<Order> {
    const order = await this.orderRepository.findOne({
      where: { id: orderId },
      relations: ['items'],
    });
    if (!order) {
      throw new BadRequestException({
        code: 'ORDER_NOT_FOUND',
        message: 'Order not found',
      });
    }

    // Authenticated order owner — JWT is sufficient (no guest pay token).
    if (customerId && order.customerId === customerId) {
      return order;
    }

    // Authenticated non-owner is always denied (including guest-linked member orders).
    if (customerId) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'You do not have access to pay for this order',
      });
    }

    // Unauthenticated: guest-originated orders only (matching guest pay token required).
    if (!order.guestPhone) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'You do not have access to pay for this order',
      });
    }

    assertGuestPayTokenAccess(order, guestPayToken);
    return order;
  }

  async assertCanAccessPayment(
    paymentId: string,
    customerId?: string,
    guestPayToken?: string,
  ): Promise<void> {
    const payment = await this.paymentRepository.findOne({
      where: { id: paymentId },
      select: ['id', 'orderId'],
    });
    if (!payment) {
      throw new NotFoundException({
        code: 'PAYMENT_NOT_FOUND',
        message: 'Payment not found',
      });
    }
    await this.assertCanPayForOrder(payment.orderId, customerId, guestPayToken);
  }

  async findById(id: string, customerId?: string, guestPayToken?: string): Promise<Payment> {
    const payment = await this.paymentRepository.findOne({
      where: { id },
      relations: ['order'],
    });
    if (!payment) {
      throw new NotFoundException({
        code: 'PAYMENT_NOT_FOUND',
        message: 'Payment not found',
      });
    }

    await this.assertCanPayForOrder(payment.orderId, customerId, guestPayToken);
    return this.resolvePaymentOnRead(payment);
  }

  async findLatestByOrderId(
    orderId: string,
    customerId?: string,
    guestPayToken?: string,
  ): Promise<Payment> {
    await this.assertCanPayForOrder(orderId, customerId, guestPayToken);

    const payment = await this.paymentRepository.findOne({
      where: { orderId },
      order: { createdAt: 'DESC' },
      relations: ['order'],
    });
    if (!payment) {
      throw new NotFoundException({
        code: 'PAYMENT_NOT_FOUND',
        message: 'Payment not found for this order',
      });
    }

    return this.resolvePaymentOnRead(payment);
  }

  /**
   * PromptPay late-success path: reconcile the current Beam charge before expiring the QR
   * when the order is still pending_payment. Other payments keep expire-then-reconcile.
   */
  private async resolvePaymentOnRead(payment: Payment): Promise<Payment> {
    const order =
      payment.order ?? (await this.orderRepository.findOne({ where: { id: payment.orderId } }));
    if (order && !payment.order) {
      payment.order = order;
    }

    const reconcileBeforeExpire =
      payment.psp === 'beam' &&
      Boolean(payment.pspChargeId?.trim()) &&
      payment.paymentMethod === PaymentMethod.PROMPTPAY &&
      order?.status === OrderStatus.PENDING_PAYMENT;

    if (!reconcileBeforeExpire) {
      return this.reconcilePendingBeamChargeIfNeeded(
        await this.expirePendingQrPaymentIfNeeded(payment),
      );
    }

    const { payment: afterReconcile, outcome } = await this.reconcileBeamChargeWithOutcome(payment);

    if (afterReconcile.status === 'paid') {
      return afterReconcile;
    }

    // Expire only after a completed GET that says still open or FAILED.
    // Rate-limit skip (null) and GET error leave the row / paymentReference as-is.
    if (outcome === 'open' || outcome === 'failed') {
      return this.expirePendingQrPaymentIfNeeded(afterReconcile);
    }

    return afterReconcile;
  }

  /**
   * Safety net when Beam webhook is slow/missed: on payment read, GET the Beam charge
   * and mark paid/failed if already terminal. Rate-limited per payment to avoid 429s
   * while the storefront polls every ~2s.
   */
  async reconcilePendingBeamChargeIfNeeded(payment: Payment): Promise<Payment> {
    const { payment: updated } = await this.reconcileBeamChargeWithOutcome(payment);
    return updated;
  }

  private async reconcileBeamChargeWithOutcome(payment: Payment): Promise<{
    payment: Payment;
    outcome: 'succeeded' | 'failed' | 'open' | 'ignored' | 'error' | null;
  }> {
    if (
      payment.psp !== 'beam' ||
      !payment.pspChargeId?.trim() ||
      payment.paymentMethod === PaymentMethod.BANK_TRANSFER
    ) {
      return { payment, outcome: null };
    }

    const order =
      payment.order ?? (await this.orderRepository.findOne({ where: { id: payment.orderId } }));
    if (!order) {
      return { payment, outcome: null };
    }
    if (!payment.order) {
      payment.order = order;
    }

    const mayFetchFailedPromptPay =
      payment.status === 'failed' &&
      payment.paymentMethod === PaymentMethod.PROMPTPAY &&
      order.status === OrderStatus.PENDING_PAYMENT;

    if (payment.status !== 'pending' && !mayFetchFailedPromptPay) {
      return { payment, outcome: null };
    }

    if (order.status === OrderStatus.PAID) {
      return { payment, outcome: null };
    }
    if (order.status === OrderStatus.CANCELLED || order.status === OrderStatus.REFUNDED) {
      return { payment, outcome: null };
    }

    const now = Date.now();
    const lastAt = this.lastBeamReconcileAtByPaymentId.get(payment.id) ?? 0;
    if (now - lastAt < PaymentsService.RECONCILE_MIN_INTERVAL_MS) {
      return { payment, outcome: null };
    }
    this.lastBeamReconcileAtByPaymentId.set(payment.id, now);

    const chargeId = payment.pspChargeId.trim();
    try {
      const outcome = await this.applyBeamChargeOutcome(order, payment, chargeId);
      return { payment, outcome };
    } catch (error) {
      if (error instanceof BeamWebhookRetryableError) {
        this.logger.warn(`Beam reconcile deferred for payment ${payment.id}: ${error.message}`);
        return { payment, outcome: 'error' };
      }
      throw error;
    }
  }

  async createCharge(createChargeDto: CreateChargeDto): Promise<{
    paymentId: string;
    status: string;
    amount: number;
    currency: string;
    paymentMethod: string;
    authorizeUri?: string;
    qrCodeUrl?: string;
    qrCodeImage?: string;
    expiresAt?: Date;
    failureCode?: string | null;
  }> {
    const {
      orderId,
      paymentMethod: rawPaymentMethod,
      currency,
      cardToken,
      cardSecurityCode,
      savedPaymentMethodId,
      customerId,
      guestPayToken,
      saveCard,
    } = createChargeDto;
    const paymentMethod = normalizeCheckoutPaymentMethod(rawPaymentMethod);

    const order = await this.assertCanPayForOrder(orderId, customerId, guestPayToken);

    // Eligibility gate (all methods, including COD) — unpaid-switch Backend DD.
    const latestPayment = await this.paymentRepository.findOne({
      where: { orderId },
      order: { createdAt: 'DESC' },
    });
    this.assertOrderPayableForCreate(order, latestPayment);

    // Short FOR UPDATE: re-check → local supersede → insert payment (Beam HTTP is outside).
    type CreateChargeResult = {
      paymentId: string;
      status: string;
      amount: number;
      currency: string;
      paymentMethod: string;
      authorizeUri?: string;
      qrCodeUrl?: string;
      qrCodeImage?: string;
      expiresAt?: Date;
      failureCode?: string | null;
      paidImmediately?: { order: Order; payment: Payment; chargeId: string };
    };

    type PreparedBeamCharge = {
      payment: Payment;
      order: Order;
      orderAmount: number;
      orderPaymentMethod: PaymentMethod;
      localQrExpiresAt: Date | null;
    };

    if (isNonOmiseCheckoutPaymentMethod(paymentMethod)) {
      const result = await this.paymentRepository.manager.transaction(
        async (manager): Promise<CreateChargeResult> => {
          const lockedOrder = await manager.findOne(Order, {
            where: { id: orderId },
            lock: { mode: 'pessimistic_write' },
          });
          if (!lockedOrder) {
            throw new BadRequestException({
              code: 'ORDER_NOT_FOUND',
              message: 'Order not found',
            });
          }

          await this.loadOrderItemsIfNeeded(lockedOrder, manager);

          const latestUnderLock = await manager.findOne(Payment, {
            where: { orderId },
            order: { createdAt: 'DESC' },
          });
          this.assertOrderPayableForCreate(lockedOrder, latestUnderLock);

          await this.supersedePendingPaymentsForOrder(orderId, manager);

          const orderAmount = Number(lockedOrder.total);
          if (!Number.isFinite(orderAmount) || orderAmount < 0) {
            throw new BadRequestException({
              code: 'INVALID_ORDER_TOTAL',
              message: 'Order total is invalid',
            });
          }

          const previousPaymentMethod = lockedOrder.paymentMethod;
          const orderPaymentMethod = this.toOrderPaymentMethod(paymentMethod);

          if (paymentMethod === 'bank_transfer') {
            await this.assertBankTransferConfigured();
          }

          const payment = manager.create(Payment, {
            orderId,
            amount: orderAmount,
            currency,
            paymentMethod: orderPaymentMethod,
            status: 'pending',
            omiseChargeId: null,
          });
          await manager.save(payment);

          lockedOrder.paymentMethod = orderPaymentMethod;
          lockedOrder.paymentReference = null;
          await manager.save(lockedOrder);
          await this.appendPaymentMethodChangedIfNeeded(
            manager,
            lockedOrder,
            previousPaymentMethod,
            orderPaymentMethod,
          );

          return {
            paymentId: payment.id,
            status: 'pending',
            amount: orderAmount,
            currency,
            paymentMethod,
          };
        },
      );

      return result;
    }

    if (!this.beamService.hasCredentials()) {
      throw new BadRequestException({
        code: 'BEAM_NOT_CONFIGURED',
        message: 'Payment provider is not configured',
      });
    }

    const prepared = await this.paymentRepository.manager.transaction(
      async (manager): Promise<PreparedBeamCharge> => {
        const lockedOrder = await manager.findOne(Order, {
          where: { id: orderId },
          lock: { mode: 'pessimistic_write' },
        });
        if (!lockedOrder) {
          throw new BadRequestException({
            code: 'ORDER_NOT_FOUND',
            message: 'Order not found',
          });
        }

        await this.loadOrderItemsIfNeeded(lockedOrder, manager);

        const latestUnderLock = await manager.findOne(Payment, {
          where: { orderId },
          order: { createdAt: 'DESC' },
        });
        this.assertOrderPayableForCreate(lockedOrder, latestUnderLock);

        const orderAmount = Number(lockedOrder.total);
        if (!Number.isFinite(orderAmount) || orderAmount < 0) {
          throw new BadRequestException({
            code: 'INVALID_ORDER_TOTAL',
            message: 'Order total is invalid',
          });
        }
        if (Math.round(orderAmount * 100) === 0) {
          throw new BadRequestException({
            code: 'ZERO_AMOUNT_NOT_CHARGEABLE',
            message: 'Order total is zero and cannot be charged via online payment',
          });
        }

        const previousPaymentMethod = lockedOrder.paymentMethod;
        const orderPaymentMethod = this.toOrderPaymentMethod(paymentMethod);
        const localQrExpiresAt = paymentMethod === 'promptpay' ? this.computeQrExpiresAt() : null;

        const reusable =
          latestUnderLock &&
          latestUnderLock.status === 'pending' &&
          latestUnderLock.psp === 'beam' &&
          !latestUnderLock.pspChargeId &&
          latestUnderLock.paymentMethod === orderPaymentMethod
            ? latestUnderLock
            : null;

        let payment: Payment;
        if (reusable) {
          payment = reusable;
          payment.failureCode = null;
          payment.saveCardPayload =
            paymentMethod === 'credit_card' && !savedPaymentMethodId
              ? this.serializeSaveCardPayload(saveCard, customerId)
              : null;
          if (paymentMethod === 'promptpay' && !payment.expiresAt) {
            payment.expiresAt = localQrExpiresAt;
          }
          await manager.save(payment);
        } else {
          await this.supersedePendingPaymentsForOrder(orderId, manager);

          payment = manager.create(Payment, {
            orderId,
            amount: orderAmount,
            currency,
            paymentMethod: orderPaymentMethod,
            status: 'pending',
            psp: 'beam',
            pspChargeId: null,
            failureCode: null,
            saveCardPayload:
              paymentMethod === 'credit_card' && !savedPaymentMethodId
                ? this.serializeSaveCardPayload(saveCard, customerId)
                : null,
            expiresAt: localQrExpiresAt,
          });
          await manager.save(payment);
        }

        lockedOrder.paymentMethod = orderPaymentMethod;
        if (!reusable) {
          lockedOrder.paymentReference = null;
        }
        await manager.save(lockedOrder);
        await this.appendPaymentMethodChangedIfNeeded(
          manager,
          lockedOrder,
          previousPaymentMethod,
          orderPaymentMethod,
        );

        return {
          payment,
          order: lockedOrder,
          orderAmount,
          orderPaymentMethod,
          localQrExpiresAt,
        };
      },
    );

    const { payment, order: lockedOrder, orderAmount, localQrExpiresAt } = prepared;
    const amountSatang = Math.round(orderAmount * 100);

    const chargeBody: BeamCreateChargeBody = {
      amount: amountSatang,
      currency: 'THB',
      referenceId: payment.id,
      returnUrl: this.applyPaymentReturnUri(payment.id),
      skip3dsFlow: false,
      paymentMethod: { paymentMethodType: 'QR_PROMPT_PAY' },
    };

    if (paymentMethod === 'promptpay') {
      chargeBody.paymentMethod = {
        paymentMethodType: 'QR_PROMPT_PAY',
        qrPromptPay: {
          expiryTime: (localQrExpiresAt ?? this.computeQrExpiresAt()).toISOString(),
        },
      };
    } else if (paymentMethod === 'credit_card') {
      let cardTokenId = cardToken;
      if (savedPaymentMethodId) {
        if (!customerId) {
          throw new BadRequestException({
            code: 'CUSTOMER_REQUIRED',
            message: 'Customer ID required for saved payment method',
          });
        }
        if (!cardSecurityCode?.trim()) {
          throw new BadRequestException({
            code: 'CARD_SECURITY_CODE_REQUIRED',
            message: 'Credit card payments require a security code',
          });
        }
        const saved = await this.savedPaymentMethodRepository.findOne({
          where: { id: savedPaymentMethodId, customerId },
        });
        if (!saved) {
          throw new BadRequestException({
            code: 'PAYMENT_METHOD_NOT_FOUND',
            message: 'Saved payment method not found',
          });
        }
        if (!saved.panEnc || !saved.cardholderNameEnc || !saved.expiryEnc) {
          throw new BadRequestException({
            code: 'SAVED_CARD_UNAVAILABLE',
            message: 'This saved card cannot be used. Please add the card again.',
          });
        }
        const decrypted = this.usersService.decryptSavedCardForCharge(saved);
        const token = await this.beamService.createCardToken({
          pan: decrypted.pan,
          expiryMonth: decrypted.expiryMonth,
          expiryYear: toBeamExpiryYearYy(decrypted.expiryYear),
          cardHolderName: decrypted.cardholderName,
        });
        cardTokenId = token.id;
      }

      if (!cardTokenId) {
        throw new BadRequestException({
          code: 'CARD_TOKEN_REQUIRED',
          message: 'Credit card payments require a card token or saved payment method',
        });
      }
      if (!cardSecurityCode?.trim()) {
        throw new BadRequestException({
          code: 'CARD_SECURITY_CODE_REQUIRED',
          message: 'Credit card payments require a security code',
        });
      }

      chargeBody.paymentMethod = {
        paymentMethodType: 'CARD_TOKEN',
        cardToken: { cardTokenId, securityCode: cardSecurityCode.trim() },
      };
    } else if (paymentMethod === 'truemoney') {
      chargeBody.paymentMethod = { paymentMethodType: 'TRUE_MONEY', trueMoney: {} };
    } else if (paymentMethod === 'shopeepay') {
      chargeBody.paymentMethod = { paymentMethodType: 'SHOPEE_PAY', shopeePay: {} };
    }

    const charge = await this.beamService.createCharge(chargeBody, {
      idempotencyKey: payment.id,
    });

    const actionRequired = this.resolveActionRequired(charge);
    let authorizeUri: string | null = null;
    let qrCodeImage: string | null = null;
    let qrCodeUrl: string | null = null;
    let expiresAt: Date | null = localQrExpiresAt ?? payment.expiresAt;
    const chargeStatus = (charge.status ?? '').toUpperCase();

    if (actionRequired === 'REDIRECT') {
      authorizeUri = charge.redirect?.redirectUrl?.trim() || null;
      if (!authorizeUri) {
        throw new BadRequestException({
          code: 'BEAM_ACTION_REQUIRED_INVALID',
          message: 'Payment provider required a redirect but did not return a URL',
        });
      }
    } else if (actionRequired === 'ENCODED_IMAGE') {
      qrCodeImage = charge.encodedImage?.imageBase64Encoded?.trim() || null;
      if (!qrCodeImage) {
        throw new BadRequestException({
          code: 'BEAM_ACTION_REQUIRED_INVALID',
          message: 'Payment provider required a QR image but did not return one',
        });
      }
      const beamExpiry = this.parseBeamExpiry(charge.encodedImage?.expiry);
      expiresAt = beamExpiry ?? localQrExpiresAt;
      const rawData = charge.encodedImage?.rawData?.trim();
      if (rawData) {
        qrCodeUrl = rawData;
      }
    }

    payment.psp = 'beam';
    payment.pspChargeId = charge.chargeId;
    payment.status = chargeStatus === 'FAILED' ? 'failed' : 'pending';
    payment.failureCode = chargeStatus === 'FAILED' ? charge.failureCode?.trim() || null : null;
    if (payment.status === 'failed') {
      payment.saveCardPayload = null;
    }
    payment.authorizeUri = authorizeUri;
    payment.qrCodeImage = qrCodeImage;
    payment.qrCodeUrl = qrCodeUrl;
    payment.expiresAt = expiresAt;
    await this.paymentRepository.save(payment);

    lockedOrder.paymentReference = charge.chargeId;
    await this.orderRepository.save(lockedOrder);

    if (payment.status === 'failed') {
      await this.paymentEventsService.publishPaymentStatusUpdated(payment);
      this.vendorWebhooksService
        .dispatchOrderEvent(lockedOrder.id, 'order.payment_failed')
        .catch(() => {});
    }

    const result: CreateChargeResult = {
      paymentId: payment.id,
      status: payment.status,
      amount: orderAmount,
      currency,
      paymentMethod,
      authorizeUri: authorizeUri ?? undefined,
      qrCodeUrl: qrCodeUrl ?? undefined,
      qrCodeImage: qrCodeImage ?? undefined,
      expiresAt: expiresAt ?? undefined,
      failureCode: payment.failureCode,
    };

    // Only fulfill on create when Beam already reports SUCCEEDED (docs: 201 ≠ paid).
    if (chargeStatus === 'SUCCEEDED') {
      result.status = 'paid';
      await this.markOrderPaid(lockedOrder, payment, charge.chargeId);
    }

    return {
      paymentId: result.paymentId,
      status: result.status,
      amount: result.amount,
      currency: result.currency,
      paymentMethod: result.paymentMethod,
      authorizeUri: result.authorizeUri,
      qrCodeUrl: result.qrCodeUrl,
      qrCodeImage: result.qrCodeImage,
      expiresAt: result.expiresAt,
      failureCode: result.failureCode,
    };
  }

  verifyBeamWebhookSignature(rawBody: Buffer, signature: string | undefined): boolean {
    const secret = this.configService.get<string>('beam.webhookSecret') ?? '';
    if (!secret) {
      this.logger.warn('BEAM_WEBHOOK_SECRET not set — rejecting webhook');
      return false;
    }
    return verifyBeamWebhookSignature(rawBody, signature, secret);
  }

  async handleBeamWebhook(payload: Record<string, unknown>, eventType?: string): Promise<void> {
    if (eventType && eventType !== 'charge.succeeded' && eventType !== 'charge.failed') {
      this.logger.log(`Ignoring Beam webhook event=${eventType}`);
      return;
    }

    const chargeId = this.extractBeamChargeId(payload);
    if (!chargeId) {
      this.logger.warn('Beam webhook without chargeId — ignoring');
      return;
    }

    // Prefer psp=beam rows; fall back to order.paymentReference.
    let payment = await this.paymentRepository.findOne({
      where: { pspChargeId: chargeId, psp: 'beam' },
      order: { createdAt: 'DESC' },
    });
    let order: Order | null = null;
    if (payment) {
      order = await this.orderRepository.findOne({ where: { id: payment.orderId } });
    } else {
      order = await this.orderRepository.findOne({ where: { paymentReference: chargeId } });
      if (order) {
        payment = await this.paymentRepository.findOne({
          where: { orderId: order.id, pspChargeId: chargeId },
          order: { createdAt: 'DESC' },
        });
        if (!payment) {
          payment = await this.paymentRepository.findOne({
            where: { orderId: order.id },
            order: { createdAt: 'DESC' },
          });
        }
      }
    }
    if (!order || !payment) {
      this.logger.warn(`No order/payment for Beam charge ${chargeId}`);
      throw new BeamWebhookRetryableError(`No order/payment for Beam charge ${chargeId}`);
    }

    // Superseded / manual-rail check runs before the already-paid short-circuit so a
    // second Beam charge that already paid the order still logs the abandoned success.
    if (this.isSupersededOrManualRailBeamCharge(order, payment, chargeId)) {
      await this.logSupersededBeamSuccessIfNeeded(order, payment, chargeId);
      return;
    }

    if (order.status === OrderStatus.PAID || payment.status === 'paid') {
      await this.vaultPendingSavedCard(order, payment);
      this.logger.log(`Order ${order.id} already paid — ignoring duplicate Beam webhook`);
      return;
    }
    if (order.status === OrderStatus.CANCELLED || order.status === OrderStatus.REFUNDED) {
      this.logger.log(`Order ${order.id} is ${order.status} — ignoring Beam webhook`);
      return;
    }

    await this.applyBeamChargeOutcome(order, payment, chargeId);
  }

  /**
   * A failed Beam row whose charge id is no longer order.paymentReference is superseded.
   * COD / bank_transfer orders must never be moved to paid by an older Beam charge.
   */
  private isSupersededOrManualRailBeamCharge(
    order: Order,
    payment: Payment,
    chargeId: string,
  ): boolean {
    if (MANUAL_RAIL_PAYMENT_METHODS.has(order.paymentMethod)) {
      return true;
    }
    return payment.status === 'failed' && order.paymentReference !== chargeId;
  }

  /**
   * Current means paymentReference matches this charge, or this payment is the latest
   * non-failed Beam row and the order method still matches that payment.
   */
  private async isCurrentBeamCharge(
    order: Order,
    payment: Payment,
    chargeId: string,
    manager?: EntityManager,
  ): Promise<boolean> {
    if (MANUAL_RAIL_PAYMENT_METHODS.has(order.paymentMethod)) {
      return false;
    }
    if (order.paymentReference === chargeId) {
      return true;
    }
    const latestNonFailed = manager
      ? await manager.findOne(Payment, {
          where: {
            orderId: order.id,
            psp: 'beam',
            status: Not('failed'),
          },
          order: { createdAt: 'DESC' },
        })
      : await this.paymentRepository.findOne({
          where: {
            orderId: order.id,
            psp: 'beam',
            status: Not('failed'),
          },
          order: { createdAt: 'DESC' },
        });
    return (
      !!latestNonFailed &&
      latestNonFailed.id === payment.id &&
      order.paymentMethod === payment.paymentMethod
    );
  }

  /** Best-effort GET + structured log for ops; never marks paid or retries the webhook. */
  private async logSupersededBeamSuccessIfNeeded(
    order: Order,
    payment: Payment,
    chargeId: string,
  ): Promise<void> {
    try {
      const apiCharge = await this.beamService.getCharge(chargeId);
      if ((apiCharge?.status ?? '').toUpperCase() !== 'SUCCEEDED') {
        return;
      }
      this.logger.warn(
        JSON.stringify({
          event: 'beam_superseded_charge_succeeded',
          orderId: order.id,
          paymentId: payment.id,
          chargeId,
          amount: typeof apiCharge.amount === 'number' ? apiCharge.amount : null,
        }),
      );
    } catch (error) {
      this.logger.warn(
        `Failed to GET superseded Beam charge ${chargeId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  /**
   * GET Beam charge and apply SUCCEEDED / FAILED to local payment + order.
   * Shared by webhook handler, reconcile-on-read, and stale unpaid cancel.
   * Throws BeamWebhookRetryableError when GET is unavailable so webhooks can 503.
   * Callers may ignore the return value; reconcile uses it to decide QR expiry.
   */
  private async applyBeamChargeOutcome(
    order: Order,
    payment: Payment,
    chargeId: string,
  ): Promise<'succeeded' | 'failed' | 'open' | 'ignored'> {
    let apiCharge: BeamCharge;
    try {
      apiCharge = await this.beamService.getCharge(chargeId);
    } catch (error) {
      this.logger.error(`Failed to re-fetch Beam charge ${chargeId}: ${error}`);
      throw new BeamWebhookRetryableError(`Failed to re-fetch Beam charge ${chargeId}`);
    }

    if (!apiCharge) {
      this.logger.warn(`Beam GET charge ${chargeId} returned no payload`);
      throw new BeamWebhookRetryableError(`Beam GET charge ${chargeId} returned no payload`);
    }

    const chargeStatus = (apiCharge.status ?? '').toUpperCase();

    if (chargeStatus === 'SUCCEEDED') {
      const expectedSatang = Math.round(Number(order.total) * 100);
      const apiAmount = apiCharge.amount;
      if (
        typeof apiAmount !== 'number' ||
        !Number.isFinite(apiAmount) ||
        apiAmount !== expectedSatang
      ) {
        this.logger.warn(
          JSON.stringify({
            event: 'payment_amount_mismatch',
            orderId: order.id,
            paymentId: payment.id,
            beamChargeId: chargeId,
            expectedSatang,
            beamAmountSatang: apiAmount ?? null,
          }),
        );
        // Amount mismatch stays unpaid and is not treated as "still open" for expiry.
        return 'ignored';
      }
      if (!(await this.isCurrentBeamCharge(order, payment, chargeId))) {
        this.logger.warn(
          JSON.stringify({
            event: 'beam_superseded_charge_succeeded',
            orderId: order.id,
            paymentId: payment.id,
            chargeId,
            amount: apiAmount,
          }),
        );
        return 'ignored';
      }
      // Late success is allowed while order is still PENDING_PAYMENT even if this
      // payment row was locally expired/failed (Beam docs: charge can succeed late),
      // but only when this charge is still the order's current payment.
      await this.markOrderPaid(order, payment, chargeId);
      return 'succeeded';
    }

    if (chargeStatus === 'FAILED') {
      // Duplicate / already-terminal paid is handled by callers; ignore non-pending retries.
      if (payment.status !== 'pending' && payment.status !== 'failed') {
        return 'ignored';
      }
      await this.paymentRepository.manager.transaction(async (manager) => {
        payment.status = 'failed';
        payment.failureCode = apiCharge.failureCode?.trim() || payment.failureCode || null;
        payment.saveCardPayload = null;
        await manager.save(payment);

        if (order.paymentReference === chargeId) {
          order.paymentReference = null;
          await manager.save(order);
        }
      });
      await this.paymentEventsService.publishPaymentStatusUpdated(payment);
      this.vendorWebhooksService
        .dispatchOrderEvent(order.id, 'order.payment_failed')
        .catch(() => {});
      this.logger.log(
        `Payment ${payment.id} failed code=${payment.failureCode ?? 'none'}; order ${order.id} left PENDING_PAYMENT for retry`,
      );
      return 'failed';
    }

    return 'open';
  }

  private extractBeamChargeId(payload: Record<string, unknown>): string | null {
    const candidates: unknown[] = [payload.chargeId];
    const data = payload.data as Record<string, unknown> | undefined;
    const charge = payload.charge as Record<string, unknown> | undefined;
    candidates.push(data?.chargeId, charge?.chargeId);
    for (const value of candidates) {
      if (typeof value === 'string' && value.trim()) {
        return value.trim();
      }
    }
    return null;
  }

  private async markOrderPaid(order: Order, payment: Payment, chargeId: string): Promise<void> {
    const saveCardPayload = this.parseSaveCardPayload(payment.saveCardPayload);
    let didMarkPaid = false;

    await this.paymentRepository.manager.transaction(async (trx) => {
      const lockedOrder = await trx.findOne(Order, {
        where: { id: order.id },
        lock: { mode: 'pessimistic_write' },
      });
      const lockedPayment = await trx.findOne(Payment, {
        where: { id: payment.id },
        lock: { mode: 'pessimistic_write' },
      });

      if (!lockedOrder || !lockedPayment) {
        return;
      }
      if (lockedOrder.status !== OrderStatus.PENDING_PAYMENT) {
        return;
      }
      if (lockedOrder.paymentMethod !== lockedPayment.paymentMethod) {
        return;
      }
      if (!(await this.isCurrentBeamCharge(lockedOrder, lockedPayment, chargeId, trx))) {
        return;
      }

      await this.loadOrderItemsIfNeeded(lockedOrder, trx);

      const nextStatus = deriveOrderStatusFromFulfillment(
        OrderStatus.PAID,
        (lockedOrder.items ?? []).map((item) => item.fulfillmentStatus),
      );

      lockedPayment.status = 'paid';
      lockedPayment.failureCode = null;
      await trx.save(lockedPayment);

      lockedOrder.status = nextStatus;
      lockedOrder.paymentReference = chargeId;
      lockedOrder.paidAt = new Date();
      await trx.save(lockedOrder);

      await trx.save(
        OrderStatusHistory,
        trx.create(OrderStatusHistory, {
          orderId: lockedOrder.id,
          status: nextStatus,
          changedBy: null,
          notes: `Beam charge ${chargeId} succeeded`,
        }),
      );

      order.status = nextStatus;
      order.paymentReference = chargeId;
      order.paidAt = lockedOrder.paidAt;
      order.items = lockedOrder.items;
      payment.status = 'paid';
      payment.failureCode = null;
      didMarkPaid = true;
    });

    if (!didMarkPaid) {
      return;
    }

    await this.vaultPendingSavedCard(order, payment, saveCardPayload);

    await this.paymentEventsService.publishPaymentStatusUpdated(payment);
    await this.notificationsService.notifyOrderPaid(order);
    this.vendorWebhooksService.dispatchOrderEvent(order.id, 'order.paid').catch(() => {});
    this.publishOrderPaidActivity(order).catch(() => {});
  }

  /** Stores the checkbox card after the charge is paid, then clears the pending payload. */
  private async vaultPendingSavedCard(
    order: Order,
    payment: Payment,
    alreadyParsed?: SaveCardPayload | null,
  ): Promise<void> {
    const saveCardPayload =
      alreadyParsed !== undefined
        ? alreadyParsed
        : this.parseSaveCardPayload(payment.saveCardPayload);
    if (!saveCardPayload) {
      return;
    }

    const customerId = saveCardPayload.customerId || order.customerId;
    if (!customerId) {
      this.logger.warn(`Skip save card for payment ${payment.id}: paid order has no customer`);
      return;
    }

    try {
      await this.usersService.persistEncryptedPaymentMethod(customerId, {
        cardholderNameEnc: saveCardPayload.cardholderNameEnc,
        panEnc: saveCardPayload.panEnc,
        expiryEnc: saveCardPayload.expiryEnc,
        lastFour: saveCardPayload.lastFour,
        brand: saveCardPayload.brand,
        expiryMonth: saveCardPayload.expiryMonth,
        expiryYear: saveCardPayload.expiryYear,
        isDefault: saveCardPayload.isDefault ?? true,
      });
    } catch (error) {
      const response = error instanceof ConflictException ? error.getResponse() : undefined;
      const code =
        response && typeof response === 'object' && 'code' in response
          ? (response as { code?: string }).code
          : undefined;
      if (code !== 'PAYMENT_METHOD_ALREADY_EXISTS') {
        this.logger.warn(
          `Failed to save card after paid payment ${payment.id}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
        return;
      }
    }

    payment.saveCardPayload = null;
    await this.paymentRepository.save(payment);
  }

  private async appendPaymentMethodChangedIfNeeded(
    manager: EntityManager,
    order: Order,
    previousPaymentMethod: PaymentMethod,
    nextPaymentMethod: PaymentMethod,
  ): Promise<void> {
    if (previousPaymentMethod === nextPaymentMethod) {
      return;
    }

    await this.orderAuditLogsService.append(manager, {
      orderId: order.id,
      eventType: OrderAuditEventType.PAYMENT_METHOD_CHANGED,
      actorType: OrderAuditActorType.customer,
      actorId: order.customerId,
      actorLabel: await this.orderAuditLogsService.resolveCustomerActorLabel(manager, order),
      details: {
        previousPaymentMethod,
        newPaymentMethod: nextPaymentMethod,
      },
    });
  }

  /**
   * Platform-admin confirmation for Direct Bank Transfer.
   * Updates Payment + Order (unlike vendor mark-paid which only flips order status).
   */
  async confirmBankTransferPaid(
    orderId: string,
    adminUserId: string,
    note?: string,
  ): Promise<Order> {
    const order = await this.orderRepository.findOne({
      where: { id: orderId },
      relations: ['items', 'shippingAddress', 'storeShippings', 'customer'],
    });
    if (!order) {
      throw new NotFoundException({
        code: 'ORDER_NOT_FOUND',
        message: 'Order not found',
      });
    }

    if (order.paymentMethod !== PaymentMethod.BANK_TRANSFER) {
      throw new BadRequestException({
        code: 'NOT_BANK_TRANSFER',
        message: 'Order is not a bank transfer payment',
      });
    }

    if (order.status !== OrderStatus.PENDING_PAYMENT) {
      throw new BadRequestException({
        code: 'INVALID_ORDER_STATUS',
        message: 'Only pending payment bank transfer orders can be confirmed',
      });
    }

    const payment = await this.paymentRepository.findOne({
      where: { orderId },
      order: { createdAt: 'DESC' },
    });
    if (!payment || payment.status === 'paid') {
      throw new BadRequestException({
        code: 'PAYMENT_NOT_CONFIRMABLE',
        message: 'No pending bank transfer payment to confirm',
      });
    }
    if (payment.paymentMethod !== PaymentMethod.BANK_TRANSFER) {
      throw new BadRequestException({
        code: 'NOT_BANK_TRANSFER',
        message: 'Latest payment is not bank transfer',
      });
    }

    await this.loadOrderItemsIfNeeded(order);

    const nextStatus = deriveOrderStatusFromFulfillment(
      OrderStatus.PAID,
      (order.items ?? []).map((item) => item.fulfillmentStatus),
    );

    const reference = `bank_transfer:${adminUserId}`;
    const historyNote = note?.trim()
      ? `Admin confirmed bank transfer: ${note.trim()}`
      : 'Admin confirmed bank transfer paid';

    await this.paymentRepository.manager.transaction(async (trx) => {
      payment.status = 'paid';
      await trx.save(payment);

      order.status = nextStatus;
      order.paymentReference = reference;
      order.paidAt = order.paidAt ?? new Date();
      await trx.save(order);

      await trx.save(
        OrderStatusHistory,
        trx.create(OrderStatusHistory, {
          orderId: order.id,
          status: nextStatus,
          changedBy: adminUserId,
          notes: historyNote,
        }),
      );

      await this.orderAuditLogsService.append(trx, {
        orderId: order.id,
        eventType: OrderAuditEventType.PAYMENT_APPROVED,
        actorType: OrderAuditActorType.admin,
        actorId: adminUserId,
        actorLabel: VENDOR_ADMIN_ACTOR_LABEL,
        details: {
          approvalMethod: MANUAL_BANK_TRANSFER_APPROVAL,
          note: note?.trim() || null,
        },
      });
    });

    await this.paymentEventsService.publishPaymentStatusUpdated(payment);
    await this.notificationsService.notifyOrderPaid(order);
    this.vendorWebhooksService.dispatchOrderEvent(order.id, 'order.paid').catch(() => {});
    this.publishBankTransferActivity(order).catch(() => {});

    return order;
  }

  /**
   * Super-admin manual override for orders paid outside the website.
   * Updates the latest unpaid Payment (or inserts a paid row if missing) and marks the Order paid.
   */
  async adminMarkOrderPaidManual(
    orderId: string,
    adminUserId: string,
    note: string,
    externalReference?: string | null,
  ): Promise<Order> {
    const trimmedNote = note.trim();
    if (!trimmedNote) {
      throw new BadRequestException({
        code: 'INVALID_NOTE',
        message: 'A reason/note is required when manually marking an order paid',
      });
    }
    const trimmedRef = externalReference?.trim() || null;

    let savedPayment: Payment | null = null;
    let updatedOrder: Order | null = null;

    await this.paymentRepository.manager.transaction(async (trx) => {
      const lockedOrder = await trx.findOne(Order, {
        where: { id: orderId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!lockedOrder) {
        throw new NotFoundException({
          code: 'ORDER_NOT_FOUND',
          message: 'Order not found',
        });
      }

      if (lockedOrder.status !== OrderStatus.PENDING_PAYMENT) {
        throw new BadRequestException({
          code: 'INVALID_ORDER_STATUS',
          message: 'Only pending payment orders can be manually marked paid',
        });
      }

      const existingPayment = await trx.findOne(Payment, {
        where: { orderId },
        order: { createdAt: 'DESC' },
        lock: { mode: 'pessimistic_write' },
      });
      if (existingPayment && existingPayment.status === 'paid') {
        throw new BadRequestException({
          code: 'PAYMENT_NOT_CONFIRMABLE',
          message: 'Order payment is already paid',
        });
      }

      if (existingPayment) {
        existingPayment.status = 'paid';
        existingPayment.failureCode = null;
        savedPayment = await trx.save(existingPayment);
      } else {
        const createdPayment = trx.create(Payment, {
          orderId: lockedOrder.id,
          amount: Number(lockedOrder.total),
          currency: 'THB',
          paymentMethod: lockedOrder.paymentMethod,
          status: 'paid',
          psp: null,
          pspChargeId: null,
          failureCode: null,
        });
        savedPayment = await trx.save(Payment, createdPayment);
      }

      await this.loadOrderItemsIfNeeded(lockedOrder, trx);

      const nextStatus = deriveOrderStatusFromFulfillment(
        OrderStatus.PAID,
        (lockedOrder.items ?? []).map((item) => item.fulfillmentStatus),
      );

      lockedOrder.status = nextStatus;
      lockedOrder.paymentReference = `manual_admin:${adminUserId}`;
      lockedOrder.paidAt = lockedOrder.paidAt ?? new Date();
      await trx.save(lockedOrder);

      const historyNote = trimmedRef
        ? `Admin manually marked order paid (outside payment): ${trimmedNote} [ref: ${trimmedRef}]`
        : `Admin manually marked order paid (outside payment): ${trimmedNote}`;

      await trx.save(
        OrderStatusHistory,
        trx.create(OrderStatusHistory, {
          orderId: lockedOrder.id,
          status: nextStatus,
          changedBy: adminUserId,
          notes: historyNote,
        }),
      );

      await this.orderAuditLogsService.append(trx, {
        orderId: lockedOrder.id,
        eventType: OrderAuditEventType.PAYMENT_APPROVED,
        actorType: OrderAuditActorType.admin,
        actorId: adminUserId,
        actorLabel: VENDOR_ADMIN_ACTOR_LABEL,
        details: {
          approvalMethod: MANUAL_ADMIN_PAYMENT_OVERRIDE_APPROVAL,
          note: trimmedNote,
          paymentMethod: lockedOrder.paymentMethod,
        },
      });

      updatedOrder = lockedOrder;
    });

    const fullOrder =
      (await this.orderRepository.findOne({
        where: { id: orderId },
        relations: ['items', 'shippingAddress', 'storeShippings', 'customer'],
      })) ?? updatedOrder!;

    if (savedPayment) {
      await this.paymentEventsService.publishPaymentStatusUpdated(savedPayment);
    }
    try {
      await this.notificationsService.notifyOrderPaid(fullOrder);
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'unknown';
      this.logger.warn(
        `Order ${fullOrder.orderNumber} manually marked paid; customer notification failed: ${detail}`,
      );
    }
    this.vendorWebhooksService.dispatchOrderEvent(fullOrder.id, 'order.paid').catch(() => {});
    this.publishOrderPaidActivity(fullOrder).catch(() => {});

    return fullOrder;
  }

  private async resolveOrderOwnerIds(
    order: Order,
  ): Promise<{ storeIds: string[]; ownerIds: string[] }> {
    await this.loadOrderItemsIfNeeded(order);
    const storeIds = [...new Set((order.items ?? []).map((item) => item.storeId).filter(Boolean))];
    if (storeIds.length === 0) {
      return { storeIds, ownerIds: [] };
    }

    const ownerIds: string[] = [];
    for (const storeId of storeIds) {
      try {
        const store = await this.storesService.findOne(storeId);
        if (store.ownerId) {
          ownerIds.push(store.ownerId);
        }
      } catch {
        // best-effort audience resolution
      }
    }
    return { storeIds, ownerIds };
  }

  private async publishOrderPaidActivity(order: Order): Promise<void> {
    const { storeIds, ownerIds } = await this.resolveOrderOwnerIds(order);
    await this.dashboardEventsService.publish({
      kind: DashboardActivityKind.ORDER,
      entityId: order.id,
      storeId: storeIds[0] ?? null,
      userIds: ownerIds,
      roles: ['admin'],
    });
  }

  private async publishBankTransferActivity(order: Order): Promise<void> {
    const { storeIds, ownerIds } = await this.resolveOrderOwnerIds(order);
    await this.dashboardEventsService.publish({
      kind: DashboardActivityKind.BANK_TRANSFER,
      entityId: order.id,
      storeId: storeIds[0] ?? null,
      userIds: ownerIds,
      roles: ['admin'],
    });
  }
}
