import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { EmbeddingProvider } from '@docutrace/shared/intelligence';
import { LocalDiskStorageProvider } from '@docutrace/shared/storage';
import type { Express } from 'express';
import { ObjectId, type Db } from 'mongodb';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { parseEnv, type Env } from '../src/config/env.js';
import { connectDatabase, disconnectDatabase } from '../src/database/client.js';
import {
  getChunksCollection,
  getDocumentsCollection,
  getJobsCollection,
  getSessionsCollection,
  getUsersCollection,
} from '../src/database/collections.js';
import { initializeIndexes } from '../src/database/indexes.js';
import { createLogger } from '../src/utils/logger.js';

const TEST_DB_URI =
  process.env.TEST_MONGODB_URI ?? 'mongodb://127.0.0.1:27017/docutrace_test';

function makeVector(activeIdx: number, dims = 768): number[] {
  const vec = new Array<number>(dims).fill(0);
  vec[activeIdx] = 1;
  return vec;
}

async function registerAndLogin(
  app: Express,
  email: string,
  password = 'StrongPassword1',
): Promise<{ accessToken: string; userId: string }> {
  await request(app).post('/api/auth/register').send({ email, password }).expect(201);
  const res = await request(app).post('/api/auth/login').send({ email, password }).expect(200);
  return {
    accessToken: res.body.accessToken as string,
    userId: res.body.user.id as string,
  };
}

describe('Processing, Chunks & Semantic Search API tests (Phase 3)', () => {
  let db: Db;
  let app: Express;
  let env: Env;
  let storageDir: string;
  let storage: LocalDiskStorageProvider;

  const mockEmbedder: EmbeddingProvider = {
    model: 'gemini-embedding-2',
    dimensions: 768,
    embedDocuments: vi.fn(async () => [makeVector(0)]),
    embedQuery: vi.fn(async (q: string) =>
      q.toLowerCase().includes('retention') ? makeVector(1) : makeVector(0),
    ),
  };

  beforeAll(async () => {
    const parsedUrl = new URL(TEST_DB_URI);
    const dbName = parsedUrl.pathname.replace(/^\//, '');
    if (!dbName.endsWith('_test')) {
      throw new Error(`Refusing to run destructive tests against non-test DB: ${dbName}`);
    }

    storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'docutrace-search-test-'));
    storage = new LocalDiskStorageProvider({ baseDir: storageDir });

    env = parseEnv({
      NODE_ENV: 'test',
      PORT: '4003',
      MONGODB_URI: TEST_DB_URI,
      JWT_ACCESS_SECRET: 'test-access-secret-key-at-least-32-characters-long',
      JWT_REFRESH_SECRET: 'test-refresh-secret-key-at-least-32-characters-long',
      ACCESS_TOKEN_TTL: '15m',
      REFRESH_TOKEN_TTL_DAYS: '7',
      WEB_ORIGIN: 'http://localhost:5173',
      STORAGE_DIR: storageDir,
      VECTOR_SEARCH_MODE: 'local-dev',
    });

    const silentLogger = createLogger({ silent: true });
    db = await connectDatabase(env.MONGODB_URI, silentLogger);
    await initializeIndexes(db, silentLogger);
    app = createApp({ db, env, logger: silentLogger, storage, embeddingProvider: mockEmbedder });
  });

  beforeEach(async () => {
    await getChunksCollection(db).deleteMany({});
    await getJobsCollection(db).deleteMany({});
    await getDocumentsCollection(db).deleteMany({});
    await getSessionsCollection(db).deleteMany({});
    await getUsersCollection(db).deleteMany({});
  });

  afterAll(async () => {
    await getChunksCollection(db).deleteMany({});
    await getJobsCollection(db).deleteMany({});
    await getDocumentsCollection(db).deleteMany({});
    await getSessionsCollection(db).deleteMany({});
    await getUsersCollection(db).deleteMany({});
    await disconnectDatabase();
    await fs.rm(storageDir, { recursive: true, force: true }).catch(() => undefined);
  });

  it('serves processing info & chunks without exposing embeddings, and isolates owners', async () => {
    const alice = await registerAndLogin(app, 'alice.p3@docutrace.app');
    const bob = await registerAndLogin(app, 'bob.p3@docutrace.app');

    const pdf = Buffer.from('%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n', 'ascii');
    const upload = await request(app)
      .post('/api/documents')
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .attach('file', pdf, { filename: 'policy.pdf', contentType: 'application/pdf' })
      .expect(201);

    const docId = new ObjectId(upload.body.document.id as string);
    const aliceId = new ObjectId(alice.userId);
    const now = new Date();

    await getChunksCollection(db).insertMany([
      {
        _id: new ObjectId(),
        documentId: docId,
        ownerId: aliceId,
        chunkIndex: 0,
        pageNumber: 1,
        text: 'General introduction paragraph.',
        tokenCount: 4,
        embedding: makeVector(0),
        embeddingModel: 'gemini-embedding-2',
        embeddingDimensions: 768,
        createdAt: now,
      },
      {
        _id: new ObjectId(),
        documentId: docId,
        ownerId: aliceId,
        chunkIndex: 1,
        pageNumber: 2,
        text: 'Session retention window is seven days.',
        tokenCount: 6,
        embedding: makeVector(1),
        embeddingModel: 'gemini-embedding-2',
        embeddingDimensions: 768,
        createdAt: now,
      },
    ]);

    await getDocumentsCollection(db).updateOne(
      { _id: docId },
      {
        $set: {
          status: 'READY',
          pageCount: 2,
          chunkCount: 2,
          indexedAt: now,
          embeddingModel: 'gemini-embedding-2',
          embeddingDimensions: 768,
        },
      },
    );

    const procRes = await request(app)
      .get(`/api/documents/${docId.toHexString()}/processing`)
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .expect(200);
    expect(procRes.body.document).toMatchObject({
      status: 'READY',
      pageCount: 2,
      chunkCount: 2,
      indexed: true,
    });

    const chunksRes = await request(app)
      .get(`/api/documents/${docId.toHexString()}/chunks`)
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .expect(200);
    expect(chunksRes.body.total).toBe(2);
    expect(chunksRes.body.chunks[0].embedding).toBeUndefined();

    // Bob cannot access Alice's processing info, chunks, or search results
    await request(app)
      .get(`/api/documents/${docId.toHexString()}/processing`)
      .set('Authorization', `Bearer ${bob.accessToken}`)
      .expect(404);
    await request(app)
      .get(`/api/documents/${docId.toHexString()}/chunks`)
      .set('Authorization', `Bearer ${bob.accessToken}`)
      .expect(404);

    // Alice searches for "retention" -> chunk on page 2 ranks #1 with score 1
    const aliceSearch = await request(app)
      .post('/api/search')
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .send({ query: 'retention policy', topK: 5 })
      .expect(200);
    expect(aliceSearch.body.backend).toBe('local_dev_cosine_fallback');
    expect(aliceSearch.body.warning).toBeDefined();
    expect(aliceSearch.body.results[0]).toMatchObject({
      documentId: docId.toHexString(),
      filename: 'policy.pdf',
      pageNumber: 2,
      score: 1,
    });

    // Bob searching the same query receives zero results
    const bobSearch = await request(app)
      .post('/api/search')
      .set('Authorization', `Bearer ${bob.accessToken}`)
      .send({ query: 'retention policy', documentIds: [docId.toHexString()] })
      .expect(200);
    expect(bobSearch.body.results).toHaveLength(0);

    // Invalid query rejected
    await request(app)
      .post('/api/search')
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .send({ query: 'a' })
      .expect(400);

    // Deleting Alice's document cascades and deletes chunks
    await request(app)
      .delete(`/api/documents/${docId.toHexString()}`)
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .expect(200);
    expect(await getChunksCollection(db).countDocuments({ documentId: docId })).toBe(0);
  });
});
