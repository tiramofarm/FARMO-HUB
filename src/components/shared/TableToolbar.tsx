import React from 'react';
import { Plus } from 'lucide-react';
import {
  AdvancedTableToolbar,
  DEFAULT_SORT_OPTIONS,
  type SortOption,
  type ToolbarFilterConfig,
} from '../common/AdvancedTableToolbar';
import { MotionButton } from '../motion/MotionPrimitives';

export type { SortOption, ToolbarFilterConfig };
export { DEFAULT_SORT_OPTIONS };

export interface TableToolbarProps {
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
  addButtonLabel?: string;
  onAddClick?: () => void;
  canAdd?: boolean;
  extraActions?: React.ReactNode;
}

export function TableToolbar({
  addButtonLabel,
  onAddClick,
  canAdd = true,
  extraActions,
  ...toolbarProps
}: TableToolbarProps) {
  const rightSlot =
    (addButtonLabel && onAddClick && canAdd) || extraActions ? (
      <div className="flex flex-wrap items-center gap-2">
        {extraActions}
        {addButtonLabel && onAddClick && canAdd && (
          <MotionButton
            type="button"
            onClick={onAddClick}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#0C3B2E] hover:bg-[#145240] text-white text-xs font-semibold transition-colors whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            {addButtonLabel}
          </MotionButton>
        )}
      </div>
    ) : undefined;

  return <AdvancedTableToolbar {...toolbarProps} extraRightSlot={rightSlot} />;
}
