// In-memory bearer token fallback paired with HttpOnly SameSite cookie
let memoryToken: string | null = null;

export function setMemoryToken(token: string | null): void {
  memoryToken = token;
}

export function getMemoryToken(): string | null {
  return memoryToken;
}

export class ApiError extends Error {
  status: number;
  errorCode?: string;
  data?: unknown;
  constructor(message: string, status: number, errorCode?: string, data?: unknown) {
    super(message);
    this.status = status;
    this.errorCode = errorCode;
    this.data = data;
  }
}

export async function apiFetch<T = unknown>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers || {});
  headers.set('X-Requested-With', 'CaseleafAI');
  if (memoryToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }
  const isFormData = options.body instanceof FormData;
  if (!isFormData && options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(path, {
    ...options,
    headers,
    credentials: 'include',
  });

  if (res.headers.get('content-type')?.includes('application/json')) {
    const data = (await res.json()) as Record<string, unknown>;
    if (!res.ok) {
      throw new ApiError(
        typeof data?.error === 'string' ? data.error : `Request failed (${res.status})`,
        res.status,
        typeof data?.errorCode === 'string' ? data.errorCode : undefined,
        data
      );
    }
    return data as T;
  }

  if (!res.ok) {
    throw new ApiError(`Request failed (${res.status})`, res.status);
  }
  return res as unknown as T;
}

export function isSafeHttpUrl(url: string | undefined): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}
