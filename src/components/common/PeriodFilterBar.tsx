import React, { useMemo, useState } from 'react';
import { Calendar, ChevronLeft, ChevronRight, RotateCcw } from 'lucide-react';
import {
  createDefaultPeriodFilter,
  getAvailableCycles,
  resolvePeriodRange,
  stepPeriodAnchor,
} from '../../lib/periodFilterEngine';
import { useMotionSettings } from '../../context/MotionContext';
import type { BaglogBatch, PeriodFilterState, PeriodPreset } from '../../types/farmo';
import { MotionDropdown } from '../motion/MotionPrimitives';
import { SearchableDropdown } from '../shared/SearchableDropdown';

interface PeriodFilterBarProps {
  value: PeriodFilterState;
  onChange: (next: PeriodFilterState) => void;
  baglogs: BaglogBatch[];
}

const PRESETS: Array<{ id: PeriodPreset; label: string }> = [
  { id: 'day', label: 'Hari' },
  { id: 'week', label: 'Minggu' },
  { id: 'month', label: 'Bulan' },
  { id: 'year', label: 'Tahun' },
  { id: 'cycle', label: 'Siklus' },
  { id: 'custom', label: 'Periode Kustom' },
];

export function PeriodFilterBar({ value, onChange, baglogs }: PeriodFilterBarProps) {
  const { haptic } = useMotionSettings();
  const [customOpen, setCustomOpen] = useState(false);
  const [draftStart, setDraftStart] = useState(value.customStart);
  const [draftEnd, setDraftEnd] = useState(value.customEnd);

  const cycles = useMemo(() => getAvailableCycles(baglogs), [baglogs]);
  const resolved = useMemo(() => resolvePeriodRange(value, baglogs), [value, baglogs]);

  return (
    <div className="bg-white/95 dark:bg-[#0D1E17]/95 backdrop-blur-md border border-[#E2E8E3] dark:border-[#1B3529] rounded-2xl p-3.5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {/* Preset Switcher */}
        <div className="flex flex-wrap items-center gap-1 p-1 bg-[#EFF3F0] dark:bg-[#13281F] rounded-full">
          {PRESETS.map((p) => {
            const active = value.preset === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  haptic('selection');
                  if (p.id === 'custom') {
                    setDraftStart(value.customStart || resolved.startDate);
                    setDraftEnd(value.customEnd || resolved.endDate);
                    setCustomOpen(true);
                  } else {
                    setCustomOpen(false);
                  }
                  onChange({
                    ...value,
                    preset: p.id,
                    cycleKey: p.id === 'cycle' && !value.cycleKey && cycles[0] ? cycles[0].key : value.cycleKey,
                  });
                }}
                className={`px-3.5 py-1.5 text-xs font-medium rounded-full transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#0C3B2E] text-white shadow-sm'
                    : 'text-[#44544A] dark:text-[#96AEA0] hover:text-[#0C3B2E] dark:hover:text-[#EAF3ED]'
                }`}
              >
                {p.label}
              </button>
            );
          })}
        </div>

        {/* Navigation & Context Controls */}
        <div className="flex flex-wrap items-center gap-2 text-xs relative">
          {value.preset === 'week' && (
            <div className="w-44">
              <SearchableDropdown
                size="sm"
                value={String(value.weekStartsOn)}
                onChange={(v) => onChange({ ...value, weekStartsOn: Number(v) as 0 | 1 })}
                options={[
                  { value: '1', label: 'Minggu mulai Senin' },
                  { value: '0', label: 'Minggu mulai Minggu' },
                ]}
                searchPlaceholder="Cari awal minggu..."
                ariaLabel="Awal Minggu"
              />
            </div>
          )}

          {value.preset === 'cycle' && (
            <div className="w-56">
              <SearchableDropdown
                size="sm"
                value={value.cycleKey}
                onChange={(v) => onChange({ ...value, cycleKey: v })}
                options={
                  cycles.length === 0
                    ? [{ value: '', label: 'Siklus Operasional (30 Hari)' }]
                    : cycles.map((c) => ({ value: c.key, label: c.label }))
                }
                placeholder="Pilih Siklus Baglog"
                searchPlaceholder="Cari siklus baglog..."
                ariaLabel="Pilih Siklus Baglog"
              />
            </div>
          )}

          {value.preset !== 'cycle' && value.preset !== 'custom' && (
            <input
              type="date"
              value={value.anchorDate}
              onChange={(e) => {
                if (e.target.value) onChange({ ...value, anchorDate: e.target.value });
              }}
              aria-label="Tanggal Referensi Periode"
              className="px-3 py-1.5 rounded-full border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono text-xs"
            />
          )}

          {value.preset === 'custom' && (
            <button
              type="button"
              onClick={() => {
                setDraftStart(value.customStart);
                setDraftEnd(value.customEnd);
                setCustomOpen((o) => !o);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#0C3B2E] text-[#0C3B2E] dark:text-[#86C390] font-mono text-xs"
            >
              <Calendar className="w-3.5 h-3.5" />
              {resolved.startDate} – {resolved.endDate}
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              haptic('tap');
              onChange(stepPeriodAnchor(value, -1));
            }}
            title="Periode Sebelumnya"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#D4DFD7] dark:border-[#244435] hover:bg-[#EFF3F0] dark:hover:bg-[#152B21]"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            Periode Sebelumnya
          </button>

          <button
            type="button"
            onClick={() => {
              haptic('tap');
              onChange(stepPeriodAnchor(value, 1));
            }}
            title="Periode Berikutnya"
            className="p-1.5 rounded-lg border border-[#D4DFD7] dark:border-[#244435] hover:bg-[#EFF3F0] dark:hover:bg-[#152B21]"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => {
              haptic('selection');
              setCustomOpen(false);
              onChange(createDefaultPeriodFilter());
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#D4DFD7] dark:border-[#244435] text-[#5B6D62] hover:text-[#0C3B2E] dark:hover:text-[#EAF3ED]"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset
          </button>

          {/* Dual-date Calendar Range Picker Popover */}
          <MotionDropdown
            open={customOpen}
            className="absolute right-0 top-10 w-80 bg-white dark:bg-[#0D1E17] border border-[#D4DFD7] dark:border-[#244435] rounded-xl shadow-2xl p-4 z-30 space-y-3"
          >
            <div className="font-semibold text-xs text-[#0C3B2E] dark:text-[#EAF3ED]">
              Pilih Rentang Tanggal Kustom
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] text-[#5B6D62] mb-1">Tanggal Mulai</label>
                <input
                  type="date"
                  value={draftStart}
                  onChange={(e) => setDraftStart(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#5B6D62] mb-1">Tanggal Akhir</label>
                <input
                  type="date"
                  value={draftEnd}
                  onChange={(e) => setDraftEnd(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono text-xs"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setCustomOpen(false)}
                className="px-3 py-1.5 rounded-lg border border-[#D4DFD7] dark:border-[#244435] text-xs"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!draftStart || !draftEnd) return;
                  haptic('success');
                  onChange({
                    ...value,
                    preset: 'custom',
                    customStart: draftStart <= draftEnd ? draftStart : draftEnd,
                    customEnd: draftStart <= draftEnd ? draftEnd : draftStart,
                  });
                  setCustomOpen(false);
                }}
                className="px-3 py-1.5 rounded-lg bg-[#0C3B2E] text-white text-xs font-semibold"
              >
                Terapkan
              </button>
            </div>
          </MotionDropdown>
        </div>
      </div>

      {/* Active Period & Comparison Summary Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#EBF0EC] dark:border-[#183025] text-[11px] text-[#5B6D62] dark:text-[#96AEA0]">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">
            Periode Aktif: {resolved.label}
          </span>
          <span className="font-mono">
            ({resolved.startDate} → {resolved.endDate})
          </span>
        </div>
        <div className="flex items-center gap-3">
          <span>
            Pembanding: <strong className="text-[#111C17] dark:text-[#EDF3EF]">{resolved.comparisonLabel}</strong>
          </span>
          <span className="font-mono text-[#6D9773]">
            {resolved.isCycleBased ? 'Basis: Siklus Budidaya' : 'Basis: Kalender'}
          </span>
        </div>
      </div>
    </div>
  );
}
