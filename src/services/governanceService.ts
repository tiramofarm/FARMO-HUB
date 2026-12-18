import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
  type DocumentReference,
} from 'firebase/firestore';
import { db } from '../firebase';
import type { PlatformRole, PlatformUser, Tenant } from '../types/farmo';
import { ApiRequestError, apiRequest } from './apiClient';

const PRIMARY_PROTECTED_TENANT_ID = 'tiramo_farm';

const ALL_TENANT_PURGE_SUBCOLLECTIONS = [
  'master_items',
  'transactions',
  'journal_entries',
  'opex_budgets',
  'assets',
  'baglog_batches',
  'production_records',
  'climate_records',
  'employees',
  'attendance_payroll',
  'customers',
  'sales',
  'suppliers',
  'inventory_items',
  'inventory_movements',
  'purchase_orders',
  'simulations',
  'tasks',
  'approvals',
  'notifications',
  'documents',
  'financial_periods',
  'invitations',
  'investors',
  'profit_sharing',
  'audit_logs',
  'backup_connections',
  'backup_schedules',
  'backup_history',
  'restore_jobs',
  'reset_jobs',
] as const;

async function deleteRefsInChunks(refs: DocumentReference[], chunkSize = 350): Promise<number> {
  const uniqueMap = new Map<string, DocumentReference>();
  for (const ref of refs) {
    uniqueMap.set(ref.path, ref);
  }
  const uniqueRefs = Array.from(uniqueMap.values());
  for (let i = 0; i < uniqueRefs.length; i += chunkSize) {
    const slice = uniqueRefs.slice(i, i + chunkSize);
    const batch = writeBatch(db);
    for (const ref of slice) {
      batch.delete(ref);
    }
    await batch.commit();
  }
  return uniqueRefs.length;
}

export interface RegistrationEligibilityResult {
  eligible: boolean;
  reason: string | null;
  existingTenantId: string | null;
  existingTenantName: string | null;
  pendingRequestId: string | null;
  pendingCompanyName: string | null;
}

export interface TenantDependenciesResult {
  tenantId: string;
  tenantName: string;
  status: string;
  isProtected: boolean;
  alreadyDeleted: boolean;
  activeMembersCount: number;
  totalMembersCount: number;
  canDelete: boolean;
  blockingReasons: string[];
}

async function governanceRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const method = (options.method || 'GET').toUpperCase() as 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  const extraHeaders =
    options.headers && !Array.isArray(options.headers) && !(options.headers instanceof Headers)
      ? (options.headers as Record<string, string>)
      : undefined;

  return apiRequest<T>(`/api/governance${path}`, {
    method,
    headers: extraHeaders,
    body: options.body,
    fallbackErrorMessage: 'Gagal memproses permintaan tata kelola platform.',
  });
}

export async function fetchRegistrationEligibility(): Promise<RegistrationEligibilityResult> {
  return governanceRequest<RegistrationEligibilityResult>('/registration-eligibility', {
    method: 'GET',
  });
}

export async function registerTenantViaApi(input: {
  companyName: string;
  email: string;
  phone: string;
  address: string;
  businessType: string;
  planId: string;
}): Promise<{ mode: 'automatic' | 'approval_required'; tenantId?: string; requestId?: string; message: string }> {
  return governanceRequest('/tenants/register', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function approveTenantRequestViaApi(requestId: string): Promise<{
  ok: boolean;
  tenantId: string;
  tenant: Tenant;
}> {
  return governanceRequest('/tenants/approve-request', {
    method: 'POST',
    body: JSON.stringify({ requestId }),
  });
}

export async function rejectTenantRequestViaApi(requestId: string, reason?: string): Promise<{
  ok: boolean;
  requestId: string;
  status: 'rejected';
}> {
  return governanceRequest('/tenants/reject-request', {
    method: 'POST',
    body: JSON.stringify({ requestId, reason }),
  });
}

export async function updateTenantViaApi(input: {
  tenantId: string;
  name: string;
  email: string;
  phone: string;
  address: string;
  businessType: string;
  planId: string;
  billingCycle: 'monthly' | 'annual';
  trialEndsAt: string;
  subscriptionEndsAt: string;
  reason?: string;
}): Promise<{ ok: boolean; tenant: Tenant }> {
  return governanceRequest('/tenants/update', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function changeTenantStatusViaApi(input: {
  tenantId: string;
  action: 'activate' | 'deactivate';
  reason?: string;
}): Promise<{ ok: boolean; tenant: Tenant; message?: string }> {
  return governanceRequest('/tenants/status', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function fetchTenantDependenciesViaApi(tenantId: string): Promise<TenantDependenciesResult> {
  return governanceRequest(`/tenants/${encodeURIComponent(tenantId)}/dependencies`, {
    method: 'GET',
  });
}

export async function softDeleteTenantViaApi(input: {
  tenantId: string;
  confirmTenantName: string;
  confirmPhrase: string;
  reason: string;
}): Promise<{ ok: boolean; tenant: Tenant; suspendedMemberships: number }> {
  return governanceRequest('/tenants/delete', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export interface PurgeDeletedTenantResult {
  ok: boolean;
  tenantId: string;
  tenantName: string;
  ownerUid: string;
  ownerEmail: string;
  ownerLockReleased: boolean;
  canOwnerReRegister: boolean;
  deletedCounts: {
    subcollectionDocs: number;
    memberships: number;
    supportAndPayments: number;
    telemetry: number;
    requests: number;
    auditLogs: number;
    totalDocuments: number;
  };
}

async function purgeDeletedTenantDirectFirestore(input: {
  tenantId: string;
  confirmTenantName: string;
  confirmPhrase: string;
}): Promise<PurgeDeletedTenantResult> {
  const tenantId = input.tenantId.trim();
  const confirmTenantName = input.confirmTenantName.trim();
  const confirmPhrase = input.confirmPhrase.trim().toUpperCase();

  if (!tenantId) {
    throw new Error('ID tenant tidak valid.');
  }
  if (tenantId === PRIMARY_PROTECTED_TENANT_ID) {
    throw new Error(
      'Tenant utama platform (Tiramo Farm) dilindungi secara permanen dan tidak boleh dihapus permanen.',
    );
  }

  const tenantRef = doc(db, 'tenants', tenantId);
  const tenantSnap = await getDoc(tenantRef);
  if (!tenantSnap.exists()) {
    throw new Error('Tenant tidak ditemukan atau sudah dihapus permanen.');
  }

  const existing = tenantSnap.data() as Record<string, unknown>;
  const isAlreadySoftDeleted = existing.status === 'deleted' || existing.deleted === true;
  if (!isAlreadySoftDeleted) {
    throw new Error(
      'Penghapusan permanen diblokir: Tenant harus berada dalam status Dihapus (Soft Delete) terlebih dahulu sebelum dihapus permanen.',
    );
  }

  const tenantName = String(existing.name || '').trim();
  if (!confirmTenantName || confirmTenantName.toLowerCase() !== tenantName.toLowerCase()) {
    throw new Error(
      `Konfirmasi nama perusahaan tidak cocok. Ketik persis "${tenantName}" untuk melanjutkan.`,
    );
  }
  if (confirmPhrase !== 'HAPUS PERMANEN') {
    throw new Error('Konfirmasi frasa tidak valid. Ketik persis "HAPUS PERMANEN" untuk melanjutkan.');
  }

  const ownerUid = String(existing.ownerUid || '').trim();
  const ownerEmail = String(existing.ownerEmail || existing.email || '').trim();

  // 1. Collect all documents across all 31 tenant subcollections
  const subcollectionRefs: DocumentReference[] = [];
  for (let i = 0; i < ALL_TENANT_PURGE_SUBCOLLECTIONS.length; i += 6) {
    const group = ALL_TENANT_PURGE_SUBCOLLECTIONS.slice(i, i + 6);
    const snaps = await Promise.all(
      group.map((subCol) =>
        getDocs(collection(db, 'tenants', tenantId, subCol)).catch(() => null),
      ),
    );
    for (const snap of snaps) {
      if (!snap) continue;
      for (const d of snap.docs) {
        subcollectionRefs.push(d.ref);
      }
    }
  }

  // 2. Collect related root records using single-field queries
  const [
    ownerTenantsSnap,
    membershipsSnap,
    grantsSnap,
    ticketsSnap,
    paymentsSnap,
    ownerRequestsSnap,
    tenantAuditsSnap,
    telemetrySnap,
    ownerLockSnap,
  ] = await Promise.all([
    ownerUid
      ? getDocs(query(collection(db, 'tenants'), where('ownerUid', '==', ownerUid))).catch(() => null)
      : Promise.resolve(null),
    getDocs(query(collection(db, 'tenant_memberships'), where('tenantId', '==', tenantId))).catch(() => null),
    getDocs(query(collection(db, 'support_grants'), where('tenantId', '==', tenantId))).catch(() => null),
    getDocs(query(collection(db, 'support_tickets'), where('tenantId', '==', tenantId))).catch(() => null),
    getDocs(query(collection(db, 'platform_payments'), where('tenantId', '==', tenantId))).catch(() => null),
    ownerUid
      ? getDocs(query(collection(db, 'tenant_requests'), where('requesterUid', '==', ownerUid))).catch(() => null)
      : Promise.resolve(null),
    getDocs(query(collection(db, 'platform_audit_logs'), where('targetId', '==', tenantId))).catch(() => null),
    getDoc(doc(db, 'platform_backup_telemetry', tenantId)).catch(() => null),
    ownerUid ? getDoc(doc(db, 'tenant_owner_locks', ownerUid)).catch(() => null) : Promise.resolve(null),
  ]);

  const ownerHasOtherNonDeletedTenant = ownerTenantsSnap
    ? ownerTenantsSnap.docs.some((d) => {
        const data = d.data();
        const tid = String(data.tenantId || d.id);
        return tid !== tenantId && data.status !== 'deleted' && data.deleted !== true;
      })
    : false;

  const ownerLockData =
    ownerLockSnap && ownerLockSnap.exists()
      ? (ownerLockSnap.data() as Record<string, unknown>)
      : null;
  const lockedRequestId =
    ownerLockData && String(ownerLockData.tenantId || '') === tenantId
      ? String(ownerLockData.requestId || '')
      : '';

  const purgedRequestIds: string[] = [];
  const requestRefs: DocumentReference[] = [];
  if (ownerRequestsSnap) {
    for (const d of ownerRequestsSnap.docs) {
      const data = d.data();
      const reqCompany = String(data.companyName || '').trim().toLowerCase();
      const matchesOwnerOnly = Boolean(ownerUid && !ownerHasOtherNonDeletedTenant);
      const matchesExactRequest =
        (Boolean(lockedRequestId) && d.id === lockedRequestId) ||
        (reqCompany === tenantName.toLowerCase() && tenantName.toLowerCase() !== 'tiramo farm');
      if (matchesOwnerOnly || matchesExactRequest) {
        purgedRequestIds.push(d.id);
        requestRefs.push(d.ref);
      }
    }
  }

  const auditRefs: DocumentReference[] = [];
  if (tenantAuditsSnap) {
    for (const d of tenantAuditsSnap.docs) {
      const targetId = String(d.data().targetId || '');
      if (targetId && targetId !== PRIMARY_PROTECTED_TENANT_ID) {
        auditRefs.push(d.ref);
      }
    }
  }
  if (purgedRequestIds.length > 0) {
    const reqAuditSnaps = await Promise.all(
      purgedRequestIds.map((reqId) =>
        getDocs(query(collection(db, 'platform_audit_logs'), where('targetId', '==', reqId))).catch(
          () => null,
        ),
      ),
    );
    for (const snap of reqAuditSnaps) {
      if (!snap) continue;
      for (const d of snap.docs) {
        if (String(d.data().targetId || '') !== PRIMARY_PROTECTED_TENANT_ID) {
          auditRefs.push(d.ref);
        }
      }
    }
  }

  // 3. Delete all subcollections & related root documents BEFORE deleting the tenant doc
  const deletedSubcollectionDocs = await deleteRefsInChunks(subcollectionRefs);
  const deletedMemberships = await deleteRefsInChunks(
    membershipsSnap ? membershipsSnap.docs.map((d) => d.ref) : [],
  );
  const deletedSupportAndPayments = await deleteRefsInChunks([
    ...(grantsSnap ? grantsSnap.docs.map((d) => d.ref) : []),
    ...(ticketsSnap ? ticketsSnap.docs.map((d) => d.ref) : []),
    ...(paymentsSnap ? paymentsSnap.docs.map((d) => d.ref) : []),
  ]);
  const deletedTelemetry = await deleteRefsInChunks(
    telemetrySnap && telemetrySnap.exists() ? [telemetrySnap.ref] : [],
  );
  const deletedRequests = await deleteRefsInChunks(requestRefs);
  const deletedAuditLogs = await deleteRefsInChunks(auditRefs);

  // 4. Release single-tenant owner lock (never delete primary tenant's lock)
  let ownerLockReleased = false;
  if (ownerLockSnap && ownerLockSnap.exists() && ownerLockData && ownerUid) {
    const lockTenantId = String(ownerLockData.tenantId || '');
    const lockStatus = String(ownerLockData.status || '');
    if (lockTenantId === PRIMARY_PROTECTED_TENANT_ID) {
      if (lockStatus === 'deleted') {
        await updateDoc(ownerLockSnap.ref, {
          status: 'active',
          updatedAt: serverTimestamp(),
        });
      }
    } else if (
      lockTenantId === tenantId ||
      (lockStatus === 'deleted' && !ownerHasOtherNonDeletedTenant)
    ) {
      await deleteRefsInChunks([ownerLockSnap.ref]);
      ownerLockReleased = true;
    }
  }

  // 5. Permanently delete the tenant document itself last (no residual audit log created)
  await deleteRefsInChunks([tenantRef]);

  const totalDocuments =
    deletedSubcollectionDocs +
    deletedMemberships +
    deletedSupportAndPayments +
    deletedTelemetry +
    deletedRequests +
    deletedAuditLogs +
    (ownerLockReleased ? 1 : 0) +
    1;

  return {
    ok: true,
    tenantId,
    tenantName,
    ownerUid,
    ownerEmail,
    ownerLockReleased,
    canOwnerReRegister: ownerLockReleased || !ownerHasOtherNonDeletedTenant,
    deletedCounts: {
      subcollectionDocs: deletedSubcollectionDocs,
      memberships: deletedMemberships,
      supportAndPayments: deletedSupportAndPayments,
      telemetry: deletedTelemetry,
      requests: deletedRequests,
      auditLogs: deletedAuditLogs,
      totalDocuments,
    },
  };
}

export async function purgeDeletedTenantViaApi(input: {
  tenantId: string;
  confirmTenantName: string;
  confirmPhrase: string;
}): Promise<PurgeDeletedTenantResult> {
  try {
    return await governanceRequest<PurgeDeletedTenantResult>('/tenants/purge', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  } catch (err) {
    const isEndpointUnavailable =
      err instanceof ApiRequestError &&
      err.status === 404 &&
      (err.code === 'API_ENDPOINT_UNAVAILABLE' || err.code === 'NOT_FOUND');
    if (isEndpointUnavailable) {
      return purgeDeletedTenantDirectFirestore(input);
    }
    throw err;
  }
}

export async function createPlatformUserViaApi(input: {
  uid: string;
  email: string;
  displayName: string;
  platformRole: 'platform_admin' | 'support_admin' | 'none';
}): Promise<{ ok: boolean; user: PlatformUser }> {
  return governanceRequest('/platform-users/create', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function updatePlatformUserViaApi(input: {
  uid: string;
  displayName: string;
  platformRole: PlatformRole;
  mfaEnabled: boolean;
  reason?: string;
}): Promise<{ ok: boolean; user: PlatformUser }> {
  return governanceRequest('/platform-users/update', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function changePlatformUserStatusViaApi(input: {
  uid: string;
  action: 'activate' | 'deactivate';
  reason?: string;
}): Promise<{ ok: boolean; user: PlatformUser }> {
  return governanceRequest('/platform-users/status', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function softDeletePlatformUserViaApi(input: {
  uid: string;
  reason: string;
}): Promise<{ ok: boolean; user: PlatformUser }> {
  return governanceRequest('/platform-users/delete', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}
