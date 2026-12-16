import React, { useMemo, useState } from 'react';
import { Eye, Lock, Plus, RotateCcw, Search } from 'lucide-react';
import { createTenantDoc, updateTenantDoc } from '../../services/tenantDataService';
import { logTenantAudit } from '../../services/bootstrapService';
import { computeMonthlyDepreciation, type FinancialSummary } from '../../lib/financialEngine';
import { formatIdr, todayIso } from '../../lib/formatters';
import { useMotionSettings } from '../../context/MotionContext';
import type {
  AssetRecord,
  DataClassification,
  FinancialPeriod,
  JournalEntry,
  OpexBudget,
  TenantRole,
  TransactionRecord,
} from '../../types/farmo';
import { EmptyState, KpiMetric, PanelCard } from '../ui/Primitives';
import { MotionButton, MotionModal } from '../motion/MotionPrimitives';

interface Props {
  tenantId: string;
  uid: string;
  userEmail: string;
  role: TenantRole;
  summary: FinancialSummary;
  transactions: TransactionRecord[];
  journals: JournalEntry[];
  budgets: OpexBudget[];
  assets: AssetRecord[];
  periods: FinancialPeriod[];
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

type SubTab = 'transactions' | 'journals' | 'opex' | 'capex' | 'reconciliation';

export function TransactionsAccountingView({
  tenantId,
  uid,
  userEmail,
  role,
  summary,
  transactions,
  journals,
  budgets,
  assets,
  periods,
  onRefresh,
  onNotify,
}: Props) {
  const { haptic } = useMotionSettings();
  const [subTab, setSubTab] = useState<SubTab>('transactions');
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | 'income' | 'expense'>('all');
  const [txSubmitState, setTxSubmitState] = useState<'idle' | 'loading' | 'success'>('idle');
  const [txFormShake, setTxFormShake] = useState(false);
  const [selectedTx, setSelectedTx] = useState<TransactionRecord | null>(null);

  // Transaction form
  const [txDate, setTxDate] = useState(todayIso());
  const [txType, setTxType] = useState<'income' | 'expense'>('expense');
  const [txCategory, setTxCategory] = useState('Operasional Kumbung');
  const [txSubcategory, setTxSubcategory] = useState('Bahan Habis Pakai');
  const [txAmount, setTxAmount] = useState('');
  const [txMethod, setTxMethod] = useState('Transfer Bank');
  const [txAccount, setTxAccount] = useState('Kas Operasional');
  const [txDesc, setTxDesc] = useState('');
  const [txClass, setTxClass] = useState<DataClassification>('actual');

  // Journal form
  const [jDate, setJDate] = useState(todayIso());
  const [jRef, setJRef] = useState('');
  const [jDesc, setJDesc] = useState('');
  const [jDebitAcc, setJDebitAcc] = useState('5201 - Biaya Operasional');
  const [jCreditAcc, setJCreditAcc] = useState('1101 - Kas Operasional');
  const [jAmount, setJAmount] = useState('');
  const [jType, setJType] = useState<JournalEntry['entryType']>('general');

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

  const canWriteFinance = ['tenant_super_admin', 'admin', 'finance', 'pengelola'].includes(role);
  const canLockPeriod = ['tenant_super_admin', 'admin', 'finance'].includes(role);

  const isDateLocked = (dateStr: string) =>
    periods.some((p) => p.status === 'locked' && dateStr >= p.startDate && dateStr <= p.endDate);

  const triggerFormShake = () => {
    haptic('error');
    setTxFormShake(false);
    requestAnimationFrame(() => setTxFormShake(true));
    setTimeout(() => setTxFormShake(false), 380);
  };

  const handleCreateTransaction = async (e: React.FormEvent) => {
    e.preventDefault();
    const amountNum = Number(txAmount);
    if (!Number.isFinite(amountNum) || amountNum <= 0) {
      triggerFormShake();
      onNotify('Nominal transaksi harus lebih dari 0.', 'error');
      return;
    }
    if (isDateLocked(txDate)) {
      triggerFormShake();
      onNotify(`Periode tanggal ${txDate} sudah terkunci. Gunakan jurnal penyesuaian.`, 'error');
      return;
    }

    setTxSubmitState('loading');
    try {
      const txId = await createTenantDoc(tenantId, 'transactions', uid, 'tx', {
        date: txDate,
        type: txType,
        category: txCategory.trim(),
        subcategory: txSubcategory.trim(),
        amount: amountNum,
        paymentMethod: txMethod,
        cashAccount: txAccount,
        description: txDesc.trim() || `${txCategory} (${txType})`,
        invoiceRef: '',
        relatedParty: '',
        classification: txClass,
        cycle: txDate.slice(0, 7),
        status: 'posted',
      });

      // Single-input auto double-entry journal
      const debitAcc = txType === 'income' ? `1101 - ${txAccount}` : `5100 - ${txCategory}`;
      const creditAcc = txType === 'income' ? `4100 - ${txCategory}` : `1101 - ${txAccount}`;
      await createTenantDoc(tenantId, 'journal_entries', uid, 'jrn', {
        date: txDate,
        reference: `AUTO-${txId.slice(-6).toUpperCase()}`,
        description: txDesc.trim() || `${txCategory} (${txType})`,
        entryType: 'auto',
        status: 'posted',
        debitTotal: amountNum,
        creditTotal: amountNum,
        lines: [
          { accountCode: debitAcc.split(' - ')[0], accountName: debitAcc, debit: amountNum, credit: 0 },
          { accountCode: creditAcc.split(' - ')[0], accountName: creditAcc, debit: 0, credit: amountNum },
        ],
      });

      await logTenantAudit({
        tenantId,
        actorUid: uid,
        actorEmail: userEmail,
        role,
        module: 'Transactions',
        action: 'CREATE_TX_AND_AUTO_JOURNAL',
        beforeValue: '-',
        afterValue: `${txType} ${txCategory} ${formatIdr(amountNum)}`,
        reason: 'Single-input ledger entry',
      });

      setTxAmount('');
      setTxDesc('');
      setTxSubmitState('success');
      onNotify('Transaksi dan jurnal otomatis berhasil dicatat.');
      await onRefresh();
      setTimeout(() => setTxSubmitState('idle'), 1400);
    } catch (err) {
      setTxSubmitState('idle');
      triggerFormShake();
      onNotify(err instanceof Error ? err.message : 'Gagal mencatat transaksi.', 'error');
    }
  };

  const handleReverseTransaction = async (tx: TransactionRecord) => {
    if (!canWriteFinance || tx.status === 'reversed') return;
    await updateTenantDoc(tenantId, 'transactions', tx.id, { status: 'reversed' });
    await createTenantDoc(tenantId, 'journal_entries', uid, 'jrn', {
      date: todayIso(),
      reference: `REV-${tx.id.slice(-6).toUpperCase()}`,
      description: `Reversal transaksi: ${tx.description}`,
      entryType: 'correcting',
      status: 'posted',
      debitTotal: tx.amount,
      creditTotal: tx.amount,
      lines: [
        { accountCode: 'REV-D', accountName: `Koreksi ${tx.cashAccount}`, debit: tx.amount, credit: 0 },
        { accountCode: 'REV-C', accountName: `Koreksi ${tx.category}`, debit: 0, credit: tx.amount },
      ],
    });
    await logTenantAudit({
      tenantId,
      actorUid: uid,
      actorEmail: userEmail,
      role,
      module: 'Transactions',
      action: 'REVERSE_TRANSACTION',
      beforeValue: `${tx.description} (${formatIdr(tx.amount)})`,
      afterValue: 'reversed + correcting journal',
      reason: 'Reversal requested by authorized user',
    });
    onNotify('Transaksi dibatalkan via jurnal koreksi (reversal).');
    await onRefresh();
  };

  const handleCreateManualJournal = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number(jAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      onNotify('Nominal jurnal harus lebih dari 0.', 'error');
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
    onNotify('Jurnal double-entry seimbang (Debit = Kredit) berhasil diposting.');
    await onRefresh();
  };

  const handleCreateBudget = async (e: React.FormEvent) => {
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
    onNotify('Anggaran OPEX berhasil disimpan.');
    await onRefresh();
  };

  const handleCreateAsset = async (e: React.FormEvent) => {
    e.preventDefault();
    const cost = Number(aCost);
    const life = Number(aLife);
    const res = Number(aResidual || 0);
    if (!aName.trim() || !Number.isFinite(cost) || cost <= 0 || life <= 0) {
      onNotify('Lengkapi nama aset, nilai perolehan > 0, dan masa manfaat.', 'error');
      return;
    }
    await createTenantDoc(tenantId, 'assets', uid, 'ast', {
      name: aName.trim(),
      category: aCat,
      acquisitionDate: aDate,
      acquisitionCost: cost,
      usefulLifeMonths: life,
      residualValue: res,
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
  };

  const handleLockPeriod = async (e: React.FormEvent) => {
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
      module: 'Financial Period',
      action: 'LOCK_PERIOD',
      beforeValue: 'open',
      afterValue: `locked (${pStart} s/d ${pEnd})`,
      reason: 'Penutupan periode akuntansi',
    });
    onNotify(`Periode ${pName} berhasil dikunci.`);
    await onRefresh();
  };

  const filteredTx = useMemo(
    () =>
      transactions.filter((t) => {
        if (typeFilter !== 'all' && t.type !== typeFilter) return false;
        if (!search.trim()) return true;
        const q = search.toLowerCase();
        return (
          t.category.toLowerCase().includes(q) ||
          t.description.toLowerCase().includes(q) ||
          t.date.includes(q)
        );
      }),
    [transactions, typeFilter, search]
  );

  const journalTotals = useMemo(() => {
    const debit = journals.reduce((s, j) => s + Number(j.debitTotal || 0), 0);
    const credit = journals.reduce((s, j) => s + Number(j.creditTotal || 0), 0);
    return { debit, credit, balanced: Math.abs(debit - credit) < 0.01 };
  }, [journals]);

  const monthlyDep = computeMonthlyDepreciation(assets);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-1 p-1 bg-[#E9EFEA] dark:bg-[#12261D] rounded-lg overflow-x-auto">
          {(
            [
              ['transactions', 'Input Transaksi'],
              ['journals', 'Jurnal & Buku Besar'],
              ['opex', 'OPEX & Anggaran'],
              ['capex', 'CAPEX & Aset'],
              ['reconciliation', 'Rekonsiliasi & Tutup Buku'],
            ] as Array<[SubTab, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setSubTab(id)}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
                subTab === id
                  ? 'bg-white dark:bg-[#0D1E17] text-[#0C3B2E] dark:text-[#EAF3ED] shadow-sm'
                  : 'text-[#5B6D62] dark:text-[#96AEA0]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {subTab === 'transactions' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <PanelCard title="Catat Transaksi" subtitle="Satu input otomatis menghasilkan jurnal akuntansi">
            <form
              onSubmit={handleCreateTransaction}
              className={`space-y-3 text-xs ${txFormShake ? 'farmo-shake' : ''}`}
            >
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">Tanggal</label>
                  <input type="date" required value={txDate} onChange={(e) => setTxDate(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent farmo-input-focus" />
                </div>
                <div>
                  <label className="block font-medium mb-1">Jenis</label>
                  <select value={txType} onChange={(e) => setTxType(e.target.value as 'income' | 'expense')} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-white dark:bg-[#0D1E17] farmo-input-focus">
                    <option value="expense">Pengeluaran</option>
                    <option value="income">Pemasukan</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block font-medium mb-1">Kategori</label>
                <select value={txCategory} onChange={(e) => setTxCategory(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-white dark:bg-[#0D1E17] farmo-input-focus">
                  <option value="Operasional Kumbung">Operasional Kumbung (OPEX)</option>
                  <option value="Pembelian Baglog">Pembelian Baglog</option>
                  <option value="Upah Tenaga Kerja">Upah Tenaga Kerja</option>
                  <option value="Listrik & Air">Listrik &amp; Air</option>
                  <option value="CAPEX Aset">CAPEX / Pembelian Aset</option>
                  <option value="Pendapatan Lain">Pendapatan Lain-lain</option>
                  <option value="Modal Disetor">Setoran Modal</option>
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">Nominal (IDR) *</label>
                <input type="number" required min="1" value={txAmount} onChange={(e) => setTxAmount(e.target.value)} placeholder="1500000" className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono farmo-input-focus" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">Akun Kas/Bank</label>
                  <select value={txAccount} onChange={(e) => setTxAccount(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-white dark:bg-[#0D1E17] farmo-input-focus">
                    <option value="Kas Operasional">Kas Operasional</option>
                    <option value="Bank Usaha">Bank Usaha</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium mb-1">Klasifikasi Data</label>
                  <select value={txClass} onChange={(e) => setTxClass(e.target.value as DataClassification)} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-white dark:bg-[#0D1E17] farmo-input-focus">
                    <option value="actual">Actual</option>
                    <option value="estimate">Estimate</option>
                    <option value="adjustment">Adjustment</option>
                    <option value="unverified">Unverified</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block font-medium mb-1">Keterangan</label>
                <input value={txDesc} onChange={(e) => setTxDesc(e.target.value)} placeholder="Catatan transaksi..." className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent farmo-input-focus" />
              </div>
              <MotionButton
                type="submit"
                disabled={!canWriteFinance}
                motionState={txSubmitState}
                loadingLabel="Menyimpan..."
                successLabel="Tercatat"
                fluidLayout
                className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 rounded-lg bg-[#0C3B2E] text-white font-semibold disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" />
                Simpan Transaksi
              </MotionButton>
            </form>
          </PanelCard>

          <PanelCard
            title="Buku Transaksi Terintegrasi"
            subtitle="Klik baris transaksi untuk pratinjau cepat (Contextual Preview) & audit"
            className="lg:col-span-2"
            action={
              <div className="flex items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 absolute left-2.5 top-2 text-[#5B6D62]" />
                  <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Cari..." className="pl-8 pr-3 py-1.5 text-xs rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent w-36 farmo-input-focus" />
                </div>
                <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value as 'all' | 'income' | 'expense')} className="px-2.5 py-1.5 text-xs rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-white dark:bg-[#0D1E17]">
                  <option value="all">Semua</option>
                  <option value="income">Pemasukan</option>
                  <option value="expense">Pengeluaran</option>
                </select>
              </div>
            }
          >
            {filteredTx.length === 0 ? (
              <EmptyState title="Belum Ada Transaksi" description="Catat pemasukan atau pengeluaran pertama untuk mulai membangun buku kas dan jurnal." />
            ) : (
              <div className="overflow-x-auto farmo-momentum-scroll">
                <table className="w-full text-xs text-left">
                  <thead>
                    <tr className="border-b border-[#EBF0EC] dark:border-[#183025] text-[#5B6D62]">
                      <th className="py-2 pr-3">Tanggal</th>
                      <th className="py-2 pr-3">Kategori</th>
                      <th className="py-2 pr-3">Keterangan</th>
                      <th className="py-2 pr-3 text-right">Nominal</th>
                      <th className="py-2 text-right">Aksi / Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EBF0EC] dark:divide-[#183025]">
                    {filteredTx.map((t) => (
                      <tr
                        key={t.id}
                        onClick={() => {
                          haptic('tap');
                          setSelectedTx(t);
                        }}
                        className="cursor-pointer hover:bg-[#F4F7F5] dark:hover:bg-[#12261D] transition-colors"
                      >
                        <td className="py-2.5 pr-3 font-mono">{t.date}</td>
                        <td className="py-2.5 pr-3">
                          <div className="font-medium">{t.category}</div>
                          <div className="text-[#5B6D62]">{t.cashAccount} · {t.classification}</div>
                        </td>
                        <td className="py-2.5 pr-3 text-[#5B6D62]">{t.description}</td>
                        <td className={`py-2.5 pr-3 text-right font-mono font-semibold ${t.type === 'income' ? 'text-[#16794B] dark:text-[#7FD19C]' : 'text-[#A66A28] dark:text-[#E5B070]'}`}>
                          {t.type === 'income' ? '+' : '-'}{formatIdr(t.amount)}
                        </td>
                        <td className="py-2.5 text-right" onClick={(e) => e.stopPropagation()}>
                          <div className="inline-flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setSelectedTx(t)}
                              title="Pratinjau Detail Transaksi"
                              className="inline-flex items-center gap-1 text-xs text-[#0C3B2E] dark:text-[#86C390] hover:underline"
                            >
                              <Eye className="w-3 h-3" />
                              Detail
                            </button>
                            {t.status === 'posted' && canWriteFinance ? (
                              <button
                                type="button"
                                onClick={() => handleReverseTransaction(t)}
                                title="Buat jurnal koreksi (reversal)"
                                className="inline-flex items-center gap-1 text-xs text-[#5B6D62] hover:text-red-700"
                              >
                                <RotateCcw className="w-3 h-3" />
                                Koreksi
                              </button>
                            ) : (
                              <span className="uppercase text-[#5B6D62]">{t.status}</span>
                            )}
                          </div>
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

      {subTab === 'journals' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <PanelCard title="Posting Jurnal Double-Entry" subtitle="Debit harus selalu sama dengan Kredit">
            <form onSubmit={handleCreateManualJournal} className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">Tanggal</label>
                  <input type="date" required value={jDate} onChange={(e) => setJDate(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
                </div>
                <div>
                  <label className="block font-medium mb-1">Tipe</label>
                  <select value={jType} onChange={(e) => setJType(e.target.value as JournalEntry['entryType'])} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-white dark:bg-[#0D1E17]">
                    <option value="general">Jurnal Umum</option>
                    <option value="adjusting">Penyesuaian</option>
                    <option value="correcting">Koreksi</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block font-medium mb-1">Akun Debit</label>
                <input value={jDebitAcc} onChange={(e) => setJDebitAcc(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
              </div>
              <div>
                <label className="block font-medium mb-1">Akun Kredit</label>
                <input value={jCreditAcc} onChange={(e) => setJCreditAcc(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
              </div>
              <div>
                <label className="block font-medium mb-1">Nominal Seimbang (IDR) *</label>
                <input type="number" required min="1" value={jAmount} onChange={(e) => setJAmount(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
              </div>
              <div>
                <label className="block font-medium mb-1">Referensi &amp; Uraian</label>
                <input value={jDesc} onChange={(e) => setJDesc(e.target.value)} placeholder="Uraian jurnal..." className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
              </div>
              <button type="submit" disabled={!canWriteFinance} className="w-full py-2.5 rounded-lg bg-[#0C3B2E] text-white font-semibold disabled:opacity-50">
                Posting Jurnal
              </button>
            </form>
          </PanelCard>

          <PanelCard title="Jurnal Umum & Buku Besar" subtitle={`Total Debit ${formatIdr(journalTotals.debit)} · Kredit ${formatIdr(journalTotals.credit)}`} className="lg:col-span-2">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-[#EBF0EC] dark:border-[#183025] text-[#5B6D62]">
                    <th className="py-2 pr-3">Tanggal</th>
                    <th className="py-2 pr-3">Referensi</th>
                    <th className="py-2 pr-3">Deskripsi &amp; Baris</th>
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

      {subTab === 'opex' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <PanelCard title="Tetapkan Anggaran OPEX" subtitle="Kontrol biaya per siklus & peringatan overbudget">
            <form onSubmit={handleCreateBudget} className="space-y-3 text-xs">
              <div>
                <label className="block font-medium mb-1">Periode / Siklus</label>
                <input value={bCycle} onChange={(e) => setBCycle(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
              </div>
              <div>
                <label className="block font-medium mb-1">Kategori Biaya</label>
                <select value={bCategory} onChange={(e) => setBCategory(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-white dark:bg-[#0D1E17]">
                  <option value="Operasional Kumbung">Operasional Kumbung</option>
                  <option value="Pembelian Baglog">Pembelian Baglog</option>
                  <option value="Upah Tenaga Kerja">Upah Tenaga Kerja</option>
                  <option value="Listrik & Air">Listrik &amp; Air</option>
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">Nominal Anggaran (IDR)</label>
                <input type="number" required min="1" value={bAmount} onChange={(e) => setBAmount(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
              </div>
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
                  .filter((t) => t.type === 'expense' && t.category === b.category && t.status !== 'reversed')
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

      {subTab === 'capex' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <PanelCard title="Registrasi Aset CAPEX" subtitle="Pisahkan pembelian aset, penyusutan & modal">
            <form onSubmit={handleCreateAsset} className="space-y-3 text-xs">
              <div>
                <label className="block font-medium mb-1">Nama Aset *</label>
                <input required value={aName} onChange={(e) => setAName(e.target.value)} placeholder="Contoh: Bangunan Kumbung 3" className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">Kategori</label>
                  <input value={aCat} onChange={(e) => setACat(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
                </div>
                <div>
                  <label className="block font-medium mb-1">Tanggal Beli</label>
                  <input type="date" value={aDate} onChange={(e) => setADate(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">Nilai Perolehan *</label>
                  <input type="number" required value={aCost} onChange={(e) => setACost(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
                </div>
                <div>
                  <label className="block font-medium mb-1">Umur (Bulan)</label>
                  <input type="number" required value={aLife} onChange={(e) => setALife(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">Nilai Residu</label>
                  <input type="number" value={aResidual} onChange={(e) => setAResidual(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
                </div>
                <div>
                  <label className="block font-medium mb-1">Lokasi</label>
                  <input value={aLoc} onChange={(e) => setALoc(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
                </div>
              </div>
              <button type="submit" disabled={!canWriteFinance} className="w-full py-2.5 rounded-lg bg-[#0C3B2E] text-white font-semibold disabled:opacity-50">
                Daftarkan Aset
              </button>
            </form>
          </PanelCard>

          <PanelCard title="Daftar Aset & Jadwal Penyusutan" subtitle={`Total Penyusutan Bulanan: ${formatIdr(monthlyDep)}`} className="lg:col-span-2">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-[#EBF0EC] dark:border-[#183025] text-[#5B6D62]">
                    <th className="py-2 pr-3">Nama Aset</th>
                    <th className="py-2 pr-3">Tgl Beli</th>
                    <th className="py-2 pr-3 text-right">Nilai Perolehan</th>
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

      {subTab === 'reconciliation' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <PanelCard title="Rekonsiliasi Otomatis" subtitle="Validasi konsistensi buku kas, jurnal, piutang & utang">
            <div className="space-y-3 text-xs">
              <div className="flex justify-between py-2 border-b border-[#EBF0EC] dark:border-[#183025]">
                <span>Keseimbangan Jurnal (Debit vs Kredit)</span>
                <span className={`font-mono font-semibold ${journalTotals.balanced ? 'text-[#16794B]' : 'text-red-600'}`}>
                  {journalTotals.balanced ? 'SEIMBANG' : 'TIDAK SEIMBANG'} ({formatIdr(journalTotals.debit)})
                </span>
              </div>
              <div className="flex justify-between py-2 border-b border-[#EBF0EC] dark:border-[#183025]">
                <span>Saldo Kas Operasional Terhitung</span>
                <span className="font-mono font-semibold">{formatIdr(summary.cashBalance)}</span>
              </div>
              <div className="flex justify-between py-2 border-b border-[#EBF0EC] dark:border-[#183025]">
                <span>Piutang Penjualan Aktif</span>
                <span className="font-mono font-semibold">{formatIdr(summary.receivables)}</span>
              </div>
              <div className="flex justify-between py-2">
                <span>Utang Upah Belum Dibayar</span>
                <span className="font-mono font-semibold">{formatIdr(summary.payables)}</span>
              </div>
            </div>
          </PanelCard>

          <PanelCard title="Financial Period Locking" subtitle="Periode terkunci melindungi laporan dari perubahan tanpa jurnal penyesuaian">
            <form onSubmit={handleLockPeriod} className="grid grid-cols-3 gap-3 text-xs mb-4">
              <input value={pName} onChange={(e) => setPName(e.target.value)} placeholder="2026-12" className="px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
              <input type="date" value={pStart} onChange={(e) => setPStart(e.target.value)} className="px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
              <input type="date" value={pEnd} onChange={(e) => setPEnd(e.target.value)} className="px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
              <button type="submit" disabled={!canLockPeriod} className="col-span-3 inline-flex items-center justify-center gap-1.5 py-2 rounded-lg bg-[#0C3B2E] text-white font-semibold disabled:opacity-50">
                <Lock className="w-3.5 h-3.5" />
                Kunci Periode Akuntansi
              </button>
            </form>
            <div className="divide-y divide-[#EBF0EC] dark:divide-[#183025] text-xs">
              {periods.map((p) => (
                <div key={p.id} className="py-2 flex items-center justify-between">
                  <span>{p.periodName} ({p.startDate} – {p.endDate})</span>
                  <span className="uppercase font-mono font-semibold text-[#BB8A52]">{p.status}</span>
                </div>
              ))}
            </div>
          </PanelCard>
        </div>
      )}
      {/* Contextual Zoom Transaction Detail Modal */}
      <MotionModal
        open={Boolean(selectedTx)}
        onClose={() => setSelectedTx(null)}
        title={selectedTx ? `Pratinjau Transaksi · ${selectedTx.category}` : ''}
        subtitle={selectedTx ? `${selectedTx.date} · Siklus ${selectedTx.cycle}` : undefined}
        maxWidthClass="max-w-lg"
      >
        {selectedTx && (
          <div className="space-y-4 text-xs">
            <div className="p-4 rounded-xl bg-[#F6F8F6] dark:bg-[#11241B] border border-[#E2E8E3] dark:border-[#1B3529] flex items-center justify-between gap-4">
              <div>
                <div className="text-[#5B6D62] dark:text-[#96AEA0]">Nominal ({selectedTx.type === 'income' ? 'Pemasukan' : 'Pengeluaran'})</div>
                <div className={`text-xl font-bold font-mono mt-1 ${selectedTx.type === 'income' ? 'text-[#16794B] dark:text-[#7FD19C]' : 'text-[#A66A28] dark:text-[#E5B070]'}`}>
                  {selectedTx.type === 'income' ? '+' : '-'}{formatIdr(selectedTx.amount)}
                </div>
              </div>
              <span className="font-mono uppercase font-semibold text-[#0C3B2E] dark:text-[#86C390]">
                {selectedTx.status}
              </span>
            </div>

            <div className="divide-y divide-[#EBF0EC] dark:divide-[#183025]">
              <div className="py-2 flex justify-between gap-4">
                <span className="text-[#5B6D62]">Akun Kas / Bank</span>
                <span className="font-medium">{selectedTx.cashAccount}</span>
              </div>
              <div className="py-2 flex justify-between gap-4">
                <span className="text-[#5B6D62]">Klasifikasi Data</span>
                <span className="font-mono uppercase">{selectedTx.classification}</span>
              </div>
              <div className="py-2 flex justify-between gap-4">
                <span className="text-[#5B6D62]">Keterangan</span>
                <span className="text-right font-medium">{selectedTx.description}</span>
              </div>
            </div>

            {selectedTx.status === 'posted' && canWriteFinance && (
              <div className="flex justify-end gap-2 pt-2">
                <MotionButton
                  type="button"
                  onClick={async () => {
                    const target = selectedTx;
                    setSelectedTx(null);
                    await handleReverseTransaction(target);
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-red-300 text-red-700 dark:border-red-800 dark:text-red-300 font-semibold"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Buat Jurnal Koreksi (Reversal)
                </MotionButton>
              </div>
            )}
          </div>
        )}
      </MotionModal>
    </div>
  );
}

