/**
 * Shared Firestore REST API v1 helpers and payload sanitizers.
 *
 * Ensures every `:commit` Write object obeys Firestore's protobuf `oneof operation`
 * rule: only ONE of `update`, `delete`, or `transform` may be set per Write element.
 * Server timestamps alongside field writes MUST use `updateTransforms` on the `update`
 * Write object (not a sibling `transform` field).
 */

export interface FirestoreFieldTransform {
  fieldPath: string;
  setToServerValue?: 'REQUEST_TIME';
  increment?: Record<string, unknown>;
  maximum?: Record<string, unknown>;
  minimum?: Record<string, unknown>;
  appendMissingElements?: { values: Record<string, unknown>[] };
  removeAllFromArray?: { values: Record<string, unknown>[] };
}

export interface FirestoreWrite {
  update?: {
    name: string;
    fields: Record<string, Record<string, unknown>>;
  };
  delete?: string;
  transform?: {
    document: string;
    fieldTransforms: FirestoreFieldTransform[];
  };
  updateMask?: {
    fieldPaths: string[];
  };
  updateTransforms?: FirestoreFieldTransform[];
  currentDocument?: {
    exists?: boolean;
    updateTime?: string;
  };
}

export function fromFirestoreValue(val: Record<string, unknown>): unknown {
  if ('stringValue' in val) return val.stringValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('booleanValue' in val) return val.booleanValue;
  if ('nullValue' in val) return null;
  if ('timestampValue' in val) return val.timestampValue;
  if ('arrayValue' in val) {
    const arr = (val.arrayValue as { values?: Record<string, unknown>[] })?.values ?? [];
    return arr.map(fromFirestoreValue);
  }
  if ('mapValue' in val) {
    const fields = (val.mapValue as { fields?: Record<string, Record<string, unknown>> })?.fields ?? {};
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(fields)) {
      out[k] = fromFirestoreValue(v);
    }
    return out;
  }
  return null;
}

export function decodeFirestoreDoc(doc: { name?: string; fields?: Record<string, Record<string, unknown>> }) {
  const out: Record<string, unknown> = {};
  if (doc.name) {
    const parts = doc.name.split('/');
    out.id = parts[parts.length - 1];
  }
  if (doc.fields) {
    for (const [k, v] of Object.entries(doc.fields)) {
      out[k] = fromFirestoreValue(v);
    }
  }
  return out;
}

export function toFirestoreValue(val: unknown): Record<string, unknown> {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return { doubleValue: 0 };
    if (Number.isInteger(val)) return { integerValue: String(val) };
    return { doubleValue: val };
  }
  if (typeof val === 'string') return { stringValue: val };
  if (val instanceof Date) return { timestampValue: val.toISOString() };
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map((item) => toFirestoreValue(item)) } };
  }
  if (typeof val === 'object') {
    const fields: Record<string, Record<string, unknown>> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v === undefined) continue;
      fields[k] = toFirestoreValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

export function toFields(obj: Record<string, unknown>): Record<string, Record<string, unknown>> {
  const fields: Record<string, Record<string, unknown>> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined) continue;
    fields[k] = toFirestoreValue(v);
  }
  return fields;
}

export class FirestoreRestError extends Error {
  httpStatus: number;
  firestoreStatus: string;
  operation: string;
  resourcePath: string;

  constructor(params: {
    operation: string;
    resourcePath: string;
    httpStatus: number;
    rawBody: string;
  }) {
    let firestoreStatus = '';
    let detailMessage = params.rawBody;
    try {
      const parsed = JSON.parse(params.rawBody) as {
        error?: { status?: string; message?: string };
      };
      if (parsed?.error?.status) firestoreStatus = String(parsed.error.status);
      if (parsed?.error?.message) detailMessage = String(parsed.error.message);
    } catch {
      // Raw non-JSON response
    }
    const cleanDetail = String(detailMessage || '').replace(/\s+/g, ' ').trim().slice(0, 400);
    super(
      `Firestore ${params.operation} ${params.resourcePath} failed (${params.httpStatus}${firestoreStatus ? ` ${firestoreStatus}` : ''}): ${cleanDetail}`,
    );
    this.name = 'FirestoreRestError';
    this.httpStatus = params.httpStatus;
    this.firestoreStatus = firestoreStatus;
    this.operation = params.operation;
    this.resourcePath = params.resourcePath;
  }
}

export async function fetchFirestoreDoc(
  firestoreBase: string,
  docPath: string,
  idToken: string,
): Promise<Record<string, unknown> | null> {
  const resp = await fetch(`${firestoreBase}/${docPath}`, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (resp.status === 404) return null;
  if (!resp.ok) {
    const txt = await resp.text();
    throw new FirestoreRestError({
      operation: 'GET',
      resourcePath: docPath,
      httpStatus: resp.status,
      rawBody: txt,
    });
  }
  return decodeFirestoreDoc(
    (await resp.json()) as { name?: string; fields?: Record<string, Record<string, unknown>> },
  );
}

export async function fetchFirestoreCollection(
  firestoreBase: string,
  colPath: string,
  idToken: string,
  pageSize = 200,
): Promise<Record<string, unknown>[]> {
  const resp = await fetch(`${firestoreBase}/${colPath}?pageSize=${pageSize}`, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (resp.status === 403 || resp.status === 404) return [];
  if (!resp.ok) {
    const txt = await resp.text();
    throw new FirestoreRestError({
      operation: 'LIST',
      resourcePath: colPath,
      httpStatus: resp.status,
      rawBody: txt,
    });
  }
  const json = (await resp.json()) as {
    documents?: Array<{ name?: string; fields?: Record<string, Record<string, unknown>> }>;
  };
  return (json.documents ?? []).map(decodeFirestoreDoc);
}

export async function fetchFirestoreCollectionAll(
  firestoreBase: string,
  colPath: string,
  idToken: string,
  maxPages = 30,
): Promise<Record<string, unknown>[]> {
  const results: Record<string, unknown>[] = [];
  let pageToken = '';
  for (let page = 0; page < maxPages; page += 1) {
    const url = `${firestoreBase}/${colPath}?pageSize=200${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`;
    const resp = await fetch(url, {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (resp.status === 403 || resp.status === 404) break;
    if (!resp.ok) {
      const text = await resp.text();
      throw new FirestoreRestError({
        operation: 'LIST',
        resourcePath: colPath,
        httpStatus: resp.status,
        rawBody: text,
      });
    }
    const json = (await resp.json()) as {
      documents?: Array<{ name?: string; fields?: Record<string, Record<string, unknown>> }>;
      nextPageToken?: string;
    };
    if (json.documents) {
      for (const d of json.documents) {
        results.push(decodeFirestoreDoc(d));
      }
    }
    if (!json.nextPageToken) break;
    pageToken = json.nextPageToken;
  }
  return results;
}

/**
 * Validates that a Write entry strictly conforms to Firestore REST API `Write.operation`
 * oneof constraints (cannot combine `update`/`delete` with `transform`).
 */
export function assertValidWriteOperation(write: FirestoreWrite, index: number): void {
  const activeOps = (['update', 'delete', 'transform'] as const).filter(
    (key) => write[key] !== undefined,
  );
  if (activeOps.length !== 1) {
    throw new Error(
      `Invalid Firestore write at writes[${index}]: exactly one of 'update', 'delete', or 'transform' must be set (found: ${activeOps.join(', ') || 'none'}).`,
    );
  }
  if (write.updateTransforms !== undefined && write.update === undefined) {
    throw new Error(
      `Invalid Firestore write at writes[${index}]: 'updateTransforms' requires 'update'.`,
    );
  }
}

export async function commitFirestoreWrites(
  firestoreBase: string,
  idToken: string,
  writes: Array<FirestoreWrite | Record<string, unknown>>,
): Promise<void> {
  if (writes.length === 0) return;
  for (let i = 0; i < writes.length; i += 1) {
    assertValidWriteOperation(writes[i] as FirestoreWrite, i);
  }

  const commitUrl = firestoreBase.replace(/\/documents$/, '/documents:commit');
  const CHUNK_SIZE = 150;
  for (let i = 0; i < writes.length; i += CHUNK_SIZE) {
    const chunk = writes.slice(i, i + CHUNK_SIZE);
    let lastError: Error | null = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const resp = await fetch(commitUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ writes: chunk }),
      });
      if (resp.ok) {
        lastError = null;
        break;
      }
      const errText = await resp.text();
      lastError = new FirestoreRestError({
        operation: 'COMMIT',
        resourcePath: 'documents:commit',
        httpStatus: resp.status,
        rawBody: errText,
      });
      if (resp.status >= 400 && resp.status < 500 && resp.status !== 429) {
        break;
      }
      await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
    }
    if (lastError) {
      throw lastError;
    }
  }
}

export interface SimpleWhereFilter {
  field: string;
  op: 'EQUAL' | 'NOT_EQUAL' | 'IN';
  value: unknown;
}

/**
 * Runs a single-collection structuredQuery via Firestore REST API v1.
 */
export async function runFirestoreQuery(
  firestoreBase: string,
  collectionId: string,
  filters: SimpleWhereFilter[],
  idToken: string,
  limitCount = 200,
): Promise<Record<string, unknown>[]> {
  const queryUrl = `${firestoreBase}:runQuery`;
  const fieldFilters = filters.map((f) => ({
    fieldFilter: {
      field: { fieldPath: f.field },
      op: f.op,
      value: toFirestoreValue(f.value),
    },
  }));
  const where =
    fieldFilters.length === 0
      ? undefined
      : fieldFilters.length === 1
        ? fieldFilters[0]
        : { compositeFilter: { op: 'AND', filters: fieldFilters } };

  const structuredQuery: Record<string, unknown> = {
    from: [{ collectionId }],
    limit: limitCount,
  };
  if (where) structuredQuery.where = where;

  const resp = await fetch(queryUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ structuredQuery }),
  });

  if (resp.status === 403 || resp.status === 404) return [];
  if (!resp.ok) {
    const errText = await resp.text();
    throw new FirestoreRestError({
      operation: 'RUN_QUERY',
      resourcePath: collectionId,
      httpStatus: resp.status,
      rawBody: errText,
    });
  }
  const rows = (await resp.json()) as Array<{
    document?: { name?: string; fields?: Record<string, Record<string, unknown>> };
  }>;
  const docs: Record<string, unknown>[] = [];
  for (const row of rows) {
    if (row.document) {
      docs.push(decodeFirestoreDoc(row.document));
    }
  }
  return docs;
}

export const OPERATIONAL_TENANT_STATUSES = new Set(['active', 'trial']);
export const PROTECTED_PRIMARY_TENANT_ID = 'tiramo_farm';

function parseTenantEndTimeMs(tenant: Record<string, unknown>): number | null {
  const rawTs = tenant.subscriptionEndTs;
  if (typeof rawTs === 'string' && rawTs.trim()) {
    const ms = Date.parse(rawTs.trim());
    if (Number.isFinite(ms)) return ms;
  }
  const rawIso = tenant.subscriptionEndsAt;
  if (typeof rawIso === 'string' && rawIso.trim()) {
    const trimmed = rawIso.trim();
    const ms = /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
      ? Date.parse(`${trimmed}T23:59:59.999+07:00`)
      : Date.parse(trimmed);
    if (Number.isFinite(ms)) return ms;
  }
  return null;
}

export function getTenantAccessBlockReason(
  tenant: Record<string, unknown> | null,
  nowMs = Date.now(),
): { blocked: boolean; code: 'TENANT_INACTIVE' | 'SUBSCRIPTION_EXPIRED' | null; message: string } {
  if (!tenant) {
    return {
      blocked: true,
      code: 'TENANT_INACTIVE',
      message: 'Akses ditolak: Data tenant tidak ditemukan.',
    };
  }
  if (tenant.deleted === true || String(tenant.status || '') === 'deleted') {
    return {
      blocked: true,
      code: 'TENANT_INACTIVE',
      message: 'Akses ditolak: Tenant telah dihapus oleh administrator platform.',
    };
  }
  const tenantId = String(tenant.tenantId || tenant.id || '');
  const status = String(tenant.status || '');

  if (status === 'expired' || status === 'past_due') {
    return {
      blocked: true,
      code: 'SUBSCRIPTION_EXPIRED',
      message:
        'Akses operasional dikunci otomatis: Masa berlaku langganan telah berakhir. Silakan hubungi Founder FARMO HUB untuk perpanjangan.',
    };
  }

  if (!OPERATIONAL_TENANT_STATUSES.has(status)) {
    return {
      blocked: true,
      code: 'TENANT_INACTIVE',
      message: `Akses ditolak: Tenant sedang berstatus "${status || 'inactive'}" dan tidak dapat digunakan.`,
    };
  }

  if (tenantId !== PROTECTED_PRIMARY_TENANT_ID) {
    const endMs = parseTenantEndTimeMs(tenant);
    if (endMs !== null && nowMs > endMs) {
      return {
        blocked: true,
        code: 'SUBSCRIPTION_EXPIRED',
        message:
          'Akses operasional dikunci otomatis: Masa berlaku langganan telah kedaluwarsa. Data Anda tetap aman — hubungi Founder FARMO HUB untuk memperpanjang langganan.',
      };
    }
  }

  return { blocked: false, code: null, message: '' };
}

export function isTenantOperationalDoc(tenant: Record<string, unknown> | null, nowMs = Date.now()): boolean {
  return !getTenantAccessBlockReason(tenant, nowMs).blocked;
}


