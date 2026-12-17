import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  FilePlus2,
  Lock,
  Plus,
  RotateCcw,
  Save,
  Trash2,
} from 'lucide-react';
import { auth } from '../../firebase';
import { createTenantDoc } from '../../services/tenantDataService';
import { formatIdr, todayIso } from '../../lib/formatters';
import { useMotionSettings } from '../../context/MotionContext';
import {
  extractMasterCategories,
  extractMasterCycles,
  extractMasterOwners,
  extractMasterPaymentMethods,
  extractMasterPaymentStatuses,
  extractMasterSaleSchemes,
  extractMasterTxTypes,
  resolveActiveSalePrice,
} from '../../lib/masterDataEngine';
import type {
  AccountingSettingsConfig,
  BaglogBatch,
  CustomerRecord,
  DataClassification,
  EmployeeRecord,
  FinancialPeriod,
  InventoryItem,
  InvestorRecord,
  MasterItem,
  SupplierRecord,
  TenantRole,
  TransactionKind,
  TransactionLineItem,
  TransactionPaymentStatus,
  TransactionRecord,
} from '../../types/farmo';
import { PanelCard } from '../ui/Primitives';
import { MotionButton, MotionModal } from '../motion/MotionPrimitives';
import { SearchableDropdown } from '../shared/SearchableDropdown';

interface StructuredTransactionFormProps {
  tenantId: string;
  uid: string;
  userEmail: string;
  userDisplayName: string;
  role: TenantRole;
  accountingConfig: AccountingSettingsConfig;
  masterItems: MasterItem[];
  baglogs?: BaglogBatch[];
  inventory: InventoryItem[];
  employees: EmployeeRecord[];
  customers: CustomerRecord[];
  suppliers: SupplierRecord[];
  investors: InvestorRecord[];
  periods: FinancialPeriod[];
  editingDraft?: TransactionRecord | null;
  onCancelEdit?: () => void;
  onSaved: () => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

function genTxNumber(dateStr: string): string {
  const rand = Math.random().toString(36).slice(2, 7).toUpperCase();
  return `TRX-${dateStr.replace(/-/g, '')}-${rand}`;
}

function genIdempotencyKey(): string {
  return `idem_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function StructuredTransactionForm({
  tenantId,
  uid,
  userEmail,
  userDisplayName,
  role,
  accountingConfig,
  masterItems,
  baglogs = [],
  inventory,
  employees,
  customers,
  suppliers,
  investors,
  periods,
  editingDraft,
  onCancelEdit,
  onSaved,
  onNotify,
}: StructuredTransactionFormProps) {
  const { haptic } = useMotionSettings();
  const canWrite = ['tenant_super_admin', 'admin', 'finance', 'pengelola'].includes(role);

  const [txDate, setTxDate] = useState(todayIso());
  const [txNumber, setTxNumber] = useState(() => genTxNumber(todayIso()));
  const [idempotencyKey, setIdempotencyKey] = useState(() => genIdempotencyKey());
  const [txKind, setTxKind] = useState<TransactionKind>('opex');
  const [selectedTxTypeId, setSelectedTxTypeId] = useState<string>('txtype_OPX');
  const [category, setCategory] = useState('Operasional Kumbung & Perawatan');
  const [ownerUid, setOwnerUid] = useState(uid);
  const [ownerName, setOwnerName] = useState(userDisplayName || userEmail);
  const [partyId, setPartyId] = useState('');
  const [partyName, setPartyName] = useState('');
  const [cycle, setCycle] = useState('');
  const [description, setDescription] = useState('');
  const [items, setItems] = useState<TransactionLineItem[]>([
    { productName: '', quantity: 1, unit: accountingConfig.units[0] || 'kg', unitPrice: 0, lineTotal: 0, isCustom: false },
  ]);
  const [discount, setDiscount] = useState('0');
  const [tax, setTax] = useState('0');
  const [additionalFee, setAdditionalFee] = useState('0');
  const [paymentStatus, setPaymentStatus] = useState<TransactionPaymentStatus>('paid');
  const [paidAmountInput, setPaidAmountInput] = useState('0');
  const [dueDate, setDueDate] = useState(todayIso());
  const [cashAccount, setCashAccount] = useState(accountingConfig.cashAccounts[0] || 'Kas Operasional');
  const [transferTargetAccount, setTransferTargetAccount] = useState(accountingConfig.cashAccounts[1] || 'Bank Usaha');
  const [paymentMethod, setPaymentMethod] = useState('Transfer Bank');
  const [classification, setClassification] = useState<DataClassification>('actual');

  // Inline quick-add helpers
  const [newCategoryName, setNewCategoryName] = useState('');
  const [addingCat, setAddingCat] = useState(false);
  const [newPartyName, setNewPartyName] = useState('');
  const [addingParty, setAddingParty] = useState(false);

  // Modals & submit state
  const [previewOpen, setPreviewOpen] = useState(false);
  const [confirmSaveOpen, setConfirmSaveOpen] = useState(false);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [shake, setShake] = useState(false);

  // Only active, non-archived transaction types are selectable for NEW transactions
  const masterTxTypes = useMemo(() => {
    const active = extractMasterTxTypes(masterItems).filter((t) => t.active && !t.archived && !t.deleted);
    const enabledCodes = new Set(
      accountingConfig.txTypes.filter((t) => t.active).map((t) => (t.code || t.kind).toUpperCase()),
    );
    return active.filter(
      (t) => !t.systemDefault || enabledCodes.size === 0 || enabledCodes.has(t.code.toUpperCase()) || enabledCodes.has(t.kind.toUpperCase()),
    );
  }, [masterItems, accountingConfig.txTypes]);

  // Keep selectedTxTypeId valid if the current default was archived or deactivated
  useEffect(() => {
    if (editingDraft || masterTxTypes.length === 0) return;
    if (!masterTxTypes.some((t) => t.id === selectedTxTypeId)) {
      const preferred = masterTxTypes.find((t) => t.code === 'OPX') || masterTxTypes[0];
      if (preferred) {
        setSelectedTxTypeId(preferred.id);
        setTxKind(preferred.kind);
      }
    }
  }, [masterTxTypes, selectedTxTypeId, editingDraft]);

  // Load draft if user clicked "Edit Draft"
  useEffect(() => {
    if (!editingDraft) return;
    setTxDate(editingDraft.date || todayIso());
    setTxNumber(editingDraft.txNumber || genTxNumber(editingDraft.date || todayIso()));
    setIdempotencyKey(genIdempotencyKey());
    const draftKind = editingDraft.txKind || (editingDraft.type === 'income' ? 'sale' : 'opex');
    setTxKind(draftKind);
    const matched =
      (editingDraft.txTypeId && masterTxTypes.find((t) => t.id === editingDraft.txTypeId)) ||
      (editingDraft.txTypeCode && masterTxTypes.find((t) => t.code === editingDraft.txTypeCode)) ||
      masterTxTypes.find((t) => t.kind === draftKind);
    setSelectedTxTypeId(matched?.id || editingDraft.txTypeId || `txtype_${editingDraft.txTypeCode || 'OPX'}`);
    setCategory(editingDraft.category || 'Operasional Kumbung & Perawatan');
    setOwnerUid(editingDraft.ownerUid || uid);
    setOwnerName(editingDraft.ownerName || userDisplayName || userEmail);
    setPartyId(editingDraft.partyId || '');
    setPartyName(editingDraft.partyName || editingDraft.relatedParty || '');
    setCycle(editingDraft.cycle || '');
    setDescription(editingDraft.description || '');
    setItems(
      editingDraft.items && editingDraft.items.length > 0
        ? editingDraft.items
        : [{ productName: editingDraft.category, quantity: 1, unit: 'unit', unitPrice: editingDraft.amount, lineTotal: editingDraft.amount, isCustom: true }],
    );
    setDiscount(String(editingDraft.discount ?? 0));
    setTax(String(editingDraft.tax ?? 0));
    setAdditionalFee(String(editingDraft.additionalFee ?? 0));
    setPaymentStatus(editingDraft.paymentStatus || 'paid');
    setPaidAmountInput(String(editingDraft.paidAmount ?? editingDraft.amount ?? 0));
    setDueDate(editingDraft.dueDate || editingDraft.date || todayIso());
    setCashAccount(editingDraft.cashAccount || accountingConfig.cashAccounts[0] || 'Kas Operasional');
    setPaymentMethod(editingDraft.paymentMethod || 'Transfer Bank');
    setClassification(editingDraft.classification || 'actual');
  }, [editingDraft, uid, userDisplayName, userEmail, accountingConfig.cashAccounts, masterTxTypes]);

  const activeTxTypeCfg = useMemo(() => {
    const foundMaster = masterTxTypes.find((t) => t.id === selectedTxTypeId) || masterTxTypes.find((t) => t.kind === txKind);
    if (foundMaster) {
      return {
        id: foundMaster.id,
        code: foundMaster.code,
        label: foundMaster.name,
        description: foundMaster.description || '',
        group: foundMaster.group,
        requiresDescription: foundMaster.requiresDescription,
        requiresParty: foundMaster.requiresParty,
      };
    }
    const foundAcc = accountingConfig.txTypes.find((t) => t.kind === txKind) || accountingConfig.txTypes[0];
    return {
      id: foundAcc?.id || selectedTxTypeId,
      code: foundAcc?.code || 'OPX',
      label: foundAcc?.label || txKind,
      description: foundAcc?.description || '',
      group: foundAcc?.group || 'OPEX',
      requiresDescription: foundAcc?.requiresDescription ?? false,
      requiresParty: foundAcc?.requiresParty ?? false,
    };
  }, [masterTxTypes, selectedTxTypeId, accountingConfig.txTypes, txKind]);

  const masterCategories = useMemo(
    () => extractMasterCategories(masterItems),
    [masterItems],
  );

  const availableCategories = useMemo(() => {
    const byName = new Map<string, { name: string; applicableKinds: TransactionKind[]; active: boolean }>();
    for (const c of accountingConfig.categories) {
      if (c.active) byName.set(c.name.toLowerCase(), c);
    }
    for (const mc of masterCategories) {
      if (mc.active) {
        byName.set(mc.name.toLowerCase(), {
          name: mc.name,
          applicableKinds: mc.applicableKinds,
          active: mc.active,
        });
      }
    }
    const filtered = Array.from(byName.values()).filter(
      (c) => c.applicableKinds.length === 0 || c.applicableKinds.includes(txKind),
    );
    return filtered.length > 0 ? filtered : accountingConfig.categories;
  }, [accountingConfig.categories, masterCategories, txKind]);

  useEffect(() => {
    if (!availableCategories.some((c) => c.name === category) && availableCategories[0]) {
      setCategory(availableCategories[0].name);
    }
  }, [txKind, availableCategories, category]);

  const masterOwners = useMemo(
    () => extractMasterOwners(masterItems).filter((o) => o.active),
    [masterItems],
  );

  const ownerOptions = useMemo(() => {
    const list: Array<{ uid: string; name: string }> = [
      { uid, name: userDisplayName || userEmail || 'Pengguna Aktif' },
    ];
    for (const own of masterOwners) {
      list.push({ uid: own.id, name: `${own.fullName} (Pemilik · ${own.ownerCode})` });
    }
    for (const emp of employees) {
      if (emp.active && emp.name) {
        list.push({ uid: `emp_${emp.id}`, name: `${emp.name} (${emp.roleTitle})` });
      }
    }
    return list;
  }, [uid, userDisplayName, userEmail, masterOwners, employees]);

  const masterPaymentMethods = useMemo(
    () => extractMasterPaymentMethods(masterItems).filter((p) => p.active),
    [masterItems],
  );

  const masterPaymentStatuses = useMemo(
    () =>
      extractMasterPaymentStatuses(masterItems).filter((s) =>
        ['paid', 'partial', 'unpaid', 'overdue'].includes(s.code),
      ),
    [masterItems],
  );

  const masterCycles = useMemo(
    () => extractMasterCycles(masterItems, baglogs),
    [masterItems, baglogs],
  );

  const cashAccountsList = useMemo(() => {
    const set = new Set<string>(accountingConfig.cashAccounts);
    for (const pm of masterPaymentMethods) {
      if (pm.cashAccount) set.add(pm.cashAccount);
    }
    return Array.from(set);
  }, [accountingConfig.cashAccounts, masterPaymentMethods]);

  const partyOptions = useMemo(() => {
    if (txKind === 'sale' || txKind === 'income') {
      return customers
        .filter((c) => c.active !== false)
        .map((c) => ({ id: c.id, name: c.name, type: 'customer' as const }));
    }
    if (txKind === 'receivable_collection') {
      return [
        ...customers.filter((c) => c.active !== false).map((c) => ({ id: c.id, name: `${c.name} (Pelanggan)`, type: 'customer' as const })),
        ...masterOwners.map((o) => ({ id: o.id, name: `${o.fullName} (Pemilik / Kasbon)`, type: 'investor' as const })),
      ];
    }
    if (txKind === 'capital_in' || txKind === 'capital_return' || txKind === 'cash_advance') {
      return [
        ...masterOwners.map((o) => ({ id: o.id, name: `${o.fullName} (Pemilik)`, type: 'investor' as const })),
        ...investors
          .filter((i) => i.status === 'active')
          .map((i) => ({ id: i.id, name: `${i.name} (Investor)`, type: 'investor' as const })),
      ];
    }
    if (txKind === 'debt_payment' || txKind === 'capex' || txKind === 'opex' || txKind === 'purchase' || txKind === 'expense') {
      return suppliers
        .filter((s) => s.active !== false)
        .map((s) => ({ id: s.id, name: s.name, type: 'vendor' as const }));
    }
    return [
      ...customers.filter((c) => c.active !== false).map((c) => ({ id: c.id, name: `${c.name} (Pelanggan)`, type: 'customer' as const })),
      ...suppliers.filter((s) => s.active !== false).map((s) => ({ id: s.id, name: `${s.name} (Vendor)`, type: 'vendor' as const })),
      ...masterOwners.map((o) => ({ id: o.id, name: `${o.fullName} (Pemilik)`, type: 'investor' as const })),
    ];
  }, [txKind, customers, suppliers, investors, masterOwners]);

  const saleSchemes = useMemo(
    () => extractMasterSaleSchemes(masterItems).filter((s) => s.active),
    [masterItems],
  );

  const catalogProducts = useMemo(() => {
    const fromSchemes = saleSchemes.map((s) => {
      const resolved = resolveActiveSalePrice(saleSchemes, s.productName, s.salesType, txDate);
      return {
        id: s.id,
        name: `${s.productName} [${s.salesType}]`,
        rawName: s.productName,
        unit: s.unit || 'kg',
        unitPrice: resolved?.standardPrice ?? s.standardPrice,
      };
    });
    const fromMaster = masterItems
      .filter((m) => m.itemType === 'product' && m.active)
      .map((m) => {
        let price = 0;
        let unit = 'kg';
        try {
          const parsed = JSON.parse(m.meta || '{}') as { unitPrice?: number; unit?: string };
          price = Number(parsed.unitPrice || 0);
          unit = parsed.unit || 'kg';
        } catch {
          // ignore
        }
        return { id: m.id, name: m.name, rawName: m.name, unit, unitPrice: price };
      });
    const fromInv = inventory.map((i) => ({
      id: i.id,
      name: i.name,
      rawName: i.name,
      unit: i.unit || 'unit',
      unitPrice: Number(i.unitCost || 0),
    }));
    return [...fromSchemes, ...fromMaster, ...fromInv];
  }, [saleSchemes, txDate, masterItems, inventory]);

  // Live mathematical totals
  const subtotal = useMemo(
    () => items.reduce((s, it) => s + Number(it.quantity || 0) * Number(it.unitPrice || 0), 0),
    [items],
  );
  const discNum = Math.max(0, Number(discount || 0));
  const taxNum = Math.max(0, Number(tax || 0));
  const feeNum = Math.max(0, Number(additionalFee || 0));
  const grandTotal = Math.max(0, subtotal - discNum + taxNum + feeNum);

  const effectivePaidAmount = useMemo(() => {
    if (paymentStatus === 'paid') return grandTotal;
    if (paymentStatus === 'unpaid' || paymentStatus === 'overdue') return 0;
    const p = Number(paidAmountInput || 0);
    return Number.isFinite(p) ? Math.max(0, Math.min(grandTotal, p)) : 0;
  }, [paymentStatus, paidAmountInput, grandTotal]);

  const remainingAmount = Math.max(0, grandTotal - effectivePaidAmount);

  const lockedPeriod = useMemo(
    () => periods.find((p) => p.status === 'locked' && txDate >= p.startDate && txDate <= p.endDate),
    [periods, txDate],
  );

  const updateItemRow = (idx: number, patch: Partial<TransactionLineItem>) => {
    setItems((prev) =>
      prev.map((row, i) => {
        if (i !== idx) return row;
        const next = { ...row, ...patch };
        next.lineTotal = Math.round(Number(next.quantity || 0) * Number(next.unitPrice || 0) * 100) / 100;
        return next;
      }),
    );
  };

  const resetForm = () => {
    const today = todayIso();
    setTxDate(today);
    setTxNumber(genTxNumber(today));
    setIdempotencyKey(genIdempotencyKey());
    setPartyId('');
    setPartyName('');
    setCycle('');
    setDescription('');
    setItems([{ productName: '', quantity: 1, unit: accountingConfig.units[0] || 'kg', unitPrice: 0, lineTotal: 0, isCustom: false }]);
    setDiscount('0');
    setTax('0');
    setAdditionalFee('0');
    setPaymentStatus('paid');
    setPaidAmountInput('0');
    setDueDate(today);
    onCancelEdit?.();
  };

  const validateBeforeSubmit = (isDraft: boolean): string | null => {
    if (!canWrite) return 'Role Anda hanya memiliki akses lihat (read-only).';
    if (!txDate) return 'Tanggal transaksi wajib diisi.';
    if (!isDraft && lockedPeriod && txKind !== 'adjustment') {
      return `Periode "${lockedPeriod.periodName}" terkunci. Gunakan jenis Penyesuaian atau pilih tanggal lain.`;
    }
    if (!category.trim()) return 'Kategori wajib dipilih.';
    if (activeTxTypeCfg?.requiresDescription && !description.trim() && !isDraft) {
      return `Deskripsi wajib diisi untuk jenis transaksi ${activeTxTypeCfg.label}.`;
    }
    if (items.length === 0) return 'Minimal 1 baris item wajib diisi.';
    for (const it of items) {
      if (!it.productName.trim()) return 'Nama produk/item pada setiap baris wajib diisi.';
      if (!Number.isFinite(it.quantity) || it.quantity <= 0) return `Kuantitas "${it.productName}" harus > 0.`;
      if (!Number.isFinite(it.unitPrice) || it.unitPrice < 0) return `Harga satuan "${it.productName}" tidak valid.`;
    }
    if (grandTotal <= 0) return 'Total transaksi harus lebih dari Rp 0.';
    if (paymentStatus === 'partial' && (effectivePaidAmount <= 0 || effectivePaidAmount >= grandTotal)) {
      return 'Untuk status Dibayar Sebagian, isi nominal dibayar > 0 dan < Total.';
    }
    return null;
  };

  const triggerShake = () => {
    haptic('error');
    setShake(false);
    requestAnimationFrame(() => setShake(true));
    setTimeout(() => setShake(false), 380);
  };

  const submitTransaction = async (saveAsDraft: boolean) => {
    const errMsg = validateBeforeSubmit(saveAsDraft);
    if (errMsg) {
      triggerShake();
      onNotify(errMsg, 'error');
      return;
    }

    const token = await auth.currentUser?.getIdToken();
    if (!token) {
      onNotify('Sesi Firebase tidak ditemukan. Silakan muat ulang atau login ulang.', 'error');
      return;
    }

    setSubmitting(true);
    try {
      const partyObj = partyOptions.find((p) => p.id === partyId);
      const resp = await fetch('/api/accounting/transactions/commit', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          tenantId,
          draftTxId: editingDraft?.id,
          idempotencyKey,
          txNumber,
          date: txDate,
          txKind,
          txTypeId: activeTxTypeCfg.id,
          txTypeCode: activeTxTypeCfg.code,
          category,
          subcategory: activeTxTypeCfg.label || txKind,
          ownerUid,
          ownerName,
          partyType:
            partyObj?.type ||
            (txKind === 'sale' || txKind === 'receivable_collection'
              ? 'customer'
              : txKind === 'capital_in' || txKind === 'capital_return' || txKind === 'cash_advance'
                ? 'investor'
                : txKind === 'debt_payment' || txKind === 'capex' || txKind === 'opex' || txKind === 'purchase'
                  ? 'vendor'
                  : 'other'),
          partyId,
          partyName: partyName.trim(),
          description: description.trim(),
          items: items.map((it) => ({
            itemId: it.itemId || '',
            productName: it.productName.trim(),
            quantity: Number(it.quantity),
            unit: it.unit || 'unit',
            unitPrice: Number(it.unitPrice),
          })),
          discount: discNum,
          tax: taxNum,
          additionalFee: feeNum,
          cashAccount,
          transferTargetAccount: txKind === 'transfer' ? transferTargetAccount : undefined,
          paymentMethod,
          paymentStatus,
          paidAmount: effectivePaidAmount,
          dueDate,
          classification,
          cycle: cycle || undefined,
          saveAsDraft,
        }),
      });
      const json = (await resp.json()) as {
        error?: string;
        txNumber?: string;
        status?: string;
        deduplicated?: boolean;
      };
      if (!resp.ok) {
        throw new Error(json.error || 'Gagal menyimpan transaksi.');
      }

      setConfirmSaveOpen(false);
      haptic('success');
      onNotify(
        saveAsDraft
          ? `Draft ${json.txNumber} berhasil disimpan.`
          : json.status === 'pending_approval'
            ? `Transaksi ${json.txNumber} dikirim ke antrean Approval.`
            : `Transaksi ${json.txNumber} & jurnal double-entry seimbang berhasil dicatat.`,
      );
      resetForm();
      await onSaved();
    } catch (err) {
      triggerShake();
      onNotify(err instanceof Error ? err.message : 'Gagal memproses transaksi.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleQuickAddCategory = async () => {
    if (!newCategoryName.trim() || !canWrite) return;
    await createTenantDoc(tenantId, 'master_items', uid, 'cat', {
      itemType: 'category',
      code: `CAT-${Date.now().toString().slice(-4)}`,
      name: newCategoryName.trim(),
      subType: txKind,
      meta: '{}',
      active: true,
    });
    setCategory(newCategoryName.trim());
    setNewCategoryName('');
    setAddingCat(false);
    await onSaved();
    onNotify('Kategori baru ditambahkan.');
  };

  const handleQuickAddParty = async () => {
    if (!newPartyName.trim() || !canWrite) return;
    const isCust = txKind === 'sale' || txKind === 'income' || txKind === 'receivable_collection';
    const subCol = isCust ? 'customers' : 'suppliers';
    const docId = await createTenantDoc(
      tenantId,
      subCol,
      uid,
      isCust ? 'cst' : 'sup',
      isCust
        ? { name: newPartyName.trim(), phone: '', address: '', segment: 'active', notes: 'Ditambahkan dari Input Transaksi' }
        : { name: newPartyName.trim(), contact: '', category: category, address: '' },
    );
    setPartyId(docId);
    setPartyName(newPartyName.trim());
    setNewPartyName('');
    setAddingParty(false);
    await onSaved();
    onNotify(`${isCust ? 'Pelanggan' : 'Vendor'} baru ditambahkan.`);
  };

  return (
    <PanelCard
      title={editingDraft ? `Lanjutkan Draft Transaksi (${editingDraft.txNumber || editingDraft.id})` : 'Input Transaksi Terstruktur (13-Field Multi-Item)'}
      subtitle="Validasi periode terkunci, kalkulasi multi-item otomatis, pelacakan status bayar & posting jurnal seimbang dari server"
      action={
        <span className="font-mono text-xs px-2.5 py-1 rounded-md bg-[#EAF2EC] dark:bg-[#142B21] text-[#0C3B2E] dark:text-[#86C390] font-semibold">
          ID: {txNumber}
        </span>
      }
    >
      {!canWrite && (
        <div className="mb-4 p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200 text-xs flex items-center gap-2">
          <Lock className="w-4 h-4 shrink-0" />
          <span>Role <strong>{role}</strong> hanya memiliki hak akses baca pada modul transaksi keuangan.</span>
        </div>
      )}

      {lockedPeriod && (
        <div className="mb-4 p-3 rounded-lg bg-red-50 dark:bg-red-950/30 text-red-800 dark:text-red-300 text-xs flex items-center gap-2">
          <Lock className="w-4 h-4 shrink-0" />
          <span>
            Periode <strong>{lockedPeriod.periodName}</strong> ({lockedPeriod.startDate} s/d {lockedPeriod.endDate}) terkunci. Pilih tanggal lain atau gunakan jenis <strong>Penyesuaian</strong>.
          </span>
        </div>
      )}

      <div className={`space-y-5 text-xs ${shake ? 'farmo-shake' : ''}`}>
        {/* Row 1: ID, Tanggal, Jenis Transaksi, Kategori */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="block font-medium mb-1">1. ID Transaksi (Otomatis)</label>
            <input
              readOnly
              value={txNumber}
              className="w-full px-3 py-2 rounded-lg border border-[#E2E8E3] dark:border-[#1B3529] bg-[#F6F8F6] dark:bg-[#11241B] font-mono text-[#5B6D62]"
            />
          </div>
          <div>
            <label className="block font-medium mb-1">2. Tanggal *</label>
            <input
              type="date"
              value={txDate}
              onChange={(e) => {
                setTxDate(e.target.value);
                if (!editingDraft) setTxNumber(genTxNumber(e.target.value || todayIso()));
              }}
              className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent"
            />
          </div>
          <div>
            <label className="block font-medium mb-1">3. Jenis Transaksi *</label>
            <SearchableDropdown
              value={selectedTxTypeId}
              onChange={(val) => {
                const chosen = masterTxTypes.find((t) => t.id === val);
                if (chosen) {
                  setSelectedTxTypeId(chosen.id);
                  setTxKind(chosen.kind);
                }
              }}
              options={masterTxTypes.map((t) => ({
                value: t.id,
                label: `${t.code} — ${t.name}`,
                meta: t.group,
                active: t.active,
              }))}
              placeholder="Pilih jenis transaksi..."
              searchPlaceholder="Cari kode / jenis transaksi..."
              ariaLabel="Jenis Transaksi"
            />
            {activeTxTypeCfg.description && (
              <p className="text-[10.5px] text-[#5B6D62] dark:text-[#96AEA0] mt-1">
                {activeTxTypeCfg.group} · {activeTxTypeCfg.description}
              </p>
            )}
          </div>
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="font-medium">4. Kategori *</label>
              {canWrite && (
                <button type="button" onClick={() => setAddingCat((v) => !v)} className="text-[11px] text-[#0C3B2E] dark:text-[#86C390] underline">
                  + Kategori
                </button>
              )}
            </div>
            {addingCat ? (
              <div className="flex gap-1">
                <input
                  value={newCategoryName}
                  onChange={(e) => setNewCategoryName(e.target.value)}
                  placeholder="Nama kategori..."
                  className="flex-1 px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent"
                />
                <button type="button" onClick={() => void handleQuickAddCategory()} className="px-3 py-2 rounded-full bg-[#0C3B2E] text-white font-semibold">
                  Ok
                </button>
              </div>
            ) : (
              <SearchableDropdown
                value={category}
                onChange={(val) => setCategory(val)}
                options={availableCategories.map((c) => ({
                  value: c.name,
                  label: c.name,
                  active: c.active,
                }))}
                placeholder="Pilih kategori..."
                searchPlaceholder="Cari kategori..."
                ariaLabel="Kategori Transaksi"
              />
            )}
          </div>
        </div>

        {/* Row 2: Nama Pemilik, Pelanggan/Vendor, Akun Kas, Klasifikasi */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="block font-medium mb-1">5. Nama Pemilik (Penanggung Jawab)</label>
            <SearchableDropdown
              value={ownerUid}
              onChange={(val) => {
                setOwnerUid(val);
                const found = ownerOptions.find((o) => o.uid === val);
                if (found) setOwnerName(found.name);
              }}
              options={ownerOptions.map((o) => ({
                value: o.uid,
                label: o.name,
              }))}
              placeholder="Pilih penanggung jawab..."
              searchPlaceholder="Cari pemilik / pekerja..."
              ariaLabel="Nama Pemilik"
            />
          </div>
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="font-medium">6. Pelanggan / Vendor / Pihak Terkait</label>
              {canWrite && (
                <button type="button" onClick={() => setAddingParty((v) => !v)} className="text-[11px] text-[#0C3B2E] dark:text-[#86C390] underline">
                  + Baru
                </button>
              )}
            </div>
            {addingParty ? (
              <div className="flex gap-1">
                <input
                  value={newPartyName}
                  onChange={(e) => setNewPartyName(e.target.value)}
                  placeholder="Nama pihak..."
                  className="flex-1 px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent"
                />
                <button type="button" onClick={() => void handleQuickAddParty()} className="px-3 py-2 rounded-full bg-[#0C3B2E] text-white font-semibold">
                  Ok
                </button>
              </div>
            ) : (
              <div className="space-y-1">
                <SearchableDropdown
                  value={partyId}
                  onChange={(pid) => {
                    setPartyId(pid);
                    const found = partyOptions.find((p) => p.id === pid);
                    setPartyName(found ? found.name : '');
                  }}
                  options={[
                    { value: '', label: '-- Pilih atau Ketik Manual --' },
                    ...partyOptions.map((p) => ({
                      value: p.id,
                      label: p.name,
                      meta: p.type.toUpperCase(),
                    })),
                  ]}
                  placeholder="Pilih pihak terkait..."
                  searchPlaceholder="Cari pelanggan / vendor..."
                  ariaLabel="Pelanggan / Vendor / Pihak Terkait"
                />
                {!partyId && (
                  <input
                    value={partyName}
                    onChange={(e) => setPartyName(e.target.value)}
                    placeholder="Atau ketik nama pihak terkait..."
                    className="w-full px-3 py-1.5 rounded-2xl border border-[#E2E8E3] dark:border-[#1B3529] bg-transparent text-[11px]"
                  />
                )}
              </div>
            )}
          </div>
          <div>
            <label className="block font-medium mb-1">Akun Kas / Bank</label>
            <SearchableDropdown
              value={cashAccount}
              onChange={(val) => setCashAccount(val)}
              options={cashAccountsList.map((acc) => ({
                value: acc,
                label: acc,
              }))}
              placeholder="Pilih akun kas..."
              searchPlaceholder="Cari akun kas..."
              ariaLabel="Akun Kas / Bank"
            />
            {txKind === 'transfer' && (
              <div className="mt-1.5">
                <label className="block text-[11px] text-[#5B6D62] mb-0.5">Rekening Tujuan Transfer</label>
                <SearchableDropdown
                  size="sm"
                  value={transferTargetAccount}
                  onChange={(val) => setTransferTargetAccount(val)}
                  options={cashAccountsList.map((acc) => ({
                    value: acc,
                    label: acc,
                  }))}
                  placeholder="Pilih rekening tujuan..."
                  searchPlaceholder="Cari rekening tujuan..."
                  ariaLabel="Rekening Tujuan Transfer"
                />
              </div>
            )}
          </div>
          <div className="space-y-2">
            <div>
              <label className="block font-medium mb-1">Klasifikasi Data</label>
              <SearchableDropdown
                value={classification}
                onChange={(val) => setClassification(val as DataClassification)}
                options={[
                  { value: 'actual', label: 'Actual (Riil)' },
                  { value: 'estimate', label: 'Estimate (Estimasi)' },
                  { value: 'adjustment', label: 'Adjustment (Penyesuaian)' },
                  { value: 'unverified', label: 'Unverified' },
                ]}
                placeholder="Pilih klasifikasi..."
                searchPlaceholder="Cari klasifikasi..."
                ariaLabel="Klasifikasi Data"
              />
            </div>
            {masterCycles.length > 0 && (
              <div>
                <label className="block text-[11px] font-medium mb-0.5 text-[#5B6D62]">Siklus Produksi (Opsional)</label>
                <SearchableDropdown
                  size="sm"
                  value={cycle}
                  onChange={(val) => setCycle(val)}
                  options={[
                    { value: '', label: `Otomatis (${txDate.slice(0, 7)})` },
                    ...masterCycles.map((c) => ({
                      value: c.cycleCode,
                      label: `${c.cycleCode} · ${c.kumbung} (${c.status})`,
                    })),
                  ]}
                  placeholder={`Otomatis (${txDate.slice(0, 7)})`}
                  searchPlaceholder="Cari siklus produksi..."
                  ariaLabel="Siklus Produksi"
                />
              </div>
            )}
          </div>
        </div>

        {/* Row 3: Deskripsi */}
        <div>
          <label className="block font-medium mb-1">
            7. Deskripsi Transaksi {activeTxTypeCfg?.requiresDescription ? '*' : '(Opsional)'}
          </label>
          <textarea
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Jelaskan detail transaksi, nomor nota eksternal, atau tujuan pengeluaran/pemasukan..."
            className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent"
          />
        </div>

        {/* Section 8-11: Multi-Item Lines */}
        <div className="rounded-xl border border-[#DCE6DE] dark:border-[#214132] bg-[#FAFBF9] dark:bg-[#0B1913] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">
                8–11. Daftar Produk / Item Transaksi ({items.length} baris)
              </div>
              <div className="text-[11px] text-[#5B6D62]">
                Pilih produk dari katalog master/gudang atau aktifkan Input Kustom
              </div>
            </div>
            <MotionButton
              type="button"
              onClick={() =>
                setItems((prev) => [
                  ...prev,
                  { productName: '', quantity: 1, unit: accountingConfig.units[0] || 'kg', unitPrice: 0, lineTotal: 0, isCustom: false },
                ])
              }
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#0C3B2E] text-white font-semibold"
            >
              <Plus className="w-3.5 h-3.5" />
              Tambah Item
            </MotionButton>
          </div>

          <div className="space-y-2.5">
            {items.map((row, idx) => (
              <div
                key={idx}
                className="grid grid-cols-1 md:grid-cols-12 gap-2 items-end p-3 rounded-lg bg-white dark:bg-[#0D1E17] border border-[#E6EDE8] dark:border-[#1B3529]"
              >
                <div className="md:col-span-4">
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[11px] font-medium">Produk / Item</label>
                    {catalogProducts.length > 0 && (
                      <button
                        type="button"
                        onClick={() => updateItemRow(idx, { isCustom: !row.isCustom })}
                        className="text-[10.5px] text-[#0C3B2E] dark:text-[#86C390] underline"
                      >
                        {row.isCustom ? 'Pilih dari Katalog' : 'Input Kustom'}
                      </button>
                    )}
                  </div>
                  {!row.isCustom && catalogProducts.length > 0 ? (
                    <SearchableDropdown
                      value={row.itemId || ''}
                      onChange={(val) => {
                        const prod = catalogProducts.find((p) => p.id === val);
                        if (prod) {
                          updateItemRow(idx, {
                            itemId: prod.id,
                            productName: prod.rawName,
                            unit: prod.unit,
                            unitPrice: prod.unitPrice,
                          });
                        } else {
                          updateItemRow(idx, { itemId: '', productName: '' });
                        }
                      }}
                      options={[
                        { value: '', label: '-- Pilih Item --' },
                        ...catalogProducts.map((p) => ({
                          value: p.id,
                          label: `${p.name} (${p.unit})`,
                          meta: formatIdr(p.unitPrice),
                        })),
                      ]}
                      placeholder="-- Pilih Item --"
                      searchPlaceholder="Cari produk / item..."
                      ariaLabel="Produk / Item"
                    />
                  ) : (
                    <input
                      value={row.productName}
                      onChange={(e) => updateItemRow(idx, { productName: e.target.value })}
                      placeholder="Nama produk / layanan..."
                      className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent"
                    />
                  )}
                </div>

                <div className="md:col-span-2">
                  <label className="block text-[11px] font-medium mb-1">9. Kuantitas</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={row.quantity}
                    onChange={(e) => updateItemRow(idx, { quantity: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono"
                  />
                </div>

                <div className="md:col-span-2">
                  <label className="block text-[11px] font-medium mb-1">10. Satuan</label>
                  <SearchableDropdown
                    value={row.unit}
                    onChange={(val) => updateItemRow(idx, { unit: val })}
                    options={accountingConfig.units.map((u) => ({
                      value: u,
                      label: u,
                    }))}
                    placeholder="Satuan..."
                    searchPlaceholder="Cari satuan..."
                    ariaLabel="Satuan"
                    menuMinWidth={160}
                  />
                </div>

                <div className="md:col-span-2">
                  <label className="block text-[11px] font-medium mb-1">11. Harga Satuan</label>
                  <input
                    type="number"
                    min="0"
                    value={row.unitPrice}
                    onChange={(e) => updateItemRow(idx, { unitPrice: Number(e.target.value) })}
                    className="w-full px-2.5 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono"
                  />
                </div>

                <div className="md:col-span-2 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[10.5px] text-[#5B6D62]">Subtotal</div>
                    <div className="font-mono font-semibold truncate">{formatIdr(row.quantity * row.unitPrice)}</div>
                  </div>
                  {items.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setItems((prev) => prev.filter((_, i) => i !== idx))}
                      title="Hapus baris"
                      className="p-1.5 rounded text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Section 12 & 13: Total Breakdown & Payment Status */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-xl border border-[#DCE6DE] dark:border-[#214132] p-4 space-y-3">
            <div className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">
              12. Ringkasan Kalkulasi Total
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-[11px] text-[#5B6D62] mb-1">Diskon (IDR)</label>
                <input type="number" min="0" value={discount} onChange={(e) => setDiscount(e.target.value)} className="w-full px-2.5 py-1.5 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
              </div>
              <div>
                <label className="block text-[11px] text-[#5B6D62] mb-1">Pajak (IDR)</label>
                <input type="number" min="0" value={tax} onChange={(e) => setTax(e.target.value)} className="w-full px-2.5 py-1.5 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
              </div>
              <div>
                <label className="block text-[11px] text-[#5B6D62] mb-1">Biaya Tambahan</label>
                <input type="number" min="0" value={additionalFee} onChange={(e) => setAdditionalFee(e.target.value)} className="w-full px-2.5 py-1.5 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
              </div>
            </div>
            <div className="pt-2 border-t border-[#EBF0EC] dark:border-[#183025] space-y-1 text-xs">
              <div className="flex justify-between">
                <span className="text-[#5B6D62]">Subtotal Item</span>
                <span className="font-mono">{formatIdr(subtotal)}</span>
              </div>
              <div className="flex justify-between text-base font-bold text-[#0C3B2E] dark:text-[#86C390]">
                <span>Total Akhir</span>
                <span className="font-mono">{formatIdr(grandTotal)}</span>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-[#DCE6DE] dark:border-[#214132] p-4 space-y-3">
            <div className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">
              13. Status Pembayaran &amp; Pelacakan Tagihan
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] text-[#5B6D62] mb-1">Status Bayar</label>
                <SearchableDropdown
                  value={paymentStatus}
                  onChange={(val) => setPaymentStatus(val as TransactionPaymentStatus)}
                  options={masterPaymentStatuses.map((st) => ({
                    value: st.code,
                    label: st.name,
                    active: st.active,
                  }))}
                  placeholder="Pilih status bayar..."
                  searchPlaceholder="Cari status bayar..."
                  ariaLabel="Status Bayar"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#5B6D62] mb-1">Metode Pembayaran</label>
                <SearchableDropdown
                  value={paymentMethod}
                  onChange={(chosen) => {
                    setPaymentMethod(chosen);
                    const pmObj = masterPaymentMethods.find((m) => m.name === chosen);
                    if (pmObj?.cashAccount) {
                      setCashAccount(pmObj.cashAccount);
                    }
                  }}
                  options={[
                    ...masterPaymentMethods.map((pm) => ({
                      value: pm.name,
                      label: pm.name,
                      meta: pm.cashAccount,
                      active: pm.active,
                    })),
                    ...(!masterPaymentMethods.some((pm) => pm.name === paymentMethod) && paymentMethod
                      ? [{ value: paymentMethod, label: paymentMethod, active: false }]
                      : []),
                  ]}
                  placeholder="Pilih metode pembayaran..."
                  searchPlaceholder="Cari metode pembayaran..."
                  ariaLabel="Metode Pembayaran"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#5B6D62] mb-1">Nominal Dibayar (IDR)</label>
                <input
                  type="number"
                  min="0"
                  max={grandTotal}
                  disabled={paymentStatus !== 'partial'}
                  value={paymentStatus === 'partial' ? paidAmountInput : effectivePaidAmount}
                  onChange={(e) => setPaidAmountInput(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono disabled:opacity-65"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#5B6D62] mb-1">Jatuh Tempo</label>
                <input
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono"
                />
              </div>
            </div>
            <div className="flex justify-between pt-1 text-xs font-medium">
              <span className="text-[#5B6D62]">Sisa Piutang / Utang:</span>
              <span className={`font-mono font-semibold ${remainingAmount > 0 ? 'text-[#BB8A52]' : 'text-[#16794B]'}`}>
                {formatIdr(remainingAmount)}
              </span>
            </div>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#EBF0EC] dark:border-[#183025]">
          <div className="flex flex-wrap items-center gap-2">
            <MotionButton
              type="button"
              disabled={!canWrite || submitting}
              onClick={() => void submitTransaction(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] font-medium hover:bg-[#EFF3F0] dark:hover:bg-[#152B21] disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              Simpan Draft
            </MotionButton>
            <MotionButton
              type="button"
              onClick={() => setPreviewOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] font-medium hover:bg-[#EFF3F0] dark:hover:bg-[#152B21]"
            >
              <Eye className="w-3.5 h-3.5" />
              Pratinjau Jurnal
            </MotionButton>
            <MotionButton
              type="button"
              onClick={() => setConfirmResetOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] text-[#5B6D62] hover:text-red-700"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset Form
            </MotionButton>
          </div>

          <MotionButton
            type="button"
            disabled={!canWrite || submitting}
            onClick={() => {
              const errMsg = validateBeforeSubmit(false);
              if (errMsg) {
                triggerShake();
                onNotify(errMsg, 'error');
                return;
              }
              setConfirmSaveOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-lg bg-[#0C3B2E] text-white font-semibold hover:bg-[#145240] disabled:opacity-50"
          >
            <FilePlus2 className="w-4 h-4" />
            Simpan Transaksi
          </MotionButton>
        </div>
      </div>

      {/* Preview Modal */}
      <MotionModal
        open={previewOpen}
        onClose={() => setPreviewOpen(false)}
        title={`Pratinjau Transaksi ${txNumber}`}
        subtitle={`${txDate} · ${activeTxTypeCfg?.label || txKind} · ${category}`}
        maxWidthClass="max-w-xl"
      >
        <div className="space-y-4 text-xs">
          <div className="grid grid-cols-2 gap-2 p-3 rounded-lg bg-[#F6F8F6] dark:bg-[#11241B]">
            <div><span className="text-[#5B6D62]">Pemilik:</span> <strong>{ownerName}</strong></div>
            <div><span className="text-[#5B6D62]">Pihak Terkait:</span> <strong>{partyName || '-'}</strong></div>
            <div><span className="text-[#5B6D62]">Kas/Bank:</span> <strong>{cashAccount}</strong></div>
            <div><span className="text-[#5B6D62]">Status Bayar:</span> <strong className="uppercase">{paymentStatus}</strong></div>
          </div>
          <table className="w-full text-left">
            <thead>
              <tr className="border-b border-[#EBF0EC] dark:border-[#183025] text-[#5B6D62]">
                <th className="py-1.5">Item</th>
                <th className="py-1.5 text-right">Qty</th>
                <th className="py-1.5 text-right">Harga</th>
                <th className="py-1.5 text-right">Subtotal</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EBF0EC] dark:divide-[#183025]">
              {items.map((it, i) => (
                <tr key={i}>
                  <td className="py-1.5">{it.productName || '(Belum diisi)'}</td>
                  <td className="py-1.5 text-right font-mono">{it.quantity} {it.unit}</td>
                  <td className="py-1.5 text-right font-mono">{formatIdr(it.unitPrice)}</td>
                  <td className="py-1.5 text-right font-mono font-semibold">{formatIdr(it.quantity * it.unitPrice)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="p-3 rounded-lg bg-[#EAF2EC] dark:bg-[#142B21] flex justify-between font-bold text-sm text-[#0C3B2E] dark:text-[#EAF3ED]">
            <span>Total Transaksi ({paymentStatus})</span>
            <span className="font-mono">{formatIdr(grandTotal)}</span>
          </div>
        </div>
      </MotionModal>

      {/* Confirm Save Modal */}
      <MotionModal
        open={confirmSaveOpen}
        onClose={() => setConfirmSaveOpen(false)}
        title="Konfirmasi Posting Transaksi"
        subtitle={`ID ${txNumber} akan divalidasi server dan diposting ke buku besar`}
        maxWidthClass="max-w-md"
      >
        <div className="space-y-4 text-xs">
          <p className="text-[#44544A] dark:text-[#96AEA0]">
            Pastikan total <strong>{formatIdr(grandTotal)}</strong> ({items.length} item) dan status bayar <strong>{paymentStatus.toUpperCase()}</strong> sudah benar.
          </p>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setConfirmSaveOpen(false)} className="px-4 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435]">
              Batal
            </button>
            <MotionButton
              type="button"
              motionState={submitting ? 'loading' : 'idle'}
              loadingLabel="Memvalidasi & Posting..."
              onClick={() => void submitTransaction(false)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0C3B2E] text-white font-semibold"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              Konfirmasi &amp; Simpan
            </MotionButton>
          </div>
        </div>
      </MotionModal>

      {/* Confirm Reset Modal */}
      <MotionModal
        open={confirmResetOpen}
        onClose={() => setConfirmResetOpen(false)}
        title="Reset Formulir Transaksi?"
        maxWidthClass="max-w-sm"
      >
        <div className="space-y-4 text-xs">
          <p className="text-[#5B6D62]">Seluruh isian yang belum disimpan akan dikosongkan.</p>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setConfirmResetOpen(false)} className="px-3.5 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435]">
              Batal
            </button>
            <button
              type="button"
              onClick={() => {
                resetForm();
                setConfirmResetOpen(false);
                onNotify('Formulir transaksi direset.');
              }}
              className="px-3.5 py-2 rounded-lg bg-red-700 text-white font-semibold"
            >
              Ya, Reset
            </button>
          </div>
        </div>
      </MotionModal>
    </PanelCard>
  );
}
