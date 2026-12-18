import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { createApiApp } from '../serverApp.js';
import { normalizeVercelApiUrl } from '../api/index.js';
import { getServerFirebaseConfig } from '../serverConfig.js';
import {
  assertValidWriteOperation,
  decodeFirestoreDoc,
  FirestoreRestError,
  toFields,
  type FirestoreWrite,
} from '../serverFirestoreRest.js';
import { classifyServerError, sanitizeErrorMessage } from '../serverErrorHandler.js';
import {
  buildFounderWhatsAppUrl,
  computeRenewalDates,
  evaluateTenantSubscription,
  formatJakartaDate,
} from '../src/lib/subscriptionUtils.js';

interface TestResult {
  name: string;
  passed: boolean;
  detail?: string;
}

const results: TestResult[] = [];

async function runTest(name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    results.push({ name, passed: true });
    console.log(`PASS  ${name}`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    results.push({ name, passed: false, detail: msg });
    console.error(`FAIL  ${name}\n      ${msg}`);
  }
}

// In-memory Firestore REST store simulating Firestore v1 API
class InMemoryFirestore {
  docs = new Map<string, Record<string, Record<string, unknown>>>();
  forcedCommitError: { status: number; body: string } | null = null;
  projectId: string;
  databaseId: string;
  basePrefix: string;

  constructor(projectId: string, databaseId: string) {
    this.projectId = projectId;
    this.databaseId = databaseId;
    this.basePrefix = `projects/${projectId}/databases/${databaseId}/documents/`;
  }

  seed(relPath: string, data: Record<string, unknown>) {
    this.docs.set(relPath, toFields(data));
  }

  getDecoded(relPath: string): Record<string, unknown> | null {
    const fields = this.docs.get(relPath);
    if (!fields) return null;
    return decodeFirestoreDoc({ name: `${this.basePrefix}${relPath}`, fields });
  }

  listDecoded(colPath: string): Record<string, unknown>[] {
    const prefix = `${colPath}/`;
    const out: Record<string, unknown>[] = [];
    for (const [k, fields] of this.docs.entries()) {
      if (k.startsWith(prefix) && !k.slice(prefix.length).includes('/')) {
        out.push(decodeFirestoreDoc({ name: `${this.basePrefix}${k}`, fields }));
      }
    }
    return out;
  }

  handleFetch(url: string, init?: RequestInit): Response {
    const method = (init?.method || 'GET').toUpperCase();
    const parsed = new URL(url);
    const fullPath = parsed.pathname;

    // :commit
    if (method === 'POST' && fullPath.endsWith('/documents:commit')) {
      if (this.forcedCommitError) {
        const err = this.forcedCommitError;
        this.forcedCommitError = null;
        return new Response(err.body, {
          status: err.status,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      const body = JSON.parse(String(init?.body || '{}')) as { writes?: FirestoreWrite[] };
      const writes = body.writes || [];
      for (let i = 0; i < writes.length; i += 1) {
        assertValidWriteOperation(writes[i], i);
        const w = writes[i];
        if (w.delete) {
          const rel = w.delete.replace(this.basePrefix, '');
          this.docs.delete(rel);
        } else if (w.update) {
          const rel = w.update.name.replace(this.basePrefix, '');
          const existing = this.docs.get(rel);
          let nextFields: Record<string, Record<string, unknown>>;
          if (w.updateMask && existing) {
            nextFields = { ...existing };
            for (const fp of w.updateMask.fieldPaths) {
              if (fp in w.update.fields) {
                nextFields[fp] = w.update.fields[fp];
              }
            }
          } else {
            nextFields = { ...w.update.fields };
          }
          if (w.updateTransforms) {
            for (const tr of w.updateTransforms) {
              if (tr.setToServerValue === 'REQUEST_TIME') {
                nextFields[tr.fieldPath] = { timestampValue: new Date().toISOString() };
              }
            }
          }
          this.docs.set(rel, nextFields);
        }
      }
      return new Response(JSON.stringify({ writeResults: writes.map(() => ({})) }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // :runQuery
    if (method === 'POST' && fullPath.endsWith('/documents:runQuery')) {
      const body = JSON.parse(String(init?.body || '{}')) as {
        structuredQuery?: {
          from?: Array<{ collectionId: string }>;
          where?: {
            fieldFilter?: { field: { fieldPath: string }; op: string; value: Record<string, unknown> };
            compositeFilter?: {
              filters?: Array<{
                fieldFilter?: { field: { fieldPath: string }; op: string; value: Record<string, unknown> };
              }>;
            };
          };
          limit?: number;
        };
      };
      const colId = body.structuredQuery?.from?.[0]?.collectionId || '';
      const filters: Array<{ fieldPath: string; value: unknown }> = [];
      const extractVal = (v: Record<string, unknown>) =>
        'stringValue' in v
          ? v.stringValue
          : 'booleanValue' in v
            ? v.booleanValue
            : 'integerValue' in v
              ? Number(v.integerValue)
              : 'doubleValue' in v
                ? Number(v.doubleValue)
                : null;
      const where = body.structuredQuery?.where;
      if (where?.fieldFilter) {
        filters.push({
          fieldPath: where.fieldFilter.field.fieldPath,
          value: extractVal(where.fieldFilter.value),
        });
      }
      if (where?.compositeFilter?.filters) {
        for (const f of where.compositeFilter.filters) {
          if (f.fieldFilter) {
            filters.push({
              fieldPath: f.fieldFilter.field.fieldPath,
              value: extractVal(f.fieldFilter.value),
            });
          }
        }
      }
      const prefix = `${colId}/`;
      const matched: Array<{ document: { name: string; fields: Record<string, Record<string, unknown>> } }> = [];
      for (const [k, fields] of this.docs.entries()) {
        if (!k.startsWith(prefix) || k.slice(prefix.length).includes('/')) continue;
        const decoded = decodeFirestoreDoc({ name: `${this.basePrefix}${k}`, fields });
        const ok = filters.every((f) => decoded[f.fieldPath] === f.value);
        if (ok) {
          matched.push({ document: { name: `${this.basePrefix}${k}`, fields } });
        }
      }
      const lim = body.structuredQuery?.limit ?? matched.length;
      return new Response(JSON.stringify(matched.slice(0, lim)), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // Extract relative path after /documents/
    const marker = '/documents/';
    const idx = fullPath.indexOf(marker);
    if (idx === -1) {
      return new Response(JSON.stringify({ error: { status: 'NOT_FOUND', message: 'Bad path' } }), { status: 404 });
    }
    const relPath = decodeURIComponent(fullPath.slice(idx + marker.length));
    const segments = relPath.split('/').filter(Boolean);

    // Odd segment count => collection LIST
    if (method === 'GET' && segments.length % 2 === 1) {
      const prefix = `${relPath}/`;
      const documents: Array<{ name: string; fields: Record<string, Record<string, unknown>> }> = [];
      for (const [k, fields] of this.docs.entries()) {
        if (k.startsWith(prefix) && !k.slice(prefix.length).includes('/')) {
          documents.push({ name: `${this.basePrefix}${k}`, fields });
        }
      }
      return new Response(JSON.stringify({ documents }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // Even segment count => document GET
    if (method === 'GET' && segments.length % 2 === 0) {
      const fields = this.docs.get(relPath);
      if (!fields) {
        return new Response(JSON.stringify({ error: { status: 'NOT_FOUND', message: `Doc ${relPath} not found` } }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ name: `${this.basePrefix}${relPath}`, fields }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    return new Response(JSON.stringify({ error: { status: 'UNIMPLEMENTED', message: `${method} ${relPath}` } }), {
      status: 501,
    });
  }
}

async function main() {
  const fbCfg = getServerFirebaseConfig();
  const mockFs = new InMemoryFirestore(fbCfg.projectId, fbCfg.firestoreDatabaseId);

  // Seed test tenants, memberships, and platform users
  mockFs.seed('tenants/tenant_alpha', {
    tenantId: 'tenant_alpha',
    name: 'Alpha Mushroom Farm',
    status: 'active',
    planId: 'plan_enterprise',
    ownerUid: 'uid_admin_a',
  });
  mockFs.seed('tenants/tenant_beta', {
    tenantId: 'tenant_beta',
    name: 'Beta Mushroom Farm',
    status: 'active',
    planId: 'plan_starter',
    ownerUid: 'uid_admin_b',
  });
  mockFs.seed('tenants/tenant_inactive', {
    tenantId: 'tenant_inactive',
    name: 'Inactive Farm',
    status: 'inactive',
    planId: 'plan_starter',
    ownerUid: 'uid_admin_a',
  });

  mockFs.seed('tenant_memberships/tenant_alpha_uid_admin_a', {
    tenantId: 'tenant_alpha',
    uid: 'uid_admin_a',
    email: 'admin@alpha.test',
    role: 'tenant_super_admin',
    status: 'active',
  });
  mockFs.seed('tenant_memberships/tenant_alpha_uid_subadmin_a', {
    tenantId: 'tenant_alpha',
    uid: 'uid_subadmin_a',
    email: 'subadmin@alpha.test',
    role: 'admin',
    status: 'active',
  });
  mockFs.seed('tenant_memberships/tenant_beta_uid_admin_b', {
    tenantId: 'tenant_beta',
    uid: 'uid_admin_b',
    email: 'admin@beta.test',
    role: 'tenant_super_admin',
    status: 'active',
  });
  mockFs.seed('tenant_memberships/tenant_alpha_uid_anggota_a', {
    tenantId: 'tenant_alpha',
    uid: 'uid_anggota_a',
    email: 'anggota@alpha.test',
    role: 'anggota',
    status: 'active',
  });
  mockFs.seed('tenant_memberships/tenant_alpha_uid_investor_a', {
    tenantId: 'tenant_alpha',
    uid: 'uid_investor_a',
    email: 'investor@alpha.test',
    role: 'investor',
    status: 'active',
  });
  mockFs.seed('tenant_memberships/tenant_inactive_uid_admin_a', {
    tenantId: 'tenant_inactive',
    uid: 'uid_admin_a',
    email: 'admin@alpha.test',
    role: 'tenant_super_admin',
    status: 'active',
  });
  mockFs.seed('platform_users/uid_deactivated', {
    uid: 'uid_deactivated',
    email: 'revoked@alpha.test',
    platformRole: 'none',
    active: false,
    deleted: false,
  });
  mockFs.seed('platform_users/uid_founder', {
    uid: 'uid_founder',
    email: 'tiramofarm@gmail.com',
    displayName: 'Primary Founder',
    platformRole: 'founder',
    active: true,
    deleted: false,
  });

  // Intercept ONLY Firestore REST API calls; allow local HTTP test server calls
  const realFetch = globalThis.fetch.bind(globalThis);
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.startsWith('https://firestore.googleapis.com/')) {
      return mockFs.handleFetch(url, init);
    }
    return realFetch(input, init);
  }) as typeof fetch;

  const tokenDirectory: Record<string, DecodedIdToken> = {
    tok_founder: { uid: 'uid_founder', email: 'tiramofarm@gmail.com', email_verified: true } as DecodedIdToken,
    tok_admin_a: { uid: 'uid_admin_a', email: 'admin@alpha.test', email_verified: true } as DecodedIdToken,
    tok_subadmin_a: { uid: 'uid_subadmin_a', email: 'subadmin@alpha.test', email_verified: true } as DecodedIdToken,
    tok_admin_b: { uid: 'uid_admin_b', email: 'admin@beta.test', email_verified: true } as DecodedIdToken,
    tok_anggota_a: { uid: 'uid_anggota_a', email: 'anggota@alpha.test', email_verified: true } as DecodedIdToken,
    tok_investor_a: { uid: 'uid_investor_a', email: 'investor@alpha.test', email_verified: true } as DecodedIdToken,
    tok_deactivated: { uid: 'uid_deactivated', email: 'revoked@alpha.test', email_verified: true } as DecodedIdToken,
    tok_cimalaka: { uid: 'uid_cimalaka', email: 'nirmala.architect01@gmail.com', email_verified: true } as DecodedIdToken,
    tok_new_farm: { uid: 'uid_new_farm', email: 'owner@jamursubur.test', name: 'Budi Petani', email_verified: true } as unknown as DecodedIdToken,
  };

  const app = createApiApp({
    verifyIdToken: async (token: string) => {
      if (token === 'tok_expired') {
        const e = new Error('Firebase ID token has expired.') as Error & { code?: string };
        e.code = 'auth/id-token-expired';
        throw e;
      }
      const user = tokenDirectory[token];
      if (!user) throw new Error('Invalid token');
      return user;
    },
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  const apiCall = async (
    route: string,
    opts: { method?: string; token?: string; body?: unknown; origin?: string } = {},
  ) => {
    const headers: Record<string, string> = {};
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
    if (opts.origin) headers.Origin = opts.origin;
    const resp = await realFetch(`${baseUrl}${route}`, {
      method: opts.method || 'POST',
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    const text = await resp.text();
    let json: Record<string, unknown> = {};
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      // non-JSON
    }
    return { status: resp.status, headers: resp.headers, json, text };
  };

  try {
    // 1. Vercel configuration, URL normalization & Firebase config checks
    await runTest('1. Vercel deployment configuration, URL rewrite normalization & Firebase config', async () => {
      const vercelRaw = fs.readFileSync(path.resolve(process.cwd(), 'vercel.json'), 'utf-8');
      const vercelCfg = JSON.parse(vercelRaw) as {
        rewrites?: Array<{ source: string; destination: string }>;
        functions?: Record<string, { includeFiles?: string }>;
      };
      assert.ok(
        vercelCfg.rewrites?.some(
          (r) =>
            r.source === '/api/(.*)' &&
            (r.destination === '/api/index?__farmo_path=$1' || r.destination === '/api?__farmo_path=$1'),
        ),
        'vercel.json must rewrite /api/(.*) to /api/index?__farmo_path=$1',
      );
      assert.ok(
        vercelCfg.rewrites?.some((r) => r.source.includes('(?!api') && r.destination === '/index.html'),
        'vercel.json must exclude /api from SPA fallback',
      );
      assert.equal(
        vercelCfg.functions?.['api/index.ts']?.includeFiles,
        'firebase-applet-config.json',
        'vercel.json must bundle firebase-applet-config.json',
      );
      assert.ok(fbCfg.projectId.length > 0, 'projectId must be resolved');
      assert.ok(fbCfg.firestoreDatabaseId.length > 0, 'firestoreDatabaseId must be resolved');

      // Unit-test Vercel serverless URL normalization across all rewrite variants
      assert.equal(
        normalizeVercelApiUrl('/api?__farmo_path=accounting/transactions/commit'),
        '/api/accounting/transactions/commit',
      );
      assert.equal(
        normalizeVercelApiUrl('/api?__farmo_path=accounting%2Ftransactions%2Fcommit&dryRun=1'),
        '/api/accounting/transactions/commit?dryRun=1',
      );
      assert.equal(
        normalizeVercelApiUrl('/api/accounting/transactions/commit?__farmo_path=accounting/transactions/commit&x=2'),
        '/api/accounting/transactions/commit?x=2',
      );
      assert.equal(
        normalizeVercelApiUrl('/accounting/transactions/commit'),
        '/api/accounting/transactions/commit',
      );
      assert.equal(
        normalizeVercelApiUrl('/api/index/crud/delete'),
        '/api/crud/delete',
      );
      assert.equal(
        normalizeVercelApiUrl('/api/index', { 'x-vercel-original-url': '/api/accounting/transactions/commit' }),
        '/api/accounting/transactions/commit',
      );

      // End-to-end HTTP test simulating Vercel's rewritten request into api/index.ts handler
      const serverlessApp = createApiApp({
        serverlessOnly: true,
        verifyIdToken: async (token: string) => {
          const user = tokenDirectory[token];
          if (!user) throw new Error('Invalid token');
          return user;
        },
      });
      const serverlessHttp = http.createServer((req, res) => {
        req.url = normalizeVercelApiUrl(req.url, req.headers);
        serverlessApp(req as Parameters<typeof serverlessApp>[0], res as Parameters<typeof serverlessApp>[1]);
      });
      await new Promise<void>((resolve) => serverlessHttp.listen(0, '127.0.0.1', resolve));
      const svPort = (serverlessHttp.address() as AddressInfo).port;
      try {
        const svHealth = await realFetch(`http://127.0.0.1:${svPort}/api?__farmo_path=health`);
        assert.equal(svHealth.status, 200);
        const svHealthJson = (await svHealth.json()) as { status?: string };
        assert.equal(svHealthJson.status, 'ok');

        // Rewritten POST /api/accounting/transactions/commit must reach accounting router (401 without token, NEVER 404)
        const svCommitNoAuth = await realFetch(
          `http://127.0.0.1:${svPort}/api?__farmo_path=accounting/transactions/commit`,
          { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' },
        );
        assert.equal(svCommitNoAuth.status, 401);
        const svCommitNoAuthJson = (await svCommitNoAuth.json()) as { code?: string };
        assert.equal(svCommitNoAuthJson.code, 'AUTH_MISSING');

        // Stripped-prefix POST /accounting/transactions/commit must also reach accounting router
        const svCommitStripped = await realFetch(
          `http://127.0.0.1:${svPort}/accounting/transactions/commit`,
          { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' },
        );
        assert.equal(svCommitStripped.status, 401);

        // Unknown route in serverless mode must return JSON 404, never HTML
        const svUnknown = await realFetch(`http://127.0.0.1:${svPort}/api?__farmo_path=nonexistent/route`);
        assert.equal(svUnknown.status, 404);
        assert.ok((svUnknown.headers.get('content-type') || '').includes('application/json'));
        const svUnknownJson = (await svUnknown.json()) as { code?: string };
        assert.equal(svUnknownJson.code, 'NOT_FOUND');
      } finally {
        await new Promise<void>((resolve) => serverlessHttp.close(() => resolve()));
      }
    });

    // 2. Health, JSON 404, CORS
    await runTest('2. Health check, JSON 404 fallback, and strict same-origin CORS', async () => {
      const h = await apiCall('/api/health', { method: 'GET' });
      assert.equal(h.status, 200);
      assert.equal(h.json.status, 'ok');
      assert.equal(h.json.firebaseProjectConfigured, true);
      assert.ok(h.headers.get('x-request-id'));

      const notFound = await apiCall('/api/unknown/endpoint', { method: 'GET' });
      assert.equal(notFound.status, 404);
      assert.equal(notFound.json.code, 'NOT_FOUND');
      assert.ok(notFound.json.requestId);

      const preflight = await apiCall('/api/crud/save', {
        method: 'OPTIONS',
        origin: `http://127.0.0.1:${port}`,
      });
      assert.equal(preflight.status, 204);
      assert.equal(preflight.headers.get('access-control-allow-origin'), `http://127.0.0.1:${port}`);

      const untrustedOrigin = await apiCall('/api/crud/save', {
        method: 'OPTIONS',
        origin: 'https://evil-attacker.example.com',
      });
      assert.equal(untrustedOrigin.headers.get('access-control-allow-origin'), null);
    });

    // 3. Authentication & Logout / Expired / Deactivated Account Enforcement
    await runTest('3. Auth enforcement (missing, invalid, expired token & deactivated account)', async () => {
      const noAuth = await apiCall('/api/crud/save', { body: { tenantId: 'tenant_alpha', collection: 'customers', payload: {} } });
      assert.equal(noAuth.status, 401);
      assert.equal(noAuth.json.code, 'AUTH_MISSING');

      const badAuth = await apiCall('/api/crud/save', {
        token: 'tok_invalid',
        body: { tenantId: 'tenant_alpha', collection: 'customers', payload: {} },
      });
      assert.equal(badAuth.status, 401);
      assert.equal(badAuth.json.code, 'AUTH_INVALID_TOKEN');

      const expAuth = await apiCall('/api/crud/save', {
        token: 'tok_expired',
        body: { tenantId: 'tenant_alpha', collection: 'customers', payload: {} },
      });
      assert.equal(expAuth.status, 401);
      assert.equal(expAuth.json.code, 'AUTH_TOKEN_EXPIRED');

      const revoked = await apiCall('/api/crud/save', {
        token: 'tok_deactivated',
        body: { tenantId: 'tenant_alpha', collection: 'customers', payload: {} },
      });
      assert.equal(revoked.status, 403);
      assert.equal(revoked.json.code, 'ACCOUNT_DEACTIVATED');
    });

    // 4. Full CRUD: CREATE -> READ -> UPDATE (field preservation) -> DEACTIVATE -> ACTIVATE -> DELETE
    let createdCustomerId = '';
    await runTest('4. CREATE customer persists to Firestore + creates audit log', async () => {
      const res = await apiCall('/api/crud/save', {
        token: 'tok_admin_a',
        body: {
          tenantId: 'tenant_alpha',
          collection: 'customers',
          payload: {
            name: 'CV Jamur Nusantara',
            phone: '081234567890',
            address: 'Bandung Barat',
            segment: 'active',
          },
        },
      });
      assert.equal(res.status, 200);
      assert.equal(res.json.success, true);
      assert.equal(res.json.mode, 'create');
      createdCustomerId = String(res.json.docId);
      assert.ok(createdCustomerId.length > 0);

      // Simulate READ / reload persistence directly from Firestore store
      const persisted = mockFs.getDecoded(`tenants/tenant_alpha/customers/${createdCustomerId}`);
      assert.ok(persisted);
      assert.equal(persisted.name, 'CV Jamur Nusantara');
      assert.equal(persisted.phone, '081234567890');
      assert.equal(persisted.active, true);
      assert.equal(persisted.tenantId, 'tenant_alpha');
      assert.ok(persisted.createdAt);
      assert.ok(persisted.updatedAt);

      const audits = mockFs.listDecoded('tenants/tenant_alpha/audit_logs');
      assert.ok(audits.some((a) => a.action === 'CREATE_RECORD' && a.module === 'CRUD (customers)'));
    });

    await runTest('5. UPDATE customer persists changes and preserves untouched fields', async () => {
      const res = await apiCall('/api/crud/save', {
        token: 'tok_admin_a',
        body: {
          tenantId: 'tenant_alpha',
          collection: 'customers',
          docId: createdCustomerId,
          payload: {
            name: 'CV Jamur Nusantara Tbk',
            phone: '081234567890',
            address: 'Lembang, Bandung Barat',
          },
        },
      });
      assert.equal(res.status, 200);
      assert.equal(res.json.mode, 'edit');

      const persisted = mockFs.getDecoded(`tenants/tenant_alpha/customers/${createdCustomerId}`);
      assert.ok(persisted);
      assert.equal(persisted.name, 'CV Jamur Nusantara Tbk');
      assert.equal(persisted.address, 'Lembang, Bandung Barat');
      assert.equal(persisted.createdBy, 'uid_admin_a');
      assert.ok(persisted.createdAt);
    });

    await runTest('6. DEACTIVATE & ACTIVATE customer via /api/crud/toggle-status', async () => {
      const deact = await apiCall('/api/crud/toggle-status', {
        token: 'tok_admin_a',
        body: {
          tenantId: 'tenant_alpha',
          collection: 'customers',
          docId: createdCustomerId,
          active: false,
        },
      });
      assert.equal(deact.status, 200);
      assert.equal(deact.json.active, false);
      assert.equal(mockFs.getDecoded(`tenants/tenant_alpha/customers/${createdCustomerId}`)?.active, false);

      const act = await apiCall('/api/crud/toggle-status', {
        token: 'tok_admin_a',
        body: {
          tenantId: 'tenant_alpha',
          collection: 'customers',
          docId: createdCustomerId,
          active: true,
        },
      });
      assert.equal(act.status, 200);
      assert.equal(act.json.active, true);
      assert.equal(mockFs.getDecoded(`tenants/tenant_alpha/customers/${createdCustomerId}`)?.active, true);
    });

    await runTest('7. DELETE dependency protection (409) -> soft deactivate -> hard delete unreferenced', async () => {
      // Seed a sale referencing this customer
      mockFs.seed('tenants/tenant_alpha/sales/sale_ref_1', {
        tenantId: 'tenant_alpha',
        customerId: createdCustomerId,
        customerName: 'CV Jamur Nusantara Tbk',
        total: 150000,
      });

      const blocked = await apiCall('/api/crud/delete', {
        token: 'tok_admin_a',
        body: {
          tenantId: 'tenant_alpha',
          collection: 'customers',
          docId: createdCustomerId,
          mode: 'hard',
        },
      });
      assert.equal(blocked.status, 409);
      assert.equal(blocked.json.code, 'HAS_DEPENDENCIES');
      assert.equal(blocked.json.canSoftDeactivate, true);
      // Record MUST still exist
      assert.ok(mockFs.getDecoded(`tenants/tenant_alpha/customers/${createdCustomerId}`));

      // Soft deactivate works
      const soft = await apiCall('/api/crud/delete', {
        token: 'tok_admin_a',
        body: {
          tenantId: 'tenant_alpha',
          collection: 'customers',
          docId: createdCustomerId,
          mode: 'soft',
        },
      });
      assert.equal(soft.status, 200);
      assert.equal(mockFs.getDecoded(`tenants/tenant_alpha/customers/${createdCustomerId}`)?.active, false);

      // Remove reference and verify hard delete removes document cleanly
      mockFs.docs.delete('tenants/tenant_alpha/sales/sale_ref_1');
      const hard = await apiCall('/api/crud/delete', {
        token: 'tok_admin_a',
        body: {
          tenantId: 'tenant_alpha',
          collection: 'customers',
          docId: createdCustomerId,
          mode: 'hard',
        },
      });
      assert.equal(hard.status, 200);
      assert.equal(mockFs.getDecoded(`tenants/tenant_alpha/customers/${createdCustomerId}`), null);
    });

    // 8. Master Data Jenis Transaksi CRUD + Safe Archive
    await runTest('8. Master Data Jenis Transaksi CRUD + safe archive when used in historical transactions', async () => {
      const createMd = await apiCall('/api/master-data/upsert', {
        token: 'tok_admin_a',
        body: {
          tenantId: 'tenant_alpha',
          entityType: 'jenis_transaksi',
          payload: {
            code: 'HIB',
            name: 'Hibah Alat Pertanian',
            description: 'Bantuan alat hibah koperasi',
            txKind: 'capital_in',
            group: 'Modal',
            debitAccount: '1501 - Aset Tetap & Kumbung',
            creditAccount: '3101 - Modal Disetor',
            active: true,
          },
        },
      });
      assert.equal(createMd.status, 200);
      const mdDocId = String(createMd.json.docId);
      assert.ok(mdDocId);

      // Seed historical transaction using this tx type
      mockFs.seed('tenants/tenant_alpha/transactions/tx_hist_1', {
        tenantId: 'tenant_alpha',
        txTypeId: mdDocId,
        txTypeCode: 'HIB',
        amount: 5000000,
      });

      const delMd = await apiCall('/api/master-data/delete', {
        token: 'tok_admin_a',
        body: {
          tenantId: 'tenant_alpha',
          entityType: 'jenis_transaksi',
          docId: mdDocId,
        },
      });
      assert.equal(delMd.status, 200);
      assert.equal(delMd.json.archived, true);
      assert.equal(delMd.json.refCount, 1);

      const archivedDoc = mockFs.getDecoded(`tenants/tenant_alpha/master_items/${mdDocId}`);
      assert.equal(archivedDoc?.active, false);
      const meta = JSON.parse(String(archivedDoc?.meta || '{}')) as Record<string, unknown>;
      assert.equal(meta.archived, true);
      // Historical transaction untouched
      assert.ok(mockFs.getDecoded('tenants/tenant_alpha/transactions/tx_hist_1'));
    });

    // 9. RBAC & Multi-Tenant Isolation
    await runTest('9. RBAC enforcement & strict multi-tenant isolation', async () => {
      // Create a task as admin first
      const taskCreate = await apiCall('/api/crud/save', {
        token: 'tok_admin_a',
        body: {
          tenantId: 'tenant_alpha',
          collection: 'tasks',
          payload: { title: 'Sterilisasi Kumbung 1' },
        },
      });
      assert.equal(taskCreate.status, 200);
      const taskId = String(taskCreate.json.docId);

      // anggota CANNOT delete
      const anggotaDel = await apiCall('/api/crud/delete', {
        token: 'tok_anggota_a',
        body: { tenantId: 'tenant_alpha', collection: 'tasks', docId: taskId },
      });
      assert.equal(anggotaDel.status, 403);

      // investor CANNOT create
      const investorCreate = await apiCall('/api/crud/save', {
        token: 'tok_investor_a',
        body: { tenantId: 'tenant_alpha', collection: 'tasks', payload: { title: 'Unauthorized' } },
      });
      assert.equal(investorCreate.status, 403);

      // Cross-tenant isolation: admin of tenant_alpha CANNOT mutate tenant_beta
      const crossTenant = await apiCall('/api/crud/save', {
        token: 'tok_admin_a',
        body: { tenantId: 'tenant_beta', collection: 'tasks', payload: { title: 'Cross Tenant Attack' } },
      });
      assert.equal(crossTenant.status, 403);

      // Inactive tenant blocked
      const inactiveTenant = await apiCall('/api/crud/save', {
        token: 'tok_admin_a',
        body: { tenantId: 'tenant_inactive', collection: 'tasks', payload: { title: 'Inactive Tenant Write' } },
      });
      assert.equal(inactiveTenant.status, 403);
      assert.equal(inactiveTenant.json.code, 'TENANT_INACTIVE');
    });

    // 10. Error Classification & Secret Sanitization
    await runTest('10. Error classification (403/429/503) & secret sanitization', async () => {
      mockFs.forcedCommitError = {
        status: 403,
        body: JSON.stringify({
          error: {
            status: 'PERMISSION_DENIED',
            message: 'Missing or insufficient permissions with Bearer eyJhbGciOiJSUzI1NiJ9.secret and AIzaSyD8uNOgYsZGUVzKZhXFZE0_dWnG9jKHttY',
          },
        }),
      };

      const errResp = await apiCall('/api/crud/save', {
        token: 'tok_admin_a',
        body: { tenantId: 'tenant_alpha', collection: 'tasks', payload: { title: 'Should Fail 403' } },
      });
      assert.equal(errResp.status, 403);
      assert.equal(errResp.json.code, 'PERMISSION_DENIED');
      assert.ok(errResp.json.requestId);
      assert.ok(!errResp.text.includes('eyJhbGci'), 'Must never leak Bearer token');
      assert.ok(!errResp.text.includes('AIzaSy'), 'Must never leak API key');

      const sanitized = sanitizeErrorMessage('Error with Bearer abc.def.ghi and AIzaSyFakeKey12345678901234567890');
      assert.ok(!sanitized.includes('abc.def.ghi'));
      assert.ok(!sanitized.includes('AIzaSyFakeKey'));

      const quotaErr = classifyServerError(
        new FirestoreRestError({
          operation: 'COMMIT',
          resourcePath: 'documents:commit',
          httpStatus: 429,
          rawBody: JSON.stringify({ error: { status: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded' } }),
        }),
      );
      assert.equal(quotaErr.httpStatus, 429);
      assert.equal(quotaErr.errorCode, 'QUOTA_EXCEEDED');

      const dbDownErr = classifyServerError(
        new FirestoreRestError({
          operation: 'COMMIT',
          resourcePath: 'documents:commit',
          httpStatus: 503,
          rawBody: JSON.stringify({ error: { status: 'UNAVAILABLE', message: 'Backend unavailable' } }),
        }),
      );
      assert.equal(dbDownErr.httpStatus, 503);
      assert.equal(dbDownErr.errorCode, 'DATABASE_UNAVAILABLE');
    });

    // 11. Local Snapshot Export (.zip & .json), Inspect Validation & Local Restore (Merge + Exact-State Replace)
    let savedAlphaZipBase64 = '';
    await runTest('11. Local snapshot export (.zip & .json), cross-tenant rejection, and local restore (merge & exact-state replace)', async () => {
      // Seed realistic records across tenant_alpha and an isolated record in tenant_beta
      mockFs.seed('tenants/tenant_alpha/master_items/seed_sentinel', {
        tenantId: 'tenant_alpha',
        type: 'system',
        name: 'System Seed Sentinel',
        active: true,
      });
      mockFs.seed('tenants/tenant_alpha/master_items/tenant_branding', {
        tenantId: 'tenant_alpha',
        type: 'branding',
        name: 'Alpha Branding',
        active: true,
      });
      mockFs.seed('tenants/tenant_alpha/customers/cust_orig_1', {
        tenantId: 'tenant_alpha',
        name: 'Toko Jamur Asli',
        active: true,
      });
      mockFs.seed('tenants/tenant_alpha/transactions/tx_orig_1', {
        tenantId: 'tenant_alpha',
        description: 'Penjualan Panen Pagi',
        amount: 250000,
      });
      mockFs.seed('tenants/tenant_beta/transactions/tx_beta_safe', {
        tenantId: 'tenant_beta',
        description: 'Data Tenant Beta Harus Aman',
        amount: 999000,
      });

      // Export encrypted .zip snapshot
      const zipResp = await realFetch(`${baseUrl}/api/backup/snapshot-export`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer tok_admin_a',
        },
        body: JSON.stringify({ tenantId: 'tenant_alpha', format: 'zip' }),
      });
      assert.equal(zipResp.status, 200);
      assert.ok((zipResp.headers.get('content-type') || '').includes('application/zip'));
      const zipBuf = Buffer.from(await zipResp.arrayBuffer());
      assert.ok(zipBuf.length > 100);
      assert.equal(zipBuf[0], 0x50);
      assert.equal(zipBuf[1], 0x4b);
      savedAlphaZipBase64 = zipBuf.toString('base64');

      // Export .json snapshot and verify checksum tamper detection
      const jsonResp = await apiCall('/api/backup/snapshot-export', {
        token: 'tok_admin_a',
        body: { tenantId: 'tenant_alpha', format: 'json' },
      });
      assert.equal(jsonResp.status, 200);
      assert.ok(jsonResp.json.manifest);
      assert.ok(jsonResp.json.snapshot);

      // Tamper JSON snapshot and verify /local/inspect rejects checksum mismatch
      const tamperedObj = JSON.parse(jsonResp.text) as { manifest: Record<string, unknown>; snapshot: Record<string, unknown> };
      (tamperedObj.snapshot.tenantProfile as Record<string, unknown>).name = 'HACKED';
      const tamperedInspect = await apiCall('/api/backup/local/inspect', {
        token: 'tok_admin_a',
        body: {
          tenantId: 'tenant_alpha',
          fileName: 'tampered.json',
          fileBase64: Buffer.from(JSON.stringify(tamperedObj), 'utf8').toString('base64'),
        },
      });
      assert.equal(tamperedInspect.status, 400);

      // Cross-tenant isolation: tenant_beta admin CANNOT inspect tenant_alpha's zip backup
      const crossInspect = await apiCall('/api/backup/local/inspect', {
        token: 'tok_admin_b',
        body: {
          tenantId: 'tenant_beta',
          fileName: 'alpha.zip',
          fileBase64: savedAlphaZipBase64,
        },
      });
      assert.equal(crossInspect.status, 400);

      // Valid inspect on tenant_alpha succeeds
      const okInspect = await apiCall('/api/backup/local/inspect', {
        token: 'tok_admin_a',
        body: {
          tenantId: 'tenant_alpha',
          fileName: 'alpha.zip',
          fileBase64: savedAlphaZipBase64,
        },
      });
      assert.equal(okInspect.status, 200);
      assert.equal(okInspect.json.valid, true);
      assert.equal(okInspect.json.sourceFormat, 'encrypted_zip');

      // Mutate live DB after snapshot: delete tx_orig_1 & add tx_extra_after_backup
      mockFs.docs.delete('tenants/tenant_alpha/transactions/tx_orig_1');
      mockFs.seed('tenants/tenant_alpha/transactions/tx_extra_after_backup', {
        tenantId: 'tenant_alpha',
        description: 'Transaksi Ekstra Setelah Backup',
        amount: 10000,
      });

      // Local restore with MERGE restores tx_orig_1 AND keeps tx_extra_after_backup
      const mergeRestore = await apiCall('/api/backup/local/restore', {
        token: 'tok_admin_a',
        body: {
          tenantId: 'tenant_alpha',
          fileName: 'alpha.zip',
          fileBase64: savedAlphaZipBase64,
          mode: 'full',
          strategy: 'merge',
          selectedModules: [],
          confirmPhrase: '',
        },
      });
      assert.equal(mergeRestore.status, 200);
      assert.equal(mergeRestore.json.success, true);
      assert.equal(mergeRestore.json.removedCount, 0);
      assert.ok(mockFs.getDecoded('tenants/tenant_alpha/transactions/tx_orig_1'));
      assert.ok(mockFs.getDecoded('tenants/tenant_alpha/transactions/tx_extra_after_backup'));

      // Exact-state REPLACE requires confirmPhrase === 'PULIHKAN tenant_alpha'
      const missingPhrase = await apiCall('/api/backup/local/restore', {
        token: 'tok_admin_a',
        body: {
          tenantId: 'tenant_alpha',
          fileName: 'alpha.zip',
          fileBase64: savedAlphaZipBase64,
          mode: 'full',
          strategy: 'replace',
          selectedModules: [],
          confirmPhrase: 'SALAH',
        },
      });
      assert.equal(missingPhrase.status, 400);

      // Exact-state REPLACE with valid phrase removes tx_extra_after_backup and preserves protected docs
      const replaceRestore = await apiCall('/api/backup/local/restore', {
        token: 'tok_admin_a',
        body: {
          tenantId: 'tenant_alpha',
          fileName: 'alpha.zip',
          fileBase64: savedAlphaZipBase64,
          mode: 'full',
          strategy: 'replace',
          selectedModules: [],
          confirmPhrase: 'PULIHKAN tenant_alpha',
        },
      });
      assert.equal(replaceRestore.status, 200);
      assert.equal(replaceRestore.json.success, true);
      assert.ok(Number(replaceRestore.json.removedCount) >= 1);
      assert.ok(mockFs.getDecoded('tenants/tenant_alpha/transactions/tx_orig_1'));
      assert.equal(mockFs.getDecoded('tenants/tenant_alpha/transactions/tx_extra_after_backup'), null);
      assert.ok(mockFs.getDecoded('tenants/tenant_alpha/master_items/seed_sentinel'));
      assert.ok(mockFs.getDecoded('tenants/tenant_alpha/master_items/tenant_branding'));
    });

    // 12. Comprehensive Reset Preview, RBAC Guards, Operational Reset & Factory Reset with 9 Standard Jenis Transaksi
    await runTest('12. Comprehensive reset preview, RBAC guards, operational reset & factory reset with default master re-seed', async () => {
      // Preview works for both admin & super admin, accurately setting canExecuteReset
      const adminPreview = await apiCall('/api/backup/reset/preview', {
        token: 'tok_subadmin_a',
        body: { tenantId: 'tenant_alpha' },
      });
      assert.equal(adminPreview.status, 200);
      assert.equal(adminPreview.json.canExecuteReset, false);
      assert.ok(Number(adminPreview.json.totalAllRecords) >= 2);

      // Regular admin CANNOT execute reset (strictly tenant_super_admin)
      const adminBlocked = await apiCall('/api/backup/reset/execute', {
        token: 'tok_subadmin_a',
        body: {
          tenantId: 'tenant_alpha',
          preset: 'operational',
          confirmPhrase: 'RESET tenant_alpha',
          reason: 'Admin biasa mencoba reset',
        },
      });
      assert.equal(adminBlocked.status, 403);
      assert.equal(adminBlocked.json.code, 'PERMISSION_DENIED');

      // Wrong confirmation phrase & short reason rejected
      const badPhrase = await apiCall('/api/backup/reset/execute', {
        token: 'tok_admin_a',
        body: {
          tenantId: 'tenant_alpha',
          preset: 'operational',
          confirmPhrase: 'WRONG',
          reason: 'Alasan valid panjang',
        },
      });
      assert.equal(badPhrase.status, 400);

      const shortReason = await apiCall('/api/backup/reset/execute', {
        token: 'tok_admin_a',
        body: {
          tenantId: 'tenant_alpha',
          preset: 'operational',
          confirmPhrase: 'RESET tenant_alpha',
          reason: 'abc',
        },
      });
      assert.equal(shortReason.status, 400);

      // Mandatory server-verified pre-reset safety backup guard: missing safetyBackupId MUST abort reset
      const missingSafety = await apiCall('/api/backup/reset/execute', {
        token: 'tok_admin_a',
        body: {
          tenantId: 'tenant_alpha',
          preset: 'operational',
          confirmPhrase: 'RESET tenant_alpha',
          reason: 'Mencoba reset tanpa safety backup',
        },
      });
      assert.equal(missingSafety.status, 400);
      assert.equal(missingSafety.json.code, 'SAFETY_BACKUP_REQUIRED');

      // Step 1: Create server-verified Pre-Reset Safety Backup
      const safetyRes = await apiCall('/api/backup/reset/safety-backup', {
        token: 'tok_admin_a',
        body: { tenantId: 'tenant_alpha' },
      });
      assert.equal(safetyRes.status, 200);
      assert.equal(safetyRes.json.verified, true);
      const safetyBackupId = String(safetyRes.json.safetyBackupId);
      assert.ok(safetyBackupId.length > 5);
      assert.ok(String(safetyRes.json.checksumSha256 || '').length === 64);
      const safetyDoc = mockFs.getDecoded(`tenants/tenant_alpha/backup_history/${safetyBackupId}`);
      assert.ok(safetyDoc, 'Pre-reset safety backup must be recorded in backup_history');
      assert.equal(safetyDoc?.triggerType, 'pre_reset');
      assert.equal(safetyDoc?.status, 'verified');

      // Operational reset clears transactions/tasks, records immutable reset_jobs, keeps customers & protected docs
      const opReset = await apiCall('/api/backup/reset/execute', {
        token: 'tok_admin_a',
        body: {
          tenantId: 'tenant_alpha',
          preset: 'operational',
          safetyBackupId,
          confirmPhrase: 'RESET tenant_alpha',
          reason: 'Bersihkan transaksi uji coba sebelum operasional penuh',
        },
      });
      assert.equal(opReset.status, 200);
      assert.equal(opReset.json.success, true);
      assert.equal(opReset.json.safetyBackupId, safetyBackupId);
      assert.equal(opReset.json.verifiedRemainingCount, 0);
      const opJobId = String(opReset.json.operationId);
      assert.ok(opJobId);
      const opJobDoc = mockFs.getDecoded(`tenants/tenant_alpha/reset_jobs/${opJobId}`);
      assert.ok(opJobDoc, 'reset_jobs record must be written');
      assert.equal(opJobDoc?.status, 'completed');
      assert.equal(opJobDoc?.safetyBackupId, safetyBackupId);
      assert.equal(mockFs.listDecoded('tenants/tenant_alpha/transactions').length, 0);
      assert.ok(mockFs.getDecoded('tenants/tenant_alpha/customers/cust_orig_1'), 'Customers must remain intact after operational reset');

      // Factory reset with defaults clears customers & all 23 collections, re-seeds 9 standardized Jenis Transaksi + core Master Data,
      // and NEVER deletes audit_logs, reset_jobs, backup_history, seed_sentinel, tenant_branding, or tenant_beta data.
      const auditCountBefore = mockFs.listDecoded('tenants/tenant_alpha/audit_logs').length;
      const factoryReset = await apiCall('/api/backup/reset/execute', {
        token: 'tok_admin_a',
        body: {
          tenantId: 'tenant_alpha',
          preset: 'factory_with_defaults',
          restoreDefaultMasterData: true,
          safetyBackupId,
          confirmPhrase: 'RESET tenant_alpha',
          reason: 'Factory reset menyeluruh untuk mulai pembukuan tahun baru',
        },
      });
      assert.equal(factoryReset.status, 200);
      assert.equal(factoryReset.json.success, true);
      assert.equal(factoryReset.json.verifiedRemainingCount, 0);
      assert.equal(mockFs.listDecoded('tenants/tenant_alpha/customers').length, 0);
      assert.ok(Number(factoryReset.json.reseededCount) >= 20);

      // Verify all 9 standardized Jenis Transaksi were re-seeded
      const masterAfter = mockFs.listDecoded('tenants/tenant_alpha/master_items');
      const txTypeCodes = masterAfter
        .filter((m) => m.itemType === 'tx_type')
        .map((m) => String(m.code))
        .sort();
      assert.deepEqual(txTypeCodes, ['CPX', 'KSB', 'MDL', 'OPX', 'PJL', 'PMD', 'PTG', 'REK', 'UTG']);

      // Verify protected records & cross-tenant isolation
      assert.ok(mockFs.getDecoded('tenants/tenant_alpha/master_items/seed_sentinel'));
      assert.ok(mockFs.getDecoded('tenants/tenant_alpha/master_items/tenant_branding'));
      assert.ok(mockFs.getDecoded(`tenants/tenant_alpha/backup_history/${safetyBackupId}`), 'backup_history must survive factory reset');
      assert.ok(mockFs.getDecoded(`tenants/tenant_alpha/reset_jobs/${opJobId}`), 'reset_jobs must survive factory reset');
      assert.ok(
        mockFs.listDecoded('tenants/tenant_alpha/audit_logs').length > auditCountBefore,
        'Audit logs must be immutable and append a new factory reset record'
      );
      assert.ok(
        mockFs.getDecoded('tenants/tenant_beta/transactions/tx_beta_safe'),
        'Tenant Beta data must never be touched by Tenant Alpha reset'
      );

      // Confirm our previously exported encrypted .zip can STILL fully restore tenant_alpha after a factory reset!
      const postResetRestore = await apiCall('/api/backup/local/restore', {
        token: 'tok_admin_a',
        body: {
          tenantId: 'tenant_alpha',
          fileName: 'alpha.zip',
          fileBase64: savedAlphaZipBase64,
          mode: 'full',
          strategy: 'replace',
          selectedModules: [],
          confirmPhrase: 'PULIHKAN tenant_alpha',
        },
      });
      assert.equal(postResetRestore.status, 200);
      assert.ok(mockFs.getDecoded('tenants/tenant_alpha/customers/cust_orig_1'));
      assert.ok(mockFs.getDecoded('tenants/tenant_alpha/transactions/tx_orig_1'));
    });

    // 13. Selective Restore Hard Dependency Blocking (409 DEPENDENCY_CONFLICT)
    await runTest('13. Selective restore hard dependency blocking (409 DEPENDENCY_CONFLICT) & resolution', async () => {
      // Restoring accounting_journals WITHOUT finance_transactions must be hard-blocked with 409
      const blockedSelective = await apiCall('/api/backup/local/restore', {
        token: 'tok_admin_a',
        body: {
          tenantId: 'tenant_alpha',
          fileName: 'alpha.zip',
          fileBase64: savedAlphaZipBase64,
          mode: 'selective',
          strategy: 'merge',
          selectedModules: ['accounting_journals'],
          confirmPhrase: '',
        },
      });
      assert.equal(blockedSelective.status, 409);
      assert.equal(blockedSelective.json.code, 'DEPENDENCY_CONFLICT');

      // Including required upstream module finance_transactions succeeds
      const okSelective = await apiCall('/api/backup/local/restore', {
        token: 'tok_admin_a',
        body: {
          tenantId: 'tenant_alpha',
          fileName: 'alpha.zip',
          fileBase64: savedAlphaZipBase64,
          mode: 'selective',
          strategy: 'merge',
          selectedModules: ['finance_transactions', 'accounting_journals'],
          confirmPhrase: '',
        },
      });
      assert.equal(okSelective.status, 200);
      assert.equal(okSelective.json.success, true);
    });

    // 14. Last-Backup Delete Protection (409 LAST_BACKUP_PROTECTED)
    await runTest('14. Last verified backup delete protection (409 LAST_BACKUP_PROTECTED)', async () => {
      // Seed tenant_beta with exactly ONE verified backup having a driveFileId
      mockFs.seed('tenants/tenant_beta/backup_history/bkp_sole_beta', {
        tenantId: 'tenant_beta',
        backupId: 'bkp_sole_beta',
        driveFileId: 'drive_file_sole_1',
        status: 'verified',
        lockedByRestore: false,
      });

      const delResp = await realFetch(`${baseUrl}/api/backup/drive/file`, {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer tok_admin_b',
          'X-Google-Drive-Token': 'fake_drive_token',
        },
        body: JSON.stringify({
          tenantId: 'tenant_beta',
          driveFileId: 'drive_file_sole_1',
        }),
      });
      const delJson = (await delResp.json()) as Record<string, unknown>;
      assert.equal(delResp.status, 409);
      assert.equal(delJson.code, 'LAST_BACKUP_PROTECTED');
    });

    // 15. Founder-Only Full Platform Backup & Platform Reset Protocol
    await runTest('15. Founder-only Full Platform Backup & Platform Reset (RBAC, safety backup & protected collections)', async () => {
      // Non-founder tenant admin MUST be denied 403
      const nonFounderExport = await apiCall('/api/backup/platform/export', {
        token: 'tok_admin_a',
        body: { format: 'json', backupType: 'full_platform' },
      });
      assert.equal(nonFounderExport.status, 403);

      const nonFounderReset = await apiCall('/api/backup/platform/reset/execute', {
        token: 'tok_admin_a',
        body: {
          scope: 'selected_tenants_operational',
          targetTenantIds: ['tenant_alpha'],
          safetyBackupId: 'any',
          confirmPhrase: 'RESET PLATFORM FARMO HUB',
          reason: 'Unauthorized reset attempt',
        },
      });
      assert.equal(nonFounderReset.status, 403);

      // Founder preview works
      const previewRes = await apiCall('/api/backup/platform/reset/preview', {
        token: 'tok_founder',
        body: {},
      });
      assert.equal(previewRes.status, 200);
      assert.equal(previewRes.json.confirmPhraseRequired, 'RESET PLATFORM FARMO HUB');
      assert.ok(Number(previewRes.json.totalTenants) >= 2);

      // Founder Platform Reset without verified safetyBackupId MUST fail 400 SAFETY_BACKUP_REQUIRED
      const missingPlatformSafety = await apiCall('/api/backup/platform/reset/execute', {
        token: 'tok_founder',
        body: {
          scope: 'selected_tenants_operational',
          targetTenantIds: ['tenant_beta'],
          safetyBackupId: 'nonexistent_backup',
          confirmPhrase: 'RESET PLATFORM FARMO HUB',
          reason: 'Mencoba reset platform tanpa safety backup',
        },
      });
      assert.equal(missingPlatformSafety.status, 400);
      assert.equal(missingPlatformSafety.json.code, 'SAFETY_BACKUP_REQUIRED');

      // Founder creates Full Platform Backup (pre_platform_reset) -> 200 & writes platform_backup_history
      const exportRes = await apiCall('/api/backup/platform/export', {
        token: 'tok_founder',
        body: { format: 'json', backupType: 'pre_platform_reset' },
      });
      assert.equal(exportRes.status, 200);
      const platformBackupId = String(exportRes.headers.get('x-farmo-backup-id') || '');
      assert.ok(platformBackupId.startsWith('plbkp_'));
      const pltBkpDoc = mockFs.getDecoded(`platform_backup_history/${platformBackupId}`);
      assert.ok(pltBkpDoc, 'platform_backup_history record must be created');
      assert.equal(pltBkpDoc?.status, 'verified');

      // Founder executes Platform Reset on tenant_beta (operational) with verified safetyBackupId
      const pltResetRes = await apiCall('/api/backup/platform/reset/execute', {
        token: 'tok_founder',
        body: {
          scope: 'selected_tenants_operational',
          targetTenantIds: ['tenant_beta'],
          safetyBackupId: platformBackupId,
          confirmPhrase: 'RESET PLATFORM FARMO HUB',
          reason: 'Pembersihan data uji coba tenant beta via platform console',
          restoreDefaultMasterData: false,
        },
      });
      assert.equal(pltResetRes.status, 200);
      assert.equal(pltResetRes.json.success, true);
      assert.equal(pltResetRes.json.deletedTenantsCount, 1);
      assert.equal(mockFs.listDecoded('tenants/tenant_beta/transactions').length, 0);

      // Protected platform collections & tenant_alpha remain intact
      assert.ok(mockFs.getDecoded('platform_users/uid_founder'));
      assert.ok(mockFs.getDecoded('tenants/tenant_beta'));
      assert.ok(mockFs.getDecoded('tenant_memberships/tenant_beta_uid_admin_b'));
      assert.ok(mockFs.getDecoded(`platform_backup_history/${platformBackupId}`));
      const pltOpId = String(pltResetRes.json.operationId);
      assert.ok(mockFs.getDecoded(`platform_reset_jobs/${pltOpId}`));
      assert.ok(mockFs.getDecoded('tenants/tenant_alpha/transactions/tx_orig_1'), 'Untargeted tenant_alpha must remain untouched');
    });

    // 16. Vercel Cron Scheduled Backup Endpoint Security & Asia/Jakarta Evaluation
    await runTest('16. Vercel Cron scheduled backup endpoint auth & vercel.json crons config', async () => {
      const prevSecret = process.env.CRON_SECRET;
      process.env.CRON_SECRET = 'test_farmo_cron_secret_12345';
      try {
        // Missing secret -> 401
        const unauth = await apiCall('/api/backup/cron/scheduled', { method: 'GET' });
        assert.equal(unauth.status, 401);
        assert.equal(unauth.json.code, 'CRON_UNAUTHORIZED');

        // Wrong secret -> 401
        const wrong = await apiCall('/api/backup/cron/scheduled', {
          method: 'GET',
          token: 'wrong_secret',
        });
        assert.equal(wrong.status, 401);

        // Correct secret -> 200 & reports Asia/Jakarta timezone
        const okCron = await apiCall('/api/backup/cron/scheduled', {
          method: 'GET',
          token: 'test_farmo_cron_secret_12345',
        });
        assert.equal(okCron.status, 200);
        assert.equal(okCron.json.ok, true);
        assert.equal(okCron.json.timezone, 'Asia/Jakarta');

        // Verify vercel.json defines the cron entry
        const vercelCfg = JSON.parse(
          fs.readFileSync(path.resolve(process.cwd(), 'vercel.json'), 'utf-8')
        ) as { crons?: Array<{ path: string; schedule: string }> };
        assert.ok(
          Array.isArray(vercelCfg.crons) &&
            vercelCfg.crons.some((c) => c.path === '/api/backup/cron/scheduled'),
          'vercel.json must configure /api/backup/cron/scheduled cron'
        );
      } finally {
        if (prevSecret === undefined) delete process.env.CRON_SECRET;
        else process.env.CRON_SECRET = prevSecret;
      }
    });

    // 17. Founder-Only Permanent Purge of Soft-Deleted Tenants, Complete Log Eradication & Same-Account Re-Registration
    await runTest('17. Founder permanent purge erases soft-deleted tenant + logs & unlocks same Google account for re-registration', async () => {
      mockFs.seed('platform_settings/global', {
        registrationMode: 'automatic',
        maintenanceMode: false,
        paymentGatewayProvider: 'midtrans',
        paymentGatewayEnabled: true,
      });
      mockFs.seed('tenants/tiramo_farm', {
        tenantId: 'tiramo_farm',
        name: 'Tiramo Farm',
        status: 'active',
        deleted: false,
        ownerUid: 'uid_founder',
        ownerEmail: 'tiramofarm@gmail.com',
        planId: 'plan_enterprise',
      });
      mockFs.seed('tenant_owner_locks/uid_founder', {
        ownerUid: 'uid_founder',
        ownerEmail: 'tiramofarm@gmail.com',
        tenantId: 'tiramo_farm',
        requestId: '',
        status: 'active',
      });
      mockFs.seed('tenants/tiramo_farm_dup', {
        tenantId: 'tiramo_farm_dup',
        name: 'Tiramo Farm',
        status: 'deleted',
        deleted: true,
        ownerUid: 'uid_founder',
        ownerEmail: 'tiramofarm@gmail.com',
        planId: 'plan_enterprise',
      });

      // Seed soft-deleted tenant Cimalaka + subcollections + memberships + requests + platform audit logs + lock
      mockFs.seed('tenants/cimalaka_test', {
        tenantId: 'cimalaka_test',
        name: 'Cimalaka',
        status: 'deleted',
        deleted: true,
        ownerUid: 'uid_cimalaka',
        ownerEmail: 'nirmala.architect01@gmail.com',
        planId: 'plan_enterprise',
      });
      mockFs.seed('tenant_owner_locks/uid_cimalaka', {
        ownerUid: 'uid_cimalaka',
        ownerEmail: 'nirmala.architect01@gmail.com',
        tenantId: 'cimalaka_test',
        requestId: 'req_cimalaka_1',
        status: 'deleted',
      });
      mockFs.seed('tenant_memberships/cimalaka_test_uid_cimalaka', {
        membershipId: 'cimalaka_test_uid_cimalaka',
        tenantId: 'cimalaka_test',
        uid: 'uid_cimalaka',
        email: 'nirmala.architect01@gmail.com',
        role: 'tenant_super_admin',
        status: 'suspended',
      });
      mockFs.seed('tenant_requests/req_cimalaka_1', {
        requesterUid: 'uid_cimalaka',
        email: 'nirmala.architect01@gmail.com',
        companyName: 'Cimalaka',
        status: 'approved',
      });
      mockFs.seed('platform_audit_logs/paud_cimalaka_del', {
        actorUid: 'uid_founder',
        actorEmail: 'tiramofarm@gmail.com',
        action: 'soft_delete_tenant',
        module: 'tenants',
        targetId: 'cimalaka_test',
      });
      mockFs.seed('platform_audit_logs/paud_cimalaka_req', {
        actorUid: 'uid_founder',
        actorEmail: 'tiramofarm@gmail.com',
        action: 'approve_tenant_request',
        module: 'tenant_requests',
        targetId: 'req_cimalaka_1',
      });
      mockFs.seed('platform_backup_telemetry/cimalaka_test', {
        tenantId: 'cimalaka_test',
        tenantName: 'Cimalaka',
      });
      mockFs.seed('tenants/cimalaka_test/transactions/tx_cim_1', {
        tenantId: 'cimalaka_test',
        amount: 50000,
      });
      mockFs.seed('tenants/cimalaka_test/audit_logs/aud_cim_1', {
        tenantId: 'cimalaka_test',
        action: 'CREATE',
      });

      // Before purge: same Google account is blocked from registering again
      const eligBefore = await apiCall('/api/governance/registration-eligibility', {
        method: 'GET',
        token: 'tok_cimalaka',
      });
      assert.equal(eligBefore.status, 200);
      assert.equal(eligBefore.json.eligible, false);

      // Guard 1: Non-founder blocked (403)
      const nonFounderPurge = await apiCall('/api/governance/tenants/purge', {
        token: 'tok_admin_a',
        body: { tenantId: 'cimalaka_test', confirmTenantName: 'Cimalaka', confirmPhrase: 'HAPUS PERMANEN' },
      });
      assert.equal(nonFounderPurge.status, 403);

      // Guard 2: Primary protected tenant tiramo_farm blocked (403)
      const primaryPurge = await apiCall('/api/governance/tenants/purge', {
        token: 'tok_founder',
        body: { tenantId: 'tiramo_farm', confirmTenantName: 'Tiramo Farm', confirmPhrase: 'HAPUS PERMANEN' },
      });
      assert.equal(primaryPurge.status, 403);

      // Guard 3: Active tenant cannot skip soft delete (409)
      const activePurge = await apiCall('/api/governance/tenants/purge', {
        token: 'tok_founder',
        body: { tenantId: 'tenant_alpha', confirmTenantName: 'Alpha Mushroom Farm', confirmPhrase: 'HAPUS PERMANEN' },
      });
      assert.equal(activePurge.status, 409);

      // Guard 4: Wrong confirm phrase blocked (400)
      const badPhrasePurge = await apiCall('/api/governance/tenants/purge', {
        token: 'tok_founder',
        body: { tenantId: 'cimalaka_test', confirmTenantName: 'Cimalaka', confirmPhrase: 'HAPUS' },
      });
      assert.equal(badPhrasePurge.status, 400);

      // Execute Founder Permanent Purge on cimalaka_test
      const purgeRes = await apiCall('/api/governance/tenants/purge', {
        token: 'tok_founder',
        body: { tenantId: 'cimalaka_test', confirmTenantName: 'Cimalaka', confirmPhrase: 'HAPUS PERMANEN' },
      });
      assert.equal(purgeRes.status, 200);
      assert.equal(purgeRes.json.ok, true);
      assert.equal(purgeRes.json.ownerLockReleased, true);
      assert.equal(purgeRes.json.canOwnerReRegister, true);

      // Verify zero traces remain in Firestore (tenant, subcollections, memberships, requests, telemetry, audit logs, lock)
      assert.equal(mockFs.getDecoded('tenants/cimalaka_test'), null);
      assert.equal(mockFs.listDecoded('tenants/cimalaka_test/transactions').length, 0);
      assert.equal(mockFs.listDecoded('tenants/cimalaka_test/audit_logs').length, 0);
      assert.equal(mockFs.getDecoded('tenant_memberships/cimalaka_test_uid_cimalaka'), null);
      assert.equal(mockFs.getDecoded('tenant_requests/req_cimalaka_1'), null);
      assert.equal(mockFs.getDecoded('platform_backup_telemetry/cimalaka_test'), null);
      assert.equal(mockFs.getDecoded('tenant_owner_locks/uid_cimalaka'), null);
      const remainingAuditsForCimalaka = mockFs
        .listDecoded('platform_audit_logs')
        .filter((l) => l.targetId === 'cimalaka_test' || l.targetId === 'req_cimalaka_1');
      assert.equal(remainingAuditsForCimalaka.length, 0, 'No residual audit logs for purged tenant should remain');

      // Same Google account is now immediately eligible AND can register a new tenant again!
      const eligAfter = await apiCall('/api/governance/registration-eligibility', {
        method: 'GET',
        token: 'tok_cimalaka',
      });
      assert.equal(eligAfter.status, 200);
      assert.equal(eligAfter.json.eligible, true);

      const reReg = await apiCall('/api/governance/tenants/register', {
        token: 'tok_cimalaka',
        body: {
          companyName: 'Cimalaka Reborn',
          email: 'nirmala.architect01@gmail.com',
          phone: '08123456789',
          address: 'Sumedang',
          businessType: 'Budidaya Jamur Tiram',
          planId: 'plan_starter',
        },
      });
      assert.equal(reReg.status, 201);
      assert.equal(reReg.json.mode, 'automatic');
      assert.ok(String(reReg.json.tenantId || '').startsWith('cimalaka_reborn_'));
      const newLock = mockFs.getDecoded('tenant_owner_locks/uid_cimalaka');
      assert.ok(newLock);
      assert.equal(newLock?.status, 'active');

      // Purging duplicate deleted tenant owned by Founder MUST preserve primary tiramo_farm & its active owner lock
      const dupPurge = await apiCall('/api/governance/tenants/purge', {
        token: 'tok_founder',
        body: { tenantId: 'tiramo_farm_dup', confirmTenantName: 'Tiramo Farm', confirmPhrase: 'HAPUS PERMANEN' },
      });
      assert.equal(dupPurge.status, 200);
      assert.equal(dupPurge.json.ownerLockReleased, false);
      assert.equal(mockFs.getDecoded('tenants/tiramo_farm_dup'), null);
      assert.ok(mockFs.getDecoded('tenants/tiramo_farm'), 'Primary tiramo_farm must stay intact');
      assert.equal(mockFs.getDecoded('tenant_owner_locks/uid_founder')?.tenantId, 'tiramo_farm');
    });

    // 18. Manual Payment Registration -> WhatsApp Confirmation -> Founder Approval -> Automatic Expiry Lock (403) -> Renewal Unlock
    await runTest('18. Manual payment registration, WhatsApp confirmation, Founder approval, auto-lock on expiry (403) & renewal unlock', async () => {
      mockFs.seed('platform_settings/global', {
        registrationMode: 'approval_required',
        maintenanceMode: false,
        paymentGatewayProvider: 'manual_transfer',
        paymentGatewayEnabled: true,
        founderWhatsapp: '6281234567890',
        manualPaymentBankName: 'BCA',
        manualPaymentAccountNumber: '1234567890',
        manualPaymentAccountHolder: 'PT FARMO HUB INDONESIA',
      });
      mockFs.seed('subscription_plans/plan_professional', {
        planId: 'plan_professional',
        code: 'professional',
        name: 'FARMO PROFESSIONAL',
        monthlyPrice: 699000,
        annualPrice: 6990000,
        monthlyDurationDays: 30,
        annualDurationDays: 365,
        trialDays: 14,
        active: true,
      });

      // Step 1: New customer registers in approval_required mode -> status pending_payment + referenceCode
      const regRes = await apiCall('/api/governance/tenants/register', {
        token: 'tok_new_farm',
        body: {
          fullName: 'Budi Petani',
          companyName: 'Jamur Subur Jaya',
          email: 'owner@jamursubur.test',
          phone: '08123456789',
          address: 'Bogor, Jawa Barat',
          businessType: 'Budidaya Jamur Tiram',
          planId: 'plan_professional',
          billingCycle: 'monthly',
        },
      });
      assert.equal(regRes.status, 201);
      assert.equal(regRes.json.mode, 'approval_required');
      assert.equal(regRes.json.status, 'pending_payment');
      assert.equal(regRes.json.amount, 699000);
      assert.ok(String(regRes.json.referenceCode || '').startsWith('REG-'));
      const reqId = String(regRes.json.requestId);
      assert.ok(reqId);

      // Step 2: Requester confirms manual payment via WhatsApp -> status transitions to pending_verification
      const confirmRes = await apiCall('/api/governance/tenants/confirm-payment', {
        token: 'tok_new_farm',
        body: { requestId: reqId },
      });
      assert.equal(confirmRes.status, 200);
      assert.equal(confirmRes.json.status, 'pending_verification');
      assert.equal(mockFs.getDecoded(`tenant_requests/${reqId}`)?.status, 'pending_verification');

      // Step 3: Non-founder CANNOT approve
      const nonFounderApprove = await apiCall('/api/governance/tenants/approve-request', {
        token: 'tok_admin_a',
        body: { requestId: reqId },
      });
      assert.equal(nonFounderApprove.status, 403);

      // Step 4: Founder approves with explicit startDate & endDate (already expired in the past to test immediate expiry lock!)
      const approveRes = await apiCall('/api/governance/tenants/approve-request', {
        token: 'tok_founder',
        body: {
          requestId: reqId,
          planId: 'plan_professional',
          billingCycle: 'monthly',
          amount: 699000,
          startDate: '2026-01-01',
          endDate: '2026-01-31',
          initialStatus: 'active',
          verificationNotes: 'Transfer BCA terverifikasi via WhatsApp',
        },
      });
      assert.equal(approveRes.status, 200);
      const newTenantId = String(approveRes.json.tenantId);
      assert.ok(newTenantId.startsWith('jamur_subur_jaya_'));
      const approvedTenant = mockFs.getDecoded(`tenants/${newTenantId}`);
      assert.ok(approvedTenant);
      assert.equal(approvedTenant?.subscriptionStartAt, '2026-01-01');
      assert.equal(approvedTenant?.subscriptionEndsAt, '2026-01-31');
      assert.ok(approvedTenant?.subscriptionStartTs);
      assert.ok(approvedTenant?.subscriptionEndTs);
      assert.equal(approvedTenant?.paymentStatus, 'paid');

      // Payment record created with status paid & method manual_transfer
      const payments = mockFs.listDecoded('platform_payments').filter((p) => p.tenantId === newTenantId);
      assert.equal(payments.length, 1);
      assert.equal(payments[0].status, 'paid');
      assert.equal(payments[0].amount, 699000);

      // Step 5: Because subscriptionEndTs (2026-01-31) is in the past, operational CRUD MUST be blocked with 403 SUBSCRIPTION_EXPIRED!
      const expiredWrite = await apiCall('/api/crud/save', {
        token: 'tok_new_farm',
        body: {
          tenantId: newTenantId,
          collection: 'customers',
          payload: { name: 'Should Be Blocked By Expiry' },
        },
      });
      assert.equal(expiredWrite.status, 403);
      assert.equal(expiredWrite.json.code, 'SUBSCRIPTION_EXPIRED');

      // Seed an operational record to verify data is NEVER deleted during lock or renewal
      mockFs.seed(`tenants/${newTenantId}/customers/cust_preserved_1`, {
        tenantId: newTenantId,
        name: 'Pelanggan Lama Aman',
        active: true,
      });

      // Step 6: Founder renews subscription manually -> automatically unlocks tenant & preserves data
      const renewRes = await apiCall('/api/governance/tenants/subscription', {
        token: 'tok_founder',
        body: {
          tenantId: newTenantId,
          mode: 'renew',
          planId: 'plan_professional',
          billingCycle: 'monthly',
          amount: 699000,
          notes: 'Perpanjangan manual bulan berikutnya',
        },
      });
      assert.equal(renewRes.status, 200);
      assert.equal(renewRes.json.ok, true);
      assert.equal(mockFs.getDecoded(`tenants/${newTenantId}`)?.status, 'active');

      // Step 7: Immediately after renewal, tenant owner CAN write CRUD again & old data is preserved!
      const unlockedWrite = await apiCall('/api/crud/save', {
        token: 'tok_new_farm',
        body: {
          tenantId: newTenantId,
          collection: 'customers',
          payload: { name: 'Pelanggan Baru Setelah Perpanjangan' },
        },
      });
      assert.equal(unlockedWrite.status, 200);
      assert.equal(unlockedWrite.json.success, true);
      assert.ok(mockFs.getDecoded(`tenants/${newTenantId}/customers/cust_preserved_1`), 'Existing tenant data must never be deleted');
    });

    // 19. Subscription Utility Unit Assertions (Asia/Jakarta WIB, 7d/3d/1d warnings, renewal math, WhatsApp link honesty)
    await runTest('19. Subscription utils (Asia/Jakarta WIB, warning thresholds, renewal day-preservation, WhatsApp deep link)', async () => {
      const fixedNow = Date.parse('2026-06-15T05:00:00.000Z'); // 2026-06-15 12:00 WIB

      // Protected primary tenant tiramo_farm never auto-locks even with past date
      const tiramoEval = evaluateTenantSubscription(
        { tenantId: 'tiramo_farm', status: 'active', subscriptionEndsAt: '2025-01-01' },
        fixedNow,
      );
      assert.equal(tiramoEval.isProtected, true);
      assert.equal(tiramoEval.isOperational, true);
      assert.equal(tiramoEval.isExpired, false);

      // 5 days left -> warningLevel '7d', operational
      const warn7 = evaluateTenantSubscription(
        { tenantId: 'farm_x', status: 'active', subscriptionEndsAt: '2026-06-20' },
        fixedNow,
      );
      assert.equal(warn7.isOperational, true);
      assert.equal(warn7.isExpiringSoon, true);
      assert.equal(warn7.warningLevel, '7d');

      // 2 days left -> warningLevel '3d'
      const warn3 = evaluateTenantSubscription(
        { tenantId: 'farm_x', status: 'active', subscriptionEndsAt: '2026-06-17' },
        fixedNow,
      );
      assert.equal(warn3.warningLevel, '3d');

      // Today -> warningLevel '1d'
      const warn1 = evaluateTenantSubscription(
        { tenantId: 'farm_x', status: 'active', subscriptionEndsAt: '2026-06-15' },
        fixedNow,
      );
      assert.equal(warn1.isOperational, true);
      assert.equal(warn1.warningLevel, '1d');

      // Yesterday -> expired & locked
      const expired = evaluateTenantSubscription(
        { tenantId: 'farm_x', status: 'active', subscriptionEndsAt: '2026-06-14' },
        fixedNow,
      );
      assert.equal(expired.isOperational, false);
      assert.equal(expired.isExpired, true);
      assert.equal(expired.effectiveStatus, 'expired');

      // Renewal while still active preserves remaining days
      const activeRenewal = computeRenewalDates({
        currentEndAt: '2026-06-20',
        billingCycle: 'monthly',
        durationDays: 30,
        nowMs: fixedNow,
      });
      assert.equal(activeRenewal.preservedRemainingDays, true);
      assert.equal(activeRenewal.endDateYmd, '2026-07-20');

      // Renewal when already expired starts fresh from today
      const expiredRenewal = computeRenewalDates({
        currentEndAt: '2026-06-10',
        billingCycle: 'monthly',
        durationDays: 30,
        nowMs: fixedNow,
      });
      assert.equal(expiredRenewal.preservedRemainingDays, false);
      assert.equal(expiredRenewal.startDateYmd, '2026-06-15');
      assert.equal(expiredRenewal.endDateYmd, '2026-07-15');

      // Jakarta formatting & WhatsApp URL generation
      assert.ok(formatJakartaDate('2026-06-15').includes('2026'));
      const wa = buildFounderWhatsAppUrl({
        platformSettings: { founderWhatsapp: '0812-3456-7890' } as never,
        userName: 'Budi',
        userEmail: 'budi@farm.id',
        companyName: 'Jamur Subur',
        planName: 'FARMO PROFESSIONAL',
        billingCycle: 'monthly',
        amount: 699000,
        referenceCode: 'REG-20260615-AB12',
        purpose: 'registration',
      });
      assert.ok(wa.startsWith('https://wa.me/6281234567890?text='));
      const decodedWa = decodeURIComponent(wa);
      assert.ok(decodedWa.includes('Jamur Subur'));
      assert.ok(decodedWa.includes('REG-20260615-AB12'));
      assert.ok(decodedWa.includes('Bukti transfer akan saya lampirkan langsung di chat WhatsApp'));
    });
  } finally {
    globalThis.fetch = realFetch;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  const passedCount = results.filter((r) => r.passed).length;
  const failedCount = results.filter((r) => !r.passed).length;
  console.log(`\nSummary: ${passedCount}/${results.length} passed, ${failedCount} failed.`);
  if (failedCount > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Test runner crashed:', err);
  process.exit(1);
});
