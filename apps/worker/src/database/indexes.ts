import type { Db } from 'mongodb';
import type { Logger } from 'pino';
import {
  getChunksCollection,
  getDocumentsCollection,
  getJobsCollection,
} from './collections.js';

export async function ensureWorkerIndexes(db: Db, log: Logger): Promise<void> {
  const documents = getDocumentsCollection(db);
  const jobs = getJobsCollection(db);
  const chunks = getChunksCollection(db);

  await Promise.all([
    documents.createIndex(
      { ownerId: 1, createdAt: -1 },
      { name: 'documents_owner_created_idx' },
    ),
    documents.createIndex(
      { storageKey: 1 },
      { unique: true, name: 'documents_storage_key_unique' },
    ),
    jobs.createIndex(
      { documentId: 1, type: 1 },
      {
        unique: true,
        name: 'jobs_document_active_ingest_unique',
        partialFilterExpression: {
          type: 'INGEST_PDF',
          status: { $in: ['QUEUED', 'PROCESSING', 'RETRY_WAIT'] },
        },
      },
    ),
    jobs.createIndex(
      { status: 1, runAfter: 1, lockedUntil: 1 },
      { name: 'jobs_claim_idx' },
    ),
    jobs.createIndex(
      { documentId: 1, createdAt: -1 },
      { name: 'jobs_document_history_idx' },
    ),
    jobs.createIndex(
      { ownerId: 1 },
      { name: 'jobs_owner_idx' },
    ),
    // Phase 3: chunks indexes
    chunks.createIndex(
      { documentId: 1, chunkIndex: 1 },
      { unique: true, name: 'chunks_document_index_unique' },
    ),
    chunks.createIndex(
      { ownerId: 1, documentId: 1, pageNumber: 1 },
      { name: 'chunks_owner_doc_page_idx' },
    ),
  ]);

  log.info('Worker verified MongoDB indexes');
}
