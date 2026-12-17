import { apiRequest, ApiRequestError } from './apiClient';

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

export async function saveCrudRecord(params: {
  tenantId: string;
  collection: CrudCollectionName;
  docId?: string;
  payload: Record<string, unknown>;
  idempotencyKey?: string;
}): Promise<{ success: boolean; docId: string; mode: 'create' | 'edit' }> {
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
}

export async function toggleCrudRecordStatus(params: {
  tenantId: string;
  collection: CrudCollectionName;
  docId: string;
  active: boolean;
  status?: string;
  reason?: string;
}): Promise<{ success: boolean; docId: string; active: boolean; status: string }> {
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
    throw err;
  }
}
