import type { Db } from 'mongodb';
import {
  getChunksCollection,
  getDocumentsCollection,
  getJobsCollection,
  type ChunkRecord,
  type EmbeddedErrorInfo,
  type JobRecord,
} from '../database/collections.js';

export interface ClaimOptions {
  workerId: string;
  leaseDurationMs: number;
  now?: Date;
}

export interface RetryBackoffOptions {
  attempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
}

export function calculateExponentialBackoffMs(options: RetryBackoffOptions): number {
  const exponent = Math.max(0, options.attempts - 1);
  const raw = options.baseDelayMs * Math.pow(2, exponent);
  return Math.min(raw, options.maxDelayMs);
}

/**
 * Atomically claims one eligible INGEST_PDF job:
 * - QUEUED jobs whose runAfter <= now
 * - RETRY_WAIT jobs whose runAfter <= now
 * - PROCESSING jobs whose lease has expired (lockedUntil <= now)
 *
 * Atomically increments both `leaseEpoch` (fencing token) and `attempts`.
 */
export async function claimNextJob(
  db: Db,
  options: ClaimOptions,
): Promise<JobRecord | null> {
  const now = options.now ?? new Date();
  const lockedUntil = new Date(now.getTime() + options.leaseDurationMs);

  const jobs = getJobsCollection(db);
  const claimed = await jobs.findOneAndUpdate(
    {
      type: 'INGEST_PDF',
      $or: [
        { status: 'QUEUED', runAfter: { $lte: now } },
        { status: 'RETRY_WAIT', runAfter: { $lte: now } },
        { status: 'PROCESSING', lockedUntil: { $lte: now } },
      ],
    },
    {
      $set: {
        status: 'PROCESSING',
        lockedBy: options.workerId,
        lockedUntil,
        updatedAt: now,
      },
      $inc: {
        leaseEpoch: 1,
        attempts: 1,
      },
    },
    {
      sort: { runAfter: 1, createdAt: 1 },
      returnDocument: 'after',
    },
  );

  return claimed ?? null;
}

/**
 * Advances the document's leaseEpoch monotonically when a worker takes ownership.
 * Strictly guarded by `{ leaseEpoch: { $lt: job.leaseEpoch } }`.
 */
export async function markDocumentProcessingFenced(
  db: Db,
  job: JobRecord,
  now: Date = new Date(),
): Promise<boolean> {
  const result = await getDocumentsCollection(db).updateOne(
    {
      _id: job.documentId,
      ownerId: job.ownerId,
      leaseEpoch: { $lt: job.leaseEpoch },
    },
    {
      $set: {
        status: 'PROCESSING',
        activeJobId: job._id,
        leaseEpoch: job.leaseEpoch,
        error: null,
        updatedAt: now,
      },
    },
  );
  return result.modifiedCount === 1;
}

/**
 * Transitions the document from PROCESSING to INDEXING strictly fenced by `job.leaseEpoch`.
 */
export async function markDocumentIndexingFenced(
  db: Db,
  job: JobRecord,
  pageCount: number,
  now: Date = new Date(),
): Promise<boolean> {
  const result = await getDocumentsCollection(db).updateOne(
    {
      _id: job.documentId,
      ownerId: job.ownerId,
      leaseEpoch: job.leaseEpoch,
    },
    {
      $set: {
        status: 'INDEXING',
        pageCount,
        error: null,
        updatedAt: now,
      },
    },
  );
  return result.matchedCount === 1;
}

/**
 * Renews a lease heartbeat only if this worker still holds the exact current epoch.
 * Returns `false` if fenced out by a newer worker.
 */
export async function renewJobLease(
  db: Db,
  params: {
    job: JobRecord;
    workerId: string;
    leaseDurationMs: number;
    now?: Date;
  },
): Promise<boolean> {
  const now = params.now ?? new Date();
  const nextExpiry = new Date(now.getTime() + params.leaseDurationMs);

  const result = await getJobsCollection(db).updateOne(
    {
      _id: params.job._id,
      status: 'PROCESSING',
      lockedBy: params.workerId,
      leaseEpoch: params.job.leaseEpoch,
    },
    {
      $set: {
        lockedUntil: nextExpiry,
        updatedAt: now,
      },
    },
  );

  return result.matchedCount === 1;
}

/**
 * Replaces all chunks for a document idempotently using bulkWrite upserts
 * keyed on the unique `{ documentId, chunkIndex }` index, then prunes any
 * stale chunks with `chunkIndex >= chunks.length`.
 *
 * Strictly verifies the job's lease fence BEFORE mutating chunks.
 */
export async function replaceDocumentChunksFenced(
  db: Db,
  params: {
    job: JobRecord;
    workerId: string;
    chunks: ChunkRecord[];
  },
): Promise<boolean> {
  const activeJob = await getJobsCollection(db).findOne({
    _id: params.job._id,
    status: 'PROCESSING',
    lockedBy: params.workerId,
    leaseEpoch: params.job.leaseEpoch,
  });

  if (!activeJob) {
    return false;
  }

  const chunksCol = getChunksCollection(db);

  if (params.chunks.length > 0) {
    const ops = params.chunks.map((chunk) => ({
      replaceOne: {
        filter: {
          documentId: chunk.documentId,
          chunkIndex: chunk.chunkIndex,
        },
        replacement: chunk,
        upsert: true,
      },
    }));
    await chunksCol.bulkWrite(ops, { ordered: true });
  }

  await chunksCol.deleteMany({
    documentId: params.job.documentId,
    ownerId: params.job.ownerId,
    chunkIndex: { $gte: params.chunks.length },
  });

  return true;
}

export interface CompletionMetadata {
  pageCount: number;
  chunkCount: number;
  embeddingModel: string;
  embeddingDimensions: number;
  embeddingVersion: string;
}

/**
 * Marks a job COMPLETED and its document READY only if this worker still owns
 * the job at `job.leaseEpoch`.
 *
 * Updates the job fence FIRST; if another worker has already taken over,
 * the document is NEVER modified.
 */
export async function completeJobAndDocumentFenced(
  db: Db,
  params: {
    job: JobRecord;
    workerId: string;
    documentExists: boolean;
    metadata?: CompletionMetadata;
    now?: Date;
  },
): Promise<{ applied: boolean }> {
  const now = params.now ?? new Date();

  const jobUpdate = await getJobsCollection(db).updateOne(
    {
      _id: params.job._id,
      status: 'PROCESSING',
      lockedBy: params.workerId,
      leaseEpoch: params.job.leaseEpoch,
    },
    {
      $set: {
        status: 'COMPLETED',
        lockedBy: null,
        lockedUntil: null,
        lastError: null,
        updatedAt: now,
      },
    },
  );

  if (jobUpdate.matchedCount !== 1) {
    return { applied: false };
  }

  if (params.documentExists) {
    await getDocumentsCollection(db).updateOne(
      {
        _id: params.job.documentId,
        ownerId: params.job.ownerId,
        leaseEpoch: params.job.leaseEpoch,
      },
      {
        $set: {
          status: 'READY',
          activeJobId: null,
          error: null,
          indexedAt: now,
          updatedAt: now,
          ...(params.metadata
            ? {
                pageCount: params.metadata.pageCount,
                chunkCount: params.metadata.chunkCount,
                embeddingModel: params.metadata.embeddingModel,
                embeddingDimensions: params.metadata.embeddingDimensions,
                embeddingVersion: params.metadata.embeddingVersion,
              }
            : {}),
        },
      },
    );
  }

  return { applied: true };
}

/**
 * Records a job failure with strict epoch fencing:
 * - If attempts remain (and not forceTerminal): moves job to RETRY_WAIT with exponential
 *   backoff and resets document to QUEUED with diagnostic error info.
 * - Otherwise: moves both job and document to FAILED (original PDF is never deleted).
 */
export async function failOrRetryJobFenced(
  db: Db,
  params: {
    job: JobRecord;
    workerId: string;
    error: EmbeddedErrorInfo;
    baseRetryDelayMs: number;
    maxRetryDelayMs: number;
    forceTerminal?: boolean;
    now?: Date;
  },
): Promise<{ applied: boolean; finalStatus: 'RETRY_WAIT' | 'FAILED' }> {
  const now = params.now ?? new Date();
  const exhausted =
    params.forceTerminal === true || params.job.attempts >= params.job.maxAttempts;
  const nextJobStatus = exhausted ? 'FAILED' : 'RETRY_WAIT';
  const backoffMs = exhausted
    ? 0
    : calculateExponentialBackoffMs({
        attempts: params.job.attempts,
        baseDelayMs: params.baseRetryDelayMs,
        maxDelayMs: params.maxRetryDelayMs,
      });
  const nextRunAfter = exhausted ? now : new Date(now.getTime() + backoffMs);

  const jobUpdate = await getJobsCollection(db).updateOne(
    {
      _id: params.job._id,
      status: 'PROCESSING',
      lockedBy: params.workerId,
      leaseEpoch: params.job.leaseEpoch,
    },
    {
      $set: {
        status: nextJobStatus,
        runAfter: nextRunAfter,
        lockedBy: null,
        lockedUntil: null,
        lastError: params.error,
        updatedAt: now,
      },
    },
  );

  if (jobUpdate.matchedCount !== 1) {
    return { applied: false, finalStatus: nextJobStatus };
  }

  await getDocumentsCollection(db).updateOne(
    {
      _id: params.job.documentId,
      ownerId: params.job.ownerId,
      leaseEpoch: params.job.leaseEpoch,
    },
    {
      $set: {
        status: exhausted ? 'FAILED' : 'QUEUED',
        activeJobId: exhausted ? null : params.job._id,
        error: params.error,
        updatedAt: now,
      },
    },
  );

  return { applied: true, finalStatus: nextJobStatus };
}
