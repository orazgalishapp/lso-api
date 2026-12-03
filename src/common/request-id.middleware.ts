import { randomBytes } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

const VALID = /^[A-Za-z0-9_-]{8,64}$/;

/** Every response carries X-Request-Id; a valid incoming one is kept. */
export function requestId(req: Request, res: Response, next: NextFunction) {
  const incoming = req.headers['x-request-id'];
  const id = typeof incoming === 'string' && VALID.test(incoming) ? incoming : `req_${randomBytes(9).toString('base64url')}`;
  (req as Request & { id: string }).id = id;
  res.setHeader('X-Request-Id', id);
  next();
}
