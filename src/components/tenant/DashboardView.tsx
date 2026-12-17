import React, { useEffect, useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Check,
  ChevronDown,
  Combine,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FileText,
  Layers,
  Maximize2,
  Minimize2,
  RotateCcw,
  SlidersHorizontal,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import {
  computeDashboardMetrics,
  computeProductionForecast,
  type DashboardCardMetric,
  type FinancialSummary,
} from '../../lib/financialEngine';
import { formatIdr, formatKg } from '../../lib/formatters';
import { resolvePeriodRange } from '../../lib/periodFilterEngine';
import { getTransitionForMode } from '../../config/motion';
import { useMotionSettings } from '../../context/MotionContext';
import { buildDashboardCardDrilldown } from '../../services/kpiService';
import { KpiDrilldownModal } from '../dashboard/KpiDrilldownModal';
import type {
  AssetRecord,
  BaglogBatch,
  ClimateRecord,
  InventoryItem,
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
import { PanelCard } from '../ui/Primitives';
import { MotionButton, MotionCard } from '../motion/MotionPrimitives';
import { PeriodFilterBar } from '../common/PeriodFilterBar';

interface DashboardViewProps {
  tenant: Tenant;
  uid?: string;
  role: TenantRole;
  periodFilter: PeriodFilterState;
  onPeriodChange: (next: PeriodFilterState) => void;
  summary: FinancialSummary;
  transactions: TransactionRecord[];
  sales: SaleRecord[];
  production: ProductionRecord[];
  baglogs: BaglogBatch[];
  climate: ClimateRecord[];
  inventory: InventoryItem[];
  payroll: PayrollRecord[];
  assets: AssetRecord[];
  budgets: OpexBudget[];
  investors: InvestorRecord[];
  profitSharing: ProfitSharingCycle[];
  masterItems?: MasterItem[];
  onNavigate: (tab: string) => void;
  onExportExcel: () => void;
  onExportPdf: () => void;
}

type SeriesKey =
  | 'omzet'
  | 'pengeluaran'
  | 'capex'
  | 'modalNet'
  | 'profit'
  | 'kasNet'
  | 'upah'
  | 'produksiKg'
  | 'penjualanKg'
  | 'opex';

interface ChartSeriesMeta {
  key: SeriesKey;
  cardId: DashboardCardMetric['id'];
  label: string;
  unit: 'IDR' | 'KG';
  color: string;
  defaultType: 'bar' | 'line' | 'area';
}

const CHART_SERIES_META: ChartSeriesMeta[] = [
  { key: 'omzet', cardId: 'total_omzet', label: 'Total Omzet', unit: 'IDR', color: '#0C3B2E', defaultType: 'bar' },
  { key: 'pengeluaran', cardId: 'total_pengeluaran', label: 'Total Pengeluaran', unit: 'IDR', color: '#BB8A52', defaultType: 'bar' },
  { key: 'capex', cardId: 'capex', label: 'Pengeluaran CAPEX', unit: 'IDR', color: '#8A5A2B', defaultType: 'bar' },
  { key: 'modalNet', cardId: 'total_modal', label: 'Arus Modal Bersih', unit: 'IDR', color: '#2F6F5E', defaultType: 'bar' },
  { key: 'profit', cardId: 'keuntungan_rugi', label: 'Keuntungan / Kerugian', unit: 'IDR', color: '#16794B', defaultType: 'line' },
  { key: 'kasNet', cardId: 'saldo_kas', label: 'Perubahan Kas Harian', unit: 'IDR', color: '#3E8E7E', defaultType: 'area' },
  { key: 'upah', cardId: 'upah_pekerja', label: 'Total Upah Pekerja', unit: 'IDR', color: '#B27A3B', defaultType: 'bar' },
  { key: 'produksiKg', cardId: 'total_produksi', label: 'Total Produksi (kg)', unit: 'KG', color: '#6D9773', defaultType: 'area' },
  { key: 'penjualanKg', cardId: 'total_penjualan', label: 'Total Penjualan (kg)', unit: 'KG', color: '#4A7C59', defaultType: 'line' },
  { key: 'opex', cardId: 'total_opex', label: 'Total OPEX', unit: 'IDR', color: '#C2593F', defaultType: 'bar' },
];

interface DashboardLayoutPref {
  cardOrder: string[];
  hiddenCards: string[];
  chartMode: 'separate' | 'combined';
  selectedCombinedKeys: SeriesKey[];
  chartTypes: Record<string, 'bar' | 'line' | 'area'>;
}

const DEFAULT_LAYOUT: DashboardLayoutPref = {
  cardOrder: CHART_SERIES_META.map((c) => c.cardId),
  hiddenCards: [],
  chartMode: 'separate',
  selectedCombinedKeys: ['omzet', 'opex', 'profit', 'produksiKg'],
  chartTypes: Object.fromEntries(CHART_SERIES_META.map((c) => [c.key, c.defaultType])),
};

function MiniSparkline({ values, positive }: { values: number[]; positive: boolean }) {
  if (values.length < 2) {
    return (
      <span className="text-[10px] text-[#7A8D82] dark:text-[#7E9689] italic">
        Belum cukup titik waktu
      </span>
    );
  }
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;
  const width = 92;
  const height = 28;
  const pts = values.map((v, i) => {
    const x = (i / (values.length - 1)) * width;
    const y = height - ((v - min) / range) * (height - 4) - 2;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const stroke = positive ? '#16794B' : '#BB8A52';
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="overflow-visible shrink-0">
      <polyline
        fill="none"
        stroke={stroke}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={pts.join(' ')}
      />
    </svg>
  );
}

export function DashboardView({
  tenant,
  uid,
  role,
  periodFilter,
  onPeriodChange,
  summary,
  transactions,
  sales,
  production,
  baglogs,
  climate,
  inventory,
  payroll,
  assets,
  budgets,
  investors,
  profitSharing,
  masterItems = [],
  onNavigate,
  onExportExcel,
  onExportPdf,
}: DashboardViewProps) {
  const { effectiveMode, haptic } = useMotionSettings();
  const storageKey = `farmo_dash_v2_layout_${uid || 'anon'}_${tenant.tenantId}`;

  const [editMode, setEditMode] = useState(false);
  const [expandedCards, setExpandedCards] = useState<Record<string, boolean>>({});
  const [soloChartKey, setSoloChartKey] = useState<SeriesKey | null>(null);
  const [activeHeroCardId, setActiveHeroCardId] = useState<DashboardCardMetric['id'] | null>(null);

  const [layout, setLayout] = useState<DashboardLayoutPref>(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<DashboardLayoutPref>;
        return {
          cardOrder: parsed.cardOrder?.length ? parsed.cardOrder : DEFAULT_LAYOUT.cardOrder,
          hiddenCards: Array.isArray(parsed.hiddenCards) ? parsed.hiddenCards : [],
          chartMode: parsed.chartMode === 'combined' ? 'combined' : 'separate',
          selectedCombinedKeys: parsed.selectedCombinedKeys?.length
            ? parsed.selectedCombinedKeys
            : DEFAULT_LAYOUT.selectedCombinedKeys,
          chartTypes: { ...DEFAULT_LAYOUT.chartTypes, ...(parsed.chartTypes || {}) },
        };
      }
    } catch {
      // ignore invalid storage
    }
    return DEFAULT_LAYOUT;
  });

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(layout));
    } catch {
      // ignore storage errors
    }
  }, [layout, storageKey]);

  const resolvedPeriod = useMemo(
    () => resolvePeriodRange(periodFilter, baglogs),
    [periodFilter, baglogs],
  );

  const metrics = useMemo(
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

  const forecast = useMemo(
    () => computeProductionForecast({ baglogs, production, climate }),
    [baglogs, production, climate],
  );

  const visibleCards = useMemo(() => {
    const orderMap = new Map(layout.cardOrder.map((id, i) => [id, i]));
    return [...metrics.cards]
      .filter((c) => !(role === 'investor' && c.restrictedForInvestor))
      .filter((c) => editMode || !layout.hiddenCards.includes(c.id))
      .sort((a, b) => (orderMap.get(a.id) ?? 99) - (orderMap.get(b.id) ?? 99));
  }, [metrics.cards, layout.cardOrder, layout.hiddenCards, editMode, role]);

  const moveCard = (id: string, delta: -1 | 1) => {
    haptic('selection');
    setLayout((prev) => {
      const order = [...prev.cardOrder];
      const idx = order.indexOf(id);
      const target = idx + delta;
      if (idx === -1 || target < 0 || target >= order.length) return prev;
      const [item] = order.splice(idx, 1);
      order.splice(target, 0, item);
      return { ...prev, cardOrder: order };
    });
  };

  const toggleHideCard = (id: string) => {
    haptic('tap');
    setLayout((prev) => ({
      ...prev,
      hiddenCards: prev.hiddenCards.includes(id)
        ? prev.hiddenCards.filter((x) => x !== id)
        : [...prev.hiddenCards, id],
    }));
  };

  const toggleExpandCard = (id: string) => {
    haptic('selection');
    setExpandedCards((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const toggleCombinedSeries = (key: SeriesKey) => {
    haptic('selection');
    setLayout((prev) => {
      const exists = prev.selectedCombinedKeys.includes(key);
      if (exists && prev.selectedCombinedKeys.length === 1) return prev;
      return {
        ...prev,
        selectedCombinedKeys: exists
          ? prev.selectedCombinedKeys.filter((k) => k !== key)
          : [...prev.selectedCombinedKeys, key],
      };
    });
  };

  const hasIdrCombined = layout.selectedCombinedKeys.some(
    (k) => CHART_SERIES_META.find((m) => m.key === k)?.unit === 'IDR',
  );
  const hasKgCombined = layout.selectedCombinedKeys.some(
    (k) => CHART_SERIES_META.find((m) => m.key === k)?.unit === 'KG',
  );

  const lowStockItems = inventory.filter((i) => i.currentStock <= i.minStock);
  const criticalClimate = climate.filter((c) => c.status !== 'optimal').slice(0, 4);
  const budgetPct = summary.budgetTotal > 0 ? (summary.totalOpex / summary.budgetTotal) * 100 : 0;

  const activeHeroCard = useMemo(
    () => (activeHeroCardId ? metrics.cards.find((c) => c.id === activeHeroCardId) || null : null),
    [activeHeroCardId, metrics.cards],
  );

  const heroDrilldownData = useMemo(() => {
    if (!activeHeroCard) return null;
    return buildDashboardCardDrilldown({
      card: activeHeroCard,
      resolvedPeriod,
      transactions,
      sales,
      production,
      payroll,
      assets,
      investors,
      masterItems,
      onNavigate,
      extraActions: (
        <>
          <button
            type="button"
            onClick={() => onExportExcel()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-[#D4DFD7] dark:border-[#244435] text-xs font-medium hover:bg-[#EFF3F0] dark:hover:bg-[#152B21]"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-[#6D9773]" />
            Ekspor Excel
          </button>
          <button
            type="button"
            onClick={() => onExportPdf()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-[#D4DFD7] dark:border-[#244435] text-xs font-medium hover:bg-[#EFF3F0] dark:hover:bg-[#152B21]"
          >
            <FileText className="w-3.5 h-3.5 text-[#BB8A52]" />
            Ekspor PDF
          </button>
        </>
      ),
    });
  }, [
    activeHeroCard,
    resolvedPeriod,
    transactions,
    sales,
    production,
    payroll,
    assets,
    investors,
    masterItems,
    onNavigate,
    onExportExcel,
    onExportPdf,
  ]);

  return (
    <div className="space-y-6">
      {/* Header & Global Action Buttons */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-[#0C3B2E] dark:text-[#EAF3ED]">
            Dashboard — {tenant.name}
          </h2>
          <p className="text-xs text-[#5B6D62] dark:text-[#96AEA0] mt-0.5">
            Pemantauan 10 indikator inti bisnis jamur, rincian periode fleksibel, dan grafik interaktif dari database aktual tenant.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <MotionButton
            type="button"
            onClick={() => {
              haptic('selection');
              setEditMode((v) => !v);
            }}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border whitespace-nowrap transition-colors ${
              editMode
                ? 'bg-[#BB8A52] text-white border-[#BB8A52]'
                : 'border-[#D4DFD7] dark:border-[#244435] hover:bg-[#EFF3F0] dark:hover:bg-[#152B21]'
            }`}
          >
            {editMode ? <Check className="w-3.5 h-3.5" /> : <SlidersHorizontal className="w-3.5 h-3.5 text-[#6D9773]" />}
            {editMode ? 'Selesai' : 'Sesuaikan Tata Letak'}
          </MotionButton>

          {editMode && (
            <MotionButton
              type="button"
              onClick={() => {
                haptic('success');
                setLayout(DEFAULT_LAYOUT);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[#D4DFD7] dark:border-[#244435] hover:bg-[#EFF3F0] dark:hover:bg-[#152B21] whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset Tata Letak
            </MotionButton>
          )}

          <MotionButton
            type="button"
            onClick={() => {
              haptic('tap');
              onExportExcel();
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-[#D4DFD7] dark:border-[#244435] hover:bg-[#EFF3F0] dark:hover:bg-[#152B21] whitespace-nowrap"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-[#6D9773]" />
            Ekspor 17-Sheet Excel
          </MotionButton>
          <MotionButton
            type="button"
            onClick={() => {
              haptic('tap');
              onExportPdf();
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#0C3B2E] text-white hover:bg-[#145240] whitespace-nowrap"
          >
            <FileText className="w-3.5 h-3.5" />
            Cetak Laporan PDF
          </MotionButton>
        </div>
      </div>

      {/* Global Flexible Period Filter Bar */}
      <PeriodFilterBar value={periodFilter} onChange={onPeriodChange} baglogs={baglogs} />

      {/* 10 Expandable Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 items-start">
        {visibleCards.map((card, idx) => {
          const isExpanded = Boolean(expandedCards[card.id]);
          const isHidden = layout.hiddenCards.includes(card.id);
          const formattedValue = card.unit === 'KG' ? formatKg(card.value) : formatIdr(card.value);
          const formattedPrev = card.unit === 'KG' ? formatKg(card.previousValue) : formatIdr(card.previousValue);

          const valueColor =
            card.tone === 'positive'
              ? 'text-[#0C3B2E] dark:text-[#86C390]'
              : card.tone === 'warning'
                ? 'text-[#B27A3B] dark:text-[#E2B279]'
                : card.tone === 'danger'
                  ? 'text-red-700 dark:text-red-400'
                  : 'text-[#111C17] dark:text-[#EDF3EF]';

          const deltaPositive = card.deltaPct !== null && card.deltaPct >= 0;

          return (
            <motion.div
              key={card.id}
              layout
              layoutId={effectiveMode === 'full' && !editMode ? `kpi-hero-${card.id}` : undefined}
              transition={getTransitionForMode(effectiveMode, 'medium', true)}
              role={editMode ? undefined : 'button'}
              tabIndex={editMode ? undefined : 0}
              onClick={() => {
                if (editMode) return;
                haptic('selection');
                setActiveHeroCardId(card.id);
              }}
              onKeyDown={(e) => {
                if (editMode) return;
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  haptic('selection');
                  setActiveHeroCardId(card.id);
                }
              }}
              className={`bg-white dark:bg-[#0D1E17] border border-[#E2E8E3] dark:border-[#1B3529] rounded-xl p-4 transition-colors ${
                editMode ? '' : 'cursor-pointer hover:border-[#6D9773] dark:hover:border-[#6D9773]/70'
              } ${isExpanded ? 'xl:col-span-2 ring-1 ring-[#6D9773]/40' : ''} ${isHidden ? 'opacity-45' : ''}`}
            >
              {editMode && (
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="flex items-center justify-between gap-2 pb-2.5 mb-2.5 border-b border-[#EBF0EC] dark:border-[#183025] text-[11px]"
                >
                  <span className="font-semibold text-[#5B6D62]">Urutan #{idx + 1}</span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => moveCard(card.id, -1)}
                      aria-label={`Geser ${card.title} ke atas`}
                      className="p-1 rounded hover:bg-[#EFF3F0] dark:hover:bg-[#152B21] disabled:opacity-35"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === visibleCards.length - 1}
                      onClick={() => moveCard(card.id, 1)}
                      aria-label={`Geser ${card.title} ke bawah`}
                      className="p-1 rounded hover:bg-[#EFF3F0] dark:hover:bg-[#152B21] disabled:opacity-35"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleHideCard(card.id)}
                      aria-label={isHidden ? `Tampilkan ${card.title}` : `Sembunyikan ${card.title}`}
                      className="p-1 rounded hover:bg-[#EFF3F0] dark:hover:bg-[#152B21]"
                    >
                      {isHidden ? <EyeOff className="w-3.5 h-3.5 text-[#BB8A52]" /> : <Eye className="w-3.5 h-3.5 text-[#16794B]" />}
                    </button>
                  </div>
                </div>
              )}

              {/* Card Summary Header */}
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-[#5B6D62] dark:text-[#96AEA0] truncate">
                    <span className="truncate">{card.title}</span>
                    {!editMode && <Maximize2 className="w-3 h-3 opacity-45 shrink-0" />}
                  </div>
                  <div className={`mt-1 text-2xl font-bold tabular-nums tracking-[-0.025em] ${valueColor}`}>
                    {formattedValue}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleExpandCard(card.id);
                  }}
                  aria-expanded={isExpanded}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#DCE6DE] dark:border-[#214132] text-[11px] font-medium text-[#0C3B2E] dark:text-[#86C390] hover:bg-[#EFF3F0] dark:hover:bg-[#152B21] shrink-0"
                >
                  <span>{isExpanded ? 'Tutup' : 'Rincian'}</span>
                  <motion.span
                    animate={{ rotate: isExpanded ? 180 : 0 }}
                    transition={getTransitionForMode(effectiveMode, 'micro')}
                    className="inline-flex"
                  >
                    <ChevronDown className="w-3.5 h-3.5" />
                  </motion.span>
                </button>
              </div>

              {/* Delta & Mini Sparkline Strip */}
              <div className="mt-3 flex items-center justify-between gap-3 pt-2.5 border-t border-[#F0F4F1] dark:border-[#162C22]">
                <div className="space-y-0.5 min-w-0">
                  <div className="flex items-center gap-1.5 text-[11px] font-medium">
                    {card.deltaPct === null ? (
                      <span className="text-[#6B7E72]">Pembanding awal 0</span>
                    ) : (
                      <span
                        className={`inline-flex items-center gap-0.5 tabular-nums font-semibold ${
                          deltaPositive ? 'text-[#16794B] dark:text-[#7FD19C]' : 'text-[#C2593F] dark:text-red-400'
                        }`}
                      >
                        {deltaPositive ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
                        {card.deltaPct > 0 ? '+' : ''}
                        {card.deltaPct.toFixed(1)}%
                      </span>
                    )}
                    <span className="text-[#6B7E72] dark:text-[#849B8D] truncate">
                      vs {formattedPrev}
                    </span>
                  </div>
                  <div className="text-[11px] text-[#6B7E72] dark:text-[#849B8D] truncate">
                    {card.subtitle}
                  </div>
                </div>

                <MiniSparkline values={card.sparkline} positive={card.tone !== 'danger'} />
              </div>

              {/* Expanded Card Detail Body */}
              <AnimatePresence initial={false}>
                {isExpanded && (
                  <motion.div
                    initial={effectiveMode === 'minimal' ? false : { opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    exit={effectiveMode === 'minimal' ? undefined : { opacity: 0, height: 0 }}
                    transition={getTransitionForMode(effectiveMode, 'medium', true)}
                    className="overflow-hidden"
                  >
                    <div className="mt-4 pt-4 border-t border-[#E2E8E3] dark:border-[#1B3529] space-y-4">
                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                        {/* Detailed Breakdown Rows */}
                        <div className="rounded-lg bg-[#F7FAF8] dark:bg-[#11241B] border border-[#E6EDE8] dark:border-[#1C372A] p-3 space-y-2 text-xs">
                          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#5B6D62] dark:text-[#96AEA0]">
                            Rincian Komponen ({resolvedPeriod.label})
                          </div>
                          <div className="divide-y divide-[#E9EFEA] dark:divide-[#1A3327]">
                            {card.details.map((row, rIdx) => (
                              <div key={rIdx} className="py-1.5 flex items-center justify-between gap-3">
                                <span className="text-[#5B6D62] dark:text-[#96AEA0]">{row.label}</span>
                                <span className="font-mono font-semibold text-[#111C17] dark:text-[#EDF3EF] text-right">
                                  {row.value}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>

                        {/* Period Comparison Bar */}
                        <div className="rounded-lg bg-[#F7FAF8] dark:bg-[#11241B] border border-[#E6EDE8] dark:border-[#1C372A] p-3 flex flex-col justify-between">
                          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#5B6D62] dark:text-[#96AEA0] mb-2">
                            Perbandingan Periode
                          </div>
                          <div className="h-32">
                            <ResponsiveContainer width="100%" height="100%">
                              <BarChart
                                data={[
                                  { name: 'Periode Lalu', val: Math.max(0, card.previousValue) },
                                  { name: 'Periode Aktif', val: Math.max(0, card.value) },
                                ]}
                              >
                                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8E3" />
                                <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                                <YAxis tick={{ fontSize: 10 }} />
                                <Tooltip
                                  formatter={(v) =>
                                    card.unit === 'KG' ? formatKg(Number(v ?? 0)) : formatIdr(Number(v ?? 0))
                                  }
                                />
                                <Bar
                                  dataKey="val"
                                  name={card.title}
                                  fill={card.tone === 'danger' ? '#C2593F' : '#0C3B2E'}
                                  radius={[4, 4, 0, 0]}
                                />
                              </BarChart>
                            </ResponsiveContainer>
                          </div>
                          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-[#6B7E72]">
                            <span>Sumber: {card.dataSource}</span>
                            <span>Update: {metrics.lastUpdatedLabel}</span>
                          </div>
                        </div>
                      </div>

                      <div
                        onClick={(e) => e.stopPropagation()}
                        className="flex flex-wrap items-center justify-between gap-2"
                      >
                        <span className="text-[11px] text-[#5B6D62] dark:text-[#96AEA0]">
                          Semua angka berasal dari transaksi/produksi terverifikasi pada rentang tanggal aktif.
                        </span>
                        <MotionButton
                          type="button"
                          onClick={() => onNavigate(card.drilldownTab)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0C3B2E] text-white text-xs font-semibold hover:bg-[#145240]"
                        >
                          {card.drilldownLabel}
                          <ArrowUpRight className="w-3.5 h-3.5" />
                        </MotionButton>
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.div>
          );
        })}
      </div>

      {/* Interactive Chart Workbench (Separate vs Combined Mode) */}
      <PanelCard
        title="Visualisasi Grafik Indikator Utama"
        subtitle={
          layout.chartMode === 'combined'
            ? 'Mode Gabungan Multi-Seri: bandingkan indikator keuangan & produksi dalam satu kanvas'
            : 'Mode Terpisah: grafik individual interaktif untuk setiap indikator periode aktif'
        }
        action={
          <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-lg bg-[#EFF3F0] dark:bg-[#13281F]">
            <button
              type="button"
              onClick={() => {
                haptic('selection');
                setLayout((p) => ({ ...p, chartMode: 'separate' }));
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                layout.chartMode === 'separate'
                  ? 'bg-[#0C3B2E] text-white'
                  : 'text-[#44544A] dark:text-[#96AEA0]'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              Pisahkan Grafik
            </button>
            <button
              type="button"
              onClick={() => {
                haptic('selection');
                setSoloChartKey(null);
                setLayout((p) => ({ ...p, chartMode: 'combined' }));
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                layout.chartMode === 'combined'
                  ? 'bg-[#0C3B2E] text-white'
                  : 'text-[#44544A] dark:text-[#96AEA0]'
              }`}
            >
              <Combine className="w-3.5 h-3.5" />
              Gabungkan Grafik
            </button>
          </div>
        }
      >
        {metrics.timeSeries.length === 0 ? (
          <div className="py-14 text-center text-xs text-[#5B6D62] dark:text-[#96AEA0] border border-dashed border-[#D4DFD7] dark:border-[#244435] rounded-xl">
            Belum ada data transaksi, penjualan, atau produksi pada rentang tanggal <strong>{resolvedPeriod.startDate}</strong> s/d <strong>{resolvedPeriod.endDate}</strong>.
          </div>
        ) : layout.chartMode === 'combined' ? (
          <div className="space-y-4">
            {/* Multi-Series Checkboxes */}
            <div className="flex flex-wrap items-center gap-2">
              {CHART_SERIES_META.filter((m) => !(role === 'investor' && (m.cardId === 'total_modal' || m.cardId === 'upah_pekerja'))).map((meta) => {
                const active = layout.selectedCombinedKeys.includes(meta.key);
                return (
                  <button
                    key={meta.key}
                    type="button"
                    onClick={() => toggleCombinedSeries(meta.key)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium border transition-colors ${
                      active
                        ? 'border-[#0C3B2E] bg-[#EAF2EC] dark:bg-[#142B21] text-[#0C3B2E] dark:text-[#EAF3ED]'
                        : 'border-[#DCE6DE] dark:border-[#214132] text-[#5B6D62] dark:text-[#96AEA0]'
                    }`}
                  >
                    <span
                      className="w-2.5 h-2.5 rounded-sm shrink-0"
                      style={{ backgroundColor: meta.color }}
                    />
                    <span>{meta.label}</span>
                    <span className="text-[10px] font-mono opacity-70">[{meta.unit}]</span>
                  </button>
                );
              })}
            </div>

            <div className="h-80">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={metrics.timeSeries}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8E3" />
                  <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                  {hasIdrCombined && (
                    <YAxis
                      yAxisId="idr"
                      orientation="left"
                      tick={{ fontSize: 11 }}
                      tickFormatter={(v) => `${Math.round(Number(v) / 1000)}rb`}
                    />
                  )}
                  {hasKgCombined && (
                    <YAxis
                      yAxisId="kg"
                      orientation="right"
                      tick={{ fontSize: 11 }}
                      tickFormatter={(v) => `${v} kg`}
                    />
                  )}
                  <Tooltip
                    formatter={(val, name) => {
                      const meta = CHART_SERIES_META.find((m) => m.label === name);
                      return meta?.unit === 'KG' ? formatKg(Number(val ?? 0)) : formatIdr(Number(val ?? 0));
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  {layout.selectedCombinedKeys.map((key) => {
                    const meta = CHART_SERIES_META.find((m) => m.key === key);
                    if (!meta) return null;
                    const yAxisId = meta.unit === 'KG' ? 'kg' : 'idr';
                    if (meta.unit === 'KG' || meta.key === 'profit') {
                      return (
                        <Line
                          key={meta.key}
                          yAxisId={yAxisId}
                          type="monotone"
                          dataKey={meta.key}
                          name={meta.label}
                          stroke={meta.color}
                          strokeWidth={2.2}
                          dot={{ r: 3 }}
                        />
                      );
                    }
                    return (
                      <Bar
                        key={meta.key}
                        yAxisId={yAxisId}
                        dataKey={meta.key}
                        name={meta.label}
                        fill={meta.color}
                        radius={[3, 3, 0, 0]}
                      />
                    );
                  })}
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {CHART_SERIES_META.filter((m) => !(role === 'investor' && (m.cardId === 'total_modal' || m.cardId === 'upah_pekerja')))
              .filter((m) => !soloChartKey || soloChartKey === m.key)
              .map((meta) => {
                const cType = layout.chartTypes[meta.key] || meta.defaultType;
                const isSolo = soloChartKey === meta.key;
                return (
                  <div
                    key={meta.key}
                    className={`rounded-xl border border-[#E2E8E3] dark:border-[#1B3529] bg-[#FAFBF9] dark:bg-[#0B1913] p-4 ${
                      isSolo ? 'lg:col-span-2' : ''
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                      <div>
                        <div className="text-xs font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">
                          {meta.label}
                        </div>
                        <div className="text-[11px] text-[#5B6D62]">Satuan: {meta.unit}</div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <select
                          value={cType}
                          onChange={(e) =>
                            setLayout((prev) => ({
                              ...prev,
                              chartTypes: {
                                ...prev.chartTypes,
                                [meta.key]: e.target.value as 'bar' | 'line' | 'area',
                              },
                            }))
                          }
                          aria-label={`Tipe grafik ${meta.label}`}
                          className="px-2 py-1 rounded-md border border-[#D4DFD7] dark:border-[#244435] bg-white dark:bg-[#0D1E17] text-[11px]"
                        >
                          <option value="bar">Bar</option>
                          <option value="line">Line</option>
                          <option value="area">Area</option>
                        </select>
                        <button
                          type="button"
                          onClick={() => setSoloChartKey(isSolo ? null : meta.key)}
                          title={isSolo ? 'Perkecil' : 'Perbesar Grafik'}
                          className="p-1.5 rounded-md border border-[#D4DFD7] dark:border-[#244435] hover:bg-white dark:hover:bg-[#13281F]"
                        >
                          {isSolo ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    </div>

                    <div className={isSolo ? 'h-80' : 'h-52'}>
                      <ResponsiveContainer width="100%" height="100%">
                        {cType === 'line' ? (
                          <LineChart data={metrics.timeSeries}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#E2E8E3" />
                            <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                            <YAxis tick={{ fontSize: 10 }} />
                            <Tooltip
                              formatter={(v) =>
                                meta.unit === 'KG' ? formatKg(Number(v ?? 0)) : formatIdr(Number(v ?? 0))
                              }
                            />
                            <Line
                              type="monotone"
                              dataKey={meta.key}
                              name={meta.label}
                              stroke={meta.color}
                              strokeWidth={2}
                              dot={{ r: 2.5 }}
                            />
                          </LineChart>
                        ) : cType === 'area' ? (
                          <AreaChart data={metrics.timeSeries}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#E2E8E3" />
                            <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                            <YAxis tick={{ fontSize: 10 }} />
                            <Tooltip
                              formatter={(v) =>
                                meta.unit === 'KG' ? formatKg(Number(v ?? 0)) : formatIdr(Number(v ?? 0))
                              }
                            />
                            <Area
                              type="monotone"
                              dataKey={meta.key}
                              name={meta.label}
                              stroke={meta.color}
                              fill={meta.color}
                              fillOpacity={0.22}
                            />
                          </AreaChart>
                        ) : (
                          <BarChart data={metrics.timeSeries}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#E2E8E3" />
                            <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                            <YAxis tick={{ fontSize: 10 }} />
                            <Tooltip
                              formatter={(v) =>
                                meta.unit === 'KG' ? formatKg(Number(v ?? 0)) : formatIdr(Number(v ?? 0))
                              }
                            />
                            <Bar dataKey={meta.key} name={meta.label} fill={meta.color} radius={[4, 4, 0, 0]} />
                          </BarChart>
                        )}
                      </ResponsiveContainer>
                    </div>
                  </div>
                );
              })}
          </div>
        )}
      </PanelCard>

      {/* Operational Insights & Alerts (Preserved & Linked) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <PanelCard
          title="Smart Insight & Estimasi Panen"
          subtitle="Dipisahkan eksplisit dari pencatatan aktual"
          action={
            <button
              type="button"
              onClick={() => onNavigate('ai')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#0C3B2E] dark:text-[#86C390]"
            >
              Tanya FARMO AI
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          }
        >
          <div className="space-y-2.5 text-xs">
            <div className="flex justify-between py-1.5 border-b border-[#EBF0EC] dark:border-[#183025]">
              <span className="text-[#5B6D62]">Estimasi Panen Harian</span>
              <span className="font-mono font-semibold">{formatKg(forecast.estimatedDailyKg)} (Estimasi)</span>
            </div>
            <div className="flex justify-between py-1.5 border-b border-[#EBF0EC] dark:border-[#183025]">
              <span className="text-[#5B6D62]">Estimasi Panen 30 Hari</span>
              <span className="font-mono font-semibold">{formatKg(forecast.estimatedMonthlyKg)} (Estimasi)</span>
            </div>
            <div className="flex justify-between py-1.5 border-b border-[#EBF0EC] dark:border-[#183025]">
              <span className="text-[#5B6D62]">Risiko Penurunan</span>
              <span className="font-medium">{forecast.declineRisk}</span>
            </div>
            <div className="flex justify-between py-1.5">
              <span className="text-[#5B6D62]">Rekomendasi Tenaga Kerja</span>
              <span className="font-mono font-semibold">{forecast.recommendedWorkers} orang</span>
            </div>
          </div>
        </PanelCard>

        <PanelCard
          title="Peringatan Iklim, Anggaran & Stok"
          subtitle="Deteksi dini operasional kumbung & gudang"
        >
          <div className="space-y-2.5 text-xs">
            {budgetPct > 100 && (
              <div className="flex items-center justify-between gap-2 p-3 rounded-lg bg-red-50 dark:bg-red-950/30 text-red-800 dark:text-red-300">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>
                    Overbudget: Realisasi OPEX ({formatIdr(summary.totalOpex)}) melampaui anggaran ({formatIdr(summary.budgetTotal)}).
                  </span>
                </div>
                <button type="button" onClick={() => onNavigate('finance_opex')} className="underline font-semibold shrink-0">
                  Cek OPEX
                </button>
              </div>
            )}
            {criticalClimate.map((c) => (
              <div key={c.id} className="flex items-center justify-between p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200">
                <span>
                  {c.location}: Suhu {c.tempC}°C · RH {c.humidityRh}% ({c.status})
                </span>
                <button type="button" onClick={() => onNavigate('statistik_iklim')} className="underline font-medium">
                  Analisis Iklim
                </button>
              </div>
            ))}
            {lowStockItems.map((item) => (
              <div key={item.id} className="flex items-center justify-between p-3 rounded-lg bg-[#EFF3F0] dark:bg-[#132920]">
                <span>
                  Stok Minimum: <strong>{item.name}</strong> tersisa {item.currentStock} {item.unit} (min {item.minStock})
                </span>
                <button
                  type="button"
                  onClick={() => onNavigate('sales_inventory')}
                  className="underline font-medium text-[#0C3B2E] dark:text-[#86C390]"
                >
                  Buat PR/PO
                </button>
              </div>
            ))}
            {budgetPct <= 100 && criticalClimate.length === 0 && lowStockItems.length === 0 && (
              <div className="py-6 text-center text-[#5B6D62] dark:text-[#96AEA0]">
                Seluruh indikator iklim, anggaran OPEX, dan stok minimum berada pada batas aman.
              </div>
            )}
          </div>
        </PanelCard>
      </div>

      {/* Universal Hero / Shared-Element Transition KPI Drill-Down Modal */}
      <KpiDrilldownModal
        data={heroDrilldownData}
        onClose={() => setActiveHeroCardId(null)}
      />
    </div>
  );
}
