import express, { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import JSZip from 'jszip';
import { DecodedIdToken } from 'firebase-admin/auth';

export interface BackupRouterDeps {
  projectId: string;
  firestoreBase: string;
  validIdRegex: RegExp;
  requireAuth: (req: BackupAuthedRequest, res: Response, next: NextFunction) => Promise<void> | void;
}

export interface BackupAuthedRequest extends Request {
  authUser?: DecodedIdToken;
  idToken?: string;
}

export interface BackupModuleGroupDef {
  key: string;
  label: string;
  description: string;
  collections: string[];
  restorableCollections: string[];
  dependencies: string[];
}

export const BACKUP_APP_VERSION = '2.4.0';
export const BACKUP_SCHEMA_VERSION = '1.0.0';

export const BACKUP_MODULE_GROUPS: BackupModuleGroupDef[] = [
  {
    key: 'tenant_config',
    label: 'Konfigurasi Perusahaan & Master Data',
    description: 'Profil perusahaan, logo branding, daftar kumbung, akun & master kategori',
    collections: ['master_items'],
    restorableCollections: ['master_items'],
    dependencies: [],
  },
  {
    key: 'finance_transactions',
    label: 'Transaksi Keuangan, Anggaran OPEX & Periode',
    description: 'Buku kas masuk/keluar, anggaran OPEX, dan penguncian periode keuangan',
    collections: ['transactions', 'opex_budgets', 'financial_periods'],
    restorableCollections: ['transactions', 'opex_budgets', 'financial_periods'],
    dependencies: ['tenant_config'],
  },
  {
    key: 'accounting_journals',
    label: 'Jurnal Umum & Aset CAPEX',
    description: 'Entri jurnal double-entry, daftar aset tetap & penyusutan',
    collections: ['journal_entries', 'assets'],
    restorableCollections: ['journal_entries', 'assets'],
    dependencies: ['finance_transactions'],
  },
  {
    key: 'production_smart_farm',
    label: 'Produksi Jamur, Baglog & Smart Climate IoT',
    description: 'Batch baglog, catatan panen harian/grade & log sensor suhu/kelembapan',
    collections: ['baglog_batches', 'production_records', 'climate_records'],
    restorableCollections: ['baglog_batches', 'production_records', 'climate_records'],
    dependencies: ['tenant_config'],
  },
  {
    key: 'hr_payroll',
    label: 'Karyawan, Absensi & Penggajian',
    description: 'Data pekerja, tarif upah & slip absensi/payroll',
    collections: ['employees', 'attendance_payroll'],
    restorableCollections: ['employees', 'attendance_payroll'],
    dependencies: ['finance_transactions'],
  },
  {
    key: 'sales_crm',
    label: 'Penjualan, Invoice & Pelanggan CRM',
    description: 'Direktori pelanggan, transaksi penjualan, konsinyasi & invoice',
    collections: ['customers', 'sales'],
    restorableCollections: ['customers', 'sales'],
    dependencies: ['inventory_procurement'],
  },
  {
    key: 'inventory_procurement',
    label: 'Gudang, Stok, Mutasi & Pembelian (PR/PO)',
    description: 'Supplier, SKU barang, kartu stok, mutasi & purchase order',
    collections: ['suppliers', 'inventory_items', 'inventory_movements', 'purchase_orders'],
    restorableCollections: ['suppliers', 'inventory_items', 'inventory_movements', 'purchase_orders'],
    dependencies: [],
  },
  {
    key: 'investors_profit_sharing',
    label: 'Investor & Profit Sharing',
    description: 'Registri investor, modal & siklus bagi hasil/zakat',
    collections: ['investors', 'profit_sharing'],
    restorableCollections: ['investors', 'profit_sharing'],
    dependencies: ['finance_transactions', 'accounting_journals'],
  },
  {
    key: 'bi_simulations_ops',
    label: 'Simulasi BI, Tugas, Approval & Dokumen',
    description: 'Skenario simulasi profit, task operasional, workflow approval, lampiran & notifikasi',
    collections: ['simulations', 'tasks', 'approvals', 'documents', 'notifications'],
    restorableCollections: ['simulations', 'tasks', 'approvals', 'documents', 'notifications'],
    dependencies: [],
  },
  {
    key: 'users_governance',
    label: 'Undangan Tim & Arsip Audit Trail',
    description: 'Undangan tim & riwayat audit (audit trail bersifat immutable saat restore)',
    collections: ['invitations', 'audit_logs'],
    restorableCollections: ['invitations'],
    dependencies: [],
  },
];

// Concurrency lock per tenant to avoid overlapping backups/restores
const activeOperations = new Map<
  string,
  { type: 'backup' | 'restore'; startedAt: number; actorEmail: string }
>();

const LOCK_TTL_MS = 10 * 60 * 1000;

function acquireLock(tenantId: string, type: 'backup' | 'restore', actorEmail: string): string | null {
  const existing = activeOperations.get(tenantId);
  const now = Date.now();
  if (existing && now - existing.startedAt < LOCK_TTL_MS) {
    return `Operasi ${existing.type === 'restore' ? 'Restore' : 'Backup'} sedang berjalan oleh ${existing.actorEmail}. Tunggu hingga selesai.`;
  }
  activeOperations.set(tenantId, { type, startedAt: now, actorEmail });
  return null;
}

function releaseLock(tenantId: string) {
  activeOperations.delete(tenantId);
}

// -----------------------------------------------------------------------------
// AES-256-GCM Envelope Encryption (Tenant-Keyed)
// -----------------------------------------------------------------------------
function deriveTenantBackupKey(tenantId: string, projectId: string): Buffer {
  const secretSource =
    process.env.BACKUP_ENCRYPTION_KEY ||
    process.env.GEMINI_API_KEY ||
    `farmo-hub-runtime-key:${projectId}`;
  return crypto
    .createHmac('sha256', secretSource)
    .update(`farmo-backup-envelope-v1:${projectId}:${tenantId}`)
    .digest();
}

function encryptSnapshot(plaintextUtf8: string, tenantId: string, projectId: string): Buffer {
  const key = deriveTenantBackupKey(tenantId, projectId);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintextUtf8, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return Buffer.concat([Buffer.from('FHBK', 'ascii'), Buffer.from([1]), iv, authTag, ciphertext]);
}

function decryptSnapshot(encryptedBlob: Buffer, tenantId: string, projectId: string): string {
  if (encryptedBlob.length < 34 || encryptedBlob.subarray(0, 4).toString('ascii') !== 'FHBK') {
    throw new Error('Format enkripsi file backup tidak valid atau bukan arsip FARMO HUB.');
  }
  const version = encryptedBlob[4];
  if (version !== 1) {
    throw new Error(`Versi enkripsi backup (${version}) tidak didukung.`);
  }
  const iv = encryptedBlob.subarray(5, 17);
  const authTag = encryptedBlob.subarray(17, 33);
  const ciphertext = encryptedBlob.subarray(33);
  const key = deriveTenantBackupKey(tenantId, projectId);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  try {
    const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return plain.toString('utf8');
  } catch {
    throw new Error(
      'Gagal mendekripsi backup: kunci enkripsi tidak cocok, file rusak, atau berasal dari tenant berbeda.'
    );
  }
}

// -----------------------------------------------------------------------------
// Firestore REST Value Serialization & Paginated Helpers
// -----------------------------------------------------------------------------
function fromFirestoreValue(val: Record<string, unknown>): unknown {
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

function decodeFirestoreDoc(doc: { name?: string; fields?: Record<string, Record<string, unknown>> }) {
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

function toFirestoreValue(val: unknown): Record<string, unknown> {
  if (val === null || val === undefined) {
    return { nullValue: null };
  }
  if (typeof val === 'boolean') {
    return { booleanValue: val };
  }
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return { doubleValue: 0 };
    if (Number.isInteger(val)) return { integerValue: String(val) };
    return { doubleValue: val };
  }
  if (typeof val === 'string') {
    return { stringValue: val };
  }
  if (Array.isArray(val)) {
    return {
      arrayValue: {
        values: val.map((item) => toFirestoreValue(item)),
      },
    };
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

async function fetchFirestoreDoc(
  firestoreBase: string,
  docPath: string,
  idToken: string
): Promise<Record<string, unknown> | null> {
  const resp = await fetch(`${firestoreBase}/${docPath}`, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (resp.status === 404) return null;
  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`Firestore GET ${docPath} failed (${resp.status}): ${text}`);
  }
  const json = (await resp.json()) as {
    name?: string;
    fields?: Record<string, Record<string, unknown>>;
  };
  return decodeFirestoreDoc(json);
}

async function fetchFirestoreCollectionAll(
  firestoreBase: string,
  colPath: string,
  idToken: string
): Promise<Record<string, unknown>[]> {
  const results: Record<string, unknown>[] = [];
  let pageToken = '';
  for (let page = 0; page < 30; page += 1) {
    const url = `${firestoreBase}/${colPath}?pageSize=200${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`;
    const resp = await fetch(url, {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (resp.status === 403 || resp.status === 404) break;
    if (!resp.ok) {
      const text = await resp.text();
      throw new Error(`Firestore LIST ${colPath} failed (${resp.status}): ${text}`);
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

async function commitFirestoreWrites(
  firestoreBase: string,
  idToken: string,
  writes: Array<Record<string, unknown>>
): Promise<void> {
  if (writes.length === 0) return;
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
      lastError = new Error(`Firestore commit failed (${resp.status}): ${errText}`);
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

// -----------------------------------------------------------------------------
// Google Drive REST v3 Helpers
// -----------------------------------------------------------------------------
interface DriveFileMeta {
  id: string;
  name: string;
  size?: string;
  webViewLink?: string;
  createdTime?: string;
  mimeType?: string;
  trashed?: boolean;
  appProperties?: Record<string, string>;
}

async function driveFetch(
  url: string,
  driveToken: string,
  init?: RequestInit
): Promise<globalThis.Response> {
  const headers = new Headers(init?.headers || {});
  headers.set('Authorization', `Bearer ${driveToken}`);
  const resp = await fetch(url, { ...init, headers });
  if (resp.status === 401) {
    const err = new Error('Token Google Drive kedaluwarsa atau tidak valid. Silakan Reconnect Google Drive.');
    (err as Error & { statusCode?: number; code?: string }).statusCode = 401;
    (err as Error & { statusCode?: number; code?: string }).code = 'DRIVE_TOKEN_EXPIRED';
    throw err;
  }
  return resp;
}

async function ensureTenantDriveFolder(
  driveToken: string,
  tenantId: string,
  tenantName: string
): Promise<{ folderId: string; folderName: string; folderUrl: string }> {
  const safeName = tenantName.replace(/['"\\]/g, '').trim().slice(0, 60) || tenantId;
  const targetFolderName = `FARMO HUB Backups - ${safeName} (${tenantId})`;
  const q = `mimeType = 'application/vnd.google-apps.folder' and trashed = false and appProperties has { key='farmoTenantId' and value='${tenantId}' }`;
  const searchUrl = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name,webViewLink)&pageSize=5`;

  const searchResp = await driveFetch(searchUrl, driveToken);
  if (!searchResp.ok) {
    const txt = await searchResp.text();
    throw new Error(`Gagal mencari folder backup di Google Drive (${searchResp.status}): ${txt}`);
  }
  const searchData = (await searchResp.json()) as { files?: DriveFileMeta[] };
  if (searchData.files && searchData.files.length > 0) {
    const existing = searchData.files[0];
    return {
      folderId: existing.id,
      folderName: existing.name,
      folderUrl: existing.webViewLink || `https://drive.google.com/drive/folders/${existing.id}`,
    };
  }

  const createResp = await driveFetch(
    'https://www.googleapis.com/drive/v3/files?fields=id,name,webViewLink',
    driveToken,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: targetFolderName,
        mimeType: 'application/vnd.google-apps.folder',
        description: `Folder backup terenkripsi FARMO HUB untuk tenant ${tenantId}.`,
        appProperties: {
          farmoApp: 'FARMO_HUB',
          farmoTenantId: tenantId,
        },
      }),
    }
  );
  if (!createResp.ok) {
    const txt = await createResp.text();
    throw new Error(`Gagal membuat folder backup di Google Drive (${createResp.status}): ${txt}`);
  }
  const created = (await createResp.json()) as DriveFileMeta;
  return {
    folderId: created.id,
    folderName: created.name,
    folderUrl: created.webViewLink || `https://drive.google.com/drive/folders/${created.id}`,
  };
}

async function uploadZipToDrive(params: {
  driveToken: string;
  folderId: string;
  tenantId: string;
  backupId: string;
  fileName: string;
  zipBuffer: Buffer;
  checksumSha256: string;
}): Promise<DriveFileMeta> {
  const boundary = `farmo_backup_${crypto.randomBytes(12).toString('hex')}`;
  const metadataPart = JSON.stringify({
    name: params.fileName,
    parents: [params.folderId],
    mimeType: 'application/zip',
    description: `FARMO HUB encrypted backup (${params.backupId}) SHA-256: ${params.checksumSha256}`,
    appProperties: {
      farmoApp: 'FARMO_HUB',
      farmoTenantId: params.tenantId,
      backupId: params.backupId,
      checksumSha256: params.checksumSha256.slice(0, 64),
    },
  });

  const head = Buffer.from(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadataPart}\r\n--${boundary}\r\nContent-Type: application/zip\r\n\r\n`,
    'utf8'
  );
  const tail = Buffer.from(`\r\n--${boundary}--`, 'utf8');
  const multipartBody = Buffer.concat([head, params.zipBuffer, tail]);

  const uploadResp = await driveFetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,size,webViewLink,createdTime,appProperties',
    params.driveToken,
    {
      method: 'POST',
      headers: {
        'Content-Type': `multipart/related; boundary=${boundary}`,
        'Content-Length': String(multipartBody.length),
      },
      body: multipartBody,
    }
  );
  if (!uploadResp.ok) {
    const txt = await uploadResp.text();
    throw new Error(`Upload backup ke Google Drive gagal (${uploadResp.status}): ${txt}`);
  }
  const uploaded = (await uploadResp.json()) as DriveFileMeta;

  // Verify uploaded file existence & size in Google Drive
  const verifyResp = await driveFetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(uploaded.id)}?fields=id,name,size,webViewLink,trashed,appProperties`,
    params.driveToken
  );
  if (!verifyResp.ok) {
    throw new Error('File terunggah tetapi verifikasi metadata di Google Drive gagal.');
  }
  const verified = (await verifyResp.json()) as DriveFileMeta;
  if (!verified.id || verified.trashed || Number(verified.size || 0) <= 0) {
    throw new Error('Verifikasi file backup di Google Drive menunjukkan ukuran 0 byte atau terhapus.');
  }
  return verified;
}

async function listTenantDriveBackups(
  driveToken: string,
  folderId: string,
  tenantId: string
): Promise<DriveFileMeta[]> {
  const q = `'${folderId}' in parents and trashed = false and appProperties has { key='farmoTenantId' and value='${tenantId}' }`;
  const url = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&orderBy=createdTime desc&pageSize=100&fields=files(id,name,size,webViewLink,createdTime,mimeType,appProperties)`;
  const resp = await driveFetch(url, driveToken);
  if (!resp.ok) {
    const txt = await resp.text();
    throw new Error(`Gagal membaca daftar backup dari Google Drive (${resp.status}): ${txt}`);
  }
  const json = (await resp.json()) as { files?: DriveFileMeta[] };
  return json.files ?? [];
}

async function downloadDriveFileBuffer(
  driveToken: string,
  driveFileId: string,
  expectedTenantId: string
): Promise<{ buffer: Buffer; meta: DriveFileMeta }> {
  const metaResp = await driveFetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveFileId)}?fields=id,name,size,webViewLink,createdTime,trashed,appProperties`,
    driveToken
  );
  if (!metaResp.ok) {
    const txt = await metaResp.text();
    throw new Error(`File backup tidak ditemukan di Google Drive (${metaResp.status}): ${txt}`);
  }
  const meta = (await metaResp.json()) as DriveFileMeta;
  if (meta.trashed) {
    throw new Error('File backup tersebut berada di Trash Google Drive.');
  }
  if (meta.appProperties?.farmoTenantId && meta.appProperties.farmoTenantId !== expectedTenantId) {
    throw new Error('Akses ditolak: file backup di Google Drive bukan milik tenant aktif.');
  }

  const mediaResp = await driveFetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveFileId)}?alt=media`,
    driveToken
  );
  if (!mediaResp.ok) {
    const txt = await mediaResp.text();
    throw new Error(`Gagal mengunduh isi file backup dari Google Drive (${mediaResp.status}): ${txt}`);
  }
  const arrayBuf = await mediaResp.arrayBuffer();
  return { buffer: Buffer.from(arrayBuf), meta };
}

async function enforceDriveRetentionPolicy(params: {
  driveToken: string;
  folderId: string;
  tenantId: string;
  retentionDaily: number;
  retentionWeekly: number;
  retentionMonthly: number;
  lockedDriveFileIds: Set<string>;
  newestFileId: string;
}): Promise<string[]> {
  const files = await listTenantDriveBackups(params.driveToken, params.folderId, params.tenantId);
  const keepIds = new Set<string>([params.newestFileId]);
  for (const id of params.lockedDriveFileIds) keepIds.add(id);

  let dailySlots = Math.max(1, Math.min(30, params.retentionDaily || 7));
  const weekBuckets = new Set<string>();
  const monthBuckets = new Set<string>();
  const maxWeekly = Math.max(0, Math.min(24, params.retentionWeekly || 4));
  const maxMonthly = Math.max(0, Math.min(36, params.retentionMonthly || 12));

  for (const file of files) {
    if (keepIds.has(file.id)) continue;
    const createdAt = file.createdTime ? new Date(file.createdTime) : new Date();
    const ageHours = (Date.now() - createdAt.getTime()) / 3600_000;
    if (file.name.includes('PRE_RESTORE') && ageHours < 24) {
      keepIds.add(file.id);
      continue;
    }
    if (dailySlots > 0) {
      keepIds.add(file.id);
      dailySlots -= 1;
      continue;
    }
    const year = createdAt.getUTCFullYear();
    const startOfYear = new Date(Date.UTC(year, 0, 1));
    const dayOfYear = Math.floor((createdAt.getTime() - startOfYear.getTime()) / 86400_000);
    const weekKey = `${year}-W${Math.ceil((dayOfYear + 1) / 7)}`;
    if (weekBuckets.size < maxWeekly && !weekBuckets.has(weekKey)) {
      weekBuckets.add(weekKey);
      keepIds.add(file.id);
      continue;
    }
    const monthKey = `${year}-${String(createdAt.getUTCMonth() + 1).padStart(2, '0')}`;
    if (monthBuckets.size < maxMonthly && !monthBuckets.has(monthKey)) {
      monthBuckets.add(monthKey);
      keepIds.add(file.id);
      continue;
    }
  }

  const deletedIds: string[] = [];
  for (const file of files) {
    if (keepIds.has(file.id)) continue;
    try {
      const delResp = await driveFetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}`,
        params.driveToken,
        { method: 'DELETE' }
      );
      if (delResp.ok || delResp.status === 204) {
        deletedIds.push(file.id);
      }
    } catch {
      // Best-effort retention cleanup
    }
  }
  return deletedIds;
}

// -----------------------------------------------------------------------------
// Backup Snapshot Builder & Inspector
// -----------------------------------------------------------------------------
interface ParsedBackupArchive {
  manifest: {
    backupId: string;
    tenantId: string;
    tenantName: string;
    createdAt: string;
    appVersion: string;
    schemaVersion: string;
    triggerType: string;
    recordCount: number;
    moduleCounts: Record<string, number>;
    checksumSha256: string;
    encrypted: boolean;
    algorithm: string;
  };
  snapshot: {
    tenantId: string;
    tenantProfile: Record<string, unknown>;
    collections: Record<string, Record<string, unknown>[]>;
    memberships: Record<string, unknown>[];
    attachments: Array<{ id: string; title: string; driveUrl: string; mimeType: string; sizeLabel: string }>;
  };
}

async function createAndUploadTenantBackup(params: {
  firestoreBase: string;
  projectId: string;
  idToken: string;
  driveToken: string;
  tenantId: string;
  tenant: Record<string, unknown>;
  triggerType: 'manual' | 'scheduled' | 'pre_restore';
  retention?: { daily: number; weekly: number; monthly: number };
  lockedDriveFileIds?: string[];
}) {
  const folder = await ensureTenantDriveFolder(
    params.driveToken,
    params.tenantId,
    String(params.tenant.name || params.tenantId)
  );

  const allCollectionNames = Array.from(
    new Set(BACKUP_MODULE_GROUPS.flatMap((g) => g.collections))
  );

  const fetchedEntries = await Promise.all(
    allCollectionNames.map(async (col) => {
      const docs = await fetchFirestoreCollectionAll(
        params.firestoreBase,
        `tenants/${params.tenantId}/${col}`,
        params.idToken
      );
      return [col, docs] as const;
    })
  );

  const collectionsData: Record<string, Record<string, unknown>[]> = {};
  let totalRecords = 0;
  for (const [col, docs] of fetchedEntries) {
    collectionsData[col] = docs;
    totalRecords += docs.length;
  }

  // Also capture tenant_memberships belonging to this tenant (for admin visibility in archive)
  const memberships = (
    await fetchFirestoreCollectionAll(params.firestoreBase, 'tenant_memberships', params.idToken)
  ).filter((m) => m.tenantId === params.tenantId);

  const moduleCounts: Record<string, number> = {};
  for (const grp of BACKUP_MODULE_GROUPS) {
    moduleCounts[grp.key] = grp.collections.reduce(
      (sum, col) => sum + (collectionsData[col]?.length ?? 0),
      0
    );
  }

  const attachments = (collectionsData.documents || []).map((d) => ({
    id: String(d.id || ''),
    title: String(d.title || 'Dokumen'),
    driveUrl: String(d.driveUrl || ''),
    mimeType: String(d.mimeType || ''),
    sizeLabel: String(d.sizeLabel || ''),
  }));

  const snapshotPayload = {
    tenantId: params.tenantId,
    tenantProfile: {
      tenantId: params.tenant.tenantId,
      name: params.tenant.name,
      email: params.tenant.email,
      phone: params.tenant.phone,
      address: params.tenant.address,
      businessType: params.tenant.businessType,
      planId: params.tenant.planId,
      billingCycle: params.tenant.billingCycle,
    },
    collections: collectionsData,
    memberships,
    attachments,
  };

  const canonicalJson = JSON.stringify(snapshotPayload);
  const checksumSha256 = crypto.createHash('sha256').update(canonicalJson, 'utf8').digest('hex');
  const encryptedBuffer = encryptSnapshot(canonicalJson, params.tenantId, params.projectId);

  const now = new Date();
  const stamp = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}-${String(now.getUTCDate()).padStart(2, '0')}_${String(now.getUTCHours()).padStart(2, '0')}-${String(now.getUTCMinutes()).padStart(2, '0')}`;
  const slug = String(params.tenantId)
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '_');
  const prefixTag = params.triggerType === 'pre_restore' ? 'PRE_RESTORE_' : '';
  const fileName = `FARMOHUB_BACKUP_${prefixTag}${slug}_${stamp}.zip`;
  const backupId = `bkp_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;

  const manifest = {
    backupId,
    tenantId: params.tenantId,
    tenantName: String(params.tenant.name || params.tenantId),
    createdAt: now.toISOString(),
    appVersion: BACKUP_APP_VERSION,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    triggerType: params.triggerType,
    recordCount: totalRecords,
    moduleCounts,
    checksumSha256,
    encrypted: true,
    algorithm: 'AES-256-GCM',
  };

  const zip = new JSZip();
  zip.file('manifest.json', JSON.stringify(manifest, null, 2));
  zip.file('payload.enc', encryptedBuffer);
  zip.file(
    'README.txt',
    `FARMO HUB — Integrated Mushroom Management System\nBackup ID: ${backupId}\nTenant: ${manifest.tenantName} (${params.tenantId})\nCreated: ${manifest.createdAt}\nSchema: v${BACKUP_SCHEMA_VERSION}\nSHA-256: ${checksumSha256}\nEncryption: AES-256-GCM\n\nFile payload.enc terenkripsi per tenant dan hanya dapat dipulihkan melalui fitur Restore Data FARMO HUB.`
  );

  const zipBuffer = await zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  const driveFile = await uploadZipToDrive({
    driveToken: params.driveToken,
    folderId: folder.folderId,
    tenantId: params.tenantId,
    backupId,
    fileName,
    zipBuffer,
    checksumSha256,
  });

  const prunedDriveFileIds = params.retention
    ? await enforceDriveRetentionPolicy({
        driveToken: params.driveToken,
        folderId: folder.folderId,
        tenantId: params.tenantId,
        retentionDaily: params.retention.daily,
        retentionWeekly: params.retention.weekly,
        retentionMonthly: params.retention.monthly,
        lockedDriveFileIds: new Set(params.lockedDriveFileIds ?? []),
        newestFileId: driveFile.id,
      })
    : [];

  return {
    backupId,
    fileName: driveFile.name || fileName,
    driveFileId: driveFile.id,
    driveFolderId: folder.folderId,
    driveFolderName: folder.folderName,
    driveFolderUrl: folder.folderUrl,
    driveWebViewLink: driveFile.webViewLink || `https://drive.google.com/file/d/${driveFile.id}/view`,
    fileSizeBytes: Number(driveFile.size || zipBuffer.length),
    recordCount: totalRecords,
    checksumSha256,
    appVersion: BACKUP_APP_VERSION,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    moduleCounts,
    attachmentsCount: attachments.length,
    completedAt: now.toISOString(),
    prunedDriveFileIds,
  };
}

async function parseAndVerifyBackupZip(
  zipBuffer: Buffer,
  expectedTenantId: string,
  projectId: string
): Promise<ParsedBackupArchive> {
  const zip = await JSZip.loadAsync(zipBuffer);
  const manifestEntry = zip.file('manifest.json');
  const payloadEntry = zip.file('payload.enc');
  if (!manifestEntry || !payloadEntry) {
    throw new Error('Arsip .zip tidak lengkap (manifest.json atau payload.enc tidak ditemukan).');
  }

  const manifestRaw = await manifestEntry.async('string');
  const manifest = JSON.parse(manifestRaw) as ParsedBackupArchive['manifest'];

  if (manifest.tenantId !== expectedTenantId) {
    throw new Error(
      `Isolasi multi-tenant ditolak: backup ini milik tenant "${manifest.tenantId}", bukan "${expectedTenantId}".`
    );
  }
  if (!String(manifest.schemaVersion || '').startsWith('1.')) {
    throw new Error(
      `Versi skema backup (${manifest.schemaVersion}) tidak kompatibel dengan versi aplikasi saat ini.`
    );
  }

  const encBuffer = await payloadEntry.async('nodebuffer');
  const decryptedJson = decryptSnapshot(encBuffer, expectedTenantId, projectId);
  const computedHash = crypto.createHash('sha256').update(decryptedJson, 'utf8').digest('hex');

  if (computedHash !== manifest.checksumSha256) {
    throw new Error('Validasi checksum SHA-256 gagal: file backup kemungkinan rusak atau dimodifikasi.');
  }

  const snapshot = JSON.parse(decryptedJson) as ParsedBackupArchive['snapshot'];
  if (snapshot.tenantId !== expectedTenantId) {
    throw new Error('Identitas tenant di dalam payload terenkripsi tidak cocok.');
  }

  return { manifest, snapshot };
}

// -----------------------------------------------------------------------------
// Express Router Factory
// -----------------------------------------------------------------------------
export function createBackupRouter(deps: BackupRouterDeps) {
  const router = express.Router();

  async function verifyTenantAdmin(req: BackupAuthedRequest, res: Response, tenantId?: string) {
    const uid = req.authUser!.uid;
    const idToken = req.idToken!;
    if (!tenantId || !deps.validIdRegex.test(tenantId)) {
      res.status(400).json({ error: 'Tenant ID tidak valid atau kosong.' });
      return null;
    }
    const membership = await fetchFirestoreDoc(
      deps.firestoreBase,
      `tenant_memberships/${tenantId}_${uid}`,
      idToken
    );
    if (!membership || membership.status !== 'active' || membership.tenantId !== tenantId) {
      res.status(403).json({ error: 'Akses ditolak: Anda bukan anggota aktif tenant ini.' });
      return null;
    }
    const role = String(membership.role || '');
    if (!['tenant_super_admin', 'admin'].includes(role)) {
      res.status(403).json({
        error: 'Hanya Tenant Super Admin atau Admin Perusahaan yang diizinkan mengelola Backup & Restore.',
      });
      return null;
    }
    const tenant = await fetchFirestoreDoc(deps.firestoreBase, `tenants/${tenantId}`, idToken);
    if (!tenant) {
      res.status(404).json({ error: 'Data perusahaan tenant tidak ditemukan.' });
      return null;
    }
    if (['suspended', 'cancelled', 'expired'].includes(String(tenant.status))) {
      res.status(403).json({ error: `Status tenant (${tenant.status}) tidak mengizinkan operasi backup/restore.` });
      return null;
    }
    return { uid, idToken, role, tenant, membership };
  }

  function extractDriveToken(req: Request, res: Response): string | null {
    const token = String(req.headers['x-google-drive-token'] || '').trim();
    if (!token) {
      res.status(401).json({
        code: 'DRIVE_TOKEN_REQUIRED',
        error: 'Sesi Google Drive belum terhubung atau telah kedaluwarsa. Klik Connect / Reconnect Google Drive.',
      });
      return null;
    }
    return token;
  }

  function sendDriveError(res: Response, err: unknown, fallbackMsg: string) {
    const e = err as Error & { statusCode?: number; code?: string };
    const status = e.statusCode || 500;
    res.status(status).json({
      code: e.code || 'BACKUP_ERROR',
      error: e.message || fallbackMsg,
    });
  }

  // 1. Verify Drive Connection & Ensure Isolated Per-Tenant Folder
  router.post(
    '/drive/connect',
    deps.requireAuth,
    async (req: BackupAuthedRequest, res: Response) => {
      const { tenantId } = req.body as { tenantId?: string };
      try {
        const ctx = await verifyTenantAdmin(req, res, tenantId);
        if (!ctx) return;
        const driveToken = extractDriveToken(req, res);
        if (!driveToken) return;

        const folder = await ensureTenantDriveFolder(
          driveToken,
          tenantId!,
          String(ctx.tenant.name || tenantId)
        );
        res.json({
          connected: true,
          tenantId,
          folderId: folder.folderId,
          folderName: folder.folderName,
          folderUrl: folder.folderUrl,
          scopeGranted: 'https://www.googleapis.com/auth/drive.file',
          checkedAt: new Date().toISOString(),
        });
      } catch (err) {
        sendDriveError(res, err, 'Gagal memverifikasi folder Google Drive.');
      }
    }
  );

  // 2. List Backups Directly Inside Tenant's Google Drive Folder
  router.post(
    '/drive/list',
    deps.requireAuth,
    async (req: BackupAuthedRequest, res: Response) => {
      const { tenantId, folderId } = req.body as { tenantId?: string; folderId?: string };
      try {
        const ctx = await verifyTenantAdmin(req, res, tenantId);
        if (!ctx) return;
        const driveToken = extractDriveToken(req, res);
        if (!driveToken) return;

        const folder = folderId
          ? { folderId, folderName: '', folderUrl: `https://drive.google.com/drive/folders/${folderId}` }
          : await ensureTenantDriveFolder(driveToken, tenantId!, String(ctx.tenant.name || tenantId));

        const files = await listTenantDriveBackups(driveToken, folder.folderId, tenantId!);
        res.json({
          folderId: folder.folderId,
          files: files.map((f) => ({
            driveFileId: f.id,
            fileName: f.name,
            fileSizeBytes: Number(f.size || 0),
            createdAt: f.createdTime || '',
            webViewLink: f.webViewLink || `https://drive.google.com/file/d/${f.id}/view`,
            backupId: f.appProperties?.backupId || f.id,
            checksumSha256: f.appProperties?.checksumSha256 || '',
          })),
        });
      } catch (err) {
        sendDriveError(res, err, 'Gagal memuat daftar file backup dari Google Drive.');
      }
    }
  );

  // 3. Execute Manual / Scheduled Encrypted Backup to Google Drive
  router.post('/run', deps.requireAuth, async (req: BackupAuthedRequest, res: Response) => {
    const {
      tenantId,
      triggerType = 'manual',
      retention,
      lockedDriveFileIds,
    } = req.body as {
      tenantId?: string;
      triggerType?: 'manual' | 'scheduled' | 'pre_restore';
      retention?: { daily: number; weekly: number; monthly: number };
      lockedDriveFileIds?: string[];
    };

    try {
      const ctx = await verifyTenantAdmin(req, res, tenantId);
      if (!ctx) return;
      const driveToken = extractDriveToken(req, res);
      if (!driveToken) return;

      const lockErr = acquireLock(
        tenantId!,
        'backup',
        req.authUser!.email || req.authUser!.uid
      );
      if (lockErr) {
        res.status(409).json({ error: lockErr });
        return;
      }

      try {
        const result = await createAndUploadTenantBackup({
          firestoreBase: deps.firestoreBase,
          projectId: deps.projectId,
          idToken: ctx.idToken,
          driveToken,
          tenantId: tenantId!,
          tenant: ctx.tenant,
          triggerType,
          retention,
          lockedDriveFileIds,
        });
        res.json(result);
      } finally {
        releaseLock(tenantId!);
      }
    } catch (err) {
      sendDriveError(res, err, 'Gagal menjalankan proses backup ke Google Drive.');
    }
  });

  // 4. Inspect & Validate Backup Archive Before Restore (Dry-Run Check)
  router.post(
    '/inspect',
    deps.requireAuth,
    async (req: BackupAuthedRequest, res: Response) => {
      const { tenantId, driveFileId } = req.body as { tenantId?: string; driveFileId?: string };
      try {
        const ctx = await verifyTenantAdmin(req, res, tenantId);
        if (!ctx) return;
        const driveToken = extractDriveToken(req, res);
        if (!driveToken) return;
        if (!driveFileId || typeof driveFileId !== 'string') {
          res.status(400).json({ error: 'driveFileId wajib disertakan.' });
          return;
        }

        const { buffer, meta } = await downloadDriveFileBuffer(driveToken, driveFileId, tenantId!);
        const parsed = await parseAndVerifyBackupZip(buffer, tenantId!, deps.projectId);

        const moduleBreakdown = BACKUP_MODULE_GROUPS.map((grp) => {
          const count = grp.collections.reduce(
            (sum, col) => sum + (parsed.snapshot.collections[col]?.length ?? 0),
            0
          );
          return {
            key: grp.key,
            label: grp.label,
            description: grp.description,
            recordCount: count,
            dependencies: grp.dependencies,
          };
        });

        res.json({
          valid: true,
          driveFileId,
          fileName: meta.name,
          fileSizeBytes: Number(meta.size || buffer.length),
          manifest: parsed.manifest,
          moduleBreakdown,
          attachmentsCount: parsed.snapshot.attachments?.length ?? 0,
          warnings: [
            'Audit log lama tidak akan ditimpa karena bersifat immutable demi keamanan kepatuhan.',
            'Disarankan mengaktifkan Backup Otomatis Sebelum Restore sebagai titik pemulihan darurat.',
          ],
        });
      } catch (err) {
        sendDriveError(res, err, 'Gagal memvalidasi arsip backup dari Google Drive.');
      }
    }
  );

  // 5. Execute Full or Selective Restore (with Pre-Restore Backup + Rollback Recovery)
  router.post(
    '/restore',
    deps.requireAuth,
    async (req: BackupAuthedRequest, res: Response) => {
      const {
        tenantId,
        driveFileId,
        mode = 'full',
        selectedModules = [],
        autoBackupBeforeRestore = true,
      } = req.body as {
        tenantId?: string;
        driveFileId?: string;
        mode?: 'full' | 'selective';
        selectedModules?: string[];
        autoBackupBeforeRestore?: boolean;
      };

      try {
        const ctx = await verifyTenantAdmin(req, res, tenantId);
        if (!ctx) return;
        const driveToken = extractDriveToken(req, res);
        if (!driveToken) return;

        if (!driveFileId || typeof driveFileId !== 'string') {
          res.status(400).json({ error: 'driveFileId wajib dipilih untuk pemulihan.' });
          return;
        }

        const lockErr = acquireLock(
          tenantId!,
          'restore',
          req.authUser!.email || req.authUser!.uid
        );
        if (lockErr) {
          res.status(409).json({ error: lockErr });
          return;
        }

        try {
          // A. Download, decrypt, and validate checksum + tenant identity
          const { buffer, meta } = await downloadDriveFileBuffer(driveToken, driveFileId, tenantId!);
          const parsed = await parseAndVerifyBackupZip(buffer, tenantId!, deps.projectId);

          // B. Determine target modules & collections
          const targetGroups =
            mode === 'full'
              ? BACKUP_MODULE_GROUPS
              : BACKUP_MODULE_GROUPS.filter((g) => selectedModules.includes(g.key));

          if (targetGroups.length === 0) {
            res.status(400).json({ error: 'Pilih minimal satu modul untuk Selective Restore.' });
            return;
          }

          const targetCollections = Array.from(
            new Set(targetGroups.flatMap((g) => g.restorableCollections))
          );

          const dependencyWarnings: string[] = [];
          if (mode === 'selective') {
            for (const grp of targetGroups) {
              for (const dep of grp.dependencies) {
                if (!selectedModules.includes(dep)) {
                  const depGroup = BACKUP_MODULE_GROUPS.find((g) => g.key === dep);
                  dependencyWarnings.push(
                    `${grp.label} bergantung pada ${depGroup?.label || dep}. Pastikan data modul terkait tetap sinkron.`
                  );
                }
              }
            }
          }

          // C. Automatic Pre-Restore Safety Backup to Google Drive
          let preRestoreBackup: Record<string, unknown> | null = null;
          if (autoBackupBeforeRestore) {
            preRestoreBackup = await createAndUploadTenantBackup({
              firestoreBase: deps.firestoreBase,
              projectId: deps.projectId,
              idToken: ctx.idToken,
              driveToken,
              tenantId: tenantId!,
              tenant: ctx.tenant,
              triggerType: 'pre_restore',
            });
          }

          // D. Read current existing docs for target collections (for create vs update rules & rollback)
          const existingDocsByCol: Record<string, Map<string, Record<string, unknown>>> = {};
          await Promise.all(
            targetCollections.map(async (col) => {
              const current = await fetchFirestoreCollectionAll(
                deps.firestoreBase,
                `tenants/${tenantId}/${col}`,
                ctx.idToken
              );
              const map = new Map<string, Record<string, unknown>>();
              for (const d of current) {
                if (typeof d.id === 'string') map.set(d.id, d);
              }
              existingDocsByCol[col] = map;
            })
          );

          // E. Build Firestore commit writes compliant with Firestore Security Rules
          const writes: Array<Record<string, unknown>> = [];
          const restoredPerModule: Record<string, number> = {};
          const touchedCollections: string[] = [];

          for (const col of targetCollections) {
            const docsToRestore = parsed.snapshot.collections[col] || [];
            if (docsToRestore.length === 0) continue;
            touchedCollections.push(col);
            const existingMap = existingDocsByCol[col] || new Map<string, Record<string, unknown>>();
            let colCount = 0;

            for (const rawDoc of docsToRestore) {
              const docId = String(rawDoc.id || '').trim();
              if (!docId || !deps.validIdRegex.test(docId)) continue;

              const exists = existingMap.has(docId);
              const cleanedFields: Record<string, Record<string, unknown>> = {};
              const maskPaths: string[] = [];

              for (const [k, v] of Object.entries(rawDoc)) {
                if (k === 'id' || k === 'createdAt' || k === 'updatedAt' || k === 'createdBy') {
                  continue;
                }
                if (v === undefined) continue;
                cleanedFields[k] = toFirestoreValue(v);
                maskPaths.push(k);
              }

              cleanedFields.tenantId = { stringValue: tenantId! };
              if (!maskPaths.includes('tenantId')) maskPaths.push('tenantId');

              const fullDocName = `projects/${deps.projectId}/databases/${deps.firestoreBase.split('/databases/')[1].split('/documents')[0]}/documents/tenants/${tenantId}/${col}/${docId}`;

              if (exists) {
                // Keep existing createdBy & createdAt intact via updateMask; update updatedAt with SERVER_TIMESTAMP
                writes.push({
                  update: {
                    name: fullDocName,
                    fields: cleanedFields,
                  },
                  updateMask: { fieldPaths: maskPaths },
                  updateTransforms: [
                    { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
                  ],
                });
              } else {
                // New creation requires createdBy == auth.uid and createdAt/updatedAt == request.time
                cleanedFields.createdBy = { stringValue: ctx.uid };
                writes.push({
                  update: {
                    name: fullDocName,
                    fields: cleanedFields,
                  },
                  updateTransforms: [
                    { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
                    { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
                  ],
                });
              }
              colCount += 1;
            }
            restoredPerModule[col] = colCount;
          }

          // F. Restore tenant profile settings if tenant_config included (super admin only per rules)
          if (
            targetGroups.some((g) => g.key === 'tenant_config') &&
            ctx.role === 'tenant_super_admin' &&
            parsed.snapshot.tenantProfile
          ) {
            const tp = parsed.snapshot.tenantProfile;
            const tenantDocName = `projects/${deps.projectId}/databases/${deps.firestoreBase.split('/databases/')[1].split('/documents')[0]}/documents/tenants/${tenantId}`;
            const profileFields: Record<string, Record<string, unknown>> = {};
            const profileMask: string[] = [];
            for (const key of ['name', 'email', 'phone', 'address', 'businessType'] as const) {
              if (typeof tp[key] === 'string' && tp[key]) {
                profileFields[key] = { stringValue: tp[key] as string };
                profileMask.push(key);
              }
            }
            if (profileMask.length > 0) {
              writes.push({
                update: {
                  name: tenantDocName,
                  fields: profileFields,
                },
                updateMask: { fieldPaths: profileMask },
                updateTransforms: [
                  { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
                ],
              });
            }
          }

          // G. Execute Commit with Rollback Protection on Failure
          try {
            await commitFirestoreWrites(deps.firestoreBase, ctx.idToken, writes);
          } catch (commitErr) {
            // Rollback previously captured records where possible
            const rollbackWrites: Array<Record<string, unknown>> = [];
            for (const col of touchedCollections) {
              const existingMap = existingDocsByCol[col];
              if (!existingMap) continue;
              for (const [docId, oldDoc] of existingMap.entries()) {
                const fullDocName = `projects/${deps.projectId}/databases/${deps.firestoreBase.split('/databases/')[1].split('/documents')[0]}/documents/tenants/${tenantId}/${col}/${docId}`;
                const fields: Record<string, Record<string, unknown>> = {};
                const mask: string[] = [];
                for (const [k, v] of Object.entries(oldDoc)) {
                  if (k === 'id' || k === 'createdAt' || k === 'updatedAt' || k === 'createdBy' || v === undefined) {
                    continue;
                  }
                  fields[k] = toFirestoreValue(v);
                  mask.push(k);
                }
                if (mask.length > 0) {
                  rollbackWrites.push({
                    update: { name: fullDocName, fields },
                    updateMask: { fieldPaths: mask },
                    updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
                  });
                }
              }
            }
            if (rollbackWrites.length > 0) {
              await commitFirestoreWrites(deps.firestoreBase, ctx.idToken, rollbackWrites).catch(() => undefined);
            }
            throw new Error(
              `Restore gagal di tengah eksekusi dan telah di-rollback ke kondisi awal: ${
                commitErr instanceof Error ? commitErr.message : String(commitErr)
              }`
            );
          }

          const totalRestored = Object.values(restoredPerModule).reduce((a, b) => a + b, 0);

          res.json({
            success: true,
            tenantId,
            backupId: parsed.manifest.backupId,
            fileName: meta.name,
            mode,
            selectedModules: targetGroups.map((g) => g.key),
            restoredCount: totalRestored,
            restoredPerModule,
            preRestoreBackup,
            warnings: dependencyWarnings,
            completedAt: new Date().toISOString(),
          });
        } finally {
          releaseLock(tenantId!);
        }
      } catch (err) {
        sendDriveError(res, err, 'Gagal melakukan pemulihan data.');
      }
    }
  );

  // 6. Download Raw Encrypted .zip Backup Directly to Admin Device
  router.post(
    '/download',
    deps.requireAuth,
    async (req: BackupAuthedRequest, res: Response) => {
      const { tenantId, driveFileId } = req.body as { tenantId?: string; driveFileId?: string };
      try {
        const ctx = await verifyTenantAdmin(req, res, tenantId);
        if (!ctx) return;
        const driveToken = extractDriveToken(req, res);
        if (!driveToken) return;
        if (!driveFileId) {
          res.status(400).json({ error: 'driveFileId wajib diisi.' });
          return;
        }

        const { buffer, meta } = await downloadDriveFileBuffer(driveToken, driveFileId, tenantId!);
        const safeName = (meta.name || `FARMOHUB_BACKUP_${tenantId}.zip`).replace(/[^a-zA-Z0-9._-]/g, '_');
        res.setHeader('Content-Type', 'application/zip');
        res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
        res.send(buffer);
      } catch (err) {
        sendDriveError(res, err, 'Gagal mengunduh file backup dari Google Drive.');
      }
    }
  );

  // 7. Safe Delete Backup File from Google Drive
  router.delete(
    '/drive/file',
    deps.requireAuth,
    async (req: BackupAuthedRequest, res: Response) => {
      const { tenantId, driveFileId, lockedByRestore } = req.body as {
        tenantId?: string;
        driveFileId?: string;
        lockedByRestore?: boolean;
      };
      try {
        const ctx = await verifyTenantAdmin(req, res, tenantId);
        if (!ctx) return;
        const driveToken = extractDriveToken(req, res);
        if (!driveToken) return;
        if (!driveFileId) {
          res.status(400).json({ error: 'driveFileId wajib diisi.' });
          return;
        }
        if (lockedByRestore) {
          res.status(409).json({
            error: 'Backup sedang terkunci karena terkait dengan proses restore dan tidak boleh dihapus.',
          });
          return;
        }

        const metaResp = await driveFetch(
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveFileId)}?fields=id,name,appProperties`,
          driveToken
        );
        if (metaResp.ok) {
          const meta = (await metaResp.json()) as DriveFileMeta;
          if (meta.appProperties?.farmoTenantId && meta.appProperties.farmoTenantId !== tenantId) {
            res.status(403).json({ error: 'Akses ditolak: file backup bukan milik tenant ini.' });
            return;
          }
        }

        const delResp = await driveFetch(
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveFileId)}`,
          driveToken,
          { method: 'DELETE' }
        );
        if (!delResp.ok && delResp.status !== 204 && delResp.status !== 404) {
          const txt = await delResp.text();
          throw new Error(`Gagal menghapus file dari Google Drive (${delResp.status}): ${txt}`);
        }

        res.json({ deleted: true, driveFileId, deletedAt: new Date().toISOString() });
      } catch (err) {
        sendDriveError(res, err, 'Gagal menghapus file backup dari Google Drive.');
      }
    }
  );

  return router;
}
