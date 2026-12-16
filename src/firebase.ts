import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  inMemoryPersistence,
  onAuthStateChanged,
  setPersistence,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import { getFirestore, doc, getDocFromServer } from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
const driveOAuthApp =
  getApps().find((a) => a.name === 'farmo_drive_oauth') ??
  initializeApp(firebaseConfig, 'farmo_drive_oauth');

// Pass firestoreDatabaseId explicitly to connect to the provisioned Enterprise Firestore instance
const firestoreDatabaseId =
  (firebaseConfig as { firestoreDatabaseId?: string }).firestoreDatabaseId ||
  'ai-studio-4e1801ac-6aec-48da-b474-c24a262cf390';
export const db = getFirestore(app, firestoreDatabaseId);
export const auth = getAuth(app);
const driveAuth = getAuth(driveOAuthApp);
export const googleProvider = new GoogleAuthProvider();

export const DRIVE_SCOPES = ['https://www.googleapis.com/auth/drive.file'] as const;

// Strictly in-memory OAuth access token cache for Google Drive (never written to localStorage/sessionStorage/Firestore)
let cachedDriveAccessToken: string | null = null;
let cachedDriveTokenEmail: string | null = null;
let cachedDriveTokenExpiresAt = 0;

if (typeof window !== 'undefined') {
  void setPersistence(driveAuth, inMemoryPersistence).catch(() => undefined);
  onAuthStateChanged(auth, (user) => {
    if (!user) {
      cachedDriveAccessToken = null;
      cachedDriveTokenEmail = null;
      cachedDriveTokenExpiresAt = 0;
      void signOut(driveAuth).catch(() => undefined);
    }
  });
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration: client is offline.');
      return false;
    }
    return true;
  }
}

export const FIREBASE_PROJECT_ID = firebaseConfig.projectId;

export function getFirebaseAuthErrorDetails(err: unknown): {
  code: string;
  userMessage: string;
  isUnauthorizedDomain: boolean;
} {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';
  const rawMessage = err instanceof Error ? err.message : String(err || '');
  const isUnauthorizedDomain =
    code === 'auth/unauthorized-domain' || rawMessage.includes('auth/unauthorized-domain');

  if (isUnauthorizedDomain) {
    const host = typeof window !== 'undefined' ? window.location.hostname : 'domain-ini';
    return {
      code: 'auth/unauthorized-domain',
      isUnauthorizedDomain: true,
      userMessage: `Domain "${host}" belum didaftarkan di Authorized Domains pada Firebase Authentication (Project: ${FIREBASE_PROJECT_ID}).`,
    };
  }
  if (code === 'auth/popup-blocked') {
    return {
      code,
      isUnauthorizedDomain: false,
      userMessage: 'Pop-up login diblokir oleh browser. Izinkan pop-up untuk situs ini lalu coba lagi.',
    };
  }
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return {
      code,
      isUnauthorizedDomain: false,
      userMessage: 'Jendela login Google ditutup sebelum selesai.',
    };
  }
  if (code === 'auth/network-request-failed') {
    return {
      code,
      isUnauthorizedDomain: false,
      userMessage: 'Koneksi jaringan terputus saat menghubungi layanan login Google.',
    };
  }
  return {
    code: code || 'auth/unknown',
    isUnauthorizedDomain: false,
    userMessage: rawMessage || 'Gagal masuk dengan Google.',
  };
}

export async function signInWithGoogle() {
  googleProvider.setCustomParameters({ prompt: 'select_account' });
  return signInWithPopup(auth, googleProvider);
}

export async function connectGoogleDrive(): Promise<{
  accessToken: string;
  googleEmail: string;
  expiresAt: number;
}> {
  await setPersistence(driveAuth, inMemoryPersistence);
  const driveProvider = new GoogleAuthProvider();
  for (const scope of DRIVE_SCOPES) {
    driveProvider.addScope(scope);
  }
  driveProvider.setCustomParameters({ prompt: 'consent select_account' });
  const result = await signInWithPopup(driveAuth, driveProvider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  if (!credential?.accessToken) {
    throw new Error('Token akses Google Drive tidak diterima dari proses otorisasi.');
  }
  const googleEmail = result.user.email || auth.currentUser?.email || '';
  const expiresAt = Date.now() + 55 * 60 * 1000;
  cachedDriveAccessToken = credential.accessToken;
  cachedDriveTokenEmail = googleEmail;
  cachedDriveTokenExpiresAt = expiresAt;
  return {
    accessToken: cachedDriveAccessToken,
    googleEmail,
    expiresAt,
  };
}

export function getDriveAccessToken(): string | null {
  if (!cachedDriveAccessToken) return null;
  if (Date.now() >= cachedDriveTokenExpiresAt) {
    return null;
  }
  return cachedDriveAccessToken;
}

export function getDriveTokenInfo(): {
  connected: boolean;
  expired: boolean;
  googleEmail: string | null;
  expiresAt: number;
} {
  const hasToken = Boolean(cachedDriveAccessToken);
  const expired = hasToken && Date.now() >= cachedDriveTokenExpiresAt;
  return {
    connected: hasToken && !expired,
    expired,
    googleEmail: cachedDriveTokenEmail,
    expiresAt: cachedDriveTokenExpiresAt,
  };
}

export async function disconnectGoogleDriveSession(): Promise<void> {
  cachedDriveAccessToken = null;
  cachedDriveTokenEmail = null;
  cachedDriveTokenExpiresAt = 0;
  await signOut(driveAuth).catch(() => undefined);
}

export async function logOut() {
  await disconnectGoogleDriveSession();
  return signOut(auth);
}

if (typeof window !== 'undefined') {
  void testConnection();
}

