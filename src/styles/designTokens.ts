/**
 * FARMO HUB macOS-inspired Global Design Tokens
 * Palette follows 60/30/10 hierarchy:
 * - 60% Primary Sage / Neutral Light Surfaces (#6D9773 + crisp canvas)
 * - 30% Deep Forest Secondary (#0C3B2E)
 * - 10% Warm Amber Accent (#BB8A52)
 */
export const FARMO_COLORS = {
  primarySage: '#6D9773',
  primaryForest: '#0C3B2E',
  accentAmber: '#BB8A52',
  surfaceLight: 'rgba(255, 255, 255, 0.92)',
  surfaceDark: 'rgba(13, 30, 23, 0.94)',
  hairlineLight: '#E2E8E3',
  hairlineDark: '#1B3529',
} as const;

export const MACOS_RADIUS = {
  modal: 'rounded-3xl',
  card: 'rounded-2xl',
  dropdown: 'rounded-2xl',
  optionHover: 'rounded-xl',
  pill: 'rounded-full',
} as const;

export const MACOS_GLASS = {
  modalSurface:
    'bg-white/95 dark:bg-[#0D1E17]/96 backdrop-blur-xl border border-black/5 dark:border-[#1B3529] shadow-[0_24px_56px_-16px_rgba(12,59,46,0.22)]',
  floatingPanel:
    'bg-white/95 dark:bg-[#0D1E17]/96 backdrop-blur-xl border border-black/8 dark:border-[#1F3D2F] shadow-[0_20px_40px_-15px_rgba(0,0,0,0.12)]',
  kpiCard:
    'bg-white/95 dark:bg-[#0D1E17]/95 backdrop-blur-md border border-[#E2E8E3] dark:border-[#1B3529] shadow-[0_2px_10px_-4px_rgba(12,59,46,0.06)]',
  kpiCardInteractive:
    'hover:border-[#6D9773] dark:hover:border-[#6D9773] hover:shadow-[0_14px_30px_-14px_rgba(12,59,46,0.18)] transition-all duration-150',
  backdrop: 'bg-black/45 dark:bg-black/65 backdrop-blur-md',
} as const;
