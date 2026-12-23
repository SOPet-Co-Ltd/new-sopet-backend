import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import { IsEmail, IsEnum, IsNotEmpty } from 'class-validator';
import { User } from './user.entity';

/** Platform staff role granted when the invitation is accepted (not vendor). */
export enum AdminInvitationPlatformRole {
  ADMIN = 'admin',
  MARKETING = 'marketing',
}

export enum AdminInvitationStatus {
  PENDING = 'pending',
  ACCEPTED = 'accepted',
  EXPIRED = 'expired',
  REVOKED = 'revoked',
}

@Entity('admin_invitations')
@Index(['token'], { unique: true })
@Index(['email'], { unique: true, where: "status = 'pending'" })
export class AdminInvitation {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'email', type: 'varchar', length: 255 })
  @IsEmail()
  email!: string;

  @Column({ name: 'token', type: 'varchar', length: 64 })
  @IsNotEmpty()
  token!: string;

  @Column({ name: 'invited_by', type: 'uuid' })
  @IsNotEmpty()
  invitedBy!: string;

  @Column({
    name: 'role',
    type: 'enum',
    enum: AdminInvitationPlatformRole,
    default: AdminInvitationPlatformRole.ADMIN,
  })
  @IsEnum(AdminInvitationPlatformRole)
  role!: AdminInvitationPlatformRole;

  @Column({ name: 'admin_role_id', type: 'uuid', nullable: true })
  adminRoleId!: string | null;

  @Column({
    name: 'status',
    type: 'enum',
    enum: AdminInvitationStatus,
    default: AdminInvitationStatus.PENDING,
  })
  @IsEnum(AdminInvitationStatus)
  status!: AdminInvitationStatus;

  @Column({ name: 'expires_at', type: 'timestamp' })
  expiresAt!: Date;

  @Column({ name: 'accepted_at', type: 'timestamp', nullable: true })
  acceptedAt!: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamp' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp' })
  updatedAt!: Date;

  @ManyToOne(() => User)
  @JoinColumn({ name: 'invited_by' })
  inviter!: User;
}
