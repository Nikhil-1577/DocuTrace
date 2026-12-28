import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { RagSseEvent } from '@docutrace/shared';
import {
  GenerationProviderError,
  type EmbeddingProvider,
  type GenerationProvider,
} from '@docutrace/shared/intelligence';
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
  getRagAnswersCollection,
  getSessionsCollection,
  getUsersCollection,
} from '../src/database/collections.js';
import { initializeIndexes } from '../src/database/indexes.js';
import { streamRagAnswer } from '../src/services/rag.service.js';
import { createLogger } from '../src/utils/logger.js';

const TEST_DB_URI =
  process.env.TEST_MONGODB_URI ?? 'mongodb://127.0.0.1:27017/docutrace_test';

function makeVector(activeIdx: number, dims = 768): number[] {
  const vec = new Array<number>(dims).fill(0);
  vec[activeIdx] = 1;
  return vec;
}

function parseSseBody(raw: string): Array<{ event: string; data: unknown }> {
  const frames: Array<{ event: string; data: unknown }> = [];
  for (const block of raw.split('\n\n')) {
    const trimmed = block.trim();
    if (!trimmed) continue;
    let event = '';
    let dataRaw = '';
    for (const line of trimmed.split('\n')) {
      if (line.startsWith('event: ')) event = line.slice(7).trim();
      if (line.startsWith('data: ')) dataRaw = line.slice(6).trim();
    }
    if (event) {
      frames.push({ event, data: dataRaw ? JSON.parse(dataRaw) : null });
    }
  }
  return frames;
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

describe('RAG API & SSE streaming integration tests (Phase 4)', () => {
  let db: Db;
  let env: Env;
  let storageDir: string;
  let storage: LocalDiskStorageProvider;
  const silentLogger = createLogger({ silent: true });

  const mockEmbedder: EmbeddingProvider = {
    model: 'gemini-embedding-2',
    dimensions: 768,
    embedDocuments: vi.fn(async () => [makeVector(0)]),
    embedQuery: vi.fn(async (q: string) =>
      q.toLowerCase().includes('unrelated') ? makeVector(50) : makeVector(1),
    ),
  };

  function makeApp(generationProvider: GenerationProvider | null): Express {
    return createApp({
      db,
      env,
      logger: silentLogger,
      storage,
      embeddingProvider: mockEmbedder,
      generationProvider,
    });
  }

  async function seedUserWithDoc(app: Express, email: string, text: string, pageNumber = 3) {
    const user = await registerAndLogin(app, email);
    const pdf = Buffer.from('%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n', 'ascii');
    const upload = await request(app)
      .post('/api/documents')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .attach('file', pdf, { filename: 'guide.pdf', contentType: 'application/pdf' })
      .expect(201);

    const docId = new ObjectId(upload.body.document.id as string);
    const ownerId = new ObjectId(user.userId);
    const now = new Date();

    await getChunksCollection(db).insertOne({
      _id: new ObjectId(),
      documentId: docId,
      ownerId,
      chunkIndex: 0,
      pageNumber,
      text,
      tokenCount: 10,
      embedding: makeVector(1),
      embeddingModel: 'gemini-embedding-2',
      embeddingDimensions: 768,
      createdAt: now,
    });

    await getDocumentsCollection(db).updateOne(
      { _id: docId },
      { $set: { status: 'READY', pageCount: pageNumber, chunkCount: 1, indexedAt: now } },
    );

    return { ...user, docId };
  }

  beforeAll(async () => {
    const parsedUrl = new URL(TEST_DB_URI);
    const dbName = parsedUrl.pathname.replace(/^\//, '');
    if (!dbName.endsWith('_test')) {
      throw new Error(`Refusing to run destructive tests against non-test DB: ${dbName}`);
    }

    storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'docutrace-rag-test-'));
    storage = new LocalDiskStorageProvider({ baseDir: storageDir });
    env = parseEnv({
      NODE_ENV: 'test',
      PORT: '4004',
      MONGODB_URI: TEST_DB_URI,
      JWT_ACCESS_SECRET: 'test-access-secret-key-at-least-32-characters-long',
      JWT_REFRESH_SECRET: 'test-refresh-secret-key-at-least-32-characters-long',
      ACCESS_TOKEN_TTL: '15m',
      REFRESH_TOKEN_TTL_DAYS: '7',
      WEB_ORIGIN: 'http://localhost:5173',
      STORAGE_DIR: storageDir,
      VECTOR_SEARCH_MODE: 'local-dev',
    });

    db = await connectDatabase(env.MONGODB_URI, silentLogger);
    await initializeIndexes(db, silentLogger);
  });

  beforeEach(async () => {
    await getRagAnswersCollection(db).deleteMany({});
    await getChunksCollection(db).deleteMany({});
    await getJobsCollection(db).deleteMany({});
    await getDocumentsCollection(db).deleteMany({});
    await getSessionsCollection(db).deleteMany({});
    await getUsersCollection(db).deleteMany({});
  });

  afterAll(async () => {
    await getRagAnswersCollection(db).deleteMany({});
    await getChunksCollection(db).deleteMany({});
    await getJobsCollection(db).deleteMany({});
    await getDocumentsCollection(db).deleteMany({});
    await getSessionsCollection(db).deleteMany({});
    await getUsersCollection(db).deleteMany({});
    await disconnectDatabase();
    await fs.rm(storageDir, { recursive: true, force: true }).catch(() => undefined);
  });

  it('answers a question with validated citations, persists sources, and enforces owner isolation', async () => {
    const gen: GenerationProvider = {
      model: 'gemini-4-hydrogen',
      generate: vi.fn().mockResolvedValue('Sessions expire after 7 days [1]. Invalid ref [99].'),
      generateStream: vi.fn(),
    };
    const app = makeApp(gen);
    const alice = await seedUserWithDoc(app, 'rag.alice@docutrace.app', 'Sessions expire after 7 days.', 4);
    const bob = await seedUserWithDoc(app, 'rag.bob@docutrace.app', 'Bob secret data.', 9);

    const res = await request(app)
      .post('/api/rag/query')
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .send({ question: 'When do sessions expire?', documentIds: [alice.docId.toHexString()] })
      .expect(200);

    expect(res.body.answer).toBe('Sessions expire after 7 days [1]. Invalid ref.');
    expect(res.body.insufficientEvidence).toBe(false);
    expect(res.body.citations).toHaveLength(1);
    expect(res.body.citations[0]).toMatchObject({
      index: 1,
      documentId: alice.docId.toHexString(),
      filename: 'guide.pdf',
      pageNumber: 4,
    });
    expect(res.body.backend).toBe('local_dev_cosine_fallback');

    // Alice can retrieve her answer sources
    const sourcesRes = await request(app)
      .get(`/api/rag/answers/${res.body.answerId}/sources`)
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .expect(200);
    expect(sourcesRes.body.citations).toHaveLength(1);

    // Bob cannot access Alice's answer sources
    await request(app)
      .get(`/api/rag/answers/${res.body.answerId}/sources`)
      .set('Authorization', `Bearer ${bob.accessToken}`)
      .expect(404);
  });

  it('handles empty retrieval cleanly without calling the generation model', async () => {
    const generate = vi.fn();
    const app = makeApp({ model: 'gemini-4-hydrogen', generate, generateStream: vi.fn() });
    const alice = await seedUserWithDoc(app, 'rag.empty@docutrace.app', 'Retention is 7 days.', 2);

    const res = await request(app)
      .post('/api/rag/query')
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .send({ question: 'Something completely unrelated' })
      .expect(200);

    expect(res.body.insufficientEvidence).toBe(true);
    expect(res.body.citations).toEqual([]);
    expect(res.body.retrievedCount).toBe(0);
    expect(generate).not.toHaveBeenCalled();
  });

  it('streams SSE events in order with multiple deltas, citations, and single done event', async () => {
    async function* fakeStream(): AsyncIterable<string> {
      yield 'Sessions expire ';
      yield 'after 7 days [1].';
    }
    const app = makeApp({
      model: 'gemini-4-hydrogen',
      generate: vi.fn(),
      generateStream: vi.fn().mockReturnValue(fakeStream()),
    });
    const alice = await seedUserWithDoc(app, 'rag.stream@docutrace.app', 'Sessions expire after 7 days.', 3);

    const res = await request(app)
      .post('/api/rag/stream')
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .send({ question: 'When do sessions expire?' })
      .expect(200);

    expect(res.headers['content-type']).toContain('text/event-stream');
    const events = parseSseBody(res.text);
    expect(events.map((e) => e.event)).toEqual(['start', 'delta', 'delta', 'citations', 'done']);

    const doneEvents = events.filter((e) => e.event === 'done' || e.event === 'error');
    expect(doneEvents).toHaveLength(1);
    const doneData = doneEvents[0]!.data as { citations: Array<{ pageNumber: number }> };
    expect(doneData.citations[0]?.pageNumber).toBe(3);
  });

  it('emits a single error event without leaking secrets if streaming fails mid-way', async () => {
    async function* failingStream(): AsyncIterable<string> {
      yield 'Partial ';
      throw new GenerationProviderError(
        'GENERATION_RATE_LIMITED',
        'Answer generation rate limit reached. Please wait a moment and retry.',
        { retryable: true, statusCode: 429 },
      );
    }
    const app = makeApp({
      model: 'gemini-4-hydrogen',
      generate: vi.fn(),
      generateStream: vi.fn().mockReturnValue(failingStream()),
    });
    const alice = await seedUserWithDoc(app, 'rag.err@docutrace.app', 'Sessions expire after 7 days.', 3);

    const res = await request(app)
      .post('/api/rag/stream')
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .send({ question: 'When do sessions expire?' })
      .expect(200);

    const events = parseSseBody(res.text);
    expect(events.map((e) => e.event)).toEqual(['start', 'delta', 'error']);
    expect(res.text).not.toContain('test-access-secret');
  });

  it('stops emitting immediately when the client disconnects (AbortSignal)', async () => {
    const app = makeApp(null);
    const alice = await seedUserWithDoc(app, 'rag.abort@docutrace.app', 'Sessions expire after 7 days.', 3);

    const controller = new AbortController();
    const emitted: RagSseEvent[] = [];

    async function* abortingStream(): AsyncIterable<string> {
      yield 'First chunk ';
      controller.abort();
      yield 'Should never be emitted';
    }

    await streamRagAnswer({
      db,
      env,
      embeddingProvider: mockEmbedder,
      generationProvider: {
        model: 'gemini-4-hydrogen',
        generate: vi.fn(),
        generateStream: vi.fn().mockReturnValue(abortingStream()),
      },
      ownerId: alice.userId,
      input: { question: 'When do sessions expire?', topK: 6, minScore: 0.15 },
      signal: controller.signal,
      emit: (evt) => {
        emitted.push(evt);
        return true;
      },
    });

    expect(emitted.map((e) => e.event)).toEqual(['start', 'delta']);
    expect(await getRagAnswersCollection(db).countDocuments()).toBe(0);
  });

  it('does not embed, generate, or persist when already aborted before retrieval', async () => {
    const app = makeApp(null);
    const alice = await seedUserWithDoc(app, 'rag.preabort@docutrace.app', 'Sessions expire after 7 days.', 3);

    const embedQuery = vi.fn();
    const generateStream = vi.fn();
    const controller = new AbortController();
    controller.abort();

    const emitted: RagSseEvent[] = [];
    await streamRagAnswer({
      db,
      env,
      embeddingProvider: {
        model: 'gemini-embedding-2',
        dimensions: 768,
        embedDocuments: vi.fn(),
        embedQuery,
      },
      generationProvider: {
        model: 'gemini-4-hydrogen',
        generate: vi.fn(),
        generateStream,
      },
      ownerId: alice.userId,
      input: { question: 'When do sessions expire?', topK: 6, minScore: 0.15 },
      signal: controller.signal,
      emit: (evt) => {
        emitted.push(evt);
        return true;
      },
    });

    expect(embedQuery).not.toHaveBeenCalled();
    expect(generateStream).not.toHaveBeenCalled();
    expect(emitted).toEqual([]);
    expect(await getRagAnswersCollection(db).countDocuments()).toBe(0);
  });
});
