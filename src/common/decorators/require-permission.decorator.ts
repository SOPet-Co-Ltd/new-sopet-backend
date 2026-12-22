import { SetMetadata } from '@nestjs/common';

export const ADMIN_PERMISSION_KEY = 'admin_permission';
export const STORE_PERMISSION_KEY = 'store_permission';

/** Platform admin action permission (admin.*) */
export const RequireAdminPermission = (permissionId: string) =>
  SetMetadata(ADMIN_PERMISSION_KEY, permissionId);

/** Store-scoped vendor action permission (vendor.*) */
export const RequireStorePermission = (permissionId: string) =>
  SetMetadata(STORE_PERMISSION_KEY, permissionId);
