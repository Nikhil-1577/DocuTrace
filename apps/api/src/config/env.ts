import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_ATLAS_VECTOR_INDEX_NAME,
  DEFAULT_GEMINI_EMBEDDING_DIMENSIONS,
  DEFAULT_GEMINI_EMBEDDING_MODEL,
  DEFAULT_GEMINI_GENERATION_MODEL,
  DEFAULT_MAX_UPLOAD_SIZE_MB,
  VECTOR_SEARCH_MODES,
} from '@docutrace/shared';
import dotenv from 'dotenv';
import { z } from 'zod';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '../../../..');

dotenv.config({ path: path.resolve(repoRoot, '.env') });

const durationRegex = /^(\d+)(s|m|h|d)$/;

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    MONGODB_URI: z
      .string({ error: 'MONGODB_URI is required' })
      .min(1, 'MONGODB_URI is required')
      .refine(
        (val) => val.startsWith('mongodb://') || val.startsWith('mongodb+srv://'),
        'MONGODB_URI must start with mongodb:// or mongodb+srv://',
      ),
    JWT_ACCESS_SECRET: z
      .string({ error: 'JWT_ACCESS_SECRET is required' })
      .min(32, 'JWT_ACCESS_SECRET must be at least 32 characters long'),
    JWT_REFRESH_SECRET: z
      .string({ error: 'JWT_REFRESH_SECRET is required' })
      .min(32, 'JWT_REFRESH_SECRET must be at least 32 characters long'),
    ACCESS_TOKEN_TTL: z
      .string()
      .default('15m')
      .refine(
        (val) => durationRegex.test(val),
        'ACCESS_TOKEN_TTL must match <number><s|m|h|d>, e.g. 15m',
      ),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(7),
    WEB_ORIGIN: z
      .string({ error: 'WEB_ORIGIN is required' })
      .url('WEB_ORIGIN must be a valid URL'),
    STORAGE_DIR: z
      .string()
      .min(1)
      .default(path.resolve(repoRoot, 'storage/documents'))
      .transform((val) => (path.isAbsolute(val) ? val : path.resolve(repoRoot, val))),
    MAX_UPLOAD_SIZE_MB: z.coerce
      .number()
      .int()
      .min(1)
      .max(100)
      .default(DEFAULT_MAX_UPLOAD_SIZE_MB),
    JOB_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(3),
    GEMINI_API_KEY: z.string().trim().default(''),
    GEMINI_GENERATION_MODEL: z.string().trim().min(1).default(DEFAULT_GEMINI_GENERATION_MODEL),
    GEMINI_EMBEDDING_MODEL: z.string().trim().min(1).default(DEFAULT_GEMINI_EMBEDDING_MODEL),
    GEMINI_EMBEDDING_DIMENSIONS: z.coerce
      .number()
      .int()
      .min(128)
      .max(3072)
      .default(DEFAULT_GEMINI_EMBEDDING_DIMENSIONS),
    VECTOR_SEARCH_MODE: z.enum(VECTOR_SEARCH_MODES).default('auto'),
    ATLAS_VECTOR_INDEX_NAME: z.string().trim().min(1).default(DEFAULT_ATLAS_VECTOR_INDEX_NAME),
  })
  .refine((data) => data.JWT_ACCESS_SECRET !== data.JWT_REFRESH_SECRET, {
    message: 'JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be distinct values',
    path: ['JWT_REFRESH_SECRET'],
  })
  .refine(
    (data) => data.NODE_ENV !== 'production' || data.GEMINI_API_KEY.length > 0,
    {
      message: 'GEMINI_API_KEY is required in production',
      path: ['GEMINI_API_KEY'],
    },
  )
  .refine(
    (data) => data.NODE_ENV !== 'production' || data.VECTOR_SEARCH_MODE !== 'local-dev',
    {
      message: 'VECTOR_SEARCH_MODE=local-dev is prohibited in production',
      path: ['VECTOR_SEARCH_MODE'],
    },
  );

export type Env = z.infer<typeof envSchema>;

export function parseEnv(raw: NodeJS.ProcessEnv = process.env): Env {
  const result = envSchema.safeParse(raw);
  if (!result.success) {
    const formatted = result.error.issues
      .map((issue) => `  - ${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${formatted}`);
  }
  return result.data;
}

let cachedEnv: Env | null = null;

export function getEnv(): Env {
  if (!cachedEnv) {
    cachedEnv = parseEnv(process.env);
  }
  return cachedEnv;
}

export function resetEnvCache(): void {
  cachedEnv = null;
}

export function parseDurationToSeconds(duration: string): number {
  const match = durationRegex.exec(duration);
  if (!match) {
    throw new Error(`Invalid duration format: ${duration}`);
  }
  const value = Number(match[1]);
  const unit = match[2];
  switch (unit) {
    case 's':
      return value;
    case 'm':
      return value * 60;
    case 'h':
      return value * 3600;
    case 'd':
      return value * 86400;
    default:
      throw new Error(`Unsupported duration unit: ${unit}`);
  }
}
