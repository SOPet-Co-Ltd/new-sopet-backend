/**
 * Shared transactional email HTML primitives (table + inline styles).
 * Framework-free so migrations and seed data can import directly.
 */

export const EMAIL_BRAND_PRIMARY = '#9C6ADE';
export const EMAIL_BRAND_PRIMARY_DARK = '#884ECF';
export const EMAIL_BRAND_PRIMARY_LIGHT = '#F2EBFC';
export const EMAIL_BRAND_PRIMARY_SOFT = '#F9F6FE';
export const EMAIL_BRAND_TERTIARY = '#5587A0';
export const EMAIL_TEXT_PRIMARY = '#1A1A1A';
export const EMAIL_TEXT_SECONDARY = '#3D3D3D';
export const EMAIL_TEXT_MUTED = '#5C5C5C';
export const EMAIL_BORDER = '#E7DBF9';
export const EMAIL_SUCCESS_BG = '#EAF8EE';
export const EMAIL_FONT = "Tahoma, 'Noto Sans Thai', Arial, sans-serif";

export function emailEscapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const RESPONSIVE_STYLE = `<style type="text/css">
@media only screen and (max-width:480px){
  .sopet-email-outer{padding:12px!important;}
  .sopet-email-content{padding:16px!important;}
  .sopet-email-header{padding:20px 16px!important;}
}
</style>`;

/**
 * Full HTML shell for CMS containers. Use `{{logoUrl}}` and `{{{content}}}` placeholders.
 */
export function buildEmailContainerShellHtml(): string {
  return `<!DOCTYPE html>
<html lang="th">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Sopet</title>
  ${RESPONSIVE_STYLE}
</head>
<body style="margin:0;padding:0;background:${EMAIL_BRAND_PRIMARY_SOFT};font-family:${EMAIL_FONT};color:${EMAIL_TEXT_PRIMARY};-webkit-text-size-adjust:100%;">
  <table width="100%" cellpadding="0" cellspacing="0" role="presentation" class="sopet-email-outer" style="background:${EMAIL_BRAND_PRIMARY_SOFT};padding:12px;">
    <tr><td align="center">
      <table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="max-width:560px;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid ${EMAIL_BORDER};">
        <tr>
          <td class="sopet-email-header" bgcolor="${EMAIL_BRAND_PRIMARY_DARK}" style="background-color:${EMAIL_BRAND_PRIMARY_DARK};padding:24px 20px;text-align:center;">
            <img src="{{logoUrl}}" alt="Sopet" width="120" style="display:block;margin:0 auto 8px;border:0;max-width:120px;height:auto;" />
            <div style="font-size:14px;line-height:1.5;color:#ffffff;">Sopet (โซเพ็ท) ยาสัตว์ออนไลน์</div>
          </td>
        </tr>
        <tr><td class="sopet-email-content" style="padding:20px;">{{{content}}}</td></tr>
        <tr>
          <td style="padding:16px 20px 20px;border-top:1px solid ${EMAIL_BORDER};background:${EMAIL_BRAND_PRIMARY_SOFT};">
            <p style="margin:0 0 8px;font-size:14px;line-height:1.6;color:${EMAIL_TEXT_MUTED};text-align:left;">
              อีเมลล์นี้ส่งจาก Sopet กรุณาอย่าตอบกลับอีเมลนี้
            </p>
            <p style="margin:0;font-size:14px;line-height:1.6;color:${EMAIL_TEXT_MUTED};text-align:left;">
              หากต้องการความช่วยเหลือ ติดต่อทีมงาน Sopet ผ่านเว็บไซต์ของเรา
            </p>
          </td>
        </tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

export function buildEmailLayoutHtml(params: {
  logoUrl: string;
  content: string;
  preheader?: string;
}): string {
  const hiddenPreheader = params.preheader
    ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${emailEscapeHtml(params.preheader)}</div>`
    : '';

  return `<!DOCTYPE html>
<html lang="th">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Sopet</title>
  ${RESPONSIVE_STYLE}
</head>
<body style="margin:0;padding:0;background:${EMAIL_BRAND_PRIMARY_SOFT};font-family:${EMAIL_FONT};color:${EMAIL_TEXT_PRIMARY};-webkit-text-size-adjust:100%;">
  ${hiddenPreheader}
  <table width="100%" cellpadding="0" cellspacing="0" role="presentation" class="sopet-email-outer" style="background:${EMAIL_BRAND_PRIMARY_SOFT};padding:12px;">
    <tr><td align="center">
      <table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="max-width:560px;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid ${EMAIL_BORDER};">
        <tr>
          <td class="sopet-email-header" bgcolor="${EMAIL_BRAND_PRIMARY_DARK}" style="background-color:${EMAIL_BRAND_PRIMARY_DARK};padding:24px 20px;text-align:center;">
            <img src="${params.logoUrl}" alt="Sopet" width="120" style="display:block;margin:0 auto 8px;border:0;max-width:120px;height:auto;" />
            <div style="font-size:14px;line-height:1.5;color:#ffffff;">Sopet (โซเพ็ท) ยาสัตว์ออนไลน์</div>
          </td>
        </tr>
        <tr><td class="sopet-email-content" style="padding:20px;">${params.content}</td></tr>
        <tr>
          <td style="padding:16px 20px 20px;border-top:1px solid ${EMAIL_BORDER};background:${EMAIL_BRAND_PRIMARY_SOFT};">
            <p style="margin:0 0 8px;font-size:14px;line-height:1.6;color:${EMAIL_TEXT_MUTED};text-align:left;">
              อีเมลล์นี้ส่งจาก Sopet กรุณาอย่าตอบกลับอีเมลนี้
            </p>
            <p style="margin:0;font-size:14px;line-height:1.6;color:${EMAIL_TEXT_MUTED};text-align:left;">
              หากต้องการความช่วยเหลือ ติดต่อทีมงาน Sopet ผ่านเว็บไซต์ของเรา
            </p>
          </td>
        </tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

export function emailHeroBadge(
  label: string,
  tone: 'primary' | 'success' | 'info' = 'primary',
  options?: { escapeLabel?: boolean },
): string {
  const escape = options?.escapeLabel !== false;
  const text = escape ? emailEscapeHtml(label) : label;
  const tones = {
    primary: {
      bg: EMAIL_BRAND_PRIMARY_LIGHT,
      color: EMAIL_BRAND_PRIMARY_DARK,
      border: EMAIL_BORDER,
    },
    success: { bg: EMAIL_SUCCESS_BG, color: '#1F7A39', border: '#ABE2B8' },
    info: { bg: '#F2F7F9', color: EMAIL_BRAND_TERTIARY, border: '#C2D7DF' },
  };
  const palette = tones[tone];

  return `<table cellpadding="0" cellspacing="0" role="presentation" style="margin:0 0 16px;">
    <tr><td style="background:${palette.bg};border:1px solid ${palette.border};color:${palette.color};font-size:14px;font-weight:600;padding:8px 14px;border-radius:999px;">
      ${text}
    </td></tr>
  </table>`;
}

export function emailSectionTitle(
  title: string,
  subtitle?: string,
  options?: { escape?: boolean },
): string {
  const escape = options?.escape !== false;
  const titleHtml = escape ? emailEscapeHtml(title) : title;
  const subtitleHtml = subtitle && escape ? emailEscapeHtml(subtitle) : (subtitle ?? '');

  return `<h1 style="margin:0 0 8px;font-size:22px;line-height:1.4;color:${EMAIL_TEXT_PRIMARY};">${titleHtml}</h1>
    ${
      subtitle
        ? `<p style="margin:0 0 20px;font-size:16px;line-height:1.7;color:${EMAIL_TEXT_SECONDARY};">${subtitleHtml}</p>`
        : ''
    }`;
}

export function emailSectionHeading(title: string, options?: { escape?: boolean }): string {
  const text = options?.escape === false ? title : emailEscapeHtml(title);
  return `<h2 style="margin:0 0 12px;font-size:18px;line-height:1.4;color:${EMAIL_BRAND_PRIMARY_DARK};">${text}</h2>`;
}

/** Stacked label + value facts (mobile-friendly). */
export function emailStackedFactRow(
  label: string,
  value: string,
  options?: { escape?: boolean; last?: boolean },
): string {
  const escape = options?.escape !== false;
  const labelHtml = escape ? emailEscapeHtml(label) : label;
  const valueHtml = escape ? emailEscapeHtml(value) : value;
  const border = options?.last ? '' : `border-bottom:1px solid ${EMAIL_BORDER};`;

  return `<tr>
        <td style="padding:12px 0;${border}">
          <div style="font-size:14px;line-height:1.5;color:${EMAIL_TEXT_MUTED};">${labelHtml}</div>
          <div style="font-size:16px;line-height:1.5;font-weight:600;color:${EMAIL_TEXT_PRIMARY};margin-top:4px;word-break:break-word;">${valueHtml}</div>
        </td>
      </tr>`;
}

export function emailInfoPanel(rowsHtml: string): string {
  return `<table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="margin:0 0 24px;background:${EMAIL_BRAND_PRIMARY_SOFT};border:1px solid ${EMAIL_BORDER};border-radius:12px;">
    <tr><td style="padding:16px 18px;">
      <table width="100%" cellpadding="0" cellspacing="0" role="presentation">${rowsHtml}</table>
    </td></tr>
  </table>`;
}

export function emailHighlightBox(content: string, options?: { escape?: boolean }): string {
  const body = options?.escape === false ? content : emailEscapeHtml(content);
  return `<table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="margin:0 0 24px;">
    <tr><td style="padding:16px 18px;background:${EMAIL_BRAND_PRIMARY_LIGHT};border-left:4px solid ${EMAIL_BRAND_PRIMARY};border-radius:12px;">
      <p style="margin:0;font-size:16px;line-height:1.7;color:${EMAIL_TEXT_SECONDARY};">${body}</p>
    </td></tr>
  </table>`;
}

/** Trusted HTML allowed inside highlight boxes (e.g. &lt;strong&gt;). */
export function emailHighlightBoxTrusted(html: string): string {
  return emailHighlightBox(html, { escape: false });
}

export function emailCta(
  href: string,
  label: string,
  noteBelow?: string,
  options?: { escape?: boolean },
): string {
  const escape = options?.escape !== false;
  const labelHtml = escape ? emailEscapeHtml(label) : label;
  const safeHref = escape ? emailEscapeHtml(href) : href;
  const noteBlock = noteBelow
    ? `<p style="margin:10px 0 0;font-size:14px;line-height:1.6;color:${EMAIL_TEXT_MUTED};text-align:left;">${escape ? emailEscapeHtml(noteBelow) : noteBelow}</p>`
    : '';

  return `<table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="margin:24px 0 8px;">
    <tr>
      <td align="left">
        <table cellpadding="0" cellspacing="0" role="presentation">
          <tr>
            <td bgcolor="${EMAIL_BRAND_PRIMARY_DARK}" style="background-color:${EMAIL_BRAND_PRIMARY_DARK};border-radius:8px;">
              <a href="${safeHref}" style="display:inline-block;padding:14px 24px;color:#ffffff;text-decoration:none;font-weight:600;font-size:16px;line-height:1.25;mso-padding-alt:0;">${labelHtml}</a>
            </td>
          </tr>
        </table>
        ${noteBlock}
      </td>
    </tr>
  </table>`;
}

export function emailNote(text: string, options?: { escape?: boolean }): string {
  const body = options?.escape === false ? text : emailEscapeHtml(text);
  return `<p style="margin:18px 0 0;font-size:14px;line-height:1.6;color:${EMAIL_TEXT_MUTED};text-align:left;">${body}</p>`;
}

export interface EmailOrderItemLine {
  productName: string;
  variantOptions?: Record<string, string>;
  quantity: number;
  unitPrice: number;
  subtotal: number;
  formatCurrency: (amount: number) => string;
}

function formatVariantOptions(options?: Record<string, string>): string {
  if (!options || Object.keys(options).length === 0) {
    return '';
  }
  return Object.entries(options)
    .map(([key, value]) => `${key}: ${value}`)
    .join(' · ');
}

/** Card fragments for CMS `{{itemsHtml}}` (no outer products table). */
export function emailOrderItemCardsHtml(items: EmailOrderItemLine[]): string {
  return items
    .map((item) => {
      const variant = formatVariantOptions(item.variantOptions);
      const meta = `จำนวน ${item.quantity} · ราคา ฿${item.formatCurrency(item.unitPrice)} · รวม ฿${item.formatCurrency(item.subtotal)}`;

      return `<table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="margin:0 0 12px;border:1px solid ${EMAIL_BORDER};border-radius:12px;">
    <tr><td style="padding:16px;">
      <div style="font-size:16px;font-weight:600;line-height:1.4;color:${EMAIL_TEXT_PRIMARY};">${emailEscapeHtml(item.productName)}</div>
      ${variant ? `<div style="font-size:14px;line-height:1.5;color:${EMAIL_TEXT_MUTED};margin-top:6px;">${emailEscapeHtml(variant)}</div>` : ''}
      <div style="font-size:14px;line-height:1.5;color:${EMAIL_TEXT_SECONDARY};margin-top:8px;">${meta}</div>
    </td></tr>
  </table>`;
    })
    .join('');
}

export function emailTotalsPanelHtml(rowsHtml: string): string {
  return `<table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="margin:0 0 8px;background:#ffffff;border:1px solid ${EMAIL_BORDER};border-radius:12px;">
    <tr><td style="padding:16px 18px;">
      <table width="100%" cellpadding="0" cellspacing="0" role="presentation">${rowsHtml}</table>
    </td></tr>
  </table>`;
}

export function emailTotalsRow(
  label: string,
  value: string,
  emphasize: boolean,
  options?: { escape?: boolean },
): string {
  const escape = options?.escape !== false;
  const labelHtml = escape ? emailEscapeHtml(label) : label;
  const valueHtml = escape ? emailEscapeHtml(value) : value;
  const labelStyle = emphasize
    ? `font-size:16px;font-weight:700;color:${EMAIL_TEXT_PRIMARY};`
    : `font-size:14px;color:${EMAIL_TEXT_MUTED};`;
  const valueStyle = emphasize
    ? `font-size:20px;font-weight:700;color:${EMAIL_BRAND_PRIMARY_DARK};`
    : `font-size:16px;font-weight:600;color:${EMAIL_TEXT_PRIMARY};`;

  return `<tr>
        <td style="padding:10px 0;${labelStyle}">${labelHtml}</td>
        <td style="padding:10px 0;text-align:right;${valueStyle}">${valueHtml}</td>
      </tr>`;
}

/** Shipment fact block with stacked rows (single card). */
export function emailShipmentCardRowsHtml(
  rows: Array<{ label: string; valueHtml: string }>,
): string {
  const inner = rows
    .map(
      (row, index) => `<tr>
        <td style="padding:12px 0;${index < rows.length - 1 ? `border-bottom:1px solid ${EMAIL_BORDER};` : ''}">
          <div style="font-size:14px;line-height:1.5;color:${EMAIL_TEXT_MUTED};">${row.label}</div>
          <div style="font-size:16px;line-height:1.5;font-weight:600;color:${EMAIL_TEXT_PRIMARY};margin-top:4px;word-break:break-word;">${row.valueHtml}</div>
        </td>
      </tr>`,
    )
    .join('');

  return `<table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="margin:0 0 16px;background:${EMAIL_BRAND_PRIMARY_SOFT};border:1px solid ${EMAIL_BORDER};border-radius:12px;">
    <tr><td style="padding:16px 18px;">
      <table width="100%" cellpadding="0" cellspacing="0" role="presentation">${inner}</table>
    </td></tr>
  </table>`;
}
