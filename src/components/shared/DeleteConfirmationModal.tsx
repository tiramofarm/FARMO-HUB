import React, { useEffect, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { MotionButton, MotionModal } from '../motion/MotionPrimitives';
import { CrudDependencyConflictError } from '../../services/crudService';

export interface DeleteConfirmationModalProps {
  open: boolean;
  itemLabel?: string;
  itemCode?: string;
  title?: string;
  message?: string;
  infoNote?: string;
  confirmLabel?: string;
  onCancel: () => void;
  onConfirmDelete: () => Promise<void>;
  onConfirmSoftDeactivate?: () => Promise<void>;
}

export function DeleteConfirmationModal({
  open,
  itemLabel,
  itemCode,
  title = 'Konfirmasi Hapus Data',
  message = 'Apakah Anda yakin ingin menghapus data ini?',
  infoNote,
  confirmLabel = 'Ya, Hapus',
  onCancel,
  onConfirmDelete,
  onConfirmSoftDeactivate,
}: DeleteConfirmationModalProps) {
  const [loading, setLoading] = useState(false);
  const [conflictMsg, setConflictMsg] = useState<string | null>(null);
  const [canSoftDeactivate, setCanSoftDeactivate] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setLoading(false);
      setConflictMsg(null);
      setCanSoftDeactivate(false);
      setErrorMsg(null);
    }
  }, [open]);

  const handleDelete = async () => {
    if (loading) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      await onConfirmDelete();
      onCancel();
    } catch (err) {
      if (err instanceof CrudDependencyConflictError) {
        setConflictMsg(err.message);
        setCanSoftDeactivate(err.canSoftDeactivate && Boolean(onConfirmSoftDeactivate));
      } else {
        setErrorMsg(
          err instanceof Error ? err.message : 'Terjadi kesalahan. Data tidak dapat diproses.',
        );
      }
    } finally {
      setLoading(false);
    }
  };

  const handleSoftDeactivate = async () => {
    if (loading || !onConfirmSoftDeactivate) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      await onConfirmSoftDeactivate();
      onCancel();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal menonaktifkan data.',
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <MotionModal open={open} title={title} onClose={onCancel} maxWidthClass="max-w-md">
      <div className="space-y-4 text-xs">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-full bg-red-50 dark:bg-red-950/50 text-red-600 dark:text-red-400 flex items-center justify-center shrink-0">
            <AlertTriangle className="w-4.5 h-4.5" />
          </div>
          <div className="space-y-1.5 min-w-0">
            <p className="text-[#1D3228] dark:text-[#E4EFE8] font-medium leading-relaxed">
              {message}
            </p>
            {(itemLabel || itemCode) && (
              <div className="px-3 py-2.5 rounded-xl bg-[#F6F8F6] dark:bg-[#11241B] border border-[#E2E8E3] dark:border-[#1B3529] space-y-0.5 break-words">
                {itemLabel && (
                  <div className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">
                    {itemLabel}
                  </div>
                )}
                {itemCode && (
                  <div className="text-[11px] font-mono text-[#5B6D62] dark:text-[#96AEA0]">
                    Kode: <span className="font-bold text-[#0C3B2E] dark:text-[#86C390]">{itemCode}</span>
                  </div>
                )}
              </div>
            )}
            {infoNote ? (
              <div className="p-2.5 rounded-xl bg-amber-50/90 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800/80 text-[11px] text-amber-900 dark:text-amber-200 leading-relaxed">
                {infoNote}
              </div>
            ) : (
              <p className="text-[11px] text-[#5B6D62] dark:text-[#96AEA0]">
                Tindakan ini dicatat ke Log Audit Sistem. Data yang dihapus permanen tidak dapat dikembalikan.
              </p>
            )}
          </div>
        </div>

        {conflictMsg && (
          <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200 leading-relaxed">
            {conflictMsg}
          </div>
        )}

        {errorMsg && (
          <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-red-800 dark:text-red-200 leading-relaxed">
            {errorMsg}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-[#EBF0EC] dark:border-[#183025]">
          <button
            type="button"
            disabled={loading}
            onClick={onCancel}
            className="px-4 py-2 rounded-full border border-[#D4DFD7] dark:border-[#244435] text-[#44544A] dark:text-[#C8D7CD] font-medium hover:bg-[#F3F6F4] dark:hover:bg-[#152B21] disabled:opacity-50"
          >
            Batal
          </button>

          {canSoftDeactivate && onConfirmSoftDeactivate && (
            <MotionButton
              type="button"
              motionState={loading ? 'loading' : 'idle'}
              loadingLabel="Memproses..."
              onClick={() => void handleSoftDeactivate()}
              className="px-4 py-2 rounded-full bg-[#BB8A52] hover:bg-[#A67742] text-white font-semibold"
            >
              Nonaktifkan Data
            </MotionButton>
          )}

          {!conflictMsg && (
            <MotionButton
              type="button"
              motionState={loading ? 'loading' : 'idle'}
              loadingLabel="Menghapus..."
              onClick={() => void handleDelete()}
              className="px-4 py-2 rounded-full bg-red-600 hover:bg-red-700 text-white font-semibold"
            >
              {confirmLabel}
            </MotionButton>
          )}
        </div>
      </div>
    </MotionModal>
  );
}
