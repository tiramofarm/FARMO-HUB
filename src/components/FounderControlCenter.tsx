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
import { ArrowLeft, Check, Megaphone, Shield, Users } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { approveTenantRequest, logPlatformAudit } from '../services/bootstrapService';
import { formatIdr, generateDocId } from '../lib/formatters';
import { safeNumber } from '../lib/firestoreSanitize';
import type {
  FeatureFlag,
  PlatformAnnouncement,
  PlatformBackupTelemetry,
  PlatformPayment,
  PlatformSetting,
  PlatformUser,
  SubscriptionPlan,
  SupportTicket,
  Tenant,
  TenantRequest,
  TenantStatus,
} from '../types/farmo';
import { KpiMetric, PanelCard } from './ui/Primitives';
import { AppIcon } from './branding/AppIcon';
import { LoadingIndicator } from './branding/LoadingIndicator';
import { formatBytes } from '../services/backupService';
import { SearchableDropdown } from './shared/SearchableDropdown';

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

  const isFounder = platformUser.platformRole === 'founder';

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
      if (globalSetting) setSettings(globalSetting.data() as PlatformSetting);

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
    const activeTenants = tenants.filter((t) => t.status === 'active');
    const trialTenants = tenants.filter((t) => t.status === 'trial');
    const suspendedTenants = tenants.filter((t) => t.status === 'suspended');
    const pendingReq = requests.filter((r) => r.status === 'pending');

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
      totalTenants: tenants.length,
      activeCount: activeTenants.length,
      trialCount: trialTenants.length,
      suspendedCount: suspendedTenants.length,
      pendingRequestsCount: pendingReq.length,
      mrr,
      arr: mrr * 12,
      totalUsers,
      totalStorageMb,
      totalAiTokens,
      openTickets: tickets.filter((t) => t.status === 'open' || t.status === 'in_progress').length,
      revenueByPlan,
    };
  }, [tenants, plans, requests, tickets]);

  const handleChangeTenantStatus = async (tenant: Tenant, newStatus: TenantStatus) => {
    try {
      await updateDoc(doc(db, 'tenants', tenant.tenantId), {
        status: newStatus,
        updatedAt: serverTimestamp(),
      });
      await logPlatformAudit({
        actorUid: user.uid,
        actorEmail: user.email ?? '',
        action: 'CHANGE_TENANT_STATUS',
        module: 'Tenant Management',
        targetId: tenant.tenantId,
        beforeSummary: `Status: ${tenant.status}`,
        afterSummary: `Status: ${newStatus}`,
        reason: 'Updated via Founder Control Center',
      });
      onNotify(`Status tenant ${tenant.name} diperbarui menjadi ${newStatus}.`);
      void loadAllPlatformData();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `tenants/${tenant.tenantId}`);
    }
  };

  const handleApproveRequest = async (req: TenantRequest) => {
    try {
      await approveTenantRequest({
        requestId: req.id,
        companyName: req.companyName,
        email: req.email,
        phone: req.phone,
        address: req.address,
        businessType: req.businessType,
        planId: req.planId,
        requesterUid: req.requesterUid,
        reviewer: user,
      });
      onNotify(`Tenant ${req.companyName} disetujui dan workspace dibuat.`);
      void loadAllPlatformData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menyetujui permohonan.', 'error');
    }
  };

  const handleRejectRequest = async (req: TenantRequest) => {
    try {
      await updateDoc(doc(db, 'tenant_requests', req.id), {
        status: 'rejected',
        reviewedBy: user.uid,
        updatedAt: serverTimestamp(),
      });
      onNotify(`Permohonan ${req.companyName} ditolak.`);
      void loadAllPlatformData();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `tenant_requests/${req.id}`);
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
      await setDoc(doc(db, 'platform_users', staffUid.trim()), {
        uid: staffUid.trim(),
        email: staffEmail.trim().toLowerCase(),
        displayName: staffName.trim(),
        platformRole: staffRole,
        active: true,
        mfaEnabled: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await logPlatformAudit({
        actorUid: user.uid,
        actorEmail: user.email ?? '',
        action: 'ADD_PLATFORM_STAFF',
        module: 'Platform Staff',
        targetId: staffUid.trim(),
        beforeSummary: 'none',
        afterSummary: `${staffEmail} (${staffRole})`,
        reason: 'Added by Founder',
      });
      setStaffUid('');
      setStaffEmail('');
      setStaffName('');
      onNotify('Staf platform berhasil ditambahkan.');
      void loadAllPlatformData();
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `platform_users/${staffUid}`);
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

  const filteredTenants = tenants.filter(
    (t) =>
      t.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      t.tenantId.toLowerCase().includes(searchTerm.toLowerCase()) ||
      t.email.toLowerCase().includes(searchTerm.toLowerCase())
  );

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
                  <KpiMetric label="Total Tenant" value={String(metrics.totalTenants)} meta={`${metrics.activeCount} Aktif · ${metrics.trialCount} Trial`} tone="positive" />
                  <KpiMetric label="MRR (Estimasi Langganan)" value={formatIdr(metrics.mrr)} meta={`ARR: ${formatIdr(metrics.arr)}`} tone="positive" />
                  <KpiMetric label="Pengguna Platform" value={String(metrics.totalUsers)} meta={`${metrics.pendingRequestsCount} Pengajuan Pending`} />
                  <KpiMetric label="Konsumsi Storage & AI" value={`${metrics.totalStorageMb} MB`} meta={`${metrics.totalAiTokens.toLocaleString('id-ID')} token AI · ${metrics.openTickets} Tiket`} />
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

                  <PanelCard title="Konfigurasi Registrasi & Gateway" subtitle="Kendali sistem oleh Founder">
                    <div className="space-y-4 text-xs">
                      <div className="flex items-center justify-between py-2 border-b border-[#EBF0EC] dark:border-[#183025]">
                        <div>
                          <div className="font-semibold">Mode Registrasi Tenant</div>
                          <div className="text-[#5B6D62]">
                            {settings?.registrationMode === 'automatic' ? 'Otomatis (Direct Trial)' : 'Approval Required'}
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
                      <div className="flex items-center justify-between py-2 border-b border-[#EBF0EC] dark:border-[#183025]">
                        <span>Payment Gateway</span>
                        <span className="font-semibold uppercase">{settings?.paymentGatewayProvider || 'midtrans'}</span>
                      </div>
                      <div className="flex items-center justify-between py-2">
                        <span>Tenant Suspended</span>
                        <span className="font-mono font-semibold">{metrics.suspendedCount}</span>
                      </div>
                    </div>
                  </PanelCard>
                </div>
              </div>
            )}

            {tab === 'tenants' && (
              <div className="space-y-6">
                {requests.filter((r) => r.status === 'pending').length > 0 && (
                  <PanelCard title="Pengajuan Tenant Menunggu Persetujuan">
                    <div className="divide-y divide-[#EBF0EC] dark:divide-[#183025]">
                      {requests
                        .filter((r) => r.status === 'pending')
                        .map((req) => (
                          <div key={req.id} className="py-3 flex flex-wrap items-center justify-between gap-4">
                            <div>
                              <div className="text-sm font-semibold">{req.companyName}</div>
                              <div className="text-xs text-[#5B6D62]">
                                {req.email} · {req.phone} · Paket {req.planId}
                              </div>
                            </div>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => handleApproveRequest(req)}
                                className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#0C3B2E] text-white"
                              >
                                Setujui &amp; Aktifkan
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRejectRequest(req)}
                                className="px-3 py-1.5 text-xs font-medium rounded-lg border border-red-300 text-red-700"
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
                  title="Daftar Perusahaan (Tenants)"
                  action={
                    <input
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      placeholder="Cari nama / ID tenant..."
                      className="px-3 py-1.5 text-xs rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent"
                    />
                  }
                >
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left">
                      <thead>
                        <tr className="border-b border-[#EBF0EC] dark:border-[#183025] text-[#5B6D62]">
                          <th className="py-2.5 pr-4">Perusahaan</th>
                          <th className="py-2.5 pr-4">Paket</th>
                          <th className="py-2.5 pr-4">Status</th>
                          <th className="py-2.5 pr-4 text-right">Anggota</th>
                          <th className="py-2.5 pr-4 text-right">AI Token</th>
                          <th className="py-2.5 text-right">Aksi Tata Kelola</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EBF0EC] dark:divide-[#183025]">
                        {filteredTenants.map((t) => (
                          <tr key={t.tenantId}>
                            <td className="py-3 pr-4">
                              <div className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">{t.name}</div>
                              <div className="text-[#5B6D62]">{t.tenantId} · {t.ownerEmail}</div>
                            </td>
                            <td className="py-3 pr-4 uppercase font-mono">{t.planId.replace('plan_', '')}</td>
                            <td className="py-3 pr-4 uppercase font-medium">{t.status}</td>
                            <td className="py-3 pr-4 text-right font-mono">{t.memberCount}</td>
                            <td className="py-3 pr-4 text-right font-mono">{t.aiTokensUsed}</td>
                            <td className="py-3 text-right space-x-2">
                              {t.status !== 'active' && (
                                <button
                                  type="button"
                                  onClick={() => handleChangeTenantStatus(t, 'active')}
                                  className="px-2.5 py-1 rounded border border-[#6D9773] text-[#0C3B2E] dark:text-[#86C390]"
                                >
                                  Aktifkan
                                </button>
                              )}
                              {t.status !== 'suspended' && t.tenantId !== 'tiramo_farm' && (
                                <button
                                  type="button"
                                  onClick={() => handleChangeTenantStatus(t, 'suspended')}
                                  className="px-2.5 py-1 rounded border border-red-300 text-red-700"
                                >
                                  Tangguhkan
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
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

                <PanelCard title="Daftar Pengguna Platform" className="lg:col-span-2">
                  <div className="divide-y divide-[#EBF0EC] dark:divide-[#183025] text-xs">
                    {staff.map((s) => (
                      <div key={s.uid} className="py-3 flex items-center justify-between gap-4">
                        <div className="flex items-center gap-3">
                          <Users className="w-4 h-4 text-[#6D9773]" />
                          <div>
                            <div className="font-semibold">{s.displayName}</div>
                            <div className="text-[#5B6D62]">{s.email} · {s.uid}</div>
                          </div>
                        </div>
                        <span className="font-mono uppercase font-medium">{s.platformRole}</span>
                      </div>
                    ))}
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

                <PanelCard title="Riwayat Pembayaran Subscription" subtitle="Diverifikasi via webhook server-side">
                  <div className="divide-y divide-[#EBF0EC] dark:divide-[#183025] text-xs">
                    {payments.length === 0 ? (
                      <p className="py-4 text-[#5B6D62]">Belum ada transaksi pembayaran subscription tercatat.</p>
                    ) : (
                      payments.map((pay) => (
                        <div key={pay.id} className="py-3 flex items-center justify-between gap-4">
                          <div>
                            <div className="font-semibold font-mono">{pay.invoiceNumber}</div>
                            <div className="text-[#5B6D62]">{pay.tenantId} · {pay.method.toUpperCase()}</div>
                          </div>
                          <div className="text-right">
                            <div className="font-mono font-semibold">{formatIdr(pay.amount)}</div>
                            <div className="uppercase text-[#6D9773]">{pay.status}</div>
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
              <PanelCard title="Platform Audit Log" subtitle="Log perubahan tata kelola yang bersifat immutable">
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead>
                      <tr className="border-b border-[#EBF0EC] dark:border-[#183025] text-[#5B6D62]">
                        <th className="py-2 pr-4">Aktor</th>
                        <th className="py-2 pr-4">Modul</th>
                        <th className="py-2 pr-4">Aksi</th>
                        <th className="py-2 pr-4">Target</th>
                        <th className="py-2">Ringkasan</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EBF0EC] dark:divide-[#183025]">
                      {auditLogs.map((l) => (
                        <tr key={String(l.id)}>
                          <td className="py-2.5 pr-4">{String(l.actorEmail)}</td>
                          <td className="py-2.5 pr-4">{String(l.module)}</td>
                          <td className="py-2.5 pr-4 font-mono">{String(l.action)}</td>
                          <td className="py-2.5 pr-4 font-mono">{String(l.targetId)}</td>
                          <td className="py-2.5 text-[#5B6D62]">{String(l.afterSummary)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </PanelCard>
            )}
          </>
        )}
      </div>
    </div>
  );
}
