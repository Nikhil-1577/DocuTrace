import type { RequestHandler } from 'express';
import type { Logger } from 'pino';

export function createRequestLogger(log: Logger): RequestHandler {
  return (req, res, next) => {
    const start = process.hrtime.bigint();
    const requestLog = log.child({ requestId: req.requestId });
    req.log = requestLog;

    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - start) / 1_000_000;
      const routePath =
        req.route?.path && req.baseUrl
          ? `${req.baseUrl}${req.route.path}`
          : req.originalUrl.split('?')[0];

      const level =
        res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info';

      requestLog[level](
        {
          method: req.method,
          route: routePath,
          statusCode: res.statusCode,
          durationMs: Math.round(durationMs * 100) / 100,
          userId: req.auth?.userId,
        },
        'HTTP request completed',
      );
    });

    next();
  };
}

