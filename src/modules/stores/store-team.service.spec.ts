jest.mock('../../database/entities/store-member.entity', () => ({
  StoreMemberRole: {
    OWNER: 'owner',
    MANAGER: 'manager',
    STAFF: 'staff',
  },
  StoreMember: class StoreMember {},
}));

jest.mock('../../database/entities/store-member-invitation.entity', () => ({
  StoreMemberInvitationStatus: {
    PENDING: 'pending',
    ACCEPTED: 'accepted',
    EXPIRED: 'expired',
    REVOKED: 'revoked',
  },
  StoreMemberInvitation: class StoreMemberInvitation {},
}));

jest.mock('../../database/entities/user.entity', () => ({
  UserRole: {
    ADMIN: 'admin',
    VENDOR: 'vendor',
    CUSTOMER: 'customer',
  },
  User: class User {},
}));

jest.mock('../../database/entities/store.entity', () => ({
  Store: class Store {},
}));

jest.mock('../email/email-delivery.service', () => ({
  EmailDeliveryService: class EmailDeliveryService {},
}));

import { BadRequestException, NotFoundException } from '@nestjs/common';
import { StoreTeamService } from './store-team.service';
import { StoreMemberRole } from '../../database/entities/store-member.entity';
import { StoreMemberInvitationStatus } from '../../database/entities/store-member-invitation.entity';

describe('StoreTeamService', () => {
  let service: StoreTeamService;
  let memberRepository: {
    findOne: jest.Mock;
    remove: jest.Mock;
  };
  let storeRepository: {
    findOne: jest.Mock;
  };
  let invitationRepository: {
    find: jest.Mock;
    createQueryBuilder: jest.Mock;
  };
  let queryBuilder: {
    leftJoinAndSelect: jest.Mock;
    where: jest.Mock;
    andWhere: jest.Mock;
    orderBy: jest.Mock;
    getMany: jest.Mock;
  };

  beforeEach(() => {
    memberRepository = {
      findOne: jest.fn(),
      remove: jest.fn(),
    };
    storeRepository = {
      findOne: jest.fn(),
    };
    queryBuilder = {
      leftJoinAndSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([]),
    };
    invitationRepository = {
      find: jest.fn().mockResolvedValue([]),
      createQueryBuilder: jest.fn().mockReturnValue(queryBuilder),
    };

    service = new StoreTeamService(
      memberRepository as never,
      invitationRepository as never,
      {} as never,
      storeRepository as never,
      {} as never,
      {} as never,
    );
  });

  describe('listPendingInvitationsForEmail', () => {
    it('filters by normalized email, pending status, and non-expired expiry', async () => {
      const invitations = [
        {
          id: 'inv-1',
          email: 'vendor@example.com',
          status: StoreMemberInvitationStatus.PENDING,
          store: { name: 'Pet Shop' },
        },
      ];
      queryBuilder.getMany.mockResolvedValue(invitations);

      const result = await service.listPendingInvitationsForEmail('Vendor@Example.com');

      expect(invitationRepository.createQueryBuilder).toHaveBeenCalledWith('invitation');
      expect(queryBuilder.leftJoinAndSelect).toHaveBeenCalledWith('invitation.store', 'store');
      expect(queryBuilder.where).toHaveBeenCalledWith('LOWER(invitation.email) = :email', {
        email: 'vendor@example.com',
      });
      expect(queryBuilder.andWhere).toHaveBeenCalledWith('invitation.status = :status', {
        status: StoreMemberInvitationStatus.PENDING,
      });
      expect(queryBuilder.andWhere).toHaveBeenCalledWith(
        'invitation.expiresAt > :now',
        expect.objectContaining({ now: expect.any(Date) }),
      );
      expect(queryBuilder.orderBy).toHaveBeenCalledWith('invitation.createdAt', 'DESC');
      expect(result).toEqual(invitations);
    });

    it('returns empty list when no invitations match', async () => {
      queryBuilder.getMany.mockResolvedValue([]);

      const result = await service.listPendingInvitationsForEmail('nobody@example.com');

      expect(result).toEqual([]);
    });
  });

  describe('removeMember', () => {
    it('throws NotFoundException when member does not exist', async () => {
      memberRepository.findOne.mockResolvedValue(null);

      await expect(service.removeMember('store-1', 'member-missing')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('blocks removing a member with the owner role', async () => {
      memberRepository.findOne.mockResolvedValue({
        id: 'member-1',
        storeId: 'store-1',
        userId: 'user-owner',
        role: StoreMemberRole.OWNER,
      });

      await expect(service.removeMember('store-1', 'member-1')).rejects.toThrow(
        BadRequestException,
      );
      expect(memberRepository.remove).not.toHaveBeenCalled();
    });

    it('blocks removing a member who matches store.ownerId', async () => {
      memberRepository.findOne.mockResolvedValue({
        id: 'member-1',
        storeId: 'store-1',
        userId: 'user-owner',
        role: StoreMemberRole.MANAGER,
      });
      storeRepository.findOne.mockResolvedValue({
        id: 'store-1',
        ownerId: 'user-owner',
      });

      await expect(service.removeMember('store-1', 'member-1')).rejects.toThrow(
        BadRequestException,
      );
      expect(memberRepository.remove).not.toHaveBeenCalled();
    });

    it('removes a non-owner member and returns summary', async () => {
      const member = {
        id: 'member-2',
        storeId: 'store-1',
        userId: 'user-staff',
        role: StoreMemberRole.STAFF,
        user: { email: 'staff@example.com' },
      };
      memberRepository.findOne.mockResolvedValue(member);
      storeRepository.findOne.mockResolvedValue({
        id: 'store-1',
        ownerId: 'user-owner',
      });
      memberRepository.remove.mockResolvedValue(member);

      const summary = await service.removeMember('store-1', 'member-2');

      expect(memberRepository.remove).toHaveBeenCalledWith(member);
      expect(summary).toEqual({
        userId: 'user-staff',
        email: 'staff@example.com',
        role: StoreMemberRole.STAFF,
      });
    });
  });
});
