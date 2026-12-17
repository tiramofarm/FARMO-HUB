import React, { useState } from 'react';
import { motion, useMotionValue, useSpring } from 'motion/react';
import {
  AlertTriangle,
  ArrowRight,
  Ban,
  Building2,
  CheckCircle2,
  Copy,
  Info,
  Lock,
  Plus,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react';
import { FIREBASE_PROJECT_ID, getFirebaseAuthErrorDetails, signInWithGoogle } from '../firebase';
import type { PlatformSetting, PlatformUser, SubscriptionPlan, Tenant, TenantMembership, TenantRequest } from '../types/farmo';
import type { RegistrationEligibilityResult } from '../services/governanceService';
import { formatIdr } from '../lib/formatters';
import { useMotionSettings } from '../context/MotionContext';
import { MotionButton, MotionCard, MotionModal } from './motion/MotionPrimitives';
import { BrandLogo } from './branding/BrandLogo';
import { AppIcon } from './branding/AppIcon';
import { TenantLogo } from './branding/TenantLogo';
import { PWAInstallButton } from './branding/PWAInstallButton';
import { SearchableDropdown } from './shared/SearchableDropdown';

function formatTenantRoleLabel(role: string): string {
  switch (role) {
    case 'tenant_super_admin':
      return 'Super Admin';
    case 'admin':
      return 'Admin';
    case 'finance':
      return 'Finance';
    case 'pengelola':
      return 'Pengelola';
    case 'investor':
      return 'Investor';
    case 'anggota':
      return 'Anggota';
    default:
      return role
        .split('_')
        .map((part) => (part ? part[0].toUpperCase() + part.slice(1) : ''))
        .join(' ');
  }
}

function formatPlatformRoleSubtitle(role?: string): string {
  switch (role) {
    case 'founder':
      return 'Founder · Platform Owner';
    case 'platform_admin':
      return 'Platform Admin';
    case 'support_admin':
      return 'Support Admin';
    default:
      return 'Workspace Member';
  }
}

function formatPlanLabel(planId: string | undefined, plans: SubscriptionPlan[]): string | null {
  if (!planId) return null;
  const matched = plans.find((p) => p.planId === planId);
  const raw = (matched?.name || planId)
    .replace(/^FARMO\s+/i, '')
    .replace(/^plan_/i, '')
    .trim();
  if (!raw) return null;
  return raw
    .split(/[\s_-]+/)
    .map((word) => (word ? word[0].toUpperCase() + word.slice(1).toLowerCase() : ''))
    .join(' ');
}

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
      <div className="min-h-screen bg-[#F8FAF9] dark:bg-[#07130E] text-[#111C17] dark:text-[#EDF3EF] flex flex-col">
        <header className="w-full bg-white/95 dark:bg-[#0D1E17]/95 backdrop-blur-xl border-b border-[#E5ECE7] dark:border-[#1B3529] rounded-b-[20px] shadow-[0_4px_20px_-6px_rgba(10,49,38,0.08)]">
          <div className="max-w-6xl mx-auto px-5 sm:px-8 h-16 sm:h-[72px] flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <AppIcon size="sm" className="rounded-xl shadow-[0_2px_8px_rgba(10,49,38,0.16)]" />
              <div className="min-w-0">
                <div className="text-sm sm:text-[15px] font-bold tracking-tight text-[#0A3126] dark:text-[#EAF3ED] leading-tight truncate">
                  FARMO HUB
                </div>
                <div className="text-[11px] sm:text-xs text-[#617569] dark:text-[#8FA89A] leading-tight truncate">
                  Integrated Mushroom System
                </div>
              </div>
            </div>
            <MotionButton
              type="button"
              onClick={onSignOut}
              className="px-4 py-2 text-xs font-semibold rounded-xl border border-[#DCE5DF] dark:border-[#244435] bg-white dark:bg-[#10241C] text-[#0A3126] dark:text-[#EAF3ED] hover:bg-[#F2F6F3] dark:hover:bg-[#173227] transition-colors whitespace-nowrap shrink-0"
            >
              Keluar
            </MotionButton>
          </div>
        </header>
        <main className="flex-1 flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white/95 dark:bg-[#0D1E17]/95 border border-red-200/80 dark:border-red-900/60 rounded-[28px] p-8 text-center space-y-4 shadow-[0_24px_64px_-20px_rgba(10,49,38,0.12)]">
            <div className="w-12 h-12 rounded-2xl bg-red-50 dark:bg-red-950/50 text-red-600 dark:text-red-400 flex items-center justify-center mx-auto">
              <Ban className="w-6 h-6" />
            </div>
            <h1 className="text-xl font-bold text-[#0A3126] dark:text-[#EAF3ED]">
              Akun Platform Dinonaktifkan
            </h1>
            <p className="text-sm text-[#5B6D62] dark:text-[#96AEA0] leading-relaxed">
              Akun <strong>{userEmail}</strong> saat ini berada dalam status{' '}
              <strong>{platformUser?.deleted ? 'Dihapus (Soft Delete)' : 'Nonaktif'}</strong> oleh administrator platform FARMO HUB. Seluruh akses workspace dan Control Center telah dicabut.
            </p>
            <p className="text-xs text-[#6B7E72] dark:text-[#849B8D]">
              Hubungi Founder atau Platform Administrator jika Anda memerlukan aktivasi kembali.
            </p>
            <MotionButton
              type="button"
              onClick={onSignOut}
              className="w-full px-4 py-2.5 text-xs font-semibold rounded-xl bg-[#0A3126] text-white hover:bg-[#134A3B] transition-colors"
            >
              Keluar dari Akun
            </MotionButton>
          </div>
        </main>
      </div>
    );
  }

  if (userEmail && authReady) {
    const quotaLabel = !canRegisterTenant
      ? localPendingReq && !localOwnedTenant
        ? 'Kuota: 1/1 Permohonan Diproses'
        : 'Kuota: 1/1 Tenant Aktif'
      : 'Kuota: 0/1 Tenant';

    const quotaDotClass = !canRegisterTenant
      ? localPendingReq && !localOwnedTenant
        ? 'bg-[#C48B45]'
        : 'bg-[#1D9A64]'
      : 'bg-[#6D9773]';

    return (
      <div className="min-h-screen flex flex-col bg-[#F8FAF9] dark:bg-[#07130E] bg-[radial-gradient(ellipse_at_top,_rgba(109,151,115,0.09)_0%,_rgba(248,250,249,0)_62%)] dark:bg-[radial-gradient(ellipse_at_top,_rgba(109,151,115,0.10)_0%,_rgba(7,19,14,0)_62%)] text-[#111C17] dark:text-[#EDF3EF]">
        {/* Minimalist macOS-inspired Rounded Top Navbar */}
        <header className="sticky top-0 z-30 w-full bg-white/95 dark:bg-[#0D1E17]/95 backdrop-blur-xl border-b border-[#E5ECE7] dark:border-[#1B3529] rounded-b-[20px] shadow-[0_6px_24px_-10px_rgba(10,49,38,0.09)]">
          <div className="max-w-6xl mx-auto px-5 sm:px-8 h-16 sm:h-[72px] flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <AppIcon
                size="sm"
                className="rounded-xl shadow-[0_2px_10px_rgba(10,49,38,0.18)]"
              />
              <div className="min-w-0">
                <div className="text-sm sm:text-[15px] font-bold tracking-tight text-[#0A3126] dark:text-[#EAF3ED] leading-tight truncate">
                  FARMO HUB
                </div>
                <div className="text-[11px] sm:text-xs text-[#617569] dark:text-[#8FA89A] leading-tight truncate">
                  Integrated Mushroom System
                </div>
              </div>
            </div>

            <div className="flex items-center gap-3 sm:gap-4 shrink-0">
              <div className="hidden sm:block text-right leading-tight">
                <div className="text-[13px] font-semibold text-[#0A3126] dark:text-[#EAF3ED]">
                  {userEmail}
                </div>
                <div className="text-[11px] text-[#617569] dark:text-[#8FA89A] mt-0.5">
                  {formatPlatformRoleSubtitle(platformUser?.platformRole)}
                </div>
              </div>
              <PWAInstallButton compact />
              <MotionButton
                type="button"
                onClick={onSignOut}
                className="px-4 py-2 text-xs font-semibold rounded-xl border border-[#DCE5DF] dark:border-[#244435] bg-white dark:bg-[#10241C] text-[#0A3126] dark:text-[#EAF3ED] shadow-[0_1px_2px_rgba(10,49,38,0.04)] hover:bg-[#F2F6F3] dark:hover:bg-[#173227] transition-colors whitespace-nowrap shrink-0"
              >
                Keluar
              </MotionButton>
            </div>
          </div>
        </header>

        {/* Centered Floating Workspace Selection Container */}
        <main className="flex-1 flex items-center justify-center px-4 sm:px-6 py-10 sm:py-14">
          <section
            aria-label="Pemilihan Workspace Multi-Tenant"
            className="w-full max-w-[740px] rounded-[28px] bg-white/92 dark:bg-[#0D1E17]/95 backdrop-blur-xl border border-[#E4ECE7] dark:border-[#1B3529] shadow-[0_24px_64px_-20px_rgba(10,49,38,0.12),0_4px_16px_-4px_rgba(10,49,38,0.05)] dark:shadow-[0_24px_64px_-20px_rgba(0,0,0,0.55)] p-6 sm:p-9"
          >
            {/* Header & Quota Pill */}
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
              <div className="min-w-0">
                <p className="text-xs font-medium text-[#6B7E72] dark:text-[#8CA697]">
                  Pemilihan Workspace Multi-Tenant
                </p>
                <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-[#0A3126] dark:text-[#EAF3ED] mt-1 leading-tight">
                  Pilih Workspace
                </h1>
                <p className="text-[13px] sm:text-sm text-[#5B6D62] dark:text-[#96AEA0] mt-1.5 leading-relaxed">
                  Pilih lingkungan kerja untuk mulai mengelola operasional Anda.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 sm:pt-4 shrink-0">
                <div
                  title={registrationBlockedReason || 'Status kuota pendaftaran tenant akun Anda'}
                  className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full text-xs font-medium bg-[#EFF4F1] dark:bg-[#132920] border border-[#DCE5DF] dark:border-[#234133] text-[#1F3A2F] dark:text-[#CBE0D3] whitespace-nowrap"
                >
                  <span className={`w-2 h-2 rounded-full shrink-0 ${quotaDotClass}`} aria-hidden="true" />
                  <span>{quotaLabel}</span>
                </div>

                {canRegisterTenant && (
                  <MotionButton
                    type="button"
                    onClick={() => {
                      setContactEmail(userEmail);
                      setShowRegisterModal(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold bg-[#0A3126] text-white hover:bg-[#134A3B] shadow-[0_4px_12px_-4px_rgba(10,49,38,0.4)] transition-colors whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Daftarkan Perusahaan
                  </MotionButton>
                )}
              </div>
            </div>

            {/* Mobile Account Identity Line */}
            <div className="sm:hidden mt-4 pt-3 border-t border-[#EDF2EF] dark:border-[#162D23] flex items-center justify-between gap-2 text-[11px] text-[#617569] dark:text-[#8FA89A]">
              <span className="font-medium text-[#0A3126] dark:text-[#EAF3ED] truncate">{userEmail}</span>
              <span className="shrink-0">{formatPlatformRoleSubtitle(platformUser?.platformRole)}</span>
            </div>

            {/* Workspace Cards Stack */}
            <div className="mt-7 space-y-4">
              {memberships.map((m) => {
                const t = tenantsMap[m.tenantId];
                const tenantStatus = t?.status || 'active';
                const isOperational = (tenantStatus === 'active' || tenantStatus === 'trial') && !t?.deleted;

                const statusLabel =
                  tenantStatus === 'active'
                    ? 'AKTIF'
                    : tenantStatus === 'trial'
                      ? 'TRIAL'
                      : tenantStatus === 'inactive'
                        ? 'NONAKTIF'
                        : tenantStatus === 'deleted'
                          ? 'DIHAPUS'
                          : tenantStatus === 'suspended'
                            ? 'DITANGGUHKAN'
                            : tenantStatus.toUpperCase();

                const statusBadgeStyle =
                  tenantStatus === 'active'
                    ? 'bg-[#E7F6EE] dark:bg-[#123626] text-[#157A4C] dark:text-[#6EE7B7]'
                    : tenantStatus === 'trial'
                      ? 'bg-[#EAF3FF] dark:bg-[#132B45] text-[#1D5FA7] dark:text-[#7CC4FA]'
                      : tenantStatus === 'deleted'
                        ? 'bg-[#FDECEC] dark:bg-[#3A1717] text-[#B91C1C] dark:text-[#FCA5A5]'
                        : 'bg-[#FDF3E7] dark:bg-[#3A2812] text-[#A96820] dark:text-[#F5B971]';

                const statusDotStyle =
                  tenantStatus === 'active'
                    ? 'bg-[#16A34A]'
                    : tenantStatus === 'trial'
                      ? 'bg-[#2563EB]'
                      : tenantStatus === 'deleted'
                        ? 'bg-[#DC2626]'
                        : 'bg-[#D97706]';

                const planLabel = formatPlanLabel(t?.planId, plans);
                const roleLabel = formatTenantRoleLabel(m.role);

                return (
                  <MotionCard
                    key={m.id}
                    interactive={isOperational}
                    className={`rounded-2xl bg-white dark:bg-[#10241C] border p-4 sm:p-5 transition-all ${
                      isOperational
                        ? 'border-[#E6EEE9] dark:border-[#1E3B2E] shadow-[0_8px_28px_-12px_rgba(10,49,38,0.11),0_2px_6px_-2px_rgba(10,49,38,0.04)] hover:shadow-[0_14px_34px_-12px_rgba(10,49,38,0.16)]'
                        : 'border-amber-200/80 dark:border-amber-900/50 opacity-85 shadow-sm'
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div className="flex items-center gap-4 min-w-0">
                        <TenantLogo
                          tenantName={t?.name || m.tenantId}
                          logoUrl={tenantLogosMap?.[m.tenantId]}
                          size="md"
                          className="w-12 h-12 rounded-xl border-[#E2EAE4] dark:border-[#244435] shadow-[0_2px_8px_rgba(10,49,38,0.06)]"
                        />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2.5">
                            <h2 className="text-base sm:text-[17px] font-bold tracking-tight text-[#0A3126] dark:text-[#EAF3ED] truncate">
                              {t?.name || m.tenantId}
                            </h2>
                            <span
                              className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold tracking-wide shrink-0 ${statusBadgeStyle}`}
                            >
                              <span className={`w-1.5 h-1.5 rounded-full ${statusDotStyle}`} aria-hidden="true" />
                              {statusLabel}
                            </span>
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#617569] dark:text-[#8FA89A]">
                            {planLabel && (
                              <>
                                <span>{planLabel}</span>
                                <span aria-hidden="true" className="text-[#B4C3BA] dark:text-[#3A5A4B]">•</span>
                              </>
                            )}
                            <span>{roleLabel}</span>
                            <span aria-hidden="true" className="text-[#B4C3BA] dark:text-[#3A5A4B]">•</span>
                            <span className="font-mono text-[11.5px]">{m.tenantId}</span>
                          </div>
                        </div>
                      </div>

                      <div className="shrink-0">
                        {isOperational ? (
                          <MotionButton
                            type="button"
                            onClick={() => onSelectTenant(m.tenantId)}
                            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs sm:text-[13px] font-semibold rounded-xl bg-[#0A3126] text-white hover:bg-[#134A3B] shadow-[0_8px_18px_-8px_rgba(10,49,38,0.55)] transition-colors whitespace-nowrap"
                          >
                            Masuk ke Dashboard
                            <ArrowRight className="w-3.5 h-3.5" />
                          </MotionButton>
                        ) : (
                          <div className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-medium rounded-xl bg-[#F3F6F4] dark:bg-[#142920] text-[#6B7E72] dark:text-[#8EA698] border border-[#DCE5DF] dark:border-[#234133] whitespace-nowrap">
                            <Lock className="w-3.5 h-3.5" />
                            Akses Ditutup ({statusLabel})
                          </div>
                        )}
                      </div>
                    </div>
                  </MotionCard>
                );
              })}

              {/* Empty State when user has no workspace memberships yet */}
              {memberships.length === 0 && (
                <div className="rounded-2xl bg-[#F7FAF8] dark:bg-[#0B1A14] border border-dashed border-[#CFDCD4] dark:border-[#234133] p-6 text-center space-y-3">
                  <div className="w-11 h-11 rounded-xl bg-[#E8F0EB] dark:bg-[#152D22] text-[#0A3126] dark:text-[#9FD3AD] flex items-center justify-center mx-auto">
                    <Building2 className="w-5 h-5" />
                  </div>
                  <div className="space-y-1">
                    <h2 className="text-sm font-bold text-[#0A3126] dark:text-[#EAF3ED]">
                      Belum Terhubung ke Workspace
                    </h2>
                    <p className="text-xs text-[#617569] dark:text-[#8FA89A] max-w-md mx-auto leading-relaxed">
                      Daftarkan perusahaan Anda untuk mulai menggunakan FARMO HUB, atau tunggu undangan dari admin perusahaan Anda. Mode aktif:{' '}
                      <strong className="text-[#0A3126] dark:text-[#EAF3ED]">
                        {platformSettings?.registrationMode === 'automatic'
                          ? 'Aktivasi Otomatis'
                          : 'Persetujuan Founder'}
                      </strong>
                      .
                    </p>
                  </div>
                  {canRegisterTenant && (
                    <div className="pt-1">
                      <MotionButton
                        type="button"
                        onClick={() => {
                          setContactEmail(userEmail);
                          setShowRegisterModal(true);
                        }}
                        className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-semibold rounded-xl bg-[#0A3126] text-white hover:bg-[#134A3B] shadow-[0_8px_18px_-8px_rgba(10,49,38,0.45)] transition-colors"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Daftar Perusahaan Sekarang
                      </MotionButton>
                    </div>
                  )}
                </div>
              )}

              {/* Secondary Card — FARMO HUB Control Center (for Platform Staff) */}
              {isPlatformStaff && (
                <div className="rounded-2xl bg-[#F7FAF8] dark:bg-[#0B1A14] border border-[#E4ECE7] dark:border-[#1B3529] p-4 sm:p-5 transition-colors hover:border-[#D2DFD7] dark:hover:border-[#274B3A]">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="flex items-center gap-4 min-w-0">
                      <div className="w-11 h-11 rounded-xl bg-[#E8F0EB] dark:bg-[#152D22] text-[#0A3126] dark:text-[#9FD3AD] flex items-center justify-center shrink-0">
                        <SlidersHorizontal className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <h2 className="text-sm sm:text-[15px] font-bold tracking-tight text-[#0A3126] dark:text-[#EAF3ED] leading-snug">
                          FARMO HUB Control Center
                        </h2>
                        <p className="text-xs text-[#617569] dark:text-[#8FA89A] mt-0.5 leading-relaxed">
                          Konsol tata kelola SaaS, manajemen paket &amp; tenant
                        </p>
                      </div>
                    </div>

                    <div className="shrink-0">
                      <MotionButton
                        type="button"
                        onClick={onEnterFounderCenter}
                        className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs sm:text-[13px] font-semibold rounded-xl bg-white dark:bg-[#10241C] text-[#0A3126] dark:text-[#EAF3ED] border border-[#D8E2DC] dark:border-[#244435] shadow-[0_1px_3px_rgba(10,49,38,0.05)] hover:bg-[#EFF4F1] dark:hover:bg-[#173227] transition-colors whitespace-nowrap"
                      >
                        Buka Console
                        <ArrowRight className="w-3.5 h-3.5" />
                      </MotionButton>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Compact Single-Line Policy Footer Note */}
            <div className="mt-6 pt-5 border-t border-[#EDF2EF] dark:border-[#162D23] flex items-start sm:items-center gap-2 text-xs text-[#617569] dark:text-[#8FA89A]">
              <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 sm:mt-0 text-[#617569] dark:text-[#8FA89A]" />
              <span>
                Kebijakan: 1 akun Google hanya dapat mendaftarkan 1 tenant sebagai Super Admin utama.
              </span>
            </div>
          </section>
        </main>

        {/* Tenant Registration Modal (opened cleanly on demand when user has quota) */}
        <MotionModal
          open={showRegisterModal && canRegisterTenant}
          title="Registrasi Perusahaan / Farm Baru"
          subtitle="Formulir pengajuan tenant baru pada platform FARMO HUB"
          onClose={() => setShowRegisterModal(false)}
          maxWidthClass="max-w-xl"
        >
          <form onSubmit={handleSubmitRegistration} className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#30453A] dark:text-[#B8CCC0] mb-1.5">
                Nama Perusahaan / Farm *
              </label>
              <input
                required
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                placeholder="Contoh: Koperasi Jamur Makmur"
                className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent focus:outline-none focus:ring-2 focus:ring-[#0A3126]/20"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#30453A] dark:text-[#B8CCC0] mb-1.5">
                Email Bisnis *
              </label>
              <input
                required
                type="email"
                value={contactEmail}
                onChange={(e) => setContactEmail(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent focus:outline-none focus:ring-2 focus:ring-[#0A3126]/20"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#30453A] dark:text-[#B8CCC0] mb-1.5">
                Nomor Kontak / WhatsApp
              </label>
              <input
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+62 812..."
                className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent focus:outline-none focus:ring-2 focus:ring-[#0A3126]/20"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#30453A] dark:text-[#B8CCC0] mb-1.5">
                Jenis Usaha Budidaya
              </label>
              <input
                value={businessType}
                onChange={(e) => setBusinessType(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent focus:outline-none focus:ring-2 focus:ring-[#0A3126]/20"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-[#30453A] dark:text-[#B8CCC0] mb-1.5">
                Alamat Lengkap Farm
              </label>
              <input
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Kabupaten, Provinsi"
                className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent focus:outline-none focus:ring-2 focus:ring-[#0A3126]/20"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-[#30453A] dark:text-[#B8CCC0] mb-1.5">
                Pilih Paket Langganan
              </label>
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
            <div className="md:col-span-2 flex justify-end gap-2.5 pt-3 border-t border-[#EDF2EF] dark:border-[#183025]">
              <button
                type="button"
                onClick={() => setShowRegisterModal(false)}
                className="px-4 py-2 text-xs font-medium rounded-xl border border-[#D4DFD7] dark:border-[#244435] hover:bg-[#F2F6F3] dark:hover:bg-[#152B21] transition-colors"
              >
                Batal
              </button>
              <MotionButton
                type="submit"
                motionState={submitting ? 'loading' : 'idle'}
                loadingLabel="Memproses..."
                className="px-5 py-2 text-xs font-semibold rounded-xl bg-[#0A3126] text-white hover:bg-[#134A3B] transition-colors"
              >
                Kirim Pendaftaran Perusahaan
              </MotionButton>
            </div>
          </form>
        </MotionModal>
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
