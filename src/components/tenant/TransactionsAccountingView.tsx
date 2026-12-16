import React, { useEffect, useMemo, useState } from 'react';
import ExcelJS from 'exceljs';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  ArrowDownUp,
  CheckCircle2,
  CreditCard,
  DatabaseZap,
  Eye,
  FileSpreadsheet,
  FileText,
  Lock,
  Plus,
  RotateCcw,
  Save,
  Search,
} from 'lucide-react';
import type { AkuntansiSubId } from '../../config/navigation';
import { auth } from '../../firebase';
import { extractAccountingSettings, inferTransactionKind } from '../../lib/accountingConfig';
import {
  computeMonthlyDepreciation,
  computeReceivablesAndPayables,
  computeTrialBalance,
  type FinancialSummary,
} from '../../lib/financialEngine';
import { formatIdr, todayIso } from '../../lib/formatters';
import { useMotionSettings } from '../../context/MotionContext';
import { logTenantAudit } from '../../services/bootstrapService';
import { createTenantDoc, updateTenantDoc } from '../../services/tenantDataService';
import type {
  AccountingSettingsConfig,
  AssetRecord,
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
  TransactionKind,
  TransactionRecord,
} from '../../types/farmo';
import { EmptyState, KpiMetric, PanelCard } from '../ui/Primitives';
import { MotionButton, MotionModal } from '../motion/MotionPrimitives';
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
  const accountingConfig = useMemo(() => extractAccountingSettings(masterItems), [masterItems]);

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
  const [kindFilter, setKindFilter] = useState<'all' | TransactionKind>('all');
  const [payFilter, setPayFilter] = useState<'all' | 'paid' | 'partial' | 'unpaid' | 'overdue'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'posted' | 'draft' | 'pending_approval' | 'reversed'>('all');
  const [sortAsc, setSortAsc] = useState(false);
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 15;

  // Manual Journal form
  const [jDate, setJDate] = useState(todayIso());
  const [jRef, setJRef] = useState('');
  const [jDesc, setJDesc] = useState('');
  const [jDebitAcc, setJDebitAcc] = useState('5201 - Biaya Operasional');
  const [jCreditAcc, setJCreditAcc] = useState('1101 - Kas Operasional');
  const [jAmount, setJAmount] = useState('');
  const [jType, setJType] = useState<JournalEntry['entryType']>('general');
  const [ledgerAccountFilter, setLedgerAccountFilter] = useState('all');

  // OPEX Budget form
  const [bCycle, setBCycle] = useState(todayIso().slice(0, 7));
  const [bCategory, setBCategory] = useState('Operasional Kumbung');
  const [bAmount, setBAmount] = useState('');

  // CAPEX Asset form
  const [aName, setAName] = useState('');
  const [aCat, setACat] = useState('Bangunan Kumbung');
  const [aDate, setADate] = useState(todayIso());
  const [aCost, setACost] = useState('');
  const [aLife, setALife] = useState('60');
  const [aResidual, setAResidual] = useState('0');
  const [aLoc, setALoc] = useState('Kumbung 1');

  // Period lock form
  const [pName, setPName] = useState(todayIso().slice(0, 7));
  const [pStart, setPStart] = useState(`${todayIso().slice(0, 7)}-01`);
  const [pEnd, setPEnd] = useState(todayIso());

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

  const filteredTx = useMemo(() => {
    const out = transactions.filter((t) => {
      const k = inferTransactionKind(t);
      if (kindFilter !== 'all' && k !== kindFilter) return false;
      if (payFilter !== 'all' && (t.paymentStatus || 'paid') !== payFilter) return false;
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      if (!search.trim()) return true;
      const q = search.toLowerCase();
      return (
        (t.txNumber || t.id).toLowerCase().includes(q) ||
        t.category.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q) ||
        (t.partyName || t.relatedParty || '').toLowerCase().includes(q) ||
        t.date.includes(q)
      );
    });
    out.sort((a, b) => (sortAsc ? a.date.localeCompare(b.date) : b.date.localeCompare(a.date)));
    return out;
  }, [transactions, kindFilter, payFilter, statusFilter, search, sortAsc]);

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
    try {
      const resp = await fetch('/api/accounting/transactions/reverse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ tenantId, txId: tx.id, reason: 'Koreksi / Reversal Akuntansi' }),
      });
      const json = (await resp.json()) as { error?: string };
      if (!resp.ok) throw new Error(json.error || 'Gagal reversal');
      setSelectedTx(null);
      onNotify('Transaksi dibatalkan dengan jurnal koreksi.');
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal melakukan reversal.', 'error');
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
      onNotify('Pembayaran tagihan berhasil dicatat.');
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal memproses pembayaran.', 'error');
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
      ws.addRow([
        t.txNumber || t.id,
        t.date,
        inferTransactionKind(t),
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
    onNotify('Pengaturan Akuntansi disimpan ke Firestore.');
  };

  const handleLegacyMigration = async (dryRun: boolean) => {
    if (!canControlFinance) return;
    const token = await auth.currentUser?.getIdToken();
    if (!token) return;
    setMigrating(true);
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
        onNotify(`${json.migratedCount} transaksi legacy berhasil diperkaya tanpa menghapus data lama.`);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal migrasi.', 'error');
    } finally {
      setMigrating(false);
    }
  };

  const visibleTabs = AKUNTANSI_TABS.filter((t) => {
    if (t.controlOnly && !canControlFinance) return false;
    if (t.writeOnly && !canWriteFinance) return false;
    return true;
  });

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-[#0C3B2E] dark:text-[#EAF3ED]">
          Akuntansi &amp; Keuangan Terpadu — {tenantName}
        </h2>
        <p className="text-xs text-[#5B6D62] dark:text-[#96AEA0] mt-0.5">
          Single-input multi-item terstruktur, buku besar double-entry otomatis, laporan keuangan standar, kontrol piutang/utang &amp; penutupan periode.
        </p>
      </div>

      {/* Horizontal Submenu Tabs synced with NestedSidebar */}
      <div className="flex items-center gap-1 p-1 bg-[#E9EFEA] dark:bg-[#12261D] rounded-lg overflow-x-auto farmo-momentum-scroll">
        {visibleTabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => switchSub(tab.id)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${
              subTab === tab.id
                ? 'bg-white dark:bg-[#0D1E17] text-[#0C3B2E] dark:text-[#EAF3ED] shadow-sm font-semibold'
                : 'text-[#5B6D62] dark:text-[#96AEA0] hover:text-[#0C3B2E]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* 1. RINGKASAN AKUNTANSI */}
      {subTab === 'ringkasan' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <KpiMetric label="Total Omzet & Pendapatan" value={formatIdr(summary.totalRevenue)} tone="positive" onClick={() => switchSub('laba_rugi')} />
            <KpiMetric label="Total OPEX + Penyusutan" value={formatIdr(summary.totalOpex + summary.monthlyDepreciation)} onClick={() => switchSub('opex')} />
            <KpiMetric label="Laba Bersih Akuntansi" value={formatIdr(summary.netProfit)} tone={summary.netProfit >= 0 ? 'positive' : 'danger'} onClick={() => switchSub('laba_rugi')} />
            <KpiMetric label="Saldo Kas Riil" value={formatIdr(summary.cashBalance)} tone={summary.cashBalance >= 0 ? 'positive' : 'warning'} onClick={() => switchSub('arus_kas')} />
            <KpiMetric label="Total Piutang Aktif" value={formatIdr(arAp.totalReceivables)} tone={arAp.totalReceivables > 0 ? 'warning' : 'neutral'} onClick={() => switchSub('piutang')} />
            <KpiMetric label="Total Utang & Upah Pending" value={formatIdr(arAp.totalPayables)} tone={arAp.totalPayables > 0 ? 'warning' : 'neutral'} onClick={() => switchSub('utang')} />
            <KpiMetric label="Nilai Aset Tetap (CAPEX)" value={formatIdr(totalAssetCost)} onClick={() => switchSub('capex')} />
            <KpiMetric
              label="Keseimbangan Neraca Saldo"
              value={journalTotals.balanced ? 'SEIMBANG' : 'SELISIH'}
              tone={journalTotals.balanced ? 'positive' : 'danger'}
              meta={`Debit ${formatIdr(journalTotals.debit)}`}
              onClick={() => switchSub('neraca_saldo')}
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <PanelCard
              title="Transaksi Terbaru"
              action={
                canWriteFinance && (
                  <MotionButton
                    type="button"
                    onClick={() => switchSub('input_transaksi')}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#0C3B2E] text-white text-xs font-semibold"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Catat Transaksi
                  </MotionButton>
                )
              }
            >
              {transactions.length === 0 ? (
                <EmptyState title="Belum Ada Transaksi" description="Mulai catat transaksi terstruktur pada menu Input Transaksi." />
              ) : (
                <div className="divide-y divide-[#EBF0EC] dark:divide-[#183025] text-xs">
                  {transactions.slice(0, 6).map((t) => (
                    <div key={t.id} className="py-2.5 flex items-center justify-between gap-3">
                      <div>
                        <div className="font-semibold">{t.txNumber || t.category} · {t.category}</div>
                        <div className="text-[#5B6D62]">{t.date} · {t.description}</div>
                      </div>
                      <div className={`font-mono font-semibold ${t.type === 'income' ? 'text-[#16794B]' : 'text-[#BB8A52]'}`}>
                        {t.type === 'income' ? '+' : '-'}{formatIdr(t.amount)}
                      </div>
                    </div>
                  ))}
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
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 mb-4 text-xs">
            <div className="relative lg:col-span-2">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-[#5B6D62]" />
              <input
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Cari ID, deskripsi, pihak terkait, kategori..."
                className="w-full pl-8 pr-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent"
              />
            </div>
            <select
              value={kindFilter}
              onChange={(e) => {
                setKindFilter(e.target.value as 'all' | TransactionKind);
                setPage(1);
              }}
              className="px-2.5 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-white dark:bg-[#0D1E17]"
            >
              <option value="all">Semua Jenis</option>
              {accountingConfig.txTypes.map((t) => (
                <option key={t.kind} value={t.kind}>{t.label}</option>
              ))}
            </select>
            <select
              value={payFilter}
              onChange={(e) => {
                setPayFilter(e.target.value as typeof payFilter);
                setPage(1);
              }}
              className="px-2.5 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-white dark:bg-[#0D1E17]"
            >
              <option value="all">Semua Status Bayar</option>
              <option value="paid">Lunas</option>
              <option value="partial">Dibayar Sebagian</option>
              <option value="unpaid">Belum Dibayar</option>
              <option value="overdue">Jatuh Tempo</option>
            </select>
            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value as typeof statusFilter);
                setPage(1);
              }}
              className="px-2.5 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-white dark:bg-[#0D1E17]"
            >
              <option value="all">Semua Status Posting</option>
              <option value="posted">Posted</option>
              <option value="draft">Draft</option>
              <option value="pending_approval">Pending Approval</option>
              <option value="reversed">Reversed</option>
            </select>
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
                        <button type="button" onClick={() => setSortAsc((v) => !v)} className="inline-flex items-center gap-1">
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
                          <div className="font-medium">{t.category}</div>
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
                                  switchSub('input_transaksi');
                                }}
                                className="text-[#BB8A52] font-semibold hover:underline"
                              >
                                Lanjut Draft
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
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <PanelCard title="Posting Jurnal Manual Seimbang" subtitle="Debit wajib sama dengan Kredit">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const amt = Number(jAmount);
                if (!Number.isFinite(amt) || amt <= 0) {
                  onNotify('Nominal jurnal harus > 0.', 'error');
                  return;
                }
                await createTenantDoc(tenantId, 'journal_entries', uid, 'jrn', {
                  date: jDate,
                  reference: jRef.trim() || `JRN-${Date.now().toString().slice(-5)}`,
                  description: jDesc.trim() || 'Jurnal Umum',
                  entryType: jType,
                  status: 'posted',
                  debitTotal: amt,
                  creditTotal: amt,
                  lines: [
                    { accountCode: jDebitAcc.split(' - ')[0], accountName: jDebitAcc, debit: amt, credit: 0 },
                    { accountCode: jCreditAcc.split(' - ')[0], accountName: jCreditAcc, debit: 0, credit: amt },
                  ],
                });
                setJRef('');
                setJDesc('');
                setJAmount('');
                onNotify('Jurnal seimbang berhasil diposting.');
                await onRefresh();
              }}
              className="space-y-3 text-xs"
            >
              <div className="grid grid-cols-2 gap-2">
                <input type="date" value={jDate} onChange={(e) => setJDate(e.target.value)} className="px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
                <select value={jType} onChange={(e) => setJType(e.target.value as JournalEntry['entryType'])} className="px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-white dark:bg-[#0D1E17]">
                  <option value="general">Jurnal Umum</option>
                  <option value="adjusting">Penyesuaian</option>
                  <option value="correcting">Koreksi</option>
                </select>
              </div>
              <input value={jDebitAcc} onChange={(e) => setJDebitAcc(e.target.value)} placeholder="Akun Debit" className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
              <input value={jCreditAcc} onChange={(e) => setJCreditAcc(e.target.value)} placeholder="Akun Kredit" className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
              <input type="number" min="1" required value={jAmount} onChange={(e) => setJAmount(e.target.value)} placeholder="Nominal (IDR)" className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
              <input value={jDesc} onChange={(e) => setJDesc(e.target.value)} placeholder="Uraian jurnal..." className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
              <MotionButton type="submit" disabled={!canWriteFinance} className="w-full py-2.5 rounded-lg bg-[#0C3B2E] text-white font-semibold disabled:opacity-50">
                Posting Jurnal
              </MotionButton>
            </form>
          </PanelCard>

          <PanelCard title="Daftar Jurnal Umum" subtitle={`Total Debit ${formatIdr(journalTotals.debit)} · Kredit ${formatIdr(journalTotals.credit)}`} className="lg:col-span-2">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-[#EBF0EC] dark:border-[#183025] text-[#5B6D62]">
                    <th className="py-2 pr-3">Tanggal</th>
                    <th className="py-2 pr-3">Referensi</th>
                    <th className="py-2 pr-3">Uraian &amp; Baris</th>
                    <th className="py-2 pr-3 text-right">Debit</th>
                    <th className="py-2 text-right">Kredit</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EBF0EC] dark:divide-[#183025]">
                  {journals.map((j) => (
                    <tr key={j.id}>
                      <td className="py-2.5 pr-3 font-mono">{j.date}</td>
                      <td className="py-2.5 pr-3 font-mono">{j.reference}</td>
                      <td className="py-2.5 pr-3">
                        <div className="font-medium">{j.description}</div>
                        <div className="text-[#5B6D62]">{j.lines?.map((l) => l.accountName).join(' → ')}</div>
                      </td>
                      <td className="py-2.5 pr-3 text-right font-mono">{formatIdr(j.debitTotal)}</td>
                      <td className="py-2.5 text-right font-mono">{formatIdr(j.creditTotal)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </PanelCard>
        </div>
      )}

      {/* 5. BUKU BESAR */}
      {subTab === 'buku_besar' && (
        <PanelCard
          title="Buku Besar (General Ledger)"
          subtitle="Mutasi Debit, Kredit, dan Saldo Berjalan per Akun COA"
          action={
            <select
              value={ledgerAccountFilter}
              onChange={(e) => setLedgerAccountFilter(e.target.value)}
              className="px-3 py-1.5 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-white dark:bg-[#0D1E17] text-xs"
            >
              <option value="all">Semua Akun ({ledgerAccounts.length})</option>
              {ledgerAccounts.map((acc) => (
                <option key={acc} value={acc}>{acc}</option>
              ))}
            </select>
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
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <PanelCard title="Registrasi Aset CAPEX" subtitle="Pisahkan belanja modal aset & jadwal penyusutan garis lurus">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const cost = Number(aCost);
                const life = Number(aLife);
                if (!aName.trim() || cost <= 0 || life <= 0) {
                  onNotify('Lengkapi nama aset, nilai perolehan > 0, dan masa manfaat.', 'error');
                  return;
                }
                await createTenantDoc(tenantId, 'assets', uid, 'ast', {
                  name: aName.trim(),
                  category: aCat,
                  acquisitionDate: aDate,
                  acquisitionCost: cost,
                  usefulLifeMonths: life,
                  residualValue: Number(aResidual || 0),
                  depreciationMethod: 'straight_line',
                  condition: 'good',
                  nextMaintenanceDate: todayIso(),
                  maintenanceCostTotal: 0,
                  location: aLoc,
                });
                setAName('');
                setACost('');
                onNotify('Aset CAPEX berhasil didaftarkan.');
                await onRefresh();
              }}
              className="space-y-3 text-xs"
            >
              <input required value={aName} onChange={(e) => setAName(e.target.value)} placeholder="Nama Aset (mis. Bangunan Kumbung 3)" className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
              <div className="grid grid-cols-2 gap-2">
                <input value={aCat} onChange={(e) => setACat(e.target.value)} placeholder="Kategori" className="px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
                <input type="date" value={aDate} onChange={(e) => setADate(e.target.value)} className="px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input type="number" required value={aCost} onChange={(e) => setACost(e.target.value)} placeholder="Nilai Perolehan" className="px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
                <input type="number" required value={aLife} onChange={(e) => setALife(e.target.value)} placeholder="Umur (Bln)" className="px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input type="number" value={aResidual} onChange={(e) => setAResidual(e.target.value)} placeholder="Residu" className="px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
                <input value={aLoc} onChange={(e) => setALoc(e.target.value)} placeholder="Lokasi" className="px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
              </div>
              <button type="submit" disabled={!canWriteFinance} className="w-full py-2.5 rounded-lg bg-[#0C3B2E] text-white font-semibold disabled:opacity-50">
                Daftarkan Aset CAPEX
              </button>
            </form>
          </PanelCard>

          <PanelCard title="Register Aset & Penyusutan Bulanan" subtitle={`Penyusutan Bulanan Total: ${formatIdr(monthlyDep)}`} className="lg:col-span-2">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-[#EBF0EC] dark:border-[#183025] text-[#5B6D62]">
                    <th className="py-2 pr-3">Nama Aset</th>
                    <th className="py-2 pr-3">Tgl Beli</th>
                    <th className="py-2 pr-3 text-right">Perolehan</th>
                    <th className="py-2 pr-3 text-right">Susut/Bulan</th>
                    <th className="py-2 text-right">Kondisi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EBF0EC] dark:divide-[#183025]">
                  {assets.map((a) => {
                    const dep = (a.acquisitionCost - a.residualValue) / Math.max(1, a.usefulLifeMonths);
                    return (
                      <tr key={a.id}>
                        <td className="py-2.5 pr-3">
                          <div className="font-semibold">{a.name}</div>
                          <div className="text-[#5B6D62]">{a.category} · {a.location}</div>
                        </td>
                        <td className="py-2.5 pr-3 font-mono">{a.acquisitionDate}</td>
                        <td className="py-2.5 pr-3 text-right font-mono">{formatIdr(a.acquisitionCost)}</td>
                        <td className="py-2.5 pr-3 text-right font-mono">{formatIdr(dep)}</td>
                        <td className="py-2.5 text-right uppercase">{a.condition}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </PanelCard>
        </div>
      )}

      {/* 14. OPEX */}
      {subTab === 'opex' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <PanelCard title="Anggaran OPEX Siklus" subtitle="Tetapkan batas biaya operasional per kategori">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const amt = Number(bAmount);
                if (!Number.isFinite(amt) || amt <= 0) return;
                await createTenantDoc(tenantId, 'opex_budgets', uid, 'bdg', {
                  cycle: bCycle,
                  period: bCycle,
                  category: bCategory,
                  budgetAmount: amt,
                  notes: 'Anggaran OPEX siklus',
                });
                setBAmount('');
                onNotify('Anggaran OPEX disimpan.');
                await onRefresh();
              }}
              className="space-y-3 text-xs"
            >
              <input value={bCycle} onChange={(e) => setBCycle(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
              <select value={bCategory} onChange={(e) => setBCategory(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-white dark:bg-[#0D1E17]">
                {accountingConfig.categories.map((c) => (
                  <option key={c.name} value={c.name}>{c.name}</option>
                ))}
              </select>
              <input type="number" required min="1" value={bAmount} onChange={(e) => setBAmount(e.target.value)} placeholder="Nominal Anggaran (IDR)" className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
              <button type="submit" disabled={!canWriteFinance} className="w-full py-2.5 rounded-lg bg-[#0C3B2E] text-white font-semibold disabled:opacity-50">
                Simpan Anggaran
              </button>
            </form>
          </PanelCard>

          <PanelCard title="Budget vs Actual OPEX" className="lg:col-span-2">
            <div className="grid grid-cols-3 gap-3 mb-4">
              <KpiMetric label="Total Anggaran" value={formatIdr(summary.budgetTotal)} />
              <KpiMetric label="Realisasi OPEX" value={formatIdr(summary.totalOpex)} tone={summary.totalOpex > summary.budgetTotal && summary.budgetTotal > 0 ? 'danger' : 'neutral'} />
              <KpiMetric label="OPEX per KG" value={formatIdr(summary.totalHarvestKg > 0 ? summary.totalOpex / summary.totalHarvestKg : 0)} />
            </div>
            <div className="divide-y divide-[#EBF0EC] dark:divide-[#183025] text-xs">
              {budgets.map((b) => {
                const actualForCat = transactions
                  .filter((t) => t.type === 'expense' && t.category === b.category && t.status === 'posted')
                  .reduce((s, t) => s + t.amount, 0);
                const over = actualForCat > b.budgetAmount;
                return (
                  <div key={b.id} className="py-3 flex items-center justify-between gap-4">
                    <div>
                      <div className="font-semibold">{b.category}</div>
                      <div className="text-[#5B6D62]">Siklus {b.cycle}</div>
                    </div>
                    <div className="text-right font-mono">
                      <div>Realisasi: <strong className={over ? 'text-red-600' : ''}>{formatIdr(actualForCat)}</strong> / {formatIdr(b.budgetAmount)}</div>
                      {over && <div className="text-red-600 font-sans">Overbudget Alert</div>}
                    </div>
                  </div>
                );
              })}
            </div>
          </PanelCard>
        </div>
      )}

      {/* 15. PERIODE AKUNTANSI */}
      {subTab === 'periode' && (
        <PanelCard title="Financial Period Locking" subtitle="Kunci periode yang telah tutup buku untuk menjaga integritas laporan">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await createTenantDoc(tenantId, 'financial_periods', uid, 'per', {
                periodName: pName,
                startDate: pStart,
                endDate: pEnd,
                status: 'locked',
                lockedBy: userEmail,
              });
              await logTenantAudit({
                tenantId,
                actorUid: uid,
                actorEmail: userEmail,
                role,
                module: 'Periode Akuntansi',
                action: 'LOCK_PERIOD',
                beforeValue: 'open',
                afterValue: `locked (${pStart} s/d ${pEnd})`,
                reason: 'Tutup buku periode akuntansi',
              });
              onNotify(`Periode ${pName} dikunci.`);
              await onRefresh();
            }}
            className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs mb-4"
          >
            <input value={pName} onChange={(e) => setPName(e.target.value)} placeholder="2026-12" className="px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
            <input type="date" value={pStart} onChange={(e) => setPStart(e.target.value)} className="px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
            <input type="date" value={pEnd} onChange={(e) => setPEnd(e.target.value)} className="px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
            <button type="submit" disabled={!canControlFinance} className="inline-flex items-center justify-center gap-1.5 py-2 px-4 rounded-lg bg-[#0C3B2E] text-white font-semibold disabled:opacity-50">
              <Lock className="w-3.5 h-3.5" />
              Kunci Periode
            </button>
          </form>
          <div className="divide-y divide-[#EBF0EC] dark:divide-[#183025] text-xs">
            {periods.map((p) => (
              <div key={p.id} className="py-2.5 flex items-center justify-between">
                <span>{p.periodName} ({p.startDate} → {p.endDate}) · oleh {p.lockedBy}</span>
                <span className="uppercase font-mono font-semibold text-[#BB8A52]">{p.status}</span>
              </div>
            ))}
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
                      <tr key={tt.kind}>
                        <td className="py-2 pr-3 font-medium">{tt.label}</td>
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
                <div className="text-[#5B6D62]">Total Transaksi ({inferTransactionKind(selectedTx)})</div>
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
                    const k = inferTransactionKind(selectedTx);
                    setSettleTarget({
                      id: selectedTx.id,
                      source: 'transaction',
                      ref: selectedTx.txNumber || selectedTx.id,
                      party: selectedTx.partyName || '-',
                      remaining: selectedTx.remainingAmount || selectedTx.amount,
                      kind: k === 'sale' || k === 'income' ? 'receivable' : 'payable',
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
              <select value={settleAcc} onChange={(e) => setSettleAcc(e.target.value)} className="px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-white dark:bg-[#0D1E17]">
                {accountingConfig.cashAccounts.map((acc) => (
                  <option key={acc} value={acc}>{acc}</option>
                ))}
              </select>
              <select value={settleMethod} onChange={(e) => setSettleMethod(e.target.value)} className="px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-white dark:bg-[#0D1E17]">
                <option value="Transfer Bank">Transfer Bank</option>
                <option value="Tunai">Tunai</option>
                <option value="QRIS">QRIS</option>
              </select>
            </div>
            <input value={settleNotes} onChange={(e) => setSettleNotes(e.target.value)} placeholder="Catatan pelunasan..." className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setSettleTarget(null)} className="px-3.5 py-2 rounded-lg border">Batal</button>
              <MotionButton type="submit" motionState={settling ? 'loading' : 'idle'} className="px-4 py-2 rounded-lg bg-[#0C3B2E] text-white font-semibold">
                Simpan Pembayaran
              </MotionButton>
            </div>
          </form>
        )}
      </MotionModal>
    </div>
  );
}
