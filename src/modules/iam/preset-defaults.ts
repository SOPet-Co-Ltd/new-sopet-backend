import { allPermissionIds } from './catalog/types';
import { ADMIN_PERMISSION_CATALOG } from './catalog/admin-permissions';
import { VENDOR_PERMISSION_CATALOG } from './catalog/vendor-permissions';

const ALL_ADMIN = allPermissionIds(ADMIN_PERMISSION_CATALOG);

/** Legacy marketing allowlist → permission set */
export const ADMIN_PRESET_MARKETING_PERMISSIONS: string[] = [
  'admin.analytics.read',
  'admin.promotions.read',
  'admin.promotions.write',
  'admin.taxonomy.read',
  'admin.taxonomy.write',
  'admin.marketing_email.read',
  'admin.marketing_email.write',
  'admin.blog.read',
  'admin.blog.write',
  'admin.search.read',
  'admin.search.write',
  'admin.email_cms.read',
  'admin.email_cms.write',
  'admin.platform_ads.read',
  'admin.platform_ads.write',
  'admin.notifications.read',
];

/** Broad operations preset (no team/roles/settings by default) */
export const ADMIN_PRESET_MANAGER_PERMISSIONS: string[] = ALL_ADMIN.filter(
  (id) =>
    !id.startsWith('admin.roles.') &&
    !id.startsWith('admin.team.') &&
    !id.startsWith('admin.settings.write') &&
    id !== 'admin.settings.read',
);

export const ADMIN_PRESET_STAFF_PERMISSIONS: string[] = ALL_ADMIN.filter((id) =>
  id.endsWith('.read'),
);

export const VENDOR_PRESET_MANAGER_PERMISSIONS: string[] = [
  'vendor.dashboard.read',
  'vendor.stores.read',
  'vendor.stores.switch',
  'vendor.requests.read',
  'vendor.orders.read',
  'vendor.orders.write',
  'vendor.products.read',
  'vendor.products.write',
  'vendor.customers.read',
  'vendor.reviews.read',
  'vendor.reviews.reply',
  'vendor.promotions.read',
  'vendor.promotions.write',
  'vendor.campaigns.read',
  'vendor.campaigns.write',
  'vendor.team.read',
  'vendor.team.invite',
  'vendor.team.remove',
  'vendor.roles.read',
  'vendor.api_keys.read',
  'vendor.api_keys.manage',
  'vendor.settings.store.read',
  'vendor.settings.store.write',
  'vendor.settings.shipping.read',
  'vendor.settings.shipping.write',
  'vendor.settings.payout.read',
  'vendor.payouts.read',
  'vendor.reactivation.read',
  'vendor.reactivation.request',
  'vendor.notifications.read',
];

export const VENDOR_PRESET_STAFF_PERMISSIONS: string[] = [
  'vendor.dashboard.read',
  'vendor.stores.read',
  'vendor.stores.switch',
  'vendor.requests.read',
  'vendor.orders.read',
  'vendor.orders.write',
  'vendor.products.read',
  'vendor.products.write',
  'vendor.customers.read',
  'vendor.reviews.read',
  'vendor.reviews.reply',
  'vendor.promotions.read',
  'vendor.promotions.write',
  'vendor.campaigns.read',
  'vendor.campaigns.write',
  'vendor.team.read',
  'vendor.roles.read',
  'vendor.settings.store.read',
  'vendor.settings.shipping.read',
  'vendor.settings.payout.read',
  'vendor.payouts.read',
  'vendor.notifications.read',
];

export const VENDOR_PRESET_DEVELOPER_PERMISSIONS: string[] = [
  'vendor.dashboard.read',
  'vendor.stores.read',
  'vendor.stores.switch',
  'vendor.requests.read',
  'vendor.orders.read',
  'vendor.products.read',
  'vendor.team.read',
  'vendor.roles.read',
  'vendor.api_keys.read',
  'vendor.api_keys.manage',
  'vendor.settings.store.read',
  'vendor.notifications.read',
];

export const ADMIN_PRESET_KEYS = {
  marketing: 'marketing',
  manager: 'manager',
  staff: 'staff',
} as const;

export const VENDOR_PRESET_KEYS = {
  manager: 'manager',
  staff: 'staff',
  developer: 'developer',
} as const;

export const ADMIN_PRESET_NAMES: Record<string, string> = {
  marketing: 'การตลาด',
  manager: 'ผู้จัดการ',
  staff: 'พนักงาน',
};

export const VENDOR_PRESET_NAMES: Record<string, string> = {
  manager: 'ผู้จัดการ',
  staff: 'พนักงาน',
  developer: 'นักพัฒนา',
};

export function defaultPermissionsForAdminPreset(presetKey: string): string[] {
  switch (presetKey) {
    case ADMIN_PRESET_KEYS.marketing:
      return [...ADMIN_PRESET_MARKETING_PERMISSIONS];
    case ADMIN_PRESET_KEYS.manager:
      return [...ADMIN_PRESET_MANAGER_PERMISSIONS];
    case ADMIN_PRESET_KEYS.staff:
      return [...ADMIN_PRESET_STAFF_PERMISSIONS];
    default:
      return [];
  }
}

export function defaultPermissionsForVendorPreset(presetKey: string): string[] {
  switch (presetKey) {
    case VENDOR_PRESET_KEYS.manager:
      return [...VENDOR_PRESET_MANAGER_PERMISSIONS];
    case VENDOR_PRESET_KEYS.staff:
      return [...VENDOR_PRESET_STAFF_PERMISSIONS];
    case VENDOR_PRESET_KEYS.developer:
      return [...VENDOR_PRESET_DEVELOPER_PERMISSIONS];
    default:
      return [];
  }
}

export const ALL_VENDOR_IDS = allPermissionIds(VENDOR_PERMISSION_CATALOG);
