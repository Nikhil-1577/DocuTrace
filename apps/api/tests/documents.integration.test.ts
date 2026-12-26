import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ErrorCode } from '@docutrace/shared';
import { LocalDiskStorageProvider } from '@docutrace/shared/storage';
import type { Express } from 'express';
import { ObjectId, type Db } from 'mongodb';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { parseEnv, type Env } from '../src/config/env.js';
import { connectDatabase, disconnectDatabase } from '../src/database/client.js';
import {
  getDocumentsCollection,
  getJobsCollection,
  getSessionsCollection,
  getUsersCollection,
} from '../src/database/collections.js';
import { initializeIndexes } from '../src/database/indexes.js';
import { uploadDocument } from '../src/services/document.service.js';
import { createLogger } from '../src/utils/logger.js';

const TEST_DB_URI =
  process.env.TEST_MONGODB_URI ?? 'mongodb://127.0.0.1:27017/docutrace_test';

function createValidPdfBuffer(label = 'DocuTrace Test'): Buffer {
  return Buffer.from(
    `%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n% ${label}\n%%EOF\n`,
    'ascii',
  );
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

describe('Documents API & Storage integration tests', () => {
  let db: Db;
  let app: Express;
  let env: Env;
  let storageDir: string;
  let storage: LocalDiskStorageProvider;

  beforeAll(async () => {
    const parsedUrl = new URL(TEST_DB_URI);
    const dbName = parsedUrl.pathname.replace(/^\//, '');
    if (!dbName.endsWith('_test')) {
      throw new Error(`Refusing to run destructive tests against non-test DB: ${dbName}`);
    }

    storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'docutrace-docs-test-'));
    storage = new LocalDiskStorageProvider({ baseDir: storageDir });

    env = parseEnv({
      NODE_ENV: 'test',
      PORT: '4002',
      MONGODB_URI: TEST_DB_URI,
      JWT_ACCESS_SECRET: 'test-access-secret-key-at-least-32-characters-long',
      JWT_REFRESH_SECRET: 'test-refresh-secret-key-at-least-32-characters-long',
      ACCESS_TOKEN_TTL: '15m',
      REFRESH_TOKEN_TTL_DAYS: '7',
      WEB_ORIGIN: 'http://localhost:5173',
      STORAGE_DIR: storageDir,
      MAX_UPLOAD_SIZE_MB: '1',
      JOB_MAX_ATTEMPTS: '3',
    });

    const silentLogger = createLogger({ silent: true });
    db = await connectDatabase(env.MONGODB_URI, silentLogger);
    await initializeIndexes(db, silentLogger);
    app = createApp({ db, env, logger: silentLogger, storage });
  });

  beforeEach(async () => {
    await getJobsCollection(db).deleteMany({});
    await getDocumentsCollection(db).deleteMany({});
    await getSessionsCollection(db).deleteMany({});
    await getUsersCollection(db).deleteMany({});
  });

  afterAll(async () => {
    await getJobsCollection(db).deleteMany({});
    await getDocumentsCollection(db).deleteMany({});
    await getSessionsCollection(db).deleteMany({});
    await getUsersCollection(db).deleteMany({});
    await disconnectDatabase();
    await fs.rm(storageDir, { recursive: true, force: true }).catch(() => undefined);
  });

  it('rejects unauthenticated uploads and listing requests', async () => {
    const pdf = createValidPdfBuffer();
    const uploadRes = await request(app)
      .post('/api/documents')
      .attach('file', pdf, { filename: 'sample.pdf', contentType: 'application/pdf' });
    expect(uploadRes.status).toBe(401);

    const listRes = await request(app).get('/api/documents');
    expect(listRes.status).toBe(401);
  });

  it('rejects empty, oversized, wrong MIME type, disguised, and truncated PDFs', async () => {
    const { accessToken } = await registerAndLogin(app, 'validator@docutrace.app');

    // Empty file
    const emptyRes = await request(app)
      .post('/api/documents')
      .set('Authorization', `Bearer ${accessToken}`)
      .attach('file', Buffer.alloc(0), { filename: 'empty.pdf', contentType: 'application/pdf' });
    expect(emptyRes.status).toBe(400);
    expect(emptyRes.body.error.code).toBe(ErrorCode.FILE_EMPTY);

    // Wrong MIME type even with PDF bytes
    const wrongMimeRes = await request(app)
      .post('/api/documents')
      .set('Authorization', `Bearer ${accessToken}`)
      .attach('file', createValidPdfBuffer(), { filename: 'fake.txt', contentType: 'text/plain' });
    expect(wrongMimeRes.status).toBe(415);
    expect(wrongMimeRes.body.error.code).toBe(ErrorCode.INVALID_FILE_TYPE);

    // Disguised non-PDF with application/pdf MIME type
    const fakePdfRes = await request(app)
      .post('/api/documents')
      .set('Authorization', `Bearer ${accessToken}`)
      .attach('file', Buffer.from('MZ executable disguised as pdf'), {
        filename: 'malware.pdf',
        contentType: 'application/pdf',
      });
    expect(fakePdfRes.status).toBe(400);
    expect(fakePdfRes.body.error.code).toBe(ErrorCode.MALFORMED_PDF);

    // Truncated PDF missing %%EOF trailer
    const truncatedRes = await request(app)
      .post('/api/documents')
      .set('Authorization', `Bearer ${accessToken}`)
      .attach('file', Buffer.from('%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\n'), {
        filename: 'truncated.pdf',
        contentType: 'application/pdf',
      });
    expect(truncatedRes.status).toBe(400);
    expect(truncatedRes.body.error.code).toBe(ErrorCode.MALFORMED_PDF);

    // Oversized file (> 1 MB test limit)
    const oversized = Buffer.concat([
      Buffer.from('%PDF-1.7\n'),
      Buffer.alloc(1024 * 1024 + 512, 0x20),
      Buffer.from('\n%%EOF\n'),
    ]);
    const tooLargeRes = await request(app)
      .post('/api/documents')
      .set('Authorization', `Bearer ${accessToken}`)
      .attach('file', oversized, { filename: 'huge.pdf', contentType: 'application/pdf' });
    expect(tooLargeRes.status).toBe(413);
    expect(tooLargeRes.body.error.code).toBe(ErrorCode.FILE_TOO_LARGE);

    // Confirm nothing leaked to DB or storage
    expect(await getDocumentsCollection(db).countDocuments()).toBe(0);
    expect(await getJobsCollection(db).countDocuments()).toBe(0);
  });

  it('uploads a valid PDF, computes SHA-256, stores safely outside public root, and enqueues INGEST_PDF job', async () => {
    const { accessToken, userId } = await registerAndLogin(app, 'alice@docutrace.app');
    const pdf = createValidPdfBuffer('Alice report');
    const expectedSha256 = crypto.createHash('sha256').update(pdf).digest('hex');

    const res = await request(app)
      .post('/api/documents')
      .set('Authorization', `Bearer ${accessToken}`)
      .attach('file', pdf, {
        filename: '../../etc/passwd/Q4 Report.pdf',
        contentType: 'application/pdf',
      });

    expect(res.status).toBe(201);
    expect(res.body.document).toMatchObject({
      ownerId: userId,
      filename: 'Q4 Report.pdf',
      mimeType: 'application/pdf',
      sizeBytes: pdf.byteLength,
      sha256: expectedSha256,
      pageCount: null,
      status: 'QUEUED',
      leaseEpoch: 0,
      embeddingModel: null,
      embeddingDimensions: null,
      embeddingVersion: null,
      error: null,
    });
    // Storage key must not leak in API response
    expect(res.body.document.storageKey).toBeUndefined();
    expect(res.body.job).toMatchObject({
      documentId: res.body.document.id,
      ownerId: userId,
      type: 'INGEST_PDF',
      status: 'QUEUED',
      attempts: 0,
      maxAttempts: 3,
      leaseEpoch: 0,
    });

    const storedDoc = await getDocumentsCollection(db).findOne({
      _id: new ObjectId(res.body.document.id as string),
    });
    expect(storedDoc).not.toBeNull();
    // Storage key uses UUID, never the original filename
    expect(storedDoc!.storageKey).not.toContain('Q4 Report');
    expect(storedDoc!.storageKey).not.toContain('passwd');
    expect(await storage.exists(storedDoc!.storageKey)).toBe(true);
  });

  it('prevents path traversal inside LocalDiskStorageProvider', () => {
    expect(() => storage.resolveSafePath('../secret.pdf')).toThrow();
    expect(() => storage.resolveSafePath('user1/../../secret.pdf')).toThrow();
    expect(() => storage.resolveSafePath('/etc/passwd.pdf')).toThrow();
    expect(() => storage.resolveSafePath('user1\\file.pdf')).toThrow();
  });

  it('performs compensating cleanup if MongoDB job creation fails after storing file', async () => {
    const { userId } = await registerAndLogin(app, 'cleanup@docutrace.app');
    const pdf = createValidPdfBuffer('Cleanup test');

    const originalCollection = db.collection.bind(db);
    const spy = vi.spyOn(db, 'collection').mockImplementation((name: string, options?: unknown) => {
      if (name === 'jobs') {
        return {
          insertOne: vi.fn().mockRejectedValue(new Error('Simulated job insert failure')),
        } as unknown as ReturnType<Db['collection']>;
      }
      return originalCollection(name, options as never);
    });

    const savedKeys: string[] = [];
    const trackedStorage = {
      save: async (input: { ownerId: string; extension: string; content: Buffer | Uint8Array }) => {
        const result = await storage.save(input);
        savedKeys.push(result.storageKey);
        return result;
      },
      read: (k: string) => storage.read(k),
      exists: (k: string) => storage.exists(k),
      delete: (k: string) => storage.delete(k),
    };

    try {
      await expect(
        uploadDocument({
          db,
          storage: trackedStorage,
          ownerId: userId,
          file: {
            originalname: 'report.pdf',
            mimetype: 'application/pdf',
            buffer: pdf,
            size: pdf.byteLength,
          } as Express.Multer.File,
          maxUploadSizeBytes: 1024 * 1024,
          maxJobAttempts: 3,
        }),
      ).rejects.toThrow(/Could not enqueue/);
    } finally {
      spy.mockRestore();
    }

    expect(savedKeys).toHaveLength(1);
    expect(await storage.exists(savedKeys[0]!)).toBe(false);
    expect(await getDocumentsCollection(db).countDocuments()).toBe(0);
  });

  it('enforces partial unique index preventing multiple active INGEST_PDF jobs for one document', async () => {
    const { accessToken } = await registerAndLogin(app, 'dupjob@docutrace.app');
    const uploadRes = await request(app)
      .post('/api/documents')
      .set('Authorization', `Bearer ${accessToken}`)
      .attach('file', createValidPdfBuffer(), {
        filename: 'unique-job.pdf',
        contentType: 'application/pdf',
      })
      .expect(201);

    const docId = new ObjectId(uploadRes.body.document.id as string);
    const ownerId = new ObjectId(uploadRes.body.document.ownerId as string);
    const now = new Date();

    await expect(
      getJobsCollection(db).insertOne({
        _id: new ObjectId(),
        documentId: docId,
        ownerId,
        type: 'INGEST_PDF',
        status: 'RETRY_WAIT',
        attempts: 0,
        maxAttempts: 3,
        runAfter: now,
        lockedBy: null,
        lockedUntil: null,
        leaseEpoch: 0,
        lastError: null,
        createdAt: now,
        updatedAt: now,
      }),
    ).rejects.toThrow(/E11000/);
  });

  it('isolates documents strictly by ownerId across two different users and cleans up on delete', async () => {
    const alice = await registerAndLogin(app, 'owner.a@docutrace.app');
    const bob = await registerAndLogin(app, 'owner.b@docutrace.app');

    const aliceUpload = await request(app)
      .post('/api/documents')
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .attach('file', createValidPdfBuffer('Alice private'), {
        filename: 'alice-private.pdf',
        contentType: 'application/pdf',
      })
      .expect(201);

    const docId = aliceUpload.body.document.id as string;
    const storedDoc = await getDocumentsCollection(db).findOne({ _id: new ObjectId(docId) });
    expect(await storage.exists(storedDoc!.storageKey)).toBe(true);

    // Bob cannot see Alice's document in list, get, or delete
    const bobList = await request(app)
      .get('/api/documents')
      .set('Authorization', `Bearer ${bob.accessToken}`)
      .expect(200);
    expect(bobList.body.total).toBe(0);
    expect(bobList.body.documents).toHaveLength(0);

    const bobGet = await request(app)
      .get(`/api/documents/${docId}`)
      .set('Authorization', `Bearer ${bob.accessToken}`);
    expect(bobGet.status).toBe(404);

    const bobDelete = await request(app)
      .delete(`/api/documents/${docId}`)
      .set('Authorization', `Bearer ${bob.accessToken}`);
    expect(bobDelete.status).toBe(404);

    // Alice's document & file still intact
    expect(await storage.exists(storedDoc!.storageKey)).toBe(true);

    // Alice can retrieve and delete her document
    const aliceGet = await request(app)
      .get(`/api/documents/${docId}`)
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .expect(200);
    expect(aliceGet.body.document.id).toBe(docId);

    const aliceDelete = await request(app)
      .delete(`/api/documents/${docId}`)
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .expect(200);
    expect(aliceDelete.body.success).toBe(true);

    // Confirm file, document, and jobs are completely removed
    expect(await storage.exists(storedDoc!.storageKey)).toBe(false);
    expect(await getDocumentsCollection(db).countDocuments({ _id: new ObjectId(docId) })).toBe(0);
    expect(await getJobsCollection(db).countDocuments({ documentId: new ObjectId(docId) })).toBe(0);
  });
});

