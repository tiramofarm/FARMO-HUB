import type { MasterDataSubId } from '../config/navigation';
import { countMasterEntityReferences } from '../lib/masterDataEngine';
import { apiRequest } from './apiClient';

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
): Promise<{ success?: boolean; docId?: string; error?: string; refCount?: number; archived?: boolean; message?: string }> {
  return apiRequest(`/api/master-data/${endpoint}`, {
    method: 'POST',
    body: { tenantId, ...body },
    fallbackErrorMessage: `Gagal memproses Master Data (${endpoint}).`,
  });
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
