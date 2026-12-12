import {
  pickOrderIdFromSearch,
  shapeVendorOrderDetailPayload,
  storeGetOrderTool,
} from './store-order-lookup';
import { SessionStore } from '../../auth/session';
import { createToolContext, SopetGraphqlClient } from '../../graphql/client';

describe('pickOrderIdFromSearch', () => {
  const rows = [
    {
      id: 'id-1',
      orderNumber: '121226A54',
      status: 'paid',
      createdAt: '2026-01-01',
      total: 100,
    },
    {
      id: 'id-2',
      orderNumber: '121226B54',
      status: 'paid',
      createdAt: '2026-01-02',
      total: 200,
    },
  ];

  it('prefers exact case-insensitive order number match', () => {
    const result = pickOrderIdFromSearch('121226a54', rows);
    expect(result).toEqual({ kind: 'resolved', orderId: 'id-1' });
  });

  it('resolves when search returns a single row', () => {
    const result = pickOrderIdFromSearch('A54', [rows[0]]);
    expect(result).toEqual({ kind: 'resolved', orderId: 'id-1' });
  });

  it('returns ambiguous when several partial matches and no exact match', () => {
    const result = pickOrderIdFromSearch('54', rows);
    expect(result).toEqual({ kind: 'ambiguous', matches: rows });
  });

  it('throws when no matches', () => {
    expect(() => pickOrderIdFromSearch('ZZZ', [])).toThrow(/not found/i);
  });
});

describe('shapeVendorOrderDetailPayload', () => {
  it('drops redacted line items and sets includesOtherStores', () => {
    const shaped = shapeVendorOrderDetailPayload(
      {
        id: 'o1',
        items: [
          { productName: 'Dog food', quantity: 1 },
          { productName: '', quantity: 0, storeId: 'other' },
        ],
      },
      { orderId: 'o1', entries: [] },
    );
    expect(shaped.includesOtherStores).toBe(true);
    expect(shaped.items).toHaveLength(1);
    expect(shaped.auditLog).toEqual({ orderId: 'o1', entries: [] });
  });
});

describe('store_get_order tool', () => {
  it('loads detail by id without search', async () => {
    const request = jest.fn().mockResolvedValueOnce({
      vendorOrder: { id: 'order-1', items: [{ productName: 'A' }] },
      orderAuditLog: { orderId: 'order-1', entries: [] },
    });
    const ctx = vendorToolContext(request);

    const result = await storeGetOrderTool.execute(
      { id: '00000000-0000-4000-8000-000000000099' },
      ctx,
    );

    expect(request).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ id: 'order-1', items: [{ productName: 'A' }] });
  });

  it('returns ambiguous matches without loading detail', async () => {
    const request = jest.fn().mockResolvedValueOnce({
      vendorOrders: {
        items: [
          {
            id: 'a',
            orderNumber: '121226A01',
            status: 'paid',
            createdAt: 't',
            total: 1,
          },
          {
            id: 'b',
            orderNumber: '121226A02',
            status: 'paid',
            createdAt: 't',
            total: 2,
          },
        ],
      },
    });
    const ctx = vendorToolContext(request);

    const result = await storeGetOrderTool.execute({ orderNumber: 'A0' }, ctx);

    expect(request).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ ambiguous: true, matches: expect.any(Array) });
  });
});

function vendorToolContext(request: jest.Mock) {
  const sessions = new SessionStore();
  sessions.set({
    role: 'vendor',
    tokens: { accessToken: 'a', refreshToken: 'r' },
    storeId: '00000000-0000-4000-8000-000000000001',
  });
  const gql = { request } as unknown as SopetGraphqlClient;
  return createToolContext(
    { graphqlUrl: 'http://localhost/graphql', httpToken: '', publicApiUrl: '' },
    sessions,
    gql,
  );
}
