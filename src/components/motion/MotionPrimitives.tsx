import React, { useEffect, useRef, useState } from 'react';
import {
  AnimatePresence,
  motion,
  type HTMLMotionProps,
  type Transition,
} from 'motion/react';
import { Check, Loader2, X } from 'lucide-react';
import {
  getTransitionForMode,
  MOTION_PRESETS,
  MOTION_SPRINGS,
} from '../../config/motion';
import { useMotionSettings } from '../../context/MotionContext';

import { MACOS_TRANSITIONS } from '../../styles/motionTokens';

/* ============================================================================
 * 1. MotionButton — Spring press/release + optional fluid state morphing
 * ========================================================================== */
export interface MotionButtonProps
  extends Omit<HTMLMotionProps<'button'>, 'children'> {
  children: React.ReactNode;
  motionState?: 'idle' | 'loading' | 'success';
  loadingLabel?: string;
  successLabel?: string;
  hapticFeedback?: boolean;
  fluidLayout?: boolean;
}

export function MotionButton({
  children,
  motionState = 'idle',
  loadingLabel = 'Memproses...',
  successLabel = 'Tersimpan',
  hapticFeedback = true,
  fluidLayout = false,
  disabled,
  onClick,
  className = '',
  type = 'button',
  ...rest
}: MotionButtonProps) {
  const { effectiveMode, haptic } = useMotionSettings();
  const isDisabled = disabled || motionState === 'loading';
  const springTransition = getTransitionForMode(effectiveMode, 'micro', true);

  const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (isDisabled) return;
    if (hapticFeedback) haptic('tap');
    onClick?.(e);
  };

  return (
    <motion.button
      type={type}
      disabled={isDisabled}
      onClick={handleClick}
      layout={fluidLayout && effectiveMode === 'full'}
      whileHover={
        isDisabled || effectiveMode === 'minimal'
          ? undefined
          : { y: -1, transition: springTransition }
      }
      whileTap={
        isDisabled || effectiveMode === 'minimal'
          ? undefined
          : { scale: 0.97, y: 0, transition: springTransition }
      }
      transition={springTransition}
      className={className}
      {...rest}
    >
      <AnimatePresence mode="wait" initial={false}>
        {motionState === 'loading' ? (
          <motion.span
            key="loading"
            initial={effectiveMode === 'minimal' ? false : { opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={getTransitionForMode(effectiveMode, 'micro', false)}
            className="inline-flex items-center justify-center gap-1.5"
          >
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            <span>{loadingLabel}</span>
          </motion.span>
        ) : motionState === 'success' ? (
          <motion.span
            key="success"
            initial={effectiveMode === 'minimal' ? false : { opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.9 }}
            transition={getTransitionForMode(effectiveMode, 'micro', true)}
            className="inline-flex items-center justify-center gap-1.5"
          >
            <Check className="w-3.5 h-3.5" />
            <span>{successLabel}</span>
          </motion.span>
        ) : (
          <motion.span
            key="idle"
            initial={effectiveMode === 'minimal' ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={getTransitionForMode(effectiveMode, 'micro', false)}
            className="inline-flex items-center justify-center gap-1.5"
          >
            {children}
          </motion.span>
        )}
      </AnimatePresence>
    </motion.button>
  );
}

/* ============================================================================
 * 2. MotionCard — Spring elevation, jiggle mode, and fluid layout reorder
 * ========================================================================== */
export interface MotionCardProps extends HTMLMotionProps<'div'> {
  children: React.ReactNode;
  interactive?: boolean;
  jiggle?: boolean;
  jiggleIndex?: number;
  layoutAnimate?: boolean;
}

export function MotionCard({
  children,
  interactive = false,
  jiggle = false,
  jiggleIndex = 0,
  layoutAnimate = false,
  className = '',
  ...rest
}: MotionCardProps) {
  const { effectiveMode } = useMotionSettings();
  const mediumSpring = getTransitionForMode(effectiveMode, 'medium', true);

  const shouldJiggle = jiggle && effectiveMode === 'full';
  const jiggleDirection = jiggleIndex % 2 === 0 ? 1 : -1;

  return (
    <motion.div
      layout={layoutAnimate && effectiveMode !== 'minimal'}
      transition={
        layoutAnimate
          ? getTransitionForMode(effectiveMode, 'medium', true)
          : mediumSpring
      }
      animate={
        shouldJiggle
          ? {
              rotate: [
                -0.65 * jiggleDirection,
                0.65 * jiggleDirection,
                -0.55 * jiggleDirection,
              ],
              y: [0, -1.2, 0],
              transition: {
                duration: 0.34,
                repeat: Infinity,
                repeatType: 'mirror',
                ease: 'easeInOut',
                delay: (jiggleIndex % 4) * 0.05,
              },
            }
          : { rotate: 0, y: 0 }
      }
      whileHover={
        interactive && !jiggle && effectiveMode === 'full'
          ? { y: -2, transition: getTransitionForMode(effectiveMode, 'micro', true) }
          : undefined
      }
      whileTap={
        interactive && !jiggle && effectiveMode !== 'minimal'
          ? { scale: 0.992, transition: getTransitionForMode(effectiveMode, 'micro', true) }
          : undefined
      }
      className={className}
      {...rest}
    >
      {children}
    </motion.div>
  );
}

/* ============================================================================
 * 3. MotionModal — Glass backdrop + spring/hero dialog + scroll lock + focus restore
 * ========================================================================== */
export interface MotionModalProps {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  layoutId?: string;
  maxWidthClass?: string;
  hasUnsavedChanges?: boolean;
  returnFocusTo?: HTMLElement | null;
  headerActions?: React.ReactNode;
  children: React.ReactNode;
}

export function MotionModal({
  open,
  title,
  subtitle,
  onClose,
  layoutId,
  maxWidthClass = 'max-w-2xl',
  hasUnsavedChanges = false,
  returnFocusTo,
  headerActions,
  children,
}: MotionModalProps) {
  const { effectiveMode } = useMotionSettings();
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  const attemptClose = React.useCallback(() => {
    if (hasUnsavedChanges) {
      setConfirmDiscardOpen(true);
      return;
    }
    onClose();
  }, [hasUnsavedChanges, onClose]);

  useEffect(() => {
    if (!open) {
      setConfirmDiscardOpen(false);
      return;
    }

    previousFocusRef.current = (returnFocusTo ?? document.activeElement) as HTMLElement | null;

    // Stacked modal scroll lock
    const prevCount = Number(document.body.dataset.farmoModalCount || '0');
    document.body.dataset.farmoModalCount = String(prevCount + 1);
    if (prevCount === 0) {
      document.body.style.overflow = 'hidden';
    }

    const focusTimer = window.setTimeout(() => {
      dialogRef.current?.focus({ preventScroll: true });
    }, 20);

    return () => {
      window.clearTimeout(focusTimer);
      const currCount = Math.max(0, Number(document.body.dataset.farmoModalCount || '1') - 1);
      document.body.dataset.farmoModalCount = String(currCount);
      if (currCount === 0) {
        document.body.style.overflow = '';
      }
      const focusTarget = returnFocusTo ?? previousFocusRef.current;
      if (focusTarget && typeof focusTarget.focus === 'function') {
        window.requestAnimationFrame(() => {
          focusTarget.focus({ preventScroll: true });
        });
      }
    };
  }, [open, returnFocusTo]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        if (confirmDiscardOpen) {
          setConfirmDiscardOpen(false);
        } else {
          attemptClose();
        }
        return;
      }
      if (e.key === 'Tab' && dialogRef.current) {
        const focusable = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ),
        ).filter((el) => el.offsetParent !== null);
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, attemptClose, confirmDiscardOpen]);

  const useHeroLayout = Boolean(effectiveMode === 'full' && layoutId);
  const dialogTransition =
    effectiveMode === 'minimal'
      ? { duration: 0.01 }
      : useHeroLayout
        ? MACOS_TRANSITIONS.heroMorph
        : MACOS_TRANSITIONS.modal;
  const backdropTransition =
    effectiveMode === 'minimal' ? { duration: 0.01 } : MACOS_TRANSITIONS.backdrop;

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="motion-modal-backdrop"
          initial={effectiveMode === 'minimal' ? false : MOTION_PRESETS.modalBackdrop.initial}
          animate={MOTION_PRESETS.modalBackdrop.animate}
          exit={MOTION_PRESETS.modalBackdrop.exit}
          transition={backdropTransition}
          onClick={attemptClose}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 dark:bg-black/65 backdrop-blur-md p-0 sm:p-4"
        >
          <motion.div
            ref={dialogRef}
            tabIndex={-1}
            key="motion-modal-surface"
            layoutId={useHeroLayout ? layoutId : undefined}
            role="dialog"
            aria-modal="true"
            aria-label={title}
            onClick={(e) => e.stopPropagation()}
            initial={
              effectiveMode === 'minimal'
                ? false
                : useHeroLayout
                  ? { opacity: 0.9 }
                  : effectiveMode === 'reduced'
                    ? { opacity: 0 }
                    : MOTION_PRESETS.modalDialog.initial
            }
            animate={
              useHeroLayout || effectiveMode === 'reduced'
                ? { opacity: 1 }
                : MOTION_PRESETS.modalDialog.animate
            }
            exit={
              useHeroLayout || effectiveMode === 'reduced'
                ? { opacity: 0 }
                : MOTION_PRESETS.modalDialog.exit
            }
            transition={dialogTransition}
            className={`relative w-full ${maxWidthClass} max-h-[94dvh] sm:max-h-[90vh] flex flex-col overflow-hidden bg-white/95 dark:bg-[#0D1E17]/97 backdrop-blur-xl border border-black/5 dark:border-[#1B3529] rounded-t-3xl sm:rounded-3xl shadow-[0_24px_56px_-16px_rgba(12,59,46,0.22)] outline-none`}
          >
            <div className="shrink-0 flex items-start justify-between gap-4 px-6 py-4 border-b border-[#EBF0EC] dark:border-[#183025] bg-white/95 dark:bg-[#0D1E17]/95">
              <div className="min-w-0">
                <h3 className="text-base font-semibold text-[#0C3B2E] dark:text-[#EAF3ED] truncate">
                  {title}
                </h3>
                {subtitle && (
                  <p className="text-xs text-[#5B6D62] dark:text-[#96AEA0] mt-0.5 line-clamp-2">
                    {subtitle}
                  </p>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {headerActions}
                <MotionButton
                  type="button"
                  onClick={attemptClose}
                  aria-label="Tutup modal"
                  hapticFeedback={false}
                  className="w-8 h-8 inline-flex items-center justify-center rounded-full bg-[#EFF3F0] dark:bg-[#183025] text-[#44544A] dark:text-[#B4C8BC] hover:bg-[#E2E8E3] dark:hover:bg-[#224234] transition-colors shrink-0"
                >
                  <X className="w-4 h-4" />
                </MotionButton>
              </div>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain farmo-momentum-scroll farmo-thin-scroll p-5">
              {children}
            </div>

            {confirmDiscardOpen && (
              <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/45 backdrop-blur-xs p-4">
                <div className="w-full max-w-sm rounded-3xl bg-white/98 dark:bg-[#0D1E17]/98 border border-[#E2E8E3] dark:border-[#1B3529] shadow-2xl p-5 space-y-3 text-xs">
                  <div className="font-semibold text-sm text-[#0C3B2E] dark:text-[#EAF3ED]">
                    Perubahan Belum Disimpan
                  </div>
                  <p className="text-[#5B6D62] dark:text-[#96AEA0]">
                    Anda memiliki perubahan yang belum disimpan pada formulir ini. Yakin ingin menutup tanpa menyimpan?
                  </p>
                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setConfirmDiscardOpen(false)}
                      className="px-4 py-1.5 rounded-full border border-[#D4DFD7] dark:border-[#244435] font-medium"
                    >
                      Lanjutkan Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmDiscardOpen(false);
                        onClose();
                      }}
                      className="px-4 py-1.5 rounded-full bg-[#C2593F] text-white font-semibold"
                    >
                      Buang Perubahan
                    </button>
                  </div>
                </div>
              </div>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function ConfirmActionModal({
  open,
  title,
  message,
  confirmLabel = 'Konfirmasi',
  cancelLabel = 'Batal',
  danger = false,
  loading = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  loading?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}) {
  return (
    <MotionModal open={open} title={title} onClose={onCancel} maxWidthClass="max-w-md">
      <div className="space-y-4 text-xs">
        <p className="text-[#44544A] dark:text-[#C8D7CD] leading-relaxed">{message}</p>
        <div className="flex items-center justify-end gap-2 pt-2">
          <button
            type="button"
            disabled={loading}
            onClick={onCancel}
            className="px-3.5 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] font-medium disabled:opacity-50"
          >
            {cancelLabel}
          </button>
          <MotionButton
            type="button"
            motionState={loading ? 'loading' : 'idle'}
            loadingLabel="Memproses..."
            onClick={() => void onConfirm()}
            className={`px-4 py-2 rounded-lg text-white font-semibold ${
              danger ? 'bg-[#C2593F] hover:bg-[#A64831]' : 'bg-[#0C3B2E] hover:bg-[#145240]'
            }`}
          >
            {confirmLabel}
          </MotionButton>
        </div>
      </div>
    </MotionModal>
  );
}

/* ============================================================================
 * 4. MotionDrawer — Spring mobile sidebar with momentum scroll & backdrop
 * ========================================================================== */
export interface MotionDrawerProps {
  open: boolean;
  onClose: () => void;
  children: React.ReactNode;
}

export function MotionDrawer({ open, onClose, children }: MotionDrawerProps) {
  const { effectiveMode } = useMotionSettings();

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const panelTransition = getTransitionForMode(effectiveMode, 'medium', true);

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <motion.div
            initial={effectiveMode === 'minimal' ? false : { x: '-100%' }}
            animate={{ x: 0 }}
            exit={{ x: '-100%' }}
            transition={panelTransition}
            className="relative z-10 w-68 max-w-[82vw] bg-white/95 dark:bg-[#0D1E17]/95 backdrop-blur-xl border-r border-[#E2E8E3] dark:border-[#1B3529] p-4 flex flex-col justify-between overflow-y-auto overscroll-contain farmo-momentum-scroll shadow-2xl"
          >
            {children}
          </motion.div>
          <motion.div
            initial={effectiveMode === 'minimal' ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={getTransitionForMode(effectiveMode, 'short', false)}
            onClick={onClose}
            className="flex-1 bg-black/45 backdrop-blur-[2px]"
          />
        </div>
      )}
    </AnimatePresence>
  );
}

/* ============================================================================
 * 5. MotionDropdown — Spring popover for notifications & contextual menus
 * ========================================================================== */
export interface MotionDropdownProps {
  open: boolean;
  children: React.ReactNode;
  className?: string;
}

export function MotionDropdown({
  open,
  children,
  className = '',
}: MotionDropdownProps) {
  const { effectiveMode } = useMotionSettings();
  const transition = getTransitionForMode(effectiveMode, 'short', true);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={
            effectiveMode === 'minimal'
              ? false
              : effectiveMode === 'reduced'
                ? { opacity: 0 }
                : MOTION_PRESETS.dropdown.initial
          }
          animate={
            effectiveMode === 'reduced'
              ? { opacity: 1 }
              : MOTION_PRESETS.dropdown.animate
          }
          exit={
            effectiveMode === 'reduced'
              ? { opacity: 0 }
              : MOTION_PRESETS.dropdown.exit
          }
          transition={transition}
          style={{ transformOrigin: 'top right' }}
          className={className}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/* ============================================================================
 * 6. MotionToast — Spring floating feedback toast
 * ========================================================================== */
export function MotionToast({
  toast,
}: {
  toast: { msg: string; type: 'success' | 'error' } | null;
}) {
  const { effectiveMode } = useMotionSettings();
  const transition = getTransitionForMode(effectiveMode, 'short', true);

  return (
    <AnimatePresence>
      {toast && (
        <motion.div
          key={toast.msg}
          role="status"
          initial={effectiveMode === 'minimal' ? false : MOTION_PRESETS.toast.initial}
          animate={MOTION_PRESETS.toast.animate}
          exit={MOTION_PRESETS.toast.exit}
          transition={transition}
          className={`fixed bottom-5 right-5 z-[60] max-w-sm px-4 py-3 rounded-xl text-xs font-medium shadow-xl border backdrop-blur-md ${
            toast.type === 'error'
              ? 'bg-red-50/95 text-red-900 border-red-200 dark:bg-red-950/95 dark:text-red-100 dark:border-red-900'
              : 'bg-[#0C3B2E]/95 text-white border-[#1B5744]'
          }`}
        >
          {toast.msg}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/* ============================================================================
 * 7. MotionPage — Relationship-aware view/tab crossfade & directional transition
 * ========================================================================== */
export function MotionPage({
  pageKey,
  transitionType = 'fadeSlide',
  children,
  className = '',
}: {
  pageKey: string;
  transitionType?: 'fadeSlide' | 'scale' | 'crossfade';
  children: React.ReactNode;
  className?: string;
}) {
  const { effectiveMode } = useMotionSettings();
  const transition = getTransitionForMode(effectiveMode, 'short', false);

  const preset =
    transitionType === 'scale'
      ? MOTION_PRESETS.pageScale
      : transitionType === 'crossfade'
        ? { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 } }
        : MOTION_PRESETS.pageFadeSlide;

  if (effectiveMode === 'minimal') {
    return <div className={className}>{children}</div>;
  }

  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div
        key={pageKey}
        initial={effectiveMode === 'reduced' ? { opacity: 0 } : preset.initial}
        animate={effectiveMode === 'reduced' ? { opacity: 1 } : preset.animate}
        exit={effectiveMode === 'reduced' ? { opacity: 0 } : preset.exit}
        transition={transition}
        className={className}
      >
        {children}
      </motion.div>
    </AnimatePresence>
  );
}

/* ============================================================================
 * 8. MotionNumber — Brief tabular-nums counter when numeric value changes
 * ========================================================================== */
export function MotionNumber({
  value,
  formatter,
  className = '',
}: {
  value: number;
  formatter: (n: number) => string;
  className?: string;
}) {
  const { effectiveMode } = useMotionSettings();
  const [displayValue, setDisplayValue] = useState<number>(value);
  const prevValueRef = useRef<number>(value);
  const hasMountedRef = useRef(false);

  useEffect(() => {
    if (effectiveMode !== 'full' || !Number.isFinite(value)) {
      prevValueRef.current = value;
      setDisplayValue(value);
      return;
    }

    const from = hasMountedRef.current ? prevValueRef.current : 0;
    hasMountedRef.current = true;

    if (from === value) {
      setDisplayValue(value);
      return;
    }

    let rafId = 0;
    const durationMs = 420;
    const start = performance.now();

    const step = (now: number) => {
      const elapsed = now - start;
      const t = Math.min(1, elapsed / durationMs);
      // Smooth easeOutCubic curve
      const eased = 1 - Math.pow(1 - t, 3);
      const current = from + (value - from) * eased;
      setDisplayValue(current);
      if (t < 1) {
        rafId = requestAnimationFrame(step);
      } else {
        prevValueRef.current = value;
        setDisplayValue(value);
      }
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [value, effectiveMode]);

  return (
    <span className={`tabular-nums ${className}`}>
      {formatter(displayValue)}
    </span>
  );
}

/* ============================================================================
 * 9. MotionIcon — Micro spring hover/active rotation or scale on icons
 * ========================================================================== */
export function MotionIcon({
  children,
  active = false,
  className = '',
}: {
  children: React.ReactNode;
  active?: boolean;
  className?: string;
}) {
  const { effectiveMode } = useMotionSettings();
  const transition = getTransitionForMode(effectiveMode, 'micro', true);
  return (
    <motion.span
      animate={
        effectiveMode === 'full' && active
          ? { scale: 1.08 }
          : { scale: 1 }
      }
      whileHover={effectiveMode === 'full' ? { scale: 1.1 } : undefined}
      transition={transition}
      className={`inline-flex items-center justify-center ${className}`}
    >
      {children}
    </motion.span>
  );
}

/* ============================================================================
 * 10. MotionLoading — Smooth morphing loader bar / orbital dots
 * ========================================================================== */
export function MotionLoading({
  label = 'Memproses...',
  className = '',
}: {
  label?: string;
  className?: string;
}) {
  const { effectiveMode } = useMotionSettings();
  return (
    <div className={`inline-flex items-center gap-2.5 text-xs ${className}`}>
      <div className="flex items-center gap-1" aria-hidden="true">
        {[0, 1, 2].map((i) => (
          <motion.span
            key={i}
            animate={
              effectiveMode === 'full'
                ? {
                    scale: [0.8, 1.2, 0.8],
                    opacity: [0.45, 1, 0.45],
                  }
                : { opacity: 0.85 }
            }
            transition={{
              duration: 0.9,
              repeat: Infinity,
              delay: i * 0.14,
              ease: 'easeInOut',
            }}
            className="w-1.5 h-1.5 rounded-full bg-[#6D9773]"
          />
        ))}
      </div>
      <span>{label}</span>
    </div>
  );
}

/* ============================================================================
 * 11. MotionStatus — Fluid status label transition without layout jitter
 * ========================================================================== */
export function MotionStatus({
  statusKey,
  label,
  tone = 'neutral',
  transitionOverride,
}: {
  statusKey: string;
  label: string;
  tone?: 'good' | 'warn' | 'bad' | 'neutral';
  transitionOverride?: Transition;
}) {
  const { effectiveMode } = useMotionSettings();
  const cls =
    tone === 'good'
      ? 'text-[#16794B] dark:text-[#7FD19C]'
      : tone === 'warn'
        ? 'text-[#A66A28] dark:text-[#E5B070]'
        : tone === 'bad'
          ? 'text-red-700 dark:text-red-400'
          : 'text-[#5B6D62] dark:text-[#96AEA0]';

  if (effectiveMode === 'minimal') {
    return <span className={`text-xs font-medium ${cls}`}>{label}</span>;
  }

  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.span
        key={statusKey}
        initial={{ opacity: 0, y: 3 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -3 }}
        transition={transitionOverride ?? MOTION_SPRINGS.micro}
        className={`inline-block text-xs font-medium ${cls}`}
      >
        {label}
      </motion.span>
    </AnimatePresence>
  );
}
