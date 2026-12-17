import type { Transition } from 'motion/react';

export const MACOS_EASE = [0.16, 1, 0.3, 1] as const;

export const MACOS_DURATIONS = {
  micro: 0.14,
  dropdown: 0.175,
  modal: 0.18,
  backdrop: 0.16,
} as const;

export const MACOS_TRANSITIONS = {
  micro: { duration: MACOS_DURATIONS.micro, ease: MACOS_EASE } satisfies Transition,
  dropdown: { duration: MACOS_DURATIONS.dropdown, ease: MACOS_EASE } satisfies Transition,
  modal: { duration: MACOS_DURATIONS.modal, ease: MACOS_EASE } satisfies Transition,
  backdrop: { duration: MACOS_DURATIONS.backdrop, ease: MACOS_EASE } satisfies Transition,
  heroMorph: {
    layout: { duration: MACOS_DURATIONS.modal, ease: MACOS_EASE },
    opacity: { duration: MACOS_DURATIONS.backdrop, ease: MACOS_EASE },
  } satisfies Transition,
} as const;
