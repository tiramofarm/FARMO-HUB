import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Express } from 'express';
import { createApiApp } from '../serverApp.js';

let cachedApp: Express | null = null;

function getApiApp(): Express {
  if (!cachedApp) {
    cachedApp = createApiApp({ serverlessOnly: true });
  }
  return cachedApp;
}

function safeDecodeSegment(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * Normalizes incoming Vercel serverless request URLs back to canonical `/api/<subpath>`
 * so Express routers always match regardless of whether Vercel rewrites `req.url` to
 * `/api`, `/api/index`, strips `/api`, or appends `__farmo_path`.
 */
export function normalizeVercelApiUrl(
  rawUrl: string | undefined,
  headers?: IncomingMessage['headers'],
): string {
  const inputUrl = rawUrl || '/api';
  const parsed = new URL(inputUrl, 'http://localhost');

  const pathParams = parsed.searchParams.getAll('__farmo_path').filter((v) => v.trim().length > 0);
  parsed.searchParams.delete('__farmo_path');

  let pathname = parsed.pathname || '/api';

  if (pathParams.length > 0) {
    const joined = pathParams
      .map((part) => safeDecodeSegment(part))
      .join('/')
      .replace(/^\/+/, '');
    pathname = joined ? `/api/${joined}` : '/api';
  } else if (pathname === '/api/index' || pathname === '/api/index/') {
    const origHeader =
      (typeof headers?.['x-vercel-original-url'] === 'string' && headers['x-vercel-original-url']) ||
      (typeof headers?.['x-original-url'] === 'string' && headers['x-original-url']) ||
      (typeof headers?.['x-forwarded-uri'] === 'string' && headers['x-forwarded-uri']) ||
      '';
    if (origHeader) {
      try {
        const origParsed = new URL(origHeader, 'http://localhost');
        if (origParsed.pathname.startsWith('/api')) {
          pathname = origParsed.pathname;
        }
      } catch {
        pathname = '/api';
      }
    } else {
      pathname = '/api';
    }
  } else if (pathname.startsWith('/api/index/')) {
    pathname = `/api/${pathname.slice('/api/index/'.length)}`;
  } else if (pathname === '/api' || pathname === '/api/') {
    const origHeader =
      (typeof headers?.['x-vercel-original-url'] === 'string' && headers['x-vercel-original-url']) ||
      (typeof headers?.['x-original-url'] === 'string' && headers['x-original-url']) ||
      (typeof headers?.['x-forwarded-uri'] === 'string' && headers['x-forwarded-uri']) ||
      '';
    if (origHeader) {
      try {
        const origParsed = new URL(origHeader, 'http://localhost');
        if (origParsed.pathname.startsWith('/api/') && origParsed.pathname !== '/api/') {
          pathname = origParsed.pathname;
        }
      } catch {
        // keep /api
      }
    }
  } else if (!pathname.startsWith('/api/') && pathname !== '/api') {
    const stripped = pathname.replace(/^\/+/, '');
    pathname = stripped ? `/api/${stripped}` : '/api';
  }

  const remainingQuery = parsed.searchParams.toString();
  return remainingQuery ? `${pathname}?${remainingQuery}` : pathname;
}

export default function handler(req: IncomingMessage, res: ServerResponse): void {
  try {
    req.url = normalizeVercelApiUrl(req.url, req.headers);
    const app = getApiApp();
    app(req as Parameters<Express>[0], res as Parameters<Express>[1]);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Server initialization failed.';
    console.error('[FARMO_API_INIT_ERROR]', message);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(
        JSON.stringify({
          code: 'SERVER_INIT_ERROR',
          httpStatus: 500,
          error: 'Backend API serverless gagal diinisialisasi. Periksa log Vercel Function untuk detail.',
        }),
      );
    }
  }
}
