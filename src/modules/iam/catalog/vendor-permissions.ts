import type { PermissionCatalog } from './types';

export const VENDOR_PERMISSION_CATALOG: PermissionCatalog = {
  domain: 'vendor',
  sections: [
    {
      id: 'dashboard',
      labelTh: 'แดชบอร์ด',
      permissions: [{ id: 'vendor.dashboard.read', labelTh: 'ดูแดชบอร์ดร้าน' }],
    },
    {
      id: 'stores',
      labelTh: 'ร้านค้า',
      permissions: [
        { id: 'vendor.stores.read', labelTh: 'ดูร้านของฉัน' },
        { id: 'vendor.stores.switch', labelTh: 'สลับร้านที่ใช้งาน' },
      ],
    },
    {
      id: 'requests',
      labelTh: 'คำเชิญ / คำขอ',
      permissions: [{ id: 'vendor.requests.read', labelTh: 'ดูคำเชิญและคำขอ' }],
    },
    {
      id: 'orders',
      labelTh: 'คำสั่งซื้อ',
      permissions: [
        { id: 'vendor.orders.read', labelTh: 'ดูคำสั่งซื้อ' },
        { id: 'vendor.orders.write', labelTh: 'จัดการคำสั่งซื้อ' },
      ],
    },
    {
      id: 'products',
      labelTh: 'สินค้า',
      permissions: [
        { id: 'vendor.products.read', labelTh: 'ดูสินค้า' },
        { id: 'vendor.products.write', labelTh: 'จัดการสินค้า' },
      ],
    },
    {
      id: 'customers',
      labelTh: 'ลูกค้า',
      permissions: [{ id: 'vendor.customers.read', labelTh: 'ดูลูกค้าของร้าน' }],
    },
    {
      id: 'reviews',
      labelTh: 'รีวิว',
      permissions: [
        { id: 'vendor.reviews.read', labelTh: 'ดูรีวิว' },
        { id: 'vendor.reviews.reply', labelTh: 'ตอบรีวิว' },
      ],
    },
    {
      id: 'promotions',
      labelTh: 'โปรโมชัน',
      permissions: [
        { id: 'vendor.promotions.read', labelTh: 'ดูโปรโมชันร้าน' },
        { id: 'vendor.promotions.write', labelTh: 'จัดการโปรโมชัน' },
      ],
    },
    {
      id: 'campaigns',
      labelTh: 'แคมเปญลดราคา',
      permissions: [
        { id: 'vendor.campaigns.read', labelTh: 'ดูแคมเปญ' },
        { id: 'vendor.campaigns.write', labelTh: 'จัดการแคมเปญ' },
      ],
    },
    {
      id: 'team',
      labelTh: 'ทีมงาน',
      permissions: [
        { id: 'vendor.team.read', labelTh: 'ดูทีม' },
        { id: 'vendor.team.invite', labelTh: 'เชิญสมาชิก' },
        { id: 'vendor.team.remove', labelTh: 'ลบ/เปลี่ยนบทบาทสมาชิก' },
      ],
    },
    {
      id: 'roles',
      labelTh: 'บทบาทและสิทธิ์',
      permissions: [
        { id: 'vendor.roles.read', labelTh: 'ดูบทบาท' },
        { id: 'vendor.roles.manage', labelTh: 'จัดการบทบาทและสิทธิ์' },
      ],
    },
    {
      id: 'api_keys',
      labelTh: 'API',
      permissions: [
        { id: 'vendor.api_keys.read', labelTh: 'ดู API keys' },
        { id: 'vendor.api_keys.manage', labelTh: 'จัดการ API keys' },
      ],
    },
    {
      id: 'settings_store',
      labelTh: 'ข้อมูลร้านค้า',
      permissions: [
        { id: 'vendor.settings.store.read', labelTh: 'ดูข้อมูลร้าน' },
        { id: 'vendor.settings.store.write', labelTh: 'แก้ไขข้อมูลร้าน' },
      ],
    },
    {
      id: 'settings_payout',
      labelTh: 'รับเงิน',
      permissions: [
        { id: 'vendor.settings.payout.read', labelTh: 'ดูตั้งค่ารับเงิน' },
        { id: 'vendor.settings.payout.write', labelTh: 'แก้ไขตั้งค่ารับเงิน' },
      ],
    },
    {
      id: 'settings_shipping',
      labelTh: 'การจัดส่ง',
      permissions: [
        { id: 'vendor.settings.shipping.read', labelTh: 'ดูการจัดส่งร้าน' },
        { id: 'vendor.settings.shipping.write', labelTh: 'จัดการการจัดส่งร้าน' },
      ],
    },
    {
      id: 'payouts',
      labelTh: 'ถอนเงิน',
      permissions: [
        { id: 'vendor.payouts.read', labelTh: 'ดูยอดและประวัติ' },
        { id: 'vendor.payouts.request', labelTh: 'ขอถอนเงิน' },
      ],
    },
    {
      id: 'reactivation',
      labelTh: 'เปิดใช้งานร้าน',
      permissions: [
        { id: 'vendor.reactivation.read', labelTh: 'ดูสถานะร้าน' },
        { id: 'vendor.reactivation.request', labelTh: 'ยื่นขอเปิดร้าน' },
      ],
    },
    {
      id: 'notifications',
      labelTh: 'การแจ้งเตือน',
      permissions: [{ id: 'vendor.notifications.read', labelTh: 'ดูการแจ้งเตือน' }],
    },
  ],
};

export const VENDOR_OWNER_ONLY_PERMISSIONS = new Set(['vendor.stores.transfer_owner']);
