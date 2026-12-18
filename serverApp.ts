import express, { Request, Response, NextFunction, Express } from 'express';
import crypto from 'crypto';
import dotenv from 'dotenv';
import { initializeApp, getApps, getApp } from 'firebase-admin/app';
import { getAuth, DecodedIdToken } from 'firebase-admin/auth';
import { GoogleGenAI } from '@google/genai';
import { createBackupRouter } from './serverBackup.js';
import { createAccountingRouter } from './serverAccounting.js';
import { createMasterDataRouter } from './serverMasterData.js';
import { createCrudRouter } from './serverCrud.js';
import { createGovernanceRouter, PRIMARY_FOUNDER_EMAIL } from './serverGovernance.js';
import {
  fetchFirestoreCollection,
  fetchFirestoreDoc,
  isTenantOperationalDoc,
} from './serverFirestoreRest.js';
import {
  getAllowedCorsOrigins,
  getRuntimeEnvironmentName,
  getServerFirebaseConfig,
} from './serverConfig.js';
import {
  attachRequestId,
  getRequestId,
  logServerError,
  sendErrorResponse,
} from './serverErrorHandler.js';

dotenv.config();

export const VALID_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

export interface AuthenticatedRequest extends Request {
  requestId?: string;
  authUser?: DecodedIdToken;
  idToken?: string;
  platformUser?: Record<string, unknown> | null;
}

export interface ApiAppOverrides {
  verifyIdToken?: (token: string) => Promise<DecodedIdToken>;
  projectId?: string;
  firestoreDatabaseId?: string;
  firestoreBase?: string;
  serverlessOnly?: boolean;
}

function getDefaultTokenVerifier(projectId: string): (token: string) => Promise<DecodedIdToken> {
  const adminApp = getApps().length ? getApp() : initializeApp({ projectId });
  const adminAuth = getAuth(adminApp);
  return (token: string) => adminAuth.verifyIdToken(token);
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

function isOriginAllowed(req: Request, origin: string, extraAllowed: Set<string>): boolean {
  const normalized = origin.trim().replace(/\/+$/, '');
  if (!normalized) return false;
  if (extraAllowed.has(normalized)) return true;

  const forwardedHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  const forwardedProto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  if (forwardedHost) {
    if (normalized === `${forwardedProto}://${forwardedHost}`) return true;
    if (normalized === `https://${forwardedHost}`) return true;
    if (normalized === `http://${forwardedHost}`) return true;
  }
  return false;
}

export function createApiApp(overrides: ApiAppOverrides = {}): Express {
  const fbCfg = getServerFirebaseConfig();
  const projectId = overrides.projectId || fbCfg.projectId;
  const firestoreDatabaseId = overrides.firestoreDatabaseId || fbCfg.firestoreDatabaseId;
  const firestoreBase =
    overrides.firestoreBase ||
    `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${firestoreDatabaseId}/documents`;

  const verifyIdToken = overrides.verifyIdToken || getDefaultTokenVerifier(projectId);
  const allowedCorsOrigins = getAllowedCorsOrigins();

  const aiClient = process.env.GEMINI_API_KEY
    ? new GoogleGenAI({
        apiKey: process.env.GEMINI_API_KEY,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      })
    : null;

  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  // Attach correlation request ID to every request/response
  app.use(attachRequestId);

  // Strict CORS (same-origin + explicitly allowed origins, never wildcard '*' for authenticated APIs)
  app.use((req: Request, res: Response, next: NextFunction) => {
    const origin = req.headers.origin;
    if (typeof origin === 'string' && isOriginAllowed(req, origin, allowedCorsOrigins)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Authorization, Content-Type, X-Request-Id, X-Idempotency-Key, X-Google-Drive-Token, X-Iot-Secret, X-Webhook-Signature',
      );
      res.setHeader(
        'Access-Control-Expose-Headers',
        'X-Request-Id, X-Farmo-Backup-Id, X-Farmo-Checksum, X-Farmo-Record-Count, X-Farmo-Tenant-Count'
      );
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  // Serverless-safe JSON body parser (handles both raw Node streams and pre-parsed serverless bodies)
  const jsonParser = express.json({ limit: '5mb' });
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body) && req.readableEnded) {
      next();
      return;
    }
    jsonParser(req, res, next);
  });

  async function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> {
    const requestId = getRequestId(req);
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      logServerError({
        level: 'warn',
        module: 'auth',
        operation: `${req.method} ${req.path}`,
        userId: null,
        tenantId: typeof req.body?.tenantId === 'string' ? req.body.tenantId : null,
        requestId,
        httpStatus: 401,
        errorCode: 'AUTH_MISSING',
        message: 'Missing or invalid Authorization Bearer header.',
      });
      res.status(401).json({
        code: 'AUTH_MISSING',
        httpStatus: 401,
        requestId,
        error: 'Sesi autentikasi tidak ditemukan. Silakan masuk kembali dengan akun Google Anda.',
      });
      return;
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      res.status(401).json({
        code: 'AUTH_MISSING',
        httpStatus: 401,
        requestId,
        error: 'Token autentikasi kosong. Silakan login kembali.',
      });
      return;
    }

    try {
      const decoded = await verifyIdToken(token);
      if (!decoded.email_verified) {
        logServerError({
          level: 'warn',
          module: 'auth',
          operation: `${req.method} ${req.path}`,
          userId: decoded.uid || null,
          tenantId: typeof req.body?.tenantId === 'string' ? req.body.tenantId : null,
          requestId,
          httpStatus: 403,
          errorCode: 'EMAIL_NOT_VERIFIED',
          message: 'Email address is not verified.',
        });
        res.status(403).json({
          code: 'EMAIL_NOT_VERIFIED',
          httpStatus: 403,
          requestId,
          error: 'Email akun Google Anda belum terverifikasi.',
        });
        return;
      }

      req.authUser = decoded;
      req.idToken = token;

      // Immediately enforce deactivated / soft-deleted platform account revocation on every API call
      const isPrimaryFounder = String(decoded.email || '').trim().toLowerCase() === PRIMARY_FOUNDER_EMAIL;
      if (!isPrimaryFounder) {
        try {
          const platformUser = await fetchFirestoreDoc(firestoreBase, `platform_users/${decoded.uid}`, token);
          req.platformUser = platformUser;
          if (platformUser && (platformUser.active === false || platformUser.deleted === true)) {
            logServerError({
              level: 'warn',
              module: 'auth',
              operation: `${req.method} ${req.path}`,
              userId: decoded.uid,
              tenantId: typeof req.body?.tenantId === 'string' ? req.body.tenantId : null,
              requestId,
              httpStatus: 403,
              errorCode: 'ACCOUNT_DEACTIVATED',
              message: 'Blocked API request from deactivated or soft-deleted platform user.',
            });
            res.status(403).json({
              code: 'ACCOUNT_DEACTIVATED',
              httpStatus: 403,
              requestId,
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
      const rawCode =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code || '')
          : '';
      const isExpired = rawCode === 'auth/id-token-expired' || String(err).toLowerCase().includes('expired');
      const errorCode = isExpired ? 'AUTH_TOKEN_EXPIRED' : 'AUTH_INVALID_TOKEN';
      logServerError({
        level: 'warn',
        module: 'auth',
        operation: `${req.method} ${req.path}`,
        userId: null,
        tenantId: typeof req.body?.tenantId === 'string' ? req.body.tenantId : null,
        requestId,
        httpStatus: 401,
        errorCode,
        message: err instanceof Error ? err.message : 'Firebase ID token verification failed.',
      });
      res.status(401).json({
        code: errorCode,
        httpStatus: 401,
        requestId,
        error: isExpired
          ? 'Token sesi Anda telah kedaluwarsa. Sistem akan menyegarkan sesi atau silakan login kembali.'
          : 'Token autentikasi Firebase tidak valid. Pastikan Anda login pada project yang benar.',
      });
    }
  }

  // Root /api probe endpoint (confirms serverless entry point is live)
  app.get('/api', (req: AuthenticatedRequest, res: Response) => {
    res.json({
      status: 'ok',
      service: 'farmo-hub-api',
      runtime: getRuntimeEnvironmentName(),
      healthEndpoint: '/api/health',
      requestId: getRequestId(req),
      timestamp: new Date().toISOString(),
    });
  });

  // Health endpoint (non-sensitive operational diagnostics for AI Studio, Vercel Preview, and Vercel Production)
  app.get('/api/health', (req: AuthenticatedRequest, res: Response) => {
    res.json({
      status: 'ok',
      service: 'farmo-hub-api',
      runtime: getRuntimeEnvironmentName(),
      firebaseProjectConfigured: Boolean(projectId),
      firebaseDatabaseConfigured: Boolean(firestoreDatabaseId),
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
      backupEncryptionConfigured: true,
      requestId: getRequestId(req),
      timestamp: new Date().toISOString(),
    });
  });

  const routerDeps = {
    projectId,
    firestoreBase,
    validIdRegex: VALID_ID_REGEX,
    requireAuth,
  };

  app.use('/api/backup', createBackupRouter(routerDeps));
  app.use('/api/accounting', createAccountingRouter(routerDeps));
  app.use('/api/master-data', createMasterDataRouter(routerDeps));
  app.use('/api/crud', createCrudRouter(routerDeps));
  app.use('/api/governance', createGovernanceRouter(routerDeps));

  // FARMO AI: Permission-aware, tenant-isolated Gemini analysis endpoint
  app.post('/api/farmo-ai/analyze', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const uid = req.authUser!.uid;
    const idToken = req.idToken!;
    const requestId = getRequestId(req);

    if (!checkRateLimit(uid, 20)) {
      res.status(429).json({
        code: 'RATE_LIMITED',
        httpStatus: 429,
        requestId,
        error: 'Terlalu banyak permintaan FARMO AI. Coba lagi dalam 1 menit.',
      });
      return;
    }

    if (!aiClient) {
      res.status(503).json({
        code: 'CONFIGURATION_ERROR',
        httpStatus: 503,
        requestId,
        error: 'GEMINI_API_KEY belum dikonfigurasi pada environment variables server.',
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
      res.status(400).json({ code: 'VALIDATION_ERROR', httpStatus: 400, requestId, error: 'Invalid or missing tenantId.' });
      return;
    }
    if (!prompt || typeof prompt !== 'string' || prompt.trim().length < 2 || prompt.length > 4000) {
      res.status(400).json({
        code: 'VALIDATION_ERROR',
        httpStatus: 400,
        requestId,
        error: 'Prompt must be between 2 and 4000 characters.',
      });
      return;
    }

    try {
      const membership = await fetchFirestoreDoc(firestoreBase, `tenant_memberships/${tenantId}_${uid}`, idToken);
      if (!membership || membership.status !== 'active' || membership.tenantId !== tenantId) {
        res.status(403).json({
          code: 'PERMISSION_DENIED',
          httpStatus: 403,
          requestId,
          error: 'Akses ditolak: Anda bukan anggota aktif tenant ini.',
        });
        return;
      }

      const tenant = await fetchFirestoreDoc(firestoreBase, `tenants/${tenantId}`, idToken);
      if (!tenant) {
        res.status(404).json({ code: 'NOT_FOUND', httpStatus: 404, requestId, error: 'Tenant tidak ditemukan.' });
        return;
      }
      if (!isTenantOperationalDoc(tenant)) {
        res.status(403).json({
          code: 'TENANT_INACTIVE',
          httpStatus: 403,
          requestId,
          error: `Status tenant (${String(tenant.status || 'nonaktif')}) tidak mengizinkan akses AI.`,
        });
        return;
      }

      const plan = await fetchFirestoreDoc(firestoreBase, `subscription_plans/${String(tenant.planId)}`, idToken);
      const planCode = String(plan?.code ?? 'starter');
      if (planCode === 'starter' && tenantId !== 'tiramo_farm') {
        res.status(403).json({
          code: 'PERMISSION_DENIED',
          httpStatus: 403,
          requestId,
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
          ? await fetchFirestoreDoc(firestoreBase, `tenants/${tenantId}/investors/${investorId}`, idToken)
          : null;
        const profitCycles = await fetchFirestoreCollection(firestoreBase, `tenants/${tenantId}/profit_sharing`, idToken, 30);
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
          fetchFirestoreCollection(firestoreBase, `tenants/${tenantId}/transactions`, idToken, 100),
          fetchFirestoreCollection(firestoreBase, `tenants/${tenantId}/production_records`, idToken, 100),
          fetchFirestoreCollection(firestoreBase, `tenants/${tenantId}/baglog_batches`, idToken, 60),
          fetchFirestoreCollection(firestoreBase, `tenants/${tenantId}/climate_records`, idToken, 60),
          fetchFirestoreCollection(firestoreBase, `tenants/${tenantId}/sales`, idToken, 100),
          fetchFirestoreCollection(firestoreBase, `tenants/${tenantId}/inventory_items`, idToken, 60),
          fetchFirestoreCollection(firestoreBase, `tenants/${tenantId}/assets`, idToken, 40),
          fetchFirestoreCollection(firestoreBase, `tenants/${tenantId}/opex_budgets`, idToken, 40),
          fetchFirestoreCollection(firestoreBase, `tenants/${tenantId}/investors`, idToken, 30),
          fetchFirestoreCollection(firestoreBase, `tenants/${tenantId}/profit_sharing`, idToken, 20),
          fetchFirestoreCollection(firestoreBase, `tenants/${tenantId}/attendance_payroll`, idToken, 60),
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
      } catch {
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
        requestId,
      });
    } catch (err) {
      sendErrorResponse(req, res, {
        module: 'farmo_ai',
        operation: 'analyze',
        tenantId,
        err,
        fallbackMessage: 'Gagal memproses analisis FARMO AI.',
      });
    }
  });

  // ESP32 / Smart Climate IoT Telemetry Validation & Threshold Endpoint
  app.post('/api/iot/climate-ingest', async (req: AuthenticatedRequest, res: Response) => {
    const requestId = getRequestId(req);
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
        await verifyIdToken(req.headers.authorization.slice('Bearer '.length));
        authorized = true;
      } catch {
        authorized = false;
      }
    }

    if (!authorized) {
      res.status(401).json({ code: 'AUTH_INVALID_TOKEN', httpStatus: 401, requestId, error: 'Unauthorized IoT telemetry request.' });
      return;
    }

    const { tenantId, location, tempC, humidityRh } = req.body as {
      tenantId?: string;
      location?: string;
      tempC?: number;
      humidityRh?: number;
    };

    if (!tenantId || !VALID_ID_REGEX.test(tenantId) || typeof tempC !== 'number' || typeof humidityRh !== 'number') {
      res.status(400).json({
        code: 'VALIDATION_ERROR',
        httpStatus: 400,
        requestId,
        error: 'Invalid telemetry payload (tenantId, tempC, humidityRh required).',
      });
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
      requestId,
    });
  });

  // Indonesian Payment Gateway Webhook (Midtrans / Xendit HMAC Signature Verification)
  app.post('/api/billing/webhook', (req: AuthenticatedRequest, res: Response) => {
    const requestId = getRequestId(req);
    const webhookSecret = process.env.PAYMENT_WEBHOOK_SECRET;
    if (!webhookSecret) {
      res.status(501).json({
        verified: false,
        code: 'CONFIGURATION_ERROR',
        httpStatus: 501,
        requestId,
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
      res.status(403).json({
        verified: false,
        code: 'PERMISSION_DENIED',
        httpStatus: 403,
        requestId,
        error: 'Invalid payment webhook signature.',
      });
      return;
    }

    res.json({
      verified: true,
      invoiceNumber: req.body?.invoiceNumber ?? null,
      status: req.body?.status ?? 'pending',
      receivedAt: new Date().toISOString(),
      requestId,
    });
  });

  // Explicit JSON 404 for unknown /api/* endpoints (never fall through to HTML)
  app.use('/api', (req: AuthenticatedRequest, res: Response) => {
    const requestId = getRequestId(req);
    res.status(404).json({
      code: 'NOT_FOUND',
      httpStatus: 404,
      requestId,
      error: `Endpoint API tidak ditemukan: ${req.method} ${req.originalUrl}`,
    });
  });

  // In Vercel serverless mode, never fall through to Express's default HTML 404 page
  if (overrides.serverlessOnly) {
    app.use((req: AuthenticatedRequest, res: Response) => {
      const requestId = getRequestId(req);
      res.status(404).json({
        code: 'NOT_FOUND',
        httpStatus: 404,
        requestId,
        error: `Endpoint API tidak ditemukan: ${req.method} ${req.originalUrl}`,
      });
    });
  }

  // Global Express JSON error handler (catches malformed JSON, payload-too-large, unexpected throws)
  app.use((err: unknown, req: AuthenticatedRequest, res: Response, _next: NextFunction) => {
    const requestId = getRequestId(req);
    const errObj = err as { type?: string; status?: number; message?: string };
    if (errObj?.type === 'entity.parse.failed' || errObj?.status === 400) {
      res.status(400).json({
        code: 'VALIDATION_ERROR',
        httpStatus: 400,
        requestId,
        error: 'Format JSON permintaan tidak valid.',
      });
      return;
    }
    if (errObj?.type === 'entity.too.large' || errObj?.status === 413) {
      res.status(413).json({
        code: 'VALIDATION_ERROR',
        httpStatus: 413,
        requestId,
        error: 'Ukuran data permintaan melebihi batas maksimal 5 MB.',
      });
      return;
    }
    sendErrorResponse(req, res, {
      module: 'express',
      operation: `${req.method} ${req.originalUrl}`,
      tenantId: typeof req.body?.tenantId === 'string' ? req.body.tenantId : null,
      err,
      fallbackMessage: 'Terjadi kesalahan internal pada server API.',
    });
  });

  return app;
}
