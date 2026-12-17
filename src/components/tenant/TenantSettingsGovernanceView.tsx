import React, { useEffect, useState } from 'react';
import { collection, doc, getDocs, limit, query, serverTimestamp, setDoc, Timestamp, where } from 'firebase/firestore';
import { CheckCircle2, CreditCard, Download, FileSpreadsheet, ImagePlus, LifeBuoy, RotateCcw, ShieldCheck, Sparkles, Trash2, Upload } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../firebase';
import { createTenantDoc, resetTenantOperationalData } from '../../services/tenantDataService';
import { logTenantAudit } from '../../services/bootstrapService';
import { parseImportWorkbookPreview, type WorkbookPreviewRow } from '../../services/reportExportService';
import { resizeLogoImageFile, saveTenantLogoUrl } from '../../services/tenantBrandingService';
import { formatIdr, generateDocId } from '../../lib/formatters';
import type { MotionPreference } from '../../config/motion';
import { useMotionSettings } from '../../context/MotionContext';
import type {
  AuditLogRecord,
  BackupConnectionRecord,
  BackupHistoryRecord,
  BackupScheduleRecord,
  InvestorRecord,
  ProductionRecord,
  SubscriptionPlan,
  Tenant,
  TenantMembership,
  TenantRole,
  TransactionRecord,
} from '../../types/farmo';
import { PanelCard } from '../ui/Primitives';
import { BrandLogo } from '../branding/BrandLogo';
import { TenantLogo } from '../branding/TenantLogo';
import { BackupRestoreView } from './BackupRestoreView';
import { SearchableDropdown } from '../shared/SearchableDropdown';

interface Props {
  tenant: Tenant;
  tenantLogoUrl?: string | null;
  uid: string;
  userEmail: string;
  role: TenantRole;
  initialSubTab?: SubTab;
  onSubTabChange?: (sub: SubTab) => void;
  plans: SubscriptionPlan[];
  transactions: TransactionRecord[];
  production: ProductionRecord[];
  investors: InvestorRecord[];
  auditLogs: AuditLogRecord[];
  onRefresh: () => Promise<void>;
  onTenantLogoChanged: (url: string | null) => void;
  onBackupStateUpdated?: (summary: {
    connection: BackupConnectionRecord | null;
    schedule: BackupScheduleRecord | null;
    history: BackupHistoryRecord[];
  }) => void;
  onExportExcel: () => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

type SubTab =
  | 'import_export'
  | 'backup_restore'
  | 'branding'
  | 'motion_prefs'
  | 'team'
  | 'subscription'
  | 'support'
  | 'audit_reset';

export function TenantSettingsGovernanceView({
  tenant,
  tenantLogoUrl,
  uid,
  userEmail,
  role,
  initialSubTab,
  onSubTabChange,
  plans,
  transactions,
  production,
  investors,
  auditLogs,
  onRefresh,
  onTenantLogoChanged,
  onBackupStateUpdated,
  onExportExcel,
  onNotify,
}: Props) {
  const { preference: motionPref, effectiveMode, prefersDeviceReduced, setPreference: setMotionPref, haptic } = useMotionSettings();
  const [subTab, setSubTab] = useState<SubTab>(initialSubTab || 'import_export');
  const [savingLogo, setSavingLogo] = useState(false);

  useEffect(() => {
    if (initialSubTab) {
      setSubTab(initialSubTab);
      if (initialSubTab === 'team' && !membersLoaded) {
        void loadMembers();
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialSubTab]);
  const isSuperAdmin = role === 'tenant_super_admin';
  const isTenantAdmin = role === 'tenant_super_admin' || role === 'admin';

  // Excel import preview state
  const [previewRows, setPreviewRows] = useState<WorkbookPreviewRow[]>([]);
  const [importing, setImporting] = useState(false);

  // Team invitation form
  const [invEmail, setInvEmail] = useState('');
  const [invRole, setInvRole] = useState<TenantRole>('pengelola');
  const [invInvestorId, setInvInvestorId] = useState('');
  const [members, setMembers] = useState<TenantMembership[]>([]);
  const [membersLoaded, setMembersLoaded] = useState(false);

  // Support ticket & support access grant
  const [tkSubject, setTkSubject] = useState('');
  const [tkDesc, setTkDesc] = useState('');
  const [tkPriority, setTkPriority] = useState<'low' | 'medium' | 'high' | 'urgent'>('medium');
  const [grantSupportUid, setGrantSupportUid] = useState('');
  const [grantReason, setGrantReason] = useState('');
  const [grantHours, setGrantHours] = useState('24');

  // Payment checkout form
  const [payMethod, setPayMethod] = useState<'va' | 'qris' | 'ewallet' | 'bank_transfer'>('qris');
  const [targetPlanId, setTargetPlanId] = useState(tenant.planId);

  // Reset confirmation
  const [resetPhrase, setResetPhrase] = useState('');
  const [resetReason, setResetReason] = useState('');
  const [backupDownloaded, setBackupDownloaded] = useState(false);

  const loadMembers = async () => {
    try {
      const q = isTenantAdmin
        ? query(collection(db, 'tenant_memberships'), where('tenantId', '==', tenant.tenantId), limit(50))
        : query(collection(db, 'tenant_memberships'), where('uid', '==', uid), limit(50));
      const snap = await getDocs(q);
      setMembers(
        snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<TenantMembership, 'id'>) }))
          .filter((m) => m.tenantId === tenant.tenantId)
      );
      setMembersLoaded(true);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'tenant_memberships');
    }
  };

  const handleUploadTenantLogo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !isTenantAdmin) return;
    setSavingLogo(true);
    try {
      const dataUrl = await resizeLogoImageFile(file);
      await saveTenantLogoUrl({
        tenantId: tenant.tenantId,
        tenantName: tenant.name,
        uid,
        userEmail,
        role,
        logoDataUrl: dataUrl,
      });
      onTenantLogoChanged(dataUrl);
      onNotify('Logo perusahaan tenant berhasil disimpan dan diterapkan ke invoice & laporan.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menyimpan logo perusahaan.', 'error');
    } finally {
      setSavingLogo(false);
      e.target.value = '';
    }
  };

  const handleClearTenantLogo = async () => {
    if (!isTenantAdmin) return;
    setSavingLogo(true);
    try {
      await saveTenantLogoUrl({
        tenantId: tenant.tenantId,
        tenantName: tenant.name,
        uid,
        userEmail,
        role,
        logoDataUrl: null,
      });
      onTenantLogoChanged(null);
      onNotify('Logo perusahaan dikembalikan ke monogram default.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menghapus logo perusahaan.', 'error');
    } finally {
      setSavingLogo(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const txKeys = new Set(transactions.map((t) => `${t.date}|${t.type}|${t.category}|${t.amount}`));
      const prodKeys = new Set(production.map((p) => `${p.date}|${p.kumbung}|${p.harvestKg}`));
      const rows = await parseImportWorkbookPreview(file, txKeys, prodKeys);
      setPreviewRows(rows);
      onNotify(`Ditemukan ${rows.length} baris untuk pratinjau validasi sebelum impor.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal membaca file Excel.', 'error');
    }
  };

  const handleCommitImport = async () => {
    const validRows = previewRows.filter((r) => r.valid && !r.duplicate && r.payload);
    if (validRows.length === 0) {
      onNotify('Tidak ada baris valid baru untuk diimpor.', 'error');
      return;
    }
    setImporting(true);
    try {
      for (const row of validRows) {
        if (row.sheet === 'INPUT TRANSAKSI' && row.payload) {
          await createTenantDoc(tenant.tenantId, 'transactions', uid, 'tx', row.payload);
        } else if (row.sheet === 'MONITOR PRODUKSI' && row.payload) {
          await createTenantDoc(tenant.tenantId, 'production_records', uid, 'prd', row.payload);
        }
      }
      await logTenantAudit({
        tenantId: tenant.tenantId,
        actorUid: uid,
        actorEmail: userEmail,
        role,
        module: 'Import Excel',
        action: 'COMMIT_WORKBOOK_IMPORT',
        beforeValue: '-',
        afterValue: `${validRows.length} baris valid diimpor`,
        reason: 'Validasi & duplicate check lulus',
      });
      setPreviewRows([]);
      onNotify(`${validRows.length} baris berhasil diimpor ke database tenant.`);
      await onRefresh();
    } finally {
      setImporting(false);
    }
  };

  const handleInviteMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!invEmail.trim()) return;
    await createTenantDoc(tenant.tenantId, 'invitations', uid, 'invite', {
      email: invEmail.trim().toLowerCase(),
      role: invRole,
      investorId: invRole === 'investor' ? invInvestorId : '',
      status: 'pending',
    });
    setInvEmail('');
    onNotify(`Undangan dikirim ke ${invEmail}.`);
  };

  const handleCreatePaymentInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    const plan = plans.find((p) => p.planId === targetPlanId) || plans[0];
    if (!plan) return;
    const payId = generateDocId('pay');
    const invNo = `SUB-${tenant.tenantId.slice(0, 5).toUpperCase()}-${Date.now().toString().slice(-5)}`;
    try {
      await setDoc(doc(db, 'platform_payments', payId), {
        tenantId: tenant.tenantId,
        planId: plan.planId,
        amount: tenant.billingCycle === 'annual' ? plan.annualPrice : plan.monthlyPrice,
        currency: 'IDR',
        method: payMethod,
        status: 'pending',
        invoiceNumber: invNo,
        externalRef: `PG-${payMethod.toUpperCase()}-PENDING`,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      onNotify(`Tagihan ${invNo} (${formatIdr(plan.monthlyPrice)}) berstatus PENDING. Status hanya lunas setelah webhook gateway terverifikasi.`);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `platform_payments/${payId}`);
    }
  };

  const handleCreateSupportTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tkSubject.trim()) return;
    const id = generateDocId('tkt');
    try {
      await setDoc(doc(db, 'support_tickets', id), {
        tenantId: tenant.tenantId,
        tenantName: tenant.name,
        requesterUid: uid,
        requesterEmail: userEmail,
        subject: tkSubject.trim(),
        category: 'Operasional / Teknis',
        priority: tkPriority,
        status: 'open',
        description: tkDesc.trim(),
        rating: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setTkSubject('');
      setTkDesc('');
      onNotify('Tiket dukungan dikirim ke tim Support FARMO HUB.');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `support_tickets/${id}`);
    }
  };

  const handleGrantSupportAccess = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!grantSupportUid.trim() || !grantReason.trim()) return;
    const hours = Math.min(72, Math.max(1, Number(grantHours || 24)));
    const expiresAt = Timestamp.fromMillis(Date.now() + hours * 3600_000);
    const grantId = `${tenant.tenantId}_${grantSupportUid.trim()}`;
    try {
      await setDoc(doc(db, 'support_grants', grantId), {
        tenantId: tenant.tenantId,
        supportUid: grantSupportUid.trim(),
        supportEmail: '',
        grantedByUid: uid,
        reason: grantReason.trim(),
        scope: 'read_only',
        expiresAt,
        active: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await logTenantAudit({
        tenantId: tenant.tenantId,
        actorUid: uid,
        actorEmail: userEmail,
        role,
        module: 'Privacy & Support',
        action: 'GRANT_TEMP_SUPPORT_ACCESS',
        beforeValue: 'no access',
        afterValue: `UID ${grantSupportUid.trim()} (${hours} jam, read_only)`,
        reason: grantReason.trim(),
      });
      setGrantSupportUid('');
      setGrantReason('');
      onNotify(`Izin akses dukungan sementara (${hours} jam) diberikan.`);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `support_grants/${grantId}`);
    }
  };

  const handleBackupDownload = () => {
    const backup = {
      exportedAt: new Date().toISOString(),
      tenant,
      transactions,
      production,
      investors,
    };
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `BACKUP_${tenant.tenantId}_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setBackupDownloaded(true);
    onNotify('Backup JSON tenant selesai diunduh.');
  };

  const handleResetOperationalData = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSuperAdmin) return;
    if (!backupDownloaded) {
      onNotify('Unduh backup JSON terlebih dahulu sebelum reset data.', 'error');
      return;
    }
    if (resetPhrase !== `RESET ${tenant.tenantId}`) {
      onNotify(`Ketik persis: RESET ${tenant.tenantId}`, 'error');
      return;
    }
    if (!resetReason.trim()) {
      onNotify('Alasan penghapusan data wajib diisi.', 'error');
      return;
    }
    const count = await resetTenantOperationalData(tenant.tenantId, [
      'transactions',
      'journal_entries',
      'opex_budgets',
      'production_records',
      'climate_records',
      'attendance_payroll',
      'sales',
      'inventory_movements',
      'purchase_orders',
      'simulations',
      'tasks',
      'approvals',
    ]);
    await logTenantAudit({
      tenantId: tenant.tenantId,
      actorUid: uid,
      actorEmail: userEmail,
      role,
      module: 'Reset Data',
      action: 'RESET_TENANT_OPERATIONAL_DATA',
      beforeValue: 'Operational records present',
      afterValue: `${count} dokumen dihapus`,
      reason: resetReason.trim(),
    });
    setResetPhrase('');
    setResetReason('');
    onNotify(`${count} catatan operasional berhasil direset. Akun Founder, platform, dan tenant lain tetap aman.`);
    await onRefresh();
  };

  const sectionTitles: Record<SubTab, string> = {
    import_export: 'Impor & Ekspor Excel (17 Sheet)',
    backup_restore: 'Backup & Restore (Google Drive)',
    branding: 'Logo & Identitas Tenant',
    motion_prefs: 'Preferensi Motion',
    team: 'Tim & Role RBAC',
    subscription: 'Paket & Pembayaran SaaS',
    support: 'Bantuan & Izin Support',
    audit_reset: 'Audit Log & Reset Data',
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-[#0C3B2E] dark:text-[#EAF3ED]">
          Pengaturan — {sectionTitles[subTab]}
        </h2>
        <p className="text-xs text-[#5B6D62] dark:text-[#96AEA0] mt-0.5">
          Konfigurasi tata kelola tenant {tenant.name}, tim, pencadangan Google Drive, dan preferensi sistem
        </p>
      </div>

      {subTab === 'backup_restore' && (
        <BackupRestoreView
          tenant={tenant}
          uid={uid}
          userEmail={userEmail}
          role={role}
          onRefreshTenantData={onRefresh}
          onBackupStateUpdated={onBackupStateUpdated}
          onNotify={onNotify}
        />
      )}

      {subTab === 'motion_prefs' && (
        <PanelCard
          title="Preferensi Motion & Kenyamanan Visual (Per Profil Pengguna)"
          subtitle="Pengaturan ini hanya berlaku untuk akun Anda dan tidak mengubah data operasional tenant"
        >
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {(
                [
                  {
                    id: 'device',
                    title: 'Follow Device (Otomatis)',
                    desc: `Mengikuti pengaturan aksesibilitas perangkat Anda (${prefersDeviceReduced ? 'Reduced Motion aktif' : 'Full Motion aktif'}).`,
                  },
                  {
                    id: 'full',
                    title: 'Full Motion',
                    desc: 'Animasi fisika spring penuh, efek parallax halus, transisi antarhalaman, jiggle mode, dan waveform AI dinamis.',
                  },
                  {
                    id: 'reduced',
                    title: 'Reduced Motion',
                    desc: 'Menghilangkan animasi gerak berlebihan, parallax, dan jiggle; menyisakan transisi pudar (fade) yang lembut.',
                  },
                  {
                    id: 'minimal',
                    title: 'Minimal Motion',
                    desc: 'Transisi hampir instan tanpa efek gerak dekoratif untuk aksesibilitas sensitif gerak atau perangkat hemat daya.',
                  },
                ] as Array<{ id: MotionPreference; title: string; desc: string }>
              ).map((opt) => {
                const selected = motionPref === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setMotionPref(opt.id);
                      haptic('selection');
                      onNotify(`Preferensi motion diubah ke ${opt.title}.`);
                    }}
                    className={`text-left p-4 rounded-xl border transition-colors ${
                      selected
                        ? 'border-[#0C3B2E] bg-[#EFF5F1] dark:border-[#6D9773] dark:bg-[#132920]'
                        : 'border-[#E2E8E3] dark:border-[#1B3529] hover:border-[#6D9773]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-sm text-[#0C3B2E] dark:text-[#EAF3ED]">
                        {opt.title}
                      </span>
                      {selected && <CheckCircle2 className="w-4 h-4 text-[#0C3B2E] dark:text-[#86C390] shrink-0" />}
                    </div>
                    <p className="mt-1.5 text-[#5B6D62] dark:text-[#96AEA0] leading-relaxed">
                      {opt.desc}
                    </p>
                  </button>
                );
              })}
            </div>
            <div className="p-3.5 rounded-lg bg-[#F6F8F6] dark:bg-[#091611] border border-[#E2E8E3] dark:border-[#1B3529] flex items-center gap-2.5 text-[#5B6D62] dark:text-[#96AEA0]">
              <Sparkles className="w-4 h-4 text-[#6D9773] shrink-0" />
              <span>
                Mode aktif saat ini: <strong className="text-[#0C3B2E] dark:text-[#EAF3ED] uppercase">{effectiveMode}</strong> (disimpan pada profil UID {uid.slice(0, 8)}…).
              </span>
            </div>
          </div>
        </PanelCard>
      )}

      {subTab === 'branding' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <PanelCard
            title="Logo Perusahaan (Tenant Branding)"
            subtitle="Digunakan pada header invoice PDF/PNG, laporan resmi, dan dashboard perusahaan Anda"
          >
            <div className="space-y-5 text-xs">
              <div className="flex items-center gap-4 p-4 rounded-xl border border-[#E2E8E3] dark:border-[#1B3529] bg-[#F8FAF8] dark:bg-[#0A1913]">
                <TenantLogo tenantName={tenant.name} logoUrl={tenantLogoUrl} size="lg" />
                <div className="space-y-1 min-w-0">
                  <div className="text-sm font-bold text-[#0C3B2E] dark:text-[#EAF3ED] truncate">
                    {tenant.name}
                  </div>
                  <div className="text-[#5B6D62] dark:text-[#96AEA0]">
                    {tenantLogoUrl
                      ? 'Logo kustom perusahaan aktif untuk invoice & laporan.'
                      : 'Menggunakan monogram inisial default (belum ada logo kustom).'}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <label
                  className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#0C3B2E] text-white font-semibold transition-colors ${
                    isTenantAdmin && !savingLogo
                      ? 'cursor-pointer hover:bg-[#145240]'
                      : 'opacity-50 cursor-not-allowed'
                  }`}
                >
                  <ImagePlus className="w-4 h-4" />
                  <span>{savingLogo ? 'Mengunggah...' : 'Unggah Logo Perusahaan (PNG/JPG/WebP)'}</span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    disabled={!isTenantAdmin || savingLogo}
                    onChange={handleUploadTenantLogo}
                    className="hidden"
                  />
                </label>

                {tenantLogoUrl && (
                  <button
                    type="button"
                    disabled={!isTenantAdmin || savingLogo}
                    onClick={handleClearTenantLogo}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg border border-[#D4DFD7] dark:border-[#244435] text-[#5B6D62] dark:text-[#96AEA0] hover:text-red-700 disabled:opacity-50"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Reset ke Default</span>
                  </button>
                )}
              </div>

              <p className="text-[#5B6D62] dark:text-[#96AEA0] leading-relaxed">
                Sistem otomatis mengoptimalkan ukuran gambar (maks. 320px, rasio aspek asli dipertahankan) agar dokumen PDF, ekspor PNG invoice, dan Excel tetap cepat dan tajam.
              </p>
            </div>
          </PanelCard>

          <PanelCard
            title="Pemisahan Identitas Platform vs Tenant"
            subtitle="Invoice pelanggan selalu memakai identitas usaha Anda, bukan memaksakan logo platform"
          >
            <div className="space-y-5 text-xs">
              <div className="space-y-2">
                <div className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">
                  Pratinjau Header Invoice Pelanggan ({tenant.name})
                </div>
                <div className="rounded-xl border border-[#E2E8E3] dark:border-[#1B3529] bg-white p-4 text-[#111C17] flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3 min-w-0">
                    <TenantLogo tenantName={tenant.name} logoUrl={tenantLogoUrl} size="md" />
                    <div className="min-w-0">
                      <div className="font-bold text-sm text-[#0C3B2E] truncate">{tenant.name}</div>
                      <div className="text-[11px] text-[#5B6D62] truncate">{tenant.address || 'Indonesia'}</div>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-xs font-extrabold text-[#0C3B2E]">INVOICE</div>
                    <div className="text-[11px] font-mono text-[#5B6D62]">INV-SAMPLE</div>
                  </div>
                </div>
              </div>

              <div className="pt-3 border-t border-[#EBF0EC] dark:border-[#183025] flex items-center justify-between gap-4">
                <div>
                  <div className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">
                    Identitas Resmi Platform SaaS
                  </div>
                  <div className="text-[#5B6D62] dark:text-[#96AEA0]">
                    FARMO HUB hanya digunakan sebagai identitas sistem utama platform.
                  </div>
                </div>
                <BrandLogo variant="lockup" size="sm" />
              </div>
            </div>
          </PanelCard>
        </div>
      )}

      {subTab === 'import_export' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <PanelCard title="Ekspor Workbook 17-Sheet (TIRAMO Standard)" subtitle="Mengunduh template & data aktual lengkap 17 sheet Excel">
            <div className="space-y-4 text-xs">
              <p className="text-[#5B6D62] dark:text-[#96AEA0] leading-relaxed">
                Workbook mencakup PANDUAN, DASHBOARD, STATISTIK, INVOICE, INPUT TRANSAKSI, MONITOR PRODUKSI, ABSEN DAN UPAH, MONITOR C &amp; RH, MASTER DATA, DATA PENJUALAN, JURNAL UMUM, OPEX, CAPEX, MONITOR PENJUALAN, PROFIT SHARING, SIMULASI PROFIT, dan REKONSILIASI.
              </p>
              <button
                type="button"
                onClick={onExportExcel}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#0C3B2E] text-white font-semibold"
              >
                <FileSpreadsheet className="w-4 h-4" />
                Unduh Workbook Excel (.xlsx)
              </button>
            </div>
          </PanelCard>

          <PanelCard title="Impor Workbook Excel dengan Validasi & Deteksi Duplikat" subtitle="Pratinjau dan laporan error wajib ditinjau sebelum disimpan ke database">
            <div className="space-y-4 text-xs">
              <label className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-dashed border-[#6D9773] cursor-pointer hover:bg-[#EFF3F0] dark:hover:bg-[#152B21]">
                <Upload className="w-4 h-4 text-[#6D9773]" />
                <span>Pilih File .xlsx (TIRAMO FARM IMS / Template FARMO HUB)</span>
                <input type="file" accept=".xlsx" onChange={handleFileChange} className="hidden" />
              </label>

              {previewRows.length > 0 && (
                <div className="space-y-3">
                  <div className="max-h-56 overflow-y-auto divide-y divide-[#EBF0EC] dark:divide-[#183025] border border-[#E2E8E3] dark:border-[#1B3529] rounded-lg p-3">
                    {previewRows.map((r, i) => (
                      <div key={i} className="py-2 flex items-center justify-between gap-2">
                        <div>
                          <div className="font-medium">{r.sheet} #{r.rowNumber}: {r.summary}</div>
                          {r.error && <div className="text-red-600">{r.error}</div>}
                        </div>
                        <span className={`font-mono uppercase ${r.valid && !r.duplicate ? 'text-[#16794B]' : 'text-red-600'}`}>
                          {r.duplicate ? 'Duplikat' : r.valid ? 'Valid' : 'Error'}
                        </span>
                      </div>
                    ))}
                  </div>
                  <button
                    type="button"
                    disabled={importing}
                    onClick={handleCommitImport}
                    className="px-4 py-2 rounded-lg bg-[#0C3B2E] text-white font-semibold disabled:opacity-50"
                  >
                    {importing ? 'Mengimpor...' : 'Konfirmasi & Impor Baris Valid'}
                  </button>
                </div>
              )}
            </div>
          </PanelCard>
        </div>
      )}

      {subTab === 'team' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <PanelCard title="Undang Anggota Workspace">
            <form onSubmit={handleInviteMember} className="space-y-3 text-xs">
              <input required type="email" value={invEmail} onChange={(e) => setInvEmail(e.target.value)} placeholder="Email Google pengguna *" className="w-full px-3.5 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
              <SearchableDropdown
                value={invRole}
                onChange={(val) => setInvRole(val as TenantRole)}
                options={[
                  { value: 'admin', label: 'Admin' },
                  { value: 'finance', label: 'Finance' },
                  { value: 'pengelola', label: 'Pengelola Farm' },
                  { value: 'investor', label: 'Investor (Portal Privat)' },
                  { value: 'anggota', label: 'Anggota' },
                ]}
                placeholder="Pilih peran..."
                searchPlaceholder="Cari peran..."
                ariaLabel="Peran anggota"
              />
              {invRole === 'investor' && (
                <SearchableDropdown
                  value={invInvestorId}
                  onChange={(val) => setInvInvestorId(val)}
                  options={[
                    { value: '', label: '-- Tautkan Profil Investor --' },
                    ...investors.map((inv) => ({
                      value: inv.id,
                      label: inv.name,
                      active: inv.status === 'active',
                    })),
                  ]}
                  placeholder="-- Tautkan Profil Investor --"
                  searchPlaceholder="Cari profil investor..."
                  ariaLabel="Tautkan Profil Investor"
                />
              )}
              <button type="submit" disabled={!isTenantAdmin} className="w-full py-2.5 rounded-full bg-[#0C3B2E] text-white font-semibold disabled:opacity-50">
                Kirim Undangan
              </button>
            </form>
          </PanelCard>

          <PanelCard title="Anggota & Hak Akses Tenant" className="lg:col-span-2">
            <div className="divide-y divide-[#EBF0EC] dark:divide-[#183025] text-xs">
              {members.map((m) => (
                <div key={m.id} className="py-3 flex items-center justify-between gap-4">
                  <div>
                    <div className="font-semibold">{m.displayName}</div>
                    <div className="text-[#5B6D62]">{m.email} · UID: {m.uid}</div>
                  </div>
                  <div className="text-right font-mono uppercase">{m.role}</div>
                </div>
              ))}
            </div>
          </PanelCard>
        </div>
      )}

      {subTab === 'subscription' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <PanelCard title="Status Langganan Tenant" subtitle="Upgrade/downgrade tidak pernah menghapus data historis">
            <div className="space-y-3 text-xs">
              <div className="flex justify-between py-2 border-b border-[#EBF0EC] dark:border-[#183025]">
                <span>Status Tenant</span>
                <span className="font-semibold uppercase text-[#16794B]">{tenant.status}</span>
              </div>
              <div className="flex justify-between py-2 border-b border-[#EBF0EC] dark:border-[#183025]">
                <span>Paket Aktif</span>
                <span className="font-mono font-semibold">{tenant.planId}</span>
              </div>
              <div className="flex justify-between py-2 border-b border-[#EBF0EC] dark:border-[#183025]">
                <span>Masa Berlaku Hingga</span>
                <span className="font-mono">{tenant.subscriptionEndsAt}</span>
              </div>
              <div className="flex justify-between py-2">
                <span>Pemakaian Token AI</span>
                <span className="font-mono">{tenant.aiTokensUsed.toLocaleString('id-ID')}</span>
              </div>
            </div>
          </PanelCard>

          <PanelCard title="Buat Tagihan Pembayaran / Upgrade Paket" subtitle="Mendukung VA, QRIS, E-Wallet, Transfer Bank (Verifikasi Webhook)">
            <form onSubmit={handleCreatePaymentInvoice} className="space-y-3 text-xs">
              <SearchableDropdown
                value={targetPlanId}
                onChange={(val) => setTargetPlanId(val)}
                options={plans.map((p) => ({
                  value: p.planId,
                  label: `${p.name} — ${formatIdr(p.monthlyPrice)}/bulan`,
                }))}
                placeholder="Pilih paket langganan..."
                searchPlaceholder="Cari paket..."
                ariaLabel="Pilih Paket Langganan"
              />
              <SearchableDropdown
                value={payMethod}
                onChange={(val) => setPayMethod(val as 'va' | 'qris' | 'ewallet' | 'bank_transfer')}
                options={[
                  { value: 'qris', label: 'QRIS' },
                  { value: 'va', label: 'Virtual Account (VA)' },
                  { value: 'ewallet', label: 'E-Wallet' },
                  { value: 'bank_transfer', label: 'Transfer Bank' },
                ]}
                placeholder="Pilih metode pembayaran..."
                searchPlaceholder="Cari metode..."
                ariaLabel="Metode Pembayaran Paket"
              />
              <button type="submit" disabled={!isTenantAdmin} className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 rounded-full bg-[#0C3B2E] text-white font-semibold disabled:opacity-50">
                <CreditCard className="w-3.5 h-3.5" />
                Buat Invoice Pembayaran (Pending)
              </button>
            </form>
          </PanelCard>
        </div>
      )}

      {subTab === 'support' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <PanelCard title="Kirim Tiket Dukungan Pelanggan">
            <form onSubmit={handleCreateSupportTicket} className="space-y-3 text-xs">
              <input required value={tkSubject} onChange={(e) => setTkSubject(e.target.value)} placeholder="Subjek kendala / permintaan *" className="w-full px-3.5 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
              <SearchableDropdown
                value={tkPriority}
                onChange={(val) => setTkPriority(val as 'low' | 'medium' | 'high' | 'urgent')}
                options={[
                  { value: 'low', label: 'Prioritas Rendah' },
                  { value: 'medium', label: 'Prioritas Sedang' },
                  { value: 'high', label: 'Prioritas Tinggi' },
                  { value: 'urgent', label: 'Urgent' },
                ]}
                placeholder="Pilih prioritas..."
                searchPlaceholder="Cari prioritas..."
                ariaLabel="Prioritas Tiket"
              />
              <textarea required rows={3} value={tkDesc} onChange={(e) => setTkDesc(e.target.value)} placeholder="Jelaskan kendala Anda..." className="w-full px-3.5 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
              <button type="submit" className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 rounded-full bg-[#0C3B2E] text-white font-semibold">
                <LifeBuoy className="w-3.5 h-3.5" />
                Kirim Tiket Bantuan
              </button>
            </form>
          </PanelCard>

          <PanelCard title="Izin Akses Dukungan Sementara (Privacy Guard)" subtitle="Support Admin hanya dapat membaca data Anda jika Anda memberi izin berbatas waktu">
            <form onSubmit={handleGrantSupportAccess} className="space-y-3 text-xs">
              <input required value={grantSupportUid} onChange={(e) => setGrantSupportUid(e.target.value)} placeholder="UID Support Admin *" className="w-full px-3.5 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
              <input required value={grantReason} onChange={(e) => setGrantReason(e.target.value)} placeholder="Alasan & ruang lingkup bantuan *" className="w-full px-3.5 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
              <SearchableDropdown
                value={grantHours}
                onChange={(val) => setGrantHours(val)}
                options={[
                  { value: '2', label: 'Berlaku 2 Jam (Read-Only)' },
                  { value: '24', label: 'Berlaku 24 Jam (Read-Only)' },
                  { value: '72', label: 'Berlaku 72 Jam (Read-Only)' },
                ]}
                placeholder="Pilih durasi izin..."
                searchPlaceholder="Cari durasi..."
                ariaLabel="Durasi Izin Support"
              />
              <button type="submit" disabled={!isTenantAdmin} className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 rounded-full border border-[#0C3B2E] text-[#0C3B2E] dark:text-[#86C390] font-semibold disabled:opacity-50">
                <ShieldCheck className="w-3.5 h-3.5" />
                Berikan Izin Sementara
              </button>
            </form>
          </PanelCard>
        </div>
      )}

      {subTab === 'audit_reset' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <PanelCard title="Audit Log Tenant (Immutable)" className="lg:col-span-2">
            <div className="overflow-x-auto max-h-96 overflow-y-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-[#EBF0EC] dark:border-[#183025] text-[#5B6D62]">
                    <th className="py-2 pr-3">Aktor</th>
                    <th className="py-2 pr-3">Modul / Aksi</th>
                    <th className="py-2">Perubahan &amp; Alasan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EBF0EC] dark:divide-[#183025]">
                  {auditLogs.map((l) => (
                    <tr key={l.id}>
                      <td className="py-2.5 pr-3">
                        <div className="font-medium">{l.actorEmail}</div>
                        <div className="text-[#5B6D62]">{l.role}</div>
                      </td>
                      <td className="py-2.5 pr-3">
                        <div className="font-semibold">{l.module}</div>
                        <div className="font-mono text-[#5B6D62]">{l.action}</div>
                      </td>
                      <td className="py-2.5 text-[#5B6D62]">
                        <div>{l.afterValue}</div>
                        <div className="text-[11px]">Alasan: {l.reason}</div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </PanelCard>

          <PanelCard title="Backup & Reset Data Operasional" subtitle="Hanya Tenant Super Admin · Memerlukan backup & konfirmasi berlapis">
            <div className="space-y-4 text-xs">
              <button
                type="button"
                onClick={handleBackupDownload}
                className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 rounded-lg border border-[#0C3B2E] text-[#0C3B2E] dark:text-[#86C390] font-semibold"
              >
                <Download className="w-3.5 h-3.5" />
                1. Unduh Backup JSON Tenant
              </button>

              <form onSubmit={handleResetOperationalData} className="space-y-3 pt-3 border-t border-[#EBF0EC] dark:border-[#183025]">
                <div className="text-[#5B6D62]">
                  Ketik <span className="font-mono font-semibold text-red-700">RESET {tenant.tenantId}</span> untuk mengonfirmasi penghapusan seluruh data transaksi, produksi, penjualan, dan simulasi tenant ini.
                </div>
                <input
                  value={resetPhrase}
                  onChange={(e) => setResetPhrase(e.target.value)}
                  placeholder={`RESET ${tenant.tenantId}`}
                  className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono"
                />
                <input
                  value={resetReason}
                  onChange={(e) => setResetReason(e.target.value)}
                  placeholder="Alasan reset data (wajib dicatat di audit log)..."
                  className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent"
                />
                <button
                  type="submit"
                  disabled={!isSuperAdmin}
                  className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 rounded-lg bg-red-700 text-white font-semibold disabled:opacity-50"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  2. Hapus Data Input Operasional
                </button>
              </form>
            </div>
          </PanelCard>
        </div>
      )}
    </div>
  );
}
