import React from 'react';

interface LoadingIndicatorProps {
  label?: string;
  tone?: 'light' | 'dark' | 'auto';
  size?: 'sm' | 'md';
  className?: string;
}

export function LoadingIndicator({
  label = 'Preparing your smart farm workspace...',
  tone = 'auto',
  size = 'md',
  className = '',
}: LoadingIndicatorProps) {
  const trackClass =
    tone === 'light'
      ? 'bg-white/25'
      : tone === 'dark'
        ? 'bg-[#0C3B2E]/15'
        : 'bg-[#0C3B2E]/15 dark:bg-white/15';

  const labelClass =
    tone === 'light'
      ? 'text-[#EDF5EF]'
      : tone === 'dark'
        ? 'text-[#0C3B2E]'
        : 'text-[#395145] dark:text-[#CBE0D1]';

  const barWidth = size === 'sm' ? 'w-36' : 'w-56 sm:w-64';

  return (
    <div
      role="status"
      aria-live="polite"
      className={`flex flex-col items-center gap-3 ${className}`}
    >
      <div className={`${barWidth} h-1.5 rounded-full overflow-hidden ${trackClass}`}>
        <div
          className="h-full w-2/5 rounded-full bg-[#BB8A52] animate-[farmoSlide_1.35s_ease-in-out_infinite] motion-reduce:animate-none motion-reduce:w-full"
        />
      </div>
      {label && (
        <p className={`text-xs sm:text-sm font-medium text-center tracking-normal ${labelClass}`}>
          {label}
        </p>
      )}
    </div>
  );
}
