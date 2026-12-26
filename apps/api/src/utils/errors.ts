import { ErrorCode, type ValidationFieldError } from '@docutrace/shared';

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: ErrorCode;
  public readonly details?: ValidationFieldError[];
  public readonly expose: boolean;

  constructor(options: {
    statusCode: number;
    code: ErrorCode;
    message: string;
    details?: ValidationFieldError[];
    expose?: boolean;
    cause?: unknown;
  }) {
    super(options.message, { cause: options.cause });
    this.name = 'AppError';
    this.statusCode = options.statusCode;
    this.code = options.code;
    this.details = options.details;
    this.expose = options.expose ?? options.statusCode < 500;
  }
}

