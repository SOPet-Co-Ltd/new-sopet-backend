import { ExecutionContext, Injectable } from '@nestjs/common';
import { GqlExecutionContext } from '@nestjs/graphql';
import { ThrottlerException, ThrottlerGuard } from '@nestjs/throttler';
import { resolveClientIp } from '../utils/client-ip.util';

type RequestLike = {
  ip?: string;
  headers?: Record<string, string | string[] | undefined>;
  socket?: { remoteAddress?: string };
  user?: { id?: string; sub?: string };
};

type ResponseLike = {
  header: (key: string, value: string | number) => void;
};

/**
 * Resolve a per-visitor throttle tracker.
 * Only trusts:
 *  1. Verified user identity populated by JwtAuthGuard (`req.user.id` / `req.user.sub`)
 *  2. Verified client IP via `resolveClientIp`
 * Never keys on unverified JWT claims or client-supplied session IDs.
 * Returns null when no stable identity exists (caller must fail closed).
 */
export function resolveThrottleTracker(req: RequestLike | Record<string, unknown>): string | null {
  const request = req as RequestLike;
  const userId =
    (typeof request.user?.id === 'string' && request.user.id.trim()) ||
    (typeof request.user?.sub === 'string' && request.user.sub.trim()) ||
    null;
  if (userId) {
    return `user:${userId}`;
  }

  const clientIp = resolveClientIp(request);
  if (clientIp) {
    return `ip:${clientIp}`;
  }

  return null;
}

/**
 * Nest Throttler defaults to HTTP `switchToHttp()`. GraphQL resolvers need the
 * request from `GqlExecutionContext` or `req.ip` is undefined and every query fails.
 */
@Injectable()
export class AppThrottlerGuard extends ThrottlerGuard {
  protected getRequestResponse(context: ExecutionContext): {
    req: RequestLike;
    res: ResponseLike;
  } {
    if (context.getType<string>() === 'graphql') {
      const gqlCtx = GqlExecutionContext.create(context).getContext<{
        req?: RequestLike;
        res?: ResponseLike;
      }>();

      const req: RequestLike = gqlCtx.req ?? { headers: {} };
      const res: ResponseLike = gqlCtx.res ?? {
        header: () => undefined,
      };

      return { req, res };
    }

    return super.getRequestResponse(context) as {
      req: RequestLike;
      res: ResponseLike;
    };
  }

  protected getTracker(req: Record<string, unknown>): Promise<string> {
    const tracker = resolveThrottleTracker(req);
    // Empty string signals handleRequest to fail closed rather than share an "unknown" bucket.
    return Promise.resolve(tracker ?? '');
  }

  protected async handleRequest(
    requestProps: Parameters<ThrottlerGuard['handleRequest']>[0],
  ): Promise<boolean> {
    const { context, getTracker } = requestProps;
    const { req } = this.getRequestResponse(context);
    const tracker = await getTracker(req, context);
    if (!tracker) {
      throw new ThrottlerException();
    }
    return super.handleRequest(requestProps);
  }
}
