import React, { useEffect, useMemo, useState } from 'react';
import {
  Package,
  Calendar,
  TrendingUp,
  Edit3,
  Clock,
  CheckCircle2,
  AlertTriangle,
  History,
  User,
  ChevronDown,
  ChevronUp,
  Users,
  Percent,
  Tag,
  Info,
  FileSpreadsheet,
  Trash2,
  Search,
  RotateCcw,
  ShoppingBag,
  Eye,
  EyeOff,
  Maximize2,
  Minimize2,
} from 'lucide-react';
import { Client, DailyPlanItem, MonthlyPlan } from '../types';
import { storageService } from '../services/storage';
import { formatDate, getAgentDisplayName } from '../utils/format';
import { StickyTableWrapper } from './StickyTableWrapper';
import { exportMonthlyProductPlanToExcel } from '../utils/exportMonthlyPlanExcel';
import { requestExportVariant } from '../utils/exportVariantPrompt';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { OFFLINE_READ_ONLY_MESSAGE, guardOfflineMutation } from '../utils/offlineGuard';

interface MonthlyProductPlanProgressCardProps {
  plan: MonthlyPlan | null;
  onOpenModal?: () => void;
  onOpenCreatePlan?: () => void;
  onDeletePlan?: () => void;
  canEdit?: boolean;
  userRole?: 'admin' | 'agent';
  currentUsername?: string;
  agentLabel?: string;
  clients?: Client[];
  dailyPlans?: DailyPlanItem[];
  precomputedProgress?: ReturnType<typeof storageService.calculateMonthlyProductPlanProgress> | null;
}

const PAYMENT_METHOD_LABELS: Record<string, string> = {
  qarzga: 'Qarzga',
  naqd: 'Naqd',
  karta: 'Karta',
  bank: 'Bank',
  qr: 'QR kod',
};

const normProdName = (s: string) =>
  String(s || '')
    .toLowerCase()
    .replace(/[`'’‘ʻʼ]/g, "'")
    .replace(/[\[\]().,/-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export const MonthlyProductPlanProgressCard: React.FC<MonthlyProductPlanProgressCardProps> = ({
  plan,
  onOpenModal,
  onOpenCreatePlan,
  onDeletePlan,
  canEdit = true,
  userRole,
  agentLabel,
  clients,
  dailyPlans,
  precomputedProgress,
}) => {
  const isOnline = useOnlineStatus();
  const handleOpen = onOpenCreatePlan || onOpenModal || (() => {});
  const [isCardExpanded, setIsCardExpanded] = useState(false);
  const [isMatrixFullscreen, setIsMatrixFullscreen] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [showClientsBreakdown, setShowClientsBreakdown] = useState(true);
  const [isExportingExcel, setIsExportingExcel] = useState(false);

  // Date range filter inside the product indicator
  const [filterStartDate, setFilterStartDate] = useState<string>(plan?.startDate || '');
  const [filterEndDate, setFilterEndDate] = useState<string>(plan?.endDate || '');
  const [matrixFilter, setMatrixFilter] = useState<'all' | 'delivered' | 'pending'>('all');
  const [matrixSearch, setMatrixSearch] = useState<string>('');
  const [deliveredSearch, setDeliveredSearch] = useState<string>('');

  useEffect(() => {
    setFilterStartDate(plan?.startDate || '');
    setFilterEndDate(plan?.endDate || '');
  }, [plan?.id, plan?.startDate, plan?.endDate]);

  useEffect(() => {
    if (!isMatrixFullscreen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsMatrixFullscreen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isMatrixFullscreen]);

  const isCustomDateRange = Boolean(
    plan &&
      ((filterStartDate && filterStartDate !== plan.startDate) ||
        (filterEndDate && filterEndDate !== plan.endDate))
  );

  const progress = useMemo(() => {
    if (!plan) return null;
    if (precomputedProgress && !isCustomDateRange) return precomputedProgress;
    return storageService.calculateMonthlyProductPlanProgress(plan, {
      startDate: filterStartDate || plan.startDate,
      endDate: filterEndDate || plan.endDate,
    });
  }, [plan, clients, dailyPlans, filterStartDate, filterEndDate, isCustomDateRange, precomputedProgress]);

  const handleExportExcel = async () => {
    if (!plan || !progress) return;
    const variant = await requestExportVariant({ actionLabel: '1 oylik mahsulot rejasi (Excel)' });
    if (!variant) return;
    setIsExportingExcel(true);
    try {
      const mStat = progress.targetResults[0] || {
        targetAmount: 0,
        deliveredAmount: 0,
        remainingAmount: 0,
        targetQuantity: 0,
        deliveredQuantity: 0,
        remainingQuantity: 0,
        percentage: 0,
      };
      const prodColsMap = new Map<
        string,
        { key: string; warehouseId?: string; productName: string; unit?: string; unitPrice?: number }
      >();
      (progress.clientPlanResults || []).forEach((cr) => {
        (cr.plannedProducts || []).forEach((pp) => {
          const wId = (pp.warehouseId || '').trim();
          const k = wId ? `wh:${wId}` : `name:${normProdName(pp.productName)}`;
          if (!prodColsMap.has(k)) {
            prodColsMap.set(k, {
              key: k,
              warehouseId: pp.warehouseId,
              productName: pp.productName,
              unit: pp.unit || 'dona',
              unitPrice: pp.unitPrice,
            });
          }
        });
      });

      await exportMonthlyProductPlanToExcel({
        startDate: progress.filterStartDate || plan.startDate,
        endDate: progress.filterEndDate || plan.endDate,
        totalDays: progress.totalDays,
        agentLabel: getAgentDisplayName(agentLabel || plan.agentUsername),
        notes: plan.notes,
        overallTarget: mStat.targetAmount,
        overallDelivered: mStat.deliveredAmount,
        overallRemaining: mStat.remainingAmount,
        overallTargetQuantity: mStat.targetQuantity ?? 0,
        overallDeliveredQuantity: mStat.deliveredQuantity ?? 0,
        overallRemainingQuantity: mStat.remainingQuantity ?? 0,
        overallPercentage: progress.overallPercentage,
        productColumns: Array.from(prodColsMap.values()),
        nameVariant: variant,
        warehouseProducts: storageService.getWarehouseProducts(),
        clients: (progress.clientPlanResults || []).map((cr) => ({
          clientName: cr.clientName,
          plannedProducts: cr.plannedProducts || [],
          targetAmount: cr.targetAmount,
          deliveredAmount: cr.deliveredAmount,
          remainingAmount: Math.max(0, Math.round((cr.targetAmount - cr.deliveredAmount) * 100) / 100),
          targetQuantity: cr.targetQuantity ?? 0,
          deliveredQuantity: cr.deliveredQuantity ?? 0,
          remainingQuantity: cr.remainingQuantity ?? 0,
          percentage: cr.percentage,
        })),
      });
    } finally {
      setIsExportingExcel(false);
    }
  };

  const productColumns = useMemo(() => {
    const matchSummaryMap = new Map(
      (progress?.plannedProductsMatchSummary || []).map((item) => [item.key, item])
    );
    const cols: Array<{
      key: string;
      warehouseId: string;
      productName: string;
      unit: string;
      totalQty: number;
      totalUsd: number;
      deliveredQty: number;
      deliveredUsd: number;
      percentage: number;
    }> = [];
    const map = new Map<string, (typeof cols)[number]>();
    (progress?.clientPlanResults || []).forEach((cr) => {
      (cr.plannedProducts || []).forEach((pp) => {
        const wId = (pp.warehouseId || '').trim();
        const key = wId ? `wh:${wId}` : `name:${normProdName(pp.productName)}`;
        const existing = map.get(key);
        const qty = Number(pp.quantity) || 0;
        const usd = Number(pp.totalPrice) || 0;
        if (existing) {
          existing.totalQty = Math.round((existing.totalQty + qty) * 100) / 100;
          existing.totalUsd = Math.round((existing.totalUsd + usd) * 100) / 100;
        } else {
          const matchInfo = matchSummaryMap.get(key);
          const entry = {
            key,
            warehouseId: wId,
            productName: pp.productName,
            unit: pp.unit || 'dona',
            totalQty: Math.round(qty * 100) / 100,
            totalUsd: Math.round(usd * 100) / 100,
            deliveredQty: matchInfo ? matchInfo.deliveredQty : 0,
            deliveredUsd: matchInfo ? matchInfo.deliveredAmount : 0,
            percentage: matchInfo ? matchInfo.matchPercentage : 0,
          };
          map.set(key, entry);
          cols.push(entry);
        }
      });
    });
    return cols;
  }, [progress]);

  const filteredClientResults = useMemo(() => {
    const list = progress?.clientPlanResults || [];
    const q = matrixSearch.trim().toLowerCase();
    return list.filter((cr) => {
      if (matrixFilter === 'delivered' && (cr.deliveredQuantity || 0) <= 0 && (cr.allDeliveredQuantity || 0) <= 0) {
        return false;
      }
      if (matrixFilter === 'pending' && (cr.deliveredQuantity || 0) > 0) {
        return false;
      }
      if (!q) return true;
      return (
        cr.clientName.toLowerCase().includes(q) ||
        (cr.clientCode || '').toLowerCase().includes(q) ||
        (cr.clientPhone || '').toLowerCase().includes(q)
      );
    });
  }, [progress, matrixFilter, matrixSearch]);

  const filteredDeliveredClients = useMemo(() => {
    const list = (progress?.deliveredClientsInPeriod || []).filter((dc) => dc.inPlan);
    const q = deliveredSearch.trim().toLowerCase();
    return list.filter((dc) => {
      if (!q) return true;
      return (
        dc.clientName.toLowerCase().includes(q) ||
        (dc.clientCode || '').toLowerCase().includes(q) ||
        (dc.clientPhone || '').toLowerCase().includes(q) ||
        dc.items.some((it) => it.productName.toLowerCase().includes(q))
      );
    });
  }, [progress, deliveredSearch]);

  const deliveredClientsTotals = useMemo(() => {
    return filteredDeliveredClients.reduce(
      (acc, dc) => ({
        qty: Math.round((acc.qty + dc.totalDeliveredQty) * 100) / 100,
        amt: Math.round((acc.amt + dc.totalDeliveredAmount) * 100) / 100,
      }),
      { qty: 0, amt: 0 }
    );
  }, [filteredDeliveredClients]);

  if (!plan || !progress) {
    return (
      <div className="bg-gradient-to-r from-indigo-50 via-violet-50 to-purple-50 border border-indigo-200/80 rounded-2xl p-4 sm:p-5 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div className="flex items-start sm:items-center gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-indigo-600 text-white flex items-center justify-center shadow-sm shrink-0">
            <Package className="w-6 h-6" />
          </div>
          <div>
            <h3 className="text-sm sm:text-base font-extrabold text-slate-900">
              1 Oylik Mahsulot Berish Rejasi Hali Tuzilmagan
            </h3>
            <p className="text-xs text-slate-600 mt-0.5">
              Ombordagi mahsulotlarni ustun sifatida tanlab, mijozlar bo&apos;yicha donalab sonini
              kiriting — reja va mahsulot indikatori avtomatik shakllanadi.
            </p>
          </div>
        </div>
        {canEdit && (
          <button
            disabled={!isOnline}
            title={!isOnline ? OFFLINE_READ_ONLY_MESSAGE : '1 oylik mahsulot rejasi tuzish'}
            onClick={() => {
              if (guardOfflineMutation('1 oylik mahsulot rejasini tuzish')) return;
              handleOpen();
            }}
            className="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs sm:text-sm font-bold flex items-center gap-2 shadow-sm transition-all shrink-0 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
          >
            <Package className="w-4 h-4" />1 Oylik Mahsulot Rejasi Tuzish
          </button>
        )}
      </div>
    );
  }

  const formatNum = (n: number) => new Intl.NumberFormat('uz-UZ').format(Math.round(n * 100) / 100);
  const editCount = plan.editHistory?.length || 0;
  const mainStat = progress.targetResults[0] || {
    currency: 'USD',
    targetAmount: 0,
    deliveredAmount: 0,
    percentage: 0,
    remainingAmount: 0,
    targetQuantity: 0,
    deliveredQuantity: 0,
    matchedQuantity: 0,
    remainingQuantity: 0,
  };
  const clientResults = progress.clientPlanResults || [];

  const renderMatrixTable = (isFullscreen: boolean) => (
    <StickyTableWrapper
      maxHeightClassName={isFullscreen ? 'max-h-[calc(94vh-175px)]' : 'max-h-[480px]'}
    >
      <table className="w-full text-left border-collapse">
        <thead className="bg-slate-100 sticky top-0 z-20 border-b border-slate-300 text-[11px] font-extrabold text-slate-700">
          <tr>
            <th className="py-2.5 px-3 w-[145px] min-w-[145px] max-w-[145px] sm:w-[195px] sm:min-w-[195px] sm:max-w-[195px] uppercase align-top bg-slate-100 border-r border-slate-300 sticky left-0 z-30">
              Mijozlar ro&apos;yxati
            </th>
            <th className="py-2.5 px-3 w-[160px] min-w-[160px] max-w-[160px] sm:w-[210px] sm:min-w-[210px] sm:max-w-[210px] bg-slate-200 text-slate-800 border-r-2 border-slate-300 uppercase align-top sticky left-[145px] sm:left-[195px] z-30 shadow-[3px_0_6px_-2px_rgba(0,0,0,0.08)]">
              Mijoz reja va bajarilishi
            </th>
            {productColumns.map((pc, pcIdx) => (
              <th
                key={pc.key}
                className={`py-2.5 px-3 min-w-[165px] bg-indigo-50 text-indigo-950 align-top ${
                  pcIdx > 0 ? 'border-l border-slate-300' : ''
                }`}
              >
                <div className="flex items-start justify-between gap-1.5 leading-snug">
                  <div className="flex items-start gap-1">
                    <Tag className="w-3 h-3 text-indigo-500 shrink-0 mt-0.5" />
                    <span className="break-words">{pc.productName}</span>
                  </div>
                  <span
                    className={`px-1.5 py-0.5 rounded font-mono text-[10px] font-black shrink-0 ${
                      pc.percentage >= 100
                        ? 'bg-emerald-600 text-white'
                        : pc.percentage > 0
                          ? 'bg-indigo-600 text-white'
                          : 'bg-slate-200 text-slate-600'
                    }`}
                  >
                    {pc.percentage}%
                  </span>
                </div>
                <div className="text-[10px] font-mono font-bold text-indigo-800 mt-1">
                  Reja: {formatNum(pc.totalQty)} {pc.unit}
                </div>
                <div className="text-[10px] font-mono font-bold text-emerald-700">
                  Berildi: {formatNum(pc.deliveredQty)} {pc.unit}
                </div>
                <div className="w-full h-1.5 bg-indigo-200/70 rounded-full overflow-hidden mt-1">
                  <div
                    className={`h-full rounded-full ${
                      pc.percentage >= 100 ? 'bg-emerald-500' : 'bg-indigo-600'
                    }`}
                    style={{ width: `${Math.min(100, pc.percentage)}%` }}
                  />
                </div>
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200 text-xs">
          {filteredClientResults.length === 0 ? (
            <tr>
              <td
                colSpan={2 + productColumns.length}
                className="py-6 text-center text-xs text-slate-500"
              >
                Tanlangan filtr bo&apos;yicha mijoz topilmadi.
              </td>
            </tr>
          ) : (
            filteredClientResults.map((cr) => {
              const paymentMethodsEntries = Object.entries(cr.byPaymentMethod || {}).filter(
                ([, amt]) => amt > 0
              );

              const prodQtyMap = new Map<string, { qty: number; usd: number; unit: string }>();
              (cr.plannedProducts || []).forEach((pp) => {
                const wId = (pp.warehouseId || '').trim();
                const k = wId ? `wh:${wId}` : `name:${normProdName(pp.productName)}`;
                const prev = prodQtyMap.get(k);
                const q = Number(pp.quantity) || 0;
                const u = Number(pp.totalPrice) || 0;
                if (prev) {
                  prev.qty = Math.round((prev.qty + q) * 100) / 100;
                  prev.usd = Math.round((prev.usd + u) * 100) / 100;
                } else {
                  prodQtyMap.set(k, {
                    qty: Math.round(q * 100) / 100,
                    usd: Math.round(u * 100) / 100,
                    unit: pp.unit || 'dona',
                  });
                }
              });

              const delivMap = cr.deliveredByProductKey || {};

              return (
                <tr key={cr.clientId} className="group hover:bg-slate-50 transition-colors align-top">
                  <td className="py-2.5 px-3 w-[145px] min-w-[145px] max-w-[145px] sm:w-[195px] sm:min-w-[195px] sm:max-w-[195px] bg-white group-hover:bg-slate-50 border-r border-slate-200 sticky left-0 z-10">
                    <div className="font-bold text-slate-800 break-words">{cr.clientName}</div>
                    <div className="text-[11px] text-slate-500 flex items-center gap-1.5 flex-wrap mt-0.5 font-mono">
                      {cr.clientCode && <span>Kod: {cr.clientCode}</span>}
                      {cr.clientPhone && <span>• {cr.clientPhone}</span>}
                    </div>
                  </td>

                  {/* Client Total Progress (Sticky Left Column 2) */}
                  <td className="py-2.5 px-3 w-[160px] min-w-[160px] max-w-[160px] sm:w-[210px] sm:min-w-[210px] sm:max-w-[210px] bg-slate-100 group-hover:bg-slate-100 border-r-2 border-slate-300 sticky left-[145px] sm:left-[195px] z-10 shadow-[3px_0_6px_-2px_rgba(0,0,0,0.08)]">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-extrabold text-slate-900 font-mono">
                          Reja: {formatNum(cr.targetQuantity ?? 0)} dona
                        </div>
                        <div className="text-[11px] font-bold text-emerald-700 mt-0.5 font-mono">
                          Berildi: {formatNum(cr.deliveredQuantity ?? 0)} dona
                        </div>
                        <div className="text-[10px] font-semibold text-slate-500 font-mono">
                          {formatNum(cr.deliveredAmount)} / {formatNum(cr.targetAmount)} USD
                        </div>
                      </div>
                      <span
                        className={`inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full font-black text-xs font-mono shrink-0 ${
                          cr.percentage >= 100
                            ? 'bg-emerald-100 text-emerald-800'
                            : cr.percentage > 0
                              ? 'bg-indigo-100 text-indigo-800'
                              : 'bg-slate-200 text-slate-600'
                        }`}
                      >
                        <Percent className="w-3 h-3" />
                        {cr.percentage}%
                      </span>
                    </div>
                    <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden mt-1.5">
                      <div
                        className={`h-full rounded-full ${
                          cr.percentage >= 100 ? 'bg-emerald-500' : 'bg-indigo-600'
                        }`}
                        style={{ width: `${Math.min(100, cr.percentage)}%` }}
                      />
                    </div>
                    {paymentMethodsEntries.length > 0 && (
                      <div className="flex items-center gap-1 flex-wrap mt-1.5">
                        {paymentMethodsEntries.map(([mKey, mVal]) => (
                          <span
                            key={mKey}
                            className="inline-block px-1.5 py-0.5 rounded bg-white border border-emerald-200 text-emerald-800 font-bold text-[10px]"
                          >
                            {PAYMENT_METHOD_LABELS[mKey] || mKey}: {formatNum(mVal)}
                          </span>
                        ))}
                      </div>
                    )}
                  </td>

                  {/* Per-product cells showing BOTH Reja AND Berildi */}
                  {productColumns.map((pc, pcIdx) => {
                    const plannedEntry = prodQtyMap.get(pc.key);
                    const plannedQty = plannedEntry?.qty || 0;
                    const deliveredInfo = delivMap[pc.key];
                    const deliveredQty = deliveredInfo?.qty || 0;
                    const cellPct =
                      plannedQty > 0
                        ? Math.min(100, Math.round(((deliveredQty / plannedQty) * 100) * 10) / 10)
                        : 0;
                    const unit = plannedEntry?.unit || pc.unit;

                    return (
                      <td
                        key={pc.key}
                        className={`py-2.5 px-3 text-right font-mono ${
                          pcIdx > 0 ? 'border-l border-slate-200/80' : ''
                        } ${
                          plannedQty > 0
                            ? deliveredQty >= plannedQty
                              ? 'bg-emerald-50/60'
                              : deliveredQty > 0
                                ? 'bg-indigo-50/45'
                                : 'bg-slate-50/40'
                            : deliveredQty > 0
                              ? 'bg-amber-50/45'
                              : ''
                        }`}
                      >
                        {plannedQty > 0 ? (
                          <div className="space-y-0.5">
                            <div className="flex items-center justify-end gap-1.5">
                              <span className="font-bold text-slate-700 text-[11px]">
                                Reja: {formatNum(plannedQty)} {unit}
                              </span>
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-black ${
                                  cellPct >= 100
                                    ? 'bg-emerald-600 text-white'
                                    : cellPct > 0
                                      ? 'bg-indigo-600 text-white'
                                      : 'bg-slate-200 text-slate-600'
                                }`}
                              >
                                {cellPct}%
                              </span>
                            </div>
                            <div
                              className={`text-[11px] font-extrabold ${
                                deliveredQty > 0 ? 'text-emerald-700' : 'text-slate-400'
                              }`}
                            >
                              Berildi: {formatNum(deliveredQty)} {unit}
                            </div>
                            <div className="w-full h-1 bg-slate-200/90 rounded-full overflow-hidden mt-1">
                              <div
                                className={`h-full rounded-full ${
                                  cellPct >= 100 ? 'bg-emerald-500' : 'bg-indigo-500'
                                }`}
                                style={{ width: `${Math.min(100, cellPct)}%` }}
                              />
                            </div>
                          </div>
                        ) : deliveredQty > 0 ? (
                          <div className="space-y-0.5">
                            <div className="text-[11px] font-extrabold text-emerald-700">
                              Berildi: {formatNum(deliveredQty)} {unit}
                            </div>
                            <div className="text-[9.5px] font-sans font-semibold text-amber-700">
                              Rejada 0
                            </div>
                          </div>
                        ) : (
                          <span className="text-slate-300 font-semibold">—</span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })
          )}
        </tbody>
        <tfoot className="bg-indigo-50 border-t-2 border-indigo-200 text-xs font-extrabold">
          <tr>
            <td className="py-2.5 px-3 w-[145px] min-w-[145px] max-w-[145px] sm:w-[195px] sm:min-w-[195px] sm:max-w-[195px] text-indigo-950 bg-indigo-50 border-r border-indigo-200 sticky left-0 z-20">
              JAMI ({clientResults.length} ta mijoz)
            </td>
            <td className="py-2.5 px-3 w-[160px] min-w-[160px] max-w-[160px] sm:w-[210px] sm:min-w-[210px] sm:max-w-[210px] bg-indigo-50 border-r-2 border-indigo-200 text-indigo-950 font-mono sticky left-[145px] sm:left-[195px] z-20 shadow-[3px_0_6px_-2px_rgba(0,0,0,0.08)]">
              <div>Reja: {formatNum(mainStat.targetQuantity ?? 0)} dona</div>
              <div className="text-emerald-700">
                Berildi: {formatNum(mainStat.deliveredQuantity ?? 0)} dona ({mainStat.percentage}%)
              </div>
            </td>
            {productColumns.map((pc, pcIdx) => (
              <td
                key={pc.key}
                className={`py-2.5 px-3 text-right font-mono text-indigo-950 ${
                  pcIdx > 0 ? 'border-l border-indigo-200' : ''
                }`}
              >
                <div>
                  Reja: {formatNum(pc.totalQty)} {pc.unit}
                </div>
                <div className="text-emerald-700">
                  Berildi: {formatNum(pc.deliveredQty)} {pc.unit} ({pc.percentage}%)
                </div>
              </td>
            ))}
          </tr>
        </tfoot>
      </table>
    </StickyTableWrapper>
  );

  return (
    <div className="bg-white border border-indigo-200/90 rounded-2xl p-4 sm:p-5 shadow-xs space-y-4">
      {/* Top Row: Title, Summary & Expand/Edit Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
        <div
          onClick={() => setIsCardExpanded((prev) => !prev)}
          className="flex items-start sm:items-center gap-3 cursor-pointer select-none group flex-1"
        >
          <div
            className={`w-11 h-11 rounded-2xl flex items-center justify-center text-white shadow-sm shrink-0 ${
              progress.overallPercentage >= 100
                ? 'bg-emerald-600'
                : progress.isExpired
                  ? 'bg-rose-600'
                  : 'bg-indigo-600'
            }`}
          >
            {progress.overallPercentage >= 100 ? (
              <CheckCircle2 className="w-6 h-6" />
            ) : progress.isExpired ? (
              <AlertTriangle className="w-6 h-6" />
            ) : (
              <Package className="w-6 h-6" />
            )}
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-sm sm:text-base font-extrabold text-slate-900 group-hover:text-indigo-700 transition-colors">
                1 Oylik Mahsulot Berish Rejasi Indikatori
              </h3>
              {isCardExpanded && (
                <>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-xs font-extrabold ${
                      progress.overallPercentage >= 100
                        ? 'bg-emerald-100 text-emerald-800'
                        : progress.overallPercentage >= 50
                          ? 'bg-indigo-100 text-indigo-800'
                          : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    Reja bajarilishi: {progress.overallPercentage}%
                  </span>
                  <span className="px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-slate-100 text-slate-700 border border-slate-200 font-mono">
                    {formatNum(mainStat.deliveredQuantity ?? 0)} / {formatNum(mainStat.targetQuantity ?? 0)} dona
                  </span>
                </>
              )}
            </div>
            <div className="flex items-center gap-3 text-xs text-slate-500 mt-1 flex-wrap">
              <span className="inline-flex items-center gap-1 font-medium font-mono">
                <Calendar className="w-3.5 h-3.5 text-slate-400" />
                {plan.startDate} — {plan.endDate} ({progress.totalDays} kunlik)
              </span>
              <span
                className={`inline-flex items-center gap-1 font-bold ${
                  progress.isExpired ? 'text-rose-600' : 'text-indigo-600'
                }`}
              >
                <Clock className="w-3.5 h-3.5" />
                {progress.isExpired ? 'Muddat tugagan' : `${progress.daysLeft} kun qoldi`}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 self-end sm:self-center flex-wrap">
          <button
            type="button"
            onClick={() => setIsCardExpanded((prev) => !prev)}
            className={`px-3 py-1.5 rounded-xl border text-xs font-extrabold flex items-center gap-1.5 transition-colors cursor-pointer ${
              isCardExpanded
                ? 'border-indigo-200 bg-indigo-50/70 hover:bg-indigo-100 text-indigo-800'
                : 'border-indigo-600 bg-indigo-600 hover:bg-indigo-700 text-white shadow-2xs'
            }`}
            title={
              isCardExpanded
                ? "Mahsulot berish indikatorini yashirish"
                : "Mahsulot berish indikatorini ochib ko'rish"
            }
          >
            {isCardExpanded ? (
              <>
                <EyeOff className="w-4 h-4" />
                <span>Yopish</span>
                <ChevronUp className="w-4 h-4" />
              </>
            ) : (
              <>
                <Eye className="w-4 h-4" />
                <span>Ochish</span>
                <ChevronDown className="w-4 h-4" />
              </>
            )}
          </button>

          {isCardExpanded && editCount > 0 && (
            <button
              type="button"
              onClick={() => setShowHistory((prev) => !prev)}
              className="px-3 py-1.5 rounded-xl border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <History className="w-3.5 h-3.5" />
              Tarix ({editCount})
              {showHistory ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>
          )}
          <button
            type="button"
            onClick={handleExportExcel}
            disabled={isExportingExcel}
            className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer disabled:opacity-60"
            title="1 oylik mahsulot rejasini Excel (.xlsx) formatida yuklab olish"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>{isExportingExcel ? 'Yuklanmoqda...' : 'Excel (.xlsx)'}</span>
          </button>

          {canEdit && (
            <button
              disabled={!isOnline}
              title={!isOnline ? OFFLINE_READ_ONLY_MESSAGE : 'Rejani tahrirlash'}
              onClick={() => {
                if (guardOfflineMutation('1 oylik mahsulot rejasini tahrirlash')) return;
                handleOpen();
              }}
              className="px-3 py-1.5 rounded-xl border border-slate-200 hover:border-indigo-300 hover:bg-indigo-50 text-slate-700 hover:text-indigo-700 text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <Edit3 className="w-3.5 h-3.5" />
              Rejani Tahrirlash
            </button>
          )}

          {userRole === 'admin' && onDeletePlan && (
            <button
              type="button"
              disabled={!isOnline}
              onClick={() => {
                if (guardOfflineMutation("1 oylik mahsulot rejasini o'chirish")) return;
                onDeletePlan();
              }}
              className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
              title={
                !isOnline
                  ? OFFLINE_READ_ONLY_MESSAGE
                  : "1 oylik mahsulot berish rejasini bazadan butunlay o'chirib yuborish"
              }
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>O&apos;chirish</span>
            </button>
          )}
        </div>
      </div>

      {/* Collapsible Content */}
      {isCardExpanded && (
        <div className="space-y-4 pt-1 animate-fadeIn">
          {/* Date Range Filter Bar */}
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2 flex-wrap">
              <Calendar className="w-4 h-4 text-indigo-600 shrink-0" />
              <span className="text-xs font-extrabold text-slate-800">
                Davr bo&apos;yicha filtrlash:
              </span>
              <div className="flex items-center gap-1.5 flex-wrap">
                <input
                  type="date"
                  value={filterStartDate}
                  onChange={(e) => setFilterStartDate(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-mono font-bold text-slate-800 focus:outline-none focus:border-indigo-500"
                  title="Boshlanish sanasi"
                />
                <span className="text-xs font-bold text-slate-400">—</span>
                <input
                  type="date"
                  value={filterEndDate}
                  onChange={(e) => setFilterEndDate(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-mono font-bold text-slate-800 focus:outline-none focus:border-indigo-500"
                  title="Tugash sanasi"
                />
              </div>
              {isCustomDateRange && (
                <button
                  type="button"
                  onClick={() => {
                    setFilterStartDate(plan.startDate);
                    setFilterEndDate(plan.endDate);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-100 hover:bg-indigo-200 text-indigo-800 text-xs font-bold transition cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Butun reja davri
                </button>
              )}
            </div>
            <div className="text-[11px] font-mono font-semibold text-slate-600">
              Ko&apos;rsatilayotgan oraliq:{' '}
              <strong className="text-indigo-800">
                {progress.filterStartDate} — {progress.filterEndDate}
              </strong>
            </div>
          </div>

          {/* Reminder Banner */}
          <div className="p-3 rounded-xl bg-indigo-50/70 border border-indigo-200/80 flex items-start gap-2 text-xs text-indigo-950">
            <Info className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
            <span>
              <span className="font-extrabold">Eslatma:</span> Indikator faqat reja yaratishda
              belgilangan mahsulotlar asosida hisoblanadi. Mijozga rejadagi mahsulot berilganda
              umumiy mahsulot va mijoz foizlari (%) avtomatik yangilanadi.
            </span>
          </div>

          {/* Overall Plan Progress Bar */}
          <div className="p-4 rounded-xl bg-gradient-to-br from-indigo-50/70 via-white to-violet-50/60 border border-indigo-200 space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="px-2.5 py-0.5 rounded-md bg-indigo-700 text-white text-xs font-extrabold tracking-wide">
                  REJADAGI MAHSULOTLAR BAJARILISHI
                </span>
                <span className="text-xs font-bold text-slate-600">
                  Jami reja:{' '}
                  <strong className="text-slate-900 font-mono">
                    {formatNum(mainStat.targetQuantity ?? 0)} dona ({formatNum(mainStat.targetAmount)} USD)
                  </strong>
                </span>
              </div>
              <div className="text-right flex items-center gap-2">
                <span className="text-xs font-bold text-slate-500">Bajarilish:</span>
                <span
                  className={`text-base font-black font-mono ${
                    mainStat.percentage >= 100
                      ? 'text-emerald-600'
                      : mainStat.percentage >= 50
                        ? 'text-indigo-600'
                        : 'text-amber-600'
                  }`}
                >
                  {mainStat.percentage}%
                </span>
              </div>
            </div>

            <div className="w-full h-3.5 bg-slate-200/80 rounded-full overflow-hidden p-0.5">
              <div
                className={`h-full rounded-full transition-all duration-500 ${
                  mainStat.percentage >= 100
                    ? 'bg-gradient-to-r from-emerald-500 to-teal-500'
                    : mainStat.percentage >= 50
                      ? 'bg-gradient-to-r from-indigo-500 to-violet-600'
                      : 'bg-gradient-to-r from-amber-500 to-orange-500'
                }`}
                style={{ width: `${Math.min(100, mainStat.percentage)}%` }}
              />
            </div>

            <div className="flex items-center justify-between text-xs pt-0.5 flex-wrap gap-2">
              <span className="text-emerald-700 font-bold flex items-center gap-1 font-mono">
                <TrendingUp className="w-3.5 h-3.5" />
                Rejadagi mahsulotlardan berildi: {formatNum(mainStat.deliveredQuantity ?? 0)} dona (
                {formatNum(mainStat.deliveredAmount)} USD)
              </span>
              <span className="text-slate-600 font-semibold font-mono">
                Qolgan reja:{' '}
                <strong>
                  {formatNum(mainStat.remainingQuantity ?? 0)} dona ({formatNum(mainStat.remainingAmount)} USD)
                </strong>
              </span>
            </div>
          </div>

          {/* Per-Product Plan Indicator & Extra Unplanned Products */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 pt-1">
            {/* 1. Rejadagi mahsulotlar kesimida bajarilish */}
            <div className="p-3.5 rounded-xl bg-emerald-50/50 border border-emerald-200/90 space-y-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div>
                  <h4 className="text-xs font-extrabold text-emerald-950 uppercase tracking-wide">
                    Har bir rejadagi mahsulot bo&apos;yicha indikator
                  </h4>
                  <p className="text-[11px] text-emerald-800/80 font-medium">
                    Tanlangan davrda har bir mahsulotdan umumiy mijozlarga qancha berilgani va foizi
                  </p>
                </div>
                <span className="px-2.5 py-1 rounded-full bg-emerald-600 text-white text-xs font-black font-mono shrink-0">
                  {progress.plannedMatchStats?.matchPercentage ?? 0}%
                </span>
              </div>

              <div className="flex items-center justify-between text-[11px] font-bold text-emerald-900 bg-white/85 px-2.5 py-1.5 rounded-lg border border-emerald-200/70">
                <span>
                  Berildi / Reja: {formatNum(progress.plannedMatchStats?.totalPlannedDeliveredQty ?? 0)} /{' '}
                  {formatNum(progress.plannedMatchStats?.totalPlannedQty ?? 0)} dona
                </span>
                <span className="font-mono">
                  {formatNum(progress.plannedMatchStats?.totalMatchedDeliveredAmount ?? 0)} USD
                </span>
              </div>

              {progress.plannedProductsMatchSummary && progress.plannedProductsMatchSummary.length > 0 ? (
                <div className="space-y-1.5 max-h-60 overflow-y-auto pr-1">
                  {progress.plannedProductsMatchSummary.map((item) => (
                    <div
                      key={item.key}
                      className="p-2 rounded-lg bg-white border border-emerald-100 text-xs space-y-1"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="font-bold text-slate-800 leading-snug">
                          {item.productName}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-black font-mono shrink-0 ${
                            item.matchPercentage >= 100
                              ? 'bg-emerald-100 text-emerald-800'
                              : item.matchPercentage > 0
                                ? 'bg-indigo-100 text-indigo-800'
                                : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {item.matchPercentage}%
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[11px] text-slate-600 font-semibold">
                        <span>
                          Berildi:{' '}
                          <strong className="text-emerald-700 font-mono">
                            {formatNum(item.deliveredQty)} {item.unit}
                          </strong>{' '}
                          / Reja:{' '}
                          <strong className="text-slate-800 font-mono">
                            {formatNum(item.plannedQty)} {item.unit}
                          </strong>
                          {item.extraQty > 0 && (
                            <span className="ml-1 text-indigo-700 font-mono">
                              (+{formatNum(item.extraQty)} ortiqcha)
                            </span>
                          )}
                        </span>
                        <span className="font-mono text-[10px] text-slate-500">
                          {formatNum(item.deliveredAmount)} $
                        </span>
                      </div>
                      <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            item.matchPercentage >= 100 ? 'bg-emerald-500' : 'bg-indigo-500'
                          }`}
                          style={{ width: `${Math.min(100, item.matchPercentage)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-xs text-slate-500 italic py-2">
                  Rejada aniq mahsulotlar tanlanmagan.
                </div>
              )}
            </div>

            {/* 2. Rejadan tashqari yana nimalar berilgani */}
            <div className="p-3.5 rounded-xl bg-amber-50/50 border border-amber-200/90 space-y-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div>
                  <h4 className="text-xs font-extrabold text-amber-950 uppercase tracking-wide">
                    Rejadan tashqari yana berilgan mahsulotlar
                  </h4>
                  <p className="text-[11px] text-amber-800/80 font-medium">
                    Tanlangan davrda rejadagidan boshqa berilgan mahsulotlar
                  </p>
                </div>
                <span className="px-2.5 py-1 rounded-full bg-amber-600 text-white text-xs font-black font-mono shrink-0">
                  {progress.unplannedDeliveredProducts?.length ?? 0} tur
                </span>
              </div>

              <div className="flex items-center justify-between text-[11px] font-bold text-amber-950 bg-white/85 px-2.5 py-1.5 rounded-lg border border-amber-200/70">
                <span>
                  Jami qo&apos;shimcha: {formatNum(progress.totalUnplannedQty ?? 0)} dona
                </span>
                <span className="font-mono">
                  {formatNum(progress.totalUnplannedAmount ?? 0)} USD
                </span>
              </div>

              {progress.unplannedDeliveredProducts && progress.unplannedDeliveredProducts.length > 0 ? (
                <div className="space-y-1.5 max-h-60 overflow-y-auto pr-1">
                  {progress.unplannedDeliveredProducts.map((u) => (
                    <div
                      key={u.key}
                      className="p-2 rounded-lg bg-white border border-amber-100 text-xs space-y-0.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="font-bold text-slate-800 leading-snug">
                          {u.productName}
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[10px] font-black font-mono shrink-0">
                          {formatNum(u.quantity)} {u.unit}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[10.5px] text-slate-500">
                        <span className="truncate max-w-[220px]" title={u.clientNames.join(', ')}>
                          Mijozlar: {u.clientNames.join(', ')}
                        </span>
                        <span className="font-mono font-bold text-amber-800 shrink-0">
                          {formatNum(u.totalPrice)} USD
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-xs text-slate-500 italic py-4 text-center bg-white/60 rounded-lg border border-dashed border-amber-200">
                  Tanlangan davrda rejadan tashqari boshqa mahsulot berilmagan
                </div>
              )}
            </div>
          </div>

          {/* Per-Client × Product Matrix Table (showing BOTH planned & delivered under each column) */}
          {clientResults.length > 0 && (
            <div className="space-y-2.5 pt-1">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-extrabold text-slate-700 uppercase tracking-wider flex-wrap">
                  <Users className="w-4 h-4 text-indigo-600" />
                  <span>
                    Mijozlar va mahsulotlar jadvali ({filteredClientResults.length} / {clientResults.length} ta mijoz, {productColumns.length} xil mahsulot)
                  </span>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-[11px] font-bold">
                    <button
                      type="button"
                      onClick={() => setMatrixFilter('all')}
                      className={`px-2 py-1 rounded-md cursor-pointer transition ${
                        matrixFilter === 'all'
                          ? 'bg-white text-indigo-800 shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Barchasi
                    </button>
                    <button
                      type="button"
                      onClick={() => setMatrixFilter('delivered')}
                      className={`px-2 py-1 rounded-md cursor-pointer transition ${
                        matrixFilter === 'delivered'
                          ? 'bg-white text-emerald-700 shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Mahsulot olganlar
                    </button>
                    <button
                      type="button"
                      onClick={() => setMatrixFilter('pending')}
                      className={`px-2 py-1 rounded-md cursor-pointer transition ${
                        matrixFilter === 'pending'
                          ? 'bg-white text-amber-700 shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Olmaganlar
                    </button>
                  </div>
                  <div className="relative w-44">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={matrixSearch}
                      onChange={(e) => setMatrixSearch(e.target.value)}
                      placeholder="Mijoz qidirish..."
                      className="w-full pl-8 pr-2.5 py-1 rounded-lg border border-slate-200 bg-white text-xs text-slate-800 focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsMatrixFullscreen(true)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white hover:bg-indigo-50 text-indigo-700 border border-indigo-200 text-xs font-bold shadow-2xs cursor-pointer transition"
                    title="Jadvalni katta oynada ochish"
                  >
                    <Maximize2 className="w-3.5 h-3.5" />
                    <span>Kengaytirish</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowClientsBreakdown((prev) => !prev)}
                    className="text-xs font-bold text-indigo-600 hover:text-indigo-800 flex items-center gap-1 cursor-pointer"
                  >
                    {showClientsBreakdown ? (
                      <>
                        Yashirish <ChevronUp className="w-3.5 h-3.5" />
                      </>
                    ) : (
                      <>
                        Ko&apos;rish <ChevronDown className="w-3.5 h-3.5" />
                      </>
                    )}
                  </button>
                </div>
              </div>

              {showClientsBreakdown && (
                <div className="border border-slate-200 rounded-xl overflow-hidden bg-white shadow-2xs">
                  {renderMatrixTable(false)}
                </div>
              )}
            </div>
          )}

          {/* Planned clients who received products during the selected date range */}
          <div className="p-4 rounded-2xl bg-sky-50/45 border border-sky-200/90 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="flex items-center gap-2 flex-wrap">
                <ShoppingBag className="w-4 h-4 text-sky-700" />
                <h4 className="text-xs sm:text-sm font-bold text-slate-900 uppercase tracking-wide">
                  Tanlangan davrda mahsulot olgan rejadagi mijozlar ({filteredDeliveredClients.length} ta)
                </h4>
                <span className="px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-mono font-extrabold">
                  {formatNum(deliveredClientsTotals.qty)} dona • {formatNum(deliveredClientsTotals.amt)} USD
                </span>
              </div>

              <div className="relative w-full sm:w-56">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={deliveredSearch}
                  onChange={(e) => setDeliveredSearch(e.target.value)}
                  placeholder="Mijoz yoki mahsulot..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-800 focus:outline-none focus:border-sky-500"
                />
              </div>
            </div>

            {filteredDeliveredClients.length === 0 ? (
              <div className="p-4 rounded-xl bg-white border border-dashed border-sky-200 text-center text-xs text-slate-500">
                Tanlangan davrda ({progress.filterStartDate} — {progress.filterEndDate}) mahsulot olgan rejadagi mijozlar topilmadi.
              </div>
            ) : (
              <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-2xs">
                <StickyTableWrapper maxHeightClassName="max-h-80">
                  <table className="w-full text-left border-collapse min-w-[660px]">
                    <thead className="bg-slate-100 text-slate-700 text-[11px] font-bold uppercase sticky top-0 z-20 border-b border-slate-200">
                      <tr>
                        <th className="py-2.5 px-3 w-10">#</th>
                        <th className="py-2.5 px-3">Rejadagi mijoz</th>
                        <th className="py-2.5 px-3">Olingan mahsulotlar (sana va miqdor)</th>
                        <th className="py-2.5 px-3 text-right">Jami miqdor</th>
                        <th className="py-2.5 px-3 text-right">Jami summa</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-xs">
                      {filteredDeliveredClients.map((dc, idx) => (
                        <tr key={dc.clientId} className="hover:bg-sky-50/40 transition align-top">
                          <td className="py-2.5 px-3 font-mono font-bold text-slate-500">
                            {idx + 1}
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="font-bold text-slate-900">{dc.clientName}</div>
                            <div className="text-[10px] text-slate-500 font-mono">
                              {dc.clientCode ? `${dc.clientCode} • ` : ''}
                              {dc.clientPhone || ''}
                            </div>
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="flex flex-wrap gap-1">
                              {dc.items.slice(0, 6).map((it, iIdx) => (
                                <span
                                  key={`${it.key}_${it.dateYmd}_${iIdx}`}
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-mono ${
                                    it.isPlannedProduct
                                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                                      : 'bg-amber-50 border-amber-200 text-amber-900'
                                  }`}
                                >
                                  <span className="font-sans font-bold">{it.productName}:</span>
                                  <span className="font-extrabold">
                                    {formatNum(it.quantity)} {it.unit}
                                  </span>
                                  <span className="text-slate-500">({it.dateYmd})</span>
                                </span>
                              ))}
                              {dc.items.length > 6 && (
                                <span className="text-[10px] text-slate-500 font-semibold px-1 py-0.5">
                                  +{dc.items.length - 6} ta
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-extrabold text-indigo-800">
                            {formatNum(dc.totalDeliveredQty)} dona
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-bold text-emerald-700">
                            {formatNum(dc.totalDeliveredAmount)} USD
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot className="bg-sky-50 border-t-2 border-sky-200 text-xs font-extrabold">
                      <tr>
                        <td colSpan={3} className="py-2.5 px-3 text-sky-950">
                          JAMI ({filteredDeliveredClients.length} ta mijoz)
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-indigo-900">
                          {formatNum(deliveredClientsTotals.qty)} dona
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-emerald-800">
                          {formatNum(deliveredClientsTotals.amt)} USD
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </StickyTableWrapper>
              </div>
            )}
          </div>

          {/* Chronological Edit History Section */}
          {showHistory && plan.editHistory && plan.editHistory.length > 0 && (
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-extrabold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                  <History className="w-4 h-4 text-indigo-600" />
                  Tahrirlar xronologiyasi (Kim, qachon va nima sababdan tahrirlagan)
                </h4>
              </div>
              <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                {plan.editHistory.map((item, idx) => (
                  <div
                    key={item.id || idx}
                    className="p-2.5 rounded-lg bg-white border border-slate-200 text-xs flex flex-col gap-1 shadow-2xs"
                  >
                    <div className="flex items-center justify-between flex-wrap gap-2">
                      <span className="inline-flex items-center gap-1 font-extrabold text-indigo-700">
                        <User className="w-3.5 h-3.5" />
                        {getAgentDisplayName(item.editedBy)}
                      </span>
                      <span className="text-[11px] font-semibold text-slate-500">
                        {formatDate(item.editedAt)}
                      </span>
                    </div>
                    <p className="font-bold text-slate-800">
                      Tahrir izohi: <span className="text-indigo-900">&quot;{item.reason}&quot;</span>
                    </p>
                    {item.changesSummary && (
                      <p className="text-[11px] text-slate-500 font-medium">
                        {item.changesSummary}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {plan.notes && (
            <div className="text-xs text-slate-600 bg-amber-50/70 border border-amber-200/70 rounded-xl px-3.5 py-2 font-medium">
              <strong className="text-amber-900">Eslatma:</strong> {plan.notes}
            </div>
          )}
        </div>
      )}

      {/* Kengaytirilgan (Katta) Mahsulot Matritsa Jadvali Oynasi */}
      {isMatrixFullscreen && clientResults.length > 0 && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center p-2 sm:p-4 bg-black/65 backdrop-blur-xs animate-in fade-in duration-150"
          onClick={() => setIsMatrixFullscreen(false)}
        >
          <div
            className="w-[98vw] max-w-[98vw] h-[94vh] max-h-[94vh] bg-white rounded-2xl sm:rounded-3xl shadow-2xl border border-indigo-200 flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 sm:px-6 py-3.5 bg-gradient-to-r from-indigo-700 via-violet-700 to-purple-800 text-white flex items-center justify-between gap-3 shrink-0 flex-wrap">
              <div className="flex items-center gap-2.5 min-w-0">
                <Package className="w-5 h-5 text-indigo-200 shrink-0" />
                <div className="min-w-0">
                  <h3 className="text-sm sm:text-base font-bold truncate">
                    Mijozlar va mahsulotlar jadvali ({filteredClientResults.length} / {clientResults.length} ta mijoz, {productColumns.length} xil mahsulot)
                  </h3>
                  <p className="text-[11px] text-indigo-100/90 font-mono">
                    {progress.filterStartDate} — {progress.filterEndDate} • Umumiy bajarilish: {progress.overallPercentage}%
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleExportExcel}
                  disabled={isExportingExcel}
                  className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-500 text-white px-3 py-1.5 rounded-xl text-xs font-bold shadow-xs transition cursor-pointer disabled:opacity-60"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  <span>{isExportingExcel ? 'Yuklanmoqda...' : 'Excel (.xlsx)'}</span>
                </button>
                {canEdit && (
                  <button
                    type="button"
                    disabled={!isOnline}
                    title={!isOnline ? OFFLINE_READ_ONLY_MESSAGE : 'Rejani tahrirlash'}
                    onClick={() => {
                      if (guardOfflineMutation('1 oylik mahsulot rejasini tahrirlash')) return;
                      setIsMatrixFullscreen(false);
                      handleOpen();
                    }}
                    className="px-3 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-bold border border-white/25 transition cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                  >
                    Rejani tahrirlash
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setIsMatrixFullscreen(false)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white text-indigo-900 hover:bg-indigo-50 text-xs font-bold shadow-xs transition cursor-pointer"
                >
                  <Minimize2 className="w-4 h-4" />
                  <span>Kichraytirish</span>
                </button>
              </div>
            </div>

            <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 shrink-0">
              <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-[11px] font-bold w-fit">
                <button
                  type="button"
                  onClick={() => setMatrixFilter('all')}
                  className={`px-2.5 py-1 rounded-md cursor-pointer transition ${
                    matrixFilter === 'all'
                      ? 'bg-white text-indigo-800 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Barchasi
                </button>
                <button
                  type="button"
                  onClick={() => setMatrixFilter('delivered')}
                  className={`px-2.5 py-1 rounded-md cursor-pointer transition ${
                    matrixFilter === 'delivered'
                      ? 'bg-white text-emerald-700 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Mahsulot olganlar
                </button>
                <button
                  type="button"
                  onClick={() => setMatrixFilter('pending')}
                  className={`px-2.5 py-1 rounded-md cursor-pointer transition ${
                    matrixFilter === 'pending'
                      ? 'bg-white text-amber-700 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Olmaganlar
                </button>
              </div>

              <div className="relative w-full sm:w-64">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={matrixSearch}
                  onChange={(e) => setMatrixSearch(e.target.value)}
                  placeholder="Mijoz qidirish..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-800 focus:outline-none focus:border-indigo-500"
                />
              </div>
            </div>

            <div className="p-3 sm:p-4 flex-1 min-h-0 flex flex-col bg-slate-50/50">
              <div className="border border-slate-200 rounded-xl overflow-hidden bg-white shadow-2xs flex-1 min-h-0 flex flex-col">
                {renderMatrixTable(true)}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
