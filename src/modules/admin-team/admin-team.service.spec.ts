import { ForbiddenException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { AdminTeamService } from './admin-team.service';
import { User, UserRole } from '../../database/entities/user.entity';
import { AdminInvitationService } from './admin-invitation.service';
import { EmailDeliveryService } from '../email/email-delivery.service';

describe('AdminTeamService', () => {
  let service: AdminTeamService;

  const userRepository = {
    findOne: jest.fn(),
    find: jest.fn(),
    count: jest.fn(),
    save: jest.fn(),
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
    const module = await Test.createTestingModule({
      providers: [
        AdminTeamService,
        { provide: getRepositoryToken(User), useValue: userRepository },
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
});
