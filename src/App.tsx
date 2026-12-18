import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import { collection, doc, getDoc, getDocs, limit, onSnapshot, query, where } from 'firebase/firestore';
import {
  AlertTriangle,
  ArrowLeft,
  Bell,
  Copy,
  ExternalLink,
  Lock,
  Menu,
  MessageCircle,
  Monitor,
  Moon,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import { auth, db, getDriveTokenInfo, logOut } from './firebase';
import {
  bootstrapUserAndPlatform,
  fetchUserMemberships,
  registerTenantApplication,
} from './services/bootstrapService';
import {
  fetchRegistrationEligibility,
  type RegistrationEligibilityResult,
} from './services/governanceService';
import { listTenantDocs } from './services/tenantDataService';
import { computeFinancialSummary } from './lib/financialEngine';
import { createDefaultPeriodFilter } from './lib/periodFilterEngine';
import {
  filterNavigationByRole,
  mapLegacyTabToRoute,
  resolveRouteBreadcrumb,
  type AkuntansiSubId,
  type MasterDataSubId,
  type StatistikSubId,
  type TenantRoute,
} from './config/navigation';
import { exportTenantPdfReport, exportTenantWorkbookXlsx } from './services/reportExportService';
import {
  loadTenantBackupState,
  runTenantBackupToDrive,
  syncPlatformBackupTelemetry,
} from './services/backupService';
import { formatIdr, formatKg } from './lib/formatters';
import {
  buildFounderWhatsAppUrl,
  evaluateTenantSubscription,
} from './lib/subscriptionUtils';
import type {
  ApprovalRecord,
  AssetRecord,
  AuditLogRecord,
  BackupConnectionRecord,
  BackupHistoryRecord,
  BackupScheduleRecord,
  BaglogBatch,
  ClimateRecord,
  CustomerRecord,
  DocumentRecord,
  EmployeeRecord,
  FinancialPeriod,
  InventoryItem,
  InventoryMovement,
  InvestorRecord,
  JournalEntry,
  MasterItem,
  OpexBudget,
  PayrollRecord,
  PeriodFilterState,
  PlatformAnnouncement,
  PlatformSetting,
  PlatformUser,
  ProductionRecord,
  ProfitSharingCycle,
  PurchaseOrder,
  SaleRecord,
  SimulationScenario,
  SubscriptionPlan,
  SupplierRecord,
  TaskRecord,
  Tenant,
  TenantMembership,
  TenantRequest,
  TransactionRecord,
} from './types/farmo';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthOnboardingView } from './components/AuthOnboardingView';
import { FounderControlCenter } from './components/FounderControlCenter';
import { NestedSidebar } from './components/navigation/NestedSidebar';
import { DashboardView } from './components/tenant/DashboardView';
import { StatistikView } from './components/tenant/StatistikView';
import { TransactionsAccountingView } from './components/tenant/TransactionsAccountingView';
import { MasterDataView } from './components/tenant/MasterDataView';
import { ProductionSmartFarmView } from './components/tenant/ProductionSmartFarmView';
import { SalesInventoryOpsView } from './components/tenant/SalesInventoryOpsView';
import { InvestorProfitSharingView } from './components/tenant/InvestorProfitSharingView';
import { BusinessIntelligenceView } from './components/tenant/BusinessIntelligenceView';
import { FarmoAiView } from './components/tenant/FarmoAiView';
import { TenantSettingsGovernanceView } from './components/tenant/TenantSettingsGovernanceView';
import {
  BackupRestoreView,
  type DataManagementInitialSection,
} from './components/tenant/BackupRestoreView';
import { LoadingSkeleton } from './components/ui/Primitives';
import { TenantLogo } from './components/branding/TenantLogo';
import { SplashScreen } from './components/branding/SplashScreen';
import { LoadingIndicator } from './components/branding/LoadingIndicator';
import { OfflineIndicator, PWAInstallButton } from './components/branding/PWAInstallButton';
import { fetchTenantLogoUrl } from './services/tenantBrandingService';
import { MotionProvider, useMotionSettings } from './context/MotionContext';
import { ToastProvider, useToast } from './context/ToastContext';
import {
  MotionButton,
  MotionDropdown,
  MotionIcon,
  MotionPage,
} from './components/motion/MotionPrimitives';

type ThemeMode = 'light' | 'dark' | 'system';
type ViewMode = 'auth' | 'founder_center' | 'tenant_workspace';

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  return (
    <MotionProvider uid={user?.uid ?? null}>
      <ToastProvider>
        <AppWorkspace user={user} setUser={setUser} />
      </ToastProvider>
    </MotionProvider>
  );
}

function AppWorkspace({
  user,
  setUser,
}: {
  user: User | null;
  setUser: React.Dispatch<React.SetStateAction<User | null>>;
}) {
  const { haptic } = useMotionSettings();
  const [authReady, setAuthReady] = useState(false);
  const [bootstrapDone, setBootstrapDone] = useState(false);
  const [bootstrapError, setBootstrapError] = useState<string | null>(null);
  const [hasCompletedInitialSplash, setHasCompletedInitialSplash] = useState(false);
  const [splashPhaseLabel, setSplashPhaseLabel] = useState('Memeriksa sesi autentikasi Firebase...');
  const [platformUser, setPlatformUser] = useState<PlatformUser | null>(null);
  const [memberships, setMemberships] = useState<TenantMembership[]>([]);
  const [tenantsMap, setTenantsMap] = useState<Record<string, Tenant>>({});
  const [tenantLogosMap, setTenantLogosMap] = useState<Record<string, string>>({});
  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [platformSettings, setPlatformSettings] = useState<PlatformSetting | null>(null);
  const [pendingRequests, setPendingRequests] = useState<TenantRequest[]>([]);
  const [announcements, setAnnouncements] = useState<PlatformAnnouncement[]>([]);

  const [viewMode, setViewMode] = useState<ViewMode>('auth');
  const [activeTenantId, setActiveTenantId] = useState<string | null>(null);
  const [activeRoute, setActiveRoute] = useState<TenantRoute>({ main: 'dashboard' });
  const [periodFilter, setPeriodFilter] = useState<PeriodFilterState>(() => createDefaultPeriodFilter());
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);

  // Theme management
  const [theme, setTheme] = useState<ThemeMode>(() => {
    if (typeof window !== 'undefined') {
      return (localStorage.getItem('farmo_theme') as ThemeMode) || 'system';
    }
    return 'system';
  });

  useEffect(() => {
    const root = document.documentElement;
    const apply = (mode: ThemeMode) => {
      const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      const isDark = mode === 'dark' || (mode === 'system' && prefersDark);
      root.classList.toggle('dark', isDark);
    };
    apply(theme);
    localStorage.setItem('farmo_theme', theme);
  }, [theme]);

  // Global Toast feedback via ToastProvider
  const { notify: pushToast } = useToast();
  const notify = useCallback(
    (msg: string, type: 'success' | 'error' = 'success') => {
      pushToast(msg, type);
    },
    [pushToast],
  );

  // Tenant operational datasets
  const [tenantLoading, setTenantLoading] = useState(false);
  const [transactions, setTransactions] = useState<TransactionRecord[]>([]);
  const [journals, setJournals] = useState<JournalEntry[]>([]);
  const [budgets, setBudgets] = useState<OpexBudget[]>([]);
  const [assets, setAssets] = useState<AssetRecord[]>([]);
  const [baglogs, setBaglogs] = useState<BaglogBatch[]>([]);
  const [production, setProduction] = useState<ProductionRecord[]>([]);
  const [climate, setClimate] = useState<ClimateRecord[]>([]);
  const [employees, setEmployees] = useState<EmployeeRecord[]>([]);
  const [payroll, setPayroll] = useState<PayrollRecord[]>([]);
  const [customers, setCustomers] = useState<CustomerRecord[]>([]);
  const [sales, setSales] = useState<SaleRecord[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierRecord[]>([]);
  const [inventory, setInventory] = useState<InventoryItem[]>([]);
  const [movements, setMovements] = useState<InventoryMovement[]>([]);
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrder[]>([]);
  const [investors, setInvestors] = useState<InvestorRecord[]>([]);
  const [profitSharing, setProfitSharing] = useState<ProfitSharingCycle[]>([]);
  const [simulations, setSimulations] = useState<SimulationScenario[]>([]);
  const [tasks, setTasks] = useState<TaskRecord[]>([]);
  const [approvals, setApprovals] = useState<ApprovalRecord[]>([]);
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [periods, setPeriods] = useState<FinancialPeriod[]>([]);
  const [masterItems, setMasterItems] = useState<MasterItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);
  const [backupConnection, setBackupConnection] = useState<BackupConnectionRecord | null>(null);
  const [backupSchedule, setBackupSchedule] = useState<BackupScheduleRecord | null>(null);
  const [backupHistory, setBackupHistory] = useState<BackupHistoryRecord[]>([]);
  const scheduledRunGuardRef = React.useRef<string>('');

  const [registrationEligibility, setRegistrationEligibility] =
    useState<RegistrationEligibilityResult | null>(null);

  const loadBootstrapContext = useCallback(async (u: User) => {
    setBootstrapError(null);
    setSplashPhaseLabel('Memverifikasi profil pengguna & konfigurasi SaaS...');
    const pUser = await bootstrapUserAndPlatform(u);
    setPlatformUser(pUser);

    // Block deactivated or soft-deleted platform accounts immediately
    if (pUser.active === false || pUser.deleted === true) {
      setMemberships([]);
      setTenantsMap({});
      setTenantLogosMap({});
      setPendingRequests([]);
      setRegistrationEligibility({
        eligible: false,
        reason: 'Akun Anda sedang dinonaktifkan oleh administrator platform.',
        existingTenantId: null,
        existingTenantName: null,
        pendingRequestId: null,
        pendingCompanyName: null,
      });
      setActiveTenantId(null);
      setViewMode('auth');
      setBootstrapDone(true);
      return;
    }

    setSplashPhaseLabel('Memuat keanggotaan perusahaan & hak akses tenant...');
    const [plansSnap, settingsSnap, annSnap, userMemberships, reqSnap, eligibilityRes] = await Promise.all([
      getDocs(query(collection(db, 'subscription_plans'), limit(10))),
      getDoc(doc(db, 'platform_settings', 'global')),
      getDocs(query(collection(db, 'platform_announcements'), limit(10))),
      fetchUserMemberships(u.uid),
      getDocs(query(collection(db, 'tenant_requests'), where('requesterUid', '==', u.uid), limit(10))),
      fetchRegistrationEligibility().catch(() => null),
    ]);

    setPlans(plansSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SubscriptionPlan, 'id'>) })));
    if (settingsSnap.exists()) setPlatformSettings(settingsSnap.data() as PlatformSetting);
    setAnnouncements(annSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PlatformAnnouncement, 'id'>) })));
    setMemberships(userMemberships);
    setPendingRequests(reqSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TenantRequest, 'id'>) })));
    setRegistrationEligibility(eligibilityRes);

    setSplashPhaseLabel('Menyiapkan workspace tenant Anda...');
    const tMap: Record<string, Tenant> = {};
    const logosMap: Record<string, string> = {};
    for (const m of userMemberships) {
      const tSnap = await getDoc(doc(db, 'tenants', m.tenantId));
      if (tSnap.exists()) {
        const tData = { id: tSnap.id, ...(tSnap.data() as Omit<Tenant, 'id'>) };
        tMap[m.tenantId] = tData;
        const subEval = evaluateTenantSubscription(tData);
        if (m.role !== 'investor' && subEval.isOperational) {
          const logoUrl = await fetchTenantLogoUrl(m.tenantId);
          if (logoUrl) logosMap[m.tenantId] = logoUrl;
        }
      }
    }
    setTenantsMap(tMap);
    setTenantLogosMap(logosMap);
    setBootstrapDone(true);
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (u) => {
      setUser(u);
      if (u && u.emailVerified) {
        setBootstrapDone(false);
        setAuthReady(true);
        try {
          await loadBootstrapContext(u);
          setHasCompletedInitialSplash(true);
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Gagal memuat profil pengguna.';
          setBootstrapError(msg);
          notify(msg, 'error');
        }
      } else {
        setPlatformUser(null);
        setMemberships([]);
        setTenantsMap({});
        setTenantLogosMap({});
        setRegistrationEligibility(null);
        setBootstrapDone(true);
        setBootstrapError(null);
        setViewMode('auth');
        setActiveTenantId(null);
        setAuthReady(true);
        setHasCompletedInitialSplash(true);
      }
    });
    return unsub;
  }, [loadBootstrapContext, notify, setUser]);

  // Live session security watcher: immediately revoke access if platform user is deactivated, deleted, or demoted
  useEffect(() => {
    if (!user || !user.emailVerified) return;
    const unsub = onSnapshot(
      doc(db, 'platform_users', user.uid),
      (snap) => {
        if (!snap.exists()) return;
        const liveUser = snap.data() as PlatformUser;
        setPlatformUser(liveUser);

        if (liveUser.active === false || liveUser.deleted === true) {
          setActiveTenantId(null);
          setViewMode('auth');
          notify(
            'Akun Anda telah dinonaktifkan oleh administrator platform. Semua akses aktif segera dicabut.',
            'error',
          );
          return;
        }

        const isStaff = ['founder', 'platform_admin', 'support_admin'].includes(liveUser.platformRole);
        setViewMode((prev) => {
          if (prev === 'founder_center' && !isStaff) {
            notify('Hak akses Control Center Anda telah dicabut oleh administrator platform.', 'error');
            return 'auth';
          }
          return prev;
        });
      },
      () => {
        // Ignore transient offline errors
      },
    );
    return unsub;
  }, [user, notify]);

  // Live tenant operational watcher: update tenant in real time so expiry locks & Founder renewals reflect instantly
  useEffect(() => {
    if (viewMode !== 'tenant_workspace' || !activeTenantId || !user) return;
    const unsub = onSnapshot(
      doc(db, 'tenants', activeTenantId),
      (snap) => {
        if (!snap.exists()) {
          setActiveTenantId(null);
          setViewMode('auth');
          notify('Workspace tenant tidak ditemukan atau telah dihapus.', 'error');
          return;
        }
        const liveTenant = { id: snap.id, ...(snap.data() as Omit<Tenant, 'id'>) };
        setTenantsMap((prev) => ({ ...prev, [activeTenantId]: liveTenant }));
        if (liveTenant.deleted === true || liveTenant.status === 'deleted') {
          setActiveTenantId(null);
          setViewMode('auth');
          notify(`Akses ke "${liveTenant.name}" dihentikan karena tenant telah dihapus.`, 'error');
        }
      },
      () => {
        // Ignore transient offline errors
      },
    );
    return unsub;
  }, [viewMode, activeTenantId, user, notify]);

  const showColdStartSplash =
    !hasCompletedInitialSplash &&
    (!authReady || Boolean(user && user.emailVerified && !bootstrapDone));

  const activeMembership = useMemo(
    () => memberships.find((m) => m.tenantId === activeTenantId) || null,
    [memberships, activeTenantId]
  );

  const activeTenant = activeTenantId ? tenantsMap[activeTenantId] || null : null;
  const activeTenantLogoUrl = activeTenantId ? tenantLogosMap[activeTenantId] || null : null;
  const activeSubscriptionEval = useMemo(
    () => evaluateTenantSubscription(activeTenant),
    [activeTenant],
  );

  const refreshTenantData = useCallback(async () => {
    if (!activeTenantId || !activeMembership || !activeSubscriptionEval.isOperational) return;
    setTenantLoading(true);
    try {
      if (activeMembership.role === 'investor') {
        const [invDocs, psDocs] = await Promise.all([
          activeMembership.investorId
            ? getDoc(doc(db, 'tenants', activeTenantId, 'investors', activeMembership.investorId)).then((d) =>
                d.exists() ? [{ id: d.id, ...(d.data() as Omit<InvestorRecord, 'id'>) }] : []
              )
            : Promise.resolve([]),
          getDocs(
            query(
              collection(db, 'tenants', activeTenantId, 'profit_sharing'),
              where('status', 'in', ['approved', 'distributed']),
              limit(30)
            )
          ).then((snap) =>
            snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ProfitSharingCycle, 'id'>) }))
          ),
        ]);
        setInvestors(invDocs);
        setProfitSharing(psDocs);
        setActiveRoute({ main: 'investors' });
        return;
      }

      const [
        txs,
        jrns,
        bdgs,
        asts,
        blgs,
        prods,
        clms,
        emps,
        pays,
        custs,
        sls,
        sups,
        invs,
        movs,
        pos,
        invsts,
        pss,
        sims,
        tsks,
        aprs,
        docs,
        pers,
        mItems,
      ] = await Promise.all([
        listTenantDocs<TransactionRecord>(activeTenantId, 'transactions'),
        listTenantDocs<JournalEntry>(activeTenantId, 'journal_entries'),
        listTenantDocs<OpexBudget>(activeTenantId, 'opex_budgets'),
        listTenantDocs<AssetRecord>(activeTenantId, 'assets'),
        listTenantDocs<BaglogBatch>(activeTenantId, 'baglog_batches'),
        listTenantDocs<ProductionRecord>(activeTenantId, 'production_records'),
        listTenantDocs<ClimateRecord>(activeTenantId, 'climate_records'),
        listTenantDocs<EmployeeRecord>(activeTenantId, 'employees'),
        listTenantDocs<PayrollRecord>(activeTenantId, 'attendance_payroll'),
        listTenantDocs<CustomerRecord>(activeTenantId, 'customers'),
        listTenantDocs<SaleRecord>(activeTenantId, 'sales'),
        listTenantDocs<SupplierRecord>(activeTenantId, 'suppliers'),
        listTenantDocs<InventoryItem>(activeTenantId, 'inventory_items'),
        listTenantDocs<InventoryMovement>(activeTenantId, 'inventory_movements'),
        listTenantDocs<PurchaseOrder>(activeTenantId, 'purchase_orders'),
        listTenantDocs<InvestorRecord>(activeTenantId, 'investors'),
        listTenantDocs<ProfitSharingCycle>(activeTenantId, 'profit_sharing'),
        listTenantDocs<SimulationScenario>(activeTenantId, 'simulations'),
        listTenantDocs<TaskRecord>(activeTenantId, 'tasks'),
        listTenantDocs<ApprovalRecord>(activeTenantId, 'approvals'),
        listTenantDocs<DocumentRecord>(activeTenantId, 'documents'),
        listTenantDocs<FinancialPeriod>(activeTenantId, 'financial_periods'),
        listTenantDocs<MasterItem>(activeTenantId, 'master_items'),
      ]);

      setTransactions(txs);
      setJournals(jrns);
      setBudgets(bdgs);
      setAssets(asts);
      setBaglogs(blgs);
      setProduction(prods);
      setClimate(clms);
      setEmployees(emps);
      setPayroll(pays);
      setCustomers(custs);
      setSales(sls);
      setSuppliers(sups);
      setInventory(invs);
      setMovements(movs);
      setPurchaseOrders(pos);
      setInvestors(invsts);
      setProfitSharing(pss);
      setSimulations(sims);
      setTasks(tsks);
      setApprovals(aprs);
      setDocuments(docs);
      setPeriods(pers);
      setMasterItems(mItems);

      if (activeMembership.role === 'tenant_super_admin' || activeMembership.role === 'admin') {
        const [logs, bState] = await Promise.all([
          listTenantDocs<AuditLogRecord>(activeTenantId, 'audit_logs', 100),
          loadTenantBackupState(activeTenantId),
        ]);
        setAuditLogs(logs);
        setBackupConnection(bState.connection);
        setBackupSchedule(bState.schedule);
        setBackupHistory(bState.history);
      } else {
        setBackupConnection(null);
        setBackupSchedule(null);
        setBackupHistory([]);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memuat data tenant.', 'error');
    } finally {
      setTenantLoading(false);
    }
  }, [activeTenantId, activeMembership, activeSubscriptionEval.isOperational, notify]);

  useEffect(() => {
    if (
      viewMode === 'tenant_workspace' &&
      activeTenantId &&
      activeMembership &&
      activeSubscriptionEval.isOperational
    ) {
      void refreshTenantData();
    }
  }, [viewMode, activeTenantId, activeMembership, activeSubscriptionEval.isOperational, refreshTenantData]);

  const financialSummary = useMemo(
    () =>
      computeFinancialSummary({
        transactions,
        sales,
        production,
        payroll,
        assets,
        baglogs,
        budgets,
      }),
    [transactions, sales, production, payroll, assets, baglogs, budgets]
  );

  // Derived real-time tenant notifications
  const alertsList = useMemo(() => {
    const list: Array<{ title: string; detail: string; tone: 'info' | 'warn' }> = [];
    for (const i of inventory) {
      if (i.currentStock <= i.minStock) {
        list.push({
          title: `Stok Minimum: ${i.name}`,
          detail: `Tersisa ${i.currentStock} ${i.unit} (batas min ${i.minStock}).`,
          tone: 'warn',
        });
      }
    }
    for (const c of climate.slice(0, 5)) {
      if (c.status !== 'optimal') {
        list.push({
          title: `Peringatan Iklim ${c.location}`,
          detail: `Suhu ${c.tempC}°C · RH ${c.humidityRh}% (${c.status.toUpperCase()}).`,
          tone: 'warn',
        });
      }
    }
    const pendingApr = approvals.filter((a) => a.status === 'pending').length;
    if (pendingApr > 0) {
      list.push({
        title: `${pendingApr} Dokumen Menunggu Approval`,
        detail: 'Tinjau di menu Penjualan, Gudang & Operasional.',
        tone: 'info',
      });
    }
    if (activeMembership && ['tenant_super_admin', 'admin'].includes(activeMembership.role)) {
      const tokenState = getDriveTokenInfo();
      if (!backupConnection || backupConnection.status === 'disconnected') {
        list.push({
          title: 'Google Drive Backup Belum Terhubung',
          detail: 'Hubungkan Google Drive di Pengaturan → Backup & Restore untuk melindungi data perusahaan.',
          tone: 'warn',
        });
      } else if (backupConnection.status === 'expired' || tokenState.expired) {
        list.push({
          title: 'Token Google Drive Kedaluwarsa',
          detail: 'Buka Pengaturan → Backup & Restore dan klik Reconnect Google Drive.',
          tone: 'warn',
        });
      }
      const latestBackup = backupHistory[0];
      if (latestBackup?.status === 'failed') {
        list.push({
          title: 'Backup Google Drive Terakhir Gagal',
          detail: latestBackup.errorMessage || 'Periksa koneksi Google Drive dan jalankan backup ulang.',
          tone: 'warn',
        });
      } else if (latestBackup?.status === 'verified') {
        list.push({
          title: `Backup Terverifikasi: ${latestBackup.fileName}`,
          detail: `${latestBackup.recordCount} dokumen tersimpan aman di Google Drive.`,
          tone: 'info',
        });
      }
      if (backupSchedule?.enabled && backupSchedule.nextRunAt) {
        list.push({
          title: 'Jadwal Backup Otomatis Aktif',
          detail: `Eksekusi berikutnya: ${new Date(backupSchedule.nextRunAt).toLocaleString('id-ID')}`,
          tone: 'info',
        });
      }
    }
    for (const ann of announcements) {
      list.push({ title: `Pengumuman: ${ann.title}`, detail: ann.body, tone: 'info' });
    }
    return list;
  }, [inventory, climate, approvals, announcements, activeMembership, backupConnection, backupHistory, backupSchedule]);

  // Execute due automatic backup cleanly when Drive session is active
  useEffect(() => {
    if (
      viewMode !== 'tenant_workspace' ||
      !activeTenant ||
      !activeMembership ||
      !['tenant_super_admin', 'admin'].includes(activeMembership.role) ||
      !user ||
      !backupSchedule?.enabled ||
      !backupSchedule.nextRunAt
    ) {
      return;
    }
    const dueTime = new Date(backupSchedule.nextRunAt).getTime();
    if (!Number.isFinite(dueTime) || dueTime > Date.now()) return;
    const guardKey = `${activeTenant.tenantId}:${backupSchedule.nextRunAt}`;
    if (scheduledRunGuardRef.current === guardKey) return;
    const tokenInfo = getDriveTokenInfo();
    if (!tokenInfo.connected) return;

    scheduledRunGuardRef.current = guardKey;
    void runTenantBackupToDrive({
      tenant: activeTenant,
      uid: user.uid,
      userEmail: user.email ?? '',
      role: activeMembership.role,
      triggerType: 'scheduled',
      schedule: backupSchedule,
      currentHistory: backupHistory,
    })
      .then(async (rec) => {
        const updatedState = await loadTenantBackupState(activeTenant.tenantId);
        setBackupConnection(updatedState.connection);
        setBackupSchedule(updatedState.schedule);
        setBackupHistory(updatedState.history);
        void syncPlatformBackupTelemetry({
          tenant: activeTenant,
          connection: updatedState.connection,
          schedule: updatedState.schedule,
          history: updatedState.history,
        });
        if (backupSchedule.notifyOnSuccess) {
          notify(`Backup terjadwal otomatis selesai: ${rec.fileName}`);
        }
      })
      .catch((err) => {
        if (backupSchedule.notifyOnFailure) {
          notify(err instanceof Error ? err.message : 'Backup terjadwal otomatis gagal.', 'error');
        }
      });
  }, [viewMode, activeTenant, activeMembership, user, backupSchedule, backupHistory, notify]);

  const handleExportExcel = async () => {
    if (!activeTenant) return;
    await exportTenantWorkbookXlsx({
      tenant: activeTenant,
      tenantLogoUrl: activeTenantLogoUrl,
      summary: financialSummary,
      transactions,
      journals,
      production,
      baglogs,
      climate,
      payroll,
      sales,
      assets,
      budgets,
      investors,
      profitSharing,
      simulations,
    });
    notify('Workbook Excel 17-sheet berhasil diunduh.');
  };

  const handleExportPdf = async () => {
    if (!activeTenant) return;
    await exportTenantPdfReport({
      tenant: activeTenant,
      tenantLogoUrl: activeTenantLogoUrl,
      reportTitle: 'Laporan Manajemen Terpadu',
      summary: financialSummary,
      columns: ['Indikator Utama', 'Aktual', 'Referensi', 'Keterangan'],
      rows: [
        { label: 'Omzet Penjualan', col1: formatIdr(financialSummary.salesRevenue), col2: formatIdr(financialSummary.consignmentValue), col3: 'Konsinyasi terpisah' },
        { label: 'Total OPEX', col1: formatIdr(financialSummary.totalOpex), col2: formatIdr(financialSummary.budgetTotal), col3: 'Anggaran vs Realisasi' },
        { label: 'Laba Bersih', col1: formatIdr(financialSummary.netProfit), col2: formatIdr(financialSummary.grossProfit), col3: 'Setelah penyusutan' },
        { label: 'Total Panen', col1: formatKg(financialSummary.totalHarvestKg), col2: formatIdr(financialSummary.costPerKg), col3: 'Cost per KG' },
      ],
    });
    notify('Laporan PDF berhasil diunduh.');
  };

  const navItems = useMemo(
    () => (activeMembership ? filterNavigationByRole(activeMembership.role) : []),
    [activeMembership]
  );

  const breadcrumbs = useMemo(
    () => resolveRouteBreadcrumb(activeRoute, navItems),
    [activeRoute, navItems]
  );

  return (
    <ErrorBoundary>
      {/* Cold Start & Session Initialization Splash Screen */}
      <SplashScreen
        visible={showColdStartSplash}
        phaseLabel={splashPhaseLabel}
        error={bootstrapError}
        onRetry={() => {
          if (user) {
            setBootstrapError(null);
            void loadBootstrapContext(user)
              .then(() => setHasCompletedInitialSplash(true))
              .catch((err) => setBootstrapError(err instanceof Error ? err.message : 'Gagal memuat sesi.'));
          } else {
            window.location.reload();
          }
        }}
      />

      <OfflineIndicator />

      {showColdStartSplash ? null : viewMode === 'auth' || !user ? (
        <AuthOnboardingView
          authReady={authReady}
          userEmail={user?.email ?? null}
          userUid={user?.uid ?? null}
          platformUser={platformUser}
          memberships={memberships}
          tenantsMap={tenantsMap}
          tenantLogosMap={tenantLogosMap}
          plans={plans}
          platformSettings={platformSettings}
          pendingRequests={pendingRequests}
          registrationEligibility={registrationEligibility}
          onSelectTenant={(tid) => {
            const targetTenant = tenantsMap[tid];
            if (targetTenant && (targetTenant.deleted || targetTenant.status === 'deleted')) {
              notify(
                `Tenant "${targetTenant.name}" telah dihapus dan tidak dapat diakses.`,
                'error',
              );
              return;
            }
            setActiveTenantId(tid);
            setViewMode('tenant_workspace');
            setActiveRoute({ main: 'dashboard' });
          }}
          onEnterFounderCenter={() => {
            if (!platformUser || !platformUser.active || platformUser.deleted) {
              notify('Akun Anda tidak memiliki akses aktif ke Control Center.', 'error');
              return;
            }
            setViewMode('founder_center');
          }}
          onRegisterTenant={async (data, userOverride) => {
            const activeUser = userOverride || auth.currentUser || user;
            if (!activeUser) {
              throw new Error('Silakan masuk dengan akun Google terlebih dahulu.');
            }
            try {
              const res = await registerTenantApplication({
                user: activeUser,
                ...data,
                registrationMode: platformSettings?.registrationMode || 'approval_required',
              });
              await loadBootstrapContext(activeUser);
              if (res.mode === 'automatic' && res.tenantId) {
                notify(res.message || 'Perusahaan berhasil diaktifkan dengan masa uji coba (Trial).');
              } else {
                notify(res.message || 'Permohonan pendaftaran perusahaan dikirim untuk persetujuan Founder.');
              }
              return res;
            } catch (err) {
              const msg = err instanceof Error ? err.message : 'Pendaftaran perusahaan ditolak.';
              notify(msg, 'error');
              throw err;
            }
          }}
          onSignOut={() => void logOut()}
          onNotify={notify}
        />
      ) : viewMode === 'founder_center' && platformUser && platformUser.active && !platformUser.deleted ? (
        <FounderControlCenter
          user={user}
          platformUser={platformUser}
          onExitToWorkspace={() => {
            if (user) void loadBootstrapContext(user);
            setViewMode('auth');
          }}
          onNotify={notify}
        />
      ) : activeTenant && activeMembership && !activeSubscriptionEval.isOperational ? (
        (() => {
          const matchedPlan = plans.find((p) => p.planId === activeTenant.planId);
          const cycle = activeTenant.billingCycle === 'annual' ? 'annual' : 'monthly';
          const renewAmount = matchedPlan
            ? cycle === 'annual'
              ? matchedPlan.annualPrice
              : matchedPlan.monthlyPrice
            : 0;
          const renewRef = `REN-${activeTenant.tenantId.slice(0, 6).toUpperCase()}-${new Date().toISOString().slice(2, 10).replace(/-/g, '')}`;
          const waRenewalUrl = buildFounderWhatsAppUrl({
            platformSettings,
            userName: activeMembership.displayName || platformUser?.displayName || user.displayName || user.email || undefined,
            userEmail: user.email || undefined,
            companyName: activeTenant.name,
            planName: matchedPlan?.name || activeTenant.planId,
            billingCycle: cycle,
            amount: renewAmount,
            referenceCode: renewRef,
            purpose: 'renewal',
            expiredAtLabel: activeSubscriptionEval.endDateLabel,
          });

          return (
            <div className="min-h-screen bg-[#F6F9F7] dark:bg-[#07130E] text-[#111C17] dark:text-[#EDF3EF] flex flex-col">
              <header className="w-full bg-white/95 dark:bg-[#0D1E17]/95 backdrop-blur-xl border-b border-[#E5ECE7] dark:border-[#1B3529]">
                <div className="max-w-5xl mx-auto px-5 h-16 flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3 min-w-0">
                    <TenantLogo tenantName={activeTenant.name} logoUrl={activeTenantLogoUrl} size="sm" />
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-[#0C3B2E] dark:text-[#EAF3ED] truncate">{activeTenant.name}</div>
                      <div className="text-[11px] text-[#5B6D62] dark:text-[#96AEA0]">FARMO HUB · Status Akses Workspace</div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setViewMode('auth')}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl border border-[#DCE5DF] dark:border-[#244435] bg-white dark:bg-[#10241C] hover:bg-[#F2F6F3] dark:hover:bg-[#173227]"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      Ganti Workspace
                    </button>
                    <button
                      type="button"
                      onClick={() => void logOut()}
                      className="px-3.5 py-2 text-xs font-semibold rounded-xl border border-[#DCE5DF] dark:border-[#244435] text-[#5B6D62] hover:bg-[#F2F6F3] dark:hover:bg-[#173227]"
                    >
                      Keluar
                    </button>
                  </div>
                </div>
              </header>

              <main className="flex-1 flex items-center justify-center p-5 sm:p-8">
                <section className="w-full max-w-xl rounded-[28px] bg-white/95 dark:bg-[#0D1F18]/95 border border-amber-200/80 dark:border-amber-900/60 shadow-[0_24px_64px_-20px_rgba(10,49,38,0.14)] p-6 sm:p-9 space-y-6">
                  <div className="flex items-start gap-4">
                    <div className="w-12 h-12 rounded-2xl bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0">
                      <Lock className="w-6 h-6" />
                    </div>
                    <div className="min-w-0">
                      <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wide bg-red-100 dark:bg-red-950/60 text-red-700 dark:text-red-300">
                        {activeSubscriptionEval.isExpired ? 'Langganan Berakhir (Workspace Terkunci)' : `Workspace ${activeSubscriptionEval.effectiveStatus.toUpperCase()}`}
                      </span>
                      <h1 className="text-xl sm:text-2xl font-extrabold text-[#0C3B2E] dark:text-[#EAF3ED] mt-1.5">
                        Akses Operasional {activeTenant.name} Sementara Terkunci
                      </h1>
                      <p className="text-xs sm:text-sm text-[#5B6D62] dark:text-[#96AEA0] mt-1.5 leading-relaxed">
                        {activeSubscriptionEval.lockReason}
                      </p>
                    </div>
                  </div>

                  {/* Subscription Summary */}
                  <div className="rounded-2xl bg-[#F4F7F5] dark:bg-[#10241C] border border-[#E2EAE4] dark:border-[#1E3B2E] divide-y divide-[#E4ECE7] dark:divide-[#1B3529] text-xs">
                    <div className="px-4 py-3 flex items-center justify-between gap-4">
                      <span className="text-[#5B6D62] dark:text-[#96AEA0]">Perusahaan / Tenant</span>
                      <strong className="text-[#0C3B2E] dark:text-[#EAF3ED]">{activeTenant.name}</strong>
                    </div>
                    <div className="px-4 py-3 flex items-center justify-between gap-4">
                      <span className="text-[#5B6D62] dark:text-[#96AEA0]">Paket &amp; Siklus</span>
                      <strong className="text-[#0C3B2E] dark:text-[#EAF3ED]">
                        {matchedPlan?.name || activeTenant.planId} ({cycle === 'annual' ? 'Tahunan' : 'Bulanan'})
                      </strong>
                    </div>
                    <div className="px-4 py-3 flex items-center justify-between gap-4">
                      <span className="text-[#5B6D62] dark:text-[#96AEA0]">Periode Sebelumnya (WIB)</span>
                      <strong className="font-mono text-[#0C3B2E] dark:text-[#EAF3ED]">
                        {activeSubscriptionEval.startDateLabel} — {activeSubscriptionEval.endDateLabel}
                      </strong>
                    </div>
                    {renewAmount > 0 && (
                      <div className="px-4 py-3 flex items-center justify-between gap-4">
                        <span className="text-[#5B6D62] dark:text-[#96AEA0]">Estimasi Perpanjangan</span>
                        <strong className="text-[#0C3B2E] dark:text-[#86E0B3]">{formatIdr(renewAmount)}</strong>
                      </div>
                    )}
                  </div>

                  {/* Data Safety Guarantee */}
                  <div className="rounded-2xl border border-emerald-200/80 dark:border-emerald-900/60 bg-emerald-50/80 dark:bg-emerald-950/35 p-4 flex items-start gap-3 text-xs text-emerald-950 dark:text-emerald-200">
                    <ShieldCheck className="w-5 h-5 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
                    <div className="leading-relaxed">
                      <strong>Data Anda Tetap Aman &amp; Tidak Dihapus.</strong> Seluruh catatan transaksi, jurnal akuntansi, data produksi kumbung, inventaris, investor, dan akun tim tetap tersimpan utuh. Workspace akan terbuka kembali secara otomatis segera setelah Founder memverifikasi perpanjangan langganan.
                    </div>
                  </div>

                  {/* Manual Transfer Info */}
                  {platformSettings?.bankAccountNumber && (
                    <div className="rounded-2xl border border-[#DCE8E0] dark:border-[#1E3B2E] bg-[#F7FBF8] dark:bg-[#0B1C15] p-4 text-xs space-y-1.5">
                      <div className="font-bold text-[#0C3B2E] dark:text-[#EAF3ED]">Rekening Transfer Manual Perpanjangan</div>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[#30453A] dark:text-[#C5DACD]">
                        <span>
                          {platformSettings.bankName || 'Bank'} ·{' '}
                          <code className="font-mono font-bold text-[#0C3B2E] dark:text-[#EAF3ED]">
                            {platformSettings.bankAccountNumber}
                          </code>{' '}
                          {platformSettings.bankAccountHolder && `a.n. ${platformSettings.bankAccountHolder}`}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard?.writeText(platformSettings.bankAccountNumber || '');
                            notify('Nomor rekening disalin.');
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#D4DFD7] dark:border-[#244435] hover:bg-[#EFF4F1] dark:hover:bg-[#173227]"
                        >
                          <Copy className="w-3 h-3" />
                          Salin
                        </button>
                      </div>
                      <p className="text-[11px] text-[#5B6D62] dark:text-[#96AEA0]">
                        Lampirkan bukti transfer langsung pada chat WhatsApp Founder (Ref: <code className="font-mono">{renewRef}</code>).
                      </p>
                    </div>
                  )}

                  {/* Actions */}
                  <div className="flex flex-col sm:flex-row gap-3 pt-1">
                    <a
                      href={waRenewalUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex-1 inline-flex items-center justify-center gap-2 py-3 px-5 rounded-full bg-[#16794B] hover:bg-[#12623D] text-white text-xs sm:text-sm font-semibold shadow-[0_12px_24px_-10px_rgba(22,121,75,0.55)] transition-colors whitespace-nowrap"
                    >
                      <MessageCircle className="w-4 h-4 shrink-0" />
                      <span>Perpanjang via WhatsApp Founder</span>
                      <ExternalLink className="w-3.5 h-3.5 shrink-0 opacity-85" />
                    </a>
                    {platformUser && ['founder', 'platform_admin'].includes(platformUser.platformRole) && (
                      <button
                        type="button"
                        onClick={() => setViewMode('founder_center')}
                        className="px-5 py-3 rounded-full border border-[#0C3B2E] dark:border-[#6D9773] text-[#0C3B2E] dark:text-[#86E0B3] text-xs font-semibold hover:bg-[#EFF5F1] dark:hover:bg-[#132920] whitespace-nowrap"
                      >
                        Buka Founder Console
                      </button>
                    )}
                  </div>
                </section>
              </main>
            </div>
          );
        })()
      ) : activeTenant && activeMembership ? (
        <div className="h-[100dvh] overflow-hidden flex bg-[#F6F8F6] dark:bg-[#081510] text-[#111C17] dark:text-[#EDF3EF]">
          <NestedSidebar
            navItems={navItems}
            activeRoute={activeRoute}
            onSelectRoute={setActiveRoute}
            activeTenant={activeTenant}
            activeMembership={activeMembership}
            activeTenantLogoUrl={activeTenantLogoUrl}
            platformUser={platformUser}
            onEnterFounderCenter={() => setViewMode('founder_center')}
            onSwitchWorkspace={() => setViewMode('auth')}
            onSignOut={() => void logOut()}
            mobileOpen={mobileMenuOpen}
            onCloseMobile={() => setMobileMenuOpen(false)}
          />

          {/* Main Workspace Area — Independent Scroll Container */}
          <div className="flex-1 min-w-0 h-full overflow-y-auto overscroll-contain flex flex-col farmo-momentum-scroll">
            <header className="sticky top-0 z-20 bg-white/85 dark:bg-[#0D1E17]/85 backdrop-blur-md border-b border-[#E2E8E3] dark:border-[#1B3529] px-5 py-3 flex items-center justify-between gap-4">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(true)}
                  aria-label="Menu"
                  className="lg:hidden p-1.5 rounded-lg border border-[#D4DFD7] dark:border-[#244435]"
                >
                  <Menu className="w-4 h-4" />
                </button>
                <TenantLogo
                  tenantName={activeTenant.name}
                  logoUrl={activeTenantLogoUrl}
                  size="sm"
                  className="hidden sm:inline-flex"
                />
                <div className="flex items-center gap-1.5 text-xs text-[#5B6D62] dark:text-[#96AEA0] truncate">
                  <span className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED] truncate">
                    {activeTenant.name}
                  </span>
                  {breadcrumbs.map((crumb, idx) => (
                    <React.Fragment key={`${crumb}-${idx}`}>
                      <span aria-hidden="true">/</span>
                      <span className={idx === breadcrumbs.length - 1 ? 'truncate font-medium text-[#0C3B2E] dark:text-[#EAF3ED]' : 'truncate'}>
                        {crumb}
                      </span>
                    </React.Fragment>
                  ))}
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">{activeMembership.role}</span>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <PWAInstallButton compact />
                <div className="flex items-center p-0.5 rounded-lg bg-[#EFF3F0] dark:bg-[#152B21]">
                  {(
                    [
                      ['light', Sun],
                      ['dark', Moon],
                      ['system', Monitor],
                    ] as Array<[ThemeMode, React.ComponentType<{ className?: string }>]>
                  ).map(([m, Icon]) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setTheme(m)}
                      title={`Tema: ${m}`}
                      className={`p-1.5 rounded-md ${
                        theme === m
                          ? 'bg-white dark:bg-[#0D1E17] text-[#0C3B2E] dark:text-[#EAF3ED]'
                          : 'text-[#5B6D62]'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                    </button>
                  ))}
                </div>

                <div className="relative">
                  <MotionButton
                    type="button"
                    onClick={() => setNotifOpen((o) => !o)}
                    aria-label="Pusat Notifikasi"
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#D4DFD7] dark:border-[#244435] text-xs bg-white/70 dark:bg-[#0D1E17]/70"
                  >
                    <MotionIcon active={notifOpen}>
                      <Bell className="w-3.5 h-3.5" />
                    </MotionIcon>
                    <span className="font-mono">{alertsList.length}</span>
                  </MotionButton>

                  <MotionDropdown
                    open={notifOpen}
                    className="absolute right-0 mt-2 w-80 bg-white/95 dark:bg-[#0D1E17]/95 backdrop-blur-xl border border-[#E2E8E3] dark:border-[#1B3529] rounded-xl shadow-2xl p-4 z-40"
                  >
                    <div className="flex items-center justify-between pb-2 border-b border-[#EBF0EC] dark:border-[#183025]">
                      <span className="text-xs font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">Pusat Notifikasi</span>
                      <button type="button" onClick={() => setNotifOpen(false)} className="text-xs text-[#5B6D62] hover:text-[#0C3B2E]">
                        Tutup
                      </button>
                    </div>
                    <div className="max-h-72 overflow-y-auto farmo-momentum-scroll divide-y divide-[#EBF0EC] dark:divide-[#183025] text-xs">
                      {alertsList.length === 0 ? (
                        <div className="py-4 text-[#5B6D62]">Tidak ada notifikasi baru.</div>
                      ) : (
                        alertsList.map((al, idx) => (
                          <div key={idx} className="py-2.5 space-y-0.5">
                            <div className="font-semibold">{al.title}</div>
                            <div className="text-[#5B6D62] dark:text-[#96AEA0]">{al.detail}</div>
                          </div>
                        ))
                      )}
                    </div>
                  </MotionDropdown>
                </div>
              </div>
            </header>

            {/* Subscription Expiring-Soon Warning Banner (7d / 3d / 1d WIB) */}
            {activeSubscriptionEval.isExpiringSoon && (
              <div
                role="status"
                className={`px-5 py-2.5 border-b text-xs flex flex-wrap items-center justify-between gap-3 ${
                  activeSubscriptionEval.warningLevel === '1d'
                    ? 'bg-red-50 dark:bg-red-950/50 border-red-200 dark:border-red-900/60 text-red-900 dark:text-red-200'
                    : activeSubscriptionEval.warningLevel === '3d'
                      ? 'bg-orange-50 dark:bg-orange-950/50 border-orange-200 dark:border-orange-900/60 text-orange-900 dark:text-orange-200'
                      : 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900/60 text-amber-950 dark:text-amber-200'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>
                    Masa berlaku langganan <strong>{activeTenant.name}</strong> akan berakhir{' '}
                    <strong>
                      {activeSubscriptionEval.daysRemaining !== null && activeSubscriptionEval.daysRemaining <= 1
                        ? 'hari ini / besok'
                        : `dalam ${activeSubscriptionEval.daysRemaining} hari`}
                    </strong>{' '}
                    ({activeSubscriptionEval.endDateLabel} WIB). Perpanjang sebelum masa berlaku habis agar akses operasional tidak terkunci.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveRoute({ main: 'settings', sub: 'subscription' })}
                  className="px-3 py-1 rounded-full bg-[#0C3B2E] text-white font-semibold hover:bg-[#145240] whitespace-nowrap shrink-0"
                >
                  Info Perpanjangan
                </button>
              </div>
            )}

            <main className="flex-1 p-5 lg:p-7 max-w-[1440px] w-full mx-auto">
              {tenantLoading ? (
                <div className="space-y-6 py-4">
                  <LoadingIndicator label={`Memuat data operasional ${activeTenant.name}...`} size="sm" />
                  <LoadingSkeleton rows={6} />
                </div>
              ) : (
                <MotionPage pageKey={`${activeTenant.tenantId}:${activeRoute.main}:${activeRoute.sub || ''}`} transitionType="fadeSlide">
                  {activeRoute.main === 'dashboard' && (
                    <DashboardView
                      tenant={activeTenant}
                      uid={user.uid}
                      role={activeMembership.role}
                      periodFilter={periodFilter}
                      onPeriodChange={setPeriodFilter}
                      summary={financialSummary}
                      masterItems={masterItems}
                      transactions={transactions}
                      sales={sales}
                      production={production}
                      baglogs={baglogs}
                      climate={climate}
                      inventory={inventory}
                      payroll={payroll}
                      assets={assets}
                      budgets={budgets}
                      investors={investors}
                      profitSharing={profitSharing}
                      onNavigate={(t) => setActiveRoute(mapLegacyTabToRoute(t))}
                      onExportExcel={handleExportExcel}
                      onExportPdf={handleExportPdf}
                    />
                  )}
                  {activeRoute.main === 'statistik' && (
                    <StatistikView
                      tenant={activeTenant}
                      uid={user.uid}
                      role={activeMembership.role}
                      activeSubTab={(activeRoute.sub as StatistikSubId) || 'ringkasan'}
                      onSubTabChange={(sub) => setActiveRoute({ main: 'statistik', sub })}
                      periodFilter={periodFilter}
                      onPeriodChange={setPeriodFilter}
                      masterItems={masterItems}
                      transactions={transactions}
                      sales={sales}
                      production={production}
                      baglogs={baglogs}
                      climate={climate}
                      payroll={payroll}
                      assets={assets}
                      budgets={budgets}
                      investors={investors}
                      profitSharing={profitSharing}
                      onRefresh={refreshTenantData}
                      onNotify={notify}
                      onNavigate={(t) => setActiveRoute(mapLegacyTabToRoute(t))}
                    />
                  )}
                  {activeRoute.main === 'akuntansi' && (
                    <TransactionsAccountingView
                      tenantId={activeTenant.tenantId}
                      tenantName={activeTenant.name}
                      uid={user.uid}
                      userEmail={user.email ?? ''}
                      userDisplayName={
                        activeMembership.displayName ||
                        platformUser?.displayName ||
                        user.displayName ||
                        user.email ||
                        'Pengguna'
                      }
                      role={activeMembership.role}
                      activeSubTab={(activeRoute.sub as AkuntansiSubId) || 'ringkasan'}
                      onSubTabChange={(sub) => setActiveRoute({ main: 'akuntansi', sub })}
                      summary={financialSummary}
                      transactions={transactions}
                      journals={journals}
                      budgets={budgets}
                      assets={assets}
                      periods={periods}
                      masterItems={masterItems}
                      baglogs={baglogs}
                      inventory={inventory}
                      employees={employees}
                      customers={customers}
                      suppliers={suppliers}
                      investors={investors}
                      sales={sales}
                      payroll={payroll}
                      onRefresh={refreshTenantData}
                      onNotify={notify}
                    />
                  )}
                  {activeRoute.main === 'master_data' && (
                    <MasterDataView
                      tenant={activeTenant}
                      uid={user.uid}
                      userEmail={user.email ?? ''}
                      role={activeMembership.role}
                      activeSubTab={(activeRoute.sub as MasterDataSubId) || 'jenis_transaksi'}
                      masterItems={masterItems}
                      assets={assets}
                      baglogs={baglogs}
                      production={production}
                      employees={employees}
                      payroll={payroll}
                      customers={customers}
                      sales={sales}
                      suppliers={suppliers}
                      purchaseOrders={purchaseOrders}
                      investors={investors}
                      profitSharing={profitSharing}
                      transactions={transactions}
                      onRefresh={refreshTenantData}
                      onNotify={notify}
                    />
                  )}
                  {activeRoute.main === 'production' && (
                    <ProductionSmartFarmView
                      tenantId={activeTenant.tenantId}
                      uid={user.uid}
                      role={activeMembership.role}
                      initialSubTab={
                        (activeRoute.sub as 'production' | 'baglogs' | 'climate' | 'payroll' | undefined) ||
                        'production'
                      }
                      onSubTabChange={(sub) => setActiveRoute({ main: 'production', sub })}
                      production={production}
                      baglogs={baglogs}
                      climate={climate}
                      employees={employees}
                      payroll={payroll}
                      masterItems={masterItems}
                      suppliers={suppliers}
                      onRefresh={refreshTenantData}
                      onNotify={notify}
                    />
                  )}
                  {activeRoute.main === 'sales_inventory' && (
                    <SalesInventoryOpsView
                      tenant={activeTenant}
                      tenantLogoUrl={activeTenantLogoUrl}
                      uid={user.uid}
                      userEmail={user.email ?? ''}
                      role={activeMembership.role}
                      initialSubTab={
                        (activeRoute.sub as 'sales' | 'crm' | 'inventory' | 'procurement' | 'ops' | undefined) ||
                        'sales'
                      }
                      onSubTabChange={(sub) => setActiveRoute({ main: 'sales_inventory', sub })}
                      customers={customers}
                      sales={sales}
                      transactions={transactions}
                      suppliers={suppliers}
                      inventory={inventory}
                      movements={movements}
                      purchaseOrders={purchaseOrders}
                      tasks={tasks}
                      approvals={approvals}
                      documents={documents}
                      masterItems={masterItems}
                      onRefresh={refreshTenantData}
                      onNotify={notify}
                    />
                  )}
                  {activeRoute.main === 'investors' && (
                    <InvestorProfitSharingView
                      tenant={activeTenant}
                      uid={user.uid}
                      userEmail={user.email ?? ''}
                      role={activeMembership.role}
                      linkedInvestorId={activeMembership.investorId}
                      summary={financialSummary}
                      investors={investors}
                      profitSharing={profitSharing}
                      masterItems={masterItems}
                      onRefresh={refreshTenantData}
                      onNotify={notify}
                    />
                  )}
                  {activeRoute.main === 'bi' && (
                    <BusinessIntelligenceView
                      tenantId={activeTenant.tenantId}
                      uid={user.uid}
                      role={activeMembership.role}
                      summary={financialSummary}
                      simulations={simulations}
                      onRefresh={refreshTenantData}
                      onNotify={notify}
                    />
                  )}
                  {activeRoute.main === 'ai' && (
                    <FarmoAiView
                      tenant={activeTenant}
                      role={activeMembership.role}
                      onNotify={notify}
                    />
                  )}
                  {activeRoute.main === 'settings' && (
                    <TenantSettingsGovernanceView
                      tenant={activeTenant}
                      tenantLogoUrl={activeTenantLogoUrl}
                      uid={user.uid}
                      userEmail={user.email ?? ''}
                      role={activeMembership.role}
                      initialSubTab={
                        (activeRoute.sub as
                          | 'import_export'
                          | 'backup_restore'
                          | 'branding'
                          | 'motion_prefs'
                          | 'team'
                          | 'subscription'
                          | 'support'
                          | 'audit_reset'
                          | undefined) || 'import_export'
                      }
                      onSubTabChange={(sub) => setActiveRoute({ main: 'settings', sub })}
                      plans={plans}
                      platformSettings={platformSettings}
                      transactions={transactions}
                      production={production}
                      investors={investors}
                      auditLogs={auditLogs}
                      onRefresh={refreshTenantData}
                      onTenantLogoChanged={(url) => {
                        setTenantLogosMap((prev) => {
                          const next = { ...prev };
                          if (url) {
                            next[activeTenant.tenantId] = url;
                          } else {
                            delete next[activeTenant.tenantId];
                          }
                          return next;
                        });
                      }}
                      onBackupStateUpdated={({ connection, schedule, history }) => {
                        setBackupConnection(connection);
                        setBackupSchedule(schedule);
                        setBackupHistory(history);
                      }}
                      onExportExcel={handleExportExcel}
                      onNotify={notify}
                    />
                  )}
                  {activeRoute.main === 'data_management' && (
                    <BackupRestoreView
                      tenant={activeTenant}
                      uid={user.uid}
                      userEmail={user.email ?? ''}
                      role={activeMembership.role}
                      initialSection={
                        (activeRoute.sub as DataManagementInitialSection | undefined) || 'backup_restore'
                      }
                      onRefreshTenantData={refreshTenantData}
                      onBackupStateUpdated={({ connection, schedule, history }) => {
                        setBackupConnection(connection);
                        setBackupSchedule(schedule);
                        setBackupHistory(history);
                      }}
                      onNotify={notify}
                    />
                  )}
                </MotionPage>
              )}
            </main>
          </div>
        </div>
      ) : (
        <div className="min-h-screen flex items-center justify-center p-6">
          <button
            type="button"
            onClick={() => setViewMode('auth')}
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#0C3B2E] text-white"
          >
            Kembali ke Pemilih Workspace
          </button>
        </div>
      )}
    </ErrorBoundary>
  );
}
