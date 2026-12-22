import { Module, forwardRef } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AdminRole } from '../../database/entities/admin-role.entity';
import { AdminRolePermission } from '../../database/entities/admin-role-permission.entity';
import { StoreRole } from '../../database/entities/store-role.entity';
import { StoreRolePermission } from '../../database/entities/store-role-permission.entity';
import { User } from '../../database/entities/user.entity';
import { Store } from '../../database/entities/store.entity';
import { StoreMember } from '../../database/entities/store-member.entity';
import { IamService } from './iam.service';
import { AdminRolesService } from './admin-roles.service';
import { StoreRolesService } from './store-roles.service';
import { IamResolver } from './iam.resolver';
import { PermissionsGuard } from './guards/permissions.guard';
import { AuthModule } from '../auth/auth.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      AdminRole,
      AdminRolePermission,
      StoreRole,
      StoreRolePermission,
      User,
      Store,
      StoreMember,
    ]),
    forwardRef(() => AuthModule),
  ],
  providers: [IamService, AdminRolesService, StoreRolesService, IamResolver, PermissionsGuard],
  exports: [IamService, AdminRolesService, StoreRolesService, PermissionsGuard],
})
export class IamModule {}
