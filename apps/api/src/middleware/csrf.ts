import { ErrorCode } from '@docutrace/shared';
import type { RequestHandler } from 'express';
import { CSRF_COOKIE_NAME, CSRF_HEADER_NAME } from '../config/cookies.js';
import type { Env } from '../config/env.js';
import { safeCompare } from '../utils/crypto.js';
import { AppError } from '../utils/errors.js';

/**
 * Defense-in-depth CSRF protection for cookie-authenticated endpoints:
 * 1. If an Origin header is present, it must match the configured WEB_ORIGIN.
 * 2. Double-submit cookie check: the non-HttpOnly `dt_csrf` cookie must match
 *    the `X-CSRF-Token` request header using a constant-time comparison.
 */
export function createCsrfProtection(env: Env): RequestHandler {
  const allowedOrigin = new URL(env.WEB_ORIGIN).origin;

  return (req, _res, next) => {
    const originHeader = req.header('origin');
    if (originHeader) {
      let parsedOrigin: string;
      try {
        parsedOrigin = new URL(originHeader).origin;
      } catch {
        next(
          new AppError({
            statusCode: 403,
            code: ErrorCode.FORBIDDEN_ORIGIN,
            message: 'Request origin is not allowed.',
          }),
        );
        return;
      }
      if (parsedOrigin !== allowedOrigin) {
        next(
          new AppError({
            statusCode: 403,
            code: ErrorCode.FORBIDDEN_ORIGIN,
            message: 'Request origin is not allowed.',
          }),
        );
        return;
      }
    }

    const cookieToken = req.cookies?.[CSRF_COOKIE_NAME];
    const headerToken = req.header(CSRF_HEADER_NAME);

    if (
      typeof cookieToken !== 'string' ||
      typeof headerToken !== 'string' ||
      cookieToken.length === 0 ||
      !safeCompare(cookieToken, headerToken)
    ) {
      next(
        new AppError({
          statusCode: 403,
          code: ErrorCode.CSRF_INVALID,
          message: 'CSRF token validation failed. Please refresh the page and try again.',
        }),
      );
      return;
    }

    next();
  };
}

