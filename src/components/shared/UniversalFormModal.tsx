import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { MotionButton, MotionModal } from '../motion/MotionPrimitives';
import { validateFields, type CrudFieldRule } from '../../services/validationService';
import { SearchableDropdown } from './SearchableDropdown';

export interface UniversalFormModalProps {
  open: boolean;
  mode: 'create' | 'edit';
  title: string;
  subtitle?: string;
  fields: CrudFieldRule[];
  initialValues: Record<string, unknown>;
  submitLabel?: string;
  onClose: () => void;
  onSubmit: (values: Record<string, unknown>, idempotencyKey: string) => Promise<void>;
  onValuesChange?: (
    nextValues: Record<string, unknown>,
    changedField: string,
  ) => Record<string, unknown>;
  maxWidthClass?: string;
  extraContent?: (values: Record<string, unknown>) => React.ReactNode;
}

export function UniversalFormModal({
  open,
  mode,
  title,
  subtitle,
  fields,
  initialValues,
  submitLabel,
  onClose,
  onSubmit,
  onValuesChange,
  maxWidthClass = 'max-w-xl',
  extraContent,
}: UniversalFormModalProps) {
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const idempotencyKeyRef = useRef<string>('');

  useEffect(() => {
    if (open) {
      setValues({ ...initialValues });
      setFieldErrors({});
      setServerError(null);
      setSubmitting(false);
      setIsDirty(false);
      idempotencyKeyRef.current = `idemp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    }
  }, [open, initialValues]);

  const visibleFields = useMemo(() => fields.filter((f) => !f.hidden), [fields]);

  const handleFieldChange = (name: string, nextVal: unknown) => {
    setIsDirty(true);
    setServerError(null);
    setFieldErrors((prev) => {
      if (!prev[name]) return prev;
      const copy = { ...prev };
      delete copy[name];
      return copy;
    });
    setValues((prev) => {
      const updated = { ...prev, [name]: nextVal };
      return onValuesChange ? onValuesChange(updated, name) : updated;
    });
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;

    const validation = validateFields(visibleFields, values);
    if (!validation.valid) {
      setFieldErrors(validation.errors);
      setServerError('Mohon periksa kembali kolom yang masih belum valid.');
      return;
    }

    setSubmitting(true);
    setServerError(null);
    try {
      await onSubmit(values, idempotencyKeyRef.current);
      setIsDirty(false);
      onClose();
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'Terjadi kesalahan. Data tidak dapat diproses.');
    } finally {
      setSubmitting(false);
    }
  };

  const resolvedSubmitLabel =
    submitLabel || (mode === 'edit' ? 'Simpan Perubahan' : 'Simpan Data');

  return (
    <MotionModal
      open={open}
      title={title}
      subtitle={subtitle}
      onClose={onClose}
      hasUnsavedChanges={isDirty && !submitting}
      maxWidthClass={maxWidthClass}
    >
      <form onSubmit={handleFormSubmit} className="space-y-4 text-xs" noValidate>
        {serverError && (
          <div className="flex items-start gap-2 p-3 rounded-2xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-red-800 dark:text-red-200">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{serverError}</span>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          {visibleFields.map((field) => {
            const val = values[field.name];
            const errMsg = fieldErrors[field.name];
            const spanClass = field.colSpan === 2 || field.type === 'textarea' ? 'sm:col-span-2' : '';
            const inputClass = `w-full px-3.5 py-2 rounded-2xl border text-xs bg-white dark:bg-[#0D1E17] focus:outline-none transition-colors ${
              errMsg
                ? 'border-red-500 focus:border-red-600'
                : 'border-[#D4DFD7] dark:border-[#244435] focus:border-[#0C3B2E] dark:focus:border-[#6D9773]'
            } ${field.type === 'number' || field.type === 'currency' || field.type === 'date' || field.type === 'month' ? 'font-mono tabular-nums' : ''}`;

            return (
              <div key={field.name} className={spanClass}>
                {field.type !== 'checkbox' && (
                  <label className="block font-medium text-[#1D3228] dark:text-[#D9E7DF] mb-1">
                    {field.label}
                    {field.required && <span className="text-red-600 ml-0.5">*</span>}
                  </label>
                )}

                {field.type === 'select' ? (
                  <SearchableDropdown
                    value={String(val ?? '')}
                    disabled={field.disabled || submitting}
                    onChange={(nextVal) => handleFieldChange(field.name, nextVal)}
                    options={[
                      ...(!field.required ? [{ value: '', label: '-- Pilih --' }] : []),
                      ...(field.options || []).map((opt) => ({
                        value: opt.value,
                        label: opt.label,
                      })),
                    ]}
                    placeholder={field.placeholder || `Pilih ${field.label}`}
                    searchPlaceholder={`Cari ${field.label.toLowerCase()}...`}
                    ariaLabel={field.label}
                    triggerClassName={
                      errMsg ? 'border-red-500 focus:border-red-600' : ''
                    }
                  />
                ) : field.type === 'textarea' ? (
                  <textarea
                    rows={3}
                    value={String(val ?? '')}
                    disabled={field.disabled || submitting}
                    placeholder={field.placeholder}
                    onChange={(e) => handleFieldChange(field.name, e.target.value)}
                    className={inputClass}
                  />
                ) : field.type === 'checkbox' ? (
                  <label className="inline-flex items-center gap-2 pt-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={Boolean(val)}
                      disabled={field.disabled || submitting}
                      onChange={(e) => handleFieldChange(field.name, e.target.checked)}
                      className="w-4 h-4 rounded border-[#D4DFD7] text-[#0C3B2E] focus:ring-[#6D9773]"
                    />
                    <span className="font-medium text-[#1D3228] dark:text-[#D9E7DF]">
                      {field.label}
                    </span>
                  </label>
                ) : field.type === 'datalist' ? (
                  <>
                    <input
                      list={`dl_${field.name}`}
                      value={String(val ?? '')}
                      disabled={field.disabled || submitting}
                      placeholder={field.placeholder}
                      onChange={(e) => handleFieldChange(field.name, e.target.value)}
                      className={inputClass}
                    />
                    <datalist id={`dl_${field.name}`}>
                      {(field.datalistOptions || []).map((opt) => (
                        <option key={opt} value={opt} />
                      ))}
                    </datalist>
                  </>
                ) : (
                  <input
                    type={field.type === 'currency' ? 'number' : field.type || 'text'}
                    step={field.step ?? (field.type === 'number' || field.type === 'currency' ? 'any' : undefined)}
                    min={field.min}
                    max={field.max}
                    value={val === undefined || val === null ? '' : String(val)}
                    disabled={field.disabled || submitting}
                    placeholder={field.placeholder}
                    onChange={(e) => handleFieldChange(field.name, e.target.value)}
                    className={inputClass}
                  />
                )}

                {field.helperText && !errMsg && (
                  <p className="mt-1 text-[11px] text-[#5B6D62] dark:text-[#96AEA0]">
                    {field.helperText}
                  </p>
                )}
                {errMsg && (
                  <p className="mt-1 text-[11px] font-medium text-red-600 dark:text-red-400">
                    {errMsg}
                  </p>
                )}
              </div>
            );
          })}
        </div>

        {extraContent && extraContent(values)}

        <div className="sticky bottom-0 pt-3 pb-1 border-t border-[#EBF0EC] dark:border-[#183025] bg-white/95 dark:bg-[#0D1E17]/95 flex items-center justify-end gap-2.5">
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="px-4 py-2 rounded-full border border-[#D4DFD7] dark:border-[#244435] text-[#44544A] dark:text-[#C8D7CD] font-medium hover:bg-[#F3F6F4] dark:hover:bg-[#152B21] disabled:opacity-50"
          >
            Batal
          </button>
          <MotionButton
            type="submit"
            motionState={submitting ? 'loading' : 'idle'}
            loadingLabel="Menyimpan..."
            className="px-5 py-2 rounded-full bg-[#0C3B2E] hover:bg-[#145240] text-white font-semibold"
          >
            {resolvedSubmitLabel}
          </MotionButton>
        </div>
      </form>
    </MotionModal>
  );
}
