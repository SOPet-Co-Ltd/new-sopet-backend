import { AdminRole } from '../../src/database/entities/admin-role.entity';
import { AdminRolePermission } from '../../src/database/entities/admin-role-permission.entity';
import { StoreRole } from '../../src/database/entities/store-role.entity';
import { StoreRolePermission } from '../../src/database/entities/store-role-permission.entity';
import { IamService } from '../../src/modules/iam/iam.service';
import { StoreRolesService } from '../../src/modules/iam/store-roles.service';

/** TypeORM entities required by IamService / StoreRolesService in e2e harnesses. */
export const iamE2eEntities = [AdminRole, AdminRolePermission, StoreRole, StoreRolePermission];

/** Real IAM providers for e2e modules that construct StoresService. */
export const iamE2eProviders = [IamService, StoreRolesService];
