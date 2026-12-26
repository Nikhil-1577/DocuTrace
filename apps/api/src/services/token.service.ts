import crypto from 'node:crypto';
import { ErrorCode } from '@docutrace/shared';
import jwt, { type SignOptions } from 'jsonwebtoken';
import { parseDurationToSeconds, type Env } from '../config/env.js';
import { AppError } from '../utils/errors.js';

export interface AccessTokenPayload {
  sub: string;
  email: string;
  type: 'access';
}

export interface RefreshTokenPayload {
  sub: string;
  sid: string;
  fid: string;
  jti: string;
  type: 'refresh';
}

const JWT_ISSUER = 'docutrace-api';
const ACCESS_AUDIENCE = 'docutrace-web';
const REFRESH_AUDIENCE = 'docutrace-auth';

export function signAccessToken(
  user: { id: string; email: string },
  env: Env,
): { token: string; expiresIn: number } {
  const expiresIn = parseDurationToSeconds(env.ACCESS_TOKEN_TTL);
  const options: SignOptions = {
    algorithm: 'HS256',
    expiresIn,
    issuer: JWT_ISSUER,
    audience: ACCESS_AUDIENCE,
    jwtid: crypto.randomUUID(),
  };
  const payload: AccessTokenPayload = {
    sub: user.id,
    email: user.email,
    type: 'access',
  };
  const token = jwt.sign(payload, env.JWT_ACCESS_SECRET, options);
  return { token, expiresIn };
}

export function verifyAccessToken(token: string, env: Env): AccessTokenPayload {
  try {
    const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET, {
      algorithms: ['HS256'],
      issuer: JWT_ISSUER,
      audience: ACCESS_AUDIENCE,
    });
    if (
      typeof decoded !== 'object' ||
      decoded === null ||
      decoded.type !== 'access' ||
      typeof decoded.sub !== 'string' ||
      typeof decoded.email !== 'string'
    ) {
      throw new AppError({
        statusCode: 401,
        code: ErrorCode.TOKEN_INVALID,
        message: 'Invalid access token.',
      });
    }
    return {
      sub: decoded.sub,
      email: decoded.email,
      type: 'access',
    };
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }
    if (err instanceof jwt.TokenExpiredError) {
      throw new AppError({
        statusCode: 401,
        code: ErrorCode.TOKEN_EXPIRED,
        message: 'Access token has expired.',
      });
    }
    throw new AppError({
      statusCode: 401,
      code: ErrorCode.TOKEN_INVALID,
      message: 'Invalid access token.',
    });
  }
}

export function signRefreshToken(
  params: { userId: string; sessionId: string; familyId: string },
  env: Env,
): { token: string; expiresAt: Date } {
  const expiresInSeconds = env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60;
  const expiresAt = new Date(Date.now() + expiresInSeconds * 1000);
  const jti = crypto.randomUUID();
  const payload: RefreshTokenPayload = {
    sub: params.userId,
    sid: params.sessionId,
    fid: params.familyId,
    jti,
    type: 'refresh',
  };
  const token = jwt.sign(payload, env.JWT_REFRESH_SECRET, {
    algorithm: 'HS256',
    expiresIn: expiresInSeconds,
    issuer: JWT_ISSUER,
    audience: REFRESH_AUDIENCE,
  });
  return { token, expiresAt };
}

export function verifyRefreshToken(token: string, env: Env): RefreshTokenPayload {
  try {
    const decoded = jwt.verify(token, env.JWT_REFRESH_SECRET, {
      algorithms: ['HS256'],
      issuer: JWT_ISSUER,
      audience: REFRESH_AUDIENCE,
    });
    if (
      typeof decoded !== 'object' ||
      decoded === null ||
      decoded.type !== 'refresh' ||
      typeof decoded.sub !== 'string' ||
      typeof decoded.sid !== 'string' ||
      typeof decoded.fid !== 'string' ||
      typeof decoded.jti !== 'string'
    ) {
      throw new AppError({
        statusCode: 401,
        code: ErrorCode.REFRESH_TOKEN_INVALID,
        message: 'Invalid refresh token.',
      });
    }
    return {
      sub: decoded.sub,
      sid: decoded.sid,
      fid: decoded.fid,
      jti: decoded.jti,
      type: 'refresh',
    };
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }
    throw new AppError({
      statusCode: 401,
      code: ErrorCode.REFRESH_TOKEN_INVALID,
      message: 'Session expired or invalid. Please sign in again.',
    });
  }
}

