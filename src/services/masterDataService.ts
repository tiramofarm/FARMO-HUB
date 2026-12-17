import { auth } from '../firebase';
import type { MasterDataSubId } from '../config/navigation';
import { countMasterEntityReferences } from '../lib/masterDataEngine';

export { countMasterEntityReferences };

export type MasterDataEndpoint =
  | 'upsert'
  | 'toggle-status'
  | 'delete'
  | 'profit-sharing-policy';

export async function callMasterDataEndpoint(
  tenantId: string,
  endpoint: MasterDataEndpoint,
  body: Record<string, unknown>,
): Promise<{ error?: string; refCount?: number }> {
  const token = await auth.currentUser?.getIdToken();
  if (!token) {
    throw new Error('Sesi autentikasi berakhir. Silakan muat ulang.');
  }
  const resp = await fetch(`/api/master-data/${endpoint}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ tenantId, ...body }),
  });
  const json = (await resp.json().catch(() => ({}))) as { error?: string; refCount?: number };
  if (!resp.ok) {
    throw new Error(json.error || `Gagal memproses ${endpoint}.`);
  }
  return json;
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
