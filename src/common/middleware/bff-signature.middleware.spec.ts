import type { NextFunction, Request, Response } from 'express';
import { buildBffSignatureHeaders } from '../utils/bff-signature.util';
import { createBffSignatureMiddleware } from './bff-signature.middleware';

const SECRET = 'middleware-test-secret-1234567890';

function createMockRes() {
  const res = {
    status: jest.fn().mockReturnThis(),
    json: jest.fn().mockReturnThis(),
  };
  return res as unknown as Response & {
    status: jest.Mock;
    json: jest.Mock;
  };
}

describe('createBffSignatureMiddleware', () => {
  it('allows requests when BFF_SIGNING_SECRET is unset', () => {
    const middleware = createBffSignatureMiddleware({});
    const req = { method: 'POST', headers: {}, originalUrl: '/graphql' } as Request;
    const res = createMockRes();
    const next = jest.fn() as NextFunction;

    middleware(req, res, next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(res.status).not.toHaveBeenCalled();
  });

  it('skips CORS OPTIONS preflight requests', () => {
    const middleware = createBffSignatureMiddleware({ BFF_SIGNING_SECRET: SECRET });
    const req = { method: 'OPTIONS', headers: {}, originalUrl: '/graphql' } as Request;
    const res = createMockRes();
    const next = jest.fn() as NextFunction;

    middleware(req, res, next);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('skips WebSocket upgrade requests', () => {
    const middleware = createBffSignatureMiddleware({ BFF_SIGNING_SECRET: SECRET });
    const req = {
      method: 'GET',
      headers: { upgrade: 'websocket' },
      originalUrl: '/graphql',
    } as Request;
    const res = createMockRes();
    const next = jest.fn() as NextFunction;

    middleware(req, res, next);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('rejects unsigned requests with 403 INVALID_BFF_SIGNATURE', () => {
    const middleware = createBffSignatureMiddleware({ BFF_SIGNING_SECRET: SECRET });
    const req = { method: 'POST', headers: {}, originalUrl: '/graphql' } as Request;
    const res = createMockRes();
    const next = jest.fn() as NextFunction;

    middleware(req, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith({
      errors: [
        {
          message: 'Invalid or missing BFF request signature',
          extensions: { code: 'INVALID_BFF_SIGNATURE' },
        },
      ],
    });
  });

  it('allows requests carrying valid HMAC headers', () => {
    const middleware = createBffSignatureMiddleware({ BFF_SIGNING_SECRET: SECRET });
    const headers = buildBffSignatureHeaders(SECRET, 'POST', '/graphql');
    const req = { method: 'POST', headers, originalUrl: '/graphql?op=test' } as unknown as Request;
    const res = createMockRes();
    const next = jest.fn() as NextFunction;

    middleware(req, res, next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(res.status).not.toHaveBeenCalled();
  });
});
