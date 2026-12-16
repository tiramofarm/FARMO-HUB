import type {
  AssetRecord,
  BaglogBatch,
  ClimateRecord,
  InvestorRecord,
  OpexBudget,
  PayrollRecord,
  ProductionRecord,
  ProfitSharingAllocation,
  SaleRecord,
  TransactionRecord,
} from '../types/farmo';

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

  const otherIncome = transactions
    .filter((t) => t.type === 'income' && t.category !== 'Penjualan Jamur' && t.status !== 'reversed')
    .reduce((sum, t) => sum + Number(t.amount || 0), 0);

  const totalRevenue = salesRevenue + otherIncome;

  const expenseTxs = transactions.filter((t) => t.type === 'expense' && t.status !== 'reversed');
  const totalCapexSpent = expenseTxs
    .filter((t) => t.category.toLowerCase().includes('capex') || t.category.toLowerCase().includes('aset'))
    .reduce((sum, t) => sum + Number(t.amount || 0), 0);

  const totalOpex = expenseTxs
    .filter((t) => !t.category.toLowerCase().includes('capex') && !t.category.toLowerCase().includes('aset'))
    .reduce((sum, t) => sum + Number(t.amount || 0), 0);

  const totalPayroll = payroll.reduce((sum, p) => sum + Number(p.netPay || 0), 0);
  const monthlyDepreciation = computeMonthlyDepreciation(assets);

  const totalHarvestKg = production.reduce((sum, p) => sum + Number(p.harvestKg || 0), 0);
  const sellableHarvestKg = production.reduce(
    (sum, p) => sum + Number(p.gradeAKg || 0) + Number(p.gradeBKg || 0) + Number(p.gradeCKg || 0),
    0
  );

  // Avoid double counting: include payroll only if not already booked in expense transactions under Gaji/Upah
  const payrollBookedInTx = expenseTxs
    .filter((t) => t.category.toLowerCase().includes('upah') || t.category.toLowerCase().includes('gaji'))
    .reduce((sum, t) => sum + Number(t.amount || 0), 0);
  const unbookedPayroll = Math.max(0, totalPayroll - payrollBookedInTx);

  const operatingCosts = totalOpex + unbookedPayroll;
  const grossProfit = totalRevenue - operatingCosts;
  const netProfit = grossProfit - monthlyDepreciation;

  const cashIn =
    sales
      .filter((s) => s.channel === 'tiramo_revenue' && s.paymentStatus === 'paid')
      .reduce((sum, s) => sum + Number(s.total || 0), 0) + otherIncome;
  const cashOut = totalOpex + totalCapexSpent + unbookedPayroll;
  const cashBalance = cashIn - cashOut;

  const receivables = sales
    .filter((s) => s.channel === 'tiramo_revenue' && s.paymentStatus === 'receivable')
    .reduce((sum, s) => sum + Number(s.total || 0), 0);

  const payables = payroll
    .filter((p) => p.status === 'pending')
    .reduce((sum, p) => sum + Number(p.netPay || 0), 0);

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
