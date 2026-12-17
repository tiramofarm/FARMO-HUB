import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Edit2, Trash2 } from 'lucide-react';
import { EmptyState, LoadingSkeleton } from '../ui/Primitives';

export interface DataTableColumn<T> {
  key: string;
  label: string;
  align?: 'left' | 'right' | 'center';
  className?: string;
  render: (row: T) => React.ReactNode;
}

export interface DataTableProps<T extends { id?: string }> {
  data: T[];
  columns: DataTableColumn<T>[];
  rowKey?: (row: T, index: number) => string;
  loading?: boolean;
  error?: string | null;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyActionLabel?: string;
  onEmptyAction?: () => void;
  canEdit?: boolean;
  canDelete?: boolean;
  canEditRow?: (row: T) => boolean;
  canDeleteRow?: (row: T) => boolean;
  onEdit?: (row: T) => void;
  onDelete?: (row: T) => void;
  renderExtraActions?: (row: T) => React.ReactNode;
  onRowClick?: (row: T) => void;
  pageSize?: number;
}

export function DataTable<T extends { id?: string }>({
  data,
  columns,
  rowKey,
  loading = false,
  error = null,
  emptyTitle = 'Belum Ada Data',
  emptyDescription = 'Tambahkan data baru atau sesuaikan filter pencarian untuk melihat hasil.',
  emptyActionLabel,
  onEmptyAction,
  canEdit = false,
  canDelete = false,
  canEditRow,
  canDeleteRow,
  onEdit,
  onDelete,
  renderExtraActions,
  onRowClick,
  pageSize = 25,
}: DataTableProps<T>) {
  const [page, setPage] = useState(1);

  const totalPages = Math.max(1, Math.ceil(data.length / pageSize));
  const safePage = Math.min(page, totalPages);

  const pagedRows = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return data.slice(start, start + pageSize);
  }, [data, safePage, pageSize]);

  const showActionsColumn = Boolean(
    (canEdit && onEdit) || (canDelete && onDelete) || renderExtraActions,
  );

  if (loading) {
    return <LoadingSkeleton rows={5} />;
  }

  if (error) {
    return (
      <div className="p-4 rounded-xl border border-red-200 dark:border-red-900 bg-red-50/70 dark:bg-red-950/30 text-xs text-red-800 dark:text-red-200">
        {error}
      </div>
    );
  }

  if (data.length === 0) {
    return (
      <EmptyState
        title={emptyTitle}
        description={emptyDescription}
        actionLabel={emptyActionLabel}
        onAction={onEmptyAction}
      />
    );
  }

  return (
    <div className="space-y-3">
      <div className="overflow-x-auto rounded-2xl border border-[#E2E8E3] dark:border-[#1B3529]">
        <table className="w-full text-xs text-left border-collapse">
          <thead>
            <tr className="bg-[#FAFBF9] dark:bg-[#0B1913] border-b border-[#EBF0EC] dark:border-[#183025] text-[#5B6D62] dark:text-[#96AEA0]">
              {columns.map((col) => (
                <th
                  key={col.key}
                  className={`py-2.5 px-3 font-semibold whitespace-nowrap ${
                    col.align === 'right'
                      ? 'text-right'
                      : col.align === 'center'
                        ? 'text-center'
                        : 'text-left'
                  } ${col.className || ''}`}
                >
                  {col.label}
                </th>
              ))}
              {showActionsColumn && (
                <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap w-[112px]">
                  Aksi
                </th>
              )}
            </tr>
          </thead>
          <tbody className="divide-y divide-[#EBF0EC] dark:divide-[#183025] bg-white dark:bg-[#0D1E17]">
            {pagedRows.map((row, idx) => {
              const key = rowKey ? rowKey(row, idx) : row.id || `row_${idx}`;
              const allowEdit = Boolean(canEdit && onEdit && (!canEditRow || canEditRow(row)));
              const allowDelete = Boolean(
                canDelete && onDelete && (!canDeleteRow || canDeleteRow(row)),
              );

              return (
                <tr
                  key={key}
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                  className={`transition-colors ${
                    onRowClick
                      ? 'cursor-pointer hover:bg-[#F5F8F6] dark:hover:bg-[#11241B]'
                      : 'hover:bg-[#FAFCFA] dark:hover:bg-[#10221A]'
                  }`}
                >
                  {columns.map((col) => (
                    <td
                      key={col.key}
                      className={`py-2.5 px-3 tabular-nums ${
                        col.align === 'right'
                          ? 'text-right'
                          : col.align === 'center'
                            ? 'text-center'
                            : 'text-left'
                      } ${col.className || ''}`}
                    >
                      {col.render(row)}
                    </td>
                  ))}
                  {showActionsColumn && (
                    <td
                      className="py-2.5 px-3 text-right whitespace-nowrap"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="inline-flex items-center justify-end gap-1">
                        {renderExtraActions && renderExtraActions(row)}
                        {allowEdit && onEdit && (
                          <button
                            type="button"
                            onClick={() => onEdit(row)}
                            title="Edit data"
                            aria-label="Edit data"
                            className="p-1.5 rounded-lg text-[#0C3B2E] dark:text-[#86C390] hover:bg-[#EAF2EC] dark:hover:bg-[#152E23] transition-colors"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {allowDelete && onDelete && (
                          <button
                            type="button"
                            onClick={() => onDelete(row)}
                            title="Hapus data"
                            aria-label="Hapus data"
                            className="p-1.5 rounded-lg text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {totalPages > 1 && (
        <div className="flex items-center justify-between text-[11px] text-[#5B6D62] dark:text-[#96AEA0] px-1">
          <div>
            Halaman <strong className="font-mono text-[#0C3B2E] dark:text-[#EAF3ED]">{safePage}</strong> dari{' '}
            <strong className="font-mono text-[#0C3B2E] dark:text-[#EAF3ED]">{totalPages}</strong> · Total{' '}
            <strong className="font-mono">{data.length}</strong> baris
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full border border-[#D4DFD7] dark:border-[#244435] disabled:opacity-40 hover:bg-[#EFF3F0] dark:hover:bg-[#152B21]"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              Sebelumnya
            </button>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full border border-[#D4DFD7] dark:border-[#244435] disabled:opacity-40 hover:bg-[#EFF3F0] dark:hover:bg-[#152B21]"
            >
              Berikutnya
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
