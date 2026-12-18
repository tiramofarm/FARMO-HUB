import {
  Timestamp,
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
import { auth, db } from '../firebase';
import {
  addDaysToYmd,
  computeRenewalDates,
  endOfJakartaDayDate,
  getTodayJakartaYmd,
  startOfJakartaDayDate,
} from '../lib/subscriptionUtils';
import type { BillingCycle, PlatformRole, PlatformUser, SubscriptionStatus, Tenant } from '../types/farmo';
import { apiRequest, isApiBackendUnavailable } from './apiClient';

const PRIMARY_PROTECTED_TENANT_ID = 'tiramo_farm';
const PENDING_REQUEST_STATUSES = new Set(['pending', 'pending_payment', 'pending_verification']);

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

function sanitizeSlug(companyName: string): string {
  const slug = companyName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  const rand = Math.random().toString(16).slice(2, 6);
  return `${slug || 'farm'}_${rand}`;
}

function genRefCode(prefix: 'REG' | 'REN'): string {
  const datePart = getTodayJakartaYmd().replace(/-/g, '');
  const rand = Math.random().toString(16).slice(2, 6).toUpperCase();
  return `${prefix}-${datePart}-${rand}`;
}

function requireCurrentUser() {
  const user = auth.currentUser;
  if (!user) throw new Error('Sesi autentikasi tidak ditemukan. Silakan masuk kembali.');
  return user;
}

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

export interface RegisterTenantResult {
  mode: 'automatic' | 'approval_required';
  tenantId?: string;
  requestId?: string;
  referenceCode?: string;
  amount?: number;
  billingCycle?: BillingCycle;
  status?: string;
  message: string;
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
  try {
    return await governanceRequest<RegistrationEligibilityResult>('/registration-eligibility', {
      method: 'GET',
    });
  } catch (err) {
    if (!isApiBackendUnavailable(err)) throw err;
    const user = requireCurrentUser();
    const lockSnap = await getDoc(doc(db, 'tenant_owner_locks', user.uid));
    if (lockSnap.exists()) {
      const lock = lockSnap.data();
      if (lock.status === 'pending') {
        return {
          eligible: false,
          reason: 'Akun Google ini sudah memiliki permohonan pendaftaran yang sedang menunggu verifikasi.',
          existingTenantId: null,
          existingTenantName: null,
          pendingRequestId: String(lock.requestId || ''),
          pendingCompanyName: null,
        };
      }
      if (lock.tenantId) {
        return {
          eligible: false,
          reason: 'Akun Google ini sudah terdaftar sebagai Super Admin utama pada sebuah tenant.',
          existingTenantId: String(lock.tenantId),
          existingTenantName: String(lock.tenantId),
          pendingRequestId: null,
          pendingCompanyName: null,
        };
      }
    }
    const reqsSnap = await getDocs(
      query(collection(db, 'tenant_requests'), where('requesterUid', '==', user.uid)),
    );
    const pendingDoc = reqsSnap.docs.find((d) => PENDING_REQUEST_STATUSES.has(String(d.data().status || '')));
    if (pendingDoc) {
      return {
        eligible: false,
        reason: `Akun Google ini sudah memiliki permohonan pendaftaran "${String(pendingDoc.data().companyName || '')}" yang sedang diproses.`,
        existingTenantId: null,
        existingTenantName: null,
        pendingRequestId: pendingDoc.id,
        pendingCompanyName: String(pendingDoc.data().companyName || ''),
      };
    }
    return {
      eligible: true,
      reason: null,
      existingTenantId: null,
      existingTenantName: null,
      pendingRequestId: null,
      pendingCompanyName: null,
    };
  }
}

export async function registerTenantViaApi(input: {
  fullName?: string;
  companyName: string;
  email: string;
  phone: string;
  address: string;
  businessType: string;
  planId: string;
  billingCycle?: BillingCycle;
  amount?: number;
}): Promise<RegisterTenantResult> {
  try {
    return await governanceRequest<RegisterTenantResult>('/tenants/register', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  } catch (err) {
    if (!isApiBackendUnavailable(err)) throw err;

    const user = requireCurrentUser();
    const elig = await fetchRegistrationEligibility();
    if (!elig.eligible) {
      throw new Error(elig.reason || 'Akun Google ini sudah terdaftar memiliki tenant atau permohonan aktif.');
    }

    const [settingsSnap, planSnap] = await Promise.all([
      getDoc(doc(db, 'platform_settings', 'global')),
      getDoc(doc(db, 'subscription_plans', input.planId)),
    ]);
    const registrationMode =
      settingsSnap.exists() && settingsSnap.data().registrationMode === 'automatic'
        ? 'automatic'
        : 'approval_required';

    const billingCycle: BillingCycle = input.billingCycle === 'annual' ? 'annual' : 'monthly';
    const planData = planSnap.exists() ? planSnap.data() : null;
    const planAmount = planData
      ? Number(
          billingCycle === 'annual'
            ? (planData.annualPrice ?? planData.priceAnnual)
            : (planData.monthlyPrice ?? planData.priceMonthly),
        ) || Math.max(0, Number(input.amount || 0))
      : Math.max(0, Number(input.amount || 0));
    const planDuration = planData
      ? Number(billingCycle === 'annual' ? planData.annualDurationDays || 365 : planData.monthlyDurationDays || 30)
      : billingCycle === 'annual'
        ? 365
        : 30;

    const ownerEmail = (user.email || input.email).trim().toLowerCase();
    const displayName = (input.fullName || user.displayName || ownerEmail.split('@')[0] || 'Super Admin').trim();
    const todayYmd = getTodayJakartaYmd();
    const batch = writeBatch(db);

    if (registrationMode === 'automatic') {
      const tenantId = sanitizeSlug(input.companyName);
      const trialEndsAt = addDaysToYmd(todayYmd, 14);
      const subscriptionEndsAt = addDaysToYmd(todayYmd, planDuration);
      const membershipId = `${tenantId}_${user.uid}`;

      batch.set(doc(db, 'tenant_owner_locks', user.uid), {
        ownerUid: user.uid,
        ownerEmail,
        tenantId,
        requestId: '',
        status: 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'tenants', tenantId), {
        tenantId,
        name: input.companyName.trim(),
        email: input.email.trim().toLowerCase(),
        phone: input.phone.trim(),
        address: input.address.trim(),
        businessType: input.businessType.trim() || 'Budidaya Jamur',
        status: 'trial',
        subscriptionStatus: 'trial',
        paymentStatus: 'unpaid',
        planId: input.planId,
        billingCycle,
        ownerUid: user.uid,
        ownerEmail,
        storageUsedMb: 0,
        aiTokensUsed: 0,
        memberCount: 1,
        trialEndsAt,
        subscriptionStartAt: todayYmd,
        subscriptionEndsAt,
        subscriptionStartTs: Timestamp.fromDate(startOfJakartaDayDate(todayYmd)),
        subscriptionEndTs: Timestamp.fromDate(endOfJakartaDayDate(subscriptionEndsAt)),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'tenant_memberships', membershipId), {
        membershipId,
        tenantId,
        uid: user.uid,
        email: ownerEmail,
        displayName,
        role: 'tenant_super_admin',
        investorId: '',
        status: 'active',
        invitedBy: 'self_registration',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'platform_audit_logs', `paud_${Date.now()}_${Math.random().toString(16).slice(2, 6)}`), {
        actorUid: user.uid,
        actorEmail: ownerEmail,
        action: 'tenant_self_registered',
        module: 'onboarding',
        targetId: tenantId,
        beforeSummary: 'none',
        afterSummary: `${input.companyName} (${input.planId}, ${billingCycle}, status=trial)`,
        reason: 'Self-service automatic tenant registration',
        createdAt: serverTimestamp(),
      });

      await batch.commit();
      return {
        mode: 'automatic',
        tenantId,
        message: `Tenant "${input.companyName}" berhasil dibuat dan langsung aktif hingga ${subscriptionEndsAt}.`,
      };
    }

    const requestId = `req_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
    const referenceCode = genRefCode('REG');

    batch.set(doc(db, 'tenant_owner_locks', user.uid), {
      ownerUid: user.uid,
      ownerEmail,
      tenantId: '',
      requestId,
      status: 'pending',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'tenant_requests', requestId), {
      fullName: displayName,
      companyName: input.companyName.trim(),
      email: input.email.trim().toLowerCase(),
      phone: input.phone.trim(),
      address: input.address.trim(),
      businessType: input.businessType.trim() || 'Budidaya Jamur',
      planId: input.planId,
      billingCycle,
      amount: planAmount,
      referenceCode,
      requesterUid: user.uid,
      status: 'pending_payment',
      reviewedBy: '',
      verificationNotes: '',
      rejectionReason: '',
      whatsappConfirmedAt: '',
      approvedTenantId: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'platform_audit_logs', `paud_${Date.now()}_${Math.random().toString(16).slice(2, 6)}`), {
      actorUid: user.uid,
      actorEmail: ownerEmail,
      action: 'tenant_request_submitted',
      module: 'onboarding',
      targetId: requestId,
      beforeSummary: 'none',
      afterSummary: `${input.companyName} (${input.planId}, ${billingCycle}, Rp${planAmount}, ref=${referenceCode}, status=pending_payment)`,
      reason: 'Tenant onboarding application submitted (manual payment required)',
      createdAt: serverTimestamp(),
    });

    await batch.commit();
    return {
      mode: 'approval_required',
      requestId,
      referenceCode,
      amount: planAmount,
      billingCycle,
      status: 'pending_payment',
      message: 'Registrasi tercatat! Silakan lakukan transfer manual & konfirmasi ke WhatsApp Founder FARMO HUB.',
    };
  }
}

export async function confirmManualPaymentViaApi(requestId: string): Promise<{
  ok: boolean;
  requestId: string;
  status: 'pending_verification';
  whatsappConfirmedAt: string;
}> {
  try {
    return await governanceRequest('/tenants/confirm-payment', {
      method: 'POST',
      body: JSON.stringify({ requestId }),
    });
  } catch (err) {
    if (!isApiBackendUnavailable(err)) throw err;
    const user = requireCurrentUser();
    const nowIso = new Date().toISOString();
    const batch = writeBatch(db);
    batch.update(doc(db, 'tenant_requests', requestId), {
      status: 'pending_verification',
      whatsappConfirmedAt: nowIso,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'platform_audit_logs', `paud_${Date.now()}_${Math.random().toString(16).slice(2, 6)}`), {
      actorUid: user.uid,
      actorEmail: user.email || '',
      action: 'confirm_manual_payment_whatsapp',
      module: 'onboarding',
      targetId: requestId,
      beforeSummary: 'status=pending_payment',
      afterSummary: `status=pending_verification; whatsappConfirmedAt=${nowIso}`,
      reason: 'Pemohon menekan tombol konfirmasi pembayaran via WhatsApp Founder',
      createdAt: serverTimestamp(),
    });
    await batch.commit();
    return { ok: true, requestId, status: 'pending_verification', whatsappConfirmedAt: nowIso };
  }
}

export async function approveTenantRequestViaApi(
  requestId: string,
  options?: {
    planId?: string;
    billingCycle?: BillingCycle;
    amount?: number;
    startDate?: string;
    endDate?: string;
    initialStatus?: 'active' | 'trial';
    verificationNotes?: string;
  },
): Promise<{
  ok: boolean;
  tenantId: string;
  tenant: Tenant;
}> {
  const payload = { requestId, ...(options || {}) };
  try {
    return await governanceRequest('/tenants/approve-request', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  } catch (err) {
    if (!isApiBackendUnavailable(err)) throw err;
    const user = requireCurrentUser();
    const reqSnap = await getDoc(doc(db, 'tenant_requests', requestId));
    if (!reqSnap.exists()) throw new Error('Permohonan tenant tidak ditemukan.');
    const reqData = reqSnap.data();
    const curStatus = String(reqData.status || '');
    if (!PENDING_REQUEST_STATUSES.has(curStatus)) {
      throw new Error(`Permohonan ini sudah berstatus "${curStatus}".`);
    }

    const requesterUid = String(reqData.requesterUid || '');
    const companyName = String(reqData.companyName || '');
    const fullName = String(reqData.fullName || '');
    const email = String(reqData.email || '');
    const phone = String(reqData.phone || '');
    const address = String(reqData.address || '');
    const businessType = String(reqData.businessType || 'Budidaya Jamur');
    const planId = String(options?.planId || reqData.planId || 'plan_starter');
    const billingCycle: BillingCycle =
      options?.billingCycle === 'annual' || (!options?.billingCycle && reqData.billingCycle === 'annual')
        ? 'annual'
        : 'monthly';
    const initialStatus: 'active' | 'trial' = options?.initialStatus === 'trial' ? 'trial' : 'active';
    const verificationNotes = String(options?.verificationNotes || 'Pembayaran manual diverifikasi oleh Founder');

    const planSnap = await getDoc(doc(db, 'subscription_plans', planId));
    const planData = planSnap.exists() ? planSnap.data() : null;
    const defaultDuration = planData
      ? Number(billingCycle === 'annual' ? planData.annualDurationDays || 365 : planData.monthlyDurationDays || 30)
      : billingCycle === 'annual'
        ? 365
        : 30;
    const verifiedAmount =
      typeof options?.amount === 'number' && Number.isFinite(options.amount)
        ? options.amount
        : Number(
            reqData.amount ||
              (planData
                ? billingCycle === 'annual'
                  ? (planData.annualPrice ?? planData.priceAnnual)
                  : (planData.monthlyPrice ?? planData.priceMonthly)
                : 0),
          );

    const todayYmd = getTodayJakartaYmd();
    const startDateYmd = options?.startDate || todayYmd;
    const endDateYmd = options?.endDate || addDaysToYmd(startDateYmd, defaultDuration);
    const startDateObj = startOfJakartaDayDate(startDateYmd);
    const endDateObj = endOfJakartaDayDate(endDateYmd);
    if (endDateObj.getTime() <= startDateObj.getTime()) {
      throw new Error('Tanggal berakhir langganan harus lebih besar dari tanggal mulai.');
    }

    const tenantId = sanitizeSlug(companyName);
    const membershipId = `${tenantId}_${requesterUid}`;
    const nowIso = new Date().toISOString();
    const referenceCode = String(reqData.referenceCode || genRefCode('REG'));
    const trialEndsAt = initialStatus === 'trial' ? endDateYmd : startDateYmd;

    const batch = writeBatch(db);
    const lockSnap = await getDoc(doc(db, 'tenant_owner_locks', requesterUid));
    if (lockSnap.exists()) {
      batch.update(doc(db, 'tenant_owner_locks', requesterUid), {
        tenantId,
        requestId,
        status: 'active',
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(doc(db, 'tenant_owner_locks', requesterUid), {
        ownerUid: requesterUid,
        ownerEmail: email,
        tenantId,
        requestId,
        status: 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const tenantRecord = {
      tenantId,
      name: companyName,
      email,
      phone,
      address,
      businessType,
      status: initialStatus,
      subscriptionStatus: initialStatus,
      paymentStatus: 'paid' as const,
      planId,
      billingCycle,
      ownerUid: requesterUid,
      ownerEmail: email,
      storageUsedMb: 0,
      aiTokensUsed: 0,
      memberCount: 1,
      trialEndsAt,
      subscriptionStartAt: startDateYmd,
      subscriptionEndsAt: endDateYmd,
      subscriptionStartTs: Timestamp.fromDate(startDateObj),
      subscriptionEndTs: Timestamp.fromDate(endDateObj),
      approvedBy: user.uid,
      approvedAt: nowIso,
      lastRenewalAt: nowIso,
    };

    batch.set(doc(db, 'tenants', tenantId), {
      ...tenantRecord,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'tenant_memberships', membershipId), {
      membershipId,
      tenantId,
      uid: requesterUid,
      email,
      displayName: fullName || email.split('@')[0] || 'Tenant Owner',
      role: 'tenant_super_admin',
      investorId: '',
      status: 'active',
      invitedBy: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'tenant_requests', requestId), {
      status: 'approved',
      reviewedBy: user.uid,
      verificationNotes,
      approvedTenantId: tenantId,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'platform_payments', `pay_${Date.now()}_${Math.random().toString(16).slice(2, 6)}`), {
      tenantId,
      tenantName: companyName,
      planId,
      billingCycle,
      amount: verifiedAmount,
      method: 'manual_transfer',
      status: 'paid',
      period: `${startDateYmd} s/d ${endDateYmd}`,
      referenceCode,
      startDate: startDateYmd,
      endDate: endDateYmd,
      verificationNotes,
      verifiedBy: user.uid,
      paidAt: nowIso,
      createdAt: serverTimestamp(),
    });
    batch.set(doc(db, 'platform_audit_logs', `paud_${Date.now()}_${Math.random().toString(16).slice(2, 6)}`), {
      actorUid: user.uid,
      actorEmail: user.email || '',
      action: 'approve_tenant_request',
      module: 'onboarding',
      targetId: tenantId,
      beforeSummary: `request:${requestId} status=${curStatus}`,
      afterSummary: `tenant:${tenantId} (${companyName}) status=${initialStatus} period=${startDateYmd}..${endDateYmd}`,
      reason: verificationNotes,
      createdAt: serverTimestamp(),
    });

    await batch.commit();
    return {
      ok: true,
      tenantId,
      tenant: { id: tenantId, ...tenantRecord } as Tenant,
    };
  }
}

export async function rejectTenantRequestViaApi(requestId: string, reason?: string): Promise<{
  ok: boolean;
  requestId: string;
  status: 'rejected';
}> {
  try {
    return await governanceRequest('/tenants/reject-request', {
      method: 'POST',
      body: JSON.stringify({ requestId, reason }),
    });
  } catch (err) {
    if (!isApiBackendUnavailable(err)) throw err;
    const user = requireCurrentUser();
    const reqSnap = await getDoc(doc(db, 'tenant_requests', requestId));
    if (!reqSnap.exists()) throw new Error('Permohonan tenant tidak ditemukan.');
    const reqData = reqSnap.data();
    const requesterUid = String(reqData.requesterUid || '');
    const rejectionReason = String(reason || 'Ditolak oleh administrator platform');

    const batch = writeBatch(db);
    batch.update(doc(db, 'tenant_requests', requestId), {
      status: 'rejected',
      reviewedBy: user.uid,
      rejectionReason,
      updatedAt: serverTimestamp(),
    });
    if (requesterUid) {
      const lockSnap = await getDoc(doc(db, 'tenant_owner_locks', requesterUid));
      if (lockSnap.exists() && lockSnap.data().status === 'pending') {
        batch.delete(doc(db, 'tenant_owner_locks', requesterUid));
      }
    }
    batch.set(doc(db, 'platform_audit_logs', `paud_${Date.now()}_${Math.random().toString(16).slice(2, 6)}`), {
      actorUid: user.uid,
      actorEmail: user.email || '',
      action: 'reject_tenant_request',
      module: 'onboarding',
      targetId: requestId,
      beforeSummary: `company=${String(reqData.companyName || '')}`,
      afterSummary: 'status=rejected',
      reason: rejectionReason,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
    return { ok: true, requestId, status: 'rejected' };
  }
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
  try {
    return await governanceRequest('/tenants/update', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  } catch (err) {
    if (!isApiBackendUnavailable(err)) throw err;
    const user = requireCurrentUser();
    const ref = doc(db, 'tenants', input.tenantId);
    const snap = await getDoc(ref);
    if (!snap.exists()) throw new Error('Data tenant tidak ditemukan.');

    const patch: Record<string, unknown> = {
      name: input.name.trim(),
      email: input.email.trim().toLowerCase(),
      phone: input.phone.trim(),
      address: input.address.trim(),
      businessType: input.businessType.trim(),
      planId: input.planId,
      billingCycle: input.billingCycle,
      trialEndsAt: input.trialEndsAt,
      subscriptionEndsAt: input.subscriptionEndsAt,
      updatedAt: serverTimestamp(),
    };
    if (/^\d{4}-\d{2}-\d{2}$/.test(input.subscriptionEndsAt)) {
      patch.subscriptionEndTs = Timestamp.fromDate(endOfJakartaDayDate(input.subscriptionEndsAt));
    }
    const batch = writeBatch(db);
    batch.update(ref, patch);
    batch.set(doc(db, 'platform_audit_logs', `paud_${Date.now()}_${Math.random().toString(16).slice(2, 6)}`), {
      actorUid: user.uid,
      actorEmail: user.email || '',
      action: 'update_tenant_profile',
      module: 'tenants',
      targetId: input.tenantId,
      beforeSummary: `name=${String(snap.data().name || '')}`,
      afterSummary: `name=${input.name}; plan=${input.planId}; ends=${input.subscriptionEndsAt}`,
      reason: input.reason || 'Pembaruan data tenant via Control Center',
      createdAt: serverTimestamp(),
    });
    await batch.commit();
    return {
      ok: true,
      tenant: { ...(snap.data() as Tenant), ...patch, id: input.tenantId, tenantId: input.tenantId } as Tenant,
    };
  }
}

export async function manageTenantSubscriptionViaApi(input: {
  tenantId: string;
  mode: 'renew' | 'set_dates' | 'set_status';
  planId?: string;
  billingCycle?: BillingCycle;
  startDate?: string;
  endDate?: string;
  durationDays?: number;
  status?: SubscriptionStatus;
  paymentStatus?: 'unpaid' | 'pending_verification' | 'paid' | 'rejected';
  amount?: number;
  referenceCode?: string;
  verificationNotes?: string;
  reason?: string;
}): Promise<{ ok: boolean; tenant: Tenant }> {
  try {
    return await governanceRequest('/tenants/subscription', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  } catch (err) {
    if (!isApiBackendUnavailable(err)) throw err;
    const user = requireCurrentUser();
    const ref = doc(db, 'tenants', input.tenantId);
    const snap = await getDoc(ref);
    if (!snap.exists()) throw new Error('Tenant tidak ditemukan.');
    const existing = snap.data() as Tenant;
    const planId = input.planId || existing.planId || 'plan_starter';
    const billingCycle: BillingCycle = input.billingCycle || existing.billingCycle || 'monthly';
    const nowIso = new Date().toISOString();
    const todayYmd = getTodayJakartaYmd();

    const patch: Record<string, unknown> = { planId, billingCycle, updatedAt: serverTimestamp() };
    const batch = writeBatch(db);

    if (input.mode === 'set_status') {
      const nextStatus = input.status || 'active';
      if (
        input.tenantId === PRIMARY_PROTECTED_TENANT_ID &&
        ['suspended', 'inactive', 'expired', 'cancelled'].includes(nextStatus)
      ) {
        throw new Error('Tenant utama platform (Tiramo Farm) dilindungi dan tidak dapat dinonaktifkan.');
      }
      patch.status = nextStatus;
      patch.subscriptionStatus = nextStatus;
      if (input.paymentStatus) patch.paymentStatus = input.paymentStatus;
    } else if (input.mode === 'renew') {
      const computed = computeRenewalDates({
        currentEndAt: existing.subscriptionEndsAt,
        currentEndTs: existing.subscriptionEndTs,
        billingCycle,
        durationDays: input.durationDays,
        customStartYmd: input.startDate,
      });
      const startYmd = input.startDate || (computed.preservedRemainingDays ? (existing.subscriptionStartAt || todayYmd) : computed.startDateYmd);
      const endYmd = input.endDate || computed.endDateYmd;
      patch.status = 'active';
      patch.subscriptionStatus = 'active';
      patch.paymentStatus = 'paid';
      patch.subscriptionStartAt = startYmd;
      patch.subscriptionEndsAt = endYmd;
      patch.subscriptionStartTs = Timestamp.fromDate(startOfJakartaDayDate(startYmd));
      patch.subscriptionEndTs = Timestamp.fromDate(endOfJakartaDayDate(endYmd));
      patch.lastRenewalAt = nowIso;

      batch.set(doc(db, 'platform_payments', `pay_${Date.now()}_${Math.random().toString(16).slice(2, 6)}`), {
        tenantId: input.tenantId,
        tenantName: existing.name || input.tenantId,
        planId,
        billingCycle,
        amount: Math.max(0, Number(input.amount || 0)),
        method: 'manual_transfer',
        status: 'paid',
        period: `${startYmd} s/d ${endYmd}`,
        referenceCode: input.referenceCode || genRefCode('REN'),
        startDate: startYmd,
        endDate: endYmd,
        verificationNotes: input.verificationNotes || input.reason || 'Perpanjangan manual diverifikasi Founder',
        verifiedBy: user.uid,
        paidAt: nowIso,
        createdAt: serverTimestamp(),
      });
    } else {
      const startYmd = input.startDate || existing.subscriptionStartAt || todayYmd;
      const endYmd = input.endDate || existing.subscriptionEndsAt || addDaysToYmd(startYmd, 30);
      const endObj = endOfJakartaDayDate(endYmd);
      const nextStatus =
        input.status ||
        (endObj.getTime() < Date.now() && input.tenantId !== PRIMARY_PROTECTED_TENANT_ID
          ? 'expired'
          : existing.status === 'expired'
            ? 'active'
            : existing.status);
      patch.status = nextStatus;
      patch.subscriptionStatus = nextStatus;
      patch.subscriptionStartAt = startYmd;
      patch.subscriptionEndsAt = endYmd;
      patch.subscriptionStartTs = Timestamp.fromDate(startOfJakartaDayDate(startYmd));
      patch.subscriptionEndTs = Timestamp.fromDate(endObj);
      if (input.paymentStatus) patch.paymentStatus = input.paymentStatus;
    }

    batch.update(ref, patch);
    batch.set(doc(db, 'platform_audit_logs', `paud_${Date.now()}_${Math.random().toString(16).slice(2, 6)}`), {
      actorUid: user.uid,
      actorEmail: user.email || '',
      action: input.mode === 'renew' ? 'renew_tenant_subscription' : 'update_tenant_subscription',
      module: 'subscriptions',
      targetId: input.tenantId,
      beforeSummary: `status=${existing.status}; ends=${existing.subscriptionEndsAt || ''}`,
      afterSummary: `status=${String(patch.status || existing.status)}; ends=${String(patch.subscriptionEndsAt || existing.subscriptionEndsAt || '')}`,
      reason: input.reason || input.verificationNotes || 'Pengelolaan langganan oleh Founder',
      createdAt: serverTimestamp(),
    });

    await batch.commit();
    return {
      ok: true,
      tenant: { ...existing, ...patch, id: input.tenantId, tenantId: input.tenantId } as Tenant,
    };
  }
}

export async function changeTenantStatusViaApi(input: {
  tenantId: string;
  action: 'activate' | 'deactivate';
  reason?: string;
}): Promise<{ ok: boolean; tenant: Tenant; message?: string }> {
  try {
    return await governanceRequest('/tenants/status', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  } catch (err) {
    if (!isApiBackendUnavailable(err)) throw err;
    const res = await manageTenantSubscriptionViaApi({
      tenantId: input.tenantId,
      mode: 'set_status',
      status: input.action === 'activate' ? 'active' : 'inactive',
      reason: input.reason,
    });
    return { ok: true, tenant: res.tenant };
  }
}

export async function fetchTenantDependenciesViaApi(tenantId: string): Promise<TenantDependenciesResult> {
  try {
    return await governanceRequest(`/tenants/${encodeURIComponent(tenantId)}/dependencies`, {
      method: 'GET',
    });
  } catch (err) {
    if (!isApiBackendUnavailable(err)) throw err;
    const snap = await getDoc(doc(db, 'tenants', tenantId));
    if (!snap.exists()) throw new Error('Tenant tidak ditemukan.');
    const t = snap.data();
    const memSnap = await getDocs(
      query(collection(db, 'tenant_memberships'), where('tenantId', '==', tenantId)),
    );
    const activeMembersCount = memSnap.docs.filter((d) => d.data().status === 'active').length;
    const isProtected = tenantId === PRIMARY_PROTECTED_TENANT_ID;
    const status = String(t.status || '');
    const alreadyDeleted = status === 'deleted' || t.deleted === true;
    const blockingReasons: string[] = [];
    if (isProtected) blockingReasons.push('Tenant utama platform (Tiramo Farm) dilindungi secara permanen.');
    if (alreadyDeleted) blockingReasons.push('Tenant ini sudah berstatus dihapus (soft delete).');
    if (status === 'active' || status === 'trial') {
      blockingReasons.push('Nonaktifkan tenant terlebih dahulu sebelum melakukan penghapusan (soft delete).');
    }
    return {
      tenantId,
      tenantName: String(t.name || tenantId),
      status,
      isProtected,
      alreadyDeleted,
      activeMembersCount,
      totalMembersCount: memSnap.size,
      canDelete: blockingReasons.length === 0,
      blockingReasons,
    };
  }
}

export async function softDeleteTenantViaApi(input: {
  tenantId: string;
  confirmTenantName: string;
  confirmPhrase: string;
  reason: string;
}): Promise<{ ok: boolean; tenant: Tenant; suspendedMemberships: number }> {
  try {
    return await governanceRequest('/tenants/delete', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  } catch (err) {
    if (!isApiBackendUnavailable(err)) throw err;
    const user = requireCurrentUser();
    const ref = doc(db, 'tenants', input.tenantId);
    const snap = await getDoc(ref);
    if (!snap.exists()) throw new Error('Tenant tidak ditemukan.');
    const existing = snap.data() as Tenant;
    const deletedAt = new Date().toISOString();

    const batch = writeBatch(db);
    batch.update(ref, {
      status: 'deleted',
      deleted: true,
      deletedAt,
      deletedBy: user.uid,
      deletionReason: input.reason,
      updatedAt: serverTimestamp(),
    });
    const memSnap = await getDocs(
      query(collection(db, 'tenant_memberships'), where('tenantId', '==', input.tenantId)),
    );
    let suspended = 0;
    memSnap.docs.forEach((m) => {
      if (m.data().status !== 'suspended') {
        suspended += 1;
        batch.update(m.ref, { status: 'suspended', updatedAt: serverTimestamp() });
      }
    });
    if (existing.ownerUid) {
      const lockSnap = await getDoc(doc(db, 'tenant_owner_locks', existing.ownerUid));
      if (lockSnap.exists() && String(lockSnap.data().tenantId || '') === input.tenantId) {
        batch.update(lockSnap.ref, { status: 'deleted', updatedAt: serverTimestamp() });
      }
    }
    batch.set(doc(db, 'platform_audit_logs', `paud_${Date.now()}_${Math.random().toString(16).slice(2, 6)}`), {
      actorUid: user.uid,
      actorEmail: user.email || '',
      action: 'soft_delete_tenant',
      module: 'tenants',
      targetId: input.tenantId,
      beforeSummary: `name=${existing.name}; status=${existing.status}`,
      afterSummary: `status=deleted; suspendedMemberships=${suspended}`,
      reason: input.reason,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
    return {
      ok: true,
      tenant: { ...existing, status: 'deleted', deleted: true, deletedAt, deletedBy: user.uid, deletionReason: input.reason },
      suspendedMemberships: suspended,
    };
  }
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
    if (isApiBackendUnavailable(err)) {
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
  try {
    return await governanceRequest('/platform-users/create', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  } catch (err) {
    if (!isApiBackendUnavailable(err)) throw err;
    const actor = requireCurrentUser();
    const record: PlatformUser = {
      uid: input.uid.trim(),
      email: input.email.trim().toLowerCase(),
      displayName: input.displayName.trim(),
      platformRole: input.platformRole,
      active: true,
      mfaEnabled: false,
      deleted: false,
    };
    const batch = writeBatch(db);
    batch.set(doc(db, 'platform_users', record.uid), {
      ...record,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'platform_audit_logs', `paud_${Date.now()}_${Math.random().toString(16).slice(2, 6)}`), {
      actorUid: actor.uid,
      actorEmail: actor.email || '',
      action: 'create_platform_staff',
      module: 'platform_users',
      targetId: record.uid,
      beforeSummary: 'none',
      afterSummary: `${record.email} role=${record.platformRole}`,
      reason: 'Penambahan staf platform melalui Control Center',
      createdAt: serverTimestamp(),
    });
    await batch.commit();
    return { ok: true, user: record };
  }
}

export async function updatePlatformUserViaApi(input: {
  uid: string;
  displayName: string;
  platformRole: PlatformRole;
  mfaEnabled: boolean;
  reason?: string;
}): Promise<{ ok: boolean; user: PlatformUser }> {
  try {
    return await governanceRequest('/platform-users/update', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  } catch (err) {
    if (!isApiBackendUnavailable(err)) throw err;
    const actor = requireCurrentUser();
    const ref = doc(db, 'platform_users', input.uid);
    const snap = await getDoc(ref);
    if (!snap.exists()) throw new Error('Pengguna platform tidak ditemukan.');
    const patch = {
      displayName: input.displayName.trim(),
      platformRole: input.platformRole,
      mfaEnabled: input.mfaEnabled,
      updatedAt: serverTimestamp(),
    };
    const batch = writeBatch(db);
    batch.update(ref, patch);
    batch.set(doc(db, 'platform_audit_logs', `paud_${Date.now()}_${Math.random().toString(16).slice(2, 6)}`), {
      actorUid: actor.uid,
      actorEmail: actor.email || '',
      action: 'update_platform_user',
      module: 'platform_users',
      targetId: input.uid,
      beforeSummary: `role=${String(snap.data().platformRole || '')}`,
      afterSummary: `name=${patch.displayName}; role=${patch.platformRole}`,
      reason: input.reason || 'Pembaruan data pengguna platform',
      createdAt: serverTimestamp(),
    });
    await batch.commit();
    return { ok: true, user: { ...(snap.data() as PlatformUser), ...patch, uid: input.uid } };
  }
}

export async function changePlatformUserStatusViaApi(input: {
  uid: string;
  action: 'activate' | 'deactivate';
  reason?: string;
}): Promise<{ ok: boolean; user: PlatformUser }> {
  try {
    return await governanceRequest('/platform-users/status', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  } catch (err) {
    if (!isApiBackendUnavailable(err)) throw err;
    const actor = requireCurrentUser();
    const ref = doc(db, 'platform_users', input.uid);
    const snap = await getDoc(ref);
    if (!snap.exists()) throw new Error('Pengguna platform tidak ditemukan.');
    const nextActive = input.action === 'activate';
    const batch = writeBatch(db);
    batch.update(ref, { active: nextActive, updatedAt: serverTimestamp() });
    batch.set(doc(db, 'platform_audit_logs', `paud_${Date.now()}_${Math.random().toString(16).slice(2, 6)}`), {
      actorUid: actor.uid,
      actorEmail: actor.email || '',
      action: nextActive ? 'activate_platform_user' : 'deactivate_platform_user',
      module: 'platform_users',
      targetId: input.uid,
      beforeSummary: `active=${Boolean(snap.data().active)}`,
      afterSummary: `active=${nextActive}`,
      reason: input.reason || 'Perubahan status pengguna platform',
      createdAt: serverTimestamp(),
    });
    await batch.commit();
    return { ok: true, user: { ...(snap.data() as PlatformUser), uid: input.uid, active: nextActive } };
  }
}

export async function softDeletePlatformUserViaApi(input: {
  uid: string;
  reason: string;
}): Promise<{ ok: boolean; user: PlatformUser }> {
  try {
    return await governanceRequest('/platform-users/delete', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  } catch (err) {
    if (!isApiBackendUnavailable(err)) throw err;
    const actor = requireCurrentUser();
    const ref = doc(db, 'platform_users', input.uid);
    const snap = await getDoc(ref);
    if (!snap.exists()) throw new Error('Pengguna platform tidak ditemukan.');
    const deletedAt = new Date().toISOString();
    const patch = {
      active: false,
      deleted: true,
      deletedAt,
      deletedBy: actor.uid,
      platformRole: 'none' as PlatformRole,
      updatedAt: serverTimestamp(),
    };
    const batch = writeBatch(db);
    batch.update(ref, patch);
    batch.set(doc(db, 'platform_audit_logs', `paud_${Date.now()}_${Math.random().toString(16).slice(2, 6)}`), {
      actorUid: actor.uid,
      actorEmail: actor.email || '',
      action: 'soft_delete_platform_user',
      module: 'platform_users',
      targetId: input.uid,
      beforeSummary: `role=${String(snap.data().platformRole || '')}`,
      afterSummary: 'deleted=true',
      reason: input.reason,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
    return { ok: true, user: { ...(snap.data() as PlatformUser), ...patch, uid: input.uid } };
  }
}
