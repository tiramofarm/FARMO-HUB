import { doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { isSafeLogoSrc } from '../config/branding';
import { logTenantAudit } from './bootstrapService';
import type { TenantRole } from '../types/farmo';

const BRANDING_DOC_ID = 'tenant_branding';

export async function fetchTenantLogoUrl(tenantId: string): Promise<string | null> {
  try {
    const snap = await getDoc(doc(db, 'tenants', tenantId, 'master_items', BRANDING_DOC_ID));
    if (!snap.exists()) return null;
    const data = snap.data() as { meta?: unknown; active?: unknown };
    if (data.active === false) return null;
    return typeof data.meta === 'string' && isSafeLogoSrc(data.meta) ? data.meta : null;
  } catch {
    return null;
  }
}

export async function resizeLogoImageFile(file: File): Promise<string> {
  const allowedTypes = ['image/png', 'image/jpeg', 'image/webp'];
  if (!allowedTypes.includes(file.type)) {
    throw new Error('Format logo harus PNG, JPG, atau WebP.');
  }
  if (file.size > 5 * 1024 * 1024) {
    throw new Error('Ukuran file sumber maksimal 5 MB.');
  }

  const bitmapUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Gagal membaca file gambar logo.'));
      el.src = bitmapUrl;
    });

    const maxDim = 320;
    const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Browser tidak mendukung pemrosesan gambar kanvas.');
    }
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    let dataUrl = canvas.toDataURL('image/png');
    if (dataUrl.length > 320_000) {
      dataUrl = canvas.toDataURL('image/webp', 0.88);
    }
    if (dataUrl.length > 320_000) {
      throw new Error('Hasil kompresi logo masih terlalu besar. Gunakan gambar beresolusi lebih kecil.');
    }
    return dataUrl;
  } finally {
    URL.revokeObjectURL(bitmapUrl);
  }
}

export async function saveTenantLogoUrl(params: {
  tenantId: string;
  tenantName: string;
  uid: string;
  userEmail: string;
  role: TenantRole;
  logoDataUrl: string | null;
}): Promise<void> {
  if (params.logoDataUrl !== null && !isSafeLogoSrc(params.logoDataUrl)) {
    throw new Error('Format URL atau gambar logo tidak valid.');
  }

  const ref = doc(db, 'tenants', params.tenantId, 'master_items', BRANDING_DOC_ID);
  const existing = await getDoc(ref);

  if (existing.exists()) {
    await updateDoc(ref, {
      meta: params.logoDataUrl ?? '',
      active: Boolean(params.logoDataUrl),
      name: params.tenantName,
      updatedAt: serverTimestamp(),
    });
  } else {
    await setDoc(ref, {
      tenantId: params.tenantId,
      itemType: 'category',
      code: 'TENANT_LOGO',
      name: params.tenantName,
      subType: 'tenant_logo',
      meta: params.logoDataUrl ?? '',
      active: Boolean(params.logoDataUrl),
      createdBy: params.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  await logTenantAudit({
    tenantId: params.tenantId,
    actorUid: params.uid,
    actorEmail: params.userEmail,
    role: params.role,
    module: 'Tenant Branding',
    action: params.logoDataUrl ? 'UPDATE_TENANT_LOGO' : 'CLEAR_TENANT_LOGO',
    beforeValue: existing.exists() ? 'Custom logo updated' : 'Default monogram',
    afterValue: params.logoDataUrl ? 'Custom tenant logo saved' : 'Reset to monogram',
    reason: 'Pengaturan identitas visual perusahaan tenant',
  });
}
