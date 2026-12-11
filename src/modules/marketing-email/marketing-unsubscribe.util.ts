import { createHmac, timingSafeEqual } from 'crypto';

const SEPARATOR = '.';

export function signMarketingUnsubscribeToken(customerId: string, secret: string): string {
  const sig = createHmac('sha256', secret).update(customerId).digest('base64url');
  const payload = Buffer.from(customerId, 'utf8').toString('base64url');
  return `${payload}${SEPARATOR}${sig}`;
}

export function verifyMarketingUnsubscribeToken(token: string, secret: string): string | null {
  const parts = token.split(SEPARATOR);
  if (parts.length !== 2) {
    return null;
  }
  const [payloadB64, sig] = parts;
  let customerId: string;
  try {
    customerId = Buffer.from(payloadB64, 'base64url').toString('utf8');
  } catch {
    return null;
  }
  if (!customerId || customerId.length > 64) {
    return null;
  }
  const expected = createHmac('sha256', secret).update(customerId).digest('base64url');
  try {
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      return null;
    }
  } catch {
    return null;
  }
  return customerId;
}
