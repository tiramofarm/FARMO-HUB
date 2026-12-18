import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Cloud,
  CloudOff,
  Database,
  Download,
  ExternalLink,
  Eye,
  FileArchive,
  FileJson,
  FolderOpen,
  FolderPlus,
  HardDrive,
  History,
  Lock,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import { getDriveTokenInfo, getFirebaseAuthErrorDetails } from '../../firebase';
import {
  BACKUP_MODULES_CATALOG,
  type BackupInspectResult,
  connectTenantGoogleDrive,
  createDriveBackupFolder,
  deleteDriveBackupSafely,
  disconnectTenantGoogleDrive,
  downloadDriveBackupZip,
  downloadLocalTenantSnapshot,
  type DriveBackupFileItem,
  type DriveFolderItem,
  executeLocalTenantRestore,
  executeTenantRestore,
  fetchResetPreview,
  formatBytes,
  getDefaultRetentionForPlan,
  inspectDriveBackupForRestore,
  inspectLocalBackupFile,
  listDriveBackupFolders,
  listDriveBackupsDirectly,
  loadTenantBackupState,
  readBackupFileAsBase64,
  runTenantBackupToDrive,
  saveBackupSchedule,
  selectTenantDriveBackupFolder,
  syncPlatformBackupTelemetry,
} from '../../services/backupService';
import type {
  BackupConnectionRecord,
  BackupHistoryRecord,
  BackupModuleKey,
  BackupScheduleRecord,
  ResetJobRecord,
  RestoreJobRecord,
  Tenant,
  TenantRole,
} from '../../types/farmo';
import { KpiMetric, ModalDialog, PanelCard } from '../ui/Primitives';
import { MotionButton } from '../motion/MotionPrimitives';
import { KpiDrilldownModal, type KpiDrilldownData } from '../dashboard/KpiDrilldownModal';
import { SearchableDropdown } from '../shared/SearchableDropdown';
import { ComprehensiveResetPanel } from './ComprehensiveResetPanel';

type BackupSubTab =
  | 'drive'
  | 'schedule'
  | 'restore'
  | 'reset'
  | 'history'
  | 'restore_history'
  | 'reset_history';

export type DataManagementInitialSection =
  | 'backup_restore'
  | 'reset_data'
  | 'backup_history'
  | 'restore_history'
  | 'reset_history';

interface Props {
  tenant: Tenant;
  uid: string;
  userEmail: string;
  role: TenantRole;
  initialSection?: DataManagementInitialSection;
  onRefreshTenantData: () => Promise<void>;
  onBackupStateUpdated?: (summary: {
    connection: BackupConnectionRecord | null;
    schedule: BackupScheduleRecord | null;
    history: BackupHistoryRecord[];
  }) => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

const DAY_NAMES = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];

function formatDateTimeId(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('id-ID', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

function mapInitialSectionToTab(section?: DataManagementInitialSection): BackupSubTab {
  if (section === 'reset_data') return 'reset';
  if (section === 'backup_history') return 'history';
  if (section === 'restore_history') return 'restore_history';
  if (section === 'reset_history') return 'reset_history';
  return 'drive';
}

export function BackupRestoreView({
  tenant,
  uid,
  userEmail,
  role,
  initialSection,
  onRefreshTenantData,
  onBackupStateUpdated,
  onNotify,
}: Props) {
  const isTenantAdmin = role === 'tenant_super_admin' || role === 'admin';
  const [subTab, setSubTab] = useState<BackupSubTab>(() => mapInitialSectionToTab(initialSection));
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (initialSection) {
      setSubTab(mapInitialSectionToTab(initialSection));
    }
  }, [initialSection]);

  const [connection, setConnection] = useState<BackupConnectionRecord | null>(null);
  const [schedule, setSchedule] = useState<BackupScheduleRecord | null>(null);
  const [history, setHistory] = useState<BackupHistoryRecord[]>([]);
  const [restoreJobs, setRestoreJobs] = useState<RestoreJobRecord[]>([]);
  const [resetJobs, setResetJobs] = useState<ResetJobRecord[]>([]);
  const [dbStatus, setDbStatus] = useState<{
    totalDocs: number;
    operationalDocs: number;
    collectionsCount: number;
    scannedAt: string;
  } | null>(null);
  const [scanningDb, setScanningDb] = useState(false);
  const [tokenInfo, setTokenInfo] = useState(() => getDriveTokenInfo());
  const [drilldown, setDrilldown] = useState<KpiDrilldownData | null>(null);

  // Connect, Drive folder picker & manual backup states
  const [connectingDrive, setConnectingDrive] = useState(false);
  const [driveAuthError, setDriveAuthError] = useState<string | null>(null);
  const [driveFolders, setDriveFolders] = useState<DriveFolderItem[]>([]);
  const [loadingFolders, setLoadingFolders] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [confirmBackupOpen, setConfirmBackupOpen] = useState(false);
  const [confirmDisconnectOpen, setConfirmDisconnectOpen] = useState(false);
  const [backingUp, setBackingUp] = useState(false);
  const [backupProgress, setBackupProgress] = useState<{ label: string; pct: number } | null>(null);

  // Schedule form state
  const defaults = useMemo(() => getDefaultRetentionForPlan(tenant.planId), [tenant.planId]);
  const [schedEnabled, setSchedEnabled] = useState(false);
  const [schedFreq, setSchedFreq] = useState<'daily' | 'weekly' | 'monthly'>('daily');
  const [schedDow, setSchedDow] = useState(0);
  const [schedDom, setSchedDom] = useState(1);
  const [schedTime, setSchedTime] = useState('02:00');
  const [schedTz, setSchedTz] = useState('Asia/Jakarta');
  const [retDaily, setRetDaily] = useState(defaults.daily);
  const [retWeekly, setRetWeekly] = useState(defaults.weekly);
  const [retMonthly, setRetMonthly] = useState(defaults.monthly);
  const [autoPreRestore, setAutoPreRestore] = useState(true);
  const [notifySuccess, setNotifySuccess] = useState(true);
  const [notifyFailure, setNotifyFailure] = useState(true);
  const [savingSchedule, setSavingSchedule] = useState(false);

  // Local snapshot export state
  const [exportingLocalFormat, setExportingLocalFormat] = useState<'zip' | 'json' | null>(null);

  // Restore states
  const [restoreSource, setRestoreSource] = useState<'drive' | 'local'>('drive');
  const [driveFiles, setDriveFiles] = useState<DriveBackupFileItem[]>([]);
  const [loadingDriveList, setLoadingDriveList] = useState(false);
  const [selectedDriveFileId, setSelectedDriveFileId] = useState('');
  const [selectedBackupId, setSelectedBackupId] = useState('');
  const [localFileName, setLocalFileName] = useState('');
  const [localFileBase64, setLocalFileBase64] = useState('');
  const [localFileSize, setLocalFileSize] = useState(0);
  const [inspecting, setInspecting] = useState(false);
  const [inspectResult, setInspectResult] = useState<BackupInspectResult | null>(null);
  const [restoreMode, setRestoreMode] = useState<'full' | 'selective'>('full');
  const [restoreStrategy, setRestoreStrategy] = useState<'replace' | 'merge'>('replace');
  const [restoreAutoBackup, setRestoreAutoBackup] = useState(true);
  const [restoreConfirmPhrase, setRestoreConfirmPhrase] = useState('');
  const [selectedModules, setSelectedModules] = useState<BackupModuleKey[]>(
    BACKUP_MODULES_CATALOG.map((m) => m.key)
  );
  const [confirmRestoreOpen, setConfirmRestoreOpen] = useState(false);
  const [restoring, setRestoring] = useState(false);

  // History filter & modal states
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'verified' | 'failed' | 'deleted'>('all');
  const [typeFilter, setTypeFilter] = useState<'all' | 'manual' | 'scheduled' | 'pre_restore' | 'pre_reset'>('all');
  const [sortBy, setSortBy] = useState<'newest' | 'largest' | 'records'>('newest');
  const [detailBackup, setDetailBackup] = useState<BackupHistoryRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<BackupHistoryRecord | null>(null);
  const [deletingBackup, setDeletingBackup] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const scanDatabaseHealth = useCallback(async () => {
    if (!isTenantAdmin) return;
    setScanningDb(true);
    try {
      const prev = await fetchResetPreview(tenant.tenantId);
      setDbStatus({
        totalDocs: prev.totalAllRecords,
        operationalDocs: prev.totalOperationalRecords,
        collectionsCount: Object.keys(prev.collectionCounts || {}).length,
        scannedAt: prev.scannedAt,
      });
    } catch {
      // Non-blocking status probe
    } finally {
      setScanningDb(false);
    }
  }, [isTenantAdmin, tenant.tenantId]);

  const loadState = useCallback(async () => {
    setLoading(true);
    try {
      const state = await loadTenantBackupState(tenant.tenantId);
      setConnection(state.connection);
      setSchedule(state.schedule);
      setHistory(state.history);
      setRestoreJobs(state.restoreJobs);
      setResetJobs(state.resetJobs);
      setTokenInfo(getDriveTokenInfo());

      if (state.schedule) {
        setSchedEnabled(state.schedule.enabled);
        setSchedFreq(state.schedule.frequency);
        setSchedDow(state.schedule.dayOfWeek);
        setSchedDom(state.schedule.dayOfMonth);
        setSchedTime(state.schedule.timeOfDay);
        setSchedTz(state.schedule.timezone || 'Asia/Jakarta');
        setRetDaily(state.schedule.retentionDaily);
        setRetWeekly(state.schedule.retentionWeekly);
        setRetMonthly(state.schedule.retentionMonthly);
        setAutoPreRestore(state.schedule.autoBackupBeforeRestore);
        setNotifySuccess(state.schedule.notifyOnSuccess);
        setNotifyFailure(state.schedule.notifyOnFailure);
      }

      onBackupStateUpdated?.({
        connection: state.connection,
        schedule: state.schedule,
        history: state.history,
      });

      if (isTenantAdmin) {
        void syncPlatformBackupTelemetry({
          tenant,
          connection: state.connection,
          schedule: state.schedule,
          history: state.history,
        });
      }
    } finally {
      setLoading(false);
    }
  }, [isTenantAdmin, onBackupStateUpdated, tenant]);

  useEffect(() => {
    void loadState();
    void scanDatabaseHealth();
  }, [loadState, scanDatabaseHealth]);

  const handleLoadDriveFolders = async () => {
    if (!tokenInfo.connected) {
      onNotify('Hubungkan Google Drive terlebih dahulu untuk memuat daftar folder.', 'error');
      return;
    }
    setLoadingFolders(true);
    try {
      const folders = await listDriveBackupFolders(tenant.tenantId);
      setDriveFolders(folders);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal memuat folder Google Drive.', 'error');
    } finally {
      setLoadingFolders(false);
    }
  };

  const handleCreateCustomDriveFolder = async () => {
    if (!newFolderName.trim()) return;
    setCreatingFolder(true);
    try {
      const { created, folders } = await createDriveBackupFolder(
        tenant.tenantId,
        newFolderName.trim()
      );
      setDriveFolders(folders);
      await selectTenantDriveBackupFolder({
        tenant,
        uid,
        userEmail,
        role,
        folder: created,
      });
      setNewFolderName('');
      onNotify(`Folder baru "${created.folderName}" dibuat & ditetapkan sebagai folder tujuan backup.`);
      await loadState();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal membuat folder Google Drive.', 'error');
    } finally {
      setCreatingFolder(false);
    }
  };

  const handleSelectDriveFolder = async (folderId: string) => {
    const found = driveFolders.find((f) => f.folderId === folderId);
    if (!found) return;
    try {
      await selectTenantDriveBackupFolder({
        tenant,
        uid,
        userEmail,
        role,
        folder: found,
      });
      onNotify(`Folder tujuan backup diubah ke "${found.folderName}".`);
      await loadState();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal memilih folder tujuan.', 'error');
    }
  };

  const handleConnectDrive = async () => {
    if (!isTenantAdmin) return;
    setConnectingDrive(true);
    setDriveAuthError(null);
    try {
      await connectTenantGoogleDrive({
        tenant,
        uid,
        userEmail,
        role,
      });
      setTokenInfo(getDriveTokenInfo());
      onNotify('Google Drive perusahaan berhasil terhubung & folder backup terverifikasi.');
      await loadState();
      const folders = await listDriveBackupFolders(tenant.tenantId).catch(() => []);
      setDriveFolders(folders);
    } catch (err) {
      const details = getFirebaseAuthErrorDetails(err);
      setDriveAuthError(details.userMessage);
      onNotify(details.userMessage, 'error');
    } finally {
      setConnectingDrive(false);
    }
  };

  const handleDisconnectDrive = async () => {
    if (!isTenantAdmin) return;
    try {
      await disconnectTenantGoogleDrive({ tenant, uid, userEmail, role });
      setTokenInfo(getDriveTokenInfo());
      setDriveFolders([]);
      setConfirmDisconnectOpen(false);
      onNotify('Koneksi Google Drive diputuskan. File backup di Drive tetap aman.');
      await loadState();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal memutuskan koneksi.', 'error');
    }
  };

  const handleRunManualBackup = async () => {
    setConfirmBackupOpen(false);
    setBackingUp(true);
    setBackupProgress({ label: 'Memulai pencadangan terenkripsi...', pct: 12 });
    try {
      const rec = await runTenantBackupToDrive({
        tenant,
        uid,
        userEmail,
        role,
        triggerType: 'manual',
        schedule,
        currentHistory: history,
        folderId: connection?.folderId,
        onStage: (label, pct) => setBackupProgress({ label, pct }),
      });
      onNotify(`Backup berhasil: ${rec.fileName} (${formatBytes(rec.fileSizeBytes)}).`);
      await loadState();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Backup gagal dijalankan.', 'error');
      await loadState();
    } finally {
      setBackingUp(false);
      setTimeout(() => setBackupProgress(null), 1800);
    }
  };

  const handleSaveSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isTenantAdmin) return;
    setSavingSchedule(true);
    try {
      await saveBackupSchedule({
        tenant,
        uid,
        userEmail,
        role,
        schedule: {
          enabled: schedEnabled,
          frequency: schedFreq,
          dayOfWeek: schedDow,
          dayOfMonth: schedDom,
          timeOfDay: schedTime,
          timezone: schedTz,
          retentionDaily: retDaily,
          retentionWeekly: retWeekly,
          retentionMonthly: retMonthly,
          autoBackupBeforeRestore: autoPreRestore,
          notifyOnSuccess: notifySuccess,
          notifyOnFailure: notifyFailure,
          lastRunAt: schedule?.lastRunAt || '',
          lastRunStatus: schedule?.lastRunStatus || '',
        },
      });
      onNotify('Jadwal backup otomatis & kebijakan retensi disimpan.');
      await loadState();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menyimpan jadwal backup.', 'error');
    } finally {
      setSavingSchedule(false);
    }
  };

  const handleSyncDriveList = async () => {
    setLoadingDriveList(true);
    try {
      const files = await listDriveBackupsDirectly(tenant.tenantId, connection?.folderId);
      setDriveFiles(files);
      onNotify(`Ditemukan ${files.length} file backup di folder Google Drive.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal memuat daftar file dari Google Drive.', 'error');
    } finally {
      setLoadingDriveList(false);
    }
  };

  const handleExportLocalSnapshot = async (format: 'zip' | 'json') => {
    setExportingLocalFormat(format);
    try {
      const res = await downloadLocalTenantSnapshot(tenant.tenantId, format);
      onNotify(`Snapshot lokal berhasil diunduh: ${res.fileName} (${formatBytes(res.sizeBytes)}).`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal membuat snapshot lokal.', 'error');
    } finally {
      setExportingLocalFormat(null);
    }
  };

  const handleInspectBackup = async (driveFileId: string, backupId: string) => {
    if (!driveFileId) return;
    setRestoreSource('drive');
    setSelectedDriveFileId(driveFileId);
    setSelectedBackupId(backupId);
    setInspecting(true);
    setInspectResult(null);
    setRestoreConfirmPhrase('');
    try {
      const result = await inspectDriveBackupForRestore(tenant.tenantId, driveFileId);
      setInspectResult(result);
      setRestoreStrategy('replace');
      onNotify('Validasi integritas checksum SHA-256 & identitas tenant berhasil.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Validasi backup gagal.', 'error');
    } finally {
      setInspecting(false);
    }
  };

  const handleLocalFilePicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setRestoreSource('local');
    setInspecting(true);
    setInspectResult(null);
    setRestoreConfirmPhrase('');
    try {
      const b64 = await readBackupFileAsBase64(file);
      const result = await inspectLocalBackupFile(tenant.tenantId, file.name, b64);
      setLocalFileName(file.name);
      setLocalFileBase64(b64);
      setLocalFileSize(file.size);
      setInspectResult(result);
      if (result.sourceFormat === 'legacy_json') {
        setRestoreStrategy('merge');
      } else {
        setRestoreStrategy('replace');
      }
      onNotify(`Validasi file lokal berhasil (${file.name}). Siap dipulihkan.`);
    } catch (err) {
      setLocalFileName('');
      setLocalFileBase64('');
      setLocalFileSize(0);
      onNotify(err instanceof Error ? err.message : 'Validasi file lokal gagal.', 'error');
    } finally {
      setInspecting(false);
    }
  };

  const selectiveBlockingConflicts = useMemo(() => {
    if (restoreMode !== 'selective') return [];
    const rules = inspectResult?.hardDependencyRules || {
      accounting_journals: {
        finance_transactions:
          'Jurnal Umum & Aset CAPEX memerlukan Transaksi Keuangan agar Buku Besar & Neraca tidak selisih.',
      },
      hr_payroll: {
        finance_transactions:
          'Slip Penggajian memerlukan Transaksi Keuangan agar arus kas & upah pekerja sinkron.',
      },
      sales_crm: {
        inventory_procurement:
          'Penjualan & Invoice memerlukan Gudang & Stok agar kartu stok tetap konsisten.',
      },
      investors_profit_sharing: {
        finance_transactions: 'Profit Sharing memerlukan Transaksi Keuangan.',
        accounting_journals: 'Profit Sharing memerlukan Jurnal Umum & Aset CAPEX.',
      },
    };
    const conflicts: Array<{
      moduleKey: BackupModuleKey;
      moduleLabel: string;
      missingDepKey: BackupModuleKey;
      missingDepLabel: string;
      reason: string;
    }> = [];
    for (const key of selectedModules) {
      const modRules = rules[key];
      if (!modRules) continue;
      const modDef = BACKUP_MODULES_CATALOG.find((m) => m.key === key);
      for (const [depKey, reason] of Object.entries(modRules)) {
        if (!selectedModules.includes(depKey as BackupModuleKey)) {
          const depDef = BACKUP_MODULES_CATALOG.find((m) => m.key === depKey);
          conflicts.push({
            moduleKey: key,
            moduleLabel: modDef?.label || key,
            missingDepKey: depKey as BackupModuleKey,
            missingDepLabel: depDef?.label || depKey,
            reason,
          });
        }
      }
    }
    return conflicts;
  }, [inspectResult, restoreMode, selectedModules]);

  const selectiveWarnings = useMemo(() => {
    if (restoreMode !== 'selective') return [];
    const blockingPairs = new Set(
      selectiveBlockingConflicts.map((c) => `${c.moduleKey}:${c.missingDepKey}`)
    );
    const warns: string[] = [];
    for (const key of selectedModules) {
      const def = BACKUP_MODULES_CATALOG.find((m) => m.key === key);
      if (!def) continue;
      for (const dep of def.dependencies) {
        if (!selectedModules.includes(dep) && !blockingPairs.has(`${key}:${dep}`)) {
          const depDef = BACKUP_MODULES_CATALOG.find((m) => m.key === dep);
          warns.push(
            `Modul "${def.label}" berelasi dengan "${depDef?.label || dep}". Pastikan data modul terkait tetap sinkron.`
          );
        }
      }
    }
    return warns;
  }, [restoreMode, selectedModules, selectiveBlockingConflicts]);

  const expectedRestorePhrase = `PULIHKAN ${tenant.tenantId}`;
  const requiresRestorePhrase = restoreStrategy === 'replace';

  const handleExecuteRestore = async () => {
    if (!inspectResult) return;
    if (requiresRestorePhrase && restoreConfirmPhrase.trim() !== expectedRestorePhrase) {
      onNotify(`Ketik persis "${expectedRestorePhrase}" untuk konfirmasi Exact-State Replace.`, 'error');
      return;
    }
    setConfirmRestoreOpen(false);
    setRestoring(true);
    try {
      const targetMods =
        restoreMode === 'full' ? BACKUP_MODULES_CATALOG.map((m) => m.key) : selectedModules;

      if (restoreSource === 'local') {
        const res = await executeLocalTenantRestore({
          tenantId: tenant.tenantId,
          fileName: localFileName || inspectResult.fileName,
          fileBase64: localFileBase64,
          mode: restoreMode,
          strategy: restoreStrategy,
          selectedModules: targetMods,
          confirmPhrase: restoreConfirmPhrase.trim(),
        });
        onNotify(
          `Pemulihan lokal selesai: ${res.restoredCount} dokumen dipulihkan${
            res.removedCount > 0 ? ` dan ${res.removedCount} dokumen ekstra dibersihkan` : ''
          }.`
        );
      } else {
        const res = await executeTenantRestore({
          tenant,
          uid,
          userEmail,
          role,
          driveFileId: inspectResult.driveFileId,
          backupId: selectedBackupId || inspectResult.manifest.backupId,
          fileName: inspectResult.fileName,
          mode: restoreMode,
          strategy: restoreStrategy,
          selectedModules: targetMods,
          autoBackupBeforeRestore: restoreAutoBackup,
        });
        const removed = res.removedCount ?? 0;
        onNotify(
          `Restore Drive selesai: ${res.restoredCount} dokumen dipulihkan${
            removed > 0 ? ` dan ${removed} dokumen ekstra dibersihkan` : ''
          }.`
        );
      }

      setInspectResult(null);
      setRestoreConfirmPhrase('');
      await loadState();
      await onRefreshTenantData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Pemulihan data gagal.', 'error');
      await loadState();
    } finally {
      setRestoring(false);
    }
  };

  const handleDownloadBackup = async (item: BackupHistoryRecord) => {
    if (!item.driveFileId) return;
    setDownloadingId(item.id);
    try {
      await downloadDriveBackupZip(tenant.tenantId, item.driveFileId, item.fileName);
      onNotify(`Mengunduh arsip terenkripsi ${item.fileName}...`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal mengunduh file backup.', 'error');
    } finally {
      setDownloadingId(null);
    }
  };

  const handleConfirmDeleteBackup = async () => {
    if (!deleteTarget) return;
    setDeletingBackup(true);
    try {
      await deleteDriveBackupSafely({
        tenant,
        uid,
        userEmail,
        role,
        backup: deleteTarget,
        verifiedBackupCount: healthMetrics.verifiedCount,
      });
      setDeleteTarget(null);
      onNotify('Backup dihapus dari Google Drive & dicatat pada Audit Log.');
      await loadState();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menghapus file backup.', 'error');
    } finally {
      setDeletingBackup(false);
    }
  };

  // Backup Health metrics
  const healthMetrics = useMemo(() => {
    const verified = history.filter((h) => h.status === 'verified');
    const failed = history.filter((h) => h.status === 'failed');
    const totalAttempted = verified.length + failed.length;
    const successRate = totalAttempted > 0 ? Math.round((verified.length / totalAttempted) * 100) : 100;
    const totalSize = verified.reduce((s, h) => s + Number(h.fileSizeBytes || 0), 0);
    const latest = history[0] || null;
    return {
      latest,
      verifiedCount: verified.length,
      failedCount: failed.length,
      successRate,
      totalSize,
    };
  }, [history]);

  const openBackupDrilldown = (
    kind: 'status' | 'latest' | 'schedule' | 'connection' | 'storage',
    layoutId: string,
  ) => {
    const historyRows = history.slice(0, 60).map((h) => ({
      id: h.id,
      date: (h.completedAt || h.startedAt || '').slice(0, 10),
      ref: h.triggerType.toUpperCase(),
      title: h.fileName,
      subtitle: `${h.recordCount || 0} dokumen · ${h.encryptionAlgorithm || 'AES-256-GCM'}`,
      badge: h.status.toUpperCase(),
      amount: Number(h.fileSizeBytes || 0),
      amountLabel: formatBytes(Number(h.fileSizeBytes || 0)),
    }));

    if (kind === 'status') {
      setDrilldown({
        id: 'backup-status',
        layoutId,
        title: 'Status Backup Terakhir',
        subtitle: 'Integritas arsip cadangan dan hasil verifikasi SHA-256',
        heroValue: healthMetrics.latest ? healthMetrics.latest.status.toUpperCase() : 'BELUM ADA',
        heroLabel: 'Status Eksekusi Terakhir',
        periodLabel: tenant.name,
        formulaNote: 'Status Verified berarti arsip ZIP terenkripsi AES-256-GCM terunggah dan lolos verifikasi SHA-256.',
        breakdown: [
          { label: 'Backup Terverifikasi', value: `${healthMetrics.verifiedCount} arsip` },
          { label: 'Backup Gagal', value: `${healthMetrics.failedCount} arsip` },
          { label: 'Tingkat Keberhasilan', value: `${healthMetrics.successRate}%`, isTotal: true },
        ],
        rowsTitle: 'Riwayat Eksekusi Backup',
        rows: historyRows,
      });
      return;
    }

    if (kind === 'latest') {
      setDrilldown({
        id: 'backup-latest',
        layoutId,
        title: 'Backup Terakhir & Reliabilitas',
        subtitle: 'Waktu pencadangan terbaru dan total arsip yang berhasil disimpan',
        heroValue: healthMetrics.latest
          ? formatDateTimeId(healthMetrics.latest.completedAt || healthMetrics.latest.startedAt)
          : '—',
        heroLabel: 'Eksekusi Terakhir',
        periodLabel: `${history.length} total log`,
        breakdown: [
          { label: 'File Terbaru', value: healthMetrics.latest?.fileName || 'Belum ada' },
          { label: 'Jumlah Dokumen', value: `${healthMetrics.latest?.recordCount || 0} data` },
          { label: 'Backup Sukses / Gagal', value: `${healthMetrics.verifiedCount} / ${healthMetrics.failedCount}`, isTotal: true },
        ],
        rowsTitle: 'Riwayat Eksekusi Backup',
        rows: historyRows,
      });
      return;
    }

    if (kind === 'schedule') {
      setDrilldown({
        id: 'backup-schedule',
        layoutId,
        title: 'Jadwal Backup Otomatis',
        subtitle: 'Konfigurasi frekuensi otomatis dan retensi file di Google Drive',
        heroValue: schedule?.enabled ? formatDateTimeId(schedule.nextRunAt) : 'Manual',
        heroLabel: 'Jadwal Eksekusi Berikutnya',
        periodLabel: schedule?.enabled ? `Frekuensi: ${schedule.frequency}` : 'Otomatis Nonaktif',
        breakdown: [
          { label: 'Status Penjadwalan', value: schedule?.enabled ? 'Aktif' : 'Nonaktif' },
          { label: 'Frekuensi', value: schedule?.frequency || 'manual' },
          {
            label: 'Retensi Arsip (Harian / Mingguan / Bulanan)',
            value: `${schedule?.retentionDaily ?? defaults.daily} / ${schedule?.retentionWeekly ?? defaults.weekly} / ${schedule?.retentionMonthly ?? defaults.monthly} versi`,
            isTotal: true,
          },
        ],
        rowsTitle: 'Riwayat Backup Terjadwal & Manual',
        rows: historyRows,
      });
      return;
    }

    if (kind === 'connection') {
      setDrilldown({
        id: 'backup-connection',
        layoutId,
        title: 'Koneksi Google Drive Perusahaan',
        subtitle: 'Status otorisasi OAuth 2.0 dan folder tujuan arsip terenkripsi',
        heroValue: effectiveConnectionStatus === 'connected' ? 'TERHUBUNG' : 'PERLU KONEKSI',
        heroLabel: 'Status OAuth Drive',
        periodLabel: connection?.googleEmail || 'Belum tertaut',
        breakdown: [
          { label: 'Akun Google Tertaut', value: connection?.googleEmail || 'Belum ada' },
          { label: 'Folder Backup', value: connection?.folderName || 'FARMO HUB Backup' },
          {
            label: 'Token Sesi Drive',
            value: tokenInfo.connected && !tokenInfo.expired ? 'Aktif' : 'Perlu Refresh Saat Aksi',
            isTotal: true,
          },
        ],
        rowsTitle: 'Aktivitas Backup pada Akun Drive',
        rows: historyRows,
      });
      return;
    }

    setDrilldown({
      id: 'backup-storage',
      layoutId,
      title: 'Total Penyimpanan Backup',
      subtitle: 'Akumulasi ukuran file cadangan terverifikasi di Google Drive tenant',
      heroValue: formatBytes(healthMetrics.totalSize),
      heroLabel: 'Total Volume Arsip Verified',
      periodLabel: `${healthMetrics.verifiedCount} arsip terverifikasi`,
      breakdown: [
        { label: 'Total Arsip Terverifikasi', value: `${healthMetrics.verifiedCount} file` },
        { label: 'Tingkat Keberhasilan', value: `${healthMetrics.successRate}%` },
        { label: 'Total Ukuran Penyimpanan', value: formatBytes(healthMetrics.totalSize), isTotal: true },
      ],
      rowsTitle: 'Rincian Ukuran per File Backup',
      rows: historyRows,
    });
  };

  const filteredHistory = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return history
      .filter((h) => {
        if (statusFilter !== 'all' && h.status !== statusFilter) return false;
        if (typeFilter !== 'all' && h.triggerType !== typeFilter) return false;
        if (q) {
          return (
            h.fileName.toLowerCase().includes(q) ||
            h.backupId.toLowerCase().includes(q) ||
            (h.googleEmail || '').toLowerCase().includes(q)
          );
        }
        return true;
      })
      .sort((a, b) => {
        if (sortBy === 'largest') return Number(b.fileSizeBytes || 0) - Number(a.fileSizeBytes || 0);
        if (sortBy === 'records') return Number(b.recordCount || 0) - Number(a.recordCount || 0);
        return (b.startedAt || '').localeCompare(a.startedAt || '');
      });
  }, [history, searchTerm, statusFilter, typeFilter, sortBy]);

  const combinedRestoreSources = useMemo(() => {
    const map = new Map<string, { driveFileId: string; backupId: string; fileName: string; size: number; createdAt: string; checksum: string; source: string }>();
    for (const h of history) {
      if (h.status === 'verified' && h.driveFileId) {
        map.set(h.driveFileId, {
          driveFileId: h.driveFileId,
          backupId: h.backupId,
          fileName: h.fileName,
          size: h.fileSizeBytes,
          createdAt: h.completedAt || h.startedAt,
          checksum: h.checksumSha256,
          source: `Riwayat (${h.triggerType})`,
        });
      }
    }
    for (const f of driveFiles) {
      if (!map.has(f.driveFileId)) {
        map.set(f.driveFileId, {
          driveFileId: f.driveFileId,
          backupId: f.backupId,
          fileName: f.fileName,
          size: f.fileSizeBytes,
          createdAt: f.createdAt,
          checksum: f.checksumSha256,
          source: 'Google Drive Folder',
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  }, [history, driveFiles]);

  const effectiveConnectionStatus = useMemo(() => {
    if (!connection || connection.status === 'disconnected') return 'disconnected';
    if (connection.status === 'error') return 'error';
    if (tokenInfo.expired || connection.status === 'expired') return 'expired';
    if (connection.status === 'connected' && tokenInfo.connected) return 'connected';
    if (connection.status === 'connected' && !tokenInfo.connected) return 'reconnect_needed';
    return 'disconnected';
  }, [connection, tokenInfo]);

  if (!isTenantAdmin) {
    return (
      <PanelCard
        title="Backup & Restore Google Drive"
        subtitle="Perlindungan data dan pemulihan sistem perusahaan"
      >
        <div className="flex items-start gap-3 p-4 rounded-xl border border-[#E2E8E3] dark:border-[#1B3529] bg-[#F8FAF8] dark:bg-[#0A1913] text-xs">
          <Lock className="w-4 h-4 text-[#BB8A52] shrink-0 mt-0.5" />
          <div className="space-y-1">
            <div className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">
              Akses Terbatas untuk Tenant Super Admin &amp; Admin Perusahaan
            </div>
            <p className="text-[#5B6D62] dark:text-[#96AEA0] leading-relaxed">
              Demi menjaga integritas basis data dan privasi arsip terenkripsi, fitur koneksi Google Drive, pencadangan, dan pemulihan data hanya dapat diakses oleh Administrator Perusahaan.
            </p>
          </div>
        </div>
      </PanelCard>
    );
  }

  return (
    <div className="space-y-6">
      {/* 5 Overview Status Cards — macOS-inspired Data Recovery & System Maintenance */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-4">
        <div className="p-4 rounded-2xl border border-[#DCE5DF] dark:border-[#1B3529] bg-white dark:bg-[#0D1E17] shadow-sm flex flex-col justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] font-medium text-[#5B6D62] dark:text-[#96AEA0]">
              <span>Backup Data</span>
              <Cloud className="w-4 h-4 text-[#0C3B2E] dark:text-[#86C390]" />
            </div>
            <div className="text-base font-bold text-[#0C3B2E] dark:text-[#EAF3ED]">
              {effectiveConnectionStatus === 'connected' ? 'Drive Aktif' : 'Siap Lokal / Drive'}
            </div>
            <div className="text-[11px] text-[#5B6D62] dark:text-[#96AEA0] truncate">
              Terakhir:{' '}
              {healthMetrics.latest
                ? formatDateTimeId(healthMetrics.latest.completedAt || healthMetrics.latest.startedAt)
                : 'Belum ada'}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSubTab('drive')}
            className="w-full py-1.5 rounded-xl bg-[#EFF5F1] dark:bg-[#142D22] text-[#0C3B2E] dark:text-[#86C390] text-xs font-semibold hover:bg-[#E2EDE5] transition-colors"
          >
            Kelola Backup
          </button>
        </div>

        <div className="p-4 rounded-2xl border border-[#DCE5DF] dark:border-[#1B3529] bg-white dark:bg-[#0D1E17] shadow-sm flex flex-col justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] font-medium text-[#5B6D62] dark:text-[#96AEA0]">
              <span>Restore Data</span>
              <RotateCcw className="w-4 h-4 text-[#0C3B2E] dark:text-[#86C390]" />
            </div>
            <div className="text-base font-bold text-[#0C3B2E] dark:text-[#EAF3ED] tabular-nums">
              {restoreJobs.length} Riwayat
            </div>
            <div className="text-[11px] text-[#5B6D62] dark:text-[#96AEA0] truncate">
              Terakhir: {restoreJobs[0] ? formatDateTimeId(restoreJobs[0].startedAt) : 'Belum pernah'}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSubTab('restore')}
            className="w-full py-1.5 rounded-xl bg-[#EFF5F1] dark:bg-[#142D22] text-[#0C3B2E] dark:text-[#86C390] text-xs font-semibold hover:bg-[#E2EDE5] transition-colors"
          >
            Pulihkan Data
          </button>
        </div>

        <div className="p-4 rounded-2xl border border-[#DCE5DF] dark:border-[#1B3529] bg-white dark:bg-[#0D1E17] shadow-sm flex flex-col justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] font-medium text-[#5B6D62] dark:text-[#96AEA0]">
              <span>Reset Data</span>
              <Trash2 className="w-4 h-4 text-[#BB8A52]" />
            </div>
            <div className="text-base font-bold text-[#0C3B2E] dark:text-[#EAF3ED] tabular-nums">
              {resetJobs.length} Eksekusi
            </div>
            <div className="text-[11px] text-[#5B6D62] dark:text-[#96AEA0] truncate">
              {resetJobs[0] ? `Terakhir: ${formatDateTimeId(resetJobs[0].startedAt)}` : 'Protokol Safety Aktif'}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSubTab('reset')}
            className="w-full py-1.5 rounded-xl bg-[#FDF6ED] dark:bg-[#2A2115] text-[#8E622A] dark:text-[#E5B880] text-xs font-semibold hover:bg-[#F7EAD8] transition-colors"
          >
            Panel Reset
          </button>
        </div>

        <div className="p-4 rounded-2xl border border-[#DCE5DF] dark:border-[#1B3529] bg-white dark:bg-[#0D1E17] shadow-sm flex flex-col justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] font-medium text-[#5B6D62] dark:text-[#96AEA0]">
              <span>Riwayat Backup</span>
              <History className="w-4 h-4 text-[#0C3B2E] dark:text-[#86C390]" />
            </div>
            <div className="text-base font-bold text-[#0C3B2E] dark:text-[#EAF3ED] tabular-nums">
              {healthMetrics.verifiedCount} Terverifikasi
            </div>
            <div className="text-[11px] text-[#5B6D62] dark:text-[#96AEA0] truncate">
              {formatBytes(healthMetrics.totalSize)} · {schedule?.enabled ? `Jadwal ${schedule.frequency}` : 'Manual'}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSubTab('history')}
            className="w-full py-1.5 rounded-xl bg-[#EFF5F1] dark:bg-[#142D22] text-[#0C3B2E] dark:text-[#86C390] text-xs font-semibold hover:bg-[#E2EDE5] transition-colors"
          >
            Lihat Arsip
          </button>
        </div>

        <div className="p-4 rounded-2xl border border-[#DCE5DF] dark:border-[#1B3529] bg-white dark:bg-[#0D1E17] shadow-sm flex flex-col justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] font-medium text-[#5B6D62] dark:text-[#96AEA0]">
              <span>Status Database</span>
              <Database className="w-4 h-4 text-[#16794B]" />
            </div>
            <div className="text-base font-bold text-[#0C3B2E] dark:text-[#EAF3ED] tabular-nums">
              {scanningDb ? 'Memindai...' : `${(dbStatus?.totalDocs ?? 0).toLocaleString('id-ID')} Dokumen`}
            </div>
            <div className="text-[11px] text-[#5B6D62] dark:text-[#96AEA0] truncate">
              {dbStatus ? `${dbStatus.collectionsCount} koleksi · Schema v1.1.0` : 'Firestore Multi-Tenant'}
            </div>
          </div>
          <button
            type="button"
            disabled={scanningDb}
            onClick={() => void scanDatabaseHealth()}
            className="w-full py-1.5 rounded-xl border border-[#D4DFD7] dark:border-[#244435] text-[#0C3B2E] dark:text-[#C5E4CC] text-xs font-semibold hover:bg-[#EFF5F1] dark:hover:bg-[#152B21] disabled:opacity-50"
          >
            {scanningDb ? 'Memindai...' : 'Pindai Ulang'}
          </button>
        </div>
      </div>

      {/* Sub-Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-[#E9EFEA] dark:bg-[#12261D] rounded-xl overflow-x-auto">
          {(
            [
              ['drive', 'Backup Cloud & Lokal'],
              ['schedule', 'Jadwal Otomatis'],
              ['restore', 'Pulihkan Data'],
              ['reset', 'Reset Data'],
              ['history', 'Riwayat Backup'],
              ['restore_history', 'Riwayat Restore'],
              ['reset_history', 'Riwayat Reset'],
            ] as Array<[BackupSubTab, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setSubTab(id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap transition-colors ${
                subTab === id
                  ? 'bg-white dark:bg-[#0D1E17] text-[#0C3B2E] dark:text-[#EAF3ED] shadow-sm'
                  : 'text-[#5B6D62] dark:text-[#96AEA0] hover:text-[#0C3B2E]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={exportingLocalFormat !== null}
            onClick={() => void handleExportLocalSnapshot('zip')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#0C3B2E] text-[#0C3B2E] dark:text-[#86C390] text-xs font-semibold hover:bg-[#EFF5F1] dark:hover:bg-[#152B21] disabled:opacity-50"
          >
            <FileArchive className="w-4 h-4" />
            <span>{exportingLocalFormat === 'zip' ? 'Menyiapkan...' : 'Unduh Backup Lokal (.zip)'}</span>
          </button>

          <MotionButton
            type="button"
            onClick={() => {
              if (!tokenInfo.connected) {
                onNotify('Hubungkan atau Reconnect Google Drive terlebih dahulu sebelum menjalankan backup cloud.', 'error');
                setSubTab('drive');
                return;
              }
              setConfirmBackupOpen(true);
            }}
            disabled={backingUp}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#0C3B2E] text-white text-xs font-semibold hover:bg-[#145240] disabled:opacity-50"
          >
            <Cloud className="w-4 h-4" />
            <span>{backingUp ? 'Mencadangkan...' : 'BACKUP DRIVE'}</span>
          </MotionButton>
        </div>
      </div>

      {backupProgress && (
        <div className="p-4 rounded-xl border border-[#6D9773]/40 bg-[#EFF5F1] dark:bg-[#12261D] space-y-2 text-xs">
          <div className="flex items-center justify-between font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">
            <span>{backupProgress.label}</span>
            <span className="tabular-nums">{backupProgress.pct}%</span>
          </div>
          <div className="h-2 rounded-full bg-[#DCE6DF] dark:bg-[#1A3528] overflow-hidden">
            <div
              className="h-full bg-[#0C3B2E] dark:bg-[#6D9773] transition-all duration-300"
              style={{ width: `${backupProgress.pct}%` }}
            />
          </div>
        </div>
      )}

      {/* TAB 1: GOOGLE DRIVE CONNECTION & MANUAL BACKUP */}
      {subTab === 'drive' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <PanelCard
            title="Koneksi Google Drive Perusahaan"
            subtitle="Akun Google Drive pribadi perusahaan Anda untuk menyimpan arsip backup .zip terenkripsi"
            className="lg:col-span-2"
          >
            <div className="space-y-5 text-xs">
              <div className="p-4 rounded-xl border border-[#E2E8E3] dark:border-[#1B3529] bg-[#F8FAF8] dark:bg-[#0A1913] grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <div className="text-[#5B6D62] dark:text-[#96AEA0]">Status Koneksi</div>
                  <div className="mt-1 flex items-center gap-2 font-semibold text-sm">
                    {effectiveConnectionStatus === 'connected' ? (
                      <>
                        <CheckCircle2 className="w-4 h-4 text-[#16794B]" />
                        <span className="text-[#16794B]">Terhubung &amp; Sesi Aktif</span>
                      </>
                    ) : effectiveConnectionStatus === 'reconnect_needed' || effectiveConnectionStatus === 'expired' ? (
                      <>
                        <AlertTriangle className="w-4 h-4 text-[#BB8A52]" />
                        <span className="text-[#BB8A52]">Perlu Reconnect Sesi Drive</span>
                      </>
                    ) : (
                      <>
                        <CloudOff className="w-4 h-4 text-[#5B6D62]" />
                        <span className="text-[#5B6D62]">Belum Terhubung</span>
                      </>
                    )}
                  </div>
                </div>

                <div>
                  <div className="text-[#5B6D62] dark:text-[#96AEA0]">Akun Google Terhubung</div>
                  <div className="mt-1 font-semibold text-sm text-[#0C3B2E] dark:text-[#EAF3ED] truncate">
                    {tokenInfo.googleEmail || connection?.googleEmail || '—'}
                  </div>
                </div>

                <div className="sm:col-span-2 space-y-2.5 pt-2 border-t border-[#EBF0EC] dark:border-[#183025]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-[#5B6D62] dark:text-[#96AEA0]">Folder Tujuan Backup Google Drive</div>
                      <div className="mt-0.5 flex items-center gap-2">
                        <span className="font-semibold text-[#111C17] dark:text-[#EDF3EF]">
                          {connection?.folderName || `FARMO HUB Backups - ${tenant.name}`}
                        </span>
                        {connection?.folderUrl && (
                          <a
                            href={connection.folderUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[#0C3B2E] dark:text-[#86C390] underline shrink-0"
                          >
                            <FolderOpen className="w-3.5 h-3.5" />
                            <span>Buka di Drive</span>
                          </a>
                        )}
                      </div>
                    </div>
                    {tokenInfo.connected && (
                      <button
                        type="button"
                        disabled={loadingFolders}
                        onClick={() => void handleLoadDriveFolders()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#D4DFD7] dark:border-[#244435] text-[11px] font-medium hover:bg-[#EFF5F1] dark:hover:bg-[#152B21] disabled:opacity-50"
                      >
                        <RefreshCw className={`w-3 h-3 ${loadingFolders ? 'animate-spin' : ''}`} />
                        <span>Muat Daftar Folder</span>
                      </button>
                    )}
                  </div>

                  {tokenInfo.connected && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 pt-1">
                      {driveFolders.length > 0 && (
                        <SearchableDropdown
                          size="sm"
                          value={connection?.folderId || ''}
                          onChange={(val) => void handleSelectDriveFolder(val)}
                          options={driveFolders.map((f) => ({
                            value: f.folderId,
                            label: f.folderName,
                          }))}
                          placeholder="Pilih folder tujuan backup..."
                          searchPlaceholder="Cari folder..."
                          ariaLabel="Folder tujuan backup Google Drive"
                        />
                      )}
                      <div className="flex items-center gap-1.5">
                        <input
                          value={newFolderName}
                          onChange={(e) => setNewFolderName(e.target.value)}
                          placeholder="Nama folder baru di Drive..."
                          maxLength={80}
                          className="flex-1 px-3 py-1.5 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-white dark:bg-[#0D1E17] text-xs"
                        />
                        <button
                          type="button"
                          disabled={creatingFolder || newFolderName.trim().length < 2}
                          onClick={() => void handleCreateCustomDriveFolder()}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#0C3B2E] text-white font-semibold disabled:opacity-40 shrink-0"
                        >
                          <FolderPlus className="w-3.5 h-3.5" />
                          <span>{creatingFolder ? '...' : 'Buat'}</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                <div>
                  <div className="text-[#5B6D62] dark:text-[#96AEA0]">Sinkronisasi Terakhir &amp; Izin</div>
                  <div className="mt-1 font-medium text-[#111C17] dark:text-[#EDF3EF] tabular-nums">
                    {formatDateTimeId(connection?.lastSyncedAt)} · Izin: {connection?.permissionStatus || 'none'} (drive.file)
                  </div>
                </div>
              </div>

              {driveAuthError && (
                <div className="p-3.5 rounded-xl border border-red-300 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300 leading-relaxed">
                  {driveAuthError}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-3">
                <MotionButton
                  type="button"
                  onClick={handleConnectDrive}
                  disabled={connectingDrive}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#0C3B2E] text-white font-semibold hover:bg-[#145240] disabled:opacity-50"
                >
                  <HardDrive className="w-4 h-4" />
                  <span>
                    {connectingDrive
                      ? 'Menghubungkan...'
                      : connection?.status === 'connected' || effectiveConnectionStatus === 'reconnect_needed'
                        ? 'Reconnect Google Drive'
                        : 'Connect Google Drive'}
                  </span>
                </MotionButton>

                {connection && connection.status !== 'disconnected' && (
                  <button
                    type="button"
                    onClick={() => setConfirmDisconnectOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg border border-[#D4DFD7] dark:border-[#244435] text-[#5B6D62] dark:text-[#96AEA0] hover:text-red-700"
                  >
                    <CloudOff className="w-3.5 h-3.5" />
                    <span>Disconnect Google Drive</span>
                  </button>
                )}

                {connection?.folderUrl && (
                  <a
                    href={connection.folderUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg border border-[#6D9773]/50 text-[#0C3B2E] dark:text-[#86C390] font-medium hover:bg-[#EFF3F0] dark:hover:bg-[#152B21]"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Buka Lokasi Backup di Google Drive</span>
                  </a>
                )}
              </div>

              <div className="pt-3 border-t border-[#EBF0EC] dark:border-[#183025] space-y-3">
                <div>
                  <div className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">
                    Backup Lokal Menyeluruh (Tanpa Perlu Google Drive)
                  </div>
                  <p className="text-[#5B6D62] dark:text-[#96AEA0] mt-0.5 leading-relaxed">
                    Unduh arsip cadangan lengkap seluruh 20+ modul langsung ke perangkat Anda. File ini dapat diunggah kembali kapan saja di tab <strong>Pulihkan Data</strong>.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    disabled={exportingLocalFormat !== null}
                    onClick={() => void handleExportLocalSnapshot('zip')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#EFF5F1] dark:bg-[#12261D] border border-[#6D9773]/50 text-[#0C3B2E] dark:text-[#86C390] font-semibold hover:bg-[#E2ECE5] dark:hover:bg-[#173226] disabled:opacity-50"
                  >
                    <FileArchive className="w-4 h-4" />
                    <span>{exportingLocalFormat === 'zip' ? 'Menyiapkan .zip...' : 'Unduh Arsip .zip Terenkripsi (AES-256-GCM)'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={exportingLocalFormat !== null}
                    onClick={() => void handleExportLocalSnapshot('json')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] text-[#0C3B2E] dark:text-[#EAF3ED] font-medium hover:bg-[#EFF3F0] dark:hover:bg-[#152B21] disabled:opacity-50"
                  >
                    <FileJson className="w-4 h-4" />
                    <span>{exportingLocalFormat === 'json' ? 'Menyiapkan .json...' : 'Unduh Snapshot .json (SHA-256)'}</span>
                  </button>
                </div>
              </div>

              <div className="pt-3 border-t border-[#EBF0EC] dark:border-[#183025] text-[#5B6D62] dark:text-[#96AEA0] space-y-1.5 leading-relaxed">
                <div className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">
                  Keamanan &amp; Isolasi Multi-Tenant
                </div>
                <p>
                  • Menggunakan izin akses minimum (<code className="font-mono text-[11px]">drive.file</code>) sehingga FARMO HUB hanya mengakses folder &amp; file backup miliknya sendiri.
                </p>
                <p>
                  • Seluruh data dienkripsi menggunakan <strong>AES-256-GCM</strong> dengan kunci unik per tenant dan verifikasi checksum <strong>SHA-256</strong> sebelum diunggah atau diunduh sebagai arsip <code className="font-mono text-[11px]">.zip</code>.
                </p>
                <p>
                  • Token otorisasi Google Drive hanya disimpan sementara di memori sesi browser aktif (tidak pernah disimpan di <code className="font-mono text-[11px]">localStorage</code> maupun database publik).
                </p>
              </div>
            </div>
          </PanelCard>

          <PanelCard
            title="Cakupan Data Backup"
            subtitle="20+ modul & tabel perusahaan dalam 1 arsip terstruktur"
          >
            <div className="space-y-2.5 text-xs">
              {BACKUP_MODULES_CATALOG.map((m) => (
                <div
                  key={m.key}
                  className="p-2.5 rounded-lg border border-[#EBF0EC] dark:border-[#183025] bg-[#FAFCFA] dark:bg-[#0A1913]"
                >
                  <div className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">{m.label}</div>
                  <div className="text-[#5B6D62] dark:text-[#96AEA0] mt-0.5 text-[11px]">{m.description}</div>
                </div>
              ))}
            </div>
          </PanelCard>
        </div>
      )}

      {/* TAB 2: AUTOMATIC BACKUP SCHEDULE & RETENTION */}
      {subTab === 'schedule' && (
        <PanelCard
          title="Jadwal Backup Otomatis & Kebijakan Retensi"
          subtitle="Konfigurasi pencadangan berkala dan pembersihan arsip lama sesuai paket langganan"
        >
          <form onSubmit={handleSaveSchedule} className="grid grid-cols-1 lg:grid-cols-2 gap-6 text-xs">
            <div className="space-y-4">
              <label className="flex items-center justify-between p-3.5 rounded-xl border border-[#E2E8E3] dark:border-[#1B3529] cursor-pointer">
                <div>
                  <div className="font-semibold text-sm text-[#0C3B2E] dark:text-[#EAF3ED]">
                    Aktifkan Backup Otomatis
                  </div>
                  <div className="text-[#5B6D62] dark:text-[#96AEA0]">
                    Berjalan sesuai jadwal saat sesi Google Drive aktif atau melalui pemicu terjadwal
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={schedEnabled}
                  onChange={(e) => setSchedEnabled(e.target.checked)}
                  className="w-4 h-4 accent-[#0C3B2E]"
                />
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">Frekuensi</label>
                  <SearchableDropdown
                    value={schedFreq}
                    onChange={(val) => setSchedFreq(val as 'daily' | 'weekly' | 'monthly')}
                    options={[
                      { value: 'daily', label: 'Harian (Daily)' },
                      { value: 'weekly', label: 'Mingguan (Weekly)' },
                      { value: 'monthly', label: 'Bulanan (Monthly)' },
                    ]}
                    placeholder="Pilih frekuensi..."
                    searchPlaceholder="Cari frekuensi..."
                    ariaLabel="Frekuensi backup"
                  />
                </div>

                <div>
                  <label className="block font-medium mb-1">Jam Eksekusi</label>
                  <input
                    type="time"
                    value={schedTime}
                    onChange={(e) => setSchedTime(e.target.value)}
                    className="w-full px-3.5 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent tabular-nums"
                  />
                </div>
              </div>

              {schedFreq === 'weekly' && (
                <div>
                  <label className="block font-medium mb-1">Hari Pelaksanaan (Mingguan)</label>
                  <SearchableDropdown
                    value={String(schedDow)}
                    onChange={(val) => setSchedDow(Number(val))}
                    options={DAY_NAMES.map((d, idx) => ({
                      value: String(idx),
                      label: d,
                    }))}
                    placeholder="Pilih hari..."
                    searchPlaceholder="Cari hari..."
                    ariaLabel="Hari Pelaksanaan"
                  />
                </div>
              )}

              {schedFreq === 'monthly' && (
                <div>
                  <label className="block font-medium mb-1">Tanggal Pelaksanaan (1–28)</label>
                  <input
                    type="number"
                    min={1}
                    max={28}
                    value={schedDom}
                    onChange={(e) => setSchedDom(Math.min(28, Math.max(1, Number(e.target.value) || 1)))}
                    className="w-full px-3.5 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent tabular-nums"
                  />
                </div>
              )}

              <div>
                <label className="block font-medium mb-1">Zona Waktu</label>
                <SearchableDropdown
                  value={schedTz}
                  onChange={(val) => setSchedTz(val)}
                  options={[
                    { value: 'Asia/Jakarta', label: 'WIB — Asia/Jakarta (UTC+7)' },
                    { value: 'Asia/Makassar', label: 'WITA — Asia/Makassar (UTC+8)' },
                    { value: 'Asia/Jayapura', label: 'WIT — Asia/Jayapura (UTC+9)' },
                  ]}
                  placeholder="Pilih zona waktu..."
                  searchPlaceholder="Cari zona waktu..."
                  ariaLabel="Zona Waktu"
                />
              </div>
            </div>

            <div className="space-y-4">
              <div className="p-4 rounded-xl border border-[#E2E8E3] dark:border-[#1B3529] space-y-3">
                <div className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">
                  Kebijakan Retensi Backup (Otomatis)
                </div>
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] text-[#5B6D62] mb-1">Backup Harian</label>
                    <input
                      type="number"
                      min={1}
                      max={30}
                      value={retDaily}
                      onChange={(e) => setRetDaily(Math.max(1, Number(e.target.value) || 1))}
                      className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#5B6D62] mb-1">Backup Mingguan</label>
                    <input
                      type="number"
                      min={0}
                      max={24}
                      value={retWeekly}
                      onChange={(e) => setRetWeekly(Math.max(0, Number(e.target.value) || 0))}
                      className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#5B6D62] mb-1">Backup Bulanan</label>
                    <input
                      type="number"
                      min={0}
                      max={36}
                      value={retMonthly}
                      onChange={(e) => setRetMonthly(Math.max(0, Number(e.target.value) || 0))}
                      className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent tabular-nums"
                    />
                  </div>
                </div>
                <p className="text-[11px] text-[#5B6D62] dark:text-[#96AEA0]">
                  Backup yang melebihi kuota retensi akan dibersihkan otomatis setelah backup baru terverifikasi (backup aktif untuk restore selalu dilindungi).
                </p>
              </div>

              <div className="space-y-2.5">
                <label className="flex items-center gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoPreRestore}
                    onChange={(e) => setAutoPreRestore(e.target.checked)}
                    className="w-4 h-4 accent-[#0C3B2E]"
                  />
                  <span>Wajib buat Safety Backup otomatis sebelum proses Restore</span>
                </label>
                <label className="flex items-center gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={notifySuccess}
                    onChange={(e) => setNotifySuccess(e.target.checked)}
                    className="w-4 h-4 accent-[#0C3B2E]"
                  />
                  <span>Tampilkan notifikasi ketika backup terjadwal berhasil</span>
                </label>
                <label className="flex items-center gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={notifyFailure}
                    onChange={(e) => setNotifyFailure(e.target.checked)}
                    className="w-4 h-4 accent-[#0C3B2E]"
                  />
                  <span>Kirim peringatan prioritas tinggi jika backup gagal atau token kedaluwarsa</span>
                </label>
              </div>

              <div className="flex items-center justify-between pt-2">
                <div className="text-[#5B6D62] dark:text-[#96AEA0] flex items-center gap-1.5">
                  <CalendarClock className="w-4 h-4 text-[#6D9773]" />
                  <span>
                    Jadwal Berikutnya:{' '}
                    <strong className="text-[#0C3B2E] dark:text-[#EAF3ED] tabular-nums">
                      {schedule?.enabled ? formatDateTimeId(schedule.nextRunAt) : 'Nonaktif'}
                    </strong>
                  </span>
                </div>
                <MotionButton
                  type="submit"
                  disabled={savingSchedule}
                  className="px-4 py-2.5 rounded-lg bg-[#0C3B2E] text-white font-semibold hover:bg-[#145240] disabled:opacity-50"
                >
                  {savingSchedule ? 'Menyimpan...' : 'Simpan Pengaturan Jadwal'}
                </MotionButton>
              </div>
            </div>
          </form>
        </PanelCard>
      )}

      {/* TAB 3: RESTORE DATA */}
      {subTab === 'restore' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <PanelCard
              title="1. Pilih Sumber Backup untuk Dipulihkan"
              subtitle="Pulihkan dari Google Drive perusahaan atau unggah file snapshot lokal (.zip / .json)"
              action={
                restoreSource === 'drive' ? (
                  <button
                    type="button"
                    onClick={handleSyncDriveList}
                    disabled={loadingDriveList || !tokenInfo.connected}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#D4DFD7] dark:border-[#244435] text-xs font-medium hover:bg-[#EFF3F0] dark:hover:bg-[#152B21] disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingDriveList ? 'animate-spin' : ''}`} />
                    <span>Sinkronkan Drive</span>
                  </button>
                ) : undefined
              }
            >
              <div className="space-y-4 text-xs">
                {/* Source Switcher */}
                <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#E9EFEA] dark:bg-[#12261D]">
                  <button
                    type="button"
                    onClick={() => {
                      setRestoreSource('drive');
                      setInspectResult(null);
                      setRestoreConfirmPhrase('');
                    }}
                    className={`py-2 px-3 rounded-lg font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
                      restoreSource === 'drive'
                        ? 'bg-white dark:bg-[#0D1E17] text-[#0C3B2E] dark:text-[#EAF3ED] shadow-sm'
                        : 'text-[#5B6D62] dark:text-[#96AEA0]'
                    }`}
                  >
                    <Cloud className="w-3.5 h-3.5" />
                    <span>Google Drive</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setRestoreSource('local');
                      setInspectResult(null);
                      setRestoreConfirmPhrase('');
                    }}
                    className={`py-2 px-3 rounded-lg font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
                      restoreSource === 'local'
                        ? 'bg-white dark:bg-[#0D1E17] text-[#0C3B2E] dark:text-[#EAF3ED] shadow-sm'
                        : 'text-[#5B6D62] dark:text-[#96AEA0]'
                    }`}
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>File Lokal (.zip / .json)</span>
                  </button>
                </div>

                {restoreSource === 'drive' ? (
                  <div className="space-y-3 max-h-80 overflow-y-auto farmo-momentum-scroll">
                    {!tokenInfo.connected && (
                      <div className="p-3 rounded-lg border border-[#BB8A52]/40 bg-[#BB8A52]/10 text-[#8D622E] dark:text-[#E5B880] flex items-center justify-between gap-3">
                        <span>Hubungkan sesi Google Drive terlebih dahulu untuk membaca &amp; memvalidasi file backup cloud.</span>
                        <button
                          type="button"
                          onClick={handleConnectDrive}
                          className="px-3 py-1.5 rounded-md bg-[#0C3B2E] text-white font-semibold shrink-0"
                        >
                          Reconnect
                        </button>
                      </div>
                    )}

                    {combinedRestoreSources.length === 0 ? (
                      <p className="py-6 text-center text-[#5B6D62]">
                        Belum ada versi backup Google Drive. Jalankan Backup Drive atau beralih ke tab File Lokal (.zip / .json).
                      </p>
                    ) : (
                      combinedRestoreSources.map((src) => {
                        const selected = selectedDriveFileId === src.driveFileId && restoreSource === 'drive';
                        return (
                          <div
                            key={src.driveFileId}
                            className={`p-3 rounded-xl border flex items-center justify-between gap-3 transition-colors ${
                              selected
                                ? 'border-[#0C3B2E] bg-[#EFF5F1] dark:border-[#6D9773] dark:bg-[#12261D]'
                                : 'border-[#E2E8E3] dark:border-[#1B3529]'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED] truncate">
                                {src.fileName}
                              </div>
                              <div className="text-[#5B6D62] dark:text-[#96AEA0] mt-0.5 tabular-nums">
                                {formatDateTimeId(src.createdAt)} · {formatBytes(src.size)} · {src.source}
                              </div>
                            </div>
                            <button
                              type="button"
                              disabled={!tokenInfo.connected || inspecting}
                              onClick={() => handleInspectBackup(src.driveFileId, src.backupId)}
                              className="px-3 py-1.5 rounded-lg bg-[#0C3B2E] text-white font-semibold shrink-0 disabled:opacity-50"
                            >
                              {inspecting && selected ? 'Memvalidasi...' : 'Validasi & Pratinjau'}
                            </button>
                          </div>
                        );
                      })
                    )}
                  </div>
                ) : (
                  <div className="space-y-3">
                    <label
                      className={`block p-6 rounded-2xl border-2 border-dashed text-center transition-colors ${
                        inspecting
                          ? 'border-[#6D9773] bg-[#EFF5F1] dark:bg-[#12261D] opacity-70 cursor-wait'
                          : 'border-[#6D9773]/60 hover:border-[#0C3B2E] hover:bg-[#F8FAF8] dark:hover:bg-[#11241B] cursor-pointer'
                      }`}
                    >
                      <Upload className="w-7 h-7 text-[#6D9773] mx-auto mb-2" />
                      <div className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">
                        {inspecting
                          ? 'Memverifikasi enkripsi, tenant & checksum SHA-256...'
                          : 'Klik untuk Pilih File Backup Lokal (.zip atau .json)'}
                      </div>
                      <p className="text-[11px] text-[#5B6D62] dark:text-[#96AEA0] mt-1">
                        Mendukung arsip .zip terenkripsi AES-256-GCM, snapshot .json lengkap, maupun backup .json lama (maks. 3,5 MB).
                      </p>
                      <input
                        type="file"
                        accept=".zip,.json,application/zip,application/json"
                        disabled={inspecting}
                        onChange={handleLocalFilePicked}
                        className="hidden"
                      />
                    </label>

                    {localFileName && (
                      <div className="p-3 rounded-xl border border-[#E2E8E3] dark:border-[#1B3529] bg-[#F8FAF8] dark:bg-[#0A1913] flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED] truncate">
                            {localFileName}
                          </div>
                          <div className="text-[11px] text-[#5B6D62] tabular-nums">
                            {formatBytes(localFileSize)} · Siap divalidasi untuk tenant {tenant.tenantId}
                          </div>
                        </div>
                        <span className="text-[11px] font-semibold text-[#16794B] shrink-0">
                          {inspectResult?.sourceFormat === 'encrypted_zip'
                            ? 'ZIP AES-256'
                            : inspectResult?.sourceFormat === 'snapshot_json'
                              ? 'JSON SHA-256'
                              : inspectResult?.sourceFormat === 'legacy_json'
                                ? 'JSON Legacy'
                                : 'Terunggah'}
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </PanelCard>

            <PanelCard
              title="2. Pratinjau Integritas & Eksekusi Pemulihan"
              subtitle="Validasi tenant, checksum SHA-256, mode Full/Selective, dan strategi Replace/Merge"
            >
              {!inspectResult ? (
                <div className="py-10 text-center text-xs text-[#5B6D62] dark:text-[#96AEA0] space-y-2">
                  <ShieldCheck className="w-8 h-8 text-[#6D9773] mx-auto" />
                  <p>
                    Pilih arsip backup di sebelah kiri (Google Drive atau File Lokal) untuk memeriksa integritas &amp; rincian modul sebelum pemulihan.
                  </p>
                </div>
              ) : (
                <div className="space-y-4 text-xs">
                  <div className="p-3.5 rounded-xl border border-[#16794B]/30 bg-[#16794B]/10 space-y-1">
                    <div className="font-semibold text-[#16794B] flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Integritas &amp; Isolasi Tenant Terverifikasi (SHA-256 Cocok)</span>
                    </div>
                    <div className="text-[#111C17] dark:text-[#EDF3EF] tabular-nums">
                      Tenant: <strong>{inspectResult.manifest.tenantName}</strong> · Skema v{inspectResult.manifest.schemaVersion} · Total {inspectResult.manifest.recordCount} dokumen · {inspectResult.attachmentsCount} referensi lampiran
                    </div>
                  </div>

                  {/* Mode Full vs Selective */}
                  <div className="space-y-1.5">
                    <div className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">Cakupan Modul</div>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setRestoreMode('full')}
                        className={`p-3 rounded-xl border text-left ${
                          restoreMode === 'full'
                            ? 'border-[#0C3B2E] bg-[#EFF5F1] dark:border-[#6D9773] dark:bg-[#12261D]'
                            : 'border-[#E2E8E3] dark:border-[#1B3529]'
                        }`}
                      >
                        <div className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">Full Restore</div>
                        <div className="text-[11px] text-[#5B6D62]">Pulihkan seluruh 10 kelompok modul sekaligus</div>
                      </button>
                      <button
                        type="button"
                        onClick={() => setRestoreMode('selective')}
                        className={`p-3 rounded-xl border text-left ${
                          restoreMode === 'selective'
                            ? 'border-[#0C3B2E] bg-[#EFF5F1] dark:border-[#6D9773] dark:bg-[#12261D]'
                            : 'border-[#E2E8E3] dark:border-[#1B3529]'
                        }`}
                      >
                        <div className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">Selective Restore</div>
                        <div className="text-[11px] text-[#5B6D62]">Pilih modul tertentu dengan cek relasi</div>
                      </button>
                    </div>
                  </div>

                  {/* Strategy Replace vs Merge */}
                  <div className="space-y-1.5">
                    <div className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">Strategi Pemulihan</div>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setRestoreStrategy('replace')}
                        className={`p-3 rounded-xl border text-left ${
                          restoreStrategy === 'replace'
                            ? 'border-[#0C3B2E] bg-[#EFF5F1] dark:border-[#6D9773] dark:bg-[#12261D]'
                            : 'border-[#E2E8E3] dark:border-[#1B3529]'
                        }`}
                      >
                        <div className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">Exact-State (Timpa Total)</div>
                        <div className="text-[11px] text-[#5B6D62]">Samakan persis dengan arsip; hapus data ekstra yang tidak ada di backup</div>
                      </button>
                      <button
                        type="button"
                        onClick={() => setRestoreStrategy('merge')}
                        className={`p-3 rounded-xl border text-left ${
                          restoreStrategy === 'merge'
                            ? 'border-[#0C3B2E] bg-[#EFF5F1] dark:border-[#6D9773] dark:bg-[#12261D]'
                            : 'border-[#E2E8E3] dark:border-[#1B3529]'
                        }`}
                      >
                        <div className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">Gabung (Merge)</div>
                        <div className="text-[11px] text-[#5B6D62]">Pulihkan/perbarui dokumen arsip tanpa menghapus data baru</div>
                      </button>
                    </div>
                  </div>

                  {restoreMode === 'selective' && (
                    <div className="max-h-44 overflow-y-auto border border-[#E2E8E3] dark:border-[#1B3529] rounded-xl p-3 space-y-2">
                      {inspectResult.moduleBreakdown.map((mod) => {
                        const checked = selectedModules.includes(mod.key);
                        return (
                          <label key={mod.key} className="flex items-center justify-between gap-2 cursor-pointer">
                            <div className="flex items-center gap-2 min-w-0">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) => {
                                  if (e.target.checked) {
                                    setSelectedModules((prev) => Array.from(new Set([...prev, mod.key])));
                                  } else {
                                    setSelectedModules((prev) => prev.filter((k) => k !== mod.key));
                                  }
                                }}
                                className="accent-[#0C3B2E]"
                              />
                              <span className="truncate font-medium">{mod.label}</span>
                            </div>
                            <span className="tabular-nums text-[#5B6D62] shrink-0 text-[11px]">
                              {mod.recordCount} backup
                              {typeof mod.liveRecordCount === 'number' ? ` / ${mod.liveRecordCount} live` : ''}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  )}

                  {selectiveBlockingConflicts.length > 0 && (
                    <div className="p-3.5 rounded-xl border border-red-300 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 space-y-2 text-[11px] text-red-800 dark:text-red-200">
                      <div className="flex items-center justify-between gap-2">
                        <div className="font-semibold flex items-center gap-1.5">
                          <AlertTriangle className="w-4 h-4 shrink-0" />
                          <span>Selective Restore Diblokir — Dependensi Relasi Wajib Belum Dipilih</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const depsToAdd = selectiveBlockingConflicts.map((c) => c.missingDepKey);
                            setSelectedModules((prev) => Array.from(new Set([...prev, ...depsToAdd])));
                          }}
                          className="px-2.5 py-1 rounded-lg bg-red-700 text-white font-semibold hover:bg-red-800 shrink-0"
                        >
                          Sertakan Modul Wajib
                        </button>
                      </div>
                      <ul className="space-y-1">
                        {selectiveBlockingConflicts.map((c, idx) => (
                          <li key={idx}>
                            • <strong>{c.moduleLabel}</strong> memerlukan <strong>{c.missingDepLabel}</strong>: {c.reason}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {(selectiveWarnings.length > 0 || inspectResult.warnings.length > 0) && (
                    <div className="p-3 rounded-lg border border-[#BB8A52]/40 bg-[#BB8A52]/10 space-y-1 text-[11px] text-[#7D5726] dark:text-[#E5B880]">
                      {[...selectiveWarnings, ...inspectResult.warnings].map((w, i) => (
                        <div key={i}>• {w}</div>
                      ))}
                    </div>
                  )}

                  {restoreSource === 'drive' && (
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={restoreAutoBackup}
                        onChange={(e) => setRestoreAutoBackup(e.target.checked)}
                        className="w-4 h-4 accent-[#0C3B2E]"
                      />
                      <span>Buat Safety Backup kondisi saat ini ke Google Drive sebelum menimpa database</span>
                    </label>
                  )}

                  <MotionButton
                    type="button"
                    disabled={
                      restoring ||
                      (restoreMode === 'selective' &&
                        (selectedModules.length === 0 || selectiveBlockingConflicts.length > 0))
                    }
                    onClick={() => {
                      setRestoreConfirmPhrase('');
                      setConfirmRestoreOpen(true);
                    }}
                    className="w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-xl bg-[#0C3B2E] text-white font-semibold hover:bg-[#145240] disabled:opacity-50"
                  >
                    <RotateCcw className="w-4 h-4" />
                    <span>
                      {restoring
                        ? 'Sedang Memulihkan Data...'
                        : selectiveBlockingConflicts.length > 0
                          ? 'Sertakan Modul Dependensi Wajib Terlebih Dahulu'
                          : 'Tinjau & Jalankan Restore Data'}
                    </span>
                  </MotionButton>
                </div>
              )}
            </PanelCard>
          </div>
        </div>
      )}

      {/* TAB 4: COMPREHENSIVE DATA RESET */}
      {subTab === 'reset' && (
        <ComprehensiveResetPanel
          tenant={tenant}
          role={role}
          activeFolderId={connection?.folderId}
          onRefreshTenantData={onRefreshTenantData}
          onResetCompleted={async () => {
            await loadState();
            await scanDatabaseHealth();
          }}
          onOpenRestoreTab={() => setSubTab('restore')}
          onNotify={onNotify}
        />
      )}

      {/* TAB: RIWAYAT RESTORE */}
      {subTab === 'restore_history' && (
        <PanelCard
          title="Riwayat Restore Data (Restore History)"
          subtitle="Catatan permanen seluruh pemulihan Full Restore & Selective Restore, Safety Backup pra-restore, dan status rollback"
        >
          {loading ? (
            <div className="space-y-2 py-4">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-10 rounded-lg bg-[#EFF3F0] dark:bg-[#13261E] animate-pulse" />
              ))}
            </div>
          ) : restoreJobs.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#5B6D62] space-y-2">
              <RotateCcw className="w-7 h-7 mx-auto text-[#6D9773]" />
              <p>Belum ada riwayat pemulihan data pada tenant ini.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-[#EBF0EC] dark:border-[#183025] text-[#5B6D62]">
                    <th className="py-2.5 pr-4">Waktu Mulai / Selesai</th>
                    <th className="py-2.5 pr-4">File Sumber &amp; Backup ID</th>
                    <th className="py-2.5 pr-4">Mode</th>
                    <th className="py-2.5 pr-4">Pre-Restore Backup</th>
                    <th className="py-2.5 pr-4 text-right">Dokumen</th>
                    <th className="py-2.5 pr-4">Eksekutor</th>
                    <th className="py-2.5">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EBF0EC] dark:divide-[#183025]">
                  {restoreJobs.map((job) => (
                    <tr key={job.id}>
                      <td className="py-3 pr-4 tabular-nums">
                        <div>{formatDateTimeId(job.startedAt)}</div>
                        {job.completedAt && (
                          <div className="text-[11px] text-[#5B6D62]">
                            Selesai: {formatDateTimeId(job.completedAt)}
                          </div>
                        )}
                      </td>
                      <td className="py-3 pr-4">
                        <div className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">
                          {job.fileName}
                        </div>
                        <div className="font-mono text-[11px] text-[#5B6D62]">{job.backupId}</div>
                      </td>
                      <td className="py-3 pr-4 uppercase font-medium">{job.mode}</td>
                      <td className="py-3 pr-4 font-mono text-[11px] text-[#5B6D62]">
                        {job.preRestoreBackupId || '—'}
                      </td>
                      <td className="py-3 pr-4 text-right font-mono tabular-nums font-semibold">
                        {job.restoredCount.toLocaleString('id-ID')}
                      </td>
                      <td className="py-3 pr-4">{job.actorEmail}</td>
                      <td className="py-3">
                        <span
                          className={`font-semibold uppercase ${
                            job.status === 'completed'
                              ? 'text-[#16794B]'
                              : job.status === 'failed' || job.status === 'rolled_back'
                                ? 'text-red-600'
                                : 'text-[#BB8A52]'
                          }`}
                        >
                          {job.status}
                        </span>
                        {job.errorMessage && (
                          <div className="text-[11px] text-red-600 mt-0.5 max-w-xs truncate" title={job.errorMessage}>
                            {job.errorMessage}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </PanelCard>
      )}

      {/* TAB: RIWAYAT RESET */}
      {subTab === 'reset_history' && (
        <PanelCard
          title="Riwayat Reset Data (Immutable Reset History)"
          subtitle="Catatan permanen seluruh operasi Reset Modul & Reset Tenant lengkap dengan Safety Backup ID, verifikasi pasca-hapus, dan alasan audit"
        >
          {loading ? (
            <div className="space-y-2 py-4">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-10 rounded-lg bg-[#EFF3F0] dark:bg-[#13261E] animate-pulse" />
              ))}
            </div>
          ) : resetJobs.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#5B6D62] space-y-2">
              <Trash2 className="w-7 h-7 mx-auto text-[#BB8A52]" />
              <p>Belum ada riwayat eksekusi reset data pada tenant ini.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-[#EBF0EC] dark:border-[#183025] text-[#5B6D62]">
                    <th className="py-2.5 pr-4">Waktu &amp; Operation ID</th>
                    <th className="py-2.5 pr-4">Jenis / Cakupan</th>
                    <th className="py-2.5 pr-4">Safety Backup ID</th>
                    <th className="py-2.5 pr-4 text-right">Dihapus / Sisa / Seed</th>
                    <th className="py-2.5 pr-4">Eksekutor &amp; Alasan</th>
                    <th className="py-2.5">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EBF0EC] dark:divide-[#183025]">
                  {resetJobs.map((job) => (
                    <tr key={job.id}>
                      <td className="py-3 pr-4">
                        <div className="tabular-nums">{formatDateTimeId(job.startedAt)}</div>
                        <div className="font-mono text-[11px] text-[#5B6D62]">{job.operationId}</div>
                      </td>
                      <td className="py-3 pr-4">
                        <div className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED] uppercase">
                          {job.resetType === 'module' ? 'Reset Modul' : 'Reset Tenant'}
                        </div>
                        <div className="text-[11px] text-[#5B6D62]">{job.preset}</div>
                      </td>
                      <td className="py-3 pr-4 font-mono text-[11px]">
                        <div className="text-[#0C3B2E] dark:text-[#86C390]">{job.safetyBackupId}</div>
                        {job.safetyBackupChecksum && (
                          <div className="text-[#5B6D62]">
                            SHA-256: {job.safetyBackupChecksum.slice(0, 12)}…
                          </div>
                        )}
                      </td>
                      <td className="py-3 pr-4 text-right font-mono tabular-nums">
                        <span className="text-red-700 dark:text-red-300 font-semibold">
                          -{job.deletedTotal.toLocaleString('id-ID')}
                        </span>
                        {' / '}
                        <span>{job.verifiedRemainingCount}</span>
                        {job.reseededCount > 0 && (
                          <span className="text-[#16794B]"> +{job.reseededCount}</span>
                        )}
                      </td>
                      <td className="py-3 pr-4 max-w-xs">
                        <div className="font-medium">{job.actorEmail}</div>
                        <div className="text-[11px] text-[#5B6D62] truncate" title={job.reason}>
                          {job.reason}
                        </div>
                      </td>
                      <td className="py-3">
                        <span
                          className={`font-semibold uppercase ${
                            job.status === 'completed'
                              ? 'text-[#16794B]'
                              : job.status === 'failed'
                                ? 'text-red-600'
                                : 'text-[#BB8A52]'
                          }`}
                        >
                          {job.status}
                        </span>
                        {job.errorMessage && (
                          <div className="text-[11px] text-red-600 mt-0.5 max-w-xs truncate" title={job.errorMessage}>
                            {job.errorMessage}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </PanelCard>
      )}

      {/* TAB 4: BACKUP HISTORY & HEALTH DASHBOARD */}
      {subTab === 'history' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
            <KpiMetric
              label="Status Backup Terakhir"
              value={healthMetrics.latest ? healthMetrics.latest.status.toUpperCase() : 'BELUM ADA'}
              meta={healthMetrics.latest?.triggerType || 'Siap dicadangkan'}
              tone={healthMetrics.latest?.status === 'failed' ? 'danger' : 'positive'}
              layoutId="kpi-backup-status"
              onClick={() => openBackupDrilldown('status', 'kpi-backup-status')}
            />
            <KpiMetric
              label="Backup Terakhir"
              value={healthMetrics.latest ? formatDateTimeId(healthMetrics.latest.completedAt || healthMetrics.latest.startedAt) : '—'}
              meta={`${healthMetrics.verifiedCount} sukses · ${healthMetrics.failedCount} gagal`}
              layoutId="kpi-backup-latest"
              onClick={() => openBackupDrilldown('latest', 'kpi-backup-latest')}
            />
            <KpiMetric
              label="Jadwal Berikutnya"
              value={schedule?.enabled ? formatDateTimeId(schedule.nextRunAt) : 'Manual'}
              meta={schedule?.enabled ? `Frekuensi ${schedule.frequency}` : 'Jadwal otomatis nonaktif'}
              layoutId="kpi-backup-schedule"
              onClick={() => openBackupDrilldown('schedule', 'kpi-backup-schedule')}
            />
            <KpiMetric
              label="Koneksi Google Drive"
              value={effectiveConnectionStatus === 'connected' ? 'TERHUBUNG' : 'PERLU KONEKSI'}
              meta={connection?.googleEmail || 'Belum tertaut'}
              tone={effectiveConnectionStatus === 'connected' ? 'positive' : 'warning'}
              layoutId="kpi-backup-drive"
              onClick={() => openBackupDrilldown('connection', 'kpi-backup-drive')}
            />
            <KpiMetric
              label="Total Penyimpanan Backup"
              value={formatBytes(healthMetrics.totalSize)}
              meta={`Success rate ${healthMetrics.successRate}%`}
              tone="positive"
              layoutId="kpi-backup-storage"
              onClick={() => openBackupDrilldown('storage', 'kpi-backup-storage')}
            />
          </div>

          <PanelCard
            title="Riwayat Pencadangan (Backup History)"
            subtitle="Daftar arsip terenkripsi di Google Drive beserta verifikasi SHA-256"
            action={
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <input
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Cari nama file / ID..."
                  className="px-3.5 py-1.5 rounded-full border border-[#D4DFD7] dark:border-[#244435] bg-transparent"
                />
                <div className="w-36">
                  <SearchableDropdown
                    size="sm"
                    value={statusFilter}
                    onChange={(val) => setStatusFilter(val as 'all' | 'verified' | 'failed' | 'deleted')}
                    options={[
                      { value: 'all', label: 'Semua Status' },
                      { value: 'verified', label: 'Terverifikasi' },
                      { value: 'failed', label: 'Gagal' },
                      { value: 'deleted', label: 'Dihapus Retensi' },
                    ]}
                    searchPlaceholder="Cari status..."
                    ariaLabel="Filter status backup"
                    menuMinWidth={180}
                  />
                </div>
                <div className="w-36">
                  <SearchableDropdown
                    size="sm"
                    value={typeFilter}
                    onChange={(val) => setTypeFilter(val as 'all' | 'manual' | 'scheduled' | 'pre_restore' | 'pre_reset')}
                    options={[
                      { value: 'all', label: 'Semua Tipe' },
                      { value: 'manual', label: 'Manual' },
                      { value: 'scheduled', label: 'Otomatis' },
                      { value: 'pre_restore', label: 'Pre-Restore' },
                      { value: 'pre_reset', label: 'Pre-Reset' },
                    ]}
                    searchPlaceholder="Cari tipe..."
                    ariaLabel="Filter tipe backup"
                    menuMinWidth={180}
                  />
                </div>
                <div className="w-40">
                  <SearchableDropdown
                    size="sm"
                    value={sortBy}
                    onChange={(val) => setSortBy(val as 'newest' | 'largest' | 'records')}
                    options={[
                      { value: 'newest', label: 'Terbaru' },
                      { value: 'largest', label: 'Ukuran Terbesar' },
                      { value: 'records', label: 'Record Terbanyak' },
                    ]}
                    searchPlaceholder="Cari urutan..."
                    ariaLabel="Urutkan riwayat backup"
                    menuMinWidth={180}
                  />
                </div>
              </div>
            }
          >
            {loading ? (
              <div className="space-y-2 py-4">
                {[1, 2, 3].map((i) => (
                  <div key={i} className="h-10 rounded-lg bg-[#EFF3F0] dark:bg-[#13261E] animate-pulse" />
                ))}
              </div>
            ) : filteredHistory.length === 0 ? (
              <div className="py-8 text-center text-xs text-[#5B6D62] space-y-2">
                <History className="w-7 h-7 mx-auto text-[#6D9773]" />
                <p>Belum ada riwayat backup yang cocok dengan filter.</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead>
                    <tr className="border-b border-[#EBF0EC] dark:border-[#183025] text-[#5B6D62]">
                      <th className="py-2.5 pr-4">File Arsip (.zip)</th>
                      <th className="py-2.5 pr-4">Tanggal</th>
                      <th className="py-2.5 pr-4">Tipe</th>
                      <th className="py-2.5 pr-4 text-right">Ukuran</th>
                      <th className="py-2.5 pr-4 text-right">Data</th>
                      <th className="py-2.5 pr-4">Status</th>
                      <th className="py-2.5 text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EBF0EC] dark:divide-[#183025]">
                    {filteredHistory.map((item) => {
                      const isLastVerifiedBackup =
                        item.status === 'verified' && healthMetrics.verifiedCount <= 1;
                      return (
                        <tr key={item.id}>
                          <td className="py-3 pr-4">
                            <div className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">
                              {item.fileName}
                            </div>
                            <div className="font-mono text-[11px] text-[#5B6D62]">
                              {item.backupId} · SHA-256:{' '}
                              {item.checksumSha256 ? `${item.checksumSha256.slice(0, 12)}…` : '—'}
                            </div>
                          </td>
                          <td className="py-3 pr-4 tabular-nums">
                            {formatDateTimeId(item.completedAt || item.startedAt)}
                          </td>
                          <td className="py-3 pr-4 uppercase">{item.triggerType}</td>
                          <td className="py-3 pr-4 text-right tabular-nums">
                            {formatBytes(item.fileSizeBytes)}
                          </td>
                          <td className="py-3 pr-4 text-right tabular-nums">{item.recordCount}</td>
                          <td className="py-3 pr-4">
                            <span
                              className={`font-semibold uppercase ${
                                item.status === 'verified'
                                  ? 'text-[#16794B]'
                                  : item.status === 'failed'
                                    ? 'text-red-600'
                                    : 'text-[#5B6D62]'
                              }`}
                            >
                              {item.status}
                            </span>
                          </td>
                          <td className="py-3 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setDetailBackup(item)}
                                title="Detail Backup"
                                className="p-1.5 rounded-lg border border-[#D4DFD7] dark:border-[#244435] hover:bg-[#EFF3F0] dark:hover:bg-[#152B21]"
                              >
                                <Eye className="w-3.5 h-3.5" />
                              </button>
                              {item.driveFileId && item.status === 'verified' && (
                                <>
                                  <button
                                    type="button"
                                    disabled={!tokenInfo.connected || downloadingId === item.id}
                                    onClick={() => handleDownloadBackup(item)}
                                    title="Unduh Arsip .zip"
                                    className="p-1.5 rounded-lg border border-[#D4DFD7] dark:border-[#244435] hover:bg-[#EFF3F0] dark:hover:bg-[#152B21] disabled:opacity-40"
                                  >
                                    <Download className="w-3.5 h-3.5" />
                                  </button>
                                  <a
                                    href={item.driveWebViewLink}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    title="Buka di Google Drive"
                                    className="p-1.5 rounded-lg border border-[#D4DFD7] dark:border-[#244435] hover:bg-[#EFF3F0] dark:hover:bg-[#152B21]"
                                  >
                                    <ExternalLink className="w-3.5 h-3.5" />
                                  </a>
                                </>
                              )}
                              <button
                                type="button"
                                disabled={item.lockedByRestore || isLastVerifiedBackup}
                                onClick={() => setDeleteTarget(item)}
                                title={
                                  item.lockedByRestore
                                    ? 'Terkunci selama proses restore'
                                    : isLastVerifiedBackup
                                      ? 'Backup terakhir yang terverifikasi dilindungi dari penghapusan'
                                      : 'Hapus Backup'
                                }
                                className="p-1.5 rounded-lg border border-red-200 dark:border-red-900/50 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-40"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </PanelCard>
        </div>
      )}

      {/* MODAL: KONFIRMASI BACKUP MANUAL */}
      <ModalDialog
        open={confirmBackupOpen}
        title="Konfirmasi Pencadangan ke Google Drive"
        subtitle={`Perusahaan: ${tenant.name}`}
        onClose={() => setConfirmBackupOpen(false)}
      >
        <div className="space-y-4 text-xs">
          <p className="text-[#5B6D62] dark:text-[#96AEA0] leading-relaxed">
            Sistem akan mengumpulkan seluruh data perusahaan dari semua modul, mengenkripsi paket menggunakan <strong>AES-256-GCM</strong>, dan mengunggah file <code className="font-mono">.zip</code> ke akun Google Drive: <strong>{tokenInfo.googleEmail || connection?.googleEmail}</strong>.
          </p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setConfirmBackupOpen(false)}
              className="px-4 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435]"
            >
              Batal
            </button>
            <MotionButton
              type="button"
              onClick={handleRunManualBackup}
              className="px-4 py-2 rounded-lg bg-[#0C3B2E] text-white font-semibold"
            >
              Ya, Jalankan Backup Sekarang
            </MotionButton>
          </div>
        </div>
      </ModalDialog>

      {/* MODAL: KONFIRMASI DISCONNECT DRIVE */}
      <ModalDialog
        open={confirmDisconnectOpen}
        title="Putuskan Koneksi Google Drive?"
        subtitle="Arsip backup yang sudah tersimpan di Google Drive tidak akan terhapus"
        onClose={() => setConfirmDisconnectOpen(false)}
      >
        <div className="space-y-4 text-xs">
          <p className="text-[#5B6D62] dark:text-[#96AEA0]">
            Jika diputuskan, backup otomatis tidak dapat mengunggah file baru sampai Anda menghubungkan kembali Google Drive.
          </p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setConfirmDisconnectOpen(false)}
              className="px-4 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435]"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={handleDisconnectDrive}
              className="px-4 py-2 rounded-lg bg-red-700 text-white font-semibold"
            >
              Putuskan Koneksi
            </button>
          </div>
        </div>
      </ModalDialog>

      {/* MODAL: KONFIRMASI RESTORE DATA */}
      <ModalDialog
        open={confirmRestoreOpen}
        title="Konfirmasi Pemulihan Data (Restore)"
        subtitle={`${restoreSource === 'local' ? 'File Lokal' : 'Google Drive'} · ${inspectResult?.fileName || ''}`}
        onClose={() => setConfirmRestoreOpen(false)}
      >
        <div className="space-y-4 text-xs">
          <div className="p-3 rounded-lg bg-[#BB8A52]/10 border border-[#BB8A52]/40 text-[#7D5726] dark:text-[#E5B880] space-y-1.5 leading-relaxed">
            <div>
              Mode: <strong>{restoreMode === 'full' ? 'FULL RESTORE' : `SELECTIVE RESTORE (${selectedModules.length} modul)`}</strong> · Strategi:{' '}
              <strong>{restoreStrategy === 'replace' ? 'EXACT-STATE (TIMPA TOTAL)' : 'GABUNG (MERGE)'}</strong> untuk tenant <strong>{tenant.name}</strong>.
            </div>
            {restoreStrategy === 'replace' && (
              <div>
                Dokumen tambahan di database aktif yang tidak ada di arsip akan dihapus agar database kembali persis sesuai kondisi backup.
              </div>
            )}
            {restoreSource === 'drive' && restoreAutoBackup && (
              <div>Safety backup kondisi saat ini akan dibuat otomatis ke Google Drive terlebih dahulu.</div>
            )}
          </div>

          {requiresRestorePhrase && (
            <div className="space-y-1.5">
              <label className="block text-[#5B6D62] dark:text-[#96AEA0]">
                Ketik persis <code className="font-mono font-bold text-[#0C3B2E] dark:text-[#EAF3ED]">{expectedRestorePhrase}</code> untuk mengonfirmasi penimpaan data:
              </label>
              <input
                value={restoreConfirmPhrase}
                onChange={(e) => setRestoreConfirmPhrase(e.target.value)}
                placeholder={expectedRestorePhrase}
                className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono"
              />
            </div>
          )}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setConfirmRestoreOpen(false)}
              className="px-4 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435]"
            >
              Batal
            </button>
            <MotionButton
              type="button"
              disabled={
                restoring ||
                (requiresRestorePhrase && restoreConfirmPhrase.trim() !== expectedRestorePhrase)
              }
              onClick={handleExecuteRestore}
              className="px-4 py-2 rounded-lg bg-[#0C3B2E] text-white font-semibold disabled:opacity-40"
            >
              Konfirmasi &amp; Pulihkan Data
            </MotionButton>
          </div>
        </div>
      </ModalDialog>

      {/* MODAL: DETAIL BACKUP */}
      <ModalDialog
        open={Boolean(detailBackup)}
        title="Detail Arsip Backup"
        subtitle={detailBackup?.fileName}
        onClose={() => setDetailBackup(null)}
      >
        {detailBackup && (
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-3 p-3 rounded-lg bg-[#F6F8F6] dark:bg-[#0A1913]">
              <div>
                <div className="text-[#5B6D62]">Backup ID</div>
                <div className="font-mono font-semibold">{detailBackup.backupId}</div>
              </div>
              <div>
                <div className="text-[#5B6D62]">Versi App &amp; Skema</div>
                <div className="font-semibold">v{detailBackup.appVersion} / Schema v{detailBackup.schemaVersion}</div>
              </div>
              <div>
                <div className="text-[#5B6D62]">Ukuran &amp; Record</div>
                <div className="tabular-nums font-semibold">{formatBytes(detailBackup.fileSizeBytes)} · {detailBackup.recordCount} dokumen</div>
              </div>
              <div>
                <div className="text-[#5B6D62]">Enkripsi</div>
                <div className="font-semibold">{detailBackup.encryptionAlgorithm || 'AES-256-GCM'}</div>
              </div>
            </div>
            <div>
              <div className="text-[#5B6D62] mb-1">Checksum SHA-256</div>
              <div className="p-2 rounded bg-[#F6F8F6] dark:bg-[#0A1913] font-mono text-[11px] break-all">
                {detailBackup.checksumSha256 || '—'}
              </div>
            </div>
            {detailBackup.errorMessage && (
              <div className="p-2.5 rounded bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300">
                Error: {detailBackup.errorMessage}
              </div>
            )}
          </div>
        )}
      </ModalDialog>

      {/* MODAL: KONFIRMASI HAPUS BACKUP */}
      <ModalDialog
        open={Boolean(deleteTarget)}
        title="Hapus File Backup?"
        subtitle={deleteTarget?.fileName}
        onClose={() => setDeleteTarget(null)}
      >
        <div className="space-y-4 text-xs">
          <p className="text-[#5B6D62] dark:text-[#96AEA0]">
            Tindakan ini akan menghapus file backup dari Google Drive perusahaan Anda dan mencatat penghapusan ke Audit Log.
          </p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setDeleteTarget(null)}
              className="px-4 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435]"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={deletingBackup}
              onClick={handleConfirmDeleteBackup}
              className="px-4 py-2 rounded-lg bg-red-700 text-white font-semibold disabled:opacity-50"
            >
              {deletingBackup ? 'Menghapus...' : 'Hapus Permanen'}
            </button>
          </div>
        </div>
      </ModalDialog>

      <KpiDrilldownModal
        data={drilldown}
        onClose={() => setDrilldown(null)}
      />
    </div>
  );
}
