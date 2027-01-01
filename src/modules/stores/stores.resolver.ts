import { Args, Context, Field, InputType, Int, Mutation, Query, Resolver } from '@nestjs/graphql';
import { BadRequestException, Inject, UseGuards, forwardRef } from '@nestjs/common';
import { StoresService } from './stores.service';
import { StoreTeamService } from './store-team.service';
import { ShippingOptionsService } from './shipping-options.service';
import { ShippingProvidersService } from './shipping-providers.service';
import { StoreRequestService } from './store-request.service';
import { StoreReactivationRequestService } from './store-reactivation-request.service';
import { VendorInvitationService } from './vendor-invitation.service';
import { AuthService } from '../auth/auth.service';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { AuditAction, AuditResourceType } from '../audit-logs/audit-log.constants';
import { getAuditRequestContext } from '../audit-logs/audit-request-context';
import { AuditActorType } from '../../database/entities/audit-log.entity';
import type { GraphqlContext } from '../../graphql/loaders/graphql-context.types';
import { decryptBankAccountNumber } from '../../common/utils/bank-account-crypto.util';
import {
  StoreType,
  VendorAuthPayload,
  UserProfile,
  StoreMemberType,
  StoreMemberInvitationType,
  MyPendingStoreInvitationType,
  StoreInvitationPreviewType,
  StoreShippingOptionType,
  ShippingProviderType,
  VendorStoreType,
  MyStoreType,
  StoreRequestType,
  StoreReactivationRequestType,
  VendorInvitationType,
  VendorInvitationPreviewType,
  AdminStoreType,
  AdminStoreConnection,
  AdminVendorType,
  AdminVendorListItem,
  AdminVendorConnection,
  AdminVendorDetailType,
} from '../../graphql/models/types';
import {
  mapStore,
  mapStoreRequest,
  mapStoreReactivationRequest,
  mapAdminStore,
  mapStoreShippingOption,
  mapShippingProvider,
  mapUserProfile,
} from '../../graphql/models/mappers';
import {
  Public,
  CurrentUser,
  Roles,
  AllowSuspendedStore,
  RequireAdminPermission,
} from '../../common/decorators';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { AuthRateLimitGuard } from '../auth/guards/auth-rate-limit.guard';
import { Store, StoreStatus } from '../../database/entities/store.entity';
import { User } from '../../database/entities/user.entity';
import { IsOptional, IsString, IsUUID } from 'class-validator';
import { RegisterStoreInput } from './register-store.input';
import {
  InviteStoreMemberInput,
  AcceptStoreMemberInvitationInput,
  UpdateStoreMemberRoleInput,
  UpdateStoreSettingsInput,
  UpdateStorePayoutInput,
} from './store-team.inputs';
import { CreateShippingOptionInput, UpdateShippingOptionInput } from './shipping.inputs';
import {
  CreateShippingProviderInput,
  UpdateShippingProviderInput,
} from './shipping-provider.inputs';
import {
  RegisterVendorInput,
  SubmitStoreRequestInput,
  RejectStoreRequestInput,
  SubmitStoreReactivationRequestInput,
  RejectStoreReactivationRequestInput,
  InviteVendorInput,
  AcceptVendorInvitationInput,
  UpdateStoreAsAdminInput,
  CreateStoreAsAdminInput,
  UpdateVendorAsAdminInput,
} from './stores.inputs';
import { StoreMember } from '../../database/entities/store-member.entity';
import { StoreMemberInvitation } from '../../database/entities/store-member-invitation.entity';
import { StoreReactivationRequestStatus } from '../../database/entities/store-reactivation-request.entity';

@InputType()
export class ApproveStoreInput {
  @Field()
  @IsUUID()
  storeId!: string;
}

@InputType()
export class RejectStoreInput {
  @Field()
  @IsUUID()
  storeId!: string;

  @Field({ nullable: true })
  @IsOptional()
  @IsString()
  rejectionReason?: string;
}

function mapStoreMember(member: StoreMember): StoreMemberType {
  return {
    id: member.id,
    storeId: member.storeId,
    userId: member.userId,
    role: member.role,
    email: member.user?.email ?? null,
    fullName: member.user?.fullName ?? null,
  };
}

function mapStoreMemberInvitation(invitation: StoreMemberInvitation): StoreMemberInvitationType {
  return {
    id: invitation.id,
    storeId: invitation.storeId,
    email: invitation.email,
    role: invitation.role,
    status: invitation.status,
    expiresAt: invitation.expiresAt.toISOString(),
  };
}

function mapMyPendingStoreInvitation(
  invitation: StoreMemberInvitation,
): MyPendingStoreInvitationType {
  return {
    id: invitation.id,
    storeId: invitation.storeId,
    storeName: invitation.store?.name ?? '',
    role: invitation.role,
    status: invitation.status,
    expiresAt: invitation.expiresAt.toISOString(),
    token: invitation.token,
  };
}

function mapAdminVendorListItem(record: { user: User; storeCount: number }): AdminVendorListItem {
  const vendor = record.user;
  return {
    id: vendor.id,
    email: vendor.email,
    fullName: vendor.fullName,
    role: vendor.role,
    isActive: vendor.isActive,
    lastLoginAt: vendor.lastLoginAt,
    createdAt: vendor.createdAt,
    storeCount: record.storeCount,
  };
}

function mapAdminVendor(vendor: User): AdminVendorType {
  return {
    id: vendor.id,
    email: vendor.email,
    fullName: vendor.fullName,
    role: vendor.role,
    isActive: vendor.isActive,
    lastLoginAt: vendor.lastLoginAt,
    createdAt: vendor.createdAt,
    stores: (vendor.ownedStores ?? []).map((store) => ({
      id: store.id,
      name: store.name,
      slug: store.slug,
      status: store.status,
    })),
  };
}

function mapMyStore(store: Store, includePayout: boolean): MyStoreType {
  return {
    id: store.id,
    name: store.name,
    slug: store.slug,
    description: store.description,
    logoUrl: store.logoUrl,
    bannerUrl: store.bannerUrl,
    contactPhone: store.contactPhone,
    contactEmail: store.contactEmail,
    address: store.address,
    bankAccountName: includePayout ? store.bankAccountName : null,
    bankAccountNumber: includePayout ? decryptBankAccountNumber(store.bankAccountNumber) : null,
    bankName: includePayout ? store.bankName : null,
    bankCode: includePayout ? store.bankCode : null,
    omiseRecipientId: includePayout ? store.omiseRecipientId : null,
    omiseRecipientStatus: store.omiseRecipientStatus,
    omiseRecipientFailureMessage: includePayout ? store.omiseRecipientFailureMessage : null,
    bankAccountVerificationStatus: store.bankAccountVerificationStatus,
    bankAccountRejectionReason: includePayout ? (store.bankAccountRejectionReason ?? null) : null,
    status: store.status,
  };
}

@Resolver()
export class StoresResolver {
  constructor(
    private readonly storesService: StoresService,
    private readonly storeTeamService: StoreTeamService,
    private readonly shippingOptionsService: ShippingOptionsService,
    private readonly shippingProvidersService: ShippingProvidersService,
    private readonly storeRequestService: StoreRequestService,
    private readonly storeReactivationRequestService: StoreReactivationRequestService,
    private readonly vendorInvitationService: VendorInvitationService,
    @Inject(forwardRef(() => AuthService))
    private readonly authService: AuthService,
    private readonly auditLogsService: AuditLogsService,
  ) {}

  private adminActor(adminId: string, adminName?: string) {
    return {
      actorType: AuditActorType.ADMIN,
      actorId: adminId,
      actorLabel: adminName ?? null,
    };
  }

  @Query(() => [StoreType])
  @Public()
  async stores(): Promise<StoreType[]> {
    const stores = await this.storesService.findAll(StoreStatus.APPROVED);
    return stores.map(mapStore);
  }

  @Query(() => StoreType)
  @Public()
  async store(@Args('id') id: string): Promise<StoreType> {
    const store = await this.storesService.findOne(id);
    return mapStore(store);
  }

  @Query(() => StoreType)
  @Public()
  async storeBySlug(@Args('slug') slug: string): Promise<StoreType> {
    const store = await this.storesService.findBySlug(slug);
    return mapStore(store);
  }

  @Query(() => [VendorStoreType])
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('vendor')
  @AllowSuspendedStore()
  async myStores(@CurrentUser('id') userId: string): Promise<VendorStoreType[]> {
    const accessible = await this.storesService.getAccessibleStores(userId);
    return accessible.map(({ store, membershipRole }) => ({
      store: mapStore(store),
      membershipRole,
    }));
  }

  @Query(() => [StoreType])
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.stores.read')
  async pendingStores(): Promise<StoreType[]> {
    const stores = await this.storesService.getPendingStores();
    return stores.map(mapStore);
  }

  @Mutation(() => StoreType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.stores.update')
  async approveStore(
    @Args('input') input: ApproveStoreInput,
    @CurrentUser('id') adminId: string,
    @Context() context?: GraphqlContext,
  ): Promise<StoreType> {
    const store = await this.storesService.approve(input.storeId, { adminId }, context?.req);
    return mapStore(store);
  }

  @Mutation(() => StoreType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.stores.update')
  async rejectStore(
    @Args('input') input: RejectStoreInput,
    @CurrentUser('id') adminId: string,
    @Context() context?: GraphqlContext,
  ): Promise<StoreType> {
    const store = await this.storesService.reject(
      input.storeId,
      {
        adminId,
        rejectionReason: input.rejectionReason,
      },
      context?.req,
    );
    return mapStore(store);
  }

  @Mutation(() => VendorAuthPayload)
  @Public()
  @UseGuards(AuthRateLimitGuard)
  async registerVendor(
    @Args('input') input: RegisterVendorInput,
    @Context() context?: GraphqlContext,
  ): Promise<VendorAuthPayload> {
    const user = await this.storesService.registerVendor({
      email: input.email,
      password: input.password,
      fullName: input.fullName,
    });

    await this.authService.sendEmailVerificationOnRegistration(user.id, context?.req);

    const result = await this.authService.login(
      {
        email: input.email,
        password: input.password,
      },
      context?.req,
    );

    return {
      tokens: {
        accessToken: result.accessToken,
        refreshToken: result.refreshToken,
      },
      user: mapUserProfile(result.user as User),
    };
  }

  @Mutation(() => VendorAuthPayload)
  @Public()
  @UseGuards(AuthRateLimitGuard)
  async registerStore(
    @Args('input') input: RegisterStoreInput,
    @Context() context?: GraphqlContext,
  ): Promise<VendorAuthPayload> {
    const user = await this.storesService.registerVendor({
      email: input.ownerEmail,
      password: input.ownerPassword,
      fullName: input.ownerFullName,
    });

    await this.authService.sendEmailVerificationOnRegistration(user.id, context?.req);

    const loginResult = await this.authService.login(
      {
        email: input.ownerEmail,
        password: input.ownerPassword,
      },
      context?.req,
    );

    // Store request submission requires verified email — use submitStoreRequest after verification.
    return {
      tokens: {
        accessToken: loginResult.accessToken,
        refreshToken: loginResult.refreshToken,
      },
      user: mapUserProfile(loginResult.user as User),
    };
  }

  @Mutation(() => StoreRequestType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('vendor')
  @AllowSuspendedStore()
  async submitStoreRequest(
    @Args('input') input: SubmitStoreRequestInput,
    @CurrentUser('id') userId: string,
  ): Promise<StoreRequestType> {
    let address: string | undefined;
    if (input.address) {
      address = input.address;
    }

    const request = await this.storeRequestService.submit(userId, {
      storeName: input.storeName,
      description: input.description,
      contactPhone: input.contactPhone,
      contactEmail: input.contactEmail,
      address,
      logoUrl: input.logoUrl,
    });
    return mapStoreRequest(request);
  }

  @Query(() => [StoreRequestType])
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('vendor')
  @AllowSuspendedStore()
  async myStoreRequests(@CurrentUser('id') userId: string): Promise<StoreRequestType[]> {
    const requests = await this.storeRequestService.findByVendor(userId);
    return requests.map(mapStoreRequest);
  }

  @Query(() => [StoreRequestType])
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.requests.read')
  async pendingStoreRequests(): Promise<StoreRequestType[]> {
    const requests = await this.storeRequestService.findPending();
    return requests.map(mapStoreRequest);
  }

  @Query(() => [StoreRequestType])
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.requests.read')
  async adminStoreRequests(): Promise<StoreRequestType[]> {
    const requests = await this.storeRequestService.findAll();
    return requests.map(mapStoreRequest);
  }

  @Mutation(() => StoreRequestType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.requests.review')
  async approveStoreRequest(
    @Args('id') id: string,
    @CurrentUser('id') adminId: string,
  ): Promise<StoreRequestType> {
    const request = await this.storeRequestService.approve(id, adminId);
    return mapStoreRequest(request);
  }

  @Mutation(() => StoreRequestType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.requests.review')
  async rejectStoreRequest(
    @Args('input') input: RejectStoreRequestInput,
    @CurrentUser('id') adminId: string,
  ): Promise<StoreRequestType> {
    const request = await this.storeRequestService.reject(input.id, adminId, input.reason);
    return mapStoreRequest(request);
  }

  @Mutation(() => VendorInvitationType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.vendors.invite')
  async inviteVendor(
    @Args('input') input: InviteVendorInput,
    @CurrentUser('id') adminId: string,
  ): Promise<VendorInvitationType> {
    const invitation = await this.vendorInvitationService.invite(input.email, adminId);
    return {
      id: invitation.id,
      email: invitation.email,
      status: invitation.status,
      token: invitation.token,
      expiresAt: invitation.expiresAt.toISOString(),
    };
  }

  @Query(() => VendorInvitationPreviewType)
  @Public()
  async getVendorInvitationByToken(
    @Args('token') token: string,
  ): Promise<VendorInvitationPreviewType> {
    const preview = await this.vendorInvitationService.previewByToken(token);
    return {
      email: preview.email,
      status: preview.status,
      expiresAt: preview.expiresAt.toISOString(),
      userExists: preview.userExists,
    };
  }

  @Mutation(() => VendorAuthPayload)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff', 'vendor')
  @AllowSuspendedStore()
  async acceptVendorInvitationAsExistingUser(
    @Args('token') token: string,
    @CurrentUser('id') userId: string,
  ): Promise<VendorAuthPayload> {
    await this.vendorInvitationService.acceptForExistingUser(token, userId);
    const result = await this.authService.switchPortal(userId, 'vendor');
    return {
      tokens: {
        accessToken: result.accessToken,
        refreshToken: result.refreshToken,
      },
      user: mapUserProfile(result.user as User, result.storeId, result.activeRole),
    };
  }

  @Mutation(() => VendorAuthPayload)
  @Public()
  @UseGuards(AuthRateLimitGuard)
  async acceptVendorInvitation(
    @Args('input') input: AcceptVendorInvitationInput,
    @Context() context?: GraphqlContext,
  ): Promise<VendorAuthPayload> {
    const user = await this.vendorInvitationService.accept(
      input.token,
      input.password,
      input.fullName,
    );

    await this.authService.sendEmailVerificationOnRegistration(user.id, context?.req);

    const result = await this.authService.login(
      {
        email: user.email,
        password: input.password,
      },
      context?.req,
    );

    return {
      tokens: {
        accessToken: result.accessToken,
        refreshToken: result.refreshToken,
      },
      user: mapUserProfile(result.user as User),
    };
  }

  @Query(() => [VendorInvitationType])
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.vendors.read')
  async pendingVendorInvitations(): Promise<VendorInvitationType[]> {
    const invitations = await this.vendorInvitationService.findPending();
    return invitations.map((invitation) => ({
      id: invitation.id,
      email: invitation.email,
      status: invitation.status,
      token: invitation.token,
      expiresAt: invitation.expiresAt.toISOString(),
    }));
  }

  @Query(() => AdminStoreConnection)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.stores.read')
  async adminStores(
    @Args('page', { type: () => Int, nullable: true, defaultValue: 1 }) page?: number,
    @Args('limit', { type: () => Int, nullable: true, defaultValue: 20 }) limit?: number,
    @Args('search', { type: () => String, nullable: true }) search?: string,
    @Args('status', { type: () => String, nullable: true }) status?: string,
    @Args('sort', { type: () => String, nullable: true }) sort?: string,
  ): Promise<AdminStoreConnection> {
    const result = await this.storesService.findAllForAdmin({ page, limit, search, status, sort });
    return {
      items: result.items.map(mapAdminStore),
      pagination: result.pagination,
    };
  }

  @Query(() => AdminStoreType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.stores.read')
  async adminStore(@Args('id') id: string): Promise<AdminStoreType> {
    const store = await this.storesService.findOne(id);
    return mapAdminStore(store);
  }

  @Mutation(() => AdminStoreType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.stores.update')
  async updateStoreAsAdmin(
    @Args('input') input: UpdateStoreAsAdminInput,
    @CurrentUser('id') adminId: string,
    @CurrentUser('email') adminEmail?: string,
    @Context() context?: GraphqlContext,
  ): Promise<AdminStoreType> {
    const before = await this.storesService.findOne(input.id);
    const store = await this.storesService.updateAsAdmin({
      id: input.id,
      name: input.name,
      slug: input.slug,
      ownerUserId: input.ownerId,
      description: input.description,
      logoUrl: input.logoUrl,
      bannerUrl: input.bannerUrl,
      contactPhone: input.contactPhone,
      contactEmail: input.contactEmail,
      address: input.address,
      status: input.status as StoreStatus | undefined,
      commissionRate: input.commissionRate,
      adminId,
      req: context?.req,
    });

    const actor = this.adminActor(adminId, adminEmail);
    const requestContext = getAuditRequestContext(context?.req);
    await this.auditLogsService.log({
      ...actor,
      action: AuditAction.STORE_UPDATED,
      resourceType: AuditResourceType.STORE,
      resourceId: store.id,
      metadata: {
        storeName: store.name,
        changes: {
          name: input.name,
          slug: input.slug,
          status: input.status,
          ownerId: input.ownerId,
        },
      },
      ...requestContext,
    });

    if (input.ownerId && input.ownerId !== before.ownerId) {
      await this.auditLogsService.log({
        ...actor,
        action: AuditAction.STORE_OWNER_CHANGED,
        resourceType: AuditResourceType.STORE,
        resourceId: store.id,
        metadata: {
          storeName: store.name,
          previousOwnerId: before.ownerId,
          newOwnerId: input.ownerId,
        },
        ...requestContext,
      });
    }

    if (input.status === StoreStatus.SUSPENDED && before.status !== StoreStatus.SUSPENDED) {
      await this.auditLogsService.log({
        ...actor,
        action: AuditAction.STORE_SUSPENDED,
        resourceType: AuditResourceType.STORE,
        resourceId: store.id,
        metadata: { storeName: store.name },
        ...requestContext,
      });
    }

    return mapAdminStore(store);
  }

  @Mutation(() => AdminStoreType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.stores.create')
  async createStoreAsAdmin(
    @Args('input') input: CreateStoreAsAdminInput,
    @CurrentUser('id') adminId: string,
    @CurrentUser('email') adminEmail?: string,
    @Context() context?: GraphqlContext,
  ): Promise<AdminStoreType> {
    const store = await this.storesService.createAsAdmin({
      ownerUserId: input.ownerUserId,
      name: input.name,
      description: input.description,
      contactPhone: input.contactPhone,
      contactEmail: input.contactEmail,
      address: input.address,
      logoUrl: input.logoUrl,
      bannerUrl: input.bannerUrl,
      status: StoreStatus.APPROVED,
    });

    await this.auditLogsService.log({
      ...this.adminActor(adminId, adminEmail),
      action: AuditAction.STORE_CREATED,
      resourceType: AuditResourceType.STORE,
      resourceId: store.id,
      metadata: { storeName: store.name, ownerUserId: input.ownerUserId },
      ...getAuditRequestContext(context?.req),
    });

    return mapAdminStore(store);
  }

  @Query(() => AdminVendorConnection)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.vendors.read')
  async adminVendors(
    @Args('page', { type: () => Int, nullable: true, defaultValue: 1 }) page?: number,
    @Args('limit', { type: () => Int, nullable: true, defaultValue: 20 }) limit?: number,
    @Args('search', { type: () => String, nullable: true }) search?: string,
    @Args('status', { type: () => String, nullable: true }) status?: string,
    @Args('sort', { type: () => String, nullable: true }) sort?: string,
  ): Promise<AdminVendorConnection> {
    const result = await this.storesService.findVendors({ page, limit, search, status, sort });
    return {
      items: result.items.map(mapAdminVendorListItem),
      pagination: result.pagination,
    };
  }

  @Query(() => AdminVendorType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.vendors.read')
  async adminVendor(@Args('id') id: string): Promise<AdminVendorType> {
    const vendor = await this.storesService.findVendorById(id);
    return mapAdminVendor(vendor);
  }

  @Query(() => AdminVendorDetailType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.vendors.read')
  async adminVendorDetail(@Args('id') id: string): Promise<AdminVendorDetailType> {
    const vendor = await this.storesService.findVendorById(id);
    const insights = await this.storesService.getVendorInsightsForAdmin(id);
    return {
      ...mapAdminVendor(vendor),
      emailVerified: vendor.emailVerified,
      insights,
    };
  }

  @Mutation(() => AdminVendorType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.stores.update')
  async updateVendorAsAdmin(
    @Args('input') input: UpdateVendorAsAdminInput,
    @CurrentUser('id') adminId: string,
    @CurrentUser('email') adminEmail?: string,
    @Context() context?: GraphqlContext,
  ): Promise<AdminVendorType> {
    const vendor = await this.storesService.updateVendorAsAdmin({
      id: input.id,
      fullName: input.fullName,
      email: input.email,
      isActive: input.isActive,
    });
    const withStores = await this.storesService.findVendorById(vendor.id);

    await this.auditLogsService.log({
      ...this.adminActor(adminId, adminEmail),
      action: AuditAction.VENDOR_UPDATED,
      resourceType: AuditResourceType.VENDOR,
      resourceId: vendor.id,
      metadata: {
        fullName: input.fullName,
        email: input.email,
        isActive: input.isActive,
      },
      ...getAuditRequestContext(context?.req),
    });

    return mapAdminVendor(withStores);
  }

  @Query(() => [StoreShippingOptionType])
  @Public()
  async storeShippingOptions(@Args('storeId') storeId: string): Promise<StoreShippingOptionType[]> {
    const options = await this.shippingOptionsService.findByStore(storeId, true);
    return options.map(mapStoreShippingOption);
  }

  @Query(() => [ShippingProviderType])
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('vendor', 'admin')
  async shippingProviders(
    @Args('includeInactive', { nullable: true }) includeInactive?: boolean,
  ): Promise<ShippingProviderType[]> {
    const providers = await this.shippingProvidersService.findAll(includeInactive ?? false);
    return providers.map(mapShippingProvider);
  }

  @Query(() => [StoreShippingOptionType])
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'vendor')
  async myStoreShippingOptions(
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @CurrentUser('storeId') jwtStoreId?: string,
    @Args('storeId', { nullable: true }) argsStoreId?: string,
  ): Promise<StoreShippingOptionType[]> {
    const storeId = await this.storesService.resolveActorStoreId(
      role,
      userId,
      jwtStoreId,
      argsStoreId,
    );
    await this.storesService.assertStoreAccessIfVendor(role, userId, storeId);
    const options = await this.shippingOptionsService.findByStore(storeId, false);
    return options.map(mapStoreShippingOption);
  }

  @Query(() => [StoreShippingOptionType])
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.stores.read')
  async adminStoreShippingOptions(
    @Args('storeId') storeId: string,
  ): Promise<StoreShippingOptionType[]> {
    const options = await this.shippingOptionsService.findByStoreForAdmin(storeId);
    return options.map(mapStoreShippingOption);
  }

  @Mutation(() => ShippingProviderType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.stores.create')
  async createShippingProvider(
    @Args('input') input: CreateShippingProviderInput,
    @CurrentUser('id') adminId: string,
    @CurrentUser('email') adminEmail?: string,
    @Context() context?: GraphqlContext,
  ): Promise<ShippingProviderType> {
    const provider = await this.shippingProvidersService.create(input);
    await this.auditLogsService.log({
      ...this.adminActor(adminId, adminEmail),
      action: AuditAction.SHIPPING_PROVIDER_CREATED,
      resourceType: AuditResourceType.SHIPPING_PROVIDER,
      resourceId: provider.id,
      metadata: { name: provider.name },
      ...getAuditRequestContext(context?.req),
    });
    return mapShippingProvider(provider);
  }

  @Mutation(() => ShippingProviderType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.stores.update')
  async updateShippingProvider(
    @Args('id') id: string,
    @Args('input') input: UpdateShippingProviderInput,
    @CurrentUser('id') adminId: string,
    @CurrentUser('email') adminEmail?: string,
    @Context() context?: GraphqlContext,
  ): Promise<ShippingProviderType> {
    const provider = await this.shippingProvidersService.update(id, input);
    await this.auditLogsService.log({
      ...this.adminActor(adminId, adminEmail),
      action: AuditAction.SHIPPING_PROVIDER_UPDATED,
      resourceType: AuditResourceType.SHIPPING_PROVIDER,
      resourceId: provider.id,
      metadata: { name: provider.name },
      ...getAuditRequestContext(context?.req),
    });
    return mapShippingProvider(provider);
  }

  @Mutation(() => Boolean)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.stores.update')
  async deleteShippingProvider(
    @Args('id') id: string,
    @CurrentUser('id') adminId: string,
    @CurrentUser('email') adminEmail?: string,
    @Context() context?: GraphqlContext,
  ): Promise<boolean> {
    await this.shippingProvidersService.delete(id);
    await this.auditLogsService.log({
      ...this.adminActor(adminId, adminEmail),
      action: AuditAction.SHIPPING_PROVIDER_DELETED,
      resourceType: AuditResourceType.SHIPPING_PROVIDER,
      resourceId: id,
      ...getAuditRequestContext(context?.req),
    });
    return true;
  }

  @Mutation(() => StoreShippingOptionType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.stores.create')
  async adminCreateStoreShippingOption(
    @Args('storeId') storeId: string,
    @Args('input') input: CreateShippingOptionInput,
  ): Promise<StoreShippingOptionType> {
    const option = await this.shippingOptionsService.create(storeId, input);
    return mapStoreShippingOption(option);
  }

  @Mutation(() => StoreShippingOptionType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.stores.update')
  async adminUpdateStoreShippingOption(
    @Args('id') id: string,
    @Args('input') input: UpdateShippingOptionInput,
  ): Promise<StoreShippingOptionType> {
    const option = await this.shippingOptionsService.adminUpdate(id, input);
    return mapStoreShippingOption(option);
  }

  @Mutation(() => Boolean)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.stores.update')
  async adminDeleteStoreShippingOption(@Args('id') id: string): Promise<boolean> {
    await this.shippingOptionsService.adminDelete(id);
    return true;
  }

  @Query(() => [StoreMemberType])
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff', 'vendor')
  async storeMembers(
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @CurrentUser('storeId') jwtStoreId?: string,
    @Args('storeId', { nullable: true }) argsStoreId?: string,
  ): Promise<StoreMemberType[]> {
    const storeId = await this.storesService.resolveActorStoreId(
      role,
      userId,
      jwtStoreId,
      argsStoreId,
    );
    await this.storesService.assertStoreOwnerIfVendor(role, userId, storeId, {
      adminPermission: 'admin.stores.read',
    });
    const members = await this.storeTeamService.listMembers(storeId);
    return members.map(mapStoreMember);
  }

  @Query(() => [StoreMemberInvitationType])
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'vendor')
  async storeInvitations(
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @CurrentUser('storeId') jwtStoreId?: string,
    @Args('storeId', { nullable: true }) argsStoreId?: string,
  ): Promise<StoreMemberInvitationType[]> {
    const storeId = await this.storesService.resolveActorStoreId(
      role,
      userId,
      jwtStoreId,
      argsStoreId,
    );
    await this.storesService.assertStoreOwnerIfVendor(role, userId, storeId);
    const invitations = await this.storeTeamService.listPendingInvitations(storeId);
    return invitations.map(mapStoreMemberInvitation);
  }

  @Query(() => [VendorInvitationType])
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('vendor', 'admin', 'admin_staff')
  @AllowSuspendedStore()
  async myPendingVendorInvitations(
    @CurrentUser('email') email: string,
  ): Promise<VendorInvitationType[]> {
    if (!email) {
      return [];
    }
    const invitations = await this.vendorInvitationService.findPendingForEmail(email);
    return invitations.map((invitation) => ({
      id: invitation.id,
      email: invitation.email,
      status: invitation.status,
      token: invitation.token,
      expiresAt: invitation.expiresAt.toISOString(),
    }));
  }

  @Query(() => [MyPendingStoreInvitationType])
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('vendor', 'admin', 'admin_staff')
  @AllowSuspendedStore()
  async myPendingStoreInvitations(
    @CurrentUser('email') email: string,
  ): Promise<MyPendingStoreInvitationType[]> {
    if (!email) {
      return [];
    }
    const invitations = await this.storeTeamService.listPendingInvitationsForEmail(email);
    return invitations.map(mapMyPendingStoreInvitation);
  }

  @Query(() => MyStoreType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'vendor')
  async myStore(
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @CurrentUser('storeId') jwtStoreId?: string,
    @Args('storeId', { nullable: true }) argsStoreId?: string,
  ): Promise<MyStoreType> {
    const storeId = await this.storesService.resolveActorStoreId(
      role,
      userId,
      jwtStoreId,
      argsStoreId,
    );
    await this.storesService.assertStoreAccessIfVendor(role, userId, storeId);
    const includePayout =
      role === 'admin' || (await this.storesService.isStoreOwner(userId, storeId));
    const store = await this.storesService.findOne(storeId);
    return mapMyStore(store, includePayout);
  }

  @Mutation(() => StoreMemberInvitationType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'vendor')
  async inviteStoreMember(
    @Args('input') input: InviteStoreMemberInput,
    @CurrentUser('role') role: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('storeId') jwtStoreId?: string,
    @Args('storeId', { nullable: true }) argsStoreId?: string,
  ): Promise<StoreMemberInvitationType> {
    const storeId = await this.storesService.resolveActorStoreId(
      role,
      userId,
      jwtStoreId,
      argsStoreId,
    );
    await this.storesService.assertStoreOwnerIfVendor(role, userId, storeId);
    const invitation = await this.storeTeamService.inviteMember(storeId, userId, input.email, {
      role: input.role,
      storeRoleId: input.storeRoleId,
    });
    return mapStoreMemberInvitation(invitation);
  }

  @Query(() => StoreInvitationPreviewType)
  @Public()
  async getStoreInvitationByToken(
    @Args('token') token: string,
  ): Promise<StoreInvitationPreviewType> {
    const preview = await this.storeTeamService.getInvitationByToken(token);
    return {
      storeName: preview.storeName,
      email: preview.email,
      role: preview.role,
      expiresAt: preview.expiresAt.toISOString(),
      userExists: preview.userExists,
    };
  }

  @Mutation(() => VendorAuthPayload)
  @Public()
  @UseGuards(AuthRateLimitGuard)
  async acceptStoreMemberInvitation(
    @Args('input') input: AcceptStoreMemberInvitationInput,
    @Context() context?: GraphqlContext,
  ): Promise<VendorAuthPayload> {
    const member = await this.storeTeamService.acceptInvitationAsNewUser(
      input.token,
      input.password,
      input.fullName,
    );

    const email = member.user?.email;
    if (!email) {
      throw new BadRequestException({
        code: 'USER_NOT_FOUND',
        message: 'User not found',
      });
    }

    const result = await this.authService.login(
      {
        email,
        password: input.password,
      },
      context?.req,
    );

    return {
      tokens: {
        accessToken: result.accessToken,
        refreshToken: result.refreshToken,
      },
      user: result.user as UserProfile,
    };
  }

  @Mutation(() => StoreMemberType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('vendor', 'admin', 'admin_staff')
  @AllowSuspendedStore()
  async acceptStoreInvitation(
    @Args('token') token: string,
    @CurrentUser('id') userId: string,
  ): Promise<StoreMemberType> {
    const member = await this.storeTeamService.acceptInvitation(token, userId);
    return mapStoreMember(member);
  }

  @Mutation(() => Boolean)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff', 'vendor')
  async removeStoreMember(
    @Args('memberId') memberId: string,
    @CurrentUser('role') role: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('email') actorEmail: string | undefined,
    @CurrentUser('storeId') jwtStoreId?: string,
    @Args('storeId', { nullable: true }) argsStoreId?: string,
    @Context() context?: GraphqlContext,
  ): Promise<boolean> {
    const storeId = await this.storesService.resolveActorStoreId(
      role,
      userId,
      jwtStoreId,
      argsStoreId,
    );
    await this.storesService.assertStoreOwnerIfVendor(role, userId, storeId, {
      vendorPermission: 'vendor.team.remove',
      adminPermission: 'admin.stores.update',
    });
    const removed = await this.storeTeamService.removeMember(storeId, memberId);

    const isAdminActor = role === 'admin' || role === 'admin_staff' || role === 'marketing';
    await this.auditLogsService.log({
      actorType: isAdminActor ? AuditActorType.ADMIN : AuditActorType.VENDOR,
      actorId: userId,
      actorLabel: actorEmail ?? null,
      action: AuditAction.STORE_MEMBER_REMOVED,
      resourceType: AuditResourceType.STORE,
      resourceId: storeId,
      metadata: {
        memberId,
        targetUserId: removed.userId,
        targetEmail: removed.email,
        targetRole: removed.role,
      },
      ...getAuditRequestContext(context?.req),
    });

    return true;
  }

  @Mutation(() => StoreMemberType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'vendor')
  async updateStoreMemberRole(
    @Args('input') input: UpdateStoreMemberRoleInput,
    @CurrentUser('role') role: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('storeId') jwtStoreId?: string,
    @Args('storeId', { nullable: true }) argsStoreId?: string,
  ): Promise<StoreMemberType> {
    const storeId = await this.storesService.resolveActorStoreId(
      role,
      userId,
      jwtStoreId,
      argsStoreId,
    );
    await this.storesService.assertStoreOwnerIfVendor(role, userId, storeId);
    const member = await this.storeTeamService.updateMemberRole(storeId, input.memberId, {
      role: input.role,
      storeRoleId: input.storeRoleId,
    });
    return mapStoreMember(member);
  }

  @Mutation(() => StoreMemberInvitationType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'vendor')
  async revokeStoreInvitation(
    @Args('invitationId') invitationId: string,
    @CurrentUser('role') role: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('storeId') jwtStoreId?: string,
    @Args('storeId', { nullable: true }) argsStoreId?: string,
  ): Promise<StoreMemberInvitationType> {
    const storeId = await this.storesService.resolveActorStoreId(
      role,
      userId,
      jwtStoreId,
      argsStoreId,
    );
    await this.storesService.assertStoreOwnerIfVendor(role, userId, storeId);
    const invitation = await this.storeTeamService.revokeInvitation(storeId, invitationId);
    return mapStoreMemberInvitation(invitation);
  }

  @Mutation(() => Boolean)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('vendor', 'admin', 'admin_staff')
  @AllowSuspendedStore()
  async declineStoreInvitation(
    @Args('token') token: string,
    @CurrentUser('id') userId: string,
  ): Promise<boolean> {
    await this.storeTeamService.declineInvitation(token, userId);
    return true;
  }

  @Mutation(() => MyStoreType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'vendor')
  async updateStore(
    @Args('input') input: UpdateStoreSettingsInput,
    @CurrentUser('role') role: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('storeId') jwtStoreId?: string,
    @Args('storeId', { nullable: true }) argsStoreId?: string,
  ): Promise<MyStoreType> {
    const storeId = await this.storesService.resolveActorStoreId(
      role,
      userId,
      jwtStoreId,
      argsStoreId,
    );
    await this.storesService.assertStoreOwnerIfVendor(role, userId, storeId);
    const store = await this.storesService.updateStoreSettings(storeId, input);
    return mapMyStore(store, true);
  }

  @Mutation(() => MyStoreType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'vendor')
  async updateStorePayout(
    @Args('input') input: UpdateStorePayoutInput,
    @CurrentUser('role') role: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('storeId') jwtStoreId?: string,
    @Args('storeId', { nullable: true }) argsStoreId?: string,
  ): Promise<MyStoreType> {
    const storeId = await this.storesService.resolveActorStoreId(
      role,
      userId,
      jwtStoreId,
      argsStoreId,
    );
    await this.storesService.assertStoreOwnerIfVendor(role, userId, storeId);
    const store = await this.storesService.updateStorePayout(storeId, input);
    return mapMyStore(store, true);
  }

  @Mutation(() => AdminStoreType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.stores.update')
  async verifyStoreBankAccount(
    @Args('storeId') storeId: string,
    @CurrentUser('id') adminId: string,
    @Context() context?: GraphqlContext,
  ): Promise<AdminStoreType> {
    const store = await this.storesService.verifyStoreBankAccount(storeId, adminId, context?.req);
    return mapAdminStore(store);
  }

  @Mutation(() => AdminStoreType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.stores.update')
  async rejectStoreBankAccount(
    @Args('storeId') storeId: string,
    @Args('reason') reason: string,
    @CurrentUser('id') adminId: string,
    @Context() context?: GraphqlContext,
  ): Promise<AdminStoreType> {
    const store = await this.storesService.rejectStoreBankAccount(
      storeId,
      reason,
      adminId,
      context?.req,
    );
    return mapAdminStore(store);
  }

  @Mutation(() => StoreShippingOptionType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'vendor')
  async createShippingOption(
    @Args('input') input: CreateShippingOptionInput,
    @CurrentUser('role') role: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('storeId') jwtStoreId?: string,
    @Args('storeId', { nullable: true }) argsStoreId?: string,
  ): Promise<StoreShippingOptionType> {
    const storeId = await this.storesService.resolveActorStoreId(
      role,
      userId,
      jwtStoreId,
      argsStoreId,
    );
    await this.storesService.assertStoreOwnerIfVendor(role, userId, storeId);
    const option = await this.shippingOptionsService.create(storeId, input);
    return mapStoreShippingOption(option);
  }

  @Mutation(() => StoreShippingOptionType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'vendor')
  async updateShippingOption(
    @Args('id') id: string,
    @Args('input') input: UpdateShippingOptionInput,
    @CurrentUser('role') role: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('storeId') jwtStoreId?: string,
    @Args('storeId', { nullable: true }) argsStoreId?: string,
  ): Promise<StoreShippingOptionType> {
    const storeId = await this.storesService.resolveActorStoreId(
      role,
      userId,
      jwtStoreId,
      argsStoreId,
    );
    await this.storesService.assertStoreOwnerIfVendor(role, userId, storeId);
    const option = await this.shippingOptionsService.update(id, storeId, input);
    return mapStoreShippingOption(option);
  }

  @Mutation(() => Boolean)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'vendor')
  async deleteShippingOption(
    @Args('id') id: string,
    @CurrentUser('role') role: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('storeId') jwtStoreId?: string,
    @Args('storeId', { nullable: true }) argsStoreId?: string,
  ): Promise<boolean> {
    const storeId = await this.storesService.resolveActorStoreId(
      role,
      userId,
      jwtStoreId,
      argsStoreId,
    );
    await this.storesService.assertStoreOwnerIfVendor(role, userId, storeId);
    await this.shippingOptionsService.delete(id, storeId);
    return true;
  }

  @Mutation(() => StoreReactivationRequestType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('vendor')
  @AllowSuspendedStore()
  async submitStoreReactivationRequest(
    @Args('input') input: SubmitStoreReactivationRequestInput,
    @CurrentUser('id') userId: string,
  ): Promise<StoreReactivationRequestType> {
    const request = await this.storeReactivationRequestService.submit(userId, {
      storeId: input.storeId,
      title: input.title,
      content: input.content,
      mediaUrls: input.mediaUrls,
    });
    return mapStoreReactivationRequest(request);
  }

  @Query(() => [StoreReactivationRequestType])
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'vendor')
  @AllowSuspendedStore()
  async storeReactivationRequests(
    @Args('storeId') storeId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
  ): Promise<StoreReactivationRequestType[]> {
    await this.storesService.assertStoreManagerIfVendor(role, userId, storeId);
    const requests = await this.storeReactivationRequestService.findByStore(storeId);
    return requests.map(mapStoreReactivationRequest);
  }

  @Query(() => [StoreReactivationRequestType])
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.reactivation.read')
  async adminStoreReactivationRequests(
    @Args('status', { nullable: true }) status?: string,
  ): Promise<StoreReactivationRequestType[]> {
    const resolvedStatus = status ? (status as StoreReactivationRequestStatus) : undefined;
    const requests = await this.storeReactivationRequestService.findForAdmin(resolvedStatus);
    return requests.map(mapStoreReactivationRequest);
  }

  @Mutation(() => StoreReactivationRequestType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.reactivation.review')
  async approveStoreReactivationRequest(
    @Args('id') id: string,
    @CurrentUser('id') adminId: string,
    @CurrentUser('email') adminEmail?: string,
    @Context() context?: GraphqlContext,
  ): Promise<StoreReactivationRequestType> {
    const request = await this.storeReactivationRequestService.approve(id, adminId);
    // Distinct from store.reactivated written inside StoresService.reactivate.
    await this.auditLogsService.log({
      ...this.adminActor(adminId, adminEmail),
      action: AuditAction.STORE_REACTIVATION_APPROVED,
      resourceType: AuditResourceType.REACTIVATION_REQUEST,
      resourceId: request.id,
      metadata: {
        storeId: request.storeId,
        reactivationRequestId: request.id,
      },
      ...getAuditRequestContext(context?.req),
    });
    return mapStoreReactivationRequest(request);
  }

  @Mutation(() => StoreReactivationRequestType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.reactivation.review')
  async rejectStoreReactivationRequest(
    @Args('input') input: RejectStoreReactivationRequestInput,
    @CurrentUser('id') adminId: string,
    @CurrentUser('email') adminEmail?: string,
    @Context() context?: GraphqlContext,
  ): Promise<StoreReactivationRequestType> {
    const request = await this.storeReactivationRequestService.reject(
      input.id,
      adminId,
      input.reviewNote,
    );
    await this.auditLogsService.log({
      ...this.adminActor(adminId, adminEmail),
      action: AuditAction.STORE_REACTIVATION_REJECTED,
      resourceType: AuditResourceType.REACTIVATION_REQUEST,
      resourceId: request.id,
      metadata: {
        storeId: request.storeId,
        reactivationRequestId: request.id,
        ...(input.reviewNote != null ? { reviewNote: input.reviewNote } : {}),
      },
      ...getAuditRequestContext(context?.req),
    });
    return mapStoreReactivationRequest(request);
  }
}
