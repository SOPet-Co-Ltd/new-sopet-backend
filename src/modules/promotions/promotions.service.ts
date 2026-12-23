import {
  Injectable,
  BadRequestException,
  NotFoundException,
  ForbiddenException,
  Logger,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository, IsNull } from 'typeorm';
import { PaginatedResponse } from '../../common/interfaces';
import {
  buildAdminListPagination,
  normalizeAdminListLimit,
  normalizeAdminListPage,
} from '../../common/utils/admin-list-pagination.util';
import { Promotion, PromotionScope, PromotionType } from '../../database/entities/promotion.entity';
import { Store } from '../../database/entities/store.entity';
import { PromotionUsage } from '../../database/entities/promotion-usage.entity';
import { Product } from '../../database/entities/product.entity';
import { Customer } from '../../database/entities/customer.entity';
import { Order } from '../../database/entities/order.entity';
import { OrderStatus } from '../../database/entities/enums/order.enums';
import {
  CreatePromotionInput,
  MAX_VALIDATE_PROMOTION_LINE_QUANTITY,
  MAX_VALIDATE_PROMOTIONS_TARGETS,
  UpdatePromotionInput,
} from './promotions.inputs';
import { guestPhoneLookupValues, normalizeThaiPhoneToLocal } from '../../common/utils/phone.util';

export type PromotionCustomerIdentity = {
  customerId?: string;
  guestPhone?: string;
};

/** Transient cart line context for BxGy evaluation (Design Doc). */
export type PromotionCartLine = {
  productId: string;
  variantId?: string;
  quantity: number;
  unitPrice: number;
  storeId?: string;
};

/** Request-local memo for newCustomer gate DB lookups (Decision 6). */
export type NewCustomerGateCacheEntry = {
  createdAt: Date | null;
  paidPathCount: number;
};

export type NewCustomerGateCache = Map<string, NewCustomerGateCacheEntry>;

export type ValidateCodeOptions = {
  lines?: PromotionCartLine[];
  mode?: 'preview' | 'apply';
  /** Request-local identity cache; used by validatePromotionsBatch. */
  newCustomerGateCache?: NewCustomerGateCache;
  /** Eligible base for shipping-type promotions (FREE_SHIPPING / *_SHIPPING_DISCOUNT). */
  shippingFee?: number;
  /**
   * Per-store shipping fees for STORE-scope shipping promotions.
   * When present with a storeId, overrides `shippingFee` for that store's shipping types.
   */
  storeShippingFees?: Map<string, number>;
  /** When set, promotion.scope must match or validate fails closed. */
  requiredScope?: PromotionScope;
};

const SHIPPING_PROMOTION_TYPES: ReadonlySet<PromotionType> = new Set([
  PromotionType.FREE_SHIPPING,
  PromotionType.FIXED_SHIPPING_DISCOUNT,
  PromotionType.PERCENTAGE_SHIPPING_DISCOUNT,
]);

export type ValidateCodeResult = {
  promotion: Promotion;
  discountAmount: number;
  freeUnits: number;
  ineligibilityReason: string | null;
};

export type ValidatePromotionsTarget = {
  id?: string;
  code?: string;
};

export type PromotionEligibilityItem = {
  id: string | null;
  code: string;
  name: string | null;
  eligible: boolean;
  ineligibilityReason: string | null;
  discountAmount: number;
  freeUnits: number;
};

export type ValidatePromotionsBatchResult = {
  items: PromotionEligibilityItem[];
};

/** Paid-path statuses for new-customer ORDER_HISTORY gate (ADR / Design Doc). */
const PAID_PATH_ORDER_STATUSES: OrderStatus[] = [
  OrderStatus.PAID,
  OrderStatus.PROCESSING,
  OrderStatus.SHIPPED,
  OrderStatus.DELIVERED,
];

@Injectable()
export class PromotionsService {
  private readonly logger = new Logger(PromotionsService.name);

  constructor(
    @InjectRepository(Promotion)
    private readonly promotionRepository: Repository<Promotion>,
    @InjectRepository(PromotionUsage)
    private readonly promotionUsageRepository: Repository<PromotionUsage>,
    @InjectRepository(Product)
    private readonly productRepository: Repository<Product>,
    @InjectRepository(Customer)
    private readonly customerRepository: Repository<Customer>,
    @InjectRepository(Order)
    private readonly orderRepository: Repository<Order>,
  ) {}

  async findActive(storeId?: string): Promise<Promotion[]> {
    const now = new Date();
    const qb = this.promotionRepository
      .createQueryBuilder('promotion')
      .where('promotion.is_active = true')
      .andWhere('promotion.deleted_at IS NULL')
      .andWhere('(promotion.starts_at IS NULL OR promotion.starts_at <= :now)', { now })
      .andWhere('(promotion.expires_at IS NULL OR promotion.expires_at >= :now)', { now })
      .andWhere('promotion.show_in_promotion_list = true');

    if (storeId) {
      qb.andWhere(
        '(promotion.scope = :platform OR (promotion.scope = :store AND promotion.store_id = :storeId))',
        { platform: PromotionScope.PLATFORM, store: PromotionScope.STORE, storeId },
      );
    } else {
      qb.andWhere('promotion.scope = :platform', { platform: PromotionScope.PLATFORM });
    }

    return qb.orderBy('promotion.priority', 'DESC').getMany();
  }

  async findByStore(
    storeId: string,
    page?: number,
    limit?: number,
  ): Promise<PaginatedResponse<Promotion>> {
    const safePage = normalizeAdminListPage(page);
    const safeLimit = normalizeAdminListLimit(limit);
    const [items, total] = await this.promotionRepository.findAndCount({
      where: { storeId, deletedAt: IsNull() },
      order: { priority: 'DESC', createdAt: 'DESC' },
      skip: (safePage - 1) * safeLimit,
      take: safeLimit,
    });
    return {
      items,
      pagination: buildAdminListPagination(safePage, safeLimit, total),
    };
  }

  async findActiveForStore(storeId: string): Promise<Promotion[]> {
    const now = new Date();

    return this.promotionRepository
      .createQueryBuilder('promotion')
      .where('promotion.is_active = true')
      .andWhere('promotion.deleted_at IS NULL')
      .andWhere('promotion.scope = :store', { store: PromotionScope.STORE })
      .andWhere('promotion.store_id = :storeId', { storeId })
      .andWhere('(promotion.starts_at IS NULL OR promotion.starts_at <= :now)', { now })
      .andWhere('(promotion.expires_at IS NULL OR promotion.expires_at >= :now)', { now })
      .andWhere('promotion.show_in_promotion_list = true')
      .orderBy('promotion.priority', 'DESC')
      .addOrderBy('promotion.created_at', 'DESC')
      .getMany();
  }

  async findPlatform(page?: number, limit?: number): Promise<PaginatedResponse<Promotion>> {
    const safePage = normalizeAdminListPage(page);
    const safeLimit = normalizeAdminListLimit(limit);
    const [items, total] = await this.promotionRepository.findAndCount({
      where: { scope: PromotionScope.PLATFORM, deletedAt: IsNull() },
      order: { priority: 'DESC', createdAt: 'DESC' },
      skip: (safePage - 1) * safeLimit,
      take: safeLimit,
    });
    return {
      items,
      pagination: buildAdminListPagination(safePage, safeLimit, total),
    };
  }

  async findOne(id: string): Promise<Promotion> {
    const promotion = await this.promotionRepository.findOne({
      where: { id, deletedAt: IsNull() },
    });
    if (!promotion) {
      throw new NotFoundException({
        code: 'PROMOTION_NOT_FOUND',
        message: 'Promotion not found',
      });
    }
    return promotion;
  }

  private assertDiscountBounds(type: PromotionType, discountValue: number): void {
    const isPercentage =
      type === PromotionType.PERCENTAGE || type === PromotionType.PERCENTAGE_SHIPPING_DISCOUNT;
    if (isPercentage && discountValue > 100) {
      throw new BadRequestException({
        code: 'INVALID_DISCOUNT_VALUE',
        message: 'เปอร์เซ็นต์ส่วนลดต้องไม่เกิน 100',
      });
    }
  }

  // Neither CreatePromotionInput nor UpdatePromotionInput has a cross-field validator, and
  // validateCode()'s own startsAt/expiresAt checks just treat an inverted range as "never
  // eligible" with no distinct error - a promotion silently never applies with no signal to
  // the admin/vendor who created it. The frontend form has the same check for immediate
  // feedback; this is defense-in-depth for any client that bypasses it.
  private assertValidDateRange(startsAt: Date | null, expiresAt: Date | null): void {
    if (startsAt && expiresAt && expiresAt <= startsAt) {
      throw new BadRequestException({
        code: 'INVALID_PROMOTION_DATE_RANGE',
        message: 'วันสิ้นสุดต้องอยู่หลังวันเริ่มต้น',
      });
    }
  }

  async create(
    input: CreatePromotionInput,
    scope: PromotionScope,
    storeId?: string,
  ): Promise<Promotion> {
    this.assertDiscountBounds(input.type, input.discountValue);
    this.assertValidDateRange(input.startsAt ?? null, input.expiresAt ?? null);
    const conditions = this.parseConditions(input.conditions);
    await this.assertValidConditions(input.type, scope, storeId, conditions);
    const promotion = this.promotionRepository.create({
      code: input.code.toUpperCase(),
      name: input.name,
      description: input.description ?? null,
      type: input.type,
      scope,
      storeId: scope === PromotionScope.STORE ? (storeId ?? null) : null,
      discountValue: input.discountValue,
      minPurchaseAmount: input.minPurchaseAmount ?? null,
      maxDiscountAmount: input.maxDiscountAmount ?? null,
      usageLimit: input.usageLimit ?? null,
      usagePerCustomer: input.usagePerCustomer ?? 1,
      isActive: input.isActive ?? true,
      autoApply: input.autoApply ?? false,
      showInPromotionList: input.showInPromotionList ?? true,
      priority: input.priority ?? 0,
      conditions,
      startsAt: input.startsAt ?? null,
      expiresAt: input.expiresAt ?? null,
    });
    return this.promotionRepository.save(promotion);
  }

  async update(id: string, input: UpdatePromotionInput): Promise<Promotion> {
    const promotion = await this.findOne(id);
    if (input.type !== undefined || input.discountValue !== undefined) {
      this.assertDiscountBounds(
        input.type ?? promotion.type,
        input.discountValue ?? Number(promotion.discountValue),
      );
    }
    if (input.code !== undefined) promotion.code = input.code.toUpperCase();
    if (input.name !== undefined) promotion.name = input.name;
    if (input.description !== undefined) promotion.description = input.description;
    if (input.type !== undefined) promotion.type = input.type;
    if (input.discountValue !== undefined) promotion.discountValue = input.discountValue;
    if (input.minPurchaseAmount !== undefined) {
      promotion.minPurchaseAmount = input.minPurchaseAmount;
    }
    if (input.maxDiscountAmount !== undefined) {
      promotion.maxDiscountAmount = input.maxDiscountAmount;
    }
    if (input.usageLimit !== undefined) promotion.usageLimit = input.usageLimit;
    if (input.usagePerCustomer !== undefined) {
      promotion.usagePerCustomer = input.usagePerCustomer;
    }
    if (input.isActive !== undefined) promotion.isActive = input.isActive;
    if (input.autoApply !== undefined) promotion.autoApply = input.autoApply;
    if (input.showInPromotionList !== undefined) {
      promotion.showInPromotionList = input.showInPromotionList;
    }
    if (input.priority !== undefined) promotion.priority = input.priority;
    if (input.conditions !== undefined) {
      promotion.conditions = this.parseConditions(input.conditions);
    }
    if (input.conditions !== undefined || input.type !== undefined) {
      await this.assertValidConditions(
        input.type ?? promotion.type,
        promotion.scope,
        promotion.storeId,
        promotion.conditions,
      );
    }
    if (input.startsAt !== undefined) promotion.startsAt = input.startsAt;
    if (input.expiresAt !== undefined) promotion.expiresAt = input.expiresAt;
    if (input.startsAt !== undefined || input.expiresAt !== undefined) {
      this.assertValidDateRange(promotion.startsAt, promotion.expiresAt);
    }
    return this.promotionRepository.save(promotion);
  }

  async softDelete(id: string): Promise<void> {
    const promotion = await this.findOne(id);
    await this.promotionRepository.softRemove(promotion);
  }

  async toggle(id: string, isActive: boolean): Promise<Promotion> {
    const promotion = await this.findOne(id);
    promotion.isActive = isActive;
    return this.promotionRepository.save(promotion);
  }

  assertCanManage(promotion: Promotion, scope: PromotionScope, storeId?: string): void {
    if (promotion.scope !== scope) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Cannot manage this promotion',
      });
    }
    if (scope === PromotionScope.STORE && storeId && promotion.storeId !== storeId) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Promotion does not belong to this store',
      });
    }
  }

  private async promotionStoreMismatch(promotion: Promotion): Promise<BadRequestException> {
    let storeName: string | undefined;
    if (promotion.storeId) {
      try {
        const store = await this.promotionRepository.manager
          ?.getRepository(Store)
          .findOne({ where: { id: promotion.storeId }, select: { id: true, name: true } });
        const name = store?.name?.trim();
        if (name) storeName = name;
      } catch {
        storeName = undefined;
      }
    }

    return new BadRequestException({
      code: 'PROMOTION_STORE',
      message: storeName ? `โค้ดนี้ใช้ได้เฉพาะร้าน ${storeName}` : 'โค้ดนี้ใช้กับร้านนี้ไม่ได้',
      details: storeName ? { storeName } : undefined,
    });
  }

  async validateCode(
    code: string,
    subtotal: number,
    storeId?: string,
    customer?: PromotionCustomerIdentity,
    options?: ValidateCodeOptions,
  ): Promise<ValidateCodeResult> {
    const mode = options?.mode ?? 'apply';
    const promotion = await this.findActivePromotionByCode(code);

    if (!promotion) {
      throw new BadRequestException({ code: 'INVALID_PROMOTION', message: 'Invalid promo code' });
    }

    if (options?.requiredScope && promotion.scope !== options.requiredScope) {
      throw new BadRequestException({
        code: 'PROMOTION_SCOPE',
        message: 'Promotion not valid for this lane',
      });
    }

    // Store promotions require an explicit storeId (fail closed for platform-lane misuse).
    if (promotion.scope === PromotionScope.STORE && !storeId) {
      throw await this.promotionStoreMismatch(promotion);
    }

    // Platform promotions cannot be applied in a store lane.
    if (promotion.scope === PromotionScope.PLATFORM && storeId) {
      throw new BadRequestException({
        code: 'PROMOTION_SCOPE',
        message: 'Promotion not valid for this lane',
      });
    }

    const now = new Date();
    if (promotion.startsAt && promotion.startsAt > now) {
      throw new BadRequestException({
        code: 'PROMOTION_NOT_STARTED',
        message: 'Promotion not active yet',
      });
    }
    if (promotion.expiresAt && promotion.expiresAt < now) {
      throw new BadRequestException({ code: 'PROMOTION_EXPIRED', message: 'Promotion expired' });
    }
    if (promotion.usageLimit && promotion.usageCount >= promotion.usageLimit) {
      // Preview/batch: soft so list-time always carries ineligibilityReason (SF-CHK-088).
      if (mode === 'preview') {
        return this.resolveEligibilityFailure(promotion, 'PROMOTION_LIMIT', mode);
      }
      throw new BadRequestException({
        code: 'PROMOTION_LIMIT',
        message: 'Promotion usage limit reached',
      });
    }
    const customerUsageReason = await this.evaluateCustomerUsageLimit(promotion, customer);
    if (customerUsageReason) {
      return this.resolveEligibilityFailure(promotion, customerUsageReason, mode);
    }
    if (promotion.scope === PromotionScope.STORE && storeId && promotion.storeId !== storeId) {
      throw await this.promotionStoreMismatch(promotion);
    }
    const minPurchase = Number(promotion.minPurchaseAmount);
    if (Number.isFinite(minPurchase) && minPurchase > 0) {
      const merchandise = Number(subtotal);
      if (!Number.isFinite(merchandise) || merchandise < minPurchase) {
        const shortfall = minPurchase - (Number.isFinite(merchandise) ? merchandise : 0);
        throw new BadRequestException({
          code: 'PROMOTION_MIN_PURCHASE',
          message: 'ไม่สามารถใช้โค้ดส่วนลดนี้ได้ เนื่องจากยอดสินค้ายังไม่ถึงขั้นต่ำ',
          details: { minPurchaseAmount: minPurchase, shortfall },
        });
      }
    }

    const loggedInReason = this.evaluateLoggedInOnlyGate(promotion, customer);
    if (loggedInReason) {
      return this.resolveEligibilityFailure(promotion, loggedInReason, mode);
    }

    const gateReason = await this.evaluateNewCustomerGates(
      promotion,
      customer,
      now,
      options?.newCustomerGateCache,
    );
    if (gateReason) {
      return this.resolveEligibilityFailure(promotion, gateReason, mode);
    }

    const shippingFee = this.resolveShippingFeeBase(promotion, storeId, options);
    let discountAmount = 0;
    let freeUnits = 0;

    if (promotion.type === PromotionType.PERCENTAGE) {
      discountAmount = (subtotal * Number(promotion.discountValue)) / 100;
    } else if (promotion.type === PromotionType.FIXED_AMOUNT) {
      discountAmount = Number(promotion.discountValue);
    } else if (promotion.type === PromotionType.FREE_SHIPPING) {
      discountAmount = shippingFee;
    } else if (promotion.type === PromotionType.FIXED_SHIPPING_DISCOUNT) {
      discountAmount = Number(promotion.discountValue);
    } else if (promotion.type === PromotionType.PERCENTAGE_SHIPPING_DISCOUNT) {
      discountAmount = (shippingFee * Number(promotion.discountValue)) / 100;
    } else if (promotion.type === PromotionType.BUY_X_GET_Y) {
      const bxgy = this.evaluateBuyXGetY(promotion, options?.lines);
      if (bxgy.kind === 'eligibility') {
        return this.resolveEligibilityFailure(promotion, bxgy.code, mode);
      }
      if (bxgy.kind === 'insufficient') {
        // Preview: soft INSUFFICIENT_QTY. Apply: skip promo (I001c — never hard-throw).
        if (mode === 'preview') {
          return {
            promotion,
            discountAmount: 0,
            freeUnits: 0,
            ineligibilityReason: 'INSUFFICIENT_QTY',
          };
        }
        return {
          promotion,
          discountAmount: 0,
          freeUnits: 0,
          ineligibilityReason: null,
        };
      }
      freeUnits = bxgy.freeUnits;
      discountAmount = bxgy.discountAmount;
    }

    if (promotion.maxDiscountAmount) {
      discountAmount = Math.min(discountAmount, Number(promotion.maxDiscountAmount));
    }
    // Rule C: clamp to eligible base after optional maxDiscountAmount. Shipping-type
    // promotions discount the shipping fee, not the item subtotal - clamp accordingly,
    // or a percentage/fixed shipping discount could otherwise exceed the actual fee.
    const eligibleBase = SHIPPING_PROMOTION_TYPES.has(promotion.type) ? shippingFee : subtotal;
    discountAmount = Math.min(discountAmount, eligibleBase);

    return {
      promotion,
      discountAmount,
      freeUnits,
      ineligibilityReason: null,
    };
  }

  /**
   * Decision 6 batch list-time soft eligibility. Softens structural codes per-item;
   * does not change single validateCode hard matrix. Assumes each target has ≥1 of
   * id|code (ValidationPipe invariant); still guards empty/>20 whole-query.
   */
  async validatePromotionsBatch(
    targets: ValidatePromotionsTarget[],
    subtotal: number,
    storeId?: string,
    customer?: PromotionCustomerIdentity,
    lines?: PromotionCartLine[],
    shippingFee?: number,
  ): Promise<ValidatePromotionsBatchResult> {
    if (targets.length < 1 || targets.length > MAX_VALIDATE_PROMOTIONS_TARGETS) {
      throw new BadRequestException({
        code: 'INVALID_VALIDATE_PROMOTIONS_INPUT',
        message: `promotions must contain between 1 and ${MAX_VALIDATE_PROMOTIONS_TARGETS} targets`,
      });
    }

    const gateCache: NewCustomerGateCache = new Map();
    const items: PromotionEligibilityItem[] = [];

    for (const target of targets) {
      items.push(
        await this.evaluateBatchTarget(
          target,
          subtotal,
          storeId,
          customer,
          lines,
          gateCache,
          shippingFee,
        ),
      );
    }

    return { items };
  }

  private softIneligibleItem(
    partial: {
      id?: string | null;
      code?: string;
      name?: string | null;
    },
    reason: string,
  ): PromotionEligibilityItem {
    return {
      id: partial.id ?? null,
      code: partial.code ?? '',
      name: partial.name ?? null,
      eligible: false,
      ineligibilityReason: reason,
      discountAmount: 0,
      freeUnits: 0,
    };
  }

  private toEligibilityItem(result: ValidateCodeResult): PromotionEligibilityItem {
    // Contract: eligible=false ⇒ non-empty ineligibilityReason (Decision 6 / SF-CHK-088).
    const reason =
      typeof result.ineligibilityReason === 'string' && result.ineligibilityReason.trim().length > 0
        ? result.ineligibilityReason.trim()
        : null;
    if (reason) {
      return {
        id: result.promotion.id,
        code: result.promotion.code,
        name: result.promotion.name,
        eligible: false,
        ineligibilityReason: reason,
        discountAmount: 0,
        freeUnits: 0,
      };
    }
    return {
      id: result.promotion.id,
      code: result.promotion.code,
      name: result.promotion.name,
      eligible: true,
      ineligibilityReason: null,
      discountAmount: result.discountAmount,
      freeUnits: result.freeUnits,
    };
  }

  private async evaluateBatchTarget(
    target: ValidatePromotionsTarget,
    subtotal: number,
    storeId: string | undefined,
    customer: PromotionCustomerIdentity | undefined,
    lines: PromotionCartLine[] | undefined,
    gateCache: NewCustomerGateCache,
    shippingFee?: number,
  ): Promise<PromotionEligibilityItem> {
    const inputCode = typeof target.code === 'string' ? target.code : undefined;
    const inputId =
      typeof target.id === 'string' && target.id.trim().length > 0 ? target.id : undefined;
    let resolved: Promotion | null = null;

    try {
      if (inputId) {
        resolved = await this.promotionRepository.findOne({
          where: { id: inputId, deletedAt: IsNull() },
        });
        if (!resolved) {
          return this.softIneligibleItem({ code: inputCode ?? '' }, 'INVALID_PROMOTION');
        }
        if (inputCode !== undefined && inputCode.length > 0 && resolved.code !== inputCode) {
          return this.softIneligibleItem(
            { id: resolved.id, code: inputCode, name: resolved.name },
            'INVALID_PROMOTION',
          );
        }
        if (!resolved.isActive) {
          return this.softIneligibleItem(
            { id: resolved.id, code: resolved.code, name: resolved.name },
            'INVALID_PROMOTION',
          );
        }
      }

      const codeToValidate = resolved?.code ?? inputCode;
      if (!codeToValidate) {
        return this.softIneligibleItem({ code: '' }, 'INVALID_PROMOTION');
      }

      const result = await this.validateCode(codeToValidate, subtotal, storeId, customer, {
        mode: 'preview',
        lines,
        newCustomerGateCache: gateCache,
        shippingFee,
      });
      return this.toEligibilityItem(result);
    } catch (error) {
      if (error instanceof BadRequestException) {
        const response = error.getResponse();
        const code =
          typeof response === 'object' &&
          response !== null &&
          'code' in response &&
          typeof response.code === 'string'
            ? (response as { code: string }).code
            : 'INVALID_PROMOTION';
        return this.softIneligibleItem(
          {
            id: resolved?.id ?? inputId ?? null,
            code: resolved?.code ?? inputCode ?? '',
            name: resolved?.name ?? null,
          },
          code,
        );
      }
      throw error;
    }
  }

  /**
   * BxGy Rules A–B (discount-only). Foreign productId lines ignored.
   * Sort: unitPrice asc, then line index, then variantId string.
   */
  private evaluateBuyXGetY(
    promotion: Promotion,
    lines: PromotionCartLine[] | undefined,
  ):
    | { kind: 'eligibility'; code: 'MISSING_LINES' }
    | { kind: 'insufficient' }
    | { kind: 'ok'; freeUnits: number; discountAmount: number } {
    if (lines == null) {
      return { kind: 'eligibility', code: 'MISSING_LINES' };
    }

    const conditions = promotion.conditions ?? {};
    const productId = conditions.productId;
    const buyQuantity = conditions.buyQuantity;
    const getQuantity = conditions.getQuantity;

    if (
      typeof productId !== 'string' ||
      productId.trim().length === 0 ||
      typeof buyQuantity !== 'number' ||
      !Number.isInteger(buyQuantity) ||
      buyQuantity < 1 ||
      typeof getQuantity !== 'number' ||
      !Number.isInteger(getQuantity) ||
      getQuantity < 1
    ) {
      throw new BadRequestException({
        code: 'INVALID_BXGY_CONDITIONS',
        message: 'buy_x_get_y requires productId, buyQuantity ≥ 1, and getQuantity ≥ 1',
      });
    }

    const x = buyQuantity;
    const y = getQuantity;

    // Cap before materializing unit slots (defense-in-depth vs public preview abuse).
    let matchingQty = 0;
    for (const line of lines) {
      if (line.productId !== productId) {
        continue;
      }
      matchingQty += Math.max(0, Math.floor(Number(line.quantity)) || 0);
      if (matchingQty > MAX_VALIDATE_PROMOTION_LINE_QUANTITY) {
        throw new BadRequestException({
          code: 'QUANTITY_TOO_LARGE',
          message: `BxGy unit quantity exceeds maximum of ${MAX_VALIDATE_PROMOTION_LINE_QUANTITY}`,
        });
      }
    }

    type UnitSlot = { unitPrice: number; lineIndex: number; variantId: string };
    const units: UnitSlot[] = [];
    for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
      const line = lines[lineIndex];
      if (line.productId !== productId) {
        continue;
      }
      const qty = Math.max(0, Math.floor(Number(line.quantity)) || 0);
      const variantId = line.variantId ?? '';
      for (let u = 0; u < qty; u++) {
        units.push({
          unitPrice: Number(line.unitPrice),
          lineIndex,
          variantId,
        });
      }
    }

    const q = units.length;
    // Rule A: freeUnits = floor(Q / (X + Y)) * Y
    const freeUnits = Math.floor(q / (x + y)) * y;
    if (freeUnits === 0) {
      return { kind: 'insufficient' };
    }

    // Rule B: cheapest freeUnits; stable tie-break (line index, then variantId)
    units.sort((a, b) => {
      if (a.unitPrice !== b.unitPrice) {
        return a.unitPrice - b.unitPrice;
      }
      if (a.lineIndex !== b.lineIndex) {
        return a.lineIndex - b.lineIndex;
      }
      if (a.variantId < b.variantId) {
        return -1;
      }
      if (a.variantId > b.variantId) {
        return 1;
      }
      return 0;
    });

    let discountAmount = 0;
    for (let i = 0; i < freeUnits; i++) {
      discountAmount += units[i].unitPrice;
    }

    return { kind: 'ok', freeUnits, discountAmount };
  }

  private normalizePromotionCodeList(codes?: string | string[]): string[] {
    if (codes === undefined) {
      return [];
    }
    const list = Array.isArray(codes) ? codes : [codes];
    return list.map((raw) => raw.trim().toUpperCase()).filter((code) => code.length > 0);
  }

  private assertNoDuplicatePromotionCodes(codes: string[]): void {
    const seen = new Set<string>();
    for (const code of codes) {
      if (seen.has(code)) {
        throw new BadRequestException({
          code: 'DUPLICATE_PROMOTION',
          message: 'Duplicate promotion code in request',
          promotionCode: code,
        });
      }
      seen.add(code);
    }
  }

  private sortStackEntriesByPriority<T extends { inputIndex: number; promotion: Promotion }>(
    entries: T[],
  ): T[] {
    return [...entries].sort((a, b) => {
      if (b.promotion.priority !== a.promotion.priority) {
        return b.promotion.priority - a.promotion.priority;
      }
      return a.inputIndex - b.inputIndex;
    });
  }

  private partitionItemAndShippingEntries<T extends { promotion: Promotion }>(
    entries: T[],
  ): { item: T[]; shipping: T[] } {
    return {
      item: entries.filter((entry) => !SHIPPING_PROMOTION_TYPES.has(entry.promotion.type)),
      shipping: entries.filter((entry) => SHIPPING_PROMOTION_TYPES.has(entry.promotion.type)),
    };
  }

  private assertPromotionStackLaneLimits(
    entries: Array<{ code: string; promotion: Promotion }>,
  ): void {
    const { item, shipping } = this.partitionItemAndShippingEntries(entries);
    if (item.length > 1) {
      throw new BadRequestException({
        code: 'PROMOTION_STACK_LIMIT',
        message: 'Only one product promotion allowed per lane',
        promotionCode: item[1].code,
      });
    }
    if (shipping.length > 1) {
      throw new BadRequestException({
        code: 'PROMOTION_STACK_LIMIT',
        message: 'Only one shipping promotion allowed per lane',
        promotionCode: shipping[1].code,
      });
    }
  }

  private rethrowWithPromotionCode(error: unknown, promotionCode: string): never {
    if (error instanceof BadRequestException) {
      const response = error.getResponse();
      if (typeof response === 'object' && response !== null) {
        throw new BadRequestException({ ...(response as Record<string, unknown>), promotionCode });
      }
    }
    throw error;
  }

  private async validateCodeForStack(
    code: string,
    subtotal: number,
    storeId: string | undefined,
    customer: PromotionCustomerIdentity | undefined,
    options: ValidateCodeOptions,
  ): Promise<ValidateCodeResult> {
    try {
      return await this.validateCode(code, subtotal, storeId, customer, options);
    } catch (error) {
      this.rethrowWithPromotionCode(error, code);
    }
  }

  private async findActivePromotionByCode(code: string): Promise<Promotion | null> {
    const normalized = code.trim().toUpperCase();
    const exact = await this.promotionRepository.findOne({
      where: { code: normalized, isActive: true, deletedAt: IsNull() },
    });
    if (exact) {
      return exact;
    }

    const builder = this.promotionRepository.createQueryBuilder('promotion');
    if (builder == null) {
      return null;
    }

    return builder
      .where('UPPER(promotion.code) = :code', { code: normalized })
      .andWhere('promotion.is_active = :isActive', { isActive: true })
      .andWhere('promotion.deleted_at IS NULL')
      .getOne();
  }

  private async resolveStackPromotionEntries(
    rawCodes: string[],
    expectedScope: PromotionScope,
    storeSubtotals: Map<string, number>,
  ): Promise<Array<{ code: string; inputIndex: number; promotion: Promotion }>> {
    const entries: Array<{ code: string; inputIndex: number; promotion: Promotion }> = [];
    for (let inputIndex = 0; inputIndex < rawCodes.length; inputIndex += 1) {
      const code = rawCodes[inputIndex];
      const promotion = await this.findActivePromotionByCode(code);
      if (!promotion) {
        throw new BadRequestException({
          code: 'INVALID_PROMOTION',
          message: 'Invalid promo code',
          promotionCode: code,
        });
      }
      if (promotion.scope !== expectedScope) {
        throw new BadRequestException({
          code: 'PROMOTION_SCOPE',
          message: 'Promotion not valid for this lane',
          promotionCode: code,
        });
      }
      if (expectedScope === PromotionScope.STORE) {
        if (!promotion.storeId || !storeSubtotals.has(promotion.storeId)) {
          const mismatch = await this.promotionStoreMismatch(promotion);
          const response = mismatch.getResponse();
          throw new BadRequestException({
            ...(typeof response === 'object' && response !== null ? response : {}),
            promotionCode: code,
          });
        }
      }
      entries.push({ code, inputIndex, promotion });
    }
    return entries;
  }

  buildStoreSubtotalsFromLines(
    lines: PromotionCartLine[] | undefined,
    fallbackSubtotal: number,
  ): Map<string, number> {
    const map = new Map<string, number>();
    if (!lines?.length) {
      return map;
    }
    for (const line of lines) {
      if (!line.storeId) {
        continue;
      }
      const lineSubtotal = line.unitPrice * line.quantity;
      map.set(line.storeId, (map.get(line.storeId) ?? 0) + lineSubtotal);
    }
    if (map.size === 0 && fallbackSubtotal > 0) {
      return map;
    }
    return map;
  }

  async applyStackedPromotions(
    subtotal: number,
    storeSubtotals: Map<string, number>,
    platformCodesInput?: string | string[],
    storeCodesInput?: string[],
    customer?: PromotionCustomerIdentity,
    options?: ValidateCodeOptions,
  ): Promise<{
    promotions: Promotion[];
    discountAmount: number;
    discountsByPromotionId: Record<string, number>;
    freeUnitsByPromotionId: Record<string, number>;
    freeUnits: number;
  }> {
    const mode = options?.mode ?? 'apply';
    const shippingFee = options?.shippingFee ?? 0;
    const platformCodes = this.normalizePromotionCodeList(platformCodesInput);
    const storeCodes = this.normalizePromotionCodeList(storeCodesInput);
    this.assertNoDuplicatePromotionCodes(platformCodes);
    this.assertNoDuplicatePromotionCodes(storeCodes);

    const promotions: Promotion[] = [];
    const discountsByPromotionId: Record<string, number> = {};
    const freeUnitsByPromotionId: Record<string, number> = {};
    let itemDiscountAmount = 0;
    let shippingDiscountAmount = 0;
    let freeUnits = 0;
    let orderShippingRemaining = Math.max(0, shippingFee);
    const storeShippingRemaining = new Map<string, number>();
    if (options?.storeShippingFees) {
      for (const [storeId, fee] of options.storeShippingFees) {
        storeShippingRemaining.set(storeId, Math.max(0, fee));
      }
    }

    const absorbItem = (result: ValidateCodeResult): number => {
      const isBxGyApplySkip =
        mode === 'apply' &&
        result.promotion.type === PromotionType.BUY_X_GET_Y &&
        result.freeUnits === 0 &&
        result.discountAmount === 0;
      if (isBxGyApplySkip) {
        return 0;
      }
      promotions.push(result.promotion);
      discountsByPromotionId[result.promotion.id] = result.discountAmount;
      if (result.freeUnits > 0) {
        freeUnitsByPromotionId[result.promotion.id] = result.freeUnits;
      }
      freeUnits += result.freeUnits;
      itemDiscountAmount += result.discountAmount;
      return result.discountAmount;
    };

    const absorbStoreShipping = (result: ValidateCodeResult, storeId: string): number => {
      const isBxGyApplySkip =
        mode === 'apply' &&
        result.promotion.type === PromotionType.BUY_X_GET_Y &&
        result.freeUnits === 0 &&
        result.discountAmount === 0;
      if (isBxGyApplySkip) {
        return 0;
      }
      promotions.push(result.promotion);
      const storePool = storeShippingRemaining.get(storeId) ?? 0;
      const applied = Math.min(Math.max(0, result.discountAmount), storePool);
      discountsByPromotionId[result.promotion.id] = applied;
      storeShippingRemaining.set(storeId, Math.max(0, storePool - applied));
      orderShippingRemaining = Math.max(0, orderShippingRemaining - applied);
      shippingDiscountAmount += applied;
      return applied;
    };

    const absorbPlatformShipping = (result: ValidateCodeResult): number => {
      const isBxGyApplySkip =
        mode === 'apply' &&
        result.promotion.type === PromotionType.BUY_X_GET_Y &&
        result.freeUnits === 0 &&
        result.discountAmount === 0;
      if (isBxGyApplySkip) {
        return 0;
      }
      promotions.push(result.promotion);
      const applied = Math.min(Math.max(0, result.discountAmount), orderShippingRemaining);
      discountsByPromotionId[result.promotion.id] = applied;
      orderShippingRemaining = Math.max(0, orderShippingRemaining - applied);
      shippingDiscountAmount += applied;
      return applied;
    };

    const platformEntries = await this.resolveStackPromotionEntries(
      platformCodes,
      PromotionScope.PLATFORM,
      storeSubtotals,
    );
    const storeEntries = await this.resolveStackPromotionEntries(
      storeCodes,
      PromotionScope.STORE,
      storeSubtotals,
    );

    const storeEntriesByStore = new Map<string, typeof storeEntries>();
    for (const entry of storeEntries) {
      const storeId = entry.promotion.storeId!;
      const bucket = storeEntriesByStore.get(storeId) ?? [];
      bucket.push(entry);
      storeEntriesByStore.set(storeId, bucket);
    }

    this.assertPromotionStackLaneLimits(platformEntries);
    for (const [, entries] of storeEntriesByStore) {
      this.assertPromotionStackLaneLimits(entries);
    }

    const storeMerchBase = new Map(storeSubtotals);
    let totalStoreItemDiscount = 0;

    for (const [storeId, entries] of storeEntriesByStore) {
      const sorted = this.sortStackEntriesByPriority(entries);
      const { item } = this.partitionItemAndShippingEntries(sorted);
      let merchBase = storeMerchBase.get(storeId) ?? 0;
      for (const entry of item) {
        const result = await this.validateCodeForStack(entry.code, merchBase, storeId, customer, {
          ...options,
          mode,
          requiredScope: PromotionScope.STORE,
        });
        const applied = absorbItem(result);
        merchBase = Math.max(0, merchBase - applied);
        totalStoreItemDiscount += applied;
      }
      storeMerchBase.set(storeId, merchBase);
    }

    let orderMerchBase = Math.max(0, subtotal - totalStoreItemDiscount);
    const platformSorted = this.sortStackEntriesByPriority(platformEntries);
    const { item: platformItemEntries, shipping: platformShippingEntries } =
      this.partitionItemAndShippingEntries(platformSorted);

    for (const entry of platformItemEntries) {
      const result = await this.validateCodeForStack(
        entry.code,
        orderMerchBase,
        undefined,
        customer,
        {
          ...options,
          mode,
          requiredScope: PromotionScope.PLATFORM,
        },
      );
      const applied = absorbItem(result);
      orderMerchBase = Math.max(0, orderMerchBase - applied);
    }

    for (const [storeId, entries] of storeEntriesByStore) {
      const sorted = this.sortStackEntriesByPriority(entries);
      const { shipping } = this.partitionItemAndShippingEntries(sorted);
      const merchBase = storeMerchBase.get(storeId) ?? 0;
      for (const entry of shipping) {
        const result = await this.validateCodeForStack(entry.code, merchBase, storeId, customer, {
          ...options,
          mode,
          requiredScope: PromotionScope.STORE,
        });
        absorbStoreShipping(result, storeId);
      }
    }

    for (const entry of platformShippingEntries) {
      const result = await this.validateCodeForStack(
        entry.code,
        orderMerchBase,
        undefined,
        customer,
        {
          ...options,
          mode,
          requiredScope: PromotionScope.PLATFORM,
        },
      );
      absorbPlatformShipping(result);
    }

    itemDiscountAmount = Math.min(itemDiscountAmount, subtotal);
    shippingDiscountAmount = Math.min(shippingDiscountAmount, shippingFee);
    const discountAmount = itemDiscountAmount + shippingDiscountAmount;
    return {
      promotions,
      discountAmount,
      discountsByPromotionId,
      freeUnitsByPromotionId,
      freeUnits,
    };
  }

  async previewStackedPromotions(
    subtotal: number,
    platformPromotionCodes: string[] | undefined,
    storePromotionCodes: string[] | undefined,
    customer: PromotionCustomerIdentity | undefined,
    options?: ValidateCodeOptions,
  ): Promise<{
    discountAmount: number;
    freeUnits: number;
    items: Array<{
      id: string;
      code: string;
      name: string;
      scope: PromotionScope;
      storeId: string | null;
      type: PromotionType;
      discountAmount: number;
      freeUnits: number;
    }>;
  }> {
    const storeSubtotals = this.buildStoreSubtotalsFromLines(options?.lines, subtotal);

    const stacked = await this.applyStackedPromotions(
      subtotal,
      storeSubtotals,
      platformPromotionCodes,
      storePromotionCodes,
      customer,
      { ...options, mode: 'apply' },
    );

    return {
      discountAmount: stacked.discountAmount,
      freeUnits: stacked.freeUnits,
      items: stacked.promotions.map((promotion) => ({
        id: promotion.id,
        code: promotion.code,
        name: promotion.name,
        scope: promotion.scope,
        storeId: promotion.storeId,
        type: promotion.type,
        discountAmount: stacked.discountsByPromotionId[promotion.id] ?? 0,
        freeUnits: stacked.freeUnitsByPromotionId[promotion.id] ?? 0,
      })),
    };
  }

  /**
   * Resolve shipping fee base for discount calculation.
   * STORE shipping promos use that store's fee when storeShippingFees is provided.
   */
  private resolveShippingFeeBase(
    promotion: Promotion,
    storeId: string | undefined,
    options?: ValidateCodeOptions,
  ): number {
    if (
      promotion.scope === PromotionScope.STORE &&
      storeId &&
      options?.storeShippingFees?.has(storeId)
    ) {
      return options.storeShippingFees.get(storeId) ?? 0;
    }
    return options?.shippingFee ?? 0;
  }

  /**
   * Auth-only members gate (ADR-0007 loggedInOnly). No DB; guestPhone never counts as auth.
   * Returns 'GUEST' when enabled and customerId is absent/empty; otherwise null (skip or pass).
   */
  private evaluateLoggedInOnlyGate(
    promotion: Promotion,
    customer: PromotionCustomerIdentity | undefined,
  ): string | null {
    const conditions = promotion.conditions ?? {};
    const loggedInOnly = conditions.loggedInOnly;
    if (
      loggedInOnly === undefined ||
      loggedInOnly === null ||
      typeof loggedInOnly !== 'object' ||
      Array.isArray(loggedInOnly)
    ) {
      return null;
    }
    const lo = loggedInOnly as Record<string, unknown>;
    if (lo.enabled !== true) {
      return null;
    }

    const customerId = customer?.customerId;
    if (typeof customerId === 'string' && customerId.trim().length > 0) {
      return null;
    }
    return 'GUEST';
  }

  /**
   * New-customer dual gates (AND). Returns ineligibility code or null when skipped/passed.
   * Optional request-local cache memoizes customer createdAt + paid-path COUNT per identity.
   */
  private async evaluateNewCustomerGates(
    promotion: Promotion,
    customer: PromotionCustomerIdentity | undefined,
    nowUtc: Date,
    gateCache?: NewCustomerGateCache,
  ): Promise<string | null> {
    const conditions = promotion.conditions ?? {};
    const newCustomer = conditions.newCustomer;
    if (
      newCustomer === undefined ||
      newCustomer === null ||
      typeof newCustomer !== 'object' ||
      Array.isArray(newCustomer)
    ) {
      return null;
    }
    const nc = newCustomer as Record<string, unknown>;
    if (nc.enabled !== true) {
      return null;
    }

    const customerId = customer?.customerId;
    if (!customerId) {
      return 'GUEST';
    }

    const nDays = nc.nDays;
    // Fail closed: enabled without a positive integer nDays must not skip the age gate.
    const nDaysInvalid = typeof nDays !== 'number' || !Number.isInteger(nDays) || nDays < 1;

    if (gateCache) {
      let entry = gateCache.get(customerId);
      if (!entry) {
        const record = await this.customerRepository.findOne({
          where: { id: customerId, deletedAt: IsNull() },
        });
        let paidPathCount = 0;
        if (record) {
          paidPathCount = await this.orderRepository
            .createQueryBuilder('order')
            .where('order.customer_id = :customerId', { customerId })
            .andWhere('order.status IN (:...statuses)', { statuses: PAID_PATH_ORDER_STATUSES })
            .getCount();
        }
        entry = { createdAt: record?.createdAt ?? null, paidPathCount };
        gateCache.set(customerId, entry);
      }
      if (!entry.createdAt) {
        return 'GUEST';
      }
      if (nDaysInvalid) {
        return 'ACCOUNT_AGE';
      }
      const endInstantMs = entry.createdAt.getTime() + nDays * 24 * 60 * 60 * 1000;
      if (nowUtc.getTime() > endInstantMs) {
        return 'ACCOUNT_AGE';
      }
      if (entry.paidPathCount > 0) {
        return 'ORDER_HISTORY';
      }
      return null;
    }

    const record = await this.customerRepository.findOne({
      where: { id: customerId, deletedAt: IsNull() },
    });
    if (!record) {
      return 'GUEST';
    }

    if (nDaysInvalid) {
      return 'ACCOUNT_AGE';
    }

    const endInstantMs = record.createdAt.getTime() + nDays * 24 * 60 * 60 * 1000;
    // Inclusive end: pass iff nowUtc <= createdAtUtc + nDays×24h
    if (nowUtc.getTime() > endInstantMs) {
      return 'ACCOUNT_AGE';
    }

    const paidPathCount = await this.orderRepository
      .createQueryBuilder('order')
      .where('order.customer_id = :customerId', { customerId })
      .andWhere('order.status IN (:...statuses)', { statuses: PAID_PATH_ORDER_STATUSES })
      .getCount();
    if (paidPathCount > 0) {
      return 'ORDER_HISTORY';
    }

    return null;
  }

  private resolveEligibilityFailure(
    promotion: Promotion,
    code: string,
    mode: 'preview' | 'apply',
  ): ValidateCodeResult {
    this.logger.debug(`Promotion eligibility fail code=${code} promotionId=${promotion.id}`);
    if (mode === 'preview') {
      return {
        promotion,
        discountAmount: 0,
        freeUnits: 0,
        ineligibilityReason: code,
      };
    }
    throw new BadRequestException({
      code,
      message: `Promotion not eligible: ${code}`,
    });
  }

  /**
   * Per-customer usage gate. Returns PROMOTION_CUSTOMER_LIMIT when exhausted;
   * null when skipped or still within limit. Callers soft-preview via
   * resolveEligibilityFailure so batch never returns eligible:false with a null reason.
   */
  /**
   * Re-check global and per-customer caps under a row lock while the order
   * transaction is open. Concurrent checkouts then serialize on this coupon
   * instead of both passing the earlier unlocked read (MS-109 / iss-0100).
   */
  async reservePromotionUsage(
    manager: EntityManager,
    promotionId: string,
    customer?: PromotionCustomerIdentity,
  ): Promise<void> {
    const promotion = await manager.findOne(Promotion, {
      where: { id: promotionId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!promotion) {
      throw new BadRequestException({ code: 'INVALID_PROMOTION', message: 'Invalid promo code' });
    }
    if (
      promotion.usageLimit != null &&
      Number(promotion.usageCount) >= Number(promotion.usageLimit)
    ) {
      throw new BadRequestException({
        code: 'PROMOTION_LIMIT',
        message: 'Promotion usage limit reached',
      });
    }
    const customerUsageReason = await this.evaluateCustomerUsageLimit(promotion, customer, manager);
    if (customerUsageReason) {
      throw new BadRequestException({
        code: customerUsageReason,
        message: `Promotion not eligible: ${customerUsageReason}`,
      });
    }
  }

  private async evaluateCustomerUsageLimit(
    promotion: Promotion,
    customer?: PromotionCustomerIdentity,
    manager?: EntityManager,
  ): Promise<'PROMOTION_CUSTOMER_LIMIT' | null> {
    if (!promotion.usagePerCustomer || promotion.usagePerCustomer <= 0) {
      return null;
    }

    const customerId = customer?.customerId?.trim();
    const guestPhone = customer?.guestPhone?.trim();
    const phoneValues = guestPhone
      ? guestPhoneLookupValues(normalizeThaiPhoneToLocal(guestPhone))
      : [];
    if (!customerId && phoneValues.length === 0) {
      return null;
    }

    // Alias is `placedOrder` — raw `order.*` is a SQL keyword and drops the filter.
    // A phone matches guest checkout, the member account that owns it, or the
    // shipping number stored on older orders. Both identities are OR'd so a guest
    // retry still sees a coupon the same number used while logged in.
    const usageRepository = manager
      ? manager.getRepository(PromotionUsage)
      : this.promotionUsageRepository;
    const qb = usageRepository
      .createQueryBuilder('usage')
      .innerJoin('usage.order', 'placedOrder')
      .leftJoin('placedOrder.customer', 'usageCustomer')
      .leftJoin('placedOrder.shippingAddress', 'usageShipping')
      .where('usage.promotion_id = :promotionId', { promotionId: promotion.id })
      // iss-0085: cancelled / refunded orders give the coupon back.
      .andWhere('placedOrder.status NOT IN (:...releasedStatuses)', {
        releasedStatuses: [OrderStatus.CANCELLED, OrderStatus.REFUNDED],
      });

    const clauses: string[] = [];
    const params: Record<string, unknown> = {};
    if (customerId) {
      clauses.push('placedOrder.customer_id = :customerId');
      params.customerId = customerId;
    }
    if (phoneValues.length > 0) {
      clauses.push('placedOrder.guest_phone IN (:...guestPhones)');
      clauses.push('usageCustomer.phone IN (:...guestPhones)');
      clauses.push('usageShipping.phone IN (:...guestPhones)');
      params.guestPhones = phoneValues;
    }
    qb.andWhere(`(${clauses.join(' OR ')})`, params);

    const customerUsageCount = await qb.getCount();
    if (customerUsageCount >= promotion.usagePerCustomer) {
      return 'PROMOTION_CUSTOMER_LIMIT';
    }
    return null;
  }

  private parseConditions(conditions?: string): Record<string, unknown> {
    if (!conditions) {
      return {};
    }
    try {
      const parsed: unknown = JSON.parse(conditions);
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new BadRequestException({
          code: 'INVALID_CONDITIONS',
          message: 'conditions must be a JSON object',
        });
      }
      return parsed as Record<string, unknown>;
    } catch (error) {
      if (error instanceof BadRequestException) {
        throw error;
      }
      throw new BadRequestException({
        code: 'INVALID_CONDITIONS',
        message: 'conditions must be valid JSON',
      });
    }
  }

  /**
   * Semantic write validation for opaque conditions JSON (ADR-0007 keys).
   * Unknown keys are ignored. Called from create/update only.
   */
  private async assertValidConditions(
    type: PromotionType,
    scope: PromotionScope,
    storeId: string | null | undefined,
    conditions: Record<string, unknown>,
  ): Promise<void> {
    const newCustomer = conditions.newCustomer;
    if (newCustomer !== undefined && newCustomer !== null) {
      if (typeof newCustomer !== 'object' || Array.isArray(newCustomer)) {
        throw new BadRequestException({
          code: 'INVALID_NEW_CUSTOMER_CONDITIONS',
          message: 'newCustomer must be an object with enabled and nDays',
        });
      }
      const nc = newCustomer as Record<string, unknown>;
      if (nc.enabled === true) {
        const nDays = nc.nDays;
        if (typeof nDays !== 'number' || !Number.isInteger(nDays) || nDays < 1) {
          throw new BadRequestException({
            code: 'INVALID_NEW_CUSTOMER_CONDITIONS',
            message: 'newCustomer.nDays must be a positive integer when enabled',
          });
        }
      }
    }

    const loggedInOnly = conditions.loggedInOnly;
    if (loggedInOnly !== undefined) {
      if (
        loggedInOnly === null ||
        typeof loggedInOnly !== 'object' ||
        Array.isArray(loggedInOnly)
      ) {
        throw new BadRequestException({
          code: 'INVALID_LOGGED_IN_ONLY_CONDITIONS',
          message: 'loggedInOnly must be a plain object',
        });
      }
      const lo = loggedInOnly as Record<string, unknown>;
      if (lo.enabled === true) {
        // Rule L5: persist exactly { enabled: true }; strip unknown nested keys.
        conditions.loggedInOnly = { enabled: true };
      } else {
        // Rule L5: omit key when filter off.
        delete conditions.loggedInOnly;
      }
    }

    if (type !== PromotionType.BUY_X_GET_Y) {
      return;
    }

    const productId = conditions.productId;
    const buyQuantity = conditions.buyQuantity;
    const getQuantity = conditions.getQuantity;

    if (
      typeof productId !== 'string' ||
      productId.trim().length === 0 ||
      typeof buyQuantity !== 'number' ||
      !Number.isInteger(buyQuantity) ||
      buyQuantity < 1 ||
      typeof getQuantity !== 'number' ||
      !Number.isInteger(getQuantity) ||
      getQuantity < 1
    ) {
      throw new BadRequestException({
        code: 'INVALID_BXGY_CONDITIONS',
        message: 'buy_x_get_y requires productId, buyQuantity ≥ 1, and getQuantity ≥ 1',
      });
    }

    const product = await this.productRepository.findOne({
      where: { id: productId, deletedAt: IsNull() },
    });
    if (!product) {
      throw new BadRequestException({
        code: 'PRODUCT_NOT_FOUND',
        message: 'Product not found for buy_x_get_y conditions',
      });
    }
    if (scope === PromotionScope.STORE && storeId && product.storeId !== storeId) {
      throw new BadRequestException({
        code: 'PRODUCT_STORE_MISMATCH',
        message: 'Product does not belong to this store',
      });
    }
  }
}
