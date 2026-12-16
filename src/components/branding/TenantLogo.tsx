import React, { useState } from 'react';
import { isSafeLogoSrc } from '../../config/branding';

interface TenantLogoProps {
  tenantName: string;
  logoUrl?: string | null;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZE_MAP: Record<NonNullable<TenantLogoProps['size']>, string> = {
  sm: 'w-8 h-8 rounded-lg text-xs',
  md: 'w-11 h-11 rounded-xl text-sm',
  lg: 'w-16 h-16 rounded-2xl text-base',
};

function getInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'TF';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

export function TenantLogo({ tenantName, logoUrl, size = 'sm', className = '' }: TenantLogoProps) {
  const [imgError, setImgError] = useState(false);
  const validLogo = isSafeLogoSrc(logoUrl) && !imgError;

  return (
    <span
      className={`inline-flex items-center justify-center shrink-0 aspect-square overflow-hidden border border-[#D4DFD7] dark:border-[#244435] ${
        validLogo
          ? 'bg-white'
          : 'bg-[#E9F1EB] dark:bg-[#142B21] text-[#0C3B2E] dark:text-[#86C390] font-bold tracking-tight'
      } ${SIZE_MAP[size]} ${className}`}
      title={tenantName}
    >
      {validLogo ? (
        <img
          src={logoUrl!}
          alt={`Logo ${tenantName}`}
          referrerPolicy="no-referrer"
          onError={() => setImgError(true)}
          className="w-full h-full object-contain p-0.5"
        />
      ) : (
        <span>{getInitials(tenantName)}</span>
      )}
    </span>
  );
}
