import {
  signMarketingUnsubscribeToken,
  verifyMarketingUnsubscribeToken,
} from './marketing-unsubscribe.util';

describe('marketing-unsubscribe.util', () => {
  const secret = 'test-secret-for-marketing-unsubscribe';

  it('signs and verifies a customer id', () => {
    const token = signMarketingUnsubscribeToken('11111111-1111-1111-1111-111111111111', secret);
    expect(verifyMarketingUnsubscribeToken(token, secret)).toBe(
      '11111111-1111-1111-1111-111111111111',
    );
  });

  it('rejects tampered tokens', () => {
    const token = signMarketingUnsubscribeToken('11111111-1111-1111-1111-111111111111', secret);
    expect(verifyMarketingUnsubscribeToken(`${token}x`, secret)).toBeNull();
    expect(verifyMarketingUnsubscribeToken(token, 'wrong-secret')).toBeNull();
  });
});
