import type {
  AccountingSettingsConfig,
  AccountingTransactionTypeConfig,
  ClimateTargetConfig,
  MasterItem,
  SavedChartConfig,
  TransactionKind,
  TransactionRecord,
} from '../types/farmo';

export const DEFAULT_ACCOUNTING_TX_TYPES: AccountingTransactionTypeConfig[] = [
  {
    kind: 'income',
    label: 'Pemasukan',
    ledgerDirection: 'income',
    debitAccountCode: '1101',
    debitAccountName: 'Kas / Bank Usaha',
    creditAccountCode: '4201',
    creditAccountName: 'Pendapatan Lain-lain',
    requiresDescription: true,
    requiresParty: false,
    active: true,
  },
  {
    kind: 'expense',
    label: 'Pengeluaran',
    ledgerDirection: 'expense',
    debitAccountCode: '5201',
    debitAccountName: 'Beban Operasional',
    creditAccountCode: '1101',
    creditAccountName: 'Kas / Bank Usaha',
    requiresDescription: true,
    requiresParty: false,
    active: true,
  },
  {
    kind: 'sale',
    label: 'Penjualan',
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
    kind: 'purchase',
    label: 'Pembelian',
    ledgerDirection: 'expense',
    debitAccountCode: '5101',
    debitAccountName: 'Pembelian Bahan / Aset / Baglog',
    creditAccountCode: '1101',
    creditAccountName: 'Kas / Utang Usaha',
    requiresDescription: false,
    requiresParty: true,
    active: true,
  },
  {
    kind: 'capital_in',
    label: 'Modal Masuk',
    ledgerDirection: 'neutral',
    debitAccountCode: '1102',
    debitAccountName: 'Bank / Kas Modal',
    creditAccountCode: '3101',
    creditAccountName: 'Modal Disetor / Investor',
    requiresDescription: true,
    requiresParty: true,
    active: true,
  },
  {
    kind: 'capital_return',
    label: 'Pengembalian Modal',
    ledgerDirection: 'neutral',
    debitAccountCode: '3102',
    debitAccountName: 'Pengembalian Modal / Bagi Hasil',
    creditAccountCode: '1102',
    creditAccountName: 'Bank / Kas Usaha',
    requiresDescription: true,
    requiresParty: true,
    active: true,
  },
  {
    kind: 'transfer',
    label: 'Transfer',
    ledgerDirection: 'neutral',
    debitAccountCode: '1102',
    debitAccountName: 'Akun Tujuan Transfer',
    creditAccountCode: '1101',
    creditAccountName: 'Akun Sumber Transfer',
    requiresDescription: true,
    requiresParty: false,
    active: true,
  },
  {
    kind: 'adjustment',
    label: 'Penyesuaian',
    ledgerDirection: 'neutral',
    debitAccountCode: '5901',
    debitAccountName: 'Penyesuaian Akuntansi',
    creditAccountCode: '1101',
    creditAccountName: 'Akun Penyeimbang',
    requiresDescription: true,
    requiresParty: false,
    active: true,
  },
];

export const DEFAULT_ACCOUNTING_CATEGORIES: AccountingSettingsConfig['categories'] = [
  { name: 'Penjualan Jamur', applicableKinds: ['sale', 'income'], active: true },
  { name: 'Pendapatan Lain', applicableKinds: ['income'], active: true },
  { name: 'Operasional Kumbung', applicableKinds: ['expense', 'purchase'], active: true },
  { name: 'Pembelian Baglog', applicableKinds: ['purchase', 'expense'], active: true },
  { name: 'Bahan Baku & Kemasan', applicableKinds: ['purchase', 'expense'], active: true },
  { name: 'Upah Tenaga Kerja', applicableKinds: ['expense'], active: true },
  { name: 'Listrik, Air & Misting', applicableKinds: ['expense'], active: true },
  { name: 'CAPEX Aset & Infrastruktur', applicableKinds: ['purchase', 'expense'], active: true },
  { name: 'Setoran Modal Investor', applicableKinds: ['capital_in'], active: true },
  { name: 'Pengembalian Modal / Dividen', applicableKinds: ['capital_return'], active: true },
  { name: 'Transfer Antar Kas/Bank', applicableKinds: ['transfer'], active: true },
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
      return {
        txTypes: parsed.txTypes?.length ? parsed.txTypes : DEFAULT_ACCOUNTING_TX_TYPES,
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
  const cat = (tx.category || '').toLowerCase();
  if (cat.includes('modal disetor') || cat.includes('setoran modal')) return 'capital_in';
  if (cat.includes('pengembalian modal')) return 'capital_return';
  if (cat.includes('penjualan')) return 'sale';
  if (cat.includes('pembelian')) return 'purchase';
  if (cat.includes('transfer')) return 'transfer';
  return tx.type === 'income' ? 'income' : 'expense';
}

export function isTransactionPosted(tx: TransactionRecord): boolean {
  return tx.status === 'posted';
}
