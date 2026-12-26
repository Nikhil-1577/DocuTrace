# DocuTrace

**DocuTrace** is an intelligent document workspace designed to help users upload documents, understand their contents, ask focused questions, and receive answers grounded in exact source pages.

> **Current status: Phase 3 Complete**
> - **Phase 1**: Monorepo foundation, MongoDB-backed session authentication (Argon2id, rotating refresh tokens with reuse detection, CSRF protection), Pino structured logging, and the warm-neutral responsive UI shell.
> - **Phase 2**: Local disk storage abstraction (`@docutrace/shared/storage`), authenticated PDF upload with MIME + magic-byte + EOF validation and compensating cleanup, `documents` and `jobs` MongoDB collections (partial unique active-job index), and standalone Node.js worker (`apps/worker`) with atomic claiming, heartbeats, lease recovery, `leaseEpoch` fencing, and exponential retry backoff.
> - **Phase 3**: Page-by-page PDF text extraction (`unpdf`), deterministic token-aware page-preserving chunking, Gemini embedding provider (`@google/genai`, `gemini-embedding-2`, 768 dims), minimal `gemini-4-hydrogen` Interactions API connectivity probe, MongoDB `chunks` storage with unique `{ documentId, chunkIndex }` index, Atlas Vector Search (`$vectorSearch`) with a clearly labelled dev-only cosine similarity fallback, worker pipeline (`QUEUED → PROCESSING → INDEXING → READY`), processing/chunks/search API routes, and frontend processing metadata + extracted chunk preview + semantic search UI.
> - **Phase 4 (upcoming)**: Citation-grounded RAG answer generation using `gemini-4-hydrogen`, conversation management, and SSE streaming chat.
>
> **Important**: DocuTrace does **not** currently perform OCR on scanned/image-only PDFs (they fail cleanly with `NO_EXTRACTABLE_TEXT`), and does **not** yet include AI chat or full RAG answer generation.

---

## Architecture Overview

DocuTrace is organized as an **npm workspaces** modular monolith:

- **`packages/shared` (`@docutrace/shared`)** — Shared Zod v4 validation schemas, error codes, and TypeScript API contract types.
  - `@docutrace/shared/storage` — Node-only `LocalDiskStorageProvider` (isolated from browser bundles).
  - `@docutrace/shared/intelligence` — Node-only PDF extractor (`unpdf`), deterministic chunker, `GeminiEmbeddingProvider` (`@google/genai`), vector validator, and `probeGenerationModel` (Interactions API).
- **`apps/api` (`@docutrace/api`)** — Express 5 + TypeScript REST API using MongoDB driver v7, Argon2id, JWT access/refresh tokens, `multer` v2 memory uploads, Pino structured JSON logging, and semantic search (`$vectorSearch` / dev-only cosine fallback).
- **`apps/worker` (`@docutrace/worker`)** — Separate Node.js TypeScript worker process driving the `QUEUED → PROCESSING → INDEXING → READY` pipeline with atomic claiming, heartbeats, `leaseEpoch` fencing, idempotent chunk replacement, and capped exponential retry backoff.
- **`apps/web` (`@docutrace/web`)** — React 19 + TypeScript + Vite + Tailwind CSS v4 frontend displaying upload progress, live processing status, page/chunk counts, extracted chunk preview modal, and semantic search panel.

---

## Environment Setup

Copy `.env.example` to `.env` at the repository root and configure your values. Never commit `.env` or expose `GEMINI_API_KEY` to `apps/web`.

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `NODE_ENV` | No | `development` | `development`, `test`, or `production` |
| `PORT` | No | `4000` | API port |
| `MONGODB_URI` | Yes | — | MongoDB connection string (Atlas URI required for native `$vectorSearch`) |
| `JWT_ACCESS_SECRET` | Yes | — | Min 32 chars, distinct from refresh secret |
| `JWT_REFRESH_SECRET` | Yes | — | Min 32 chars, distinct from access secret |
| `ACCESS_TOKEN_TTL` | No | `15m` | Short-lived access token lifetime |
| `REFRESH_TOKEN_TTL_DAYS` | No | `7` | Refresh session lifetime in days |
| `WEB_ORIGIN` | Yes | — | Allowed frontend origin for CORS & CSRF checks |
| `STORAGE_DIR` | No | `./storage/documents` | Local document storage root (outside `apps/web`) |
| `MAX_UPLOAD_SIZE_MB` | No | `20` | Max PDF upload size in MB |
| `JOB_MAX_ATTEMPTS` | No | `3` | Max worker ingestion attempts |
| `GEMINI_API_KEY` | Prod / live | `""` | Google Gemini API key (backend & worker only) |
| `GEMINI_GENERATION_MODEL` | No | `gemini-4-hydrogen` | Interactions API generation model (Phase 4) |
| `GEMINI_EMBEDDING_MODEL` | No | `gemini-embedding-2` | Embedding model identifier |
| `GEMINI_EMBEDDING_DIMENSIONS` | No | `768` | Output dimensionality validated on every vector |
| `VECTOR_SEARCH_MODE` | No | `auto` | `auto`, `atlas`, or `local-dev` (prohibited in production) |
| `ATLAS_VECTOR_INDEX_NAME` | No | `chunks_embedding_idx` | Atlas Vector Search index name |
| `CHUNK_TARGET_TOKENS` | No | `1000` | Target token count per chunk |
| `CHUNK_MAX_TOKENS` | No | `1500` | Hard maximum token count per chunk |
| `CHUNK_OVERLAP_TOKENS` | No | `150` | Intra-page overlap between consecutive chunks |
| `PDF_MAX_PAGES` | No | `500` | Safety cap on PDF page count |
| `PDF_MAX_EXTRACTED_CHARS` | No | `2000000` | Safety cap on total extracted characters |

---

## MongoDB Collections & Indexes

### `chunks` (Phase 3)
- `_id`: `ObjectId`
- `documentId`: `ObjectId`
- `ownerId`: `ObjectId`
- `chunkIndex`: `number` (0-based sequential within document)
- `pageNumber`: `number` (1-based exact source page)
- `text`: `string`
- `tokenCount`: `number` (conservative estimated token count)
- `embedding`: `number[]` (validated length === `GEMINI_EMBEDDING_DIMENSIONS`, finite numbers only)
- `embeddingModel`: `string`
- `embeddingDimensions`: `number`
- `createdAt`: `Date`

Indexes:
- `chunks_document_index_unique`: `{ documentId: 1, chunkIndex: 1 }` (`unique: true`)
- `chunks_owner_doc_page_idx`: `{ ownerId: 1, documentId: 1, pageNumber: 1 }`

### `documents` additions (Phase 3)
- `chunkCount`: `number`
- `indexedAt`: `Date | null`

---

## MongoDB Atlas Vector Search Index Configuration

Create this Vector Search index on the `chunks` collection in MongoDB Atlas (named `chunks_embedding_idx` to match `ATLAS_VECTOR_INDEX_NAME`):

```json
{
  "name": "chunks_embedding_idx",
  "type": "vectorSearch",
  "definition": {
    "fields": [
      {
        "type": "vector",
        "path": "embedding",
        "numDimensions": 768,
        "similarity": "cosine"
      },
      {
        "type": "filter",
        "path": "ownerId"
      },
      {
        "type": "filter",
        "path": "documentId"
      }
    ]
  }
}
```

In local development against standalone MongoDB (`auto` or `local-dev`), DocuTrace automatically falls back to a clearly labelled **development-only cosine similarity search** (`backend: "local_dev_cosine_fallback"` with a `warning` field). In `NODE_ENV=production`, `VECTOR_SEARCH_MODE=local-dev` is rejected at startup and fallback is disabled.

---

## API Reference

All document and search routes require `Authorization: Bearer <accessToken>` and strictly scope queries by `req.auth.userId`.

### Health & Authentication (Phase 1)
- `GET /api/health`
- `POST /api/auth/register`
- `POST /api/auth/login`
- `POST /api/auth/refresh`
- `POST /api/auth/logout`
- `GET /api/auth/me`

### Documents & Processing (Phase 2 & 3)
- `POST /api/documents` — Upload PDF (`multipart/form-data`, field `file`), returns `201 { document, job }`
- `GET /api/documents` — List owned documents (`?status=&limit=&offset=`)
- `GET /api/documents/:id` — Retrieve one owned document
- `GET /api/documents/:id/processing` — Retrieve processing status, `pageCount`, `chunkCount`, `indexed`, `embeddingModel`, `error`, and `latestJob`
- `GET /api/documents/:id/chunks` — Paginated extracted chunks (`?pageNumber=&limit=&offset=`), omitting raw `embedding` arrays
- `DELETE /api/documents/:id` — Atomically deletes document, jobs, chunks, and stored PDF

### Semantic Search (Phase 3)
- `POST /api/search` — Body: `{ query, documentIds?, topK? }` (default `topK: 6`, max `25`). Returns `{ query, backend, results, topK, warning? }`. Each result contains `chunkId`, `documentId`, `filename`, `chunkIndex`, `pageNumber`, `text`, `score`, `embeddingModel`, and `embeddingDimensions`.

---

## Local Development & Testing

```bash
# Install dependencies
npm install

# Run all 3 processes in separate terminals
npm run dev:api      # http://localhost:4000
npm run dev:worker   # Background PDF extraction, chunking & indexing worker
npm run dev:web      # http://localhost:5173

# Verification
npm run typecheck
npm test             # Mocked Gemini tests; runs against *_test MongoDB databases
npm run build
npm audit --audit-level=low

# Opt-in real Gemini connectivity test (consumes API quota)
RUN_LIVE_GEMINI_TESTS=1 npm run test:worker
```

---

## Current Limitations & Phase 4 Roadmap

- **No OCR**: Scanned/image-only PDFs fail cleanly with `NO_EXTRACTABLE_TEXT`.
- **No AI chat or RAG answers yet**: Phase 3 ends at verified indexing and semantic chunk retrieval. Phase 4 will add conversation threads, grounded RAG prompt assembly using `gemini-4-hydrogen` via the Interactions API, page-level citations, and SSE streaming.
- **No local MongoDB `$vectorSearch`**: Local standalone MongoDB uses the explicitly labelled dev-only cosine fallback; Atlas is required for production vector search.
 