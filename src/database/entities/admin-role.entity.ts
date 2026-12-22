import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  OneToMany,
  Index,
} from 'typeorm';
import { AdminRolePermission } from './admin-role-permission.entity';

@Entity('admin_roles')
@Index(['presetKey'], { unique: true, where: 'preset_key IS NOT NULL' })
export class AdminRole {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'name', type: 'varchar', length: 120 })
  name!: string;

  @Column({ name: 'is_preset', type: 'boolean', default: false })
  isPreset!: boolean;

  @Column({ name: 'preset_key', type: 'varchar', length: 64, nullable: true })
  presetKey!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamp' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp' })
  updatedAt!: Date;

  @OneToMany(() => AdminRolePermission, (p) => p.role)
  permissions!: AdminRolePermission[];
}
