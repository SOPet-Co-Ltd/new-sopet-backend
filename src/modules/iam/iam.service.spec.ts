import { ForbiddenException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { IamService } from './iam.service';
import { User, UserRole } from '../../database/entities/user.entity';
import { AdminRolePermission } from '../../database/entities/admin-role-permission.entity';
import { Store } from '../../database/entities/store.entity';
import { StoreMember } from '../../database/entities/store-member.entity';
import { StoreRolePermission } from '../../database/entities/store-role-permission.entity';
import { ADMIN_PRESET_MARKETING_PERMISSIONS } from './preset-defaults';

describe('IamService', () => {
  let service: IamService;

  const userRepository = {
    findOne: jest.fn(),
    count: jest.fn(),
  };
  const adminRolePermissionRepository = {
    find: jest.fn(),
  };
  const storeRepository = {
    findOne: jest.fn(),
  };
  const storeMemberRepository = {
    findOne: jest.fn(),
  };
  const storeRolePermissionRepository = {
    find: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module = await Test.createTestingModule({
      providers: [
        IamService,
        { provide: getRepositoryToken(User), useValue: userRepository },
        {
          provide: getRepositoryToken(AdminRolePermission),
          useValue: adminRolePermissionRepository,
        },
        { provide: getRepositoryToken(Store), useValue: storeRepository },
        { provide: getRepositoryToken(StoreMember), useValue: storeMemberRepository },
        {
          provide: getRepositoryToken(StoreRolePermission),
          useValue: storeRolePermissionRepository,
        },
      ],
    }).compile();
    service = module.get(IamService);
  });

  it('treats platform admin as owner with full admin catalog', async () => {
    const perms = await service.resolveAdminPermissions('u1', UserRole.ADMIN);
    expect(perms.has('admin.orders.read')).toBe(true);
    expect(perms.has('admin.roles.manage')).toBe(true);
  });

  it('loads staff permissions from admin role', async () => {
    userRepository.findOne.mockResolvedValue({ id: 'u1', adminRoleId: 'role-1' });
    adminRolePermissionRepository.find.mockResolvedValue(
      ADMIN_PRESET_MARKETING_PERMISSIONS.map((permissionId) => ({
        adminRoleId: 'role-1',
        permissionId,
      })),
    );
    const perms = await service.resolveAdminPermissions('u1', UserRole.ADMIN_STAFF);
    expect(perms.has('admin.analytics.read')).toBe(true);
    expect(perms.has('admin.stores.read')).toBe(false);
  });

  it('denies staff without grant', () => {
    expect(() =>
      service.assertAdminPermission(new Set(['admin.analytics.read']), 'admin.orders.read', false),
    ).toThrow(ForbiddenException);
  });

  it('falls back to legacy member role when storeRoleId is missing', async () => {
    storeRepository.findOne.mockResolvedValue({ id: 's1', ownerId: 'other' });
    storeMemberRepository.findOne.mockResolvedValue({
      userId: 'u1',
      storeId: 's1',
      role: 'manager',
      storeRoleId: null,
    });
    const perms = await service.resolveStorePermissions('u1', 's1', UserRole.VENDOR);
    expect(perms.has('vendor.products.write')).toBe(true);
    expect(perms.has('vendor.payouts.request')).toBe(false);
  });

  it('store owner receives full vendor permissions', async () => {
    storeRepository.findOne.mockResolvedValue({ id: 's1', ownerId: 'owner-1' });
    const perms = await service.resolveStorePermissions('owner-1', 's1', UserRole.VENDOR);
    expect(perms.has('vendor.payouts.request')).toBe(true);
  });
});
