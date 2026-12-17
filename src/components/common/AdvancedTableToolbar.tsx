import React, { useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import { useMotionSettings } from '../../context/MotionContext';
import { SearchableDropdown, type SearchableDropdownOption } from '../shared/SearchableDropdown';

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

  const sortDropdownOptions = useMemo<SearchableDropdownOption[]>(
    () => sortOptions.map((o) => ({ value: o.value, label: o.label })),
    [sortOptions],
  );

  const dateInvalid =
    Boolean(dateRange?.startDate && dateRange?.endDate && dateRange.startDate > dateRange.endDate);

  const hasActiveFilters =
    Boolean(draftSearch.trim()) ||
    sortValue !== (sortOptions[0]?.value || 'default') ||
    filters.some((f) => f.value !== 'all') ||
    Boolean(dateRange?.startDate) ||
    Boolean(dateRange?.endDate);

  return (
    <div className="rounded-2xl border border-[#E2E8E3] dark:border-[#1B3529] bg-[#FAFBF9]/95 dark:bg-[#0B1913]/95 p-3.5 space-y-3 text-xs">
      {/* Top Row: Left Search Input & Right Sort Dropdown */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="relative flex-1 max-w-md">
          <Search className="w-3.5 h-3.5 absolute left-3.5 top-2.5 text-[#5B6D62] pointer-events-none" />
          <input
            type="text"
            value={draftSearch}
            onChange={(e) => setDraftSearch(e.target.value)}
            placeholder={searchPlaceholder}
            aria-label={searchPlaceholder}
            className="w-full pl-9 pr-8 py-2 rounded-full border border-[#D4DFD7] dark:border-[#244435] bg-white dark:bg-[#0D1E17] text-xs farmo-input-focus"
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
              className="absolute right-2.5 top-2 p-0.5 rounded-full hover:bg-[#EFF3F0] dark:hover:bg-[#152B21] text-[#5B6D62]"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {extraRightSlot}
          <div className="w-52">
            <SearchableDropdown
              size="sm"
              value={sortValue}
              onChange={(val) => {
                haptic('selection');
                onSortChange(val);
              }}
              options={sortDropdownOptions}
              placeholder="Urutkan..."
              searchPlaceholder="Cari urutan..."
              ariaLabel="Urutkan data"
            />
          </div>
        </div>
      </div>

      {/* Filter Row: Master Data Dropdowns + Date Range + Reset Filter */}
      {(filters.length > 0 || dateRange) && (
        <div className="pt-2.5 border-t border-[#E6EDE8] dark:border-[#183025] space-y-2.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 items-end">
            {filters.map((flt) => {
              const allLabel = flt.allLabel || `Semua ${flt.label}`;
              const fltOptions: SearchableDropdownOption[] = [
                { value: 'all', label: allLabel },
                ...flt.options.map((o) => ({
                  value: o.value,
                  label: o.label,
                  meta: o.meta,
                })),
              ];
              return (
                <div key={flt.id}>
                  <label className="block text-[11px] font-medium text-[#5B6D62] dark:text-[#96AEA0] mb-1">
                    {flt.label}
                  </label>
                  <SearchableDropdown
                    size="sm"
                    value={flt.value}
                    onChange={(val) => {
                      haptic('selection');
                      flt.onChange(val);
                    }}
                    options={fltOptions}
                    placeholder={allLabel}
                    searchPlaceholder={`Cari ${flt.label.toLowerCase()}...`}
                    ariaLabel={flt.label}
                  />
                </div>
              );
            })}

            {dateRange && (
              <div className="sm:col-span-2 grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-medium text-[#5B6D62] dark:text-[#96AEA0] mb-1">
                    Dari Tanggal
                  </label>
                  <div className="relative">
                    <Calendar className="w-3.5 h-3.5 absolute left-3 top-2.5 text-[#5B6D62] pointer-events-none" />
                    <input
                      type="date"
                      value={dateRange.startDate}
                      onChange={(e) => dateRange.onStartDateChange(e.target.value)}
                      aria-label="Dari Tanggal"
                      className="w-full pl-8 pr-2.5 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-white dark:bg-[#0D1E17] font-mono text-xs"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-[#5B6D62] dark:text-[#96AEA0] mb-1">
                    Sampai Tanggal
                  </label>
                  <div className="relative">
                    <Calendar className="w-3.5 h-3.5 absolute left-3 top-2.5 text-[#5B6D62] pointer-events-none" />
                    <input
                      type="date"
                      value={dateRange.endDate}
                      onChange={(e) => dateRange.onEndDateChange(e.target.value)}
                      aria-label="Sampai Tanggal"
                      className="w-full pl-8 pr-2.5 py-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-white dark:bg-[#0D1E17] font-mono text-xs"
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
          className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full border border-[#D4DFD7] dark:border-[#244435] bg-white dark:bg-[#0D1E17] text-[#44544A] dark:text-[#96AEA0] hover:text-[#0C3B2E] dark:hover:text-[#EAF3ED] disabled:opacity-45 font-medium transition-colors"
        >
          <RotateCcw className="w-3 h-3" />
          Reset Filter
        </button>
      </div>
    </div>
  );
}
