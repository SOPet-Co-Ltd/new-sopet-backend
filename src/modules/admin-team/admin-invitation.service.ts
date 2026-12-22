import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { randomBytes } from 'node:crypto';
import * as bcrypt from 'bcrypt';
import {
  AdminInvitation,
  AdminInvitationPlatformRole,
  AdminInvitationStatus,
} from '../../database/entities/admin-invitation.entity';
import { User, UserRole } from '../../database/entities/user.entity';
import { AdminRole } from '../../database/entities/admin-role.entity';
import { ADMIN_PRESET_KEYS } from '../iam/preset-defaults';

@Injectable()
export class AdminInvitationService {
  constructor(
    @InjectRepository(AdminInvitation)
    private readonly invitationRepository: Repository<AdminInvitation>,
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    @InjectRepository(AdminRole)
    private readonly adminRoleRepository: Repository<AdminRole>,
  ) {}

  async invite(
    email: string,
    invitedBy: string,
    role: AdminInvitationPlatformRole = AdminInvitationPlatformRole.ADMIN,
    adminRoleId?: string | null,
  ): Promise<AdminInvitation> {
    const normalizedEmail = email.toLowerCase();

    const existingUser = await this.userRepository.findOne({
      where: { email: normalizedEmail },
    });
    if (existingUser) {
      throw new ConflictException({
        code: 'EMAIL_EXISTS',
        message: 'Email already registered',
      });
    }

    const pending = await this.invitationRepository.findOne({
      where: {
        email: normalizedEmail,
        status: AdminInvitationStatus.PENDING,
      },
    });
    if (pending) {
      throw new ConflictException({
        code: 'INVITATION_EXISTS',
        message: 'A pending invitation already exists for this email',
      });
    }

    const invitation = this.invitationRepository.create({
      email: normalizedEmail,
      token: randomBytes(32).toString('hex'),
      invitedBy,
      role,
      adminRoleId: adminRoleId ?? null,
      status: AdminInvitationStatus.PENDING,
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    });

    return this.invitationRepository.save(invitation);
  }

  async findPending(): Promise<AdminInvitation[]> {
    return this.invitationRepository.find({
      where: { status: AdminInvitationStatus.PENDING },
      order: { createdAt: 'DESC' },
    });
  }

  async revoke(invitationId: string): Promise<AdminInvitation> {
    const invitation = await this.invitationRepository.findOne({
      where: { id: invitationId },
    });
    if (!invitation) {
      throw new NotFoundException({
        code: 'INVITATION_NOT_FOUND',
        message: 'Invitation not found',
      });
    }
    if (invitation.status !== AdminInvitationStatus.PENDING) {
      throw new BadRequestException({
        code: 'INVITATION_INVALID',
        message: 'Invitation is no longer pending',
      });
    }
    invitation.status = AdminInvitationStatus.REVOKED;
    return this.invitationRepository.save(invitation);
  }

  /** Public preview so the accept page can show which email was invited before the recipient sets a password. */
  async previewByToken(token: string): Promise<AdminInvitation> {
    const invitation = await this.invitationRepository.findOne({
      where: { token },
    });

    if (!invitation) {
      throw new NotFoundException({
        code: 'INVITATION_NOT_FOUND',
        message: 'Invitation not found',
      });
    }

    return invitation;
  }

  async accept(token: string, password: string, fullName: string): Promise<User> {
    const invitation = await this.invitationRepository.findOne({
      where: { token },
    });

    if (!invitation) {
      throw new NotFoundException({
        code: 'INVITATION_NOT_FOUND',
        message: 'Invitation not found',
      });
    }

    if (invitation.status !== AdminInvitationStatus.PENDING) {
      throw new BadRequestException({
        code: 'INVITATION_INVALID',
        message: 'Invitation is no longer valid',
      });
    }

    if (invitation.expiresAt < new Date()) {
      invitation.status = AdminInvitationStatus.EXPIRED;
      await this.invitationRepository.save(invitation);
      throw new BadRequestException({
        code: 'INVITATION_EXPIRED',
        message: 'Invitation has expired',
      });
    }

    const passwordHash = await bcrypt.hash(password, 12);
    let platformRole = UserRole.ADMIN;
    let adminRoleId: string | null = invitation.adminRoleId;

    if (invitation.adminRoleId) {
      platformRole = UserRole.ADMIN_STAFF;
    } else if (invitation.role === AdminInvitationPlatformRole.MARKETING) {
      platformRole = UserRole.ADMIN_STAFF;
      const marketingRole = await this.adminRoleRepository.findOne({
        where: { presetKey: ADMIN_PRESET_KEYS.marketing },
      });
      adminRoleId = marketingRole?.id ?? null;
    } else {
      platformRole = UserRole.ADMIN;
    }

    const user = this.userRepository.create({
      email: invitation.email,
      passwordHash,
      fullName: fullName.trim(),
      role: platformRole,
      adminRoleId,
    });
    const savedUser = await this.userRepository.save(user);

    invitation.status = AdminInvitationStatus.ACCEPTED;
    invitation.acceptedAt = new Date();
    await this.invitationRepository.save(invitation);

    return savedUser;
  }
}
