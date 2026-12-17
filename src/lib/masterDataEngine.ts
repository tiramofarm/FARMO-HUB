import {
  DEFAULT_ACCOUNTING_CATEGORIES,
  DEFAULT_ACCOUNTING_TX_TYPES,
  LEGACY_SUPERSEDED_TXTYPE_IDS,
  inferTransactionKind,
  inferTransactionTypeCode,
  isOpexTx,
  isPayableOriginTx,
  isReceivableOriginTx,
} from './accountingConfig';
import type {
  AssetRecord,
  BaglogBatch,
  CustomerRecord,
  EmployeeRecord,
  InvestorRecord,
  MasterCategoryRecord,
  MasterCycleRecord,
  MasterItem,
  MasterOwnerRecord,
  MasterPaymentMethodRecord,
  MasterPaymentStatusRecord,
  MasterProfitSharingPolicyRecord,
  MasterSaleSchemeRecord,
  MasterTxTypeRecord,
  PayrollRecord,
  ProductionRecord,
  ProfitSharingCycle,
  PurchaseOrder,
  SaleRecord,
  SupplierRecord,
  TransactionKind,
  TransactionRecord,
} from '../types/farmo';

export const DEFAULT_PAYMENT_METHODS: MasterPaymentMethodRecord[] = [
  {
    id: 'pm_tunai',
    code: 'CASH',
    name: 'Tunai',
    channelType: 'Tunai',
    cashAccount: 'Kas Operasional',
    active: true,
    notes: 'Pembayaran tunai langsung melalui kas fisik.',
  },
  {
    id: 'pm_transfer',
    code: 'BANK_TRF',
    name: 'Transfer Bank',
    channelType: 'Transfer Bank',
    cashAccount: 'Bank Usaha',
    active: true,
    notes: 'Transfer antarbank / virtual account perusahaan.',
  },
  {
    id: 'pm_qris',
    code: 'QRIS',
    name: 'QRIS',
    channelType: 'QRIS',
    cashAccount: 'Bank Usaha',
    active: true,
    notes: 'Pembayaran QRIS merchant tenant.',
  },
  {
    id: 'pm_ewallet',
    code: 'EWALLET',
    name: 'E-Wallet',
    channelType: 'E-Wallet',
    cashAccount: 'Bank Usaha',
    active: true,
    notes: 'Dompet digital (GoPay, OVO, DANA, ShopeePay).',
  },
  {
    id: 'pm_digital',
    code: 'DIGITAL',
    name: 'Pembayaran Digital',
    channelType: 'Digital',
    cashAccount: 'Bank Usaha',
    active: true,
    notes: 'Gateway pembayaran digital / kartu.',
  },
  {
    id: 'pm_kredit',
    code: 'TEMPO',
    name: 'Kredit / Tempo',
    channelType: 'Kredit / Tempo',
    cashAccount: 'Kas Operasional',
    active: true,
    notes: 'Menimbulkan piutang/utang sesuai tanggal jatuh tempo.',
  },
];

export const SYSTEM_PAYMENT_STATUSES: MasterPaymentStatusRecord[] = [
  {
    id: 'ps_unpaid',
    code: 'unpaid',
    name: 'Belum Dibayar',
    systemLocked: true,
    active: true,
    description: 'Tagihan/kewajiban baru tercatat tanpa pembayaran masuk/keluar.',
  },
  {
    id: 'ps_partial',
    code: 'partial',
    name: 'Dibayar Sebagian',
    systemLocked: true,
    active: true,
    description: 'Sebagian nilai transaksi sudah dibayar dan menyisakan saldo tagihan.',
  },
  {
    id: 'ps_paid',
    code: 'paid',
    name: 'Lunas',
    systemLocked: true,
    active: true,
    description: 'Seluruh kewajiban atau piutang telah dibayar penuh.',
  },
  {
    id: 'ps_due_soon',
    code: 'due_soon',
    name: 'Jatuh Tempo',
    systemLocked: true,
    active: true,
    description: 'Tagihan mencapai tanggal jatuh tempo pembayaran.',
  },
  {
    id: 'ps_overdue',
    code: 'overdue',
    name: 'Terlambat',
    systemLocked: true,
    active: true,
    description: 'Pembayaran melewati tanggal jatuh tempo yang ditetapkan.',
  },
  {
    id: 'ps_cancelled',
    code: 'cancelled',
    name: 'Dibatalkan',
    systemLocked: true,
    active: true,
    description: 'Transaksi dibatalkan / direversal melalui jurnal koreksi.',
  },
];

export const DEFAULT_SALE_SCHEMES: MasterSaleSchemeRecord[] = [
  {
    id: 'scheme_retail_a',
    code: 'SCH-RET-A',
    salesType: 'Penjualan Reguler',
    productName: 'Jamur Tiram Putih Grade A',
    unit: 'kg',
    standardPrice: 16000,
    minPrice: 14000,
    maxPrice: 20000,
    effectiveFrom: '2025-01-01',
    active: true,
    notes: 'Harga standar penjualan reguler Grade A.',
  },
  {
    id: 'scheme_grosir_a',
    code: 'SCH-GRO-A',
    salesType: 'Grosir / Agen',
    productName: 'Jamur Tiram Putih Grade A',
    unit: 'kg',
    standardPrice: 14000,
    minPrice: 12500,
    maxPrice: 17000,
    effectiveFrom: '2025-01-01',
    active: true,
    notes: 'Skema harga khusus pembelian partai besar / agen.',
  },
  {
    id: 'scheme_reg_b',
    code: 'SCH-RET-B',
    salesType: 'Penjualan Reguler',
    productName: 'Jamur Tiram Putih Grade B',
    unit: 'kg',
    standardPrice: 12000,
    minPrice: 10000,
    maxPrice: 15000,
    effectiveFrom: '2025-01-01',
    active: true,
    notes: 'Harga standar produk Grade B.',
  },
  {
    id: 'scheme_konsinyasi',
    code: 'SCH-KON-A',
    salesType: 'Konsinyasi',
    productName: 'Jamur Tiram Putih Grade A',
    unit: 'kg',
    standardPrice: 15000,
    minPrice: 13000,
    maxPrice: 18000,
    effectiveFrom: '2025-01-01',
    active: true,
    notes: 'Skema konsinyasi mitra toko/pasar.',
  },
];

export const DEFAULT_PROFIT_SHARING_POLICY: MasterProfitSharingPolicyRecord = {
  id: 'ps_policy_default',
  basis: 'net_profit_after_depreciation',
  retainedEarningsPct: 20,
  capexRecoveryMode: 'none',
  capexRecoveryValue: 0,
  depreciationPolicy: 'straight_line_included',
  zakatEnabled: true,
  otherObligationsDesc: '',
  otherObligationsAmount: 0,
  distributionPeriod: 'Bulanan',
  effectiveFrom: '2025-01-01',
  approvalMechanism: 'Tenant Admin + Finance',
  history: [],
};

function safeParseJson<T>(raw: string): Partial<T> | null {
  try {
    return JSON.parse(raw) as Partial<T>;
  } catch {
    return null;
  }
}

export function extractMasterTxTypes(
  masterItems: MasterItem[],
  options?: { includeArchived?: boolean },
): MasterTxTypeRecord[] {
  const includeArchived = Boolean(options?.includeArchived);
  const customDocs = masterItems.filter((m) => m.itemType === 'tx_type');
  const defaults: MasterTxTypeRecord[] = DEFAULT_ACCOUNTING_TX_TYPES.map((t) => ({
    id: t.id || `txtype_${t.code}`,
    code: t.code,
    name: t.label,
    description: t.description,
    group: t.group,
    kind: t.kind,
    affectsCash: t.kind !== 'adjustment',
    affectsPnl: t.kind === 'sale' || t.kind === 'opex',
    affectsAsset: t.kind === 'capex' || t.kind === 'cash_advance' || t.kind === 'receivable_collection' || t.kind === 'sale',
    affectsLiability: t.kind === 'debt_payment' || t.kind === 'capex' || t.kind === 'opex',
    affectsEquity: t.kind === 'capital_in' || t.kind === 'capital_return',
    debitAccountCode: t.debitAccountCode,
    debitAccountName: t.debitAccountName,
    creditAccountCode: t.creditAccountCode,
    creditAccountName: t.creditAccountName,
    requiresDescription: t.requiresDescription,
    requiresParty: t.requiresParty,
    active: t.active,
    archived: false,
    deleted: false,
    systemDefault: true,
    history: [],
  }));

  const map = new Map<string, MasterTxTypeRecord>();
  for (const d of defaults) map.set(d.id, d);

  for (const m of customDocs) {
    // Skip superseded legacy 8-type default overrides unless explicitly requesting archived/historical lookup
    if (LEGACY_SUPERSEDED_TXTYPE_IDS.has(m.id) && !includeArchived) {
      continue;
    }
    const parsed = safeParseJson<MasterTxTypeRecord>(m.meta);
    const existingDef = map.get(m.id);
    const kind = (parsed?.kind || existingDef?.kind || (m.subType as TransactionKind) || 'opex') as TransactionKind;
    const isArchived = Boolean(parsed?.archived || parsed?.deleted);
    if (isArchived && !includeArchived) {
      map.delete(m.id);
      continue;
    }
    map.set(m.id, {
      id: m.id,
      code: (m.code || parsed?.code || existingDef?.code || m.id.toUpperCase()).trim().toUpperCase(),
      name: m.name || parsed?.name || existingDef?.name || m.code,
      description: parsed?.description ?? existingDef?.description ?? '',
      group: parsed?.group || existingDef?.group || 'OPEX',
      kind,
      affectsCash: parsed?.affectsCash ?? existingDef?.affectsCash ?? (kind !== 'adjustment'),
      affectsPnl: parsed?.affectsPnl ?? existingDef?.affectsPnl ?? (kind === 'sale' || kind === 'opex' || kind === 'income' || kind === 'expense'),
      affectsAsset: parsed?.affectsAsset ?? existingDef?.affectsAsset ?? false,
      affectsLiability: parsed?.affectsLiability ?? existingDef?.affectsLiability ?? false,
      affectsEquity: parsed?.affectsEquity ?? existingDef?.affectsEquity ?? (kind === 'capital_in' || kind === 'capital_return'),
      debitAccountCode: parsed?.debitAccountCode || existingDef?.debitAccountCode || '5201',
      debitAccountName: parsed?.debitAccountName || existingDef?.debitAccountName || 'Akun Debit',
      creditAccountCode: parsed?.creditAccountCode || existingDef?.creditAccountCode || '1101',
      creditAccountName: parsed?.creditAccountName || existingDef?.creditAccountName || 'Akun Kredit',
      requiresDescription: parsed?.requiresDescription ?? existingDef?.requiresDescription ?? false,
      requiresParty: parsed?.requiresParty ?? existingDef?.requiresParty ?? false,
      active: isArchived ? false : m.active,
      archived: isArchived,
      deleted: Boolean(parsed?.deleted),
      deletedAt: parsed?.deletedAt,
      deletedBy: parsed?.deletedBy,
      systemDefault: existingDef ? true : (parsed?.systemDefault ?? false),
      history: parsed?.history ?? [],
    });
  }
  return Array.from(map.values());
}

export function extractMasterCategories(masterItems: MasterItem[]): MasterCategoryRecord[] {
  const customDocs = masterItems.filter((m) => m.itemType === 'category');
  const defaults: MasterCategoryRecord[] = DEFAULT_ACCOUNTING_CATEGORIES.map((c, idx) => ({
    id: `cat_def_${idx + 1}`,
    code: `CAT-${String(idx + 1).padStart(2, '0')}`,
    name: c.name,
    parentCategory:
      c.applicableKinds.includes('sale') || c.applicableKinds.includes('income')
        ? 'Pendapatan'
        : c.applicableKinds.includes('capex') || c.name.toLowerCase().includes('capex')
          ? 'CAPEX & Aset'
          : c.applicableKinds.includes('capital_in') || c.applicableKinds.includes('capital_return')
            ? 'Modal'
            : c.applicableKinds.includes('cash_advance') || c.applicableKinds.includes('receivable_collection')
              ? 'Piutang & Kasbon'
              : c.applicableKinds.includes('debt_payment')
                ? 'Utang Usaha'
                : c.applicableKinds.includes('adjustment')
                  ? 'Rekonsiliasi'
                  : 'Operasional',
    applicableKinds: c.applicableKinds,
    accountCode: c.applicableKinds.includes('sale')
      ? '4101'
      : c.applicableKinds.includes('receivable_collection')
        ? '1201'
        : c.applicableKinds.includes('cash_advance')
          ? '1202'
          : c.applicableKinds.includes('debt_payment')
            ? '2101'
            : c.applicableKinds.includes('capex') || c.name.toLowerCase().includes('capex')
              ? '1501'
              : c.applicableKinds.includes('capital_in')
                ? '3101'
                : c.applicableKinds.includes('capital_return')
                  ? '3102'
                  : c.applicableKinds.includes('adjustment')
                    ? '5901'
                    : '5201',
    accountName: c.name,
    active: c.active,
    history: [],
  }));

  const byName = new Map<string, MasterCategoryRecord>();
  for (const d of defaults) byName.set(d.name.toLowerCase(), d);

  for (const m of customDocs) {
    const parsed = safeParseJson<MasterCategoryRecord>(m.meta);
    const kindList = parsed?.applicableKinds?.length
      ? parsed.applicableKinds
      : ([(m.subType as TransactionKind) || 'expense'] as TransactionKind[]);
    byName.set(m.name.toLowerCase(), {
      id: m.id,
      code: m.code || parsed?.code || 'CAT-USR',
      name: m.name,
      parentCategory: parsed?.parentCategory || 'Umum',
      applicableKinds: kindList,
      accountCode: parsed?.accountCode || '5201',
      accountName: parsed?.accountName || m.name,
      active: m.active,
      history: parsed?.history ?? [],
    });
  }
  return Array.from(byName.values());
}

export function extractMasterSaleSchemes(masterItems: MasterItem[]): MasterSaleSchemeRecord[] {
  const customDocs = masterItems.filter((m) => m.itemType === 'sale_scheme');
  const map = new Map<string, MasterSaleSchemeRecord>();
  for (const d of DEFAULT_SALE_SCHEMES) map.set(d.id, d);

  for (const m of customDocs) {
    const parsed = safeParseJson<MasterSaleSchemeRecord>(m.meta);
    map.set(m.id, {
      id: m.id,
      code: m.code || parsed?.code || 'SCH',
      salesType: parsed?.salesType || m.subType || 'Penjualan Reguler',
      productName: parsed?.productName || m.name,
      unit: parsed?.unit || 'kg',
      standardPrice: Number(parsed?.standardPrice || 0),
      minPrice: parsed?.minPrice !== undefined ? Number(parsed.minPrice) : undefined,
      maxPrice: parsed?.maxPrice !== undefined ? Number(parsed.maxPrice) : undefined,
      effectiveFrom: parsed?.effectiveFrom || '2025-01-01',
      effectiveTo: parsed?.effectiveTo || '',
      active: m.active,
      notes: parsed?.notes || '',
      priceHistory: parsed?.priceHistory ?? [],
    });
  }
  return Array.from(map.values());
}

export function extractMasterPaymentMethods(masterItems: MasterItem[]): MasterPaymentMethodRecord[] {
  const customDocs = masterItems.filter((m) => m.itemType === 'payment_method');
  const map = new Map<string, MasterPaymentMethodRecord>();
  for (const d of DEFAULT_PAYMENT_METHODS) map.set(d.id, d);

  for (const m of customDocs) {
    const parsed = safeParseJson<MasterPaymentMethodRecord>(m.meta);
    map.set(m.id, {
      id: m.id,
      code: m.code || parsed?.code || 'PM',
      name: m.name,
      channelType: parsed?.channelType || (m.subType as MasterPaymentMethodRecord['channelType']) || 'Lainnya',
      cashAccount: parsed?.cashAccount || 'Kas Operasional',
      active: m.active,
      notes: parsed?.notes || '',
    });
  }
  return Array.from(map.values());
}

export function extractMasterPaymentStatuses(masterItems: MasterItem[]): MasterPaymentStatusRecord[] {
  const customDocs = masterItems.filter((m) => m.itemType === 'payment_status');
  const map = new Map<string, MasterPaymentStatusRecord>();
  for (const d of SYSTEM_PAYMENT_STATUSES) map.set(d.id, d);

  for (const m of customDocs) {
    const parsed = safeParseJson<MasterPaymentStatusRecord>(m.meta);
    if (!parsed?.code) continue;
    map.set(m.id, {
      id: m.id,
      code: parsed.code,
      name: m.name,
      systemLocked: parsed.systemLocked ?? true,
      active: m.active,
      description: parsed.description || '',
    });
  }
  return Array.from(map.values());
}

export function extractMasterOwners(masterItems: MasterItem[]): MasterOwnerRecord[] {
  return masterItems
    .filter((m) => m.itemType === 'owner')
    .map((m) => {
      const parsed = safeParseJson<MasterOwnerRecord>(m.meta);
      return {
        id: m.id,
        ownerCode: m.code || parsed?.ownerCode || m.id.slice(-6).toUpperCase(),
        fullName: m.name || parsed?.fullName || '',
        email: parsed?.email || '',
        phone: parsed?.phone || '',
        address: parsed?.address || '',
        joinedAt: parsed?.joinedAt || '',
        agreedCapital: Number(parsed?.agreedCapital || 0),
        actualCapital: Number(parsed?.actualCapital || 0),
        ownershipPct: Number(parsed?.ownershipPct || 0),
        active: m.active,
        notes: parsed?.notes || '',
        ownershipHistory: parsed?.ownershipHistory ?? [],
      };
    });
}

export function extractMasterCycles(
  masterItems: MasterItem[],
  baglogs: BaglogBatch[],
): MasterCycleRecord[] {
  const map = new Map<string, MasterCycleRecord>();
  for (const b of baglogs) {
    const statusMap: Record<BaglogBatch['status'], MasterCycleRecord['status']> = {
      incubating: 'Persiapan',
      productive: 'Panen',
      completed: 'Selesai',
    };
    map.set(`cycle_${b.batchCode}`, {
      id: `cycle_${b.batchCode}`,
      cycleCode: b.batchCode,
      name: `Siklus ${b.batchCode} (${b.kumbungLocation})`,
      startDate: b.purchaseDate || b.kumbungEntryDate || '',
      endDate: '',
      initialBaglogs: Number(b.quantity || 0),
      activeBaglogs: Math.max(0, Number(b.quantity || 0) - Number(b.failedCount || 0) - Number(b.culledCount || 0)),
      kumbung: b.kumbungLocation || 'Kumbung 1',
      targetHarvestKg: Math.round(Number(b.quantity || 0) * 0.45),
      status: statusMap[b.status] || 'Berjalan',
      notes: b.supplier ? `Baglog: ${b.supplier}` : '',
    });
  }

  for (const m of masterItems.filter((x) => x.itemType === 'production_cycle')) {
    const parsed = safeParseJson<MasterCycleRecord>(m.meta);
    map.set(m.id, {
      id: m.id,
      cycleCode: m.code || parsed?.cycleCode || m.name,
      name: m.name,
      startDate: parsed?.startDate || '',
      endDate: parsed?.endDate || '',
      initialBaglogs: Number(parsed?.initialBaglogs || 0),
      activeBaglogs: Number(parsed?.activeBaglogs || 0),
      kumbung: parsed?.kumbung || 'Kumbung 1',
      targetHarvestKg: Number(parsed?.targetHarvestKg || 0),
      status: parsed?.status || (m.active ? 'Berjalan' : 'Selesai'),
      notes: parsed?.notes || '',
    });
  }
  return Array.from(map.values());
}

export function extractProfitSharingPolicy(masterItems: MasterItem[]): MasterProfitSharingPolicyRecord {
  const docItem = masterItems.find((m) => m.itemType === 'profit_sharing_policy' && m.active);
  if (!docItem?.meta) return DEFAULT_PROFIT_SHARING_POLICY;
  const parsed = safeParseJson<MasterProfitSharingPolicyRecord>(docItem.meta);
  if (!parsed) return DEFAULT_PROFIT_SHARING_POLICY;
  return {
    ...DEFAULT_PROFIT_SHARING_POLICY,
    ...parsed,
    id: docItem.id,
  };
}

export function resolveActiveSalePrice(
  schemes: MasterSaleSchemeRecord[],
  productName: string,
  salesType?: string,
  txDate?: string,
): MasterSaleSchemeRecord | null {
  const refDate = txDate || new Date().toISOString().slice(0, 10);
  const candidates = schemes.filter((s) => {
    if (!s.active) return false;
    if (s.productName.toLowerCase() !== productName.toLowerCase()) return false;
    if (s.effectiveFrom && refDate < s.effectiveFrom) return false;
    if (s.effectiveTo && refDate > s.effectiveTo) return false;
    return true;
  });
  if (candidates.length === 0) return null;
  if (salesType) {
    const exactType = candidates.find((c) => c.salesType.toLowerCase() === salesType.toLowerCase());
    if (exactType) return exactType;
  }
  return candidates.sort((a, b) => (b.effectiveFrom || '').localeCompare(a.effectiveFrom || ''))[0];
}

export function computeAssetDepreciationAndBookValue(asset: AssetRecord, asOfIso?: string) {
  const refDate = new Date(asOfIso || new Date().toISOString().slice(0, 10));
  const acqDate = new Date(asset.acquisitionDate || refDate.toISOString().slice(0, 10));
  const monthsTotal = Math.max(1, Number(asset.usefulLifeMonths || 1));
  const depreciable = Math.max(0, Number(asset.acquisitionCost || 0) - Number(asset.residualValue || 0));
  const monthlyDep = depreciable / monthsTotal;

  let elapsedMonths = 0;
  if (Number.isFinite(acqDate.getTime()) && refDate >= acqDate) {
    elapsedMonths =
      (refDate.getFullYear() - acqDate.getFullYear()) * 12 +
      (refDate.getMonth() - acqDate.getMonth()) +
      (refDate.getDate() >= acqDate.getDate() ? 1 : 0);
  }
  const cappedMonths = Math.min(monthsTotal, Math.max(0, elapsedMonths));
  const accumulatedDep = Math.min(depreciable, monthlyDep * cappedMonths);
  const bookValue = Math.max(Number(asset.residualValue || 0), Number(asset.acquisitionCost || 0) - accumulatedDep);

  return {
    monthlyDep: Math.round(monthlyDep),
    elapsedMonths: cappedMonths,
    accumulatedDep: Math.round(accumulatedDep),
    bookValue: Math.round(bookValue),
  };
}

export function computeCustomerReceivableBalance(
  customer: CustomerRecord,
  sales: SaleRecord[],
  transactions: TransactionRecord[],
): { totalSalesValue: number; openReceivable: number; txCount: number } {
  const cName = customer.name.trim().toLowerCase();
  const cSales = sales.filter(
    (s) => (s.customerId === customer.id || s.customerName.trim().toLowerCase() === cName) && s.paymentStatus !== 'returned',
  );
  const cTxs = transactions.filter(
    (t) =>
      t.status === 'posted' &&
      (t.partyId === customer.id || (t.partyName || t.relatedParty || '').trim().toLowerCase() === cName) &&
      isReceivableOriginTx(t),
  );
  const openSalesAr = cSales
    .filter((s) => s.paymentStatus === 'receivable')
    .reduce((s, x) => s + Number(x.total || 0), 0);
  const openTxAr = cTxs
    .filter((t) => ['unpaid', 'partial', 'overdue'].includes(t.paymentStatus || 'paid'))
    .reduce((s, t) => s + Number(t.remainingAmount ?? t.amount ?? 0), 0);
  return {
    totalSalesValue: cSales.reduce((s, x) => s + x.total, 0) + cTxs.reduce((s, t) => s + t.amount, 0),
    openReceivable: openSalesAr + openTxAr,
    txCount: cSales.length + cTxs.length,
  };
}

export function computeVendorPayableBalance(
  supplier: SupplierRecord,
  transactions: TransactionRecord[],
  purchaseOrders: PurchaseOrder[],
): { totalSpend: number; openPayable: number; txCount: number } {
  const vName = supplier.name.trim().toLowerCase();
  const vTxs = transactions.filter(
    (t) =>
      t.status === 'posted' &&
      (t.partyId === supplier.id || (t.partyName || t.relatedParty || '').trim().toLowerCase() === vName) &&
      isPayableOriginTx(t),
  );
  const vPos = purchaseOrders.filter((p) => p.supplierName.trim().toLowerCase() === vName);
  const openTxAp = vTxs
    .filter((t) => ['unpaid', 'partial', 'overdue'].includes(t.paymentStatus || 'paid'))
    .reduce((s, t) => s + Number(t.remainingAmount ?? t.amount ?? 0), 0);
  return {
    totalSpend: vTxs.reduce((s, t) => s + t.amount, 0),
    openPayable: openTxAp,
    txCount: vTxs.length + vPos.length,
  };
}

export function computeCycleMetrics(
  cycle: MasterCycleRecord,
  production: ProductionRecord[],
  transactions: TransactionRecord[],
  payroll: PayrollRecord[],
): { harvestKg: number; productivityKgPerBaglog: number; opexCost: number } {
  const codeLower = cycle.cycleCode.toLowerCase();
  const cycProds = production.filter(
    (p) =>
      p.batchCode.toLowerCase() === codeLower ||
      (cycle.startDate && p.date >= cycle.startDate && (!cycle.endDate || p.date <= cycle.endDate) && p.kumbung === cycle.kumbung),
  );
  const harvestKg = cycProds.reduce((s, p) => s + Number(p.harvestKg || 0), 0);
  const denom = cycle.activeBaglogs || cycle.initialBaglogs || 0;
  const productivityKgPerBaglog = denom > 0 ? harvestKg / denom : 0;

  const cycOpex = transactions
    .filter(
      (t) =>
        t.status === 'posted' &&
        isOpexTx(t) &&
        (t.cycle.toLowerCase() === codeLower ||
          (cycle.startDate && t.date >= cycle.startDate && (!cycle.endDate || t.date <= cycle.endDate))),
    )
    .reduce((s, t) => s + Number(t.amount || 0), 0);
  const cycPayroll = payroll
    .filter((p) => cycle.startDate && p.date >= cycle.startDate && (!cycle.endDate || p.date <= cycle.endDate))
    .reduce((s, p) => s + Number(p.netPay || 0), 0);

  return {
    harvestKg,
    productivityKgPerBaglog,
    opexCost: cycOpex + cycPayroll,
  };
}

export function countMasterEntityReferences(
  entityType: string,
  id: string,
  nameOrCode: string,
  datasets: {
    transactions: TransactionRecord[];
    sales: SaleRecord[];
    production: ProductionRecord[];
    payroll: PayrollRecord[];
    purchaseOrders: PurchaseOrder[];
    profitSharing: ProfitSharingCycle[];
  },
): number {
  const target = nameOrCode.trim().toLowerCase();
  const targetUpper = nameOrCode.trim().toUpperCase();
  switch (entityType) {
    case 'tx_type':
      return datasets.transactions.filter((t) => {
        if (t.txTypeId && t.txTypeId === id) return true;
        const txCode = inferTransactionTypeCode(t).toUpperCase();
        if (txCode === targetUpper) return true;
        const stripped = id.replace('txtype_', '').toLowerCase();
        const txKind = inferTransactionKind(t);
        return txKind === stripped || txKind === target;
      }).length;
    case 'category':
      return datasets.transactions.filter((t) => t.category.trim().toLowerCase() === target).length;
    case 'sale_scheme':
      return (
        datasets.sales.filter((s) => s.product.trim().toLowerCase() === target).length +
        datasets.transactions.filter((t) => t.items?.some((it) => it.productName.trim().toLowerCase() === target)).length
      );
    case 'payment_method':
      return datasets.transactions.filter((t) => t.paymentMethod.trim().toLowerCase() === target).length;
    case 'daftar_aset':
      return datasets.transactions.filter((t) => t.description.toLowerCase().includes(target)).length;
    case 'data_pemilik':
      return datasets.transactions.filter(
        (t) => (t.ownerUid === id || (t.ownerName || '').trim().toLowerCase() === target),
      ).length;
    case 'investor':
      return (
        datasets.profitSharing.filter((c) => c.allocations?.some((a) => a.investorId === id)).length +
        datasets.transactions.filter((t) => t.partyId === id || (t.partyName || '').trim().toLowerCase() === target).length
      );
    case 'siklus_produksi':
      return datasets.production.filter((p) => p.batchCode.trim().toLowerCase() === target).length;
    case 'data_pekerja':
      return datasets.payroll.filter((p) => p.employeeId === id || p.employeeName.trim().toLowerCase() === target).length;
    case 'data_pelanggan':
      return (
        datasets.sales.filter((s) => s.customerId === id || s.customerName.trim().toLowerCase() === target).length +
        datasets.transactions.filter((t) => t.partyId === id || (t.partyName || t.relatedParty || '').trim().toLowerCase() === target).length
      );
    case 'data_vendor':
      return (
        datasets.purchaseOrders.filter((p) => p.supplierName.trim().toLowerCase() === target).length +
        datasets.transactions.filter((t) => t.partyId === id || (t.partyName || t.relatedParty || '').trim().toLowerCase() === target).length
      );
    default:
      return 0;
  }
}
