import ExcelJS from 'exceljs';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { FARMO_BRAND, isSafeLogoSrc } from '../config/branding';
import { formatIdr, formatKg } from '../lib/formatters';
import type {
  AssetRecord,
  BaglogBatch,
  ClimateRecord,
  InvestorRecord,
  JournalEntry,
  OpexBudget,
  PayrollRecord,
  ProductionRecord,
  ProfitSharingCycle,
  SaleRecord,
  SimulationScenario,
  Tenant,
  TransactionRecord,
} from '../types/farmo';
import type { FinancialSummary } from '../lib/financialEngine';

export interface WorkbookPreviewRow {
  sheet: string;
  rowNumber: number;
  summary: string;
  valid: boolean;
  duplicate: boolean;
  error?: string;
  payload?: Record<string, unknown>;
}

interface LoadedLogoAsset {
  dataUrl: string;
  base64: string;
  extension: 'png' | 'jpeg';
  width: number;
  height: number;
}

async function loadLogoAsset(src?: string | null): Promise<LoadedLogoAsset | null> {
  if (!isSafeLogoSrc(src)) return null;
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.crossOrigin = 'anonymous';
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image load failed'));
      el.src = src;
    });
    const width = img.naturalWidth || img.width || 200;
    const height = img.naturalHeight || img.height || 200;

    if (src.startsWith('data:image/png;base64,')) {
      return { dataUrl: src, base64: src.split(',')[1], extension: 'png', width, height };
    }
    if (src.startsWith('data:image/jpeg;base64,')) {
      return { dataUrl: src, base64: src.split(',')[1], extension: 'jpeg', width, height };
    }

    // Normalize WebP or root-relative URL into crisp PNG dataUrl for jsPDF/ExcelJS
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, width, height);
    const pngDataUrl = canvas.toDataURL('image/png');
    return {
      dataUrl: pngDataUrl,
      base64: pngDataUrl.split(',')[1],
      extension: 'png',
      width,
      height,
    };
  } catch {
    return null;
  }
}

function getTenantInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'TF';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

export async function exportTenantWorkbookXlsx(params: {
  tenant: Tenant;
  tenantLogoUrl?: string | null;
  summary: FinancialSummary;
  transactions: TransactionRecord[];
  journals: JournalEntry[];
  production: ProductionRecord[];
  baglogs: BaglogBatch[];
  climate: ClimateRecord[];
  payroll: PayrollRecord[];
  sales: SaleRecord[];
  assets: AssetRecord[];
  budgets: OpexBudget[];
  investors: InvestorRecord[];
  profitSharing: ProfitSharingCycle[];
  simulations: SimulationScenario[];
}) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'FARMO HUB';
  wb.created = new Date();

  const sheetNames = [
    'PANDUAN',
    'DASHBOARD',
    'STATISTIK',
    'INVOICE',
    'INPUT TRANSAKSI',
    'MONITOR PRODUKSI',
    'ABSEN DAN UPAH',
    'MONITOR C & RH',
    'MASTER DATA',
    'DATA PENJUALAN',
    'JURNAL UMUM',
    'OPEX',
    'CAPEX',
    'MONITOR PENJUALAN',
    'PROFIT SHARING',
    'SIMULASI PROFIT',
    'REKONSILIASI',
  ];

  const sheets: Record<string, ExcelJS.Worksheet> = {};
  for (const name of sheetNames) {
    sheets[name] = wb.addWorksheet(name);
  }

  const [platformLogoAsset, tenantLogoAsset] = await Promise.all([
    loadLogoAsset(FARMO_BRAND.assets.symbolIcon),
    loadLogoAsset(params.tenantLogoUrl),
  ]);

  // Embed platform identity logo on PANDUAN & tenant logo (if set) on DASHBOARD / INVOICE
  if (platformLogoAsset) {
    const platImgId = wb.addImage({
      base64: platformLogoAsset.base64,
      extension: platformLogoAsset.extension,
    });
    sheets['PANDUAN'].addRow(['', 'FARMO HUB — Integrated Mushroom Management System']);
    sheets['PANDUAN'].getRow(1).height = 46;
    sheets['PANDUAN'].getColumn(1).width = 10;
    sheets['PANDUAN'].addImage(platImgId, {
      tl: { col: 0, row: 0 },
      ext: { width: 52, height: 52 },
    });
  } else {
    sheets['PANDUAN'].addRow(['FARMO HUB — Integrated Mushroom Management System']);
  }

  sheets['PANDUAN'].addRows([
    ['Tenant', params.tenant.name],
    ['Tenant ID', params.tenant.tenantId],
    ['Diekspor Pada', new Date().toLocaleString('id-ID')],
    ['Struktur 17 Sheet kompatibel dengan standar workbook TIRAMO FARM IMS.'],
  ]);

  // 2. DASHBOARD (reflects tenant identity if tenant logo is configured)
  if (tenantLogoAsset) {
    const tImgId = wb.addImage({
      base64: tenantLogoAsset.base64,
      extension: tenantLogoAsset.extension,
    });
    sheets['DASHBOARD'].addRow(['', `Ringkasan Eksekutif — ${params.tenant.name}`]);
    sheets['DASHBOARD'].getRow(1).height = 46;
    sheets['DASHBOARD'].getColumn(1).width = 10;
    const ratio = tenantLogoAsset.width / Math.max(1, tenantLogoAsset.height);
    const h = 50;
    const w = Math.min(80, Math.round(h * ratio));
    sheets['DASHBOARD'].addImage(tImgId, {
      tl: { col: 0, row: 0 },
      ext: { width: w, height: h },
    });
  } else {
    sheets['DASHBOARD'].addRow(['Ringkasan Eksekutif', params.tenant.name]);
  }

  sheets['DASHBOARD'].addRows([
    ['Omzet Penjualan (Tiramo Revenue)', params.summary.salesRevenue],
    ['Konsinyasi (Terpisah)', params.summary.consignmentValue],
    ['Total Pengeluaran OPEX', params.summary.totalOpex],
    ['Laba Kotor', params.summary.grossProfit],
    ['Laba Bersih', params.summary.netProfit],
    ['Saldo Kas', params.summary.cashBalance],
    ['Piutang', params.summary.receivables],
    ['Total Panen (kg)', params.summary.totalHarvestKg],
    ['Cost per KG', params.summary.costPerKg],
    ['BEP (kg)', params.summary.bepKg],
  ]);

  // 3. STATISTIK
  sheets['STATISTIK'].addRows([
    ['Indikator', 'Nilai'],
    ['Total Panen (kg)', params.summary.totalHarvestKg],
    ['Panen Layak Jual (kg)', params.summary.sellableHarvestKg],
    ['Baglog Produktif', params.summary.activeBaglogCount],
    ['Produktivitas (kg/baglog)', params.summary.productivityKgPerBaglog],
    ['Harga Jual Rata-Rata / kg', params.summary.avgSellingPricePerKg],
  ]);

  // 4. INVOICE (Strictly uses tenant logo if available, never forcing FARMO HUB logo on tenant invoices)
  if (tenantLogoAsset) {
    const invImgId = wb.addImage({
      base64: tenantLogoAsset.base64,
      extension: tenantLogoAsset.extension,
    });
    sheets['INVOICE'].addRow(['', params.tenant.name, params.tenant.address || '']);
    sheets['INVOICE'].getRow(1).height = 44;
    const ratio = tenantLogoAsset.width / Math.max(1, tenantLogoAsset.height);
    const h = 48;
    const w = Math.min(80, Math.round(h * ratio));
    sheets['INVOICE'].addImage(invImgId, {
      tl: { col: 0, row: 0 },
      ext: { width: w, height: h },
    });
  }

  const salesHeader = ['Tanggal', 'No Invoice', 'Pelanggan', 'Produk', 'Qty (kg)', 'Harga', 'Diskon', 'Total', 'Kanal', 'Status Bayar'];
  sheets['INVOICE'].addRow(salesHeader);
  sheets['DATA PENJUALAN'].addRow(salesHeader);
  sheets['MONITOR PENJUALAN'].addRow(salesHeader);
  for (const s of params.sales) {
    const row = [s.date, s.invoiceNumber, s.customerName, s.product, s.qtyKg, s.unitPrice, s.discount, s.total, s.channel, s.paymentStatus];
    sheets['INVOICE'].addRow(row);
    sheets['DATA PENJUALAN'].addRow(row);
    sheets['MONITOR PENJUALAN'].addRow(row);
  }

  // 5. INPUT TRANSAKSI
  sheets['INPUT TRANSAKSI'].addRow(['Tanggal', 'Jenis', 'Kategori', 'Subkategori', 'Nominal', 'Metode', 'Akun Kas', 'Keterangan', 'Klasifikasi', 'Status']);
  for (const t of params.transactions) {
    sheets['INPUT TRANSAKSI'].addRow([t.date, t.type, t.category, t.subcategory, t.amount, t.paymentMethod, t.cashAccount, t.description, t.classification, t.status]);
  }

  // 6. MONITOR PRODUKSI
  sheets['MONITOR PRODUKSI'].addRow(['Tanggal', 'Kumbung', 'Rak', 'Batch', 'Petugas', 'Panen (kg)', 'Grade A', 'Grade B', 'Grade C', 'Rusak', 'Tidak Layak', 'Target']);
  for (const p of params.production) {
    sheets['MONITOR PRODUKSI'].addRow([p.date, p.kumbung, p.rack, p.batchCode, p.officer, p.harvestKg, p.gradeAKg, p.gradeBKg, p.gradeCKg, p.damagedKg, p.unsellableKg, p.targetKg]);
  }

  // 7. ABSEN DAN UPAH
  sheets['ABSEN DAN UPAH'].addRow(['Tanggal', 'Pekerja', 'Jam Kerja', 'Panen (kg)', 'Upah Pokok', 'Insentif Kg', 'Lembur', 'Potongan', 'Bonus', 'Total Bersih', 'Status']);
  for (const w of params.payroll) {
    sheets['ABSEN DAN UPAH'].addRow([w.date, w.employeeName, w.hoursWorked, w.harvestKg, w.baseWage, w.kgIncentive, w.overtime, w.deductions, w.bonus, w.netPay, w.status]);
  }

  // 8. MONITOR C & RH
  sheets['MONITOR C & RH'].addRow(['Waktu', 'Lokasi', 'Suhu (°C)', 'RH (%)', 'Sumber', 'Petugas', 'Status']);
  for (const c of params.climate) {
    sheets['MONITOR C & RH'].addRow([c.recordedAt, c.location, c.tempC, c.humidityRh, c.source, c.officer, c.status]);
  }

  // 9. MASTER DATA
  sheets['MASTER DATA'].addRow(['Investor', 'Email', 'Modal Investasi', 'Kepemilikan (%)', 'Bobot', 'Status', 'Ketentuan Khusus']);
  for (const inv of params.investors) {
    sheets['MASTER DATA'].addRow([inv.name, inv.email, inv.capitalInvested, inv.ownershipPct, inv.allocationWeight, inv.status, inv.specialTerms]);
  }

  // 11. JURNAL UMUM
  sheets['JURNAL UMUM'].addRow(['Tanggal', 'Referensi', 'Deskripsi', 'Tipe', 'Status', 'Total Debit', 'Total Kredit']);
  for (const j of params.journals) {
    sheets['JURNAL UMUM'].addRow([j.date, j.reference, j.description, j.entryType, j.status, j.debitTotal, j.creditTotal]);
  }

  // 12. OPEX
  sheets['OPEX'].addRow(['Siklus', 'Periode', 'Kategori', 'Anggaran', 'Catatan']);
  for (const b of params.budgets) {
    sheets['OPEX'].addRow([b.cycle, b.period, b.category, b.budgetAmount, b.notes]);
  }

  // 13. CAPEX
  sheets['CAPEX'].addRow(['Aset', 'Kategori', 'Tgl Beli', 'Nilai Perolehan', 'Masa Manfaat (Bln)', 'Nilai Residu', 'Kondisi', 'Lokasi']);
  for (const a of params.assets) {
    sheets['CAPEX'].addRow([a.name, a.category, a.acquisitionDate, a.acquisitionCost, a.usefulLifeMonths, a.residualValue, a.condition, a.location]);
  }

  // 15. PROFIT SHARING
  sheets['PROFIT SHARING'].addRow(['Siklus', 'Periode', 'Pendapatan', 'Pengeluaran', 'Penyusutan', 'Zakat 2.5%', 'Laba Ditahan', 'Laba Dibagikan', 'Status']);
  for (const ps of params.profitSharing) {
    sheets['PROFIT SHARING'].addRow([ps.cycleName, `${ps.periodStart} s/d ${ps.periodEnd}`, ps.revenue, ps.expenses, ps.depreciation, ps.zakatAmount, ps.retainedEarningsAmount, ps.distributableProfit, ps.status]);
  }

  // 16. SIMULASI PROFIT
  sheets['SIMULASI PROFIT'].addRow(['Nama Skenario', 'Tipe', 'Baglog', 'Harga/kg', 'Proyeksi Omzet', 'Proyeksi Laba Bersih', 'BEP (kg)']);
  for (const sim of params.simulations) {
    sheets['SIMULASI PROFIT'].addRow([sim.name, sim.scenarioType, sim.baglogCount, sim.sellingPricePerKg, sim.projectedRevenue, sim.projectedNetProfit, sim.projectedBepKg]);
  }

  // 17. REKONSILIASI
  const journalDebitSum = params.journals.reduce((s, j) => s + Number(j.debitTotal || 0), 0);
  const journalCreditSum = params.journals.reduce((s, j) => s + Number(j.creditTotal || 0), 0);
  sheets['REKONSILIASI'].addRows([
    ['Pemeriksaan Rekonsiliasi', 'Nilai', 'Keterangan'],
    ['Total Jurnal Debit', journalDebitSum, 'Harus sama dengan Total Kredit'],
    ['Total Jurnal Kredit', journalCreditSum, journalDebitSum === journalCreditSum ? 'SEIMBANG' : 'SELISIH'],
    ['Piutang Penjualan', params.summary.receivables, 'Dari DATA PENJUALAN berstatus receivable'],
    ['Utang Upah', params.summary.payables, 'Dari ABSEN DAN UPAH berstatus pending'],
  ]);

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `FARMO_HUB_${params.tenant.tenantId}_${new Date().toISOString().slice(0, 10)}.xlsx`;
  a.click();
  URL.revokeObjectURL(url);
}

export async function parseImportWorkbookPreview(
  file: File,
  existingTxKeys: Set<string>,
  existingProdKeys: Set<string>
): Promise<WorkbookPreviewRow[]> {
  const buf = await file.arrayBuffer();
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);

  const preview: WorkbookPreviewRow[] = [];

  const txSheet = wb.getWorksheet('INPUT TRANSAKSI');
  if (txSheet) {
    txSheet.eachRow((row, rowNumber) => {
      if (rowNumber === 1) return;
      const date = String(row.getCell(1).value ?? '').trim().slice(0, 10);
      const rawType = String(row.getCell(2).value ?? '').toLowerCase().trim();
      const type = rawType === 'income' || rawType === 'pemasukan' ? 'income' : rawType === 'expense' || rawType === 'pengeluaran' ? 'expense' : '';
      const category = String(row.getCell(3).value ?? '').trim();
      const amount = Number(row.getCell(5).value ?? 0);
      const description = String(row.getCell(8).value ?? '').trim();

      if (!date && !category && !amount) return;
      const valid = Boolean(date && type && category && Number.isFinite(amount) && amount > 0);
      const dupKey = `${date}|${type}|${category}|${amount}`;
      const duplicate = existingTxKeys.has(dupKey);

      preview.push({
        sheet: 'INPUT TRANSAKSI',
        rowNumber,
        summary: `${date || '?'} · ${type || '?'} · ${category || '?'} · ${formatIdr(amount)}`,
        valid,
        duplicate,
        error: !valid ? 'Kolom wajib (Tanggal, Jenis, Kategori, Nominal > 0) tidak lengkap.' : duplicate ? 'Duplikat terdeteksi' : undefined,
        payload: valid && !duplicate
          ? {
              date,
              type,
              category,
              subcategory: String(row.getCell(4).value ?? 'Umum').trim(),
              amount,
              paymentMethod: String(row.getCell(6).value ?? 'Transfer').trim(),
              cashAccount: String(row.getCell(7).value ?? 'Kas Operasional').trim(),
              description: description || `Impor Excel baris ${rowNumber}`,
              invoiceRef: '',
              relatedParty: '',
              classification: 'actual',
              cycle: date.slice(0, 7),
              status: 'posted',
            }
          : undefined,
      });
    });
  }

  const prodSheet = wb.getWorksheet('MONITOR PRODUKSI');
  if (prodSheet) {
    prodSheet.eachRow((row, rowNumber) => {
      if (rowNumber === 1) return;
      const date = String(row.getCell(1).value ?? '').trim().slice(0, 10);
      const kumbung = String(row.getCell(2).value ?? '').trim();
      const harvestKg = Number(row.getCell(6).value ?? 0);
      if (!date && !kumbung && !harvestKg) return;

      const valid = Boolean(date && kumbung && Number.isFinite(harvestKg) && harvestKg > 0);
      const dupKey = `${date}|${kumbung}|${harvestKg}`;
      const duplicate = existingProdKeys.has(dupKey);

      preview.push({
        sheet: 'MONITOR PRODUKSI',
        rowNumber,
        summary: `${date || '?'} · ${kumbung || '?'} · ${formatKg(harvestKg)}`,
        valid,
        duplicate,
        error: !valid ? 'Tanggal, Kumbung, dan Panen (kg) > 0 wajib diisi.' : duplicate ? 'Duplikat terdeteksi' : undefined,
        payload: valid && !duplicate
          ? {
              date,
              kumbung,
              rack: String(row.getCell(3).value ?? 'Rak A').trim(),
              batchCode: String(row.getCell(4).value ?? 'BATCH-01').trim(),
              officer: String(row.getCell(5).value ?? 'Petugas').trim(),
              harvestKg,
              gradeAKg: Number(row.getCell(7).value ?? harvestKg * 0.7),
              gradeBKg: Number(row.getCell(8).value ?? harvestKg * 0.2),
              gradeCKg: Number(row.getCell(9).value ?? harvestKg * 0.1),
              damagedKg: Number(row.getCell(10).value ?? 0),
              unsellableKg: Number(row.getCell(11).value ?? 0),
              targetKg: Number(row.getCell(12).value ?? harvestKg),
              notes: `Impor Excel baris ${rowNumber}`,
            }
          : undefined,
      });
    });
  }

  return preview;
}

export async function exportTenantPdfReport(params: {
  tenant: Tenant;
  tenantLogoUrl?: string | null;
  reportTitle: string;
  summary: FinancialSummary;
  rows: Array<{ label: string; col1: string; col2: string; col3: string }>;
  columns: [string, string, string, string];
}) {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const tenantLogo = await loadLogoAsset(params.tenantLogoUrl);
  const platformSymbol = await loadLogoAsset(FARMO_BRAND.assets.symbolIcon);

  doc.setFillColor(12, 59, 46);
  doc.rect(0, 0, 210, 32, 'F');
  doc.setFillColor(187, 138, 82);
  doc.rect(0, 32, 210, 1.5, 'F');

  const logoToDraw = tenantLogo || platformSymbol;
  let textStartX = 14;
  if (logoToDraw) {
    doc.setFillColor(255, 255, 255);
    doc.roundedRect(14, 6, 20, 20, 3, 3, 'F');
    const ratio = logoToDraw.width / Math.max(1, logoToDraw.height);
    const boxSize = 17;
    const w = ratio >= 1 ? boxSize : boxSize * ratio;
    const h = ratio >= 1 ? boxSize / ratio : boxSize;
    doc.addImage(
      logoToDraw.dataUrl,
      logoToDraw.extension.toUpperCase(),
      14 + (20 - w) / 2,
      6 + (20 - h) / 2,
      w,
      h
    );
    textStartX = 39;
  }

  doc.setTextColor(255, 255, 255);
  doc.setFontSize(15);
  doc.text(params.tenant.name, textStartX, 14);
  doc.setFontSize(9.5);
  doc.text(`${params.reportTitle} · ID: ${params.tenant.tenantId}`, textStartX, 20);
  doc.setFontSize(8.5);
  doc.setTextColor(220, 236, 226);
  doc.text('Sistem: FARMO HUB — Integrated Mushroom Management System', textStartX, 26);

  doc.setTextColor(20, 30, 25);
  doc.setFontSize(9.5);
  doc.text(`Dicetak: ${new Date().toLocaleString('id-ID')}`, 14, 42);
  doc.text(
    `Omzet: ${formatIdr(params.summary.salesRevenue)}   |   OPEX: ${formatIdr(params.summary.totalOpex)}   |   Laba Bersih: ${formatIdr(params.summary.netProfit)}`,
    14,
    48
  );
  doc.text(
    `Total Panen: ${formatKg(params.summary.totalHarvestKg)}   |   Cost/KG: ${formatIdr(params.summary.costPerKg)}   |   BEP: ${formatKg(params.summary.bepKg)}`,
    14,
    54
  );

  autoTable(doc, {
    startY: 60,
    head: [params.columns],
    body: params.rows.map((r) => [r.label, r.col1, r.col2, r.col3]),
    headStyles: { fillColor: [12, 59, 46] },
    styles: { fontSize: 9 },
  });

  doc.save(`FARMO_HUB_${params.tenant.tenantId}_${params.reportTitle.replace(/\s+/g, '_')}.pdf`);
}

export async function exportInvoicePdf(
  tenant: Tenant,
  sale: SaleRecord,
  tenantLogoUrl?: string | null
) {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const tenantLogo = await loadLogoAsset(tenantLogoUrl);

  // Clean tenant-branded invoice header (NEVER forces FARMO HUB logo as tenant brand)
  doc.setFillColor(12, 59, 46);
  doc.rect(0, 0, 210, 3, 'F');

  let titleX = 14;
  if (tenantLogo) {
    doc.setDrawColor(226, 232, 227);
    doc.setFillColor(255, 255, 255);
    doc.roundedRect(14, 10, 22, 22, 2.5, 2.5, 'FD');
    const ratio = tenantLogo.width / Math.max(1, tenantLogo.height);
    const box = 18;
    const w = ratio >= 1 ? box : box * ratio;
    const h = ratio >= 1 ? box / ratio : box;
    doc.addImage(
      tenantLogo.dataUrl,
      tenantLogo.extension.toUpperCase(),
      14 + (22 - w) / 2,
      10 + (22 - h) / 2,
      w,
      h
    );
    titleX = 41;
  } else {
    doc.setFillColor(233, 241, 235);
    doc.roundedRect(14, 10, 18, 18, 2.5, 2.5, 'F');
    doc.setTextColor(12, 59, 46);
    doc.setFontSize(12);
    doc.text(getTenantInitials(tenant.name), 23, 21, { align: 'center' });
    titleX = 37;
  }

  doc.setTextColor(12, 59, 46);
  doc.setFontSize(16);
  doc.text(tenant.name, titleX, 17);
  doc.setTextColor(91, 109, 98);
  doc.setFontSize(9);
  doc.text(`${tenant.address || 'Indonesia'} · ${tenant.phone || tenant.email}`, titleX, 23);

  doc.setTextColor(12, 59, 46);
  doc.setFontSize(14);
  doc.text('INVOICE', 196, 17, { align: 'right' });
  doc.setFontSize(9.5);
  doc.setTextColor(91, 109, 98);
  doc.text(sale.invoiceNumber, 196, 23, { align: 'right' });

  doc.setDrawColor(187, 138, 82);
  doc.line(14, 36, 196, 36);

  doc.setTextColor(20, 30, 25);
  doc.setFontSize(10.5);
  doc.text(`Kepada: ${sale.customerName}`, 14, 46);
  doc.text(`Tanggal: ${sale.date}`, 14, 52);
  doc.text(`Status Pembayaran: ${sale.paymentStatus.toUpperCase()}`, 14, 58);

  autoTable(doc, {
    startY: 66,
    head: [['Produk', 'Qty (kg)', 'Harga Satuan', 'Diskon', 'Total']],
    body: [[
      sale.product,
      formatKg(sale.qtyKg),
      formatIdr(sale.unitPrice),
      formatIdr(sale.discount),
      formatIdr(sale.total),
    ]],
    headStyles: { fillColor: [12, 59, 46] },
    styles: { fontSize: 9.5 },
  });

  doc.setFontSize(8.5);
  doc.setTextColor(110, 125, 115);
  doc.text(`Dokumen resmi diterbitkan oleh ${tenant.name}`, 14, 282);

  doc.save(`INVOICE_${sale.invoiceNumber}.pdf`);
}

export async function exportInvoicePng(
  tenant: Tenant,
  sale: SaleRecord,
  tenantLogoUrl?: string | null
) {
  const width = 1240;
  const height = 1120;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Browser tidak mendukung ekspor PNG.');

  // Crisp paper background
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);

  // Top forest green bar + gold accent hairline
  ctx.fillStyle = '#0C3B2E';
  ctx.fillRect(0, 0, width, 16);
  ctx.fillStyle = '#BB8A52';
  ctx.fillRect(72, 230, width - 144, 3);

  // Tenant Logo or Monogram (strictly tenant branding, never forced FARMO HUB logo)
  const tenantLogo = await loadLogoAsset(tenantLogoUrl);
  let headerTextX = 72;
  if (tenantLogo) {
    ctx.strokeStyle = '#E2E8E3';
    ctx.lineWidth = 2;
    ctx.strokeRect(72, 64, 124, 124);
    const ratio = tenantLogo.width / Math.max(1, tenantLogo.height);
    const box = 108;
    const w = ratio >= 1 ? box : box * ratio;
    const h = ratio >= 1 ? box / ratio : box;
    const img = new Image();
    await new Promise<void>((resolve) => {
      img.onload = () => resolve();
      img.onerror = () => resolve();
      img.src = tenantLogo.dataUrl;
    });
    ctx.drawImage(img, 72 + (124 - w) / 2, 64 + (124 - h) / 2, w, h);
    headerTextX = 224;
  } else {
    ctx.fillStyle = '#E9F1EB';
    ctx.fillRect(72, 72, 108, 108);
    ctx.fillStyle = '#0C3B2E';
    ctx.font = '700 40px "Inter", "Geist", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(getTenantInitials(tenant.name), 126, 126);
    headerTextX = 208;
  }

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#0C3B2E';
  ctx.font = '700 36px "Inter", "Geist", system-ui, sans-serif';
  ctx.fillText(tenant.name, headerTextX, 114);

  ctx.fillStyle = '#5B6D62';
  ctx.font = '500 20px "Inter", "Geist", system-ui, sans-serif';
  ctx.fillText(tenant.address || 'Indonesia', headerTextX, 148);
  ctx.fillText(tenant.phone || tenant.email, headerTextX, 178);

  // Right-side INVOICE title
  ctx.textAlign = 'right';
  ctx.fillStyle = '#0C3B2E';
  ctx.font = '700 42px "Inter", "Geist", system-ui, sans-serif';
  ctx.fillText('INVOICE', width - 72, 116);
  ctx.fillStyle = '#5B6D62';
  ctx.font = '600 22px "Inter", "Geist", system-ui, sans-serif';
  ctx.fillText(sale.invoiceNumber, width - 72, 152);
  ctx.fillText(`Tanggal: ${sale.date}`, width - 72, 184);

  // Customer & Status metadata
  ctx.textAlign = 'left';
  ctx.fillStyle = '#5B6D62';
  ctx.font = '600 18px "Inter", "Geist", system-ui, sans-serif';
  ctx.fillText('DITAGIHKAN KEPADA', 72, 290);
  ctx.fillStyle = '#111C17';
  ctx.font = '700 28px "Inter", "Geist", system-ui, sans-serif';
  ctx.fillText(sale.customerName, 72, 330);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#5B6D62';
  ctx.font = '600 18px "Inter", "Geist", system-ui, sans-serif';
  ctx.fillText('STATUS PEMBAYARAN', width - 72, 290);
  ctx.fillStyle = sale.paymentStatus === 'paid' ? '#16794B' : '#BB8A52';
  ctx.font = '700 26px "Inter", "Geist", system-ui, sans-serif';
  ctx.fillText(sale.paymentStatus.toUpperCase(), width - 72, 330);

  // Line item table header
  ctx.textAlign = 'left';
  ctx.fillStyle = '#0C3B2E';
  ctx.fillRect(72, 410, width - 144, 62);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 20px "Inter", "Geist", system-ui, sans-serif';
  ctx.fillText('Produk', 96, 448);
  ctx.textAlign = 'right';
  ctx.fillText('Qty (kg)', 650, 448);
  ctx.fillText('Harga Satuan', 860, 448);
  ctx.fillText('Diskon', 1005, 448);
  ctx.fillText('Total', width - 96, 448);

  // Line item row
  ctx.fillStyle = '#F6F8F6';
  ctx.fillRect(72, 472, width - 144, 86);
  ctx.strokeStyle = '#E2E8E3';
  ctx.strokeRect(72, 472, width - 144, 86);

  ctx.textAlign = 'left';
  ctx.fillStyle = '#111C17';
  ctx.font = '600 22px "Inter", "Geist", system-ui, sans-serif';
  ctx.fillText(sale.product.slice(0, 36), 96, 523);

  ctx.textAlign = 'right';
  ctx.font = '500 21px "Inter", "Geist", system-ui, sans-serif';
  ctx.fillText(formatKg(sale.qtyKg), 650, 523);
  ctx.fillText(formatIdr(sale.unitPrice), 860, 523);
  ctx.fillText(formatIdr(sale.discount), 1005, 523);
  ctx.font = '700 22px "Inter", "Geist", system-ui, sans-serif';
  ctx.fillText(formatIdr(sale.total), width - 96, 523);

  // Total summary card
  ctx.fillStyle = '#0C3B2E';
  ctx.fillRect(width - 520, 620, 448, 130);
  ctx.textAlign = 'left';
  ctx.fillStyle = '#CDE0D3';
  ctx.font = '600 18px "Inter", "Geist", system-ui, sans-serif';
  ctx.fillText('TOTAL TAGIHAN', width - 488, 665);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 38px "Inter", "Geist", system-ui, sans-serif';
  ctx.fillText(formatIdr(sale.total), width - 488, 720);

  // Footer
  ctx.fillStyle = '#E2E8E3';
  ctx.fillRect(72, 1010, width - 144, 2);
  ctx.fillStyle = '#5B6D62';
  ctx.font = '500 18px "Inter", "Geist", system-ui, sans-serif';
  ctx.fillText(`Dokumen resmi diterbitkan oleh ${tenant.name}`, 72, 1054);
  ctx.textAlign = 'right';
  ctx.fillText(`Kanal: ${sale.channel}`, width - 72, 1054);

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('Gagal membuat gambar PNG invoice.');
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `INVOICE_${sale.invoiceNumber}.png`;
  a.click();
  URL.revokeObjectURL(url);
}
