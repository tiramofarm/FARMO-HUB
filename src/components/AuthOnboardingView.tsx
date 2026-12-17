import React, { useState } from 'react';
import { motion, useMotionValue, useSpring } from 'motion/react';
import { AlertTriangle, ArrowRight, Ban, Building2, CheckCircle2, Copy, Info, Lock, ShieldCheck } from 'lucide-react';
import { FIREBASE_PROJECT_ID, getFirebaseAuthErrorDetails, signInWithGoogle } from '../firebase';
import type { PlatformSetting, PlatformUser, SubscriptionPlan, Tenant, TenantMembership, TenantRequest } from '../types/farmo';
import type { RegistrationEligibilityResult } from '../services/governanceService';
import { formatIdr } from '../lib/formatters';
import { useMotionSettings } from '../context/MotionContext';
import { MotionButton, MotionCard } from './motion/MotionPrimitives';
import { PanelCard } from './ui/Primitives';
import { BrandLogo } from './branding/BrandLogo';
import { AppIcon } from './branding/AppIcon';
import { TenantLogo } from './branding/TenantLogo';
import { PWAInstallButton } from './branding/PWAInstallButton';
import { SearchableDropdown } from './shared/SearchableDropdown';

interface AuthOnboardingViewProps {
  authReady: boolean;
  userEmail: string | null;
  userUid?: string | null;
  platformUser: PlatformUser | null;
  memberships: TenantMembership[];
  tenantsMap: Record<string, Tenant>;
  tenantLogosMap?: Record<string, string>;
  plans: SubscriptionPlan[];
  platformSettings: PlatformSetting | null;
  pendingRequests: TenantRequest[];
  registrationEligibility?: RegistrationEligibilityResult | null;
  onSelectTenant: (tenantId: string) => void;
  onEnterFounderCenter: () => void;
  onRegisterTenant: (data: {
    companyName: string;
    email: string;
    phone: string;
    address: string;
    businessType: string;
    planId: string;
  }) => Promise<void>;
  onSignOut: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

export function AuthOnboardingView({
  authReady,
  userEmail,
  userUid,
  platformUser,
  memberships,
  tenantsMap,
  tenantLogosMap,
  plans,
  platformSettings,
  pendingRequests,
  registrationEligibility,
  onSelectTenant,
  onEnterFounderCenter,
  onRegisterTenant,
  onSignOut,
  onNotify,
}: AuthOnboardingViewProps) {
  const [showRegisterModal, setShowRegisterModal] = useState(false);
  const [companyName, setCompanyName] = useState('');
  const [contactEmail, setContactEmail] = useState(userEmail ?? '');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [businessType, setBusinessType] = useState('Budidaya Jamur Tiram');
  const [selectedPlanId, setSelectedPlanId] = useState(plans[0]?.planId || 'plan_starter');
  const [submitting, setSubmitting] = useState(false);
  const [authError, setAuthError] = useState<{
    userMessage: string;
    isUnauthorizedDomain: boolean;
    hostname: string;
  } | null>(null);
  const { effectiveMode } = useMotionSettings();

  const heroPx = useMotionValue(0);
  const heroPy = useMotionValue(0);
  const heroSpringX = useSpring(heroPx, { stiffness: 140, damping: 24 });
  const heroSpringY = useSpring(heroPy, { stiffness: 140, damping: 24 });

  const handleHeroParallax = (e: React.MouseEvent<HTMLDivElement>) => {
    if (effectiveMode !== 'full') return;
    const rect = e.currentTarget.getBoundingClientRect();
    const nx = ((e.clientX - rect.left) / Math.max(1, rect.width) - 0.5) * -14;
    const ny = ((e.clientY - rect.top) / Math.max(1, rect.height) - 0.5) * -10;
    heroPx.set(nx);
    heroPy.set(ny);
  };

  const handleGoogleLogin = async () => {
    setAuthError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      const details = getFirebaseAuthErrorDetails(err);
      const hostname = typeof window !== 'undefined' ? window.location.hostname : '';
      setAuthError({
        userMessage: details.userMessage,
        isUnauthorizedDomain: details.isUnauthorizedDomain,
        hostname,
      });
      onNotify(details.userMessage, 'error');
    }
  };

  const handleSubmitRegistration = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!companyName.trim() || !contactEmail.trim()) {
      onNotify('Nama perusahaan dan email wajib diisi.', 'error');
      return;
    }
    setSubmitting(true);
    try {
      await onRegisterTenant({
        companyName: companyName.trim(),
        email: contactEmail.trim(),
        phone: phone.trim(),
        address: address.trim(),
        businessType: businessType.trim(),
        planId: selectedPlanId || plans[0]?.planId || 'plan_starter',
      });
      setShowRegisterModal(false);
      setCompanyName('');
      setPhone('');
      setAddress('');
    } finally {
      setSubmitting(false);
    }
  };

  const isAccountDeactivated =
    Boolean(platformUser) && (platformUser?.active === false || platformUser?.deleted === true);

  const isPlatformStaff =
    platformUser &&
    platformUser.active === true &&
    !platformUser.deleted &&
    ['founder', 'platform_admin', 'support_admin'].includes(platformUser.platformRole);

  // Determine Single Tenant Registration Policy eligibility (server-verified + client fallback)
  const localOwnedTenant = Object.values(tenantsMap).find(
    (t) => userUid && t.ownerUid === userUid,
  );
  const localPendingReq = pendingRequests.find((r) => r.status === 'pending');

  const canRegisterTenant = registrationEligibility
    ? registrationEligibility.eligible
    : !localOwnedTenant && !localPendingReq;

  const registrationBlockedReason =
    registrationEligibility?.reason ||
    (localOwnedTenant
      ? `Akun Google ini sudah terdaftar sebagai Super Admin utama pada tenant "${localOwnedTenant.name}". Satu akun Google hanya boleh mendaftarkan satu tenant.`
      : localPendingReq
        ? `Akun Google ini sudah memiliki permohonan pendaftaran tenant "${localPendingReq.companyName}" yang sedang diproses.`
        : null);

  if (userEmail && authReady && isAccountDeactivated) {
    return (
      <div className="min-h-screen bg-[#F6F8F6] dark:bg-[#081510] text-[#111C17] dark:text-[#EDF3EF] flex flex-col">
        <header className="border-b border-[#E2E8E3] dark:border-[#1B3529] bg-white dark:bg-[#0D1E17]">
          <div className="max-w-6xl mx-auto px-6 py-4 flex items-center justify-between gap-6">
            <BrandLogo variant="lockup" size="sm" className="shrink-0" />
            <button
              type="button"
              onClick={onSignOut}
              className="px-4 py-2 text-xs font-medium rounded-lg border border-[#D4DFD7] dark:border-[#244435] hover:bg-[#EFF3F0] dark:hover:bg-[#152B21]"
            >
              Keluar
            </button>
          </div>
        </header>
        <main className="flex-1 flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white dark:bg-[#0D1E17] border border-red-200 dark:border-red-900/60 rounded-2xl p-8 text-center space-y-4 shadow-sm">
            <div className="w-12 h-12 rounded-2xl bg-red-50 dark:bg-red-950/50 text-red-600 dark:text-red-400 flex items-center justify-center mx-auto">
              <Ban className="w-6 h-6" />
            </div>
            <h1 className="text-xl font-bold text-[#0C3B2E] dark:text-[#EAF3ED]">
              Akun Platform Dinonaktifkan
            </h1>
            <p className="text-sm text-[#5B6D62] dark:text-[#96AEA0] leading-relaxed">
              Akun <strong>{userEmail}</strong> saat ini berada dalam status{' '}
              <strong>{platformUser?.deleted ? 'Dihapus (Soft Delete)' : 'Nonaktif'}</strong> oleh administrator platform FARMO HUB. Seluruh akses workspace dan Control Center telah dicabut.
            </p>
            <p className="text-xs text-[#6B7E72] dark:text-[#849B8D]">
              Hubungi Founder atau Platform Administrator jika Anda memerlukan aktivasi kembali.
            </p>
            <button
              type="button"
              onClick={onSignOut}
              className="w-full px-4 py-2.5 text-xs font-semibold rounded-xl bg-[#0C3B2E] text-white hover:bg-[#145240] transition-colors"
            >
              Keluar dari Akun
            </button>
          </div>
        </main>
      </div>
    );
  }

  if (userEmail && authReady) {
    return (
      <div className="min-h-screen bg-[#F6F8F6] dark:bg-[#081510] text-[#111C17] dark:text-[#EDF3EF]">
        <header className="border-b border-[#E2E8E3] dark:border-[#1B3529] bg-white dark:bg-[#0D1E17]">
          <div className="max-w-6xl mx-auto px-6 py-4 flex items-center justify-between gap-6">
            <BrandLogo variant="lockup" size="sm" className="shrink-0" />
            <div className="hidden md:flex items-center gap-4 text-xs text-[#5B6D62] dark:text-[#96AEA0]">
              <span>{userEmail}</span>
              <span aria-hidden="true">·</span>
              <span>{platformUser?.platformRole === 'founder' ? 'Founder / Platform Owner' : 'Workspace Member'}</span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <PWAInstallButton compact />
              <button
                type="button"
                onClick={onSignOut}
                className="px-4 py-2 text-xs font-medium rounded-lg border border-[#D4DFD7] dark:border-[#244435] hover:bg-[#EFF3F0] dark:hover:bg-[#152B21] whitespace-nowrap shrink-0"
              >
                Keluar
              </button>
            </div>
          </div>
        </header>

        <main className="max-w-5xl mx-auto px-6 py-10 space-y-8">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="text-xs font-medium text-[#6D9773]">Pemilihan Workspace Multi-Tenant</p>
              <h1 className="text-2xl font-bold text-[#0C3B2E] dark:text-[#EAF3ED] mt-1">
                Pilih Lingkungan Kerja Perusahaan Anda
              </h1>
              <p className="text-sm text-[#5B6D62] dark:text-[#96AEA0] mt-1">
                Setiap tenant memiliki isolasi data, investor, transaksi, dan laporan yang terpisah.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                if (!canRegisterTenant) {
                  onNotify(
                    registrationBlockedReason ||
                      'Satu akun Google hanya boleh mendaftarkan satu tenant sebagai Super Admin utama.',
                    'error',
                  );
                  return;
                }
                setContactEmail(userEmail);
                setShowRegisterModal(true);
              }}
              disabled={!canRegisterTenant}
              title={
                canRegisterTenant
                  ? 'Daftarkan perusahaan baru'
                  : registrationBlockedReason || 'Kuota pendaftaran 1 akun = 1 tenant sudah terpakai'
              }
              className={`px-4 py-2.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                canRegisterTenant
                  ? 'bg-[#BB8A52] text-white hover:bg-[#A67843]'
                  : 'bg-[#E2E8E3] dark:bg-[#1B3529] text-[#6B7E72] dark:text-[#7E9689] cursor-not-allowed'
              }`}
            >
              {canRegisterTenant ? 'Daftarkan Perusahaan Baru' : 'Kuota 1 Tenant Terpakai'}
            </button>
          </div>

          {!canRegisterTenant && registrationBlockedReason && (
            <div className="rounded-xl border border-[#D4DFD7] dark:border-[#244435] bg-white dark:bg-[#0D1E17] px-4 py-3.5 flex items-start gap-3 text-xs text-[#4B5F54] dark:text-[#A4B9AC]">
              <Info className="w-4 h-4 text-[#BB8A52] shrink-0 mt-0.5" />
              <div className="space-y-1">
                <div className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">
                  Kebijakan Satu Akun Google = Satu Tenant
                </div>
                <p>{registrationBlockedReason}</p>
                <p className="text-[11px] text-[#6B7E72] dark:text-[#849B8D]">
                  Anda tetap dapat diundang dan mengakses tenant perusahaan lain sesuai peran yang diberikan, namun tidak dapat mendaftarkan tenant kedua sebagai Super Admin utama.
                </p>
              </div>
            </div>
          )}

          {isPlatformStaff && (
            <PanelCard
              title="FARMO HUB Control Center"
              subtitle="Konsol tata kelola SaaS untuk Founder, manajemen paket, dan tenant"
              action={
                <button
                  type="button"
                  onClick={onEnterFounderCenter}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-[#0C3B2E] text-white hover:bg-[#145240] transition-colors whitespace-nowrap"
                >
                  Buka Control Center
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              }
            >
              <div className="flex items-center gap-4 text-xs text-[#5B6D62] dark:text-[#96AEA0]">
                <ShieldCheck className="w-4 h-4 text-[#6D9773] shrink-0" />
                <span>
                  Peran Platform: <strong className="text-[#0C3B2E] dark:text-[#EAF3ED]">{platformUser?.platformRole}</strong> ·
                  Akses data bisnis privat pelanggan tetap terlindungi oleh persetujuan dukungan & isolasi tenant.
                </span>
              </div>
            </PanelCard>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {memberships.map((m) => {
              const t = tenantsMap[m.tenantId];
              const tenantStatus = t?.status || 'active';
              const isOperational = (tenantStatus === 'active' || tenantStatus === 'trial') && !t?.deleted;
              const statusLabel =
                tenantStatus === 'active'
                  ? 'Aktif'
                  : tenantStatus === 'trial'
                    ? 'Trial'
                    : tenantStatus === 'inactive'
                      ? 'Nonaktif'
                      : tenantStatus === 'deleted'
                        ? 'Dihapus'
                        : tenantStatus === 'suspended'
                          ? 'Ditangguhkan'
                          : tenantStatus;
              const statusTone = isOperational
                ? 'text-[#0C3B2E] dark:text-[#86C390]'
                : tenantStatus === 'deleted'
                  ? 'text-red-600 dark:text-red-400'
                  : 'text-[#BB8A52]';

              return (
                <MotionCard
                  key={m.id}
                  interactive={isOperational}
                  className={`bg-white dark:bg-[#0D1E17] border rounded-xl p-5 flex flex-col justify-between gap-4 ${
                    isOperational
                      ? 'border-[#E2E8E3] dark:border-[#1B3529]'
                      : 'border-amber-200 dark:border-amber-900/50 opacity-85'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <TenantLogo
                          tenantName={t?.name || m.tenantId}
                          logoUrl={tenantLogosMap?.[m.tenantId]}
                          size="md"
                        />
                        <h3 className="text-base font-bold text-[#0C3B2E] dark:text-[#EAF3ED] truncate">
                          {t?.name || m.tenantId}
                        </h3>
                      </div>
                      <span className={`text-xs font-semibold uppercase shrink-0 ${statusTone}`}>
                        {statusLabel}
                      </span>
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-[#5B6D62] dark:text-[#96AEA0]">
                      <span>ID: {m.tenantId}</span>
                      <span aria-hidden="true">·</span>
                      <span>Peran: {m.role}</span>
                      {t?.planId && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>Paket: {t.planId.replace('plan_', '').toUpperCase()}</span>
                        </>
                      )}
                    </div>
                  </div>
                  {isOperational ? (
                    <MotionButton
                      type="button"
                      onClick={() => onSelectTenant(m.tenantId)}
                      className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-lg bg-[#0C3B2E] text-white hover:bg-[#145240] transition-colors"
                    >
                      Masuk ke Dashboard
                      <ArrowRight className="w-3.5 h-3.5" />
                    </MotionButton>
                  ) : (
                    <div className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-medium rounded-lg bg-[#F1F5F2] dark:bg-[#13261E] text-[#6B7E72] dark:text-[#8EA698] border border-[#DCE5DF] dark:border-[#234133]">
                      <Lock className="w-3.5 h-3.5" />
                      Akses Operasional Ditutup ({statusLabel})
                    </div>
                  )}
                </MotionCard>
              );
            })}
          </div>

          {memberships.length === 0 && (
            <PanelCard
              title="Belum Terhubung ke Workspace"
              subtitle="Daftarkan perusahaan Anda untuk memulai uji coba gratis atau tunggu persetujuan undangan admin."
            >
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                <p className="text-xs text-[#5B6D62] dark:text-[#96AEA0]">
                  Mode registrasi aktif saat ini:{' '}
                  <strong className="text-[#0C3B2E] dark:text-[#EAF3ED]">
                    {platformSettings?.registrationMode === 'automatic'
                      ? 'Aktivasi Otomatis (Langsung Trial)'
                      : 'Persetujuan Founder (Approval Required)'}
                  </strong>
                </p>
                {canRegisterTenant && (
                  <button
                    type="button"
                    onClick={() => {
                      setContactEmail(userEmail);
                      setShowRegisterModal(true);
                    }}
                    className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#0C3B2E] text-white hover:bg-[#145240]"
                  >
                    Daftar Perusahaan Sekarang
                  </button>
                )}
              </div>
            </PanelCard>
          )}

          {pendingRequests.length > 0 && (
            <PanelCard title="Status Permohonan Tenant Anda">
              <div className="divide-y divide-[#EBF0EC] dark:divide-[#183025]">
                {pendingRequests.map((req) => (
                  <div key={req.id} className="py-3 flex items-center justify-between gap-4 text-xs">
                    <div>
                      <div className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">
                        {req.companyName}
                      </div>
                      <div className="text-[#5B6D62] dark:text-[#96AEA0]">
                        {req.businessType} · Paket {req.planId}
                      </div>
                    </div>
                    <span className="font-medium uppercase text-[#BB8A52]">{req.status}</span>
                  </div>
                ))}
              </div>
            </PanelCard>
          )}

          {showRegisterModal && canRegisterTenant && (
            <PanelCard
              title="Registrasi Perusahaan / Farm Baru"
              subtitle="Formulir pengajuan tenant baru pada platform FARMO HUB"
              action={
                <button
                  type="button"
                  onClick={() => setShowRegisterModal(false)}
                  className="text-xs text-[#5B6D62] hover:text-[#0C3B2E]"
                >
                  Tutup
                </button>
              }
            >
              <form onSubmit={handleSubmitRegistration} className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium mb-1">Nama Perusahaan / Farm *</label>
                  <input
                    required
                    value={companyName}
                    onChange={(e) => setCompanyName(e.target.value)}
                    placeholder="Contoh: Koperasi Jamur Makmur"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Email Bisnis *</label>
                  <input
                    required
                    type="email"
                    value={contactEmail}
                    onChange={(e) => setContactEmail(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Nomor Kontak / WhatsApp</label>
                  <input
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+62 812..."
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Jenis Usaha Budidaya</label>
                  <input
                    value={businessType}
                    onChange={(e) => setBusinessType(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-xs font-medium mb-1">Alamat Lengkap Farm</label>
                  <input
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="Kabupaten, Provinsi"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-xs font-medium mb-1">Pilih Paket Langganan</label>
                  <SearchableDropdown
                    value={selectedPlanId}
                    onChange={(val) => setSelectedPlanId(val)}
                    options={
                      plans.length > 0
                        ? plans.map((p) => ({
                            value: p.planId,
                            label: `${p.name} — ${formatIdr(p.monthlyPrice)}/bulan (Trial ${p.trialDays} hari)`,
                          }))
                        : [
                            { value: 'plan_starter', label: 'FARMO STARTER' },
                            { value: 'plan_professional', label: 'FARMO PROFESSIONAL' },
                            { value: 'plan_enterprise', label: 'FARMO ENTERPRISE' },
                          ]
                    }
                    placeholder="Pilih paket langganan..."
                    searchPlaceholder="Cari paket langganan..."
                    ariaLabel="Pilih Paket Langganan"
                  />
                </div>
                <div className="md:col-span-2 flex justify-end gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowRegisterModal(false)}
                    className="px-4 py-2 text-xs font-medium rounded-lg border border-[#D4DFD7] dark:border-[#244435]"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="px-5 py-2 text-xs font-semibold rounded-lg bg-[#0C3B2E] text-white hover:bg-[#145240] disabled:opacity-50"
                  >
                    {submitting ? 'Memproses...' : 'Kirim Pendaftaran Perusahaan'}
                  </button>
                </div>
              </form>
            </PanelCard>
          )}
        </main>
      </div>
    );
  }

  // Public Unauthenticated Landing + Sign-In Portal
  return (
    <div className="min-h-screen bg-[#F6F8F6] dark:bg-[#081510] text-[#111C17] dark:text-[#EDF3EF]">
      {/* Strict 3-Zone Top Bar */}
      <header className="border-b border-[#E2E8E3] dark:border-[#1B3529] bg-white/95 dark:bg-[#0D1E17]/95 backdrop-blur sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-6 py-4 flex items-center justify-between gap-8">
          <a href="#top" className="inline-flex items-center gap-2.5 text-lg font-bold tracking-tight text-[#0C3B2E] dark:text-[#EAF3ED] whitespace-nowrap shrink-0">
            <AppIcon size="xs" />
            <span>FARMO HUB</span>
          </a>
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-[#5B6D62] dark:text-[#96AEA0]">
            <a href="#ekosistem" className="hover:text-[#0C3B2E] dark:hover:text-white whitespace-nowrap shrink-0">Ekosistem</a>
            <a href="#fitur" className="hover:text-[#0C3B2E] dark:hover:text-white whitespace-nowrap shrink-0">Operasional</a>
            <a href="#keuangan" className="hover:text-[#0C3B2E] dark:hover:text-white whitespace-nowrap shrink-0">Akuntansi</a>
            <a href="#paket" className="hover:text-[#0C3B2E] dark:hover:text-white whitespace-nowrap shrink-0">Paket SaaS</a>
          </nav>
          <MotionButton
            type="button"
            onClick={handleGoogleLogin}
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#0C3B2E] text-white hover:bg-[#145240] transition-colors whitespace-nowrap shrink-0"
          >
            Masuk dengan Google
          </MotionButton>
        </div>
      </header>

      <main id="top" className="max-w-7xl mx-auto px-6 py-10 space-y-14">
        {/* Hero 2-Column Split featuring official FARMO HUB logo */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-between bg-white dark:bg-[#0D1E17] border border-[#E2E8E3] dark:border-[#1B3529] rounded-2xl p-8">
            <div className="space-y-5">
              <div className="flex flex-col items-start gap-2">
                <BrandLogo variant="full" size="md" />
                <div className="text-xs font-semibold text-[#6D9773] pt-1">
                  FARMO HUB · Integrated Mushroom Management System
                </div>
              </div>
              <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[#0C3B2E] dark:text-[#EAF3ED] leading-tight" style={{ textWrap: 'balance' }}>
                Platform Smart Farm, Akuntansi &amp; Business Intelligence Jamur Terintegrasi
              </h1>
              <p className="text-sm sm:text-base text-[#5B6D62] dark:text-[#96AEA0] leading-relaxed">
                Satu ekosistem SaaS multi-perusahaan untuk mengelola produksi kumbung, siklus baglog, akuntansi double-entry, profit sharing investor, iklim ESP32, dan analisis FARMO AI.
              </p>
            </div>

            <div className="pt-8 space-y-4">
              <div className="flex flex-wrap items-center gap-3">
                <MotionButton
                  type="button"
                  onClick={handleGoogleLogin}
                  className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold rounded-xl bg-[#0C3B2E] text-white hover:bg-[#145240] transition-colors"
                >
                  Masuk / Daftar Perusahaan
                  <ArrowRight className="w-4 h-4" />
                </MotionButton>
                <PWAInstallButton />
              </div>
              <p className="text-xs text-[#6B7E72] dark:text-[#849B8D]">
                Isolasi tenant penuh berbasis Cloud Firestore · Role-Based Access Control · Rekonsiliasi &amp; Audit Log
              </p>

              {authError && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-200 dark:border-red-900 bg-red-50/90 dark:bg-red-950/40 p-4 text-xs text-red-900 dark:text-red-200 space-y-2"
                >
                  <div className="flex items-start gap-2 font-semibold">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600 dark:text-red-400" />
                    <span>{authError.userMessage}</span>
                  </div>
                  {authError.isUnauthorizedDomain && authError.hostname && (
                    <div className="space-y-1.5 pl-6 text-[11px] leading-relaxed">
                      <p>
                        Buka <strong>Firebase Console</strong> → Project{' '}
                        <code className="font-mono font-semibold">{FIREBASE_PROJECT_ID}</code> →{' '}
                        <strong>Authentication</strong> → <strong>Settings</strong> →{' '}
                        <strong>Authorized domains</strong> → klik <strong>Add domain</strong>, lalu tambahkan:
                      </p>
                      <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white/80 dark:bg-[#0D1E17] border border-red-200 dark:border-red-800">
                        <code className="font-mono font-semibold select-all truncate">
                          {authError.hostname}
                        </code>
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard?.writeText(authError.hostname);
                            onNotify(`Domain ${authError.hostname} disalin.`);
                          }}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium bg-red-100 dark:bg-red-900/50 hover:bg-red-200 dark:hover:bg-red-900 shrink-0"
                        >
                          <Copy className="w-3 h-3" />
                          Salin
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          <div
            onMouseMove={handleHeroParallax}
            onMouseLeave={() => {
              heroPx.set(0);
              heroPy.set(0);
            }}
            className="lg:col-span-6 rounded-2xl overflow-hidden border border-[#E2E8E3] dark:border-[#1B3529] bg-[#0C3B2E] relative min-h-[320px]"
          >
            <motion.img
              src="/src/assets/images/hero_mushroom_farm_1797429290569.jpg"
              alt="Budidaya Jamur Pintar FARMO HUB"
              referrerPolicy="no-referrer"
              style={
                effectiveMode === 'full'
                  ? { x: heroSpringX, y: heroSpringY, scale: 1.05 }
                  : undefined
              }
              className="w-full h-full object-cover will-change-transform"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/20 to-transparent flex items-end p-6">
              <div className="text-white space-y-1">
                <div className="text-xs font-medium text-[#E5C59A]">
                  RECORD → PROCESS → ANALYZE → PREDICT → RECOMMEND
                </div>
                <div className="text-sm font-semibold">
                  Tiramo Farm &amp; Mitra Agribisnis Jamur Indonesia
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Full-Width 4-Column Proof Strip */}
        <section id="ekosistem" className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white dark:bg-[#0D1E17] border border-[#E2E8E3] dark:border-[#1B3529] rounded-xl p-5">
            <div className="text-2xl font-bold font-mono text-[#0C3B2E] dark:text-[#86C390]">17 Sheet</div>
            <div className="text-xs text-[#5B6D62] dark:text-[#96AEA0] mt-1">Kompatibel Ekspor &amp; Impor Workbook IMS</div>
          </div>
          <div className="bg-white dark:bg-[#0D1E17] border border-[#E2E8E3] dark:border-[#1B3529] rounded-xl p-5">
            <div className="text-2xl font-bold font-mono text-[#0C3B2E] dark:text-[#86C390]">Double-Entry</div>
            <div className="text-xs text-[#5B6D62] dark:text-[#96AEA0] mt-1">Jurnal Otomatis, Cost/KG, BEP &amp; Cash Flow</div>
          </div>
          <div className="bg-white dark:bg-[#0D1E17] border border-[#E2E8E3] dark:border-[#1B3529] rounded-xl p-5">
            <div className="text-2xl font-bold font-mono text-[#0C3B2E] dark:text-[#86C390]">Multi-Tenant</div>
            <div className="text-xs text-[#5B6D62] dark:text-[#96AEA0] mt-1">Isolasi Data Privat Antar Perusahaan</div>
          </div>
          <div className="bg-white dark:bg-[#0D1E17] border border-[#E2E8E3] dark:border-[#1B3529] rounded-xl p-5">
            <div className="text-2xl font-bold font-mono text-[#BB8A52]">FARMO AI</div>
            <div className="text-xs text-[#5B6D62] dark:text-[#96AEA0] mt-1">Analis Keuangan, Panen &amp; Anomali Real-Time</div>
          </div>
        </section>

        {/* Operational Pillars */}
        <section id="fitur" className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="bg-white dark:bg-[#0D1E17] border border-[#E2E8E3] dark:border-[#1B3529] rounded-xl p-6 space-y-2">
            <Building2 className="w-5 h-5 text-[#6D9773]" />
            <h3 className="text-base font-bold text-[#0C3B2E] dark:text-[#EAF3ED]">Operasional Kumbung &amp; Baglog</h3>
            <p className="text-xs text-[#5B6D62] dark:text-[#96AEA0] leading-relaxed">
              Pantau panen harian per rak &amp; grade A/B/C, umur baglog, tingkat kegagalan, suhu &amp; kelembapan ESP32, serta upah pekerja berbasis harian &amp; kg.
            </p>
          </div>
          <div id="keuangan" className="bg-white dark:bg-[#0D1E17] border border-[#E2E8E3] dark:border-[#1B3529] rounded-xl p-6 space-y-2">
            <CheckCircle2 className="w-5 h-5 text-[#6D9773]" />
            <h3 className="text-base font-bold text-[#0C3B2E] dark:text-[#EAF3ED]">Akuntansi, Investor &amp; Profit Sharing</h3>
            <p className="text-xs text-[#5B6D62] dark:text-[#96AEA0] leading-relaxed">
              Satu input transaksi terhubung ke OPEX, CAPEX, penyusutan, dan jurnal. Dilengkapi portal privat investor, Zakat 2,5%, dan laba ditahan.
            </p>
          </div>
          <div className="bg-white dark:bg-[#0D1E17] border border-[#E2E8E3] dark:border-[#1B3529] rounded-xl p-6 space-y-2">
            <ShieldCheck className="w-5 h-5 text-[#BB8A52]" />
            <h3 className="text-base font-bold text-[#0C3B2E] dark:text-[#EAF3ED]">Tata Kelola SaaS &amp; Persetujuan</h3>
            <p className="text-xs text-[#5B6D62] dark:text-[#96AEA0] leading-relaxed">
              Kendali penuh Founder Control Center untuk paket langganan, onboarding tenant, feature flags, audit log, dan izin dukungan berbatas waktu.
            </p>
          </div>
        </section>

        {/* SaaS Tier Overview */}
        <section id="paket" className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {[
            {
              name: 'FARMO STARTER',
              target: 'Untuk petani & usaha skala kecil',
              desc: 'Transaksi, Produksi, Baglog, Penjualan, OPEX, CAPEX, Dashboard Dasar, dan Ekspor Excel/PDF.',
            },
            {
              name: 'FARMO PROFESSIONAL',
              target: 'Untuk usaha jamur berkembang',
              desc: 'Semua fitur Starter + Investor Management, Profit Sharing, Financial Intelligence, Inventory, CRM, Budget & Approval.',
            },
            {
              name: 'FARMO ENTERPRISE',
              target: 'Untuk perusahaan & farm skala besar',
              desc: 'Semua fitur Professional + FARMO AI, Production Forecasting, IoT ESP32, Multi-lokasi & Dedicated Support.',
            },
          ].map((tier) => (
            <div key={tier.name} className="bg-white dark:bg-[#0D1E17] border border-[#E2E8E3] dark:border-[#1B3529] rounded-xl p-6 flex flex-col justify-between gap-4">
              <div>
                <div className="text-xs font-medium text-[#6D9773]">{tier.target}</div>
                <h3 className="text-lg font-bold text-[#0C3B2E] dark:text-[#EAF3ED] mt-1">{tier.name}</h3>
                <p className="text-xs text-[#5B6D62] dark:text-[#96AEA0] mt-2 leading-relaxed">{tier.desc}</p>
              </div>
              <button
                type="button"
                onClick={handleGoogleLogin}
                className="w-full py-2.5 text-xs font-semibold rounded-lg border border-[#0C3B2E] text-[#0C3B2E] dark:border-[#6D9773] dark:text-[#86C390] hover:bg-[#0C3B2E] hover:text-white transition-colors"
              >
                Mulai Trial Gratis
              </button>
            </div>
          ))}
        </section>
      </main>
    </div>
  );
}
