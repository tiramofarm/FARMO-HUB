import React from 'react';
import { X } from 'lucide-react';

export function PanelCard({
  title,
  subtitle,
  action,
  children,
  className = '',
}: {
  title?: string;
  subtitle?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`bg-white dark:bg-[#0D1E17] border border-[#E2E8E3] dark:border-[#1B3529] rounded-xl ${className}`}
    >
      {(title || action) && (
        <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 border-b border-[#EBF0EC] dark:border-[#183025]">
          <div>
            {title && (
              <h3 className="text-sm font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">
                {title}
              </h3>
            )}
            {subtitle && (
              <p className="text-xs text-[#5B6D62] dark:text-[#96AEA0] mt-0.5">{subtitle}</p>
            )}
          </div>
          {action && <div className="flex items-center gap-2 shrink-0">{action}</div>}
        </div>
      )}
      <div className="p-5">{children}</div>
    </section>
  );
}

export function KpiMetric({
  label,
  value,
  meta,
  tone = 'neutral',
}: {
  label: string;
  value: string;
  meta?: string;
  tone?: 'neutral' | 'positive' | 'warning' | 'danger';
}) {
  const toneClass =
    tone === 'positive'
      ? 'text-[#0C3B2E] dark:text-[#86C390]'
      : tone === 'warning'
        ? 'text-[#B27A3B] dark:text-[#E2B279]'
        : tone === 'danger'
          ? 'text-red-700 dark:text-red-400'
          : 'text-[#111C17] dark:text-[#EDF3EF]';

  return (
    <div className="bg-white dark:bg-[#0D1E17] border border-[#E2E8E3] dark:border-[#1B3529] rounded-xl p-4">
      <div className="text-xs font-medium text-[#5B6D62] dark:text-[#96AEA0] truncate">{label}</div>
      <div className={`mt-1.5 text-xl font-bold font-mono tabular-nums tracking-tight ${toneClass}`}>
        {value}
      </div>
      {meta && (
        <div className="mt-1 text-xs text-[#6B7E72] dark:text-[#849B8D] truncate">{meta}</div>
      )}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  actionLabel,
  onAction,
}: {
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div className="py-10 px-6 text-center border border-dashed border-[#D3DDD6] dark:border-[#213F31] rounded-xl">
      <h4 className="text-sm font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">{title}</h4>
      <p className="mt-1 text-xs text-[#5B6D62] dark:text-[#96AEA0] max-w-md mx-auto">
        {description}
      </p>
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="mt-4 px-4 py-2 text-xs font-medium rounded-lg bg-[#0C3B2E] text-white hover:bg-[#145240] transition-colors whitespace-nowrap"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}

export function StatusText({
  label,
  tone = 'neutral',
}: {
  label: string;
  tone?: 'good' | 'warn' | 'bad' | 'neutral';
}) {
  const cls =
    tone === 'good'
      ? 'text-[#16794B] dark:text-[#7FD19C]'
      : tone === 'warn'
        ? 'text-[#A66A28] dark:text-[#E5B070]'
        : tone === 'bad'
          ? 'text-red-700 dark:text-red-400'
          : 'text-[#5B6D62] dark:text-[#96AEA0]';
  return <span className={`text-xs font-medium ${cls}`}>{label}</span>;
}

export function ModalDialog({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto bg-white dark:bg-[#0D1E17] border border-[#E2E8E3] dark:border-[#1B3529] rounded-xl">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#EBF0EC] dark:border-[#183025]">
          <h3 className="text-base font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup modal"
            className="p-1.5 rounded-lg text-[#5B6D62] hover:bg-[#EFF3F0] dark:hover:bg-[#183025]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}

export function LoadingSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-3 animate-pulse">
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          className="h-10 rounded-lg bg-[#E9EFEA] dark:bg-[#152B21]"
        />
      ))}
    </div>
  );
}
