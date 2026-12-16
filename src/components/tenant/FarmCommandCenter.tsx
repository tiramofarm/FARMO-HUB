import React, { useEffect, useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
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
  Eye,
  EyeOff,
  FileSpreadsheet,
  FileText,
  Maximize2,
  Minimize2,
  RotateCcw,
  SlidersHorizontal,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { computeProductionForecast, type FinancialSummary } from '../../lib/financialEngine';
import { formatIdr, formatKg, formatPct } from '../../lib/formatters';
import { getTransitionForMode } from '../../config/motion';
import { useMotionSettings } from '../../context/MotionContext';
import type {
  BaglogBatch,
  ClimateRecord,
  InventoryItem,
  ProductionRecord,
  SaleRecord,
  Tenant,
  TransactionRecord,
} from '../../types/farmo';
import { KpiMetric, PanelCard } from '../ui/Primitives';
import { MotionButton, MotionCard, MotionModal } from '../motion/MotionPrimitives';

interface FarmCommandCenterProps {
  tenant: Tenant;
  uid?: string;
  summary: FinancialSummary;
  transactions: TransactionRecord[];
  sales: SaleRecord[];
  production: ProductionRecord[];
  baglogs: BaglogBatch[];
  climate: ClimateRecord[];
  inventory: InventoryItem[];
  onNavigate: (tab: string) => void;
  onExportExcel: () => void;
  onExportPdf: () => void;
}

type WidgetId =
  | 'primary_kpis'
  | 'secondary_kpis'
  | 'chart_revenue'
  | 'chart_harvest'
  | 'smart_insight'
  | 'operational_alerts';

interface WidgetPref {
  id: WidgetId;
  label: string;
  visible: boolean;
  minimized: boolean;
}

interface KpiInspectItem {
  id: string;
  label: string;
  formattedValue: string;
  meta: string;
  detailRows: Array<{ key: string; val: string }>;
  targetTab?: string;
  targetTabLabel?: string;
}

const DEFAULT_WIDGETS: WidgetPref[] = [
  { id: 'primary_kpis', label: 'Indikator Keuangan Utama', visible: true, minimized: false },
  { id: 'secondary_kpis', label: 'Produktivitas & Break Even', visible: true, minimized: false },
  { id: 'chart_revenue', label: 'Grafik Omzet vs OPEX Harian', visible: true, minimized: false },
  { id: 'chart_harvest', label: 'Grafik Tren Produksi Panen', visible: true, minimized: false },
  { id: 'smart_insight', label: 'Smart Insight & Estimasi Panen', visible: true, minimized: false },
  { id: 'operational_alerts', label: 'Peringatan Iklim & Stok Minimum', visible: true, minimized: false },
];

export function FarmCommandCenter({
  tenant,
  uid,
  summary,
  transactions,
  sales,
  production,
  baglogs,
  climate,
  inventory,
  onNavigate,
  onExportExcel,
  onExportPdf,
}: FarmCommandCenterProps) {
  const { effectiveMode, haptic } = useMotionSettings();
  const storageKey = `farmo_dash_layout_${uid || 'anon'}_${tenant.tenantId}`;

  const [editMode, setEditMode] = useState(false);
  const [widgets, setWidgets] = useState<WidgetPref[]>(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) {
        const parsed = JSON.parse(saved) as WidgetPref[];
        if (Array.isArray(parsed) && parsed.length === DEFAULT_WIDGETS.length) {
          return parsed;
        }
      }
    } catch {
      // ignore invalid stored layout
    }
    return DEFAULT_WIDGETS;
  });
  const [inspectedKpi, setInspectedKpi] = useState<KpiInspectItem | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(widgets));
    } catch {
      // ignore storage failures
    }
  }, [widgets, storageKey]);

  const moveWidget = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= widgets.length) return;
    haptic('selection');
    setWidgets((prev) => {
      const next = [...prev];
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item);
      return next;
    });
  };

  const toggleWidgetVisibility = (id: WidgetId) => {
    haptic('tap');
    setWidgets((prev) =>
      prev.map((w) => (w.id === id ? { ...w, visible: !w.visible } : w)),
    );
  };

  const toggleWidgetMinimize = (id: WidgetId) => {
    haptic('tap');
    setWidgets((prev) =>
      prev.map((w) => (w.id === id ? { ...w, minimized: !w.minimized } : w)),
    );
  };

  const resetLayout = () => {
    haptic('success');
    setWidgets(DEFAULT_WIDGETS);
  };

  const forecast = useMemo(
    () => computeProductionForecast({ baglogs, production, climate }),
    [baglogs, production, climate],
  );

  const dailySeries = useMemo(() => {
    const map = new Map<string, { date: string; omzet: number; opex: number; panenKg: number }>();
    for (const s of sales) {
      if (s.channel !== 'tiramo_revenue' || s.paymentStatus === 'returned') continue;
      const cur = map.get(s.date) || { date: s.date, omzet: 0, opex: 0, panenKg: 0 };
      cur.omzet += Number(s.total || 0);
      map.set(s.date, cur);
    }
    for (const t of transactions) {
      if (t.type !== 'expense' || t.status === 'reversed') continue;
      const cur = map.get(t.date) || { date: t.date, omzet: 0, opex: 0, panenKg: 0 };
      cur.opex += Number(t.amount || 0);
      map.set(t.date, cur);
    }
    for (const p of production) {
      const cur = map.get(p.date) || { date: p.date, omzet: 0, opex: 0, panenKg: 0 };
      cur.panenKg += Number(p.harvestKg || 0);
      map.set(p.date, cur);
    }
    return Array.from(map.values())
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(-14);
  }, [sales, transactions, production]);

  const lowStockItems = inventory.filter((i) => i.currentStock <= i.minStock);
  const criticalClimate = climate.filter((c) => c.status !== 'optimal').slice(0, 3);
  const budgetPct = summary.budgetTotal > 0 ? (summary.totalOpex / summary.budgetTotal) * 100 : 0;

  const renderWidgetToolbar = (w: WidgetPref, index: number) => {
    if (!editMode) return null;
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 mb-2 rounded-lg bg-[#EFF3F0] dark:bg-[#142A21] border border-[#D4DFD7] dark:border-[#244435] text-[11px]">
        <span className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">
          {w.label}
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={index === 0}
            onClick={() => moveWidget(index, -1)}
            aria-label={`Pindah ${w.label} ke atas`}
            className="p-1 rounded hover:bg-white dark:hover:bg-[#0D1E17] disabled:opacity-35"
          >
            <ArrowUp className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={index === widgets.length - 1}
            onClick={() => moveWidget(index, 1)}
            aria-label={`Pindah ${w.label} ke bawah`}
            className="p-1 rounded hover:bg-white dark:hover:bg-[#0D1E17] disabled:opacity-35"
          >
            <ArrowDown className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => toggleWidgetMinimize(w.id)}
            aria-label={w.minimized ? `Pulihkan ${w.label}` : `Minimalkan ${w.label}`}
            className="p-1 rounded hover:bg-white dark:hover:bg-[#0D1E17]"
          >
            {w.minimized ? <Maximize2 className="w-3.5 h-3.5" /> : <Minimize2 className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={() => toggleWidgetVisibility(w.id)}
            aria-label={w.visible ? `Sembunyikan ${w.label}` : `Tampilkan ${w.label}`}
            className="p-1 rounded hover:bg-white dark:hover:bg-[#0D1E17]"
          >
            {w.visible ? <Eye className="w-3.5 h-3.5 text-[#16794B]" /> : <EyeOff className="w-3.5 h-3.5 text-[#A66A28]" />}
          </button>
        </div>
      </div>
    );
  };

  const renderWidgetBody = (w: WidgetPref, index: number) => {
    if (!w.visible && !editMode) return null;

    const minimizedOverlay = w.minimized && (
      <div className="rounded-xl border border-dashed border-[#D4DFD7] dark:border-[#244435] bg-white/70 dark:bg-[#0D1E17]/70 px-4 py-3 flex items-center justify-between text-xs text-[#5B6D62] dark:text-[#96AEA0]">
        <span>{w.label} (Minimized)</span>
        <button
          type="button"
          onClick={() => toggleWidgetMinimize(w.id)}
          className="inline-flex items-center gap-1 font-semibold text-[#0C3B2E] dark:text-[#86C390]"
        >
          <Maximize2 className="w-3.5 h-3.5" />
          Pulihkan
        </button>
      </div>
    );

    const wrapClass = !w.visible ? 'opacity-45' : '';

    switch (w.id) {
      case 'primary_kpis':
        return (
          <MotionCard
            key={w.id}
            layoutAnimate
            jiggle={editMode}
            jiggleIndex={index}
            className={wrapClass}
          >
            {renderWidgetToolbar(w, index)}
            <AnimatePresence initial={false}>
              {w.minimized ? (
                minimizedOverlay
              ) : (
                <motion.div
                  initial={effectiveMode === 'minimal' ? false : { opacity: 0, scale: 0.98 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.96 }}
                  transition={getTransitionForMode(effectiveMode, 'medium', true)}
                  className="grid grid-cols-2 lg:grid-cols-4 gap-4"
                >
                  <KpiMetric
                    layoutId="kpi-sales"
                    label="Omzet Penjualan"
                    value={formatIdr(summary.salesRevenue)}
                    numericValue={summary.salesRevenue}
                    formatter={formatIdr}
                    meta={`Konsinyasi terpisah: ${formatIdr(summary.consignmentValue)}`}
                    tone="positive"
                    onClick={() =>
                      !editMode &&
                      setInspectedKpi({
                        id: 'kpi-sales',
                        label: 'Omzet Penjualan',
                        formattedValue: formatIdr(summary.salesRevenue),
                        meta: 'Pendapatan penjualan aktual non-konsinyasi',
                        detailRows: [
                          { key: 'Omzet Usaha (Tiramo Revenue)', val: formatIdr(summary.salesRevenue) },
                          { key: 'Nilai Konsinyasi (Terpisah)', val: formatIdr(summary.consignmentValue) },
                          { key: 'Piutang Aktif', val: formatIdr(summary.receivables) },
                          { key: 'Harga Jual Rata-rata', val: `${formatIdr(summary.avgSellingPricePerKg)}/kg` },
                        ],
                        targetTab: 'sales_inventory',
                        targetTabLabel: 'Buka Penjualan & Invoice',
                      })
                    }
                  />
                  <KpiMetric
                    layoutId="kpi-opex"
                    label="Pengeluaran OPEX"
                    value={formatIdr(summary.totalOpex)}
                    numericValue={summary.totalOpex}
                    formatter={formatIdr}
                    meta={
                      summary.budgetTotal > 0
                        ? `Serapan anggaran: ${formatPct(budgetPct)}`
                        : `CAPEX: ${formatIdr(summary.totalCapexSpent)}`
                    }
                    tone={budgetPct > 100 ? 'danger' : 'neutral'}
                    onClick={() =>
                      !editMode &&
                      setInspectedKpi({
                        id: 'kpi-opex',
                        label: 'Pengeluaran OPEX',
                        formattedValue: formatIdr(summary.totalOpex),
                        meta: 'Beban operasional tercatat pada buku besar tenant',
                        detailRows: [
                          { key: 'Total Realisasi OPEX', val: formatIdr(summary.totalOpex) },
                          { key: 'Total Anggaran OPEX', val: formatIdr(summary.budgetTotal) },
                          { key: 'Serapan Anggaran', val: formatPct(budgetPct) },
                          { key: 'Belanja Aset CAPEX', val: formatIdr(summary.totalCapexSpent) },
                        ],
                        targetTab: 'finance',
                        targetTabLabel: 'Buka Transaksi & OPEX',
                      })
                    }
                  />
                  <KpiMetric
                    layoutId="kpi-netprofit"
                    label="Laba Bersih Operasional"
                    value={formatIdr(summary.netProfit)}
                    numericValue={summary.netProfit}
                    formatter={formatIdr}
                    meta={`Laba Kotor: ${formatIdr(summary.grossProfit)}`}
                    tone={summary.netProfit >= 0 ? 'positive' : 'danger'}
                    onClick={() =>
                      !editMode &&
                      setInspectedKpi({
                        id: 'kpi-netprofit',
                        label: 'Laba Bersih Operasional',
                        formattedValue: formatIdr(summary.netProfit),
                        meta: 'Laba kotor dikurangi OPEX dan penyusutan aset',
                        detailRows: [
                          { key: 'Laba Kotor', val: formatIdr(summary.grossProfit) },
                          { key: 'Laba Bersih', val: formatIdr(summary.netProfit) },
                          { key: 'Total OPEX', val: formatIdr(summary.totalOpex) },
                          { key: 'Cost per KG', val: formatIdr(summary.costPerKg) },
                        ],
                        targetTab: 'bi',
                        targetTabLabel: 'Buka Business Intelligence',
                      })
                    }
                  />
                  <KpiMetric
                    layoutId="kpi-cash"
                    label="Saldo Kas"
                    value={formatIdr(summary.cashBalance)}
                    numericValue={summary.cashBalance}
                    formatter={formatIdr}
                    meta={`Piutang: ${formatIdr(summary.receivables)} · Utang: ${formatIdr(summary.payables)}`}
                    tone={summary.cashBalance >= 0 ? 'positive' : 'warning'}
                    onClick={() =>
                      !editMode &&
                      setInspectedKpi({
                        id: 'kpi-cash',
                        label: 'Saldo Kas Operasional',
                        formattedValue: formatIdr(summary.cashBalance),
                        meta: 'Posisi likuiditas kas dan bank usaha saat ini',
                        detailRows: [
                          { key: 'Saldo Kas Terhitung', val: formatIdr(summary.cashBalance) },
                          { key: 'Piutang Pelanggan', val: formatIdr(summary.receivables) },
                          { key: 'Utang Upah / Operasional', val: formatIdr(summary.payables) },
                        ],
                        targetTab: 'finance',
                        targetTabLabel: 'Buka Rekonsiliasi Kas',
                      })
                    }
                  />
                </motion.div>
              )}
            </AnimatePresence>
          </MotionCard>
        );

      case 'secondary_kpis':
        return (
          <MotionCard
            key={w.id}
            layoutAnimate
            jiggle={editMode}
            jiggleIndex={index}
            className={wrapClass}
          >
            {renderWidgetToolbar(w, index)}
            {w.minimized ? (
              minimizedOverlay
            ) : (
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <KpiMetric
                  layoutId="kpi-harvest"
                  label="Total Panen"
                  value={formatKg(summary.totalHarvestKg)}
                  numericValue={summary.totalHarvestKg}
                  formatter={formatKg}
                  meta={`Layak jual: ${formatKg(summary.sellableHarvestKg)}`}
                  onClick={() =>
                    !editMode &&
                    setInspectedKpi({
                      id: 'kpi-harvest',
                      label: 'Total Panen Jamur',
                      formattedValue: formatKg(summary.totalHarvestKg),
                      meta: 'Akumulasi panen aktual seluruh kumbung',
                      detailRows: [
                        { key: 'Total Panen', val: formatKg(summary.totalHarvestKg) },
                        { key: 'Layak Jual', val: formatKg(summary.sellableHarvestKg) },
                        { key: 'Estimasi Harian', val: `${formatKg(forecast.estimatedDailyKg)} (Estimasi)` },
                      ],
                      targetTab: 'production',
                      targetTabLabel: 'Buka Produksi & Kumbung',
                    })
                  }
                />
                <KpiMetric
                  layoutId="kpi-baglog"
                  label="Baglog Produktif"
                  value={summary.activeBaglogCount.toLocaleString('id-ID')}
                  numericValue={summary.activeBaglogCount}
                  formatter={(n) => Math.round(n).toLocaleString('id-ID')}
                  meta={`Produktivitas: ${summary.productivityKgPerBaglog.toFixed(2)} kg/baglog`}
                  onClick={() =>
                    !editMode &&
                    setInspectedKpi({
                      id: 'kpi-baglog',
                      label: 'Baglog Produktif',
                      formattedValue: summary.activeBaglogCount.toLocaleString('id-ID'),
                      meta: 'Populasi baglog aktif di kumbung',
                      detailRows: [
                        { key: 'Baglog Aktif', val: summary.activeBaglogCount.toLocaleString('id-ID') },
                        { key: 'Produktivitas', val: `${summary.productivityKgPerBaglog.toFixed(2)} kg/baglog` },
                        { key: 'Kebutuhan Pekerja', val: `${forecast.recommendedWorkers} orang` },
                      ],
                      targetTab: 'production',
                      targetTabLabel: 'Buka Manajemen Baglog',
                    })
                  }
                />
                <KpiMetric
                  layoutId="kpi-costkg"
                  label="Cost per KG"
                  value={formatIdr(summary.costPerKg)}
                  numericValue={summary.costPerKg}
                  formatter={formatIdr}
                  meta={`Harga rata-rata: ${formatIdr(summary.avgSellingPricePerKg)}/kg`}
                />
                <KpiMetric
                  layoutId="kpi-bep"
                  label="Break Even Point (BEP)"
                  value={formatKg(summary.bepKg)}
                  numericValue={summary.bepKg}
                  formatter={formatKg}
                  meta={`BEP Omzet: ${formatIdr(summary.bepRupiah)}`}
                  tone="warning"
                />
              </div>
            )}
          </MotionCard>
        );

      case 'chart_revenue':
        return (
          <MotionCard
            key={w.id}
            layoutAnimate
            jiggle={editMode}
            jiggleIndex={index}
            className={wrapClass}
          >
            {renderWidgetToolbar(w, index)}
            {w.minimized ? (
              minimizedOverlay
            ) : (
              <PanelCard
                title="Arus Omzet vs OPEX Harian"
                subtitle="14 hari pencatatan terakhir"
                action={
                  !editMode && (
                    <button
                      type="button"
                      onClick={() => toggleWidgetMinimize(w.id)}
                      aria-label="Minimalkan grafik omzet"
                      className="p-1.5 rounded-lg text-[#5B6D62] hover:bg-[#EFF3F0] dark:hover:bg-[#152B21]"
                    >
                      <Minimize2 className="w-3.5 h-3.5" />
                    </button>
                  )
                }
              >
                {dailySeries.length === 0 ? (
                  <div className="h-56 flex items-center justify-center text-xs text-[#5B6D62]">
                    Belum ada data penjualan atau transaksi untuk ditampilkan pada grafik.
                  </div>
                ) : (
                  <div className="h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={dailySeries}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#E2E8E3" />
                        <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                        <YAxis tick={{ fontSize: 11 }} />
                        <Tooltip formatter={(v) => formatIdr(Number(v ?? 0))} />
                        <Bar dataKey="omzet" name="Omzet" fill="#0C3B2E" radius={[4, 4, 0, 0]} />
                        <Bar dataKey="opex" name="OPEX" fill="#BB8A52" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </PanelCard>
            )}
          </MotionCard>
        );

      case 'chart_harvest':
        return (
          <MotionCard
            key={w.id}
            layoutAnimate
            jiggle={editMode}
            jiggleIndex={index}
            className={wrapClass}
          >
            {renderWidgetToolbar(w, index)}
            {w.minimized ? (
              minimizedOverlay
            ) : (
              <PanelCard
                title="Tren Produksi Panen (kg)"
                subtitle="Berdasarkan catatan kumbung aktual"
                action={
                  !editMode && (
                    <button
                      type="button"
                      onClick={() => toggleWidgetMinimize(w.id)}
                      aria-label="Minimalkan grafik panen"
                      className="p-1.5 rounded-lg text-[#5B6D62] hover:bg-[#EFF3F0] dark:hover:bg-[#152B21]"
                    >
                      <Minimize2 className="w-3.5 h-3.5" />
                    </button>
                  )
                }
              >
                {dailySeries.length === 0 ? (
                  <div className="h-56 flex items-center justify-center text-xs text-[#5B6D62]">
                    Belum ada catatan panen harian.
                  </div>
                ) : (
                  <div className="h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={dailySeries}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#E2E8E3" />
                        <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                        <YAxis tick={{ fontSize: 11 }} />
                        <Tooltip formatter={(v) => formatKg(Number(v ?? 0))} />
                        <Area
                          type="monotone"
                          dataKey="panenKg"
                          name="Panen (kg)"
                          stroke="#6D9773"
                          fill="#6D9773"
                          fillOpacity={0.22}
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </PanelCard>
            )}
          </MotionCard>
        );

      case 'smart_insight':
        return (
          <MotionCard
            key={w.id}
            layoutAnimate
            jiggle={editMode}
            jiggleIndex={index}
            className={wrapClass}
          >
            {renderWidgetToolbar(w, index)}
            {w.minimized ? (
              minimizedOverlay
            ) : (
              <PanelCard
                title="Smart Insight & Estimasi Panen"
                subtitle="Diberi label estimasi terpisah dari data aktual"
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
                <div className="space-y-3 text-xs">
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
                    <span className="text-[#5B6D62]">Kebutuhan Tenaga Kerja</span>
                    <span className="font-mono font-semibold">{forecast.recommendedWorkers} orang</span>
                  </div>
                </div>
              </PanelCard>
            )}
          </MotionCard>
        );

      case 'operational_alerts':
        return (
          <MotionCard
            key={w.id}
            layoutAnimate
            jiggle={editMode}
            jiggleIndex={index}
            className={wrapClass}
          >
            {renderWidgetToolbar(w, index)}
            {w.minimized ? (
              minimizedOverlay
            ) : (
              <PanelCard
                title="Peringatan Iklim & Stok Minimum"
                subtitle="Deteksi dini operasional kumbung & gudang"
              >
                <div className="space-y-2.5 text-xs">
                  {budgetPct > 100 && (
                    <div className="flex items-center gap-2.5 p-3 rounded-lg bg-red-50 dark:bg-red-950/30 text-red-800 dark:text-red-300">
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                      <span>Overbudget Alert: Realisasi OPEX ({formatIdr(summary.totalOpex)}) melampaui anggaran ({formatIdr(summary.budgetTotal)}).</span>
                    </div>
                  )}
                  {criticalClimate.map((c) => (
                    <div key={c.id} className="flex items-center justify-between p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200">
                      <span>{c.location}: Suhu {c.tempC}°C · RH {c.humidityRh}% ({c.status})</span>
                      <button type="button" onClick={() => onNavigate('production')} className="underline font-medium">
                        Cek Kumbung
                      </button>
                    </div>
                  ))}
                  {lowStockItems.map((item) => (
                    <div key={item.id} className="flex items-center justify-between p-3 rounded-lg bg-[#EFF3F0] dark:bg-[#132920]">
                      <span>Stok Minimum: <strong>{item.name}</strong> tersisa {item.currentStock} {item.unit} (min {item.minStock})</span>
                      <button type="button" onClick={() => onNavigate('sales_inventory')} className="underline font-medium text-[#0C3B2E] dark:text-[#86C390]">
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
            )}
          </MotionCard>
        );
    }
  };

  return (
    <div className="space-y-6">
      {/* Command Center Action Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-[#0C3B2E] dark:text-[#EAF3ED]">
            Farm Command Center — {tenant.name}
          </h2>
          <p className="text-xs text-[#5B6D62] dark:text-[#96AEA0] mt-0.5">
            Ringkasan keuangan, produktivitas kumbung, posisi kas, dan indikator kesehatan usaha dari database tenant aktif.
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
            {editMode ? 'Selesai' : 'Edit Dashboard'}
          </MotionButton>

          {editMode && (
            <MotionButton
              type="button"
              onClick={resetLayout}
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

      {/* Dynamic Widget Stack (Reorderable, Minimizable, Show/Hide in Edit Mode) */}
      <div className="space-y-6">
        {widgets.map((w, idx) => renderWidgetBody(w, idx))}
      </div>

      {/* Contextual Zoom / Matched Geometry KPI Detail Modal */}
      <MotionModal
        open={Boolean(inspectedKpi)}
        onClose={() => setInspectedKpi(null)}
        title={inspectedKpi?.label || ''}
        subtitle={inspectedKpi?.meta}
        layoutId={inspectedKpi?.id}
        maxWidthClass="max-w-lg"
      >
        {inspectedKpi && (
          <div className="space-y-4 text-xs">
            <div className="p-4 rounded-xl bg-[#F6F8F6] dark:bg-[#11241B] border border-[#E2E8E3] dark:border-[#1B3529]">
              <div className="text-[#5B6D62] dark:text-[#96AEA0]">Nilai Ringkasan Aktual</div>
              <div className="text-2xl font-bold font-mono text-[#0C3B2E] dark:text-[#86C390] mt-1">
                {inspectedKpi.formattedValue}
              </div>
            </div>
            <div className="divide-y divide-[#EBF0EC] dark:divide-[#183025]">
              {inspectedKpi.detailRows.map((row) => (
                <div key={row.key} className="py-2.5 flex items-center justify-between gap-4">
                  <span className="text-[#5B6D62] dark:text-[#96AEA0]">{row.key}</span>
                  <span className="font-mono font-semibold text-[#111C17] dark:text-[#EDF3EF]">{row.val}</span>
                </div>
              ))}
            </div>
            {inspectedKpi.targetTab && (
              <div className="flex justify-end pt-2">
                <MotionButton
                  type="button"
                  onClick={() => {
                    const dest = inspectedKpi.targetTab!;
                    setInspectedKpi(null);
                    onNavigate(dest);
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0C3B2E] text-white font-semibold"
                >
                  {inspectedKpi.targetTabLabel || 'Lihat Modul Terkait'}
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </MotionButton>
              </div>
            )}
          </div>
        )}
      </MotionModal>
    </div>
  );
}

