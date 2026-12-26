import type {
  ApiErrorResponse,
  DeleteDocumentResponse,
  DocumentListResponse,
  DocumentResponse,
  UploadDocumentResponse,
} from '@docutrace/shared';
import { ApiError, apiRequest, getAccessToken } from './apiClient';
import { authApi } from './authApi';

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');

function uploadWithXhr(
  file: File,
  token: string | null,
  onProgress?: (percent: number) => void,
): Promise<UploadDocumentResponse> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${API_BASE_URL}/api/documents`, true);
    xhr.withCredentials = true;

    if (token) {
      xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    }

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) {
        const percent = Math.min(100, Math.round((event.loaded / event.total) * 100));
        onProgress(percent);
      }
    };

    xhr.onerror = () => {
      reject(
        new ApiError({
          status: 0,
          code: 'NETWORK_ERROR',
          message: 'Unable to reach DocuTrace servers during upload. Please try again.',
        }),
      );
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText) as UploadDocumentResponse);
        } catch {
          reject(
            new ApiError({
              status: xhr.status,
              code: 'INTERNAL_ERROR',
              message: 'Received an unexpected response after upload.',
            }),
          );
        }
        return;
      }

      try {
        const data = JSON.parse(xhr.responseText) as Partial<ApiErrorResponse>;
        reject(
          new ApiError({
            status: xhr.status,
            code: data?.error?.code ?? 'INTERNAL_ERROR',
            message: data?.error?.message ?? 'Upload failed. Please try again.',
            details: data?.error?.details,
            requestId: data?.error?.requestId,
          }),
        );
      } catch {
        reject(
          new ApiError({
            status: xhr.status,
            code: 'INTERNAL_ERROR',
            message: 'Upload failed. Please try again.',
          }),
        );
      }
    };

    const formData = new FormData();
    formData.append('file', file);
    xhr.send(formData);
  });
}

export const documentsApi = {
  list(): Promise<DocumentListResponse> {
    return apiRequest<DocumentListResponse>('/api/documents', {
      method: 'GET',
    });
  },

  get(id: string): Promise<DocumentResponse> {
    return apiRequest<DocumentResponse>(`/api/documents/${encodeURIComponent(id)}`, {
      method: 'GET',
    });
  },

  delete(id: string): Promise<DeleteDocumentResponse> {
    return apiRequest<DeleteDocumentResponse>(`/api/documents/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  async upload(
    file: File,
    onProgress?: (percent: number) => void,
  ): Promise<UploadDocumentResponse> {
    try {
      return await uploadWithXhr(file, getAccessToken(), onProgress);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401 && authApi.hasCsrfCookie()) {
        // Attempt a single refresh and retry the upload once with the new token.
        const refreshed = await authApi.refresh();
        return uploadWithXhr(file, refreshed.accessToken, onProgress);
      }
      throw err;
    }
  },
};

