import { doc, getDoc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { auth, db } from '../firebase';
import type { MasterDataSubId } from '../config/navigation';
import { countMasterEntityReferences } from '../lib/masterDataEngine';
import { sanitizeFirestorePayload } from '../lib/firestoreSanitize';
import { apiRequest, isApiBackendUnavailable } from './apiClient';

export { countMasterEntityReferences };

export type MasterDataEndpoint =
  | 'upsert'
  | 'toggle-status'
  | 'delete'
  | 'profit-sharing-policy';

function targetSubCollection(sub: MasterDataSubId): {
  subCol: 'master_items' | 'assets' | 'investors' | 'employees' | 'customers' | 'suppliers';
  itemType?: string;
} {
  switch (sub) {
    case 'jenis_transaksi':
      return { subCol: 'master_items', itemType: 'tx_type' };
    case 'kategori':
      return { subCol: 'master_items', itemType: 'category' };
    case 'harga_penjualan':
      return { subCol: 'master_items', itemType: 'sale_scheme' };
    case 'metode_pembayaran':
      return { subCol: 'master_items', itemType: 'payment_method' };
    case 'status_pembayaran':
      return { subCol: 'master_items', itemType: 'payment_status' };
    case 'daftar_aset':
      return { subCol: 'assets' };
    case 'data_pemilik':
      return { subCol: 'master_items', itemType: 'owner' };
    case 'investor':
      return { subCol: 'investors' };
    case 'siklus_produksi':
      return { subCol: 'master_items', itemType: 'production_cycle' };
    case 'data_pekerja':
      return { subCol: 'employees' };
    case 'data_pelanggan':
      return { subCol: 'customers' };
    case 'data_vendor':
      return { subCol: 'suppliers' };
  }
}

async function resolveMemberCtx(tenantId: string) {
  const user = auth.currentUser;
  if (!user) throw new Error('Sesi autentikasi tidak ditemukan. Silakan masuk kembali.');
  const memSnap = await getDoc(doc(db, 'tenant_memberships', `${tenantId}_${user.uid}`));
  return {
    uid: user.uid,
    email: user.email || String(memSnap.data()?.email || ''),
    role: memSnap.exists() ? String(memSnap.data().role || 'anggota') : 'anggota',
  };
}

async function fallbackMasterDataDirectFirestore(
  tenantId: string,
  endpoint: MasterDataEndpoint,
  body: Record<string, unknown>,
): Promise<{ success?: boolean; docId?: string; error?: string; refCount?: number; archived?: boolean; message?: string }> {
  const ctx = await resolveMemberCtx(tenantId);
  const batch = writeBatch(db);
  const auditId = `aud_md_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

  if (endpoint === 'profit-sharing-policy') {
    const docId = 'profit_sharing_policy_default';
    const ref = doc(db, 'tenants', tenantId, 'master_items', docId);
    const existingSnap = await getDoc(ref);
    const payload = sanitizeFirestorePayload({
      tenantId,
      itemType: 'profit_sharing_policy',
      code: 'PSP-DEFAULT',
      name: 'Kebijakan Bagi Hasil',
      subType: 'policy',
      meta: JSON.stringify(body.policy || body),
      active: true,
    });
    if (existingSnap.exists()) {
      batch.update(ref, { ...payload, updatedAt: serverTimestamp() });
    } else {
      batch.set(ref, { ...payload, createdBy: ctx.uid, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
    }
    batch.set(doc(db, 'tenants', tenantId, 'audit_logs', auditId), {
      tenantId,
      actorUid: ctx.uid,
      actorEmail: ctx.email,
      role: ctx.role,
      module: 'Master Data',
      action: 'UPDATE_PROFIT_SHARING_POLICY',
      beforeValue: existingSnap.exists() ? 'policy' : 'new',
      afterValue: 'policy_updated',
      reason: 'Pembaruan kebijakan bagi hasil',
      createdAt: serverTimestamp(),
    });
    await batch.commit();
    return { success: true, docId };
  }

  const entityType = body.entityType as MasterDataSubId;
  const target = targetSubCollection(entityType);

  if (endpoint === 'upsert') {
    const rawPayload = sanitizeFirestorePayload({ ...((body.payload as Record<string, unknown>) || {}) });
    delete rawPayload.id;
    delete rawPayload.tenantId;
    delete rawPayload.createdBy;
    delete rawPayload.createdAt;
    delete rawPayload.updatedAt;

    const docId =
      typeof body.docId === 'string' && body.docId.trim()
        ? body.docId.trim()
        : `${target.itemType || target.subCol.slice(0, 4)}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    const ref = doc(db, 'tenants', tenantId, target.subCol, docId);
    const existingSnap = await getDoc(ref);

    let finalFields: Record<string, unknown> = rawPayload;
    if (target.subCol === 'master_items') {
      const code = String(rawPayload.code || docId.slice(-6)).trim().toUpperCase();
      const name = String(rawPayload.name || code).trim();
      const subType = String(rawPayload.subType || rawPayload.group || rawPayload.category || target.itemType || 'general').trim();
      const existingMeta = existingSnap.exists() ? String(existingSnap.data().meta || '{}') : '{}';
      const meta =
        typeof rawPayload.meta === 'string'
          ? rawPayload.meta
          : JSON.stringify({
              ...(() => {
                try {
                  return JSON.parse(existingMeta);
                } catch {
                  return {};
                }
              })(),
              ...rawPayload,
            });
      finalFields = {
        itemType: target.itemType,
        code,
        name,
        subType,
        meta,
        active: rawPayload.active !== undefined ? Boolean(rawPayload.active) : true,
      };
    }

    if (existingSnap.exists()) {
      batch.update(ref, { ...finalFields, tenantId, updatedAt: serverTimestamp() });
    } else {
      batch.set(ref, {
        ...finalFields,
        tenantId,
        createdBy: ctx.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    batch.set(doc(db, 'tenants', tenantId, 'audit_logs', auditId), {
      tenantId,
      actorUid: ctx.uid,
      actorEmail: ctx.email,
      role: ctx.role,
      module: `Master Data (${entityType})`,
      action: existingSnap.exists() ? 'UPDATE_MASTER_ITEM' : 'CREATE_MASTER_ITEM',
      beforeValue: existingSnap.exists() ? String(existingSnap.data().name || docId) : 'new',
      afterValue: String(finalFields.name || docId),
      reason: `Simpan Master Data ${entityType}`,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
    return { success: true, docId };
  }

  const docId = String(body.docId || '').trim();
  if (!docId) throw new Error('ID dokumen Master Data tidak valid.');
  const ref = doc(db, 'tenants', tenantId, target.subCol, docId);
  const existingSnap = await getDoc(ref);
  if (!existingSnap.exists()) throw new Error('Data Master tidak ditemukan.');
  const existing = existingSnap.data() as Record<string, unknown>;

  if (endpoint === 'toggle-status') {
    const active = Boolean(body.active);
    const usesStatusString = target.subCol === 'assets' || target.subCol === 'investors';
    batch.update(
      ref,
      usesStatusString
        ? { status: active ? 'active' : 'inactive', updatedAt: serverTimestamp() }
        : { active, updatedAt: serverTimestamp() },
    );
    batch.set(doc(db, 'tenants', tenantId, 'audit_logs', auditId), {
      tenantId,
      actorUid: ctx.uid,
      actorEmail: ctx.email,
      role: ctx.role,
      module: `Master Data (${entityType})`,
      action: active ? 'ACTIVATE_MASTER_ITEM' : 'DEACTIVATE_MASTER_ITEM',
      beforeValue: String(existing.name || docId),
      afterValue: active ? 'active' : 'inactive',
      reason: active ? 'Aktifkan Master Data' : 'Nonaktifkan Master Data',
      createdAt: serverTimestamp(),
    });
    await batch.commit();
    return { success: true, docId };
  }

  if (endpoint === 'delete') {
    batch.delete(ref);
    batch.set(doc(db, 'tenants', tenantId, 'audit_logs', auditId), {
      tenantId,
      actorUid: ctx.uid,
      actorEmail: ctx.email,
      role: ctx.role,
      module: `Master Data (${entityType})`,
      action: 'DELETE_MASTER_ITEM',
      beforeValue: String(existing.name || docId),
      afterValue: 'deleted',
      reason: `Hapus Master Data ${entityType}`,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
    return { success: true, docId };
  }

  throw new Error(`Operasi Master Data (${endpoint}) tidak dikenal.`);
}

export async function callMasterDataEndpoint(
  tenantId: string,
  endpoint: MasterDataEndpoint,
  body: Record<string, unknown>,
): Promise<{ success?: boolean; docId?: string; error?: string; refCount?: number; archived?: boolean; message?: string }> {
  try {
    return await apiRequest(`/api/master-data/${endpoint}`, {
      method: 'POST',
      body: { tenantId, ...body },
      fallbackErrorMessage: `Gagal memproses Master Data (${endpoint}).`,
    });
  } catch (err) {
    if (isApiBackendUnavailable(err)) {
      return fallbackMasterDataDirectFirestore(tenantId, endpoint, body);
    }
    throw err;
  }
}

export async function upsertMasterData(params: {
  tenantId: string;
  entityType: MasterDataSubId;
  docId?: string;
  payload: Record<string, unknown>;
}) {
  return callMasterDataEndpoint(params.tenantId, 'upsert', {
    entityType: params.entityType,
    docId: params.docId,
    payload: params.payload,
  });
}

export async function toggleMasterDataStatus(params: {
  tenantId: string;
  entityType: MasterDataSubId;
  docId: string;
  active: boolean;
}) {
  return callMasterDataEndpoint(params.tenantId, 'toggle-status', {
    entityType: params.entityType,
    docId: params.docId,
    active: params.active,
  });
}

export async function deleteMasterDataRecord(params: {
  tenantId: string;
  entityType: MasterDataSubId;
  docId: string;
}) {
  return callMasterDataEndpoint(params.tenantId, 'delete', {
    entityType: params.entityType,
    docId: params.docId,
  });
}
