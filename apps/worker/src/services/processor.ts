import type { StorageProvider } from '@docutrace/shared';
import {
  chunkPages,
  EmbeddingProviderError,
  extractPdfPages,
  PdfExtractionError,
  validateEmbeddingVector,
  type ChunkingConfig,
  type EmbeddingProvider,
  type PdfExtractionOptions,
} from '@docutrace/shared/intelligence';
import { ObjectId, type Db } from 'mongodb';
import type { Logger } from 'pino';
import {
  getDocumentsCollection,
  type ChunkRecord,
  type EmbeddedErrorInfo,
  type JobRecord,
} from '../database/collections.js';
import {
  completeJobAndDocumentFenced,
  failOrRetryJobFenced,
  markDocumentIndexingFenced,
  markDocumentProcessingFenced,
  renewJobLease,
  replaceDocumentChunksFenced,
} from './job.service.js';

export interface ProcessJobContext {
  db: Db;
  storage: StorageProvider;
  embeddingProvider: EmbeddingProvider | null;
  workerId: string;
  leaseDurationMs: number;
  heartbeatIntervalMs: number;
  baseRetryDelayMs: number;
  maxRetryDelayMs: number;
  chunkingConfig?: ChunkingConfig;
  extractionOptions?: PdfExtractionOptions;
  log: Logger;
  /** Optional test hook executed right before final completion commit */
  beforeCommit?: (job: JobRecord) => Promise<void>;
}

const PDF_MAGIC_PREFIX = Buffer.from('%PDF-', 'ascii');

class ClassifiedProcessingError extends Error {
  public readonly code: string;
  public readonly retryable: boolean;

  constructor(code: string, message: string, retryable: boolean) {
    super(message);
    this.name = 'ClassifiedProcessingError';
    this.code = code;
    this.retryable = retryable;
  }
}

export interface ProcessJobOutcome {
  status: 'COMPLETED' | 'RETRY_WAIT' | 'FAILED' | 'FENCED_OUT';
  jobId: string;
  documentId: string;
  leaseEpoch: number;
}

/**
 * Phase 3 idempotent INGEST_PDF pipeline:
 * QUEUED -> PROCESSING -> INDEXING -> READY
 *
 * 1. Enforce maxAttempts guard.
 * 2. Maintain lease heartbeat; abort writes if fenced out.
 * 3. Read PDF via StorageProvider & validate signature/size.
 * 4. Extract text page by page (never fabricates OCR for scanned PDFs).
 * 5. Deterministically chunk text preserving exact page numbers.
 * 6. Transition document to INDEXING and generate 768-dim Gemini embeddings.
 * 7. Idempotently upsert chunks keyed on { documentId, chunkIndex } (fenced).
 * 8. Mark job COMPLETED & document READY (fenced). Never deletes original PDF on failure.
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
      if (ctx.beforeCommit) await ctx.beforeCommit(job);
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

    await markDocumentProcessingFenced(ctx.db, job);

    // Step 1: Read & verify stored PDF bytes
    const exists = await ctx.storage.exists(doc.storageKey);
    if (!exists) {
      throw new ClassifiedProcessingError(
        'STORAGE_OBJECT_MISSING',
        'Stored PDF file could not be found in document storage.',
        false,
      );
    }

    const content = await ctx.storage.read(doc.storageKey);
    if (content.byteLength === 0) {
      throw new ClassifiedProcessingError(
        'STORAGE_OBJECT_EMPTY',
        'Stored PDF file is empty.',
        false,
      );
    }
    if (content.byteLength !== doc.sizeBytes) {
      throw new ClassifiedProcessingError(
        'STORAGE_SIZE_MISMATCH',
        'Stored PDF file size does not match recorded metadata.',
        false,
      );
    }
    if (!content.subarray(0, PDF_MAGIC_PREFIX.byteLength).equals(PDF_MAGIC_PREFIX)) {
      throw new ClassifiedProcessingError(
        'INVALID_PDF_SIGNATURE',
        'Stored file failed PDF magic-byte verification.',
        false,
      );
    }

    // Step 2: Extract text page by page
    const extraction = await extractPdfPages(content, ctx.extractionOptions);
    if (leaseLost) {
      return { status: 'FENCED_OUT', jobId, documentId, leaseEpoch: job.leaseEpoch };
    }

    // Step 3: Deterministically chunk text preserving page numbers
    const textChunks = chunkPages(extraction.pages, ctx.chunkingConfig);
    if (textChunks.length === 0) {
      throw new ClassifiedProcessingError(
        'NO_EXTRACTABLE_TEXT',
        'No text chunks could be created from this PDF.',
        false,
      );
    }

    // Step 4: Ensure embedding provider is configured before entering INDEXING
    if (!ctx.embeddingProvider) {
      throw new ClassifiedProcessingError(
        'EMBEDDING_AUTH_ERROR',
        'GEMINI_API_KEY is not configured on the worker. Add GEMINI_API_KEY to .env to index documents.',
        false,
      );
    }

    const movedToIndexing = await markDocumentIndexingFenced(
      ctx.db,
      job,
      extraction.pageCount,
    );
    if (!movedToIndexing) {
      jobLog.warn('Failed to transition document to INDEXING; lease epoch changed');
      return { status: 'FENCED_OUT', jobId, documentId, leaseEpoch: job.leaseEpoch };
    }

    // Step 5: Generate and strictly validate embeddings
    const vectors = await ctx.embeddingProvider.embedDocuments(
      textChunks.map((c) => c.text),
    );
    if (vectors.length !== textChunks.length) {
      throw new ClassifiedProcessingError(
        'EMBEDDING_INVALID_VECTOR',
        `Embedding count mismatch: expected ${textChunks.length}, received ${vectors.length}.`,
        false,
      );
    }

    const now = new Date();
    const chunkRecords: ChunkRecord[] = textChunks.map((chunk, idx) => ({
      _id: new ObjectId(),
      documentId: job.documentId,
      ownerId: job.ownerId,
      chunkIndex: chunk.chunkIndex,
      pageNumber: chunk.pageNumber,
      text: chunk.text,
      tokenCount: chunk.tokenCount,
      embedding: validateEmbeddingVector(vectors[idx], ctx.embeddingProvider!.dimensions),
      embeddingModel: ctx.embeddingProvider!.model,
      embeddingDimensions: ctx.embeddingProvider!.dimensions,
      createdAt: now,
    }));

    if (ctx.beforeCommit) {
      await ctx.beforeCommit(job);
    }

    if (leaseLost) {
      jobLog.warn('Skipping chunk write and completion because lease was lost');
      return { status: 'FENCED_OUT', jobId, documentId, leaseEpoch: job.leaseEpoch };
    }

    // Step 6: Idempotently persist chunks (fenced by active job & leaseEpoch)
    const chunksSaved = await replaceDocumentChunksFenced(ctx.db, {
      job,
      workerId: ctx.workerId,
      chunks: chunkRecords,
    });
    if (!chunksSaved) {
      jobLog.warn('Chunk write rejected by leaseEpoch fence; stale worker stood down');
      return { status: 'FENCED_OUT', jobId, documentId, leaseEpoch: job.leaseEpoch };
    }

    // Step 7: Mark job COMPLETED & document READY atomically via fenced update
    const completed = await completeJobAndDocumentFenced(ctx.db, {
      job,
      workerId: ctx.workerId,
      documentExists: true,
      metadata: {
        pageCount: extraction.pageCount,
        chunkCount: chunkRecords.length,
        embeddingModel: ctx.embeddingProvider.model,
        embeddingDimensions: ctx.embeddingProvider.dimensions,
        embeddingVersion: 'v1',
      },
    });

    if (!completed.applied) {
      jobLog.warn('Completion rejected by leaseEpoch fence; stale worker stood down');
      return { status: 'FENCED_OUT', jobId, documentId, leaseEpoch: job.leaseEpoch };
    }

    jobLog.info(
      {
        pageCount: extraction.pageCount,
        chunkCount: chunkRecords.length,
        embeddingModel: ctx.embeddingProvider.model,
        embeddingDimensions: ctx.embeddingProvider.dimensions,
      },
      'Phase 3 PDF extraction, chunking, and vector indexing completed',
    );
    return { status: 'COMPLETED', jobId, documentId, leaseEpoch: job.leaseEpoch };
  } catch (err) {
    if (leaseLost) {
      jobLog.warn({ err }, 'Suppressing failure write because lease was lost');
      return { status: 'FENCED_OUT', jobId, documentId, leaseEpoch: job.leaseEpoch };
    }

    let code = 'INGEST_PROCESSING_ERROR';
    let message = 'Document processing encountered an unexpected error.';
    let forceTerminal = false;

    if (err instanceof ClassifiedProcessingError) {
      code = err.code;
      message = err.message;
      forceTerminal = !err.retryable;
    } else if (err instanceof PdfExtractionError) {
      code = err.code;
      message = err.message;
      forceTerminal = !err.retryable;
    } else if (err instanceof EmbeddingProviderError) {
      code = err.code;
      message = err.message;
      forceTerminal = !err.retryable;
    } else if (err instanceof Error && err.message) {
      message = err.message;
    }

    const embeddedError: EmbeddedErrorInfo = {
      code,
      message,
      occurredAt: new Date(),
    };

    const failRes = await failOrRetryJobFenced(ctx.db, {
      job,
      workerId: ctx.workerId,
      error: embeddedError,
      baseRetryDelayMs: ctx.baseRetryDelayMs,
      maxRetryDelayMs: ctx.maxRetryDelayMs,
      forceTerminal,
    });

    if (!failRes.applied) {
      jobLog.warn({ err }, 'Failure update rejected by leaseEpoch fence');
      return { status: 'FENCED_OUT', jobId, documentId, leaseEpoch: job.leaseEpoch };
    }

    jobLog.warn(
      { finalStatus: failRes.finalStatus, code },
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
