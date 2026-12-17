import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { generateDocId } from '../lib/formatters';
import { sanitizeFirestorePayload } from '../lib/firestoreSanitize';

export type TenantSubcollection =
  | 'master_items'
  | 'transactions'
  | 'journal_entries'
  | 'opex_budgets'
  | 'assets'
  | 'baglog_batches'
  | 'production_records'
  | 'climate_records'
  | 'employees'
  | 'attendance_payroll'
  | 'customers'
  | 'sales'
  | 'suppliers'
  | 'inventory_items'
  | 'inventory_movements'
  | 'purchase_orders'
  | 'investors'
  | 'profit_sharing'
  | 'simulations'
  | 'tasks'
  | 'approvals'
  | 'notifications'
  | 'documents'
  | 'financial_periods'
  | 'invitations'
  | 'audit_logs'
  | 'backup_connections'
  | 'backup_schedules'
  | 'backup_history'
  | 'restore_jobs';

export async function listTenantDocs<T>(
  tenantId: string,
  subCol: TenantSubcollection,
  maxRows = 200
): Promise<T[]> {
  const path = `tenants/${tenantId}/${subCol}`;
  try {
    const q = query(collection(db, 'tenants', tenantId, subCol), limit(maxRows));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as T);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createTenantDoc<T extends Record<string, unknown>>(
  tenantId: string,
  subCol: TenantSubcollection,
  uid: string,
  prefix: string,
  payload: T,
  customId?: string
): Promise<string> {
  const docId = customId || generateDocId(prefix);
  const path = `tenants/${tenantId}/${subCol}/${docId}`;
  const cleanPayload = sanitizeFirestorePayload(payload);
  try {
    await setDoc(doc(db, 'tenants', tenantId, subCol, docId), {
      ...cleanPayload,
      tenantId,
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return docId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateTenantDoc(
  tenantId: string,
  subCol: TenantSubcollection,
  docId: string,
  patch: Record<string, unknown>
): Promise<void> {
  const path = `tenants/${tenantId}/${subCol}/${docId}`;
  const cleanPatch = sanitizeFirestorePayload(patch);
  try {
    await updateDoc(doc(db, 'tenants', tenantId, subCol, docId), {
      ...cleanPatch,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteTenantDoc(
  tenantId: string,
  subCol: TenantSubcollection,
  docId: string
): Promise<void> {
  const path = `tenants/${tenantId}/${subCol}/${docId}`;
  try {
    await deleteDoc(doc(db, 'tenants', tenantId, subCol, docId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function resetTenantOperationalData(
  tenantId: string,
  subCollections: TenantSubcollection[]
): Promise<number> {
  let deletedCount = 0;
  for (const subCol of subCollections) {
    const path = `tenants/${tenantId}/${subCol}`;
    try {
      const snap = await getDocs(query(collection(db, 'tenants', tenantId, subCol), limit(300)));
      if (snap.empty) continue;
      const batch = writeBatch(db);
      for (const d of snap.docs) {
        if (d.id === 'seed_sentinel') continue;
        batch.delete(d.ref);
        deletedCount += 1;
      }
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  }
  return deletedCount;
}
