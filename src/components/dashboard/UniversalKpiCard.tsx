import React from 'react';
import { Maximize2 } from 'lucide-react';
import { MotionCard, MotionNumber } from '../motion/MotionPrimitives';
import { MACOS_GLASS } from '../../styles/designTokens';

export interface UniversalKpiCardProps {
  label: string;
  value: string;
  numericValue?: number;
  formatter?: (n: number) => string;
  meta?: string;
  tone?: 'neutral' | 'positive' | 'warning' | 'danger';
  onClick?: (e?: React.MouseEvent<HTMLElement> | React.KeyboardEvent<HTMLElement>) => void;
  layoutId?: string;
  className?: string;
}

export function UniversalKpiCard({
  label,
  value,
  numericValue,
  formatter,
  meta,
  tone = 'neutral',
  onClick,
  layoutId,
  className = '',
}: UniversalKpiCardProps) {
  const toneClass =
    tone === 'positive'
      ? 'text-[#0C3B2E] dark:text-[#86C390]'
      : tone === 'warning'
        ? 'text-[#B27A3B] dark:text-[#E2B279]'
        : tone === 'danger'
          ? 'text-red-700 dark:text-red-400'
          : 'text-[#111C17] dark:text-[#EDF3EF]';

  return (
    <MotionCard
      interactive={Boolean(onClick)}
      layoutId={layoutId}
      onClick={onClick}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={
        onClick
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onClick(e);
              }
            }
          : undefined
      }
      className={`group rounded-2xl p-4 ${MACOS_GLASS.kpiCard} ${
        onClick
          ? `cursor-pointer ${MACOS_GLASS.kpiCardInteractive} text-left focus:outline-none focus:ring-2 focus:ring-[#6D9773]/40`
          : ''
      } ${className}`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="text-xs font-medium text-[#5B6D62] dark:text-[#96AEA0] truncate">
          {label}
        </div>
        {onClick && (
          <Maximize2 className="w-3.5 h-3.5 shrink-0 text-[#6D9773] opacity-40 group-hover:opacity-100 transition-opacity" />
        )}
      </div>
      <div className={`mt-1.5 text-xl font-bold tabular-nums tracking-[-0.025em] ${toneClass}`}>
        {typeof numericValue === 'number' && formatter ? (
          <MotionNumber value={numericValue} formatter={formatter} />
        ) : (
          value
        )}
      </div>
      {meta && (
        <div className="mt-1 text-xs text-[#6B7E72] dark:text-[#849B8D] truncate">{meta}</div>
      )}
    </MotionCard>
  );
}
