import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ADMIN_PERMISSION_KEY, STORE_PERMISSION_KEY } from '../../../common/decorators';
import { IS_PUBLIC_KEY } from '../../../common/decorators/public.decorator';
import { getRequestFromContext } from '../../../common/utils/execution-context.util';
import { IamService } from '../iam.service';

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly iamService: IamService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const adminPermission = this.reflector.getAllAndOverride<string>(ADMIN_PERMISSION_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const storePermission = this.reflector.getAllAndOverride<string>(STORE_PERMISSION_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (!adminPermission && !storePermission) {
      return true;
    }

    const { user } = getRequestFromContext(context) as {
      user?: { id?: string; sub?: string; role?: string; storeId?: string };
    };
    const userId = String(user?.id ?? user?.sub ?? '');
    const role = user?.role;

    if (adminPermission) {
      const perms = await this.iamService.resolveAdminPermissions(userId, role);
      this.iamService.assertAdminPermission(
        perms,
        adminPermission,
        this.iamService.isPlatformOwner(role),
      );
    }

    if (storePermission) {
      const args = context.getArgByIndex(1);
      const storeId = (args?.storeId as string | undefined) ?? user?.storeId;
      if (!storeId) {
        this.iamService.assertStorePermission(new Set(), storePermission, false);
      } else {
        const isOwner = await this.iamService.isStoreOwner(userId, storeId);
        const perms = await this.iamService.resolveStorePermissions(userId, storeId, role);
        this.iamService.assertStorePermission(perms, storePermission, isOwner);
      }
    }

    return true;
  }
}
