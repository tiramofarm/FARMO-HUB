import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  FileArchive,
  FileJson,
  Lock,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import {
  createPreResetSafetyBackup,
  downloadLocalTenantSnapshot,
  executeComprehensiveTenantReset,
  fetchResetPreview,
  formatBytes,
  triggerDownloadFromBase64,
  type PreResetSafetyBackupResult,
  type ResetExecuteResult,
  type ResetPreviewResult,
} from '../../services/backupService';
import type { BackupModuleKey, Tenant, TenantRole } from '../../types/farmo';
import { ModalDialog, PanelCard } from '../ui/Primitives';
import { MotionButton } from '../motion/MotionPrimitives';
import { SearchableDropdown } from '../shared/SearchableDropdown';

type ResetPreset = 'operational' | 'factory_with_defaults' | 'custom';

interface Props {
  tenant: Tenant;
  role: TenantRole;
  activeFolderId?: string;
  onRefreshTenantData: () => Promise<void>;
  onResetCompleted?: () => Promise<void>;
  onOpenRestoreTab?: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

export function ComprehensiveResetPanel({
  tenant,
  role,
  activeFolderId,
  onRefreshTenantData,
  onResetCompleted,
  onOpenRestoreTab,
  onNotify,
}: Props) {
  const isSuperAdmin = role === 'tenant_super_admin';
  const expectedPhrase = `RESET ${tenant.tenantId}`;

  const [preview, setPreview] = useState<ResetPreviewResult | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(true);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const [preset, setPreset] = useState<ResetPreset>('operational');
  const [customModules, setCustomModules] = useState<BackupModuleKey[]>([
    'finance_transactions',
    'accounting_journals',
    'production_smart_farm',
  ]);
  const [restoreDefaultMasterData, setRestoreDefaultMasterData] = useState(true);

  const [creatingSafetyBackup, setCreatingSafetyBackup] = useState(false);
  const [safetyBackup, setSafetyBackup] = useState<PreResetSafetyBackupResult | null>(null);
  const [selectedExistingBackupId, setSelectedExistingBackupId] = useState('');
  const [exportingFormat, setExportingFormat] = useState<'zip' | 'json' | null>(null);

  const [confirmPhrase, setConfirmPhrase] = useState('');
  const [reason, setReason] = useState('');
  const [confirmModalOpen, setConfirmModalOpen] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [lastResult, setLastResult] = useState<ResetExecuteResult | null>(null);

  const loadPreview = useCallback(async () => {
    setLoadingPreview(true);
    setPreviewError(null);
    try {
      const data = await fetchResetPreview(tenant.tenantId);
      setPreview(data);
    } catch (err) {
      setPreviewError(err instanceof Error ? err.message : 'Gagal memuat inventaris data tenant.');
    } finally {
      setLoadingPreview(false);
    }
  }, [tenant.tenantId]);

  useEffect(() => {
    void loadPreview();
  }, [loadPreview]);

  const handleCreateSafetyBackup = async () => {
    if (!isSuperAdmin) return;
    setCreatingSafetyBackup(true);
    try {
      const res = await createPreResetSafetyBackup(tenant.tenantId, activeFolderId);
      setSafetyBackup(res);
      setSelectedExistingBackupId(res.safetyBackupId);
      if (res.downloadBase64) {
        triggerDownloadFromBase64(res.downloadBase64, res.fileName, 'application/zip');
      }
      onNotify(
        `Safety Backup pra-reset terverifikasi (${res.safetyBackupId}, ${res.totalDocuments} dokumen${
          res.driveUploaded ? ', tersimpan di Google Drive & perangkat' : ', diunduh ke perangkat'
        }).`
      );
      await loadPreview();
      if (onResetCompleted) await onResetCompleted();
    } catch (err) {
      onNotify(
        err instanceof Error
          ? err.message
          : 'Backup pengaman pra-reset gagal. Proses reset dibatalkan.',
        'error'
      );
    } finally {
      setCreatingSafetyBackup(false);
    }
  };

  const handleDownloadExtraSnapshot = async (format: 'zip' | 'json') => {
    setExportingFormat(format);
    try {
      const res = await downloadLocalTenantSnapshot(tenant.tenantId, format);
      onNotify(`Salinan tambahan berhasil diunduh: ${res.fileName} (${formatBytes(res.sizeBytes)}).`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal mengunduh snapshot tambahan.', 'error');
    } finally {
      setExportingFormat(null);
    }
  };

  const estimatedDeleteCount = useMemo(() => {
    if (!preview) return 0;
    if (preset === 'operational') return preview.totalOperationalRecords;
    if (preset === 'factory_with_defaults') return preview.totalAllRecords;
    return preview.modules
      .filter((m) => customModules.includes(m.key))
      .reduce((sum, m) => sum + m.recordCount, 0);
  }, [preview, preset, customModules]);

  const selectedImpactWarnings = useMemo(() => {
    if (preset !== 'custom' || !preview) return [];
    return preview.modules
      .filter((m) => customModules.includes(m.key) && m.impactWarning)
      .map((m) => ({ key: m.key, label: m.label, warning: m.impactWarning! }));
  }, [preset, preview, customModules]);

  const willReseedDefaults =
    preset === 'factory_with_defaults' ||
    (preset === 'custom' && customModules.includes('tenant_config') && restoreDefaultMasterData);

  const activeSafetyBackupId = safetyBackup?.safetyBackupId || selectedExistingBackupId;
  const activeSafetyBackupMeta = useMemo(() => {
    if (safetyBackup && safetyBackup.safetyBackupId === activeSafetyBackupId) {
      return {
        backupId: safetyBackup.safetyBackupId,
        fileName: safetyBackup.fileName,
        checksumSha256: safetyBackup.checksumSha256,
        recordCount: safetyBackup.totalDocuments,
      };
    }
    const found = (preview?.recentSafetyBackups || []).find(
      (b) => b.backupId === activeSafetyBackupId
    );
    return found || null;
  }, [activeSafetyBackupId, preview, safetyBackup]);

  const backupReady = Boolean(activeSafetyBackupId);
  const phraseMatches = confirmPhrase.trim() === expectedPhrase;
  const reasonValid = reason.trim().length >= 5 && reason.trim().length <= 300;
  const customValid = preset !== 'custom' || customModules.length > 0;

  const canProceedToConfirm =
    isSuperAdmin &&
    backupReady &&
    phraseMatches &&
    reasonValid &&
    customValid &&
    !executing;

  const handleExecuteReset = async () => {
    setConfirmModalOpen(false);
    setExecuting(true);
    try {
      const res = await executeComprehensiveTenantReset({
        tenantId: tenant.tenantId,
        preset,
        selectedModules: preset === 'custom' ? customModules : [],
        restoreDefaultMasterData: willReseedDefaults,
        safetyBackupId: activeSafetyBackupId,
        confirmPhrase: confirmPhrase.trim(),
        reason: reason.trim(),
      });
      setLastResult(res);
      setConfirmPhrase('');
      setReason('');
      onNotify(
        `Reset terverifikasi selesai (OpID ${res.operationId}): ${res.deletedTotal} dokumen dihapus, sisa terverifikasi ${res.verifiedRemainingCount}${
          res.reseededCount > 0 ? `, ${res.reseededCount} Master Data standar dipulihkan` : ''
        }.`
      );
      await onRefreshTenantData();
      await loadPreview();
      if (onResetCompleted) await onResetCompleted();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menjalankan reset data.', 'error');
    } finally {
      setExecuting(false);
    }
  };

  const presetLabel =
    preset === 'factory_with_defaults'
      ? 'Reset Tenant Menyeluruh + Pulihkan Master Data Standar'
      : preset === 'custom'
        ? `Reset Modul (${customModules.length} modul terpilih)`
        : 'Reset Tenant (Transaksi & Operasional)';

  return (
    <div className="space-y-6">
      {lastResult && (
        <div className="p-4 rounded-2xl border border-[#16794B]/30 bg-[#EFF5F1] dark:bg-[#11261D] flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 text-[#16794B] shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">
                Reset Data Selesai, Terverifikasi &amp; Tercatat di Riwayat Reset + Audit Log
              </div>
              <div className="text-[#5B6D62] dark:text-[#96AEA0]">
                Operation ID: <strong className="font-mono">{lastResult.operationId}</strong> · Safety Backup:{' '}
                <strong className="font-mono">{lastResult.safetyBackupId}</strong> · Dihapus:{' '}
                <strong>{lastResult.deletedTotal.toLocaleString('id-ID')} dokumen</strong> · Verifikasi Sisa Target:{' '}
                <strong>{lastResult.verifiedRemainingCount}</strong>
                {lastResult.reseededCount > 0
                  ? ` · ${lastResult.reseededCount} Master Data standar (COA, Kumbung, Produk, 9 Jenis Transaksi) dipulihkan otomatis.`
                  : '.'}
              </div>
            </div>
          </div>
          {onOpenRestoreTab && (
            <button
              type="button"
              onClick={onOpenRestoreTab}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#0C3B2E] text-[#0C3B2E] dark:text-[#86C390] font-semibold hover:bg-white/60 dark:hover:bg-[#152B21]"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Buka Backup &amp; Restore</span>
            </button>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left Column: Live Data Inventory + Protected Guarantee */}
        <PanelCard
          title="Inventaris Data Tenant Saat Ini"
          subtitle="Pemindaian menyeluruh seluruh koleksi database tenant secara langsung"
          action={
            <button
              type="button"
              onClick={() => void loadPreview()}
              disabled={loadingPreview}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#D4DFD7] dark:border-[#244435] text-xs font-medium hover:bg-[#EFF3F0] dark:hover:bg-[#152B21] disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingPreview ? 'animate-spin' : ''}`} />
              <span>Pindai Ulang</span>
            </button>
          }
        >
          <div className="space-y-4 text-xs">
            {previewError && (
              <div className="p-3 rounded-xl border border-red-300 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300">
                {previewError}
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div className="p-3.5 rounded-xl border border-[#E2E8E3] dark:border-[#1B3529] bg-[#F8FAF8] dark:bg-[#0A1913]">
                <div className="text-[11px] text-[#5B6D62] dark:text-[#96AEA0]">Total Semua Data</div>
                <div className="mt-1 text-lg font-bold tabular-nums text-[#0C3B2E] dark:text-[#EAF3ED]">
                  {loadingPreview ? '—' : (preview?.totalAllRecords ?? 0).toLocaleString('id-ID')}
                </div>
                <div className="text-[11px] text-[#5B6D62]">Seluruh 23 koleksi</div>
              </div>
              <div className="p-3.5 rounded-xl border border-[#E2E8E3] dark:border-[#1B3529] bg-[#F8FAF8] dark:bg-[#0A1913]">
                <div className="text-[11px] text-[#5B6D62] dark:text-[#96AEA0]">Data Operasional</div>
                <div className="mt-1 text-lg font-bold tabular-nums text-[#BB8A52]">
                  {loadingPreview ? '—' : (preview?.totalOperationalRecords ?? 0).toLocaleString('id-ID')}
                </div>
                <div className="text-[11px] text-[#5B6D62]">Transaksi, panen, stok</div>
              </div>
            </div>

            {loadingPreview ? (
              <div className="space-y-2">
                {[1, 2, 3, 4, 5].map((i) => (
                  <div
                    key={i}
                    className="h-11 rounded-lg bg-[#EFF3F0] dark:bg-[#13261E] animate-pulse"
                  />
                ))}
              </div>
            ) : (
              <div className="space-y-1.5 max-h-64 overflow-y-auto farmo-momentum-scroll pr-1">
                {(preview?.modules || []).map((mod) => (
                  <div
                    key={mod.key}
                    className="p-2.5 rounded-xl border border-[#EBF0EC] dark:border-[#183025] flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-[#0C3B2E] dark:text-[#EAF3ED] truncate">
                        {mod.label}
                      </div>
                      <div className="text-[11px] text-[#5B6D62] truncate">
                        {mod.collections.length} koleksi database
                      </div>
                    </div>
                    <span className="font-mono font-semibold tabular-nums text-[#0C3B2E] dark:text-[#86C390] shrink-0">
                      {mod.recordCount.toLocaleString('id-ID')}
                    </span>
                  </div>
                ))}
              </div>
            )}

            <div className="p-3.5 rounded-xl border border-[#16794B]/30 bg-[#16794B]/10 space-y-1.5">
              <div className="font-semibold text-[#16794B] flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span>Data yang Selalu Dilindungi</span>
              </div>
              <ul className="space-y-1 text-[11px] text-[#111C17] dark:text-[#D9E7DE]">
                {(
                  preview?.protectedItems || [
                    'Identitas Tenant, Tenant ID, Langganan & Logo Branding',
                    'Akun Super Admin, Keanggotaan Tim & Hak Akses RBAC',
                    'Audit Log Tenant (Immutable / Tidak Pernah Dihapus)',
                    'Riwayat Backup, Restore, Reset & File Backup Google Drive',
                    'Akun Founder, Pengaturan Platform & Seluruh Tenant Lain',
                  ]
                ).map((item, idx) => (
                  <li key={idx}>• {item}</li>
                ))}
              </ul>
            </div>
          </div>
        </PanelCard>

        {/* Right 2 Columns: Mandatory Safety Protocol Reset Wizard */}
        <PanelCard
          title="Protokol Reset Data Aman (Server-Authoritative)"
          subtitle="Khusus Tenant Super Admin · Wajib melewati verifikasi Safety Backup sebelum eksekusi reset"
          className="lg:col-span-2"
        >
          <div className="space-y-5 text-xs">
            {/* Step 1: Mandatory Server-Verified Pre-Reset Safety Backup */}
            <div className="p-4 rounded-2xl border border-[#0C3B2E]/20 dark:border-[#244435] bg-[#F8FAF8] dark:bg-[#0A1913] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-semibold text-sm text-[#0C3B2E] dark:text-[#EAF3ED]">
                  1. Backup Pengaman Otomatis Sebelum Reset (Wajib Terverifikasi Server)
                </div>
                {activeSafetyBackupMeta ? (
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#16794B]">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Terverifikasi ({activeSafetyBackupMeta.backupId})</span>
                  </span>
                ) : (
                  <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                    Belum ada safety backup terpilih
                  </span>
                )}
              </div>
              <p className="text-[#5B6D62] dark:text-[#96AEA0] leading-relaxed">
                Sesuai protokol keamanan FARMO HUB, server <strong>menolak eksekusi reset</strong> jika belum terdapat backup terverifikasi. Klik tombol di bawah untuk membuat snapshot SHA-256 terverifikasi (tersimpan otomatis di Google Drive jika terhubung + diunduh ke perangkat Anda).
              </p>

              <div className="flex flex-wrap items-center gap-2.5">
                <MotionButton
                  type="button"
                  disabled={!isSuperAdmin || creatingSafetyBackup}
                  onClick={() => void handleCreateSafetyBackup()}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#0C3B2E] text-white font-semibold hover:bg-[#145240] disabled:opacity-50"
                >
                  <FileArchive className="w-4 h-4" />
                  <span>
                    {creatingSafetyBackup
                      ? 'Membuat & Memverifikasi Safety Backup...'
                      : 'Buat Backup Pengaman Otomatis (Pre-Reset)'}
                  </span>
                </MotionButton>

                <button
                  type="button"
                  disabled={exportingFormat !== null}
                  onClick={() => void handleDownloadExtraSnapshot('json')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-[#D4DFD7] dark:border-[#244435] font-medium hover:bg-[#EFF5F1] dark:hover:bg-[#152B21] disabled:opacity-50"
                >
                  <FileJson className="w-4 h-4" />
                  <span>{exportingFormat === 'json' ? 'Menyiapkan...' : 'Salinan JSON Tambahan'}</span>
                </button>
              </div>

              {(preview?.recentSafetyBackups?.length ?? 0) > 0 && (
                <div className="pt-2 border-t border-[#EBF0EC] dark:border-[#183025] space-y-1.5">
                  <label className="block text-[11px] font-medium text-[#5B6D62] dark:text-[#96AEA0]">
                    Atau gunakan Backup Terverifikasi yang sudah tercatat di server:
                  </label>
                  <SearchableDropdown
                    value={activeSafetyBackupId}
                    onChange={(val) => {
                      setSelectedExistingBackupId(val);
                      if (safetyBackup && safetyBackup.safetyBackupId !== val) {
                        setSafetyBackup(null);
                      }
                    }}
                    options={(preview?.recentSafetyBackups || []).map((b) => ({
                      value: b.backupId,
                      label: `${b.backupId} · ${b.fileName} (${b.recordCount} data)`,
                    }))}
                    placeholder="Pilih Backup Terverifikasi..."
                    searchPlaceholder="Cari ID atau nama file backup..."
                    ariaLabel="Pilih Backup Pengaman Terverifikasi"
                  />
                </div>
              )}

              {activeSafetyBackupMeta && (
                <div className="p-2.5 rounded-xl bg-[#EFF5F1] dark:bg-[#11261D] border border-[#16794B]/30 text-[11px] text-[#0C3B2E] dark:text-[#C5E4CC] font-mono break-all">
                  ID: {activeSafetyBackupMeta.backupId} · SHA-256:{' '}
                  {activeSafetyBackupMeta.checksumSha256.slice(0, 20)}… ·{' '}
                  {activeSafetyBackupMeta.recordCount.toLocaleString('id-ID')} dokumen
                </div>
              )}
            </div>

            {/* Step 2: Choose Reset Tier (Reset Tenant vs Reset Modul) */}
            <div className="space-y-3">
              <div className="font-semibold text-sm text-[#0C3B2E] dark:text-[#EAF3ED]">
                2. Pilih Jenis &amp; Cakupan Reset (Reset Tenant / Reset Modul)
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <button
                  type="button"
                  onClick={() => setPreset('operational')}
                  className={`p-3.5 rounded-2xl border text-left transition-all space-y-1.5 ${
                    preset === 'operational'
                      ? 'border-[#0C3B2E] bg-[#EFF5F1] dark:border-[#6D9773] dark:bg-[#12261D]'
                      : 'border-[#E2E8E3] dark:border-[#1B3529] hover:border-[#6D9773]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">
                      Reset Tenant (Operasional)
                    </span>
                    <span className="font-mono text-[11px] font-semibold text-[#BB8A52] tabular-nums">
                      {(preview?.totalOperationalRecords ?? 0).toLocaleString('id-ID')}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#5B6D62] dark:text-[#96AEA0] leading-relaxed">
                    Menghapus seluruh transaksi, jurnal, panen, absensi, penjualan, mutasi stok, PO, utang/piutang, kasbon &amp; profit sharing. Master Data, Akun &amp; Audit Log tetap utuh.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setPreset('factory_with_defaults')}
                  className={`p-3.5 rounded-2xl border text-left transition-all space-y-1.5 ${
                    preset === 'factory_with_defaults'
                      ? 'border-red-600 bg-red-50/70 dark:border-red-500/70 dark:bg-red-950/30'
                      : 'border-[#E2E8E3] dark:border-[#1B3529] hover:border-red-400'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-red-700 dark:text-red-300">
                      Reset Tenant (Factory)
                    </span>
                    <span className="font-mono text-[11px] font-semibold text-red-700 dark:text-red-300 tabular-nums">
                      {(preview?.totalAllRecords ?? 0).toLocaleString('id-ID')}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#5B6D62] dark:text-[#96AEA0] leading-relaxed">
                    Membersihkan seluruh 23 koleksi operasional &amp; master tenant lalu memulihkan Master Data standar (COA, Kumbung, Produk &amp; 9 Jenis Transaksi resmi).
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setPreset('custom')}
                  className={`p-3.5 rounded-2xl border text-left transition-all space-y-1.5 ${
                    preset === 'custom'
                      ? 'border-[#0C3B2E] bg-[#EFF5F1] dark:border-[#6D9773] dark:bg-[#12261D]'
                      : 'border-[#E2E8E3] dark:border-[#1B3529] hover:border-[#6D9773]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">
                      Reset Modul Spesifik
                    </span>
                    <Database className="w-3.5 h-3.5 text-[#6D9773]" />
                  </div>
                  <p className="text-[11px] text-[#5B6D62] dark:text-[#96AEA0] leading-relaxed">
                    Reset per modul (Transaksi, Produksi, Penjualan, Gudang, dll.) dilengkapi analisis dampak lintas modul keuangan.
                  </p>
                </button>
              </div>

              {preset === 'custom' && preview && (
                <div className="p-4 rounded-2xl border border-[#E2E8E3] dark:border-[#1B3529] space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">
                      Pilih Modul yang Akan Direset ({customModules.length}/{preview.modules.length})
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setCustomModules(preview.modules.map((m) => m.key))}
                        className="text-[11px] underline text-[#0C3B2E] dark:text-[#86C390]"
                      >
                        Pilih Semua
                      </button>
                      <button
                        type="button"
                        onClick={() => setCustomModules([])}
                        className="text-[11px] underline text-[#5B6D62]"
                      >
                        Kosongkan
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-56 overflow-y-auto farmo-momentum-scroll pr-1">
                    {preview.modules.map((mod) => {
                      const checked = customModules.includes(mod.key);
                      return (
                        <label
                          key={mod.key}
                          className={`p-2.5 rounded-xl border flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                            checked
                              ? 'border-red-400 bg-red-50/50 dark:border-red-900 dark:bg-red-950/20'
                              : 'border-[#EBF0EC] dark:border-[#183025]'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                if (e.target.checked) {
                                  setCustomModules((prev) => Array.from(new Set([...prev, mod.key])));
                                } else {
                                  setCustomModules((prev) => prev.filter((k) => k !== mod.key));
                                }
                              }}
                              className="accent-red-700 shrink-0"
                            />
                            <span className="truncate font-medium">{mod.label}</span>
                          </div>
                          <span className="font-mono text-[11px] tabular-nums text-[#5B6D62] shrink-0">
                            {mod.recordCount}
                          </span>
                        </label>
                      );
                    })}
                  </div>

                  {selectedImpactWarnings.length > 0 && (
                    <div className="p-3 rounded-xl border border-[#BB8A52]/40 bg-[#BB8A52]/10 space-y-1.5 text-[11px] text-[#7D5726] dark:text-[#E5B880]">
                      <div className="font-semibold flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        <span>Analisis Dampak Relasi Lintas Modul</span>
                      </div>
                      <ul className="space-y-1">
                        {selectedImpactWarnings.map((w) => (
                          <li key={w.key}>
                            <strong>{w.label}:</strong> {w.warning}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {customModules.includes('tenant_config') && (
                    <label className="flex items-center gap-2 pt-2 border-t border-[#EBF0EC] dark:border-[#183025] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={restoreDefaultMasterData}
                        onChange={(e) => setRestoreDefaultMasterData(e.target.checked)}
                        className="w-4 h-4 accent-[#0C3B2E]"
                      />
                      <span>
                        Pulihkan otomatis Master Data standar (COA, Kumbung, Produk &amp; 9 Jenis Transaksi resmi) setelah mereset Master Data
                      </span>
                    </label>
                  )}
                </div>
              )}
            </div>

            {/* Step 3: Confirmation Gate */}
            <div className="pt-4 border-t border-[#EBF0EC] dark:border-[#183025] space-y-3">
              <div className="font-semibold text-sm text-[#0C3B2E] dark:text-[#EAF3ED]">
                3. Konfirmasi Frasa Keamanan &amp; Catatan Audit
              </div>

              {!isSuperAdmin ? (
                <div className="p-4 rounded-xl border border-[#BB8A52]/40 bg-[#BB8A52]/10 flex items-start gap-3">
                  <Lock className="w-4 h-4 text-[#BB8A52] shrink-0 mt-0.5" />
                  <div className="space-y-1 text-[#7D5726] dark:text-[#E5B880]">
                    <div className="font-semibold">
                      Eksekusi Reset Hanya untuk Tenant Super Admin
                    </div>
                    <p className="leading-relaxed">
                      Anda saat ini masuk sebagai role <strong>{role}</strong>. Eksekusi Reset Data dikunci ketat oleh server dan Firestore Rules hanya untuk Tenant Super Admin.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="p-3.5 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/20 text-red-800 dark:text-red-200 flex items-start gap-2.5">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <div className="leading-relaxed">
                      Tindakan ini akan menghapus <strong>{estimatedDeleteCount.toLocaleString('id-ID')} dokumen</strong> pada cakupan <strong>{presetLabel}</strong>. Ketik persis{' '}
                      <code className="px-1.5 py-0.5 rounded bg-white/80 dark:bg-black/30 font-mono font-bold">
                        {expectedPhrase}
                      </code>{' '}
                      dan sertakan alasan audit (min. 5 karakter) untuk membuka konfirmasi akhir.
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-medium mb-1">
                        Frasa Konfirmasi <span className="text-red-600">*</span>
                      </label>
                      <input
                        value={confirmPhrase}
                        onChange={(e) => setConfirmPhrase(e.target.value)}
                        placeholder={expectedPhrase}
                        className="w-full px-3.5 py-2.5 rounded-xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-medium mb-1">
                        Alasan Reset (Dicatat ke Riwayat Reset &amp; Audit Log) <span className="text-red-600">*</span>
                      </label>
                      <input
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                        maxLength={300}
                        placeholder="Contoh: Pembersihan data uji coba sebelum Go-Live periode baru"
                        className="w-full px-3.5 py-2.5 rounded-xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <div className="text-[11px] text-[#5B6D62] dark:text-[#96AEA0]">
                      {!backupReady
                        ? 'Langkah 1 wajib: Buat atau pilih Backup Pengaman Terverifikasi terlebih dahulu.'
                        : !phraseMatches
                          ? `Ketik persis "${expectedPhrase}" untuk membuka tombol eksekusi.`
                          : !reasonValid
                            ? 'Alasan reset wajib minimal 5 karakter.'
                            : 'Seluruh protokol pengaman terpenuhi. Siap menuju tinjauan akhir.'}
                    </div>
                    <MotionButton
                      type="button"
                      disabled={!canProceedToConfirm}
                      onClick={() => setConfirmModalOpen(true)}
                      className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-red-700 text-white font-semibold hover:bg-red-800 disabled:opacity-40"
                    >
                      <Trash2 className="w-4 h-4" />
                      <span>
                        {executing ? 'Menjalankan Reset Data...' : 'Tinjau & Jalankan Reset Data'}
                      </span>
                    </MotionButton>
                  </div>
                </div>
              )}
            </div>
          </div>
        </PanelCard>
      </div>

      {/* Double Confirmation Modal */}
      <ModalDialog
        open={confirmModalOpen}
        title="Konfirmasi Akhir Reset Data Menyeluruh"
        subtitle={`${tenant.name} · ${presetLabel}`}
        onClose={() => setConfirmModalOpen(false)}
      >
        <div className="space-y-4 text-xs">
          <div className="p-3.5 rounded-xl border border-red-300 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-red-800 dark:text-red-200 space-y-1.5">
            <div className="font-semibold flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>Konfirmasi Penghapusan Permanen (Dengan Verifikasi Pasca-Hapus)</span>
            </div>
            <p className="leading-relaxed">
              Sebanyak <strong>{estimatedDeleteCount.toLocaleString('id-ID')} dokumen</strong> akan dihapus dari database tenant <strong>{tenant.name}</strong>. Server akan memverifikasi penghapusan, mencatat job permanen di Riwayat Reset &amp; Audit Log, dan menjaga akun serta seluruh arsip backup tetap utuh.
              {willReseedDefaults &&
                ' Master Data standar (COA, Kumbung, Produk & 9 Jenis Transaksi resmi) akan dipulihkan otomatis setelah penghapusan selesai.'}
            </p>
          </div>

          <div className="p-3 rounded-xl bg-[#F8FAF8] dark:bg-[#0A1913] border border-[#E2E8E3] dark:border-[#1B3529] space-y-1.5">
            <div>
              <span className="text-[#5B6D62]">Cakupan Reset:</span>{' '}
              <strong className="text-[#0C3B2E] dark:text-[#EAF3ED]">{presetLabel}</strong>
            </div>
            <div>
              <span className="text-[#5B6D62]">Safety Backup Terverifikasi:</span>{' '}
              <strong className="font-mono text-[#16794B]">{activeSafetyBackupId}</strong>
            </div>
            <div>
              <span className="text-[#5B6D62]">Alasan Audit:</span>{' '}
              <strong className="text-[#0C3B2E] dark:text-[#EAF3ED]">{reason.trim()}</strong>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setConfirmModalOpen(false)}
              className="px-4 py-2 rounded-xl border border-[#D4DFD7] dark:border-[#244435] font-medium"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={executing}
              onClick={() => void handleExecuteReset()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-red-700 text-white font-semibold hover:bg-red-800 disabled:opacity-50"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{executing ? 'Memproses...' : 'Ya, Jalankan Reset Sekarang'}</span>
            </button>
          </div>
        </div>
      </ModalDialog>
    </div>
  );
}
