import React, { useEffect, useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ReferenceArea,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from 'recharts';
import {
  AlertTriangle,
  CheckCircle2,
  Plus,
  Thermometer,
  Trash2,
} from 'lucide-react';
import type { StatistikSubId } from '../../config/navigation';
import { extractClimateTargets } from '../../lib/accountingConfig';
import {
  computeDashboardMetrics,
  computeProductionForecast,
  computeReceivablesAndPayables,
} from '../../lib/financialEngine';
import { formatIdr, formatKg } from '../../lib/formatters';
import { isDateInRange, resolvePeriodRange } from '../../lib/periodFilterEngine';
import {
  computeClimateAnalytics,
  computeCorrelationAnalytics,
  computeDescriptiveBlock,
  computeFinanceProductivityAnalytics,
  computeMonthlyTrends,
  computeProductionAnalytics,
  computeSalesAnalytics,
  type DescriptiveStatBlock,
} from '../../lib/statisticsEngine';
import { createTenantDoc, deleteTenantDoc } from '../../services/tenantDataService';
import type {
  AssetRecord,
  BaglogBatch,
  ClimateRecord,
  InvestorRecord,
  MasterItem,
  OpexBudget,
  PayrollRecord,
  PeriodFilterState,
  ProductionRecord,
  ProfitSharingCycle,
  SaleRecord,
  Tenant,
  TenantRole,
  TransactionRecord,
} from '../../types/farmo';
import { EmptyState, KpiMetric, PanelCard } from '../ui/Primitives';
import { PeriodFilterBar } from '../common/PeriodFilterBar';
import { MotionButton } from '../motion/MotionPrimitives';
import { StatistikChartStudio } from './StatistikChartStudio';

interface StatistikViewProps {
  tenant: Tenant;
  uid: string;
  role: TenantRole;
  activeSubTab: StatistikSubId;
  onSubTabChange: (sub: StatistikSubId) => void;
  periodFilter: PeriodFilterState;
  onPeriodChange: (next: PeriodFilterState) => void;
  masterItems: MasterItem[];
  transactions: TransactionRecord[];
  sales: SaleRecord[];
  production: ProductionRecord[];
  baglogs: BaglogBatch[];
  climate: ClimateRecord[];
  payroll: PayrollRecord[];
  assets: AssetRecord[];
  budgets: OpexBudget[];
  investors: InvestorRecord[];
  profitSharing: ProfitSharingCycle[];
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

const SUB_TABS: Array<{ id: StatistikSubId; label: string; roles?: TenantRole[] }> = [
  { id: 'ringkasan', label: 'Ringkasan Data' },
  { id: 'deskriptif', label: 'Statistik Deskriptif' },
  { id: 'penjualan', label: 'Analisis Penjualan' },
  { id: 'tren_bulanan', label: 'Tren Bulanan' },
  { id: 'produksi', label: 'Analisis Produksi' },
  { id: 'iklim', label: 'Iklim Kumbung' },
  { id: 'korelasi', label: 'Korelasi & Tren' },
  {
    id: 'keuangan_produktivitas',
    label: 'Keuangan & Produktivitas',
    roles: ['tenant_super_admin', 'admin', 'finance', 'pengelola'],
  },
  { id: 'grafik', label: 'Grafik' },
];

const COLORS = ['#0C3B2E', '#6D9773', '#BB8A52', '#2F6F5E', '#C2593F'];

export function StatistikView({
  tenant,
  uid,
  role,
  activeSubTab,
  onSubTabChange,
  periodFilter,
  onPeriodChange,
  masterItems,
  transactions,
  sales,
  production,
  baglogs,
  climate,
  payroll,
  assets,
  budgets,
  investors,
  profitSharing,
  onRefresh,
  onNotify,
}: StatistikViewProps) {
  const [subTab, setSubTab] = useState<StatistikSubId>(activeSubTab);
  useEffect(() => {
    setSubTab(activeSubTab);
  }, [activeSubTab]);

  const switchSub = (id: StatistikSubId) => {
    setSubTab(id);
    onSubTabChange(id);
  };

  const canConfigClimate = ['tenant_super_admin', 'admin', 'pengelola', 'finance'].includes(role);
  const resolvedPeriod = useMemo(
    () => resolvePeriodRange(periodFilter, baglogs),
    [periodFilter, baglogs],
  );
  const climateTargets = useMemo(() => extractClimateTargets(masterItems), [masterItems]);

  // Filters for submenus
  const [descKey, setDescKey] = useState('sales');
  const [saleProdFilter, setSaleProdFilter] = useState('');
  const [saleCustFilter, setSaleCustFilter] = useState('');
  const [saleChannelFilter, setSaleChannelFilter] = useState('all');
  const [climateLocFilter, setClimateLocFilter] = useState('all');
  const [selectedCorrId, setSelectedCorrId] = useState('temp_harvest');

  // Climate Target Configurator Form
  const [tLocation, setTLocation] = useState('Kumbung 1');
  const [tSpecies, setTSpecies] = useState('Jamur Tiram Putih');
  const [tTempMin, setTTempMin] = useState('22');
  const [tTempMax, setTTempMax] = useState('28');
  const [tRhMin, setTRhMin] = useState('80');
  const [tRhMax, setTRhMax] = useState('90');

  // Shared core metrics
  const dashMetrics = useMemo(
    () =>
      computeDashboardMetrics({
        period: resolvedPeriod,
        transactions,
        sales,
        production,
        payroll,
        assets,
        baglogs,
        budgets,
        investors,
        profitSharing,
      }),
    [resolvedPeriod, transactions, sales, production, payroll, assets, baglogs, budgets, investors, profitSharing],
  );

  const arAp = useMemo(
    () => computeReceivablesAndPayables({ transactions, sales, payroll }),
    [transactions, sales, payroll],
  );

  const prodStats = useMemo(
    () => computeProductionAnalytics({ period: resolvedPeriod, production, baglogs, payroll }),
    [resolvedPeriod, production, baglogs, payroll],
  );

  const salesStats = useMemo(
    () =>
      computeSalesAnalytics({
        period: resolvedPeriod,
        sales,
        transactions,
        productFilter: saleProdFilter,
        customerFilter: saleCustFilter,
        channelFilter: saleChannelFilter,
      }),
    [resolvedPeriod, sales, transactions, saleProdFilter, saleCustFilter, saleChannelFilter],
  );

  const climateStats = useMemo(
    () =>
      computeClimateAnalytics({
        period: resolvedPeriod,
        climate,
        targets: climateTargets,
        locationFilter: climateLocFilter,
      }),
    [resolvedPeriod, climate, climateTargets, climateLocFilter],
  );

  const monthlyTrends = useMemo(
    () => computeMonthlyTrends({ transactions, sales, production, payroll, assets }),
    [transactions, sales, production, payroll, assets],
  );

  const corrPairs = useMemo(
    () =>
      computeCorrelationAnalytics({
        period: resolvedPeriod,
        transactions,
        sales,
        production,
        climate,
        baglogs,
        payroll,
      }),
    [resolvedPeriod, transactions, sales, production, climate, baglogs, payroll],
  );

  const finProd = useMemo(
    () =>
      computeFinanceProductivityAnalytics({
        period: resolvedPeriod,
        transactions,
        sales,
        production,
        payroll,
        baglogs,
        assets,
        investors,
      }),
    [resolvedPeriod, transactions, sales, production, payroll, baglogs, assets, investors],
  );

  const forecast = useMemo(
    () => computeProductionForecast({ baglogs, production, climate }),
    [baglogs, production, climate],
  );

  const descriptiveBlocks: DescriptiveStatBlock[] = useMemo(() => {
    const inCur = <T,>(arr: T[], getDate: (x: T) => string) =>
      arr.filter((x) => isDateInRange(getDate(x), resolvedPeriod.startDate, resolvedPeriod.endDate));
    const inPrev = <T,>(arr: T[], getDate: (x: T) => string) =>
      arr.filter((x) => isDateInRange(getDate(x), resolvedPeriod.prevStartDate, resolvedPeriod.prevEndDate));

    const validSalesCur = inCur(sales, (s) => s.date).filter((s) => s.channel === 'tiramo_revenue' && s.paymentStatus !== 'returned');
    const validSalesPrev = inPrev(sales, (s) => s.date).filter((s) => s.channel === 'tiramo_revenue' && s.paymentStatus !== 'returned');

    const expCur = inCur(transactions, (t) => t.date).filter((t) => t.type === 'expense' && t.status === 'posted');
    const expPrev = inPrev(transactions, (t) => t.date).filter((t) => t.type === 'expense' && t.status === 'posted');

    const prodCur = inCur(production, (p) => p.date);
    const prodPrev = inPrev(production, (p) => p.date);

    const payCur = inCur(payroll, (p) => p.date);
    const payPrev = inPrev(payroll, (p) => p.date);

    const clmCur = inCur(climate, (c) => c.recordedAt);
    const clmPrev = inPrev(climate, (c) => c.recordedAt);

    return [
      computeDescriptiveBlock({
        key: 'sales',
        label: 'Nilai Penjualan (IDR)',
        unit: 'IDR',
        values: validSalesCur.map((s) => Number(s.total || 0)),
        prevValues: validSalesPrev.map((s) => Number(s.total || 0)),
      }),
      computeDescriptiveBlock({
        key: 'production',
        label: 'Hasil Panen Harian (kg)',
        unit: 'KG',
        values: prodCur.map((p) => Number(p.harvestKg || 0)),
        prevValues: prodPrev.map((p) => Number(p.harvestKg || 0)),
      }),
      computeDescriptiveBlock({
        key: 'expenses',
        label: 'Pengeluaran / Transaksi (IDR)',
        unit: 'IDR',
        values: expCur.map((t) => Number(t.amount || 0)),
        prevValues: expPrev.map((t) => Number(t.amount || 0)),
      }),
      computeDescriptiveBlock({
        key: 'payroll',
        label: 'Slip Upah Pekerja (IDR)',
        unit: 'IDR',
        values: payCur.map((p) => Number(p.netPay || 0)),
        prevValues: payPrev.map((p) => Number(p.netPay || 0)),
      }),
      computeDescriptiveBlock({
        key: 'temp',
        label: 'Suhu Kumbung (°C)',
        unit: '°C',
        values: clmCur.map((c) => Number(c.tempC)),
        prevValues: clmPrev.map((c) => Number(c.tempC)),
      }),
      computeDescriptiveBlock({
        key: 'humidity',
        label: 'Kelembapan Kumbung (% RH)',
        unit: '% RH',
        values: clmCur.map((c) => Number(c.humidityRh)),
        prevValues: clmPrev.map((c) => Number(c.humidityRh)),
      }),
      computeDescriptiveBlock({
        key: 'baglog',
        label: 'Populasi Baglog Produktif / Batch',
        unit: 'Unit',
        values: baglogs.map((b) => Math.max(0, b.quantity - b.failedCount - b.culledCount)),
        prevValues: [],
      }),
    ];
  }, [resolvedPeriod, sales, transactions, production, payroll, climate, baglogs]);

  const handleSaveClimateTarget = async (e: React.FormEvent) => {
    e.preventDefault();
    const tMin = Number(tTempMin);
    const tMax = Number(tTempMax);
    const rMin = Number(tRhMin);
    const rMax = Number(tRhMax);
    if (!tLocation.trim() || tMin >= tMax || rMin >= rMax) {
      onNotify('Batas minimum suhu dan RH harus lebih kecil daripada batas maksimum.', 'error');
      return;
    }
    await createTenantDoc(tenant.tenantId, 'master_items', uid, 'clt', {
      itemType: 'climate_target',
      code: `CLM-${tLocation.trim().toUpperCase().replace(/\s+/g, '-')}`,
      name: tLocation.trim(),
      subType: tSpecies.trim() || 'Jamur Tiram',
      meta: JSON.stringify({
        location: tLocation.trim(),
        species: tSpecies.trim() || 'Jamur Tiram',
        tempMin: tMin,
        tempMax: tMax,
        rhMin: rMin,
        rhMax: rMax,
      }),
      active: true,
    });
    await onRefresh();
    onNotify(`Target iklim "${tLocation}" berhasil disimpan.`);
  };

  const visibleSubTabs = SUB_TABS.filter((t) => !t.roles || t.roles.includes(role));
  const selectedDesc = descriptiveBlocks.find((b) => b.key === descKey) || descriptiveBlocks[0];
  const selectedCorr = corrPairs.find((p) => p.id === selectedCorrId) || corrPairs[0];

  const fmtDescVal = (b: DescriptiveStatBlock, n: number) =>
    b.unit === 'IDR'
      ? formatIdr(n)
      : b.unit === 'KG'
        ? formatKg(n)
        : `${n.toLocaleString('id-ID', { maximumFractionDigits: 2 })} ${b.unit}`;

  const getCardVal = (id: string) => dashMetrics.cards.find((c) => c.id === id)?.value ?? 0;

  return (
    <div className="space-y-6">
      {/* Sub-navigation bar synced with NestedSidebar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-[#0C3B2E] dark:text-[#EAF3ED]">
            Statistik &amp; Analitik — {tenant.name}
          </h2>
          <p className="text-xs text-[#5B6D62] dark:text-[#96AEA0] mt-0.5">
            9 modul analisis berbasis data riil Firestore · Periode aktif {resolvedPeriod.label} ({resolvedPeriod.startDate} → {resolvedPeriod.endDate})
          </p>
        </div>
      </div>

      <div className="flex items-center gap-1 p-1 bg-[#E9EFEA] dark:bg-[#12261D] rounded-lg overflow-x-auto farmo-momentum-scroll">
        {visibleSubTabs.map((tab) => (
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

      <PeriodFilterBar value={periodFilter} onChange={onPeriodChange} baglogs={baglogs} />

      {/* 1. RINGKASAN DATA */}
      {subTab === 'ringkasan' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            <KpiMetric label="Total Omzet" value={formatIdr(getCardVal('total_omzet'))} tone="positive" onClick={() => switchSub('penjualan')} />
            <KpiMetric label="Laba / Rugi Bersih" value={formatIdr(getCardVal('keuntungan_rugi'))} tone={getCardVal('keuntungan_rugi') >= 0 ? 'positive' : 'danger'} onClick={() => switchSub('keuangan_produktivitas')} />
            <KpiMetric label="Total OPEX" value={formatIdr(getCardVal('total_opex'))} onClick={() => switchSub('keuangan_produktivitas')} />
            <KpiMetric label="Belanja CAPEX" value={formatIdr(getCardVal('capex'))} />
            <KpiMetric label="Saldo Kas Riil" value={formatIdr(getCardVal('saldo_kas'))} tone={getCardVal('saldo_kas') >= 0 ? 'positive' : 'warning'} />
            <KpiMetric label="Piutang Aktif" value={formatIdr(arAp.totalReceivables)} tone={arAp.totalReceivables > 0 ? 'warning' : 'neutral'} />
            <KpiMetric label="Utang & Upah Pending" value={formatIdr(arAp.totalPayables)} tone={arAp.totalPayables > 0 ? 'warning' : 'neutral'} />
            <KpiMetric label="Total Panen" value={formatKg(prodStats.totalHarvestKg)} tone="positive" onClick={() => switchSub('produksi')} />
            <KpiMetric label="Panen Layak Jual" value={formatKg(prodStats.sellableKg)} onClick={() => switchSub('produksi')} />
            <KpiMetric label="Produktivitas Baglog" value={`${prodStats.yieldPerBaglog.toFixed(2)} kg`} onClick={() => switchSub('produksi')} />
            <KpiMetric label="Volume Terjual" value={formatKg(salesStats.totalVolumeKg)} onClick={() => switchSub('penjualan')} />
            <KpiMetric label="Harga Rata-Rata / kg" value={formatIdr(salesStats.totalVolumeKg > 0 ? salesStats.totalRevenue / salesStats.totalVolumeKg : 0)} />
            <KpiMetric label="Biaya Produksi / kg" value={formatIdr(finProd.costPerKg)} />
            <KpiMetric
              label="Rerata Iklim Kumbung"
              value={climateStats.hasData ? `${climateStats.tempStats!.avg.toFixed(1)}°C / ${climateStats.rhStats!.avg.toFixed(0)}%` : 'Belum ada log'}
              tone={climateStats.outOfTargetCount > 0 ? 'warning' : 'neutral'}
              onClick={() => switchSub('iklim')}
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <PanelCard title="Arus Harian Omzet vs Pengeluaran" subtitle="Sesuai filter periode aktif">
              {dashMetrics.timeSeries.length === 0 ? (
                <EmptyState title="Belum Ada Aktivitas" description="Belum ada catatan transaksi atau penjualan pada periode yang dipilih." />
              ) : (
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={dashMetrics.timeSeries}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8E3" />
                      <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                      <YAxis tick={{ fontSize: 10 }} />
                      <Tooltip formatter={(v) => formatIdr(Number(v ?? 0))} />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      <Bar dataKey="omzet" name="Omzet" fill="#0C3B2E" radius={[4, 4, 0, 0]} />
                      <Bar dataKey="pengeluaran" name="Pengeluaran" fill="#BB8A52" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </PanelCard>

            <PanelCard title="Panen vs Volume Penjualan (kg)" subtitle="Perbandingan output budidaya & serapan pasar">
              {dashMetrics.timeSeries.length === 0 ? (
                <EmptyState title="Belum Ada Data Produksi/Penjualan" description="Tambahkan catatan panen atau penjualan pada periode ini." />
              ) : (
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={dashMetrics.timeSeries}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8E3" />
                      <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                      <YAxis tick={{ fontSize: 10 }} />
                      <Tooltip formatter={(v) => formatKg(Number(v ?? 0))} />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      <Area type="monotone" dataKey="produksiKg" name="Panen (kg)" stroke="#6D9773" fill="#6D9773" fillOpacity={0.25} />
                      <Area type="monotone" dataKey="penjualanKg" name="Terjual (kg)" stroke="#0C3B2E" fill="#0C3B2E" fillOpacity={0.18} />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              )}
            </PanelCard>
          </div>
        </div>
      )}

      {/* 2. STATISTIK DESKRIPTIF */}
      {subTab === 'deskriptif' && (
        <div className="space-y-6">
          <PanelCard
            title="Tabel Statistik Deskriptif Lintas Variabel"
            subtitle="Total, Mean, Median, Min, Max, Rentang, Standar Deviasi (Sampel), dan Perubahan vs Periode Sebelumnya"
          >
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-[#EBF0EC] dark:border-[#183025] text-[#5B6D62]">
                    <th className="py-2 pr-3">Variabel</th>
                    <th className="py-2 pr-3 text-right">N</th>
                    <th className="py-2 pr-3 text-right">Total</th>
                    <th className="py-2 pr-3 text-right">Rata-rata</th>
                    <th className="py-2 pr-3 text-right">Median</th>
                    <th className="py-2 pr-3 text-right">Min</th>
                    <th className="py-2 pr-3 text-right">Max</th>
                    <th className="py-2 pr-3 text-right">Rentang</th>
                    <th className="py-2 pr-3 text-right">Std Dev</th>
                    <th className="py-2 text-right">% Perubahan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EBF0EC] dark:divide-[#183025]">
                  {descriptiveBlocks.map((b) => (
                    <tr
                      key={b.key}
                      onClick={() => setDescKey(b.key)}
                      className={`cursor-pointer transition-colors ${
                        b.key === selectedDesc.key
                          ? 'bg-[#EAF2EC] dark:bg-[#142B21]'
                          : 'hover:bg-[#F6F8F6] dark:hover:bg-[#11241B]'
                      }`}
                    >
                      <td className="py-2.5 pr-3 font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">
                        {b.label}
                        {b.count === 0 && (
                          <div className="text-[10.5px] font-normal text-[#BB8A52]">Data belum mencukupi</div>
                        )}
                      </td>
                      <td className="py-2.5 pr-3 text-right font-mono">{b.count}</td>
                      <td className="py-2.5 pr-3 text-right font-mono">{b.count ? fmtDescVal(b, b.total) : '-'}</td>
                      <td className="py-2.5 pr-3 text-right font-mono">{b.count ? fmtDescVal(b, b.mean) : '-'}</td>
                      <td className="py-2.5 pr-3 text-right font-mono">{b.count ? fmtDescVal(b, b.median) : '-'}</td>
                      <td className="py-2.5 pr-3 text-right font-mono">{b.count ? fmtDescVal(b, b.min) : '-'}</td>
                      <td className="py-2.5 pr-3 text-right font-mono">{b.count ? fmtDescVal(b, b.max) : '-'}</td>
                      <td className="py-2.5 pr-3 text-right font-mono">{b.count ? fmtDescVal(b, b.range) : '-'}</td>
                      <td className="py-2.5 pr-3 text-right font-mono">{b.count >= 2 ? fmtDescVal(b, b.stdDev) : '-'}</td>
                      <td className="py-2.5 text-right font-mono">
                        {b.pctChange === null ? '-' : `${b.pctChange >= 0 ? '+' : ''}${b.pctChange.toFixed(1)}%`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </PanelCard>

          <PanelCard
            title={`Distribusi Frekuensi — ${selectedDesc.label}`}
            subtitle={selectedDesc.insufficientReason || `Menampilkan sebaran ${selectedDesc.count} observasi aktual`}
          >
            {selectedDesc.histogram.length === 0 ? (
              <EmptyState title="Data Belum Mencukupi" description="Pilih variabel lain atau ubah filter periode untuk melihat histogram distribusi." />
            ) : (
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={selectedDesc.histogram}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8E3" />
                    <XAxis dataKey="bucket" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} allowDecimals={false} />
                    <Tooltip />
                    <Bar dataKey="count" name="Frekuensi Kejadian" fill="#0C3B2E" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </PanelCard>
        </div>
      )}

      {/* 3. ANALISIS PENJUALAN */}
      {subTab === 'penjualan' && (
        <div className="space-y-6">
          <PanelCard title="Filter Analisis Penjualan" subtitle="Saring berdasarkan produk, pelanggan, atau kanal penjualan">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <input
                value={saleProdFilter}
                onChange={(e) => setSaleProdFilter(e.target.value)}
                placeholder="Cari produk (mis. Grade A)..."
                className="px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent"
              />
              <input
                value={saleCustFilter}
                onChange={(e) => setSaleCustFilter(e.target.value)}
                placeholder="Cari nama pelanggan..."
                className="px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent"
              />
              <select
                value={saleChannelFilter}
                onChange={(e) => setSaleChannelFilter(e.target.value)}
                className="px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-white dark:bg-[#0D1E17]"
              >
                <option value="all">Semua Kanal</option>
                <option value="tiramo_revenue">Penjualan Aktual (Tiramo Revenue)</option>
                <option value="consignment">Konsinyasi</option>
                <option value="free_non_revenue">Sampel / Gratis (Non-Omzet)</option>
              </select>
            </div>
          </PanelCard>

          <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
            <KpiMetric label="Omzet Penjualan Aktual" value={formatIdr(salesStats.totalRevenue)} tone="positive" />
            <KpiMetric label="Jumlah Transaksi" value={String(salesStats.totalTxCount)} />
            <KpiMetric label="Volume Terjual" value={formatKg(salesStats.totalVolumeKg)} />
            <KpiMetric label="Rata-rata / Transaksi" value={formatIdr(salesStats.avgPerTx)} />
            <KpiMetric label="Piutang Penjualan" value={formatIdr(salesStats.totalReceivables)} tone={salesStats.totalReceivables > 0 ? 'warning' : 'neutral'} />
            <KpiMetric label="Retur / Konsinyasi" value={`${formatIdr(salesStats.returnedTotal)} / ${formatIdr(salesStats.consignmentTotal)}`} />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <div className="p-4 rounded-xl bg-white dark:bg-[#0D1E17] border border-[#E2E8E3] dark:border-[#1B3529]">
              <div className="text-[#5B6D62]">Produk Kontributor Tertinggi</div>
              <div className="mt-1 text-sm font-bold text-[#0C3B2E] dark:text-[#86C390]">
                {salesStats.highestProduct ? `${salesStats.highestProduct.name} — ${formatIdr(salesStats.highestProduct.revenue)}` : 'Belum ada data penjualan'}
              </div>
            </div>
            <div className="p-4 rounded-xl bg-white dark:bg-[#0D1E17] border border-[#E2E8E3] dark:border-[#1B3529]">
              <div className="text-[#5B6D62]">Produk Kontributor Terendah</div>
              <div className="mt-1 text-sm font-bold text-[#BB8A52]">
                {salesStats.lowestProduct ? `${salesStats.lowestProduct.name} — ${formatIdr(salesStats.lowestProduct.revenue)}` : 'Belum ada data penjualan'}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <PanelCard title="Penjualan per Produk" className="lg:col-span-2">
              {salesStats.byProduct.length === 0 ? (
                <EmptyState title="Belum Ada Penjualan" description="Belum ada penjualan aktual pada periode & filter yang dipilih." />
              ) : (
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={salesStats.byProduct}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8E3" />
                      <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                      <YAxis tick={{ fontSize: 10 }} />
                      <Tooltip formatter={(v) => formatIdr(Number(v ?? 0))} />
                      <Bar dataKey="revenue" name="Omzet" fill="#0C3B2E" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </PanelCard>

            <PanelCard title="Komposisi Status & Kanal">
              {salesStats.statusBreakdown.length === 0 ? (
                <EmptyState title="Kosong" description="Tidak ada data status." />
              ) : (
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Tooltip formatter={(v) => formatIdr(Number(v ?? 0))} />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      <Pie data={salesStats.statusBreakdown} dataKey="value" nameKey="name" innerRadius={48} outerRadius={80}>
                        {salesStats.statusBreakdown.map((_, i) => (
                          <Cell key={i} fill={COLORS[i % COLORS.length]} />
                        ))}
                      </Pie>
                    </PieChart>
                  </ResponsiveContainer>
                </div>
              )}
            </PanelCard>
          </div>

          <PanelCard title="Peringkat Pelanggan & Tren Harian">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead>
                    <tr className="border-b border-[#EBF0EC] dark:border-[#183025] text-[#5B6D62]">
                      <th className="py-2 pr-3">Pelanggan</th>
                      <th className="py-2 pr-3 text-right">Transaksi</th>
                      <th className="py-2 pr-3 text-right">Volume</th>
                      <th className="py-2 text-right">Total Omzet</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EBF0EC] dark:divide-[#183025]">
                    {salesStats.byCustomer.map((c) => (
                      <tr key={c.name}>
                        <td className="py-2 pr-3 font-medium">{c.name}</td>
                        <td className="py-2 pr-3 text-right font-mono">{c.count}</td>
                        <td className="py-2 pr-3 text-right font-mono">{formatKg(c.volumeKg)}</td>
                        <td className="py-2 text-right font-mono font-semibold">{formatIdr(c.revenue)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="h-56">
                {salesStats.dailyTrend.length > 0 && (
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={salesStats.dailyTrend}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8E3" />
                      <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                      <YAxis tick={{ fontSize: 10 }} />
                      <Tooltip formatter={(v) => formatIdr(Number(v ?? 0))} />
                      <Line type="monotone" dataKey="revenue" name="Omzet Harian" stroke="#6D9773" strokeWidth={2.2} />
                    </LineChart>
                  </ResponsiveContainer>
                )}
              </div>
            </div>
          </PanelCard>
        </div>
      )}

      {/* 4. TREN BULANAN */}
      {subTab === 'tren_bulanan' && (
        <div className="space-y-6">
          <PanelCard title="Grafik Tren Historis Bulanan (MoM & YoY)" subtitle="Omzet, Pengeluaran OPEX, Laba Bersih & Volume Panen per Bulan">
            {monthlyTrends.length === 0 ? (
              <EmptyState title="Belum Ada Data Bulanan" description="Data bulanan terbentuk otomatis dari transaksi, penjualan, produksi, dan penggajian." />
            ) : (
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={monthlyTrends}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8E3" />
                    <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                    <YAxis yAxisId="idr" tick={{ fontSize: 10 }} />
                    <YAxis yAxisId="kg" orientation="right" tick={{ fontSize: 10 }} />
                    <Tooltip
                      formatter={(val, name) =>
                        String(name).includes('Panen') ? formatKg(Number(val ?? 0)) : formatIdr(Number(val ?? 0))
                      }
                    />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar yAxisId="idr" dataKey="revenue" name="Omzet" fill="#0C3B2E" radius={[3, 3, 0, 0]} />
                    <Bar yAxisId="idr" dataKey="opex" name="OPEX" fill="#BB8A52" radius={[3, 3, 0, 0]} />
                    <Line yAxisId="idr" type="monotone" dataKey="netProfit" name="Laba Bersih" stroke="#16794B" strokeWidth={2.2} />
                    <Line yAxisId="kg" type="monotone" dataKey="harvestKg" name="Panen (kg)" stroke="#6D9773" strokeDasharray="4 4" />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            )}
          </PanelCard>

          <PanelCard title="Tabel Perbandingan Antar Bulan (MoM & YoY)">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-[#EBF0EC] dark:border-[#183025] text-[#5B6D62]">
                    <th className="py-2 pr-3">Bulan</th>
                    <th className="py-2 pr-3 text-right">Omzet</th>
                    <th className="py-2 pr-3 text-right">MoM %</th>
                    <th className="py-2 pr-3 text-right">YoY %</th>
                    <th className="py-2 pr-3 text-right">Panen (kg)</th>
                    <th className="py-2 pr-3 text-right">OPEX</th>
                    <th className="py-2 pr-3 text-right">CAPEX</th>
                    <th className="py-2 pr-3 text-right">Upah</th>
                    <th className="py-2 text-right">Laba Bersih</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EBF0EC] dark:divide-[#183025]">
                  {monthlyTrends.map((m) => (
                    <tr key={m.month}>
                      <td className="py-2.5 pr-3 font-mono font-semibold">{m.month}</td>
                      <td className="py-2.5 pr-3 text-right font-mono">{formatIdr(m.revenue)}</td>
                      <td className={`py-2.5 pr-3 text-right font-mono ${(m.momRevenuePct ?? 0) >= 0 ? 'text-[#16794B]' : 'text-red-600'}`}>
                        {m.momRevenuePct === null ? '-' : `${m.momRevenuePct >= 0 ? '↑ ' : '↓ '}${m.momRevenuePct.toFixed(1)}%`}
                      </td>
                      <td className="py-2.5 pr-3 text-right font-mono">
                        {m.yoyRevenuePct === null ? '-' : `${m.yoyRevenuePct.toFixed(1)}%`}
                      </td>
                      <td className="py-2.5 pr-3 text-right font-mono">{formatKg(m.harvestKg)}</td>
                      <td className="py-2.5 pr-3 text-right font-mono">{formatIdr(m.opex)}</td>
                      <td className="py-2.5 pr-3 text-right font-mono">{formatIdr(m.capex)}</td>
                      <td className="py-2.5 pr-3 text-right font-mono">{formatIdr(m.payroll)}</td>
                      <td className={`py-2.5 text-right font-mono font-semibold ${m.netProfit >= 0 ? 'text-[#0C3B2E] dark:text-[#86C390]' : 'text-red-600'}`}>
                        {formatIdr(m.netProfit)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </PanelCard>
        </div>
      )}

      {/* 5. ANALISIS PRODUKSI */}
      {subTab === 'produksi' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            <KpiMetric label="Total Baglog" value={prodStats.totalBaglogs.toLocaleString('id-ID')} meta={`Aktif: ${prodStats.activeBaglogs.toLocaleString('id-ID')} · Non-aktif: ${prodStats.nonProductiveBaglogs.toLocaleString('id-ID')}`} />
            <KpiMetric label="Total Panen Aktual" value={formatKg(prodStats.totalHarvestKg)} tone="positive" meta={`Layak jual: ${formatKg(prodStats.sellableKg)}`} />
            <KpiMetric label="Yield per Baglog" value={`${prodStats.yieldPerBaglog.toFixed(3)} kg`} meta={`Per siklus: ${formatKg(prodStats.yieldPerCycle)}`} />
            <KpiMetric label="Panen / Kumbung & Pekerja" value={`${formatKg(prodStats.yieldPerKumbung)}`} meta={`${formatKg(prodStats.yieldPerWorker)} / pekerja (${prodStats.workerCount})`} />
            <KpiMetric label="Tingkat Keberhasilan Baglog" value={`${prodStats.baglogSuccessPct.toFixed(1)}%`} tone={prodStats.afkirPct > 10 ? 'warning' : 'positive'} meta={`Gagal: ${prodStats.baglogFailurePct.toFixed(1)}% · Afkir: ${prodStats.afkirPct.toFixed(1)}%`} />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <PanelCard title="Panen Aktual vs Target Harian" subtitle="Proyeksi estimasi dipisahkan dari catatan aktual" className="lg:col-span-2">
              {prodStats.dailySeries.length === 0 ? (
                <EmptyState title="Belum Ada Catatan Panen" description="Catat hasil panen kumbung pada periode ini untuk menampilkan grafik tren." />
              ) : (
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={prodStats.dailySeries}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8E3" />
                      <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                      <YAxis tick={{ fontSize: 10 }} />
                      <Tooltip formatter={(v) => formatKg(Number(v ?? 0))} />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      <Bar dataKey="actualKg" name="Panen Aktual (kg)" fill="#0C3B2E" radius={[4, 4, 0, 0]} />
                      <Line type="monotone" dataKey="targetKg" name="Target (kg)" stroke="#BB8A52" strokeWidth={2} />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              )}
            </PanelCard>

            <PanelCard title="Distribusi Mutu Panen">
              {prodStats.gradeDistribution.length === 0 ? (
                <EmptyState title="Belum Ada QC" description="Belum ada klasifikasi Grade A/B/C/Afkir." />
              ) : (
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Tooltip formatter={(v) => formatKg(Number(v ?? 0))} />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      <Pie data={prodStats.gradeDistribution} dataKey="value" nameKey="name" innerRadius={46} outerRadius={80}>
                        {prodStats.gradeDistribution.map((_, i) => (
                          <Cell key={i} fill={COLORS[i % COLORS.length]} />
                        ))}
                      </Pie>
                    </PieChart>
                  </ResponsiveContainer>
                </div>
              )}
            </PanelCard>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <PanelCard title="Performa per Kumbung">
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={prodStats.byKumbung}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8E3" />
                    <XAxis dataKey="kumbung" tick={{ fontSize: 10 }} />
                    <YAxis tick={{ fontSize: 10 }} />
                    <Tooltip formatter={(v) => formatKg(Number(v ?? 0))} />
                    <Bar dataKey="harvestKg" name="Total Panen" fill="#6D9773" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="sellableKg" name="Layak Jual" fill="#0C3B2E" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </PanelCard>

            <PanelCard title="Prediksi & Estimasi Produksi (Terpisah dari Aktual)" subtitle="Menggunakan model kapasitas baglog aktif & kondisi iklim terakhir">
              <div className="space-y-2.5 text-xs">
                <div className="flex justify-between py-2 border-b border-[#EBF0EC] dark:border-[#183025]">
                  <span>Estimasi Harian</span>
                  <span className="font-mono font-semibold">{formatKg(forecast.estimatedDailyKg)} (Estimasi)</span>
                </div>
                <div className="flex justify-between py-2 border-b border-[#EBF0EC] dark:border-[#183025]">
                  <span>Estimasi Mingguan (7 Hari)</span>
                  <span className="font-mono font-semibold">{formatKg(forecast.estimatedWeeklyKg)} (Estimasi)</span>
                </div>
                <div className="flex justify-between py-2 border-b border-[#EBF0EC] dark:border-[#183025]">
                  <span>Estimasi Bulanan (30 Hari)</span>
                  <span className="font-mono font-semibold">{formatKg(forecast.estimatedMonthlyKg)} (Estimasi)</span>
                </div>
                <div className="flex justify-between py-2">
                  <span>Faktor Penyesuaian Iklim</span>
                  <span className="font-mono">{(forecast.climateFactor * 100).toFixed(0)}% · {forecast.declineRisk}</span>
                </div>
              </div>
            </PanelCard>
          </div>
        </div>
      )}

      {/* 6. IKLIM KUMBUNG */}
      {subTab === 'iklim' && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs">
              <Thermometer className="w-4 h-4 text-[#6D9773]" />
              <span className="font-semibold">Filter Lokasi Kumbung:</span>
              <select
                value={climateLocFilter}
                onChange={(e) => setClimateLocFilter(e.target.value)}
                className="px-3 py-1.5 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-white dark:bg-[#0D1E17]"
              >
                <option value="all">Semua Kumbung</option>
                {climateStats.locations.map((loc) => (
                  <option key={loc} value={loc}>{loc}</option>
                ))}
              </select>
            </div>
          </div>

          {!climateStats.hasData ? (
            <EmptyState
              title="Belum Ada Data Sensor / Log Iklim pada Periode Ini"
              description="Sistem tidak mensimulasikan data sensor palsu. Catat pembacaan suhu (°C) dan kelembapan (% RH) melalui menu Produksi & Smart Farm atau perangkat ESP32."
            />
          ) : (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                <KpiMetric label="Suhu Rata-rata" value={`${climateStats.tempStats!.avg.toFixed(1)}°C`} meta={`Min ${climateStats.tempStats!.min}°C · Max ${climateStats.tempStats!.max}°C`} />
                <KpiMetric label="Kelembapan Rata-rata" value={`${climateStats.rhStats!.avg.toFixed(1)}%`} meta={`Min ${climateStats.rhStats!.min}% · Max ${climateStats.rhStats!.max}%`} />
                <KpiMetric label="Selisih Suhu & RH" value={`${climateStats.tempDelta.toFixed(1)}°C / ${climateStats.rhDelta.toFixed(1)}%`} />
                <KpiMetric label="Log di Luar Target" value={`${climateStats.outOfTargetCount} / ${climateStats.count}`} tone={climateStats.outOfTargetCount > 0 ? 'warning' : 'positive'} meta={`${climateStats.outOfTargetPct.toFixed(1)}% observasi`} />
                <KpiMetric label="Estimasi Durasi di Luar Target" value={`${climateStats.estimatedOutMinutes} menit`} />
                <KpiMetric label="Frekuensi Perubahan Signifikan" value={`${climateStats.significantChangeFreq} kali`} meta="ΔSuhu ≥ 1.5°C atau ΔRH ≥ 5%" />
              </div>

              <PanelCard title="Tren Suhu (°C) & Kelembapan (% RH) vs Batas Target Ideal" subtitle="Pita hijau menunjukkan rentang target suhu ideal kumbung">
                <div className="h-72">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={climateStats.series}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8E3" />
                      <XAxis dataKey="recordedAt" tickFormatter={(v) => String(v).slice(5, 16)} tick={{ fontSize: 10 }} />
                      <YAxis yAxisId="t" domain={[15, 40]} tick={{ fontSize: 10 }} />
                      <YAxis yAxisId="rh" orientation="right" domain={[50, 100]} tick={{ fontSize: 10 }} />
                      <Tooltip />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      {climateStats.series[0] && (
                        <ReferenceArea
                          yAxisId="t"
                          y1={climateStats.series[0].tempMin}
                          y2={climateStats.series[0].tempMax}
                          fill="#6D9773"
                          fillOpacity={0.14}
                        />
                      )}
                      <Line yAxisId="t" type="monotone" dataKey="tempC" name="Suhu (°C)" stroke="#BB8A52" strokeWidth={2.2} />
                      <Line yAxisId="rh" type="monotone" dataKey="humidityRh" name="Kelembapan (% RH)" stroke="#0C3B2E" strokeWidth={2.2} />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              </PanelCard>
            </>
          )}

          {/* Configurable Target Temp & RH per Species/Kumbung */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <PanelCard title="Konfigurasi Target Ideal Iklim Kumbung" subtitle="Disimpan ke database tenant sebagai referensi evaluasi deviasi suhu & RH">
              <form onSubmit={handleSaveClimateTarget} className="space-y-3 text-xs">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-medium mb-1">Lokasi / Kumbung</label>
                    <input value={tLocation} onChange={(e) => setTLocation(e.target.value)} required className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
                  </div>
                  <div>
                    <label className="block font-medium mb-1">Jenis Jamur</label>
                    <input value={tSpecies} onChange={(e) => setTSpecies(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
                  </div>
                </div>
                <div className="grid grid-cols-4 gap-2">
                  <div>
                    <label className="block font-medium mb-1">Suhu Min (°C)</label>
                    <input type="number" step="0.5" value={tTempMin} onChange={(e) => setTTempMin(e.target.value)} className="w-full px-2.5 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
                  </div>
                  <div>
                    <label className="block font-medium mb-1">Suhu Max (°C)</label>
                    <input type="number" step="0.5" value={tTempMax} onChange={(e) => setTTempMax(e.target.value)} className="w-full px-2.5 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
                  </div>
                  <div>
                    <label className="block font-medium mb-1">RH Min (%)</label>
                    <input type="number" step="1" value={tRhMin} onChange={(e) => setTRhMin(e.target.value)} className="w-full px-2.5 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
                  </div>
                  <div>
                    <label className="block font-medium mb-1">RH Max (%)</label>
                    <input type="number" step="1" value={tRhMax} onChange={(e) => setTRhMax(e.target.value)} className="w-full px-2.5 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
                  </div>
                </div>
                <MotionButton type="submit" disabled={!canConfigClimate} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0C3B2E] text-white font-semibold disabled:opacity-50">
                  <Plus className="w-3.5 h-3.5" />
                  Simpan Target Iklim
                </MotionButton>
              </form>
            </PanelCard>

            <PanelCard title="Daftar Target Iklim Aktif & Ringkasan Kumbung">
              <div className="space-y-3 text-xs">
                {climateTargets.map((t) => (
                  <div key={t.id} className="flex items-center justify-between p-2.5 rounded-lg bg-[#F6F8F6] dark:bg-[#11241B] border border-[#E2E8E3] dark:border-[#1B3529]">
                    <div>
                      <div className="font-semibold">{t.location} · <span className="text-[#5B6D62]">{t.species}</span></div>
                      <div className="font-mono text-[#5B6D62]">Target Suhu: {t.tempMin}–{t.tempMax}°C · RH: {t.rhMin}–{t.rhMax}%</div>
                    </div>
                    {canConfigClimate && t.id !== 'target_tiram_default' && (
                      <button
                        type="button"
                        onClick={async () => {
                          await deleteTenantDoc(tenant.tenantId, 'master_items', t.id);
                          await onRefresh();
                          onNotify('Target iklim dihapus.');
                        }}
                        className="p-1.5 text-red-600 hover:bg-red-50 rounded"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </PanelCard>
          </div>
        </div>
      )}

      {/* 7. KORELASI DAN TREN */}
      {subTab === 'korelasi' && (
        <div className="space-y-6">
          {/* Mandatory Correlation != Causation Disclaimer */}
          <div className="flex items-start gap-3 p-4 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 text-amber-950 dark:text-amber-100 text-xs">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700 dark:text-amber-300" />
            <div>
              <strong>Peringatan Metodologi Statistik:</strong> Korelasi statistik tidak membuktikan hubungan sebab-akibat (kausalitas). Nilai koefisien Pearson (r) dan Spearman (ρ) hanya mengukur kecenderungan keterkaitan matematis antar data historis yang terekam dan diblokir otomatis bila jumlah observasi N &lt; 3 atau varians bernilai nol.
            </div>
          </div>

          <PanelCard title="Matriks Korelasi Lintas Domain" subtitle="Klik baris pasangan variabel untuk memvisualisasikan scatter plot dan garis tren linear">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-[#EBF0EC] dark:border-[#183025] text-[#5B6D62]">
                    <th className="py-2 pr-3">Pasangan Variabel</th>
                    <th className="py-2 pr-3 text-right">N</th>
                    <th className="py-2 pr-3 text-right">Kelengkapan</th>
                    <th className="py-2 pr-3 text-right">Pearson r</th>
                    <th className="py-2 pr-3 text-right">Spearman ρ</th>
                    <th className="py-2 pr-3">Arah &amp; Kekuatan</th>
                    <th className="py-2">Status Validasi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EBF0EC] dark:divide-[#183025]">
                  {corrPairs.map((p) => (
                    <tr
                      key={p.id}
                      onClick={() => setSelectedCorrId(p.id)}
                      className={`cursor-pointer transition-colors ${
                        p.id === selectedCorr.id
                          ? 'bg-[#EAF2EC] dark:bg-[#142B21]'
                          : 'hover:bg-[#F6F8F6] dark:hover:bg-[#11241B]'
                      }`}
                    >
                      <td className="py-2.5 pr-3 font-semibold">{p.label}</td>
                      <td className="py-2.5 pr-3 text-right font-mono">{p.n}</td>
                      <td className="py-2.5 pr-3 text-right font-mono">{p.completenessPct.toFixed(0)}%</td>
                      <td className="py-2.5 pr-3 text-right font-mono">{p.pearsonR !== null ? p.pearsonR.toFixed(3) : '-'}</td>
                      <td className="py-2.5 pr-3 text-right font-mono">{p.spearmanRho !== null ? p.spearmanRho.toFixed(3) : '-'}</td>
                      <td className="py-2.5 pr-3">{p.directionLabel} · {p.strengthLabel}</td>
                      <td className="py-2.5">
                        {p.blocked ? (
                          <span className="text-amber-700 dark:text-amber-300 font-medium">Diblokir (N&lt;3 / Varians 0)</span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[#16794B] dark:text-[#7FD19C] font-medium">
                            <CheckCircle2 className="w-3.5 h-3.5" /> Valid
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </PanelCard>

          <PanelCard
            title={`Scatter Plot & Tren Linear — ${selectedCorr.label}`}
            subtitle={selectedCorr.blocked ? selectedCorr.blockReason : `Pearson r = ${selectedCorr.pearsonR?.toFixed(3)} | Spearman ρ = ${selectedCorr.spearmanRho?.toFixed(3)} | N = ${selectedCorr.n}`}
          >
            {selectedCorr.blocked ? (
              <EmptyState
                title="Perhitungan Korelasi Diblokir"
                description={selectedCorr.blockReason || 'Data observasi belum memenuhi syarat statistik minimal.'}
              />
            ) : (
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <ScatterChart>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8E3" />
                    <XAxis type="number" dataKey="x" name={selectedCorr.xLabel} unit={` ${selectedCorr.xUnit}`} tick={{ fontSize: 10 }} />
                    <YAxis type="number" dataKey="y" name={selectedCorr.yLabel} unit={` ${selectedCorr.yUnit}`} tick={{ fontSize: 10 }} />
                    <ZAxis range={[60, 120]} />
                    <Tooltip cursor={{ strokeDasharray: '3 3' }} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Scatter name="Observasi Aktual" data={selectedCorr.points} fill="#0C3B2E" />
                    <Scatter
                      name="Garis Tren Linear (OLS)"
                      data={selectedCorr.points.map((pt) => ({ x: pt.x, y: pt.trendY ?? pt.y }))}
                      fill="#BB8A52"
                      line={{ stroke: '#BB8A52', strokeWidth: 2 }}
                      shape={() => null}
                    />
                  </ScatterChart>
                </ResponsiveContainer>
              </div>
            )}
          </PanelCard>
        </div>
      )}

      {/* 8. KEUANGAN DAN PRODUKTIVITAS */}
      {subTab === 'keuangan_produktivitas' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
            <KpiMetric label="Total Omzet Periode" value={formatIdr(finProd.totalRevenue)} tone="positive" />
            <KpiMetric label="Laba Kotor / Bersih" value={formatIdr(finProd.netProfit)} tone={finProd.netProfit >= 0 ? 'positive' : 'danger'} meta={`Gross: ${formatIdr(finProd.grossProfit)}`} />
            <KpiMetric label="Biaya Produksi / kg" value={formatIdr(finProd.costPerKg)} meta={`Revenue/kg: ${formatIdr(finProd.revenuePerKg)}`} />
            <KpiMetric label="Margin Bersih & Efisiensi" value={`${finProd.netMarginPct.toFixed(1)}%`} meta={`Rasio Biaya/Omzet: ${finProd.costEfficiencyRatio.toFixed(1)}%`} />
            <KpiMetric label="Biaya Tenaga Kerja / kg" value={formatIdr(finProd.laborCostPerKg)} meta={`Total Upah: ${formatIdr(finProd.payrollTotal)}`} />
            <KpiMetric label="Break Even Point (BEP)" value={formatKg(finProd.bepKg)} tone="warning" />
            <KpiMetric label="Produktivitas / Baglog" value={`${finProd.baglogProductivity.toFixed(3)} kg`} meta={`${finProd.activeBaglogs.toLocaleString('id-ID')} baglog aktif`} />
            <KpiMetric label="Produktivitas / Pekerja" value={formatKg(finProd.workerProductivity)} meta={`${finProd.workerCount} pekerja aktif`} />
          </div>

          <PanelCard title="Perbandingan Efisiensi Antar Siklus / Batch Baglog" subtitle="Menghitung hasil panen aktual, biaya baglog per kg, dan yield per baglog tanpa perhitungan ganda CAPEX/OPEX">
            {finProd.cycleComparisons.length === 0 ? (
              <EmptyState title="Belum Ada Batch Baglog" description="Tambahkan siklus baglog pada menu Produksi & Smart Farm." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead>
                    <tr className="border-b border-[#EBF0EC] dark:border-[#183025] text-[#5B6D62]">
                      <th className="py-2 pr-3">Batch</th>
                      <th className="py-2 pr-3">Kumbung</th>
                      <th className="py-2 pr-3 text-right">Baglog Aktif</th>
                      <th className="py-2 pr-3 text-right">Total Panen</th>
                      <th className="py-2 pr-3 text-right">Yield / Baglog</th>
                      <th className="py-2 pr-3 text-right">Biaya Baglog</th>
                      <th className="py-2 text-right">Biaya Baglog / kg</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EBF0EC] dark:divide-[#183025]">
                    {finProd.cycleComparisons.map((c) => (
                      <tr key={c.batchCode}>
                        <td className="py-2.5 pr-3 font-mono font-semibold">{c.batchCode}</td>
                        <td className="py-2.5 pr-3">{c.kumbung}</td>
                        <td className="py-2.5 pr-3 text-right font-mono">{c.activeBaglogs.toLocaleString('id-ID')}</td>
                        <td className="py-2.5 pr-3 text-right font-mono">{formatKg(c.harvestKg)}</td>
                        <td className="py-2.5 pr-3 text-right font-mono">{c.yieldPerBaglog.toFixed(3)} kg</td>
                        <td className="py-2.5 pr-3 text-right font-mono">{formatIdr(c.baglogCost)}</td>
                        <td className="py-2.5 text-right font-mono font-semibold">{formatIdr(c.baglogCostPerKg)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </PanelCard>
        </div>
      )}

      {/* 9. GRAFIK STUDIO */}
      {subTab === 'grafik' && (
        <StatistikChartStudio
          tenantId={tenant.tenantId}
          tenantName={tenant.name}
          uid={uid}
          role={role}
          period={resolvedPeriod}
          masterItems={masterItems}
          transactions={transactions}
          sales={sales}
          production={production}
          climate={climate}
          payroll={payroll}
          baglogs={baglogs}
          onRefresh={onRefresh}
          onNotify={onNotify}
        />
      )}
    </div>
  );
}
