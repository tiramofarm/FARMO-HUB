import React, { useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { deleteCrudRecord, saveCrudRecord } from '../../services/crudService';
import { STANDARD_TOAST_MESSAGES, useToast } from '../../context/ToastContext';
import {
  computeCashFlowForecast,
  computeFinancialHealth,
  type FinancialSummary,
} from '../../lib/financialEngine';
import { formatIdr, formatKg, formatPct, todayIso } from '../../lib/formatters';
import type { SimulationScenario, TenantRole } from '../../types/farmo';
import { KpiMetric, PanelCard, StatusText } from '../ui/Primitives';
import { KpiDrilldownModal, type KpiDrilldownData } from '../dashboard/KpiDrilldownModal';
import { TableToolbar } from '../shared/TableToolbar';
import { DataTable, type DataTableColumn } from '../shared/DataTable';
import { UniversalFormModal } from '../shared/UniversalFormModal';
import { DeleteConfirmationModal } from '../shared/DeleteConfirmationModal';
import type { CrudFieldRule } from '../../services/validationService';

interface Props {
  tenantId: string;
  uid: string;
  role: TenantRole;
  summary: FinancialSummary;
  simulations: SimulationScenario[];
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

const SCENARIO_LABEL: Record<SimulationScenario['scenarioType'], string> = {
  optimistic: 'Optimistis',
  normal: 'Normal',
  pessimistic: 'Pesimistis',
  custom: 'Custom',
};

export function BusinessIntelligenceView({
  tenantId,
  role,
  summary,
  simulations,
  onRefresh,
}: Props) {
  const { showLoading, resolveToast } = useToast();
  const cashForecast = useMemo(() => computeCashFlowForecast(summary), [summary]);
  const health = useMemo(() => computeFinancialHealth(summary), [summary]);

  // RBAC aligned with firestore.rules
  const canCreateSim = ['tenant_super_admin', 'admin', 'finance', 'pengelola', 'anggota'].includes(role);
  const canEditSim = ['tenant_super_admin', 'admin', 'finance', 'pengelola'].includes(role);
  const canDeleteSim = ['tenant_super_admin', 'admin'].includes(role);

  const [drilldown, setDrilldown] = useState<KpiDrilldownData | null>(null);

  // Interactive simulator state
  const [simName, setSimName] = useState('Skenario Siklus Berikutnya');
  const [simType, setSimType] = useState<SimulationScenario['scenarioType']>('normal');
  const [simBaglogs, setSimBaglogs] = useState('5000');
  const [simProdPerBaglog, setSimProdPerBaglog] = useState('0.4');
  const [simPrice, setSimPrice] = useState('16000');
  const [simOpex, setSimOpex] = useState('12000000');
  const [simCapex, setSimCapex] = useState('3000000');
  const [simLabor, setSimLabor] = useState('6000000');
  const [simRetained, setSimRetained] = useState('20');
  const [savingInline, setSavingInline] = useState(false);

  // Saved simulations table toolbar & CRUD modals
  const [simSearch, setSimSearch] = useState('');
  const [simSort, setSimSort] = useState('highest');
  const [simTypeFilter, setSimTypeFilter] = useState('all');
  const [simFormModal, setSimFormModal] = useState<{
    open: boolean;
    editing: SimulationScenario | null;
  }>({ open: false, editing: null });
  const [deleteTarget, setDeleteTarget] = useState<SimulationScenario | null>(null);

  const applyPreset = (preset: SimulationScenario['scenarioType']) => {
    setSimType(preset);
    if (preset === 'optimistic') {
      setSimProdPerBaglog('0.5');
      setSimPrice('18000');
      setSimOpex('11000000');
    } else if (preset === 'normal') {
      setSimProdPerBaglog('0.4');
      setSimPrice('16000');
      setSimOpex('12000000');
    } else if (preset === 'pessimistic') {
      setSimProdPerBaglog('0.28');
      setSimPrice('13500');
      setSimOpex('13500000');
    }
  };

  const calcOutputs = (vals: {
    baglogCount: number;
    productivityKgPerBaglog: number;
    sellingPricePerKg: number;
    opexMonthly: number;
    capexAllocation: number;
    laborCostMonthly: number;
  }) => {
    const baglogs = Math.max(1, Number(vals.baglogCount || 0));
    const yieldKg = baglogs * Number(vals.productivityKgPerBaglog || 0);
    const price = Number(vals.sellingPricePerKg || 0);
    const revenue = yieldKg * price;
    const totalCost =
      Number(vals.opexMonthly || 0) +
      Number(vals.laborCostMonthly || 0) +
      Number(vals.capexAllocation || 0);
    const netProfit = revenue - totalCost;
    const costPerKg = yieldKg > 0 ? totalCost / yieldKg : 0;
    const bepKg = price > 0 ? totalCost / price : 0;
    const roiPct = totalCost > 0 ? (netProfit / totalCost) * 100 : 0;
    return { yieldKg, revenue, totalCost, netProfit, costPerKg, bepKg, roiPct };
  };

  const simOutputs = useMemo(
    () =>
      calcOutputs({
        baglogCount: Number(simBaglogs || 0),
        productivityKgPerBaglog: Number(simProdPerBaglog || 0),
        sellingPricePerKg: Number(simPrice || 0),
        opexMonthly: Number(simOpex || 0),
        capexAllocation: Number(simCapex || 0),
        laborCostMonthly: Number(simLabor || 0),
      }),
    [simBaglogs, simProdPerBaglog, simPrice, simOpex, simCapex, simLabor],
  );

  const handleSaveSimulation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingInline || !canCreateSim) return;
    setSavingInline(true);
    const tid = showLoading(STANDARD_TOAST_MESSAGES.loading);
    try {
      await saveCrudRecord({
        tenantId,
        collection: 'simulations',
        payload: {
          name: simName.trim() || 'Simulasi',
          scenarioType: simType,
          baglogCount: Number(simBaglogs || 0),
          productivityKgPerBaglog: Number(simProdPerBaglog || 0),
          sellingPricePerKg: Number(simPrice || 0),
          opexMonthly: Number(simOpex || 0),
          capexAllocation: Number(simCapex || 0),
          laborCostMonthly: Number(simLabor || 0),
          retainedPct: Number(simRetained || 0),
          projectedRevenue: simOutputs.revenue,
          projectedNetProfit: simOutputs.netProfit,
          projectedCostPerKg: simOutputs.costPerKg,
          projectedBepKg: simOutputs.bepKg,
          projectedRoiPct: simOutputs.roiPct,
        },
      });
      resolveToast(tid, 'Simulasi tersimpan terpisah dari data aktual.', 'success');
      await onRefresh();
    } catch (err) {
      resolveToast(
        tid,
        err instanceof Error ? err.message : STANDARD_TOAST_MESSAGES.error,
        'error',
      );
    } finally {
      setSavingInline(false);
    }
  };

  const filteredSimulations = useMemo(() => {
    const q = simSearch.trim().toLowerCase();
    const list = simulations.filter((s) => {
      if (simTypeFilter !== 'all' && s.scenarioType !== simTypeFilter) return false;
      if (!q) return true;
      return s.name.toLowerCase().includes(q) || s.scenarioType.toLowerCase().includes(q);
    });
    return [...list].sort((a, b) => {
      if (simSort === 'lowest') return a.projectedNetProfit - b.projectedNetProfit;
      if (simSort === 'name_asc') return a.name.localeCompare(b.name);
      if (simSort === 'name_desc') return b.name.localeCompare(a.name);
      return b.projectedNetProfit - a.projectedNetProfit;
    });
  }, [simulations, simSearch, simSort, simTypeFilter]);

  const simFields: CrudFieldRule[] = useMemo(
    () => [
      { name: 'name', label: 'Nama Skenario', type: 'text', required: true },
      {
        name: 'scenarioType',
        label: 'Tipe Skenario',
        type: 'select',
        required: true,
        options: [
          { value: 'optimistic', label: 'Optimistis' },
          { value: 'normal', label: 'Normal' },
          { value: 'pessimistic', label: 'Pesimistis' },
          { value: 'custom', label: 'Custom' },
        ],
      },
      { name: 'baglogCount', label: 'Jumlah Baglog', type: 'number', required: true, min: 1 },
      {
        name: 'productivityKgPerBaglog',
        label: 'Produktivitas (kg/baglog)',
        type: 'number',
        required: true,
        min: 0.01,
        step: '0.01',
      },
      { name: 'sellingPricePerKg', label: 'Harga Jual / kg (IDR)', type: 'currency', required: true, min: 0 },
      { name: 'opexMonthly', label: 'OPEX Siklus (IDR)', type: 'currency', required: true, min: 0 },
      { name: 'laborCostMonthly', label: 'Tenaga Kerja (IDR)', type: 'currency', required: true, min: 0 },
      { name: 'capexAllocation', label: 'Alokasi CAPEX (IDR)', type: 'currency', required: true, min: 0 },
      { name: 'retainedPct', label: 'Laba Ditahan (%)', type: 'number', min: 0, max: 100, colSpan: 2 },
    ],
    [],
  );

  const simColumns: DataTableColumn<SimulationScenario>[] = [
    {
      key: 'name',
      label: 'Skenario',
      render: (s) => (
        <div>
          <div className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">{s.name}</div>
          <div className="text-[11px] text-[#5B6D62]">
            {s.baglogCount.toLocaleString('id-ID')} baglog · {s.productivityKgPerBaglog} kg/baglog @{' '}
            {formatIdr(s.sellingPricePerKg)}
          </div>
        </div>
      ),
    },
    {
      key: 'type',
      label: 'Tipe',
      render: (s) => (
        <StatusText
          label={SCENARIO_LABEL[s.scenarioType] || s.scenarioType}
          tone={
            s.scenarioType === 'optimistic'
              ? 'good'
              : s.scenarioType === 'pessimistic'
                ? 'bad'
                : 'neutral'
          }
        />
      ),
    },
    {
      key: 'revenue',
      label: 'Proyeksi Omzet',
      align: 'right',
      render: (s) => <span className="font-mono">{formatIdr(s.projectedRevenue)}</span>,
    },
    {
      key: 'bep',
      label: 'Proyeksi BEP',
      align: 'right',
      render: (s) => <span className="font-mono">{formatKg(s.projectedBepKg)}</span>,
    },
    {
      key: 'net',
      label: 'Laba Bersih (ROI)',
      align: 'right',
      render: (s) => (
        <div className="font-mono">
          <div className={`font-bold ${s.projectedNetProfit >= 0 ? 'text-[#16794B]' : 'text-red-600'}`}>
            {formatIdr(s.projectedNetProfit)}
          </div>
          <div className="text-[11px] text-[#5B6D62]">ROI {formatPct(s.projectedRoiPct)}</div>
        </div>
      ),
    },
  ];

  // Drilldown builders for BI KPI Cards
  const healthRows = useMemo(
    () => [
      ...health.indicators.map((ind, idx) => ({
        id: `ind_${idx}`,
        date: todayIso(),
        ref: 'RASIO',
        title: ind.name,
        subtitle: ind.formula,
        badge: 'AKTUAL',
        amount: 0,
        amountLabel: ind.valueLabel,
      })),
      ...cashForecast.map((c) => ({
        id: `cf_${c.horizonDays}`,
        date: todayIso(),
        ref: `${c.horizonDays} HARI`,
        title: `Proyeksi Kas Akhir (${c.horizonDays} Hari)`,
        subtitle: c.deficitRisk ? 'Peringatan potensi defisit kas' : 'Arus kas diproyeksikan positif',
        badge: c.deficitRisk ? 'RISIKO DEFISIT' : 'ESTIMASI',
        amount: c.projectedCashEnd,
        amountLabel: formatIdr(c.projectedCashEnd),
      })),
    ],
    [health.indicators, cashForecast],
  );

  const openBiDrilldown = (kind: 'cost' | 'bep' | 'mos' | 'health', layoutId: string) => {
    const totalProdCost = summary.totalOpex + summary.totalPayroll + summary.monthlyDepreciation;
    if (kind === 'cost') {
      setDrilldown({
        id: 'bi-cost-per-kg',
        layoutId,
        title: 'Cost per KG (Aktual)',
        subtitle: 'Biaya pokok produksi per kilogram panen tanpa double counting',
        heroValue: formatIdr(summary.costPerKg),
        heroLabel: 'Biaya Produksi / Kg',
        periodLabel: 'Periode Analisis Aktif',
        formulaNote: 'Cost per KG = (OPEX + Upah Pekerja + Penyusutan Proporsional) ÷ Total Produksi (kg)',
        breakdown: [
          { label: 'Total OPEX Periode', value: formatIdr(summary.totalOpex) },
          { label: 'Upah Pekerja Belum Tercatat di OPEX', value: formatIdr(summary.totalPayroll) },
          { label: 'Penyusutan Aset Tetap Proporsional', value: formatIdr(summary.monthlyDepreciation) },
          { label: 'Total Basis Biaya', value: formatIdr(totalProdCost) },
          { label: 'Total Produksi (Basis Pembagi)', value: formatKg(summary.totalHarvestKg) },
          { label: 'Cost per KG (Aktual)', value: formatIdr(summary.costPerKg), isTotal: true },
        ],
        rowsTitle: 'Indikator & Proyeksi Pendukung',
        rows: healthRows,
      });
      return;
    }
    if (kind === 'bep') {
      setDrilldown({
        id: 'bi-bep',
        layoutId,
        title: 'Break-Even Point (BEP) Volume & Omzet',
        subtitle: 'Titik impas volume penjualan agar seluruh biaya operasional tertutup',
        heroValue: formatKg(summary.bepKg),
        heroLabel: 'Volume BEP Minimal',
        periodLabel: 'Periode Analisis Aktif',
        formulaNote: 'BEP Volume = Biaya Tetap ÷ Margin Kontribusi per KG; BEP Omzet = BEP Volume × Harga Rata-rata.',
        breakdown: [
          { label: 'BEP Volume (Kg)', value: formatKg(summary.bepKg) },
          { label: 'BEP Omzet (Rupiah)', value: formatIdr(summary.bepRupiah) },
          { label: 'Margin Kontribusi / Kg', value: formatIdr(summary.contributionMarginPerKg) },
          { label: 'Volume Panen Layak Jual', value: formatKg(summary.sellableHarvestKg), isTotal: true },
        ],
        rowsTitle: 'Indikator & Proyeksi Pendukung',
        rows: healthRows,
      });
      return;
    }
    if (kind === 'mos') {
      setDrilldown({
        id: 'bi-mos',
        layoutId,
        title: 'Margin of Safety',
        subtitle: 'Batas aman penurunan omzet sebelum bisnis menyentuh titik impas (BEP)',
        heroValue: formatPct(summary.marginOfSafetyPct),
        heroLabel: 'Rasio Margin of Safety',
        periodLabel: 'Periode Analisis Aktif',
        formulaNote: 'Margin of Safety = ((Omzet Aktual - BEP Omzet) ÷ Omzet Aktual) × 100%',
        breakdown: [
          { label: 'Omzet Aktual Periode', value: formatIdr(summary.totalRevenue) },
          { label: 'BEP Omzet', value: formatIdr(summary.bepRupiah) },
          { label: 'Margin Kontribusi / Kg', value: formatIdr(summary.contributionMarginPerKg) },
          { label: 'Margin of Safety (%)', value: formatPct(summary.marginOfSafetyPct), isTotal: true },
        ],
        rowsTitle: 'Indikator & Proyeksi Pendukung',
        rows: healthRows,
      });
      return;
    }

    setDrilldown({
      id: 'bi-health',
      layoutId,
      title: 'Financial Health Score',
      subtitle: 'Penilaian kesehatan keuangan berbasis rasio aktual dan kecukupan kas',
      heroValue:
        health.sufficientData && health.score !== null ? `${health.score} / 100` : 'Data Belum Cukup',
      heroLabel: 'Skor Kesehatan Keuangan',
      periodLabel: 'Evaluasi Rasio Aktual',
      formulaNote: health.sufficientData
        ? 'Skor dihitung dari rasio profitabilitas, likuiditas kas, BEP, dan kestabilan biaya aktual.'
        : `Alasan belum dinilai: ${health.missingReasons.join(', ')}`,
      breakdown: [
        ...health.indicators.map((ind) => ({ label: ind.name, value: ind.valueLabel })),
        {
          label: 'Skor Akhir',
          value: health.sufficientData && health.score !== null ? `${health.score} / 100` : 'Belum Cukup Data',
          isTotal: true,
        },
      ],
      rowsTitle: 'Rincian Rasio & Proyeksi Cash Flow',
      rows: healthRows,
    });
  };

  return (
    <div className="space-y-6">
      {/* Financial Intelligence: Cost per KG, BEP, Health Score */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiMetric
          label="Cost per KG (Aktual)"
          value={formatIdr(summary.costPerKg)}
          meta="Tanpa double counting · Klik rincian"
          layoutId="kpi-bi-cost-per-kg"
          onClick={() => openBiDrilldown('cost', 'kpi-bi-cost-per-kg')}
        />
        <KpiMetric
          label="BEP Volume"
          value={formatKg(summary.bepKg)}
          meta={`BEP Omzet: ${formatIdr(summary.bepRupiah)}`}
          layoutId="kpi-bi-bep-vol"
          onClick={() => openBiDrilldown('bep', 'kpi-bi-bep-vol')}
        />
        <KpiMetric
          label="Margin of Safety"
          value={formatPct(summary.marginOfSafetyPct)}
          meta={`CM: ${formatIdr(summary.contributionMarginPerKg)}/kg`}
          layoutId="kpi-bi-mos"
          onClick={() => openBiDrilldown('mos', 'kpi-bi-mos')}
        />
        <KpiMetric
          label="Financial Health Score"
          value={health.sufficientData && health.score !== null ? `${health.score} / 100` : 'Data Belum Cukup'}
          meta={health.sufficientData ? 'Dihitung dari rasio aktual' : health.missingReasons[0]}
          tone={health.sufficientData ? 'positive' : 'warning'}
          layoutId="kpi-bi-health"
          onClick={() => openBiDrilldown('health', 'kpi-bi-health')}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Cash Flow Forecast 7, 30, 60, 90 Days */}
        <PanelCard
          title="Prediksi Cash Flow (7 / 30 / 60 / 90 Hari)"
          subtitle="Memperhitungkan kas, piutang, utang, OPEX & upah (Label: ESTIMASI)"
        >
          <div className="h-56 mb-4">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={cashForecast.map((c) => ({
                  name: `${c.horizonDays} Hr`,
                  kas: Math.round(c.projectedCashEnd),
                }))}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8E3" />
                <XAxis dataKey="name" tick={{ fontSize: 12 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip formatter={(v) => formatIdr(Number(v ?? 0))} />
                <Bar dataKey="kas" name="Estimasi Kas Akhir" fill="#0C3B2E" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="divide-y divide-[#EBF0EC] dark:divide-[#183025] text-xs">
            {cashForecast.map((c) => (
              <div key={c.horizonDays} className="py-2 flex items-center justify-between">
                <span>Proyeksi {c.horizonDays} Hari</span>
                <span className={`font-mono font-semibold ${c.deficitRisk ? 'text-red-600' : ''}`}>
                  {formatIdr(c.projectedCashEnd)} {c.deficitRisk ? '(Potensi Defisit Kas)' : ''}
                </span>
              </div>
            ))}
          </div>
        </PanelCard>

        {/* Financial Health Breakdown */}
        <PanelCard
          title="Indikator Kesehatan Keuangan & Rumus"
          subtitle="Tidak pernah memberikan skor palsu jika data kurang"
        >
          <div className="divide-y divide-[#EBF0EC] dark:divide-[#183025] text-xs">
            {health.indicators.map((ind) => (
              <div key={ind.name} className="py-3 flex items-center justify-between gap-4">
                <div>
                  <div className="font-semibold">{ind.name}</div>
                  <div className="text-[#5B6D62] font-mono text-[11px]">{ind.formula}</div>
                </div>
                <div className="text-right font-mono font-semibold">{ind.valueLabel}</div>
              </div>
            ))}
          </div>
        </PanelCard>
      </div>

      {/* Simulation Engine */}
      <PanelCard
        title="Simulation Engine (Terpisah dari Data Aktual)"
        subtitle="Uji skenario Optimistis, Normal, Pesimistis, atau Custom sebelum mengambil keputusan"
      >
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <form onSubmit={handleSaveSimulation} className="space-y-3 text-xs">
            <div className="flex items-center gap-1 p-1 bg-[#E9EFEA] dark:bg-[#12261D] rounded-lg">
              {(['optimistic', 'normal', 'pessimistic', 'custom'] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => applyPreset(p)}
                  className={`flex-1 py-1.5 rounded-md font-medium capitalize ${
                    simType === p
                      ? 'bg-white dark:bg-[#0D1E17] text-[#0C3B2E] dark:text-[#EAF3ED] shadow-sm'
                      : 'text-[#5B6D62]'
                  }`}
                >
                  {SCENARIO_LABEL[p]}
                </button>
              ))}
            </div>
            <input
              value={simName}
              onChange={(e) => setSimName(e.target.value)}
              placeholder="Nama Skenario"
              className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent"
            />
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-medium mb-1">Jumlah Baglog</label>
                <input
                  type="number"
                  value={simBaglogs}
                  onChange={(e) => {
                    setSimType('custom');
                    setSimBaglogs(e.target.value);
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Produktivitas (kg/baglog)</label>
                <input
                  type="number"
                  step="0.01"
                  value={simProdPerBaglog}
                  onChange={(e) => {
                    setSimType('custom');
                    setSimProdPerBaglog(e.target.value);
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Harga Jual / kg (IDR)</label>
                <input
                  type="number"
                  value={simPrice}
                  onChange={(e) => {
                    setSimType('custom');
                    setSimPrice(e.target.value);
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">OPEX Siklus (IDR)</label>
                <input
                  type="number"
                  value={simOpex}
                  onChange={(e) => {
                    setSimType('custom');
                    setSimOpex(e.target.value);
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Tenaga Kerja (IDR)</label>
                <input
                  type="number"
                  value={simLabor}
                  onChange={(e) => {
                    setSimType('custom');
                    setSimLabor(e.target.value);
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Alokasi CAPEX (IDR)</label>
                <input
                  type="number"
                  value={simCapex}
                  onChange={(e) => {
                    setSimType('custom');
                    setSimCapex(e.target.value);
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono"
                />
              </div>
              <div className="col-span-2">
                <label className="block font-medium mb-1">Laba Ditahan (%)</label>
                <input
                  type="number"
                  value={simRetained}
                  onChange={(e) => setSimRetained(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono"
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={!canCreateSim || savingInline}
              className="w-full py-2.5 rounded-lg bg-[#0C3B2E] text-white font-semibold disabled:opacity-50"
            >
              {savingInline ? 'Menyimpan...' : 'Simpan Skenario Simulasi'}
            </button>
          </form>

          <div className="p-4 rounded-xl bg-[#F6F8F6] dark:bg-[#11241C] space-y-2.5 text-xs font-mono self-start">
            <div className="font-sans font-semibold text-sm text-[#0C3B2E] dark:text-[#EAF3ED]">
              Hasil Proyeksi Simulasi (Non-Aktual)
            </div>
            <div className="flex justify-between">
              <span>Estimasi Panen:</span>
              <span>{formatKg(simOutputs.yieldKg)}</span>
            </div>
            <div className="flex justify-between">
              <span>Proyeksi Omzet:</span>
              <span>{formatIdr(simOutputs.revenue)}</span>
            </div>
            <div className="flex justify-between">
              <span>Total Biaya + CAPEX:</span>
              <span>{formatIdr(simOutputs.totalCost)}</span>
            </div>
            <div className="flex justify-between">
              <span>Proyeksi Cost / KG:</span>
              <span>{formatIdr(simOutputs.costPerKg)}</span>
            </div>
            <div className="flex justify-between">
              <span>Proyeksi BEP:</span>
              <span>{formatKg(simOutputs.bepKg)}</span>
            </div>
            <div className="flex justify-between font-bold text-[#0C3B2E] dark:text-[#86C390] pt-2 border-t border-[#D4DFD7] dark:border-[#244435]">
              <span>Proyeksi Laba Bersih (ROI {formatPct(simOutputs.roiPct)}):</span>
              <span>{formatIdr(simOutputs.netProfit)}</span>
            </div>
          </div>
        </div>
      </PanelCard>

      {/* Saved Simulations Reusable CRUD Table */}
      <PanelCard
        title="Daftar Skenario Simulasi Tersimpan"
        subtitle="Bandingkan, ubah, atau hapus skenario perencanaan yang tersimpan"
      >
        <div className="space-y-4">
          <TableToolbar
            searchQuery={simSearch}
            onSearchChange={setSimSearch}
            searchPlaceholder="Cari nama atau tipe skenario..."
            sortValue={simSort}
            onSortChange={setSimSort}
            sortOptions={[
              { value: 'highest', label: 'Laba Proyeksi Tertinggi' },
              { value: 'lowest', label: 'Laba Proyeksi Terendah' },
              { value: 'name_asc', label: 'Nama (A-Z)' },
              { value: 'name_desc', label: 'Nama (Z-A)' },
            ]}
            filters={[
              {
                id: 'scenarioType',
                label: 'Tipe',
                value: simTypeFilter,
                onChange: setSimTypeFilter,
                options: [
                  { value: 'all', label: 'Semua Tipe' },
                  { value: 'optimistic', label: 'Optimistis' },
                  { value: 'normal', label: 'Normal' },
                  { value: 'pessimistic', label: 'Pesimistis' },
                  { value: 'custom', label: 'Custom' },
                ],
              },
            ]}
            onResetFilters={() => {
              setSimSearch('');
              setSimSort('highest');
              setSimTypeFilter('all');
            }}
            totalCount={simulations.length}
            filteredCount={filteredSimulations.length}
            entityLabel="skenario"
            canAdd={canCreateSim}
            addButtonLabel="Buat Skenario Baru"
            onAddClick={() => setSimFormModal({ open: true, editing: null })}
          />

          <DataTable
            data={filteredSimulations}
            columns={simColumns}
            canEdit={canEditSim}
            canDelete={canDeleteSim}
            onEdit={(row) => setSimFormModal({ open: true, editing: row })}
            onDelete={(row) => setDeleteTarget(row)}
            emptyTitle="Belum Ada Skenario Tersimpan"
            emptyDescription="Simpan simulasi bisnis untuk membandingkan proyeksi BEP, biaya pokok, dan laba."
            emptyActionLabel={canCreateSim ? 'Buat Skenario Baru' : undefined}
            onEmptyAction={canCreateSim ? () => setSimFormModal({ open: true, editing: null }) : undefined}
          />
        </div>
      </PanelCard>

      {/* Universal Form: Simulation */}
      <UniversalFormModal
        open={simFormModal.open}
        mode={simFormModal.editing ? 'edit' : 'create'}
        title={
          simFormModal.editing
            ? `Edit Skenario · ${simFormModal.editing.name}`
            : 'Buat Skenario Simulasi Baru'
        }
        fields={simFields}
        maxWidthClass="max-w-xl"
        initialValues={
          simFormModal.editing
            ? {
                name: simFormModal.editing.name,
                scenarioType: simFormModal.editing.scenarioType,
                baglogCount: simFormModal.editing.baglogCount,
                productivityKgPerBaglog: simFormModal.editing.productivityKgPerBaglog,
                sellingPricePerKg: simFormModal.editing.sellingPricePerKg,
                opexMonthly: simFormModal.editing.opexMonthly,
                laborCostMonthly: simFormModal.editing.laborCostMonthly,
                capexAllocation: simFormModal.editing.capexAllocation,
                retainedPct: simFormModal.editing.retainedPct,
              }
            : {
                name: 'Skenario Siklus Baru',
                scenarioType: 'normal',
                baglogCount: 5000,
                productivityKgPerBaglog: 0.4,
                sellingPricePerKg: 16000,
                opexMonthly: 12000000,
                laborCostMonthly: 6000000,
                capexAllocation: 3000000,
                retainedPct: 20,
              }
        }
        extraContent={(vals) => {
          const out = calcOutputs({
            baglogCount: Number(vals.baglogCount || 0),
            productivityKgPerBaglog: Number(vals.productivityKgPerBaglog || 0),
            sellingPricePerKg: Number(vals.sellingPricePerKg || 0),
            opexMonthly: Number(vals.opexMonthly || 0),
            capexAllocation: Number(vals.capexAllocation || 0),
            laborCostMonthly: Number(vals.laborCostMonthly || 0),
          });
          return (
            <div className="p-3 rounded-xl bg-[#F6F8F6] dark:bg-[#11241B] border border-[#E2E8E3] dark:border-[#1B3529] space-y-1 font-mono text-xs">
              <div className="flex justify-between">
                <span>Estimasi Panen / Omzet:</span>
                <span>
                  {formatKg(out.yieldKg)} · {formatIdr(out.revenue)}
                </span>
              </div>
              <div className="flex justify-between">
                <span>Proyeksi Cost / KG &amp; BEP:</span>
                <span>
                  {formatIdr(out.costPerKg)} · {formatKg(out.bepKg)}
                </span>
              </div>
              <div className="flex justify-between font-bold text-[#0C3B2E] dark:text-[#86C390]">
                <span>Proyeksi Laba Bersih (ROI {formatPct(out.roiPct)}):</span>
                <span>{formatIdr(out.netProfit)}</span>
              </div>
            </div>
          );
        }}
        onClose={() => setSimFormModal({ open: false, editing: null })}
        onSubmit={async (vals, idempotencyKey) => {
          const editing = simFormModal.editing;
          const tid = showLoading(STANDARD_TOAST_MESSAGES.loading);
          try {
            const out = calcOutputs({
              baglogCount: Number(vals.baglogCount || 0),
              productivityKgPerBaglog: Number(vals.productivityKgPerBaglog || 0),
              sellingPricePerKg: Number(vals.sellingPricePerKg || 0),
              opexMonthly: Number(vals.opexMonthly || 0),
              capexAllocation: Number(vals.capexAllocation || 0),
              laborCostMonthly: Number(vals.laborCostMonthly || 0),
            });
            await saveCrudRecord({
              tenantId,
              collection: 'simulations',
              docId: editing?.id,
              idempotencyKey,
              payload: {
                name: String(vals.name || '').trim(),
                scenarioType: String(vals.scenarioType || 'normal'),
                baglogCount: Number(vals.baglogCount || 0),
                productivityKgPerBaglog: Number(vals.productivityKgPerBaglog || 0),
                sellingPricePerKg: Number(vals.sellingPricePerKg || 0),
                opexMonthly: Number(vals.opexMonthly || 0),
                capexAllocation: Number(vals.capexAllocation || 0),
                laborCostMonthly: Number(vals.laborCostMonthly || 0),
                retainedPct: Number(vals.retainedPct || 0),
                projectedRevenue: out.revenue,
                projectedNetProfit: out.netProfit,
                projectedCostPerKg: out.costPerKg,
                projectedBepKg: out.bepKg,
                projectedRoiPct: out.roiPct,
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

      {/* Delete Confirmation Modal */}
      <DeleteConfirmationModal
        open={Boolean(deleteTarget)}
        itemLabel={
          deleteTarget
            ? `${deleteTarget.name} (${SCENARIO_LABEL[deleteTarget.scenarioType]})`
            : undefined
        }
        onCancel={() => setDeleteTarget(null)}
        onConfirmDelete={async () => {
          if (!deleteTarget) return;
          const tid = showLoading(STANDARD_TOAST_MESSAGES.loading);
          try {
            await deleteCrudRecord({
              tenantId,
              collection: 'simulations',
              docId: deleteTarget.id,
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
      />

      <KpiDrilldownModal data={drilldown} onClose={() => setDrilldown(null)} />
    </div>
  );
}
