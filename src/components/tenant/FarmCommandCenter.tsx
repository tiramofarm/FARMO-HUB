import React, { useMemo } from 'react';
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
import { AlertTriangle, ArrowUpRight, FileSpreadsheet, FileText } from 'lucide-react';
import { computeProductionForecast, type FinancialSummary } from '../../lib/financialEngine';
import { formatIdr, formatKg, formatPct } from '../../lib/formatters';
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

interface FarmCommandCenterProps {
  tenant: Tenant;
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

export function FarmCommandCenter({
  tenant,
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
  const forecast = useMemo(
    () => computeProductionForecast({ baglogs, production, climate }),
    [baglogs, production, climate]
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
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onExportExcel}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-[#D4DFD7] dark:border-[#244435] hover:bg-[#EFF3F0] dark:hover:bg-[#152B21] whitespace-nowrap"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-[#6D9773]" />
            Ekspor 17-Sheet Excel
          </button>
          <button
            type="button"
            onClick={onExportPdf}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#0C3B2E] text-white hover:bg-[#145240] whitespace-nowrap"
          >
            <FileText className="w-3.5 h-3.5" />
            Cetak Laporan PDF
          </button>
        </div>
      </div>

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiMetric
          label="Omzet Penjualan"
          value={formatIdr(summary.salesRevenue)}
          meta={`Konsinyasi terpisah: ${formatIdr(summary.consignmentValue)}`}
          tone="positive"
        />
        <KpiMetric
          label="Pengeluaran OPEX"
          value={formatIdr(summary.totalOpex)}
          meta={summary.budgetTotal > 0 ? `Serapan anggaran: ${formatPct(budgetPct)}` : `CAPEX: ${formatIdr(summary.totalCapexSpent)}`}
          tone={budgetPct > 100 ? 'danger' : 'neutral'}
        />
        <KpiMetric
          label="Laba Bersih Operasional"
          value={formatIdr(summary.netProfit)}
          meta={`Laba Kotor: ${formatIdr(summary.grossProfit)}`}
          tone={summary.netProfit >= 0 ? 'positive' : 'danger'}
        />
        <KpiMetric
          label="Saldo Kas"
          value={formatIdr(summary.cashBalance)}
          meta={`Piutang: ${formatIdr(summary.receivables)} · Utang: ${formatIdr(summary.payables)}`}
          tone={summary.cashBalance >= 0 ? 'positive' : 'warning'}
        />
      </div>

      {/* Secondary Smart Farm & Financial Intelligence Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiMetric
          label="Total Panen"
          value={formatKg(summary.totalHarvestKg)}
          meta={`Layak jual: ${formatKg(summary.sellableHarvestKg)}`}
        />
        <KpiMetric
          label="Baglog Produktif"
          value={summary.activeBaglogCount.toLocaleString('id-ID')}
          meta={`Produktivitas: ${summary.productivityKgPerBaglog.toFixed(2)} kg/baglog`}
        />
        <KpiMetric
          label="Cost per KG"
          value={formatIdr(summary.costPerKg)}
          meta={`Harga rata-rata: ${formatIdr(summary.avgSellingPricePerKg)}/kg`}
        />
        <KpiMetric
          label="Break Even Point (BEP)"
          value={formatKg(summary.bepKg)}
          meta={`BEP Omzet: ${formatIdr(summary.bepRupiah)}`}
          tone="warning"
        />
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <PanelCard title="Arus Omzet vs OPEX Harian" subtitle="14 hari pencatatan terakhir">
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

        <PanelCard title="Tren Produksi Panen (kg)" subtitle="Berdasarkan catatan kumbung aktual">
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
      </div>

      {/* Smart Insight & Operational Alerts */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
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

        <PanelCard
          title="Peringatan Iklim & Stok Minimum"
          subtitle="Deteksi dini operasional kumbung & gudang"
          className="lg:col-span-2"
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
      </div>
    </div>
  );
}
