import React, { useEffect, useMemo, useState } from 'react';
import { Eye, FileDown, Image as ImageIcon, PackageCheck, ShoppingCart } from 'lucide-react';
import { createTenantDoc, updateTenantDoc } from '../../services/tenantDataService';
import { exportInvoicePdf, exportInvoicePng } from '../../services/reportExportService';
import { formatIdr, formatKg, todayIso } from '../../lib/formatters';
import { useMotionSettings } from '../../context/MotionContext';
import type {
  ApprovalRecord,
  CustomerRecord,
  DocumentRecord,
  InventoryItem,
  InventoryMovement,
  PurchaseOrder,
  SaleRecord,
  SupplierRecord,
  TaskRecord,
  Tenant,
  TenantRole,
} from '../../types/farmo';
import { KpiMetric, PanelCard } from '../ui/Primitives';
import { TenantLogo } from '../branding/TenantLogo';
import { MotionButton, MotionModal } from '../motion/MotionPrimitives';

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
  suppliers: SupplierRecord[];
  inventory: InventoryItem[];
  movements: InventoryMovement[];
  purchaseOrders: PurchaseOrder[];
  tasks: TaskRecord[];
  approvals: ApprovalRecord[];
  documents: DocumentRecord[];
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

type SubTab = 'sales' | 'crm' | 'inventory' | 'procurement' | 'ops';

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
  suppliers,
  inventory,
  movements,
  purchaseOrders,
  tasks,
  approvals,
  documents,
  onRefresh,
  onNotify,
}: Props) {
  const { haptic } = useMotionSettings();
  const [subTab, setSubTab] = useState<SubTab>(initialSubTab || 'sales');

  useEffect(() => {
    if (initialSubTab) setSubTab(initialSubTab);
  }, [initialSubTab]);
  const [previewSale, setPreviewSale] = useState<SaleRecord | null>(null);
  const canEdit = ['tenant_super_admin', 'admin', 'finance', 'pengelola', 'anggota'].includes(role);
  const canApprove = ['tenant_super_admin', 'admin', 'finance'].includes(role);

  // Sales form
  const [sDate, setSDate] = useState(todayIso());
  const [sCustomer, setSCustomer] = useState('');
  const [sProduct, setSProduct] = useState('Jamur Tiram Putih Grade A');
  const [sQty, setSQty] = useState('');
  const [sPrice, setSPrice] = useState('16000');
  const [sDiscount, setSDiscount] = useState('0');
  const [sChannel, setSChannel] = useState<SaleRecord['channel']>('tiramo_revenue');
  const [sPayStatus, setSPayStatus] = useState<SaleRecord['paymentStatus']>('paid');

  // CRM customer form
  const [cName, setCName] = useState('');
  const [cPhone, setCPhone] = useState('');
  const [cAddr, setCAddr] = useState('');
  const [cSeg, setCSeg] = useState<CustomerRecord['segment']>('active');

  // Inventory item & movement
  const [iSku, setISku] = useState('');
  const [iName, setIName] = useState('');
  const [iCat, setICat] = useState<InventoryItem['category']>('baglog');
  const [iUnit, setIUnit] = useState('pcs');
  const [iStock, setIStock] = useState('0');
  const [iMin, setIMin] = useState('10');
  const [iCost, setICost] = useState('2500');

  const [mItemId, setMItemId] = useState('');
  const [mType, setMType] = useState<InventoryMovement['movementType']>('in');
  const [mQty, setMQty] = useState('');
  const [mRef, setMRef] = useState('');

  // PO form
  const [poSupplier, setPoSupplier] = useState('');
  const [poItems, setPoItems] = useState('');
  const [poAmount, setPoAmount] = useState('');
  const [poDocType, setPoDocType] = useState<'pr' | 'po'>('pr');

  // Task & Doc forms
  const [tTitle, setTTitle] = useState('');
  const [tAssignee, setTAssignee] = useState('');
  const [tDeadline, setTDeadline] = useState(todayIso());
  const [tPriority, setTPriority] = useState<TaskRecord['priority']>('medium');

  const [dTitle, setDTitle] = useState('');
  const [dCat, setDCat] = useState<DocumentRecord['category']>('invoice');
  const [dUrl, setDUrl] = useState('');

  const handleCreateSale = async (e: React.FormEvent) => {
    e.preventDefault();
    const qty = Number(sQty);
    const price = Number(sPrice);
    const disc = Number(sDiscount || 0);
    if (!sCustomer.trim() || qty <= 0) {
      onNotify('Isi pelanggan dan berat penjualan > 0 kg.', 'error');
      return;
    }
    const total = sChannel === 'free_non_revenue' ? 0 : Math.max(0, qty * price - disc);
    const invNo = `INV-${tenant.tenantId.slice(0, 4).toUpperCase()}-${Date.now().toString().slice(-6)}`;
    await createTenantDoc(tenant.tenantId, 'sales', uid, 'sal', {
      date: sDate,
      invoiceNumber: invNo,
      customerId: '',
      customerName: sCustomer.trim(),
      product: sProduct,
      qtyKg: qty,
      unitPrice: price,
      discount: disc,
      total,
      channel: sChannel,
      paymentStatus: sPayStatus,
    });
    setSQty('');
    setSDiscount('0');
    onNotify(`Penjualan ${invNo} berhasil dicatat (${sChannel}).`);
    await onRefresh();
  };

  const handleCreateCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cName.trim()) return;
    await createTenantDoc(tenant.tenantId, 'customers', uid, 'cust', {
      name: cName.trim(),
      phone: cPhone.trim(),
      address: cAddr.trim(),
      segment: cSeg,
      notes: '',
    });
    setCName('');
    setCPhone('');
    setCAddr('');
    onNotify('Pelanggan CRM ditambahkan.');
    await onRefresh();
  };

  const handleCreateInventoryItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!iName.trim()) return;
    await createTenantDoc(tenant.tenantId, 'inventory_items', uid, 'inv', {
      sku: iSku.trim() || `SKU-${Date.now().toString().slice(-4)}`,
      name: iName.trim(),
      category: iCat,
      unit: iUnit.trim() || 'pcs',
      currentStock: Number(iStock || 0),
      minStock: Number(iMin || 0),
      maxStock: Math.max(Number(iMin || 0) * 5, 100),
      unitCost: Number(iCost || 0),
    });
    setISku('');
    setIName('');
    onNotify('Master barang inventory ditambahkan.');
    await onRefresh();
  };

  const handleInventoryMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    const item = inventory.find((x) => x.id === mItemId) || inventory[0];
    const qty = Number(mQty);
    if (!item || qty <= 0) {
      onNotify('Pilih barang dan jumlah mutasi > 0.', 'error');
      return;
    }
    const nextStock =
      mType === 'in'
        ? item.currentStock + qty
        : mType === 'out'
          ? Math.max(0, item.currentStock - qty)
          : mType === 'opname'
            ? qty
            : item.currentStock + qty;

    await createTenantDoc(tenant.tenantId, 'inventory_movements', uid, 'mov', {
      date: todayIso(),
      itemId: item.id,
      itemName: item.name,
      movementType: mType,
      quantity: qty,
      unitCost: item.unitCost,
      reference: mRef.trim() || 'Manual',
      notes: `Stok ${item.currentStock} -> ${nextStock}`,
    });
    await updateTenantDoc(tenant.tenantId, 'inventory_items', item.id, { currentStock: nextStock });
    setMQty('');
    setMRef('');
    onNotify(`Kartu stok ${item.name} diperbarui (${nextStock} ${item.unit}).`);
    await onRefresh();
  };

  const handleCreatePO = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number(poAmount);
    if (!poSupplier.trim() || !poItems.trim() || amt <= 0) return;
    const poNo = `${poDocType.toUpperCase()}-${Date.now().toString().slice(-6)}`;
    const poId = await createTenantDoc(tenant.tenantId, 'purchase_orders', uid, 'po', {
      date: todayIso(),
      poNumber: poNo,
      docType: poDocType,
      supplierName: poSupplier.trim(),
      itemSummary: poItems.trim(),
      totalAmount: amt,
      status: 'pending',
    });
    await createTenantDoc(tenant.tenantId, 'approvals', uid, 'apr', {
      module: 'Procurement',
      refId: poId,
      title: `${poNo} · ${poSupplier.trim()}`,
      amount: amt,
      requestedBy: userEmail,
      reviewedBy: '',
      approvedBy: '',
      status: 'pending',
      reason: poItems.trim(),
    });
    setPoSupplier('');
    setPoItems('');
    setPoAmount('');
    onNotify(`${poNo} dikirim ke antrean persetujuan.`);
    await onRefresh();
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tTitle.trim()) return;
    await createTenantDoc(tenant.tenantId, 'tasks', uid, 'tsk', {
      title: tTitle.trim(),
      assignee: tAssignee.trim() || userEmail,
      deadline: tDeadline,
      priority: tPriority,
      status: 'todo',
      notes: '',
      approvedBy: '',
    });
    setTTitle('');
    onNotify('Tugas operasional dibuat.');
    await onRefresh();
  };

  const handleAddDocument = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dTitle.trim() || !dUrl.trim()) return;
    if (!dUrl.startsWith('https://') && !dUrl.startsWith('http://')) {
      onNotify('Tautan dokumen harus menggunakan URL http:// atau https://.', 'error');
      return;
    }
    await createTenantDoc(tenant.tenantId, 'documents', uid, 'doc', {
      title: dTitle.trim(),
      category: dCat,
      driveUrl: dUrl.trim(),
      mimeType: 'application/link',
      sizeLabel: 'Google Drive Link',
      uploadedBy: userEmail,
    });
    setDTitle('');
    setDUrl('');
    onNotify('Dokumen tenant tertaut ke Google Drive.');
    await onRefresh();
  };

  const crmMetrics = useMemo(() => {
    return customers.map((c) => {
      const orders = sales.filter((s) => s.customerName.toLowerCase() === c.name.toLowerCase());
      const spend = orders.reduce((sum, o) => sum + o.total, 0);
      return {
        ...c,
        orderCount: orders.length,
        totalSpend: spend,
        avgOrder: orders.length > 0 ? spend / orders.length : 0,
      };
    });
  }, [customers, sales]);

  const inventoryValue = inventory.reduce((s, i) => s + i.currentStock * i.unitCost, 0);

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-1 p-1 bg-[#E9EFEA] dark:bg-[#12261D] rounded-lg overflow-x-auto">
        {(
          [
            ['sales', 'Penjualan & Invoice'],
            ['crm', 'CRM Pelanggan'],
            ['inventory', 'Inventory & Gudang'],
            ['procurement', 'Pengadaan & Supplier'],
            ['ops', 'Tugas, Approval & Dokumen'],
          ] as Array<[SubTab, string]>
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => {
              setSubTab(id);
              onSubTabChange?.(id);
            }}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
              subTab === id
                ? 'bg-white dark:bg-[#0D1E17] text-[#0C3B2E] dark:text-[#EAF3ED] shadow-sm'
                : 'text-[#5B6D62] dark:text-[#96AEA0]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {subTab === 'sales' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <PanelCard title="Input Penjualan & Invoice" subtitle="Memisahkan omzet usaha, konsinyasi & non-omzet">
            <form onSubmit={handleCreateSale} className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-2">
                <input type="date" value={sDate} onChange={(e) => setSDate(e.target.value)} className="px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
                <select value={sChannel} onChange={(e) => setSChannel(e.target.value as SaleRecord['channel'])} className="px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-white dark:bg-[#0D1E17]">
                  <option value="tiramo_revenue">Omzet Usaha</option>
                  <option value="consignment">Konsinyasi</option>
                  <option value="free_non_revenue">Gratis / Non-Omzet</option>
                </select>
              </div>
              <input required value={sCustomer} onChange={(e) => setSCustomer(e.target.value)} placeholder="Nama Pelanggan / Pembeli *" className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
              <input value={sProduct} onChange={(e) => setSProduct(e.target.value)} placeholder="Produk" className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
              <div className="grid grid-cols-3 gap-2">
                <input type="number" step="0.1" required value={sQty} onChange={(e) => setSQty(e.target.value)} placeholder="Qty (kg)" className="px-2.5 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
                <input type="number" required value={sPrice} onChange={(e) => setSPrice(e.target.value)} placeholder="Harga/kg" className="px-2.5 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
                <input type="number" value={sDiscount} onChange={(e) => setSDiscount(e.target.value)} placeholder="Diskon" className="px-2.5 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
              </div>
              <select value={sPayStatus} onChange={(e) => setSPayStatus(e.target.value as SaleRecord['paymentStatus'])} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-white dark:bg-[#0D1E17]">
                <option value="paid">Lunas (Paid)</option>
                <option value="receivable">Piutang (Receivable)</option>
                <option value="returned">Retur</option>
              </select>
              <button type="submit" disabled={!canEdit} className="w-full py-2.5 rounded-lg bg-[#0C3B2E] text-white font-semibold disabled:opacity-50">
                Terbitkan Penjualan &amp; Invoice
              </button>
            </form>
          </PanelCard>

          <PanelCard title="Monitor Penjualan & Ekspor Invoice (PDF / PNG)" className="lg:col-span-2">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-[#EBF0EC] dark:border-[#183025] text-[#5B6D62]">
                    <th className="py-2 pr-3">Invoice</th>
                    <th className="py-2 pr-3">Pelanggan</th>
                    <th className="py-2 pr-3">Kanal</th>
                    <th className="py-2 pr-3 text-right">Total</th>
                    <th className="py-2 text-right">Ekspor / Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EBF0EC] dark:divide-[#183025]">
                  {sales.map((s) => (
                    <tr key={s.id}>
                      <td className="py-2.5 pr-3">
                        <div className="font-mono font-semibold">{s.invoiceNumber}</div>
                        <div className="text-[#5B6D62]">{s.date}</div>
                      </td>
                      <td className="py-2.5 pr-3">
                        <div className="font-medium">{s.customerName}</div>
                        <div className="text-[#5B6D62]">{s.product} · {formatKg(s.qtyKg)}</div>
                      </td>
                      <td className="py-2.5 pr-3">{s.channel}</td>
                      <td className="py-2.5 pr-3 text-right font-mono font-semibold">{formatIdr(s.total)}</td>
                      <td className="py-2.5 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <span className="uppercase mr-1">{s.paymentStatus}</span>
                          <MotionButton
                            type="button"
                            onClick={() => setPreviewSale(s)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#D4DFD7] dark:border-[#244435] hover:bg-[#EFF3F0] dark:hover:bg-[#152B21]"
                          >
                            <Eye className="w-3 h-3" />
                            Pratinjau
                          </MotionButton>
                          <MotionButton
                            type="button"
                            onClick={() => {
                              haptic('success');
                              void exportInvoicePdf(tenant, s, tenantLogoUrl);
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#D4DFD7] dark:border-[#244435] hover:bg-[#EFF3F0] dark:hover:bg-[#152B21]"
                          >
                            <FileDown className="w-3 h-3" />
                            PDF
                          </MotionButton>
                          <MotionButton
                            type="button"
                            onClick={() => {
                              haptic('success');
                              void exportInvoicePng(tenant, s, tenantLogoUrl);
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#D4DFD7] dark:border-[#244435] hover:bg-[#EFF3F0] dark:hover:bg-[#152B21]"
                          >
                            <ImageIcon className="w-3 h-3" />
                            PNG
                          </MotionButton>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </PanelCard>
        </div>
      )}

      {subTab === 'crm' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <PanelCard title="Tambah Profil Pelanggan CRM">
            <form onSubmit={handleCreateCustomer} className="space-y-3 text-xs">
              <input required value={cName} onChange={(e) => setCName(e.target.value)} placeholder="Nama Pelanggan / Toko *" className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
              <input value={cPhone} onChange={(e) => setCPhone(e.target.value)} placeholder="No. HP / WhatsApp" className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
              <input value={cAddr} onChange={(e) => setCAddr(e.target.value)} placeholder="Alamat" className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
              <select value={cSeg} onChange={(e) => setCSeg(e.target.value as CustomerRecord['segment'])} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-white dark:bg-[#0D1E17]">
                <option value="active">Pelanggan Aktif</option>
                <option value="potential">Pelanggan Potensial</option>
                <option value="inactive">Tidak Aktif</option>
              </select>
              <button type="submit" disabled={!canEdit} className="w-full py-2.5 rounded-lg bg-[#0C3B2E] text-white font-semibold">
                Simpan Pelanggan
              </button>
            </form>
          </PanelCard>

          <PanelCard title="Analisis Kontribusi Pelanggan" className="lg:col-span-2">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-[#EBF0EC] dark:border-[#183025] text-[#5B6D62]">
                    <th className="py-2 pr-3">Pelanggan</th>
                    <th className="py-2 pr-3">Segmen</th>
                    <th className="py-2 pr-3 text-right">Frekuensi</th>
                    <th className="py-2 pr-3 text-right">Rata-rata Order</th>
                    <th className="py-2 text-right">Total Belanja</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EBF0EC] dark:divide-[#183025]">
                  {crmMetrics.map((c) => (
                    <tr key={c.id}>
                      <td className="py-2.5 pr-3">
                        <div className="font-semibold">{c.name}</div>
                        <div className="text-[#5B6D62]">{c.phone} · {c.address}</div>
                      </td>
                      <td className="py-2.5 pr-3 uppercase">{c.segment}</td>
                      <td className="py-2.5 pr-3 text-right font-mono">{c.orderCount}x</td>
                      <td className="py-2.5 pr-3 text-right font-mono">{formatIdr(c.avgOrder)}</td>
                      <td className="py-2.5 text-right font-mono font-semibold">{formatIdr(c.totalSpend)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </PanelCard>
        </div>
      )}

      {subTab === 'inventory' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-3 gap-4">
            <KpiMetric label="Total SKU Gudang" value={String(inventory.length)} />
            <KpiMetric label="Nilai Persediaan" value={formatIdr(inventoryValue)} tone="positive" />
            <KpiMetric label="Stok di Bawah Minimum" value={String(inventory.filter((i) => i.currentStock <= i.minStock).length)} tone="warning" />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="space-y-6">
              <PanelCard title="Master Barang & SKU">
                <form onSubmit={handleCreateInventoryItem} className="space-y-3 text-xs">
                  <input value={iSku} onChange={(e) => setISku(e.target.value)} placeholder="SKU (opsional)" className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
                  <input required value={iName} onChange={(e) => setIName(e.target.value)} placeholder="Nama Barang *" className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
                  <select value={iCat} onChange={(e) => setICat(e.target.value as InventoryItem['category'])} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-white dark:bg-[#0D1E17]">
                    <option value="baglog">Baglog</option>
                    <option value="raw_material">Bahan Baku</option>
                    <option value="operational">Bahan Operasional</option>
                    <option value="packaging">Kemasan</option>
                    <option value="equipment">Peralatan</option>
                    <option value="harvest">Hasil Panen</option>
                    <option value="finished_good">Produk Siap Jual</option>
                  </select>
                  <div className="grid grid-cols-3 gap-2">
                    <input value={iUnit} onChange={(e) => setIUnit(e.target.value)} placeholder="Satuan" className="px-2.5 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
                    <input type="number" value={iStock} onChange={(e) => setIStock(e.target.value)} placeholder="Stok" className="px-2.5 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
                    <input type="number" value={iMin} onChange={(e) => setIMin(e.target.value)} placeholder="Min" className="px-2.5 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
                  </div>
                  <input type="number" value={iCost} onChange={(e) => setICost(e.target.value)} placeholder="Harga Satuan (IDR)" className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
                  <button type="submit" disabled={!canEdit} className="w-full py-2 rounded-lg bg-[#0C3B2E] text-white font-semibold">
                    Tambah SKU
                  </button>
                </form>
              </PanelCard>

              <PanelCard title="Mutasi Kartu Stok">
                <form onSubmit={handleInventoryMovement} className="space-y-3 text-xs">
                  <select value={mItemId} onChange={(e) => setMItemId(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-white dark:bg-[#0D1E17]">
                    <option value="">-- Pilih Barang --</option>
                    {inventory.map((i) => (
                      <option key={i.id} value={i.id}>{i.name} ({i.currentStock} {i.unit})</option>
                    ))}
                  </select>
                  <div className="grid grid-cols-2 gap-2">
                    <select value={mType} onChange={(e) => setMType(e.target.value as InventoryMovement['movementType'])} className="px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-white dark:bg-[#0D1E17]">
                      <option value="in">Stok Masuk</option>
                      <option value="out">Stok Keluar</option>
                      <option value="opname">Stock Opname (Set)</option>
                      <option value="adjustment">Penyesuaian</option>
                    </select>
                    <input type="number" required value={mQty} onChange={(e) => setMQty(e.target.value)} placeholder="Qty" className="px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
                  </div>
                  <input value={mRef} onChange={(e) => setMRef(e.target.value)} placeholder="No. Referensi" className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
                  <button type="submit" disabled={!canEdit} className="w-full inline-flex items-center justify-center gap-1.5 py-2 rounded-lg border border-[#0C3B2E] text-[#0C3B2E] dark:text-[#86C390] font-semibold">
                    <PackageCheck className="w-3.5 h-3.5" />
                    Proses Mutasi Stok
                  </button>
                </form>
              </PanelCard>
            </div>

            <PanelCard title="Daftar Stok & Kartu Mutasi" className="lg:col-span-2">
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead>
                    <tr className="border-b border-[#EBF0EC] dark:border-[#183025] text-[#5B6D62]">
                      <th className="py-2 pr-3">SKU / Barang</th>
                      <th className="py-2 pr-3">Kategori</th>
                      <th className="py-2 pr-3 text-right">Stok Saat Ini</th>
                      <th className="py-2 text-right">Nilai</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EBF0EC] dark:divide-[#183025]">
                    {inventory.map((i) => (
                      <tr key={i.id}>
                        <td className="py-2.5 pr-3">
                          <div className="font-semibold">{i.name}</div>
                          <div className="font-mono text-[#5B6D62]">{i.sku} · Min {i.minStock} {i.unit}</div>
                        </td>
                        <td className="py-2.5 pr-3 uppercase">{i.category}</td>
                        <td className={`py-2.5 pr-3 text-right font-mono font-semibold ${i.currentStock <= i.minStock ? 'text-red-600' : ''}`}>
                          {i.currentStock} {i.unit}
                        </td>
                        <td className="py-2.5 text-right font-mono">{formatIdr(i.currentStock * i.unitCost)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {movements.length > 0 && (
                <div className="mt-6 pt-4 border-t border-[#EBF0EC] dark:border-[#183025]">
                  <h4 className="text-xs font-semibold mb-2">Mutasi Terakhir</h4>
                  <div className="space-y-1.5 text-xs text-[#5B6D62]">
                    {movements.slice(0, 5).map((m) => (
                      <div key={m.id} className="flex justify-between">
                        <span>{m.date} · {m.itemName} ({m.movementType})</span>
                        <span className="font-mono">{m.quantity} · {m.notes}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </PanelCard>
          </div>
        </div>
      )}

      {subTab === 'procurement' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <PanelCard title="Purchase Request / Purchase Order" subtitle="Terintegrasi dengan workflow persetujuan">
            <form onSubmit={handleCreatePO} className="space-y-3 text-xs">
              <select value={poDocType} onChange={(e) => setPoDocType(e.target.value as 'pr' | 'po')} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-white dark:bg-[#0D1E17]">
                <option value="pr">Purchase Request (PR)</option>
                <option value="po">Purchase Order (PO)</option>
              </select>
              <input required value={poSupplier} onChange={(e) => setPoSupplier(e.target.value)} placeholder="Nama Supplier *" className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
              <textarea required rows={3} value={poItems} onChange={(e) => setPoItems(e.target.value)} placeholder="Rincian barang & jumlah..." className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
              <input type="number" required value={poAmount} onChange={(e) => setPoAmount(e.target.value)} placeholder="Estimasi Total (IDR) *" className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
              <button type="submit" disabled={!canEdit} className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 rounded-lg bg-[#0C3B2E] text-white font-semibold">
                <ShoppingCart className="w-3.5 h-3.5" />
                Ajukan Pengadaan
              </button>
            </form>
          </PanelCard>

          <PanelCard title="Daftar PR / PO & Supplier" subtitle={`${suppliers.length} supplier terdaftar`} className="lg:col-span-2">
            <div className="divide-y divide-[#EBF0EC] dark:divide-[#183025] text-xs">
              {purchaseOrders.map((po) => (
                <div key={po.id} className="py-3 flex items-center justify-between gap-4">
                  <div>
                    <div className="font-semibold font-mono">{po.poNumber} · {po.supplierName}</div>
                    <div className="text-[#5B6D62]">{po.itemSummary}</div>
                  </div>
                  <div className="text-right">
                    <div className="font-mono font-semibold">{formatIdr(po.totalAmount)}</div>
                    <div className="uppercase text-[#BB8A52]">{po.status}</div>
                  </div>
                </div>
              ))}
            </div>
          </PanelCard>
        </div>
      )}

      {subTab === 'ops' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <PanelCard title="Tugas Operasional">
            <form onSubmit={handleCreateTask} className="space-y-3 text-xs mb-4">
              <input required value={tTitle} onChange={(e) => setTTitle(e.target.value)} placeholder="Judul tugas..." className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
              <div className="grid grid-cols-2 gap-2">
                <input value={tAssignee} onChange={(e) => setTAssignee(e.target.value)} placeholder="Penanggung jawab" className="px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
                <input type="date" value={tDeadline} onChange={(e) => setTDeadline(e.target.value)} className="px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
              </div>
              <select value={tPriority} onChange={(e) => setTPriority(e.target.value as TaskRecord['priority'])} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-white dark:bg-[#0D1E17]">
                <option value="low">Prioritas Rendah</option>
                <option value="medium">Prioritas Sedang</option>
                <option value="high">Prioritas Tinggi</option>
              </select>
              <button type="submit" className="w-full py-2 rounded-lg bg-[#0C3B2E] text-white font-semibold">Tambah Tugas</button>
            </form>
            <div className="divide-y divide-[#EBF0EC] dark:divide-[#183025] text-xs">
              {tasks.map((t) => (
                <div key={t.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-medium">{t.title}</div>
                    <div className="text-[#5B6D62]">{t.assignee} · {t.deadline}</div>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await updateTenantDoc(tenant.tenantId, 'tasks', t.id, {
                        status: t.status === 'done' ? 'todo' : 'done',
                      });
                      await onRefresh();
                    }}
                    className="px-2 py-1 rounded border border-[#D4DFD7] dark:border-[#244435] uppercase"
                  >
                    {t.status}
                  </button>
                </div>
              ))}
            </div>
          </PanelCard>

          <PanelCard title="Antrean Persetujuan (Approval Workflow)">
            <div className="divide-y divide-[#EBF0EC] dark:divide-[#183025] text-xs">
              {approvals.map((a) => (
                <div key={a.id} className="py-3 space-y-2">
                  <div className="flex justify-between">
                    <span className="font-semibold">{a.title}</span>
                    <span className="font-mono">{formatIdr(a.amount)}</span>
                  </div>
                  <div className="text-[#5B6D62]">{a.module} · Oleh {a.requestedBy}</div>
                  <div className="flex items-center justify-between">
                    <span className="uppercase font-medium text-[#BB8A52]">{a.status}</span>
                    {a.status === 'pending' && canApprove && (
                      <div className="space-x-2">
                        <button
                          type="button"
                          onClick={async () => {
                            await updateTenantDoc(tenant.tenantId, 'approvals', a.id, {
                              status: 'approved',
                              approvedBy: userEmail,
                            });
                            if (a.module === 'Procurement' && a.refId) {
                              await updateTenantDoc(tenant.tenantId, 'purchase_orders', a.refId, {
                                status: 'approved',
                              });
                            }
                            onNotify('Dokumen disetujui.');
                            await onRefresh();
                          }}
                          className="px-2.5 py-1 rounded bg-[#0C3B2E] text-white"
                        >
                          Setujui
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await updateTenantDoc(tenant.tenantId, 'approvals', a.id, {
                              status: 'rejected',
                              approvedBy: userEmail,
                            });
                            await onRefresh();
                          }}
                          className="px-2.5 py-1 rounded border border-red-300 text-red-700"
                        >
                          Tolak
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </PanelCard>

          <PanelCard title="Manajemen Dokumen & Google Drive">
            <form onSubmit={handleAddDocument} className="space-y-3 text-xs mb-4">
              <input required value={dTitle} onChange={(e) => setDTitle(e.target.value)} placeholder="Judul Dokumen *" className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
              <select value={dCat} onChange={(e) => setDCat(e.target.value as DocumentRecord['category'])} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-white dark:bg-[#0D1E17]">
                <option value="invoice">Invoice</option>
                <option value="receipt">Bukti Pembayaran</option>
                <option value="contract">Kontrak Investor / Mitra</option>
                <option value="report">Laporan Keuangan / Siklus</option>
                <option value="production_photo">Foto Produksi</option>
                <option value="asset_doc">Dokumen Aset</option>
              </select>
              <input required type="url" value={dUrl} onChange={(e) => setDUrl(e.target.value)} placeholder="https://drive.google.com/..." className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
              <button type="submit" className="w-full py-2 rounded-lg bg-[#0C3B2E] text-white font-semibold">
                Simpan Tautan Dokumen
              </button>
            </form>
            <div className="divide-y divide-[#EBF0EC] dark:divide-[#183025] text-xs">
              {documents.map((d) => (
                <div key={d.id} className="py-2 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-medium">{d.title}</div>
                    <div className="text-[#5B6D62] uppercase">{d.category}</div>
                  </div>
                  <a href={d.driveUrl} target="_blank" rel="noopener noreferrer" className="text-[#0C3B2E] dark:text-[#86C390] underline">
                    Buka
                  </a>
                </div>
              ))}
            </div>
          </PanelCard>
        </div>
      )}
      {/* Contextual Invoice Preview Modal */}
      <MotionModal
        open={Boolean(previewSale)}
        onClose={() => setPreviewSale(null)}
        title={previewSale ? `Pratinjau Invoice · ${previewSale.invoiceNumber}` : ''}
        subtitle={previewSale ? `Tanggal ${previewSale.date} · Pelanggan ${previewSale.customerName}` : undefined}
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
                    <div className="text-[11px] text-[#5B6D62] truncate">{tenant.address || 'Indonesia'}</div>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-sm font-extrabold text-[#0C3B2E]">INVOICE</div>
                  <div className="font-mono text-[11px] text-[#5B6D62]">{previewSale.invoiceNumber}</div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 text-[11px]">
                <div>
                  <div className="text-[#5B6D62]">Kepada Yth:</div>
                  <div className="font-semibold">{previewSale.customerName}</div>
                </div>
                <div className="text-right">
                  <div className="text-[#5B6D62]">Status Pembayaran:</div>
                  <div className="font-semibold uppercase text-[#0C3B2E]">{previewSale.paymentStatus}</div>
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

