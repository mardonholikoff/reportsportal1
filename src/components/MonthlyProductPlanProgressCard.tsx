import React, { useMemo, useState } from 'react';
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
  Lock,
  Users,
  Percent,
  Tag,
  Info,
  FileSpreadsheet,
  Trash2,
} from 'lucide-react';
import { Client, DailyPlanItem, MonthlyPlan, PlannedProductDeliveryItem } from '../types';
import { storageService } from '../services/storage';
import { formatDate, getAgentDisplayName } from '../utils/format';
import { StickyTableWrapper } from './StickyTableWrapper';
import { exportMonthlyProductPlanToExcel } from '../utils/exportMonthlyPlanExcel';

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
}

const PAYMENT_METHOD_LABELS: Record<string, string> = {
  qarzga: 'Qarzga',
  naqd: 'Naqd',
  karta: 'Karta',
  bank: 'Bank',
  qr: 'QR kod',
};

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
}) => {
  const handleOpen = onOpenCreatePlan || onOpenModal || (() => {});
  const [isCardExpanded, setIsCardExpanded] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [showClientsBreakdown, setShowClientsBreakdown] = useState(true);
  const [isExportingExcel, setIsExportingExcel] = useState(false);

  const progress = useMemo(() => {
    if (!plan) return null;
    return storageService.calculateMonthlyProductPlanProgress(plan);
  }, [plan, clients, dailyPlans]);

  const handleExportExcel = async () => {
    if (!plan || !progress) return;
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
      await exportMonthlyProductPlanToExcel({
        startDate: plan.startDate,
        endDate: plan.endDate,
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
        decades: (progress.decadeResults || []).map((dr) => ({
          label: dr.label,
          dateRange: `${dr.startDate} — ${dr.endDate}`,
          target: dr.targetAmount,
          delivered: dr.deliveredAmount,
          remaining: dr.remainingAmount,
          targetQuantity: dr.targetQuantity ?? 0,
          deliveredQuantity: dr.deliveredQuantity ?? 0,
          remainingQuantity: dr.remainingQuantity ?? 0,
          percentage: dr.percentage,
        })),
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
          decade1: {
            products: cr.decade1?.products || [],
            target: cr.decade1?.target || 0,
            delivered: cr.decade1?.delivered || 0,
            targetQuantity: cr.decade1?.targetQuantity ?? 0,
            deliveredQuantity: cr.decade1?.deliveredQuantity ?? 0,
            percentage: cr.decade1?.percentage || 0,
          },
          decade2: {
            products: cr.decade2?.products || [],
            target: cr.decade2?.target || 0,
            delivered: cr.decade2?.delivered || 0,
            targetQuantity: cr.decade2?.targetQuantity ?? 0,
            deliveredQuantity: cr.decade2?.deliveredQuantity ?? 0,
            percentage: cr.decade2?.percentage || 0,
          },
          decade3: {
            products: cr.decade3?.products || [],
            target: cr.decade3?.target || 0,
            delivered: cr.decade3?.delivered || 0,
            targetQuantity: cr.decade3?.targetQuantity ?? 0,
            deliveredQuantity: cr.decade3?.deliveredQuantity ?? 0,
            percentage: cr.decade3?.percentage || 0,
          },
        })),
      });
    } finally {
      setIsExportingExcel(false);
    }
  };

  if (!plan || !progress) {
    return (
      <div className="bg-gradient-to-r from-indigo-50 via-violet-50 to-purple-50 border border-indigo-200/80 rounded-2xl p-4 sm:p-5 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div className="flex items-start sm:items-center gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-indigo-600 text-white flex items-center justify-center shadow-sm shrink-0">
            <Package className="w-6 h-6" />
          </div>
          <div>
            <h3 className="text-sm sm:text-base font-extrabold text-slate-900">
              1 Oylik (30 Kunlik) Mahsulot Berish Rejasi Hali Tuzilmagan
            </h3>
            <p className="text-xs text-slate-600 mt-0.5">
              Mijozlarni tanlab, 1-chi, 2-chi va 3-chi 10 kunlik kesimida ombordagi mahsulotlardan
              reja tuzing — 30 kunlik summa va foizlar (%) avtomatik hisoblanadi.
            </p>
          </div>
        </div>
        {canEdit && (
          <button
            onClick={handleOpen}
            className="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs sm:text-sm font-bold flex items-center gap-2 shadow-sm transition-all shrink-0 cursor-pointer"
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
    remainingQuantity: 0,
  };
  const clientResults = progress.clientPlanResults || [];
  const decadeResults = progress.decadeResults || [];

  const renderDecadeBreakdownCell = (
    dec: {
      target: number;
      delivered: number;
      targetQuantity?: number;
      deliveredQuantity?: number;
      percentage: number;
      products: PlannedProductDeliveryItem[];
    },
    accentBg: string,
    badgeClass: string
  ) => (
    <td className={`py-2.5 px-2.5 align-top border-l border-slate-200/80 ${accentBg}`}>
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-1.5 pb-1 border-b border-slate-200/70">
          <div>
            <div className="font-extrabold text-slate-900 text-xs">
              Reja: {formatNum(dec.targetQuantity ?? 0)} dona ({formatNum(dec.target)} $)
            </div>
            <div className="text-[10px] font-bold text-emerald-700">
              Berildi: {formatNum(dec.deliveredQuantity ?? 0)} dona ({formatNum(dec.delivered)} $)
            </div>
          </div>
          <span
            className={`inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full font-black text-[10px] shrink-0 ${
              dec.percentage >= 100 ? 'bg-emerald-100 text-emerald-800' : badgeClass
            }`}
          >
            {dec.percentage}%
          </span>
        </div>

        {dec.products && dec.products.length > 0 ? (
          <div className="space-y-1">
            {dec.products.map((p) => (
              <div
                key={p.id}
                className="p-1.5 rounded-lg bg-white border border-slate-200 text-[11px]"
              >
                <div className="font-bold text-slate-800 flex items-start gap-1 leading-snug">
                  <Tag className="w-3 h-3 text-indigo-500 shrink-0 mt-0.5" />
                  <span className="break-words">{p.productName}</span>
                </div>
                <div className="text-[10px] text-slate-600 font-semibold mt-0.5">
                  <strong className="text-indigo-800">
                    {p.quantity} {p.unit}
                  </strong>{' '}
                  • {formatNum(p.totalPrice)} USD
                </div>
              </div>
            ))}
          </div>
        ) : (
          <span className="text-slate-400 text-[10px] italic">Mahsulot belgilanmagan</span>
        )}
      </div>
    </td>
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
                1 Oylik (30 Kunlik) Mahsulot Berish Rejasi
              </h3>
              {(agentLabel || plan.agentUsername) && (
                <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
                  Agent: {getAgentDisplayName(agentLabel || plan.agentUsername)}
                </span>
              )}
              <span
                className={`px-2.5 py-0.5 rounded-full text-xs font-extrabold ${
                  progress.overallPercentage >= 100
                    ? 'bg-emerald-100 text-emerald-800'
                    : progress.overallPercentage >= 50
                      ? 'bg-indigo-100 text-indigo-800'
                      : 'bg-amber-100 text-amber-800'
                }`}
              >
                30 kunlik: {progress.overallPercentage}% bajarildi
              </span>
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-slate-100 text-slate-700 border border-slate-200">
                {formatNum(mainStat.deliveredQuantity ?? 0)} / {formatNum(mainStat.targetQuantity ?? 0)} dona •{' '}
                {formatNum(mainStat.deliveredAmount)} / {formatNum(mainStat.targetAmount)} $
              </span>
              {!progress.isExpired && canEdit && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-violet-50 text-violet-800 border border-violet-200">
                  <Lock className="w-3 h-3" />
                  Yangi reja yopiq (faqat tahrir)
                </span>
              )}
            </div>
            <div className="flex items-center gap-3 text-xs text-slate-500 mt-1 flex-wrap">
              <span className="inline-flex items-center gap-1 font-medium">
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
              {clientResults.length > 0 && (
                <span className="inline-flex items-center gap-1 font-bold text-indigo-700">
                  <Users className="w-3.5 h-3.5" />
                  Rejadagi mijozlar: {clientResults.length} ta
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 self-end sm:self-center flex-wrap">
          <button
            type="button"
            onClick={() => setIsCardExpanded((prev) => !prev)}
            className="px-3 py-1.5 rounded-xl border border-indigo-200 bg-indigo-50/70 hover:bg-indigo-100 text-indigo-800 text-xs font-extrabold flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            {isCardExpanded ? (
              <>
                Yopish
                <ChevronUp className="w-4 h-4" />
              </>
            ) : (
              <>
                Ochish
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
            title="1 oylik mahsulot rejasini chiroyli borderli Excel (.xlsx) formatida yuklab olish"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>{isExportingExcel ? 'Yuklanmoqda...' : 'Excel (.xlsx)'}</span>
          </button>

          {canEdit && (
            <button
              onClick={handleOpen}
              className="px-3 py-1.5 rounded-xl border border-slate-200 hover:border-indigo-300 hover:bg-indigo-50 text-slate-700 hover:text-indigo-700 text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Edit3 className="w-3.5 h-3.5" />
              {progress.isExpired ? 'Yangi Mahsulot Rejasi' : 'Rejani Tahrirlash'}
            </button>
          )}

          {userRole === 'admin' && onDeletePlan && (
            <button
              type="button"
              onClick={onDeletePlan}
              className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer"
              title="1 oylik mahsulot berish rejasini bazadan butunlay o'chirib yuborish"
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
          {/* Reminder Banner */}
          <div className="p-3 rounded-xl bg-indigo-50/70 border border-indigo-200/80 flex items-start gap-2 text-xs text-indigo-950">
            <Info className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
            <span>
              <span className="font-extrabold">Eslatma:</span> Reja uchun tanlangan mahsulotlar
              ombordan ketmaydi (zaxiradan kamaymaydi). Mijozga haqiqiy mahsulot berilganda (qarzga,
              naqd, karta, bank yoki QR) tegishli 10 kunlik va umumiy 30 kunlik foizlar (%)
              avtomatik yangilanadi.
            </span>
          </div>

          {/* Overall 30-Day Progress Bar */}
          <div className="p-4 rounded-xl bg-gradient-to-br from-indigo-50/70 via-white to-violet-50/60 border border-indigo-200 space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <span className="px-2.5 py-0.5 rounded-md bg-indigo-700 text-white text-xs font-extrabold tracking-wide">
                  UMUMIY 30 KUNLIK MAHSULOT REJASI
                </span>
                <span className="text-xs font-bold text-slate-600">
                  Jami reja:{' '}
                  <strong className="text-slate-900">
                    {formatNum(mainStat.targetQuantity ?? 0)} dona ({formatNum(mainStat.targetAmount)} USD)
                  </strong>
                </span>
              </div>
              <div className="text-right flex items-center gap-2">
                <span className="text-xs font-bold text-slate-500">Bajarilish ko&apos;rsatkichi:</span>
                <span
                  className={`text-base font-black ${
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
              <span className="text-emerald-700 font-bold flex items-center gap-1">
                <TrendingUp className="w-3.5 h-3.5" />
                Berildi: {formatNum(mainStat.deliveredQuantity ?? 0)} dona ({formatNum(mainStat.deliveredAmount)} USD)
              </span>
              <span className="text-slate-600 font-semibold">
                Qolgan reja:{' '}
                <strong>
                  {formatNum(mainStat.remainingQuantity ?? 0)} dona ({formatNum(mainStat.remainingAmount)} USD)
                </strong>
              </span>
            </div>
          </div>

          {/* 3x 10-Day Decade Summary Cards */}
          {decadeResults.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {decadeResults.map((dr) => (
                <div
                  key={dr.decadeNumber}
                  className={`p-3.5 rounded-xl border space-y-2 ${
                    dr.isCurrent
                      ? 'bg-indigo-50/80 border-indigo-300 shadow-2xs'
                      : 'bg-slate-50/80 border-slate-200'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-extrabold text-slate-900 flex items-center gap-1.5">
                        <span>{dr.label}</span>
                        {dr.isCurrent && (
                          <span className="px-1.5 py-0.5 rounded bg-indigo-600 text-white text-[9px] font-bold uppercase">
                            Joriy
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] font-semibold text-slate-500">
                        {dr.startDate} — {dr.endDate}
                      </div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full text-xs font-black ${
                        dr.percentage >= 100
                          ? 'bg-emerald-100 text-emerald-800'
                          : dr.percentage > 0
                            ? 'bg-indigo-100 text-indigo-800'
                            : 'bg-slate-200 text-slate-600'
                      }`}
                    >
                      {dr.percentage}%
                    </span>
                  </div>

                  <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full ${
                        dr.percentage >= 100 ? 'bg-emerald-500' : 'bg-indigo-600'
                      }`}
                      style={{ width: `${Math.min(100, dr.percentage)}%` }}
                    />
                  </div>

                  <div className="flex items-center justify-between text-[11px] font-bold gap-1 flex-wrap">
                    <span className="text-slate-700">
                      Reja: {formatNum(dr.targetQuantity ?? 0)} dona ({formatNum(dr.targetAmount)} $)
                    </span>
                    <span className="text-emerald-700">
                      Berildi: {formatNum(dr.deliveredQuantity ?? 0)} dona ({formatNum(dr.deliveredAmount)} $)
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Rejadagi mahsulotlarga moslik va rejadan tashqari berilgan mahsulotlar */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 pt-1">
            {/* 1. Rejadagi mahsulotlar qanchalik to'g'ri kelgani */}
            <div className="p-3.5 rounded-xl bg-emerald-50/50 border border-emerald-200/90 space-y-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div>
                  <h4 className="text-xs font-extrabold text-emerald-950 uppercase tracking-wide">
                    Rejadagi mahsulotlarga moslik
                  </h4>
                  <p className="text-[11px] text-emerald-800/80 font-medium">
                    Berilgan mahsulotlar rejadagi aniq mahsulotlarga qanchalik to&apos;g&apos;ri kelgani
                  </p>
                </div>
                <span className="px-2.5 py-1 rounded-full bg-emerald-600 text-white text-xs font-black font-mono shrink-0">
                  {progress.plannedMatchStats?.matchPercentage ?? 0}% mos
                </span>
              </div>

              <div className="flex items-center justify-between text-[11px] font-bold text-emerald-900 bg-white/85 px-2.5 py-1.5 rounded-lg border border-emerald-200/70">
                <span>
                  Mos kelgani: {formatNum(progress.plannedMatchStats?.totalMatchedQty ?? 0)} /{' '}
                  {formatNum(progress.plannedMatchStats?.totalPlannedQty ?? 0)} dona
                </span>
                <span className="font-mono">
                  {formatNum(progress.plannedMatchStats?.totalMatchedDeliveredAmount ?? 0)} USD
                </span>
              </div>

              {progress.plannedProductsMatchSummary && progress.plannedProductsMatchSummary.length > 0 ? (
                <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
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
                          <strong className="text-emerald-700">
                            {formatNum(item.deliveredQty)} {item.unit}
                          </strong>{' '}
                          / Reja:{' '}
                          <strong className="text-slate-800">
                            {formatNum(item.plannedQty)} {item.unit}
                          </strong>
                          {item.extraQty > 0 && (
                            <span className="ml-1 text-indigo-700">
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
                    Ushbu reja muddatida rejadagidan boshqa berilgan mahsulotlar ro&apos;yxati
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
                <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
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
                  Hozircha rejadan tashqari boshqa mahsulot berilmagan
                </div>
              )}
            </div>
          </div>

          {/* Per-Client 30-Day + 3x 10-Day Product Delivery Table */}
          {clientResults.length > 0 && (
            <div className="space-y-2.5 pt-1">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2 text-xs font-extrabold text-slate-700 uppercase tracking-wider">
                  <Users className="w-4 h-4 text-indigo-600" />
                  Mijozlar bo&apos;yicha 30 kunlik va 3 ta 10 kunlik mahsulot rejasi (
                  {clientResults.length} ta mijoz)
                </div>
                <button
                  type="button"
                  onClick={() => setShowClientsBreakdown((prev) => !prev)}
                  className="text-xs font-bold text-indigo-600 hover:text-indigo-800 flex items-center gap-1 cursor-pointer"
                >
                  {showClientsBreakdown ? (
                    <>
                      Jadvalni yashirish <ChevronUp className="w-3.5 h-3.5" />
                    </>
                  ) : (
                    <>
                      Jadvalni ko&apos;rish <ChevronDown className="w-3.5 h-3.5" />
                    </>
                  )}
                </button>
              </div>

              {showClientsBreakdown && (
                <div className="border border-slate-200 rounded-xl overflow-hidden bg-white shadow-2xs">
                  <StickyTableWrapper maxHeightClassName="max-h-[480px]">
                    <table className="w-full text-left border-collapse min-w-[1120px]">
                      <thead className="bg-slate-100 sticky top-0 z-20 border-b border-slate-300 text-[11px] font-extrabold text-slate-700 uppercase">
                        <tr>
                          <th className="py-2.5 px-3 w-48">Mijozlar ro&apos;yxati</th>
                          <th className="py-2.5 px-3 w-48 bg-slate-200/80 text-slate-800 border-l border-slate-300">
                            30 kunlik reja (Avto)
                          </th>
                          <th className="py-2.5 px-3 min-w-[225px] bg-indigo-50 text-indigo-900 border-l border-slate-300">
                            1-chi 10 kunlik
                          </th>
                          <th className="py-2.5 px-3 min-w-[225px] bg-blue-50 text-blue-900 border-l border-slate-300">
                            2-chi 10 kunlik
                          </th>
                          <th className="py-2.5 px-3 min-w-[225px] bg-teal-50 text-teal-900 border-l border-slate-300">
                            3-chi 10 kunlik
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 text-xs">
                        {clientResults.map((cr) => {
                          const paymentMethodsEntries = Object.entries(
                            cr.byPaymentMethod || {}
                          ).filter(([, amt]) => amt > 0);

                          return (
                            <tr
                              key={cr.clientId}
                              className="hover:bg-slate-50/90 transition-colors align-top"
                            >
                              <td className="py-2.5 px-3">
                                <div className="font-bold text-slate-800">{cr.clientName}</div>
                                <div className="text-[11px] text-slate-500 flex items-center gap-1.5 flex-wrap mt-0.5">
                                  {cr.clientCode && <span>Kod: {cr.clientCode}</span>}
                                  {cr.clientPhone && <span>• {cr.clientPhone}</span>}
                                </div>
                              </td>

                              {/* 30 kunlik reja */}
                              <td className="py-2.5 px-3 bg-slate-100/75 border-l border-slate-200">
                                <div className="flex items-center justify-between gap-2">
                                  <div>
                                    <div className="font-extrabold text-slate-900">
                                      Reja: {formatNum(cr.targetQuantity ?? 0)} dona
                                    </div>
                                    <div className="text-[10px] font-bold text-slate-600">
                                      {formatNum(cr.targetAmount)} USD
                                    </div>
                                    <div className="text-[11px] font-bold text-emerald-700 mt-0.5">
                                      Berildi: {formatNum(cr.deliveredQuantity ?? 0)} dona (
                                      {formatNum(cr.deliveredAmount)} $)
                                    </div>
                                  </div>
                                  <span
                                    className={`inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full font-black text-xs ${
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

                              {/* 1-chi 10 kunlik */}
                              {renderDecadeBreakdownCell(
                                cr.decade1,
                                'bg-indigo-50/25',
                                'bg-indigo-100 text-indigo-800'
                              )}

                              {/* 2-chi 10 kunlik */}
                              {renderDecadeBreakdownCell(
                                cr.decade2,
                                'bg-blue-50/25',
                                'bg-blue-100 text-blue-800'
                              )}

                              {/* 3-chi 10 kunlik */}
                              {renderDecadeBreakdownCell(
                                cr.decade3,
                                'bg-teal-50/25',
                                'bg-teal-100 text-teal-800'
                              )}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </StickyTableWrapper>
                </div>
              )}
            </div>
          )}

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
    </div>
  );
};
