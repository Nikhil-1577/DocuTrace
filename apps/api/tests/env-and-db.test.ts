import { describe, expect, it } from 'vitest';
import { parseDurationToSeconds, parseEnv } from '../src/config/env.js';
import { connectDatabase, disconnectDatabase, pingDatabase } from '../src/database/client.js';
import { createLogger } from '../src/utils/logger.js';

describe('Environment validation & database lifecycle', () => {
  it('validates required env vars and rejects weak or identical JWT secrets', () => {
    expect(() =>
      parseEnv({
        NODE_ENV: 'development',
        PORT: '4000',
      }),
    ).toThrow(/Invalid environment configuration/);

    expect(() =>
      parseEnv({
        NODE_ENV: 'development',
        PORT: '4000',
        MONGODB_URI: 'mongodb://localhost:27017/docutrace',
        JWT_ACCESS_SECRET: 'short',
        JWT_REFRESH_SECRET: 'also-short',
        WEB_ORIGIN: 'http://localhost:5173',
      }),
    ).toThrow(/at least 32 characters/);

    expect(() =>
      parseEnv({
        NODE_ENV: 'development',
        PORT: '4000',
        MONGODB_URI: 'mongodb://localhost:27017/docutrace',
        JWT_ACCESS_SECRET: 'same-secret-value-with-over-32-characters-here',
        JWT_REFRESH_SECRET: 'same-secret-value-with-over-32-characters-here',
        WEB_ORIGIN: 'http://localhost:5173',
      }),
    ).toThrow(/distinct values/);

    expect(() =>
      parseEnv({
        NODE_ENV: 'production',
        PORT: '4000',
        MONGODB_URI: 'mongodb://localhost:27017/docutrace',
        JWT_ACCESS_SECRET: 'prod-access-secret-at-least-32-characters-long',
        JWT_REFRESH_SECRET: 'prod-refresh-secret-at-least-32-characters-long',
        WEB_ORIGIN: 'https://docutrace.app',
      }),
    ).toThrow(/GEMINI_API_KEY is required in production/);

    const valid = parseEnv({
      NODE_ENV: 'production',
      PORT: '4000',
      MONGODB_URI: 'mongodb://localhost:27017/docutrace',
      JWT_ACCESS_SECRET: 'prod-access-secret-at-least-32-characters-long',
      JWT_REFRESH_SECRET: 'prod-refresh-secret-at-least-32-characters-long',
      ACCESS_TOKEN_TTL: '15m',
      REFRESH_TOKEN_TTL_DAYS: '7',
      WEB_ORIGIN: 'https://docutrace.app',
      GEMINI_API_KEY: 'test-placeholder-gemini-key',
    });
    expect(valid.PORT).toBe(4000);
    expect(parseDurationToSeconds(valid.ACCESS_TOKEN_TTL)).toBe(900);
  });

  it('13. handles invalid MongoDB URI connection failure gracefully without leaking state', async () => {
    const silentLogger = createLogger({ silent: true });
    await expect(
      connectDatabase('mongodb://127.0.0.1:27019/docutrace_unreachable', silentLogger),
    ).rejects.toThrow();

    expect(await pingDatabase()).toBe(false);
    await expect(disconnectDatabase(silentLogger)).resolves.toBeUndefined();
  });
});

