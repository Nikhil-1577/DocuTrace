import type { CookieOptions } from 'express';
import type { Env } from './env.js';

export const REFRESH_COOKIE_NAME = 'dt_refresh';
export const CSRF_COOKIE_NAME = 'dt_csrf';
export const CSRF_HEADER_NAME = 'x-csrf-token';

export function getRefreshCookieOptions(env: Env): CookieOptions {
  return {
    httpOnly: true,
    secure: env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/api/auth',
    maxAge: env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
  };
}

export function getCsrfCookieOptions(env: Env): CookieOptions {
  return {
    httpOnly: false,
    secure: env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
  };
}

export function getClearRefreshCookieOptions(env: Env): CookieOptions {
  return {
    httpOnly: true,
    secure: env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/api/auth',
  };
}

export function getClearCsrfCookieOptions(env: Env): CookieOptions {
  return {
    httpOnly: false,
    secure: env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
  };
}

