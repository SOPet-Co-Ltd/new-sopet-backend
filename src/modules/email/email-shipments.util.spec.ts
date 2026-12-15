import {
  buildShipmentsHtml,
  buildShipmentsText,
  collectUniqueShipmentsFromOrderItems,
} from './email-shipments.util';

describe('collectUniqueShipmentsFromOrderItems', () => {
  it('dedupes identical tracking per store', () => {
    const shipments = collectUniqueShipmentsFromOrderItems([
      {
        storeId: 's1',
        trackingNumber: 'TH123',
        fulfillmentProvider: 'Kerry',
        trackingUrl: 'https://track.example/th123',
      },
      {
        storeId: 's1',
        trackingNumber: 'TH123',
        fulfillmentProvider: 'Kerry',
        trackingUrl: 'https://track.example/th123',
      },
    ]);

    expect(shipments).toHaveLength(1);
    expect(shipments[0].trackingNumber).toBe('TH123');
  });

  it('keeps separate rows for different stores', () => {
    const shipments = collectUniqueShipmentsFromOrderItems([
      { storeId: 's1', trackingNumber: 'A1', fulfillmentProvider: 'Kerry', trackingUrl: null },
      { storeId: 's2', trackingNumber: 'B2', fulfillmentProvider: 'Flash', trackingUrl: null },
    ]);

    expect(shipments).toHaveLength(2);
  });

  it('skips items without tracking number', () => {
    expect(
      collectUniqueShipmentsFromOrderItems([
        { storeId: 's1', trackingNumber: null, fulfillmentProvider: null, trackingUrl: null },
      ]),
    ).toEqual([]);
  });
});

describe('buildShipmentsHtml', () => {
  it('returns empty string when no shipments', () => {
    expect(buildShipmentsHtml([])).toBe('');
  });

  it('includes tracking label and escapes HTML in number', () => {
    const html = buildShipmentsHtml([
      {
        trackingNumber: '<script>',
        fulfillmentProvider: 'Kerry',
        trackingUrl: 'https://example.com?t=1&x=2',
      },
    ]);

    expect(html).toContain('เลขพัสดุ');
    expect(html).toContain('font-size:16px');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('ขนส่ง');
    expect(html).toContain('เปิดลิงก์ติดตามพัสดุ');
    expect(html).not.toContain('<script>');
  });
});

describe('buildShipmentsText', () => {
  it('formats plain text lines', () => {
    const text = buildShipmentsText([
      {
        trackingNumber: 'TH999',
        fulfillmentProvider: 'Kerry',
        trackingUrl: 'https://track.example',
      },
    ]);

    expect(text).toContain('เลขพัสดุ: TH999');
    expect(text).toContain('ขนส่ง: Kerry');
    expect(text).toContain('ลิงก์ติดตาม: https://track.example');
  });
});
