export { ErrorCode } from './errors/index.js';
export type { ApiErrorResponse, ValidationFieldError } from './errors/index.js';

export {
  PASSWORD_MIN_LENGTH,
  PASSWORD_MAX_LENGTH,
  emailSchema,
  passwordSchema,
  passwordPolicyChecks,
  registerSchema,
  loginSchema,
} from './schemas/auth.schema.js';
export type { RegisterInput, LoginInput } from './schemas/auth.schema.js';

export {
  PDF_MIME_TYPE,
  DEFAULT_MAX_UPLOAD_SIZE_MB,
  DEFAULT_MAX_UPLOAD_SIZE_BYTES,
  MAX_FILENAME_LENGTH,
  DOCUMENT_STATUSES,
  JOB_TYPES,
  JOB_STATUSES,
  objectIdSchema,
  documentStatusSchema,
  listDocumentsQuerySchema,
  sanitizeDisplayFilename,
} from './schemas/document.schema.js';
export type {
  DocumentStatus,
  JobType,
  JobStatus,
  ListDocumentsQuery,
} from './schemas/document.schema.js';

export {
  DEFAULT_GEMINI_GENERATION_MODEL,
  DEFAULT_GEMINI_EMBEDDING_MODEL,
  DEFAULT_GEMINI_EMBEDDING_DIMENSIONS,
  DEFAULT_ATLAS_VECTOR_INDEX_NAME,
  DEFAULT_CHUNK_TARGET_TOKENS,
  DEFAULT_CHUNK_MAX_TOKENS,
  DEFAULT_CHUNK_OVERLAP_TOKENS,
  DEFAULT_SEARCH_TOP_K,
  MAX_SEARCH_TOP_K,
  MAX_SEARCH_QUERY_LENGTH,
  VECTOR_SEARCH_MODES,
  SEARCH_BACKENDS,
  listChunksQuerySchema,
  semanticSearchSchema,
} from './schemas/search.schema.js';
export type {
  VectorSearchMode,
  SearchBackend,
  ListChunksQuery,
  SemanticSearchInput,
} from './schemas/search.schema.js';

export {
  MIN_RAG_QUESTION_LENGTH,
  MAX_RAG_QUESTION_LENGTH,
  DEFAULT_RAG_CONTEXT_MAX_TOKENS,
  DEFAULT_RAG_MIN_SCORE,
  ragQuerySchema,
} from './schemas/rag.schema.js';
export type { RagQueryInput } from './schemas/rag.schema.js';

export { isValidStorageKey } from './storage/storage.interface.js';
export type {
  StorageProvider,
  StorageSaveInput,
  StorageSaveResult,
} from './storage/storage.interface.js';

export type {
  SafeUser,
  AuthTokenResponse,
  RegisterResponse,
  MeResponse,
  LogoutResponse,
  HealthResponse,
  DocumentErrorInfo,
  SafeDocument,
  SafeJob,
  UploadDocumentResponse,
  DocumentResponse,
  DocumentListResponse,
  DeleteDocumentResponse,
  DocumentProcessingResponse,
  SafeChunk,
  DocumentChunksResponse,
  SearchResultItem,
  SemanticSearchResponse,
  Citation,
  RagAnswerResponse,
  RagAnswerSourcesResponse,
  RagSseEvent,
} from './types/index.js';
