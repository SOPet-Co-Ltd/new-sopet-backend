import { UserRole } from '../../database/entities/user.entity';

/** Full platform admin (ops, team, settings). */
export function isFullPlatformAdmin(role: string | undefined): boolean {
  return role === UserRole.ADMIN || role === 'admin';
}

/** Admin dashboard login roles (admin + marketing). */
export function isAdminPortalRole(role: string | undefined): boolean {
  return (
    role === UserRole.ADMIN ||
    role === UserRole.ADMIN_STAFF ||
    role === UserRole.MARKETING ||
    role === 'admin' ||
    role === 'admin_staff' ||
    role === 'marketing'
  );
}

/** Platform staff that may auto-approve taxonomy and use marketing APIs (not store superuser). */
export function isPlatformMarketingStaff(role: string | undefined): boolean {
  return (
    isFullPlatformAdmin(role) ||
    role === UserRole.ADMIN_STAFF ||
    role === UserRole.MARKETING ||
    role === 'admin_staff' ||
    role === 'marketing'
  );
}

export type PortalType = 'admin' | 'vendor';

export function canAccessVendorPortal(user: { role?: string; hasVendorAccess?: boolean }): boolean {
  return user.role === UserRole.VENDOR || user.role === 'vendor' || Boolean(user.hasVendorAccess);
}

export function getAvailablePortals(user: {
  role?: string;
  hasVendorAccess?: boolean;
}): PortalType[] {
  const portals: PortalType[] = [];
  if (isAdminPortalRole(user.role)) {
    portals.push('admin');
  }
  if (canAccessVendorPortal(user)) {
    portals.push('vendor');
  }
  return portals;
}

export function isUserTableRole(role: string | undefined): boolean {
  return (
    role === UserRole.ADMIN ||
    role === UserRole.ADMIN_STAFF ||
    role === UserRole.MARKETING ||
    role === UserRole.VENDOR ||
    role === 'admin' ||
    role === 'admin_staff' ||
    role === 'marketing' ||
    role === 'vendor'
  );
}
