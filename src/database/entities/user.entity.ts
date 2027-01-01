import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  DeleteDateColumn,
  OneToMany,
  Index,
} from 'typeorm';
import { IsEmail, IsEnum, IsNotEmpty, IsOptional } from 'class-validator';
import { Store } from './store.entity';
import { StoreMember } from './store-member.entity';
import { AdminLog } from './admin-log.entity';

export enum UserRole {
  ADMIN = 'admin',
  /** Platform owner-equivalent staff with assigned admin_roles */
  ADMIN_STAFF = 'admin_staff',
  /** @deprecated Migrated to admin_staff — enum kept for DB rollback */
  MARKETING = 'marketing',
  VENDOR = 'vendor',
  CUSTOMER = 'customer',
}

@Entity('users')
@Index(['email'], { unique: true, where: 'deleted_at IS NULL' })
export class User {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'email', type: 'varchar', length: 255 })
  @IsEmail()
  @IsNotEmpty()
  email!: string;

  @Column({ name: 'password_hash', type: 'varchar', length: 255 })
  @IsNotEmpty()
  passwordHash!: string;

  @Column({ name: 'full_name', type: 'varchar', length: 255 })
  @IsNotEmpty()
  fullName!: string;

  @Column({ name: 'profile_photo_url', type: 'varchar', length: 500, nullable: true })
  @IsOptional()
  profilePhotoUrl!: string | null;

  @Column({
    name: 'role',
    type: 'enum',
    enum: UserRole,
    default: UserRole.VENDOR,
  })
  @IsEnum(UserRole)
  role!: UserRole;

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive!: boolean;

  @Column({ name: 'email_verified', type: 'boolean', default: false })
  emailVerified!: boolean;

  @Column({ name: 'last_login_at', type: 'timestamp', nullable: true })
  lastLoginAt!: Date | null;

  /** Bumped on password change/reset to revoke outstanding JWTs (SOPET-M-01). */
  @Column({ name: 'token_version', type: 'int', default: 0 })
  tokenVersion!: number;

  @Column({ name: 'admin_role_id', type: 'uuid', nullable: true })
  adminRoleId!: string | null;

  @Column({ name: 'has_vendor_access', type: 'boolean', default: false })
  hasVendorAccess!: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamp' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp' })
  updatedAt!: Date;

  @DeleteDateColumn({ name: 'deleted_at', type: 'timestamp', nullable: true })
  deletedAt!: Date | null;

  // Relations
  @OneToMany(() => Store, (store) => store.owner)
  ownedStores!: Store[];

  @OneToMany(() => StoreMember, (member) => member.user)
  storeMembers!: StoreMember[];

  @OneToMany(() => AdminLog, (log) => log.admin)
  adminLogs!: AdminLog[];
}
