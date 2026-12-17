import type {
  AssetRecord,
  BaglogBatch,
  InvestorRecord,
  MasterItem,
  PayrollRecord,
  ProductionRecord,
  SaleRecord,
  TransactionRecord,
} from '../types/farmo';
import type { DashboardCardMetric } from '../lib/financialEngine';
import {
  inferTransactionKind,
  isCapexTx,
  isCashInTx,
  isOpexTx,
  isRevenueTx,
  isTransactionPosted,
  resolveTxTypeDisplay,
} from '../lib/accountingConfig';
import {
  computeAssetDepreciationAndBookValue,
  extractMasterOwners,
  extractMasterTxTypes,
} from '../lib/masterDataEngine';
import { formatIdr, formatKg } from '../lib/formatters';
import { isDateInRange, type ResolvedPeriodRange } from '../lib/periodFilterEngine';
import type { KpiBreakdownRow, KpiDetailRow, KpiDrilldownData } from '../components/dashboard/KpiDrilldownModal';

export function buildDashboardCardDrilldown(params: {
  card: DashboardCardMetric;
  resolvedPeriod: ResolvedPeriodRange;
  transactions: TransactionRecord[];
  sales: SaleRecord[];
  production: ProductionRecord[];
  payroll: PayrollRecord[];
  assets: AssetRecord[];
  investors: InvestorRecord[];
  masterItems: MasterItem[];
  onNavigate: (tab: string) => void;
  extraActions?: React.ReactNode;
}): KpiDrilldownData {
  const {
    card,
    resolvedPeriod,
    transactions,
    sales,
    production,
    payroll,
    assets,
    investors,
    masterItems,
    onNavigate,
    extraActions,
  } = params;

  const { startDate, endDate } = resolvedPeriod;
  const postedTx = transactions.filter((t) => isTransactionPosted(t) && isDateInRange(t.date, startDate, endDate));
  const winSales = sales.filter((s) => isDateInRange(s.date, startDate, endDate));
  const winProd = production.filter((p) => isDateInRange(p.date, startDate, endDate));
  const winPayroll = payroll.filter((p) => isDateInRange(p.date, startDate, endDate));
  const owners = extractMasterOwners(masterItems);
  const allTxTypes = extractMasterTxTypes(masterItems, { includeArchived: true });

  let formulaNote = '';
  let rows: KpiDetailRow[] = [];

  switch (card.id) {
    case 'total_omzet': {
      formulaNote =
        'Total Omzet = Penjualan Aktual (Tiramo Revenue, non-retur) + Transaksi Pemasukan/Penjualan Posted pada periode aktif (konsinyasi & sampel gratis dipisahkan).';
      const saleRows: KpiDetailRow[] = winSales
        .filter((s) => s.channel === 'tiramo_revenue' && s.paymentStatus !== 'returned')
        .map((s) => ({
          id: `sal_${s.id}`,
          date: s.date,
          ref: s.invoiceNumber,
          title: `${s.customerName} · ${s.product}`,
          subtitle: `${formatKg(s.qtyKg)} × ${formatIdr(s.unitPrice)}`,
          amount: s.total,
          amountLabel: formatIdr(s.total),
          badge: s.paymentStatus,
        }));
      const txRows: KpiDetailRow[] = postedTx
        .filter((t) => {
          const k = inferTransactionKind(t);
          return (
            isRevenueTx(t) &&
            !t.migratedFromLegacy &&
            (t.category !== 'Penjualan Jamur' || k === 'sale')
          );
        })
        .map((t) => {
          const txDisp = resolveTxTypeDisplay(t, allTxTypes);
          return {
            id: `tx_${t.id}`,
            date: t.date,
            ref: t.txNumber || t.id.slice(-6),
            title: `[${txDisp.code}] ${t.category} · ${t.partyName || t.relatedParty || '-'}`,
            subtitle: t.description || txDisp.name,
            amount: t.amount,
            amountLabel: formatIdr(t.amount),
            badge: t.paymentStatus || 'paid',
          };
        });
      rows = [...saleRows, ...txRows];
      break;
    }
    case 'total_pengeluaran': {
      formulaNote =
        'Total Pengeluaran = OPEX Periode + Belanja CAPEX Periode + Selisih Slip Upah yang belum dibukukan ke transaksi.';
      rows = [
        ...postedTx
          .filter((t) => isOpexTx(t) || isCapexTx(t))
          .map((t) => {
            const txDisp = resolveTxTypeDisplay(t, allTxTypes);
            return {
              id: `tx_${t.id}`,
              date: t.date,
              ref: t.txNumber || t.id.slice(-6),
              title: `[${txDisp.code}] ${t.category} · ${t.partyName || t.relatedParty || '-'}`,
              subtitle: t.description || txDisp.name,
              amount: t.amount,
              amountLabel: formatIdr(t.amount),
              badge: t.paymentStatus || 'paid',
            };
          }),
        ...winPayroll.map((p) => ({
          id: `pay_${p.id}`,
          date: p.date,
          ref: `PAY-${p.id.slice(-5).toUpperCase()}`,
          title: `Upah: ${p.employeeName}`,
          subtitle: `${p.hoursWorked} jam · ${formatKg(p.harvestKg)}`,
          amount: p.netPay,
          amountLabel: formatIdr(p.netPay),
          badge: p.status,
        })),
      ];
      break;
    }
    case 'capex': {
      formulaNote =
        'CAPEX Periode dihitung dari belanja aset & infrastruktur pada periode aktif; Nilai Buku = Harga Perolehan - Akumulasi Penyusutan.';
      rows = assets.map((a) => {
        const dep = computeAssetDepreciationAndBookValue(a, endDate);
        return {
          id: `ast_${a.id}`,
          date: a.acquisitionDate,
          ref: a.assetCode || a.id.slice(-6).toUpperCase(),
          title: `${a.name} (${a.category})`,
          subtitle: `Susut ${dep.elapsedMonths}/${a.usefulLifeMonths} bln · NBV ${formatIdr(dep.bookValue)}`,
          amount: a.acquisitionCost,
          amountLabel: formatIdr(a.acquisitionCost),
          badge: a.condition,
        };
      });
      break;
    }
    case 'total_modal': {
      formulaNote =
        'Total Modal = Modal Investor Aktif / Pemilik + Transaksi Penambahan Modal - Pengembalian Modal (terpisah dari Omzet Usaha).';
      rows = [
        ...owners.map((o) => ({
          id: `own_${o.id}`,
          date: o.joinedAt || startDate,
          ref: o.ownerCode,
          title: `Pemilik: ${o.fullName} (${o.ownershipPct}%)`,
          subtitle: `Komitmen: ${formatIdr(o.agreedCapital)}`,
          amount: o.actualCapital,
          amountLabel: formatIdr(o.actualCapital),
          badge: o.active ? 'Aktif' : 'Nonaktif',
        })),
        ...investors.map((inv) => ({
          id: `inv_${inv.id}`,
          date: inv.joinedAt || startDate,
          ref: inv.investorCode || inv.id.slice(-5).toUpperCase(),
          title: `Investor: ${inv.name} (${inv.ownershipPct}%)`,
          subtitle: `Bobot ${inv.allocationWeight}x · ${inv.email || 'Privat'}`,
          amount: inv.capitalInvested,
          amountLabel: formatIdr(inv.capitalInvested),
          badge: inv.status,
        })),
      ];
      break;
    }
    case 'keuntungan_rugi': {
      formulaNote =
        'Laba/Rugi Bersih = Total Pendapatan - Total Beban Operasional (OPEX + Upah Belum Tercatat) - Penyusutan Aset Tetap Proporsional.';
      rows = postedTx
        .filter((t) => isRevenueTx(t) || isOpexTx(t))
        .map((t) => {
          const rev = isRevenueTx(t);
          const txDisp = resolveTxTypeDisplay(t, allTxTypes);
          return {
            id: `pnl_${t.id}`,
            date: t.date,
            ref: t.txNumber || t.id.slice(-6),
            title: `${rev ? '[+]' : '[-]'} [${txDisp.code}] ${t.category}`,
            subtitle: t.description || t.partyName || '-',
            amount: rev ? t.amount : -t.amount,
            amountLabel: `${rev ? '+' : '-'}${formatIdr(t.amount)}`,
            badge: txDisp.code,
          };
        });
      break;
    }
    case 'saldo_kas': {
      formulaNote =
        'Saldo Kas Riil = Saldo Kas Awal + Arus Kas Masuk Terbayar - Arus Kas Keluar Terbayar.';
      rows = postedTx.map((t) => {
        const paid =
          typeof t.paidAmount === 'number'
            ? t.paidAmount
            : t.paymentStatus === 'unpaid'
              ? 0
              : t.amount;
        const isIn = isCashInTx(t);
        const txDisp = resolveTxTypeDisplay(t, allTxTypes);
        return {
          id: `kas_${t.id}`,
          date: t.date,
          ref: t.cashAccount || 'Kas Operasional',
          title: `[${txDisp.code}] ${t.txNumber || t.category} · ${t.paymentMethod}`,
          subtitle: t.description || t.partyName || '-',
          amount: isIn ? paid : -paid,
          amountLabel: `${isIn ? '+' : '-'}${formatIdr(paid)}`,
          badge: t.paymentStatus || 'paid',
        };
      });
      break;
    }
    case 'upah_pekerja': {
      formulaNote =
        'Total Upah Pekerja = Akumulasi Slip Upah (Upah Pokok + Insentif/kg + Lembur + Bonus - Potongan) pada periode aktif.';
      rows = winPayroll.map((p) => ({
        id: `pay_${p.id}`,
        date: p.date,
        ref: `PAY-${p.id.slice(-5).toUpperCase()}`,
        title: p.employeeName,
        subtitle: `Pokok ${formatIdr(p.baseWage)} + Insentif ${formatIdr(p.kgIncentive)} (${formatKg(p.harvestKg)})`,
        amount: p.netPay,
        amountLabel: formatIdr(p.netPay),
        badge: p.status,
      }));
      break;
    }
    case 'total_produksi': {
      formulaNote =
        'Total Produksi = Akumulasi Panen Aktual (Grade A + B + C + Rusak + Afkir) dari catatan produksi Kumbung & QC.';
      rows = winProd.map((p) => ({
        id: `prd_${p.id}`,
        date: p.date,
        ref: p.batchCode || '-',
        title: `${p.kumbung} · ${p.rack}`,
        subtitle: `A:${p.gradeAKg} / B:${p.gradeBKg} / C:${p.gradeCKg} · Afkir:${p.damagedKg + p.unsellableKg} kg`,
        amount: p.harvestKg,
        amountLabel: formatKg(p.harvestKg),
        badge: p.officer || 'QC',
      }));
      break;
    }
    case 'total_penjualan': {
      formulaNote =
        'Total Penjualan (Kg) = Volume Penjualan Aktual pada kanal Omzet Usaha (tidak termasuk retur) pada periode aktif.';
      rows = winSales.map((s) => ({
        id: `sls_${s.id}`,
        date: s.date,
        ref: s.invoiceNumber,
        title: `${s.customerName} · ${s.product}`,
        subtitle: `${formatIdr(s.unitPrice)}/kg · Total ${formatIdr(s.total)}`,
        amount: s.qtyKg,
        amountLabel: formatKg(s.qtyKg),
        badge: `${s.channel} · ${s.paymentStatus}`,
      }));
      break;
    }
    case 'total_opex': {
      formulaNote =
        'Total OPEX = Akumulasi Transaksi Pengeluaran OPEX (Non-CAPEX) dibandingkan dengan Anggaran OPEX terdaftar.';
      rows = postedTx
        .filter((t) => isOpexTx(t))
        .map((t) => {
          const txDisp = resolveTxTypeDisplay(t, allTxTypes);
          return {
            id: `opx_${t.id}`,
            date: t.date,
            ref: t.txNumber || t.id.slice(-6),
            title: `[${txDisp.code}] ${t.category}`,
            subtitle: `${t.partyName || t.relatedParty || '-'} · ${t.description || '-'}`,
            amount: t.amount,
            amountLabel: formatIdr(t.amount),
            badge: t.paymentStatus || 'paid',
          };
        });
      break;
    }
  }

  const heroValue = card.unit === 'KG' ? formatKg(card.value) : formatIdr(card.value);
  const previousValueLabel =
    card.unit === 'KG' ? formatKg(card.previousValue) : formatIdr(card.previousValue);

  const breakdown: KpiBreakdownRow[] = [
    ...card.details.map((d) => ({ label: d.label, value: d.value })),
    { label: `Total ${card.title}`, value: heroValue, isTotal: true },
  ];

  return {
    id: card.id,
    layoutId: `kpi-hero-${card.id}`,
    title: card.title,
    subtitle: card.subtitle,
    heroValue,
    heroLabel: 'Nilai Utama Periode Aktif',
    periodLabel: `${resolvedPeriod.label} (${resolvedPeriod.startDate} → ${resolvedPeriod.endDate})`,
    previousValueLabel,
    deltaPct: card.deltaPct,
    formulaNote,
    breakdownTitle: `Rincian Komponen (${card.dataSource})`,
    breakdown,
    rowsTitle: 'Rincian Catatan & Transaksi Sumber',
    rows,
    ctaLabel: card.drilldownLabel || 'Buka Modul Terkait',
    onCtaClick: () => onNavigate(card.drilldownTab),
    extraActions,
  };
}

export function buildBaglogSummaryRows(baglogs: BaglogBatch[]): KpiDetailRow[] {
  return baglogs.map((b) => {
    const active = Math.max(0, b.quantity - b.failedCount - b.culledCount);
    return {
      id: `blg_${b.id}`,
      date: b.purchaseDate || '-',
      ref: b.batchCode,
      title: `${b.kumbungLocation} · ${b.supplier || 'Internal'}`,
      subtitle: `Awal ${b.quantity.toLocaleString('id-ID')} · Gagal/Afkir ${(b.failedCount + b.culledCount).toLocaleString('id-ID')}`,
      badge: b.status,
      amount: active,
      amountLabel: `${active.toLocaleString('id-ID')} baglog`,
    };
  });
}
