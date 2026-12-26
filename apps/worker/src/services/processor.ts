import type { StorageProvider } from '@docutrace/shared';
import type { Db } from 'mongodb';
import type { Logger } from 'pino';
import {
  getDocumentsCollection,
  type EmbeddedErrorInfo,
  type JobRecord,
} from '../database/collections.js';
import {
  completeJobAndDocumentFenced,
  failOrRetryJobFenced,
  markDocumentProcessingFenced,
  renewJobLease,
} from './job.service.js';

export interface ProcessJobContext {
  db: Db;
  storage: StorageProvider;
  workerId: string;
  leaseDurationMs: number;
  heartbeatIntervalMs: number;
  baseRetryDelayMs: number;
  maxRetryDelayMs: number;
  log: Logger;
  /** Optional test hook executed after claiming & syncing document, before completion */
  beforeCommit?: (job: JobRecord) => Promise<void>;
}

const PDF_MAGIC_PREFIX = Buffer.from('%PDF-', 'ascii');

class NonRetryableProcessingError extends Error {
  public readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'NonRetryableProcessingError';
    this.code = code;
  }
}

export interface ProcessJobOutcome {
  status: 'COMPLETED' | 'RETRY_WAIT' | 'FAILED' | 'FENCED_OUT';
  jobId: string;
  documentId: string;
  leaseEpoch: number;
}

/**
 * Phase 2 idempotent INGEST_PDF processor.
 *
 * Responsibilities (Phase 2 scope ONLY — no text extraction, chunking, or embeddings):
 * 1. Enforce max-attempt guard for expired-lease recoveries.
 * 2. Advance the document's fencing epoch atomically (`leaseEpoch`).
 * 3. Renew the job lease periodically via heartbeat; detect lease loss immediately.
 * 4. Validate the stored PDF exists, is non-empty, matches recorded byte size, and starts with `%PDF-`.
 * 5. Commit completion or retry/failure fenced by `{ _id, status: 'PROCESSING', lockedBy, leaseEpoch }`.
 */
export async function processClaimedJob(
  job: JobRecord,
  ctx: ProcessJobContext,
): Promise<ProcessJobOutcome> {
  const jobId = job._id.toHexString();
  const documentId = job.documentId.toHexString();
  const jobLog = ctx.log.child({
    jobId,
    documentId,
    leaseEpoch: job.leaseEpoch,
    attempt: job.attempts,
  });

  // Guard against expired-lease recoveries exceeding maxAttempts
  if (job.attempts > job.maxAttempts) {
    const res = await failOrRetryJobFenced(ctx.db, {
      job,
      workerId: ctx.workerId,
      error: {
        code: 'LEASE_EXPIRED_MAX_ATTEMPTS',
        message: 'Processing lease expired after reaching maximum retry attempts.',
        occurredAt: new Date(),
      },
      baseRetryDelayMs: ctx.baseRetryDelayMs,
      maxRetryDelayMs: ctx.maxRetryDelayMs,
      forceTerminal: true,
    });
    jobLog.warn({ applied: res.applied }, 'Job exceeded maxAttempts during lease recovery');
    return {
      status: res.applied ? 'FAILED' : 'FENCED_OUT',
      jobId,
      documentId,
      leaseEpoch: job.leaseEpoch,
    };
  }

  let leaseLost = false;
  let heartbeatStopped = false;
  const heartbeatTimer = setInterval(() => {
    if (heartbeatStopped || leaseLost) return;
    renewJobLease(ctx.db, {
      job,
      workerId: ctx.workerId,
      leaseDurationMs: ctx.leaseDurationMs,
    })
      .then((ok) => {
        if (!ok) {
          leaseLost = true;
          jobLog.warn('Heartbeat detected lost lease; worker is now fenced out');
        }
      })
      .catch((err) => {
        jobLog.error({ err }, 'Heartbeat renewal encountered a database error');
      });
  }, ctx.heartbeatIntervalMs);
  heartbeatTimer.unref();

  try {
    const doc = await getDocumentsCollection(ctx.db).findOne({
      _id: job.documentId,
      ownerId: job.ownerId,
    });

    // Idempotency: if the document was deleted before processing began, finish cleanly.
    if (!doc) {
      if (ctx.beforeCommit) {
        await ctx.beforeCommit(job);
      }
      if (leaseLost) {
        return { status: 'FENCED_OUT', jobId, documentId, leaseEpoch: job.leaseEpoch };
      }
      const res = await completeJobAndDocumentFenced(ctx.db, {
        job,
        workerId: ctx.workerId,
        documentExists: false,
      });
      jobLog.info({ applied: res.applied }, 'Document no longer exists; completed job idempotently');
      return {
        status: res.applied ? 'COMPLETED' : 'FENCED_OUT',
        jobId,
        documentId,
        leaseEpoch: job.leaseEpoch,
      };
    }

    // Advance document's leaseEpoch monotonically (never regresses a newer epoch).
    await markDocumentProcessingFenced(ctx.db, job);

    // Phase 2 validation: verify stored PDF exists and matches expected signature/size.
    const exists = await ctx.storage.exists(doc.storageKey);
    if (!exists) {
      throw new NonRetryableProcessingError(
        'STORAGE_OBJECT_MISSING',
        'Stored PDF file could not be found in document storage.',
      );
    }

    const content = await ctx.storage.read(doc.storageKey);
    if (content.byteLength === 0) {
      throw new NonRetryableProcessingError(
        'STORAGE_OBJECT_EMPTY',
        'Stored PDF file is empty.',
      );
    }
    if (content.byteLength !== doc.sizeBytes) {
      throw new NonRetryableProcessingError(
        'STORAGE_SIZE_MISMATCH',
        'Stored PDF file size does not match recorded metadata.',
      );
    }
    if (!content.subarray(0, PDF_MAGIC_PREFIX.byteLength).equals(PDF_MAGIC_PREFIX)) {
      throw new NonRetryableProcessingError(
        'INVALID_PDF_SIGNATURE',
        'Stored file failed PDF magic-byte verification.',
      );
    }

    if (ctx.beforeCommit) {
      await ctx.beforeCommit(job);
    }

    if (leaseLost) {
      jobLog.warn('Skipping completion commit because lease was lost');
      return { status: 'FENCED_OUT', jobId, documentId, leaseEpoch: job.leaseEpoch };
    }

    const completed = await completeJobAndDocumentFenced(ctx.db, {
      job,
      workerId: ctx.workerId,
      documentExists: true,
    });

    if (!completed.applied) {
      jobLog.warn('Completion rejected by leaseEpoch fence; stale worker stood down');
      return { status: 'FENCED_OUT', jobId, documentId, leaseEpoch: job.leaseEpoch };
    }

    jobLog.info({ sizeBytes: content.byteLength }, 'Phase 2 PDF preparation completed');
    return { status: 'COMPLETED', jobId, documentId, leaseEpoch: job.leaseEpoch };
  } catch (err) {
    if (leaseLost) {
      jobLog.warn({ err }, 'Suppressing failure write because lease was lost');
      return { status: 'FENCED_OUT', jobId, documentId, leaseEpoch: job.leaseEpoch };
    }

    const isNonRetryable = err instanceof NonRetryableProcessingError;
    const embeddedError: EmbeddedErrorInfo = {
      code: isNonRetryable ? err.code : 'INGEST_PROCESSING_ERROR',
      message:
        err instanceof Error && err.message
          ? err.message
          : 'Document processing encountered an unexpected error.',
      occurredAt: new Date(),
    };

    const failRes = await failOrRetryJobFenced(ctx.db, {
      job,
      workerId: ctx.workerId,
      error: embeddedError,
      baseRetryDelayMs: ctx.baseRetryDelayMs,
      maxRetryDelayMs: ctx.maxRetryDelayMs,
      forceTerminal: false,
    });

    if (!failRes.applied) {
      jobLog.warn({ err }, 'Failure update rejected by leaseEpoch fence');
      return { status: 'FENCED_OUT', jobId, documentId, leaseEpoch: job.leaseEpoch };
    }

    jobLog.warn(
      { finalStatus: failRes.finalStatus, code: embeddedError.code },
      'Job processing failed and status updated',
    );
    return {
      status: failRes.finalStatus,
      jobId,
      documentId,
      leaseEpoch: job.leaseEpoch,
    };
  } finally {
    heartbeatStopped = true;
    clearInterval(heartbeatTimer);
  }
}

