import {
  ErrorCode,
  PDF_MIME_TYPE,
  sanitizeDisplayFilename,
  type DeleteDocumentResponse,
  type DocumentErrorInfo,
  type DocumentListResponse,
  type ListDocumentsQuery,
  type SafeDocument,
  type SafeJob,
  type StorageProvider,
  type UploadDocumentResponse,
} from '@docutrace/shared';
import { MongoServerError, ObjectId, type Db, type Filter } from 'mongodb';
import type { Logger } from 'pino';
import {
  getDocumentsCollection,
  getJobsCollection,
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

  // 1. Persist bytes via storage abstraction first using a server-generated key.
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

  // 2. Insert document record; compensate storage if DB write fails.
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

  // 3. Insert ingestion job; compensate document + storage if job insert fails.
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

  // Atomically delete owned document first so concurrent requests cannot double-delete.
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

  // Clean up associated jobs scoped strictly by ownerId and documentId.
  const jobCleanupResult = await jobs.deleteMany({
    documentId: docObjectId,
    ownerId: ownerObjectId,
  });

  // Clean up underlying stored file. If storage removal fails, log clearly for reconciliation
  // while keeping the DB deletion authoritative so users don't see ghost documents.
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
    },
    'Document deleted and associated jobs/storage cleaned up',
  );

  return {
    success: true,
    id: docObjectId.toHexString(),
    message: 'Document deleted successfully.',
  };
}

