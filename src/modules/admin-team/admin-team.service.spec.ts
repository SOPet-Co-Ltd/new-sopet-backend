import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { AdminTeamService } from './admin-team.service';
import { User, UserRole } from '../../database/entities/user.entity';
import { Store } from '../../database/entities/store.entity';
import { StoreMember } from '../../database/entities/store-member.entity';
import { AdminInvitationService } from './admin-invitation.service';
import { EmailDeliveryService } from '../email/email-delivery.service';

describe('AdminTeamService', () => {
  let service: AdminTeamService;

  const userRepository = {
    findOne: jest.fn(),
    find: jest.fn(),
    count: jest.fn(),
    save: jest.fn(),
    softRemove: jest.fn(),
  };
  const storeRepository = {
    count: jest.fn(),
  };
  const storeMemberRepository = {
    count: jest.fn(),
  };
  const adminInvitationService = {
    invite: jest.fn(),
    findPending: jest.fn(),
    revoke: jest.fn(),
  };
  const emailDelivery = {
    sendAdminInvite: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    storeRepository.count.mockResolvedValue(0);
    storeMemberRepository.count.mockResolvedValue(0);
    const module = await Test.createTestingModule({
      providers: [
        AdminTeamService,
        { provide: getRepositoryToken(User), useValue: userRepository },
        { provide: getRepositoryToken(Store), useValue: storeRepository },
        { provide: getRepositoryToken(StoreMember), useValue: storeMemberRepository },
        { provide: AdminInvitationService, useValue: adminInvitationService },
        { provide: EmailDeliveryService, useValue: emailDelivery },
      ],
    }).compile();
    service = module.get(AdminTeamService);
  });

  it('blocks deactivating the last platform owner', async () => {
    const target = {
      id: 'owner-1',
      role: UserRole.ADMIN,
      isActive: true,
    } as User;
    userRepository.findOne.mockResolvedValue(target);
    userRepository.count.mockResolvedValue(1);

    await expect(service.setAdminActive('actor-1', 'owner-1', false)).rejects.toThrow(
      ForbiddenException,
    );
  });

  describe('removeAdminMember', () => {
    it('blocks removing your own account', async () => {
      await expect(service.removeAdminMember('admin-1', 'admin-1')).rejects.toThrow(
        ForbiddenException,
      );
      expect(userRepository.findOne).not.toHaveBeenCalled();
    });

    it('throws NotFoundException when target user is not platform staff', async () => {
      userRepository.findOne.mockResolvedValue(null);

      await expect(service.removeAdminMember('admin-1', 'missing-1')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('blocks removing the last active platform owner', async () => {
      userRepository.findOne.mockResolvedValue({
        id: 'owner-1',
        email: 'owner@sopet.org',
        role: UserRole.ADMIN,
        isActive: true,
        tokenVersion: 1,
      });
      userRepository.count.mockResolvedValue(1);

      await expect(service.removeAdminMember('actor-1', 'owner-1')).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('demotes a dual-role admin+vendor user and preserves vendor access', async () => {
      const target = {
        id: 'dual-1',
        email: 'dual@sopet.org',
        role: UserRole.ADMIN_STAFF,
        isActive: true,
        hasVendorAccess: true,
        adminRoleId: 'role-1',
        tokenVersion: 2,
      } as User;
      userRepository.findOne.mockResolvedValue(target);
      userRepository.save.mockResolvedValue(target);

      const result = await service.removeAdminMember('actor-1', 'dual-1');

      expect(result).toEqual({ mode: 'demoted', email: 'dual@sopet.org' });
      expect(target.role).toBe(UserRole.VENDOR);
      expect(target.hasVendorAccess).toBe(true);
      expect(target.adminRoleId).toBeNull();
      expect(target.tokenVersion).toBe(3);
      expect(userRepository.save).toHaveBeenCalledWith(target);
      expect(userRepository.softRemove).not.toHaveBeenCalled();
    });

    it('demotes an admin who owns a store even if hasVendorAccess is false', async () => {
      const target = {
        id: 'store-owner-admin',
        email: 'owner-admin@sopet.org',
        role: UserRole.ADMIN_STAFF,
        isActive: true,
        hasVendorAccess: false,
        adminRoleId: 'role-1',
        tokenVersion: 0,
      } as User;
      userRepository.findOne.mockResolvedValue(target);
      storeRepository.count.mockResolvedValue(1);
      userRepository.save.mockResolvedValue(target);

      const result = await service.removeAdminMember('actor-1', 'store-owner-admin');

      expect(result).toEqual({ mode: 'demoted', email: 'owner-admin@sopet.org' });
      expect(target.role).toBe(UserRole.VENDOR);
      expect(target.hasVendorAccess).toBe(true);
      expect(userRepository.softRemove).not.toHaveBeenCalled();
    });

    it('soft-deletes an admin-only user and bumps tokenVersion', async () => {
      const target = {
        id: 'staff-1',
        email: 'staff@sopet.org',
        role: UserRole.ADMIN_STAFF,
        isActive: true,
        hasVendorAccess: false,
        adminRoleId: 'role-1',
        tokenVersion: 4,
      } as User;
      userRepository.findOne.mockResolvedValue(target);
      userRepository.save.mockResolvedValue(target);
      userRepository.softRemove.mockResolvedValue(target);

      const result = await service.removeAdminMember('actor-1', 'staff-1');

      expect(result).toEqual({ mode: 'deleted', email: 'staff@sopet.org' });
      expect(target.isActive).toBe(false);
      expect(target.adminRoleId).toBeNull();
      expect(target.tokenVersion).toBe(5);
      expect(userRepository.save).toHaveBeenCalledWith(target);
      expect(userRepository.softRemove).toHaveBeenCalledWith(target);
    });
  });
});
