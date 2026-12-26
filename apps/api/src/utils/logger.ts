import pino, { type Logger } from 'pino';

export function createLogger(options?: { level?: string; silent?: boolean }): Logger {
  const isTest = process.env.NODE_ENV === 'test';
  return pino({
    level: options?.silent ? 'silent' : (options?.level ?? (isTest ? 'silent' : 'info')),
    base: { service: 'docutrace-api' },
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        'req.headers["x-csrf-token"]',
        'res.headers["set-cookie"]',
        'password',
        'passwordHash',
        'accessToken',
        'refreshToken',
        'refreshTokenHash',
        '*.password',
        '*.passwordHash',
        '*.accessToken',
        '*.refreshToken',
        '*.refreshTokenHash',
      ],
      censor: '[REDACTED]',
    },
  });
}

export const logger = createLogger();

