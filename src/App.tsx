import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import { collection, doc, getDoc, getDocs, limit, query, where } from 'firebase/firestore';
import {
  ArrowLeftRight,
  BarChart3,
  Bell,
  Bot,
  Boxes,
  Building2,
  Coins,
  LayoutDashboard,
  LogOut,
  Menu,
  Monitor,
  Moon,
  Settings,
  Shield,
  Sprout,
  Sun,
  Users,
  X,
} from 'lucide-react';
import { auth, db, getDriveTokenInfo, logOut } from './firebase';
import {
  bootstrapUserAndPlatform,
  fetchUserMemberships,
  registerTenantApplication,
} from './services/bootstrapService';
import { listTenantDocs } from './services/tenantDataService';
import { computeFinancialSummary } from './lib/financialEngine';
import { exportTenantPdfReport, exportTenantWorkbookXlsx } from './services/reportExportService';
import {
  loadTenantBackupState,
  runTenantBackupToDrive,
  syncPlatformBackupTelemetry,
} from './services/backupService';
import { formatIdr, formatKg } from './lib/formatters';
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
  OpexBudget,
  PayrollRecord,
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
import { FarmCommandCenter } from './components/tenant/FarmCommandCenter';
import { TransactionsAccountingView } from './components/tenant/TransactionsAccountingView';
import { ProductionSmartFarmView } from './components/tenant/ProductionSmartFarmView';
import { SalesInventoryOpsView } from './components/tenant/SalesInventoryOpsView';
import { InvestorProfitSharingView } from './components/tenant/InvestorProfitSharingView';
import { BusinessIntelligenceView } from './components/tenant/BusinessIntelligenceView';
import { FarmoAiView } from './components/tenant/FarmoAiView';
import { TenantSettingsGovernanceView } from './components/tenant/TenantSettingsGovernanceView';
import { LoadingSkeleton } from './components/ui/Primitives';
import { BrandLogo } from './components/branding/BrandLogo';
import { TenantLogo } from './components/branding/TenantLogo';
import { SplashScreen } from './components/branding/SplashScreen';
import { LoadingIndicator } from './components/branding/LoadingIndicator';
import { OfflineIndicator, PWAInstallButton } from './components/branding/PWAInstallButton';
import { fetchTenantLogoUrl } from './services/tenantBrandingService';
import { motion } from 'motion/react';
import { MotionProvider, useMotionSettings } from './context/MotionContext';
import {
  MotionButton,
  MotionDrawer,
  MotionDropdown,
  MotionIcon,
  MotionPage,
  MotionToast,
} from './components/motion/MotionPrimitives';
import { MOTION_SPRINGS } from './config/motion';

type ThemeMode = 'light' | 'dark' | 'system';
type ViewMode = 'auth' | 'founder_center' | 'tenant_workspace';
type TenantNavTab =
  | 'dashboard'
  | 'finance'
  | 'production'
  | 'sales_inventory'
  | 'investors'
  | 'bi'
  | 'ai'
  | 'settings';

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  return (
    <MotionProvider uid={user?.uid ?? null}>
      <AppWorkspace user={user} setUser={setUser} />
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
  const { effectiveMode, haptic } = useMotionSettings();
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
  const [activeTab, setActiveTab] = useState<TenantNavTab>('dashboard');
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

  // Toast feedback
  const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' } | null>(null);
  const notify = useCallback(
    (msg: string, type: 'success' | 'error' = 'success') => {
      haptic(type === 'error' ? 'error' : 'success');
      setToast({ msg, type });
      setTimeout(() => setToast(null), 4200);
    },
    [haptic],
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
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);
  const [backupConnection, setBackupConnection] = useState<BackupConnectionRecord | null>(null);
  const [backupSchedule, setBackupSchedule] = useState<BackupScheduleRecord | null>(null);
  const [backupHistory, setBackupHistory] = useState<BackupHistoryRecord[]>([]);
  const scheduledRunGuardRef = React.useRef<string>('');

  const loadBootstrapContext = useCallback(async (u: User) => {
    setBootstrapError(null);
    setSplashPhaseLabel('Memverifikasi profil pengguna & konfigurasi SaaS...');
    const pUser = await bootstrapUserAndPlatform(u);
    setPlatformUser(pUser);

    setSplashPhaseLabel('Memuat keanggotaan perusahaan & hak akses tenant...');
    const [plansSnap, settingsSnap, annSnap, userMemberships, reqSnap] = await Promise.all([
      getDocs(query(collection(db, 'subscription_plans'), limit(10))),
      getDoc(doc(db, 'platform_settings', 'global')),
      getDocs(query(collection(db, 'platform_announcements'), limit(10))),
      fetchUserMemberships(u.uid),
      getDocs(query(collection(db, 'tenant_requests'), where('requesterUid', '==', u.uid), limit(10))),
    ]);

    setPlans(plansSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SubscriptionPlan, 'id'>) })));
    if (settingsSnap.exists()) setPlatformSettings(settingsSnap.data() as PlatformSetting);
    setAnnouncements(annSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PlatformAnnouncement, 'id'>) })));
    setMemberships(userMemberships);
    setPendingRequests(reqSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TenantRequest, 'id'>) })));

    setSplashPhaseLabel('Menyiapkan workspace tenant Anda...');
    const tMap: Record<string, Tenant> = {};
    const logosMap: Record<string, string> = {};
    for (const m of userMemberships) {
      const tSnap = await getDoc(doc(db, 'tenants', m.tenantId));
      if (tSnap.exists()) {
        tMap[m.tenantId] = { id: tSnap.id, ...(tSnap.data() as Omit<Tenant, 'id'>) };
      }
      if (m.role !== 'investor') {
        const logoUrl = await fetchTenantLogoUrl(m.tenantId);
        if (logoUrl) logosMap[m.tenantId] = logoUrl;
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

  const showColdStartSplash =
    !hasCompletedInitialSplash &&
    (!authReady || Boolean(user && user.emailVerified && !bootstrapDone));

  const activeMembership = useMemo(
    () => memberships.find((m) => m.tenantId === activeTenantId) || null,
    [memberships, activeTenantId]
  );

  const activeTenant = activeTenantId ? tenantsMap[activeTenantId] || null : null;
  const activeTenantLogoUrl = activeTenantId ? tenantLogosMap[activeTenantId] || null : null;

  const refreshTenantData = useCallback(async () => {
    if (!activeTenantId || !activeMembership) return;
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
        setActiveTab('investors');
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
  }, [activeTenantId, activeMembership, notify]);

  useEffect(() => {
    if (viewMode === 'tenant_workspace' && activeTenantId && activeMembership) {
      void refreshTenantData();
    }
  }, [viewMode, activeTenantId, activeMembership, refreshTenantData]);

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

  const navItems: Array<{ id: TenantNavTab; label: string; icon: React.ComponentType<{ className?: string }> }> =
    activeMembership?.role === 'investor'
      ? [
          { id: 'investors', label: 'Portal Investor', icon: Users },
          { id: 'ai', label: 'FARMO AI', icon: Bot },
        ]
      : [
          { id: 'dashboard', label: 'Farm Command Center', icon: LayoutDashboard },
          { id: 'finance', label: 'Transaksi & Akuntansi', icon: Coins },
          { id: 'production', label: 'Produksi, Baglog & IoT', icon: Sprout },
          { id: 'sales_inventory', label: 'Penjualan, Gudang & Ops', icon: Boxes },
          { id: 'investors', label: 'Investor & Profit Sharing', icon: Users },
          { id: 'bi', label: 'BI, Health & Simulasi', icon: BarChart3 },
          { id: 'ai', label: 'FARMO AI', icon: Bot },
          { id: 'settings', label: 'Impor/Ekspor & Tata Kelola', icon: Settings },
        ];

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

      {/* Global Motion Toast Notification */}
      <MotionToast toast={toast} />

      {showColdStartSplash ? null : viewMode === 'auth' || !user ? (
        <AuthOnboardingView
          authReady={authReady}
          userEmail={user?.email ?? null}
          platformUser={platformUser}
          memberships={memberships}
          tenantsMap={tenantsMap}
          tenantLogosMap={tenantLogosMap}
          plans={plans}
          platformSettings={platformSettings}
          pendingRequests={pendingRequests}
          onSelectTenant={(tid) => {
            setActiveTenantId(tid);
            setViewMode('tenant_workspace');
            setActiveTab('dashboard');
          }}
          onEnterFounderCenter={() => setViewMode('founder_center')}
          onRegisterTenant={async (data) => {
            if (!user) return;
            const res = await registerTenantApplication({
              user,
              ...data,
              registrationMode: platformSettings?.registrationMode || 'approval_required',
            });
            await loadBootstrapContext(user);
            if (res.mode === 'automatic' && res.tenantId) {
              notify('Perusahaan berhasil diaktifkan dengan masa uji coba (Trial).');
              setActiveTenantId(res.tenantId);
              setViewMode('tenant_workspace');
            } else {
              notify('Permohonan pendaftaran perusahaan dikirim untuk persetujuan Founder.');
            }
          }}
          onSignOut={() => void logOut()}
          onNotify={notify}
        />
      ) : viewMode === 'founder_center' && platformUser ? (
        <FounderControlCenter
          user={user}
          platformUser={platformUser}
          onExitToWorkspace={() => setViewMode('auth')}
          onNotify={notify}
        />
      ) : activeTenant && activeMembership ? (
        <div className="min-h-screen flex bg-[#F6F8F6] dark:bg-[#081510] text-[#111C17] dark:text-[#EDF3EF]">
          {/* Sidebar Desktop */}
          <aside className="hidden lg:flex lg:flex-col w-64 shrink-0 border-r border-[#E2E8E3] dark:border-[#1B3529] bg-white dark:bg-[#0D1E17]">
            <div className="px-4 py-4 border-b border-[#EBF0EC] dark:border-[#183025] space-y-3">
              <BrandLogo variant="lockup" size="sm" />
              <div className="flex items-center gap-2.5 px-2.5 py-2 rounded-lg bg-[#F6F8F6] dark:bg-[#13281F] border border-[#E2E8E3] dark:border-[#1B3529]">
                <TenantLogo
                  tenantName={activeTenant.name}
                  logoUrl={activeTenantLogoUrl}
                  size="sm"
                />
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[#0C3B2E] dark:text-[#EAF3ED] truncate">
                    {activeTenant.name}
                  </div>
                  <div className="text-[11px] text-[#5B6D62] dark:text-[#96AEA0] truncate font-mono">
                    {activeMembership.role}
                  </div>
                </div>
              </div>
            </div>

            <nav className="flex-1 p-3 space-y-1 overflow-y-auto farmo-momentum-scroll">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      haptic('selection');
                      setActiveTab(item.id);
                    }}
                    className={`relative w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-xs font-medium transition-colors ${
                      active
                        ? 'text-white'
                        : 'text-[#44544A] dark:text-[#96AEA0] hover:bg-[#EFF3F0] dark:hover:bg-[#152B21]'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId={effectiveMode === 'full' ? 'farmo-sidebar-active' : undefined}
                        transition={MOTION_SPRINGS.micro}
                        className="absolute inset-0 rounded-lg bg-[#0C3B2E] -z-0"
                      />
                    )}
                    <MotionIcon active={active} className="relative z-10 shrink-0">
                      <Icon className="w-4 h-4" />
                    </MotionIcon>
                    <span className="relative z-10 truncate">{item.label}</span>
                  </button>
                );
              })}
            </nav>

            <div className="p-3 border-t border-[#EBF0EC] dark:border-[#183025] space-y-1.5 text-xs">
              {platformUser && ['founder', 'platform_admin', 'support_admin'].includes(platformUser.platformRole) && (
                <button
                  type="button"
                  onClick={() => setViewMode('founder_center')}
                  className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-[#BB8A52] hover:bg-[#EFF3F0] dark:hover:bg-[#152B21] font-medium"
                >
                  <Shield className="w-3.5 h-3.5" />
                  Control Center SaaS
                </button>
              )}
              <button
                type="button"
                onClick={() => setViewMode('auth')}
                className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-[#5B6D62] dark:text-[#96AEA0] hover:bg-[#EFF3F0] dark:hover:bg-[#152B21]"
              >
                <ArrowLeftRight className="w-3.5 h-3.5" />
                Ganti Workspace
              </button>
              <button
                type="button"
                onClick={() => void logOut()}
                className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30"
              >
                <LogOut className="w-3.5 h-3.5" />
                Keluar
              </button>
            </div>
          </aside>

          {/* Mobile Spring Drawer */}
          <MotionDrawer open={mobileMenuOpen} onClose={() => setMobileMenuOpen(false)}>
            <div>
              <div className="flex items-center justify-between gap-2 mb-4">
                <BrandLogo variant="lockup" size="sm" />
                <button type="button" onClick={() => setMobileMenuOpen(false)} aria-label="Tutup menu" className="shrink-0 p-1">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="space-y-1">
                {navItems.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        haptic('selection');
                        setActiveTab(item.id);
                        setMobileMenuOpen(false);
                      }}
                      className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-xs font-medium transition-colors ${
                        activeTab === item.id
                          ? 'bg-[#0C3B2E] text-white'
                          : 'text-[#44544A] dark:text-[#96AEA0] hover:bg-[#EFF3F0] dark:hover:bg-[#152B21]'
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </div>
            <MotionButton
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                setViewMode('auth');
              }}
              className="w-full py-2 text-xs rounded-lg border border-[#D4DFD7] dark:border-[#244435]"
            >
              Ganti Workspace
            </MotionButton>
          </MotionDrawer>

          {/* Main Workspace Area */}
          <div className="flex-1 min-w-0 flex flex-col">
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
                <div className="flex items-center gap-2 text-xs text-[#5B6D62] dark:text-[#96AEA0] truncate">
                  <span className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED] truncate">
                    {activeTenant.name}
                  </span>
                  <span aria-hidden="true">/</span>
                  <span className="truncate">{navItems.find((n) => n.id === activeTab)?.label}</span>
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

            <main className="flex-1 p-5 lg:p-7 max-w-[1440px] w-full mx-auto">
              {tenantLoading ? (
                <div className="space-y-6 py-4">
                  <LoadingIndicator label={`Memuat data operasional ${activeTenant.name}...`} size="sm" />
                  <LoadingSkeleton rows={6} />
                </div>
              ) : (
                <MotionPage pageKey={`${activeTenant.tenantId}:${activeTab}`} transitionType="fadeSlide">
                  {activeTab === 'dashboard' && (
                    <FarmCommandCenter
                      tenant={activeTenant}
                      uid={user.uid}
                      summary={financialSummary}
                      transactions={transactions}
                      sales={sales}
                      production={production}
                      baglogs={baglogs}
                      climate={climate}
                      inventory={inventory}
                      onNavigate={(t) => setActiveTab(t as TenantNavTab)}
                      onExportExcel={handleExportExcel}
                      onExportPdf={handleExportPdf}
                    />
                  )}
                  {activeTab === 'finance' && (
                    <TransactionsAccountingView
                      tenantId={activeTenant.tenantId}
                      uid={user.uid}
                      userEmail={user.email ?? ''}
                      role={activeMembership.role}
                      summary={financialSummary}
                      transactions={transactions}
                      journals={journals}
                      budgets={budgets}
                      assets={assets}
                      periods={periods}
                      onRefresh={refreshTenantData}
                      onNotify={notify}
                    />
                  )}
                  {activeTab === 'production' && (
                    <ProductionSmartFarmView
                      tenantId={activeTenant.tenantId}
                      uid={user.uid}
                      role={activeMembership.role}
                      production={production}
                      baglogs={baglogs}
                      climate={climate}
                      employees={employees}
                      payroll={payroll}
                      onRefresh={refreshTenantData}
                      onNotify={notify}
                    />
                  )}
                  {activeTab === 'sales_inventory' && (
                    <SalesInventoryOpsView
                      tenant={activeTenant}
                      tenantLogoUrl={activeTenantLogoUrl}
                      uid={user.uid}
                      userEmail={user.email ?? ''}
                      role={activeMembership.role}
                      customers={customers}
                      sales={sales}
                      suppliers={suppliers}
                      inventory={inventory}
                      movements={movements}
                      purchaseOrders={purchaseOrders}
                      tasks={tasks}
                      approvals={approvals}
                      documents={documents}
                      onRefresh={refreshTenantData}
                      onNotify={notify}
                    />
                  )}
                  {activeTab === 'investors' && (
                    <InvestorProfitSharingView
                      tenant={activeTenant}
                      uid={user.uid}
                      userEmail={user.email ?? ''}
                      role={activeMembership.role}
                      linkedInvestorId={activeMembership.investorId}
                      summary={financialSummary}
                      investors={investors}
                      profitSharing={profitSharing}
                      onRefresh={refreshTenantData}
                      onNotify={notify}
                    />
                  )}
                  {activeTab === 'bi' && (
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
                  {activeTab === 'ai' && (
                    <FarmoAiView
                      tenant={activeTenant}
                      role={activeMembership.role}
                      onNotify={notify}
                    />
                  )}
                  {activeTab === 'settings' && (
                    <TenantSettingsGovernanceView
                      tenant={activeTenant}
                      tenantLogoUrl={activeTenantLogoUrl}
                      uid={user.uid}
                      userEmail={user.email ?? ''}
                      role={activeMembership.role}
                      plans={plans}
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
