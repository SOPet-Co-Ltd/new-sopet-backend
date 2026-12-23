import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
  OneToMany,
  Index,
} from 'typeorm';
import { Store } from './store.entity';
import { StoreRolePermission } from './store-role-permission.entity';

@Entity('store_roles')
@Index(['storeId', 'presetKey'], { unique: true, where: 'preset_key IS NOT NULL' })
export class StoreRole {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'store_id', type: 'uuid' })
  storeId!: string;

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

  @ManyToOne(() => Store, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'store_id' })
  store!: Store;

  @OneToMany(() => StoreRolePermission, (p) => p.role)
  permissions!: StoreRolePermission[];
}
