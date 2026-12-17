import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpDown,
  Calendar,
  Check,
  ChevronDown,
  RotateCcw,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { useMotionSettings } from '../../context/MotionContext';
import { MotionDropdown } from '../motion/MotionPrimitives';

export interface ToolbarOption {
  value: string;
  label: string;
  meta?: string;
}

export interface ToolbarFilterConfig {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  allLabel?: string;
  options: ToolbarOption[];
}

export interface SortOption {
  value: string;
  label: string;
}

export const DEFAULT_SORT_OPTIONS: SortOption[] = [
  { value: 'default', label: 'Urutan Default' },
  { value: 'newest', label: 'Terbaru' },
  { value: 'oldest', label: 'Terlama' },
  { value: 'name_asc', label: 'Nama A–Z' },
  { value: 'name_desc', label: 'Nama Z–A' },
  { value: 'value_desc', label: 'Nilai Tertinggi' },
  { value: 'value_asc', label: 'Nilai Terendah' },
  { value: 'code_asc', label: 'Kode A–Z' },
  { value: 'status', label: 'Status' },
];

interface CompactDropdownProps {
  label: string;
  value: string;
  options: ToolbarOption[];
  onChange: (val: string) => void;
  icon?: React.ReactNode;
  allLabel?: string;
  alignRight?: boolean;
  ariaLabel?: string;
}

/**
 * Custom dropdown strictly capped at max 3 visible items (~114px) with internal scroll,
 * plus inline search box whenever options exceed 6 entries.
 */
function CompactScrollDropdown({
  label,
  value,
  options,
  onChange,
  icon,
  allLabel,
  alignRight = false,
  ariaLabel,
}: CompactDropdownProps) {
  const { haptic } = useMotionSettings();
  const [open, setOpen] = useState(false);
  const [innerQuery, setInnerQuery] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const allOptions = useMemo<ToolbarOption[]>(() => {
    if (!allLabel) return options;
    return [{ value: 'all', label: allLabel }, ...options];
  }, [allLabel, options]);

  const filtered = useMemo(() => {
    const q = innerQuery.trim().toLowerCase();
    if (!q) return allOptions;
    return allOptions.filter(
      (o) =>
        o.label.toLowerCase().includes(q) ||
        (o.meta || '').toLowerCase().includes(q),
    );
  }, [allOptions, innerQuery]);

  const selectedLabel =
    allOptions.find((o) => o.value === value)?.label || allLabel || label;

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        aria-label={ariaLabel || label}
        aria-expanded={open}
        onClick={() => {
          haptic('selection');
          setOpen((v) => !v);
          setInnerQuery('');
        }}
        className={`w-full inline-flex items-center justify-between gap-2 px-3 py-2 rounded-lg border text-xs transition-colors ${
          value !== 'all' && value !== 'default'
            ? 'border-[#0C3B2E] bg-[#EAF2EC]/70 dark:bg-[#142B21] text-[#0C3B2E] dark:text-[#EAF3ED] font-medium'
            : 'border-[#D4DFD7] dark:border-[#244435] bg-white dark:bg-[#0D1E17] text-[#111C17] dark:text-[#EDF3EF]'
        }`}
      >
        <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
          {icon}
          <span className="truncate">{selectedLabel}</span>
        </span>
        <ChevronDown className={`w-3.5 h-3.5 shrink-0 text-[#5B6D62] transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      <MotionDropdown
        open={open}
        className={`absolute ${alignRight ? 'right-0' : 'left-0'} mt-1.5 min-w-[210px] w-full max-w-[280px] bg-white dark:bg-[#0D1E17] border border-[#D4DFD7] dark:border-[#244435] rounded-xl shadow-2xl z-30 p-1.5 space-y-1`}
      >
        {allOptions.length > 6 && (
          <div className="relative px-1 pt-0.5 pb-1 border-b border-[#EBF0EC] dark:border-[#183025]">
            <Search className="w-3 h-3 absolute left-2.5 top-2.5 text-[#5B6D62]" />
            <input
              value={innerQuery}
              onChange={(e) => setInnerQuery(e.target.value)}
              placeholder={`Cari ${label.toLowerCase()}...`}
              className="w-full pl-7 pr-2 py-1 text-[11px] rounded-md border border-[#DCE6DE] dark:border-[#214132] bg-transparent focus:outline-none focus:border-[#6D9773]"
            />
          </div>
        )}

        {/* Strictly max 3 visible items (~38px each = 114px) with internal scroll */}
        <div className="max-h-[114px] overflow-y-auto overscroll-contain farmo-momentum-scroll divide-y divide-[#F3F6F4] dark:divide-[#152B21]">
          {filtered.length === 0 ? (
            <div className="px-2.5 py-2 text-[11px] text-[#5B6D62] text-center">
              Tidak ada opsi cocok
            </div>
          ) : (
            filtered.map((opt) => {
              const active = opt.value === value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => {
                    haptic('selection');
                    onChange(opt.value);
                    setOpen(false);
                  }}
                  className={`w-full h-[36px] px-2.5 flex items-center justify-between gap-2 text-left text-xs rounded-md transition-colors ${
                    active
                      ? 'bg-[#EAF2EC] dark:bg-[#142B21] text-[#0C3B2E] dark:text-[#86C390] font-semibold'
                      : 'text-[#111C17] dark:text-[#EDF3EF] hover:bg-[#F4F7F5] dark:hover:bg-[#12261D]'
                  }`}
                >
                  <span className="truncate">{opt.label}</span>
                  {active && <Check className="w-3.5 h-3.5 shrink-0 text-[#16794B] dark:text-[#7FD19C]" />}
                </button>
              );
            })
          )}
        </div>
      </MotionDropdown>
    </div>
  );
}

interface AdvancedTableToolbarProps {
  searchQuery: string;
  onSearchChange: (val: string) => void;
  searchPlaceholder?: string;
  sortValue: string;
  onSortChange: (val: string) => void;
  sortOptions?: SortOption[];
  filters?: ToolbarFilterConfig[];
  dateRange?: {
    startDate: string;
    endDate: string;
    onStartDateChange: (val: string) => void;
    onEndDateChange: (val: string) => void;
  };
  onResetFilters: () => void;
  totalCount: number;
  filteredCount: number;
  entityLabel?: string;
  extraRightSlot?: React.ReactNode;
}

export function AdvancedTableToolbar({
  searchQuery,
  onSearchChange,
  searchPlaceholder = 'Cari kode atau nama...',
  sortValue,
  onSortChange,
  sortOptions = DEFAULT_SORT_OPTIONS,
  filters = [],
  dateRange,
  onResetFilters,
  totalCount,
  filteredCount,
  entityLabel = 'data',
  extraRightSlot,
}: AdvancedTableToolbarProps) {
  const { haptic } = useMotionSettings();
  const [draftSearch, setDraftSearch] = useState(searchQuery);

  useEffect(() => {
    setDraftSearch(searchQuery);
  }, [searchQuery]);

  // 200ms debounced real-time filtering without requiring Enter
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (draftSearch !== searchQuery) {
        onSearchChange(draftSearch);
      }
    }, 200);
    return () => window.clearTimeout(timer);
  }, [draftSearch, searchQuery, onSearchChange]);

  const dateInvalid =
    Boolean(dateRange?.startDate && dateRange?.endDate && dateRange.startDate > dateRange.endDate);

  const hasActiveFilters =
    Boolean(draftSearch.trim()) ||
    sortValue !== (sortOptions[0]?.value || 'default') ||
    filters.some((f) => f.value !== 'all') ||
    Boolean(dateRange?.startDate) ||
    Boolean(dateRange?.endDate);

  return (
    <div className="rounded-xl border border-[#E2E8E3] dark:border-[#1B3529] bg-[#FAFBF9] dark:bg-[#0B1913] p-3.5 space-y-3 text-xs">
      {/* Top Row: Left Search Input & Right Sort Dropdown */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="relative flex-1 max-w-md">
          <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-[#5B6D62] pointer-events-none" />
          <input
            type="text"
            value={draftSearch}
            onChange={(e) => setDraftSearch(e.target.value)}
            placeholder={searchPlaceholder}
            aria-label={searchPlaceholder}
            className="w-full pl-8 pr-8 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-white dark:bg-[#0D1E17] text-xs farmo-input-focus"
          />
          {draftSearch && (
            <button
              type="button"
              onClick={() => {
                haptic('tap');
                setDraftSearch('');
                onSearchChange('');
              }}
              aria-label="Hapus pencarian"
              className="absolute right-2.5 top-2 p-0.5 rounded hover:bg-[#EFF3F0] dark:hover:bg-[#152B21] text-[#5B6D62]"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {extraRightSlot}
          <div className="w-48">
            <CompactScrollDropdown
              label="Urutkan"
              value={sortValue}
              options={sortOptions}
              onChange={onSortChange}
              alignRight
              ariaLabel="Urutkan data"
              icon={<ArrowUpDown className="w-3.5 h-3.5 text-[#6D9773] shrink-0" />}
            />
          </div>
        </div>
      </div>

      {/* Filter Row: Master Data Dropdowns + Date Range + Reset Filter */}
      {(filters.length > 0 || dateRange) && (
        <div className="pt-2.5 border-t border-[#E6EDE8] dark:border-[#183025] space-y-2.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 items-end">
            {filters.map((flt) => (
              <div key={flt.id}>
                <label className="block text-[11px] font-medium text-[#5B6D62] dark:text-[#96AEA0] mb-1">
                  {flt.label}
                </label>
                <CompactScrollDropdown
                  label={flt.label}
                  value={flt.value}
                  options={flt.options}
                  allLabel={flt.allLabel || `Semua ${flt.label}`}
                  onChange={flt.onChange}
                  icon={<SlidersHorizontal className="w-3 h-3 text-[#6D9773] shrink-0" />}
                />
              </div>
            ))}

            {dateRange && (
              <div className="sm:col-span-2 grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-medium text-[#5B6D62] dark:text-[#96AEA0] mb-1">
                    Dari Tanggal
                  </label>
                  <div className="relative">
                    <Calendar className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-[#5B6D62] pointer-events-none" />
                    <input
                      type="date"
                      value={dateRange.startDate}
                      onChange={(e) => dateRange.onStartDateChange(e.target.value)}
                      aria-label="Dari Tanggal"
                      className="w-full pl-8 pr-2 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-white dark:bg-[#0D1E17] font-mono text-xs"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-[#5B6D62] dark:text-[#96AEA0] mb-1">
                    Sampai Tanggal
                  </label>
                  <div className="relative">
                    <Calendar className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-[#5B6D62] pointer-events-none" />
                    <input
                      type="date"
                      value={dateRange.endDate}
                      onChange={(e) => dateRange.onEndDateChange(e.target.value)}
                      aria-label="Sampai Tanggal"
                      className="w-full pl-8 pr-2 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-white dark:bg-[#0D1E17] font-mono text-xs"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>

          {dateInvalid && (
            <div className="text-[11px] text-red-600 dark:text-red-400 font-medium">
              Validasi rentang tanggal: "Dari Tanggal" tidak boleh melebihi "Sampai Tanggal".
            </div>
          )}
        </div>
      )}

      {/* Footer Status Strip: Count Indicator + Bottom-Right Reset Filter */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-[#5B6D62] dark:text-[#96AEA0]">
        <div>
          Menampilkan{' '}
          <strong className="font-mono text-[#0C3B2E] dark:text-[#EAF3ED]">
            {filteredCount}
          </strong>{' '}
          dari{' '}
          <strong className="font-mono text-[#0C3B2E] dark:text-[#EAF3ED]">
            {totalCount}
          </strong>{' '}
          {entityLabel}
        </div>

        <button
          type="button"
          onClick={() => {
            haptic('selection');
            setDraftSearch('');
            onResetFilters();
          }}
          disabled={!hasActiveFilters}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-[#D4DFD7] dark:border-[#244435] bg-white dark:bg-[#0D1E17] text-[#44544A] dark:text-[#96AEA0] hover:text-[#0C3B2E] dark:hover:text-[#EAF3ED] disabled:opacity-45 font-medium"
        >
          <RotateCcw className="w-3 h-3" />
          Reset Filter
        </button>
      </div>
    </div>
  );
}
