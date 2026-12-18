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

    // 3. Legacy pending tenant_requests check (requests where requesterUid == uid && status == 'pending')
    const userRequests = await runFirestoreQuery(
      deps.firestoreBase,
      'tenant_requests',
      [{ field: 'requesterUid', op: 'EQUAL', value: uid }],
      idToken,
      10,
    );
    const pendingReq = userRequests.find((r) => r.status === 'pending');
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
        companyName?: string;
        email?: string;
        phone?: string;
        address?: string;
        businessType?: string;
        planId?: string;
      };

      const companyName = str(body.companyName, 120);
      const email = str(body.email || authUser.email, 200).toLowerCase();
      const phone = str(body.phone, 40);
      const address = str(body.address, 300);
      const businessType = str(body.businessType || 'Budidaya Jamur', 80);
      const planId = str(body.planId || 'plan_starter', 64);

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

      const settingsDoc = await fetchFirestoreDoc(deps.firestoreBase, 'platform_settings/global', idToken);
      const registrationMode =
        settingsDoc && settingsDoc.registrationMode === 'automatic' ? 'automatic' : 'approval_required';

      const ownerEmail = str(authUser.email || email, 200).toLowerCase();
      const displayName = str(authUser.name || ownerEmail.split('@')[0] || 'Super Admin', 120);

      if (registrationMode === 'automatic') {
        const tenantId = sanitizeTenantSlug(companyName);
        const trialEndsAt = new Date(Date.now() + 14 * 86400 * 1000).toISOString().slice(0, 10);
        const subscriptionEndsAt = new Date(Date.now() + 30 * 86400 * 1000).toISOString().slice(0, 10);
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
              planId,
              billingCycle: 'monthly',
              ownerUid: authUser.uid,
              ownerEmail,
              storageUsedMb: 0,
              aiTokensUsed: 0,
              memberCount: 1,
              trialEndsAt,
              subscriptionEndsAt,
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
          afterSummary: `${companyName} (${planId}, status=trial)`,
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
          message: `Tenant "${companyName}" berhasil dibuat dan langsung aktif dalam masa trial 14 hari.`,
        });
        return;
      }

      // approval_required mode
      const requestId = `req_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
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
            companyName,
            email,
            phone,
            address,
            businessType,
            planId,
            requesterUid: authUser.uid,
            status: 'pending',
            reviewedBy: '',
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
        afterSummary: `${companyName} (${planId}, status=pending)`,
        reason: 'Tenant onboarding application submitted (1-account-1-tenant verified)',
      });

      await commitFirestoreWrites(deps.firestoreBase, idToken, [lockWrite, reqWrite, auditWrite]);

      res.status(201).json({
        mode: 'approval_required',
        requestId,
        message: 'Permohonan pendaftaran perusahaan terkirim dan menunggu persetujuan Founder.',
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
  // 3. POST /api/governance/tenants/approve-request
  // ---------------------------------------------------------------------------
  router.post('/tenants/approve-request', deps.requireAuth, async (req: GovernanceAuthedRequest, res: Response) => {
    try {
      const admin = await requirePlatformAdmin(req, res);
      if (!admin) return;

      const { requestId } = req.body as { requestId?: string };
      if (!requestId || !deps.validIdRegex.test(requestId)) {
        res.status(400).json({ error: 'requestId tidak valid.' });
        return;
      }

      const reqDoc = await fetchFirestoreDoc(deps.firestoreBase, `tenant_requests/${requestId}`, admin.idToken);
      if (!reqDoc) {
        res.status(404).json({ error: 'Permohonan tenant tidak ditemukan.' });
        return;
      }
      if (reqDoc.status !== 'pending') {
        res.status(409).json({ error: `Permohonan ini sudah berstatus "${String(reqDoc.status)}".` });
        return;
      }

      const requesterUid = str(reqDoc.requesterUid, 128);
      const companyName = str(reqDoc.companyName, 120);
      const email = str(reqDoc.email, 200);
      const phone = str(reqDoc.phone, 40);
      const address = str(reqDoc.address, 300);
      const businessType = str(reqDoc.businessType || 'Budidaya Jamur', 80);
      const planId = str(reqDoc.planId || 'plan_starter', 64);

      // Re-verify requester does not already own another tenant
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

      const tenantId = sanitizeTenantSlug(companyName);
      const trialEndsAt = new Date(Date.now() + 14 * 86400 * 1000).toISOString().slice(0, 10);
      const subscriptionEndsAt = new Date(Date.now() + 30 * 86400 * 1000).toISOString().slice(0, 10);
      const membershipId = `${tenantId}_${requesterUid}`;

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
            status: 'trial',
            planId,
            billingCycle: 'monthly',
            ownerUid: requesterUid,
            ownerEmail: email,
            storageUsedMb: 0,
            aiTokensUsed: 0,
            memberCount: 1,
            trialEndsAt,
            subscriptionEndsAt,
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
            displayName: email.split('@')[0] || 'Tenant Owner',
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
          }),
        },
        updateMask: { fieldPaths: ['status', 'reviewedBy'] },
        updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
        currentDocument: { exists: true },
      };

      const { write: auditWrite } = buildAuditWrite(deps, {
        actorUid: admin.uid,
        actorEmail: admin.email,
        action: 'approve_tenant_request',
        module: 'onboarding',
        targetId: tenantId,
        beforeSummary: `request:${requestId} status=pending`,
        afterSummary: `tenant:${tenantId} (${companyName}) status=trial`,
        reason: 'Approved customer tenant onboarding request',
      });

      await commitFirestoreWrites(deps.firestoreBase, admin.idToken, [
        lockWrite,
        tenantWrite,
        membershipWrite,
        reqUpdateWrite,
        auditWrite,
      ]);

      res.json({
        ok: true,
        tenantId,
        tenant: {
          id: tenantId,
          tenantId,
          name: companyName,
          email,
          phone,
          address,
          businessType,
          status: 'trial',
          planId,
          billingCycle: 'monthly',
          ownerUid: requesterUid,
          ownerEmail: email,
          storageUsedMb: 0,
          aiTokensUsed: 0,
          memberCount: 1,
          trialEndsAt,
          subscriptionEndsAt,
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
      if (reqDoc.status !== 'pending') {
        res.status(409).json({ error: `Permohonan ini sudah berstatus "${String(reqDoc.status)}".` });
        return;
      }

      const requesterUid = str(reqDoc.requesterUid, 128);
      const writes: FirestoreWrite[] = [
        {
          update: {
            name: dbDocPath(deps, `tenant_requests/${requestId}`),
            fields: toFields({
              status: 'rejected',
              reviewedBy: admin.uid,
            }),
          },
          updateMask: { fieldPaths: ['status', 'reviewedBy'] },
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
        beforeSummary: `company=${String(reqDoc.companyName || '')} status=pending`,
        afterSummary: 'status=rejected (pending lock released)',
        reason: str(reason || 'Ditolak oleh administrator platform', 300),
      });
      writes.push(auditWrite);

      await commitFirestoreWrites(deps.firestoreBase, admin.idToken, writes);
      res.json({ ok: true, requestId, status: 'rejected' });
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

      const patch = {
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
        afterSummary: `name=${name}; plan=${planId}; cycle=${billingCycle}`,
        reason: str(body.reason || 'Pembaruan informasi tenant via Governance Control Center', 300),
      });

      await commitFirestoreWrites(deps.firestoreBase, admin.idToken, [tenantWrite, auditWrite]);

      res.json({
        ok: true,
        tenant: {
          ...existing,
          ...patch,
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
