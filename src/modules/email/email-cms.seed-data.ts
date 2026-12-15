import { EmailTemplateKey } from '../../database/entities/enums/email-template.enums';
import {
  buildEmailContainerShellHtml,
  emailCta,
  emailHeroBadge,
  emailHighlightBox,
  emailHighlightBoxTrusted,
  emailInfoPanel,
  emailNote,
  emailSectionHeading,
  emailSectionTitle,
  emailStackedFactRow,
  emailTotalsPanelHtml,
  emailTotalsRow,
} from './email-layout';

/**
 * Pure string-constant seed source for the Email CMS migration (Design Doc §
 * Seed Migration Approach). Deliberately framework-free (no NestJS/TypeORM
 * imports) so the migration can import it directly. Mirrors the structure
 * and Thai copy of `email-templates.ts` + the eight template functions.
 */

export const DEFAULT_CONTAINER_SEED = {
  name: 'Sopet Default',
  isDefault: true,
  htmlShell: buildEmailContainerShellHtml(),
};

export interface EmailContentTemplateSeed {
  key: EmailTemplateKey;
  name: string;
  subjectTemplate: string;
  bodyHtml: string;
  textTemplate: string;
  enabled: boolean;
}

export const CONTENT_TEMPLATE_SEEDS: EmailContentTemplateSeed[] = [
  {
    key: EmailTemplateKey.VENDOR_INVITE,
    name: 'คำเชิญผู้ขาย',
    subjectTemplate: 'คำเชิญเข้าร่วม Sopet ในฐานะผู้ขาย',
    textTemplate:
      'คุณได้รับเชิญให้เข้าร่วม Sopet ในฐานะผู้ขาย กรุณาเปิดลิงก์นี้เพื่อสมัคร: {{inviteUrl}}',
    bodyHtml: `${emailHeroBadge('คำเชิญพิเศษ', 'primary', { escapeLabel: false })}
    ${emailSectionTitle('ยินดีต้อนรับสู่ทีมผู้ขาย Sopet', 'เริ่มต้นขายสินค้าสำหรับสัตว์เลี้ยงบนแพลตฟอร์มที่ลูกค้าไว้วางใจ', { escape: false })}
    ${emailHighlightBox('คุณได้รับเชิญให้เปิดร้านค้าบน Sopet กรุณาตั้งรหัสผ่านและเริ่มจัดการสินค้า คำสั่งซื้อ และโปรโมชันของร้านคุณได้ทันที', { escape: false })}
    ${emailInfoPanel(
      emailStackedFactRow('บทบาท', 'ผู้ขาย (Vendor)', { escape: false }) +
        emailStackedFactRow('สิทธิ์การใช้งาน', 'จัดการร้านค้าและสินค้า', { escape: false }) +
        emailStackedFactRow('อายุลิงก์', '7 วัน', { escape: false, last: true }),
    )}
    ${emailCta('{{inviteUrl}}', 'ยอมรับคำเชิญและเริ่มต้น', 'ลิงก์นี้จะหมดอายุภายใน 7 วัน', { escape: false })}
    ${emailNote('หากคุณไม่ได้คาดหวังอีเมลนี้ สามารถเพิกเฉยได้อย่างปลอดภัย', { escape: false })}`,
    enabled: true,
  },
  {
    key: EmailTemplateKey.ADMIN_INVITE,
    name: 'คำเชิญผู้ดูแลระบบ',
    subjectTemplate: 'คำเชิญเข้าร่วมทีมผู้ดูแลระบบ Sopet',
    textTemplate: 'คุณได้รับเชิญให้เป็นผู้ดูแลระบบ Sopet กรุณาเปิดลิงก์นี้: {{inviteUrl}}',
    bodyHtml: `${emailHeroBadge('ทีมผู้ดูแลระบบ', 'primary', { escapeLabel: false })}
    ${emailSectionTitle('คำเชิญเป็นผู้ดูแลระบบ', 'เข้าร่วมทีมงานเพื่อดูแลแพลตฟอร์ม Sopet', { escape: false })}
    ${emailHighlightBox('คุณได้รับสิทธิ์เข้าถึงระบบผู้ดูแลแพลตฟอร์ม กรุณาตั้งรหัสผ่านก่อนเข้าใช้งานครั้งแรก', { escape: false })}
    ${emailInfoPanel(
      emailStackedFactRow('บทบาท', 'ผู้ดูแลระบบ (Admin)', { escape: false }) +
        emailStackedFactRow('การเข้าถึง', 'แผงควบคุมแพลตฟอร์ม', { escape: false }) +
        emailStackedFactRow('อายุลิงก์', '7 วัน', { escape: false, last: true }),
    )}
    ${emailCta('{{inviteUrl}}', 'ยอมรับคำเชิญ', 'ลิงก์นี้จะหมดอายุภายใน 7 วัน', { escape: false })}`,
    enabled: true,
  },
  {
    key: EmailTemplateKey.STORE_MEMBER_INVITE,
    name: 'คำเชิญทีมร้านค้า',
    subjectTemplate: 'คำเชิญเข้าร่วมทีมร้าน {{storeName}}',
    textTemplate: 'คุณได้รับเชิญให้เข้าร่วมทีมร้าน {{storeName}} บน Sopet: {{inviteUrl}}',
    bodyHtml: `${emailHeroBadge('ทีมร้านค้า', 'primary', { escapeLabel: false })}
    ${emailSectionTitle('เข้าร่วมทีมร้านของคุณ', 'คุณได้รับเชิญให้ช่วยดูแลร้าน {{storeName}} บน Sopet', { escape: false })}
    ${emailHighlightBox('หลังจากยอมรับคำเชิญ คุณจะสามารถเข้าถึงแดชบอร์ดร้านค้า จัดการออเดอร์ และทำงานร่วมกับทีมได้ทันที', { escape: false })}
    ${emailInfoPanel(
      emailStackedFactRow('ร้านค้า', '{{storeName}}', { escape: false }) +
        emailStackedFactRow('สิทธิ์', 'สมาชิกทีมร้าน', { escape: false }) +
        emailStackedFactRow('อายุลิงก์', '7 วัน', { escape: false, last: true }),
    )}
    ${emailCta('{{inviteUrl}}', 'ยอมรับคำเชิญ', 'ลิงก์นี้จะหมดอายุภายใน 7 วัน', { escape: false })}`,
    enabled: true,
  },
  {
    key: EmailTemplateKey.PASSWORD_RESET,
    name: 'รีเซ็ตรหัสผ่าน',
    subjectTemplate: 'รีเซ็ตรหัสผ่าน Sopet',
    textTemplate: 'กรุณาเปิดลิงก์นี้เพื่อรีเซ็ตรหัสผ่านของคุณ: {{resetUrl}}',
    bodyHtml: `${emailHeroBadge('ความปลอดภัยบัญชี', 'info', { escapeLabel: false })}
    ${emailSectionTitle('รีเซ็ตรหัสผ่าน', 'เราได้รับคำขอให้รีเซ็ตรหัสผ่านสำหรับบัญชีของคุณ', { escape: false })}
    ${emailHighlightBox('หากคุณเป็นผู้ร้องขอ กรุณากดปุ่มด้านล่างเพื่อตั้งรหัสผ่านใหม่ หากไม่ใช่ กรุณาเพิกเฉยอีเมลนี้', { escape: false })}
    ${emailInfoPanel(
      emailStackedFactRow('การดำเนินการ', 'ตั้งรหัสผ่านใหม่', { escape: false }) +
        emailStackedFactRow('อายุลิงก์', '1 ชั่วโมง', { escape: false }) +
        emailStackedFactRow('คำแนะนำ', 'ใช้ลิงก์เพียงครั้งเดียว', { escape: false, last: true }),
    )}
    ${emailCta('{{resetUrl}}', 'ตั้งรหัสผ่านใหม่', 'ลิงก์นี้จะหมดอายุภายใน 1 ชั่วโมง', { escape: false })}`,
    enabled: true,
  },
  {
    key: EmailTemplateKey.EMAIL_VERIFICATION,
    name: 'ยืนยันอีเมล',
    subjectTemplate: 'ยืนยันอีเมล Sopet',
    textTemplate: 'กรุณาเปิดลิงก์นี้เพื่อยืนยันอีเมลของคุณ: {{verifyUrl}}',
    bodyHtml: `${emailHeroBadge('ยืนยันอีเมล', 'info', { escapeLabel: false })}
    ${emailSectionTitle('ยืนยันอีเมลของคุณ', 'กรุณายืนยันอีเมลเพื่อใช้งานบัญชีผู้ขายบน Sopet', { escape: false })}
    ${emailHighlightBox('หากคุณเป็นผู้ร้องขอ กรุณากดปุ่มด้านล่างเพื่อยืนยันอีเมล หากไม่ใช่ กรุณาเพิกเฉยอีเมลนี้', { escape: false })}
    ${emailInfoPanel(
      emailStackedFactRow('การดำเนินการ', 'ยืนยันอีเมล', { escape: false }) +
        emailStackedFactRow('อายุลิงก์', '24 ชั่วโมง', { escape: false }) +
        emailStackedFactRow('คำแนะนำ', 'ใช้ลิงก์เพียงครั้งเดียว', { escape: false, last: true }),
    )}
    ${emailCta('{{verifyUrl}}', 'ยืนยันอีเมล', 'ลิงก์นี้จะหมดอายุภายใน 24 ชั่วโมง', { escape: false })}`,
    enabled: true,
  },
  {
    key: EmailTemplateKey.ORDER_PAID,
    name: 'ชำระเงินสำเร็จ',
    subjectTemplate: 'ชำระเงินสำเร็จ — คำสั่งซื้อ {{orderNumber}}',
    textTemplate:
      'ขอบคุณที่ชำระเงินสำหรับคำสั่งซื้อ {{orderNumber}} ยอดรวม {{total}} ดูรายละเอียด: {{orderUrl}}',
    bodyHtml: `${emailHeroBadge('ชำระเงินสำเร็จ', 'success', { escapeLabel: false })}
    ${emailSectionTitle('ขอบคุณสำหรับคำสั่งซื้อ', 'เราได้รับการชำระเงินของคุณเรียบร้อยแล้ว และกำลังเตรียมคำสั่งซื้อให้คุณ', { escape: false })}
    ${emailInfoPanel(
      emailStackedFactRow('หมายเลขคำสั่งซื้อ', '{{orderNumber}}', { escape: false }) +
        emailStackedFactRow('วันที่สั่งซื้อ', '{{orderDate}}', { escape: false }) +
        emailStackedFactRow('ช่องทางชำระเงิน', '{{paymentMethod}}', { escape: false }) +
        emailStackedFactRow('ผู้สั่งซื้อ', '{{customerName}}', { escape: false, last: true }),
    )}
    ${emailSectionHeading('รายการสินค้า', { escape: false })}
    {{itemsHtml}}
    ${emailTotalsPanelHtml(
      emailTotalsRow('ยอดสินค้า', '{{subtotal}}', false, { escape: false }) +
        emailTotalsRow('ส่วนลด', '-{{discountAmount}}', false, { escape: false }) +
        emailTotalsRow('ค่าจัดส่ง', '{{shippingFee}}', false, { escape: false }) +
        emailTotalsRow('ยอดชำระทั้งหมด', '{{total}}', true, { escape: false }),
    )}
    ${emailCta('{{orderUrl}}', 'ดูรายละเอียดคำสั่งซื้อ', undefined, { escape: false })}
    ${emailNote('สามารถดูอัพเดตสินค้า ผ่านไลน์ @sopet', { escape: false })}`,
    enabled: true,
  },
  {
    key: EmailTemplateKey.ORDER_STATUS_CHANGED,
    name: 'อัปเดตสถานะคำสั่งซื้อ',
    subjectTemplate: 'คำสั่งซื้อ {{orderNumber}} — {{statusLabel}}',
    textTemplate:
      'คำสั่งซื้อ {{orderNumber}} อัปเดตสถานะเป็น {{statusLabel}} ติดตามคำสั่งซื้อ: {{orderUrl}}',
    bodyHtml: `${emailHeroBadge('สถานะ: {{statusLabel}}', 'info', { escapeLabel: false })}
    ${emailSectionTitle('อัปเดตคำสั่งซื้อของคุณ', 'มีการเปลี่ยนแปลงสถานะคำสั่งซื้อล่าสุด', { escape: false })}
    ${emailHighlightBoxTrusted('คำสั่งซื้อ <strong>{{orderNumber}}</strong> ของคุณตอนนี้อยู่ในสถานะ <strong>{{statusLabel}}</strong>')}
    ${emailInfoPanel(
      emailStackedFactRow('หมายเลขคำสั่งซื้อ', '{{orderNumber}}', { escape: false }) +
        emailStackedFactRow('สถานะปัจจุบัน', '{{statusLabel}}', { escape: false }) +
        emailStackedFactRow('วันที่สั่งซื้อ', '{{orderDate}}', { escape: false, last: true }),
    )}
    ${emailCta('{{orderUrl}}', 'ติดตามคำสั่งซื้อ', undefined, { escape: false })}
    ${emailNote('คุณสามารถตรวจสอบรายละเอียดและประวัติการจัดส่งได้จากลิงก์ด้านบน', { escape: false })}`,
    enabled: true,
  },
  {
    key: EmailTemplateKey.ORDER_SHIPPED,
    name: 'แจ้งจัดส่งพัสดุ',
    subjectTemplate: 'คำสั่งซื้อ {{orderNumber}} — {{statusLabel}}',
    textTemplate:
      'คำสั่งซื้อ {{orderNumber}} อัปเดตสถานะเป็น {{statusLabel}}.\n{{shipmentsText}}\nติดตามคำสั่งซื้อ: {{orderUrl}}',
    bodyHtml: `${emailHeroBadge('สถานะ: {{statusLabel}}', 'info', { escapeLabel: false })}
    ${emailSectionTitle('อัปเดตคำสั่งซื้อของคุณ', 'คำสั่งซื้อของคุณถูกจัดส่งแล้ว')}
    ${emailHighlightBoxTrusted('คำสั่งซื้อ <strong>{{orderNumber}}</strong> ของคุณตอนนี้อยู่ในสถานะ <strong>{{statusLabel}}</strong>')}
    ${emailInfoPanel(
      emailStackedFactRow('หมายเลขคำสั่งซื้อ', '{{orderNumber}}', { escape: false }) +
        emailStackedFactRow('สถานะปัจจุบัน', '{{statusLabel}}', { escape: false }) +
        emailStackedFactRow('วันที่สั่งซื้อ', '{{orderDate}}', { escape: false, last: true }),
    )}
    {{shipmentsHtml}}
    ${emailCta('{{orderUrl}}', 'ติดตามคำสั่งซื้อ', undefined, { escape: false })}
    ${emailNote('คุณสามารถตรวจสอบรายละเอียดและประวัติการจัดส่งได้จากลิงก์ด้านบน', { escape: false })}`,
    enabled: true,
  },
  {
    key: EmailTemplateKey.VENDOR_ACCOUNT_SUSPENDED,
    name: 'บัญชีผู้ขายถูกระงับ',
    subjectTemplate: 'บัญชีผู้ขาย Sopet ของคุณถูกระงับ',
    textTemplate:
      'เรียนคุณ{{vendorName}} บัญชีผู้ขายของคุณบน Sopet ({{storeName}}) ถูกระงับชั่วคราว คุณจะไม่สามารถเข้าสู่ระบบได้ กรุณาติดต่อฝ่ายสนับสนุนหากต้องการความช่วยเหลือ',
    bodyHtml: `${emailHeroBadge('บัญชีถูกระงับ', 'info', { escapeLabel: false })}
    ${emailSectionTitle('บัญชีผู้ขายของคุณถูกระงับ', 'คุณจะไม่สามารถเข้าสู่ระบบแผงผู้ขายได้จนกว่าบัญชีจะได้รับการเปิดใช้งานอีกครั้ง', { escape: false })}
    ${emailHighlightBox('ผู้ดูแลระบบได้ระงับบัญชีผู้ขายของคุณบน Sopet ชั่วคราว หากคุณเชื่อว่านี่เป็นความผิดพลาด หรือต้องการขอเปิดใช้งานอีกครั้ง กรุณาติดต่อฝ่ายสนับสนุน', { escape: false })}
    ${emailInfoPanel(
      emailStackedFactRow('บัญชี', '{{vendorName}}', { escape: false }) +
        emailStackedFactRow('ร้านค้า', '{{storeName}}', { escape: false }) +
        emailStackedFactRow('สถานะ', 'ระงับชั่วคราว', { escape: false, last: true }),
    )}
    ${emailNote('หากต้องการความช่วยเหลือ กรุณาติดต่อทีมงาน Sopet ผ่านช่องทางสนับสนุนบนเว็บไซต์', { escape: false })}`,
    enabled: true,
  },
];
