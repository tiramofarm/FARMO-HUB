import React from 'react';
import { motion } from 'motion/react';
import { useMotionSettings } from '../../context/MotionContext';

export type FarmoAiStatus =
  | 'idle'
  | 'processing'
  | 'analyzing_finance'
  | 'analyzing_production'
  | 'generating_report'
  | 'completed';

const STATUS_META: Record<
  FarmoAiStatus,
  {
    title: string;
    subtitle: string;
    speed: number;
    amplitude: number;
  }
> = {
  idle: {
    title: 'FARMO AI Intelligence Ready',
    subtitle: 'Siap menganalisis data produksi, kumbung & keuangan perusahaan',
    speed: 3.6,
    amplitude: 0.36,
  },
  processing: {
    title: 'Memproses Konteks Tenant...',
    subtitle: 'Menyelaraskan metrik operasional & akuntansi terbaru',
    speed: 1.25,
    amplitude: 0.85,
  },
  analyzing_finance: {
    title: 'Menganalisis Kinerja Keuangan & Margin...',
    subtitle: 'Menghitung Cost/KG, OPEX, CAPEX & arus kas bersih',
    speed: 1.05,
    amplitude: 0.95,
  },
  analyzing_production: {
    title: 'Mengevaluasi Panen, Baglog & Iklim...',
    subtitle: 'Mendeteksi anomali suhu/RH dan efisiensi kumbung',
    speed: 1.15,
    amplitude: 0.9,
  },
  generating_report: {
    title: 'Menyusun Rekomendasi & Laporan Eksekutif...',
    subtitle: 'Merangkum temuan berbasis data nyata FARMO HUB',
    speed: 1.35,
    amplitude: 0.88,
  },
  completed: {
    title: 'Analisis Selesai',
    subtitle: 'Rekomendasi berbasis data siap ditinjau di bawah ini',
    speed: 2.8,
    amplitude: 0.5,
  },
};

const BANDS = [
  { color: '#6D9773', base: 0.42, peak: 0.92, delay: 0.0 },
  { color: '#86C390', base: 0.55, peak: 1.0, delay: 0.12 },
  { color: '#BB8A52', base: 0.48, peak: 0.95, delay: 0.24 },
  { color: '#6D9773', base: 0.62, peak: 0.98, delay: 0.36 },
  { color: '#E2B279', base: 0.38, peak: 0.88, delay: 0.48 },
  { color: '#6D9773', base: 0.58, peak: 1.0, delay: 0.6 },
  { color: '#BB8A52', base: 0.45, peak: 0.9, delay: 0.72 },
  { color: '#86C390', base: 0.5, peak: 0.94, delay: 0.84 },
  { color: '#6D9773', base: 0.4, peak: 0.86, delay: 0.96 },
];

export function FarmoAiWaveform({
  status = 'idle',
  className = '',
}: {
  status?: FarmoAiStatus;
  className?: string;
}) {
  const { effectiveMode } = useMotionSettings();
  const meta = STATUS_META[status];
  const isBusy =
    status === 'processing' ||
    status === 'analyzing_finance' ||
    status === 'analyzing_production' ||
    status === 'generating_report';

  return (
    <div
      className={`relative overflow-hidden rounded-2xl border border-[#D4DFD7] dark:border-[#1E3B2D] bg-gradient-to-r from-[#0C3B2E] via-[#124938] to-[#1A5842] text-white p-4 sm:p-5 shadow-md ${className}`}
    >
      {/* Organic FARMO HUB ambient mesh glow (compositor-only opacity/transform) */}
      <motion.div
        aria-hidden="true"
        animate={
          effectiveMode === 'full'
            ? {
                scale: isBusy ? [1, 1.12, 1] : [1, 1.04, 1],
                opacity: isBusy ? [0.45, 0.75, 0.45] : [0.3, 0.42, 0.3],
              }
            : { opacity: 0.35 }
        }
        transition={{
          duration: meta.speed * 1.4,
          repeat: Infinity,
          ease: 'easeInOut',
        }}
        className="pointer-events-none absolute -top-12 -right-10 w-56 h-56 rounded-full bg-[radial-gradient(circle,rgba(187,138,82,0.55)_0%,rgba(109,151,115,0.28)_50%,transparent_75%)] blur-xl"
      />
      <motion.div
        aria-hidden="true"
        animate={
          effectiveMode === 'full'
            ? {
                scale: isBusy ? [1.06, 0.96, 1.06] : [1, 1.03, 1],
                opacity: isBusy ? [0.4, 0.68, 0.4] : [0.25, 0.36, 0.25],
              }
            : { opacity: 0.3 }
        }
        transition={{
          duration: meta.speed * 1.7,
          repeat: Infinity,
          ease: 'easeInOut',
        }}
        className="pointer-events-none absolute -bottom-14 -left-8 w-52 h-52 rounded-full bg-[radial-gradient(circle,rgba(109,151,115,0.6)_0%,rgba(12,59,46,0.2)_60%,transparent_75%)] blur-xl"
      />

      <div className="relative z-10 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1 min-w-0">
          <div className="text-xs font-bold tracking-tight text-white flex items-center gap-2">
            <span>{meta.title}</span>
          </div>
          <p className="text-[11px] sm:text-xs text-[#DCEBE0] truncate">
            {meta.subtitle}
          </p>
        </div>

        {/* Multi-band FARMO AI organic waveform */}
        <div
          className="flex items-center justify-start sm:justify-end gap-1.5 h-10 shrink-0 px-3 py-1.5 rounded-xl bg-black/20 backdrop-blur-md border border-white/10"
          aria-hidden="true"
        >
          {BANDS.map((band, idx) => {
            const minScale = Math.max(0.22, band.base * meta.amplitude);
            const maxScale = Math.min(1, band.peak * (isBusy ? 1 : meta.amplitude + 0.25));
            return (
              <motion.span
                key={idx}
                style={{
                  backgroundColor: band.color,
                  transformOrigin: 'center',
                }}
                animate={
                  effectiveMode === 'full'
                    ? {
                        scaleY: [minScale, maxScale, minScale * 0.85, minScale],
                      }
                    : {
                        scaleY: isBusy ? 0.72 : 0.42,
                      }
                }
                transition={
                  effectiveMode === 'full'
                    ? {
                        duration: meta.speed,
                        repeat: Infinity,
                        ease: 'easeInOut',
                        delay: band.delay * 0.45,
                      }
                    : { duration: 0.2 }
                }
                className="w-1.5 h-7 rounded-full"
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}
