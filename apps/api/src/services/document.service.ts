import {
  ErrorCode,
  PDF_MIME_TYPE,
  sanitizeDisplayFilename,
  type DeleteDocumentResponse,
  type DocumentChunksResponse,
  type DocumentErrorInfo,
  type DocumentListResponse,
  type DocumentProcessingResponse,
  type ListChunksQuery,
  type ListDocumentsQuery,
  type SafeChunk,
  type SafeDocument,
  type SafeJob,
  type StorageProvider,
  type UploadDocumentResponse,
} from '@docutrace/shared';
import { MongoServerError, ObjectId, type Db, type Filter } from 'mongodb';
import type { Logger } from 'pino';
import {
  getChunksCollection,
  getDocumentsCollection,
  getJobsCollection,
  type ChunkRecord,
  type DocumentRecord,
  type EmbeddedErrorInfo,
  type JobRecord,
} from '../database/collections.js';
import { AppError } from '../utils/errors.js';
import { computeSha256, validatePdfUpload } from '../utils/pdf.js';

function toSafeError(err: EmbeddedErrorInfo | null): DocumentErrorInfo | null {
  if (!err) return null;
  return {
    code: err.code,
    message: err.message,
    occurredAt: err.occurredAt.toISOString(),
  };
}

export function toSafeDocument(doc: DocumentRecord): SafeDocument {
  return {
    id: doc._id.toHexString(),
    ownerId: doc.ownerId.toHexString(),
    filename: doc.filename,
    mimeType: doc.mimeType,
    sizeBytes: doc.sizeBytes,
    sha256: doc.sha256,
    pageCount: doc.pageCount,
    chunkCount: doc.chunkCount ?? 0,
    indexedAt: doc.indexedAt ? doc.indexedAt.toISOString() : null,
    status: doc.status,
    activeJobId: doc.activeJobId ? doc.activeJobId.toHexString() : null,
    leaseEpoch: doc.leaseEpoch,
    embeddingModel: doc.embeddingModel,
    embeddingDimensions: doc.embeddingDimensions,
    embeddingVersion: doc.embeddingVersion,
    error: toSafeError(doc.error),
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}

export function toSafeJob(job: JobRecord): SafeJob {
  return {
    id: job._id.toHexString(),
    documentId: job.documentId.toHexString(),
    ownerId: job.ownerId.toHexString(),
    type: job.type,
    status: job.status,
    attempts: job.attempts,
    maxAttempts: job.maxAttempts,
    runAfter: job.runAfter.toISOString(),
    leaseEpoch: job.leaseEpoch,
    lastError: toSafeError(job.lastError),
    createdAt: job.createdAt.toISOString(),
    updatedAt: job.updatedAt.toISOString(),
  };
}

export function toSafeChunk(chunk: ChunkRecord): SafeChunk {
  return {
    id: chunk._id.toHexString(),
    documentId: chunk.documentId.toHexString(),
    ownerId: chunk.ownerId.toHexString(),
    chunkIndex: chunk.chunkIndex,
    pageNumber: chunk.pageNumber,
    text: chunk.text,
    tokenCount: chunk.tokenCount,
    embeddingModel: chunk.embeddingModel,
    embeddingDimensions: chunk.embeddingDimensions,
    createdAt: chunk.createdAt.toISOString(),
  };
}

function parseObjectIdOrThrow(id: string, message: string): ObjectId {
  if (!ObjectId.isValid(id)) {
    throw new AppError({
      statusCode: 400,
      code: ErrorCode.VALIDATION_ERROR,
      message,
    });
  }
  return new ObjectId(id);
}

export async function uploadDocument(params: {
  db: Db;
  storage: StorageProvider;
  ownerId: string;
  file: Express.Multer.File | undefined;
  maxUploadSizeBytes: number;
  maxJobAttempts: number;
  log?: Logger;
}): Promise<UploadDocumentResponse> {
  const { db, storage, ownerId, file, maxUploadSizeBytes, maxJobAttempts, log } = params;

  if (!file) {
    throw new AppError({
      statusCode: 400,
      code: ErrorCode.FILE_EMPTY,
      message: 'Choose a PDF file to upload.',
    });
  }

  validatePdfUpload({
    mimeType: file.mimetype,
    buffer: file.buffer,
    maxSizeBytes: maxUploadSizeBytes,
  });

  const ownerObjectId = parseObjectIdOrThrow(ownerId, 'Invalid authenticated user ID.');
  const filename = sanitizeDisplayFilename(file.originalname);
  const sha256 = computeSha256(file.buffer);

  let savedStorageKey: string;
  let savedSizeBytes: number;
  try {
    const saved = await storage.save({
      ownerId: ownerObjectId.toHexString(),
      extension: '.pdf',
      content: file.buffer,
    });
    savedStorageKey = saved.storageKey;
    savedSizeBytes = saved.sizeBytes;
  } catch (err) {
    log?.error({ err, ownerId }, 'Failed to save uploaded PDF to storage');
    throw new AppError({
      statusCode: 500,
      code: ErrorCode.STORAGE_ERROR,
      message: 'Could not store the uploaded file. Please try again.',
      cause: err,
    });
  }

  const now = new Date();
  const documentId = new ObjectId();
  const jobId = new ObjectId();

  const documentRecord: DocumentRecord = {
    _id: documentId,
    ownerId: ownerObjectId,
    filename,
    storageKey: savedStorageKey,
    mimeType: PDF_MIME_TYPE,
    sizeBytes: savedSizeBytes,
    sha256,
    pageCount: null,
    chunkCount: 0,
    indexedAt: null,
    status: 'QUEUED',
    activeJobId: jobId,
    leaseEpoch: 0,
    embeddingModel: null,
    embeddingDimensions: null,
    embeddingVersion: null,
    error: null,
    createdAt: now,
    updatedAt: now,
  };

  const jobRecord: JobRecord = {
    _id: jobId,
    documentId,
    ownerId: ownerObjectId,
    type: 'INGEST_PDF',
    status: 'QUEUED',
    attempts: 0,
    maxAttempts: maxJobAttempts,
    runAfter: now,
    lockedBy: null,
    lockedUntil: null,
    leaseEpoch: 0,
    lastError: null,
    createdAt: now,
    updatedAt: now,
  };

  const documents = getDocumentsCollection(db);
  const jobs = getJobsCollection(db);

  try {
    await documents.insertOne(documentRecord);
  } catch (err) {
    await storage.delete(savedStorageKey).catch((cleanupErr) => {
      log?.error(
        { err: cleanupErr, storageKey: savedStorageKey },
        'Compensating storage cleanup failed after document insert error',
      );
    });
    log?.error({ err, ownerId }, 'Document insert failed; cleaned up stored file');
    throw new AppError({
      statusCode: 500,
      code: ErrorCode.DATABASE_ERROR,
      message: 'Could not save document metadata. Please try again.',
      cause: err,
    });
  }

  try {
    await jobs.insertOne(jobRecord);
  } catch (err) {
    await documents.deleteOne({ _id: documentId, ownerId: ownerObjectId }).catch((docErr) => {
      log?.error(
        { err: docErr, documentId: documentId.toHexString() },
        'Compensating document cleanup failed after job insert error',
      );
    });
    await storage.delete(savedStorageKey).catch((cleanupErr) => {
      log?.error(
        { err: cleanupErr, storageKey: savedStorageKey },
        'Compensating storage cleanup failed after job insert error',
      );
    });

    if (err instanceof MongoServerError && err.code === 11000) {
      throw new AppError({
        statusCode: 409,
        code: ErrorCode.CONFLICT,
        message: 'An active ingestion job already exists for this document.',
        cause: err,
      });
    }

    log?.error(
      { err, ownerId, documentId: documentId.toHexString() },
      'Job insert failed; rolled back document and stored file',
    );
    throw new AppError({
      statusCode: 500,
      code: ErrorCode.DATABASE_ERROR,
      message: 'Could not enqueue document processing. Please try again.',
      cause: err,
    });
  }

  log?.info(
    {
      ownerId,
      documentId: documentId.toHexString(),
      jobId: jobId.toHexString(),
      sizeBytes: savedSizeBytes,
    },
    'PDF document uploaded and ingestion job queued',
  );

  return {
    document: toSafeDocument(documentRecord),
    job: toSafeJob(jobRecord),
  };
}

export async function listUserDocuments(params: {
  db: Db;
  ownerId: string;
  query: ListDocumentsQuery;
}): Promise<DocumentListResponse> {
  const ownerObjectId = parseObjectIdOrThrow(params.ownerId, 'Invalid authenticated user ID.');
  const filter: Filter<DocumentRecord> = { ownerId: ownerObjectId };
  if (params.query.status) {
    filter.status = params.query.status;
  }

  const documents = getDocumentsCollection(params.db);
  const [records, total] = await Promise.all([
    documents
      .find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip(params.query.offset)
      .limit(params.query.limit)
      .toArray(),
    documents.countDocuments(filter),
  ]);

  return {
    documents: records.map(toSafeDocument),
    total,
  };
}

export async function getUserDocumentById(params: {
  db: Db;
  ownerId: string;
  documentId: string;
}): Promise<SafeDocument> {
  const ownerObjectId = parseObjectIdOrThrow(params.ownerId, 'Invalid authenticated user ID.');
  const docObjectId = parseObjectIdOrThrow(params.documentId, 'Enter a valid document identifier.');

  const record = await getDocumentsCollection(params.db).findOne({
    _id: docObjectId,
    ownerId: ownerObjectId,
  });

  if (!record) {
    throw new AppError({
      statusCode: 404,
      code: ErrorCode.DOCUMENT_NOT_FOUND,
      message: 'Document not found.',
    });
  }

  return toSafeDocument(record);
}

export async function getDocumentProcessingInfo(params: {
  db: Db;
  ownerId: string;
  documentId: string;
}): Promise<DocumentProcessingResponse> {
  const ownerObjectId = parseObjectIdOrThrow(params.ownerId, 'Invalid authenticated user ID.');
  const docObjectId = parseObjectIdOrThrow(params.documentId, 'Enter a valid document identifier.');

  const [doc, latestJob] = await Promise.all([
    getDocumentsCollection(params.db).findOne({
      _id: docObjectId,
      ownerId: ownerObjectId,
    }),
    getJobsCollection(params.db)
      .find({ documentId: docObjectId, ownerId: ownerObjectId })
      .sort({ createdAt: -1, _id: -1 })
      .limit(1)
      .next(),
  ]);

  if (!doc) {
    throw new AppError({
      statusCode: 404,
      code: ErrorCode.DOCUMENT_NOT_FOUND,
      message: 'Document not found.',
    });
  }

  const chunkCount = doc.chunkCount ?? 0;

  return {
    document: {
      id: doc._id.toHexString(),
      filename: doc.filename,
      status: doc.status,
      pageCount: doc.pageCount,
      chunkCount,
      indexed: doc.status === 'READY' && chunkCount > 0 && Boolean(doc.indexedAt),
      indexedAt: doc.indexedAt ? doc.indexedAt.toISOString() : null,
      embeddingModel: doc.embeddingModel,
      embeddingDimensions: doc.embeddingDimensions,
      embeddingVersion: doc.embeddingVersion,
      error: toSafeError(doc.error),
      updatedAt: doc.updatedAt.toISOString(),
    },
    latestJob: latestJob ? toSafeJob(latestJob) : null,
  };
}

export async function listDocumentChunks(params: {
  db: Db;
  ownerId: string;
  documentId: string;
  query: ListChunksQuery;
}): Promise<DocumentChunksResponse> {
  const ownerObjectId = parseObjectIdOrThrow(params.ownerId, 'Invalid authenticated user ID.');
  const docObjectId = parseObjectIdOrThrow(params.documentId, 'Enter a valid document identifier.');

  const doc = await getDocumentsCollection(params.db).findOne(
    { _id: docObjectId, ownerId: ownerObjectId },
    { projection: { _id: 1 } },
  );

  if (!doc) {
    throw new AppError({
      statusCode: 404,
      code: ErrorCode.DOCUMENT_NOT_FOUND,
      message: 'Document not found.',
    });
  }

  const filter: Filter<ChunkRecord> = {
    documentId: docObjectId,
    ownerId: ownerObjectId,
  };
  if (params.query.pageNumber !== undefined) {
    filter.pageNumber = params.query.pageNumber;
  }

  const chunksCol = getChunksCollection(params.db);
  const [records, total] = await Promise.all([
    chunksCol
      .find(filter, { projection: { embedding: 0 } })
      .sort({ chunkIndex: 1 })
      .skip(params.query.offset)
      .limit(params.query.limit)
      .toArray(),
    chunksCol.countDocuments(filter),
  ]);

  return {
    documentId: docObjectId.toHexString(),
    chunks: records.map(toSafeChunk),
    total,
  };
}

export async function deleteUserDocument(params: {
  db: Db;
  storage: StorageProvider;
  ownerId: string;
  documentId: string;
  log?: Logger;
}): Promise<DeleteDocumentResponse> {
  const ownerObjectId = parseObjectIdOrThrow(params.ownerId, 'Invalid authenticated user ID.');
  const docObjectId = parseObjectIdOrThrow(params.documentId, 'Enter a valid document identifier.');

  const documents = getDocumentsCollection(params.db);
  const jobs = getJobsCollection(params.db);
  const chunks = getChunksCollection(params.db);

  const deleted = await documents.findOneAndDelete({
    _id: docObjectId,
    ownerId: ownerObjectId,
  });

  if (!deleted) {
    throw new AppError({
      statusCode: 404,
      code: ErrorCode.DOCUMENT_NOT_FOUND,
      message: 'Document not found.',
    });
  }

  const [jobCleanupResult, chunkCleanupResult] = await Promise.all([
    jobs.deleteMany({
      documentId: docObjectId,
      ownerId: ownerObjectId,
    }),
    chunks.deleteMany({
      documentId: docObjectId,
      ownerId: ownerObjectId,
    }),
  ]);

  try {
    await params.storage.delete(deleted.storageKey);
  } catch (err) {
    params.log?.error(
      {
        err,
        ownerId: params.ownerId,
        documentId: params.documentId,
        storageKey: deleted.storageKey,
      },
      'Failed to remove stored file during document deletion',
    );
  }

  params.log?.info(
    {
      ownerId: params.ownerId,
      documentId: params.documentId,
      deletedJobs: jobCleanupResult.deletedCount,
      deletedChunks: chunkCleanupResult.deletedCount,
    },
    'Document deleted and associated jobs, chunks, and storage cleaned up',
  );

  return {
    success: true,
    id: docObjectId.toHexString(),
    message: 'Document deleted successfully.',
  };
}
