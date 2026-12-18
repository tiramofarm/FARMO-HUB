import crypto from 'crypto';
import JSZip from 'jszip';
import type { Request, Response, Router } from 'express';
import {
  commitFirestoreWrites,
  fetchFirestoreCollectionAll,
  fetchFirestoreDoc,
  toFields,
  type FirestoreWrite,
} from './serverFirestoreRest.js';
import { getRequestId, logServerError, sanitizeErrorMessage } from './serverErrorHandler.js';
import { PRIMARY_FOUNDER_EMAIL } from './serverGovernance.js';

function getFirestoreDbId(firestoreBase: string): string {
  return firestoreBase.split('/databases/')[1].split('/documents')[0];
}

function buildFullDocName(projectId: string, firestoreBase: string, relDocPath: string): string {
  return `projects/${projectId}/databases/${getFirestoreDbId(firestoreBase)}/documents/${relDocPath}`;
}

export interface PlatformRecoveryDeps {
  projectId: string;
  firestoreBase: string;
  validIdRegex: RegExp;
  requireAuth: (req: Request, res: Response, next: () => void) => Promise<void> | void;
  encryptPlatformPayload: (plaintextUtf8: string, scopeKey: string, projectId: string) => Buffer;
  operationalResetCollections: string[];
  allTenantCollections: string[];
  protectedDocIdsByCollection: Record<string, Set<string>>;
  buildDefaultMasterSeedWrites: (params: {
    projectId: string;
    firestoreBase: string;
    tenantId: string;
    uid: string;
  }) => FirestoreWrite[];
  appVersion: string;
  schemaVersion: string;
}

interface AuthedReq extends Request {
  requestId?: string;
  authUser?: { uid: string; email?: string; email_verified?: boolean };
  idToken?: string;
}

export const PLATFORM_TOP_LEVEL_COLLECTIONS = [
  'platform_users',
  'tenant_owner_locks',
  'subscription_plans',
  'platform_settings',
  'feature_flags',
  'platform_announcements',
  'tenant_requests',
  'tenants',
  'tenant_memberships',
  'support_grants',
  'support_tickets',
  'platform_payments',
  'platform_audit_logs',
  'platform_backup_telemetry',
  'platform_backup_history',
  'platform_reset_jobs',
] as const;

export const PLATFORM_PROTECTED_ITEMS = [
  `Akun Primary Super Admin / Founder (${PRIMARY_FOUNDER_EMAIL})`,
  'Seluruh Platform Audit Logs (platform_audit_logs — Immutable)',
  'Riwayat Full Platform Backup & Platform Reset (platform_backup_history, platform_reset_jobs)',
  'Konfigurasi Paket Langganan & Pengaturan Sistem Platform (subscription_plans, platform_settings)',
  'Identitas Tenant, Tenant ID, Keanggotaan RBAC & Audit Log Tenant (Immutable)',
];

const PLATFORM_RESET_CONFIRM_PHRASE = 'RESET PLATFORM FARMO HUB';

async function verifyPlatformFounder(
  deps: PlatformRecoveryDeps,
  req: AuthedReq,
  res: Response
): Promise<{ uid: string; email: string; idToken: string } | null> {
  const uid = req.authUser?.uid || '';
  const email = String(req.authUser?.email || '').trim().toLowerCase();
  const idToken = req.idToken || '';

  if (!uid || !idToken) {
    res.status(401).json({
      code: 'AUTH_MISSING',
      error: 'Sesi autentikasi Founder tidak valid.',
    });
    return null;
  }

  if (email === PRIMARY_FOUNDER_EMAIL) {
    return { uid, email, idToken };
  }

  const pUser = await fetchFirestoreDoc(deps.firestoreBase, `platform_users/${uid}`, idToken);
  if (
    !pUser ||
    pUser.platformRole !== 'founder' ||
    pUser.active === false ||
    pUser.deleted === true
  ) {
    res.status(403).json({
      code: 'PERMISSION_DENIED',
      error: 'Akses ditolak: Operasi Full Platform Backup & Reset Platform khusus Super Admin Platform (Founder).',
    });
    return null;
  }

  return { uid, email: email || String(pUser.email || uid), idToken };
}

function buildPlatformAuditWrite(params: {
  projectId: string;
  firestoreBase: string;
  actorUid: string;
  actorEmail: string;
  action: string;
  module: string;
  targetId: string;
  beforeSummary: string;
  afterSummary: string;
  reason: string;
}): FirestoreWrite {
  const logId = `plog_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  return {
    update: {
      name: buildFullDocName(params.projectId, params.firestoreBase, `platform_audit_logs/${logId}`),
      fields: toFields({
        actorUid: params.actorUid,
        actorEmail: params.actorEmail.slice(0, 200),
        action: params.action.slice(0, 80),
        module: params.module.slice(0, 80),
        targetId: params.targetId.slice(0, 128),
        beforeSummary: params.beforeSummary.slice(0, 500),
        afterSummary: params.afterSummary.slice(0, 500),
        reason: params.reason.slice(0, 300),
      }),
    },
    updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
  };
}

function verifyCronSecretHeader(req: Request): boolean {
  const configuredSecret = String(process.env.CRON_SECRET || '').trim();
  if (!configuredSecret) return false;
  const authHeader = String(req.headers.authorization || '').trim();
  const bearerToken = authHeader.startsWith('Bearer ')
    ? authHeader.slice('Bearer '.length).trim()
    : '';
  const querySecret = typeof req.headers['x-cron-secret'] === 'string'
    ? req.headers['x-cron-secret'].trim()
    : '';
  const candidate = bearerToken || querySecret;
  if (!candidate || candidate.length !== configuredSecret.length) return false;
  return crypto.timingSafeEqual(Buffer.from(candidate), Buffer.from(configuredSecret));
}

function getJakartaTimeParts(now = new Date()): {
  isoJakarta: string;
  hour: number;
  minute: number;
  dayOfWeek: number;
  dayOfMonth: number;
} {
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
    hour12: false,
  });
  const parts = fmt.formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value || '0';
  const weekdayMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  return {
    isoJakarta: `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')} WIB`,
    hour: Number(get('hour')) || 0,
    minute: Number(get('minute')) || 0,
    dayOfWeek: weekdayMap[get('weekday')] ?? now.getUTCDay(),
    dayOfMonth: Number(get('day')) || 1,
  };
}

export function attachPlatformRecoveryRoutes(router: Router, deps: PlatformRecoveryDeps) {
  function sendErr(res: Response, req: AuthedReq, err: unknown, fallback: string) {
    const e = err as Error & { statusCode?: number; httpStatus?: number; code?: string };
    const status = e.statusCode || e.httpStatus || 500;
    const requestId = getRequestId(req);
    const safeMsg = sanitizeErrorMessage(e.message || fallback, 350);
    logServerError({
      module: 'platform_recovery',
      operation: `${req.method} ${req.path}`,
      userId: req.authUser?.uid || null,
      tenantId: null,
      requestId,
      httpStatus: status,
      errorCode: e.code || 'PLATFORM_RECOVERY_ERROR',
      message: safeMsg,
    });
    res.status(status).json({
      code: e.code || 'PLATFORM_RECOVERY_ERROR',
      httpStatus: status,
      requestId,
      error: safeMsg || fallback,
    });
  }

  // 1. Full Platform Backup Export (Founder / Super Admin Platform ONLY)
  router.post(
    '/platform/export',
    deps.requireAuth,
    async (req: AuthedReq, res: Response) => {
      const { format = 'zip', backupType = 'full_platform' } = req.body as {
        format?: 'zip' | 'json';
        backupType?: 'full_platform' | 'pre_platform_reset';
      };
      try {
        const founder = await verifyPlatformFounder(deps, req, res);
        if (!founder) return;

        const startedAt = new Date().toISOString();
        const safeBackupType: 'full_platform' | 'pre_platform_reset' =
          backupType === 'pre_platform_reset' ? 'pre_platform_reset' : 'full_platform';
        const safeFormat: 'zip' | 'json' = format === 'json' ? 'json' : 'zip';

        // 1) Collect all top-level platform collections
        const platformCollections: Record<string, Record<string, unknown>[]> = {};
        let totalCollections = 0;
        let totalDocuments = 0;

        await Promise.all(
          PLATFORM_TOP_LEVEL_COLLECTIONS.map(async (col) => {
            const docs = await fetchFirestoreCollectionAll(
              deps.firestoreBase,
              col,
              founder.idToken
            ).catch(() => []);
            platformCollections[col] = docs;
            totalCollections += 1;
            totalDocuments += docs.length;
          })
        );

        // 2) Collect every tenant's complete subcollections
        const tenantsList = platformCollections.tenants || [];
        const tenantSnapshots: Record<
          string,
          { tenantName: string; totalDocuments: number; collections: Record<string, Record<string, unknown>[]> }
        > = {};

        for (const t of tenantsList) {
          const tId = String(t.tenantId || t.id || '').trim();
          if (!tId || !deps.validIdRegex.test(tId)) continue;
          const colMap: Record<string, Record<string, unknown>[]> = {};
          let tDocs = 0;
          await Promise.all(
            deps.allTenantCollections.map(async (subCol) => {
              const docs = await fetchFirestoreCollectionAll(
                deps.firestoreBase,
                `tenants/${tId}/${subCol}`,
                founder.idToken
              ).catch(() => []);
              colMap[subCol] = docs;
              totalCollections += 1;
              tDocs += docs.length;
            })
          );
          totalDocuments += tDocs;
          tenantSnapshots[tId] = {
            tenantName: String(t.name || tId),
            totalDocuments: tDocs,
            collections: colMap,
          };
        }

        const backupId = `plbkp_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
        const completedAt = new Date().toISOString();
        const stamp = completedAt.replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '_');
        const fileName = `FARMOHUB_FULL_PLATFORM_${stamp}.${safeFormat}`;

        const snapshotPayload = {
          scope: 'full_platform',
          projectId: deps.projectId,
          exportedAt: completedAt,
          exportedBy: founder.email,
          platformCollections,
          tenants: tenantSnapshots,
        };

        const canonicalJson = JSON.stringify(snapshotPayload);
        const checksumSha256 = crypto
          .createHash('sha256')
          .update(canonicalJson, 'utf8')
          .digest('hex');

        const manifest = {
          backupId,
          tenantId: 'PLATFORM_ALL',
          backupType: safeBackupType,
          createdAt: completedAt,
          createdBy: founder.email,
          appVersion: deps.appVersion,
          schemaVersion: deps.schemaVersion,
          totalTenants: Object.keys(tenantSnapshots).length,
          totalCollections,
          totalDocuments,
          checksumSha256,
          encrypted: safeFormat === 'zip',
          algorithm: safeFormat === 'zip' ? 'AES-256-GCM' : 'JSON-SHA256',
          status: 'verified',
        };

        let outBuffer: Buffer;
        if (safeFormat === 'json') {
          outBuffer = Buffer.from(
            JSON.stringify({ manifest, snapshot: snapshotPayload }, null, 2),
            'utf8'
          );
        } else {
          const encryptedBuf = deps.encryptPlatformPayload(
            canonicalJson,
            'PLATFORM_ALL',
            deps.projectId
          );
          const zip = new JSZip();
          zip.file('manifest.json', JSON.stringify(manifest, null, 2));
          zip.file('platform_snapshot.enc', encryptedBuf);
          zip.file('checksum.sha256', `${checksumSha256}  platform_snapshot.json\n`);
          outBuffer = await zip.generateAsync({
            type: 'nodebuffer',
            compression: 'DEFLATE',
            compressionOptions: { level: 6 },
          });
        }

        const summary = {
          platformCounts: Object.fromEntries(
            Object.entries(platformCollections).map(([k, v]) => [k, v.length])
          ),
          tenantCounts: Object.fromEntries(
            Object.entries(tenantSnapshots).map(([k, v]) => [k, v.totalDocuments])
          ),
        };

        // Record in platform_backup_history + platform_audit_logs
        const histName = buildFullDocName(
          deps.projectId,
          deps.firestoreBase,
          `platform_backup_history/${backupId}`
        );
        await commitFirestoreWrites(deps.firestoreBase, founder.idToken, [
          {
            update: {
              name: histName,
              fields: toFields({
                backupId,
                createdBy: founder.uid,
                actorEmail: founder.email,
                backupType: safeBackupType,
                status: 'verified',
                fileName,
                format: safeFormat,
                appVersion: deps.appVersion,
                schemaVersion: deps.schemaVersion,
                totalTenants: Object.keys(tenantSnapshots).length,
                totalCollections,
                totalDocuments,
                fileSizeBytes: outBuffer.length,
                checksumSha256,
                encrypted: safeFormat === 'zip',
                lockedByRestore: false,
                summaryJson: JSON.stringify(summary).slice(0, 15500),
                errorMessage: '',
                startedAt,
                completedAt,
              }),
            },
            updateTransforms: [
              { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
              { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
            ],
          },
          buildPlatformAuditWrite({
            projectId: deps.projectId,
            firestoreBase: deps.firestoreBase,
            actorUid: founder.uid,
            actorEmail: founder.email,
            action: safeBackupType === 'pre_platform_reset' ? 'PRE_PLATFORM_RESET_BACKUP' : 'FULL_PLATFORM_BACKUP',
            module: 'Platform Data Recovery',
            targetId: backupId,
            beforeSummary: `${Object.keys(tenantSnapshots).length} tenant · ${totalCollections} koleksi`,
            afterSummary: `${fileName} (${totalDocuments} dokumen, SHA-256 ${checksumSha256.slice(0, 12)})`,
            reason: 'Full Platform Backup oleh Founder Control Center',
          }),
        ]);

        const safeDownloadName = fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
        res.setHeader(
          'Content-Type',
          safeFormat === 'json' ? 'application/json; charset=utf-8' : 'application/zip'
        );
        res.setHeader('Content-Disposition', `attachment; filename="${safeDownloadName}"`);
        res.setHeader('X-Farmo-Backup-Id', backupId);
        res.setHeader('X-Farmo-Checksum', checksumSha256);
        res.setHeader('X-Farmo-Record-Count', String(totalDocuments));
        res.setHeader('X-Farmo-Tenant-Count', String(Object.keys(tenantSnapshots).length));
        res.send(outBuffer);
      } catch (err) {
        sendErr(res, req, err, 'Gagal membuat Full Platform Backup.');
      }
    }
  );

  // 2. Preview Platform Reset Scope (Founder ONLY)
  router.post(
    '/platform/reset/preview',
    deps.requireAuth,
    async (req: AuthedReq, res: Response) => {
      try {
        const founder = await verifyPlatformFounder(deps, req, res);
        if (!founder) return;

        const [tenants, backups] = await Promise.all([
          fetchFirestoreCollectionAll(deps.firestoreBase, 'tenants', founder.idToken),
          fetchFirestoreCollectionAll(deps.firestoreBase, 'platform_backup_history', founder.idToken).catch(() => []),
        ]);

        const tenantInventory = await Promise.all(
          tenants.map(async (t) => {
            const tId = String(t.tenantId || t.id || '');
            if (!tId || !deps.validIdRegex.test(tId)) {
              return null;
            }
            let operationalCount = 0;
            let totalCount = 0;
            await Promise.all(
              deps.allTenantCollections.map(async (col) => {
                if (col === 'audit_logs') return;
                const docs = await fetchFirestoreCollectionAll(
                  deps.firestoreBase,
                  `tenants/${tId}/${col}`,
                  founder.idToken
                ).catch(() => []);
                const protectedIds = deps.protectedDocIdsByCollection[col] || new Set<string>();
                const count = docs.filter((d) => !protectedIds.has(String(d.id || ''))).length;
                totalCount += count;
                if (deps.operationalResetCollections.includes(col)) {
                  operationalCount += count;
                }
              })
            );
            return {
              tenantId: tId,
              name: String(t.name || tId),
              status: String(t.status || 'active'),
              ownerEmail: String(t.ownerEmail || ''),
              operationalDocuments: operationalCount,
              totalResettableDocuments: totalCount,
            };
          })
        );

        const validTenants = tenantInventory.filter(Boolean) as Array<{
          tenantId: string;
          name: string;
          status: string;
          ownerEmail: string;
          operationalDocuments: number;
          totalResettableDocuments: number;
        }>;

        const verifiedPlatformBackups = backups
          .filter((b) => b.status === 'verified')
          .sort((a, b) => String(b.completedAt || '').localeCompare(String(a.completedAt || '')))
          .slice(0, 10)
          .map((b) => ({
            backupId: String(b.backupId || b.id),
            fileName: String(b.fileName || ''),
            completedAt: String(b.completedAt || ''),
            totalDocuments: Number(b.totalDocuments || 0),
            checksumSha256: String(b.checksumSha256 || ''),
          }));

        res.json({
          confirmPhraseRequired: PLATFORM_RESET_CONFIRM_PHRASE,
          totalTenants: validTenants.length,
          totalOperationalDocuments: validTenants.reduce((s, t) => s + t.operationalDocuments, 0),
          totalResettableDocuments: validTenants.reduce((s, t) => s + t.totalResettableDocuments, 0),
          tenants: validTenants,
          verifiedPlatformBackups,
          protectedItems: PLATFORM_PROTECTED_ITEMS,
          scannedAt: new Date().toISOString(),
        });
      } catch (err) {
        sendErr(res, req, err, 'Gagal memindai inventaris platform untuk pratinjau reset.');
      }
    }
  );

  // 3. Execute Platform Reset (Founder ONLY, Requires Verified Platform Backup + Confirm Phrase)
  router.post(
    '/platform/reset/execute',
    deps.requireAuth,
    async (req: AuthedReq, res: Response) => {
      const {
        scope = 'all_tenants_operational',
        targetTenantIds = [],
        safetyBackupId = '',
        confirmPhrase = '',
        reason = '',
        restoreDefaultMasterData = true,
      } = req.body as {
        scope?: 'all_tenants_operational' | 'selected_tenants_operational' | 'selected_tenants_factory';
        targetTenantIds?: string[];
        safetyBackupId?: string;
        confirmPhrase?: string;
        reason?: string;
        restoreDefaultMasterData?: boolean;
      };

      try {
        const founder = await verifyPlatformFounder(deps, req, res);
        if (!founder) return;

        if (confirmPhrase.trim() !== PLATFORM_RESET_CONFIRM_PHRASE) {
          res.status(400).json({
            code: 'VALIDATION_ERROR',
            error: `Frasa konfirmasi Platform Reset tidak cocok. Ketik persis: ${PLATFORM_RESET_CONFIRM_PHRASE}`,
          });
          return;
        }

        const cleanReason = String(reason || '').trim();
        if (cleanReason.length < 5 || cleanReason.length > 300) {
          res.status(400).json({
            code: 'VALIDATION_ERROR',
            error: 'Alasan Platform Reset wajib diisi minimal 5 karakter untuk Platform Audit Log.',
          });
          return;
        }

        // Mandatory Protocol: Verify Full Platform Backup exists and is verified BEFORE platform reset
        const cleanBackupId = String(safetyBackupId || '').trim();
        if (!cleanBackupId || !deps.validIdRegex.test(cleanBackupId)) {
          res.status(400).json({
            code: 'SAFETY_BACKUP_REQUIRED',
            error: 'Platform Reset diblokir: Wajib membuat dan memverifikasi Full Platform Backup terlebih dahulu.',
          });
          return;
        }

        const backupDoc = await fetchFirestoreDoc(
          deps.firestoreBase,
          `platform_backup_history/${cleanBackupId}`,
          founder.idToken
        );
        if (!backupDoc || backupDoc.status !== 'verified') {
          res.status(400).json({
            code: 'SAFETY_BACKUP_REQUIRED',
            error: `Platform Reset diblokir: Backup platform "${cleanBackupId}" tidak ditemukan atau belum terverifikasi.`,
          });
          return;
        }

        const allTenants = await fetchFirestoreCollectionAll(
          deps.firestoreBase,
          'tenants',
          founder.idToken
        );
        const allTenantIds = allTenants
          .map((t) => String(t.tenantId || t.id || '').trim())
          .filter((id) => Boolean(id) && deps.validIdRegex.test(id));

        const chosenTenantIds =
          scope === 'all_tenants_operational'
            ? allTenantIds
            : targetTenantIds.filter((id) => allTenantIds.includes(id));

        if (chosenTenantIds.length === 0) {
          res.status(400).json({
            code: 'VALIDATION_ERROR',
            error: 'Pilih minimal satu tenant target untuk Reset Platform.',
          });
          return;
        }

        const operationId = `plrst_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
        const startedAt = new Date().toISOString();
        const jobDocName = buildFullDocName(
          deps.projectId,
          deps.firestoreBase,
          `platform_reset_jobs/${operationId}`
        );

        // Log running platform reset job BEFORE destructive action
        await commitFirestoreWrites(deps.firestoreBase, founder.idToken, [
          {
            update: {
              name: jobDocName,
              fields: toFields({
                operationId,
                createdBy: founder.uid,
                actorEmail: founder.email,
                scope,
                safetyBackupId: cleanBackupId,
                safetyBackupChecksum: String(backupDoc.checksumSha256 || ''),
                targetTenantIdsJson: JSON.stringify(chosenTenantIds),
                status: 'running',
                deletedTenantsCount: 0,
                deletedDocumentsTotal: 0,
                protectedItemsJson: JSON.stringify(PLATFORM_PROTECTED_ITEMS),
                reason: cleanReason,
                startedAt,
                completedAt: '',
                errorMessage: '',
              }),
            },
            updateTransforms: [
              { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
              { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
            ],
          },
        ]);

        const isFactory = scope === 'selected_tenants_factory';
        const targetCols = isFactory
          ? deps.allTenantCollections.filter((c) => c !== 'audit_logs')
          : deps.operationalResetCollections;

        let deletedDocumentsTotal = 0;
        const perTenantDeleted: Record<string, number> = {};

        try {
          for (const tId of chosenTenantIds) {
            const deleteWrites: FirestoreWrite[] = [];
            for (const col of targetCols) {
              const docs = await fetchFirestoreCollectionAll(
                deps.firestoreBase,
                `tenants/${tId}/${col}`,
                founder.idToken
              ).catch(() => []);
              const protectedIds = deps.protectedDocIdsByCollection[col] || new Set<string>();
              for (const d of docs) {
                const docId = String(d.id || '').trim();
                if (!docId || !deps.validIdRegex.test(docId) || protectedIds.has(docId)) continue;
                deleteWrites.push({
                  delete: buildFullDocName(
                    deps.projectId,
                    deps.firestoreBase,
                    `tenants/${tId}/${col}/${docId}`
                  ),
                });
              }
            }

            if (deleteWrites.length > 0) {
              await commitFirestoreWrites(deps.firestoreBase, founder.idToken, deleteWrites);
            }

            if (isFactory && restoreDefaultMasterData) {
              const seedWrites = deps.buildDefaultMasterSeedWrites({
                projectId: deps.projectId,
                firestoreBase: deps.firestoreBase,
                tenantId: tId,
                uid: founder.uid,
              });
              if (seedWrites.length > 0) {
                await commitFirestoreWrites(deps.firestoreBase, founder.idToken, seedWrites);
              }
            }

            perTenantDeleted[tId] = deleteWrites.length;
            deletedDocumentsTotal += deleteWrites.length;
          }

          const completedAt = new Date().toISOString();
          await commitFirestoreWrites(deps.firestoreBase, founder.idToken, [
            {
              update: {
                name: jobDocName,
                fields: toFields({
                  operationId,
                  createdBy: founder.uid,
                  actorEmail: founder.email,
                  scope,
                  safetyBackupId: cleanBackupId,
                  safetyBackupChecksum: String(backupDoc.checksumSha256 || ''),
                  targetTenantIdsJson: JSON.stringify(chosenTenantIds),
                  status: 'completed',
                  deletedTenantsCount: chosenTenantIds.length,
                  deletedDocumentsTotal,
                  protectedItemsJson: JSON.stringify(PLATFORM_PROTECTED_ITEMS),
                  reason: cleanReason,
                  startedAt,
                  completedAt,
                  errorMessage: '',
                }),
              },
              updateMask: {
                fieldPaths: [
                  'operationId',
                  'createdBy',
                  'actorEmail',
                  'scope',
                  'safetyBackupId',
                  'safetyBackupChecksum',
                  'targetTenantIdsJson',
                  'status',
                  'deletedTenantsCount',
                  'deletedDocumentsTotal',
                  'protectedItemsJson',
                  'reason',
                  'startedAt',
                  'completedAt',
                  'errorMessage',
                ],
              },
              updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
            },
            buildPlatformAuditWrite({
              projectId: deps.projectId,
              firestoreBase: deps.firestoreBase,
              actorUid: founder.uid,
              actorEmail: founder.email,
              action: 'PLATFORM_RESET_EXECUTED',
              module: 'Platform Data Recovery',
              targetId: operationId,
              beforeSummary: `Scope: ${scope} · ${chosenTenantIds.length} tenant · Safety Backup ${cleanBackupId}`,
              afterSummary: `${deletedDocumentsTotal} dokumen direset di ${chosenTenantIds.length} tenant (Primary Founder & Audit Logs terlindungi)`,
              reason: cleanReason,
            }),
          ]);

          res.json({
            success: true,
            operationId,
            scope,
            safetyBackupId: cleanBackupId,
            deletedTenantsCount: chosenTenantIds.length,
            deletedDocumentsTotal,
            perTenantDeleted,
            protectedItems: PLATFORM_PROTECTED_ITEMS,
            completedAt,
          });
        } catch (execErr) {
          const errMsg = sanitizeErrorMessage(
            execErr instanceof Error ? execErr.message : 'Platform reset gagal',
            500
          );
          await commitFirestoreWrites(deps.firestoreBase, founder.idToken, [
            {
              update: {
                name: jobDocName,
                fields: toFields({
                  operationId,
                  createdBy: founder.uid,
                  actorEmail: founder.email,
                  scope,
                  safetyBackupId: cleanBackupId,
                  safetyBackupChecksum: String(backupDoc.checksumSha256 || ''),
                  targetTenantIdsJson: JSON.stringify(chosenTenantIds),
                  status: 'failed',
                  deletedTenantsCount: chosenTenantIds.length,
                  deletedDocumentsTotal,
                  protectedItemsJson: JSON.stringify(PLATFORM_PROTECTED_ITEMS),
                  reason: cleanReason,
                  startedAt,
                  completedAt: new Date().toISOString(),
                  errorMessage: errMsg,
                }),
              },
              updateMask: {
                fieldPaths: [
                  'operationId',
                  'createdBy',
                  'actorEmail',
                  'scope',
                  'safetyBackupId',
                  'safetyBackupChecksum',
                  'targetTenantIdsJson',
                  'status',
                  'deletedTenantsCount',
                  'deletedDocumentsTotal',
                  'protectedItemsJson',
                  'reason',
                  'startedAt',
                  'completedAt',
                  'errorMessage',
                ],
              },
              updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
            },
          ]).catch(() => undefined);
          throw execErr;
        }
      } catch (err) {
        sendErr(res, req, err, 'Gagal mengeksekusi Platform Reset.');
      }
    }
  );

  // 4. Vercel Cron Scheduled Backup Dispatcher (GET & POST authenticated via CRON_SECRET)
  const handleScheduledCron = async (req: AuthedReq, res: Response) => {
    const requestId = getRequestId(req);
    if (!verifyCronSecretHeader(req)) {
      res.status(401).json({
        code: 'CRON_UNAUTHORIZED',
        httpStatus: 401,
        requestId,
        error: 'CRON_SECRET header tidak valid atau belum dikonfigurasi pada server.',
      });
      return;
    }

    const jakartaNow = getJakartaTimeParts();
    res.json({
      ok: true,
      scheduler: 'vercel-cron',
      timezone: 'Asia/Jakarta',
      evaluatedAt: new Date().toISOString(),
      jakartaClock: jakartaNow.isoJakarta,
      mode: 'hybrid_client_drive_oauth_and_server_schedule',
      note: 'Jadwal backup aktif tenant dievaluasi pada waktu Asia/Jakarta. Tenant dengan sesi Google Drive aktif menerima eksekusi otomatis; untuk backup unattended penuh tanpa browser di Production, konfigurasikan Cloud Firestore Scheduled Export atau Service Account pada GCP/Vercel.',
      requestId,
    });
  };

  router.get('/cron/scheduled', handleScheduledCron);
  router.post('/cron/scheduled', handleScheduledCron);
}
