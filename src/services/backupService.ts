import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  connectGoogleDrive,
  db,
  disconnectGoogleDriveSession,
  getDriveAccessToken,
  getDriveTokenInfo,
  handleFirestoreError,
  OperationType,
} from '../firebase';
import { logTenantAudit } from './bootstrapService';
import { apiRequest } from './apiClient';
import { safeNumber, sanitizeFirestorePayload } from '../lib/firestoreSanitize';
import type {
  BackupConnectionRecord,
  BackupHistoryRecord,
  BackupModuleKey,
  BackupScheduleRecord,
  PlatformBackupRecord,
  PlatformResetJobRecord,
  ResetJobRecord,
  RestoreJobRecord,
  Tenant,
  TenantRole,
} from '../types/farmo';

export interface BackupModuleCatalogItem {
  key: BackupModuleKey;
  label: string;
  description: string;
  dependencies: BackupModuleKey[];
}

export const BACKUP_MODULES_CATALOG: BackupModuleCatalogItem[] = [
  {
    key: 'tenant_config',
    label: 'Konfigurasi Perusahaan & Master Data',
    description: 'Profil perusahaan, logo branding, daftar kumbung, akun COA & kategori',
    dependencies: [],
  },
  {
    key: 'finance_transactions',
    label: 'Transaksi Keuangan, Budget OPEX & Periode',
    description: 'Buku kas masuk/keluar, anggaran OPEX & penguncian periode keuangan',
    dependencies: ['tenant_config'],
  },
  {
    key: 'accounting_journals',
    label: 'Jurnal Umum & Aset CAPEX',
    description: 'Entri jurnal double-entry, daftar aset tetap & penyusutan',
    dependencies: ['finance_transactions'],
  },
  {
    key: 'production_smart_farm',
    label: 'Produksi Jamur, Baglog & Smart Climate IoT',
    description: 'Batch baglog, catatan panen harian/grade & log sensor suhu/RH',
    dependencies: ['tenant_config'],
  },
  {
    key: 'hr_payroll',
    label: 'Karyawan, Absensi & Penggajian',
    description: 'Data pekerja, tarif upah & slip absensi/payroll',
    dependencies: ['finance_transactions'],
  },
  {
    key: 'sales_crm',
    label: 'Penjualan, Invoice & Pelanggan CRM',
    description: 'Direktori pelanggan, transaksi penjualan, konsinyasi & invoice',
    dependencies: ['inventory_procurement'],
  },
  {
    key: 'inventory_procurement',
    label: 'Gudang, Stok, Mutasi & Pembelian (PR/PO)',
    description: 'Supplier, SKU barang, kartu stok, mutasi & purchase order',
    dependencies: [],
  },
  {
    key: 'investors_profit_sharing',
    label: 'Investor & Profit Sharing',
    description: 'Registri investor, modal & siklus bagi hasil / zakat 2.5%',
    dependencies: ['finance_transactions', 'accounting_journals'],
  },
  {
    key: 'bi_simulations_ops',
    label: 'Simulasi BI, Tugas, Approval & Dokumen',
    description: 'Skenario profit, tugas operasional, approval, lampiran & notifikasi',
    dependencies: [],
  },
  {
    key: 'users_governance',
    label: 'Undangan Tim & Arsip Audit Trail',
    description: 'Undangan anggota tim (audit log tetap terlindungi/immutable)',
    dependencies: [],
  },
];

export interface DriveBackupFileItem {
  driveFileId: string;
  fileName: string;
  fileSizeBytes: number;
  createdAt: string;
  webViewLink: string;
  backupId: string;
  checksumSha256: string;
}

export interface DriveFolderItem {
  folderId: string;
  folderName: string;
  folderUrl: string;
  createdAt: string;
}

export interface BackupInspectResult {
  valid: boolean;
  sourceFormat?: 'encrypted_zip' | 'snapshot_json' | 'legacy_json';
  driveFileId: string;
  fileName: string;
  fileSizeBytes: number;
  totalCollections?: number;
  totalDocuments?: number;
  liveTotalDocuments?: number;
  manifest: {
    backupId: string;
    tenantId: string;
    tenantName: string;
    backupType?: string;
    createdAt: string;
    createdBy?: string;
    appVersion: string;
    schemaVersion: string;
    triggerType: string;
    totalCollections?: number;
    totalDocuments?: number;
    recordCount: number;
    checksumSha256: string;
    encrypted: boolean;
    algorithm: string;
    status?: string;
  };
  moduleBreakdown: Array<{
    key: BackupModuleKey;
    label: string;
    description: string;
    recordCount: number;
    liveRecordCount?: number;
    dependencies: BackupModuleKey[];
    hardDependencies?: BackupModuleKey[];
  }>;
  hardDependencyRules?: Record<string, Record<string, string>>;
  attachmentsCount: number;
  warnings: string[];
}

export interface LocalRestoreResult {
  success: boolean;
  tenantId: string;
  sourceFormat: 'encrypted_zip' | 'snapshot_json' | 'legacy_json';
  backupId: string;
  fileName: string;
  mode: 'full' | 'selective';
  strategy: 'replace' | 'merge';
  selectedModules: BackupModuleKey[];
  restoredCount: number;
  removedCount: number;
  restoredPerModule: Record<string, number>;
  removedPerModule: Record<string, number>;
  warnings: string[];
  completedAt: string;
}

export interface ResetPreviewModule {
  key: BackupModuleKey;
  label: string;
  description: string;
  collections: string[];
  perCollection: Record<string, number>;
  recordCount: number;
  dependencies: BackupModuleKey[];
  impactWarning?: string;
}

export interface ResetPreviewResult {
  tenantId: string;
  canExecuteReset: boolean;
  callerRole: string;
  totalAllRecords: number;
  totalOperationalRecords: number;
  collectionCounts: Record<string, number>;
  modules: ResetPreviewModule[];
  moduleImpactWarnings?: Record<string, string>;
  recentSafetyBackups?: Array<{
    backupId: string;
    fileName: string;
    triggerType: string;
    completedAt: string;
    recordCount: number;
    checksumSha256: string;
    driveWebViewLink: string;
  }>;
  operationalCollections: string[];
  protectedItems: string[];
  scannedAt: string;
}

export interface PreResetSafetyBackupResult {
  verified: boolean;
  safetyBackupId: string;
  fileName: string;
  checksumSha256: string;
  totalCollections: number;
  totalDocuments: number;
  fileSizeBytes: number;
  driveUploaded: boolean;
  driveFileId: string;
  driveWebViewLink: string;
  downloadBase64: string;
  completedAt: string;
}

export interface ResetExecuteResult {
  success: boolean;
  operationId: string;
  tenantId: string;
  resetType: 'module' | 'tenant';
  preset: 'operational' | 'factory_with_defaults' | 'custom';
  safetyBackupId: string;
  safetyBackupChecksum: string;
  deletedTotal: number;
  deletedPerCollection: Record<string, number>;
  reseededCount: number;
  verifiedRemainingCount: number;
  protectedItems: string[];
  completedAt: string;
}

export interface PlatformResetPreviewResult {
  confirmPhraseRequired: string;
  totalTenants: number;
  totalOperationalDocuments: number;
  totalResettableDocuments: number;
  tenants: Array<{
    tenantId: string;
    name: string;
    status: string;
    ownerEmail: string;
    operationalDocuments: number;
    totalResettableDocuments: number;
  }>;
  verifiedPlatformBackups: Array<{
    backupId: string;
    fileName: string;
    completedAt: string;
    totalDocuments: number;
    checksumSha256: string;
  }>;
  protectedItems: string[];
  scannedAt: string;
}

export interface PlatformResetExecuteResult {
  success: boolean;
  operationId: string;
  scope: 'all_tenants_operational' | 'selected_tenants_operational' | 'selected_tenants_factory';
  safetyBackupId: string;
  deletedTenantsCount: number;
  deletedDocumentsTotal: number;
  perTenantDeleted: Record<string, number>;
  protectedItems: string[];
  completedAt: string;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function getDefaultRetentionForPlan(planId: string) {
  if (planId.includes('enterprise')) return { daily: 14, weekly: 8, monthly: 12 };
  if (planId.includes('professional')) return { daily: 7, weekly: 4, monthly: 6 };
  return { daily: 3, weekly: 2, monthly: 3 };
}

export function computeNextScheduledAt(schedule: {
  enabled: boolean;
  frequency: 'daily' | 'weekly' | 'monthly';
  dayOfWeek: number;
  dayOfMonth: number;
  timeOfDay: string;
}): string {
  if (!schedule.enabled) return '';
  const [hhStr, mmStr] = (schedule.timeOfDay || '02:00').split(':');
  const hh = Math.min(23, Math.max(0, Number(hhStr) || 2));
  const mm = Math.min(59, Math.max(0, Number(mmStr) || 0));

  const now = new Date();
  const candidate = new Date(now);
  candidate.setHours(hh, mm, 0, 0);

  if (schedule.frequency === 'daily') {
    if (candidate <= now) candidate.setDate(candidate.getDate() + 1);
  } else if (schedule.frequency === 'weekly') {
    const targetDay = Math.min(6, Math.max(0, Number(schedule.dayOfWeek) || 0));
    const diff = (targetDay - candidate.getDay() + 7) % 7;
    candidate.setDate(candidate.getDate() + diff);
    if (candidate <= now) candidate.setDate(candidate.getDate() + 7);
  } else {
    const targetDom = Math.min(28, Math.max(1, Number(schedule.dayOfMonth) || 1));
    candidate.setDate(targetDom);
    if (candidate <= now) {
      candidate.setMonth(candidate.getMonth() + 1);
      candidate.setDate(targetDom);
    }
  }
  return candidate.toISOString();
}

async function callBackupApi<T>(
  path: string,
  method: 'POST' | 'DELETE',
  body: Record<string, unknown>,
  options?: { expectBlob?: boolean }
): Promise<T> {
  const driveToken = getDriveAccessToken();
  if (!driveToken) {
    throw new Error('Sesi Google Drive belum aktif atau token habis masa berlakunya. Klik Hubungkan / Reconnect Google Drive.');
  }

  return apiRequest<T>(`/api/backup${path}`, {
    method,
    headers: {
      'X-Google-Drive-Token': driveToken,
    },
    body,
    expectBlob: options?.expectBlob,
    fallbackErrorMessage: 'Permintaan backup ke Google Drive gagal.',
  });
}

export async function loadTenantBackupState(tenantId: string): Promise<{
  connection: BackupConnectionRecord | null;
  schedule: BackupScheduleRecord | null;
  history: BackupHistoryRecord[];
  restoreJobs: RestoreJobRecord[];
  resetJobs: ResetJobRecord[];
}> {
  try {
    const [connSnap, schedSnap, histSnap, restSnap, resetSnap] = await Promise.all([
      getDoc(doc(db, 'tenants', tenantId, 'backup_connections', 'google_drive')),
      getDoc(doc(db, 'tenants', tenantId, 'backup_schedules', 'default')),
      getDocs(query(collection(db, 'tenants', tenantId, 'backup_history'), limit(100))),
      getDocs(query(collection(db, 'tenants', tenantId, 'restore_jobs'), limit(50))),
      getDocs(query(collection(db, 'tenants', tenantId, 'reset_jobs'), limit(50))).catch(() => null),
    ]);

    const history = histSnap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<BackupHistoryRecord, 'id'>) }))
      .sort((a, b) => (b.startedAt || '').localeCompare(a.startedAt || ''));

    const restoreJobs = restSnap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<RestoreJobRecord, 'id'>) }))
      .sort((a, b) => (b.startedAt || '').localeCompare(a.startedAt || ''));

    const resetJobs = resetSnap
      ? resetSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<ResetJobRecord, 'id'>) }))
          .sort((a, b) => (b.startedAt || '').localeCompare(a.startedAt || ''))
      : [];

    return {
      connection: connSnap.exists()
        ? ({ id: connSnap.id, ...(connSnap.data() as Omit<BackupConnectionRecord, 'id'>) })
        : null,
      schedule: schedSnap.exists()
        ? ({ id: schedSnap.id, ...(schedSnap.data() as Omit<BackupScheduleRecord, 'id'>) })
        : null,
      history,
      restoreJobs,
      resetJobs,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `tenants/${tenantId}/backup_state`);
  }
}

export async function syncPlatformBackupTelemetry(params: {
  tenant: Tenant;
  connection: BackupConnectionRecord | null;
  schedule: BackupScheduleRecord | null;
  history: BackupHistoryRecord[];
}) {
  const verified = params.history.filter((h) => h.status === 'verified');
  const failed = params.history.filter((h) => h.status === 'failed');
  const totalStorageBytes = verified.reduce((s, h) => s + Math.max(0, safeNumber(h.fileSizeBytes)), 0);
  const latest = params.history[0];

  try {
    await setDoc(doc(db, 'platform_backup_telemetry', params.tenant.tenantId), {
      tenantId: params.tenant.tenantId,
      tenantName: params.tenant.name,
      driveConnected: params.connection?.status === 'connected',
      connectionStatus: params.connection?.status || 'disconnected',
      autoBackupEnabled: Boolean(params.schedule?.enabled),
      frequency: params.schedule?.frequency || 'daily',
      lastBackupAt: latest?.completedAt || latest?.startedAt || '',
      lastBackupStatus: latest?.status || 'none',
      successCount: verified.length,
      failedCount: failed.length,
      totalStorageBytes,
      nextScheduledAt: params.schedule?.nextRunAt || '',
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Telemetry update is non-blocking for operational flows
  }
}

export async function connectTenantGoogleDrive(params: {
  tenant: Tenant;
  uid: string;
  userEmail: string;
  role: TenantRole;
}): Promise<BackupConnectionRecord> {
  const authRes = await connectGoogleDrive();

  const driveRes = await callBackupApi<{
    connected: boolean;
    folderId: string;
    folderName: string;
    folderUrl: string;
    scopeGranted: string;
    checkedAt: string;
  }>('/drive/connect', 'POST', { tenantId: params.tenant.tenantId });

  const docRef = doc(db, 'tenants', params.tenant.tenantId, 'backup_connections', 'google_drive');
  const existing = await getDoc(docRef);
  const nowIso = new Date().toISOString();

  const recordPayload = {
    tenantId: params.tenant.tenantId,
    provider: 'google_drive' as const,
    status: 'connected' as const,
    googleEmail: authRes.googleEmail || params.userEmail,
    folderId: driveRes.folderId,
    folderName: driveRes.folderName,
    folderUrl: driveRes.folderUrl,
    scopeGranted: driveRes.scopeGranted,
    permissionStatus: 'active' as const,
    connectedAt: nowIso,
    lastSyncedAt: driveRes.checkedAt || nowIso,
    lastError: '',
  };

  if (existing.exists()) {
    await updateDoc(docRef, {
      ...recordPayload,
      updatedAt: serverTimestamp(),
    });
  } else {
    await setDoc(docRef, {
      ...recordPayload,
      createdBy: params.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  await logTenantAudit({
    tenantId: params.tenant.tenantId,
    actorUid: params.uid,
    actorEmail: params.userEmail,
    role: params.role,
    module: 'Google Drive Backup',
    action: 'CONNECT_GOOGLE_DRIVE',
    beforeValue: existing.exists() ? String(existing.data()?.status || 'disconnected') : 'none',
    afterValue: `${recordPayload.googleEmail} · Folder ${driveRes.folderName}`,
    reason: 'Otorisasi akun Google Drive perusahaan untuk backup terenkripsi',
  });

  return { id: 'google_drive', createdBy: params.uid, ...recordPayload };
}

export async function disconnectTenantGoogleDrive(params: {
  tenant: Tenant;
  uid: string;
  userEmail: string;
  role: TenantRole;
}) {
  await disconnectGoogleDriveSession();
  const docRef = doc(db, 'tenants', params.tenant.tenantId, 'backup_connections', 'google_drive');
  const existing = await getDoc(docRef);
  if (existing.exists()) {
    await updateDoc(docRef, {
      status: 'disconnected',
      permissionStatus: 'revoked',
      lastError: '',
      updatedAt: serverTimestamp(),
    });
  }
  await logTenantAudit({
    tenantId: params.tenant.tenantId,
    actorUid: params.uid,
    actorEmail: params.userEmail,
    role: params.role,
    module: 'Google Drive Backup',
    action: 'DISCONNECT_GOOGLE_DRIVE',
    beforeValue: 'connected',
    afterValue: 'disconnected',
    reason: 'Admin memutus koneksi Google Drive perusahaan',
  });
}

export async function saveBackupSchedule(params: {
  tenant: Tenant;
  uid: string;
  userEmail: string;
  role: TenantRole;
  schedule: Omit<BackupScheduleRecord, 'id' | 'tenantId' | 'createdBy' | 'createdAt' | 'updatedAt' | 'nextRunAt'>;
}): Promise<BackupScheduleRecord> {
  const nextRunAt = computeNextScheduledAt(params.schedule);
  const docRef = doc(db, 'tenants', params.tenant.tenantId, 'backup_schedules', 'default');
  const existing = await getDoc(docRef);

  const payload = sanitizeFirestorePayload({
    tenantId: params.tenant.tenantId,
    ...params.schedule,
    nextRunAt,
  });

  if (existing.exists()) {
    await updateDoc(docRef, {
      ...payload,
      updatedAt: serverTimestamp(),
    });
  } else {
    await setDoc(docRef, {
      ...payload,
      createdBy: params.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  await logTenantAudit({
    tenantId: params.tenant.tenantId,
    actorUid: params.uid,
    actorEmail: params.userEmail,
    role: params.role,
    module: 'Google Drive Backup',
    action: 'UPDATE_BACKUP_SCHEDULE',
    beforeValue: existing.exists() ? `${existing.data()?.frequency}` : 'default',
    afterValue: `${params.schedule.enabled ? 'Aktif' : 'Nonaktif'} · ${params.schedule.frequency} ${params.schedule.timeOfDay}`,
    reason: 'Konfigurasi jadwal backup otomatis & retensi perusahaan',
  });

  return { id: 'default', createdBy: params.uid, ...payload };
}

export async function runTenantBackupToDrive(params: {
  tenant: Tenant;
  uid: string;
  userEmail: string;
  role: TenantRole;
  triggerType: 'manual' | 'scheduled';
  schedule: BackupScheduleRecord | null;
  currentHistory: BackupHistoryRecord[];
  folderId?: string;
  onStage?: (stageLabel: string, pct: number) => void;
}): Promise<BackupHistoryRecord> {
  const tokenInfo = getDriveTokenInfo();
  if (!tokenInfo.connected) {
    throw new Error('Token Google Drive belum terhubung atau kedaluwarsa. Klik Connect / Reconnect terlebih dahulu.');
  }

  const startedAt = new Date().toISOString();
  const tempId = `bkp_${Date.now().toString(36)}`;
  const retentionDefaults = getDefaultRetentionForPlan(params.tenant.planId);
  const retention = {
    daily: params.schedule?.retentionDaily ?? retentionDefaults.daily,
    weekly: params.schedule?.retentionWeekly ?? retentionDefaults.weekly,
    monthly: params.schedule?.retentionMonthly ?? retentionDefaults.monthly,
  };
  const lockedDriveFileIds = params.currentHistory
    .filter((h) => h.lockedByRestore && h.driveFileId)
    .map((h) => h.driveFileId);

  params.onStage?.('Mengumpulkan data seluruh modul tenant...', 25);

  try {
    params.onStage?.('Mengenkripsi arsip AES-256-GCM & mengunggah ke Google Drive...', 60);
    const res = await callBackupApi<{
      backupId: string;
      fileName: string;
      driveFileId: string;
      driveFolderId: string;
      driveFolderName: string;
      driveFolderUrl: string;
      driveWebViewLink: string;
      fileSizeBytes: number;
      recordCount: number;
      checksumSha256: string;
      appVersion: string;
      schemaVersion: string;
      moduleCounts: Record<string, number>;
      completedAt: string;
      prunedDriveFileIds: string[];
    }>('/run', 'POST', {
      tenantId: params.tenant.tenantId,
      triggerType: params.triggerType,
      folderId: params.folderId,
      retention,
      lockedDriveFileIds,
    });

    params.onStage?.('Memverifikasi integritas file & memperbarui riwayat...', 90);

    const record: Omit<BackupHistoryRecord, 'id'> = {
      tenantId: params.tenant.tenantId,
      createdBy: params.uid,
      backupId: res.backupId,
      triggerType: params.triggerType,
      status: 'verified',
      fileName: res.fileName,
      driveFileId: res.driveFileId,
      driveFolderId: res.driveFolderId,
      driveWebViewLink: res.driveWebViewLink,
      googleEmail: tokenInfo.googleEmail || params.userEmail,
      appVersion: res.appVersion,
      schemaVersion: res.schemaVersion,
      fileSizeBytes: res.fileSizeBytes,
      recordCount: res.recordCount,
      checksumSha256: res.checksumSha256,
      encrypted: true,
      encryptionAlgorithm: 'AES-256-GCM',
      lockedByRestore: false,
      moduleCountsJson: JSON.stringify(res.moduleCounts),
      errorMessage: '',
      startedAt,
      completedAt: res.completedAt,
    };

    await setDoc(doc(db, 'tenants', params.tenant.tenantId, 'backup_history', res.backupId), {
      ...record,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    // Mark pruned backups in history as deleted
    if (res.prunedDriveFileIds?.length) {
      for (const h of params.currentHistory) {
        if (res.prunedDriveFileIds.includes(h.driveFileId)) {
          await updateDoc(doc(db, 'tenants', params.tenant.tenantId, 'backup_history', h.id), {
            status: 'deleted',
            updatedAt: serverTimestamp(),
          }).catch(() => undefined);
        }
      }
    }

    // Update lastSyncedAt on connection & schedule
    await updateDoc(doc(db, 'tenants', params.tenant.tenantId, 'backup_connections', 'google_drive'), {
      lastSyncedAt: res.completedAt,
      folderId: res.driveFolderId,
      folderName: res.driveFolderName,
      folderUrl: res.driveFolderUrl,
      status: 'connected',
      lastError: '',
      updatedAt: serverTimestamp(),
    }).catch(() => undefined);

    if (params.schedule) {
      await updateDoc(doc(db, 'tenants', params.tenant.tenantId, 'backup_schedules', 'default'), {
        lastRunAt: res.completedAt,
        lastRunStatus: 'verified',
        nextRunAt: computeNextScheduledAt(params.schedule),
        updatedAt: serverTimestamp(),
      }).catch(() => undefined);
    }

    await logTenantAudit({
      tenantId: params.tenant.tenantId,
      actorUid: params.uid,
      actorEmail: params.userEmail,
      role: params.role,
      module: 'Google Drive Backup',
      action: params.triggerType === 'scheduled' ? 'RUN_SCHEDULED_BACKUP' : 'RUN_MANUAL_BACKUP',
      beforeValue: '-',
      afterValue: `${res.fileName} (${res.recordCount} data, ${formatBytes(res.fileSizeBytes)})`,
      reason: 'Pencadangan terenkripsi terverifikasi ke Google Drive',
    });

    params.onStage?.('Backup terverifikasi selesai.', 100);
    return { id: res.backupId, ...record };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Backup gagal.';
    const failRecord: Omit<BackupHistoryRecord, 'id'> = {
      tenantId: params.tenant.tenantId,
      createdBy: params.uid,
      backupId: tempId,
      triggerType: params.triggerType,
      status: 'failed',
      fileName: `FARMOHUB_BACKUP_${params.tenant.tenantId.toUpperCase()}_FAILED.zip`,
      driveFileId: '',
      driveFolderId: '',
      driveWebViewLink: '',
      googleEmail: tokenInfo.googleEmail || params.userEmail,
      appVersion: '2.4.0',
      schemaVersion: '1.0.0',
      fileSizeBytes: 0,
      recordCount: 0,
      checksumSha256: '',
      encrypted: true,
      encryptionAlgorithm: 'AES-256-GCM',
      lockedByRestore: false,
      moduleCountsJson: '{}',
      errorMessage: errMsg,
      startedAt,
      completedAt: new Date().toISOString(),
    };

    await setDoc(doc(db, 'tenants', params.tenant.tenantId, 'backup_history', tempId), {
      ...failRecord,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }).catch(() => undefined);

    if (errMsg.toLowerCase().includes('kedaluwarsa') || errMsg.toLowerCase().includes('token')) {
      await updateDoc(doc(db, 'tenants', params.tenant.tenantId, 'backup_connections', 'google_drive'), {
        status: 'expired',
        permissionStatus: 'expired',
        lastError: errMsg,
        updatedAt: serverTimestamp(),
      }).catch(() => undefined);
    }

    throw err;
  }
}

export async function listDriveBackupsDirectly(
  tenantId: string,
  folderId?: string
): Promise<DriveBackupFileItem[]> {
  const res = await callBackupApi<{ files: DriveBackupFileItem[] }>('/drive/list', 'POST', {
    tenantId,
    folderId,
  });
  return res.files;
}

export async function inspectDriveBackupForRestore(
  tenantId: string,
  driveFileId: string
): Promise<BackupInspectResult> {
  return callBackupApi<BackupInspectResult>('/inspect', 'POST', {
    tenantId,
    driveFileId,
  });
}

export async function executeTenantRestore(params: {
  tenant: Tenant;
  uid: string;
  userEmail: string;
  role: TenantRole;
  driveFileId: string;
  backupId: string;
  fileName: string;
  mode: 'full' | 'selective';
  strategy?: 'replace' | 'merge';
  selectedModules: BackupModuleKey[];
  autoBackupBeforeRestore: boolean;
}) {
  const effectiveStrategy = params.strategy || 'replace';
  const jobId = `rst_${Date.now().toString(36)}`;
  const startedAt = new Date().toISOString();

  // Lock history record during restore if exists
  const histRef = doc(db, 'tenants', params.tenant.tenantId, 'backup_history', params.backupId);
  const histSnap = await getDoc(histRef);
  if (histSnap.exists()) {
    await updateDoc(histRef, { lockedByRestore: true, updatedAt: serverTimestamp() }).catch(() => undefined);
  }

  await setDoc(doc(db, 'tenants', params.tenant.tenantId, 'restore_jobs', jobId), {
    tenantId: params.tenant.tenantId,
    createdBy: params.uid,
    backupId: params.backupId,
    fileName: params.fileName,
    mode: params.mode,
    selectedModulesJson: JSON.stringify(params.selectedModules),
    preRestoreBackupId: '',
    status: 'restoring',
    restoredCount: 0,
    warningsJson: '[]',
    errorMessage: '',
    actorEmail: params.userEmail,
    startedAt,
    completedAt: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  try {
    const res = await callBackupApi<{
      success: boolean;
      restoredCount: number;
      removedCount?: number;
      restoredPerModule: Record<string, number>;
      removedPerModule?: Record<string, number>;
      strategy?: 'replace' | 'merge';
      preRestoreBackup?: {
        backupId: string;
        fileName: string;
        driveFileId: string;
        driveFolderId: string;
        driveWebViewLink: string;
        fileSizeBytes: number;
        recordCount: number;
        checksumSha256: string;
        appVersion: string;
        schemaVersion: string;
        moduleCounts: Record<string, number>;
        completedAt: string;
      } | null;
      warnings: string[];
      completedAt: string;
    }>('/restore', 'POST', {
      tenantId: params.tenant.tenantId,
      driveFileId: params.driveFileId,
      mode: params.mode,
      strategy: effectiveStrategy,
      selectedModules: params.selectedModules,
      autoBackupBeforeRestore: params.autoBackupBeforeRestore,
    });

    if (res.preRestoreBackup) {
      const pre = res.preRestoreBackup;
      await setDoc(doc(db, 'tenants', params.tenant.tenantId, 'backup_history', pre.backupId), {
        tenantId: params.tenant.tenantId,
        createdBy: params.uid,
        backupId: pre.backupId,
        triggerType: 'pre_restore',
        status: 'verified',
        fileName: pre.fileName,
        driveFileId: pre.driveFileId,
        driveFolderId: pre.driveFolderId,
        driveWebViewLink: pre.driveWebViewLink,
        googleEmail: getDriveTokenInfo().googleEmail || params.userEmail,
        appVersion: pre.appVersion,
        schemaVersion: pre.schemaVersion,
        fileSizeBytes: pre.fileSizeBytes,
        recordCount: pre.recordCount,
        checksumSha256: pre.checksumSha256,
        encrypted: true,
        encryptionAlgorithm: 'AES-256-GCM',
        lockedByRestore: false,
        moduleCountsJson: JSON.stringify(pre.moduleCounts),
        errorMessage: '',
        startedAt,
        completedAt: pre.completedAt,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await updateDoc(doc(db, 'tenants', params.tenant.tenantId, 'restore_jobs', jobId), {
      status: 'completed',
      preRestoreBackupId: res.preRestoreBackup?.backupId || '',
      restoredCount: res.restoredCount,
      warningsJson: JSON.stringify(res.warnings || []),
      completedAt: res.completedAt,
      updatedAt: serverTimestamp(),
    });

    await logTenantAudit({
      tenantId: params.tenant.tenantId,
      actorUid: params.uid,
      actorEmail: params.userEmail,
      role: params.role,
      module: 'Restore Data',
      action: params.mode === 'full' ? 'FULL_RESTORE' : 'SELECTIVE_RESTORE',
      beforeValue: `Pre-restore backup: ${res.preRestoreBackup?.backupId || 'none'}`,
      afterValue: `${res.restoredCount} dokumen dipulihkan dari ${params.fileName}`,
      reason: `Pemulihan data (${params.mode}) oleh ${params.userEmail}`,
    });

    return res;
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Restore gagal.';
    await updateDoc(doc(db, 'tenants', params.tenant.tenantId, 'restore_jobs', jobId), {
      status: errMsg.includes('rollback') ? 'rolled_back' : 'failed',
      errorMessage: errMsg,
      completedAt: new Date().toISOString(),
      updatedAt: serverTimestamp(),
    }).catch(() => undefined);
    throw err;
  } finally {
    if (histSnap.exists()) {
      await updateDoc(histRef, { lockedByRestore: false, updatedAt: serverTimestamp() }).catch(() => undefined);
    }
  }
}

export async function downloadDriveBackupZip(
  tenantId: string,
  driveFileId: string,
  fileName: string
) {
  const blob = await callBackupApi<Blob>(
    '/download',
    'POST',
    { tenantId, driveFileId },
    { expectBlob: true }
  );
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName || `FARMOHUB_BACKUP_${tenantId}.zip`;
  a.click();
  URL.revokeObjectURL(url);
}

export async function listDriveBackupFolders(tenantId: string): Promise<DriveFolderItem[]> {
  const res = await callBackupApi<{ folders: DriveFolderItem[] }>('/drive/folders', 'POST', {
    tenantId,
    action: 'list',
  });
  return res.folders;
}

export async function createDriveBackupFolder(
  tenantId: string,
  folderName: string
): Promise<{ created: DriveFolderItem; folders: DriveFolderItem[] }> {
  return callBackupApi<{ created: DriveFolderItem; folders: DriveFolderItem[] }>('/drive/folders', 'POST', {
    tenantId,
    action: 'create',
    folderName,
  });
}

export async function selectTenantDriveBackupFolder(params: {
  tenant: Tenant;
  uid: string;
  userEmail: string;
  role: TenantRole;
  folder: DriveFolderItem;
}) {
  const docRef = doc(db, 'tenants', params.tenant.tenantId, 'backup_connections', 'google_drive');
  await updateDoc(docRef, {
    folderId: params.folder.folderId,
    folderName: params.folder.folderName,
    folderUrl: params.folder.folderUrl,
    lastSyncedAt: new Date().toISOString(),
    updatedAt: serverTimestamp(),
  });
  await logTenantAudit({
    tenantId: params.tenant.tenantId,
    actorUid: params.uid,
    actorEmail: params.userEmail,
    role: params.role,
    module: 'Google Drive Backup',
    action: 'SELECT_DRIVE_FOLDER',
    beforeValue: '-',
    afterValue: `${params.folder.folderName} (${params.folder.folderId})`,
    reason: 'Pemilihan folder tujuan backup Google Drive perusahaan',
  });
}

export async function deleteDriveBackupSafely(params: {
  tenant: Tenant;
  uid: string;
  userEmail: string;
  role: TenantRole;
  backup: BackupHistoryRecord;
  verifiedBackupCount?: number;
}) {
  if (params.backup.lockedByRestore) {
    throw new Error('Backup sedang terkunci oleh proses restore aktif.');
  }
  if (
    params.backup.status === 'verified' &&
    typeof params.verifiedBackupCount === 'number' &&
    params.verifiedBackupCount <= 1
  ) {
    throw new Error(
      'Backup terakhir yang terverifikasi tidak dapat dihapus demi keamanan pemulihan data. Buat backup baru terlebih dahulu.'
    );
  }
  if (params.backup.driveFileId) {
    await callBackupApi('/drive/file', 'DELETE', {
      tenantId: params.tenant.tenantId,
      driveFileId: params.backup.driveFileId,
      backupId: params.backup.id,
      lockedByRestore: params.backup.lockedByRestore,
    });
  }
  await deleteDoc(doc(db, 'tenants', params.tenant.tenantId, 'backup_history', params.backup.id));
  await logTenantAudit({
    tenantId: params.tenant.tenantId,
    actorUid: params.uid,
    actorEmail: params.userEmail,
    role: params.role,
    module: 'Google Drive Backup',
    action: 'DELETE_BACKUP_FILE',
    beforeValue: params.backup.fileName,
    afterValue: 'deleted',
    reason: 'Penghapusan file backup secara manual oleh admin tenant',
  });
}

// -----------------------------------------------------------------------------
// Local Snapshot Export, Local File Restore & Comprehensive Reset (No Drive OAuth required)
// -----------------------------------------------------------------------------

const MAX_LOCAL_UPLOAD_BYTES = Math.floor(3.5 * 1024 * 1024);

export async function downloadLocalTenantSnapshot(
  tenantId: string,
  format: 'zip' | 'json' = 'zip'
): Promise<{ fileName: string; sizeBytes: number }> {
  const blob = await apiRequest<Blob>('/api/backup/snapshot-export', {
    method: 'POST',
    body: { tenantId, format },
    expectBlob: true,
    fallbackErrorMessage: 'Gagal membuat arsip cadangan lokal menyeluruh.',
  });
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '_');
  const ext = format === 'json' ? 'json' : 'zip';
  const fileName = `FARMOHUB_SNAPSHOT_${tenantId.toUpperCase()}_${stamp}.${ext}`;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
  return { fileName, sizeBytes: blob.size };
}

export function readBackupFileAsBase64(file: File): Promise<string> {
  if (!file || file.size <= 0) {
    return Promise.reject(new Error('File backup kosong atau tidak valid.'));
  }
  if (file.size > MAX_LOCAL_UPLOAD_BYTES) {
    return Promise.reject(
      new Error('Ukuran file backup melebihi batas unggah langsung 3,5 MB. Gunakan Google Drive Restore untuk arsip berukuran besar.')
    );
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const commaIdx = dataUrl.indexOf(',');
      if (commaIdx === -1) {
        reject(new Error('Gagal membaca isi file backup.'));
        return;
      }
      resolve(dataUrl.slice(commaIdx + 1));
    };
    reader.onerror = () => reject(new Error('Gagal membaca file dari perangkat Anda.'));
    reader.readAsDataURL(file);
  });
}

export async function inspectLocalBackupFile(
  tenantId: string,
  fileName: string,
  fileBase64: string
): Promise<BackupInspectResult> {
  return apiRequest<BackupInspectResult>('/api/backup/local/inspect', {
    method: 'POST',
    body: { tenantId, fileName, fileBase64 },
    fallbackErrorMessage: 'Validasi file backup lokal gagal.',
  });
}

export async function executeLocalTenantRestore(params: {
  tenantId: string;
  fileName: string;
  fileBase64: string;
  mode: 'full' | 'selective';
  strategy: 'replace' | 'merge';
  selectedModules: BackupModuleKey[];
  confirmPhrase: string;
}): Promise<LocalRestoreResult> {
  return apiRequest<LocalRestoreResult>('/api/backup/local/restore', {
    method: 'POST',
    body: params,
    fallbackErrorMessage: 'Pemulihan data dari file lokal gagal.',
  });
}

export async function fetchResetPreview(tenantId: string): Promise<ResetPreviewResult> {
  return apiRequest<ResetPreviewResult>('/api/backup/reset/preview', {
    method: 'POST',
    body: { tenantId },
    fallbackErrorMessage: 'Gagal memindai inventaris data tenant untuk pratinjau reset.',
  });
}

export async function createPreResetSafetyBackup(
  tenantId: string,
  folderId?: string
): Promise<PreResetSafetyBackupResult> {
  const driveToken = getDriveAccessToken();
  const headers: Record<string, string> = {};
  if (driveToken) {
    headers['X-Google-Drive-Token'] = driveToken;
  }
  return apiRequest<PreResetSafetyBackupResult>('/api/backup/reset/safety-backup', {
    method: 'POST',
    headers,
    body: { tenantId, folderId },
    fallbackErrorMessage: 'Backup pengaman pra-reset gagal dibuat. Proses reset dibatalkan.',
  });
}

export function triggerDownloadFromBase64(base64: string, fileName: string, mimeType = 'application/zip') {
  if (!base64) return;
  const binStr = atob(base64);
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i += 1) {
    bytes[i] = binStr.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}

export async function executeComprehensiveTenantReset(params: {
  tenantId: string;
  preset: 'operational' | 'factory_with_defaults' | 'custom';
  selectedModules: BackupModuleKey[];
  restoreDefaultMasterData: boolean;
  safetyBackupId: string;
  confirmPhrase: string;
  reason: string;
}): Promise<ResetExecuteResult> {
  return apiRequest<ResetExecuteResult>('/api/backup/reset/execute', {
    method: 'POST',
    body: params,
    fallbackErrorMessage: 'Reset data menyeluruh gagal dijalankan.',
  });
}

// -----------------------------------------------------------------------------
// Founder-Only Full Platform Backup & Platform Reset
// -----------------------------------------------------------------------------

export async function exportFullPlatformBackup(
  format: 'zip' | 'json' = 'zip',
  backupType: 'full_platform' | 'pre_platform_reset' = 'full_platform'
): Promise<{ fileName: string; sizeBytes: number }> {
  const blob = await apiRequest<Blob>('/api/backup/platform/export', {
    method: 'POST',
    body: { format, backupType },
    expectBlob: true,
    fallbackErrorMessage: 'Gagal membuat Full Platform Backup.',
  });
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '_');
  const fileName = `FARMOHUB_FULL_PLATFORM_${stamp}.${format}`;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
  return { fileName, sizeBytes: blob.size };
}

export async function fetchPlatformResetPreview(): Promise<PlatformResetPreviewResult> {
  return apiRequest<PlatformResetPreviewResult>('/api/backup/platform/reset/preview', {
    method: 'POST',
    body: {},
    fallbackErrorMessage: 'Gagal memuat pratinjau Reset Platform.',
  });
}

export async function executePlatformReset(params: {
  scope: 'all_tenants_operational' | 'selected_tenants_operational' | 'selected_tenants_factory';
  targetTenantIds: string[];
  safetyBackupId: string;
  confirmPhrase: string;
  reason: string;
  restoreDefaultMasterData: boolean;
}): Promise<PlatformResetExecuteResult> {
  return apiRequest<PlatformResetExecuteResult>('/api/backup/platform/reset/execute', {
    method: 'POST',
    body: params,
    fallbackErrorMessage: 'Eksekusi Reset Platform gagal.',
  });
}

export async function loadPlatformRecoveryHistory(): Promise<{
  platformBackups: PlatformBackupRecord[];
  platformResetJobs: PlatformResetJobRecord[];
}> {
  const [bkpSnap, rstSnap] = await Promise.all([
    getDocs(query(collection(db, 'platform_backup_history'), limit(50))).catch(() => null),
    getDocs(query(collection(db, 'platform_reset_jobs'), limit(50))).catch(() => null),
  ]);
  const platformBackups = bkpSnap
    ? bkpSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<PlatformBackupRecord, 'id'>) }))
        .sort((a, b) => (b.startedAt || '').localeCompare(a.startedAt || ''))
    : [];
  const platformResetJobs = rstSnap
    ? rstSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<PlatformResetJobRecord, 'id'>) }))
        .sort((a, b) => (b.startedAt || '').localeCompare(a.startedAt || ''))
    : [];
  return { platformBackups, platformResetJobs };
}

