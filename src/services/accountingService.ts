import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import { auth, db } from '../firebase';
import { apiRequest, isApiBackendUnavailable } from './apiClient';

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

  if (txKind === 'receivable_collection') {
    const drCode = debitAccountCode || '1101';
    const crCode = creditAccountCode || '1201';
    return [
      { accountCode: drCode, accountName: `${drCode} - ${cashAccount || debitAccountName || 'Kas / Bank Usaha'}`, debit: total, credit: 0 },
      { accountCode: crCode, accountName: `${crCode} - ${creditAccountName || 'Piutang Usaha / Kasbon'}`, debit: 0, credit: total },
    ];
  }

  if (txKind === 'debt_payment') {
    const drCode = debitAccountCode || '2101';
    const crCode = creditAccountCode || '1101';
    return [
      { accountCode: drCode, accountName: `${drCode} - ${debitAccountName || 'Utang Usaha / Titip Jual'}`, debit: total, credit: 0 },
      { accountCode: crCode, accountName: `${crCode} - ${cashAccount || creditAccountName || 'Kas / Bank Usaha'}`, debit: 0, credit: total },
    ];
  }

  if (txKind === 'cash_advance') {
    const drCode = debitAccountCode || '1202';
    const crCode = creditAccountCode || '1101';
    return [
      { accountCode: drCode, accountName: `${drCode} - ${debitAccountName || 'Piutang Kasbon Pemilik'}`, debit: total, credit: 0 },
      { accountCode: crCode, accountName: `${crCode} - ${cashAccount || creditAccountName || 'Kas / Bank Usaha'}`, debit: 0, credit: total },
    ];
  }

  if (txKind === 'capex') {
    const drCode = debitAccountCode || '1501';
    const lines: Array<{ accountCode: string; accountName: string; debit: number; credit: number }> = [
      { accountCode: drCode, accountName: `${drCode} - ${debitAccountName || `CAPEX (${category})`}`, debit: total, credit: 0 },
    ];
    if (paidAmount > 0) lines.push({ accountCode: creditAccountCode || '1101', accountName: cashLabel, debit: 0, credit: paidAmount });
    if (remainingAmount > 0) lines.push({ accountCode: '2101', accountName: apLabel, debit: 0, credit: remainingAmount });
    if (paidAmount === 0 && remainingAmount === 0) lines.push({ accountCode: '2101', accountName: apLabel, debit: 0, credit: total });
    return lines;
  }

  if (txKind === 'opex' || txKind === 'expense' || txKind === 'purchase') {
    const expCode = debitAccountCode || (txKind === 'purchase' ? '5101' : '5201');
    const lines: Array<{ accountCode: string; accountName: string; debit: number; credit: number }> = [
      { accountCode: expCode, accountName: `${expCode} - ${category}`, debit: total, credit: 0 },
    ];
    if (paidAmount > 0) lines.push({ accountCode: creditAccountCode || '1101', accountName: cashLabel, debit: 0, credit: paidAmount });
    if (remainingAmount > 0) lines.push({ accountCode: '2101', accountName: apLabel, debit: 0, credit: remainingAmount });
    if (paidAmount === 0 && remainingAmount === 0) lines.push({ accountCode: '2101', accountName: apLabel, debit: 0, credit: total });
    return lines;
  }

  if (txKind === 'capital_in') {
    const crCode = creditAccountCode || '3101';
    return [
      { accountCode: modalCashCode, accountName: modalCashLabel, debit: total, credit: 0 },
      { accountCode: crCode, accountName: `${crCode} - ${creditAccountName || category || 'Modal Disetor Pemilik'}`, debit: 0, credit: total },
    ];
  }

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

  const drCode = debitAccountCode || '5901';
  const crCode = creditAccountCode || '1101';
  return [
    { accountCode: drCode, accountName: `${drCode} - ${debitAccountName || category || 'Penyesuaian Rekonsiliasi'}`, debit: total, credit: 0 },
    { accountCode: crCode, accountName: `${crCode} - ${creditAccountName || cashAccount || 'Akun Penyeimbang / Kas'}`, debit: 0, credit: total },
  ];
}

async function resolveMemberCtx(tenantId: string) {
  const user = auth.currentUser;
  if (!user) throw new Error('Sesi autentikasi tidak ditemukan. Silakan masuk kembali.');
  const memSnap = await getDoc(doc(db, 'tenant_memberships', `${tenantId}_${user.uid}`));
  const memData = memSnap.exists() ? memSnap.data() : {};
  return {
    uid: user.uid,
    email: user.email || String(memData.email || ''),
    displayName: String(memData.displayName || user.displayName || user.email || 'Pengguna'),
    role: String(memData.role || 'anggota'),
  };
}

export async function commitTransactionWithFallback(body: Record<string, unknown>): Promise<{
  ok?: boolean;
  deduplicated?: boolean;
  transactionId?: string;
  txNumber?: string;
  status?: string;
  journalId?: string | null;
  total?: number;
}> {
  try {
    return await apiRequest('/api/accounting/transactions/commit', {
      method: 'POST',
      body,
      fallbackErrorMessage: 'Gagal menyimpan transaksi dan jurnal akuntansi.',
    });
  } catch (err) {
    if (!isApiBackendUnavailable(err)) throw err;

    const tenantId = String(body.tenantId || '').trim();
    const ctx = await resolveMemberCtx(tenantId);
    const dateStr = String(body.date || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      throw new Error('Format tanggal wajib YYYY-MM-DD.');
    }

    const txKind = String(body.txKind || 'opex') as TxKind;
    const category = String(body.category || '').trim();
    if (!category) throw new Error('Kategori transaksi wajib dipilih.');

    // Period lock check
    const periodsSnap = await getDocs(query(collection(db, 'tenants', tenantId, 'financial_periods'), limit(100)));
    const locked = periodsSnap.docs
      .map((d) => d.data())
      .find((p) => p.status === 'locked' && dateStr >= String(p.startDate || '') && dateStr <= String(p.endDate || ''));
    if (locked && !body.saveAsDraft && txKind !== 'adjustment') {
      throw new Error(`Periode akuntansi "${locked.periodName}" sudah terkunci.`);
    }

    const rawItems = Array.isArray(body.items) ? (body.items as Array<Record<string, unknown>>) : [];
    if (rawItems.length === 0) throw new Error('Minimal 1 item produk/layanan diperlukan.');

    const computedItems = rawItems.map((it) => {
      const qty = Number(it.quantity || 0);
      const price = Number(it.unitPrice || 0);
      return {
        itemId: String(it.itemId || ''),
        productName: String(it.productName || '').trim(),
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
    if (total <= 0) throw new Error('Total transaksi harus lebih dari 0.');

    let paymentStatus = String(body.paymentStatus || 'paid') as 'unpaid' | 'partial' | 'paid' | 'overdue';
    let paidAmount = roundMoney(Number(body.paidAmount ?? (paymentStatus === 'paid' ? total : 0)));
    if (paymentStatus === 'paid') paidAmount = total;
    if (paymentStatus === 'unpaid' || paymentStatus === 'overdue') paidAmount = 0;
    const remainingAmount = roundMoney(Math.max(0, total - paidAmount));

    const idempotencyKey =
      typeof body.idempotencyKey === 'string' && body.idempotencyKey
        ? body.idempotencyKey
        : `idem_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;

    const draftTxId = typeof body.draftTxId === 'string' && body.draftTxId ? body.draftTxId : '';
    const txId = draftTxId || `tx_${idempotencyKey.slice(0, 28)}`;
    const txNumber =
      String(body.txNumber || '').trim() || `TRX-${dateStr.replace(/-/g, '')}-${txId.slice(-5).toUpperCase()}`;

    const resolvedTxTypeCode =
      String(body.txTypeCode || '').trim().toUpperCase() || TX_KIND_DEFAULT_CODE[txKind] || 'OPX';
    const resolvedTxTypeId = String(body.txTypeId || '') || `txtype_${resolvedTxTypeCode}`;
    const ledgerType: 'income' | 'expense' =
      txKind === 'income' || txKind === 'sale' || txKind === 'capital_in' || txKind === 'receivable_collection'
        ? 'income'
        : 'expense';
    const cashAccount = String(body.cashAccount || 'Kas Operasional').trim();
    const description =
      String(body.description || '').trim() ||
      `${txNumber} · ${category} (${computedItems.map((i) => `${i.productName} ${i.quantity} ${i.unit}`).join(', ')})`;

    const finalStatus = body.saveAsDraft ? 'draft' : 'posted';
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

    const txRef = doc(db, 'tenants', tenantId, 'transactions', txId);
    const existingSnap = draftTxId ? await getDoc(txRef) : null;

    const txPayload = {
      tenantId,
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
      partyType: String(body.partyType || 'other'),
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
      classification: String(body.classification || 'actual'),
      cycle: String(body.cycle || '').trim() || dateStr.slice(0, 7),
      status: finalStatus,
      idempotencyKey,
      linkedJournalId: finalStatus === 'posted' ? journalId : '',
    };

    const batch = writeBatch(db);
    if (existingSnap?.exists()) {
      batch.update(txRef, { ...txPayload, updatedAt: serverTimestamp() });
    } else {
      batch.set(txRef, {
        ...txPayload,
        createdBy: ctx.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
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
        transferTargetAccount: String(body.transferTargetAccount || ''),
      });
      const debitTotal = roundMoney(lines.reduce((s, l) => s + l.debit, 0));
      const creditTotal = roundMoney(lines.reduce((s, l) => s + l.credit, 0));
      batch.set(doc(db, 'tenants', tenantId, 'journal_entries', journalId), {
        tenantId,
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
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const auditId = `taudit_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    batch.set(doc(db, 'tenants', tenantId, 'audit_logs', auditId), {
      tenantId,
      actorUid: ctx.uid,
      actorEmail: ctx.email,
      role: ctx.role,
      module: 'Akuntansi',
      action: finalStatus === 'draft' ? 'SAVE_TX_DRAFT' : 'COMMIT_STRUCTURED_TX',
      beforeValue: '-',
      afterValue: `${txNumber} ${txKind} ${category} Rp ${total.toLocaleString('id-ID')} (${finalStatus})`,
      reason: `Status Bayar: ${paymentStatus}, Item: ${computedItems.length}`,
      createdAt: serverTimestamp(),
    });

    await batch.commit();
    return {
      ok: true,
      transactionId: txId,
      txNumber,
      status: finalStatus,
      journalId: finalStatus === 'posted' ? journalId : null,
      total,
    };
  }
}

export async function recordTransactionPaymentWithFallback(body: {
  tenantId: string;
  txId: string;
  amount: number;
  date?: string;
  method?: string;
  cashAccount?: string;
  notes?: string;
}): Promise<{ ok?: boolean }> {
  try {
    return await apiRequest('/api/accounting/transactions/payment', {
      method: 'POST',
      body,
      fallbackErrorMessage: 'Gagal mencatat pembayaran transaksi.',
    });
  } catch (err) {
    if (!isApiBackendUnavailable(err)) throw err;

    const ctx = await resolveMemberCtx(body.tenantId);
    const txRef = doc(db, 'tenants', body.tenantId, 'transactions', body.txId);
    const txSnap = await getDoc(txRef);
    if (!txSnap.exists() || txSnap.data().status !== 'posted') {
      throw new Error('Transaksi posted tidak ditemukan.');
    }
    const tx = txSnap.data();
    const total = roundMoney(Number(tx.amount || 0));
    const prevPaid = roundMoney(Number(tx.paidAmount || 0));
    const payAmt = roundMoney(Number(body.amount || 0));
    const remainingBefore = roundMoney(Math.max(0, total - prevPaid));
    if (payAmt <= 0 || payAmt > remainingBefore + 0.01) {
      throw new Error(`Nominal pembayaran harus antara 1 dan sisa tagihan (Rp ${remainingBefore.toLocaleString('id-ID')}).`);
    }

    const nextPaid = roundMoney(Math.min(total, prevPaid + payAmt));
    const nextRemaining = roundMoney(Math.max(0, total - nextPaid));
    const nextPayStatus = nextRemaining <= 0.01 ? 'paid' : 'partial';
    const payDate = String(body.date || new Date().toISOString().slice(0, 10)).slice(0, 10);
    const acc = String(body.cashAccount || tx.cashAccount || 'Kas Operasional');
    const existingPayments = Array.isArray(tx.payments) ? tx.payments : [];
    const newEntry = {
      paymentId: `pay_${Date.now().toString(36)}`,
      date: payDate,
      amount: payAmt,
      method: String(body.method || 'Transfer Bank'),
      cashAccount: acc,
      notes: String(body.notes || 'Pelunasan bertahap'),
      recordedBy: ctx.email,
    };

    const txKind = String(tx.txKind || tx.type || 'opex');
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

    const batch = writeBatch(db);
    batch.update(txRef, {
      paidAmount: nextPaid,
      remainingAmount: nextRemaining,
      paymentStatus: nextPayStatus,
      payments: [...existingPayments, newEntry],
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'tenants', body.tenantId, 'journal_entries', `jrn_pay_${Date.now().toString(36)}`), {
      tenantId: body.tenantId,
      createdBy: ctx.uid,
      date: payDate,
      reference: `PAY-${String(tx.txNumber || body.txId).slice(-8)}`,
      description: `Pembayaran ${isReceivable ? 'Piutang' : 'Utang'}: ${tx.description}`,
      entryType: 'auto',
      status: 'posted',
      debitTotal: payAmt,
      creditTotal: payAmt,
      lines,
      linkedTxId: body.txId,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'tenants', body.tenantId, 'audit_logs', `taudit_${Date.now().toString(36)}`), {
      tenantId: body.tenantId,
      actorUid: ctx.uid,
      actorEmail: ctx.email,
      role: ctx.role,
      module: 'Akuntansi',
      action: 'RECORD_PAYMENT_SETTLEMENT',
      beforeValue: `Sisa Rp ${remainingBefore.toLocaleString('id-ID')}`,
      afterValue: `Bayar Rp ${payAmt.toLocaleString('id-ID')} -> Status ${nextPayStatus}`,
      reason: newEntry.notes,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
    return { ok: true };
  }
}

export async function reverseTransactionWithFallback(body: {
  tenantId: string;
  txId: string;
  reason?: string;
}): Promise<{ ok?: boolean }> {
  try {
    return await apiRequest('/api/accounting/transactions/reverse', {
      method: 'POST',
      body,
      fallbackErrorMessage: 'Gagal melakukan reversal transaksi.',
    });
  } catch (err) {
    if (!isApiBackendUnavailable(err)) throw err;

    const ctx = await resolveMemberCtx(body.tenantId);
    const txRef = doc(db, 'tenants', body.tenantId, 'transactions', body.txId);
    const txSnap = await getDoc(txRef);
    if (!txSnap.exists()) throw new Error('Transaksi tidak ditemukan.');
    const tx = txSnap.data();
    if (tx.status === 'reversed') throw new Error('Transaksi sudah pernah direversal.');

    const amount = roundMoney(Number(tx.amount || 0));
    const today = new Date().toISOString().slice(0, 10);
    const batch = writeBatch(db);
    batch.update(txRef, { status: 'reversed', updatedAt: serverTimestamp() });
    batch.set(doc(db, 'tenants', body.tenantId, 'journal_entries', `jrn_rev_${Date.now().toString(36)}`), {
      tenantId: body.tenantId,
      createdBy: ctx.uid,
      date: today,
      reference: `REV-${String(tx.txNumber || body.txId).slice(-8)}`,
      description: `Reversal transaksi ${tx.txNumber || body.txId}: ${tx.description}`,
      entryType: 'correcting',
      status: 'posted',
      debitTotal: amount,
      creditTotal: amount,
      lines: [
        { accountCode: 'REV-D', accountName: `Koreksi ${tx.cashAccount || 'Kas'}`, debit: amount, credit: 0 },
        { accountCode: 'REV-C', accountName: `Koreksi ${tx.category || 'Transaksi'}`, debit: 0, credit: amount },
      ],
      linkedTxId: body.txId,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'tenants', body.tenantId, 'audit_logs', `taudit_${Date.now().toString(36)}`), {
      tenantId: body.tenantId,
      actorUid: ctx.uid,
      actorEmail: ctx.email,
      role: ctx.role,
      module: 'Akuntansi',
      action: 'REVERSE_TRANSACTION',
      beforeValue: `${tx.txNumber || body.txId} Rp ${amount.toLocaleString('id-ID')}`,
      afterValue: 'reversed + correcting journal',
      reason: String(body.reason || 'Koreksi jurnal akuntansi'),
      createdAt: serverTimestamp(),
    });
    await batch.commit();
    return { ok: true };
  }
}
