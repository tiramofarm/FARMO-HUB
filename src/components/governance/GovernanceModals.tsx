import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Ban,
  CalendarClock,
  CheckCircle2,
  Loader2,
  MoreHorizontal,
  Pencil,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type {
  BillingCycle,
  PlatformRole,
  PlatformUser,
  SubscriptionPlan,
  SubscriptionStatus,
  Tenant,
  TenantRequest,
} from '../../types/farmo';
import {
  fetchTenantDependenciesViaApi,
  type TenantDependenciesResult,
} from '../../services/governanceService';
import {
  addDaysToYmd,
  computeRenewalDates,
  evaluateTenantSubscription,
  formatJakartaDate,
  getPlanDurationDays,
  getTodayJakartaYmd,
} from '../../lib/subscriptionUtils';
import { formatIdr } from '../../lib/formatters';
import { MotionModal } from '../motion/MotionPrimitives';
import { SearchableDropdown } from '../shared/SearchableDropdown';

/* ============================================================================
 * 1. RowActionMenu — Portal-based clean dropdown for Governance Actions
 * ========================================================================== */
export interface RowActionItem {
  key: string;
  label: string;
  icon: React.ReactNode;
  tone?: 'default' | 'positive' | 'warning' | 'danger';
  disabled?: boolean;
  disabledReason?: string;
  dividerBefore?: boolean;
  onClick: () => void;
}

export function RowActionMenu({
  label = 'Aksi',
  items,
}: {
  label?: string;
  items: RowActionItem[];
}) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const toggleOpen = () => {
    if (open) {
      setOpen(false);
      return;
    }
    const rect = btnRef.current?.getBoundingClientRect();
    if (rect) {
      const menuWidth = 208;
      const estimatedHeight = items.length * 40 + 16;
      const spaceBelow = window.innerHeight - rect.bottom;
      const top =
        spaceBelow < estimatedHeight && rect.top > estimatedHeight
          ? Math.max(12, rect.top - estimatedHeight - 6)
          : rect.bottom + 6;
      const left = Math.max(12, Math.min(window.innerWidth - menuWidth - 12, rect.right - menuWidth));
      setCoords({ top, left });
    }
    setOpen(true);
  };

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent) => {
      if (
        menuRef.current?.contains(e.target as Node) ||
        btnRef.current?.contains(e.target as Node)
      ) {
        return;
      }
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onScroll = () => setOpen(false);
    window.addEventListener('mousedown', onOutside);
    window.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('mousedown', onOutside);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [open]);

  return (
    <div className="inline-flex justify-end">
      <button
        ref={btnRef}
        type="button"
        onClick={toggleOpen}
        aria-haspopup="menu"
        aria-expanded={open}
        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-white dark:bg-[#0D1E17] hover:bg-[#EFF4F0] dark:hover:bg-[#152B21] text-xs font-medium text-[#0C3B2E] dark:text-[#EAF3ED] transition-colors"
      >
        <span>{label}</span>
        <MoreHorizontal className="w-3.5 h-3.5 text-[#5B6D62] dark:text-[#96AEA0]" />
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            style={{ top: coords.top, left: coords.left }}
            className="fixed z-[120] w-52 rounded-2xl border border-[#DCE5DF] dark:border-[#1E3B2E] bg-white dark:bg-[#0D1E17] shadow-xl shadow-black/15 p-1.5 text-xs"
          >
            {items.map((item) => {
              const toneClass = item.disabled
                ? 'text-[#96A69D] dark:text-[#526B5D] cursor-not-allowed'
                : item.tone === 'danger'
                  ? 'text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40'
                  : item.tone === 'warning'
                    ? 'text-amber-700 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/40'
                    : item.tone === 'positive'
                      ? 'text-[#0C3B2E] dark:text-[#86C390] hover:bg-[#EDF5EF] dark:hover:bg-[#143024]'
                      : 'text-[#111C17] dark:text-[#EDF3EF] hover:bg-[#F2F6F3] dark:hover:bg-[#152B21]';
              return (
                <React.Fragment key={item.key}>
                  {item.dividerBefore && (
                    <div className="my-1 border-t border-[#EBF0EC] dark:border-[#183025]" />
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    disabled={item.disabled}
                    title={item.disabled ? item.disabledReason : undefined}
                    onClick={() => {
                      if (item.disabled) return;
                      setOpen(false);
                      item.onClick();
                    }}
                    className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-left font-medium transition-colors ${toneClass}`}
                  >
                    <span className="shrink-0">{item.icon}</span>
                    <span className="truncate">{item.label}</span>
                  </button>
                </React.Fragment>
              );
            })}
          </div>,
          document.body,
        )}
    </div>
  );
}

/* ============================================================================
 * 2. EditTenantModal — Rounded-2xl modal with soft shadow for editing Tenant
 * ========================================================================== */
export function EditTenantModal({
  tenant,
  plans,
  onClose,
  onSubmit,
}: {
  tenant: Tenant | null;
  plans: SubscriptionPlan[];
  onClose: () => void;
  onSubmit: (payload: {
    tenantId: string;
    name: string;
    email: string;
    phone: string;
    address: string;
    businessType: string;
    planId: string;
    billingCycle: 'monthly' | 'annual';
    trialEndsAt: string;
    subscriptionEndsAt: string;
    reason: string;
  }) => Promise<void>;
}) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [businessType, setBusinessType] = useState('');
  const [planId, setPlanId] = useState('plan_starter');
  const [billingCycle, setBillingCycle] = useState<'monthly' | 'annual'>('monthly');
  const [trialEndsAt, setTrialEndsAt] = useState('');
  const [subscriptionEndsAt, setSubscriptionEndsAt] = useState('');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!tenant) return;
    setName(tenant.name || '');
    setEmail(tenant.email || '');
    setPhone(tenant.phone || '');
    setAddress(tenant.address || '');
    setBusinessType(tenant.businessType || '');
    setPlanId(tenant.planId || 'plan_starter');
    setBillingCycle(tenant.billingCycle || 'monthly');
    setTrialEndsAt(tenant.trialEndsAt || '');
    setSubscriptionEndsAt(tenant.subscriptionEndsAt || '');
    setReason('');
  }, [tenant]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tenant) return;
    setSaving(true);
    try {
      await onSubmit({
        tenantId: tenant.tenantId,
        name: name.trim(),
        email: email.trim(),
        phone: phone.trim(),
        address: address.trim(),
        businessType: businessType.trim(),
        planId,
        billingCycle,
        trialEndsAt: trialEndsAt.trim(),
        subscriptionEndsAt: subscriptionEndsAt.trim(),
        reason: reason.trim(),
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <MotionModal
      open={Boolean(tenant)}
      title={`Edit Tenant — ${tenant?.name || ''}`}
      subtitle={`ID: ${tenant?.tenantId || ''} · Pemilik: ${tenant?.ownerEmail || ''}`}
      onClose={onClose}
      maxWidthClass="max-w-2xl"
    >
      <form onSubmit={handleSubmit} className="space-y-4 text-xs">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          <div>
            <label className="block font-medium mb-1 text-[#0C3B2E] dark:text-[#EAF3ED]">
              Nama Perusahaan / Farm *
            </label>
            <input
              required
              minLength={2}
              maxLength={120}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent focus:outline-none focus:ring-2 focus:ring-[#6D9773]/40"
            />
          </div>
          <div>
            <label className="block font-medium mb-1 text-[#0C3B2E] dark:text-[#EAF3ED]">
              Email Bisnis *
            </label>
            <input
              required
              type="email"
              maxLength={200}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent focus:outline-none focus:ring-2 focus:ring-[#6D9773]/40"
            />
          </div>
          <div>
            <label className="block font-medium mb-1 text-[#0C3B2E] dark:text-[#EAF3ED]">
              Nomor Kontak / WhatsApp
            </label>
            <input
              maxLength={40}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent focus:outline-none focus:ring-2 focus:ring-[#6D9773]/40"
            />
          </div>
          <div>
            <label className="block font-medium mb-1 text-[#0C3B2E] dark:text-[#EAF3ED]">
              Jenis Usaha Budidaya
            </label>
            <input
              maxLength={80}
              value={businessType}
              onChange={(e) => setBusinessType(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent focus:outline-none focus:ring-2 focus:ring-[#6D9773]/40"
            />
          </div>
          <div className="md:col-span-2">
            <label className="block font-medium mb-1 text-[#0C3B2E] dark:text-[#EAF3ED]">
              Alamat Farm
            </label>
            <input
              maxLength={300}
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent focus:outline-none focus:ring-2 focus:ring-[#6D9773]/40"
            />
          </div>
          <div>
            <label className="block font-medium mb-1 text-[#0C3B2E] dark:text-[#EAF3ED]">
              Paket Langganan
            </label>
            <SearchableDropdown
              value={planId}
              onChange={(val) => setPlanId(val)}
              options={
                plans.length > 0
                  ? plans.map((p) => ({ value: p.planId, label: p.name }))
                  : [
                      { value: 'plan_starter', label: 'FARMO STARTER' },
                      { value: 'plan_professional', label: 'FARMO PROFESSIONAL' },
                      { value: 'plan_enterprise', label: 'FARMO ENTERPRISE' },
                    ]
              }
              placeholder="Pilih paket..."
              searchPlaceholder="Cari paket..."
              ariaLabel="Paket Langganan"
            />
          </div>
          <div>
            <label className="block font-medium mb-1 text-[#0C3B2E] dark:text-[#EAF3ED]">
              Siklus Penagihan
            </label>
            <SearchableDropdown
              value={billingCycle}
              onChange={(val) => setBillingCycle(val as 'monthly' | 'annual')}
              options={[
                { value: 'monthly', label: 'Bulanan (Monthly)' },
                { value: 'annual', label: 'Tahunan (Annual)' },
              ]}
              placeholder="Pilih siklus..."
              searchPlaceholder="Cari siklus..."
              ariaLabel="Siklus Penagihan"
            />
          </div>
          <div>
            <label className="block font-medium mb-1 text-[#0C3B2E] dark:text-[#EAF3ED]">
              Batas Akhir Trial (YYYY-MM-DD)
            </label>
            <input
              type="date"
              value={trialEndsAt.slice(0, 10)}
              onChange={(e) => setTrialEndsAt(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent focus:outline-none focus:ring-2 focus:ring-[#6D9773]/40"
            />
          </div>
          <div>
            <label className="block font-medium mb-1 text-[#0C3B2E] dark:text-[#EAF3ED]">
              Batas Akhir Langganan (YYYY-MM-DD)
            </label>
            <input
              type="date"
              value={subscriptionEndsAt.slice(0, 10)}
              onChange={(e) => setSubscriptionEndsAt(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent focus:outline-none focus:ring-2 focus:ring-[#6D9773]/40"
            />
          </div>
          <div className="md:col-span-2">
            <label className="block font-medium mb-1 text-[#0C3B2E] dark:text-[#EAF3ED]">
              Catatan Audit Perubahan (Opsional)
            </label>
            <input
              maxLength={300}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Contoh: Upgrade paket ke Enterprise atas permintaan perusahaan"
              className="w-full px-3 py-2 rounded-xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent focus:outline-none focus:ring-2 focus:ring-[#6D9773]/40"
            />
          </div>
        </div>

        <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-[#EBF0EC] dark:border-[#183025]">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="px-4 py-2 rounded-xl border border-[#D4DFD7] dark:border-[#244435] font-medium hover:bg-[#EFF3F0] dark:hover:bg-[#152B21]"
          >
            Batal
          </button>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-[#0C3B2E] text-white font-semibold hover:bg-[#145240] disabled:opacity-50"
          >
            {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            Simpan Perubahan Tenant
          </button>
        </div>
      </form>
    </MotionModal>
  );
}

/* ============================================================================
 * 3. TenantStatusConfirmModal — Confirm Aktifkan / Nonaktifkan Tenant
 * ========================================================================== */
export function TenantStatusConfirmModal({
  target,
  onClose,
  onConfirm,
}: {
  target: { tenant: Tenant; action: 'activate' | 'deactivate' } | null;
  onClose: () => void;
  onConfirm: (tenant: Tenant, action: 'activate' | 'deactivate', reason: string) => Promise<void>;
}) {
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (target) setReason('');
  }, [target]);

  if (!target) return null;
  const isActivate = target.action === 'activate';

  const handleConfirm = async () => {
    setSubmitting(true);
    try {
      await onConfirm(target.tenant, target.action, reason.trim());
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <MotionModal
      open={Boolean(target)}
      title={isActivate ? `Aktifkan Tenant "${target.tenant.name}"?` : `Nonaktifkan Tenant "${target.tenant.name}"?`}
      subtitle={`ID Tenant: ${target.tenant.tenantId} · Status saat ini: ${target.tenant.status.toUpperCase()}`}
      onClose={onClose}
      maxWidthClass="max-w-lg"
    >
      <div className="space-y-4 text-xs">
        <div
          className={`rounded-xl border p-3.5 flex items-start gap-3 ${
            isActivate
              ? 'border-[#C6DFCB] dark:border-[#1E4735] bg-[#F2F8F3] dark:bg-[#0F261C] text-[#0C3B2E] dark:text-[#C5E4CC]'
              : 'border-amber-200 dark:border-amber-900/60 bg-amber-50/80 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200'
          }`}
        >
          {isActivate ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-[#6D9773]" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
          )}
          <div className="space-y-1 leading-relaxed">
            {isActivate ? (
              <>
                <p className="font-semibold">Akses Operasional Akan Dibuka Kembali</p>
                <p>
                  Status tenant akan berubah menjadi <strong>ACTIVE</strong>. Seluruh anggota aktif perusahaan ini dapat kembali masuk ke dashboard dan menggunakan layanan API &amp; database.
                </p>
              </>
            ) : (
              <>
                <p className="font-semibold">Seluruh Akses Operasional Akan Segera Diblokir</p>
                <p>
                  Status tenant akan berubah menjadi <strong>INACTIVE</strong>. Pengguna yang sedang login akan segera dikeluarkan dari workspace dan seluruh operasi Firestore &amp; API untuk tenant ini akan ditolak sampai diaktifkan kembali.
                </p>
              </>
            )}
          </div>
        </div>

        <div>
          <label className="block font-medium mb-1 text-[#0C3B2E] dark:text-[#EAF3ED]">
            Alasan / Catatan Audit {isActivate ? '(Opsional)' : '(Disarankan)'}
          </label>
          <input
            maxLength={300}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={
              isActivate
                ? 'Contoh: Pembayaran langganan terverifikasi'
                : 'Contoh: Permintaan penangguhan sementara / evaluasi kepatuhan'
            }
            className="w-full px-3 py-2 rounded-xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent focus:outline-none focus:ring-2 focus:ring-[#6D9773]/40"
          />
        </div>

        <div className="flex items-center justify-end gap-2.5 pt-2">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="px-4 py-2 rounded-xl border border-[#D4DFD7] dark:border-[#244435] font-medium"
          >
            Batal
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={submitting}
            className={`inline-flex items-center gap-2 px-5 py-2 rounded-xl font-semibold text-white disabled:opacity-50 ${
              isActivate
                ? 'bg-[#0C3B2E] hover:bg-[#145240]'
                : 'bg-amber-600 hover:bg-amber-700'
            }`}
          >
            {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            {isActivate ? 'Ya, Aktifkan Tenant' : 'Ya, Nonaktifkan Tenant'}
          </button>
        </div>
      </div>
    </MotionModal>
  );
}

/* ============================================================================
 * 4. TenantSoftDeleteModal — Multi-layer Soft Delete with dependency checks
 * ========================================================================== */
export function TenantSoftDeleteModal({
  tenant,
  onClose,
  onRequestDeactivateFirst,
  onConfirmDelete,
}: {
  tenant: Tenant | null;
  onClose: () => void;
  onRequestDeactivateFirst: (tenant: Tenant) => void;
  onConfirmDelete: (payload: {
    tenantId: string;
    confirmTenantName: string;
    confirmPhrase: string;
    reason: string;
  }) => Promise<void>;
}) {
  const [deps, setDeps] = useState<TenantDependenciesResult | null>(null);
  const [loadingDeps, setLoadingDeps] = useState(false);
  const [depsError, setDepsError] = useState<string | null>(null);
  const [confirmName, setConfirmName] = useState('');
  const [confirmPhrase, setConfirmPhrase] = useState('');
  const [reason, setReason] = useState('');
  const [acknowledged, setAcknowledged] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!tenant) return;
    setConfirmName('');
    setConfirmPhrase('');
    setReason('');
    setAcknowledged(false);
    setDeps(null);
    setDepsError(null);
    setLoadingDeps(true);
    void fetchTenantDependenciesViaApi(tenant.tenantId)
      .then((res) => setDeps(res))
      .catch((err) => setDepsError(err instanceof Error ? err.message : 'Gagal memeriksa dependensi tenant.'))
      .finally(() => setLoadingDeps(false));
  }, [tenant]);

  if (!tenant) return null;

  const canSubmit =
    Boolean(deps?.canDelete) &&
    confirmName.trim().toLowerCase() === tenant.name.trim().toLowerCase() &&
    confirmPhrase.trim().toUpperCase() === 'HAPUS' &&
    reason.trim().length >= 5 &&
    acknowledged &&
    !submitting;

  const handleDelete = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setSubmitting(true);
    try {
      await onConfirmDelete({
        tenantId: tenant.tenantId,
        confirmTenantName: confirmName.trim(),
        confirmPhrase: confirmPhrase.trim().toUpperCase(),
        reason: reason.trim(),
      });
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <MotionModal
      open={Boolean(tenant)}
      title={`Hapus Tenant (Soft Delete) — ${tenant.name}`}
      subtitle={`Verifikasi berlapis · ID: ${tenant.tenantId}`}
      onClose={onClose}
      maxWidthClass="max-w-xl"
    >
      <form onSubmit={handleDelete} className="space-y-4 text-xs">
        {/* Layer 1: Live Dependency Audit */}
        <div className="rounded-xl border border-[#DCE5DF] dark:border-[#1E3B2E] bg-[#F6F8F6] dark:bg-[#0A1913] p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">
              Tahap 1 — Audit Dependensi &amp; Proteksi
            </span>
            {loadingDeps && <Loader2 className="w-3.5 h-3.5 animate-spin text-[#6D9773]" />}
          </div>

          {depsError ? (
            <p className="text-red-600 dark:text-red-400">{depsError}</p>
          ) : deps ? (
            <div className="space-y-2">
              <div className="grid grid-cols-3 gap-2 text-[11px]">
                <div className="rounded-lg bg-white dark:bg-[#0D1E17] border border-[#E2E8E3] dark:border-[#1B3529] p-2.5">
                  <div className="text-[#5B6D62]">Status Saat Ini</div>
                  <div className="font-semibold uppercase mt-0.5">{deps.status}</div>
                </div>
                <div className="rounded-lg bg-white dark:bg-[#0D1E17] border border-[#E2E8E3] dark:border-[#1B3529] p-2.5">
                  <div className="text-[#5B6D62]">Anggota Aktif</div>
                  <div className="font-semibold font-mono mt-0.5">{deps.activeMembersCount}</div>
                </div>
                <div className="rounded-lg bg-white dark:bg-[#0D1E17] border border-[#E2E8E3] dark:border-[#1B3529] p-2.5">
                  <div className="text-[#5B6D62]">Total Keanggotaan</div>
                  <div className="font-semibold font-mono mt-0.5">{deps.totalMembersCount}</div>
                </div>
              </div>

              {deps.blockingReasons.length > 0 ? (
                <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50/90 dark:bg-red-950/40 p-3 text-red-800 dark:text-red-200 space-y-2">
                  <div className="flex items-center gap-2 font-semibold">
                    <ShieldAlert className="w-4 h-4 shrink-0" />
                    <span>Penghapusan Diblokir oleh Proteksi Sistem</span>
                  </div>
                  <ul className="list-disc pl-5 space-y-1">
                    {deps.blockingReasons.map((r, i) => (
                      <li key={i}>{r}</li>
                    ))}
                  </ul>
                  {!deps.isProtected && !deps.alreadyDeleted && (deps.status === 'active' || deps.status === 'trial') && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onRequestDeactivateFirst(tenant);
                      }}
                      className="mt-1 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 text-white font-semibold hover:bg-amber-700"
                    >
                      <Ban className="w-3.5 h-3.5" />
                      Nonaktifkan Tenant Terlebih Dahulu
                    </button>
                  )}
                </div>
              ) : (
                <div className="rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/80 dark:bg-amber-950/30 p-3 text-amber-900 dark:text-amber-200">
                  Tenant sudah dalam status non-operasional. Melanjutkan akan menandai tenant sebagai{' '}
                  <strong>DELETED (Soft Delete)</strong>, menangguhkan {deps.activeMembersCount} keanggotaan aktif, dan menjaga seluruh data historis &amp; audit trail tetap utuh untuk kepatuhan.
                </div>
              )}
            </div>
          ) : null}
        </div>

        {/* Layer 2: Explicit Confirmation Inputs */}
        {deps?.canDelete && (
          <div className="space-y-3">
            <div className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">
              Tahap 2 — Konfirmasi Berlapis
            </div>

            <div>
              <label className="block font-medium mb-1">
                Ketik ulang nama tenant persis: <code className="font-mono font-bold text-red-600 dark:text-red-400">{tenant.name}</code>
              </label>
              <input
                required
                value={confirmName}
                onChange={(e) => setConfirmName(e.target.value)}
                placeholder={tenant.name}
                className="w-full px-3 py-2 rounded-xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent focus:outline-none focus:ring-2 focus:ring-red-400/40"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-medium mb-1">
                  Ketik kata konfirmasi <code className="font-mono font-bold">HAPUS</code> *
                </label>
                <input
                  required
                  value={confirmPhrase}
                  onChange={(e) => setConfirmPhrase(e.target.value)}
                  placeholder="HAPUS"
                  className="w-full px-3 py-2 rounded-xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent uppercase font-mono focus:outline-none focus:ring-2 focus:ring-red-400/40"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">
                  Alasan Penghapusan (Min. 5 karakter) *
                </label>
                <input
                  required
                  minLength={5}
                  maxLength={300}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Contoh: Penutupan resmi akun perusahaan"
                  className="w-full px-3 py-2 rounded-xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent focus:outline-none focus:ring-2 focus:ring-red-400/40"
                />
              </div>
            </div>

            <label className="flex items-start gap-2.5 p-3 rounded-xl border border-[#E2E8E3] dark:border-[#1B3529] cursor-pointer">
              <input
                type="checkbox"
                checked={acknowledged}
                onChange={(e) => setAcknowledged(e.target.checked)}
                className="mt-0.5 accent-red-600"
              />
              <span className="text-[11px] leading-relaxed text-[#4B5F54] dark:text-[#9CB2A5]">
                Saya memahami aksi ini melakukan <strong>Soft Delete</strong> permanen pada status tenant, memutus akses seluruh anggotanya, dan menyimpan jejak tindakan ini di Platform Audit Log.
              </span>
            </label>
          </div>
        )}

        <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-[#EBF0EC] dark:border-[#183025]">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="px-4 py-2 rounded-xl border border-[#D4DFD7] dark:border-[#244435] font-medium"
          >
            Batal
          </button>
          <button
            type="submit"
            disabled={!canSubmit}
            className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-red-600 text-white font-semibold hover:bg-red-700 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
            Konfirmasi Soft Delete Tenant
          </button>
        </div>
      </form>
    </MotionModal>
  );
}

/* ============================================================================
 * 4b. TenantPermanentPurgeModal — Founder-only Permanent Purge + Unlock Account
 * ========================================================================== */
export function TenantPermanentPurgeModal({
  tenant,
  onClose,
  onConfirmPurge,
}: {
  tenant: Tenant | null;
  onClose: () => void;
  onConfirmPurge: (payload: {
    tenantId: string;
    confirmTenantName: string;
    confirmPhrase: string;
  }) => Promise<void>;
}) {
  const [confirmName, setConfirmName] = useState('');
  const [confirmPhrase, setConfirmPhrase] = useState('');
  const [acknowledged, setAcknowledged] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!tenant) return;
    setConfirmName('');
    setConfirmPhrase('');
    setAcknowledged(false);
  }, [tenant]);

  if (!tenant) return null;

  const isDeletedStatus = tenant.status === 'deleted' || tenant.deleted === true;
  const canSubmit =
    isDeletedStatus &&
    confirmName.trim().toLowerCase() === tenant.name.trim().toLowerCase() &&
    confirmPhrase.trim().toUpperCase() === 'HAPUS PERMANEN' &&
    acknowledged &&
    !submitting;

  const handlePurge = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setSubmitting(true);
    try {
      await onConfirmPurge({
        tenantId: tenant.tenantId,
        confirmTenantName: confirmName.trim(),
        confirmPhrase: confirmPhrase.trim().toUpperCase(),
      });
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <MotionModal
      open={Boolean(tenant)}
      title={`Hapus Permanen & Bebaskan Akun — ${tenant.name}`}
      subtitle={`Penghapusan tuntas (Hard Purge) · ID: ${tenant.tenantId}`}
      onClose={onClose}
      maxWidthClass="max-w-xl"
    >
      <form onSubmit={handlePurge} className="space-y-4 text-xs">
        <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50/80 dark:bg-red-950/30 p-4 space-y-2 text-red-900 dark:text-red-200">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600 dark:text-red-400" />
            <div className="space-y-1.5 leading-relaxed">
              <p className="font-semibold">
                Tindakan ini BERSIFAT PERMANEN dan tidak dapat dibatalkan!
              </p>
              <p>Seluruh jejak data berikut akan dihapus tuntas dari database Firestore:</p>
              <ul className="list-disc pl-4 space-y-0.5 text-[11px]">
                <li>Dokumen perusahaan <span className="font-mono font-semibold">{tenant.tenantId}</span> beserta seluruh 31 subkoleksi data operasional, master, akuntansi, dan riwayat backup.</li>
                <li>Seluruh data keanggotaan (<span className="font-mono">tenant_memberships</span>), tiket dukungan, pembayaran, dan telemetri tenant ini.</li>
                <li>Seluruh riwayat permohonan &amp; catatan log audit platform yang merujuk pada tenant ini.</li>
                <li>
                  <strong>Pembebasan Akun Pemilik:</strong> Kunci pendaftaran akun Google{' '}
                  <span className="font-mono font-semibold">{tenant.ownerEmail || tenant.email}</span> akan dilepas sehingga akun tersebut dapat mendaftarkan perusahaan baru kembali di masa mendatang (kecuali akun masih memiliki tenant aktif lain).
                </li>
              </ul>
            </div>
          </div>
        </div>

        <div className="space-y-3 rounded-xl border border-[#DCE5DF] dark:border-[#1E3B2E] p-4">
          <div className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">
            Verifikasi Ganda (Khusus Founder)
          </div>

          <div>
            <label className="block font-medium mb-1">
              Ketik nama perusahaan persis:{' '}
              <span className="font-mono font-bold text-[#0C3B2E] dark:text-[#EAF3ED]">{tenant.name}</span>
            </label>
            <input
              required
              value={confirmName}
              onChange={(e) => setConfirmName(e.target.value)}
              placeholder={tenant.name}
              className="w-full px-3 py-2 rounded-xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent focus:outline-none focus:ring-2 focus:ring-red-400/40"
            />
          </div>

          <div>
            <label className="block font-medium mb-1">
              Ketik frasa konfirmasi:{' '}
              <span className="font-mono font-bold text-red-700 dark:text-red-400">HAPUS PERMANEN</span>
            </label>
            <input
              required
              value={confirmPhrase}
              onChange={(e) => setConfirmPhrase(e.target.value)}
              placeholder="HAPUS PERMANEN"
              className="w-full px-3 py-2 rounded-xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono uppercase focus:outline-none focus:ring-2 focus:ring-red-400/40"
            />
          </div>

          <label className="flex items-start gap-2.5 pt-1 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={acknowledged}
              onChange={(e) => setAcknowledged(e.target.checked)}
              className="mt-0.5 rounded border-[#D4DFD7]"
            />
            <span className="text-[11px] leading-relaxed text-[#4B5F54] dark:text-[#9CB2A5]">
              Saya memahami seluruh data, log terkait, dan keanggotaan tenant ini akan hilang secara permanen, dan akun Google pemilik akan dibebaskan untuk mendaftar ulang.
            </span>
          </label>
        </div>

        <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-[#EBF0EC] dark:border-[#183025]">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="px-4 py-2 rounded-xl border border-[#D4DFD7] dark:border-[#244435] font-medium"
          >
            Batal
          </button>
          <button
            type="submit"
            disabled={!canSubmit}
            className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-red-700 text-white font-semibold hover:bg-red-800 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
            Hapus Permanen Sekarang
          </button>
        </div>
      </form>
    </MotionModal>
  );
}

/* ============================================================================
 * 5. EditPlatformUserModal — Rounded-2xl modal for editing Platform Staff
 * ========================================================================== */
export function EditPlatformUserModal({
  targetUser,
  callerRole,
  callerIsPrimaryFounder,
  isSelf,
  onClose,
  onSubmit,
}: {
  targetUser: PlatformUser | null;
  callerRole: PlatformRole;
  callerIsPrimaryFounder: boolean;
  isSelf: boolean;
  onClose: () => void;
  onSubmit: (payload: {
    uid: string;
    displayName: string;
    platformRole: PlatformRole;
    mfaEnabled: boolean;
    reason: string;
  }) => Promise<void>;
}) {
  const [displayName, setDisplayName] = useState('');
  const [platformRole, setPlatformRole] = useState<PlatformRole>('support_admin');
  const [mfaEnabled, setMfaEnabled] = useState(false);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!targetUser) return;
    setDisplayName(targetUser.displayName || '');
    setPlatformRole(targetUser.platformRole || 'none');
    setMfaEnabled(Boolean(targetUser.mfaEnabled));
    setReason('');
  }, [targetUser]);

  if (!targetUser) return null;

  const isTargetPrimaryFounder = targetUser.email.trim().toLowerCase() === 'tiramofarm@gmail.com';
  const roleOptions: Array<{ value: PlatformRole; label: string }> =
    callerRole === 'founder'
      ? [
          ...(callerIsPrimaryFounder ? [{ value: 'founder' as PlatformRole, label: 'Founder (Super Admin Platform)' }] : []),
          { value: 'platform_admin', label: 'Platform Admin' },
          { value: 'support_admin', label: 'Support Admin' },
          { value: 'none', label: 'None (Tanpa Akses Control Center)' },
        ]
      : [
          { value: 'support_admin', label: 'Support Admin' },
          { value: 'none', label: 'None (Tanpa Akses Control Center)' },
        ];

  const canEditRole = !isSelf && !isTargetPrimaryFounder;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSubmit({
        uid: targetUser.uid,
        displayName: displayName.trim(),
        platformRole: canEditRole ? platformRole : targetUser.platformRole,
        mfaEnabled,
        reason: reason.trim(),
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <MotionModal
      open={Boolean(targetUser)}
      title={`Edit Pengguna Platform — ${targetUser.displayName}`}
      subtitle={`${targetUser.email} · UID: ${targetUser.uid}`}
      onClose={onClose}
      maxWidthClass="max-w-lg"
    >
      <form onSubmit={handleSubmit} className="space-y-4 text-xs">
        {isTargetPrimaryFounder && (
          <div className="rounded-xl border border-[#C6DFCB] dark:border-[#1E4735] bg-[#F2F8F3] dark:bg-[#0F261C] p-3 flex items-center gap-2.5 text-[#0C3B2E] dark:text-[#C5E4CC]">
            <ShieldCheck className="w-4 h-4 shrink-0 text-[#6D9773]" />
            <span>
              Primary Super Admin dilindungi sistem. Peran Founder utama dan status aktif tidak dapat diubah.
            </span>
          </div>
        )}

        <div>
          <label className="block font-medium mb-1">Email Akun Google (Identitas Tetap)</label>
          <input
            disabled
            value={targetUser.email}
            className="w-full px-3 py-2 rounded-xl border border-[#E2E8E3] dark:border-[#1B3529] bg-[#F4F7F5] dark:bg-[#10221A] text-[#5B6D62] cursor-not-allowed"
          />
        </div>

        <div>
          <label className="block font-medium mb-1">Nama Tampilan *</label>
          <input
            required
            minLength={1}
            maxLength={120}
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            className="w-full px-3 py-2 rounded-xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent focus:outline-none focus:ring-2 focus:ring-[#6D9773]/40"
          />
        </div>

        <div>
          <label className="block font-medium mb-1">Peran Platform (RBAC)</label>
          {canEditRole ? (
            <SearchableDropdown
              value={platformRole}
              onChange={(val) => setPlatformRole(val as PlatformRole)}
              options={roleOptions}
              placeholder="Pilih peran platform..."
              searchPlaceholder="Cari peran..."
              ariaLabel="Peran Platform"
            />
          ) : (
            <input
              disabled
              value={targetUser.platformRole}
              className="w-full px-3 py-2 rounded-xl border border-[#E2E8E3] dark:border-[#1B3529] bg-[#F4F7F5] dark:bg-[#10221A] text-[#5B6D62] uppercase font-mono cursor-not-allowed"
            />
          )}
          <p className="text-[11px] text-[#5B6D62] dark:text-[#8EA698] mt-1">
            Perubahan peran berlaku langsung pada sesi aktif pengguna dan aturan keamanan database.
          </p>
        </div>

        <label className="flex items-center justify-between p-3 rounded-xl border border-[#E2E8E3] dark:border-[#1B3529] cursor-pointer">
          <div>
            <div className="font-medium text-[#0C3B2E] dark:text-[#EAF3ED]">Status Keamanan MFA</div>
            <div className="text-[11px] text-[#5B6D62]">Tandai verifikasi autentikasi ganda aktif</div>
          </div>
          <input
            type="checkbox"
            checked={mfaEnabled}
            onChange={(e) => setMfaEnabled(e.target.checked)}
            className="w-4 h-4 accent-[#0C3B2E]"
          />
        </label>

        <div>
          <label className="block font-medium mb-1">Catatan Audit (Opsional)</label>
          <input
            maxLength={300}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Contoh: Penyesuaian wewenang tim support"
            className="w-full px-3 py-2 rounded-xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent"
          />
        </div>

        <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-[#EBF0EC] dark:border-[#183025]">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="px-4 py-2 rounded-xl border border-[#D4DFD7] dark:border-[#244435] font-medium"
          >
            Batal
          </button>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-[#0C3B2E] text-white font-semibold hover:bg-[#145240] disabled:opacity-50"
          >
            {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            Simpan Perubahan
          </button>
        </div>
      </form>
    </MotionModal>
  );
}

/* ============================================================================
 * 6. PlatformUserActionConfirmModal — Aktifkan / Nonaktifkan / Soft Delete
 * ========================================================================== */
export function PlatformUserActionConfirmModal({
  target,
  onClose,
  onConfirm,
}: {
  target: { user: PlatformUser; action: 'activate' | 'deactivate' | 'delete' } | null;
  onClose: () => void;
  onConfirm: (
    user: PlatformUser,
    action: 'activate' | 'deactivate' | 'delete',
    reason: string,
  ) => Promise<void>;
}) {
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (target) setReason('');
  }, [target]);

  if (!target) return null;
  const { user, action } = target;
  const isDelete = action === 'delete';
  const isActivate = action === 'activate';
  const reasonValid = !isDelete || reason.trim().length >= 3;

  const title = isActivate
    ? `Aktifkan Pengguna "${user.displayName}"?`
    : isDelete
      ? `Hapus Pengguna Platform (Soft Delete) — ${user.displayName}?`
      : `Nonaktifkan Pengguna "${user.displayName}"?`;

  const handleConfirm = async () => {
    if (!reasonValid) return;
    setSubmitting(true);
    try {
      await onConfirm(user, action, reason.trim());
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <MotionModal
      open={Boolean(target)}
      title={title}
      subtitle={`${user.email} · Peran: ${user.platformRole.toUpperCase()}`}
      onClose={onClose}
      maxWidthClass="max-w-lg"
    >
      <div className="space-y-4 text-xs">
        <div
          className={`rounded-xl border p-3.5 flex items-start gap-3 leading-relaxed ${
            isDelete
              ? 'border-red-200 dark:border-red-900/60 bg-red-50/90 dark:bg-red-950/40 text-red-800 dark:text-red-200'
              : isActivate
                ? 'border-[#C6DFCB] dark:border-[#1E4735] bg-[#F2F8F3] dark:bg-[#0F261C] text-[#0C3B2E] dark:text-[#C5E4CC]'
                : 'border-amber-200 dark:border-amber-900/60 bg-amber-50/80 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200'
          }`}
        >
          {isDelete ? (
            <Trash2 className="w-4 h-4 shrink-0 mt-0.5 text-red-600 dark:text-red-400" />
          ) : isActivate ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-[#6D9773]" />
          ) : (
            <Ban className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
          )}
          <div className="space-y-1">
            {isDelete ? (
              <>
                <p className="font-semibold">Soft Delete — Riwayat Audit Tetap Terjaga</p>
                <p>
                  Akun akan ditandai <strong>DELETED</strong>, status aktif dimatikan, dan peran platform dicabut menjadi <strong>NONE</strong>. Seluruh log historis dan integritas audit tetap dipertahankan.
                </p>
              </>
            ) : isActivate ? (
              <>
                <p className="font-semibold">Pemulihan Akses Pengguna Platform</p>
                <p>
                  Status pengguna akan menjadi <strong>AKTIF</strong> dan dapat kembali mengakses fitur sesuai perannya ({user.platformRole}).
                </p>
              </>
            ) : (
              <>
                <p className="font-semibold">Pencabutan Akses Seketika</p>
                <p>
                  Pengguna akan langsung kehilangan akses ke Control Center, workspace, API backend, dan database Firestore meskipun masih memiliki sesi login aktif.
                </p>
              </>
            )}
          </div>
        </div>

        <div>
          <label className="block font-medium mb-1">
            Alasan / Catatan Audit {isDelete ? '(Wajib, min. 3 karakter) *' : '(Opsional)'}
          </label>
          <input
            required={isDelete}
            minLength={isDelete ? 3 : 0}
            maxLength={300}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={
              isDelete
                ? 'Contoh: Staf sudah tidak bertugas pada platform'
                : isActivate
                  ? 'Contoh: Aktivasi kembali akun staf'
                  : 'Contoh: Penangguhan sementara demi keamanan'
            }
            className="w-full px-3 py-2 rounded-xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent"
          />
        </div>

        <div className="flex items-center justify-end gap-2.5 pt-2">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="px-4 py-2 rounded-xl border border-[#D4DFD7] dark:border-[#244435] font-medium"
          >
            Batal
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={submitting || !reasonValid}
            className={`inline-flex items-center gap-2 px-5 py-2 rounded-xl font-semibold text-white disabled:opacity-50 ${
              isDelete
                ? 'bg-red-600 hover:bg-red-700'
                : isActivate
                  ? 'bg-[#0C3B2E] hover:bg-[#145240]'
                  : 'bg-amber-600 hover:bg-amber-700'
            }`}
          >
            {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            {isDelete ? 'Ya, Hapus (Soft Delete)' : isActivate ? 'Ya, Aktifkan' : 'Ya, Nonaktifkan'}
          </button>
        </div>
      </div>
    </MotionModal>
  );
}

/* ============================================================================
 * 7. ApproveTenantRequestModal — Verifikasi Pembayaran Manual & Aktivasi Tenant
 * ========================================================================== */
export function ApproveTenantRequestModal({
  request,
  plans,
  onClose,
  onConfirm,
}: {
  request: TenantRequest | null;
  plans: SubscriptionPlan[];
  onClose: () => void;
  onConfirm: (payload: {
    requestId: string;
    planId: string;
    billingCycle: BillingCycle;
    amount: number;
    startDate: string;
    endDate: string;
    initialStatus: 'active' | 'trial';
    verificationNotes: string;
  }) => Promise<void>;
}) {
  const [planId, setPlanId] = useState('plan_starter');
  const [billingCycle, setBillingCycle] = useState<BillingCycle>('monthly');
  const [amount, setAmount] = useState('0');
  const [startDate, setStartDate] = useState(getTodayJakartaYmd());
  const [endDate, setEndDate] = useState(addDaysToYmd(getTodayJakartaYmd(), 30));
  const [initialStatus, setInitialStatus] = useState<'active' | 'trial'>('active');
  const [verificationNotes, setVerificationNotes] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!request) return;
    const pId = request.planId || plans[0]?.planId || 'plan_starter';
    const cycle: BillingCycle = request.billingCycle === 'annual' ? 'annual' : 'monthly';
    const planObj = plans.find((p) => p.planId === pId);
    const duration = getPlanDurationDays(planObj, cycle);
    const today = getTodayJakartaYmd();
    const defaultAmt =
      typeof request.amount === 'number' && request.amount > 0
        ? request.amount
        : planObj
          ? cycle === 'annual'
            ? planObj.annualPrice
            : planObj.monthlyPrice
          : 0;
    setPlanId(pId);
    setBillingCycle(cycle);
    setAmount(String(defaultAmt));
    setStartDate(today);
    setEndDate(addDaysToYmd(today, duration));
    setInitialStatus('active');
    setVerificationNotes('Pembayaran transfer manual telah diverifikasi via WhatsApp Founder.');
  }, [request, plans]);

  if (!request) return null;

  const recalcFromPlanCycle = (nextPlanId: string, nextCycle: BillingCycle, baseStart: string) => {
    const pObj = plans.find((p) => p.planId === nextPlanId);
    const dur = getPlanDurationDays(pObj, nextCycle);
    if (pObj) {
      setAmount(String(nextCycle === 'annual' ? pObj.annualPrice : pObj.monthlyPrice));
    }
    setEndDate(addDaysToYmd(baseStart || getTodayJakartaYmd(), dur));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onConfirm({
        requestId: request.id,
        planId,
        billingCycle,
        amount: Math.max(0, Number(amount || 0)),
        startDate,
        endDate,
        initialStatus,
        verificationNotes: verificationNotes.trim() || 'Diverifikasi oleh Founder',
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <MotionModal
      open={Boolean(request)}
      title={`Verifikasi Pembayaran & Aktifkan — ${request.companyName}`}
      subtitle={`Ref: ${request.referenceCode || request.id} · Pemohon: ${request.fullName || request.email}`}
      onClose={onClose}
      maxWidthClass="max-w-xl"
    >
      <form onSubmit={handleSubmit} className="space-y-4 text-xs">
        <div className="rounded-xl border border-[#D4DFD7] dark:border-[#244435] bg-[#F5F9F6] dark:bg-[#0F241B] p-3.5 space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">{request.companyName}</span>
            <span className="px-2 py-0.5 rounded-md font-mono text-[11px] bg-white dark:bg-[#163326] border border-[#D4DFD7] dark:border-[#244435]">
              {request.referenceCode || request.id}
            </span>
          </div>
          <div className="text-[#5B6D62] dark:text-[#96AEA0]">
            {request.email} · {request.phone || '-'} · {request.businessType}
          </div>
          {request.whatsappConfirmedAt && (
            <div className="text-[11px] font-medium text-[#0C3B2E] dark:text-[#86C390]">
              Pemohon telah menekan konfirmasi WhatsApp pada {formatJakartaDate(request.whatsappConfirmedAt)}.
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block font-medium mb-1">Paket Langganan *</label>
            <SearchableDropdown
              value={planId}
              onChange={(val) => {
                setPlanId(val);
                recalcFromPlanCycle(val, billingCycle, startDate);
              }}
              options={plans.map((p) => ({
                value: p.planId,
                label: `${p.name} (${formatIdr(p.monthlyPrice)}/bln)`,
              }))}
              placeholder="Pilih paket..."
              searchPlaceholder="Cari paket..."
              ariaLabel="Paket Langganan"
            />
          </div>
          <div>
            <label className="block font-medium mb-1">Siklus Langganan *</label>
            <SearchableDropdown
              value={billingCycle}
              onChange={(val) => {
                const c = val as BillingCycle;
                setBillingCycle(c);
                recalcFromPlanCycle(planId, c, startDate);
              }}
              options={[
                { value: 'monthly', label: 'Bulanan (30 Hari)' },
                { value: 'annual', label: 'Tahunan (365 Hari)' },
              ]}
              placeholder="Pilih siklus..."
              searchPlaceholder="Cari siklus..."
              ariaLabel="Siklus Langganan"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block font-medium mb-1">Tanggal Mulai (WIB) *</label>
            <input
              required
              type="date"
              value={startDate}
              onChange={(e) => {
                setStartDate(e.target.value);
                recalcFromPlanCycle(planId, billingCycle, e.target.value);
              }}
              className="w-full px-3 py-2 rounded-xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono"
            />
          </div>
          <div>
            <label className="block font-medium mb-1">Tanggal Berakhir (WIB) *</label>
            <input
              required
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono"
            />
          </div>
          <div>
            <label className="block font-medium mb-1">Status Awal</label>
            <SearchableDropdown
              value={initialStatus}
              onChange={(val) => setInitialStatus(val as 'active' | 'trial')}
              options={[
                { value: 'active', label: 'Aktif (Lunas)' },
                { value: 'trial', label: 'Trial' },
              ]}
              placeholder="Status..."
              searchPlaceholder="Cari..."
              ariaLabel="Status Awal"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block font-medium mb-1">Nominal Transfer Terverifikasi (IDR)</label>
            <input
              type="number"
              min={0}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono"
            />
          </div>
          <div className="flex flex-col justify-end pb-1 text-[11px] text-[#5B6D62] dark:text-[#96AEA0]">
            <span>Masa aktif: <strong>{formatJakartaDate(startDate)}</strong> s/d <strong>{formatJakartaDate(endDate)}</strong> (WIB).</span>
            <span>Setelah melewati tanggal berakhir, workspace terkunci otomatis oleh aturan server.</span>
          </div>
        </div>

        <div>
          <label className="block font-medium mb-1">Catatan Verifikasi Pembayaran *</label>
          <input
            required
            maxLength={400}
            value={verificationNotes}
            onChange={(e) => setVerificationNotes(e.target.value)}
            placeholder="Contoh: Transfer BCA Rp 499.000 diterima a.n. Budi"
            className="w-full px-3 py-2 rounded-xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent"
          />
        </div>

        <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-[#EBF0EC] dark:border-[#183025]">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="px-4 py-2 rounded-xl border border-[#D4DFD7] dark:border-[#244435] font-medium"
          >
            Batal
          </button>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-[#0C3B2E] text-white font-semibold hover:bg-[#145240] disabled:opacity-50"
          >
            {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            Verifikasi &amp; Aktifkan Workspace
          </button>
        </div>
      </form>
    </MotionModal>
  );
}

/* ============================================================================
 * 8. ManageTenantSubscriptionModal — Perpanjangan & Kontrol Masa Aktif Tenant
 * ========================================================================== */
export function ManageTenantSubscriptionModal({
  tenant,
  plans,
  onClose,
  onSubmit,
}: {
  tenant: Tenant | null;
  plans: SubscriptionPlan[];
  onClose: () => void;
  onSubmit: (payload: {
    tenantId: string;
    mode: 'renew' | 'set_dates' | 'set_status';
    planId?: string;
    billingCycle?: BillingCycle;
    startDate?: string;
    endDate?: string;
    durationDays?: number;
    status?: SubscriptionStatus;
    paymentStatus?: 'unpaid' | 'pending_verification' | 'paid' | 'rejected';
    amount?: number;
    verificationNotes?: string;
    reason?: string;
  }) => Promise<void>;
}) {
  const [mode, setMode] = useState<'renew' | 'set_dates' | 'set_status'>('renew');
  const [planId, setPlanId] = useState('plan_starter');
  const [billingCycle, setBillingCycle] = useState<BillingCycle>('monthly');
  const [durationDays, setDurationDays] = useState('30');
  const [startDate, setStartDate] = useState(getTodayJakartaYmd());
  const [endDate, setEndDate] = useState(addDaysToYmd(getTodayJakartaYmd(), 30));
  const [status, setStatus] = useState<SubscriptionStatus>('active');
  const [amount, setAmount] = useState('0');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!tenant) return;
    const pId = tenant.planId || plans[0]?.planId || 'plan_starter';
    const cycle: BillingCycle = tenant.billingCycle === 'annual' ? 'annual' : 'monthly';
    const planObj = plans.find((p) => p.planId === pId);
    const dur = getPlanDurationDays(planObj, cycle);
    const renewalPreview = computeRenewalDates({
      currentEndAt: tenant.subscriptionEndsAt,
      currentEndTs: tenant.subscriptionEndTs,
      billingCycle: cycle,
      durationDays: dur,
    });
    setMode('renew');
    setPlanId(pId);
    setBillingCycle(cycle);
    setDurationDays(String(dur));
    setStartDate(tenant.subscriptionStartAt || getTodayJakartaYmd());
    setEndDate(renewalPreview.endDateYmd);
    setStatus((tenant.status as SubscriptionStatus) || 'active');
    setAmount(String(planObj ? (cycle === 'annual' ? planObj.annualPrice : planObj.monthlyPrice) : 0));
    setNotes('');
  }, [tenant, plans]);

  if (!tenant) return null;

  const evalSub = evaluateTenantSubscription(tenant);
  const renewalPreview = computeRenewalDates({
    currentEndAt: tenant.subscriptionEndsAt,
    currentEndTs: tenant.subscriptionEndTs,
    billingCycle,
    durationDays: Math.max(1, Number(durationDays || 30)),
  });

  const handlePlanOrCycleChange = (nextPlanId: string, nextCycle: BillingCycle) => {
    const planObj = plans.find((p) => p.planId === nextPlanId);
    const dur = getPlanDurationDays(planObj, nextCycle);
    setPlanId(nextPlanId);
    setBillingCycle(nextCycle);
    setDurationDays(String(dur));
    if (planObj) {
      setAmount(String(nextCycle === 'annual' ? planObj.annualPrice : planObj.monthlyPrice));
    }
    const nextRen = computeRenewalDates({
      currentEndAt: tenant.subscriptionEndsAt,
      currentEndTs: tenant.subscriptionEndTs,
      billingCycle: nextCycle,
      durationDays: dur,
    });
    if (mode === 'renew') {
      setEndDate(nextRen.endDateYmd);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      if (mode === 'renew') {
        await onSubmit({
          tenantId: tenant.tenantId,
          mode: 'renew',
          planId,
          billingCycle,
          durationDays: Math.max(1, Number(durationDays || 30)),
          endDate,
          amount: Math.max(0, Number(amount || 0)),
          verificationNotes: notes.trim() || 'Perpanjangan manual diverifikasi Founder',
          reason: notes.trim() || 'Perpanjangan manual via Founder Control Center',
        });
      } else if (mode === 'set_dates') {
        await onSubmit({
          tenantId: tenant.tenantId,
          mode: 'set_dates',
          planId,
          billingCycle,
          startDate,
          endDate,
          status,
          paymentStatus: Number(amount || 0) > 0 ? 'paid' : undefined,
          amount: Math.max(0, Number(amount || 0)),
          reason: notes.trim() || 'Penyesuaian periode langganan manual oleh Founder',
        });
      } else {
        await onSubmit({
          tenantId: tenant.tenantId,
          mode: 'set_status',
          planId,
          billingCycle,
          status,
          reason: notes.trim() || `Perubahan status langganan ke ${status}`,
        });
      }
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <MotionModal
      open={Boolean(tenant)}
      title={`Kelola Langganan — ${tenant.name}`}
      subtitle={`ID: ${tenant.tenantId} · Status Efektif: ${evalSub.effectiveStatus.toUpperCase()} · Berakhir: ${evalSub.endDateLabel}`}
      onClose={onClose}
      maxWidthClass="max-w-xl"
    >
      <form onSubmit={handleSubmit} className="space-y-4 text-xs">
        <div className="rounded-xl border border-[#D4DFD7] dark:border-[#244435] bg-[#F5F9F6] dark:bg-[#0F241B] p-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">
              Periode Saat Ini: {evalSub.startDateLabel} — {evalSub.endDateLabel} (WIB)
            </div>
            <div className="text-[11px] text-[#5B6D62] dark:text-[#96AEA0]">
              {evalSub.isProtected
                ? 'Tenant Utama Platform (dilindungi dari auto-lock).'
                : evalSub.isExpired
                  ? 'Langganan sudah kedaluwarsa — workspace terkunci otomatis tanpa menghapus data.'
                  : evalSub.daysRemaining !== null
                    ? `Sisa masa aktif: ${evalSub.daysRemaining} hari.`
                    : 'Tanggal berakhir belum ditetapkan.'}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#EEF3EF] dark:bg-[#13261E]">
          {(
            [
              ['renew', 'Perpanjang Manual'],
              ['set_dates', 'Atur Tanggal'],
              ['set_status', 'Ubah Status'],
            ] as const
          ).map(([mKey, mLabel]) => (
            <button
              key={mKey}
              type="button"
              onClick={() => setMode(mKey)}
              className={`py-2 px-2 rounded-lg font-semibold transition-colors ${
                mode === mKey
                  ? 'bg-[#0C3B2E] text-white shadow-sm'
                  : 'text-[#4B5F54] dark:text-[#9CB2A5] hover:text-[#0C3B2E]'
              }`}
            >
              {mLabel}
            </button>
          ))}
        </div>

        {mode !== 'set_status' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium mb-1">Paket Langganan</label>
              <SearchableDropdown
                value={planId}
                onChange={(val) => handlePlanOrCycleChange(val, billingCycle)}
                options={plans.map((p) => ({
                  value: p.planId,
                  label: `${p.name} (${formatIdr(p.monthlyPrice)}/bln)`,
                }))}
                placeholder="Pilih paket..."
                searchPlaceholder="Cari paket..."
                ariaLabel="Paket Langganan"
              />
            </div>
            <div>
              <label className="block font-medium mb-1">Siklus Langganan</label>
              <SearchableDropdown
                value={billingCycle}
                onChange={(val) => handlePlanOrCycleChange(planId, val as BillingCycle)}
                options={[
                  { value: 'monthly', label: 'Bulanan (30 Hari)' },
                  { value: 'annual', label: 'Tahunan (365 Hari)' },
                ]}
                placeholder="Pilih siklus..."
                searchPlaceholder="Cari siklus..."
                ariaLabel="Siklus Langganan"
              />
            </div>
          </div>
        )}

        {mode === 'renew' && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-medium mb-1">Tambah Durasi (Hari)</label>
                <input
                  type="number"
                  min={1}
                  max={1095}
                  value={durationDays}
                  onChange={(e) => {
                    setDurationDays(e.target.value);
                    const next = computeRenewalDates({
                      currentEndAt: tenant.subscriptionEndsAt,
                      currentEndTs: tenant.subscriptionEndTs,
                      billingCycle,
                      durationDays: Math.max(1, Number(e.target.value || 30)),
                    });
                    setEndDate(next.endDateYmd);
                  }}
                  className="w-full px-3 py-2 rounded-xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Berakhir Baru (WIB) *</label>
                <input
                  required
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Nominal Transfer (IDR)</label>
                <input
                  type="number"
                  min={0}
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono"
                />
              </div>
            </div>
            <div className="rounded-xl border border-[#C6DFCB] dark:border-[#1E4735] bg-[#F2F8F3] dark:bg-[#0F261C] p-3 text-[11px] text-[#0C3B2E] dark:text-[#C5E4CC]">
              {renewalPreview.preservedRemainingDays
                ? `Sisa hari aktif tenant tetap dipertahankan dan ditambahkan +${durationDays} hari hingga ${formatJakartaDate(endDate)} WIB. Status langsung kembali AKTIF & LUNAS.`
                : `Tenant sudah kedaluwarsa/belum memiliki sisa aktif — perpanjangan dihitung mulai hari ini hingga ${formatJakartaDate(endDate)} WIB dan membuka kembali kunci workspace secara otomatis.`}
            </div>
          </div>
        )}

        {mode === 'set_dates' && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block font-medium mb-1">Tanggal Mulai (WIB) *</label>
              <input
                required
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono"
              />
            </div>
            <div>
              <label className="block font-medium mb-1">Tanggal Berakhir (WIB) *</label>
              <input
                required
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono"
              />
            </div>
            <div>
              <label className="block font-medium mb-1">Status Langganan</label>
              <SearchableDropdown
                value={status}
                onChange={(val) => setStatus(val as SubscriptionStatus)}
                options={[
                  { value: 'active', label: 'Aktif' },
                  { value: 'trial', label: 'Trial' },
                  { value: 'expired', label: 'Kedaluwarsa (Lock)' },
                  { value: 'suspended', label: 'Ditangguhkan (Lock)' },
                  { value: 'inactive', label: 'Nonaktif (Lock)' },
                ]}
                placeholder="Pilih status..."
                searchPlaceholder="Cari status..."
                ariaLabel="Status Langganan"
              />
            </div>
          </div>
        )}

        {mode === 'set_status' && (
          <div className="space-y-3">
            <div>
              <label className="block font-medium mb-1">Status Operasional &amp; Langganan *</label>
              <SearchableDropdown
                value={status}
                onChange={(val) => setStatus(val as SubscriptionStatus)}
                options={[
                  { value: 'active', label: 'Aktif (Akses Terbuka)' },
                  { value: 'trial', label: 'Trial (Akses Terbuka)' },
                  { value: 'expired', label: 'Kedaluwarsa / Expired (Kunci Workspace)' },
                  { value: 'suspended', label: 'Ditangguhkan / Suspended (Kunci Workspace)' },
                  { value: 'inactive', label: 'Nonaktif / Inactive (Kunci Workspace)' },
                  { value: 'cancelled', label: 'Dibatalkan / Cancelled (Kunci Workspace)' },
                ]}
                placeholder="Pilih status..."
                searchPlaceholder="Cari status..."
                ariaLabel="Status Operasional"
              />
            </div>
            <p className="text-[11px] text-[#5B6D62] dark:text-[#96AEA0]">
              Mengunci workspace (Expired/Suspended/Inactive/Cancelled) TIDAK menghapus data operasional maupun akun pengguna tenant.
            </p>
          </div>
        )}

        <div>
          <label className="block font-medium mb-1">Catatan Audit / Referensi Pembayaran</label>
          <input
            maxLength={400}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Contoh: Transfer perpanjangan 30 hari dikonfirmasi via WhatsApp"
            className="w-full px-3 py-2 rounded-xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent"
          />
        </div>

        <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-[#EBF0EC] dark:border-[#183025]">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="px-4 py-2 rounded-xl border border-[#D4DFD7] dark:border-[#244435] font-medium"
          >
            Batal
          </button>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-[#0C3B2E] text-white font-semibold hover:bg-[#145240] disabled:opacity-50"
          >
            {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            {mode === 'renew' ? 'Simpan Perpanjangan & Aktifkan' : 'Simpan Perubahan Langganan'}
          </button>
        </div>
      </form>
    </MotionModal>
  );
}

export { Pencil, CheckCircle2, Ban, Trash2, CalendarClock, RefreshCw };

