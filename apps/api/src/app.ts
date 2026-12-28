import type { StorageProvider } from '@docutrace/shared';
import type { EmbeddingProvider, GenerationProvider } from '@docutrace/shared/intelligence';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import type { Db } from 'mongodb';
import type { Logger } from 'pino';
import type { Env } from './config/env.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { requestIdMiddleware } from './middleware/requestId.js';
import { createRequestLogger } from './middleware/requestLogger.js';
import { createAuthRouter } from './routes/auth.routes.js';
import { createDocumentRouter } from './routes/document.routes.js';
import { createHealthRouter } from './routes/health.routes.js';
import { createRagRouter } from './routes/rag.routes.js';
import { createSearchRouter } from './routes/search.routes.js';

export function createApp(options: {
  db: Db;
  env: Env;
  logger: Logger;
  storage: StorageProvider;
  embeddingProvider?: EmbeddingProvider | null;
  generationProvider?: GenerationProvider | null;
}): Express {
  const {
    db,
    env,
    logger,
    storage,
    embeddingProvider = null,
    generationProvider = null,
  } = options;
  const app = express();

  app.disable('x-powered-by');
  app.use(requestIdMiddleware);
  app.use(createRequestLogger(logger));

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'same-site' },
    }),
  );

  const allowedOrigin = new URL(env.WEB_ORIGIN).origin;
  app.use(
    cors({
      origin: allowedOrigin,
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-CSRF-Token', 'X-Request-Id'],
      exposedHeaders: ['X-Request-Id'],
    }),
  );

  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

  app.use('/api/health', createHealthRouter());
  app.use('/api/auth', createAuthRouter(db, env));
  app.use('/api/documents', createDocumentRouter(db, env, storage));
  app.use('/api/search', createSearchRouter(db, env, embeddingProvider));
  app.use('/api/rag', createRagRouter(db, env, embeddingProvider, generationProvider));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
