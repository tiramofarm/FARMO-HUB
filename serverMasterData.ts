import express, { NextFunction, Request, Response } from 'express';
import crypto from 'crypto';
import { DecodedIdToken } from 'firebase-admin/auth';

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

function fromFirestoreValue(val: Record<string, unknown>): unknown {
  if ('stringValue' in val) return val.stringValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('booleanValue' in val) return val.booleanValue;
  if ('nullValue' in val) return null;
  if ('timestampValue' in val) return val.timestampValue;
  if ('arrayValue' in val) {
    const arr = (val.arrayValue as { values?: Record<string, unknown>[] })?.values ?? [];
    return arr.map(fromFirestoreValue);
  }
  if ('mapValue' in val) {
    const fields = (val.mapValue as { fields?: Record<string, Record<string, unknown>> })?.fields ?? {};
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(fields)) {
      out[k] = fromFirestoreValue(v);
    }
    return out;
  }
  return null;
}

function decodeDoc(doc: { name?: string; fields?: Record<string, Record<string, unknown>> }) {
  const out: Record<string, unknown> = {};
  if (doc.name) {
    const parts = doc.name.split('/');
    out.id = parts[parts.length - 1];
  }
  if (doc.fields) {
    for (const [k, v] of Object.entries(doc.fields)) {
      out[k] = fromFirestoreValue(v);
    }
  }
  return out;
}

function toFirestoreValue(val: unknown): Record<string, unknown> {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return { doubleValue: 0 };
    if (Number.isInteger(val)) return { integerValue: String(val) };
    return { doubleValue: val };
  }
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map((item) => toFirestoreValue(item)) } };
  }
  if (typeof val === 'object') {
    const fields: Record<string, Record<string, unknown>> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v === undefined) continue;
      fields[k] = toFirestoreValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function toFields(obj: Record<string, unknown>): Record<string, Record<string, unknown>> {
  const fields: Record<string, Record<string, unknown>> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined) continue;
    fields[k] = toFirestoreValue(v);
  }
  return fields;
}

async function fetchDoc(firestoreBase: string, docPath: string, idToken: string) {
  const resp = await fetch(`${firestoreBase}/${docPath}`, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (resp.status === 404) return null;
  if (!resp.ok) {
    const txt = await resp.text();
    throw new Error(`Firestore GET ${docPath} (${resp.status}): ${txt}`);
  }
  return decodeDoc((await resp.json()) as { name?: string; fields?: Record<string, Record<string, unknown>> });
}

async function fetchCollection(firestoreBase: string, colPath: string, idToken: string, pageSize = 200) {
  const resp = await fetch(`${firestoreBase}/${colPath}?pageSize=${pageSize}`, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (resp.status === 403 || resp.status === 404) return [];
  if (!resp.ok) {
    const txt = await resp.text();
    throw new Error(`Firestore LIST ${colPath} (${resp.status}): ${txt}`);
  }
  const json = (await resp.json()) as { documents?: Array<{ name?: string; fields?: Record<string, Record<string, unknown>> }> };
  return (json.documents ?? []).map(decodeDoc);
}

async function commitWrites(firestoreBase: string, idToken: string, writes: Array<Record<string, unknown>>) {
  if (writes.length === 0) return;
  const commitUrl = firestoreBase.replace(/\/documents$/, '/documents:commit');
  const CHUNK = 150;
  for (let i = 0; i < writes.length; i += CHUNK) {
    const resp = await fetch(commitUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ writes: writes.slice(i, i + CHUNK) }),
    });
    if (!resp.ok) {
      const txt = await resp.text();
      throw new Error(`Firestore commit failed (${resp.status}): ${txt}`);
    }
  }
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
    const membership = await fetchDoc(deps.firestoreBase, `tenant_memberships/${tenantId}_${uid}`, idToken);
    if (!membership || membership.status !== 'active' || membership.tenantId !== tenantId) {
      res.status(403).json({ error: 'Akses ditolak: Anda bukan anggota aktif tenant ini.' });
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

      const existing = await fetchDoc(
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
        const peers = (await fetchCollection(deps.firestoreBase, `tenants/${ctx.tenantId}/master_items`, ctx.idToken, 200))
          .filter((p) => p.itemType === target.itemType && p.id !== docId);
        const dupName = peers.find((p) => String(p.name || '').trim().toLowerCase() === name.toLowerCase());
        if (dupName && entityType !== 'harga_penjualan') {
          res.status(409).json({ error: `Duplikasi terdeteksi: "${name}" sudah terdaftar pada master data ini.` });
          return;
        }
        if (code) {
          const dupCode = peers.find((p) => String(p.code || '').trim().toUpperCase() === code);
          if (dupCode) {
            res.status(409).json({ error: `Kode "${code}" sudah digunakan.` });
            return;
          }
        }

        // Preserve & append immutable history for price schemes / owners / tx_type / category
        const metaObj = { ...(payload.metaObj as Record<string, unknown> || {}) };
        if (entityType === 'harga_penjualan') {
          const stdPrice = Number(metaObj.standardPrice || 0);
          if (!Number.isFinite(stdPrice) || stdPrice < 0) {
            res.status(400).json({ error: 'Harga standar tidak valid.' });
            return;
          }
          if (existing?.meta) {
            try {
              const prevMeta = JSON.parse(String(existing.meta)) as { standardPrice?: number; priceHistory?: unknown[] };
              const hist = Array.isArray(prevMeta.priceHistory) ? [...prevMeta.priceHistory] : [];
              if (Number(prevMeta.standardPrice || 0) !== stdPrice) {
                hist.unshift({
                  changedAt: nowIso,
                  changedBy: ctx.email,
                  previousPrice: Number(prevMeta.standardPrice || 0),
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
          const pct = Number(metaObj.ownershipPct || 0);
          const cap = Number(metaObj.actualCapital || 0);
          if (pct < 0 || pct > 100) {
            res.status(400).json({ error: 'Persentase kepemilikan harus antara 0% dan 100%.' });
            return;
          }
          if (existing?.meta) {
            try {
              const prevMeta = JSON.parse(String(existing.meta)) as {
                ownershipPct?: number;
                actualCapital?: number;
                ownershipHistory?: unknown[];
              };
              const hist = Array.isArray(prevMeta.ownershipHistory) ? [...prevMeta.ownershipHistory] : [];
              if (Number(prevMeta.ownershipPct || 0) !== pct || Number(prevMeta.actualCapital || 0) !== cap) {
                hist.unshift({
                  changedAt: nowIso,
                  changedBy: ctx.email,
                  previousPct: Number(prevMeta.ownershipPct || 0),
                  newPct: pct,
                  previousCapital: Number(prevMeta.actualCapital || 0),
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
        const peers = (await fetchCollection(deps.firestoreBase, `tenants/${ctx.tenantId}/${target.subCol}`, ctx.idToken, 200))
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

        if (entityType === 'data_pekerja' && existing) {
          const prevDaily = Number(existing.dailyWage || 0);
          const prevKg = Number(existing.perKgRate || 0);
          const nextDaily = Number(sanitized.dailyWage || 0);
          const nextKg = Number(sanitized.perKgRate || 0);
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

        if (entityType === 'investor' && existing) {
          const prevPct = Number(existing.ownershipPct || 0);
          const prevW = Number(existing.allocationWeight || 0);
          const prevCap = Number(existing.capitalInvested || 0);
          const nextPct = Number(sanitized.ownershipPct || 0);
          const nextW = Number(sanitized.allocationWeight || 0);
          const nextCap = Number(sanitized.capitalInvested || 0);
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

        finalDoc = {
          ...sanitized,
          name,
          tenantId: ctx.tenantId,
          createdBy: existing ? String(existing.createdBy || ctx.uid) : ctx.uid,
        };
      }

      const auditId = `aud_md_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
      const docPath = dbDocPath(deps, ctx.tenantId, target.subCol, docId);
      const writes: Array<Record<string, unknown>> = [
        {
          update: { name: docPath, fields: toFields(finalDoc) },
          transform: {
            document: docPath,
            fieldTransforms: [
              ...(!existing ? [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }] : []),
              { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
            ],
          },
        },
        {
          update: {
            name: dbDocPath(deps, ctx.tenantId, 'audit_logs', auditId),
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
          transform: {
            document: dbDocPath(deps, ctx.tenantId, 'audit_logs', auditId),
            fieldTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
          },
        },
      ];

      // Preserve original createdAt on update
      if (existing?.createdAt) {
        (writes[0].update as { fields: Record<string, unknown> }).fields.createdAt = {
          timestampValue: String(existing.createdAt),
        };
      }

      await commitWrites(deps.firestoreBase, ctx.idToken, writes);
      res.json({ success: true, docId, entityType, subCol: target.subCol });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal menyimpan master data.' });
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
      const existing = await fetchDoc(deps.firestoreBase, `tenants/${ctx.tenantId}/${target.subCol}/${docId}`, ctx.idToken);
      if (!existing) {
        res.status(404).json({ error: 'Master data belum tersimpan khusus di database atau sudah dihapus.' });
        return;
      }

      const nextActive = Boolean(active);
      const updated: Record<string, unknown> = { ...existing };
      delete updated.id;
      delete updated.updatedAt;
      if (entityType === 'investor') updated.status = nextActive ? 'active' : 'inactive';
      else if (entityType === 'daftar_aset') updated.status = nextActive ? 'active' : 'disposed';
      else updated.active = nextActive;

      const docPath = dbDocPath(deps, ctx.tenantId, target.subCol, docId);
      const auditId = `aud_mds_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
      const updateFields = toFields(updated);
      if (existing.createdAt) {
        updateFields.createdAt = { timestampValue: String(existing.createdAt) };
      }

      await commitWrites(deps.firestoreBase, ctx.idToken, [
        {
          update: { name: docPath, fields: updateFields },
          transform: { document: docPath, fieldTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }] },
        },
        {
          update: {
            name: dbDocPath(deps, ctx.tenantId, 'audit_logs', auditId),
            fields: toFields({
              tenantId: ctx.tenantId,
              actorUid: ctx.uid,
              actorEmail: ctx.email,
              role: ctx.role,
              module: `Master Data (${entityType})`,
              action: nextActive ? 'ACTIVATE_MASTER_DATA' : 'DEACTIVATE_MASTER_DATA',
              beforeValue: String(existing.name || docId),
              afterValue: nextActive ? 'active' : 'inactive',
              reason: 'Perubahan status aktif/nonaktif master data',
            }),
          },
          transform: {
            document: dbDocPath(deps, ctx.tenantId, 'audit_logs', auditId),
            fieldTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
          },
        },
      ]);

      res.json({ success: true, active: nextActive });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal memperbarui status master data.' });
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
      const existing = await fetchDoc(deps.firestoreBase, `tenants/${ctx.tenantId}/${target.subCol}/${docId}`, ctx.idToken);
      if (!existing) {
        res.status(404).json({ error: 'Data tidak ditemukan atau merupakan default bawaan sistem.' });
        return;
      }

      const refName = String(existing.name || existing.code || '').trim().toLowerCase();
      const [txs, sales, prods, payroll, pos, psCycles] = await Promise.all([
        fetchCollection(deps.firestoreBase, `tenants/${ctx.tenantId}/transactions`, ctx.idToken, 200),
        fetchCollection(deps.firestoreBase, `tenants/${ctx.tenantId}/sales`, ctx.idToken, 200),
        fetchCollection(deps.firestoreBase, `tenants/${ctx.tenantId}/production_records`, ctx.idToken, 200),
        fetchCollection(deps.firestoreBase, `tenants/${ctx.tenantId}/attendance_payroll`, ctx.idToken, 200),
        fetchCollection(deps.firestoreBase, `tenants/${ctx.tenantId}/purchase_orders`, ctx.idToken, 200),
        fetchCollection(deps.firestoreBase, `tenants/${ctx.tenantId}/profit_sharing`, ctx.idToken, 100),
      ]);

      let refCount = 0;
      if (entityType === 'jenis_transaksi') {
        refCount = txs.filter((t) => String(t.txKind || '') === docId.replace('txtype_', '')).length;
      } else if (entityType === 'kategori') {
        refCount = txs.filter((t) => String(t.category || '').trim().toLowerCase() === refName).length;
      } else if (entityType === 'harga_penjualan') {
        refCount = sales.filter((s) => String(s.product || '').trim().toLowerCase() === refName).length;
      } else if (entityType === 'metode_pembayaran') {
        refCount = txs.filter((t) => String(t.paymentMethod || '').trim().toLowerCase() === refName).length;
      } else if (entityType === 'investor') {
        refCount =
          psCycles.filter((c) => Array.isArray(c.allocations) && c.allocations.some((a: Record<string, unknown>) => a.investorId === docId)).length +
          txs.filter((t) => t.partyId === docId || String(t.partyName || '').trim().toLowerCase() === refName).length;
      } else if (entityType === 'siklus_produksi') {
        const cycCode = String(existing.code || refName).toLowerCase();
        refCount = prods.filter((p) => String(p.batchCode || '').trim().toLowerCase() === cycCode).length;
      } else if (entityType === 'data_pekerja') {
        refCount = payroll.filter((p) => p.employeeId === docId || String(p.employeeName || '').trim().toLowerCase() === refName).length;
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
          error: `Penghapusan ditolak: "${existing.name || docId}" masih memiliki ${refCount} referensi histori aktif. Gunakan aksi Nonaktifkan agar jejak audit tetap utuh.`,
          refCount,
        });
        return;
      }

      const auditId = `aud_mdd_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
      await commitWrites(deps.firestoreBase, ctx.idToken, [
        { delete: dbDocPath(deps, ctx.tenantId, target.subCol, docId) },
        {
          update: {
            name: dbDocPath(deps, ctx.tenantId, 'audit_logs', auditId),
            fields: toFields({
              tenantId: ctx.tenantId,
              actorUid: ctx.uid,
              actorEmail: ctx.email,
              role: ctx.role,
              module: `Master Data (${entityType})`,
              action: 'DELETE_MASTER_DATA',
              beforeValue: String(existing.name || docId),
              afterValue: 'deleted (0 refs)',
              reason: 'Penghapusan master data yang belum memiliki transaksi/referensi terkait',
            }),
          },
          transform: {
            document: dbDocPath(deps, ctx.tenantId, 'audit_logs', auditId),
            fieldTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
          },
        },
      ]);

      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal menghapus master data.' });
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
      const existing = await fetchDoc(deps.firestoreBase, `tenants/${ctx.tenantId}/master_items/${docId}`, ctx.idToken);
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
      if (existing?.createdAt) {
        fields.createdAt = { timestampValue: String(existing.createdAt) };
      }

      const auditId = `aud_psp_${Date.now().toString(36)}`;
      await commitWrites(deps.firestoreBase, ctx.idToken, [
        {
          update: { name: docPath, fields },
          transform: {
            document: docPath,
            fieldTransforms: [
              ...(!existing ? [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }] : []),
              { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
            ],
          },
        },
        {
          update: {
            name: dbDocPath(deps, ctx.tenantId, 'audit_logs', auditId),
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
          transform: {
            document: dbDocPath(deps, ctx.tenantId, 'audit_logs', auditId),
            fieldTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
          },
        },
      ]);

      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal menyimpan kebijakan profit sharing.' });
    }
  });

  return router;
}
