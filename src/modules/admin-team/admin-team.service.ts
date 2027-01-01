import { Injectable, NotFoundException, ForbiddenException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { AdminInvitationPlatformRole } from '../../database/entities/admin-invitation.entity';
import { User, UserRole } from '../../database/entities/user.entity';
import { AdminInvitationService } from './admin-invitation.service';
import { EmailDeliveryService } from '../email/email-delivery.service';
import { AdminInvitation } from '../../database/entities/admin-invitation.entity';

@Injectable()
export class AdminTeamService {
  constructor(
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    private readonly adminInvitationService: AdminInvitationService,
    private readonly emailDelivery: EmailDeliveryService,
  ) {}

  async listMembers(): Promise<User[]> {
    return this.userRepository.find({
      where: { role: In([UserRole.ADMIN, UserRole.ADMIN_STAFF, UserRole.MARKETING]) },
      order: { createdAt: 'ASC' },
    });
  }

  async invite(
    email: string,
    invitedBy: string,
    role: AdminInvitationPlatformRole = AdminInvitationPlatformRole.ADMIN,
    adminRoleId?: string | null,
  ): Promise<AdminInvitation> {
    const invitation = await this.adminInvitationService.invite(
      email,
      invitedBy,
      role,
      adminRoleId,
    );
    await this.emailDelivery.sendAdminInvite(invitation.email, invitation.token);
    return invitation;
  }

  async findPendingInvitations(): Promise<AdminInvitation[]> {
    return this.adminInvitationService.findPending();
  }

  async findPendingInvitationsForEmail(email: string): Promise<AdminInvitation[]> {
    return this.adminInvitationService.findPendingForEmail(email);
  }

  async revokeInvitation(invitationId: string): Promise<AdminInvitation> {
    return this.adminInvitationService.revoke(invitationId);
  }

  async previewInvitationByToken(
    token: string,
  ): Promise<{ invitation: AdminInvitation; userExists: boolean }> {
    return this.adminInvitationService.previewByToken(token);
  }

  async acceptInvitation(token: string, password: string, fullName: string): Promise<User> {
    return this.adminInvitationService.accept(token, password, fullName);
  }

  async acceptInvitationForExistingUser(token: string, userId: string): Promise<User> {
    return this.adminInvitationService.acceptForExistingUser(token, userId);
  }

  async setAdminActive(actorId: string, userId: string, isActive: boolean): Promise<User> {
    if (actorId === userId && !isActive) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'You cannot deactivate your own account',
      });
    }

    const user = await this.userRepository.findOne({
      where: { id: userId, role: In([UserRole.ADMIN, UserRole.ADMIN_STAFF, UserRole.MARKETING]) },
    });
    if (!user) {
      throw new NotFoundException({
        code: 'PLATFORM_STAFF_NOT_FOUND',
        message: 'Platform staff user not found',
      });
    }

    if (user.role === UserRole.ADMIN && !isActive) {
      const ownerCount = await this.userRepository.count({
        where: { role: UserRole.ADMIN, isActive: true },
      });
      if (ownerCount <= 1) {
        throw new ForbiddenException({
          code: 'LAST_OWNER',
          message: 'Cannot deactivate the last platform owner',
        });
      }
    }

    user.isActive = isActive;
    return this.userRepository.save(user);
  }
}
