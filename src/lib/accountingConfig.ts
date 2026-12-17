import type {
  AccountingSettingsConfig,
  AccountingTransactionTypeConfig,
  ClimateTargetConfig,
  MasterItem,
  MasterTxTypeRecord,
  SavedChartConfig,
  TransactionKind,
  TransactionRecord,
} from '../types/farmo';

export const DEFAULT_ACCOUNTING_TX_TYPES: AccountingTransactionTypeConfig[] = [
  {
    id: 'txtype_UTG',
    code: 'UTG',
    kind: 'debt_payment',
    label: 'Pembayaran Utang',
    description: 'Bayar utang usaha / titip jual',
    group: 'Pengeluaran',
    ledgerDirection: 'expense',
    debitAccountCode: '2101',
    debitAccountName: 'Utang Usaha / Titip Jual',
    creditAccountCode: '1101',
    creditAccountName: 'Kas / Bank Usaha',
    requiresDescription: true,
    requiresParty: true,
    active: true,
  },
  {
    id: 'txtype_KSB',
    code: 'KSB',
    kind: 'cash_advance',
    label: 'Pemberian Kasbon',
    description: 'Kasbon / pinjaman ke pemilik',
    group: 'Piutang / Kasbon',
    ledgerDirection: 'neutral',
    debitAccountCode: '1202',
    debitAccountName: 'Piutang Kasbon Pemilik',
    creditAccountCode: '1101',
    creditAccountName: 'Kas / Bank Usaha',
    requiresDescription: true,
    requiresParty: true,
    active: true,
  },
  {
    id: 'txtype_MDL',
    code: 'MDL',
    kind: 'capital_in',
    label: 'Penerimaan Modal',
    description: 'Setoran modal pemilik',
    group: 'Modal',
    ledgerDirection: 'neutral',
    debitAccountCode: '1102',
    debitAccountName: 'Bank / Kas Modal',
    creditAccountCode: '3101',
    creditAccountName: 'Modal Disetor Pemilik',
    requiresDescription: true,
    requiresParty: true,
    active: true,
  },
  {
    id: 'txtype_PTG',
    code: 'PTG',
    kind: 'receivable_collection',
    label: 'Penerimaan Piutang',
    description: 'Pelunasan piutang pelanggan / kasbon',
    group: 'Penerimaan',
    ledgerDirection: 'income',
    debitAccountCode: '1101',
    debitAccountName: 'Kas / Bank Usaha',
    creditAccountCode: '1201',
    creditAccountName: 'Piutang Usaha / Kasbon',
    requiresDescription: true,
    requiresParty: true,
    active: true,
  },
  {
    id: 'txtype_CPX',
    code: 'CPX',
    kind: 'capex',
    label: 'Pengeluaran CAPEX',
    description: 'Pembelian aset / investasi',
    group: 'CAPEX',
    ledgerDirection: 'expense',
    debitAccountCode: '1501',
    debitAccountName: 'Aset Tetap & Investasi (CAPEX)',
    creditAccountCode: '1101',
    creditAccountName: 'Kas / Bank Usaha',
    requiresDescription: true,
    requiresParty: true,
    active: true,
  },
  {
    id: 'txtype_OPX',
    code: 'OPX',
    kind: 'opex',
    label: 'Pengeluaran OPEX',
    description: 'Biaya operasional (baglog, upah, perawatan)',
    group: 'OPEX',
    ledgerDirection: 'expense',
    debitAccountCode: '5201',
    debitAccountName: 'Beban Operasional (OPEX)',
    creditAccountCode: '1101',
    creditAccountName: 'Kas / Bank Usaha',
    requiresDescription: true,
    requiresParty: false,
    active: true,
  },
  {
    id: 'txtype_PMD',
    code: 'PMD',
    kind: 'capital_return',
    label: 'Pengembalian Modal',
    description: 'Modal dikembalikan ke pemilik',
    group: 'Modal',
    ledgerDirection: 'neutral',
    debitAccountCode: '3102',
    debitAccountName: 'Pengembalian Modal Pemilik',
    creditAccountCode: '1102',
    creditAccountName: 'Bank / Kas Modal',
    requiresDescription: true,
    requiresParty: true,
    active: true,
  },
  {
    id: 'txtype_PJL',
    code: 'PJL',
    kind: 'sale',
    label: 'Penjualan',
    description: 'Hasil panen dijual',
    group: 'Pendapatan',
    ledgerDirection: 'income',
    debitAccountCode: '1101',
    debitAccountName: 'Kas / Piutang Usaha',
    creditAccountCode: '4101',
    creditAccountName: 'Pendapatan Penjualan Jamur',
    requiresDescription: false,
    requiresParty: true,
    active: true,
  },
  {
    id: 'txtype_REK',
    code: 'REK',
    kind: 'adjustment',
    label: 'Penyesuaian Rekonsiliasi',
    description: 'Selisih rekonsiliasi data lama',
    group: 'Penyesuaian',
    ledgerDirection: 'neutral',
    debitAccountCode: '5901',
    debitAccountName: 'Penyesuaian Rekonsiliasi',
    creditAccountCode: '1101',
    creditAccountName: 'Akun Penyeimbang / Kas',
    requiresDescription: true,
    requiresParty: false,
    active: true,
  },
];

export const LEGACY_SUPERSEDED_TXTYPE_IDS = new Set([
  'txtype_income',
  'txtype_expense',
  'txtype_sale',
  'txtype_purchase',
  'txtype_capital_in',
  'txtype_capital_return',
  'txtype_transfer',
  'txtype_adjustment',
]);

export const TX_CODE_TO_KIND: Record<string, TransactionKind> = {
  UTG: 'debt_payment',
  KSB: 'cash_advance',
  MDL: 'capital_in',
  PTG: 'receivable_collection',
  CPX: 'capex',
  OPX: 'opex',
  PMD: 'capital_return',
  PJL: 'sale',
  REK: 'adjustment',
};

export const TX_KIND_TO_CODE: Record<TransactionKind, string> = {
  debt_payment: 'UTG',
  cash_advance: 'KSB',
  capital_in: 'MDL',
  receivable_collection: 'PTG',
  capex: 'CPX',
  opex: 'OPX',
  capital_return: 'PMD',
  sale: 'PJL',
  adjustment: 'REK',
  // Legacy fallback display codes
  income: 'PJL',
  expense: 'OPX',
  purchase: 'OPX',
  transfer: 'REK',
};

export const DEFAULT_ACCOUNTING_CATEGORIES: AccountingSettingsConfig['categories'] = [
  { name: 'Penjualan Jamur', applicableKinds: ['sale', 'income'], active: true },
  { name: 'Pembayaran Utang Usaha / Titip Jual', applicableKinds: ['debt_payment'], active: true },
  { name: 'Kasbon / Pinjaman Pemilik', applicableKinds: ['cash_advance'], active: true },
  { name: 'Setoran Modal Pemilik', applicableKinds: ['capital_in'], active: true },
  { name: 'Pelunasan Piutang Pelanggan / Kasbon', applicableKinds: ['receivable_collection'], active: true },
  { name: 'CAPEX Aset & Infrastruktur', applicableKinds: ['capex', 'purchase', 'expense'], active: true },
  { name: 'Pembelian Baglog', applicableKinds: ['opex', 'purchase', 'expense'], active: true },
  { name: 'Operasional Kumbung & Perawatan', applicableKinds: ['opex', 'expense', 'purchase'], active: true },
  { name: 'Upah Tenaga Kerja', applicableKinds: ['opex', 'expense'], active: true },
  { name: 'Listrik, Air & Misting', applicableKinds: ['opex', 'expense'], active: true },
  { name: 'Bahan Baku & Kemasan', applicableKinds: ['opex', 'purchase', 'expense'], active: true },
  { name: 'Pengembalian Modal Pemilik', applicableKinds: ['capital_return'], active: true },
  { name: 'Penyesuaian Saldo & Rekonsiliasi', applicableKinds: ['adjustment'], active: true },
];

export const DEFAULT_UNITS = ['kg', 'gram', 'pcs', 'pack', 'unit', 'liter', 'baglog', 'dus', 'rak'];

export const DEFAULT_CASH_ACCOUNTS = ['Kas Operasional', 'Bank Usaha', 'Kas Kecil', 'Rekening Modal'];

export const DEFAULT_ACCOUNTING_SETTINGS: AccountingSettingsConfig = {
  txTypes: DEFAULT_ACCOUNTING_TX_TYPES,
  categories: DEFAULT_ACCOUNTING_CATEGORIES,
  units: DEFAULT_UNITS,
  cashAccounts: DEFAULT_CASH_ACCOUNTS,
  currency: 'IDR',
  requireApprovalAbove: 0,
};

export const DEFAULT_CLIMATE_TARGETS: ClimateTargetConfig[] = [
  {
    id: 'target_tiram_default',
    location: 'Semua Kumbung (Default)',
    species: 'Jamur Tiram Putih',
    tempMin: 22,
    tempMax: 28,
    rhMin: 80,
    rhMax: 90,
  },
];

export function extractAccountingSettings(masterItems: MasterItem[]): AccountingSettingsConfig {
  const cfgItem = masterItems.find((m) => m.itemType === 'accounting_config' && m.active);
  if (cfgItem?.meta) {
    try {
      const parsed = JSON.parse(cfgItem.meta) as Partial<AccountingSettingsConfig>;
      // Upgrade legacy 8-type configs (without standardized UTG..REK codes) to the 9 standardized types while preserving active toggles if matched
      const hasStandardCodes =
        Array.isArray(parsed.txTypes) &&
        parsed.txTypes.some((t) => Boolean(t.code && TX_CODE_TO_KIND[t.code.toUpperCase()]));
      const resolvedTxTypes = hasStandardCodes
        ? parsed.txTypes!
        : DEFAULT_ACCOUNTING_TX_TYPES.map((def) => {
            const legacyMatch = parsed.txTypes?.find((old) => old.kind === def.kind);
            return legacyMatch ? { ...def, active: legacyMatch.active } : def;
          });
      return {
        txTypes: resolvedTxTypes,
        categories: parsed.categories?.length ? parsed.categories : DEFAULT_ACCOUNTING_CATEGORIES,
        units: parsed.units?.length ? parsed.units : DEFAULT_UNITS,
        cashAccounts: parsed.cashAccounts?.length ? parsed.cashAccounts : DEFAULT_CASH_ACCOUNTS,
        currency: parsed.currency || 'IDR',
        requireApprovalAbove: Number(parsed.requireApprovalAbove || 0),
      };
    } catch {
      // fall through to defaults
    }
  }
  return DEFAULT_ACCOUNTING_SETTINGS;
}

export function extractClimateTargets(masterItems: MasterItem[]): ClimateTargetConfig[] {
  const items = masterItems.filter((m) => m.itemType === 'climate_target' && m.active);
  const parsed: ClimateTargetConfig[] = [];
  for (const m of items) {
    try {
      const raw = JSON.parse(m.meta) as Partial<ClimateTargetConfig>;
      if (typeof raw.tempMin === 'number' && typeof raw.tempMax === 'number') {
        parsed.push({
          id: m.id,
          location: raw.location || m.name,
          species: raw.species || m.subType || 'Jamur Tiram Putih',
          tempMin: raw.tempMin,
          tempMax: raw.tempMax,
          rhMin: typeof raw.rhMin === 'number' ? raw.rhMin : 80,
          rhMax: typeof raw.rhMax === 'number' ? raw.rhMax : 90,
        });
      }
    } catch {
      // ignore invalid
    }
  }
  return parsed.length > 0 ? parsed : DEFAULT_CLIMATE_TARGETS;
}

export function extractSavedCharts(masterItems: MasterItem[]): SavedChartConfig[] {
  const items = masterItems.filter((m) => m.itemType === 'chart_config' && m.active);
  const out: SavedChartConfig[] = [];
  for (const m of items) {
    try {
      const raw = JSON.parse(m.meta) as Partial<SavedChartConfig>;
      if (raw.source && raw.chartType && raw.metricKey) {
        out.push({
          id: m.id,
          title: raw.title || m.name,
          source: raw.source,
          chartType: raw.chartType,
          metricKey: raw.metricKey,
          secondaryMetricKey: raw.secondaryMetricKey,
          groupBy: raw.groupBy || 'day',
          unit: raw.unit || '',
          categoryFilter: raw.categoryFilter || '',
          expanded: Boolean(raw.expanded),
        });
      }
    } catch {
      // ignore invalid
    }
  }
  return out;
}

export function inferTransactionKind(tx: TransactionRecord): TransactionKind {
  if (tx.txKind) return tx.txKind;
  if (tx.txTypeCode) {
    const mapped = TX_CODE_TO_KIND[tx.txTypeCode.trim().toUpperCase()];
    if (mapped) return mapped;
  }
  const cat = (tx.category || '').toLowerCase();
  if (cat.includes('modal disetor') || cat.includes('setoran modal') || cat.includes('penerimaan modal')) return 'capital_in';
  if (cat.includes('pengembalian modal')) return 'capital_return';
  if (cat.includes('pembayaran utang') || cat.includes('bayar utang')) return 'debt_payment';
  if (cat.includes('kasbon') && !cat.includes('pelunasan')) return 'cash_advance';
  if (cat.includes('penerimaan piutang') || cat.includes('pelunasan piutang')) return 'receivable_collection';
  if (cat.includes('capex') || cat.includes('aset') || cat.includes('investasi')) return 'capex';
  if (cat.includes('penjualan')) return 'sale';
  if (cat.includes('rekonsiliasi') || cat.includes('penyesuaian')) return 'adjustment';
  if (cat.includes('pembelian')) return 'opex';
  if (cat.includes('transfer')) return 'transfer';
  return tx.type === 'income' ? 'income' : 'opex';
}

export function inferTransactionTypeCode(tx: TransactionRecord): string {
  if (tx.txTypeCode && tx.txTypeCode.trim()) return tx.txTypeCode.trim().toUpperCase();
  const kind = inferTransactionKind(tx);
  if ((kind === 'expense' || kind === 'purchase') && isCapexCategoryName(tx.category)) {
    return 'CPX';
  }
  return TX_KIND_TO_CODE[kind] || 'OPX';
}

export function isCapexCategoryName(category?: string): boolean {
  const c = (category || '').toLowerCase();
  return c.includes('capex') || c.includes('aset') || c.includes('investasi') || c.includes('peralatan') || c.includes('infrastruktur');
}

/** Revenue that hits P&L (Penjualan PJL + legacy income; excludes PTG receivable collection & MDL capital). */
export function isRevenueTx(tx: TransactionRecord): boolean {
  const k = inferTransactionKind(tx);
  return k === 'sale' || k === 'income';
}

/** CAPEX spending (Pengeluaran CAPEX CPX + legacy purchase/expense tagged with CAPEX/Aset category). */
export function isCapexTx(tx: TransactionRecord): boolean {
  const k = inferTransactionKind(tx);
  if (k === 'capex') return true;
  if (k === 'expense' || k === 'purchase') return isCapexCategoryName(tx.category);
  return false;
}

/** Operating expense that hits P&L (Pengeluaran OPEX OPX + legacy non-CAPEX expense/purchase). */
export function isOpexTx(tx: TransactionRecord): boolean {
  const k = inferTransactionKind(tx);
  if (k === 'opex') return true;
  if (k === 'expense' || k === 'purchase') return !isCapexCategoryName(tx.category);
  return false;
}

/** Cash inflow kinds (PJL, PTG, MDL, legacy income). */
export function isCashInTx(tx: TransactionRecord): boolean {
  const k = inferTransactionKind(tx);
  return k === 'sale' || k === 'income' || k === 'receivable_collection' || k === 'capital_in';
}

/** Cash outflow kinds (OPX, CPX, UTG, KSB, PMD, legacy expense/purchase). */
export function isCashOutTx(tx: TransactionRecord): boolean {
  const k = inferTransactionKind(tx);
  return (
    k === 'opex' ||
    k === 'capex' ||
    k === 'debt_payment' ||
    k === 'cash_advance' ||
    k === 'capital_return' ||
    k === 'expense' ||
    k === 'purchase'
  );
}

/** Transactions that can originate an open Receivable / Kasbon (PJL, KSB, legacy income). */
export function isReceivableOriginTx(tx: TransactionRecord): boolean {
  const k = inferTransactionKind(tx);
  return k === 'sale' || k === 'income' || k === 'cash_advance';
}

/** Transactions that can originate an open Payable / Utang (OPX, CPX, legacy expense/purchase). */
export function isPayableOriginTx(tx: TransactionRecord): boolean {
  const k = inferTransactionKind(tx);
  return k === 'opex' || k === 'capex' || k === 'expense' || k === 'purchase';
}

export function resolveTxTypeDisplay(
  tx: TransactionRecord,
  allTxTypes?: MasterTxTypeRecord[],
): { code: string; name: string; archived: boolean } {
  const code = inferTransactionTypeCode(tx);
  const kind = inferTransactionKind(tx);
  if (allTxTypes && allTxTypes.length > 0) {
    const byId = tx.txTypeId ? allTxTypes.find((t) => t.id === tx.txTypeId) : undefined;
    const byCode = allTxTypes.find((t) => t.code.toUpperCase() === code);
    const byKind = allTxTypes.find((t) => t.kind === kind);
    const hit = byId || byCode || byKind;
    if (hit) {
      return { code: hit.code, name: hit.name, archived: Boolean(hit.archived || hit.deleted || !hit.active) };
    }
  }
  const def = DEFAULT_ACCOUNTING_TX_TYPES.find((d) => d.code === code || d.kind === kind);
  if (def) return { code: def.code, name: def.label, archived: false };
  return { code, name: tx.subcategory || kind, archived: false };
}

export function isTransactionPosted(tx: TransactionRecord): boolean {
  return tx.status === 'posted';
}
