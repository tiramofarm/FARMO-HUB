import express, { Request, Response, NextFunction } from 'express';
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

export interface AccountingRouterDeps {
  projectId: string;
  firestoreBase: string;
  validIdRegex: RegExp;
  requireAuth: (req: AccountingAuthedRequest, res: Response, next: NextFunction) => Promise<void> | void;
}

export interface AccountingAuthedRequest extends Request {
  authUser?: DecodedIdToken;
  idToken?: string;
}

type TxKind =
  | 'debt_payment'
  | 'cash_advance'
  | 'capital_in'
  | 'receivable_collection'
  | 'capex'
  | 'opex'
  | 'capital_return'
  | 'sale'
  | 'adjustment'
  | 'income'
  | 'expense'
  | 'purchase'
  | 'transfer';

const TX_KIND_DEFAULT_CODE: Record<TxKind, string> = {
  debt_payment: 'UTG',
  cash_advance: 'KSB',
  capital_in: 'MDL',
  receivable_collection: 'PTG',
  capex: 'CPX',
  opex: 'OPX',
  capital_return: 'PMD',
  sale: 'PJL',
  adjustment: 'REK',
  income: 'PJL',
  expense: 'OPX',
  purchase: 'OPX',
  transfer: 'REK',
};

type PayStatus = 'unpaid' | 'partial' | 'paid' | 'overdue';

interface InputLineItem {
  itemId?: string;
  productName: string;
  quantity: number;
  unit: string;
  unitPrice: number;
}

function dbDocPath(deps: AccountingRouterDeps, tenantId: string, subCol: string, docId: string) {
  const dbId = deps.firestoreBase.split('/databases/')[1].split('/documents')[0];
  return `projects/${deps.projectId}/databases/${dbId}/documents/tenants/${tenantId}/${subCol}/${docId}`;
}

function roundMoney(n: number): number {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function buildDoubleEntryLines(params: {
  txKind: TxKind;
  category: string;
  cashAccount: string;
  total: number;
  paidAmount: number;
  remainingAmount: number;
  transferTargetAccount?: string;
  debitAccountCode?: string;
  debitAccountName?: string;
  creditAccountCode?: string;
  creditAccountName?: string;
}): Array<{ accountCode: string; accountName: string; debit: number; credit: number }> {
  const {
    txKind,
    category,
    cashAccount,
    total,
    paidAmount,
    remainingAmount,
    transferTargetAccount,
    debitAccountCode,
    debitAccountName,
    creditAccountCode,
    creditAccountName,
  } = params;
  const cashLabel = `1101 - ${cashAccount || 'Kas Operasional'}`;
  const modalCashCode = txKind === 'capital_in' ? (debitAccountCode || '1102') : (creditAccountCode || '1102');
  const modalCashLabel = `${modalCashCode} - ${cashAccount || 'Bank / Kas Modal'}`;
  const arLabel = '1201 - Piutang Usaha';
  const apLabel = '2101 - Utang Usaha';

  // PJL (Penjualan) & legacy income
  if (txKind === 'sale' || txKind === 'income') {
    const revCode = creditAccountCode || (txKind === 'sale' ? '4101' : '4201');
    const revAcc = `${revCode} - ${creditAccountName || (txKind === 'sale' ? `Penjualan (${category})` : category)}`;
    const lines: Array<{ accountCode: string; accountName: string; debit: number; credit: number }> = [];
    if (paidAmount > 0) {
      lines.push({ accountCode: debitAccountCode || '1101', accountName: cashLabel, debit: paidAmount, credit: 0 });
    }
    if (remainingAmount > 0) {
      lines.push({ accountCode: '1201', accountName: arLabel, debit: remainingAmount, credit: 0 });
    }
    if (lines.length === 0) {
      lines.push({ accountCode: '1201', accountName: arLabel, debit: total, credit: 0 });
    }
    lines.push({ accountCode: revCode, accountName: revAcc, debit: 0, credit: total });
    return lines;
  }

  // PTG (Penerimaan Piutang / Pelunasan Piutang Pelanggan / Kasbon)
  if (txKind === 'receivable_collection') {
    const drCode = debitAccountCode || '1101';
    const crCode = creditAccountCode || '1201';
    const crName = `${crCode} - ${creditAccountName || 'Piutang Usaha / Kasbon'}`;
    return [
      { accountCode: drCode, accountName: `${drCode} - ${cashAccount || debitAccountName || 'Kas / Bank Usaha'}`, debit: total, credit: 0 },
      { accountCode: crCode, accountName: crName, debit: 0, credit: total },
    ];
  }

  // UTG (Pembayaran Utang Usaha / Titip Jual)
  if (txKind === 'debt_payment') {
    const drCode = debitAccountCode || '2101';
    const crCode = creditAccountCode || '1101';
    return [
      { accountCode: drCode, accountName: `${drCode} - ${debitAccountName || 'Utang Usaha / Titip Jual'}`, debit: total, credit: 0 },
      { accountCode: crCode, accountName: `${crCode} - ${cashAccount || creditAccountName || 'Kas / Bank Usaha'}`, debit: 0, credit: total },
    ];
  }

  // KSB (Pemberian Kasbon / Pinjaman ke Pemilik)
  if (txKind === 'cash_advance') {
    const drCode = debitAccountCode || '1202';
    const crCode = creditAccountCode || '1101';
    return [
      { accountCode: drCode, accountName: `${drCode} - ${debitAccountName || 'Piutang Kasbon Pemilik'}`, debit: total, credit: 0 },
      { accountCode: crCode, accountName: `${crCode} - ${cashAccount || creditAccountName || 'Kas / Bank Usaha'}`, debit: 0, credit: total },
    ];
  }

  // CPX (Pengeluaran CAPEX - Pembelian Aset / Investasi)
  if (txKind === 'capex') {
    const drCode = debitAccountCode || '1501';
    const drName = `${drCode} - ${debitAccountName || `CAPEX (${category})`}`;
    const lines: Array<{ accountCode: string; accountName: string; debit: number; credit: number }> = [
      { accountCode: drCode, accountName: drName, debit: total, credit: 0 },
    ];
    if (paidAmount > 0) {
      lines.push({ accountCode: creditAccountCode || '1101', accountName: cashLabel, debit: 0, credit: paidAmount });
    }
    if (remainingAmount > 0) {
      lines.push({ accountCode: '2101', accountName: apLabel, debit: 0, credit: remainingAmount });
    }
    if (paidAmount === 0 && remainingAmount === 0) {
      lines.push({ accountCode: '2101', accountName: apLabel, debit: 0, credit: total });
    }
    return lines;
  }

  // OPX (Pengeluaran OPEX) & legacy expense / purchase
  if (txKind === 'opex' || txKind === 'expense' || txKind === 'purchase') {
    const isCapexLegacy =
      txKind !== 'opex' &&
      (category.toLowerCase().includes('capex') || category.toLowerCase().includes('aset') || category.toLowerCase().includes('investasi'));
    const expCode = isCapexLegacy ? '1501' : debitAccountCode || (txKind === 'purchase' ? '5101' : '5201');
    const expName = `${expCode} - ${category}`;
    const lines: Array<{ accountCode: string; accountName: string; debit: number; credit: number }> = [
      { accountCode: expCode, accountName: expName, debit: total, credit: 0 },
    ];
    if (paidAmount > 0) {
      lines.push({ accountCode: creditAccountCode || '1101', accountName: cashLabel, debit: 0, credit: paidAmount });
    }
    if (remainingAmount > 0) {
      lines.push({ accountCode: '2101', accountName: apLabel, debit: 0, credit: remainingAmount });
    }
    if (paidAmount === 0 && remainingAmount === 0) {
      lines.push({ accountCode: '2101', accountName: apLabel, debit: 0, credit: total });
    }
    return lines;
  }

  // MDL (Penerimaan Modal - Setoran Modal Pemilik)
  if (txKind === 'capital_in') {
    const crCode = creditAccountCode || '3101';
    return [
      { accountCode: modalCashCode, accountName: modalCashLabel, debit: total, credit: 0 },
      { accountCode: crCode, accountName: `${crCode} - ${creditAccountName || category || 'Modal Disetor Pemilik'}`, debit: 0, credit: total },
    ];
  }

  // PMD (Pengembalian Modal - Modal Dikembalikan ke Pemilik)
  if (txKind === 'capital_return') {
    const drCode = debitAccountCode || '3102';
    return [
      { accountCode: drCode, accountName: `${drCode} - ${debitAccountName || category || 'Pengembalian Modal Pemilik'}`, debit: total, credit: 0 },
      { accountCode: modalCashCode, accountName: modalCashLabel, debit: 0, credit: total },
    ];
  }

  if (txKind === 'transfer') {
    return [
      { accountCode: '1102', accountName: `1102 - ${transferTargetAccount || 'Rekening Tujuan'}`, debit: total, credit: 0 },
      { accountCode: '1101', accountName: cashLabel, debit: 0, credit: total },
    ];
  }

  // REK (Penyesuaian Rekonsiliasi)
  const drCode = debitAccountCode || '5901';
  const crCode = creditAccountCode || '1101';
  return [
    { accountCode: drCode, accountName: `${drCode} - ${debitAccountName || category || 'Penyesuaian Rekonsiliasi'}`, debit: total, credit: 0 },
    { accountCode: crCode, accountName: `${crCode} - ${creditAccountName || cashAccount || 'Akun Penyeimbang / Kas'}`, debit: 0, credit: total },
  ];
}

export function createAccountingRouter(deps: AccountingRouterDeps) {
  const router = express.Router();

  async function verifyTenantMember(
    req: AccountingAuthedRequest,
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
      res.status(403).json({ error: `Role "${role}" tidak diizinkan melakukan operasi akuntansi ini.` });
      return null;
    }
    return {
      uid,
      email: req.authUser!.email || String(membership.email || ''),
      displayName: String(membership.displayName || req.authUser!.name || req.authUser!.email || 'User'),
      role,
      idToken,
      tenantId,
    };
  }

  // 1. Validate, Compute Totals & Commit Transaction + Balanced Double-Entry Journal (Idempotent)
  router.post('/transactions/commit', deps.requireAuth, async (req: AccountingAuthedRequest, res: Response) => {
    try {
      const body = req.body as {
        tenantId?: string;
        draftTxId?: string;
        idempotencyKey?: string;
        txNumber?: string;
        date?: string;
        txKind?: TxKind;
        txTypeId?: string;
        txTypeCode?: string;
        category?: string;
        subcategory?: string;
        ownerUid?: string;
        ownerName?: string;
        partyType?: 'customer' | 'vendor' | 'investor' | 'internal' | 'other';
        partyId?: string;
        partyName?: string;
        description?: string;
        items?: InputLineItem[];
        discount?: number;
        tax?: number;
        additionalFee?: number;
        cashAccount?: string;
        transferTargetAccount?: string;
        paymentMethod?: string;
        paymentStatus?: PayStatus;
        paidAmount?: number;
        dueDate?: string;
        classification?: 'actual' | 'estimate' | 'adjustment' | 'unverified';
        cycle?: string;
        saveAsDraft?: boolean;
      };

      const ctx = await verifyTenantMember(req, res, body.tenantId, [
        'tenant_super_admin',
        'admin',
        'finance',
        'pengelola',
      ]);
      if (!ctx) return;

      const dateStr = String(body.date || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
        res.status(400).json({ error: 'Format tanggal wajib YYYY-MM-DD.' });
        return;
      }

      const validKinds: TxKind[] = [
        'debt_payment',
        'cash_advance',
        'capital_in',
        'receivable_collection',
        'capex',
        'opex',
        'capital_return',
        'sale',
        'adjustment',
        'income',
        'expense',
        'purchase',
        'transfer',
      ];
      const txKind: TxKind = validKinds.includes(body.txKind as TxKind) ? (body.txKind as TxKind) : 'opex';
      const category = String(body.category || '').trim();
      if (!category) {
        res.status(400).json({ error: 'Kategori transaksi wajib dipilih.' });
        return;
      }

      // Check financial period lock
      const periods = await fetchFirestoreCollection(deps.firestoreBase, `tenants/${ctx.tenantId}/financial_periods`, ctx.idToken, 100);
      const locked = periods.find(
        (p) => p.status === 'locked' && dateStr >= String(p.startDate || '') && dateStr <= String(p.endDate || ''),
      );
      if (locked && !body.saveAsDraft && txKind !== 'adjustment') {
        res.status(409).json({
          error: `Periode akuntansi "${locked.periodName}" (${locked.startDate} s/d ${locked.endDate}) sudah terkunci. Gunakan jenis Penyesuaian atau buka periode lain.`,
        });
        return;
      }

      // Compute multi-item lines & totals server-side
      const rawItems = Array.isArray(body.items) ? body.items : [];
      if (rawItems.length === 0) {
        res.status(400).json({ error: 'Minimal 1 item produk/layanan diperlukan pada transaksi.' });
        return;
      }

      const computedItems = rawItems.map((it) => {
        const qty = Number(it.quantity || 0);
        const price = Number(it.unitPrice || 0);
        if (!String(it.productName || '').trim()) {
          throw new Error('Nama produk/item pada setiap baris wajib diisi.');
        }
        if (!Number.isFinite(qty) || qty <= 0) {
          throw new Error(`Kuantitas item "${it.productName}" harus lebih dari 0.`);
        }
        if (!Number.isFinite(price) || price < 0) {
          throw new Error(`Harga satuan item "${it.productName}" tidak boleh negatif.`);
        }
        return {
          itemId: it.itemId || '',
          productName: String(it.productName).trim(),
          quantity: qty,
          unit: String(it.unit || 'unit').trim(),
          unitPrice: roundMoney(price),
          lineTotal: roundMoney(qty * price),
        };
      });

      const subtotal = roundMoney(computedItems.reduce((s, it) => s + it.lineTotal, 0));
      const discount = Math.max(0, roundMoney(Number(body.discount || 0)));
      const tax = Math.max(0, roundMoney(Number(body.tax || 0)));
      const additionalFee = Math.max(0, roundMoney(Number(body.additionalFee || 0)));
      const total = roundMoney(Math.max(0, subtotal - discount + tax + additionalFee));

      if (total <= 0) {
        res.status(400).json({ error: 'Total transaksi harus lebih dari 0.' });
        return;
      }

      // Payment status & paidAmount consistency
      let paymentStatus: PayStatus = (['unpaid', 'partial', 'paid', 'overdue'].includes(String(body.paymentStatus))
        ? body.paymentStatus
        : 'paid') as PayStatus;
      let paidAmount = roundMoney(Number(body.paidAmount ?? (paymentStatus === 'paid' ? total : 0)));
      if (paymentStatus === 'paid') paidAmount = total;
      if (paymentStatus === 'unpaid' || paymentStatus === 'overdue') paidAmount = 0;
      if (paidAmount < 0 || paidAmount > total) {
        res.status(400).json({ error: 'Nominal dibayar harus berada di antara 0 dan Total transaksi.' });
        return;
      }
      if (paymentStatus === 'partial' && (paidAmount <= 0 || paidAmount >= total)) {
        if (paidAmount === total) paymentStatus = 'paid';
        else if (paidAmount === 0) paymentStatus = 'unpaid';
      }
      const remainingAmount = roundMoney(Math.max(0, total - paidAmount));

      // Idempotency protection
      const idempotencyKey =
        body.idempotencyKey && deps.validIdRegex.test(body.idempotencyKey)
          ? body.idempotencyKey
          : `idem_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;

      const existingTxs = await fetchFirestoreCollection(deps.firestoreBase, `tenants/${ctx.tenantId}/transactions`, ctx.idToken, 200);
      const duplicate = existingTxs.find((t) => t.idempotencyKey === idempotencyKey && t.id !== body.draftTxId);
      if (duplicate) {
        res.json({
          deduplicated: true,
          transactionId: duplicate.id,
          txNumber: duplicate.txNumber || duplicate.id,
          journalId: duplicate.linkedJournalId || null,
          total: duplicate.amount,
        });
        return;
      }

      const txId =
        body.draftTxId && deps.validIdRegex.test(body.draftTxId)
          ? body.draftTxId
          : `tx_${idempotencyKey.slice(0, 28)}`;
      const txNumber =
        String(body.txNumber || '').trim() ||
        `TRX-${dateStr.replace(/-/g, '')}-${txId.slice(-5).toUpperCase()}`;

      // Map accounting direction
      const ledgerType: 'income' | 'expense' =
        txKind === 'income' || txKind === 'sale' || txKind === 'capital_in' || txKind === 'receivable_collection'
          ? 'income'
          : 'expense';
      const cashAccount = String(body.cashAccount || 'Kas Operasional').trim();
      const description =
        String(body.description || '').trim() ||
        `${txNumber} · ${category} (${computedItems.map((i) => `${i.productName} ${i.quantity} ${i.unit}`).join(', ')})`;

      // Check approval threshold & validate selected master tx_type is active (not archived/deleted)
      const masterItems = await fetchFirestoreCollection(deps.firestoreBase, `tenants/${ctx.tenantId}/master_items`, ctx.idToken, 250);
      const requestedTxTypeId = String(body.txTypeId || '').trim();
      const requestedTxTypeCode = String(body.txTypeCode || '').trim().toUpperCase();
      const matchedTxTypeDoc = masterItems.find(
        (m) =>
          m.itemType === 'tx_type' &&
          ((requestedTxTypeId && m.id === requestedTxTypeId) ||
            (requestedTxTypeCode && String(m.code || '').trim().toUpperCase() === requestedTxTypeCode)),
      );
      let masterCoa: {
        debitAccountCode?: string;
        debitAccountName?: string;
        creditAccountCode?: string;
        creditAccountName?: string;
      } = {};
      if (matchedTxTypeDoc) {
        let parsedTxMeta: Record<string, unknown> = {};
        try {
          parsedTxMeta = JSON.parse(String(matchedTxTypeDoc.meta || '{}')) as Record<string, unknown>;
        } catch {
          parsedTxMeta = {};
        }
        if (parsedTxMeta.archived || parsedTxMeta.deleted || matchedTxTypeDoc.active === false) {
          res.status(400).json({
            error: `Jenis transaksi "${String(matchedTxTypeDoc.name || requestedTxTypeCode || txKind)}" sudah diarsipkan atau nonaktif dan tidak dapat digunakan untuk transaksi baru.`,
          });
          return;
        }
        masterCoa = {
          debitAccountCode: parsedTxMeta.debitAccountCode ? String(parsedTxMeta.debitAccountCode) : undefined,
          debitAccountName: parsedTxMeta.debitAccountName ? String(parsedTxMeta.debitAccountName) : undefined,
          creditAccountCode: parsedTxMeta.creditAccountCode ? String(parsedTxMeta.creditAccountCode) : undefined,
          creditAccountName: parsedTxMeta.creditAccountName ? String(parsedTxMeta.creditAccountName) : undefined,
        };
      }

      const resolvedTxTypeCode =
        requestedTxTypeCode ||
        (matchedTxTypeDoc ? String(matchedTxTypeDoc.code || '').trim().toUpperCase() : '') ||
        TX_KIND_DEFAULT_CODE[txKind] ||
        'OPX';
      const resolvedTxTypeId = requestedTxTypeId || (matchedTxTypeDoc ? String(matchedTxTypeDoc.id) : `txtype_${resolvedTxTypeCode}`);

      const accCfgDoc = masterItems.find((m) => m.itemType === 'accounting_config' && m.active);
      let requireApprovalAbove = 0;
      if (accCfgDoc?.meta) {
        try {
          const parsed = JSON.parse(String(accCfgDoc.meta)) as { requireApprovalAbove?: number };
          requireApprovalAbove = Number(parsed.requireApprovalAbove || 0);
        } catch {
          // ignore
        }
      }

      const needsApproval =
        !body.saveAsDraft &&
        requireApprovalAbove > 0 &&
        total >= requireApprovalAbove &&
        !['tenant_super_admin', 'admin', 'finance'].includes(ctx.role);

      const finalStatus = body.saveAsDraft ? 'draft' : needsApproval ? 'pending_approval' : 'posted';
      const journalId = `jrn_${txId}`;

      const payments =
        paidAmount > 0
          ? [
              {
                paymentId: `pay_${Date.now().toString(36)}`,
                date: dateStr,
                amount: paidAmount,
                method: String(body.paymentMethod || 'Transfer Bank'),
                cashAccount,
                notes: paymentStatus === 'paid' ? 'Pelunasan awal' : 'Pembayaran sebagian',
                recordedBy: ctx.email,
              },
            ]
          : [];

      const inferredPartyType =
        body.partyType ||
        (txKind === 'sale' || txKind === 'receivable_collection'
          ? 'customer'
          : txKind === 'capital_in' || txKind === 'capital_return' || txKind === 'cash_advance'
            ? 'investor'
            : txKind === 'debt_payment' || txKind === 'capex' || txKind === 'opex' || txKind === 'purchase'
              ? 'vendor'
              : 'other');

      const txPayload: Record<string, unknown> = {
        tenantId: ctx.tenantId,
        createdBy: ctx.uid,
        txNumber,
        date: dateStr,
        type: ledgerType,
        txKind,
        txTypeCode: resolvedTxTypeCode,
        txTypeId: resolvedTxTypeId,
        category,
        subcategory: String(body.subcategory || resolvedTxTypeCode),
        ownerUid: String(body.ownerUid || ctx.uid),
        ownerName: String(body.ownerName || ctx.displayName),
        partyType: inferredPartyType,
        partyId: String(body.partyId || ''),
        partyName: String(body.partyName || ''),
        relatedParty: String(body.partyName || ''),
        description,
        items: computedItems,
        subtotal,
        discount,
        tax,
        additionalFee,
        amount: total,
        paymentMethod: String(body.paymentMethod || 'Transfer Bank'),
        cashAccount,
        paymentStatus,
        paidAmount,
        remainingAmount,
        dueDate: String(body.dueDate || ''),
        payments,
        invoiceRef: txNumber,
        classification: body.classification || 'actual',
        cycle: String(body.cycle || '').trim() || dateStr.slice(0, 7),
        status: finalStatus,
        idempotencyKey,
        linkedJournalId: finalStatus === 'posted' ? journalId : '',
      };

      const writes: FirestoreWrite[] = [];
      const existingDraft = body.draftTxId
        ? await fetchFirestoreDoc(deps.firestoreBase, `tenants/${ctx.tenantId}/transactions/${txId}`, ctx.idToken)
        : null;

      if (existingDraft) {
        const updateFields = { ...txPayload };
        delete updateFields.createdBy;
        const maskPaths = Object.keys(updateFields);
        writes.push({
          update: {
            name: dbDocPath(deps, ctx.tenantId, 'transactions', txId),
            fields: toFields(updateFields),
          },
          updateMask: { fieldPaths: maskPaths },
          updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
        });
      } else {
        writes.push({
          update: {
            name: dbDocPath(deps, ctx.tenantId, 'transactions', txId),
            fields: toFields(txPayload),
          },
          updateTransforms: [
            { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ],
        });
      }

      if (finalStatus === 'posted') {
        const lines = buildDoubleEntryLines({
          txKind,
          category,
          cashAccount,
          total,
          paidAmount,
          remainingAmount,
          transferTargetAccount: body.transferTargetAccount,
          ...masterCoa,
        });
        const debitTotal = roundMoney(lines.reduce((s, l) => s + l.debit, 0));
        const creditTotal = roundMoney(lines.reduce((s, l) => s + l.credit, 0));
        if (Math.abs(debitTotal - creditTotal) > 0.01) {
          throw new Error('Jurnal otomatis tidak seimbang (Debit != Kredit).');
        }

        writes.push({
          update: {
            name: dbDocPath(deps, ctx.tenantId, 'journal_entries', journalId),
            fields: toFields({
              tenantId: ctx.tenantId,
              createdBy: ctx.uid,
              date: dateStr,
              reference: txNumber,
              description,
              entryType: 'auto',
              status: 'posted',
              debitTotal,
              creditTotal,
              lines,
              linkedTxId: txId,
            }),
          },
          updateTransforms: [
            { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ],
        });
      } else if (finalStatus === 'pending_approval') {
        const aprId = `apr_${txId}`;
        writes.push({
          update: {
            name: dbDocPath(deps, ctx.tenantId, 'approvals', aprId),
            fields: toFields({
              tenantId: ctx.tenantId,
              createdBy: ctx.uid,
              module: 'Akuntansi',
              refId: txId,
              title: `${txNumber} · ${category}`,
              amount: total,
              requestedBy: ctx.email,
              reviewedBy: '',
              approvedBy: '',
              status: 'pending',
              reason: description,
            }),
          },
          updateTransforms: [
            { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ],
        });
      }

      const auditId = `taudit_${Date.now().toString(36)}_${crypto.randomUUID().slice(0, 6)}`;
      writes.push({
        update: {
          name: dbDocPath(deps, ctx.tenantId, 'audit_logs', auditId),
          fields: toFields({
            tenantId: ctx.tenantId,
            actorUid: ctx.uid,
            actorEmail: ctx.email,
            role: ctx.role,
            module: 'Akuntansi',
            action: finalStatus === 'draft' ? 'SAVE_TX_DRAFT' : 'COMMIT_STRUCTURED_TX',
            beforeValue: '-',
            afterValue: `${txNumber} ${txKind} ${category} Rp ${total.toLocaleString('id-ID')} (${finalStatus})`,
            reason: `Status Bayar: ${paymentStatus}, Item: ${computedItems.length}`,
          }),
        },
        updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
      });

      await commitFirestoreWrites(deps.firestoreBase, ctx.idToken, writes);
      res.json({
        ok: true,
        transactionId: txId,
        txNumber,
        status: finalStatus,
        journalId: finalStatus === 'posted' ? journalId : null,
        total,
        paidAmount,
        remainingAmount,
        paymentStatus,
      });
    } catch (err) {
      sendErrorResponse(req, res, {
        module: 'accounting:transactions',
        operation: 'commit',
        tenantId: typeof (req.body as { tenantId?: unknown })?.tenantId === 'string'
          ? String((req.body as { tenantId?: string }).tenantId)
          : null,
        err,
        fallbackMessage: 'Gagal menyimpan transaksi dan jurnal akuntansi.',
      });
    }
  });

  // 2. Record Partial / Full Payment Settlement against Unpaid/Partial Transaction
  router.post('/transactions/payment', deps.requireAuth, async (req: AccountingAuthedRequest, res: Response) => {
    try {
      const { tenantId, txId, amount, date, method, cashAccount, notes } = req.body as {
        tenantId?: string;
        txId?: string;
        amount?: number;
        date?: string;
        method?: string;
        cashAccount?: string;
        notes?: string;
      };
      const ctx = await verifyTenantMember(req, res, tenantId, [
        'tenant_super_admin',
        'admin',
        'finance',
        'pengelola',
      ]);
      if (!ctx) return;
      if (!txId || !deps.validIdRegex.test(txId)) {
        res.status(400).json({ error: 'txId tidak valid.' });
        return;
      }

      const tx = await fetchFirestoreDoc(deps.firestoreBase, `tenants/${ctx.tenantId}/transactions/${txId}`, ctx.idToken);
      if (!tx || tx.status !== 'posted') {
        res.status(404).json({ error: 'Transaksi posted tidak ditemukan.' });
        return;
      }

      const total = roundMoney(Number(tx.amount || 0));
      const prevPaid = roundMoney(Number(tx.paidAmount || 0));
      const payAmt = roundMoney(Number(amount || 0));
      const remainingBefore = roundMoney(Math.max(0, total - prevPaid));

      if (!Number.isFinite(payAmt) || payAmt <= 0 || payAmt > remainingBefore + 0.01) {
        res.status(400).json({
          error: `Nominal pembayaran harus antara 1 dan sisa tagihan (Rp ${remainingBefore.toLocaleString('id-ID')}).`,
        });
        return;
      }

      const nextPaid = roundMoney(Math.min(total, prevPaid + payAmt));
      const nextRemaining = roundMoney(Math.max(0, total - nextPaid));
      const nextPayStatus: PayStatus = nextRemaining <= 0.01 ? 'paid' : 'partial';
      const payDate = String(date || new Date().toISOString().slice(0, 10)).slice(0, 10);
      const acc = String(cashAccount || tx.cashAccount || 'Kas Operasional');
      const existingPayments = Array.isArray(tx.payments) ? tx.payments : [];
      const newPaymentEntry = {
        paymentId: `pay_${Date.now().toString(36)}`,
        date: payDate,
        amount: payAmt,
        method: String(method || 'Transfer Bank'),
        cashAccount: acc,
        notes: String(notes || 'Pelunasan bertahap'),
        recordedBy: ctx.email,
      };

      const txKind = String(tx.txKind || tx.type || 'opex') as TxKind;
      const isReceivable = txKind === 'sale' || txKind === 'income' || txKind === 'cash_advance';
      const arCode = txKind === 'cash_advance' ? '1202' : '1201';
      const arName = txKind === 'cash_advance' ? '1202 - Piutang Kasbon Pemilik' : '1201 - Piutang Usaha';
      const lines = isReceivable
        ? [
            { accountCode: '1101', accountName: `1101 - ${acc}`, debit: payAmt, credit: 0 },
            { accountCode: arCode, accountName: arName, debit: 0, credit: payAmt },
          ]
        : [
            { accountCode: '2101', accountName: '2101 - Utang Usaha', debit: payAmt, credit: 0 },
            { accountCode: '1101', accountName: `1101 - ${acc}`, debit: 0, credit: payAmt },
          ];

      const jrnId = `jrn_pay_${Date.now().toString(36)}_${crypto.randomUUID().slice(0, 4)}`;
      const auditId = `taudit_${Date.now().toString(36)}_${crypto.randomUUID().slice(0, 6)}`;

      await commitFirestoreWrites(deps.firestoreBase, ctx.idToken, [
        {
          update: {
            name: dbDocPath(deps, ctx.tenantId, 'transactions', txId),
            fields: toFields({
              paidAmount: nextPaid,
              remainingAmount: nextRemaining,
              paymentStatus: nextPayStatus,
              payments: [...existingPayments, newPaymentEntry],
            }),
          },
          updateMask: { fieldPaths: ['paidAmount', 'remainingAmount', 'paymentStatus', 'payments'] },
          updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
        },
        {
          update: {
            name: dbDocPath(deps, ctx.tenantId, 'journal_entries', jrnId),
            fields: toFields({
              tenantId: ctx.tenantId,
              createdBy: ctx.uid,
              date: payDate,
              reference: `PAY-${String(tx.txNumber || txId).slice(-8)}`,
              description: `Pembayaran ${isReceivable ? 'Piutang' : 'Utang'}: ${tx.description}`,
              entryType: 'auto',
              status: 'posted',
              debitTotal: payAmt,
              creditTotal: payAmt,
              lines,
              linkedTxId: txId,
            }),
          },
          updateTransforms: [
            { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ],
        },
        {
          update: {
            name: dbDocPath(deps, ctx.tenantId, 'audit_logs', auditId),
            fields: toFields({
              tenantId: ctx.tenantId,
              actorUid: ctx.uid,
              actorEmail: ctx.email,
              role: ctx.role,
              module: 'Akuntansi',
              action: 'RECORD_PAYMENT_SETTLEMENT',
              beforeValue: `Sisa Rp ${remainingBefore.toLocaleString('id-ID')}`,
              afterValue: `Bayar Rp ${payAmt.toLocaleString('id-ID')} -> Status ${nextPayStatus}`,
              reason: newPaymentEntry.notes,
            }),
          },
          updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
        },
      ]);

      res.json({ ok: true, paidAmount: nextPaid, remainingAmount: nextRemaining, paymentStatus: nextPayStatus });
    } catch (err) {
      sendErrorResponse(req, res, {
        module: 'accounting:transactions',
        operation: 'payment',
        tenantId: typeof (req.body as { tenantId?: unknown })?.tenantId === 'string'
          ? String((req.body as { tenantId?: string }).tenantId)
          : null,
        err,
        fallbackMessage: 'Gagal mencatat pembayaran transaksi.',
      });
    }
  });

  // 3. Reversal of Posted Transaction (Immutable Audit + Correcting Journal)
  router.post('/transactions/reverse', deps.requireAuth, async (req: AccountingAuthedRequest, res: Response) => {
    try {
      const { tenantId, txId, reason } = req.body as { tenantId?: string; txId?: string; reason?: string };
      const ctx = await verifyTenantMember(req, res, tenantId, ['tenant_super_admin', 'admin', 'finance']);
      if (!ctx) return;
      if (!txId || !deps.validIdRegex.test(txId)) {
        res.status(400).json({ error: 'txId tidak valid.' });
        return;
      }

      const tx = await fetchFirestoreDoc(deps.firestoreBase, `tenants/${ctx.tenantId}/transactions/${txId}`, ctx.idToken);
      if (!tx) {
        res.status(404).json({ error: 'Transaksi tidak ditemukan.' });
        return;
      }
      if (tx.status === 'reversed') {
        res.status(409).json({ error: 'Transaksi sudah pernah direversal.' });
        return;
      }

      const amount = roundMoney(Number(tx.amount || 0));
      const today = new Date().toISOString().slice(0, 10);
      const revJrnId = `jrn_rev_${Date.now().toString(36)}_${crypto.randomUUID().slice(0, 4)}`;
      const auditId = `taudit_${Date.now().toString(36)}_${crypto.randomUUID().slice(0, 6)}`;

      await commitFirestoreWrites(deps.firestoreBase, ctx.idToken, [
        {
          update: {
            name: dbDocPath(deps, ctx.tenantId, 'transactions', txId),
            fields: toFields({ status: 'reversed' }),
          },
          updateMask: { fieldPaths: ['status'] },
          updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
        },
        {
          update: {
            name: dbDocPath(deps, ctx.tenantId, 'journal_entries', revJrnId),
            fields: toFields({
              tenantId: ctx.tenantId,
              createdBy: ctx.uid,
              date: today,
              reference: `REV-${String(tx.txNumber || txId).slice(-8)}`,
              description: `Reversal transaksi ${tx.txNumber || txId}: ${tx.description}`,
              entryType: 'correcting',
              status: 'posted',
              debitTotal: amount,
              creditTotal: amount,
              lines: [
                { accountCode: 'REV-D', accountName: `Koreksi ${tx.cashAccount || 'Kas'}`, debit: amount, credit: 0 },
                { accountCode: 'REV-C', accountName: `Koreksi ${tx.category || 'Transaksi'}`, debit: 0, credit: amount },
              ],
              linkedTxId: txId,
            }),
          },
          updateTransforms: [
            { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ],
        },
        {
          update: {
            name: dbDocPath(deps, ctx.tenantId, 'audit_logs', auditId),
            fields: toFields({
              tenantId: ctx.tenantId,
              actorUid: ctx.uid,
              actorEmail: ctx.email,
              role: ctx.role,
              module: 'Akuntansi',
              action: 'REVERSE_TRANSACTION',
              beforeValue: `${tx.txNumber || txId} Rp ${amount.toLocaleString('id-ID')}`,
              afterValue: 'reversed + correcting journal',
              reason: String(reason || 'Koreksi jurnal akuntansi'),
            }),
          },
          updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
        },
      ]);

      res.json({ ok: true, txId, revJournalId: revJrnId });
    } catch (err) {
      sendErrorResponse(req, res, {
        module: 'accounting:transactions',
        operation: 'reverse',
        tenantId: typeof (req.body as { tenantId?: unknown })?.tenantId === 'string'
          ? String((req.body as { tenantId?: string }).tenantId)
          : null,
        err,
        fallbackMessage: 'Gagal membatalkan (reversal) transaksi.',
      });
    }
  });

  // 4. Non-Destructive Legacy Transaction Migration
  router.post('/migrate-legacy', deps.requireAuth, async (req: AccountingAuthedRequest, res: Response) => {
    try {
      const { tenantId, dryRun = false } = req.body as { tenantId?: string; dryRun?: boolean };
      const ctx = await verifyTenantMember(req, res, tenantId, ['tenant_super_admin', 'admin', 'finance']);
      if (!ctx) return;

      const txs = await fetchFirestoreCollection(deps.firestoreBase, `tenants/${ctx.tenantId}/transactions`, ctx.idToken, 500);
      const toMigrate: Array<{ id: string; patch: Record<string, unknown> }> = [];
      let alreadyStructured = 0;

      for (const t of txs) {
        if (t.txNumber && t.txKind && Array.isArray(t.items) && t.paymentStatus) {
          alreadyStructured += 1;
          continue;
        }
        const dateStr = String(t.date || new Date().toISOString().slice(0, 10)).slice(0, 10);
        const amount = roundMoney(Number(t.amount || 0));
        const catLower = String(t.category || '').toLowerCase();
        const inferredKind: TxKind = catLower.includes('modal disetor') || catLower.includes('setoran modal')
          ? 'capital_in'
          : catLower.includes('pengembalian modal')
            ? 'capital_return'
            : t.type === 'income'
              ? 'income'
              : 'expense';

        const patch: Record<string, unknown> = {
          txNumber: String(t.txNumber || `TRX-LEG-${String(t.id).slice(-6).toUpperCase()}`),
          txKind: t.txKind || inferredKind,
          ownerUid: String(t.ownerUid || t.createdBy || ctx.uid),
          ownerName: String(t.ownerName || 'Pengguna Legacy'),
          partyType: t.partyType || 'other',
          partyId: String(t.partyId || ''),
          partyName: String(t.partyName || t.relatedParty || ''),
          items:
            Array.isArray(t.items) && t.items.length > 0
              ? t.items
              : [
                  {
                    productName: String(t.category || 'Transaksi Legacy'),
                    quantity: 1,
                    unit: 'unit',
                    unitPrice: amount,
                    lineTotal: amount,
                    isCustom: true,
                  },
                ],
          subtotal: typeof t.subtotal === 'number' ? t.subtotal : amount,
          discount: typeof t.discount === 'number' ? t.discount : 0,
          tax: typeof t.tax === 'number' ? t.tax : 0,
          additionalFee: typeof t.additionalFee === 'number' ? t.additionalFee : 0,
          paymentStatus: t.paymentStatus || 'paid',
          paidAmount: typeof t.paidAmount === 'number' ? t.paidAmount : amount,
          remainingAmount: typeof t.remainingAmount === 'number' ? t.remainingAmount : 0,
          dueDate: String(t.dueDate || dateStr),
          migratedFromLegacy: true,
        };
        toMigrate.push({ id: String(t.id), patch });
      }

      if (!dryRun && toMigrate.length > 0) {
        const writes: FirestoreWrite[] = toMigrate.map(({ id, patch }) => ({
          update: {
            name: dbDocPath(deps, ctx.tenantId, 'transactions', id),
            fields: toFields(patch),
          },
          updateMask: { fieldPaths: Object.keys(patch) },
          updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
        }));

        const auditId = `taudit_${Date.now().toString(36)}_${crypto.randomUUID().slice(0, 6)}`;
        writes.push({
          update: {
            name: dbDocPath(deps, ctx.tenantId, 'audit_logs', auditId),
            fields: toFields({
              tenantId: ctx.tenantId,
              actorUid: ctx.uid,
              actorEmail: ctx.email,
              role: ctx.role,
              module: 'Migrasi Data',
              action: 'NON_DESTRUCTIVE_TX_MIGRATION',
              beforeValue: `${txs.length} total dokumen`,
              afterValue: `${toMigrate.length} transaksi diperkaya ke format 13-field`,
              reason: 'Backward-compatible non-destructive enrichment (legacy amounts & journals untouched)',
            }),
          },
          updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
        });

        await commitFirestoreWrites(deps.firestoreBase, ctx.idToken, writes);
      }

      res.json({
        ok: true,
        dryRun,
        totalScanned: txs.length,
        alreadyStructured,
        migratedCount: toMigrate.length,
        sampleIds: toMigrate.slice(0, 5).map((m) => m.id),
      });
    } catch (err) {
      sendErrorResponse(req, res, {
        module: 'accounting:migration',
        operation: 'migrate_legacy',
        tenantId: typeof (req.body as { tenantId?: unknown })?.tenantId === 'string'
          ? String((req.body as { tenantId?: string }).tenantId)
          : null,
        err,
        fallbackMessage: 'Gagal menjalankan migrasi data transaksi.',
      });
    }
  });

  return router;
}
