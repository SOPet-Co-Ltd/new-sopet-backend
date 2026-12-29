import { Args, Field, InputType, Mutation, ObjectType, Query, Resolver } from '@nestjs/graphql';
import { ArrayNotEmpty, IsArray, IsString, MinLength } from 'class-validator';
import { IamService } from './iam.service';
import { AdminRolesService } from './admin-roles.service';
import { StoreRolesService } from './store-roles.service';
import { ADMIN_PERMISSION_CATALOG } from './catalog/admin-permissions';
import { VENDOR_PERMISSION_CATALOG } from './catalog/vendor-permissions';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { UseGuards } from '@nestjs/common';
import {
  CurrentUser,
  RequireAdminPermission,
  RequireStorePermission,
  Roles,
} from '../../common/decorators';

@ObjectType()
export class PermissionDefinitionType {
  @Field()
  id!: string;

  @Field()
  labelTh!: string;

  @Field(() => String, { nullable: true })
  descriptionTh?: string;
}

@ObjectType()
export class PermissionSectionType {
  @Field()
  id!: string;

  @Field()
  labelTh!: string;

  @Field(() => [PermissionDefinitionType])
  permissions!: PermissionDefinitionType[];
}

@ObjectType()
export class PermissionCatalogType {
  @Field()
  domain!: string;

  @Field(() => [PermissionSectionType])
  sections!: PermissionSectionType[];
}

@ObjectType()
export class IamRoleType {
  @Field()
  id!: string;

  @Field()
  name!: string;

  @Field()
  isPreset!: boolean;

  @Field(() => String, { nullable: true })
  presetKey?: string | null;

  @Field(() => [String])
  permissionIds!: string[];
}

@ObjectType()
export class MyPermissionsPayload {
  @Field()
  isOwner!: boolean;

  @Field(() => [String])
  permissions!: string[];
}

@InputType()
export class UpsertIamRoleInput {
  @Field()
  @IsString()
  @MinLength(1)
  name!: string;

  @Field(() => [String])
  @IsArray()
  @ArrayNotEmpty()
  permissionIds!: string[];
}

@Resolver()
@UseGuards(JwtAuthGuard, RolesGuard)
export class IamResolver {
  constructor(
    private readonly iamService: IamService,
    private readonly adminRolesService: AdminRolesService,
    private readonly storeRolesService: StoreRolesService,
  ) {}

  @Query(() => PermissionCatalogType)
  @Roles('admin', 'admin_staff')
  adminPermissionCatalog(): PermissionCatalogType {
    return {
      domain: ADMIN_PERMISSION_CATALOG.domain,
      sections: ADMIN_PERMISSION_CATALOG.sections.map((s) => ({
        id: s.id,
        labelTh: s.labelTh,
        permissions: s.permissions.map((p) => ({
          id: p.id,
          labelTh: p.labelTh,
          descriptionTh: p.descriptionTh,
        })),
      })),
    };
  }

  @Query(() => PermissionCatalogType)
  @Roles('admin', 'admin_staff', 'vendor')
  storePermissionCatalog(): PermissionCatalogType {
    return {
      domain: VENDOR_PERMISSION_CATALOG.domain,
      sections: VENDOR_PERMISSION_CATALOG.sections.map((s) => ({
        id: s.id,
        labelTh: s.labelTh,
        permissions: s.permissions.map((p) => ({
          id: p.id,
          labelTh: p.labelTh,
          descriptionTh: p.descriptionTh,
        })),
      })),
    };
  }

  @Query(() => [IamRoleType])
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.roles.read')
  async adminRoles(): Promise<IamRoleType[]> {
    const roles = await this.adminRolesService.listRoles();
    const result: IamRoleType[] = [];
    for (const role of roles) {
      const { permissionIds } = await this.adminRolesService.getRoleWithPermissions(role.id);
      result.push({
        id: role.id,
        name: role.name,
        isPreset: role.isPreset,
        presetKey: role.presetKey,
        permissionIds,
      });
    }
    return result;
  }

  @Query(() => IamRoleType)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.roles.read')
  async adminRole(@Args('roleId') roleId: string): Promise<IamRoleType> {
    const { role, permissionIds } = await this.adminRolesService.getRoleWithPermissions(roleId);
    return {
      id: role.id,
      name: role.name,
      isPreset: role.isPreset,
      presetKey: role.presetKey,
      permissionIds,
    };
  }

  @Mutation(() => IamRoleType)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.roles.manage')
  async createAdminRole(
    @CurrentUser('id') actorId: string,
    @CurrentUser('role') actorRole: string,
    @Args('input') input: UpsertIamRoleInput,
  ): Promise<IamRoleType> {
    const role = await this.adminRolesService.createRole(
      actorId,
      actorRole,
      input.name,
      input.permissionIds,
    );
    const { permissionIds } = await this.adminRolesService.getRoleWithPermissions(role.id);
    return {
      id: role.id,
      name: role.name,
      isPreset: role.isPreset,
      presetKey: role.presetKey,
      permissionIds,
    };
  }

  @Mutation(() => IamRoleType)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.roles.manage')
  async updateAdminRole(
    @CurrentUser('id') actorId: string,
    @CurrentUser('role') actorRole: string,
    @Args('roleId') roleId: string,
    @Args('input') input: UpsertIamRoleInput,
  ): Promise<IamRoleType> {
    const role = await this.adminRolesService.updateRole(
      actorId,
      actorRole,
      roleId,
      input.name,
      input.permissionIds,
    );
    const { permissionIds } = await this.adminRolesService.getRoleWithPermissions(role.id);
    return {
      id: role.id,
      name: role.name,
      isPreset: role.isPreset,
      presetKey: role.presetKey,
      permissionIds,
    };
  }

  @Mutation(() => Boolean)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.roles.manage')
  async deleteAdminRole(
    @CurrentUser('role') actorRole: string,
    @Args('roleId') roleId: string,
  ): Promise<boolean> {
    return this.adminRolesService.deleteRole(actorRole, roleId);
  }

  @Mutation(() => IamRoleType)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.roles.manage')
  async resetAdminRolePreset(
    @CurrentUser('role') actorRole: string,
    @Args('roleId') roleId: string,
  ): Promise<IamRoleType> {
    const role = await this.adminRolesService.resetPreset(actorRole, roleId);
    const { permissionIds } = await this.adminRolesService.getRoleWithPermissions(role.id);
    return {
      id: role.id,
      name: role.name,
      isPreset: role.isPreset,
      presetKey: role.presetKey,
      permissionIds,
    };
  }

  @Query(() => MyPermissionsPayload)
  @Roles('admin', 'admin_staff', 'marketing')
  async myAdminPermissions(@CurrentUser('id') userId: string, @CurrentUser('role') role: string) {
    const isOwner = this.iamService.isPlatformOwner(role);
    const perms = await this.iamService.resolveAdminPermissions(userId, role);
    return { isOwner, permissions: [...perms] };
  }

  @Query(() => MyPermissionsPayload)
  @Roles('vendor', 'admin', 'admin_staff')
  async myStorePermissions(
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Args('storeId', { nullable: true, type: () => String }) storeId?: string,
    @CurrentUser('storeId') jwtStoreId?: string,
  ) {
    const resolvedStoreId = storeId ?? jwtStoreId;
    if (!resolvedStoreId) {
      return { isOwner: false, permissions: [] };
    }
    const isOwner = await this.iamService.isStoreOwner(userId, resolvedStoreId);
    const perms = await this.iamService.resolveStorePermissions(userId, resolvedStoreId, role);
    return { isOwner, permissions: [...perms] };
  }

  @Query(() => [IamRoleType])
  @Roles('admin', 'admin_staff', 'vendor')
  @RequireStorePermission('vendor.roles.read')
  async storeRoles(
    @Args('storeId', { nullable: true, type: () => String }) storeIdArg?: string,
    @CurrentUser('storeId') jwtStoreId?: string,
  ) {
    const storeId = storeIdArg ?? jwtStoreId;
    const roles = await this.storeRolesService.listRolesForStore(storeId!);
    const result: IamRoleType[] = [];
    for (const role of roles) {
      const { permissionIds } = await this.storeRolesService.getRoleWithPermissions(
        storeId!,
        role.id,
      );
      result.push({
        id: role.id,
        name: role.name,
        isPreset: role.isPreset,
        presetKey: role.presetKey,
        permissionIds,
      });
    }
    return result;
  }

  @Mutation(() => IamRoleType)
  @Roles('admin', 'admin_staff', 'vendor')
  @RequireStorePermission('vendor.roles.manage')
  async createStoreRole(
    @CurrentUser('id') actorId: string,
    @CurrentUser('role') actorRole: string,
    @Args('storeId', { nullable: true, type: () => String }) storeIdArg: string | undefined,
    @CurrentUser('storeId') jwtStoreId: string | undefined,
    @Args('input') input: UpsertIamRoleInput,
  ): Promise<IamRoleType> {
    const storeId = storeIdArg ?? jwtStoreId!;
    const role = await this.storeRolesService.createRole(
      actorId,
      storeId,
      actorRole,
      input.name,
      input.permissionIds,
    );
    const { permissionIds } = await this.storeRolesService.getRoleWithPermissions(storeId, role.id);
    return {
      id: role.id,
      name: role.name,
      isPreset: role.isPreset,
      presetKey: role.presetKey,
      permissionIds,
    };
  }

  @Mutation(() => IamRoleType)
  @Roles('admin', 'admin_staff', 'vendor')
  @RequireStorePermission('vendor.roles.manage')
  async updateStoreRole(
    @CurrentUser('id') actorId: string,
    @CurrentUser('role') actorRole: string,
    @Args('roleId') roleId: string,
    @Args('storeId', { nullable: true, type: () => String }) storeIdArg: string | undefined,
    @CurrentUser('storeId') jwtStoreId: string | undefined,
    @Args('input') input: UpsertIamRoleInput,
  ): Promise<IamRoleType> {
    const storeId = storeIdArg ?? jwtStoreId!;
    const role = await this.storeRolesService.updateRole(
      actorId,
      storeId,
      actorRole,
      roleId,
      input.name,
      input.permissionIds,
    );
    const { permissionIds } = await this.storeRolesService.getRoleWithPermissions(storeId, role.id);
    return {
      id: role.id,
      name: role.name,
      isPreset: role.isPreset,
      presetKey: role.presetKey,
      permissionIds,
    };
  }

  @Mutation(() => Boolean)
  @Roles('admin', 'admin_staff', 'vendor')
  @RequireStorePermission('vendor.roles.manage')
  async deleteStoreRole(
    @CurrentUser('id') actorId: string,
    @CurrentUser('role') actorRole: string,
    @Args('roleId') roleId: string,
    @Args('storeId', { nullable: true, type: () => String }) storeIdArg?: string,
    @CurrentUser('storeId') jwtStoreId?: string,
  ): Promise<boolean> {
    const storeId = storeIdArg ?? jwtStoreId!;
    return this.storeRolesService.deleteRole(actorId, storeId, actorRole, roleId);
  }

  @Mutation(() => IamRoleType)
  @Roles('admin', 'admin_staff', 'vendor')
  @RequireStorePermission('vendor.roles.manage')
  async resetStoreRolePreset(
    @CurrentUser('id') actorId: string,
    @CurrentUser('role') actorRole: string,
    @Args('roleId') roleId: string,
    @Args('storeId', { nullable: true, type: () => String }) storeIdArg?: string,
    @CurrentUser('storeId') jwtStoreId?: string,
  ): Promise<IamRoleType> {
    const storeId = storeIdArg ?? jwtStoreId!;
    const role = await this.storeRolesService.resetPreset(actorId, storeId, actorRole, roleId);
    const { permissionIds } = await this.storeRolesService.getRoleWithPermissions(storeId, role.id);
    return {
      id: role.id,
      name: role.name,
      isPreset: role.isPreset,
      presetKey: role.presetKey,
      permissionIds,
    };
  }
}
