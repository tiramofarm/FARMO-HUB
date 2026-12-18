import express, { NextFunction, Request, Response } from 'express';
import crypto from 'crypto';
import { DecodedIdToken } from 'firebase-admin/auth';
import {
  commitFirestoreWrites,
  fetchFirestoreCollection,
  fetchFirestoreCollectionAll,
  fetchFirestoreDoc,
  FirestoreWrite,
  runFirestoreQuery,
  toFields,
} from './serverFirestoreRest.js';
import { sendErrorResponse } from './serverErrorHandler.js';

export interface GovernanceRouterDeps {
  projectId: string;
  firestoreBase: string;
  validIdRegex: RegExp;
  requireAuth: (req: GovernanceAuthedRequest, res: Response, next: NextFunction) => Promise<void> | void;
}

export interface GovernanceAuthedRequest extends Request {
  authUser?: DecodedIdToken;
  idToken?: string;
  platformUser?: Record<string, unknown> | null;
}

export const PRIMARY_FOUNDER_EMAIL = 'tiramofarm@gmail.com';
export const PRIMARY_PROTECTED_TENANT_ID = 'tiramo_farm';

const VALID_PLATFORM_ROLES = new Set(['founder', 'platform_admin', 'support_admin', 'none']);
const VALID_BILLING_CYCLES = new Set(['monthly', 'annual']);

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

function dbDocPath(deps: GovernanceRouterDeps, relativeDocPath: string): string {
  const dbId = deps.firestoreBase.split('/databases/')[1].split('/documents')[0];
  return `projects/${deps.projectId}/databases/${dbId}/documents/${relativeDocPath}`;
}

async function commitDeletesInChunks(
  deps: GovernanceRouterDeps,
  idToken: string,
  relativeDocPaths: string[],
  chunkSize = 350,
): Promise<number> {
  const uniquePaths = Array.from(new Set(relativeDocPaths.filter(Boolean)));
  for (let i = 0; i < uniquePaths.length; i += chunkSize) {
    const slice = uniquePaths.slice(i, i + chunkSize);
    const writes: FirestoreWrite[] = slice.map((relPath) => ({
      delete: dbDocPath(deps, relPath),
    }));
    await commitFirestoreWrites(deps.firestoreBase, idToken, writes);
  }
  return uniquePaths.length;
}

function str(val: unknown, maxLen = 200): string {
  return String(val ?? '').trim().slice(0, maxLen);
}

function sanitizeTenantSlug(companyName: string): string {
  const slug = companyName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  const suffix = crypto.randomBytes(2).toString('hex');
  return `${slug || 'farm'}_${suffix}`;
}

const JAKARTA_TZ = 'Asia/Jakarta';
const VALID_SUBSCRIPTION_STATUSES = new Set(['active', 'trial', 'suspended', 'inactive', 'expired', 'cancelled']);
const VALID_PAYMENT_STATUSES = new Set(['unpaid', 'pending_verification', 'paid', 'rejected']);
const PENDING_REQUEST_STATUSES = new Set(['pending', 'pending_payment', 'pending_verification']);

function getTodayJakartaYmd(nowMs = Date.now()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: JAKARTA_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(nowMs));
  const y = parts.find((p) => p.type === 'year')?.value || '2026';
  const m = parts.find((p) => p.type === 'month')?.value || '01';
  const d = parts.find((p) => p.type === 'day')?.value || '01';
  return `${y}-${m}-${d}`;
}

function parseJakartaYmdToDate(ymd: string, mode: 'start' | 'end'): Date | null {
  const clean = str(ymd, 40);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return null;
  const suffix = mode === 'start' ? 'T00:00:00.000+07:00' : 'T23:59:59.999+07:00';
  const ms = Date.parse(`${clean}${suffix}`);
  return Number.isFinite(ms) ? new Date(ms) : null;
}

function addDaysToJakartaYmd(ymd: string, days: number): string {
  const start = parseJakartaYmdToDate(ymd, 'start') ?? new Date();
  return getTodayJakartaYmd(start.getTime() + Math.round(days) * 86_400_000);
}

function parseUnknownDateToMs(val: unknown): number | null {
  if (!val) return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  if (val instanceof Date) return Number.isFinite(val.getTime()) ? val.getTime() : null;
  if (typeof val === 'string') {
    const clean = val.trim();
    if (!clean) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
      const ms = Date.parse(`${clean}T23:59:59.999+07:00`);
      return Number.isFinite(ms) ? ms : null;
    }
    const ms = Date.parse(clean);
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

function generateReferenceCode(prefix: 'REG' | 'REN'): string {
  const datePart = getTodayJakartaYmd().replace(/-/g, '');
  const rand = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `${prefix}-${datePart}-${rand}`;
}

function buildAuditWrite(
  deps: GovernanceRouterDeps,
  params: {
    actorUid: string;
    actorEmail: string;
    action: string;
    module: string;
    targetId: string;
    beforeSummary: string;
    afterSummary: string;
    reason: string;
  },
): { write: FirestoreWrite; logId: string } {
  const logId = `paud_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const write: FirestoreWrite = {
    update: {
      name: dbDocPath(deps, `platform_audit_logs/${logId}`),
      fields: toFields({
        actorUid: str(params.actorUid, 128),
        actorEmail: str(params.actorEmail, 200),
        action: str(params.action, 80),
        module: str(params.module, 80),
        targetId: str(params.targetId, 128),
        beforeSummary: str(params.beforeSummary, 500),
        afterSummary: str(params.afterSummary, 500),
        reason: str(params.reason, 300),
      }),
    },
    updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
  };
  return { write, logId };
}

function isBootstrappedFounderEmail(email?: string | null): boolean {
  return String(email || '').trim().toLowerCase() === PRIMARY_FOUNDER_EMAIL;
}

export function resolveCallerPlatformRole(
  authUser: DecodedIdToken,
  platformUserDoc: Record<string, unknown> | null,
): 'founder' | 'platform_admin' | 'support_admin' | 'none' {
  if (isBootstrappedFounderEmail(authUser.email)) return 'founder';
  if (!platformUserDoc) return 'none';
  if (platformUserDoc.active !== true || platformUserDoc.deleted === true) return 'none';
  const role = String(platformUserDoc.platformRole || 'none');
  if (role === 'founder' || role === 'platform_admin' || role === 'support_admin') {
    return role;
  }
  return 'none';
}

export function canManagePlatformTarget(
  callerRole: 'founder' | 'platform_admin' | 'support_admin' | 'none',
  callerEmail: string,
  callerUid: string,
  target: { uid: string; email: string; platformRole: string },
  desiredRole?: string,
): { allowed: boolean; reason?: string } {
  if (callerRole !== 'founder' && callerRole !== 'platform_admin') {
    return { allowed: false, reason: 'Hanya Founder atau Platform Admin yang diizinkan mengelola pengguna platform.' };
  }
  if (target.uid === callerUid) {
    return { allowed: false, reason: 'Anda tidak dapat mengubah status, peran, atau menghapus akun Anda sendiri.' };
  }
  if (isBootstrappedFounderEmail(target.email)) {
    return {
      allowed: false,
      reason: 'Primary Super Admin (Founder Utama) dilindungi sistem dan tidak dapat dinonaktifkan, diturunkan perannya, atau dihapus.',
    };
  }
  if (target.platformRole === 'founder' && !isBootstrappedFounderEmail(callerEmail)) {
    return {
      allowed: false,
      reason: 'Hanya Founder Utama yang dapat mengelola akun dengan peran Founder.',
    };
  }
  if (callerRole === 'platform_admin') {
    if (target.platformRole === 'founder' || target.platformRole === 'platform_admin') {
      return {
        allowed: false,
        reason: 'Platform Admin tidak memiliki izin untuk mengubah akun Founder atau sesama Platform Admin (least privilege).',
      };
    }
    if (desiredRole && !['support_admin', 'none'].includes(desiredRole)) {
      return {
        allowed: false,
        reason: 'Platform Admin hanya dapat menetapkan peran Support Admin atau None.',
      };
    }
  }
  return { allowed: true };
}

export function createGovernanceRouter(deps: GovernanceRouterDeps) {
  const router = express.Router();

  async function requirePlatformAdmin(req: GovernanceAuthedRequest, res: Response) {
    const authUser = req.authUser!;
    const idToken = req.idToken!;
    const platformUserDoc =
      req.platformUser !== undefined
        ? req.platformUser
        : await fetchFirestoreDoc(deps.firestoreBase, `platform_users/${authUser.uid}`, idToken);
    const callerRole = resolveCallerPlatformRole(authUser, platformUserDoc);
    if (callerRole !== 'founder' && callerRole !== 'platform_admin') {
      res.status(403).json({ error: 'Akses ditolak: Hak akses Platform Admin atau Founder diperlukan.' });
      return null;
    }
    return {
      uid: authUser.uid,
      email: authUser.email || '',
      role: callerRole,
      isPrimaryFounder: isBootstrappedFounderEmail(authUser.email),
      idToken,
    };
  }

  async function checkSingleTenantEligibility(uid: string, idToken: string): Promise<{
    eligible: boolean;
    reason?: string;
    existingTenantId?: string;
    existingTenantName?: string;
    pendingRequestId?: string;
    pendingCompanyName?: string;
    lockDoc?: Record<string, unknown> | null;
  }> {
    // 1. Deterministic lock document check
    const lockDoc = await fetchFirestoreDoc(deps.firestoreBase, `tenant_owner_locks/${uid}`, idToken);
    if (lockDoc) {
      const lockStatus = String(lockDoc.status || 'active');
      const lockedTenantId = String(lockDoc.tenantId || '');
      const lockedReqId = String(lockDoc.requestId || '');
      if (lockStatus === 'pending') {
        return {
          eligible: false,
          pendingRequestId: lockedReqId,
          lockDoc,
          reason:
            'Akun Google ini sudah memiliki permohonan pendaftaran tenant yang sedang menunggu persetujuan. Satu akun Google hanya boleh mendaftarkan satu tenant.',
        };
      }
      if (lockedTenantId) {
        const existingTenant = await fetchFirestoreDoc(deps.firestoreBase, `tenants/${lockedTenantId}`, idToken);
        return {
          eligible: false,
          existingTenantId: lockedTenantId,
          existingTenantName: existingTenant ? String(existingTenant.name || lockedTenantId) : lockedTenantId,
          lockDoc,
          reason: `Akun Google ini sudah terdaftar sebagai Super Admin utama pada tenant "${existingTenant ? String(existingTenant.name || lockedTenantId) : lockedTenantId}". Satu akun Google hanya boleh memiliki satu tenant.`,
        };
      }
      return {
        eligible: false,
        lockDoc,
        reason: 'Akun Google ini telah menggunakan kuota pendaftaran satu tenant.',
      };
    }

    // 2. Legacy tenants ownership check (tenants where ownerUid == uid)
    const ownedTenants = await runFirestoreQuery(
      deps.firestoreBase,
      'tenants',
      [{ field: 'ownerUid', op: 'EQUAL', value: uid }],
      idToken,
      5,
    );
    if (ownedTenants.length > 0) {
      const first = ownedTenants[0];
      const existingTenantId = String(first.tenantId || first.id || '');
      const existingTenantName = String(first.name || existingTenantId);
      return {
        eligible: false,
        existingTenantId,
        existingTenantName,
        reason: `Akun Google ini sudah terdaftar sebagai Super Admin utama pada tenant "${existingTenantName}". Satu akun Google hanya boleh mendaftarkan satu tenant.`,
      };
    }

    // 3. Legacy pending tenant_requests check (pending / pending_payment / pending_verification)
    const userRequests = await runFirestoreQuery(
      deps.firestoreBase,
      'tenant_requests',
      [{ field: 'requesterUid', op: 'EQUAL', value: uid }],
      idToken,
      10,
    );
    const pendingReq = userRequests.find((r) => PENDING_REQUEST_STATUSES.has(String(r.status || '')));
    if (pendingReq) {
      return {
        eligible: false,
        pendingRequestId: String(pendingReq.id || ''),
        pendingCompanyName: String(pendingReq.companyName || ''),
        reason: `Akun Google ini sudah memiliki permohonan pendaftaran tenant "${String(pendingReq.companyName || '')}" yang masih diproses.`,
      };
    }

    return { eligible: true };
  }

  // ---------------------------------------------------------------------------
  // 1. GET /api/governance/registration-eligibility
  // ---------------------------------------------------------------------------
  router.get('/registration-eligibility', deps.requireAuth, async (req: GovernanceAuthedRequest, res: Response) => {
    try {
      const uid = req.authUser!.uid;
      const idToken = req.idToken!;
      const result = await checkSingleTenantEligibility(uid, idToken);
      res.json({
        eligible: result.eligible,
        reason: result.reason || null,
        existingTenantId: result.existingTenantId || null,
        existingTenantName: result.existingTenantName || null,
        pendingRequestId: result.pendingRequestId || null,
        pendingCompanyName: result.pendingCompanyName || null,
      });
    } catch (err) {
      sendErrorResponse(req, res, {
        module: 'governance:onboarding',
        operation: 'registration_eligibility',
        err,
        fallbackMessage: 'Gagal memeriksa kelayakan registrasi tenant.',
      });
    }
  });

  // ---------------------------------------------------------------------------
  // 2. POST /api/governance/tenants/register (Single Tenant Registration Policy)
  // ---------------------------------------------------------------------------
  router.post('/tenants/register', deps.requireAuth, async (req: GovernanceAuthedRequest, res: Response) => {
    try {
      const authUser = req.authUser!;
      const idToken = req.idToken!;
      const body = req.body as {
        fullName?: string;
        companyName?: string;
        email?: string;
        phone?: string;
        address?: string;
        businessType?: string;
        planId?: string;
        billingCycle?: 'monthly' | 'annual';
        amount?: number;
      };

      const companyName = str(body.companyName, 120);
      const email = str(body.email || authUser.email, 200).toLowerCase();
      const phone = str(body.phone, 40);
      const address = str(body.address, 300);
      const businessType = str(body.businessType || 'Budidaya Jamur', 80);
      const planId = str(body.planId || 'plan_starter', 64);
      const billingCycle: 'monthly' | 'annual' = body.billingCycle === 'annual' ? 'annual' : 'monthly';

      if (companyName.length < 2) {
        res.status(400).json({ error: 'Nama perusahaan / farm minimal 2 karakter.' });
        return;
      }
      if (!email || !email.includes('@')) {
        res.status(400).json({ error: 'Email bisnis tidak valid.' });
        return;
      }
      if (!deps.validIdRegex.test(planId)) {
        res.status(400).json({ error: 'Paket langganan tidak valid.' });
        return;
      }

      // Enforce Single Tenant Registration Policy
      const eligibility = await checkSingleTenantEligibility(authUser.uid, idToken);
      if (!eligibility.eligible) {
        res.status(409).json({
          code: 'DUPLICATE_TENANT_REGISTRATION',
          error:
            eligibility.reason ||
            'Akun Google ini sudah terdaftar sebagai pemilik tenant. Satu akun Google hanya boleh mendaftarkan satu tenant.',
          existingTenantId: eligibility.existingTenantId || null,
          existingTenantName: eligibility.existingTenantName || null,
          pendingRequestId: eligibility.pendingRequestId || null,
        });
        return;
      }

      const [settingsDoc, planDoc] = await Promise.all([
        fetchFirestoreDoc(deps.firestoreBase, 'platform_settings/global', idToken),
        fetchFirestoreDoc(deps.firestoreBase, `subscription_plans/${planId}`, idToken),
      ]);
      const registrationMode =
        settingsDoc && settingsDoc.registrationMode === 'automatic' ? 'automatic' : 'approval_required';

      const planAmount = planDoc
        ? Number(
            billingCycle === 'annual'
              ? (planDoc.annualPrice ?? planDoc.priceAnnual)
              : (planDoc.monthlyPrice ?? planDoc.priceMonthly),
          ) || Math.max(0, Number(body.amount || 0))
        : Math.max(0, Number(body.amount || 0));
      const planDurationDays = planDoc
        ? Number(billingCycle === 'annual' ? planDoc.annualDurationDays || 365 : planDoc.monthlyDurationDays || 30)
        : billingCycle === 'annual'
          ? 365
          : 30;

      const ownerEmail = str(authUser.email || email, 200).toLowerCase();
      const displayName = str(body.fullName || authUser.name || ownerEmail.split('@')[0] || 'Super Admin', 120);
      const todayYmd = getTodayJakartaYmd();

      if (registrationMode === 'automatic') {
        const tenantId = sanitizeTenantSlug(companyName);
        const trialEndsAt = addDaysToJakartaYmd(todayYmd, 14);
        const subscriptionEndsAt = addDaysToJakartaYmd(todayYmd, planDurationDays);
        const subscriptionStartTs = parseJakartaYmdToDate(todayYmd, 'start')!;
        const subscriptionEndTs = parseJakartaYmdToDate(subscriptionEndsAt, 'end')!;
        const membershipId = `${tenantId}_${authUser.uid}`;

        const lockWrite: FirestoreWrite = {
          update: {
            name: dbDocPath(deps, `tenant_owner_locks/${authUser.uid}`),
            fields: toFields({
              ownerUid: authUser.uid,
              ownerEmail,
              tenantId,
              requestId: '',
              status: 'active',
            }),
          },
          updateTransforms: [
            { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ],
          currentDocument: { exists: false },
        };

        const tenantWrite: FirestoreWrite = {
          update: {
            name: dbDocPath(deps, `tenants/${tenantId}`),
            fields: toFields({
              tenantId,
              name: companyName,
              email,
              phone,
              address,
              businessType,
              status: 'trial',
              subscriptionStatus: 'trial',
              paymentStatus: 'unpaid',
              planId,
              billingCycle,
              ownerUid: authUser.uid,
              ownerEmail,
              storageUsedMb: 0,
              aiTokensUsed: 0,
              memberCount: 1,
              trialEndsAt,
              subscriptionStartAt: todayYmd,
              subscriptionEndsAt,
              subscriptionStartTs,
              subscriptionEndTs,
            }),
          },
          updateTransforms: [
            { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ],
          currentDocument: { exists: false },
        };

        const membershipWrite: FirestoreWrite = {
          update: {
            name: dbDocPath(deps, `tenant_memberships/${membershipId}`),
            fields: toFields({
              membershipId,
              tenantId,
              uid: authUser.uid,
              email: ownerEmail,
              displayName,
              role: 'tenant_super_admin',
              investorId: '',
              status: 'active',
              invitedBy: 'self_registration',
            }),
          },
          updateTransforms: [
            { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ],
          currentDocument: { exists: false },
        };

        const { write: auditWrite } = buildAuditWrite(deps, {
          actorUid: authUser.uid,
          actorEmail: ownerEmail,
          action: 'tenant_self_registered',
          module: 'onboarding',
          targetId: tenantId,
          beforeSummary: 'none',
          afterSummary: `${companyName} (${planId}, ${billingCycle}, status=trial, ends=${subscriptionEndsAt})`,
          reason: 'Self-service automatic tenant registration (1-account-1-tenant verified)',
        });

        await commitFirestoreWrites(deps.firestoreBase, idToken, [
          lockWrite,
          tenantWrite,
          membershipWrite,
          auditWrite,
        ]);

        res.status(201).json({
          mode: 'automatic',
          tenantId,
          message: `Tenant "${companyName}" berhasil dibuat dan langsung aktif hingga ${subscriptionEndsAt}.`,
        });
        return;
      }

      // approval_required mode -> manual payment + WhatsApp confirmation flow
      const requestId = `req_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
      const referenceCode = generateReferenceCode('REG');

      const lockWrite: FirestoreWrite = {
        update: {
          name: dbDocPath(deps, `tenant_owner_locks/${authUser.uid}`),
          fields: toFields({
            ownerUid: authUser.uid,
            ownerEmail,
            tenantId: '',
            requestId,
            status: 'pending',
          }),
        },
        updateTransforms: [
          { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
          { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
        ],
        currentDocument: { exists: false },
      };

      const reqWrite: FirestoreWrite = {
        update: {
          name: dbDocPath(deps, `tenant_requests/${requestId}`),
          fields: toFields({
            fullName: displayName,
            companyName,
            email,
            phone,
            address,
            businessType,
            planId,
            billingCycle,
            amount: planAmount,
            referenceCode,
            requesterUid: authUser.uid,
            status: 'pending_payment',
            reviewedBy: '',
            verificationNotes: '',
            rejectionReason: '',
            whatsappConfirmedAt: '',
            approvedTenantId: '',
          }),
        },
        updateTransforms: [
          { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
          { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
        ],
        currentDocument: { exists: false },
      };

      const { write: auditWrite } = buildAuditWrite(deps, {
        actorUid: authUser.uid,
        actorEmail: ownerEmail,
        action: 'tenant_request_submitted',
        module: 'onboarding',
        targetId: requestId,
        beforeSummary: 'none',
        afterSummary: `${companyName} (${planId}, ${billingCycle}, Rp${planAmount}, ref=${referenceCode}, status=pending_payment)`,
        reason: 'Tenant onboarding application submitted (manual payment & Founder verification required)',
      });

      await commitFirestoreWrites(deps.firestoreBase, idToken, [lockWrite, reqWrite, auditWrite]);

      res.status(201).json({
        mode: 'approval_required',
        requestId,
        referenceCode,
        amount: planAmount,
        billingCycle,
        status: 'pending_payment',
        message: 'Registrasi tercatat! Silakan lakukan transfer manual & konfirmasi ke WhatsApp Founder FARMO HUB.',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal mendaftarkan tenant.';
      if (msg.includes('ALREADY_EXISTS') || msg.includes('409') || msg.includes('PERMISSION_DENIED')) {
        res.status(409).json({
          code: 'DUPLICATE_TENANT_REGISTRATION',
          error:
            'Pendaftaran ditolak: Akun Google ini sudah terdaftar memiliki tenant atau memiliki permohonan aktif.',
        });
        return;
      }
      sendErrorResponse(req, res, {
        module: 'governance:onboarding',
        operation: 'register_tenant',
        err,
        fallbackMessage: 'Gagal mendaftarkan tenant baru.',
      });
    }
  });

  // ---------------------------------------------------------------------------
  // 2b. POST /api/governance/tenants/confirm-payment (Manual Payment WhatsApp Confirmation)
  // ---------------------------------------------------------------------------
  router.post('/tenants/confirm-payment', deps.requireAuth, async (req: GovernanceAuthedRequest, res: Response) => {
    try {
      const authUser = req.authUser!;
      const idToken = req.idToken!;
      const { requestId } = req.body as { requestId?: string };
      if (!requestId || !deps.validIdRegex.test(requestId)) {
        res.status(400).json({ error: 'requestId tidak valid.' });
        return;
      }

      const reqDoc = await fetchFirestoreDoc(deps.firestoreBase, `tenant_requests/${requestId}`, idToken);
      if (!reqDoc) {
        res.status(404).json({ error: 'Permohonan registrasi tidak ditemukan.' });
        return;
      }
      if (String(reqDoc.requesterUid || '') !== authUser.uid) {
        res.status(403).json({ error: 'Anda tidak memiliki izin untuk mengonfirmasi permohonan milik akun lain.' });
        return;
      }
      const curStatus = String(reqDoc.status || '');
      if (!PENDING_REQUEST_STATUSES.has(curStatus)) {
        res.status(409).json({ error: `Status permohonan saat ini "${curStatus}" tidak dapat diubah ke menunggu verifikasi.` });
        return;
      }

      const nowIso = new Date().toISOString();
      const reqWrite: FirestoreWrite = {
        update: {
          name: dbDocPath(deps, `tenant_requests/${requestId}`),
          fields: toFields({
            status: 'pending_verification',
            whatsappConfirmedAt: nowIso,
          }),
        },
        updateMask: { fieldPaths: ['status', 'whatsappConfirmedAt'] },
        updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
        currentDocument: { exists: true },
      };

      const { write: auditWrite } = buildAuditWrite(deps, {
        actorUid: authUser.uid,
        actorEmail: str(authUser.email || reqDoc.email, 200),
        action: 'confirm_manual_payment_whatsapp',
        module: 'onboarding',
        targetId: requestId,
        beforeSummary: `status=${curStatus}; ref=${String(reqDoc.referenceCode || '')}`,
        afterSummary: `status=pending_verification; whatsappConfirmedAt=${nowIso}`,
        reason: 'Pemohon menekan tombol konfirmasi pembayaran manual via WhatsApp Founder',
      });

      await commitFirestoreWrites(deps.firestoreBase, idToken, [reqWrite, auditWrite]);

      res.json({
        ok: true,
        requestId,
        status: 'pending_verification',
        whatsappConfirmedAt: nowIso,
      });
    } catch (err) {
      sendErrorResponse(req, res, {
        module: 'governance:onboarding',
        operation: 'confirm_payment',
        err,
        fallbackMessage: 'Gagal memperbarui status konfirmasi pembayaran.',
      });
    }
  });

  // ---------------------------------------------------------------------------
  // 3. POST /api/governance/tenants/approve-request
  // ---------------------------------------------------------------------------
  router.post('/tenants/approve-request', deps.requireAuth, async (req: GovernanceAuthedRequest, res: Response) => {
    try {
      const admin = await requirePlatformAdmin(req, res);
      if (!admin) return;

      const body = req.body as {
        requestId?: string;
        planId?: string;
        billingCycle?: 'monthly' | 'annual';
        amount?: number;
        startDate?: string;
        endDate?: string;
        initialStatus?: 'active' | 'trial';
        verificationNotes?: string;
      };
      const requestId = str(body.requestId, 128);
      if (!requestId || !deps.validIdRegex.test(requestId)) {
        res.status(400).json({ error: 'requestId tidak valid.' });
        return;
      }

      const reqDoc = await fetchFirestoreDoc(deps.firestoreBase, `tenant_requests/${requestId}`, admin.idToken);
      if (!reqDoc) {
        res.status(404).json({ error: 'Permohonan tenant tidak ditemukan.' });
        return;
      }
      const curStatus = String(reqDoc.status || '');
      if (!PENDING_REQUEST_STATUSES.has(curStatus)) {
        res.status(409).json({ error: `Permohonan ini sudah berstatus "${curStatus}".` });
        return;
      }

      const requesterUid = str(reqDoc.requesterUid, 128);
      const companyName = str(reqDoc.companyName, 120);
      const fullName = str(reqDoc.fullName || '', 120);
      const email = str(reqDoc.email, 200);
      const phone = str(reqDoc.phone, 40);
      const address = str(reqDoc.address, 300);
      const businessType = str(reqDoc.businessType || 'Budidaya Jamur', 80);
      const planId = str(body.planId || reqDoc.planId || 'plan_starter', 64);
      const billingCycle: 'monthly' | 'annual' =
        body.billingCycle === 'annual' || (!body.billingCycle && reqDoc.billingCycle === 'annual')
          ? 'annual'
          : 'monthly';
      const initialStatus: 'active' | 'trial' = body.initialStatus === 'trial' ? 'trial' : 'active';
      const verificationNotes = str(body.verificationNotes || 'Pembayaran manual diverifikasi oleh Founder', 500);

      if (!deps.validIdRegex.test(planId)) {
        res.status(400).json({ error: 'planId tidak valid.' });
        return;
      }

      // Re-verify requester does not already own another active tenant
      const existingOwned = await runFirestoreQuery(
        deps.firestoreBase,
        'tenants',
        [{ field: 'ownerUid', op: 'EQUAL', value: requesterUid }],
        admin.idToken,
        5,
      );
      if (existingOwned.length > 0) {
        res.status(409).json({
          code: 'DUPLICATE_TENANT_OWNER',
          error: `Persetujuan ditolak: Akun ${email} sudah memiliki tenant (${String(existingOwned[0].name || existingOwned[0].tenantId)}).`,
        });
        return;
      }

      const existingLock = await fetchFirestoreDoc(
        deps.firestoreBase,
        `tenant_owner_locks/${requesterUid}`,
        admin.idToken,
      );
      if (existingLock && existingLock.status !== 'pending' && String(existingLock.tenantId || '') !== '') {
        res.status(409).json({
          code: 'DUPLICATE_TENANT_OWNER',
          error: `Persetujuan ditolak: Akun Google pemohon sudah terkunci pada tenant ${String(existingLock.tenantId)}.`,
        });
        return;
      }

      const planDoc = await fetchFirestoreDoc(deps.firestoreBase, `subscription_plans/${planId}`, admin.idToken);
      const defaultDuration = planDoc
        ? Number(billingCycle === 'annual' ? planDoc.annualDurationDays || 365 : planDoc.monthlyDurationDays || 30)
        : billingCycle === 'annual'
          ? 365
          : 30;
      const defaultAmount = planDoc
        ? Number(
            billingCycle === 'annual'
              ? (planDoc.annualPrice ?? planDoc.priceAnnual)
              : (planDoc.monthlyPrice ?? planDoc.priceMonthly),
          ) || Number(reqDoc.amount || 0)
        : Number(reqDoc.amount || 0);
      const verifiedAmount =
        typeof body.amount === 'number' && Number.isFinite(body.amount) && body.amount >= 0
          ? body.amount
          : Number(reqDoc.amount || defaultAmount || 0);

      const todayYmd = getTodayJakartaYmd();
      const startDateYmd =
        body.startDate && /^\d{4}-\d{2}-\d{2}$/.test(body.startDate) ? body.startDate : todayYmd;
      const endDateYmd =
        body.endDate && /^\d{4}-\d{2}-\d{2}$/.test(body.endDate)
          ? body.endDate
          : addDaysToJakartaYmd(startDateYmd, defaultDuration);

      const subscriptionStartTs = parseJakartaYmdToDate(startDateYmd, 'start');
      const subscriptionEndTs = parseJakartaYmdToDate(endDateYmd, 'end');
      if (!subscriptionStartTs || !subscriptionEndTs || subscriptionEndTs.getTime() <= subscriptionStartTs.getTime()) {
        res.status(400).json({ error: 'Tanggal berakhir langganan harus lebih besar dari tanggal mulai.' });
        return;
      }

      const tenantId = sanitizeTenantSlug(companyName);
      const trialEndsAt = initialStatus === 'trial' ? endDateYmd : startDateYmd;
      const membershipId = `${tenantId}_${requesterUid}`;
      const nowIso = new Date().toISOString();
      const referenceCode = str(reqDoc.referenceCode || generateReferenceCode('REG'), 64);

      const lockWrite: FirestoreWrite = existingLock
        ? {
            update: {
              name: dbDocPath(deps, `tenant_owner_locks/${requesterUid}`),
              fields: toFields({
                tenantId,
                requestId,
                status: 'active',
              }),
            },
            updateMask: { fieldPaths: ['tenantId', 'requestId', 'status'] },
            updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
            currentDocument: { exists: true },
          }
        : {
            update: {
              name: dbDocPath(deps, `tenant_owner_locks/${requesterUid}`),
              fields: toFields({
                ownerUid: requesterUid,
                ownerEmail: email,
                tenantId,
                requestId,
                status: 'active',
              }),
            },
            updateTransforms: [
              { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
              { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
            ],
            currentDocument: { exists: false },
          };

      const tenantWrite: FirestoreWrite = {
        update: {
          name: dbDocPath(deps, `tenants/${tenantId}`),
          fields: toFields({
            tenantId,
            name: companyName,
            email,
            phone,
            address,
            businessType,
            status: initialStatus,
            subscriptionStatus: initialStatus,
            paymentStatus: 'paid',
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
            subscriptionStartTs,
            subscriptionEndTs,
            approvedBy: admin.uid,
            approvedAt: nowIso,
            lastRenewalAt: nowIso,
          }),
        },
        updateTransforms: [
          { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
          { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
        ],
        currentDocument: { exists: false },
      };

      const membershipWrite: FirestoreWrite = {
        update: {
          name: dbDocPath(deps, `tenant_memberships/${membershipId}`),
          fields: toFields({
            membershipId,
            tenantId,
            uid: requesterUid,
            email,
            displayName: fullName || email.split('@')[0] || 'Tenant Owner',
            role: 'tenant_super_admin',
            investorId: '',
            status: 'active',
            invitedBy: admin.uid,
          }),
        },
        updateTransforms: [
          { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
          { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
        ],
        currentDocument: { exists: false },
      };

      const reqUpdateWrite: FirestoreWrite = {
        update: {
          name: dbDocPath(deps, `tenant_requests/${requestId}`),
          fields: toFields({
            status: 'approved',
            reviewedBy: admin.uid,
            verificationNotes,
            approvedTenantId: tenantId,
          }),
        },
        updateMask: { fieldPaths: ['status', 'reviewedBy', 'verificationNotes', 'approvedTenantId'] },
        updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
        currentDocument: { exists: true },
      };

      const paymentId = `pay_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
      const paymentWrite: FirestoreWrite = {
        update: {
          name: dbDocPath(deps, `platform_payments/${paymentId}`),
          fields: toFields({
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
            verifiedBy: admin.uid,
            paidAt: nowIso,
          }),
        },
        updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
        currentDocument: { exists: false },
      };

      const { write: auditWrite } = buildAuditWrite(deps, {
        actorUid: admin.uid,
        actorEmail: admin.email,
        action: 'approve_tenant_request',
        module: 'onboarding',
        targetId: tenantId,
        beforeSummary: `request:${requestId} status=${curStatus} ref=${referenceCode}`,
        afterSummary: `tenant:${tenantId} (${companyName}) status=${initialStatus} plan=${planId} (${billingCycle}) period=${startDateYmd}..${endDateYmd} amount=Rp${verifiedAmount}`,
        reason: verificationNotes,
      });

      await commitFirestoreWrites(deps.firestoreBase, admin.idToken, [
        lockWrite,
        tenantWrite,
        membershipWrite,
        reqUpdateWrite,
        paymentWrite,
        auditWrite,
      ]);

      res.json({
        ok: true,
        tenantId,
        paymentId,
        tenant: {
          id: tenantId,
          tenantId,
          name: companyName,
          email,
          phone,
          address,
          businessType,
          status: initialStatus,
          subscriptionStatus: initialStatus,
          paymentStatus: 'paid',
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
          subscriptionStartTs: subscriptionStartTs.toISOString(),
          subscriptionEndTs: subscriptionEndTs.toISOString(),
          approvedBy: admin.uid,
          approvedAt: nowIso,
          lastRenewalAt: nowIso,
        },
      });
    } catch (err) {
      sendErrorResponse(req, res, {
        module: 'governance:onboarding',
        operation: 'approve_request',
        err,
        fallbackMessage: 'Gagal menyetujui permohonan tenant.',
      });
    }
  });

  // ---------------------------------------------------------------------------
  // 4. POST /api/governance/tenants/reject-request
  // ---------------------------------------------------------------------------
  router.post('/tenants/reject-request', deps.requireAuth, async (req: GovernanceAuthedRequest, res: Response) => {
    try {
      const admin = await requirePlatformAdmin(req, res);
      if (!admin) return;

      const { requestId, reason } = req.body as { requestId?: string; reason?: string };
      if (!requestId || !deps.validIdRegex.test(requestId)) {
        res.status(400).json({ error: 'requestId tidak valid.' });
        return;
      }

      const reqDoc = await fetchFirestoreDoc(deps.firestoreBase, `tenant_requests/${requestId}`, admin.idToken);
      if (!reqDoc) {
        res.status(404).json({ error: 'Permohonan tenant tidak ditemukan.' });
        return;
      }
      const curStatus = String(reqDoc.status || '');
      if (!PENDING_REQUEST_STATUSES.has(curStatus)) {
        res.status(409).json({ error: `Permohonan ini sudah berstatus "${curStatus}".` });
        return;
      }

      const rejectionReason = str(reason || 'Ditolak oleh administrator platform', 500);
      const requesterUid = str(reqDoc.requesterUid, 128);
      const writes: FirestoreWrite[] = [
        {
          update: {
            name: dbDocPath(deps, `tenant_requests/${requestId}`),
            fields: toFields({
              status: 'rejected',
              reviewedBy: admin.uid,
              rejectionReason,
            }),
          },
          updateMask: { fieldPaths: ['status', 'reviewedBy', 'rejectionReason'] },
          updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
          currentDocument: { exists: true },
        },
      ];

      // Release pending owner lock so a rejected applicant can submit a corrected registration later
      const existingLock = await fetchFirestoreDoc(
        deps.firestoreBase,
        `tenant_owner_locks/${requesterUid}`,
        admin.idToken,
      );
      if (existingLock && existingLock.status === 'pending') {
        writes.push({
          delete: dbDocPath(deps, `tenant_owner_locks/${requesterUid}`),
        });
      }

      const { write: auditWrite } = buildAuditWrite(deps, {
        actorUid: admin.uid,
        actorEmail: admin.email,
        action: 'reject_tenant_request',
        module: 'onboarding',
        targetId: requestId,
        beforeSummary: `company=${String(reqDoc.companyName || '')} status=${curStatus}`,
        afterSummary: 'status=rejected (pending lock released)',
        reason: rejectionReason,
      });
      writes.push(auditWrite);

      await commitFirestoreWrites(deps.firestoreBase, admin.idToken, writes);
      res.json({ ok: true, requestId, status: 'rejected', rejectionReason });
    } catch (err) {
      sendErrorResponse(req, res, {
        module: 'governance:onboarding',
        operation: 'reject_request',
        err,
        fallbackMessage: 'Gagal menolak permohonan tenant.',
      });
    }
  });

  // ---------------------------------------------------------------------------
  // 5. POST /api/governance/tenants/update (EDIT Tenant)
  // ---------------------------------------------------------------------------
  router.post('/tenants/update', deps.requireAuth, async (req: GovernanceAuthedRequest, res: Response) => {
    try {
      const admin = await requirePlatformAdmin(req, res);
      if (!admin) return;

      const body = req.body as {
        tenantId?: string;
        name?: string;
        email?: string;
        phone?: string;
        address?: string;
        businessType?: string;
        planId?: string;
        billingCycle?: 'monthly' | 'annual';
        trialEndsAt?: string;
        subscriptionEndsAt?: string;
        reason?: string;
      };

      const tenantId = str(body.tenantId, 80);
      if (!tenantId || !deps.validIdRegex.test(tenantId)) {
        res.status(400).json({ error: 'tenantId tidak valid.' });
        return;
      }

      const existing = await fetchFirestoreDoc(deps.firestoreBase, `tenants/${tenantId}`, admin.idToken);
      if (!existing) {
        res.status(404).json({ error: 'Data tenant tidak ditemukan.' });
        return;
      }

      const name = str(body.name ?? existing.name, 120);
      const email = str(body.email ?? existing.email, 200).toLowerCase();
      const phone = str(body.phone ?? existing.phone, 40);
      const address = str(body.address ?? existing.address, 300);
      const businessType = str(body.businessType ?? existing.businessType, 80);
      const planId = str(body.planId ?? existing.planId, 64);
      const billingCycle = str(body.billingCycle ?? existing.billingCycle, 20);
      const trialEndsAt = str(body.trialEndsAt ?? existing.trialEndsAt, 40);
      const subscriptionEndsAt = str(body.subscriptionEndsAt ?? existing.subscriptionEndsAt, 40);

      if (name.length < 2) {
        res.status(400).json({ error: 'Nama tenant minimal 2 karakter.' });
        return;
      }
      if (!email || !email.includes('@')) {
        res.status(400).json({ error: 'Format email tenant tidak valid.' });
        return;
      }
      if (!deps.validIdRegex.test(planId)) {
        res.status(400).json({ error: 'planId tidak valid.' });
        return;
      }
      if (!VALID_BILLING_CYCLES.has(billingCycle)) {
        res.status(400).json({ error: 'Siklus penagihan harus monthly atau annual.' });
        return;
      }

      const patch: Record<string, unknown> = {
        name,
        email,
        phone,
        address,
        businessType,
        planId,
        billingCycle,
        trialEndsAt,
        subscriptionEndsAt,
      };
      const parsedEndTs = parseJakartaYmdToDate(subscriptionEndsAt, 'end');
      if (parsedEndTs) {
        patch.subscriptionEndTs = parsedEndTs;
      }

      const tenantWrite: FirestoreWrite = {
        update: {
          name: dbDocPath(deps, `tenants/${tenantId}`),
          fields: toFields(patch),
        },
        updateMask: { fieldPaths: Object.keys(patch) },
        updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
        currentDocument: { exists: true },
      };

      const { write: auditWrite } = buildAuditWrite(deps, {
        actorUid: admin.uid,
        actorEmail: admin.email,
        action: 'update_tenant_profile',
        module: 'tenants',
        targetId: tenantId,
        beforeSummary: `name=${String(existing.name || '')}; plan=${String(existing.planId || '')}; cycle=${String(existing.billingCycle || '')}`,
        afterSummary: `name=${name}; plan=${planId}; cycle=${billingCycle}; ends=${subscriptionEndsAt}`,
        reason: str(body.reason || 'Pembaruan informasi tenant via Governance Control Center', 300),
      });

      await commitFirestoreWrites(deps.firestoreBase, admin.idToken, [tenantWrite, auditWrite]);

      res.json({
        ok: true,
        tenant: {
          ...existing,
          ...patch,
          subscriptionEndTs: parsedEndTs ? parsedEndTs.toISOString() : existing.subscriptionEndTs,
          id: tenantId,
          tenantId,
        },
      });
    } catch (err) {
      sendErrorResponse(req, res, {
        module: 'governance:tenants',
        operation: 'update',
        tenantId: typeof (req.body as { tenantId?: unknown })?.tenantId === 'string'
          ? String((req.body as { tenantId?: string }).tenantId)
          : null,
        err,
        fallbackMessage: 'Gagal memperbarui data tenant.',
      });
    }
  });

  // ---------------------------------------------------------------------------
  // 5b. POST /api/governance/tenants/subscription (Founder Subscription Lifecycle & Renewal)
  // ---------------------------------------------------------------------------
  router.post('/tenants/subscription', deps.requireAuth, async (req: GovernanceAuthedRequest, res: Response) => {
    try {
      const admin = await requirePlatformAdmin(req, res);
      if (!admin) return;

      const body = req.body as {
        tenantId?: string;
        mode?: 'renew' | 'set_dates' | 'set_status';
        planId?: string;
        billingCycle?: 'monthly' | 'annual';
        startDate?: string;
        endDate?: string;
        durationDays?: number;
        status?: 'active' | 'trial' | 'suspended' | 'inactive' | 'expired' | 'cancelled';
        paymentStatus?: 'unpaid' | 'pending_verification' | 'paid' | 'rejected';
        amount?: number;
        referenceCode?: string;
        verificationNotes?: string;
        reason?: string;
      };

      const tenantId = str(body.tenantId, 80);
      const mode = body.mode || 'set_dates';
      if (!tenantId || !deps.validIdRegex.test(tenantId)) {
        res.status(400).json({ error: 'tenantId tidak valid.' });
        return;
      }

      const existing = await fetchFirestoreDoc(deps.firestoreBase, `tenants/${tenantId}`, admin.idToken);
      if (!existing) {
        res.status(404).json({ error: 'Tenant tidak ditemukan.' });
        return;
      }
      if (existing.status === 'deleted' || existing.deleted === true) {
        res.status(409).json({ error: 'Tenant yang sudah dihapus tidak dapat diubah langganannya.' });
        return;
      }

      const planId = str(body.planId || existing.planId || 'plan_starter', 64);
      if (!deps.validIdRegex.test(planId)) {
        res.status(400).json({ error: 'planId tidak valid.' });
        return;
      }
      const billingCycle: 'monthly' | 'annual' =
        body.billingCycle === 'annual' || (!body.billingCycle && existing.billingCycle === 'annual')
          ? 'annual'
          : 'monthly';

      const planDoc = await fetchFirestoreDoc(deps.firestoreBase, `subscription_plans/${planId}`, admin.idToken);
      const planDurationDays = planDoc
        ? Number(billingCycle === 'annual' ? planDoc.annualDurationDays || 365 : planDoc.monthlyDurationDays || 30)
        : billingCycle === 'annual'
          ? 365
          : 30;
      const defaultPrice = planDoc
        ? Number(
            billingCycle === 'annual'
              ? (planDoc.annualPrice ?? planDoc.priceAnnual)
              : (planDoc.monthlyPrice ?? planDoc.priceMonthly),
          ) || 0
        : 0;

      const todayYmd = getTodayJakartaYmd();
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const patch: Record<string, unknown> = {
        planId,
        billingCycle,
      };
      let paymentWrite: FirestoreWrite | null = null;
      let actionName = 'update_tenant_subscription';

      if (mode === 'set_status') {
        const nextStatus = str(body.status, 30);
        if (!VALID_SUBSCRIPTION_STATUSES.has(nextStatus)) {
          res.status(400).json({ error: 'Status langganan tidak valid.' });
          return;
        }
        if (
          tenantId === PRIMARY_PROTECTED_TENANT_ID &&
          ['suspended', 'inactive', 'expired', 'cancelled'].includes(nextStatus)
        ) {
          res.status(403).json({
            error: 'Tenant utama platform (Tiramo Farm) dilindungi dan tidak dapat ditangguhkan atau dinonaktifkan.',
          });
          return;
        }
        patch.status = nextStatus;
        patch.subscriptionStatus = nextStatus;
        if (body.paymentStatus && VALID_PAYMENT_STATUSES.has(body.paymentStatus)) {
          patch.paymentStatus = body.paymentStatus;
        }
        actionName = `set_tenant_status_${nextStatus}`;
      } else if (mode === 'renew') {
        const duration =
          typeof body.durationDays === 'number' && Number.isFinite(body.durationDays) && body.durationDays > 0
            ? Math.round(body.durationDays)
            : planDurationDays;
        const currentEndMs =
          parseUnknownDateToMs(existing.subscriptionEndTs) ??
          parseUnknownDateToMs(existing.subscriptionEndsAt);
        let startDateYmd = todayYmd;
        let endDateYmd = addDaysToJakartaYmd(todayYmd, duration);
        if (body.startDate && /^\d{4}-\d{2}-\d{2}$/.test(body.startDate)) {
          startDateYmd = body.startDate;
          endDateYmd =
            body.endDate && /^\d{4}-\d{2}-\d{2}$/.test(body.endDate)
              ? body.endDate
              : addDaysToJakartaYmd(startDateYmd, duration);
        } else if (currentEndMs !== null && currentEndMs > nowMs) {
          const existingEndYmd = getTodayJakartaYmd(currentEndMs);
          startDateYmd = str(existing.subscriptionStartAt || todayYmd, 40) || todayYmd;
          endDateYmd =
            body.endDate && /^\d{4}-\d{2}-\d{2}$/.test(body.endDate)
              ? body.endDate
              : addDaysToJakartaYmd(existingEndYmd, duration);
        }

        const startTs = parseJakartaYmdToDate(startDateYmd, 'start')!;
        const endTs = parseJakartaYmdToDate(endDateYmd, 'end')!;
        if (endTs.getTime() <= startTs.getTime()) {
          res.status(400).json({ error: 'Tanggal berakhir perpanjangan harus setelah tanggal mulai.' });
          return;
        }

        patch.status = 'active';
        patch.subscriptionStatus = 'active';
        patch.paymentStatus = 'paid';
        patch.subscriptionStartAt = startDateYmd;
        patch.subscriptionEndsAt = endDateYmd;
        patch.subscriptionStartTs = startTs;
        patch.subscriptionEndTs = endTs;
        patch.lastRenewalAt = nowIso;
        actionName = 'renew_tenant_subscription';

        const paidAmount =
          typeof body.amount === 'number' && Number.isFinite(body.amount) && body.amount >= 0
            ? body.amount
            : defaultPrice;
        const paymentId = `pay_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
        const refCode = str(body.referenceCode || generateReferenceCode('REN'), 64);
        paymentWrite = {
          update: {
            name: dbDocPath(deps, `platform_payments/${paymentId}`),
            fields: toFields({
              tenantId,
              tenantName: str(existing.name || tenantId, 120),
              planId,
              billingCycle,
              amount: paidAmount,
              method: 'manual_transfer',
              status: 'paid',
              period: `${startDateYmd} s/d ${endDateYmd}`,
              referenceCode: refCode,
              startDate: startDateYmd,
              endDate: endDateYmd,
              verificationNotes: str(body.verificationNotes || body.reason || 'Perpanjangan manual diverifikasi Founder', 500),
              verifiedBy: admin.uid,
              paidAt: nowIso,
            }),
          },
          updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
          currentDocument: { exists: false },
        };
      } else {
        // set_dates
        const startDateYmd = str(body.startDate || existing.subscriptionStartAt || todayYmd, 40);
        const endDateYmd = str(body.endDate || existing.subscriptionEndsAt || addDaysToJakartaYmd(startDateYmd, planDurationDays), 40);
        const startTs = parseJakartaYmdToDate(startDateYmd, 'start');
        const endTs = parseJakartaYmdToDate(endDateYmd, 'end');
        if (!startTs || !endTs) {
          res.status(400).json({ error: 'Format tanggal mulai & berakhir wajib YYYY-MM-DD.' });
          return;
        }
        if (endTs.getTime() < startTs.getTime()) {
          res.status(400).json({ error: 'Tanggal berakhir tidak boleh lebih awal dari tanggal mulai.' });
          return;
        }

        const requestedStatus = body.status && VALID_SUBSCRIPTION_STATUSES.has(body.status)
          ? body.status
          : endTs.getTime() < nowMs && tenantId !== PRIMARY_PROTECTED_TENANT_ID
            ? 'expired'
            : String(existing.status || 'active') === 'expired'
              ? 'active'
              : String(existing.status || 'active');

        if (
          tenantId === PRIMARY_PROTECTED_TENANT_ID &&
          ['suspended', 'inactive', 'expired', 'cancelled'].includes(requestedStatus)
        ) {
          res.status(403).json({
            error: 'Tenant utama platform (Tiramo Farm) dilindungi dan tidak boleh di-lock.',
          });
          return;
        }

        patch.status = requestedStatus;
        patch.subscriptionStatus = requestedStatus;
        patch.subscriptionStartAt = startDateYmd;
        patch.subscriptionEndsAt = endDateYmd;
        patch.subscriptionStartTs = startTs;
        patch.subscriptionEndTs = endTs;
        if (body.paymentStatus && VALID_PAYMENT_STATUSES.has(body.paymentStatus)) {
          patch.paymentStatus = body.paymentStatus;
        }

        if (typeof body.amount === 'number' && Number.isFinite(body.amount) && body.amount > 0) {
          const paymentId = `pay_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
          paymentWrite = {
            update: {
              name: dbDocPath(deps, `platform_payments/${paymentId}`),
              fields: toFields({
                tenantId,
                tenantName: str(existing.name || tenantId, 120),
                planId,
                billingCycle,
                amount: body.amount,
                method: 'manual_transfer',
                status: 'paid',
                period: `${startDateYmd} s/d ${endDateYmd}`,
                referenceCode: str(body.referenceCode || generateReferenceCode('REN'), 64),
                startDate: startDateYmd,
                endDate: endDateYmd,
                verificationNotes: str(body.verificationNotes || body.reason || 'Penyesuaian periode langganan oleh Founder', 500),
                verifiedBy: admin.uid,
                paidAt: nowIso,
              }),
            },
            updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
            currentDocument: { exists: false },
          };
        }
      }

      const tenantWrite: FirestoreWrite = {
        update: {
          name: dbDocPath(deps, `tenants/${tenantId}`),
          fields: toFields(patch),
        },
        updateMask: { fieldPaths: Object.keys(patch) },
        updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
        currentDocument: { exists: true },
      };

      const { write: auditWrite } = buildAuditWrite(deps, {
        actorUid: admin.uid,
        actorEmail: admin.email,
        action: actionName,
        module: 'subscriptions',
        targetId: tenantId,
        beforeSummary: `status=${String(existing.status || '')}; plan=${String(existing.planId || '')}; ends=${String(existing.subscriptionEndsAt || '')}`,
        afterSummary: `status=${String(patch.status || existing.status || '')}; plan=${planId}; cycle=${billingCycle}; start=${String(patch.subscriptionStartAt || existing.subscriptionStartAt || '')}; ends=${String(patch.subscriptionEndsAt || existing.subscriptionEndsAt || '')}`,
        reason: str(body.reason || body.verificationNotes || 'Pengelolaan langganan oleh Founder Control Center', 300),
      });

      const writes: FirestoreWrite[] = [tenantWrite, ...(paymentWrite ? [paymentWrite] : []), auditWrite];
      await commitFirestoreWrites(deps.firestoreBase, admin.idToken, writes);

      res.json({
        ok: true,
        tenant: {
          ...existing,
          ...patch,
          subscriptionStartTs:
            patch.subscriptionStartTs instanceof Date
              ? patch.subscriptionStartTs.toISOString()
              : existing.subscriptionStartTs,
          subscriptionEndTs:
            patch.subscriptionEndTs instanceof Date
              ? patch.subscriptionEndTs.toISOString()
              : existing.subscriptionEndTs,
          id: tenantId,
          tenantId,
        },
      });
    } catch (err) {
      sendErrorResponse(req, res, {
        module: 'governance:subscriptions',
        operation: 'manage_subscription',
        tenantId: typeof (req.body as { tenantId?: unknown })?.tenantId === 'string'
          ? String((req.body as { tenantId?: string }).tenantId)
          : null,
        err,
        fallbackMessage: 'Gagal memperbarui langganan tenant.',
      });
    }
  });

  // ---------------------------------------------------------------------------
  // 6. POST /api/governance/tenants/status (AKTIFKAN / NONAKTIFKAN Tenant)
  // ---------------------------------------------------------------------------
  router.post('/tenants/status', deps.requireAuth, async (req: GovernanceAuthedRequest, res: Response) => {
    try {
      const admin = await requirePlatformAdmin(req, res);
      if (!admin) return;

      const body = req.body as {
        tenantId?: string;
        action?: 'activate' | 'deactivate';
        reason?: string;
      };

      const tenantId = str(body.tenantId, 80);
      const action = body.action;
      if (!tenantId || !deps.validIdRegex.test(tenantId)) {
        res.status(400).json({ error: 'tenantId tidak valid.' });
        return;
      }
      if (action !== 'activate' && action !== 'deactivate') {
        res.status(400).json({ error: 'Aksi status harus activate atau deactivate.' });
        return;
      }

      const existing = await fetchFirestoreDoc(deps.firestoreBase, `tenants/${tenantId}`, admin.idToken);
      if (!existing) {
        res.status(404).json({ error: 'Tenant tidak ditemukan.' });
        return;
      }

      const currentStatus = String(existing.status || '');
      if (action === 'deactivate' && tenantId === PRIMARY_PROTECTED_TENANT_ID) {
        res.status(403).json({
          error: 'Tenant utama platform (Tiramo Farm) dilindungi dan tidak dapat dinonaktifkan.',
        });
        return;
      }
      if (currentStatus === 'deleted' || existing.deleted === true) {
        res.status(409).json({
          error: 'Tenant yang sudah dihapus (soft delete) tidak dapat diubah status operasionalnya secara langsung.',
        });
        return;
      }

      const nextStatus = action === 'activate' ? 'active' : 'inactive';
      if (currentStatus === nextStatus) {
        res.json({
          ok: true,
          tenant: { ...existing, id: tenantId, tenantId, status: nextStatus },
          message: `Tenant sudah berstatus ${nextStatus}.`,
        });
        return;
      }

      const tenantWrite: FirestoreWrite = {
        update: {
          name: dbDocPath(deps, `tenants/${tenantId}`),
          fields: toFields({ status: nextStatus }),
        },
        updateMask: { fieldPaths: ['status'] },
        updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
        currentDocument: { exists: true },
      };

      const { write: auditWrite } = buildAuditWrite(deps, {
        actorUid: admin.uid,
        actorEmail: admin.email,
        action: action === 'activate' ? 'activate_tenant' : 'deactivate_tenant',
        module: 'tenants',
        targetId: tenantId,
        beforeSummary: `name=${String(existing.name || '')}; status=${currentStatus}`,
        afterSummary: `name=${String(existing.name || '')}; status=${nextStatus}`,
        reason: str(
          body.reason ||
            (action === 'activate'
              ? 'Aktivasi tenant melalui Tata Kelola Control Center'
              : 'Penonaktifan tenant melalui Tata Kelola Control Center'),
          300,
        ),
      });

      await commitFirestoreWrites(deps.firestoreBase, admin.idToken, [tenantWrite, auditWrite]);

      res.json({
        ok: true,
        tenant: {
          ...existing,
          id: tenantId,
          tenantId,
          status: nextStatus,
        },
      });
    } catch (err) {
      sendErrorResponse(req, res, {
        module: 'governance:tenants',
        operation: (req.body as { action?: string })?.action === 'activate' ? 'activate' : 'deactivate',
        tenantId: typeof (req.body as { tenantId?: unknown })?.tenantId === 'string'
          ? String((req.body as { tenantId?: string }).tenantId)
          : null,
        err,
        fallbackMessage: 'Gagal mengubah status tenant.',
      });
    }
  });

  // ---------------------------------------------------------------------------
  // 7. GET /api/governance/tenants/:tenantId/dependencies (Pre-Delete Check)
  // ---------------------------------------------------------------------------
  router.get('/tenants/:tenantId/dependencies', deps.requireAuth, async (req: GovernanceAuthedRequest, res: Response) => {
    try {
      const admin = await requirePlatformAdmin(req, res);
      if (!admin) return;

      const tenantId = str(req.params.tenantId, 80);
      if (!tenantId || !deps.validIdRegex.test(tenantId)) {
        res.status(400).json({ error: 'tenantId tidak valid.' });
        return;
      }

      const tenant = await fetchFirestoreDoc(deps.firestoreBase, `tenants/${tenantId}`, admin.idToken);
      if (!tenant) {
        res.status(404).json({ error: 'Tenant tidak ditemukan.' });
        return;
      }

      const memberships = await runFirestoreQuery(
        deps.firestoreBase,
        'tenant_memberships',
        [{ field: 'tenantId', op: 'EQUAL', value: tenantId }],
        admin.idToken,
        200,
      );
      const activeMembersCount = memberships.filter((m) => m.status === 'active').length;
      const totalMembersCount = memberships.length;
      const isProtected = tenantId === PRIMARY_PROTECTED_TENANT_ID;
      const status = String(tenant.status || '');
      const alreadyDeleted = status === 'deleted' || tenant.deleted === true;

      const blockingReasons: string[] = [];
      if (isProtected) {
        blockingReasons.push('Tenant utama platform (Tiramo Farm) dilindungi secara permanen dan tidak boleh dihapus.');
      }
      if (alreadyDeleted) {
        blockingReasons.push('Tenant ini sudah berada dalam status dihapus (soft delete).');
      }
      if (status === 'active' || status === 'trial') {
        blockingReasons.push(
          'Tenant masih berstatus Aktif / Trial. Nonaktifkan tenant terlebih dahulu sebelum melakukan penghapusan (soft delete).',
        );
      }

      res.json({
        tenantId,
        tenantName: String(tenant.name || tenantId),
        status,
        isProtected,
        alreadyDeleted,
        activeMembersCount,
        totalMembersCount,
        canDelete: blockingReasons.length === 0,
        blockingReasons,
      });
    } catch (err) {
      sendErrorResponse(req, res, {
        module: 'governance:tenants',
        operation: 'check_dependencies',
        tenantId: req.params.tenantId || null,
        err,
        fallbackMessage: 'Gagal memeriksa dependensi tenant.',
      });
    }
  });

  // ---------------------------------------------------------------------------
  // 8. POST /api/governance/tenants/delete (Soft Delete Tenant with Safeguards)
  // ---------------------------------------------------------------------------
  router.post('/tenants/delete', deps.requireAuth, async (req: GovernanceAuthedRequest, res: Response) => {
    try {
      const admin = await requirePlatformAdmin(req, res);
      if (!admin) return;

      const body = req.body as {
        tenantId?: string;
        confirmTenantName?: string;
        confirmPhrase?: string;
        reason?: string;
      };

      const tenantId = str(body.tenantId, 80);
      const confirmTenantName = str(body.confirmTenantName, 120);
      const confirmPhrase = str(body.confirmPhrase, 40).toUpperCase();
      const reason = str(body.reason, 300);

      if (!tenantId || !deps.validIdRegex.test(tenantId)) {
        res.status(400).json({ error: 'tenantId tidak valid.' });
        return;
      }
      if (tenantId === PRIMARY_PROTECTED_TENANT_ID) {
        res.status(403).json({ error: 'Tenant utama platform (Tiramo Farm) dilindungi dan tidak boleh dihapus.' });
        return;
      }
      if (reason.length < 5) {
        res.status(400).json({ error: 'Alasan penghapusan wajib diisi minimal 5 karakter untuk catatan audit.' });
        return;
      }
      if (confirmPhrase !== 'HAPUS') {
        res.status(400).json({ error: 'Ketik kata konfirmasi "HAPUS" untuk melanjutkan soft delete.' });
        return;
      }

      const existing = await fetchFirestoreDoc(deps.firestoreBase, `tenants/${tenantId}`, admin.idToken);
      if (!existing) {
        res.status(404).json({ error: 'Tenant tidak ditemukan.' });
        return;
      }
      const tenantName = String(existing.name || tenantId);
      if (confirmTenantName.toLowerCase() !== tenantName.trim().toLowerCase()) {
        res.status(400).json({
          error: `Nama konfirmasi tidak cocok. Harap ketik persis: "${tenantName}".`,
        });
        return;
      }

      const currentStatus = String(existing.status || '');
      if (currentStatus === 'deleted' || existing.deleted === true) {
        res.status(409).json({ error: 'Tenant ini sudah dalam status dihapus.' });
        return;
      }
      if (currentStatus === 'active' || currentStatus === 'trial') {
        res.status(409).json({
          error:
            'Penghapusan diblokir: Tenant masih aktif/trial. Harap NONAKTIFKAN tenant terlebih dahulu sebelum melakukan soft delete.',
        });
        return;
      }

      const deletedAt = new Date().toISOString();
      const writes: FirestoreWrite[] = [
        {
          update: {
            name: dbDocPath(deps, `tenants/${tenantId}`),
            fields: toFields({
              status: 'deleted',
              deleted: true,
              deletedAt,
              deletedBy: admin.uid,
              deletionReason: reason,
            }),
          },
          updateMask: { fieldPaths: ['status', 'deleted', 'deletedAt', 'deletedBy', 'deletionReason'] },
          updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
          currentDocument: { exists: true },
        },
      ];

      // Suspend active memberships for this tenant so revoked users immediately lose membership status
      const memberships = await runFirestoreQuery(
        deps.firestoreBase,
        'tenant_memberships',
        [{ field: 'tenantId', op: 'EQUAL', value: tenantId }],
        admin.idToken,
        200,
      );
      let suspendedCount = 0;
      for (const m of memberships) {
        const memId = str(m.membershipId || m.id, 200);
        if (!memId || !deps.validIdRegex.test(memId)) continue;
        if (m.status !== 'suspended') {
          suspendedCount += 1;
          writes.push({
            update: {
              name: dbDocPath(deps, `tenant_memberships/${memId}`),
              fields: toFields({ status: 'suspended' }),
            },
            updateMask: { fieldPaths: ['status'] },
            updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
            currentDocument: { exists: true },
          });
        }
      }

      // Mark owner lock as deleted while keeping the 1-account-1-tenant history intact
      const ownerUid = str(existing.ownerUid, 128);
      if (ownerUid && deps.validIdRegex.test(ownerUid)) {
        const ownerLock = await fetchFirestoreDoc(
          deps.firestoreBase,
          `tenant_owner_locks/${ownerUid}`,
          admin.idToken,
        );
        if (ownerLock && String(ownerLock.tenantId || '') === tenantId) {
          writes.push({
            update: {
              name: dbDocPath(deps, `tenant_owner_locks/${ownerUid}`),
              fields: toFields({ status: 'deleted' }),
            },
            updateMask: { fieldPaths: ['status'] },
            updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
            currentDocument: { exists: true },
          });
        }
      }

      const { write: auditWrite } = buildAuditWrite(deps, {
        actorUid: admin.uid,
        actorEmail: admin.email,
        action: 'soft_delete_tenant',
        module: 'tenants',
        targetId: tenantId,
        beforeSummary: `name=${tenantName}; status=${currentStatus}; activeMembers=${suspendedCount}`,
        afterSummary: `status=deleted; deleted=true; suspendedMembers=${suspendedCount}`,
        reason,
      });
      writes.push(auditWrite);

      await commitFirestoreWrites(deps.firestoreBase, admin.idToken, writes);

      res.json({
        ok: true,
        tenant: {
          ...existing,
          id: tenantId,
          tenantId,
          status: 'deleted',
          deleted: true,
          deletedAt,
          deletedBy: admin.uid,
          deletionReason: reason,
        },
        suspendedMemberships: suspendedCount,
      });
    } catch (err) {
      sendErrorResponse(req, res, {
        module: 'governance:tenants',
        operation: 'delete',
        tenantId: typeof (req.body as { tenantId?: unknown })?.tenantId === 'string'
          ? String((req.body as { tenantId?: string }).tenantId)
          : null,
        err,
        fallbackMessage: 'Gagal menghapus tenant (soft delete).',
      });
    }
  });

  // ---------------------------------------------------------------------------
  // 8b. POST /api/governance/tenants/purge (Founder-Only Permanent Purge)
  // Permanently erases a soft-deleted tenant, ALL subcollections, memberships,
  // related requests, platform audit logs targeting the tenant, and releases
  // the owner's single-tenant registration lock so the Google account can
  // register a new tenant again.
  // ---------------------------------------------------------------------------
  router.post('/tenants/purge', deps.requireAuth, async (req: GovernanceAuthedRequest, res: Response) => {
    try {
      const admin = await requirePlatformAdmin(req, res);
      if (!admin) return;

      if (admin.role !== 'founder') {
        res.status(403).json({
          error: 'Akses ditolak: Hanya Founder yang diizinkan melakukan penghapusan permanen (purge) tenant.',
        });
        return;
      }

      const body = req.body as {
        tenantId?: string;
        confirmTenantName?: string;
        confirmPhrase?: string;
      };

      const tenantId = str(body.tenantId, 128);
      const confirmTenantName = str(body.confirmTenantName, 160);
      const confirmPhrase = str(body.confirmPhrase, 60);

      if (!tenantId || !deps.validIdRegex.test(tenantId)) {
        res.status(400).json({ error: 'ID tenant tidak valid.' });
        return;
      }
      if (tenantId === PRIMARY_PROTECTED_TENANT_ID) {
        res.status(403).json({
          error: 'Tenant utama platform (Tiramo Farm) dilindungi secara permanen dan tidak boleh dihapus permanen.',
        });
        return;
      }

      const existing = await fetchFirestoreDoc(deps.firestoreBase, `tenants/${tenantId}`, admin.idToken);
      if (!existing) {
        res.status(404).json({
          code: 'TENANT_NOT_FOUND',
          error: 'Tenant tidak ditemukan atau sudah dihapus permanen.',
        });
        return;
      }

      const isAlreadySoftDeleted = existing.status === 'deleted' || existing.deleted === true;
      if (!isAlreadySoftDeleted) {
        res.status(409).json({
          error:
            'Penghapusan permanen diblokir: Tenant harus berada dalam status Dihapus (Soft Delete) terlebih dahulu sebelum dihapus permanen.',
        });
        return;
      }

      const tenantName = str(existing.name, 160);
      if (!confirmTenantName || confirmTenantName.toLowerCase() !== tenantName.toLowerCase()) {
        res.status(400).json({
          error: `Konfirmasi nama perusahaan tidak cocok. Ketik persis "${tenantName}" untuk melanjutkan.`,
        });
        return;
      }
      if (confirmPhrase !== 'HAPUS PERMANEN') {
        res.status(400).json({
          error: 'Konfirmasi frasa tidak valid. Ketik persis "HAPUS PERMANEN" untuk melanjutkan.',
        });
        return;
      }

      const ownerUid = str(existing.ownerUid, 128);
      const ownerEmail = str(existing.ownerEmail || existing.email, 200);

      // 1. Collect all documents inside all 31 tenant subcollections (in batches of 6)
      const subcollectionPaths: string[] = [];
      for (let i = 0; i < ALL_TENANT_PURGE_SUBCOLLECTIONS.length; i += 6) {
        const group = ALL_TENANT_PURGE_SUBCOLLECTIONS.slice(i, i + 6);
        const results = await Promise.all(
          group.map(async (subCol) => {
            const docs = await fetchFirestoreCollectionAll(
              deps.firestoreBase,
              `tenants/${tenantId}/${subCol}`,
              admin.idToken,
            );
            return docs
              .map((d) => str(d.id, 128))
              .filter((docId) => docId && deps.validIdRegex.test(docId))
              .map((docId) => `tenants/${tenantId}/${subCol}/${docId}`);
          }),
        );
        for (const paths of results) {
          subcollectionPaths.push(...paths);
        }
      }

      // 2. Collect related root collection records for this tenant
      const [
        allTenants,
        allMemberships,
        allGrants,
        allTickets,
        allPayments,
        allRequests,
        allPlatformAudits,
        telemetryDoc,
      ] = await Promise.all([
        fetchFirestoreCollectionAll(deps.firestoreBase, 'tenants', admin.idToken),
        fetchFirestoreCollectionAll(deps.firestoreBase, 'tenant_memberships', admin.idToken),
        fetchFirestoreCollectionAll(deps.firestoreBase, 'support_grants', admin.idToken),
        fetchFirestoreCollectionAll(deps.firestoreBase, 'support_tickets', admin.idToken),
        fetchFirestoreCollectionAll(deps.firestoreBase, 'platform_payments', admin.idToken),
        fetchFirestoreCollectionAll(deps.firestoreBase, 'tenant_requests', admin.idToken),
        fetchFirestoreCollectionAll(deps.firestoreBase, 'platform_audit_logs', admin.idToken),
        fetchFirestoreDoc(deps.firestoreBase, `platform_backup_telemetry/${tenantId}`, admin.idToken),
      ]);

      const ownerHasOtherNonDeletedTenant = ownerUid
        ? allTenants.some(
            (t) =>
              str(t.tenantId || t.id, 128) !== tenantId &&
              str(t.ownerUid, 128) === ownerUid &&
              t.status !== 'deleted' &&
              t.deleted !== true,
          )
        : false;

      const membershipPaths = allMemberships
        .filter((m) => str(m.tenantId, 128) === tenantId)
        .map((m) => str(m.membershipId || m.id, 128))
        .filter((id) => id && deps.validIdRegex.test(id))
        .map((id) => `tenant_memberships/${id}`);

      const supportGrantPaths = allGrants
        .filter((g) => str(g.tenantId, 128) === tenantId)
        .map((g) => str(g.id, 128))
        .filter((id) => id && deps.validIdRegex.test(id))
        .map((id) => `support_grants/${id}`);

      const supportTicketPaths = allTickets
        .filter((tk) => str(tk.tenantId, 128) === tenantId)
        .map((tk) => str(tk.id, 128))
        .filter((id) => id && deps.validIdRegex.test(id))
        .map((id) => `support_tickets/${id}`);

      const paymentPaths = allPayments
        .filter((p) => str(p.tenantId, 128) === tenantId)
        .map((p) => str(p.id, 128))
        .filter((id) => id && deps.validIdRegex.test(id))
        .map((id) => `platform_payments/${id}`);

      const telemetryPaths = telemetryDoc ? [`platform_backup_telemetry/${tenantId}`] : [];

      const ownerLock =
        ownerUid && deps.validIdRegex.test(ownerUid)
          ? await fetchFirestoreDoc(deps.firestoreBase, `tenant_owner_locks/${ownerUid}`, admin.idToken)
          : null;
      const lockedRequestId = ownerLock && str(ownerLock.tenantId, 128) === tenantId ? str(ownerLock.requestId, 128) : '';

      const purgedRequestIds = new Set<string>();
      const requestPaths: string[] = [];
      for (const reqDoc of allRequests) {
        const reqId = str(reqDoc.id, 128);
        if (!reqId || !deps.validIdRegex.test(reqId)) continue;
        const reqUid = str(reqDoc.requesterUid, 128);
        const reqCompany = str(reqDoc.companyName, 160).toLowerCase();
        const matchesOwnerOnly = ownerUid && reqUid === ownerUid && !ownerHasOtherNonDeletedTenant;
        const matchesExactRequest =
          (lockedRequestId && reqId === lockedRequestId) ||
          (ownerUid &&
            reqUid === ownerUid &&
            reqCompany === tenantName.toLowerCase() &&
            tenantName.toLowerCase() !== 'tiramo farm');
        if (matchesOwnerOnly || matchesExactRequest) {
          purgedRequestIds.add(reqId);
          requestPaths.push(`tenant_requests/${reqId}`);
        }
      }

      const auditLogPaths = allPlatformAudits
        .filter((log) => {
          const targetId = str(log.targetId, 128);
          if (!targetId || targetId === PRIMARY_PROTECTED_TENANT_ID) return false;
          return targetId === tenantId || purgedRequestIds.has(targetId);
        })
        .map((log) => str(log.id, 128))
        .filter((id) => id && deps.validIdRegex.test(id))
        .map((id) => `platform_audit_logs/${id}`);

      // 3. Delete all subcollections & related records BEFORE deleting the tenant document
      const deletedSubcollectionDocs = await commitDeletesInChunks(deps, admin.idToken, subcollectionPaths);
      const deletedMemberships = await commitDeletesInChunks(deps, admin.idToken, membershipPaths);
      const deletedSupportAndPayments = await commitDeletesInChunks(deps, admin.idToken, [
        ...supportGrantPaths,
        ...supportTicketPaths,
        ...paymentPaths,
      ]);
      const deletedTelemetry = await commitDeletesInChunks(deps, admin.idToken, telemetryPaths);
      const deletedRequests = await commitDeletesInChunks(deps, admin.idToken, requestPaths);
      const deletedAuditLogs = await commitDeletesInChunks(deps, admin.idToken, auditLogPaths);

      // 4. Release single-tenant owner registration lock (unless protecting another active tenant / tiramo_farm)
      let ownerLockReleased = false;
      if (ownerLock && ownerUid && deps.validIdRegex.test(ownerUid)) {
        const lockTenantId = str(ownerLock.tenantId, 128);
        const lockStatus = str(ownerLock.status, 40);
        if (lockTenantId === PRIMARY_PROTECTED_TENANT_ID) {
          // Safeguard: never delete primary tenant lock; restore status to active if accidentally marked deleted
          if (lockStatus === 'deleted') {
            await commitFirestoreWrites(deps.firestoreBase, admin.idToken, [
              {
                update: {
                  name: dbDocPath(deps, `tenant_owner_locks/${ownerUid}`),
                  fields: toFields({ status: 'active' }),
                },
                updateMask: { fieldPaths: ['status'] },
                updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
                currentDocument: { exists: true },
              },
            ]);
          }
        } else if (
          lockTenantId === tenantId ||
          (lockStatus === 'deleted' && !ownerHasOtherNonDeletedTenant)
        ) {
          await commitDeletesInChunks(deps, admin.idToken, [`tenant_owner_locks/${ownerUid}`]);
          ownerLockReleased = true;
        }
      }

      // 5. Permanently delete the tenant document itself last (no residual audit log created)
      await commitDeletesInChunks(deps, admin.idToken, [`tenants/${tenantId}`]);

      const totalDocuments =
        deletedSubcollectionDocs +
        deletedMemberships +
        deletedSupportAndPayments +
        deletedTelemetry +
        deletedRequests +
        deletedAuditLogs +
        (ownerLockReleased ? 1 : 0) +
        1;

      res.json({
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
      });
    } catch (err) {
      sendErrorResponse(req, res, {
        module: 'governance:tenants',
        operation: 'purge',
        tenantId: typeof (req.body as { tenantId?: unknown })?.tenantId === 'string'
          ? String((req.body as { tenantId?: string }).tenantId)
          : null,
        err,
        fallbackMessage: 'Gagal menghapus tenant secara permanen.',
      });
    }
  });

  // ---------------------------------------------------------------------------
  // 9. POST /api/governance/platform-users/create
  // ---------------------------------------------------------------------------
  router.post('/platform-users/create', deps.requireAuth, async (req: GovernanceAuthedRequest, res: Response) => {
    try {
      const admin = await requirePlatformAdmin(req, res);
      if (!admin) return;

      if (admin.role !== 'founder') {
        res.status(403).json({ error: 'Hanya Founder yang dapat mendaftarkan staf platform baru.' });
        return;
      }

      const body = req.body as {
        uid?: string;
        email?: string;
        displayName?: string;
        platformRole?: 'platform_admin' | 'support_admin' | 'none';
      };

      const uid = str(body.uid, 128);
      const email = str(body.email, 200).toLowerCase();
      const displayName = str(body.displayName || email.split('@')[0], 120);
      const platformRole = str(body.platformRole || 'support_admin', 40);

      if (!uid || !deps.validIdRegex.test(uid)) {
        res.status(400).json({ error: 'Firebase UID tidak valid (hanya huruf, angka, _ atau -).' });
        return;
      }
      if (!email || !email.includes('@')) {
        res.status(400).json({ error: 'Format email pengguna platform tidak valid.' });
        return;
      }
      if (!['platform_admin', 'support_admin', 'none'].includes(platformRole)) {
        res.status(400).json({ error: 'Peran staf baru harus platform_admin, support_admin, atau none.' });
        return;
      }

      const existing = await fetchFirestoreDoc(deps.firestoreBase, `platform_users/${uid}`, admin.idToken);
      if (existing) {
        res.status(409).json({ error: 'Pengguna dengan Firebase UID tersebut sudah terdaftar.' });
        return;
      }

      const userWrite: FirestoreWrite = {
        update: {
          name: dbDocPath(deps, `platform_users/${uid}`),
          fields: toFields({
            uid,
            email,
            displayName,
            platformRole,
            active: true,
            mfaEnabled: false,
            deleted: false,
          }),
        },
        updateTransforms: [
          { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
          { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
        ],
        currentDocument: { exists: false },
      };

      const { write: auditWrite } = buildAuditWrite(deps, {
        actorUid: admin.uid,
        actorEmail: admin.email,
        action: 'create_platform_staff',
        module: 'platform_users',
        targetId: uid,
        beforeSummary: 'none',
        afterSummary: `${email} (${displayName}) role=${platformRole} active=true`,
        reason: 'Penambahan staf platform melalui Control Center',
      });

      await commitFirestoreWrites(deps.firestoreBase, admin.idToken, [userWrite, auditWrite]);

      res.status(201).json({
        ok: true,
        user: {
          uid,
          email,
          displayName,
          platformRole,
          active: true,
          mfaEnabled: false,
          deleted: false,
        },
      });
    } catch (err) {
      sendErrorResponse(req, res, {
        module: 'governance:platform_users',
        operation: 'create',
        err,
        fallbackMessage: 'Gagal menambahkan staf platform.',
      });
    }
  });

  // ---------------------------------------------------------------------------
  // 10. POST /api/governance/platform-users/update (EDIT Platform User)
  // ---------------------------------------------------------------------------
  router.post('/platform-users/update', deps.requireAuth, async (req: GovernanceAuthedRequest, res: Response) => {
    try {
      const admin = await requirePlatformAdmin(req, res);
      if (!admin) return;

      const body = req.body as {
        uid?: string;
        displayName?: string;
        platformRole?: 'founder' | 'platform_admin' | 'support_admin' | 'none';
        mfaEnabled?: boolean;
        reason?: string;
      };

      const uid = str(body.uid, 128);
      if (!uid || !deps.validIdRegex.test(uid)) {
        res.status(400).json({ error: 'UID pengguna tidak valid.' });
        return;
      }

      const existing = await fetchFirestoreDoc(deps.firestoreBase, `platform_users/${uid}`, admin.idToken);
      if (!existing) {
        res.status(404).json({ error: 'Pengguna platform tidak ditemukan.' });
        return;
      }

      const existingEmail = String(existing.email || '');
      const existingRole = String(existing.platformRole || 'none');
      const displayName = str(body.displayName ?? existing.displayName, 120);
      const platformRole = str(body.platformRole ?? existingRole, 40);
      const mfaEnabled = typeof body.mfaEnabled === 'boolean' ? body.mfaEnabled : Boolean(existing.mfaEnabled);

      if (displayName.length < 1) {
        res.status(400).json({ error: 'Nama tampilan tidak boleh kosong.' });
        return;
      }
      if (!VALID_PLATFORM_ROLES.has(platformRole)) {
        res.status(400).json({ error: 'Peran platform tidak valid.' });
        return;
      }

      // Allow self profile update ONLY for displayName & mfaEnabled (never role)
      if (uid === admin.uid) {
        if (platformRole !== existingRole) {
          res.status(403).json({ error: 'Anda tidak dapat mengubah peran platform akun Anda sendiri.' });
          return;
        }
        const selfPatch = { displayName, mfaEnabled };
        const userWrite: FirestoreWrite = {
          update: {
            name: dbDocPath(deps, `platform_users/${uid}`),
            fields: toFields(selfPatch),
          },
          updateMask: { fieldPaths: ['displayName', 'mfaEnabled'] },
          updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
          currentDocument: { exists: true },
        };
        const { write: auditWrite } = buildAuditWrite(deps, {
          actorUid: admin.uid,
          actorEmail: admin.email,
          action: 'update_platform_user',
          module: 'platform_users',
          targetId: uid,
          beforeSummary: `name=${String(existing.displayName || '')}; mfa=${Boolean(existing.mfaEnabled)}`,
          afterSummary: `name=${displayName}; mfa=${mfaEnabled}`,
          reason: str(body.reason || 'Pembaruan profil staf platform', 300),
        });
        await commitFirestoreWrites(deps.firestoreBase, admin.idToken, [userWrite, auditWrite]);
        res.json({ ok: true, user: { ...existing, ...selfPatch, uid } });
        return;
      }

      const perm = canManagePlatformTarget(
        admin.role,
        admin.email,
        admin.uid,
        { uid, email: existingEmail, platformRole: existingRole },
        platformRole,
      );
      if (!perm.allowed) {
        res.status(403).json({ error: perm.reason });
        return;
      }

      // Only Primary Founder may promote to founder
      if (platformRole === 'founder' && !admin.isPrimaryFounder) {
        res.status(403).json({ error: 'Hanya Founder Utama yang dapat menetapkan peran Founder.' });
        return;
      }

      // If demoting a founder, ensure at least one active founder remains
      if (existingRole === 'founder' && platformRole !== 'founder') {
        const allUsers = await fetchFirestoreCollection(deps.firestoreBase, 'platform_users', admin.idToken, 200);
        const otherActiveFounders = allUsers.filter(
          (u) =>
            String(u.uid || u.id) !== uid &&
            u.platformRole === 'founder' &&
            u.active === true &&
            u.deleted !== true,
        );
        if (otherActiveFounders.length === 0) {
          res.status(403).json({
            error: 'Tidak dapat menurunkan peran Founder terakhir yang aktif. Sistem harus memiliki minimal satu Founder aktif.',
          });
          return;
        }
      }

      const patch = { displayName, platformRole, mfaEnabled };
      const userWrite: FirestoreWrite = {
        update: {
          name: dbDocPath(deps, `platform_users/${uid}`),
          fields: toFields(patch),
        },
        updateMask: { fieldPaths: Object.keys(patch) },
        updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
        currentDocument: { exists: true },
      };

      const { write: auditWrite } = buildAuditWrite(deps, {
        actorUid: admin.uid,
        actorEmail: admin.email,
        action: 'update_platform_user',
        module: 'platform_users',
        targetId: uid,
        beforeSummary: `email=${existingEmail}; name=${String(existing.displayName || '')}; role=${existingRole}; mfa=${Boolean(existing.mfaEnabled)}`,
        afterSummary: `email=${existingEmail}; name=${displayName}; role=${platformRole}; mfa=${mfaEnabled}`,
        reason: str(body.reason || 'Pembaruan data pengguna platform via Control Center', 300),
      });

      await commitFirestoreWrites(deps.firestoreBase, admin.idToken, [userWrite, auditWrite]);

      res.json({
        ok: true,
        user: {
          ...existing,
          ...patch,
          uid,
        },
      });
    } catch (err) {
      sendErrorResponse(req, res, {
        module: 'governance:platform_users',
        operation: 'update',
        err,
        fallbackMessage: 'Gagal memperbarui pengguna platform.',
      });
    }
  });

  // ---------------------------------------------------------------------------
  // 11. POST /api/governance/platform-users/status (AKTIFKAN / NONAKTIFKAN)
  // ---------------------------------------------------------------------------
  router.post('/platform-users/status', deps.requireAuth, async (req: GovernanceAuthedRequest, res: Response) => {
    try {
      const admin = await requirePlatformAdmin(req, res);
      if (!admin) return;

      const body = req.body as {
        uid?: string;
        action?: 'activate' | 'deactivate';
        reason?: string;
      };

      const uid = str(body.uid, 128);
      const action = body.action;
      if (!uid || !deps.validIdRegex.test(uid)) {
        res.status(400).json({ error: 'UID pengguna tidak valid.' });
        return;
      }
      if (action !== 'activate' && action !== 'deactivate') {
        res.status(400).json({ error: 'Aksi status harus activate atau deactivate.' });
        return;
      }

      const existing = await fetchFirestoreDoc(deps.firestoreBase, `platform_users/${uid}`, admin.idToken);
      if (!existing) {
        res.status(404).json({ error: 'Pengguna platform tidak ditemukan.' });
        return;
      }

      const existingEmail = String(existing.email || '');
      const existingRole = String(existing.platformRole || 'none');

      const perm = canManagePlatformTarget(admin.role, admin.email, admin.uid, {
        uid,
        email: existingEmail,
        platformRole: existingRole,
      });
      if (!perm.allowed) {
        res.status(403).json({ error: perm.reason });
        return;
      }

      if (existing.deleted === true) {
        res.status(409).json({
          error: 'Pengguna ini telah dihapus (soft delete). Riwayat dipertahankan untuk audit.',
        });
        return;
      }

      const nextActive = action === 'activate';
      if (!nextActive && existingRole === 'founder') {
        const allUsers = await fetchFirestoreCollection(deps.firestoreBase, 'platform_users', admin.idToken, 200);
        const otherActiveFounders = allUsers.filter(
          (u) =>
            String(u.uid || u.id) !== uid &&
            u.platformRole === 'founder' &&
            u.active === true &&
            u.deleted !== true,
        );
        if (otherActiveFounders.length === 0) {
          res.status(403).json({
            error: 'Tidak dapat menonaktifkan Founder terakhir yang aktif.',
          });
          return;
        }
      }

      const userWrite: FirestoreWrite = {
        update: {
          name: dbDocPath(deps, `platform_users/${uid}`),
          fields: toFields({ active: nextActive }),
        },
        updateMask: { fieldPaths: ['active'] },
        updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
        currentDocument: { exists: true },
      };

      const { write: auditWrite } = buildAuditWrite(deps, {
        actorUid: admin.uid,
        actorEmail: admin.email,
        action: nextActive ? 'activate_platform_user' : 'deactivate_platform_user',
        module: 'platform_users',
        targetId: uid,
        beforeSummary: `email=${existingEmail}; role=${existingRole}; active=${Boolean(existing.active)}`,
        afterSummary: `email=${existingEmail}; role=${existingRole}; active=${nextActive}`,
        reason: str(
          body.reason ||
            (nextActive
              ? 'Aktivasi akun pengguna platform'
              : 'Penonaktifan akun pengguna platform — akses segera dicabut'),
          300,
        ),
      });

      await commitFirestoreWrites(deps.firestoreBase, admin.idToken, [userWrite, auditWrite]);

      res.json({
        ok: true,
        user: {
          ...existing,
          uid,
          active: nextActive,
        },
      });
    } catch (err) {
      sendErrorResponse(req, res, {
        module: 'governance:platform_users',
        operation: (req.body as { action?: string })?.action === 'activate' ? 'activate' : 'deactivate',
        err,
        fallbackMessage: 'Gagal mengubah status pengguna platform.',
      });
    }
  });

  // ---------------------------------------------------------------------------
  // 12. POST /api/governance/platform-users/delete (Soft Delete Platform User)
  // ---------------------------------------------------------------------------
  router.post('/platform-users/delete', deps.requireAuth, async (req: GovernanceAuthedRequest, res: Response) => {
    try {
      const admin = await requirePlatformAdmin(req, res);
      if (!admin) return;

      const body = req.body as {
        uid?: string;
        reason?: string;
      };

      const uid = str(body.uid, 128);
      const reason = str(body.reason, 300);
      if (!uid || !deps.validIdRegex.test(uid)) {
        res.status(400).json({ error: 'UID pengguna tidak valid.' });
        return;
      }
      if (reason.length < 3) {
        res.status(400).json({ error: 'Alasan penghapusan wajib diisi minimal 3 karakter untuk jejak audit.' });
        return;
      }

      const existing = await fetchFirestoreDoc(deps.firestoreBase, `platform_users/${uid}`, admin.idToken);
      if (!existing) {
        res.status(404).json({ error: 'Pengguna platform tidak ditemukan.' });
        return;
      }

      const existingEmail = String(existing.email || '');
      const existingRole = String(existing.platformRole || 'none');

      if (existingRole === 'founder') {
        res.status(403).json({
          error: 'Akun dengan peran Founder / Super Admin Utama tidak boleh dihapus. Lindungi akses utama sistem.',
        });
        return;
      }

      const perm = canManagePlatformTarget(admin.role, admin.email, admin.uid, {
        uid,
        email: existingEmail,
        platformRole: existingRole,
      });
      if (!perm.allowed) {
        res.status(403).json({ error: perm.reason });
        return;
      }

      if (existing.deleted === true) {
        res.status(409).json({ error: 'Pengguna ini sudah berstatus dihapus (soft delete).' });
        return;
      }

      const deletedAt = new Date().toISOString();
      const patch = {
        active: false,
        deleted: true,
        deletedAt,
        deletedBy: admin.uid,
        platformRole: 'none',
      };

      const userWrite: FirestoreWrite = {
        update: {
          name: dbDocPath(deps, `platform_users/${uid}`),
          fields: toFields(patch),
        },
        updateMask: { fieldPaths: Object.keys(patch) },
        updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
        currentDocument: { exists: true },
      };

      const { write: auditWrite } = buildAuditWrite(deps, {
        actorUid: admin.uid,
        actorEmail: admin.email,
        action: 'soft_delete_platform_user',
        module: 'platform_users',
        targetId: uid,
        beforeSummary: `email=${existingEmail}; role=${existingRole}; active=${Boolean(existing.active)}`,
        afterSummary: `email=${existingEmail}; role=none; active=false; deleted=true`,
        reason,
      });

      await commitFirestoreWrites(deps.firestoreBase, admin.idToken, [userWrite, auditWrite]);

      res.json({
        ok: true,
        user: {
          ...existing,
          ...patch,
          uid,
        },
      });
    } catch (err) {
      sendErrorResponse(req, res, {
        module: 'governance:platform_users',
        operation: 'delete',
        err,
        fallbackMessage: 'Gagal menghapus pengguna platform.',
      });
    }
  });

  return router;
}
