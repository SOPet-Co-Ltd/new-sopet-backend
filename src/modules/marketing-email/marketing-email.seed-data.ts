import { MarketingAutomationKey } from '../../database/entities/enums/marketing-email.enums';

const PROMO_BODY = `<p>สวัสดี {{customerName}},</p>
<p>โปรโมชันพิเศษจาก Sopet — ช้อปสินค้าสำหรับสัตว์เลี้ยงได้ที่ <a href="https://sopet.co.th">sopet.co.th</a></p>`;

const WELCOME_BODY = `<p>สวัสดี {{customerName}},</p>
<p>ขอบคุณที่สมัครรับข่าวสารและโปรโมชันทางอีเมลจาก Sopet</p>`;

const ABANDONED_BODY = `<p>สวัสดี {{customerName}},</p>
<p>คุณยังมีสินค้าในตะกร้า — กลับมาชำระเงินได้ที่ <a href="https://sopet.co.th/cart">ตะกร้าสินค้า</a></p>`;

export const MARKETING_TEMPLATE_SEEDS = [
  {
    name: 'โปรโมชัน',
    subjectTemplate: 'ข่าวสารและโปรโมชันจาก Sopet',
    previewText: 'ข้อเสนอพิเศษสำหรับคุณ',
    bodyHtml: PROMO_BODY,
  },
  {
    name: 'ต้อนรับสมาชิก',
    subjectTemplate: 'ยินดีต้อนรับสู่ Sopet',
    previewText: 'ขอบคุณที่สมัครรับข่าวสาร',
    bodyHtml: WELCOME_BODY,
  },
  {
    name: 'ตะกร้าค้าง',
    subjectTemplate: 'คุณลืมสินค้าในตะกร้าหรือเปล่า?',
    previewText: 'กลับมาชำระเงินได้เลย',
    bodyHtml: ABANDONED_BODY,
  },
] as const;

export const MARKETING_AUTOMATION_SEEDS: Array<{
  key: MarketingAutomationKey;
  enabled: boolean;
  delayMinutes: number;
  subject: string;
  previewText: string;
  bodyHtml: string;
}> = [
  {
    key: MarketingAutomationKey.WELCOME,
    enabled: false,
    delayMinutes: 0,
    subject: 'ยินดีต้อนรับสู่ Sopet',
    previewText: 'ขอบคุณที่สมัครรับข่าวสาร',
    bodyHtml: WELCOME_BODY,
  },
  {
    key: MarketingAutomationKey.ABANDONED_CART,
    enabled: false,
    delayMinutes: 240,
    subject: 'คุณลืมสินค้าในตะกร้าหรือเปล่า?',
    previewText: 'กลับมาชำระเงินได้เลย',
    bodyHtml: ABANDONED_BODY,
  },
];
