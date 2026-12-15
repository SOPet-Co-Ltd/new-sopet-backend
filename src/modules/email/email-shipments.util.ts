import {
  EMAIL_BRAND_PRIMARY_DARK,
  emailEscapeHtml,
  emailSectionHeading,
  emailShipmentCardRowsHtml,
} from './email-layout';

export interface EmailShipmentLine {
  trackingNumber: string;
  fulfillmentProvider: string | null;
  trackingUrl: string | null;
}

export function collectUniqueShipmentsFromOrderItems(
  items: Array<{
    storeId: string;
    trackingNumber?: string | null;
    fulfillmentProvider?: string | null;
    trackingUrl?: string | null;
  }>,
): EmailShipmentLine[] {
  const seen = new Set<string>();
  const result: EmailShipmentLine[] = [];

  for (const item of items) {
    const trackingNumber = item.trackingNumber?.trim();
    if (!trackingNumber) {
      continue;
    }
    const fulfillmentProvider = item.fulfillmentProvider?.trim() || null;
    const trackingUrl = item.trackingUrl?.trim() || null;
    const key = `${item.storeId}|${trackingNumber}|${fulfillmentProvider ?? ''}|${trackingUrl ?? ''}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    result.push({ trackingNumber, fulfillmentProvider, trackingUrl });
  }

  return result;
}

export function buildShipmentsText(shipments: EmailShipmentLine[]): string {
  if (shipments.length === 0) {
    return '';
  }

  return shipments
    .map((shipment) => {
      const parts = [`เลขพัสดุ: ${shipment.trackingNumber}`];
      if (shipment.fulfillmentProvider) {
        parts.push(`ขนส่ง: ${shipment.fulfillmentProvider}`);
      }
      if (shipment.trackingUrl) {
        parts.push(`ลิงก์ติดตาม: ${shipment.trackingUrl}`);
      }
      return parts.join(', ');
    })
    .join('\n');
}

export function buildShipmentsHtml(shipments: EmailShipmentLine[]): string {
  if (shipments.length === 0) {
    return '';
  }

  const blocks = shipments
    .map((shipment) => {
      const rows: Array<{ label: string; valueHtml: string }> = [
        {
          label: 'เลขพัสดุ',
          valueHtml: emailEscapeHtml(shipment.trackingNumber),
        },
      ];
      if (shipment.fulfillmentProvider) {
        rows.push({
          label: 'ขนส่ง',
          valueHtml: emailEscapeHtml(shipment.fulfillmentProvider),
        });
      }
      if (shipment.trackingUrl) {
        const safeUrl = emailEscapeHtml(shipment.trackingUrl);
        rows.push({
          label: 'ติดตามพัสดุ',
          valueHtml: `<a href="${safeUrl}" style="color:${EMAIL_BRAND_PRIMARY_DARK};font-weight:600;text-decoration:none;">เปิดลิงก์ติดตามพัสดุ</a>`,
        });
      }

      return emailShipmentCardRowsHtml(rows);
    })
    .join('');

  return `${emailSectionHeading('ติดตามพัสดุ')}${blocks}`;
}
