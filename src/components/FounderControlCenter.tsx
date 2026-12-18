import React, { useEffect, useMemo, useState } from 'react';
import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { User } from 'firebase/auth';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import {
  ArrowLeft,
  Ban,
  CalendarClock,
  Check,
  CheckCircle2,
  Megaphone,
  MessageCircle,
  Pencil,
  RefreshCw,
  Shield,
  ShieldCheck,
  Trash2,
  Users,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { FOUNDER_EMAIL, logPlatformAudit, TIRAMO_TENANT_ID } from '../services/bootstrapService';
import {
  approveTenantRequestViaApi,
  changePlatformUserStatusViaApi,
  changeTenantStatusViaApi,
  createPlatformUserViaApi,
  manageTenantSubscriptionViaApi,
  purgeDeletedTenantViaApi,
  rejectTenantRequestViaApi,
  softDeletePlatformUserViaApi,
  softDeleteTenantViaApi,
  updatePlatformUserViaApi,
  updateTenantViaApi,
} from '../services/governanceService';
import { formatIdr, generateDocId } from '../lib/formatters';
import { safeNumber } from '../lib/firestoreSanitize';
import {
  DEFAULT_FOUNDER_WHATSAPP,
  evaluateTenantSubscription,
  formatJakartaDate,
} from '../lib/subscriptionUtils';
import type {
  BillingCycle,
  FeatureFlag,
  PlatformAnnouncement,
  PlatformBackupTelemetry,
  PlatformPayment,
  PlatformRole,
  PlatformSetting,
  PlatformUser,
  SubscriptionPlan,
  SubscriptionStatus,
  SupportTicket,
  Tenant,
  TenantRequest,
} from '../types/farmo';
import { KpiMetric, PanelCard } from './ui/Primitives';
import { AppIcon } from './branding/AppIcon';
import { LoadingIndicator } from './branding/LoadingIndicator';
import { formatBytes } from '../services/backupService';
import { SearchableDropdown } from './shared/SearchableDropdown';
import {
  ApproveTenantRequestModal,
  EditPlatformUserModal,
  EditTenantModal,
  ManageTenantSubscriptionModal,
  PlatformUserActionConfirmModal,
  RowActionMenu,
  TenantPermanentPurgeModal,
  TenantSoftDeleteModal,
  TenantStatusConfirmModal,
  type RowActionItem,
} from './governance/GovernanceModals';
import { PlatformDataRecoveryPanel } from './founder/PlatformDataRecoveryPanel';

interface FounderControlCenterProps {
  user: User;
  platformUser: PlatformUser;
  onExitToWorkspace: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

type FounderTab = 'overview' | 'tenants' | 'backup_health' | 'plans' | 'staff' | 'billing' | 'announcements' | 'audit';

export function FounderControlCenter({
  user,
  platformUser,
  onExitToWorkspace,
  onNotify,
}: FounderControlCenterProps) {
  const [tab, setTab] = useState<FounderTab>('overview');
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [requests, setRequests] = useState<TenantRequest[]>([]);
  const [staff, setStaff] = useState<PlatformUser[]>([]);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [payments, setPayments] = useState<PlatformPayment[]>([]);
  const [announcements, setAnnouncements] = useState<PlatformAnnouncement[]>([]);
  const [flags, setFlags] = useState<FeatureFlag[]>([]);
  const [settings, setSettings] = useState<PlatformSetting | null>(null);
  const [auditLogs, setAuditLogs] = useState<Array<Record<string, unknown>>>([]);
  const [backupTelemetry, setBackupTelemetry] = useState<PlatformBackupTelemetry[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [loading, setLoading] = useState(true);

  // Announcement form
  const [annTitle, setAnnTitle] = useState('');
  const [annBody, setAnnBody] = useState('');
  const [annType, setAnnType] = useState<PlatformAnnouncement['type']>('feature');
  const [annScope, setAnnScope] = useState<PlatformAnnouncement['targetScope']>('all');

  // Plan editor state
  const [editingPlan, setEditingPlan] = useState<SubscriptionPlan | null>(null);

  // Staff creation form
  const [staffUid, setStaffUid] = useState('');
  const [staffEmail, setStaffEmail] = useState('');
  const [staffName, setStaffName] = useState('');
  const [staffRole, setStaffRole] = useState<'platform_admin' | 'support_admin'>('support_admin');
  const [staffSearch, setStaffSearch] = useState('');
  const [staffStatusFilter, setStaffStatusFilter] = useState<'all' | 'active' | 'inactive' | 'deleted'>('all');
  const [tenantStatusFilter, setTenantStatusFilter] = useState<
    'all' | 'operational' | 'expiring_soon' | 'expired' | 'inactive' | 'deleted'
  >('all');

  // Founder Manual Payment & WhatsApp Settings form
  const [waNumberInput, setWaNumberInput] = useState(DEFAULT_FOUNDER_WHATSAPP);
  const [bankNameInput, setBankNameInput] = useState('');
  const [bankAccountInput, setBankAccountInput] = useState('');
  const [bankHolderInput, setBankHolderInput] = useState('');
  const [paymentNoteInput, setPaymentNoteInput] = useState('');
  const [savingPaymentCfg, setSavingPaymentCfg] = useState(false);

  // Governance Modals state
  const [approvingRequest, setApprovingRequest] = useState<TenantRequest | null>(null);
  const [managingSubscriptionTenant, setManagingSubscriptionTenant] = useState<Tenant | null>(null);
  const [editingTenant, setEditingTenant] = useState<Tenant | null>(null);
  const [tenantStatusConfirm, setTenantStatusConfirm] = useState<{
    tenant: Tenant;
    action: 'activate' | 'deactivate';
  } | null>(null);
  const [deletingTenant, setDeletingTenant] = useState<Tenant | null>(null);
  const [purgingTenant, setPurgingTenant] = useState<Tenant | null>(null);

  const [editingPlatformUser, setEditingPlatformUser] = useState<PlatformUser | null>(null);
  const [platformUserConfirm, setPlatformUserConfirm] = useState<{
    user: PlatformUser;
    action: 'activate' | 'deactivate' | 'delete';
  } | null>(null);

  const isFounder = platformUser.platformRole === 'founder';
  const isPlatformAdminOrFounder =
    platformUser.platformRole === 'founder' || platformUser.platformRole === 'platform_admin';
  const callerIsPrimaryFounder = (user.email || '').trim().toLowerCase() === FOUNDER_EMAIL;

  const loadAllPlatformData = async () => {
    setLoading(true);
    try {
      const [
        tenantsSnap,
        plansSnap,
        ticketsSnap,
        annSnap,
        flagsSnap,
        settingsSnap,
      ] = await Promise.all([
        getDocs(query(collection(db, 'tenants'), limit(100))),
        getDocs(query(collection(db, 'subscription_plans'), limit(20))),
        getDocs(query(collection(db, 'support_tickets'), limit(50))),
        getDocs(query(collection(db, 'platform_announcements'), limit(30))),
        getDocs(query(collection(db, 'feature_flags'), limit(30))),
        getDocs(query(collection(db, 'platform_settings'), limit(5))),
      ]);

      setTenants(tenantsSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Tenant, 'id'>) })));
      setPlans(plansSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SubscriptionPlan, 'id'>) })));
      setTickets(ticketsSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SupportTicket, 'id'>) })));
      setAnnouncements(annSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PlatformAnnouncement, 'id'>) })));
      setFlags(flagsSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<FeatureFlag, 'id'>) })));
      const globalSetting = settingsSnap.docs.find((d) => d.id === 'global');
      if (globalSetting) {
        const sData = globalSetting.data() as PlatformSetting;
        setSettings(sData);
        setWaNumberInput(sData.founderWhatsapp || DEFAULT_FOUNDER_WHATSAPP);
        setBankNameInput(sData.bankName || 'Bank BCA');
        setBankAccountInput(sData.bankAccountNumber || '');
        setBankHolderInput(sData.bankAccountHolder || 'FARMO HUB / Tiramo Farm');
        setPaymentNoteInput(
          sData.manualPaymentInstructions ||
            'Lakukan transfer sesuai nominal paket ke rekening resmi Founder, lalu klik tombol Konfirmasi via WhatsApp dan lampirkan bukti transfer di chat WhatsApp.',
        );
      }

      if (isFounder || platformUser.platformRole === 'platform_admin') {
        const [reqSnap, staffSnap, paySnap, auditSnap, bkpTelSnap] = await Promise.all([
          getDocs(query(collection(db, 'tenant_requests'), limit(50))),
          getDocs(query(collection(db, 'platform_users'), limit(100))),
          getDocs(query(collection(db, 'platform_payments'), limit(100))),
          getDocs(query(collection(db, 'platform_audit_logs'), limit(80))),
          getDocs(query(collection(db, 'platform_backup_telemetry'), limit(100))).catch(() => ({ docs: [] })),
        ]);
        setRequests(reqSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TenantRequest, 'id'>) })));
        setStaff(staffSnap.docs.map((d) => d.data() as PlatformUser));
        setPayments(paySnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PlatformPayment, 'id'>) })));
        setAuditLogs(auditSnap.docs.map((d) => ({ id: d.id, ...d.data() })));
        setBackupTelemetry(
          bkpTelSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PlatformBackupTelemetry, 'id'>) }))
        );
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'platform_control_center');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAllPlatformData();
  }, []);

  const metrics = useMemo(() => {
    const planMap = Object.fromEntries(plans.map((p) => [p.planId, p]));
    const evaluated = tenants.map((t) => ({ tenant: t, sub: evaluateTenantSubscription(t) }));
    const activeTenants = evaluated.filter((x) => x.sub.isOperational && x.tenant.status === 'active').map((x) => x.tenant);
    const trialTenants = evaluated.filter((x) => x.sub.isOperational && x.tenant.status === 'trial').map((x) => x.tenant);
    const expiringSoonTenants = evaluated.filter((x) => x.sub.isOperational && x.sub.isExpiringSoon);
    const expiredTenants = evaluated.filter((x) => x.sub.isExpired);
    const suspendedTenants = evaluated.filter(
      (x) => !x.sub.isExpired && (x.tenant.status === 'suspended' || x.tenant.status === 'inactive' || x.tenant.status === 'cancelled'),
    );
    const pendingPaymentReqs = requests.filter((r) => r.status === 'pending' || r.status === 'pending_payment');
    const pendingVerificationReqs = requests.filter((r) => r.status === 'pending_verification');

    const mrr = activeTenants.reduce((sum, t) => {
      const plan = planMap[t.planId];
      if (!plan) return sum;
      return sum + (t.billingCycle === 'annual' ? plan.annualPrice / 12 : plan.monthlyPrice);
    }, 0);

    const totalUsers = tenants.reduce((s, t) => s + Number(t.memberCount || 0), 0);
    const totalStorageMb = tenants.reduce((s, t) => s + Number(t.storageUsedMb || 0), 0);
    const totalAiTokens = tenants.reduce((s, t) => s + Number(t.aiTokensUsed || 0), 0);

    const revenueByPlan = plans.map((p) => {
      const count = activeTenants.filter((t) => t.planId === p.planId).length;
      return {
        name: p.name.replace('FARMO ', ''),
        tenants: count,
        mrr: count * p.monthlyPrice,
      };
    });

    return {
      totalTenants: tenants.filter((t) => !t.deleted && t.status !== 'deleted').length,
      activeCount: activeTenants.length,
      trialCount: trialTenants.length,
      expiringSoonCount: expiringSoonTenants.length,
      expiredCount: expiredTenants.length,
      suspendedCount: suspendedTenants.length,
      pendingRequestsCount: pendingPaymentReqs.length,
      pendingVerificationCount: pendingVerificationReqs.length,
      mrr,
      arr: mrr * 12,
      totalUsers,
      totalStorageMb,
      totalAiTokens,
      openTickets: tickets.filter((t) => t.status === 'open' || t.status === 'in_progress').length,
      revenueByPlan,
    };
  }, [tenants, plans, requests, tickets]);

  const refreshAuditLogsOnly = async () => {
    try {
      const auditSnap = await getDocs(query(collection(db, 'platform_audit_logs'), limit(80)));
      setAuditLogs(auditSnap.docs.map((d) => ({ id: d.id, ...d.data() })));
    } catch {
      // Ignore silent refresh errors
    }
  };

  const handleUpdateTenant = async (payload: {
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
  }) => {
    try {
      const res = await updateTenantViaApi(payload);
      setTenants((prev) =>
        prev.map((t) => (t.tenantId === payload.tenantId ? { ...t, ...res.tenant } : t)),
      );
      onNotify(`Data tenant "${res.tenant.name}" berhasil diperbarui.`);
      void refreshAuditLogsOnly();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal memperbarui tenant.', 'error');
      throw err;
    }
  };

  const handleConfirmTenantStatus = async (
    tenant: Tenant,
    action: 'activate' | 'deactivate',
    reason: string,
  ) => {
    try {
      const res = await changeTenantStatusViaApi({
        tenantId: tenant.tenantId,
        action,
        reason: reason || undefined,
      });
      setTenants((prev) =>
        prev.map((t) => (t.tenantId === tenant.tenantId ? { ...t, ...res.tenant } : t)),
      );
      onNotify(
        action === 'activate'
          ? `Tenant "${tenant.name}" berhasil diaktifkan.`
          : `Tenant "${tenant.name}" dinonaktifkan. Seluruh akses operasional telah ditutup.`,
      );
      void refreshAuditLogsOnly();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal mengubah status tenant.', 'error');
      throw err;
    }
  };

  const handleConfirmSoftDeleteTenant = async (payload: {
    tenantId: string;
    confirmTenantName: string;
    confirmPhrase: string;
    reason: string;
  }) => {
    try {
      const res = await softDeleteTenantViaApi(payload);
      setTenants((prev) =>
        prev.map((t) => (t.tenantId === payload.tenantId ? { ...t, ...res.tenant } : t)),
      );
      onNotify(
        `Tenant "${res.tenant.name}" berhasil dihapus (Soft Delete). ${res.suspendedMemberships} keanggotaan aktif ditangguhkan.`,
      );
      void refreshAuditLogsOnly();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menghapus tenant.', 'error');
      throw err;
    }
  };

  const handleConfirmPurgeTenant = async (payload: {
    tenantId: string;
    confirmTenantName: string;
    confirmPhrase: string;
  }) => {
    try {
      const res = await purgeDeletedTenantViaApi(payload);
      setTenants((prev) => prev.filter((t) => t.tenantId !== payload.tenantId));
      setBackupTelemetry((prev) => prev.filter((b) => b.tenantId !== payload.tenantId));
      const unlockNote = res.ownerLockReleased
        ? ` Akun ${res.ownerEmail} kini dapat mendaftar ulang.`
        : '';
      onNotify(
        `Tenant "${res.tenantName}" beserta ${res.deletedCounts.totalDocuments} dokumen & log terkait telah dihapus permanen.${unlockNote}`,
      );
      void loadAllPlatformData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menghapus permanen tenant.', 'error');
      throw err;
    }
  };

  const handleConfirmApproveRequest = async (payload: {
    requestId: string;
    planId: string;
    billingCycle: BillingCycle;
    amount: number;
    startDate: string;
    endDate: string;
    initialStatus: 'active' | 'trial';
    verificationNotes: string;
  }) => {
    try {
      const res = await approveTenantRequestViaApi(payload.requestId, {
        planId: payload.planId,
        billingCycle: payload.billingCycle,
        amount: payload.amount,
        startDate: payload.startDate,
        endDate: payload.endDate,
        initialStatus: payload.initialStatus,
        verificationNotes: payload.verificationNotes,
      });
      setRequests((prev) =>
        prev.map((r) =>
          r.id === payload.requestId
            ? {
                ...r,
                status: 'approved',
                reviewedBy: user.uid,
                verificationNotes: payload.verificationNotes,
                approvedTenantId: res.tenantId,
              }
            : r,
        ),
      );
      setTenants((prev) => [res.tenant, ...prev]);
      onNotify(
        `Pembayaran diverifikasi! Tenant "${res.tenant.name}" aktif hingga ${formatJakartaDate(payload.endDate)} WIB.`,
      );
      void loadAllPlatformData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menyetujui permohonan.', 'error');
      throw err;
    }
  };

  const handleManageSubscription = async (payload: {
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
  }) => {
    try {
      const res = await manageTenantSubscriptionViaApi(payload);
      setTenants((prev) =>
        prev.map((t) => (t.tenantId === payload.tenantId ? { ...t, ...res.tenant } : t)),
      );
      onNotify(
        payload.mode === 'renew'
          ? `Langganan "${res.tenant.name}" berhasil diperpanjang hingga ${formatJakartaDate(res.tenant.subscriptionEndsAt)} WIB.`
          : `Pengaturan langganan "${res.tenant.name}" berhasil diperbarui.`,
      );
      void loadAllPlatformData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal memperbarui langganan tenant.', 'error');
      throw err;
    }
  };

  const handleSaveManualPaymentSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isFounder) return;
    setSavingPaymentCfg(true);
    try {
      await setDoc(
        doc(db, 'platform_settings', 'global'),
        {
          founderWhatsapp: waNumberInput.trim(),
          bankName: bankNameInput.trim(),
          bankAccountNumber: bankAccountInput.trim(),
          bankAccountHolder: bankHolderInput.trim(),
          manualPaymentInstructions: paymentNoteInput.trim(),
          updatedBy: user.uid,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
      await logPlatformAudit({
        actorUid: user.uid,
        actorEmail: user.email ?? '',
        action: 'UPDATE_MANUAL_PAYMENT_CONFIG',
        module: 'Platform Settings',
        targetId: 'global',
        beforeSummary: settings?.founderWhatsapp || '-',
        afterSummary: `WA=${waNumberInput.trim()}; Bank=${bankNameInput.trim()} ${bankAccountInput.trim()}`,
        reason: 'Pembaruan konfigurasi transfer manual & WhatsApp Founder',
      });
      onNotify('Pengaturan rekening transfer manual & WhatsApp Founder berhasil disimpan.');
      void loadAllPlatformData();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, 'platform_settings/global');
    } finally {
      setSavingPaymentCfg(false);
    }
  };

  const handleRejectRequest = async (req: TenantRequest) => {
    try {
      await rejectTenantRequestViaApi(
        req.id,
        'Ditolak oleh Founder — silakan hubungi WhatsApp Founder untuk klarifikasi pembayaran.',
      );
      setRequests((prev) =>
        prev.map((r) => (r.id === req.id ? { ...r, status: 'rejected', reviewedBy: user.uid } : r)),
      );
      onNotify(`Permohonan "${req.companyName}" ditolak dan kunci registrasi pending dilepas.`);
      void refreshAuditLogsOnly();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menolak permohonan.', 'error');
    }
  };

  const handleSavePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPlan) return;
    try {
      await updateDoc(doc(db, 'subscription_plans', editingPlan.planId), {
        name: editingPlan.name,
        description: editingPlan.description,
        monthlyPrice: Math.max(0, safeNumber(editingPlan.monthlyPrice)),
        annualPrice: Math.max(0, safeNumber(editingPlan.annualPrice)),
        monthlyDurationDays: Math.max(1, Math.round(safeNumber(editingPlan.monthlyDurationDays, 30))),
        annualDurationDays: Math.max(1, Math.round(safeNumber(editingPlan.annualDurationDays, 365))),
        trialDays: Math.max(0, Math.round(safeNumber(editingPlan.trialDays))),
        maxUsers: Math.max(1, Math.round(safeNumber(editingPlan.maxUsers, 1))),
        maxLocations: Math.max(1, Math.round(safeNumber(editingPlan.maxLocations, 1))),
        storageQuotaMb: Math.max(10, Math.round(safeNumber(editingPlan.storageQuotaMb, 10))),
        aiQuotaMonthly: Math.max(0, Math.round(safeNumber(editingPlan.aiQuotaMonthly))),
        features: Array.isArray(editingPlan.features) ? editingPlan.features.filter((f) => typeof f === 'string') : [],
        active: Boolean(editingPlan.active),
        updatedAt: serverTimestamp(),
      });
      await logPlatformAudit({
        actorUid: user.uid,
        actorEmail: user.email ?? '',
        action: 'UPDATE_PLAN',
        module: 'Subscription Plans',
        targetId: editingPlan.planId,
        beforeSummary: editingPlan.code,
        afterSummary: `${editingPlan.name} (${formatIdr(editingPlan.monthlyPrice)}/bln)`,
        reason: 'Plan configuration updated by Founder',
      });
      onNotify(`Paket ${editingPlan.name} disimpan.`);
      setEditingPlan(null);
      void loadAllPlatformData();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `subscription_plans/${editingPlan.planId}`);
    }
  };

  const handleToggleRegistrationMode = async () => {
    if (!settings) return;
    const nextMode = settings.registrationMode === 'automatic' ? 'approval_required' : 'automatic';
    try {
      await updateDoc(doc(db, 'platform_settings', 'global'), {
        registrationMode: nextMode,
        updatedBy: user.uid,
        updatedAt: serverTimestamp(),
      });
      onNotify(`Mode registrasi diubah ke: ${nextMode}`);
      void loadAllPlatformData();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, 'platform_settings/global');
    }
  };

  const handleAddStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!staffUid.trim() || !staffEmail.trim() || !staffName.trim()) return;
    try {
      const res = await createPlatformUserViaApi({
        uid: staffUid.trim(),
        email: staffEmail.trim().toLowerCase(),
        displayName: staffName.trim(),
        platformRole: staffRole,
      });
      setStaff((prev) => [res.user, ...prev]);
      setStaffUid('');
      setStaffEmail('');
      setStaffName('');
      onNotify(`Staf platform "${res.user.displayName}" berhasil ditambahkan.`);
      void refreshAuditLogsOnly();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menambahkan staf platform.', 'error');
    }
  };

  const handleUpdatePlatformUser = async (payload: {
    uid: string;
    displayName: string;
    platformRole: PlatformRole;
    mfaEnabled: boolean;
    reason: string;
  }) => {
    try {
      const res = await updatePlatformUserViaApi(payload);
      setStaff((prev) => prev.map((s) => (s.uid === payload.uid ? { ...s, ...res.user } : s)));
      onNotify(`Data pengguna platform "${res.user.displayName}" berhasil diperbarui.`);
      void refreshAuditLogsOnly();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal memperbarui pengguna platform.', 'error');
      throw err;
    }
  };

  const handleConfirmPlatformUserAction = async (
    targetUser: PlatformUser,
    action: 'activate' | 'deactivate' | 'delete',
    reason: string,
  ) => {
    try {
      const res =
        action === 'delete'
          ? await softDeletePlatformUserViaApi({ uid: targetUser.uid, reason })
          : await changePlatformUserStatusViaApi({
              uid: targetUser.uid,
              action,
              reason: reason || undefined,
            });
      setStaff((prev) => prev.map((s) => (s.uid === targetUser.uid ? { ...s, ...res.user } : s)));
      onNotify(
        action === 'activate'
          ? `Pengguna "${targetUser.displayName}" berhasil diaktifkan.`
          : action === 'delete'
            ? `Pengguna "${targetUser.displayName}" dihapus (Soft Delete). Riwayat audit tetap terjaga.`
            : `Pengguna "${targetUser.displayName}" dinonaktifkan. Hak akses segera dicabut.`,
      );
      void refreshAuditLogsOnly();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal memproses aksi pengguna platform.', 'error');
      throw err;
    }
  };

  const handlePublishAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!annTitle.trim() || !annBody.trim()) return;
    const id = generateDocId('ann');
    try {
      await setDoc(doc(db, 'platform_announcements', id), {
        title: annTitle.trim(),
        body: annBody.trim(),
        type: annType,
        targetScope: annScope,
        targetId: 'all',
        createdBy: user.uid,
        createdAt: serverTimestamp(),
      });
      setAnnTitle('');
      setAnnBody('');
      onNotify('Pengumuman platform diterbitkan.');
      void loadAllPlatformData();
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `platform_announcements/${id}`);
    }
  };

  const handleToggleFlag = async (flag: FeatureFlag) => {
    try {
      await updateDoc(doc(db, 'feature_flags', flag.key), {
        enabledGlobally: !flag.enabledGlobally,
        updatedBy: user.uid,
        updatedAt: serverTimestamp(),
      });
      onNotify(`Feature flag ${flag.name} diperbarui.`);
      void loadAllPlatformData();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `feature_flags/${flag.key}`);
    }
  };

  const filteredTenants = tenants.filter((t) => {
    const q = searchTerm.trim().toLowerCase();
    const matchesSearch =
      !q ||
      t.name.toLowerCase().includes(q) ||
      t.tenantId.toLowerCase().includes(q) ||
      t.email.toLowerCase().includes(q) ||
      t.ownerEmail.toLowerCase().includes(q);
    if (!matchesSearch) return false;
    const sub = evaluateTenantSubscription(t);
    if (tenantStatusFilter === 'operational') {
      return sub.isOperational;
    }
    if (tenantStatusFilter === 'expiring_soon') {
      return sub.isOperational && sub.isExpiringSoon;
    }
    if (tenantStatusFilter === 'expired') {
      return sub.isExpired;
    }
    if (tenantStatusFilter === 'inactive') {
      return !sub.isOperational && !sub.isExpired && sub.effectiveStatus !== 'deleted';
    }
    if (tenantStatusFilter === 'deleted') {
      return sub.effectiveStatus === 'deleted';
    }
    return true;
  });

  const filteredStaff = staff.filter((s) => {
    const q = staffSearch.trim().toLowerCase();
    const matchesSearch =
      !q ||
      s.displayName.toLowerCase().includes(q) ||
      s.email.toLowerCase().includes(q) ||
      s.uid.toLowerCase().includes(q) ||
      s.platformRole.toLowerCase().includes(q);
    if (!matchesSearch) return false;
    if (staffStatusFilter === 'active') return s.active === true && !s.deleted;
    if (staffStatusFilter === 'inactive') return s.active === false && !s.deleted;
    if (staffStatusFilter === 'deleted') return s.deleted === true;
    return true;
  });

  const renderTenantStatusBadge = (t: Tenant) => {
    const sub = evaluateTenantSubscription(t);
    if (sub.effectiveStatus === 'deleted') {
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-900/60">
          Dihapus
        </span>
      );
    }
    if (sub.effectiveStatus === 'expired') {
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-900/60">
          Kedaluwarsa (Terkunci)
        </span>
      );
    }
    if (sub.effectiveStatus === 'expiring_soon') {
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-900/60">
          Segera Berakhir ({sub.daysRemaining}h)
        </span>
      );
    }
    if (sub.effectiveStatus === 'active') {
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold bg-emerald-50 dark:bg-emerald-950/50 text-[#0C3B2E] dark:text-[#86C390] border border-emerald-200 dark:border-emerald-900/60">
          Aktif
        </span>
      );
    }
    if (sub.effectiveStatus === 'trial') {
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-900/60">
          Trial
        </span>
      );
    }
    if (sub.effectiveStatus === 'inactive' || sub.effectiveStatus === 'suspended' || sub.effectiveStatus === 'cancelled') {
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-900/60">
          {sub.effectiveStatus === 'inactive'
            ? 'Nonaktif'
            : sub.effectiveStatus === 'cancelled'
              ? 'Dibatalkan'
              : 'Ditangguhkan'}
        </span>
      );
    }
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold uppercase bg-[#EFF3F0] dark:bg-[#152B21] text-[#4B5F54] dark:text-[#9CB2A5]">
        {t.status}
      </span>
    );
  };

  const buildTenantActions = (t: Tenant): RowActionItem[] => {
    const isProtected = t.tenantId === TIRAMO_TENANT_ID;
    const isDeleted = t.status === 'deleted' || t.deleted === true;
    const isActive = t.status === 'active';
    const isInactive = t.status === 'inactive' || t.status === 'suspended';

    return [
      {
        key: 'subscription',
        label: 'Kelola Langganan & Perpanjang',
        icon: <CalendarClock className="w-3.5 h-3.5" />,
        tone: 'positive',
        disabled: !isPlatformAdminOrFounder || isDeleted,
        disabledReason: isDeleted
          ? 'Tenant sudah dihapus.'
          : 'Hanya Founder / Platform Admin yang dapat mengelola langganan.',
        onClick: () => setManagingSubscriptionTenant(t),
      },
      {
        key: 'edit',
        label: 'Edit Profil Perusahaan',
        icon: <Pencil className="w-3.5 h-3.5" />,
        disabled: !isPlatformAdminOrFounder || isDeleted,
        disabledReason: isDeleted
          ? 'Tenant yang sudah dihapus tidak dapat diedit.'
          : 'Hanya Founder / Platform Admin yang dapat mengedit tenant.',
        onClick: () => setEditingTenant(t),
      },
      {
        key: 'activate',
        label: 'Aktifkan Tenant',
        icon: <CheckCircle2 className="w-3.5 h-3.5" />,
        tone: 'positive',
        disabled: !isPlatformAdminOrFounder || isActive || isDeleted,
        disabledReason: isDeleted
          ? 'Tenant berstatus soft delete.'
          : isActive
            ? 'Tenant sudah berstatus Aktif.'
            : 'Izin tidak mencukupi.',
        onClick: () => setTenantStatusConfirm({ tenant: t, action: 'activate' }),
      },
      {
        key: 'deactivate',
        label: 'Nonaktifkan Tenant',
        icon: <Ban className="w-3.5 h-3.5" />,
        tone: 'warning',
        disabled: !isPlatformAdminOrFounder || isProtected || isInactive || isDeleted,
        disabledReason: isProtected
          ? 'Tenant utama platform (Tiramo Farm) dilindungi.'
          : isDeleted
            ? 'Tenant sudah berstatus dihapus.'
            : isInactive
              ? 'Tenant sudah berstatus Nonaktif.'
              : 'Izin tidak mencukupi.',
        onClick: () => setTenantStatusConfirm({ tenant: t, action: 'deactivate' }),
      },
      {
        key: 'delete',
        label: 'Hapus (Soft Delete)',
        icon: <Trash2 className="w-3.5 h-3.5" />,
        tone: 'danger',
        dividerBefore: true,
        disabled: !isPlatformAdminOrFounder || isProtected || isDeleted,
        disabledReason: isProtected
          ? 'Tenant utama platform (Tiramo Farm) tidak boleh dihapus.'
          : isDeleted
            ? 'Tenant sudah berstatus dihapus.'
            : 'Izin tidak mencukupi.',
        onClick: () => setDeletingTenant(t),
      },
      ...(isDeleted
        ? [
            {
              key: 'purge',
              label: 'Hapus Permanen & Bebaskan Akun',
              icon: <Trash2 className="w-3.5 h-3.5" />,
              tone: 'danger' as const,
              dividerBefore: true,
              disabled: !isFounder || isProtected,
              disabledReason: isProtected
                ? 'Tenant utama platform (Tiramo Farm) tidak boleh dihapus permanen.'
                : 'Hanya Founder yang dapat menghapus permanen data tenant dan log terkait.',
              onClick: () => setPurgingTenant(t),
            },
          ]
        : []),
    ];
  };

  const buildPlatformUserActions = (s: PlatformUser): RowActionItem[] => {
    const isSelf = s.uid === user.uid;
    const isPrimaryFounder = s.email.trim().toLowerCase() === FOUNDER_EMAIL;
    const isTargetFounder = s.platformRole === 'founder';
    const isDeleted = s.deleted === true;

    const platformAdminBlocked =
      !isFounder && (isTargetFounder || s.platformRole === 'platform_admin');
    const canEdit =
      isPlatformAdminOrFounder &&
      !isDeleted &&
      (isSelf || (!isPrimaryFounder && !platformAdminBlocked && (!isTargetFounder || callerIsPrimaryFounder)));
    const canToggleStatus =
      isPlatformAdminOrFounder &&
      !isDeleted &&
      !isSelf &&
      !isPrimaryFounder &&
      !platformAdminBlocked &&
      (!isTargetFounder || callerIsPrimaryFounder);
    const canDelete =
      isPlatformAdminOrFounder &&
      !isDeleted &&
      !isSelf &&
      !isPrimaryFounder &&
      !isTargetFounder &&
      !platformAdminBlocked;

    return [
      {
        key: 'edit',
        label: 'Edit Pengguna',
        icon: <Pencil className="w-3.5 h-3.5" />,
        disabled: !canEdit,
        disabledReason: isDeleted
          ? 'Pengguna sudah berstatus soft delete.'
          : isPrimaryFounder
            ? 'Primary Super Admin dilindungi sistem.'
            : 'Izin tidak mencukupi untuk mengedit akun ini.',
        onClick: () => setEditingPlatformUser(s),
      },
      {
        key: 'activate',
        label: 'Aktifkan Akun',
        icon: <CheckCircle2 className="w-3.5 h-3.5" />,
        tone: 'positive',
        disabled: !canToggleStatus || s.active === true,
        disabledReason: s.active
          ? 'Akun sudah aktif.'
          : isDeleted
            ? 'Akun berstatus soft delete.'
            : 'Akun dilindungi atau izin tidak mencukupi.',
        onClick: () => setPlatformUserConfirm({ user: s, action: 'activate' }),
      },
      {
        key: 'deactivate',
        label: 'Nonaktifkan Akun',
        icon: <Ban className="w-3.5 h-3.5" />,
        tone: 'warning',
        disabled: !canToggleStatus || s.active === false,
        disabledReason: isPrimaryFounder
          ? 'Primary Super Admin tidak dapat dinonaktifkan.'
          : isSelf
            ? 'Tidak dapat menonaktifkan akun sendiri.'
            : !s.active
              ? 'Akun sudah nonaktif.'
              : 'Izin tidak mencukupi (least privilege).',
        onClick: () => setPlatformUserConfirm({ user: s, action: 'deactivate' }),
      },
      {
        key: 'delete',
        label: 'Hapus (Soft Delete)',
        icon: <Trash2 className="w-3.5 h-3.5" />,
        tone: 'danger',
        dividerBefore: true,
        disabled: !canDelete,
        disabledReason: isPrimaryFounder || isTargetFounder
          ? 'Akun Founder / Super Admin Utama dilindungi dan tidak boleh dihapus.'
          : isSelf
            ? 'Tidak dapat menghapus akun Anda sendiri.'
            : isDeleted
              ? 'Pengguna sudah dihapus.'
              : 'Izin tidak mencukupi.',
        onClick: () => setPlatformUserConfirm({ user: s, action: 'delete' }),
      },
    ];
  };

  return (
    <div className="min-h-screen bg-[#F6F8F6] dark:bg-[#081510] text-[#111C17] dark:text-[#EDF3EF]">
      <header className="border-b border-[#E2E8E3] dark:border-[#1B3529] bg-white dark:bg-[#0D1E17] px-6 py-4">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <AppIcon size="sm" />
            <div>
              <h1 className="text-base font-bold text-[#0C3B2E] dark:text-[#EAF3ED]">
                FARMO HUB CONTROL CENTER
              </h1>
              <p className="text-xs text-[#5B6D62] dark:text-[#96AEA0]">
                Tata Kelola SaaS Multi-Tenant · Data operasional privat pelanggan tetap terisolasi
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onExitToWorkspace}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-[#0C3B2E] text-white hover:bg-[#145240]"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Kembali ke Pemilih Workspace
            </button>
          </div>
        </div>
      </header>

      <div className="max-w-7xl mx-auto px-6 py-6 space-y-6">
        <div className="flex items-center gap-1 p-1 bg-[#E9EFEA] dark:bg-[#12261D] rounded-lg overflow-x-auto">
          {(
            [
              ['overview', 'Ringkasan SaaS'],
              ['tenants', 'Tenant & Onboarding'],
              ['backup_health', 'Backup & Cloud Health'],
              ['plans', 'Paket & Feature Flags'],
              ['staff', 'Platform Staff'],
              ['billing', 'Billing & Support'],
              ['announcements', 'Pengumuman'],
              ['audit', 'Audit Platform'],
            ] as Array<[FounderTab, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`px-3.5 py-2 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${
                tab === id
                  ? 'bg-white dark:bg-[#0D1E17] text-[#0C3B2E] dark:text-[#EAF3ED] shadow-sm'
                  : 'text-[#5B6D62] dark:text-[#96AEA0] hover:text-[#0C3B2E]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {loading ? (
          <div className="py-12">
            <LoadingIndicator label="Memuat data Control Center..." />
          </div>
        ) : (
          <>
            {tab === 'overview' && (
              <div className="space-y-6">
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                  <KpiMetric
                    label="Tenant Aktif & Trial"
                    value={String(metrics.activeCount + metrics.trialCount)}
                    meta={`${metrics.activeCount} Aktif · ${metrics.trialCount} Trial (dari ${metrics.totalTenants})`}
                    tone="positive"
                  />
                  <KpiMetric
                    label="Segera Berakhir (≤7 Hari)"
                    value={String(metrics.expiringSoonCount)}
                    meta={`${metrics.expiredCount} Kedaluwarsa · ${metrics.suspendedCount} Nonaktif`}
                    tone={metrics.expiringSoonCount > 0 || metrics.expiredCount > 0 ? 'warning' : 'neutral'}
                  />
                  <KpiMetric
                    label="Menunggu Verifikasi Bayar"
                    value={String(metrics.pendingVerificationCount)}
                    meta={`${metrics.pendingRequestsCount} Menunggu Transfer Manual`}
                    tone={metrics.pendingVerificationCount > 0 ? 'warning' : 'neutral'}
                  />
                  <KpiMetric
                    label="MRR (Estimasi Langganan)"
                    value={formatIdr(metrics.mrr)}
                    meta={`ARR: ${formatIdr(metrics.arr)} · ${metrics.totalUsers} User`}
                    tone="positive"
                  />
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                  <PanelCard title="Distribusi MRR per Paket" subtitle="Statistik agregat tanpa membuka data privat tenant" className="lg:col-span-2">
                    <div className="h-64">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={metrics.revenueByPlan}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#E2E8E3" />
                          <XAxis dataKey="name" tick={{ fontSize: 12 }} />
                          <YAxis tick={{ fontSize: 12 }} />
                          <Tooltip formatter={(val) => formatIdr(Number(val ?? 0))} />
                          <Bar dataKey="mrr" fill="#0C3B2E" radius={[6, 6, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </PanelCard>

                  <PanelCard title="Konfigurasi Registrasi & Pembayaran Manual" subtitle="Ditampilkan otomatis ke pendaftar & layar perpanjangan">
                    <div className="space-y-4 text-xs">
                      <div className="flex items-center justify-between py-2 border-b border-[#EBF0EC] dark:border-[#183025]">
                        <div>
                          <div className="font-semibold">Mode Registrasi Tenant</div>
                          <div className="text-[#5B6D62]">
                            {settings?.registrationMode === 'automatic'
                              ? 'Otomatis (Direct Trial)'
                              : 'Transfer Manual + Verifikasi Founder'}
                          </div>
                        </div>
                        {isFounder && (
                          <button
                            type="button"
                            onClick={handleToggleRegistrationMode}
                            className="px-3 py-1.5 rounded-lg border border-[#D4DFD7] dark:border-[#244435] font-medium hover:bg-[#EFF3F0] dark:hover:bg-[#152B21]"
                          >
                            Ubah Mode
                          </button>
                        )}
                      </div>

                      <form onSubmit={handleSaveManualPaymentSettings} className="space-y-2.5">
                        <div>
                          <label className="block font-medium mb-1">WhatsApp Founder (628xxx)</label>
                          <input
                            value={waNumberInput}
                            onChange={(e) => setWaNumberInput(e.target.value)}
                            placeholder="6281234567890"
                            disabled={!isFounder}
                            className="w-full px-3 py-1.5 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono"
                          />
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block font-medium mb-1">Nama Bank</label>
                            <input
                              value={bankNameInput}
                              onChange={(e) => setBankNameInput(e.target.value)}
                              placeholder="BCA / BRI / Mandiri"
                              disabled={!isFounder}
                              className="w-full px-3 py-1.5 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent"
                            />
                          </div>
                          <div>
                            <label className="block font-medium mb-1">No. Rekening</label>
                            <input
                              value={bankAccountInput}
                              onChange={(e) => setBankAccountInput(e.target.value)}
                              placeholder="1234567890"
                              disabled={!isFounder}
                              className="w-full px-3 py-1.5 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono"
                            />
                          </div>
                        </div>
                        <div>
                          <label className="block font-medium mb-1">Atas Nama Rekening</label>
                          <input
                            value={bankHolderInput}
                            onChange={(e) => setBankHolderInput(e.target.value)}
                            placeholder="PT FARMO HUB / Founder"
                            disabled={!isFounder}
                            className="w-full px-3 py-1.5 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent"
                          />
                        </div>
                        <div>
                          <label className="block font-medium mb-1">Instruksi Transfer Manual</label>
                          <textarea
                            rows={2}
                            value={paymentNoteInput}
                            onChange={(e) => setPaymentNoteInput(e.target.value)}
                            disabled={!isFounder}
                            className="w-full px-3 py-1.5 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent"
                          />
                        </div>
                        {isFounder && (
                          <button
                            type="submit"
                            disabled={savingPaymentCfg}
                            className="w-full py-2 rounded-lg bg-[#0C3B2E] text-white font-semibold hover:bg-[#145240] disabled:opacity-50"
                          >
                            {savingPaymentCfg ? 'Menyimpan...' : 'Simpan Info Transfer & WhatsApp'}
                          </button>
                        )}
                      </form>
                    </div>
                  </PanelCard>
                </div>
              </div>
            )}

            {tab === 'tenants' && (
              <div className="space-y-6">
                {requests.filter((r) =>
                  ['pending', 'pending_payment', 'pending_verification'].includes(r.status),
                ).length > 0 && (
                  <PanelCard
                    title="Antrian Registrasi & Verifikasi Pembayaran Manual"
                    subtitle="Periksa transfer yang masuk melalui WhatsApp, lalu tentukan tanggal mulai & berakhir langganan saat mengaktifkan workspace"
                  >
                    <div className="divide-y divide-[#EBF0EC] dark:divide-[#183025]">
                      {requests
                        .filter((r) =>
                          ['pending', 'pending_payment', 'pending_verification'].includes(r.status),
                        )
                        .map((req) => (
                          <div key={req.id} className="py-3.5 flex flex-wrap items-center justify-between gap-4">
                            <div className="space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-sm font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">
                                  {req.companyName}
                                </span>
                                {req.referenceCode && (
                                  <span className="px-2 py-0.5 rounded font-mono text-[10px] bg-[#EFF3F0] dark:bg-[#152B21] text-[#0C3B2E] dark:text-[#C5E4CC]">
                                    {req.referenceCode}
                                  </span>
                                )}
                                {req.status === 'pending_verification' ? (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                                    <MessageCircle className="w-3 h-3" />
                                    Konfirmasi WA Masuk · Menunggu Verifikasi
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-800">
                                    Menunggu Transfer Manual
                                  </span>
                                )}
                              </div>
                              <div className="text-xs text-[#5B6D62] dark:text-[#96AEA0]">
                                {req.fullName ? `${req.fullName} · ` : ''}
                                {req.email} · {req.phone || '-'} · Paket{' '}
                                <strong className="uppercase">{req.planId.replace('plan_', '')}</strong> (
                                {req.billingCycle === 'annual' ? 'Tahunan' : 'Bulanan'}
                                {typeof req.amount === 'number' && req.amount > 0 ? ` · ${formatIdr(req.amount)}` : ''})
                              </div>
                            </div>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => setApprovingRequest(req)}
                                className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-[#0C3B2E] text-white hover:bg-[#145240]"
                              >
                                Verifikasi &amp; Aktifkan
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRejectRequest(req)}
                                className="px-3 py-1.5 text-xs font-medium rounded-lg border border-red-300 text-red-700 hover:bg-red-50"
                              >
                                Tolak
                              </button>
                            </div>
                          </div>
                        ))}
                    </div>
                  </PanelCard>
                )}

                <PanelCard
                  title="Daftar Perusahaan (Tenants) & Status Langganan"
                  subtitle="Masa aktif dihitung berbasis server-time (tampilan WIB / Asia/Jakarta). Workspace kedaluwarsa terkunci otomatis tanpa menghapus data."
                  action={
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="inline-flex items-center rounded-lg border border-[#D4DFD7] dark:border-[#244435] p-0.5 text-[11px] overflow-x-auto">
                        {(
                          [
                            ['all', 'Semua'],
                            ['operational', 'Aktif/Trial'],
                            ['expiring_soon', 'Segera Berakhir'],
                            ['expired', 'Kedaluwarsa'],
                            ['inactive', 'Nonaktif'],
                            ['deleted', 'Dihapus'],
                          ] as const
                        ).map(([fKey, fLabel]) => (
                          <button
                            key={fKey}
                            type="button"
                            onClick={() => setTenantStatusFilter(fKey)}
                            className={`px-2.5 py-1 rounded-md font-medium whitespace-nowrap transition-colors ${
                              tenantStatusFilter === fKey
                                ? 'bg-[#0C3B2E] text-white'
                                : 'text-[#5B6D62] dark:text-[#96AEA0] hover:text-[#0C3B2E]'
                            }`}
                          >
                            {fLabel}
                          </button>
                        ))}
                      </div>
                      <input
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        placeholder="Cari nama / ID / email..."
                        className="px-3 py-1.5 text-xs rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent"
                      />
                    </div>
                  }
                >
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left">
                      <thead>
                        <tr className="border-b border-[#EBF0EC] dark:border-[#183025] text-[#5B6D62]">
                          <th className="py-2.5 pr-4">Perusahaan</th>
                          <th className="py-2.5 pr-4">Paket &amp; Siklus</th>
                          <th className="py-2.5 pr-4">Masa Aktif (WIB)</th>
                          <th className="py-2.5 pr-4">Status</th>
                          <th className="py-2.5 pr-4 text-right">Anggota</th>
                          <th className="py-2.5 text-right">Aksi Tata Kelola</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EBF0EC] dark:divide-[#183025]">
                        {filteredTenants.length === 0 ? (
                          <tr>
                            <td colSpan={6} className="py-8 text-center text-[#5B6D62]">
                              Tidak ada tenant yang sesuai dengan filter saat ini.
                            </td>
                          </tr>
                        ) : (
                          filteredTenants.map((t) => {
                            const sub = evaluateTenantSubscription(t);
                            return (
                              <tr
                                key={t.tenantId}
                                className={t.status === 'deleted' || t.deleted ? 'opacity-65' : undefined}
                              >
                                <td className="py-3 pr-4">
                                  <div className="flex items-center gap-2">
                                    <span className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">
                                      {t.name}
                                    </span>
                                    {t.tenantId === TIRAMO_TENANT_ID && (
                                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-[#EDF5EF] dark:bg-[#143024] text-[#0C3B2E] dark:text-[#86C390]">
                                        <ShieldCheck className="w-3 h-3" />
                                        Utama
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-[#5B6D62] dark:text-[#96AEA0]">
                                    {t.tenantId} · {t.ownerEmail}
                                  </div>
                                </td>
                                <td className="py-3 pr-4">
                                  <div className="uppercase font-mono font-medium">
                                    {t.planId.replace('plan_', '')}
                                  </div>
                                  <div className="text-[11px] text-[#5B6D62] capitalize">
                                    {t.billingCycle === 'annual' ? 'Tahunan' : 'Bulanan'}
                                  </div>
                                </td>
                                <td className="py-3 pr-4">
                                  <div className="font-medium text-[#0C3B2E] dark:text-[#EAF3ED]">
                                    {sub.isProtected ? 'Dilindungi (Platform)' : `${sub.startDateLabel} — ${sub.endDateLabel}`}
                                  </div>
                                  {!sub.isProtected && sub.daysRemaining !== null && sub.effectiveStatus !== 'deleted' && (
                                    <div
                                      className={`text-[11px] ${
                                        sub.isExpired
                                          ? 'text-red-600 font-semibold'
                                          : sub.isExpiringSoon
                                            ? 'text-amber-700 dark:text-amber-400 font-semibold'
                                            : 'text-[#5B6D62]'
                                      }`}
                                    >
                                      {sub.isExpired
                                        ? 'Sudah berakhir'
                                        : sub.daysRemaining === 0
                                          ? 'Berakhir hari ini'
                                          : `${sub.daysRemaining} hari tersisa`}
                                    </div>
                                  )}
                                </td>
                                <td className="py-3 pr-4">{renderTenantStatusBadge(t)}</td>
                                <td className="py-3 pr-4 text-right font-mono">{t.memberCount}</td>
                                <td className="py-3 text-right">
                                  <RowActionMenu label="Tata Kelola" items={buildTenantActions(t)} />
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </PanelCard>
              </div>
            )}

            {tab === 'backup_health' && (
              <div className="space-y-6">
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                  <KpiMetric
                    label="Tenant Terhubung Drive"
                    value={String(backupTelemetry.filter((b) => b.driveConnected).length)}
                    meta={`Dari ${tenants.length} tenant terdaftar`}
                    tone="positive"
                  />
                  <KpiMetric
                    label="Backup Otomatis Aktif"
                    value={String(backupTelemetry.filter((b) => b.autoBackupEnabled).length)}
                    meta="Jadwal berkala aktif"
                  />
                  <KpiMetric
                    label="Backup Sukses / Gagal"
                    value={`${backupTelemetry.reduce((s, b) => s + Number(b.successCount || 0), 0)} / ${backupTelemetry.reduce((s, b) => s + Number(b.failedCount || 0), 0)}`}
                    meta="Layanan Enkripsi & Drive API: Sehat"
                    tone="positive"
                  />
                  <KpiMetric
                    label="Total Storage Terkelola"
                    value={formatBytes(backupTelemetry.reduce((s, b) => s + Number(b.totalStorageBytes || 0), 0))}
                    meta="Tersimpan di Google Drive masing-masing tenant"
                  />
                </div>

                <PanelCard
                  title="Monitoring Kesehatan Backup Platform (Privacy-Isolated)"
                  subtitle="Founder & Platform Admin hanya memantau status layanan, konektivitas, dan volume storage — TIDAK memiliki akses membaca atau mengunduh arsip backup privat tenant"
                >
                  {backupTelemetry.length === 0 ? (
                    <p className="text-xs text-[#5B6D62] py-6">
                      Belum ada tenant yang mengaktifkan konfigurasi Google Drive Backup.
                    </p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs text-left">
                        <thead>
                          <tr className="border-b border-[#EBF0EC] dark:border-[#183025] text-[#5B6D62]">
                            <th className="py-2.5 pr-4">Perusahaan</th>
                            <th className="py-2.5 pr-4">Status Google Drive</th>
                            <th className="py-2.5 pr-4">Jadwal Otomatis</th>
                            <th className="py-2.5 pr-4">Backup Terakhir</th>
                            <th className="py-2.5 pr-4 text-right">Sukses / Gagal</th>
                            <th className="py-2.5 text-right">Storage</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#EBF0EC] dark:divide-[#183025]">
                          {backupTelemetry.map((bt) => (
                            <tr key={bt.tenantId}>
                              <td className="py-3 pr-4">
                                <div className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">
                                  {bt.tenantName}
                                </div>
                                <div className="font-mono text-[11px] text-[#5B6D62]">{bt.tenantId}</div>
                              </td>
                              <td className="py-3 pr-4 uppercase font-medium">
                                <span className={bt.driveConnected ? 'text-[#16794B]' : 'text-[#BB8A52]'}>
                                  {bt.connectionStatus}
                                </span>
                              </td>
                              <td className="py-3 pr-4">
                                {bt.autoBackupEnabled ? `Aktif (${bt.frequency})` : 'Manual'}
                              </td>
                              <td className="py-3 pr-4 tabular-nums">
                                {bt.lastBackupAt ? new Date(bt.lastBackupAt).toLocaleString('id-ID') : '—'}
                                {bt.lastBackupStatus !== 'none' && (
                                  <span className="ml-2 uppercase text-[11px] text-[#5B6D62]">
                                    ({bt.lastBackupStatus})
                                  </span>
                                )}
                              </td>
                              <td className="py-3 pr-4 text-right tabular-nums">
                                <span className="text-[#16794B] font-semibold">{bt.successCount}</span>
                                {' / '}
                                <span className={bt.failedCount > 0 ? 'text-red-600 font-semibold' : ''}>
                                  {bt.failedCount}
                                </span>
                              </td>
                              <td className="py-3 text-right tabular-nums">
                                {formatBytes(bt.totalStorageBytes)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </PanelCard>

                <PlatformDataRecoveryPanel
                  isFounder={isFounder}
                  onNotify={onNotify}
                  onRefreshPlatform={loadAllPlatformData}
                />
              </div>
            )}

            {tab === 'plans' && (
              <div className="space-y-6">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                  {plans.map((p) => (
                    <PanelCard
                      key={p.planId}
                      title={p.name}
                      subtitle={p.description}
                      action={
                        isFounder && (
                          <button
                            type="button"
                            onClick={() => setEditingPlan({ ...p })}
                            className="text-xs font-semibold text-[#0C3B2E] dark:text-[#86C390] underline"
                          >
                            Edit Paket
                          </button>
                        )
                      }
                    >
                      <div className="space-y-2 text-xs">
                        <div className="text-lg font-bold font-mono text-[#0C3B2E] dark:text-[#EAF3ED]">
                          {formatIdr(p.monthlyPrice)} <span className="text-xs font-normal text-[#5B6D62]">/bulan</span>
                        </div>
                        <div className="text-[#5B6D62]">Tahunan: {formatIdr(p.annualPrice)} · Trial {p.trialDays} hari</div>
                        <div className="pt-2 border-t border-[#EBF0EC] dark:border-[#183025] space-y-1">
                          <div>Maks Pengguna: <strong className="font-mono">{p.maxUsers}</strong></div>
                          <div>Maks Lokasi: <strong className="font-mono">{p.maxLocations}</strong></div>
                          <div>Storage: <strong className="font-mono">{p.storageQuotaMb} MB</strong></div>
                          <div>Kuota AI: <strong className="font-mono">{p.aiQuotaMonthly.toLocaleString('id-ID')} token</strong></div>
                        </div>
                      </div>
                    </PanelCard>
                  ))}
                </div>

                {editingPlan && (
                  <PanelCard title={`Edit Konfigurasi ${editingPlan.name}`}>
                    <form onSubmit={handleSavePlan} className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                      <div>
                        <label className="block font-medium mb-1">Nama Paket</label>
                        <input
                          value={editingPlan.name}
                          onChange={(e) => setEditingPlan({ ...editingPlan, name: e.target.value })}
                          className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent"
                        />
                      </div>
                      <div>
                        <label className="block font-medium mb-1">Harga Bulanan (IDR)</label>
                        <input
                          type="number"
                          value={editingPlan.monthlyPrice}
                          onChange={(e) => setEditingPlan({ ...editingPlan, monthlyPrice: Number(e.target.value) })}
                          className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono"
                        />
                      </div>
                      <div>
                        <label className="block font-medium mb-1">Harga Tahunan (IDR)</label>
                        <input
                          type="number"
                          value={editingPlan.annualPrice}
                          onChange={(e) => setEditingPlan({ ...editingPlan, annualPrice: Number(e.target.value) })}
                          className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono"
                        />
                      </div>
                      <div>
                        <label className="block font-medium mb-1">Maks Pengguna</label>
                        <input
                          type="number"
                          value={editingPlan.maxUsers}
                          onChange={(e) => setEditingPlan({ ...editingPlan, maxUsers: Number(e.target.value) })}
                          className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono"
                        />
                      </div>
                      <div>
                        <label className="block font-medium mb-1">Storage (MB)</label>
                        <input
                          type="number"
                          value={editingPlan.storageQuotaMb}
                          onChange={(e) => setEditingPlan({ ...editingPlan, storageQuotaMb: Number(e.target.value) })}
                          className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono"
                        />
                      </div>
                      <div>
                        <label className="block font-medium mb-1">Kuota Token AI</label>
                        <input
                          type="number"
                          value={editingPlan.aiQuotaMonthly}
                          onChange={(e) => setEditingPlan({ ...editingPlan, aiQuotaMonthly: Number(e.target.value) })}
                          className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono"
                        />
                      </div>
                      <div>
                        <label className="block font-medium mb-1">Durasi Bulanan (Hari)</label>
                        <input
                          type="number"
                          min={1}
                          value={editingPlan.monthlyDurationDays ?? 30}
                          onChange={(e) =>
                            setEditingPlan({ ...editingPlan, monthlyDurationDays: Number(e.target.value) })
                          }
                          className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono"
                        />
                      </div>
                      <div>
                        <label className="block font-medium mb-1">Durasi Tahunan (Hari)</label>
                        <input
                          type="number"
                          min={1}
                          value={editingPlan.annualDurationDays ?? 365}
                          onChange={(e) =>
                            setEditingPlan({ ...editingPlan, annualDurationDays: Number(e.target.value) })
                          }
                          className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono"
                        />
                      </div>
                      <div className="md:col-span-3 flex justify-end gap-2">
                        <button type="button" onClick={() => setEditingPlan(null)} className="px-4 py-2 rounded-lg border border-[#D4DFD7]">
                          Batal
                        </button>
                        <button type="submit" className="px-4 py-2 rounded-lg bg-[#0C3B2E] text-white font-semibold">
                          Simpan Perubahan Paket
                        </button>
                      </div>
                    </form>
                  </PanelCard>
                )}

                <PanelCard title="Feature Flags Platform">
                  <div className="divide-y divide-[#EBF0EC] dark:divide-[#183025]">
                    {flags.map((f) => (
                      <div key={f.key} className="py-3 flex items-center justify-between gap-4 text-xs">
                        <div>
                          <div className="font-semibold">{f.name}</div>
                          <div className="text-[#5B6D62]">{f.description} · Paket: {f.enabledPlans.join(', ')}</div>
                        </div>
                        {isFounder && (
                          <button
                            type="button"
                            onClick={() => handleToggleFlag(f)}
                            className={`px-3 py-1.5 rounded-lg font-medium ${
                              f.enabledGlobally
                                ? 'bg-[#0C3B2E] text-white'
                                : 'border border-[#D4DFD7] dark:border-[#244435]'
                            }`}
                          >
                            {f.enabledGlobally ? 'Aktif Global' : 'Sesuai Paket'}
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </PanelCard>
              </div>
            )}

            {tab === 'staff' && (
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <PanelCard title="Tambah Platform / Support Admin" subtitle="Platform staff tidak otomatis memiliki akses data tenant">
                  <form onSubmit={handleAddStaff} className="space-y-3 text-xs">
                    <div>
                      <label className="block font-medium mb-1">Firebase Auth UID *</label>
                      <input required value={staffUid} onChange={(e) => setStaffUid(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
                    </div>
                    <div>
                      <label className="block font-medium mb-1">Email *</label>
                      <input required type="email" value={staffEmail} onChange={(e) => setStaffEmail(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
                    </div>
                    <div>
                      <label className="block font-medium mb-1">Nama Lengkap *</label>
                      <input required value={staffName} onChange={(e) => setStaffName(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
                    </div>
                    <div>
                      <label className="block font-medium mb-1">Peran</label>
                      <SearchableDropdown
                        value={staffRole}
                        onChange={(val) => setStaffRole(val as 'platform_admin' | 'support_admin')}
                        options={[
                          { value: 'support_admin', label: 'Support Admin' },
                          { value: 'platform_admin', label: 'Platform Admin' },
                        ]}
                        placeholder="Pilih peran..."
                        searchPlaceholder="Cari peran..."
                        ariaLabel="Peran Staf Platform"
                      />
                    </div>
                    <button type="submit" disabled={!isFounder} className="w-full py-2.5 rounded-full bg-[#0C3B2E] text-white font-semibold disabled:opacity-50">
                      Simpan Staf Platform
                    </button>
                  </form>
                </PanelCard>

                <PanelCard
                  title="Data Pengguna Platform"
                  subtitle="Kelola peran, aktivasi, dan soft delete pengguna platform dengan proteksi Primary Super Admin"
                  className="lg:col-span-2"
                  action={
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="inline-flex items-center rounded-lg border border-[#D4DFD7] dark:border-[#244435] p-0.5 text-[11px]">
                        {(
                          [
                            ['all', 'Semua'],
                            ['active', 'Aktif'],
                            ['inactive', 'Nonaktif'],
                            ['deleted', 'Dihapus'],
                          ] as const
                        ).map(([fKey, fLabel]) => (
                          <button
                            key={fKey}
                            type="button"
                            onClick={() => setStaffStatusFilter(fKey)}
                            className={`px-2 py-1 rounded-md font-medium transition-colors ${
                              staffStatusFilter === fKey
                                ? 'bg-[#0C3B2E] text-white'
                                : 'text-[#5B6D62] dark:text-[#96AEA0] hover:text-[#0C3B2E]'
                            }`}
                          >
                            {fLabel}
                          </button>
                        ))}
                      </div>
                      <input
                        value={staffSearch}
                        onChange={(e) => setStaffSearch(e.target.value)}
                        placeholder="Cari nama / email / peran..."
                        className="px-3 py-1.5 text-xs rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent"
                      />
                    </div>
                  }
                >
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left">
                      <thead>
                        <tr className="border-b border-[#EBF0EC] dark:border-[#183025] text-[#5B6D62]">
                          <th className="py-2.5 pr-4">Pengguna</th>
                          <th className="py-2.5 pr-4">Peran</th>
                          <th className="py-2.5 pr-4">Status</th>
                          <th className="py-2.5 text-right">Aksi</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EBF0EC] dark:divide-[#183025]">
                        {filteredStaff.length === 0 ? (
                          <tr>
                            <td colSpan={4} className="py-8 text-center text-[#5B6D62]">
                              Tidak ada pengguna platform sesuai filter.
                            </td>
                          </tr>
                        ) : (
                          filteredStaff.map((s) => {
                            const isPrimaryFounder =
                              s.email.trim().toLowerCase() === FOUNDER_EMAIL;
                            const isDeleted = s.deleted === true;
                            return (
                              <tr key={s.uid} className={isDeleted ? 'opacity-65' : undefined}>
                                <td className="py-3 pr-4">
                                  <div className="flex items-center gap-2.5">
                                    <Users className="w-4 h-4 text-[#6D9773] shrink-0" />
                                    <div className="min-w-0">
                                      <div className="flex items-center gap-1.5 flex-wrap">
                                        <span className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">
                                          {s.displayName}
                                        </span>
                                        {isPrimaryFounder && (
                                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-[#EDF5EF] dark:bg-[#143024] text-[#0C3B2E] dark:text-[#86C390]">
                                            <ShieldCheck className="w-3 h-3" />
                                            Dilindungi
                                          </span>
                                        )}
                                        {s.uid === user.uid && (
                                          <span className="text-[10px] font-medium text-[#6D9773]">
                                            (Anda)
                                          </span>
                                        )}
                                      </div>
                                      <div className="text-[#5B6D62] dark:text-[#96AEA0] truncate">
                                        {s.email} · <span className="font-mono text-[11px]">{s.uid}</span>
                                      </div>
                                    </div>
                                  </div>
                                </td>
                                <td className="py-3 pr-4">
                                  <span className="font-mono uppercase font-medium text-[#0C3B2E] dark:text-[#C5E4CC]">
                                    {s.platformRole}
                                  </span>
                                </td>
                                <td className="py-3 pr-4">
                                  {isDeleted ? (
                                    <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-900/60">
                                      Dihapus
                                    </span>
                                  ) : s.active ? (
                                    <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold bg-emerald-50 dark:bg-emerald-950/50 text-[#0C3B2E] dark:text-[#86C390] border border-emerald-200 dark:border-emerald-900/60">
                                      Aktif
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-900/60">
                                      Nonaktif
                                    </span>
                                  )}
                                </td>
                                <td className="py-3 text-right">
                                  <RowActionMenu
                                    label="Kelola"
                                    items={buildPlatformUserActions(s)}
                                  />
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </PanelCard>
              </div>
            )}

            {tab === 'billing' && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <PanelCard title="Tiket Dukungan Pelanggan" subtitle="Kelola tiket bantuan & SLA tenant">
                  <div className="divide-y divide-[#EBF0EC] dark:divide-[#183025] text-xs">
                    {tickets.length === 0 ? (
                      <p className="py-4 text-[#5B6D62]">Belum ada tiket dukungan.</p>
                    ) : (
                      tickets.map((tk) => (
                        <div key={tk.id} className="py-3 flex items-center justify-between gap-4">
                          <div>
                            <div className="font-semibold">{tk.subject}</div>
                            <div className="text-[#5B6D62]">{tk.tenantName} · Prioritas {tk.priority}</div>
                          </div>
                          <button
                            type="button"
                            onClick={async () => {
                              await updateDoc(doc(db, 'support_tickets', tk.id), {
                                status: tk.status === 'resolved' ? 'open' : 'resolved',
                                updatedAt: serverTimestamp(),
                              });
                              void loadAllPlatformData();
                            }}
                            className="px-3 py-1 rounded border border-[#D4DFD7] dark:border-[#244435]"
                          >
                            {tk.status}
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                </PanelCard>

                <PanelCard title="Riwayat Pembayaran & Verifikasi Manual" subtitle="Catatan transfer manual & perpanjangan langganan yang diverifikasi Founder">
                  <div className="divide-y divide-[#EBF0EC] dark:divide-[#183025] text-xs">
                    {payments.length === 0 ? (
                      <p className="py-4 text-[#5B6D62]">Belum ada transaksi pembayaran subscription tercatat.</p>
                    ) : (
                      payments.map((pay) => (
                        <div key={pay.id} className="py-3 flex items-center justify-between gap-4">
                          <div>
                            <div className="font-semibold font-mono">
                              {pay.referenceCode || pay.invoiceNumber || pay.id}
                            </div>
                            <div className="text-[#5B6D62]">
                              {pay.tenantName || pay.tenantId} · {pay.method.replace('_', ' ').toUpperCase()}
                              {pay.period ? ` · ${pay.period}` : ''}
                            </div>
                            {pay.verificationNotes && (
                              <div className="text-[11px] text-[#5B6D62] mt-0.5">{pay.verificationNotes}</div>
                            )}
                          </div>
                          <div className="text-right shrink-0">
                            <div className="font-mono font-semibold">{formatIdr(pay.amount)}</div>
                            <div className="uppercase text-[#6D9773] font-semibold">{pay.status}</div>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </PanelCard>
              </div>
            )}

            {tab === 'announcements' && (
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <PanelCard title="Kirim Pengumuman Platform">
                  <form onSubmit={handlePublishAnnouncement} className="space-y-3 text-xs">
                    <div>
                      <label className="block font-medium mb-1">Judul *</label>
                      <input required value={annTitle} onChange={(e) => setAnnTitle(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
                    </div>
                    <div>
                      <label className="block font-medium mb-1">Kategori</label>
                      <SearchableDropdown
                        value={annType}
                        onChange={(val) => setAnnType(val as PlatformAnnouncement['type'])}
                        options={[
                          { value: 'feature', label: 'Fitur Baru' },
                          { value: 'maintenance', label: 'Maintenance' },
                          { value: 'update', label: 'Pembaruan' },
                          { value: 'billing', label: 'Informasi Pembayaran' },
                          { value: 'important', label: 'Pengumuman Penting' },
                        ]}
                        placeholder="Pilih kategori..."
                        searchPlaceholder="Cari kategori..."
                        ariaLabel="Kategori Pengumuman"
                      />
                    </div>
                    <div>
                      <label className="block font-medium mb-1">Target</label>
                      <SearchableDropdown
                        value={annScope}
                        onChange={(val) => setAnnScope(val as PlatformAnnouncement['targetScope'])}
                        options={[
                          { value: 'all', label: 'Semua Tenant' },
                          { value: 'plan', label: 'Paket Tertentu' },
                        ]}
                        placeholder="Pilih target..."
                        searchPlaceholder="Cari target..."
                        ariaLabel="Target Pengumuman"
                      />
                    </div>
                    <div>
                      <label className="block font-medium mb-1">Isi Pengumuman *</label>
                      <textarea required rows={4} value={annBody} onChange={(e) => setAnnBody(e.target.value)} className="w-full px-3.5 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
                    </div>
                    <button type="submit" disabled={!isFounder} className="w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-full bg-[#0C3B2E] text-white font-semibold disabled:opacity-50">
                      <Megaphone className="w-3.5 h-3.5" />
                      Terbitkan Pengumuman
                    </button>
                  </form>
                </PanelCard>

                <PanelCard title="Riwayat Pengumuman" className="lg:col-span-2">
                  <div className="divide-y divide-[#EBF0EC] dark:divide-[#183025] text-xs">
                    {announcements.map((a) => (
                      <div key={a.id} className="py-3 space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">{a.title}</span>
                          <span className="uppercase text-[#BB8A52]">{a.type}</span>
                        </div>
                        <p className="text-[#5B6D62] dark:text-[#96AEA0]">{a.body}</p>
                      </div>
                    ))}
                  </div>
                </PanelCard>
              </div>
            )}

            {tab === 'audit' && (
              <PanelCard title="Platform Audit Log" subtitle="Log perubahan tata kelola yang bersifat immutable dan tercatat otomatis">
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead>
                      <tr className="border-b border-[#EBF0EC] dark:border-[#183025] text-[#5B6D62]">
                        <th className="py-2 pr-4">Waktu</th>
                        <th className="py-2 pr-4">Aktor</th>
                        <th className="py-2 pr-4">Modul / Aksi</th>
                        <th className="py-2 pr-4">Target</th>
                        <th className="py-2 pr-4">Perubahan</th>
                        <th className="py-2">Alasan</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EBF0EC] dark:divide-[#183025]">
                      {auditLogs.map((l) => {
                        const rawTs = l.createdAt as { toDate?: () => Date } | string | undefined;
                        const tsLabel =
                          rawTs && typeof rawTs === 'object' && typeof rawTs.toDate === 'function'
                            ? rawTs.toDate().toLocaleString('id-ID')
                            : typeof rawTs === 'string'
                              ? new Date(rawTs).toLocaleString('id-ID')
                              : '—';
                        return (
                          <tr key={String(l.id)}>
                            <td className="py-2.5 pr-4 whitespace-nowrap text-[11px] text-[#5B6D62]">
                              {tsLabel}
                            </td>
                            <td className="py-2.5 pr-4">{String(l.actorEmail || '')}</td>
                            <td className="py-2.5 pr-4">
                              <div className="font-mono font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">
                                {String(l.action || '')}
                              </div>
                              <div className="text-[11px] text-[#5B6D62]">{String(l.module || '')}</div>
                            </td>
                            <td className="py-2.5 pr-4 font-mono">{String(l.targetId || '')}</td>
                            <td className="py-2.5 pr-4 text-[#5B6D62] max-w-xs">
                              <div className="truncate" title={String(l.beforeSummary || '')}>
                                Sebelum: {String(l.beforeSummary || '—')}
                              </div>
                              <div className="truncate text-[#0C3B2E] dark:text-[#C5E4CC]" title={String(l.afterSummary || '')}>
                                Sesudah: {String(l.afterSummary || '—')}
                              </div>
                            </td>
                            <td className="py-2.5 text-[#5B6D62] max-w-xs truncate" title={String(l.reason || '')}>
                              {String(l.reason || '—')}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </PanelCard>
            )}
          </>
        )}
      </div>

      {/* Governance Modals — Tenant, Subscription & Platform Staff */}
      <ApproveTenantRequestModal
        request={approvingRequest}
        plans={plans}
        onClose={() => setApprovingRequest(null)}
        onConfirm={handleConfirmApproveRequest}
      />

      <ManageTenantSubscriptionModal
        tenant={managingSubscriptionTenant}
        plans={plans}
        onClose={() => setManagingSubscriptionTenant(null)}
        onSubmit={handleManageSubscription}
      />

      <EditTenantModal
        tenant={editingTenant}
        plans={plans}
        onClose={() => setEditingTenant(null)}
        onSubmit={handleUpdateTenant}
      />

      <TenantStatusConfirmModal
        target={tenantStatusConfirm}
        onClose={() => setTenantStatusConfirm(null)}
        onConfirm={handleConfirmTenantStatus}
      />

      <TenantSoftDeleteModal
        tenant={deletingTenant}
        onClose={() => setDeletingTenant(null)}
        onRequestDeactivateFirst={(t) =>
          setTenantStatusConfirm({ tenant: t, action: 'deactivate' })
        }
        onConfirmDelete={handleConfirmSoftDeleteTenant}
      />

      <TenantPermanentPurgeModal
        tenant={purgingTenant}
        onClose={() => setPurgingTenant(null)}
        onConfirmPurge={handleConfirmPurgeTenant}
      />

      <EditPlatformUserModal
        targetUser={editingPlatformUser}
        callerRole={platformUser.platformRole}
        callerIsPrimaryFounder={callerIsPrimaryFounder}
        isSelf={editingPlatformUser?.uid === user.uid}
        onClose={() => setEditingPlatformUser(null)}
        onSubmit={handleUpdatePlatformUser}
      />

      <PlatformUserActionConfirmModal
        target={platformUserConfirm}
        onClose={() => setPlatformUserConfirm(null)}
        onConfirm={handleConfirmPlatformUserAction}
      />
    </div>
  );
}
