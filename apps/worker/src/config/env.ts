import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_CHUNK_MAX_TOKENS,
  DEFAULT_CHUNK_OVERLAP_TOKENS,
  DEFAULT_CHUNK_TARGET_TOKENS,
  DEFAULT_GEMINI_EMBEDDING_DIMENSIONS,
  DEFAULT_GEMINI_EMBEDDING_MODEL,
  DEFAULT_GEMINI_GENERATION_MODEL,
} from '@docutrace/shared';
import dotenv from 'dotenv';
import { z } from 'zod';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '../../../..');

dotenv.config({ path: path.resolve(repoRoot, '.env') });

function defaultWorkerId(): string {
  const short = crypto.randomUUID().slice(0, 8);
  return `${os.hostname()}-${process.pid}-${short}`;
}

const workerEnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    MONGODB_URI: z
      .string({ error: 'MONGODB_URI is required' })
      .min(1, 'MONGODB_URI is required')
      .refine(
        (val) => val.startsWith('mongodb://') || val.startsWith('mongodb+srv://'),
        'MONGODB_URI must start with mongodb:// or mongodb+srv://',
      ),
    STORAGE_DIR: z
      .string()
      .min(1)
      .default(path.resolve(repoRoot, 'storage/documents'))
      .transform((val) => (path.isAbsolute(val) ? val : path.resolve(repoRoot, val))),
    WORKER_ID: z.string().min(1).default(defaultWorkerId),
    WORKER_POLL_INTERVAL_MS: z.coerce.number().int().min(100).max(60000).default(1500),
    WORKER_LEASE_DURATION_MS: z.coerce.number().int().min(1000).max(300000).default(30000),
    WORKER_HEARTBEAT_INTERVAL_MS: z.coerce
      .number()
      .int()
      .min(250)
      .max(120000)
      .default(10000),
    WORKER_BASE_RETRY_DELAY_MS: z.coerce
      .number()
      .int()
      .min(100)
      .max(60000)
      .default(2000),
    WORKER_MAX_RETRY_DELAY_MS: z.coerce
      .number()
      .int()
      .min(500)
      .max(3600000)
      .default(60000),
    GEMINI_API_KEY: z.string().trim().default(''),
    GEMINI_GENERATION_MODEL: z.string().trim().min(1).default(DEFAULT_GEMINI_GENERATION_MODEL),
    GEMINI_EMBEDDING_MODEL: z.string().trim().min(1).default(DEFAULT_GEMINI_EMBEDDING_MODEL),
    GEMINI_EMBEDDING_DIMENSIONS: z.coerce
      .number()
      .int()
      .min(128)
      .max(3072)
      .default(DEFAULT_GEMINI_EMBEDDING_DIMENSIONS),
    CHUNK_TARGET_TOKENS: z.coerce.number().int().min(100).max(4000).default(DEFAULT_CHUNK_TARGET_TOKENS),
    CHUNK_MAX_TOKENS: z.coerce.number().int().min(100).max(8000).default(DEFAULT_CHUNK_MAX_TOKENS),
    CHUNK_OVERLAP_TOKENS: z.coerce.number().int().min(0).max(1000).default(DEFAULT_CHUNK_OVERLAP_TOKENS),
    PDF_MAX_PAGES: z.coerce.number().int().min(1).max(2000).default(500),
    PDF_MAX_EXTRACTED_CHARS: z.coerce.number().int().min(1000).max(20_000_000).default(2_000_000),
  })
  .refine(
    (data) => data.WORKER_HEARTBEAT_INTERVAL_MS < data.WORKER_LEASE_DURATION_MS,
    {
      message: 'WORKER_HEARTBEAT_INTERVAL_MS must be strictly less than WORKER_LEASE_DURATION_MS',
      path: ['WORKER_HEARTBEAT_INTERVAL_MS'],
    },
  )
  .refine(
    (data) => data.CHUNK_TARGET_TOKENS <= data.CHUNK_MAX_TOKENS,
    {
      message: 'CHUNK_TARGET_TOKENS must be <= CHUNK_MAX_TOKENS',
      path: ['CHUNK_TARGET_TOKENS'],
    },
  )
  .refine(
    (data) => data.CHUNK_OVERLAP_TOKENS < data.CHUNK_TARGET_TOKENS,
    {
      message: 'CHUNK_OVERLAP_TOKENS must be strictly less than CHUNK_TARGET_TOKENS',
      path: ['CHUNK_OVERLAP_TOKENS'],
    },
  )
  .refine(
    (data) => data.NODE_ENV !== 'production' || data.GEMINI_API_KEY.length > 0,
    {
      message: 'GEMINI_API_KEY is required in production',
      path: ['GEMINI_API_KEY'],
    },
  );

export type WorkerEnv = z.infer<typeof workerEnvSchema>;

export function parseWorkerEnv(raw: NodeJS.ProcessEnv = process.env): WorkerEnv {
  const result = workerEnvSchema.safeParse(raw);
  if (!result.success) {
    const formatted = result.error.issues
      .map((issue) => `  - ${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid worker environment configuration:\n${formatted}`);
  }
  return result.data;
}
