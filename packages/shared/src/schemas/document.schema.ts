import { z } from 'zod';

export const PDF_MIME_TYPE = 'application/pdf';
export const DEFAULT_MAX_UPLOAD_SIZE_MB = 20;
export const DEFAULT_MAX_UPLOAD_SIZE_BYTES = DEFAULT_MAX_UPLOAD_SIZE_MB * 1024 * 1024;
export const MAX_FILENAME_LENGTH = 200;

export const DOCUMENT_STATUSES = [
  'QUEUED',
  'PROCESSING',
  'INDEXING',
  'READY',
  'FAILED',
] as const;

export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

export const JOB_TYPES = ['INGEST_PDF'] as const;
export type JobType = (typeof JOB_TYPES)[number];

export const JOB_STATUSES = [
  'QUEUED',
  'PROCESSING',
  'RETRY_WAIT',
  'COMPLETED',
  'FAILED',
] as const;

export type JobStatus = (typeof JOB_STATUSES)[number];

export const objectIdSchema = z
  .string({ error: 'Identifier is required.' })
  .trim()
  .regex(/^[a-fA-F0-9]{24}$/, 'Enter a valid resource identifier.');

export const documentStatusSchema = z.enum(DOCUMENT_STATUSES);

export const listDocumentsQuerySchema = z.object({
  status: documentStatusSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export type ListDocumentsQuery = z.infer<typeof listDocumentsQuerySchema>;

/**
 * Sanitizes an untrusted client-supplied filename strictly for display metadata.
 * Never use this return value as a filesystem path.
 */
export function sanitizeDisplayFilename(raw: string): string {
  const base = raw.split(/[/\\]/).pop() ?? '';
  // Remove ASCII control characters and trim whitespace
  const cleaned = base
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) {
    return 'document.pdf';
  }

  if (cleaned.length <= MAX_FILENAME_LENGTH) {
    return cleaned;
  }

  const ext = cleaned.toLowerCase().endsWith('.pdf') ? '.pdf' : '';
  const maxBase = MAX_FILENAME_LENGTH - ext.length;
  return `${cleaned.slice(0, maxBase).trim()}${ext}`;
}

