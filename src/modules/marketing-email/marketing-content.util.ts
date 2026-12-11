import { BadRequestException } from '@nestjs/common';
import { escapeHtml } from '../email/email-templates';
import { DOUBLE_VAR_REGEX, scanEmailSafeHtml } from '../email/email-html-validation';
import { MARKETING_ALLOWED_PLACEHOLDERS } from './marketing-email.constants';
import { extractPlaceholderNames } from '../email/email-html-validation';

export function validateMarketingEmailContent(fields: {
  subject: string;
  previewText?: string | null;
  bodyHtml: string;
}): { warnings: string[] } {
  const unknown = collectUnknownMarketingPlaceholders(fields);
  if (unknown.length > 0) {
    throw new BadRequestException({
      code: 'MARKETING_EMAIL_UNKNOWN_PLACEHOLDERS',
      message: `Unknown placeholders: ${unknown.join(', ')}`,
      unknownPlaceholders: unknown,
    });
  }

  const bodyScan = scanEmailSafeHtml(fields.bodyHtml);
  if (bodyScan.blocked.length > 0) {
    throw new BadRequestException({
      code: 'MARKETING_EMAIL_UNSAFE_HTML',
      message: bodyScan.blocked[0],
      blocked: bodyScan.blocked,
    });
  }

  return { warnings: bodyScan.warnings };
}

function collectUnknownMarketingPlaceholders(fields: {
  subject: string;
  previewText?: string | null;
  bodyHtml: string;
}): string[] {
  const names = new Set<string>();
  for (const text of [fields.subject, fields.previewText ?? '', fields.bodyHtml]) {
    for (const name of extractPlaceholderNames(text)) {
      names.add(name);
    }
  }
  return [...names].filter((n) => !MARKETING_ALLOWED_PLACEHOLDERS.has(n));
}

export function mergeMarketingTemplate(
  template: string,
  vars: { customerName: string; unsubscribeUrl: string },
): string {
  return template.replace(new RegExp(DOUBLE_VAR_REGEX), (_match, name: string) => {
    if (name === 'customerName') {
      return escapeHtml(vars.customerName);
    }
    if (name === 'unsubscribeUrl') {
      return escapeHtml(vars.unsubscribeUrl);
    }
    return '';
  });
}

export function appendMarketingUnsubscribeFooter(bodyHtml: string, unsubscribeUrl: string): string {
  const footer = `<p style="font-size:12px;color:#666;margin-top:24px;">
  หากไม่ต้องการรับอีเมลการตลาดอีก <a href="${escapeHtml(unsubscribeUrl)}">ยกเลิกการรับข่าวสาร</a>
</p>`;
  if (/<\/body>/i.test(bodyHtml)) {
    return bodyHtml.replace(/<\/body>/i, `${footer}</body>`);
  }
  return `${bodyHtml}${footer}`;
}

export function buildMarketingPlainText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
