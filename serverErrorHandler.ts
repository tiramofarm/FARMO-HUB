import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { FirestoreRestError } from './serverFirestoreRest.js';

export type ServerErrorCode =
  | 'AUTH_MISSING'
  | 'AUTH_INVALID_TOKEN'
  | 'AUTH_TOKEN_EXPIRED'
  | 'EMAIL_NOT_VERIFIED'
  | 'ACCOUNT_DEACTIVATED'
  | 'TENANT_INACTIVE'
  | 'PERMISSION_DENIED'
  | 'VALIDATION_ERROR'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'HAS_DEPENDENCIES'
  | 'QUOTA_EXCEEDED'
  | 'RATE_LIMITED'
  | 'DATABASE_ERROR'
  | 'DATABASE_UNAVAILABLE'
  | 'NETWORK_ERROR'
  | 'CONFIGURATION_ERROR'
  | 'INTERNAL_ERROR';

export interface RequestWithContext extends Request {
  requestId?: string;
  authUser?: { uid: string; email?: string };
}

export interface StructuredErrorLog {
  timestamp: string;
  level: 'error' | 'warn';
  module: string;
  operation: string;
  userId: string | null;
  tenantId: string | null;
  requestId: string;
  httpStatus: number;
  errorCode: ServerErrorCode | string;
  message: string;
}

const SENSITIVE_PATTERNS: Array<[RegExp, string]> = [
  [/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]'],
  [/AIza[0-9A-Za-z\-_]{20,}/g, '[REDACTED_API_KEY]'],
  [/ya29\.[0-9A-Za-z\-_]+/g, '[REDACTED_OAUTH_TOKEN]'],
  [/"(apiKey|accessToken|refreshToken|private_key|secret|password)"\s*:\s*"[^"]*"/gi, '"$1":"[REDACTED]"'],
];

export function sanitizeErrorMessage(raw: unknown, maxLen = 400): string {
  let msg = raw instanceof Error ? raw.message : String(raw ?? 'Terjadi kesalahan internal.');
  for (const [pattern, replacement] of SENSITIVE_PATTERNS) {
    msg = msg.replace(pattern, replacement);
  }
  msg = msg.replace(/\s+/g, ' ').trim();
  return msg.slice(0, maxLen) || 'Terjadi kesalahan internal.';
}

export function attachRequestId(req: RequestWithContext, res: Response, next: NextFunction): void {
  const incoming = req.headers['x-request-id'];
  const cleanIncoming =
    typeof incoming === 'string' && /^[a-zA-Z0-9_-]{4,80}$/.test(incoming.trim())
      ? incoming.trim()
      : null;
  const requestId = cleanIncoming || `req_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
  req.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);
  next();
}

export function getRequestId(req: RequestWithContext): string {
  return req.requestId || `req_${Date.now().toString(36)}`;
}

export function logServerError(entry: Omit<StructuredErrorLog, 'timestamp' | 'level'> & { level?: 'error' | 'warn' }): void {
  const payload: StructuredErrorLog = {
    timestamp: new Date().toISOString(),
    level: entry.level || (entry.httpStatus >= 500 ? 'error' : 'warn'),
    module: entry.module,
    operation: entry.operation,
    userId: entry.userId || null,
    tenantId: entry.tenantId || null,
    requestId: entry.requestId,
    httpStatus: entry.httpStatus,
    errorCode: entry.errorCode,
    message: sanitizeErrorMessage(entry.message, 500),
  };
  if (payload.level === 'error') {
    console.error('[FARMO_API_ERROR]', JSON.stringify(payload));
  } else {
    console.warn('[FARMO_API_WARN]', JSON.stringify(payload));
  }
}

export interface ClassifiedError {
  httpStatus: number;
  errorCode: ServerErrorCode;
  userMessage: string;
  sanitizedTechnicalMessage: string;
}

export function classifyServerError(err: unknown, fallbackMessage = 'Terjadi kesalahan saat memproses data.'): ClassifiedError {
  const sanitizedTech = sanitizeErrorMessage(err, 500);

  if (err instanceof FirestoreRestError) {
    const status = err.httpStatus;
    const fsStatus = (err.firestoreStatus || '').toUpperCase();

    if (status === 401 || fsStatus === 'UNAUTHENTICATED') {
      return {
        httpStatus: 401,
        errorCode: 'AUTH_TOKEN_EXPIRED',
        userMessage: 'Sesi autentikasi Anda telah berakhir atau tidak valid. Silakan muat ulang halaman atau login kembali.',
        sanitizedTechnicalMessage: sanitizedTech,
      };
    }
    if (status === 403 || fsStatus === 'PERMISSION_DENIED') {
      return {
        httpStatus: 403,
        errorCode: 'PERMISSION_DENIED',
        userMessage:
          'Izin database ditolak (PERMISSION_DENIED). Pastikan akun Anda aktif, memiliki role yang sesuai pada tenant ini, dan status tenant masih aktif.',
        sanitizedTechnicalMessage: sanitizedTech,
      };
    }
    if (status === 404 || fsStatus === 'NOT_FOUND') {
      return {
        httpStatus: 404,
        errorCode: 'NOT_FOUND',
        userMessage: 'Data atau koleksi database yang diminta tidak ditemukan.',
        sanitizedTechnicalMessage: sanitizedTech,
      };
    }
    if (status === 409 || fsStatus === 'ALREADY_EXISTS' || fsStatus === 'FAILED_PRECONDITION' || fsStatus === 'ABORTED') {
      return {
        httpStatus: 409,
        errorCode: 'CONFLICT',
        userMessage: 'Terjadi konflik data di database (data sudah ada atau baru saja diubah). Muat ulang data lalu coba lagi.',
        sanitizedTechnicalMessage: sanitizedTech,
      };
    }
    if (status === 429 || fsStatus === 'RESOURCE_EXHAUSTED') {
      return {
        httpStatus: 429,
        errorCode: 'QUOTA_EXCEEDED',
        userMessage: 'Batas kuota atau laju permintaan database tercapai. Silakan coba lagi beberapa saat lagi.',
        sanitizedTechnicalMessage: sanitizedTech,
      };
    }
    if (status === 400 || fsStatus === 'INVALID_ARGUMENT') {
      return {
        httpStatus: 400,
        errorCode: 'VALIDATION_ERROR',
        userMessage: 'Format data tidak valid untuk disimpan ke database. Periksa kembali isian formulir Anda.',
        sanitizedTechnicalMessage: sanitizedTech,
      };
    }
    if (status === 503 || status === 504 || fsStatus === 'UNAVAILABLE' || fsStatus === 'DEADLINE_EXCEEDED') {
      return {
        httpStatus: 503,
        errorCode: 'DATABASE_UNAVAILABLE',
        userMessage: 'Layanan database sedang sibuk atau tidak dapat dijangkau sementara. Silakan coba lagi.',
        sanitizedTechnicalMessage: sanitizedTech,
      };
    }
    return {
      httpStatus: 502,
      errorCode: 'DATABASE_ERROR',
      userMessage: `${fallbackMessage} (Kesalahan database HTTP ${status}).`,
      sanitizedTechnicalMessage: sanitizedTech,
    };
  }

  const lower = sanitizedTech.toLowerCase();

  if (lower.includes('permission_denied') || lower.includes('(403)')) {
    return {
      httpStatus: 403,
      errorCode: 'PERMISSION_DENIED',
      userMessage: 'Akses ditolak oleh aturan keamanan database. Periksa role dan keanggotaan tenant Anda.',
      sanitizedTechnicalMessage: sanitizedTech,
    };
  }
  if (lower.includes('unauthenticated') || lower.includes('id-token-expired') || lower.includes('(401)')) {
    return {
      httpStatus: 401,
      errorCode: 'AUTH_TOKEN_EXPIRED',
      userMessage: 'Token sesi login telah kedaluwarsa. Silakan login kembali.',
      sanitizedTechnicalMessage: sanitizedTech,
    };
  }
  if (lower.includes('already_exists') || lower.includes('failed_precondition') || lower.includes('(409)')) {
    return {
      httpStatus: 409,
      errorCode: 'CONFLICT',
      userMessage: 'Terjadi konflik data di database. Silakan muat ulang halaman dan coba kembali.',
      sanitizedTechnicalMessage: sanitizedTech,
    };
  }
  if (lower.includes('resource_exhausted') || lower.includes('quota exceeded') || lower.includes('(429)')) {
    return {
      httpStatus: 429,
      errorCode: 'QUOTA_EXCEEDED',
      userMessage: 'Kuota database harian sedang penuh. Silakan coba kembali nanti.',
      sanitizedTechnicalMessage: sanitizedTech,
    };
  }
  if (lower.includes('invalid_argument') || lower.includes('invalid firestore write') || lower.includes('(400)')) {
    return {
      httpStatus: 400,
      errorCode: 'VALIDATION_ERROR',
      userMessage: 'Struktur payload database tidak valid. Periksa data yang dikirimkan.',
      sanitizedTechnicalMessage: sanitizedTech,
    };
  }
  if (
    lower.includes('fetch failed') ||
    lower.includes('econnreset') ||
    lower.includes('etimedout') ||
    lower.includes('enotfound') ||
    lower.includes('network')
  ) {
    return {
      httpStatus: 503,
      errorCode: 'NETWORK_ERROR',
      userMessage: 'Gagal terhubung ke layanan database. Periksa koneksi server dan coba lagi.',
      sanitizedTechnicalMessage: sanitizedTech,
    };
  }

  return {
    httpStatus: 500,
    errorCode: 'INTERNAL_ERROR',
    userMessage: fallbackMessage,
    sanitizedTechnicalMessage: sanitizedTech,
  };
}

export function sendErrorResponse(
  req: RequestWithContext,
  res: Response,
  opts: {
    module: string;
    operation: string;
    tenantId?: string | null;
    err: unknown;
    fallbackMessage: string;
  },
): void {
  const requestId = getRequestId(req);
  const classified = classifyServerError(opts.err, opts.fallbackMessage);

  logServerError({
    module: opts.module,
    operation: opts.operation,
    userId: req.authUser?.uid || null,
    tenantId: opts.tenantId || null,
    requestId,
    httpStatus: classified.httpStatus,
    errorCode: classified.errorCode,
    message: classified.sanitizedTechnicalMessage,
  });

  if (res.headersSent) return;

  res.status(classified.httpStatus).json({
    error: classified.userMessage,
    code: classified.errorCode,
    httpStatus: classified.httpStatus,
    requestId,
  });
}
