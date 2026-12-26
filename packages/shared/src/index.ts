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
} from './types/index.js';
