import type http from 'node:http';
import { GeminiEmbeddingProvider, GeminiGenerationProvider } from '@docutrace/shared/intelligence';
import { LocalDiskStorageProvider } from '@docutrace/shared/storage';
import { createApp } from './app.js';
import { getEnv } from './config/env.js';
import { connectDatabase, disconnectDatabase } from './database/client.js';
import { initializeIndexes } from './database/indexes.js';
import { createLogger } from './utils/logger.js';

async function bootstrap(): Promise<void> {
  const env = getEnv();
  const logger = createLogger({
    level: env.NODE_ENV === 'production' ? 'info' : 'debug',
  });

  logger.info(
    {
      nodeEnv: env.NODE_ENV,
      port: env.PORT,
      storageDir: env.STORAGE_DIR,
      vectorSearchMode: env.VECTOR_SEARCH_MODE,
      embeddingModel: env.GEMINI_EMBEDDING_MODEL,
      embeddingDimensions: env.GEMINI_EMBEDDING_DIMENSIONS,
      generationModel: env.GEMINI_GENERATION_MODEL,
    },
    'Starting DocuTrace API',
  );

  let embeddingProvider: GeminiEmbeddingProvider | null = null;
  let generationProvider: GeminiGenerationProvider | null = null;
  if (env.GEMINI_API_KEY) {
    embeddingProvider = new GeminiEmbeddingProvider({
      apiKey: env.GEMINI_API_KEY,
      model: env.GEMINI_EMBEDDING_MODEL,
      dimensions: env.GEMINI_EMBEDDING_DIMENSIONS,
    });
    generationProvider = new GeminiGenerationProvider({
      apiKey: env.GEMINI_API_KEY,
      model: env.GEMINI_GENERATION_MODEL,
    });
  } else {
    logger.warn(
      'GEMINI_API_KEY is not set. Semantic search and RAG endpoints will return 503 until GEMINI_API_KEY is configured.',
    );
  }

  const storage = new LocalDiskStorageProvider({ baseDir: env.STORAGE_DIR });
  const db = await connectDatabase(env.MONGODB_URI, logger);
  await initializeIndexes(db, logger);

  const app = createApp({ db, env, logger, storage, embeddingProvider, generationProvider });
  const server: http.Server = app.listen(env.PORT, () => {
    logger.info({ port: env.PORT, webOrigin: env.WEB_ORIGIN }, 'DocuTrace API listening');
  });

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    logger.info({ signal }, 'Shutdown signal received, closing server');

    const forceExitTimer = setTimeout(() => {
      logger.error('Graceful shutdown timed out, forcing exit');
      process.exit(1);
    }, 10_000);
    forceExitTimer.unref();

    server.close(async (closeErr) => {
      if (closeErr) {
        logger.error({ err: closeErr }, 'Error while closing HTTP server');
      }
      try {
        await disconnectDatabase(logger);
        clearTimeout(forceExitTimer);
        process.exit(closeErr ? 1 : 0);
      } catch (dbErr) {
        logger.error({ err: dbErr }, 'Failed to disconnect database cleanly');
        clearTimeout(forceExitTimer);
        process.exit(1);
      }
    });
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

bootstrap().catch((err) => {
  const fallbackLogger = createLogger({ level: 'error' });
  fallbackLogger.error({ err }, 'DocuTrace API failed to start');
  process.exit(1);
});
