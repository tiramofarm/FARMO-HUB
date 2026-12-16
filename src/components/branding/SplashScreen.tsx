import React from 'react';
import { RefreshCw } from 'lucide-react';
import { FARMO_BRAND } from '../../config/branding';
import { BrandLogo } from './BrandLogo';
import { LoadingIndicator } from './LoadingIndicator';

interface SplashScreenProps {
  visible: boolean;
  phaseLabel?: string;
  error?: string | null;
  onRetry?: () => void;
}

export function SplashScreen({
  visible,
  phaseLabel = 'Preparing your smart farm workspace...',
  error,
  onRetry,
}: SplashScreenProps) {
  if (!visible) return null;

  // 60% #6D9773 (Sage Green) dominant canvas · 30% #0C3B2E (Deep Forest Green) structural depth · 10% #BB8A52 (Warm Amber) accent
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Memuat FARMO HUB"
      className="fixed inset-0 z-[100] flex flex-col items-center justify-between overflow-y-auto px-6 pt-[max(1.75rem,env(safe-area-inset-top))] pb-[max(1.75rem,env(safe-area-inset-bottom))] bg-gradient-to-br from-[#6D9773] via-[#5B8763] to-[#0C3B2E] dark:from-[#0C3B2E] dark:via-[#123F30] dark:to-[#081510] text-white transition-opacity duration-300 motion-reduce:transition-none"
    >
      {/* Top subtle structural accent line (10% #BB8A52) */}
      <div className="w-full max-w-md flex items-center justify-center pt-2">
        <div className="h-1 w-14 rounded-full bg-[#BB8A52]" />
      </div>

      {/* Center focal brand container */}
      <div className="w-full max-w-md my-auto py-8 flex flex-col items-center text-center gap-6 animate-[farmoFadeIn_280ms_ease-out] motion-reduce:animate-none">
        <BrandLogo variant="full" size="xl" surface="dark" />

        <div className="space-y-1.5 max-w-sm">
          <h1 className="text-lg sm:text-xl font-bold tracking-tight text-white">
            {FARMO_BRAND.name}
          </h1>
          <p className="text-xs sm:text-sm text-[#EDF5EF] font-medium">
            {FARMO_BRAND.subtitle}
          </p>
          <p className="text-xs text-[#E5C59A] font-medium">
            {FARMO_BRAND.tagline}
          </p>
        </div>

        {error ? (
          <div className="w-full rounded-xl bg-[#0C3B2E]/90 border border-[#BB8A52]/60 p-4 space-y-3 text-left">
            <div className="text-xs font-semibold text-[#F4D5AE]">
              Gagal Menyiapkan Sesi Aplikasi
            </div>
            <p className="text-xs text-white/90 break-words">{error}</p>
            {onRetry && (
              <button
                type="button"
                onClick={onRetry}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#BB8A52] text-white text-xs font-semibold hover:bg-[#A67843] transition-colors"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Coba Lagi
              </button>
            )}
          </div>
        ) : (
          <LoadingIndicator label={phaseLabel} tone="light" size="md" className="pt-2" />
        )}
      </div>

      {/* Bottom attribution */}
      <footer className="text-[11px] text-white/80 text-center">
        Smart Mushroom Farm &amp; Business Intelligence Platform
      </footer>
    </div>
  );
}
