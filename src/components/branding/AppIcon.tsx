import React, { useState } from 'react';
import { FARMO_BRAND } from '../../config/branding';

interface AppIconProps {
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  surface?: 'light' | 'dark' | 'auto';
  className?: string;
}

const SIZE_MAP: Record<NonNullable<AppIconProps['size']>, string> = {
  xs: 'w-7 h-7 p-0.5 rounded-lg',
  sm: 'w-9 h-9 p-1 rounded-xl',
  md: 'w-11 h-11 p-1 rounded-xl',
  lg: 'w-14 h-14 p-1.5 rounded-2xl',
  xl: 'w-20 h-20 p-2 rounded-2xl',
};

export function AppIcon({ size = 'sm', surface = 'auto', className = '' }: AppIconProps) {
  const [failed, setFailed] = useState(false);

  const surfaceClasses =
    surface === 'dark'
      ? 'bg-[#F6F8F6] border border-white/25 shadow-sm'
      : surface === 'light'
        ? 'bg-white border border-[#E2E8E3]'
        : 'bg-white dark:bg-[#F4F7F4] border border-[#E2E8E3] dark:border-white/20';

  return (
    <span
      className={`inline-flex items-center justify-center shrink-0 aspect-square overflow-hidden select-none ${SIZE_MAP[size]} ${surfaceClasses} ${className}`}
    >
      {failed ? (
        <span className="text-[11px] font-extrabold tracking-tight text-[#0C3B2E]">FH</span>
      ) : (
        <img
          src={FARMO_BRAND.assets.symbolIcon}
          alt={FARMO_BRAND.name}
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="w-full h-full object-contain"
        />
      )}
    </span>
  );
}
