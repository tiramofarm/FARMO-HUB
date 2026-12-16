import React, { useEffect, useMemo, useState } from 'react';
import { Line, LineChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Thermometer } from 'lucide-react';
import { auth } from '../../firebase';
import { createTenantDoc, updateTenantDoc } from '../../services/tenantDataService';
import { computeProductionForecast } from '../../lib/financialEngine';
import { formatIdr, formatKg, formatPct, todayIso } from '../../lib/formatters';
import type {
  BaglogBatch,
  ClimateRecord,
  EmployeeRecord,
  PayrollRecord,
  ProductionRecord,
  TenantRole,
} from '../../types/farmo';
import { KpiMetric, PanelCard } from '../ui/Primitives';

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
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

type SubTab = 'production' | 'baglogs' | 'climate' | 'payroll';

export function ProductionSmartFarmView({
  tenantId,
  uid,
  role,
  initialSubTab,
  onSubTabChange,
  production,
  baglogs,
  climate,
  employees,
  payroll,
  onRefresh,
  onNotify,
}: Props) {
  const [subTab, setSubTab] = useState<SubTab>(initialSubTab || 'production');

  useEffect(() => {
    if (initialSubTab) setSubTab(initialSubTab);
  }, [initialSubTab]);

  // Production + QC form
  const [pDate, setPDate] = useState(todayIso());
  const [pKumbung, setPKumbung] = useState('Kumbung 1');
  const [pRack, setPRack] = useState('Rak A');
  const [pBatch, setPBatch] = useState(baglogs[0]?.batchCode || 'BLG-001');
  const [pOfficer, setPOfficer] = useState('');
  const [pGradeA, setPGradeA] = useState('');
  const [pGradeB, setPGradeB] = useState('');
  const [pGradeC, setPGradeC] = useState('');
  const [pDamaged, setPDamaged] = useState('0');
  const [pUnsellable, setPUnsellable] = useState('0');
  const [pTarget, setPTarget] = useState('50');

  // Baglog form
  const [bCode, setBCode] = useState(`BLG-${Date.now().toString().slice(-4)}`);
  const [bSupplier, setBSupplier] = useState('');
  const [bQty, setBQty] = useState('1000');
  const [bPrice, setBPrice] = useState('2500');
  const [bKumbung, setBKumbung] = useState('Kumbung 1');
  const [bDate, setBDate] = useState(todayIso());

  // Climate form
  const [cLocation, setCLocation] = useState('Kumbung 1');
  const [cTemp, setCTemp] = useState('24.5');
  const [cRh, setCRh] = useState('85');
  const [cOfficer, setCOfficer] = useState('');

  // Employee & Payroll forms
  const [empName, setEmpName] = useState('');
  const [empRole, setEmpRole] = useState('Petugas Kumbung');
  const [empDailyWage, setEmpDailyWage] = useState('85000');
  const [empPerKg, setEmpPerKg] = useState('1000');

  const [payEmpId, setPayEmpId] = useState('');
  const [payDate, setPayDate] = useState(todayIso());
  const [payHours, setPayHours] = useState('8');
  const [payKg, setPayKg] = useState('30');
  const [payOvertime, setPayOvertime] = useState('0');
  const [payDeductions, setPayDeductions] = useState('0');
  const [payBonus, setPayBonus] = useState('0');

  const canManage = ['tenant_super_admin', 'admin', 'pengelola', 'finance', 'anggota'].includes(role);

  const forecast = useMemo(
    () => computeProductionForecast({ baglogs, production, climate }),
    [baglogs, production, climate]
  );

  const handleCreateProduction = async (e: React.FormEvent) => {
    e.preventDefault();
    const a = Number(pGradeA || 0);
    const b = Number(pGradeB || 0);
    const c = Number(pGradeC || 0);
    const d = Number(pDamaged || 0);
    const u = Number(pUnsellable || 0);
    const total = a + b + c + d + u;
    if (total <= 0) {
      onNotify('Masukkan berat hasil panen (Grade A/B/C atau rusak) > 0 kg.', 'error');
      return;
    }
    await createTenantDoc(tenantId, 'production_records', uid, 'prd', {
      date: pDate,
      kumbung: pKumbung,
      rack: pRack,
      batchCode: pBatch,
      officer: pOfficer.trim() || 'Petugas Lapangan',
      harvestKg: total,
      gradeAKg: a,
      gradeBKg: b,
      gradeCKg: c,
      damagedKg: d,
      unsellableKg: u,
      targetKg: Number(pTarget || 0),
      notes: `Layak jual ${formatKg(a + b + c)}`,
    });
    setPGradeA('');
    setPGradeB('');
    setPGradeC('');
    setPDamaged('0');
    setPUnsellable('0');
    onNotify('Data panen & Quality Control berhasil disimpan.');
    await onRefresh();
  };

  const handleCreateBaglog = async (e: React.FormEvent) => {
    e.preventDefault();
    const qty = Number(bQty);
    const unitPrice = Number(bPrice);
    if (!bCode.trim() || qty <= 0 || unitPrice < 0) return;
    await createTenantDoc(tenantId, 'baglog_batches', uid, 'blg', {
      batchCode: bCode.trim(),
      supplier: bSupplier.trim() || 'Internal / Mitra',
      quantity: qty,
      unitPrice,
      totalCost: qty * unitPrice,
      purchaseDate: bDate,
      kumbungEntryDate: bDate,
      incubationEndDate: bDate,
      productiveStartDate: bDate,
      kumbungLocation: bKumbung,
      failedCount: 0,
      culledCount: 0,
      status: 'productive',
    });
    setBCode(`BLG-${Date.now().toString().slice(-4)}`);
    onNotify('Batch baglog baru berhasil didaftarkan.');
    await onRefresh();
  };

  const handleLogClimate = async (e: React.FormEvent, source: 'manual' | 'esp32_iot') => {
    e.preventDefault();
    const tempC = Number(cTemp);
    const humidityRh = Number(cRh);
    if (!Number.isFinite(tempC) || !Number.isFinite(humidityRh)) return;

    // Validate through server IoT threshold endpoint when possible
    let status: ClimateRecord['status'] = 'optimal';
    try {
      const token = await auth.currentUser?.getIdToken();
      if (token) {
        const resp = await fetch('/api/iot/climate-ingest', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ tenantId, location: cLocation, tempC, humidityRh }),
        });
        if (resp.ok) {
          const data = (await resp.json()) as { status: ClimateRecord['status'] };
          status = data.status;
        }
      }
    } catch {
      if (tempC < 20 || tempC > 31 || humidityRh < 70 || humidityRh > 95) status = 'critical';
      else if (tempC < 22 || tempC > 28 || humidityRh < 80 || humidityRh > 90) status = 'warning';
    }

    await createTenantDoc(tenantId, 'climate_records', uid, 'clm', {
      recordedAt: new Date().toISOString().slice(0, 16).replace('T', ' '),
      location: cLocation,
      tempC,
      humidityRh,
      officer: source === 'esp32_iot' ? 'ESP32 Sensor Gateway' : cOfficer.trim() || 'Petugas',
      source,
      status,
    });
    onNotify(`Data iklim (${tempC}°C / ${humidityRh}% RH) tersimpan dengan status: ${status.toUpperCase()}.`);
    await onRefresh();
  };

  const handleAddEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!empName.trim()) return;
    await createTenantDoc(tenantId, 'employees', uid, 'emp', {
      name: empName.trim(),
      roleTitle: empRole,
      dailyWage: Number(empDailyWage || 0),
      perKgRate: Number(empPerKg || 0),
      phone: '',
      active: true,
    });
    setEmpName('');
    onNotify('Data pekerja ditambahkan.');
    await onRefresh();
  };

  const handleCreatePayroll = async (e: React.FormEvent) => {
    e.preventDefault();
    const emp = employees.find((x) => x.id === payEmpId) || employees[0];
    if (!emp) {
      onNotify('Tambahkan data pekerja terlebih dahulu.', 'error');
      return;
    }
    const kg = Number(payKg || 0);
    const ot = Number(payOvertime || 0);
    const ded = Number(payDeductions || 0);
    const bon = Number(payBonus || 0);
    const baseWage = emp.dailyWage;
    const kgIncentive = kg * emp.perKgRate;
    const netPay = Math.max(0, baseWage + kgIncentive + ot + bon - ded);

    await createTenantDoc(tenantId, 'attendance_payroll', uid, 'pay', {
      date: payDate,
      employeeId: emp.id,
      employeeName: emp.name,
      hoursWorked: Number(payHours || 8),
      harvestKg: kg,
      baseWage,
      kgIncentive,
      overtime: ot,
      deductions: ded,
      bonus: bon,
      netPay,
      status: 'pending',
    });
    onNotify(`Slip upah ${emp.name} (${formatIdr(netPay)}) berhasil dibuat.`);
    await onRefresh();
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-1 p-1 bg-[#E9EFEA] dark:bg-[#12261D] rounded-lg overflow-x-auto">
        {(
          [
            ['production', 'Produksi, QC & Forecasting'],
            ['baglogs', 'Siklus Baglog'],
            ['climate', 'Monitor Suhu & RH (ESP32)'],
            ['payroll', 'Absensi & Penggajian'],
          ] as Array<[SubTab, string]>
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => {
              setSubTab(id);
              onSubTabChange?.(id);
            }}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
              subTab === id
                ? 'bg-white dark:bg-[#0D1E17] text-[#0C3B2E] dark:text-[#EAF3ED] shadow-sm'
                : 'text-[#5B6D62] dark:text-[#96AEA0]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {subTab === 'production' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <KpiMetric label="Estimasi Panen Harian" value={formatKg(forecast.estimatedDailyKg)} meta="Label: ESTIMASI" tone="positive" />
            <KpiMetric label="Estimasi Mingguan" value={formatKg(forecast.estimatedWeeklyKg)} meta="Label: ESTIMASI" />
            <KpiMetric label="Estimasi Bulanan" value={formatKg(forecast.estimatedMonthlyKg)} meta={`Risiko: ${forecast.declineRisk}`} />
            <KpiMetric label="Tenaga Kerja Disarankan" value={`${forecast.recommendedWorkers} orang`} meta="Berdasarkan estimasi kapasitas" />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <PanelCard title="Input Panen & Quality Control" subtitle="Pencatatan hasil per kumbung, rak, batch & grade">
              <form onSubmit={handleCreateProduction} className="space-y-3 text-xs">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-medium mb-1">Tanggal</label>
                    <input type="date" value={pDate} onChange={(e) => setPDate(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
                  </div>
                  <div>
                    <label className="block font-medium mb-1">Kumbung</label>
                    <input value={pKumbung} onChange={(e) => setPKumbung(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-medium mb-1">Rak</label>
                    <input value={pRack} onChange={(e) => setPRack(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
                  </div>
                  <div>
                    <label className="block font-medium mb-1">Batch Baglog</label>
                    <input value={pBatch} onChange={(e) => setPBatch(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block font-medium mb-1">Grade A (kg)</label>
                    <input type="number" step="0.1" value={pGradeA} onChange={(e) => setPGradeA(e.target.value)} className="w-full px-2.5 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
                  </div>
                  <div>
                    <label className="block font-medium mb-1">Grade B (kg)</label>
                    <input type="number" step="0.1" value={pGradeB} onChange={(e) => setPGradeB(e.target.value)} className="w-full px-2.5 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
                  </div>
                  <div>
                    <label className="block font-medium mb-1">Grade C (kg)</label>
                    <input type="number" step="0.1" value={pGradeC} onChange={(e) => setPGradeC(e.target.value)} className="w-full px-2.5 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block font-medium mb-1">Rusak (kg)</label>
                    <input type="number" step="0.1" value={pDamaged} onChange={(e) => setPDamaged(e.target.value)} className="w-full px-2.5 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
                  </div>
                  <div>
                    <label className="block font-medium mb-1">Afkir (kg)</label>
                    <input type="number" step="0.1" value={pUnsellable} onChange={(e) => setPUnsellable(e.target.value)} className="w-full px-2.5 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
                  </div>
                  <div>
                    <label className="block font-medium mb-1">Target (kg)</label>
                    <input type="number" step="0.1" value={pTarget} onChange={(e) => setPTarget(e.target.value)} className="w-full px-2.5 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
                  </div>
                </div>
                <div>
                  <label className="block font-medium mb-1">Petugas Panen</label>
                  <input value={pOfficer} onChange={(e) => setPOfficer(e.target.value)} placeholder="Nama petugas..." className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
                </div>
                <button type="submit" disabled={!canManage} className="w-full py-2.5 rounded-lg bg-[#0C3B2E] text-white font-semibold disabled:opacity-50">
                  Catat Produksi &amp; QC
                </button>
              </form>
            </PanelCard>

            <PanelCard title="Riwayat Panen & Kualitas" className="lg:col-span-2">
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead>
                    <tr className="border-b border-[#EBF0EC] dark:border-[#183025] text-[#5B6D62]">
                      <th className="py-2 pr-3">Tanggal</th>
                      <th className="py-2 pr-3">Kumbung / Batch</th>
                      <th className="py-2 pr-3 text-right">Total Panen</th>
                      <th className="py-2 pr-3 text-right">A / B / C</th>
                      <th className="py-2 text-right">Layak Jual</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EBF0EC] dark:divide-[#183025]">
                    {production.map((p) => {
                      const sellable = p.gradeAKg + p.gradeBKg + p.gradeCKg;
                      const pct = p.harvestKg > 0 ? (sellable / p.harvestKg) * 100 : 0;
                      return (
                        <tr key={p.id}>
                          <td className="py-2.5 pr-3 font-mono">{p.date}</td>
                          <td className="py-2.5 pr-3">
                            <div className="font-semibold">{p.kumbung} · {p.rack}</div>
                            <div className="text-[#5B6D62]">{p.batchCode} · {p.officer}</div>
                          </td>
                          <td className="py-2.5 pr-3 text-right font-mono font-semibold">{formatKg(p.harvestKg)}</td>
                          <td className="py-2.5 pr-3 text-right font-mono">{p.gradeAKg}/{p.gradeBKg}/{p.gradeCKg}</td>
                          <td className="py-2.5 text-right font-mono text-[#16794B] dark:text-[#7FD19C]">{formatPct(pct)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </PanelCard>
          </div>
        </div>
      )}

      {subTab === 'baglogs' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <PanelCard title="Registrasi Batch Baglog">
            <form onSubmit={handleCreateBaglog} className="space-y-3 text-xs">
              <div>
                <label className="block font-medium mb-1">Kode Batch *</label>
                <input required value={bCode} onChange={(e) => setBCode(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
              </div>
              <div>
                <label className="block font-medium mb-1">Supplier</label>
                <input value={bSupplier} onChange={(e) => setBSupplier(e.target.value)} placeholder="Nama supplier..." className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">Jumlah Baglog</label>
                  <input type="number" required value={bQty} onChange={(e) => setBQty(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
                </div>
                <div>
                  <label className="block font-medium mb-1">Harga / Baglog</label>
                  <input type="number" required value={bPrice} onChange={(e) => setBPrice(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">Lokasi Kumbung</label>
                  <input value={bKumbung} onChange={(e) => setBKumbung(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
                </div>
                <div>
                  <label className="block font-medium mb-1">Tanggal Masuk</label>
                  <input type="date" value={bDate} onChange={(e) => setBDate(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
                </div>
              </div>
              <button type="submit" disabled={!canManage} className="w-full py-2.5 rounded-lg bg-[#0C3B2E] text-white font-semibold disabled:opacity-50">
                Tambah Batch Baglog
              </button>
            </form>
          </PanelCard>

          <PanelCard title="Monitor Siklus & Produktivitas Baglog" className="lg:col-span-2">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-[#EBF0EC] dark:border-[#183025] text-[#5B6D62]">
                    <th className="py-2 pr-3">Batch</th>
                    <th className="py-2 pr-3">Lokasi</th>
                    <th className="py-2 pr-3 text-right">Aktif / Total</th>
                    <th className="py-2 pr-3 text-right">Gagal</th>
                    <th className="py-2 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EBF0EC] dark:divide-[#183025]">
                  {baglogs.map((b) => {
                    const active = Math.max(0, b.quantity - b.failedCount - b.culledCount);
                    const failRate = b.quantity > 0 ? ((b.failedCount + b.culledCount) / b.quantity) * 100 : 0;
                    return (
                      <tr key={b.id}>
                        <td className="py-2.5 pr-3">
                          <div className="font-semibold font-mono">{b.batchCode}</div>
                          <div className="text-[#5B6D62]">{b.supplier} · {formatIdr(b.totalCost)}</div>
                        </td>
                        <td className="py-2.5 pr-3">{b.kumbungLocation}</td>
                        <td className="py-2.5 pr-3 text-right font-mono">{active.toLocaleString('id-ID')} / {b.quantity.toLocaleString('id-ID')}</td>
                        <td className="py-2.5 pr-3 text-right font-mono">{formatPct(failRate)}</td>
                        <td className="py-2.5 text-right space-x-2">
                          <span className="uppercase font-medium">{b.status}</span>
                          {b.status !== 'completed' && canManage && (
                            <button
                              type="button"
                              onClick={async () => {
                                await updateTenantDoc(tenantId, 'baglog_batches', b.id, {
                                  failedCount: b.failedCount + 10,
                                });
                                await onRefresh();
                              }}
                              className="px-2 py-0.5 rounded border border-[#D4DFD7] dark:border-[#244435]"
                            >
                              +10 Gagal
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </PanelCard>
        </div>
      )}

      {subTab === 'climate' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <PanelCard title="Monitor C & RH + IoT ESP32" subtitle="Batas optimal jamur tiram: 22–28°C · 80–90% RH">
            <form onSubmit={(e) => handleLogClimate(e, 'manual')} className="space-y-3 text-xs">
              <div>
                <label className="block font-medium mb-1">Lokasi Kumbung</label>
                <input value={cLocation} onChange={(e) => setCLocation(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">Suhu (°C)</label>
                  <input type="number" step="0.1" value={cTemp} onChange={(e) => setCTemp(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
                </div>
                <div>
                  <label className="block font-medium mb-1">Kelembapan (% RH)</label>
                  <input type="number" step="0.1" value={cRh} onChange={(e) => setCRh(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
                </div>
              </div>
              <div>
                <label className="block font-medium mb-1">Petugas</label>
                <input value={cOfficer} onChange={(e) => setCOfficer(e.target.value)} placeholder="Petugas pencatat..." className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
              </div>
              <button type="submit" disabled={!canManage} className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 rounded-lg bg-[#0C3B2E] text-white font-semibold disabled:opacity-50">
                <Thermometer className="w-3.5 h-3.5" />
                Catat Pengukuran Iklim
              </button>
              <div className="pt-3 border-t border-[#EBF0EC] dark:border-[#183025] text-[11px] text-[#5B6D62] space-y-1">
                <div className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">Endpoint Webhook ESP32:</div>
                <div className="font-mono break-all">POST /api/iot/climate-ingest</div>
                <div>Kirim header <span className="font-mono">x-iot-secret</span> + JSON <span className="font-mono">{`{tenantId, location, tempC, humidityRh}`}</span>.</div>
              </div>
            </form>
          </PanelCard>

          <PanelCard title="Grafik Suhu & Kelembapan Aktual" className="lg:col-span-2">
            {climate.length === 0 ? (
              <div className="py-12 text-center text-xs text-[#5B6D62]">
                Belum ada data sensor atau pengukuran iklim tercatat. Data sensor tidak pernah dipalsukan.
              </div>
            ) : (
              <div className="space-y-4">
                <div className="h-56">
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
                <div className="divide-y divide-[#EBF0EC] dark:divide-[#183025] text-xs">
                  {climate.slice(0, 8).map((c) => (
                    <div key={c.id} className="py-2 flex items-center justify-between">
                      <span>{c.recordedAt} · {c.location} ({c.source})</span>
                      <span className="font-mono">
                        {c.tempC}°C · {c.humidityRh}% RH · <strong className="uppercase">{c.status}</strong>
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </PanelCard>
        </div>
      )}

      {subTab === 'payroll' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="space-y-6">
            <PanelCard title="Tambah Pekerja">
              <form onSubmit={handleAddEmployee} className="space-y-3 text-xs">
                <input required value={empName} onChange={(e) => setEmpName(e.target.value)} placeholder="Nama Pekerja *" className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
                <input value={empRole} onChange={(e) => setEmpRole(e.target.value)} placeholder="Jabatan" className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
                <div className="grid grid-cols-2 gap-2">
                  <input type="number" value={empDailyWage} onChange={(e) => setEmpDailyWage(e.target.value)} placeholder="Upah Harian" className="px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
                  <input type="number" value={empPerKg} onChange={(e) => setEmpPerKg(e.target.value)} placeholder="Insentif /kg" className="px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
                </div>
                <button type="submit" disabled={!canManage} className="w-full py-2 rounded-lg border border-[#0C3B2E] text-[#0C3B2E] dark:text-[#86C390] font-semibold">
                  Simpan Pekerja
                </button>
              </form>
            </PanelCard>

            <PanelCard title="Catat Absensi & Slip Upah">
              <form onSubmit={handleCreatePayroll} className="space-y-3 text-xs">
                <select value={payEmpId} onChange={(e) => setPayEmpId(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-white dark:bg-[#0D1E17]">
                  <option value="">-- Pilih Pekerja --</option>
                  {employees.map((e) => (
                    <option key={e.id} value={e.id}>{e.name} ({formatIdr(e.dailyWage)}/hr)</option>
                  ))}
                </select>
                <div className="grid grid-cols-2 gap-2">
                  <input type="date" value={payDate} onChange={(e) => setPayDate(e.target.value)} className="px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
                  <input type="number" value={payHours} onChange={(e) => setPayHours(e.target.value)} placeholder="Jam" className="px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <input type="number" value={payKg} onChange={(e) => setPayKg(e.target.value)} placeholder="Panen (kg)" className="px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
                  <input type="number" value={payOvertime} onChange={(e) => setPayOvertime(e.target.value)} placeholder="Lembur (Rp)" className="px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <input type="number" value={payBonus} onChange={(e) => setPayBonus(e.target.value)} placeholder="Bonus (Rp)" className="px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
                  <input type="number" value={payDeductions} onChange={(e) => setPayDeductions(e.target.value)} placeholder="Potongan (Rp)" className="px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
                </div>
                <button type="submit" disabled={!canManage} className="w-full py-2.5 rounded-lg bg-[#0C3B2E] text-white font-semibold disabled:opacity-50">
                  Buat Slip Upah
                </button>
              </form>
            </PanelCard>
          </div>

          <PanelCard title="Rekap Absen & Pembayaran Upah" className="lg:col-span-2">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-[#EBF0EC] dark:border-[#183025] text-[#5B6D62]">
                    <th className="py-2 pr-3">Tanggal</th>
                    <th className="py-2 pr-3">Pekerja</th>
                    <th className="py-2 pr-3 text-right">Panen</th>
                    <th className="py-2 pr-3 text-right">Total Bersih</th>
                    <th className="py-2 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EBF0EC] dark:divide-[#183025]">
                  {payroll.map((p) => (
                    <tr key={p.id}>
                      <td className="py-2.5 pr-3 font-mono">{p.date}</td>
                      <td className="py-2.5 pr-3 font-semibold">{p.employeeName}</td>
                      <td className="py-2.5 pr-3 text-right font-mono">{formatKg(p.harvestKg)}</td>
                      <td className="py-2.5 pr-3 text-right font-mono font-semibold">{formatIdr(p.netPay)}</td>
                      <td className="py-2.5 text-right">
                        <button
                          type="button"
                          onClick={async () => {
                            await updateTenantDoc(tenantId, 'attendance_payroll', p.id, {
                              status: p.status === 'paid' ? 'pending' : 'paid',
                            });
                            await onRefresh();
                          }}
                          className={`px-2.5 py-1 rounded uppercase font-medium ${
                            p.status === 'paid' ? 'text-[#16794B]' : 'border border-[#BB8A52] text-[#BB8A52]'
                          }`}
                        >
                          {p.status}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </PanelCard>
        </div>
      )}
    </div>
  );
}
