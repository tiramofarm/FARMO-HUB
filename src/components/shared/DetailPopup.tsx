import React from 'react';
import { CheckCircle2, Edit3, History, Power, Trash2 } from 'lucide-react';
import { MotionButton, MotionModal } from '../motion/MotionPrimitives';

export interface DetailPopupField {
  label: string;
  value: string;
}

export interface DetailPopupHistoryItem {
  date: string;
  by: string;
  summary: string;
}

export interface DetailPopupProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  code?: string;
  active: boolean;
  fields: DetailPopupField[];
  referenceCount?: number;
  referenceLabel?: string;
  history?: DetailPopupHistoryItem[];
  editMode: boolean;
  canEdit?: boolean;
  canToggle?: boolean;
  canDelete?: boolean;
  hasChanges?: boolean;
  saving?: boolean;
  onEnterEdit?: () => void;
  onCancelEdit?: () => void;
  onSaveEdit?: (e: React.FormEvent) => void | Promise<void>;
  onRequestToggleStatus?: () => void;
  onRequestDelete?: () => void;
  editForm?: React.ReactNode;
  maxWidthClass?: string;
}

export function DetailPopup({
  open,
  onClose,
  title,
  subtitle,
  code,
  active,
  fields,
  referenceCount,
  referenceLabel = 'Referensi Transaksi / Operasional Terkait',
  history = [],
  editMode,
  canEdit = false,
  canToggle = false,
  canDelete = false,
  hasChanges = false,
  saving = false,
  onEnterEdit,
  onCancelEdit,
  onSaveEdit,
  onRequestToggleStatus,
  onRequestDelete,
  editForm,
  maxWidthClass = 'max-w-xl',
}: DetailPopupProps) {
  const computedSubtitle =
    subtitle ??
    `${code ? `Kode ${code} · ` : ''}Status ${active ? 'Aktif' : 'Nonaktif'}${
      editMode ? ' · Mode Edit' : ''
    }`;

  return (
    <MotionModal
      open={open}
      onClose={onClose}
      hasUnsavedChanges={editMode && hasChanges}
      title={editMode ? `Edit ${title}` : title}
      subtitle={computedSubtitle}
      maxWidthClass={maxWidthClass}
      headerActions={
        <span
          className={`px-2.5 py-1 rounded-full text-[10.5px] font-semibold border ${
            active
              ? 'bg-[#EAF3ED] text-[#16794B] border-[#C6DEC9] dark:bg-[#132C20] dark:text-[#7FD19C] dark:border-[#214B36]'
              : 'bg-[#FBF4EB] text-[#A66A28] border-[#ECD5B8] dark:bg-[#2A2116] dark:text-[#E5B070] dark:border-[#4A3823]'
          }`}
        >
          {active ? 'Aktif' : 'Nonaktif'}
        </span>
      }
    >
      {editMode && editForm ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void onSaveEdit?.(e);
          }}
          className="space-y-4 text-xs"
        >
          <div className="space-y-3">{editForm}</div>

          <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-[#EBF0EC] dark:border-[#183025]">
            <button
              type="button"
              disabled={saving}
              onClick={onCancelEdit}
              className="px-4 py-2 rounded-full border border-[#D4DFD7] dark:border-[#244435] text-[#44544A] dark:text-[#C8D7CD] font-medium hover:bg-[#F3F6F4] dark:hover:bg-[#152B21] disabled:opacity-50"
            >
              Batal
            </button>
            <MotionButton
              type="submit"
              disabled={!hasChanges || saving}
              motionState={saving ? 'loading' : 'idle'}
              loadingLabel="Menyimpan..."
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#0C3B2E] hover:bg-[#145240] text-white font-semibold disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              Simpan Perubahan
            </MotionButton>
          </div>
        </form>
      ) : (
        <div className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-4 rounded-2xl bg-[#FAFBF9] dark:bg-[#0B1913] border border-[#E2E8E3] dark:border-[#1B3529]">
            {fields.map((f) => (
              <div key={f.label} className="min-w-0">
                <div className="text-[11px] text-[#5B6D62] dark:text-[#96AEA0]">{f.label}</div>
                <div className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED] break-words mt-0.5">
                  {f.value || '-'}
                </div>
              </div>
            ))}
          </div>

          {typeof referenceCount === 'number' && (
            <div className="px-4 py-3 rounded-2xl border border-[#E2E8E3] dark:border-[#1B3529] bg-white/70 dark:bg-[#0E2018] flex items-center justify-between gap-3">
              <span className="text-[#5B6D62] dark:text-[#96AEA0]">{referenceLabel}</span>
              <span className="font-mono font-bold tabular-nums text-[#0C3B2E] dark:text-[#86C390]">
                {referenceCount} rekaman
              </span>
            </div>
          )}

          {history.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">
                <History className="w-3.5 h-3.5 text-[#BB8A52]" />
                Riwayat Perubahan (Immutable Log)
              </div>
              <div className="divide-y divide-[#EBF0EC] dark:divide-[#183025] border border-[#E2E8E3] dark:border-[#1B3529] rounded-2xl px-3.5 max-h-48 overflow-y-auto farmo-thin-scroll">
                {history.map((h, i) => (
                  <div key={i} className="py-2.5">
                    <div className="font-medium text-[#111C17] dark:text-[#EDF3EF]">
                      {h.summary}
                    </div>
                    <div className="text-[10.5px] text-[#5B6D62] dark:text-[#96AEA0] font-mono mt-0.5">
                      {h.date} · {h.by}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[#EBF0EC] dark:border-[#183025]">
            <div className="flex flex-wrap items-center gap-2">
              {canEdit && onEnterEdit && (
                <MotionButton
                  type="button"
                  onClick={onEnterEdit}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#0C3B2E] hover:bg-[#145240] text-white font-semibold"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  Edit Data
                </MotionButton>
              )}
              {canToggle && onRequestToggleStatus && (
                <MotionButton
                  type="button"
                  onClick={onRequestToggleStatus}
                  className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-full font-semibold border transition-colors ${
                    active
                      ? 'border-[#ECD5B8] bg-[#FBF4EB] text-[#A66A28] hover:bg-[#F5E8D5] dark:border-[#4A3823] dark:bg-[#2A2116] dark:text-[#E5B070]'
                      : 'border-[#C6DEC9] bg-[#EAF3ED] text-[#16794B] hover:bg-[#DAEBE0] dark:border-[#214B36] dark:bg-[#132C20] dark:text-[#7FD19C]'
                  }`}
                >
                  <Power className="w-3.5 h-3.5" />
                  {active ? 'Nonaktifkan' : 'Aktifkan'}
                </MotionButton>
              )}
              {canDelete && onRequestDelete && (
                <MotionButton
                  type="button"
                  onClick={onRequestDelete}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full border border-red-200 dark:border-red-900/70 bg-red-50/80 dark:bg-red-950/30 text-red-700 dark:text-red-300 font-semibold hover:bg-red-100 dark:hover:bg-red-950/50"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Hapus Data
                </MotionButton>
              )}
            </div>

            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-full border border-[#D4DFD7] dark:border-[#244435] text-[#44544A] dark:text-[#C8D7CD] font-medium hover:bg-[#F3F6F4] dark:hover:bg-[#152B21] ml-auto"
            >
              Tutup
            </button>
          </div>
        </div>
      )}
    </MotionModal>
  );
}
