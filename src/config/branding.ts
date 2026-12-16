export const FARMO_BRAND = {
  name: 'FARMO HUB',
  subtitle: 'Integrated Mushroom Management System',
  tagline: 'Manage Smarter. Grow Better.',
  description:
    'Smart Farm Management, Business Intelligence & Commercial SaaS Platform untuk usaha budidaya jamur.',
  assets: {
    masterLogo: '/assets/branding/farmo-logo-master.png',
    originalUpload: '/assets/aistudio/FARMO_HUB_Mushroom_Agri-Tech_Logo._3e7af6d6.png',
    fullLogo: '/assets/branding/farmo-logo-full.png',
    symbolIcon: '/assets/branding/farmo-symbol.png',
    favicon32: '/favicon-32x32.png',
    favicon16: '/favicon-16x16.png',
    appleTouchIcon: '/apple-touch-icon.png',
    pwa192: '/pwa-192x192.png',
    pwa512: '/pwa-512x512.png',
    pwaMaskable512: '/pwa-maskable-512x512.png',
  },
  palette: {
    dominantSage: '#6D9773', // 60% visual theme weight
    structuralDeepGreen: '#0C3B2E', // 30% structural contrast
    accentGold: '#BB8A52', // 10% accent highlight
    canvasLight: '#F6F8F6',
    canvasDark: '#081510',
  },
} as const;

export function isSafeLogoSrc(src?: string | null): src is string {
  if (!src || typeof src !== 'string') return false;
  const trimmed = src.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('data:image/png;base64,') || trimmed.startsWith('data:image/jpeg;base64,') || trimmed.startsWith('data:image/webp;base64,')) {
    return trimmed.length <= 350_000;
  }
  return trimmed.startsWith('https://') || trimmed.startsWith('/');
}
