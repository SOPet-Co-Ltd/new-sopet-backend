import type { PermissionCatalog } from './types';

export const ADMIN_PERMISSION_CATALOG: PermissionCatalog = {
  domain: 'admin',
  sections: [
    {
      id: 'analytics',
      labelTh: 'ภาพรวม',
      permissions: [{ id: 'admin.analytics.read', labelTh: 'ดูภาพรวมแพลตฟอร์ม' }],
    },
    {
      id: 'stores',
      labelTh: 'ร้านค้า',
      permissions: [
        { id: 'admin.stores.read', labelTh: 'ดูรายการร้านค้า' },
        { id: 'admin.stores.create', labelTh: 'สร้างร้านค้า' },
        { id: 'admin.stores.update', labelTh: 'แก้ไขร้านค้า' },
        { id: 'admin.stores.suspend', labelTh: 'ระงับ / เปิดร้าน' },
      ],
    },
    {
      id: 'vendors',
      labelTh: 'ผู้ขาย',
      permissions: [
        { id: 'admin.vendors.read', labelTh: 'ดูผู้ขาย' },
        { id: 'admin.vendors.update', labelTh: 'แก้ไขผู้ขาย' },
        { id: 'admin.vendors.invite', labelTh: 'เชิญผู้ขาย' },
      ],
    },
    {
      id: 'customers',
      labelTh: 'ลูกค้า',
      permissions: [
        { id: 'admin.customers.read', labelTh: 'ดูลูกค้า' },
        { id: 'admin.customers.update', labelTh: 'แก้ไขลูกค้า' },
      ],
    },
    {
      id: 'orders',
      labelTh: 'คำสั่งซื้อ',
      permissions: [
        { id: 'admin.orders.read', labelTh: 'ดูคำสั่งซื้อ' },
        { id: 'admin.orders.update', labelTh: 'จัดการคำสั่งซื้อ' },
      ],
    },
    {
      id: 'requests',
      labelTh: 'ศูนย์คำขอ',
      permissions: [
        { id: 'admin.requests.read', labelTh: 'ดูคำขอร้านค้า' },
        { id: 'admin.requests.review', labelTh: 'อนุมัติ/ปฏิเสธคำขอ' },
      ],
    },
    {
      id: 'reactivation',
      labelTh: 'เปิดใช้งานร้าน',
      permissions: [
        { id: 'admin.reactivation.read', labelTh: 'ดูคำขอเปิดร้าน' },
        { id: 'admin.reactivation.review', labelTh: 'ดำเนินการคำขอเปิดร้าน' },
      ],
    },
    {
      id: 'reviews_import',
      labelTh: 'รีวิวนำเข้า',
      permissions: [
        { id: 'admin.reviews_import.read', labelTh: 'ดูรีวิวนำเข้า' },
        { id: 'admin.reviews_import.approve', labelTh: 'อนุมัติรีวิวนำเข้า' },
      ],
    },
    {
      id: 'bank_transfers',
      labelTh: 'โอนเงินเข้าบัญชี',
      permissions: [
        { id: 'admin.bank_transfers.read', labelTh: 'ดูรายการรอตรวจสอบ' },
        { id: 'admin.bank_transfers.confirm', labelTh: 'ยืนยันรับเงิน' },
      ],
    },
    {
      id: 'manual_payouts',
      labelTh: 'Payout Manual',
      permissions: [
        { id: 'admin.manual_payouts.read', labelTh: 'ดู payout manual' },
        { id: 'admin.manual_payouts.settle', labelTh: 'ดำเนินการ payout' },
      ],
    },
    {
      id: 'promotions',
      labelTh: 'โปรโมชัน',
      permissions: [
        { id: 'admin.promotions.read', labelTh: 'ดูโปรโมชัน' },
        { id: 'admin.promotions.write', labelTh: 'จัดการโปรโมชัน' },
      ],
    },
    {
      id: 'taxonomy',
      labelTh: 'หมวดหมู่และแท็ก',
      permissions: [
        { id: 'admin.taxonomy.read', labelTh: 'ดู taxonomy' },
        { id: 'admin.taxonomy.write', labelTh: 'จัดการ taxonomy' },
      ],
    },
    {
      id: 'shipping',
      labelTh: 'การจัดส่ง',
      permissions: [
        { id: 'admin.shipping.read', labelTh: 'ดูการจัดส่งแพลตฟอร์ม' },
        { id: 'admin.shipping.write', labelTh: 'จัดการการจัดส่ง' },
      ],
    },
    {
      id: 'marketing_email',
      labelTh: 'อีเมลการตลาด',
      permissions: [
        { id: 'admin.marketing_email.read', labelTh: 'ดูแคมเปญอีเมล' },
        { id: 'admin.marketing_email.write', labelTh: 'จัดการแคมเปญอีเมล' },
      ],
    },
    {
      id: 'blog',
      labelTh: 'บทความ',
      permissions: [
        { id: 'admin.blog.read', labelTh: 'ดูบทความ' },
        { id: 'admin.blog.write', labelTh: 'จัดการบทความ' },
      ],
    },
    {
      id: 'search',
      labelTh: 'การค้นหา',
      permissions: [
        { id: 'admin.search.read', labelTh: 'ดูการตั้งค่าค้นหา' },
        { id: 'admin.search.write', labelTh: 'จัดการการค้นหา' },
      ],
    },
    {
      id: 'email_cms',
      labelTh: 'อีเมลระบบ',
      permissions: [
        { id: 'admin.email_cms.read', labelTh: 'ดูเทมเพลต/คอนเทนเนอร์' },
        { id: 'admin.email_cms.write', labelTh: 'แก้ไขอีเมลระบบ' },
      ],
    },
    {
      id: 'platform_ads',
      labelTh: 'โฆษณาและแบนเนอร์',
      permissions: [
        { id: 'admin.platform_ads.read', labelTh: 'ดูโฆษณาแพลตฟอร์ม' },
        { id: 'admin.platform_ads.write', labelTh: 'จัดการโฆษณา' },
      ],
    },
    {
      id: 'audit_logs',
      labelTh: 'บันทึกการใช้งาน',
      permissions: [{ id: 'admin.audit_logs.read', labelTh: 'ดูบันทึกการใช้งาน' }],
    },
    {
      id: 'settings',
      labelTh: 'ตั้งค่าแพลตฟอร์ม',
      permissions: [
        { id: 'admin.settings.read', labelTh: 'ดูตั้งค่า' },
        { id: 'admin.settings.write', labelTh: 'แก้ไขตั้งค่า' },
      ],
    },
    {
      id: 'team',
      labelTh: 'ทีมผู้ดูแล',
      permissions: [
        { id: 'admin.team.read', labelTh: 'ดูทีม' },
        { id: 'admin.team.invite', labelTh: 'เชิญสมาชิก' },
        { id: 'admin.team.deactivate', labelTh: 'เปิด/ปิดใช้งานสมาชิก' },
        { id: 'admin.team.remove', labelTh: 'ลบสมาชิกทีมผู้ดูแล' },
      ],
    },
    {
      id: 'roles',
      labelTh: 'บทบาทและสิทธิ์',
      permissions: [
        { id: 'admin.roles.read', labelTh: 'ดูบทบาท' },
        { id: 'admin.roles.manage', labelTh: 'จัดการบทบาทและสิทธิ์' },
      ],
    },
    {
      id: 'notifications',
      labelTh: 'การแจ้งเตือน',
      permissions: [{ id: 'admin.notifications.read', labelTh: 'ดูการแจ้งเตือน' }],
    },
  ],
};

export const ADMIN_OWNER_ONLY_PERMISSIONS = new Set([
  'admin.stores.transfer_owner',
  'admin.team.promote_owner',
]);
