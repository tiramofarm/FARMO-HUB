import type { Transition } from 'motion/react';

export type MotionPreference = 'full' | 'reduced' | 'minimal' | 'device';
export type EffectiveMotionMode = 'full' | 'reduced' | 'minimal';
export type HapticKind = 'tap' | 'success' | 'warning' | 'error' | 'selection';

export const MOTION_SPRINGS = {
  // Micro: snappy interactive controls, buttons, icons
  micro: {
    type: 'spring' as const,
    stiffness: 500,
    damping: 32,
    mass: 0.7,
  },
  // Short: dropdowns, popovers, notifications
  short: {
    type: 'spring' as const,
    stiffness: 420,
    damping: 30,
    mass: 0.8,
  },
  // Medium: modals, cards, drawers, matched geometry
  medium: {
    type: 'spring' as const,
    stiffness: 340,
    damping: 28,
    mass: 0.9,
  },
  // Long: page transitions, hero layers, morphing stages
  long: {
    type: 'spring' as const,
    stiffness: 260,
    damping: 26,
    mass: 1.0,
  },
  // Gentle continuous layout repositioning
  layout: {
    type: 'spring' as const,
    stiffness: 380,
    damping: 32,
    mass: 0.85,
  },
} satisfies Record<string, Transition>;

export const MOTION_EASING = {
  standard: [0.22, 1, 0.36, 1] as const,
  decelerate: [0.0, 0.0, 0.2, 1] as const,
  accelerate: [0.4, 0.0, 1, 1] as const,
};

export const MOTION_TIMING = {
  micro: { duration: 0.14, ease: MOTION_EASING.standard },
  short: { duration: 0.2, ease: MOTION_EASING.standard },
  medium: { duration: 0.28, ease: MOTION_EASING.standard },
  long: { duration: 0.38, ease: MOTION_EASING.standard },
  instant: { duration: 0.01 },
};

export function getTransitionForMode(
  mode: EffectiveMotionMode,
  tier: 'micro' | 'short' | 'medium' | 'long' = 'medium',
  preferSpring = true,
): Transition {
  if (mode === 'minimal') {
    return MOTION_TIMING.instant;
  }
  if (mode === 'reduced') {
    return {
      duration: tier === 'micro' ? 0.1 : tier === 'short' ? 0.14 : 0.18,
      ease: MOTION_EASING.standard,
    };
  }
  return preferSpring ? MOTION_SPRINGS[tier] : MOTION_TIMING[tier];
}

const HAPTIC_PATTERNS: Record<HapticKind, number | number[]> = {
  tap: 8,
  selection: 10,
  success: [12, 35, 18],
  warning: [16, 40, 16],
  error: [22, 30, 22, 30, 28],
};

/**
 * Triggers gentle hardware haptic feedback on supported mobile devices.
 * Respects user motion preference and fails silently when unsupported.
 */
export function triggerHaptic(kind: HapticKind = 'tap', mode: EffectiveMotionMode = 'full'): void {
  if (mode === 'minimal') return;
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(HAPTIC_PATTERNS[kind]);
    }
  } catch {
    // Silent fallback on browsers/platforms without vibration API
  }
}

export const MOTION_PRESETS = {
  modalBackdrop: {
    initial: { opacity: 0 },
    animate: { opacity: 1 },
    exit: { opacity: 0 },
  },
  modalDialog: {
    initial: { opacity: 0, scale: 0.94, y: 12 },
    animate: { opacity: 1, scale: 1, y: 0 },
    exit: { opacity: 0, scale: 0.96, y: 8 },
  },
  dropdown: {
    initial: { opacity: 0, scale: 0.95, y: -6 },
    animate: { opacity: 1, scale: 1, y: 0 },
    exit: { opacity: 0, scale: 0.96, y: -4 },
  },
  toast: {
    initial: { opacity: 0, y: 20, scale: 0.94 },
    animate: { opacity: 1, y: 0, scale: 1 },
    exit: { opacity: 0, y: 14, scale: 0.95 },
  },
  pageFadeSlide: {
    initial: { opacity: 0, y: 8 },
    animate: { opacity: 1, y: 0 },
    exit: { opacity: 0, y: -6 },
  },
  pageScale: {
    initial: { opacity: 0, scale: 0.985 },
    animate: { opacity: 1, scale: 1 },
    exit: { opacity: 0, scale: 0.99 },
  },
};
