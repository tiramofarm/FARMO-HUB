import { auth } from '../firebase';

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
  constructor(message: string, canSoftDeactivate: boolean) {
    super(message);
    this.name = 'CrudDependencyConflictError';
    this.canSoftDeactivate = canSoftDeactivate;
  }
}

async function getBearerToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Sesi autentikasi tidak ditemukan. Silakan login kembali.');
  }
  return user.getIdToken();
}

export async function saveCrudRecord(params: {
  tenantId: string;
  collection: CrudCollectionName;
  docId?: string;
  payload: Record<string, unknown>;
  idempotencyKey?: string;
}): Promise<{ success: boolean; docId: string; mode: 'create' | 'edit' }> {
  const token = await getBearerToken();
  const res = await fetch('/api/crud/save', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      tenantId: params.tenantId,
      collection: params.collection,
      docId: params.docId,
      payload: params.payload,
      idempotencyKey: params.idempotencyKey,
    }),
  });

  const data = (await res.json().catch(() => ({}))) as {
    error?: string;
    success?: boolean;
    docId?: string;
    mode?: 'create' | 'edit';
  };

  if (!res.ok) {
    throw new Error(data.error || 'Terjadi kesalahan. Data tidak dapat diproses.');
  }

  return {
    success: Boolean(data.success),
    docId: String(data.docId || params.docId || ''),
    mode: data.mode || (params.docId ? 'edit' : 'create'),
  };
}

export async function deleteCrudRecord(params: {
  tenantId: string;
  collection: CrudCollectionName;
  docId: string;
  mode?: 'hard' | 'soft';
  reason?: string;
}): Promise<{ success: boolean; docId: string; mode: 'hard' | 'soft' }> {
  const token = await getBearerToken();
  const res = await fetch('/api/crud/delete', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      tenantId: params.tenantId,
      collection: params.collection,
      docId: params.docId,
      mode: params.mode || 'hard',
      reason: params.reason,
    }),
  });

  const data = (await res.json().catch(() => ({}))) as {
    error?: string;
    code?: string;
    canSoftDeactivate?: boolean;
    success?: boolean;
    docId?: string;
    mode?: 'hard' | 'soft';
  };

  if (!res.ok) {
    if (res.status === 409 && data.code === 'HAS_DEPENDENCIES') {
      throw new CrudDependencyConflictError(
        data.error || 'Data masih digunakan oleh catatan lain.',
        Boolean(data.canSoftDeactivate),
      );
    }
    throw new Error(data.error || 'Terjadi kesalahan. Data tidak dapat dihapus.');
  }

  return {
    success: Boolean(data.success),
    docId: String(data.docId || params.docId),
    mode: data.mode || params.mode || 'hard',
  };
}
