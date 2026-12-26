import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { ErrorCode } from '@docutrace/shared';
import { LocalDiskStorageProvider } from '@docutrace/shared/storage';
import type { Express } from 'express';
import jwt from 'jsonwebtoken';
import type { Db } from 'mongodb';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { CSRF_COOKIE_NAME, CSRF_HEADER_NAME, REFRESH_COOKIE_NAME } from '../src/config/cookies.js';
import { parseEnv, type Env } from '../src/config/env.js';
import { connectDatabase, disconnectDatabase } from '../src/database/client.js';
import { getSessionsCollection, getUsersCollection } from '../src/database/collections.js';
import { initializeIndexes } from '../src/database/indexes.js';
import { createLogger } from '../src/utils/logger.js';

const TEST_DB_URI =
  process.env.TEST_MONGODB_URI ?? 'mongodb://127.0.0.1:27017/docutrace_test';

function extractCookieMap(setCookieHeader: string[] | string | undefined): Map<string, string> {
  const cookies = new Map<string, string>();
  if (!setCookieHeader) return cookies;
  const list = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader];
  for (const raw of list) {
    const firstPart = raw.split(';')[0];
    if (!firstPart) continue;
    const eqIndex = firstPart.indexOf('=');
    if (eqIndex <= 0) continue;
    const name = firstPart.slice(0, eqIndex).trim();
    const value = firstPart.slice(eqIndex + 1).trim();
    cookies.set(name, value);
  }
  return cookies;
}

function cookieHeader(cookies: Map<string, string>, names?: string[]): string {
  const entries = names
    ? names.filter((n) => cookies.has(n)).map((n) => `${n}=${cookies.get(n)}`)
    : Array.from(cookies.entries()).map(([k, v]) => `${k}=${v}`);
  return entries.join('; ');
}

describe('Auth & Health API integration tests', () => {
  let db: Db;
  let app: Express;
  let env: Env;
  let tempStorageDir: string;

  beforeAll(async () => {
    // Safety guard: refuse to wipe any database that does not clearly look like a test DB.
    const parsedUrl = new URL(TEST_DB_URI);
    const dbName = parsedUrl.pathname.replace(/^\//, '');
    if (!dbName.endsWith('_test')) {
      throw new Error(`Refusing to run destructive tests against non-test DB: ${dbName}`);
    }

    tempStorageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'docutrace-auth-test-'));

    env = parseEnv({
      NODE_ENV: 'test',
      PORT: '4001',
      MONGODB_URI: TEST_DB_URI,
      JWT_ACCESS_SECRET: 'test-access-secret-key-at-least-32-characters-long',
      JWT_REFRESH_SECRET: 'test-refresh-secret-key-at-least-32-characters-long',
      ACCESS_TOKEN_TTL: '15m',
      REFRESH_TOKEN_TTL_DAYS: '7',
      WEB_ORIGIN: 'http://localhost:5173',
      STORAGE_DIR: tempStorageDir,
    });

    const silentLogger = createLogger({ silent: true });
    const storage = new LocalDiskStorageProvider({ baseDir: tempStorageDir });
    db = await connectDatabase(env.MONGODB_URI, silentLogger);
    await initializeIndexes(db, silentLogger);
    app = createApp({ db, env, logger: silentLogger, storage });
  });

  beforeEach(async () => {
    await getSessionsCollection(db).deleteMany({});
    await getUsersCollection(db).deleteMany({});
  });

  afterAll(async () => {
    await getSessionsCollection(db).deleteMany({});
    await getUsersCollection(db).deleteMany({});
    await disconnectDatabase();
    await fs.rm(tempStorageDir, { recursive: true, force: true }).catch(() => undefined);
  });

  it('GET /api/health reports connected database and timestamp', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.database).toBe('connected');
    expect(typeof res.body.timestamp).toBe('string');
    expect(res.headers['x-request-id']).toBeDefined();
    expect(res.body.mongodbUri).toBeUndefined();
  });

  it('1 & 11. registers a user, normalizes email, hashes password with Argon2id, and returns safe profile', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ email: '  Jane.Doe@Example.COM  ', password: 'StrongPassword1' });

    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({
      email: 'jane.doe@example.com',
    });
    expect(typeof res.body.user.id).toBe('string');
    expect(typeof res.body.user.createdAt).toBe('string');
    expect(typeof res.body.user.updatedAt).toBe('string');
    expect(res.body.user.passwordHash).toBeUndefined();
    expect(res.body.user.password).toBeUndefined();

    const stored = await getUsersCollection(db).findOne({ email: 'jane.doe@example.com' });
    expect(stored).not.toBeNull();
    expect(stored?.passwordHash.startsWith('$argon2id$')).toBe(true);
    expect(stored?.passwordHash).not.toContain('StrongPassword1');
  });

  it('2. rejects duplicate email registration case-insensitively', async () => {
    await request(app)
      .post('/api/auth/register')
      .send({ email: 'alex@docutrace.app', password: 'Password1' })
      .expect(201);

    const dup = await request(app)
      .post('/api/auth/register')
      .send({ email: 'ALEX@DocuTrace.app', password: 'Password2' });

    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe(ErrorCode.EMAIL_ALREADY_EXISTS);
    expect(dup.body.error.requestId).toBeDefined();
  });

  it('12. returns consistent validation errors for invalid register and login payloads', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ email: 'not-an-email', password: 'short' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(ErrorCode.VALIDATION_ERROR);
    expect(Array.isArray(res.body.error.details)).toBe(true);
    expect(res.body.error.details.length).toBeGreaterThanOrEqual(2);

    const malformed = await request(app)
      .post('/api/auth/login')
      .set('Content-Type', 'application/json')
      .send('{broken json');

    expect(malformed.status).toBe(400);
    expect(malformed.body.error.code).toBe(ErrorCode.VALIDATION_ERROR);
  });

  it('3. logs in with valid credentials, sets HttpOnly refresh cookie + CSRF cookie, and hashes refresh token in DB', async () => {
    await request(app)
      .post('/api/auth/register')
      .send({ email: 'sam@docutrace.app', password: 'Password1' })
      .expect(201);

    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email: 'SAM@docutrace.app', password: 'Password1' });

    expect(loginRes.status).toBe(200);
    expect(typeof loginRes.body.accessToken).toBe('string');
    expect(loginRes.body.expiresIn).toBe(900);
    expect(loginRes.body.user.email).toBe('sam@docutrace.app');
    expect(loginRes.body.user.passwordHash).toBeUndefined();
    expect(loginRes.body.refreshToken).toBeUndefined();

    const setCookies = loginRes.headers['set-cookie'];
    const rawCookies = Array.isArray(setCookies) ? setCookies : [String(setCookies)];
    const refreshRaw = rawCookies.find((c) => c.startsWith(`${REFRESH_COOKIE_NAME}=`));
    expect(refreshRaw).toBeDefined();
    expect(refreshRaw).toMatch(/HttpOnly/i);
    expect(refreshRaw).toMatch(/SameSite=Lax/i);

    const cookies = extractCookieMap(setCookies);
    const rawRefreshToken = cookies.get(REFRESH_COOKIE_NAME);
    expect(rawRefreshToken).toBeDefined();
    expect(cookies.get(CSRF_COOKIE_NAME)).toBeDefined();

    const sessions = await getSessionsCollection(db).find({}).toArray();
    expect(sessions).toHaveLength(1);
    expect(sessions[0]?.refreshTokenHash).not.toBe(rawRefreshToken);
    expect(sessions[0]?.refreshTokenHash).toHaveLength(64);
    expect(sessions[0]?.revokedAt).toBeNull();
  });

  it('4. rejects incorrect password and unknown email with generic invalid credentials error', async () => {
    await request(app)
      .post('/api/auth/register')
      .send({ email: 'maya@docutrace.app', password: 'Password1' })
      .expect(201);

    const wrongPass = await request(app)
      .post('/api/auth/login')
      .send({ email: 'maya@docutrace.app', password: 'WrongPassword9' });

    expect(wrongPass.status).toBe(401);
    expect(wrongPass.body.error.code).toBe(ErrorCode.INVALID_CREDENTIALS);

    const unknownUser = await request(app)
      .post('/api/auth/login')
      .send({ email: 'nobody@docutrace.app', password: 'Password1' });

    expect(unknownUser.status).toBe(401);
    expect(unknownUser.body.error.code).toBe(ErrorCode.INVALID_CREDENTIALS);
    expect(unknownUser.body.error.message).toBe(wrongPass.body.error.message);
  });

  it('5, 6 & 7. enforces access-token authentication on GET /api/auth/me', async () => {
    await request(app)
      .post('/api/auth/register')
      .send({ email: 'dev@docutrace.app', password: 'Password1' })
      .expect(201);

    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email: 'dev@docutrace.app', password: 'Password1' })
      .expect(200);

    // 7. Unauthenticated request rejected
    const missing = await request(app).get('/api/auth/me');
    expect(missing.status).toBe(401);
    expect(missing.body.error.code).toBe(ErrorCode.UNAUTHORIZED);

    // 6. Malformed / invalid token rejected
    const badToken = await request(app)
      .get('/api/auth/me')
      .set('Authorization', 'Bearer not-a-real-jwt');
    expect(badToken.status).toBe(401);
    expect(badToken.body.error.code).toBe(ErrorCode.TOKEN_INVALID);

    // 6. Expired token rejected
    const expiredJwt = jwt.sign(
      { sub: loginRes.body.user.id, email: 'dev@docutrace.app', type: 'access' },
      env.JWT_ACCESS_SECRET,
      {
        algorithm: 'HS256',
        expiresIn: -10,
        issuer: 'docutrace-api',
        audience: 'docutrace-web',
      },
    );
    const expired = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${expiredJwt}`);
    expect(expired.status).toBe(401);
    expect(expired.body.error.code).toBe(ErrorCode.TOKEN_EXPIRED);

    // 5. Valid token returns safe profile
    const me = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${loginRes.body.accessToken}`);
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe('dev@docutrace.app');
    expect(me.body.user.passwordHash).toBeUndefined();
  });

  it('8 & 9. rotates refresh token on refresh and revokes the entire session family on reuse', async () => {
    await request(app)
      .post('/api/auth/register')
      .send({ email: 'rotate@docutrace.app', password: 'Password1' })
      .expect(201);

    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email: 'rotate@docutrace.app', password: 'Password1' })
      .expect(200);

    const initialCookies = extractCookieMap(loginRes.headers['set-cookie']);
    const initialRefresh = initialCookies.get(REFRESH_COOKIE_NAME)!;
    const initialCsrf = initialCookies.get(CSRF_COOKIE_NAME)!;

    // Missing CSRF header must be rejected
    const missingCsrf = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', cookieHeader(initialCookies));
    expect(missingCsrf.status).toBe(403);
    expect(missingCsrf.body.error.code).toBe(ErrorCode.CSRF_INVALID);

    // Wrong origin must be rejected
    const badOrigin = await request(app)
      .post('/api/auth/refresh')
      .set('Origin', 'https://evil.example')
      .set('Cookie', cookieHeader(initialCookies))
      .set(CSRF_HEADER_NAME, initialCsrf);
    expect(badOrigin.status).toBe(403);
    expect(badOrigin.body.error.code).toBe(ErrorCode.FORBIDDEN_ORIGIN);

    // 8. Valid rotation succeeds and returns a new refresh token
    const refreshRes = await request(app)
      .post('/api/auth/refresh')
      .set('Origin', env.WEB_ORIGIN)
      .set('Cookie', cookieHeader(initialCookies))
      .set(CSRF_HEADER_NAME, initialCsrf);

    expect(refreshRes.status).toBe(200);
    expect(typeof refreshRes.body.accessToken).toBe('string');
    const rotatedCookies = extractCookieMap(refreshRes.headers['set-cookie']);
    const rotatedRefresh = rotatedCookies.get(REFRESH_COOKIE_NAME)!;
    const rotatedCsrf = rotatedCookies.get(CSRF_COOKIE_NAME)!;
    expect(rotatedRefresh).not.toBe(initialRefresh);

    // 9. Reusing the old refresh token is rejected AND invalidates the rotated successor too!
    const reuseCookies = new Map(rotatedCookies);
    reuseCookies.set(REFRESH_COOKIE_NAME, initialRefresh);

    const reuseRes = await request(app)
      .post('/api/auth/refresh')
      .set('Origin', env.WEB_ORIGIN)
      .set('Cookie', cookieHeader(reuseCookies))
      .set(CSRF_HEADER_NAME, rotatedCsrf);

    expect(reuseRes.status).toBe(401);
    expect(reuseRes.body.error.code).toBe(ErrorCode.REFRESH_TOKEN_REUSED);

    // Confirm the newer rotated session was also revoked by reuse detection
    const followupRes = await request(app)
      .post('/api/auth/refresh')
      .set('Origin', env.WEB_ORIGIN)
      .set('Cookie', cookieHeader(rotatedCookies))
      .set(CSRF_HEADER_NAME, rotatedCsrf);

    expect(followupRes.status).toBe(401);
  });

  it('10. revokes session on logout and prevents subsequent refresh', async () => {
    await request(app)
      .post('/api/auth/register')
      .send({ email: 'logout@docutrace.app', password: 'Password1' })
      .expect(201);

    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email: 'logout@docutrace.app', password: 'Password1' })
      .expect(200);

    const cookies = extractCookieMap(loginRes.headers['set-cookie']);
    const csrf = cookies.get(CSRF_COOKIE_NAME)!;

    const logoutRes = await request(app)
      .post('/api/auth/logout')
      .set('Origin', env.WEB_ORIGIN)
      .set('Cookie', cookieHeader(cookies))
      .set(CSRF_HEADER_NAME, csrf);

    expect(logoutRes.status).toBe(200);
    expect(logoutRes.body).toEqual({
      success: true,
      message: 'Signed out successfully.',
    });

    const refreshAfterLogout = await request(app)
      .post('/api/auth/refresh')
      .set('Origin', env.WEB_ORIGIN)
      .set('Cookie', cookieHeader(cookies))
      .set(CSRF_HEADER_NAME, csrf);

    expect(refreshAfterLogout.status).toBe(401);
  });
});

