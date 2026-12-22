import { Entity, ManyToOne, JoinColumn, PrimaryColumn } from 'typeorm';
import { StoreRole } from './store-role.entity';

@Entity('store_role_permissions')
export class StoreRolePermission {
  @PrimaryColumn({ name: 'store_role_id', type: 'uuid' })
  storeRoleId!: string;

  @PrimaryColumn({ name: 'permission_id', type: 'varchar', length: 120 })
  permissionId!: string;

  @ManyToOne(() => StoreRole, (role) => role.permissions, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'store_role_id' })
  role!: StoreRole;
}
