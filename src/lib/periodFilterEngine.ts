import type { BaglogBatch, PeriodFilterState } from '../types/farmo';
import { todayIso } from './formatters';

export interface ResolvedPeriodRange {
  preset: PeriodFilterState['preset'];
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  prevStartDate: string;
  prevEndDate: string;
  label: string;
  comparisonLabel: string;
  isCycleBased: boolean;
  daysCount: number;
}

function parseDate(iso: string): Date {
  const clean = iso.slice(0, 10);
  const [y, m, d] = clean.split('-').map(Number);
  if (!y || !m || !d) return new Date();
  return new Date(Date.UTC(y, m - 1, d));
}

function toIsoDate(d: Date): string {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function addDays(iso: string, deltaDays: number): string {
  const d = parseDate(iso);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return toIsoDate(d);
}

function diffDaysInclusive(startIso: string, endIso: string): number {
  const a = parseDate(startIso).getTime();
  const b = parseDate(endIso).getTime();
  if (b < a) return 1;
  return Math.max(1, Math.round((b - a) / 86400_000) + 1);
}

export function createDefaultPeriodFilter(): PeriodFilterState {
  const today = todayIso();
  const ym = today.slice(0, 7);
  return {
    preset: 'month',
    anchorDate: today,
    customStart: `${ym}-01`,
    customEnd: today,
    cycleKey: '',
    weekStartsOn: 1,
  };
}

export function getAvailableCycles(baglogs: BaglogBatch[]): Array<{ key: string; label: string; startDate: string; endDate: string }> {
  const cycles: Array<{ key: string; label: string; startDate: string; endDate: string }> = [];
  for (const b of baglogs) {
    const start = (b.productiveStartDate || b.kumbungEntryDate || b.purchaseDate || '').slice(0, 10);
    if (!start) continue;
    const end = b.status === 'completed' ? addDays(start, 90) : todayIso();
    cycles.push({
      key: b.batchCode,
      label: `Siklus ${b.batchCode} (${b.kumbungLocation})`,
      startDate: start,
      endDate: end >= start ? end : start,
    });
  }
  return cycles;
}

export function resolvePeriodRange(
  filter: PeriodFilterState,
  baglogs: BaglogBatch[] = [],
): ResolvedPeriodRange {
  const anchor = (filter.anchorDate || todayIso()).slice(0, 10);
  const anchorDateObj = parseDate(anchor);

  if (filter.preset === 'day') {
    const prev = addDays(anchor, -1);
    return {
      preset: 'day',
      startDate: anchor,
      endDate: anchor,
      prevStartDate: prev,
      prevEndDate: prev,
      label: `Harian · ${anchor}`,
      comparisonLabel: `vs ${prev}`,
      isCycleBased: false,
      daysCount: 1,
    };
  }

  if (filter.preset === 'week') {
    const dayOfWeek = anchorDateObj.getUTCDay(); // 0=Sun..6=Sat
    const startOn = filter.weekStartsOn ?? 1;
    const offset = (dayOfWeek - startOn + 7) % 7;
    const start = addDays(anchor, -offset);
    const end = addDays(start, 6);
    const prevStart = addDays(start, -7);
    const prevEnd = addDays(end, -7);
    return {
      preset: 'week',
      startDate: start,
      endDate: end,
      prevStartDate: prevStart,
      prevEndDate: prevEnd,
      label: `Mingguan · ${start} s/d ${end}`,
      comparisonLabel: `vs ${prevStart} s/d ${prevEnd}`,
      isCycleBased: false,
      daysCount: 7,
    };
  }

  if (filter.preset === 'month') {
    const y = anchorDateObj.getUTCFullYear();
    const m = anchorDateObj.getUTCMonth(); // 0..11
    const start = toIsoDate(new Date(Date.UTC(y, m, 1)));
    const end = toIsoDate(new Date(Date.UTC(y, m + 1, 0)));
    const prevStart = toIsoDate(new Date(Date.UTC(y, m - 1, 1)));
    const prevEnd = toIsoDate(new Date(Date.UTC(y, m, 0)));
    const monthNames = [
      'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
      'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
    ];
    return {
      preset: 'month',
      startDate: start,
      endDate: end,
      prevStartDate: prevStart,
      prevEndDate: prevEnd,
      label: `Bulan Kalender · ${monthNames[m]} ${y}`,
      comparisonLabel: `vs ${monthNames[(m + 11) % 12]} ${m === 0 ? y - 1 : y}`,
      isCycleBased: false,
      daysCount: diffDaysInclusive(start, end),
    };
  }

  if (filter.preset === 'year') {
    const y = anchorDateObj.getUTCFullYear();
    const start = `${y}-01-01`;
    const end = `${y}-12-31`;
    const prevStart = `${y - 1}-01-01`;
    const prevEnd = `${y - 1}-12-31`;
    return {
      preset: 'year',
      startDate: start,
      endDate: end,
      prevStartDate: prevStart,
      prevEndDate: prevEnd,
      label: `Tahun · ${y}`,
      comparisonLabel: `vs Tahun ${y - 1}`,
      isCycleBased: false,
      daysCount: diffDaysInclusive(start, end),
    };
  }

  if (filter.preset === 'cycle') {
    const cycles = getAvailableCycles(baglogs);
    const chosen = cycles.find((c) => c.key === filter.cycleKey) || cycles[0];
    if (chosen) {
      const span = diffDaysInclusive(chosen.startDate, chosen.endDate);
      const prevEnd = addDays(chosen.startDate, -1);
      const prevStart = addDays(prevEnd, -(span - 1));
      return {
        preset: 'cycle',
        startDate: chosen.startDate,
        endDate: chosen.endDate,
        prevStartDate: prevStart,
        prevEndDate: prevEnd,
        label: `Siklus Budidaya · ${chosen.key} (${chosen.startDate} s/d ${chosen.endDate})`,
        comparisonLabel: `vs rentang sebelumnya (${span} hari)`,
        isCycleBased: true,
        daysCount: span,
      };
    }
    // Fallback to current 30-day cycle window if no batch recorded yet
    const end = anchor;
    const start = addDays(end, -29);
    const prevEnd = addDays(start, -1);
    const prevStart = addDays(prevEnd, -29);
    return {
      preset: 'cycle',
      startDate: start,
      endDate: end,
      prevStartDate: prevStart,
      prevEndDate: prevEnd,
      label: `Siklus Operasional · ${start} s/d ${end} (Belum ada batch baglog)`,
      comparisonLabel: `vs ${prevStart} s/d ${prevEnd}`,
      isCycleBased: true,
      daysCount: 30,
    };
  }

  // Custom date range
  const rawStart = (filter.customStart || anchor).slice(0, 10);
  const rawEnd = (filter.customEnd || anchor).slice(0, 10);
  const startDate = rawStart <= rawEnd ? rawStart : rawEnd;
  const endDate = rawStart <= rawEnd ? rawEnd : rawStart;
  const days = diffDaysInclusive(startDate, endDate);
  const prevEndDate = addDays(startDate, -1);
  const prevStartDate = addDays(prevEndDate, -(days - 1));

  return {
    preset: 'custom',
    startDate,
    endDate,
    prevStartDate,
    prevEndDate,
    label: `Periode Kustom · ${startDate} s/d ${endDate} (${days} hari)`,
    comparisonLabel: `vs ${prevStartDate} s/d ${prevEndDate}`,
    isCycleBased: false,
    daysCount: days,
  };
}

export function stepPeriodAnchor(filter: PeriodFilterState, direction: -1 | 1): PeriodFilterState {
  const anchor = parseDate(filter.anchorDate || todayIso());
  if (filter.preset === 'day') {
    return { ...filter, anchorDate: addDays(filter.anchorDate, direction) };
  }
  if (filter.preset === 'week') {
    return { ...filter, anchorDate: addDays(filter.anchorDate, direction * 7) };
  }
  if (filter.preset === 'month') {
    const next = new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth() + direction, 1));
    return { ...filter, anchorDate: toIsoDate(next) };
  }
  if (filter.preset === 'year') {
    const next = new Date(Date.UTC(anchor.getUTCFullYear() + direction, 0, 1));
    return { ...filter, anchorDate: toIsoDate(next) };
  }
  const span = diffDaysInclusive(filter.customStart, filter.customEnd);
  return {
    ...filter,
    customStart: addDays(filter.customStart, direction * span),
    customEnd: addDays(filter.customEnd, direction * span),
  };
}

export function isDateInRange(dateOrTimestamp: string | undefined | null, startIso: string, endIso: string): boolean {
  if (!dateOrTimestamp) return false;
  const d = String(dateOrTimestamp).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  return d >= startIso && d <= endIso;
}
