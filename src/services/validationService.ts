export interface CrudFieldOption {
  value: string;
  label: string;
}

export interface CrudFieldRule {
  name: string;
  label: string;
  required?: boolean;
  type?:
    | 'text'
    | 'number'
    | 'currency'
    | 'date'
    | 'datetime-local'
    | 'month'
    | 'select'
    | 'textarea'
    | 'checkbox'
    | 'email'
    | 'url'
    | 'datalist';
  min?: number;
  max?: number;
  step?: string | number;
  minLength?: number;
  maxLength?: number;
  placeholder?: string;
  helperText?: string;
  options?: CrudFieldOption[];
  datalistOptions?: string[];
  colSpan?: 1 | 2;
  disabled?: boolean;
  hidden?: boolean;
  customValidate?: (value: unknown, allValues: Record<string, unknown>) => string | null;
}

export interface ValidationResult {
  valid: boolean;
  errors: Record<string, string>;
}

export function validateFields(
  fields: CrudFieldRule[],
  values: Record<string, unknown>,
): ValidationResult {
  const errors: Record<string, string> = {};

  for (const field of fields) {
    if (field.hidden) continue;
    const raw = values[field.name];
    const strVal = raw === null || raw === undefined ? '' : String(raw).trim();

    if (field.required) {
      if (field.type === 'checkbox') {
        if (!raw) errors[field.name] = `${field.label} wajib dicentang.`;
      } else if (strVal === '') {
        errors[field.name] = `${field.label} wajib diisi.`;
        continue;
      }
    }

    if (strVal !== '' && (field.type === 'number' || field.type === 'currency')) {
      const n = Number(raw);
      if (!Number.isFinite(n)) {
        errors[field.name] = `${field.label} harus berupa angka yang valid.`;
        continue;
      }
      if (field.min !== undefined && n < field.min) {
        errors[field.name] = `${field.label} minimal ${field.min.toLocaleString('id-ID')}.`;
        continue;
      }
      if (field.max !== undefined && n > field.max) {
        errors[field.name] = `${field.label} maksimal ${field.max.toLocaleString('id-ID')}.`;
        continue;
      }
    }

    if (strVal !== '' && field.type === 'date') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(strVal)) {
        errors[field.name] = `${field.label} harus berformat tanggal YYYY-MM-DD.`;
        continue;
      }
    }

    if (strVal !== '' && field.type === 'month') {
      if (!/^\d{4}-\d{2}$/.test(strVal)) {
        errors[field.name] = `${field.label} harus berformat bulan YYYY-MM.`;
        continue;
      }
    }

    if (strVal !== '' && field.type === 'email') {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(strVal)) {
        errors[field.name] = `Format email pada ${field.label} tidak valid.`;
        continue;
      }
    }

    if (strVal !== '' && field.type === 'url') {
      if (!/^https?:\/\/.+/i.test(strVal)) {
        errors[field.name] = `Format URL pada ${field.label} harus diawali http:// atau https://.`;
        continue;
      }
    }

    if (strVal !== '' && field.minLength && strVal.length < field.minLength) {
      errors[field.name] = `${field.label} minimal ${field.minLength} karakter.`;
      continue;
    }

    if (strVal !== '' && field.maxLength && strVal.length > field.maxLength) {
      errors[field.name] = `${field.label} maksimal ${field.maxLength} karakter.`;
      continue;
    }

    if (field.customValidate) {
      const customErr = field.customValidate(raw, values);
      if (customErr) {
        errors[field.name] = customErr;
      }
    }
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
  };
}
