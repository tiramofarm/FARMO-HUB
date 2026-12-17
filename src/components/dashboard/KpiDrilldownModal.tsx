import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowRight, Search, X } from 'lucide-react';
import { MOTION_PRESETS } from '../../config/motion';
import { useMotionSettings } from '../../context/MotionContext';
import { MACOS_GLASS } from '../../styles/designTokens';
import { MACOS_TRANSITIONS } from '../../styles/motionTokens';
import { SearchableDropdown, type SearchableDropdownOption } from '../shared/SearchableDropdown';

export interface KpiBreakdownRow {
  label: string;
  value: string;
  muted?: boolean;
  isTotal?: boolean;
}

export interface KpiDetailRow {
  id: string;
  date: string;
  ref: string;
  title: string;
  subtitle?: string;
  badge?: string;
  amount: number;
  amountLabel: string;
}

export interface KpiDrilldownData {
  id: string;
  layoutId?: string;
  returnFocusTo?: HTMLElement | null;
  title: string;
  subtitle?: string;
  heroValue: string;
  heroLabel?: string;
  periodLabel: string;
  previousValueLabel?: string;
  deltaPct?: number | null;
  formulaNote?: string;
  breakdownTitle?: string;
  breakdown: KpiBreakdownRow[];
  rows?: KpiDetailRow[];
  rowsTitle?: string;
  ctaLabel?: string;
  onCtaClick?: () => void;
  extraActions?: React.ReactNode;
}

const SORT_OPTIONS: SearchableDropdownOption[] = [
  { value: 'newest', label: 'Terbaru' },
  { value: 'value_desc', label: 'Nilai Tertinggi' },
  { value: 'value_asc', label: 'Nilai Terendah' },
];

export function KpiHeroMetric({
  heroLabel = 'Nilai Utama Periode Aktif',
  heroValue,
  periodLabel,
  previousValueLabel,
  deltaPct,
  formulaNote,
}: {
  heroLabel?: string;
  heroValue: string;
  periodLabel: string;
  previousValueLabel?: string;
  deltaPct?: number | null;
  formulaNote?: string;
}) {
  return (
    <div className="rounded-2xl bg-[#F4F7F5] dark:bg-[#11241B] border border-[#E2E8E3] dark:border-[#1C372A] p-4 sm:p-5 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-medium text-[#5B6D62] dark:text-[#96AEA0]">
          {heroLabel}
        </span>
        <span className="text-[11px] font-medium text-[#5B6D62] dark:text-[#96AEA0]">
          Periode: <strong className="text-[#0C3B2E] dark:text-[#EAF3ED]">{periodLabel}</strong>
        </span>
      </div>

      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <div className="text-2xl sm:text-3xl font-bold tabular-nums tracking-[-0.03em] text-[#0C3B2E] dark:text-[#86C390]">
          {heroValue}
        </div>
        {(previousValueLabel || (deltaPct !== undefined && deltaPct !== null)) && (
          <div className="text-xs text-[#5B6D62] dark:text-[#96AEA0] tabular-nums">
            {previousValueLabel && <span>Pembanding: {previousValueLabel}</span>}
            {deltaPct !== undefined && deltaPct !== null && (
              <span
                className={`ml-1.5 font-semibold ${
                  deltaPct >= 0
                    ? 'text-[#16794B] dark:text-[#7FD19C]'
                    : 'text-[#C2593F] dark:text-red-400'
                }`}
              >
                ({deltaPct >= 0 ? '+' : ''}
                {deltaPct.toFixed(1)}%)
              </span>
            )}
          </div>
        )}
      </div>

      {formulaNote && (
        <p className="pt-1 text-[11px] text-[#5B6D62] dark:text-[#96AEA0] leading-relaxed border-t border-[#E6EDE8] dark:border-[#1A3327]">
          {formulaNote}
        </p>
      )}
    </div>
  );
}

export function KpiBreakdownList({
  title = 'Rincian Komponen & Rekonsiliasi',
  rows,
}: {
  title?: string;
  rows: KpiBreakdownRow[];
}) {
  if (rows.length === 0) return null;
  return (
    <div className="rounded-2xl border border-[#E2E8E3] dark:border-[#1B3529] bg-white dark:bg-[#0D1E17] overflow-hidden">
      <div className="px-4 py-2.5 bg-[#FAFBF9] dark:bg-[#0B1913] border-b border-[#EBF0EC] dark:border-[#183025] text-xs font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">
        {title}
      </div>
      <div className="divide-y divide-[#EBF0EC] dark:divide-[#183025] text-xs">
        {rows.map((r, idx) => (
          <div
            key={`${r.label}-${idx}`}
            className={`px-4 py-2.5 flex items-center justify-between gap-4 ${
              r.isTotal
                ? 'bg-[#F6F9F7] dark:bg-[#11241B] font-bold text-[#0C3B2E] dark:text-[#86C390]'
                : r.muted
                  ? 'text-[#6B7E72] dark:text-[#849B8D]'
                  : 'text-[#1D3228] dark:text-[#E2ECE6]'
            }`}
          >
            <span className="min-w-0 break-words">{r.label}</span>
            <span className="font-mono tabular-nums font-semibold text-right shrink-0">
              {r.value}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function KpiDetailTable({
  title = 'Sumber Data & Transaksi Terkait',
  rows,
}: {
  title?: string;
  rows: KpiDetailRow[];
}) {
  const [query, setQuery] = useState('');
  const [sortBy, setSortBy] = useState<'newest' | 'value_desc' | 'value_asc'>('newest');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? rows.filter(
          (r) =>
            r.title.toLowerCase().includes(q) ||
            r.ref.toLowerCase().includes(q) ||
            (r.subtitle || '').toLowerCase().includes(q) ||
            (r.badge || '').toLowerCase().includes(q),
        )
      : rows;

    return [...list].sort((a, b) => {
      if (sortBy === 'value_desc') return Math.abs(b.amount) - Math.abs(a.amount);
      if (sortBy === 'value_asc') return Math.abs(a.amount) - Math.abs(b.amount);
      return b.date.localeCompare(a.date);
    });
  }, [rows, query, sortBy]);

  return (
    <div className="space-y-2.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">
          {title} ({filtered.length} / {rows.length})
        </div>
        {rows.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-3 top-2 text-[#5B6D62]" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Cari rincian..."
                aria-label="Cari rincian sumber data"
                className="pl-8 pr-3 py-1.5 rounded-full border border-[#D4DFD7] dark:border-[#244435] bg-white dark:bg-[#0D1E17] text-xs w-44 focus:outline-none focus:border-[#6D9773]"
              />
            </div>
            <SearchableDropdown
              size="sm"
              value={sortBy}
              onChange={(v) => setSortBy(v as 'newest' | 'value_desc' | 'value_asc')}
              options={SORT_OPTIONS}
              placeholder="Urutkan"
              searchPlaceholder="Cari urutan..."
              ariaLabel="Urutkan rincian"
              className="w-40"
              menuMinWidth={180}
            />
          </div>
        )}
      </div>

      {filtered.length === 0 ? (
        <div className="py-7 text-center rounded-2xl border border-dashed border-[#D4DFD7] dark:border-[#244435] text-[#5B6D62] dark:text-[#96AEA0]">
          Belum ada catatan sumber data pada periode atau filter ini.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-[#E2E8E3] dark:border-[#1B3529]">
          <table className="w-full text-xs text-left">
            <thead className="bg-[#FAFBF9] dark:bg-[#0B1913] text-[#5B6D62] dark:text-[#96AEA0] border-b border-[#EBF0EC] dark:border-[#183025]">
              <tr>
                <th className="py-2 px-3">Tanggal / Ref</th>
                <th className="py-2 px-3">Uraian</th>
                <th className="py-2 px-3">Status</th>
                <th className="py-2 px-3 text-right">Nilai</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EBF0EC] dark:divide-[#183025] bg-white dark:bg-[#0D1E17]">
              {filtered.slice(0, 60).map((r) => (
                <tr key={r.id} className="hover:bg-[#F7FAF8] dark:hover:bg-[#10221A]">
                  <td className="py-2 px-3 font-mono whitespace-nowrap">
                    <div className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">{r.ref}</div>
                    <div className="text-[11px] text-[#5B6D62]">{r.date}</div>
                  </td>
                  <td className="py-2 px-3">
                    <div className="font-medium text-[#111C17] dark:text-[#EDF3EF]">{r.title}</div>
                    {r.subtitle && (
                      <div className="text-[11px] text-[#5B6D62] dark:text-[#96AEA0] truncate max-w-[320px]">
                        {r.subtitle}
                      </div>
                    )}
                  </td>
                  <td className="py-2 px-3 uppercase font-mono text-[11px] text-[#5B6D62] dark:text-[#96AEA0] whitespace-nowrap">
                    {r.badge || '-'}
                  </td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold whitespace-nowrap">
                    {r.amountLabel}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function KpiActionFooter({
  onClose,
  ctaLabel,
  onCtaClick,
  extraActions,
}: {
  onClose: () => void;
  ctaLabel?: string;
  onCtaClick?: () => void;
  extraActions?: React.ReactNode;
}) {
  return (
    <div className="shrink-0 px-6 py-4 border-t border-[#EBF0EC] dark:border-[#183025] bg-white/95 dark:bg-[#0D1E17]/95 flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-wrap items-center gap-2">{extraActions}</div>
      <div className="flex items-center gap-2.5 ml-auto">
        <button
          type="button"
          onClick={onClose}
          className="px-4 py-2 rounded-full border border-[#D4DFD7] dark:border-[#244435] text-xs font-medium text-[#44544A] dark:text-[#C8D7CD] hover:bg-[#F3F6F4] dark:hover:bg-[#152B21] transition-colors"
        >
          Tutup
        </button>
        {ctaLabel && onCtaClick && (
          <button
            type="button"
            onClick={() => {
              onClose();
              onCtaClick();
            }}
            className="inline-flex items-center gap-1.5 px-5 py-2 rounded-full bg-[#0C3B2E] hover:bg-[#145240] text-white text-xs font-semibold transition-colors"
          >
            <span>{ctaLabel}</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}

export function KpiDrilldownModal({
  data,
  onClose,
}: {
  data: KpiDrilldownData | null;
  onClose: () => void;
}) {
  const { effectiveMode } = useMotionSettings();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const open = Boolean(data);

  useEffect(() => {
    if (!open || !data) return;
    previousFocusRef.current =
      data.returnFocusTo ?? (document.activeElement as HTMLElement | null);

    const prevCount = Number(document.body.dataset.farmoModalCount || '0');
    document.body.dataset.farmoModalCount = String(prevCount + 1);
    if (prevCount === 0) {
      document.body.style.overflow = 'hidden';
    }

    const focusTimer = window.setTimeout(() => {
      dialogRef.current?.focus({ preventScroll: true });
    }, 16);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
        return;
      }
      if (e.key === 'Tab' && dialogRef.current) {
        const focusable = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ),
        ).filter((el) => el.offsetParent !== null);
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('keydown', onKeyDown);
      const currCount = Math.max(0, Number(document.body.dataset.farmoModalCount || '1') - 1);
      document.body.dataset.farmoModalCount = String(currCount);
      if (currCount === 0) {
        document.body.style.overflow = '';
      }
      const prev = previousFocusRef.current;
      if (prev && typeof prev.focus === 'function') {
        window.requestAnimationFrame(() => prev.focus({ preventScroll: true }));
      }
    };
  }, [open, data, onClose]);

  const useHeroLayout = Boolean(effectiveMode === 'full' && data?.layoutId);
  const backdropTransition =
    effectiveMode === 'minimal' ? { duration: 0.01 } : MACOS_TRANSITIONS.backdrop;
  const dialogTransition =
    effectiveMode === 'minimal'
      ? { duration: 0.01 }
      : useHeroLayout
        ? MACOS_TRANSITIONS.heroMorph
        : MACOS_TRANSITIONS.modal;

  return (
    <AnimatePresence initial={false}>
      {data && (
        <motion.div
          key="kpi-drilldown-backdrop"
          initial={effectiveMode === 'minimal' ? false : MOTION_PRESETS.modalBackdrop.initial}
          animate={MOTION_PRESETS.modalBackdrop.animate}
          exit={MOTION_PRESETS.modalBackdrop.exit}
          transition={backdropTransition}
          onClick={onClose}
          className={`fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-5 ${MACOS_GLASS.backdrop}`}
        >
          <motion.div
            ref={dialogRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label={data.title}
            layoutId={useHeroLayout ? data.layoutId : undefined}
            onClick={(e) => e.stopPropagation()}
            initial={
              effectiveMode === 'minimal'
                ? false
                : useHeroLayout
                  ? { opacity: 0.9 }
                  : MOTION_PRESETS.modalDialog.initial
            }
            animate={useHeroLayout ? { opacity: 1 } : MOTION_PRESETS.modalDialog.animate}
            exit={
              effectiveMode === 'minimal'
                ? { opacity: 0 }
                : useHeroLayout
                  ? { opacity: 0 }
                  : MOTION_PRESETS.modalDialog.exit
            }
            transition={dialogTransition}
            className={`relative w-full max-w-3xl max-h-[93dvh] sm:max-h-[88vh] flex flex-col overflow-hidden rounded-t-3xl sm:rounded-3xl outline-none ${MACOS_GLASS.modalSurface}`}
          >
            {/* Pinned Header */}
            <div className="shrink-0 flex items-start justify-between gap-4 px-6 py-4 border-b border-[#EBF0EC] dark:border-[#183025] bg-white/95 dark:bg-[#0D1E17]/95">
              <div className="min-w-0">
                <h3 className="text-base sm:text-lg font-bold text-[#0C3B2E] dark:text-[#EAF3ED] truncate">
                  {data.title}
                </h3>
                {data.subtitle && (
                  <p className="text-xs text-[#5B6D62] dark:text-[#96AEA0] mt-0.5 line-clamp-2">
                    {data.subtitle}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Tutup detail KPI"
                className="w-8 h-8 inline-flex items-center justify-center rounded-full bg-[#EFF3F0] dark:bg-[#183025] text-[#44544A] dark:text-[#B4C8BC] hover:bg-[#E2E8E3] dark:hover:bg-[#224234] transition-colors shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Internal Scroll Body */}
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain farmo-momentum-scroll farmo-thin-scroll p-6 space-y-5">
              <KpiHeroMetric
                heroLabel={data.heroLabel}
                heroValue={data.heroValue}
                periodLabel={data.periodLabel}
                previousValueLabel={data.previousValueLabel}
                deltaPct={data.deltaPct}
                formulaNote={data.formulaNote}
              />

              <KpiBreakdownList
                title={data.breakdownTitle}
                rows={data.breakdown}
              />

              {data.rows && (
                <KpiDetailTable
                  title={data.rowsTitle}
                  rows={data.rows}
                />
              )}
            </div>

            {/* Pinned Action Footer */}
            <KpiActionFooter
              onClose={onClose}
              ctaLabel={data.ctaLabel}
              onCtaClick={data.onCtaClick}
              extraActions={data.extraActions}
            />
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
