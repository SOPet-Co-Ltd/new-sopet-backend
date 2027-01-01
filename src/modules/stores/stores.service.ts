import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Logger,
  forwardRef,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import {
  Store,
  StoreStatus,
  BankAccountVerificationStatus,
} from '../../database/entities/store.entity';
import { User, UserRole } from '../../database/entities/user.entity';
import { canAccessVendorPortal } from '../../common/utils/platform-roles.util';
import { StoreMember, StoreMemberRole } from '../../database/entities/store-member.entity';
import { Order } from '../../database/entities/order.entity';
import { OrderItem } from '../../database/entities/order-item.entity';
import { AuditLog, AuditActorType } from '../../database/entities/audit-log.entity';
import { OrderStatus } from '../../database/entities/enums/order.enums';
import { CreateStoreDto, UpdateStoreDto, ApproveStoreDto, RejectStoreDto } from './dto';
import * as bcrypt from 'bcrypt';
import { decodeSlugParam, generateUniqueStoreSlug } from '../../common/utils/slug.util';
import { pickDefaultAccessibleStoreId } from './store-selection.util';
import { NotificationsService } from '../notifications/notifications.service';
import { DashboardEventsService } from '../dashboard-events/dashboard-events.service';
import { DashboardActivityKind } from '../dashboard-events/dashboard-activity.constants';
import { StorageService } from '../storage/storage.service';
import { encryptBankAccountNumber } from '../../common/utils/bank-account-crypto.util';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { AuditAction, AuditResourceType } from '../audit-logs/audit-log.constants';
import { getAuditRequestContext } from '../audit-logs/audit-request-context';
import { StoreSuspensionHoldService } from '../orders/store-suspension-hold.service';
import { EmailDeliveryService } from '../email/email-delivery.service';
import { PaginatedResponse } from '../../common/interfaces';
import {
  buildAdminListPagination,
  normalizeAdminListLimit,
  normalizeAdminListPage,
} from '../../common/utils/admin-list-pagination.util';
import { IamService } from '../iam/iam.service';
import { StoreRolesService } from '../iam/store-roles.service';

const VENDOR_REVENUE_EXCLUDED_STATUSES = [
  OrderStatus.CANCELLED,
  OrderStatus.REFUNDED,
  OrderStatus.PENDING_PAYMENT,
];

const ADMIN_STORE_LIST_SORTS: Record<string, { column: string; order: 'ASC' | 'DESC' }> = {
  'createdAt:desc': { column: 'store.createdAt', order: 'DESC' },
  'createdAt:asc': { column: 'store.createdAt', order: 'ASC' },
  'name:asc': { column: 'store.name', order: 'ASC' },
  'name:desc': { column: 'store.name', order: 'DESC' },
};

const ADMIN_VENDOR_LIST_SORTS: Record<string, { column: string; order: 'ASC' | 'DESC' }> = {
  'createdAt:desc': { column: 'vendor.createdAt', order: 'DESC' },
  'createdAt:asc': { column: 'vendor.createdAt', order: 'ASC' },
  'fullName:asc': { column: 'vendor.fullName', order: 'ASC' },
  'fullName:desc': { column: 'vendor.fullName', order: 'DESC' },
  'storeCount:asc': { column: 'store_count', order: 'ASC' },
  'storeCount:desc': { column: 'store_count', order: 'DESC' },
};

const VENDOR_STORE_COUNT_SQL =
  '(SELECT COUNT(*)::int FROM stores owned_store WHERE owned_store.owner_id = vendor.id AND owned_store.deleted_at IS NULL)';

export type AdminVendorListRecord = {
  user: User;
  storeCount: number;
};

const AUDIT_ACTION_ACTIVITY_KIND: Partial<Record<string, string>> = {
  [AuditAction.LOGIN]: 'last_login',
  [AuditAction.PASSWORD_RESET_SENT]: 'password_reset_sent',
  [AuditAction.VENDOR_UPDATED]: 'vendor_updated',
  [AuditAction.STORE_CREATED]: 'store_created',
  [AuditAction.STORE_APPROVED]: 'admin_store_approved',
  [AuditAction.STORE_REJECTED]: 'admin_store_rejected',
  [AuditAction.STORE_SUSPENDED]: 'admin_store_suspended',
  [AuditAction.STORE_REACTIVATED]: 'store_reactivated',
  [AuditAction.STORE_OWNER_CHANGED]: 'store_owner_changed',
};

export type AdminVendorInsightsResult = {
  storeCount: number;
  membershipCount: number;
  totalRevenue: number;
  orderCount: number;
  averageOrderValue: number;
  lastOrderAt: Date | null;
  lastActivityAt: Date | null;
  memberships: Array<{
    storeId: string;
    storeName: string;
    storeSlug: string;
    storeStatus: string;
    role: string;
    joinedAt: Date;
  }>;
  activities: Array<{
    kind: string;
    occurredAt: Date;
    storeId?: string | null;
    storeName?: string | null;
    orderNumber?: string | null;
  }>;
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

@Injectable()
export class StoresService {
  private readonly logger = new Logger(StoresService.name);

  constructor(
    @InjectRepository(Store)
    private readonly storeRepository: Repository<Store>,
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    @InjectRepository(StoreMember)
    private readonly storeMemberRepository: Repository<StoreMember>,
    @InjectRepository(Order)
    private readonly orderRepository: Repository<Order>,
    @InjectRepository(OrderItem)
    private readonly orderItemRepository: Repository<OrderItem>,
    @InjectRepository(AuditLog)
    private readonly auditLogRepository: Repository<AuditLog>,
    private readonly notificationsService: NotificationsService,
    private readonly dashboardEventsService: DashboardEventsService,
    private readonly storageService: StorageService,
    private readonly auditLogsService: AuditLogsService,
    @Inject(forwardRef(() => StoreSuspensionHoldService))
    private readonly storeSuspensionHoldService: StoreSuspensionHoldService,
    private readonly emailDeliveryService: EmailDeliveryService,
    private readonly iamService: IamService,
    private readonly storeRolesService: StoreRolesService,
  ) {}

  private isFullPlatformAdmin(role: string | undefined): boolean {
    return this.iamService.isPlatformOwner(role);
  }

  private async assertStorePermissionForVendorPortal(
    role: string | undefined,
    userId: string,
    storeId: string,
    permissionId: string,
  ): Promise<void> {
    const trimmed = this.normalizeStoreId(storeId);
    if (this.isFullPlatformAdmin(role)) {
      await this.assertStoreExists(trimmed);
      return;
    }
    if (this.iamService.isAdminPortalRole(role)) {
      const adminPerms = await this.iamService.resolveAdminPermissions(userId, role);
      this.iamService.assertAdminPermission(adminPerms, 'admin.stores.read', false);
      await this.assertStoreExists(trimmed);
      return;
    }
    const isOwner = await this.isStoreOwner(userId, trimmed);
    const perms = await this.iamService.resolveStorePermissions(userId, trimmed, role);
    this.iamService.assertStorePermission(perms, permissionId, isOwner);
  }

  private async logAdminStoreAction(
    adminId: string,
    action: string,
    store: Store,
    metadata: Record<string, unknown> = {},
    req?: unknown,
  ): Promise<void> {
    const admin = await this.userRepository.findOne({
      where: { id: adminId },
      select: ['id', 'fullName', 'email'],
    });

    await this.auditLogsService.log({
      actorType: AuditActorType.ADMIN,
      actorId: adminId,
      actorLabel: admin?.fullName || admin?.email || null,
      action,
      resourceType: AuditResourceType.STORE,
      resourceId: store.id,
      metadata: { storeName: store.name, ...metadata },
      ...getAuditRequestContext(req),
    });
  }

  private async resolveUniqueStoreSlug(name: string): Promise<string> {
    return generateUniqueStoreSlug(name, async (slug) => {
      const existing = await this.storeRepository.findOne({ where: { slug } });
      return !!existing;
    });
  }

  async create(createStoreDto: CreateStoreDto): Promise<Store> {
    const { ownerEmail, ownerPassword, ownerFullName, name, ...storeData } = createStoreDto;

    const existingUser = await this.userRepository.findOne({
      where: { email: ownerEmail },
    });

    if (existingUser) {
      throw new ConflictException({
        code: 'EMAIL_EXISTS',
        message: 'Email already registered',
      });
    }

    const passwordHash = await bcrypt.hash(ownerPassword, 12);
    const user = this.userRepository.create({
      email: ownerEmail,
      passwordHash,
      fullName: ownerFullName,
      role: UserRole.VENDOR,
      hasVendorAccess: true,
    });
    await this.userRepository.save(user);

    const slug = await this.resolveUniqueStoreSlug(name);

    const store = this.storeRepository.create({
      ...storeData,
      name,
      slug,
      ownerId: user.id,
      status: StoreStatus.PENDING,
    });

    const saved = await this.storeRepository.save(store);
    await this.storeRolesService.seedPresetsForStore(saved.id);
    return saved;
  }

  async findAll(status?: StoreStatus): Promise<Store[]> {
    const where = status ? { status } : { status: StoreStatus.APPROVED };
    return this.storeRepository.find({
      where,
      order: { createdAt: 'DESC' },
    });
  }

  async findOne(id: string): Promise<Store> {
    const store = await this.storeRepository.findOne({
      where: { id },
      relations: ['owner', 'members'],
    });

    if (!store) {
      throw new NotFoundException({
        code: 'STORE_NOT_FOUND',
        message: 'Store not found',
      });
    }

    return store;
  }

  // Get store by slug (public discovery — approved stores only)
  async findBySlug(slug: string): Promise<Store> {
    const store = await this.storeRepository.findOne({
      where: { slug: decodeSlugParam(slug) },
    });

    if (!store || store.status !== StoreStatus.APPROVED) {
      throw new NotFoundException({
        code: 'STORE_NOT_FOUND',
        message: 'Store not found',
      });
    }

    return store;
  }

  // Update store
  async update(id: string, updateStoreDto: UpdateStoreDto): Promise<Store> {
    const store = await this.findOne(id);
    Object.assign(store, updateStoreDto);
    return this.storeRepository.save(store);
  }

  // Approve store (admin)
  async approve(id: string, approveStoreDto: ApproveStoreDto, req?: unknown): Promise<Store> {
    const store = await this.findOne(id);

    if (store.status !== StoreStatus.PENDING) {
      throw new BadRequestException({
        code: 'INVALID_STATUS',
        message: 'Only pending stores can be approved',
      });
    }

    store.status = StoreStatus.APPROVED;
    store.approvedBy = approveStoreDto.adminId;
    store.approvedAt = new Date();

    await this.storeRepository.save(store);
    // Notify the vendor that their store was approved
    await this.notificationsService
      .notifyVendorAboutStoreStatus(store.ownerId, store, 'approved')
      .catch(() => {});
    void this.dashboardEventsService.publish({
      kind: DashboardActivityKind.STORE_STATUS,
      entityId: store.id,
      storeId: store.id,
      userIds: [store.ownerId],
      roles: ['admin'],
    });

    await this.logAdminStoreAction(
      approveStoreDto.adminId,
      AuditAction.STORE_APPROVED,
      store,
      {},
      req,
    );

    return store;
  }

  // Reject store (admin)
  async reject(id: string, rejectStoreDto: RejectStoreDto, req?: unknown): Promise<Store> {
    const store = await this.findOne(id);

    if (store.status !== StoreStatus.PENDING) {
      throw new BadRequestException({
        code: 'INVALID_STATUS',
        message: 'Only pending stores can be rejected',
      });
    }

    store.status = StoreStatus.REJECTED;
    store.rejectionReason = rejectStoreDto.rejectionReason ?? null;

    await this.storeRepository.save(store);
    // Notify the vendor that their store was rejected
    await this.notificationsService
      .notifyVendorAboutStoreStatus(
        store.ownerId,
        store,
        'rejected',
        rejectStoreDto.rejectionReason,
      )
      .catch(() => {});
    void this.dashboardEventsService.publish({
      kind: DashboardActivityKind.STORE_STATUS,
      entityId: store.id,
      storeId: store.id,
      userIds: [store.ownerId],
      roles: ['admin'],
    });

    await this.logAdminStoreAction(
      rejectStoreDto.adminId,
      AuditAction.STORE_REJECTED,
      store,
      {
        rejectionReason: rejectStoreDto.rejectionReason ?? null,
      },
      req,
    );

    return store;
  }

  // Suspend store (admin)
  async suspend(id: string, adminId: string, req?: unknown): Promise<Store> {
    const store = await this.findOne(id);

    store.status = StoreStatus.SUSPENDED;

    const saved = await this.storeRepository.save(store);
    await this.logAdminStoreAction(adminId, AuditAction.STORE_SUSPENDED, saved, {}, req);
    await this.storeSuspensionHoldService.applyHoldForStore(saved.id);
    return saved;
  }

  // Reactivate a suspended store (admin)
  async reactivate(id: string, adminId: string, req?: unknown): Promise<Store> {
    const store = await this.findOne(id);

    if (store.status !== StoreStatus.SUSPENDED) {
      throw new BadRequestException({
        code: 'INVALID_STATUS',
        message: 'Only suspended stores can be reactivated',
      });
    }

    store.status = StoreStatus.APPROVED;
    store.approvedBy = adminId;
    store.approvedAt = new Date();

    const saved = await this.storeRepository.save(store);
    await this.logAdminStoreAction(adminId, AuditAction.STORE_REACTIVATED, saved, {}, req);
    await this.storeSuspensionHoldService.restoreHoldForStore(saved.id);
    return saved;
  }

  // Get pending stores (admin)
  async getPendingStores(): Promise<Store[]> {
    return this.storeRepository.find({
      where: { status: StoreStatus.PENDING },
      relations: ['owner'],
      order: { createdAt: 'ASC' },
    });
  }

  // Get vendor's stores
  async getVendorStores(userId: string): Promise<Store[]> {
    return this.storeRepository.find({
      where: { ownerId: userId },
      order: { createdAt: 'DESC' },
    });
  }

  async getAccessibleStores(
    userId: string,
  ): Promise<Array<{ store: Store; membershipRole: string }>> {
    const ownedStores = await this.storeRepository.find({
      where: { ownerId: userId },
      order: { createdAt: 'DESC' },
    });

    const memberships = await this.storeMemberRepository.find({
      where: { userId },
      relations: ['store'],
      order: { createdAt: 'ASC' },
    });

    const byStoreId = new Map<string, { store: Store; membershipRole: string }>();

    for (const store of ownedStores) {
      byStoreId.set(store.id, { store, membershipRole: 'owner' });
    }

    for (const membership of memberships) {
      if (!membership.store || byStoreId.has(membership.storeId)) {
        continue;
      }
      byStoreId.set(membership.storeId, {
        store: membership.store,
        membershipRole: membership.role,
      });
    }

    return Array.from(byStoreId.values());
  }

  async userHasStoreAccess(userId: string, storeId: string): Promise<boolean> {
    const owned = await this.storeRepository.findOne({
      where: { id: storeId, ownerId: userId },
    });
    if (owned) {
      return true;
    }

    const membership = await this.storeMemberRepository.findOne({
      where: { storeId, userId },
    });
    return !!membership;
  }

  /** Lightweight live check used to block vendor mutations against a suspended store. */
  async isStoreSuspended(storeId: string): Promise<boolean> {
    const store = await this.storeRepository.findOne({
      where: { id: storeId },
      select: ['id', 'status'],
    });
    return store?.status === StoreStatus.SUSPENDED;
  }

  async resolveDefaultStoreId(userId: string): Promise<string | undefined> {
    const accessible = await this.getAccessibleStores(userId);
    return pickDefaultAccessibleStoreId(accessible.map((entry) => entry.store));
  }

  async isStoreOwner(userId: string, storeId: string): Promise<boolean> {
    const store = await this.storeRepository.findOne({ where: { id: storeId } });
    if (!store) {
      throw new NotFoundException({
        code: 'STORE_NOT_FOUND',
        message: 'Store not found',
      });
    }
    return store.ownerId === userId;
  }

  async assertStoreOwner(userId: string, storeId: string): Promise<void> {
    const isOwner = await this.isStoreOwner(userId, storeId);
    if (!isOwner) {
      throw new ForbiddenException({
        code: 'STORE_OWNER_REQUIRED',
        message: 'Only the store owner can perform this action',
      });
    }
  }

  normalizeStoreId(storeId: string | undefined | null): string {
    const trimmed = storeId?.trim() ?? '';
    // Avoid Postgres QueryFailedError (invalid uuid) becoming INTERNAL_SERVER_ERROR.
    if (
      !trimmed ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(trimmed)
    ) {
      throw new BadRequestException({
        code: 'INVALID_STORE_ID',
        message: 'Invalid store id',
      });
    }
    return trimmed;
  }

  async assertStoreExists(storeId: string): Promise<Store> {
    const trimmed = this.normalizeStoreId(storeId);
    const store = await this.storeRepository.findOne({ where: { id: trimmed } });
    if (!store) {
      throw new NotFoundException({
        code: 'STORE_NOT_FOUND',
        message: 'Store not found',
      });
    }
    return store;
  }

  /**
   * Platform admin may act on any existing store when storeId is explicit.
   * Vendors still require membership; optional requireActive blocks suspended stores for vendors only.
   */
  async assertActorStoreAccess(
    role: string | undefined,
    userId: string,
    storeId: string,
    options?: { requireActive?: boolean; action?: string },
  ): Promise<string> {
    const trimmed = this.normalizeStoreId(storeId);
    const action = options?.action ?? 'access';
    const requireActive = options?.requireActive ?? false;

    if (this.isFullPlatformAdmin(role)) {
      await this.assertStoreExists(trimmed);
      return trimmed;
    }

    if (this.iamService.isAdminPortalRole(role)) {
      const adminPerms = await this.iamService.resolveAdminPermissions(userId, role);
      this.iamService.assertAdminPermission(adminPerms, 'admin.stores.read', false);
      await this.assertStoreExists(trimmed);
      return trimmed;
    }

    const hasAccess = await this.userHasStoreAccess(userId, trimmed);
    if (!hasAccess) {
      throw new ForbiddenException({
        code: 'STORE_ACCESS_DENIED',
        message: `You do not have permission to ${action} for this store`,
      });
    }

    if (requireActive && (await this.isStoreSuspended(trimmed))) {
      throw new ForbiddenException({
        code: 'STORE_SUSPENDED',
        message: `Cannot ${action} — this store is suspended`,
      });
    }

    return trimmed;
  }

  /** Resolve storeId for admin (required arg) or vendor (JWT / default). */
  async resolveActorStoreId(
    role: string | undefined,
    userId: string,
    jwtStoreId: string | undefined,
    argsStoreId?: string | null,
  ): Promise<string> {
    if (this.isFullPlatformAdmin(role) || this.iamService.isAdminPortalRole(role)) {
      if (!argsStoreId?.trim()) {
        throw new BadRequestException({
          code: 'STORE_ID_REQUIRED',
          message: 'Store ID is required for admin store operations',
        });
      }
      return this.assertActorStoreAccess(role, userId, argsStoreId);
    }

    const storeId = argsStoreId?.trim() || jwtStoreId?.trim();
    if (storeId) {
      return this.assertActorStoreAccess(role, userId, storeId, {
        requireActive: false,
        action: 'access',
      });
    }

    const defaultStoreId = await this.resolveDefaultStoreId(userId);
    if (!defaultStoreId) {
      throw new BadRequestException({
        code: 'NO_ACTIVE_STORE',
        message: 'No active store. Switch to a store and try again.',
      });
    }
    return defaultStoreId;
  }

  /** Any store member (owner, manager, or staff) may perform the action. */
  async assertStoreAccess(userId: string, storeId: string): Promise<void> {
    const trimmed = this.normalizeStoreId(storeId);

    const hasAccess = await this.userHasStoreAccess(userId, trimmed);
    if (!hasAccess) {
      throw new ForbiddenException({
        code: 'STORE_ACCESS_DENIED',
        message: 'No access to this store',
      });
    }
  }

  /** Skip membership checks for admin; keep owner/manager/access checks for vendors. */
  async assertStoreAccessIfVendor(
    role: string | undefined,
    userId: string,
    storeId: string,
  ): Promise<void> {
    if (this.isFullPlatformAdmin(role)) {
      await this.assertStoreExists(storeId);
      return;
    }
    if (this.iamService.isAdminPortalRole(role)) {
      const adminPerms = await this.iamService.resolveAdminPermissions(userId, role);
      this.iamService.assertAdminPermission(adminPerms, 'admin.stores.read', false);
      await this.assertStoreExists(storeId);
      return;
    }
    await this.assertStorePermissionForVendorPortal(role, userId, storeId, 'vendor.stores.read');
    await this.assertStoreAccess(userId, this.normalizeStoreId(storeId));
  }

  async assertStoreOwnerIfVendor(
    role: string | undefined,
    userId: string,
    storeId: string,
    options?: {
      vendorPermission?: 'vendor.team.invite' | 'vendor.team.remove';
      adminPermission?: 'admin.stores.read' | 'admin.stores.update';
    },
  ): Promise<void> {
    if (this.isFullPlatformAdmin(role)) {
      await this.assertStoreExists(storeId);
      return;
    }
    if (this.iamService.isAdminPortalRole(role)) {
      if (options?.adminPermission) {
        const adminPerms = await this.iamService.resolveAdminPermissions(userId, role);
        this.iamService.assertAdminPermission(adminPerms, options.adminPermission, false);
      }
      await this.assertStoreExists(storeId);
      return;
    }
    const isOwner = await this.isStoreOwner(userId, storeId);
    if (!isOwner) {
      const perms = await this.iamService.resolveStorePermissions(
        userId,
        this.normalizeStoreId(storeId),
        role,
      );
      if (options?.vendorPermission) {
        this.iamService.assertStorePermission(perms, options.vendorPermission, false);
        return;
      }
      if (!perms.has('vendor.team.invite') && !perms.has('vendor.team.remove')) {
        throw new ForbiddenException({
          code: 'STORE_OWNER_REQUIRED',
          message: 'Only the store owner can perform this action',
        });
      }
    }
  }

  async assertStoreManagerIfVendor(
    role: string | undefined,
    userId: string,
    storeId: string,
  ): Promise<void> {
    await this.assertStorePermissionForVendorPortal(
      role,
      userId,
      storeId,
      'vendor.reactivation.request',
    );
    await this.assertStoreManager(userId, storeId);
  }

  async userHasStoreManagerAccess(userId: string, storeId: string): Promise<boolean> {
    const store = await this.storeRepository.findOne({ where: { id: storeId } });
    if (!store) {
      return false;
    }
    if (store.ownerId === userId) {
      return true;
    }

    const membership = await this.storeMemberRepository.findOne({
      where: { storeId, userId },
    });
    return membership?.role === StoreMemberRole.MANAGER;
  }

  async userHasStoreApiAccess(userId: string, storeId: string): Promise<boolean> {
    if (await this.userHasStoreManagerAccess(userId, storeId)) {
      return true;
    }
    const membership = await this.storeMemberRepository.findOne({
      where: { storeId, userId },
    });
    return membership?.role === StoreMemberRole.DEVELOPER;
  }

  async assertStoreApiAccess(userId: string, storeId: string): Promise<void> {
    const trimmed = this.normalizeStoreId(storeId);
    const isOwner = await this.isStoreOwner(userId, trimmed);
    const perms = await this.iamService.resolveStorePermissions(userId, trimmed, UserRole.VENDOR);
    if (!isOwner && !perms.has('vendor.api_keys.manage') && !perms.has('vendor.api_keys.read')) {
      throw new ForbiddenException({
        code: 'STORE_API_ACCESS_REQUIRED',
        message: 'Only store owner, manager, or developer can manage API keys',
      });
    }
  }

  async assertStoreApiAccessIfVendor(
    role: string | undefined,
    userId: string,
    storeId: string,
  ): Promise<void> {
    if (this.isFullPlatformAdmin(role) || this.iamService.isAdminPortalRole(role)) {
      await this.assertStoreExists(storeId);
      return;
    }
    await this.assertStorePermissionForVendorPortal(
      role,
      userId,
      storeId,
      'vendor.api_keys.manage',
    );
  }

  async assertStoreSalesWriteIfVendor(
    role: string | undefined,
    userId: string,
    storeId: string,
  ): Promise<void> {
    if (this.isFullPlatformAdmin(role) || this.iamService.isAdminPortalRole(role)) {
      await this.assertStoreExists(storeId);
      return;
    }
    await this.assertActorStoreAccess(role, userId, storeId, {
      requireActive: true,
      action: 'modify store data',
    });
    const trimmed = this.normalizeStoreId(storeId);
    const isOwner = await this.isStoreOwner(userId, trimmed);
    const perms = await this.iamService.resolveStorePermissions(userId, trimmed, role);
    if (!isOwner && !perms.has('vendor.orders.write') && !perms.has('vendor.products.write')) {
      throw new ForbiddenException({
        code: 'DEVELOPER_READ_ONLY',
        message: 'Developers have read-only access to products and orders',
      });
    }
  }

  async assertStoreManager(userId: string, storeId: string): Promise<void> {
    const hasAccess = await this.userHasStoreManagerAccess(userId, storeId);
    if (!hasAccess) {
      throw new ForbiddenException({
        code: 'STORE_MANAGER_REQUIRED',
        message: 'Only store owner or manager can perform this action',
      });
    }
  }

  async updateStoreSettings(
    storeId: string,
    data: Pick<
      UpdateStoreDto,
      'name' | 'description' | 'contactPhone' | 'contactEmail' | 'address' | 'logoUrl' | 'bannerUrl'
    >,
  ): Promise<Store> {
    const store = await this.findOne(storeId);
    if (data.name !== undefined) store.name = data.name;
    if (data.description !== undefined) store.description = data.description;
    if (data.contactPhone !== undefined) store.contactPhone = data.contactPhone;
    if (data.contactEmail !== undefined) store.contactEmail = data.contactEmail;
    if (data.address !== undefined) store.address = data.address;
    if (data.logoUrl !== undefined) {
      const trimmedLogo = data.logoUrl?.trim() || null;
      if (trimmedLogo) {
        this.storageService.assertFolderImageUrl(trimmedLogo, 'stores');
      }
      store.logoUrl = trimmedLogo;
    }
    if (data.bannerUrl !== undefined) {
      const trimmedBanner = data.bannerUrl?.trim() || null;
      if (trimmedBanner) {
        this.storageService.assertFolderImageUrl(trimmedBanner, 'stores');
      }
      store.bannerUrl = trimmedBanner;
    }
    return this.storeRepository.save(store);
  }

  async updateStorePayout(
    storeId: string,
    data: Pick<UpdateStoreDto, 'bankAccountName' | 'bankAccountNumber' | 'bankName' | 'bankCode'>,
  ): Promise<Store> {
    const store = await this.findOne(storeId);

    if (data.bankAccountName !== undefined) {
      store.bankAccountName = data.bankAccountName;
    }
    if (data.bankAccountNumber !== undefined) {
      store.bankAccountNumber = encryptBankAccountNumber(data.bankAccountNumber);
    }
    if (data.bankName !== undefined) store.bankName = data.bankName;
    if (data.bankCode !== undefined) store.bankCode = data.bankCode;

    return this.storeRepository.save(store);
  }

  async verifyStoreBankAccount(
    storeId: string,
    adminUserId?: string,
    req?: unknown,
  ): Promise<Store> {
    const store = await this.findOne(storeId);
    store.bankAccountVerificationStatus = BankAccountVerificationStatus.VERIFIED;
    store.bankAccountRejectionReason = null;
    const saved = await this.storeRepository.save(store);

    if (adminUserId) {
      await this.logAdminStoreAction(adminUserId, AuditAction.STORE_BANK_VERIFIED, saved, {}, req);
    }

    return saved;
  }

  async rejectStoreBankAccount(
    storeId: string,
    reason: string,
    adminUserId?: string,
    req?: unknown,
  ): Promise<Store> {
    const trimmedReason = reason?.trim();
    if (!trimmedReason) {
      throw new BadRequestException({
        code: 'BANK_REJECTION_REASON_REQUIRED',
        message: 'A rejection reason is required',
      });
    }

    const store = await this.findOne(storeId);
    store.bankAccountVerificationStatus = BankAccountVerificationStatus.REJECTED;
    store.bankAccountRejectionReason = trimmedReason;
    const saved = await this.storeRepository.save(store);

    if (adminUserId) {
      await this.logAdminStoreAction(
        adminUserId,
        AuditAction.STORE_BANK_REJECTED,
        saved,
        { reason: trimmedReason },
        req,
      );
    }

    return saved;
  }

  async findAllForAdmin(
    params: {
      page?: number;
      limit?: number;
      search?: string;
      status?: string;
      sort?: string;
    } = {},
  ): Promise<PaginatedResponse<Store>> {
    const page = normalizeAdminListPage(params.page);
    const limit = normalizeAdminListLimit(params.limit);
    const sortKey = params.sort?.trim() || 'createdAt:desc';
    const sort = ADMIN_STORE_LIST_SORTS[sortKey];
    if (!sort) {
      throw new BadRequestException({
        code: 'INVALID_SORT',
        message: 'Invalid store sort',
      });
    }

    let status: StoreStatus | undefined;
    const statusFilter = params.status?.trim();
    if (statusFilter) {
      const allowed = Object.values(StoreStatus) as string[];
      if (!allowed.includes(statusFilter)) {
        throw new BadRequestException({
          code: 'INVALID_STORE_STATUS',
          message: 'Invalid store status filter',
        });
      }
      status = statusFilter as StoreStatus;
    }

    const qb = this.storeRepository
      .createQueryBuilder('store')
      .leftJoinAndSelect('store.owner', 'owner');

    if (status) {
      qb.andWhere('store.status = :status', { status });
    }

    const search = params.search?.trim();
    if (search) {
      qb.andWhere(
        '(store.name ILIKE :search OR store.slug ILIKE :search OR owner.email ILIKE :search OR owner.full_name ILIKE :search)',
        { search: `%${search}%` },
      );
    }

    const [items, total] = await qb
      .orderBy(sort.column, sort.order)
      .addOrderBy('store.id', 'ASC')
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();

    return {
      items,
      pagination: buildAdminListPagination(page, limit, total),
    };
  }

  async createAsAdmin(input: {
    ownerUserId: string;
    name: string;
    description?: string;
    contactPhone?: string;
    contactEmail?: string;
    address?: string;
    logoUrl?: string;
    bannerUrl?: string;
    status?: StoreStatus;
  }): Promise<Store> {
    if (!input.ownerUserId?.trim()) {
      throw new BadRequestException({
        code: 'OWNER_REQUIRED',
        message: 'Store owner is required',
      });
    }

    const owner = await this.userRepository.findOne({
      where: { id: input.ownerUserId },
    });
    if (!owner || !canAccessVendorPortal(owner)) {
      throw new NotFoundException({
        code: 'VENDOR_NOT_FOUND',
        message: 'Vendor user not found',
      });
    }

    const name = input.name.trim();
    const slug = await this.resolveUniqueStoreSlug(name);

    const store = this.storeRepository.create({
      name,
      slug,
      description: input.description ?? null,
      contactPhone: input.contactPhone ?? null,
      contactEmail: input.contactEmail ?? null,
      address: input.address ?? null,
      logoUrl: input.logoUrl ?? null,
      bannerUrl: input.bannerUrl ?? null,
      ownerId: input.ownerUserId,
      status: input.status ?? StoreStatus.APPROVED,
      approvedAt: input.status === StoreStatus.APPROVED ? new Date() : null,
    });
    const saved = await this.storeRepository.save(store);

    const member = this.storeMemberRepository.create({
      storeId: saved.id,
      userId: input.ownerUserId,
      role: StoreMemberRole.OWNER,
    });
    await this.storeMemberRepository.save(member);
    await this.storeRolesService.seedPresetsForStore(saved.id);
    return this.findOne(saved.id);
  }

  async updateAsAdmin(input: {
    id: string;
    ownerUserId?: string | null;
    name?: string;
    slug?: string;
    description?: string | null;
    contactPhone?: string | null;
    contactEmail?: string | null;
    address?: string | null;
    logoUrl?: string;
    bannerUrl?: string;
    status?: StoreStatus;
    /** Admin actor for suspend/reactivate audit + hold side effects (GraphQL updateStoreAsAdmin). */
    adminId?: string;
    commissionRate?: number;
    req?: unknown;
  }): Promise<Store> {
    const store = await this.findOne(input.id);
    const previousStatus = store.status;
    const previousCommissionRate = store.commissionRate;

    if (input.commissionRate !== undefined) {
      if (
        typeof input.commissionRate !== 'number' ||
        !Number.isInteger(input.commissionRate) ||
        input.commissionRate < 0 ||
        input.commissionRate > 100
      ) {
        throw new BadRequestException({
          code: 'INVALID_COMMISSION_RATE',
          message: 'Commission rate must be an integer between 0 and 100',
        });
      }
    }

    if (input.ownerUserId !== undefined) {
      if (input.ownerUserId === null) {
        throw new BadRequestException({
          code: 'OWNER_REQUIRED',
          message: 'Store owner is required',
        });
      }

      if (input.ownerUserId !== store.ownerId) {
        const owner = await this.userRepository.findOne({
          where: { id: input.ownerUserId, role: UserRole.VENDOR },
        });
        if (!owner) {
          throw new NotFoundException({
            code: 'VENDOR_NOT_FOUND',
            message: 'Vendor user not found',
          });
        }

        const previousOwnerId = store.ownerId;
        store.ownerId = owner.id;
        store.owner = owner;
        await this.syncStoreOwnerMembership(store.id, previousOwnerId, owner.id);
      }
    }

    if (input.name !== undefined) store.name = input.name.trim();
    if (input.slug !== undefined) store.slug = input.slug;
    if (input.description !== undefined) {
      store.description = input.description?.trim() || null;
    }
    if (input.contactPhone !== undefined) {
      store.contactPhone = input.contactPhone || null;
    }
    if (input.contactEmail !== undefined) {
      store.contactEmail = input.contactEmail?.trim() || null;
    }
    if (input.address !== undefined) {
      store.address = input.address?.trim() || null;
    }
    if (input.logoUrl !== undefined) store.logoUrl = input.logoUrl;
    if (input.bannerUrl !== undefined) store.bannerUrl = input.bannerUrl;
    if (input.commissionRate !== undefined) store.commissionRate = input.commissionRate;
    // findOne loads members. Saving that collection while the owner changes makes
    // TypeORM null out store_members.store_id. Membership is updated separately.
    store.members = undefined as unknown as Store['members'];
    if (input.status !== undefined) {
      // Match reactivate() metadata when admin UI reopens a suspended store via updateStoreAsAdmin.
      if (
        input.status === StoreStatus.APPROVED &&
        previousStatus === StoreStatus.SUSPENDED &&
        input.adminId
      ) {
        store.approvedBy = input.adminId;
        store.approvedAt = new Date();
      }
      store.status = input.status;
    }

    await this.storeRepository.save(store);
    const saved = await this.findOne(input.id);

    if (input.commissionRate !== undefined) {
      this.logger.log(
        `Commission rate changed storeId=${saved.id} old=${previousCommissionRate} new=${input.commissionRate}`,
      );
    }

    // Production admin suspend/reactivate uses updateStoreAsAdmin (status only) — not
    // StoresService.suspend/reactivate. Wire the same hold hooks so AC-007+/AC-017+ fire.
    if (input.status === StoreStatus.SUSPENDED && previousStatus !== StoreStatus.SUSPENDED) {
      if (input.adminId) {
        await this.logAdminStoreAction(
          input.adminId,
          AuditAction.STORE_SUSPENDED,
          saved,
          {},
          input.req,
        );
      }
      await this.storeSuspensionHoldService.applyHoldForStore(saved.id);
    } else if (previousStatus === StoreStatus.SUSPENDED && input.status === StoreStatus.APPROVED) {
      if (input.adminId) {
        await this.logAdminStoreAction(
          input.adminId,
          AuditAction.STORE_REACTIVATED,
          saved,
          {},
          input.req,
        );
      }
      await this.storeSuspensionHoldService.restoreHoldForStore(saved.id);
    }

    return saved;
  }

  private async syncStoreOwnerMembership(
    storeId: string,
    previousOwnerId: string,
    newOwnerId: string,
  ): Promise<void> {
    const existingNewMember = await this.storeMemberRepository.findOne({
      where: { storeId, userId: newOwnerId },
    });
    if (existingNewMember) {
      existingNewMember.role = StoreMemberRole.OWNER;
      await this.storeMemberRepository.save(existingNewMember);
    } else {
      await this.storeMemberRepository.save(
        this.storeMemberRepository.create({
          storeId,
          userId: newOwnerId,
          role: StoreMemberRole.OWNER,
        }),
      );
    }

    if (previousOwnerId === newOwnerId) {
      return;
    }

    const previousMember = await this.storeMemberRepository.findOne({
      where: { storeId, userId: previousOwnerId },
    });
    if (previousMember?.role === StoreMemberRole.OWNER) {
      previousMember.role = StoreMemberRole.STAFF;
      await this.storeMemberRepository.save(previousMember);
    }
  }

  async findVendors(
    params: {
      page?: number;
      limit?: number;
      search?: string;
      status?: string;
      sort?: string;
    } = {},
  ): Promise<PaginatedResponse<AdminVendorListRecord>> {
    const page = normalizeAdminListPage(params.page);
    const limit = normalizeAdminListLimit(params.limit);
    const sortKey = params.sort?.trim() || 'createdAt:desc';
    const sort = ADMIN_VENDOR_LIST_SORTS[sortKey];
    if (!sort) {
      throw new BadRequestException({
        code: 'INVALID_SORT',
        message: 'Invalid vendor sort',
      });
    }

    let isActive: boolean | undefined;
    const statusFilter = params.status?.trim();
    if (statusFilter) {
      if (statusFilter === 'active') isActive = true;
      else if (statusFilter === 'inactive') isActive = false;
      else {
        throw new BadRequestException({
          code: 'INVALID_VENDOR_STATUS',
          message: 'Invalid vendor status filter',
        });
      }
    }

    const search = params.search?.trim();
    const applyFilters = (qb: ReturnType<Repository<User>['createQueryBuilder']>) => {
      qb.where('(vendor.role = :role OR vendor.has_vendor_access = true)', {
        role: UserRole.VENDOR,
      });
      if (isActive !== undefined) {
        qb.andWhere('vendor.is_active = :isActive', { isActive });
      }
      if (search) {
        qb.andWhere('(vendor.full_name ILIKE :search OR vendor.email ILIKE :search)', {
          search: `%${search}%`,
        });
      }
      return qb;
    };

    const total = await applyFilters(this.userRepository.createQueryBuilder('vendor')).getCount();

    const qb = applyFilters(this.userRepository.createQueryBuilder('vendor')).addSelect(
      VENDOR_STORE_COUNT_SQL,
      'store_count',
    );
    if (sort.column === 'store_count') {
      qb.orderBy('store_count', sort.order);
    } else {
      qb.orderBy(sort.column, sort.order);
    }

    const { entities, raw } = await qb
      .addOrderBy('vendor.id', 'ASC')
      .skip((page - 1) * limit)
      .take(limit)
      .getRawAndEntities();

    return {
      items: entities.map((user, index) => {
        const rawRow = raw[index] as
          { store_count?: number | string; storeCount?: number | string } | undefined;
        return {
          user,
          storeCount: Number(rawRow?.store_count ?? rawRow?.storeCount ?? 0),
        };
      }),
      pagination: buildAdminListPagination(page, limit, total),
    };
  }

  async findVendorById(id: string): Promise<User> {
    const user = await this.userRepository.findOne({
      where: { id },
      relations: ['ownedStores'],
    });
    if (!user || !canAccessVendorPortal(user)) {
      throw new NotFoundException({
        code: 'VENDOR_NOT_FOUND',
        message: 'Vendor not found',
      });
    }
    return user;
  }

  async updateVendorAsAdmin(input: {
    id: string;
    email?: string;
    fullName?: string;
    isActive?: boolean;
  }): Promise<User> {
    const user = await this.findVendorById(input.id);
    const wasActive = user.isActive;
    if (input.email !== undefined) {
      const existing = await this.userRepository.findOne({
        where: { email: input.email },
      });
      if (existing && existing.id !== input.id) {
        throw new ConflictException({
          code: 'EMAIL_EXISTS',
          message: 'Email already in use',
        });
      }
      if (input.email !== user.email) {
        user.email = input.email;
        user.emailVerified = false;
      }
    }
    if (input.fullName !== undefined) user.fullName = input.fullName;
    if (input.isActive !== undefined) user.isActive = input.isActive;

    const saved = await this.userRepository.save(user);

    // Email only on active → inactive (idempotent for already-suspended accounts)
    if (wasActive && input.isActive === false) {
      const storeName =
        (user.ownedStores ?? [])
          .map((store) => store.name)
          .filter((name): name is string => Boolean(name?.trim()))
          .join(', ') || null;
      await this.emailDeliveryService
        .sendVendorAccountSuspended(saved.email, {
          vendorName: saved.fullName,
          storeName,
        })
        .catch(() => {});
    }

    return saved;
  }

  async getVendorInsightsForAdmin(vendorId: string): Promise<AdminVendorInsightsResult> {
    const vendor = await this.findVendorById(vendorId);
    const ownedStores = vendor.ownedStores ?? [];
    const ownedStoreIds = ownedStores.map((store) => store.id);

    let orderCount = 0;
    let totalRevenue = 0;
    let lastOrderAt: Date | null = null;
    let recentOrders: AdminVendorInsightsResult['recentOrders'] = [];

    if (ownedStoreIds.length > 0) {
      const statsResult = await this.orderItemRepository
        .createQueryBuilder('item')
        .innerJoin('item.order', 'order')
        .select('COUNT(DISTINCT order.id)', 'orderCount')
        .addSelect('COALESCE(SUM(item.subtotal), 0)', 'totalRevenue')
        .addSelect('MAX(order.createdAt)', 'lastOrderAt')
        .where('item.storeId IN (:...storeIds)', { storeIds: ownedStoreIds })
        .andWhere('order.status NOT IN (:...excludedStatuses)', {
          excludedStatuses: VENDOR_REVENUE_EXCLUDED_STATUSES,
        })
        .getRawOne<{ orderCount: string; totalRevenue: string; lastOrderAt: Date | null }>();

      orderCount = Number(statsResult?.orderCount ?? 0);
      totalRevenue = Number(statsResult?.totalRevenue ?? 0);
      lastOrderAt = statsResult?.lastOrderAt ?? null;

      const recentOrderRows = await this.orderItemRepository
        .createQueryBuilder('item')
        .innerJoin('item.order', 'order')
        .select('order.id', 'id')
        .addSelect('MAX(order.createdAt)', 'createdAt')
        .where('item.storeId IN (:...storeIds)', { storeIds: ownedStoreIds })
        .groupBy('order.id')
        .orderBy('MAX(order.createdAt)', 'DESC')
        .limit(10)
        .getRawMany<{ id: string }>();

      const recentOrderIds = recentOrderRows.map((row) => row.id);
      if (recentOrderIds.length > 0) {
        const orders = await this.orderRepository.find({
          where: { id: In(recentOrderIds) },
          relations: ['items'],
          order: { createdAt: 'DESC' },
        });
        recentOrders = orders.map((order) => ({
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
        }));
      }
    }

    const averageOrderValue = orderCount > 0 ? totalRevenue / orderCount : 0;

    const storeMembers = await this.storeMemberRepository.find({
      where: { userId: vendorId },
      relations: ['store'],
      order: { createdAt: 'DESC' },
    });

    const memberships = storeMembers
      .filter(
        (member) =>
          member.store &&
          (member.role !== StoreMemberRole.OWNER || member.store.ownerId !== vendorId),
      )
      .map((member) => ({
        storeId: member.storeId,
        storeName: member.store.name,
        storeSlug: member.store.slug,
        storeStatus: member.store.status,
        role: member.role,
        joinedAt: member.createdAt,
      }));

    const storeNameById = new Map(ownedStores.map((store) => [store.id, store.name]));
    const activities: AdminVendorInsightsResult['activities'] = [
      {
        kind: 'account_created',
        occurredAt: vendor.createdAt,
      },
    ];

    if (vendor.lastLoginAt) {
      activities.push({
        kind: 'last_login',
        occurredAt: vendor.lastLoginAt,
      });
    }

    for (const store of ownedStores) {
      activities.push({
        kind: 'store_created',
        occurredAt: store.createdAt,
        storeId: store.id,
        storeName: store.name,
      });
      storeNameById.set(store.id, store.name);
    }

    for (const membership of memberships) {
      activities.push({
        kind: 'membership_joined',
        occurredAt: membership.joinedAt,
        storeId: membership.storeId,
        storeName: membership.storeName,
      });
    }

    const auditLogQuery = this.auditLogRepository
      .createQueryBuilder('log')
      .orderBy('log.createdAt', 'DESC')
      .take(30);

    if (ownedStoreIds.length > 0) {
      auditLogQuery.where(
        '(log.resourceType = :storeType AND log.resourceId IN (:...storeIds)) OR (log.actorType = :vendorActor AND log.actorId = :vendorId) OR (log.resourceType = :vendorType AND log.resourceId = :vendorId)',
        {
          storeType: AuditResourceType.STORE,
          storeIds: ownedStoreIds,
          vendorActor: AuditActorType.VENDOR,
          vendorId,
          vendorType: AuditResourceType.VENDOR,
        },
      );
    } else {
      auditLogQuery.where(
        '(log.actorType = :vendorActor AND log.actorId = :vendorId) OR (log.resourceType = :vendorType AND log.resourceId = :vendorId)',
        {
          vendorActor: AuditActorType.VENDOR,
          vendorId,
          vendorType: AuditResourceType.VENDOR,
        },
      );
    }

    const auditLogs = await auditLogQuery.getMany();

    for (const log of auditLogs) {
      const kind = AUDIT_ACTION_ACTIVITY_KIND[log.action];
      if (!kind) continue;
      const storeNameFromMeta =
        typeof log.metadata?.storeName === 'string' ? log.metadata.storeName : null;
      activities.push({
        kind,
        occurredAt: log.createdAt,
        storeId: log.resourceType === AuditResourceType.STORE ? log.resourceId : undefined,
        storeName:
          storeNameFromMeta ??
          (log.resourceId ? (storeNameById.get(log.resourceId) ?? null) : null),
      });
    }

    for (const order of recentOrders.slice(0, 5)) {
      activities.push({
        kind: 'order_received',
        occurredAt: order.createdAt,
        orderNumber: order.orderNumber,
      });
    }

    activities.sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime());
    const trimmedActivities = activities.slice(0, 20);
    const lastActivityAt =
      trimmedActivities[0]?.occurredAt ?? vendor.lastLoginAt ?? vendor.createdAt;

    return {
      storeCount: ownedStores.length,
      membershipCount: memberships.length,
      totalRevenue,
      orderCount,
      averageOrderValue,
      lastOrderAt,
      lastActivityAt,
      memberships,
      activities: trimmedActivities,
      recentOrders,
    };
  }

  async registerVendor(input: {
    email: string;
    password: string;
    fullName: string;
  }): Promise<User> {
    const existing = await this.userRepository.findOne({
      where: { email: input.email },
    });
    if (existing) {
      throw new ConflictException({
        code: 'EMAIL_EXISTS',
        message: 'Email already registered',
      });
    }

    const passwordHash = await bcrypt.hash(input.password, 12);
    const user = this.userRepository.create({
      email: input.email,
      passwordHash,
      fullName: input.fullName.trim(),
      role: UserRole.VENDOR,
      hasVendorAccess: true,
    });
    return this.userRepository.save(user);
  }
}
