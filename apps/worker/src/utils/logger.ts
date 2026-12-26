import pino, { type Logger } from 'pino';

export function createWorkerLogger(options?: {
  level?: string;
  workerId?: string;
  silent?: boolean;
}): Logger {
  const isTest = process.env.NODE_ENV === 'test';
  return pino({
    level: options?.silent ? 'silent' : (options?.level ?? (isTest ? 'silent' : 'info')),
    base: {
      service: 'docutrace-worker',
      ...(options?.workerId ? { workerId: options.workerId } : {}),
    },
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: {
      paths: ['mongodbUri', 'MONGODB_URI', '*.password', '*.token'],
      censor: '[REDACTED]',
    },
  });
}

