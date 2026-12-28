import type { Db } from 'mongodb';
import type { Logger } from 'pino';
import {
  getChunksCollection,
  getDocumentsCollection,
  getJobsCollection,
  getRagAnswersCollection,
  getSessionsCollection,
  getUsersCollection,
} from './collections.js';

export async function initializeIndexes(db: Db, log: Logger): Promise<void> {
  const users = getUsersCollection(db);
  const sessions = getSessionsCollection(db);
  const documents = getDocumentsCollection(db);
  const jobs = getJobsCollection(db);
  const chunks = getChunksCollection(db);
  const ragAnswers = getRagAnswersCollection(db);

  await Promise.all([
    // Phase 1: users & sessions
    users.createIndex(
      { email: 1 },
      { unique: true, name: 'users_email_unique' },
    ),
    sessions.createIndex(
      { refreshTokenHash: 1 },
      { unique: true, name: 'sessions_refresh_token_hash_unique' },
    ),
    sessions.createIndex(
      { userId: 1, revokedAt: 1 },
      { name: 'sessions_user_active_idx' },
    ),
    sessions.createIndex(
      { familyId: 1 },
      { name: 'sessions_family_idx' },
    ),
    sessions.createIndex(
      { expiresAt: 1 },
      { expireAfterSeconds: 0, name: 'sessions_expires_ttl_idx' },
    ),

    // Phase 2: documents
    documents.createIndex(
      { ownerId: 1, createdAt: -1 },
      { name: 'documents_owner_created_idx' },
    ),
    documents.createIndex(
      { storageKey: 1 },
      { unique: true, name: 'documents_storage_key_unique' },
    ),

    // Phase 2: jobs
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

    // Phase 3: chunks
    chunks.createIndex(
      { documentId: 1, chunkIndex: 1 },
      { unique: true, name: 'chunks_document_index_unique' },
    ),
    chunks.createIndex(
      { ownerId: 1, documentId: 1, pageNumber: 1 },
      { name: 'chunks_owner_doc_page_idx' },
    ),

    // Phase 4: ephemeral RAG answer sources (TTL-backed for clickable citation lookup)
    ragAnswers.createIndex(
      { ownerId: 1, createdAt: -1 },
      { name: 'rag_answers_owner_created_idx' },
    ),
    ragAnswers.createIndex(
      { expiresAt: 1 },
      { expireAfterSeconds: 0, name: 'rag_answers_expires_ttl_idx' },
    ),
  ]);

  log.info('MongoDB indexes verified and initialized');
}
