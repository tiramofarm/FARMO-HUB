import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

export interface ErrorStateProps {
  title?: string;
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
}

export function ErrorState({
  title = 'Gagal Memuat Data',
  message,
  onRetry,
  retryLabel = 'Coba Lagi',
}: ErrorStateProps) {
  return (
    <div className="p-5 rounded-2xl border border-red-200 dark:border-red-900 bg-red-50/75 dark:bg-red-950/30 text-xs text-red-900 dark:text-red-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
      <div className="flex items-start gap-2.5 min-w-0">
        <AlertTriangle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
        <div className="min-w-0">
          <div className="font-semibold">{title}</div>
          <p className="mt-0.5 text-red-800/90 dark:text-red-200/90 break-words">{message}</p>
        </div>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full border border-red-300 dark:border-red-800 bg-white/80 dark:bg-red-950/60 font-semibold hover:bg-red-100 dark:hover:bg-red-900/60 shrink-0"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          {retryLabel}
        </button>
      )}
    </div>
  );
}
