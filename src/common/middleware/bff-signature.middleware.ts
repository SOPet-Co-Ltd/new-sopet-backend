import type { NextFunction, Request, RequestHandler, Response } from 'express';
import {
  extractPathname,
  getConfiguredBffSigningSecrets,
  verifyBffSignatureHeaders,
} from '../utils/bff-signature.util';

/**
 * Verifies BFF-to-Backend HMAC-SHA256 signatures on HTTP `/graphql` requests
 * whenever `BFF_SIGNING_SECRET` is configured. Mount before body parsers so
 * unsigned requests are rejected with 403 before JSON or GraphQL parsing.
 */
export function createBffSignatureMiddleware(env: NodeJS.ProcessEnv = process.env): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    if (getConfiguredBffSigningSecrets(env).length === 0) {
      next();
      return;
    }

    if (req.method === 'OPTIONS') {
      next();
      return;
    }

    const upgradeHeader = req.headers.upgrade;
    if (typeof upgradeHeader === 'string' && upgradeHeader.toLowerCase() === 'websocket') {
      next();
      return;
    }

    const rawUrl = req.originalUrl || `${req.baseUrl ?? ''}${req.path ?? ''}` || '/graphql';
    const pathname = extractPathname(rawUrl);
    const result = verifyBffSignatureHeaders(
      { headers: req.headers, method: req.method, originalUrl: pathname },
      env,
    );

    if (!result.valid) {
      res.status(403).json({
        errors: [
          {
            message: 'Invalid or missing BFF request signature',
            extensions: { code: 'INVALID_BFF_SIGNATURE' },
          },
        ],
      });
      return;
    }

    next();
  };
}
