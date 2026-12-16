import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { User } from 'firebase/auth';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { generateDocId, sanitizeId } from '../lib/formatters';
import type { PlatformUser, SubscriptionPlan, Tenant, TenantMembership, TenantRole } from '../types/farmo';

export const FOUNDER_EMAIL = 'tiramofarm@gmail.com';
export const TIRAMO_TENANT_ID = 'tiramo_farm';

export async function logPlatformAudit(params: {
  actorUid: string;
  actorEmail: string;
  action: string;
  module: string;
  targetId: string;
  beforeSummary: string;
  afterSummary: string;
  reason: string;
}) {
  const id = generateDocId('paudit');
  try {
    await setDoc(doc(db, 'platform_audit_logs', id), {
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
      action: params.action.slice(0, 80),
      module: params.module.slice(0, 80),
      targetId: params.targetId.slice(0, 128),
      beforeSummary: params.beforeSummary.slice(0, 500),
      afterSummary: params.afterSummary.slice(0, 500),
      reason: params.reason.slice(0, 300),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `platform_audit_logs/${id}`);
  }
}

export async function logTenantAudit(params: {
  tenantId: string;
  actorUid: string;
  actorEmail: string;
  role: string;
  module: string;
  action: string;
  beforeValue: string;
  afterValue: string;
  reason: string;
}) {
  const id = generateDocId('taudit');
  const path = `tenants/${params.tenantId}/audit_logs/${id}`;
  try {
    await setDoc(doc(db, 'tenants', params.tenantId, 'audit_logs', id), {
      tenantId: params.tenantId,
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
      role: params.role.slice(0, 60),
      module: params.module.slice(0, 60),
      action: params.action.slice(0, 80),
      beforeValue: params.beforeValue.slice(0, 800),
      afterValue: params.afterValue.slice(0, 800),
      reason: params.reason.slice(0, 300),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function bootstrapUserAndPlatform(user: User): Promise<PlatformUser> {
  const uid = user.uid;
  const email = (user.email ?? '').toLowerCase();
  const displayName = user.displayName || email.split('@')[0] || 'Pengguna FARMO HUB';
  const isFounderEmail = email === FOUNDER_EMAIL;

  const userRef = doc(db, 'platform_users', uid);
  let profile: PlatformUser;

  try {
    const snap = await getDoc(userRef);
    if (!snap.exists()) {
      profile = {
        uid,
        email,
        displayName: displayName.slice(0, 120),
        platformRole: isFounderEmail ? 'founder' : 'none',
        active: true,
        mfaEnabled: Boolean(user.emailVerified),
      };
      await setDoc(userRef, {
        ...profile,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      profile = snap.data() as PlatformUser;
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `platform_users/${uid}`);
  }

  if (isFounderEmail) {
    await ensurePlatformDefaultsAndTiramoTenant(user);
  }

  return profile;
}

async function ensurePlatformDefaultsAndTiramoTenant(user: User) {
  // 1. Seed default Subscription Plans if not present
  const starterRef = doc(db, 'subscription_plans', 'plan_starter');
  const starterSnap = await getDoc(starterRef);
  if (!starterSnap.exists()) {
    const batch = writeBatch(db);
    const plans: Omit<SubscriptionPlan, 'id'>[] = [
      {
        planId: 'plan_starter',
        code: 'starter',
        name: 'FARMO STARTER',
        description: 'Untuk petani dan usaha jamur skala kecil.',
        monthlyPrice: 249000,
        annualPrice: 2490000,
        trialDays: 14,
        maxUsers: 5,
        maxLocations: 1,
        storageQuotaMb: 512,
        aiQuotaMonthly: 0,
        features: ['Transaksi', 'Produksi', 'Baglog', 'Penjualan', 'OPEX', 'CAPEX', 'Dashboard Dasar', 'Excel & PDF'],
        active: true,
      },
      {
        planId: 'plan_professional',
        code: 'professional',
        name: 'FARMO PROFESSIONAL',
        description: 'Untuk usaha jamur yang berkembang dengan investor & kontrol anggaran.',
        monthlyPrice: 699000,
        annualPrice: 6990000,
        trialDays: 14,
        maxUsers: 20,
        maxLocations: 5,
        storageQuotaMb: 5120,
        aiQuotaMonthly: 50000,
        features: [
          'Semua Fitur Starter',
          'Investor Management',
          'Profit Sharing',
          'Financial Intelligence',
          'Inventory & Warehouse',
          'CRM',
          'Budget Management',
          'Approval Workflow',
          'Advanced Analytics',
        ],
        active: true,
      },
      {
        planId: 'plan_enterprise',
        code: 'enterprise',
        name: 'FARMO ENTERPRISE',
        description: 'Untuk perusahaan dan farm berskala besar dengan FARMO AI & IoT.',
        monthlyPrice: 1799000,
        annualPrice: 17990000,
        trialDays: 30,
        maxUsers: 100,
        maxLocations: 25,
        storageQuotaMb: 51200,
        aiQuotaMonthly: 500000,
        features: [
          'Semua Fitur Professional',
          'FARMO AI',
          'Production Forecasting',
          'IoT ESP32 Integration',
          'Multi-location Management',
          'Advanced Business Intelligence',
          'Dedicated Support',
        ],
        active: true,
      },
    ];

    for (const p of plans) {
      batch.set(doc(db, 'subscription_plans', p.planId), {
        ...p,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    batch.set(doc(db, 'platform_settings', 'global'), {
      registrationMode: 'approval_required',
      maintenanceMode: false,
      paymentGatewayProvider: 'midtrans',
      paymentGatewayEnabled: true,
      updatedBy: user.uid,
      updatedAt: serverTimestamp(),
    });

    const flags = [
      { key: 'farmo_ai', name: 'FARMO AI Assistant', description: 'Asisten analitik Gemini berbasis konteks tenant.', enabledGlobally: false, enabledPlans: ['enterprise'] },
      { key: 'iot_esp32', name: 'IoT Climate ESP32', description: 'Integrasi sensor suhu & kelembapan otomatis.', enabledGlobally: false, enabledPlans: ['enterprise'] },
      { key: 'investor_portal', name: 'Investor Portal', description: 'Akses laporan privat per investor.', enabledGlobally: false, enabledPlans: ['professional', 'enterprise'] },
    ];
    for (const f of flags) {
      batch.set(doc(db, 'feature_flags', f.key), {
        ...f,
        updatedBy: user.uid,
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
  }

  // 2. Ensure Tiramo Farm Tenant #1 exists
  const tiramoRef = doc(db, 'tenants', TIRAMO_TENANT_ID);
  const tiramoSnap = await getDoc(tiramoRef);
  if (!tiramoSnap.exists()) {
    const batch = writeBatch(db);
    const endIso = new Date(Date.now() + 365 * 86400_000).toISOString().slice(0, 10);
    batch.set(tiramoRef, {
      tenantId: TIRAMO_TENANT_ID,
      name: 'Tiramo Farm',
      email: FOUNDER_EMAIL,
      phone: '+62 812-0000-0000',
      address: 'Jawa Barat, Indonesia',
      businessType: 'Budidaya Jamur Tiram Terintegrasi',
      status: 'active',
      planId: 'plan_enterprise',
      billingCycle: 'annual',
      ownerUid: user.uid,
      ownerEmail: FOUNDER_EMAIL,
      storageUsedMb: 12,
      aiTokensUsed: 0,
      memberCount: 1,
      trialEndsAt: endIso,
      subscriptionEndsAt: endIso,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const memId = `${TIRAMO_TENANT_ID}_${user.uid}`;
    batch.set(doc(db, 'tenant_memberships', memId), {
      membershipId: memId,
      tenantId: TIRAMO_TENANT_ID,
      uid: user.uid,
      email: FOUNDER_EMAIL,
      displayName: user.displayName || 'Founder Tiramo Farm',
      role: 'tenant_super_admin',
      investorId: '',
      status: 'active',
      invitedBy: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
  }

  // 3. Seed Tiramo Farm Initial Master Data & Initial 4 Investors (once via sentinel)
  const sentinelRef = doc(db, 'tenants', TIRAMO_TENANT_ID, 'master_items', 'seed_sentinel');
  const sentinelSnap = await getDoc(sentinelRef);
  if (!sentinelSnap.exists()) {
    const batch = writeBatch(db);

    batch.set(sentinelRef, {
      tenantId: TIRAMO_TENANT_ID,
      createdBy: user.uid,
      itemType: 'category',
      code: 'INIT',
      name: 'Tiramo Master Bootstrap',
      subType: 'system',
      meta: 'Initialized once',
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const masterSeeds = [
      { id: 'coa_1101', itemType: 'account', code: '1101', name: 'Kas Operasional', subType: 'Asset', meta: 'Debit Normal' },
      { id: 'coa_1102', itemType: 'account', code: '1102', name: 'Bank Usaha', subType: 'Asset', meta: 'Debit Normal' },
      { id: 'coa_1201', itemType: 'account', code: '1201', name: 'Piutang Usaha', subType: 'Asset', meta: 'Debit Normal' },
      { id: 'coa_1501', itemType: 'account', code: '1501', name: 'Aset Tetap & Kumbung', subType: 'Asset', meta: 'CAPEX' },
      { id: 'coa_2101', itemType: 'account', code: '2101', name: 'Utang Upah & Supplier', subType: 'Liability', meta: 'Credit Normal' },
      { id: 'coa_3101', itemType: 'account', code: '3101', name: 'Modal Investor', subType: 'Equity', meta: 'Credit Normal' },
      { id: 'coa_4101', itemType: 'account', code: '4101', name: 'Pendapatan Penjualan Jamur', subType: 'Revenue', meta: 'Credit Normal' },
      { id: 'coa_5101', itemType: 'account', code: '5101', name: 'Biaya Pembelian Baglog', subType: 'Expense', meta: 'COGS' },
      { id: 'coa_5201', itemType: 'account', code: '5201', name: 'Biaya Tenaga Kerja & Panen', subType: 'Expense', meta: 'OPEX' },
      { id: 'coa_5301', itemType: 'account', code: '5301', name: 'Biaya Listrik, Air & Misting', subType: 'Expense', meta: 'OPEX' },
      { id: 'kumbung_1', itemType: 'kumbung', code: 'KMB-01', name: 'Kumbung 1 (Produksi Utama)', subType: 'Kapasitas 5.000 Baglog', meta: 'Target 24°C / 85% RH' },
      { id: 'kumbung_2', itemType: 'kumbung', code: 'KMB-02', name: 'Kumbung 2 (Inkubasi & Panen)', subType: 'Kapasitas 5.000 Baglog', meta: 'Target 24°C / 85% RH' },
      { id: 'prod_tiram_a', itemType: 'product', code: 'JTP-A', name: 'Jamur Tiram Putih Grade A', subType: 'Kg', meta: 'Harga Acuan Rp 16.000/kg' },
      { id: 'prod_tiram_b', itemType: 'product', code: 'JTP-B', name: 'Jamur Tiram Putih Grade B', subType: 'Kg', meta: 'Harga Acuan Rp 13.000/kg' },
    ];

    for (const m of masterSeeds) {
      batch.set(doc(db, 'tenants', TIRAMO_TENANT_ID, 'master_items', m.id), {
        tenantId: TIRAMO_TENANT_ID,
        createdBy: user.uid,
        itemType: m.itemType,
        code: m.code,
        name: m.name,
        subType: m.subType,
        meta: m.meta,
        active: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    // Initial 4 dynamic Tiramo Farm investor records (editable & tenant-scoped, never hardcoded in logic)
    const initialInvestors = [
      { id: 'inv_wa_hendra', name: 'Wa Hendra', email: '', capitalInvested: 0, ownershipPct: 25, allocationWeight: 1, specialTerms: 'Investor Awal Tiramo Farm — Lengkapi nominal modal dari Master Data workbook.' },
      { id: 'inv_nazah', name: 'Nazah', email: '', capitalInvested: 0, ownershipPct: 25, allocationWeight: 1, specialTerms: 'Investor Awal Tiramo Farm — Lengkapi nominal modal dari Master Data workbook.' },
      { id: 'inv_anjar', name: 'Anjar', email: '', capitalInvested: 0, ownershipPct: 25, allocationWeight: 1, specialTerms: 'Investor Awal Tiramo Farm — Lengkapi nominal modal dari Master Data workbook.' },
      { id: 'inv_syeikar', name: 'Syeikar', email: '', capitalInvested: 0, ownershipPct: 25, allocationWeight: 1, specialTerms: 'Investor Awal Tiramo Farm — Lengkapi nominal modal dari Master Data workbook.' },
    ];

    for (const inv of initialInvestors) {
      batch.set(doc(db, 'tenants', TIRAMO_TENANT_ID, 'investors', inv.id), {
        tenantId: TIRAMO_TENANT_ID,
        createdBy: user.uid,
        name: inv.name,
        email: inv.email,
        capitalInvested: inv.capitalInvested,
        ownershipPct: inv.ownershipPct,
        allocationWeight: inv.allocationWeight,
        specialTerms: inv.specialTerms,
        status: 'active',
        capitalHistory: [],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
  }
}

export async function fetchUserMemberships(uid: string): Promise<TenantMembership[]> {
  try {
    const q = query(
      collection(db, 'tenant_memberships'),
      where('uid', '==', uid),
      limit(50)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<TenantMembership, 'id'>) }))
      .filter((m) => m.status === 'active');
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'tenant_memberships');
  }
}

export async function registerTenantApplication(params: {
  user: User;
  companyName: string;
  email: string;
  phone: string;
  address: string;
  businessType: string;
  planId: string;
  registrationMode: 'approval_required' | 'automatic';
}): Promise<{ mode: 'automatic' | 'approval_required'; tenantId?: string }> {
  const { user, companyName, email, phone, address, businessType, planId, registrationMode } = params;

  if (registrationMode === 'automatic') {
    const tenantId = `${sanitizeId(companyName)}_${Date.now().toString(36)}`;
    const trialEnd = new Date(Date.now() + 14 * 86400_000).toISOString().slice(0, 10);
    const batch = writeBatch(db);

    const tenantPayload: Omit<Tenant, 'id'> = {
      tenantId,
      name: companyName.trim().slice(0, 120),
      email: email.trim().slice(0, 200),
      phone: phone.trim().slice(0, 40),
      address: address.trim().slice(0, 300),
      businessType: businessType.trim().slice(0, 80),
      status: 'trial',
      planId,
      billingCycle: 'monthly',
      ownerUid: user.uid,
      ownerEmail: user.email ?? email,
      storageUsedMb: 0,
      aiTokensUsed: 0,
      memberCount: 1,
      trialEndsAt: trialEnd,
      subscriptionEndsAt: trialEnd,
    };

    batch.set(doc(db, 'tenants', tenantId), {
      ...tenantPayload,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const memId = `${tenantId}_${user.uid}`;
    batch.set(doc(db, 'tenant_memberships', memId), {
      membershipId: memId,
      tenantId,
      uid: user.uid,
      email: user.email ?? email,
      displayName: user.displayName || companyName,
      role: 'tenant_super_admin' as TenantRole,
      investorId: '',
      status: 'active',
      invitedBy: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
    return { mode: 'automatic', tenantId };
  }

  const reqId = generateDocId('treq');
  try {
    await setDoc(doc(db, 'tenant_requests', reqId), {
      companyName: companyName.trim().slice(0, 120),
      email: email.trim().slice(0, 200),
      phone: phone.trim().slice(0, 40),
      address: address.trim().slice(0, 300),
      businessType: businessType.trim().slice(0, 80),
      planId,
      requesterUid: user.uid,
      status: 'pending',
      reviewedBy: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return { mode: 'approval_required' };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `tenant_requests/${reqId}`);
  }
}

export async function approveTenantRequest(params: {
  requestId: string;
  companyName: string;
  email: string;
  phone: string;
  address: string;
  businessType: string;
  planId: string;
  requesterUid: string;
  reviewer: User;
}) {
  const tenantId = `${sanitizeId(params.companyName)}_${Date.now().toString(36)}`;
  const trialEnd = new Date(Date.now() + 14 * 86400_000).toISOString().slice(0, 10);
  const batch = writeBatch(db);

  batch.update(doc(db, 'tenant_requests', params.requestId), {
    status: 'approved',
    reviewedBy: params.reviewer.uid,
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'tenants', tenantId), {
    tenantId,
    name: params.companyName,
    email: params.email,
    phone: params.phone,
    address: params.address,
    businessType: params.businessType,
    status: 'trial',
    planId: params.planId,
    billingCycle: 'monthly',
    ownerUid: params.requesterUid,
    ownerEmail: params.email,
    storageUsedMb: 0,
    aiTokensUsed: 0,
    memberCount: 1,
    trialEndsAt: trialEnd,
    subscriptionEndsAt: trialEnd,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  const memId = `${tenantId}_${params.requesterUid}`;
  batch.set(doc(db, 'tenant_memberships', memId), {
    membershipId: memId,
    tenantId,
    uid: params.requesterUid,
    email: params.email,
    displayName: params.companyName,
    role: 'tenant_super_admin',
    investorId: '',
    status: 'active',
    invitedBy: params.reviewer.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  await batch.commit();

  await logPlatformAudit({
    actorUid: params.reviewer.uid,
    actorEmail: params.reviewer.email ?? '',
    action: 'APPROVE_TENANT_REQUEST',
    module: 'Tenant Onboarding',
    targetId: tenantId,
    beforeSummary: `Request ${params.requestId} pending`,
    afterSummary: `Tenant ${params.companyName} (${tenantId}) created on trial`,
    reason: 'Approved by Founder/Platform Admin',
  });

  return tenantId;
}
