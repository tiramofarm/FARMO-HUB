import React, { useEffect, useMemo, useState } from 'react';
import ExcelJS from 'exceljs';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  ArrowDownUp,
  CheckCircle2,
  CreditCard,
  DatabaseZap,
  Edit2,
  Eye,
  FileSpreadsheet,
  FileText,
  Plus,
  RotateCcw,
  Save,
  Trash2,
} from 'lucide-react';
import type { AkuntansiSubId } from '../../config/navigation';
import { auth } from '../../firebase';
import {
  extractAccountingSettings,
  inferTransactionKind,
  inferTransactionTypeCode,
  isCashInTx,
  isOpexTx,
  isReceivableOriginTx,
  isRevenueTx,
  isTransactionPosted,
  resolveTxTypeDisplay,
} from '../../lib/accountingConfig';
import {
  extractMasterCycles,
  extractMasterPaymentMethods,
  extractMasterPaymentStatuses,
  extractMasterTxTypes,
} from '../../lib/masterDataEngine';
import {
  computeMonthlyDepreciation,
  computeReceivablesAndPayables,
  computeTrialBalance,
  type FinancialSummary,
} from '../../lib/financialEngine';
import { formatIdr, todayIso } from '../../lib/formatters';
import { useMotionSettings } from '../../context/MotionContext';
import { STANDARD_TOAST_MESSAGES, useToast } from '../../context/ToastContext';
import { deleteCrudRecord, saveCrudRecord } from '../../services/crudService';
import { createTenantDoc, updateTenantDoc } from '../../services/tenantDataService';
import type { CrudFieldRule } from '../../services/validationService';
import { SearchableDropdown } from '../shared/SearchableDropdown';
import type {
  AccountingSettingsConfig,
  AssetRecord,
  BaglogBatch,
  CustomerRecord,
  EmployeeRecord,
  FinancialPeriod,
  InventoryItem,
  InvestorRecord,
  JournalEntry,
  MasterItem,
  OpexBudget,
  PayrollRecord,
  SaleRecord,
  SupplierRecord,
  TenantRole,
  TransactionRecord,
} from '../../types/farmo';
import { EmptyState, KpiMetric, PanelCard, StatusText } from '../ui/Primitives';
import { MotionButton, MotionModal } from '../motion/MotionPrimitives';
import { AdvancedTableToolbar, type SortOption } from '../common/AdvancedTableToolbar';
import { KpiDrilldownModal, type KpiDetailRow, type KpiDrilldownData } from '../dashboard/KpiDrilldownModal';
import { TableToolbar, DEFAULT_SORT_OPTIONS } from '../shared/TableToolbar';
import { DataTable, type DataTableColumn } from '../shared/DataTable';
import { UniversalFormModal } from '../shared/UniversalFormModal';
import { DeleteConfirmationModal } from '../shared/DeleteConfirmationModal';
import { StructuredTransactionForm } from './StructuredTransactionForm';

interface Props {
  tenantId: string;
  tenantName: string;
  uid: string;
  userEmail: string;
  userDisplayName: string;
  role: TenantRole;
  activeSubTab: AkuntansiSubId;
  onSubTabChange: (sub: AkuntansiSubId) => void;
  summary: FinancialSummary;
  transactions: TransactionRecord[];
  journals: JournalEntry[];
  budgets: OpexBudget[];
  assets: AssetRecord[];
  periods: FinancialPeriod[];
  masterItems: MasterItem[];
  baglogs?: BaglogBatch[];
  inventory: InventoryItem[];
  employees: EmployeeRecord[];
  customers: CustomerRecord[];
  suppliers: SupplierRecord[];
  investors: InvestorRecord[];
  sales: SaleRecord[];
  payroll: PayrollRecord[];
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

const AKUNTANSI_TABS: Array<{ id: AkuntansiSubId; label: string; controlOnly?: boolean; writeOnly?: boolean }> = [
  { id: 'ringkasan', label: 'Ringkasan' },
  { id: 'input_transaksi', label: 'Input Transaksi', writeOnly: true },
  { id: 'daftar_transaksi', label: 'Daftar Transaksi' },
  { id: 'jurnal_umum', label: 'Jurnal Umum', writeOnly: true },
  { id: 'buku_besar', label: 'Buku Besar', writeOnly: true },
  { id: 'neraca_saldo', label: 'Neraca Saldo', controlOnly: true },
  { id: 'laba_rugi', label: 'Laba Rugi', controlOnly: true },
  { id: 'neraca', label: 'Neraca', controlOnly: true },
  { id: 'arus_kas', label: 'Arus Kas', controlOnly: true },
  { id: 'piutang', label: 'Piutang', writeOnly: true },
  { id: 'utang', label: 'Utang', writeOnly: true },
  { id: 'rekonsiliasi', label: 'Rekonsiliasi', controlOnly: true },
  { id: 'capex', label: 'CAPEX', writeOnly: true },
  { id: 'opex', label: 'OPEX', writeOnly: true },
  { id: 'periode', label: 'Periode', controlOnly: true },
  { id: 'pengaturan', label: 'Pengaturan', controlOnly: true },
];

export function TransactionsAccountingView({
  tenantId,
  tenantName,
  uid,
  userEmail,
  userDisplayName,
  role,
  activeSubTab,
  onSubTabChange,
  summary,
  transactions,
  journals,
  budgets,
  assets,
  periods,
  masterItems,
  baglogs = [],
  inventory,
  employees,
  customers,
  suppliers,
  investors,
  sales,
  payroll,
  onRefresh,
  onNotify,
}: Props) {
  const { haptic } = useMotionSettings();
  const { showLoading, resolveToast } = useToast();
  const [subTab, setSubTab] = useState<AkuntansiSubId>(activeSubTab);
  useEffect(() => {
    setSubTab(activeSubTab);
  }, [activeSubTab]);

  const switchSub = (id: AkuntansiSubId) => {
    setSubTab(id);
    onSubTabChange(id);
  };

  const canWriteFinance = ['tenant_super_admin', 'admin', 'finance', 'pengelola'].includes(role);
  const canControlFinance = ['tenant_super_admin', 'admin', 'finance'].includes(role);
  const canDeleteRecords = ['tenant_super_admin', 'admin'].includes(role);
  const accountingConfig = useMemo(() => extractAccountingSettings(masterItems), [masterItems]);

  const [drilldown, setDrilldown] = useState<KpiDrilldownData | null>(null);

  // Edit Draft / Detail / Settlement state
  const [editingDraft, setEditingDraft] = useState<TransactionRecord | null>(null);
  const [selectedTx, setSelectedTx] = useState<TransactionRecord | null>(null);
  const [settleTarget, setSettleTarget] = useState<{
    id: string;
    source: 'transaction' | 'sale' | 'payroll';
    ref: string;
    party: string;
    remaining: number;
    kind: 'receivable' | 'payable';
  } | null>(null);
  const [settleAmt, setSettleAmt] = useState('');
  const [settleAcc, setSettleAcc] = useState(accountingConfig.cashAccounts[0] || 'Kas Operasional');
  const [settleMethod, setSettleMethod] = useState('Transfer Bank');
  const [settleNotes, setSettleNotes] = useState('');
  const [settling, setSettling] = useState(false);

  // List filters, sort, pagination
  const [search, setSearch] = useState('');
  const [kindFilter, setKindFilter] = useState<string>('all');
  const [payFilter, setPayFilter] = useState<string>('all');
  const [cycleFilter, setCycleFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sortBy, setSortBy] = useState<string>('default');
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 15;

  const [ledgerAccountFilter, setLedgerAccountFilter] = useState('all');

  // Toolbars for Journal, CAPEX, OPEX, Periode
  const [journalSearch, setJournalSearch] = useState('');
  const [journalSort, setJournalSort] = useState('newest');
  const [journalTypeFilter, setJournalTypeFilter] = useState('all');

  const [capexSearch, setCapexSearch] = useState('');
  const [capexSort, setCapexSort] = useState('newest');
  const [capexCondFilter, setCapexCondFilter] = useState('all');

  const [opexSearch, setOpexSearch] = useState('');
  const [opexSort, setOpexSort] = useState('newest');

  const [periodSearch, setPeriodSearch] = useState('');
  const [periodSort, setPeriodSort] = useState('newest');
  const [periodStatusFilter, setPeriodStatusFilter] = useState('all');

  // Accessible Form Modal states
  const [txModalOpen, setTxModalOpen] = useState(false);
  const [journalFormModal, setJournalFormModal] = useState<{
    open: boolean;
    editing: JournalEntry | null;
  }>({ open: false, editing: null });
  const [capexFormModal, setCapexFormModal] = useState<{
    open: boolean;
    editing: AssetRecord | null;
  }>({ open: false, editing: null });
  const [opexFormModal, setOpexFormModal] = useState<{
    open: boolean;
    editing: OpexBudget | null;
  }>({ open: false, editing: null });
  const [periodFormModal, setPeriodFormModal] = useState<{
    open: boolean;
    editing: FinancialPeriod | null;
  }>({ open: false, editing: null });

  const [deleteTarget, setDeleteTarget] = useState<{
    collection: 'transactions' | 'journal_entries' | 'assets' | 'opex_budgets' | 'financial_periods';
    docId: string;
    label: string;
    allowSoftDeactivate?: boolean;
  } | null>(null);

  const assetCategories = useMemo(
    () =>
      masterItems
        .filter((m) => m.itemType === 'asset_category' && m.active)
        .map((m) => m.name),
    [masterItems],
  );
  const paymentMethods = useMemo(
    () => extractMasterPaymentMethods(masterItems).filter((p) => p.active),
    [masterItems],
  );
  const allMasterTxTypes = useMemo(
    () => extractMasterTxTypes(masterItems, { includeArchived: true }),
    [masterItems],
  );
  const masterTxTypes = useMemo(
    () => extractMasterTxTypes(masterItems).filter((t) => t.active && !t.archived && !t.deleted),
    [masterItems],
  );
  const masterPaymentStatuses = useMemo(
    () => extractMasterPaymentStatuses(masterItems),
    [masterItems],
  );
  const masterCycles = useMemo(
    () => extractMasterCycles(masterItems, baglogs),
    [masterItems, baglogs],
  );

  // Settings & Legacy Migration state
  const [cfgState, setCfgState] = useState<AccountingSettingsConfig>(accountingConfig);
  useEffect(() => {
    setCfgState(accountingConfig);
  }, [accountingConfig]);
  const [migrationPreview, setMigrationPreview] = useState<{
    totalScanned: number;
    alreadyStructured: number;
    migratedCount: number;
    dryRun: boolean;
  } | null>(null);
  const [migrating, setMigrating] = useState(false);

  const dateRangeValid = !(dateFrom && dateTo && dateFrom > dateTo);

  const filteredTx = useMemo(() => {
    const out = transactions.filter((t) => {
      const k = inferTransactionKind(t);
      if (kindFilter !== 'all' && k !== kindFilter) return false;
      if (payFilter !== 'all' && (t.paymentStatus || 'paid') !== payFilter) return false;
      if (cycleFilter !== 'all' && (t.cycle || '').toLowerCase() !== cycleFilter.toLowerCase()) return false;
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      if (dateRangeValid) {
        if (dateFrom && t.date < dateFrom) return false;
        if (dateTo && t.date > dateTo) return false;
      }
      if (!search.trim()) return true;
      const q = search.toLowerCase();
      const txDisp = resolveTxTypeDisplay(t, allMasterTxTypes);
      return (
        (t.txNumber || t.id).toLowerCase().includes(q) ||
        txDisp.code.toLowerCase().includes(q) ||
        txDisp.name.toLowerCase().includes(q) ||
        t.category.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q) ||
        (t.partyName || t.relatedParty || '').toLowerCase().includes(q) ||
        (t.ownerName || '').toLowerCase().includes(q) ||
        (t.cycle || '').toLowerCase().includes(q) ||
        t.date.includes(q)
      );
    });
    if (sortBy === 'oldest') out.sort((a, b) => a.date.localeCompare(b.date));
    else if (sortBy === 'name_asc') out.sort((a, b) => a.category.localeCompare(b.category));
    else if (sortBy === 'name_desc') out.sort((a, b) => b.category.localeCompare(a.category));
    else if (sortBy === 'value_desc') out.sort((a, b) => Number(b.amount) - Number(a.amount));
    else if (sortBy === 'value_asc') out.sort((a, b) => Number(a.amount) - Number(b.amount));
    else if (sortBy === 'status') out.sort((a, b) => (a.paymentStatus || 'paid').localeCompare(b.paymentStatus || 'paid'));
    else out.sort((a, b) => b.date.localeCompare(a.date));
    return out;
  }, [transactions, kindFilter, payFilter, cycleFilter, statusFilter, dateFrom, dateTo, dateRangeValid, search, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filteredTx.length / PAGE_SIZE));
  const pagedTx = filteredTx.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const trialBalance = useMemo(() => computeTrialBalance(journals), [journals]);
  const journalTotals = useMemo(() => {
    const debit = trialBalance.reduce((s, r) => s + r.debit, 0);
    const credit = trialBalance.reduce((s, r) => s + r.credit, 0);
    return { debit, credit, balanced: Math.abs(debit - credit) < 0.01 };
  }, [trialBalance]);

  const arAp = useMemo(
    () => computeReceivablesAndPayables({ transactions, sales, payroll }),
    [transactions, sales, payroll],
  );

  const ledgerAccounts = useMemo(() => {
    const set = new Set<string>();
    for (const j of journals) {
      for (const l of j.lines || []) {
        if (l.accountName) set.add(l.accountName);
      }
    }
    return Array.from(set).sort();
  }, [journals]);

  const ledgerLines = useMemo(() => {
    const rows: Array<{ date: string; ref: string; desc: string; accountName: string; debit: number; credit: number; running: number }> = [];
    const sortedJ = [...journals]
      .filter((j) => j.status !== 'reversed' && j.status !== 'draft')
      .sort((a, b) => a.date.localeCompare(b.date));
    let running = 0;
    for (const j of sortedJ) {
      for (const l of j.lines || []) {
        if (ledgerAccountFilter !== 'all' && l.accountName !== ledgerAccountFilter) continue;
        running += Number(l.debit || 0) - Number(l.credit || 0);
        rows.push({
          date: j.date,
          ref: j.reference,
          desc: j.description,
          accountName: l.accountName,
          debit: Number(l.debit || 0),
          credit: Number(l.credit || 0),
          running,
        });
      }
    }
    return rows;
  }, [journals, ledgerAccountFilter]);

  const monthlyDep = computeMonthlyDepreciation(assets);
  const totalAssetCost = assets.reduce((s, a) => s + Number(a.acquisitionCost || 0), 0);
  const inventoryValue = inventory.reduce((s, i) => s + Number(i.currentStock || 0) * Number(i.unitCost || 0), 0);
  const investorCapital = investors.filter((i) => i.status === 'active').reduce((s, i) => s + Number(i.capitalInvested || 0), 0);

  const handleReverseTx = async (tx: TransactionRecord) => {
    if (!canControlFinance || tx.status === 'reversed') return;
    const token = await auth.currentUser?.getIdToken();
    if (!token) return;
    const toastId = showLoading('Membuat jurnal koreksi (reversal)...');
    try {
      const resp = await fetch('/api/accounting/transactions/reverse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ tenantId, txId: tx.id, reason: 'Koreksi / Reversal Akuntansi' }),
      });
      const json = (await resp.json()) as { error?: string };
      if (!resp.ok) throw new Error(json.error || 'Gagal reversal');
      setSelectedTx(null);
      resolveToast(toastId, 'Transaksi dibatalkan dengan jurnal koreksi.', 'success');
      await onRefresh();
    } catch (err) {
      resolveToast(toastId, err instanceof Error ? err.message : 'Gagal melakukan reversal.', 'error');
    }
  };

  const handleSettleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settleTarget) return;
    const amt = Number(settleAmt);
    if (!Number.isFinite(amt) || amt <= 0) {
      onNotify('Nominal pembayaran harus > 0.', 'error');
      return;
    }
    setSettling(true);
    const toastId = showLoading('Mencatat pembayaran tagihan...');
    try {
      if (settleTarget.source === 'transaction') {
        const token = await auth.currentUser?.getIdToken();
        if (!token) throw new Error('Token auth tidak tersedia.');
        const resp = await fetch('/api/accounting/transactions/payment', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            tenantId,
            txId: settleTarget.id,
            amount: amt,
            date: todayIso(),
            method: settleMethod,
            cashAccount: settleAcc,
            notes: settleNotes || 'Pelunasan tagihan',
          }),
        });
        const json = (await resp.json()) as { error?: string };
        if (!resp.ok) throw new Error(json.error || 'Gagal mencatat pelunasan');
      } else if (settleTarget.source === 'sale') {
        await updateTenantDoc(tenantId, 'sales', settleTarget.id, { paymentStatus: 'paid' });
      } else if (settleTarget.source === 'payroll') {
        await updateTenantDoc(tenantId, 'attendance_payroll', settleTarget.id, { status: 'paid' });
      }
      setSettleTarget(null);
      setSettleAmt('');
      setSettleNotes('');
      resolveToast(toastId, 'Pembayaran tagihan berhasil dicatat.', 'success');
      await onRefresh();
    } catch (err) {
      resolveToast(toastId, err instanceof Error ? err.message : 'Gagal memproses pembayaran.', 'error');
    } finally {
      setSettling(false);
    }
  };

  const handleExportTxExcel = async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('DAFTAR TRANSAKSI');
    ws.addRow([tenantName, 'Daftar Transaksi Terstruktur']);
    ws.addRow(['ID Transaksi', 'Tanggal', 'Jenis', 'Kategori', 'Pemilik', 'Pelanggan/Vendor', 'Deskripsi', 'Total', 'Dibayar', 'Sisa', 'Status Bayar', 'Status']);
    for (const t of filteredTx) {
      const txDisp = resolveTxTypeDisplay(t, allMasterTxTypes);
      ws.addRow([
        t.txNumber || t.id,
        t.date,
        `${txDisp.code} - ${txDisp.name}`,
        t.category,
        t.ownerName || '-',
        t.partyName || t.relatedParty || '-',
        t.description,
        t.amount,
        t.paidAmount ?? t.amount,
        t.remainingAmount ?? 0,
        t.paymentStatus || 'paid',
        t.status,
      ]);
    }
    const buf = await wb.xlsx.writeBuffer();
    const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `FARMO_TRANSAKSI_${tenantId}_${todayIso()}.xlsx`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify('Daftar transaksi diekspor ke Excel.');
  };

  const handleExportStatementPdf = (title: string, head: string[], body: string[][]) => {
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    doc.setFontSize(13);
    doc.text(`${tenantName} — ${title}`, 14, 16);
    doc.setFontSize(9);
    doc.text(`Dicetak: ${new Date().toLocaleString('id-ID')}`, 14, 22);
    autoTable(doc, {
      startY: 28,
      head: [head],
      body,
      headStyles: { fillColor: [12, 59, 46] },
    });
    doc.save(`FARMO_${title.replace(/\s+/g, '_')}_${todayIso()}.pdf`);
    onNotify(`${title} berhasil diekspor ke PDF.`);
  };

  const handleSaveAccountingConfig = async () => {
    if (!canControlFinance) return;
    const toastId = showLoading('Menyimpan pengaturan akuntansi...');
    try {
      const existingCfg = masterItems.find((m) => m.itemType === 'accounting_config' && m.active);
      if (existingCfg) {
        await updateTenantDoc(tenantId, 'master_items', existingCfg.id, {
          meta: JSON.stringify(cfgState),
        });
      } else {
        await createTenantDoc(tenantId, 'master_items', uid, 'acc', {
          itemType: 'accounting_config',
          code: 'ACC-CFG-01',
          name: 'Konfigurasi Akuntansi Tenant',
          subType: 'config',
          meta: JSON.stringify(cfgState),
          active: true,
        });
      }
      await onRefresh();
      resolveToast(toastId, 'Pengaturan Akuntansi disimpan ke Firestore.', 'success');
    } catch (err) {
      resolveToast(toastId, err instanceof Error ? err.message : STANDARD_TOAST_MESSAGES.error, 'error');
    }
  };

  const handleLegacyMigration = async (dryRun: boolean) => {
    if (!canControlFinance) return;
    const token = await auth.currentUser?.getIdToken();
    if (!token) return;
    setMigrating(true);
    const toastId = showLoading(dryRun ? 'Menjalankan simulasi audit...' : 'Menjalankan migrasi aman...');
    try {
      const resp = await fetch('/api/accounting/migrate-legacy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ tenantId, dryRun }),
      });
      const json = (await resp.json()) as {
        error?: string;
        totalScanned: number;
        alreadyStructured: number;
        migratedCount: number;
        dryRun: boolean;
      };
      if (!resp.ok) throw new Error(json.error || 'Gagal menjalankan migrasi.');
      setMigrationPreview(json);
      if (!dryRun) {
        await onRefresh();
        resolveToast(toastId, `${json.migratedCount} transaksi legacy berhasil diperkaya.`, 'success');
      } else {
        resolveToast(toastId, `Simulasi selesai: ${json.migratedCount} transaksi siap diperkaya.`, 'info');
      }
    } catch (err) {
      resolveToast(toastId, err instanceof Error ? err.message : 'Gagal migrasi.', 'error');
    } finally {
      setMigrating(false);
    }
  };

  // Filtered datasets & Field schemas for reusable CRUD tables
  const filteredJournals = useMemo(() => {
    const q = journalSearch.trim().toLowerCase();
    const list = journals.filter((j) => {
      if (journalTypeFilter !== 'all' && j.entryType !== journalTypeFilter) return false;
      if (!q) return true;
      return (
        j.reference.toLowerCase().includes(q) ||
        j.description.toLowerCase().includes(q) ||
        (j.lines || []).some((l) => l.accountName.toLowerCase().includes(q))
      );
    });
    return [...list].sort((a, b) => {
      if (journalSort === 'oldest') return a.date.localeCompare(b.date);
      if (journalSort === 'highest') return b.debitTotal - a.debitTotal;
      if (journalSort === 'lowest') return a.debitTotal - b.debitTotal;
      return b.date.localeCompare(a.date);
    });
  }, [journals, journalSearch, journalSort, journalTypeFilter]);

  const filteredAssets = useMemo(() => {
    const q = capexSearch.trim().toLowerCase();
    const list = assets.filter((a) => {
      if (capexCondFilter !== 'all' && a.condition !== capexCondFilter) return false;
      if (!q) return true;
      return (
        a.name.toLowerCase().includes(q) ||
        a.category.toLowerCase().includes(q) ||
        a.location.toLowerCase().includes(q) ||
        (a.assetCode || '').toLowerCase().includes(q)
      );
    });
    return [...list].sort((a, b) => {
      if (capexSort === 'oldest') return a.acquisitionDate.localeCompare(b.acquisitionDate);
      if (capexSort === 'highest') return b.acquisitionCost - a.acquisitionCost;
      if (capexSort === 'lowest') return a.acquisitionCost - b.acquisitionCost;
      return b.acquisitionDate.localeCompare(a.acquisitionDate);
    });
  }, [assets, capexSearch, capexSort, capexCondFilter]);

  const filteredBudgets = useMemo(() => {
    const q = opexSearch.trim().toLowerCase();
    const list = budgets.filter((b) => {
      if (!q) return true;
      return b.category.toLowerCase().includes(q) || b.cycle.toLowerCase().includes(q);
    });
    return [...list].sort((a, b) => {
      if (opexSort === 'oldest') return a.cycle.localeCompare(b.cycle);
      if (opexSort === 'highest') return b.budgetAmount - a.budgetAmount;
      if (opexSort === 'lowest') return a.budgetAmount - b.budgetAmount;
      return b.cycle.localeCompare(a.cycle);
    });
  }, [budgets, opexSearch, opexSort]);

  const filteredPeriods = useMemo(() => {
    const q = periodSearch.trim().toLowerCase();
    const list = periods.filter((p) => {
      if (periodStatusFilter !== 'all' && p.status !== periodStatusFilter) return false;
      if (!q) return true;
      return p.periodName.toLowerCase().includes(q) || p.lockedBy.toLowerCase().includes(q);
    });
    return [...list].sort((a, b) => {
      if (periodSort === 'oldest') return a.startDate.localeCompare(b.startDate);
      return b.startDate.localeCompare(a.startDate);
    });
  }, [periods, periodSearch, periodSort, periodStatusFilter]);

  const journalFields: CrudFieldRule[] = useMemo(
    () => [
      { name: 'date', label: 'Tanggal Jurnal', type: 'date', required: true },
      {
        name: 'entryType',
        label: 'Tipe Jurnal',
        type: 'select',
        required: true,
        options: [
          { value: 'general', label: 'Jurnal Umum' },
          { value: 'adjusting', label: 'Penyesuaian' },
          { value: 'correcting', label: 'Koreksi' },
        ],
      },
      { name: 'reference', label: 'No. Referensi', type: 'text', placeholder: 'Otomatis jika kosong' },
      { name: 'amount', label: 'Nominal Seimbang (IDR)', type: 'currency', required: true, min: 1 },
      { name: 'debitAccount', label: 'Akun Debit', type: 'text', required: true, colSpan: 2 },
      { name: 'creditAccount', label: 'Akun Kredit', type: 'text', required: true, colSpan: 2 },
      { name: 'description', label: 'Uraian Jurnal', type: 'textarea', required: true, colSpan: 2 },
    ],
    [],
  );

  const capexFields: CrudFieldRule[] = useMemo(
    () => [
      { name: 'name', label: 'Nama Aset', type: 'text', required: true },
      {
        name: 'category',
        label: 'Kategori Aset',
        type: assetCategories.length > 0 ? 'select' : 'text',
        required: true,
        options: assetCategories.map((c) => ({ value: c, label: c })),
      },
      { name: 'acquisitionDate', label: 'Tanggal Perolehan', type: 'date', required: true },
      { name: 'acquisitionCost', label: 'Nilai Perolehan (IDR)', type: 'currency', required: true, min: 1 },
      { name: 'usefulLifeMonths', label: 'Masa Manfaat (Bulan)', type: 'number', required: true, min: 1 },
      { name: 'residualValue', label: 'Nilai Residu (IDR)', type: 'currency', min: 0 },
      { name: 'location', label: 'Lokasi Aset', type: 'text', required: true },
      {
        name: 'condition',
        label: 'Kondisi Aset',
        type: 'select',
        required: true,
        options: [
          { value: 'good', label: 'Baik' },
          { value: 'needs_maintenance', label: 'Perlu Perawatan' },
          { value: 'damaged', label: 'Rusak' },
        ],
      },
    ],
    [assetCategories],
  );

  const opexFields: CrudFieldRule[] = useMemo(
    () => [
      { name: 'cycle', label: 'Siklus / Periode (YYYY-MM)', type: 'text', required: true },
      {
        name: 'category',
        label: 'Kategori Biaya',
        type: 'select',
        required: true,
        options: accountingConfig.categories.map((c) => ({ value: c.name, label: c.name })),
      },
      { name: 'budgetAmount', label: 'Nominal Anggaran (IDR)', type: 'currency', required: true, min: 1, colSpan: 2 },
      { name: 'notes', label: 'Catatan Anggaran', type: 'textarea', colSpan: 2 },
    ],
    [accountingConfig.categories],
  );

  const periodFields: CrudFieldRule[] = useMemo(
    () => [
      { name: 'periodName', label: 'Nama Periode (mis. 2026-12)', type: 'text', required: true },
      {
        name: 'status',
        label: 'Status Periode',
        type: 'select',
        required: true,
        options: [
          { value: 'locked', label: 'Terkunci (Locked)' },
          { value: 'open', label: 'Terbuka (Open)' },
        ],
      },
      { name: 'startDate', label: 'Tanggal Mulai', type: 'date', required: true },
      { name: 'endDate', label: 'Tanggal Selesai', type: 'date', required: true },
    ],
    [],
  );

  const journalColumns: DataTableColumn<JournalEntry>[] = [
    { key: 'date', label: 'Tanggal', render: (j) => <span className="font-mono">{j.date}</span> },
    { key: 'ref', label: 'Referensi', render: (j) => <span className="font-mono font-semibold">{j.reference}</span> },
    {
      key: 'desc',
      label: 'Uraian & Baris Akun',
      render: (j) => (
        <div>
          <div className="font-medium">{j.description}</div>
          <div className="text-[11px] text-[#5B6D62]">{j.lines?.map((l) => l.accountName).join(' → ')}</div>
        </div>
      ),
    },
    { key: 'debit', label: 'Debit', align: 'right', render: (j) => <span className="font-mono">{formatIdr(j.debitTotal)}</span> },
    { key: 'credit', label: 'Kredit', align: 'right', render: (j) => <span className="font-mono">{formatIdr(j.creditTotal)}</span> },
  ];

  const capexColumns: DataTableColumn<AssetRecord>[] = [
    {
      key: 'name',
      label: 'Nama Aset',
      render: (a) => (
        <div>
          <div className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">{a.name}</div>
          <div className="text-[11px] text-[#5B6D62]">{a.category} · {a.location}</div>
        </div>
      ),
    },
    { key: 'acqDate', label: 'Tgl Beli', render: (a) => <span className="font-mono">{a.acquisitionDate}</span> },
    { key: 'cost', label: 'Perolehan', align: 'right', render: (a) => <span className="font-mono">{formatIdr(a.acquisitionCost)}</span> },
    {
      key: 'dep',
      label: 'Susut / Bulan',
      align: 'right',
      render: (a) => {
        const dep = (a.acquisitionCost - a.residualValue) / Math.max(1, a.usefulLifeMonths);
        return <span className="font-mono">{formatIdr(dep)}</span>;
      },
    },
    {
      key: 'cond',
      label: 'Kondisi',
      align: 'right',
      render: (a) => (
        <StatusText
          label={a.condition.toUpperCase()}
          tone={a.condition === 'good' || a.condition === 'excellent' ? 'good' : a.condition === 'needs_maintenance' ? 'warn' : 'bad'}
        />
      ),
    },
  ];

  const opexColumns: DataTableColumn<OpexBudget>[] = [
    {
      key: 'cat',
      label: 'Kategori & Siklus',
      render: (b) => (
        <div>
          <div className="font-semibold">{b.category}</div>
          <div className="text-[11px] text-[#5B6D62]">Siklus {b.cycle}</div>
        </div>
      ),
    },
    { key: 'budget', label: 'Plafon Anggaran', align: 'right', render: (b) => <span className="font-mono">{formatIdr(b.budgetAmount)}</span> },
    {
      key: 'actual',
      label: 'Realisasi',
      align: 'right',
      render: (b) => {
        const actualForCat = transactions
          .filter((t) => t.type === 'expense' && t.category === b.category && isTransactionPosted(t))
          .reduce((s, t) => s + t.amount, 0);
        const over = actualForCat > b.budgetAmount;
        return (
          <div className="font-mono">
            <span className={over ? 'text-red-600 font-bold' : 'font-semibold'}>{formatIdr(actualForCat)}</span>
          </div>
        );
      },
    },
    {
      key: 'status',
      label: 'Status',
      align: 'right',
      render: (b) => {
        const actualForCat = transactions
          .filter((t) => t.type === 'expense' && t.category === b.category && isTransactionPosted(t))
          .reduce((s, t) => s + t.amount, 0);
        const over = actualForCat > b.budgetAmount;
        return <StatusText label={over ? 'OVERBUDGET' : 'AMAN'} tone={over ? 'bad' : 'good'} />;
      },
    },
  ];

  const periodColumns: DataTableColumn<FinancialPeriod>[] = [
    {
      key: 'name',
      label: 'Periode Akuntansi',
      render: (p) => (
        <div>
          <div className="font-semibold font-mono">{p.periodName}</div>
          <div className="text-[11px] text-[#5B6D62]">{p.startDate} → {p.endDate}</div>
        </div>
      ),
    },
    { key: 'by', label: 'Dikunci Oleh', render: (p) => <span>{p.lockedBy || '-'}</span> },
    {
      key: 'status',
      label: 'Status',
      align: 'right',
      render: (p) => (
        <StatusText label={p.status.toUpperCase()} tone={p.status === 'open' ? 'good' : 'warn'} />
      ),
    },
  ];

  const openAccountingDrilldown = (kind: string, layoutId: string) => {
    const postedTxs = transactions.filter((t) => isTransactionPosted(t));
    const toTxRow = (t: TransactionRecord): KpiDetailRow => ({
      id: t.id,
      date: t.date,
      ref: t.txNumber || t.id.slice(-6),
      title: `${t.category} · ${t.partyName || t.relatedParty || '-'}`,
      subtitle: t.description || '-',
      badge: t.paymentStatus || 'paid',
      amount: t.amount,
      amountLabel: formatIdr(t.amount),
    });

    switch (kind) {
      case 'revenue':
        setDrilldown({
          id: 'acc-revenue',
          layoutId,
          title: 'Total Omzet & Pendapatan Usaha',
          heroValue: formatIdr(summary.totalRevenue),
          periodLabel: 'Periode Akuntansi Aktif',
          formulaNote: 'Pendapatan Penjualan (Tiramo Revenue) + Pendapatan Usaha Lainnya yang berstatus Posted.',
          breakdown: [
            { label: 'Pendapatan Penjualan', value: formatIdr(summary.salesRevenue) },
            { label: 'Pendapatan Lainnya', value: formatIdr(summary.otherIncome) },
            { label: 'Total Pendapatan Usaha', value: formatIdr(summary.totalRevenue), isTotal: true },
          ],
          rows: postedTxs.filter((t) => isRevenueTx(t)).map(toTxRow),
          ctaLabel: 'Buka Laporan Laba Rugi',
          onCtaClick: () => switchSub('laba_rugi'),
        });
        break;
      case 'opex_dep':
        setDrilldown({
          id: 'acc-opex-dep',
          layoutId,
          title: 'Total OPEX + Penyusutan Aset',
          heroValue: formatIdr(summary.totalOpex + summary.monthlyDepreciation),
          periodLabel: 'Periode Akuntansi Aktif',
          formulaNote: 'Beban Operasional (OPEX + Payroll) ditambah Penyusutan Aset Tetap Proporsional.',
          breakdown: [
            { label: 'Total OPEX & Payroll', value: formatIdr(summary.totalOpex) },
            { label: 'Penyusutan Aset Bulanan', value: formatIdr(summary.monthlyDepreciation) },
            { label: 'Total Beban', value: formatIdr(summary.totalOpex + summary.monthlyDepreciation), isTotal: true },
          ],
          rows: postedTxs.filter((t) => isOpexTx(t)).map(toTxRow),
          ctaLabel: 'Buka Budget vs Actual OPEX',
          onCtaClick: () => switchSub('opex'),
        });
        break;
      case 'net':
        setDrilldown({
          id: 'acc-net',
          layoutId,
          title: 'Laba / Rugi Bersih Akuntansi',
          heroValue: formatIdr(summary.netProfit),
          periodLabel: 'Periode Akuntansi Aktif',
          formulaNote: 'Laba Bersih = Total Pendapatan - Total OPEX - Penyusutan Aset.',
          breakdown: [
            { label: 'Total Pendapatan', value: formatIdr(summary.totalRevenue) },
            { label: 'Total OPEX & Payroll', value: `-${formatIdr(summary.totalOpex)}` },
            { label: 'Laba Kotor', value: formatIdr(summary.grossProfit) },
            { label: 'Penyusutan Aset', value: `-${formatIdr(summary.monthlyDepreciation)}` },
            { label: 'Laba Bersih Akuntansi', value: formatIdr(summary.netProfit), isTotal: true },
          ],
          rows: postedTxs.map(toTxRow),
          ctaLabel: 'Buka Laporan Laba Rugi',
          onCtaClick: () => switchSub('laba_rugi'),
        });
        break;
      case 'cash':
        setDrilldown({
          id: 'acc-cash',
          layoutId,
          title: 'Saldo Kas Riil Operasional',
          heroValue: formatIdr(summary.cashBalance),
          periodLabel: 'Posisi Kas Terkini',
          formulaNote: 'Mengukur arus kas masuk terbayar dikurangi arus kas keluar OPEX, upah, dan CAPEX.',
          breakdown: [
            { label: 'Kas Masuk Penjualan & Pemasukan', value: formatIdr(summary.totalRevenue - arAp.totalReceivables) },
            { label: 'Kas Keluar OPEX & Payroll', value: `-${formatIdr(summary.totalOpex)}` },
            { label: 'Belanja CAPEX', value: `-${formatIdr(summary.totalCapexSpent)}` },
            { label: 'Saldo Kas Riil', value: formatIdr(summary.cashBalance), isTotal: true },
          ],
          rows: postedTxs.map(toTxRow),
          ctaLabel: 'Buka Laporan Arus Kas',
          onCtaClick: () => switchSub('arus_kas'),
        });
        break;
      case 'ar':
        setDrilldown({
          id: 'acc-ar',
          layoutId,
          title: 'Total Piutang Aktif (Account Receivable)',
          heroValue: formatIdr(arAp.totalReceivables),
          periodLabel: 'Tagihan Belum Lunas',
          breakdown: [
            { label: 'Jumlah Tagihan Piutang', value: `${arAp.receivables.length} item` },
            { label: 'Total Piutang Aktif', value: formatIdr(arAp.totalReceivables), isTotal: true },
          ],
          rows: arAp.receivables.map((r) => ({
            id: `${r.source}_${r.id}`,
            date: r.date,
            ref: r.ref,
            title: r.party,
            subtitle: `Total Tagihan ${formatIdr(r.total)}`,
            badge: r.source,
            amount: r.remaining,
            amountLabel: formatIdr(r.remaining),
          })),
          ctaLabel: 'Kelola & Catat Pelunasan Piutang',
          onCtaClick: () => switchSub('piutang'),
        });
        break;
      case 'ap':
        setDrilldown({
          id: 'acc-ap',
          layoutId,
          title: 'Total Utang Usaha & Upah Pending',
          heroValue: formatIdr(arAp.totalPayables),
          periodLabel: 'Kewajiban Belum Dibayar',
          breakdown: [
            { label: 'Jumlah Kewajiban Aktif', value: `${arAp.payables.length} item` },
            { label: 'Total Utang & Upah Pending', value: formatIdr(arAp.totalPayables), isTotal: true },
          ],
          rows: arAp.payables.map((p) => ({
            id: `${p.source}_${p.id}`,
            date: p.date,
            ref: p.ref,
            title: p.party,
            subtitle: `Total Tagihan ${formatIdr(p.total)}`,
            badge: p.source,
            amount: p.remaining,
            amountLabel: formatIdr(p.remaining),
          })),
          ctaLabel: 'Kelola & Bayar Utang',
          onCtaClick: () => switchSub('utang'),
        });
        break;
      case 'capex':
        setDrilldown({
          id: 'acc-capex',
          layoutId,
          title: 'Nilai Aset Tetap (CAPEX)',
          heroValue: formatIdr(totalAssetCost),
          periodLabel: `${assets.length} Aset Terdaftar`,
          breakdown: [
            { label: 'Total Nilai Perolehan Aset', value: formatIdr(totalAssetCost) },
            { label: 'Penyusutan Bulanan Total', value: formatIdr(monthlyDep), isTotal: true },
          ],
          rows: assets.map((a) => ({
            id: a.id,
            date: a.acquisitionDate,
            ref: a.assetCode || a.id.slice(-5).toUpperCase(),
            title: a.name,
            subtitle: `${a.category} · ${a.location}`,
            badge: a.condition,
            amount: a.acquisitionCost,
            amountLabel: formatIdr(a.acquisitionCost),
          })),
          ctaLabel: 'Kelola Register CAPEX',
          onCtaClick: () => switchSub('capex'),
        });
        break;
      case 'tb':
        setDrilldown({
          id: 'acc-tb',
          layoutId,
          title: 'Keseimbangan Neraca Saldo (Trial Balance)',
          heroValue: journalTotals.balanced ? 'SEIMBANG' : 'SELISIH',
          periodLabel: `${trialBalance.length} Akun COA`,
          formulaNote: 'Neraca saldo seimbang apabila Total Debit = Total Kredit di seluruh jurnal posted.',
          breakdown: [
            { label: 'Total Debit Jurnal', value: formatIdr(journalTotals.debit) },
            { label: 'Total Kredit Jurnal', value: formatIdr(journalTotals.credit) },
            { label: 'Selisih', value: formatIdr(Math.abs(journalTotals.debit - journalTotals.credit)), isTotal: true },
          ],
          rows: trialBalance.map((tb) => ({
            id: `${tb.accountCode}_${tb.accountName}`,
            date: todayIso(),
            ref: tb.accountCode,
            title: tb.accountName,
            subtitle: `Debit ${formatIdr(tb.debit)} · Kredit ${formatIdr(tb.credit)}`,
            badge: 'COA',
            amount: tb.balance,
            amountLabel: formatIdr(tb.balance),
          })),
          ctaLabel: canControlFinance ? 'Buka Neraca Saldo' : undefined,
          onCtaClick: canControlFinance ? () => switchSub('neraca_saldo') : undefined,
        });
        break;
      case 'opex_budget':
        setDrilldown({
          id: 'acc-opex-budget',
          layoutId,
          title: 'Total Anggaran OPEX Siklus',
          heroValue: formatIdr(summary.budgetTotal),
          periodLabel: `${budgets.length} Pos Anggaran`,
          breakdown: [
            ...budgets.map((b) => ({ label: `${b.category} (${b.cycle})`, value: formatIdr(b.budgetAmount) })),
            { label: 'Total Anggaran', value: formatIdr(summary.budgetTotal), isTotal: true },
          ],
          rows: budgets.map((b) => ({
            id: b.id,
            date: b.cycle,
            ref: b.cycle,
            title: b.category,
            subtitle: b.notes || '-',
            badge: 'ANGGARAN',
            amount: b.budgetAmount,
            amountLabel: formatIdr(b.budgetAmount),
          })),
        });
        break;
      case 'opex_actual':
        setDrilldown({
          id: 'acc-opex-actual',
          layoutId,
          title: 'Realisasi OPEX',
          heroValue: formatIdr(summary.totalOpex),
          periodLabel: 'Periode Aktif',
          breakdown: [
            { label: 'Total Anggaran OPEX', value: formatIdr(summary.budgetTotal) },
            { label: 'Realisasi OPEX', value: formatIdr(summary.totalOpex), isTotal: true },
          ],
          rows: postedTxs.filter((t) => isOpexTx(t)).map(toTxRow),
        });
        break;
      case 'opex_per_kg': {
        const opexPerKg = summary.totalHarvestKg > 0 ? summary.totalOpex / summary.totalHarvestKg : 0;
        setDrilldown({
          id: 'acc-opex-perkg',
          layoutId,
          title: 'Efisiensi OPEX per KG Panen',
          heroValue: formatIdr(opexPerKg),
          periodLabel: 'Periode Aktif',
          formulaNote: 'OPEX per KG = Total Realisasi OPEX ÷ Total Produksi Panen (kg).',
          breakdown: [
            { label: 'Total Realisasi OPEX', value: formatIdr(summary.totalOpex) },
            { label: 'Total Produksi Panen', value: `${summary.totalHarvestKg.toLocaleString('id-ID')} kg` },
            { label: 'OPEX per KG', value: formatIdr(opexPerKg), isTotal: true },
          ],
          rows: postedTxs.filter((t) => isOpexTx(t)).map(toTxRow),
        });
        break;
      }
    }
  };

  const visibleTabs = AKUNTANSI_TABS.filter((t) => {
    if (t.controlOnly && !canControlFinance) return false;
    if (t.writeOnly && !canWriteFinance) return false;
    return true;
  });

  const activeTabLabel = visibleTabs.find((t) => t.id === subTab)?.label || 'Ringkasan Akuntansi';

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-[#0C3B2E] dark:text-[#EAF3ED]">
          Akuntansi — {activeTabLabel}
        </h2>
        <p className="text-xs text-[#5B6D62] dark:text-[#96AEA0] mt-0.5">
          {tenantName} · Single-input terstruktur, buku besar double-entry otomatis, laporan keuangan &amp; kontrol periode
        </p>
      </div>

      {/* 1. RINGKASAN AKUNTANSI */}
      {subTab === 'ringkasan' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <KpiMetric label="Total Omzet & Pendapatan" value={formatIdr(summary.totalRevenue)} tone="positive" layoutId="kpi-acc-revenue" onClick={() => openAccountingDrilldown('revenue', 'kpi-acc-revenue')} />
            <KpiMetric label="Total OPEX + Penyusutan" value={formatIdr(summary.totalOpex + summary.monthlyDepreciation)} layoutId="kpi-acc-opex" onClick={() => openAccountingDrilldown('opex_dep', 'kpi-acc-opex')} />
            <KpiMetric label="Laba Bersih Akuntansi" value={formatIdr(summary.netProfit)} tone={summary.netProfit >= 0 ? 'positive' : 'danger'} layoutId="kpi-acc-net" onClick={() => openAccountingDrilldown('net', 'kpi-acc-net')} />
            <KpiMetric label="Saldo Kas Riil" value={formatIdr(summary.cashBalance)} tone={summary.cashBalance >= 0 ? 'positive' : 'warning'} layoutId="kpi-acc-cash" onClick={() => openAccountingDrilldown('cash', 'kpi-acc-cash')} />
            <KpiMetric label="Total Piutang Aktif" value={formatIdr(arAp.totalReceivables)} tone={arAp.totalReceivables > 0 ? 'warning' : 'neutral'} layoutId="kpi-acc-ar" onClick={() => openAccountingDrilldown('ar', 'kpi-acc-ar')} />
            <KpiMetric label="Total Utang & Upah Pending" value={formatIdr(arAp.totalPayables)} tone={arAp.totalPayables > 0 ? 'warning' : 'neutral'} layoutId="kpi-acc-ap" onClick={() => openAccountingDrilldown('ap', 'kpi-acc-ap')} />
            <KpiMetric label="Nilai Aset Tetap (CAPEX)" value={formatIdr(totalAssetCost)} layoutId="kpi-acc-capex" onClick={() => openAccountingDrilldown('capex', 'kpi-acc-capex')} />
            <KpiMetric
              label="Keseimbangan Neraca Saldo"
              value={journalTotals.balanced ? 'SEIMBANG' : 'SELISIH'}
              tone={journalTotals.balanced ? 'positive' : 'danger'}
              meta={`Debit ${formatIdr(journalTotals.debit)}`}
              layoutId="kpi-acc-tb"
              onClick={() => openAccountingDrilldown('tb', 'kpi-acc-tb')}
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <PanelCard
              title="Transaksi Terbaru"
              action={
                canWriteFinance && (
                  <MotionButton
                    type="button"
                    onClick={() => {
                      setEditingDraft(null);
                      setTxModalOpen(true);
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#0C3B2E] text-white text-xs font-semibold"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Tambah Transaksi
                  </MotionButton>
                )
              }
            >
              {transactions.length === 0 ? (
                <EmptyState title="Belum Ada Transaksi" description="Mulai catat transaksi terstruktur pada menu Input Transaksi." />
              ) : (
                <div className="divide-y divide-[#EBF0EC] dark:divide-[#183025] text-xs">
                  {transactions.slice(0, 6).map((t) => {
                    const txDisp = resolveTxTypeDisplay(t, allMasterTxTypes);
                    const cashIn = isCashInTx(t);
                    return (
                      <div key={t.id} className="py-2.5 flex items-center justify-between gap-3">
                        <div>
                          <div className="font-semibold">
                            <span className="font-mono text-[10px] text-[#5B6D62] mr-1.5">[{txDisp.code}]</span>
                            {t.txNumber || t.category} · {t.category}
                          </div>
                          <div className="text-[#5B6D62]">{t.date} · {txDisp.name} · {t.description}</div>
                        </div>
                        <div className={`font-mono font-semibold ${cashIn ? 'text-[#16794B]' : 'text-[#BB8A52]'}`}>
                          {cashIn ? '+' : '-'}{formatIdr(t.amount)}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </PanelCard>

            <PanelCard title="Status Periode Akuntansi">
              {periods.length === 0 ? (
                <EmptyState title="Semua Periode Terbuka" description="Belum ada periode akuntansi yang dikunci." />
              ) : (
                <div className="divide-y divide-[#EBF0EC] dark:divide-[#183025] text-xs">
                  {periods.map((p) => (
                    <div key={p.id} className="py-2.5 flex items-center justify-between">
                      <span>{p.periodName} ({p.startDate} → {p.endDate})</span>
                      <span className="font-mono uppercase font-semibold text-[#BB8A52]">{p.status}</span>
                    </div>
                  ))}
                </div>
              )}
            </PanelCard>
          </div>
        </div>
      )}

      {/* 2. INPUT TRANSAKSI (13-FIELD MULTI-ITEM) */}
      {subTab === 'input_transaksi' && (
        <StructuredTransactionForm
          tenantId={tenantId}
          uid={uid}
          userEmail={userEmail}
          userDisplayName={userDisplayName}
          role={role}
          accountingConfig={accountingConfig}
          masterItems={masterItems}
          baglogs={baglogs}
          inventory={inventory}
          employees={employees}
          customers={customers}
          suppliers={suppliers}
          investors={investors}
          periods={periods}
          editingDraft={editingDraft}
          onCancelEdit={() => setEditingDraft(null)}
          onSaved={onRefresh}
          onNotify={onNotify}
        />
      )}

      {/* 3. DAFTAR TRANSAKSI */}
      {subTab === 'daftar_transaksi' && (
        <PanelCard
          title="Daftar Transaksi Keuangan Terintegrasi"
          subtitle={`Menampilkan ${filteredTx.length} dari ${transactions.length} transaksi`}
          action={
            <div className="flex flex-wrap items-center gap-2">
              {canWriteFinance && (
                <MotionButton
                  type="button"
                  onClick={() => {
                    setEditingDraft(null);
                    setTxModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#0C3B2E] text-white text-xs font-semibold"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Tambah Transaksi
                </MotionButton>
              )}
              <button
                type="button"
                onClick={() => void handleExportTxExcel()}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#D4DFD7] dark:border-[#244435] text-xs"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-[#6D9773]" />
                Excel
              </button>
              <button
                type="button"
                onClick={() =>
                  handleExportStatementPdf(
                    'Daftar Transaksi',
                    ['ID', 'Tanggal', 'Kategori', 'Nominal', 'Status Bayar'],
                    filteredTx.slice(0, 100).map((t) => [
                      t.txNumber || t.id,
                      t.date,
                      t.category,
                      formatIdr(t.amount),
                      t.paymentStatus || 'paid',
                    ]),
                  )
                }
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#D4DFD7] dark:border-[#244435] text-xs"
              >
                <FileText className="w-3.5 h-3.5 text-[#BB8A52]" />
                PDF
              </button>
            </div>
          }
        >
          <div className="mb-4">
            <AdvancedTableToolbar
              searchQuery={search}
              onSearchChange={(q) => {
                setSearch(q);
                setPage(1);
              }}
              searchPlaceholder="Cari kode atau nama transaksi, pihak terkait, siklus..."
              sortValue={sortBy}
              onSortChange={(val) => {
                setSortBy(val);
                setPage(1);
              }}
              sortOptions={[
                { value: 'default', label: 'Urutan Default' },
                { value: 'newest', label: 'Terbaru' },
                { value: 'oldest', label: 'Terlama' },
                { value: 'name_asc', label: 'Kategori A–Z' },
                { value: 'name_desc', label: 'Kategori Z–A' },
                { value: 'value_desc', label: 'Nilai Tertinggi' },
                { value: 'value_asc', label: 'Nilai Terendah' },
                { value: 'status', label: 'Status Bayar' },
              ] satisfies SortOption[]}
              filters={[
                {
                  id: 'tx_kind',
                  label: 'Jenis Transaksi',
                  value: kindFilter,
                  onChange: (val) => {
                    setKindFilter(val);
                    setPage(1);
                  },
                  allLabel: 'Semua Jenis',
                  options: Array.from(
                    new Map(masterTxTypes.map((t) => [t.kind, { value: t.kind, label: `${t.code} — ${t.name}` }])).values(),
                  ),
                },
                {
                  id: 'pay_status',
                  label: 'Status Pembayaran',
                  value: payFilter,
                  onChange: (val) => {
                    setPayFilter(val);
                    setPage(1);
                  },
                  allLabel: 'Semua Status Bayar',
                  options: masterPaymentStatuses
                    .filter((s) => ['paid', 'partial', 'unpaid', 'overdue'].includes(s.code))
                    .map((s) => ({ value: s.code, label: s.name })),
                },
                ...(masterCycles.length > 0
                  ? [
                      {
                        id: 'cycle',
                        label: 'Siklus Produksi',
                        value: cycleFilter,
                        onChange: (val: string) => {
                          setCycleFilter(val);
                          setPage(1);
                        },
                        allLabel: 'Semua Siklus',
                        options: masterCycles.map((c) => ({
                          value: c.cycleCode,
                          label: `${c.cycleCode} (${c.kumbung})`,
                        })),
                      },
                    ]
                  : []),
                {
                  id: 'post_status',
                  label: 'Status Posting',
                  value: statusFilter,
                  onChange: (val) => {
                    setStatusFilter(val);
                    setPage(1);
                  },
                  allLabel: 'Semua Status Posting',
                  options: [
                    { value: 'posted', label: 'Posted' },
                    { value: 'draft', label: 'Draft' },
                    { value: 'pending_approval', label: 'Pending Approval' },
                    { value: 'reversed', label: 'Reversed' },
                  ],
                },
              ]}
              dateRange={{
                startDate: dateFrom,
                endDate: dateTo,
                onStartDateChange: (val) => {
                  setDateFrom(val);
                  setPage(1);
                },
                onEndDateChange: (val) => {
                  setDateTo(val);
                  setPage(1);
                },
              }}
              onResetFilters={() => {
                setSearch('');
                setKindFilter('all');
                setPayFilter('all');
                setCycleFilter('all');
                setStatusFilter('all');
                setDateFrom('');
                setDateTo('');
                setSortBy('default');
                setPage(1);
              }}
              totalCount={transactions.length}
              filteredCount={filteredTx.length}
              entityLabel="transaksi"
            />
          </div>

          {pagedTx.length === 0 ? (
            <EmptyState title="Tidak Ada Transaksi Cocok" description="Ubah filter pencarian atau catat transaksi baru." />
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead>
                    <tr className="border-b border-[#EBF0EC] dark:border-[#183025] text-[#5B6D62]">
                      <th className="py-2 pr-3">ID / Tanggal</th>
                      <th className="py-2 pr-3">Jenis &amp; Kategori</th>
                      <th className="py-2 pr-3">Pemilik / Pihak</th>
                      <th className="py-2 pr-3 text-right">
                        <button
                          type="button"
                          onClick={() => setSortBy((v) => (v === 'value_desc' ? 'value_asc' : 'value_desc'))}
                          className="inline-flex items-center gap-1"
                        >
                          Total <ArrowDownUp className="w-3 h-3" />
                        </button>
                      </th>
                      <th className="py-2 pr-3">Status Bayar</th>
                      <th className="py-2 text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EBF0EC] dark:divide-[#183025]">
                    {pagedTx.map((t) => (
                      <tr
                        key={t.id}
                        onClick={() => {
                          haptic('tap');
                          setSelectedTx(t);
                        }}
                        className="cursor-pointer hover:bg-[#F4F7F5] dark:hover:bg-[#12261D]"
                      >
                        <td className="py-2.5 pr-3">
                          <div className="font-mono font-semibold text-[#0C3B2E] dark:text-[#86C390]">{t.txNumber || t.id.slice(-8)}</div>
                          <div className="font-mono text-[#5B6D62]">{t.date}</div>
                        </td>
                        <td className="py-2.5 pr-3">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#EAF2EC] dark:bg-[#142B21] text-[#0C3B2E] dark:text-[#86C390]">
                              {inferTransactionTypeCode(t)}
                            </span>
                            <span className="font-medium">{t.category}</span>
                          </div>
                          <div className="text-[#5B6D62] truncate max-w-[220px]">{t.description}</div>
                        </td>
                        <td className="py-2.5 pr-3">
                          <div>{t.ownerName || '-'}</div>
                          <div className="text-[#5B6D62]">{t.partyName || t.relatedParty || '-'}</div>
                        </td>
                        <td className={`py-2.5 pr-3 text-right font-mono font-semibold ${t.type === 'income' ? 'text-[#16794B]' : 'text-[#BB8A52]'}`}>
                          {t.type === 'income' ? '+' : '-'}{formatIdr(t.amount)}
                        </td>
                        <td className="py-2.5 pr-3">
                          <div className="uppercase font-mono">{t.paymentStatus || 'paid'}</div>
                          <div className="text-[11px] text-[#5B6D62] uppercase">{t.status}</div>
                        </td>
                        <td className="py-2.5 text-right" onClick={(e) => e.stopPropagation()}>
                          <div className="inline-flex items-center gap-2">
                            <button type="button" onClick={() => setSelectedTx(t)} className="text-[#0C3B2E] dark:text-[#86C390] hover:underline inline-flex items-center gap-1">
                              <Eye className="w-3 h-3" /> Detail
                            </button>
                            {t.status === 'draft' && canWriteFinance && (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingDraft(t);
                                  setTxModalOpen(true);
                                }}
                                title="Edit Draft Transaksi"
                                className="inline-flex items-center gap-1 text-[#BB8A52] font-semibold hover:underline"
                              >
                                <Edit2 className="w-3 h-3" />
                                Edit
                              </button>
                            )}
                            {canDeleteRecords && (
                              <button
                                type="button"
                                onClick={() =>
                                  setDeleteTarget({
                                    collection: 'transactions',
                                    docId: t.id,
                                    label: `${t.txNumber || t.id.slice(-8)} · ${t.category} (${formatIdr(t.amount)})`,
                                  })
                                }
                                title="Hapus Transaksi"
                                aria-label="Hapus Transaksi"
                                className="p-1 rounded text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {totalPages > 1 && (
                <div className="mt-4 flex items-center justify-between text-xs">
                  <span>Halaman {page} dari {totalPages}</span>
                  <div className="flex gap-2">
                    <button type="button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="px-3 py-1 rounded border disabled:opacity-40">Prev</button>
                    <button type="button" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)} className="px-3 py-1 rounded border disabled:opacity-40">Next</button>
                  </div>
                </div>
              )}
            </>
          )}
        </PanelCard>
      )}

      {/* 4. JURNAL UMUM */}
      {subTab === 'jurnal_umum' && (
        <PanelCard
          title="Daftar Jurnal Umum"
          subtitle={`Total Debit ${formatIdr(journalTotals.debit)} · Kredit ${formatIdr(journalTotals.credit)}`}
        >
          <div className="space-y-4">
            <TableToolbar
              searchQuery={journalSearch}
              onSearchChange={setJournalSearch}
              searchPlaceholder="Cari referensi, uraian, atau nama akun..."
              sortValue={journalSort}
              onSortChange={setJournalSort}
              sortOptions={DEFAULT_SORT_OPTIONS}
              filters={[
                {
                  id: 'entryType',
                  label: 'Tipe',
                  value: journalTypeFilter,
                  onChange: setJournalTypeFilter,
                  options: [
                    { value: 'all', label: 'Semua Tipe' },
                    { value: 'general', label: 'Jurnal Umum' },
                    { value: 'adjusting', label: 'Penyesuaian' },
                    { value: 'correcting', label: 'Koreksi' },
                    { value: 'auto', label: 'Otomatis Transaksi' },
                  ],
                },
              ]}
              onResetFilters={() => {
                setJournalSearch('');
                setJournalSort('newest');
                setJournalTypeFilter('all');
              }}
              totalCount={journals.length}
              filteredCount={filteredJournals.length}
              entityLabel="jurnal"
              canAdd={canControlFinance}
              addButtonLabel="Posting Jurnal Manual"
              onAddClick={() => setJournalFormModal({ open: true, editing: null })}
            />

            <DataTable
              data={filteredJournals}
              columns={journalColumns}
              canEdit={canControlFinance}
              canDelete={canDeleteRecords}
              canEditRow={(j) => j.entryType !== 'auto' && !j.linkedTxId}
              canDeleteRow={(j) => j.entryType !== 'auto' && !j.linkedTxId}
              onEdit={(row) => setJournalFormModal({ open: true, editing: row })}
              onDelete={(row) =>
                setDeleteTarget({
                  collection: 'journal_entries',
                  docId: row.id,
                  label: `${row.reference} · ${row.description}`,
                })
              }
              emptyTitle="Belum Ada Jurnal Umum"
              emptyDescription="Posting jurnal manual atau catat transaksi untuk membentuk buku jurnal otomatis."
              emptyActionLabel={canControlFinance ? 'Posting Jurnal Manual' : undefined}
              onEmptyAction={
                canControlFinance ? () => setJournalFormModal({ open: true, editing: null }) : undefined
              }
            />
          </div>
        </PanelCard>
      )}

      {/* 5. BUKU BESAR */}
      {subTab === 'buku_besar' && (
        <PanelCard
          title="Buku Besar (General Ledger)"
          subtitle="Mutasi Debit, Kredit, dan Saldo Berjalan per Akun COA"
          action={
            <div className="w-60">
              <SearchableDropdown
                size="sm"
                value={ledgerAccountFilter}
                onChange={(val) => setLedgerAccountFilter(val)}
                options={[
                  { value: 'all', label: `Semua Akun (${ledgerAccounts.length})` },
                  ...ledgerAccounts.map((acc) => ({ value: acc, label: acc })),
                ]}
                placeholder="Pilih akun COA..."
                searchPlaceholder="Cari akun COA..."
                ariaLabel="Filter akun buku besar"
              />
            </div>
          }
        >
          {ledgerLines.length === 0 ? (
            <EmptyState title="Buku Besar Kosong" description="Belum ada posting jurnal pada akun terpilih." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-[#EBF0EC] dark:border-[#183025] text-[#5B6D62]">
                    <th className="py-2 pr-3">Tanggal</th>
                    <th className="py-2 pr-3">Ref</th>
                    <th className="py-2 pr-3">Akun</th>
                    <th className="py-2 pr-3">Deskripsi</th>
                    <th className="py-2 pr-3 text-right">Debit</th>
                    <th className="py-2 pr-3 text-right">Kredit</th>
                    <th className="py-2 text-right">Saldo Berjalan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EBF0EC] dark:divide-[#183025]">
                  {ledgerLines.map((r, i) => (
                    <tr key={i}>
                      <td className="py-2 pr-3 font-mono">{r.date}</td>
                      <td className="py-2 pr-3 font-mono">{r.ref}</td>
                      <td className="py-2 pr-3 font-medium">{r.accountName}</td>
                      <td className="py-2 pr-3 text-[#5B6D62]">{r.desc}</td>
                      <td className="py-2 pr-3 text-right font-mono">{r.debit > 0 ? formatIdr(r.debit) : '-'}</td>
                      <td className="py-2 pr-3 text-right font-mono">{r.credit > 0 ? formatIdr(r.credit) : '-'}</td>
                      <td className="py-2 text-right font-mono font-semibold">{formatIdr(r.running)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </PanelCard>
      )}

      {/* 6. NERACA SALDO */}
      {subTab === 'neraca_saldo' && (
        <PanelCard
          title="Neraca Saldo (Trial Balance)"
          subtitle={journalTotals.balanced ? 'Seimbang: Total Debit = Total Kredit' : 'Peringatan: Ada selisih antara Debit dan Kredit'}
          action={
            <button
              type="button"
              onClick={() =>
                handleExportStatementPdf(
                  'Neraca Saldo',
                  ['Kode', 'Akun', 'Debit', 'Kredit'],
                  trialBalance.map((r) => [r.accountCode, r.accountName, formatIdr(r.debit), formatIdr(r.credit)]),
                )
              }
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#0C3B2E] text-white text-xs font-semibold"
            >
              <FileText className="w-3.5 h-3.5" />
              Ekspor PDF
            </button>
          }
        >
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-[#EBF0EC] dark:border-[#183025] text-[#5B6D62]">
                  <th className="py-2 pr-3">Kode</th>
                  <th className="py-2 pr-3">Nama Akun</th>
                  <th className="py-2 pr-3 text-right">Debit</th>
                  <th className="py-2 pr-3 text-right">Kredit</th>
                  <th className="py-2 text-right">Saldo Bersih</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EBF0EC] dark:divide-[#183025]">
                {trialBalance.map((r) => (
                  <tr key={`${r.accountCode}-${r.accountName}`}>
                    <td className="py-2 pr-3 font-mono">{r.accountCode}</td>
                    <td className="py-2 pr-3 font-medium">{r.accountName}</td>
                    <td className="py-2 pr-3 text-right font-mono">{formatIdr(r.debit)}</td>
                    <td className="py-2 pr-3 text-right font-mono">{formatIdr(r.credit)}</td>
                    <td className="py-2 text-right font-mono font-semibold">{formatIdr(r.balance)}</td>
                  </tr>
                ))}
                <tr className="bg-[#F6F8F6] dark:bg-[#11241B] font-bold">
                  <td colSpan={2} className="py-2.5 pr-3">TOTAL NERACA SALDO</td>
                  <td className="py-2.5 pr-3 text-right font-mono">{formatIdr(journalTotals.debit)}</td>
                  <td className="py-2.5 pr-3 text-right font-mono">{formatIdr(journalTotals.credit)}</td>
                  <td className="py-2.5 text-right font-mono">{journalTotals.balanced ? 'SEIMBANG' : 'SELISIH'}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </PanelCard>
      )}

      {/* 7. LAPORAN LABA RUGI */}
      {subTab === 'laba_rugi' && (
        <PanelCard
          title="Laporan Laba Rugi (Income Statement)"
          subtitle="Pendapatan usaha, beban produksi langsung, OPEX, penyusutan & laba/rugi bersih"
          action={
            <button
              type="button"
              onClick={() =>
                handleExportStatementPdf(
                  'Laporan Laba Rugi',
                  ['Pos Laporan', 'Nilai'],
                  [
                    ['Pendapatan Penjualan', formatIdr(summary.salesRevenue)],
                    ['Pendapatan Lainnya', formatIdr(summary.otherIncome)],
                    ['Total Pendapatan', formatIdr(summary.totalRevenue)],
                    ['Beban Operasional (OPEX)', formatIdr(summary.totalOpex)],
                    ['Laba Kotor', formatIdr(summary.grossProfit)],
                    ['Penyusutan Aset Bulanan', formatIdr(summary.monthlyDepreciation)],
                    ['Laba / Rugi Bersih', formatIdr(summary.netProfit)],
                  ],
                )
              }
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#0C3B2E] text-white text-xs font-semibold"
            >
              <FileText className="w-3.5 h-3.5" />
              Ekspor PDF
            </button>
          }
        >
          <div className="space-y-2 text-xs max-w-2xl">
            <div className="flex justify-between py-2 border-b"><span>Pendapatan Penjualan (Tiramo Revenue)</span><span className="font-mono font-semibold">{formatIdr(summary.salesRevenue)}</span></div>
            <div className="flex justify-between py-2 border-b"><span>Pendapatan Usaha Lainnya</span><span className="font-mono font-semibold">{formatIdr(summary.otherIncome)}</span></div>
            <div className="flex justify-between py-2 border-b font-bold text-[#0C3B2E] dark:text-[#86C390]"><span>Total Pendapatan</span><span className="font-mono">{formatIdr(summary.totalRevenue)}</span></div>
            <div className="flex justify-between py-2 border-b"><span>Total OPEX &amp; Beban Tenaga Kerja</span><span className="font-mono text-[#BB8A52]">({formatIdr(summary.totalOpex)})</span></div>
            <div className="flex justify-between py-2 border-b font-semibold"><span>Laba Kotor (Gross Profit)</span><span className="font-mono">{formatIdr(summary.grossProfit)}</span></div>
            <div className="flex justify-between py-2 border-b"><span>Beban Penyusutan Aset Tetap</span><span className="font-mono text-[#BB8A52]">({formatIdr(summary.monthlyDepreciation)})</span></div>
            <div className={`flex justify-between py-3 text-sm font-bold rounded-lg px-3 ${summary.netProfit >= 0 ? 'bg-[#EAF2EC] dark:bg-[#142B21] text-[#0C3B2E] dark:text-[#86C390]' : 'bg-red-50 dark:bg-red-950/30 text-red-700'}`}>
              <span>Laba / Rugi Bersih</span>
              <span className="font-mono">{formatIdr(summary.netProfit)}</span>
            </div>
          </div>
        </PanelCard>
      )}

      {/* 8. NERACA (BALANCE SHEET) */}
      {subTab === 'neraca' && (
        <PanelCard title="Neraca Keuangan (Balance Sheet)" subtitle="Posisi Aset Lancar, Aset Tetap, Kewajiban, dan Ekuitas Tenant">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 text-xs">
            <div className="space-y-2 p-4 rounded-xl border border-[#E2E8E3] dark:border-[#1B3529]">
              <div className="font-bold text-sm text-[#0C3B2E] dark:text-[#EAF3ED]">AKTIVA (ASET)</div>
              <div className="flex justify-between py-1.5 border-b"><span>Kas &amp; Setara Kas</span><span className="font-mono">{formatIdr(summary.cashBalance)}</span></div>
              <div className="flex justify-between py-1.5 border-b"><span>Piutang Usaha Aktif</span><span className="font-mono">{formatIdr(arAp.totalReceivables)}</span></div>
              <div className="flex justify-between py-1.5 border-b"><span>Nilai Persediaan Gudang</span><span className="font-mono">{formatIdr(inventoryValue)}</span></div>
              <div className="flex justify-between py-1.5 border-b"><span>Aset Tetap (Nilai Perolehan)</span><span className="font-mono">{formatIdr(totalAssetCost)}</span></div>
              <div className="flex justify-between py-2 font-bold text-[#0C3B2E] dark:text-[#86C390]">
                <span>Total Aset Bruto</span>
                <span className="font-mono">{formatIdr(summary.cashBalance + arAp.totalReceivables + inventoryValue + totalAssetCost)}</span>
              </div>
            </div>

            <div className="space-y-2 p-4 rounded-xl border border-[#E2E8E3] dark:border-[#1B3529]">
              <div className="font-bold text-sm text-[#0C3B2E] dark:text-[#EAF3ED]">KEWAJIBAN &amp; EKUITAS</div>
              <div className="flex justify-between py-1.5 border-b"><span>Utang Usaha &amp; Upah Belum Dibayar</span><span className="font-mono">{formatIdr(arAp.totalPayables)}</span></div>
              <div className="flex justify-between py-1.5 border-b"><span>Modal Disetor Investor</span><span className="font-mono">{formatIdr(investorCapital)}</span></div>
              <div className="flex justify-between py-1.5 border-b"><span>Laba Periode Berjalan</span><span className="font-mono">{formatIdr(summary.netProfit)}</span></div>
              <div className="flex justify-between py-2 font-bold text-[#0C3B2E] dark:text-[#86C390]">
                <span>Total Kewajiban &amp; Ekuitas</span>
                <span className="font-mono">{formatIdr(arAp.totalPayables + investorCapital + summary.netProfit)}</span>
              </div>
            </div>
          </div>
        </PanelCard>
      )}

      {/* 9. ARUS KAS */}
      {subTab === 'arus_kas' && (
        <PanelCard title="Laporan Arus Kas (Cash Flow Statement)" subtitle="Aktivitas Operasi, Investasi CAPEX, dan Pendanaan Modal">
          <div className="space-y-2 text-xs max-w-2xl">
            <div className="flex justify-between py-2 border-b"><span>Arus Kas Masuk Penjualan &amp; Pemasukan</span><span className="font-mono text-[#16794B]">{formatIdr(summary.totalRevenue - arAp.totalReceivables)}</span></div>
            <div className="flex justify-between py-2 border-b"><span>Arus Kas Keluar OPEX &amp; Payroll</span><span className="font-mono text-[#BB8A52]">({formatIdr(summary.totalOpex)})</span></div>
            <div className="flex justify-between py-2 border-b"><span>Arus Kas Aktivitas Investasi (CAPEX)</span><span className="font-mono text-[#BB8A52]">({formatIdr(summary.totalCapexSpent)})</span></div>
            <div className="flex justify-between py-2 border-b"><span>Arus Kas Aktivitas Pendanaan (Modal Investor)</span><span className="font-mono">{formatIdr(investorCapital)}</span></div>
            <div className="flex justify-between py-3 px-3 rounded-lg bg-[#EAF2EC] dark:bg-[#142B21] font-bold text-sm text-[#0C3B2E] dark:text-[#86C390]">
              <span>Saldo Kas Operasional Terhitung</span>
              <span className="font-mono">{formatIdr(summary.cashBalance)}</span>
            </div>
          </div>
        </PanelCard>
      )}

      {/* 10. PIUTANG */}
      {subTab === 'piutang' && (
        <PanelCard title="Daftar Piutang Usaha & Penjualan" subtitle={`Total Piutang Belum Lunas: ${formatIdr(arAp.totalReceivables)}`}>
          {arAp.receivables.length === 0 ? (
            <EmptyState title="Tidak Ada Piutang Aktif" description="Seluruh tagihan penjualan dan pemasukan telah lunas." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-[#EBF0EC] dark:border-[#183025] text-[#5B6D62]">
                    <th className="py-2 pr-3">Referensi</th>
                    <th className="py-2 pr-3">Tanggal</th>
                    <th className="py-2 pr-3">Pelanggan</th>
                    <th className="py-2 pr-3 text-right">Total</th>
                    <th className="py-2 pr-3 text-right">Sisa Piutang</th>
                    <th className="py-2 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EBF0EC] dark:divide-[#183025]">
                  {arAp.receivables.map((r) => (
                    <tr key={`${r.source}-${r.id}`}>
                      <td className="py-2.5 pr-3 font-mono font-semibold">{r.ref}</td>
                      <td className="py-2.5 pr-3 font-mono">{r.date}</td>
                      <td className="py-2.5 pr-3">{r.party}</td>
                      <td className="py-2.5 pr-3 text-right font-mono">{formatIdr(r.total)}</td>
                      <td className="py-2.5 pr-3 text-right font-mono font-semibold text-[#BB8A52]">{formatIdr(r.remaining)}</td>
                      <td className="py-2.5 text-right">
                        {canWriteFinance && (
                          <button
                            type="button"
                            onClick={() => {
                              setSettleTarget({ id: r.id, source: r.source, ref: r.ref, party: r.party, remaining: r.remaining, kind: 'receivable' });
                              setSettleAmt(String(r.remaining));
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#0C3B2E] text-white font-semibold"
                          >
                            <CreditCard className="w-3 h-3" />
                            Catat Pelunasan
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </PanelCard>
      )}

      {/* 11. UTANG */}
      {subTab === 'utang' && (
        <PanelCard title="Daftar Utang Usaha & Upah Pekerja" subtitle={`Total Kewajiban Belum Dibayar: ${formatIdr(arAp.totalPayables)}`}>
          {arAp.payables.length === 0 ? (
            <EmptyState title="Tidak Ada Utang Aktif" description="Seluruh utang pembelian dan slip upah telah dibayarkan." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-[#EBF0EC] dark:border-[#183025] text-[#5B6D62]">
                    <th className="py-2 pr-3">Referensi</th>
                    <th className="py-2 pr-3">Tanggal</th>
                    <th className="py-2 pr-3">Vendor / Penerima</th>
                    <th className="py-2 pr-3 text-right">Total</th>
                    <th className="py-2 pr-3 text-right">Sisa Utang</th>
                    <th className="py-2 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EBF0EC] dark:divide-[#183025]">
                  {arAp.payables.map((p) => (
                    <tr key={`${p.source}-${p.id}`}>
                      <td className="py-2.5 pr-3 font-mono font-semibold">{p.ref}</td>
                      <td className="py-2.5 pr-3 font-mono">{p.date}</td>
                      <td className="py-2.5 pr-3">{p.party}</td>
                      <td className="py-2.5 pr-3 text-right font-mono">{formatIdr(p.total)}</td>
                      <td className="py-2.5 pr-3 text-right font-mono font-semibold text-red-600">{formatIdr(p.remaining)}</td>
                      <td className="py-2.5 text-right">
                        {canWriteFinance && (
                          <button
                            type="button"
                            onClick={() => {
                              setSettleTarget({ id: p.id, source: p.source, ref: p.ref, party: p.party, remaining: p.remaining, kind: 'payable' });
                              setSettleAmt(String(p.remaining));
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#0C3B2E] text-white font-semibold"
                          >
                            <CreditCard className="w-3 h-3" />
                            Bayar Utang
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </PanelCard>
      )}

      {/* 12. REKONSILIASI */}
      {subTab === 'rekonsiliasi' && (
        <PanelCard title="Rekonsiliasi Otomatis Buku Kas & Jurnal" subtitle="Pemeriksaan keseimbangan Debit/Kredit, kas riil, piutang & utang">
          <div className="space-y-3 text-xs max-w-2xl">
            <div className="flex justify-between py-2 border-b"><span>Total Debit vs Kredit Jurnal</span><span className={`font-mono font-semibold ${journalTotals.balanced ? 'text-[#16794B]' : 'text-red-600'}`}>{journalTotals.balanced ? 'SEIMBANG' : 'TIDAK SEIMBANG'} ({formatIdr(journalTotals.debit)})</span></div>
            <div className="flex justify-between py-2 border-b"><span>Saldo Kas Operasional Terhitung</span><span className="font-mono font-semibold">{formatIdr(summary.cashBalance)}</span></div>
            <div className="flex justify-between py-2 border-b"><span>Total Piutang Aktif (Transaksi + Penjualan)</span><span className="font-mono font-semibold">{formatIdr(arAp.totalReceivables)}</span></div>
            <div className="flex justify-between py-2"><span>Total Utang Aktif (Transaksi + Upah Pending)</span><span className="font-mono font-semibold">{formatIdr(arAp.totalPayables)}</span></div>
          </div>
        </PanelCard>
      )}

      {/* 13. CAPEX */}
      {subTab === 'capex' && (
        <PanelCard
          title="Register Aset CAPEX & Penyusutan Bulanan"
          subtitle={`Total Perolehan: ${formatIdr(totalAssetCost)} · Penyusutan Bulanan Total: ${formatIdr(monthlyDep)}`}
        >
          <div className="space-y-4">
            <TableToolbar
              searchQuery={capexSearch}
              onSearchChange={setCapexSearch}
              searchPlaceholder="Cari nama, kategori, kode, atau lokasi aset..."
              sortValue={capexSort}
              onSortChange={setCapexSort}
              sortOptions={DEFAULT_SORT_OPTIONS}
              filters={[
                {
                  id: 'condition',
                  label: 'Kondisi',
                  value: capexCondFilter,
                  onChange: setCapexCondFilter,
                  options: [
                    { value: 'all', label: 'Semua Kondisi' },
                    { value: 'good', label: 'Baik' },
                    { value: 'needs_maintenance', label: 'Perlu Perawatan' },
                    { value: 'damaged', label: 'Rusak' },
                  ],
                },
              ]}
              onResetFilters={() => {
                setCapexSearch('');
                setCapexSort('newest');
                setCapexCondFilter('all');
              }}
              totalCount={assets.length}
              filteredCount={filteredAssets.length}
              entityLabel="aset CAPEX"
              canAdd={canWriteFinance}
              addButtonLabel="Registrasi Aset CAPEX"
              onAddClick={() => setCapexFormModal({ open: true, editing: null })}
            />

            <DataTable
              data={filteredAssets}
              columns={capexColumns}
              canEdit={canWriteFinance}
              canDelete={canDeleteRecords}
              onEdit={(row) => setCapexFormModal({ open: true, editing: row })}
              onDelete={(row) =>
                setDeleteTarget({
                  collection: 'assets',
                  docId: row.id,
                  label: `${row.name} (${formatIdr(row.acquisitionCost)})`,
                  allowSoftDeactivate: true,
                })
              }
              emptyTitle="Belum Ada Aset CAPEX"
              emptyDescription="Daftarkan aset bangunan, peralatan, atau mesin produksi untuk memantau penyusutan."
              emptyActionLabel={canWriteFinance ? 'Registrasi Aset CAPEX' : undefined}
              onEmptyAction={
                canWriteFinance ? () => setCapexFormModal({ open: true, editing: null }) : undefined
              }
            />
          </div>
        </PanelCard>
      )}

      {/* 14. OPEX */}
      {subTab === 'opex' && (
        <PanelCard
          title="Budget vs Actual OPEX"
          subtitle="Pantau batas anggaran operasional siklus dan deteksi overbudget otomatis"
        >
          <div className="space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <KpiMetric
                label="Total Anggaran"
                value={formatIdr(summary.budgetTotal)}
                layoutId="kpi-acc-opex-budget"
                onClick={() => openAccountingDrilldown('opex_budget', 'kpi-acc-opex-budget')}
              />
              <KpiMetric
                label="Realisasi OPEX"
                value={formatIdr(summary.totalOpex)}
                tone={summary.totalOpex > summary.budgetTotal && summary.budgetTotal > 0 ? 'danger' : 'neutral'}
                layoutId="kpi-acc-opex-actual"
                onClick={() => openAccountingDrilldown('opex_actual', 'kpi-acc-opex-actual')}
              />
              <KpiMetric
                label="OPEX per KG"
                value={formatIdr(summary.totalHarvestKg > 0 ? summary.totalOpex / summary.totalHarvestKg : 0)}
                layoutId="kpi-acc-opex-perkg"
                onClick={() => openAccountingDrilldown('opex_per_kg', 'kpi-acc-opex-perkg')}
              />
            </div>

            <TableToolbar
              searchQuery={opexSearch}
              onSearchChange={setOpexSearch}
              searchPlaceholder="Cari kategori atau siklus anggaran..."
              sortValue={opexSort}
              onSortChange={setOpexSort}
              sortOptions={DEFAULT_SORT_OPTIONS}
              onResetFilters={() => {
                setOpexSearch('');
                setOpexSort('newest');
              }}
              totalCount={budgets.length}
              filteredCount={filteredBudgets.length}
              entityLabel="pos anggaran"
              canAdd={canControlFinance}
              addButtonLabel="Tambah Anggaran OPEX"
              onAddClick={() => setOpexFormModal({ open: true, editing: null })}
            />

            <DataTable
              data={filteredBudgets}
              columns={opexColumns}
              canEdit={canControlFinance}
              canDelete={canDeleteRecords}
              onEdit={(row) => setOpexFormModal({ open: true, editing: row })}
              onDelete={(row) =>
                setDeleteTarget({
                  collection: 'opex_budgets',
                  docId: row.id,
                  label: `${row.category} · Siklus ${row.cycle}`,
                })
              }
              emptyTitle="Belum Ada Anggaran OPEX"
              emptyDescription="Tetapkan plafon anggaran per kategori biaya untuk memantau realisasi OPEX."
              emptyActionLabel={canControlFinance ? 'Tambah Anggaran OPEX' : undefined}
              onEmptyAction={
                canControlFinance ? () => setOpexFormModal({ open: true, editing: null }) : undefined
              }
            />
          </div>
        </PanelCard>
      )}

      {/* 15. PERIODE AKUNTANSI */}
      {subTab === 'periode' && (
        <PanelCard
          title="Financial Period Locking"
          subtitle="Kunci periode yang telah tutup buku untuk menjaga integritas laporan"
        >
          <div className="space-y-4">
            <TableToolbar
              searchQuery={periodSearch}
              onSearchChange={setPeriodSearch}
              searchPlaceholder="Cari nama periode atau petugas..."
              sortValue={periodSort}
              onSortChange={setPeriodSort}
              sortOptions={[
                { value: 'newest', label: 'Periode Terbaru' },
                { value: 'oldest', label: 'Periode Terlama' },
              ]}
              filters={[
                {
                  id: 'status',
                  label: 'Status',
                  value: periodStatusFilter,
                  onChange: setPeriodStatusFilter,
                  options: [
                    { value: 'all', label: 'Semua Status' },
                    { value: 'locked', label: 'Terkunci' },
                    { value: 'open', label: 'Terbuka' },
                  ],
                },
              ]}
              onResetFilters={() => {
                setPeriodSearch('');
                setPeriodSort('newest');
                setPeriodStatusFilter('all');
              }}
              totalCount={periods.length}
              filteredCount={filteredPeriods.length}
              entityLabel="periode"
              canAdd={canControlFinance}
              addButtonLabel="Kunci Periode Baru"
              onAddClick={() => setPeriodFormModal({ open: true, editing: null })}
            />

            <DataTable
              data={filteredPeriods}
              columns={periodColumns}
              canEdit={canControlFinance}
              canDelete={canDeleteRecords}
              onEdit={(row) => setPeriodFormModal({ open: true, editing: row })}
              onDelete={(row) =>
                setDeleteTarget({
                  collection: 'financial_periods',
                  docId: row.id,
                  label: `Periode ${row.periodName} (${row.startDate} → ${row.endDate})`,
                })
              }
              emptyTitle="Semua Periode Terbuka"
              emptyDescription="Belum ada periode akuntansi yang dicatat atau dikunci."
              emptyActionLabel={canControlFinance ? 'Kunci Periode Baru' : undefined}
              onEmptyAction={
                canControlFinance ? () => setPeriodFormModal({ open: true, editing: null }) : undefined
              }
            />
          </div>
        </PanelCard>
      )}

      {/* 16. PENGATURAN AKUNTANSI & MIGRASI DATA LEGACY */}
      {subTab === 'pengaturan' && (
        <div className="space-y-6">
          <PanelCard title="Konfigurasi Jenis Transaksi, Satuan & Ambang Approval" subtitle="Tersimpan pada master data tenant & langsung memengaruhi Input Transaksi 13-Field">
            <div className="space-y-4 text-xs">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">Satuan Item (pisahkan koma)</label>
                  <input
                    value={cfgState.units.join(', ')}
                    onChange={(e) =>
                      setCfgState((prev) => ({
                        ...prev,
                        units: e.target.value.split(',').map((s) => s.trim()).filter(Boolean),
                      }))
                    }
                    className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Akun Kas &amp; Bank (pisahkan koma)</label>
                  <input
                    value={cfgState.cashAccounts.join(', ')}
                    onChange={(e) =>
                      setCfgState((prev) => ({
                        ...prev,
                        cashAccounts: e.target.value.split(',').map((s) => s.trim()).filter(Boolean),
                      }))
                    }
                    className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent"
                  />
                </div>
              </div>
              <div className="max-w-xs">
                <label className="block font-medium mb-1">Wajib Approval di Atas Nominal (IDR, 0 = nonaktif)</label>
                <input
                  type="number"
                  min="0"
                  value={cfgState.requireApprovalAbove}
                  onChange={(e) => setCfgState((prev) => ({ ...prev, requireApprovalAbove: Number(e.target.value || 0) }))}
                  className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono"
                />
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left">
                  <thead>
                    <tr className="border-b border-[#EBF0EC] dark:border-[#183025] text-[#5B6D62]">
                      <th className="py-1.5 pr-3">Jenis</th>
                      <th className="py-1.5 pr-3">Akun Debit</th>
                      <th className="py-1.5 pr-3">Akun Kredit</th>
                      <th className="py-1.5 text-center">Aktif</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EBF0EC] dark:divide-[#183025]">
                    {cfgState.txTypes.map((tt, idx) => (
                      <tr key={tt.code || tt.kind}>
                        <td className="py-2 pr-3 font-medium">
                          <span className="font-mono text-[11px] font-bold text-[#0C3B2E] dark:text-[#86C390] mr-1.5">
                            {tt.code}
                          </span>
                          {tt.label}
                        </td>
                        <td className="py-2 pr-3 font-mono text-[#5B6D62]">{tt.debitAccountCode} - {tt.debitAccountName}</td>
                        <td className="py-2 pr-3 font-mono text-[#5B6D62]">{tt.creditAccountCode} - {tt.creditAccountName}</td>
                        <td className="py-2 text-center">
                          <input
                            type="checkbox"
                            checked={tt.active}
                            onChange={(e) =>
                              setCfgState((prev) => ({
                                ...prev,
                                txTypes: prev.txTypes.map((x, i) => (i === idx ? { ...x, active: e.target.checked } : x)),
                              }))
                            }
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <MotionButton
                type="button"
                onClick={() => void handleSaveAccountingConfig()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0C3B2E] text-white font-semibold"
              >
                <Save className="w-3.5 h-3.5" />
                Simpan Pengaturan Akuntansi
              </MotionButton>
            </div>
          </PanelCard>

          <PanelCard
            title="Migrasi Non-Destruktif Transaksi Legacy"
            subtitle="Memperkaya transaksi lama ke format 13-field tanpa mengubah angka, tanggal, atau jurnal yang sudah ada"
          >
            <div className="space-y-3 text-xs">
              <div className="flex flex-wrap gap-2">
                <MotionButton
                  type="button"
                  disabled={migrating}
                  onClick={() => void handleLegacyMigration(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] font-medium"
                >
                  <DatabaseZap className="w-3.5 h-3.5 text-[#6D9773]" />
                  Simulasi Audit Migrasi (Dry Run)
                </MotionButton>
                <MotionButton
                  type="button"
                  disabled={migrating}
                  onClick={() => void handleLegacyMigration(false)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0C3B2E] text-white font-semibold"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Jalankan Migrasi Aman
                </MotionButton>
              </div>
              {migrationPreview && (
                <div className="p-3 rounded-lg bg-[#F6F8F6] dark:bg-[#11241B] border border-[#E2E8E3] dark:border-[#1B3529]">
                  <div>Mode: <strong>{migrationPreview.dryRun ? 'Dry Run (Pratinjau)' : 'Selesai Diterapkan'}</strong></div>
                  <div>Total Diperiksa: <strong>{migrationPreview.totalScanned}</strong> · Sudah 13-Field: <strong>{migrationPreview.alreadyStructured}</strong> · {migrationPreview.dryRun ? 'Siap Diperkaya' : 'Berhasil Diperkaya'}: <strong>{migrationPreview.migratedCount}</strong></div>
                </div>
              )}
            </div>
          </PanelCard>
        </div>
      )}

      {/* Transaction Detail Modal */}
      <MotionModal
        open={Boolean(selectedTx)}
        onClose={() => setSelectedTx(null)}
        title={selectedTx ? `${selectedTx.txNumber || selectedTx.id} · ${selectedTx.category}` : ''}
        subtitle={selectedTx ? `${selectedTx.date} · Status ${selectedTx.status}` : undefined}
        maxWidthClass="max-w-xl"
      >
        {selectedTx && (
          <div className="space-y-4 text-xs">
            <div className="p-4 rounded-xl bg-[#F6F8F6] dark:bg-[#11241B] flex items-center justify-between gap-4">
              <div>
                <div className="text-[#5B6D62]">
                  Total Transaksi ({(() => {
                    const disp = resolveTxTypeDisplay(selectedTx, allMasterTxTypes);
                    return `${disp.code} — ${disp.name}`;
                  })()})
                </div>
                <div className="text-xl font-bold font-mono text-[#0C3B2E] dark:text-[#86C390]">
                  {formatIdr(selectedTx.amount)}
                </div>
              </div>
              <div className="text-right">
                <div className="uppercase font-mono font-semibold">{selectedTx.paymentStatus || 'paid'}</div>
                {typeof selectedTx.remainingAmount === 'number' && selectedTx.remainingAmount > 0 && (
                  <div className="text-[#BB8A52] font-mono">Sisa: {formatIdr(selectedTx.remainingAmount)}</div>
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div><span className="text-[#5B6D62]">Pemilik:</span> <strong>{selectedTx.ownerName || '-'}</strong></div>
              <div><span className="text-[#5B6D62]">Pihak Terkait:</span> <strong>{selectedTx.partyName || selectedTx.relatedParty || '-'}</strong></div>
              <div><span className="text-[#5B6D62]">Kas/Bank:</span> <strong>{selectedTx.cashAccount}</strong></div>
              <div><span className="text-[#5B6D62]">Metode:</span> <strong>{selectedTx.paymentMethod}</strong></div>
            </div>

            {selectedTx.items && selectedTx.items.length > 0 && (
              <table className="w-full text-left border-t border-b border-[#EBF0EC] dark:border-[#183025]">
                <thead>
                  <tr className="text-[#5B6D62]">
                    <th className="py-1.5">Item</th>
                    <th className="py-1.5 text-right">Qty</th>
                    <th className="py-1.5 text-right">Harga</th>
                    <th className="py-1.5 text-right">Subtotal</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EBF0EC] dark:divide-[#183025]">
                  {selectedTx.items.map((it, i) => (
                    <tr key={i}>
                      <td className="py-1.5">{it.productName}</td>
                      <td className="py-1.5 text-right font-mono">{it.quantity} {it.unit}</td>
                      <td className="py-1.5 text-right font-mono">{formatIdr(it.unitPrice)}</td>
                      <td className="py-1.5 text-right font-mono">{formatIdr(it.lineTotal)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            <div className="text-[#5B6D62]">Deskripsi: <strong className="text-[#111C17] dark:text-[#EDF3EF]">{selectedTx.description}</strong></div>

            <div className="flex flex-wrap justify-end gap-2 pt-2">
              {selectedTx.status === 'posted' && (selectedTx.remainingAmount || 0) > 0 && canWriteFinance && (
                <MotionButton
                  type="button"
                  onClick={() => {
                    setSettleTarget({
                      id: selectedTx.id,
                      source: 'transaction',
                      ref: selectedTx.txNumber || selectedTx.id,
                      party: selectedTx.partyName || '-',
                      remaining: selectedTx.remainingAmount || selectedTx.amount,
                      kind: isReceivableOriginTx(selectedTx) ? 'receivable' : 'payable',
                    });
                    setSettleAmt(String(selectedTx.remainingAmount || selectedTx.amount));
                    setSelectedTx(null);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0C3B2E] text-white font-semibold"
                >
                  <CreditCard className="w-3.5 h-3.5" />
                  Catat Pembayaran
                </MotionButton>
              )}
              {selectedTx.status === 'posted' && canControlFinance && (
                <MotionButton
                  type="button"
                  onClick={() => void handleReverseTx(selectedTx)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-red-300 text-red-700 dark:border-red-800 dark:text-red-300 font-semibold"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Jurnal Koreksi (Reversal)
                </MotionButton>
              )}
            </div>
          </div>
        )}
      </MotionModal>

      {/* Settlement Modal */}
      <MotionModal
        open={Boolean(settleTarget)}
        onClose={() => setSettleTarget(null)}
        hasUnsavedChanges={Boolean(settleNotes.trim())}
        title={settleTarget ? `Pelunasan ${settleTarget.kind === 'receivable' ? 'Piutang' : 'Utang'} · ${settleTarget.ref}` : ''}
        subtitle={settleTarget ? `${settleTarget.party} · Sisa tagihan ${formatIdr(settleTarget.remaining)}` : undefined}
        maxWidthClass="max-w-md"
      >
        {settleTarget && (
          <form onSubmit={handleSettleSubmit} className="space-y-3 text-xs">
            <div>
              <label className="block font-medium mb-1">Nominal Pembayaran (IDR)</label>
              <input
                type="number"
                required
                min="1"
                max={settleTarget.remaining}
                value={settleAmt}
                onChange={(e) => setSettleAmt(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <SearchableDropdown
                value={settleAcc}
                onChange={(val) => setSettleAcc(val)}
                options={accountingConfig.cashAccounts.map((acc) => ({
                  value: acc,
                  label: acc,
                }))}
                placeholder="Pilih akun kas..."
                searchPlaceholder="Cari akun kas..."
                ariaLabel="Akun kas pelunasan"
              />
              <SearchableDropdown
                value={settleMethod}
                onChange={(val) => setSettleMethod(val)}
                options={paymentMethods.map((pm) => ({
                  value: pm.name,
                  label: pm.name,
                }))}
                placeholder="Pilih metode..."
                searchPlaceholder="Cari metode..."
                ariaLabel="Metode pembayaran pelunasan"
              />
            </div>
            <input value={settleNotes} onChange={(e) => setSettleNotes(e.target.value)} placeholder="Catatan pelunasan..." className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setSettleTarget(null)} className="px-4 py-2 rounded-full border border-[#D4DFD7] dark:border-[#244435]">Batal</button>
              <MotionButton type="submit" motionState={settling ? 'loading' : 'idle'} className="px-5 py-2 rounded-full bg-[#0C3B2E] text-white font-semibold">
                Simpan Pembayaran
              </MotionButton>
            </div>
          </form>
        )}
      </MotionModal>

      {/* Modal Tambah Transaksi 13-Field */}
      <MotionModal
        open={txModalOpen}
        onClose={() => setTxModalOpen(false)}
        title="Catat Transaksi Keuangan Terstruktur"
        subtitle="Otomatis menghitung total item dan membuat jurnal double-entry"
        maxWidthClass="max-w-4xl"
      >
        <StructuredTransactionForm
          tenantId={tenantId}
          uid={uid}
          userEmail={userEmail}
          userDisplayName={userDisplayName}
          role={role}
          accountingConfig={accountingConfig}
          masterItems={masterItems}
          baglogs={baglogs}
          inventory={inventory}
          employees={employees}
          customers={customers}
          suppliers={suppliers}
          investors={investors}
          periods={periods}
          editingDraft={editingDraft}
          onCancelEdit={() => {
            setEditingDraft(null);
            setTxModalOpen(false);
          }}
          onSaved={async () => {
            await onRefresh();
            setTxModalOpen(false);
          }}
          onNotify={onNotify}
        />
      </MotionModal>

      {/* Universal Form: Jurnal Manual Seimbang */}
      <UniversalFormModal
        open={journalFormModal.open}
        mode={journalFormModal.editing ? 'edit' : 'create'}
        title={
          journalFormModal.editing
            ? `Edit Jurnal · ${journalFormModal.editing.reference}`
            : 'Posting Jurnal Manual Seimbang'
        }
        subtitle="Total Debit dan Kredit wajib seimbang sebelum diposting"
        fields={journalFields}
        initialValues={
          journalFormModal.editing
            ? {
                date: journalFormModal.editing.date,
                entryType: journalFormModal.editing.entryType,
                reference: journalFormModal.editing.reference,
                amount: journalFormModal.editing.debitTotal,
                debitAccount:
                  journalFormModal.editing.lines?.[0]?.accountName || '5201 - Biaya Operasional',
                creditAccount:
                  journalFormModal.editing.lines?.[1]?.accountName || '1101 - Kas Operasional',
                description: journalFormModal.editing.description,
              }
            : {
                date: todayIso(),
                entryType: 'general',
                reference: '',
                amount: '',
                debitAccount: '5201 - Biaya Operasional',
                creditAccount: '1101 - Kas Operasional',
                description: '',
              }
        }
        onClose={() => setJournalFormModal({ open: false, editing: null })}
        onSubmit={async (vals, idempotencyKey) => {
          const editing = journalFormModal.editing;
          const tid = showLoading(STANDARD_TOAST_MESSAGES.loading);
          try {
            const amt = Number(vals.amount || 0);
            const debitName = String(vals.debitAccount || '').trim();
            const creditName = String(vals.creditAccount || '').trim();
            await saveCrudRecord({
              tenantId,
              collection: 'journal_entries',
              docId: editing?.id,
              idempotencyKey,
              payload: {
                date: String(vals.date || todayIso()),
                reference:
                  String(vals.reference || '').trim() ||
                  editing?.reference ||
                  `JRN-${Date.now().toString().slice(-5)}`,
                description: String(vals.description || '').trim(),
                entryType: String(vals.entryType || 'general'),
                status: 'posted',
                debitTotal: amt,
                creditTotal: amt,
                lines: [
                  {
                    accountCode: debitName.split(' - ')[0] || '5201',
                    accountName: debitName,
                    debit: amt,
                    credit: 0,
                  },
                  {
                    accountCode: creditName.split(' - ')[0] || '1101',
                    accountName: creditName,
                    debit: 0,
                    credit: amt,
                  },
                ],
              },
            });
            resolveToast(
              tid,
              editing ? STANDARD_TOAST_MESSAGES.updated : 'Jurnal seimbang berhasil diposting.',
              'success',
            );
            await onRefresh();
          } catch (err) {
            resolveToast(
              tid,
              err instanceof Error ? err.message : STANDARD_TOAST_MESSAGES.error,
              'error',
            );
            throw err;
          }
        }}
      />

      {/* Universal Form: Aset CAPEX */}
      <UniversalFormModal
        open={capexFormModal.open}
        mode={capexFormModal.editing ? 'edit' : 'create'}
        title={
          capexFormModal.editing
            ? `Edit Aset CAPEX · ${capexFormModal.editing.name}`
            : 'Registrasi Aset CAPEX Baru'
        }
        subtitle="Nilai perolehan & umur ekonomis untuk kalkulasi penyusutan garis lurus"
        fields={capexFields}
        initialValues={
          capexFormModal.editing
            ? {
                name: capexFormModal.editing.name,
                category: capexFormModal.editing.category,
                acquisitionDate: capexFormModal.editing.acquisitionDate,
                acquisitionCost: capexFormModal.editing.acquisitionCost,
                usefulLifeMonths: capexFormModal.editing.usefulLifeMonths,
                residualValue: capexFormModal.editing.residualValue,
                location: capexFormModal.editing.location,
                condition: capexFormModal.editing.condition,
              }
            : {
                name: '',
                category: assetCategories[0] || 'Bangunan Kumbung',
                acquisitionDate: todayIso(),
                acquisitionCost: '',
                usefulLifeMonths: 60,
                residualValue: 0,
                location: 'Kumbung 1',
                condition: 'good',
              }
        }
        onClose={() => setCapexFormModal({ open: false, editing: null })}
        onSubmit={async (vals, idempotencyKey) => {
          const editing = capexFormModal.editing;
          const tid = showLoading(STANDARD_TOAST_MESSAGES.loading);
          try {
            await saveCrudRecord({
              tenantId,
              collection: 'assets',
              docId: editing?.id,
              idempotencyKey,
              payload: {
                assetCode: editing?.assetCode || `AST-${Date.now().toString().slice(-4)}`,
                name: String(vals.name || '').trim(),
                category: String(vals.category || '').trim(),
                acquisitionDate: String(vals.acquisitionDate || todayIso()),
                acquisitionCost: Number(vals.acquisitionCost || 0),
                usefulLifeMonths: Number(vals.usefulLifeMonths || 60),
                residualValue: Number(vals.residualValue || 0),
                depreciationMethod: 'straight_line',
                condition: String(vals.condition || 'good'),
                status: editing?.status || 'active',
                nextMaintenanceDate: editing?.nextMaintenanceDate || todayIso(),
                maintenanceCostTotal: editing?.maintenanceCostTotal || 0,
                location: String(vals.location || '').trim(),
              },
            });
            resolveToast(
              tid,
              editing ? STANDARD_TOAST_MESSAGES.updated : STANDARD_TOAST_MESSAGES.created,
              'success',
            );
            await onRefresh();
          } catch (err) {
            resolveToast(
              tid,
              err instanceof Error ? err.message : STANDARD_TOAST_MESSAGES.error,
              'error',
            );
            throw err;
          }
        }}
      />

      {/* Universal Form: Anggaran OPEX */}
      <UniversalFormModal
        open={opexFormModal.open}
        mode={opexFormModal.editing ? 'edit' : 'create'}
        title={
          opexFormModal.editing
            ? `Edit Anggaran OPEX · ${opexFormModal.editing.category}`
            : 'Tambah Anggaran OPEX Siklus'
        }
        subtitle="Tetapkan plafon biaya operasional per kategori & siklus"
        fields={opexFields}
        initialValues={
          opexFormModal.editing
            ? {
                cycle: opexFormModal.editing.cycle,
                category: opexFormModal.editing.category,
                budgetAmount: opexFormModal.editing.budgetAmount,
                notes: opexFormModal.editing.notes || '',
              }
            : {
                cycle: todayIso().slice(0, 7),
                category: accountingConfig.categories[0]?.name || 'Operasional Kumbung',
                budgetAmount: '',
                notes: 'Anggaran OPEX siklus',
              }
        }
        onClose={() => setOpexFormModal({ open: false, editing: null })}
        onSubmit={async (vals, idempotencyKey) => {
          const editing = opexFormModal.editing;
          const tid = showLoading(STANDARD_TOAST_MESSAGES.loading);
          try {
            const cyc = String(vals.cycle || todayIso().slice(0, 7)).trim();
            await saveCrudRecord({
              tenantId,
              collection: 'opex_budgets',
              docId: editing?.id,
              idempotencyKey,
              payload: {
                cycle: cyc,
                period: cyc,
                category: String(vals.category || '').trim(),
                budgetAmount: Number(vals.budgetAmount || 0),
                notes: String(vals.notes || '').trim(),
              },
            });
            resolveToast(
              tid,
              editing ? STANDARD_TOAST_MESSAGES.updated : STANDARD_TOAST_MESSAGES.created,
              'success',
            );
            await onRefresh();
          } catch (err) {
            resolveToast(
              tid,
              err instanceof Error ? err.message : STANDARD_TOAST_MESSAGES.error,
              'error',
            );
            throw err;
          }
        }}
      />

      {/* Universal Form: Periode Akuntansi */}
      <UniversalFormModal
        open={periodFormModal.open}
        mode={periodFormModal.editing ? 'edit' : 'create'}
        title={
          periodFormModal.editing
            ? `Edit Periode · ${periodFormModal.editing.periodName}`
            : 'Kunci Periode Akuntansi'
        }
        subtitle="Transaksi reguler pada periode terkunci akan ditolak otomatis oleh server"
        fields={periodFields}
        initialValues={
          periodFormModal.editing
            ? {
                periodName: periodFormModal.editing.periodName,
                status: periodFormModal.editing.status,
                startDate: periodFormModal.editing.startDate,
                endDate: periodFormModal.editing.endDate,
              }
            : {
                periodName: todayIso().slice(0, 7),
                status: 'locked',
                startDate: `${todayIso().slice(0, 7)}-01`,
                endDate: todayIso(),
              }
        }
        onClose={() => setPeriodFormModal({ open: false, editing: null })}
        onSubmit={async (vals, idempotencyKey) => {
          const editing = periodFormModal.editing;
          const tid = showLoading(STANDARD_TOAST_MESSAGES.loading);
          try {
            await saveCrudRecord({
              tenantId,
              collection: 'financial_periods',
              docId: editing?.id,
              idempotencyKey,
              payload: {
                periodName: String(vals.periodName || '').trim(),
                startDate: String(vals.startDate || ''),
                endDate: String(vals.endDate || ''),
                status: String(vals.status || 'locked'),
                lockedBy: userEmail,
              },
            });
            resolveToast(
              tid,
              editing ? STANDARD_TOAST_MESSAGES.updated : `Periode ${vals.periodName} berhasil disimpan.`,
              'success',
            );
            await onRefresh();
          } catch (err) {
            resolveToast(
              tid,
              err instanceof Error ? err.message : STANDARD_TOAST_MESSAGES.error,
              'error',
            );
            throw err;
          }
        }}
      />

      {/* Delete Confirmation Modal */}
      <DeleteConfirmationModal
        open={Boolean(deleteTarget)}
        itemLabel={deleteTarget?.label}
        onCancel={() => setDeleteTarget(null)}
        onConfirmDelete={async () => {
          if (!deleteTarget) return;
          const tid = showLoading(STANDARD_TOAST_MESSAGES.loading);
          try {
            await deleteCrudRecord({
              tenantId,
              collection: deleteTarget.collection,
              docId: deleteTarget.docId,
              mode: 'hard',
            });
            resolveToast(tid, STANDARD_TOAST_MESSAGES.deleted, 'success');
            await onRefresh();
          } catch (err) {
            resolveToast(
              tid,
              err instanceof Error ? err.message : STANDARD_TOAST_MESSAGES.error,
              'error',
            );
            throw err;
          }
        }}
        onConfirmSoftDeactivate={
          deleteTarget?.allowSoftDeactivate
            ? async () => {
                if (!deleteTarget) return;
                const tid = showLoading(STANDARD_TOAST_MESSAGES.loading);
                try {
                  await deleteCrudRecord({
                    tenantId,
                    collection: deleteTarget.collection,
                    docId: deleteTarget.docId,
                    mode: 'soft',
                  });
                  resolveToast(tid, STANDARD_TOAST_MESSAGES.deactivated, 'success');
                  await onRefresh();
                } catch (err) {
                  resolveToast(
                    tid,
                    err instanceof Error ? err.message : STANDARD_TOAST_MESSAGES.error,
                    'error',
                  );
                  throw err;
                }
              }
            : undefined
        }
      />

      <KpiDrilldownModal data={drilldown} onClose={() => setDrilldown(null)} />
    </div>
  );
}
