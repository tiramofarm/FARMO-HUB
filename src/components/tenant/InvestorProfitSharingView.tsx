import React, { useMemo, useState } from 'react';
import { CheckCircle2, FileText } from 'lucide-react';
import { deleteCrudRecord, saveCrudRecord } from '../../services/crudService';
import { STANDARD_TOAST_MESSAGES, useToast } from '../../context/ToastContext';
import { exportTenantPdfReport } from '../../services/reportExportService';
import { computeProfitSharingWaterfall, type FinancialSummary } from '../../lib/financialEngine';
import { extractProfitSharingPolicy } from '../../lib/masterDataEngine';
import { formatIdr, formatPct, todayIso } from '../../lib/formatters';
import type {
  InvestorRecord,
  MasterItem,
  ProfitSharingCycle,
  Tenant,
  TenantRole,
} from '../../types/farmo';
import { KpiMetric, PanelCard, StatusText } from '../ui/Primitives';
import { MotionModal } from '../motion/MotionPrimitives';
import { KpiDrilldownModal, type KpiDrilldownData } from '../dashboard/KpiDrilldownModal';
import { TableToolbar, DEFAULT_SORT_OPTIONS } from '../shared/TableToolbar';
import { DataTable, type DataTableColumn } from '../shared/DataTable';
import { UniversalFormModal } from '../shared/UniversalFormModal';
import { DeleteConfirmationModal } from '../shared/DeleteConfirmationModal';
import type { CrudFieldRule } from '../../services/validationService';

interface Props {
  tenant: Tenant;
  uid: string;
  userEmail: string;
  role: TenantRole;
  linkedInvestorId: string;
  summary: FinancialSummary;
  investors: InvestorRecord[];
  profitSharing: ProfitSharingCycle[];
  masterItems?: MasterItem[];
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

export function InvestorProfitSharingView({
  tenant,
  userEmail,
  role,
  linkedInvestorId,
  summary,
  investors,
  profitSharing,
  masterItems = [],
  onRefresh,
}: Props) {
  const { showLoading, resolveToast } = useToast();
  const isInvestorRole = role === 'investor';
  const canManageInvestors = ['tenant_super_admin', 'admin', 'finance'].includes(role);
  const canDeleteInvestorOrCycle = role === 'tenant_super_admin';
  const policy = useMemo(() => extractProfitSharingPolicy(masterItems), [masterItems]);

  const [drilldown, setDrilldown] = useState<KpiDrilldownData | null>(null);
  const [detailInvestor, setDetailInvestor] = useState<InvestorRecord | null>(null);

  // Toolbars
  const [invSearch, setInvSearch] = useState('');
  const [invSort, setInvSort] = useState('highest');
  const [invStatusFilter, setInvStatusFilter] = useState('all');

  const [psSearch, setPsSearch] = useState('');
  const [psSort, setPsSort] = useState('newest');
  const [psStatusFilter, setPsStatusFilter] = useState('all');

  // Form modals
  const [invFormModal, setInvFormModal] = useState<{
    open: boolean;
    editing: InvestorRecord | null;
  }>({ open: false, editing: null });

  const [cycleFormModal, setCycleFormModal] = useState<{
    open: boolean;
    editing: ProfitSharingCycle | null;
  }>({ open: false, editing: null });

  // Delete confirmation target
  const [deleteTarget, setDeleteTarget] = useState<{
    collection: 'investors' | 'profit_sharing';
    docId: string;
    label: string;
    allowSoftDeactivate?: boolean;
  } | null>(null);

  const filteredInvestors = useMemo(() => {
    const q = invSearch.trim().toLowerCase();
    const list = investors.filter((inv) => {
      if (invStatusFilter !== 'all' && inv.status !== invStatusFilter) return false;
      if (!q) return true;
      return (
        inv.name.toLowerCase().includes(q) ||
        (inv.email || '').toLowerCase().includes(q) ||
        (inv.specialTerms || '').toLowerCase().includes(q)
      );
    });
    return [...list].sort((a, b) => {
      if (invSort === 'lowest') return a.capitalInvested - b.capitalInvested;
      if (invSort === 'name_asc') return a.name.localeCompare(b.name);
      if (invSort === 'name_desc') return b.name.localeCompare(a.name);
      return b.capitalInvested - a.capitalInvested;
    });
  }, [investors, invSearch, invSort, invStatusFilter]);

  const filteredCycles = useMemo(() => {
    const q = psSearch.trim().toLowerCase();
    const list = profitSharing.filter((ps) => {
      if (psStatusFilter !== 'all' && ps.status !== psStatusFilter) return false;
      if (!q) return true;
      return ps.cycleName.toLowerCase().includes(q);
    });
    return [...list].sort((a, b) => {
      if (psSort === 'oldest') return a.periodStart.localeCompare(b.periodStart);
      if (psSort === 'highest') return b.distributableProfit - a.distributableProfit;
      if (psSort === 'lowest') return a.distributableProfit - b.distributableProfit;
      return b.periodStart.localeCompare(a.periodStart);
    });
  }, [profitSharing, psSearch, psSort, psStatusFilter]);

  // Scoped Investor Portal
  if (isInvestorRole) {
    const myInvestor = investors.find((i) => i.id === linkedInvestorId) || investors[0];
    const approvedCycles = profitSharing.filter(
      (c) => c.status === 'approved' || c.status === 'distributed',
    );
    const totalReceived = approvedCycles.reduce((sum, cyc) => {
      const myAlloc = cyc.allocations?.find((a) => a.investorId === myInvestor?.id);
      return sum + Number(myAlloc?.shareAmount || 0);
    }, 0);
    const capitalInvested = myInvestor?.capitalInvested || 0;
    const roiPct = capitalInvested > 0 ? (totalReceived / capitalInvested) * 100 : 0;

    const exportInvestorPdf = () =>
      exportTenantPdfReport({
        tenant,
        reportTitle: `Laporan Investor - ${myInvestor?.name || 'Privat'}`,
        summary,
        columns: ['Siklus', 'Laba Dibagikan', 'Porsi Anda', 'Status'],
        rows: approvedCycles.map((c) => {
          const mine = c.allocations?.find((a) => a.investorId === myInvestor?.id);
          return {
            label: c.cycleName,
            col1: formatIdr(c.distributableProfit),
            col2: formatIdr(mine?.shareAmount || 0),
            col3: mine?.paymentStatus || c.status,
          };
        }),
      });

    const pdfButton = (
      <button
        type="button"
        onClick={exportInvestorPdf}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-full bg-[#0C3B2E] text-white"
      >
        <FileText className="w-3.5 h-3.5" />
        Unduh Laporan PDF
      </button>
    );

    const capitalRows = (myInvestor?.capitalHistory || []).map((h, idx) => ({
      id: `cap_${idx}`,
      date: h.date,
      ref: myInvestor?.investorCode || 'MODAL',
      title: h.note || 'Setoran Modal',
      subtitle: `Investor: ${myInvestor?.name || '-'}`,
      badge: myInvestor?.status || 'active',
      amount: h.amount,
      amountLabel: formatIdr(h.amount),
    }));

    const cycleRows = approvedCycles.map((c) => {
      const mine = c.allocations?.find((a) => a.investorId === myInvestor?.id);
      return {
        id: c.id,
        date: c.periodEnd,
        ref: c.cycleName,
        title: `Bagi Hasil Siklus ${c.cycleName}`,
        subtitle: `Periode ${c.periodStart} s/d ${c.periodEnd} · Laba Dibagikan ${formatIdr(c.distributableProfit)}`,
        badge: mine?.paymentStatus || c.status,
        amount: mine?.shareAmount || 0,
        amountLabel: formatIdr(mine?.shareAmount || 0),
      };
    });

    return (
      <div className="space-y-6">
        <div>
          <h2 className="text-xl font-bold text-[#0C3B2E] dark:text-[#EAF3ED]">
            Portal Privat Investor — {myInvestor?.name || 'Investor'}
          </h2>
          <p className="text-xs text-[#5B6D62] dark:text-[#96AEA0] mt-0.5">
            Anda hanya dapat mengakses data investasi, kepemilikan, profit sharing, dan laporan milik Anda sendiri.
          </p>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <KpiMetric
            label="Nilai Investasi"
            value={formatIdr(capitalInvested)}
            meta="Klik untuk riwayat setoran"
            layoutId="kpi-inv-portal-cap"
            onClick={() =>
              setDrilldown({
                id: 'inv-portal-cap',
                layoutId: 'kpi-inv-portal-cap',
                title: 'Nilai Investasi Anda',
                subtitle: `Kepemilikan privat ${myInvestor?.name || 'Investor'}`,
                heroValue: formatIdr(capitalInvested),
                heroLabel: 'Total Modal Disetor',
                periodLabel: 'Akumulasi Aktif',
                formulaNote: 'Hanya menampilkan setoran modal yang tercatat pada akun investor Anda.',
                breakdown: [
                  { label: 'Modal Tercatat', value: formatIdr(capitalInvested) },
                  { label: 'Ketentuan Khusus', value: myInvestor?.specialTerms || 'Standar' },
                  { label: 'Status Kepesertaan', value: (myInvestor?.status || 'active').toUpperCase(), isTotal: true },
                ],
                rowsTitle: 'Riwayat Setoran & Perubahan Modal',
                rows: capitalRows,
                extraActions: pdfButton,
              })
            }
          />
          <KpiMetric
            label="Kepemilikan"
            value={formatPct(myInvestor?.ownershipPct || 0)}
            meta="Klik untuk detail bobot alokasi"
            layoutId="kpi-inv-portal-own"
            onClick={() =>
              setDrilldown({
                id: 'inv-portal-own',
                layoutId: 'kpi-inv-portal-own',
                title: 'Porsi Kepemilikan & Bobot Alokasi',
                subtitle: 'Dasar perhitungan porsi pembagian hasil usaha',
                heroValue: formatPct(myInvestor?.ownershipPct || 0),
                heroLabel: 'Persentase Kepemilikan',
                periodLabel: 'Perjanjian Investasi Aktif',
                formulaNote: 'Bobot alokasi menentukan porsi distribusi atas Laba Dapat Dibagikan.',
                breakdown: [
                  { label: 'Porsi Saham / Kepemilikan', value: formatPct(myInvestor?.ownershipPct || 0) },
                  { label: 'Bobot Alokasi Bagi Hasil', value: `${myInvestor?.allocationWeight || 1}x` },
                  { label: 'Nilai Modal Dasar', value: formatIdr(capitalInvested), isTotal: true },
                ],
                rowsTitle: 'Riwayat Perubahan Modal',
                rows: capitalRows,
                extraActions: pdfButton,
              })
            }
          />
          <KpiMetric
            label="Akumulasi Bagi Hasil"
            value={formatIdr(totalReceived)}
            tone="positive"
            meta="Klik untuk rincian siklus"
            layoutId="kpi-inv-portal-share"
            onClick={() =>
              setDrilldown({
                id: 'inv-portal-share',
                layoutId: 'kpi-inv-portal-share',
                title: 'Akumulasi Bagi Hasil',
                subtitle: 'Total porsi keuntungan dari seluruh siklus profit sharing yang telah disetujui',
                heroValue: formatIdr(totalReceived),
                heroLabel: 'Total Diterima / Dialokasikan',
                periodLabel: `${approvedCycles.length} Siklus Disetujui`,
                formulaNote: 'Hanya siklus berstatus Approved atau Distributed yang dihitung.',
                breakdown: [
                  ...approvedCycles.map((c) => {
                    const mine = c.allocations?.find((a) => a.investorId === myInvestor?.id);
                    return { label: `Siklus ${c.cycleName}`, value: formatIdr(mine?.shareAmount || 0) };
                  }),
                  { label: 'Total Akumulasi Bagi Hasil', value: formatIdr(totalReceived), isTotal: true },
                ],
                rowsTitle: 'Rincian Siklus Profit Sharing',
                rows: cycleRows,
                extraActions: pdfButton,
              })
            }
          />
          <KpiMetric
            label="Realisasi ROI"
            value={formatPct(roiPct)}
            tone="positive"
            meta="Klik untuk kalkulasi ROI"
            layoutId="kpi-inv-portal-roi"
            onClick={() =>
              setDrilldown({
                id: 'inv-portal-roi',
                layoutId: 'kpi-inv-portal-roi',
                title: 'Realisasi Return on Investment (ROI)',
                subtitle: 'Perbandingan akumulasi bagi hasil terhadap modal disetor',
                heroValue: formatPct(roiPct),
                heroLabel: 'ROI Kumulatif',
                periodLabel: `${approvedCycles.length} Siklus Disetujui`,
                formulaNote: 'ROI (%) = (Akumulasi Bagi Hasil ÷ Nilai Investasi) × 100%',
                breakdown: [
                  { label: 'Akumulasi Bagi Hasil', value: formatIdr(totalReceived) },
                  { label: 'Nilai Investasi', value: formatIdr(capitalInvested) },
                  { label: 'Realisasi ROI', value: formatPct(roiPct), isTotal: true },
                ],
                rowsTitle: 'Kontribusi per Siklus',
                rows: cycleRows,
                extraActions: pdfButton,
              })
            }
          />
        </div>

        <PanelCard
          title="Riwayat Profit Sharing yang Disetujui"
          action={
            <button
              type="button"
              onClick={exportInvestorPdf}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#0C3B2E] text-white"
            >
              <FileText className="w-3.5 h-3.5" />
              Unduh Laporan PDF
            </button>
          }
        >
          {approvedCycles.length === 0 ? (
            <div className="py-8 text-center text-xs text-[#5B6D62]">
              Belum ada siklus profit sharing yang disetujui.
            </div>
          ) : (
            <div className="divide-y divide-[#EBF0EC] dark:divide-[#183025] text-xs">
              {approvedCycles.map((c) => {
                const mine = c.allocations?.find((a) => a.investorId === myInvestor?.id);
                return (
                  <div key={c.id} className="py-3 flex items-center justify-between gap-4">
                    <div>
                      <div className="font-semibold">{c.cycleName}</div>
                      <div className="text-[#5B6D62]">
                        {c.periodStart} s/d {c.periodEnd}
                      </div>
                    </div>
                    <div className="text-right font-mono">
                      <div className="font-semibold text-[#16794B]">
                        {formatIdr(mine?.shareAmount || 0)}
                      </div>
                      <div className="uppercase text-[#5B6D62]">{mine?.paymentStatus || 'pending'}</div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </PanelCard>

        <KpiDrilldownModal data={drilldown} onClose={() => setDrilldown(null)} />
      </div>
    );
  }

  // Form field schemas for non-investor view
  const investorFields: CrudFieldRule[] = useMemo(
    () => [
      { name: 'name', label: 'Nama Investor', type: 'text', required: true },
      { name: 'email', label: 'Email Portal Investor', type: 'email', placeholder: 'investor@email.com' },
      { name: 'capitalInvested', label: 'Modal Disetor (IDR)', type: 'currency', required: true, min: 0 },
      { name: 'ownershipPct', label: 'Kepemilikan (%)', type: 'number', required: true, min: 0, max: 100, step: '0.1' },
      { name: 'allocationWeight', label: 'Bobot Alokasi', type: 'number', required: true, min: 0.1, step: '0.1' },
      {
        name: 'status',
        label: 'Status',
        type: 'select',
        required: true,
        options: [
          { value: 'active', label: 'Aktif' },
          { value: 'inactive', label: 'Nonaktif' },
        ],
      },
      { name: 'specialTerms', label: 'Ketentuan Khusus', type: 'text', colSpan: 2 },
    ],
    [],
  );

  const cycleFields: CrudFieldRule[] = useMemo(
    () => [
      { name: 'cycleName', label: 'Nama Siklus', type: 'text', required: true, colSpan: 2 },
      { name: 'periodStart', label: 'Tanggal Mulai', type: 'date', required: true },
      { name: 'periodEnd', label: 'Tanggal Selesai', type: 'date', required: true },
      { name: 'revenue', label: 'Pendapatan (IDR)', type: 'currency', required: true, min: 0 },
      { name: 'expenses', label: 'Pengeluaran (IDR)', type: 'currency', required: true, min: 0 },
      { name: 'depreciation', label: 'Penyusutan Aset (IDR)', type: 'currency', min: 0 },
      { name: 'capexRecovery', label: 'Pengembalian CAPEX (IDR)', type: 'currency', min: 0 },
      { name: 'obligations', label: 'Kewajiban Lain (IDR)', type: 'currency', min: 0 },
      { name: 'retainedEarningsPct', label: 'Laba Ditahan (%)', type: 'number', min: 0, max: 100, step: '0.5' },
      { name: 'zakatEnabled', label: 'Potong Zakat 2,5% atas laba positif', type: 'checkbox', colSpan: 2 },
    ],
    [],
  );

  const investorColumns: DataTableColumn<InvestorRecord>[] = [
    {
      key: 'name',
      label: 'Nama Investor',
      render: (inv) => (
        <div>
          <div className="font-semibold text-[#0C3B2E] dark:text-[#86C390]">{inv.name}</div>
          <div className="text-[11px] text-[#5B6D62]">
            {inv.email || 'Belum ditautkan email'} · {inv.specialTerms || 'Standar'}
          </div>
        </div>
      ),
    },
    {
      key: 'capital',
      label: 'Nilai Investasi',
      align: 'right',
      render: (inv) => <span className="font-mono font-semibold">{formatIdr(inv.capitalInvested)}</span>,
    },
    {
      key: 'ownership',
      label: 'Kepemilikan',
      align: 'right',
      render: (inv) => <span className="font-mono">{formatPct(inv.ownershipPct)}</span>,
    },
    {
      key: 'weight',
      label: 'Bobot Alokasi',
      align: 'right',
      render: (inv) => <span className="font-mono">{inv.allocationWeight}x</span>,
    },
    {
      key: 'status',
      label: 'Status',
      align: 'right',
      render: (inv) => (
        <StatusText label={inv.status.toUpperCase()} tone={inv.status === 'active' ? 'good' : 'neutral'} />
      ),
    },
  ];

  const cycleColumns: DataTableColumn<ProfitSharingCycle>[] = [
    {
      key: 'cycle',
      label: 'Siklus & Periode',
      render: (ps) => (
        <div>
          <div className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">{ps.cycleName}</div>
          <div className="text-[11px] text-[#5B6D62]">
            {ps.periodStart} s/d {ps.periodEnd}
          </div>
        </div>
      ),
    },
    {
      key: 'gross',
      label: 'Laba Kotor / Zakat',
      align: 'right',
      render: (ps) => (
        <div className="font-mono">
          <div>{formatIdr(ps.grossProfit)}</div>
          <div className="text-[11px] text-[#5B6D62]">Zakat: {formatIdr(ps.zakatAmount)}</div>
        </div>
      ),
    },
    {
      key: 'dist',
      label: 'Laba Dibagikan',
      align: 'right',
      render: (ps) => (
        <div>
          <div className="font-mono font-bold text-[#0C3B2E] dark:text-[#86C390]">
            {formatIdr(ps.distributableProfit)}
          </div>
          <div className="text-[11px] text-[#5B6D62]">
            {ps.allocations?.length || 0} investor
          </div>
        </div>
      ),
    },
    {
      key: 'status',
      label: 'Status',
      align: 'right',
      render: (ps) => (
        <StatusText
          label={ps.status.toUpperCase()}
          tone={
            ps.status === 'approved' || ps.status === 'distributed'
              ? 'good'
              : ps.status === 'pending_approval'
                ? 'warn'
                : 'neutral'
          }
        />
      ),
    },
  ];

  return (
    <div className="space-y-6">
      {/* Dynamic Investor Registry */}
      <PanelCard
        title="Master Data Investor Aktif"
        subtitle="Klik baris investor untuk melihat riwayat modal & kepemilikan"
      >
        <div className="space-y-4">
          <TableToolbar
            searchQuery={invSearch}
            onSearchChange={setInvSearch}
            searchPlaceholder="Cari nama, email, atau ketentuan investor..."
            sortValue={invSort}
            onSortChange={setInvSort}
            sortOptions={[
              { value: 'highest', label: 'Modal Tertinggi' },
              { value: 'lowest', label: 'Modal Terendah' },
              { value: 'name_asc', label: 'Nama (A-Z)' },
              { value: 'name_desc', label: 'Nama (Z-A)' },
            ]}
            filters={[
              {
                id: 'status',
                label: 'Status',
                value: invStatusFilter,
                onChange: setInvStatusFilter,
                options: [
                  { value: 'all', label: 'Semua Status' },
                  { value: 'active', label: 'Aktif' },
                  { value: 'inactive', label: 'Nonaktif' },
                ],
              },
            ]}
            onResetFilters={() => {
              setInvSearch('');
              setInvSort('highest');
              setInvStatusFilter('all');
            }}
            totalCount={investors.length}
            filteredCount={filteredInvestors.length}
            entityLabel="investor"
            canAdd={canManageInvestors}
            addButtonLabel="Tambah Investor"
            onAddClick={() => setInvFormModal({ open: true, editing: null })}
          />

          <DataTable
            data={filteredInvestors}
            columns={investorColumns}
            onRowClick={(row) => setDetailInvestor(row)}
            canEdit={canManageInvestors}
            canDelete={canDeleteInvestorOrCycle}
            onEdit={(row) => setInvFormModal({ open: true, editing: row })}
            onDelete={(row) =>
              setDeleteTarget({
                collection: 'investors',
                docId: row.id,
                label: `${row.name} (${formatPct(row.ownershipPct)})`,
                allowSoftDeactivate: true,
              })
            }
            emptyTitle="Belum Ada Investor Terdaftar"
            emptyDescription="Tambahkan data investor untuk mengaktifkan distribusi profit sharing tenant."
            emptyActionLabel={canManageInvestors ? 'Tambah Investor' : undefined}
            onEmptyAction={canManageInvestors ? () => setInvFormModal({ open: true, editing: null }) : undefined}
          />
        </div>
      </PanelCard>

      {/* Profit Sharing History & Approval */}
      <PanelCard
        title="Riwayat & Persetujuan Pembagian Hasil (Profit Sharing)"
        subtitle={`Kebijakan Master: Zakat ${policy.zakatEnabled ? 'Aktif 2,5%' : 'Nonaktif'} · Laba Ditahan ${policy.retainedEarningsPct}%`}
      >
        <div className="space-y-4">
          <TableToolbar
            searchQuery={psSearch}
            onSearchChange={setPsSearch}
            searchPlaceholder="Cari nama siklus..."
            sortValue={psSort}
            onSortChange={setPsSort}
            sortOptions={DEFAULT_SORT_OPTIONS}
            filters={[
              {
                id: 'status',
                label: 'Status',
                value: psStatusFilter,
                onChange: setPsStatusFilter,
                options: [
                  { value: 'all', label: 'Semua Status' },
                  { value: 'pending_approval', label: 'Menunggu Persetujuan' },
                  { value: 'approved', label: 'Disetujui' },
                  { value: 'distributed', label: 'Terdistribusi' },
                ],
              },
            ]}
            onResetFilters={() => {
              setPsSearch('');
              setPsSort('newest');
              setPsStatusFilter('all');
            }}
            totalCount={profitSharing.length}
            filteredCount={filteredCycles.length}
            entityLabel="siklus"
            canAdd={canManageInvestors}
            addButtonLabel="Hitung & Ajukan Bagi Hasil"
            onAddClick={() => setCycleFormModal({ open: true, editing: null })}
          />

          <DataTable
            data={filteredCycles}
            columns={cycleColumns}
            canEdit={canManageInvestors}
            canDelete={canDeleteInvestorOrCycle}
            canEditRow={(ps) => ps.status === 'pending_approval' || ps.status === 'draft'}
            canDeleteRow={(ps) => ps.status !== 'approved' && ps.status !== 'distributed'}
            onEdit={(row) => setCycleFormModal({ open: true, editing: row })}
            onDelete={(row) =>
              setDeleteTarget({
                collection: 'profit_sharing',
                docId: row.id,
                label: `${row.cycleName} (${formatIdr(row.distributableProfit)})`,
              })
            }
            renderExtraActions={(ps) =>
              ps.status === 'pending_approval' && canManageInvestors ? (
                <button
                  type="button"
                  onClick={async () => {
                    const tid = showLoading('Menyetujui pembagian hasil...');
                    try {
                      await saveCrudRecord({
                        tenantId: tenant.tenantId,
                        collection: 'profit_sharing',
                        docId: ps.id,
                        payload: {
                          cycleName: ps.cycleName,
                          periodStart: ps.periodStart,
                          periodEnd: ps.periodEnd,
                          revenue: ps.revenue,
                          expenses: ps.expenses,
                          grossProfit: ps.grossProfit,
                          depreciation: ps.depreciation,
                          capexRecovery: ps.capexRecovery,
                          obligations: ps.obligations,
                          netBeforeZakat: ps.netBeforeZakat,
                          zakatEnabled: ps.zakatEnabled,
                          zakatAmount: ps.zakatAmount,
                          retainedEarningsPct: ps.retainedEarningsPct,
                          retainedEarningsAmount: ps.retainedEarningsAmount,
                          distributableProfit: ps.distributableProfit,
                          allocations: ps.allocations,
                          status: 'approved',
                          approvedBy: userEmail,
                        },
                      });
                      resolveToast(tid, `Profit sharing ${ps.cycleName} disetujui.`, 'success');
                      await onRefresh();
                    } catch (err) {
                      resolveToast(
                        tid,
                        err instanceof Error ? err.message : STANDARD_TOAST_MESSAGES.error,
                        'error',
                      );
                    }
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#0C3B2E] text-white text-[11px] font-medium mr-1"
                >
                  <CheckCircle2 className="w-3 h-3" />
                  Setujui
                </button>
              ) : null
            }
            emptyTitle="Belum Ada Siklus Profit Sharing"
            emptyDescription="Hitung dan ajukan pembagian hasil pertama untuk memulai distribusi ke investor."
            emptyActionLabel={canManageInvestors ? 'Hitung & Ajukan Bagi Hasil' : undefined}
            onEmptyAction={
              canManageInvestors ? () => setCycleFormModal({ open: true, editing: null }) : undefined
            }
          />
        </div>
      </PanelCard>

      {/* Universal Form: Investor */}
      <UniversalFormModal
        open={invFormModal.open}
        mode={invFormModal.editing ? 'edit' : 'create'}
        title={invFormModal.editing ? `Edit Investor · ${invFormModal.editing.name}` : 'Tambah Investor Baru'}
        subtitle="Investor dinamis per tenant — memisahkan % kepemilikan dan bobot alokasi"
        fields={investorFields}
        initialValues={
          invFormModal.editing
            ? {
                name: invFormModal.editing.name,
                email: invFormModal.editing.email || '',
                capitalInvested: invFormModal.editing.capitalInvested,
                ownershipPct: invFormModal.editing.ownershipPct,
                allocationWeight: invFormModal.editing.allocationWeight,
                status: invFormModal.editing.status,
                specialTerms: invFormModal.editing.specialTerms || '',
              }
            : {
                name: '',
                email: '',
                capitalInvested: '',
                ownershipPct: '',
                allocationWeight: 1,
                status: 'active',
                specialTerms: '',
              }
        }
        onClose={() => setInvFormModal({ open: false, editing: null })}
        onSubmit={async (vals, idempotencyKey) => {
          const editing = invFormModal.editing;
          const tid = showLoading(STANDARD_TOAST_MESSAGES.loading);
          try {
            const cap = Number(vals.capitalInvested || 0);
            const prevHistory = editing?.capitalHistory || [];
            const capitalHistory = editing
              ? editing.capitalInvested !== cap
                ? [
                    ...prevHistory,
                    {
                      date: todayIso(),
                      amount: cap - editing.capitalInvested,
                      note: `Penyesuaian Modal (${formatIdr(cap)})`,
                    },
                  ]
                : prevHistory
              : cap > 0
                ? [{ date: todayIso(), amount: cap, note: 'Modal Awal' }]
                : [];

            await saveCrudRecord({
              tenantId: tenant.tenantId,
              collection: 'investors',
              docId: editing?.id,
              idempotencyKey,
              payload: {
                investorCode: editing?.investorCode || `INV-${Date.now().toString().slice(-4)}`,
                name: String(vals.name || '').trim(),
                email: String(vals.email || '').trim(),
                capitalInvested: cap,
                ownershipPct: Number(vals.ownershipPct || 0),
                allocationWeight: Number(vals.allocationWeight || 1),
                specialTerms: String(vals.specialTerms || '').trim(),
                status: String(vals.status || 'active'),
                joinedAt: editing?.joinedAt || todayIso(),
                capitalHistory,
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

      {/* Universal Form: Hitung / Edit Siklus Profit Sharing */}
      <UniversalFormModal
        open={cycleFormModal.open}
        mode={cycleFormModal.editing ? 'edit' : 'create'}
        title={
          cycleFormModal.editing
            ? `Edit Siklus · ${cycleFormModal.editing.cycleName}`
            : 'Hitung & Ajukan Siklus Profit Sharing'
        }
        subtitle="Waterfall transparan: Laba Kotor → Penyusutan → CAPEX Recovery → Zakat 2,5% → Laba Ditahan"
        fields={cycleFields}
        maxWidthClass="max-w-2xl"
        submitLabel={cycleFormModal.editing ? 'Simpan Perubahan Siklus' : 'Ajukan Untuk Approval'}
        initialValues={
          cycleFormModal.editing
            ? {
                cycleName: cycleFormModal.editing.cycleName,
                periodStart: cycleFormModal.editing.periodStart,
                periodEnd: cycleFormModal.editing.periodEnd,
                revenue: cycleFormModal.editing.revenue,
                expenses: cycleFormModal.editing.expenses,
                depreciation: cycleFormModal.editing.depreciation,
                capexRecovery: cycleFormModal.editing.capexRecovery,
                obligations: cycleFormModal.editing.obligations,
                retainedEarningsPct: cycleFormModal.editing.retainedEarningsPct,
                zakatEnabled: cycleFormModal.editing.zakatEnabled,
              }
            : {
                cycleName: `Siklus ${todayIso().slice(0, 7)}`,
                periodStart: `${todayIso().slice(0, 7)}-01`,
                periodEnd: todayIso(),
                revenue: Math.round(summary.totalRevenue),
                expenses: Math.round(summary.totalOpex + summary.totalPayroll),
                depreciation: Math.round(summary.monthlyDepreciation),
                capexRecovery: 0,
                obligations: 0,
                retainedEarningsPct: policy.retainedEarningsPct,
                zakatEnabled: policy.zakatEnabled,
              }
        }
        extraContent={(vals) => {
          const wf = computeProfitSharingWaterfall({
            revenue: Number(vals.revenue || 0),
            expenses: Number(vals.expenses || 0),
            depreciation: Number(vals.depreciation || 0),
            capexRecovery: Number(vals.capexRecovery || 0),
            obligations: Number(vals.obligations || 0),
            zakatEnabled: Boolean(vals.zakatEnabled),
            retainedEarningsPct: Number(vals.retainedEarningsPct || 0),
            investors,
          });
          return (
            <div className="p-3.5 rounded-xl bg-[#F6F8F6] dark:bg-[#11241C] border border-[#E2E8E3] dark:border-[#1B3529] space-y-1.5 font-mono text-xs">
              <div className="flex justify-between">
                <span>Laba Kotor:</span>
                <span>{formatIdr(wf.grossProfit)}</span>
              </div>
              <div className="flex justify-between">
                <span>Laba Sebelum Zakat:</span>
                <span>{formatIdr(wf.netBeforeZakat)}</span>
              </div>
              <div className="flex justify-between">
                <span>Zakat (2,5%):</span>
                <span>-{formatIdr(wf.zakatAmount)}</span>
              </div>
              <div className="flex justify-between">
                <span>Laba Ditahan ({Number(vals.retainedEarningsPct || 0)}%):</span>
                <span>-{formatIdr(wf.retainedEarningsAmount)}</span>
              </div>
              <div className="flex justify-between font-bold text-[#0C3B2E] dark:text-[#86C390] pt-1.5 border-t border-[#D4DFD7] dark:border-[#244435]">
                <span>Laba Dapat Dibagikan:</span>
                <span>{formatIdr(wf.distributableProfit)}</span>
              </div>
            </div>
          );
        }}
        onClose={() => setCycleFormModal({ open: false, editing: null })}
        onSubmit={async (vals, idempotencyKey) => {
          const editing = cycleFormModal.editing;
          const tid = showLoading(STANDARD_TOAST_MESSAGES.loading);
          try {
            const wf = computeProfitSharingWaterfall({
              revenue: Number(vals.revenue || 0),
              expenses: Number(vals.expenses || 0),
              depreciation: Number(vals.depreciation || 0),
              capexRecovery: Number(vals.capexRecovery || 0),
              obligations: Number(vals.obligations || 0),
              zakatEnabled: Boolean(vals.zakatEnabled),
              retainedEarningsPct: Number(vals.retainedEarningsPct || 0),
              investors,
            });
            await saveCrudRecord({
              tenantId: tenant.tenantId,
              collection: 'profit_sharing',
              docId: editing?.id,
              idempotencyKey,
              payload: {
                cycleName: String(vals.cycleName || '').trim(),
                periodStart: String(vals.periodStart || ''),
                periodEnd: String(vals.periodEnd || ''),
                revenue: Number(vals.revenue || 0),
                expenses: Number(vals.expenses || 0),
                grossProfit: wf.grossProfit,
                depreciation: Number(vals.depreciation || 0),
                capexRecovery: Number(vals.capexRecovery || 0),
                obligations: Number(vals.obligations || 0),
                netBeforeZakat: wf.netBeforeZakat,
                zakatEnabled: Boolean(vals.zakatEnabled),
                zakatAmount: wf.zakatAmount,
                retainedEarningsPct: Number(vals.retainedEarningsPct || 0),
                retainedEarningsAmount: wf.retainedEarningsAmount,
                distributableProfit: wf.distributableProfit,
                allocations: wf.allocations,
                status: editing?.status || 'pending_approval',
                approvedBy: editing?.approvedBy || '',
              },
            });
            resolveToast(
              tid,
              editing
                ? STANDARD_TOAST_MESSAGES.updated
                : 'Perhitungan Profit Sharing diajukan untuk persetujuan.',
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
              tenantId: tenant.tenantId,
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
                    tenantId: tenant.tenantId,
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

      {/* Modal Detail & Riwayat Investor */}
      <MotionModal
        open={Boolean(detailInvestor)}
        onClose={() => setDetailInvestor(null)}
        title={detailInvestor ? `Detail Investor · ${detailInvestor.name}` : ''}
        subtitle={
          detailInvestor
            ? `${detailInvestor.email || 'Email belum ditautkan'} · Status ${detailInvestor.status}`
            : undefined
        }
        maxWidthClass="max-w-lg"
      >
        {detailInvestor && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-3 gap-2">
              <div className="p-3 rounded-lg bg-[#F6F8F6] dark:bg-[#11241B]">
                <div className="text-[#5B6D62]">Modal Disetor</div>
                <div className="font-mono font-bold text-sm">
                  {formatIdr(detailInvestor.capitalInvested)}
                </div>
              </div>
              <div className="p-3 rounded-lg bg-[#F6F8F6] dark:bg-[#11241B]">
                <div className="text-[#5B6D62]">Kepemilikan</div>
                <div className="font-mono font-bold text-sm">
                  {formatPct(detailInvestor.ownershipPct)}
                </div>
              </div>
              <div className="p-3 rounded-lg bg-[#F6F8F6] dark:bg-[#11241B]">
                <div className="text-[#5B6D62]">Bobot Bagi Hasil</div>
                <div className="font-mono font-bold text-sm">
                  {detailInvestor.allocationWeight}x
                </div>
              </div>
            </div>
            <div>
              <div className="font-semibold mb-1.5">Riwayat Setoran &amp; Perubahan Modal</div>
              {!detailInvestor.capitalHistory || detailInvestor.capitalHistory.length === 0 ? (
                <div className="text-[#5B6D62]">Belum ada catatan riwayat perubahan modal.</div>
              ) : (
                <div className="divide-y divide-[#EBF0EC] dark:divide-[#183025]">
                  {detailInvestor.capitalHistory.map((h, idx) => (
                    <div key={idx} className="py-2 flex justify-between">
                      <span>
                        {h.date} · {h.note}
                      </span>
                      <span className="font-mono font-semibold">{formatIdr(h.amount)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </MotionModal>
    </div>
  );
}
