import { Injectable } from '@nestjs/common';
import { AppThrottlerGuard } from './app-throttler.guard';
import { resolveClientIp } from '../utils/client-ip.util';

/**
 * IP-only throttler guard for the public 4-digit order tracking endpoint.
 * Prevents bypassing the per-IP limit via spoofed `x-sopet-session-id` headers
 * or unverified JWT `sub` claims, and uses a dedicated bucket prefix so it does
 * not collide with the global `AppThrottlerGuard` counter.
 */
@Injectable()
export class OrderTrackingThrottlerGuard extends AppThrottlerGuard {
  protected getTracker(req: Record<string, unknown>): Promise<string> {
    const clientIp = resolveClientIp(req);
    return Promise.resolve(clientIp ? `order-tracking:ip:${clientIp}` : '');
  }
}
