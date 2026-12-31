import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

export const BFF_TS_HEADER = 'x-sopet-ts';
export const BFF_NONCE_HEADER = 'x-sopet-nonce';
export const BFF_SIG_HEADER = 'x-sopet-sig';
export const BFF_SIGNATURE_MAX_SKEW_SECONDS = 60;

const HEX_SHA256_REGEX = /^[0-9a-f]{64}$/i;
const DIGITS_ONLY_REGEX = /^\d+$/;
const NONCE_MIN_LENGTH = 8;
const NONCE_MAX_LENGTH = 128;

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

export function extractPathname(urlOrPathname: string): string {
  const trimmed = urlOrPathname.trim();
  if (!trimmed) {
    return '/';
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.pathname || '/';
  } catch {
    const withoutQuery = trimmed.split('?')[0]?.split('#')[0] ?? '/';
    return withoutQuery.startsWith('/') ? withoutQuery : `/${withoutQuery}`;
  }
}

export function computeBffSignature(
  secret: string,
  ts: string,
  nonce: string,
  method: string,
  pathname: string,
): string {
  const payload = `${ts}.${nonce}.${method.toUpperCase()}.${pathname}`;
  return createHmac('sha256', secret).update(payload, 'utf8').digest('hex');
}

export function buildBffSignatureHeaders(
  secret: string,
  method: string,
  urlOrPathname: string,
  opts?: { nowSec?: number; nonce?: string },
): Record<string, string> {
  const trimmedSecret = secret.trim();
  if (!trimmedSecret) {
    return {};
  }
  const ts = String(opts?.nowSec ?? Math.floor(Date.now() / 1000));
  const nonce = opts?.nonce ?? randomUUID();
  const pathname = extractPathname(urlOrPathname);
  const sig = computeBffSignature(trimmedSecret, ts, nonce, method, pathname);

  return {
    [BFF_TS_HEADER]: ts,
    [BFF_NONCE_HEADER]: nonce,
    [BFF_SIG_HEADER]: sig,
  };
}

/**
 * Returns configured BFF signing secrets in priority order `[primary, previous]`.
 * Returns `[]` when `BFF_SIGNING_SECRET` is unset/empty (enforcement disabled).
 */
export function getConfiguredBffSigningSecrets(env: NodeJS.ProcessEnv = process.env): string[] {
  const primary = env.BFF_SIGNING_SECRET?.trim();
  if (!primary) {
    return [];
  }
  const previous = env.BFF_SIGNING_SECRET_PREVIOUS?.trim();
  return previous ? [primary, previous] : [primary];
}

function safeHexEqual(aHex: string, bHex: string): boolean {
  const aBuf = Buffer.from(aHex.toLowerCase(), 'utf8');
  const bBuf = Buffer.from(bHex.toLowerCase(), 'utf8');
  if (aBuf.length !== bBuf.length) {
    return false;
  }
  return timingSafeEqual(aBuf, bBuf);
}

export function verifyBffSignatureHeaders(
  req: unknown,
  env: NodeJS.ProcessEnv = process.env,
  nowSec: number = Math.floor(Date.now() / 1000),
): { valid: boolean; reason?: string } {
  const secrets = getConfiguredBffSigningSecrets(env);
  if (secrets.length === 0) {
    return { valid: false, reason: 'SIGNING_DISABLED' };
  }

  if (!isRecord(req)) {
    return { valid: false, reason: 'INVALID_REQUEST' };
  }

  const headers = req.headers;
  const ts = readHeader(headers, BFF_TS_HEADER);
  const nonce = readHeader(headers, BFF_NONCE_HEADER);
  const sig = readHeader(headers, BFF_SIG_HEADER);

  if (!ts || !nonce || !sig) {
    return { valid: false, reason: 'MISSING_HEADERS' };
  }

  if (!DIGITS_ONLY_REGEX.test(ts)) {
    return { valid: false, reason: 'INVALID_TIMESTAMP' };
  }

  const tsNum = Number(ts);
  if (!Number.isSafeInteger(tsNum) || Math.abs(nowSec - tsNum) > BFF_SIGNATURE_MAX_SKEW_SECONDS) {
    return { valid: false, reason: 'TIMESTAMP_OUT_OF_RANGE' };
  }

  if (nonce.length < NONCE_MIN_LENGTH || nonce.length > NONCE_MAX_LENGTH) {
    return { valid: false, reason: 'INVALID_NONCE' };
  }

  if (!HEX_SHA256_REGEX.test(sig)) {
    return { valid: false, reason: 'INVALID_SIGNATURE_FORMAT' };
  }

  const method = typeof req.method === 'string' && req.method.trim() ? req.method.trim() : 'POST';
  const rawUrl =
    (typeof req.originalUrl === 'string' && req.originalUrl) ||
    (typeof req.url === 'string' && req.url) ||
    '/graphql';
  const pathname = extractPathname(rawUrl);

  for (const secret of secrets) {
    const expected = computeBffSignature(secret, ts, nonce, method, pathname);
    if (safeHexEqual(sig, expected)) {
      return { valid: true };
    }
  }

  return { valid: false, reason: 'SIGNATURE_MISMATCH' };
}
