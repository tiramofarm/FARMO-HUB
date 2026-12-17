import React, { useMemo, useRef, useState } from 'react';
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
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from 'recharts';
import ExcelJS from 'exceljs';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Maximize2,
  Minimize2,
  Plus,
  Save,
  Trash2,
} from 'lucide-react';
import { SearchableDropdown } from '../shared/SearchableDropdown';
import { extractSavedCharts } from '../../lib/accountingConfig';
import { formatIdr } from '../../lib/formatters';
import type { ResolvedPeriodRange } from '../../lib/periodFilterEngine';
import { buildCustomChartSeries } from '../../lib/statisticsEngine';
import { createTenantDoc, deleteTenantDoc } from '../../services/tenantDataService';
import type {
  BaglogBatch,
  ClimateRecord,
  CustomChartSource,
  CustomChartType,
  MasterItem,
  PayrollRecord,
  ProductionRecord,
  SaleRecord,
  SavedChartConfig,
  TenantRole,
  TransactionRecord,
} from '../../types/farmo';
import { EmptyState, PanelCard } from '../ui/Primitives';
import { MotionButton } from '../motion/MotionPrimitives';

interface ChartStudioProps {
  tenantId: string;
  tenantName: string;
  uid: string;
  role: TenantRole;
  period: ResolvedPeriodRange;
  masterItems: MasterItem[];
  transactions: TransactionRecord[];
  sales: SaleRecord[];
  production: ProductionRecord[];
  climate: ClimateRecord[];
  payroll: PayrollRecord[];
  baglogs: BaglogBatch[];
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

const CHART_TYPES: Array<{ id: CustomChartType; label: string }> = [
  { id: 'bar', label: 'Bar Chart' },
  { id: 'stacked_bar', label: 'Stacked Bar' },
  { id: 'line', label: 'Line Chart' },
  { id: 'area', label: 'Area Chart' },
  { id: 'combo', label: 'Combo Chart' },
  { id: 'pie', label: 'Pie Chart' },
  { id: 'donut', label: 'Donut Chart' },
  { id: 'scatter', label: 'Scatter Plot' },
  { id: 'histogram', label: 'Histogram' },
  { id: 'heatmap', label: 'Heatmap' },
];

const SOURCES: Array<{ id: CustomChartSource; label: string; metrics: Array<{ id: string; label: string; unit: string }> }> = [
  {
    id: 'sales',
    label: 'Penjualan',
    metrics: [
      { id: 'total', label: 'Nilai Penjualan (IDR)', unit: 'IDR' },
      { id: 'qtyKg', label: 'Volume Penjualan (kg)', unit: 'kg' },
    ],
  },
  {
    id: 'transactions',
    label: 'Transaksi Keuangan',
    metrics: [
      { id: 'amount', label: 'Nominal Transaksi (IDR)', unit: 'IDR' },
      { id: 'income', label: 'Pemasukan (IDR)', unit: 'IDR' },
      { id: 'expense', label: 'Pengeluaran (IDR)', unit: 'IDR' },
    ],
  },
  {
    id: 'production',
    label: 'Produksi Panen',
    metrics: [
      { id: 'harvestKg', label: 'Total Panen (kg)', unit: 'kg' },
      { id: 'gradeAKg', label: 'Grade A (kg)', unit: 'kg' },
      { id: 'targetKg', label: 'Target Panen (kg)', unit: 'kg' },
    ],
  },
  {
    id: 'climate',
    label: 'Iklim Kumbung',
    metrics: [
      { id: 'tempC', label: 'Suhu Rata-rata (°C)', unit: '°C' },
      { id: 'humidityRh', label: 'Kelembapan (% RH)', unit: '% RH' },
    ],
  },
  {
    id: 'payroll',
    label: 'Upah Pekerja',
    metrics: [{ id: 'netPay', label: 'Upah Dibayar (IDR)', unit: 'IDR' }],
  },
  {
    id: 'baglogs',
    label: 'Baglog & Siklus',
    metrics: [{ id: 'active', label: 'Baglog Produktif', unit: 'pcs' }],
  },
  {
    id: 'finance_monthly',
    label: 'Ringkasan Bulanan',
    metrics: [
      { id: 'revenue', label: 'Omzet Bulanan (IDR)', unit: 'IDR' },
      { id: 'netProfit', label: 'Laba Bersih (IDR)', unit: 'IDR' },
      { id: 'opex', label: 'OPEX Bulanan (IDR)', unit: 'IDR' },
      { id: 'harvestKg', label: 'Panen Bulanan (kg)', unit: 'kg' },
    ],
  },
];

const PALETTE = ['#0C3B2E', '#6D9773', '#BB8A52', '#2F6F5E', '#D0944C', '#4A7C59', '#9B4D36', '#3E8E7E'];

async function downloadContainerSvgAsPng(container: HTMLDivElement | null, filename: string, title: string) {
  if (!container) return;
  const svg = container.querySelector('svg');
  if (!svg) throw new Error('Kanvas grafik SVG belum tersedia untuk diunduh.');

  const clone = svg.cloneNode(true) as SVGSVGElement;
  const rect = svg.getBoundingClientRect();
  const w = Math.max(720, Math.round(rect.width || 800));
  const h = Math.max(380, Math.round(rect.height || 400));
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('width', String(w));
  clone.setAttribute('height', String(h));

  const xml = new XMLSerializer().serializeToString(clone);
  const svgBlob = new Blob([xml], { type: 'image/svg+xml;charset=utf-8' });
  const svgUrl = URL.createObjectURL(svgBlob);

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Gagal merender grafik ke PNG.'));
    el.src = svgUrl;
  });

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h + 52;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas tidak tersedia.');

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#0C3B2E';
  ctx.font = '700 15px "Inter", system-ui, sans-serif';
  ctx.fillText(title, 20, 28);
  ctx.drawImage(img, 0, 44, w, h);
  URL.revokeObjectURL(svgUrl);

  const pngBlob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!pngBlob) throw new Error('Gagal membuat file PNG.');
  const dlUrl = URL.createObjectURL(pngBlob);
  const a = document.createElement('a');
  a.href = dlUrl;
  a.download = `${filename}.png`;
  a.click();
  URL.revokeObjectURL(dlUrl);
}

export function StatistikChartStudio({
  tenantId,
  tenantName,
  uid,
  role,
  period,
  masterItems,
  transactions,
  sales,
  production,
  climate,
  payroll,
  baglogs,
  onRefresh,
  onNotify,
}: ChartStudioProps) {
  const canEdit = ['tenant_super_admin', 'admin', 'finance', 'pengelola'].includes(role);
  const savedCharts = useMemo(() => extractSavedCharts(masterItems), [masterItems]);

  const [charts, setCharts] = useState<SavedChartConfig[]>(() => [
    {
      id: 'draft_default_1',
      title: 'Omzet Penjualan vs Diskon',
      source: 'sales',
      chartType: 'bar',
      metricKey: 'total',
      secondaryMetricKey: 'qtyKg',
      groupBy: 'day',
      unit: 'IDR',
      categoryFilter: '',
      expanded: true,
    },
  ]);

  const [newTitle, setNewTitle] = useState('Grafik Kustom Panen vs Target');
  const [newSource, setNewSource] = useState<CustomChartSource>('production');
  const [newType, setNewType] = useState<CustomChartType>('combo');
  const [newMetric, setNewMetric] = useState('harvestKg');
  const [newGroup, setNewGroup] = useState<SavedChartConfig['groupBy']>('day');
  const [newFilter, setNewFilter] = useState('');
  const [savingId, setSavingId] = useState<string | null>(null);

  const chartRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const allCharts = useMemo(() => {
    const savedIds = new Set(savedCharts.map((c) => c.id));
    const localUnsaved = charts.filter((c) => !savedIds.has(c.id));
    return [...savedCharts, ...localUnsaved];
  }, [savedCharts, charts]);

  const activeSourceMeta = SOURCES.find((s) => s.id === newSource) || SOURCES[0];

  const handleAddChart = () => {
    const metricObj = activeSourceMeta.metrics.find((m) => m.id === newMetric) || activeSourceMeta.metrics[0];
    const id = `local_${Date.now().toString(36)}`;
    const nextChart: SavedChartConfig = {
      id,
      title: newTitle.trim() || `${activeSourceMeta.label} (${newType})`,
      source: newSource,
      chartType: newType,
      metricKey: metricObj.id,
      secondaryMetricKey: newSource === 'production' ? 'targetKg' : undefined,
      groupBy: newGroup,
      unit: metricObj.unit,
      categoryFilter: newFilter.trim(),
      expanded: true,
    };
    setCharts((prev) => [nextChart, ...prev]);
    onNotify('Grafik ditambahkan ke kanvas studio.');
  };

  const handleSaveToFirestore = async (cfg: SavedChartConfig) => {
    if (!canEdit) return;
    setSavingId(cfg.id);
    try {
      await createTenantDoc(tenantId, 'master_items', uid, 'cfg', {
        itemType: 'chart_config',
        code: `CHT-${Date.now().toString().slice(-5)}`,
        name: cfg.title,
        subType: cfg.chartType,
        meta: JSON.stringify(cfg),
        active: true,
      });
      setCharts((prev) => prev.filter((c) => c.id !== cfg.id));
      await onRefresh();
      onNotify(`Konfigurasi grafik "${cfg.title}" disimpan ke database tenant.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menyimpan konfigurasi grafik.', 'error');
    } finally {
      setSavingId(null);
    }
  };

  const handleRemoveChart = async (cfg: SavedChartConfig) => {
    if (cfg.id.startsWith('local_') || cfg.id.startsWith('draft_')) {
      setCharts((prev) => prev.filter((c) => c.id !== cfg.id));
      return;
    }
    if (!canEdit) return;
    await deleteTenantDoc(tenantId, 'master_items', cfg.id);
    await onRefresh();
    onNotify(`Konfigurasi grafik "${cfg.title}" dihapus.`);
  };

  const updateChartLocal = (id: string, patch: Partial<SavedChartConfig>) => {
    setCharts((prev) => {
      const idx = prev.findIndex((c) => c.id === id);
      if (idx >= 0) {
        return prev.map((c) => (c.id === id ? { ...c, ...patch } : c));
      }
      const fromSaved = savedCharts.find((c) => c.id === id);
      if (!fromSaved) return prev;
      return [{ ...fromSaved, ...patch }, ...prev];
    });
  };

  const exportChartExcel = async (cfg: SavedChartConfig, rows: Array<{ label: string; value: number; secondaryValue: number; count: number }>) => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('GRAFIK DATA');
    ws.addRow([tenantName, cfg.title]);
    ws.addRow(['Periode', `${period.startDate} s/d ${period.endDate}`]);
    ws.addRow(['Kelompok', `Nilai (${cfg.unit})`, 'Nilai Sekunder', 'Jumlah Record']);
    for (const r of rows) {
      ws.addRow([r.label, r.value, r.secondaryValue, r.count]);
    }
    const buf = await wb.xlsx.writeBuffer();
    const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `FARMO_CHART_${cfg.title.replace(/\s+/g, '_')}.xlsx`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify('Data grafik diekspor ke Excel.');
  };

  const exportChartPdf = (cfg: SavedChartConfig, rows: Array<{ label: string; value: number; secondaryValue: number; count: number }>) => {
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    doc.setFontSize(13);
    doc.text(`${tenantName} — ${cfg.title}`, 14, 16);
    doc.setFontSize(9);
    doc.text(`Sumber: ${cfg.source} | Periode: ${period.startDate} s/d ${period.endDate}`, 14, 23);
    autoTable(doc, {
      startY: 28,
      head: [['Label', `Nilai (${cfg.unit})`, 'Sekunder', 'Jumlah Record']],
      body: rows.map((r) => [
        r.label,
        cfg.unit === 'IDR' ? formatIdr(r.value) : r.value.toLocaleString('id-ID'),
        r.secondaryValue.toLocaleString('id-ID'),
        String(r.count),
      ]),
      headStyles: { fillColor: [12, 59, 46] },
    });
    doc.save(`FARMO_CHART_${cfg.title.replace(/\s+/g, '_')}.pdf`);
    onNotify('Data grafik diekspor ke PDF.');
  };

  return (
    <div className="space-y-6">
      <PanelCard
        title="Studio Grafik Interaktif (10 Jenis Visualisasi)"
        subtitle="Pilih dataset aktual, kelompok data, ubah tipe grafik secara instan, simpan preset, atau ekspor PNG/Excel/PDF"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 text-xs items-end">
          <div className="lg:col-span-2">
            <label className="block font-medium mb-1">Judul Grafik</label>
            <input
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="Contoh: Omzet Penjualan Bulanan"
              className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent"
            />
          </div>
          <div>
            <label className="block font-medium mb-1">Sumber Data</label>
            <SearchableDropdown
              value={newSource}
              onChange={(val) => {
                const src = val as CustomChartSource;
                setNewSource(src);
                const firstMetric = SOURCES.find((s) => s.id === src)?.metrics[0]?.id || 'total';
                setNewMetric(firstMetric);
              }}
              options={SOURCES.map((s) => ({ value: s.id, label: s.label }))}
              placeholder="Sumber data..."
              searchPlaceholder="Cari sumber data..."
              ariaLabel="Sumber Data Grafik"
            />
          </div>
          <div>
            <label className="block font-medium mb-1">Metrik</label>
            <SearchableDropdown
              value={newMetric}
              onChange={(val) => setNewMetric(val)}
              options={activeSourceMeta.metrics.map((m) => ({ value: m.id, label: m.label }))}
              placeholder="Pilih metrik..."
              searchPlaceholder="Cari metrik..."
              ariaLabel="Metrik Grafik"
            />
          </div>
          <div>
            <label className="block font-medium mb-1">Tipe Grafik</label>
            <SearchableDropdown
              value={newType}
              onChange={(val) => setNewType(val as CustomChartType)}
              options={CHART_TYPES.map((t) => ({ value: t.id, label: t.label }))}
              placeholder="Tipe grafik..."
              searchPlaceholder="Cari tipe grafik..."
              ariaLabel="Tipe Grafik"
            />
          </div>
          <div>
            <label className="block font-medium mb-1">Kelompokkan (X)</label>
            <SearchableDropdown
              value={newGroup}
              onChange={(val) => setNewGroup(val as SavedChartConfig['groupBy'])}
              options={[
                { value: 'day', label: 'Harian' },
                { value: 'month', label: 'Bulanan' },
                { value: 'category', label: 'Kategori / Batch' },
                { value: 'location', label: 'Lokasi / Kumbung' },
                { value: 'product', label: 'Produk' },
                { value: 'customer', label: 'Pelanggan / Pekerja' },
              ]}
              placeholder="Kelompokkan (X)..."
              searchPlaceholder="Cari kelompok..."
              ariaLabel="Kelompokkan sumbu X"
            />
          </div>
          <div className="sm:col-span-2 lg:col-span-4">
            <label className="block font-medium mb-1">Filter Kategori / Lokasi / Produk (Opsional)</label>
            <input
              value={newFilter}
              onChange={(e) => setNewFilter(e.target.value)}
              placeholder="Kosongkan untuk menampilkan semua..."
              className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent"
            />
          </div>
          <div className="lg:col-span-2">
            <MotionButton
              type="button"
              onClick={handleAddChart}
              className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-4 rounded-lg bg-[#0C3B2E] text-white font-semibold"
            >
              <Plus className="w-4 h-4" />
              Tambah Grafik ke Kanvas
            </MotionButton>
          </div>
        </div>
      </PanelCard>

      {allCharts.length === 0 ? (
        <EmptyState
          title="Kanvas Grafik Kosong"
          description="Tambahkan grafik menggunakan panel konfigurasi di atas untuk memvisualisasikan data aktual tenant."
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {allCharts.map((cfg) => {
            const built = buildCustomChartSeries({
              source: cfg.source,
              groupBy: cfg.groupBy,
              metricKey: cfg.metricKey,
              secondaryMetricKey: cfg.secondaryMetricKey,
              categoryFilter: cfg.categoryFilter,
              period,
              transactions,
              sales,
              production,
              climate,
              payroll,
              baglogs,
            });
            const isSaved = savedCharts.some((s) => s.id === cfg.id);
            const hasRows =
              cfg.chartType === 'scatter'
                ? built.scatterPoints.length > 0
                : cfg.chartType === 'histogram'
                  ? built.histogramBins.length > 0
                  : cfg.chartType === 'heatmap'
                    ? built.heatmapCells.length > 0
                    : built.rows.length > 0;

            const fmtVal = (v: number) =>
              cfg.unit === 'IDR' ? formatIdr(v) : `${v.toLocaleString('id-ID', { maximumFractionDigits: 2 })} ${cfg.unit}`.trim();

            return (
              <PanelCard
                key={cfg.id}
                title={cfg.title}
                subtitle={`${cfg.source} · ${CHART_TYPES.find((t) => t.id === cfg.chartType)?.label || cfg.chartType} · ${period.startDate} → ${period.endDate}`}
                className={cfg.expanded ? 'lg:col-span-2' : ''}
                action={
                  <div className="flex flex-wrap items-center gap-1.5">
                    <div className="w-36">
                      <SearchableDropdown
                        size="sm"
                        value={cfg.chartType}
                        onChange={(val) => updateChartLocal(cfg.id, { chartType: val as CustomChartType })}
                        options={CHART_TYPES.map((t) => ({ value: t.id, label: t.label }))}
                        placeholder="Tipe grafik..."
                        searchPlaceholder="Cari tipe..."
                        ariaLabel={`Ubah tipe ${cfg.title}`}
                        menuMinWidth={170}
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => updateChartLocal(cfg.id, { expanded: !cfg.expanded })}
                      title={cfg.expanded ? 'Perkecil' : 'Perbesar'}
                      className="p-2 rounded-full border border-[#D4DFD7] dark:border-[#244435] hover:bg-[#EFF3F0] dark:hover:bg-[#152B21]"
                    >
                      {cfg.expanded ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        void downloadContainerSvgAsPng(
                          chartRefs.current[cfg.id],
                          `FARMO_${cfg.title.replace(/\s+/g, '_')}`,
                          `${tenantName} — ${cfg.title}`,
                        ).catch((err) => onNotify(err instanceof Error ? err.message : 'Gagal unduh PNG', 'error'));
                      }}
                      title="Download PNG"
                      className="p-1.5 rounded-md border border-[#D4DFD7] dark:border-[#244435] hover:bg-[#EFF3F0] dark:hover:bg-[#152B21]"
                    >
                      <ImageIcon className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void exportChartExcel(cfg, built.rows)}
                      title="Ekspor Excel"
                      className="p-1.5 rounded-md border border-[#D4DFD7] dark:border-[#244435] hover:bg-[#EFF3F0] dark:hover:bg-[#152B21]"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5 text-[#6D9773]" />
                    </button>
                    <button
                      type="button"
                      onClick={() => exportChartPdf(cfg, built.rows)}
                      title="Ekspor PDF"
                      className="p-1.5 rounded-md border border-[#D4DFD7] dark:border-[#244435] hover:bg-[#EFF3F0] dark:hover:bg-[#152B21]"
                    >
                      <FileText className="w-3.5 h-3.5 text-[#BB8A52]" />
                    </button>
                    {!isSaved && canEdit && (
                      <button
                        type="button"
                        disabled={savingId === cfg.id}
                        onClick={() => void handleSaveToFirestore(cfg)}
                        title="Simpan preset ke Firestore"
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-[#0C3B2E] text-white text-[11px] font-semibold"
                      >
                        <Save className="w-3 h-3" />
                        Simpan
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleRemoveChart(cfg)}
                      title="Hapus Grafik"
                      className="p-1.5 rounded-md border border-[#D4DFD7] dark:border-[#244435] text-red-700 hover:bg-red-50 dark:hover:bg-red-950/30"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                }
              >
                {!hasRows ? (
                  <div className="h-56 flex items-center justify-center text-xs text-[#5B6D62] border border-dashed border-[#D4DFD7] dark:border-[#244435] rounded-lg">
                    Data pada sumber dan periode ini belum mencukupi untuk menampilkan grafik.
                  </div>
                ) : (
                  <div
                    ref={(el) => {
                      chartRefs.current[cfg.id] = el;
                    }}
                    className={cfg.expanded ? 'h-80' : 'h-64'}
                  >
                    {cfg.chartType === 'heatmap' ? (
                      <HeatmapSvgChart cells={built.heatmapCells} unit={cfg.unit} />
                    ) : (
                      <ResponsiveContainer width="100%" height="100%">
                        {cfg.chartType === 'line' ? (
                          <LineChart data={built.rows}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#E2E8E3" />
                            <XAxis dataKey="label" tick={{ fontSize: 10 }} />
                            <YAxis tick={{ fontSize: 10 }} />
                            <Tooltip formatter={(v) => fmtVal(Number(v ?? 0))} />
                            <Legend wrapperStyle={{ fontSize: 11 }} />
                            <Line type="monotone" dataKey="value" name={cfg.metricKey} stroke="#0C3B2E" strokeWidth={2.2} />
                          </LineChart>
                        ) : cfg.chartType === 'area' ? (
                          <AreaChart data={built.rows}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#E2E8E3" />
                            <XAxis dataKey="label" tick={{ fontSize: 10 }} />
                            <YAxis tick={{ fontSize: 10 }} />
                            <Tooltip formatter={(v) => fmtVal(Number(v ?? 0))} />
                            <Area type="monotone" dataKey="value" name={cfg.metricKey} stroke="#0C3B2E" fill="#6D9773" fillOpacity={0.28} />
                          </AreaChart>
                        ) : cfg.chartType === 'stacked_bar' ? (
                          <BarChart data={built.rows}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#E2E8E3" />
                            <XAxis dataKey="label" tick={{ fontSize: 10 }} />
                            <YAxis tick={{ fontSize: 10 }} />
                            <Tooltip formatter={(v) => fmtVal(Number(v ?? 0))} />
                            <Legend wrapperStyle={{ fontSize: 11 }} />
                            <Bar dataKey="value" name="Primer" stackId="a" fill="#0C3B2E" />
                            <Bar dataKey="secondaryValue" name="Sekunder" stackId="a" fill="#BB8A52" />
                          </BarChart>
                        ) : cfg.chartType === 'combo' ? (
                          <ComposedChart data={built.rows}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#E2E8E3" />
                            <XAxis dataKey="label" tick={{ fontSize: 10 }} />
                            <YAxis tick={{ fontSize: 10 }} />
                            <Tooltip formatter={(v) => fmtVal(Number(v ?? 0))} />
                            <Legend wrapperStyle={{ fontSize: 11 }} />
                            <Bar dataKey="value" name={cfg.metricKey} fill="#0C3B2E" radius={[4, 4, 0, 0]} />
                            <Line type="monotone" dataKey="secondaryValue" name={cfg.secondaryMetricKey || 'Pembanding'} stroke="#BB8A52" strokeWidth={2.2} />
                          </ComposedChart>
                        ) : cfg.chartType === 'pie' || cfg.chartType === 'donut' ? (
                          <PieChart>
                            <Tooltip formatter={(v) => fmtVal(Number(v ?? 0))} />
                            <Legend wrapperStyle={{ fontSize: 11 }} />
                            <Pie
                              data={built.rows.slice(0, 8)}
                              dataKey="value"
                              nameKey="label"
                              innerRadius={cfg.chartType === 'donut' ? 52 : 0}
                              outerRadius={88}
                              paddingAngle={2}
                            >
                              {built.rows.slice(0, 8).map((_, idx) => (
                                <Cell key={idx} fill={PALETTE[idx % PALETTE.length]} />
                              ))}
                            </Pie>
                          </PieChart>
                        ) : cfg.chartType === 'scatter' ? (
                          <ScatterChart>
                            <CartesianGrid strokeDasharray="3 3" stroke="#E2E8E3" />
                            <XAxis type="number" dataKey="x" name="X" tick={{ fontSize: 10 }} />
                            <YAxis type="number" dataKey="y" name="Y" tick={{ fontSize: 10 }} />
                            <ZAxis range={[50, 120]} />
                            <Tooltip cursor={{ strokeDasharray: '3 3' }} />
                            <Scatter name={cfg.title} data={built.scatterPoints} fill="#0C3B2E" />
                          </ScatterChart>
                        ) : cfg.chartType === 'histogram' ? (
                          <BarChart data={built.histogramBins}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#E2E8E3" />
                            <XAxis dataKey="bucket" tick={{ fontSize: 10 }} />
                            <YAxis tick={{ fontSize: 10 }} />
                            <Tooltip />
                            <Bar dataKey="count" name="Frekuensi" fill="#6D9773" radius={[4, 4, 0, 0]} />
                          </BarChart>
                        ) : (
                          <BarChart data={built.rows}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#E2E8E3" />
                            <XAxis dataKey="label" tick={{ fontSize: 10 }} />
                            <YAxis tick={{ fontSize: 10 }} />
                            <Tooltip formatter={(v) => fmtVal(Number(v ?? 0))} />
                            <Bar dataKey="value" name={cfg.metricKey} fill="#0C3B2E" radius={[4, 4, 0, 0]} />
                          </BarChart>
                        )}
                      </ResponsiveContainer>
                    )}
                  </div>
                )}
              </PanelCard>
            );
          })}
        </div>
      )}
    </div>
  );
}

function HeatmapSvgChart({
  cells,
  unit,
}: {
  cells: Array<{ rowLabel: string; colLabel: string; value: number }>;
  unit: string;
}) {
  const rows = Array.from(new Set(cells.map((c) => c.rowLabel))).slice(0, 8);
  const cols = Array.from(new Set(cells.map((c) => c.colLabel))).sort().slice(-10);
  const maxVal = Math.max(1, ...cells.map((c) => Math.abs(c.value)));
  const cellMap = new Map(cells.map((c) => [`${c.rowLabel}||${c.colLabel}`, c.value]));

  const svgW = Math.max(480, 140 + cols.length * 64);
  const svgH = Math.max(180, 44 + rows.length * 32);

  return (
    <div className="w-full h-full overflow-auto farmo-momentum-scroll">
      <svg width={svgW} height={svgH} className="text-[10px]">
        {cols.map((col, ci) => (
          <text
            key={col}
            x={140 + ci * 64 + 30}
            y={18}
            textAnchor="middle"
            fill="#5B6D62"
            fontSize="10"
          >
            {col.slice(-5)}
          </text>
        ))}
        {rows.map((row, ri) => (
          <g key={row} transform={`translate(0, ${28 + ri * 32})`}>
            <text x={4} y={18} fill="#111C17" fontSize="10.5" fontWeight="600">
              {row.slice(0, 18)}
            </text>
            {cols.map((col, ci) => {
              const v = cellMap.get(`${row}||${col}`) ?? 0;
              const ratio = Math.min(1, Math.abs(v) / maxVal);
              const opacity = v === 0 ? 0.08 : 0.2 + ratio * 0.8;
              return (
                <g key={col} transform={`translate(${140 + ci * 64}, 0)`}>
                  <rect
                    width={58}
                    height={26}
                    rx={5}
                    fill="#0C3B2E"
                    fillOpacity={opacity}
                  >
                    <title>{`${row} (${col}): ${v.toLocaleString('id-ID')} ${unit}`}</title>
                  </rect>
                  <text
                    x={29}
                    y={16}
                    textAnchor="middle"
                    fill={opacity > 0.55 ? '#FFFFFF' : '#0C3B2E'}
                    fontSize="9.5"
                    fontFamily="monospace"
                  >
                    {v === 0 ? '-' : v >= 1000 ? `${Math.round(v / 1000)}k` : Math.round(v)}
                  </text>
                </g>
              );
            })}
          </g>
        ))}
      </svg>
    </div>
  );
}
