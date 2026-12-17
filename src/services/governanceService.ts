import type { PlatformRole, PlatformUser, Tenant } from '../types/farmo';
import { apiRequest } from './apiClient';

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
