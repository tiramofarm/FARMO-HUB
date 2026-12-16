import React from 'react';
import { AnimatePresence, motion, useMotionValue, useSpring } from 'motion/react';
import { RefreshCw } from 'lucide-react';
import { FARMO_BRAND } from '../../config/branding';
import { getTransitionForMode } from '../../config/motion';
import { useMotionSettings } from '../../context/MotionContext';
import { MotionButton } from '../motion/MotionPrimitives';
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
  const { effectiveMode } = useMotionSettings();
  const px = useMotionValue(0);
  const py = useMotionValue(0);
  const springX = useSpring(px, { stiffness: 120, damping: 24 });
  const springY = useSpring(py, { stiffness: 120, damping: 24 });

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (effectiveMode !== 'full') return;
    const nx = (e.clientX / Math.max(1, window.innerWidth) - 0.5) * 18;
    const ny = (e.clientY / Math.max(1, window.innerHeight) - 0.5) * 14;
    px.set(nx);
    py.set(ny);
  };

  // 60% #6D9773 (Sage Green) dominant canvas · 30% #0C3B2E (Deep Forest Green) structural depth · 10% #BB8A52 (Warm Amber) accent
  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          key="farmo-splash"
          role="dialog"
          aria-modal="true"
          aria-label="Memuat FARMO HUB"
          onMouseMove={handleMouseMove}
          initial={effectiveMode === 'minimal' ? false : { opacity: 1 }}
          animate={{ opacity: 1 }}
          exit={effectiveMode === 'minimal' ? { opacity: 0 } : { opacity: 0, scale: 1.02 }}
          transition={getTransitionForMode(effectiveMode, 'medium', false)}
          className="fixed inset-0 z-[100] flex flex-col items-center justify-between overflow-hidden px-6 pt-[max(1.75rem,env(safe-area-inset-top))] pb-[max(1.75rem,env(safe-area-inset-bottom))] bg-gradient-to-br from-[#6D9773] via-[#5B8763] to-[#0C3B2E] dark:from-[#0C3B2E] dark:via-[#123F30] dark:to-[#081510] text-white"
        >
          {/* Subtle compositor-only parallax depth glow */}
          <motion.div
            aria-hidden="true"
            style={effectiveMode === 'full' ? { x: springX, y: springY } : undefined}
            className="pointer-events-none absolute -top-28 -right-24 w-96 h-96 rounded-full bg-[radial-gradient(circle,rgba(187,138,82,0.28)_0%,transparent_70%)]"
          />

          {/* Top subtle structural accent line (10% #BB8A52) */}
          <div className="relative z-10 w-full max-w-md flex items-center justify-center pt-2">
            <div className="h-1 w-14 rounded-full bg-[#BB8A52]" />
          </div>

          {/* Center focal brand container */}
          <motion.div
            initial={effectiveMode === 'minimal' ? false : { opacity: 0, y: 12, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={getTransitionForMode(effectiveMode, 'long', true)}
            className="relative z-10 w-full max-w-md my-auto py-8 flex flex-col items-center text-center gap-6"
          >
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
              <div className="w-full rounded-xl bg-[#0C3B2E]/90 backdrop-blur-md border border-[#BB8A52]/60 p-4 space-y-3 text-left">
                <div className="text-xs font-semibold text-[#F4D5AE]">
                  Gagal Menyiapkan Sesi Aplikasi
                </div>
                <p className="text-xs text-white/90 break-words">{error}</p>
                {onRetry && (
                  <MotionButton
                    type="button"
                    onClick={onRetry}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#BB8A52] text-white text-xs font-semibold hover:bg-[#A67843] transition-colors"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Coba Lagi
                  </MotionButton>
                )}
              </div>
            ) : (
              <LoadingIndicator label={phaseLabel} tone="light" size="md" className="pt-2" />
            )}
          </motion.div>

          {/* Bottom attribution */}
          <footer className="relative z-10 text-[11px] text-white/80 text-center">
            Smart Mushroom Farm &amp; Business Intelligence Platform
          </footer>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

