import { SessionStore } from '../auth/session';
import { createToolContext, SopetGraphqlClient } from '../graphql/client';
import { withStoreId } from './helpers';

const STORE_A = '00000000-0000-4000-8000-000000000001';
const STORE_B = '00000000-0000-4000-8000-000000000002';

describe('withStoreId', () => {
  function vendorContext(storeId: string) {
    const sessions = new SessionStore();
    sessions.set({
      role: 'vendor',
      tokens: { accessToken: 'a', refreshToken: 'r' },
      storeId,
    });
    const gql = { request: jest.fn() } as unknown as SopetGraphqlClient;
    return createToolContext(
      { graphqlUrl: 'http://localhost/graphql', httpToken: '', publicApiUrl: '' },
      sessions,
      gql,
    );
  }

  it('forces vendor session storeId', () => {
    const ctx = vendorContext(STORE_A);
    const result = withStoreId('vendor', ctx, { page: 1 });
    expect(result.storeId).toBe(STORE_A);
  });

  it('rejects mismatched storeId for vendor', () => {
    const ctx = vendorContext(STORE_A);
    expect(() => withStoreId('vendor', ctx, { storeId: STORE_B })).toThrow(
      /does not match the authenticated store/,
    );
  });
});
