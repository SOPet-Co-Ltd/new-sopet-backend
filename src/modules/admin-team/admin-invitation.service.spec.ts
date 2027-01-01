import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { AdminInvitationService } from './admin-invitation.service';
import {
  AdminInvitationPlatformRole,
  AdminInvitationStatus,
} from '../../database/entities/admin-invitation.entity';
import { UserRole } from '../../database/entities/user.entity';

describe('AdminInvitationService', () => {
  let service: AdminInvitationService;
  let invitationRepository: {
    findOne: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
    find: jest.Mock;
  };
  let userRepository: {
    findOne: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
  };
  let adminRoleRepository: {
    findOne: jest.Mock;
  };

  const pendingInvitation = {
    id: 'inv-1',
    email: 'newadmin@sopet.org',
    token: 'valid-token',
    status: AdminInvitationStatus.PENDING,
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    invitedBy: 'admin-1',
  };

  beforeEach(() => {
    invitationRepository = {
      findOne: jest.fn(),
      create: jest.fn((data) => ({ id: 'inv-1', ...data })),
      save: jest.fn(async (data) => data),
      find: jest.fn().mockResolvedValue([]),
    };
    userRepository = {
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((data) => data),
      save: jest.fn(async (data) => ({ id: 'user-1', ...data })),
    };
    adminRoleRepository = {
      findOne: jest.fn().mockResolvedValue({ id: 'marketing-role-id' }),
    };

    service = new AdminInvitationService(
      invitationRepository as never,
      userRepository as never,
      adminRoleRepository as never,
    );
  });

  describe('invite', () => {
    it('rejects inviting an email that already has an admin account', async () => {
      userRepository.findOne.mockResolvedValue({ id: 'user-1', role: UserRole.ADMIN });

      await expect(service.invite('taken@sopet.org', 'admin-1')).rejects.toThrow(ConflictException);
    });

    it('allows inviting an email that currently has a vendor-only account', async () => {
      userRepository.findOne.mockResolvedValue({ id: 'vendor-1', role: UserRole.VENDOR });
      invitationRepository.findOne.mockResolvedValue(null);

      const result = await service.invite('vendor@sopet.org', 'admin-1');

      expect(result.email).toBe('vendor@sopet.org');
    });

    it('rejects inviting an email with an existing pending invitation', async () => {
      invitationRepository.findOne.mockResolvedValue(pendingInvitation);

      await expect(service.invite('newadmin@sopet.org', 'admin-1')).rejects.toThrow(
        ConflictException,
      );
    });
  });

  describe('previewByToken', () => {
    it('returns the invitation and userExists for a valid token so the accept page can show the invited email', async () => {
      invitationRepository.findOne.mockResolvedValue(pendingInvitation);
      userRepository.findOne.mockResolvedValue(null);

      const result = await service.previewByToken('valid-token');

      expect(result.invitation.email).toBe('newadmin@sopet.org');
      expect(result.userExists).toBe(false);
    });

    it('throws NotFoundException for an unknown token', async () => {
      invitationRepository.findOne.mockResolvedValue(null);

      await expect(service.previewByToken('missing')).rejects.toThrow(NotFoundException);
    });
  });

  describe('findPendingForEmail', () => {
    it('queries pending unexpired invitations for the lowercased email', async () => {
      invitationRepository.find = jest.fn().mockResolvedValue([pendingInvitation]);

      const result = await service.findPendingForEmail('NewAdmin@Sopet.org');

      expect(result).toHaveLength(1);
      expect(invitationRepository.find).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            email: 'newadmin@sopet.org',
            status: AdminInvitationStatus.PENDING,
          }),
        }),
      );
    });
  });

  describe('acceptForExistingUser', () => {
    it('upgrades a vendor account while preserving hasVendorAccess', async () => {
      invitationRepository.findOne.mockResolvedValue({
        ...pendingInvitation,
        email: 'vendor@sopet.org',
        role: AdminInvitationPlatformRole.MARKETING,
      });
      userRepository.findOne.mockResolvedValue({
        id: 'vendor-1',
        email: 'vendor@sopet.org',
        role: UserRole.VENDOR,
        hasVendorAccess: false,
        adminRoleId: null,
      });

      const saved = await service.acceptForExistingUser('valid-token', 'vendor-1');

      expect(saved.role).toBe(UserRole.ADMIN_STAFF);
      expect(saved.adminRoleId).toBe('marketing-role-id');
      expect(saved.hasVendorAccess).toBe(true);
      expect(invitationRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({ status: AdminInvitationStatus.ACCEPTED }),
      );
    });

    it('rejects accepting an admin invitation when the user already has an admin role', async () => {
      invitationRepository.findOne.mockResolvedValue({
        ...pendingInvitation,
        email: 'admin@sopet.org',
        role: AdminInvitationPlatformRole.MARKETING,
      });
      userRepository.findOne.mockResolvedValue({
        id: 'admin-1',
        email: 'admin@sopet.org',
        role: UserRole.ADMIN,
        adminRoleId: null,
      });

      await expect(service.acceptForExistingUser('valid-token', 'admin-1')).rejects.toThrow(
        ConflictException,
      );
      expect(userRepository.save).not.toHaveBeenCalled();
    });
  });

  describe('accept', () => {
    it('creates a user with ADMIN role and marks the invitation accepted', async () => {
      invitationRepository.findOne.mockResolvedValue({ ...pendingInvitation });

      await service.accept('valid-token', 'Password123', 'New Admin');

      expect(userRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({ email: 'newadmin@sopet.org', role: UserRole.ADMIN }),
      );
      expect(invitationRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({ status: AdminInvitationStatus.ACCEPTED }),
      );
    });

    it('creates admin_staff with marketing preset when the invitation targets marketing', async () => {
      invitationRepository.findOne.mockResolvedValue({
        ...pendingInvitation,
        role: AdminInvitationPlatformRole.MARKETING,
      });

      await service.accept('valid-token', 'Password123', 'Marketing User');

      expect(userRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          role: UserRole.ADMIN_STAFF,
          adminRoleId: 'marketing-role-id',
        }),
      );
    });

    it('rejects accepting an unknown token', async () => {
      invitationRepository.findOne.mockResolvedValue(null);

      await expect(service.accept('missing', 'Password123', 'New Admin')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('rejects accepting an already-accepted invitation', async () => {
      invitationRepository.findOne.mockResolvedValue({
        ...pendingInvitation,
        status: AdminInvitationStatus.ACCEPTED,
      });

      await expect(service.accept('valid-token', 'Password123', 'New Admin')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('rejects and expires an invitation past its expiry date', async () => {
      invitationRepository.findOne.mockResolvedValue({
        ...pendingInvitation,
        expiresAt: new Date(Date.now() - 60 * 60 * 1000),
      });

      await expect(service.accept('valid-token', 'Password123', 'New Admin')).rejects.toThrow(
        BadRequestException,
      );
      expect(invitationRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({ status: AdminInvitationStatus.EXPIRED }),
      );
    });
  });
});
