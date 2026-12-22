import { ForbiddenException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User, UserRole } from '../../database/entities/user.entity';
import { AdminRolePermission } from '../../database/entities/admin-role-permission.entity';
import { Store } from '../../database/entities/store.entity';
import { StoreMember, StoreMemberRole } from '../../database/entities/store-member.entity';
import { StoreRolePermission } from '../../database/entities/store-role-permission.entity';
import { allPermissionIds } from './catalog/types';
import { ADMIN_PERMISSION_CATALOG } from './catalog/admin-permissions';
import { VENDOR_PERMISSION_CATALOG } from './catalog/vendor-permissions';
import { ADMIN_OWNER_ONLY_PERMISSIONS } from './catalog/admin-permissions';
import { VENDOR_OWNER_ONLY_PERMISSIONS } from './catalog/vendor-permissions';
import { defaultPermissionsForVendorPreset, VENDOR_PRESET_KEYS } from './preset-defaults';

const ALL_ADMIN_PERMISSIONS = new Set(allPermissionIds(ADMIN_PERMISSION_CATALOG));
const ALL_VENDOR_PERMISSIONS = new Set(allPermissionIds(VENDOR_PERMISSION_CATALOG));

@Injectable()
export class IamService {
  constructor(
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    @InjectRepository(AdminRolePermission)
    private readonly adminRolePermissionRepository: Repository<AdminRolePermission>,
    @InjectRepository(Store)
    private readonly storeRepository: Repository<Store>,
    @InjectRepository(StoreMember)
    private readonly storeMemberRepository: Repository<StoreMember>,
    @InjectRepository(StoreRolePermission)
    private readonly storeRolePermissionRepository: Repository<StoreRolePermission>,
  ) {}

  isPlatformOwner(role: string | undefined): boolean {
    return role === UserRole.ADMIN;
  }

  isAdminPortalRole(role: string | undefined): boolean {
    return role === UserRole.ADMIN || role === UserRole.ADMIN_STAFF || role === UserRole.MARKETING;
  }

  async isStoreOwner(userId: string, storeId: string): Promise<boolean> {
    const store = await this.storeRepository.findOne({ where: { id: storeId } });
    return store?.ownerId === userId;
  }

  async resolveAdminPermissions(userId: string, role: string | undefined): Promise<Set<string>> {
    if (this.isPlatformOwner(role)) {
      return new Set(ALL_ADMIN_PERMISSIONS);
    }
    if (!this.isAdminPortalRole(role)) {
      return new Set();
    }
    const user = await this.userRepository.findOne({ where: { id: userId } });
    if (!user?.adminRoleId) {
      return new Set();
    }
    const rows = await this.adminRolePermissionRepository.find({
      where: { adminRoleId: user.adminRoleId },
    });
    return new Set(rows.map((r) => r.permissionId));
  }

  async resolveStorePermissions(
    userId: string,
    storeId: string,
    platformRole: string | undefined,
  ): Promise<Set<string>> {
    if (this.isPlatformOwner(platformRole)) {
      return new Set(ALL_VENDOR_PERMISSIONS);
    }
    if (await this.isStoreOwner(userId, storeId)) {
      return new Set(ALL_VENDOR_PERMISSIONS);
    }
    const membership = await this.storeMemberRepository.findOne({
      where: { userId, storeId },
    });
    if (!membership?.storeRoleId) {
      const legacyPreset = legacyVendorPresetKeyFromMemberRole(membership?.role);
      if (legacyPreset) {
        return new Set(defaultPermissionsForVendorPreset(legacyPreset));
      }
      return new Set();
    }
    const rows = await this.storeRolePermissionRepository.find({
      where: { storeRoleId: membership.storeRoleId },
    });
    return new Set(rows.map((r) => r.permissionId));
  }

  assertAdminPermission(permissions: Set<string>, permissionId: string, isOwner: boolean): void {
    if (isOwner) {
      return;
    }
    if (ADMIN_OWNER_ONLY_PERMISSIONS.has(permissionId)) {
      throw new ForbiddenException({
        code: 'INSUFFICIENT_PERMISSION',
        message: 'Only platform owners may perform this action',
      });
    }
    if (!permissions.has(permissionId)) {
      throw new ForbiddenException({
        code: 'INSUFFICIENT_PERMISSION',
        message: 'Insufficient permissions',
      });
    }
  }

  assertStorePermission(
    permissions: Set<string>,
    permissionId: string,
    isStoreOwner: boolean,
  ): void {
    if (isStoreOwner) {
      return;
    }
    if (VENDOR_OWNER_ONLY_PERMISSIONS.has(permissionId)) {
      throw new ForbiddenException({
        code: 'INSUFFICIENT_PERMISSION',
        message: 'Only the store owner may perform this action',
      });
    }
    if (!permissions.has(permissionId)) {
      throw new ForbiddenException({
        code: 'INSUFFICIENT_PERMISSION',
        message: 'Insufficient permissions',
      });
    }
  }

  validateGrantSet(domain: 'admin' | 'vendor', ids: string[]): void {
    const catalog = domain === 'admin' ? ALL_ADMIN_PERMISSIONS : ALL_VENDOR_PERMISSIONS;
    const ownerOnly =
      domain === 'admin' ? ADMIN_OWNER_ONLY_PERMISSIONS : VENDOR_OWNER_ONLY_PERMISSIONS;
    for (const id of ids) {
      if (!catalog.has(id)) {
        throw new ForbiddenException({
          code: 'INVALID_PERMISSION',
          message: `Unknown permission: ${id}`,
        });
      }
      if (ownerOnly.has(id)) {
        throw new ForbiddenException({
          code: 'INVALID_PERMISSION',
          message: `Permission cannot be granted: ${id}`,
        });
      }
    }
  }

  async assertActorCanGrantAdminPermissions(
    actorId: string,
    actorRole: string | undefined,
    permissionIds: string[],
  ): Promise<void> {
    this.validateGrantSet('admin', permissionIds);
    if (this.isPlatformOwner(actorRole)) {
      return;
    }
    const actorPerms = await this.resolveAdminPermissions(actorId, actorRole);
    for (const id of permissionIds) {
      if (!actorPerms.has(id)) {
        throw new ForbiddenException({
          code: 'INSUFFICIENT_PERMISSION',
          message: 'Cannot grant permissions you do not hold',
        });
      }
    }
  }

  async assertActorCanGrantStorePermissions(
    actorId: string,
    storeId: string,
    actorRole: string | undefined,
    permissionIds: string[],
  ): Promise<void> {
    this.validateGrantSet('vendor', permissionIds);
    const isOwner = await this.isStoreOwner(actorId, storeId);
    if (isOwner || this.isPlatformOwner(actorRole)) {
      return;
    }
    const actorPerms = await this.resolveStorePermissions(actorId, storeId, actorRole);
    for (const id of permissionIds) {
      if (!actorPerms.has(id)) {
        throw new ForbiddenException({
          code: 'INSUFFICIENT_PERMISSION',
          message: 'Cannot grant permissions you do not hold',
        });
      }
    }
  }

  async countPlatformOwners(): Promise<number> {
    return this.userRepository.count({
      where: { role: UserRole.ADMIN, isActive: true },
    });
  }
}

function legacyVendorPresetKeyFromMemberRole(
  role: StoreMemberRole | undefined,
): string | undefined {
  switch (role) {
    case StoreMemberRole.MANAGER:
      return VENDOR_PRESET_KEYS.manager;
    case StoreMemberRole.STAFF:
      return VENDOR_PRESET_KEYS.staff;
    case StoreMemberRole.DEVELOPER:
      return VENDOR_PRESET_KEYS.developer;
    default:
      return undefined;
  }
}
