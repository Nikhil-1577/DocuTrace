import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  EmbeddingProviderError,
  type EmbeddingProvider,
} from '@docutrace/shared/intelligence';
import { LocalDiskStorageProvider } from '@docutrace/shared/storage';
import { ObjectId, type Db } from 'mongodb';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { connectDatabase, disconnectDatabase } from '../src/database/client.js';
import {
  getChunksCollection,
  getDocumentsCollection,
  getJobsCollection,
  type DocumentRecord,
  type JobRecord,
} from '../src/database/collections.js';
import { ensureWorkerIndexes } from '../src/database/indexes.js';
import {
  calculateExponentialBackoffMs,
  claimNextJob,
  completeJobAndDocumentFenced,
  failOrRetryJobFenced,
} from '../src/services/job.service.js';
import { processClaimedJob } from '../src/services/processor.js';
import { createWorkerLogger } from '../src/utils/logger.js';
import { buildTextPdf, deterministicVector } from './helpers/pdfFixture.js';

const TEST_DB_URI =
  process.env.TEST_MONGODB_URI ?? 'mongodb://127.0.0.1:27017/docutrace_worker_test';

function createMockEmbeddingProvider(
  override?: Partial<EmbeddingProvider>,
): EmbeddingProvider {
  return {
    model: 'gemini-embedding-2',
    dimensions: 768,
    embedDocuments: vi.fn(async (texts: string[]) =>
      texts.map((_, i) => deterministicVector(i, 768)),
    ),
    embedQuery: vi.fn(async () => deterministicVector(0, 768)),
    ...override,
  };
}

describe('Background worker & lease fencing integration tests (Phase 3)', () => {
  let db: Db;
  let storageDir: string;
  let storage: LocalDiskStorageProvider;
  const silentLogger = createWorkerLogger({ silent: true, workerId: 'test-worker' });

  async function seedDocumentAndJob(options?: {
    saveFile?: boolean;
    pdfBuffer?: Buffer;
    status?: JobRecord['status'];
    runAfter?: Date;
    lockedBy?: string | null;
    lockedUntil?: Date | null;
    attempts?: number;
    maxAttempts?: number;
    leaseEpoch?: number;
  }): Promise<{ doc: DocumentRecord; job: JobRecord }> {
    const ownerId = new ObjectId();
    const docId = new ObjectId();
    const jobId = new ObjectId();
    const now = new Date();
    const buffer =
      options?.pdfBuffer ??
      buildTextPdf([
        'DocuTrace page one describes authentication and session rotation.',
        'DocuTrace page two describes vector indexing and semantic search.',
      ]);
    const saveFile = options?.saveFile ?? true;

    const storageKey = saveFile
      ? (
          await storage.save({
            ownerId: ownerId.toHexString(),
            extension: '.pdf',
            content: buffer,
          })
        ).storageKey
      : `${ownerId.toHexString()}/${crypto.randomUUID()}.pdf`;

    const doc: DocumentRecord = {
      _id: docId,
      ownerId,
      filename: 'spec.pdf',
      storageKey,
      mimeType: 'application/pdf',
      sizeBytes: buffer.byteLength,
      sha256: crypto.createHash('sha256').update(buffer).digest('hex'),
      pageCount: null,
      chunkCount: 0,
      indexedAt: null,
      status: 'QUEUED',
      activeJobId: jobId,
      leaseEpoch: options?.leaseEpoch ?? 0,
      embeddingModel: null,
      embeddingDimensions: null,
      embeddingVersion: null,
      error: null,
      createdAt: now,
      updatedAt: now,
    };

    const job: JobRecord = {
      _id: jobId,
      documentId: docId,
      ownerId,
      type: 'INGEST_PDF',
      status: options?.status ?? 'QUEUED',
      attempts: options?.attempts ?? 0,
      maxAttempts: options?.maxAttempts ?? 3,
      runAfter: options?.runAfter ?? now,
      lockedBy: options?.lockedBy ?? null,
      lockedUntil: options?.lockedUntil ?? null,
      leaseEpoch: options?.leaseEpoch ?? 0,
      lastError: null,
      createdAt: now,
      updatedAt: now,
    };

    await getDocumentsCollection(db).insertOne(doc);
    await getJobsCollection(db).insertOne(job);
    return { doc, job };
  }

  beforeAll(async () => {
    const parsedUrl = new URL(TEST_DB_URI);
    const dbName = parsedUrl.pathname.replace(/^\//, '');
    if (!dbName.endsWith('_test')) {
      throw new Error(`Refusing to run destructive tests against non-test DB: ${dbName}`);
    }

    storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'docutrace-worker-test-'));
    storage = new LocalDiskStorageProvider({ baseDir: storageDir });
    db = await connectDatabase(TEST_DB_URI, silentLogger);
    await ensureWorkerIndexes(db, silentLogger);
  });

  beforeEach(async () => {
    await getChunksCollection(db).deleteMany({});
    await getJobsCollection(db).deleteMany({});
    await getDocumentsCollection(db).deleteMany({});
  });

  afterAll(async () => {
    await getChunksCollection(db).deleteMany({});
    await getJobsCollection(db).deleteMany({});
    await getDocumentsCollection(db).deleteMany({});
    await disconnectDatabase(silentLogger);
    await fs.rm(storageDir, { recursive: true, force: true }).catch(() => undefined);
  });

  it('atomically claims once, extracts pages, chunks, embeds, persists chunks, and marks READY', async () => {
    const { doc, job } = await seedDocumentAndJob();
    const embeddingProvider = createMockEmbeddingProvider();

    const [claimA, claimB, claimC] = await Promise.all([
      claimNextJob(db, { workerId: 'worker-a', leaseDurationMs: 30_000 }),
      claimNextJob(db, { workerId: 'worker-b', leaseDurationMs: 30_000 }),
      claimNextJob(db, { workerId: 'worker-c', leaseDurationMs: 30_000 }),
    ]);

    const winners = [claimA, claimB, claimC].filter((c): c is JobRecord => c !== null);
    expect(winners).toHaveLength(1);
    const winner = winners[0]!;

    const outcome = await processClaimedJob(winner, {
      db,
      storage,
      embeddingProvider,
      workerId: winner.lockedBy!,
      leaseDurationMs: 30_000,
      heartbeatIntervalMs: 10_000,
      baseRetryDelayMs: 500,
      maxRetryDelayMs: 5000,
      log: silentLogger,
    });
    expect(outcome.status).toBe('COMPLETED');

    const finalDoc = await getDocumentsCollection(db).findOne({ _id: doc._id });
    const finalJob = await getJobsCollection(db).findOne({ _id: job._id });
    const storedChunks = await getChunksCollection(db)
      .find({ documentId: doc._id })
      .sort({ chunkIndex: 1 })
      .toArray();

    expect(finalDoc?.status).toBe('READY');
    expect(finalDoc?.pageCount).toBe(2);
    expect(finalDoc?.chunkCount).toBe(2);
    expect(finalDoc?.embeddingModel).toBe('gemini-embedding-2');
    expect(finalDoc?.embeddingDimensions).toBe(768);
    expect(finalDoc?.indexedAt).toBeInstanceOf(Date);
    expect(finalDoc?.activeJobId).toBeNull();
    expect(finalJob?.status).toBe('COMPLETED');

    expect(storedChunks).toHaveLength(2);
    expect(storedChunks[0]?.pageNumber).toBe(1);
    expect(storedChunks[1]?.pageNumber).toBe(2);
    expect(storedChunks[0]?.embedding).toHaveLength(768);
  });

  it('calculates exponential retry backoff capped at maxDelayMs', () => {
    expect(calculateExponentialBackoffMs({ attempts: 1, baseDelayMs: 1000, maxDelayMs: 10_000 })).toBe(1000);
    expect(calculateExponentialBackoffMs({ attempts: 2, baseDelayMs: 1000, maxDelayMs: 10_000 })).toBe(2000);
    expect(calculateExponentialBackoffMs({ attempts: 3, baseDelayMs: 1000, maxDelayMs: 10_000 })).toBe(4000);
    expect(calculateExponentialBackoffMs({ attempts: 6, baseDelayMs: 1000, maxDelayMs: 10_000 })).toBe(10_000);
  });

  it('retries after transient embedding failure and replaces partial chunks idempotently without duplicates', async () => {
    const { doc } = await seedDocumentAndJob({ maxAttempts: 3 });
    let shouldFail = true;

    const flakyProvider = createMockEmbeddingProvider({
      embedDocuments: vi.fn(async (texts: string[]) => {
        if (shouldFail) {
          throw new EmbeddingProviderError(
            'EMBEDDING_RATE_LIMITED',
            'Rate limited',
            { retryable: true, statusCode: 429 },
          );
        }
        return texts.map((_, i) => deterministicVector(i, 768));
      }),
    });

    // Seed a stale orphan chunk from a simulated prior partial write
    await getChunksCollection(db).insertOne({
      _id: new ObjectId(),
      documentId: doc._id,
      ownerId: doc.ownerId,
      chunkIndex: 99,
      pageNumber: 1,
      text: 'Stale orphan chunk',
      tokenCount: 3,
      embedding: deterministicVector(9, 768),
      embeddingModel: 'gemini-embedding-2',
      embeddingDimensions: 768,
      createdAt: new Date(),
    });

    // Attempt 1 fails with transient 429 -> RETRY_WAIT (original PDF preserved)
    const claim1 = await claimNextJob(db, { workerId: 'worker-1', leaseDurationMs: 30_000 });
    const out1 = await processClaimedJob(claim1!, {
      db,
      storage,
      embeddingProvider: flakyProvider,
      workerId: 'worker-1',
      leaseDurationMs: 30_000,
      heartbeatIntervalMs: 10_000,
      baseRetryDelayMs: 500,
      maxRetryDelayMs: 5000,
      log: silentLogger,
    });
    expect(out1.status).toBe('RETRY_WAIT');
    expect(await storage.exists(doc.storageKey)).toBe(true);

    // Attempt 2 succeeds -> stale chunkIndex 99 pruned, exact 2 chunks persisted
    shouldFail = false;
    const claim2 = await claimNextJob(db, {
      workerId: 'worker-2',
      leaseDurationMs: 30_000,
      now: new Date(Date.now() + 2000),
    });
    const out2 = await processClaimedJob(claim2!, {
      db,
      storage,
      embeddingProvider: flakyProvider,
      workerId: 'worker-2',
      leaseDurationMs: 30_000,
      heartbeatIntervalMs: 10_000,
      baseRetryDelayMs: 500,
      maxRetryDelayMs: 5000,
      log: silentLogger,
    });
    expect(out2.status).toBe('COMPLETED');

    const chunks = await getChunksCollection(db).find({ documentId: doc._id }).toArray();
    expect(chunks).toHaveLength(2);
    expect(chunks.some((c) => c.chunkIndex === 99)).toBe(false);
  });

  it('recovers jobs with expired leases and fences out stale workers', async () => {
    const expiredAt = new Date(Date.now() - 5000);
    const { doc, job } = await seedDocumentAndJob({
      status: 'PROCESSING',
      lockedBy: 'stale-worker',
      lockedUntil: expiredAt,
      attempts: 1,
      leaseEpoch: 1,
    });

    const staleSnapshot = (await getJobsCollection(db).findOne({ _id: job._id }))!;

    const recovered = await claimNextJob(db, {
      workerId: 'healthy-worker',
      leaseDurationMs: 30_000,
    });
    expect(recovered!.leaseEpoch).toBe(2);

    const healthyOutcome = await processClaimedJob(recovered!, {
      db,
      storage,
      embeddingProvider: createMockEmbeddingProvider(),
      workerId: 'healthy-worker',
      leaseDurationMs: 30_000,
      heartbeatIntervalMs: 10_000,
      baseRetryDelayMs: 1000,
      maxRetryDelayMs: 5000,
      log: silentLogger,
    });
    expect(healthyOutcome.status).toBe('COMPLETED');

    const staleFail = await failOrRetryJobFenced(db, {
      job: staleSnapshot,
      workerId: 'stale-worker',
      error: {
        code: 'STALE_ERROR',
        message: 'Should never overwrite healthy worker',
        occurredAt: new Date(),
      },
      baseRetryDelayMs: 1000,
      maxRetryDelayMs: 5000,
      forceTerminal: true,
    });
    expect(staleFail.applied).toBe(false);

    const staleComplete = await completeJobAndDocumentFenced(db, {
      job: staleSnapshot,
      workerId: 'stale-worker',
      documentExists: true,
    });
    expect(staleComplete.applied).toBe(false);

    const finalDoc = await getDocumentsCollection(db).findOne({ _id: doc._id });
    expect(finalDoc?.status).toBe('READY');
    expect(finalDoc?.leaseEpoch).toBe(2);
  });

  it('handles missing PDFs and deleted documents cleanly', async () => {
    const { doc: missingDoc } = await seedDocumentAndJob({ saveFile: false, maxAttempts: 2 });
    const claimMissing = await claimNextJob(db, { workerId: 'w-missing', leaseDurationMs: 30_000 });
    const outMissing = await processClaimedJob(claimMissing!, {
      db,
      storage,
      embeddingProvider: createMockEmbeddingProvider(),
      workerId: 'w-missing',
      leaseDurationMs: 30_000,
      heartbeatIntervalMs: 10_000,
      baseRetryDelayMs: 500,
      maxRetryDelayMs: 5000,
      log: silentLogger,
    });
    expect(outMissing.status).toBe('FAILED');
    const updatedMissing = await getDocumentsCollection(db).findOne({ _id: missingDoc._id });
    expect(updatedMissing?.error?.code).toBe('STORAGE_OBJECT_MISSING');

    const { doc: deletedDoc } = await seedDocumentAndJob();
    await getDocumentsCollection(db).deleteOne({ _id: deletedDoc._id });
    const claimDeleted = await claimNextJob(db, { workerId: 'w-del', leaseDurationMs: 30_000 });
    const outDeleted = await processClaimedJob(claimDeleted!, {
      db,
      storage,
      embeddingProvider: createMockEmbeddingProvider(),
      workerId: 'w-del',
      leaseDurationMs: 30_000,
      heartbeatIntervalMs: 10_000,
      baseRetryDelayMs: 500,
      maxRetryDelayMs: 5000,
      log: silentLogger,
    });
    expect(outDeleted.status).toBe('COMPLETED');
  });
});
