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
import { sanitizeFirestorePayload } from '../lib/firestoreSanitize';
import { apiRequest, ApiRequestError, isApiBackendUnavailable } from './apiClient';

export type CrudCollectionName =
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

export class CrudDependencyConflictError extends Error {
  canSoftDeactivate: boolean;
  code = 'HAS_DEPENDENCIES';
  requestId?: string;
  constructor(message: string, canSoftDeactivate: boolean, requestId?: string) {
    super(message);
    this.name = 'CrudDependencyConflictError';
    this.canSoftDeactivate = canSoftDeactivate;
    this.requestId = requestId;
  }
}

function summarizeRecord(col: CrudCollectionName, data: Record<string, unknown>, fallbackId: string): string {
  const label =
    data.title ||
    data.name ||
    data.invoiceNumber ||
    data.poNumber ||
    data.txNumber ||
    data.reference ||
    data.batchCode ||
    data.category ||
    data.kumbung ||
    data.location ||
    data.employeeName ||
    data.product ||
    fallbackId ||
    col;
  return String(label).slice(0, 220);
}

function makeDocId(prefix: string): string {
  return `${prefix.slice(0, 4)}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

async function resolveCurrentMemberContext(tenantId: string): Promise<{
  uid: string;
  email: string;
  role: string;
}> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Sesi autentikasi tidak ditemukan. Silakan masuk kembali.');
  }
  const memSnap = await getDoc(doc(db, 'tenant_memberships', `${tenantId}_${user.uid}`));
  const role = memSnap.exists() ? String(memSnap.data().role || 'anggota') : 'anggota';
  return {
    uid: user.uid,
    email: user.email || String(memSnap.data()?.email || ''),
    role,
  };
}

function mapFirestoreFailure(err: unknown, fallback: string): Error {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  if (msg.includes('permission-denied') || msg.includes('PERMISSION_DENIED')) {
    return new Error(
      'Akses ditolak oleh Firestore Security Rules. Pastikan role Anda memiliki izin dan langganan workspace masih aktif.',
    );
  }
  return new Error(msg || fallback);
}

async function saveCrudRecordDirectFirestore(params: {
  tenantId: string;
  collection: CrudCollectionName;
  docId?: string;
  payload: Record<string, unknown>;
}): Promise<{ success: boolean; docId: string; mode: 'create' | 'edit' }> {
  const ctx = await resolveCurrentMemberContext(params.tenantId);
  const isEditIntent = Boolean(params.docId);
  const docId = params.docId || makeDocId(params.collection);
  const targetRef = doc(db, 'tenants', params.tenantId, params.collection, docId);

  const existingSnap = isEditIntent ? await getDoc(targetRef) : null;
  if (isEditIntent && !existingSnap?.exists()) {
    throw new Error('Data yang ingin diubah tidak ditemukan atau sudah dihapus.');
  }
  const existingData = existingSnap?.exists() ? (existingSnap.data() as Record<string, unknown>) : null;

  const clean = sanitizeFirestorePayload({ ...params.payload });
  delete clean.id;
  delete clean.tenantId;
  delete clean.createdBy;
  delete clean.createdAt;
  delete clean.updatedAt;

  const batch = writeBatch(db);

  if (existingData) {
    batch.update(targetRef, {
      ...clean,
      tenantId: params.tenantId,
      updatedAt: serverTimestamp(),
    });
  } else {
    batch.set(targetRef, {
      ...clean,
      tenantId: params.tenantId,
      createdBy: ctx.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  // Keep inventory stock synchronized atomically when creating an inventory_movements record
  if (params.collection === 'inventory_movements' && !existingData && typeof clean.itemId === 'string' && clean.itemId) {
    const itemRef = doc(db, 'tenants', params.tenantId, 'inventory_items', clean.itemId);
    const itemSnap = await getDoc(itemRef);
    if (itemSnap.exists()) {
      const curStock = Number(itemSnap.data().currentStock || 0);
      const qty = Number(clean.quantity ?? clean.qty ?? 0);
      const mType = String(clean.movementType || 'in');
      const nextStock =
        mType === 'in'
          ? curStock + qty
          : mType === 'out' || mType === 'damage'
            ? Math.max(0, curStock - qty)
            : mType === 'adjustment'
              ? Math.max(0, curStock + qty)
              : qty;
      batch.update(itemRef, {
        currentStock: nextStock,
        updatedAt: serverTimestamp(),
      });
    }
  }

  const auditId = `aud_crud_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  batch.set(doc(db, 'tenants', params.tenantId, 'audit_logs', auditId), {
    tenantId: params.tenantId,
    actorUid: ctx.uid,
    actorEmail: ctx.email,
    role: ctx.role,
    module: `CRUD (${params.collection})`,
    action: existingData ? 'UPDATE_RECORD' : 'CREATE_RECORD',
    beforeValue: existingData ? summarizeRecord(params.collection, existingData, docId) : 'new',
    afterValue: summarizeRecord(params.collection, clean, docId),
    reason: existingData ? `Pembaruan data ${params.collection}` : `Penambahan data ${params.collection}`,
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    return { success: true, docId, mode: existingData ? 'edit' : 'create' };
  } catch (err) {
    throw mapFirestoreFailure(err, 'Gagal menyimpan data ke Firestore.');
  }
}

async function toggleCrudRecordStatusDirectFirestore(params: {
  tenantId: string;
  collection: CrudCollectionName;
  docId: string;
  active: boolean;
  status?: string;
  reason?: string;
}): Promise<{ success: boolean; docId: string; active: boolean; status: string }> {
  const ctx = await resolveCurrentMemberContext(params.tenantId);
  const targetRef = doc(db, 'tenants', params.tenantId, params.collection, params.docId);
  const existingSnap = await getDoc(targetRef);
  if (!existingSnap.exists()) {
    throw new Error('Data tidak ditemukan atau sudah dihapus.');
  }
  const existing = existingSnap.data() as Record<string, unknown>;
  const usesActiveBool =
    typeof existing.active === 'boolean' ||
    ['customers', 'inventory_items', 'employees', 'suppliers', 'master_items'].includes(params.collection);

  const nextStatus =
    typeof params.status === 'string' && params.status.trim()
      ? params.status.trim().slice(0, 30)
      : params.active
        ? 'active'
        : 'inactive';

  const patch = usesActiveBool
    ? { active: params.active, updatedAt: serverTimestamp() }
    : { status: nextStatus, updatedAt: serverTimestamp() };

  const batch = writeBatch(db);
  batch.update(targetRef, patch);

  const auditId = `aud_sts_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  batch.set(doc(db, 'tenants', params.tenantId, 'audit_logs', auditId), {
    tenantId: params.tenantId,
    actorUid: ctx.uid,
    actorEmail: ctx.email,
    role: ctx.role,
    module: `CRUD (${params.collection})`,
    action: params.active ? 'ACTIVATE_RECORD' : 'DEACTIVATE_RECORD',
    beforeValue: `${summarizeRecord(params.collection, existing, params.docId)} (${usesActiveBool ? String(existing.active) : String(existing.status || '-')})`,
    afterValue: `${summarizeRecord(params.collection, existing, params.docId)} (${usesActiveBool ? String(params.active) : nextStatus})`,
    reason: (params.reason || (params.active ? `Aktifkan data ${params.collection}` : `Nonaktifkan data ${params.collection}`)).slice(0, 280),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    return {
      success: true,
      docId: params.docId,
      active: params.active,
      status: nextStatus,
    };
  } catch (err) {
    throw mapFirestoreFailure(err, 'Gagal memperbarui status aktif data.');
  }
}

async function checkDirectDependenciesBeforeDelete(
  tenantId: string,
  col: CrudCollectionName,
  docId: string,
  existing: Record<string, unknown>,
): Promise<{ blocked: boolean; reason?: string; canSoftDeactivate?: boolean }> {
  if (col === 'transactions' && existing.status === 'posted') {
    return {
      blocked: true,
      canSoftDeactivate: false,
      reason:
        'Transaksi berstatus Posted tidak boleh dihapus permanen demi integritas pembukuan. Gunakan tombol Reversal (Jurnal Balik).',
    };
  }
  if (col === 'journal_entries' && existing.entryType === 'auto' && existing.status === 'posted') {
    return {
      blocked: true,
      canSoftDeactivate: false,
      reason: 'Jurnal otomatis dari transaksi tidak dapat dihapus langsung. Lakukan Reversal pada Daftar Transaksi.',
    };
  }
  if (col === 'financial_periods' && (existing.status === 'closed' || existing.status === 'locked')) {
    return {
      blocked: true,
      canSoftDeactivate: false,
      reason: 'Periode akuntansi yang sudah dikunci (Locked/Closed) tidak dapat dihapus.',
    };
  }
  if (col === 'profit_sharing' && (existing.status === 'approved' || existing.status === 'distributed')) {
    return {
      blocked: true,
      canSoftDeactivate: false,
      reason: 'Siklus bagi hasil yang sudah disetujui/dibagikan tidak boleh dihapus demi jejak audit investor.',
    };
  }
  if (col === 'customers') {
    const snap = await getDocs(query(collection(db, 'tenants', tenantId, 'sales'), limit(200)));
    const custName = String(existing.name || '').trim().toLowerCase();
    const count = snap.docs.filter((d) => {
      const s = d.data();
      return s.customerId === docId || (custName && String(s.customerName || '').trim().toLowerCase() === custName);
    }).length;
    if (count > 0) {
      return {
        blocked: true,
        canSoftDeactivate: true,
        reason: `Pelanggan ini masih terhubung dengan ${count} faktur penjualan. Nonaktifkan pelanggan agar histori faktur tetap utuh.`,
      };
    }
  }
  if (col === 'employees') {
    const snap = await getDocs(query(collection(db, 'tenants', tenantId, 'attendance_payroll'), limit(200)));
    const empName = String(existing.name || '').trim().toLowerCase();
    const count = snap.docs.filter((d) => {
      const p = d.data();
      return p.employeeId === docId || (empName && String(p.employeeName || '').trim().toLowerCase() === empName);
    }).length;
    if (count > 0) {
      return {
        blocked: true,
        canSoftDeactivate: true,
        reason: `Pekerja ini memiliki ${count} catatan absensi/upah. Nonaktifkan pekerja alih-alih menghapus historinya.`,
      };
    }
  }
  if (col === 'suppliers') {
    const snap = await getDocs(query(collection(db, 'tenants', tenantId, 'purchase_orders'), limit(200)));
    const supName = String(existing.name || '').trim().toLowerCase();
    const count = snap.docs.filter((d) => {
      const p = d.data();
      return p.supplierId === docId || (supName && String(p.supplierName || '').trim().toLowerCase() === supName);
    }).length;
    if (count > 0) {
      return {
        blocked: true,
        canSoftDeactivate: true,
        reason: `Supplier masih terhubung dengan ${count} Purchase Order. Nonaktifkan supplier sebagai gantinya.`,
      };
    }
  }
  return { blocked: false };
}

async function deleteCrudRecordDirectFirestore(params: {
  tenantId: string;
  collection: CrudCollectionName;
  docId: string;
  mode?: 'hard' | 'soft';
  reason?: string;
}): Promise<{ success: boolean; docId: string; mode: 'hard' | 'soft' }> {
  const ctx = await resolveCurrentMemberContext(params.tenantId);
  const mode = params.mode === 'soft' ? 'soft' : 'hard';
  const targetRef = doc(db, 'tenants', params.tenantId, params.collection, params.docId);
  const existingSnap = await getDoc(targetRef);
  if (!existingSnap.exists()) {
    throw new Error('Data tidak ditemukan atau sudah dihapus.');
  }
  const existing = existingSnap.data() as Record<string, unknown>;

  if (mode === 'hard') {
    const dep = await checkDirectDependenciesBeforeDelete(params.tenantId, params.collection, params.docId, existing);
    if (dep.blocked) {
      throw new CrudDependencyConflictError(
        dep.reason || 'Data masih memiliki relasi aktif.',
        Boolean(dep.canSoftDeactivate),
      );
    }
  }

  const batch = writeBatch(db);
  if (mode === 'soft') {
    const usesActiveBool =
      typeof existing.active === 'boolean' ||
      ['customers', 'inventory_items', 'employees', 'suppliers', 'master_items'].includes(params.collection);
    batch.update(
      targetRef,
      usesActiveBool
        ? { active: false, updatedAt: serverTimestamp() }
        : { status: 'inactive', updatedAt: serverTimestamp() },
    );
  } else {
    batch.delete(targetRef);
  }

  const auditId = `aud_del_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  batch.set(doc(db, 'tenants', params.tenantId, 'audit_logs', auditId), {
    tenantId: params.tenantId,
    actorUid: ctx.uid,
    actorEmail: ctx.email,
    role: ctx.role,
    module: `CRUD (${params.collection})`,
    action: mode === 'soft' ? 'SOFT_DEACTIVATE_RECORD' : 'DELETE_RECORD',
    beforeValue: summarizeRecord(params.collection, existing, params.docId),
    afterValue: mode === 'soft' ? 'inactive' : 'deleted',
    reason: (params.reason || (mode === 'soft' ? `Nonaktifkan data ${params.collection}` : `Hapus data ${params.collection}`)).slice(0, 280),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    return { success: true, docId: params.docId, mode };
  } catch (err) {
    throw mapFirestoreFailure(err, mode === 'soft' ? 'Gagal menonaktifkan data.' : 'Gagal menghapus data.');
  }
}

export async function saveCrudRecord(params: {
  tenantId: string;
  collection: CrudCollectionName;
  docId?: string;
  payload: Record<string, unknown>;
  idempotencyKey?: string;
}): Promise<{ success: boolean; docId: string; mode: 'create' | 'edit' }> {
  try {
    const data = await apiRequest<{
      success?: boolean;
      docId?: string;
      mode?: 'create' | 'edit';
    }>('/api/crud/save', {
      method: 'POST',
      body: {
        tenantId: params.tenantId,
        collection: params.collection,
        docId: params.docId,
        payload: params.payload,
        idempotencyKey: params.idempotencyKey,
      },
      fallbackErrorMessage: params.docId
        ? 'Gagal memperbarui data di database.'
        : 'Gagal menyimpan data baru ke database.',
    });

    return {
      success: Boolean(data.success),
      docId: String(data.docId || params.docId || ''),
      mode: data.mode || (params.docId ? 'edit' : 'create'),
    };
  } catch (err) {
    if (isApiBackendUnavailable(err)) {
      return saveCrudRecordDirectFirestore(params);
    }
    throw err;
  }
}

export async function toggleCrudRecordStatus(params: {
  tenantId: string;
  collection: CrudCollectionName;
  docId: string;
  active: boolean;
  status?: string;
  reason?: string;
}): Promise<{ success: boolean; docId: string; active: boolean; status: string }> {
  try {
    const data = await apiRequest<{
      success?: boolean;
      docId?: string;
      active?: boolean;
      status?: string;
    }>('/api/crud/toggle-status', {
      method: 'POST',
      body: {
        tenantId: params.tenantId,
        collection: params.collection,
        docId: params.docId,
        active: params.active,
        status: params.status,
        reason: params.reason,
      },
      fallbackErrorMessage: params.active
        ? 'Gagal mengaktifkan data di database.'
        : 'Gagal menonaktifkan data di database.',
    });

    return {
      success: Boolean(data.success),
      docId: String(data.docId || params.docId),
      active: typeof data.active === 'boolean' ? data.active : params.active,
      status: String(data.status || (params.active ? 'active' : 'inactive')),
    };
  } catch (err) {
    if (isApiBackendUnavailable(err)) {
      return toggleCrudRecordStatusDirectFirestore(params);
    }
    throw err;
  }
}

export async function deleteCrudRecord(params: {
  tenantId: string;
  collection: CrudCollectionName;
  docId: string;
  mode?: 'hard' | 'soft';
  reason?: string;
}): Promise<{ success: boolean; docId: string; mode: 'hard' | 'soft' }> {
  try {
    const data = await apiRequest<{
      success?: boolean;
      docId?: string;
      mode?: 'hard' | 'soft';
    }>('/api/crud/delete', {
      method: 'POST',
      body: {
        tenantId: params.tenantId,
        collection: params.collection,
        docId: params.docId,
        mode: params.mode || 'hard',
        reason: params.reason,
      },
      fallbackErrorMessage:
        params.mode === 'soft'
          ? 'Gagal menonaktifkan data di database.'
          : 'Gagal menghapus data dari database.',
    });

    return {
      success: Boolean(data.success),
      docId: String(data.docId || params.docId),
      mode: data.mode || params.mode || 'hard',
    };
  } catch (err) {
    if (err instanceof ApiRequestError && err.status === 409 && err.code === 'HAS_DEPENDENCIES') {
      throw new CrudDependencyConflictError(
        err.message,
        Boolean(err.details?.canSoftDeactivate),
        err.requestId,
      );
    }
    if (isApiBackendUnavailable(err)) {
      return deleteCrudRecordDirectFirestore(params);
    }
    throw err;
  }
}
