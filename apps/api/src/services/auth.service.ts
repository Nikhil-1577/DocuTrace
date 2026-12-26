import crypto from 'node:crypto';
import {
  ErrorCode,
  type AuthTokenResponse,
  type LoginInput,
  type RegisterInput,
  type SafeUser,
} from '@docutrace/shared';
import { ObjectId, type Db } from 'mongodb';
import type { Logger } from 'pino';
import type { Env } from '../config/env.js';
import { generateCsrfToken, hashPassword, verifyPassword } from '../utils/crypto.js';
import { AppError } from '../utils/errors.js';
import {
  createSession,
  findSessionByTokenHash,
  revokeSessionByToken,
  revokeSessionFamily,
  revokeSessionForRotation,
} from './session.service.js';
import { signAccessToken, signRefreshToken, verifyRefreshToken } from './token.service.js';
import { createUser, findUserByEmail, findUserById, toSafeUser } from './user.service.js';

// Precomputed dummy Argon2id hash to equalize timing when email does not exist.
let dummyHashPromise: Promise<string> | null = null;
function getDummyPasswordHash(): Promise<string> {
  if (!dummyHashPromise) {
    dummyHashPromise = hashPassword('docutrace-timing-equalizer-never-matches-1');
  }
  return dummyHashPromise;
}

export interface IssuedSessionResult {
  authResponse: AuthTokenResponse;
  refreshToken: string;
  csrfToken: string;
}

export async function registerUser(
  db: Db,
  input: RegisterInput,
  log?: Logger,
): Promise<SafeUser> {
  const existing = await findUserByEmail(db, input.email);
  if (existing) {
    throw new AppError({
      statusCode: 409,
      code: ErrorCode.EMAIL_ALREADY_EXISTS,
      message: 'An account with this email address already exists.',
    });
  }

  const passwordHash = await hashPassword(input.password);
  const user = await createUser(db, {
    email: input.email,
    passwordHash,
  });

  log?.info({ userId: user._id.toHexString() }, 'User account created');
  return toSafeUser(user);
}

export async function loginUser(
  db: Db,
  input: LoginInput,
  env: Env,
  log?: Logger,
): Promise<IssuedSessionResult> {
  const user = await findUserByEmail(db, input.email);
  const hashToVerify = user ? user.passwordHash : await getDummyPasswordHash();
  const valid = await verifyPassword(hashToVerify, input.password);

  if (!user || !valid) {
    throw new AppError({
      statusCode: 401,
      code: ErrorCode.INVALID_CREDENTIALS,
      message: 'Invalid email or password.',
    });
  }

  const sessionId = new ObjectId();
  const familyId = crypto.randomUUID();
  const userIdHex = user._id.toHexString();

  const { token: refreshToken, expiresAt } = signRefreshToken(
    { userId: userIdHex, sessionId: sessionId.toHexString(), familyId },
    env,
  );

  await createSession(db, {
    sessionId,
    userId: user._id,
    familyId,
    refreshToken,
    expiresAt,
  });

  const { token: accessToken, expiresIn } = signAccessToken(
    { id: userIdHex, email: user.email },
    env,
  );

  log?.info({ userId: userIdHex }, 'User signed in and session created');

  return {
    authResponse: {
      accessToken,
      expiresIn,
      user: toSafeUser(user),
    },
    refreshToken,
    csrfToken: generateCsrfToken(),
  };
}

export async function refreshSession(
  db: Db,
  refreshToken: string | undefined,
  env: Env,
  log?: Logger,
): Promise<IssuedSessionResult> {
  if (!refreshToken) {
    throw new AppError({
      statusCode: 401,
      code: ErrorCode.REFRESH_TOKEN_MISSING,
      message: 'Refresh token is missing.',
    });
  }

  const payload = verifyRefreshToken(refreshToken, env);
  const existingSession = await findSessionByTokenHash(db, refreshToken);

  if (!existingSession) {
    throw new AppError({
      statusCode: 401,
      code: ErrorCode.REFRESH_TOKEN_INVALID,
      message: 'Session expired or invalid. Please sign in again.',
    });
  }

  // Detect refresh-token reuse: revoke entire session family immediately.
  if (existingSession.revokedAt !== null) {
    const revokedCount = await revokeSessionFamily(db, existingSession.familyId);
    log?.warn(
      {
        userId: existingSession.userId.toHexString(),
        familyId: existingSession.familyId,
        revokedCount,
      },
      'Refresh token reuse detected — revoked session family',
    );
    throw new AppError({
      statusCode: 401,
      code: ErrorCode.REFRESH_TOKEN_REUSED,
      message: 'Session was revoked for security reasons. Please sign in again.',
    });
  }

  if (existingSession.expiresAt.getTime() <= Date.now()) {
    throw new AppError({
      statusCode: 401,
      code: ErrorCode.REFRESH_TOKEN_INVALID,
      message: 'Session has expired. Please sign in again.',
    });
  }

  if (existingSession.userId.toHexString() !== payload.sub) {
    await revokeSessionFamily(db, existingSession.familyId);
    throw new AppError({
      statusCode: 401,
      code: ErrorCode.REFRESH_TOKEN_INVALID,
      message: 'Session invalid. Please sign in again.',
    });
  }

  const user = await findUserById(db, payload.sub);
  if (!user) {
    await revokeSessionFamily(db, existingSession.familyId);
    throw new AppError({
      statusCode: 401,
      code: ErrorCode.REFRESH_TOKEN_INVALID,
      message: 'Account not found. Please sign in again.',
    });
  }

  const nextSessionId = new ObjectId();
  const rotated = await revokeSessionForRotation(db, {
    sessionId: existingSession._id,
    replacedBySessionId: nextSessionId,
  });

  if (!rotated) {
    // Another concurrent request already rotated this token — treat as reuse.
    await revokeSessionFamily(db, existingSession.familyId);
    log?.warn(
      { userId: existingSession.userId.toHexString(), familyId: existingSession.familyId },
      'Concurrent refresh token rotation detected — revoked session family',
    );
    throw new AppError({
      statusCode: 401,
      code: ErrorCode.REFRESH_TOKEN_REUSED,
      message: 'Session was revoked for security reasons. Please sign in again.',
    });
  }

  const userIdHex = user._id.toHexString();
  const { token: nextRefreshToken, expiresAt } = signRefreshToken(
    {
      userId: userIdHex,
      sessionId: nextSessionId.toHexString(),
      familyId: existingSession.familyId,
    },
    env,
  );

  await createSession(db, {
    sessionId: nextSessionId,
    userId: user._id,
    familyId: existingSession.familyId,
    refreshToken: nextRefreshToken,
    expiresAt,
  });

  const { token: accessToken, expiresIn } = signAccessToken(
    { id: userIdHex, email: user.email },
    env,
  );

  log?.info({ userId: userIdHex }, 'Refresh token rotated successfully');

  return {
    authResponse: {
      accessToken,
      expiresIn,
      user: toSafeUser(user),
    },
    refreshToken: nextRefreshToken,
    csrfToken: generateCsrfToken(),
  };
}

export async function logoutUser(
  db: Db,
  refreshToken: string | undefined,
  log?: Logger,
): Promise<void> {
  if (!refreshToken) {
    return;
  }
  await revokeSessionByToken(db, refreshToken);
  log?.info('User session revoked on logout');
}

export async function getAuthenticatedUserProfile(
  db: Db,
  userId: string,
): Promise<SafeUser> {
  const user = await findUserById(db, userId);
  if (!user) {
    throw new AppError({
      statusCode: 401,
      code: ErrorCode.UNAUTHORIZED,
      message: 'Authenticated account no longer exists.',
    });
  }
  return toSafeUser(user);
}

