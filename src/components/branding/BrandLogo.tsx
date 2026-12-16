import React, { useState } from 'react';
import { FARMO_BRAND } from '../../config/branding';
import { AppIcon } from './AppIcon';

interface BrandLogoProps {
  variant?: 'full' | 'compact' | 'lockup';
  size?: 'sm' | 'md' | 'lg' | 'xl';
  surface?: 'light' | 'dark' | 'auto';
  className?: string;
}

const FULL_WIDTH_MAP: Record<NonNullable<BrandLogoProps['size']>, string> = {
  sm: 'w-36 sm:w-40',
  md: 'w-48 sm:w-56',
  lg: 'w-60 sm:w-72',
  xl: 'w-64 sm:w-80',
};

export function BrandLogo({
  variant = 'full',
  size = 'md',
  surface = 'auto',
  className = '',
}: BrandLogoProps) {
  const [imgFailed, setImgFailed] = useState(false);

  if (variant === 'compact') {
    return <AppIcon size={size === 'xl' ? 'lg' : size} surface={surface} className={className} />;
  }

  if (variant === 'lockup') {
    const textPrimary =
      surface === 'dark'
        ? 'text-white'
        : surface === 'light'
          ? 'text-[#0C3B2E]'
          : 'text-[#0C3B2E] dark:text-[#EAF3ED]';
    const textSecondary =
      surface === 'dark'
        ? 'text-[#E3EFE6]'
        : surface === 'light'
          ? 'text-[#4D6256]'
          : 'text-[#5B6D62] dark:text-[#96AEA0]';

    return (
      <div className={`inline-flex items-center gap-3 min-w-0 ${className}`}>
        <AppIcon size={size === 'lg' || size === 'xl' ? 'md' : 'sm'} surface={surface} />
        <div className="min-w-0 leading-tight">
          <div className={`text-sm font-extrabold tracking-tight truncate ${textPrimary}`}>
            {FARMO_BRAND.name}
          </div>
          <div className={`text-[11px] font-medium truncate ${textSecondary}`}>
            {FARMO_BRAND.subtitle}
          </div>
        </div>
      </div>
    );
  }

  // variant === 'full': Uses the authentic official full logo image untouched
  // Note: Official artwork has dark green typography ("FARMO" + "INTEGRATED MUSHROOM MANAGEMENT SYSTEM").
  // On dark surfaces, framing inside a clean light backdrop guarantees readability without modifying the logo itself.
  const frameClass =
    surface === 'dark'
      ? 'bg-white/95 rounded-2xl px-4 py-3 shadow-md border border-white/25'
      : surface === 'light'
        ? 'bg-white rounded-2xl px-3 py-2'
        : 'bg-white dark:bg-[#F7FAF7] rounded-2xl px-4 py-3 border border-[#E2E8E3] dark:border-white/20 shadow-xs';

  return (
    <div className={`inline-flex flex-col items-center justify-center ${frameClass} ${className}`}>
      {imgFailed ? (
        <div className="text-center py-4 px-3 space-y-1">
          <div className="text-xl font-extrabold tracking-tight text-[#0C3B2E]">
            FARMO <span className="text-[#BB8A52]">HUB</span>
          </div>
          <div className="text-[11px] font-medium text-[#4D6256]">{FARMO_BRAND.subtitle}</div>
          <div className="text-[11px] font-medium text-[#0C3B2E] italic">{FARMO_BRAND.tagline}</div>
        </div>
      ) : (
        <img
          src={FARMO_BRAND.assets.fullLogo}
          alt={`${FARMO_BRAND.name} — ${FARMO_BRAND.subtitle}`}
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className={`${FULL_WIDTH_MAP[size]} h-auto aspect-[1024/680] object-contain select-none`}
        />
      )}
    </div>
  );
}
