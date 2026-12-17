import type {
  AssetRecord,
  BaglogBatch,
  ClimateRecord,
  InvestorRecord,
  JournalEntry,
  OpexBudget,
  PayrollRecord,
  ProductionRecord,
  ProfitSharingAllocation,
  ProfitSharingCycle,
  SaleRecord,
  TransactionRecord,
} from '../types/farmo';
import {
  inferTransactionKind,
  isCapexTx,
  isCashInTx,
  isCashOutTx,
  isOpexTx,
  isPayableOriginTx,
  isReceivableOriginTx,
  isRevenueTx,
  isTransactionPosted,
} from './accountingConfig';
import { isDateInRange, type ResolvedPeriodRange } from './periodFilterEngine';

export interface FinancialSummary {
  salesRevenue: number;
  consignmentValue: number;
  nonRevenueValue: number;
  otherIncome: number;
  totalRevenue: number;
  totalOpex: number;
  totalCapexSpent: number;
  totalPayroll: number;
  monthlyDepreciation: number;
  grossProfit: number;
  netProfit: number;
  cashBalance: number;
  receivables: number;
  payables: number;
  totalHarvestKg: number;
  sellableHarvestKg: number;
  costPerKg: number;
  bepKg: number;
  bepRupiah: number;
  avgSellingPricePerKg: number;
  variableCostPerKg: number;
  fixedCostsMonthly: number;
  contributionMarginPerKg: number;
  marginOfSafetyPct: number;
  activeBaglogCount: number;
  productivityKgPerBaglog: number;
  budgetTotal: number;
  budgetVariance: number;
}

export function computeMonthlyDepreciation(assets: AssetRecord[]): number {
  return assets.reduce((sum, asset) => {
    const months = Math.max(1, asset.usefulLifeMonths || 1);
    const depreciable = Math.max(0, asset.acquisitionCost - (asset.residualValue || 0));
    return sum + depreciable / months;
  }, 0);
}

export function computeFinancialSummary(params: {
  transactions: TransactionRecord[];
  sales: SaleRecord[];
  production: ProductionRecord[];
  payroll: PayrollRecord[];
  assets: AssetRecord[];
  baglogs: BaglogBatch[];
  budgets: OpexBudget[];
}): FinancialSummary {
  const { transactions, sales, production, payroll, assets, baglogs, budgets } = params;

  const salesRevenue = sales
    .filter((s) => s.channel === 'tiramo_revenue' && s.paymentStatus !== 'returned')
    .reduce((sum, s) => sum + Number(s.total || 0), 0);

  const consignmentValue = sales
    .filter((s) => s.channel === 'consignment' && s.paymentStatus !== 'returned')
    .reduce((sum, s) => sum + Number(s.total || 0), 0);

  const nonRevenueValue = sales
    .filter((s) => s.channel === 'free_non_revenue')
    .reduce((sum, s) => sum + Number(s.total || 0), 0);

  const postedTxs = transactions.filter((t) => isTransactionPosted(t));

  const otherIncome = postedTxs
    .filter((t) => isRevenueTx(t) && (t.category !== 'Penjualan Jamur' || inferTransactionKind(t) === 'sale') && !t.migratedFromLegacy)
    .reduce((sum, t) => sum + Number(t.amount || 0), 0);

  const totalRevenue = salesRevenue + otherIncome;

  const totalCapexSpent = postedTxs
    .filter((t) => isCapexTx(t))
    .reduce((sum, t) => sum + Number(t.amount || 0), 0);

  const opexTxs = postedTxs.filter((t) => isOpexTx(t));
  const totalOpex = opexTxs.reduce((sum, t) => sum + Number(t.amount || 0), 0);

  const totalPayroll = payroll.reduce((sum, p) => sum + Number(p.netPay || 0), 0);
  const monthlyDepreciation = computeMonthlyDepreciation(assets);

  const totalHarvestKg = production.reduce((sum, p) => sum + Number(p.harvestKg || 0), 0);
  const sellableHarvestKg = production.reduce(
    (sum, p) => sum + Number(p.gradeAKg || 0) + Number(p.gradeBKg || 0) + Number(p.gradeCKg || 0),
    0
  );

  // Avoid double counting: include payroll only if not already booked in OPEX transactions under Gaji/Upah
  const payrollBookedInTx = opexTxs
    .filter((t) => t.category.toLowerCase().includes('upah') || t.category.toLowerCase().includes('gaji'))
    .reduce((sum, t) => sum + Number(t.amount || 0), 0);
  const unbookedPayroll = Math.max(0, totalPayroll - payrollBookedInTx);

  const operatingCosts = totalOpex + unbookedPayroll;
  const grossProfit = totalRevenue - operatingCosts;
  const netProfit = grossProfit - monthlyDepreciation;

  const txPaidAmt = (t: TransactionRecord) =>
    typeof t.paidAmount === 'number'
      ? t.paidAmount
      : t.paymentStatus === 'unpaid' || t.paymentStatus === 'overdue'
        ? 0
        : Number(t.amount || 0);

  const cashIn =
    sales
      .filter((s) => s.channel === 'tiramo_revenue' && s.paymentStatus === 'paid')
      .reduce((sum, s) => sum + Number(s.total || 0), 0) +
    postedTxs.filter((t) => isCashInTx(t)).reduce((sum, t) => sum + txPaidAmt(t), 0);
  const cashOut =
    postedTxs.filter((t) => isCashOutTx(t)).reduce((sum, t) => sum + txPaidAmt(t), 0) +
    Math.max(
      0,
      payroll.filter((p) => p.status === 'paid').reduce((sum, p) => sum + Number(p.netPay || 0), 0) - payrollBookedInTx,
    );
  const cashBalance = cashIn - cashOut;

  const receivables =
    sales
      .filter((s) => s.channel === 'tiramo_revenue' && s.paymentStatus === 'receivable')
      .reduce((sum, s) => sum + Number(s.total || 0), 0) +
    postedTxs
      .filter((t) => isReceivableOriginTx(t) && ['unpaid', 'partial', 'overdue'].includes(t.paymentStatus || 'paid'))
      .reduce((sum, t) => sum + Number(t.remainingAmount ?? Math.max(0, Number(t.amount || 0) - Number(t.paidAmount || 0))), 0);

  const payables =
    payroll
      .filter((p) => p.status === 'pending')
      .reduce((sum, p) => sum + Number(p.netPay || 0), 0) +
    postedTxs
      .filter((t) => isPayableOriginTx(t) && ['unpaid', 'partial', 'overdue'].includes(t.paymentStatus || 'paid'))
      .reduce((sum, t) => sum + Number(t.remainingAmount ?? Math.max(0, Number(t.amount || 0) - Number(t.paidAmount || 0))), 0);

  const baglogCost = baglogs.reduce((sum, b) => sum + Number(b.totalCost || 0), 0);
  const costPool = operatingCosts + monthlyDepreciation + (totalOpex === 0 ? baglogCost : 0);
  const costPerKg = totalHarvestKg > 0 ? costPool / totalHarvestKg : 0;

  const soldKg = sales
    .filter((s) => s.channel === 'tiramo_revenue' && s.paymentStatus !== 'returned')
    .reduce((sum, s) => sum + Number(s.qtyKg || 0), 0);
  const avgSellingPricePerKg = soldKg > 0 ? salesRevenue / soldKg : 15000;
  const variableCostPerKg = totalHarvestKg > 0 ? (operatingCosts * 0.65) / totalHarvestKg : 7500;
  const fixedCostsMonthly = operatingCosts * 0.35 + monthlyDepreciation;
  const contributionMarginPerKg = Math.max(100, avgSellingPricePerKg - variableCostPerKg);
  const bepKg = fixedCostsMonthly > 0 ? fixedCostsMonthly / contributionMarginPerKg : 0;
  const bepRupiah = bepKg * avgSellingPricePerKg;
  const marginOfSafetyPct =
    totalRevenue > 0 && bepRupiah > 0 ? ((totalRevenue - bepRupiah) / totalRevenue) * 100 : 0;

  const activeBaglogCount = baglogs
    .filter((b) => b.status === 'productive')
    .reduce((sum, b) => sum + Math.max(0, b.quantity - b.failedCount - b.culledCount), 0);

  const totalBaglogs = baglogs.reduce((sum, b) => sum + Number(b.quantity || 0), 0);
  const productivityKgPerBaglog = totalBaglogs > 0 ? totalHarvestKg / totalBaglogs : 0;

  const budgetTotal = budgets.reduce((sum, b) => sum + Number(b.budgetAmount || 0), 0);
  const budgetVariance = budgetTotal - totalOpex;

  return {
    salesRevenue,
    consignmentValue,
    nonRevenueValue,
    otherIncome,
    totalRevenue,
    totalOpex,
    totalCapexSpent,
    totalPayroll,
    monthlyDepreciation,
    grossProfit,
    netProfit,
    cashBalance,
    receivables,
    payables,
    totalHarvestKg,
    sellableHarvestKg,
    costPerKg,
    bepKg,
    bepRupiah,
    avgSellingPricePerKg,
    variableCostPerKg,
    fixedCostsMonthly,
    contributionMarginPerKg,
    marginOfSafetyPct,
    activeBaglogCount,
    productivityKgPerBaglog,
    budgetTotal,
    budgetVariance,
  };
}

export interface CashFlowHorizon {
  horizonDays: 7 | 30 | 60 | 90;
  projectedInflow: number;
  projectedOutflow: number;
  projectedCashEnd: number;
  deficitRisk: boolean;
}

export function computeCashFlowForecast(summary: FinancialSummary): CashFlowHorizon[] {
  const dailyRevenue = summary.totalRevenue > 0 ? summary.totalRevenue / 30 : 0;
  const dailyOutflow = (summary.totalOpex + summary.totalPayroll * 0.25) / 30;
  const horizons: Array<7 | 30 | 60 | 90> = [7, 30, 60, 90];

  return horizons.map((days) => {
    const receivableCollect = days >= 30 ? summary.receivables : summary.receivables * 0.4;
    const projectedInflow = dailyRevenue * days + receivableCollect;
    const projectedOutflow = dailyOutflow * days + (days >= 7 ? summary.payables : 0);
    const projectedCashEnd = summary.cashBalance + projectedInflow - projectedOutflow;
    return {
      horizonDays: days,
      projectedInflow,
      projectedOutflow,
      projectedCashEnd,
      deficitRisk: projectedCashEnd < 0,
    };
  });
}

export interface FinancialHealthAssessment {
  sufficientData: boolean;
  missingReasons: string[];
  score: number | null;
  indicators: Array<{
    name: string;
    valueLabel: string;
    status: 'healthy' | 'caution' | 'critical' | 'unavailable';
    formula: string;
  }>;
}

export function computeFinancialHealth(summary: FinancialSummary): FinancialHealthAssessment {
  const missingReasons: string[] = [];
  if (summary.totalRevenue <= 0) missingReasons.push('Belum ada omzet/pendapatan tercatat.');
  if (summary.totalOpex <= 0 && summary.totalPayroll <= 0) {
    missingReasons.push('Belum ada data OPEX atau penggajian.');
  }

  if (missingReasons.length > 0) {
    return {
      sufficientData: false,
      missingReasons,
      score: null,
      indicators: [
        { name: 'Profit Margin', valueLabel: 'Data belum cukup', status: 'unavailable', formula: 'Laba Bersih / Total Pendapatan' },
        { name: 'Rasio OPEX vs Omzet', valueLabel: 'Data belum cukup', status: 'unavailable', formula: 'Total OPEX / Total Pendapatan' },
        { name: 'Rasio Tenaga Kerja', valueLabel: 'Data belum cukup', status: 'unavailable', formula: 'Total Upah / Total Pendapatan' },
        { name: 'Arus Kas Bersih', valueLabel: 'Data belum cukup', status: 'unavailable', formula: 'Kas Masuk - Kas Keluar' },
      ],
    };
  }

  const profitMargin = (summary.netProfit / summary.totalRevenue) * 100;
  const opexRatio = (summary.totalOpex / summary.totalRevenue) * 100;
  const laborRatio = (summary.totalPayroll / summary.totalRevenue) * 100;
  const cashRatio = summary.payables > 0 ? summary.cashBalance / summary.payables : summary.cashBalance > 0 ? 3 : 0;

  let points = 50;
  if (profitMargin >= 20) points += 20;
  else if (profitMargin >= 5) points += 10;
  else if (profitMargin < 0) points -= 20;

  if (opexRatio <= 55) points += 15;
  else if (opexRatio > 80) points -= 15;

  if (summary.cashBalance > 0) points += 15;
  else points -= 15;

  const score = Math.max(0, Math.min(100, Math.round(points)));

  return {
    sufficientData: true,
    missingReasons: [],
    score,
    indicators: [
      {
        name: 'Net Profit Margin',
        valueLabel: `${profitMargin.toFixed(1)}%`,
        status: profitMargin >= 15 ? 'healthy' : profitMargin >= 0 ? 'caution' : 'critical',
        formula: '(Pendapatan - OPEX - Penyusutan) / Pendapatan',
      },
      {
        name: 'Rasio OPEX terhadap Omzet',
        valueLabel: `${opexRatio.toFixed(1)}%`,
        status: opexRatio <= 60 ? 'healthy' : opexRatio <= 80 ? 'caution' : 'critical',
        formula: 'Total OPEX / Total Pendapatan',
      },
      {
        name: 'Rasio Biaya Tenaga Kerja',
        valueLabel: `${laborRatio.toFixed(1)}%`,
        status: laborRatio <= 25 ? 'healthy' : laborRatio <= 40 ? 'caution' : 'critical',
        formula: 'Total Payroll / Total Pendapatan',
      },
      {
        name: 'Cash Coverage Ratio',
        valueLabel: `${cashRatio.toFixed(2)}x`,
        status: cashRatio >= 1.5 ? 'healthy' : cashRatio >= 1 ? 'caution' : 'critical',
        formula: 'Saldo Kas / Kewajiban Lancar',
      },
    ],
  };
}

export function computeProfitSharingWaterfall(params: {
  revenue: number;
  expenses: number;
  depreciation: number;
  capexRecovery: number;
  obligations: number;
  zakatEnabled: boolean;
  retainedEarningsPct: number;
  investors: InvestorRecord[];
}): {
  grossProfit: number;
  netBeforeZakat: number;
  zakatAmount: number;
  afterZakat: number;
  retainedEarningsAmount: number;
  distributableProfit: number;
  allocations: ProfitSharingAllocation[];
} {
  const grossProfit = params.revenue - params.expenses;
  const netBeforeZakat = grossProfit - params.depreciation - params.capexRecovery - params.obligations;
  const zakatAmount = params.zakatEnabled && netBeforeZakat > 0 ? netBeforeZakat * 0.025 : 0;
  const afterZakat = netBeforeZakat - zakatAmount;
  const retainedEarningsAmount = afterZakat > 0 ? afterZakat * (params.retainedEarningsPct / 100) : 0;
  const distributableProfit = Math.max(0, afterZakat - retainedEarningsAmount);

  const activeInvestors = params.investors.filter((i) => i.status === 'active');
  const totalWeight = activeInvestors.reduce(
    (sum, inv) => sum + Number(inv.ownershipPct || 0) * Number(inv.allocationWeight || 1),
    0
  );

  const allocations: ProfitSharingAllocation[] = activeInvestors.map((inv) => {
    const weighted = Number(inv.ownershipPct || 0) * Number(inv.allocationWeight || 1);
    const sharePct = totalWeight > 0 ? weighted / totalWeight : 0;
    return {
      investorId: inv.id,
      investorName: inv.name,
      ownershipPct: inv.ownershipPct,
      weight: inv.allocationWeight || 1,
      shareAmount: Math.round(distributableProfit * sharePct),
      paymentStatus: 'pending',
    };
  });

  return {
    grossProfit,
    netBeforeZakat,
    zakatAmount,
    afterZakat,
    retainedEarningsAmount,
    distributableProfit,
    allocations,
  };
}

export function computeProductionForecast(params: {
  baglogs: BaglogBatch[];
  production: ProductionRecord[];
  climate: ClimateRecord[];
}) {
  const { baglogs, production, climate } = params;
  const activeCount = baglogs
    .filter((b) => b.status === 'productive')
    .reduce((sum, b) => sum + Math.max(0, b.quantity - b.failedCount - b.culledCount), 0);

  const avgDailyActual =
    production.length > 0
      ? production.reduce((sum, p) => sum + Number(p.harvestKg || 0), 0) / Math.max(1, production.length)
      : 0;

  const latestClimate = climate[0];
  let climateFactor = 1.0;
  if (latestClimate) {
    if (latestClimate.status === 'warning') climateFactor = 0.92;
    if (latestClimate.status === 'critical') climateFactor = 0.78;
  }

  // Empirical oyster mushroom baseline: ~0.0045 kg/baglog/day when productive
  const baglogBaselineDaily = activeCount * 0.0045;
  const blendedDaily =
    avgDailyActual > 0 && baglogBaselineDaily > 0
      ? (avgDailyActual * 0.6 + baglogBaselineDaily * 0.4) * climateFactor
      : (avgDailyActual || baglogBaselineDaily) * climateFactor;

  return {
    hasEnoughHistory: production.length >= 3 || activeCount > 0,
    estimatedDailyKg: Number(blendedDaily.toFixed(2)),
    estimatedWeeklyKg: Number((blendedDaily * 7).toFixed(2)),
    estimatedMonthlyKg: Number((blendedDaily * 30).toFixed(2)),
    climateFactor,
    recommendedWorkers: Math.max(1, Math.ceil(blendedDaily / 35)),
    declineRisk: climateFactor < 0.85 ? 'Tinggi (Cek Suhu/RH)' : activeCount === 0 ? 'Tidak ada baglog produktif' : 'Normal',
  };
}

// ---------------------------------------------------------------------------
// Period-Aware Dashboard Metrics (10 Expandable Cards + Financial Statements)
// ---------------------------------------------------------------------------

export interface DashboardCardMetric {
  id:
    | 'total_omzet'
    | 'total_pengeluaran'
    | 'capex'
    | 'total_modal'
    | 'keuntungan_rugi'
    | 'saldo_kas'
    | 'upah_pekerja'
    | 'total_produksi'
    | 'total_penjualan'
    | 'total_opex';
  title: string;
  value: number;
  previousValue: number;
  deltaPct: number | null;
  unit: 'IDR' | 'KG';
  tone: 'positive' | 'warning' | 'danger' | 'neutral';
  dataSource: string;
  subtitle: string;
  sparkline: number[];
  details: Array<{ label: string; value: string; note?: string }>;
  drilldownTab: string;
  drilldownLabel: string;
  restrictedForInvestor?: boolean;
}

export interface DashboardMetricsResult {
  cards: DashboardCardMetric[];
  timeSeries: Array<{
    date: string;
    omzet: number;
    pengeluaran: number;
    capex: number;
    opex: number;
    profit: number;
    kasNet: number;
    upah: number;
    produksiKg: number;
    penjualanKg: number;
    modalNet: number;
  }>;
  lastUpdatedLabel: string;
}

function pctChange(curr: number, prev: number): number | null {
  if (prev === 0) return curr === 0 ? 0 : null;
  return ((curr - prev) / Math.abs(prev)) * 100;
}

function fmtIdrInline(n: number): string {
  return `Rp ${Math.round(n).toLocaleString('id-ID')}`;
}

function fmtKgInline(n: number): string {
  return `${Number(n || 0).toLocaleString('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} kg`;
}

function isPayrollCategory(category: string): boolean {
  const c = (category || '').toLowerCase();
  return c.includes('upah') || c.includes('gaji');
}

export function computeDashboardMetrics(params: {
  period: ResolvedPeriodRange;
  transactions: TransactionRecord[];
  sales: SaleRecord[];
  production: ProductionRecord[];
  payroll: PayrollRecord[];
  assets: AssetRecord[];
  baglogs: BaglogBatch[];
  budgets: OpexBudget[];
  investors: InvestorRecord[];
  profitSharing: ProfitSharingCycle[];
}): DashboardMetricsResult {
  const {
    period,
    transactions,
    sales,
    production,
    payroll,
    assets,
    budgets,
    investors,
    profitSharing,
  } = params;

  const postedTx = transactions.filter(isTransactionPosted);

  const sliceWindow = (startIso: string, endIso: string) => {
    const winTx = postedTx.filter((t) => isDateInRange(t.date, startIso, endIso));
    const winSales = sales.filter((s) => isDateInRange(s.date, startIso, endIso));
    const winProd = production.filter((p) => isDateInRange(p.date, startIso, endIso));
    const winPayroll = payroll.filter((p) => isDateInRange(p.date, startIso, endIso));
    const winAssets = assets.filter((a) => isDateInRange(a.acquisitionDate, startIso, endIso));

    const validSales = winSales.filter((s) => s.channel === 'tiramo_revenue' && s.paymentStatus !== 'returned');
    const salesRevenue = validSales.reduce((sum, s) => sum + Number(s.total || 0), 0);
    const salesKg = validSales.reduce((sum, s) => sum + Number(s.qtyKg || 0), 0);
    const consignmentVal = winSales
      .filter((s) => s.channel === 'consignment' && s.paymentStatus !== 'returned')
      .reduce((sum, s) => sum + Number(s.total || 0), 0);
    const returnedSalesVal = winSales
      .filter((s) => s.paymentStatus === 'returned')
      .reduce((sum, s) => sum + Number(s.total || 0), 0);

    const txSaleAndIncome = winTx.filter((t) => isRevenueTx(t) && !t.migratedFromLegacy);
    const txRevenue = txSaleAndIncome
      .filter((t) => t.category !== 'Penjualan Jamur' || inferTransactionKind(t) === 'sale')
      .reduce((sum, t) => sum + Number(t.amount || 0), 0);

    const totalOmzet = salesRevenue + txRevenue;

    const capexTxs = winTx.filter((t) => isCapexTx(t));
    const opexTxs = winTx.filter((t) => isOpexTx(t));

    const capexFromTx = capexTxs.reduce((sum, t) => sum + Number(t.amount || 0), 0);
    const capexFromAssets = winAssets.reduce((sum, a) => sum + Number(a.acquisitionCost || 0), 0);
    const periodCapex = Math.max(capexFromTx, capexFromAssets);

    const periodOpex = opexTxs.reduce((sum, t) => sum + Number(t.amount || 0), 0);

    const periodPayrollTotal = winPayroll.reduce((sum, p) => sum + Number(p.netPay || 0), 0);
    const payrollInTx = opexTxs
      .filter((t) => isPayrollCategory(t.category))
      .reduce((sum, t) => sum + Number(t.amount || 0), 0);
    const unbookedPayroll = Math.max(0, periodPayrollTotal - payrollInTx);

    const totalPengeluaran = periodOpex + periodCapex + unbookedPayroll;

    const monthsFactor = Math.max(1 / 30, period.daysCount / 30);
    const periodDepreciation = computeMonthlyDepreciation(assets) * monthsFactor;

    const cogsFromTx = opexTxs
      .filter((t) => {
        const c = (t.category || '').toLowerCase();
        return c.includes('baglog') || c.includes('bahan baku') || c.includes('kemasan');
      })
      .reduce((sum, t) => sum + Number(t.amount || 0), 0);
    const grossProfit = totalOmzet - (cogsFromTx + unbookedPayroll);
    const netProfit = totalOmzet - (periodOpex + unbookedPayroll) - periodDepreciation;

    const cashInSales = validSales
      .filter((s) => s.paymentStatus === 'paid')
      .reduce((sum, s) => sum + Number(s.total || 0), 0);
    const cashInTx = winTx
      .filter((t) => isCashInTx(t))
      .reduce((sum, t) => {
        if (typeof t.paidAmount === 'number') return sum + t.paidAmount;
        if (t.paymentStatus === 'unpaid' || t.paymentStatus === 'overdue') return sum;
        return sum + Number(t.amount || 0);
      }, 0);
    const cashOutTx = winTx
      .filter((t) => isCashOutTx(t))
      .reduce((sum, t) => {
        if (typeof t.paidAmount === 'number') return sum + t.paidAmount;
        if (t.paymentStatus === 'unpaid' || t.paymentStatus === 'overdue') return sum;
        return sum + Number(t.amount || 0);
      }, 0);
    const capitalReturnOut = winTx
      .filter((t) => inferTransactionKind(t) === 'capital_return')
      .reduce((sum, t) => sum + Number(t.amount || 0), 0);
    const paidPayroll = winPayroll
      .filter((p) => p.status === 'paid')
      .reduce((sum, p) => sum + Number(p.netPay || 0), 0);
    const unbookedPaidPayroll = Math.max(0, paidPayroll - payrollInTx);
    const cashIn = cashInSales + cashInTx;
    const cashOut = cashOutTx + unbookedPaidPayroll;
    const netCashFlow = cashIn - cashOut;

    const capIn = winTx
      .filter((t) => inferTransactionKind(t) === 'capital_in')
      .reduce((sum, t) => sum + Number(t.amount || 0), 0);

    const totalHarvestKg = winProd.reduce((sum, p) => sum + Number(p.harvestKg || 0), 0);
    const sellableKg = winProd.reduce(
      (sum, p) => sum + Number(p.gradeAKg || 0) + Number(p.gradeBKg || 0) + Number(p.gradeCKg || 0),
      0,
    );

    return {
      winTx,
      winSales,
      winProd,
      winPayroll,
      winAssets,
      validSales,
      salesRevenue,
      salesKg,
      consignmentVal,
      returnedSalesVal,
      totalOmzet,
      totalPengeluaran,
      periodCapex,
      periodOpex,
      periodPayrollTotal,
      unbookedPayroll,
      cogsFromTx,
      grossProfit,
      netProfit,
      periodDepreciation,
      cashIn,
      cashOut,
      netCashFlow,
      capIn,
      capitalReturnOut,
      totalHarvestKg,
      sellableKg,
      payrollInTx,
    };
  };

  const curr = sliceWindow(period.startDate, period.endDate);
  const prev = sliceWindow(period.prevStartDate, period.prevEndDate);

  // Cumulative balances prior to startDate & total CAPEX / Modal
  const priorWin = sliceWindow('1970-01-01', period.startDate > '1970-01-01'
    ? new Date(new Date(period.startDate).getTime() - 86400_000).toISOString().slice(0, 10)
    : '1970-01-01');
  const openingCash = period.startDate > '1970-01-01' ? priorWin.netCashFlow : 0;
  const endingCash = openingCash + curr.netCashFlow;
  const prevEndingCash = priorWin.netCashFlow;

  // CAPEX accumulated metrics across asset register
  const totalAssetCost = assets.reduce((s, a) => s + Number(a.acquisitionCost || 0), 0);
  const monthlyDepAll = computeMonthlyDepreciation(assets);
  const accumulatedDep = assets.reduce((sum, a) => {
    const acq = new Date(a.acquisitionDate || period.endDate).getTime();
    const endMs = new Date(period.endDate).getTime();
    if (!Number.isFinite(acq) || endMs < acq) return sum;
    const monthsElapsed = Math.min(
      Math.max(1, a.usefulLifeMonths || 1),
      Math.max(0, (endMs - acq) / (30 * 86400_000)),
    );
    const depPerMonth = Math.max(0, a.acquisitionCost - (a.residualValue || 0)) / Math.max(1, a.usefulLifeMonths || 1);
    return sum + depPerMonth * monthsElapsed;
  }, 0);
  const netBookValue = Math.max(0, totalAssetCost - accumulatedDep);
  const capexByCat = new Map<string, number>();
  for (const a of assets) {
    capexByCat.set(a.category || 'Lainnya', (capexByCat.get(a.category || 'Lainnya') || 0) + Number(a.acquisitionCost || 0));
  }
  const capexRecoveryTotal = profitSharing
    .filter((p) => p.status === 'approved' || p.status === 'distributed')
    .reduce((s, p) => s + Number(p.capexRecovery || 0), 0);

  // Modal & Investors (never mixed with revenue)
  const baseInvestorCapital = investors
    .filter((i) => i.status === 'active')
    .reduce((s, i) => s + Number(i.capitalInvested || 0), 0);
  const allCapIn = postedTx
    .filter((t) => inferTransactionKind(t) === 'capital_in')
    .reduce((s, t) => s + Number(t.amount || 0), 0);
  const allCapOut = postedTx
    .filter((t) => inferTransactionKind(t) === 'capital_return')
    .reduce((s, t) => s + Number(t.amount || 0), 0);
  const activeCapital = Math.max(baseInvestorCapital, allCapIn) - allCapOut;

  // Cash flow breakdown: Operating, Investing, Financing
  const operatingCash =
    curr.salesRevenue -
    curr.winSales.filter((s) => s.channel === 'tiramo_revenue' && s.paymentStatus === 'receivable').reduce((x, s) => x + Number(s.total || 0), 0) +
    curr.winTx
      .filter((t) => isRevenueTx(t) || inferTransactionKind(t) === 'receivable_collection')
      .reduce((x, t) => x + (typeof t.paidAmount === 'number' ? t.paidAmount : t.paymentStatus === 'unpaid' ? 0 : Number(t.amount || 0)), 0) -
    curr.periodOpex -
    curr.winTx
      .filter((t) => inferTransactionKind(t) === 'debt_payment' || inferTransactionKind(t) === 'cash_advance')
      .reduce((x, t) => x + Number(t.paidAmount ?? t.amount ?? 0), 0) -
    Math.max(0, curr.winPayroll.filter((p) => p.status === 'paid').reduce((x, p) => x + Number(p.netPay || 0), 0) - curr.payrollInTx);
  const investingCash = -curr.periodCapex;
  const financingCash = curr.capIn - curr.capitalReturnOut;

  // Cash balance per account
  const cashAccountMap = new Map<string, number>();
  for (const t of postedTx) {
    if (!isDateInRange(t.date, '1970-01-01', period.endDate)) continue;
    const acc = t.cashAccount || 'Kas Operasional';
    const paid = typeof t.paidAmount === 'number' ? t.paidAmount : t.paymentStatus === 'unpaid' ? 0 : Number(t.amount || 0);
    if (isCashInTx(t)) {
      cashAccountMap.set(acc, (cashAccountMap.get(acc) || 0) + paid);
    } else if (isCashOutTx(t)) {
      cashAccountMap.set(acc, (cashAccountMap.get(acc) || 0) - paid);
    }
  }

  // Daily/grouped time series inside period for charts & sparklines
  const seriesMap = new Map<
    string,
    {
      date: string;
      omzet: number;
      pengeluaran: number;
      capex: number;
      opex: number;
      profit: number;
      kasNet: number;
      upah: number;
      produksiKg: number;
      penjualanKg: number;
      modalNet: number;
    }
  >();

  const ensureDay = (d: string) => {
    const k = d.slice(0, 10);
    if (!seriesMap.has(k)) {
      seriesMap.set(k, {
        date: k,
        omzet: 0,
        pengeluaran: 0,
        capex: 0,
        opex: 0,
        profit: 0,
        kasNet: 0,
        upah: 0,
        produksiKg: 0,
        penjualanKg: 0,
        modalNet: 0,
      });
    }
    return seriesMap.get(k)!;
  };

  for (const s of curr.validSales) {
    const row = ensureDay(s.date);
    row.omzet += Number(s.total || 0);
    row.penjualanKg += Number(s.qtyKg || 0);
    if (s.paymentStatus === 'paid') row.kasNet += Number(s.total || 0);
  }
  for (const t of curr.winTx) {
    const row = ensureDay(t.date);
    const k = inferTransactionKind(t);
    const amt = Number(t.amount || 0);
    const paid = typeof t.paidAmount === 'number' ? t.paidAmount : t.paymentStatus === 'unpaid' ? 0 : amt;
    if (isRevenueTx(t) && !t.migratedFromLegacy) {
      if (t.category !== 'Penjualan Jamur' || k === 'sale') {
        row.omzet += amt;
        row.kasNet += paid;
      }
    } else if (k === 'receivable_collection') {
      row.kasNet += paid;
    } else if (isCapexTx(t)) {
      row.pengeluaran += amt;
      row.capex += amt;
      row.kasNet -= paid;
    } else if (isOpexTx(t)) {
      row.pengeluaran += amt;
      row.opex += amt;
      row.kasNet -= paid;
    } else if (k === 'debt_payment' || k === 'cash_advance') {
      row.kasNet -= paid;
    } else if (k === 'capital_in') {
      row.modalNet += amt;
      row.kasNet += paid;
    } else if (k === 'capital_return') {
      row.modalNet -= amt;
      row.kasNet -= paid;
    }
  }
  for (const p of curr.winProd) {
    const row = ensureDay(p.date);
    row.produksiKg += Number(p.harvestKg || 0);
  }
  for (const pay of curr.winPayroll) {
    const row = ensureDay(pay.date);
    row.upah += Number(pay.netPay || 0);
    row.pengeluaran += Number(pay.netPay || 0);
  }
  for (const row of seriesMap.values()) {
    row.profit = row.omzet - row.opex;
  }

  const timeSeries = Array.from(seriesMap.values()).sort((a, b) => a.date.localeCompare(b.date));

  const spark = (fn: (r: (typeof timeSeries)[number]) => number): number[] =>
    timeSeries.map(fn);

  // Budget & Payroll details
  const totalBudget = budgets.reduce((s, b) => s + Number(b.budgetAmount || 0), 0);
  const dailyWagesTotal = curr.winPayroll.reduce((s, p) => s + Number(p.baseWage || 0), 0);
  const kgIncentiveTotal = curr.winPayroll.reduce((s, p) => s + Number(p.kgIncentive || 0), 0);
  const bonusOtTotal = curr.winPayroll.reduce((s, p) => s + Number(p.overtime || 0) + Number(p.bonus || 0), 0);
  const paidPayrollAmt = curr.winPayroll.filter((p) => p.status === 'paid').reduce((s, p) => s + Number(p.netPay || 0), 0);
  const unpaidPayrollAmt = curr.winPayroll.filter((p) => p.status !== 'paid').reduce((s, p) => s + Number(p.netPay || 0), 0);
  const uniqueWorkerCount = new Set(curr.winPayroll.map((p) => p.employeeId || p.employeeName)).size;

  const profitMargin = curr.totalOmzet > 0 ? (curr.netProfit / curr.totalOmzet) * 100 : 0;

  const kumbungYieldMap = new Map<string, number>();
  for (const p of curr.winProd) {
    kumbungYieldMap.set(p.kumbung || 'Umum', (kumbungYieldMap.get(p.kumbung || 'Umum') || 0) + Number(p.harvestKg || 0));
  }

  const cards: DashboardCardMetric[] = [
    {
      id: 'total_omzet',
      title: 'Total Omzet',
      value: curr.totalOmzet,
      previousValue: prev.totalOmzet,
      deltaPct: pctChange(curr.totalOmzet, prev.totalOmzet),
      unit: 'IDR',
      tone: 'positive',
      dataSource: 'Penjualan (Tiramo Revenue) & Transaksi Pemasukan Posted',
      subtitle: `Periode ${period.startDate} s/d ${period.endDate}`,
      sparkline: spark((r) => r.omzet),
      details: [
        { label: 'Penjualan Aktual (Omzet Usaha)', value: fmtIdrInline(curr.salesRevenue) },
        { label: 'Pemasukan Buku Kas Lainnya', value: fmtIdrInline(curr.totalOmzet - curr.salesRevenue) },
        { label: 'Nilai Konsinyasi (Terpisah)', value: fmtIdrInline(curr.consignmentVal) },
        { label: 'Retur Penjualan (Dikecualikan)', value: fmtIdrInline(curr.returnedSalesVal) },
      ],
      drilldownTab: 'statistik_penjualan',
      drilldownLabel: 'Buka Analisis Penjualan',
    },
    {
      id: 'total_pengeluaran',
      title: 'Total Pengeluaran',
      value: curr.totalPengeluaran,
      previousValue: prev.totalPengeluaran,
      deltaPct: pctChange(curr.totalPengeluaran, prev.totalPengeluaran),
      unit: 'IDR',
      tone: curr.totalPengeluaran > curr.totalOmzet && curr.totalOmzet > 0 ? 'warning' : 'neutral',
      dataSource: 'Transaksi Pengeluaran/Pembelian, CAPEX & Slip Upah',
      subtitle: 'OPEX + CAPEX + Upah belum terduplikasi',
      sparkline: spark((r) => r.pengeluaran),
      details: [
        { label: 'OPEX Periode', value: fmtIdrInline(curr.periodOpex) },
        { label: 'Belanja CAPEX Periode', value: fmtIdrInline(curr.periodCapex) },
        { label: 'Upah Belum Dibukukan di Transaksi', value: fmtIdrInline(curr.unbookedPayroll) },
        { label: 'Periode Sebelumnya', value: fmtIdrInline(prev.totalPengeluaran) },
      ],
      drilldownTab: 'finance',
      drilldownLabel: 'Buka Daftar Transaksi',
    },
    {
      id: 'capex',
      title: 'Pengeluaran CAPEX',
      value: curr.periodCapex,
      previousValue: prev.periodCapex,
      deltaPct: pctChange(curr.periodCapex, prev.periodCapex),
      unit: 'IDR',
      tone: 'neutral',
      dataSource: 'Register Aset Tetap & Transaksi CAPEX',
      subtitle: `Total Aset Terdaftar: ${fmtIdrInline(totalAssetCost)}`,
      sparkline: spark((r) => r.capex),
      details: [
        { label: 'CAPEX Periode Dipilih', value: fmtIdrInline(curr.periodCapex) },
        { label: 'Total Nilai Perolehan Aset (Kumulatif)', value: fmtIdrInline(totalAssetCost) },
        { label: 'Akumulasi Penyusutan s/d Akhir Periode', value: fmtIdrInline(accumulatedDep) },
        { label: 'Nilai Buku Bersih Aset (NBV)', value: fmtIdrInline(netBookValue) },
        { label: 'Penyusutan Bulanan Berjalan', value: fmtIdrInline(monthlyDepAll) },
        { label: 'Pemulihan CAPEX (Profit Sharing)', value: fmtIdrInline(capexRecoveryTotal) },
        ...Array.from(capexByCat.entries()).slice(0, 3).map(([cat, val]) => ({
          label: `Kategori: ${cat}`,
          value: fmtIdrInline(val),
        })),
      ],
      drilldownTab: 'finance_capex',
      drilldownLabel: 'Buka Modul CAPEX & Aset',
    },
    {
      id: 'total_modal',
      title: 'Total Modal',
      value: activeCapital,
      previousValue: Math.max(0, activeCapital - (curr.capIn - curr.capitalReturnOut)),
      deltaPct: pctChange(curr.capIn - curr.capitalReturnOut, Math.max(1, activeCapital)),
      unit: 'IDR',
      tone: 'positive',
      dataSource: 'Investor Register & Transaksi Modal (Terpisah dari Omzet)',
      subtitle: `${investors.filter((i) => i.status === 'active').length} investor aktif`,
      sparkline: spark((r) => r.modalNet),
      restrictedForInvestor: true,
      details: [
        { label: 'Modal Investor Terdaftar', value: fmtIdrInline(baseInvestorCapital) },
        { label: 'Penambahan Modal Periode', value: fmtIdrInline(curr.capIn) },
        { label: 'Pengembalian Modal Periode', value: fmtIdrInline(curr.capitalReturnOut) },
        { label: 'Modal Aktif Saat Ini', value: fmtIdrInline(activeCapital) },
        ...investors
          .filter((i) => i.status === 'active')
          .slice(0, 5)
          .map((inv) => ({
            label: `${inv.name} (${inv.ownershipPct}%)`,
            value: fmtIdrInline(inv.capitalInvested),
          })),
      ],
      drilldownTab: 'investors',
      drilldownLabel: 'Buka Manajemen Investor',
    },
    {
      id: 'keuntungan_rugi',
      title: 'Keuntungan / Kerugian',
      value: curr.netProfit,
      previousValue: prev.netProfit,
      deltaPct: pctChange(curr.netProfit, prev.netProfit),
      unit: 'IDR',
      tone: curr.netProfit >= 0 ? 'positive' : 'danger',
      dataSource: 'Laporan Laba Rugi Periode (Omzet - HPP/OPEX - Penyusutan)',
      subtitle: `Margin Bersih: ${profitMargin.toFixed(1)}%`,
      sparkline: spark((r) => r.profit),
      details: [
        { label: 'Pendapatan Periode', value: fmtIdrInline(curr.totalOmzet) },
        { label: 'Biaya Produksi / HPP Langsung', value: fmtIdrInline(curr.cogsFromTx + curr.unbookedPayroll) },
        { label: 'Laba Kotor (Gross Profit)', value: fmtIdrInline(curr.grossProfit) },
        { label: 'OPEX & Beban Operasional', value: fmtIdrInline(curr.periodOpex) },
        { label: 'Estimasi Penyusutan Periode', value: fmtIdrInline(curr.periodDepreciation) },
        { label: 'Laba / Rugi Bersih', value: fmtIdrInline(curr.netProfit) },
      ],
      drilldownTab: 'akuntansi_laba_rugi',
      drilldownLabel: 'Buka Laporan Laba Rugi',
    },
    {
      id: 'saldo_kas',
      title: 'Saldo Kas',
      value: endingCash,
      previousValue: prevEndingCash,
      deltaPct: pctChange(endingCash, prevEndingCash),
      unit: 'IDR',
      tone: endingCash >= 0 ? 'positive' : 'danger',
      dataSource: 'Arus Kas Riil Tervalidasi (Bukan Laba Akuntansi)',
      subtitle: `Kas Masuk: ${fmtIdrInline(curr.cashIn)}`,
      sparkline: spark((r) => r.kasNet),
      details: [
        { label: 'Saldo Awal Periode', value: fmtIdrInline(openingCash) },
        { label: 'Arus Kas Operasi (Bersih)', value: fmtIdrInline(operatingCash) },
        { label: 'Arus Kas Investasi (CAPEX)', value: fmtIdrInline(investingCash) },
        { label: 'Arus Kas Pendanaan (Modal)', value: fmtIdrInline(financingCash) },
        { label: 'Total Kas Masuk Periode', value: fmtIdrInline(curr.cashIn) },
        { label: 'Total Kas Keluar Periode', value: fmtIdrInline(curr.cashOut) },
        { label: 'Saldo Akhir Kas', value: fmtIdrInline(endingCash) },
        ...Array.from(cashAccountMap.entries()).map(([acc, bal]) => ({
          label: `Akun: ${acc}`,
          value: fmtIdrInline(bal),
        })),
      ],
      drilldownTab: 'akuntansi_arus_kas',
      drilldownLabel: 'Buka Laporan Arus Kas',
    },
    {
      id: 'upah_pekerja',
      title: 'Total Upah Pekerja',
      value: curr.periodPayrollTotal,
      previousValue: prev.periodPayrollTotal,
      deltaPct: pctChange(curr.periodPayrollTotal, prev.periodPayrollTotal),
      unit: 'IDR',
      tone: 'neutral',
      dataSource: 'Absensi & Slip Upah Periode',
      subtitle: `${uniqueWorkerCount} pekerja · ${curr.winPayroll.length} slip`,
      sparkline: spark((r) => r.upah),
      restrictedForInvestor: true,
      details: [
        { label: 'Total Upah Periode', value: fmtIdrInline(curr.periodPayrollTotal) },
        { label: 'Upah Harian Pokok', value: fmtIdrInline(dailyWagesTotal) },
        { label: 'Upah Berbasis Hasil (per kg)', value: fmtIdrInline(kgIncentiveTotal) },
        { label: 'Lembur & Bonus', value: fmtIdrInline(bonusOtTotal) },
        { label: 'Sudah Dibayarkan (Paid)', value: fmtIdrInline(paidPayrollAmt) },
        { label: 'Belum Dibayarkan (Utang Upah)', value: fmtIdrInline(unpaidPayrollAmt) },
      ],
      drilldownTab: 'production_payroll',
      drilldownLabel: 'Buka Absensi & Penggajian',
    },
    {
      id: 'total_produksi',
      title: 'Total Produksi',
      value: curr.totalHarvestKg,
      previousValue: prev.totalHarvestKg,
      deltaPct: pctChange(curr.totalHarvestKg, prev.totalHarvestKg),
      unit: 'KG',
      tone: 'positive',
      dataSource: 'Catatan Panen Kumbung & QC',
      subtitle: `Layak jual: ${fmtKgInline(curr.sellableKg)}`,
      sparkline: spark((r) => r.produksiKg),
      details: [
        { label: 'Total Panen Aktual', value: fmtKgInline(curr.totalHarvestKg) },
        { label: 'Panen Layak Jual (Grade A/B/C)', value: fmtKgInline(curr.sellableKg) },
        { label: 'Susut / Afkir / Rusak', value: fmtKgInline(Math.max(0, curr.totalHarvestKg - curr.sellableKg)) },
        ...Array.from(kumbungYieldMap.entries()).slice(0, 4).map(([k, kg]) => ({
          label: `Lokasi: ${k}`,
          value: fmtKgInline(kg),
        })),
      ],
      drilldownTab: 'statistik_produksi',
      drilldownLabel: 'Buka Analisis Produksi',
    },
    {
      id: 'total_penjualan',
      title: 'Total Penjualan',
      value: curr.salesKg,
      previousValue: prev.salesKg,
      deltaPct: pctChange(curr.salesKg, prev.salesKg),
      unit: 'KG',
      tone: 'positive',
      dataSource: 'Data Penjualan & Invoice Aktif',
      subtitle: `${curr.validSales.length} transaksi penjualan`,
      sparkline: spark((r) => r.penjualanKg),
      details: [
        { label: 'Volume Penjualan Aktual', value: fmtKgInline(curr.salesKg) },
        { label: 'Jumlah Invoice Valid', value: `${curr.validSales.length} invoice` },
        { label: 'Nilai Penjualan Lunas', value: fmtIdrInline(curr.validSales.filter((s) => s.paymentStatus === 'paid').reduce((x, s) => x + s.total, 0)) },
        { label: 'Piutang Penjualan', value: fmtIdrInline(curr.validSales.filter((s) => s.paymentStatus === 'receivable').reduce((x, s) => x + s.total, 0)) },
      ],
      drilldownTab: 'sales_inventory',
      drilldownLabel: 'Buka Penjualan & Invoice',
    },
    {
      id: 'total_opex',
      title: 'Total OPEX',
      value: curr.periodOpex,
      previousValue: prev.periodOpex,
      deltaPct: pctChange(curr.periodOpex, prev.periodOpex),
      unit: 'IDR',
      tone: totalBudget > 0 && curr.periodOpex > totalBudget ? 'danger' : 'neutral',
      dataSource: 'Transaksi Pengeluaran Non-CAPEX & Anggaran OPEX',
      subtitle: totalBudget > 0 ? `Anggaran: ${fmtIdrInline(totalBudget)}` : 'Tanpa anggaran aktif',
      sparkline: spark((r) => r.opex),
      details: [
        { label: 'Realisasi OPEX Periode', value: fmtIdrInline(curr.periodOpex) },
        { label: 'Total Anggaran Terdaftar', value: fmtIdrInline(totalBudget) },
        { label: 'Sisa / Varians Anggaran', value: fmtIdrInline(totalBudget - curr.periodOpex) },
        {
          label: 'OPEX per KG Panen',
          value: curr.totalHarvestKg > 0 ? fmtIdrInline(curr.periodOpex / curr.totalHarvestKg) : 'Belum ada panen',
        },
      ],
      drilldownTab: 'finance_opex',
      drilldownLabel: 'Buka OPEX & Anggaran',
    },
  ];

  return {
    cards,
    timeSeries,
    lastUpdatedLabel: new Date().toLocaleString('id-ID'),
  };
}

// ---------------------------------------------------------------------------
// Double-Entry Accounting Statements (Ledger, Trial Balance, P&L, Balance Sheet, Cash Flow, AR/AP)
// ---------------------------------------------------------------------------

export interface TrialBalanceRow {
  accountCode: string;
  accountName: string;
  debit: number;
  credit: number;
  balance: number;
}

export function computeTrialBalance(journals: JournalEntry[]): TrialBalanceRow[] {
  const map = new Map<string, TrialBalanceRow>();
  for (const j of journals) {
    if (j.status === 'reversed' || j.status === 'draft') continue;
    for (const line of j.lines || []) {
      const key = `${line.accountCode}|${line.accountName}`;
      const existing = map.get(key) || {
        accountCode: line.accountCode || '0000',
        accountName: line.accountName || 'Akun Tanpa Nama',
        debit: 0,
        credit: 0,
        balance: 0,
      };
      existing.debit += Number(line.debit || 0);
      existing.credit += Number(line.credit || 0);
      existing.balance = existing.debit - existing.credit;
      map.set(key, existing);
    }
  }
  return Array.from(map.values()).sort((a, b) => a.accountCode.localeCompare(b.accountCode));
}

export function computeReceivablesAndPayables(params: {
  transactions: TransactionRecord[];
  sales: SaleRecord[];
  payroll: PayrollRecord[];
}) {
  const { transactions, sales, payroll } = params;
  const activeTx = transactions.filter((t) => t.status === 'posted');

  const txReceivables = activeTx
    .filter((t) => {
      return isReceivableOriginTx(t) && (t.paymentStatus === 'unpaid' || t.paymentStatus === 'partial' || t.paymentStatus === 'overdue');
    })
    .map((t) => ({
      id: t.id,
      source: 'transaction' as const,
      date: t.date,
      dueDate: t.dueDate || '',
      ref: t.txNumber || t.invoiceRef || t.id,
      party: t.partyName || t.relatedParty || '-',
      total: Number(t.amount || 0),
      paid: Number(t.paidAmount || 0),
      remaining: typeof t.remainingAmount === 'number' ? t.remainingAmount : Math.max(0, Number(t.amount || 0) - Number(t.paidAmount || 0)),
      status: t.paymentStatus || 'unpaid',
      description: t.description,
    }));

  const saleReceivables = sales
    .filter((s) => s.channel === 'tiramo_revenue' && s.paymentStatus === 'receivable')
    .map((s) => ({
      id: s.id,
      source: 'sale' as const,
      date: s.date,
      dueDate: '',
      ref: s.invoiceNumber,
      party: s.customerName,
      total: Number(s.total || 0),
      paid: 0,
      remaining: Number(s.total || 0),
      status: 'unpaid' as const,
      description: `${s.product} (${s.qtyKg} kg)`,
    }));

  const txPayables = activeTx
    .filter((t) => {
      return isPayableOriginTx(t) && (t.paymentStatus === 'unpaid' || t.paymentStatus === 'partial' || t.paymentStatus === 'overdue');
    })
    .map((t) => ({
      id: t.id,
      source: 'transaction' as const,
      date: t.date,
      dueDate: t.dueDate || '',
      ref: t.txNumber || t.invoiceRef || t.id,
      party: t.partyName || t.relatedParty || '-',
      total: Number(t.amount || 0),
      paid: Number(t.paidAmount || 0),
      remaining: typeof t.remainingAmount === 'number' ? t.remainingAmount : Math.max(0, Number(t.amount || 0) - Number(t.paidAmount || 0)),
      status: t.paymentStatus || 'unpaid',
      description: t.description,
    }));

  const payrollPayables = payroll
    .filter((p) => p.status === 'pending')
    .map((p) => ({
      id: p.id,
      source: 'payroll' as const,
      date: p.date,
      dueDate: '',
      ref: `PAY-${p.id.slice(-5).toUpperCase()}`,
      party: p.employeeName,
      total: Number(p.netPay || 0),
      paid: 0,
      remaining: Number(p.netPay || 0),
      status: 'unpaid' as const,
      description: `Slip upah (${p.harvestKg} kg / ${p.hoursWorked} jam)`,
    }));

  const receivables = [...txReceivables, ...saleReceivables];
  const payables = [...txPayables, ...payrollPayables];
  return {
    receivables,
    payables,
    totalReceivables: receivables.reduce((s, r) => s + r.remaining, 0),
    totalPayables: payables.reduce((s, r) => s + r.remaining, 0),
  };
}

