import type { ErrorCode } from '../errors/index.js';
import type { DocumentStatus, JobStatus, JobType } from '../schemas/document.schema.js';
import type { SearchBackend } from '../schemas/search.schema.js';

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
  chunkCount: number;
  indexedAt: string | null;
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

export interface DocumentProcessingResponse {
  document: {
    id: string;
    filename: string;
    status: DocumentStatus;
    pageCount: number | null;
    chunkCount: number;
    indexed: boolean;
    indexedAt: string | null;
    embeddingModel: string | null;
    embeddingDimensions: number | null;
    embeddingVersion: string | null;
    error: DocumentErrorInfo | null;
    updatedAt: string;
  };
  latestJob: SafeJob | null;
}

export interface SafeChunk {
  id: string;
  documentId: string;
  ownerId: string;
  chunkIndex: number;
  pageNumber: number;
  text: string;
  tokenCount: number;
  embeddingModel: string;
  embeddingDimensions: number;
  createdAt: string;
}

export interface DocumentChunksResponse {
  documentId: string;
  chunks: SafeChunk[];
  total: number;
}

export interface SearchResultItem {
  chunkId: string;
  documentId: string;
  filename: string;
  chunkIndex: number;
  pageNumber: number;
  text: string;
  score: number;
  embeddingModel: string;
  embeddingDimensions: number;
}

export interface SemanticSearchResponse {
  query: string;
  backend: SearchBackend;
  results: SearchResultItem[];
  topK: number;
  warning?: string;
}

export interface Citation {
  index: number;
  documentId: string;
  filename: string;
  pageNumber: number;
  chunkId: string;
  chunkIndex: number;
  excerpt: string;
  score: number;
}

export interface RagAnswerResponse {
  answerId: string;
  question: string;
  answer: string;
  insufficientEvidence: boolean;
  citations: Citation[];
  retrievedCount: number;
  backend: SearchBackend;
  warning?: string;
  createdAt: string;
}

export interface RagAnswerSourcesResponse {
  answerId: string;
  question: string;
  citations: Citation[];
  retrievedCount: number;
  backend: SearchBackend;
  createdAt: string;
}

export type RagSseEvent =
  | {
      event: 'start';
      data: {
        answerId: string;
        question: string;
        backend: SearchBackend;
        retrievedCount: number;
        warning?: string;
      };
    }
  | {
      event: 'delta';
      data: {
        text: string;
      };
    }
  | {
      event: 'citations';
      data: {
        citations: Citation[];
        insufficientEvidence: boolean;
      };
    }
  | {
      event: 'done';
      data: RagAnswerResponse;
    }
  | {
      event: 'error';
      data: {
        code: ErrorCode;
        message: string;
        requestId?: string;
      };
    };
