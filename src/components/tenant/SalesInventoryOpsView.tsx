import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  FileDown,
  Image as ImageIcon,
  PackageCheck,
  ShoppingCart,
  UserPlus,
  XCircle,
} from 'lucide-react';
import { createTenantDoc, updateTenantDoc } from '../../services/tenantDataService';
import { deleteCrudRecord, saveCrudRecord } from '../../services/crudService';
import { STANDARD_TOAST_MESSAGES, useToast } from '../../context/ToastContext';
import { exportInvoicePdf, exportInvoicePng } from '../../services/reportExportService';
import {
  computeCustomerReceivableBalance,
  extractMasterSaleSchemes,
  resolveActiveSalePrice,
} from '../../lib/masterDataEngine';
import { formatIdr, formatKg, todayIso } from '../../lib/formatters';
import { useMotionSettings } from '../../context/MotionContext';
import type {
  ApprovalRecord,
  CustomerRecord,
  DocumentRecord,
  InventoryItem,
  InventoryMovement,
  MasterItem,
  PurchaseOrder,
  SaleRecord,
  SupplierRecord,
  TaskRecord,
  Tenant,
  TenantRole,
  TransactionRecord,
} from '../../types/farmo';
import { KpiMetric, PanelCard, StatusText } from '../ui/Primitives';
import { TenantLogo } from '../branding/TenantLogo';
import { MotionButton, MotionModal } from '../motion/MotionPrimitives';
import { KpiDrilldownModal, type KpiDrilldownData } from '../dashboard/KpiDrilldownModal';
import { TableToolbar, DEFAULT_SORT_OPTIONS } from '../shared/TableToolbar';
import { DataTable, type DataTableColumn } from '../shared/DataTable';
import { UniversalFormModal } from '../shared/UniversalFormModal';
import { DeleteConfirmationModal } from '../shared/DeleteConfirmationModal';
import type { CrudFieldRule } from '../../services/validationService';

interface Props {
  tenant: Tenant;
  tenantLogoUrl?: string | null;
  uid: string;
  userEmail: string;
  role: TenantRole;
  initialSubTab?: SubTab;
  onSubTabChange?: (sub: SubTab) => void;
  customers: CustomerRecord[];
  sales: SaleRecord[];
  transactions?: TransactionRecord[];
  suppliers: SupplierRecord[];
  inventory: InventoryItem[];
  movements: InventoryMovement[];
  purchaseOrders: PurchaseOrder[];
  tasks: TaskRecord[];
  approvals: ApprovalRecord[];
  documents: DocumentRecord[];
  masterItems?: MasterItem[];
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

type SubTab = 'sales' | 'crm' | 'inventory' | 'procurement' | 'ops';

const CHANNEL_LABEL: Record<SaleRecord['channel'], string> = {
  tiramo_revenue: 'Omzet Usaha',
  consignment: 'Konsinyasi',
  free_non_revenue: 'Gratis / Non-Omzet',
};

const PAY_STATUS_LABEL: Record<SaleRecord['paymentStatus'], string> = {
  paid: 'Lunas',
  receivable: 'Piutang',
  returned: 'Retur',
};

const SEGMENT_LABEL: Record<CustomerRecord['segment'], string> = {
  active: 'Aktif',
  potential: 'Potensial',
  inactive: 'Tidak Aktif',
};

const INV_CATEGORY_LABEL: Record<InventoryItem['category'], string> = {
  baglog: 'Baglog',
  raw_material: 'Bahan Baku',
  operational: 'Operasional',
  packaging: 'Kemasan',
  equipment: 'Peralatan',
  harvest: 'Hasil Panen',
  finished_good: 'Produk Siap Jual',
};

const MOVE_TYPE_LABEL: Record<InventoryMovement['movementType'], string> = {
  in: 'Stok Masuk',
  out: 'Stok Keluar',
  transfer: 'Transfer Gudang',
  opname: 'Stock Opname',
  adjustment: 'Penyesuaian',
  damage: 'Rusak / Susut',
};

export function SalesInventoryOpsView({
  tenant,
  tenantLogoUrl,
  uid,
  userEmail,
  role,
  initialSubTab,
  onSubTabChange,
  customers,
  sales,
  transactions = [],
  suppliers,
  inventory,
  movements,
  purchaseOrders,
  tasks,
  approvals,
  documents,
  masterItems = [],
  onRefresh,
}: Props) {
  const { haptic } = useMotionSettings();
  const { showLoading, resolveToast } = useToast();
  const [subTab, setSubTab] = useState<SubTab>(initialSubTab || 'sales');

  useEffect(() => {
    if (initialSubTab) setSubTab(initialSubTab);
  }, [initialSubTab]);

  const switchSub = (next: SubTab) => {
    setSubTab(next);
    onSubTabChange?.(next);
  };

  // RBAC aligned with firestore.rules & serverCrud.ts
  const canCreate = ['tenant_super_admin', 'admin', 'finance', 'pengelola', 'anggota'].includes(role);
  const canEdit = ['tenant_super_admin', 'admin', 'finance', 'pengelola'].includes(role);
  const canDelete = ['tenant_super_admin', 'admin'].includes(role);
  const canApprove = ['tenant_super_admin', 'admin', 'finance'].includes(role);

  const saleSchemes = useMemo(
    () => extractMasterSaleSchemes(masterItems).filter((s) => s.active),
    [masterItems],
  );

  // Shared Drill-down & Preview
  const [drilldown, setDrilldown] = useState<KpiDrilldownData | null>(null);
  const [previewSale, setPreviewSale] = useState<SaleRecord | null>(null);

  // Toolbar states: Sales
  const [saleSearch, setSaleSearch] = useState('');
  const [saleSort, setSaleSort] = useState('newest');
  const [saleChannelFilter, setSaleChannelFilter] = useState('all');
  const [salePayFilter, setSalePayFilter] = useState('all');
  const [saleStartDate, setSaleStartDate] = useState('');
  const [saleEndDate, setSaleEndDate] = useState('');

  // Toolbar states: CRM
  const [crmSearch, setCrmSearch] = useState('');
  const [crmSort, setCrmSort] = useState('highest');
  const [crmSegFilter, setCrmSegFilter] = useState('all');

  // Toolbar states: Inventory
  const [invSearch, setInvSearch] = useState('');
  const [invSort, setInvSort] = useState('name_asc');
  const [invCatFilter, setInvCatFilter] = useState('all');
  const [invStockFilter, setInvStockFilter] = useState('all');

  // Toolbar states: Procurement
  const [poSearch, setPoSearch] = useState('');
  const [poSort, setPoSort] = useState('newest');
  const [poStatusFilter, setPoStatusFilter] = useState('all');
  const [poTypeFilter, setPoTypeFilter] = useState('all');

  // Toolbar states: Ops (Tasks & Docs)
  const [taskSearch, setTaskSearch] = useState('');
  const [taskSort, setTaskSort] = useState('newest');
  const [taskStatusFilter, setTaskStatusFilter] = useState('all');
  const [docSearch, setDocSearch] = useState('');
  const [docSort, setDocSort] = useState('newest');
  const [docCatFilter, setDocCatFilter] = useState('all');

  // Form Modal states
  const [saleFormModal, setSaleFormModal] = useState<{ open: boolean; editing: SaleRecord | null }>({
    open: false,
    editing: null,
  });
  const [crmFormModal, setCrmFormModal] = useState<{
    open: boolean;
    editing: CustomerRecord | null;
  }>({ open: false, editing: null });
  const [skuFormModal, setSkuFormModal] = useState<{
    open: boolean;
    editing: InventoryItem | null;
  }>({ open: false, editing: null });
  const [moveFormModal, setMoveFormModal] = useState<{
    open: boolean;
    editing: InventoryMovement | null;
  }>({ open: false, editing: null });
  const [poFormModal, setPoFormModal] = useState<{
    open: boolean;
    editing: PurchaseOrder | null;
  }>({ open: false, editing: null });
  const [taskFormModal, setTaskFormModal] = useState<{
    open: boolean;
    editing: TaskRecord | null;
  }>({ open: false, editing: null });
  const [docFormModal, setDocFormModal] = useState<{
    open: boolean;
    editing: DocumentRecord | null;
  }>({ open: false, editing: null });

  // Delete confirmation target
  const [deleteTarget, setDeleteTarget] = useState<{
    collection:
      | 'sales'
      | 'customers'
      | 'inventory_items'
      | 'inventory_movements'
      | 'purchase_orders'
      | 'tasks'
      | 'documents';
    docId: string;
    label: string;
    allowSoftDeactivate?: boolean;
  } | null>(null);

  // Derived CRM metrics
  const crmMetrics = useMemo(() => {
    return customers.map((c) => {
      const orders = sales.filter(
        (s) => s.customerId === c.id || s.customerName.toLowerCase() === c.name.toLowerCase(),
      );
      const spend = orders.reduce((sum, o) => sum + o.total, 0);
      const { openReceivable } = computeCustomerReceivableBalance(c, sales, transactions);
      return {
        ...c,
        orderCount: orders.length,
        totalSpend: spend,
        outstanding: openReceivable,
        avgOrder: orders.length > 0 ? spend / orders.length : 0,
      };
    });
  }, [customers, sales, transactions]);

  const inventoryValue = useMemo(
    () => inventory.reduce((s, i) => s + i.currentStock * i.unitCost, 0),
    [inventory],
  );
  const lowStockItems = useMemo(
    () => inventory.filter((i) => i.currentStock <= i.minStock),
    [inventory],
  );

  // Filtered datasets
  const filteredSales = useMemo(() => {
    const q = saleSearch.trim().toLowerCase();
    const list = sales.filter((s) => {
      if (saleChannelFilter !== 'all' && s.channel !== saleChannelFilter) return false;
      if (salePayFilter !== 'all' && s.paymentStatus !== salePayFilter) return false;
      if (saleStartDate && s.date < saleStartDate) return false;
      if (saleEndDate && s.date > saleEndDate) return false;
      if (!q) return true;
      return (
        s.invoiceNumber.toLowerCase().includes(q) ||
        s.customerName.toLowerCase().includes(q) ||
        s.product.toLowerCase().includes(q)
      );
    });
    return [...list].sort((a, b) => {
      if (saleSort === 'oldest') return a.date.localeCompare(b.date);
      if (saleSort === 'highest') return b.total - a.total;
      if (saleSort === 'lowest') return a.total - b.total;
      return b.date.localeCompare(a.date);
    });
  }, [sales, saleSearch, saleSort, saleChannelFilter, salePayFilter, saleStartDate, saleEndDate]);

  const filteredCrm = useMemo(() => {
    const q = crmSearch.trim().toLowerCase();
    const list = crmMetrics.filter((c) => {
      if (crmSegFilter !== 'all' && c.segment !== crmSegFilter) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        (c.phone || '').toLowerCase().includes(q) ||
        (c.address || '').toLowerCase().includes(q) ||
        (c.customerCode || '').toLowerCase().includes(q)
      );
    });
    return [...list].sort((a, b) => {
      if (crmSort === 'lowest') return a.totalSpend - b.totalSpend;
      if (crmSort === 'name_asc') return a.name.localeCompare(b.name);
      if (crmSort === 'name_desc') return b.name.localeCompare(a.name);
      return b.totalSpend - a.totalSpend;
    });
  }, [crmMetrics, crmSearch, crmSort, crmSegFilter]);

  const filteredInventory = useMemo(() => {
    const q = invSearch.trim().toLowerCase();
    const list = inventory.filter((i) => {
      if (invCatFilter !== 'all' && i.category !== invCatFilter) return false;
      if (invStockFilter === 'low' && i.currentStock > i.minStock) return false;
      if (invStockFilter === 'ok' && i.currentStock <= i.minStock) return false;
      if (!q) return true;
      return (
        i.name.toLowerCase().includes(q) ||
        i.sku.toLowerCase().includes(q) ||
        i.category.toLowerCase().includes(q)
      );
    });
    return [...list].sort((a, b) => {
      if (invSort === 'highest') return b.currentStock * b.unitCost - a.currentStock * a.unitCost;
      if (invSort === 'lowest') return a.currentStock * a.unitCost - b.currentStock * b.unitCost;
      if (invSort === 'name_desc') return b.name.localeCompare(a.name);
      return a.name.localeCompare(b.name);
    });
  }, [inventory, invSearch, invSort, invCatFilter, invStockFilter]);

  const filteredPos = useMemo(() => {
    const q = poSearch.trim().toLowerCase();
    const list = purchaseOrders.filter((po) => {
      if (poStatusFilter !== 'all' && po.status !== poStatusFilter) return false;
      if (poTypeFilter !== 'all' && po.docType !== poTypeFilter) return false;
      if (!q) return true;
      return (
        po.poNumber.toLowerCase().includes(q) ||
        po.supplierName.toLowerCase().includes(q) ||
        po.itemSummary.toLowerCase().includes(q)
      );
    });
    return [...list].sort((a, b) => {
      if (poSort === 'oldest') return a.date.localeCompare(b.date);
      if (poSort === 'highest') return b.totalAmount - a.totalAmount;
      if (poSort === 'lowest') return a.totalAmount - b.totalAmount;
      return b.date.localeCompare(a.date);
    });
  }, [purchaseOrders, poSearch, poSort, poStatusFilter, poTypeFilter]);

  const filteredTasks = useMemo(() => {
    const q = taskSearch.trim().toLowerCase();
    const list = tasks.filter((t) => {
      if (taskStatusFilter !== 'all' && t.status !== taskStatusFilter) return false;
      if (!q) return true;
      return (
        t.title.toLowerCase().includes(q) ||
        (t.assignee || '').toLowerCase().includes(q)
      );
    });
    return [...list].sort((a, b) => {
      if (taskSort === 'oldest') return a.deadline.localeCompare(b.deadline);
      return b.deadline.localeCompare(a.deadline);
    });
  }, [tasks, taskSearch, taskSort, taskStatusFilter]);

  const filteredDocs = useMemo(() => {
    const q = docSearch.trim().toLowerCase();
    const list = documents.filter((d) => {
      if (docCatFilter !== 'all' && d.category !== docCatFilter) return false;
      if (!q) return true;
      return d.title.toLowerCase().includes(q) || d.category.toLowerCase().includes(q);
    });
    return [...list].sort((a, b) => {
      if (docSort === 'name_asc') return a.title.localeCompare(b.title);
      if (docSort === 'name_desc') return b.title.localeCompare(a.title);
      return b.id.localeCompare(a.id);
    });
  }, [documents, docSearch, docSort, docCatFilter]);

  // Inventory KPI Drilldown builder
  const openInventoryDrilldown = (
    kind: 'sku' | 'value' | 'low',
    layoutId: string,
  ) => {
    const categoryTotals = Object.keys(INV_CATEGORY_LABEL).map((cat) => {
      const items = inventory.filter((i) => i.category === cat);
      const val = items.reduce((s, i) => s + i.currentStock * i.unitCost, 0);
      return {
        label: `${INV_CATEGORY_LABEL[cat as InventoryItem['category']]} (${items.length} SKU)`,
        value: formatIdr(val),
        count: items.length,
        val,
      };
    }).filter((r) => r.count > 0);

    if (kind === 'sku') {
      setDrilldown({
        id: 'inv-total-sku',
        layoutId,
        title: 'Total SKU Gudang',
        subtitle: 'Distribusi master barang aktif berdasarkan kategori persediaan',
        heroValue: `${inventory.length} SKU`,
        heroLabel: 'Total Item Terdaftar',
        periodLabel: 'Posisi Stok Real-Time',
        formulaNote: 'Menghitung seluruh master SKU aktif di gudang operasional tenant.',
        breakdownTitle: 'Rincian per Kategori',
        breakdown: [
          ...categoryTotals.map((c) => ({ label: c.label, value: c.value })),
          { label: 'Total SKU Aktif', value: `${inventory.length} SKU`, isTotal: true },
        ],
        rowsTitle: 'Daftar SKU Gudang',
        rows: inventory.map((i) => ({
          id: i.id,
          date: todayIso(),
          ref: i.sku,
          title: i.name,
          subtitle: `${INV_CATEGORY_LABEL[i.category]} · Min ${i.minStock} ${i.unit}`,
          badge: `${i.currentStock} ${i.unit}`,
          amount: i.currentStock * i.unitCost,
          amountLabel: formatIdr(i.currentStock * i.unitCost),
        })),
        ctaLabel: 'Catat Mutasi Stok',
        onCtaClick: () => setMoveFormModal({ open: true, editing: null }),
      });
      return;
    }

    if (kind === 'value') {
      setDrilldown({
        id: 'inv-value',
        layoutId,
        title: 'Nilai Persediaan Gudang',
        subtitle: 'Valuasi persediaan dihitung dari (Stok Saat Ini × Harga Satuan)',
        heroValue: formatIdr(inventoryValue),
        heroLabel: 'Total Valuasi Stok',
        periodLabel: 'Posisi Stok Real-Time',
        formulaNote: 'Nilai Persediaan = Σ (currentStock × unitCost) di seluruh SKU aktif.',
        breakdownTitle: 'Valuasi per Kategori',
        breakdown: [
          ...categoryTotals.map((c) => ({ label: c.label, value: c.value })),
          { label: 'Total Nilai Persediaan', value: formatIdr(inventoryValue), isTotal: true },
        ],
        rowsTitle: 'Rincian Valuasi Item',
        rows: inventory.map((i) => ({
          id: i.id,
          date: todayIso(),
          ref: i.sku,
          title: i.name,
          subtitle: `${i.currentStock} ${i.unit} × ${formatIdr(i.unitCost)}`,
          badge: INV_CATEGORY_LABEL[i.category],
          amount: i.currentStock * i.unitCost,
          amountLabel: formatIdr(i.currentStock * i.unitCost),
        })),
        ctaLabel: 'Buka Pengadaan Vendor',
        onCtaClick: () => switchSub('procurement'),
      });
      return;
    }

    const okCount = Math.max(0, inventory.length - lowStockItems.length);
    const estReorderCost = lowStockItems.reduce(
      (s, i) => s + Math.max(0, i.minStock * 2 - i.currentStock) * i.unitCost,
      0,
    );
    setDrilldown({
      id: 'inv-low-stock',
      layoutId,
      title: 'Stok di Bawah Batas Minimum',
      subtitle: 'Daftar SKU dengan stok saat ini <= batas minimum reorder',
      heroValue: `${lowStockItems.length} SKU`,
      heroLabel: 'SKU Perlu Restock',
      periodLabel: 'Peringatan Gudang',
      formulaNote: 'Kondisi Kritis apabila currentStock <= minStock.',
      breakdownTitle: 'Ringkasan Kesehatan Stok',
      breakdown: [
        { label: 'SKU Kondisi Aman (> Min)', value: `${okCount} SKU` },
        { label: 'SKU Kritis (<= Min)', value: `${lowStockItems.length} SKU` },
        { label: 'Estimasi Biaya Restock (Target 2× Min)', value: formatIdr(estReorderCost), isTotal: true },
      ],
      rowsTitle: 'Daftar SKU Kritis',
      rows: lowStockItems.map((i) => ({
        id: i.id,
        date: todayIso(),
        ref: i.sku,
        title: i.name,
        subtitle: `Stok ${i.currentStock} ${i.unit} / Min ${i.minStock} ${i.unit}`,
        badge: 'REORDER',
        amount: Math.max(0, i.minStock - i.currentStock),
        amountLabel: `${i.currentStock} / ${i.minStock} ${i.unit}`,
      })),
      ctaLabel: 'Ajukan PR / PO Pengadaan',
      onCtaClick: () => switchSub('procurement'),
    });
  };

  // Field definitions for UniversalFormModal
  const saleFields: CrudFieldRule[] = useMemo(
    () => [
      { name: 'date', label: 'Tanggal Penjualan', type: 'date', required: true },
      {
        name: 'schemeCode',
        label: 'Skema Harga Master',
        type: 'select',
        options: saleSchemes.map((s) => ({
          value: s.code,
          label: `${s.salesType} · ${s.productName} (${formatIdr(s.standardPrice)})`,
        })),
      },
      {
        name: 'customerName',
        label: 'Pelanggan / Pembeli',
        type: 'datalist',
        required: true,
        datalistOptions: customers.map((c) => c.name),
        placeholder: 'Pilih atau ketik nama pelanggan...',
      },
      { name: 'product', label: 'Nama Produk', type: 'text', required: true },
      {
        name: 'channel',
        label: 'Kanal Penjualan',
        type: 'select',
        required: true,
        options: [
          { value: 'tiramo_revenue', label: 'Omzet Usaha' },
          { value: 'consignment', label: 'Konsinyasi' },
          { value: 'free_non_revenue', label: 'Gratis / Non-Omzet' },
        ],
      },
      {
        name: 'paymentStatus',
        label: 'Status Pembayaran',
        type: 'select',
        required: true,
        options: [
          { value: 'paid', label: 'Lunas (Paid)' },
          { value: 'receivable', label: 'Piutang (Receivable)' },
          { value: 'returned', label: 'Retur' },
        ],
      },
      { name: 'qtyKg', label: 'Berat (kg)', type: 'number', required: true, min: 0.1, step: '0.1' },
      { name: 'unitPrice', label: 'Harga / kg (IDR)', type: 'currency', required: true, min: 0 },
      { name: 'discount', label: 'Diskon (IDR)', type: 'currency', min: 0 },
    ],
    [saleSchemes, customers],
  );

  const saleInitialValues = useMemo(() => {
    const editing = saleFormModal.editing;
    if (editing) {
      return {
        date: editing.date,
        schemeCode: '',
        customerId: editing.customerId || '',
        customerName: editing.customerName,
        product: editing.product,
        channel: editing.channel,
        paymentStatus: editing.paymentStatus,
        qtyKg: editing.qtyKg,
        unitPrice: editing.unitPrice,
        discount: editing.discount || 0,
      };
    }
    const defScheme = saleSchemes[0];
    return {
      date: todayIso(),
      schemeCode: defScheme?.code || '',
      customerId: '',
      customerName: '',
      product: defScheme?.productName || 'Jamur Tiram Putih Grade A',
      channel: 'tiramo_revenue',
      paymentStatus: 'paid',
      qtyKg: '',
      unitPrice: defScheme?.standardPrice || 16000,
      discount: 0,
    };
  }, [saleFormModal.editing, saleSchemes]);

  const crmFields: CrudFieldRule[] = useMemo(
    () => [
      { name: 'customerCode', label: 'Kode Pelanggan', type: 'text', placeholder: 'Otomatis jika kosong' },
      { name: 'name', label: 'Nama Pelanggan / Toko', type: 'text', required: true },
      { name: 'phone', label: 'No. HP / WhatsApp', type: 'text' },
      {
        name: 'segment',
        label: 'Segmen Pelanggan',
        type: 'select',
        required: true,
        options: [
          { value: 'active', label: 'Pelanggan Aktif' },
          { value: 'potential', label: 'Pelanggan Potensial' },
          { value: 'inactive', label: 'Tidak Aktif' },
        ],
      },
      { name: 'address', label: 'Alamat', type: 'text', colSpan: 2 },
      { name: 'notes', label: 'Catatan', type: 'textarea', colSpan: 2 },
    ],
    [],
  );

  const skuFields: CrudFieldRule[] = useMemo(
    () => [
      { name: 'sku', label: 'Kode SKU', type: 'text', placeholder: 'Otomatis jika kosong' },
      { name: 'name', label: 'Nama Barang', type: 'text', required: true },
      {
        name: 'category',
        label: 'Kategori',
        type: 'select',
        required: true,
        options: Object.entries(INV_CATEGORY_LABEL).map(([value, label]) => ({ value, label })),
      },
      { name: 'unit', label: 'Satuan', type: 'text', required: true, placeholder: 'pcs / kg / sak' },
      { name: 'currentStock', label: 'Stok Saat Ini', type: 'number', required: true, min: 0 },
      { name: 'minStock', label: 'Batas Minimum', type: 'number', required: true, min: 0 },
      { name: 'unitCost', label: 'Harga Satuan (IDR)', type: 'currency', required: true, min: 0, colSpan: 2 },
    ],
    [],
  );

  const movementFields: CrudFieldRule[] = useMemo(() => {
    const isEdit = Boolean(moveFormModal.editing);
    return [
      { name: 'date', label: 'Tanggal Mutasi', type: 'date', required: true },
      {
        name: 'itemId',
        label: 'Barang / SKU',
        type: 'select',
        required: true,
        disabled: isEdit,
        options: inventory.map((i) => ({
          value: i.id,
          label: `${i.name} (${i.currentStock} ${i.unit})`,
        })),
      },
      {
        name: 'movementType',
        label: 'Jenis Mutasi',
        type: 'select',
        required: true,
        disabled: isEdit,
        options: [
          { value: 'in', label: 'Stok Masuk' },
          { value: 'out', label: 'Stok Keluar' },
          { value: 'opname', label: 'Stock Opname (Set)' },
          { value: 'adjustment', label: 'Penyesuaian' },
          { value: 'damage', label: 'Rusak / Susut' },
        ],
      },
      { name: 'quantity', label: 'Jumlah', type: 'number', required: true, min: 0.01, step: 'any', disabled: isEdit },
      { name: 'reference', label: 'No. Referensi', type: 'text', placeholder: 'Manual / Surat Jalan' },
      { name: 'notes', label: 'Catatan Mutasi', type: 'text' },
    ];
  }, [inventory, moveFormModal.editing]);

  const poFields: CrudFieldRule[] = useMemo(
    () => [
      { name: 'date', label: 'Tanggal Pengajuan', type: 'date', required: true },
      {
        name: 'docType',
        label: 'Jenis Dokumen',
        type: 'select',
        required: true,
        options: [
          { value: 'pr', label: 'Purchase Request (PR)' },
          { value: 'po', label: 'Purchase Order (PO)' },
        ],
      },
      {
        name: 'supplierName',
        label: 'Vendor / Supplier',
        type: 'datalist',
        required: true,
        datalistOptions: suppliers.map((s) => s.name),
        placeholder: 'Pilih atau ketik vendor...',
      },
      { name: 'totalAmount', label: 'Estimasi Total (IDR)', type: 'currency', required: true, min: 1 },
      {
        name: 'status',
        label: 'Status Pengadaan',
        type: 'select',
        hidden: !poFormModal.editing,
        options: [
          { value: 'pending', label: 'Pending' },
          { value: 'approved', label: 'Approved' },
          { value: 'received', label: 'Received' },
          { value: 'rejected', label: 'Rejected' },
        ],
      },
      { name: 'itemSummary', label: 'Rincian Barang & Jumlah', type: 'textarea', required: true, colSpan: 2 },
    ],
    [suppliers, poFormModal.editing],
  );

  const taskFields: CrudFieldRule[] = useMemo(
    () => [
      { name: 'title', label: 'Judul Tugas', type: 'text', required: true, colSpan: 2 },
      { name: 'assignee', label: 'Penanggung Jawab', type: 'text', placeholder: userEmail },
      { name: 'deadline', label: 'Tenggat Waktu', type: 'date', required: true },
      {
        name: 'priority',
        label: 'Prioritas',
        type: 'select',
        required: true,
        options: [
          { value: 'low', label: 'Rendah' },
          { value: 'medium', label: 'Sedang' },
          { value: 'high', label: 'Tinggi' },
        ],
      },
      {
        name: 'status',
        label: 'Status',
        type: 'select',
        options: [
          { value: 'todo', label: 'To Do' },
          { value: 'in_progress', label: 'Dikerjakan' },
          { value: 'done', label: 'Selesai' },
        ],
      },
      { name: 'notes', label: 'Catatan', type: 'textarea', colSpan: 2 },
    ],
    [userEmail],
  );

  const docFields: CrudFieldRule[] = useMemo(
    () => [
      { name: 'title', label: 'Judul Dokumen', type: 'text', required: true, colSpan: 2 },
      {
        name: 'category',
        label: 'Kategori Dokumen',
        type: 'select',
        required: true,
        options: [
          { value: 'invoice', label: 'Invoice' },
          { value: 'receipt', label: 'Bukti Pembayaran' },
          { value: 'contract', label: 'Kontrak Investor / Mitra' },
          { value: 'report', label: 'Laporan Keuangan / Siklus' },
          { value: 'production_photo', label: 'Foto Produksi' },
          { value: 'asset_doc', label: 'Dokumen Aset' },
        ],
      },
      { name: 'sizeLabel', label: 'Keterangan Sumber', type: 'text', placeholder: 'Google Drive Link' },
      {
        name: 'driveUrl',
        label: 'Tautan URL (Google Drive)',
        type: 'url',
        required: true,
        colSpan: 2,
        placeholder: 'https://drive.google.com/...',
      },
    ],
    [],
  );

  // Table Columns
  const saleColumns: DataTableColumn<SaleRecord>[] = [
    {
      key: 'invoice',
      label: 'Invoice',
      render: (s) => (
        <div>
          <div className="font-mono font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">
            {s.invoiceNumber}
          </div>
          <div className="text-[11px] text-[#5B6D62]">{s.date}</div>
        </div>
      ),
    },
    {
      key: 'customer',
      label: 'Pelanggan & Produk',
      render: (s) => (
        <div>
          <div className="font-medium">{s.customerName}</div>
          <div className="text-[11px] text-[#5B6D62]">
            {s.product} · {formatKg(s.qtyKg)} @ {formatIdr(s.unitPrice)}
          </div>
        </div>
      ),
    },
    {
      key: 'channel',
      label: 'Kanal',
      render: (s) => <span>{CHANNEL_LABEL[s.channel] || s.channel}</span>,
    },
    {
      key: 'total',
      label: 'Total',
      align: 'right',
      render: (s) => <span className="font-mono font-semibold">{formatIdr(s.total)}</span>,
    },
    {
      key: 'status',
      label: 'Status',
      align: 'right',
      render: (s) => (
        <StatusText
          label={PAY_STATUS_LABEL[s.paymentStatus] || s.paymentStatus}
          tone={
            s.paymentStatus === 'paid'
              ? 'good'
              : s.paymentStatus === 'receivable'
                ? 'warn'
                : 'bad'
          }
        />
      ),
    },
  ];

  type CrmMetricRow = (typeof crmMetrics)[number];
  const crmColumns: DataTableColumn<CrmMetricRow>[] = [
    {
      key: 'name',
      label: 'Pelanggan',
      render: (c) => (
        <div>
          <div className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">{c.name}</div>
          <div className="text-[11px] text-[#5B6D62]">
            {c.customerCode ? `${c.customerCode} · ` : ''}
            {c.phone || '-'} · {c.address || '-'}
          </div>
        </div>
      ),
    },
    {
      key: 'segment',
      label: 'Segmen',
      render: (c) => (
        <StatusText
          label={SEGMENT_LABEL[c.segment] || c.segment}
          tone={c.segment === 'active' ? 'good' : c.segment === 'potential' ? 'warn' : 'neutral'}
        />
      ),
    },
    {
      key: 'freq',
      label: 'Frekuensi',
      align: 'right',
      render: (c) => <span className="font-mono">{c.orderCount}x</span>,
    },
    {
      key: 'avg',
      label: 'Rata-rata Order',
      align: 'right',
      render: (c) => <span className="font-mono">{formatIdr(c.avgOrder)}</span>,
    },
    {
      key: 'outstanding',
      label: 'Piutang',
      align: 'right',
      render: (c) => (
        <span className={`font-mono ${c.outstanding > 0 ? 'text-[#BB8A52] font-semibold' : ''}`}>
          {formatIdr(c.outstanding)}
        </span>
      ),
    },
    {
      key: 'spend',
      label: 'Total Belanja',
      align: 'right',
      render: (c) => <span className="font-mono font-semibold">{formatIdr(c.totalSpend)}</span>,
    },
  ];

  const invColumns: DataTableColumn<InventoryItem>[] = [
    {
      key: 'name',
      label: 'SKU / Barang',
      render: (i) => (
        <div>
          <div className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">{i.name}</div>
          <div className="font-mono text-[11px] text-[#5B6D62]">
            {i.sku} · Min {i.minStock} {i.unit}
          </div>
        </div>
      ),
    },
    {
      key: 'category',
      label: 'Kategori',
      render: (i) => <span>{INV_CATEGORY_LABEL[i.category] || i.category}</span>,
    },
    {
      key: 'stock',
      label: 'Stok Saat Ini',
      align: 'right',
      render: (i) => (
        <span
          className={`font-mono font-semibold ${
            i.currentStock <= i.minStock ? 'text-red-600 dark:text-red-400' : ''
          }`}
        >
          {i.currentStock} {i.unit}
        </span>
      ),
    },
    {
      key: 'value',
      label: 'Nilai Persediaan',
      align: 'right',
      render: (i) => <span className="font-mono">{formatIdr(i.currentStock * i.unitCost)}</span>,
    },
  ];

  const moveColumns: DataTableColumn<InventoryMovement>[] = [
    {
      key: 'date',
      label: 'Tanggal',
      render: (m) => <span className="font-mono">{m.date}</span>,
    },
    {
      key: 'item',
      label: 'Barang',
      render: (m) => (
        <div>
          <div className="font-semibold">{m.itemName}</div>
          <div className="text-[11px] text-[#5B6D62]">{m.reference || '-'} · {m.notes || '-'}</div>
        </div>
      ),
    },
    {
      key: 'type',
      label: 'Mutasi',
      render: (m) => <span>{MOVE_TYPE_LABEL[m.movementType] || m.movementType}</span>,
    },
    {
      key: 'qty',
      label: 'Qty',
      align: 'right',
      render: (m) => <span className="font-mono font-semibold">{m.quantity}</span>,
    },
  ];

  const poColumns: DataTableColumn<PurchaseOrder>[] = [
    {
      key: 'po',
      label: 'Nomor / Tanggal',
      render: (po) => (
        <div>
          <div className="font-mono font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">{po.poNumber}</div>
          <div className="text-[11px] text-[#5B6D62]">{po.date}</div>
        </div>
      ),
    },
    {
      key: 'vendor',
      label: 'Vendor & Rincian',
      render: (po) => (
        <div>
          <div className="font-medium">{po.supplierName}</div>
          <div className="text-[11px] text-[#5B6D62] max-w-md truncate">{po.itemSummary}</div>
        </div>
      ),
    },
    {
      key: 'docType',
      label: 'Tipe',
      render: (po) => <span className="uppercase font-mono">{po.docType}</span>,
    },
    {
      key: 'total',
      label: 'Estimasi Total',
      align: 'right',
      render: (po) => <span className="font-mono font-semibold">{formatIdr(po.totalAmount)}</span>,
    },
    {
      key: 'status',
      label: 'Status',
      align: 'right',
      render: (po) => (
        <StatusText
          label={po.status.toUpperCase()}
          tone={po.status === 'approved' || po.status === 'received' ? 'good' : po.status === 'rejected' ? 'bad' : 'warn'}
        />
      ),
    },
  ];

  const taskColumns: DataTableColumn<TaskRecord>[] = [
    {
      key: 'title',
      label: 'Tugas',
      render: (t) => (
        <div>
          <div className="font-semibold">{t.title}</div>
          <div className="text-[11px] text-[#5B6D62]">
            {t.assignee} · Batas {t.deadline}
          </div>
        </div>
      ),
    },
    {
      key: 'priority',
      label: 'Prioritas',
      render: (t) => (
        <StatusText
          label={t.priority.toUpperCase()}
          tone={t.priority === 'high' ? 'bad' : t.priority === 'medium' ? 'warn' : 'neutral'}
        />
      ),
    },
    {
      key: 'status',
      label: 'Status',
      align: 'right',
      render: (t) => (
        <StatusText
          label={t.status === 'done' ? 'SELESAI' : t.status === 'in_progress' ? 'PROSES' : 'TODO'}
          tone={t.status === 'done' ? 'good' : t.status === 'in_progress' ? 'warn' : 'neutral'}
        />
      ),
    },
  ];

  const docColumns: DataTableColumn<DocumentRecord>[] = [
    {
      key: 'title',
      label: 'Dokumen',
      render: (d) => (
        <div>
          <div className="font-semibold">{d.title}</div>
          <div className="text-[11px] text-[#5B6D62]">{d.sizeLabel || 'Google Drive Link'}</div>
        </div>
      ),
    },
    {
      key: 'category',
      label: 'Kategori',
      render: (d) => <span className="uppercase font-mono text-[11px]">{d.category}</span>,
    },
  ];

  const sectionTitles: Record<SubTab, string> = {
    sales: 'Penjualan & Invoice',
    crm: 'CRM Pelanggan',
    inventory: 'Inventory & Gudang',
    procurement: 'Pengadaan & Vendor',
    ops: 'Tugas, Approval & Dokumen',
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-[#0C3B2E] dark:text-[#EAF3ED]">
          Operasional — {sectionTitles[subTab]}
        </h2>
        <p className="text-xs text-[#5B6D62] dark:text-[#96AEA0] mt-0.5">
          Manajemen penjualan, relasi pelanggan, stok gudang, pengadaan vendor &amp; arsip operasional
        </p>
      </div>

      {subTab === 'sales' && (
        <PanelCard
          title="Monitor Penjualan & Ekspor Invoice (PDF / PNG)"
          subtitle="Memisahkan omzet usaha, konsinyasi & non-omzet dengan harga standar dari Master Data"
        >
          <div className="space-y-4">
            <TableToolbar
              searchQuery={saleSearch}
              onSearchChange={setSaleSearch}
              searchPlaceholder="Cari invoice, pelanggan, atau produk..."
              sortValue={saleSort}
              onSortChange={setSaleSort}
              sortOptions={DEFAULT_SORT_OPTIONS}
              filters={[
                {
                  id: 'channel',
                  label: 'Kanal',
                  value: saleChannelFilter,
                  onChange: setSaleChannelFilter,
                  options: [
                    { value: 'all', label: 'Semua Kanal' },
                    { value: 'tiramo_revenue', label: 'Omzet Usaha' },
                    { value: 'consignment', label: 'Konsinyasi' },
                    { value: 'free_non_revenue', label: 'Gratis / Non-Omzet' },
                  ],
                },
                {
                  id: 'paymentStatus',
                  label: 'Pembayaran',
                  value: salePayFilter,
                  onChange: setSalePayFilter,
                  options: [
                    { value: 'all', label: 'Semua Status' },
                    { value: 'paid', label: 'Lunas' },
                    { value: 'receivable', label: 'Piutang' },
                    { value: 'returned', label: 'Retur' },
                  ],
                },
              ]}
              dateRange={{
                startDate: saleStartDate,
                endDate: saleEndDate,
                onStartDateChange: setSaleStartDate,
                onEndDateChange: setSaleEndDate,
              }}
              onResetFilters={() => {
                setSaleSearch('');
                setSaleSort('newest');
                setSaleChannelFilter('all');
                setSalePayFilter('all');
                setSaleStartDate('');
                setSaleEndDate('');
              }}
              totalCount={sales.length}
              filteredCount={filteredSales.length}
              entityLabel="invoice"
              canAdd={canCreate}
              addButtonLabel="Catat Penjualan"
              onAddClick={() => setSaleFormModal({ open: true, editing: null })}
            />

            <DataTable
              data={filteredSales}
              columns={saleColumns}
              canEdit={canEdit}
              canDelete={canDelete}
              onEdit={(row) => setSaleFormModal({ open: true, editing: row })}
              onDelete={(row) =>
                setDeleteTarget({
                  collection: 'sales',
                  docId: row.id,
                  label: `${row.invoiceNumber} · ${row.customerName} (${formatIdr(row.total)})`,
                })
              }
              emptyTitle="Belum Ada Data Penjualan"
              emptyDescription="Catat penjualan baru atau sesuaikan filter pencarian untuk melihat daftar invoice."
              emptyActionLabel={canCreate ? 'Catat Penjualan' : undefined}
              onEmptyAction={canCreate ? () => setSaleFormModal({ open: true, editing: null }) : undefined}
              renderExtraActions={(s) => (
                <div className="inline-flex items-center gap-1 mr-1">
                  <button
                    type="button"
                    onClick={() => setPreviewSale(s)}
                    title="Pratinjau Invoice"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#D4DFD7] dark:border-[#244435] hover:bg-[#EFF3F0] dark:hover:bg-[#152B21] text-[11px]"
                  >
                    <Eye className="w-3 h-3" />
                    Pratinjau
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      haptic('success');
                      void exportInvoicePdf(tenant, s, tenantLogoUrl);
                    }}
                    title="Unduh PDF"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#D4DFD7] dark:border-[#244435] hover:bg-[#EFF3F0] dark:hover:bg-[#152B21] text-[11px]"
                  >
                    <FileDown className="w-3 h-3" />
                    PDF
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      haptic('success');
                      void exportInvoicePng(tenant, s, tenantLogoUrl);
                    }}
                    title="Unduh PNG"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#D4DFD7] dark:border-[#244435] hover:bg-[#EFF3F0] dark:hover:bg-[#152B21] text-[11px]"
                  >
                    <ImageIcon className="w-3 h-3" />
                    PNG
                  </button>
                </div>
              )}
            />
          </div>
        </PanelCard>
      )}

      {subTab === 'crm' && (
        <PanelCard
          title="Analisis Kontribusi Pelanggan"
          subtitle={`${customers.length} profil pelanggan CRM aktif`}
        >
          <div className="space-y-4">
            <TableToolbar
              searchQuery={crmSearch}
              onSearchChange={setCrmSearch}
              searchPlaceholder="Cari nama, kode, no. HP, atau alamat pelanggan..."
              sortValue={crmSort}
              onSortChange={setCrmSort}
              sortOptions={[
                { value: 'highest', label: 'Belanja Tertinggi' },
                { value: 'lowest', label: 'Belanja Terendah' },
                { value: 'name_asc', label: 'Nama (A-Z)' },
                { value: 'name_desc', label: 'Nama (Z-A)' },
              ]}
              filters={[
                {
                  id: 'segment',
                  label: 'Segmen',
                  value: crmSegFilter,
                  onChange: setCrmSegFilter,
                  options: [
                    { value: 'all', label: 'Semua Segmen' },
                    { value: 'active', label: 'Aktif' },
                    { value: 'potential', label: 'Potensial' },
                    { value: 'inactive', label: 'Tidak Aktif' },
                  ],
                },
              ]}
              onResetFilters={() => {
                setCrmSearch('');
                setCrmSort('highest');
                setCrmSegFilter('all');
              }}
              totalCount={crmMetrics.length}
              filteredCount={filteredCrm.length}
              entityLabel="pelanggan"
              canAdd={canCreate}
              addButtonLabel="Tambah Pelanggan"
              onAddClick={() => setCrmFormModal({ open: true, editing: null })}
            />

            <DataTable
              data={filteredCrm}
              columns={crmColumns}
              canEdit={canEdit}
              canDelete={canDelete}
              onEdit={(row) => setCrmFormModal({ open: true, editing: row })}
              onDelete={(row) =>
                setDeleteTarget({
                  collection: 'customers',
                  docId: row.id,
                  label: `${row.name} (${row.customerCode || row.segment})`,
                  allowSoftDeactivate: true,
                })
              }
              emptyTitle="Belum Ada Pelanggan CRM"
              emptyDescription="Tambahkan profil pelanggan untuk melacak frekuensi order dan piutang."
              emptyActionLabel={canCreate ? 'Tambah Pelanggan' : undefined}
              onEmptyAction={canCreate ? () => setCrmFormModal({ open: true, editing: null }) : undefined}
            />
          </div>
        </PanelCard>
      )}

      {subTab === 'inventory' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <KpiMetric
              label="Total SKU Gudang"
              value={String(inventory.length)}
              meta="Klik untuk rincian per kategori"
              layoutId="kpi-inv-total-sku"
              onClick={() => openInventoryDrilldown('sku', 'kpi-inv-total-sku')}
            />
            <KpiMetric
              label="Nilai Persediaan"
              value={formatIdr(inventoryValue)}
              tone="positive"
              meta="Klik untuk valuasi per SKU"
              layoutId="kpi-inv-value"
              onClick={() => openInventoryDrilldown('value', 'kpi-inv-value')}
            />
            <KpiMetric
              label="Stok di Bawah Minimum"
              value={String(lowStockItems.length)}
              tone={lowStockItems.length > 0 ? 'warning' : 'positive'}
              meta="Klik untuk daftar SKU kritis"
              layoutId="kpi-inv-low-stock"
              onClick={() => openInventoryDrilldown('low', 'kpi-inv-low-stock')}
            />
          </div>

          <PanelCard
            title="Daftar Stok & Kartu Mutasi"
            subtitle="Kelola SKU persediaan dan mutasi stok masuk, keluar, serta stock opname"
          >
            <div className="space-y-4">
              <TableToolbar
                searchQuery={invSearch}
                onSearchChange={setInvSearch}
                searchPlaceholder="Cari SKU atau nama barang..."
                sortValue={invSort}
                onSortChange={setInvSort}
                sortOptions={[
                  { value: 'name_asc', label: 'Nama (A-Z)' },
                  { value: 'name_desc', label: 'Nama (Z-A)' },
                  { value: 'highest', label: 'Nilai Tertinggi' },
                  { value: 'lowest', label: 'Nilai Terendah' },
                ]}
                filters={[
                  {
                    id: 'category',
                    label: 'Kategori',
                    value: invCatFilter,
                    onChange: setInvCatFilter,
                    options: [
                      { value: 'all', label: 'Semua Kategori' },
                      ...Object.entries(INV_CATEGORY_LABEL).map(([value, label]) => ({
                        value,
                        label,
                      })),
                    ],
                  },
                  {
                    id: 'stockState',
                    label: 'Status Stok',
                    value: invStockFilter,
                    onChange: setInvStockFilter,
                    options: [
                      { value: 'all', label: 'Semua Kondisi' },
                      { value: 'low', label: 'Di Bawah Minimum' },
                      { value: 'ok', label: 'Stok Aman' },
                    ],
                  },
                ]}
                onResetFilters={() => {
                  setInvSearch('');
                  setInvSort('name_asc');
                  setInvCatFilter('all');
                  setInvStockFilter('all');
                }}
                totalCount={inventory.length}
                filteredCount={filteredInventory.length}
                entityLabel="SKU"
                canAdd={canCreate}
                addButtonLabel="Tambah SKU"
                onAddClick={() => setSkuFormModal({ open: true, editing: null })}
                extraActions={
                  canCreate && (
                    <MotionButton
                      type="button"
                      onClick={() => setMoveFormModal({ open: true, editing: null })}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#0C3B2E] text-[#0C3B2E] dark:text-[#86C390] text-xs font-semibold"
                    >
                      <PackageCheck className="w-3.5 h-3.5" />
                      Catat Mutasi Stok
                    </MotionButton>
                  )
                }
              />

              <DataTable
                data={filteredInventory}
                columns={invColumns}
                canEdit={canEdit}
                canDelete={canDelete}
                onEdit={(row) => setSkuFormModal({ open: true, editing: row })}
                onDelete={(row) =>
                  setDeleteTarget({
                    collection: 'inventory_items',
                    docId: row.id,
                    label: `${row.sku} · ${row.name}`,
                    allowSoftDeactivate: true,
                  })
                }
                emptyTitle="Belum Ada SKU Persediaan"
                emptyDescription="Tambahkan master barang gudang untuk mulai memantau stok dan nilai persediaan."
                emptyActionLabel={canCreate ? 'Tambah SKU' : undefined}
                onEmptyAction={canCreate ? () => setSkuFormModal({ open: true, editing: null }) : undefined}
              />

              {movements.length > 0 && (
                <div className="pt-4 border-t border-[#EBF0EC] dark:border-[#183025] space-y-3">
                  <h4 className="text-xs font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">
                    Riwayat Mutasi Kartu Stok ({movements.length})
                  </h4>
                  <DataTable
                    data={movements}
                    columns={moveColumns}
                    pageSize={10}
                    canEdit={canEdit}
                    canDelete={canDelete}
                    onEdit={(row) => setMoveFormModal({ open: true, editing: row })}
                    onDelete={(row) =>
                      setDeleteTarget({
                        collection: 'inventory_movements',
                        docId: row.id,
                        label: `${row.date} · ${row.itemName} (${row.movementType} ${row.quantity})`,
                      })
                    }
                  />
                </div>
              )}
            </div>
          </PanelCard>
        </div>
      )}

      {subTab === 'procurement' && (
        <PanelCard
          title="Daftar PR / PO & Vendor"
          subtitle={`${suppliers.length} vendor terdaftar · terintegrasi dengan alur persetujuan`}
        >
          <div className="space-y-4">
            <TableToolbar
              searchQuery={poSearch}
              onSearchChange={setPoSearch}
              searchPlaceholder="Cari nomor PR/PO, vendor, atau barang..."
              sortValue={poSort}
              onSortChange={setPoSort}
              sortOptions={DEFAULT_SORT_OPTIONS}
              filters={[
                {
                  id: 'docType',
                  label: 'Tipe',
                  value: poTypeFilter,
                  onChange: setPoTypeFilter,
                  options: [
                    { value: 'all', label: 'Semua Tipe' },
                    { value: 'pr', label: 'Purchase Request (PR)' },
                    { value: 'po', label: 'Purchase Order (PO)' },
                  ],
                },
                {
                  id: 'status',
                  label: 'Status',
                  value: poStatusFilter,
                  onChange: setPoStatusFilter,
                  options: [
                    { value: 'all', label: 'Semua Status' },
                    { value: 'pending', label: 'Pending' },
                    { value: 'approved', label: 'Approved' },
                    { value: 'received', label: 'Received' },
                    { value: 'rejected', label: 'Rejected' },
                  ],
                },
              ]}
              onResetFilters={() => {
                setPoSearch('');
                setPoSort('newest');
                setPoTypeFilter('all');
                setPoStatusFilter('all');
              }}
              totalCount={purchaseOrders.length}
              filteredCount={filteredPos.length}
              entityLabel="dokumen pengadaan"
              canAdd={canCreate}
              addButtonLabel="Ajukan PR / PO"
              onAddClick={() => setPoFormModal({ open: true, editing: null })}
            />

            <DataTable
              data={filteredPos}
              columns={poColumns}
              canEdit={canEdit}
              canDelete={canDelete}
              onEdit={(row) => setPoFormModal({ open: true, editing: row })}
              onDelete={(row) =>
                setDeleteTarget({
                  collection: 'purchase_orders',
                  docId: row.id,
                  label: `${row.poNumber} · ${row.supplierName} (${formatIdr(row.totalAmount)})`,
                })
              }
              emptyTitle="Belum Ada Pengajuan PR / PO"
              emptyDescription="Ajukan permintaan pembelian atau purchase order baru untuk vendor."
              emptyActionLabel={canCreate ? 'Ajukan PR / PO' : undefined}
              onEmptyAction={canCreate ? () => setPoFormModal({ open: true, editing: null }) : undefined}
            />
          </div>
        </PanelCard>
      )}

      {subTab === 'ops' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <PanelCard
              title="Tugas Operasional"
              subtitle="Delegasi dan pemantauan tugas harian tim"
            >
              <div className="space-y-4">
                <TableToolbar
                  searchQuery={taskSearch}
                  onSearchChange={setTaskSearch}
                  searchPlaceholder="Cari judul tugas atau PIC..."
                  sortValue={taskSort}
                  onSortChange={setTaskSort}
                  sortOptions={[
                    { value: 'newest', label: 'Batas Terbaru' },
                    { value: 'oldest', label: 'Batas Terlama' },
                  ]}
                  filters={[
                    {
                      id: 'status',
                      label: 'Status',
                      value: taskStatusFilter,
                      onChange: setTaskStatusFilter,
                      options: [
                        { value: 'all', label: 'Semua Status' },
                        { value: 'todo', label: 'To Do' },
                        { value: 'in_progress', label: 'Dikerjakan' },
                        { value: 'done', label: 'Selesai' },
                      ],
                    },
                  ]}
                  onResetFilters={() => {
                    setTaskSearch('');
                    setTaskSort('newest');
                    setTaskStatusFilter('all');
                  }}
                  totalCount={tasks.length}
                  filteredCount={filteredTasks.length}
                  entityLabel="tugas"
                  canAdd={canCreate}
                  addButtonLabel="Tambah Tugas"
                  onAddClick={() => setTaskFormModal({ open: true, editing: null })}
                />

                <DataTable
                  data={filteredTasks}
                  columns={taskColumns}
                  pageSize={10}
                  canEdit={canEdit}
                  canDelete={canDelete}
                  onEdit={(row) => setTaskFormModal({ open: true, editing: row })}
                  onDelete={(row) =>
                    setDeleteTarget({
                      collection: 'tasks',
                      docId: row.id,
                      label: `${row.title} (${row.assignee})`,
                    })
                  }
                  renderExtraActions={(t) =>
                    canCreate ? (
                      <button
                        type="button"
                        onClick={async () => {
                          const tid = showLoading('Memperbarui status tugas...');
                          try {
                            await saveCrudRecord({
                              tenantId: tenant.tenantId,
                              collection: 'tasks',
                              docId: t.id,
                              payload: {
                                title: t.title,
                                assignee: t.assignee,
                                deadline: t.deadline,
                                priority: t.priority,
                                status: t.status === 'done' ? 'todo' : 'done',
                                notes: t.notes || '',
                              },
                            });
                            resolveToast(tid, STANDARD_TOAST_MESSAGES.updated, 'success');
                            await onRefresh();
                          } catch (err) {
                            resolveToast(
                              tid,
                              err instanceof Error ? err.message : STANDARD_TOAST_MESSAGES.error,
                              'error',
                            );
                          }
                        }}
                        className="px-2 py-1 rounded border border-[#D4DFD7] dark:border-[#244435] hover:bg-[#EFF3F0] dark:hover:bg-[#152B21] text-[11px] font-medium"
                      >
                        {t.status === 'done' ? 'Buka Ulang' : 'Tandai Selesai'}
                      </button>
                    ) : null
                  }
                />
              </div>
            </PanelCard>

            <PanelCard
              title="Manajemen Dokumen & Google Drive"
              subtitle="Arsip tautan faktur, kontrak, dan dokumentasi produksi"
            >
              <div className="space-y-4">
                <TableToolbar
                  searchQuery={docSearch}
                  onSearchChange={setDocSearch}
                  searchPlaceholder="Cari judul atau kategori dokumen..."
                  sortValue={docSort}
                  onSortChange={setDocSort}
                  sortOptions={[
                    { value: 'newest', label: 'Terbaru' },
                    { value: 'name_asc', label: 'Judul (A-Z)' },
                    { value: 'name_desc', label: 'Judul (Z-A)' },
                  ]}
                  filters={[
                    {
                      id: 'category',
                      label: 'Kategori',
                      value: docCatFilter,
                      onChange: setDocCatFilter,
                      options: [
                        { value: 'all', label: 'Semua Kategori' },
                        { value: 'invoice', label: 'Invoice' },
                        { value: 'receipt', label: 'Bukti Pembayaran' },
                        { value: 'contract', label: 'Kontrak' },
                        { value: 'report', label: 'Laporan' },
                        { value: 'production_photo', label: 'Foto Produksi' },
                        { value: 'asset_doc', label: 'Dokumen Aset' },
                      ],
                    },
                  ]}
                  onResetFilters={() => {
                    setDocSearch('');
                    setDocSort('newest');
                    setDocCatFilter('all');
                  }}
                  totalCount={documents.length}
                  filteredCount={filteredDocs.length}
                  entityLabel="dokumen"
                  canAdd={canCreate}
                  addButtonLabel="Tautkan Dokumen"
                  onAddClick={() => setDocFormModal({ open: true, editing: null })}
                />

                <DataTable
                  data={filteredDocs}
                  columns={docColumns}
                  pageSize={10}
                  canEdit={canEdit}
                  canDelete={canDelete}
                  onEdit={(row) => setDocFormModal({ open: true, editing: row })}
                  onDelete={(row) =>
                    setDeleteTarget({
                      collection: 'documents',
                      docId: row.id,
                      label: `${row.title} (${row.category})`,
                    })
                  }
                  renderExtraActions={(d) => (
                    <a
                      href={d.driveUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-2 py-1 rounded border border-[#D4DFD7] dark:border-[#244435] text-[#0C3B2E] dark:text-[#86C390] hover:bg-[#EFF3F0] dark:hover:bg-[#152B21] text-[11px] font-medium"
                    >
                      Buka
                    </a>
                  )}
                />
              </div>
            </PanelCard>
          </div>

          <PanelCard title="Antrean Persetujuan (Approval Workflow)">
            {approvals.length === 0 ? (
              <div className="py-6 text-center text-xs text-[#5B6D62]">
                Tidak ada dokumen dalam antrean persetujuan.
              </div>
            ) : (
              <div className="divide-y divide-[#EBF0EC] dark:divide-[#183025] text-xs">
                {approvals.map((a) => (
                  <div key={a.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">
                        {a.title}
                      </div>
                      <div className="text-[#5B6D62]">
                        {a.module} · Oleh {a.requestedBy} · {formatIdr(a.amount)}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <StatusText
                        label={a.status.toUpperCase()}
                        tone={a.status === 'approved' ? 'good' : a.status === 'rejected' ? 'bad' : 'warn'}
                      />
                      {a.status === 'pending' && canApprove && (
                        <>
                          <button
                            type="button"
                            onClick={async () => {
                              const tid = showLoading('Menyetujui pengajuan...');
                              try {
                                await updateTenantDoc(tenant.tenantId, 'approvals', a.id, {
                                  status: 'approved',
                                  approvedBy: userEmail,
                                });
                                if (a.module === 'Procurement' && a.refId) {
                                  await updateTenantDoc(tenant.tenantId, 'purchase_orders', a.refId, {
                                    status: 'approved',
                                  });
                                }
                                resolveToast(tid, 'Dokumen disetujui.', 'success');
                                await onRefresh();
                              } catch (err) {
                                resolveToast(
                                  tid,
                                  err instanceof Error ? err.message : STANDARD_TOAST_MESSAGES.error,
                                  'error',
                                );
                              }
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#0C3B2E] text-white font-medium"
                          >
                            <CheckCircle2 className="w-3 h-3" />
                            Setujui
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              const tid = showLoading('Menolak pengajuan...');
                              try {
                                await updateTenantDoc(tenant.tenantId, 'approvals', a.id, {
                                  status: 'rejected',
                                  approvedBy: userEmail,
                                });
                                if (a.module === 'Procurement' && a.refId) {
                                  await updateTenantDoc(tenant.tenantId, 'purchase_orders', a.refId, {
                                    status: 'rejected',
                                  });
                                }
                                resolveToast(tid, 'Pengajuan ditolak.', 'info');
                                await onRefresh();
                              } catch (err) {
                                resolveToast(
                                  tid,
                                  err instanceof Error ? err.message : STANDARD_TOAST_MESSAGES.error,
                                  'error',
                                );
                              }
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-red-300 text-red-700 dark:text-red-300 font-medium"
                          >
                            <XCircle className="w-3 h-3" />
                            Tolak
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </PanelCard>
        </div>
      )}

      {/* Universal Form: Penjualan & Invoice */}
      <UniversalFormModal
        open={saleFormModal.open}
        mode={saleFormModal.editing ? 'edit' : 'create'}
        title={
          saleFormModal.editing
            ? `Edit Penjualan · ${saleFormModal.editing.invoiceNumber}`
            : 'Catat Penjualan & Terbitkan Invoice'
        }
        subtitle="Harga standar otomatis mengikuti skema penjualan aktif di Master Data"
        fields={saleFields}
        initialValues={saleInitialValues}
        submitLabel={saleFormModal.editing ? 'Simpan Perubahan' : 'Terbitkan Penjualan & Invoice'}
        onClose={() => setSaleFormModal({ open: false, editing: null })}
        onValuesChange={(next, changed) => {
          if (changed === 'schemeCode') {
            const scheme = saleSchemes.find((s) => s.code === String(next.schemeCode || ''));
            if (scheme) {
              const resolved =
                resolveActiveSalePrice(
                  saleSchemes,
                  scheme.productName,
                  scheme.salesType,
                  String(next.date || todayIso()),
                ) || scheme;
              const stLower = resolved.salesType.toLowerCase();
              const nextChannel: SaleRecord['channel'] =
                stLower.includes('konsinyasi') || stLower.includes('consignment')
                  ? 'consignment'
                  : stLower.includes('gratis') || stLower.includes('free') || stLower.includes('non')
                    ? 'free_non_revenue'
                    : 'tiramo_revenue';
              return {
                ...next,
                product: resolved.productName,
                unitPrice: resolved.standardPrice,
                channel: nextChannel,
              };
            }
          }
          if (changed === 'customerName') {
            const found = customers.find(
              (c) => c.name.toLowerCase() === String(next.customerName || '').trim().toLowerCase(),
            );
            return { ...next, customerId: found?.id || '' };
          }
          return next;
        }}
        extraContent={(vals) => {
          const qty = Number(vals.qtyKg || 0);
          const price = Number(vals.unitPrice || 0);
          const disc = Number(vals.discount || 0);
          const ch = String(vals.channel || 'tiramo_revenue');
          const total = ch === 'free_non_revenue' ? 0 : Math.max(0, qty * price - disc);
          return (
            <div className="p-3 rounded-xl bg-[#F6F8F6] dark:bg-[#11241B] border border-[#E2E8E3] dark:border-[#1B3529] flex items-center justify-between text-xs">
              <span className="text-[#5B6D62]">Estimasi Total Invoice:</span>
              <span className="font-mono font-bold text-sm text-[#0C3B2E] dark:text-[#86C390]">
                {formatIdr(total)}
              </span>
            </div>
          );
        }}
        onSubmit={async (vals, idempotencyKey) => {
          const editing = saleFormModal.editing;
          const tid = showLoading(STANDARD_TOAST_MESSAGES.loading);
          try {
            const qty = Number(vals.qtyKg || 0);
            const price = Number(vals.unitPrice || 0);
            const disc = Number(vals.discount || 0);
            const ch = String(vals.channel || 'tiramo_revenue') as SaleRecord['channel'];
            const total = ch === 'free_non_revenue' ? 0 : Math.max(0, qty * price - disc);
            const custName = String(vals.customerName || '').trim();
            const foundCust = customers.find(
              (c) => c.name.toLowerCase() === custName.toLowerCase(),
            );
            const invNo =
              editing?.invoiceNumber ||
              `INV-${tenant.tenantId.slice(0, 4).toUpperCase()}-${Date.now().toString().slice(-6)}`;

            await saveCrudRecord({
              tenantId: tenant.tenantId,
              collection: 'sales',
              docId: editing?.id,
              idempotencyKey,
              payload: {
                date: String(vals.date || todayIso()),
                invoiceNumber: invNo,
                customerId: foundCust?.id || String(vals.customerId || ''),
                customerName: custName,
                product: String(vals.product || '').trim(),
                qtyKg: qty,
                unitPrice: price,
                discount: disc,
                total,
                channel: ch,
                paymentStatus: String(vals.paymentStatus || 'paid'),
              },
            });
            resolveToast(
              tid,
              editing ? STANDARD_TOAST_MESSAGES.updated : `Penjualan ${invNo} berhasil dicatat.`,
              'success',
            );
            await onRefresh();
          } catch (err) {
            resolveToast(
              tid,
              err instanceof Error ? err.message : STANDARD_TOAST_MESSAGES.error,
              'error',
            );
            throw err;
          }
        }}
      />

      {/* Universal Form: CRM Pelanggan */}
      <UniversalFormModal
        open={crmFormModal.open}
        mode={crmFormModal.editing ? 'edit' : 'create'}
        title={crmFormModal.editing ? `Edit Pelanggan · ${crmFormModal.editing.name}` : 'Tambah Profil Pelanggan CRM'}
        fields={crmFields}
        initialValues={
          crmFormModal.editing
            ? {
                customerCode: crmFormModal.editing.customerCode || '',
                name: crmFormModal.editing.name,
                phone: crmFormModal.editing.phone || '',
                segment: crmFormModal.editing.segment,
                address: crmFormModal.editing.address || '',
                notes: crmFormModal.editing.notes || '',
              }
            : {
                customerCode: '',
                name: '',
                phone: '',
                segment: 'active',
                address: '',
                notes: '',
              }
        }
        onClose={() => setCrmFormModal({ open: false, editing: null })}
        onSubmit={async (vals, idempotencyKey) => {
          const editing = crmFormModal.editing;
          const tid = showLoading(STANDARD_TOAST_MESSAGES.loading);
          try {
            await saveCrudRecord({
              tenantId: tenant.tenantId,
              collection: 'customers',
              docId: editing?.id,
              idempotencyKey,
              payload: {
                customerCode:
                  String(vals.customerCode || '').trim() ||
                  editing?.customerCode ||
                  `CST-${Date.now().toString().slice(-4)}`,
                name: String(vals.name || '').trim(),
                phone: String(vals.phone || '').trim(),
                address: String(vals.address || '').trim(),
                segment: String(vals.segment || 'active'),
                notes: String(vals.notes || '').trim(),
                active: editing?.active ?? true,
              },
            });
            resolveToast(
              tid,
              editing ? STANDARD_TOAST_MESSAGES.updated : STANDARD_TOAST_MESSAGES.created,
              'success',
            );
            await onRefresh();
          } catch (err) {
            resolveToast(
              tid,
              err instanceof Error ? err.message : STANDARD_TOAST_MESSAGES.error,
              'error',
            );
            throw err;
          }
        }}
      />

      {/* Universal Form: SKU Gudang */}
      <UniversalFormModal
        open={skuFormModal.open}
        mode={skuFormModal.editing ? 'edit' : 'create'}
        title={skuFormModal.editing ? `Edit SKU · ${skuFormModal.editing.name}` : 'Tambah Master Barang & SKU Gudang'}
        fields={skuFields}
        initialValues={
          skuFormModal.editing
            ? {
                sku: skuFormModal.editing.sku,
                name: skuFormModal.editing.name,
                category: skuFormModal.editing.category,
                unit: skuFormModal.editing.unit,
                currentStock: skuFormModal.editing.currentStock,
                minStock: skuFormModal.editing.minStock,
                unitCost: skuFormModal.editing.unitCost,
              }
            : {
                sku: '',
                name: '',
                category: 'baglog',
                unit: 'pcs',
                currentStock: 0,
                minStock: 10,
                unitCost: 2500,
              }
        }
        onClose={() => setSkuFormModal({ open: false, editing: null })}
        onSubmit={async (vals, idempotencyKey) => {
          const editing = skuFormModal.editing;
          const tid = showLoading(STANDARD_TOAST_MESSAGES.loading);
          try {
            const minStock = Number(vals.minStock || 0);
            await saveCrudRecord({
              tenantId: tenant.tenantId,
              collection: 'inventory_items',
              docId: editing?.id,
              idempotencyKey,
              payload: {
                sku:
                  String(vals.sku || '').trim() ||
                  editing?.sku ||
                  `SKU-${Date.now().toString().slice(-4)}`,
                name: String(vals.name || '').trim(),
                category: String(vals.category || 'baglog'),
                unit: String(vals.unit || 'pcs').trim(),
                currentStock: Number(vals.currentStock || 0),
                minStock,
                maxStock: editing?.maxStock || Math.max(minStock * 5, 100),
                unitCost: Number(vals.unitCost || 0),
                active: editing?.active ?? true,
              },
            });
            resolveToast(
              tid,
              editing ? STANDARD_TOAST_MESSAGES.updated : STANDARD_TOAST_MESSAGES.created,
              'success',
            );
            await onRefresh();
          } catch (err) {
            resolveToast(
              tid,
              err instanceof Error ? err.message : STANDARD_TOAST_MESSAGES.error,
              'error',
            );
            throw err;
          }
        }}
      />

      {/* Universal Form: Mutasi Kartu Stok (Atomic backend stock adjustment on create) */}
      <UniversalFormModal
        open={moveFormModal.open}
        mode={moveFormModal.editing ? 'edit' : 'create'}
        title={moveFormModal.editing ? 'Edit Catatan Mutasi Stok' : 'Catat Mutasi Kartu Stok'}
        subtitle={
          moveFormModal.editing
            ? 'Hanya metadata referensi/catatan yang diperbarui agar saldo stok tetap konsisten'
            : 'Stok SKU pada gudang akan diperbarui secara atomik di server'
        }
        fields={movementFields}
        initialValues={
          moveFormModal.editing
            ? {
                date: moveFormModal.editing.date,
                itemId: moveFormModal.editing.itemId,
                movementType: moveFormModal.editing.movementType,
                quantity: moveFormModal.editing.quantity,
                reference: moveFormModal.editing.reference || '',
                notes: moveFormModal.editing.notes || '',
              }
            : {
                date: todayIso(),
                itemId: inventory[0]?.id || '',
                movementType: 'in',
                quantity: '',
                reference: '',
                notes: '',
              }
        }
        onClose={() => setMoveFormModal({ open: false, editing: null })}
        onSubmit={async (vals, idempotencyKey) => {
          const editing = moveFormModal.editing;
          const tid = showLoading(STANDARD_TOAST_MESSAGES.loading);
          try {
            const item = inventory.find((x) => x.id === String(vals.itemId || '')) || inventory[0];
            if (!item) throw new Error('Pilih barang inventory terlebih dahulu.');
            const qty = Number(vals.quantity || 0);
            const mType = String(vals.movementType || 'in') as InventoryMovement['movementType'];
            const nextStock =
              mType === 'in'
                ? item.currentStock + qty
                : mType === 'out' || mType === 'damage'
                  ? Math.max(0, item.currentStock - qty)
                  : mType === 'opname'
                    ? qty
                    : item.currentStock + qty;

            await saveCrudRecord({
              tenantId: tenant.tenantId,
              collection: 'inventory_movements',
              docId: editing?.id,
              idempotencyKey,
              payload: {
                date: String(vals.date || todayIso()),
                itemId: item.id,
                itemName: editing?.itemName || item.name,
                movementType: mType,
                quantity: qty,
                unitCost: editing?.unitCost ?? item.unitCost,
                reference: String(vals.reference || '').trim() || 'Manual',
                notes:
                  String(vals.notes || '').trim() ||
                  (editing ? editing.notes : `Stok ${item.currentStock} -> ${nextStock}`),
              },
            });
            resolveToast(
              tid,
              editing
                ? STANDARD_TOAST_MESSAGES.updated
                : `Kartu stok ${item.name} diperbarui.`,
              'success',
            );
            await onRefresh();
          } catch (err) {
            resolveToast(
              tid,
              err instanceof Error ? err.message : STANDARD_TOAST_MESSAGES.error,
              'error',
            );
            throw err;
          }
        }}
      />

      {/* Universal Form: Purchase Request / PO */}
      <UniversalFormModal
        open={poFormModal.open}
        mode={poFormModal.editing ? 'edit' : 'create'}
        title={
          poFormModal.editing
            ? `Edit Pengadaan · ${poFormModal.editing.poNumber}`
            : 'Ajukan Purchase Request / Order'
        }
        subtitle="Pengajuan baru otomatis masuk ke antrean persetujuan Approval Workflow"
        fields={poFields}
        initialValues={
          poFormModal.editing
            ? {
                date: poFormModal.editing.date,
                docType: poFormModal.editing.docType,
                supplierName: poFormModal.editing.supplierName,
                totalAmount: poFormModal.editing.totalAmount,
                status: poFormModal.editing.status,
                itemSummary: poFormModal.editing.itemSummary,
              }
            : {
                date: todayIso(),
                docType: 'pr',
                supplierName: '',
                totalAmount: '',
                status: 'pending',
                itemSummary: '',
              }
        }
        onClose={() => setPoFormModal({ open: false, editing: null })}
        onSubmit={async (vals, idempotencyKey) => {
          const editing = poFormModal.editing;
          const tid = showLoading(STANDARD_TOAST_MESSAGES.loading);
          try {
            const docType = String(vals.docType || 'pr') as 'pr' | 'po';
            const poNo =
              editing?.poNumber || `${docType.toUpperCase()}-${Date.now().toString().slice(-6)}`;
            const supplierName = String(vals.supplierName || '').trim();
            const itemSummary = String(vals.itemSummary || '').trim();
            const totalAmount = Number(vals.totalAmount || 0);

            const res = await saveCrudRecord({
              tenantId: tenant.tenantId,
              collection: 'purchase_orders',
              docId: editing?.id,
              idempotencyKey,
              payload: {
                date: String(vals.date || todayIso()),
                poNumber: poNo,
                docType,
                supplierName,
                itemSummary,
                totalAmount,
                status: editing ? String(vals.status || editing.status) : 'pending',
              },
            });

            if (!editing) {
              await createTenantDoc(tenant.tenantId, 'approvals', uid, 'apr', {
                module: 'Procurement',
                refId: res.docId,
                title: `${poNo} · ${supplierName}`,
                amount: totalAmount,
                requestedBy: userEmail,
                reviewedBy: '',
                approvedBy: '',
                status: 'pending',
                reason: itemSummary,
              });
            }

            resolveToast(
              tid,
              editing
                ? STANDARD_TOAST_MESSAGES.updated
                : `${poNo} dikirim ke antrean persetujuan.`,
              'success',
            );
            await onRefresh();
          } catch (err) {
            resolveToast(
              tid,
              err instanceof Error ? err.message : STANDARD_TOAST_MESSAGES.error,
              'error',
            );
            throw err;
          }
        }}
      />

      {/* Universal Form: Tugas Operasional */}
      <UniversalFormModal
        open={taskFormModal.open}
        mode={taskFormModal.editing ? 'edit' : 'create'}
        title={taskFormModal.editing ? 'Edit Tugas Operasional' : 'Tambah Tugas Operasional'}
        fields={taskFields}
        initialValues={
          taskFormModal.editing
            ? {
                title: taskFormModal.editing.title,
                assignee: taskFormModal.editing.assignee,
                deadline: taskFormModal.editing.deadline,
                priority: taskFormModal.editing.priority,
                status: taskFormModal.editing.status,
                notes: taskFormModal.editing.notes || '',
              }
            : {
                title: '',
                assignee: userEmail,
                deadline: todayIso(),
                priority: 'medium',
                status: 'todo',
                notes: '',
              }
        }
        onClose={() => setTaskFormModal({ open: false, editing: null })}
        onSubmit={async (vals, idempotencyKey) => {
          const editing = taskFormModal.editing;
          const tid = showLoading(STANDARD_TOAST_MESSAGES.loading);
          try {
            await saveCrudRecord({
              tenantId: tenant.tenantId,
              collection: 'tasks',
              docId: editing?.id,
              idempotencyKey,
              payload: {
                title: String(vals.title || '').trim(),
                assignee: String(vals.assignee || '').trim() || userEmail,
                deadline: String(vals.deadline || todayIso()),
                priority: String(vals.priority || 'medium'),
                status: String(vals.status || 'todo'),
                notes: String(vals.notes || '').trim(),
                approvedBy: editing?.approvedBy || '',
              },
            });
            resolveToast(
              tid,
              editing ? STANDARD_TOAST_MESSAGES.updated : STANDARD_TOAST_MESSAGES.created,
              'success',
            );
            await onRefresh();
          } catch (err) {
            resolveToast(
              tid,
              err instanceof Error ? err.message : STANDARD_TOAST_MESSAGES.error,
              'error',
            );
            throw err;
          }
        }}
      />

      {/* Universal Form: Dokumen Google Drive */}
      <UniversalFormModal
        open={docFormModal.open}
        mode={docFormModal.editing ? 'edit' : 'create'}
        title={docFormModal.editing ? 'Edit Tautan Dokumen' : 'Tautkan Dokumen Google Drive'}
        fields={docFields}
        initialValues={
          docFormModal.editing
            ? {
                title: docFormModal.editing.title,
                category: docFormModal.editing.category,
                sizeLabel: docFormModal.editing.sizeLabel || 'Google Drive Link',
                driveUrl: docFormModal.editing.driveUrl,
              }
            : {
                title: '',
                category: 'invoice',
                sizeLabel: 'Google Drive Link',
                driveUrl: '',
              }
        }
        onClose={() => setDocFormModal({ open: false, editing: null })}
        onSubmit={async (vals, idempotencyKey) => {
          const editing = docFormModal.editing;
          const tid = showLoading(STANDARD_TOAST_MESSAGES.loading);
          try {
            await saveCrudRecord({
              tenantId: tenant.tenantId,
              collection: 'documents',
              docId: editing?.id,
              idempotencyKey,
              payload: {
                title: String(vals.title || '').trim(),
                category: String(vals.category || 'invoice'),
                driveUrl: String(vals.driveUrl || '').trim(),
                mimeType: editing?.mimeType || 'application/link',
                sizeLabel: String(vals.sizeLabel || '').trim() || 'Google Drive Link',
                uploadedBy: editing?.uploadedBy || userEmail,
              },
            });
            resolveToast(
              tid,
              editing ? STANDARD_TOAST_MESSAGES.updated : STANDARD_TOAST_MESSAGES.created,
              'success',
            );
            await onRefresh();
          } catch (err) {
            resolveToast(
              tid,
              err instanceof Error ? err.message : STANDARD_TOAST_MESSAGES.error,
              'error',
            );
            throw err;
          }
        }}
      />

      {/* Delete Safety Confirmation Modal */}
      <DeleteConfirmationModal
        open={Boolean(deleteTarget)}
        itemLabel={deleteTarget?.label}
        onCancel={() => setDeleteTarget(null)}
        onConfirmDelete={async () => {
          if (!deleteTarget) return;
          const tid = showLoading(STANDARD_TOAST_MESSAGES.loading);
          try {
            await deleteCrudRecord({
              tenantId: tenant.tenantId,
              collection: deleteTarget.collection,
              docId: deleteTarget.docId,
              mode: 'hard',
            });
            resolveToast(tid, STANDARD_TOAST_MESSAGES.deleted, 'success');
            await onRefresh();
          } catch (err) {
            resolveToast(
              tid,
              err instanceof Error ? err.message : STANDARD_TOAST_MESSAGES.error,
              'error',
            );
            throw err;
          }
        }}
        onConfirmSoftDeactivate={
          deleteTarget?.allowSoftDeactivate
            ? async () => {
                if (!deleteTarget) return;
                const tid = showLoading(STANDARD_TOAST_MESSAGES.loading);
                try {
                  await deleteCrudRecord({
                    tenantId: tenant.tenantId,
                    collection: deleteTarget.collection,
                    docId: deleteTarget.docId,
                    mode: 'soft',
                  });
                  resolveToast(tid, STANDARD_TOAST_MESSAGES.deactivated, 'success');
                  await onRefresh();
                } catch (err) {
                  resolveToast(
                    tid,
                    err instanceof Error ? err.message : STANDARD_TOAST_MESSAGES.error,
                    'error',
                  );
                  throw err;
                }
              }
            : undefined
        }
      />

      {/* KPI Drilldown Modal */}
      <KpiDrilldownModal data={drilldown} onClose={() => setDrilldown(null)} />

      {/* Contextual Invoice Preview Modal */}
      <MotionModal
        open={Boolean(previewSale)}
        onClose={() => setPreviewSale(null)}
        title={previewSale ? `Pratinjau Invoice · ${previewSale.invoiceNumber}` : ''}
        subtitle={
          previewSale ? `Tanggal ${previewSale.date} · Pelanggan ${previewSale.customerName}` : undefined
        }
        maxWidthClass="max-w-xl"
      >
        {previewSale && (
          <div className="space-y-4 text-xs">
            <div className="rounded-xl border border-[#E2E8E3] bg-white p-5 text-[#111C17] space-y-4">
              <div className="flex items-start justify-between gap-4 pb-3 border-b border-[#EBF0EC]">
                <div className="flex items-center gap-3 min-w-0">
                  <TenantLogo tenantName={tenant.name} logoUrl={tenantLogoUrl} size="md" />
                  <div className="min-w-0">
                    <div className="font-bold text-sm text-[#0C3B2E] truncate">{tenant.name}</div>
                    <div className="text-[11px] text-[#5B6D62] truncate">
                      {tenant.address || 'Indonesia'}
                    </div>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-sm font-extrabold text-[#0C3B2E]">INVOICE</div>
                  <div className="font-mono text-[11px] text-[#5B6D62]">
                    {previewSale.invoiceNumber}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 text-[11px]">
                <div>
                  <div className="text-[#5B6D62]">Kepada Yth:</div>
                  <div className="font-semibold">{previewSale.customerName}</div>
                </div>
                <div className="text-right">
                  <div className="text-[#5B6D62]">Status Pembayaran:</div>
                  <div className="font-semibold uppercase text-[#0C3B2E]">
                    {PAY_STATUS_LABEL[previewSale.paymentStatus] || previewSale.paymentStatus}
                  </div>
                </div>
              </div>

              <div className="rounded-lg bg-[#F6F8F6] p-3 flex items-center justify-between gap-4">
                <div>
                  <div className="font-semibold">{previewSale.product}</div>
                  <div className="text-[#5B6D62]">
                    {formatKg(previewSale.qtyKg)} × {formatIdr(previewSale.unitPrice)}
                    {previewSale.discount > 0 ? ` · Diskon ${formatIdr(previewSale.discount)}` : ''}
                  </div>
                </div>
                <div className="text-base font-bold font-mono text-[#0C3B2E]">
                  {formatIdr(previewSale.total)}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2">
              <MotionButton
                type="button"
                onClick={() => {
                  haptic('success');
                  void exportInvoicePdf(tenant, previewSale, tenantLogoUrl);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0C3B2E] text-white font-semibold"
              >
                <FileDown className="w-3.5 h-3.5" />
                Unduh Invoice PDF
              </MotionButton>
              <MotionButton
                type="button"
                onClick={() => {
                  haptic('success');
                  void exportInvoicePng(tenant, previewSale, tenantLogoUrl);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] font-semibold"
              >
                <ImageIcon className="w-3.5 h-3.5" />
                Unduh Invoice PNG
              </MotionButton>
            </div>
          </div>
        )}
      </MotionModal>
    </div>
  );
}
