import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AdminRole } from '../../database/entities/admin-role.entity';
import { AdminRolePermission } from '../../database/entities/admin-role-permission.entity';
import {
  ADMIN_PRESET_KEYS,
  ADMIN_PRESET_NAMES,
  defaultPermissionsForAdminPreset,
} from './preset-defaults';
import { IamService } from './iam.service';

@Injectable()
export class AdminRolesService {
  constructor(
    @InjectRepository(AdminRole)
    private readonly adminRoleRepository: Repository<AdminRole>,
    @InjectRepository(AdminRolePermission)
    private readonly adminRolePermissionRepository: Repository<AdminRolePermission>,
    private readonly iamService: IamService,
  ) {}

  async listRoles(): Promise<AdminRole[]> {
    return this.adminRoleRepository.find({ order: { isPreset: 'DESC', name: 'ASC' } });
  }

  async getRoleWithPermissions(roleId: string): Promise<{
    role: AdminRole;
    permissionIds: string[];
  }> {
    const role = await this.adminRoleRepository.findOne({ where: { id: roleId } });
    if (!role) {
      throw new NotFoundException({ code: 'ROLE_NOT_FOUND', message: 'Role not found' });
    }
    const perms = await this.adminRolePermissionRepository.find({
      where: { adminRoleId: roleId },
    });
    return { role, permissionIds: perms.map((p) => p.permissionId) };
  }

  async createRole(
    actorId: string,
    actorRole: string | undefined,
    name: string,
    permissionIds: string[],
  ): Promise<AdminRole> {
    await this.iamService.assertActorCanGrantAdminPermissions(actorId, actorRole, permissionIds);
    const role = this.adminRoleRepository.create({
      name,
      isPreset: false,
      presetKey: null,
    });
    await this.adminRoleRepository.save(role);
    await this.replacePermissions(role.id, permissionIds);
    return role;
  }

  async updateRole(
    actorId: string,
    actorRole: string | undefined,
    roleId: string,
    name: string,
    permissionIds: string[],
  ): Promise<AdminRole> {
    const role = await this.adminRoleRepository.findOne({ where: { id: roleId } });
    if (!role) {
      throw new NotFoundException({ code: 'ROLE_NOT_FOUND', message: 'Role not found' });
    }
    await this.iamService.assertActorCanGrantAdminPermissions(actorId, actorRole, permissionIds);
    role.name = name;
    await this.adminRoleRepository.save(role);
    await this.replacePermissions(roleId, permissionIds);
    return role;
  }

  async deleteRole(actorRole: string | undefined, roleId: string): Promise<boolean> {
    if (!this.iamService.isPlatformOwner(actorRole)) {
      throw new ForbiddenException({
        code: 'INSUFFICIENT_PERMISSION',
        message: 'Only platform owners may delete custom roles',
      });
    }
    const role = await this.adminRoleRepository.findOne({ where: { id: roleId } });
    if (!role) {
      throw new NotFoundException({ code: 'ROLE_NOT_FOUND', message: 'Role not found' });
    }
    if (role.isPreset) {
      throw new BadRequestException({
        code: 'PRESET_ROLE',
        message: 'Preset roles cannot be deleted',
      });
    }
    await this.adminRoleRepository.delete(roleId);
    return true;
  }

  async resetPreset(actorRole: string | undefined, roleId: string): Promise<AdminRole> {
    if (!this.iamService.isPlatformOwner(actorRole)) {
      throw new ForbiddenException({
        code: 'INSUFFICIENT_PERMISSION',
        message: 'Only platform owners may reset presets',
      });
    }
    const role = await this.adminRoleRepository.findOne({ where: { id: roleId } });
    if (!role?.isPreset || !role.presetKey) {
      throw new BadRequestException({
        code: 'NOT_PRESET',
        message: 'Only preset roles can be reset',
      });
    }
    role.name = ADMIN_PRESET_NAMES[role.presetKey] ?? role.name;
    await this.adminRoleRepository.save(role);
    const defaults = defaultPermissionsForAdminPreset(role.presetKey);
    await this.replacePermissions(roleId, defaults);
    return role;
  }

  async ensureGlobalPresets(): Promise<void> {
    for (const presetKey of Object.values(ADMIN_PRESET_KEYS)) {
      const existing = await this.adminRoleRepository.findOne({
        where: { presetKey },
      });
      if (existing) {
        continue;
      }
      await this.adminRoleRepository.save(
        this.adminRoleRepository.create({
          name: ADMIN_PRESET_NAMES[presetKey],
          isPreset: true,
          presetKey,
        }),
      );
      const created = await this.adminRoleRepository.findOne({ where: { presetKey } });
      if (created) {
        await this.replacePermissions(created.id, defaultPermissionsForAdminPreset(presetKey));
      }
    }
  }

  private async replacePermissions(roleId: string, permissionIds: string[]): Promise<void> {
    await this.adminRolePermissionRepository.delete({ adminRoleId: roleId });
    const unique = [...new Set(permissionIds)];
    if (unique.length === 0) {
      return;
    }
    await this.adminRolePermissionRepository.save(
      unique.map((permissionId) =>
        this.adminRolePermissionRepository.create({ adminRoleId: roleId, permissionId }),
      ),
    );
  }
}
