import { ErrorCode } from '@docutrace/shared';
import type { RequestHandler } from 'express';
import type { Env } from '../config/env.js';
import { verifyAccessToken } from '../services/token.service.js';
import { AppError } from '../utils/errors.js';

export function createAuthenticateMiddleware(env: Env): RequestHandler {
  return (req, _res, next) => {
    const header = req.header('authorization');
    if (!header) {
      next(
        new AppError({
          statusCode: 401,
          code: ErrorCode.UNAUTHORIZED,
          message: 'Authentication required.',
        }),
      );
      return;
    }

    const [scheme, token] = header.split(' ');
    if (scheme !== 'Bearer' || !token) {
      next(
        new AppError({
          statusCode: 401,
          code: ErrorCode.TOKEN_INVALID,
          message: 'Invalid authorization header format.',
        }),
      );
      return;
    }

    try {
      const payload = verifyAccessToken(token, env);
      req.auth = { userId: payload.sub, email: payload.email };
      next();
    } catch (err) {
      next(err);
    }
  };
}

