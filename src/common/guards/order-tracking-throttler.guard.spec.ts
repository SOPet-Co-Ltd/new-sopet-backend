import { OrderTrackingThrottlerGuard } from './order-tracking-throttler.guard';

describe('OrderTrackingThrottlerGuard', () => {
  const guard = Object.create(
    OrderTrackingThrottlerGuard.prototype,
  ) as OrderTrackingThrottlerGuard & {
    getTracker: (req: Record<string, unknown>) => Promise<string>;
  };

  it('ignores spoofed x-sopet-session-id and unverified Authorization JWT sub', async () => {
    const fakeJwt = `hdr.${Buffer.from(JSON.stringify({ sub: 'attacker-1' })).toString('base64url')}.sig`;
    const trackerA = await guard.getTracker({
      headers: {
        'x-sopet-client-ip': '203.0.113.10',
        'x-sopet-session-id': 'session-a',
        authorization: `Bearer ${fakeJwt}`,
      },
    });
    const trackerB = await guard.getTracker({
      headers: {
        'x-sopet-client-ip': '203.0.113.10',
        'x-sopet-session-id': 'session-b',
      },
    });

    expect(trackerA).toBe('order-tracking:ip:203.0.113.10');
    expect(trackerB).toBe('order-tracking:ip:203.0.113.10');
  });

  it('returns empty string when client IP cannot be resolved', async () => {
    await expect(guard.getTracker({ headers: {} })).resolves.toBe('');
  });
});
