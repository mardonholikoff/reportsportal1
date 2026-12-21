import React, { useState, useMemo, useEffect } from 'react';
import { Client, DailyPlanItem, MonthlyPlan } from '../types';
import { storageService } from '../services/storage';
import { formatMoney, formatDate, getAgentDisplayName } from '../utils/format';
import { StickyTableWrapper } from './StickyTableWrapper';
import { exportMonthlyDebtPlanToExcel } from '../utils/exportMonthlyPlanExcel';
import { requestExportVariant } from '../utils/exportVariantPrompt';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { OFFLINE_READ_ONLY_MESSAGE, guardOfflineMutation } from '../utils/offlineGuard';
import {
  Target,
  Calendar,
  TrendingUp,
  CheckCircle2,
  Clock,
  Edit3,
  Plus,
  Eye,
  EyeOff,
  ChevronDown,
  ChevronUp,
  History,
  User,
  Layers,
  Users,
  FileSpreadsheet,
  Trash2,
  Banknote,
  Search,
  Maximize2,
  Minimize2,
} from 'lucide-react';

interface Props {
  plan: MonthlyPlan | null;
  userRole: 'admin' | 'agent';
  currentUsername: string;
  onOpenCreatePlan?: () => void;
  onDeletePlan?: () => void;
  clients?: Client[];
  dailyPlans?: DailyPlanItem[];
  precomputedProgress?: ReturnType<typeof storageService.calculateMonthlyPlanProgress> | null;
}

export const MonthlyPlanProgressCard: React.FC<Props> = ({
  plan,
  userRole,
  onOpenCreatePlan,
  onDeletePlan,
  clients,
  dailyPlans,
  precomputedProgress,
}) => {
  const isOnline = useOnlineStatus();
  // 1 oylik qarz undirish rejasining foizi va tafsilotlari faqat ko'z ("Ochish") bosilsa ko'rinadi
  const [isDetailsOpen, setIsDetailsOpen] = useState<boolean>(false);
  const [isTableFullscreen, setIsTableFullscreen] = useState<boolean>(false);
  const [isExportingExcel, setIsExportingExcel] = useState<boolean>(false);
  const [paidDecadeFilter, setPaidDecadeFilter] = useState<'all' | 1 | 2 | 3>('all');
  const [paidSearch, setPaidSearch] = useState<string>('');

  useEffect(() => {
    if (!isTableFullscreen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsTableFullscreen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isTableFullscreen]);

  const progress = useMemo(() => {
    if (!plan) return null;
    if (precomputedProgress) return precomputedProgress;
    return storageService.calculateMonthlyPlanProgress(plan);
  }, [plan, clients, dailyPlans, precomputedProgress]);

  const filteredPaidClients = useMemo(() => {
    if (!progress) return [];
    const list = progress.paidClientsInPeriod || [];
    const q = paidSearch.trim().toLowerCase();
    return list
      .map((item) => {
        const amount =
          paidDecadeFilter === 'all'
            ? item.totalPaid
            : paidDecadeFilter === 1
              ? item.decade1Paid
              : paidDecadeFilter === 2
                ? item.decade2Paid
                : item.decade3Paid;
        const count =
          paidDecadeFilter === 'all'
            ? item.paymentsCount
            : paidDecadeFilter === 1
              ? item.decade1Count
              : paidDecadeFilter === 2
                ? item.decade2Count
                : item.decade3Count;
        const matchingPayments =
          paidDecadeFilter === 'all'
            ? item.payments
            : item.payments.filter((p) => p.decadeIdx === paidDecadeFilter - 1);
        const lastDate =
          matchingPayments.length > 0
            ? matchingPayments.reduce(
                (max, p) => (p.dateYmd > max ? p.dateYmd : max),
                matchingPayments[0].dateYmd
              )
            : item.lastPaymentDate;
        return {
          ...item,
          filteredAmount: amount,
          filteredCount: count,
          filteredPayments: matchingPayments,
          filteredLastDate: lastDate,
        };
      })
      .filter((item) => {
        if (item.filteredAmount <= 0) return false;
        if (!q) return true;
        return (
          item.clientName.toLowerCase().includes(q) ||
          item.clientCode.toLowerCase().includes(q) ||
          item.clientPhone.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.filteredAmount - a.filteredAmount);
  }, [progress, paidDecadeFilter, paidSearch]);

  const paidFilterTotalSum = useMemo(
    () =>
      Math.round(
        filteredPaidClients.reduce((s, c) => s + c.filteredAmount, 0) * 100
      ) / 100,
    [filteredPaidClients]
  );

  const handleExportExcel = async () => {
    if (!plan || !progress) return;
    const variant = await requestExportVariant({ actionLabel: '1 oylik qarz rejasi (Excel)' });
    if (!variant) return;
    setIsExportingExcel(true);
    try {
      const mainStat = progress.targetResults[0] || {
        targetAmount: 0,
        collectedAmount: 0,
        remainingAmount: 0,
        percentage: 0,
      };
      await exportMonthlyDebtPlanToExcel({
        startDate: plan.startDate,
        endDate: plan.endDate,
        totalDays: progress.totalDays,
        agentLabel: getAgentDisplayName(plan.agentUsername),
        notes: plan.notes,
        overallTarget: mainStat.targetAmount,
        overallCollected: mainStat.collectedAmount,
        overallRemaining: mainStat.remainingAmount,
        overallPercentage: progress.overallPercentage,
        decades: progress.decadeResults.map((dec) => ({
          label: dec.label,
          dateRange: `${dec.startDate} — ${dec.endDate}`,
          target: dec.targetAmount,
          collected: dec.collectedAmount,
          remaining: dec.remainingAmount,
          percentage: dec.percentage,
        })),
        clients: progress.clientPlanResults.map((cp) => ({
          clientName: cp.clientName,
          clientCode: cp.clientCode,
          clientPhone: cp.clientPhone,
          currentDebt: cp.currentDebt,
          targetAmount: cp.targetAmount,
          collectedAmount: cp.collectedAmount,
          percentage: cp.percentage,
          decade1: {
            target: cp.decade1.target,
            collected: cp.decade1.collected,
            percentage: cp.decade1.percentage,
          },
          decade2: {
            target: cp.decade2.target,
            collected: cp.decade2.collected,
            percentage: cp.decade2.percentage,
          },
          decade3: {
            target: cp.decade3.target,
            collected: cp.decade3.collected,
            percentage: cp.decade3.percentage,
          },
        })),
      });
    } finally {
      setIsExportingExcel(false);
    }
  };

  if (!plan || !progress) {
    return (
      <div className="bg-white rounded-3xl border border-rose-200 shadow-xs p-4 sm:p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-rose-100 text-rose-700 flex items-center justify-center shrink-0">
            <Target className="w-6 h-6" />
          </div>
          <div>
            <h3 className="text-sm sm:text-base font-bold font-display text-neutral-900">
              1 oylik qarz undirish rejasi
            </h3>
            <p className="text-xs text-neutral-500">
              Hozircha 1 oylik qarz undirish rejasi kiritilmagan (Eng kami 30 kunlik muddat va 3 ta
              10 kunlik reja).
            </p>
          </div>
        </div>

        {onOpenCreatePlan && (
          <button
            type="button"
            disabled={!isOnline}
            title={!isOnline ? OFFLINE_READ_ONLY_MESSAGE : '1 oylik reja tuzish'}
            onClick={() => {
              if (guardOfflineMutation('1 oylik qarz rejasini tuzish')) return;
              onOpenCreatePlan();
            }}
            className="flex items-center gap-2 bg-rose-700 hover:bg-rose-800 text-white px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold shadow-xs transition cursor-pointer min-h-[42px] shrink-0 disabled:opacity-45 disabled:cursor-not-allowed"
          >
            <Plus className="w-4 h-4 stroke-[2.5]" />
            <span>1 oylik reja tuzish</span>
          </button>
        )}
      </div>
    );
  }

  const editLogs = plan.editHistory || [];

  return (
    <div className="bg-white rounded-3xl border border-rose-200/90 shadow-xs overflow-hidden">
      {/* Top Banner */}
      <div className="px-4 sm:px-6 py-4 bg-gradient-to-r from-rose-900 via-rose-800 to-neutral-900 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-white/15 border border-white/20 flex items-center justify-center text-white shrink-0 shadow-xs">
            <Target className="w-6 h-6 text-rose-200" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-base sm:text-lg font-bold font-display tracking-tight text-white">
                1 oylik qarz undirish rejasi ko'rsatkichi
              </h2>
              {progress.isExpired && (
                <span className="inline-flex items-center gap-1 text-[10px] font-bold bg-indigo-500/25 text-indigo-100 border border-indigo-300/35 px-2 py-0.5 rounded-full">
                  <span>Eski / yakunlangan davr</span>
                </span>
              )}
            </div>
            <div className="flex items-center gap-3 text-xs text-rose-100/90 mt-1 flex-wrap font-mono">
              <span className="flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5 text-rose-300" />
                <span>
                  Muddat: <strong>{plan.startDate}</strong> — <strong>{plan.endDate}</strong> (
                  {progress.totalDays} kun)
                </span>
              </span>
              <span>•</span>
              <span className="flex items-center gap-1">
                <Clock className="w-3.5 h-3.5 text-amber-300" />
                <span>
                  {progress.isExpired
                    ? 'Muddati yakunlangan'
                    : `${progress.daysLeft} kun qoldi`}
                </span>
              </span>
              {editLogs.length > 0 && (
                <>
                  <span>•</span>
                  <span className="flex items-center gap-1 text-amber-200">
                    <History className="w-3.5 h-3.5" />
                    <span>{editLogs.length} marta tahrirlangan</span>
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Right Side: Toggle Ochish/Yopish + Overall Percentage Badge (only if open) + Action Button */}
        <div className="flex items-center gap-2.5 self-start sm:self-center flex-wrap">
          {isDetailsOpen && (
            <div className="flex items-center gap-1.5 flex-wrap animate-in fade-in duration-150">
              <div className="px-3 py-1.5 rounded-2xl bg-white/15 border border-white/25 text-right">
                <span className="text-[9px] uppercase tracking-wider text-rose-200 block font-bold">
                  Umumiy {progress.totalDays} kunlik
                </span>
                <span className="text-base sm:text-lg font-extrabold font-mono text-white">
                  {progress.overallPercentage}%
                </span>
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={() => setIsDetailsOpen((prev) => !prev)}
            className={`flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs sm:text-sm font-bold shadow-xs transition cursor-pointer min-h-[42px] border ${
              isDetailsOpen
                ? 'bg-white/15 hover:bg-white/25 text-white border-white/25'
                : 'bg-emerald-500 hover:bg-emerald-600 text-white border-emerald-400'
            }`}
            title={
              isDetailsOpen
                ? "1 oylik reja foizi va tushgan pul ma'lumotlarini yashirish"
                : "1 oylik reja necha foiz bo'lgani va qancha pul tushganini ochib ko'rish"
            }
          >
            {isDetailsOpen ? (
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

          <button
            type="button"
            onClick={handleExportExcel}
            disabled={isExportingExcel}
            className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-500 text-white px-3.5 py-2.5 rounded-xl text-xs sm:text-sm font-bold shadow-xs transition cursor-pointer min-h-[42px] disabled:opacity-60"
            title="1 oylik qarz rejasini Excel (.xlsx) formatida yuklab olish"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>{isExportingExcel ? 'Yuklanmoqda...' : 'Excel (.xlsx)'}</span>
          </button>

          {onOpenCreatePlan && (
            <button
              type="button"
              disabled={!isOnline}
              title={!isOnline ? OFFLINE_READ_ONLY_MESSAGE : 'Mavjud rejani tahrirlash'}
              onClick={() => {
                if (guardOfflineMutation('1 oylik qarz rejasini tahrirlash')) return;
                onOpenCreatePlan();
              }}
              className="flex items-center gap-1.5 bg-white text-rose-900 hover:bg-rose-50 px-3.5 py-2.5 rounded-xl text-xs sm:text-sm font-bold shadow-xs transition cursor-pointer min-h-[42px] disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <Edit3 className="w-4 h-4 text-rose-700" />
              <span>Mavjud rejani tahrirlash</span>
            </button>
          )}

          {userRole === 'admin' && onDeletePlan && (
            <button
              type="button"
              disabled={!isOnline}
              onClick={() => {
                if (guardOfflineMutation("1 oylik qarz rejasini o'chirish")) return;
                onDeletePlan();
              }}
              className="flex items-center gap-1.5 bg-rose-600 hover:bg-rose-500 text-white border border-rose-300/40 px-3.5 py-2.5 rounded-xl text-xs sm:text-sm font-bold shadow-xs transition cursor-pointer min-h-[42px] disabled:opacity-45 disabled:cursor-not-allowed"
              title={
                !isOnline
                  ? OFFLINE_READ_ONLY_MESSAGE
                  : "1 oylik qarz undirish rejasini bazadan butunlay o'chirib yuborish"
              }
            >
              <Trash2 className="w-4 h-4" />
              <span>O&apos;chirish</span>
            </button>
          )}
        </div>
      </div>

      {/* Progress Breakdown Body — Faqat "Ochish" bosilganda (isDetailsOpen === true) ko'rinadi */}
      {isDetailsOpen && (
        <div className="p-4 sm:p-5 bg-gradient-to-b from-rose-50/30 to-white space-y-4 animate-in fade-in duration-150">
          {/* 1. UMUMIY 30 KUNLIK REJA KO'RSATKICHI */}
          {progress.targetResults.map((t, index) => {
            const barWidth = Math.min(100, Math.max(0, t.percentage));
            const isCompleted = t.percentage >= 100;

            return (
              <div
                key={`${t.currency}_${index}`}
                className={`p-4 rounded-2xl border transition ${
                  isCompleted
                    ? 'bg-emerald-50/60 border-emerald-200'
                    : 'bg-white border-rose-100 shadow-2xs'
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-2 flex-wrap">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="px-2.5 py-1 rounded-lg bg-rose-100 text-rose-900 font-mono font-bold text-xs border border-rose-200">
                      1-FOIZ: UMUMIY {progress.totalDays} KUNLIK REJA
                    </span>
                    <span className="text-xs font-semibold text-neutral-700">
                      Umumiy maqsad:{' '}
                      <strong className="text-neutral-900 font-mono">
                        {formatMoney(t.targetAmount)}
                      </strong>
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    {isCompleted ? (
                      <span className="inline-flex items-center gap-1 text-xs font-extrabold text-emerald-700 bg-emerald-100 px-2.5 py-0.5 rounded-full border border-emerald-300 font-mono">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>{t.percentage}% Bajarildi!</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-sm font-extrabold text-rose-800 bg-rose-50 px-2.5 py-0.5 rounded-full border border-rose-200 font-mono">
                        <TrendingUp className="w-3.5 h-3.5 text-rose-600" />
                        <span>Umumiy: {t.percentage}%</span>
                      </span>
                    )}
                  </div>
                </div>

                {/* Progress Bar */}
                <div className="w-full h-3 bg-neutral-100 rounded-full overflow-hidden border border-neutral-200/80 my-2.5">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ${
                      isCompleted
                        ? 'bg-gradient-to-r from-emerald-500 to-emerald-600'
                        : 'bg-gradient-to-r from-rose-600 to-amber-500'
                    }`}
                    style={{ width: `${barWidth}%` }}
                  />
                </div>
              </div>
            );
          })}

          {/* 2. 10 KUNLIKLAR BO'YICHA 3 TA ALOHIDA FOIZ KO'RSATKICHLARI */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between flex-wrap gap-2 px-1">
              <div className="flex items-center gap-2">
                <Layers className="w-4 h-4 text-indigo-700" />
                <h3 className="text-xs sm:text-sm font-bold text-neutral-900 uppercase tracking-wide">
                  10 kunlik davrlar bo'yicha bajarilish foizlari (1-chi, 2-chi va 3-chi 10 kunlik)
                </h3>
              </div>
              <span className="text-[11px] text-neutral-500">
                Har bir 10 kunlikda yopilgan qarzga qarab o'z foizi ko'tarilib boradi
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {progress.decadeResults.map((dec) => {
                const decBarWidth = Math.min(100, Math.max(0, dec.percentage));
                const decCompleted = dec.percentage >= 100;

                return (
                  <div
                    key={dec.decadeNumber}
                    className={`p-3.5 rounded-2xl border transition flex flex-col justify-between ${
                      decCompleted
                        ? 'bg-emerald-50/60 border-emerald-200'
                        : dec.isCurrent
                          ? 'bg-indigo-50/40 border-indigo-300 ring-1 ring-indigo-200 shadow-2xs'
                          : 'bg-white border-neutral-200 shadow-2xs'
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <div className="flex items-center gap-1.5">
                          <span className="px-2 py-0.5 rounded-md bg-indigo-100 text-indigo-900 font-mono font-extrabold text-[11px] border border-indigo-200">
                            {dec.label}
                          </span>
                          {dec.isCurrent && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-bold text-[10px] border border-amber-300">
                              Joriy davr
                            </span>
                          )}
                        </div>

                        <span
                          className={`inline-flex items-center gap-1 text-xs font-extrabold px-2 py-0.5 rounded-full border font-mono ${
                            decCompleted
                              ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                              : 'bg-indigo-50 text-indigo-900 border-indigo-200'
                          }`}
                        >
                          {decCompleted ? (
                            <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                          ) : (
                            <TrendingUp className="w-3 h-3 text-indigo-600" />
                          )}
                          <span>{dec.percentage}%</span>
                        </span>
                      </div>

                      <p className="text-[11px] font-mono text-neutral-500 mb-2">
                        Muddat: <strong>{dec.startDate}</strong> — <strong>{dec.endDate}</strong>
                      </p>

                      {/* Decade Progress Bar */}
                      <div className="w-full h-2.5 bg-neutral-100 rounded-full overflow-hidden border border-neutral-200/80 my-2">
                        <div
                          className={`h-full rounded-full transition-all duration-500 ${
                            decCompleted
                              ? 'bg-gradient-to-r from-emerald-500 to-emerald-600'
                              : 'bg-gradient-to-r from-indigo-600 to-sky-500'
                          }`}
                          style={{ width: `${decBarWidth}%` }}
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-1.5 pt-2 border-t border-neutral-100 text-[11px]">
                      <div>
                        <span className="text-neutral-500 block text-[9px] uppercase font-bold">
                          Reja:
                        </span>
                        <span className="font-mono font-bold text-neutral-900">
                          {formatMoney(dec.targetAmount)}
                        </span>
                      </div>
                      <div>
                        <span className="text-neutral-500 block text-[9px] uppercase font-bold">
                          Tushgan:
                        </span>
                        <span className="font-mono font-bold text-emerald-700">
                          {formatMoney(dec.collectedAmount)}
                        </span>
                      </div>
                      <div>
                        <span className="text-neutral-500 block text-[9px] uppercase font-bold">
                          Qoldiq:
                        </span>
                        <span className="font-mono font-bold text-rose-700">
                          {formatMoney(dec.remainingAmount)}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 3. MIJOZLAR KESIMIDA UMUMIY VA 10 KUNLIKLAR UNDIRUV REJASI VA BAJARILISHI */}
          <div className="p-4 rounded-2xl bg-emerald-50/40 border border-emerald-200/90 space-y-3">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-2 flex-wrap">
                <Users className="w-4 h-4 text-emerald-700" />
                <h3 className="text-xs sm:text-sm font-bold text-neutral-900 uppercase tracking-wide">
                  Mijozlar kesimida 1 oylik va 10 kunliklar undiruv rejasi va 4 ta foiz ko'rsatkichi ({progress.clientPlanResults.length} ta tanlangan mijoz)
                </h3>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                {progress.clientPlanResults.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setIsTableFullscreen(true)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white hover:bg-emerald-50 text-emerald-800 border border-emerald-300 text-[11px] font-bold shadow-2xs cursor-pointer transition"
                    title="Jadvalni katta oynada ochish"
                  >
                    <Maximize2 className="w-3.5 h-3.5" />
                    <span>Kengaytirish</span>
                  </button>
                )}
                {onOpenCreatePlan && (
                  <button
                    type="button"
                    onClick={onOpenCreatePlan}
                    className="px-2.5 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-bold cursor-pointer transition"
                  >
                    Mijozlar rejasini tahrirlash / qo'shish
                  </button>
                )}
              </div>
            </div>

            {progress.clientPlanResults.length === 0 ? (
              <div className="p-3.5 rounded-xl bg-white border border-emerald-200/80 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 text-xs text-neutral-600">
                <span>
                  Hozircha ushbu 1 oylik rejada mijozlar kesimida alohida undiruv summalari belgilanmagan. «Mavjud rejani tahrirlash» tugmasi orqali mijozlarni bittada tanlab kiritishingiz mumkin.
                </span>
              </div>
            ) : (
              <div className="bg-white rounded-xl border border-neutral-200 overflow-hidden shadow-2xs">
                <StickyTableWrapper maxHeightClassName="max-h-96">
                  <table className="w-full text-left border-collapse min-w-[900px]">
                    <thead className="bg-neutral-100 text-neutral-700 text-[11px] font-bold uppercase sticky top-0 z-20 border-b border-neutral-200">
                      <tr>
                        <th className="py-2.5 px-3 w-10">#</th>
                        <th className="py-2.5 px-3">Tanlangan mijoz</th>
                        <th className="py-2.5 px-3 text-right">Hozirgi qarzi</th>
                        <th className="py-2.5 px-3 text-right bg-rose-50/80">
                          1) Umumiy reja va Foiz (%)
                        </th>
                        <th className="py-2.5 px-3 text-right bg-indigo-50/70">
                          2) 1-chi 10 kunlik va Foiz (%)
                        </th>
                        <th className="py-2.5 px-3 text-right bg-indigo-50/70">
                          3) 2-chi 10 kunlik va Foiz (%)
                        </th>
                        <th className="py-2.5 px-3 text-right bg-indigo-50/70">
                          4) 3-chi 10 kunlik va Foiz (%)
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-100 text-xs">
                      {progress.clientPlanResults.map((cp, idx) => (
                        <tr key={cp.clientId} className="hover:bg-neutral-50/80 transition">
                          <td className="py-2.5 px-3 font-mono font-bold text-neutral-500">
                            {idx + 1}
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="font-bold text-neutral-900">{cp.clientName}</div>
                            <div className="text-[10px] text-neutral-500 font-mono">
                              {cp.clientCode ? `${cp.clientCode} • ` : ''}
                              {cp.clientPhone || ''}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-bold text-rose-800">
                            {formatMoney(cp.currentDebt)}
                          </td>
                          {/* 1) Umumiy reja foizi */}
                          <td className="py-2.5 px-3 text-right bg-rose-50/30 font-mono">
                            <div className="flex items-center justify-end gap-1.5">
                              <span className="font-bold text-neutral-900">
                                Reja: {formatMoney(cp.targetAmount)}
                              </span>
                              <span
                                className={`px-1.5 py-0.5 rounded font-extrabold text-[11px] ${
                                  cp.percentage >= 100
                                    ? 'bg-emerald-600 text-white'
                                    : 'bg-rose-800 text-white'
                                }`}
                              >
                                {cp.percentage}%
                              </span>
                            </div>
                            <div className="text-[10px] text-emerald-700 font-semibold mt-0.5">
                              Tushgan: {formatMoney(cp.collectedAmount)}
                            </div>
                            <div className="w-full h-1.5 bg-rose-100 rounded-full overflow-hidden mt-1">
                              <div
                                className={`h-full rounded-full ${
                                  cp.percentage >= 100 ? 'bg-emerald-600' : 'bg-rose-700'
                                }`}
                                style={{ width: `${Math.min(100, cp.percentage)}%` }}
                              />
                            </div>
                          </td>
                          {/* 2) 1-chi 10 kunlik foizi */}
                          <td className="py-2.5 px-3 text-right bg-indigo-50/20 font-mono">
                            <div className="flex items-center justify-end gap-1.5">
                              <span className="font-bold text-indigo-950">
                                Reja: {formatMoney(cp.decade1.target)}
                              </span>
                              <span
                                className={`px-1.5 py-0.5 rounded font-extrabold text-[11px] ${
                                  cp.decade1.percentage >= 100
                                    ? 'bg-emerald-600 text-white'
                                    : 'bg-indigo-700 text-white'
                                }`}
                              >
                                {cp.decade1.percentage}%
                              </span>
                            </div>
                            <div className="text-[10px] text-emerald-700 font-semibold mt-0.5">
                              Tushgan: {formatMoney(cp.decade1.collected)}
                            </div>
                            <div className="w-full h-1.5 bg-indigo-100 rounded-full overflow-hidden mt-1">
                              <div
                                className={`h-full rounded-full ${
                                  cp.decade1.percentage >= 100 ? 'bg-emerald-600' : 'bg-indigo-600'
                                }`}
                                style={{ width: `${Math.min(100, cp.decade1.percentage)}%` }}
                              />
                            </div>
                          </td>
                          {/* 3) 2-chi 10 kunlik foizi */}
                          <td className="py-2.5 px-3 text-right bg-indigo-50/20 font-mono">
                            <div className="flex items-center justify-end gap-1.5">
                              <span className="font-bold text-indigo-950">
                                Reja: {formatMoney(cp.decade2.target)}
                              </span>
                              <span
                                className={`px-1.5 py-0.5 rounded font-extrabold text-[11px] ${
                                  cp.decade2.percentage >= 100
                                    ? 'bg-emerald-600 text-white'
                                    : 'bg-indigo-700 text-white'
                                }`}
                              >
                                {cp.decade2.percentage}%
                              </span>
                            </div>
                            <div className="text-[10px] text-emerald-700 font-semibold mt-0.5">
                              Tushgan: {formatMoney(cp.decade2.collected)}
                            </div>
                            <div className="w-full h-1.5 bg-indigo-100 rounded-full overflow-hidden mt-1">
                              <div
                                className={`h-full rounded-full ${
                                  cp.decade2.percentage >= 100 ? 'bg-emerald-600' : 'bg-indigo-600'
                                }`}
                                style={{ width: `${Math.min(100, cp.decade2.percentage)}%` }}
                              />
                            </div>
                          </td>
                          {/* 4) 3-chi 10 kunlik foizi */}
                          <td className="py-2.5 px-3 text-right bg-indigo-50/20 font-mono">
                            <div className="flex items-center justify-end gap-1.5">
                              <span className="font-bold text-indigo-950">
                                Reja: {formatMoney(cp.decade3.target)}
                              </span>
                              <span
                                className={`px-1.5 py-0.5 rounded font-extrabold text-[11px] ${
                                  cp.decade3.percentage >= 100
                                    ? 'bg-emerald-600 text-white'
                                    : 'bg-indigo-700 text-white'
                                }`}
                              >
                                {cp.decade3.percentage}%
                              </span>
                            </div>
                            <div className="text-[10px] text-emerald-700 font-semibold mt-0.5">
                              Tushgan: {formatMoney(cp.decade3.collected)}
                            </div>
                            <div className="w-full h-1.5 bg-indigo-100 rounded-full overflow-hidden mt-1">
                              <div
                                className={`h-full rounded-full ${
                                  cp.decade3.percentage >= 100 ? 'bg-emerald-600' : 'bg-indigo-600'
                                }`}
                                style={{ width: `${Math.min(100, cp.decade3.percentage)}%` }}
                              />
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </StickyTableWrapper>
              </div>
            )}
          </div>

          {/* 3.5 SHU DAVR MOBAYNIDA PUL TO'LAGAN MIJOZLAR (1, 2, 3-chi 10 kunlik filtri bilan) */}
          <div className="p-4 rounded-2xl bg-sky-50/45 border border-sky-200/90 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="flex items-center gap-2 flex-wrap">
                <Banknote className="w-4 h-4 text-sky-700" />
                <h3 className="text-xs sm:text-sm font-bold text-neutral-900 uppercase tracking-wide">
                  Shu davr mobaynida pul to&apos;lagan mijozlar ({filteredPaidClients.length} ta)
                </h3>
                <span className="px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-mono font-extrabold">
                  Jami: {formatMoney(paidFilterTotalSum)}
                </span>
              </div>

              <div className="relative w-full sm:w-56">
                <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={paidSearch}
                  onChange={(e) => setPaidSearch(e.target.value)}
                  placeholder="Mijoz nomi / kodi..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-neutral-200 bg-white text-xs text-neutral-800 focus:outline-none focus:border-sky-500"
                />
              </div>
            </div>

            {/* 1-chi, 2-chi, 3-chi 10 kunlik filtrlari */}
            <div className="flex items-center gap-2 flex-wrap">
              {(() => {
                const allList = progress.paidClientsInPeriod || [];
                const d1Count = allList.filter((c) => c.decade1Paid > 0).length;
                const d2Count = allList.filter((c) => c.decade2Paid > 0).length;
                const d3Count = allList.filter((c) => c.decade3Paid > 0).length;
                const dec1 = progress.decadeResults[0];
                const dec2 = progress.decadeResults[1];
                const dec3 = progress.decadeResults[2];

                const filterTabs: Array<{
                  key: 'all' | 1 | 2 | 3;
                  title: string;
                  subtitle: string;
                  count: number;
                }> = [
                  {
                    key: 'all',
                    title: 'Barchasi',
                    subtitle: `${plan.startDate} — ${plan.endDate}`,
                    count: allList.length,
                  },
                  {
                    key: 1,
                    title: '1-chi 10 kunlik',
                    subtitle: dec1 ? `${dec1.startDate} — ${dec1.endDate}` : '',
                    count: d1Count,
                  },
                  {
                    key: 2,
                    title: '2-chi 10 kunlik',
                    subtitle: dec2 ? `${dec2.startDate} — ${dec2.endDate}` : '',
                    count: d2Count,
                  },
                  {
                    key: 3,
                    title: '3-chi 10 kunlik',
                    subtitle: dec3 ? `${dec3.startDate} — ${dec3.endDate}` : '',
                    count: d3Count,
                  },
                ];

                return filterTabs.map((tab) => {
                  const active = paidDecadeFilter === tab.key;
                  return (
                    <button
                      key={String(tab.key)}
                      type="button"
                      onClick={() => setPaidDecadeFilter(tab.key)}
                      className={`px-3 py-1.5 rounded-xl border text-left transition cursor-pointer ${
                        active
                          ? 'bg-sky-700 text-white border-sky-700 shadow-xs'
                          : 'bg-white text-neutral-700 border-neutral-200 hover:border-sky-300 hover:bg-sky-50/70'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 text-xs font-bold">
                        <span>{tab.title}</span>
                        <span
                          className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono font-extrabold ${
                            active
                              ? 'bg-white/20 text-white'
                              : 'bg-sky-100 text-sky-800'
                          }`}
                        >
                          {tab.count}
                        </span>
                      </div>
                      {tab.subtitle && (
                        <div
                          className={`text-[10px] font-mono mt-0.5 ${
                            active ? 'text-sky-100' : 'text-neutral-500'
                          }`}
                        >
                          {tab.subtitle}
                        </div>
                      )}
                    </button>
                  );
                });
              })()}
            </div>

            {filteredPaidClients.length === 0 ? (
              <div className="p-4 rounded-xl bg-white border border-dashed border-sky-200 text-center text-xs text-neutral-500">
                Tanlangan davrda qarz to&apos;lovi qilgan mijozlar topilmadi.
              </div>
            ) : (
              <div className="bg-white rounded-xl border border-neutral-200 overflow-hidden shadow-2xs">
                <StickyTableWrapper maxHeightClassName="max-h-80">
                  <table className="w-full text-left border-collapse min-w-[680px]">
                    <thead className="bg-neutral-100 text-neutral-700 text-[11px] font-bold uppercase sticky top-0 z-20 border-b border-neutral-200">
                      <tr>
                        <th className="py-2.5 px-3 w-10">#</th>
                        <th className="py-2.5 px-3">Mijoz</th>
                        <th className="py-2.5 px-3 text-right">To&apos;langan summa</th>
                        <th className="py-2.5 px-3">To&apos;lovlar tafsiloti</th>
                        <th className="py-2.5 px-3 text-center">Holati</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-100 text-xs">
                      {filteredPaidClients.map((pc, idx) => (
                        <tr key={pc.clientId} className="hover:bg-sky-50/40 transition">
                          <td className="py-2.5 px-3 font-mono font-bold text-neutral-500">
                            {idx + 1}
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="font-bold text-neutral-900">{pc.clientName}</div>
                            <div className="text-[10px] text-neutral-500 font-mono">
                              {pc.clientCode ? `${pc.clientCode} • ` : ''}
                              {pc.clientPhone || ''}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono">
                            <div className="font-extrabold text-emerald-700 text-sm">
                              {formatMoney(pc.filteredAmount)}
                            </div>
                            <div className="text-[10px] text-neutral-500">
                              {pc.filteredCount} ta to&apos;lov
                            </div>
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="flex flex-wrap gap-1">
                              {pc.filteredPayments.slice(0, 4).map((p, pIdx) => (
                                <span
                                  key={`${p.dateYmd}_${pIdx}`}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-neutral-100 border border-neutral-200 text-[10px] font-mono text-neutral-700"
                                >
                                  <span>{p.dateYmd}</span>
                                  <span className="font-bold text-emerald-700">
                                    {formatMoney(p.amount)}
                                  </span>
                                  <span className="text-neutral-500">({p.methodLabel})</span>
                                </span>
                              ))}
                              {pc.filteredPayments.length > 4 && (
                                <span className="text-[10px] text-neutral-500 font-semibold px-1 py-0.5">
                                  +{pc.filteredPayments.length - 4} ta
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-center">
                            {pc.inPlan ? (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200 text-[10px] font-bold">
                                Rejada ({formatMoney(pc.planTarget)})
                              </span>
                            ) : (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-200 text-[10px] font-bold">
                                Rejadan tashqari
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot className="bg-sky-50 border-t-2 border-sky-200 text-xs font-extrabold">
                      <tr>
                        <td colSpan={2} className="py-2.5 px-3 text-sky-950">
                          JAMI ({filteredPaidClients.length} ta mijoz)
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-emerald-800 text-sm">
                          {formatMoney(paidFilterTotalSum)}
                        </td>
                        <td colSpan={2} />
                      </tr>
                    </tfoot>
                  </table>
                </StickyTableWrapper>
              </div>
            )}
          </div>

          {plan.notes && (
            <div className="text-xs text-neutral-600 italic px-1">
              Reja eslatmasi: "{plan.notes}"
            </div>
          )}

          {/* 4. TAHRIRLAR XRONOLOGIYASI (Kim tahrir qilgani, qachon va izohi) */}
          <div className="p-4 rounded-2xl bg-neutral-50 border border-neutral-200/90 space-y-2.5">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-2">
                <History className="w-4 h-4 text-rose-700" />
                <h3 className="text-xs sm:text-sm font-bold text-neutral-900 uppercase tracking-wide">
                  Reja tahrirlari xronologiyasi ({editLogs.length} ta)
                </h3>
              </div>
              <span className="text-[11px] text-neutral-500">
                Kim tahrir qilgani, sanasi va majburiy izohi
              </span>
            </div>

            {editLogs.length === 0 ? (
              <p className="text-xs text-neutral-500 italic py-1">
                Ushbu reja yaratilganidan beri hali tahrirlanmagan (Dastlabki yaratuvchi:{' '}
                {getAgentDisplayName(plan.createdBy)}, {formatDate(plan.createdAt)}).
              </p>
            ) : (
              <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                {editLogs.map((log, idx) => (
                  <div
                    key={log.id || idx}
                    className="p-3 rounded-xl bg-white border border-neutral-200 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-100 text-rose-900 font-bold text-[11px]">
                          <User className="w-3 h-3" />
                          {getAgentDisplayName(log.editedBy)}
                        </span>
                        <span className="inline-flex items-center gap-1 font-mono text-[11px] text-neutral-500">
                          <Clock className="w-3 h-3 text-neutral-400" />
                          {formatDate(log.editedAt)}
                        </span>
                      </div>
                      <p className="text-neutral-900 font-semibold">
                        Tahrir izohi: <span className="text-rose-900">"{log.reason}"</span>
                      </p>
                      {log.changesSummary && (
                        <p className="text-[11px] font-mono text-neutral-500">
                          O'zgarishlar: {log.changesSummary}
                        </p>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Kengaytirilgan (Katta) Jadval Oynasi */}
      {isTableFullscreen && progress.clientPlanResults.length > 0 && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center p-2 sm:p-4 bg-black/65 backdrop-blur-xs animate-in fade-in duration-150"
          onClick={() => setIsTableFullscreen(false)}
        >
          <div
            className="w-[98vw] max-w-[98vw] h-[94vh] max-h-[94vh] bg-white rounded-2xl sm:rounded-3xl shadow-2xl border border-rose-200 flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 sm:px-6 py-3.5 bg-gradient-to-r from-rose-900 via-rose-800 to-neutral-900 text-white flex items-center justify-between gap-3 shrink-0 flex-wrap">
              <div className="flex items-center gap-2.5 min-w-0">
                <Users className="w-5 h-5 text-rose-200 shrink-0" />
                <div className="min-w-0">
                  <h3 className="text-sm sm:text-base font-bold truncate">
                    Mijozlar kesimida 1 oylik qarz undiruv rejasi ({progress.clientPlanResults.length} ta tanlangan mijoz)
                  </h3>
                  <p className="text-[11px] text-rose-100/90 font-mono">
                    {plan.startDate} — {plan.endDate} • Umumiy bajarilish: {progress.overallPercentage}%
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
                {onOpenCreatePlan && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsTableFullscreen(false);
                      onOpenCreatePlan();
                    }}
                    className="px-3 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-bold border border-white/25 transition cursor-pointer"
                  >
                    Rejani tahrirlash
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setIsTableFullscreen(false)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white text-rose-900 hover:bg-rose-50 text-xs font-bold shadow-xs transition cursor-pointer"
                >
                  <Minimize2 className="w-4 h-4" />
                  <span>Kichraytirish</span>
                </button>
              </div>
            </div>

            <div className="p-3 sm:p-4 flex-1 min-h-0 flex flex-col bg-neutral-50/50">
              <div className="bg-white rounded-xl border border-neutral-200 overflow-hidden shadow-2xs flex-1 min-h-0 flex flex-col">
                <StickyTableWrapper maxHeightClassName="max-h-[calc(94vh-135px)]">
                  <table className="w-full text-left border-collapse min-w-[900px]">
                    <thead className="bg-neutral-100 text-neutral-700 text-[11px] font-bold uppercase sticky top-0 z-20 border-b border-neutral-200">
                      <tr>
                        <th className="py-2.5 px-3 w-10">#</th>
                        <th className="py-2.5 px-3">Tanlangan mijoz</th>
                        <th className="py-2.5 px-3 text-right">Hozirgi qarzi</th>
                        <th className="py-2.5 px-3 text-right bg-rose-50/80">
                          1) Umumiy reja va Foiz (%)
                        </th>
                        <th className="py-2.5 px-3 text-right bg-indigo-50/70">
                          2) 1-chi 10 kunlik va Foiz (%)
                        </th>
                        <th className="py-2.5 px-3 text-right bg-indigo-50/70">
                          3) 2-chi 10 kunlik va Foiz (%)
                        </th>
                        <th className="py-2.5 px-3 text-right bg-indigo-50/70">
                          4) 3-chi 10 kunlik va Foiz (%)
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-100 text-xs">
                      {progress.clientPlanResults.map((cp, idx) => (
                        <tr key={cp.clientId} className="hover:bg-neutral-50/80 transition">
                          <td className="py-2.5 px-3 font-mono font-bold text-neutral-500">
                            {idx + 1}
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="font-bold text-neutral-900">{cp.clientName}</div>
                            <div className="text-[10px] text-neutral-500 font-mono">
                              {cp.clientCode ? `${cp.clientCode} • ` : ''}
                              {cp.clientPhone || ''}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-bold text-rose-800">
                            {formatMoney(cp.currentDebt)}
                          </td>
                          <td className="py-2.5 px-3 text-right bg-rose-50/30 font-mono">
                            <div className="flex items-center justify-end gap-1.5">
                              <span className="font-bold text-neutral-900">
                                Reja: {formatMoney(cp.targetAmount)}
                              </span>
                              <span
                                className={`px-1.5 py-0.5 rounded font-extrabold text-[11px] ${
                                  cp.percentage >= 100
                                    ? 'bg-emerald-600 text-white'
                                    : 'bg-rose-800 text-white'
                                }`}
                              >
                                {cp.percentage}%
                              </span>
                            </div>
                            <div className="text-[10px] text-emerald-700 font-semibold mt-0.5">
                              Tushgan: {formatMoney(cp.collectedAmount)}
                            </div>
                            <div className="w-full h-1.5 bg-rose-100 rounded-full overflow-hidden mt-1">
                              <div
                                className={`h-full rounded-full ${
                                  cp.percentage >= 100 ? 'bg-emerald-600' : 'bg-rose-700'
                                }`}
                                style={{ width: `${Math.min(100, cp.percentage)}%` }}
                              />
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-right bg-indigo-50/20 font-mono">
                            <div className="flex items-center justify-end gap-1.5">
                              <span className="font-bold text-indigo-950">
                                Reja: {formatMoney(cp.decade1.target)}
                              </span>
                              <span
                                className={`px-1.5 py-0.5 rounded font-extrabold text-[11px] ${
                                  cp.decade1.percentage >= 100
                                    ? 'bg-emerald-600 text-white'
                                    : 'bg-indigo-700 text-white'
                                }`}
                              >
                                {cp.decade1.percentage}%
                              </span>
                            </div>
                            <div className="text-[10px] text-emerald-700 font-semibold mt-0.5">
                              Tushgan: {formatMoney(cp.decade1.collected)}
                            </div>
                            <div className="w-full h-1.5 bg-indigo-100 rounded-full overflow-hidden mt-1">
                              <div
                                className={`h-full rounded-full ${
                                  cp.decade1.percentage >= 100 ? 'bg-emerald-600' : 'bg-indigo-600'
                                }`}
                                style={{ width: `${Math.min(100, cp.decade1.percentage)}%` }}
                              />
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-right bg-indigo-50/20 font-mono">
                            <div className="flex items-center justify-end gap-1.5">
                              <span className="font-bold text-indigo-950">
                                Reja: {formatMoney(cp.decade2.target)}
                              </span>
                              <span
                                className={`px-1.5 py-0.5 rounded font-extrabold text-[11px] ${
                                  cp.decade2.percentage >= 100
                                    ? 'bg-emerald-600 text-white'
                                    : 'bg-indigo-700 text-white'
                                }`}
                              >
                                {cp.decade2.percentage}%
                              </span>
                            </div>
                            <div className="text-[10px] text-emerald-700 font-semibold mt-0.5">
                              Tushgan: {formatMoney(cp.decade2.collected)}
                            </div>
                            <div className="w-full h-1.5 bg-indigo-100 rounded-full overflow-hidden mt-1">
                              <div
                                className={`h-full rounded-full ${
                                  cp.decade2.percentage >= 100 ? 'bg-emerald-600' : 'bg-indigo-600'
                                }`}
                                style={{ width: `${Math.min(100, cp.decade2.percentage)}%` }}
                              />
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-right bg-indigo-50/20 font-mono">
                            <div className="flex items-center justify-end gap-1.5">
                              <span className="font-bold text-indigo-950">
                                Reja: {formatMoney(cp.decade3.target)}
                              </span>
                              <span
                                className={`px-1.5 py-0.5 rounded font-extrabold text-[11px] ${
                                  cp.decade3.percentage >= 100
                                    ? 'bg-emerald-600 text-white'
                                    : 'bg-indigo-700 text-white'
                                }`}
                              >
                                {cp.decade3.percentage}%
                              </span>
                            </div>
                            <div className="text-[10px] text-emerald-700 font-semibold mt-0.5">
                              Tushgan: {formatMoney(cp.decade3.collected)}
                            </div>
                            <div className="w-full h-1.5 bg-indigo-100 rounded-full overflow-hidden mt-1">
                              <div
                                className={`h-full rounded-full ${
                                  cp.decade3.percentage >= 100 ? 'bg-emerald-600' : 'bg-indigo-600'
                                }`}
                                style={{ width: `${Math.min(100, cp.decade3.percentage)}%` }}
                              />
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </StickyTableWrapper>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};


