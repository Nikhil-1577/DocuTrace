# DocuTrace

**DocuTrace** is an intelligent document workspace designed to help users upload documents, understand their contents, ask focused questions, and receive answers grounded in exact source pages.

> **Current status: Phase 2 Complete**
> - **Phase 1**: Monorepo foundation, MongoDB-backed session authentication (Argon2id, rotating refresh tokens with reuse detection, CSRF protection), Pino structured logging, and the warm-neutral responsive UI shell.
> - **Phase 2**: Local disk storage abstraction (`@docutrace/shared/storage`), authenticated PDF upload with MIME + magic-byte + EOF validation and compensating cleanup, `documents` and `jobs` MongoDB collections (with partial unique active-job index), standalone Node.js background worker (`apps/worker`) with atomic claiming, heartbeats, lease recovery, `leaseEpoch` fencing, exponential retry backoff, and full frontend upload/listing/status/delete UI.
> - **Phase 3 (upcoming)**: PDF text extraction, page-indexed chunking, embeddings, MongoDB Atlas Vector Search, RAG conversations, citations, and streaming responses.

---

## Architecture Overview

DocuTrace is a modular monolith organized with **npm workspaces**:

- **`packages/shared` (`@docutrace/shared`)** — Shared Zod v4 validation schemas, error codes, API contract types, and the storage provider abstraction. Node-only `LocalDiskStorageProvider` is exported strictly from `@docutrace/shared/storage` so browser bundles never pull in `node:fs` or `node:path`.
- **`apps/api` (`@docutrace/api`)** — Express 5 + TypeScript REST API using MongoDB official Node.js driver v7, Argon2id, JWT access/refresh tokens, `multer` v2 memory uploads with strict PDF validation, compensating cleanup, Pino structured JSON logging, and Zod env validation.
- **`apps/worker` (`@docutrace/worker`)** — Separate Node.js TypeScript worker process polling MongoDB `jobs`, atomically claiming `QUEUED`, due `RETRY_WAIT`, and expired-lease `PROCESSING` jobs, renewing heartbeats, fencing every write with `leaseEpoch`, validating stored PDF integrity, applying exponential retry backoff, and shutting down gracefully.
- **`apps/web` (`@docutrace/web`)** — React 19 + TypeScript + Vite + Tailwind CSS v4 frontend with in-memory access tokens, single-flight refresh rotation, XMLHttpRequest upload progress bar, live auto-polling document list while jobs are active, semantic status badges, and accessible delete confirmation modal.

---

## Folder Structure

```text
docutrace/
├── package.json
├── package-lock.json
├── tsconfig.base.json
├── .gitignore                   # Ignores .env and storage/
├── .env.example
├── README.md
│
├── storage/                     # Runtime local document storage (non-public, gitignored)
│   └── documents/<ownerId>/<uuid>.pdf
│
├── packages/
│   └── shared/
│       └── src/
│           ├── errors/          # Shared ErrorCode enum & ApiErrorResponse types
│           ├── schemas/         # Auth & document Zod v4 schemas + display filename sanitizer
│           ├── storage/         # StorageProvider interface + LocalDiskStorageProvider (@docutrace/shared/storage)
│           ├── types/           # SafeUser, SafeDocument, SafeJob, API response contracts
│           └── index.ts
│
└── apps/
    ├── api/
    │   ├── src/
    │   │   ├── config/          # Zod env validation & cookie options
    │   │   ├── database/        # MongoClient singleton, collections & index initialization
    │   │   ├── middleware/      # requestId, requestLogger, validate, csrf, authenticate, upload, errorHandler
    │   │   ├── routes/          # auth.routes.ts, document.routes.ts, health.routes.ts
    │   │   ├── services/        # auth, token, session, user & document services
    │   │   ├── utils/           # logger (Pino), crypto, pdf validator, AppError
    │   │   ├── app.ts
    │   │   └── server.ts
    │   └── tests/
    │       ├── auth.integration.test.ts
    │       ├── documents.integration.test.ts
    │       └── env-and-db.test.ts
    │
    ├── worker/
    │   ├── src/
    │   │   ├── config/          # Worker Zod env validation
    │   │   ├── database/        # MongoClient singleton, frozen schemas & index verification
    │   │   ├── services/        # job.service.ts (atomic claim, lease fencing), processor.ts
    │   │   ├── utils/           # Pino worker logger
    │   │   ├── worker.ts        # DocuTraceWorker polling loop & graceful drain
    │   │   └── index.ts         # CLI entrypoint
    │   └── tests/
    │       └── worker.integration.test.ts
    │
    └── web/
        └── src/
            ├── components/ui/   # Design-system primitives
            ├── features/auth/   # AuthContext, LoginForm, RegisterForm, route guards
            ├── features/documents/ # Upload panel, status badge, delete modal, formatters
            ├── layouts/         # AuthLayout, AppLayout, AppSidebar, MobileNavigation, UserMenu
            ├── pages/           # LoginPage, RegisterPage, DashboardPage, DocumentsPage, NotFoundPage
            ├── services/        # apiClient, authApi, documentsApi
            └── styles/          # tokens.css & global.css
```

---

## Prerequisites

- **Node.js** `>= 20` (verified on Node v22)
- **npm** `>= 10`
- **MongoDB** `>= 6` running locally on `mongodb://127.0.0.1:27017` (or MongoDB Atlas)

---

## Environment Setup

Copy `.env.example` to `.env` at the repository root and replace the JWT secrets with distinct cryptographically random strings (at least 32 characters each):

```bash
cp .env.example .env
```

Generate secrets with Node:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `NODE_ENV` | No | `development` | `development`, `test`, or `production` |
| `PORT` | No | `4000` | API server port |
| `MONGODB_URI` | Yes | — | MongoDB connection string |
| `JWT_ACCESS_SECRET` | Yes | — | Access token signing secret (min 32 chars, distinct) |
| `JWT_REFRESH_SECRET` | Yes | — | Refresh token signing secret (min 32 chars, distinct) |
| `ACCESS_TOKEN_TTL` | No | `15m` | Short-lived access token lifetime (`<n><s\|m\|h\|d>`) |
| `REFRESH_TOKEN_TTL_DAYS` | No | `7` | Refresh token lifetime in days (`1`–`90`) |
| `WEB_ORIGIN` | Yes | — | Exact allowed frontend origin for CORS & CSRF Origin check |
| `STORAGE_DIR` | No | `./storage/documents` | Local directory for uploaded PDFs (must stay outside `apps/web`) |
| `MAX_UPLOAD_SIZE_MB` | No | `20` | Max PDF upload size in MB (`1`–`100`) |
| `JOB_MAX_ATTEMPTS` | No | `3` | Default max ingestion attempts per job (`1`–`10`) |
| `WORKER_POLL_INTERVAL_MS` | No | `1500` | Worker idle poll interval in ms |
| `WORKER_LEASE_DURATION_MS` | No | `30000` | Processing lease duration in ms |
| `WORKER_HEARTBEAT_INTERVAL_MS` | No | `10000` | Lease heartbeat interval in ms (must be `< leaseDuration`) |
| `WORKER_BASE_RETRY_DELAY_MS` | No | `2000` | Base exponential retry backoff delay in ms |
| `WORKER_MAX_RETRY_DELAY_MS` | No | `60000` | Maximum retry backoff cap in ms |

---

## Installation & Running Locally

```bash
# Install all workspace dependencies
npm install

# Run all 3 processes in separate terminals:
npm run dev:api      # API server     -> http://localhost:4000
npm run dev:worker   # Background worker (claims & processes INGEST_PDF jobs)
npm run dev:web      # Web frontend   -> http://localhost:5173 (proxies /api -> :4000)
```

For production:

```bash
npm run typecheck
npm run build

# Start compiled processes separately
node apps/api/dist/server.js
node apps/worker/dist/index.js
```

---

## Running Tests

Integration tests run with **Vitest 5** against isolated test databases (`docutrace_test` and `docutrace_worker_test`). Each suite aborts if the database name does not end with `_test`.

```bash
npm test          # Builds @docutrace/shared, then runs API + worker test suites
npm run test:api
npm run test:worker
```

---

## MongoDB Collections & Indexes

### `users` & `sessions` (Phase 1)
- `users`: `_id`, `email` (unique lowercase index), `passwordHash` (Argon2id), `createdAt`, `updatedAt`.
- `sessions`: `_id`, `userId`, `familyId`, `refreshTokenHash` (unique SHA-256 index), `expiresAt` (TTL index `expireAfterSeconds: 0`), `revokedAt`, `replacedBySessionId`, `createdAt`.

### `documents` (Phase 2)
- `_id`, `ownerId`, `filename` (sanitized display name only), `storageKey` (server-generated `<ownerId>/<uuid>.pdf`), `mimeType`, `sizeBytes`, `sha256`, `pageCount` (`null` until Phase 3), `status` (`QUEUED | PROCESSING | INDEXING | READY | FAILED`), `activeJobId`, `leaseEpoch`, `embeddingModel`, `embeddingDimensions`, `embeddingVersion`, `error`, `createdAt`, `updatedAt`.
- Indexes:
  - `documents_owner_created_idx`: `{ ownerId: 1, createdAt: -1 }`
  - `documents_storage_key_unique`: `{ storageKey: 1 }` (`unique: true`)

### `jobs` (Phase 2)
- `_id`, `documentId`, `ownerId`, `type` (`INGEST_PDF`), `status` (`QUEUED | PROCESSING | RETRY_WAIT | COMPLETED | FAILED`), `attempts`, `maxAttempts`, `runAfter`, `lockedBy`, `lockedUntil`, `leaseEpoch`, `lastError`, `createdAt`, `updatedAt`.
- Indexes:
  - `jobs_document_active_ingest_unique` (partial unique): `{ documentId: 1, type: 1 }` where `type: 'INGEST_PDF'` and `status ∈ ['QUEUED', 'PROCESSING', 'RETRY_WAIT']`
  - `jobs_claim_idx`: `{ status: 1, runAfter: 1, lockedUntil: 1 }`
  - `jobs_document_history_idx`: `{ documentId: 1, createdAt: -1 }`
  - `jobs_owner_idx`: `{ ownerId: 1 }`

---

## API Reference

### Health & Authentication (Phase 1)
- `GET /api/health` — API & MongoDB connectivity status
- `POST /api/auth/register` — Register account (`201`)
- `POST /api/auth/login` — Sign in, issue in-memory access token + `HttpOnly` refresh & CSRF cookies (`200`)
- `POST /api/auth/refresh` — Rotate refresh token (CSRF + Origin enforced, reuse triggers family revocation)
- `POST /api/auth/logout` — Revoke session & clear cookies (`200`)
- `GET /api/auth/me` — Authenticated user profile (`200`)

### Documents (Phase 2 — all require `Authorization: Bearer <accessToken>`)
- `POST /api/documents` — Multipart upload (`field: "file"`). Validates non-empty, size limit, `application/pdf` MIME, `%PDF-1.x`/`2.x` magic bytes, and `%%EOF` trailer. Saves via `StorageProvider`, computes SHA-256, inserts `documents` + `jobs` with compensating cleanup on failure. Returns `201 { document, job }`.
- `GET /api/documents` — Lists only documents owned by the authenticated user (`?status=&limit=&offset=`). Returns `200 { documents, total }`.
- `GET /api/documents/:id` — Returns one owned document (`404` if missing or owned by another user).
- `DELETE /api/documents/:id` — Deletes an owned document atomically, deletes associated jobs, and removes the stored PDF file. Returns `200 { success: true, id, message }`.

Note: `storageKey` is intentionally omitted from API responses so internal storage structure is never exposed.

---

## Background Worker Lifecycle

1. **Poll**: Every `WORKER_POLL_INTERVAL_MS`, runs one atomic `findOneAndUpdate` matching `QUEUED` (`runAfter <= now`), `RETRY_WAIT` (`runAfter <= now`), or expired-lease `PROCESSING` (`lockedUntil <= now`).
2. **Claim & Epoch Increment**: Atomically sets `status: 'PROCESSING'`, `lockedBy: workerId`, `lockedUntil`, and increments `leaseEpoch` and `attempts`.
3. **Document Sync**: Monotonically advances the document's `leaseEpoch` with `{ _id, ownerId, leaseEpoch: { $lt: job.leaseEpoch } }`.
4. **Heartbeat**: Periodically extends `lockedUntil` while matching `{ _id, status: 'PROCESSING', lockedBy, leaseEpoch }`. If `matchedCount === 0`, the worker marks `leaseLost = true` and stands down.
5. **Phase 2 Processing**: Verifies the document still exists (idempotent if deleted mid-flight), then validates the stored PDF exists, is non-empty, matches recorded `sizeBytes`, and starts with `%PDF-`. No text extraction occurs yet.
6. **Fenced Commit / Retry**:
   - Success updates `jobs` first (`{ _id, status: 'PROCESSING', lockedBy, leaseEpoch }`), then updates `documents` (`{ _id, ownerId, leaseEpoch }`) to `READY`.
   - Failure schedules `RETRY_WAIT` with capped exponential backoff (`base * 2^(attempts-1)`) or moves exhausted jobs and documents to `FAILED`.
   - A stale worker waking up after lease expiry fails the `leaseEpoch` filter and **cannot** overwrite a newer worker's state.
