import { createHmac, timingSafeEqual } from 'crypto';

/** Minimal Svix-style verification for Resend webhooks (whsec_ secret). */
export function verifyResendSvixWebhook(
  secret: string,
  rawBody: string,
  headers: { id: string; timestamp: string; signature: string },
): Record<string, unknown> {
  if (!secret.startsWith('whsec_')) {
    throw new Error('Invalid webhook secret format');
  }
  const key = Buffer.from(secret.slice('whsec_'.length), 'base64');
  const signedContent = `${headers.id}.${headers.timestamp}.${rawBody}`;
  const expected = createHmac('sha256', key).update(signedContent).digest('base64');

  const signatures = headers.signature.split(' ');
  const valid = signatures.some((part) => {
    const [version, sig] = part.split(',', 2);
    if (version !== 'v1' || !sig) {
      return false;
    }
    try {
      const a = Buffer.from(sig, 'base64');
      const b = Buffer.from(expected, 'base64');
      return a.length === b.length && timingSafeEqual(a, b);
    } catch {
      return false;
    }
  });

  if (!valid) {
    throw new Error('Invalid signature');
  }

  return JSON.parse(rawBody) as Record<string, unknown>;
}
