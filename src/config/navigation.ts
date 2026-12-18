import type { ComponentType } from 'react';
import {
  Activity,
  ArrowLeftRight,
  BarChart2,
  BarChart3,
  BookOpen,
  Bot,
  Boxes,
  Building2,
  Calculator,
  CalendarRange,
  ClipboardList,
  Coins,
  CreditCard,
  Database,
  FileCheck2,
  FilePlus2,
  FileSpreadsheet,
  GitCompare,
  HardDrive,
  History,
  Landmark,
  Layers,
  LayoutDashboard,
  LineChart,
  PieChart,
  Receipt,
  Repeat,
  RotateCcw,
  Scale,
  Settings,
  ShieldAlert,
  Sliders,
  Sprout,
  Tag,
  Tags,
  Thermometer,
  Trash2,
  TrendingUp,
  Truck,
  UserCheck,
  Users,
  Wallet,
} from 'lucide-react';
import type { TenantRole } from '../types/farmo';

export type MainNavId =
  | 'dashboard'
  | 'statistik'
  | 'akuntansi'
  | 'master_data'
  | 'production'
  | 'sales_inventory'
  | 'investors'
  | 'bi'
  | 'ai'
  | 'data_management'
  | 'settings';

export type DataManagementSubId =
  | 'backup_restore'
  | 'reset_data'
  | 'backup_history'
  | 'restore_history'
  | 'reset_history';

export type StatistikSubId =
  | 'ringkasan'
  | 'deskriptif'
  | 'penjualan'
  | 'tren_bulanan'
  | 'produksi'
  | 'iklim'
  | 'korelasi'
  | 'keuangan_produktivitas'
  | 'grafik';

export type AkuntansiSubId =
  | 'ringkasan'
  | 'input_transaksi'
  | 'daftar_transaksi'
  | 'jurnal_umum'
  | 'buku_besar'
  | 'neraca_saldo'
  | 'laba_rugi'
  | 'neraca'
  | 'arus_kas'
  | 'piutang'
  | 'utang'
  | 'rekonsiliasi'
  | 'capex'
  | 'opex'
  | 'periode'
  | 'pengaturan';

export type MasterDataSubId =
  | 'jenis_transaksi'
  | 'kategori'
  | 'harga_penjualan'
  | 'metode_pembayaran'
  | 'status_pembayaran'
  | 'daftar_aset'
  | 'data_pemilik'
  | 'investor'
  | 'siklus_produksi'
  | 'data_pekerja'
  | 'data_pelanggan'
  | 'data_vendor';

export interface NavLeafItem {
  id: string;
  label: string;
  roles: TenantRole[];
  icon?: ComponentType<{ className?: string }>;
  children?: NavLeafItem[];
}

export interface MainNavItem {
  id: MainNavId;
  label: string;
  icon: ComponentType<{ className?: string }>;
  roles: TenantRole[];
  defaultSub?: string;
  children?: NavLeafItem[];
}

export interface TenantRoute {
  main: MainNavId;
  sub?: string;
  third?: string;
}

const ALL_OPERATIONAL_ROLES: TenantRole[] = [
  'tenant_super_admin',
  'admin',
  'finance',
  'pengelola',
  'anggota',
];

const FINANCE_WRITE_ROLES: TenantRole[] = [
  'tenant_super_admin',
  'admin',
  'finance',
  'pengelola',
];

const FINANCE_CONTROL_ROLES: TenantRole[] = [
  'tenant_super_admin',
  'admin',
  'finance',
];

const ADMIN_ROLES: TenantRole[] = ['tenant_super_admin', 'admin'];

export const TENANT_NAVIGATION_TREE: MainNavItem[] = [
  {
    id: 'dashboard',
    label: 'Dashboard',
    icon: LayoutDashboard,
    roles: ALL_OPERATIONAL_ROLES,
  },
  {
    id: 'statistik',
    label: 'Statistik',
    icon: TrendingUp,
    roles: ALL_OPERATIONAL_ROLES,
    defaultSub: 'ringkasan',
    children: [
      { id: 'ringkasan', label: 'Ringkasan Data', roles: ALL_OPERATIONAL_ROLES, icon: Activity },
      { id: 'deskriptif', label: 'Statistik Deskriptif', roles: ALL_OPERATIONAL_ROLES, icon: Calculator },
      { id: 'penjualan', label: 'Analisis Penjualan', roles: ALL_OPERATIONAL_ROLES, icon: BarChart2 },
      { id: 'tren_bulanan', label: 'Tren Bulanan', roles: ALL_OPERATIONAL_ROLES, icon: LineChart },
      { id: 'produksi', label: 'Analisis Produksi', roles: ALL_OPERATIONAL_ROLES, icon: Sprout },
      { id: 'iklim', label: 'Iklim Kumbung', roles: ALL_OPERATIONAL_ROLES, icon: Thermometer },
      { id: 'korelasi', label: 'Korelasi dan Tren', roles: ALL_OPERATIONAL_ROLES, icon: GitCompare },
      {
        id: 'keuangan_produktivitas',
        label: 'Keuangan dan Produktivitas',
        roles: FINANCE_WRITE_ROLES,
        icon: Coins,
      },
      { id: 'grafik', label: 'Grafik', roles: ALL_OPERATIONAL_ROLES, icon: PieChart },
    ],
  },
  {
    id: 'akuntansi',
    label: 'Akuntansi',
    icon: Landmark,
    roles: ALL_OPERATIONAL_ROLES,
    defaultSub: 'ringkasan',
    children: [
      { id: 'ringkasan', label: 'Ringkasan Akuntansi', roles: ALL_OPERATIONAL_ROLES, icon: LayoutDashboard },
      {
        id: 'transaksi_group',
        label: 'Transaksi Keuangan',
        roles: ALL_OPERATIONAL_ROLES,
        icon: FilePlus2,
        children: [
          { id: 'input_transaksi', label: 'Input Transaksi', roles: FINANCE_WRITE_ROLES },
          { id: 'daftar_transaksi', label: 'Daftar Transaksi', roles: ALL_OPERATIONAL_ROLES },
        ],
      },
      {
        id: 'pembukuan_group',
        label: 'Jurnal & Buku Besar',
        roles: FINANCE_WRITE_ROLES,
        icon: BookOpen,
        children: [
          { id: 'jurnal_umum', label: 'Jurnal Umum', roles: FINANCE_WRITE_ROLES },
          { id: 'buku_besar', label: 'Buku Besar', roles: FINANCE_WRITE_ROLES },
          { id: 'neraca_saldo', label: 'Neraca Saldo', roles: FINANCE_CONTROL_ROLES },
        ],
      },
      {
        id: 'laporan_group',
        label: 'Laporan Keuangan',
        roles: FINANCE_CONTROL_ROLES,
        icon: FileSpreadsheet,
        children: [
          { id: 'laba_rugi', label: 'Laporan Laba Rugi', roles: FINANCE_CONTROL_ROLES },
          { id: 'neraca', label: 'Neraca', roles: FINANCE_CONTROL_ROLES },
          { id: 'arus_kas', label: 'Arus Kas', roles: FINANCE_CONTROL_ROLES },
        ],
      },
      { id: 'piutang', label: 'Piutang', roles: FINANCE_WRITE_ROLES, icon: Receipt },
      { id: 'utang', label: 'Utang', roles: FINANCE_WRITE_ROLES, icon: Wallet },
      { id: 'rekonsiliasi', label: 'Rekonsiliasi', roles: FINANCE_CONTROL_ROLES, icon: Scale },
      { id: 'capex', label: 'CAPEX', roles: FINANCE_WRITE_ROLES, icon: Layers },
      { id: 'opex', label: 'OPEX', roles: FINANCE_WRITE_ROLES, icon: ClipboardList },
      { id: 'periode', label: 'Periode Akuntansi', roles: FINANCE_CONTROL_ROLES, icon: CalendarRange },
      { id: 'pengaturan', label: 'Pengaturan Akuntansi', roles: FINANCE_CONTROL_ROLES, icon: Sliders },
    ],
  },
  {
    id: 'master_data',
    label: 'Master Data',
    icon: Database,
    roles: ALL_OPERATIONAL_ROLES,
    defaultSub: 'jenis_transaksi',
    children: [
      { id: 'jenis_transaksi', label: 'Jenis Transaksi', roles: ALL_OPERATIONAL_ROLES, icon: ArrowLeftRight },
      { id: 'kategori', label: 'Kategori / Jenis', roles: ALL_OPERATIONAL_ROLES, icon: Tags },
      { id: 'harga_penjualan', label: 'Jenis Penjualan & Harga Standar', roles: ALL_OPERATIONAL_ROLES, icon: Tag },
      { id: 'metode_pembayaran', label: 'Metode Pembayaran', roles: ALL_OPERATIONAL_ROLES, icon: CreditCard },
      { id: 'status_pembayaran', label: 'Status Pembayaran', roles: ALL_OPERATIONAL_ROLES, icon: FileCheck2 },
      { id: 'daftar_aset', label: 'Daftar Aset (CAPEX)', roles: ALL_OPERATIONAL_ROLES, icon: Building2 },
      { id: 'data_pemilik', label: 'Data Pemilik', roles: FINANCE_CONTROL_ROLES, icon: UserCheck },
      { id: 'investor', label: 'Investor (Parameter Profit Sharing)', roles: FINANCE_CONTROL_ROLES, icon: Users },
      { id: 'siklus_produksi', label: 'Siklus Produksi', roles: ALL_OPERATIONAL_ROLES, icon: Repeat },
      { id: 'data_pekerja', label: 'Data Pekerja', roles: FINANCE_WRITE_ROLES, icon: Users },
      { id: 'data_pelanggan', label: 'Data Pelanggan', roles: ALL_OPERATIONAL_ROLES, icon: Users },
      { id: 'data_vendor', label: 'Data Vendor', roles: ALL_OPERATIONAL_ROLES, icon: Truck },
    ],
  },
  {
    id: 'production',
    label: 'Produksi & Smart Farm',
    icon: Sprout,
    roles: ALL_OPERATIONAL_ROLES,
    defaultSub: 'production',
    children: [
      { id: 'production', label: 'Produksi, QC & Forecasting', roles: ALL_OPERATIONAL_ROLES },
      { id: 'baglogs', label: 'Siklus Baglog', roles: ALL_OPERATIONAL_ROLES },
      { id: 'climate', label: 'Monitor Suhu & RH (ESP32)', roles: ALL_OPERATIONAL_ROLES },
      { id: 'payroll', label: 'Absensi & Penggajian', roles: FINANCE_WRITE_ROLES },
    ],
  },
  {
    id: 'sales_inventory',
    label: 'Penjualan & Gudang',
    icon: Boxes,
    roles: ALL_OPERATIONAL_ROLES,
    defaultSub: 'sales',
    children: [
      { id: 'sales', label: 'Penjualan & Invoice', roles: ALL_OPERATIONAL_ROLES },
      { id: 'crm', label: 'CRM Pelanggan', roles: ALL_OPERATIONAL_ROLES },
      { id: 'inventory', label: 'Inventory & Gudang', roles: ALL_OPERATIONAL_ROLES },
      { id: 'procurement', label: 'Pengadaan & Supplier', roles: ALL_OPERATIONAL_ROLES },
      { id: 'ops', label: 'Tugas, Approval & Dokumen', roles: ALL_OPERATIONAL_ROLES },
    ],
  },
  {
    id: 'investors',
    label: 'Investor & Profit Sharing',
    icon: Users,
    roles: ['tenant_super_admin', 'admin', 'finance', 'pengelola', 'investor'],
  },
  {
    id: 'bi',
    label: 'BI & Simulasi',
    icon: BarChart3,
    roles: ['tenant_super_admin', 'admin', 'finance', 'pengelola'],
  },
  {
    id: 'ai',
    label: 'FARMO AI',
    icon: Bot,
    roles: ['tenant_super_admin', 'admin', 'finance', 'pengelola', 'investor', 'anggota'],
  },
  {
    id: 'data_management',
    label: 'DATA MANAGEMENT',
    icon: HardDrive,
    roles: ADMIN_ROLES,
    defaultSub: 'backup_restore',
    children: [
      { id: 'backup_restore', label: 'Backup & Restore', roles: ADMIN_ROLES, icon: FileCheck2 },
      { id: 'reset_data', label: 'Reset Data', roles: ADMIN_ROLES, icon: ShieldAlert },
      { id: 'backup_history', label: 'Riwayat Backup', roles: ADMIN_ROLES, icon: History },
      { id: 'restore_history', label: 'Riwayat Restore', roles: ADMIN_ROLES, icon: RotateCcw },
      { id: 'reset_history', label: 'Riwayat Reset', roles: ADMIN_ROLES, icon: Trash2 },
    ],
  },
  {
    id: 'settings',
    label: 'Pengaturan & Tata Kelola',
    icon: Settings,
    roles: ALL_OPERATIONAL_ROLES,
    defaultSub: 'import_export',
    children: [
      { id: 'import_export', label: 'Impor & Ekspor Excel', roles: ALL_OPERATIONAL_ROLES, icon: FileSpreadsheet },
      { id: 'backup_restore', label: 'Backup & Restore (Google Drive)', roles: ADMIN_ROLES, icon: FileCheck2 },
      { id: 'branding', label: 'Logo & Identitas Tenant', roles: ADMIN_ROLES },
      { id: 'motion_prefs', label: 'Preferensi Motion', roles: ALL_OPERATIONAL_ROLES },
      { id: 'team', label: 'Tim & Role RBAC', roles: ADMIN_ROLES },
      { id: 'subscription', label: 'Paket & Pembayaran SaaS', roles: ADMIN_ROLES },
      { id: 'support', label: 'Bantuan & Izin Support', roles: ALL_OPERATIONAL_ROLES },
      { id: 'audit_reset', label: 'Audit Log & Reset Data', roles: ADMIN_ROLES },
    ],
  },
];

export function filterNavigationByRole(role: TenantRole): MainNavItem[] {
  if (role === 'investor') {
    return [
      {
        id: 'investors',
        label: 'Portal Investor',
        icon: Users,
        roles: ['investor'],
      },
      {
        id: 'ai',
        label: 'FARMO AI',
        icon: Bot,
        roles: ['investor'],
      },
    ];
  }

  const filterLeaves = (leaves?: NavLeafItem[]): NavLeafItem[] | undefined => {
    if (!leaves) return undefined;
    const out: NavLeafItem[] = [];
    for (const leaf of leaves) {
      if (!leaf.roles.includes(role)) continue;
      const children = filterLeaves(leaf.children);
      if (leaf.children && (!children || children.length === 0)) continue;
      out.push({ ...leaf, children });
    }
    return out;
  };

  return TENANT_NAVIGATION_TREE.filter((m) => m.roles.includes(role)).map((m) => ({
    ...m,
    children: filterLeaves(m.children),
  }));
}

export function resolveRouteBreadcrumb(
  route: TenantRoute,
  navTree: MainNavItem[],
): string[] {
  const mainNode = navTree.find((n) => n.id === route.main);
  if (!mainNode) return ['Dashboard'];
  const crumbs = [mainNode.label];
  if (!route.sub || !mainNode.children) return crumbs;

  for (const l2 of mainNode.children) {
    if (l2.id === route.sub) {
      crumbs.push(l2.label);
      return crumbs;
    }
    if (l2.children) {
      const l3 = l2.children.find((x) => x.id === route.sub);
      if (l3) {
        crumbs.push(l2.label, l3.label);
        return crumbs;
      }
    }
  }
  return crumbs;
}

export function mapLegacyTabToRoute(target: string): TenantRoute {
  switch (target) {
    case 'finance':
      return { main: 'akuntansi', sub: 'daftar_transaksi' };
    case 'finance_input':
      return { main: 'akuntansi', sub: 'input_transaksi' };
    case 'finance_capex':
      return { main: 'akuntansi', sub: 'capex' };
    case 'finance_opex':
      return { main: 'akuntansi', sub: 'opex' };
    case 'finance_reconciliation':
      return { main: 'akuntansi', sub: 'rekonsiliasi' };
    case 'finance_ar':
      return { main: 'akuntansi', sub: 'piutang' };
    case 'finance_ap':
      return { main: 'akuntansi', sub: 'utang' };
    case 'production':
      return { main: 'production', sub: 'production' };
    case 'production_climate':
      return { main: 'production', sub: 'climate' };
    case 'production_baglogs':
      return { main: 'production', sub: 'baglogs' };
    case 'production_payroll':
      return { main: 'production', sub: 'payroll' };
    case 'sales_inventory':
      return { main: 'sales_inventory', sub: 'sales' };
    case 'investors':
      return { main: 'investors' };
    case 'bi':
      return { main: 'bi' };
    case 'ai':
      return { main: 'ai' };
    case 'settings':
      return { main: 'settings', sub: 'import_export' };
    case 'statistik_iklim':
      return { main: 'statistik', sub: 'iklim' };
    case 'statistik_penjualan':
      return { main: 'statistik', sub: 'penjualan' };
    case 'statistik_produksi':
      return { main: 'statistik', sub: 'produksi' };
    case 'master_data':
      return { main: 'master_data', sub: 'jenis_transaksi' };
    case 'master_harga':
      return { main: 'master_data', sub: 'harga_penjualan' };
    case 'master_aset':
      return { main: 'master_data', sub: 'daftar_aset' };
    case 'master_pemilik':
      return { main: 'master_data', sub: 'data_pemilik' };
    case 'master_investor':
      return { main: 'master_data', sub: 'investor' };
    case 'master_siklus':
      return { main: 'master_data', sub: 'siklus_produksi' };
    case 'master_pekerja':
      return { main: 'master_data', sub: 'data_pekerja' };
    case 'master_pelanggan':
      return { main: 'master_data', sub: 'data_pelanggan' };
    case 'master_vendor':
      return { main: 'master_data', sub: 'data_vendor' };
    default:
      return { main: 'dashboard' };
  }
}
