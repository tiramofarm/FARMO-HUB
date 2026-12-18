import React, { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Ban,
  Building2,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  ExternalLink,
  Info,
  Lock,
  MessageCircle,
  Plus,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react';
import { FIREBASE_PROJECT_ID, getFirebaseAuthErrorDetails, signInWithGoogle } from '../firebase';
import { FARMO_BRAND } from '../config/branding';
import type {
  PlatformSetting,
  PlatformUser,
  SubscriptionPlan,
  Tenant,
  TenantMembership,
  TenantRequest,
} from '../types/farmo';
import {
  confirmManualPaymentViaApi,
  type RegisterTenantResult,
  type RegistrationEligibilityResult,
} from '../services/governanceService';
import { formatIdr } from '../lib/formatters';
import {
  buildFounderWhatsAppUrl,
  evaluateTenantSubscription,
} from '../lib/subscriptionUtils';
import { MotionButton, MotionCard, MotionModal } from './motion/MotionPrimitives';
import { AppIcon } from './branding/AppIcon';
import { TenantLogo } from './branding/TenantLogo';
import { PWAInstallButton } from './branding/PWAInstallButton';
import { SearchableDropdown } from './shared/SearchableDropdown';

type OnboardingStep = 'landing' | 'profile' | 'plans' | 'success';
type BillingCycle = 'monthly' | 'annual';
type FooterInfoTopic = 'ekosistem' | 'operasional' | 'akuntansi';

type RegistrationResult = RegisterTenantResult;

interface CompletedRegistrationSummary {
  companyName: string;
  businessType: string;
  email: string;
  planId: string;
  planName: string;
  billingCycle: BillingCycle;
  amount: number;
  mode: 'automatic' | 'approval_required';
  tenantId?: string;
  requestId?: string;
  referenceCode?: string;
  status?: string;
  paymentConfirmed?: boolean;
}

interface PlanCardMeta {
  planId: string;
  shortLabel: string;
  name: string;
  subtitle: string;
  monthlyPrice: number;
  annualPrice: number;
  billingCaption: string;
  popular?: boolean;
  ctaLabel: string;
  features: string[];
}

const DEFAULT_ONBOARDING_PLANS: PlanCardMeta[] = [
  {
    planId: 'plan_starter',
    shortLabel: 'Starter',
    name: 'FARMO STARTER',
    subtitle: 'Untuk petani & usaha skala kecil',
    monthlyPrice: 149000,
    annualPrice: 1430400,
    billingCaption: 'atau billed annually',
    ctaLabel: 'Pilih Starter',
    features: [
      'Transaksi & Produksi',
      'Siklus Baglog & Kumbung',
      'Penjualan & OPEX/CAPEX',
      'Dashboard Dasar',
      'Ekspor Excel/PDF',
    ],
  },
  {
    planId: 'plan_professional',
    shortLabel: 'Professional',
    name: 'FARMO PROFESSIONAL',
    subtitle: 'Untuk usaha jamur berkembang',
    monthlyPrice: 349000,
    annualPrice: 3350400,
    billingCaption: 'atau billed annually',
    popular: true,
    ctaLabel: 'Pilih Professional',
    features: [
      'Semua fitur Starter',
      'Investor Management & Profit Sharing',
      'Financial Intelligence & Cash Flow',
      'Inventory & CRM',
      'Budget & Approval',
    ],
  },
  {
    planId: 'plan_enterprise',
    shortLabel: 'Enterprise',
    name: 'FARMO ENTERPRISE',
    subtitle: 'Untuk perusahaan & farm skala besar',
    monthlyPrice: 899000,
    annualPrice: 8630400,
    billingCaption: 'atau custom/billed annually',
    ctaLabel: 'Pilih Enterprise',
    features: [
      'Semua fitur Professional',
      'Analisis FARMO AI',
      'Production Forecasting',
      'IoT Iklim ESP32',
      'Multi-lokasi & Dedicated Support',
    ],
  },
];

const BUSINESS_TYPE_OPTIONS = [
  { value: 'Budidaya Jamur Tiram', label: 'Budidaya Jamur Tiram' },
  { value: 'Budidaya Jamur Kuping', label: 'Budidaya Jamur Kuping' },
  { value: 'Budidaya Jamur Merang', label: 'Budidaya Jamur Merang' },
  { value: 'Budidaya Jamur Shiitake', label: 'Budidaya Jamur Shiitake' },
  { value: 'Budidaya Jamur Enoki', label: 'Budidaya Jamur Enoki' },
  { value: 'Budidaya Multi-Komoditas Jamur', label: 'Budidaya Multi-Komoditas Jamur' },
  { value: 'Produksi Baglog & Bibit Jamur', label: 'Produksi Baglog & Bibit Jamur' },
  { value: 'Koperasi & Distributor Jamur', label: 'Koperasi & Distributor Jamur' },
];

const FOOTER_TOPIC_CONTENT: Record<
  FooterInfoTopic,
  {
    title: string;
    subtitle: string;
    points: Array<{ heading: string; detail: string }>;
  }
> = {
  ekosistem: {
    title: 'Ekosistem FARMO HUB',
    subtitle: 'Arsitektur SaaS multi-tenant terisolasi untuk agribisnis jamur modern Indonesia.',
    points: [
      {
        heading: 'Isolasi Data Multi-Tenant',
        detail:
          'Setiap perusahaan memiliki workspace dan penyimpanan Cloud Firestore terpisah dengan Role-Based Access Control (RBAC).',
      },
      {
        heading: 'Kompatibel 17 Sheet Workbook IMS',
        detail:
          'Dukungan ekspor & impor penuh laporan operasional, neraca, panen, dan distribusi hasil ke format Excel/PDF.',
      },
      {
        heading: 'Backup Terenkripsi & Pemulihan Data',
        detail:
          'Integrasi Google Drive Backup AES-256-GCM, snapshot lokal SHA-256, serta audit log immutable.',
      },
    ],
  },
  operasional: {
    title: 'Operasional Kumbung & Smart Farm',
    subtitle: 'Pantau seluruh siklus produksi jamur dari inokulasi baglog hingga panen harian.',
    points: [
      {
        heading: 'Manajemen Siklus Baglog & Kumbung',
        detail:
          'Lacak batch baglog, umur kumbung, tingkat kegagalan, serta pencatatan panen grade A/B/C per rak.',
      },
      {
        heading: 'Monitoring Iklim IoT ESP32',
        detail:
          'Pantau suhu ruangan, kelembapan relatif (RH), dan anomali lingkungan kumbung secara terukur.',
      },
      {
        heading: 'Gudang, Penjualan & Upah Pekerja',
        detail:
          'Kelola stok bahan baku, pembelian (PR/PO), invoice pelanggan CRM, serta payroll harian/berbasis kilogram.',
      },
    ],
  },
  akuntansi: {
    title: 'Akuntansi Double-Entry & Profit Sharing',
    subtitle: 'Satu input transaksi terhubung otomatis ke buku besar, arus kas, dan laporan investor.',
    points: [
      {
        heading: '9 Jenis Transaksi & Jurnal Otomatis',
        detail:
          'Setiap transaksi kas, CAPEX, OPEX, utang, piutang, dan penjualan langsung menghasilkan jurnal seimbang.',
      },
      {
        heading: 'Financial Intelligence, Cost/KG & BEP',
        detail:
          'Hitung HPP per kilogram jamur, titik impas (Break-Even Point), anggaran OPEX, dan proyeksi arus kas.',
      },
      {
        heading: 'Portal Investor & Bagi Hasil',
        detail:
          'Transparansi setoran modal, perhitungan Zakat 2,5%, laba ditahan, serta pembagian dividen investor.',
      },
    ],
  },
};

function GoogleGIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.44a5.5 5.5 0 0 1-2.39 3.61v3h3.87c2.26-2.08 3.57-5.15 3.57-8.64Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.96-1.07 7.95-2.91l-3.87-3c-1.07.72-2.45 1.15-4.08 1.15-3.14 0-5.8-2.12-6.75-4.97H1.25v3.1A12 12 0 0 0 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.25 14.27A7.2 7.2 0 0 1 4.88 12c0-.79.14-1.56.37-2.27V6.63H1.25A12 12 0 0 0 0 12c0 1.94.46 3.77 1.25 5.37l4-3.1Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.76c1.76 0 3.34.61 4.59 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.25 6.63l4 3.1C6.2 6.88 8.86 4.76 12 4.76Z"
      />
    </svg>
  );
}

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

function OnboardingBackdrop({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative min-h-screen flex flex-col overflow-hidden bg-[#F7FAF8] dark:bg-[#07130E] text-[#111C17] dark:text-[#EDF3EF]">
      {/* Soft central botanical glow behind the floating card */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 bg-[radial-gradient(circle_at_50%_46%,_rgba(24,142,92,0.095)_0%,_rgba(109,151,115,0.04)_34%,_rgba(247,250,248,0)_64%)] dark:bg-[radial-gradient(circle_at_50%_46%,_rgba(45,168,112,0.14)_0%,_rgba(7,19,14,0)_64%)]"
      />
      {/* Top-right translucent frosted geometric facet */}
      <div
        aria-hidden="true"
        className="pointer-events-none select-none fixed -top-20 -right-20 w-72 h-72 sm:w-80 sm:h-80 rounded-[48px] rotate-45 bg-gradient-to-br from-[#ECF3EE]/90 to-white/40 dark:from-[#122B20]/70 dark:to-[#0A1B14]/30 border border-white/80 dark:border-[#1E3B2E]/60 shadow-[0_24px_60px_-24px_rgba(10,49,38,0.10)]"
      />
      {/* Bottom-left translucent frosted geometric facet */}
      <div
        aria-hidden="true"
        className="pointer-events-none select-none fixed -bottom-24 -left-24 w-72 h-72 sm:w-80 sm:h-80 rounded-[48px] rotate-45 bg-gradient-to-tr from-[#E9F1EC]/90 to-white/40 dark:from-[#10271D]/70 dark:to-[#0A1B14]/30 border border-white/80 dark:border-[#1E3B2E]/60 shadow-[0_24px_60px_-24px_rgba(10,49,38,0.10)]"
      />
      <div className="relative z-10 flex-1 flex flex-col">{children}</div>
    </div>
  );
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
  onRegisterTenant: (
    data: {
      companyName: string;
      email: string;
      phone: string;
      address: string;
      businessType: string;
      planId: string;
      billingCycle?: BillingCycle;
      amount?: number;
    },
    userOverride?: User,
  ) => Promise<RegistrationResult | void>;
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
  const [onboardingStep, setOnboardingStep] = useState<OnboardingStep>('landing');
  const [previousStepBeforePlans, setPreviousStepBeforePlans] = useState<'landing' | 'profile'>('profile');
  const [billingCycle, setBillingCycle] = useState<BillingCycle>('annual');
  const [companyName, setCompanyName] = useState('');
  const [contactEmail, setContactEmail] = useState(userEmail ?? '');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [showOptionalContact, setShowOptionalContact] = useState(false);
  const [businessType, setBusinessType] = useState('Budidaya Jamur Tiram');
  const [selectedPlanId, setSelectedPlanId] = useState('plan_starter');
  const [submitting, setSubmitting] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [confirmingRequestId, setConfirmingRequestId] = useState<string | null>(null);
  const [confirmedRequestIds, setConfirmedRequestIds] = useState<Record<string, boolean>>({});
  const [completedRegistration, setCompletedRegistration] = useState<CompletedRegistrationSummary | null>(null);
  const [registrationInlineError, setRegistrationInlineError] = useState<string | null>(null);
  const [footerInfoTopic, setFooterInfoTopic] = useState<FooterInfoTopic | null>(null);
  const [fullLogoFailed, setFullLogoFailed] = useState(false);
  const [symbolLogoFailed, setSymbolLogoFailed] = useState(false);
  const [authError, setAuthError] = useState<{
    userMessage: string;
    isUnauthorizedDomain: boolean;
    hostname: string;
  } | null>(null);

  // Build harmonized SaaS tier cards (merges live Firestore plan prices if loaded)
  const displayPlans = useMemo<PlanCardMeta[]>(() => {
    const liveMap = new Map(plans.map((p) => [p.planId, p]));
    return DEFAULT_ONBOARDING_PLANS.map((fallback) => {
      const live = liveMap.get(fallback.planId);
      if (!live) return fallback;
      const monthly = Number(live.monthlyPrice) > 0 ? Number(live.monthlyPrice) : fallback.monthlyPrice;
      const annual = Number(live.annualPrice) > 0 ? Number(live.annualPrice) : Math.round(monthly * 12 * 0.8);
      return {
        ...fallback,
        name: live.name || fallback.name,
        monthlyPrice: monthly,
        annualPrice: annual,
      };
    });
  }, [plans]);

  const activePlanMeta = useMemo(
    () => displayPlans.find((p) => p.planId === selectedPlanId) || displayPlans[0],
    [displayPlans, selectedPlanId],
  );

  const isAccountDeactivated =
    Boolean(platformUser) && (platformUser?.active === false || platformUser?.deleted === true);

  const isPlatformStaff =
    platformUser &&
    platformUser.active === true &&
    !platformUser.deleted &&
    ['founder', 'platform_admin', 'support_admin'].includes(platformUser.platformRole);

  // Determine Single Tenant Registration Policy eligibility (server-verified + client fallback)
  const localOwnedTenant = Object.values(tenantsMap).find((t) => userUid && t.ownerUid === userUid && !t.deleted);
  const localPendingReq = pendingRequests.find((r) =>
    ['pending', 'pending_payment', 'pending_verification'].includes(r.status),
  );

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

  const handleMarkPaymentConfirmed = async (requestId?: string) => {
    if (!requestId) return;
    setConfirmingRequestId(requestId);
    try {
      await confirmManualPaymentViaApi(requestId);
      setConfirmedRequestIds((prev) => ({ ...prev, [requestId]: true }));
      setCompletedRegistration((prev) =>
        prev && prev.requestId === requestId
          ? { ...prev, status: 'pending_verification', paymentConfirmed: true }
          : prev,
      );
      onNotify(
        'Konfirmasi pembayaran dicatat (Menunggu Verifikasi Founder). Lampirkan bukti transfer langsung pada chat WhatsApp Founder.',
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Gagal memperbarui status konfirmasi pembayaran.',
        'error',
      );
    } finally {
      setConfirmingRequestId(null);
    }
  };

  const handleGoogleLogin = async () => {
    setAuthError(null);
    setRegistrationInlineError(null);
    setSigningIn(true);
    try {
      await signInWithGoogle();
      setOnboardingStep('landing');
    } catch (err) {
      const details = getFirebaseAuthErrorDetails(err);
      const hostname = typeof window !== 'undefined' ? window.location.hostname : '';
      setAuthError({
        userMessage: details.userMessage,
        isUnauthorizedDomain: details.isUnauthorizedDomain,
        hostname,
      });
      onNotify(details.userMessage, 'error');
    } finally {
      setSigningIn(false);
    }
  };

  const executeRegistration = async (overridePlanId?: string) => {
    const chosenPlanId = overridePlanId || selectedPlanId || 'plan_starter';
    const trimmedName = companyName.trim();

    if (!trimmedName) {
      setSelectedPlanId(chosenPlanId);
      setOnboardingStep('profile');
      setRegistrationInlineError('Masukkan Nama Perusahaan / Farm terlebih dahulu sebelum melanjutkan.');
      onNotify('Nama Perusahaan / Farm wajib diisi.', 'error');
      return;
    }

    setAuthError(null);
    setRegistrationInlineError(null);
    setSubmitting(true);

    try {
      let authedUser: User | undefined;
      let resolvedEmail = (contactEmail || userEmail || '').trim();

      if (!userEmail) {
        const cred = await signInWithGoogle();
        authedUser = cred.user;
        resolvedEmail = resolvedEmail || (cred.user.email ?? '');
        if (!contactEmail && cred.user.email) {
          setContactEmail(cred.user.email);
        }
      }

      if (!resolvedEmail) {
        throw new Error('Alamat email akun Google tidak ditemukan.');
      }

      const chosenMeta = displayPlans.find((p) => p.planId === chosenPlanId) || activePlanMeta;
      const computedAmount =
        billingCycle === 'annual' ? chosenMeta.annualPrice : chosenMeta.monthlyPrice;

      const result = await onRegisterTenant(
        {
          companyName: trimmedName,
          email: resolvedEmail,
          phone: phone.trim(),
          address: address.trim(),
          businessType: businessType.trim() || 'Budidaya Jamur Tiram',
          planId: chosenPlanId,
          billingCycle,
          amount: computedAmount,
        },
        authedUser,
      );

      setSelectedPlanId(chosenPlanId);
      setCompletedRegistration({
        companyName: trimmedName,
        businessType: businessType.trim() || 'Budidaya Jamur Tiram',
        email: resolvedEmail,
        planId: chosenPlanId,
        planName: chosenMeta?.name || 'FARMO PROFESSIONAL',
        billingCycle: result?.billingCycle || billingCycle,
        amount: typeof result?.amount === 'number' && result.amount > 0 ? result.amount : computedAmount,
        mode: result?.mode || (platformSettings?.registrationMode === 'automatic' ? 'automatic' : 'approval_required'),
        tenantId: result?.tenantId,
        requestId: result?.requestId,
        referenceCode: result?.referenceCode,
        status: result?.status,
        paymentConfirmed: result?.status === 'pending_verification',
      });
      setOnboardingStep('success');
      setCompanyName('');
      setPhone('');
      setAddress('');
    } catch (err) {
      const details = getFirebaseAuthErrorDetails(err);
      const isAuthFailure =
        err instanceof Error &&
        (err.message.toLowerCase().includes('auth/') || details.isUnauthorizedDomain);
      if (isAuthFailure) {
        const hostname = typeof window !== 'undefined' ? window.location.hostname : '';
        setAuthError({
          userMessage: details.userMessage,
          isUnauthorizedDomain: details.isUnauthorizedDomain,
          hostname,
        });
      } else {
        const msg = err instanceof Error ? err.message : 'Pendaftaran perusahaan tidak dapat diproses.';
        setRegistrationInlineError(msg);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleProfileFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await executeRegistration(selectedPlanId);
  };

  const openPlansStep = (from: 'landing' | 'profile') => {
    setPreviousStepBeforePlans(from);
    setRegistrationInlineError(null);
    setOnboardingStep('plans');
  };

  const handleBackNavigation = () => {
    setRegistrationInlineError(null);
    setAuthError(null);
    if (onboardingStep === 'plans') {
      setOnboardingStep(previousStepBeforePlans);
      return;
    }
    setOnboardingStep('landing');
  };

  // Deactivated / Soft-Deleted Platform Account View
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

  // Authenticated Workspace Selector (shown when signed in AND not actively inside the 3-step registration wizard)
  if (userEmail && authReady && onboardingStep === 'landing') {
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
                      setRegistrationInlineError(null);
                      setOnboardingStep('profile');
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

            {/* Pending / Rejected Registration Request Status Banners */}
            {pendingRequests.length > 0 && (
              <div className="mt-6 space-y-3">
                {pendingRequests.map((req) => {
                  const isConfirmedLocal = confirmedRequestIds[req.id] === true;
                  const effectiveReqStatus = isConfirmedLocal ? 'pending_verification' : req.status;
                  if (effectiveReqStatus === 'approved') return null;

                  const matchedPlan = displayPlans.find((p) => p.planId === req.planId);
                  const reqCycle: BillingCycle = req.billingCycle === 'annual' ? 'annual' : 'monthly';
                  const reqAmount =
                    Number(req.amount) > 0
                      ? Number(req.amount)
                      : matchedPlan
                        ? reqCycle === 'annual'
                          ? matchedPlan.annualPrice
                          : matchedPlan.monthlyPrice
                        : 0;
                  const reqRefCode = req.referenceCode || req.id.slice(0, 12).toUpperCase();
                  const waUrl = buildFounderWhatsAppUrl({
                    platformSettings,
                    userName: req.fullName || platformUser?.displayName || userEmail || undefined,
                    userEmail: req.email || userEmail || undefined,
                    companyName: req.companyName,
                    planName: matchedPlan?.name || req.planId,
                    billingCycle: reqCycle,
                    amount: reqAmount,
                    referenceCode: reqRefCode,
                    purpose: 'registration',
                  });

                  if (effectiveReqStatus === 'rejected') {
                    return (
                      <div
                        key={req.id}
                        className="rounded-2xl border border-red-200 dark:border-red-900/60 bg-red-50/85 dark:bg-red-950/35 p-4 text-xs space-y-2"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="font-bold text-red-900 dark:text-red-200 flex items-center gap-1.5">
                            <Ban className="w-4 h-4 shrink-0" />
                            <span>Permohonan "{req.companyName}" Ditolak</span>
                          </div>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-red-100 dark:bg-red-900/60 text-red-700 dark:text-red-300">
                            DITOLAK
                          </span>
                        </div>
                        {req.rejectionReason && (
                          <p className="text-red-800 dark:text-red-300 leading-relaxed">
                            Alasan Founder: <strong>{req.rejectionReason}</strong>
                          </p>
                        )}
                        {canRegisterTenant && (
                          <button
                            type="button"
                            onClick={() => {
                              setCompanyName(req.companyName);
                              setContactEmail(req.email || userEmail || '');
                              setSelectedPlanId(req.planId || 'plan_starter');
                              setOnboardingStep('profile');
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#0A3126] text-white font-semibold hover:bg-[#134A3B]"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            Ajukan Pendaftaran Baru
                          </button>
                        )}
                      </div>
                    );
                  }

                  const isWaitingVerification = effectiveReqStatus === 'pending_verification';

                  return (
                    <div
                      key={req.id}
                      className="rounded-2xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/85 dark:bg-amber-950/30 p-4 text-xs space-y-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="font-bold text-[#0A3126] dark:text-[#EAF3ED] flex items-center gap-1.5">
                            <Clock className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                            <span>Permohonan Tenant: {req.companyName}</span>
                          </div>
                          <div className="text-[11px] text-[#5B6D62] dark:text-[#96AEA0] mt-0.5">
                            Paket {matchedPlan?.name || req.planId} ({reqCycle === 'annual' ? 'Tahunan' : 'Bulanan'}) ·{' '}
                            <strong className="text-[#0A3126] dark:text-[#EAF3ED]">{formatIdr(reqAmount)}</strong> · Ref:{' '}
                            <code className="font-mono font-semibold">{reqRefCode}</code>
                          </div>
                        </div>
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-semibold whitespace-nowrap ${
                            isWaitingVerification
                              ? 'bg-sky-100 dark:bg-sky-900/50 text-sky-800 dark:text-sky-200'
                              : 'bg-amber-100 dark:bg-amber-900/60 text-amber-800 dark:text-amber-200'
                          }`}
                        >
                          {isWaitingVerification ? 'MENUNGGU VERIFIKASI FOUNDER' : 'MENUNGGU PEMBAYARAN MANUAL'}
                        </span>
                      </div>

                      {platformSettings?.bankAccountNumber && (
                        <div className="rounded-xl bg-white/85 dark:bg-[#0D1E17]/85 border border-amber-200/70 dark:border-amber-900/40 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          <div>
                            <span className="text-[#5B6D62] dark:text-[#96AEA0]">Transfer ke: </span>
                            <strong className="text-[#0A3126] dark:text-[#EAF3ED]">
                              {platformSettings.bankName || 'Bank'} · {platformSettings.bankAccountNumber}
                            </strong>{' '}
                            {platformSettings.bankAccountHolder && (
                              <span>a.n. {platformSettings.bankAccountHolder}</span>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              void navigator.clipboard?.writeText(platformSettings.bankAccountNumber || '');
                              onNotify('Nomor rekening disalin.');
                            }}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border border-[#D4DFD7] dark:border-[#244435] hover:bg-[#F2F6F3] dark:hover:bg-[#173227]"
                          >
                            <Copy className="w-3 h-3" />
                            Salin No. Rek
                          </button>
                        </div>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] text-[#5B6D62] dark:text-[#96AEA0]">
                          Lampirkan bukti transfer langsung di chat WhatsApp Founder agar workspace segera diaktifkan.
                        </span>
                        <a
                          href={waUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={() => {
                            if (!isWaitingVerification) {
                              void handleMarkPaymentConfirmed(req.id);
                            }
                          }}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#16794B] hover:bg-[#12623D] text-white font-semibold transition-colors whitespace-nowrap"
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                          <span>
                            {confirmingRequestId === req.id
                              ? 'Mencatat...'
                              : isWaitingVerification
                                ? 'Hubungi Founder via WhatsApp'
                                : 'Konfirmasi Bayar via WhatsApp'}
                          </span>
                          <ExternalLink className="w-3 h-3 opacity-80" />
                        </a>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Workspace Cards Stack */}
            <div className="mt-7 space-y-4">
              {memberships.map((m) => {
                const t = tenantsMap[m.tenantId];
                const sub = evaluateTenantSubscription(t);
                const isOperational = sub.isOperational;
                const isDeleted = sub.effectiveStatus === 'deleted';

                const statusLabel =
                  sub.effectiveStatus === 'active'
                    ? 'AKTIF'
                    : sub.effectiveStatus === 'trial'
                      ? 'TRIAL'
                      : sub.effectiveStatus === 'expiring_soon'
                        ? `BERAKHIR ${sub.daysRemaining ?? 0}H LAGI`
                        : sub.effectiveStatus === 'expired'
                          ? 'KEDALUWARSA'
                          : sub.effectiveStatus === 'inactive'
                            ? 'NONAKTIF'
                            : sub.effectiveStatus === 'deleted'
                              ? 'DIHAPUS'
                              : sub.effectiveStatus === 'suspended'
                                ? 'DITANGGUHKAN'
                                : sub.effectiveStatus.toUpperCase();

                const statusBadgeStyle =
                  sub.effectiveStatus === 'active'
                    ? 'bg-[#E7F6EE] dark:bg-[#123626] text-[#157A4C] dark:text-[#6EE7B7]'
                    : sub.effectiveStatus === 'trial'
                      ? 'bg-[#EAF3FF] dark:bg-[#132B45] text-[#1D5FA7] dark:text-[#7CC4FA]'
                      : sub.effectiveStatus === 'expiring_soon'
                        ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                        : sub.effectiveStatus === 'expired' || sub.effectiveStatus === 'deleted'
                          ? 'bg-[#FDECEC] dark:bg-[#3A1717] text-[#B91C1C] dark:text-[#FCA5A5]'
                          : 'bg-[#FDF3E7] dark:bg-[#3A2812] text-[#A96820] dark:text-[#F5B971]';

                const statusDotStyle =
                  sub.effectiveStatus === 'active'
                    ? 'bg-[#16A34A]'
                    : sub.effectiveStatus === 'trial'
                      ? 'bg-[#2563EB]'
                      : sub.effectiveStatus === 'expiring_soon'
                        ? 'bg-[#D97706]'
                        : sub.effectiveStatus === 'expired' || sub.effectiveStatus === 'deleted'
                          ? 'bg-[#DC2626]'
                          : 'bg-[#D97706]';

                const planLabel = formatPlanLabel(t?.planId, plans);
                const roleLabel = formatTenantRoleLabel(m.role);

                return (
                  <MotionCard
                    key={m.id}
                    interactive={!isDeleted}
                    className={`rounded-2xl bg-white dark:bg-[#10241C] border p-4 sm:p-5 transition-all ${
                      isOperational
                        ? 'border-[#E6EEE9] dark:border-[#1E3B2E] shadow-[0_8px_28px_-12px_rgba(10,49,38,0.11),0_2px_6px_-2px_rgba(10,49,38,0.04)] hover:shadow-[0_14px_34px_-12px_rgba(10,49,38,0.16)]'
                        : 'border-amber-200/80 dark:border-amber-900/50 shadow-sm'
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
                            {!sub.isProtected && sub.endDateMs && (
                              <>
                                <span aria-hidden="true" className="text-[#B4C3BA] dark:text-[#3A5A4B]">•</span>
                                <span className={sub.isExpired ? 'text-red-600 dark:text-red-400 font-medium' : ''}>
                                  {sub.isExpired ? `Berakhir ${sub.endDateLabel}` : `Aktif s/d ${sub.endDateLabel}`}
                                </span>
                              </>
                            )}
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
                        ) : !isDeleted ? (
                          <MotionButton
                            type="button"
                            onClick={() => onSelectTenant(m.tenantId)}
                            className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-semibold rounded-xl bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-200 border border-amber-300 dark:border-amber-800 hover:bg-amber-100 dark:hover:bg-amber-900/50 transition-colors whitespace-nowrap"
                          >
                            <Lock className="w-3.5 h-3.5" />
                            {sub.isExpired ? 'Terkunci · Perpanjang' : 'Lihat Status Akses'}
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
                          setRegistrationInlineError(null);
                          setOnboardingStep('profile');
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
      </div>
    );
  }

  // Shared 4-Screen Minimalist macOS-Inspired Landing & Onboarding Flow
  const showBackButton = onboardingStep === 'profile' || onboardingStep === 'plans';

  return (
    <OnboardingBackdrop>
      {/* Top Floating Brand & Back Bar */}
      <header className="w-full px-5 sm:px-8 pt-5 sm:pt-6 flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              setRegistrationInlineError(null);
              setAuthError(null);
              setOnboardingStep('landing');
            }}
            className="inline-flex items-center gap-2.5 px-3.5 py-2 rounded-xl bg-white/95 dark:bg-[#0E221A]/95 border border-[#E4ECE7] dark:border-[#1E3B2E] shadow-[0_4px_16px_-6px_rgba(10,49,38,0.12)] hover:border-[#C9D8CE] dark:hover:border-[#2A4E3D] transition-colors whitespace-nowrap shrink-0"
          >
            <img
              src={FARMO_BRAND.assets.symbolIcon}
              alt="FARMO HUB"
              referrerPolicy="no-referrer"
              className="w-5 h-5 object-contain"
            />
            <span className="text-[13px] font-extrabold tracking-tight text-[#0A3126] dark:text-[#EAF3ED]">
              FARMO HUB
            </span>
          </button>

          {showBackButton && (
            <button
              type="button"
              onClick={handleBackNavigation}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/95 dark:bg-[#0E221A]/95 border border-[#E4ECE7] dark:border-[#1E3B2E] text-xs font-medium text-[#2C4237] dark:text-[#C5DACD] shadow-[0_4px_16px_-6px_rgba(10,49,38,0.10)] hover:bg-[#F3F7F4] dark:hover:bg-[#143024] transition-colors whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Kembali
            </button>
          )}
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <PWAInstallButton compact />
          {userEmail && onboardingStep !== 'success' && (
            <button
              type="button"
              onClick={() => setOnboardingStep('landing')}
              className="px-3.5 py-2 rounded-xl bg-white/95 dark:bg-[#0E221A]/95 border border-[#E4ECE7] dark:border-[#1E3B2E] text-xs font-semibold text-[#0A3126] dark:text-[#EAF3ED] shadow-[0_4px_16px_-6px_rgba(10,49,38,0.10)] hover:bg-[#F3F7F4] dark:hover:bg-[#143024] transition-colors whitespace-nowrap"
            >
              Workspace Saya
            </button>
          )}
        </div>
      </header>

      {/* Main Centered Stage */}
      <main className="flex-1 flex items-center justify-center px-4 sm:px-6 py-8 sm:py-10">
        <AnimatePresence mode="wait">
          {/* SCREEN 1: MASUK KE FARMO HUB (Landing Entry Card) */}
          {onboardingStep === 'landing' && (
            <motion.section
              key="step-landing"
              initial={{ opacity: 0, y: 12, scale: 0.985 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -8, scale: 0.985 }}
              transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
              aria-label="Masuk ke FARMO HUB"
              className="w-full max-w-[440px] rounded-[28px] bg-white/96 dark:bg-[#0D1F18]/96 backdrop-blur-xl border border-[#E5ECE7] dark:border-[#1B3529] shadow-[0_28px_72px_-20px_rgba(10,49,38,0.15),0_4px_16px_-4px_rgba(10,49,38,0.04)] dark:shadow-[0_28px_72px_-20px_rgba(0,0,0,0.65)] px-7 sm:px-10 py-10 sm:py-11 text-center"
            >
              {/* Official Full FARMO HUB Logo */}
              <div className="flex justify-center mb-5">
                {fullLogoFailed ? (
                  <div className="inline-flex flex-col items-center gap-1">
                    <AppIcon size="lg" />
                    <span className="text-lg font-extrabold tracking-tight text-[#0A3126] dark:text-[#EAF3ED]">
                      FARMO <span className="text-[#BB8A52]">HUB</span>
                    </span>
                  </div>
                ) : (
                  <div className="inline-flex items-center justify-center rounded-2xl dark:bg-[#F7FAF8] dark:px-4 dark:py-2">
                    <img
                      src={FARMO_BRAND.assets.fullLogo}
                      alt={`${FARMO_BRAND.name} — ${FARMO_BRAND.subtitle}`}
                      referrerPolicy="no-referrer"
                      onError={() => setFullLogoFailed(true)}
                      className="w-36 sm:w-40 h-auto object-contain select-none"
                    />
                  </div>
                )}
              </div>

              <h1
                className="text-2xl sm:text-[26px] font-extrabold tracking-tight text-[#0A3126] dark:text-[#EAF3ED] leading-tight"
                style={{ textWrap: 'balance' }}
              >
                Masuk ke FARMO HUB
              </h1>
              <p className="mt-2.5 text-[13.5px] sm:text-sm text-[#5B6D62] dark:text-[#96AEA0] leading-relaxed max-w-[300px] mx-auto">
                Platform Smart Farm, Akuntansi &amp; BI Jamur Terintegrasi
              </p>

              {/* Actions */}
              <div className="mt-8 space-y-4">
                <MotionButton
                  type="button"
                  onClick={handleGoogleLogin}
                  motionState={signingIn ? 'loading' : 'idle'}
                  loadingLabel="Menghubungkan Google..."
                  className="w-full inline-flex items-center justify-center gap-2.5 py-3.5 px-6 rounded-full bg-[#0A3126] hover:bg-[#124737] text-white text-sm font-semibold shadow-[0_12px_26px_-10px_rgba(10,49,38,0.65)] transition-colors whitespace-nowrap"
                >
                  <GoogleGIcon className="w-[18px] h-[18px] shrink-0" />
                  <span>Masuk dengan Google</span>
                </MotionButton>

                {/* Hairline Divider */}
                <div className="relative flex items-center py-0.5">
                  <div className="flex-1 border-t border-[#E5ECE7] dark:border-[#1B3529]" />
                  <span className="px-3.5 text-xs text-[#7D8F84] dark:text-[#7D9889]">atau</span>
                  <div className="flex-1 border-t border-[#E5ECE7] dark:border-[#1B3529]" />
                </div>

                <MotionButton
                  type="button"
                  onClick={() => {
                    setAuthError(null);
                    setRegistrationInlineError(null);
                    setOnboardingStep('profile');
                  }}
                  className="w-full inline-flex items-center justify-center py-3.5 px-6 rounded-full border border-[#D4DFD7] dark:border-[#244435] bg-white dark:bg-[#10241C] hover:bg-[#F4F8F5] dark:hover:bg-[#163126] text-[#0A3126] dark:text-[#EAF3ED] text-sm font-semibold transition-colors whitespace-nowrap"
                >
                  Daftar Perusahaan Baru
                </MotionButton>
              </div>

              {/* Firebase Auth Error Box */}
              {authError && (
                <div
                  role="alert"
                  className="mt-6 text-left rounded-2xl border border-red-200 dark:border-red-900/70 bg-red-50/90 dark:bg-red-950/40 p-4 text-xs text-red-900 dark:text-red-200 space-y-2"
                >
                  <div className="flex items-start gap-2 font-semibold">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600 dark:text-red-400" />
                    <span>{authError.userMessage}</span>
                  </div>
                  {authError.isUnauthorizedDomain && authError.hostname && (
                    <div className="space-y-1.5 pl-6 text-[11px] leading-relaxed">
                      <p>
                        Tambahkan domain berikut di <strong>Firebase Console</strong> →{' '}
                        <code className="font-mono font-semibold">{FIREBASE_PROJECT_ID}</code> →{' '}
                        <strong>Authentication → Authorized domains</strong>:
                      </p>
                      <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white/90 dark:bg-[#0D1E17] border border-red-200 dark:border-red-800">
                        <code className="font-mono font-semibold select-all truncate">
                          {authError.hostname}
                        </code>
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard?.writeText(authError.hostname);
                            onNotify(`Domain ${authError.hostname} disalin.`);
                          }}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium bg-red-100 dark:bg-red-900/50 hover:bg-red-200 shrink-0"
                        >
                          <Copy className="w-3 h-3" />
                          Salin
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </motion.section>
          )}

          {/* SCREEN 2: STEP 1 — DAFTAR PERUSAHAAN BARU (PROFIL USAHA) */}
          {onboardingStep === 'profile' && (
            <motion.section
              key="step-profile"
              initial={{ opacity: 0, y: 12, scale: 0.985 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -8, scale: 0.985 }}
              transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
              aria-label="Daftar Perusahaan Baru"
              className="w-full max-w-[468px] rounded-[28px] bg-white/96 dark:bg-[#0D1F18]/96 backdrop-blur-xl border border-[#E5ECE7] dark:border-[#1B3529] shadow-[0_28px_72px_-20px_rgba(10,49,38,0.15),0_4px_16px_-4px_rgba(10,49,38,0.04)] dark:shadow-[0_28px_72px_-20px_rgba(0,0,0,0.65)] px-7 sm:px-9 py-8 sm:py-9"
            >
              {/* Emblem & Heading */}
              <div className="text-center">
                <div className="flex justify-center mb-3.5">
                  {symbolLogoFailed ? (
                    <AppIcon size="lg" />
                  ) : (
                    <div className="inline-flex items-center justify-center rounded-2xl dark:bg-[#F7FAF8] dark:p-2">
                      <img
                        src={FARMO_BRAND.assets.symbolIcon}
                        alt="FARMO HUB"
                        referrerPolicy="no-referrer"
                        onError={() => setSymbolLogoFailed(true)}
                        className="w-16 h-16 object-contain select-none"
                      />
                    </div>
                  )}
                </div>

                <h1 className="text-2xl sm:text-[26px] font-extrabold tracking-tight text-[#0A3126] dark:text-[#EAF3ED]">
                  Daftar Perusahaan Baru
                </h1>
                <p className="mt-1.5 text-[13px] sm:text-sm text-[#5B6D62] dark:text-[#96AEA0] leading-relaxed max-w-[330px] mx-auto">
                  Lengkapi profil usaha jamur Anda untuk membuat workspace.
                </p>

                {/* 2-Step Interactive Progress Segmented Pill */}
                <div className="mt-5 inline-flex items-center gap-1 p-1 rounded-full bg-[#EEF3F0] dark:bg-[#132920] border border-[#E1EAE4] dark:border-[#1E3B2E]">
                  <span className="px-3.5 py-1 rounded-full text-xs font-semibold bg-[#0A3126] text-white whitespace-nowrap">
                    1. Profil Usaha
                  </span>
                  <span className="text-[#9AB0A3] text-xs px-0.5" aria-hidden="true">
                    ·
                  </span>
                  <button
                    type="button"
                    onClick={() => openPlansStep('profile')}
                    className="px-3.5 py-1 rounded-full text-xs font-medium text-[#556A5E] dark:text-[#9AB3A4] hover:text-[#0A3126] dark:hover:text-white transition-colors whitespace-nowrap"
                  >
                    2. Pilih Paket
                  </button>
                </div>
              </div>

              {/* Registration Form */}
              <form onSubmit={handleProfileFormSubmit} className="mt-6 space-y-4">
                <div>
                  <label
                    htmlFor="farmo-company-name"
                    className="block text-xs font-semibold text-[#1E3329] dark:text-[#C5DACD] mb-1.5"
                  >
                    Nama Perusahaan / Farm
                  </label>
                  <input
                    id="farmo-company-name"
                    required
                    value={companyName}
                    onChange={(e) => {
                      setCompanyName(e.target.value);
                      if (registrationInlineError) setRegistrationInlineError(null);
                    }}
                    placeholder="Contoh: Tiramo Farm"
                    className="w-full px-4 py-2.5 text-sm rounded-xl border border-[#CFDAD3] dark:border-[#244435] bg-white dark:bg-[#0A1A14] text-[#0A3126] dark:text-[#EAF3ED] placeholder:text-[#93A59B] focus:outline-none focus:border-[#0A3126] focus:ring-2 focus:ring-[#0A3126]/15 transition-all"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#1E3329] dark:text-[#C5DACD] mb-1.5">
                    Jenis Budidaya
                  </label>
                  <SearchableDropdown
                    value={businessType}
                    onChange={setBusinessType}
                    options={BUSINESS_TYPE_OPTIONS}
                    placeholder="Pilih jenis budidaya..."
                    searchPlaceholder="Cari jenis budidaya..."
                    ariaLabel="Jenis Budidaya"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <label className="text-xs font-semibold text-[#1E3329] dark:text-[#C5DACD]">
                      Pilih Paket SaaS
                    </label>
                    <button
                      type="button"
                      onClick={() => openPlansStep('profile')}
                      className="text-[11px] font-semibold text-[#0A3126] dark:text-[#86C390] hover:underline whitespace-nowrap"
                    >
                      Bandingkan fitur →
                    </button>
                  </div>
                  <div
                    role="radiogroup"
                    aria-label="Pilih Paket SaaS"
                    className="grid grid-cols-3 gap-1 p-1 rounded-full bg-[#EEF3F0] dark:bg-[#132920] border border-[#DCE5DF] dark:border-[#1E3B2E]"
                  >
                    {displayPlans.map((plan) => {
                      const active = selectedPlanId === plan.planId;
                      return (
                        <button
                          key={plan.planId}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          onClick={() => setSelectedPlanId(plan.planId)}
                          className={`py-2 px-2 rounded-full text-xs font-semibold transition-all whitespace-nowrap ${
                            active
                              ? 'bg-[#0A3126] text-white shadow-[0_4px_12px_-4px_rgba(10,49,38,0.5)]'
                              : 'text-[#485E52] dark:text-[#9AB3A4] hover:text-[#0A3126] dark:hover:text-white'
                          }`}
                        >
                          {plan.shortLabel}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Optional Contact & Address Expandable Row */}
                <div>
                  <button
                    type="button"
                    onClick={() => setShowOptionalContact((prev) => !prev)}
                    className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[#5B6D62] dark:text-[#8FA89A] hover:text-[#0A3126] dark:hover:text-[#EAF3ED] transition-colors"
                  >
                    {showOptionalContact ? (
                      <ChevronUp className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5" />
                    )}
                    <span>Detail Kontak &amp; Lokasi Farm (Opsional)</span>
                  </button>

                  {showOptionalContact && (
                    <div className="mt-2.5 grid grid-cols-1 sm:grid-cols-2 gap-2.5 p-3.5 rounded-2xl bg-[#F5F9F6] dark:bg-[#0A1A14] border border-[#E2EAE4] dark:border-[#1C362A]">
                      {userEmail && (
                        <div className="sm:col-span-2">
                          <label className="block text-[11px] font-medium text-[#4F6358] dark:text-[#96AEA0] mb-1">
                            Email Bisnis
                          </label>
                          <input
                            type="email"
                            value={contactEmail}
                            onChange={(e) => setContactEmail(e.target.value)}
                            placeholder={userEmail}
                            className="w-full px-3 py-2 text-xs rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-white dark:bg-[#0D1E17] focus:outline-none focus:border-[#0A3126]"
                          />
                        </div>
                      )}
                      <div>
                        <label className="block text-[11px] font-medium text-[#4F6358] dark:text-[#96AEA0] mb-1">
                          Nomor WhatsApp
                        </label>
                        <input
                          value={phone}
                          onChange={(e) => setPhone(e.target.value)}
                          placeholder="+62 812..."
                          className="w-full px-3 py-2 text-xs rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-white dark:bg-[#0D1E17] focus:outline-none focus:border-[#0A3126]"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-[#4F6358] dark:text-[#96AEA0] mb-1">
                          Kota / Alamat Farm
                        </label>
                        <input
                          value={address}
                          onChange={(e) => setAddress(e.target.value)}
                          placeholder="Kabupaten, Provinsi"
                          className="w-full px-3 py-2 text-xs rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-white dark:bg-[#0D1E17] focus:outline-none focus:border-[#0A3126]"
                        />
                      </div>
                    </div>
                  )}
                </div>

                {/* Inline Validation / Single-Tenant Policy Alert */}
                {registrationInlineError && (
                  <div
                    role="alert"
                    className="rounded-2xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/90 dark:bg-amber-950/35 p-3.5 text-xs text-amber-950 dark:text-amber-200 space-y-2"
                  >
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                      <span>{registrationInlineError}</span>
                    </div>
                    {userEmail && memberships.length > 0 && (
                      <div className="pl-6">
                        <button
                          type="button"
                          onClick={() => setOnboardingStep('landing')}
                          className="inline-flex items-center gap-1 font-semibold underline text-[#0A3126] dark:text-[#86C390]"
                        >
                          Buka Workspace Saya
                          <ArrowRight className="w-3 h-3" />
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {authError && (
                  <div
                    role="alert"
                    className="rounded-2xl border border-red-200 dark:border-red-900/60 bg-red-50/90 dark:bg-red-950/40 p-3.5 text-xs text-red-900 dark:text-red-200"
                  >
                    {authError.userMessage}
                  </div>
                )}

                {/* Primary CTA */}
                <div className="pt-1 space-y-3">
                  <MotionButton
                    type="submit"
                    motionState={submitting ? 'loading' : 'idle'}
                    loadingLabel={userEmail ? 'Membuat Workspace...' : 'Menghubungkan & Mendaftar...'}
                    className="w-full inline-flex items-center justify-center gap-2.5 py-3.5 px-6 rounded-full bg-[#0A3126] hover:bg-[#124737] text-white text-sm font-semibold shadow-[0_12px_26px_-10px_rgba(10,49,38,0.65)] transition-colors whitespace-nowrap"
                  >
                    {!userEmail && <GoogleGIcon className="w-[18px] h-[18px] shrink-0" />}
                    <span>{userEmail ? 'Buat Workspace Sekarang' : 'Lanjutkan dengan Google'}</span>
                    <ArrowRight className="w-4 h-4 shrink-0" />
                  </MotionButton>

                  {!userEmail && (
                    <p className="text-center text-xs text-[#617569] dark:text-[#8FA89A]">
                      Sudah memiliki akun?{' '}
                      <button
                        type="button"
                        onClick={handleGoogleLogin}
                        className="font-semibold text-[#0A3126] dark:text-[#86C390] hover:underline"
                      >
                        Masuk ke Dashboard
                      </button>
                    </p>
                  )}
                </div>
              </form>
            </motion.section>
          )}

          {/* SCREEN 3: STEP 2 — PILIH PAKET SAAS */}
          {onboardingStep === 'plans' && (
            <motion.section
              key="step-plans"
              initial={{ opacity: 0, y: 12, scale: 0.985 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -8, scale: 0.985 }}
              transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
              aria-label="Pilih Paket SaaS"
              className="w-full max-w-[940px] rounded-[28px] bg-white/96 dark:bg-[#0D1F18]/96 backdrop-blur-xl border border-[#E5ECE7] dark:border-[#1B3529] shadow-[0_28px_72px_-20px_rgba(10,49,38,0.15),0_4px_16px_-4px_rgba(10,49,38,0.04)] dark:shadow-[0_28px_72px_-20px_rgba(0,0,0,0.65)] px-5 sm:px-9 py-8 sm:py-10"
            >
              {/* Header */}
              <div className="text-center">
                <div className="flex justify-center mb-3.5">
                  {symbolLogoFailed ? (
                    <AppIcon size="lg" />
                  ) : (
                    <div className="inline-flex items-center justify-center rounded-2xl dark:bg-[#F7FAF8] dark:p-2">
                      <img
                        src={FARMO_BRAND.assets.symbolIcon}
                        alt="FARMO HUB"
                        referrerPolicy="no-referrer"
                        onError={() => setSymbolLogoFailed(true)}
                        className="w-16 h-16 object-contain select-none"
                      />
                    </div>
                  )}
                </div>

                <h1 className="text-2xl sm:text-[28px] font-extrabold tracking-tight text-[#0A3126] dark:text-[#EAF3ED]">
                  Pilih Paket SaaS
                </h1>
                <p className="mt-1.5 text-[13px] sm:text-sm text-[#5B6D62] dark:text-[#96AEA0]">
                  Pilih paket yang sesuai dengan skala usaha budidaya jamur Anda.
                </p>

                {/* Stepper + Billing Toggle */}
                <div className="mt-5 flex flex-col items-center gap-3">
                  <div className="inline-flex items-center gap-1 p-1 rounded-full bg-[#EEF3F0] dark:bg-[#132920] border border-[#E1EAE4] dark:border-[#1E3B2E]">
                    <button
                      type="button"
                      onClick={() => setOnboardingStep('profile')}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full text-xs font-medium text-[#475E52] dark:text-[#9AB3A4] hover:text-[#0A3126] dark:hover:text-white transition-colors whitespace-nowrap"
                    >
                      <Check className="w-3.5 h-3.5 text-[#1B8A5A]" />
                      1. Profil Usaha
                    </button>
                    <span className="text-[#9AB0A3] text-xs px-0.5" aria-hidden="true">
                      ·
                    </span>
                    <span className="px-3.5 py-1 rounded-full text-xs font-semibold bg-[#0A3126] text-white whitespace-nowrap">
                      2. Pilih Paket
                    </span>
                  </div>

                  {/* Monthly / Annual Billing Switch */}
                  <div
                    role="radiogroup"
                    aria-label="Siklus Tagihan"
                    className="inline-flex items-center gap-1 p-1 rounded-full bg-[#EEF3F0] dark:bg-[#132920] border border-[#DCE5DF] dark:border-[#1E3B2E]"
                  >
                    <button
                      type="button"
                      role="radio"
                      aria-checked={billingCycle === 'monthly'}
                      onClick={() => setBillingCycle('monthly')}
                      className={`px-4 py-1.5 rounded-full text-xs font-semibold transition-all whitespace-nowrap ${
                        billingCycle === 'monthly'
                          ? 'bg-white dark:bg-[#0D211A] text-[#0A3126] dark:text-[#EAF3ED] shadow-xs'
                          : 'text-[#556A5E] dark:text-[#9AB3A4] hover:text-[#0A3126]'
                      }`}
                    >
                      Bulanan
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={billingCycle === 'annual'}
                      onClick={() => setBillingCycle('annual')}
                      className={`px-4 py-1.5 rounded-full text-xs font-semibold transition-all whitespace-nowrap ${
                        billingCycle === 'annual'
                          ? 'bg-white dark:bg-[#0D211A] text-[#0A3126] dark:text-[#EAF3ED] shadow-xs'
                          : 'text-[#556A5E] dark:text-[#9AB3A4] hover:text-[#0A3126]'
                      }`}
                    >
                      Tahunan (Hemat 20%)
                    </button>
                  </div>
                </div>
              </div>

              {registrationInlineError && (
                <div
                  role="alert"
                  className="mt-5 max-w-xl mx-auto rounded-2xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/90 dark:bg-amber-950/35 p-3.5 text-xs text-amber-950 dark:text-amber-200 flex items-start gap-2"
                >
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                  <span>{registrationInlineError}</span>
                </div>
              )}

              {/* 3 Pricing Cards */}
              <div className="mt-8 grid grid-cols-1 md:grid-cols-3 gap-5 items-stretch">
                {displayPlans.map((plan) => {
                  const isHighlighted = Boolean(plan.popular);
                  const isSelected = selectedPlanId === plan.planId;
                  const displayMonthly =
                    billingCycle === 'annual'
                      ? Math.round(plan.annualPrice / 12)
                      : plan.monthlyPrice;

                  return (
                    <div
                      key={plan.planId}
                      className={`relative rounded-[22px] p-6 flex flex-col justify-between transition-all ${
                        isHighlighted
                          ? 'bg-white dark:bg-[#10251D] border-2 border-[#0A3126] dark:border-[#4C9A6E] shadow-[0_18px_44px_-18px_rgba(10,49,38,0.22)]'
                          : isSelected
                            ? 'bg-white dark:bg-[#10241C] border border-[#0A3126]/60 dark:border-[#4C9A6E]/70 shadow-[0_12px_30px_-16px_rgba(10,49,38,0.14)]'
                            : 'bg-white/90 dark:bg-[#0E2019] border border-[#E2EAE4] dark:border-[#1E3B2E] shadow-[0_8px_24px_-14px_rgba(10,49,38,0.08)] hover:border-[#BFD1C5] dark:hover:border-[#2C5240]'
                      }`}
                    >
                      {isHighlighted && (
                        <div className="absolute -top-3 left-1/2 -translate-x-1/2">
                          <span className="inline-flex items-center px-3.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#2E7D5B] text-white shadow-xs whitespace-nowrap">
                            Populer
                          </span>
                        </div>
                      )}

                      <div>
                        <div className="text-center pb-5 border-b border-[#EDF2EF] dark:border-[#183025]">
                          <h2 className="text-[15px] font-extrabold tracking-tight text-[#0A3126] dark:text-[#EAF3ED]">
                            {plan.name}
                          </h2>
                          <p className="text-xs text-[#617569] dark:text-[#8FA89A] mt-1">
                            {plan.subtitle}
                          </p>
                          <div className="mt-4 flex items-baseline justify-center gap-1 tabular-nums">
                            <span className="text-2xl font-extrabold tracking-tight text-[#0A3126] dark:text-[#EAF3ED]">
                              {formatIdr(displayMonthly)}
                            </span>
                            <span className="text-xs font-medium text-[#617569] dark:text-[#8FA89A]">
                              / bln
                            </span>
                          </div>
                          <div className="mt-1 text-[11px] text-[#7A8E82] dark:text-[#7D9889]">
                            {billingCycle === 'annual'
                              ? `Ditagih ${formatIdr(plan.annualPrice)} / tahun`
                              : plan.billingCaption}
                          </div>
                        </div>

                        <ul className="mt-5 space-y-2.5 text-xs text-[#30453A] dark:text-[#C5DACD]">
                          {plan.features.map((feat) => (
                            <li key={feat} className="flex items-start gap-2.5">
                              <Check className="w-3.5 h-3.5 text-[#1B8A5A] dark:text-[#6EE7B7] shrink-0 mt-0.5" />
                              <span className="leading-snug">{feat}</span>
                            </li>
                          ))}
                        </ul>
                      </div>

                      <div className="mt-7">
                        <MotionButton
                          type="button"
                          motionState={submitting && selectedPlanId === plan.planId ? 'loading' : 'idle'}
                          loadingLabel="Memproses..."
                          onClick={() => {
                            setSelectedPlanId(plan.planId);
                            if (!companyName.trim()) {
                              setOnboardingStep('profile');
                              return;
                            }
                            void executeRegistration(plan.planId);
                          }}
                          className={`w-full py-2.5 px-4 rounded-full text-xs font-semibold transition-colors whitespace-nowrap ${
                            isHighlighted
                              ? 'bg-[#0A3126] hover:bg-[#134A3B] text-white shadow-[0_10px_22px_-10px_rgba(10,49,38,0.6)]'
                              : 'border border-[#C9D6CE] dark:border-[#274B3A] bg-white dark:bg-[#10241C] text-[#0A3126] dark:text-[#EAF3ED] hover:bg-[#F2F7F4] dark:hover:bg-[#173227]'
                          }`}
                        >
                          {plan.ctaLabel}
                        </MotionButton>
                      </div>
                    </div>
                  );
                })}
              </div>
            </motion.section>
          )}

          {/* SCREEN 4: REGISTRATION CONFIRMATION & MANUAL PAYMENT INSTRUCTIONS */}
          {onboardingStep === 'success' && completedRegistration && (() => {
            const isManualApproval = completedRegistration.mode === 'approval_required';
            const refCode =
              completedRegistration.referenceCode ||
              completedRegistration.requestId?.slice(0, 12).toUpperCase() ||
              'REG-PENDING';
            const waUrl = buildFounderWhatsAppUrl({
              platformSettings,
              userName: platformUser?.displayName || completedRegistration.email,
              userEmail: completedRegistration.email,
              companyName: completedRegistration.companyName,
              planName: completedRegistration.planName,
              billingCycle: completedRegistration.billingCycle,
              amount: completedRegistration.amount,
              referenceCode: refCode,
              purpose: 'registration',
            });

            return (
              <motion.section
                key="step-success"
                initial={{ opacity: 0, y: 12, scale: 0.985 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -8, scale: 0.985 }}
                transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
                aria-label="Konfirmasi Pendaftaran Workspace"
                className="w-full max-w-[520px] rounded-[28px] bg-white/96 dark:bg-[#0D1F18]/96 backdrop-blur-xl border border-[#E5ECE7] dark:border-[#1B3529] shadow-[0_28px_72px_-20px_rgba(10,49,38,0.15),0_4px_16px_-4px_rgba(10,49,38,0.04)] dark:shadow-[0_28px_72px_-20px_rgba(0,0,0,0.65)] px-6 sm:px-9 py-8 sm:py-9 text-center"
              >
                {/* Badge */}
                <div className="flex justify-center mb-4">
                  <div className="relative w-20 h-20 rounded-full bg-gradient-to-br from-[#D6F3E4] to-[#EBF9F2] dark:from-[#123D2B] dark:to-[#0C291D] flex items-center justify-center shadow-[0_14px_34px_-10px_rgba(22,155,98,0.35)]">
                    <div className="w-16 h-16 rounded-full bg-gradient-to-br from-[#34B67A] to-[#1D8C59] flex items-center justify-center ring-4 ring-white/70 dark:ring-[#0D1F18]/70 shadow-inner">
                      <Check className="w-7 h-7 text-white stroke-[2.8]" />
                    </div>
                  </div>
                </div>

                <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight text-[#0A3126] dark:text-[#EAF3ED]">
                  {isManualApproval ? 'Pendaftaran Diterima — Lanjutkan Pembayaran' : 'Workspace Anda Siap!'}
                </h1>
                <p className="mt-2 text-[13px] sm:text-sm text-[#5B6D62] dark:text-[#96AEA0] leading-relaxed max-w-[390px] mx-auto">
                  Perusahaan <strong className="text-[#0A3126] dark:text-[#EAF3ED]">{completedRegistration.companyName}</strong> berhasil didaftarkan untuk paket{' '}
                  <strong className="text-[#0A3126] dark:text-[#EAF3ED]">{completedRegistration.planName}</strong>.
                </p>

                {/* Structured Summary Box */}
                <div className="mt-5 rounded-2xl bg-[#F4F7F5] dark:bg-[#10241C] border border-[#E2EAE4] dark:border-[#1E3B2E] divide-y divide-[#E4ECE7] dark:divide-[#1B3529] text-xs text-left">
                  <div className="px-4 py-3 flex items-center justify-between gap-4">
                    <span className="text-[#617569] dark:text-[#8FA89A]">Nama Perusahaan</span>
                    <span className="font-bold text-[#0A3126] dark:text-[#EAF3ED] text-right truncate">
                      {completedRegistration.companyName}
                    </span>
                  </div>
                  <div className="px-4 py-3 flex items-center justify-between gap-4">
                    <span className="text-[#617569] dark:text-[#8FA89A]">Paket &amp; Siklus</span>
                    <span className="font-semibold text-[#0A3126] dark:text-[#EAF3ED]">
                      {completedRegistration.planName} ({completedRegistration.billingCycle === 'annual' ? 'Tahunan' : 'Bulanan'})
                    </span>
                  </div>
                  {isManualApproval && (
                    <>
                      <div className="px-4 py-3 flex items-center justify-between gap-4">
                        <span className="text-[#617569] dark:text-[#8FA89A]">Nominal Pembayaran</span>
                        <span className="font-bold text-sm text-[#0A3126] dark:text-[#86E0B3] tabular-nums">
                          {formatIdr(completedRegistration.amount)}
                        </span>
                      </div>
                      <div className="px-4 py-3 flex items-center justify-between gap-4">
                        <span className="text-[#617569] dark:text-[#8FA89A]">Kode Referensi</span>
                        <div className="flex items-center gap-1.5">
                          <code className="font-mono font-bold text-[#0A3126] dark:text-[#EAF3ED]">{refCode}</code>
                          <button
                            type="button"
                            onClick={() => {
                              void navigator.clipboard?.writeText(refCode);
                              onNotify('Kode referensi disalin.');
                            }}
                            className="p-1 rounded hover:bg-[#E2EAE4] dark:hover:bg-[#1B3529]"
                            title="Salin kode referensi"
                          >
                            <Copy className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    </>
                  )}
                  <div className="px-4 py-3 flex items-center justify-between gap-4">
                    <span className="text-[#617569] dark:text-[#8FA89A]">Status</span>
                    <span className="inline-flex items-center gap-1.5 font-semibold text-[#0A3126] dark:text-[#EAF3ED]">
                      <span
                        className={`w-2 h-2 rounded-full ${
                          !isManualApproval
                            ? 'bg-[#1D9A64]'
                            : completedRegistration.paymentConfirmed
                              ? 'bg-[#0284C7]'
                              : 'bg-[#D97706]'
                        }`}
                        aria-hidden="true"
                      />
                      {!isManualApproval
                        ? 'Trial Aktif'
                        : completedRegistration.paymentConfirmed
                          ? 'Menunggu Verifikasi Founder'
                          : 'Menunggu Pembayaran Manual'}
                    </span>
                  </div>
                </div>

                {/* Manual Bank Transfer Details & Honest WhatsApp Instruction */}
                {isManualApproval && (
                  <div className="mt-4 rounded-2xl border border-[#DCE8E0] dark:border-[#1E3B2E] bg-[#F7FBF8] dark:bg-[#0B1C15] p-4 text-left text-xs space-y-2.5">
                    <div className="font-bold text-[#0A3126] dark:text-[#EAF3ED]">
                      Instruksi Pembayaran Manual (Transfer Bank)
                    </div>
                    {platformSettings?.bankAccountNumber ? (
                      <div className="space-y-1 text-[#30453A] dark:text-[#C5DACD]">
                        <div className="flex items-center justify-between gap-2">
                          <span>Bank:</span>
                          <strong>{platformSettings.bankName || '-'}</strong>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span>No. Rekening:</span>
                          <div className="flex items-center gap-1.5">
                            <code className="font-mono font-bold text-[#0A3126] dark:text-[#EAF3ED]">
                              {platformSettings.bankAccountNumber}
                            </code>
                            <button
                              type="button"
                              onClick={() => {
                                void navigator.clipboard?.writeText(platformSettings.bankAccountNumber || '');
                                onNotify('Nomor rekening disalin.');
                              }}
                              className="p-1 rounded hover:bg-[#E2EAE4] dark:hover:bg-[#1B3529]"
                              title="Salin nomor rekening"
                            >
                              <Copy className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span>Atas Nama:</span>
                          <strong>{platformSettings.bankAccountHolder || '-'}</strong>
                        </div>
                      </div>
                    ) : (
                      <p className="text-[#5B6D62] dark:text-[#96AEA0] leading-relaxed">
                        Hubungi Founder melalui tombol WhatsApp di bawah untuk menerima rincian rekening transfer resmi FARMO HUB.
                      </p>
                    )}
                    {platformSettings?.manualPaymentInstructions && (
                      <p className="text-[11px] text-[#5B6D62] dark:text-[#96AEA0] pt-1 border-t border-[#E4ECE7] dark:border-[#1B3529]">
                        {platformSettings.manualPaymentInstructions}
                      </p>
                    )}
                    <p className="text-[11px] text-amber-800 dark:text-amber-300 bg-amber-50/90 dark:bg-amber-950/40 border border-amber-200/70 dark:border-amber-900/50 rounded-xl p-2.5 leading-relaxed">
                      Bukti transfer tidak diunggah di dalam aplikasi. Setelah transfer, klik tombol WhatsApp di bawah lalu <strong>lampirkan bukti transfer langsung pada chat WhatsApp Founder</strong> agar akses workspace segera diverifikasi dan diaktifkan.
                    </p>
                  </div>
                )}

                {/* Action Buttons */}
                <div className="mt-6 space-y-2.5">
                  {isManualApproval ? (
                    <a
                      href={waUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => {
                        if (completedRegistration.requestId && !completedRegistration.paymentConfirmed) {
                          void handleMarkPaymentConfirmed(completedRegistration.requestId);
                        }
                      }}
                      className="w-full inline-flex items-center justify-center gap-2 py-3.5 px-6 rounded-full bg-[#16794B] hover:bg-[#12623D] text-white text-sm font-semibold shadow-[0_12px_26px_-10px_rgba(22,121,75,0.55)] transition-colors whitespace-nowrap"
                    >
                      <MessageCircle className="w-4 h-4 shrink-0" />
                      <span>Konfirmasi Pembayaran via WhatsApp Founder</span>
                      <ExternalLink className="w-3.5 h-3.5 shrink-0 opacity-85" />
                    </a>
                  ) : (
                    <MotionButton
                      type="button"
                      onClick={() => {
                        if (completedRegistration.tenantId) {
                          onSelectTenant(completedRegistration.tenantId);
                        } else {
                          setOnboardingStep('landing');
                        }
                      }}
                      className="w-full inline-flex items-center justify-center gap-2 py-3.5 px-6 rounded-full bg-[#0A3126] hover:bg-[#124737] text-white text-sm font-semibold shadow-[0_12px_26px_-10px_rgba(10,49,38,0.65)] transition-colors whitespace-nowrap"
                    >
                      <span>Masuk ke Workspace</span>
                      <ArrowRight className="w-4 h-4" />
                    </MotionButton>
                  )}

                  <MotionButton
                    type="button"
                    onClick={() => {
                      setCompletedRegistration(null);
                      setOnboardingStep('landing');
                    }}
                    className="w-full inline-flex items-center justify-center py-3 px-6 rounded-full border border-[#D4DFD7] dark:border-[#244435] bg-white dark:bg-[#10241C] hover:bg-[#F4F8F5] dark:hover:bg-[#163126] text-[#0A3126] dark:text-[#EAF3ED] text-sm font-semibold transition-colors whitespace-nowrap"
                  >
                    Buka Pemilih Workspace
                  </MotionButton>
                </div>
              </motion.section>
            );
          })()}
        </AnimatePresence>
      </main>

      {/* Quiet Minimalist Footer Links (All Interactive) */}
      <footer className="w-full px-6 pb-6 pt-2 flex items-center justify-center">
        <nav
          aria-label="Informasi FARMO HUB"
          className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs font-medium text-[#4D6256] dark:text-[#8FA89A]"
        >
          <button
            type="button"
            onClick={() => setFooterInfoTopic('ekosistem')}
            className="hover:text-[#0A3126] dark:hover:text-white transition-colors whitespace-nowrap"
          >
            Ekosistem
          </button>
          <span aria-hidden="true" className="text-[#B5C4BB] dark:text-[#355344]">
            ·
          </span>
          <button
            type="button"
            onClick={() => setFooterInfoTopic('operasional')}
            className="hover:text-[#0A3126] dark:hover:text-white transition-colors whitespace-nowrap"
          >
            Operasional
          </button>
          <span aria-hidden="true" className="text-[#B5C4BB] dark:text-[#355344]">
            ·
          </span>
          <button
            type="button"
            onClick={() => setFooterInfoTopic('akuntansi')}
            className="hover:text-[#0A3126] dark:hover:text-white transition-colors whitespace-nowrap"
          >
            Akuntansi
          </button>
          <span aria-hidden="true" className="text-[#B5C4BB] dark:text-[#355344]">
            ·
          </span>
          <button
            type="button"
            onClick={() => openPlansStep(onboardingStep === 'profile' ? 'profile' : 'landing')}
            className="hover:text-[#0A3126] dark:hover:text-white transition-colors whitespace-nowrap"
          >
            Paket SaaS
          </button>
        </nav>
      </footer>

      {/* Feature Info Modal for Ekosistem / Operasional / Akuntansi Footer Links */}
      <MotionModal
        open={footerInfoTopic !== null}
        title={footerInfoTopic ? FOOTER_TOPIC_CONTENT[footerInfoTopic].title : ''}
        subtitle={footerInfoTopic ? FOOTER_TOPIC_CONTENT[footerInfoTopic].subtitle : ''}
        onClose={() => setFooterInfoTopic(null)}
        maxWidthClass="max-w-lg"
      >
        {footerInfoTopic && (
          <div className="space-y-4">
            <div className="space-y-3">
              {FOOTER_TOPIC_CONTENT[footerInfoTopic].points.map((item) => (
                <div
                  key={item.heading}
                  className="rounded-2xl bg-[#F6FAF7] dark:bg-[#0B1C15] border border-[#E3ECE6] dark:border-[#1B3529] p-4"
                >
                  <div className="flex items-center gap-2 text-xs font-bold text-[#0A3126] dark:text-[#EAF3ED]">
                    <ShieldCheck className="w-4 h-4 text-[#1B8A5A] shrink-0" />
                    <span>{item.heading}</span>
                  </div>
                  <p className="mt-1.5 text-xs text-[#55695E] dark:text-[#96AEA0] leading-relaxed">
                    {item.detail}
                  </p>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2 border-t border-[#EDF2EF] dark:border-[#183025]">
              <button
                type="button"
                onClick={() => {
                  setFooterInfoTopic(null);
                  openPlansStep(onboardingStep === 'profile' ? 'profile' : 'landing');
                }}
                className="px-4 py-2 text-xs font-semibold rounded-full border border-[#D4DFD7] dark:border-[#244435] text-[#0A3126] dark:text-[#EAF3ED] hover:bg-[#F3F7F4] dark:hover:bg-[#152B21] transition-colors"
              >
                Lihat Paket SaaS
              </button>
              <button
                type="button"
                onClick={() => {
                  setFooterInfoTopic(null);
                  setOnboardingStep('profile');
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-full bg-[#0A3126] text-white hover:bg-[#134A3B] transition-colors"
              >
                <span>Daftar Perusahaan Baru</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </MotionModal>
    </OnboardingBackdrop>
  );
}
