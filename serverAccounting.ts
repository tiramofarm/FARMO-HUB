import express, { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import { DecodedIdToken } from 'firebase-admin/auth';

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
  | 'income'
  | 'expense'
  | 'sale'
  | 'purchase'
  | 'capital_in'
  | 'capital_return'
  | 'transfer'
  | 'adjustment';

type PayStatus = 'unpaid' | 'partial' | 'paid' | 'overdue';

interface InputLineItem {
  itemId?: string;
  productName: string;
  quantity: number;
  unit: string;
  unitPrice: number;
}

function fromFirestoreValue(val: Record<string, unknown>): unknown {
  if ('stringValue' in val) return val.stringValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('booleanValue' in val) return val.booleanValue;
  if ('nullValue' in val) return null;
  if ('timestampValue' in val) return val.timestampValue;
  if ('arrayValue' in val) {
    const arr = (val.arrayValue as { values?: Record<string, unknown>[] })?.values ?? [];
    return arr.map(fromFirestoreValue);
  }
  if ('mapValue' in val) {
    const fields = (val.mapValue as { fields?: Record<string, Record<string, unknown>> })?.fields ?? {};
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(fields)) {
      out[k] = fromFirestoreValue(v);
    }
    return out;
  }
  return null;
}

function decodeDoc(doc: { name?: string; fields?: Record<string, Record<string, unknown>> }) {
  const out: Record<string, unknown> = {};
  if (doc.name) {
    const parts = doc.name.split('/');
    out.id = parts[parts.length - 1];
  }
  if (doc.fields) {
    for (const [k, v] of Object.entries(doc.fields)) {
      out[k] = fromFirestoreValue(v);
    }
  }
  return out;
}

function toFirestoreValue(val: unknown): Record<string, unknown> {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return { doubleValue: 0 };
    if (Number.isInteger(val)) return { integerValue: String(val) };
    return { doubleValue: val };
  }
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map((item) => toFirestoreValue(item)) } };
  }
  if (typeof val === 'object') {
    const fields: Record<string, Record<string, unknown>> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v === undefined) continue;
      fields[k] = toFirestoreValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

async function fetchDoc(firestoreBase: string, docPath: string, idToken: string) {
  const resp = await fetch(`${firestoreBase}/${docPath}`, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (resp.status === 404) return null;
  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`Firestore GET ${docPath} (${resp.status}): ${text}`);
  }
  return decodeDoc((await resp.json()) as { name?: string; fields?: Record<string, Record<string, unknown>> });
}

async function fetchCollection(firestoreBase: string, colPath: string, idToken: string, pageSize = 200) {
  const resp = await fetch(`${firestoreBase}/${colPath}?pageSize=${pageSize}`, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (resp.status === 403 || resp.status === 404) return [];
  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`Firestore LIST ${colPath} (${resp.status}): ${text}`);
  }
  const json = (await resp.json()) as { documents?: Array<{ name?: string; fields?: Record<string, Record<string, unknown>> }> };
  return (json.documents ?? []).map(decodeDoc);
}

async function commitWrites(firestoreBase: string, idToken: string, writes: Array<Record<string, unknown>>) {
  if (writes.length === 0) return;
  const commitUrl = firestoreBase.replace(/\/documents$/, '/documents:commit');
  const CHUNK = 150;
  for (let i = 0; i < writes.length; i += CHUNK) {
    const resp = await fetch(commitUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ writes: writes.slice(i, i + CHUNK) }),
    });
    if (!resp.ok) {
      const txt = await resp.text();
      throw new Error(`Firestore commit failed (${resp.status}): ${txt}`);
    }
  }
}

function dbDocPath(deps: AccountingRouterDeps, tenantId: string, subCol: string, docId: string) {
  const dbId = deps.firestoreBase.split('/databases/')[1].split('/documents')[0];
  return `projects/${deps.projectId}/databases/${dbId}/documents/tenants/${tenantId}/${subCol}/${docId}`;
}

function toFields(obj: Record<string, unknown>): Record<string, Record<string, unknown>> {
  const fields: Record<string, Record<string, unknown>> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined) continue;
    fields[k] = toFirestoreValue(v);
  }
  return fields;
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
}): Array<{ accountCode: string; accountName: string; debit: number; credit: number }> {
  const { txKind, category, cashAccount, total, paidAmount, remainingAmount, transferTargetAccount } = params;
  const cashLabel = `1101 - ${cashAccount || 'Kas Operasional'}`;
  const arLabel = '1201 - Piutang Usaha';
  const apLabel = '2101 - Utang Usaha';

  if (txKind === 'income' || txKind === 'sale') {
    const revAcc = txKind === 'sale' ? `4101 - Penjualan (${category})` : `4201 - ${category}`;
    const lines: Array<{ accountCode: string; accountName: string; debit: number; credit: number }> = [];
    if (paidAmount > 0) {
      lines.push({ accountCode: '1101', accountName: cashLabel, debit: paidAmount, credit: 0 });
    }
    if (remainingAmount > 0) {
      lines.push({ accountCode: '1201', accountName: arLabel, debit: remainingAmount, credit: 0 });
    }
    if (lines.length === 0) {
      lines.push({ accountCode: '1201', accountName: arLabel, debit: total, credit: 0 });
    }
    lines.push({ accountCode: txKind === 'sale' ? '4101' : '4201', accountName: revAcc, debit: 0, credit: total });
    return lines;
  }

  if (txKind === 'expense' || txKind === 'purchase') {
    const isCapex = category.toLowerCase().includes('capex') || category.toLowerCase().includes('aset');
    const expCode = isCapex ? '1501' : txKind === 'purchase' ? '5101' : '5201';
    const expName = `${expCode} - ${category}`;
    const lines: Array<{ accountCode: string; accountName: string; debit: number; credit: number }> = [
      { accountCode: expCode, accountName: expName, debit: total, credit: 0 },
    ];
    if (paidAmount > 0) {
      lines.push({ accountCode: '1101', accountName: cashLabel, debit: 0, credit: paidAmount });
    }
    if (remainingAmount > 0) {
      lines.push({ accountCode: '2101', accountName: apLabel, debit: 0, credit: remainingAmount });
    }
    if (paidAmount === 0 && remainingAmount === 0) {
      lines.push({ accountCode: '2101', accountName: apLabel, debit: 0, credit: total });
    }
    return lines;
  }

  if (txKind === 'capital_in') {
    return [
      { accountCode: '1102', accountName: cashLabel, debit: total, credit: 0 },
      { accountCode: '3101', accountName: `3101 - ${category || 'Modal Disetor'}`, debit: 0, credit: total },
    ];
  }

  if (txKind === 'capital_return') {
    return [
      { accountCode: '3102', accountName: `3102 - ${category || 'Pengembalian Modal'}`, debit: total, credit: 0 },
      { accountCode: '1102', accountName: cashLabel, debit: 0, credit: total },
    ];
  }

  if (txKind === 'transfer') {
    return [
      { accountCode: '1102', accountName: `1102 - ${transferTargetAccount || 'Rekening Tujuan'}`, debit: total, credit: 0 },
      { accountCode: '1101', accountName: cashLabel, debit: 0, credit: total },
    ];
  }

  return [
    { accountCode: '5901', accountName: `5901 - ${category || 'Penyesuaian'}`, debit: total, credit: 0 },
    { accountCode: '1101', accountName: cashLabel, debit: 0, credit: total },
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
    const membership = await fetchDoc(deps.firestoreBase, `tenant_memberships/${tenantId}_${uid}`, idToken);
    if (!membership || membership.status !== 'active' || membership.tenantId !== tenantId) {
      res.status(403).json({ error: 'Akses ditolak: Anda bukan anggota aktif tenant ini.' });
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
        'income',
        'expense',
        'sale',
        'purchase',
        'capital_in',
        'capital_return',
        'transfer',
        'adjustment',
      ];
      const txKind: TxKind = validKinds.includes(body.txKind as TxKind) ? (body.txKind as TxKind) : 'expense';
      const category = String(body.category || '').trim();
      if (!category) {
        res.status(400).json({ error: 'Kategori transaksi wajib dipilih.' });
        return;
      }

      // Check financial period lock
      const periods = await fetchCollection(deps.firestoreBase, `tenants/${ctx.tenantId}/financial_periods`, ctx.idToken, 100);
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

      const existingTxs = await fetchCollection(deps.firestoreBase, `tenants/${ctx.tenantId}/transactions`, ctx.idToken, 200);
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
        txKind === 'income' || txKind === 'sale' || txKind === 'capital_in' ? 'income' : 'expense';
      const cashAccount = String(body.cashAccount || 'Kas Operasional').trim();
      const description =
        String(body.description || '').trim() ||
        `${txNumber} · ${category} (${computedItems.map((i) => `${i.productName} ${i.quantity} ${i.unit}`).join(', ')})`;

      // Check approval threshold from accounting_config if configured
      const masterItems = await fetchCollection(deps.firestoreBase, `tenants/${ctx.tenantId}/master_items`, ctx.idToken, 100);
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

      const txPayload: Record<string, unknown> = {
        tenantId: ctx.tenantId,
        createdBy: ctx.uid,
        txNumber,
        date: dateStr,
        type: ledgerType,
        txKind,
        category,
        subcategory: String(body.subcategory || txKind),
        ownerUid: String(body.ownerUid || ctx.uid),
        ownerName: String(body.ownerName || ctx.displayName),
        partyType: body.partyType || (txKind === 'sale' ? 'customer' : txKind === 'purchase' ? 'vendor' : 'other'),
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

      const writes: Array<Record<string, unknown>> = [];
      const existingDraft = body.draftTxId
        ? await fetchDoc(deps.firestoreBase, `tenants/${ctx.tenantId}/transactions/${txId}`, ctx.idToken)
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

      await commitWrites(deps.firestoreBase, ctx.idToken, writes);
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
      res.status(400).json({ error: err instanceof Error ? err.message : 'Gagal memproses transaksi.' });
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

      const tx = await fetchDoc(deps.firestoreBase, `tenants/${ctx.tenantId}/transactions/${txId}`, ctx.idToken);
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

      const txKind = String(tx.txKind || tx.type || 'expense') as TxKind;
      const isReceivable = txKind === 'sale' || txKind === 'income';
      const lines = isReceivable
        ? [
            { accountCode: '1101', accountName: `1101 - ${acc}`, debit: payAmt, credit: 0 },
            { accountCode: '1201', accountName: '1201 - Piutang Usaha', debit: 0, credit: payAmt },
          ]
        : [
            { accountCode: '2101', accountName: '2101 - Utang Usaha', debit: payAmt, credit: 0 },
            { accountCode: '1101', accountName: `1101 - ${acc}`, debit: 0, credit: payAmt },
          ];

      const jrnId = `jrn_pay_${Date.now().toString(36)}_${crypto.randomUUID().slice(0, 4)}`;
      const auditId = `taudit_${Date.now().toString(36)}_${crypto.randomUUID().slice(0, 6)}`;

      await commitWrites(deps.firestoreBase, ctx.idToken, [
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
      res.status(400).json({ error: err instanceof Error ? err.message : 'Gagal mencatat pembayaran.' });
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

      const tx = await fetchDoc(deps.firestoreBase, `tenants/${ctx.tenantId}/transactions/${txId}`, ctx.idToken);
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

      await commitWrites(deps.firestoreBase, ctx.idToken, [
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
      res.status(400).json({ error: err instanceof Error ? err.message : 'Gagal membatalkan transaksi.' });
    }
  });

  // 4. Non-Destructive Legacy Transaction Migration
  router.post('/migrate-legacy', deps.requireAuth, async (req: AccountingAuthedRequest, res: Response) => {
    try {
      const { tenantId, dryRun = false } = req.body as { tenantId?: string; dryRun?: boolean };
      const ctx = await verifyTenantMember(req, res, tenantId, ['tenant_super_admin', 'admin', 'finance']);
      if (!ctx) return;

      const txs = await fetchCollection(deps.firestoreBase, `tenants/${ctx.tenantId}/transactions`, ctx.idToken, 500);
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
        const writes: Array<Record<string, unknown>> = toMigrate.map(({ id, patch }) => ({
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

        await commitWrites(deps.firestoreBase, ctx.idToken, writes);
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
      res.status(400).json({ error: err instanceof Error ? err.message : 'Gagal menjalankan migrasi data.' });
    }
  });

  return router;
}
