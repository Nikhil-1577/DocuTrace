import type { Citation, DocumentStatus, JobStatus, JobType, SearchBackend } from '@docutrace/shared';
import type { Collection, Db, ObjectId } from 'mongodb';

export interface UserDocument {
  _id: ObjectId;
  email: string;
  passwordHash: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface SessionDocument {
  _id: ObjectId;
  userId: ObjectId;
  familyId: string;
  refreshTokenHash: string;
  expiresAt: Date;
  revokedAt: Date | null;
  replacedBySessionId: ObjectId | null;
  createdAt: Date;
}

export interface EmbeddedErrorInfo {
  code: string;
  message: string;
  occurredAt: Date;
}

export interface DocumentRecord {
  _id: ObjectId;
  ownerId: ObjectId;
  filename: string;
  storageKey: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  pageCount: number | null;
  chunkCount?: number;
  indexedAt?: Date | null;
  status: DocumentStatus;
  activeJobId: ObjectId | null;
  leaseEpoch: number;
  embeddingModel: string | null;
  embeddingDimensions: number | null;
  embeddingVersion: string | null;
  error: EmbeddedErrorInfo | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface JobRecord {
  _id: ObjectId;
  documentId: ObjectId;
  ownerId: ObjectId;
  type: JobType;
  status: JobStatus;
  attempts: number;
  maxAttempts: number;
  runAfter: Date;
  lockedBy: string | null;
  lockedUntil: Date | null;
  leaseEpoch: number;
  lastError: EmbeddedErrorInfo | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ChunkRecord {
  _id: ObjectId;
  documentId: ObjectId;
  ownerId: ObjectId;
  chunkIndex: number;
  pageNumber: number;
  text: string;
  tokenCount: number;
  embedding: number[];
  embeddingModel: string;
  embeddingDimensions: number;
  createdAt: Date;
}

export interface RagAnswerRecord {
  _id: ObjectId;
  ownerId: ObjectId;
  question: string;
  citations: Citation[];
  retrievedCount: number;
  backend: SearchBackend;
  createdAt: Date;
  expiresAt: Date;
}

export const COLLECTION_NAMES = {
  users: 'users',
  sessions: 'sessions',
  documents: 'documents',
  jobs: 'jobs',
  chunks: 'chunks',
  ragAnswers: 'rag_answers',
} as const;

export function getUsersCollection(db: Db): Collection<UserDocument> {
  return db.collection<UserDocument>(COLLECTION_NAMES.users);
}

export function getSessionsCollection(db: Db): Collection<SessionDocument> {
  return db.collection<SessionDocument>(COLLECTION_NAMES.sessions);
}

export function getDocumentsCollection(db: Db): Collection<DocumentRecord> {
  return db.collection<DocumentRecord>(COLLECTION_NAMES.documents);
}

export function getJobsCollection(db: Db): Collection<JobRecord> {
  return db.collection<JobRecord>(COLLECTION_NAMES.jobs);
}

export function getChunksCollection(db: Db): Collection<ChunkRecord> {
  return db.collection<ChunkRecord>(COLLECTION_NAMES.chunks);
}

export function getRagAnswersCollection(db: Db): Collection<RagAnswerRecord> {
  return db.collection<RagAnswerRecord>(COLLECTION_NAMES.ragAnswers);
}
