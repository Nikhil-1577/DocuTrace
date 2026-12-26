import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { LocalDiskStorageProvider } from '@docutrace/shared/storage';
import { ObjectId, type Db } from 'mongodb';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connectDatabase, disconnectDatabase } from '../src/database/client.js';
import {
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

const TEST_DB_URI =
  process.env.TEST_MONGODB_URI ?? 'mongodb://127.0.0.1:27017/docutrace_worker_test';

function createPdfBuffer(label = 'Worker test'): Buffer {
  return Buffer.from(
    `%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n% ${label}\n%%EOF\n`,
    'ascii',
  );
}

describe('Background worker & lease fencing integration tests', () => {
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
    const buffer = options?.pdfBuffer ?? createPdfBuffer();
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
    await getJobsCollection(db).deleteMany({});
    await getDocumentsCollection(db).deleteMany({});
  });

  afterAll(async () => {
    await getJobsCollection(db).deleteMany({});
    await getDocumentsCollection(db).deleteMany({});
    await disconnectDatabase(silentLogger);
    await fs.rm(storageDir, { recursive: true, force: true }).catch(() => undefined);
  });

  it('atomically claims a job once across competing workers', async () => {
    const { doc, job } = await seedDocumentAndJob();

    const [claimA, claimB, claimC] = await Promise.all([
      claimNextJob(db, { workerId: 'worker-a', leaseDurationMs: 30_000 }),
      claimNextJob(db, { workerId: 'worker-b', leaseDurationMs: 30_000 }),
      claimNextJob(db, { workerId: 'worker-c', leaseDurationMs: 30_000 }),
    ]);

    const winners = [claimA, claimB, claimC].filter((c): c is JobRecord => c !== null);
    expect(winners).toHaveLength(1);
    const winner = winners[0]!;
    expect(winner._id.equals(job._id)).toBe(true);
    expect(winner.status).toBe('PROCESSING');
    expect(winner.leaseEpoch).toBe(1);
    expect(winner.attempts).toBe(1);

    const outcome = await processClaimedJob(winner, {
      db,
      storage,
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
    expect(finalDoc?.status).toBe('READY');
    expect(finalDoc?.activeJobId).toBeNull();
    expect(finalDoc?.leaseEpoch).toBe(1);
    expect(finalJob?.status).toBe('COMPLETED');
    expect(finalJob?.lockedBy).toBeNull();
  });

  it('calculates exponential retry backoff capped at maxDelayMs', () => {
    expect(calculateExponentialBackoffMs({ attempts: 1, baseDelayMs: 1000, maxDelayMs: 10_000 })).toBe(1000);
    expect(calculateExponentialBackoffMs({ attempts: 2, baseDelayMs: 1000, maxDelayMs: 10_000 })).toBe(2000);
    expect(calculateExponentialBackoffMs({ attempts: 3, baseDelayMs: 1000, maxDelayMs: 10_000 })).toBe(4000);
    expect(calculateExponentialBackoffMs({ attempts: 6, baseDelayMs: 1000, maxDelayMs: 10_000 })).toBe(10_000);
  });

  it('schedules RETRY_WAIT with backoff and moves exhausted jobs to FAILED', async () => {
    const { doc, job } = await seedDocumentAndJob({ saveFile: false, maxAttempts: 2 });

    // Attempt 1 fails -> RETRY_WAIT
    const claim1 = await claimNextJob(db, { workerId: 'worker-1', leaseDurationMs: 30_000 });
    expect(claim1).not.toBeNull();
    const out1 = await processClaimedJob(claim1!, {
      db,
      storage,
      workerId: 'worker-1',
      leaseDurationMs: 30_000,
      heartbeatIntervalMs: 10_000,
      baseRetryDelayMs: 2000,
      maxRetryDelayMs: 10_000,
      log: silentLogger,
    });
    expect(out1.status).toBe('RETRY_WAIT');

    // Not yet due for immediate re-claim
    const tooEarly = await claimNextJob(db, { workerId: 'worker-2', leaseDurationMs: 30_000 });
    expect(tooEarly).toBeNull();

    // Advance clock past runAfter -> Attempt 2 runs and exhausts maxAttempts -> FAILED
    const futureNow = new Date(Date.now() + 5000);
    const claim2 = await claimNextJob(db, {
      workerId: 'worker-2',
      leaseDurationMs: 30_000,
      now: futureNow,
    });
    expect(claim2).not.toBeNull();
    expect(claim2!.attempts).toBe(2);
    expect(claim2!.leaseEpoch).toBe(2);

    const out2 = await processClaimedJob(claim2!, {
      db,
      storage,
      workerId: 'worker-2',
      leaseDurationMs: 30_000,
      heartbeatIntervalMs: 10_000,
      baseRetryDelayMs: 2000,
      maxRetryDelayMs: 10_000,
      log: silentLogger,
    });
    expect(out2.status).toBe('FAILED');

    const finalDoc = await getDocumentsCollection(db).findOne({ _id: doc._id });
    const finalJob = await getJobsCollection(db).findOne({ _id: job._id });
    expect(finalDoc?.status).toBe('FAILED');
    expect(finalDoc?.activeJobId).toBeNull();
    expect(finalDoc?.error?.code).toBe('STORAGE_OBJECT_MISSING');
    expect(finalJob?.status).toBe('FAILED');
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

    // Simulate stale worker holding the old epoch-1 snapshot
    const staleSnapshot = (await getJobsCollection(db).findOne({ _id: job._id }))!;

    // Healthy worker recovers the expired lease -> leaseEpoch advances to 2
    const recovered = await claimNextJob(db, {
      workerId: 'healthy-worker',
      leaseDurationMs: 30_000,
    });
    expect(recovered).not.toBeNull();
    expect(recovered!.lockedBy).toBe('healthy-worker');
    expect(recovered!.leaseEpoch).toBe(2);
    expect(recovered!.attempts).toBe(2);

    // Healthy worker finishes processing cleanly -> READY at epoch 2
    const healthyOutcome = await processClaimedJob(recovered!, {
      db,
      storage,
      workerId: 'healthy-worker',
      leaseDurationMs: 30_000,
      heartbeatIntervalMs: 10_000,
      baseRetryDelayMs: 1000,
      maxRetryDelayMs: 5000,
      log: silentLogger,
    });
    expect(healthyOutcome.status).toBe('COMPLETED');

    // Now the stale worker wakes up and tries to write FAILED or COMPLETED with epoch 1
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

    // Confirm healthy worker's state is completely untouched
    const finalDoc = await getDocumentsCollection(db).findOne({ _id: doc._id });
    const finalJob = await getJobsCollection(db).findOne({ _id: job._id });
    expect(finalDoc?.status).toBe('READY');
    expect(finalDoc?.error).toBeNull();
    expect(finalDoc?.leaseEpoch).toBe(2);
    expect(finalJob?.status).toBe('COMPLETED');
    expect(finalJob?.leaseEpoch).toBe(2);
  });

  it('handles deleted documents idempotently without failing or retrying', async () => {
    const { doc } = await seedDocumentAndJob();
    // Document deleted while job is still queued
    await getDocumentsCollection(db).deleteOne({ _id: doc._id });

    const claimed = await claimNextJob(db, { workerId: 'worker-idem', leaseDurationMs: 30_000 });
    expect(claimed).not.toBeNull();

    const outcome = await processClaimedJob(claimed!, {
      db,
      storage,
      workerId: 'worker-idem',
      leaseDurationMs: 30_000,
      heartbeatIntervalMs: 10_000,
      baseRetryDelayMs: 500,
      maxRetryDelayMs: 5000,
      log: silentLogger,
    });
    expect(outcome.status).toBe('COMPLETED');

    const finalJob = await getJobsCollection(db).findOne({ _id: claimed!._id });
    expect(finalJob?.status).toBe('COMPLETED');
  });
});

