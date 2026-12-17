import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { createApiApp } from '../serverApp.js';
import { getServerFirebaseConfig } from '../serverConfig.js';
import {
  assertValidWriteOperation,
  decodeFirestoreDoc,
  FirestoreRestError,
  toFields,
  type FirestoreWrite,
} from '../serverFirestoreRest.js';
import { classifyServerError, sanitizeErrorMessage } from '../serverErrorHandler.js';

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
    tok_admin_a: { uid: 'uid_admin_a', email: 'admin@alpha.test', email_verified: true } as DecodedIdToken,
    tok_anggota_a: { uid: 'uid_anggota_a', email: 'anggota@alpha.test', email_verified: true } as DecodedIdToken,
    tok_investor_a: { uid: 'uid_investor_a', email: 'investor@alpha.test', email_verified: true } as DecodedIdToken,
    tok_deactivated: { uid: 'uid_deactivated', email: 'revoked@alpha.test', email_verified: true } as DecodedIdToken,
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
    // 1. Vercel configuration & Firebase config checks
    await runTest('1. Vercel deployment configuration & Firebase config resolution', () => {
      const vercelRaw = fs.readFileSync(path.resolve(process.cwd(), 'vercel.json'), 'utf-8');
      const vercelCfg = JSON.parse(vercelRaw) as {
        rewrites?: Array<{ source: string; destination: string }>;
        functions?: Record<string, { includeFiles?: string }>;
      };
      assert.ok(
        vercelCfg.rewrites?.some((r) => r.source === '/api/(.*)' && r.destination === '/api/index'),
        'vercel.json must rewrite /api/(.*) to /api/index',
      );
      assert.equal(
        vercelCfg.functions?.['api/index.ts']?.includeFiles,
        'firebase-applet-config.json',
        'vercel.json must bundle firebase-applet-config.json',
      );
      assert.ok(fbCfg.projectId.length > 0, 'projectId must be resolved');
      assert.ok(fbCfg.firestoreDatabaseId.length > 0, 'firestoreDatabaseId must be resolved');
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
