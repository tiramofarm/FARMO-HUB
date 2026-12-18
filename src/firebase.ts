import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import bundledConfig from '../firebase-applet-config.json';

function readEnv(key: string): string {
  try {
    const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
    return String(env?.[key] || '').trim();
  } catch {
    return '';
  }
}

const firebaseConfig = {
  apiKey: readEnv('VITE_FIREBASE_API_KEY') || bundledConfig.apiKey,
  authDomain: readEnv('VITE_FIREBASE_AUTH_DOMAIN') || bundledConfig.authDomain,
  projectId: readEnv('VITE_FIREBASE_PROJECT_ID') || bundledConfig.projectId,
  storageBucket: readEnv('VITE_FIREBASE_STORAGE_BUCKET') || bundledConfig.storageBucket,
  messagingSenderId: readEnv('VITE_FIREBASE_MESSAGING_SENDER_ID') || bundledConfig.messagingSenderId,
  appId: readEnv('VITE_FIREBASE_APP_ID') || bundledConfig.appId,
};

const rawBundled = bundledConfig as Record<string, string | undefined>;
const firestoreDatabaseId =
  readEnv('VITE_FIREBASE_DATABASE_ID') ||
  readEnv('VITE_FIRESTORE_DATABASE_ID') ||
  rawBundled.firestoreDatabaseId ||
  '(default)';

export const FIREBASE_PROJECT_ID = firebaseConfig.projectId;
export const FIRESTORE_DATABASE_ID = firestoreDatabaseId;

export const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firestoreDatabaseId);
export const auth = getAuth(app);

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

// Ephemeral in-memory Google Drive OAuth token (never stored in Firestore or localStorage)
let driveAccessToken: string | null = null;
let driveTokenExpiresAt: number | null = null;
let driveGoogleEmail: string | null = null;

export interface DriveTokenInfo {
  connected: boolean;
  expired: boolean;
  googleEmail: string | null;
  expiresAt: number | null;
}

export function getDriveTokenInfo(): DriveTokenInfo {
  if (!driveAccessToken) {
    return {
      connected: false,
      expired: false,
      googleEmail: driveGoogleEmail,
      expiresAt: driveTokenExpiresAt,
    };
  }
  const expired = driveTokenExpiresAt !== null && Date.now() >= driveTokenExpiresAt;
  return {
    connected: !expired,
    expired,
    googleEmail: driveGoogleEmail,
    expiresAt: driveTokenExpiresAt,
  };
}

export function getDriveAccessToken(): string | null {
  const info = getDriveTokenInfo();
  return info.connected ? driveAccessToken : null;
}

export async function connectGoogleDrive(): Promise<{
  accessToken: string;
  googleEmail: string;
  expiresAt: number;
}> {
  const driveProvider = new GoogleAuthProvider();
  driveProvider.addScope('https://www.googleapis.com/auth/drive.file');
  driveProvider.setCustomParameters({ prompt: 'consent select_account' });

  const result = await signInWithPopup(auth, driveProvider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  const accessToken = credential?.accessToken || '';
  if (!accessToken) {
    throw new Error('Token akses Google Drive tidak diterima. Pastikan Anda menyetujui izin Google Drive.');
  }
  const expiresAt = Date.now() + 50 * 60 * 1000;
  const googleEmail = (result.user.email || '').toLowerCase();
  driveAccessToken = accessToken;
  driveTokenExpiresAt = expiresAt;
  driveGoogleEmail = googleEmail || null;
  return { accessToken, googleEmail, expiresAt };
}

export async function disconnectGoogleDriveSession(): Promise<void> {
  const tokenToRevoke = driveAccessToken;
  driveAccessToken = null;
  driveTokenExpiresAt = null;
  driveGoogleEmail = null;
  if (tokenToRevoke && typeof fetch === 'function') {
    try {
      await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(tokenToRevoke)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      });
    } catch {
      // Best-effort revocation; local memory token is already cleared
    }
  }
}

export async function signInWithGoogle() {
  return signInWithPopup(auth, googleProvider);
}

export async function logOut() {
  driveAccessToken = null;
  driveTokenExpiresAt = null;
  driveGoogleEmail = null;
  return signOut(auth);
}

export interface FirebaseAuthErrorDetails {
  code: string;
  isUnauthorizedDomain: boolean;
  userMessage: string;
}

export function getFirebaseAuthErrorDetails(err: unknown): FirebaseAuthErrorDetails {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code ?? '')
      : '';
  const rawMessage = err instanceof Error ? err.message : String(err ?? '');
  const hostname = typeof window !== 'undefined' ? window.location.hostname : '';

  if (code === 'auth/unauthorized-domain' || rawMessage.includes('auth/unauthorized-domain')) {
    return {
      code: 'auth/unauthorized-domain',
      isUnauthorizedDomain: true,
      userMessage: `Domain "${hostname || 'deployment ini'}" belum terdaftar di Firebase Authentication → Authorized domains (Project: ${FIREBASE_PROJECT_ID}).`,
    };
  }
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return {
      code,
      isUnauthorizedDomain: false,
      userMessage: 'Jendela login Google ditutup sebelum selesai. Silakan klik tombol masuk kembali.',
    };
  }
  if (code === 'auth/popup-blocked') {
    return {
      code,
      isUnauthorizedDomain: false,
      userMessage: 'Browser memblokir popup login Google. Izinkan popup untuk situs ini lalu coba lagi.',
    };
  }
  if (code === 'auth/network-request-failed') {
    return {
      code,
      isUnauthorizedDomain: false,
      userMessage: 'Koneksi jaringan ke server autentikasi Google terputus. Periksa internet Anda dan coba lagi.',
    };
  }
  return {
    code,
    isUnauthorizedDomain: false,
    userMessage: rawMessage || 'Gagal masuk menggunakan akun Google.',
  };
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
    userId: string | undefined;
    email: string | null | undefined;
    emailVerified: boolean | undefined;
    isAnonymous: boolean | undefined;
    tenantId: string | null | undefined;
    providerInfo: {
      providerId: string;
      displayName: string | null;
      email: string | null;
      photoUrl: string | null;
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
        auth.currentUser?.providerData.map((provider) => ({
          providerId: provider.providerId,
          displayName: provider.displayName,
          email: provider.email,
          photoUrl: provider.photoURL,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testFirestoreConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
      return false;
    }
    return true;
  }
}
