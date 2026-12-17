import { FieldValue, Timestamp } from 'firebase/firestore';

function isFirestoreSentinelOrSpecial(val: unknown): boolean {
  if (val === null || typeof val !== 'object') return false;
  if (val instanceof FieldValue || val instanceof Timestamp || val instanceof Date) {
    return true;
  }
  // Defensive check for Firestore FieldValue sentinels (serverTimestamp, increment, etc.)
  const record = val as Record<string, unknown>;
  if (typeof record._methodName === 'string') return true;
  if (typeof record.toDate === 'function' && typeof record.seconds === 'number') return true;
  return false;
}

function sanitizeValue(val: unknown): unknown {
  if (val === undefined) return undefined;
  if (val === null || typeof val === 'boolean' || typeof val === 'string') return val;
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : 0;
  }
  if (isFirestoreSentinelOrSpecial(val)) {
    return val;
  }
  if (Array.isArray(val)) {
    return val.map((item) => {
      const cleaned = sanitizeValue(item);
      return cleaned === undefined ? null : cleaned;
    });
  }
  if (typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v === undefined) continue;
      const cleaned = sanitizeValue(v);
      if (cleaned !== undefined) {
        out[k] = cleaned;
      }
    }
    return out;
  }
  return String(val);
}

/**
 * Recursively strips `undefined` fields and normalizes `NaN`/`Infinity` numbers to `0`
 * while preserving native Firestore sentinels (`serverTimestamp()`, `increment()`, `Timestamp`, `Date`).
 */
export function sanitizeFirestorePayload<T extends Record<string, unknown>>(payload: T): T {
  return sanitizeValue(payload) as T;
}

export function safeNumber(val: unknown, fallback = 0): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : fallback;
  if (typeof val === 'string' && val.trim() === '') return fallback;
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}
