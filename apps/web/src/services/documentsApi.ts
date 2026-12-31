import type {
  ApiErrorResponse,
  DeleteDocumentResponse,
  DocumentChunksResponse,
  DocumentListResponse,
  DocumentProcessingResponse,
  DocumentResponse,
  SemanticSearchInput,
  SemanticSearchResponse,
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

  getProcessing(id: string): Promise<DocumentProcessingResponse> {
    return apiRequest<DocumentProcessingResponse>(
      `/api/documents/${encodeURIComponent(id)}/processing`,
      { method: 'GET' },
    );
  },

  getChunks(
    id: string,
    params?: { pageNumber?: number; limit?: number; offset?: number },
  ): Promise<DocumentChunksResponse> {
    const qs = new URLSearchParams();
    if (params?.pageNumber) qs.set('pageNumber', String(params.pageNumber));
    if (params?.limit) qs.set('limit', String(params.limit));
    if (params?.offset) qs.set('offset', String(params.offset));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<DocumentChunksResponse>(
      `/api/documents/${encodeURIComponent(id)}/chunks${suffix}`,
      { method: 'GET' },
    );
  },

  search(input: SemanticSearchInput): Promise<SemanticSearchResponse> {
    return apiRequest<SemanticSearchResponse>('/api/search', {
      method: 'POST',
      body: input,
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
        const refreshed = await authApi.refresh();
        return uploadWithXhr(file, refreshed.accessToken, onProgress);
      }
      throw err;
    }
  },
};
