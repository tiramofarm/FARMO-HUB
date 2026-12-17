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
import { SearchableDropdown } from '../shared/SearchableDropdown';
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
import { createTenantDoc } from '../../services/tenantDataService';
import { deleteCrudRecord } from '../../services/crudService';
import { STANDARD_TOAST_MESSAGES, useToast } from '../../context/ToastContext';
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
import { KpiDrilldownModal, type KpiDrilldownData } from '../dashboard/KpiDrilldownModal';
import { DeleteConfirmationModal } from '../shared/DeleteConfirmationModal';
import { buildBaglogSummaryRows } from '../../services/kpiService';
import { inferTransactionKind, isTransactionPosted } from '../../lib/accountingConfig';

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
  onNavigate?: (tab: string) => void;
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
  onNavigate,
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
  const { showLoading, resolveToast } = useToast();
  const [selectedCorrId, setSelectedCorrId] = useState('temp_harvest');
  const [activeKpiKey, setActiveKpiKey] = useState<string | null>(null);
  const [climateDeleteTarget, setClimateDeleteTarget] = useState<{ id: string; label: string } | null>(null);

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

  const activeSubLabel = SUB_TABS.find((t) => t.id === subTab)?.label || 'Ringkasan Data';
  const selectedDesc = descriptiveBlocks.find((b) => b.key === descKey) || descriptiveBlocks[0];
  const selectedCorr = corrPairs.find((p) => p.id === selectedCorrId) || corrPairs[0];

  const fmtDescVal = (b: DescriptiveStatBlock, n: number) =>
    b.unit === 'IDR'
      ? formatIdr(n)
      : b.unit === 'KG'
        ? formatKg(n)
        : `${n.toLocaleString('id-ID', { maximumFractionDigits: 2 })} ${b.unit}`;

  const getCardVal = (id: string) => dashMetrics.cards.find((c) => c.id === id)?.value ?? 0;

  const activeKpiDrilldown = useMemo<KpiDrilldownData | null>(() => {
    if (!activeKpiKey) return null;
    const pLabel = `${resolvedPeriod.label} (${resolvedPeriod.startDate} → ${resolvedPeriod.endDate})`;
    const postedTx = transactions.filter((t) => isTransactionPosted(t) && isDateInRange(t.date, resolvedPeriod.startDate, resolvedPeriod.endDate));
    const winSales = sales.filter((s) => isDateInRange(s.date, resolvedPeriod.startDate, resolvedPeriod.endDate));
    const winProd = production.filter((p) => isDateInRange(p.date, resolvedPeriod.startDate, resolvedPeriod.endDate));
    const winPay = payroll.filter((p) => isDateInRange(p.date, resolvedPeriod.startDate, resolvedPeriod.endDate));
    const winClimate = climate.filter((c) => isDateInRange(c.recordedAt, resolvedPeriod.startDate, resolvedPeriod.endDate));

    const openModule = (tab: string) => {
      if (onNavigate) onNavigate(tab);
    };

    switch (activeKpiKey) {
      case 'ringkasan_omzet':
      case 'penjualan_omzet':
        return {
          id: activeKpiKey,
          layoutId: `stat-kpi-${activeKpiKey}`,
          title: 'Omzet Penjualan & Pendapatan Aktual',
          subtitle: 'Penjualan kanal Tiramo Revenue (non-retur) + pemasukan posted periode aktif',
          heroValue: formatIdr(activeKpiKey === 'penjualan_omzet' ? salesStats.totalRevenue : getCardVal('total_omzet')),
          periodLabel: pLabel,
          breakdown: [
            { label: 'Penjualan Lunas', value: formatIdr(Math.max(0, salesStats.totalRevenue - salesStats.totalReceivables)) },
            { label: 'Penjualan Piutang (diakui akrual)', value: formatIdr(salesStats.totalReceivables) },
            { label: 'Total Omzet Periode', value: formatIdr(activeKpiKey === 'penjualan_omzet' ? salesStats.totalRevenue : getCardVal('total_omzet')), isTotal: true },
            { label: 'Konsinyasi (terpisah)', value: formatIdr(salesStats.consignmentTotal), muted: true },
            { label: 'Retur (dikecualikan)', value: formatIdr(salesStats.returnedTotal), muted: true },
          ],
          rows: winSales.filter((s) => s.channel === 'tiramo_revenue' && s.paymentStatus !== 'returned').map((s) => ({
            id: s.id,
            date: s.date,
            ref: s.invoiceNumber,
            title: `${s.customerName} · ${s.product}`,
            subtitle: `${formatKg(s.qtyKg)} × ${formatIdr(s.unitPrice)}`,
            badge: s.paymentStatus,
            amount: s.total,
            amountLabel: formatIdr(s.total),
          })),
          ctaLabel: 'Buka Data Penjualan',
          onCtaClick: () => openModule('sales_inventory'),
        };
      case 'ringkasan_laba':
      case 'fin_net_profit':
        return {
          id: activeKpiKey,
          layoutId: `stat-kpi-${activeKpiKey}`,
          title: 'Laba / Rugi Bersih Periode',
          subtitle: 'Pendapatan dikurangi OPEX, selisih upah, dan penyusutan proporsional',
          heroValue: formatIdr(activeKpiKey === 'fin_net_profit' ? finProd.netProfit : getCardVal('keuntungan_rugi')),
          periodLabel: pLabel,
          breakdown: [
            { label: 'Total Pendapatan', value: formatIdr(finProd.totalRevenue) },
            { label: 'Total OPEX', value: `-${formatIdr(finProd.totalOpex)}` },
            { label: 'Penyusutan Aset Proporsional', value: `-${formatIdr(finProd.depPeriod)}` },
            { label: 'Laba / Rugi Bersih', value: formatIdr(finProd.netProfit), isTotal: true },
          ],
          ctaLabel: 'Buka Laporan Laba Rugi',
          onCtaClick: () => openModule('finance'),
        };
      case 'ringkasan_opex':
        return {
          id: activeKpiKey,
          layoutId: `stat-kpi-${activeKpiKey}`,
          title: 'Total Beban Operasional (OPEX)',
          subtitle: 'Pengeluaran rutin non-CAPEX pada periode aktif',
          heroValue: formatIdr(getCardVal('total_opex')),
          periodLabel: pLabel,
          breakdown: [
            { label: 'Realisasi OPEX Periode', value: formatIdr(getCardVal('total_opex')), isTotal: true },
          ],
          rows: postedTx
            .filter((t) => {
              const k = inferTransactionKind(t);
              const c = (t.category || '').toLowerCase();
              return (k === 'expense' || k === 'purchase') && !c.includes('capex') && !c.includes('aset');
            })
            .map((t) => ({
              id: t.id,
              date: t.date,
              ref: t.txNumber || t.id.slice(-6),
              title: t.category,
              subtitle: t.description || t.partyName || '-',
              badge: t.paymentStatus || 'paid',
              amount: t.amount,
              amountLabel: formatIdr(t.amount),
            })),
          ctaLabel: 'Buka Modul OPEX',
          onCtaClick: () => openModule('finance_opex'),
        };
      case 'ringkasan_capex':
        return {
          id: activeKpiKey,
          layoutId: `stat-kpi-${activeKpiKey}`,
          title: 'Belanja Modal (CAPEX)',
          subtitle: 'Pengeluaran investasi aset produktif & kumbung',
          heroValue: formatIdr(getCardVal('capex')),
          periodLabel: pLabel,
          breakdown: [
            { label: 'Total Aset Terdaftar', value: `${assets.length} aset` },
            { label: 'Belanja CAPEX Periode', value: formatIdr(getCardVal('capex')), isTotal: true },
          ],
          rows: assets.map((a) => ({
            id: a.id,
            date: a.acquisitionDate,
            ref: a.assetCode || a.id.slice(-6),
            title: `${a.name} (${a.category})`,
            subtitle: `Umur ekonomis ${a.usefulLifeMonths} bln`,
            badge: a.condition,
            amount: a.acquisitionCost,
            amountLabel: formatIdr(a.acquisitionCost),
          })),
          ctaLabel: 'Buka Modul CAPEX',
          onCtaClick: () => openModule('finance_capex'),
        };
      case 'ringkasan_kas':
        return {
          id: activeKpiKey,
          layoutId: `stat-kpi-${activeKpiKey}`,
          title: 'Saldo Kas Riil',
          subtitle: 'Posisi kas & bank terbayar pada transaksi posted',
          heroValue: formatIdr(getCardVal('saldo_kas')),
          periodLabel: pLabel,
          breakdown: [
            { label: 'Saldo Kas Terhitung', value: formatIdr(getCardVal('saldo_kas')), isTotal: true },
          ],
          rows: postedTx.map((t) => {
            const k = inferTransactionKind(t);
            const isIn = k === 'income' || k === 'sale' || k === 'capital_in';
            const paid = typeof t.paidAmount === 'number' ? t.paidAmount : t.paymentStatus === 'unpaid' ? 0 : t.amount;
            return {
              id: t.id,
              date: t.date,
              ref: t.cashAccount || 'Kas',
              title: `${t.txNumber || t.category}`,
              subtitle: t.description || '-',
              badge: t.paymentStatus || 'paid',
              amount: isIn ? paid : -paid,
              amountLabel: `${isIn ? '+' : '-'}${formatIdr(paid)}`,
            };
          }),
          ctaLabel: 'Buka Daftar Transaksi',
          onCtaClick: () => openModule('finance'),
        };
      case 'ringkasan_piutang':
      case 'penjualan_piutang':
        return {
          id: activeKpiKey,
          layoutId: `stat-kpi-${activeKpiKey}`,
          title: 'Piutang Usaha Aktif',
          subtitle: 'Faktur penjualan & transaksi masuk yang belum lunas',
          heroValue: formatIdr(activeKpiKey === 'penjualan_piutang' ? salesStats.totalReceivables : arAp.totalReceivables),
          periodLabel: pLabel,
          breakdown: [
            { label: 'Total Piutang Belum Tertagih', value: formatIdr(activeKpiKey === 'penjualan_piutang' ? salesStats.totalReceivables : arAp.totalReceivables), isTotal: true },
          ],
          rows: winSales.filter((s) => s.paymentStatus === 'receivable').map((s) => ({
            id: s.id,
            date: s.date,
            ref: s.invoiceNumber,
            title: `${s.customerName} · ${s.product}`,
            subtitle: `${formatKg(s.qtyKg)}`,
            badge: 'Piutang',
            amount: s.total,
            amountLabel: formatIdr(s.total),
          })),
          ctaLabel: 'Buka Modul Piutang',
          onCtaClick: () => openModule('finance_ar'),
        };
      case 'ringkasan_utang':
        return {
          id: activeKpiKey,
          layoutId: `stat-kpi-${activeKpiKey}`,
          title: 'Utang Usaha & Upah Tertunda',
          subtitle: 'Kewajiban pembelian vendor & slip gaji belum dibayar',
          heroValue: formatIdr(arAp.totalPayables),
          periodLabel: pLabel,
          breakdown: [
            { label: 'Total Kewajiban & Upah Pending', value: formatIdr(arAp.totalPayables), isTotal: true },
          ],
          rows: winPay.filter((p) => p.status !== 'paid').map((p) => ({
            id: p.id,
            date: p.date,
            ref: `PAY-${p.id.slice(-5).toUpperCase()}`,
            title: p.employeeName,
            subtitle: `${formatKg(p.harvestKg)}`,
            badge: p.status,
            amount: p.netPay,
            amountLabel: formatIdr(p.netPay),
          })),
          ctaLabel: 'Buka Modul Utang',
          onCtaClick: () => openModule('finance_ap'),
        };
      case 'ringkasan_panen':
      case 'ringkasan_layak_jual':
      case 'produksi_panen':
        return {
          id: activeKpiKey,
          layoutId: `stat-kpi-${activeKpiKey}`,
          title: activeKpiKey === 'ringkasan_layak_jual' ? 'Panen Layak Jual (Grade A/B/C)' : 'Total Panen Aktual',
          subtitle: 'Output panen aktual yang tercatat pada seluruh kumbung',
          heroValue: formatKg(activeKpiKey === 'ringkasan_layak_jual' ? prodStats.sellableKg : prodStats.totalHarvestKg),
          periodLabel: pLabel,
          breakdown: [
            { label: 'Panen Layak Jual (Grade A+B+C)', value: formatKg(prodStats.sellableKg) },
            { label: 'Rusak & Afkir', value: formatKg(Math.max(0, prodStats.totalHarvestKg - prodStats.sellableKg)) },
            { label: 'Total Panen Aktual', value: formatKg(prodStats.totalHarvestKg), isTotal: true },
          ],
          rows: winProd.map((p) => ({
            id: p.id,
            date: p.date,
            ref: p.batchCode || '-',
            title: `${p.kumbung} · ${p.rack}`,
            subtitle: `Grade A:${p.gradeAKg} B:${p.gradeBKg} C:${p.gradeCKg}`,
            badge: p.officer || 'QC',
            amount: p.harvestKg,
            amountLabel: formatKg(p.harvestKg),
          })),
          ctaLabel: 'Buka Data Produksi',
          onCtaClick: () => openModule('production'),
        };
      case 'ringkasan_yield_baglog':
      case 'produksi_baglog':
      case 'produksi_yield':
      case 'produksi_kumbung_worker':
      case 'produksi_success':
      case 'fin_baglog_prod':
        return {
          id: activeKpiKey,
          layoutId: `stat-kpi-${activeKpiKey}`,
          title: 'Produktivitas & Status Batch Baglog',
          subtitle: 'Perbandingan populasi baglog aktif vs total hasil panen',
          heroValue:
            activeKpiKey === 'produksi_baglog'
              ? prodStats.totalBaglogs.toLocaleString('id-ID')
              : activeKpiKey === 'produksi_success'
                ? `${prodStats.baglogSuccessPct.toFixed(1)}%`
                : activeKpiKey === 'produksi_kumbung_worker'
                  ? `${formatKg(prodStats.yieldPerKumbung)} / kumbung`
                  : `${prodStats.yieldPerBaglog.toFixed(3)} kg / baglog`,
          periodLabel: pLabel,
          breakdown: [
            { label: 'Total Populasi Baglog', value: `${prodStats.totalBaglogs.toLocaleString('id-ID')} baglog` },
            { label: 'Baglog Aktif Produktif', value: `${prodStats.activeBaglogs.toLocaleString('id-ID')} baglog` },
            { label: 'Baglog Gagal / Afkir', value: `${prodStats.failedBaglogs.toLocaleString('id-ID')} baglog (${prodStats.baglogFailurePct.toFixed(1)}%)` },
            { label: 'Total Panen Periode', value: formatKg(prodStats.totalHarvestKg) },
            { label: 'Rata-rata per Pekerja', value: `${formatKg(prodStats.yieldPerWorker)} (${prodStats.workerCount} pekerja)` },
          ],
          rows: buildBaglogSummaryRows(baglogs),
          ctaLabel: 'Buka Siklus Baglog',
          onCtaClick: () => openModule('production_baglogs'),
        };
      case 'ringkasan_vol_terjual':
      case 'ringkasan_avg_price':
      case 'penjualan_tx_count':
      case 'penjualan_volume':
      case 'penjualan_avg_tx':
      case 'penjualan_retur':
        return {
          id: activeKpiKey,
          layoutId: `stat-kpi-${activeKpiKey}`,
          title: 'Detail Kinerja Penjualan & Volume',
          subtitle: 'Rekapitulasi transaksi faktur penjualan pada periode aktif',
          heroValue:
            activeKpiKey === 'penjualan_tx_count'
              ? `${salesStats.totalTxCount} transaksi`
              : activeKpiKey === 'penjualan_avg_tx'
                ? formatIdr(salesStats.avgPerTx)
                : activeKpiKey === 'ringkasan_avg_price'
                  ? `${formatIdr(salesStats.totalVolumeKg > 0 ? salesStats.totalRevenue / salesStats.totalVolumeKg : 0)}/kg`
                  : activeKpiKey === 'penjualan_retur'
                    ? `${formatIdr(salesStats.returnedTotal)} / ${formatIdr(salesStats.consignmentTotal)}`
                    : formatKg(salesStats.totalVolumeKg),
          periodLabel: pLabel,
          breakdown: [
            { label: 'Omzet Penjualan Aktual', value: formatIdr(salesStats.totalRevenue) },
            { label: 'Volume Terjual', value: formatKg(salesStats.totalVolumeKg) },
            { label: 'Jumlah Transaksi', value: `${salesStats.totalTxCount} faktur` },
            { label: 'Rata-rata per Transaksi', value: formatIdr(salesStats.avgPerTx) },
            { label: 'Konsinyasi / Retur', value: `${formatIdr(salesStats.consignmentTotal)} / ${formatIdr(salesStats.returnedTotal)}` },
          ],
          rows: winSales.map((s) => ({
            id: s.id,
            date: s.date,
            ref: s.invoiceNumber,
            title: `${s.customerName} · ${s.product}`,
            subtitle: `${formatKg(s.qtyKg)} @ ${formatIdr(s.unitPrice)}`,
            badge: `${s.channel} · ${s.paymentStatus}`,
            amount: s.total,
            amountLabel: formatIdr(s.total),
          })),
          ctaLabel: 'Buka Penjualan & Invoice',
          onCtaClick: () => openModule('sales_inventory'),
        };
      case 'ringkasan_iklim':
      case 'iklim_temp':
      case 'iklim_rh':
      case 'iklim_delta':
      case 'iklim_out_count':
      case 'iklim_out_duration':
      case 'iklim_freq':
        return {
          id: activeKpiKey,
          layoutId: `stat-kpi-${activeKpiKey}`,
          title: 'Detail Telemetri Iklim Kumbung',
          subtitle: 'Evaluasi suhu (°C) dan kelembapan (% RH) terhadap target ideal',
          heroValue: !climateStats.hasData
            ? 'Belum ada log'
            : activeKpiKey === 'iklim_temp'
              ? `${climateStats.tempStats!.avg.toFixed(1)}°C`
              : activeKpiKey === 'iklim_rh'
                ? `${climateStats.rhStats!.avg.toFixed(1)}% RH`
                : activeKpiKey === 'iklim_delta'
                  ? `${climateStats.tempDelta.toFixed(1)}°C / ${climateStats.rhDelta.toFixed(1)}%`
                  : activeKpiKey === 'iklim_out_count'
                    ? `${climateStats.outOfTargetCount} / ${climateStats.count} log`
                    : activeKpiKey === 'iklim_out_duration'
                      ? `${climateStats.estimatedOutMinutes} menit`
                      : activeKpiKey === 'iklim_freq'
                        ? `${climateStats.significantChangeFreq} kali`
                        : `${climateStats.tempStats!.avg.toFixed(1)}°C / ${climateStats.rhStats!.avg.toFixed(0)}%`,
          periodLabel: pLabel,
          breakdown: climateStats.hasData
            ? [
                { label: 'Suhu Rata-rata (Min – Max)', value: `${climateStats.tempStats!.avg.toFixed(1)}°C (${climateStats.tempStats!.min}–${climateStats.tempStats!.max}°C)` },
                { label: 'Kelembapan Rata-rata (Min – Max)', value: `${climateStats.rhStats!.avg.toFixed(1)}% (${climateStats.rhStats!.min}–${climateStats.rhStats!.max}%)` },
                { label: 'Log di Luar Target', value: `${climateStats.outOfTargetCount} dari ${climateStats.count} (${climateStats.outOfTargetPct.toFixed(1)}%)` },
                { label: 'Estimasi Durasi di Luar Target', value: `${climateStats.estimatedOutMinutes} menit` },
              ]
            : [{ label: 'Status Log Sensor', value: 'Belum ada log tercatat' }],
          rows: winClimate.map((c) => ({
            id: c.id,
            date: c.recordedAt.slice(0, 16),
            ref: c.location,
            title: `Suhu ${c.tempC}°C · Kelembapan ${c.humidityRh}% RH`,
            subtitle: `Sumber: ${c.source || 'manual'}`,
            badge: c.status,
            amount: c.tempC,
            amountLabel: `${c.tempC}°C / ${c.humidityRh}%`,
          })),
          ctaLabel: 'Buka Monitor Iklim ESP32',
          onCtaClick: () => openModule('production_climate'),
        };
      default:
        return {
          id: activeKpiKey,
          layoutId: `stat-kpi-${activeKpiKey}`,
          title: 'Unit Economics & Produktivitas Keuangan',
          subtitle: 'Rincian efisiensi biaya produksi, tenaga kerja, dan margin periode aktif',
          heroValue:
            activeKpiKey === 'fin_cost_per_kg' || activeKpiKey === 'ringkasan_cost_kg'
              ? formatIdr(finProd.costPerKg)
              : activeKpiKey === 'fin_margin'
                ? `${finProd.netMarginPct.toFixed(1)}%`
                : activeKpiKey === 'fin_labor_kg'
                  ? formatIdr(finProd.laborCostPerKg)
                  : activeKpiKey === 'fin_bep'
                    ? formatKg(finProd.bepKg)
                    : activeKpiKey === 'fin_worker_prod'
                      ? formatKg(finProd.workerProductivity)
                      : formatIdr(finProd.totalRevenue),
          periodLabel: pLabel,
          breakdown: [
            { label: 'Total Omzet Periode', value: formatIdr(finProd.totalRevenue) },
            { label: 'Total OPEX', value: formatIdr(finProd.totalOpex) },
            { label: 'Total Upah Pekerja', value: formatIdr(finProd.payrollTotal) },
            { label: 'Biaya Produksi / kg', value: formatIdr(finProd.costPerKg) },
            { label: 'Pendapatan / kg', value: formatIdr(finProd.revenuePerKg) },
            { label: 'Break Even Point (BEP)', value: formatKg(finProd.bepKg) },
            { label: 'Margin Bersih', value: `${finProd.netMarginPct.toFixed(1)}%`, isTotal: true },
          ],
          ctaLabel: 'Buka Simulasi BI',
          onCtaClick: () => openModule('bi'),
        };
    }
  }, [activeKpiKey, resolvedPeriod, transactions, sales, production, payroll, climate, assets, baglogs, salesStats, prodStats, climateStats, finProd, arAp, dashMetrics, onNavigate]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-[#0C3B2E] dark:text-[#EAF3ED]">
            Statistik — {activeSubLabel}
          </h2>
          <p className="text-xs text-[#5B6D62] dark:text-[#96AEA0] mt-0.5">
            {tenant.name} · Periode aktif {resolvedPeriod.label} ({resolvedPeriod.startDate} → {resolvedPeriod.endDate})
          </p>
        </div>
      </div>

      <PeriodFilterBar value={periodFilter} onChange={onPeriodChange} baglogs={baglogs} />

      {/* 1. RINGKASAN DATA */}
      {subTab === 'ringkasan' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            <KpiMetric layoutId="stat-kpi-ringkasan_omzet" label="Total Omzet" value={formatIdr(getCardVal('total_omzet'))} tone="positive" onClick={() => setActiveKpiKey('ringkasan_omzet')} />
            <KpiMetric layoutId="stat-kpi-ringkasan_laba" label="Laba / Rugi Bersih" value={formatIdr(getCardVal('keuntungan_rugi'))} tone={getCardVal('keuntungan_rugi') >= 0 ? 'positive' : 'danger'} onClick={() => setActiveKpiKey('ringkasan_laba')} />
            <KpiMetric layoutId="stat-kpi-ringkasan_opex" label="Total OPEX" value={formatIdr(getCardVal('total_opex'))} onClick={() => setActiveKpiKey('ringkasan_opex')} />
            <KpiMetric layoutId="stat-kpi-ringkasan_capex" label="Belanja CAPEX" value={formatIdr(getCardVal('capex'))} onClick={() => setActiveKpiKey('ringkasan_capex')} />
            <KpiMetric layoutId="stat-kpi-ringkasan_kas" label="Saldo Kas Riil" value={formatIdr(getCardVal('saldo_kas'))} tone={getCardVal('saldo_kas') >= 0 ? 'positive' : 'warning'} onClick={() => setActiveKpiKey('ringkasan_kas')} />
            <KpiMetric layoutId="stat-kpi-ringkasan_piutang" label="Piutang Aktif" value={formatIdr(arAp.totalReceivables)} tone={arAp.totalReceivables > 0 ? 'warning' : 'neutral'} onClick={() => setActiveKpiKey('ringkasan_piutang')} />
            <KpiMetric layoutId="stat-kpi-ringkasan_utang" label="Utang & Upah Pending" value={formatIdr(arAp.totalPayables)} tone={arAp.totalPayables > 0 ? 'warning' : 'neutral'} onClick={() => setActiveKpiKey('ringkasan_utang')} />
            <KpiMetric layoutId="stat-kpi-ringkasan_panen" label="Total Panen" value={formatKg(prodStats.totalHarvestKg)} tone="positive" onClick={() => setActiveKpiKey('ringkasan_panen')} />
            <KpiMetric layoutId="stat-kpi-ringkasan_layak_jual" label="Panen Layak Jual" value={formatKg(prodStats.sellableKg)} onClick={() => setActiveKpiKey('ringkasan_layak_jual')} />
            <KpiMetric layoutId="stat-kpi-ringkasan_yield_baglog" label="Produktivitas Baglog" value={`${prodStats.yieldPerBaglog.toFixed(2)} kg`} onClick={() => setActiveKpiKey('ringkasan_yield_baglog')} />
            <KpiMetric layoutId="stat-kpi-ringkasan_vol_terjual" label="Volume Terjual" value={formatKg(salesStats.totalVolumeKg)} onClick={() => setActiveKpiKey('ringkasan_vol_terjual')} />
            <KpiMetric layoutId="stat-kpi-ringkasan_avg_price" label="Harga Rata-Rata / kg" value={formatIdr(salesStats.totalVolumeKg > 0 ? salesStats.totalRevenue / salesStats.totalVolumeKg : 0)} onClick={() => setActiveKpiKey('ringkasan_avg_price')} />
            <KpiMetric layoutId="stat-kpi-ringkasan_cost_kg" label="Biaya Produksi / kg" value={formatIdr(finProd.costPerKg)} onClick={() => setActiveKpiKey('ringkasan_cost_kg')} />
            <KpiMetric
              layoutId="stat-kpi-ringkasan_iklim"
              label="Rerata Iklim Kumbung"
              value={climateStats.hasData ? `${climateStats.tempStats!.avg.toFixed(1)}°C / ${climateStats.rhStats!.avg.toFixed(0)}%` : 'Belum ada log'}
              tone={climateStats.outOfTargetCount > 0 ? 'warning' : 'neutral'}
              onClick={() => setActiveKpiKey('ringkasan_iklim')}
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
                className="px-3.5 py-2 rounded-full border border-[#D4DFD7] dark:border-[#244435] bg-transparent"
              />
              <input
                value={saleCustFilter}
                onChange={(e) => setSaleCustFilter(e.target.value)}
                placeholder="Cari nama pelanggan..."
                className="px-3.5 py-2 rounded-full border border-[#D4DFD7] dark:border-[#244435] bg-transparent"
              />
              <SearchableDropdown
                value={saleChannelFilter}
                onChange={(val) => setSaleChannelFilter(val)}
                options={[
                  { value: 'all', label: 'Semua Kanal' },
                  { value: 'tiramo_revenue', label: 'Penjualan Aktual (Tiramo Revenue)' },
                  { value: 'consignment', label: 'Konsinyasi' },
                  { value: 'free_non_revenue', label: 'Sampel / Gratis (Non-Omzet)' },
                ]}
                placeholder="Semua Kanal"
                searchPlaceholder="Cari kanal penjualan..."
                ariaLabel="Filter kanal penjualan"
              />
            </div>
          </PanelCard>

          <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
            <KpiMetric layoutId="stat-kpi-penjualan_omzet" label="Omzet Penjualan Aktual" value={formatIdr(salesStats.totalRevenue)} tone="positive" onClick={() => setActiveKpiKey('penjualan_omzet')} />
            <KpiMetric layoutId="stat-kpi-penjualan_tx_count" label="Jumlah Transaksi" value={String(salesStats.totalTxCount)} onClick={() => setActiveKpiKey('penjualan_tx_count')} />
            <KpiMetric layoutId="stat-kpi-penjualan_volume" label="Volume Terjual" value={formatKg(salesStats.totalVolumeKg)} onClick={() => setActiveKpiKey('penjualan_volume')} />
            <KpiMetric layoutId="stat-kpi-penjualan_avg_tx" label="Rata-rata / Transaksi" value={formatIdr(salesStats.avgPerTx)} onClick={() => setActiveKpiKey('penjualan_avg_tx')} />
            <KpiMetric layoutId="stat-kpi-penjualan_piutang" label="Piutang Penjualan" value={formatIdr(salesStats.totalReceivables)} tone={salesStats.totalReceivables > 0 ? 'warning' : 'neutral'} onClick={() => setActiveKpiKey('penjualan_piutang')} />
            <KpiMetric layoutId="stat-kpi-penjualan_retur" label="Retur / Konsinyasi" value={`${formatIdr(salesStats.returnedTotal)} / ${formatIdr(salesStats.consignmentTotal)}`} onClick={() => setActiveKpiKey('penjualan_retur')} />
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
            <KpiMetric layoutId="stat-kpi-produksi_baglog" label="Total Baglog" value={prodStats.totalBaglogs.toLocaleString('id-ID')} meta={`Aktif: ${prodStats.activeBaglogs.toLocaleString('id-ID')} · Non-aktif: ${prodStats.nonProductiveBaglogs.toLocaleString('id-ID')}`} onClick={() => setActiveKpiKey('produksi_baglog')} />
            <KpiMetric layoutId="stat-kpi-produksi_panen" label="Total Panen Aktual" value={formatKg(prodStats.totalHarvestKg)} tone="positive" meta={`Layak jual: ${formatKg(prodStats.sellableKg)}`} onClick={() => setActiveKpiKey('produksi_panen')} />
            <KpiMetric layoutId="stat-kpi-produksi_yield" label="Yield per Baglog" value={`${prodStats.yieldPerBaglog.toFixed(3)} kg`} meta={`Per siklus: ${formatKg(prodStats.yieldPerCycle)}`} onClick={() => setActiveKpiKey('produksi_yield')} />
            <KpiMetric layoutId="stat-kpi-produksi_kumbung_worker" label="Panen / Kumbung & Pekerja" value={`${formatKg(prodStats.yieldPerKumbung)}`} meta={`${formatKg(prodStats.yieldPerWorker)} / pekerja (${prodStats.workerCount})`} onClick={() => setActiveKpiKey('produksi_kumbung_worker')} />
            <KpiMetric layoutId="stat-kpi-produksi_success" label="Tingkat Keberhasilan Baglog" value={`${prodStats.baglogSuccessPct.toFixed(1)}%`} tone={prodStats.afkirPct > 10 ? 'warning' : 'positive'} meta={`Gagal: ${prodStats.baglogFailurePct.toFixed(1)}% · Afkir: ${prodStats.afkirPct.toFixed(1)}%`} onClick={() => setActiveKpiKey('produksi_success')} />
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
              <div className="w-52">
                <SearchableDropdown
                  size="sm"
                  value={climateLocFilter}
                  onChange={(val) => setClimateLocFilter(val)}
                  options={[
                    { value: 'all', label: 'Semua Kumbung' },
                    ...climateStats.locations.map((loc) => ({ value: loc, label: loc })),
                  ]}
                  placeholder="Semua Kumbung"
                  searchPlaceholder="Cari lokasi kumbung..."
                  ariaLabel="Filter Lokasi Kumbung"
                />
              </div>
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
                <KpiMetric layoutId="stat-kpi-iklim_temp" label="Suhu Rata-rata" value={`${climateStats.tempStats!.avg.toFixed(1)}°C`} meta={`Min ${climateStats.tempStats!.min}°C · Max ${climateStats.tempStats!.max}°C`} onClick={() => setActiveKpiKey('iklim_temp')} />
                <KpiMetric layoutId="stat-kpi-iklim_rh" label="Kelembapan Rata-rata" value={`${climateStats.rhStats!.avg.toFixed(1)}%`} meta={`Min ${climateStats.rhStats!.min}% · Max ${climateStats.rhStats!.max}%`} onClick={() => setActiveKpiKey('iklim_rh')} />
                <KpiMetric layoutId="stat-kpi-iklim_delta" label="Selisih Suhu & RH" value={`${climateStats.tempDelta.toFixed(1)}°C / ${climateStats.rhDelta.toFixed(1)}%`} onClick={() => setActiveKpiKey('iklim_delta')} />
                <KpiMetric layoutId="stat-kpi-iklim_out_count" label="Log di Luar Target" value={`${climateStats.outOfTargetCount} / ${climateStats.count}`} tone={climateStats.outOfTargetCount > 0 ? 'warning' : 'positive'} meta={`${climateStats.outOfTargetPct.toFixed(1)}% observasi`} onClick={() => setActiveKpiKey('iklim_out_count')} />
                <KpiMetric layoutId="stat-kpi-iklim_out_duration" label="Estimasi Durasi di Luar Target" value={`${climateStats.estimatedOutMinutes} menit`} onClick={() => setActiveKpiKey('iklim_out_duration')} />
                <KpiMetric layoutId="stat-kpi-iklim_freq" label="Frekuensi Perubahan Signifikan" value={`${climateStats.significantChangeFreq} kali`} meta="ΔSuhu ≥ 1.5°C atau ΔRH ≥ 5%" onClick={() => setActiveKpiKey('iklim_freq')} />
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
                        onClick={() =>
                          setClimateDeleteTarget({
                            id: t.id,
                            label: `${t.location} · ${t.species}`,
                          })
                        }
                        title="Hapus target iklim"
                        aria-label="Hapus target iklim"
                        className="p-1.5 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 rounded"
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
            <KpiMetric layoutId="stat-kpi-fin_revenue" label="Total Omzet Periode" value={formatIdr(finProd.totalRevenue)} tone="positive" onClick={() => setActiveKpiKey('fin_revenue')} />
            <KpiMetric layoutId="stat-kpi-fin_net_profit" label="Laba Kotor / Bersih" value={formatIdr(finProd.netProfit)} tone={finProd.netProfit >= 0 ? 'positive' : 'danger'} meta={`Gross: ${formatIdr(finProd.grossProfit)}`} onClick={() => setActiveKpiKey('fin_net_profit')} />
            <KpiMetric layoutId="stat-kpi-fin_cost_per_kg" label="Biaya Produksi / kg" value={formatIdr(finProd.costPerKg)} meta={`Revenue/kg: ${formatIdr(finProd.revenuePerKg)}`} onClick={() => setActiveKpiKey('fin_cost_per_kg')} />
            <KpiMetric layoutId="stat-kpi-fin_margin" label="Margin Bersih & Efisiensi" value={`${finProd.netMarginPct.toFixed(1)}%`} meta={`Rasio Biaya/Omzet: ${finProd.costEfficiencyRatio.toFixed(1)}%`} onClick={() => setActiveKpiKey('fin_margin')} />
            <KpiMetric layoutId="stat-kpi-fin_labor_kg" label="Biaya Tenaga Kerja / kg" value={formatIdr(finProd.laborCostPerKg)} meta={`Total Upah: ${formatIdr(finProd.payrollTotal)}`} onClick={() => setActiveKpiKey('fin_labor_kg')} />
            <KpiMetric layoutId="stat-kpi-fin_bep" label="Break Even Point (BEP)" value={formatKg(finProd.bepKg)} tone="warning" onClick={() => setActiveKpiKey('fin_bep')} />
            <KpiMetric layoutId="stat-kpi-fin_baglog_prod" label="Produktivitas / Baglog" value={`${finProd.baglogProductivity.toFixed(3)} kg`} meta={`${finProd.activeBaglogs.toLocaleString('id-ID')} baglog aktif`} onClick={() => setActiveKpiKey('fin_baglog_prod')} />
            <KpiMetric layoutId="stat-kpi-fin_worker_prod" label="Produktivitas / Pekerja" value={formatKg(finProd.workerProductivity)} meta={`${finProd.workerCount} pekerja aktif`} onClick={() => setActiveKpiKey('fin_worker_prod')} />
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

      <KpiDrilldownModal
        data={activeKpiDrilldown}
        onClose={() => setActiveKpiKey(null)}
      />

      <DeleteConfirmationModal
        open={Boolean(climateDeleteTarget)}
        itemLabel={climateDeleteTarget?.label}
        onCancel={() => setClimateDeleteTarget(null)}
        onConfirmDelete={async () => {
          if (!climateDeleteTarget) return;
          const tid = showLoading(STANDARD_TOAST_MESSAGES.loading);
          try {
            await deleteCrudRecord({
              tenantId: tenant.tenantId,
              collection: 'master_items',
              docId: climateDeleteTarget.id,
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
    </div>
  );
}
