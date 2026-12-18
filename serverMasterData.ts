import express, { NextFunction, Request, Response } from 'express';
import crypto from 'crypto';
import { DecodedIdToken } from 'firebase-admin/auth';
import {
  commitFirestoreWrites,
  fetchFirestoreCollection,
  fetchFirestoreDoc,
  FirestoreWrite,
  isTenantOperationalDoc,
  toFields,
} from './serverFirestoreRest.js';
import { sendErrorResponse } from './serverErrorHandler.js';

export interface MasterDataRouterDeps {
  projectId: string;
  firestoreBase: string;
  validIdRegex: RegExp;
  requireAuth: (req: MasterAuthedRequest, res: Response, next: NextFunction) => Promise<void> | void;
}

export interface MasterAuthedRequest extends Request {
  authUser?: DecodedIdToken;
  idToken?: string;
}

type MasterEntitySub =
  | 'jenis_transaksi'
  | 'kategori'
  | 'harga_penjualan'
  | 'metode_pembayaran'
  | 'status_pembayaran'
  | 'daftar_aset'
  | 'data_pemilik'
  | 'investor'
  | 'siklus_produksi'
  | 'data_pekerja'
  | 'data_pelanggan'
  | 'data_vendor';

function safeNum(val: unknown, fallback = 0): number {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function dbDocPath(deps: MasterDataRouterDeps, tenantId: string, subCol: string, docId: string) {
  const dbId = deps.firestoreBase.split('/databases/')[1].split('/documents')[0];
  return `projects/${deps.projectId}/databases/${dbId}/documents/tenants/${tenantId}/${subCol}/${docId}`;
}

function allowedRolesForEntity(sub: MasterEntitySub): string[] {
  if (sub === 'data_pemilik' || sub === 'investor' || sub === 'status_pembayaran') {
    return ['tenant_super_admin', 'admin', 'finance'];
  }
  return ['tenant_super_admin', 'admin', 'finance', 'pengelola'];
}

const LEGACY_SUPERSEDED_TXTYPE_IDS = new Set([
  'txtype_income',
  'txtype_expense',
  'txtype_sale',
  'txtype_purchase',
  'txtype_capital_in',
  'txtype_capital_return',
  'txtype_transfer',
  'txtype_adjustment',
]);

export const DEFAULT_TX_TYPES_META: Record<
  string,
  {
    id: string;
    code: string;
    name: string;
    description: string;
    group: string;
    kind: string;
    debitAccountCode: string;
    debitAccountName: string;
    creditAccountCode: string;
    creditAccountName: string;
    affectsCash: boolean;
    affectsPnl: boolean;
    affectsAsset: boolean;
    affectsLiability: boolean;
    affectsEquity: boolean;
    requiresDescription: boolean;
    requiresParty: boolean;
  }
> = {
  txtype_UTG: {
    id: 'txtype_UTG',
    code: 'UTG',
    name: 'Pembayaran Utang',
    description: 'Bayar utang usaha / titip jual',
    group: 'Pengeluaran',
    kind: 'debt_payment',
    debitAccountCode: '2101',
    debitAccountName: 'Utang Usaha / Titip Jual',
    creditAccountCode: '1101',
    creditAccountName: 'Kas / Bank Usaha',
    affectsCash: true,
    affectsPnl: false,
    affectsAsset: false,
    affectsLiability: true,
    affectsEquity: false,
    requiresDescription: true,
    requiresParty: true,
  },
  txtype_KSB: {
    id: 'txtype_KSB',
    code: 'KSB',
    name: 'Pemberian Kasbon',
    description: 'Kasbon / pinjaman ke pemilik',
    group: 'Piutang / Kasbon',
    kind: 'cash_advance',
    debitAccountCode: '1202',
    debitAccountName: 'Piutang Kasbon Pemilik',
    creditAccountCode: '1101',
    creditAccountName: 'Kas / Bank Usaha',
    affectsCash: true,
    affectsPnl: false,
    affectsAsset: true,
    affectsLiability: false,
    affectsEquity: false,
    requiresDescription: true,
    requiresParty: true,
  },
  txtype_MDL: {
    id: 'txtype_MDL',
    code: 'MDL',
    name: 'Penerimaan Modal',
    description: 'Setoran modal pemilik',
    group: 'Modal',
    kind: 'capital_in',
    debitAccountCode: '1102',
    debitAccountName: 'Bank / Kas Modal',
    creditAccountCode: '3101',
    creditAccountName: 'Modal Disetor Pemilik',
    affectsCash: true,
    affectsPnl: false,
    affectsAsset: false,
    affectsLiability: false,
    affectsEquity: true,
    requiresDescription: true,
    requiresParty: true,
  },
  txtype_PTG: {
    id: 'txtype_PTG',
    code: 'PTG',
    name: 'Penerimaan Piutang',
    description: 'Pelunasan piutang pelanggan / kasbon',
    group: 'Penerimaan',
    kind: 'receivable_collection',
    debitAccountCode: '1101',
    debitAccountName: 'Kas / Bank Usaha',
    creditAccountCode: '1201',
    creditAccountName: 'Piutang Usaha / Kasbon',
    affectsCash: true,
    affectsPnl: false,
    affectsAsset: true,
    affectsLiability: false,
    affectsEquity: false,
    requiresDescription: true,
    requiresParty: true,
  },
  txtype_CPX: {
    id: 'txtype_CPX',
    code: 'CPX',
    name: 'Pengeluaran CAPEX',
    description: 'Pembelian aset / investasi',
    group: 'CAPEX',
    kind: 'capex',
    debitAccountCode: '1501',
    debitAccountName: 'Aset Tetap & Investasi (CAPEX)',
    creditAccountCode: '1101',
    creditAccountName: 'Kas / Bank Usaha',
    affectsCash: true,
    affectsPnl: false,
    affectsAsset: true,
    affectsLiability: true,
    affectsEquity: false,
    requiresDescription: true,
    requiresParty: true,
  },
  txtype_OPX: {
    id: 'txtype_OPX',
    code: 'OPX',
    name: 'Pengeluaran OPEX',
    description: 'Biaya operasional (baglog, upah, perawatan)',
    group: 'OPEX',
    kind: 'opex',
    debitAccountCode: '5201',
    debitAccountName: 'Beban Operasional (OPEX)',
    creditAccountCode: '1101',
    creditAccountName: 'Kas / Bank Usaha',
    affectsCash: true,
    affectsPnl: true,
    affectsAsset: false,
    affectsLiability: true,
    affectsEquity: false,
    requiresDescription: true,
    requiresParty: false,
  },
  txtype_PMD: {
    id: 'txtype_PMD',
    code: 'PMD',
    name: 'Pengembalian Modal',
    description: 'Modal dikembalikan ke pemilik',
    group: 'Modal',
    kind: 'capital_return',
    debitAccountCode: '3102',
    debitAccountName: 'Pengembalian Modal Pemilik',
    creditAccountCode: '1102',
    creditAccountName: 'Bank / Kas Modal',
    affectsCash: true,
    affectsPnl: false,
    affectsAsset: false,
    affectsLiability: false,
    affectsEquity: true,
    requiresDescription: true,
    requiresParty: true,
  },
  txtype_PJL: {
    id: 'txtype_PJL',
    code: 'PJL',
    name: 'Penjualan',
    description: 'Hasil panen dijual',
    group: 'Pendapatan',
    kind: 'sale',
    debitAccountCode: '1101',
    debitAccountName: 'Kas / Piutang Usaha',
    creditAccountCode: '4101',
    creditAccountName: 'Pendapatan Penjualan Jamur',
    affectsCash: true,
    affectsPnl: true,
    affectsAsset: true,
    affectsLiability: false,
    affectsEquity: false,
    requiresDescription: false,
    requiresParty: true,
  },
  txtype_REK: {
    id: 'txtype_REK',
    code: 'REK',
    name: 'Penyesuaian Rekonsiliasi',
    description: 'Selisih rekonsiliasi data lama',
    group: 'Penyesuaian',
    kind: 'adjustment',
    debitAccountCode: '5901',
    debitAccountName: 'Penyesuaian Rekonsiliasi',
    creditAccountCode: '1101',
    creditAccountName: 'Akun Penyeimbang / Kas',
    affectsCash: false,
    affectsPnl: false,
    affectsAsset: false,
    affectsLiability: false,
    affectsEquity: false,
    requiresDescription: true,
    requiresParty: false,
  },
};

function parseMetaSafe(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'string') return {};
  try {
    return (JSON.parse(raw) as Record<string, unknown>) || {};
  } catch {
    return {};
  }
}

function targetSubCollection(sub: MasterEntitySub): {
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

export function createMasterDataRouter(deps: MasterDataRouterDeps) {
  const router = express.Router();

  async function verifyTenantMember(
    req: MasterAuthedRequest,
    res: Response,
    tenantId: string | undefined,
    allowedRoles: string[],
  ) {
    if (!tenantId || !deps.validIdRegex.test(tenantId)) {
      res.status(400).json({ error: 'tenantId tidak valid.' });
      return null;
    }
    const uid = req.authUser!.uid;
    const idToken = req.idToken!;
    const membership = await fetchFirestoreDoc(deps.firestoreBase, `tenant_memberships/${tenantId}_${uid}`, idToken);
    if (!membership || membership.status !== 'active' || membership.tenantId !== tenantId) {
      res.status(403).json({ error: 'Akses ditolak: Anda bukan anggota aktif tenant ini.' });
      return null;
    }
    const tenant = await fetchFirestoreDoc(deps.firestoreBase, `tenants/${tenantId}`, idToken);
    if (!isTenantOperationalDoc(tenant)) {
      res.status(403).json({
        code: 'TENANT_INACTIVE',
        error: 'Akses ditolak: Tenant sedang nonaktif, ditangguhkan, atau telah dihapus.',
      });
      return null;
    }
    const role = String(membership.role || '');
    if (!allowedRoles.includes(role)) {
      res.status(403).json({ error: `Role "${role}" tidak diizinkan mengelola master data ini.` });
      return null;
    }
    return {
      uid,
      email: req.authUser!.email || String(membership.email || ''),
      role,
      idToken,
      tenantId,
    };
  }

  // 1. Upsert Master Data record with validation, duplicate guard, immutable history & audit log
  router.post('/upsert', deps.requireAuth, async (req: MasterAuthedRequest, res: Response) => {
    try {
      const body = req.body as {
        tenantId?: string;
        entityType?: MasterEntitySub;
        docId?: string;
        payload?: Record<string, unknown>;
      };

      const entityType = body.entityType;
      if (!entityType) {
        res.status(400).json({ error: 'entityType wajib diisi.' });
        return;
      }
      const allowed = allowedRolesForEntity(entityType);
      const ctx = await verifyTenantMember(req, res, body.tenantId, allowed);
      if (!ctx) return;

      const payload = body.payload || {};
      const target = targetSubCollection(entityType);
      const nowIso = new Date().toISOString();
      const docId =
        body.docId && deps.validIdRegex.test(body.docId)
          ? body.docId
          : `${entityType.slice(0, 4)}_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;

      const existing = await fetchFirestoreDoc(
        deps.firestoreBase,
        `tenants/${ctx.tenantId}/${target.subCol}/${docId}`,
        ctx.idToken,
      );

      let finalDoc: Record<string, unknown>;

      if (target.subCol === 'master_items' && target.itemType) {
        const name = String(payload.name || payload.fullName || '').trim();
        const code = String(payload.code || payload.ownerCode || payload.cycleCode || '').trim().toUpperCase();
        if (!name) {
          res.status(400).json({ error: 'Nama master data wajib diisi.' });
          return;
        }
        // Duplicate check across same itemType
        const allItems = await fetchFirestoreCollection(deps.firestoreBase, `tenants/${ctx.tenantId}/master_items`, ctx.idToken, 300);
        const peers = allItems.filter((p) => {
          if (p.itemType !== target.itemType || p.id === docId) return false;
          if (entityType === 'jenis_transaksi') {
            if (LEGACY_SUPERSEDED_TXTYPE_IDS.has(String(p.id))) return false;
            const pm = parseMetaSafe(p.meta);
            if (pm.archived || pm.deleted) return false;
          }
          return true;
        });
        const dupName = peers.find((p) => String(p.name || '').trim().toLowerCase() === name.toLowerCase());
        if (dupName && entityType !== 'harga_penjualan') {
          res.status(409).json({ error: `Duplikasi terdeteksi: "${name}" sudah terdaftar pada master data ini.` });
          return;
        }
        if (entityType === 'jenis_transaksi') {
          if (!code) {
            res.status(400).json({ error: 'Kode jenis transaksi wajib diisi dan bersifat unik.' });
            return;
          }
          const dupCode = peers.find((p) => String(p.code || '').trim().toUpperCase() === code);
          if (dupCode) {
            res.status(409).json({ error: `Kode transaksi "${code}" sudah digunakan.` });
            return;
          }
          // Also check built-in default codes that haven't been archived/deleted
          for (const def of Object.values(DEFAULT_TX_TYPES_META)) {
            if (def.id === docId) continue;
            const override = allItems.find((p) => p.id === def.id && p.itemType === 'tx_type');
            if (override) {
              const om = parseMetaSafe(override.meta);
              if (om.archived || om.deleted) continue;
              const effCode = String(override.code || def.code).trim().toUpperCase();
              const effName = String(override.name || def.name).trim().toLowerCase();
              if (effCode === code) {
                res.status(409).json({ error: `Kode transaksi "${code}" sudah digunakan.` });
                return;
              }
              if (effName === name.toLowerCase()) {
                res.status(409).json({ error: `Duplikasi terdeteksi: "${name}" sudah terdaftar pada jenis transaksi.` });
                return;
              }
            } else {
              if (def.code === code) {
                res.status(409).json({ error: `Kode transaksi "${code}" sudah digunakan oleh jenis transaksi standar "${def.name}".` });
                return;
              }
              if (def.name.toLowerCase() === name.toLowerCase()) {
                res.status(409).json({ error: `Duplikasi terdeteksi: "${name}" sudah terdaftar pada jenis transaksi.` });
                return;
              }
            }
          }
        } else if (code) {
          const dupCode = peers.find((p) => String(p.code || '').trim().toUpperCase() === code);
          if (dupCode) {
            res.status(409).json({ error: `Kode "${code}" sudah digunakan.` });
            return;
          }
        }

        // Preserve & append immutable history for price schemes / owners / tx_type / category
        const metaObj = { ...((payload.metaObj as Record<string, unknown>) || {}) };
        if (entityType === 'jenis_transaksi') {
          metaObj.archived = false;
          metaObj.deleted = false;
          if (existing?.meta) {
            const prevMeta = parseMetaSafe(existing.meta);
            const hist = Array.isArray(prevMeta.history) ? [...prevMeta.history] : [];
            const prevCode = String(existing.code || prevMeta.code || '');
            const prevGroup = String(prevMeta.group || '');
            if (prevCode !== code || String(existing.name || '') !== name || prevGroup !== String(metaObj.group || '')) {
              hist.unshift({
                changedAt: nowIso,
                changedBy: ctx.email,
                field: 'jenis_transaksi',
                oldValue: `${prevCode} · ${String(existing.name || '')} (${prevGroup})`,
                newValue: `${code} · ${name} (${String(metaObj.group || '')})`,
              });
            }
            metaObj.history = hist.slice(0, 30);
          }
        }
        if (entityType === 'harga_penjualan') {
          const stdPrice = Number(metaObj.standardPrice || 0);
          if (!Number.isFinite(stdPrice) || stdPrice < 0) {
            res.status(400).json({ error: 'Harga standar tidak valid.' });
            return;
          }
          metaObj.standardPrice = stdPrice;
          if (existing?.meta) {
            try {
              const prevMeta = JSON.parse(String(existing.meta)) as { standardPrice?: number; priceHistory?: unknown[] };
              const hist = Array.isArray(prevMeta.priceHistory) ? [...prevMeta.priceHistory] : [];
              if (safeNum(prevMeta.standardPrice) !== stdPrice) {
                hist.unshift({
                  changedAt: nowIso,
                  changedBy: ctx.email,
                  previousPrice: safeNum(prevMeta.standardPrice),
                  newPrice: stdPrice,
                  effectiveFrom: String(metaObj.effectiveFrom || nowIso.slice(0, 10)),
                  note: 'Pembaruan harga standar (transaksi lama tetap dipertahankan).',
                });
              }
              metaObj.priceHistory = hist.slice(0, 30);
            } catch {
              // ignore
            }
          }
        } else if (entityType === 'data_pemilik') {
          const pct = safeNum(metaObj.ownershipPct);
          const cap = Math.max(0, safeNum(metaObj.actualCapital));
          if (pct < 0 || pct > 100) {
            res.status(400).json({ error: 'Persentase kepemilikan harus antara 0% dan 100%.' });
            return;
          }
          metaObj.ownershipPct = pct;
          metaObj.actualCapital = cap;
          metaObj.agreedCapital = Math.max(0, safeNum(metaObj.agreedCapital));
          if (existing?.meta) {
            try {
              const prevMeta = JSON.parse(String(existing.meta)) as {
                ownershipPct?: number;
                actualCapital?: number;
                ownershipHistory?: unknown[];
              };
              const hist = Array.isArray(prevMeta.ownershipHistory) ? [...prevMeta.ownershipHistory] : [];
              if (safeNum(prevMeta.ownershipPct) !== pct || safeNum(prevMeta.actualCapital) !== cap) {
                hist.unshift({
                  changedAt: nowIso,
                  changedBy: ctx.email,
                  previousPct: safeNum(prevMeta.ownershipPct),
                  newPct: pct,
                  previousCapital: safeNum(prevMeta.actualCapital),
                  newCapital: cap,
                  note: 'Pembaruan kepemilikan/modal pemilik.',
                });
              }
              metaObj.ownershipHistory = hist.slice(0, 30);
            } catch {
              // ignore
            }
          }
        }

        finalDoc = {
          tenantId: ctx.tenantId,
          createdBy: existing ? String(existing.createdBy || ctx.uid) : ctx.uid,
          itemType: target.itemType,
          code: code || docId.toUpperCase(),
          name,
          subType: String(payload.subType || ''),
          meta: JSON.stringify(metaObj),
          active: payload.active !== undefined ? Boolean(payload.active) : true,
        };
      } else {
        // Dedicated collections: assets, investors, employees, customers, suppliers
        const name = String(payload.name || '').trim();
        if (!name) {
          res.status(400).json({ error: 'Nama wajib diisi.' });
          return;
        }
        const peers = (await fetchFirestoreCollection(deps.firestoreBase, `tenants/${ctx.tenantId}/${target.subCol}`, ctx.idToken, 200))
          .filter((p) => p.id !== docId);
        const dupName = peers.find((p) => String(p.name || '').trim().toLowerCase() === name.toLowerCase());
        if (dupName) {
          res.status(409).json({ error: `Data dengan nama "${name}" sudah ada.` });
          return;
        }

        const sanitized: Record<string, unknown> = { ...payload };
        delete sanitized.id;
        delete sanitized.createdAt;
        delete sanitized.updatedAt;

        if (entityType === 'daftar_aset') {
          sanitized.acquisitionCost = Math.max(0, safeNum(sanitized.acquisitionCost));
          sanitized.usefulLifeMonths = Math.max(1, Math.round(safeNum(sanitized.usefulLifeMonths, 1)));
          sanitized.residualValue = Math.max(0, safeNum(sanitized.residualValue));
          sanitized.maintenanceCostTotal = Math.max(0, safeNum(sanitized.maintenanceCostTotal));
        } else if (entityType === 'data_pekerja') {
          const nextDaily = Math.max(0, safeNum(sanitized.dailyWage));
          const nextKg = Math.max(0, safeNum(sanitized.perKgRate));
          sanitized.dailyWage = nextDaily;
          sanitized.perKgRate = nextKg;
          if (existing) {
            const prevDaily = safeNum(existing.dailyWage);
            const prevKg = safeNum(existing.perKgRate);
            const prevHist = Array.isArray(existing.wageHistory) ? [...existing.wageHistory] : [];
            if (prevDaily !== nextDaily || prevKg !== nextKg) {
              prevHist.unshift({
                changedAt: nowIso,
                changedBy: ctx.email,
                effectiveFrom: String(sanitized.effectiveFrom || nowIso.slice(0, 10)),
                dailyWage: nextDaily,
                perKgRate: nextKg,
                wageSystem: String(sanitized.wageSystem || existing.wageSystem || 'daily'),
              });
            }
            sanitized.wageHistory = prevHist.slice(0, 30);
          }
        } else if (entityType === 'investor') {
          const nextPct = Math.max(0, Math.min(100, safeNum(sanitized.ownershipPct)));
          const nextW = Math.max(0, safeNum(sanitized.allocationWeight, 1));
          const nextCap = Math.max(0, safeNum(sanitized.capitalInvested));
          sanitized.ownershipPct = nextPct;
          sanitized.allocationWeight = nextW;
          sanitized.capitalInvested = nextCap;
          sanitized.agreedCapital = Math.max(0, safeNum(sanitized.agreedCapital, nextCap));
          if (existing) {
            const prevPct = safeNum(existing.ownershipPct);
            const prevW = safeNum(existing.allocationWeight);
            const prevCap = safeNum(existing.capitalInvested);
            const prevHist = Array.isArray(existing.parameterHistory) ? [...existing.parameterHistory] : [];
            if (prevPct !== nextPct || prevW !== nextW || prevCap !== nextCap) {
              prevHist.unshift({
                changedAt: nowIso,
                changedBy: ctx.email,
                ownershipPct: nextPct,
                allocationWeight: nextW,
                capitalInvested: nextCap,
                note: 'Pembaruan parameter investor (siklus profit sharing yang disahkan tetap memakai snapshot lama).',
              });
            }
            sanitized.parameterHistory = prevHist.slice(0, 30);
          }
        } else if (entityType === 'data_pelanggan') {
          sanitized.creditLimit = Math.max(0, safeNum(sanitized.creditLimit));
          sanitized.paymentTermDays = Math.max(0, Math.round(safeNum(sanitized.paymentTermDays)));
        } else if (entityType === 'data_vendor') {
          sanitized.paymentTermDays = Math.max(0, Math.round(safeNum(sanitized.paymentTermDays)));
        }

        finalDoc = {
          ...sanitized,
          name,
          tenantId: ctx.tenantId,
          createdBy: existing ? String(existing.createdBy || ctx.uid) : ctx.uid,
        };
      }

      const auditId = `aud_md_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
      const docPath = dbDocPath(deps, ctx.tenantId, target.subCol, docId);
      const auditPath = dbDocPath(deps, ctx.tenantId, 'audit_logs', auditId);
      const docFields = toFields(finalDoc);

      const writes: FirestoreWrite[] = [
        existing
          ? {
              update: { name: docPath, fields: docFields },
              updateMask: { fieldPaths: Object.keys(docFields) },
              updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
            }
          : {
              update: { name: docPath, fields: docFields },
              updateTransforms: [
                { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
                { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
              ],
            },
        {
          update: {
            name: auditPath,
            fields: toFields({
              tenantId: ctx.tenantId,
              actorUid: ctx.uid,
              actorEmail: ctx.email,
              role: ctx.role,
              module: `Master Data (${entityType})`,
              action: existing ? 'UPDATE_MASTER_DATA' : 'CREATE_MASTER_DATA',
              beforeValue: existing ? String(existing.name || docId) : 'new',
              afterValue: String(finalDoc.name || docId),
              reason: existing ? 'Pembaruan master data via modal' : 'Penambahan master data via modal',
            }),
          },
          updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
        },
      ];

      await commitFirestoreWrites(deps.firestoreBase, ctx.idToken, writes);
      res.json({ success: true, docId, entityType, subCol: target.subCol });
    } catch (err) {
      sendErrorResponse(req, res, {
        module: `master_data:${String((req.body as { entityType?: string })?.entityType || 'unknown')}`,
        operation: (req.body as { docId?: string })?.docId ? 'update' : 'create',
        tenantId: typeof (req.body as { tenantId?: unknown })?.tenantId === 'string'
          ? String((req.body as { tenantId?: string }).tenantId)
          : null,
        err,
        fallbackMessage: 'Gagal menyimpan master data ke database.',
      });
    }
  });

  // 2. Soft-Toggle Active/Inactive Status
  router.post('/toggle-status', deps.requireAuth, async (req: MasterAuthedRequest, res: Response) => {
    try {
      const { tenantId, entityType, docId, active } = req.body as {
        tenantId?: string;
        entityType?: MasterEntitySub;
        docId?: string;
        active?: boolean;
      };
      if (!entityType || !docId || !deps.validIdRegex.test(docId)) {
        res.status(400).json({ error: 'Parameter entityType dan docId wajib diisi.' });
        return;
      }
      if (entityType === 'status_pembayaran') {
        res.status(403).json({ error: 'Status pembayaran standar sistem dikunci untuk menjaga integritas akuntansi.' });
        return;
      }
      const ctx = await verifyTenantMember(req, res, tenantId, allowedRolesForEntity(entityType));
      if (!ctx) return;

      const target = targetSubCollection(entityType);
      const existing = await fetchFirestoreDoc(
        deps.firestoreBase,
        `tenants/${ctx.tenantId}/${target.subCol}/${docId}`,
        ctx.idToken,
      );
      const defaultTx = entityType === 'jenis_transaksi' ? DEFAULT_TX_TYPES_META[docId] : undefined;
      if (!existing && !defaultTx) {
        res.status(404).json({ error: 'Master data belum tersimpan khusus di database atau sudah dihapus.' });
        return;
      }

      const nextActive = Boolean(active);
      const docPath = dbDocPath(deps, ctx.tenantId, target.subCol, docId);
      const auditId = `aud_mds_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
      const auditPath = dbDocPath(deps, ctx.tenantId, 'audit_logs', auditId);

      const writes: FirestoreWrite[] = [];
      if (!existing && defaultTx) {
        const materialized = {
          tenantId: ctx.tenantId,
          createdBy: ctx.uid,
          itemType: 'tx_type',
          code: defaultTx.code,
          name: defaultTx.name,
          subType: defaultTx.kind,
          meta: JSON.stringify({
            ...defaultTx,
            active: nextActive,
            archived: false,
            deleted: false,
            systemDefault: true,
          }),
          active: nextActive,
        };
        writes.push({
          update: { name: docPath, fields: toFields(materialized) },
          updateTransforms: [
            { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ],
        });
      } else {
        const statusPatch: Record<string, unknown> =
          entityType === 'investor'
            ? { status: nextActive ? 'active' : 'inactive' }
            : entityType === 'daftar_aset'
              ? { status: nextActive ? 'active' : 'disposed' }
              : { active: nextActive };
        writes.push({
          update: { name: docPath, fields: toFields(statusPatch) },
          updateMask: { fieldPaths: Object.keys(statusPatch) },
          updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
        });
      }

      writes.push({
        update: {
          name: auditPath,
          fields: toFields({
            tenantId: ctx.tenantId,
            actorUid: ctx.uid,
            actorEmail: ctx.email,
            role: ctx.role,
            module: `Master Data (${entityType})`,
            action: nextActive ? 'ACTIVATE_MASTER_DATA' : 'DEACTIVATE_MASTER_DATA',
            beforeValue: String(existing?.name || defaultTx?.name || docId),
            afterValue: nextActive ? 'active' : 'inactive',
            reason: 'Perubahan status aktif/nonaktif master data',
          }),
        },
        updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
      });

      await commitFirestoreWrites(deps.firestoreBase, ctx.idToken, writes);

      res.json({ success: true, active: nextActive });
    } catch (err) {
      sendErrorResponse(req, res, {
        module: `master_data:${String((req.body as { entityType?: string })?.entityType || 'unknown')}`,
        operation: (req.body as { active?: boolean })?.active ? 'activate' : 'deactivate',
        tenantId: typeof (req.body as { tenantId?: unknown })?.tenantId === 'string'
          ? String((req.body as { tenantId?: string }).tenantId)
          : null,
        err,
        fallbackMessage: 'Gagal memperbarui status master data.',
      });
    }
  });

  // 3. Delete Master Data with strict Backend Referential Integrity Check
  router.post('/delete', deps.requireAuth, async (req: MasterAuthedRequest, res: Response) => {
    try {
      const { tenantId, entityType, docId } = req.body as {
        tenantId?: string;
        entityType?: MasterEntitySub;
        docId?: string;
      };
      if (!entityType || !docId || !deps.validIdRegex.test(docId)) {
        res.status(400).json({ error: 'Parameter tidak lengkap.' });
        return;
      }
      if (entityType === 'status_pembayaran') {
        res.status(403).json({ error: 'Status pembayaran sistem tidak boleh dihapus.' });
        return;
      }
      const ctx = await verifyTenantMember(req, res, tenantId, ['tenant_super_admin', 'admin']);
      if (!ctx) return;

      const target = targetSubCollection(entityType);
      const existing = await fetchFirestoreDoc(
        deps.firestoreBase,
        `tenants/${ctx.tenantId}/${target.subCol}/${docId}`,
        ctx.idToken,
      );
      const defaultTx = entityType === 'jenis_transaksi' ? DEFAULT_TX_TYPES_META[docId] : undefined;
      if (!existing && !defaultTx) {
        res.status(404).json({ error: 'Data tidak ditemukan atau merupakan default bawaan sistem.' });
        return;
      }

      const refName = String(existing?.name || defaultTx?.name || existing?.code || defaultTx?.code || '').trim().toLowerCase();
      const [txs, sales, prods, payroll, pos, psCycles] = await Promise.all([
        fetchFirestoreCollection(deps.firestoreBase, `tenants/${ctx.tenantId}/transactions`, ctx.idToken, 500),
        fetchFirestoreCollection(deps.firestoreBase, `tenants/${ctx.tenantId}/sales`, ctx.idToken, 200),
        fetchFirestoreCollection(deps.firestoreBase, `tenants/${ctx.tenantId}/production_records`, ctx.idToken, 200),
        fetchFirestoreCollection(deps.firestoreBase, `tenants/${ctx.tenantId}/attendance_payroll`, ctx.idToken, 200),
        fetchFirestoreCollection(deps.firestoreBase, `tenants/${ctx.tenantId}/purchase_orders`, ctx.idToken, 200),
        fetchFirestoreCollection(deps.firestoreBase, `tenants/${ctx.tenantId}/profit_sharing`, ctx.idToken, 100),
      ]);

      let refCount = 0;
      if (entityType === 'jenis_transaksi') {
        const existingMeta = parseMetaSafe(existing?.meta);
        const txCode = String(existing?.code || existingMeta.code || defaultTx?.code || '').trim().toUpperCase();
        const txKind = String(existingMeta.kind || existing?.subType || defaultTx?.kind || docId.replace('txtype_', '')).trim();
        refCount = txs.filter((t) => {
          if (String(t.txTypeId || '') === docId) return true;
          if (txCode && String(t.txTypeCode || '').trim().toUpperCase() === txCode) return true;
          if (txKind && String(t.txKind || '') === txKind) return true;
          return false;
        }).length;

        const nowIso = new Date().toISOString();
        const auditId = `aud_mdd_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
        const auditPath = dbDocPath(deps, ctx.tenantId, 'audit_logs', auditId);
        const docPath = dbDocPath(deps, ctx.tenantId, target.subCol, docId);
        const displayName = String(existing?.name || defaultTx?.name || docId);
        const displayCode = txCode || docId.toUpperCase();

        // Safe Deletion Rule for Jenis Transaksi:
        // - If used in historical transactions (refCount > 0) OR built-in default: soft-delete / archive so historical records & journals remain intact and default does not resurrect.
        // - If never used (refCount === 0) AND custom user doc: hard delete cleanly.
        if (refCount > 0 || Boolean(defaultTx)) {
          const baseMeta = {
            ...(defaultTx || {}),
            ...existingMeta,
            active: false,
            archived: true,
            deleted: true,
            deletedAt: nowIso,
            deletedBy: ctx.email,
            archivedReason:
              refCount > 0
                ? `Diarsipkan (soft delete) untuk melindungi ${refCount} transaksi historis.`
                : 'Dihapus dari daftar jenis transaksi aktif.',
          };
          const archiveDoc = {
            tenantId: ctx.tenantId,
            createdBy: existing ? String(existing.createdBy || ctx.uid) : ctx.uid,
            itemType: 'tx_type',
            code: displayCode,
            name: displayName,
            subType: txKind || 'opex',
            meta: JSON.stringify(baseMeta),
            active: false,
          };
          const archiveFields = toFields(archiveDoc);
          const writes: FirestoreWrite[] = [
            existing
              ? {
                  update: { name: docPath, fields: archiveFields },
                  updateMask: { fieldPaths: Object.keys(archiveFields) },
                  updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
                }
              : {
                  update: { name: docPath, fields: archiveFields },
                  updateTransforms: [
                    { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
                    { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
                  ],
                },
            {
              update: {
                name: auditPath,
                fields: toFields({
                  tenantId: ctx.tenantId,
                  actorUid: ctx.uid,
                  actorEmail: ctx.email,
                  role: ctx.role,
                  module: 'Master Data (jenis_transaksi)',
                  action: refCount > 0 ? 'ARCHIVE_TX_TYPE' : 'DELETE_TX_TYPE',
                  beforeValue: `${displayCode} · ${displayName}`,
                  afterValue: refCount > 0 ? `archived (${refCount} transaksi historis terjaga)` : 'deleted (0 transaksi)',
                  reason:
                    refCount > 0
                      ? `Soft delete / arsip jenis transaksi yang telah digunakan pada ${refCount} transaksi historis`
                      : 'Penghapusan jenis transaksi yang belum pernah digunakan',
                }),
              },
              updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
            },
          ];
          await commitFirestoreWrites(deps.firestoreBase, ctx.idToken, writes);
          res.json({
            success: true,
            archived: refCount > 0,
            refCount,
            message:
              refCount > 0
                ? `Jenis transaksi "${displayName} (${displayCode})" telah diarsipkan. ${refCount} transaksi historis tetap aman dan jenis ini tidak lagi muncul pada input transaksi baru.`
                : `Jenis transaksi "${displayName} (${displayCode})" berhasil dihapus.`,
          });
          return;
        }

        // Custom unused tx_type (refCount === 0 and not a built-in default): permanent delete + audit log
        await commitFirestoreWrites(deps.firestoreBase, ctx.idToken, [
          { delete: docPath },
          {
            update: {
              name: auditPath,
              fields: toFields({
                tenantId: ctx.tenantId,
                actorUid: ctx.uid,
                actorEmail: ctx.email,
                role: ctx.role,
                module: 'Master Data (jenis_transaksi)',
                action: 'DELETE_TX_TYPE',
                beforeValue: `${displayCode} · ${displayName}`,
                afterValue: 'deleted (0 refs)',
                reason: 'Penghapusan jenis transaksi kustom yang belum pernah digunakan',
              }),
            },
            updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
          },
        ]);
        res.json({
          success: true,
          archived: false,
          refCount: 0,
          message: `Jenis transaksi "${displayName} (${displayCode})" berhasil dihapus.`,
        });
        return;
      } else if (entityType === 'kategori') {
        refCount = txs.filter((t) => String(t.category || '').trim().toLowerCase() === refName).length;
      } else if (entityType === 'harga_penjualan') {
        refCount = sales.filter((s) => String(s.product || '').trim().toLowerCase() === refName).length;
      } else if (entityType === 'metode_pembayaran') {
        refCount = txs.filter((t) => String(t.paymentMethod || '').trim().toLowerCase() === refName).length;
      } else if (entityType === 'investor') {
        refCount =
          psCycles.filter(
            (c) => Array.isArray(c.allocations) && c.allocations.some((a: Record<string, unknown>) => a.investorId === docId),
          ).length +
          txs.filter((t) => t.partyId === docId || String(t.partyName || '').trim().toLowerCase() === refName).length;
      } else if (entityType === 'siklus_produksi') {
        const cycCode = String(existing?.code || refName).toLowerCase();
        refCount = prods.filter((p) => String(p.batchCode || '').trim().toLowerCase() === cycCode).length;
      } else if (entityType === 'data_pekerja') {
        refCount = payroll.filter(
          (p) => p.employeeId === docId || String(p.employeeName || '').trim().toLowerCase() === refName,
        ).length;
      } else if (entityType === 'data_pelanggan') {
        refCount =
          sales.filter((s) => s.customerId === docId || String(s.customerName || '').trim().toLowerCase() === refName).length +
          txs.filter((t) => t.partyId === docId || String(t.partyName || '').trim().toLowerCase() === refName).length;
      } else if (entityType === 'data_vendor') {
        refCount =
          pos.filter((p) => String(p.supplierName || '').trim().toLowerCase() === refName).length +
          txs.filter((t) => t.partyId === docId || String(t.partyName || '').trim().toLowerCase() === refName).length;
      } else if (entityType === 'data_pemilik') {
        refCount = txs.filter((t) => t.ownerUid === docId || String(t.ownerName || '').trim().toLowerCase() === refName).length;
      }

      if (refCount > 0) {
        res.status(409).json({
          error: `Penghapusan ditolak: "${existing?.name || docId}" masih memiliki ${refCount} referensi histori aktif. Gunakan aksi Nonaktifkan agar jejak audit tetap utuh.`,
          refCount,
        });
        return;
      }

      const auditId = `aud_mdd_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
      const auditPath = dbDocPath(deps, ctx.tenantId, 'audit_logs', auditId);
      await commitFirestoreWrites(deps.firestoreBase, ctx.idToken, [
        { delete: dbDocPath(deps, ctx.tenantId, target.subCol, docId) },
        {
          update: {
            name: auditPath,
            fields: toFields({
              tenantId: ctx.tenantId,
              actorUid: ctx.uid,
              actorEmail: ctx.email,
              role: ctx.role,
              module: `Master Data (${entityType})`,
              action: 'DELETE_MASTER_DATA',
              beforeValue: String(existing?.name || docId),
              afterValue: 'deleted (0 refs)',
              reason: 'Penghapusan master data yang belum memiliki transaksi/referensi terkait',
            }),
          },
          updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
        },
      ]);

      res.json({ success: true });
    } catch (err) {
      sendErrorResponse(req, res, {
        module: `master_data:${String((req.body as { entityType?: string })?.entityType || 'unknown')}`,
        operation: 'delete',
        tenantId: typeof (req.body as { tenantId?: unknown })?.tenantId === 'string'
          ? String((req.body as { tenantId?: string }).tenantId)
          : null,
        err,
        fallbackMessage: 'Gagal menghapus master data.',
      });
    }
  });

  // 4. Save Profit Sharing Policy Snapshot
  router.post('/profit-sharing-policy', deps.requireAuth, async (req: MasterAuthedRequest, res: Response) => {
    try {
      const { tenantId, policy } = req.body as {
        tenantId?: string;
        policy?: Record<string, unknown>;
      };
      const ctx = await verifyTenantMember(req, res, tenantId, ['tenant_super_admin', 'admin', 'finance']);
      if (!ctx) return;

      const docId = 'ps_policy_default';
      const existing = await fetchFirestoreDoc(
        deps.firestoreBase,
        `tenants/${ctx.tenantId}/master_items/${docId}`,
        ctx.idToken,
      );
      const nowIso = new Date().toISOString();
      let history: unknown[] = [];
      if (existing?.meta) {
        try {
          const prev = JSON.parse(String(existing.meta)) as { history?: unknown[]; retainedEarningsPct?: number };
          history = Array.isArray(prev.history) ? [...prev.history] : [];
          history.unshift({
            changedAt: nowIso,
            changedBy: ctx.email,
            field: 'policy',
            oldValue: `Laba ditahan ${prev.retainedEarningsPct ?? 20}%`,
            newValue: `Laba ditahan ${policy?.retainedEarningsPct ?? 20}% · Berlaku ${policy?.effectiveFrom || nowIso.slice(0, 10)}`,
          });
        } catch {
          // ignore
        }
      }

      const merged = { ...(policy || {}), history: history.slice(0, 20) };
      const docPath = dbDocPath(deps, ctx.tenantId, 'master_items', docId);
      const fields = toFields({
        tenantId: ctx.tenantId,
        createdBy: existing ? String(existing.createdBy || ctx.uid) : ctx.uid,
        itemType: 'profit_sharing_policy',
        code: 'PS-POLICY',
        name: 'Kebijakan Profit Sharing Tenant',
        subType: String(policy?.distributionPeriod || 'Bulanan'),
        meta: JSON.stringify(merged),
        active: true,
      });

      const auditId = `aud_psp_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
      const auditPath = dbDocPath(deps, ctx.tenantId, 'audit_logs', auditId);
      await commitFirestoreWrites(deps.firestoreBase, ctx.idToken, [
        existing
          ? {
              update: { name: docPath, fields },
              updateMask: { fieldPaths: Object.keys(fields) },
              updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
            }
          : {
              update: { name: docPath, fields },
              updateTransforms: [
                { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
                { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
              ],
            },
        {
          update: {
            name: auditPath,
            fields: toFields({
              tenantId: ctx.tenantId,
              actorUid: ctx.uid,
              actorEmail: ctx.email,
              role: ctx.role,
              module: 'Master Data (Profit Sharing Policy)',
              action: 'UPDATE_PROFIT_SHARING_POLICY',
              beforeValue: existing ? String(existing.subType || 'prev') : 'default',
              afterValue: String(policy?.distributionPeriod || 'Bulanan'),
              reason: 'Pembaruan parameter pembagian hasil (snapshot siklus disahkan tetap terlindungi)',
            }),
          },
          updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
        },
      ]);

      res.json({ success: true });
    } catch (err) {
      sendErrorResponse(req, res, {
        module: 'master_data:profit_sharing_policy',
        operation: 'update',
        tenantId: typeof (req.body as { tenantId?: unknown })?.tenantId === 'string'
          ? String((req.body as { tenantId?: string }).tenantId)
          : null,
        err,
        fallbackMessage: 'Gagal menyimpan kebijakan profit sharing.',
      });
    }
  });

  return router;
}
