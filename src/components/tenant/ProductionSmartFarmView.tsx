import React, { useEffect, useMemo, useState } from 'react';
import { Line, LineChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { CheckCircle2, Thermometer, UserPlus } from 'lucide-react';
import { saveCrudRecord, deleteCrudRecord } from '../../services/crudService';
import { buildBaglogSummaryRows } from '../../services/kpiService';
import type { CrudFieldRule } from '../../services/validationService';
import { computeProductionForecast } from '../../lib/financialEngine';
import { extractMasterCycles } from '../../lib/masterDataEngine';
import { formatIdr, formatKg, formatPct, todayIso } from '../../lib/formatters';
import { STANDARD_TOAST_MESSAGES, useToast } from '../../context/ToastContext';
import type {
  BaglogBatch,
  ClimateRecord,
  EmployeeRecord,
  MasterItem,
  PayrollRecord,
  ProductionRecord,
  SupplierRecord,
  TenantRole,
} from '../../types/farmo';
import { KpiMetric, PanelCard } from '../ui/Primitives';
import { MotionButton } from '../motion/MotionPrimitives';
import { KpiDrilldownModal, type KpiDrilldownData } from '../dashboard/KpiDrilldownModal';
import { TableToolbar } from '../shared/TableToolbar';
import { DataTable, type DataTableColumn } from '../shared/DataTable';
import { UniversalFormModal } from '../shared/UniversalFormModal';
import { DeleteConfirmationModal } from '../shared/DeleteConfirmationModal';

interface Props {
  tenantId: string;
  uid: string;
  role: TenantRole;
  initialSubTab?: SubTab;
  onSubTabChange?: (sub: SubTab) => void;
  production: ProductionRecord[];
  baglogs: BaglogBatch[];
  climate: ClimateRecord[];
  employees: EmployeeRecord[];
  payroll: PayrollRecord[];
  masterItems?: MasterItem[];
  suppliers?: SupplierRecord[];
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

type SubTab = 'production' | 'baglogs' | 'climate' | 'payroll';

export function ProductionSmartFarmView({
  tenantId,
  role,
  initialSubTab,
  onSubTabChange,
  production,
  baglogs,
  climate,
  employees,
  payroll,
  masterItems = [],
  suppliers = [],
  onRefresh,
}: Props) {
  const { showLoading, resolveToast } = useToast();
  const [subTab, setSubTab] = useState<SubTab>(initialSubTab || 'production');

  useEffect(() => {
    if (initialSubTab) setSubTab(initialSubTab);
  }, [initialSubTab]);

  const switchSub = (next: SubTab) => {
    setSubTab(next);
    onSubTabChange?.(next);
  };

  const canCreate = ['tenant_super_admin', 'admin', 'pengelola', 'finance', 'anggota'].includes(role);
  const canEdit = ['tenant_super_admin', 'admin', 'pengelola', 'finance'].includes(role);
  const canDelete = ['tenant_super_admin', 'admin'].includes(role);

  const cycles = useMemo(
    () => extractMasterCycles(masterItems, baglogs).filter((c) => c.status !== 'Dibatalkan' && c.status !== 'Selesai'),
    [masterItems, baglogs],
  );
  const activeEmployees = useMemo(() => employees.filter((e) => e.active), [employees]);
  const batchChoices = useMemo(
    () => Array.from(new Set([...baglogs.map((b) => b.batchCode), ...cycles.map((c) => c.cycleCode)].filter(Boolean))),
    [baglogs, cycles],
  );

  // Drilldown KPI state
  const [activeKpiKey, setActiveKpiKey] = useState<'daily' | 'weekly' | 'monthly' | 'workers' | null>(null);

  // Toolbar search / filter / sort state per subTab
  const [search, setSearch] = useState('');
  const [filterVal, setFilterVal] = useState('all');
  const [sortBy, setSortBy] = useState('newest');

  useEffect(() => {
    setSearch('');
    setFilterVal('all');
    setSortBy('newest');
  }, [subTab]);

  // CRUD Modal States
  const [prodModal, setProdModal] = useState<{ open: boolean; mode: 'create' | 'edit'; item?: ProductionRecord }>({
    open: false,
    mode: 'create',
  });
  const [baglogModal, setBaglogModal] = useState<{ open: boolean; mode: 'create' | 'edit'; item?: BaglogBatch }>({
    open: false,
    mode: 'create',
  });
  const [climateModal, setClimateModal] = useState<{ open: boolean; mode: 'create' | 'edit'; item?: ClimateRecord }>({
    open: false,
    mode: 'create',
  });
  const [empModalOpen, setEmpModalOpen] = useState(false);
  const [payrollModal, setPayrollModal] = useState<{ open: boolean; mode: 'create' | 'edit'; item?: PayrollRecord }>({
    open: false,
    mode: 'create',
  });

  const [deleteTarget, setDeleteTarget] = useState<{
    collection: 'production_records' | 'baglog_batches' | 'climate_records' | 'attendance_payroll';
    docId: string;
    label: string;
  } | null>(null);

  const forecast = useMemo(
    () => computeProductionForecast({ baglogs, production, climate }),
    [baglogs, production, climate],
  );

  // KPI Drill-down payload
  const kpiDrilldown = useMemo<KpiDrilldownData | null>(() => {
    if (!activeKpiKey) return null;
    const totalActiveBaglogs = baglogs.reduce(
      (s, b) => s + Math.max(0, b.quantity - b.failedCount - b.culledCount),
      0,
    );
    const recentProdRows = [...production]
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, 40)
      .map((p) => ({
        id: p.id,
        date: p.date,
        ref: p.batchCode || '-',
        title: `${p.kumbung} · ${p.rack}`,
        subtitle: `Grade A:${p.gradeAKg} / B:${p.gradeBKg} / C:${p.gradeCKg} kg · Petugas ${p.officer || '-'}`,
        badge: `${p.harvestKg > 0 ? Math.round(((p.gradeAKg + p.gradeBKg + p.gradeCKg) / p.harvestKg) * 100) : 0}% layak`,
        amount: p.harvestKg,
        amountLabel: formatKg(p.harvestKg),
      }));

    if (activeKpiKey === 'daily') {
      return {
        id: 'prod_forecast_daily',
        layoutId: 'prod-kpi-daily',
        title: 'Estimasi Panen Harian',
        subtitle: 'Proyeksi hasil panen per hari berdasarkan populasi baglog aktif & kondisi iklim',
        heroValue: formatKg(forecast.estimatedDailyKg),
        heroLabel: 'Estimasi Harian (ESTIMASI)',
        periodLabel: 'Proyeksi Berjalan (Harian)',
        formulaNote:
          'Estimasi Harian dihitung dari rata-rata panen historis dan kapasitas produktif baglog aktif yang disesuaikan dengan faktor suhu/RH terkini.',
        breakdown: [
          { label: 'Populasi Baglog Aktif', value: `${totalActiveBaglogs.toLocaleString('id-ID')} baglog` },
          { label: 'Jumlah Batch Produktif', value: `${baglogs.filter((b) => b.status === 'productive').length} batch` },
          { label: 'Faktor Risiko Penurunan', value: forecast.declineRisk },
          { label: 'Estimasi Panen Harian', value: formatKg(forecast.estimatedDailyKg), isTotal: true },
        ],
        rowsTitle: 'Riwayat Panen Harian Terakhir',
        rows: recentProdRows,
        ctaLabel: 'Lihat Siklus Baglog',
        onCtaClick: () => switchSub('baglogs'),
      };
    }

    if (activeKpiKey === 'weekly') {
      const last7Total = production
        .slice(0, 14)
        .reduce((s, p) => s + Number(p.harvestKg || 0), 0);
      return {
        id: 'prod_forecast_weekly',
        layoutId: 'prod-kpi-weekly',
        title: 'Estimasi Panen Mingguan',
        subtitle: 'Proyeksi 7 hari ke depan dibanding histori panen terakhir',
        heroValue: formatKg(forecast.estimatedWeeklyKg),
        heroLabel: 'Estimasi Mingguan (7 Hari)',
        periodLabel: 'Proyeksi 7 Hari',
        formulaNote: 'Estimasi Mingguan = Estimasi Panen Harian × 7 hari operasional.',
        breakdown: [
          { label: 'Estimasi Harian', value: formatKg(forecast.estimatedDailyKg) },
          { label: 'Faktor Hari Operasional', value: '7 hari' },
          { label: 'Akumulasi Catatan Terbaru', value: formatKg(last7Total) },
          { label: 'Estimasi Mingguan', value: formatKg(forecast.estimatedWeeklyKg), isTotal: true },
        ],
        rowsTitle: 'Catatan Panen Sumber',
        rows: recentProdRows,
        ctaLabel: 'Monitor Suhu & RH',
        onCtaClick: () => switchSub('climate'),
      };
    }

    if (activeKpiKey === 'monthly') {
      return {
        id: 'prod_forecast_monthly',
        layoutId: 'prod-kpi-monthly',
        title: 'Estimasi Panen Bulanan & Kapasitas Baglog',
        subtitle: 'Proyeksi 30 hari berdasar populasi baglog aktif serta tingkat kegagalan',
        heroValue: formatKg(forecast.estimatedMonthlyKg),
        heroLabel: 'Estimasi Bulanan (30 Hari)',
        periodLabel: 'Proyeksi 30 Hari',
        formulaNote: 'Estimasi Bulanan = Estimasi Harian × 30 hari dengan pemantauan risiko penurunan hasil.',
        breakdown: [
          { label: 'Baglog Aktif Saat Ini', value: `${totalActiveBaglogs.toLocaleString('id-ID')} baglog` },
          { label: 'Estimasi Mingguan', value: formatKg(forecast.estimatedWeeklyKg) },
          { label: 'Level Risiko Penurunan', value: forecast.declineRisk },
          { label: 'Estimasi Panen Bulanan', value: formatKg(forecast.estimatedMonthlyKg), isTotal: true },
        ],
        rowsTitle: 'Daftar Batch Baglog Aktif',
        rows: buildBaglogSummaryRows(baglogs),
        ctaLabel: 'Buka Siklus Baglog',
        onCtaClick: () => switchSub('baglogs'),
      };
    }

    return {
      id: 'prod_recommended_workers',
      layoutId: 'prod-kpi-workers',
      title: 'Rekomendasi Tenaga Kerja Kumbung',
      subtitle: 'Perbandingan kebutuhan tenaga kerja berdasar kapasitas baglog vs pekerja aktif terdaftar',
      heroValue: `${forecast.recommendedWorkers} orang`,
      heroLabel: 'Kebutuhan Tenaga Kerja Disarankan',
      periodLabel: 'Kapasitas Operasional Saat Ini',
      formulaNote: 'Kebutuhan tenaga kerja dihitung dari beban harian pemeliharaan, panen, dan pengemasan per kapasitas kumbung.',
      breakdown: [
        { label: 'Pekerja Aktif Terdaftar', value: `${activeEmployees.length} orang` },
        { label: 'Total Pekerja di Master Data', value: `${employees.length} orang` },
        { label: 'Estimasi Kapasitas Panen / Hari', value: formatKg(forecast.estimatedDailyKg) },
        { label: 'Tenaga Kerja Disarankan', value: `${forecast.recommendedWorkers} orang`, isTotal: true },
      ],
      rowsTitle: 'Daftar Pekerja Aktif',
      rows: activeEmployees.map((e) => ({
        id: e.id,
        date: e.joinedAt || '-',
        ref: e.employeeCode || 'EMP',
        title: `${e.name} · ${e.roleTitle}`,
        subtitle: `Skema ${e.wageSystem || 'hybrid'} · ${formatIdr(e.dailyWage)}/hari + ${formatIdr(e.perKgRate)}/kg`,
        badge: e.active ? 'Aktif' : 'Nonaktif',
        amount: e.dailyWage,
        amountLabel: formatIdr(e.dailyWage),
      })),
      ctaLabel: 'Buka Absensi & Upah',
      onCtaClick: () => switchSub('payroll'),
    };
  }, [activeKpiKey, baglogs, production, forecast, activeEmployees, employees]);

  // Filtered lists
  const kumbungChoices = useMemo(
    () => Array.from(new Set(production.map((p) => p.kumbung).filter(Boolean))).sort(),
    [production],
  );

  const filteredProduction = useMemo(() => {
    const q = search.trim().toLowerCase();
    const out = production.filter((p) => {
      if (filterVal !== 'all' && p.kumbung !== filterVal) return false;
      if (!q) return true;
      return (
        p.kumbung.toLowerCase().includes(q) ||
        p.rack.toLowerCase().includes(q) ||
        p.batchCode.toLowerCase().includes(q) ||
        p.officer.toLowerCase().includes(q) ||
        p.date.includes(q)
      );
    });
    if (sortBy === 'oldest') out.sort((a, b) => a.date.localeCompare(b.date));
    else if (sortBy === 'value_desc') out.sort((a, b) => b.harvestKg - a.harvestKg);
    else if (sortBy === 'value_asc') out.sort((a, b) => a.harvestKg - b.harvestKg);
    else out.sort((a, b) => b.date.localeCompare(a.date));
    return out;
  }, [production, search, filterVal, sortBy]);

  const filteredBaglogs = useMemo(() => {
    const q = search.trim().toLowerCase();
    const out = baglogs.filter((b) => {
      if (filterVal !== 'all' && b.status !== filterVal) return false;
      if (!q) return true;
      return (
        b.batchCode.toLowerCase().includes(q) ||
        b.supplier.toLowerCase().includes(q) ||
        b.kumbungLocation.toLowerCase().includes(q)
      );
    });
    if (sortBy === 'oldest') out.sort((a, b) => a.purchaseDate.localeCompare(b.purchaseDate));
    else if (sortBy === 'value_desc') out.sort((a, b) => b.quantity - a.quantity);
    else if (sortBy === 'value_asc') out.sort((a, b) => a.quantity - b.quantity);
    else out.sort((a, b) => b.purchaseDate.localeCompare(a.purchaseDate));
    return out;
  }, [baglogs, search, filterVal, sortBy]);

  const filteredClimate = useMemo(() => {
    const q = search.trim().toLowerCase();
    const out = climate.filter((c) => {
      if (filterVal !== 'all' && c.status !== filterVal) return false;
      if (!q) return true;
      return (
        c.location.toLowerCase().includes(q) ||
        c.officer.toLowerCase().includes(q) ||
        c.recordedAt.toLowerCase().includes(q)
      );
    });
    if (sortBy === 'oldest') out.sort((a, b) => a.recordedAt.localeCompare(b.recordedAt));
    else out.sort((a, b) => b.recordedAt.localeCompare(a.recordedAt));
    return out;
  }, [climate, search, filterVal, sortBy]);

  const filteredPayroll = useMemo(() => {
    const q = search.trim().toLowerCase();
    const out = payroll.filter((p) => {
      if (filterVal !== 'all' && p.status !== filterVal) return false;
      if (!q) return true;
      return p.employeeName.toLowerCase().includes(q) || p.date.includes(q);
    });
    if (sortBy === 'oldest') out.sort((a, b) => a.date.localeCompare(b.date));
    else if (sortBy === 'value_desc') out.sort((a, b) => b.netPay - a.netPay);
    else if (sortBy === 'value_asc') out.sort((a, b) => a.netPay - b.netPay);
    else out.sort((a, b) => b.date.localeCompare(a.date));
    return out;
  }, [payroll, search, filterVal, sortBy]);

  // Field definitions for UniversalFormModal
  const prodFields = useMemo<CrudFieldRule[]>(
    () => [
      { name: 'date', label: 'Tanggal Panen', type: 'date', required: true },
      { name: 'kumbung', label: 'Lokasi Kumbung', type: 'text', required: true, placeholder: 'Kumbung 1' },
      { name: 'rack', label: 'Rak', type: 'text', required: true, placeholder: 'Rak A' },
      { name: 'batchCode', label: 'Batch Baglog / Siklus', type: 'datalist', required: true, datalistOptions: batchChoices },
      { name: 'gradeAKg', label: 'Grade A (kg)', type: 'number', min: 0, step: '0.1', required: true },
      { name: 'gradeBKg', label: 'Grade B (kg)', type: 'number', min: 0, step: '0.1' },
      { name: 'gradeCKg', label: 'Grade C (kg)', type: 'number', min: 0, step: '0.1' },
      { name: 'damagedKg', label: 'Rusak (kg)', type: 'number', min: 0, step: '0.1' },
      { name: 'unsellableKg', label: 'Afkir (kg)', type: 'number', min: 0, step: '0.1' },
      { name: 'targetKg', label: 'Target Harian (kg)', type: 'number', min: 0, step: '0.1' },
      {
        name: 'officer',
        label: 'Petugas Panen',
        type: 'datalist',
        colSpan: 2,
        datalistOptions: activeEmployees.map((e) => e.name),
        placeholder: 'Pilih atau ketik nama petugas...',
      },
    ],
    [batchChoices, activeEmployees],
  );

  const baglogFields = useMemo<CrudFieldRule[]>(
    () => [
      { name: 'batchCode', label: 'Kode Batch', type: 'text', required: true, placeholder: 'BLG-001' },
      {
        name: 'supplier',
        label: 'Vendor / Supplier',
        type: 'datalist',
        datalistOptions: ['Internal / Mitra', ...suppliers.map((s) => s.name)],
        placeholder: 'Internal / Mitra',
      },
      { name: 'quantity', label: 'Jumlah Baglog', type: 'number', min: 1, step: '1', required: true },
      { name: 'unitPrice', label: 'Harga / Baglog (IDR)', type: 'currency', min: 0, required: true },
      { name: 'kumbungLocation', label: 'Lokasi Kumbung', type: 'text', required: true },
      { name: 'purchaseDate', label: 'Tanggal Masuk', type: 'date', required: true },
      {
        name: 'status',
        label: 'Status Siklus',
        type: 'select',
        required: true,
        options: [
          { value: 'incubating', label: 'Inkubasi' },
          { value: 'productive', label: 'Produktif' },
          { value: 'completed', label: 'Selesai' },
        ],
      },
      { name: 'failedCount', label: 'Jumlah Gagal / Kontaminasi', type: 'number', min: 0, step: '1' },
    ],
    [suppliers],
  );

  const climateFields = useMemo<CrudFieldRule[]>(
    () => [
      { name: 'location', label: 'Lokasi Kumbung', type: 'text', required: true, placeholder: 'Kumbung 1' },
      { name: 'recordedAt', label: 'Waktu Pengukuran', type: 'text', required: true, placeholder: 'YYYY-MM-DD HH:mm' },
      { name: 'tempC', label: 'Suhu (°C)', type: 'number', min: -10, max: 70, step: '0.1', required: true },
      { name: 'humidityRh', label: 'Kelembapan (% RH)', type: 'number', min: 0, max: 100, step: '0.1', required: true },
      {
        name: 'officer',
        label: 'Petugas Pencatat',
        type: 'datalist',
        colSpan: 2,
        datalistOptions: activeEmployees.map((e) => e.name),
      },
    ],
    [activeEmployees],
  );

  const empFields = useMemo<CrudFieldRule[]>(
    () => [
      { name: 'name', label: 'Nama Pekerja', type: 'text', required: true, placeholder: 'Nama lengkap...' },
      { name: 'roleTitle', label: 'Jabatan / Tugas', type: 'text', required: true, placeholder: 'Petugas Kumbung' },
      {
        name: 'wageSystem',
        label: 'Sistem Upah',
        type: 'select',
        required: true,
        options: [
          { value: 'hybrid', label: 'Harian + Insentif/kg' },
          { value: 'daily', label: 'Harian Tetap' },
          { value: 'per_kg', label: 'Borongan Per Kg' },
        ],
      },
      { name: 'dailyWage', label: 'Upah Harian (IDR)', type: 'currency', min: 0, required: true },
      { name: 'perKgRate', label: 'Tarif / Kg Panen (IDR)', type: 'currency', min: 0, required: true },
      { name: 'phone', label: 'No. Telepon', type: 'text', placeholder: '08...' },
    ],
    [],
  );

  const payrollFields = useMemo<CrudFieldRule[]>(
    () => [
      {
        name: 'employeeId',
        label: 'Pekerja',
        type: 'select',
        required: true,
        colSpan: 2,
        options: activeEmployees.map((e) => ({
          value: e.id,
          label: `${e.name} · ${formatIdr(e.dailyWage)}/hr + ${formatIdr(e.perKgRate)}/kg`,
        })),
      },
      { name: 'date', label: 'Tanggal Slip', type: 'date', required: true },
      { name: 'hoursWorked', label: 'Jam Kerja', type: 'number', min: 0, max: 24, required: true },
      { name: 'harvestKg', label: 'Hasil Panen (kg)', type: 'number', min: 0, step: '0.1', required: true },
      { name: 'overtime', label: 'Lembur (IDR)', type: 'currency', min: 0 },
      { name: 'bonus', label: 'Bonus (IDR)', type: 'currency', min: 0 },
      { name: 'deductions', label: 'Potongan (IDR)', type: 'currency', min: 0 },
      {
        name: 'status',
        label: 'Status Pembayaran',
        type: 'select',
        required: true,
        colSpan: 2,
        options: [
          { value: 'pending', label: 'Pending (Belum Dibayar)' },
          { value: 'paid', label: 'Paid (Sudah Dibayar)' },
        ],
      },
    ],
    [activeEmployees],
  );

  const computePay = (vals: Record<string, unknown>) => {
    const emp =
      activeEmployees.find((e) => e.id === String(vals.employeeId || '')) ||
      employees.find((e) => e.id === String(vals.employeeId || ''));
    if (!emp) return { baseWage: 0, kgIncentive: 0, netPay: 0, employeeName: '' };
    const sys = emp.wageSystem || 'hybrid';
    const kg = Number(vals.harvestKg || 0);
    const baseWage = sys === 'per_kg' ? 0 : emp.dailyWage;
    const kgIncentive = sys === 'daily' ? 0 : kg * emp.perKgRate;
    const ot = Number(vals.overtime || 0);
    const bon = Number(vals.bonus || 0);
    const ded = Number(vals.deductions || 0);
    return {
      baseWage,
      kgIncentive,
      netPay: Math.max(0, baseWage + kgIncentive + ot + bon - ded),
      employeeName: emp.name,
    };
  };

  // Columns definitions
  const prodColumns: DataTableColumn<ProductionRecord>[] = [
    { key: 'date', label: 'Tanggal', render: (p) => <span className="font-mono">{p.date}</span> },
    {
      key: 'loc',
      label: 'Kumbung / Batch',
      render: (p) => (
        <div>
          <div className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">{p.kumbung} · {p.rack}</div>
          <div className="text-[#5B6D62] dark:text-[#96AEA0]">{p.batchCode} · {p.officer || '-'}</div>
        </div>
      ),
    },
    { key: 'total', label: 'Total Panen', align: 'right', render: (p) => <span className="font-mono font-semibold">{formatKg(p.harvestKg)}</span> },
    { key: 'grades', label: 'A / B / C', align: 'right', render: (p) => <span className="font-mono">{p.gradeAKg}/{p.gradeBKg}/{p.gradeCKg}</span> },
    {
      key: 'sellable',
      label: 'Layak Jual',
      align: 'right',
      render: (p) => {
        const sellable = p.gradeAKg + p.gradeBKg + p.gradeCKg;
        const pct = p.harvestKg > 0 ? (sellable / p.harvestKg) * 100 : 0;
        return <span className="font-mono text-[#16794B] dark:text-[#7FD19C]">{formatPct(pct)}</span>;
      },
    },
  ];

  const baglogColumns: DataTableColumn<BaglogBatch>[] = [
    {
      key: 'batch',
      label: 'Batch & Supplier',
      render: (b) => (
        <div>
          <div className="font-semibold font-mono text-[#0C3B2E] dark:text-[#86C390]">{b.batchCode}</div>
          <div className="text-[#5B6D62]">{b.supplier} · {formatIdr(b.totalCost)}</div>
        </div>
      ),
    },
    { key: 'loc', label: 'Lokasi', render: (b) => b.kumbungLocation },
    {
      key: 'qty',
      label: 'Aktif / Total',
      align: 'right',
      render: (b) => {
        const active = Math.max(0, b.quantity - b.failedCount - b.culledCount);
        return <span className="font-mono">{active.toLocaleString('id-ID')} / {b.quantity.toLocaleString('id-ID')}</span>;
      },
    },
    {
      key: 'fail',
      label: 'Gagal',
      align: 'right',
      render: (b) => {
        const rate = b.quantity > 0 ? ((b.failedCount + b.culledCount) / b.quantity) * 100 : 0;
        return <span className="font-mono">{formatPct(rate)}</span>;
      },
    },
    {
      key: 'status',
      label: 'Status',
      align: 'right',
      render: (b) => <span className="uppercase font-medium font-mono">{b.status}</span>,
    },
  ];

  const climateColumns: DataTableColumn<ClimateRecord>[] = [
    { key: 'recordedAt', label: 'Waktu', render: (c) => <span className="font-mono">{c.recordedAt}</span> },
    {
      key: 'location',
      label: 'Lokasi & Petugas',
      render: (c) => (
        <div>
          <div className="font-semibold">{c.location}</div>
          <div className="text-[#5B6D62]">{c.officer || 'Petugas'} · {c.source}</div>
        </div>
      ),
    },
    { key: 'temp', label: 'Suhu', align: 'right', render: (c) => <span className="font-mono">{c.tempC}°C</span> },
    { key: 'rh', label: 'Kelembapan', align: 'right', render: (c) => <span className="font-mono">{c.humidityRh}% RH</span> },
    {
      key: 'status',
      label: 'Status',
      align: 'right',
      render: (c) => (
        <span
          className={`uppercase font-mono font-semibold ${
            c.status === 'optimal' ? 'text-[#16794B] dark:text-[#7FD19C]' : c.status === 'critical' ? 'text-red-600' : 'text-[#BB8A52]'
          }`}
        >
          {c.status}
        </span>
      ),
    },
  ];

  const payrollColumns: DataTableColumn<PayrollRecord>[] = [
    { key: 'date', label: 'Tanggal', render: (p) => <span className="font-mono">{p.date}</span> },
    {
      key: 'employee',
      label: 'Pekerja',
      render: (p) => (
        <div>
          <div className="font-semibold">{p.employeeName}</div>
          <div className="text-[#5B6D62]">{p.hoursWorked} jam · Pokok {formatIdr(p.baseWage)}</div>
        </div>
      ),
    },
    { key: 'harvest', label: 'Panen', align: 'right', render: (p) => <span className="font-mono">{formatKg(p.harvestKg)}</span> },
    { key: 'netPay', label: 'Total Bersih', align: 'right', render: (p) => <span className="font-mono font-semibold">{formatIdr(p.netPay)}</span> },
    {
      key: 'status',
      label: 'Status',
      align: 'right',
      render: (p) => (
        <span className={`uppercase font-mono font-semibold ${p.status === 'paid' ? 'text-[#16794B] dark:text-[#7FD19C]' : 'text-[#BB8A52]'}`}>
          {p.status}
        </span>
      ),
    },
  ];

  const sectionTitles: Record<SubTab, string> = {
    production: 'Produksi, QC & Forecasting',
    baglogs: 'Siklus Baglog & Produktivitas',
    climate: 'Monitor Suhu & RH (ESP32)',
    payroll: 'Absensi & Penggajian Pekerja',
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-[#0C3B2E] dark:text-[#EAF3ED]">
          Produksi &amp; Smart Farm — {sectionTitles[subTab]}
        </h2>
        <p className="text-xs text-[#5B6D62] dark:text-[#96AEA0] mt-0.5">
          Catatan panen harian, kontrol siklus baglog, pemantauan mikroklimat kumbung &amp; slip upah terintegrasi
        </p>
      </div>

      {/* 1. PRODUKSI & QC */}
      {subTab === 'production' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <KpiMetric
              layoutId="prod-kpi-daily"
              label="Estimasi Panen Harian"
              value={formatKg(forecast.estimatedDailyKg)}
              meta="Label: ESTIMASI"
              tone="positive"
              onClick={() => setActiveKpiKey('daily')}
            />
            <KpiMetric
              layoutId="prod-kpi-weekly"
              label="Estimasi Mingguan"
              value={formatKg(forecast.estimatedWeeklyKg)}
              meta="Label: ESTIMASI"
              onClick={() => setActiveKpiKey('weekly')}
            />
            <KpiMetric
              layoutId="prod-kpi-monthly"
              label="Estimasi Bulanan"
              value={formatKg(forecast.estimatedMonthlyKg)}
              meta={`Risiko: ${forecast.declineRisk}`}
              onClick={() => setActiveKpiKey('monthly')}
            />
            <KpiMetric
              layoutId="prod-kpi-workers"
              label="Tenaga Kerja Disarankan"
              value={`${forecast.recommendedWorkers} orang`}
              meta="Berdasarkan estimasi kapasitas"
              onClick={() => setActiveKpiKey('workers')}
            />
          </div>

          <PanelCard title="Riwayat Panen & Quality Control" subtitle="Pencatatan hasil per kumbung, rak, batch & grade">
            <div className="space-y-4">
              <TableToolbar
                searchQuery={search}
                onSearchChange={setSearch}
                searchPlaceholder="Cari kumbung, batch, petugas..."
                sortValue={sortBy}
                onSortChange={setSortBy}
                sortOptions={[
                  { value: 'newest', label: 'Terbaru' },
                  { value: 'oldest', label: 'Terlama' },
                  { value: 'value_desc', label: 'Panen Tertinggi' },
                  { value: 'value_asc', label: 'Panen Terendah' },
                ]}
                filters={
                  kumbungChoices.length > 0
                    ? [
                        {
                          id: 'kumbung',
                          label: 'Kumbung',
                          value: filterVal,
                          onChange: setFilterVal,
                          allLabel: 'Semua Kumbung',
                          options: kumbungChoices.map((k) => ({ value: k, label: k })),
                        },
                      ]
                    : []
                }
                onResetFilters={() => {
                  setSearch('');
                  setFilterVal('all');
                  setSortBy('newest');
                }}
                totalCount={production.length}
                filteredCount={filteredProduction.length}
                entityLabel="catatan panen"
                canAdd={canCreate}
                addButtonLabel="Catat Produksi & QC"
                onAddClick={() => setProdModal({ open: true, mode: 'create' })}
              />

              <DataTable
                data={filteredProduction}
                columns={prodColumns}
                canEdit={canEdit}
                canDelete={canDelete}
                onEdit={(row) => setProdModal({ open: true, mode: 'edit', item: row })}
                onDelete={(row) =>
                  setDeleteTarget({
                    collection: 'production_records',
                    docId: row.id,
                    label: `${row.date} · ${row.kumbung} (${formatKg(row.harvestKg)})`,
                  })
                }
                emptyTitle="Belum Ada Catatan Panen"
                emptyDescription="Tambahkan hasil panen harian beserta klasifikasi Grade A/B/C."
              />
            </div>
          </PanelCard>
        </div>
      )}

      {/* 2. BAGLOGS */}
      {subTab === 'baglogs' && (
        <PanelCard title="Monitor Siklus & Produktivitas Baglog" subtitle="Pantau populasi baglog aktif, tingkat kegagalan, dan asal vendor">
          <div className="space-y-4">
            <TableToolbar
              searchQuery={search}
              onSearchChange={setSearch}
              searchPlaceholder="Cari kode batch, supplier, kumbung..."
              sortValue={sortBy}
              onSortChange={setSortBy}
              sortOptions={[
                { value: 'newest', label: 'Terbaru' },
                { value: 'oldest', label: 'Terlama' },
                { value: 'value_desc', label: 'Populasi Terbanyak' },
                { value: 'value_asc', label: 'Populasi Terkecil' },
              ]}
              filters={[
                {
                  id: 'status',
                  label: 'Status',
                  value: filterVal,
                  onChange: setFilterVal,
                  allLabel: 'Semua Status',
                  options: [
                    { value: 'incubating', label: 'Inkubasi' },
                    { value: 'productive', label: 'Produktif' },
                    { value: 'completed', label: 'Selesai' },
                    { value: 'inactive', label: 'Nonaktif' },
                  ],
                },
              ]}
              onResetFilters={() => {
                setSearch('');
                setFilterVal('all');
                setSortBy('newest');
              }}
              totalCount={baglogs.length}
              filteredCount={filteredBaglogs.length}
              entityLabel="batch baglog"
              canAdd={canCreate}
              addButtonLabel="Tambah Batch Baglog"
              onAddClick={() => setBaglogModal({ open: true, mode: 'create' })}
            />

            <DataTable
              data={filteredBaglogs}
              columns={baglogColumns}
              canEdit={canEdit}
              canDelete={canDelete}
              onEdit={(row) => setBaglogModal({ open: true, mode: 'edit', item: row })}
              onDelete={(row) =>
                setDeleteTarget({
                  collection: 'baglog_batches',
                  docId: row.id,
                  label: `${row.batchCode} · ${row.kumbungLocation}`,
                })
              }
              renderExtraActions={(b) =>
                b.status !== 'completed' && canEdit ? (
                  <button
                    type="button"
                    onClick={async () => {
                      const toastId = showLoading(STANDARD_TOAST_MESSAGES.loading);
                      try {
                        await saveCrudRecord({
                          tenantId,
                          collection: 'baglog_batches',
                          docId: b.id,
                          payload: { ...b, failedCount: b.failedCount + 10 },
                        });
                        await onRefresh();
                        resolveToast(toastId, `Gagal batch ${b.batchCode} ditambah +10.`, 'success');
                      } catch (err) {
                        resolveToast(
                          toastId,
                          err instanceof Error ? err.message : STANDARD_TOAST_MESSAGES.error,
                          'error',
                        );
                      }
                    }}
                    className="px-2 py-1 rounded border border-[#D4DFD7] dark:border-[#244435] text-[11px] hover:bg-[#F3F6F4] dark:hover:bg-[#152B21]"
                  >
                    +10 Gagal
                  </button>
                ) : null
              }
            />
          </div>
        </PanelCard>
      )}

      {/* 3. CLIMATE */}
      {subTab === 'climate' && (
        <div className="space-y-6">
          <PanelCard
            title="Grafik & Log Suhu / Kelembapan Aktual"
            subtitle="Batas optimal jamur tiram: 22–28°C · 80–90% RH"
            action={
              canCreate && (
                <MotionButton
                  type="button"
                  onClick={() => setClimateModal({ open: true, mode: 'create' })}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0C3B2E] text-white text-xs font-semibold"
                >
                  <Thermometer className="w-3.5 h-3.5" />
                  Catat Pengukuran Iklim
                </MotionButton>
              )
            }
          >
            <div className="space-y-5">
              {climate.length > 0 && (
                <div className="h-60">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={[...climate].reverse().slice(-20)}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8E3" />
                      <XAxis dataKey="recordedAt" tick={{ fontSize: 10 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Line type="monotone" dataKey="tempC" name="Suhu (°C)" stroke="#BB8A52" strokeWidth={2} />
                      <Line type="monotone" dataKey="humidityRh" name="RH (%)" stroke="#0C3B2E" strokeWidth={2} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}

              <TableToolbar
                searchQuery={search}
                onSearchChange={setSearch}
                searchPlaceholder="Cari lokasi atau petugas..."
                sortValue={sortBy}
                onSortChange={setSortBy}
                sortOptions={[
                  { value: 'newest', label: 'Terbaru' },
                  { value: 'oldest', label: 'Terlama' },
                ]}
                filters={[
                  {
                    id: 'climate_status',
                    label: 'Status',
                    value: filterVal,
                    onChange: setFilterVal,
                    allLabel: 'Semua Status',
                    options: [
                      { value: 'optimal', label: 'Optimal' },
                      { value: 'warning', label: 'Warning' },
                      { value: 'critical', label: 'Critical' },
                    ],
                  },
                ]}
                onResetFilters={() => {
                  setSearch('');
                  setFilterVal('all');
                  setSortBy('newest');
                }}
                totalCount={climate.length}
                filteredCount={filteredClimate.length}
                entityLabel="pengukuran"
              />

              <DataTable
                data={filteredClimate}
                columns={climateColumns}
                canEdit={canEdit}
                canDelete={canDelete}
                onEdit={(row) => setClimateModal({ open: true, mode: 'edit', item: row })}
                onDelete={(row) =>
                  setDeleteTarget({
                    collection: 'climate_records',
                    docId: row.id,
                    label: `${row.location} · ${row.tempC}°C / ${row.humidityRh}% RH (${row.recordedAt})`,
                  })
                }
                emptyTitle="Belum Ada Data Iklim"
                emptyDescription="Belum ada data sensor atau pengukuran iklim tercatat."
              />
            </div>
          </PanelCard>

          <PanelCard title="Integrasi Webhook Sensor ESP32" subtitle="Kirim pembacaan suhu dan kelembapan otomatis langsung dari perangkat mikrokontroler">
            <div className="text-xs text-[#5B6D62] dark:text-[#96AEA0] space-y-1">
              <div>Endpoint: <span className="font-mono font-semibold text-[#0C3B2E] dark:text-[#86C390]">POST /api/iot/climate-ingest</span></div>
              <div>Header wajib: <span className="font-mono">x-iot-secret</span> · Payload JSON: <span className="font-mono">{`{tenantId, location, tempC, humidityRh}`}</span></div>
            </div>
          </PanelCard>
        </div>
      )}

      {/* 4. PAYROLL */}
      {subTab === 'payroll' && (
        <PanelCard
          title="Rekap Absen & Pembayaran Upah"
          subtitle={`Terdaftar ${activeEmployees.length} pekerja aktif — perhitungan otomatis mengikuti sistem upah Master Pekerja`}
        >
          <div className="space-y-4">
            <TableToolbar
              searchQuery={search}
              onSearchChange={setSearch}
              searchPlaceholder="Cari nama pekerja atau tanggal..."
              sortValue={sortBy}
              onSortChange={setSortBy}
              sortOptions={[
                { value: 'newest', label: 'Terbaru' },
                { value: 'oldest', label: 'Terlama' },
                { value: 'value_desc', label: 'Upah Tertinggi' },
                { value: 'value_asc', label: 'Upah Terendah' },
              ]}
              filters={[
                {
                  id: 'pay_status',
                  label: 'Status',
                  value: filterVal,
                  onChange: setFilterVal,
                  allLabel: 'Semua Status',
                  options: [
                    { value: 'pending', label: 'Pending' },
                    { value: 'paid', label: 'Paid' },
                  ],
                },
              ]}
              onResetFilters={() => {
                setSearch('');
                setFilterVal('all');
                setSortBy('newest');
              }}
              totalCount={payroll.length}
              filteredCount={filteredPayroll.length}
              entityLabel="slip upah"
              canAdd={canCreate}
              addButtonLabel="Buat Slip Upah"
              onAddClick={() => setPayrollModal({ open: true, mode: 'create' })}
              extraActions={
                canCreate ? (
                  <MotionButton
                    type="button"
                    onClick={() => setEmpModalOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#0C3B2E] text-[#0C3B2E] dark:text-[#86C390] text-xs font-semibold"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    Tambah Pekerja
                  </MotionButton>
                ) : undefined
              }
            />

            <DataTable
              data={filteredPayroll}
              columns={payrollColumns}
              canEdit={canEdit}
              canDelete={canDelete}
              onEdit={(row) => setPayrollModal({ open: true, mode: 'edit', item: row })}
              onDelete={(row) =>
                setDeleteTarget({
                  collection: 'attendance_payroll',
                  docId: row.id,
                  label: `${row.employeeName} · ${row.date} (${formatIdr(row.netPay)})`,
                })
              }
              renderExtraActions={(p) =>
                canEdit ? (
                  <button
                    type="button"
                    title={p.status === 'paid' ? 'Tandai Pending' : 'Tandai Dibayar'}
                    onClick={async () => {
                      const toastId = showLoading(STANDARD_TOAST_MESSAGES.loading);
                      try {
                        const nextStatus = p.status === 'paid' ? 'pending' : 'paid';
                        await saveCrudRecord({
                          tenantId,
                          collection: 'attendance_payroll',
                          docId: p.id,
                          payload: { ...p, status: nextStatus },
                        });
                        await onRefresh();
                        resolveToast(toastId, STANDARD_TOAST_MESSAGES.updated, 'success');
                      } catch (err) {
                        resolveToast(
                          toastId,
                          err instanceof Error ? err.message : STANDARD_TOAST_MESSAGES.error,
                          'error',
                        );
                      }
                    }}
                    className="p-1.5 rounded-lg text-[#16794B] dark:text-[#7FD19C] hover:bg-[#EAF2EC] dark:hover:bg-[#152E23] transition-colors"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  </button>
                ) : null
              }
            />
          </div>
        </PanelCard>
      )}

      {/* Modal KPI Drill-down */}
      <KpiDrilldownModal data={kpiDrilldown} onClose={() => setActiveKpiKey(null)} />

      {/* Universal Form: Produksi & QC */}
      <UniversalFormModal
        open={prodModal.open}
        mode={prodModal.mode}
        title={prodModal.mode === 'edit' ? 'Edit Catatan Panen & QC' : 'Input Panen & Quality Control'}
        subtitle="Pencatatan hasil per kumbung, rak, batch baglog & klasifikasi grade"
        fields={prodFields}
        initialValues={
          prodModal.item
            ? {
                date: prodModal.item.date,
                kumbung: prodModal.item.kumbung,
                rack: prodModal.item.rack,
                batchCode: prodModal.item.batchCode,
                gradeAKg: prodModal.item.gradeAKg,
                gradeBKg: prodModal.item.gradeBKg,
                gradeCKg: prodModal.item.gradeCKg,
                damagedKg: prodModal.item.damagedKg,
                unsellableKg: prodModal.item.unsellableKg,
                targetKg: prodModal.item.targetKg,
                officer: prodModal.item.officer,
              }
            : {
                date: todayIso(),
                kumbung: 'Kumbung 1',
                rack: 'Rak A',
                batchCode: batchChoices[0] || 'BLG-001',
                gradeAKg: '',
                gradeBKg: '0',
                gradeCKg: '0',
                damagedKg: '0',
                unsellableKg: '0',
                targetKg: '50',
                officer: activeEmployees[0]?.name || '',
              }
        }
        onClose={() => setProdModal({ open: false, mode: 'create' })}
        onSubmit={async (vals, idempotencyKey) => {
          const a = Number(vals.gradeAKg || 0);
          const b = Number(vals.gradeBKg || 0);
          const c = Number(vals.gradeCKg || 0);
          const d = Number(vals.damagedKg || 0);
          const u = Number(vals.unsellableKg || 0);
          const total = a + b + c + d + u;
          if (total <= 0) {
            throw new Error('Total berat panen (Grade A/B/C/Rusak/Afkir) harus lebih dari 0 kg.');
          }
          const toastId = showLoading(STANDARD_TOAST_MESSAGES.loading);
          try {
            await saveCrudRecord({
              tenantId,
              collection: 'production_records',
              docId: prodModal.item?.id,
              idempotencyKey,
              payload: {
                date: vals.date,
                kumbung: vals.kumbung,
                rack: vals.rack,
                batchCode: vals.batchCode,
                officer: String(vals.officer || '').trim() || 'Petugas Lapangan',
                harvestKg: total,
                gradeAKg: a,
                gradeBKg: b,
                gradeCKg: c,
                damagedKg: d,
                unsellableKg: u,
                targetKg: Number(vals.targetKg || 0),
                notes: `Layak jual ${formatKg(a + b + c)}`,
              },
            });
            await onRefresh();
            resolveToast(
              toastId,
              prodModal.mode === 'edit' ? STANDARD_TOAST_MESSAGES.updated : STANDARD_TOAST_MESSAGES.created,
              'success',
            );
          } catch (err) {
            resolveToast(toastId, err instanceof Error ? err.message : STANDARD_TOAST_MESSAGES.error, 'error');
            throw err;
          }
        }}
      />

      {/* Universal Form: Baglog */}
      <UniversalFormModal
        open={baglogModal.open}
        mode={baglogModal.mode}
        title={baglogModal.mode === 'edit' ? 'Edit Batch Baglog' : 'Registrasi Batch Baglog Baru'}
        fields={baglogFields}
        initialValues={
          baglogModal.item
            ? {
                batchCode: baglogModal.item.batchCode,
                supplier: baglogModal.item.supplier,
                quantity: baglogModal.item.quantity,
                unitPrice: baglogModal.item.unitPrice,
                kumbungLocation: baglogModal.item.kumbungLocation,
                purchaseDate: baglogModal.item.purchaseDate,
                status: baglogModal.item.status,
                failedCount: baglogModal.item.failedCount,
              }
            : {
                batchCode: `BLG-${Date.now().toString().slice(-4)}`,
                supplier: 'Internal / Mitra',
                quantity: '1000',
                unitPrice: '2500',
                kumbungLocation: 'Kumbung 1',
                purchaseDate: todayIso(),
                status: 'productive',
                failedCount: '0',
              }
        }
        onClose={() => setBaglogModal({ open: false, mode: 'create' })}
        onSubmit={async (vals, idempotencyKey) => {
          const qty = Number(vals.quantity || 0);
          const price = Number(vals.unitPrice || 0);
          const toastId = showLoading(STANDARD_TOAST_MESSAGES.loading);
          try {
            await saveCrudRecord({
              tenantId,
              collection: 'baglog_batches',
              docId: baglogModal.item?.id,
              idempotencyKey,
              payload: {
                ...(baglogModal.item || {}),
                batchCode: String(vals.batchCode).trim(),
                supplier: String(vals.supplier || '').trim() || 'Internal / Mitra',
                quantity: qty,
                unitPrice: price,
                totalCost: qty * price,
                purchaseDate: vals.purchaseDate,
                kumbungEntryDate: vals.purchaseDate,
                incubationEndDate: vals.purchaseDate,
                productiveStartDate: vals.purchaseDate,
                kumbungLocation: vals.kumbungLocation,
                failedCount: Number(vals.failedCount || 0),
                culledCount: baglogModal.item?.culledCount || 0,
                status: vals.status,
              },
            });
            await onRefresh();
            resolveToast(
              toastId,
              baglogModal.mode === 'edit' ? STANDARD_TOAST_MESSAGES.updated : STANDARD_TOAST_MESSAGES.created,
              'success',
            );
          } catch (err) {
            resolveToast(toastId, err instanceof Error ? err.message : STANDARD_TOAST_MESSAGES.error, 'error');
            throw err;
          }
        }}
      />

      {/* Universal Form: Climate */}
      <UniversalFormModal
        open={climateModal.open}
        mode={climateModal.mode}
        title={climateModal.mode === 'edit' ? 'Edit Data Pengukuran Iklim' : 'Catat Pengukuran Suhu & RH Manual'}
        subtitle="Validasi batas optimal jamur tiram (22–28°C · 80–90% RH) otomatis oleh server"
        fields={climateFields}
        initialValues={
          climateModal.item
            ? {
                location: climateModal.item.location,
                recordedAt: climateModal.item.recordedAt,
                tempC: climateModal.item.tempC,
                humidityRh: climateModal.item.humidityRh,
                officer: climateModal.item.officer,
              }
            : {
                location: 'Kumbung 1',
                recordedAt: new Date().toISOString().slice(0, 16).replace('T', ' '),
                tempC: '24.5',
                humidityRh: '85',
                officer: activeEmployees[0]?.name || 'Petugas',
              }
        }
        onClose={() => setClimateModal({ open: false, mode: 'create' })}
        onSubmit={async (vals, idempotencyKey) => {
          const toastId = showLoading(STANDARD_TOAST_MESSAGES.loading);
          try {
            await saveCrudRecord({
              tenantId,
              collection: 'climate_records',
              docId: climateModal.item?.id,
              idempotencyKey,
              payload: {
                location: vals.location,
                recordedAt: vals.recordedAt,
                tempC: Number(vals.tempC),
                humidityRh: Number(vals.humidityRh),
                officer: String(vals.officer || '').trim() || 'Petugas',
                source: climateModal.item?.source || 'manual',
              },
            });
            await onRefresh();
            resolveToast(
              toastId,
              climateModal.mode === 'edit' ? STANDARD_TOAST_MESSAGES.updated : STANDARD_TOAST_MESSAGES.created,
              'success',
            );
          } catch (err) {
            resolveToast(toastId, err instanceof Error ? err.message : STANDARD_TOAST_MESSAGES.error, 'error');
            throw err;
          }
        }}
      />

      {/* Universal Form: Tambah Pekerja */}
      <UniversalFormModal
        open={empModalOpen}
        mode="create"
        title="Tambah Data Pekerja"
        subtitle="Tentukan skema upah harian, per kg panen, atau gabungan"
        fields={empFields}
        initialValues={{
          name: '',
          roleTitle: 'Petugas Kumbung',
          wageSystem: 'hybrid',
          dailyWage: '85000',
          perKgRate: '1000',
          phone: '',
        }}
        onClose={() => setEmpModalOpen(false)}
        onSubmit={async (vals, idempotencyKey) => {
          const toastId = showLoading(STANDARD_TOAST_MESSAGES.loading);
          try {
            await saveCrudRecord({
              tenantId,
              collection: 'employees',
              idempotencyKey,
              payload: {
                employeeCode: `EMP-${Date.now().toString().slice(-4)}`,
                name: String(vals.name).trim(),
                roleTitle: String(vals.roleTitle).trim(),
                wageSystem: vals.wageSystem,
                dailyWage: Number(vals.dailyWage || 0),
                perKgRate: Number(vals.perKgRate || 0),
                phone: String(vals.phone || '').trim(),
                active: true,
              },
            });
            await onRefresh();
            resolveToast(toastId, STANDARD_TOAST_MESSAGES.created, 'success');
          } catch (err) {
            resolveToast(toastId, err instanceof Error ? err.message : STANDARD_TOAST_MESSAGES.error, 'error');
            throw err;
          }
        }}
      />

      {/* Universal Form: Payroll */}
      <UniversalFormModal
        open={payrollModal.open}
        mode={payrollModal.mode}
        title={payrollModal.mode === 'edit' ? 'Edit Slip Upah & Absensi' : 'Buat Slip Upah & Absensi'}
        subtitle="Tarif dasar dan insentif otomatis membaca dari Master Pekerja"
        fields={payrollFields}
        initialValues={
          payrollModal.item
            ? {
                employeeId: payrollModal.item.employeeId,
                date: payrollModal.item.date,
                hoursWorked: payrollModal.item.hoursWorked,
                harvestKg: payrollModal.item.harvestKg,
                overtime: payrollModal.item.overtime,
                bonus: payrollModal.item.bonus,
                deductions: payrollModal.item.deductions,
                status: payrollModal.item.status,
              }
            : {
                employeeId: activeEmployees[0]?.id || '',
                date: todayIso(),
                hoursWorked: '8',
                harvestKg: '30',
                overtime: '0',
                bonus: '0',
                deductions: '0',
                status: 'pending',
              }
        }
        extraContent={(vals) => {
          const calc = computePay(vals);
          return (
            <div className="p-3 rounded-xl bg-[#F6F8F6] dark:bg-[#11241B] border border-[#E2E8E3] dark:border-[#1B3529] space-y-1 font-mono text-xs">
              <div className="flex justify-between"><span>Upah Pokok:</span><span>{formatIdr(calc.baseWage)}</span></div>
              <div className="flex justify-between"><span>Insentif Panen:</span><span>{formatIdr(calc.kgIncentive)}</span></div>
              <div className="flex justify-between font-bold text-[#0C3B2E] dark:text-[#86C390] pt-1 border-t border-[#DCE6DE] dark:border-[#1E3B2D]">
                <span>Estimasi Upah Bersih:</span>
                <span>{formatIdr(calc.netPay)}</span>
              </div>
            </div>
          );
        }}
        onClose={() => setPayrollModal({ open: false, mode: 'create' })}
        onSubmit={async (vals, idempotencyKey) => {
          const calc = computePay(vals);
          if (!calc.employeeName) {
            throw new Error('Tambahkan atau pilih pekerja aktif terlebih dahulu.');
          }
          const toastId = showLoading(STANDARD_TOAST_MESSAGES.loading);
          try {
            await saveCrudRecord({
              tenantId,
              collection: 'attendance_payroll',
              docId: payrollModal.item?.id,
              idempotencyKey,
              payload: {
                date: vals.date,
                employeeId: vals.employeeId,
                employeeName: calc.employeeName,
                hoursWorked: Number(vals.hoursWorked || 8),
                harvestKg: Number(vals.harvestKg || 0),
                baseWage: calc.baseWage,
                kgIncentive: calc.kgIncentive,
                overtime: Number(vals.overtime || 0),
                deductions: Number(vals.deductions || 0),
                bonus: Number(vals.bonus || 0),
                netPay: calc.netPay,
                status: vals.status,
              },
            });
            await onRefresh();
            resolveToast(
              toastId,
              payrollModal.mode === 'edit' ? STANDARD_TOAST_MESSAGES.updated : STANDARD_TOAST_MESSAGES.created,
              'success',
            );
          } catch (err) {
            resolveToast(toastId, err instanceof Error ? err.message : STANDARD_TOAST_MESSAGES.error, 'error');
            throw err;
          }
        }}
      />

      {/* Delete Confirmation Modal */}
      <DeleteConfirmationModal
        open={Boolean(deleteTarget)}
        itemLabel={deleteTarget?.label}
        onCancel={() => setDeleteTarget(null)}
        onConfirmDelete={async () => {
          if (!deleteTarget) return;
          const toastId = showLoading(STANDARD_TOAST_MESSAGES.loading);
          try {
            await deleteCrudRecord({
              tenantId,
              collection: deleteTarget.collection,
              docId: deleteTarget.docId,
              mode: 'hard',
            });
            await onRefresh();
            resolveToast(toastId, STANDARD_TOAST_MESSAGES.deleted, 'success');
          } catch (err) {
            resolveToast(
              toastId,
              err instanceof Error ? err.message : STANDARD_TOAST_MESSAGES.error,
              'error',
            );
            throw err;
          }
        }}
        onConfirmSoftDeactivate={
          deleteTarget?.collection === 'baglog_batches'
            ? async () => {
                if (!deleteTarget) return;
                const toastId = showLoading(STANDARD_TOAST_MESSAGES.loading);
                try {
                  await deleteCrudRecord({
                    tenantId,
                    collection: deleteTarget.collection,
                    docId: deleteTarget.docId,
                    mode: 'soft',
                  });
                  await onRefresh();
                  resolveToast(toastId, STANDARD_TOAST_MESSAGES.deactivated, 'success');
                } catch (err) {
                  resolveToast(
                    toastId,
                    err instanceof Error ? err.message : STANDARD_TOAST_MESSAGES.error,
                    'error',
                  );
                  throw err;
                }
              }
            : undefined
        }
      />
    </div>
  );
}
