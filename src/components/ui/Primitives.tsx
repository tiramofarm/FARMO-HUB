import React from 'react';
import {
  MotionButton,
  MotionCard,
  MotionModal,
  MotionStatus,
} from '../motion/MotionPrimitives';
import { UniversalKpiCard } from '../dashboard/UniversalKpiCard';

export function PanelCard({
  title,
  subtitle,
  action,
  children,
  className = '',
  jiggle = false,
  jiggleIndex = 0,
  layoutAnimate = false,
  interactive = false,
  onClick,
}: {
  title?: string;
  subtitle?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  jiggle?: boolean;
  jiggleIndex?: number;
  layoutAnimate?: boolean;
  interactive?: boolean;
  onClick?: () => void;
}) {
  return (
    <MotionCard
      interactive={interactive}
      jiggle={jiggle}
      jiggleIndex={jiggleIndex}
      layoutAnimate={layoutAnimate}
      onClick={onClick}
      className={`bg-white/95 dark:bg-[#0D1E17]/95 backdrop-blur-md border border-[#E2E8E3] dark:border-[#1B3529] rounded-2xl ${className}`}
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
    </MotionCard>
  );
}

export const KpiMetric = UniversalKpiCard;
export { UniversalKpiCard };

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
        <MotionButton
          type="button"
          onClick={onAction}
          className="mt-4 px-4 py-2 text-xs font-medium rounded-lg bg-[#0C3B2E] text-white hover:bg-[#145240] transition-colors whitespace-nowrap"
        >
          {actionLabel}
        </MotionButton>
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
  return <MotionStatus statusKey={`${tone}:${label}`} label={label} tone={tone} />;
}

export function ModalDialog({
  open,
  title,
  subtitle,
  onClose,
  layoutId,
  children,
}: {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  layoutId?: string;
  children: React.ReactNode;
}) {
  return (
    <MotionModal open={open} title={title} subtitle={subtitle} onClose={onClose} layoutId={layoutId}>
      {children}
    </MotionModal>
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

