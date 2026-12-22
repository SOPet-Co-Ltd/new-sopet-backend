import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { StoreRole } from '../../database/entities/store-role.entity';
import { StoreRolePermission } from '../../database/entities/store-role-permission.entity';
import {
  VENDOR_PRESET_KEYS,
  VENDOR_PRESET_NAMES,
  defaultPermissionsForVendorPreset,
} from './preset-defaults';
import { IamService } from './iam.service';

@Injectable()
export class StoreRolesService {
  constructor(
    @InjectRepository(StoreRole)
    private readonly storeRoleRepository: Repository<StoreRole>,
    @InjectRepository(StoreRolePermission)
    private readonly storeRolePermissionRepository: Repository<StoreRolePermission>,
    private readonly iamService: IamService,
  ) {}

  async listRolesForStore(storeId: string): Promise<StoreRole[]> {
    return this.storeRoleRepository.find({
      where: { storeId },
      order: { isPreset: 'DESC', name: 'ASC' },
    });
  }

  async getRoleWithPermissions(
    storeId: string,
    roleId: string,
  ): Promise<{ role: StoreRole; permissionIds: string[] }> {
    const role = await this.storeRoleRepository.findOne({ where: { id: roleId, storeId } });
    if (!role) {
      throw new NotFoundException({ code: 'ROLE_NOT_FOUND', message: 'Role not found' });
    }
    const perms = await this.storeRolePermissionRepository.find({
      where: { storeRoleId: roleId },
    });
    return { role, permissionIds: perms.map((p) => p.permissionId) };
  }

  async seedPresetsForStore(storeId: string): Promise<void> {
    for (const presetKey of Object.values(VENDOR_PRESET_KEYS)) {
      const existing = await this.storeRoleRepository.findOne({
        where: { storeId, presetKey },
      });
      if (existing) {
        continue;
      }
      const role = await this.storeRoleRepository.save(
        this.storeRoleRepository.create({
          storeId,
          name: VENDOR_PRESET_NAMES[presetKey],
          isPreset: true,
          presetKey,
        }),
      );
      await this.replacePermissions(role.id, defaultPermissionsForVendorPreset(presetKey));
    }
  }

  async createRole(
    actorId: string,
    storeId: string,
    actorRole: string | undefined,
    name: string,
    permissionIds: string[],
  ): Promise<StoreRole> {
    await this.iamService.assertActorCanGrantStorePermissions(
      actorId,
      storeId,
      actorRole,
      permissionIds,
    );
    const role = this.storeRoleRepository.create({
      storeId,
      name,
      isPreset: false,
      presetKey: null,
    });
    await this.storeRoleRepository.save(role);
    await this.replacePermissions(role.id, permissionIds);
    return role;
  }

  async updateRole(
    actorId: string,
    storeId: string,
    actorRole: string | undefined,
    roleId: string,
    name: string,
    permissionIds: string[],
  ): Promise<StoreRole> {
    const role = await this.storeRoleRepository.findOne({ where: { id: roleId, storeId } });
    if (!role) {
      throw new NotFoundException({ code: 'ROLE_NOT_FOUND', message: 'Role not found' });
    }
    await this.iamService.assertActorCanGrantStorePermissions(
      actorId,
      storeId,
      actorRole,
      permissionIds,
    );
    role.name = name;
    await this.storeRoleRepository.save(role);
    await this.replacePermissions(roleId, permissionIds);
    return role;
  }

  async deleteRole(
    actorId: string,
    storeId: string,
    actorRole: string | undefined,
    roleId: string,
  ): Promise<boolean> {
    const isOwner = await this.iamService.isStoreOwner(actorId, storeId);
    if (!isOwner && !this.iamService.isPlatformOwner(actorRole)) {
      throw new ForbiddenException({
        code: 'INSUFFICIENT_PERMISSION',
        message: 'Only the store owner may delete custom roles',
      });
    }
    const role = await this.storeRoleRepository.findOne({ where: { id: roleId, storeId } });
    if (!role) {
      throw new NotFoundException({ code: 'ROLE_NOT_FOUND', message: 'Role not found' });
    }
    if (role.isPreset) {
      throw new BadRequestException({
        code: 'PRESET_ROLE',
        message: 'Preset roles cannot be deleted',
      });
    }
    await this.storeRoleRepository.delete(roleId);
    return true;
  }

  async resetPreset(
    actorId: string,
    storeId: string,
    actorRole: string | undefined,
    roleId: string,
  ): Promise<StoreRole> {
    const isOwner = await this.iamService.isStoreOwner(actorId, storeId);
    if (!isOwner && !this.iamService.isPlatformOwner(actorRole)) {
      throw new ForbiddenException({
        code: 'INSUFFICIENT_PERMISSION',
        message: 'Only the store owner may reset presets',
      });
    }
    const role = await this.storeRoleRepository.findOne({ where: { id: roleId, storeId } });
    if (!role?.isPreset || !role.presetKey) {
      throw new BadRequestException({
        code: 'NOT_PRESET',
        message: 'Only preset roles can be reset',
      });
    }
    role.name = VENDOR_PRESET_NAMES[role.presetKey] ?? role.name;
    await this.storeRoleRepository.save(role);
    await this.replacePermissions(roleId, defaultPermissionsForVendorPreset(role.presetKey));
    return role;
  }

  async resolvePresetRoleId(storeId: string, presetKey: string): Promise<string | null> {
    const role = await this.storeRoleRepository.findOne({ where: { storeId, presetKey } });
    return role?.id ?? null;
  }

  private async replacePermissions(roleId: string, permissionIds: string[]): Promise<void> {
    await this.storeRolePermissionRepository.delete({ storeRoleId: roleId });
    const unique = [...new Set(permissionIds)];
    if (unique.length === 0) {
      return;
    }
    await this.storeRolePermissionRepository.save(
      unique.map((permissionId) =>
        this.storeRolePermissionRepository.create({ storeRoleId: roleId, permissionId }),
      ),
    );
  }
}
