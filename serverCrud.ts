import express, { NextFunction, Request, Response } from 'express';
import crypto from 'crypto';
import { DecodedIdToken } from 'firebase-admin/auth';
import {
  commitFirestoreWrites,
  fetchFirestoreCollection,
  fetchFirestoreDoc,
  FirestoreWrite,
  isTenantOperationalDoc,
  toFields,
} from './serverFirestoreRest.js';
import { sendErrorResponse } from './serverErrorHandler.js';

export interface CrudRouterDeps {
  projectId: string;
  firestoreBase: string;
  validIdRegex: RegExp;
  requireAuth: (req: CrudAuthedRequest, res: Response, next: NextFunction) => Promise<void> | void;
}

export interface CrudAuthedRequest extends Request {
  requestId?: string;
  authUser?: DecodedIdToken;
  idToken?: string;
}

export type CrudCollection =
  | 'production_records'
  | 'baglog_batches'
  | 'climate_records'
  | 'employees'
  | 'attendance_payroll'
  | 'customers'
  | 'sales'
  | 'suppliers'
  | 'inventory_items'
  | 'inventory_movements'
  | 'purchase_orders'
  | 'assets'
  | 'opex_budgets'
  | 'journal_entries'
  | 'transactions'
  | 'financial_periods'
  | 'investors'
  | 'profit_sharing'
  | 'simulations'
  | 'tasks'
  | 'documents'
  | 'master_items';

const ALLOWED_COLLECTIONS = new Set<CrudCollection>([
  'production_records',
  'baglog_batches',
  'climate_records',
  'employees',
  'attendance_payroll',
  'customers',
  'sales',
  'suppliers',
  'inventory_items',
  'inventory_movements',
  'purchase_orders',
  'assets',
  'opex_budgets',
  'journal_entries',
  'transactions',
  'financial_periods',
  'investors',
  'profit_sharing',
  'simulations',
  'tasks',
  'documents',
  'master_items',
]);

// Short-lived in-memory idempotency cache to prevent duplicate submits on rapid retries
const idempotencyCache = new Map<string, { expiresAt: number; payload: Record<string, unknown> }>();

function getIdempotencyCached(key: string): Record<string, unknown> | null {
  const entry = idempotencyCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    idempotencyCache.delete(key);
    return null;
  }
  return entry.payload;
}

function setIdempotencyCached(key: string, payload: Record<string, unknown>) {
  if (idempotencyCache.size > 500) {
    const now = Date.now();
    for (const [k, v] of idempotencyCache.entries()) {
      if (now > v.expiresAt) idempotencyCache.delete(k);
    }
  }
  idempotencyCache.set(key, { expiresAt: Date.now() + 60_000, payload });
}

function dbDocPath(deps: CrudRouterDeps, tenantId: string, subCol: string, docId: string) {
  const dbId = deps.firestoreBase.split('/databases/')[1].split('/documents')[0];
  return `projects/${deps.projectId}/databases/${dbId}/documents/tenants/${tenantId}/${subCol}/${docId}`;
}

function allowedRolesForAction(collectionName: CrudCollection, action: 'create' | 'update' | 'delete'): string[] {
  if (collectionName === 'investors' || collectionName === 'profit_sharing') {
    if (action === 'delete') return ['tenant_super_admin'];
    return ['tenant_super_admin', 'admin', 'finance'];
  }
  if (collectionName === 'financial_periods' || collectionName === 'journal_entries' || collectionName === 'opex_budgets') {
    if (action === 'delete') return ['tenant_super_admin', 'admin'];
    return ['tenant_super_admin', 'admin', 'finance'];
  }
  if (action === 'delete') return ['tenant_super_admin', 'admin'];
  if (action === 'update') return ['tenant_super_admin', 'admin', 'finance', 'pengelola'];
  return ['tenant_super_admin', 'admin', 'finance', 'pengelola', 'anggota'];
}

function str(val: unknown, maxLen = 500): string {
  return String(val ?? '').trim().slice(0, maxLen);
}

function num(val: unknown, fallback = 0): number {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function isIsoDate(s: string): boolean {
  return /^\d{4}-\d{2}-\d{2}/.test(s);
}

function summarizeDoc(col: CrudCollection, d: Record<string, unknown>): string {
  const label =
    d.title ||
    d.name ||
    d.invoiceNumber ||
    d.poNumber ||
    d.txNumber ||
    d.reference ||
    d.batchCode ||
    d.category ||
    d.kumbung ||
    d.location ||
    d.employeeName ||
    d.product ||
    d.id ||
    col;
  return String(label).slice(0, 220);
}

function validateAndNormalizePayload(
  col: CrudCollection,
  raw: Record<string, unknown>,
  existing: Record<string, unknown> | null,
): { ok: true; data: Record<string, unknown> } | { ok: false; error: string } {
  const clean: Record<string, unknown> = { ...raw };
  delete clean.id;
  delete clean.tenantId;
  delete clean.createdBy;
  delete clean.createdAt;
  delete clean.updatedAt;

  switch (col) {
    case 'production_records': {
      const date = str(clean.date, 20);
      const kumbung = str(clean.kumbung, 100);
      const harvestKg = num(clean.harvestKg, -1);
      if (!isIsoDate(date)) return { ok: false, error: 'Tanggal panen wajib berformat YYYY-MM-DD.' };
      if (!kumbung) return { ok: false, error: 'Lokasi kumbung wajib diisi.' };
      if (harvestKg < 0) return { ok: false, error: 'Total hasil panen (kg) tidak boleh negatif.' };
      return {
        ok: true,
        data: {
          ...clean,
          date,
          kumbung,
          batchCode: str(clean.batchCode, 60) || 'UMUM',
          harvestKg,
          gradeAKg: Math.max(0, num(clean.gradeAKg)),
          gradeBKg: Math.max(0, num(clean.gradeBKg)),
          gradeCKg: Math.max(0, num(clean.gradeCKg)),
          damagedKg: Math.max(0, num(clean.damagedKg)),
          unsellableKg: Math.max(0, num(clean.unsellableKg)),
          targetKg: Math.max(0, num(clean.targetKg)),
          officer: str(clean.officer, 120),
          notes: str(clean.notes, 500),
        },
      };
    }

    case 'baglog_batches': {
      const batchCode = str(clean.batchCode, 60).toUpperCase();
      const kumbungLocation = str(clean.kumbungLocation, 100);
      const quantity = Math.round(num(clean.quantity, -1));
      if (!batchCode) return { ok: false, error: 'Kode batch baglog wajib diisi.' };
      if (!kumbungLocation) return { ok: false, error: 'Lokasi kumbung wajib diisi.' };
      if (quantity <= 0) return { ok: false, error: 'Jumlah baglog harus lebih dari 0.' };
      return {
        ok: true,
        data: {
          ...clean,
          batchCode,
          kumbungLocation,
          supplier: str(clean.supplier, 120),
          purchaseDate: str(clean.purchaseDate, 20) || new Date().toISOString().slice(0, 10),
          quantity,
          failedCount: Math.max(0, Math.round(num(clean.failedCount))),
          culledCount: Math.max(0, Math.round(num(clean.culledCount))),
          totalCost: Math.max(0, num(clean.totalCost)),
          estimatedYieldKg: Math.max(0, num(clean.estimatedYieldKg)),
          status: str(clean.status, 30) || 'productive',
        },
      };
    }

    case 'climate_records': {
      const location = str(clean.location, 100);
      const tempC = num(clean.tempC, NaN);
      const humidityRh = num(clean.humidityRh, NaN);
      if (!location) return { ok: false, error: 'Lokasi kumbung wajib diisi.' };
      if (!Number.isFinite(tempC) || tempC < -10 || tempC > 70) return { ok: false, error: 'Suhu (°C) harus antara -10 hingga 70.' };
      if (!Number.isFinite(humidityRh) || humidityRh < 0 || humidityRh > 100) return { ok: false, error: 'Kelembapan (% RH) harus antara 0 hingga 100.' };
      const status =
        clean.status && ['optimal', 'warning', 'critical'].includes(String(clean.status))
          ? String(clean.status)
          : tempC >= 22 && tempC <= 28 && humidityRh >= 80 && humidityRh <= 90
            ? 'optimal'
            : tempC < 19 || tempC > 32 || humidityRh < 70 || humidityRh > 96
              ? 'critical'
              : 'warning';
      return {
        ok: true,
        data: {
          ...clean,
          recordedAt: str(clean.recordedAt, 40) || new Date().toISOString().slice(0, 16),
          location,
          tempC,
          humidityRh,
          targetTempMin: num(clean.targetTempMin, 22),
          targetTempMax: num(clean.targetTempMax, 28),
          targetRhMin: num(clean.targetRhMin, 80),
          targetRhMax: num(clean.targetRhMax, 90),
          status,
          source: str(clean.source, 20) || 'manual',
        },
      };
    }

    case 'attendance_payroll': {
      const date = str(clean.date, 20);
      const employeeName = str(clean.employeeName, 120);
      if (!isIsoDate(date)) return { ok: false, error: 'Tanggal absensi/upah wajib berformat YYYY-MM-DD.' };
      if (!employeeName) return { ok: false, error: 'Nama pekerja wajib diisi.' };
      const baseWage = Math.max(0, num(clean.baseWage ?? clean.basePay));
      const kgIncentive = Math.max(0, num(clean.kgIncentive));
      const overtime = Math.max(0, num(clean.overtime));
      const bonus = Math.max(0, num(clean.bonus));
      const deductions = Math.max(0, num(clean.deductions ?? clean.deduction));
      const harvestKg = Math.max(0, num(clean.harvestKg));
      const hoursWorked = Math.max(0, num(clean.hoursWorked, 8));
      const netPay =
        clean.netPay !== undefined
          ? Math.max(0, num(clean.netPay))
          : Math.max(0, baseWage + kgIncentive + overtime + bonus - deductions);
      return {
        ok: true,
        data: {
          ...clean,
          date,
          employeeId: str(clean.employeeId, 120),
          employeeName,
          hoursWorked,
          harvestKg,
          baseWage,
          kgIncentive,
          overtime,
          deductions,
          bonus,
          netPay,
          status: str(clean.status, 20) || 'pending',
          notes: str(clean.notes, 400),
        },
      };
    }

    case 'sales': {
      const date = str(clean.date, 20);
      const customerName = str(clean.customerName, 150);
      const product = str(clean.product, 150);
      const qtyKg = num(clean.qtyKg, 0);
      const unitPrice = num(clean.unitPrice ?? clean.pricePerKg, -1);
      const discount = Math.max(0, num(clean.discount, 0));
      if (!isIsoDate(date)) return { ok: false, error: 'Tanggal penjualan wajib berformat YYYY-MM-DD.' };
      if (!customerName) return { ok: false, error: 'Nama pelanggan wajib diisi.' };
      if (!product) return { ok: false, error: 'Produk wajib diisi.' };
      if (qtyKg <= 0) return { ok: false, error: 'Jumlah (kg) harus lebih dari 0.' };
      if (unitPrice < 0) return { ok: false, error: 'Harga/kg tidak boleh negatif.' };
      const channel = str(clean.channel, 30) || 'tiramo_revenue';
      const total = channel === 'free_non_revenue' ? 0 : Math.max(0, Math.round(qtyKg * unitPrice - discount));
      return {
        ok: true,
        data: {
          ...clean,
          invoiceNumber: str(clean.invoiceNumber, 60) || `INV-${Date.now().toString().slice(-6)}`,
          date,
          customerId: str(clean.customerId, 120),
          customerName,
          product,
          qtyKg,
          unitPrice,
          discount,
          total,
          channel,
          paymentStatus: str(clean.paymentStatus, 30) || 'paid',
          paymentMethod: str(clean.paymentMethod, 60) || 'Tunai',
          notes: str(clean.notes, 500),
        },
      };
    }

    case 'customers': {
      const name = str(clean.name, 150);
      if (!name) return { ok: false, error: 'Nama pelanggan wajib diisi.' };
      return {
        ok: true,
        data: {
          ...clean,
          customerCode: str(clean.customerCode, 40) || `CST-${Date.now().toString().slice(-4)}`,
          name,
          segment: str(clean.segment, 40) || 'active',
          phone: str(clean.phone, 40),
          address: str(clean.address, 300),
          notes: str(clean.notes, 400),
          active: clean.active !== undefined ? Boolean(clean.active) : true,
        },
      };
    }

    case 'inventory_items': {
      const name = str(clean.name, 150);
      if (!name) return { ok: false, error: 'Nama barang gudang wajib diisi.' };
      const minStock = Math.max(0, num(clean.minStock));
      return {
        ok: true,
        data: {
          ...clean,
          sku: str(clean.sku, 60) || `SKU-${Date.now().toString().slice(-5)}`,
          name,
          category: str(clean.category, 60) || 'raw_material',
          unit: str(clean.unit, 30) || 'pcs',
          currentStock: Math.max(0, num(clean.currentStock)),
          minStock,
          maxStock: Math.max(minStock, num(clean.maxStock, Math.max(minStock * 5, 100))),
          unitCost: Math.max(0, num(clean.unitCost)),
          active: clean.active !== undefined ? Boolean(clean.active) : true,
        },
      };
    }

    case 'inventory_movements': {
      const date = str(clean.date, 20) || new Date().toISOString().slice(0, 10);
      const itemName = str(clean.itemName, 150);
      const quantity = num(clean.quantity ?? clean.qty, 0);
      if (!isIsoDate(date)) return { ok: false, error: 'Tanggal mutasi stok wajib berformat YYYY-MM-DD.' };
      if (!itemName) return { ok: false, error: 'Barang gudang wajib dipilih.' };
      if (quantity <= 0) return { ok: false, error: 'Jumlah mutasi stok harus lebih dari 0.' };
      return {
        ok: true,
        data: {
          ...clean,
          date,
          itemId: str(clean.itemId, 120),
          itemName,
          movementType: str(clean.movementType, 30) || 'in',
          quantity,
          unitCost: Math.max(0, num(clean.unitCost)),
          reference: str(clean.reference, 100) || 'Manual',
          notes: str(clean.notes, 400),
        },
      };
    }

    case 'purchase_orders': {
      const date = str(clean.date, 20) || new Date().toISOString().slice(0, 10);
      const supplierName = str(clean.supplierName, 150);
      const itemSummary = str(clean.itemSummary, 300);
      const totalAmount = num(clean.totalAmount, -1);
      if (!isIsoDate(date)) return { ok: false, error: 'Tanggal PO wajib berformat YYYY-MM-DD.' };
      if (!supplierName) return { ok: false, error: 'Nama supplier/vendor wajib diisi.' };
      if (!itemSummary) return { ok: false, error: 'Rincian barang/jasa wajib diisi.' };
      if (totalAmount < 0) return { ok: false, error: 'Total nilai PO tidak boleh negatif.' };
      const docType = str(clean.docType, 10) || 'pr';
      return {
        ok: true,
        data: {
          ...clean,
          poNumber: str(clean.poNumber, 60) || `${docType.toUpperCase()}-${Date.now().toString().slice(-6)}`,
          docType,
          date,
          supplierId: str(clean.supplierId, 120),
          supplierName,
          itemSummary,
          totalAmount,
          status: str(clean.status, 30) || 'pending',
          expectedDate: str(clean.expectedDate, 20) || date,
        },
      };
    }

    case 'tasks': {
      const title = str(clean.title, 200);
      if (!title) return { ok: false, error: 'Judul tugas wajib diisi.' };
      return {
        ok: true,
        data: {
          ...clean,
          title,
          assignee: str(clean.assignee, 120) || 'Tim Lapangan',
          deadline: str(clean.deadline ?? clean.dueDate, 20) || new Date().toISOString().slice(0, 10),
          priority: str(clean.priority, 20) || 'medium',
          status: str(clean.status, 20) || 'todo',
          notes: str(clean.notes, 500),
          approvedBy: str(clean.approvedBy, 150),
        },
      };
    }

    case 'documents': {
      const title = str(clean.title, 200);
      const driveUrl = str(clean.driveUrl ?? clean.fileUrl, 500);
      if (!title) return { ok: false, error: 'Judul dokumen wajib diisi.' };
      if (!driveUrl || (!driveUrl.startsWith('https://') && !driveUrl.startsWith('http://'))) {
        return { ok: false, error: 'Tautan dokumen wajib menggunakan URL http:// atau https://.' };
      }
      return {
        ok: true,
        data: {
          ...clean,
          title,
          category: str(clean.category, 60) || 'invoice',
          driveUrl,
          mimeType: str(clean.mimeType, 100) || 'application/link',
          sizeLabel: str(clean.sizeLabel, 80) || 'Google Drive Link',
          uploadedBy: str(clean.uploadedBy, 150),
        },
      };
    }

    case 'assets': {
      const name = str(clean.name, 150);
      const acquisitionCost = num(clean.acquisitionCost, -1);
      const usefulLifeMonths = Math.round(num(clean.usefulLifeMonths, 0));
      if (!name) return { ok: false, error: 'Nama aset CAPEX wajib diisi.' };
      if (acquisitionCost < 0) return { ok: false, error: 'Nilai perolehan aset tidak boleh negatif.' };
      if (usefulLifeMonths <= 0) return { ok: false, error: 'Umur ekonomis (bulan) harus lebih dari 0.' };
      return {
        ok: true,
        data: {
          ...clean,
          name,
          category: str(clean.category, 80) || 'Infrastruktur Kumbung',
          acquisitionDate: str(clean.acquisitionDate, 20) || new Date().toISOString().slice(0, 10),
          acquisitionCost,
          usefulLifeMonths,
          residualValue: Math.max(0, num(clean.residualValue)),
          location: str(clean.location, 100) || 'Farm Utama',
          status: str(clean.status, 30) || 'active',
        },
      };
    }

    case 'opex_budgets': {
      const cycle = str(clean.cycle ?? clean.periodMonth ?? clean.period, 40);
      const category = str(clean.category, 100);
      const budgetAmount = num(clean.budgetAmount, -1);
      if (!cycle) return { ok: false, error: 'Siklus atau periode bulan (mis. YYYY-MM) wajib diisi.' };
      if (!category) return { ok: false, error: 'Kategori OPEX wajib diisi.' };
      if (budgetAmount < 0) return { ok: false, error: 'Nominal anggaran OPEX tidak boleh negatif.' };
      return {
        ok: true,
        data: {
          ...clean,
          cycle,
          period: str(clean.period ?? cycle, 40),
          category,
          budgetAmount,
          notes: str(clean.notes, 400),
        },
      };
    }

    case 'journal_entries': {
      if (existing && existing.entryType === 'auto' && existing.status === 'posted') {
        return {
          ok: false,
          error: 'Jurnal otomatis yang sudah posted tidak dapat diubah langsung. Lakukan reversal dari Daftar Transaksi.',
        };
      }
      const date = str(clean.date, 20);
      const description = str(clean.description, 300);
      if (!isIsoDate(date)) return { ok: false, error: 'Tanggal jurnal wajib berformat YYYY-MM-DD.' };
      if (!description) return { ok: false, error: 'Deskripsi jurnal wajib diisi.' };
      const lines = Array.isArray(clean.lines) ? clean.lines : [];
      if (lines.length < 2) return { ok: false, error: 'Jurnal wajib memiliki minimal 2 baris (Debit & Kredit).' };
      let debitTotal = 0;
      let creditTotal = 0;
      const normalizedLines = lines.map((rawLine) => {
        const l = rawLine as Record<string, unknown>;
        const d = Math.max(0, num(l.debit));
        const c = Math.max(0, num(l.credit));
        debitTotal += d;
        creditTotal += c;
        return {
          accountCode: str(l.accountCode, 20),
          accountName: str(l.accountName, 120),
          debit: d,
          credit: c,
        };
      });
      if (debitTotal <= 0 || Math.abs(debitTotal - creditTotal) > 0.01) {
        return { ok: false, error: 'Total Debit dan Kredit jurnal harus sama (seimbang) dan lebih dari 0.' };
      }
      return {
        ok: true,
        data: {
          ...clean,
          date,
          reference: str(clean.reference, 80) || `JRN-${Date.now().toString().slice(-6)}`,
          description,
          entryType: str(clean.entryType, 20) || 'general',
          status: str(clean.status, 20) || 'posted',
          debitTotal,
          creditTotal,
          lines: normalizedLines,
        },
      };
    }

    case 'financial_periods': {
      const periodName = str(clean.periodName ?? clean.label, 80);
      const startDate = str(clean.startDate, 20);
      const endDate = str(clean.endDate, 20);
      if (!periodName) return { ok: false, error: 'Nama periode wajib diisi.' };
      if (!isIsoDate(startDate) || !isIsoDate(endDate)) return { ok: false, error: 'Tanggal mulai & selesai wajib valid.' };
      if (endDate < startDate) return { ok: false, error: 'Tanggal selesai tidak boleh lebih awal dari tanggal mulai.' };
      return {
        ok: true,
        data: {
          ...clean,
          periodName,
          startDate,
          endDate,
          status: str(clean.status, 20) || 'locked',
          lockedBy: str(clean.lockedBy ?? clean.closedBy, 120),
        },
      };
    }

    case 'investors': {
      const name = str(clean.name, 150);
      const ownershipPct = num(clean.ownershipPct, -1);
      const allocationWeight = num(clean.allocationWeight, -1);
      if (!name) return { ok: false, error: 'Nama investor wajib diisi.' };
      if (ownershipPct < 0 || ownershipPct > 100) return { ok: false, error: 'Persentase kepemilikan harus antara 0–100%.' };
      if (allocationWeight < 0) return { ok: false, error: 'Bobot alokasi tidak boleh negatif.' };
      return {
        ok: true,
        data: {
          ...clean,
          name,
          email: str(clean.email, 200),
          capitalInvested: Math.max(0, num(clean.capitalInvested)),
          ownershipPct,
          allocationWeight: allocationWeight || 1,
          specialTerms: str(clean.specialTerms, 400),
          status: str(clean.status, 20) || 'active',
        },
      };
    }

    case 'profit_sharing': {
      const cycleName = str(clean.cycleName ?? clean.periodLabel, 80);
      if (!cycleName) return { ok: false, error: 'Nama siklus bagi hasil wajib diisi.' };
      const allocations = Array.isArray(clean.allocations)
        ? clean.allocations
        : Array.isArray(clean.distributions)
          ? clean.distributions
          : [];
      return {
        ok: true,
        data: {
          ...clean,
          cycleName,
          periodStart: str(clean.periodStart ?? clean.startDate, 20) || new Date().toISOString().slice(0, 10),
          periodEnd: str(clean.periodEnd ?? clean.endDate, 20) || new Date().toISOString().slice(0, 10),
          revenue: Math.max(0, num(clean.revenue)),
          expenses: Math.max(0, num(clean.expenses)),
          grossProfit: num(clean.grossProfit),
          depreciation: Math.max(0, num(clean.depreciation)),
          capexRecovery: Math.max(0, num(clean.capexRecovery)),
          obligations: Math.max(0, num(clean.obligations)),
          netBeforeZakat: num(clean.netBeforeZakat ?? clean.netProfitBasis),
          zakatEnabled: Boolean(clean.zakatEnabled),
          zakatAmount: Math.max(0, num(clean.zakatAmount)),
          retainedEarningsPct: Math.max(0, Math.min(100, num(clean.retainedEarningsPct))),
          retainedEarningsAmount: Math.max(0, num(clean.retainedEarningsAmount)),
          distributableProfit: Math.max(0, num(clean.distributableProfit)),
          allocations,
          status: str(clean.status, 20) || 'pending_approval',
          approvedBy: str(clean.approvedBy, 150),
        },
      };
    }

    case 'simulations': {
      const name = str(clean.name ?? clean.title, 160);
      if (!name) return { ok: false, error: 'Nama skenario simulasi wajib diisi.' };
      return {
        ok: true,
        data: {
          ...clean,
          name,
          scenarioType: str(clean.scenarioType, 30) || 'custom',
          baglogCount: Math.max(1, Math.round(num(clean.baglogCount, 1))),
          productivityKgPerBaglog: Math.max(0.01, num(clean.productivityKgPerBaglog ?? clean.yieldPerBaglogKg, 0.4)),
          sellingPricePerKg: Math.max(0, num(clean.sellingPricePerKg)),
          opexMonthly: Math.max(0, num(clean.opexMonthly)),
          capexAllocation: Math.max(0, num(clean.capexAllocation ?? clean.capexInitial)),
          laborCostMonthly: Math.max(0, num(clean.laborCostMonthly)),
          retainedPct: Math.max(0, Math.min(100, num(clean.retainedPct, 20))),
          projectedRevenue: Math.max(0, num(clean.projectedRevenue)),
          projectedNetProfit: num(clean.projectedNetProfit),
          projectedCostPerKg: Math.max(0, num(clean.projectedCostPerKg)),
          projectedBepKg: Math.max(0, num(clean.projectedBepKg)),
          projectedRoiPct: num(clean.projectedRoiPct),
        },
      };
    }

    case 'transactions': {
      if (existing && existing.status === 'posted' && existing.transactionKind) {
        // Allow updating non-accounting descriptive notes / payment settlement fields safely, block amount tampering
        if (clean.amount !== undefined && Math.abs(num(clean.amount) - num(existing.amount)) > 0.01) {
          return {
            ok: false,
            error: 'Nominal transaksi yang sudah posted tidak dapat diubah langsung. Gunakan fitur Reversal.',
          };
        }
      }
      return {
        ok: true,
        data: {
          ...clean,
          date: str(clean.date, 20) || new Date().toISOString().slice(0, 10),
          category: str(clean.category, 100) || 'Lainnya',
          description: str(clean.description, 400),
          amount: Math.max(0, num(clean.amount)),
        },
      };
    }

    case 'employees': {
      const name = str(clean.name, 150);
      if (!name) return { ok: false, error: 'Nama pekerja/karyawan wajib diisi.' };
      return {
        ok: true,
        data: {
          ...clean,
          name,
          roleTitle: str(clean.roleTitle, 100) || 'Pekerja Lapangan',
          phone: str(clean.phone, 40),
          wageScheme: str(clean.wageScheme, 30) || 'daily',
          baseRate: Math.max(0, num(clean.baseRate)),
          kgBonusRate: Math.max(0, num(clean.kgBonusRate)),
          active: clean.active !== undefined ? Boolean(clean.active) : true,
        },
      };
    }

    case 'suppliers': {
      const name = str(clean.name, 150);
      if (!name) return { ok: false, error: 'Nama supplier/vendor wajib diisi.' };
      return {
        ok: true,
        data: {
          ...clean,
          name,
          category: str(clean.category, 80) || 'Bahan Baku',
          phone: str(clean.phone, 40),
          address: str(clean.address, 300),
          notes: str(clean.notes, 400),
          active: clean.active !== undefined ? Boolean(clean.active) : true,
        },
      };
    }

    default:
      return { ok: true, data: clean };
  }
}

async function checkDependenciesBeforeDelete(
  deps: CrudRouterDeps,
  tenantId: string,
  idToken: string,
  col: CrudCollection,
  docId: string,
  existing: Record<string, unknown>,
): Promise<{ blocked: boolean; reason?: string; canSoftDeactivate?: boolean }> {
  if (col === 'transactions') {
    if (existing.status === 'posted') {
      return {
        blocked: true,
        canSoftDeactivate: false,
        reason:
          'Transaksi berstatus Posted tidak boleh dihapus permanen demi integritas pembukuan. Gunakan tombol Reversal (Jurnal Balik).',
      };
    }
    return { blocked: false };
  }

  if (col === 'journal_entries') {
    if (existing.entryType === 'auto' && existing.status === 'posted') {
      return {
        blocked: true,
        canSoftDeactivate: false,
        reason:
          'Jurnal otomatis dari transaksi tidak dapat dihapus langsung. Lakukan Reversal pada Daftar Transaksi.',
      };
    }
    return { blocked: false };
  }

  if (col === 'financial_periods') {
    if (existing.status === 'closed' || existing.status === 'locked') {
      return {
        blocked: true,
        canSoftDeactivate: false,
        reason: 'Periode akuntansi yang sudah dikunci (Locked/Closed) tidak dapat dihapus.',
      };
    }
    return { blocked: false };
  }

  if (col === 'profit_sharing') {
    if (existing.status === 'approved' || existing.status === 'distributed') {
      return {
        blocked: true,
        canSoftDeactivate: false,
        reason: 'Siklus bagi hasil yang sudah disetujui/dibagikan tidak boleh dihapus demi jejak audit investor.',
      };
    }
    return { blocked: false };
  }

  if (col === 'baglog_batches') {
    const code = String(existing.batchCode || '').trim();
    if (code) {
      const prods = await fetchFirestoreCollection(deps.firestoreBase, `tenants/${tenantId}/production_records`, idToken, 200);
      const count = prods.filter((p) => String(p.batchCode || '').trim() === code).length;
      if (count > 0) {
        return {
          blocked: true,
          canSoftDeactivate: true,
          reason: `Batch ${code} masih memiliki ${count} catatan panen terkait. Nonaktifkan status batch sebagai gantinya.`,
        };
      }
    }
  }

  if (col === 'employees') {
    const empName = String(existing.name || '').trim().toLowerCase();
    const pays = await fetchFirestoreCollection(deps.firestoreBase, `tenants/${tenantId}/attendance_payroll`, idToken, 200);
    const count = pays.filter(
      (p) => p.employeeId === docId || (empName && String(p.employeeName || '').trim().toLowerCase() === empName),
    ).length;
    if (count > 0) {
      return {
        blocked: true,
        canSoftDeactivate: true,
        reason: `Pekerja ini memiliki ${count} catatan absensi/upah. Nonaktifkan pekerja alih-alih menghapus historinya.`,
      };
    }
  }

  if (col === 'customers') {
    const custName = String(existing.name || '').trim().toLowerCase();
    const sales = await fetchFirestoreCollection(deps.firestoreBase, `tenants/${tenantId}/sales`, idToken, 200);
    const count = sales.filter(
      (s) => s.customerId === docId || (custName && String(s.customerName || '').trim().toLowerCase() === custName),
    ).length;
    if (count > 0) {
      return {
        blocked: true,
        canSoftDeactivate: true,
        reason: `Pelanggan ini masih terhubung dengan ${count} faktur penjualan. Nonaktifkan pelanggan agar histori faktur tetap utuh.`,
      };
    }
  }

  if (col === 'suppliers') {
    const supName = String(existing.name || '').trim().toLowerCase();
    const pos = await fetchFirestoreCollection(deps.firestoreBase, `tenants/${tenantId}/purchase_orders`, idToken, 200);
    const count = pos.filter(
      (p) => p.supplierId === docId || (supName && String(p.supplierName || '').trim().toLowerCase() === supName),
    ).length;
    if (count > 0) {
      return {
        blocked: true,
        canSoftDeactivate: true,
        reason: `Supplier masih terhubung dengan ${count} Purchase Order. Nonaktifkan supplier sebagai gantinya.`,
      };
    }
  }

  if (col === 'inventory_items') {
    const itemName = String(existing.name || '').trim().toLowerCase();
    const movs = await fetchFirestoreCollection(deps.firestoreBase, `tenants/${tenantId}/inventory_movements`, idToken, 200);
    const count = movs.filter(
      (m) => m.itemId === docId || (itemName && String(m.itemName || '').trim().toLowerCase() === itemName),
    ).length;
    if (count > 0) {
      return {
        blocked: true,
        canSoftDeactivate: true,
        reason: `Barang ini memiliki ${count} riwayat mutasi stok. Nonaktifkan barang agar histori stok tetap terjaga.`,
      };
    }
  }

  if (col === 'investors') {
    const cycles = await fetchFirestoreCollection(deps.firestoreBase, `tenants/${tenantId}/profit_sharing`, idToken, 200);
    const count = cycles.filter((c) => {
      const list = Array.isArray(c.allocations)
        ? c.allocations
        : Array.isArray(c.distributions)
          ? c.distributions
          : [];
      return list.some((d) => (d as Record<string, unknown>).investorId === docId);
    }).length;
    if (count > 0) {
      return {
        blocked: true,
        canSoftDeactivate: true,
        reason: `Investor sudah tercatat pada ${count} siklus bagi hasil. Nonaktifkan status investor agar laporan historis tetap valid.`,
      };
    }
  }

  return { blocked: false };
}

export function createCrudRouter(deps: CrudRouterDeps) {
  const router = express.Router();

  async function verifyTenantMember(
    req: CrudAuthedRequest,
    res: Response,
    tenantId: string | undefined,
    allowedRoles: string[],
  ) {
    if (!tenantId || !deps.validIdRegex.test(tenantId)) {
      res.status(400).json({ error: 'tenantId tidak valid.' });
      return null;
    }
    const uid = req.authUser!.uid;
    const idToken = req.idToken!;
    const membership = await fetchFirestoreDoc(deps.firestoreBase, `tenant_memberships/${tenantId}_${uid}`, idToken);
    if (!membership || membership.status !== 'active' || membership.tenantId !== tenantId) {
      res.status(403).json({ error: 'Akses ditolak: Anda bukan anggota aktif tenant ini.' });
      return null;
    }
    const tenant = await fetchFirestoreDoc(deps.firestoreBase, `tenants/${tenantId}`, idToken);
    if (!isTenantOperationalDoc(tenant)) {
      res.status(403).json({
        code: 'TENANT_INACTIVE',
        error: 'Akses ditolak: Tenant sedang nonaktif, ditangguhkan, atau telah dihapus.',
      });
      return null;
    }
    const role = String(membership.role || '');
    if (!allowedRoles.includes(role)) {
      res.status(403).json({ error: `Role "${role}" tidak memiliki izin untuk aksi ini.` });
      return null;
    }
    return {
      uid,
      email: req.authUser!.email || String(membership.email || ''),
      role,
      idToken,
      tenantId,
    };
  }

  // POST /api/crud/save — Create or Edit with validation, idempotency, RBAC, and atomic audit log
  router.post('/save', deps.requireAuth, async (req: CrudAuthedRequest, res: Response) => {
    try {
      const body = req.body as {
        tenantId?: string;
        collection?: CrudCollection;
        docId?: string;
        payload?: Record<string, unknown>;
        idempotencyKey?: string;
      };

      const col = body.collection;
      if (!col || !ALLOWED_COLLECTIONS.has(col)) {
        res.status(400).json({ error: 'Koleksi modul tidak valid atau belum didukung.' });
        return;
      }

      const idempKey = body.idempotencyKey || String(req.headers['x-idempotency-key'] || '');
      if (idempKey && body.tenantId) {
        const cacheKey = `${req.authUser!.uid}:${body.tenantId}:${col}:${idempKey}`;
        const cached = getIdempotencyCached(cacheKey);
        if (cached) {
          res.json(cached);
          return;
        }
      }

      const isEditIntent = Boolean(body.docId);
      const docId =
        body.docId && deps.validIdRegex.test(body.docId)
          ? body.docId
          : `${col.slice(0, 4)}_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;

      const preMembership = await verifyTenantMember(
        req,
        res,
        body.tenantId,
        allowedRolesForAction(col, isEditIntent ? 'update' : 'create'),
      );
      if (!preMembership) return;

      const existing = isEditIntent
        ? await fetchFirestoreDoc(deps.firestoreBase, `tenants/${preMembership.tenantId}/${col}/${docId}`, preMembership.idToken)
        : null;

      if (isEditIntent && !existing) {
        res.status(404).json({ error: 'Data yang ingin diubah tidak ditemukan atau sudah dihapus.' });
        return;
      }

      const validated = validateAndNormalizePayload(col, body.payload || {}, existing);
      if (!validated.ok) {
        res.status(400).json({ error: validated.error });
        return;
      }

      const finalDoc: Record<string, unknown> = {
        ...validated.data,
        tenantId: preMembership.tenantId,
        createdBy: existing ? String(existing.createdBy || preMembership.uid) : preMembership.uid,
      };

      const docPath = dbDocPath(deps, preMembership.tenantId, col, docId);
      const writes: FirestoreWrite[] = [];

      const entityFields = toFields(finalDoc);

      if (existing) {
        writes.push({
          update: {
            name: docPath,
            fields: entityFields,
          },
          updateMask: { fieldPaths: Object.keys(entityFields) },
          updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
        });
      } else {
        writes.push({
          update: {
            name: docPath,
            fields: entityFields,
          },
          updateTransforms: [
            { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ],
        });
      }

      // Atomic inventory stock adjustment when creating new inventory_movements
      if (col === 'inventory_movements' && !existing && finalDoc.itemId) {
        const itemId = String(finalDoc.itemId);
        if (deps.validIdRegex.test(itemId)) {
          const itemDoc = await fetchFirestoreDoc(
            deps.firestoreBase,
            `tenants/${preMembership.tenantId}/inventory_items/${itemId}`,
            preMembership.idToken,
          );
          if (itemDoc) {
            const curStock = num(itemDoc.currentStock);
            const qty = num(finalDoc.quantity ?? finalDoc.qty);
            const mType = String(finalDoc.movementType || 'in');
            const nextStock =
              mType === 'in'
                ? curStock + qty
                : mType === 'out' || mType === 'damage'
                  ? Math.max(0, curStock - qty)
                  : mType === 'adjustment'
                    ? Math.max(0, curStock + qty)
                    : qty;
            writes.push({
              update: {
                name: dbDocPath(deps, preMembership.tenantId, 'inventory_items', itemId),
                fields: toFields({ currentStock: nextStock }),
              },
              updateMask: { fieldPaths: ['currentStock'] },
              updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
            });
          }
        }
      }

      const auditId = `aud_crud_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
      writes.push({
        update: {
          name: dbDocPath(deps, preMembership.tenantId, 'audit_logs', auditId),
          fields: toFields({
            tenantId: preMembership.tenantId,
            actorUid: preMembership.uid,
            actorEmail: preMembership.email,
            role: preMembership.role,
            module: `CRUD (${col})`,
            action: existing ? 'UPDATE_RECORD' : 'CREATE_RECORD',
            beforeValue: existing ? summarizeDoc(col, existing) : 'new',
            afterValue: summarizeDoc(col, { ...finalDoc, id: docId }),
            reason: existing ? `Pembaruan data ${col}` : `Penambahan data ${col}`,
          }),
        },
        updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
      });

      await commitFirestoreWrites(deps.firestoreBase, preMembership.idToken, writes);

      const responsePayload = { success: true, docId, collection: col, mode: existing ? 'edit' : 'create' };
      if (idempKey) {
        setIdempotencyCached(`${preMembership.uid}:${preMembership.tenantId}:${col}:${idempKey}`, responsePayload);
      }
      res.json(responsePayload);
    } catch (err) {
      sendErrorResponse(req, res, {
        module: `crud:${String((req.body as { collection?: string })?.collection || 'unknown')}`,
        operation: (req.body as { docId?: string })?.docId ? 'update' : 'create',
        tenantId: typeof (req.body as { tenantId?: unknown })?.tenantId === 'string'
          ? String((req.body as { tenantId?: string }).tenantId)
          : null,
        err,
        fallbackMessage: 'Gagal menyimpan data ke database.',
      });
    }
  });

  // POST /api/crud/toggle-status — Activate or Deactivate a record with RBAC, tenant isolation & audit log
  router.post('/toggle-status', deps.requireAuth, async (req: CrudAuthedRequest, res: Response) => {
    try {
      const body = req.body as {
        tenantId?: string;
        collection?: CrudCollection;
        docId?: string;
        active?: boolean;
        status?: string;
        reason?: string;
      };

      const col = body.collection;
      const docId = body.docId;
      if (!col || !ALLOWED_COLLECTIONS.has(col)) {
        res.status(400).json({ code: 'VALIDATION_ERROR', error: 'Koleksi modul tidak valid.' });
        return;
      }
      if (!docId || !deps.validIdRegex.test(docId)) {
        res.status(400).json({ code: 'VALIDATION_ERROR', error: 'ID dokumen tidak valid.' });
        return;
      }

      const ctx = await verifyTenantMember(req, res, body.tenantId, allowedRolesForAction(col, 'update'));
      if (!ctx) return;

      const existing = await fetchFirestoreDoc(
        deps.firestoreBase,
        `tenants/${ctx.tenantId}/${col}/${docId}`,
        ctx.idToken,
      );
      if (!existing) {
        res.status(404).json({ code: 'NOT_FOUND', error: 'Data tidak ditemukan atau sudah dihapus.' });
        return;
      }

      const usesActiveBool =
        typeof existing.active === 'boolean' ||
        ['customers', 'inventory_items', 'employees', 'suppliers', 'master_items'].includes(col);

      const nextActive = typeof body.active === 'boolean' ? body.active : !Boolean(existing.active);
      const nextStatus =
        typeof body.status === 'string' && body.status.trim()
          ? str(body.status, 30)
          : nextActive
            ? 'active'
            : 'inactive';

      const statusPatch: Record<string, unknown> = usesActiveBool
        ? { active: nextActive }
        : { status: nextStatus };

      const docPath = dbDocPath(deps, ctx.tenantId, col, docId);
      const writes: FirestoreWrite[] = [
        {
          update: {
            name: docPath,
            fields: toFields(statusPatch),
          },
          updateMask: { fieldPaths: Object.keys(statusPatch) },
          updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
          currentDocument: { exists: true },
        },
      ];

      const auditId = `aud_sts_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
      writes.push({
        update: {
          name: dbDocPath(deps, ctx.tenantId, 'audit_logs', auditId),
          fields: toFields({
            tenantId: ctx.tenantId,
            actorUid: ctx.uid,
            actorEmail: ctx.email,
            role: ctx.role,
            module: `CRUD (${col})`,
            action: nextActive ? 'ACTIVATE_RECORD' : 'DEACTIVATE_RECORD',
            beforeValue: `${summarizeDoc(col, existing)} (${usesActiveBool ? String(existing.active) : String(existing.status || '-')})`,
            afterValue: `${summarizeDoc(col, existing)} (${usesActiveBool ? String(nextActive) : nextStatus})`,
            reason:
              str(body.reason, 280) ||
              (nextActive ? `Aktifkan data ${col}` : `Nonaktifkan data ${col}`),
          }),
        },
        updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
      });

      await commitFirestoreWrites(deps.firestoreBase, ctx.idToken, writes);
      res.json({
        success: true,
        docId,
        collection: col,
        active: nextActive,
        status: nextStatus,
      });
    } catch (err) {
      sendErrorResponse(req, res, {
        module: `crud:${String((req.body as { collection?: string })?.collection || 'unknown')}`,
        operation: (req.body as { active?: boolean })?.active ? 'activate' : 'deactivate',
        tenantId: typeof (req.body as { tenantId?: unknown })?.tenantId === 'string'
          ? String((req.body as { tenantId?: string }).tenantId)
          : null,
        err,
        fallbackMessage: 'Gagal memperbarui status aktif data.',
      });
    }
  });

  // POST /api/crud/delete — Hard delete with dependency checks OR soft deactivate
  router.post('/delete', deps.requireAuth, async (req: CrudAuthedRequest, res: Response) => {
    try {
      const body = req.body as {
        tenantId?: string;
        collection?: CrudCollection;
        docId?: string;
        mode?: 'hard' | 'soft';
        reason?: string;
      };

      const col = body.collection;
      const docId = body.docId;
      const mode = body.mode === 'soft' ? 'soft' : 'hard';

      if (!col || !ALLOWED_COLLECTIONS.has(col)) {
        res.status(400).json({ error: 'Koleksi tidak valid.' });
        return;
      }
      if (!docId || !deps.validIdRegex.test(docId)) {
        res.status(400).json({ error: 'ID dokumen tidak valid.' });
        return;
      }

      const ctx = await verifyTenantMember(
        req,
        res,
        body.tenantId,
        allowedRolesForAction(col, mode === 'soft' ? 'update' : 'delete'),
      );
      if (!ctx) return;

      const existing = await fetchFirestoreDoc(deps.firestoreBase, `tenants/${ctx.tenantId}/${col}/${docId}`, ctx.idToken);
      if (!existing) {
        res.status(404).json({ error: 'Data tidak ditemukan atau sudah dihapus.' });
        return;
      }

      if (mode === 'hard') {
        const depCheck = await checkDependenciesBeforeDelete(deps, ctx.tenantId, ctx.idToken, col, docId, existing);
        if (depCheck.blocked) {
          res.status(409).json({
            error: depCheck.reason || 'Data tidak dapat dihapus karena masih memiliki relasi aktif.',
            code: 'HAS_DEPENDENCIES',
            canSoftDeactivate: Boolean(depCheck.canSoftDeactivate),
          });
          return;
        }
      }

      const docPath = dbDocPath(deps, ctx.tenantId, col, docId);
      const writes: FirestoreWrite[] = [];

      if (mode === 'soft') {
        const statusPatch: Record<string, unknown> =
          'active' in existing || ['customers', 'inventory_items', 'employees', 'suppliers'].includes(col)
            ? { active: false }
            : { status: 'inactive' };
        writes.push({
          update: {
            name: docPath,
            fields: toFields(statusPatch),
          },
          updateMask: { fieldPaths: Object.keys(statusPatch) },
          updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
        });
      } else {
        writes.push({ delete: docPath });
      }

      const auditId = `aud_del_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
      writes.push({
        update: {
          name: dbDocPath(deps, ctx.tenantId, 'audit_logs', auditId),
          fields: toFields({
            tenantId: ctx.tenantId,
            actorUid: ctx.uid,
            actorEmail: ctx.email,
            role: ctx.role,
            module: `CRUD (${col})`,
            action: mode === 'soft' ? 'DEACTIVATE_RECORD' : 'DELETE_RECORD',
            beforeValue: summarizeDoc(col, existing),
            afterValue: mode === 'soft' ? 'inactive' : 'deleted',
            reason: str(body.reason, 280) || (mode === 'soft' ? 'Nonaktifkan data terkait' : 'Hapus data via dialog konfirmasi'),
          }),
        },
        updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
      });

      await commitFirestoreWrites(deps.firestoreBase, ctx.idToken, writes);
      res.json({ success: true, docId, collection: col, mode });
    } catch (err) {
      sendErrorResponse(req, res, {
        module: `crud:${String((req.body as { collection?: string })?.collection || 'unknown')}`,
        operation: (req.body as { mode?: string })?.mode === 'soft' ? 'deactivate' : 'delete',
        tenantId: typeof (req.body as { tenantId?: unknown })?.tenantId === 'string'
          ? String((req.body as { tenantId?: string }).tenantId)
          : null,
        err,
        fallbackMessage: 'Gagal menghapus data dari database.',
      });
    }
  });

  return router;
}
