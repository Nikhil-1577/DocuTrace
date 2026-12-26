import { GeminiEmbeddingProvider } from '@docutrace/shared/intelligence';
import { LocalDiskStorageProvider } from '@docutrace/shared/storage';
import { parseWorkerEnv } from './config/env.js';
import { connectDatabase, disconnectDatabase } from './database/client.js';
import { ensureWorkerIndexes } from './database/indexes.js';
import { createWorkerLogger } from './utils/logger.js';
import { DocuTraceWorker } from './worker.js';

async function bootstrap(): Promise<void> {
  const env = parseWorkerEnv(process.env);
  const logger = createWorkerLogger({
    level: env.NODE_ENV === 'production' ? 'info' : 'debug',
    workerId: env.WORKER_ID,
  });

  logger.info(
    {
      nodeEnv: env.NODE_ENV,
      storageDir: env.STORAGE_DIR,
      pollIntervalMs: env.WORKER_POLL_INTERVAL_MS,
      leaseDurationMs: env.WORKER_LEASE_DURATION_MS,
      embeddingModel: env.GEMINI_EMBEDDING_MODEL,
      embeddingDimensions: env.GEMINI_EMBEDDING_DIMENSIONS,
    },
    'Starting DocuTrace worker',
  );

  let embeddingProvider: GeminiEmbeddingProvider | null = null;
  if (env.GEMINI_API_KEY) {
    embeddingProvider = new GeminiEmbeddingProvider({
      apiKey: env.GEMINI_API_KEY,
      model: env.GEMINI_EMBEDDING_MODEL,
      dimensions: env.GEMINI_EMBEDDING_DIMENSIONS,
    });
  } else {
    logger.warn(
      'GEMINI_API_KEY is not set. PDF extraction & chunking will run, but indexing jobs will fail cleanly until GEMINI_API_KEY is configured.',
    );
  }

  const storage = new LocalDiskStorageProvider({ baseDir: env.STORAGE_DIR });
  const db = await connectDatabase(env.MONGODB_URI, logger);
  await ensureWorkerIndexes(db, logger);

  const worker = new DocuTraceWorker({
    db,
    storage,
    embeddingProvider,
    workerId: env.WORKER_ID,
    pollIntervalMs: env.WORKER_POLL_INTERVAL_MS,
    leaseDurationMs: env.WORKER_LEASE_DURATION_MS,
    heartbeatIntervalMs: env.WORKER_HEARTBEAT_INTERVAL_MS,
    baseRetryDelayMs: env.WORKER_BASE_RETRY_DELAY_MS,
    maxRetryDelayMs: env.WORKER_MAX_RETRY_DELAY_MS,
    chunkingConfig: {
      targetTokens: env.CHUNK_TARGET_TOKENS,
      maxTokens: env.CHUNK_MAX_TOKENS,
      overlapTokens: env.CHUNK_OVERLAP_TOKENS,
    },
    extractionOptions: {
      maxPages: env.PDF_MAX_PAGES,
      maxTotalChars: env.PDF_MAX_EXTRACTED_CHARS,
    },
    log: logger,
  });

  worker.start();

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'Worker shutdown signal received, draining active job');

    const forceExitTimer = setTimeout(() => {
      logger.error('Worker graceful shutdown timed out, forcing exit');
      process.exit(1);
    }, 15_000);
    forceExitTimer.unref();

    try {
      await worker.stop();
      await disconnectDatabase(logger);
      clearTimeout(forceExitTimer);
      process.exit(0);
    } catch (err) {
      logger.error({ err }, 'Error during worker shutdown');
      clearTimeout(forceExitTimer);
      process.exit(1);
    }
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

bootstrap().catch((err) => {
  const fallbackLogger = createWorkerLogger({ level: 'error' });
  fallbackLogger.error({ err }, 'DocuTrace worker failed to start');
  process.exit(1);
});
