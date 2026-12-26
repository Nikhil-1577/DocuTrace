import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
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
  })
  .refine(
    (data) => data.WORKER_HEARTBEAT_INTERVAL_MS < data.WORKER_LEASE_DURATION_MS,
    {
      message: 'WORKER_HEARTBEAT_INTERVAL_MS must be strictly less than WORKER_LEASE_DURATION_MS',
      path: ['WORKER_HEARTBEAT_INTERVAL_MS'],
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

