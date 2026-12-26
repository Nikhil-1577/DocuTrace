import { ErrorCode } from '@docutrace/shared';
import type { RequestHandler } from 'express';
import multer, { MulterError } from 'multer';
import { AppError } from '../utils/errors.js';

export const UPLOAD_FIELD_NAME = 'file';

export function createPdfUploadMiddleware(maxSizeBytes: number): RequestHandler {
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: maxSizeBytes,
      files: 1,
      fields: 5,
    },
  }).single(UPLOAD_FIELD_NAME);

  return (req, res, next) => {
    upload(req, res, (err: unknown) => {
      if (!err) {
        next();
        return;
      }

      if (err instanceof MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          const limitMb = Math.round(maxSizeBytes / (1024 * 1024));
          next(
            new AppError({
              statusCode: 413,
              code: ErrorCode.FILE_TOO_LARGE,
              message: `File exceeds the maximum allowed size of ${limitMb} MB.`,
              cause: err,
            }),
          );
          return;
        }
        if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') {
          next(
            new AppError({
              statusCode: 400,
              code: ErrorCode.VALIDATION_ERROR,
              message: `Upload a single PDF file using the "${UPLOAD_FIELD_NAME}" field.`,
              cause: err,
            }),
          );
          return;
        }
        next(
          new AppError({
            statusCode: 400,
            code: ErrorCode.VALIDATION_ERROR,
            message: 'Invalid multipart upload request.',
            cause: err,
          }),
        );
        return;
      }

      next(
        new AppError({
          statusCode: 400,
          code: ErrorCode.VALIDATION_ERROR,
          message: 'Could not parse the uploaded file.',
          cause: err,
        }),
      );
    });
  };
}

