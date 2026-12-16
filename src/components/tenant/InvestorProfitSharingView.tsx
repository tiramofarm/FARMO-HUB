import React, { useMemo, useState } from 'react';
import { CheckCircle2, FileText, Users } from 'lucide-react';
import { createTenantDoc, updateTenantDoc } from '../../services/tenantDataService';
import { logTenantAudit } from '../../services/bootstrapService';
import { exportTenantPdfReport } from '../../services/reportExportService';
import { computeProfitSharingWaterfall, type FinancialSummary } from '../../lib/financialEngine';
import { formatIdr, formatPct, todayIso } from '../../lib/formatters';
import type {
  InvestorRecord,
  ProfitSharingCycle,
  Tenant,
  TenantRole,
} from '../../types/farmo';
import { KpiMetric, PanelCard } from '../ui/Primitives';

interface Props {
  tenant: Tenant;
  uid: string;
  userEmail: string;
  role: TenantRole;
  linkedInvestorId: string;
  summary: FinancialSummary;
  investors: InvestorRecord[];
  profitSharing: ProfitSharingCycle[];
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

export function InvestorProfitSharingView({
  tenant,
  uid,
  userEmail,
  role,
  linkedInvestorId,
  summary,
  investors,
  profitSharing,
  onRefresh,
  onNotify,
}: Props) {
  const isInvestorRole = role === 'investor';
  const canManageInvestors = ['tenant_super_admin', 'admin', 'finance'].includes(role);

  // Investor form
  const [invName, setInvName] = useState('');
  const [invEmail, setInvEmail] = useState('');
  const [invCapital, setInvCapital] = useState('');
  const [invPct, setInvPct] = useState('');
  const [invWeight, setInvWeight] = useState('1');
  const [invTerms, setInvTerms] = useState('');

  // Profit sharing cycle form
  const [cycleName, setCycleName] = useState(`Siklus ${todayIso().slice(0, 7)}`);
  const [periodStart, setPeriodStart] = useState(`${todayIso().slice(0, 7)}-01`);
  const [periodEnd, setPeriodEnd] = useState(todayIso());
  const [revenue, setRevenue] = useState(String(Math.round(summary.totalRevenue)));
  const [expenses, setExpenses] = useState(String(Math.round(summary.totalOpex + summary.totalPayroll)));
  const [depreciation, setDepreciation] = useState(String(Math.round(summary.monthlyDepreciation)));
  const [capexRecovery, setCapexRecovery] = useState('0');
  const [obligations, setObligations] = useState('0');
  const [zakatEnabled, setZakatEnabled] = useState(true);
  const [retainedPct, setRetainedPct] = useState('20');

  const previewWaterfall = useMemo(
    () =>
      computeProfitSharingWaterfall({
        revenue: Number(revenue || 0),
        expenses: Number(expenses || 0),
        depreciation: Number(depreciation || 0),
        capexRecovery: Number(capexRecovery || 0),
        obligations: Number(obligations || 0),
        zakatEnabled,
        retainedEarningsPct: Number(retainedPct || 0),
        investors,
      }),
    [revenue, expenses, depreciation, capexRecovery, obligations, zakatEnabled, retainedPct, investors]
  );

  // Investor Portal strictly scoped view
  if (isInvestorRole) {
    const myInvestor = investors.find((i) => i.id === linkedInvestorId) || investors[0];
    const approvedCycles = profitSharing.filter((c) => c.status === 'approved' || c.status === 'distributed');
    const totalReceived = approvedCycles.reduce((sum, cyc) => {
      const myAlloc = cyc.allocations?.find((a) => a.investorId === myInvestor?.id);
      return sum + Number(myAlloc?.shareAmount || 0);
    }, 0);
    const roiPct =
      myInvestor && myInvestor.capitalInvested > 0
        ? (totalReceived / myInvestor.capitalInvested) * 100
        : 0;

    return (
      <div className="space-y-6">
        <div>
          <h2 className="text-xl font-bold text-[#0C3B2E] dark:text-[#EAF3ED]">
            Portal Privat Investor — {myInvestor?.name || 'Investor'}
          </h2>
          <p className="text-xs text-[#5B6D62] dark:text-[#96AEA0] mt-0.5">
            Anda hanya dapat mengakses data investasi, kepemilikan, profit sharing, dan laporan milik Anda sendiri.
          </p>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <KpiMetric label="Nilai Investasi" value={formatIdr(myInvestor?.capitalInvested || 0)} />
          <KpiMetric label="Kepemilikan" value={formatPct(myInvestor?.ownershipPct || 0)} />
          <KpiMetric label="Akumulasi Bagi Hasil" value={formatIdr(totalReceived)} tone="positive" />
          <KpiMetric label="Realisasi ROI" value={formatPct(roiPct)} tone="positive" />
        </div>

        <PanelCard
          title="Riwayat Profit Sharing yang Disetujui"
          action={
            <button
              type="button"
              onClick={() =>
                exportTenantPdfReport({
                  tenant,
                  reportTitle: `Laporan Investor - ${myInvestor?.name || 'Privat'}`,
                  summary,
                  columns: ['Siklus', 'Laba Dibagikan', 'Porsi Anda', 'Status'],
                  rows: approvedCycles.map((c) => {
                    const mine = c.allocations?.find((a) => a.investorId === myInvestor?.id);
                    return {
                      label: c.cycleName,
                      col1: formatIdr(c.distributableProfit),
                      col2: formatIdr(mine?.shareAmount || 0),
                      col3: mine?.paymentStatus || c.status,
                    };
                  }),
                })
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#0C3B2E] text-white"
            >
              <FileText className="w-3.5 h-3.5" />
              Unduh Laporan PDF
            </button>
          }
        >
          <div className="divide-y divide-[#EBF0EC] dark:divide-[#183025] text-xs">
            {approvedCycles.map((c) => {
              const mine = c.allocations?.find((a) => a.investorId === myInvestor?.id);
              return (
                <div key={c.id} className="py-3 flex items-center justify-between gap-4">
                  <div>
                    <div className="font-semibold">{c.cycleName}</div>
                    <div className="text-[#5B6D62]">{c.periodStart} s/d {c.periodEnd}</div>
                  </div>
                  <div className="text-right font-mono">
                    <div className="font-semibold text-[#16794B]">{formatIdr(mine?.shareAmount || 0)}</div>
                    <div className="uppercase text-[#5B6D62]">{mine?.paymentStatus || 'pending'}</div>
                  </div>
                </div>
              );
            })}
          </div>
        </PanelCard>
      </div>
    );
  }

  const handleAddInvestor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!invName.trim()) return;
    const cap = Number(invCapital || 0);
    await createTenantDoc(tenant.tenantId, 'investors', uid, 'inv', {
      name: invName.trim(),
      email: invEmail.trim(),
      capitalInvested: cap,
      ownershipPct: Number(invPct || 0),
      allocationWeight: Number(invWeight || 1),
      specialTerms: invTerms.trim(),
      status: 'active',
      capitalHistory: cap > 0 ? [{ date: todayIso(), amount: cap, note: 'Modal Awal' }] : [],
    });
    setInvName('');
    setInvEmail('');
    setInvCapital('');
    setInvPct('');
    setInvTerms('');
    onNotify('Investor berhasil ditambahkan ke Master Data tenant.');
    await onRefresh();
  };

  const handleCreateCycle = async (e: React.FormEvent) => {
    e.preventDefault();
    await createTenantDoc(tenant.tenantId, 'profit_sharing', uid, 'ps', {
      cycleName: cycleName.trim(),
      periodStart,
      periodEnd,
      revenue: Number(revenue || 0),
      expenses: Number(expenses || 0),
      grossProfit: previewWaterfall.grossProfit,
      depreciation: Number(depreciation || 0),
      capexRecovery: Number(capexRecovery || 0),
      obligations: Number(obligations || 0),
      netBeforeZakat: previewWaterfall.netBeforeZakat,
      zakatEnabled,
      zakatAmount: previewWaterfall.zakatAmount,
      retainedEarningsPct: Number(retainedPct || 0),
      retainedEarningsAmount: previewWaterfall.retainedEarningsAmount,
      distributableProfit: previewWaterfall.distributableProfit,
      allocations: previewWaterfall.allocations,
      status: 'pending_approval',
      approvedBy: '',
    });
    await logTenantAudit({
      tenantId: tenant.tenantId,
      actorUid: uid,
      actorEmail: userEmail,
      role,
      module: 'Profit Sharing',
      action: 'SUBMIT_PROFIT_SHARING',
      beforeValue: '-',
      afterValue: `${cycleName}: ${formatIdr(previewWaterfall.distributableProfit)}`,
      reason: 'Menunggu review & approval',
    });
    onNotify('Perhitungan Profit Sharing diajukan untuk persetujuan.');
    await onRefresh();
  };

  return (
    <div className="space-y-6">
      {/* Dynamic Investor Registry */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <PanelCard title="Tambah / Kelola Investor" subtitle="Investor dinamis per tenant — tidak hardcoded">
          <form onSubmit={handleAddInvestor} className="space-y-3 text-xs">
            <input required value={invName} onChange={(e) => setInvName(e.target.value)} placeholder="Nama Investor *" className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
            <input type="email" value={invEmail} onChange={(e) => setInvEmail(e.target.value)} placeholder="Email untuk Portal Investor" className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
            <div className="grid grid-cols-3 gap-2">
              <input type="number" value={invCapital} onChange={(e) => setInvCapital(e.target.value)} placeholder="Modal (Rp)" className="px-2.5 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
              <input type="number" step="0.1" value={invPct} onChange={(e) => setInvPct(e.target.value)} placeholder="% Saham" className="px-2.5 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
              <input type="number" step="0.1" value={invWeight} onChange={(e) => setInvWeight(e.target.value)} placeholder="Bobot" className="px-2.5 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
            </div>
            <input value={invTerms} onChange={(e) => setInvTerms(e.target.value)} placeholder="Ketentuan khusus investor..." className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
            <button type="submit" disabled={!canManageInvestors} className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 rounded-lg bg-[#0C3B2E] text-white font-semibold disabled:opacity-50">
              <Users className="w-3.5 h-3.5" />
              Tambah Investor
            </button>
          </form>
        </PanelCard>

        <PanelCard title="Master Data Investor Aktif" subtitle="Klik nominal/persentase untuk memperbarui data modal" className="lg:col-span-2">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-[#EBF0EC] dark:border-[#183025] text-[#5B6D62]">
                  <th className="py-2 pr-3">Nama Investor</th>
                  <th className="py-2 pr-3 text-right">Nilai Investasi</th>
                  <th className="py-2 pr-3 text-right">Kepemilikan</th>
                  <th className="py-2 pr-3 text-right">Bobot</th>
                  <th className="py-2 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EBF0EC] dark:divide-[#183025]">
                {investors.map((inv) => (
                  <tr key={inv.id}>
                    <td className="py-2.5 pr-3">
                      <div className="font-semibold">{inv.name}</div>
                      <div className="text-[#5B6D62]">{inv.email || 'Belum ditautkan email'} · {inv.specialTerms}</div>
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono">
                      {canManageInvestors ? (
                        <input
                          type="number"
                          defaultValue={inv.capitalInvested}
                          onBlur={async (e) => {
                            const val = Number(e.target.value);
                            if (val !== inv.capitalInvested) {
                              await updateTenantDoc(tenant.tenantId, 'investors', inv.id, { capitalInvested: val });
                              await onRefresh();
                            }
                          }}
                          className="w-32 text-right px-2 py-1 rounded border border-[#E2E8E3] dark:border-[#244435] bg-transparent"
                        />
                      ) : (
                        formatIdr(inv.capitalInvested)
                      )}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono">
                      {canManageInvestors ? (
                        <input
                          type="number"
                          step="0.1"
                          defaultValue={inv.ownershipPct}
                          onBlur={async (e) => {
                            const val = Number(e.target.value);
                            if (val !== inv.ownershipPct) {
                              await updateTenantDoc(tenant.tenantId, 'investors', inv.id, { ownershipPct: val });
                              await onRefresh();
                            }
                          }}
                          className="w-20 text-right px-2 py-1 rounded border border-[#E2E8E3] dark:border-[#244435] bg-transparent"
                        />
                      ) : (
                        formatPct(inv.ownershipPct)
                      )}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono">{inv.allocationWeight}x</td>
                    <td className="py-2.5 text-right uppercase">{inv.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </PanelCard>
      </div>

      {/* Profit Sharing Waterfall Engine */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <PanelCard title="Profit Sharing Engine (Transparan)" subtitle="Melalui tahapan penyusutan, pengembalian CAPEX, Zakat 2,5% & Retained Earnings">
          <form onSubmit={handleCreateCycle} className="space-y-3 text-xs">
            <div className="grid grid-cols-3 gap-2">
              <input required value={cycleName} onChange={(e) => setCycleName(e.target.value)} placeholder="Nama Siklus" className="px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
              <input type="date" value={periodStart} onChange={(e) => setPeriodStart(e.target.value)} className="px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
              <input type="date" value={periodEnd} onChange={(e) => setPeriodEnd(e.target.value)} className="px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-medium mb-1">Pendapatan</label>
                <input type="number" value={revenue} onChange={(e) => setRevenue(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
              </div>
              <div>
                <label className="block font-medium mb-1">Pengeluaran</label>
                <input type="number" value={expenses} onChange={(e) => setExpenses(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
              </div>
              <div>
                <label className="block font-medium mb-1">Penyusutan Aset</label>
                <input type="number" value={depreciation} onChange={(e) => setDepreciation(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
              </div>
              <div>
                <label className="block font-medium mb-1">Pengembalian CAPEX</label>
                <input type="number" value={capexRecovery} onChange={(e) => setCapexRecovery(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
              </div>
              <div>
                <label className="block font-medium mb-1">Kewajiban Lain</label>
                <input type="number" value={obligations} onChange={(e) => setObligations(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
              </div>
              <div>
                <label className="block font-medium mb-1">Laba Ditahan (%)</label>
                <input type="number" value={retainedPct} onChange={(e) => setRetainedPct(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#D4DFD7] dark:border-[#244435] bg-transparent font-mono" />
              </div>
            </div>
            <label className="flex items-center gap-2 pt-1">
              <input type="checkbox" checked={zakatEnabled} onChange={(e) => setZakatEnabled(e.target.checked)} />
              <span>Potong Zakat 2,5% atas laba positif</span>
            </label>

            <div className="p-3 rounded-lg bg-[#F6F8F6] dark:bg-[#11241C] space-y-1.5 font-mono">
              <div className="flex justify-between"><span>Laba Kotor:</span><span>{formatIdr(previewWaterfall.grossProfit)}</span></div>
              <div className="flex justify-between"><span>Laba Sebelum Zakat:</span><span>{formatIdr(previewWaterfall.netBeforeZakat)}</span></div>
              <div className="flex justify-between"><span>Zakat (2,5%):</span><span>-{formatIdr(previewWaterfall.zakatAmount)}</span></div>
              <div className="flex justify-between"><span>Laba Ditahan ({retainedPct}%):</span><span>-{formatIdr(previewWaterfall.retainedEarningsAmount)}</span></div>
              <div className="flex justify-between font-bold text-[#0C3B2E] dark:text-[#86C390] pt-1 border-t border-[#D4DFD7] dark:border-[#244435]">
                <span>Laba Dapat Dibagikan:</span>
                <span>{formatIdr(previewWaterfall.distributableProfit)}</span>
              </div>
            </div>

            <button type="submit" disabled={!canManageInvestors} className="w-full py-2.5 rounded-lg bg-[#0C3B2E] text-white font-semibold disabled:opacity-50">
              Ajukan Siklus Profit Sharing untuk Approval
            </button>
          </form>
        </PanelCard>

        <PanelCard title="Riwayat & Persetujuan Pembagian Hasil">
          <div className="divide-y divide-[#EBF0EC] dark:divide-[#183025] text-xs">
            {profitSharing.map((ps) => (
              <div key={ps.id} className="py-3 space-y-2">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="font-semibold">{ps.cycleName}</div>
                    <div className="text-[#5B6D62]">{ps.periodStart} s/d {ps.periodEnd}</div>
                  </div>
                  <div className="text-right font-mono">
                    <div className="font-bold">{formatIdr(ps.distributableProfit)}</div>
                    <div className="uppercase text-[#BB8A52]">{ps.status}</div>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2 pt-1 text-[11px] text-[#5B6D62]">
                  {ps.allocations?.map((a) => (
                    <div key={a.investorId} className="flex justify-between">
                      <span>{a.investorName} ({a.ownershipPct}%)</span>
                      <span className="font-mono font-semibold text-[#111C17] dark:text-[#EDF3EF]">{formatIdr(a.shareAmount)}</span>
                    </div>
                  ))}
                </div>
                {ps.status === 'pending_approval' && canManageInvestors && (
                  <button
                    type="button"
                    onClick={async () => {
                      await updateTenantDoc(tenant.tenantId, 'profit_sharing', ps.id, {
                        status: 'approved',
                        approvedBy: userEmail,
                      });
                      await logTenantAudit({
                        tenantId: tenant.tenantId,
                        actorUid: uid,
                        actorEmail: userEmail,
                        role,
                        module: 'Profit Sharing',
                        action: 'APPROVE_PROFIT_SHARING',
                        beforeValue: 'pending_approval',
                        afterValue: `approved (${formatIdr(ps.distributableProfit)})`,
                        reason: 'Approved by authorized finance/admin',
                      });
                      onNotify(`Profit sharing ${ps.cycleName} disetujui.`);
                      await onRefresh();
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#0C3B2E] text-white font-medium"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Setujui Pembagian Hasil
                  </button>
                )}
              </div>
            ))}
          </div>
        </PanelCard>
      </div>
    </div>
  );
}
