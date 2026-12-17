import React, { createContext, useCallback, useContext, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { AlertCircle, CheckCircle2, Info, Loader2, X } from 'lucide-react';
import { getTransitionForMode, MOTION_PRESETS } from '../config/motion';
import { useMotionSettings } from './MotionContext';

export type ToastTone = 'loading' | 'success' | 'error' | 'info';

export interface ToastItem {
  id: string;
  msg: string;
  type: ToastTone;
}

export const STANDARD_TOAST_MESSAGES = {
  loading: 'Tunggu, sedang memproses data...',
  created: 'Data berhasil ditambahkan.',
  updated: 'Perubahan data berhasil disimpan.',
  deleted: 'Data berhasil dihapus.',
  deactivated: 'Data berhasil dinonaktifkan.',
  error: 'Terjadi kesalahan. Data tidak dapat diproses.',
} as const;

interface ToastContextValue {
  notify: (msg: string, type?: ToastTone) => string;
  showLoading: (msg?: string) => string;
  resolveToast: (id: string, msg: string, type: 'success' | 'error' | 'info') => void;
  dismissToast: (id: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const { effectiveMode, haptic } = useMotionSettings();
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timersRef = useRef<Map<string, number>>(new Map());

  const clearTimer = useCallback((id: string) => {
    const existing = timersRef.current.get(id);
    if (existing !== undefined) {
      window.clearTimeout(existing);
      timersRef.current.delete(id);
    }
  }, []);

  const dismissToast = useCallback(
    (id: string) => {
      clearTimer(id);
      setToasts((prev) => prev.filter((t) => t.id !== id));
    },
    [clearTimer],
  );

  const scheduleDismiss = useCallback(
    (id: string, ms: number) => {
      clearTimer(id);
      const handle = window.setTimeout(() => {
        dismissToast(id);
      }, ms);
      timersRef.current.set(id, handle);
    },
    [clearTimer, dismissToast],
  );

  const notify = useCallback(
    (msg: string, type: ToastTone = 'success') => {
      const id = `toast_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      if (type === 'error') haptic('error');
      else if (type === 'success') haptic('success');

      setToasts((prev) => {
        const next = prev.filter((t) => t.type !== 'loading').slice(-2);
        return [...next, { id, msg, type }];
      });

      if (type !== 'loading') {
        scheduleDismiss(id, type === 'error' ? 5500 : 3800);
      }
      return id;
    },
    [haptic, scheduleDismiss],
  );

  const showLoading = useCallback(
    (msg: string = STANDARD_TOAST_MESSAGES.loading) => {
      return notify(msg, 'loading');
    },
    [notify],
  );

  const resolveToast = useCallback(
    (id: string, msg: string, type: 'success' | 'error' | 'info') => {
      if (type === 'error') haptic('error');
      else if (type === 'success') haptic('success');

      setToasts((prev) => {
        const exists = prev.some((t) => t.id === id);
        if (!exists) {
          return [...prev.slice(-2), { id, msg, type }];
        }
        return prev.map((t) => (t.id === id ? { ...t, msg, type } : t));
      });
      scheduleDismiss(id, type === 'error' ? 5500 : 3800);
    },
    [haptic, scheduleDismiss],
  );

  const transition = getTransitionForMode(effectiveMode, 'short', true);

  return (
    <ToastContext.Provider value={{ notify, showLoading, resolveToast, dismissToast }}>
      {children}
      <div
        aria-live="polite"
        aria-atomic="true"
        className="fixed bottom-5 right-5 z-[80] flex flex-col gap-2 max-w-sm w-[calc(100vw-2.5rem)] sm:w-auto pointer-events-none"
      >
        <AnimatePresence initial={false}>
          {toasts.map((toast) => {
            const toneClass =
              toast.type === 'error'
                ? 'bg-red-50/95 text-red-900 border-red-200 dark:bg-red-950/95 dark:text-red-100 dark:border-red-900'
                : toast.type === 'loading'
                  ? 'bg-white/95 text-[#0C3B2E] border-[#D4DFD7] dark:bg-[#0D1E17]/95 dark:text-[#EAF3ED] dark:border-[#244435]'
                  : toast.type === 'info'
                    ? 'bg-[#102E24]/95 text-white border-[#245643]'
                    : 'bg-[#0C3B2E]/95 text-white border-[#1B5744]';

            return (
              <motion.div
                key={toast.id}
                role="status"
                initial={effectiveMode === 'minimal' ? false : MOTION_PRESETS.toast.initial}
                animate={MOTION_PRESETS.toast.animate}
                exit={MOTION_PRESETS.toast.exit}
                transition={transition}
                className={`pointer-events-auto flex items-center gap-2.5 px-4 py-3 rounded-xl text-xs font-medium shadow-xl border backdrop-blur-md ${toneClass}`}
              >
                {toast.type === 'loading' ? (
                  <Loader2 className="w-4 h-4 shrink-0 animate-spin text-[#6D9773]" />
                ) : toast.type === 'error' ? (
                  <AlertCircle className="w-4 h-4 shrink-0 text-red-600 dark:text-red-300" />
                ) : toast.type === 'info' ? (
                  <Info className="w-4 h-4 shrink-0 text-[#86C390]" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-[#86C390]" />
                )}
                <span className="flex-1 leading-snug">{toast.msg}</span>
                {toast.type !== 'loading' && (
                  <button
                    type="button"
                    onClick={() => dismissToast(toast.id)}
                    aria-label="Tutup notifikasi"
                    className="p-0.5 rounded-full opacity-70 hover:opacity-100 transition-opacity"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast must be used within ToastProvider');
  }
  return ctx;
}
