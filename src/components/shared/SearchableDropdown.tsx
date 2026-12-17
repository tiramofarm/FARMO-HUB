import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { Check, ChevronDown, Search, X } from 'lucide-react';
import { useMotionSettings } from '../../context/MotionContext';
import { MACOS_TRANSITIONS } from '../../styles/motionTokens';

export interface SearchableDropdownOption {
  value: string;
  label: string;
  description?: string;
  meta?: string;
  group?: string;
  active?: boolean;
  disabled?: boolean;
  keywords?: string;
}

export interface SearchableDropdownProps {
  id?: string;
  value: string;
  onChange: (value: string, option?: SearchableDropdownOption) => void;
  options: SearchableDropdownOption[];
  placeholder?: string;
  searchPlaceholder?: string;
  emptyMessage?: string;
  disabled?: boolean;
  required?: boolean;
  includeInactive?: boolean;
  size?: 'sm' | 'md';
  className?: string;
  triggerClassName?: string;
  menuMinWidth?: number;
  ariaLabel?: string;
  onBlur?: () => void;
  renderOption?: (option: SearchableDropdownOption, selected: boolean) => React.ReactNode;
}

interface FloatingCoords {
  top: number;
  left: number;
  width: number;
  openUpward: boolean;
}

export function SearchableDropdown({
  id,
  value,
  onChange,
  options,
  placeholder = 'Pilih opsi...',
  searchPlaceholder = 'Cari opsi...',
  emptyMessage = 'Data tidak ditemukan',
  disabled = false,
  includeInactive = false,
  size = 'md',
  className = '',
  triggerClassName = '',
  menuMinWidth = 220,
  ariaLabel,
  onBlur,
  renderOption,
}: SearchableDropdownProps) {
  const { effectiveMode } = useMotionSettings();
  const listboxId = useId();
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [coords, setCoords] = useState<FloatingCoords | null>(null);

  // Debounce only when dataset is large (>100 options); instant otherwise
  useEffect(() => {
    if (options.length <= 100) {
      setDebouncedQuery(query);
      return;
    }
    const timer = window.setTimeout(() => setDebouncedQuery(query), 120);
    return () => window.clearTimeout(timer);
  }, [query, options.length]);

  // Filter active items for new selections while always keeping currently selected historical option visible
  const availableOptions = useMemo(() => {
    return options.filter((opt) => {
      if (includeInactive) return true;
      if (opt.active === false) {
        return opt.value === value;
      }
      return true;
    });
  }, [options, includeInactive, value]);

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === value),
    [options, value],
  );

  const filteredOptions = useMemo(() => {
    const q = debouncedQuery.trim().toLowerCase();
    if (!q) return availableOptions;
    return availableOptions.filter((opt) => {
      const hay = `${opt.label} ${opt.description || ''} ${opt.meta || ''} ${opt.group || ''} ${opt.keywords || ''} ${opt.value}`.toLowerCase();
      return hay.includes(q);
    });
  }, [availableOptions, debouncedQuery]);

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const padding = 8;
    const estimatedHeight = 230;
    const spaceBelow = vh - rect.bottom - padding;
    const spaceAbove = rect.top - padding;
    const openUpward = spaceBelow < estimatedHeight && spaceAbove > spaceBelow;

    const width = Math.min(vw - padding * 2, Math.max(rect.width, menuMinWidth));
    const maxLeft = Math.max(padding, vw - width - padding);
    const left = Math.min(Math.max(padding, rect.left), maxLeft);
    const top = openUpward ? Math.max(padding, rect.top - 6) : Math.min(vh - padding, rect.bottom + 6);

    setCoords({ top, left, width, openUpward });
  }, [menuMinWidth]);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setDebouncedQuery('');
      return;
    }
    updatePosition();

    const selectedIdx = filteredOptions.findIndex((o) => o.value === value && !o.disabled);
    setActiveIndex(selectedIdx >= 0 ? selectedIdx : 0);

    const focusTimer = window.setTimeout(() => {
      searchInputRef.current?.focus({ preventScroll: true });
    }, 16);

    const onScrollOrResize = () => updatePosition();
    window.addEventListener('resize', onScrollOrResize);
    window.addEventListener('scroll', onScrollOrResize, true);

    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('resize', onScrollOrResize);
      window.removeEventListener('scroll', onScrollOrResize, true);
    };
  }, [open, updatePosition]); // intentionally exclude filteredOptions/value to preserve focus while typing

  // Clamp activeIndex if filtered list shrinks
  useEffect(() => {
    if (filteredOptions.length === 0) {
      setActiveIndex(-1);
    } else if (activeIndex < 0 || activeIndex >= filteredOptions.length) {
      setActiveIndex(0);
    }
  }, [filteredOptions.length, activeIndex]);

  // Ensure highlighted item stays scrolled into view inside the 3-item window
  useEffect(() => {
    if (!open || activeIndex < 0 || !listRef.current) return;
    const el = listRef.current.querySelector<HTMLElement>(`[data-opt-idx="${activeIndex}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [open, activeIndex]);

  // Close on outside click (safely handling portal)
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      setOpen(false);
      onBlur?.();
    };
    document.addEventListener('mousedown', onPointerDown, true);
    return () => document.removeEventListener('mousedown', onPointerDown, true);
  }, [open, onBlur]);

  const closeMenu = useCallback(
    (restoreFocus = false) => {
      setOpen(false);
      if (restoreFocus) {
        window.requestAnimationFrame(() => {
          triggerRef.current?.focus({ preventScroll: true });
        });
      }
    },
    [],
  );

  const selectOption = useCallback(
    (opt: SearchableDropdownOption) => {
      if (opt.disabled) return;
      onChange(opt.value, opt);
      closeMenu(true);
    },
    [onChange, closeMenu],
  );

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (disabled) return;
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        setOpen(true);
      }
      return;
    }

    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeMenu(true);
      return;
    }

    if (e.key === 'Tab') {
      closeMenu(false);
      onBlur?.();
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (filteredOptions.length === 0) return;
      setActiveIndex((prev) => {
        for (let step = 1; step <= filteredOptions.length; step++) {
          const next = (prev + step) % filteredOptions.length;
          if (!filteredOptions[next].disabled) return next;
        }
        return prev;
      });
      return;
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (filteredOptions.length === 0) return;
      setActiveIndex((prev) => {
        for (let step = 1; step <= filteredOptions.length; step++) {
          const next = (prev - step + filteredOptions.length) % filteredOptions.length;
          if (!filteredOptions[next].disabled) return next;
        }
        return prev;
      });
      return;
    }

    if (e.key === 'Enter') {
      if (activeIndex >= 0 && filteredOptions[activeIndex]) {
        e.preventDefault();
        selectOption(filteredOptions[activeIndex]);
      }
    }
  };

  const sizeClasses =
    size === 'sm'
      ? 'px-3 py-1.5 text-xs min-h-[34px]'
      : 'px-3.5 py-2 text-xs min-h-[38px]';

  const displayLabel = selectedOption
    ? selectedOption.active === false
      ? `${selectedOption.label} (Nonaktif)`
      : selectedOption.label
    : '';

  const dropdownTransition =
    effectiveMode === 'minimal' ? { duration: 0.01 } : MACOS_TRANSITIONS.dropdown;

  const menuPortal =
    typeof document !== 'undefined'
      ? createPortal(
          <AnimatePresence>
            {open && coords && (
              <motion.div
                ref={menuRef}
                role="presentation"
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
                onKeyDown={handleKeyDown}
                initial={
                  effectiveMode === 'minimal'
                    ? false
                    : { opacity: 0, scale: 0.95, y: coords.openUpward ? 4 : -4 }
                }
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.95, y: coords.openUpward ? 4 : -4 }}
                transition={dropdownTransition}
                style={{
                  position: 'fixed',
                  left: coords.left,
                  width: coords.width,
                  ...(coords.openUpward
                    ? { bottom: window.innerHeight - coords.top, transformOrigin: 'bottom center' }
                    : { top: coords.top, transformOrigin: 'top center' }),
                }}
                className="z-[95] rounded-2xl bg-white/95 dark:bg-[#0D1E17]/97 backdrop-blur-xl border border-black/8 dark:border-[#1E3B2E] shadow-[0_20px_40px_-15px_rgba(0,0,0,0.14)] overflow-hidden"
              >
                {/* Sticky Search Header */}
                <div className="sticky top-0 z-10 p-2 bg-white/95 dark:bg-[#0D1E17]/95 border-b border-[#EBF0EC] dark:border-[#183025]">
                  <div className="relative flex items-center">
                    <Search className="w-3.5 h-3.5 text-[#5B6D62] dark:text-[#96AEA0] absolute left-3 pointer-events-none" />
                    <input
                      ref={searchInputRef}
                      type="text"
                      value={query}
                      onChange={(e) => {
                        setQuery(e.target.value);
                        setActiveIndex(0);
                      }}
                      placeholder={searchPlaceholder}
                      aria-label={searchPlaceholder}
                      className="w-full pl-8 pr-7 py-1.5 rounded-full bg-[#F4F7F5] dark:bg-[#132920] border border-[#DCE5DE] dark:border-[#224133] text-xs text-[#111C17] dark:text-[#EDF3EF] placeholder:text-[#6B7E72] focus:outline-none focus:border-[#6D9773] focus:ring-2 focus:ring-[#6D9773]/20"
                    />
                    {query && (
                      <button
                        type="button"
                        onClick={() => {
                          setQuery('');
                          searchInputRef.current?.focus();
                        }}
                        aria-label="Hapus pencarian"
                        className="absolute right-2 w-4 h-4 rounded-full inline-flex items-center justify-center text-[#5B6D62] hover:text-[#0C3B2E] dark:hover:text-white"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Scrollable Option List — strictly max 3 options visible (~144px / max-h-36) */}
                <div
                  ref={listRef}
                  id={listboxId}
                  role="listbox"
                  aria-label={ariaLabel || placeholder}
                  className="max-h-36 overflow-y-auto overscroll-contain farmo-thin-scroll p-1.5 space-y-0.5"
                >
                  {filteredOptions.length === 0 ? (
                    <div className="py-5 px-3 text-center text-xs text-[#5B6D62] dark:text-[#96AEA0]">
                      {emptyMessage}
                    </div>
                  ) : (
                    filteredOptions.map((opt, idx) => {
                      const isSelected = opt.value === value;
                      const isHighlighted = idx === activeIndex;
                      return (
                        <button
                          key={`${opt.value}-${idx}`}
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          disabled={opt.disabled}
                          data-opt-idx={idx}
                          onMouseEnter={() => setActiveIndex(idx)}
                          onClick={() => selectOption(opt)}
                          className={`w-full min-h-[40px] px-3 py-2 rounded-xl text-left flex items-center justify-between gap-2 transition-colors text-xs ${
                            opt.disabled
                              ? 'opacity-45 cursor-not-allowed text-[#7F9287]'
                              : isSelected
                                ? 'bg-[#0C3B2E] text-white font-semibold'
                                : isHighlighted
                                  ? 'bg-[#EDF4EF] dark:bg-[#173326] text-[#0C3B2E] dark:text-[#EAF3ED]'
                                  : 'text-[#1D3228] dark:text-[#E2ECE6] hover:bg-[#F3F7F4] dark:hover:bg-[#142B20]'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            {renderOption ? (
                              renderOption(opt, isSelected)
                            ) : (
                              <>
                                <div className="flex items-center gap-1.5">
                                  <span className="truncate">
                                    {opt.label}
                                    {opt.active === false ? ' (Nonaktif)' : ''}
                                  </span>
                                  {opt.meta && (
                                    <span
                                      className={`text-[10px] font-mono shrink-0 ${
                                        isSelected
                                          ? 'text-white/80'
                                          : 'text-[#5B6D62] dark:text-[#96AEA0]'
                                      }`}
                                    >
                                      {opt.meta}
                                    </span>
                                  )}
                                </div>
                                {opt.description && (
                                  <div
                                    className={`text-[10px] truncate mt-0.5 ${
                                      isSelected
                                        ? 'text-white/75'
                                        : 'text-[#6B7E72] dark:text-[#8CA496]'
                                    }`}
                                  >
                                    {opt.description}
                                  </div>
                                )}
                              </>
                            )}
                          </div>
                          {isSelected && <Check className="w-3.5 h-3.5 shrink-0" />}
                        </button>
                      );
                    })
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body,
        )
      : null;

  return (
    <div className={`relative ${className}`}>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        disabled={disabled}
        role="combobox"
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={open ? listboxId : undefined}
        aria-label={ariaLabel || placeholder}
        onClick={() => {
          if (disabled) return;
          setOpen((prev) => !prev);
        }}
        onKeyDown={handleKeyDown}
        className={`w-full inline-flex items-center justify-between gap-2 rounded-2xl border border-[#D4DFD7] dark:border-[#244435] bg-white/95 dark:bg-[#0D1E17]/95 text-left transition-all focus:outline-none focus:border-[#6D9773] focus:ring-2 focus:ring-[#6D9773]/20 disabled:opacity-50 disabled:cursor-not-allowed ${sizeClasses} ${
          open ? 'border-[#6D9773] ring-2 ring-[#6D9773]/20' : 'hover:border-[#6D9773]/70'
        } ${triggerClassName}`}
      >
        <span
          className={`truncate ${
            displayLabel
              ? 'text-[#111C17] dark:text-[#EDF3EF] font-medium'
              : 'text-[#6B7E72] dark:text-[#849B8D]'
          }`}
        >
          {displayLabel || placeholder}
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 shrink-0 text-[#5B6D62] dark:text-[#96AEA0] transition-transform duration-150 ${
            open ? 'rotate-180 text-[#0C3B2E] dark:text-[#86C390]' : ''
          }`}
        />
      </button>
      {menuPortal}
    </div>
  );
}

export const SearchableCombobox = SearchableDropdown;
