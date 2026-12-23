import { Args, Context, Int, Mutation, Query, Resolver } from '@nestjs/graphql';
import { BadRequestException, ForbiddenException, UseGuards } from '@nestjs/common';
import { PromotionsService } from './promotions.service';
import { Public, CurrentUser, Roles, RequireAdminPermission } from '../../common/decorators';
import {
  isFullPlatformAdmin,
  isPlatformMarketingStaff,
} from '../../common/utils/platform-roles.util';
import { IamService } from '../iam/iam.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Promotion, PromotionScope } from '../../database/entities/promotion.entity';
import {
  PromotionType as PromotionGraphqlType,
  PromotionConnection,
  PromotionValidationResult,
  ValidatePromotionsResult,
  PreviewStackedPromotionsResult,
} from '../../graphql/models/types';
import { mapPromotion } from '../../graphql/models/mappers';
import {
  CreatePromotionInput,
  UpdatePromotionInput,
  ValidatePromotionInput,
  ValidatePromotionsInput,
  PreviewStackedPromotionsInput,
} from './promotions.inputs';
import { StoresService } from '../stores/stores.service';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { AuditAction, AuditResourceType } from '../audit-logs/audit-log.constants';
import { getAuditRequestContext } from '../audit-logs/audit-request-context';
import { AuditActorType } from '../../database/entities/audit-log.entity';
import type { GraphqlContext } from '../../graphql/loaders/graphql-context.types';
import { normalizeThaiPhoneToLocal } from '../../common/utils/phone.util';
import type { PromotionCustomerIdentity } from './promotions.service';

@Resolver()
export class PromotionsResolver {
  constructor(
    private readonly promotionsService: PromotionsService,
    private readonly storesService: StoresService,
    private readonly auditLogsService: AuditLogsService,
    private readonly iamService: IamService,
  ) {}

  private async assertPlatformPromotionWrite(userId: string, role: string): Promise<void> {
    if (isFullPlatformAdmin(role)) {
      return;
    }
    const perms = await this.iamService.resolveAdminPermissions(userId, role);
    this.iamService.assertAdminPermission(perms, 'admin.promotions.write', false);
  }

  private resolveValidatePromotionCustomer(
    customerId: string | undefined,
    guestPhone: string | undefined,
  ): PromotionCustomerIdentity | undefined {
    if (customerId) {
      return { customerId };
    }
    const trimmed = guestPhone?.trim();
    if (!trimmed) {
      return undefined;
    }
    const normalized = normalizeThaiPhoneToLocal(trimmed);
    return normalized ? { guestPhone: normalized } : undefined;
  }

  private async logPromotionAudit(
    adminId: string,
    adminEmail: string | undefined,
    action: string,
    promotion: Promotion,
    req?: unknown,
  ): Promise<void> {
    await this.auditLogsService.log({
      actorType: AuditActorType.ADMIN,
      actorId: adminId,
      actorLabel: adminEmail ?? null,
      action,
      resourceType: AuditResourceType.PROMOTION,
      resourceId: promotion.id,
      metadata: { scope: promotion.scope, isActive: promotion.isActive },
      ...getAuditRequestContext(req),
    });
  }

  @Query(() => PromotionValidationResult)
  @Public()
  async validatePromotion(
    @Args('input') input: ValidatePromotionInput,
    @CurrentUser('id') customerId?: string,
  ): Promise<PromotionValidationResult> {
    const { promotion, discountAmount, freeUnits, ineligibilityReason } =
      await this.promotionsService.validateCode(
        input.code,
        input.subtotal,
        input.storeId,
        this.resolveValidatePromotionCustomer(customerId, input.guestPhone),
        { mode: 'preview', lines: input.lines, shippingFee: input.shippingFee },
      );
    return {
      code: promotion.code,
      name: promotion.name,
      type: promotion.type,
      discountAmount,
      ineligibilityReason: ineligibilityReason ?? null,
      freeUnits: freeUnits ?? 0,
    };
  }

  @Mutation(() => PreviewStackedPromotionsResult)
  @Public()
  async previewStackedPromotions(
    @Args('input') input: PreviewStackedPromotionsInput,
    @CurrentUser('id') customerId?: string,
  ): Promise<PreviewStackedPromotionsResult> {
    const storeShippingFees = input.storeShippingFees?.length
      ? new Map(input.storeShippingFees.map((row) => [row.storeId, row.shippingFee]))
      : undefined;

    return this.promotionsService.previewStackedPromotions(
      input.subtotal,
      input.platformPromotionCodes,
      input.storePromotionCodes,
      this.resolveValidatePromotionCustomer(customerId, input.guestPhone),
      {
        mode: 'apply',
        lines: input.lines,
        shippingFee: input.shippingFee,
        storeShippingFees,
      },
    );
  }

  @Query(() => ValidatePromotionsResult)
  @Public()
  async validatePromotions(
    @Args('input') input: ValidatePromotionsInput,
    @CurrentUser('id') customerId?: string,
  ): Promise<ValidatePromotionsResult> {
    return this.promotionsService.validatePromotionsBatch(
      input.promotions.map((t) => ({ id: t.id, code: t.code })),
      input.subtotal,
      input.storeId,
      customerId ? { customerId } : undefined,
      input.lines,
      input.shippingFee,
    );
  }

  @Query(() => [PromotionGraphqlType])
  @Public()
  async activeStorePromotions(@Args('storeId') storeId: string): Promise<PromotionGraphqlType[]> {
    const promotions = await this.promotionsService.findActiveForStore(storeId);
    return promotions.map(mapPromotion);
  }

  @Query(() => [PromotionGraphqlType])
  @Public()
  async activePlatformPromotions(): Promise<PromotionGraphqlType[]> {
    const promotions = await this.promotionsService.findActive();
    return promotions.map(mapPromotion);
  }

  @Query(() => PromotionGraphqlType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff', 'vendor')
  async promotion(
    @Args('id') id: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
  ): Promise<PromotionGraphqlType> {
    const found = await this.promotionsService.findOne(id);
    if (role === 'vendor') {
      if (!found.storeId) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'Cannot view this promotion',
        });
      }
      await this.storesService.assertStoreAccessIfVendor(role, userId, found.storeId);
    }
    return mapPromotion(found);
  }

  @Query(() => PromotionConnection)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff', 'vendor')
  async storePromotions(
    @Args('storeId') storeId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Args('page', { type: () => Int, nullable: true, defaultValue: 1 }) page?: number,
    @Args('limit', { type: () => Int, nullable: true, defaultValue: 20 }) limit?: number,
  ): Promise<PromotionConnection> {
    await this.storesService.assertStoreAccessIfVendor(role, userId, storeId);
    const result = await this.promotionsService.findByStore(storeId, page, limit);
    return {
      items: result.items.map(mapPromotion),
      pagination: result.pagination,
    };
  }

  @Query(() => PromotionConnection)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.promotions.read')
  async platformPromotions(
    @Args('page', { type: () => Int, nullable: true, defaultValue: 1 }) page?: number,
    @Args('limit', { type: () => Int, nullable: true, defaultValue: 20 }) limit?: number,
  ): Promise<PromotionConnection> {
    const result = await this.promotionsService.findPlatform(page, limit);
    return {
      items: result.items.map(mapPromotion),
      pagination: result.pagination,
    };
  }

  @Mutation(() => PromotionGraphqlType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff', 'vendor')
  async createPromotion(
    @Args('input') input: CreatePromotionInput,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @CurrentUser('storeId') storeId?: string,
    @CurrentUser('email') email?: string,
    @Context() context?: GraphqlContext,
  ): Promise<PromotionGraphqlType> {
    if (isPlatformMarketingStaff(role)) {
      await this.assertPlatformPromotionWrite(userId, role);
      if (input.storeId?.trim()) {
        const targetStoreId = input.storeId.trim();
        await this.storesService.assertStoreExists(targetStoreId);
        const promotion = await this.promotionsService.create(
          input,
          PromotionScope.STORE,
          targetStoreId,
        );
        await this.logPromotionAudit(
          userId,
          email,
          AuditAction.PROMOTION_CREATED,
          promotion,
          context?.req,
        );
        return mapPromotion(promotion);
      }
      const promotion = await this.promotionsService.create(input, PromotionScope.PLATFORM);
      await this.logPromotionAudit(
        userId,
        email,
        AuditAction.PROMOTION_CREATED,
        promotion,
        context?.req,
      );
      return mapPromotion(promotion);
    }

    const targetStoreId = input.storeId ?? storeId;
    if (!targetStoreId) {
      throw new BadRequestException({
        code: 'NO_STORE_SELECTED',
        message: 'Store ID required for vendor promotions',
      });
    }
    await this.storesService.assertStoreAccess(userId, targetStoreId);
    const promotion = await this.promotionsService.create(
      input,
      PromotionScope.STORE,
      targetStoreId,
    );
    return mapPromotion(promotion);
  }

  @Mutation(() => PromotionGraphqlType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff', 'vendor')
  async updatePromotion(
    @Args('id') id: string,
    @Args('input') input: UpdatePromotionInput,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @CurrentUser('storeId') storeId?: string,
    @CurrentUser('email') email?: string,
    @Context() context?: GraphqlContext,
  ): Promise<PromotionGraphqlType> {
    const promotion = await this.promotionsService.findOne(id);
    if (role === 'vendor') {
      await this.storesService.assertStoreAccess(userId, promotion.storeId!);
      this.promotionsService.assertCanManage(promotion, PromotionScope.STORE, storeId);
    } else if (promotion.scope === PromotionScope.STORE) {
      if (promotion.storeId) {
        await this.storesService.assertStoreExists(promotion.storeId);
      }
      this.promotionsService.assertCanManage(promotion, PromotionScope.STORE);
    } else {
      this.promotionsService.assertCanManage(promotion, PromotionScope.PLATFORM);
    }
    const updated = await this.promotionsService.update(id, input);
    if (isPlatformMarketingStaff(role)) {
      await this.assertPlatformPromotionWrite(userId, role);
      await this.logPromotionAudit(
        userId,
        email,
        AuditAction.PROMOTION_UPDATED,
        updated,
        context?.req,
      );
    }
    return mapPromotion(updated);
  }

  @Mutation(() => Boolean)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff', 'vendor')
  async deletePromotion(
    @Args('id') id: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @CurrentUser('storeId') storeId?: string,
    @CurrentUser('email') email?: string,
    @Context() context?: GraphqlContext,
  ): Promise<boolean> {
    const promotion = await this.promotionsService.findOne(id);
    if (role === 'vendor') {
      await this.storesService.assertStoreAccess(userId, promotion.storeId!);
      this.promotionsService.assertCanManage(promotion, PromotionScope.STORE, storeId);
    } else if (promotion.scope === PromotionScope.STORE) {
      if (promotion.storeId) {
        await this.storesService.assertStoreExists(promotion.storeId);
      }
      this.promotionsService.assertCanManage(promotion, PromotionScope.STORE);
    } else {
      this.promotionsService.assertCanManage(promotion, PromotionScope.PLATFORM);
    }
    await this.promotionsService.softDelete(id);
    if (isPlatformMarketingStaff(role)) {
      await this.assertPlatformPromotionWrite(userId, role);
      await this.logPromotionAudit(
        userId,
        email,
        AuditAction.PROMOTION_DELETED,
        promotion,
        context?.req,
      );
    }
    return true;
  }

  @Mutation(() => PromotionGraphqlType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff', 'vendor')
  async togglePromotion(
    @Args('id') id: string,
    @Args('isActive') isActive: boolean,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @CurrentUser('storeId') storeId?: string,
    @CurrentUser('email') email?: string,
    @Context() context?: GraphqlContext,
  ): Promise<PromotionGraphqlType> {
    const promotion = await this.promotionsService.findOne(id);
    if (role === 'vendor') {
      await this.storesService.assertStoreAccess(userId, promotion.storeId!);
      this.promotionsService.assertCanManage(promotion, PromotionScope.STORE, storeId);
    } else if (promotion.scope === PromotionScope.STORE) {
      if (promotion.storeId) {
        await this.storesService.assertStoreExists(promotion.storeId);
      }
      this.promotionsService.assertCanManage(promotion, PromotionScope.STORE);
    } else {
      this.promotionsService.assertCanManage(promotion, PromotionScope.PLATFORM);
    }
    const updated = await this.promotionsService.toggle(id, isActive);
    if (isPlatformMarketingStaff(role)) {
      await this.assertPlatformPromotionWrite(userId, role);
      await this.logPromotionAudit(
        userId,
        email,
        AuditAction.PROMOTION_TOGGLED,
        updated,
        context?.req,
      );
    }
    return mapPromotion(updated);
  }
}
