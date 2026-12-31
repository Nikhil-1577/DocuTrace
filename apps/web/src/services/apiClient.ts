import type { ApiErrorResponse, ErrorCode, ValidationFieldError } from '@docutrace/shared';

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');
const CSRF_COOKIE_NAME = 'dt_csrf';
const CSRF_HEADER_NAME = 'X-CSRF-Token';

export class ApiError extends Error {
  public readonly status: number;
  public readonly code: ErrorCode | 'NETWORK_ERROR';
  public readonly details?: ValidationFieldError[];
  public readonly requestId?: string;

  constructor(options: {
    status: number;
    code: ErrorCode | 'NETWORK_ERROR';
    message: string;
    details?: ValidationFieldError[];
    requestId?: string;
  }) {
    super(options.message);
    this.name = 'ApiError';
    this.status = options.status;
    this.code = options.code;
    this.details = options.details;
    this.requestId = options.requestId;
  }
}

let inMemoryAccessToken: string | null = null;
let refreshHandler: (() => Promise<string | null>) | null = null;
let inFlightRefresh: Promise<string | null> | null = null;

export function setAccessToken(token: string | null): void {
  inMemoryAccessToken = token;
}

export function getAccessToken(): string | null {
  return inMemoryAccessToken;
}

export function registerRefreshHandler(handler: () => Promise<string | null>): void {
  refreshHandler = handler;
}

export async function refreshAccessToken(): Promise<string | null> {
  if (!refreshHandler) return null;
  if (!inFlightRefresh) {
    inFlightRefresh = refreshHandler().finally(() => {
      inFlightRefresh = null;
    });
  }
  return inFlightRefresh;
}

export function getCookieValue(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const cookies = document.cookie.split(';');
  for (const part of cookies) {
    const trimmed = part.trim();
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) continue;
    if (trimmed.slice(0, eqIdx) === name) {
      return decodeURIComponent(trimmed.slice(eqIdx + 1));
    }
  }
  return null;
}

interface RequestOptions extends Omit<RequestInit, 'body'> {
  body?: unknown;
  skipAuth?: boolean;
  includeCsrf?: boolean;
  retryOnUnauthorized?: boolean;
}

async function parseErrorResponse(response: Response): Promise<ApiError> {
  try {
    const data = (await response.json()) as Partial<ApiErrorResponse>;
    if (data?.error?.message) {
      return new ApiError({
        status: response.status,
        code: data.error.code ?? 'INTERNAL_ERROR',
        message: data.error.message,
        details: data.error.details,
        requestId: data.error.requestId,
      });
    }
  } catch {
    // Non-JSON error body
  }
  return new ApiError({
    status: response.status,
    code: 'INTERNAL_ERROR',
    message: 'Something went wrong. Please try again.',
  });
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const {
    body,
    skipAuth = false,
    includeCsrf = false,
    retryOnUnauthorized = true,
    headers: customHeaders,
    ...rest
  } = options;

  const headers = new Headers(customHeaders);
  if (body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (!skipAuth && inMemoryAccessToken) {
    headers.set('Authorization', `Bearer ${inMemoryAccessToken}`);
  }
  if (includeCsrf) {
    const csrf = getCookieValue(CSRF_COOKIE_NAME);
    if (csrf) {
      headers.set(CSRF_HEADER_NAME, csrf);
    }
  }

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      ...rest,
      headers,
      credentials: 'include',
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError({
      status: 0,
      code: 'NETWORK_ERROR',
      message: 'Unable to reach DocuTrace servers. Check your connection and try again.',
    });
  }

  if (
    response.status === 401 &&
    !skipAuth &&
    retryOnUnauthorized &&
    refreshHandler
  ) {
    // Single-flight lock prevents concurrent 401s from racing refresh rotation.
    if (!inFlightRefresh) {
      inFlightRefresh = refreshHandler().finally(() => {
        inFlightRefresh = null;
      });
    }
    const newToken = await inFlightRefresh;
    if (newToken) {
      return apiRequest<T>(path, { ...options, retryOnUnauthorized: false });
    }
  }

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return (await response.json()) as T;
}

