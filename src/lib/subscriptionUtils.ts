/**
 * Shared subscription lifecycle, Asia/Jakarta timezone formatting,
 * automatic expiration evaluation, renewal date calculation, and
 * WhatsApp manual-payment confirmation helpers for FARMO HUB.
 */

import type { BillingCycle, PlatformSetting, SubscriptionPlan, Tenant } from '../types/farmo';

export const JAKARTA_TIMEZONE = 'Asia/Jakarta';
export const DEFAULT_MONTHLY_DAYS = 30;
export const DEFAULT_ANNUAL_DAYS = 365;
export const DEFAULT_FOUNDER_WHATSAPP = '6281200000000';
export const PRIMARY_PROTECTED_TENANT_ID = 'tiramo_farm';

export type EffectiveSubscriptionStatus =
  | 'active'
  | 'trial'
  | 'expiring_soon'
  | 'expired'
  | 'pending'
  | 'suspended'
  | 'inactive'
  | 'cancelled'
  | 'deleted';

export type ExpiryWarningLevel = 'none' | '7d' | '3d' | '1d' | 'expired';

export interface SubscriptionEvaluation {
  isProtected: boolean;
  effectiveStatus: EffectiveSubscriptionStatus;
  isOperational: boolean;
  isExpired: boolean;
  isExpiringSoon: boolean;
  warningLevel: ExpiryWarningLevel;
  daysRemaining: number | null;
  startDateMs: number | null;
  endDateMs: number | null;
  startDateLabel: string;
  endDateLabel: string;
  lockReason: string | null;
}

/**
 * Safely converts Firestore Timestamp, serialized timestamp object, Date, or ISO string to epoch ms.
 * Plain YYYY-MM-DD strings are interpreted in Asia/Jakarta (+07:00):
 * - mode='end'   -> 23:59:59.999 WIB
 * - mode='start' -> 00:00:00.000 WIB
 */
export function parseDateToMs(val: unknown, mode: 'start' | 'end' = 'end'): number | null {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  if (val instanceof Date) {
    const ms = val.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof val === 'object') {
    const obj = val as {
      toMillis?: () => number;
      toDate?: () => Date;
      seconds?: number;
      _seconds?: number;
      nanoseconds?: number;
      _nanoseconds?: number;
    };
    if (typeof obj.toMillis === 'function') {
      const ms = obj.toMillis();
      return Number.isFinite(ms) ? ms : null;
    }
    if (typeof obj.toDate === 'function') {
      const ms = obj.toDate().getTime();
      return Number.isFinite(ms) ? ms : null;
    }
    const secs = typeof obj.seconds === 'number' ? obj.seconds : obj._seconds;
    if (typeof secs === 'number' && Number.isFinite(secs)) {
      const nanos = typeof obj.nanoseconds === 'number' ? obj.nanoseconds : (obj._nanoseconds ?? 0);
      return secs * 1000 + Math.floor(nanos / 1_000_000);
    }
    return null;
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      const suffix = mode === 'start' ? 'T00:00:00.000+07:00' : 'T23:59:59.999+07:00';
      const ms = Date.parse(`${trimmed}${suffix}`);
      return Number.isFinite(ms) ? ms : null;
    }
    const ms = Date.parse(trimmed);
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

export function getTodayJakartaYmd(nowMs = Date.now()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: JAKARTA_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(nowMs));
  const y = parts.find((p) => p.type === 'year')?.value || '2026';
  const m = parts.find((p) => p.type === 'month')?.value || '01';
  const d = parts.find((p) => p.type === 'day')?.value || '01';
  return `${y}-${m}-${d}`;
}

export function addDaysToYmd(ymd: string, days: number): string {
  const baseMs = parseDateToMs(ymd, 'start') ?? Date.now();
  const targetMs = baseMs + Math.round(days) * 86_400_000;
  return getTodayJakartaYmd(targetMs);
}

export function startOfJakartaDayDate(ymd: string): Date {
  const ms = parseDateToMs(ymd, 'start') ?? Date.now();
  return new Date(ms);
}

export function endOfJakartaDayDate(ymd: string): Date {
  const ms = parseDateToMs(ymd, 'end') ?? Date.now();
  return new Date(ms);
}

export function formatJakartaDate(val: unknown): string {
  const ms = parseDateToMs(val, 'end');
  if (!ms) return '-';
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: JAKARTA_TIMEZONE,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(new Date(ms));
}

export function formatJakartaDateTime(val: unknown): string {
  const ms = parseDateToMs(val, 'end');
  if (!ms) return '-';
  return `${new Intl.DateTimeFormat('id-ID', {
    timeZone: JAKARTA_TIMEZONE,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(ms))} WIB`;
}

export function evaluateTenantSubscription(
  tenant: Partial<Tenant> | null | undefined,
  nowMs = Date.now(),
): SubscriptionEvaluation {
  if (!tenant) {
    return {
      isProtected: false,
      effectiveStatus: 'inactive',
      isOperational: false,
      isExpired: false,
      isExpiringSoon: false,
      warningLevel: 'none',
      daysRemaining: null,
      startDateMs: null,
      endDateMs: null,
      startDateLabel: '-',
      endDateLabel: '-',
      lockReason: 'Data workspace tidak ditemukan.',
    };
  }

  const isProtected = tenant.tenantId === PRIMARY_PROTECTED_TENANT_ID;
  const rawStatus = String(tenant.status || 'inactive');
  const startDateMs =
    parseDateToMs(tenant.subscriptionStartTs, 'start') ??
    parseDateToMs(tenant.subscriptionStartAt, 'start') ??
    parseDateToMs(tenant.createdAt, 'start');
  const endDateMs =
    parseDateToMs(tenant.subscriptionEndTs, 'end') ??
    parseDateToMs(tenant.subscriptionEndsAt, 'end') ??
    (rawStatus === 'trial' ? parseDateToMs(tenant.trialEndsAt, 'end') : null);

  const startDateLabel = formatJakartaDate(startDateMs);
  const endDateLabel = formatJakartaDate(endDateMs);

  if (tenant.deleted === true || rawStatus === 'deleted') {
    return {
      isProtected,
      effectiveStatus: 'deleted',
      isOperational: false,
      isExpired: false,
      isExpiringSoon: false,
      warningLevel: 'none',
      daysRemaining: null,
      startDateMs,
      endDateMs,
      startDateLabel,
      endDateLabel,
      lockReason: 'Workspace ini telah dihapus oleh administrator platform.',
    };
  }

  if (rawStatus === 'pending') {
    return {
      isProtected,
      effectiveStatus: 'pending',
      isOperational: false,
      isExpired: false,
      isExpiringSoon: false,
      warningLevel: 'none',
      daysRemaining: null,
      startDateMs,
      endDateMs,
      startDateLabel,
      endDateLabel,
      lockReason: 'Registrasi workspace masih menunggu verifikasi dan persetujuan Founder.',
    };
  }

  if (rawStatus === 'suspended' || rawStatus === 'inactive' || rawStatus === 'cancelled') {
    return {
      isProtected,
      effectiveStatus: rawStatus,
      isOperational: false,
      isExpired: false,
      isExpiringSoon: false,
      warningLevel: 'none',
      daysRemaining: endDateMs !== null ? Math.ceil((endDateMs - nowMs) / 86_400_000) : null,
      startDateMs,
      endDateMs,
      startDateLabel,
      endDateLabel,
      lockReason:
        rawStatus === 'suspended'
          ? 'Workspace sedang ditangguhkan oleh administrator platform.'
          : rawStatus === 'cancelled'
            ? 'Langganan workspace ini telah dibatalkan.'
            : 'Workspace sedang dinonaktifkan.',
    };
  }

  const daysRemaining = endDateMs !== null ? Math.ceil((endDateMs - nowMs) / 86_400_000) : null;
  const expiredByDate = !isProtected && endDateMs !== null && nowMs > endDateMs;
  const expiredByStatus = !isProtected && (rawStatus === 'expired' || rawStatus === 'past_due');

  if (expiredByDate || expiredByStatus) {
    return {
      isProtected,
      effectiveStatus: 'expired',
      isOperational: false,
      isExpired: true,
      isExpiringSoon: false,
      warningLevel: 'expired',
      daysRemaining: daysRemaining !== null ? Math.min(0, daysRemaining) : 0,
      startDateMs,
      endDateMs,
      startDateLabel,
      endDateLabel,
      lockReason: `Masa berlaku langganan berakhir pada ${endDateLabel}. Perpanjang langganan melalui Founder FARMO HUB untuk membuka kembali akses operasional.`,
    };
  }

  const isExpiringSoon = !isProtected && daysRemaining !== null && daysRemaining >= 0 && daysRemaining <= 7;
  const warningLevel: ExpiryWarningLevel = !isExpiringSoon
    ? 'none'
    : daysRemaining! <= 1
      ? '1d'
      : daysRemaining! <= 3
        ? '3d'
        : '7d';

  const effectiveStatus: EffectiveSubscriptionStatus = isExpiringSoon
    ? 'expiring_soon'
    : rawStatus === 'trial'
      ? 'trial'
      : 'active';

  return {
    isProtected,
    effectiveStatus,
    isOperational: rawStatus === 'active' || rawStatus === 'trial',
    isExpired: false,
    isExpiringSoon,
    warningLevel,
    daysRemaining,
    startDateMs,
    endDateMs,
    startDateLabel,
    endDateLabel,
    lockReason: null,
  };
}

export function getPlanDurationDays(
  plan: SubscriptionPlan | undefined,
  billingCycle: BillingCycle,
): number {
  if (billingCycle === 'annual') {
    const d = Number(plan?.annualDurationDays);
    return Number.isFinite(d) && d > 0 ? Math.round(d) : DEFAULT_ANNUAL_DAYS;
  }
  const d = Number(plan?.monthlyDurationDays);
  return Number.isFinite(d) && d > 0 ? Math.round(d) : DEFAULT_MONTHLY_DAYS;
}

export function computeRenewalDates(params: {
  currentEndAt?: string | null;
  currentEndTs?: unknown;
  billingCycle: BillingCycle;
  durationDays?: number;
  customStartYmd?: string;
  nowMs?: number;
}): { startDateYmd: string; endDateYmd: string; preservedRemainingDays: boolean } {
  const nowMs = params.nowMs ?? Date.now();
  const todayYmd = getTodayJakartaYmd(nowMs);
  const duration =
    params.durationDays && params.durationDays > 0
      ? Math.round(params.durationDays)
      : params.billingCycle === 'annual'
        ? DEFAULT_ANNUAL_DAYS
        : DEFAULT_MONTHLY_DAYS;

  const currentEndMs =
    parseDateToMs(params.currentEndTs, 'end') ?? parseDateToMs(params.currentEndAt, 'end');

  if (params.customStartYmd && /^\d{4}-\d{2}-\d{2}$/.test(params.customStartYmd)) {
    return {
      startDateYmd: params.customStartYmd,
      endDateYmd: addDaysToYmd(params.customStartYmd, duration),
      preservedRemainingDays: false,
    };
  }

  // If tenant is still active (current end > now), extend from existing end date so remaining days are preserved
  if (currentEndMs !== null && currentEndMs > nowMs) {
    const existingEndYmd = getTodayJakartaYmd(currentEndMs);
    return {
      startDateYmd: todayYmd,
      endDateYmd: addDaysToYmd(existingEndYmd, duration),
      preservedRemainingDays: true,
    };
  }

  // Already expired or no end date: start fresh from today
  return {
    startDateYmd: todayYmd,
    endDateYmd: addDaysToYmd(todayYmd, duration),
    preservedRemainingDays: false,
  };
}

export function sanitizeWhatsappPhone(raw?: string | null): string {
  const digits = String(raw || '').replace(/[^\d]/g, '');
  if (!digits) return DEFAULT_FOUNDER_WHATSAPP;
  if (digits.startsWith('0')) return `62${digits.slice(1)}`;
  return digits;
}

export function buildFounderWhatsAppUrl(params: {
  platformSettings?: PlatformSetting | null;
  userName?: string;
  userEmail?: string;
  companyName: string;
  planName: string;
  billingCycle: BillingCycle;
  amount: number;
  referenceCode: string;
  purpose: 'registration' | 'renewal';
  expiredAtLabel?: string;
}): string {
  const waNumber = sanitizeWhatsappPhone(params.platformSettings?.founderWhatsapp);
  const cycleLabel = params.billingCycle === 'annual' ? 'Tahunan (365 hari)' : 'Bulanan (30 hari)';
  const amountFormatted = new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(Math.max(0, Number(params.amount || 0)));

  const lines =
    params.purpose === 'renewal'
      ? [
          'Halo Founder FARMO HUB,',
          'Saya ingin melakukan konfirmasi perpanjangan langganan workspace FARMO HUB:',
          '',
          `• Nama Pengguna: ${params.userName || '-'}`,
          `• Email Akun: ${params.userEmail || '-'}`,
          `• Perusahaan / Tenant: ${params.companyName}`,
          `• Paket Pilihan: ${params.planName}`,
          `• Siklus Langganan: ${cycleLabel}`,
          `• Nominal Transfer: ${amountFormatted}`,
          ...(params.expiredAtLabel ? [`• Tanggal Berakhir Sebelumnya: ${params.expiredAtLabel}`] : []),
          `• Nomor Referensi: ${params.referenceCode}`,
          '',
          'Bukti transfer akan saya lampirkan langsung di chat WhatsApp ini. Mohon bantuannya untuk verifikasi dan perpanjangan akses. Terima kasih.',
        ]
      : [
          'Halo Founder FARMO HUB,',
          'Saya telah mendaftarkan perusahaan baru di FARMO HUB dan ingin konfirmasi pembayaran manual:',
          '',
          `• Nama Pengguna: ${params.userName || '-'}`,
          `• Email Akun: ${params.userEmail || '-'}`,
          `• Nama Perusahaan / Farm: ${params.companyName}`,
          `• Paket Dipilih: ${params.planName}`,
          `• Siklus Langganan: ${cycleLabel}`,
          `• Nominal Pembayaran: ${amountFormatted}`,
          `• Nomor Referensi Registrasi: ${params.referenceCode}`,
          '',
          'Bukti transfer akan saya lampirkan langsung di chat WhatsApp ini untuk diverifikasi agar workspace dapat diaktifkan. Terima kasih.',
        ];

  return `https://wa.me/${waNumber}?text=${encodeURIComponent(lines.join('\n'))}`;
}
