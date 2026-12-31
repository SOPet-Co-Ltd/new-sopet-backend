import { timingSafeEqual } from 'node:crypto';

const CLIENT_IP_HEADER = 'x-sopet-client-ip';
const CF_CONNECTING_IP_HEADER = 'cf-connecting-ip';
const SSR_BYPASS_HEADER = 'x-sopet-ssr-bypass';
const VERCEL_FORWARDED_FOR_HEADER = 'x-vercel-forwarded-for';
const FORWARDED_FOR_HEADER = 'x-forwarded-for';
const REAL_IP_HEADER = 'x-real-ip';
const IP_ADDRESS_MAX_LENGTH = 45;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function normalizeHeaderValue(raw: unknown): string | null {
  if (Array.isArray(raw)) {
    return typeof raw[0] === 'string' ? raw[0].trim() || null : null;
  }
  if (typeof raw === 'string') {
    return raw.trim() || null;
  }
  return null;
}

function readHeader(headers: unknown, name: string): string | null {
  if (!isRecord(headers)) {
    return null;
  }
  if (Object.prototype.hasOwnProperty.call(headers, name)) {
    return normalizeHeaderValue(headers[name]);
  }
  const match = Object.entries(headers).find(([key]) => key.toLowerCase() === name);
  return match ? normalizeHeaderValue(match[1]) : null;
}

function firstHop(value: string | null): string | null {
  const hop = value?.split(',')[0]?.trim() ?? '';
  return hop || null;
}

function hasValidSsrBypassSecret(headers: unknown, configuredSecret: string): boolean {
  const provided = readHeader(headers, SSR_BYPASS_HEADER);
  if (!provided) {
    return false;
  }
  const providedBuf = Buffer.from(provided, 'utf8');
  const expectedBuf = Buffer.from(configuredSecret, 'utf8');
  if (providedBuf.length !== expectedBuf.length) {
    return false;
  }
  return timingSafeEqual(providedBuf, expectedBuf);
}

/**
 * Prefer the BFF-stamped visitor IP only when the request carries a valid
 * `x-sopet-ssr-bypass` shared secret (when `GRAPHQL_SSR_BYPASS_SECRET` is configured).
 * Otherwise trust Cloudflare's `cf-connecting-ip` and socket/proxy IP only,
 * preventing unauthenticated callers from spoofing client IP headers.
 */
export function resolveClientIp(req: unknown): string | null {
  if (!isRecord(req)) {
    return null;
  }

  const headers = req.headers;
  const socketIp =
    (typeof req.ip === 'string' ? req.ip.trim() || null : null) ??
    (isRecord(req.socket) && typeof req.socket.remoteAddress === 'string'
      ? req.socket.remoteAddress.trim() || null
      : null);

  const configuredSecret = process.env.GRAPHQL_SSR_BYPASS_SECRET?.trim() ?? '';

  let raw: string | null;
  if (configuredSecret) {
    if (hasValidSsrBypassSecret(headers, configuredSecret)) {
      raw =
        firstHop(readHeader(headers, CLIENT_IP_HEADER)) ??
        firstHop(readHeader(headers, VERCEL_FORWARDED_FOR_HEADER)) ??
        firstHop(readHeader(headers, CF_CONNECTING_IP_HEADER)) ??
        socketIp;
    } else {
      raw = firstHop(readHeader(headers, CF_CONNECTING_IP_HEADER)) ?? socketIp;
    }
  } else {
    raw =
      firstHop(readHeader(headers, CLIENT_IP_HEADER)) ??
      firstHop(readHeader(headers, CF_CONNECTING_IP_HEADER)) ??
      firstHop(readHeader(headers, VERCEL_FORWARDED_FOR_HEADER)) ??
      firstHop(readHeader(headers, REAL_IP_HEADER)) ??
      firstHop(readHeader(headers, FORWARDED_FOR_HEADER)) ??
      socketIp;
  }

  if (raw == null) {
    return null;
  }
  return raw.slice(0, IP_ADDRESS_MAX_LENGTH);
}

export function readRequestHeader(req: unknown, name: string): string | null {
  if (!isRecord(req)) {
    return null;
  }
  return readHeader(req.headers, name);
}
