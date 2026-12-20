// GitHub release builds do not include the local .env.production file.
const defaultApiBase = import.meta.env.DEV ? 'http://127.0.0.1:8000' : 'https://huayi-canvas.top';
export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL?.trim().replace(/\/+$/u, '') || defaultApiBase;

export class ApiError extends Error {
  status: number;
  detail: unknown;

  constructor(status: number, detail: unknown, message?: string) {
    super(message ?? (typeof detail === 'string' ? detail : `请求失败：${status}`));
    this.name = 'ApiError';
    this.status = status;
    this.detail = detail;
  }
}

export interface RequestOptions extends RequestInit {
  token?: string | null;
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { token, headers, body, ...requestOptions } = options;
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...requestOptions,
    headers: {
      ...(body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body,
  });

  const contentType = response.headers.get('content-type') ?? '';
  const payload = contentType.includes('application/json')
    ? await response.json().catch(() => null)
    : await response.text().catch(() => '');

  if (!response.ok) {
    throw new ApiError(response.status, payload?.detail ?? payload ?? response.statusText);
  }

  return payload as T;
}

export function jsonBody(data: unknown): string {
  return JSON.stringify(data);
}


