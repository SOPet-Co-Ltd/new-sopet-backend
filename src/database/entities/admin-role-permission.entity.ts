import { Entity, ManyToOne, JoinColumn, PrimaryColumn } from 'typeorm';
import { AdminRole } from './admin-role.entity';

@Entity('admin_role_permissions')
export class AdminRolePermission {
  @PrimaryColumn({ name: 'admin_role_id', type: 'uuid' })
  adminRoleId!: string;

  @PrimaryColumn({ name: 'permission_id', type: 'varchar', length: 120 })
  permissionId!: string;

  @ManyToOne(() => AdminRole, (role) => role.permissions, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'admin_role_id' })
  role!: AdminRole;
}
