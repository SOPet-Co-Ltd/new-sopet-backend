import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ForbiddenException,
  ConflictException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Brackets, In, Repository } from 'typeorm';
import { Customer } from '../../database/entities/customer.entity';
import { Favorite } from '../../database/entities/favorite.entity';
import { Order } from '../../database/entities/order.entity';
import { OrderItem } from '../../database/entities/order-item.entity';
import { Review } from '../../database/entities/review.entity';
import { SavedAddress } from '../../database/entities/saved-address.entity';
import { OrderStatus } from '../../database/entities/enums/order.enums';
import { PaginatedResponse } from '../../common/interfaces';
import { UpdateCustomerAsAdminInput } from './customers.inputs';
import { OrdersService } from '../orders/orders.service';
import { CustomerRepository } from '../../database/repositories/customer.repository';
import { applyDefaultMarketingInterest } from '../marketing-email/marketing-email-consent.service';
import { guestPhoneLookupValues, normalizeThaiPhoneToLocal } from '../../common/utils/phone.util';
import {
  guestPhoneMatchesCustomerSql,
  normalizedGuestPhoneSql,
} from '../../common/sql/buyer-identity.sql';

const CUSTOMER_SPEND_EXCLUDED_STATUSES = [
  OrderStatus.CANCELLED,
  OrderStatus.REFUNDED,
  OrderStatus.PENDING_PAYMENT,
];
const CUSTOMER_LIST_MAX_LIMIT = 100;

function clampCustomerList(
  page: number,
  limit: number,
): { page: number; limit: number; skip: number } {
  const safeLimit = Math.min(Math.max(limit, 1), CUSTOMER_LIST_MAX_LIMIT);
  const safePage = Math.max(page, 1);
  return { page: safePage, limit: safeLimit, skip: (safePage - 1) * safeLimit };
}

type AdminCustomerListRow = {
  id: string;
  phone: string;
  fullName: string | null;
  email: string | null;
  dateOfBirth: Date | string | null;
  isVerified: boolean;
  isActive: boolean;
  lastLoginAt: Date | string | null;
  createdAt: Date | string;
  updatedAt: Date | string;
  isGuest: boolean;
};

function asDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  return value instanceof Date ? value : new Date(value);
}

function asDateOnly(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  if (value instanceof Date) {
    return value.toISOString().slice(0, 10);
  }
  return String(value).slice(0, 10);
}

function mapAdminCustomerListRow(row: AdminCustomerListRow): AdminCustomerListItem {
  return {
    id: row.id,
    phone: row.phone,
    fullName: row.fullName,
    email: row.email,
    dateOfBirth: asDateOnly(row.dateOfBirth),
    isVerified: row.isVerified,
    isActive: row.isActive,
    lastLoginAt: asDate(row.lastLoginAt),
    createdAt: asDate(row.createdAt) ?? new Date(0),
    updatedAt: asDate(row.updatedAt) ?? new Date(0),
    isGuest: row.isGuest,
  };
}

/** Accounts plus guest buyers whose phone does not already belong to an account. */
function adminCustomerPeopleSql(): string {
  const phoneKey = normalizedGuestPhoneSql('o.guest_phone');
  return `
    SELECT
      c.id::text AS id,
      c.phone,
      c.full_name,
      c.email,
      c.date_of_birth,
      c.is_verified,
      c.is_active,
      c.last_login_at,
      c.created_at,
      c.updated_at,
      false AS is_guest
    FROM customers c
    WHERE c.deleted_at IS NULL
    UNION ALL
    SELECT
      'guest:' || g.phone_key AS id,
      g.phone_key AS phone,
      (ARRAY_AGG(g.guest_name ORDER BY g.created_at DESC) FILTER (WHERE g.guest_name IS NOT NULL))[1] AS full_name,
      (ARRAY_AGG(g.guest_email ORDER BY g.created_at DESC) FILTER (WHERE g.guest_email IS NOT NULL))[1] AS email,
      NULL::date AS date_of_birth,
      false AS is_verified,
      true AS is_active,
      NULL::timestamp AS last_login_at,
      MIN(g.created_at) AS created_at,
      MAX(g.created_at) AS updated_at,
      true AS is_guest
    FROM (
      SELECT
        ${phoneKey} AS phone_key,
        NULLIF(BTRIM(o.guest_name), '') AS guest_name,
        NULLIF(BTRIM(o.guest_email), '') AS guest_email,
        o.created_at
      FROM orders o
      WHERE o.customer_id IS NULL
        AND ${phoneKey} IS NOT NULL
    ) g
    WHERE NOT EXISTS (
      SELECT 1 FROM customers c
      WHERE ${guestPhoneMatchesCustomerSql('g.phone_key')}
    )
    GROUP BY g.phone_key
  `;
}

export type VendorCustomerListItem = {
  id: string;
  phone: string;
  fullName: string | null;
  email: string | null;
  isVerified: boolean;
  lastLoginAt: Date | null;
  createdAt: Date;
  isGuest: boolean;
};

type VendorCustomerListRow = {
  id: string;
  phone: string;
  fullName: string | null;
  email: string | null;
  isVerified: boolean;
  lastLoginAt: Date | string | null;
  createdAt: Date | string;
  isGuest: boolean;
};

function mapVendorCustomerListRow(row: VendorCustomerListRow): VendorCustomerListItem {
  return {
    id: row.id,
    phone: row.phone,
    fullName: row.fullName,
    email: row.email,
    isVerified: row.isVerified,
    lastLoginAt: asDate(row.lastLoginAt),
    createdAt: asDate(row.createdAt) ?? new Date(0),
    isGuest: row.isGuest,
  };
}

/** Store buyers: accounts, plus guest phones that do not already belong to an account. */
function vendorCustomerPeopleSql(): string {
  const phoneKey = normalizedGuestPhoneSql('o.guest_phone');
  return `
    SELECT
      c.id::text AS id,
      c.phone,
      c.full_name,
      c.email,
      c.is_verified,
      c.last_login_at,
      c.created_at,
      false AS is_guest
    FROM customers c
    WHERE c.deleted_at IS NULL
      AND EXISTS (
        SELECT 1
        FROM order_items oi
        INNER JOIN orders o ON o.id = oi.order_id
        WHERE oi.store_id = $1::uuid
          AND (
            o.customer_id = c.id
            OR (
              o.customer_id IS NULL
              AND ${guestPhoneMatchesCustomerSql(phoneKey, 'c')}
            )
          )
      )
    UNION ALL
    SELECT
      'guest:' || g.phone_key AS id,
      g.phone_key AS phone,
      (ARRAY_AGG(g.guest_name ORDER BY g.created_at DESC) FILTER (WHERE g.guest_name IS NOT NULL))[1] AS full_name,
      (ARRAY_AGG(g.guest_email ORDER BY g.created_at DESC) FILTER (WHERE g.guest_email IS NOT NULL))[1] AS email,
      false AS is_verified,
      NULL::timestamp AS last_login_at,
      MIN(g.created_at) AS created_at,
      true AS is_guest
    FROM (
      SELECT
        ${phoneKey} AS phone_key,
        NULLIF(BTRIM(o.guest_name), '') AS guest_name,
        NULLIF(BTRIM(o.guest_email), '') AS guest_email,
        o.created_at
      FROM orders o
      INNER JOIN order_items oi ON oi.order_id = o.id
      WHERE oi.store_id = $1::uuid
        AND o.customer_id IS NULL
        AND ${phoneKey} IS NOT NULL
    ) g
    WHERE NOT EXISTS (
      SELECT 1 FROM customers c
      WHERE ${guestPhoneMatchesCustomerSql('g.phone_key')}
    )
    GROUP BY g.phone_key
  `;
}

function decodeCustomerId(id: string): string {
  if (!id.includes('%')) {
    return id;
  }
  try {
    return decodeURIComponent(id);
  } catch {
    return id;
  }
}

function isGuestCustomerId(id: string): boolean {
  const decoded = decodeCustomerId(id);
  return decoded.startsWith('guest:') && decoded.length > 'guest:'.length;
}

function assertRegisteredCustomerId(id: string): string {
  const decoded = decodeCustomerId(id);
  if (isGuestCustomerId(decoded)) {
    throw new BadRequestException({
      code: 'BAD_REQUEST',
      message: 'Guest buyers cannot be modified',
    });
  }
  return decoded;
}

export type AdminCustomerListItem = {
  id: string;
  phone: string;
  fullName: string | null;
  email: string | null;
  dateOfBirth: string | null;
  isVerified: boolean;
  isActive: boolean;
  lastLoginAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  isGuest: boolean;
};

export type AdminCustomerInsightsResult = {
  totalSpent: number;
  orderCount: number;
  averageOrderValue: number;
  lastOrderAt: Date | null;
  addressCount: number;
  favoriteCount: number;
  recentOrders: Array<{
    id: string;
    orderNumber: string;
    status: string;
    total: number;
    createdAt: Date;
    items: Array<{
      productName: string;
      quantity: number;
      unitPrice: number;
      subtotal: number;
    }>;
  }>;
};

export type VendorCustomerStoreInsightsResult = {
  totalSpent: number;
  orderCount: number;
  averageOrderValue: number;
  lastOrderAt: Date | null;
  favoriteCount: number;
  reviewCount: number;
  recentOrders: AdminCustomerInsightsResult['recentOrders'];
  recentReviews: Array<{
    id: string;
    productName: string;
    rating: number;
    comment: string | null;
    createdAt: Date;
  }>;
  favoriteProducts: Array<{
    productName: string;
    createdAt: Date;
  }>;
};

@Injectable()
export class CustomersService {
  constructor(
    @InjectRepository(Customer)
    private readonly customerRepository: Repository<Customer>,
    @InjectRepository(Order)
    private readonly orderRepository: Repository<Order>,
    @InjectRepository(OrderItem)
    private readonly orderItemRepository: Repository<OrderItem>,
    @InjectRepository(SavedAddress)
    private readonly savedAddressRepository: Repository<SavedAddress>,
    @InjectRepository(Favorite)
    private readonly favoriteRepository: Repository<Favorite>,
    @InjectRepository(Review)
    private readonly reviewRepository: Repository<Review>,
    private readonly ordersService: OrdersService,
    private readonly customerRepo: CustomerRepository,
  ) {}

  async findAllForAdmin(
    page: number,
    limit: number,
    search?: string,
  ): Promise<PaginatedResponse<AdminCustomerListItem>> {
    const clamped = clampCustomerList(page, limit);
    const trimmed = search?.trim();
    const searchPattern = trimmed ? `%${trimmed}%` : null;
    const peopleSql = adminCustomerPeopleSql();
    const searchSql = `(
      $1::text IS NULL
      OR phone ILIKE $1
      OR full_name ILIKE $1
      OR email ILIKE $1
    )`;

    const countRows: Array<{ count: string }> = await this.customerRepository.query(
      `SELECT COUNT(*)::text AS count FROM (${peopleSql}) people WHERE ${searchSql}`,
      [searchPattern],
    );
    const rows: AdminCustomerListRow[] = await this.customerRepository.query(
      `SELECT
         id,
         phone,
         full_name AS "fullName",
         email,
         date_of_birth AS "dateOfBirth",
         is_verified AS "isVerified",
         is_active AS "isActive",
         last_login_at AS "lastLoginAt",
         created_at AS "createdAt",
         updated_at AS "updatedAt",
         is_guest AS "isGuest"
       FROM (${peopleSql}) people
       WHERE ${searchSql}
       ORDER BY created_at DESC, id ASC
       LIMIT $2 OFFSET $3`,
      [searchPattern, clamped.limit, clamped.skip],
    );

    const total = Number(countRows[0]?.count ?? 0);
    return {
      items: rows.map(mapAdminCustomerListRow),
      pagination: {
        page: clamped.page,
        limit: clamped.limit,
        total,
        totalPages: Math.ceil(total / clamped.limit) || 1,
      },
    };
  }

  async findByIdForAdmin(id: string): Promise<Customer & { isGuest?: boolean }> {
    const decoded = decodeCustomerId(id);
    if (isGuestCustomerId(decoded)) {
      return this.findGuestBuyerForAdmin(decoded.slice('guest:'.length));
    }

    const customer = await this.customerRepository.findOne({
      where: { id: decoded },
    });
    if (!customer) {
      throw new NotFoundException({
        code: 'CUSTOMER_NOT_FOUND',
        message: 'Customer not found',
      });
    }
    return customer;
  }

  /** Ensures the id refers to a persisted customer account (not a synthetic guest buyer). */
  async requireRegisteredCustomer(id: string): Promise<Customer> {
    const customerId = assertRegisteredCustomerId(id);
    const customer = await this.customerRepository.findOne({ where: { id: customerId } });
    if (!customer) {
      throw new NotFoundException({
        code: 'CUSTOMER_NOT_FOUND',
        message: 'Customer not found',
      });
    }
    return customer;
  }

  private async findGuestBuyerForAdmin(phone: string): Promise<Customer & { isGuest: true }> {
    const phoneKey = normalizeThaiPhoneToLocal(phone);
    const phoneExpr = normalizedGuestPhoneSql('o.guest_phone');
    const rows: Array<{
      phone: string;
      fullName: string | null;
      email: string | null;
      createdAt: Date | string;
      updatedAt: Date | string;
    }> = await this.customerRepository.query(
      `SELECT
         ${phoneExpr} AS phone,
         (ARRAY_AGG(NULLIF(BTRIM(o.guest_name), '') ORDER BY o.created_at DESC)
           FILTER (WHERE NULLIF(BTRIM(o.guest_name), '') IS NOT NULL))[1] AS "fullName",
         (ARRAY_AGG(NULLIF(BTRIM(o.guest_email), '') ORDER BY o.created_at DESC)
           FILTER (WHERE NULLIF(BTRIM(o.guest_email), '') IS NOT NULL))[1] AS email,
         MIN(o.created_at) AS "createdAt",
         MAX(o.created_at) AS "updatedAt"
       FROM orders o
       WHERE o.customer_id IS NULL
         AND ${phoneExpr} = $1
       GROUP BY ${phoneExpr}`,
      [phoneKey],
    );
    const row = rows[0];
    if (!row?.phone) {
      throw new NotFoundException({
        code: 'CUSTOMER_NOT_FOUND',
        message: 'Customer not found',
      });
    }

    const createdAt = asDate(row.createdAt) ?? new Date(0);
    const updatedAt = asDate(row.updatedAt) ?? createdAt;
    return {
      id: `guest:${row.phone}`,
      phone: row.phone,
      fullName: row.fullName,
      email: row.email,
      dateOfBirth: null,
      isVerified: false,
      isActive: true,
      lastLoginAt: null,
      createdAt,
      updatedAt,
      isGuest: true,
    } as Customer & { isGuest: true };
  }

  async getInsightsForAdmin(customerId: string): Promise<AdminCustomerInsightsResult> {
    const decoded = decodeCustomerId(customerId);
    const customer = await this.findByIdForAdmin(decoded);

    if (customer.isGuest) {
      return this.getGuestInsightsForAdmin(customer.phone);
    }

    const statsResult = await this.orderRepository
      .createQueryBuilder('order')
      .select('COUNT(order.id)', 'orderCount')
      .addSelect('COALESCE(SUM(order.total), 0)', 'totalSpent')
      .addSelect('COALESCE(SUM(order.subtotal + order.shippingFee), 0)', 'aovBase')
      .addSelect('MAX(order.createdAt)', 'lastOrderAt')
      .where('order.customerId = :customerId', { customerId: decoded })
      .andWhere('order.status NOT IN (:...excludedStatuses)', {
        excludedStatuses: CUSTOMER_SPEND_EXCLUDED_STATUSES,
      })
      .getRawOne<{
        orderCount: string;
        totalSpent: string;
        aovBase: string;
        lastOrderAt: Date | null;
      }>();

    const orderCount = Number(statsResult?.orderCount ?? 0);
    const totalSpent = Number(statsResult?.totalSpent ?? 0);
    const aovBase = Number(statsResult?.aovBase ?? 0);
    const averageOrderValue = orderCount > 0 ? aovBase / orderCount : 0;

    const [addressCount, favoriteCount, recentOrders] = await Promise.all([
      this.savedAddressRepository.count({ where: { customerId: decoded } }),
      this.favoriteRepository.count({ where: { customerId: decoded } }),
      this.orderRepository.find({
        where: { customerId: decoded },
        relations: ['items'],
        order: { createdAt: 'DESC' },
      }),
    ]);

    return {
      totalSpent,
      orderCount,
      averageOrderValue,
      lastOrderAt: statsResult?.lastOrderAt ?? null,
      addressCount,
      favoriteCount,
      recentOrders: recentOrders.map((order) => ({
        id: order.id,
        orderNumber: order.orderNumber,
        status: order.status,
        total: Number(order.total),
        createdAt: order.createdAt,
        items: (order.items ?? []).map((item) => ({
          productName: item.productName,
          quantity: item.quantity,
          unitPrice: Number(item.unitPrice),
          subtotal: Number(item.subtotal),
        })),
      })),
    };
  }

  private async getGuestInsightsForAdmin(phone: string): Promise<AdminCustomerInsightsResult> {
    const phoneVariants = guestPhoneLookupValues(normalizeThaiPhoneToLocal(phone));
    if (phoneVariants.length === 0) {
      return {
        totalSpent: 0,
        orderCount: 0,
        averageOrderValue: 0,
        lastOrderAt: null,
        addressCount: 0,
        favoriteCount: 0,
        recentOrders: [],
      };
    }

    const statsResult = await this.orderRepository
      .createQueryBuilder('order')
      .select('COUNT(order.id)', 'orderCount')
      .addSelect('COALESCE(SUM(order.total), 0)', 'totalSpent')
      .addSelect('COALESCE(SUM(order.subtotal + order.shippingFee), 0)', 'aovBase')
      .addSelect('MAX(order.createdAt)', 'lastOrderAt')
      .where('order.customer_id IS NULL')
      .andWhere('order.guest_phone IN (:...phoneVariants)', { phoneVariants })
      .andWhere('order.status NOT IN (:...excludedStatuses)', {
        excludedStatuses: CUSTOMER_SPEND_EXCLUDED_STATUSES,
      })
      .getRawOne<{
        orderCount: string;
        totalSpent: string;
        aovBase: string;
        lastOrderAt: Date | null;
      }>();

    const orderCount = Number(statsResult?.orderCount ?? 0);
    const totalSpent = Number(statsResult?.totalSpent ?? 0);
    const aovBase = Number(statsResult?.aovBase ?? 0);
    const averageOrderValue = orderCount > 0 ? aovBase / orderCount : 0;

    const recentOrders = await this.orderRepository
      .createQueryBuilder('order')
      .leftJoinAndSelect('order.items', 'items')
      .where('order.customer_id IS NULL')
      .andWhere('order.guest_phone IN (:...phoneVariants)', { phoneVariants })
      .orderBy('order.createdAt', 'DESC')
      .getMany();

    return {
      totalSpent,
      orderCount,
      averageOrderValue,
      lastOrderAt: statsResult?.lastOrderAt ?? null,
      addressCount: 0,
      favoriteCount: 0,
      recentOrders: recentOrders.map((order) => ({
        id: order.id,
        orderNumber: order.orderNumber,
        status: order.status,
        total: Number(order.total),
        createdAt: order.createdAt,
        items: (order.items ?? []).map((item) => ({
          productName: item.productName,
          quantity: item.quantity,
          unitPrice: Number(item.unitPrice),
          subtotal: Number(item.subtotal),
        })),
      })),
    };
  }

  async updateAsAdmin(input: UpdateCustomerAsAdminInput): Promise<Customer> {
    const customerId = assertRegisteredCustomerId(input.id);
    const customer = await this.customerRepository.findOne({ where: { id: customerId } });
    if (!customer) {
      throw new NotFoundException({
        code: 'CUSTOMER_NOT_FOUND',
        message: 'Customer not found',
      });
    }
    const oldPhone = customer.phone;
    let phoneChanged = false;

    if (input.phone !== undefined) {
      const normalizedPhone = normalizeThaiPhoneToLocal(input.phone);
      if (normalizedPhone !== normalizeThaiPhoneToLocal(customer.phone)) {
        const existing = await this.customerRepo.findOtherActiveByPhone(
          normalizedPhone,
          customer.id,
        );
        if (existing) {
          throw new ConflictException({
            code: 'PHONE_ALREADY_EXISTS',
            message: 'Phone number is already in use',
          });
        }
        customer.phone = normalizedPhone;
        customer.isVerified = false;
        phoneChanged = true;
      }
    }

    if (input.fullName !== undefined) {
      customer.fullName = input.fullName?.trim() || null;
    }
    if (input.email !== undefined) {
      customer.email = input.email?.trim() || null;
    }
    if (input.dateOfBirth !== undefined) {
      customer.dateOfBirth = input.dateOfBirth?.trim() || null;
    }

    applyDefaultMarketingInterest(customer);
    const saved = await this.customerRepository.save(customer);

    if (phoneChanged) {
      await this.ordersService.mergeGuestOrders(saved.id, oldPhone);
      await this.ordersService.mergeGuestOrders(saved.id, saved.phone);
    }

    return saved;
  }

  async setActive(id: string, isActive: boolean): Promise<Customer> {
    const customerId = assertRegisteredCustomerId(id);
    const customer = await this.customerRepository.findOne({ where: { id: customerId } });
    if (!customer) {
      throw new NotFoundException({
        code: 'CUSTOMER_NOT_FOUND',
        message: 'Customer not found',
      });
    }
    customer.isActive = isActive;
    return this.customerRepository.save(customer);
  }

  async verifyPhoneAsAdmin(id: string): Promise<Customer> {
    const customerId = assertRegisteredCustomerId(id);
    const customer = await this.customerRepository.findOne({ where: { id: customerId } });
    if (!customer) {
      throw new NotFoundException({
        code: 'CUSTOMER_NOT_FOUND',
        message: 'Customer not found',
      });
    }
    if (customer.isVerified) {
      throw new BadRequestException({
        code: 'PHONE_ALREADY_VERIFIED',
        message: 'Customer phone is already verified',
      });
    }
    customer.isVerified = true;
    return this.customerRepository.save(customer);
  }

  async findForVendorStore(
    storeId: string,
    page: number,
    limit: number,
    search?: string,
  ): Promise<PaginatedResponse<VendorCustomerListItem>> {
    const clamped = clampCustomerList(page, limit);
    const trimmed = search?.trim();
    const searchPattern = trimmed ? `%${trimmed}%` : null;
    const peopleSql = vendorCustomerPeopleSql();
    const searchSql = `(
      $2::text IS NULL
      OR phone ILIKE $2
      OR full_name ILIKE $2
      OR email ILIKE $2
    )`;

    const countRows: Array<{ count: string }> = await this.customerRepository.query(
      `SELECT COUNT(*)::text AS count FROM (${peopleSql}) people WHERE ${searchSql}`,
      [storeId, searchPattern],
    );
    const rows: VendorCustomerListRow[] = await this.customerRepository.query(
      `SELECT
         id,
         phone,
         full_name AS "fullName",
         email,
         is_verified AS "isVerified",
         last_login_at AS "lastLoginAt",
         created_at AS "createdAt",
         is_guest AS "isGuest"
       FROM (${peopleSql}) people
       WHERE ${searchSql}
       ORDER BY created_at DESC, id ASC
       LIMIT $3 OFFSET $4`,
      [storeId, searchPattern, clamped.limit, clamped.skip],
    );

    const total = Number(countRows[0]?.count ?? 0);
    return {
      items: rows.map(mapVendorCustomerListRow),
      pagination: {
        page: clamped.page,
        limit: clamped.limit,
        total,
        totalPages: Math.ceil(total / clamped.limit) || 1,
      },
    };
  }

  async findByIdForVendor(storeId: string, customerId: string): Promise<VendorCustomerListItem> {
    const decoded = decodeCustomerId(customerId);
    if (isGuestCustomerId(decoded)) {
      return this.findGuestBuyerForStore(storeId, decoded.slice('guest:'.length));
    }

    const customer = await this.customerRepository.findOne({
      where: { id: decoded },
    });
    if (!customer) {
      throw new NotFoundException({
        code: 'CUSTOMER_NOT_FOUND',
        message: 'Customer not found',
      });
    }

    const hasPurchased = await this.customerHasPurchasedFromStore(storeId, decoded);
    if (!hasPurchased) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Customer has not purchased from this store',
      });
    }

    return {
      id: customer.id,
      phone: customer.phone,
      fullName: customer.fullName,
      email: customer.email,
      isVerified: customer.isVerified,
      lastLoginAt: customer.lastLoginAt,
      createdAt: customer.createdAt,
      isGuest: false,
    };
  }

  private async findGuestBuyerForStore(
    storeId: string,
    phone: string,
  ): Promise<VendorCustomerListItem> {
    const phoneKey = normalizeThaiPhoneToLocal(phone);
    const phoneExpr = normalizedGuestPhoneSql('o.guest_phone');
    const rows: Array<{
      phone: string;
      fullName: string | null;
      email: string | null;
      createdAt: Date | string;
    }> = await this.customerRepository.query(
      `SELECT
         ${phoneExpr} AS phone,
         (ARRAY_AGG(NULLIF(BTRIM(o.guest_name), '') ORDER BY o.created_at DESC)
           FILTER (WHERE NULLIF(BTRIM(o.guest_name), '') IS NOT NULL))[1] AS "fullName",
         (ARRAY_AGG(NULLIF(BTRIM(o.guest_email), '') ORDER BY o.created_at DESC)
           FILTER (WHERE NULLIF(BTRIM(o.guest_email), '') IS NOT NULL))[1] AS email,
         MIN(o.created_at) AS "createdAt"
       FROM orders o
       INNER JOIN order_items oi ON oi.order_id = o.id
       WHERE oi.store_id = $1::uuid
         AND o.customer_id IS NULL
         AND ${phoneExpr} = $2
       GROUP BY ${phoneExpr}`,
      [storeId, phoneKey],
    );
    const row = rows[0];
    if (!row?.phone) {
      throw new NotFoundException({
        code: 'CUSTOMER_NOT_FOUND',
        message: 'Customer not found',
      });
    }

    return {
      id: `guest:${row.phone}`,
      phone: row.phone,
      fullName: row.fullName,
      email: row.email,
      isVerified: false,
      lastLoginAt: null,
      createdAt: asDate(row.createdAt) ?? new Date(0),
      isGuest: true,
    };
  }

  async getInsightsForVendorStore(
    storeId: string,
    customerId: string,
  ): Promise<VendorCustomerStoreInsightsResult> {
    const decoded = decodeCustomerId(customerId);
    const customer = await this.findByIdForVendor(storeId, decoded);
    const phoneVariants = guestPhoneLookupValues(normalizeThaiPhoneToLocal(customer.phone));

    const statsQb = this.orderItemRepository
      .createQueryBuilder('oi')
      .select('COUNT(DISTINCT order.id)', 'orderCount')
      .addSelect('COALESCE(SUM(oi.subtotal), 0)', 'totalSpent')
      .addSelect('MAX(order.createdAt)', 'lastOrderAt')
      .innerJoin('oi.order', 'order')
      .where('oi.store_id = :storeId', { storeId });

    this.applyVendorCustomerOrderMatch(statsQb, decoded, phoneVariants);
    statsQb.andWhere('order.status NOT IN (:...excludedStatuses)', {
      excludedStatuses: CUSTOMER_SPEND_EXCLUDED_STATUSES,
    });

    const statsResult = await statsQb.getRawOne<{
      orderCount: string;
      totalSpent: string;
      lastOrderAt: Date | null;
    }>();

    const orderCount = Number(statsResult?.orderCount ?? 0);
    const totalSpent = Number(statsResult?.totalSpent ?? 0);
    const averageOrderValue = orderCount > 0 ? totalSpent / orderCount : 0;

    const recentOrdersQb = this.orderRepository
      .createQueryBuilder('order')
      .innerJoin('order.items', 'oi', 'oi.store_id = :storeId', { storeId })
      .orderBy('order.createdAt', 'DESC')
      .distinct(true)
      .take(10);

    this.applyVendorCustomerOrderMatch(recentOrdersQb, decoded, phoneVariants);

    const guestBuyer = customer.isGuest;
    const [favoriteCount, reviewCount, recentOrders, recentReviews, favoriteProducts] =
      await Promise.all([
        guestBuyer
          ? Promise.resolve(0)
          : this.favoriteRepository
              .createQueryBuilder('favorite')
              .innerJoin('favorite.product', 'product')
              .where('favorite.customer_id = :customerId', { customerId: decoded })
              .andWhere('product.store_id = :storeId', { storeId })
              .getCount(),
        guestBuyer
          ? Promise.resolve(0)
          : this.reviewRepository
              .createQueryBuilder('review')
              .innerJoin('review.product', 'product')
              .where('review.customer_id = :customerId', { customerId: decoded })
              .andWhere('product.store_id = :storeId', { storeId })
              .andWhere('review.deleted_at IS NULL')
              .getCount(),
        recentOrdersQb.getMany(),
        guestBuyer
          ? Promise.resolve([])
          : this.reviewRepository
              .createQueryBuilder('review')
              .innerJoinAndSelect('review.product', 'product')
              .where('review.customer_id = :customerId', { customerId: decoded })
              .andWhere('product.store_id = :storeId', { storeId })
              .andWhere('review.deleted_at IS NULL')
              .orderBy('review.createdAt', 'DESC')
              .take(5)
              .getMany(),
        guestBuyer
          ? Promise.resolve([])
          : this.favoriteRepository
              .createQueryBuilder('favorite')
              .innerJoinAndSelect('favorite.product', 'product')
              .where('favorite.customer_id = :customerId', { customerId: decoded })
              .andWhere('product.store_id = :storeId', { storeId })
              .orderBy('favorite.createdAt', 'DESC')
              .take(5)
              .getMany(),
      ]);

    const orderIds = recentOrders.map((order) => order.id);
    const storeItems =
      orderIds.length > 0
        ? await this.orderItemRepository.find({
            where: { orderId: In(orderIds), storeId },
          })
        : [];

    const itemsByOrderId = new Map<string, OrderItem[]>();
    for (const item of storeItems) {
      const existing = itemsByOrderId.get(item.orderId) ?? [];
      existing.push(item);
      itemsByOrderId.set(item.orderId, existing);
    }

    return {
      totalSpent,
      orderCount,
      averageOrderValue,
      lastOrderAt: statsResult?.lastOrderAt ?? null,
      favoriteCount,
      reviewCount,
      recentOrders: recentOrders.map((order) => {
        const items = itemsByOrderId.get(order.id) ?? [];
        return {
          id: order.id,
          orderNumber: order.orderNumber,
          status: order.status,
          total: items.reduce((sum, item) => sum + Number(item.subtotal), 0),
          createdAt: order.createdAt,
          items: items.map((item) => ({
            productName: item.productName,
            quantity: item.quantity,
            unitPrice: Number(item.unitPrice),
            subtotal: Number(item.subtotal),
          })),
        };
      }),
      recentReviews: recentReviews.map((review) => ({
        id: review.id,
        productName: review.product?.name ?? 'สินค้า',
        rating: review.rating,
        comment: review.comment,
        createdAt: review.createdAt,
      })),
      favoriteProducts: favoriteProducts.map((favorite) => ({
        productName: favorite.product?.name ?? 'สินค้า',
        createdAt: favorite.createdAt,
      })),
    };
  }

  private applyVendorCustomerOrderMatch<T extends { andWhere: (...args: unknown[]) => T }>(
    qb: T,
    customerId: string,
    phoneVariants: string[],
    orderAlias = 'order',
  ): T {
    const decoded = decodeCustomerId(customerId);
    if (isGuestCustomerId(decoded)) {
      if (phoneVariants.length === 0) {
        return qb.andWhere('1 = 0');
      }
      return qb.andWhere(
        `${orderAlias}.customer_id IS NULL AND ${orderAlias}.guest_phone IN (:...phoneVariants)`,
        { phoneVariants },
      );
    }

    return qb.andWhere(
      new Brackets((where) => {
        where.where(`${orderAlias}.customer_id = :customerId`, { customerId: decoded });
        if (phoneVariants.length > 0) {
          where.orWhere(
            `(${orderAlias}.customer_id IS NULL AND ${orderAlias}.guest_phone IN (:...phoneVariants))`,
            { phoneVariants },
          );
        }
      }),
    );
  }

  async customerHasPurchasedFromStore(storeId: string, customerId: string): Promise<boolean> {
    const decoded = decodeCustomerId(customerId);
    if (isGuestCustomerId(decoded)) {
      const phoneKey = normalizeThaiPhoneToLocal(decoded.slice('guest:'.length));
      const phoneVariants = guestPhoneLookupValues(phoneKey);
      const qb = this.orderItemRepository
        .createQueryBuilder('oi')
        .innerJoin('oi.order', 'order')
        .where('oi.store_id = :storeId', { storeId });
      this.applyVendorCustomerOrderMatch(qb, decoded, phoneVariants);
      return (await qb.getCount()) > 0;
    }

    const customer = await this.customerRepository.findOne({
      where: { id: decoded },
    });
    if (!customer) {
      return false;
    }

    const phoneVariants = guestPhoneLookupValues(normalizeThaiPhoneToLocal(customer.phone));
    const qb = this.orderItemRepository
      .createQueryBuilder('oi')
      .innerJoin('oi.order', 'order')
      .where('oi.store_id = :storeId', { storeId });

    this.applyVendorCustomerOrderMatch(qb, decoded, phoneVariants);

    const count = await qb.getCount();
    return count > 0;
  }
}
