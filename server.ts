import express, { Request, Response, NextFunction } from 'express';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import dotenv from 'dotenv';
import { createServer as createViteServer } from 'vite';
import { initializeApp, getApps, getApp } from 'firebase-admin/app';
import { getAuth, DecodedIdToken } from 'firebase-admin/auth';
import { GoogleGenAI } from '@google/genai';
import { createBackupRouter } from './serverBackup';
import { createAccountingRouter } from './serverAccounting';
import { createMasterDataRouter } from './serverMasterData';
import { createCrudRouter } from './serverCrud';
import { createGovernanceRouter, PRIMARY_FOUNDER_EMAIL } from './serverGovernance';
import { isTenantOperationalDoc } from './serverFirestoreRest';

dotenv.config();

interface FirebaseConfigFile {
  projectId: string;
  firestoreDatabaseId?: string;
}

const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
const firebaseConfig: FirebaseConfigFile = JSON.parse(fs.readFileSync(configPath, 'utf-8'));

const adminApp = getApps().length
  ? getApp()
  : initializeApp({ projectId: firebaseConfig.projectId });
const adminAuth = getAuth(adminApp);

const aiClient = process.env.GEMINI_API_KEY
  ? new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    })
  : null;

const VALID_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

interface AuthenticatedRequest extends Request {
  authUser?: DecodedIdToken;
  idToken?: string;
  platformUser?: Record<string, unknown> | null;
}

// Track interaction session ownership per user+tenant
const aiSessionMap = new Map<string, string>();

// Simple rate-limiter per UID for AI endpoint
const aiRateMap = new Map<string, { count: number; resetAt: number }>();

function checkRateLimit(uid: string, maxPerMin = 20): boolean {
  const now = Date.now();
  const entry = aiRateMap.get(uid);
  if (!entry || entry.resetAt < now) {
    aiRateMap.set(uid, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (entry.count >= maxPerMin) return false;
  entry.count += 1;
  return true;
}

async function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Missing or invalid Authorization header.' });
    return;
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Empty Bearer token.' });
    return;
  }
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    if (!decoded.email_verified) {
      res.status(403).json({ error: 'Verified email required.' });
      return;
    }
    req.authUser = decoded;
    req.idToken = token;

    // Immediately enforce deactivated / soft-deleted platform account revocation on every API call
    const isPrimaryFounder = String(decoded.email || '').trim().toLowerCase() === PRIMARY_FOUNDER_EMAIL;
    if (!isPrimaryFounder) {
      try {
        const platformUser = await fetchFirestoreDoc(`platform_users/${decoded.uid}`, token);
        req.platformUser = platformUser;
        if (platformUser && (platformUser.active === false || platformUser.deleted === true)) {
          res.status(403).json({
            code: 'ACCOUNT_DEACTIVATED',
            error: 'Akun Anda telah dinonaktifkan oleh administrator platform. Akses ditolak.',
          });
          return;
        }
      } catch {
        // First-time user before platform_users doc exists
      }
    }

    next();
  } catch (err) {
    res.status(401).json({ error: 'Invalid or expired Firebase ID token.' });
  }
}

// Decode Firestore REST Value into plain JS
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

function decodeFirestoreDoc(doc: { name?: string; fields?: Record<string, Record<string, unknown>> }) {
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

const FIRESTORE_DB_ID =
  firebaseConfig.firestoreDatabaseId || 'ai-studio-4e1801ac-6aec-48da-b474-c24a262cf390';
const FIRESTORE_BASE = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/${FIRESTORE_DB_ID}/documents`;

async function fetchFirestoreDoc(docPath: string, idToken: string): Promise<Record<string, unknown> | null> {
  const resp = await fetch(`${FIRESTORE_BASE}/${docPath}`, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (resp.status === 404) return null;
  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`Firestore GET ${docPath} failed (${resp.status}): ${text}`);
  }
  const json = (await resp.json()) as { name?: string; fields?: Record<string, Record<string, unknown>> };
  return decodeFirestoreDoc(json);
}

async function fetchFirestoreCollection(colPath: string, idToken: string, pageSize = 100): Promise<Record<string, unknown>[]> {
  const resp = await fetch(`${FIRESTORE_BASE}/${colPath}?pageSize=${pageSize}`, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (resp.status === 403 || resp.status === 404) return [];
  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`Firestore LIST ${colPath} failed (${resp.status}): ${text}`);
  }
  const json = (await resp.json()) as { documents?: Array<{ name?: string; fields?: Record<string, Record<string, unknown>> }> };
  return (json.documents ?? []).map(decodeFirestoreDoc);
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'farmo-hub-api',
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
      backupEncryptionConfigured: true,
      timestamp: new Date().toISOString(),
    });
  });

  app.use(
    '/api/backup',
    createBackupRouter({
      projectId: firebaseConfig.projectId,
      firestoreBase: FIRESTORE_BASE,
      validIdRegex: VALID_ID_REGEX,
      requireAuth,
    })
  );

  app.use(
    '/api/accounting',
    createAccountingRouter({
      projectId: firebaseConfig.projectId,
      firestoreBase: FIRESTORE_BASE,
      validIdRegex: VALID_ID_REGEX,
      requireAuth,
    })
  );

  app.use(
    '/api/master-data',
    createMasterDataRouter({
      projectId: firebaseConfig.projectId,
      firestoreBase: FIRESTORE_BASE,
      validIdRegex: VALID_ID_REGEX,
      requireAuth,
    })
  );

  app.use(
    '/api/crud',
    createCrudRouter({
      projectId: firebaseConfig.projectId,
      firestoreBase: FIRESTORE_BASE,
      validIdRegex: VALID_ID_REGEX,
      requireAuth,
    })
  );

  app.use(
    '/api/governance',
    createGovernanceRouter({
      projectId: firebaseConfig.projectId,
      firestoreBase: FIRESTORE_BASE,
      validIdRegex: VALID_ID_REGEX,
      requireAuth,
    })
  );

  // FARMO AI: Permission-aware, tenant-isolated Gemini analysis endpoint
  app.post('/api/farmo-ai/analyze', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const uid = req.authUser!.uid;
    const idToken = req.idToken!;

    if (!checkRateLimit(uid, 20)) {
      res.status(429).json({ error: 'Terlalu banyak permintaan FARMO AI. Coba lagi dalam 1 menit.' });
      return;
    }

    if (!aiClient) {
      res.status(503).json({
        error: 'GEMINI_API_KEY belum dikonfigurasi di Settings > Secrets pada server.',
      });
      return;
    }

    const { tenantId, mode, prompt, resetSession } = req.body as {
      tenantId?: string;
      mode?: string;
      prompt?: string;
      resetSession?: boolean;
    };

    if (!tenantId || !VALID_ID_REGEX.test(tenantId)) {
      res.status(400).json({ error: 'Invalid or missing tenantId.' });
      return;
    }
    if (!prompt || typeof prompt !== 'string' || prompt.trim().length < 2 || prompt.length > 4000) {
      res.status(400).json({ error: 'Prompt must be between 2 and 4000 characters.' });
      return;
    }

    try {
      // 1. Verify active tenant membership using caller's own token (enforced by Firestore Rules)
      const membership = await fetchFirestoreDoc(`tenant_memberships/${tenantId}_${uid}`, idToken);
      if (!membership || membership.status !== 'active' || membership.tenantId !== tenantId) {
        res.status(403).json({ error: 'Akses ditolak: Anda bukan anggota aktif tenant ini.' });
        return;
      }

      const tenant = await fetchFirestoreDoc(`tenants/${tenantId}`, idToken);
      if (!tenant) {
        res.status(404).json({ error: 'Tenant tidak ditemukan.' });
        return;
      }
      if (!isTenantOperationalDoc(tenant)) {
        res.status(403).json({
          code: 'TENANT_INACTIVE',
          error: `Status tenant (${String(tenant.status || 'nonaktif')}) tidak mengizinkan akses AI.`,
        });
        return;
      }

      // Check subscription plan eligibility for FARMO AI
      const plan = await fetchFirestoreDoc(`subscription_plans/${String(tenant.planId)}`, idToken);
      const planCode = String(plan?.code ?? 'starter');
      if (planCode === 'starter' && tenantId !== 'tiramo_farm') {
        res.status(403).json({
          error: 'Fitur FARMO AI tersedia pada paket Enterprise (atau aktifkan melalui upgrade langganan).',
        });
        return;
      }

      const role = String(membership.role);
      let contextPayload: Record<string, unknown> = {
        tenantName: tenant.name,
        tenantId,
        callerRole: role,
        analysisMode: mode ?? 'chat',
        note: 'DATA AKTUAL TERVERIFIKASI DARI FIRESTORE TENANT AKTIF',
      };

      if (role === 'investor') {
        const investorId = String(membership.investorId || '');
        const ownInvestor = investorId
          ? await fetchFirestoreDoc(`tenants/${tenantId}/investors/${investorId}`, idToken)
          : null;
        const profitCycles = await fetchFirestoreCollection(`tenants/${tenantId}/profit_sharing`, idToken, 30);
        const approvedCycles = profitCycles.filter((c) => c.status === 'approved' || c.status === 'distributed');
        contextPayload = {
          ...contextPayload,
          scopeRestriction: 'INVESTOR_ONLY',
          investorProfile: ownInvestor,
          approvedProfitSharingCycles: approvedCycles,
        };
      } else {
        const [
          transactions,
          production,
          baglogs,
          climate,
          sales,
          inventory,
          assets,
          budgets,
          investors,
          profitSharing,
          payroll,
        ] = await Promise.all([
          fetchFirestoreCollection(`tenants/${tenantId}/transactions`, idToken, 100),
          fetchFirestoreCollection(`tenants/${tenantId}/production_records`, idToken, 100),
          fetchFirestoreCollection(`tenants/${tenantId}/baglog_batches`, idToken, 60),
          fetchFirestoreCollection(`tenants/${tenantId}/climate_records`, idToken, 60),
          fetchFirestoreCollection(`tenants/${tenantId}/sales`, idToken, 100),
          fetchFirestoreCollection(`tenants/${tenantId}/inventory_items`, idToken, 60),
          fetchFirestoreCollection(`tenants/${tenantId}/assets`, idToken, 40),
          fetchFirestoreCollection(`tenants/${tenantId}/opex_budgets`, idToken, 40),
          fetchFirestoreCollection(`tenants/${tenantId}/investors`, idToken, 30),
          fetchFirestoreCollection(`tenants/${tenantId}/profit_sharing`, idToken, 20),
          fetchFirestoreCollection(`tenants/${tenantId}/attendance_payroll`, idToken, 60),
        ]);

        const totalRevenue = sales
          .filter((s) => s.channel === 'tiramo_revenue' && s.paymentStatus !== 'returned')
          .reduce((acc, s) => acc + Number(s.total ?? 0), 0);
        const totalIncomeTx = transactions
          .filter((t) => t.type === 'income')
          .reduce((acc, t) => acc + Number(t.amount ?? 0), 0);
        const totalExpenseTx = transactions
          .filter((t) => t.type === 'expense')
          .reduce((acc, t) => acc + Number(t.amount ?? 0), 0);
        const totalHarvestKg = production.reduce((acc, p) => acc + Number(p.harvestKg ?? 0), 0);
        const totalPayroll = payroll.reduce((acc, p) => acc + Number(p.netPay ?? 0), 0);

        contextPayload = {
          ...contextPayload,
          summaryMetrics: {
            salesRevenueIdr: totalRevenue,
            incomeLedgerIdr: totalIncomeTx,
            expenseLedgerIdr: totalExpenseTx,
            payrollTotalIdr: totalPayroll,
            totalHarvestKg,
            activeBaglogBatches: baglogs.filter((b) => b.status === 'productive').length,
            inventoryItemsCount: inventory.length,
            lowStockItems: inventory
              .filter((i) => Number(i.currentStock ?? 0) <= Number(i.minStock ?? 0))
              .map((i) => ({ name: i.name, stock: i.currentStock, min: i.minStock })),
          },
          recentTransactions: transactions.slice(0, 35),
          recentProduction: production.slice(0, 35),
          baglogBatches: baglogs.slice(0, 25),
          recentClimate: climate.slice(0, 25),
          recentSales: sales.slice(0, 30),
          assets: assets.slice(0, 20),
          opexBudgets: budgets.slice(0, 20),
          investors: investors.slice(0, 20),
          profitSharing: profitSharing.slice(0, 10),
        };
      }

      const systemInstruction = `Anda adalah FARMO AI, asisten Business Intelligence & Smart Mushroom Farm Analyst di dalam platform FARMO HUB untuk tenant "${String(tenant.name)}".
ATURAN GUARDRAIL WAJIB:
1. Anda HANYA membaca data yang diberikan pada konteks JSON tenant aktif (${tenantId}). Anda tidak memiliki akses ke tenant lain.
2. Anda bersifat READ-ONLY: dilarang menyatakan telah mengubah transaksi, memposting jurnal, atau mengubah pembagian profit sharing. Jika menyarankan perbaikan, nyatakan sebagai rekomendasi yang membutuhkan persetujuan manajemen.
3. WAJIB membedakan secara eksplisit antara DATA AKTUAL (berdasarkan catatan database) dan ESTIMASI/PREDIKSI.
4. WAJIB menyebutkan sumber modul, periode data yang dianalisis, serta asumsi perhitungan (mis. Cost per KG, BEP, proyeksi panen).
5. Jika data pada konteks tidak mencukupi untuk menyimpulkan suatu metrik, katakan secara jujur bahwa data belum mencukupi dan jelaskan data apa yang perlu dicatat terlebih dahulu.
6. Jawab dalam bahasa Indonesia yang ringkas, terstruktur, profesional, berbasis angka nyata.`;

      const sessionKey = `${uid}:${tenantId}`;
      if (resetSession) {
        aiSessionMap.delete(sessionKey);
      }
      const prevId = aiSessionMap.get(sessionKey);

      const contextualPrompt = `Mode Analisis: ${mode ?? 'general'}
Konteks Data Tenant (JSON Terverifikasi):
${JSON.stringify(contextPayload)}

Pertanyaan / Permintaan Pengguna:
${prompt.trim()}`;

      let interaction;
      try {
        interaction = await aiClient.interactions.create({
          model: 'gemini-4-hydrogen',
          input: contextualPrompt,
          system_instruction: systemInstruction,
          ...(prevId ? { previous_interaction_id: prevId } : {}),
        });
      } catch (chainErr) {
        // Fallback if previous_interaction_id expired or invalid
        aiSessionMap.delete(sessionKey);
        interaction = await aiClient.interactions.create({
          model: 'gemini-4-hydrogen',
          input: contextualPrompt,
          system_instruction: systemInstruction,
        });
      }

      if (interaction.id) {
        aiSessionMap.set(sessionKey, interaction.id);
      }

      const answerText = interaction.output_text ?? 'Tidak ada respons teks dari FARMO AI.';
      res.json({
        answer: answerText,
        interactionId: interaction.id ?? null,
        tenantId,
        mode: mode ?? 'chat',
        estimatedTokens: Math.ceil((contextualPrompt.length + answerText.length) / 4),
        generatedAt: new Date().toISOString(),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: `Gagal memproses FARMO AI: ${message}` });
    }
  });

  // ESP32 / Smart Climate IoT Telemetry Validation & Threshold Endpoint
  app.post('/api/iot/climate-ingest', async (req: AuthenticatedRequest, res: Response) => {
    const deviceSecret = req.headers['x-iot-secret'];
    const configuredSecret = process.env.IOT_INGEST_SECRET;

    let authorized = false;
    if (
      configuredSecret &&
      typeof deviceSecret === 'string' &&
      deviceSecret.length === configuredSecret.length &&
      crypto.timingSafeEqual(Buffer.from(deviceSecret), Buffer.from(configuredSecret))
    ) {
      authorized = true;
    } else if (req.headers.authorization?.startsWith('Bearer ')) {
      try {
        await adminAuth.verifyIdToken(req.headers.authorization.slice('Bearer '.length));
        authorized = true;
      } catch {
        authorized = false;
      }
    }

    if (!authorized) {
      res.status(401).json({ error: 'Unauthorized IoT telemetry request.' });
      return;
    }

    const { tenantId, location, tempC, humidityRh } = req.body as {
      tenantId?: string;
      location?: string;
      tempC?: number;
      humidityRh?: number;
    };

    if (!tenantId || !VALID_ID_REGEX.test(tenantId) || typeof tempC !== 'number' || typeof humidityRh !== 'number') {
      res.status(400).json({ error: 'Invalid telemetry payload (tenantId, tempC, humidityRh required).' });
      return;
    }

    let status: 'optimal' | 'warning' | 'critical' = 'optimal';
    const alerts: string[] = [];

    if (tempC < 20 || tempC > 31) {
      status = 'critical';
      alerts.push(`Suhu kritis (${tempC}°C). Target ideal jamur tiram: 22–28°C.`);
    } else if (tempC < 22 || tempC > 28) {
      status = 'warning';
      alerts.push(`Suhu di luar rentang optimal (${tempC}°C).`);
    }

    if (humidityRh < 70 || humidityRh > 95) {
      status = 'critical';
      alerts.push(`Kelembapan kritis (${humidityRh}% RH). Target ideal: 80–90% RH.`);
    } else if (humidityRh < 80 || humidityRh > 90) {
      if (status !== 'critical') status = 'warning';
      alerts.push(`Kelembapan perlu penyesuaian misting (${humidityRh}% RH).`);
    }

    res.json({
      accepted: true,
      tenantId,
      location: location ?? 'Kumbung 1',
      tempC,
      humidityRh,
      status,
      alerts,
      evaluatedAt: new Date().toISOString(),
    });
  });

  // Indonesian Payment Gateway Webhook (Midtrans / Xendit HMAC Signature Verification)
  app.post('/api/billing/webhook', (req: Request, res: Response) => {
    const webhookSecret = process.env.PAYMENT_WEBHOOK_SECRET;
    if (!webhookSecret) {
      res.status(501).json({
        verified: false,
        error: 'PAYMENT_WEBHOOK_SECRET belum dikonfigurasi pada server.',
      });
      return;
    }

    const signatureHeader = String(req.headers['x-webhook-signature'] ?? '');
    const expectedSig = crypto
      .createHmac('sha256', webhookSecret)
      .update(JSON.stringify(req.body ?? {}))
      .digest('hex');

    if (
      !signatureHeader ||
      signatureHeader.length !== expectedSig.length ||
      !crypto.timingSafeEqual(Buffer.from(signatureHeader), Buffer.from(expectedSig))
    ) {
      res.status(403).json({ verified: false, error: 'Invalid payment webhook signature.' });
      return;
    }

    res.json({
      verified: true,
      invoiceNumber: req.body?.invoiceNumber ?? null,
      status: req.body?.status ?? 'pending',
      receivedAt: new Date().toISOString(),
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = 3000;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`FARMO HUB server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start FARMO HUB server:', err);
  process.exit(1);
});
