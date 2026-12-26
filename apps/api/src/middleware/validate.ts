import { ErrorCode, type ValidationFieldError } from '@docutrace/shared';
import type { RequestHandler } from 'express';
import type { ZodType } from 'zod';
import { AppError } from '../utils/errors.js';

export function validateBody<T extends ZodType>(schema: T): RequestHandler {
  return (req, _res, next) => {
    const result = schema.safeParse(req.body);
    if (!result.success) {
      const details: ValidationFieldError[] = result.error.issues.map((issue) => ({
        field: issue.path.join('.') || 'body',
        message: issue.message,
      }));
      next(
        new AppError({
          statusCode: 400,
          code: ErrorCode.VALIDATION_ERROR,
          message: 'Please correct the highlighted fields and try again.',
          details,
        }),
      );
      return;
    }
    req.body = result.data;
    next();
  };
}

