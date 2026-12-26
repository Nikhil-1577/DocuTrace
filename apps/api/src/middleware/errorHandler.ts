import { ErrorCode, type ApiErrorResponse } from '@docutrace/shared';
import type { ErrorRequestHandler, RequestHandler } from 'express';
import { AppError } from '../utils/errors.js';

export const notFoundHandler: RequestHandler = (req, _res, next) => {
  next(
    new AppError({
      statusCode: 404,
      code: ErrorCode.NOT_FOUND,
      message: `Route ${req.method} ${req.path} not found.`,
    }),
  );
};

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  const requestId = req.requestId;

  if (err instanceof AppError) {
    if (err.statusCode >= 500) {
      req.log?.error({ err, code: err.code }, err.message);
    } else {
      req.log?.warn({ code: err.code, statusCode: err.statusCode }, err.message);
    }

    const payload: ApiErrorResponse = {
      error: {
        code: err.code,
        message: err.expose ? err.message : 'An unexpected error occurred.',
        requestId,
        ...(err.details ? { details: err.details } : {}),
      },
    };
    res.status(err.statusCode).json(payload);
    return;
  }

  // Handle malformed JSON bodies from express.json()
  if (
    typeof err === 'object' &&
    err !== null &&
    'type' in err &&
    (err as { type?: unknown }).type === 'entity.parse.failed'
  ) {
    const payload: ApiErrorResponse = {
      error: {
        code: ErrorCode.VALIDATION_ERROR,
        message: 'Invalid JSON request body.',
        requestId,
      },
    };
    res.status(400).json(payload);
    return;
  }

  req.log?.error({ err }, 'Unhandled internal server error');
  const payload: ApiErrorResponse = {
    error: {
      code: ErrorCode.INTERNAL_ERROR,
      message: 'An unexpected error occurred. Please try again.',
      requestId,
    },
  };
  res.status(500).json(payload);
};

