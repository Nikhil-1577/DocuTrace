import type { DocumentStatus, JobStatus, JobType } from '@docutrace/shared';
import type { Collection, Db, ObjectId } from 'mongodb';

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

export function getDocumentsCollection(db: Db): Collection<DocumentRecord> {
  return db.collection<DocumentRecord>('documents');
}

export function getJobsCollection(db: Db): Collection<JobRecord> {
  return db.collection<JobRecord>('jobs');
}

export function getChunksCollection(db: Db): Collection<ChunkRecord> {
  return db.collection<ChunkRecord>('chunks');
}
