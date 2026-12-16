import React, { useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { createTenantDoc } from '../../services/tenantDataService';
import {
  computeCashFlowForecast,
  computeFinancialHealth,
  type FinancialSummary,
} from '../../lib/financialEngine';
import { formatIdr, formatKg, formatPct } from '../../lib/formatters';
import type { SimulationScenario, TenantRole } from '../../types/farmo';
import { KpiMetric, PanelCard } from '../ui/Primitives';

interface Props {
  tenantId: string;
  uid: string;
  role: TenantRole;
  summary: FinancialSummary;
  simulations: SimulationScenario[];
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

export function BusinessIntelligenceView({
  tenantId,
  uid,
  role,
  summary,
  simulations,
  onRefresh,
  onNotify,
}: Props) {
  const cashForecast = useMemo(() => computeCashFlowForecast(summary), [summary]);
  const health = useMemo(() => computeFinancialHealth(summary), [summary]);

  // Simulation Engine state (strictly isolated from actual data!)
  const [simName, setSimName] = useState('Skenario Siklus Berikutnya');
  const [simType, setSimType] = useState<SimulationScenario['scenarioType']>('normal');
  const [simBaglogs, setSimBaglogs] = useState('5000');
  const [simProdPerBaglog, setSimProdPerBaglog] = useState('0.4');
  const [simPrice, setSimPrice] = useState('16000');
  const [simOpex, setSimOpex] = useState('12000000');
  const [simCapex, setSimCapex] = useState('3000000');
  const [simLabor, setSimLabor] = useState('6000000');
  const [simRetained, setSimRetained] = useState('20');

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

  const simOutputs = useMemo(() => {
    const baglogs = Math.max(1, Number(simBaglogs || 0));
    const yieldKg = baglogs * Number(simProdPerBaglog || 0);
    const price = Number(simPrice || 0);
    const revenue = yieldKg * price;
    const totalCost = Number(simOpex || 0) + Number(simLabor || 0) + Number(simCapex || 0);
    const netProfit = revenue - totalCost;
    const costPerKg = yieldKg > 0 ? totalCost / yieldKg : 0;
    const bepKg = price > 0 ? totalCost / price : 0;
    const roiPct = totalCost > 0 ? (netProfit / totalCost) * 100 : 0;
    return { yieldKg, revenue, totalCost, netProfit, costPerKg, bepKg, roiPct };
  }, [simBaglogs, simProdPerBaglog, simPrice, simOpex, simCapex, simLabor]);

  const handleSaveSimulation = async (e: React.FormEvent) => {
    e.preventDefault();
    await createTenantDoc(tenantId, 'simulations', uid, 'sim', {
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
    });
    onNotify('Simulasi tersimpan terpisah dari data aktual.');
    await onRefresh();
  };

  return (
    <div className="space-y-6">
      {/* Financial Intelligence: Cost per KG, BEP, Health Score */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiMetric label="Cost per KG (Aktual)" value={formatIdr(summary.costPerKg)} meta="Tanpa double counting" />
        <KpiMetric label="BEP Volume" value={formatKg(summary.bepKg)} meta={`BEP Omzet: ${formatIdr(summary.bepRupiah)}`} />
        <KpiMetric label="Margin of Safety" value={formatPct(summary.marginOfSafetyPct)} meta={`CM: ${formatIdr(summary.contributionMarginPerKg)}/kg`} />
        <KpiMetric
          label="Financial Health Score"
          value={health.sufficientData && health.score !== null ? `${health.score} / 100` : 'Data Belum Cukup'}
          meta={health.sufficientData ? 'Dihitung dari rasio aktual' : health.missingReasons[0]}
          tone={health.sufficientData ? 'positive' : 'warning'}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Cash Flow Forecast 7, 30, 60, 90 Days */}
        <PanelCard title="Prediksi Cash Flow (7 / 30 / 60 / 90 Hari)" subtitle="Memperhitungkan kas, piutang, utang, OPEX & upah (Label: ESTIMASI)">
          <div className="h-56 mb-4">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={cashForecast.map((c) => ({ name: `${c.horizonDays} Hr`, kas: Math.round(c.projectedCashEnd) }))}>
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
        <PanelCard title="Indikator Kesehatan Keuangan & Rumus" subtitle="Tidak pernah memberikan skor palsu jika data kurang">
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
      <PanelCard title="Simulation Engine (Terpisah dari Data Aktual)" subtitle="Uji skenario Optimistis, Normal, Pesimistis, atau Custom sebelum mengambil keputusan">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <form onSubmit={handleSaveSimulation} className="space-y-3 text-xs">
            <div className="flex items-center gap-1 p-1 bg-[#E9EFEA] dark:bg-[#12261D] rounded-lg">
              {(['optimistic', 'normal', 'pessimistic', 'custom'] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => applyPreset(p)}
                  className={`flex-1 py-1.5 rounded-md font-medium capitalize ${
                    simType === p ? 'bg-white dark:bg-[#0D1E17] text-[#0C3B2E] dark:text-[#EAF3ED] shadow-sm' : 'text-[#5B6D62]'
                  }`}
                >
                  {p === 'optimistic' ? 'Optimistis' : p === 'pessimistic' ? 'Pesimistis' : p === 'normal' ? 'Normal' : 'Custom'}
                </button>
              ))}
            </div>
            <input value={simName} onChange={(e) => setSimName(e.target.value)} placeholder="Nama Skenario" className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-medium mb-1">Jumlah Baglog</label>
                <input type="number" value={simBaglogs} onChange={(e) => { setSimType('custom'); setSimBaglogs(e.target.value); }} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
              </div>
              <div>
                <label className="block font-medium mb-1">Produktivitas (kg/baglog)</label>
                <input type="number" step="0.01" value={simProdPerBaglog} onChange={(e) => { setSimType('custom'); setSimProdPerBaglog(e.target.value); }} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
              </div>
              <div>
                <label className="block font-medium mb-1">Harga Jual / kg (IDR)</label>
                <input type="number" value={simPrice} onChange={(e) => { setSimType('custom'); setSimPrice(e.target.value); }} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
              </div>
              <div>
                <label className="block font-medium mb-1">OPEX Siklus (IDR)</label>
                <input type="number" value={simOpex} onChange={(e) => { setSimType('custom'); setSimOpex(e.target.value); }} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
              </div>
              <div>
                <label className="block font-medium mb-1">Tenaga Kerja (IDR)</label>
                <input type="number" value={simLabor} onChange={(e) => { setSimType('custom'); setSimLabor(e.target.value); }} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
              </div>
              <div>
                <label className="block font-medium mb-1">Alokasi CAPEX (IDR)</label>
                <input type="number" value={simCapex} onChange={(e) => { setSimType('custom'); setSimCapex(e.target.value); }} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
              </div>
            </div>
            <button type="submit" disabled={role === 'investor'} className="w-full py-2.5 rounded-lg bg-[#0C3B2E] text-white font-semibold disabled:opacity-50">
              Simpan Skenario Simulasi
            </button>
          </form>

          <div className="space-y-4">
            <div className="p-4 rounded-xl bg-[#F6F8F6] dark:bg-[#11241C] space-y-2 text-xs font-mono">
              <div className="font-sans font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">Hasil Proyeksi Simulasi (Non-Aktual)</div>
              <div className="flex justify-between"><span>Estimasi Panen:</span><span>{formatKg(simOutputs.yieldKg)}</span></div>
              <div className="flex justify-between"><span>Proyeksi Omzet:</span><span>{formatIdr(simOutputs.revenue)}</span></div>
              <div className="flex justify-between"><span>Total Biaya + CAPEX:</span><span>{formatIdr(simOutputs.totalCost)}</span></div>
              <div className="flex justify-between"><span>Proyeksi Cost / KG:</span><span>{formatIdr(simOutputs.costPerKg)}</span></div>
              <div className="flex justify-between"><span>Proyeksi BEP:</span><span>{formatKg(simOutputs.bepKg)}</span></div>
              <div className="flex justify-between font-bold text-[#0C3B2E] dark:text-[#86C390] pt-1 border-t border-[#D4DFD7] dark:border-[#244435]">
                <span>Proyeksi Laba Bersih (ROI {formatPct(simOutputs.roiPct)}):</span>
                <span>{formatIdr(simOutputs.netProfit)}</span>
              </div>
            </div>

            {simulations.length > 0 && (
              <div className="divide-y divide-[#EBF0EC] dark:divide-[#183025] text-xs">
                {simulations.slice(0, 5).map((s) => (
                  <div key={s.id} className="py-2 flex justify-between">
                    <span>{s.name} ({s.scenarioType})</span>
                    <span className="font-mono">{formatIdr(s.projectedNetProfit)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </PanelCard>
    </div>
  );
}
