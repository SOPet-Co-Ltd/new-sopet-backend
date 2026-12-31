import { ExecutionContext } from '@nestjs/common';
import { GqlExecutionContext } from '@nestjs/graphql';
import { AppThrottlerGuard, resolveThrottleTracker } from './app-throttler.guard';

jest.mock('@nestjs/graphql', () => ({
  GqlExecutionContext: {
    create: jest.fn(),
  },
}));

describe('resolveThrottleTracker', () => {
  it('prefers verified authenticated user id over IP', () => {
    expect(
      resolveThrottleTracker({
        user: { id: 'user-1' },
        headers: {
          'x-sopet-session-id': 'session-1',
          'x-sopet-client-ip': '203.0.113.10',
        },
      }),
    ).toBe('user:user-1');
  });

  it('ignores unverified Authorization JWT sub and falls back to client IP', () => {
    const payload = Buffer.from(JSON.stringify({ sub: 'spoofed-jwt-user' })).toString('base64url');
    const token = `hdr.${payload}.sig`;

    expect(
      resolveThrottleTracker({
        headers: {
          authorization: `Bearer ${token}`,
          'x-sopet-client-ip': '203.0.113.10',
        },
      }),
    ).toBe('ip:203.0.113.10');
  });

  it('ignores client-supplied x-sopet-session-id header and GraphQL variables.sessionId', () => {
    expect(
      resolveThrottleTracker({
        headers: {
          'x-sopet-session-id': 'random-session-1',
          'x-sopet-client-ip': '203.0.113.10',
        },
        body: { variables: { sessionId: 'random-session-2' } },
      }),
    ).toBe('ip:203.0.113.10');
  });

  it('returns null instead of unknown when no verified identity or IP exists', () => {
    expect(
      resolveThrottleTracker({
        headers: { 'x-sopet-session-id': 'only-session' },
      }),
    ).toBeNull();
    expect(resolveThrottleTracker({ headers: {} })).toBeNull();
  });

  it('isolates two visitors by client IP', () => {
    const a = resolveThrottleTracker({ headers: { 'x-sopet-client-ip': '203.0.113.1' } });
    const b = resolveThrottleTracker({ headers: { 'x-sopet-client-ip': '203.0.113.2' } });
    expect(a).not.toBe(b);
  });
});

describe('AppThrottlerGuard', () => {
  it('reads req/res from GraphQL context without inventing unknown IP', () => {
    const guard = Object.create(AppThrottlerGuard.prototype) as AppThrottlerGuard;
    const req = { headers: { 'x-sopet-client-ip': '203.0.113.10' } };
    const res = { header: jest.fn() };

    (GqlExecutionContext.create as jest.Mock).mockReturnValue({
      getContext: () => ({ req, res }),
    });

    const context = {
      getType: () => 'graphql',
    } as unknown as ExecutionContext;

    const result = (
      guard as unknown as {
        getRequestResponse: (ctx: ExecutionContext) => { req: unknown; res: unknown };
      }
    ).getRequestResponse(context);

    expect(result.req).toBe(req);
    expect(result.res).toBe(res);
  });

  it('falls back when GraphQL context has no req', () => {
    const guard = Object.create(AppThrottlerGuard.prototype) as AppThrottlerGuard;

    (GqlExecutionContext.create as jest.Mock).mockReturnValue({
      getContext: () => ({}),
    });

    const context = {
      getType: () => 'graphql',
    } as unknown as ExecutionContext;

    const result = (
      guard as unknown as {
        getRequestResponse: (ctx: ExecutionContext) => {
          req: { ip?: string };
          res: { header: (k: string, v: string | number) => void };
        };
        getTracker: (req: Record<string, unknown>) => Promise<string>;
      }
    ).getRequestResponse(context);

    expect(result.req.ip).toBeUndefined();
    expect(() => result.res.header('X-RateLimit-Limit', 1)).not.toThrow();
  });

  it('getTracker returns empty string when identity is missing', async () => {
    const guard = Object.create(AppThrottlerGuard.prototype) as AppThrottlerGuard;
    const tracker = await (
      guard as unknown as { getTracker: (req: Record<string, unknown>) => Promise<string> }
    ).getTracker({ headers: {} });
    expect(tracker).toBe('');
  });

  it('handleRequest fails closed when tracker is empty', async () => {
    const { ThrottlerException } = await import('@nestjs/throttler');
    const guard = Object.create(AppThrottlerGuard.prototype) as AppThrottlerGuard & {
      getRequestResponse: (ctx: ExecutionContext) => { req: unknown; res: unknown };
      handleRequest: (props: {
        context: ExecutionContext;
        getTracker: () => Promise<string>;
      }) => Promise<boolean>;
    };
    guard.getRequestResponse = () => ({ req: { headers: {} }, res: { header: () => undefined } });
    const context = {
      getType: () => 'http',
    } as unknown as ExecutionContext;

    await expect(
      guard.handleRequest({
        context,
        getTracker: async () => '',
      }),
    ).rejects.toBeInstanceOf(ThrottlerException);
  });
});
