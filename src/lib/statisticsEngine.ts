import type {
  AssetRecord,
  BaglogBatch,
  ClimateRecord,
  ClimateTargetConfig,
  CustomChartSource,
  InvestorRecord,
  PayrollRecord,
  ProductionRecord,
  SaleRecord,
  TransactionRecord,
} from '../types/farmo';
import { inferTransactionKind, isTransactionPosted } from './accountingConfig';
import { isDateInRange, type ResolvedPeriodRange } from './periodFilterEngine';

// ---------------------------------------------------------------------------
// 1. Descriptive Statistics Math Helpers (Pure Real Data)
// ---------------------------------------------------------------------------

export interface DescriptiveStatBlock {
  key: string;
  label: string;
  unit: 'IDR' | 'KG' | '°C' | '% RH' | 'Unit';
  count: number;
  insufficient: boolean;
  insufficientReason?: string;
  total: number;
  mean: number;
  median: number;
  min: number;
  max: number;
  range: number;
  stdDev: number;
  prevTotal: number;
  pctChange: number | null;
  histogram: Array<{ bucket: string; count: number }>;
}

export function computeDescriptiveBlock(params: {
  key: string;
  label: string;
  unit: DescriptiveStatBlock['unit'];
  values: number[];
  prevValues: number[];
}): DescriptiveStatBlock {
  const { key, label, unit, values, prevValues } = params;
  const clean = values.filter((v) => Number.isFinite(v));
  const count = clean.length;
  const prevTotal = prevValues.reduce((s, v) => s + (Number.isFinite(v) ? v : 0), 0);

  if (count === 0) {
    return {
      key,
      label,
      unit,
      count: 0,
      insufficient: true,
      insufficientReason: 'Belum ada data tercatat pada periode ini.',
      total: 0,
      mean: 0,
      median: 0,
      min: 0,
      max: 0,
      range: 0,
      stdDev: 0,
      prevTotal,
      pctChange: null,
      histogram: [],
    };
  }

  const sorted = [...clean].sort((a, b) => a - b);
  const total = clean.reduce((s, v) => s + v, 0);
  const mean = total / count;
  const mid = Math.floor(count / 2);
  const median = count % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
  const min = sorted[0];
  const max = sorted[count - 1];
  const range = max - min;

  // Sample standard deviation when N >= 2, else 0
  const variance =
    count >= 2
      ? clean.reduce((acc, v) => acc + Math.pow(v - mean, 2), 0) / (count - 1)
      : 0;
  const stdDev = Math.sqrt(variance);
  const pctChange = prevTotal !== 0 ? ((total - prevTotal) / Math.abs(prevTotal)) * 100 : null;

  // 5-bin histogram when range > 0 and count >= 2
  const histogram: Array<{ bucket: string; count: number }> = [];
  if (count >= 2 && range > 0) {
    const bins = 5;
    const step = range / bins;
    for (let i = 0; i < bins; i += 1) {
      const lo = min + i * step;
      const hi = i === bins - 1 ? max + 0.0001 : min + (i + 1) * step;
      const c = clean.filter((v) => v >= lo && v < hi).length;
      histogram.push({
        bucket: `${Math.round(lo).toLocaleString('id-ID')}–${Math.round(min + (i + 1) * step).toLocaleString('id-ID')}`,
        count: c,
      });
    }
  } else if (count > 0) {
    histogram.push({ bucket: `${Math.round(min).toLocaleString('id-ID')}`, count });
  }

  return {
    key,
    label,
    unit,
    count,
    insufficient: count < 2,
    insufficientReason: count < 2 ? 'Data < 2 observasi (simpangan baku belum dapat dihitung).' : undefined,
    total,
    mean,
    median,
    min,
    max,
    range,
    stdDev,
    prevTotal,
    pctChange,
    histogram,
  };
}

// ---------------------------------------------------------------------------
// 2. Sales Analytics
// ---------------------------------------------------------------------------

export function computeSalesAnalytics(params: {
  period: ResolvedPeriodRange;
  sales: SaleRecord[];
  transactions: TransactionRecord[];
  productFilter?: string;
  customerFilter?: string;
  channelFilter?: string;
}) {
  const { period, sales, transactions, productFilter = '', customerFilter = '', channelFilter = 'all' } = params;
  const inPeriodSales = sales.filter((s) => isDateInRange(s.date, period.startDate, period.endDate));
  const prevSales = sales.filter((s) => isDateInRange(s.date, period.prevStartDate, period.prevEndDate));

  const filtered = inPeriodSales.filter((s) => {
    if (productFilter && !s.product.toLowerCase().includes(productFilter.toLowerCase())) return false;
    if (customerFilter && !s.customerName.toLowerCase().includes(customerFilter.toLowerCase())) return false;
    if (channelFilter !== 'all' && s.channel !== channelFilter) return false;
    return true;
  });

  const actualSales = filtered.filter((s) => s.channel === 'tiramo_revenue' && s.paymentStatus !== 'returned');
  const returnedSales = filtered.filter((s) => s.paymentStatus === 'returned');
  const consignmentSales = filtered.filter((s) => s.channel === 'consignment' && s.paymentStatus !== 'returned');
  const freeSales = filtered.filter((s) => s.channel === 'free_non_revenue');
  const receivableSales = actualSales.filter((s) => s.paymentStatus === 'receivable');
  const paidSales = actualSales.filter((s) => s.paymentStatus === 'paid');

  // Also include multi-item posted 'sale' transactions not migrated from sales
  const saleTx = transactions.filter(
    (t) =>
      isTransactionPosted(t) &&
      inferTransactionKind(t) === 'sale' &&
      isDateInRange(t.date, period.startDate, period.endDate) &&
      !t.migratedFromLegacy,
  );
  const txSaleValue = saleTx.reduce((s, t) => s + Number(t.amount || 0), 0);
  const txReceivableValue = saleTx.reduce((s, t) => s + Number(t.remainingAmount || 0), 0);

  const totalRevenue = actualSales.reduce((s, x) => s + Number(x.total || 0), 0) + txSaleValue;
  const totalVolumeKg = actualSales.reduce((s, x) => s + Number(x.qtyKg || 0), 0);
  const totalTxCount = actualSales.length + saleTx.length;
  const avgPerTx = totalTxCount > 0 ? totalRevenue / totalTxCount : 0;
  const totalReceivables = receivableSales.reduce((s, x) => s + Number(x.total || 0), 0) + txReceivableValue;

  const prevActualRev = prevSales
    .filter((s) => s.channel === 'tiramo_revenue' && s.paymentStatus !== 'returned')
    .reduce((s, x) => s + Number(x.total || 0), 0);

  const byProductMap = new Map<string, { name: string; revenue: number; volumeKg: number; count: number }>();
  for (const s of actualSales) {
    const cur = byProductMap.get(s.product) || { name: s.product, revenue: 0, volumeKg: 0, count: 0 };
    cur.revenue += Number(s.total || 0);
    cur.volumeKg += Number(s.qtyKg || 0);
    cur.count += 1;
    byProductMap.set(s.product, cur);
  }
  const byProduct = Array.from(byProductMap.values()).sort((a, b) => b.revenue - a.revenue);

  const byCustomerMap = new Map<string, { name: string; revenue: number; volumeKg: number; count: number }>();
  for (const s of actualSales) {
    const cur = byCustomerMap.get(s.customerName) || { name: s.customerName, revenue: 0, volumeKg: 0, count: 0 };
    cur.revenue += Number(s.total || 0);
    cur.volumeKg += Number(s.qtyKg || 0);
    cur.count += 1;
    byCustomerMap.set(s.customerName, cur);
  }
  const byCustomer = Array.from(byCustomerMap.values()).sort((a, b) => b.revenue - a.revenue);

  const dailyTrendMap = new Map<string, { date: string; revenue: number; volumeKg: number }>();
  for (const s of actualSales) {
    const cur = dailyTrendMap.get(s.date) || { date: s.date, revenue: 0, volumeKg: 0 };
    cur.revenue += Number(s.total || 0);
    cur.volumeKg += Number(s.qtyKg || 0);
    dailyTrendMap.set(s.date, cur);
  }
  const dailyTrend = Array.from(dailyTrendMap.values()).sort((a, b) => a.date.localeCompare(b.date));

  const statusBreakdown = [
    { name: 'Lunas', value: paidSales.reduce((s, x) => s + Number(x.total || 0), 0) },
    { name: 'Piutang', value: totalReceivables },
    { name: 'Konsinyasi', value: consignmentSales.reduce((s, x) => s + Number(x.total || 0), 0) },
    { name: 'Retur', value: returnedSales.reduce((s, x) => s + Number(x.total || 0), 0) },
    { name: 'Non-Omzet/Gratis', value: freeSales.reduce((s, x) => s + Number(x.total || 0), 0) },
  ].filter((x) => x.value > 0);

  return {
    totalRevenue,
    prevRevenue: prevActualRev,
    revenueDeltaPct: prevActualRev !== 0 ? ((totalRevenue - prevActualRev) / prevActualRev) * 100 : null,
    totalVolumeKg,
    totalTxCount,
    avgPerTx,
    totalReceivables,
    consignmentTotal: consignmentSales.reduce((s, x) => s + Number(x.total || 0), 0),
    returnedTotal: returnedSales.reduce((s, x) => s + Number(x.total || 0), 0),
    freeCount: freeSales.length,
    highestProduct: byProduct[0] || null,
    lowestProduct: byProduct.length > 0 ? byProduct[byProduct.length - 1] : null,
    byProduct,
    byCustomer,
    dailyTrend,
    statusBreakdown,
  };
}

// ---------------------------------------------------------------------------
// 3. Monthly Trends (MoM & YoY)
// ---------------------------------------------------------------------------

export interface MonthlyTrendRow {
  month: string; // YYYY-MM
  revenue: number;
  expenses: number;
  capex: number;
  opex: number;
  payroll: number;
  netProfit: number;
  harvestKg: number;
  salesKg: number;
  momRevenuePct: number | null;
  yoyRevenuePct: number | null;
  momHarvestPct: number | null;
}

export function computeMonthlyTrends(params: {
  transactions: TransactionRecord[];
  sales: SaleRecord[];
  production: ProductionRecord[];
  payroll: PayrollRecord[];
  assets: AssetRecord[];
}): MonthlyTrendRow[] {
  const { transactions, sales, production, payroll, assets } = params;
  const map = new Map<string, MonthlyTrendRow>();

  const ensure = (ym: string) => {
    if (!/^\d{4}-\d{2}$/.test(ym)) return null;
    if (!map.has(ym)) {
      map.set(ym, {
        month: ym,
        revenue: 0,
        expenses: 0,
        capex: 0,
        opex: 0,
        payroll: 0,
        netProfit: 0,
        harvestKg: 0,
        salesKg: 0,
        momRevenuePct: null,
        yoyRevenuePct: null,
        momHarvestPct: null,
      });
    }
    return map.get(ym)!;
  };

  for (const s of sales) {
    if (s.channel !== 'tiramo_revenue' || s.paymentStatus === 'returned') continue;
    const row = ensure(s.date.slice(0, 7));
    if (!row) continue;
    row.revenue += Number(s.total || 0);
    row.salesKg += Number(s.qtyKg || 0);
  }

  for (const t of transactions) {
    if (!isTransactionPosted(t)) continue;
    const row = ensure(t.date.slice(0, 7));
    if (!row) continue;
    const k = inferTransactionKind(t);
    const amt = Number(t.amount || 0);
    if ((k === 'income' || k === 'sale') && !t.migratedFromLegacy) {
      if (t.category !== 'Penjualan Jamur' || k === 'sale') row.revenue += amt;
    } else if (k === 'expense' || k === 'purchase') {
      row.expenses += amt;
      const cat = (t.category || '').toLowerCase();
      if (cat.includes('capex') || cat.includes('aset')) row.capex += amt;
      else row.opex += amt;
    }
  }

  for (const a of assets) {
    const row = ensure((a.acquisitionDate || '').slice(0, 7));
    if (!row) continue;
    // Keep asset additions visible if not double-booked in capex tx
    if (row.capex === 0) row.capex += Number(a.acquisitionCost || 0);
  }

  for (const p of production) {
    const row = ensure(p.date.slice(0, 7));
    if (!row) continue;
    row.harvestKg += Number(p.harvestKg || 0);
  }

  for (const pay of payroll) {
    const row = ensure(pay.date.slice(0, 7));
    if (!row) continue;
    row.payroll += Number(pay.netPay || 0);
  }

  const rows = Array.from(map.values()).sort((a, b) => a.month.localeCompare(b.month));
  const byMonth = new Map(rows.map((r) => [r.month, r]));

  for (let i = 0; i < rows.length; i += 1) {
    const r = rows[i];
    r.netProfit = r.revenue - r.opex - r.payroll;
    if (i > 0) {
      const prev = rows[i - 1];
      r.momRevenuePct = prev.revenue !== 0 ? ((r.revenue - prev.revenue) / prev.revenue) * 100 : null;
      r.momHarvestPct = prev.harvestKg !== 0 ? ((r.harvestKg - prev.harvestKg) / prev.harvestKg) * 100 : null;
    }
    const [y, m] = r.month.split('-').map(Number);
    const yoyKey = `${y - 1}-${String(m).padStart(2, '0')}`;
    const yoy = byMonth.get(yoyKey);
    if (yoy && yoy.revenue !== 0) {
      r.yoyRevenuePct = ((r.revenue - yoy.revenue) / yoy.revenue) * 100;
    }
  }

  return rows;
}

// ---------------------------------------------------------------------------
// 4. Production Analytics
// ---------------------------------------------------------------------------

export function computeProductionAnalytics(params: {
  period: ResolvedPeriodRange;
  production: ProductionRecord[];
  baglogs: BaglogBatch[];
  payroll: PayrollRecord[];
}) {
  const { period, production, baglogs, payroll } = params;
  const winProd = production.filter((p) => isDateInRange(p.date, period.startDate, period.endDate));
  const winPayroll = payroll.filter((p) => isDateInRange(p.date, period.startDate, period.endDate));

  const totalBaglogs = baglogs.reduce((s, b) => s + Number(b.quantity || 0), 0);
  const failedBaglogs = baglogs.reduce((s, b) => s + Number(b.failedCount || 0) + Number(b.culledCount || 0), 0);
  const activeBaglogs = baglogs
    .filter((b) => b.status === 'productive')
    .reduce((s, b) => s + Math.max(0, b.quantity - b.failedCount - b.culledCount), 0);
  const nonProductiveBaglogs = Math.max(0, totalBaglogs - activeBaglogs);

  const totalHarvestKg = winProd.reduce((s, p) => s + Number(p.harvestKg || 0), 0);
  const gradeAKg = winProd.reduce((s, p) => s + Number(p.gradeAKg || 0), 0);
  const gradeBKg = winProd.reduce((s, p) => s + Number(p.gradeBKg || 0), 0);
  const gradeCKg = winProd.reduce((s, p) => s + Number(p.gradeCKg || 0), 0);
  const damagedKg = winProd.reduce((s, p) => s + Number(p.damagedKg || 0), 0);
  const unsellableKg = winProd.reduce((s, p) => s + Number(p.unsellableKg || 0), 0);
  const sellableKg = gradeAKg + gradeBKg + gradeCKg;
  const targetTotalKg = winProd.reduce((s, p) => s + Number(p.targetKg || 0), 0);

  const avgHarvestPerRecord = winProd.length > 0 ? totalHarvestKg / winProd.length : 0;
  const yieldPerBaglog = totalBaglogs > 0 ? totalHarvestKg / totalBaglogs : 0;
  const cycleCount = Math.max(1, baglogs.length);
  const yieldPerCycle = baglogs.length > 0 ? totalHarvestKg / cycleCount : 0;

  const kumbungMap = new Map<string, { kumbung: string; harvestKg: number; sellableKg: number; targetKg: number; records: number }>();
  for (const p of winProd) {
    const k = p.kumbung || 'Kumbung 1';
    const cur = kumbungMap.get(k) || { kumbung: k, harvestKg: 0, sellableKg: 0, targetKg: 0, records: 0 };
    cur.harvestKg += Number(p.harvestKg || 0);
    cur.sellableKg += Number(p.gradeAKg || 0) + Number(p.gradeBKg || 0) + Number(p.gradeCKg || 0);
    cur.targetKg += Number(p.targetKg || 0);
    cur.records += 1;
    kumbungMap.set(k, cur);
  }
  const byKumbung = Array.from(kumbungMap.values()).sort((a, b) => b.harvestKg - a.harvestKg);
  const yieldPerKumbung = byKumbung.length > 0 ? totalHarvestKg / byKumbung.length : 0;

  const workerCount = new Set([
    ...winProd.map((p) => p.officer).filter(Boolean),
    ...winPayroll.map((p) => p.employeeName).filter(Boolean),
  ]).size;
  const yieldPerWorker = workerCount > 0 ? totalHarvestKg / workerCount : 0;

  const baglogSuccessPct = totalBaglogs > 0 ? ((totalBaglogs - failedBaglogs) / totalBaglogs) * 100 : 0;
  const baglogFailurePct = totalBaglogs > 0 ? (failedBaglogs / totalBaglogs) * 100 : 0;
  const afkirPct = totalHarvestKg > 0 ? ((damagedKg + unsellableKg) / totalHarvestKg) * 100 : 0;

  const dailyMap = new Map<string, { date: string; actualKg: number; targetKg: number; sellableKg: number }>();
  for (const p of winProd) {
    const cur = dailyMap.get(p.date) || { date: p.date, actualKg: 0, targetKg: 0, sellableKg: 0 };
    cur.actualKg += Number(p.harvestKg || 0);
    cur.targetKg += Number(p.targetKg || 0);
    cur.sellableKg += Number(p.gradeAKg || 0) + Number(p.gradeBKg || 0) + Number(p.gradeCKg || 0);
    dailyMap.set(p.date, cur);
  }
  const dailySeries = Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date));

  const gradeDistribution = [
    { name: 'Grade A', value: gradeAKg },
    { name: 'Grade B', value: gradeBKg },
    { name: 'Grade C', value: gradeCKg },
    { name: 'Rusak', value: damagedKg },
    { name: 'Afkir', value: unsellableKg },
  ].filter((x) => x.value > 0);

  return {
    totalBaglogs,
    activeBaglogs,
    nonProductiveBaglogs,
    failedBaglogs,
    totalHarvestKg,
    sellableKg,
    targetTotalKg,
    avgHarvestPerRecord,
    yieldPerBaglog,
    yieldPerCycle,
    yieldPerKumbung,
    yieldPerWorker,
    workerCount,
    baglogSuccessPct,
    baglogFailurePct,
    afkirPct,
    byKumbung,
    dailySeries,
    gradeDistribution,
    recordCount: winProd.length,
  };
}

// ---------------------------------------------------------------------------
// 5. Climate Analytics (Real Sensors + Configurable Thresholds)
// ---------------------------------------------------------------------------

export function evaluateClimateAgainstTarget(
  record: ClimateRecord,
  targets: ClimateTargetConfig[],
): {
  target: ClimateTargetConfig;
  tempOut: boolean;
  rhOut: boolean;
  anyOut: boolean;
} {
  const locLower = (record.location || '').toLowerCase();
  const matched =
    targets.find((t) => locLower && t.location.toLowerCase().includes(locLower)) ||
    targets.find((t) => locLower && locLower.includes(t.location.toLowerCase())) ||
    targets[0] || {
      id: 'default',
      location: 'Default',
      species: 'Jamur Tiram',
      tempMin: 22,
      tempMax: 28,
      rhMin: 80,
      rhMax: 90,
    };

  const tempOut = record.tempC < matched.tempMin || record.tempC > matched.tempMax;
  const rhOut = record.humidityRh < matched.rhMin || record.humidityRh > matched.rhMax;
  return { target: matched, tempOut, rhOut, anyOut: tempOut || rhOut };
}

export function computeClimateAnalytics(params: {
  period: ResolvedPeriodRange;
  climate: ClimateRecord[];
  targets: ClimateTargetConfig[];
  locationFilter?: string;
}) {
  const { period, climate, targets, locationFilter = 'all' } = params;
  const inPeriod = climate.filter((c) => {
    if (!isDateInRange(c.recordedAt, period.startDate, period.endDate)) return false;
    if (locationFilter !== 'all' && c.location !== locationFilter) return false;
    return true;
  });

  const sortedAsc = [...inPeriod].sort((a, b) => a.recordedAt.localeCompare(b.recordedAt));
  if (sortedAsc.length === 0) {
    return {
      hasData: false,
      count: 0,
      locations: Array.from(new Set(climate.map((c) => c.location).filter(Boolean))),
      tempStats: null,
      rhStats: null,
      tempDelta: 0,
      rhDelta: 0,
      outOfTargetCount: 0,
      outOfTargetPct: 0,
      estimatedOutMinutes: 0,
      significantChangeFreq: 0,
      series: [] as Array<{
        recordedAt: string;
        location: string;
        tempC: number;
        humidityRh: number;
        outOfTarget: boolean;
        tempMin: number;
        tempMax: number;
        rhMin: number;
        rhMax: number;
      }>,
      byKumbung: [] as Array<{
        location: string;
        count: number;
        avgTemp: number;
        avgRh: number;
        outCount: number;
      }>,
    };
  }

  const temps = sortedAsc.map((c) => Number(c.tempC));
  const rhs = sortedAsc.map((c) => Number(c.humidityRh));
  const tempMinVal = Math.min(...temps);
  const tempMaxVal = Math.max(...temps);
  const tempAvgVal = temps.reduce((s, v) => s + v, 0) / temps.length;
  const rhMinVal = Math.min(...rhs);
  const rhMaxVal = Math.max(...rhs);
  const rhAvgVal = rhs.reduce((s, v) => s + v, 0) / rhs.length;

  let outOfTargetCount = 0;
  let significantChangeFreq = 0;
  let estimatedOutMinutes = 0;

  const series = sortedAsc.map((c, idx) => {
    const evalRes = evaluateClimateAgainstTarget(c, targets);
    if (evalRes.anyOut) outOfTargetCount += 1;
    if (idx > 0) {
      const prev = sortedAsc[idx - 1];
      if (Math.abs(c.tempC - prev.tempC) >= 1.5 || Math.abs(c.humidityRh - prev.humidityRh) >= 5) {
        significantChangeFreq += 1;
      }
      if (evalRes.anyOut) {
        const dtMin = Math.max(
          0,
          Math.min(240, (new Date(c.recordedAt).getTime() - new Date(prev.recordedAt).getTime()) / 60_000),
        );
        if (Number.isFinite(dtMin) && dtMin > 0) estimatedOutMinutes += Math.round(dtMin);
      }
    }
    return {
      recordedAt: c.recordedAt,
      location: c.location,
      tempC: c.tempC,
      humidityRh: c.humidityRh,
      outOfTarget: evalRes.anyOut,
      tempMin: evalRes.target.tempMin,
      tempMax: evalRes.target.tempMax,
      rhMin: evalRes.target.rhMin,
      rhMax: evalRes.target.rhMax,
    };
  });

  const locMap = new Map<string, { location: string; count: number; tempSum: number; rhSum: number; outCount: number }>();
  for (const row of series) {
    const cur = locMap.get(row.location) || { location: row.location, count: 0, tempSum: 0, rhSum: 0, outCount: 0 };
    cur.count += 1;
    cur.tempSum += row.tempC;
    cur.rhSum += row.humidityRh;
    if (row.outOfTarget) cur.outCount += 1;
    locMap.set(row.location, cur);
  }

  return {
    hasData: true,
    count: sortedAsc.length,
    locations: Array.from(new Set(climate.map((c) => c.location).filter(Boolean))),
    tempStats: { min: tempMinVal, max: tempMaxVal, avg: tempAvgVal },
    rhStats: { min: rhMinVal, max: rhMaxVal, avg: rhAvgVal },
    tempDelta: tempMaxVal - tempMinVal,
    rhDelta: rhMaxVal - rhMinVal,
    outOfTargetCount,
    outOfTargetPct: (outOfTargetCount / sortedAsc.length) * 100,
    estimatedOutMinutes,
    significantChangeFreq,
    series,
    byKumbung: Array.from(locMap.values()).map((x) => ({
      location: x.location,
      count: x.count,
      avgTemp: x.tempSum / x.count,
      avgRh: x.rhSum / x.count,
      outCount: x.outCount,
    })),
  };
}

// ---------------------------------------------------------------------------
// 6. Correlation & Trend Engine (Pearson + Spearman + Linear Regression + Strict Guard)
// ---------------------------------------------------------------------------

export interface CorrelationPairResult {
  id: string;
  label: string;
  xLabel: string;
  yLabel: string;
  xUnit: string;
  yUnit: string;
  n: number;
  blocked: boolean;
  blockReason?: string;
  completenessPct: number;
  pearsonR: number | null;
  spearmanRho: number | null;
  slope: number | null;
  intercept: number | null;
  directionLabel: string;
  strengthLabel: string;
  points: Array<{ label: string; x: number; y: number; trendY?: number }>;
}

function rankArray(arr: number[]): number[] {
  const indexed = arr.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
  const ranks = new Array<number>(arr.length);
  let i = 0;
  while (i < indexed.length) {
    let j = i;
    while (j + 1 < indexed.length && indexed[j + 1].v === indexed[i].v) j += 1;
    const avgRank = (i + j) / 2 + 1;
    for (let k = i; k <= j; k += 1) ranks[indexed[k].i] = avgRank;
    i = j + 1;
  }
  return ranks;
}

function computePearson(xs: number[], ys: number[]): { r: number; slope: number; intercept: number } | null {
  const n = xs.length;
  if (n < 3 || n !== ys.length) return null;
  const meanX = xs.reduce((s, v) => s + v, 0) / n;
  const meanY = ys.reduce((s, v) => s + v, 0) / n;
  let num = 0;
  let denX = 0;
  let denY = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = xs[i] - meanX;
    const dy = ys[i] - meanY;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }
  if (denX === 0 || denY === 0) return null;
  const r = Math.max(-1, Math.min(1, num / Math.sqrt(denX * denY)));
  const slope = num / denX;
  const intercept = meanY - slope * meanX;
  return { r, slope, intercept };
}

function interpretCorrelation(r: number | null): { direction: string; strength: string } {
  if (r === null) return { direction: 'Tidak terdefinisi', strength: 'Data belum memenuhi syarat' };
  const absR = Math.abs(r);
  const direction = r > 0.05 ? 'Positif (Searah)' : r < -0.05 ? 'Negatif (Berlawanan)' : 'Sangat lemah / Netral';
  const strength =
    absR >= 0.7 ? 'Kuat' : absR >= 0.4 ? 'Sedang' : absR >= 0.2 ? 'Lemah' : 'Sangat Lemah';
  return { direction, strength };
}

export function computeCorrelationAnalytics(params: {
  period: ResolvedPeriodRange;
  transactions: TransactionRecord[];
  sales: SaleRecord[];
  production: ProductionRecord[];
  climate: ClimateRecord[];
  baglogs: BaglogBatch[];
  payroll: PayrollRecord[];
}): CorrelationPairResult[] {
  const { period, transactions, sales, production, climate, baglogs, payroll } = params;
  const winProd = production.filter((p) => isDateInRange(p.date, period.startDate, period.endDate));
  const winClimate = climate.filter((c) => isDateInRange(c.recordedAt, period.startDate, period.endDate));
  const winTx = transactions.filter((t) => isTransactionPosted(t) && isDateInRange(t.date, period.startDate, period.endDate));
  const winSales = sales.filter(
    (s) => s.channel === 'tiramo_revenue' && s.paymentStatus !== 'returned' && isDateInRange(s.date, period.startDate, period.endDate),
  );
  const winPayroll = payroll.filter((p) => isDateInRange(p.date, period.startDate, period.endDate));

  // Build daily aligned buckets
  const daily = new Map<
    string,
    {
      tempSum: number;
      tempN: number;
      rhSum: number;
      rhN: number;
      harvestKg: number;
      opex: number;
      revenue: number;
      salesKg: number;
      wages: number;
      payrollHarvestKg: number;
    }
  >();
  const getDay = (d: string) => {
    const k = d.slice(0, 10);
    if (!daily.has(k)) {
      daily.set(k, {
        tempSum: 0,
        tempN: 0,
        rhSum: 0,
        rhN: 0,
        harvestKg: 0,
        opex: 0,
        revenue: 0,
        salesKg: 0,
        wages: 0,
        payrollHarvestKg: 0,
      });
    }
    return daily.get(k)!;
  };

  for (const c of winClimate) {
    const row = getDay(c.recordedAt);
    row.tempSum += Number(c.tempC);
    row.tempN += 1;
    row.rhSum += Number(c.humidityRh);
    row.rhN += 1;
  }
  for (const p of winProd) {
    getDay(p.date).harvestKg += Number(p.harvestKg || 0);
  }
  for (const t of winTx) {
    const k = inferTransactionKind(t);
    const amt = Number(t.amount || 0);
    const row = getDay(t.date);
    if (k === 'expense' || k === 'purchase') {
      const cat = (t.category || '').toLowerCase();
      if (!cat.includes('capex') && !cat.includes('aset')) row.opex += amt;
    } else if ((k === 'income' || k === 'sale') && !t.migratedFromLegacy) {
      if (t.category !== 'Penjualan Jamur' || k === 'sale') row.revenue += amt;
    }
  }
  for (const s of winSales) {
    const row = getDay(s.date);
    row.revenue += Number(s.total || 0);
    row.salesKg += Number(s.qtyKg || 0);
  }
  for (const pay of winPayroll) {
    const row = getDay(pay.date);
    row.wages += Number(pay.netPay || 0);
    row.payrollHarvestKg += Number(pay.harvestKg || 0);
  }

  const analyzePair = (
    id: string,
    label: string,
    xLabel: string,
    yLabel: string,
    xUnit: string,
    yUnit: string,
    rawPoints: Array<{ label: string; x: number; y: number }>,
    denominatorDays: number,
  ): CorrelationPairResult => {
    const n = rawPoints.length;
    const completenessPct = denominatorDays > 0 ? Math.min(100, (n / denominatorDays) * 100) : 0;
    if (n < 3) {
      return {
        id,
        label,
        xLabel,
        yLabel,
        xUnit,
        yUnit,
        n,
        blocked: true,
        blockReason: `Minimal 3 pasangan data terpasang diperlukan untuk korelasi valid (tersedia N=${n}).`,
        completenessPct,
        pearsonR: null,
        spearmanRho: null,
        slope: null,
        intercept: null,
        directionLabel: 'Data belum mencukupi',
        strengthLabel: 'Tidak dihitung',
        points: rawPoints,
      };
    }

    const xs = rawPoints.map((p) => p.x);
    const ys = rawPoints.map((p) => p.y);
    const pearson = computePearson(xs, ys);
    if (!pearson) {
      return {
        id,
        label,
        xLabel,
        yLabel,
        xUnit,
        yUnit,
        n,
        blocked: true,
        blockReason: 'Varians data bernilai 0 (nilai konstan pada salah satu variabel), korelasi tidak terdefinisi.',
        completenessPct,
        pearsonR: null,
        spearmanRho: null,
        slope: null,
        intercept: null,
        directionLabel: 'Varians nol',
        strengthLabel: 'Tidak terdefinisi',
        points: rawPoints,
      };
    }

    const rankX = rankArray(xs);
    const rankY = rankArray(ys);
    const spearman = computePearson(rankX, rankY);
    const interp = interpretCorrelation(pearson.r);
    const withTrend = rawPoints.map((p) => ({
      ...p,
      trendY: Number((pearson.slope * p.x + pearson.intercept).toFixed(2)),
    }));

    return {
      id,
      label,
      xLabel,
      yLabel,
      xUnit,
      yUnit,
      n,
      blocked: false,
      completenessPct,
      pearsonR: pearson.r,
      spearmanRho: spearman ? spearman.r : null,
      slope: pearson.slope,
      intercept: pearson.intercept,
      directionLabel: interp.direction,
      strengthLabel: interp.strength,
      points: withTrend,
    };
  };

  const totalObservedDays = Math.max(1, daily.size);
  const daysSorted = Array.from(daily.entries()).sort(([a], [b]) => a.localeCompare(b));

  const tempVsHarvest = daysSorted
    .filter(([, v]) => v.tempN > 0 && v.harvestKg > 0)
    .map(([d, v]) => ({ label: d, x: Number((v.tempSum / v.tempN).toFixed(2)), y: v.harvestKg }));

  const rhVsHarvest = daysSorted
    .filter(([, v]) => v.rhN > 0 && v.harvestKg > 0)
    .map(([d, v]) => ({ label: d, x: Number((v.rhSum / v.rhN).toFixed(2)), y: v.harvestKg }));

  // Active baglogs per batch vs batch harvest
  const batchHarvest = new Map<string, number>();
  for (const p of winProd) {
    batchHarvest.set(p.batchCode, (batchHarvest.get(p.batchCode) || 0) + Number(p.harvestKg || 0));
  }
  const baglogVsHarvest = baglogs
    .filter((b) => (batchHarvest.get(b.batchCode) || 0) > 0)
    .map((b) => ({
      label: b.batchCode,
      x: Math.max(0, b.quantity - b.failedCount - b.culledCount),
      y: batchHarvest.get(b.batchCode) || 0,
    }));

  const opexVsHarvest = daysSorted
    .filter(([, v]) => v.opex > 0 && v.harvestKg > 0)
    .map(([d, v]) => ({ label: d, x: v.opex, y: v.harvestKg }));

  const wagesVsProductivity = daysSorted
    .filter(([, v]) => v.wages > 0 && (v.harvestKg > 0 || v.payrollHarvestKg > 0))
    .map(([d, v]) => ({ label: d, x: v.wages, y: v.harvestKg > 0 ? v.harvestKg : v.payrollHarvestKg }));

  const salesVolVsRev = daysSorted
    .filter(([, v]) => v.salesKg > 0 && v.revenue > 0)
    .map(([d, v]) => ({ label: d, x: v.salesKg, y: v.revenue }));

  const opexVsNetProfit = daysSorted
    .filter(([, v]) => v.opex > 0 || v.revenue > 0)
    .map(([d, v]) => ({ label: d, x: v.opex, y: v.revenue - v.opex }));

  return [
    analyzePair('temp_harvest', 'Suhu Kumbung vs Hasil Panen', 'Suhu Rata-rata', 'Panen Harian', '°C', 'kg', tempVsHarvest, totalObservedDays),
    analyzePair('rh_harvest', 'Kelembapan (% RH) vs Hasil Panen', 'Kelembapan Rata-rata', 'Panen Harian', '% RH', 'kg', rhVsHarvest, totalObservedDays),
    analyzePair('baglog_harvest', 'Baglog Aktif vs Total Panen per Batch', 'Baglog Aktif', 'Hasil Panen Batch', 'baglog', 'kg', baglogVsHarvest, Math.max(1, baglogs.length)),
    analyzePair('opex_harvest', 'OPEX Harian vs Volume Panen', 'Pengeluaran OPEX', 'Panen Harian', 'IDR', 'kg', opexVsHarvest, totalObservedDays),
    analyzePair('wages_prod', 'Upah Pekerja vs Produktivitas Panen', 'Total Upah Harian', 'Output Panen', 'IDR', 'kg', wagesVsProductivity, totalObservedDays),
    analyzePair('sales_rev', 'Volume Penjualan vs Omzet', 'Volume Terjual', 'Omzet Penjualan', 'kg', 'IDR', salesVolVsRev, totalObservedDays),
    analyzePair('cost_profit', 'Biaya Operasional vs Laba Bersih Harian', 'Biaya OPEX', 'Laba Operasional', 'IDR', 'IDR', opexVsNetProfit, totalObservedDays),
  ];
}

// ---------------------------------------------------------------------------
// 7. Finance & Productivity Unit Economics (Zero Double Counting)
// ---------------------------------------------------------------------------

export function computeFinanceProductivityAnalytics(params: {
  period: ResolvedPeriodRange;
  transactions: TransactionRecord[];
  sales: SaleRecord[];
  production: ProductionRecord[];
  payroll: PayrollRecord[];
  baglogs: BaglogBatch[];
  assets: AssetRecord[];
  investors: InvestorRecord[];
}) {
  const { period, transactions, sales, production, payroll, baglogs, assets } = params;
  const postedTx = transactions.filter((t) => isTransactionPosted(t) && isDateInRange(t.date, period.startDate, period.endDate));
  const winSales = sales.filter((s) => s.channel === 'tiramo_revenue' && s.paymentStatus !== 'returned' && isDateInRange(s.date, period.startDate, period.endDate));
  const winProd = production.filter((p) => isDateInRange(p.date, period.startDate, period.endDate));
  const winPayroll = payroll.filter((p) => isDateInRange(p.date, period.startDate, period.endDate));

  const revenueFromSales = winSales.reduce((s, x) => s + Number(x.total || 0), 0);
  const revenueFromTx = postedTx
    .filter((t) => {
      const k = inferTransactionKind(t);
      return (k === 'income' || k === 'sale') && !t.migratedFromLegacy && (t.category !== 'Penjualan Jamur' || k === 'sale');
    })
    .reduce((s, t) => s + Number(t.amount || 0), 0);
  const totalRevenue = revenueFromSales + revenueFromTx;

  const expenseTxs = postedTx.filter((t) => {
    const k = inferTransactionKind(t);
    return k === 'expense' || k === 'purchase';
  });
  const totalCapex = expenseTxs
    .filter((t) => (t.category || '').toLowerCase().includes('capex') || (t.category || '').toLowerCase().includes('aset'))
    .reduce((s, t) => s + Number(t.amount || 0), 0);
  const totalOpex = expenseTxs
    .filter((t) => !(t.category || '').toLowerCase().includes('capex') && !(t.category || '').toLowerCase().includes('aset'))
    .reduce((s, t) => s + Number(t.amount || 0), 0);

  const payrollTotal = winPayroll.reduce((s, p) => s + Number(p.netPay || 0), 0);
  const payrollInTx = expenseTxs
    .filter((t) => (t.category || '').toLowerCase().includes('upah') || (t.category || '').toLowerCase().includes('gaji'))
    .reduce((s, t) => s + Number(t.amount || 0), 0);
  const unbookedPayroll = Math.max(0, payrollTotal - payrollInTx);

  const monthsFactor = Math.max(1 / 30, period.daysCount / 30);
  const depPeriod =
    assets.reduce(
      (sum, a) => sum + Math.max(0, a.acquisitionCost - (a.residualValue || 0)) / Math.max(1, a.usefulLifeMonths || 1),
      0,
    ) * monthsFactor;

  const operatingExpenses = totalOpex + unbookedPayroll;
  const grossProfit = totalRevenue - operatingExpenses * 0.65;
  const netProfit = totalRevenue - operatingExpenses - depPeriod;

  const totalHarvestKg = winProd.reduce((s, p) => s + Number(p.harvestKg || 0), 0);
  const activeBaglogs = baglogs
    .filter((b) => b.status === 'productive')
    .reduce((s, b) => s + Math.max(0, b.quantity - b.failedCount - b.culledCount), 0);
  const workerCount = new Set([
    ...winPayroll.map((p) => p.employeeName).filter(Boolean),
    ...winProd.map((p) => p.officer).filter(Boolean),
  ]).size;

  const costPerKg = totalHarvestKg > 0 ? (operatingExpenses + depPeriod) / totalHarvestKg : 0;
  const revenuePerKg = totalHarvestKg > 0 ? totalRevenue / totalHarvestKg : 0;
  const laborCostPerKg = totalHarvestKg > 0 ? payrollTotal / totalHarvestKg : 0;
  const netMarginPct = totalRevenue > 0 ? (netProfit / totalRevenue) * 100 : 0;
  const costEfficiencyRatio = totalRevenue > 0 ? (operatingExpenses / totalRevenue) * 100 : 0;

  const soldKg = winSales.reduce((s, x) => s + Number(x.qtyKg || 0), 0);
  const avgPrice = soldKg > 0 ? revenueFromSales / soldKg : revenuePerKg;
  const fixedCosts = operatingExpenses * 0.35 + depPeriod;
  const variableCostPerKg = totalHarvestKg > 0 ? (operatingExpenses * 0.65) / totalHarvestKg : 0;
  const cmPerKg = avgPrice - variableCostPerKg;
  const bepKg = cmPerKg > 0 && fixedCosts > 0 ? fixedCosts / cmPerKg : 0;

  // Cycle comparison across baglogs
  const cycleComparisons = baglogs.map((b) => {
    const prodKg = production
      .filter((p) => p.batchCode === b.batchCode)
      .reduce((s, p) => s + Number(p.harvestKg || 0), 0);
    const activeB = Math.max(0, b.quantity - b.failedCount - b.culledCount);
    return {
      batchCode: b.batchCode,
      kumbung: b.kumbungLocation,
      baglogCost: b.totalCost,
      activeBaglogs: activeB,
      harvestKg: prodKg,
      yieldPerBaglog: b.quantity > 0 ? prodKg / b.quantity : 0,
      baglogCostPerKg: prodKg > 0 ? b.totalCost / prodKg : 0,
    };
  });

  return {
    totalRevenue,
    grossProfit,
    netProfit,
    totalCapex,
    totalOpex,
    payrollTotal,
    depPeriod,
    costPerKg,
    revenuePerKg,
    laborCostPerKg,
    netMarginPct,
    costEfficiencyRatio,
    bepKg,
    totalHarvestKg,
    activeBaglogs,
    workerCount,
    baglogProductivity: activeBaglogs > 0 ? totalHarvestKg / activeBaglogs : 0,
    workerProductivity: workerCount > 0 ? totalHarvestKg / workerCount : 0,
    cycleComparisons,
  };
}

// ---------------------------------------------------------------------------
// 8. Custom Chart Studio Builder (10 Chart Types)
// ---------------------------------------------------------------------------

export function buildCustomChartSeries(params: {
  source: CustomChartSource;
  groupBy: 'day' | 'month' | 'category' | 'location' | 'product' | 'customer';
  metricKey: string;
  secondaryMetricKey?: string;
  categoryFilter?: string;
  period: ResolvedPeriodRange;
  transactions: TransactionRecord[];
  sales: SaleRecord[];
  production: ProductionRecord[];
  climate: ClimateRecord[];
  payroll: PayrollRecord[];
  baglogs: BaglogBatch[];
}): {
  rows: Array<{ label: string; value: number; secondaryValue: number; count: number }>;
  scatterPoints: Array<{ label: string; x: number; y: number }>;
  histogramBins: Array<{ bucket: string; count: number }>;
  heatmapCells: Array<{ rowLabel: string; colLabel: string; value: number }>;
} {
  const {
    source,
    groupBy,
    metricKey,
    secondaryMetricKey,
    categoryFilter = '',
    period,
    transactions,
    sales,
    production,
    climate,
    payroll,
    baglogs,
  } = params;

  const bucketMap = new Map<string, { label: string; value: number; secondaryValue: number; count: number }>();
  const rawValues: number[] = [];
  const scatterPoints: Array<{ label: string; x: number; y: number }> = [];
  const heatmapMap = new Map<string, number>();

  const addBucket = (key: string, v1: number, v2 = 0) => {
    const cleanKey = key || 'Lainnya';
    const cur = bucketMap.get(cleanKey) || { label: cleanKey, value: 0, secondaryValue: 0, count: 0 };
    cur.value += v1;
    cur.secondaryValue += v2;
    cur.count += 1;
    bucketMap.set(cleanKey, cur);
    rawValues.push(v1);
  };

  if (source === 'sales') {
    const list = sales.filter((s) => isDateInRange(s.date, period.startDate, period.endDate));
    for (const s of list) {
      if (categoryFilter && !s.product.toLowerCase().includes(categoryFilter.toLowerCase())) continue;
      const key =
        groupBy === 'month'
          ? s.date.slice(0, 7)
          : groupBy === 'product'
            ? s.product
            : groupBy === 'customer'
              ? s.customerName
              : groupBy === 'category'
                ? s.channel
                : s.date;
      const v1 = metricKey === 'qtyKg' ? Number(s.qtyKg || 0) : Number(s.total || 0);
      const v2 = secondaryMetricKey === 'qtyKg' ? Number(s.qtyKg || 0) : Number(s.discount || 0);
      addBucket(key, v1, v2);
      scatterPoints.push({ label: s.invoiceNumber, x: Number(s.qtyKg || 0), y: Number(s.total || 0) });
      const hmKey = `${s.product}||${s.date.slice(0, 7)}`;
      heatmapMap.set(hmKey, (heatmapMap.get(hmKey) || 0) + v1);
    }
  } else if (source === 'transactions') {
    const list = transactions.filter((t) => isTransactionPosted(t) && isDateInRange(t.date, period.startDate, period.endDate));
    for (const t of list) {
      if (categoryFilter && !t.category.toLowerCase().includes(categoryFilter.toLowerCase())) continue;
      const key =
        groupBy === 'month'
          ? t.date.slice(0, 7)
          : groupBy === 'category'
            ? t.category
            : groupBy === 'customer'
              ? t.partyName || t.relatedParty || 'Umum'
              : t.date;
      const k = inferTransactionKind(t);
      const isIn = k === 'income' || k === 'sale' || k === 'capital_in';
      const v1 =
        metricKey === 'income'
          ? isIn
            ? Number(t.amount || 0)
            : 0
          : metricKey === 'expense'
            ? !isIn
              ? Number(t.amount || 0)
              : 0
            : Number(t.amount || 0);
      const v2 = isIn ? 0 : Number(t.amount || 0);
      addBucket(key, v1, v2);
      scatterPoints.push({ label: t.txNumber || t.date, x: Number(t.paidAmount ?? t.amount ?? 0), y: Number(t.amount || 0) });
      const hmKey = `${t.category}||${t.date.slice(0, 7)}`;
      heatmapMap.set(hmKey, (heatmapMap.get(hmKey) || 0) + v1);
    }
  } else if (source === 'production') {
    const list = production.filter((p) => isDateInRange(p.date, period.startDate, period.endDate));
    for (const p of list) {
      if (categoryFilter && !p.kumbung.toLowerCase().includes(categoryFilter.toLowerCase())) continue;
      const key =
        groupBy === 'month'
          ? p.date.slice(0, 7)
          : groupBy === 'location'
            ? p.kumbung
            : groupBy === 'category'
              ? p.batchCode
              : p.date;
      const v1 =
        metricKey === 'gradeAKg'
          ? Number(p.gradeAKg || 0)
          : metricKey === 'targetKg'
            ? Number(p.targetKg || 0)
            : Number(p.harvestKg || 0);
      const v2 = Number(p.targetKg || 0);
      addBucket(key, v1, v2);
      scatterPoints.push({ label: `${p.date} (${p.kumbung})`, x: Number(p.gradeAKg || 0), y: Number(p.harvestKg || 0) });
      const hmKey = `${p.kumbung}||${p.date.slice(0, 7)}`;
      heatmapMap.set(hmKey, (heatmapMap.get(hmKey) || 0) + v1);
    }
  } else if (source === 'climate') {
    const list = climate.filter((c) => isDateInRange(c.recordedAt, period.startDate, period.endDate));
    for (const c of list) {
      if (categoryFilter && !c.location.toLowerCase().includes(categoryFilter.toLowerCase())) continue;
      const key =
        groupBy === 'month'
          ? c.recordedAt.slice(0, 7)
          : groupBy === 'location'
            ? c.location
            : c.recordedAt.slice(0, 10);
      const cur = bucketMap.get(key) || { label: key, value: 0, secondaryValue: 0, count: 0 };
      const v1 = metricKey === 'humidityRh' ? Number(c.humidityRh) : Number(c.tempC);
      const v2 = metricKey === 'humidityRh' ? Number(c.tempC) : Number(c.humidityRh);
      cur.value = (cur.value * cur.count + v1) / (cur.count + 1);
      cur.secondaryValue = (cur.secondaryValue * cur.count + v2) / (cur.count + 1);
      cur.count += 1;
      bucketMap.set(key, cur);
      rawValues.push(v1);
      scatterPoints.push({ label: c.recordedAt, x: Number(c.tempC), y: Number(c.humidityRh) });
      const hmKey = `${c.location}||${c.recordedAt.slice(0, 10)}`;
      heatmapMap.set(hmKey, v1);
    }
  } else if (source === 'payroll') {
    const list = payroll.filter((p) => isDateInRange(p.date, period.startDate, period.endDate));
    for (const p of list) {
      const key = groupBy === 'month' ? p.date.slice(0, 7) : groupBy === 'customer' ? p.employeeName : p.date;
      addBucket(key, Number(p.netPay || 0), Number(p.harvestKg || 0));
      scatterPoints.push({ label: p.employeeName, x: Number(p.harvestKg || 0), y: Number(p.netPay || 0) });
      const hmKey = `${p.employeeName}||${p.date.slice(0, 7)}`;
      heatmapMap.set(hmKey, (heatmapMap.get(hmKey) || 0) + Number(p.netPay || 0));
    }
  } else if (source === 'baglogs') {
    for (const b of baglogs) {
      const key = groupBy === 'location' ? b.kumbungLocation : b.batchCode;
      const active = Math.max(0, b.quantity - b.failedCount - b.culledCount);
      addBucket(key, active, Number(b.failedCount + b.culledCount));
      scatterPoints.push({ label: b.batchCode, x: active, y: Number(b.totalCost || 0) });
      heatmapMap.set(`${b.kumbungLocation}||${b.batchCode}`, active);
    }
  } else if (source === 'finance_monthly') {
    const months = computeMonthlyTrends({ transactions, sales, production, payroll, assets: [] });
    for (const m of months) {
      const v1 =
        metricKey === 'netProfit'
          ? m.netProfit
          : metricKey === 'opex'
            ? m.opex
            : metricKey === 'harvestKg'
              ? m.harvestKg
              : m.revenue;
      const v2 = secondaryMetricKey === 'opex' ? m.opex : m.expenses;
      addBucket(m.month, v1, v2);
      scatterPoints.push({ label: m.month, x: m.opex, y: m.revenue });
      heatmapMap.set(`Ringkasan||${m.month}`, v1);
    }
  }

  const rows = Array.from(bucketMap.values());
  if (groupBy === 'day' || groupBy === 'month') {
    rows.sort((a, b) => a.label.localeCompare(b.label));
  } else {
    rows.sort((a, b) => b.value - a.value);
  }

  const desc = computeDescriptiveBlock({
    key: source,
    label: source,
    unit: 'Unit',
    values: rawValues,
    prevValues: [],
  });

  const heatmapCells = Array.from(heatmapMap.entries()).map(([k, value]) => {
    const [rowLabel, colLabel] = k.split('||');
    return { rowLabel, colLabel, value };
  });

  return {
    rows,
    scatterPoints,
    histogramBins: desc.histogram,
    heatmapCells,
  };
}
