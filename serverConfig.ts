import fs from 'fs';
import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';

export interface ServerFirebaseConfig {
  projectId: string;
  firestoreDatabaseId: string;
  firestoreBase: string;
  authDomain?: string;
}

const DEFAULT_FIRESTORE_DATABASE_ID = 'ai-studio-4e1801ac-6aec-48da-b474-c24a262cf390';

interface RawFirebaseConfigFile {
  projectId?: string;
  firestoreDatabaseId?: string;
  authDomain?: string;
}

let cachedConfig: ServerFirebaseConfig | null = null;

function readFirebaseConfigFile(): RawFirebaseConfigFile {
  try {
    const req = createRequire(import.meta.url);
    const loaded = req('./firebase-applet-config.json') as RawFirebaseConfigFile;
    if (loaded && typeof loaded === 'object' && loaded.projectId) {
      return loaded;
    }
  } catch {
    // Fall back to explicit filesystem lookup below
  }

  const candidatePaths: string[] = [];

  try {
    const currentDir = path.dirname(fileURLToPath(import.meta.url));
    candidatePaths.push(path.resolve(currentDir, 'firebase-applet-config.json'));
    candidatePaths.push(path.resolve(currentDir, '..', 'firebase-applet-config.json'));
  } catch {
    // Fallback to process.cwd()
  }

  candidatePaths.push(path.resolve(process.cwd(), 'firebase-applet-config.json'));

  for (const candidate of candidatePaths) {
    try {
      if (fs.existsSync(candidate)) {
        const raw = fs.readFileSync(candidate, 'utf-8');
        return JSON.parse(raw) as RawFirebaseConfigFile;
      }
    } catch {
      // Try next candidate
    }
  }

  return {};
}

export function getServerFirebaseConfig(): ServerFirebaseConfig {
  if (cachedConfig) return cachedConfig;

  const fileCfg = readFirebaseConfigFile();
  const projectId = (
    process.env.FIREBASE_PROJECT_ID ||
    process.env.VITE_FIREBASE_PROJECT_ID ||
    fileCfg.projectId ||
    ''
  ).trim();

  if (!projectId) {
    throw new Error(
      'Konfigurasi Firebase projectId tidak ditemukan. Pastikan firebase-applet-config.json tersedia atau set FIREBASE_PROJECT_ID di environment variables.',
    );
  }

  const firestoreDatabaseId = (
    process.env.FIREBASE_DATABASE_ID ||
    process.env.VITE_FIREBASE_DATABASE_ID ||
    fileCfg.firestoreDatabaseId ||
    DEFAULT_FIRESTORE_DATABASE_ID
  ).trim();

  const firestoreBase = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${firestoreDatabaseId}/documents`;

  cachedConfig = {
    projectId,
    firestoreDatabaseId,
    firestoreBase,
    authDomain: fileCfg.authDomain,
  };

  return cachedConfig;
}

export function getRuntimeEnvironmentName(): 'vercel_production' | 'vercel_preview' | 'ai_studio_or_local' {
  if (process.env.VERCEL === '1') {
    return process.env.VERCEL_ENV === 'production' ? 'vercel_production' : 'vercel_preview';
  }
  return 'ai_studio_or_local';
}

export function getAllowedCorsOrigins(): Set<string> {
  const allowed = new Set<string>();
  const addOrigin = (raw?: string) => {
    if (!raw) return;
    const trimmed = raw.trim().replace(/\/+$/, '');
    if (!trimmed) return;
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
      allowed.add(trimmed);
    } else {
      allowed.add(`https://${trimmed}`);
    }
  };

  addOrigin(process.env.APP_URL);
  addOrigin(process.env.VERCEL_URL);
  addOrigin(process.env.VERCEL_PROJECT_PRODUCTION_URL);
  addOrigin(process.env.VERCEL_BRANCH_URL);

  const extra = process.env.ALLOWED_ORIGINS || '';
  for (const item of extra.split(',')) {
    addOrigin(item);
  }

  return allowed;
}
