import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { MoreThan, Repository } from 'typeorm';
import { randomBytes } from 'node:crypto';
import * as bcrypt from 'bcrypt';
import {
  VendorInvitation,
  VendorInvitationStatus,
} from '../../database/entities/vendor-invitation.entity';
import { User, UserRole } from '../../database/entities/user.entity';
import { canAccessVendorPortal } from '../../common/utils/platform-roles.util';
import { EmailDeliveryService } from '../email/email-delivery.service';

@Injectable()
export class VendorInvitationService {
  constructor(
    @InjectRepository(VendorInvitation)
    private readonly invitationRepository: Repository<VendorInvitation>,
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    private readonly emailDeliveryService: EmailDeliveryService,
  ) {}

  async invite(email: string, invitedBy: string): Promise<VendorInvitation> {
    const normalizedEmail = email.toLowerCase();

    const existingUser = await this.userRepository.findOne({
      where: { email: normalizedEmail },
    });
    if (existingUser && canAccessVendorPortal(existingUser)) {
      throw new ConflictException({
        code: 'EMAIL_EXISTS',
        message: 'Email already registered',
      });
    }

    const pending = await this.invitationRepository.findOne({
      where: {
        email: normalizedEmail,
        status: VendorInvitationStatus.PENDING,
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
      status: VendorInvitationStatus.PENDING,
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    });

    const saved = await this.invitationRepository.save(invitation);
    await this.emailDeliveryService.sendVendorInvite(saved.email, saved.token);
    return saved;
  }

  async findPending(): Promise<VendorInvitation[]> {
    return this.invitationRepository.find({
      where: { status: VendorInvitationStatus.PENDING },
      order: { createdAt: 'DESC' },
    });
  }

  async findPendingForEmail(email: string): Promise<VendorInvitation[]> {
    return this.invitationRepository.find({
      where: {
        email: email.toLowerCase(),
        status: VendorInvitationStatus.PENDING,
        expiresAt: MoreThan(new Date()),
      },
      order: { createdAt: 'DESC' },
    });
  }

  async previewByToken(token: string): Promise<{
    email: string;
    status: VendorInvitationStatus;
    expiresAt: Date;
    userExists: boolean;
  }> {
    const invitation = await this.invitationRepository.findOne({
      where: { token },
    });

    if (!invitation) {
      throw new NotFoundException({
        code: 'INVITATION_NOT_FOUND',
        message: 'Invitation not found',
      });
    }

    const existingUser = await this.userRepository.findOne({
      where: { email: invitation.email.toLowerCase() },
      select: ['id'],
    });

    return {
      email: invitation.email,
      status: invitation.status,
      expiresAt: invitation.expiresAt,
      userExists: Boolean(existingUser),
    };
  }

  private async findValidPendingInvitation(token: string): Promise<VendorInvitation> {
    const invitation = await this.invitationRepository.findOne({
      where: { token },
    });

    if (!invitation) {
      throw new NotFoundException({
        code: 'INVITATION_NOT_FOUND',
        message: 'Invitation not found',
      });
    }

    if (invitation.status !== VendorInvitationStatus.PENDING) {
      throw new BadRequestException({
        code: 'INVITATION_INVALID',
        message: 'Invitation is no longer valid',
      });
    }

    if (invitation.expiresAt < new Date()) {
      invitation.status = VendorInvitationStatus.EXPIRED;
      await this.invitationRepository.save(invitation);
      throw new BadRequestException({
        code: 'INVITATION_EXPIRED',
        message: 'Invitation has expired',
      });
    }

    return invitation;
  }

  async acceptForExistingUser(token: string, userId: string): Promise<User> {
    const invitation = await this.findValidPendingInvitation(token);

    const user = await this.userRepository.findOne({ where: { id: userId } });
    if (!user) {
      throw new NotFoundException({
        code: 'USER_NOT_FOUND',
        message: 'User not found',
      });
    }

    if (user.email.toLowerCase() !== invitation.email.toLowerCase()) {
      throw new ForbiddenException({
        code: 'INVITATION_EMAIL_MISMATCH',
        message: 'Invitation email does not match your account',
      });
    }

    user.hasVendorAccess = true;
    const savedUser = await this.userRepository.save(user);

    invitation.status = VendorInvitationStatus.ACCEPTED;
    invitation.acceptedAt = new Date();
    await this.invitationRepository.save(invitation);

    return savedUser;
  }

  async accept(token: string, password: string, fullName: string): Promise<User> {
    const invitation = await this.findValidPendingInvitation(token);

    const passwordHash = await bcrypt.hash(password, 12);
    const user = this.userRepository.create({
      email: invitation.email,
      passwordHash,
      fullName: fullName.trim(),
      role: UserRole.VENDOR,
      hasVendorAccess: true,
    });
    const savedUser = await this.userRepository.save(user);

    invitation.status = VendorInvitationStatus.ACCEPTED;
    invitation.acceptedAt = new Date();
    await this.invitationRepository.save(invitation);

    return savedUser;
  }
}
