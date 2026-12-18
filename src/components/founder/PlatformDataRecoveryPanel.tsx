import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  FileArchive,
  FileJson,
  HardDrive,
  History,
  Lock,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import { PanelCard } from '../ui/Primitives';
import { SearchableDropdown } from '../shared/SearchableDropdown';
import {
  executePlatformReset,
  exportFullPlatformBackup,
  fetchPlatformResetPreview,
  formatBytes,
  loadPlatformRecoveryHistory,
  type PlatformResetExecuteResult,
  type PlatformResetPreviewResult,
} from '../../services/backupService';
import type { PlatformBackupRecord, PlatformResetJobRecord } from '../../types/farmo';

interface PlatformDataRecoveryPanelProps {
  isFounder: boolean;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
  onRefreshPlatform: () => Promise<void>;
}

const PLATFORM_RESET_PHRASE = 'RESET PLATFORM FARMO HUB';

function formatDateTimeId(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('id-ID', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

export function PlatformDataRecoveryPanel({
  isFounder,
  onNotify,
  onRefreshPlatform,
}: PlatformDataRecoveryPanelProps) {
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [platformBackups, setPlatformBackups] = useState<PlatformBackupRecord[]>([]);
  const [platformResetJobs, setPlatformResetJobs] = useState<PlatformResetJobRecord[]>([]);

  // Full Platform Backup state
  const [exportingFormat, setExportingFormat] = useState<'zip' | 'json' | null>(null);
  const [exportingSafety, setExportingSafety] = useState(false);

  // Platform Reset state
  const [preview, setPreview] = useState<PlatformResetPreviewResult | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [scope, setScope] = useState<
    'all_tenants_operational' | 'selected_tenants_operational' | 'selected_tenants_factory'
  >('selected_tenants_operational');
  const [selectedTenantIds, setSelectedTenantIds] = useState<string[]>([]);
  const [restoreDefaultMasterData, setRestoreDefaultMasterData] = useState(true);
  const [safetyBackupId, setSafetyBackupId] = useState('');
  const [confirmPhrase, setConfirmPhrase] = useState('');
  const [reason, setReason] = useState('');
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [executingReset, setExecutingReset] = useState(false);
  const [lastResetResult, setLastResetResult] = useState<PlatformResetExecuteResult | null>(null);

  const loadHistory = useCallback(async () => {
    setLoadingHistory(true);
    try {
      const data = await loadPlatformRecoveryHistory();
      setPlatformBackups(data.platformBackups);
      setPlatformResetJobs(data.platformResetJobs);
      const firstVerified = data.platformBackups.find((b) => b.status === 'verified');
      if (firstVerified && !safetyBackupId) {
        setSafetyBackupId(firstVerified.backupId || firstVerified.id);
      }
    } catch {
      // Non-fatal; rules restrict non-founders
    } finally {
      setLoadingHistory(false);
    }
  }, [safetyBackupId]);

  const loadPreview = useCallback(async () => {
    if (!isFounder) return;
    setLoadingPreview(true);
    try {
      const res = await fetchPlatformResetPreview();
      setPreview(res);
      if (res.verifiedPlatformBackups.length > 0 && !safetyBackupId) {
        setSafetyBackupId(res.verifiedPlatformBackups[0].backupId);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal memindai status platform.', 'error');
    } finally {
      setLoadingPreview(false);
    }
  }, [isFounder, onNotify, safetyBackupId]);

  useEffect(() => {
    if (isFounder) {
      void loadHistory();
      void loadPreview();
    } else {
      setLoadingHistory(false);
    }
  }, [isFounder]);

  const verifiedBackups = useMemo(() => {
    const map = new Map<
      string,
      { backupId: string; fileName: string; completedAt: string; totalDocuments: number; checksumSha256: string }
    >();
    for (const b of preview?.verifiedPlatformBackups || []) {
      map.set(b.backupId, b);
    }
    for (const b of platformBackups) {
      if (b.status === 'verified') {
        const key = b.backupId || b.id;
        if (!map.has(key)) {
          map.set(key, {
            backupId: key,
            fileName: b.fileName,
            completedAt: b.completedAt || b.startedAt || '',
            totalDocuments: b.totalDocuments || 0,
            checksumSha256: b.checksumSha256 || '',
          });
        }
      }
    }
    return Array.from(map.values()).sort((a, b) => (b.completedAt || '').localeCompare(a.completedAt || ''));
  }, [preview, platformBackups]);

  const selectedSafetyBackup = useMemo(
    () => verifiedBackups.find((b) => b.backupId === safetyBackupId) || null,
    [verifiedBackups, safetyBackupId]
  );

  const handleExportFullPlatform = async (format: 'zip' | 'json') => {
    setExportingFormat(format);
    try {
      const res = await exportFullPlatformBackup(format, 'full_platform');
      onNotify(
        `Full Platform Backup berhasil diunduh (${res.fileName} · ${formatBytes(res.sizeBytes)}) dan tercatat pada riwayat platform.`,
        'success'
      );
      await loadHistory();
      await loadPreview();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal membuat Full Platform Backup.', 'error');
    } finally {
      setExportingFormat(null);
    }
  };

  const handleCreatePrePlatformResetBackup = async () => {
    setExportingSafety(true);
    try {
      const res = await exportFullPlatformBackup('zip', 'pre_platform_reset');
      onNotify(
        `Safety Backup Pra-Reset Platform berhasil dibuat & diunduh (${res.fileName} · ${formatBytes(res.sizeBytes)}).`,
        'success'
      );
      const updated = await loadPlatformRecoveryHistory();
      setPlatformBackups(updated.platformBackups);
      setPlatformResetJobs(updated.platformResetJobs);
      const latestVerified = updated.platformBackups.find((b) => b.status === 'verified');
      if (latestVerified) {
        setSafetyBackupId(latestVerified.backupId || latestVerified.id);
      }
      await loadPreview();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal membuat Safety Backup Pra-Reset Platform.', 'error');
    } finally {
      setExportingSafety(false);
    }
  };

  const toggleTenantSelection = (tenantId: string) => {
    setSelectedTenantIds((prev) =>
      prev.includes(tenantId) ? prev.filter((id) => id !== tenantId) : [...prev, tenantId]
    );
  };

  const targetCountSummary = useMemo(() => {
    if (!preview) return { tenantCount: 0, docCount: 0 };
    if (scope === 'all_tenants_operational') {
      return {
        tenantCount: preview.tenants.length,
        docCount: preview.totalOperationalDocuments,
      };
    }
    const chosen = preview.tenants.filter((t) => selectedTenantIds.includes(t.tenantId));
    return {
      tenantCount: chosen.length,
      docCount: chosen.reduce(
        (sum, t) =>
          sum +
          (scope === 'selected_tenants_factory' ? t.totalResettableDocuments : t.operationalDocuments),
        0
      ),
    };
  }, [preview, scope, selectedTenantIds]);

  const phraseMatches = confirmPhrase.trim().toUpperCase() === PLATFORM_RESET_PHRASE;
  const reasonValid = reason.trim().length >= 5;
  const targetsValid = scope === 'all_tenants_operational' || selectedTenantIds.length > 0;
  const canOpenConfirm = Boolean(
    isFounder && safetyBackupId && selectedSafetyBackup && phraseMatches && reasonValid && targetsValid && !executingReset
  );

  const handleExecutePlatformReset = async () => {
    if (!canOpenConfirm) return;
    setExecutingReset(true);
    try {
      const result = await executePlatformReset({
        scope,
        targetTenantIds: scope === 'all_tenants_operational' ? [] : selectedTenantIds,
        safetyBackupId,
        confirmPhrase: confirmPhrase.trim(),
        reason: reason.trim(),
        restoreDefaultMasterData,
      });
      setLastResetResult(result);
      setShowConfirmModal(false);
      setConfirmPhrase('');
      setReason('');
      onNotify(
        `Reset Platform selesai (${result.operationId}): ${result.deletedDocumentsTotal.toLocaleString('id-ID')} dokumen pada ${result.deletedTenantsCount} tenant telah dibersihkan.`,
        'success'
      );
      await Promise.all([loadHistory(), loadPreview(), onRefreshPlatform()]);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Eksekusi Reset Platform gagal.', 'error');
    } finally {
      setExecutingReset(false);
    }
  };

  if (!isFounder) {
    return (
      <PanelCard
        title="Full Platform Backup & Platform Reset (Khusus Founder)"
        subtitle="Akses pencadangan lintas-tenant dan pengaturan ulang platform dibatasi secara ketat hanya untuk Super Admin Platform (Founder)"
      >
        <div className="flex items-start gap-3 p-4 rounded-2xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 text-xs text-amber-900 dark:text-amber-200">
          <Lock className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            Peran Anda saat ini tidak memiliki otorisasi untuk mengekspor Full Platform Backup atau menjalankan Reset Platform. Anda tetap dapat memantau telemetri kesehatan backup tenant di bawah ini tanpa mengakses isi data privat tenant.
          </div>
        </div>
      </PanelCard>
    );
  }

  return (
    <div className="space-y-6">
      {/* FULL PLATFORM BACKUP */}
      <PanelCard
        title="Full Platform Backup (Super Admin Platform)"
        subtitle="Ekspor seluruh data platform (tenants, memberships, paket, pengaturan, serta seluruh subkoleksi tenant) dalam arsip terenkripsi AES-256-GCM atau JSON terverifikasi SHA-256"
        action={
          <button
            type="button"
            onClick={() => {
              void loadHistory();
              void loadPreview();
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#D4DFD7] dark:border-[#244435] text-xs font-medium hover:bg-[#F1F6F2] dark:hover:bg-[#142D22] transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingHistory || loadingPreview ? 'animate-spin' : ''}`} />
            Segarkan
          </button>
        }
      >
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-5">
          <div className="rounded-2xl border border-[#DCE5DF] dark:border-[#1E3B2E] bg-[#F8FAF9] dark:bg-[#0B2018] p-4">
            <div className="flex items-center gap-2 text-xs text-[#5B6D62] dark:text-[#96AEA0] mb-1">
              <Database className="w-3.5 h-3.5 text-[#0C3B2E] dark:text-[#86C390]" />
              Total Tenant Terpindai
            </div>
            <div className="text-xl font-bold font-mono text-[#0C3B2E] dark:text-[#EAF3ED]">
              {preview ? preview.totalTenants : '—'}
            </div>
            <div className="text-[11px] text-[#5B6D62] mt-0.5">
              {preview
                ? `${preview.totalResettableDocuments.toLocaleString('id-ID')} dokumen operasional & master`
                : 'Memindai koleksi platform...'}
            </div>
          </div>

          <div className="rounded-2xl border border-[#DCE5DF] dark:border-[#1E3B2E] bg-[#F8FAF9] dark:bg-[#0B2018] p-4">
            <div className="flex items-center gap-2 text-xs text-[#5B6D62] dark:text-[#96AEA0] mb-1">
              <HardDrive className="w-3.5 h-3.5 text-[#0C3B2E] dark:text-[#86C390]" />
              Riwayat Full Platform Backup
            </div>
            <div className="text-xl font-bold font-mono text-[#0C3B2E] dark:text-[#EAF3ED]">
              {verifiedBackups.length}
            </div>
            <div className="text-[11px] text-[#5B6D62] mt-0.5">
              {verifiedBackups[0]
                ? `Terakhir: ${formatDateTimeId(verifiedBackups[0].completedAt)}`
                : 'Belum ada full platform backup terverifikasi'}
            </div>
          </div>

          <div className="rounded-2xl border border-[#DCE5DF] dark:border-[#1E3B2E] bg-[#F8FAF9] dark:bg-[#0B2018] p-4">
            <div className="flex items-center gap-2 text-xs text-[#5B6D62] dark:text-[#96AEA0] mb-1">
              <History className="w-3.5 h-3.5 text-[#0C3B2E] dark:text-[#86C390]" />
              Eksekusi Platform Reset
            </div>
            <div className="text-xl font-bold font-mono text-[#0C3B2E] dark:text-[#EAF3ED]">
              {platformResetJobs.length}
            </div>
            <div className="text-[11px] text-[#5B6D62] mt-0.5">
              {platformResetJobs[0]
                ? `Terakhir: ${formatDateTimeId(platformResetJobs[0].completedAt || platformResetJobs[0].startedAt)}`
                : 'Belum ada aktivitas reset platform'}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={exportingFormat !== null}
            onClick={() => void handleExportFullPlatform('zip')}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#0C3B2E] hover:bg-[#092C22] text-white text-xs font-semibold shadow-sm transition-colors disabled:opacity-50"
          >
            <FileArchive className="w-4 h-4" />
            {exportingFormat === 'zip'
              ? 'Membuat Full Platform ZIP Terenkripsi...'
              : 'Unduh Full Platform Backup (.ZIP Terenkripsi)'}
          </button>

          <button
            type="button"
            disabled={exportingFormat !== null}
            onClick={() => void handleExportFullPlatform('json')}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-[#0C3B2E] dark:border-[#6D9773] text-[#0C3B2E] dark:text-[#C5E4CC] hover:bg-[#EDF5EF] dark:hover:bg-[#143024] text-xs font-semibold transition-colors disabled:opacity-50"
          >
            <FileJson className="w-4 h-4" />
            {exportingFormat === 'json'
              ? 'Mengekspor Full Platform JSON...'
              : 'Unduh Full Platform Snapshot (.JSON)'}
          </button>
        </div>

        {/* Riwayat Full Platform Backup */}
        <div className="mt-6">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-[#5B6D62] mb-2.5">
            Riwayat Full Platform Backup (Immutable)
          </h4>
          {platformBackups.length === 0 ? (
            <p className="text-xs text-[#5B6D62] py-4 border border-dashed border-[#D4DFD7] dark:border-[#244435] rounded-2xl text-center">
              Belum ada Full Platform Backup tercatat. Jalankan backup di atas untuk menyimpan arsip lengkap lintas-tenant.
            </p>
          ) : (
            <div className="overflow-x-auto rounded-2xl border border-[#EBF0EC] dark:border-[#183025]">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="bg-[#F8FAF9] dark:bg-[#0D231B] border-b border-[#EBF0EC] dark:border-[#183025] text-[#5B6D62]">
                    <th className="py-2.5 px-3">Backup ID & File</th>
                    <th className="py-2.5 px-3">Jenis</th>
                    <th className="py-2.5 px-3">Waktu</th>
                    <th className="py-2.5 px-3 text-right">Tenant / Koleksi / Dok</th>
                    <th className="py-2.5 px-3 text-right">Ukuran</th>
                    <th className="py-2.5 px-3">Checksum SHA-256</th>
                    <th className="py-2.5 px-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EBF0EC] dark:divide-[#183025]">
                  {platformBackups.map((b) => (
                    <tr key={b.id}>
                      <td className="py-2.5 px-3">
                        <div className="font-mono font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">
                          {b.backupId || b.id}
                        </div>
                        <div className="text-[11px] text-[#5B6D62] truncate max-w-[240px]">{b.fileName}</div>
                      </td>
                      <td className="py-2.5 px-3">
                        <span className="inline-flex px-2 py-0.5 rounded-md text-[10px] font-semibold uppercase bg-[#EDF5EF] dark:bg-[#143024] text-[#0C3B2E] dark:text-[#86C390]">
                          {b.backupType === 'pre_platform_reset' ? 'Pre-Reset' : 'Full Platform'}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap tabular-nums">
                        {formatDateTimeId(b.completedAt || b.startedAt)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {b.totalTenants} / {b.totalCollections} / {(b.totalDocuments || 0).toLocaleString('id-ID')}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {formatBytes(b.fileSizeBytes || 0)}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[11px] text-[#5B6D62]">
                        {b.checksumSha256 ? `${b.checksumSha256.slice(0, 14)}…` : '—'}
                      </td>
                      <td className="py-2.5 px-3">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold uppercase bg-emerald-50 dark:bg-emerald-950/50 text-[#0C3B2E] dark:text-[#86C390]">
                          <CheckCircle2 className="w-3 h-3" />
                          {b.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </PanelCard>

      {/* PLATFORM RESET (FOUNDER ONLY — NEVER IN TENANT MENU) */}
      <PanelCard
        title="Reset Platform (Protokol Keamanan Ketat — Khusus Founder)"
        subtitle="Mengatur ulang data operasional atau factory lintas-tenant dengan proteksi wajib Full Platform Safety Backup, verifikasi server, dan pelindungan akun Founder & Audit Log"
      >
        <div className="space-y-5">
          {/* Protected Items Banner */}
          <div className="rounded-2xl border border-emerald-200 dark:border-emerald-900/50 bg-emerald-50/60 dark:bg-emerald-950/25 p-4 text-xs">
            <div className="flex items-center gap-2 font-semibold text-[#0C3B2E] dark:text-[#86C390] mb-1.5">
              <ShieldCheck className="w-4 h-4" />
              Entitas Platform Yang Selalu Dilindungi (Tidak Pernah Dihapus)
            </div>
            <ul className="list-disc pl-5 space-y-0.5 text-[#375144] dark:text-[#B4CEBD]">
              {(
                preview?.protectedItems || [
                  'Akun Primary Founder (tiramofarm@gmail.com) & seluruh pengguna platform',
                  'Rekam jejak platform_audit_logs, platform_backup_history & platform_reset_jobs (immutable)',
                  'Registri tenant, keanggotaan tim (tenant_memberships), paket langganan & pengaturan platform',
                ]
              ).map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>

          {lastResetResult && (
            <div className="rounded-2xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 p-4 text-xs space-y-1">
              <div className="flex items-center gap-2 font-semibold text-emerald-900 dark:text-emerald-200">
                <CheckCircle2 className="w-4 h-4" />
                Eksekusi Reset Platform Berhasil ({lastResetResult.operationId})
              </div>
              <div className="text-emerald-800 dark:text-emerald-300">
                {lastResetResult.deletedDocumentsTotal.toLocaleString('id-ID')} dokumen dibersihkan dari{' '}
                {lastResetResult.deletedTenantsCount} tenant · Safety Backup ID:{' '}
                <span className="font-mono font-semibold">{lastResetResult.safetyBackupId}</span>
              </div>
            </div>
          )}

          {/* STEP 1: MANDATORY SAFETY BACKUP */}
          <div className="rounded-2xl border border-[#DCE5DF] dark:border-[#1E3B2E] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-xs font-bold text-[#0C3B2E] dark:text-[#EAF3ED]">
                  Langkah 1 — Safety Backup Full Platform Wajib (Terverifikasi Server)
                </div>
                <div className="text-[11px] text-[#5B6D62] dark:text-[#96AEA0]">
                  Server menolak Reset Platform jika tidak ada arsip Full Platform Backup berstatus verified.
                </div>
              </div>
              <button
                type="button"
                disabled={exportingSafety}
                onClick={() => void handleCreatePrePlatformResetBackup()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0C3B2E] hover:bg-[#092C22] text-white text-xs font-semibold disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" />
                {exportingSafety
                  ? 'Membuat & Mengunduh Safety Backup...'
                  : 'Buat Safety Backup Pra-Reset Platform'}
              </button>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-[#5B6D62] mb-1">
                Pilih Full Platform Backup Terverifikasi sebagai Titik Pemulihan *
              </label>
              <SearchableDropdown
                value={safetyBackupId}
                onChange={setSafetyBackupId}
                options={verifiedBackups.map((b) => ({
                  value: b.backupId,
                  label: `${b.backupId} · ${b.totalDocuments.toLocaleString('id-ID')} dok · ${formatDateTimeId(b.completedAt)}`,
                }))}
                placeholder="Belum ada Full Platform Backup — buat di atas terlebih dahulu"
                searchPlaceholder="Cari Backup ID..."
                ariaLabel="Safety Backup Platform"
              />
            </div>
          </div>

          {/* STEP 2: SCOPE & TARGET TENANTS */}
          <div className="rounded-2xl border border-[#DCE5DF] dark:border-[#1E3B2E] p-4 space-y-4">
            <div className="text-xs font-bold text-[#0C3B2E] dark:text-[#EAF3ED]">
              Langkah 2 — Pilih Cakupan & Target Tenant
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
              {(
                [
                  {
                    id: 'selected_tenants_operational',
                    title: 'Tenant Terpilih — Operasional',
                    desc: 'Hapus transaksi, jurnal, produksi, penjualan, stok, payroll pada tenant terpilih. Master data tetap aman.',
                  },
                  {
                    id: 'selected_tenants_factory',
                    title: 'Tenant Terpilih — Factory Reset',
                    desc: 'Hapus seluruh data operasional & master data pada tenant terpilih (opsional re-seed Master Data standar).',
                  },
                  {
                    id: 'all_tenants_operational',
                    title: 'Seluruh Tenant — Operasional',
                    desc: 'Bersihkan data operasional seluruh tenant di platform secara serentak. Master data & akun tetap aman.',
                  },
                ] as const
              ).map((opt) => {
                const active = scope === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setScope(opt.id)}
                    className={`text-left p-3.5 rounded-2xl border transition-all ${
                      active
                        ? 'border-red-500 bg-red-50/70 dark:bg-red-950/30 dark:border-red-700'
                        : 'border-[#D4DFD7] dark:border-[#244435] hover:border-[#0C3B2E]'
                    }`}
                  >
                    <div className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED] mb-1">{opt.title}</div>
                    <div className="text-[11px] text-[#5B6D62] dark:text-[#96AEA0] leading-relaxed">{opt.desc}</div>
                  </button>
                );
              })}
            </div>

            {scope !== 'all_tenants_operational' && preview && (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-[#0C3B2E] dark:text-[#EAF3ED]">
                    Pilih Tenant Target ({selectedTenantIds.length} dipilih)
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setSelectedTenantIds(preview.tenants.map((t) => t.tenantId))}
                      className="text-[11px] underline text-[#0C3B2E] dark:text-[#86C390]"
                    >
                      Pilih Semua
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedTenantIds([])}
                      className="text-[11px] underline text-[#5B6D62]"
                    >
                      Bersihkan
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-56 overflow-y-auto pr-1">
                  {preview.tenants.map((t) => {
                    const checked = selectedTenantIds.includes(t.tenantId);
                    const docsToDelete =
                      scope === 'selected_tenants_factory'
                        ? t.totalResettableDocuments
                        : t.operationalDocuments;
                    return (
                      <label
                        key={t.tenantId}
                        className={`flex items-start gap-2.5 p-3 rounded-xl border text-xs cursor-pointer transition-colors ${
                          checked
                            ? 'border-red-400 bg-red-50/60 dark:bg-red-950/25 dark:border-red-800'
                            : 'border-[#E1EAE4] dark:border-[#1E3B2E] hover:bg-[#F8FAF9] dark:hover:bg-[#0D231B]'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleTenantSelection(t.tenantId)}
                          className="mt-0.5 rounded accent-red-600"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED] truncate">{t.name}</div>
                          <div className="text-[11px] text-[#5B6D62] truncate">
                            <span className="font-mono">{t.tenantId}</span> · {docsToDelete.toLocaleString('id-ID')} dok
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            {scope === 'selected_tenants_factory' && (
              <label className="flex items-center gap-2.5 text-xs cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={restoreDefaultMasterData}
                  onChange={(e) => setRestoreDefaultMasterData(e.target.checked)}
                  className="rounded accent-[#0C3B2E]"
                />
                <span>
                  Otomatis isi ulang <strong>Master Data standar FARMO HUB</strong> (9 Jenis Transaksi & akun COA dasar) setelah Factory Reset
                </span>
              </label>
            )}
          </div>

          {/* STEP 3: CONFIRMATION & EXECUTE */}
          <div className="rounded-2xl border border-red-200 dark:border-red-900/60 bg-red-50/40 dark:bg-red-950/20 p-4 space-y-3 text-xs">
            <div className="flex items-center gap-2 font-bold text-red-800 dark:text-red-300">
              <ShieldAlert className="w-4 h-4" />
              Langkah 3 — Otorisasi & Frasa Konfirmasi Ganda
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block font-medium mb-1">
                  Ketik frasa persis: <code className="font-mono font-bold text-red-700 dark:text-red-300">{PLATFORM_RESET_PHRASE}</code>
                </label>
                <input
                  value={confirmPhrase}
                  onChange={(e) => setConfirmPhrase(e.target.value)}
                  placeholder={PLATFORM_RESET_PHRASE}
                  className="w-full px-3 py-2 rounded-xl border border-red-300 dark:border-red-800 bg-white dark:bg-[#081A14] font-mono text-xs"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Alasan Audit (min. 5 karakter) *</label>
                <input
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Contoh: Pembersihan data uji coba sebelum peluncuran produksi"
                  className="w-full px-3 py-2 rounded-xl border border-[#D4DFD7] dark:border-[#244435] bg-white dark:bg-[#081A14] text-xs"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <div className="text-[11px] text-[#5B6D62] dark:text-[#96AEA0]">
                Ringkasan dampak:{' '}
                <strong className="text-red-700 dark:text-red-300">
                  {targetCountSummary.tenantCount} tenant · {targetCountSummary.docCount.toLocaleString('id-ID')} dokumen
                </strong>
              </div>
              <button
                type="button"
                disabled={!canOpenConfirm}
                onClick={() => setShowConfirmModal(true)}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white font-semibold transition-colors disabled:opacity-40"
              >
                <RotateCcw className="w-4 h-4" />
                Tinjau & Eksekusi Reset Platform
              </button>
            </div>
          </div>

          {/* RIWAYAT PLATFORM RESET */}
          <div className="pt-2">
            <h4 className="text-xs font-semibold uppercase tracking-wide text-[#5B6D62] mb-2.5">
              Riwayat Platform Reset (Immutable Audit Trail)
            </h4>
            {platformResetJobs.length === 0 ? (
              <p className="text-xs text-[#5B6D62] py-4 border border-dashed border-[#D4DFD7] dark:border-[#244435] rounded-2xl text-center">
                Belum ada riwayat eksekusi Platform Reset.
              </p>
            ) : (
              <div className="overflow-x-auto rounded-2xl border border-[#EBF0EC] dark:border-[#183025]">
                <table className="w-full text-xs text-left">
                  <thead>
                    <tr className="bg-[#F8FAF9] dark:bg-[#0D231B] border-b border-[#EBF0EC] dark:border-[#183025] text-[#5B6D62]">
                      <th className="py-2.5 px-3">Operation ID</th>
                      <th className="py-2.5 px-3">Waktu</th>
                      <th className="py-2.5 px-3">Cakupan</th>
                      <th className="py-2.5 px-3">Safety Backup ID</th>
                      <th className="py-2.5 px-3 text-right">Tenant / Dok Dihapus</th>
                      <th className="py-2.5 px-3">Alasan</th>
                      <th className="py-2.5 px-3">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EBF0EC] dark:divide-[#183025]">
                    {platformResetJobs.map((job) => (
                      <tr key={job.id}>
                        <td className="py-2.5 px-3 font-mono font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">
                          {job.operationId || job.id}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap tabular-nums">
                          {formatDateTimeId(job.completedAt || job.startedAt)}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px]">{job.scope}</td>
                        <td className="py-2.5 px-3 font-mono text-[11px] text-[#5B6D62]">
                          {job.safetyBackupId}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          {job.deletedTenantsCount} / {(job.deletedDocumentsTotal || 0).toLocaleString('id-ID')}
                        </td>
                        <td className="py-2.5 px-3 max-w-[220px] truncate">{job.reason}</td>
                        <td className="py-2.5 px-3">
                          <span className="inline-flex px-2 py-0.5 rounded-md text-[10px] font-semibold uppercase bg-emerald-50 dark:bg-emerald-950/50 text-[#0C3B2E] dark:text-[#86C390]">
                            {job.status}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </PanelCard>

      {/* FINAL DOUBLE-CONFIRMATION MODAL */}
      {showConfirmModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-[#0D211A] border border-red-200 dark:border-red-900/60 shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-[#EBF0EC] dark:border-[#183025] bg-red-50/70 dark:bg-red-950/30">
              <div className="flex items-center gap-2 text-sm font-bold text-red-800 dark:text-red-200">
                <AlertTriangle className="w-4 h-4" />
                Konfirmasi Akhir Reset Platform
              </div>
              <button
                type="button"
                disabled={executingReset}
                onClick={() => setShowConfirmModal(false)}
                className="p-1 rounded-lg hover:bg-black/5 dark:hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <p className="text-[#375144] dark:text-[#C5D8CD] leading-relaxed">
                Anda akan mengeksekusi <strong>Reset Platform</strong> pada{' '}
                <strong className="text-red-700 dark:text-red-300">
                  {targetCountSummary.tenantCount} tenant ({targetCountSummary.docCount.toLocaleString('id-ID')} dokumen)
                </strong>
                . Operasi ini tidak dapat dibatalkan secara otomatis dan hanya bisa dipulihkan melalui arsip backup.
              </p>
              <div className="rounded-xl bg-[#F8FAF9] dark:bg-[#091A14] border border-[#DCE5DF] dark:border-[#1E3B2E] p-3 space-y-1">
                <div>
                  <span className="text-[#5B6D62]">Cakupan:</span>{' '}
                  <strong className="font-mono">{scope}</strong>
                </div>
                <div>
                  <span className="text-[#5B6D62]">Safety Backup Terverifikasi:</span>{' '}
                  <strong className="font-mono">{safetyBackupId}</strong>
                </div>
                <div>
                  <span className="text-[#5B6D62]">Alasan Audit:</span> <strong>{reason}</strong>
                </div>
              </div>
              <div className="flex items-center justify-end gap-2 pt-3">
                <button
                  type="button"
                  disabled={executingReset}
                  onClick={() => setShowConfirmModal(false)}
                  className="px-4 py-2 rounded-xl border border-[#D4DFD7] dark:border-[#244435] font-medium"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={executingReset}
                  onClick={() => void handleExecutePlatformReset()}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white font-semibold disabled:opacity-50"
                >
                  <RotateCcw className={`w-3.5 h-3.5 ${executingReset ? 'animate-spin' : ''}`} />
                  {executingReset ? 'Menjalankan Reset Platform...' : 'Ya, Eksekusi Reset Platform'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
