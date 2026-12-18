import { auth } from '../firebase';

export class ApiRequestError extends Error {
  status: number;
  code: string;
  requestId?: string;
  details?: Record<string, unknown>;

  constructor(params: {
    message: string;
    status: number;
    code: string;
    requestId?: string;
    details?: Record<string, unknown>;
  }) {
    super(params.message);
    this.name = 'ApiRequestError';
    this.status = params.status;
    this.code = params.code;
    this.requestId = params.requestId;
    this.details = params.details;
  }
}

export function isApiBackendUnavailable(err: unknown): boolean {
  if (!(err instanceof ApiRequestError)) return false;
  if (
    err.code === 'API_ENDPOINT_UNAVAILABLE' ||
    err.code === 'SERVER_INIT_ERROR' ||
    err.code === 'SERVER_UNAVAILABLE' ||
    err.code === 'NETWORK_ERROR'
  ) {
    return true;
  }
  if (err.status === 502 || err.status === 503 || err.status === 504) {
    return true;
  }
  // If Express returned a generic non-business 404 for an unmounted /api/* route
  if (err.status === 404 && (err.code === 'NOT_FOUND' || err.code === 'HTTP_404') && !err.details?.code) {
    return true;
  }
  return false;
}

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  headers?: Record<string, string>;
  requireAuth?: boolean;
  expectBlob?: boolean;
  fallbackErrorMessage?: string;
}

export function getApiBaseUrl(): string {
  const configured =
    typeof import.meta !== 'undefined' &&
    import.meta.env &&
    typeof import.meta.env.VITE_API_BASE_URL === 'string'
      ? import.meta.env.VITE_API_BASE_URL.trim().replace(/\/+$/, '')
      : '';
  return configured;
}

function generateClientRequestId(): string {
  return `cli_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

async function getFirebaseIdToken(forceRefresh = false): Promise<string> {
  const user = auth.currentUser;
  if (!user) {
    throw new ApiRequestError({
      message: 'Sesi autentikasi tidak ditemukan. Silakan masuk kembali dengan akun Google Anda.',
      status: 401,
      code: 'AUTH_MISSING',
    });
  }
  try {
    return await user.getIdToken(forceRefresh);
  } catch {
    throw new ApiRequestError({
      message: 'Gagal memuat token sesi autentikasi. Silakan login kembali.',
      status: 401,
      code: 'AUTH_TOKEN_REFRESH_FAILED',
    });
  }
}

function buildUserFriendlyHttpError(params: {
  status: number;
  isJson: boolean;
  data: Record<string, unknown>;
  path: string;
  requestId?: string;
  fallbackErrorMessage?: string;
}): ApiRequestError {
  const { status, isJson, data, path, requestId, fallbackErrorMessage } = params;
  const serverError = typeof data.error === 'string' && data.error.trim() ? data.error.trim() : '';
  const serverCode = typeof data.code === 'string' && data.code.trim() ? data.code.trim() : '';
  const refSuffix = requestId ? ` [Ref: ${requestId}]` : '';

  if (!isJson) {
    if (status === 404) {
      return new ApiRequestError({
        message: `Endpoint API (${path}) tidak ditemukan (HTTP 404). Pastikan backend API serverless sudah aktif pada deployment ini.${refSuffix}`,
        status,
        code: 'API_ENDPOINT_UNAVAILABLE',
        requestId,
        details: data,
      });
    }
    if (status === 502 || status === 503 || status === 504) {
      return new ApiRequestError({
        message: `Server API sementara tidak dapat dijangkau (HTTP ${status}). Silakan coba lagi beberapa saat.${refSuffix}`,
        status,
        code: 'SERVER_UNAVAILABLE',
        requestId,
        details: data,
      });
    }
    return new ApiRequestError({
      message: `${fallbackErrorMessage || 'Server mengembalikan respons yang tidak valid'} (HTTP ${status}).${refSuffix}`,
      status,
      code: 'INVALID_SERVER_RESPONSE',
      requestId,
      details: data,
    });
  }

  if (serverError) {
    const includeRef = status >= 500 || status === 403 || status === 404;
    return new ApiRequestError({
      message: includeRef && requestId && !serverError.includes(requestId)
        ? `${serverError}${refSuffix}`
        : serverError,
      status,
      code: serverCode || `HTTP_${status}`,
      requestId,
      details: data,
    });
  }

  if (status === 401) {
    return new ApiRequestError({
      message: `Sesi login Anda telah berakhir (HTTP 401). Silakan masuk kembali.${refSuffix}`,
      status,
      code: serverCode || 'AUTH_EXPIRED',
      requestId,
      details: data,
    });
  }
  if (status === 403) {
    return new ApiRequestError({
      message: `Akses ditolak (HTTP 403). Periksa role akun Anda dan status aktif tenant.${refSuffix}`,
      status,
      code: serverCode || 'PERMISSION_DENIED',
      requestId,
      details: data,
    });
  }
  if (status === 404) {
    return new ApiRequestError({
      message: `Data atau endpoint tidak ditemukan (HTTP 404).${refSuffix}`,
      status,
      code: serverCode || 'NOT_FOUND',
      requestId,
      details: data,
    });
  }
  if (status === 409) {
    return new ApiRequestError({
      message: `Terjadi konflik data atau relasi aktif (HTTP 409).${refSuffix}`,
      status,
      code: serverCode || 'CONFLICT',
      requestId,
      details: data,
    });
  }
  if (status === 429) {
    return new ApiRequestError({
      message: `Permintaan melebihi batas kuota sementara (HTTP 429). Silakan tunggu sebentar lalu coba lagi.${refSuffix}`,
      status,
      code: serverCode || 'RATE_LIMITED',
      requestId,
      details: data,
    });
  }

  return new ApiRequestError({
    message: `${fallbackErrorMessage || 'Permintaan ke server gagal'} (HTTP ${status}).${refSuffix}`,
    status,
    code: serverCode || `HTTP_${status}`,
    requestId,
    details: data,
  });
}

export async function apiRequest<T = Record<string, unknown>>(
  path: string,
  options: ApiRequestOptions = {},
): Promise<T> {
  const {
    method = 'POST',
    body,
    headers: extraHeaders = {},
    requireAuth = true,
    expectBlob = false,
    fallbackErrorMessage,
  } = options;

  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const url = `${getApiBaseUrl()}${normalizedPath}`;
  const clientRequestId = generateClientRequestId();

  const executeAttempt = async (forceTokenRefresh: boolean): Promise<Response> => {
    const reqHeaders: Record<string, string> = {
      'X-Request-Id': clientRequestId,
      ...extraHeaders,
    };

    if (body !== undefined && !reqHeaders['Content-Type']) {
      reqHeaders['Content-Type'] = 'application/json';
    }

    if (requireAuth) {
      const token = await getFirebaseIdToken(forceTokenRefresh);
      reqHeaders.Authorization = `Bearer ${token}`;
    }

    try {
      return await fetch(url, {
        method,
        headers: reqHeaders,
        body: body !== undefined ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
      });
    } catch (networkErr) {
      throw new ApiRequestError({
        message: `Gagal terhubung ke server API. Periksa koneksi internet Anda lalu coba lagi. [Ref: ${clientRequestId}]`,
        status: 0,
        code: 'NETWORK_ERROR',
        requestId: clientRequestId,
        details: { cause: networkErr instanceof Error ? networkErr.message : String(networkErr) },
      });
    }
  };

  let resp = await executeAttempt(false);

  // Automatic 1x retry with force-refreshed Firebase ID token if token just expired
  if (resp.status === 401 && requireAuth && auth.currentUser) {
    resp = await executeAttempt(true);
  }

  const responseRequestId = resp.headers.get('X-Request-Id') || clientRequestId;
  const contentType = (resp.headers.get('Content-Type') || '').toLowerCase();
  const looksJson = contentType.includes('application/json');

  if (!resp.ok) {
    let parsed: Record<string, unknown> = {};
    let isJson = false;
    try {
      const rawText = await resp.text();
      if (rawText.trim().startsWith('{') || rawText.trim().startsWith('[') || looksJson) {
        parsed = JSON.parse(rawText) as Record<string, unknown>;
        isJson = typeof parsed === 'object' && parsed !== null;
      }
    } catch {
      isJson = false;
    }

    const effectiveReqId =
      typeof parsed.requestId === 'string' && parsed.requestId ? parsed.requestId : responseRequestId;

    throw buildUserFriendlyHttpError({
      status: resp.status,
      isJson,
      data: parsed,
      path: normalizedPath,
      requestId: effectiveReqId,
      fallbackErrorMessage,
    });
  }

  if (expectBlob) {
    return (await resp.blob()) as unknown as T;
  }

  try {
    const rawText = await resp.text();
    if (!rawText.trim()) {
      return {} as T;
    }
    return JSON.parse(rawText) as T;
  } catch {
    throw new ApiRequestError({
      message: `Server API (${normalizedPath}) mengembalikan format non-JSON yang tidak valid. [Ref: ${responseRequestId}]`,
      status: resp.status,
      code: 'INVALID_JSON_RESPONSE',
      requestId: responseRequestId,
    });
  }
}
