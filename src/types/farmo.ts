export type PlatformRole = 'founder' | 'platform_admin' | 'support_admin' | 'none';

export type TenantRole =
  | 'tenant_super_admin'
  | 'admin'
  | 'finance'
  | 'pengelola'
  | 'investor'
  | 'anggota';

export type TenantStatus =
  | 'pending'
  | 'trial'
  | 'active'
  | 'inactive'
  | 'past_due'
  | 'suspended'
  | 'deleted'
  | 'cancelled'
  | 'expired';

export type PlanCode = 'starter' | 'professional' | 'enterprise';

export type DataClassification = 'actual' | 'estimate' | 'adjustment' | 'unverified';

export interface PlatformUser {
  uid: string;
  email: string;
  displayName: string;
  platformRole: PlatformRole;
  active: boolean;
  mfaEnabled: boolean;
  deleted?: boolean;
  deletedAt?: string;
  deletedBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TenantOwnerLock {
  ownerUid: string;
  ownerEmail: string;
  tenantId: string;
  requestId: string;
  status: 'pending' | 'active' | 'deleted';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type BillingCycle = 'monthly' | 'annual';

export type SubscriptionStatus =
  | 'pending'
  | 'trial'
  | 'active'
  | 'expiring_soon'
  | 'expired'
  | 'inactive'
  | 'suspended'
  | 'cancelled';

export type PaymentVerificationStatus =
  | 'unpaid'
  | 'pending_payment'
  | 'pending_verification'
  | 'paid'
  | 'rejected';

export type TenantRequestStatus =
  | 'draft'
  | 'pending'
  | 'pending_payment'
  | 'pending_verification'
  | 'approved'
  | 'rejected'
  | 'cancelled';

export interface SubscriptionPlan {
  id: string;
  planId: string;
  code: PlanCode;
  name: string;
  description: string;
  monthlyPrice: number;
  annualPrice: number;
  monthlyDurationDays?: number;
  annualDurationDays?: number;
  trialDays: number;
  maxUsers: number;
  maxLocations: number;
  storageQuotaMb: number;
  aiQuotaMonthly: number;
  features: string[];
  active: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Tenant {
  id: string;
  tenantId: string;
  name: string;
  email: string;
  phone: string;
  address: string;
  businessType: string;
  status: TenantStatus;
  planId: string;
  billingCycle: BillingCycle;
  ownerUid: string;
  ownerEmail: string;
  storageUsedMb: number;
  aiTokensUsed: number;
  memberCount: number;
  trialEndsAt: string;
  subscriptionStartAt?: string;
  subscriptionEndsAt: string;
  subscriptionStartTs?: unknown;
  subscriptionEndTs?: unknown;
  subscriptionStatus?: SubscriptionStatus;
  paymentStatus?: PaymentVerificationStatus;
  approvedBy?: string;
  approvedAt?: string;
  lastRenewalAt?: string;
  deleted?: boolean;
  deletedAt?: string;
  deletedBy?: string;
  deletionReason?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TenantMembership {
  id: string;
  membershipId: string;
  tenantId: string;
  uid: string;
  email: string;
  displayName: string;
  role: TenantRole;
  investorId: string;
  status: 'active' | 'invited' | 'suspended';
  invitedBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TenantRequest {
  id: string;
  companyName: string;
  fullName?: string;
  email: string;
  phone: string;
  address: string;
  businessType: string;
  planId: string;
  billingCycle?: BillingCycle;
  amount?: number;
  referenceCode?: string;
  requesterUid: string;
  status: TenantRequestStatus;
  reviewedBy: string;
  verificationNotes?: string;
  rejectionReason?: string;
  whatsappConfirmedAt?: string;
  approvedTenantId?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PlatformSetting {
  registrationMode: 'approval_required' | 'automatic';
  maintenanceMode: boolean;
  paymentGatewayProvider: string;
  paymentGatewayEnabled: boolean;
  founderWhatsapp?: string;
  bankName?: string;
  bankAccountNumber?: string;
  bankAccountHolder?: string;
  manualPaymentInstructions?: string;
  updatedBy: string;
  updatedAt?: unknown;
}

export interface PlatformAnnouncement {
  id: string;
  title: string;
  body: string;
  type: 'feature' | 'maintenance' | 'update' | 'billing' | 'important';
  targetScope: 'all' | 'plan' | 'tenant';
  targetId: string;
  createdBy: string;
  createdAt?: unknown;
}

export interface SupportTicket {
  id: string;
  tenantId: string;
  tenantName: string;
  requesterUid: string;
  requesterEmail: string;
  subject: string;
  category: string;
  priority: 'low' | 'medium' | 'high' | 'urgent';
  status: 'open' | 'in_progress' | 'resolved' | 'closed';
  description: string;
  rating: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SupportGrant {
  id: string;
  tenantId: string;
  supportUid: string;
  supportEmail: string;
  grantedByUid: string;
  reason: string;
  scope: 'read_only' | 'diagnostic';
  expiresAt: unknown;
  active: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PlatformPayment {
  id: string;
  tenantId: string;
  tenantName?: string;
  planId: string;
  billingCycle?: BillingCycle;
  period?: string;
  amount: number;
  currency: string;
  method: 'va' | 'qris' | 'ewallet' | 'bank_transfer' | 'card' | 'manual_transfer';
  status: 'pending' | 'pending_verification' | 'paid' | 'failed' | 'rejected' | 'refunded';
  invoiceNumber: string;
  externalRef: string;
  referenceCode?: string;
  startDate?: string;
  endDate?: string;
  verificationNotes?: string;
  verifiedBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface FeatureFlag {
  id: string;
  key: string;
  name: string;
  description: string;
  enabledGlobally: boolean;
  enabledPlans: string[];
  updatedBy: string;
  updatedAt?: unknown;
}

export interface MasterItem {
  id: string;
  tenantId: string;
  createdBy: string;
  itemType:
    | 'account'
    | 'kumbung'
    | 'product'
    | 'category'
    | 'unit'
    | 'climate_target'
    | 'chart_config'
    | 'accounting_config'
    | 'tx_type'
    | 'sale_scheme'
    | 'payment_method'
    | 'payment_status'
    | 'asset_category'
    | 'owner'
    | 'production_cycle'
    | 'profit_sharing_policy';
  code: string;
  name: string;
  subType: string;
  meta: string;
  active: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface MasterChangeLogEntry {
  changedAt: string;
  changedBy: string;
  field: string;
  oldValue: string;
  newValue: string;
  note?: string;
}

export type MasterTxTypeGroup =
  | 'Pengeluaran'
  | 'Piutang / Kasbon'
  | 'Modal'
  | 'Penerimaan'
  | 'CAPEX'
  | 'OPEX'
  | 'Pendapatan'
  | 'Penyesuaian'
  | 'Transfer';

export interface MasterTxTypeRecord {
  id: string;
  code: string;
  name: string;
  description?: string;
  group: MasterTxTypeGroup;
  kind: TransactionKind;
  affectsCash: boolean;
  affectsPnl: boolean;
  affectsAsset: boolean;
  affectsLiability: boolean;
  affectsEquity: boolean;
  debitAccountCode: string;
  debitAccountName: string;
  creditAccountCode: string;
  creditAccountName: string;
  requiresDescription: boolean;
  requiresParty: boolean;
  active: boolean;
  archived?: boolean;
  deleted?: boolean;
  deletedAt?: string;
  deletedBy?: string;
  systemDefault?: boolean;
  history?: MasterChangeLogEntry[];
}

export interface MasterCategoryRecord {
  id: string;
  code: string;
  name: string;
  parentCategory: string;
  applicableKinds: TransactionKind[];
  accountCode: string;
  accountName: string;
  active: boolean;
  history?: MasterChangeLogEntry[];
}

export interface MasterSaleSchemeRecord {
  id: string;
  code: string;
  salesType: string;
  productName: string;
  unit: string;
  standardPrice: number;
  minPrice?: number;
  maxPrice?: number;
  effectiveFrom: string;
  effectiveTo?: string;
  active: boolean;
  notes?: string;
  priceHistory?: Array<{
    changedAt: string;
    changedBy: string;
    previousPrice: number;
    newPrice: number;
    effectiveFrom: string;
    note?: string;
  }>;
}

export interface MasterPaymentMethodRecord {
  id: string;
  code: string;
  name: string;
  channelType: 'Tunai' | 'Transfer Bank' | 'QRIS' | 'E-Wallet' | 'Digital' | 'Kredit / Tempo' | 'Lainnya';
  cashAccount: string;
  active: boolean;
  notes?: string;
}

export interface MasterPaymentStatusRecord {
  id: string;
  code: 'unpaid' | 'partial' | 'paid' | 'due_soon' | 'overdue' | 'cancelled';
  name: string;
  systemLocked: boolean;
  active: boolean;
  description: string;
}

export interface MasterOwnerRecord {
  id: string;
  ownerCode: string;
  fullName: string;
  email: string;
  phone: string;
  address: string;
  joinedAt: string;
  agreedCapital: number;
  actualCapital: number;
  ownershipPct: number;
  active: boolean;
  notes?: string;
  ownershipHistory?: Array<{
    changedAt: string;
    changedBy: string;
    previousPct: number;
    newPct: number;
    previousCapital: number;
    newCapital: number;
    note?: string;
  }>;
}

export interface MasterCycleRecord {
  id: string;
  cycleCode: string;
  name: string;
  startDate: string;
  endDate: string;
  initialBaglogs: number;
  activeBaglogs: number;
  kumbung: string;
  targetHarvestKg: number;
  status: 'Persiapan' | 'Berjalan' | 'Panen' | 'Selesai' | 'Dibatalkan';
  notes?: string;
}

export interface MasterProfitSharingPolicyRecord {
  id: string;
  basis: 'net_profit_after_depreciation' | 'gross_profit' | 'cash_surplus';
  retainedEarningsPct: number;
  capexRecoveryMode: 'none' | 'fixed_amount' | 'percentage';
  capexRecoveryValue: number;
  depreciationPolicy: 'straight_line_included' | 'excluded';
  zakatEnabled: boolean;
  otherObligationsDesc: string;
  otherObligationsAmount: number;
  distributionPeriod: 'Bulanan' | 'Per Siklus' | 'Triwulan' | 'Tahunan';
  effectiveFrom: string;
  approvalMechanism: 'Tenant Admin + Finance' | 'Tenant Super Admin Only' | 'Semua Pemilik';
  history?: MasterChangeLogEntry[];
}

export type TransactionKind =
  | 'debt_payment'
  | 'cash_advance'
  | 'capital_in'
  | 'receivable_collection'
  | 'capex'
  | 'opex'
  | 'capital_return'
  | 'sale'
  | 'adjustment'
  // Legacy kinds retained for backward compatibility with historical transactions
  | 'income'
  | 'expense'
  | 'purchase'
  | 'transfer';

export type TransactionPaymentStatus = 'unpaid' | 'partial' | 'paid' | 'overdue';

export interface TransactionLineItem {
  itemId?: string;
  productName: string;
  quantity: number;
  unit: string;
  unitPrice: number;
  lineTotal: number;
  isCustom?: boolean;
}

export interface TransactionPaymentEntry {
  paymentId: string;
  date: string;
  amount: number;
  method: string;
  cashAccount: string;
  notes: string;
  recordedBy: string;
}

export interface TransactionRecord {
  id: string;
  tenantId: string;
  createdBy: string;
  date: string;
  type: 'income' | 'expense';
  category: string;
  subcategory: string;
  amount: number;
  paymentMethod: string;
  cashAccount: string;
  description: string;
  invoiceRef: string;
  relatedParty: string;
  classification: DataClassification;
  cycle: string;
  status: 'posted' | 'pending_approval' | 'reversed' | 'draft';
  // Enhanced 13-field & multi-item structured transaction fields (optional for legacy compatibility)
  txNumber?: string;
  txKind?: TransactionKind;
  txTypeCode?: string;
  txTypeId?: string;
  ownerUid?: string;
  ownerName?: string;
  partyType?: 'customer' | 'vendor' | 'investor' | 'internal' | 'other';
  partyId?: string;
  partyName?: string;
  items?: TransactionLineItem[];
  subtotal?: number;
  discount?: number;
  tax?: number;
  additionalFee?: number;
  paymentStatus?: TransactionPaymentStatus;
  paidAmount?: number;
  remainingAmount?: number;
  dueDate?: string;
  payments?: TransactionPaymentEntry[];
  idempotencyKey?: string;
  linkedJournalId?: string;
  reversalOfTxId?: string;
  migratedFromLegacy?: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface JournalLine {
  accountCode: string;
  accountName: string;
  debit: number;
  credit: number;
}

export interface JournalEntry {
  id: string;
  tenantId: string;
  createdBy: string;
  date: string;
  reference: string;
  description: string;
  entryType: 'general' | 'auto' | 'adjusting' | 'correcting';
  status: 'draft' | 'posted' | 'reversed' | 'approved';
  debitTotal: number;
  creditTotal: number;
  lines: JournalLine[];
  linkedTxId?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type PeriodPreset = 'day' | 'week' | 'month' | 'year' | 'cycle' | 'custom';

export interface PeriodFilterState {
  preset: PeriodPreset;
  anchorDate: string; // YYYY-MM-DD
  customStart: string;
  customEnd: string;
  cycleKey: string; // e.g. baglog batch code or YYYY-MM cycle
  weekStartsOn: 0 | 1; // 1 = Monday, 0 = Sunday
}

export interface ClimateTargetConfig {
  id: string;
  location: string;
  species: string;
  tempMin: number;
  tempMax: number;
  rhMin: number;
  rhMax: number;
}

export type CustomChartType =
  | 'line'
  | 'bar'
  | 'stacked_bar'
  | 'area'
  | 'pie'
  | 'donut'
  | 'scatter'
  | 'histogram'
  | 'heatmap'
  | 'combo';

export type CustomChartSource =
  | 'sales'
  | 'transactions'
  | 'production'
  | 'climate'
  | 'payroll'
  | 'baglogs'
  | 'finance_monthly';

export interface SavedChartConfig {
  id: string;
  title: string;
  source: CustomChartSource;
  chartType: CustomChartType;
  metricKey: string;
  secondaryMetricKey?: string;
  groupBy: 'day' | 'month' | 'category' | 'location' | 'product' | 'customer';
  unit: string;
  categoryFilter?: string;
  expanded?: boolean;
}

export interface AccountingTransactionTypeConfig {
  id?: string;
  code: string;
  kind: TransactionKind;
  label: string;
  description: string;
  group: MasterTxTypeGroup;
  ledgerDirection: 'income' | 'expense' | 'neutral';
  debitAccountCode: string;
  debitAccountName: string;
  creditAccountCode: string;
  creditAccountName: string;
  requiresDescription: boolean;
  requiresParty: boolean;
  active: boolean;
}

export interface AccountingSettingsConfig {
  txTypes: AccountingTransactionTypeConfig[];
  categories: Array<{ name: string; applicableKinds: TransactionKind[]; active: boolean }>;
  units: string[];
  cashAccounts: string[];
  currency: string;
  requireApprovalAbove: number;
}

export interface OpexBudget {
  id: string;
  tenantId: string;
  createdBy: string;
  cycle: string;
  period: string;
  category: string;
  budgetAmount: number;
  notes: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AssetRecord {
  id: string;
  tenantId: string;
  createdBy: string;
  assetCode?: string;
  name: string;
  category: string;
  acquisitionDate: string;
  acquisitionCost: number;
  usefulLifeMonths: number;
  residualValue: number;
  depreciationMethod: 'straight_line';
  condition: 'excellent' | 'good' | 'needs_maintenance' | 'damaged';
  status?: 'active' | 'maintenance' | 'disposed' | 'sold';
  nextMaintenanceDate: string;
  maintenanceCostTotal: number;
  location: string;
  notes?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface BaglogBatch {
  id: string;
  tenantId: string;
  createdBy: string;
  batchCode: string;
  supplier: string;
  quantity: number;
  unitPrice: number;
  totalCost: number;
  purchaseDate: string;
  kumbungEntryDate: string;
  incubationEndDate: string;
  productiveStartDate: string;
  kumbungLocation: string;
  failedCount: number;
  culledCount: number;
  status: 'incubating' | 'productive' | 'completed';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ProductionRecord {
  id: string;
  tenantId: string;
  createdBy: string;
  date: string;
  kumbung: string;
  rack: string;
  batchCode: string;
  officer: string;
  harvestKg: number;
  gradeAKg: number;
  gradeBKg: number;
  gradeCKg: number;
  damagedKg: number;
  unsellableKg: number;
  targetKg: number;
  notes: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ClimateRecord {
  id: string;
  tenantId: string;
  createdBy: string;
  recordedAt: string;
  location: string;
  tempC: number;
  humidityRh: number;
  officer: string;
  source: 'manual' | 'esp32_iot';
  status: 'optimal' | 'warning' | 'critical';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface EmployeeRecord {
  id: string;
  tenantId: string;
  createdBy: string;
  employeeCode?: string;
  name: string;
  roleTitle: string;
  dailyWage: number;
  perKgRate: number;
  wageSystem?: 'daily' | 'per_kg' | 'hybrid';
  phone: string;
  address?: string;
  joinedAt?: string;
  effectiveFrom?: string;
  notes?: string;
  wageHistory?: Array<{
    changedAt: string;
    changedBy: string;
    effectiveFrom: string;
    dailyWage: number;
    perKgRate: number;
    wageSystem: string;
  }>;
  active: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PayrollRecord {
  id: string;
  tenantId: string;
  createdBy: string;
  date: string;
  employeeId: string;
  employeeName: string;
  hoursWorked: number;
  harvestKg: number;
  baseWage: number;
  kgIncentive: number;
  overtime: number;
  deductions: number;
  bonus: number;
  netPay: number;
  status: 'pending' | 'paid';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CustomerRecord {
  id: string;
  tenantId: string;
  createdBy: string;
  customerCode?: string;
  name: string;
  customerType?: 'retail' | 'grosir' | 'restoran' | 'koperasi' | 'lainnya';
  phone: string;
  email?: string;
  address: string;
  npwp?: string;
  creditLimit?: number;
  paymentTermDays?: number;
  segment: 'active' | 'potential' | 'inactive';
  active?: boolean;
  notes: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SaleRecord {
  id: string;
  tenantId: string;
  createdBy: string;
  date: string;
  invoiceNumber: string;
  customerId: string;
  customerName: string;
  product: string;
  qtyKg: number;
  unitPrice: number;
  discount: number;
  total: number;
  channel: 'tiramo_revenue' | 'consignment' | 'free_non_revenue';
  paymentStatus: 'paid' | 'receivable' | 'returned';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SupplierRecord {
  id: string;
  tenantId: string;
  createdBy: string;
  supplierCode?: string;
  name: string;
  vendorType?: 'bahan_baku' | 'baglog' | 'peralatan' | 'jasa' | 'lainnya';
  contact: string;
  email?: string;
  category: string;
  address: string;
  bankInfo?: string;
  paymentTermDays?: number;
  active?: boolean;
  notes?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface InventoryItem {
  id: string;
  tenantId: string;
  createdBy: string;
  sku: string;
  name: string;
  category: 'baglog' | 'raw_material' | 'operational' | 'packaging' | 'equipment' | 'harvest' | 'finished_good';
  unit: string;
  currentStock: number;
  minStock: number;
  maxStock: number;
  unitCost: number;
  active?: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface InventoryMovement {
  id: string;
  tenantId: string;
  createdBy: string;
  date: string;
  itemId: string;
  itemName: string;
  movementType: 'in' | 'out' | 'transfer' | 'adjustment' | 'opname' | 'damage';
  quantity: number;
  unitCost: number;
  reference: string;
  notes: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PurchaseOrder {
  id: string;
  tenantId: string;
  createdBy: string;
  date: string;
  poNumber: string;
  docType: 'pr' | 'po';
  supplierName: string;
  itemSummary: string;
  totalAmount: number;
  status: 'pending' | 'approved' | 'received' | 'paid' | 'rejected';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CapitalHistoryItem {
  date: string;
  amount: number;
  note: string;
}

export interface InvestorRecord {
  id: string;
  tenantId: string;
  createdBy: string;
  investorCode?: string;
  name: string;
  email: string;
  phone?: string;
  agreedCapital?: number;
  capitalInvested: number;
  ownershipPct: number;
  allocationWeight: number;
  joinedAt?: string;
  specialTerms: string;
  status: 'active' | 'inactive';
  capitalHistory: CapitalHistoryItem[];
  parameterHistory?: Array<{
    changedAt: string;
    changedBy: string;
    ownershipPct: number;
    allocationWeight: number;
    capitalInvested: number;
    note?: string;
  }>;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ProfitSharingAllocation {
  investorId: string;
  investorName: string;
  ownershipPct: number;
  weight: number;
  shareAmount: number;
  paymentStatus: 'pending' | 'paid';
}

export interface ProfitSharingCycle {
  id: string;
  tenantId: string;
  createdBy: string;
  cycleName: string;
  periodStart: string;
  periodEnd: string;
  revenue: number;
  expenses: number;
  grossProfit: number;
  depreciation: number;
  capexRecovery: number;
  obligations: number;
  netBeforeZakat: number;
  zakatEnabled: boolean;
  zakatAmount: number;
  retainedEarningsPct: number;
  retainedEarningsAmount: number;
  distributableProfit: number;
  allocations: ProfitSharingAllocation[];
  status: 'draft' | 'pending_approval' | 'approved' | 'distributed';
  approvedBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SimulationScenario {
  id: string;
  tenantId: string;
  createdBy: string;
  name: string;
  scenarioType: 'optimistic' | 'normal' | 'pessimistic' | 'custom';
  baglogCount: number;
  productivityKgPerBaglog: number;
  sellingPricePerKg: number;
  opexMonthly: number;
  capexAllocation: number;
  laborCostMonthly: number;
  retainedPct: number;
  projectedRevenue: number;
  projectedNetProfit: number;
  projectedCostPerKg: number;
  projectedBepKg: number;
  projectedRoiPct: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TaskRecord {
  id: string;
  tenantId: string;
  createdBy: string;
  title: string;
  assignee: string;
  deadline: string;
  priority: 'low' | 'medium' | 'high';
  status: 'todo' | 'in_progress' | 'review' | 'done';
  notes: string;
  approvedBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ApprovalRecord {
  id: string;
  tenantId: string;
  createdBy: string;
  module: string;
  refId: string;
  title: string;
  amount: number;
  requestedBy: string;
  reviewedBy: string;
  approvedBy: string;
  status: 'pending' | 'approved' | 'rejected' | 'revision_requested';
  reason: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DocumentRecord {
  id: string;
  tenantId: string;
  createdBy: string;
  title: string;
  category: 'invoice' | 'receipt' | 'contract' | 'report' | 'production_photo' | 'asset_doc' | 'sop';
  driveUrl: string;
  mimeType: string;
  sizeLabel: string;
  uploadedBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface FinancialPeriod {
  id: string;
  tenantId: string;
  createdBy: string;
  periodName: string;
  startDate: string;
  endDate: string;
  status: 'open' | 'under_review' | 'approved' | 'locked';
  lockedBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TenantNotification {
  id: string;
  tenantId: string;
  createdBy: string;
  title: string;
  message: string;
  category: string;
  severity: 'info' | 'warning' | 'critical';
  read: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AuditLogRecord {
  id: string;
  tenantId: string;
  actorUid: string;
  actorEmail: string;
  role: string;
  module: string;
  action: string;
  beforeValue: string;
  afterValue: string;
  reason: string;
  createdAt?: unknown;
}

export type BackupModuleKey =
  | 'tenant_config'
  | 'finance_transactions'
  | 'accounting_journals'
  | 'production_smart_farm'
  | 'hr_payroll'
  | 'sales_crm'
  | 'inventory_procurement'
  | 'investors_profit_sharing'
  | 'bi_simulations_ops'
  | 'users_governance';

export interface BackupConnectionRecord {
  id: string;
  tenantId: string;
  createdBy: string;
  provider: 'google_drive';
  status: 'connected' | 'disconnected' | 'expired' | 'error';
  googleEmail: string;
  folderId: string;
  folderName: string;
  folderUrl: string;
  scopeGranted: string;
  permissionStatus: 'active' | 'revoked' | 'expired';
  connectedAt: string;
  lastSyncedAt: string;
  lastError: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface BackupScheduleRecord {
  id: string;
  tenantId: string;
  createdBy: string;
  enabled: boolean;
  frequency: 'daily' | 'weekly' | 'monthly';
  dayOfWeek: number;
  dayOfMonth: number;
  timeOfDay: string;
  timezone: string;
  retentionDaily: number;
  retentionWeekly: number;
  retentionMonthly: number;
  autoBackupBeforeRestore: boolean;
  notifyOnSuccess: boolean;
  notifyOnFailure: boolean;
  nextRunAt: string;
  lastRunAt: string;
  lastRunStatus: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface BackupHistoryRecord {
  id: string;
  tenantId: string;
  createdBy: string;
  backupId: string;
  triggerType: 'manual' | 'scheduled' | 'pre_restore' | 'pre_reset';
  status: 'in_progress' | 'verified' | 'failed' | 'deleted';
  fileName: string;
  driveFileId: string;
  driveFolderId: string;
  driveWebViewLink: string;
  googleEmail: string;
  appVersion: string;
  schemaVersion: string;
  fileSizeBytes: number;
  recordCount: number;
  checksumSha256: string;
  encrypted: boolean;
  encryptionAlgorithm: string;
  lockedByRestore: boolean;
  moduleCountsJson: string;
  errorMessage: string;
  startedAt: string;
  completedAt: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface RestoreJobRecord {
  id: string;
  tenantId: string;
  createdBy: string;
  backupId: string;
  fileName: string;
  mode: 'full' | 'selective';
  selectedModulesJson: string;
  preRestoreBackupId: string;
  status: 'validating' | 'restoring' | 'completed' | 'rolled_back' | 'failed';
  restoredCount: number;
  warningsJson: string;
  errorMessage: string;
  actorEmail: string;
  startedAt: string;
  completedAt: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ResetJobRecord {
  id: string;
  tenantId: string;
  createdBy: string;
  operationId: string;
  resetType: 'module' | 'tenant';
  preset: 'operational' | 'factory_with_defaults' | 'custom';
  safetyBackupId: string;
  safetyBackupChecksum: string;
  status: 'running' | 'completed' | 'failed' | 'rolled_back';
  deletedTotal: number;
  reseededCount: number;
  verifiedRemainingCount: number;
  selectedModulesJson: string;
  deletedPerCollectionJson: string;
  actorEmail: string;
  reason: string;
  startedAt: string;
  completedAt: string;
  errorMessage: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PlatformBackupRecord {
  id: string;
  backupId: string;
  createdBy: string;
  actorEmail: string;
  backupType: 'full_platform' | 'pre_platform_reset';
  status: 'in_progress' | 'verified' | 'failed';
  fileName: string;
  format: 'zip' | 'json';
  appVersion: string;
  schemaVersion: string;
  totalTenants: number;
  totalCollections: number;
  totalDocuments: number;
  fileSizeBytes: number;
  checksumSha256: string;
  encrypted: boolean;
  lockedByRestore: boolean;
  summaryJson: string;
  errorMessage: string;
  startedAt: string;
  completedAt: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PlatformResetJobRecord {
  id: string;
  operationId: string;
  createdBy: string;
  actorEmail: string;
  scope: 'all_tenants_operational' | 'selected_tenants_operational' | 'selected_tenants_factory';
  safetyBackupId: string;
  safetyBackupChecksum: string;
  targetTenantIdsJson: string;
  status: 'running' | 'completed' | 'failed';
  deletedTenantsCount: number;
  deletedDocumentsTotal: number;
  protectedItemsJson: string;
  reason: string;
  startedAt: string;
  completedAt: string;
  errorMessage: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PlatformBackupTelemetry {
  id: string;
  tenantId: string;
  tenantName: string;
  driveConnected: boolean;
  connectionStatus: 'connected' | 'disconnected' | 'expired' | 'error';
  autoBackupEnabled: boolean;
  frequency: string;
  lastBackupAt: string;
  lastBackupStatus: string;
  successCount: number;
  failedCount: number;
  totalStorageBytes: number;
  nextScheduledAt: string;
  updatedAt?: unknown;
}

