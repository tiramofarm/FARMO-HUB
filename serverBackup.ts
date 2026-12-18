import express, { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import JSZip from 'jszip';
import { DecodedIdToken } from 'firebase-admin/auth';
import {
  commitFirestoreWrites,
  fetchFirestoreCollectionAll,
  fetchFirestoreDoc,
  FirestoreWrite,
  isTenantOperationalDoc,
  toFields,
  toFirestoreValue,
} from './serverFirestoreRest.js';
import { getRequestId, logServerError, sanitizeErrorMessage } from './serverErrorHandler.js';
import { DEFAULT_TX_TYPES_META } from './serverMasterData.js';
import { attachPlatformRecoveryRoutes } from './serverPlatformRecovery.js';

export interface BackupRouterDeps {
  projectId: string;
  firestoreBase: string;
  validIdRegex: RegExp;
  requireAuth: (req: BackupAuthedRequest, res: Response, next: NextFunction) => Promise<void> | void;
}

export interface BackupAuthedRequest extends Request {
  requestId?: string;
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

export const BACKUP_APP_VERSION = '2.5.0';
export const BACKUP_SCHEMA_VERSION = '1.1.0';

export const MODULE_RESET_IMPACT_WARNINGS: Record<string, string> = {
  tenant_config:
    'Menghapus Master Data (COA, Kumbung, Produk, 9 Jenis Transaksi) memengaruhi seluruh modul akuntansi, produksi, dan penjualan. Wajib aktifkan pemulihan Master Data standar.',
  finance_transactions:
    'Menghapus Transaksi Keuangan akan memengaruhi saldo Kas, Laba Rugi, Arus Kas, Piutang/Utang, Rekonsiliasi, dan dasar perhitungan Profit Sharing.',
  accounting_journals:
    'Menghapus Jurnal Umum & Aset CAPEX akan mengosongkan Buku Besar, Neraca, dan jadwal penyusutan aset.',
  production_smart_farm:
    'Menghapus data Produksi, Baglog & Smart Climate akan menghilangkan histori panen, produktivitas kumbung, dan analitik iklim.',
  hr_payroll:
    'Menghapus data Karyawan & Payroll akan menghilangkan riwayat upah dan absensi pekerja (transaksi kas yang sudah diposting tetap tersisa kecuali modul Transaksi juga direset).',
  sales_crm:
    'Menghapus Penjualan & Pelanggan akan mengosongkan omzet penjualan Tiramo dan piutang pelanggan.',
  inventory_procurement:
    'Menghapus Gudang, Mutasi Stok & Purchase Order akan menghilangkan saldo stok SKU dan riwayat pembelian.',
  investors_profit_sharing:
    'Menghapus data Investor & Profit Sharing akan menghapus registrasi modal investor dan histori siklus bagi hasil.',
  bi_simulations_ops:
    'Menghapus Simulasi BI, Tugas, Approval, Lampiran & Notifikasi operasional.',
  users_governance:
    'Menghapus undangan tim tertunda (keanggotaan aktif & audit log tetap terlindungi).',
};

const HARD_DEPENDENCY_REASONS: Record<string, Record<string, string>> = {
  accounting_journals: {
    finance_transactions:
      'Jurnal Umum & Aset CAPEX merujuk langsung pada ID Transaksi Keuangan. Memulihkan Jurnal tanpa Transaksi Keuangan akan menyebabkan selisih Buku Besar dan Neraca.',
  },
  hr_payroll: {
    finance_transactions:
      'Slip Penggajian terhubung ke pencatatan biaya upah di Transaksi Keuangan. Sertakan Transaksi Keuangan agar laporan Arus Kas & Laba Rugi tetap konsisten.',
  },
  sales_crm: {
    inventory_procurement:
      'Transaksi Penjualan & Invoice merujuk pada mutasi stok Gudang. Sertakan Gudang & Stok agar kartu stok tetap akurat.',
  },
  investors_profit_sharing: {
    finance_transactions:
      'Siklus Profit Sharing & Zakat 2,5% dihitung dari Transaksi Keuangan. Sertakan Transaksi Keuangan agar pembagian hasil tetap tervalidasi.',
    accounting_journals:
      'Siklus Profit Sharing bergantung pada saldo ekuitas & jurnal akuntansi. Sertakan Jurnal Umum & Aset CAPEX.',
  },
};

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

// Concurrency lock per tenant to avoid overlapping backups/restores/resets
const activeOperations = new Map<
  string,
  { type: 'backup' | 'restore' | 'reset'; startedAt: number; actorEmail: string }
>();

const LOCK_TTL_MS = 10 * 60 * 1000;

function acquireLock(tenantId: string, type: 'backup' | 'restore' | 'reset', actorEmail: string): string | null {
  const existing = activeOperations.get(tenantId);
  const now = Date.now();
  if (existing && now - existing.startedAt < LOCK_TTL_MS) {
    const label = existing.type === 'restore' ? 'Restore' : existing.type === 'reset' ? 'Reset Data' : 'Backup';
    return `Operasi ${label} sedang berjalan oleh ${existing.actorEmail}. Tunggu hingga selesai.`;
  }
  activeOperations.set(tenantId, { type, startedAt: now, actorEmail });
  return null;
}

function releaseLock(tenantId: string) {
  activeOperations.delete(tenantId);
}

const MAX_LOCAL_BACKUP_BYTES = 3.5 * 1024 * 1024; // 3.5 MB decoded (safe for Vercel 4.5 MB limit with base64 overhead)

const PROTECTED_DOC_IDS_BY_COLLECTION: Record<string, Set<string>> = {
  master_items: new Set(['seed_sentinel', 'tenant_branding']),
};

const SUPER_ADMIN_ONLY_DELETE_COLLECTIONS = new Set(['investors', 'profit_sharing']);

const OPERATIONAL_RESET_COLLECTIONS = [
  'transactions',
  'journal_entries',
  'opex_budgets',
  'financial_periods',
  'assets',
  'baglog_batches',
  'production_records',
  'climate_records',
  'attendance_payroll',
  'sales',
  'inventory_movements',
  'purchase_orders',
  'profit_sharing',
  'simulations',
  'tasks',
  'approvals',
  'documents',
  'notifications',
];

const ALWAYS_PROTECTED_LABELS = [
  'Audit Log Tenant (audit_logs — immutable)',
  'Riwayat Restore (restore_jobs — immutable)',
  'Riwayat & Koneksi Backup Google Drive',
  'Profil Perusahaan, Langganan & Anggota Tim (tenant_memberships)',
  'Akun Founder, Platform Settings & Seluruh Tenant Lain',
];

function stripDangerousKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stripDangerousKeys);
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      out[k] = stripDangerousKeys(v);
    }
    return out;
  }
  return value;
}

function getFirestoreDbId(firestoreBase: string): string {
  return firestoreBase.split('/databases/')[1].split('/documents')[0];
}

function buildFullDocName(projectId: string, firestoreBase: string, relDocPath: string): string {
  return `projects/${projectId}/databases/${getFirestoreDbId(firestoreBase)}/documents/${relDocPath}`;
}

function buildTenantAuditWrite(params: {
  projectId: string;
  firestoreBase: string;
  tenantId: string;
  actorUid: string;
  actorEmail: string;
  role: string;
  module: string;
  action: string;
  beforeValue: string;
  afterValue: string;
  reason: string;
}): FirestoreWrite {
  const auditId = `taudit_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  return {
    update: {
      name: buildFullDocName(params.projectId, params.firestoreBase, `tenants/${params.tenantId}/audit_logs/${auditId}`),
      fields: toFields({
        tenantId: params.tenantId,
        actorUid: params.actorUid,
        actorEmail: params.actorEmail,
        role: params.role.slice(0, 60),
        module: params.module.slice(0, 60),
        action: params.action.slice(0, 80),
        beforeValue: params.beforeValue.slice(0, 800),
        afterValue: params.afterValue.slice(0, 800),
        reason: params.reason.slice(0, 300),
      }),
    },
    updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
  };
}

function buildDefaultMasterSeedWrites(params: {
  projectId: string;
  firestoreBase: string;
  tenantId: string;
  uid: string;
}): FirestoreWrite[] {
  const coreSeeds = [
    { id: 'coa_1101', itemType: 'account', code: '1101', name: 'Kas Operasional', subType: 'Asset', meta: 'Debit Normal' },
    { id: 'coa_1102', itemType: 'account', code: '1102', name: 'Bank Usaha', subType: 'Asset', meta: 'Debit Normal' },
    { id: 'coa_1201', itemType: 'account', code: '1201', name: 'Piutang Usaha', subType: 'Asset', meta: 'Debit Normal' },
    { id: 'coa_1501', itemType: 'account', code: '1501', name: 'Aset Tetap & Kumbung', subType: 'Asset', meta: 'CAPEX' },
    { id: 'coa_2101', itemType: 'account', code: '2101', name: 'Utang Upah & Supplier', subType: 'Liability', meta: 'Credit Normal' },
    { id: 'coa_3101', itemType: 'account', code: '3101', name: 'Modal Investor', subType: 'Equity', meta: 'Credit Normal' },
    { id: 'coa_4101', itemType: 'account', code: '4101', name: 'Pendapatan Penjualan Jamur', subType: 'Revenue', meta: 'Credit Normal' },
    { id: 'coa_5101', itemType: 'account', code: '5101', name: 'Biaya Pembelian Baglog', subType: 'Expense', meta: 'COGS' },
    { id: 'coa_5201', itemType: 'account', code: '5201', name: 'Biaya Tenaga Kerja & Panen', subType: 'Expense', meta: 'OPEX' },
    { id: 'coa_5301', itemType: 'account', code: '5301', name: 'Biaya Listrik, Air & Misting', subType: 'Expense', meta: 'OPEX' },
    { id: 'kumbung_1', itemType: 'kumbung', code: 'KMB-01', name: 'Kumbung 1 (Produksi Utama)', subType: 'Kapasitas 5.000 Baglog', meta: 'Target 24°C / 85% RH' },
    { id: 'kumbung_2', itemType: 'kumbung', code: 'KMB-02', name: 'Kumbung 2 (Inkubasi & Panen)', subType: 'Kapasitas 5.000 Baglog', meta: 'Target 24°C / 85% RH' },
    { id: 'prod_tiram_a', itemType: 'product', code: 'JTP-A', name: 'Jamur Tiram Putih Grade A', subType: 'Kg', meta: 'Harga Acuan Rp 16.000/kg' },
    { id: 'prod_tiram_b', itemType: 'product', code: 'JTP-B', name: 'Jamur Tiram Putih Grade B', subType: 'Kg', meta: 'Harga Acuan Rp 13.000/kg' },
  ];

  const writes: FirestoreWrite[] = [];

  for (const seed of coreSeeds) {
    writes.push({
      update: {
        name: buildFullDocName(params.projectId, params.firestoreBase, `tenants/${params.tenantId}/master_items/${seed.id}`),
        fields: toFields({
          tenantId: params.tenantId,
          createdBy: params.uid,
          itemType: seed.itemType,
          code: seed.code,
          name: seed.name,
          subType: seed.subType,
          meta: seed.meta,
          active: true,
        }),
      },
      updateTransforms: [
        { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
        { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
      ],
    });
  }

  // Re-seed all 9 standardized Master Data Jenis Transaksi (UTG, KSB, MDL, PTG, CPX, OPX, PMD, PJL, REK)
  for (const def of Object.values(DEFAULT_TX_TYPES_META)) {
    writes.push({
      update: {
        name: buildFullDocName(params.projectId, params.firestoreBase, `tenants/${params.tenantId}/master_items/${def.id}`),
        fields: toFields({
          tenantId: params.tenantId,
          createdBy: params.uid,
          itemType: 'tx_type',
          code: def.code,
          name: def.name,
          subType: def.group,
          meta: JSON.stringify({
            kind: def.kind,
            description: def.description,
            debitAccountCode: def.debitAccountCode,
            debitAccountName: def.debitAccountName,
            creditAccountCode: def.creditAccountCode,
            creditAccountName: def.creditAccountName,
            affectsCash: def.affectsCash,
            affectsPnl: def.affectsPnl,
            affectsAsset: def.affectsAsset,
            affectsLiability: def.affectsLiability,
            affectsEquity: def.affectsEquity,
            requiresDescription: def.requiresDescription,
            requiresParty: def.requiresParty,
          }),
          active: true,
        }),
      },
      updateTransforms: [
        { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
        { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
      ],
    });
  }

  return writes;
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

// Firestore REST helpers imported from ./serverFirestoreRest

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

async function listTenantDriveFolders(
  driveToken: string,
  tenantId: string
): Promise<Array<{ folderId: string; folderName: string; folderUrl: string; createdAt: string }>> {
  const q = `mimeType = 'application/vnd.google-apps.folder' and trashed = false and appProperties has { key='farmoTenantId' and value='${tenantId}' }`;
  const url = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&orderBy=createdTime desc&fields=files(id,name,webViewLink,createdTime)&pageSize=25`;
  const resp = await driveFetch(url, driveToken);
  if (!resp.ok) {
    const txt = await resp.text();
    throw new Error(`Gagal memuat daftar folder Google Drive (${resp.status}): ${txt}`);
  }
  const data = (await resp.json()) as { files?: DriveFileMeta[] };
  return (data.files || []).map((f) => ({
    folderId: f.id,
    folderName: f.name,
    folderUrl: f.webViewLink || `https://drive.google.com/drive/folders/${f.id}`,
    createdAt: f.createdTime || '',
  }));
}

async function createCustomTenantDriveFolder(
  driveToken: string,
  tenantId: string,
  folderName: string
): Promise<{ folderId: string; folderName: string; folderUrl: string; createdAt: string }> {
  const cleanName = folderName.replace(/['"\\<>]/g, '').trim().slice(0, 80);
  if (cleanName.length < 2) {
    const err = new Error('Nama folder tujuan Google Drive minimal 2 karakter.');
    (err as Error & { statusCode?: number }).statusCode = 400;
    throw err;
  }
  const createResp = await driveFetch(
    'https://www.googleapis.com/drive/v3/files?fields=id,name,webViewLink,createdTime',
    driveToken,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: cleanName,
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
    throw new Error(`Gagal membuat folder baru di Google Drive (${createResp.status}): ${txt}`);
  }
  const created = (await createResp.json()) as DriveFileMeta;
  return {
    folderId: created.id,
    folderName: created.name,
    folderUrl: created.webViewLink || `https://drive.google.com/drive/folders/${created.id}`,
    createdAt: created.createdTime || new Date().toISOString(),
  };
}

async function resolveTargetDriveFolder(
  driveToken: string,
  tenantId: string,
  tenantName: string,
  requestedFolderId?: string
): Promise<{ folderId: string; folderName: string; folderUrl: string }> {
  if (requestedFolderId && requestedFolderId.trim()) {
    const resp = await driveFetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(requestedFolderId.trim())}?fields=id,name,webViewLink,trashed,mimeType,appProperties`,
      driveToken
    );
    if (resp.ok) {
      const meta = (await resp.json()) as DriveFileMeta;
      if (
        meta.id &&
        !meta.trashed &&
        meta.mimeType === 'application/vnd.google-apps.folder' &&
        (!meta.appProperties?.farmoTenantId || meta.appProperties.farmoTenantId === tenantId)
      ) {
        return {
          folderId: meta.id,
          folderName: meta.name,
          folderUrl: meta.webViewLink || `https://drive.google.com/drive/folders/${meta.id}`,
        };
      }
    }
  }
  return ensureTenantDriveFolder(driveToken, tenantId, tenantName);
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

async function buildTenantSnapshotBundle(params: {
  firestoreBase: string;
  projectId: string;
  idToken: string;
  tenantId: string;
  tenant: Record<string, unknown>;
  triggerType: 'manual' | 'scheduled' | 'pre_restore' | 'pre_reset' | 'local_export';
  createdByEmail?: string;
}) {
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
  const prefixTag =
    params.triggerType === 'pre_restore'
      ? 'PRE_RESTORE_'
      : params.triggerType === 'pre_reset'
        ? 'PRE_RESET_'
        : params.triggerType === 'local_export'
          ? 'LOCAL_'
          : '';
  const zipFileName = `FARMOHUB_BACKUP_${prefixTag}${slug}_${stamp}.zip`;
  const jsonFileName = `FARMOHUB_SNAPSHOT_${prefixTag}${slug}_${stamp}.json`;
  const backupId = `bkp_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;

  const manifest = {
    backupId,
    tenantId: params.tenantId,
    tenantName: String(params.tenant.name || params.tenantId),
    backupType: params.triggerType,
    createdAt: now.toISOString(),
    createdBy: params.createdByEmail || String(params.tenant.ownerEmail || 'system'),
    appVersion: BACKUP_APP_VERSION,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    triggerType: params.triggerType,
    totalCollections: allCollectionNames.length,
    totalDocuments: totalRecords,
    recordCount: totalRecords,
    moduleCounts,
    checksumSha256,
    encrypted: true,
    algorithm: 'AES-256-GCM',
    status: 'verified',
  };

  const zip = new JSZip();
  zip.file('manifest.json', JSON.stringify(manifest, null, 2));
  zip.file('payload.enc', encryptedBuffer);
  zip.file(
    'README.txt',
    `FARMO HUB — Integrated Mushroom Management System\nBackup ID: ${backupId}\nTenant: ${manifest.tenantName} (${params.tenantId})\nCreated: ${manifest.createdAt}\nCreated By: ${manifest.createdBy}\nCollections: ${manifest.totalCollections} · Documents: ${manifest.totalDocuments}\nSchema: v${BACKUP_SCHEMA_VERSION}\nSHA-256: ${checksumSha256}\nEncryption: AES-256-GCM\n\nFile payload.enc terenkripsi per tenant dan hanya dapat dipulihkan melalui fitur Restore Data FARMO HUB.`
  );

  const zipBuffer = await zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  return {
    backupId,
    zipFileName,
    jsonFileName,
    zipBuffer,
    manifest,
    snapshotPayload,
    totalCollections: allCollectionNames.length,
    totalRecords,
    checksumSha256,
    moduleCounts,
    attachmentsCount: attachments.length,
    createdAt: now.toISOString(),
  };
}

async function createAndUploadTenantBackup(params: {
  firestoreBase: string;
  projectId: string;
  idToken: string;
  driveToken: string;
  tenantId: string;
  tenant: Record<string, unknown>;
  triggerType: 'manual' | 'scheduled' | 'pre_restore' | 'pre_reset';
  createdByEmail?: string;
  folderId?: string;
  retention?: { daily: number; weekly: number; monthly: number };
  lockedDriveFileIds?: string[];
}) {
  const folder = await resolveTargetDriveFolder(
    params.driveToken,
    params.tenantId,
    String(params.tenant.name || params.tenantId),
    params.folderId
  );

  const bundle = await buildTenantSnapshotBundle({
    firestoreBase: params.firestoreBase,
    projectId: params.projectId,
    idToken: params.idToken,
    tenantId: params.tenantId,
    tenant: params.tenant,
    triggerType: params.triggerType,
    createdByEmail: params.createdByEmail,
  });

  const driveFile = await uploadZipToDrive({
    driveToken: params.driveToken,
    folderId: folder.folderId,
    tenantId: params.tenantId,
    backupId: bundle.backupId,
    fileName: bundle.zipFileName,
    zipBuffer: bundle.zipBuffer,
    checksumSha256: bundle.checksumSha256,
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
    backupId: bundle.backupId,
    fileName: driveFile.name || bundle.zipFileName,
    driveFileId: driveFile.id,
    driveFolderId: folder.folderId,
    driveFolderName: folder.folderName,
    driveFolderUrl: folder.folderUrl,
    driveWebViewLink: driveFile.webViewLink || `https://drive.google.com/file/d/${driveFile.id}/view`,
    fileSizeBytes: Number(driveFile.size || bundle.zipBuffer.length),
    recordCount: bundle.totalRecords,
    checksumSha256: bundle.checksumSha256,
    appVersion: BACKUP_APP_VERSION,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    moduleCounts: bundle.moduleCounts,
    attachmentsCount: bundle.attachmentsCount,
    completedAt: bundle.createdAt,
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
  const manifest = stripDangerousKeys(JSON.parse(manifestRaw)) as ParsedBackupArchive['manifest'];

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

  const snapshot = stripDangerousKeys(JSON.parse(decryptedJson)) as ParsedBackupArchive['snapshot'];
  if (snapshot.tenantId !== expectedTenantId) {
    throw new Error('Identitas tenant di dalam payload terenkripsi tidak cocok.');
  }

  return { manifest, snapshot };
}

async function parseLocalUploadedBackup(
  buffer: Buffer,
  fileName: string,
  expectedTenantId: string,
  projectId: string
): Promise<{ parsed: ParsedBackupArchive; sourceFormat: 'encrypted_zip' | 'snapshot_json' | 'legacy_json' }> {
  if (!buffer || buffer.length === 0) {
    throw new Error('File backup kosong atau tidak terbaca.');
  }
  if (buffer.length > MAX_LOCAL_BACKUP_BYTES) {
    throw new Error('Ukuran file backup melebihi batas maksimal 3,5 MB untuk unggah langsung.');
  }

  const isZipMagic = buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04;
  if (isZipMagic || fileName.toLowerCase().endsWith('.zip')) {
    const parsed = await parseAndVerifyBackupZip(buffer, expectedTenantId, projectId);
    return { parsed, sourceFormat: 'encrypted_zip' };
  }

  let rawObj: Record<string, unknown>;
  try {
    rawObj = stripDangerousKeys(JSON.parse(buffer.toString('utf8'))) as Record<string, unknown>;
  } catch {
    throw new Error('Format file tidak valid. Unggah arsip .zip terenkripsi FARMO HUB atau file .json backup resmi.');
  }

  if (!rawObj || typeof rawObj !== 'object') {
    throw new Error('Struktur JSON backup tidak valid.');
  }

  // Canonical FARMO HUB JSON Snapshot
  if (rawObj.manifest && rawObj.snapshot && typeof rawObj.manifest === 'object' && typeof rawObj.snapshot === 'object') {
    const manifest = rawObj.manifest as ParsedBackupArchive['manifest'];
    const snapshot = rawObj.snapshot as ParsedBackupArchive['snapshot'];
    if (manifest.tenantId !== expectedTenantId || snapshot.tenantId !== expectedTenantId) {
      throw new Error(
        `Isolasi multi-tenant ditolak: snapshot ini milik tenant "${String(manifest.tenantId || snapshot.tenantId || 'unknown')}", bukan "${expectedTenantId}".`
      );
    }
    if (manifest.checksumSha256) {
      const computed = crypto.createHash('sha256').update(JSON.stringify(snapshot), 'utf8').digest('hex');
      if (computed !== manifest.checksumSha256) {
        throw new Error('Validasi checksum SHA-256 gagal: isi file JSON backup telah diubah atau rusak.');
      }
    }
    return { parsed: { manifest, snapshot }, sourceFormat: 'snapshot_json' };
  }

  // Legacy JSON export from Settings (tenant + transactions + production + investors)
  const legacyTenant = rawObj.tenant as Record<string, unknown> | undefined;
  if (legacyTenant && typeof legacyTenant === 'object' && typeof legacyTenant.tenantId === 'string') {
    if (legacyTenant.tenantId !== expectedTenantId) {
      throw new Error(
        `Isolasi multi-tenant ditolak: file backup JSON ini milik tenant "${legacyTenant.tenantId}", bukan "${expectedTenantId}".`
      );
    }
    const collections: Record<string, Record<string, unknown>[]> = {};
    if (Array.isArray(rawObj.transactions)) collections.transactions = rawObj.transactions as Record<string, unknown>[];
    if (Array.isArray(rawObj.production)) collections.production_records = rawObj.production as Record<string, unknown>[];
    if (Array.isArray(rawObj.investors)) collections.investors = rawObj.investors as Record<string, unknown>[];

    const moduleCounts: Record<string, number> = {};
    let totalRecords = 0;
    for (const grp of BACKUP_MODULE_GROUPS) {
      const cnt = grp.collections.reduce((sum, col) => sum + (collections[col]?.length ?? 0), 0);
      moduleCounts[grp.key] = cnt;
      totalRecords += cnt;
    }

    const snapshot: ParsedBackupArchive['snapshot'] = {
      tenantId: expectedTenantId,
      tenantProfile: {
        tenantId: legacyTenant.tenantId,
        name: legacyTenant.name,
        email: legacyTenant.email,
        phone: legacyTenant.phone,
        address: legacyTenant.address,
        businessType: legacyTenant.businessType,
        planId: legacyTenant.planId,
        billingCycle: legacyTenant.billingCycle,
      },
      collections,
      memberships: [],
      attachments: [],
    };
    const checksumSha256 = crypto.createHash('sha256').update(JSON.stringify(snapshot), 'utf8').digest('hex');
    const manifest: ParsedBackupArchive['manifest'] = {
      backupId: `legacy_${Date.now().toString(36)}`,
      tenantId: expectedTenantId,
      tenantName: String(legacyTenant.name || expectedTenantId),
      createdAt: typeof rawObj.exportedAt === 'string' ? rawObj.exportedAt : new Date().toISOString(),
      appVersion: BACKUP_APP_VERSION,
      schemaVersion: BACKUP_SCHEMA_VERSION,
      triggerType: 'legacy_json',
      recordCount: totalRecords,
      moduleCounts,
      checksumSha256,
      encrypted: false,
      algorithm: 'JSON-SHA256',
    };
    return { parsed: { manifest, snapshot }, sourceFormat: 'legacy_json' };
  }

  throw new Error('Struktur JSON bukan merupakan arsip backup FARMO HUB yang valid.');
}

async function executeRestoreFromParsedArchive(params: {
  deps: BackupRouterDeps;
  ctx: { uid: string; idToken: string; role: string; tenant: Record<string, unknown> };
  actorEmail: string;
  tenantId: string;
  parsed: ParsedBackupArchive;
  fileName: string;
  mode: 'full' | 'selective';
  strategy: 'replace' | 'merge';
  selectedModules: string[];
}) {
  const { deps, ctx, tenantId, parsed, mode, strategy, selectedModules } = params;

  const targetGroups =
    mode === 'full'
      ? BACKUP_MODULE_GROUPS
      : BACKUP_MODULE_GROUPS.filter((g) => selectedModules.includes(g.key));

  if (targetGroups.length === 0) {
    const err = new Error('Pilih minimal satu modul untuk Selective Restore.');
    (err as Error & { statusCode?: number }).statusCode = 400;
    throw err;
  }

  const targetCollections = Array.from(
    new Set(targetGroups.flatMap((g) => g.restorableCollections))
  );

  const dependencyWarnings: string[] = [];
  const blockingConflicts: Array<{
    moduleKey: string;
    moduleLabel: string;
    missingDependencyKey: string;
    missingDependencyLabel: string;
    reason: string;
  }> = [];

  if (mode === 'selective') {
    for (const grp of targetGroups) {
      for (const dep of grp.dependencies) {
        if (!selectedModules.includes(dep)) {
          const depGroup = BACKUP_MODULE_GROUPS.find((g) => g.key === dep);
          const hardReason = HARD_DEPENDENCY_REASONS[grp.key]?.[dep];
          if (hardReason) {
            blockingConflicts.push({
              moduleKey: grp.key,
              moduleLabel: grp.label,
              missingDependencyKey: dep,
              missingDependencyLabel: depGroup?.label || dep,
              reason: hardReason,
            });
          } else {
            dependencyWarnings.push(
              `${grp.label} bergantung pada ${depGroup?.label || dep}. Pastikan data modul terkait tetap sinkron.`
            );
          }
        }
      }
    }
  }

  if (blockingConflicts.length > 0) {
    const summaryLines = blockingConflicts
      .map((c) => `• ${c.moduleLabel} memerlukan ${c.missingDependencyLabel}: ${c.reason}`)
      .join(' ');
    const err = new Error(
      `Selective Restore diblokir karena ketergantungan relasi data belum lengkap. ${summaryLines}`
    );
    (err as Error & { statusCode?: number; code?: string }).statusCode = 409;
    (err as Error & { statusCode?: number; code?: string }).code = 'DEPENDENCY_CONFLICT';
    throw err;
  }

  // Read current existing docs for target collections (for create vs update rules, exact-state replace & rollback)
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

  const writes: FirestoreWrite[] = [];
  const restoredPerModule: Record<string, number> = {};
  const removedPerModule: Record<string, number> = {};
  const touchedCollections: string[] = [];
  const createdDocNames: string[] = [];

  for (const col of targetCollections) {
    const docsToRestore = Array.isArray(parsed.snapshot.collections[col])
      ? parsed.snapshot.collections[col]
      : [];
    const existingMap = existingDocsByCol[col] || new Map<string, Record<string, unknown>>();
    const protectedIds = PROTECTED_DOC_IDS_BY_COLLECTION[col] || new Set<string>();
    const incomingIds = new Set<string>();

    let colRestored = 0;
    let colRemoved = 0;

    for (const rawDoc of docsToRestore) {
      const docId = String(rawDoc.id || '').trim();
      if (!docId || !deps.validIdRegex.test(docId)) continue;
      incomingIds.add(docId);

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

      cleanedFields.tenantId = { stringValue: tenantId };
      if (!maskPaths.includes('tenantId')) maskPaths.push('tenantId');

      const fullDocName = buildFullDocName(deps.projectId, deps.firestoreBase, `tenants/${tenantId}/${col}/${docId}`);

      if (exists) {
        writes.push({
          update: {
            name: fullDocName,
            fields: cleanedFields,
          },
          updateMask: { fieldPaths: maskPaths },
          updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
        });
      } else {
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
        createdDocNames.push(fullDocName);
      }
      colRestored += 1;
    }

    // Exact-state Replace strategy: delete documents present in live DB that are not in the backup snapshot
    if (strategy === 'replace') {
      const extraIds: string[] = [];
      for (const existingId of existingMap.keys()) {
        if (incomingIds.has(existingId) || protectedIds.has(existingId)) continue;
        extraIds.push(existingId);
      }
      if (extraIds.length > 0 && SUPER_ADMIN_ONLY_DELETE_COLLECTIONS.has(col) && ctx.role !== 'tenant_super_admin') {
        const err = new Error(
          `Strategi Exact-State Replace pada koleksi "${col}" memerlukan role Tenant Super Admin karena menghapus ${extraIds.length} dokumen tambahan.`
        );
        (err as Error & { statusCode?: number; code?: string }).statusCode = 403;
        (err as Error & { statusCode?: number; code?: string }).code = 'PERMISSION_DENIED';
        throw err;
      }
      for (const extraId of extraIds) {
        writes.push({
          delete: buildFullDocName(deps.projectId, deps.firestoreBase, `tenants/${tenantId}/${col}/${extraId}`),
        });
        colRemoved += 1;
      }
    }

    if (colRestored > 0 || colRemoved > 0) {
      touchedCollections.push(col);
    }
    restoredPerModule[col] = colRestored;
    if (colRemoved > 0) removedPerModule[col] = colRemoved;
  }

  // Restore tenant profile settings if tenant_config included (super admin only per Firestore rules)
  if (
    targetGroups.some((g) => g.key === 'tenant_config') &&
    ctx.role === 'tenant_super_admin' &&
    parsed.snapshot.tenantProfile
  ) {
    const tp = parsed.snapshot.tenantProfile;
    const tenantDocName = buildFullDocName(deps.projectId, deps.firestoreBase, `tenants/${tenantId}`);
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
        updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
      });
    }
  }

  const totalRestored = Object.values(restoredPerModule).reduce((a, b) => a + b, 0);
  const totalRemoved = Object.values(removedPerModule).reduce((a, b) => a + b, 0);

  // Append immutable audit log write
  writes.push(
    buildTenantAuditWrite({
      projectId: deps.projectId,
      firestoreBase: deps.firestoreBase,
      tenantId,
      actorUid: ctx.uid,
      actorEmail: params.actorEmail,
      role: ctx.role,
      module: 'Pulihkan Data',
      action: strategy === 'replace' ? 'RESTORE_EXACT_STATE' : 'RESTORE_MERGE',
      beforeValue: `Mode: ${mode} (${strategy}) · ${targetCollections.length} koleksi`,
      afterValue: `${totalRestored} dokumen dipulihkan${totalRemoved > 0 ? `, ${totalRemoved} dokumen ekstra dihapus` : ''} dari ${params.fileName}`,
      reason: `Pemulihan data (${mode}/${strategy}) oleh ${params.actorEmail}`,
    })
  );

  try {
    await commitFirestoreWrites(deps.firestoreBase, ctx.idToken, writes);
  } catch (commitErr) {
    // Best-effort rollback: restore overwritten/deleted docs and remove newly created docs
    const rollbackWrites: FirestoreWrite[] = [];
    for (const createdName of createdDocNames) {
      rollbackWrites.push({ delete: createdName });
    }
    for (const col of touchedCollections) {
      const existingMap = existingDocsByCol[col];
      if (!existingMap) continue;
      for (const [docId, oldDoc] of existingMap.entries()) {
        const fullDocName = buildFullDocName(deps.projectId, deps.firestoreBase, `tenants/${tenantId}/${col}/${docId}`);
        const fields: Record<string, Record<string, unknown>> = {};
        for (const [k, v] of Object.entries(oldDoc)) {
          if (k === 'id' || k === 'createdAt' || k === 'updatedAt' || k === 'createdBy' || v === undefined) {
            continue;
          }
          fields[k] = toFirestoreValue(v);
        }
        fields.tenantId = { stringValue: tenantId };
        fields.createdBy = { stringValue: typeof oldDoc.createdBy === 'string' && oldDoc.createdBy ? oldDoc.createdBy : ctx.uid };
        rollbackWrites.push({
          update: { name: fullDocName, fields },
          updateTransforms: [
            { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ],
        });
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

  return {
    targetGroups,
    totalRestored,
    totalRemoved,
    restoredPerModule,
    removedPerModule,
    dependencyWarnings,
  };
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
    if (!isTenantOperationalDoc(tenant)) {
      res.status(403).json({
        code: 'TENANT_INACTIVE',
        error: `Status tenant (${String(tenant.status || 'nonaktif')}) tidak mengizinkan operasi backup/restore.`,
      });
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

  function sendDriveError(res: Response, err: unknown, fallbackMsg: string, req?: BackupAuthedRequest) {
    const e = err as Error & { statusCode?: number; httpStatus?: number; code?: string };
    const status = e.statusCode || e.httpStatus || 500;
    const requestId = req ? getRequestId(req) : `req_${Date.now().toString(36)}`;
    const code = e.code || 'BACKUP_ERROR';
    const safeMsg = sanitizeErrorMessage(e.message || fallbackMsg, 350);
    logServerError({
      module: 'backup:google_drive',
      operation: req ? `${req.method} ${req.path}` : 'backup_operation',
      userId: req?.authUser?.uid || null,
      tenantId: typeof req?.body?.tenantId === 'string' ? String(req.body.tenantId) : null,
      requestId,
      httpStatus: status,
      errorCode: code,
      message: safeMsg,
    });
    res.status(status).json({
      code,
      httpStatus: status,
      requestId,
      error: safeMsg || fallbackMsg,
    });
  }

  // 1. Verify Drive Connection & Ensure Isolated Per-Tenant Folder (supports custom folder selection)
  router.post(
    '/drive/connect',
    deps.requireAuth,
    async (req: BackupAuthedRequest, res: Response) => {
      const { tenantId, folderId } = req.body as { tenantId?: string; folderId?: string };
      try {
        const ctx = await verifyTenantAdmin(req, res, tenantId);
        if (!ctx) return;
        const driveToken = extractDriveToken(req, res);
        if (!driveToken) return;

        const folder = await resolveTargetDriveFolder(
          driveToken,
          tenantId!,
          String(ctx.tenant.name || tenantId),
          folderId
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
        sendDriveError(res, err, 'Gagal memverifikasi folder Google Drive.', req);
      }
    }
  );

  // 1b. List or Create Target Backup Folders in Tenant's Google Drive
  router.post(
    '/drive/folders',
    deps.requireAuth,
    async (req: BackupAuthedRequest, res: Response) => {
      const { tenantId, action = 'list', folderName = '' } = req.body as {
        tenantId?: string;
        action?: 'list' | 'create';
        folderName?: string;
      };
      try {
        const ctx = await verifyTenantAdmin(req, res, tenantId);
        if (!ctx) return;
        const driveToken = extractDriveToken(req, res);
        if (!driveToken) return;

        if (action === 'create') {
          const created = await createCustomTenantDriveFolder(driveToken, tenantId!, folderName);
          const folders = await listTenantDriveFolders(driveToken, tenantId!);
          res.status(201).json({ created, folders });
          return;
        }

        let folders = await listTenantDriveFolders(driveToken, tenantId!);
        if (folders.length === 0) {
          const defFolder = await ensureTenantDriveFolder(
            driveToken,
            tenantId!,
            String(ctx.tenant.name || tenantId)
          );
          folders = [{ ...defFolder, createdAt: new Date().toISOString() }];
        }
        res.json({ folders });
      } catch (err) {
        sendDriveError(res, err, 'Gagal memuat atau membuat folder Google Drive.', req);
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
        sendDriveError(res, err, 'Gagal memuat daftar file backup dari Google Drive.', req);
      }
    }
  );

  // 3. Execute Manual / Scheduled Encrypted Backup to Google Drive
  router.post('/run', deps.requireAuth, async (req: BackupAuthedRequest, res: Response) => {
    const {
      tenantId,
      triggerType = 'manual',
      folderId,
      retention,
      lockedDriveFileIds,
    } = req.body as {
      tenantId?: string;
      triggerType?: 'manual' | 'scheduled' | 'pre_restore' | 'pre_reset';
      folderId?: string;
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
          createdByEmail: req.authUser!.email || req.authUser!.uid,
          folderId,
          retention,
          lockedDriveFileIds,
        });
        res.json(result);
      } finally {
        releaseLock(tenantId!);
      }
    } catch (err) {
      sendDriveError(res, err, 'Gagal menjalankan proses backup ke Google Drive.', req);
    }
  });

  // 4. Inspect & Validate Backup Archive Before Restore (Dry-Run Check + Live Comparison)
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

        const allCols = Array.from(new Set(BACKUP_MODULE_GROUPS.flatMap((g) => g.restorableCollections)));
        const liveColCounts: Record<string, number> = {};
        await Promise.all(
          allCols.map(async (col) => {
            const docs = await fetchFirestoreCollectionAll(
              deps.firestoreBase,
              `tenants/${tenantId}/${col}`,
              ctx.idToken
            ).catch(() => []);
            liveColCounts[col] = docs.length;
          })
        );

        const moduleBreakdown = BACKUP_MODULE_GROUPS.map((grp) => {
          const count = grp.collections.reduce(
            (sum, col) => sum + (parsed.snapshot.collections[col]?.length ?? 0),
            0
          );
          const liveCount = grp.restorableCollections.reduce(
            (sum, col) => sum + (liveColCounts[col] ?? 0),
            0
          );
          return {
            key: grp.key,
            label: grp.label,
            description: grp.description,
            recordCount: count,
            liveRecordCount: liveCount,
            dependencies: grp.dependencies,
            hardDependencies: Object.keys(HARD_DEPENDENCY_REASONS[grp.key] || {}),
          };
        });

        res.json({
          valid: true,
          driveFileId,
          fileName: meta.name,
          fileSizeBytes: Number(meta.size || buffer.length),
          totalCollections: Object.keys(parsed.snapshot.collections || {}).length,
          totalDocuments: parsed.manifest.recordCount,
          liveTotalDocuments: Object.values(liveColCounts).reduce((a, b) => a + b, 0),
          manifest: parsed.manifest,
          moduleBreakdown,
          hardDependencyRules: HARD_DEPENDENCY_REASONS,
          attachmentsCount: parsed.snapshot.attachments?.length ?? 0,
          warnings: [
            'Audit log lama tidak akan ditimpa karena bersifat immutable demi keamanan kepatuhan.',
            'Backup otomatis sebelum restore akan dijalankan agar tersedia titik rollback darurat.',
            'Selective Restore akan memblokir pilihan modul yang kehilangan dependensi relasi wajib.',
          ],
        });
      } catch (err) {
        sendDriveError(res, err, 'Gagal memvalidasi arsip backup dari Google Drive.', req);
      }
    }
  );

  // 5. Execute Full or Selective Restore from Google Drive (supports Replace Exact-State & Merge + Pre-Restore Backup)
  router.post(
    '/restore',
    deps.requireAuth,
    async (req: BackupAuthedRequest, res: Response) => {
      const {
        tenantId,
        driveFileId,
        mode = 'full',
        strategy = 'replace',
        selectedModules = [],
        autoBackupBeforeRestore = true,
      } = req.body as {
        tenantId?: string;
        driveFileId?: string;
        mode?: 'full' | 'selective';
        strategy?: 'replace' | 'merge';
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

        const effectiveStrategy: 'replace' | 'merge' = strategy === 'merge' ? 'merge' : 'replace';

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
          const { buffer, meta } = await downloadDriveFileBuffer(driveToken, driveFileId, tenantId!);
          const parsed = await parseAndVerifyBackupZip(buffer, tenantId!, deps.projectId);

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

          const execResult = await executeRestoreFromParsedArchive({
            deps,
            ctx,
            actorEmail: req.authUser!.email || req.authUser!.uid,
            tenantId: tenantId!,
            parsed,
            fileName: meta.name || `backup_${driveFileId}.zip`,
            mode,
            strategy: effectiveStrategy,
            selectedModules,
          });

          res.json({
            success: true,
            tenantId,
            backupId: parsed.manifest.backupId,
            fileName: meta.name,
            mode,
            strategy: effectiveStrategy,
            selectedModules: execResult.targetGroups.map((g) => g.key),
            restoredCount: execResult.totalRestored,
            removedCount: execResult.totalRemoved,
            restoredPerModule: execResult.restoredPerModule,
            removedPerModule: execResult.removedPerModule,
            preRestoreBackup,
            warnings: execResult.dependencyWarnings,
            completedAt: new Date().toISOString(),
          });
        } finally {
          releaseLock(tenantId!);
        }
      } catch (err) {
        sendDriveError(res, err, 'Gagal melakukan pemulihan data.', req);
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

  // 7. Safe Delete Backup File from Google Drive (Blocks Active-Restore-Locked & Last Remaining Verified Backup)
  router.delete(
    '/drive/file',
    deps.requireAuth,
    async (req: BackupAuthedRequest, res: Response) => {
      const { tenantId, driveFileId, backupId, lockedByRestore } = req.body as {
        tenantId?: string;
        driveFileId?: string;
        backupId?: string;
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
            code: 'BACKUP_LOCKED',
            error: 'Backup sedang terkunci karena terkait dengan proses restore dan tidak boleh dihapus.',
          });
          return;
        }

        // Guard: Never allow deleting the sole remaining verified backup for this tenant
        const historyDocs = await fetchFirestoreCollectionAll(
          deps.firestoreBase,
          `tenants/${tenantId}/backup_history`,
          ctx.idToken
        ).catch(() => []);
        const verifiedBackups = historyDocs.filter((h) => h.status === 'verified');
        const targetRecord = verifiedBackups.find(
          (h) => (backupId && h.id === backupId) || h.driveFileId === driveFileId
        );
        if (targetRecord && verifiedBackups.length <= 1) {
          res.status(409).json({
            code: 'LAST_BACKUP_PROTECTED',
            error:
              'Backup terakhir yang terverifikasi tidak dapat dihapus demi keamanan pemulihan data. Buat backup baru terlebih dahulu sebelum menghapus arsip ini.',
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
        sendDriveError(res, err, 'Gagal menghapus file backup dari Google Drive.', req);
      }
    }
  );

  // 8. Export Complete Local Snapshot (.zip encrypted OR .json with SHA-256) — No Google Drive Required
  router.post(
    '/snapshot-export',
    deps.requireAuth,
    async (req: BackupAuthedRequest, res: Response) => {
      const { tenantId, format = 'zip' } = req.body as {
        tenantId?: string;
        format?: 'zip' | 'json';
      };
      try {
        const ctx = await verifyTenantAdmin(req, res, tenantId);
        if (!ctx) return;

        const bundle = await buildTenantSnapshotBundle({
          firestoreBase: deps.firestoreBase,
          projectId: deps.projectId,
          idToken: ctx.idToken,
          tenantId: tenantId!,
          tenant: ctx.tenant,
          triggerType: 'local_export',
        });

        await commitFirestoreWrites(deps.firestoreBase, ctx.idToken, [
          buildTenantAuditWrite({
            projectId: deps.projectId,
            firestoreBase: deps.firestoreBase,
            tenantId: tenantId!,
            actorUid: ctx.uid,
            actorEmail: req.authUser!.email || req.authUser!.uid,
            role: ctx.role,
            module: 'Backup & Pulihkan',
            action: 'EXPORT_LOCAL_SNAPSHOT',
            beforeValue: '-',
            afterValue: `${format === 'json' ? bundle.jsonFileName : bundle.zipFileName} (${bundle.totalRecords} dokumen)`,
            reason: 'Unduh cadangan menyeluruh seluruh modul tenant ke perangkat lokal',
          }),
        ]).catch(() => undefined);

        if (format === 'json') {
          const jsonManifest = {
            ...bundle.manifest,
            encrypted: false,
            algorithm: 'JSON-SHA256',
          };
          const payloadStr = JSON.stringify(
            {
              manifest: jsonManifest,
              snapshot: bundle.snapshotPayload,
            },
            null,
            2
          );
          const safeName = bundle.jsonFileName.replace(/[^a-zA-Z0-9._-]/g, '_');
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
          res.setHeader('X-Farmo-Backup-Id', bundle.backupId);
          res.setHeader('X-Farmo-Record-Count', String(bundle.totalRecords));
          res.send(payloadStr);
          return;
        }

        const safeZipName = bundle.zipFileName.replace(/[^a-zA-Z0-9._-]/g, '_');
        res.setHeader('Content-Type', 'application/zip');
        res.setHeader('Content-Disposition', `attachment; filename="${safeZipName}"`);
        res.setHeader('X-Farmo-Backup-Id', bundle.backupId);
        res.setHeader('X-Farmo-Record-Count', String(bundle.totalRecords));
        res.send(bundle.zipBuffer);
      } catch (err) {
        sendDriveError(res, err, 'Gagal membuat snapshot backup lokal menyeluruh.', req);
      }
    }
  );

  // 9. Inspect Local Uploaded Backup File (.zip AES-256-GCM or .json Snapshot) Before Restore
  router.post(
    '/local/inspect',
    deps.requireAuth,
    async (req: BackupAuthedRequest, res: Response) => {
      const { tenantId, fileName, fileBase64 } = req.body as {
        tenantId?: string;
        fileName?: string;
        fileBase64?: string;
      };
      try {
        const ctx = await verifyTenantAdmin(req, res, tenantId);
        if (!ctx) return;

        if (!fileBase64 || typeof fileBase64 !== 'string') {
          res.status(400).json({ error: 'Isi file backup (fileBase64) wajib disertakan.' });
          return;
        }
        const safeFileName = String(fileName || 'local_backup.zip').slice(0, 180);
        const buffer = Buffer.from(fileBase64, 'base64');
        const { parsed, sourceFormat } = await parseLocalUploadedBackup(
          buffer,
          safeFileName,
          tenantId!,
          deps.projectId
        );

        const allCols = Array.from(new Set(BACKUP_MODULE_GROUPS.flatMap((g) => g.restorableCollections)));
        const liveColCounts: Record<string, number> = {};
        await Promise.all(
          allCols.map(async (col) => {
            const docs = await fetchFirestoreCollectionAll(
              deps.firestoreBase,
              `tenants/${tenantId}/${col}`,
              ctx.idToken
            ).catch(() => []);
            liveColCounts[col] = docs.length;
          })
        );

        const moduleBreakdown = BACKUP_MODULE_GROUPS.map((grp) => {
          const count = grp.collections.reduce(
            (sum, col) => sum + (parsed.snapshot.collections[col]?.length ?? 0),
            0
          );
          const liveCount = grp.restorableCollections.reduce(
            (sum, col) => sum + (liveColCounts[col] ?? 0),
            0
          );
          return {
            key: grp.key,
            label: grp.label,
            description: grp.description,
            recordCount: count,
            liveRecordCount: liveCount,
            dependencies: grp.dependencies,
            hardDependencies: Object.keys(HARD_DEPENDENCY_REASONS[grp.key] || {}),
          };
        });

        const warnings = [
          'Audit log lama tidak akan ditimpa karena bersifat immutable demi kepatuhan.',
          'Strategi Exact-State (Timpa Total) akan menghapus data tambahan pada modul target agar persis seperti saat backup dibuat.',
          'Selective Restore akan memblokir pilihan modul yang kehilangan dependensi relasi wajib.',
        ];
        if (sourceFormat === 'legacy_json') {
          warnings.push(
            'File ini terdeteksi sebagai format backup JSON lama (hanya mencakup Transaksi, Produksi, dan Investor). Gunakan mode Pulihkan Selektif atau Strategi Gabung (Merge) agar modul lain tidak terhapus.'
          );
        }

        res.json({
          valid: true,
          sourceFormat,
          driveFileId: '',
          fileName: safeFileName,
          fileSizeBytes: buffer.length,
          totalCollections: Object.keys(parsed.snapshot.collections || {}).length,
          totalDocuments: parsed.manifest.recordCount,
          liveTotalDocuments: Object.values(liveColCounts).reduce((a, b) => a + b, 0),
          manifest: parsed.manifest,
          moduleBreakdown,
          hardDependencyRules: HARD_DEPENDENCY_REASONS,
          attachmentsCount: parsed.snapshot.attachments?.length ?? 0,
          warnings,
        });
      } catch (err) {
        const e = err as Error & { statusCode?: number };
        if (!e.statusCode) e.statusCode = 400;
        sendDriveError(res, e, 'Gagal memvalidasi file backup lokal.', req);
      }
    }
  );

  // 10. Execute Comprehensive or Selective Restore from Local Uploaded File (.zip / .json)
  router.post(
    '/local/restore',
    deps.requireAuth,
    async (req: BackupAuthedRequest, res: Response) => {
      const {
        tenantId,
        fileName,
        fileBase64,
        mode = 'full',
        strategy = 'replace',
        selectedModules = [],
        confirmPhrase = '',
      } = req.body as {
        tenantId?: string;
        fileName?: string;
        fileBase64?: string;
        mode?: 'full' | 'selective';
        strategy?: 'replace' | 'merge';
        selectedModules?: string[];
        confirmPhrase?: string;
      };

      try {
        const ctx = await verifyTenantAdmin(req, res, tenantId);
        if (!ctx) return;

        if (!fileBase64 || typeof fileBase64 !== 'string') {
          res.status(400).json({ error: 'File backup wajib diunggah terlebih dahulu.' });
          return;
        }
        const effectiveStrategy: 'replace' | 'merge' = strategy === 'merge' ? 'merge' : 'replace';
        if (effectiveStrategy === 'replace' && confirmPhrase.trim() !== `PULIHKAN ${tenantId}`) {
          res.status(400).json({
            code: 'VALIDATION_ERROR',
            error: `Konfirmasi keamanan gagal. Ketik persis: PULIHKAN ${tenantId}`,
          });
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
          const safeFileName = String(fileName || 'local_backup.zip').slice(0, 180);
          const buffer = Buffer.from(fileBase64, 'base64');
          const { parsed, sourceFormat } = await parseLocalUploadedBackup(
            buffer,
            safeFileName,
            tenantId!,
            deps.projectId
          );

          const execResult = await executeRestoreFromParsedArchive({
            deps,
            ctx,
            actorEmail: req.authUser!.email || req.authUser!.uid,
            tenantId: tenantId!,
            parsed,
            fileName: safeFileName,
            mode,
            strategy: effectiveStrategy,
            selectedModules,
          });

          const completedAt = new Date().toISOString();
          const jobId = `rst_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
          await commitFirestoreWrites(deps.firestoreBase, ctx.idToken, [
            {
              update: {
                name: buildFullDocName(deps.projectId, deps.firestoreBase, `tenants/${tenantId}/restore_jobs/${jobId}`),
                fields: toFields({
                  tenantId: tenantId!,
                  createdBy: ctx.uid,
                  backupId: parsed.manifest.backupId,
                  fileName: `[Lokal] ${safeFileName}`,
                  mode,
                  selectedModulesJson: JSON.stringify(execResult.targetGroups.map((g) => g.key)),
                  preRestoreBackupId: '',
                  status: 'completed',
                  restoredCount: execResult.totalRestored,
                  warningsJson: JSON.stringify(execResult.dependencyWarnings),
                  errorMessage: '',
                  actorEmail: req.authUser!.email || req.authUser!.uid,
                  startedAt: completedAt,
                  completedAt,
                }),
              },
              updateTransforms: [
                { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
                { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
              ],
            },
          ]).catch(() => undefined);

          res.json({
            success: true,
            tenantId,
            sourceFormat,
            backupId: parsed.manifest.backupId,
            fileName: safeFileName,
            mode,
            strategy: effectiveStrategy,
            selectedModules: execResult.targetGroups.map((g) => g.key),
            restoredCount: execResult.totalRestored,
            removedCount: execResult.totalRemoved,
            restoredPerModule: execResult.restoredPerModule,
            removedPerModule: execResult.removedPerModule,
            warnings: execResult.dependencyWarnings,
            completedAt,
          });
        } finally {
          releaseLock(tenantId!);
        }
      } catch (err) {
        sendDriveError(res, err, 'Gagal memulihkan data dari file lokal.', req);
      }
    }
  );

  // 11. Preview Comprehensive Data Reset (Exact Live Record Inventory + Cross-Module Impacts + Verified Safety Backups)
  router.post(
    '/reset/preview',
    deps.requireAuth,
    async (req: BackupAuthedRequest, res: Response) => {
      const { tenantId } = req.body as { tenantId?: string };
      try {
        const ctx = await verifyTenantAdmin(req, res, tenantId);
        if (!ctx) return;

        const allResettableCollections = Array.from(
          new Set(BACKUP_MODULE_GROUPS.flatMap((g) => g.restorableCollections))
        );

        const collectionCounts: Record<string, number> = {};
        const [, historyDocs] = await Promise.all([
          Promise.all(
            allResettableCollections.map(async (col) => {
              const docs = await fetchFirestoreCollectionAll(
                deps.firestoreBase,
                `tenants/${tenantId}/${col}`,
                ctx.idToken
              );
              const protectedIds = PROTECTED_DOC_IDS_BY_COLLECTION[col] || new Set<string>();
              collectionCounts[col] = docs.filter((d) => !protectedIds.has(String(d.id || ''))).length;
            })
          ),
          fetchFirestoreCollectionAll(
            deps.firestoreBase,
            `tenants/${tenantId}/backup_history`,
            ctx.idToken
          ).catch(() => []),
        ]);

        const modules = BACKUP_MODULE_GROUPS.map((grp) => {
          const perCollection: Record<string, number> = {};
          let recordCount = 0;
          for (const col of grp.restorableCollections) {
            const cnt = collectionCounts[col] ?? 0;
            perCollection[col] = cnt;
            recordCount += cnt;
          }
          return {
            key: grp.key,
            label: grp.label,
            description: grp.description,
            collections: grp.restorableCollections,
            perCollection,
            recordCount,
            dependencies: grp.dependencies,
            impactWarning: MODULE_RESET_IMPACT_WARNINGS[grp.key] || '',
          };
        });

        const totalAllRecords = Object.values(collectionCounts).reduce((a, b) => a + b, 0);
        const totalOperationalRecords = OPERATIONAL_RESET_COLLECTIONS.reduce(
          (sum, col) => sum + (collectionCounts[col] ?? 0),
          0
        );

        const recentSafetyBackups = historyDocs
          .filter((h) => h.status === 'verified')
          .sort((a, b) => String(b.completedAt || '').localeCompare(String(a.completedAt || '')))
          .slice(0, 8)
          .map((h) => ({
            backupId: String(h.backupId || h.id),
            fileName: String(h.fileName || ''),
            triggerType: String(h.triggerType || 'manual'),
            completedAt: String(h.completedAt || ''),
            recordCount: Number(h.recordCount || 0),
            checksumSha256: String(h.checksumSha256 || ''),
            driveWebViewLink: String(h.driveWebViewLink || ''),
          }));

        res.json({
          tenantId,
          canExecuteReset: ctx.role === 'tenant_super_admin',
          callerRole: ctx.role,
          totalAllRecords,
          totalOperationalRecords,
          collectionCounts,
          modules,
          moduleImpactWarnings: MODULE_RESET_IMPACT_WARNINGS,
          recentSafetyBackups,
          operationalCollections: OPERATIONAL_RESET_COLLECTIONS,
          protectedItems: ALWAYS_PROTECTED_LABELS,
          scannedAt: new Date().toISOString(),
        });
      } catch (err) {
        sendDriveError(res, err, 'Gagal memindai inventaris data tenant untuk pratinjau reset.', req);
      }
    }
  );

  // 11b. Mandatory Pre-Reset Safety Backup (Server-Verified Snapshot + Optional Google Drive Upload)
  router.post(
    '/reset/safety-backup',
    deps.requireAuth,
    async (req: BackupAuthedRequest, res: Response) => {
      const { tenantId, folderId } = req.body as { tenantId?: string; folderId?: string };
      try {
        const ctx = await verifyTenantAdmin(req, res, tenantId);
        if (!ctx) return;

        if (ctx.role !== 'tenant_super_admin') {
          res.status(403).json({
            code: 'PERMISSION_DENIED',
            error: 'Akses ditolak: Hanya Tenant Super Admin yang dapat membuat safety backup pra-reset.',
          });
          return;
        }

        const startedAt = new Date().toISOString();
        const actorEmail = req.authUser!.email || req.authUser!.uid;
        const driveToken = String(req.headers['x-google-drive-token'] || '').trim();

        const bundle = await buildTenantSnapshotBundle({
          firestoreBase: deps.firestoreBase,
          projectId: deps.projectId,
          idToken: ctx.idToken,
          tenantId: tenantId!,
          tenant: ctx.tenant,
          triggerType: 'pre_reset',
          createdByEmail: actorEmail,
        });

        let driveUploaded = false;
        let driveFileId = '';
        let driveFolderId = '';
        let driveWebViewLink = '';

        if (driveToken) {
          const folder = await resolveTargetDriveFolder(
            driveToken,
            tenantId!,
            String(ctx.tenant.name || tenantId),
            folderId
          );
          const uploaded = await uploadZipToDrive({
            driveToken,
            folderId: folder.folderId,
            tenantId: tenantId!,
            backupId: bundle.backupId,
            fileName: bundle.zipFileName,
            zipBuffer: bundle.zipBuffer,
            checksumSha256: bundle.checksumSha256,
          });
          driveUploaded = true;
          driveFileId = uploaded.id;
          driveFolderId = folder.folderId;
          driveWebViewLink = uploaded.webViewLink || `https://drive.google.com/file/d/${uploaded.id}/view`;
        }

        const completedAt = new Date().toISOString();
        const histDocName = buildFullDocName(
          deps.projectId,
          deps.firestoreBase,
          `tenants/${tenantId}/backup_history/${bundle.backupId}`
        );

        await commitFirestoreWrites(deps.firestoreBase, ctx.idToken, [
          {
            update: {
              name: histDocName,
              fields: toFields({
                tenantId: tenantId!,
                createdBy: ctx.uid,
                backupId: bundle.backupId,
                triggerType: 'pre_reset',
                status: 'verified',
                fileName: bundle.zipFileName,
                driveFileId,
                driveFolderId,
                driveWebViewLink,
                googleEmail: actorEmail,
                appVersion: BACKUP_APP_VERSION,
                schemaVersion: BACKUP_SCHEMA_VERSION,
                fileSizeBytes: bundle.zipBuffer.length,
                recordCount: bundle.totalRecords,
                checksumSha256: bundle.checksumSha256,
                encrypted: true,
                encryptionAlgorithm: 'AES-256-GCM',
                lockedByRestore: false,
                moduleCountsJson: JSON.stringify(bundle.moduleCounts),
                errorMessage: '',
                startedAt,
                completedAt,
              }),
            },
            updateTransforms: [
              { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
              { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
            ],
          },
          buildTenantAuditWrite({
            projectId: deps.projectId,
            firestoreBase: deps.firestoreBase,
            tenantId: tenantId!,
            actorUid: ctx.uid,
            actorEmail,
            role: ctx.role,
            module: 'Reset Data Menyeluruh',
            action: 'PRE_RESET_SAFETY_BACKUP',
            beforeValue: `${bundle.totalCollections} koleksi`,
            afterValue: `${bundle.backupId} · ${bundle.zipFileName} (${bundle.totalRecords} dokumen, SHA-256 ${bundle.checksumSha256.slice(0, 12)})`,
            reason: 'Backup pengaman otomatis wajib sebelum eksekusi Reset Data',
          }),
        ]);

        // Provide direct base64 download if archive fits comfortably in response (<= 2.2 MB)
        const downloadBase64 =
          bundle.zipBuffer.length <= Math.floor(2.2 * 1024 * 1024)
            ? bundle.zipBuffer.toString('base64')
            : '';

        res.json({
          verified: true,
          safetyBackupId: bundle.backupId,
          fileName: bundle.zipFileName,
          checksumSha256: bundle.checksumSha256,
          totalCollections: bundle.totalCollections,
          totalDocuments: bundle.totalRecords,
          fileSizeBytes: bundle.zipBuffer.length,
          driveUploaded,
          driveFileId,
          driveWebViewLink,
          downloadBase64,
          completedAt,
        });
      } catch (err) {
        sendDriveError(res, err, 'Backup pengaman pra-reset gagal. Proses reset dibatalkan demi keamanan data.', req);
      }
    }
  );

  // 12. Execute Comprehensive Tenant Data Reset (Strictly Tenant Super Admin + Mandatory Verified Safety Backup + Reset Job Tracking + Post-Delete Verification)
  router.post(
    '/reset/execute',
    deps.requireAuth,
    async (req: BackupAuthedRequest, res: Response) => {
      const {
        tenantId,
        preset = 'operational',
        selectedModules = [],
        restoreDefaultMasterData = true,
        safetyBackupId = '',
        confirmPhrase = '',
        reason = '',
      } = req.body as {
        tenantId?: string;
        preset?: 'operational' | 'factory_with_defaults' | 'custom';
        selectedModules?: string[];
        restoreDefaultMasterData?: boolean;
        safetyBackupId?: string;
        confirmPhrase?: string;
        reason?: string;
      };

      try {
        const ctx = await verifyTenantAdmin(req, res, tenantId);
        if (!ctx) return;

        if (ctx.role !== 'tenant_super_admin') {
          res.status(403).json({
            code: 'PERMISSION_DENIED',
            error: 'Akses ditolak: Hanya Tenant Super Admin yang diizinkan menjalankan Reset Data Menyeluruh.',
          });
          return;
        }

        if (confirmPhrase.trim() !== `RESET ${tenantId}`) {
          res.status(400).json({
            code: 'VALIDATION_ERROR',
            error: `Frasa konfirmasi tidak cocok. Ketik persis: RESET ${tenantId}`,
          });
          return;
        }

        const cleanReason = String(reason || '').trim();
        if (cleanReason.length < 5 || cleanReason.length > 300) {
          res.status(400).json({
            code: 'VALIDATION_ERROR',
            error: 'Alasan reset data wajib diisi minimal 5 karakter (maksimal 300 karakter) untuk Audit Log.',
          });
          return;
        }

        // Mandatory Safety Protocol: Reset MUST NOT proceed without a server-verified safety backup
        const cleanSafetyBackupId = String(safetyBackupId || '').trim();
        if (!cleanSafetyBackupId || !deps.validIdRegex.test(cleanSafetyBackupId)) {
          res.status(400).json({
            code: 'SAFETY_BACKUP_REQUIRED',
            error:
              'Protokol keamanan reset: Wajib membuat dan memverifikasi Backup Pengaman Otomatis terlebih dahulu sebelum menjalankan reset.',
          });
          return;
        }

        const safetyBackupDoc = await fetchFirestoreDoc(
          deps.firestoreBase,
          `tenants/${tenantId}/backup_history/${cleanSafetyBackupId}`,
          ctx.idToken
        );
        if (
          !safetyBackupDoc ||
          safetyBackupDoc.tenantId !== tenantId ||
          safetyBackupDoc.status !== 'verified'
        ) {
          res.status(400).json({
            code: 'SAFETY_BACKUP_REQUIRED',
            error: `Reset dibatalkan: Backup pengaman "${cleanSafetyBackupId}" tidak ditemukan atau belum berstatus terverifikasi untuk tenant ini.`,
          });
          return;
        }

        let targetCollections: string[] = [];
        if (preset === 'operational') {
          targetCollections = [...OPERATIONAL_RESET_COLLECTIONS];
        } else if (preset === 'factory_with_defaults') {
          targetCollections = Array.from(
            new Set(BACKUP_MODULE_GROUPS.flatMap((g) => g.restorableCollections))
          );
        } else if (preset === 'custom') {
          const matched = BACKUP_MODULE_GROUPS.filter((g) => selectedModules.includes(g.key));
          if (matched.length === 0) {
            res.status(400).json({
              code: 'VALIDATION_ERROR',
              error: 'Pilih minimal satu modul untuk Reset Modul.',
            });
            return;
          }
          targetCollections = Array.from(new Set(matched.flatMap((g) => g.restorableCollections)));
        } else {
          res.status(400).json({ code: 'VALIDATION_ERROR', error: 'Preset reset tidak dikenal.' });
          return;
        }

        const lockErr = acquireLock(
          tenantId!,
          'reset',
          req.authUser!.email || req.authUser!.uid
        );
        if (lockErr) {
          res.status(409).json({ error: lockErr });
          return;
        }

        const operationId = `rstjob_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
        const resetType: 'module' | 'tenant' = preset === 'custom' ? 'module' : 'tenant';
        const startedAt = new Date().toISOString();
        const actorEmail = req.authUser!.email || req.authUser!.uid;
        const safetyBackupChecksum = String(safetyBackupDoc.checksumSha256 || '');
        const resetJobDocName = buildFullDocName(
          deps.projectId,
          deps.firestoreBase,
          `tenants/${tenantId}/reset_jobs/${operationId}`
        );

        try {
          // Record reset job as 'running' BEFORE destructive mutations
          await commitFirestoreWrites(deps.firestoreBase, ctx.idToken, [
            {
              update: {
                name: resetJobDocName,
                fields: toFields({
                  tenantId: tenantId!,
                  createdBy: ctx.uid,
                  operationId,
                  resetType,
                  preset,
                  safetyBackupId: cleanSafetyBackupId,
                  safetyBackupChecksum,
                  status: 'running',
                  deletedTotal: 0,
                  reseededCount: 0,
                  verifiedRemainingCount: 0,
                  selectedModulesJson: JSON.stringify(selectedModules || []),
                  deletedPerCollectionJson: '{}',
                  actorEmail,
                  reason: cleanReason,
                  startedAt,
                  completedAt: '',
                  errorMessage: '',
                }),
              },
              updateTransforms: [
                { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
                { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
              ],
            },
          ]);

          const deleteWrites: FirestoreWrite[] = [];
          const deletedPerCollection: Record<string, number> = {};

          await Promise.all(
            targetCollections.map(async (col) => {
              const docs = await fetchFirestoreCollectionAll(
                deps.firestoreBase,
                `tenants/${tenantId}/${col}`,
                ctx.idToken
              );
              const protectedIds = PROTECTED_DOC_IDS_BY_COLLECTION[col] || new Set<string>();
              let colDelCount = 0;
              for (const d of docs) {
                const docId = String(d.id || '').trim();
                if (!docId || !deps.validIdRegex.test(docId) || protectedIds.has(docId)) continue;
                deleteWrites.push({
                  delete: buildFullDocName(deps.projectId, deps.firestoreBase, `tenants/${tenantId}/${col}/${docId}`),
                });
                colDelCount += 1;
              }
              deletedPerCollection[col] = colDelCount;
            })
          );

          if (deleteWrites.length > 0) {
            await commitFirestoreWrites(deps.firestoreBase, ctx.idToken, deleteWrites);
          }

          // Post-delete verification scan across all target collections BEFORE optional Master Data re-seed
          let verifiedRemainingCount = 0;
          await Promise.all(
            targetCollections.map(async (col) => {
              const remDocs = await fetchFirestoreCollectionAll(
                deps.firestoreBase,
                `tenants/${tenantId}/${col}`,
                ctx.idToken
              );
              const protectedIds = PROTECTED_DOC_IDS_BY_COLLECTION[col] || new Set<string>();
              verifiedRemainingCount += remDocs.filter((d) => !protectedIds.has(String(d.id || ''))).length;
            })
          );

          // Re-seed standardized FARMO HUB Master Data if factory reset or explicitly requested when master_items was cleared
          const shouldReseed =
            preset === 'factory_with_defaults' ||
            (Boolean(restoreDefaultMasterData) && targetCollections.includes('master_items'));

          let reseededCount = 0;
          const postWrites: FirestoreWrite[] = [];
          if (shouldReseed) {
            const seedWrites = buildDefaultMasterSeedWrites({
              projectId: deps.projectId,
              firestoreBase: deps.firestoreBase,
              tenantId: tenantId!,
              uid: ctx.uid,
            });
            reseededCount = seedWrites.length;
            postWrites.push(...seedWrites);
          }

          const deletedTotal = Object.values(deletedPerCollection).reduce((a, b) => a + b, 0);
          const completedAt = new Date().toISOString();

          postWrites.push(
            {
              update: {
                name: resetJobDocName,
                fields: toFields({
                  tenantId: tenantId!,
                  createdBy: ctx.uid,
                  operationId,
                  resetType,
                  preset,
                  safetyBackupId: cleanSafetyBackupId,
                  safetyBackupChecksum,
                  status: 'completed',
                  deletedTotal,
                  reseededCount,
                  verifiedRemainingCount,
                  selectedModulesJson: JSON.stringify(selectedModules || []),
                  deletedPerCollectionJson: JSON.stringify(deletedPerCollection).slice(0, 7500),
                  actorEmail,
                  reason: cleanReason,
                  startedAt,
                  completedAt,
                  errorMessage: '',
                }),
              },
              updateMask: {
                fieldPaths: [
                  'tenantId',
                  'createdBy',
                  'operationId',
                  'resetType',
                  'preset',
                  'safetyBackupId',
                  'safetyBackupChecksum',
                  'status',
                  'deletedTotal',
                  'reseededCount',
                  'verifiedRemainingCount',
                  'selectedModulesJson',
                  'deletedPerCollectionJson',
                  'actorEmail',
                  'reason',
                  'startedAt',
                  'completedAt',
                  'errorMessage',
                ],
              },
              updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
            },
            buildTenantAuditWrite({
              projectId: deps.projectId,
              firestoreBase: deps.firestoreBase,
              tenantId: tenantId!,
              actorUid: ctx.uid,
              actorEmail,
              role: ctx.role,
              module: 'Reset Data Menyeluruh',
              action:
                preset === 'factory_with_defaults'
                  ? 'FACTORY_RESET_TENANT_WITH_DEFAULTS'
                  : preset === 'custom'
                    ? 'CUSTOM_MODULE_RESET'
                    : 'RESET_OPERATIONAL_DATA',
              beforeValue: `OpID: ${operationId} · Backup: ${cleanSafetyBackupId} · ${targetCollections.length} koleksi (${deletedTotal} dokumen)`,
              afterValue: `${deletedTotal} dokumen dihapus · Verifikasi sisa: ${verifiedRemainingCount}${reseededCount > 0 ? ` · ${reseededCount} Master Data standar dipulihkan` : ''}`,
              reason: cleanReason,
            })
          );

          await commitFirestoreWrites(deps.firestoreBase, ctx.idToken, postWrites);

          res.json({
            success: true,
            operationId,
            tenantId,
            resetType,
            preset,
            safetyBackupId: cleanSafetyBackupId,
            safetyBackupChecksum,
            deletedTotal,
            deletedPerCollection,
            reseededCount,
            verifiedRemainingCount,
            protectedItems: ALWAYS_PROTECTED_LABELS,
            completedAt,
          });
        } catch (execErr) {
          const errMsg = sanitizeErrorMessage(
            execErr instanceof Error ? execErr.message : 'Reset data gagal',
            500
          );
          await commitFirestoreWrites(deps.firestoreBase, ctx.idToken, [
            {
              update: {
                name: resetJobDocName,
                fields: toFields({
                  tenantId: tenantId!,
                  createdBy: ctx.uid,
                  operationId,
                  resetType,
                  preset,
                  safetyBackupId: cleanSafetyBackupId,
                  safetyBackupChecksum,
                  status: 'failed',
                  deletedTotal: 0,
                  reseededCount: 0,
                  verifiedRemainingCount: 0,
                  selectedModulesJson: JSON.stringify(selectedModules || []),
                  deletedPerCollectionJson: '{}',
                  actorEmail,
                  reason: cleanReason,
                  startedAt,
                  completedAt: new Date().toISOString(),
                  errorMessage: errMsg,
                }),
              },
              updateMask: {
                fieldPaths: [
                  'tenantId',
                  'createdBy',
                  'operationId',
                  'resetType',
                  'preset',
                  'safetyBackupId',
                  'safetyBackupChecksum',
                  'status',
                  'deletedTotal',
                  'reseededCount',
                  'verifiedRemainingCount',
                  'selectedModulesJson',
                  'deletedPerCollectionJson',
                  'actorEmail',
                  'reason',
                  'startedAt',
                  'completedAt',
                  'errorMessage',
                ],
              },
              updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
            },
          ]).catch(() => undefined);
          throw execErr;
        } finally {
          releaseLock(tenantId!);
        }
      } catch (err) {
        sendDriveError(res, err, 'Gagal menjalankan Reset Data Menyeluruh.', req);
      }
    }
  );

  // Attach Founder-only Full Platform Backup, Platform Reset & Vercel Cron Scheduled Backup endpoints
  attachPlatformRecoveryRoutes(router, {
    projectId: deps.projectId,
    firestoreBase: deps.firestoreBase,
    validIdRegex: deps.validIdRegex,
    requireAuth: deps.requireAuth as unknown as (req: Request, res: Response, next: () => void) => Promise<void> | void,
    encryptPlatformPayload: encryptSnapshot,
    operationalResetCollections: OPERATIONAL_RESET_COLLECTIONS,
    allTenantCollections: Array.from(new Set(BACKUP_MODULE_GROUPS.flatMap((g) => g.collections))),
    protectedDocIdsByCollection: PROTECTED_DOC_IDS_BY_COLLECTION,
    buildDefaultMasterSeedWrites,
    appVersion: BACKUP_APP_VERSION,
    schemaVersion: BACKUP_SCHEMA_VERSION,
  });

  return router;
}
