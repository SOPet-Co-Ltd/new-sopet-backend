import {
  buildEmailLayoutHtml,
  emailCta,
  emailHeroBadge,
  emailHighlightBox,
  emailHighlightBoxTrusted,
  emailInfoPanel,
  emailNote,
  emailOrderItemCardsHtml,
  emailSectionHeading,
  emailSectionTitle,
  emailStackedFactRow,
  emailTotalsPanelHtml,
  emailTotalsRow,
} from './email-layout';
import {
  buildShipmentsHtml,
  buildShipmentsText,
  type EmailShipmentLine,
} from './email-shipments.util';

export interface EmailTemplateBrand {
  logoUrl: string;
}

export interface EmailTemplateResult {
  subject: string;
  html: string;
  text: string;
}

export interface OrderPaidLineItem {
  productName: string;
  variantOptions?: Record<string, string>;
  quantity: number;
  unitPrice: number;
  subtotal: number;
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function formatCurrency(amount: number): string {
  return Number(amount).toLocaleString('th-TH');
}

export function formatOrderStatus(status: string): string {
  const labels: Record<string, string> = {
    pending_payment: 'รอชำระเงิน',
    paid: 'ชำระเงินแล้ว',
    processing: 'ระหว่างดำเนินการ',
    on_hold: 'พักการจัดส่ง',
    hold_resumed: 'กลับมาดำเนินการ',
    shipped: 'จัดส่งแล้ว',
    delivered: 'จัดส่งสำเร็จ',
    cancelled: 'ยกเลิกแล้ว',
    refunded: 'คืนเงินแล้ว',
  };

  return labels[status] ?? status.replace(/_/g, ' ');
}

export function formatPaymentMethod(method: string): string {
  const labels: Record<string, string> = {
    promptpay: 'พร้อมเพย์',
    credit_card: 'บัตรเครดิต/เดบิต',
    cod: 'เก็บเงินปลายทาง',
    bank_transfer: 'โอนเงินเข้าบัญชี',
  };

  return labels[method] ?? method;
}

function layout(brand: EmailTemplateBrand, content: string, preheader?: string): string {
  return buildEmailLayoutHtml({ logoUrl: brand.logoUrl, content, preheader });
}

/**
 * Card fragments for CMS `{{itemsHtml}}`. Each line item is a stacked card
 * (not table rows).
 */
export function orderItemsRows(items: OrderPaidLineItem[]): string {
  return emailOrderItemCardsHtml(
    items.map((item) => ({
      ...item,
      formatCurrency,
    })),
  );
}

/** Order line items for the TS fallback `orderPaidTemplate` path. */
export function orderItemsTable(items: OrderPaidLineItem[]): string {
  return `${emailSectionHeading('รายการสินค้า')}${orderItemsRows(items)}`;
}

function totalsPanel(params: {
  subtotal: number;
  discountAmount: number;
  shippingFee: number;
  total: number;
}): string {
  const rows = [
    { label: 'ยอดสินค้า', value: `฿${formatCurrency(params.subtotal)}`, emphasize: false },
    ...(params.discountAmount > 0
      ? [{ label: 'ส่วนลด', value: `-฿${formatCurrency(params.discountAmount)}`, emphasize: false }]
      : []),
    { label: 'ค่าจัดส่ง', value: `฿${formatCurrency(params.shippingFee)}`, emphasize: false },
    { label: 'ยอดชำระทั้งหมด', value: `฿${formatCurrency(params.total)}`, emphasize: true },
  ];

  const cells = rows.map((row) => emailTotalsRow(row.label, row.value, row.emphasize)).join('');

  return emailTotalsPanelHtml(cells);
}

function infoPanel(rows: Array<{ label: string; value: string }>): string {
  const cells = rows
    .map((row, index) =>
      emailStackedFactRow(row.label, row.value, { last: index === rows.length - 1 }),
    )
    .join('');

  return emailInfoPanel(cells);
}

export function vendorInviteTemplate(
  brand: EmailTemplateBrand,
  params: { inviteUrl: string },
): EmailTemplateResult {
  const subject = 'คำเชิญเข้าร่วม Sopet ในฐานะผู้ขาย';
  const text = `คุณได้รับเชิญให้เข้าร่วม Sopet ในฐานะผู้ขาย กรุณาเปิดลิงก์นี้เพื่อสมัคร: ${params.inviteUrl}`;
  const html = layout(
    brand,
    `
    ${emailHeroBadge('คำเชิญพิเศษ')}
    ${emailSectionTitle('ยินดีต้อนรับสู่ทีมผู้ขาย Sopet', 'เริ่มต้นขายสินค้าสำหรับสัตว์เลี้ยงบนแพลตฟอร์มที่ลูกค้าไว้วางใจ')}
    ${emailHighlightBox('คุณได้รับเชิญให้เปิดร้านค้าบน Sopet กรุณาตั้งรหัสผ่านและเริ่มจัดการสินค้า คำสั่งซื้อ และโปรโมชันของร้านคุณได้ทันที')}
    ${infoPanel([
      { label: 'บทบาท', value: 'ผู้ขาย (Vendor)' },
      { label: 'สิทธิ์การใช้งาน', value: 'จัดการร้านค้าและสินค้า' },
      { label: 'อายุลิงก์', value: '7 วัน' },
    ])}
    ${emailCta(params.inviteUrl, 'ยอมรับคำเชิญและเริ่มต้น', 'ลิงก์นี้จะหมดอายุภายใน 7 วัน')}
    ${emailNote('หากคุณไม่ได้คาดหวังอีเมลนี้ สามารถเพิกเฉยได้อย่างปลอดภัย')}
  `,
    subject,
  );

  return { subject, html, text };
}

export function adminInviteTemplate(
  brand: EmailTemplateBrand,
  params: { inviteUrl: string },
): EmailTemplateResult {
  const subject = 'คำเชิญเข้าร่วมทีมผู้ดูแลระบบ Sopet';
  const text = `คุณได้รับเชิญให้เป็นผู้ดูแลระบบ Sopet กรุณาเปิดลิงก์นี้: ${params.inviteUrl}`;
  const html = layout(
    brand,
    `
    ${emailHeroBadge('ทีมผู้ดูแลระบบ')}
    ${emailSectionTitle('คำเชิญเป็นผู้ดูแลระบบ', 'เข้าร่วมทีมงานเพื่อดูแลแพลตฟอร์ม Sopet')}
    ${emailHighlightBox('คุณได้รับสิทธิ์เข้าถึงระบบผู้ดูแลแพลตฟอร์ม กรุณาตั้งรหัสผ่านก่อนเข้าใช้งานครั้งแรก')}
    ${infoPanel([
      { label: 'บทบาท', value: 'ผู้ดูแลระบบ (Admin)' },
      { label: 'การเข้าถึง', value: 'แผงควบคุมแพลตฟอร์ม' },
      { label: 'อายุลิงก์', value: '7 วัน' },
    ])}
    ${emailCta(params.inviteUrl, 'ยอมรับคำเชิญ', 'ลิงก์นี้จะหมดอายุภายใน 7 วัน')}
  `,
    subject,
  );

  return { subject, html, text };
}

export function storeMemberInviteTemplate(
  brand: EmailTemplateBrand,
  params: { inviteUrl: string; storeName: string },
): EmailTemplateResult {
  const subject = `คำเชิญเข้าร่วมทีมร้าน ${params.storeName}`;
  const text = `คุณได้รับเชิญให้เข้าร่วมทีมร้าน ${params.storeName} บน Sopet: ${params.inviteUrl}`;
  const html = layout(
    brand,
    `
    ${emailHeroBadge('ทีมร้านค้า')}
    ${emailSectionTitle('เข้าร่วมทีมร้านของคุณ', `คุณได้รับเชิญให้ช่วยดูแลร้าน ${params.storeName} บน Sopet`)}
    ${emailHighlightBox('หลังจากยอมรับคำเชิญ คุณจะสามารถเข้าถึงแดชบอร์ดร้านค้า จัดการออเดอร์ และทำงานร่วมกับทีมได้ทันที')}
    ${infoPanel([
      { label: 'ร้านค้า', value: params.storeName },
      { label: 'สิทธิ์', value: 'สมาชิกทีมร้าน' },
      { label: 'อายุลิงก์', value: '7 วัน' },
    ])}
    ${emailCta(params.inviteUrl, 'ยอมรับคำเชิญ', 'ลิงก์นี้จะหมดอายุภายใน 7 วัน')}
  `,
    subject,
  );

  return { subject, html, text };
}

export function passwordResetTemplate(
  brand: EmailTemplateBrand,
  params: { resetUrl: string },
): EmailTemplateResult {
  const subject = 'รีเซ็ตรหัสผ่าน Sopet';
  const text = `กรุณาเปิดลิงก์นี้เพื่อรีเซ็ตรหัสผ่านของคุณ: ${params.resetUrl}`;
  const html = layout(
    brand,
    `
    ${emailHeroBadge('ความปลอดภัยบัญชี', 'info')}
    ${emailSectionTitle('รีเซ็ตรหัสผ่าน', 'เราได้รับคำขอให้รีเซ็ตรหัสผ่านสำหรับบัญชีของคุณ')}
    ${emailHighlightBox('หากคุณเป็นผู้ร้องขอ กรุณากดปุ่มด้านล่างเพื่อตั้งรหัสผ่านใหม่ หากไม่ใช่ กรุณาเพิกเฉยอีเมลนี้')}
    ${infoPanel([
      { label: 'การดำเนินการ', value: 'ตั้งรหัสผ่านใหม่' },
      { label: 'อายุลิงก์', value: '1 ชั่วโมง' },
      { label: 'คำแนะนำ', value: 'ใช้ลิงก์เพียงครั้งเดียว' },
    ])}
    ${emailCta(params.resetUrl, 'ตั้งรหัสผ่านใหม่', 'ลิงก์นี้จะหมดอายุภายใน 1 ชั่วโมง')}
  `,
    subject,
  );

  return { subject, html, text };
}

export function emailVerificationTemplate(
  brand: EmailTemplateBrand,
  params: { verifyUrl: string },
): EmailTemplateResult {
  const subject = 'ยืนยันอีเมล Sopet';
  const text = `กรุณาเปิดลิงก์นี้เพื่อยืนยันอีเมลของคุณ: ${params.verifyUrl}`;
  const html = layout(
    brand,
    `
    ${emailHeroBadge('ยืนยันอีเมล', 'info')}
    ${emailSectionTitle('ยืนยันอีเมลของคุณ', 'กรุณายืนยันอีเมลเพื่อใช้งานบัญชีผู้ขายบน Sopet')}
    ${emailHighlightBox('หากคุณเป็นผู้ร้องขอ กรุณากดปุ่มด้านล่างเพื่อยืนยันอีเมล หากไม่ใช่ กรุณาเพิกเฉยอีเมลนี้')}
    ${infoPanel([
      { label: 'การดำเนินการ', value: 'ยืนยันอีเมล' },
      { label: 'อายุลิงก์', value: '24 ชั่วโมง' },
      { label: 'คำแนะนำ', value: 'ใช้ลิงก์เพียงครั้งเดียว' },
    ])}
    ${emailCta(params.verifyUrl, 'ยืนยันอีเมล', 'ลิงก์นี้จะหมดอายุภายใน 24 ชั่วโมง')}
  `,
    subject,
  );

  return { subject, html, text };
}

export function orderPaidTemplate(
  brand: EmailTemplateBrand,
  params: {
    orderNumber: string;
    orderDate: string;
    paymentMethod: string;
    customerName?: string;
    items: OrderPaidLineItem[];
    subtotal: number;
    discountAmount: number;
    shippingFee: number;
    total: number;
    orderUrl: string;
  },
): EmailTemplateResult {
  const formattedTotal = formatCurrency(params.total);
  const subject = `ชำระเงินสำเร็จ — คำสั่งซื้อ ${params.orderNumber}`;
  const itemSummary = params.items
    .map((item) => `${item.productName} x${item.quantity} = ฿${formatCurrency(item.subtotal)}`)
    .join('; ');
  const text = `ขอบคุณที่ชำระเงินสำหรับคำสั่งซื้อ ${params.orderNumber} ยอดรวม ฿${formattedTotal}. รายการ: ${itemSummary}. ดูรายละเอียด: ${params.orderUrl}`;

  const html = layout(
    brand,
    `
    ${emailHeroBadge('ชำระเงินสำเร็จ', 'success')}
    ${emailSectionTitle('ขอบคุณสำหรับคำสั่งซื้อ', 'เราได้รับการชำระเงินของคุณเรียบร้อยแล้ว และกำลังเตรียมคำสั่งซื้อให้คุณ')}
    ${infoPanel([
      { label: 'หมายเลขคำสั่งซื้อ', value: params.orderNumber },
      { label: 'วันที่สั่งซื้อ', value: params.orderDate },
      { label: 'ช่องทางชำระเงิน', value: formatPaymentMethod(params.paymentMethod) },
      ...(params.customerName ? [{ label: 'ผู้สั่งซื้อ', value: params.customerName }] : []),
    ])}
    ${orderItemsTable(params.items)}
    ${totalsPanel(params)}
    ${emailCta(params.orderUrl, 'ดูรายละเอียดคำสั่งซื้อ')}
    ${emailNote('สามารถดูอัพเดตสินค้า ผ่านไลน์ @sopet')}
  `,
    subject,
  );

  return { subject, html, text };
}

function orderStatusEmailBody(
  params: { orderNumber: string; status: string; orderDate?: string; orderUrl: string },
  statusLabel: string,
  shipmentsHtml: string,
): string {
  return `
    ${emailHeroBadge(`สถานะ: ${statusLabel}`, 'info')}
    ${emailSectionTitle('อัปเดตคำสั่งซื้อของคุณ', 'มีการเปลี่ยนแปลงสถานะคำสั่งซื้อล่าสุด')}
    ${emailHighlightBoxTrusted(`คำสั่งซื้อ <strong>${escapeHtml(params.orderNumber)}</strong> ของคุณตอนนี้อยู่ในสถานะ <strong>${escapeHtml(statusLabel)}</strong>`)}
    ${infoPanel([
      { label: 'หมายเลขคำสั่งซื้อ', value: params.orderNumber },
      { label: 'สถานะปัจจุบัน', value: statusLabel },
      ...(params.orderDate ? [{ label: 'วันที่สั่งซื้อ', value: params.orderDate }] : []),
    ])}
    ${shipmentsHtml}
    ${emailCta(params.orderUrl, 'ติดตามคำสั่งซื้อ')}
    ${emailNote('คุณสามารถตรวจสอบรายละเอียดและประวัติการจัดส่งได้จากลิงก์ด้านบน')}
  `;
}

export function orderStatusChangedTemplate(
  brand: EmailTemplateBrand,
  params: {
    orderNumber: string;
    status: string;
    orderDate?: string;
    orderUrl: string;
  },
): EmailTemplateResult {
  const statusLabel = formatOrderStatus(params.status);
  const subject = `คำสั่งซื้อ ${params.orderNumber} — ${statusLabel}`;
  const text = `คำสั่งซื้อ ${params.orderNumber} อัปเดตสถานะเป็น ${statusLabel}. ติดตามคำสั่งซื้อ: ${params.orderUrl}`;
  const html = layout(brand, orderStatusEmailBody(params, statusLabel, ''), subject);

  return { subject, html, text };
}

export function orderShippedTemplate(
  brand: EmailTemplateBrand,
  params: {
    orderNumber: string;
    status: string;
    orderDate?: string;
    orderUrl: string;
    shipments?: EmailShipmentLine[];
  },
): EmailTemplateResult {
  const shipments = params.shipments ?? [];
  const shipmentsHtml = buildShipmentsHtml(shipments);
  const shipmentsText = buildShipmentsText(shipments);
  const statusLabel = formatOrderStatus(params.status);
  const subject = `คำสั่งซื้อ ${params.orderNumber} — ${statusLabel}`;
  const textBase = `คำสั่งซื้อ ${params.orderNumber} อัปเดตสถานะเป็น ${statusLabel}.`;
  const text = shipmentsText
    ? `${textBase}\n${shipmentsText}\nติดตามคำสั่งซื้อ: ${params.orderUrl}`
    : `${textBase} ติดตามคำสั่งซื้อ: ${params.orderUrl}`;
  const html = layout(brand, orderStatusEmailBody(params, statusLabel, shipmentsHtml), subject);

  return { subject, html, text };
}

export function vendorAccountSuspendedTemplate(
  brand: EmailTemplateBrand,
  params: { vendorName?: string | null; storeName?: string | null },
): EmailTemplateResult {
  const subject = 'บัญชีผู้ขาย Sopet ของคุณถูกระงับ';
  const displayName = params.vendorName?.trim() || 'ผู้ขาย';
  const storeLabel = params.storeName?.trim();
  const text = storeLabel
    ? `เรียนคุณ${displayName} บัญชีผู้ขายของคุณบน Sopet (ร้าน ${storeLabel}) ถูกระงับชั่วคราว คุณจะไม่สามารถเข้าสู่ระบบได้ กรุณาติดต่อฝ่ายสนับสนุนหากต้องการความช่วยเหลือ`
    : `เรียนคุณ${displayName} บัญชีผู้ขายของคุณบน Sopet ถูกระงับชั่วคราว คุณจะไม่สามารถเข้าสู่ระบบได้ กรุณาติดต่อฝ่ายสนับสนุนหากต้องการความช่วยเหลือ`;

  const infoRows = [
    { label: 'บัญชี', value: displayName },
    ...(storeLabel ? [{ label: 'ร้านค้า', value: storeLabel }] : []),
    { label: 'สถานะ', value: 'ระงับชั่วคราว' },
  ];

  const html = layout(
    brand,
    `
    ${emailHeroBadge('บัญชีถูกระงับ', 'info')}
    ${emailSectionTitle('บัญชีผู้ขายของคุณถูกระงับ', 'คุณจะไม่สามารถเข้าสู่ระบบแผงผู้ขายได้จนกว่าบัญชีจะได้รับการเปิดใช้งานอีกครั้ง')}
    ${emailHighlightBox(
      'ผู้ดูแลระบบได้ระงับบัญชีผู้ขายของคุณบน Sopet ชั่วคราว หากคุณเชื่อว่านี่เป็นความผิดพลาด หรือต้องการขอเปิดใช้งานอีกครั้ง กรุณาติดต่อฝ่ายสนับสนุน',
    )}
    ${infoPanel(infoRows)}
    ${emailNote('หากต้องการความช่วยเหลือ กรุณาติดต่อทีมงาน Sopet ผ่านช่องทางสนับสนุนบนเว็บไซต์')}
  `,
    subject,
  );

  return { subject, html, text };
}
