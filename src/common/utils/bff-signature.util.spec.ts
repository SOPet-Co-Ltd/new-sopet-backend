import {
  BFF_NONCE_HEADER,
  BFF_SIG_HEADER,
  BFF_SIGNATURE_MAX_SKEW_SECONDS,
  BFF_TS_HEADER,
  buildBffSignatureHeaders,
  verifyBffSignatureHeaders,
} from './bff-signature.util';

const PRIMARY = 'primary-signing-secret-1234567890';
const PREVIOUS = 'previous-signing-secret-0987654321';

describe('bff-signature.util', () => {
  const nowSec = 1_767_160_000;
  const nonce = '11111111-2222-4333-8444-555555555555';
  const env = { BFF_SIGNING_SECRET: PRIMARY, BFF_SIGNING_SECRET_PREVIOUS: PREVIOUS };

  it('verifies a valid signature built with the primary secret', () => {
    const headers = buildBffSignatureHeaders(PRIMARY, 'POST', 'https://api.sopet.org/graphql?x=1', {
      nowSec,
      nonce,
    });
    expect(
      verifyBffSignatureHeaders(
        { headers, method: 'POST', originalUrl: '/graphql?foo=bar' },
        env,
        nowSec,
      ),
    ).toEqual({ valid: true });
  });

  it('accepts a valid signature signed with BFF_SIGNING_SECRET_PREVIOUS during rotation', () => {
    const headers = buildBffSignatureHeaders(PREVIOUS, 'POST', '/graphql', { nowSec, nonce });
    expect(
      verifyBffSignatureHeaders({ headers, method: 'POST', originalUrl: '/graphql' }, env, nowSec),
    ).toEqual({ valid: true });
  });

  it('rejects expired timestamps beyond max skew window', () => {
    const headers = buildBffSignatureHeaders(PRIMARY, 'POST', '/graphql', {
      nowSec: nowSec - (BFF_SIGNATURE_MAX_SKEW_SECONDS + 1),
      nonce,
    });
    expect(
      verifyBffSignatureHeaders({ headers, method: 'POST', originalUrl: '/graphql' }, env, nowSec),
    ).toEqual({ valid: false, reason: 'TIMESTAMP_OUT_OF_RANGE' });
  });

  it('rejects future timestamps beyond max skew window', () => {
    const headers = buildBffSignatureHeaders(PRIMARY, 'POST', '/graphql', {
      nowSec: nowSec + (BFF_SIGNATURE_MAX_SKEW_SECONDS + 1),
      nonce,
    });
    expect(
      verifyBffSignatureHeaders({ headers, method: 'POST', originalUrl: '/graphql' }, env, nowSec),
    ).toEqual({ valid: false, reason: 'TIMESTAMP_OUT_OF_RANGE' });
  });

  it('rejects tampered method, pathname, nonce, or signature', () => {
    const headers = buildBffSignatureHeaders(PRIMARY, 'POST', '/graphql', { nowSec, nonce });
    expect(
      verifyBffSignatureHeaders({ headers, method: 'GET', originalUrl: '/graphql' }, env, nowSec),
    ).toEqual({ valid: false, reason: 'SIGNATURE_MISMATCH' });
    expect(
      verifyBffSignatureHeaders({ headers, method: 'POST', originalUrl: '/other' }, env, nowSec),
    ).toEqual({ valid: false, reason: 'SIGNATURE_MISMATCH' });
    expect(
      verifyBffSignatureHeaders(
        {
          headers: { ...headers, [BFF_NONCE_HEADER]: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' },
          method: 'POST',
          originalUrl: '/graphql',
        },
        env,
        nowSec,
      ),
    ).toEqual({ valid: false, reason: 'SIGNATURE_MISMATCH' });
    expect(
      verifyBffSignatureHeaders(
        {
          headers: { ...headers, [BFF_SIG_HEADER]: '0'.repeat(64) },
          method: 'POST',
          originalUrl: '/graphql',
        },
        env,
        nowSec,
      ),
    ).toEqual({ valid: false, reason: 'SIGNATURE_MISMATCH' });
  });

  it('rejects missing headers', () => {
    expect(
      verifyBffSignatureHeaders(
        { headers: { [BFF_TS_HEADER]: String(nowSec) }, method: 'POST', originalUrl: '/graphql' },
        env,
        nowSec,
      ),
    ).toEqual({ valid: false, reason: 'MISSING_HEADERS' });
  });
});
