import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  Lock,
  Plus,
  Settings2,
} from 'lucide-react';
import type { MasterDataSubId } from '../../config/navigation';
import { auth } from '../../firebase';
import { useMotionSettings } from '../../context/MotionContext';
import { formatIdr, formatKg, formatPct, todayIso } from '../../lib/formatters';
import { safeNumber, sanitizeFirestorePayload } from '../../lib/firestoreSanitize';
import {
  computeAssetDepreciationAndBookValue,
  computeCustomerReceivableBalance,
  computeCycleMetrics,
  computeVendorPayableBalance,
  countMasterEntityReferences,
  extractMasterCategories,
  extractMasterCycles,
  extractMasterOwners,
  extractMasterPaymentMethods,
  extractMasterPaymentStatuses,
  extractMasterSaleSchemes,
  extractMasterTxTypes,
  extractProfitSharingPolicy,
} from '../../lib/masterDataEngine';
import type {
  AssetRecord,
  BaglogBatch,
  CustomerRecord,
  EmployeeRecord,
  InvestorRecord,
  MasterCategoryRecord,
  MasterCycleRecord,
  MasterItem,
  MasterOwnerRecord,
  MasterPaymentMethodRecord,
  MasterProfitSharingPolicyRecord,
  MasterSaleSchemeRecord,
  MasterTxTypeRecord,
  PayrollRecord,
  ProductionRecord,
  ProfitSharingCycle,
  PurchaseOrder,
  SaleRecord,
  SupplierRecord,
  Tenant,
  TenantRole,
  TransactionKind,
  TransactionRecord,
} from '../../types/farmo';
import { EmptyState, KpiMetric, PanelCard } from '../ui/Primitives';
import { MotionButton, MotionModal } from '../motion/MotionPrimitives';
import { AdvancedTableToolbar, type SortOption } from '../common/AdvancedTableToolbar';
import { KpiDrilldownModal, type KpiDrilldownData } from '../dashboard/KpiDrilldownModal';
import { STANDARD_TOAST_MESSAGES, useToast } from '../../context/ToastContext';
import { SearchableDropdown } from '../shared/SearchableDropdown';
import { DetailPopup } from '../shared/DetailPopup';
import { StatusConfirmationModal } from '../shared/StatusConfirmationModal';
import { DeleteConfirmationModal } from '../shared/DeleteConfirmationModal';
import { CrudDependencyConflictError } from '../../services/crudService';

interface Props {
  tenant: Tenant;
  uid: string;
  userEmail: string;
  role: TenantRole;
  activeSubTab: MasterDataSubId;
  masterItems: MasterItem[];
  assets: AssetRecord[];
  baglogs: BaglogBatch[];
  production: ProductionRecord[];
  employees: EmployeeRecord[];
  payroll: PayrollRecord[];
  customers: CustomerRecord[];
  sales: SaleRecord[];
  suppliers: SupplierRecord[];
  purchaseOrders: PurchaseOrder[];
  investors: InvestorRecord[];
  profitSharing: ProfitSharingCycle[];
  transactions: TransactionRecord[];
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

interface SubMeta {
  title: string;
  subtitle: string;
  entityLabel: string;
  addLabel: string;
}

const SUB_META: Record<MasterDataSubId, SubMeta> = {
  jenis_transaksi: {
    title: 'Master Jenis Transaksi',
    subtitle: 'Aturan posting COA debit/kredit, dampak kas/laba-rugi, dan validasi input transaksi.',
    entityLabel: 'jenis transaksi',
    addLabel: 'Tambah Jenis Transaksi',
  },
  kategori: {
    title: 'Master Kategori / Jenis Keuangan',
    subtitle: 'Klasifikasi pos pemasukan, pengeluaran, CAPEX, dan pemetaan akun pembukuan.',
    entityLabel: 'kategori',
    addLabel: 'Tambah Kategori',
  },
  harga_penjualan: {
    title: 'Master Jenis Penjualan & Harga Standar',
    subtitle: 'Skema harga jual reguler, grosir, konsinyasi, batas rentang harga, dan histori tarif.',
    entityLabel: 'skema harga',
    addLabel: 'Tambah Skema Harga',
  },
  metode_pembayaran: {
    title: 'Master Metode Pembayaran',
    subtitle: 'Saluran pembayaran tunai, bank, QRIS, e-wallet, maupun tempo dan akun kas tertaut.',
    entityLabel: 'metode bayar',
    addLabel: 'Tambah Metode Pembayaran',
  },
  status_pembayaran: {
    title: 'Master Status Pembayaran (Standar Sistem)',
    subtitle: 'Status pelacakan piutang/utang yang dikunci sistem untuk integritas akuntansi.',
    entityLabel: 'status bayar',
    addLabel: '',
  },
  daftar_aset: {
    title: 'Master Daftar Aset (CAPEX)',
    subtitle: 'Inventaris aset tetap, metode penyusutan garis lurus, nilai buku bersih, dan kondisi.',
    entityLabel: 'aset tetap',
    addLabel: 'Tambah Aset CAPEX',
  },
  data_pemilik: {
    title: 'Master Data Pemilik / Penanggung Jawab',
    subtitle: 'Daftar pemilik perusahaan, porsi kepemilikan, modal disetor, dan histori perubahan.',
    entityLabel: 'pemilik',
    addLabel: 'Tambah Pemilik',
  },
  investor: {
    title: 'Master Investor & Kebijakan Profit Sharing',
    subtitle: 'Parameter pembagian hasil investor, modal disetor, serta kebijakan retensi & zakat tenant.',
    entityLabel: 'investor',
    addLabel: 'Tambah Investor',
  },
  siklus_produksi: {
    title: 'Master Siklus Produksi Jamur',
    subtitle: 'Pelacakan siklus baglog & kumbung terintegrasi dengan panen, produktivitas, dan biaya OPEX.',
    entityLabel: 'siklus produksi',
    addLabel: 'Tambah Siklus Produksi',
  },
  data_pekerja: {
    title: 'Master Data Pekerja & Skema Upah',
    subtitle: 'Profil tenaga kerja, skema upah harian/per-kg/hybrid, dan riwayat perubahan tarif.',
    entityLabel: 'pekerja',
    addLabel: 'Tambah Pekerja',
  },
  data_pelanggan: {
    title: 'Master Data Pelanggan (CRM & Piutang)',
    subtitle: 'Direktori pelanggan, batas kredit, termin pembayaran, dan saldo piutang aktif.',
    entityLabel: 'pelanggan',
    addLabel: 'Tambah Pelanggan',
  },
  data_vendor: {
    title: 'Master Data Vendor & Pemasok',
    subtitle: 'Direktori pemasok bahan baku, baglog, peralatan, rekening bank, dan saldo utang.',
    entityLabel: 'vendor',
    addLabel: 'Tambah Vendor',
  },
};

const ALL_TX_KINDS: Array<{ value: TransactionKind; label: string }> = [
  { value: 'debt_payment', label: 'Pembayaran Utang (UTG)' },
  { value: 'cash_advance', label: 'Pemberian Kasbon (KSB)' },
  { value: 'capital_in', label: 'Penerimaan Modal (MDL)' },
  { value: 'receivable_collection', label: 'Penerimaan Piutang (PTG)' },
  { value: 'capex', label: 'Pengeluaran CAPEX (CPX)' },
  { value: 'opex', label: 'Pengeluaran OPEX (OPX)' },
  { value: 'capital_return', label: 'Pengembalian Modal (PMD)' },
  { value: 'sale', label: 'Penjualan (PJL)' },
  { value: 'adjustment', label: 'Penyesuaian Rekonsiliasi (REK)' },
];

const TX_TYPE_GROUP_OPTIONS = [
  'Pengeluaran',
  'Piutang / Kasbon',
  'Modal',
  'Penerimaan',
  'CAPEX',
  'OPEX',
  'Pendapatan',
  'Penyesuaian',
];

const MASTER_SORT_OPTIONS: SortOption[] = [
  { value: 'default', label: 'Urutan Default' },
  { value: 'name_asc', label: 'Nama A–Z' },
  { value: 'name_desc', label: 'Nama Z–A' },
  { value: 'code_asc', label: 'Kode A–Z' },
  { value: 'value_desc', label: 'Nilai Tertinggi' },
  { value: 'value_asc', label: 'Nilai Terendah' },
  { value: 'status', label: 'Status Aktif' },
];

const PAGE_SIZE = 12;

export function MasterDataView({
  tenant,
  role,
  activeSubTab,
  masterItems,
  assets,
  baglogs,
  production,
  employees,
  payroll,
  customers,
  sales,
  suppliers,
  purchaseOrders,
  investors,
  profitSharing,
  transactions,
  onRefresh,
  onNotify,
}: Props) {
  const { haptic } = useMotionSettings();
  const { showLoading, resolveToast } = useToast();
  const [drilldown, setDrilldown] = useState<KpiDrilldownData | null>(null);
  const meta = SUB_META[activeSubTab];

  // RBAC permissions matching serverMasterData.ts
  const isFinancialMaster = ['data_pemilik', 'investor', 'status_pembayaran'].includes(activeSubTab);
  const canEdit =
    activeSubTab !== 'status_pembayaran' &&
    (isFinancialMaster
      ? ['tenant_super_admin', 'admin', 'finance'].includes(role)
      : ['tenant_super_admin', 'admin', 'finance', 'pengelola'].includes(role));
  const canDelete =
    activeSubTab !== 'status_pembayaran' &&
    ['tenant_super_admin', 'admin'].includes(role);
  const canEditPolicy = ['tenant_super_admin', 'admin', 'finance'].includes(role);

  // Search, sort, filter & pagination state
  const [searchQuery, setSearchQuery] = useState('');
  const [sortValue, setSortValue] = useState('default');
  const [statusFilter, setStatusFilter] = useState('all');
  const [extraFilter, setExtraFilter] = useState('all');
  const [page, setPage] = useState(1);

  useEffect(() => {
    setSearchQuery('');
    setSortValue('default');
    setStatusFilter('all');
    setExtraFilter('all');
    setPage(1);
    setDetailRowId(null);
    setDetailEditMode(false);
    setStatusToggleTarget(null);
    setDeleteTarget(null);
  }, [activeSubTab]);

  // Modal & action state
  const [formModalOpen, setFormModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formState, setFormState] = useState<Record<string, unknown>>({});
  const [initialFormSnapshot, setInitialFormSnapshot] = useState<string>('{}');
  const [submitting, setSubmitting] = useState(false);

  const [detailRowId, setDetailRowId] = useState<string | null>(null);
  const [detailEditMode, setDetailEditMode] = useState(false);
  const [detailInitialSnapshot, setDetailInitialSnapshot] = useState<string>('{}');

  const [statusToggleTarget, setStatusToggleTarget] = useState<NormalizedRow | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<{
    id: string;
    name: string;
    refType: string;
    refLookup: string;
    isInDb: boolean;
    row: NormalizedRow;
  } | null>(null);

  // Policy modal state (for Investor tab)
  const [policyModalOpen, setPolicyModalOpen] = useState(false);
  const currentPolicy = useMemo(() => extractProfitSharingPolicy(masterItems), [masterItems]);
  const [policyForm, setPolicyForm] = useState<MasterProfitSharingPolicyRecord>(currentPolicy);
  useEffect(() => {
    setPolicyForm(currentPolicy);
  }, [currentPolicy]);
  const [savingPolicy, setSavingPolicy] = useState(false);

  // Extracted Master Datasets
  const txTypes = useMemo(() => extractMasterTxTypes(masterItems), [masterItems]);
  const categories = useMemo(() => extractMasterCategories(masterItems), [masterItems]);
  const saleSchemes = useMemo(() => extractMasterSaleSchemes(masterItems), [masterItems]);
  const paymentMethods = useMemo(() => extractMasterPaymentMethods(masterItems), [masterItems]);
  const paymentStatuses = useMemo(() => extractMasterPaymentStatuses(masterItems), [masterItems]);
  const owners = useMemo(() => extractMasterOwners(masterItems), [masterItems]);
  const cycles = useMemo(() => extractMasterCycles(masterItems, baglogs), [masterItems, baglogs]);

  const masterDocIds = useMemo(() => new Set(masterItems.map((m) => m.id)), [masterItems]);

  // Unified normalized rows for toolbar search/sort/filter
  interface NormalizedRow {
    id: string;
    code: string;
    name: string;
    categoryOrGroup: string;
    numericValue: number;
    active: boolean;
    isSystemDefault: boolean;
    raw: unknown;
    searchText: string;
  }

  const normalizedRows = useMemo<NormalizedRow[]>(() => {
    switch (activeSubTab) {
      case 'jenis_transaksi':
        return txTypes.map((r) => ({
          id: r.id,
          code: r.code,
          name: r.name,
          categoryOrGroup: r.group,
          numericValue: 0,
          active: r.active,
          isSystemDefault: !masterDocIds.has(r.id),
          raw: r,
          searchText: `${r.code} ${r.name} ${r.description || ''} ${r.group} ${r.kind} ${r.debitAccountCode} ${r.creditAccountCode}`.toLowerCase(),
        }));
      case 'kategori':
        return categories.map((r) => ({
          id: r.id,
          code: r.code,
          name: r.name,
          categoryOrGroup: r.parentCategory,
          numericValue: r.applicableKinds.length,
          active: r.active,
          isSystemDefault: !masterDocIds.has(r.id),
          raw: r,
          searchText: `${r.code} ${r.name} ${r.parentCategory} ${r.accountCode} ${r.applicableKinds.join(' ')}`.toLowerCase(),
        }));
      case 'harga_penjualan':
        return saleSchemes.map((r) => ({
          id: r.id,
          code: r.code,
          name: r.productName,
          categoryOrGroup: r.salesType,
          numericValue: r.standardPrice,
          active: r.active,
          isSystemDefault: !masterDocIds.has(r.id),
          raw: r,
          searchText: `${r.code} ${r.productName} ${r.salesType} ${r.unit}`.toLowerCase(),
        }));
      case 'metode_pembayaran':
        return paymentMethods.map((r) => ({
          id: r.id,
          code: r.code,
          name: r.name,
          categoryOrGroup: r.channelType,
          numericValue: 0,
          active: r.active,
          isSystemDefault: !masterDocIds.has(r.id),
          raw: r,
          searchText: `${r.code} ${r.name} ${r.channelType} ${r.cashAccount}`.toLowerCase(),
        }));
      case 'status_pembayaran':
        return paymentStatuses.map((r) => ({
          id: r.id,
          code: r.code.toUpperCase(),
          name: r.name,
          categoryOrGroup: 'Sistem Terkunci',
          numericValue: 0,
          active: r.active,
          isSystemDefault: true,
          raw: r,
          searchText: `${r.code} ${r.name} ${r.description}`.toLowerCase(),
        }));
      case 'daftar_aset':
        return assets.map((a) => {
          const dep = computeAssetDepreciationAndBookValue(a);
          const isActive = (a.status || 'active') === 'active' || a.status === 'maintenance';
          return {
            id: a.id,
            code: a.assetCode || a.id.slice(-6).toUpperCase(),
            name: a.name,
            categoryOrGroup: a.category,
            numericValue: dep.bookValue,
            active: isActive,
            isSystemDefault: false,
            raw: { asset: a, dep },
            searchText: `${a.assetCode || ''} ${a.name} ${a.category} ${a.location} ${a.condition}`.toLowerCase(),
          };
        });
      case 'data_pemilik':
        return owners.map((o) => ({
          id: o.id,
          code: o.ownerCode,
          name: o.fullName,
          categoryOrGroup: `${o.ownershipPct}%`,
          numericValue: o.actualCapital,
          active: o.active,
          isSystemDefault: false,
          raw: o,
          searchText: `${o.ownerCode} ${o.fullName} ${o.email} ${o.phone}`.toLowerCase(),
        }));
      case 'investor':
        return investors.map((i) => ({
          id: i.id,
          code: i.investorCode || i.id.slice(-6).toUpperCase(),
          name: i.name,
          categoryOrGroup: `${i.ownershipPct}%`,
          numericValue: i.capitalInvested,
          active: i.status === 'active',
          isSystemDefault: false,
          raw: i,
          searchText: `${i.investorCode || ''} ${i.name} ${i.email} ${i.specialTerms}`.toLowerCase(),
        }));
      case 'siklus_produksi':
        return cycles.map((c) => {
          const metrics = computeCycleMetrics(c, production, transactions, payroll);
          return {
            id: c.id,
            code: c.cycleCode,
            name: c.name,
            categoryOrGroup: c.status,
            numericValue: metrics.harvestKg,
            active: c.status !== 'Dibatalkan' && c.status !== 'Selesai',
            isSystemDefault: !masterDocIds.has(c.id),
            raw: { cycle: c, metrics },
            searchText: `${c.cycleCode} ${c.name} ${c.kumbung} ${c.status}`.toLowerCase(),
          };
        });
      case 'data_pekerja':
        return employees.map((e) => ({
          id: e.id,
          code: e.employeeCode || e.id.slice(-6).toUpperCase(),
          name: e.name,
          categoryOrGroup: e.roleTitle,
          numericValue: e.dailyWage || e.perKgRate,
          active: e.active,
          isSystemDefault: false,
          raw: e,
          searchText: `${e.employeeCode || ''} ${e.name} ${e.roleTitle} ${e.phone} ${e.wageSystem || ''}`.toLowerCase(),
        }));
      case 'data_pelanggan':
        return customers.map((c) => {
          const bal = computeCustomerReceivableBalance(c, sales, transactions);
          const isAct = c.active !== false && c.segment !== 'inactive';
          return {
            id: c.id,
            code: c.customerCode || c.id.slice(-6).toUpperCase(),
            name: c.name,
            categoryOrGroup: c.customerType || c.segment,
            numericValue: bal.openReceivable > 0 ? bal.openReceivable : bal.totalSalesValue,
            active: isAct,
            isSystemDefault: false,
            raw: { customer: c, bal },
            searchText: `${c.customerCode || ''} ${c.name} ${c.phone} ${c.address} ${c.customerType || ''}`.toLowerCase(),
          };
        });
      case 'data_vendor':
        return suppliers.map((s) => {
          const bal = computeVendorPayableBalance(s, transactions, purchaseOrders);
          const isAct = s.active !== false;
          return {
            id: s.id,
            code: s.supplierCode || s.id.slice(-6).toUpperCase(),
            name: s.name,
            categoryOrGroup: s.category || s.vendorType || 'Umum',
            numericValue: bal.openPayable > 0 ? bal.openPayable : bal.totalSpend,
            active: isAct,
            isSystemDefault: false,
            raw: { supplier: s, bal },
            searchText: `${s.supplierCode || ''} ${s.name} ${s.category} ${s.contact} ${s.vendorType || ''}`.toLowerCase(),
          };
        });
    }
  }, [
    activeSubTab,
    txTypes,
    categories,
    saleSchemes,
    paymentMethods,
    paymentStatuses,
    assets,
    owners,
    investors,
    cycles,
    employees,
    customers,
    suppliers,
    masterDocIds,
    production,
    transactions,
    payroll,
    sales,
    purchaseOrders,
  ]);

  const extraFilterConfig = useMemo(() => {
    const groups = Array.from(new Set(normalizedRows.map((r) => r.categoryOrGroup).filter(Boolean))).sort();
    if (groups.length <= 1) return null;
    const labelMap: Partial<Record<MasterDataSubId, string>> = {
      jenis_transaksi: 'Grup Akuntansi',
      kategori: 'Induk Kategori',
      harga_penjualan: 'Jenis Penjualan',
      metode_pembayaran: 'Kanal',
      daftar_aset: 'Kategori Aset',
      siklus_produksi: 'Status Siklus',
      data_pekerja: 'Jabatan',
      data_pelanggan: 'Tipe Pelanggan',
      data_vendor: 'Kategori Vendor',
    };
    return {
      id: 'group_filter',
      label: labelMap[activeSubTab] || 'Klasifikasi',
      value: extraFilter,
      onChange: (val: string) => {
        setExtraFilter(val);
        setPage(1);
      },
      options: groups.map((g) => ({ value: g, label: g })),
    };
  }, [normalizedRows, activeSubTab, extraFilter]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const out = normalizedRows.filter((row) => {
      if (statusFilter === 'active' && !row.active) return false;
      if (statusFilter === 'inactive' && row.active) return false;
      if (extraFilter !== 'all' && row.categoryOrGroup !== extraFilter) return false;
      if (q && !row.searchText.includes(q)) return false;
      return true;
    });

    if (sortValue === 'name_asc') out.sort((a, b) => a.name.localeCompare(b.name));
    else if (sortValue === 'name_desc') out.sort((a, b) => b.name.localeCompare(a.name));
    else if (sortValue === 'code_asc') out.sort((a, b) => a.code.localeCompare(b.code));
    else if (sortValue === 'value_desc') out.sort((a, b) => b.numericValue - a.numericValue);
    else if (sortValue === 'value_asc') out.sort((a, b) => a.numericValue - b.numericValue);
    else if (sortValue === 'status') out.sort((a, b) => Number(b.active) - Number(a.active));

    return out;
  }, [normalizedRows, searchQuery, statusFilter, extraFilter, sortValue]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE));
  const pagedRows = filteredRows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const callMasterApi = async (endpoint: 'upsert' | 'toggle-status' | 'delete' | 'profit-sharing-policy', body: Record<string, unknown>) => {
    const token = await auth.currentUser?.getIdToken();
    if (!token) throw new Error('Sesi autentikasi berakhir. Silakan muat ulang.');
    const resp = await fetch(`/api/master-data/${endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ tenantId: tenant.tenantId, ...body }),
    });
    const json = (await resp.json()) as { error?: string; refCount?: number; archived?: boolean; message?: string };
    if (!resp.ok) {
      throw new Error(json.error || `Gagal memproses ${endpoint}.`);
    }
    return json;
  };

  const buildEditFormState = (row: NormalizedRow): Record<string, unknown> => {
    if (activeSubTab === 'jenis_transaksi') {
      const r = row.raw as MasterTxTypeRecord;
      return { ...r };
    }
    if (activeSubTab === 'kategori') {
      const r = row.raw as MasterCategoryRecord;
      return {
        code: r.code,
        name: r.name,
        parentCategory: r.parentCategory,
        applicableKind: r.applicableKinds[0] || 'expense',
        accountCode: r.accountCode,
        accountName: r.accountName,
        active: r.active,
      };
    }
    if (activeSubTab === 'harga_penjualan') {
      const r = row.raw as MasterSaleSchemeRecord;
      return {
        code: r.code,
        salesType: r.salesType,
        productName: r.productName,
        unit: r.unit,
        standardPrice: String(r.standardPrice),
        minPrice: r.minPrice !== undefined ? String(r.minPrice) : '',
        maxPrice: r.maxPrice !== undefined ? String(r.maxPrice) : '',
        effectiveFrom: r.effectiveFrom || todayIso(),
        effectiveTo: r.effectiveTo || '',
        notes: r.notes || '',
        active: r.active,
      };
    }
    if (activeSubTab === 'metode_pembayaran') {
      const r = row.raw as MasterPaymentMethodRecord;
      return { ...r };
    }
    if (activeSubTab === 'daftar_aset') {
      const { asset } = row.raw as { asset: AssetRecord };
      return {
        assetCode: asset.assetCode || '',
        name: asset.name,
        category: asset.category,
        acquisitionDate: asset.acquisitionDate || todayIso(),
        acquisitionCost: String(asset.acquisitionCost || 0),
        usefulLifeMonths: String(asset.usefulLifeMonths || 60),
        residualValue: String(asset.residualValue || 0),
        condition: asset.condition || 'good',
        status: asset.status || 'active',
        location: asset.location || 'Kumbung 1',
        nextMaintenanceDate: asset.nextMaintenanceDate || todayIso(),
        notes: asset.notes || '',
      };
    }
    if (activeSubTab === 'data_pemilik') {
      const o = row.raw as MasterOwnerRecord;
      return {
        ownerCode: o.ownerCode,
        fullName: o.fullName,
        email: o.email,
        phone: o.phone,
        address: o.address,
        joinedAt: o.joinedAt || todayIso(),
        agreedCapital: String(o.agreedCapital),
        actualCapital: String(o.actualCapital),
        ownershipPct: String(o.ownershipPct),
        notes: o.notes || '',
        active: o.active,
      };
    }
    if (activeSubTab === 'investor') {
      const inv = row.raw as InvestorRecord;
      return {
        investorCode: inv.investorCode || '',
        name: inv.name,
        email: inv.email || '',
        phone: inv.phone || '',
        agreedCapital: String(inv.agreedCapital ?? inv.capitalInvested ?? 0),
        capitalInvested: String(inv.capitalInvested ?? 0),
        ownershipPct: String(inv.ownershipPct ?? 0),
        allocationWeight: String(inv.allocationWeight ?? 1),
        joinedAt: inv.joinedAt || todayIso(),
        specialTerms: inv.specialTerms || '',
        status: inv.status || 'active',
      };
    }
    if (activeSubTab === 'siklus_produksi') {
      const { cycle } = row.raw as { cycle: MasterCycleRecord };
      return {
        cycleCode: cycle.cycleCode,
        name: cycle.name,
        startDate: cycle.startDate || todayIso(),
        endDate: cycle.endDate || '',
        initialBaglogs: String(cycle.initialBaglogs),
        activeBaglogs: String(cycle.activeBaglogs),
        kumbung: cycle.kumbung,
        targetHarvestKg: String(cycle.targetHarvestKg),
        status: cycle.status,
        notes: cycle.notes || '',
      };
    }
    if (activeSubTab === 'data_pekerja') {
      const e = row.raw as EmployeeRecord;
      return {
        employeeCode: e.employeeCode || '',
        name: e.name,
        roleTitle: e.roleTitle,
        wageSystem: e.wageSystem || 'daily',
        dailyWage: String(e.dailyWage || 0),
        perKgRate: String(e.perKgRate || 0),
        phone: e.phone || '',
        address: e.address || '',
        joinedAt: e.joinedAt || todayIso(),
        effectiveFrom: e.effectiveFrom || todayIso(),
        notes: e.notes || '',
        active: e.active,
      };
    }
    if (activeSubTab === 'data_pelanggan') {
      const { customer } = row.raw as { customer: CustomerRecord };
      return {
        customerCode: customer.customerCode || '',
        name: customer.name,
        customerType: customer.customerType || 'retail',
        phone: customer.phone || '',
        email: customer.email || '',
        address: customer.address || '',
        npwp: customer.npwp || '',
        creditLimit: String(customer.creditLimit || 0),
        paymentTermDays: String(customer.paymentTermDays || 0),
        segment: customer.segment || 'active',
        notes: customer.notes || '',
        active: customer.active !== false,
      };
    }
    if (activeSubTab === 'data_vendor') {
      const { supplier } = row.raw as { supplier: SupplierRecord };
      return {
        supplierCode: supplier.supplierCode || '',
        name: supplier.name,
        vendorType: supplier.vendorType || 'bahan_baku',
        category: supplier.category || '',
        contact: supplier.contact || '',
        email: supplier.email || '',
        address: supplier.address || '',
        bankInfo: supplier.bankInfo || '',
        paymentTermDays: String(supplier.paymentTermDays || 0),
        notes: supplier.notes || '',
        active: supplier.active !== false,
      };
    }
    return {};
  };

  // Build initial blank form state for Create Modal
  const openCreateModal = () => {
    if (!canEdit) return;
    setDetailRowId(null);
    setDetailEditMode(false);
    setEditingId(null);
    let init: Record<string, unknown> = { active: true };
    if (activeSubTab === 'jenis_transaksi') {
      init = {
        code: '',
        name: '',
        description: '',
        group: 'OPEX',
        kind: 'opex',
        affectsCash: true,
        affectsPnl: true,
        affectsAsset: false,
        affectsLiability: false,
        affectsEquity: false,
        debitAccountCode: '5201',
        debitAccountName: 'Beban Operasional (OPEX)',
        creditAccountCode: '1101',
        creditAccountName: 'Kas / Bank Usaha',
        requiresDescription: true,
        requiresParty: false,
        active: true,
      };
    } else if (activeSubTab === 'kategori') {
      init = {
        code: '',
        name: '',
        parentCategory: 'Operasional',
        applicableKind: 'opex',
        accountCode: '5201',
        accountName: '',
        active: true,
      };
    } else if (activeSubTab === 'harga_penjualan') {
      init = {
        code: '',
        salesType: 'Penjualan Reguler',
        productName: 'Jamur Tiram Putih Grade A',
        unit: 'kg',
        standardPrice: '16000',
        minPrice: '14000',
        maxPrice: '20000',
        effectiveFrom: todayIso(),
        effectiveTo: '',
        notes: '',
        active: true,
      };
    } else if (activeSubTab === 'metode_pembayaran') {
      init = {
        code: '',
        name: '',
        channelType: 'Transfer Bank',
        cashAccount: 'Bank Usaha',
        notes: '',
        active: true,
      };
    } else if (activeSubTab === 'daftar_aset') {
      init = {
        assetCode: `AST-${Date.now().toString().slice(-4)}`,
        name: '',
        category: 'Bangunan Kumbung',
        acquisitionDate: todayIso(),
        acquisitionCost: '',
        usefulLifeMonths: '60',
        residualValue: '0',
        condition: 'good',
        status: 'active',
        location: 'Kumbung 1',
        nextMaintenanceDate: todayIso(),
        notes: '',
      };
    } else if (activeSubTab === 'data_pemilik') {
      init = {
        ownerCode: `OWN-${Date.now().toString().slice(-3)}`,
        fullName: '',
        email: '',
        phone: '',
        address: '',
        joinedAt: todayIso(),
        agreedCapital: '0',
        actualCapital: '0',
        ownershipPct: '0',
        notes: '',
        active: true,
      };
    } else if (activeSubTab === 'investor') {
      init = {
        investorCode: `INV-${Date.now().toString().slice(-3)}`,
        name: '',
        email: '',
        phone: '',
        agreedCapital: '0',
        capitalInvested: '0',
        ownershipPct: '0',
        allocationWeight: '1',
        joinedAt: todayIso(),
        specialTerms: '',
        status: 'active',
      };
    } else if (activeSubTab === 'siklus_produksi') {
      init = {
        cycleCode: `CYC-${todayIso().slice(0, 7).replace('-', '')}`,
        name: '',
        startDate: todayIso(),
        endDate: '',
        initialBaglogs: '5000',
        activeBaglogs: '5000',
        kumbung: 'Kumbung 1',
        targetHarvestKg: '2200',
        status: 'Persiapan',
        notes: '',
      };
    } else if (activeSubTab === 'data_pekerja') {
      init = {
        employeeCode: `EMP-${Date.now().toString().slice(-3)}`,
        name: '',
        roleTitle: 'Perawat Kumbung',
        wageSystem: 'daily',
        dailyWage: '90000',
        perKgRate: '1500',
        phone: '',
        address: '',
        joinedAt: todayIso(),
        effectiveFrom: todayIso(),
        notes: '',
        active: true,
      };
    } else if (activeSubTab === 'data_pelanggan') {
      init = {
        customerCode: `CST-${Date.now().toString().slice(-3)}`,
        name: '',
        customerType: 'retail',
        phone: '',
        email: '',
        address: '',
        npwp: '',
        creditLimit: '0',
        paymentTermDays: '0',
        segment: 'active',
        notes: '',
        active: true,
      };
    } else if (activeSubTab === 'data_vendor') {
      init = {
        supplierCode: `VND-${Date.now().toString().slice(-3)}`,
        name: '',
        vendorType: 'baglog',
        category: 'Baglog & Bibit',
        contact: '',
        email: '',
        address: '',
        bankInfo: '',
        paymentTermDays: '0',
        notes: '',
        active: true,
      };
    }
    setFormState(init);
    setInitialFormSnapshot(JSON.stringify(init));
    setFormModalOpen(true);
  };

  const buildUpsertPayload = (targetEditingId: string | null): Record<string, unknown> => {
    if (activeSubTab === 'jenis_transaksi') {
      return {
        code: String(formState.code || '').trim().toUpperCase(),
        name: String(formState.name || '').trim(),
        subType: String(formState.kind || 'opex'),
        active: formState.active !== false,
        metaObj: {
          code: String(formState.code || '').trim().toUpperCase(),
          name: String(formState.name || '').trim(),
          description: String(formState.description || '').trim(),
          group: formState.group || 'OPEX',
          kind: formState.kind || 'opex',
          affectsCash: Boolean(formState.affectsCash),
          affectsPnl: Boolean(formState.affectsPnl),
          affectsAsset: Boolean(formState.affectsAsset),
          affectsLiability: Boolean(formState.affectsLiability),
          affectsEquity: Boolean(formState.affectsEquity),
          debitAccountCode: String(formState.debitAccountCode || '5201').trim(),
          debitAccountName: String(formState.debitAccountName || 'Akun Debit').trim(),
          creditAccountCode: String(formState.creditAccountCode || '1101').trim(),
          creditAccountName: String(formState.creditAccountName || 'Akun Kredit').trim(),
          requiresDescription: Boolean(formState.requiresDescription),
          requiresParty: Boolean(formState.requiresParty),
          systemDefault: Boolean(formState.systemDefault),
        },
      };
    }
    if (activeSubTab === 'kategori') {
      const kind = (formState.applicableKind as TransactionKind) || 'expense';
      return {
        code: String(formState.code || '').trim(),
        name: String(formState.name || '').trim(),
        subType: kind,
        active: formState.active !== false,
        metaObj: {
          parentCategory: String(formState.parentCategory || 'Operasional').trim(),
          applicableKinds: [kind],
          accountCode: String(formState.accountCode || '5201').trim(),
          accountName: String(formState.accountName || formState.name || '').trim(),
        },
      };
    }
    if (activeSubTab === 'harga_penjualan') {
      const std = Math.max(0, safeNumber(formState.standardPrice));
      const minP = formState.minPrice ? Math.max(0, safeNumber(formState.minPrice)) : undefined;
      const maxP = formState.maxPrice ? Math.max(0, safeNumber(formState.maxPrice)) : undefined;
      if (minP !== undefined && maxP !== undefined && minP > maxP) {
        throw new Error('Harga minimum tidak boleh melebihi harga maksimum.');
      }
      return sanitizeFirestorePayload({
        code: String(formState.code || '').trim(),
        name: String(formState.productName || '').trim(),
        subType: String(formState.salesType || 'Penjualan Reguler'),
        active: formState.active !== false,
        metaObj: {
          salesType: String(formState.salesType || 'Penjualan Reguler').trim(),
          productName: String(formState.productName || '').trim(),
          unit: String(formState.unit || 'kg').trim(),
          standardPrice: std,
          minPrice: minP,
          maxPrice: maxP,
          effectiveFrom: String(formState.effectiveFrom || todayIso()),
          effectiveTo: String(formState.effectiveTo || ''),
          notes: String(formState.notes || ''),
        },
      });
    }
    if (activeSubTab === 'metode_pembayaran') {
      return {
        code: String(formState.code || '').trim(),
        name: String(formState.name || '').trim(),
        subType: String(formState.channelType || 'Transfer Bank'),
        active: formState.active !== false,
        metaObj: {
          channelType: String(formState.channelType || 'Transfer Bank'),
          cashAccount: String(formState.cashAccount || 'Kas Operasional').trim(),
          notes: String(formState.notes || ''),
        },
      };
    }
    if (activeSubTab === 'daftar_aset') {
      const cost = safeNumber(formState.acquisitionCost);
      const life = Math.round(safeNumber(formState.usefulLifeMonths, 1));
      const res = Math.max(0, safeNumber(formState.residualValue));
      if (cost <= 0 || life <= 0) throw new Error('Nilai perolehan dan masa manfaat harus > 0.');
      if (res > cost) throw new Error('Nilai residu tidak boleh melebihi nilai perolehan.');
      return {
        assetCode: String(formState.assetCode || '').trim(),
        name: String(formState.name || '').trim(),
        category: String(formState.category || 'Peralatan').trim(),
        acquisitionDate: String(formState.acquisitionDate || todayIso()),
        acquisitionCost: cost,
        usefulLifeMonths: life,
        residualValue: res,
        depreciationMethod: 'straight_line',
        condition: formState.condition || 'good',
        status: formState.status || 'active',
        location: String(formState.location || 'Kumbung 1').trim(),
        nextMaintenanceDate: String(formState.nextMaintenanceDate || todayIso()),
        maintenanceCostTotal: 0,
        notes: String(formState.notes || ''),
      };
    }
    if (activeSubTab === 'data_pemilik') {
      const pct = safeNumber(formState.ownershipPct);
      if (pct < 0 || pct > 100) throw new Error('Persentase kepemilikan harus 0–100%.');
      return {
        code: String(formState.ownerCode || '').trim(),
        name: String(formState.fullName || '').trim(),
        subType: 'owner',
        active: formState.active !== false,
        metaObj: {
          ownerCode: String(formState.ownerCode || '').trim(),
          fullName: String(formState.fullName || '').trim(),
          email: String(formState.email || '').trim(),
          phone: String(formState.phone || '').trim(),
          address: String(formState.address || '').trim(),
          joinedAt: String(formState.joinedAt || todayIso()),
          agreedCapital: Math.max(0, safeNumber(formState.agreedCapital)),
          actualCapital: Math.max(0, safeNumber(formState.actualCapital)),
          ownershipPct: pct,
          notes: String(formState.notes || ''),
        },
      };
    }
    if (activeSubTab === 'investor') {
      const pct = safeNumber(formState.ownershipPct);
      if (pct < 0 || pct > 100) throw new Error('Porsi kepemilikan investor harus 0–100%.');
      const cap = Math.max(0, safeNumber(formState.capitalInvested));
      return {
        investorCode: String(formState.investorCode || '').trim(),
        name: String(formState.name || '').trim(),
        email: String(formState.email || '').trim(),
        phone: String(formState.phone || '').trim(),
        agreedCapital: Math.max(0, safeNumber(formState.agreedCapital, cap)),
        capitalInvested: cap,
        ownershipPct: pct,
        allocationWeight: Math.max(0, safeNumber(formState.allocationWeight, 1)),
        joinedAt: String(formState.joinedAt || todayIso()),
        specialTerms: String(formState.specialTerms || '').trim(),
        status: formState.status === 'inactive' ? 'inactive' : 'active',
        capitalHistory: targetEditingId
          ? investors.find((x) => x.id === targetEditingId)?.capitalHistory || []
          : cap > 0
            ? [{ date: todayIso(), amount: cap, note: 'Modal awal terdaftar via Master Data' }]
            : [],
      };
    }
    if (activeSubTab === 'siklus_produksi') {
      const cycStatus = String(formState.status || 'Berjalan');
      return {
        code: String(formState.cycleCode || '').trim(),
        name: String(formState.name || '').trim(),
        subType: cycStatus,
        active: cycStatus !== 'Dibatalkan' && cycStatus !== 'Selesai',
        metaObj: {
          cycleCode: String(formState.cycleCode || '').trim(),
          startDate: String(formState.startDate || todayIso()),
          endDate: String(formState.endDate || ''),
          initialBaglogs: Math.max(0, Math.round(safeNumber(formState.initialBaglogs))),
          activeBaglogs: Math.max(0, Math.round(safeNumber(formState.activeBaglogs))),
          kumbung: String(formState.kumbung || 'Kumbung 1').trim(),
          targetHarvestKg: Math.max(0, safeNumber(formState.targetHarvestKg)),
          status: cycStatus,
          notes: String(formState.notes || ''),
        },
      };
    }
    if (activeSubTab === 'data_pekerja') {
      return {
        employeeCode: String(formState.employeeCode || '').trim(),
        name: String(formState.name || '').trim(),
        roleTitle: String(formState.roleTitle || 'Perawat Kumbung').trim(),
        wageSystem: formState.wageSystem || 'daily',
        dailyWage: Math.max(0, safeNumber(formState.dailyWage)),
        perKgRate: Math.max(0, safeNumber(formState.perKgRate)),
        phone: String(formState.phone || '').trim(),
        address: String(formState.address || '').trim(),
        joinedAt: String(formState.joinedAt || todayIso()),
        effectiveFrom: String(formState.effectiveFrom || todayIso()),
        notes: String(formState.notes || ''),
        active: formState.active !== false,
      };
    }
    if (activeSubTab === 'data_pelanggan') {
      return {
        customerCode: String(formState.customerCode || '').trim(),
        name: String(formState.name || '').trim(),
        customerType: formState.customerType || 'retail',
        phone: String(formState.phone || '').trim(),
        email: String(formState.email || '').trim(),
        address: String(formState.address || '').trim(),
        npwp: String(formState.npwp || '').trim(),
        creditLimit: Math.max(0, safeNumber(formState.creditLimit)),
        paymentTermDays: Math.max(0, Math.round(safeNumber(formState.paymentTermDays))),
        segment: formState.active === false ? 'inactive' : (formState.segment || 'active'),
        active: formState.active !== false,
        notes: String(formState.notes || ''),
      };
    }
    if (activeSubTab === 'data_vendor') {
      return {
        supplierCode: String(formState.supplierCode || '').trim(),
        name: String(formState.name || '').trim(),
        vendorType: formState.vendorType || 'bahan_baku',
        category: String(formState.category || 'Umum').trim(),
        contact: String(formState.contact || '').trim(),
        email: String(formState.email || '').trim(),
        address: String(formState.address || '').trim(),
        bankInfo: String(formState.bankInfo || '').trim(),
        paymentTermDays: Math.max(0, Math.round(safeNumber(formState.paymentTermDays))),
        notes: String(formState.notes || ''),
        active: formState.active !== false,
      };
    }
    return {};
  };

  const handleSaveForm = async (e: React.FormEvent, mode: 'create' | 'detail_edit' = 'create') => {
    e.preventDefault();
    if (!canEdit || submitting) return;
    setSubmitting(true);
    try {
      const targetId = mode === 'detail_edit' ? editingId : null;
      const payload = sanitizeFirestorePayload(buildUpsertPayload(targetId));

      const toastId = showLoading(STANDARD_TOAST_MESSAGES.loading);
      try {
        await callMasterApi('upsert', {
          entityType: activeSubTab,
          docId: targetId || undefined,
          payload,
        });

        haptic('success');
        if (mode === 'detail_edit') {
          setDetailEditMode(false);
          setEditingId(null);
          resolveToast(toastId, 'Perubahan data berhasil disimpan', 'success');
        } else {
          setFormModalOpen(false);
          resolveToast(toastId, STANDARD_TOAST_MESSAGES.created, 'success');
        }
        await onRefresh();
      } catch (innerErr) {
        resolveToast(
          toastId,
          innerErr instanceof Error ? innerErr.message : STANDARD_TOAST_MESSAGES.error,
          'error',
        );
        throw innerErr;
      }
    } catch (err) {
      haptic('error');
      onNotify(err instanceof Error ? err.message : 'Gagal menyimpan master data.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleActive = async (row: NormalizedRow) => {
    if (!canEdit) return;
    const nextActive = !row.active;
    const toastId = showLoading('Mengubah status master data...');
    try {
      // If a default system item isn't persisted in master_items yet, materialize via upsert
      if (row.isSystemDefault) {
        if (activeSubTab === 'jenis_transaksi') {
          const r = row.raw as MasterTxTypeRecord;
          await callMasterApi('upsert', {
            entityType: activeSubTab,
            docId: row.id,
            payload: { code: r.code, name: r.name, subType: r.kind, active: nextActive, metaObj: r },
          });
        } else if (activeSubTab === 'kategori') {
          const r = row.raw as MasterCategoryRecord;
          await callMasterApi('upsert', {
            entityType: activeSubTab,
            docId: row.id,
            payload: { code: r.code, name: r.name, subType: r.applicableKinds[0] || 'expense', active: nextActive, metaObj: r },
          });
        } else if (activeSubTab === 'harga_penjualan') {
          const r = row.raw as MasterSaleSchemeRecord;
          await callMasterApi('upsert', {
            entityType: activeSubTab,
            docId: row.id,
            payload: { code: r.code, name: r.productName, subType: r.salesType, active: nextActive, metaObj: r },
          });
        } else if (activeSubTab === 'metode_pembayaran') {
          const r = row.raw as MasterPaymentMethodRecord;
          await callMasterApi('upsert', {
            entityType: activeSubTab,
            docId: row.id,
            payload: { code: r.code, name: r.name, subType: r.channelType, active: nextActive, metaObj: r },
          });
        } else if (activeSubTab === 'siklus_produksi') {
          const { cycle } = row.raw as { cycle: MasterCycleRecord };
          await callMasterApi('upsert', {
            entityType: activeSubTab,
            docId: row.id,
            payload: {
              code: cycle.cycleCode,
              name: cycle.name,
              subType: nextActive ? 'Berjalan' : 'Selesai',
              active: nextActive,
              metaObj: { ...cycle, status: nextActive ? 'Berjalan' : 'Selesai' },
            },
          });
        }
      } else {
        await callMasterApi('toggle-status', {
          entityType: activeSubTab,
          docId: row.id,
          active: nextActive,
        });
      }
      haptic('success');
      resolveToast(
        toastId,
        nextActive ? `${row.name} berhasil diaktifkan.` : `${row.name} berhasil dinonaktifkan.`,
        'success',
      );
      await onRefresh();
    } catch (err) {
      resolveToast(toastId, err instanceof Error ? err.message : STANDARD_TOAST_MESSAGES.error, 'error');
      throw err;
    }
  };

  const openDetail = (row: NormalizedRow) => {
    setDetailEditMode(false);
    setEditingId(null);
    setDetailRowId(row.id);
  };

  const activeDetailNormalizedRow = useMemo(
    () => (detailRowId ? normalizedRows.find((r) => r.id === detailRowId) ?? null : null),
    [detailRowId, normalizedRows],
  );

  const detailMeta = useMemo(() => {
    const row = activeDetailNormalizedRow;
    if (!row) return null;

    const refTypeMap: Record<MasterDataSubId, string> = {
      jenis_transaksi: 'tx_type',
      kategori: 'category',
      harga_penjualan: 'sale_scheme',
      metode_pembayaran: 'payment_method',
      status_pembayaran: 'payment_status',
      daftar_aset: 'daftar_aset',
      data_pemilik: 'data_pemilik',
      investor: 'investor',
      siklus_produksi: 'siklus_produksi',
      data_pekerja: 'data_pekerja',
      data_pelanggan: 'data_pelanggan',
      data_vendor: 'data_vendor',
    };
    const fields: Array<{ label: string; value: string }> = [];
    const history: Array<{ date: string; by: string; summary: string }> = [];
    let refLookup = row.name;

    if (activeSubTab === 'jenis_transaksi') {
      const r = row.raw as MasterTxTypeRecord;
      refLookup = r.code;
      fields.push(
        { label: 'Kode Transaksi', value: r.code },
        { label: 'Klasifikasi Fungsional', value: r.group },
        { label: 'Penjelasan Singkat', value: r.description || '-' },
        { label: 'Kind Sistem', value: r.kind },
        { label: 'Akun Debit', value: `${r.debitAccountCode} — ${r.debitAccountName}` },
        { label: 'Akun Kredit', value: `${r.creditAccountCode} — ${r.creditAccountName}` },
        {
          label: 'Dampak Akuntansi',
          value: [
            r.affectsCash ? 'Kas' : 'Non-Kas',
            r.affectsPnl ? 'Masuk L/R' : 'Neraca / Arus Kas',
            r.affectsEquity ? 'Ekuitas / Modal' : null,
            r.affectsAsset ? 'Aset / Piutang' : null,
            r.affectsLiability ? 'Utang / Kewajiban' : null,
          ]
            .filter(Boolean)
            .join(' · '),
        },
      );
      for (const h of r.history || []) {
        history.push({
          date: h.changedAt.slice(0, 10),
          by: h.changedBy,
          summary: `${h.oldValue} → ${h.newValue}`,
        });
      }
    } else if (activeSubTab === 'kategori') {
      const r = row.raw as MasterCategoryRecord;
      fields.push(
        { label: 'Induk Kategori', value: r.parentCategory },
        { label: 'Jenis Transaksi Terkait', value: r.applicableKinds.join(', ') },
        { label: 'Akun COA Tertaut', value: `${r.accountCode} — ${r.accountName}` },
      );
    } else if (activeSubTab === 'harga_penjualan') {
      const r = row.raw as MasterSaleSchemeRecord;
      fields.push(
        { label: 'Jenis Penjualan', value: r.salesType },
        { label: 'Produk & Satuan', value: `${r.productName} (${r.unit})` },
        { label: 'Harga Standar', value: formatIdr(r.standardPrice) },
        { label: 'Rentang Harga', value: `${r.minPrice ? formatIdr(r.minPrice) : '-'} s/d ${r.maxPrice ? formatIdr(r.maxPrice) : '-'}` },
        { label: 'Masa Berlaku', value: `${r.effectiveFrom || '-'} s/d ${r.effectiveTo || 'Seterusnya'}` },
      );
      for (const h of r.priceHistory || []) {
        history.push({
          date: h.changedAt.slice(0, 10),
          by: h.changedBy,
          summary: `${formatIdr(h.previousPrice)} → ${formatIdr(h.newPrice)} (Mulai ${h.effectiveFrom})`,
        });
      }
    } else if (activeSubTab === 'metode_pembayaran') {
      const r = row.raw as MasterPaymentMethodRecord;
      fields.push(
        { label: 'Kanal Pembayaran', value: r.channelType },
        { label: 'Akun Kas / Bank Tertaut', value: r.cashAccount },
        { label: 'Catatan', value: r.notes || '-' },
      );
    } else if (activeSubTab === 'status_pembayaran') {
      const r = row.raw as { description: string };
      fields.push(
        { label: 'Kode Sistem', value: row.code },
        { label: 'Nama Status', value: row.name },
        { label: 'Keterangan', value: r.description },
        { label: 'Kebijakan Sistem', value: 'Terkunci otomatis oleh mesin akuntansi' },
      );
    } else if (activeSubTab === 'daftar_aset') {
      const { asset, dep } = row.raw as { asset: AssetRecord; dep: ReturnType<typeof computeAssetDepreciationAndBookValue> };
      fields.push(
        { label: 'Kategori & Lokasi', value: `${asset.category} · ${asset.location}` },
        { label: 'Tanggal & Nilai Perolehan', value: `${asset.acquisitionDate} · ${formatIdr(asset.acquisitionCost)}` },
        { label: 'Masa Manfaat & Residu', value: `${asset.usefulLifeMonths} bln · Residu ${formatIdr(asset.residualValue)}` },
        { label: 'Penyusutan / Bulan', value: formatIdr(dep.monthlyDep) },
        { label: 'Akumulasi Penyusutan', value: `${formatIdr(dep.accumulatedDep)} (${dep.elapsedMonths} bln)` },
        { label: 'Nilai Buku Bersih', value: formatIdr(dep.bookValue) },
      );
    } else if (activeSubTab === 'data_pemilik') {
      const o = row.raw as MasterOwnerRecord;
      fields.push(
        { label: 'Email & Telepon', value: `${o.email || '-'} · ${o.phone || '-'}` },
        { label: 'Porsi Kepemilikan', value: formatPct(o.ownershipPct) },
        { label: 'Modal Disepakati', value: formatIdr(o.agreedCapital) },
        { label: 'Modal Disetor Aktual', value: formatIdr(o.actualCapital) },
      );
      for (const h of o.ownershipHistory || []) {
        history.push({
          date: h.changedAt.slice(0, 10),
          by: h.changedBy,
          summary: `Porsi ${h.previousPct}% → ${h.newPct}% · Modal ${formatIdr(h.previousCapital)} → ${formatIdr(h.newCapital)}`,
        });
      }
    } else if (activeSubTab === 'investor') {
      const inv = row.raw as InvestorRecord;
      fields.push(
        { label: 'Email & Telepon', value: `${inv.email || '-'} · ${inv.phone || '-'}` },
        { label: 'Modal Disetor', value: formatIdr(inv.capitalInvested) },
        { label: 'Porsi & Bobot Bagi Hasil', value: `${formatPct(inv.ownershipPct)} · Bobot ${inv.allocationWeight}x` },
        { label: 'Ketentuan Khusus', value: inv.specialTerms || '-' },
      );
      for (const h of inv.parameterHistory || []) {
        history.push({
          date: h.changedAt.slice(0, 10),
          by: h.changedBy,
          summary: `Porsi ${h.ownershipPct}% · Bobot ${h.allocationWeight}x · Modal ${formatIdr(h.capitalInvested)}`,
        });
      }
      for (const c of inv.capitalHistory || []) {
        history.push({ date: c.date, by: 'Setoran Modal', summary: `${formatIdr(c.amount)} — ${c.note}` });
      }
    } else if (activeSubTab === 'siklus_produksi') {
      const { cycle, metrics } = row.raw as { cycle: MasterCycleRecord; metrics: ReturnType<typeof computeCycleMetrics> };
      refLookup = cycle.cycleCode;
      fields.push(
        { label: 'Kumbung & Periode', value: `${cycle.kumbung} · ${cycle.startDate || '-'} s/d ${cycle.endDate || 'Aktif'}` },
        { label: 'Baglog Awal / Aktif', value: `${cycle.initialBaglogs.toLocaleString('id-ID')} / ${cycle.activeBaglogs.toLocaleString('id-ID')}` },
        { label: 'Realisasi Panen / Target', value: `${formatKg(metrics.harvestKg)} / ${formatKg(cycle.targetHarvestKg)}` },
        { label: 'Produktivitas', value: `${metrics.productivityKgPerBaglog.toFixed(3)} kg / baglog` },
        { label: 'Biaya OPEX Terkait', value: formatIdr(metrics.opexCost) },
      );
    } else if (activeSubTab === 'data_pekerja') {
      const emp = row.raw as EmployeeRecord;
      fields.push(
        { label: 'Jabatan & Sistem Upah', value: `${emp.roleTitle} (${emp.wageSystem || 'daily'})` },
        { label: 'Upah Harian / Rate per Kg', value: `${formatIdr(emp.dailyWage)} / hari · ${formatIdr(emp.perKgRate)} / kg` },
        { label: 'Telepon & Tanggal Masuk', value: `${emp.phone || '-'} · ${emp.joinedAt || '-'}` },
      );
      for (const h of emp.wageHistory || []) {
        history.push({
          date: h.changedAt.slice(0, 10),
          by: h.changedBy,
          summary: `Upah harian ${formatIdr(h.dailyWage)}, per-kg ${formatIdr(h.perKgRate)} (Berlaku ${h.effectiveFrom})`,
        });
      }
    } else if (activeSubTab === 'data_pelanggan') {
      const { customer, bal } = row.raw as { customer: CustomerRecord; bal: ReturnType<typeof computeCustomerReceivableBalance> };
      fields.push(
        { label: 'Tipe & Segmen', value: `${customer.customerType || 'retail'} · ${customer.segment}` },
        { label: 'Kontak & Alamat', value: `${customer.phone || '-'} · ${customer.address || '-'}` },
        { label: 'Limit Kredit & Termin', value: `${formatIdr(customer.creditLimit || 0)} · ${customer.paymentTermDays || 0} hari` },
        { label: 'Total Penjualan & Piutang Aktif', value: `${formatIdr(bal.totalSalesValue)} · Piutang ${formatIdr(bal.openReceivable)}` },
      );
    } else if (activeSubTab === 'data_vendor') {
      const { supplier, bal } = row.raw as { supplier: SupplierRecord; bal: ReturnType<typeof computeVendorPayableBalance> };
      fields.push(
        { label: 'Tipe & Kategori', value: `${supplier.vendorType || '-'} · ${supplier.category || '-'}` },
        { label: 'Kontak & Rekening', value: `${supplier.contact || '-'} · ${supplier.bankInfo || '-'}` },
        { label: 'Total Pengadaan & Utang Aktif', value: `${formatIdr(bal.totalSpend)} · Utang ${formatIdr(bal.openPayable)}` },
      );
    }

    const refType = refTypeMap[activeSubTab];
    const refCount = countMasterEntityReferences(refType, row.id, refLookup, {
      transactions,
      sales,
      production,
      payroll,
      purchaseOrders,
      profitSharing,
    });

    return {
      row,
      refType,
      refLookup,
      refCount,
      fields,
      history,
    };
  }, [activeDetailNormalizedRow, activeSubTab, transactions, sales, production, payroll, purchaseOrders, profitSharing]);

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    const refCount = countMasterEntityReferences(deleteTarget.refType, deleteTarget.id, deleteTarget.refLookup, {
      transactions,
      sales,
      production,
      payroll,
      purchaseOrders,
      profitSharing,
    });
    // For non-jenis_transaksi master entities, preserve strict conflict dialog before soft deactivation
    if (activeSubTab !== 'jenis_transaksi' && refCount > 0) {
      throw new CrudDependencyConflictError(
        `"${deleteTarget.name}" masih dirujuk oleh ${refCount} catatan transaksi/operasional. Penghapusan permanen ditolak agar histori laporan keuangan tetap valid — gunakan tombol Nonaktifkan Data.`,
        canEdit && deleteTarget.row.active,
      );
    }

    const toastId = showLoading(
      activeSubTab === 'jenis_transaksi' && refCount > 0
        ? 'Mengarsipkan jenis transaksi (transaksi historis tetap aman)...'
        : STANDARD_TOAST_MESSAGES.loading,
    );
    try {
      const result = await callMasterApi('delete', {
        entityType: activeSubTab,
        docId: deleteTarget.id,
      });
      haptic('success');
      if (detailRowId === deleteTarget.id) {
        setDetailRowId(null);
        setDetailEditMode(false);
      }
      setDeleteTarget(null);
      resolveToast(
        toastId,
        result.message ||
          (result.archived
            ? `"${deleteTarget.name}" diarsipkan dengan aman (histori transaksi tetap terjaga).`
            : `"${deleteTarget.name}" berhasil dihapus.`),
        'success',
      );
      await onRefresh();
    } catch (err) {
      haptic('error');
      const msg = err instanceof Error ? err.message : STANDARD_TOAST_MESSAGES.error;
      resolveToast(toastId, msg, 'error');
      if (activeSubTab !== 'jenis_transaksi' && (msg.toLowerCase().includes('dirujuk') || msg.toLowerCase().includes('referensi'))) {
        throw new CrudDependencyConflictError(msg, canEdit && deleteTarget.row.active);
      }
      throw err;
    }
  };

  const handleSavePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEditPolicy || savingPolicy) return;
    setSavingPolicy(true);
    const toastId = showLoading(STANDARD_TOAST_MESSAGES.loading);
    try {
      await callMasterApi('profit-sharing-policy', {
        policy: sanitizeFirestorePayload(policyForm as unknown as Record<string, unknown>),
      });
      haptic('success');
      setPolicyModalOpen(false);
      resolveToast(toastId, 'Kebijakan Profit Sharing disimpan.', 'success');
      await onRefresh();
    } catch (err) {
      resolveToast(toastId, err instanceof Error ? err.message : STANDARD_TOAST_MESSAGES.error, 'error');
    } finally {
      setSavingPolicy(false);
    }
  };

  // Summary metrics per domain
  const totalOwnerPct = useMemo(
    () => owners.filter((o) => o.active).reduce((s, o) => s + Number(o.ownershipPct || 0), 0),
    [owners],
  );
  const totalInvestorPct = useMemo(
    () => investors.filter((i) => i.status === 'active').reduce((s, i) => s + Number(i.ownershipPct || 0), 0),
    [investors],
  );
  const assetSummary = useMemo(() => {
    return assets.reduce(
      (acc, a) => {
        const d = computeAssetDepreciationAndBookValue(a);
        acc.cost += Number(a.acquisitionCost || 0);
        acc.dep += d.accumulatedDep;
        acc.book += d.bookValue;
        return acc;
      },
      { cost: 0, dep: 0, book: 0 },
    );
  }, [assets]);

  const hasUnsavedForm = JSON.stringify(formState) !== initialFormSnapshot;
  const hasUnsavedDetailEdit = JSON.stringify(formState) !== detailInitialSnapshot;

  const renderDomainFormFields = () => (
    <>
      {activeSubTab === 'jenis_transaksi' && (
        <>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block font-medium mb-1">Kode Unik *</label>
              <input required value={String(formState.code || '')} onChange={(e) => setFormState((s) => ({ ...s, code: e.target.value.toUpperCase().replace(/\s+/g, '') }))} placeholder="Mis. UTG, KSB, OPX" className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
            </div>
            <div>
              <label className="block font-medium mb-1">Nama Jenis Transaksi *</label>
              <input required value={String(formState.name || '')} onChange={(e) => setFormState((s) => ({ ...s, name: e.target.value }))} placeholder="Mis. Pengeluaran OPEX" className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
            </div>
          </div>
          <div>
            <label className="block font-medium mb-1">Penjelasan Singkat *</label>
            <input required value={String(formState.description || '')} onChange={(e) => setFormState((s) => ({ ...s, description: e.target.value }))} placeholder="Mis. Biaya operasional (baglog, upah, perawatan)" className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block font-medium mb-1">Klasifikasi Fungsional</label>
              <SearchableDropdown
                value={String(formState.group || 'OPEX')}
                onChange={(val) => setFormState((s) => ({ ...s, group: val }))}
                options={TX_TYPE_GROUP_OPTIONS.map((g) => ({ value: g, label: g }))}
              />
            </div>
            <div>
              <label className="block font-medium mb-1">Jenis Posting Sistem</label>
              <SearchableDropdown
                value={String(formState.kind || 'opex')}
                onChange={(val) => setFormState((s) => ({ ...s, kind: val }))}
                options={ALL_TX_KINDS.map((k) => ({ value: k.value, label: k.label }))}
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block font-medium mb-1">Kode &amp; Nama Akun Debit</label>
              <div className="flex gap-1.5">
                <input value={String(formState.debitAccountCode || '')} onChange={(e) => setFormState((s) => ({ ...s, debitAccountCode: e.target.value }))} placeholder="5201" className="w-20 px-2 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
                <input value={String(formState.debitAccountName || '')} onChange={(e) => setFormState((s) => ({ ...s, debitAccountName: e.target.value }))} placeholder="Nama akun debit" className="flex-1 px-2.5 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
              </div>
            </div>
            <div>
              <label className="block font-medium mb-1">Kode &amp; Nama Akun Kredit</label>
              <div className="flex gap-1.5">
                <input value={String(formState.creditAccountCode || '')} onChange={(e) => setFormState((s) => ({ ...s, creditAccountCode: e.target.value }))} placeholder="1101" className="w-20 px-2 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
                <input value={String(formState.creditAccountName || '')} onChange={(e) => setFormState((s) => ({ ...s, creditAccountName: e.target.value }))} placeholder="Nama akun kredit" className="flex-1 px-2.5 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
              </div>
            </div>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-1">
            {[
              ['affectsCash', 'Mempengaruhi Kas'],
              ['affectsPnl', 'Masuk Laba Rugi'],
              ['affectsAsset', 'Mempengaruhi Aset'],
              ['affectsLiability', 'Mempengaruhi Utang'],
              ['affectsEquity', 'Mempengaruhi Modal'],
              ['requiresDescription', 'Wajib Deskripsi'],
              ['requiresParty', 'Wajib Pihak Terkait'],
              ['active', 'Status Aktif'],
            ].map(([k, lbl]) => (
              <label key={k} className="inline-flex items-center gap-2">
                <input type="checkbox" checked={Boolean(formState[k])} onChange={(e) => setFormState((s) => ({ ...s, [k]: e.target.checked }))} />
                <span>{lbl}</span>
              </label>
            ))}
          </div>
        </>
      )}

      {activeSubTab === 'kategori' && (
        <>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block font-medium mb-1">Kode Kategori *</label>
              <input required value={String(formState.code || '')} onChange={(e) => setFormState((s) => ({ ...s, code: e.target.value.toUpperCase() }))} placeholder="CAT-10" className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
            </div>
            <div>
              <label className="block font-medium mb-1">Nama Kategori *</label>
              <input required value={String(formState.name || '')} onChange={(e) => setFormState((s) => ({ ...s, name: e.target.value }))} placeholder="Mis. Listrik & Air Kumbung" className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block font-medium mb-1">Induk Kategori</label>
              <input value={String(formState.parentCategory || '')} onChange={(e) => setFormState((s) => ({ ...s, parentCategory: e.target.value }))} placeholder="Operasional / Pendapatan / CAPEX" className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
            </div>
            <div>
              <label className="block font-medium mb-1">Berlaku Untuk Jenis</label>
              <SearchableDropdown
                value={String(formState.applicableKind || 'expense')}
                onChange={(val) => setFormState((s) => ({ ...s, applicableKind: val }))}
                options={ALL_TX_KINDS.map((k) => ({ value: k.value, label: k.label }))}
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block font-medium mb-1">Kode Akun COA</label>
              <input value={String(formState.accountCode || '')} onChange={(e) => setFormState((s) => ({ ...s, accountCode: e.target.value }))} placeholder="5201" className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
            </div>
            <div>
              <label className="block font-medium mb-1">Nama Akun COA</label>
              <input value={String(formState.accountName || '')} onChange={(e) => setFormState((s) => ({ ...s, accountName: e.target.value }))} placeholder="Beban Operasional" className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
            </div>
          </div>
        </>
      )}

      {activeSubTab === 'harga_penjualan' && (
        <>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block font-medium mb-1">Kode Skema *</label>
              <input required value={String(formState.code || '')} onChange={(e) => setFormState((s) => ({ ...s, code: e.target.value.toUpperCase() }))} placeholder="SCH-RET-A" className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
            </div>
            <div>
              <label className="block font-medium mb-1">Jenis Penjualan *</label>
              <input required value={String(formState.salesType || '')} onChange={(e) => setFormState((s) => ({ ...s, salesType: e.target.value }))} placeholder="Penjualan Reguler / Grosir / Konsinyasi" className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2.5">
            <div className="col-span-2">
              <label className="block font-medium mb-1">Nama Produk *</label>
              <input required value={String(formState.productName || '')} onChange={(e) => setFormState((s) => ({ ...s, productName: e.target.value }))} placeholder="Jamur Tiram Putih Grade A" className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
            </div>
            <div>
              <label className="block font-medium mb-1">Satuan *</label>
              <input required value={String(formState.unit || 'kg')} onChange={(e) => setFormState((s) => ({ ...s, unit: e.target.value }))} placeholder="kg" className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="block font-medium mb-1">Harga Standar *</label>
              <input type="number" min="0" required value={String(formState.standardPrice || '')} onChange={(e) => setFormState((s) => ({ ...s, standardPrice: e.target.value }))} className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
            </div>
            <div>
              <label className="block font-medium mb-1">Harga Min</label>
              <input type="number" min="0" value={String(formState.minPrice || '')} onChange={(e) => setFormState((s) => ({ ...s, minPrice: e.target.value }))} className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
            </div>
            <div>
              <label className="block font-medium mb-1">Harga Maks</label>
              <input type="number" min="0" value={String(formState.maxPrice || '')} onChange={(e) => setFormState((s) => ({ ...s, maxPrice: e.target.value }))} className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block font-medium mb-1">Berlaku Dari</label>
              <input type="date" value={String(formState.effectiveFrom || '')} onChange={(e) => setFormState((s) => ({ ...s, effectiveFrom: e.target.value }))} className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
            </div>
            <div>
              <label className="block font-medium mb-1">Berlaku Sampai (Opsional)</label>
              <input type="date" value={String(formState.effectiveTo || '')} onChange={(e) => setFormState((s) => ({ ...s, effectiveTo: e.target.value }))} className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
            </div>
          </div>
        </>
      )}

      {activeSubTab === 'metode_pembayaran' && (
        <>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block font-medium mb-1">Kode *</label>
              <input required value={String(formState.code || '')} onChange={(e) => setFormState((s) => ({ ...s, code: e.target.value.toUpperCase() }))} placeholder="BCA-VA" className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
            </div>
            <div>
              <label className="block font-medium mb-1">Nama Metode *</label>
              <input required value={String(formState.name || '')} onChange={(e) => setFormState((s) => ({ ...s, name: e.target.value }))} placeholder="Transfer BCA Usaha" className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block font-medium mb-1">Kanal Pembayaran</label>
              <SearchableDropdown
                value={String(formState.channelType || 'Transfer Bank')}
                onChange={(val) => setFormState((s) => ({ ...s, channelType: val }))}
                options={['Tunai', 'Transfer Bank', 'QRIS', 'E-Wallet', 'Digital', 'Kredit / Tempo', 'Lainnya'].map((ch) => ({ value: ch, label: ch }))}
              />
            </div>
            <div>
              <label className="block font-medium mb-1">Akun Kas / Bank Tertaut *</label>
              <input required value={String(formState.cashAccount || '')} onChange={(e) => setFormState((s) => ({ ...s, cashAccount: e.target.value }))} placeholder="Bank Usaha / Kas Operasional" className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
            </div>
          </div>
          <div>
            <label className="block font-medium mb-1">Catatan</label>
            <input value={String(formState.notes || '')} onChange={(e) => setFormState((s) => ({ ...s, notes: e.target.value }))} placeholder="Keterangan tambahan" className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
          </div>
        </>
      )}

      {activeSubTab === 'daftar_aset' && (
        <>
          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="block font-medium mb-1">Kode Aset</label>
              <input value={String(formState.assetCode || '')} onChange={(e) => setFormState((s) => ({ ...s, assetCode: e.target.value.toUpperCase() }))} className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
            </div>
            <div className="col-span-2">
              <label className="block font-medium mb-1">Nama Aset *</label>
              <input required value={String(formState.name || '')} onChange={(e) => setFormState((s) => ({ ...s, name: e.target.value }))} placeholder="Mis. Mesin Boiler Sterilisasi" className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block font-medium mb-1">Kategori Aset</label>
              <input value={String(formState.category || '')} onChange={(e) => setFormState((s) => ({ ...s, category: e.target.value }))} placeholder="Bangunan / Mesin / IoT" className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
            </div>
            <div>
              <label className="block font-medium mb-1">Lokasi Penempatan</label>
              <input value={String(formState.location || '')} onChange={(e) => setFormState((s) => ({ ...s, location: e.target.value }))} placeholder="Kumbung 1" className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="block font-medium mb-1">Tgl Perolehan</label>
              <input type="date" value={String(formState.acquisitionDate || '')} onChange={(e) => setFormState((s) => ({ ...s, acquisitionDate: e.target.value }))} className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
            </div>
            <div>
              <label className="block font-medium mb-1">Nilai Perolehan *</label>
              <input type="number" min="1" required value={String(formState.acquisitionCost || '')} onChange={(e) => setFormState((s) => ({ ...s, acquisitionCost: e.target.value }))} className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
            </div>
            <div>
              <label className="block font-medium mb-1">Umur (Bulan) *</label>
              <input type="number" min="1" required value={String(formState.usefulLifeMonths || '60')} onChange={(e) => setFormState((s) => ({ ...s, usefulLifeMonths: e.target.value }))} className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="block font-medium mb-1">Nilai Residu</label>
              <input type="number" min="0" value={String(formState.residualValue || '0')} onChange={(e) => setFormState((s) => ({ ...s, residualValue: e.target.value }))} className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
            </div>
            <div>
              <label className="block font-medium mb-1">Kondisi</label>
              <SearchableDropdown
                value={String(formState.condition || 'good')}
                onChange={(val) => setFormState((s) => ({ ...s, condition: val }))}
                options={[
                  { value: 'excellent', label: 'Sangat Baik' },
                  { value: 'good', label: 'Baik' },
                  { value: 'needs_maintenance', label: 'Perlu Perawatan' },
                  { value: 'damaged', label: 'Rusak' },
                ]}
              />
            </div>
            <div>
              <label className="block font-medium mb-1">Status</label>
              <SearchableDropdown
                value={String(formState.status || 'active')}
                onChange={(val) => setFormState((s) => ({ ...s, status: val }))}
                options={[
                  { value: 'active', label: 'Aktif' },
                  { value: 'maintenance', label: 'Maintenance' },
                  { value: 'disposed', label: 'Dihapusbukukan' },
                  { value: 'sold', label: 'Terjual' },
                ]}
              />
            </div>
          </div>
          {Number(formState.acquisitionCost || 0) > 0 && Number(formState.usefulLifeMonths || 0) > 0 && (
            <div className="p-2.5 rounded-xl bg-[#EAF2EC] dark:bg-[#142B21] text-[#0C3B2E] dark:text-[#86C390] flex justify-between font-mono">
              <span>Estimasi Penyusutan Garis Lurus / Bulan:</span>
              <strong>
                {formatIdr(
                  Math.max(0, Number(formState.acquisitionCost || 0) - Number(formState.residualValue || 0)) /
                    Math.max(1, Number(formState.usefulLifeMonths || 1)),
                )}
              </strong>
            </div>
          )}
        </>
      )}

      {activeSubTab === 'data_pemilik' && (
        <>
          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="block font-medium mb-1">Kode Pemilik</label>
              <input value={String(formState.ownerCode || '')} onChange={(e) => setFormState((s) => ({ ...s, ownerCode: e.target.value.toUpperCase() }))} className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
            </div>
            <div className="col-span-2">
              <label className="block font-medium mb-1">Nama Lengkap *</label>
              <input required value={String(formState.fullName || '')} onChange={(e) => setFormState((s) => ({ ...s, fullName: e.target.value }))} className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block font-medium mb-1">Email</label>
              <input type="email" value={String(formState.email || '')} onChange={(e) => setFormState((s) => ({ ...s, email: e.target.value }))} className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
            </div>
            <div>
              <label className="block font-medium mb-1">No. HP / WhatsApp</label>
              <input value={String(formState.phone || '')} onChange={(e) => setFormState((s) => ({ ...s, phone: e.target.value }))} className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="block font-medium mb-1">Porsi (%)</label>
              <input type="number" step="0.1" min="0" max="100" value={String(formState.ownershipPct || '0')} onChange={(e) => setFormState((s) => ({ ...s, ownershipPct: e.target.value }))} className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
            </div>
            <div>
              <label className="block font-medium mb-1">Modal Disepakati</label>
              <input type="number" min="0" value={String(formState.agreedCapital || '0')} onChange={(e) => setFormState((s) => ({ ...s, agreedCapital: e.target.value }))} className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
            </div>
            <div>
              <label className="block font-medium mb-1">Modal Disetor</label>
              <input type="number" min="0" value={String(formState.actualCapital || '0')} onChange={(e) => setFormState((s) => ({ ...s, actualCapital: e.target.value }))} className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
            </div>
          </div>
        </>
      )}

      {activeSubTab === 'investor' && (
        <>
          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="block font-medium mb-1">Kode Investor</label>
              <input value={String(formState.investorCode || '')} onChange={(e) => setFormState((s) => ({ ...s, investorCode: e.target.value.toUpperCase() }))} className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
            </div>
            <div className="col-span-2">
              <label className="block font-medium mb-1">Nama Investor *</label>
              <input required value={String(formState.name || '')} onChange={(e) => setFormState((s) => ({ ...s, name: e.target.value }))} className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block font-medium mb-1">Email Akun</label>
              <input type="email" value={String(formState.email || '')} onChange={(e) => setFormState((s) => ({ ...s, email: e.target.value }))} className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
            </div>
            <div>
              <label className="block font-medium mb-1">Telepon</label>
              <input value={String(formState.phone || '')} onChange={(e) => setFormState((s) => ({ ...s, phone: e.target.value }))} className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="block font-medium mb-1">Modal Disetor *</label>
              <input type="number" min="0" required value={String(formState.capitalInvested || '0')} onChange={(e) => setFormState((s) => ({ ...s, capitalInvested: e.target.value }))} className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
            </div>
            <div>
              <label className="block font-medium mb-1">Porsi (%)</label>
              <input type="number" step="0.1" min="0" max="100" value={String(formState.ownershipPct || '0')} onChange={(e) => setFormState((s) => ({ ...s, ownershipPct: e.target.value }))} className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
            </div>
            <div>
              <label className="block font-medium mb-1">Bobot Bagi Hasil</label>
              <input type="number" step="0.1" min="0" value={String(formState.allocationWeight || '1')} onChange={(e) => setFormState((s) => ({ ...s, allocationWeight: e.target.value }))} className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
            </div>
          </div>
          <div>
            <label className="block font-medium mb-1">Ketentuan Khusus</label>
            <input value={String(formState.specialTerms || '')} onChange={(e) => setFormState((s) => ({ ...s, specialTerms: e.target.value }))} placeholder="Mis. Bagi hasil bulanan setelah cadangan CAPEX" className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
          </div>
        </>
      )}

      {activeSubTab === 'siklus_produksi' && (
        <>
          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="block font-medium mb-1">Kode Siklus *</label>
              <input required value={String(formState.cycleCode || '')} onChange={(e) => setFormState((s) => ({ ...s, cycleCode: e.target.value.toUpperCase() }))} className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
            </div>
            <div className="col-span-2">
              <label className="block font-medium mb-1">Nama Siklus *</label>
              <input required value={String(formState.name || '')} onChange={(e) => setFormState((s) => ({ ...s, name: e.target.value }))} placeholder="Siklus Kumbung 1 Periode Q1" className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="block font-medium mb-1">Kumbung</label>
              <input value={String(formState.kumbung || 'Kumbung 1')} onChange={(e) => setFormState((s) => ({ ...s, kumbung: e.target.value }))} className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
            </div>
            <div>
              <label className="block font-medium mb-1">Tanggal Mulai</label>
              <input type="date" value={String(formState.startDate || '')} onChange={(e) => setFormState((s) => ({ ...s, startDate: e.target.value }))} className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
            </div>
            <div>
              <label className="block font-medium mb-1">Status Siklus</label>
              <SearchableDropdown
                value={String(formState.status || 'Berjalan')}
                onChange={(val) => setFormState((s) => ({ ...s, status: val }))}
                options={['Persiapan', 'Berjalan', 'Panen', 'Selesai', 'Dibatalkan'].map((st) => ({ value: st, label: st }))}
              />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="block font-medium mb-1">Baglog Awal</label>
              <input type="number" min="0" value={String(formState.initialBaglogs || '0')} onChange={(e) => setFormState((s) => ({ ...s, initialBaglogs: e.target.value }))} className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
            </div>
            <div>
              <label className="block font-medium mb-1">Baglog Aktif</label>
              <input type="number" min="0" value={String(formState.activeBaglogs || '0')} onChange={(e) => setFormState((s) => ({ ...s, activeBaglogs: e.target.value }))} className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
            </div>
            <div>
              <label className="block font-medium mb-1">Target Panen (kg)</label>
              <input type="number" min="0" value={String(formState.targetHarvestKg || '0')} onChange={(e) => setFormState((s) => ({ ...s, targetHarvestKg: e.target.value }))} className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
            </div>
          </div>
        </>
      )}

      {activeSubTab === 'data_pekerja' && (
        <>
          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="block font-medium mb-1">Kode Pekerja</label>
              <input value={String(formState.employeeCode || '')} onChange={(e) => setFormState((s) => ({ ...s, employeeCode: e.target.value.toUpperCase() }))} className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
            </div>
            <div className="col-span-2">
              <label className="block font-medium mb-1">Nama Pekerja *</label>
              <input required value={String(formState.name || '')} onChange={(e) => setFormState((s) => ({ ...s, name: e.target.value }))} className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block font-medium mb-1">Jabatan / Tugas *</label>
              <input required value={String(formState.roleTitle || '')} onChange={(e) => setFormState((s) => ({ ...s, roleTitle: e.target.value }))} className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
            </div>
            <div>
              <label className="block font-medium mb-1">Sistem Upah</label>
              <SearchableDropdown
                value={String(formState.wageSystem || 'daily')}
                onChange={(val) => setFormState((s) => ({ ...s, wageSystem: val }))}
                options={[
                  { value: 'daily', label: 'Harian' },
                  { value: 'per_kg', label: 'Per Kg Panen' },
                  { value: 'hybrid', label: 'Hybrid (Harian + Bonus Kg)' },
                ]}
              />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="block font-medium mb-1">Upah Harian</label>
              <input type="number" min="0" value={String(formState.dailyWage || '0')} onChange={(e) => setFormState((s) => ({ ...s, dailyWage: e.target.value }))} className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
            </div>
            <div>
              <label className="block font-medium mb-1">Rate / Kg</label>
              <input type="number" min="0" value={String(formState.perKgRate || '0')} onChange={(e) => setFormState((s) => ({ ...s, perKgRate: e.target.value }))} className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
            </div>
            <div>
              <label className="block font-medium mb-1">Berlaku Dari</label>
              <input type="date" value={String(formState.effectiveFrom || '')} onChange={(e) => setFormState((s) => ({ ...s, effectiveFrom: e.target.value }))} className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block font-medium mb-1">No. Telepon</label>
              <input value={String(formState.phone || '')} onChange={(e) => setFormState((s) => ({ ...s, phone: e.target.value }))} className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
            </div>
            <div>
              <label className="block font-medium mb-1">Alamat</label>
              <input value={String(formState.address || '')} onChange={(e) => setFormState((s) => ({ ...s, address: e.target.value }))} className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
            </div>
          </div>
        </>
      )}

      {activeSubTab === 'data_pelanggan' && (
        <>
          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="block font-medium mb-1">Kode Pelanggan</label>
              <input value={String(formState.customerCode || '')} onChange={(e) => setFormState((s) => ({ ...s, customerCode: e.target.value.toUpperCase() }))} className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
            </div>
            <div className="col-span-2">
              <label className="block font-medium mb-1">Nama Pelanggan *</label>
              <input required value={String(formState.name || '')} onChange={(e) => setFormState((s) => ({ ...s, name: e.target.value }))} className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="block font-medium mb-1">Tipe</label>
              <SearchableDropdown
                value={String(formState.customerType || 'retail')}
                onChange={(val) => setFormState((s) => ({ ...s, customerType: val }))}
                options={[
                  { value: 'retail', label: 'Retail' },
                  { value: 'grosir', label: 'Grosir / Agen' },
                  { value: 'restoran', label: 'Restoran / Horeca' },
                  { value: 'koperasi', label: 'Koperasi / Mitra' },
                  { value: 'lainnya', label: 'Lainnya' },
                ]}
              />
            </div>
            <div>
              <label className="block font-medium mb-1">Telepon / WA</label>
              <input value={String(formState.phone || '')} onChange={(e) => setFormState((s) => ({ ...s, phone: e.target.value }))} className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
            </div>
            <div>
              <label className="block font-medium mb-1">Email</label>
              <input type="email" value={String(formState.email || '')} onChange={(e) => setFormState((s) => ({ ...s, email: e.target.value }))} className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="block font-medium mb-1">Limit Kredit (IDR)</label>
              <input type="number" min="0" value={String(formState.creditLimit || '0')} onChange={(e) => setFormState((s) => ({ ...s, creditLimit: e.target.value }))} className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
            </div>
            <div>
              <label className="block font-medium mb-1">Termin (Hari)</label>
              <input type="number" min="0" value={String(formState.paymentTermDays || '0')} onChange={(e) => setFormState((s) => ({ ...s, paymentTermDays: e.target.value }))} className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
            </div>
            <div>
              <label className="block font-medium mb-1">NPWP (Opsional)</label>
              <input value={String(formState.npwp || '')} onChange={(e) => setFormState((s) => ({ ...s, npwp: e.target.value }))} className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
            </div>
          </div>
          <div>
            <label className="block font-medium mb-1">Alamat</label>
            <input value={String(formState.address || '')} onChange={(e) => setFormState((s) => ({ ...s, address: e.target.value }))} className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
          </div>
        </>
      )}

      {activeSubTab === 'data_vendor' && (
        <>
          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="block font-medium mb-1">Kode Vendor</label>
              <input value={String(formState.supplierCode || '')} onChange={(e) => setFormState((s) => ({ ...s, supplierCode: e.target.value.toUpperCase() }))} className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
            </div>
            <div className="col-span-2">
              <label className="block font-medium mb-1">Nama Vendor *</label>
              <input required value={String(formState.name || '')} onChange={(e) => setFormState((s) => ({ ...s, name: e.target.value }))} className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="block font-medium mb-1">Jenis Vendor</label>
              <SearchableDropdown
                value={String(formState.vendorType || 'baglog')}
                onChange={(val) => setFormState((s) => ({ ...s, vendorType: val }))}
                options={[
                  { value: 'baglog', label: 'Pemasok Baglog' },
                  { value: 'bahan_baku', label: 'Bahan Baku' },
                  { value: 'peralatan', label: 'Peralatan & Mesin' },
                  { value: 'jasa', label: 'Jasa / Logistik' },
                  { value: 'lainnya', label: 'Lainnya' },
                ]}
              />
            </div>
            <div>
              <label className="block font-medium mb-1">Kategori</label>
              <input value={String(formState.category || '')} onChange={(e) => setFormState((s) => ({ ...s, category: e.target.value }))} placeholder="Baglog & Bibit" className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
            </div>
            <div>
              <label className="block font-medium mb-1">Kontak / HP</label>
              <input value={String(formState.contact || '')} onChange={(e) => setFormState((s) => ({ ...s, contact: e.target.value }))} className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block font-medium mb-1">Informasi Bank</label>
              <input value={String(formState.bankInfo || '')} onChange={(e) => setFormState((s) => ({ ...s, bankInfo: e.target.value }))} placeholder="BCA 1234567 a.n. Vendor" className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
            </div>
            <div>
              <label className="block font-medium mb-1">Termin Kredit (Hari)</label>
              <input type="number" min="0" value={String(formState.paymentTermDays || '0')} onChange={(e) => setFormState((s) => ({ ...s, paymentTermDays: e.target.value }))} className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
            </div>
          </div>
          <div>
            <label className="block font-medium mb-1">Alamat</label>
            <input value={String(formState.address || '')} onChange={(e) => setFormState((s) => ({ ...s, address: e.target.value }))} className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
          </div>
        </>
      )}
    </>
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-[#0C3B2E] dark:text-[#EAF3ED]">{meta.title}</h2>
          <p className="text-xs text-[#5B6D62] dark:text-[#96AEA0] mt-0.5">{meta.subtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {activeSubTab === 'investor' && canEditPolicy && (
            <MotionButton
              type="button"
              onClick={() => setPolicyModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full border border-[#D4DFD7] dark:border-[#244435] bg-white dark:bg-[#0D1E17] text-xs font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]"
            >
              <Settings2 className="w-3.5 h-3.5 text-[#BB8A52]" />
              Kebijakan Profit Sharing
            </MotionButton>
          )}
          {meta.addLabel && canEdit && (
            <MotionButton
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#0C3B2E] text-white text-xs font-semibold hover:bg-[#145240]"
            >
              <Plus className="w-3.5 h-3.5" />
              {meta.addLabel}
            </MotionButton>
          )}
        </div>
      </div>

      {/* Domain Contextual Summary Strips */}
      {activeSubTab === 'status_pembayaran' && (
        <div className="p-3.5 rounded-xl border border-[#D4DFD7] dark:border-[#244435] bg-[#FAFBF9] dark:bg-[#0B1913] text-xs flex items-start gap-2.5 text-[#44544A] dark:text-[#96AEA0]">
          <Lock className="w-4 h-4 text-[#BB8A52] shrink-0 mt-0.5" />
          <div>
            <strong>Status Pembayaran Standar Sistem:</strong> Keenam status di bawah ini dikelola otomatis oleh mesin akuntansi saat pencatatan transaksi, jatuh tempo, pelunasan sebagian, dan reversal. Data ini dikunci agar laporan piutang/utang tetap akurat.
          </div>
        </div>
      )}

      {activeSubTab === 'daftar_aset' && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <KpiMetric
            label="Total Unit Aset"
            value={String(assets.length)}
            layoutId="kpi-md-asset-count"
            onClick={() =>
              setDrilldown({
                id: 'md-asset-count',
                layoutId: 'kpi-md-asset-count',
                title: 'Total Unit Aset Tetap (CAPEX)',
                subtitle: 'Inventaris aset tetap terdaftar pada tenant',
                heroValue: `${assets.length} Unit`,
                periodLabel: 'Master Aset Aktif',
                breakdown: [
                  { label: 'Total Unit Aset', value: `${assets.length} unit` },
                  { label: 'Total Nilai Perolehan', value: formatIdr(assetSummary.cost) },
                  { label: 'Total Nilai Buku Bersih', value: formatIdr(assetSummary.book), isTotal: true },
                ],
                rows: assets.map((a) => {
                  const d = computeAssetDepreciationAndBookValue(a);
                  return {
                    id: a.id,
                    date: a.acquisitionDate,
                    ref: a.assetCode || a.id.slice(-5).toUpperCase(),
                    title: `${a.name} (${a.category})`,
                    subtitle: `Lokasi: ${a.location} · NBV ${formatIdr(d.bookValue)}`,
                    badge: a.condition,
                    amount: a.acquisitionCost,
                    amountLabel: formatIdr(a.acquisitionCost),
                  };
                }),
              })
            }
          />
          <KpiMetric
            label="Total Nilai Perolehan"
            value={formatIdr(assetSummary.cost)}
            layoutId="kpi-md-asset-cost"
            onClick={() =>
              setDrilldown({
                id: 'md-asset-cost',
                layoutId: 'kpi-md-asset-cost',
                title: 'Total Nilai Perolehan Aset CAPEX',
                subtitle: 'Akumulasi harga perolehan seluruh aset tetap',
                heroValue: formatIdr(assetSummary.cost),
                periodLabel: 'Akumulasi Perolehan',
                formulaNote: 'Total Nilai Perolehan = Σ acquisitionCost seluruh aset tetap.',
                breakdown: [
                  { label: 'Total Nilai Perolehan', value: formatIdr(assetSummary.cost) },
                  { label: 'Akumulasi Penyusutan', value: `-${formatIdr(assetSummary.dep)}` },
                  { label: 'Nilai Buku Bersih', value: formatIdr(assetSummary.book), isTotal: true },
                ],
                rows: assets.map((a) => ({
                  id: a.id,
                  date: a.acquisitionDate,
                  ref: a.assetCode || a.id.slice(-5).toUpperCase(),
                  title: a.name,
                  subtitle: `${a.category} · ${a.usefulLifeMonths} bulan`,
                  badge: a.status || 'active',
                  amount: a.acquisitionCost,
                  amountLabel: formatIdr(a.acquisitionCost),
                })),
              })
            }
          />
          <KpiMetric
            label="Akumulasi Penyusutan"
            value={formatIdr(assetSummary.dep)}
            tone="warning"
            layoutId="kpi-md-asset-dep"
            onClick={() =>
              setDrilldown({
                id: 'md-asset-dep',
                layoutId: 'kpi-md-asset-dep',
                title: 'Akumulasi Penyusutan Aset Tetap',
                subtitle: 'Metode garis lurus berdasarkan umur ekonomis dan nilai residu',
                heroValue: formatIdr(assetSummary.dep),
                periodLabel: 'Akumulasi Berjalan',
                formulaNote: 'Penyusutan Bulanan = (Nilai Perolehan - Nilai Residu) ÷ Umur Ekonomis (bulan).',
                breakdown: [
                  { label: 'Nilai Perolehan Bruto', value: formatIdr(assetSummary.cost) },
                  { label: 'Akumulasi Penyusutan', value: formatIdr(assetSummary.dep) },
                  { label: 'Nilai Buku Bersih Tersisa', value: formatIdr(assetSummary.book), isTotal: true },
                ],
                rows: assets.map((a) => {
                  const d = computeAssetDepreciationAndBookValue(a);
                  return {
                    id: a.id,
                    date: a.acquisitionDate,
                    ref: a.assetCode || a.id.slice(-5).toUpperCase(),
                    title: a.name,
                    subtitle: `${d.elapsedMonths}/${a.usefulLifeMonths} bln · ${formatIdr(d.monthlyDep)}/bln`,
                    badge: a.condition,
                    amount: d.accumulatedDep,
                    amountLabel: formatIdr(d.accumulatedDep),
                  };
                }),
              })
            }
          />
          <KpiMetric
            label="Total Nilai Buku Bersih"
            value={formatIdr(assetSummary.book)}
            tone="positive"
            layoutId="kpi-md-asset-book"
            onClick={() =>
              setDrilldown({
                id: 'md-asset-book',
                layoutId: 'kpi-md-asset-book',
                title: 'Total Nilai Buku Bersih Aset (Net Book Value)',
                subtitle: 'Nilai aset tersisa setelah dikurangi akumulasi penyusutan',
                heroValue: formatIdr(assetSummary.book),
                periodLabel: 'Posisi Nilai Buku Kini',
                formulaNote: 'Nilai Buku = Nilai Perolehan - Akumulasi Penyusutan (batas bawah = nilai residu).',
                breakdown: [
                  { label: 'Total Nilai Perolehan', value: formatIdr(assetSummary.cost) },
                  { label: 'Akumulasi Penyusutan', value: `-${formatIdr(assetSummary.dep)}` },
                  { label: 'Total Nilai Buku Bersih', value: formatIdr(assetSummary.book), isTotal: true },
                ],
                rows: assets.map((a) => {
                  const d = computeAssetDepreciationAndBookValue(a);
                  return {
                    id: a.id,
                    date: a.acquisitionDate,
                    ref: a.assetCode || a.id.slice(-5).toUpperCase(),
                    title: a.name,
                    subtitle: `Perolehan ${formatIdr(a.acquisitionCost)} · Susut ${formatIdr(d.accumulatedDep)}`,
                    badge: a.location,
                    amount: d.bookValue,
                    amountLabel: formatIdr(d.bookValue),
                  };
                }),
              })
            }
          />
        </div>
      )}

      {activeSubTab === 'data_pemilik' && (
        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <KpiMetric
              label="Total Porsi Kepemilikan Aktif"
              value={formatPct(totalOwnerPct)}
              tone={totalOwnerPct > 100 ? 'danger' : totalOwnerPct === 100 ? 'positive' : 'neutral'}
              layoutId="kpi-md-owner-pct"
              onClick={() =>
                setDrilldown({
                  id: 'md-owner-pct',
                  layoutId: 'kpi-md-owner-pct',
                  title: 'Total Porsi Kepemilikan Pemilik Aktif',
                  subtitle: 'Akumulasi persentase kepemilikan pemilik perusahaan aktif',
                  heroValue: formatPct(totalOwnerPct),
                  periodLabel: `${owners.filter((o) => o.active).length} Pemilik Aktif`,
                  breakdown: [
                    ...owners.map((o) => ({
                      label: `${o.fullName} (${o.active ? 'Aktif' : 'Nonaktif'})`,
                      value: formatPct(o.ownershipPct),
                    })),
                    { label: 'Total Porsi Aktif', value: formatPct(totalOwnerPct), isTotal: true },
                  ],
                  rows: owners.map((o) => ({
                    id: o.id,
                    date: o.joinedAt || todayIso(),
                    ref: o.ownerCode,
                    title: o.fullName,
                    subtitle: `Disepakati: ${formatIdr(o.agreedCapital)} · Aktual: ${formatIdr(o.actualCapital)}`,
                    badge: o.active ? 'Aktif' : 'Nonaktif',
                    amount: o.ownershipPct,
                    amountLabel: formatPct(o.ownershipPct),
                  })),
                })
              }
            />
            <KpiMetric
              label="Total Modal Disepakati"
              value={formatIdr(owners.reduce((s, o) => s + Number(o.agreedCapital || 0), 0))}
              layoutId="kpi-md-owner-agreed"
              onClick={() => {
                const agreed = owners.reduce((s, o) => s + Number(o.agreedCapital || 0), 0);
                const actual = owners.reduce((s, o) => s + Number(o.actualCapital || 0), 0);
                setDrilldown({
                  id: 'md-owner-agreed',
                  layoutId: 'kpi-md-owner-agreed',
                  title: 'Total Modal Disepakati Pemilik',
                  subtitle: 'Perbandingan komitmen modal awal dengan realisasi setoran',
                  heroValue: formatIdr(agreed),
                  periodLabel: `${owners.length} Pemilik Terdaftar`,
                  breakdown: [
                    { label: 'Modal Disepakati', value: formatIdr(agreed) },
                    { label: 'Modal Disetor Aktual', value: formatIdr(actual) },
                    { label: 'Sisa Komitmen Belum Disetor', value: formatIdr(Math.max(0, agreed - actual)), isTotal: true },
                  ],
                  rows: owners.map((o) => ({
                    id: o.id,
                    date: o.joinedAt || todayIso(),
                    ref: o.ownerCode,
                    title: `${o.fullName} (${formatPct(o.ownershipPct)})`,
                    subtitle: `Aktual: ${formatIdr(o.actualCapital)}`,
                    badge: o.active ? 'Aktif' : 'Nonaktif',
                    amount: o.agreedCapital,
                    amountLabel: formatIdr(o.agreedCapital),
                  })),
                });
              }}
            />
            <KpiMetric
              label="Total Modal Disetor Aktual"
              value={formatIdr(owners.reduce((s, o) => s + Number(o.actualCapital || 0), 0))}
              tone="positive"
              layoutId="kpi-md-owner-actual"
              onClick={() => {
                const actual = owners.reduce((s, o) => s + Number(o.actualCapital || 0), 0);
                setDrilldown({
                  id: 'md-owner-actual',
                  layoutId: 'kpi-md-owner-actual',
                  title: 'Total Modal Disetor Aktual Pemilik',
                  subtitle: 'Realisasi modal masuk dari seluruh pemilik terdaftar',
                  heroValue: formatIdr(actual),
                  periodLabel: `${owners.length} Pemilik`,
                  breakdown: [
                    ...owners.map((o) => ({
                      label: `${o.fullName} (${formatPct(o.ownershipPct)})`,
                      value: formatIdr(o.actualCapital),
                    })),
                    { label: 'Total Modal Disetor Aktual', value: formatIdr(actual), isTotal: true },
                  ],
                  rows: owners.map((o) => ({
                    id: o.id,
                    date: o.joinedAt || todayIso(),
                    ref: o.ownerCode,
                    title: o.fullName,
                    subtitle: o.email || o.phone || '-',
                    badge: formatPct(o.ownershipPct),
                    amount: o.actualCapital,
                    amountLabel: formatIdr(o.actualCapital),
                  })),
                });
              }}
            />
          </div>
          {totalOwnerPct > 100 && (
            <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              Total porsi kepemilikan pemilik aktif ({formatPct(totalOwnerPct)}) melebihi 100%. Sesuaikan persentase agar pembagian akurat.
            </div>
          )}
        </div>
      )}

      {activeSubTab === 'investor' && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <KpiMetric
              label="Total Porsi Investor Aktif"
              value={formatPct(totalInvestorPct)}
              tone={totalInvestorPct > 100 ? 'danger' : 'positive'}
              layoutId="kpi-md-inv-pct"
              onClick={() =>
                setDrilldown({
                  id: 'md-inv-pct',
                  layoutId: 'kpi-md-inv-pct',
                  title: 'Total Porsi Kepemilikan Investor Aktif',
                  subtitle: 'Akumulasi persentase kepemilikan seluruh investor berstatus aktif',
                  heroValue: formatPct(totalInvestorPct),
                  periodLabel: `${investors.filter((i) => i.status === 'active').length} Investor Aktif`,
                  breakdown: [
                    ...investors.map((i) => ({
                      label: `${i.name} (${i.status})`,
                      value: formatPct(i.ownershipPct),
                    })),
                    { label: 'Total Porsi Aktif', value: formatPct(totalInvestorPct), isTotal: true },
                  ],
                  rows: investors.map((i) => ({
                    id: i.id,
                    date: i.joinedAt || todayIso(),
                    ref: i.investorCode || i.id.slice(-5).toUpperCase(),
                    title: i.name,
                    subtitle: `Modal: ${formatIdr(i.capitalInvested)} · Bobot ${i.allocationWeight}x`,
                    badge: i.status,
                    amount: i.ownershipPct,
                    amountLabel: formatPct(i.ownershipPct),
                  })),
                })
              }
            />
            <KpiMetric
              label="Total Modal Investor"
              value={formatIdr(investors.filter((i) => i.status === 'active').reduce((s, i) => s + Number(i.capitalInvested || 0), 0))}
              tone="positive"
              layoutId="kpi-md-inv-cap"
              onClick={() => {
                const activeInvs = investors.filter((i) => i.status === 'active');
                const totalCap = activeInvs.reduce((s, i) => s + Number(i.capitalInvested || 0), 0);
                setDrilldown({
                  id: 'md-inv-cap',
                  layoutId: 'kpi-md-inv-cap',
                  title: 'Total Modal Investor Aktif',
                  subtitle: 'Akumulasi modal disetor dari seluruh investor aktif',
                  heroValue: formatIdr(totalCap),
                  periodLabel: `${activeInvs.length} Investor Aktif`,
                  breakdown: [
                    ...activeInvs.map((i) => ({
                      label: `${i.name} (${formatPct(i.ownershipPct)})`,
                      value: formatIdr(i.capitalInvested),
                    })),
                    { label: 'Total Modal Investor Aktif', value: formatIdr(totalCap), isTotal: true },
                  ],
                  rows: activeInvs.map((i) => ({
                    id: i.id,
                    date: i.joinedAt || todayIso(),
                    ref: i.investorCode || i.id.slice(-5).toUpperCase(),
                    title: i.name,
                    subtitle: i.email || i.specialTerms || '-',
                    badge: `${i.allocationWeight}x`,
                    amount: i.capitalInvested,
                    amountLabel: formatIdr(i.capitalInvested),
                  })),
                });
              }}
            />
            <KpiMetric
              label="Laba Ditahan Kebijakan"
              value={formatPct(currentPolicy.retainedEarningsPct)}
              layoutId="kpi-md-inv-retained"
              onClick={() =>
                setDrilldown({
                  id: 'md-inv-retained',
                  layoutId: 'kpi-md-inv-retained',
                  title: 'Kebijakan Laba Ditahan (Retained Earnings)',
                  subtitle: 'Persentase laba yang ditahan untuk ekspansi sebelum dibagikan ke investor',
                  heroValue: formatPct(currentPolicy.retainedEarningsPct),
                  periodLabel: `Berlaku sejak ${currentPolicy.effectiveFrom}`,
                  breakdown: [
                    { label: 'Basis Perhitungan', value: currentPolicy.basis },
                    { label: 'Laba Ditahan', value: formatPct(currentPolicy.retainedEarningsPct) },
                    { label: 'Zakat Usaha 2,5%', value: currentPolicy.zakatEnabled ? 'Aktif' : 'Nonaktif' },
                    { label: 'Mode CAPEX Recovery', value: currentPolicy.capexRecoveryMode, isTotal: true },
                  ],
                  rows: profitSharing.map((ps) => ({
                    id: ps.id,
                    date: ps.periodEnd,
                    ref: ps.cycleName,
                    title: `Siklus ${ps.cycleName}`,
                    subtitle: `Laba Ditahan ${ps.retainedEarningsPct}% = ${formatIdr(ps.retainedEarningsAmount)}`,
                    badge: ps.status,
                    amount: ps.distributableProfit,
                    amountLabel: formatIdr(ps.distributableProfit),
                  })),
                  ctaLabel: canEditPolicy ? 'Ubah Kebijakan' : undefined,
                  onCtaClick: canEditPolicy ? () => setPolicyModalOpen(true) : undefined,
                })
              }
            />
            <KpiMetric
              label="Periode Distribusi"
              value={currentPolicy.distributionPeriod}
              meta={`Zakat: ${currentPolicy.zakatEnabled ? 'Aktif (2.5%)' : 'Nonaktif'}`}
              layoutId="kpi-md-inv-period"
              onClick={() =>
                setDrilldown({
                  id: 'md-inv-period',
                  layoutId: 'kpi-md-inv-period',
                  title: 'Kebijakan Periode & Mekanisme Distribusi',
                  subtitle: 'Jadwal dan otorisasi persetujuan pembagian hasil tenant',
                  heroValue: currentPolicy.distributionPeriod,
                  periodLabel: `Efektif ${currentPolicy.effectiveFrom}`,
                  breakdown: [
                    { label: 'Periode Distribusi', value: currentPolicy.distributionPeriod },
                    { label: 'Mekanisme Approval', value: currentPolicy.approvalMechanism },
                    { label: 'Zakat Usaha 2,5%', value: currentPolicy.zakatEnabled ? 'Aktif' : 'Nonaktif' },
                    { label: 'Laba Ditahan Default', value: formatPct(currentPolicy.retainedEarningsPct), isTotal: true },
                  ],
                  rows: profitSharing.map((ps) => ({
                    id: ps.id,
                    date: ps.periodEnd,
                    ref: ps.cycleName,
                    title: ps.cycleName,
                    subtitle: `${ps.periodStart} s/d ${ps.periodEnd}`,
                    badge: ps.status,
                    amount: ps.distributableProfit,
                    amountLabel: formatIdr(ps.distributableProfit),
                  })),
                  ctaLabel: canEditPolicy ? 'Atur Kebijakan Profit Sharing' : undefined,
                  onCtaClick: canEditPolicy ? () => setPolicyModalOpen(true) : undefined,
                })
              }
            />
          </div>
          {totalInvestorPct > 100 && (
            <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              Total persentase investor aktif ({formatPct(totalInvestorPct)}) melebihi 100%.
            </div>
          )}
        </div>
      )}

      <PanelCard title={`Tabel ${meta.title}`} subtitle="Perubahan master data otomatis memperbarui opsi input baru tanpa mengubah arsip historis">
        <div className="space-y-4">
          <AdvancedTableToolbar
            searchQuery={searchQuery}
            onSearchChange={(q) => {
              setSearchQuery(q);
              setPage(1);
            }}
            searchPlaceholder="Cari kode atau nama..."
            sortValue={sortValue}
            onSortChange={(s) => {
              setSortValue(s);
              setPage(1);
            }}
            sortOptions={MASTER_SORT_OPTIONS}
            filters={[
              {
                id: 'status',
                label: 'Status',
                value: statusFilter,
                onChange: (val) => {
                  setStatusFilter(val);
                  setPage(1);
                },
                allLabel: 'Semua Status',
                options: [
                  { value: 'active', label: 'Aktif' },
                  { value: 'inactive', label: 'Nonaktif' },
                ],
              },
              ...(extraFilterConfig ? [extraFilterConfig] : []),
            ]}
            onResetFilters={() => {
              setSearchQuery('');
              setSortValue('default');
              setStatusFilter('all');
              setExtraFilter('all');
              setPage(1);
            }}
            totalCount={normalizedRows.length}
            filteredCount={filteredRows.length}
            entityLabel={meta.entityLabel}
          />

          {pagedRows.length === 0 ? (
            <EmptyState
              title={`Belum Ada ${meta.entityLabel}`}
              description="Ubah kata kunci/filter atau tambahkan data master baru."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-[#EBF0EC] dark:border-[#183025] text-[#5B6D62]">
                    <th className="py-2 pr-3">Kode</th>
                    <th className="py-2 pr-3">Nama / Deskripsi</th>
                    <th className="py-2 pr-3">Klasifikasi &amp; Detail</th>
                    <th className="py-2 pr-3 text-right">Nilai / Metrik</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EBF0EC] dark:divide-[#183025]">
                  {pagedRows.map((row) => {
                    let detailLine = row.categoryOrGroup;
                    let metricText = row.numericValue > 0 ? formatIdr(row.numericValue) : '-';
                    let subMetricText = '';

                    if (activeSubTab === 'jenis_transaksi') {
                      const r = row.raw as MasterTxTypeRecord;
                      detailLine = `${r.group} · D:${r.debitAccountCode} / K:${r.creditAccountCode}`;
                      metricText = r.affectsPnl
                        ? 'Masuk L/R'
                        : r.kind === 'capex'
                          ? 'CAPEX / Aset'
                          : r.affectsEquity
                            ? 'Modal / Ekuitas'
                            : r.kind === 'adjustment'
                              ? 'Rekonsiliasi'
                              : 'Neraca / Kas';
                    } else if (activeSubTab === 'kategori') {
                      const r = row.raw as MasterCategoryRecord;
                      detailLine = `${r.parentCategory} · COA ${r.accountCode}`;
                      metricText = r.applicableKinds.join(', ');
                    } else if (activeSubTab === 'harga_penjualan') {
                      const r = row.raw as MasterSaleSchemeRecord;
                      detailLine = `${r.salesType} · Satuan ${r.unit}`;
                      metricText = formatIdr(r.standardPrice);
                      subMetricText = `Berlaku ${r.effectiveFrom || '-'}`;
                    } else if (activeSubTab === 'metode_pembayaran') {
                      const r = row.raw as MasterPaymentMethodRecord;
                      detailLine = `${r.channelType} · Akun ${r.cashAccount}`;
                      metricText = r.cashAccount;
                    } else if (activeSubTab === 'status_pembayaran') {
                      const r = row.raw as { description: string };
                      detailLine = r.description;
                      metricText = 'Sistem Terkunci';
                    } else if (activeSubTab === 'daftar_aset') {
                      const { asset, dep } = row.raw as {
                        asset: AssetRecord;
                        dep: ReturnType<typeof computeAssetDepreciationAndBookValue>;
                      };
                      detailLine = `${asset.category} · ${asset.location} (${asset.usefulLifeMonths} bln)`;
                      metricText = formatIdr(dep.bookValue);
                      subMetricText = `Dep: ${formatIdr(dep.monthlyDep)}/bln`;
                    } else if (activeSubTab === 'data_pemilik') {
                      const o = row.raw as MasterOwnerRecord;
                      detailLine = `${formatPct(o.ownershipPct)} · ${o.email || o.phone || 'Pemilik'}`;
                      metricText = formatIdr(o.actualCapital);
                      subMetricText = `Disepakati: ${formatIdr(o.agreedCapital)}`;
                    } else if (activeSubTab === 'investor') {
                      const inv = row.raw as InvestorRecord;
                      detailLine = `Porsi ${formatPct(inv.ownershipPct)} · Bobot ${inv.allocationWeight}x`;
                      metricText = formatIdr(inv.capitalInvested);
                      subMetricText = inv.email || '';
                    } else if (activeSubTab === 'siklus_produksi') {
                      const { cycle, metrics } = row.raw as {
                        cycle: MasterCycleRecord;
                        metrics: ReturnType<typeof computeCycleMetrics>;
                      };
                      detailLine = `${cycle.kumbung} · ${cycle.activeBaglogs.toLocaleString('id-ID')} baglog (${cycle.status})`;
                      metricText = formatKg(metrics.harvestKg);
                      subMetricText = `OPEX: ${formatIdr(metrics.opexCost)}`;
                    } else if (activeSubTab === 'data_pekerja') {
                      const emp = row.raw as EmployeeRecord;
                      detailLine = `${emp.roleTitle} · Skema ${emp.wageSystem || 'daily'}`;
                      metricText = emp.wageSystem === 'per_kg' ? `${formatIdr(emp.perKgRate)}/kg` : `${formatIdr(emp.dailyWage)}/hr`;
                      subMetricText = emp.phone || '';
                    } else if (activeSubTab === 'data_pelanggan') {
                      const { customer, bal } = row.raw as {
                        customer: CustomerRecord;
                        bal: ReturnType<typeof computeCustomerReceivableBalance>;
                      };
                      detailLine = `${customer.customerType || 'retail'} · ${customer.phone || '-'}`;
                      metricText = bal.openReceivable > 0 ? `Piutang ${formatIdr(bal.openReceivable)}` : formatIdr(bal.totalSalesValue);
                      subMetricText = `${bal.txCount} transaksi`;
                    } else if (activeSubTab === 'data_vendor') {
                      const { supplier, bal } = row.raw as {
                        supplier: SupplierRecord;
                        bal: ReturnType<typeof computeVendorPayableBalance>;
                      };
                      detailLine = `${supplier.category || supplier.vendorType || 'Vendor'} · ${supplier.contact || '-'}`;
                      metricText = bal.openPayable > 0 ? `Utang ${formatIdr(bal.openPayable)}` : formatIdr(bal.totalSpend);
                      subMetricText = `${bal.txCount} transaksi`;
                    }

                    return (
                      <tr
                        key={row.id}
                        onClick={() => openDetail(row)}
                        className="cursor-pointer hover:bg-[#F4F7F5] dark:hover:bg-[#12261D] transition-colors"
                      >
                        <td className="py-2.5 pr-3 font-mono font-semibold text-[#0C3B2E] dark:text-[#86C390]">
                          {row.code}
                        </td>
                        <td className="py-2.5 pr-3">
                          <div className="font-semibold text-[#111C17] dark:text-[#EDF3EF]">{row.name}</div>
                          {activeSubTab === 'jenis_transaksi' && (row.raw as MasterTxTypeRecord).description && (
                            <div className="text-[11px] text-[#5B6D62] dark:text-[#96AEA0] mt-0.5">
                              {(row.raw as MasterTxTypeRecord).description}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 pr-3 text-[#5B6D62] dark:text-[#96AEA0] max-w-xs truncate">
                          {detailLine}
                        </td>
                        <td className="py-2.5 pr-3 text-right font-mono tabular-nums">
                          <div className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">{metricText}</div>
                          {subMetricText && <div className="text-[10.5px] text-[#5B6D62]">{subMetricText}</div>}
                        </td>
                        <td className="py-2.5 pr-3">
                          <span className={`font-mono text-[11px] font-semibold ${row.active ? 'text-[#16794B] dark:text-[#7FD19C]' : 'text-[#A66A28] dark:text-[#E5B070]'}`}>
                            {row.active ? 'AKTIF' : 'NONAKTIF'}
                          </span>
                        </td>
                        <td className="py-2.5 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openDetail(row);
                            }}
                            title="Buka Detail & Tindakan Data"
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-[#D4DFD7] dark:border-[#244435] bg-white/80 dark:bg-[#0D1E17] text-[#0C3B2E] dark:text-[#86C390] font-semibold hover:bg-[#EAF2EC] dark:hover:bg-[#162F23] transition-colors"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            Detail
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {totalPages > 1 && (
            <div className="flex items-center justify-between pt-2 border-t border-[#EBF0EC] dark:border-[#183025] text-xs">
              <span>Halaman {page} dari {totalPages}</span>
              <div className="flex gap-2">
                <button type="button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="px-3.5 py-1.5 rounded-full border border-[#D4DFD7] dark:border-[#244435] disabled:opacity-40">
                  Prev
                </button>
                <button type="button" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)} className="px-3.5 py-1.5 rounded-full border border-[#D4DFD7] dark:border-[#244435] disabled:opacity-40">
                  Next
                </button>
              </div>
            </div>
          )}
        </div>
      </PanelCard>

      {/* Add Master Data Modal */}
      <MotionModal
        open={formModalOpen}
        onClose={() => setFormModalOpen(false)}
        hasUnsavedChanges={hasUnsavedForm}
        title={meta.addLabel || `Tambah ${meta.title}`}
        subtitle="Validasi duplikasi & integritas referensial dijalankan di server"
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={(e) => void handleSaveForm(e, 'create')} className="space-y-3 text-xs">
          {renderDomainFormFields()}

          <div className="flex justify-end gap-2 pt-3 border-t border-[#EBF0EC] dark:border-[#183025]">
            <button type="button" onClick={() => setFormModalOpen(false)} className="px-4 py-2 rounded-full border border-[#D4DFD7] dark:border-[#244435]">
              Batal
            </button>
            <MotionButton type="submit" motionState={submitting ? 'loading' : 'idle'} loadingLabel="Menyimpan..." className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#0C3B2E] text-white font-semibold">
              <CheckCircle2 className="w-3.5 h-3.5" />
              Simpan Data
            </MotionButton>
          </div>
        </form>
      </MotionModal>

      {/* Unified DetailPopup with View + In-Place Edit + Status Toggle + Delete */}
      <DetailPopup
        open={Boolean(detailMeta)}
        onClose={() => {
          setDetailEditMode(false);
          setEditingId(null);
          setDetailRowId(null);
        }}
        title={detailMeta?.row.name || 'Detail Master Data'}
        code={detailMeta?.row.code}
        active={Boolean(detailMeta?.row.active)}
        fields={detailMeta?.fields || []}
        referenceCount={detailMeta?.refCount}
        history={detailMeta?.history || []}
        editMode={detailEditMode}
        canEdit={canEdit}
        canToggle={canEdit}
        canDelete={canDelete && Boolean(detailMeta && (activeSubTab === 'jenis_transaksi' || !detailMeta.row.isSystemDefault))}
        deleteLabel="Hapus"
        hasChanges={hasUnsavedDetailEdit}
        saving={submitting}
        onEnterEdit={() => {
          if (!detailMeta || !canEdit) return;
          const init = buildEditFormState(detailMeta.row);
          setEditingId(detailMeta.row.id);
          setFormState(init);
          setDetailInitialSnapshot(JSON.stringify(init));
          setDetailEditMode(true);
        }}
        onCancelEdit={() => {
          setDetailEditMode(false);
          setEditingId(null);
        }}
        onSaveEdit={(e) => handleSaveForm(e, 'detail_edit')}
        onRequestToggleStatus={() => {
          if (!detailMeta || !canEdit) return;
          setStatusToggleTarget(detailMeta.row);
        }}
        onRequestDelete={() => {
          if (!detailMeta || !canDelete) return;
          if (activeSubTab !== 'jenis_transaksi' && detailMeta.row.isSystemDefault) return;
          setDeleteTarget({
            id: detailMeta.row.id,
            name: detailMeta.row.name,
            refType: detailMeta.refType,
            refLookup: detailMeta.refLookup,
            isInDb: !detailMeta.row.isSystemDefault,
            row: detailMeta.row,
          });
        }}
        editForm={renderDomainFormFields()}
      />

      {/* Profit Sharing Policy Modal (Investor tab) */}
      <MotionModal
        open={policyModalOpen}
        onClose={() => setPolicyModalOpen(false)}
        title="Kebijakan Profit Sharing Perusahaan"
        subtitle="Perubahan parameter hanya berlaku untuk siklus baru; siklus yang sudah disahkan tetap terkunci"
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={handleSavePolicy} className="space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block font-medium mb-1">Basis Perhitungan</label>
              <SearchableDropdown
                value={policyForm.basis}
                onChange={(val) => setPolicyForm((p) => ({ ...p, basis: val as MasterProfitSharingPolicyRecord['basis'] }))}
                options={[
                  { value: 'net_profit_after_depreciation', label: 'Laba Bersih Setelah Penyusutan' },
                  { value: 'gross_profit', label: 'Laba Kotor' },
                  { value: 'cash_surplus', label: 'Surplus Kas Bersih' },
                ]}
              />
            </div>
            <div>
              <label className="block font-medium mb-1">Periode Pembagian</label>
              <SearchableDropdown
                value={policyForm.distributionPeriod}
                onChange={(val) => setPolicyForm((p) => ({ ...p, distributionPeriod: val as MasterProfitSharingPolicyRecord['distributionPeriod'] }))}
                options={['Bulanan', 'Per Siklus', 'Triwulan', 'Tahunan'].map((d) => ({ value: d, label: d }))}
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="block font-medium mb-1">Laba Ditahan (%)</label>
              <input
                type="number"
                min="0"
                max="100"
                value={policyForm.retainedEarningsPct}
                onChange={(e) => setPolicyForm((p) => ({ ...p, retainedEarningsPct: Number(e.target.value) }))}
                className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono"
              />
            </div>
            <div>
              <label className="block font-medium mb-1">Pemulihan CAPEX</label>
              <SearchableDropdown
                value={policyForm.capexRecoveryMode}
                onChange={(val) => setPolicyForm((p) => ({ ...p, capexRecoveryMode: val as MasterProfitSharingPolicyRecord['capexRecoveryMode'] }))}
                options={[
                  { value: 'none', label: 'Tidak Ada' },
                  { value: 'fixed_amount', label: 'Nominal Tetap' },
                  { value: 'percentage', label: 'Persentase (%)' },
                ]}
              />
            </div>
            <div>
              <label className="block font-medium mb-1">Nilai CAPEX Recovery</label>
              <input
                type="number"
                min="0"
                value={policyForm.capexRecoveryValue}
                onChange={(e) => setPolicyForm((p) => ({ ...p, capexRecoveryValue: Number(e.target.value) }))}
                className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block font-medium mb-1">Tanggal Berlaku</label>
              <input
                type="date"
                value={policyForm.effectiveFrom}
                onChange={(e) => setPolicyForm((p) => ({ ...p, effectiveFrom: e.target.value }))}
                className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono"
              />
            </div>
            <div>
              <label className="block font-medium mb-1">Mekanisme Approval</label>
              <SearchableDropdown
                value={policyForm.approvalMechanism}
                onChange={(val) => setPolicyForm((p) => ({ ...p, approvalMechanism: val as MasterProfitSharingPolicyRecord['approvalMechanism'] }))}
                options={[
                  { value: 'Tenant Admin + Finance', label: 'Tenant Admin + Finance' },
                  { value: 'Tenant Super Admin Only', label: 'Tenant Super Admin Only' },
                  { value: 'Semua Pemilik', label: 'Semua Pemilik' },
                ]}
              />
            </div>
          </div>

          <label className="inline-flex items-center gap-2 pt-1">
            <input
              type="checkbox"
              checked={policyForm.zakatEnabled}
              onChange={(e) => setPolicyForm((p) => ({ ...p, zakatEnabled: e.target.checked }))}
            />
            <span>Potong Zakat Usaha 2.5% secara otomatis sebelum distribusi dividen</span>
          </label>

          <div className="flex justify-end gap-2 pt-2 border-t border-[#EBF0EC] dark:border-[#183025]">
            <button type="button" onClick={() => setPolicyModalOpen(false)} className="px-4 py-2 rounded-full border border-[#D4DFD7] dark:border-[#244435]">
              Batal
            </button>
            <MotionButton type="submit" motionState={savingPolicy ? 'loading' : 'idle'} className="px-4 py-2 rounded-full bg-[#0C3B2E] text-white font-semibold">
              Simpan Kebijakan
            </MotionButton>
          </div>
        </form>
      </MotionModal>

      {/* Status Confirmation Modal triggered from DetailPopup */}
      <StatusConfirmationModal
        open={Boolean(statusToggleTarget)}
        isCurrentlyActive={Boolean(statusToggleTarget?.active)}
        itemLabel={statusToggleTarget ? `${statusToggleTarget.name} (${statusToggleTarget.code})` : undefined}
        onCancel={() => setStatusToggleTarget(null)}
        onConfirm={async () => {
          if (!statusToggleTarget) return;
          await handleToggleActive(statusToggleTarget);
        }}
      />

      {/* Delete Confirmation Modal with Referential Integrity & Safe Archival */}
      <DeleteConfirmationModal
        open={Boolean(deleteTarget)}
        title={activeSubTab === 'jenis_transaksi' ? 'Konfirmasi Hapus Jenis Transaksi' : 'Konfirmasi Hapus Data'}
        message={
          activeSubTab === 'jenis_transaksi'
            ? 'Apakah Anda yakin ingin menghapus jenis transaksi berikut?'
            : 'Apakah Anda yakin ingin menghapus data ini?'
        }
        itemLabel={deleteTarget?.name}
        itemCode={deleteTarget?.row.code}
        confirmLabel="Ya, Hapus"
        infoNote={
          activeSubTab === 'jenis_transaksi' && deleteTarget
            ? (() => {
                const refs = countMasterEntityReferences(deleteTarget.refType, deleteTarget.id, deleteTarget.refLookup, {
                  transactions,
                  sales,
                  production,
                  payroll,
                  purchaseOrders,
                  profitSharing,
                });
                return refs > 0
                  ? `Jenis transaksi ini telah digunakan pada ${refs} transaksi historis. Sistem akan melakukan arsip aman (Soft Delete): transaksi & jurnal lama tetap utuh, namun jenis ini tidak akan muncul lagi pada input transaksi baru. Tindakan dicatat ke Activity Log.`
                  : 'Jenis transaksi ini belum pernah digunakan pada transaksi. Penghapusan akan menyembunyikan/menghapusnya dari daftar aktif dan dicatat ke Activity Log.';
              })()
            : undefined
        }
        onCancel={() => setDeleteTarget(null)}
        onConfirmDelete={handleConfirmDelete}
        onConfirmSoftDeactivate={
          activeSubTab !== 'jenis_transaksi' && canEdit && deleteTarget?.row.active
            ? async () => {
                if (!deleteTarget) return;
                await handleToggleActive(deleteTarget.row);
              }
            : undefined
        }
      />

      <KpiDrilldownModal data={drilldown} onClose={() => setDrilldown(null)} />
    </div>
  );
}
