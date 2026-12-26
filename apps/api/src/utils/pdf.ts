import crypto from 'node:crypto';
import { ErrorCode, PDF_MIME_TYPE } from '@docutrace/shared';
import { AppError } from './errors.js';

const PDF_MAGIC_PREFIX = Buffer.from('%PDF-', 'ascii');
const PDF_EOF_MARKER = Buffer.from('%%EOF', 'ascii');
const MIN_PDF_BYTES = 16;
const EOF_TAIL_WINDOW = 1024;

export function computeSha256(buffer: Buffer): string {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

/**
 * Validates that an uploaded buffer is genuinely a non-empty PDF file:
 * - Declared MIME type must be application/pdf
 * - Non-empty and meets minimum header length
 * - Starts with `%PDF-` magic bytes followed by a valid PDF version (`1.x` or `2.x`)
 * - Contains an `%%EOF` trailer marker within the last 1024 bytes
 */
export function validatePdfUpload(params: {
  mimeType: string;
  buffer: Buffer;
  maxSizeBytes: number;
}): void {
  const { mimeType, buffer, maxSizeBytes } = params;

  if (!buffer || buffer.byteLength === 0) {
    throw new AppError({
      statusCode: 400,
      code: ErrorCode.FILE_EMPTY,
      message: 'The uploaded file is empty. Choose a valid PDF document.',
    });
  }

  if (buffer.byteLength > maxSizeBytes) {
    const limitMb = Math.round(maxSizeBytes / (1024 * 1024));
    throw new AppError({
      statusCode: 413,
      code: ErrorCode.FILE_TOO_LARGE,
      message: `File exceeds the maximum allowed size of ${limitMb} MB.`,
    });
  }

  const normalizedMime = mimeType.split(';')[0]?.trim().toLowerCase() ?? '';
  if (normalizedMime !== PDF_MIME_TYPE) {
    throw new AppError({
      statusCode: 415,
      code: ErrorCode.INVALID_FILE_TYPE,
      message: 'Only PDF documents (application/pdf) are supported.',
    });
  }

  if (buffer.byteLength < MIN_PDF_BYTES) {
    throw new AppError({
      statusCode: 400,
      code: ErrorCode.MALFORMED_PDF,
      message: 'The uploaded file is not a valid PDF document.',
    });
  }

  const header = buffer.subarray(0, PDF_MAGIC_PREFIX.byteLength);
  if (!header.equals(PDF_MAGIC_PREFIX)) {
    throw new AppError({
      statusCode: 400,
      code: ErrorCode.MALFORMED_PDF,
      message: 'Invalid PDF signature. Upload a genuine PDF file.',
    });
  }

  // Validate version header bytes like "1.4", "1.7", "2.0"
  const versionSlice = buffer.subarray(5, 8).toString('ascii');
  if (!/^[12]\.\d$/.test(versionSlice)) {
    throw new AppError({
      statusCode: 400,
      code: ErrorCode.MALFORMED_PDF,
      message: 'Unsupported or malformed PDF version header.',
    });
  }

  const tailStart = Math.max(0, buffer.byteLength - EOF_TAIL_WINDOW);
  const tail = buffer.subarray(tailStart);
  if (tail.indexOf(PDF_EOF_MARKER) === -1) {
    throw new AppError({
      statusCode: 400,
      code: ErrorCode.MALFORMED_PDF,
      message: 'The PDF file appears truncated or malformed (missing EOF marker).',
    });
  }
}

