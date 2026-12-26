import type { DocumentStatus, JobStatus, JobType } from '../schemas/document.schema.js';

export interface SafeUser {
  id: string;
  email: string;
  createdAt: string;
  updatedAt: string;
}

export interface AuthTokenResponse {
  accessToken: string;
  expiresIn: number;
  user: SafeUser;
}

export interface RegisterResponse {
  user: SafeUser;
}

export interface MeResponse {
  user: SafeUser;
}

export interface LogoutResponse {
  success: true;
  message: string;
}

export interface HealthResponse {
  status: 'ok' | 'degraded';
  database: 'connected' | 'disconnected';
  timestamp: string;
}

export interface DocumentErrorInfo {
  code: string;
  message: string;
  occurredAt: string;
}

export interface SafeDocument {
  id: string;
  ownerId: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  pageCount: number | null;
  status: DocumentStatus;
  activeJobId: string | null;
  leaseEpoch: number;
  embeddingModel: string | null;
  embeddingDimensions: number | null;
  embeddingVersion: string | null;
  error: DocumentErrorInfo | null;
  createdAt: string;
  updatedAt: string;
}

export interface SafeJob {
  id: string;
  documentId: string;
  ownerId: string;
  type: JobType;
  status: JobStatus;
  attempts: number;
  maxAttempts: number;
  runAfter: string;
  leaseEpoch: number;
  lastError: DocumentErrorInfo | null;
  createdAt: string;
  updatedAt: string;
}

export interface UploadDocumentResponse {
  document: SafeDocument;
  job: SafeJob;
}

export interface DocumentResponse {
  document: SafeDocument;
}

export interface DocumentListResponse {
  documents: SafeDocument[];
  total: number;
}

export interface DeleteDocumentResponse {
  success: true;
  id: string;
  message: string;
}
