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
  auth,
  connectGoogleDrive,
  db,
  disconnectGoogleDriveSession,
  getDriveAccessToken,
  getDriveTokenInfo,
  handleFirestoreError,
  OperationType,
} from '../firebase';
import { logTenantAudit } from './bootstrapService';
import { safeNumber, sanitizeFirestorePayload } from '../lib/firestoreSanitize';
import type {
  BackupConnectionRecord,
  BackupHistoryRecord,
  BackupModuleKey,
  BackupScheduleRecord,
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

export interface BackupInspectResult {
  valid: boolean;
  driveFileId: string;
  fileName: string;
  fileSizeBytes: number;
  manifest: {
    backupId: string;
    tenantId: string;
    tenantName: string;
    createdAt: string;
    appVersion: string;
    schemaVersion: string;
    triggerType: string;
    recordCount: number;
    checksumSha256: string;
    encrypted: boolean;
    algorithm: string;
  };
  moduleBreakdown: Array<{
    key: BackupModuleKey;
    label: string;
    description: string;
    recordCount: number;
    dependencies: BackupModuleKey[];
  }>;
  attachmentsCount: number;
  warnings: string[];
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
  const user = auth.currentUser;
  if (!user) throw new Error('Sesi login Firebase tidak aktif.');
  const idToken = await user.getIdToken();
  const driveToken = getDriveAccessToken();
  if (!driveToken) {
    throw new Error('Sesi Google Drive belum aktif atau token habis masa berlakunya. Klik Hubungkan / Reconnect Google Drive.');
  }

  const resp = await fetch(`/api/backup${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${idToken}`,
      'X-Google-Drive-Token': driveToken,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  if (!resp.ok) {
    let msg = `Permintaan backup gagal (${resp.status})`;
    try {
      const errJson = (await resp.json()) as { error?: string; code?: string };
      if (errJson.error) msg = errJson.error;
    } catch {
      // Ignore parse error
    }
    throw new Error(msg);
  }

  if (options?.expectBlob) {
    return (await resp.blob()) as unknown as T;
  }
  return (await resp.json()) as T;
}

export async function loadTenantBackupState(tenantId: string): Promise<{
  connection: BackupConnectionRecord | null;
  schedule: BackupScheduleRecord | null;
  history: BackupHistoryRecord[];
  restoreJobs: RestoreJobRecord[];
}> {
  try {
    const [connSnap, schedSnap, histSnap, restSnap] = await Promise.all([
      getDoc(doc(db, 'tenants', tenantId, 'backup_connections', 'google_drive')),
      getDoc(doc(db, 'tenants', tenantId, 'backup_schedules', 'default')),
      getDocs(query(collection(db, 'tenants', tenantId, 'backup_history'), limit(100))),
      getDocs(query(collection(db, 'tenants', tenantId, 'restore_jobs'), limit(50))),
    ]);

    const history = histSnap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<BackupHistoryRecord, 'id'>) }))
      .sort((a, b) => (b.startedAt || '').localeCompare(a.startedAt || ''));

    const restoreJobs = restSnap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<RestoreJobRecord, 'id'>) }))
      .sort((a, b) => (b.startedAt || '').localeCompare(a.startedAt || ''));

    return {
      connection: connSnap.exists()
        ? ({ id: connSnap.id, ...(connSnap.data() as Omit<BackupConnectionRecord, 'id'>) })
        : null,
      schedule: schedSnap.exists()
        ? ({ id: schedSnap.id, ...(schedSnap.data() as Omit<BackupScheduleRecord, 'id'>) })
        : null,
      history,
      restoreJobs,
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
  selectedModules: BackupModuleKey[];
  autoBackupBeforeRestore: boolean;
}) {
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
      restoredPerModule: Record<string, number>;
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

export async function deleteDriveBackupSafely(params: {
  tenant: Tenant;
  uid: string;
  userEmail: string;
  role: TenantRole;
  backup: BackupHistoryRecord;
}) {
  if (params.backup.lockedByRestore) {
    throw new Error('Backup sedang terkunci oleh proses restore aktif.');
  }
  if (params.backup.driveFileId) {
    await callBackupApi('/drive/file', 'DELETE', {
      tenantId: params.tenant.tenantId,
      driveFileId: params.backup.driveFileId,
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
