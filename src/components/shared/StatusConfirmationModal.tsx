import React, { useEffect, useState } from 'react';
import { Power } from 'lucide-react';
import { MotionButton, MotionModal } from '../motion/MotionPrimitives';

export interface StatusConfirmationModalProps {
  open: boolean;
  isCurrentlyActive: boolean;
  itemLabel?: string;
  onCancel: () => void;
  onConfirm: () => Promise<void>;
}

export function StatusConfirmationModal({
  open,
  isCurrentlyActive,
  itemLabel,
  onCancel,
  onConfirm,
}: StatusConfirmationModalProps) {
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setLoading(false);
      setErrorMsg(null);
    }
  }, [open]);

  const handleConfirm = async () => {
    if (loading) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      await onConfirm();
      onCancel();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal memperbarui status data.',
      );
    } finally {
      setLoading(false);
    }
  };

  const title = isCurrentlyActive ? 'Nonaktifkan Data Master' : 'Aktifkan Data Master';
  const actionLabel = isCurrentlyActive ? 'Ya, Nonaktifkan' : 'Ya, Aktifkan';

  return (
    <MotionModal open={open} title={title} onClose={onCancel} maxWidthClass="max-w-md">
      <div className="space-y-4 text-xs">
        <div className="flex items-start gap-3">
          <div
            className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${
              isCurrentlyActive
                ? 'bg-[#BB8A52]/15 text-[#A66A28] dark:text-[#E5B070]'
                : 'bg-[#6D9773]/15 text-[#0C3B2E] dark:text-[#86C390]'
            }`}
          >
            <Power className="w-4 h-4" />
          </div>
          <div className="space-y-1.5 min-w-0">
            <p className="text-[#1D3228] dark:text-[#E4EFE8] font-medium leading-relaxed">
              {isCurrentlyActive
                ? 'Apakah Anda yakin ingin menonaktifkan data master ini?'
                : 'Apakah Anda yakin ingin mengaktifkan kembali data master ini?'}
            </p>
            {itemLabel && (
              <div className="px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#11241B] border border-[#E2E8E3] dark:border-[#1B3529] font-semibold text-[#0C3B2E] dark:text-[#EAF3ED] break-words">
                {itemLabel}
              </div>
            )}
            <p className="text-[11px] text-[#5B6D62] dark:text-[#96AEA0] leading-relaxed">
              {isCurrentlyActive
                ? 'Data yang dinonaktifkan tidak akan muncul pada pilihan dropdown transaksi baru, namun seluruh arsip historis tetap utuh dan dapat diakses.'
                : 'Data yang diaktifkan akan kembali muncul sebagai pilihan aktif di seluruh formulir transaksi dan operasional.'}
            </p>
          </div>
        </div>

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

          <MotionButton
            type="button"
            motionState={loading ? 'loading' : 'idle'}
            loadingLabel="Memproses..."
            onClick={() => void handleConfirm()}
            className={`px-4 py-2 rounded-full text-white font-semibold ${
              isCurrentlyActive
                ? 'bg-[#BB8A52] hover:bg-[#A67742]'
                : 'bg-[#0C3B2E] hover:bg-[#145240]'
            }`}
          >
            {actionLabel}
          </MotionButton>
        </div>
      </div>
    </MotionModal>
  );
}
