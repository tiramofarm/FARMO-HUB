import type { MasterItem } from '../types/farmo';
import type { SearchableDropdownOption } from '../components/shared/SearchableDropdown';

/**
 * Maps active (and optionally preserved historical) master items into SearchableDropdown options.
 */
export function mapMasterItemsToDropdownOptions(
  items: MasterItem[],
  selectedId?: string,
  options?: {
    includeInactive?: boolean;
    showCodeMeta?: boolean;
  },
): SearchableDropdownOption[] {
  const includeInactive = options?.includeInactive ?? false;
  const showCodeMeta = options?.showCodeMeta ?? true;

  return items
    .filter((item) => {
      if (includeInactive) return true;
      return item.active || item.id === selectedId || item.name === selectedId;
    })
    .map((item) => ({
      value: item.id,
      label: item.name,
      meta: showCodeMeta ? item.code : undefined,
      description: item.subType || undefined,
      active: item.active,
      keywords: `${item.code} ${item.name} ${item.subType}`,
    }));
}

export function mapSimpleStringsToDropdownOptions(
  items: string[],
): SearchableDropdownOption[] {
  return items.map((val) => ({
    value: val,
    label: val,
  }));
}
