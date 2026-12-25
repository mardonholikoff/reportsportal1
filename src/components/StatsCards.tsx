import React, { useState } from 'react';
import { SummaryStats } from '../types';
import { formatMoney } from '../utils/format';
import { Users, TrendingDown, TrendingUp, Eye, EyeOff, Layers } from 'lucide-react';

interface Props {
  stats: SummaryStats;
  userRole?: 'admin' | 'agent';
  onOpenBulkEditClients?: () => void;
}

export const StatsCards: React.FC<Props> = ({ stats, userRole = 'admin', onOpenBulkEditClients }) => {
  const isAgent = userRole === 'agent';
  const [showDebt, setShowDebt] = useState(false);
  const [showAdvance, setShowAdvance] = useState(false);

  if (isAgent) {
    return (
      <div className="mb-3 sm:mb-4">
        {/* Ixcham mijozlar soni ko'rsatkichi */}
        <div className="inline-flex items-center gap-2.5 bg-white rounded-xl px-3 py-1.5 border border-rose-100/90 shadow-xs">
          <div className="w-6 h-6 rounded-lg bg-neutral-100 flex items-center justify-center text-neutral-800 shrink-0">
            <Users className="w-3.5 h-3.5" />
          </div>
          <span className="text-xs font-semibold text-neutral-600">
            Mijozlar soni:
          </span>
          <span className="text-sm font-bold font-display text-neutral-900 tracking-tight tabular-nums">
            {stats.totalClients} ta
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3 mb-5">
      {/* 1. Guruhlab tahrirlash tugmasi + Ixcham Jami Mijozlar soni */}
      <div className="flex flex-wrap items-center gap-2">
        {onOpenBulkEditClients && (
          <button
            type="button"
            onClick={onOpenBulkEditClients}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-xs transition cursor-pointer"
            title="Bir nechta mijozning agenti, turi, viloyat/shahri va tumanini bir vaqtda o'zgartirish"
          >
            <Layers className="w-3.5 h-3.5" />
            <span>Guruhlab tahrirlash</span>
          </button>
        )}
        <div className="inline-flex items-center gap-2 bg-white rounded-xl px-3 py-1.5 border border-rose-100/90 shadow-xs">
          <div className="w-6 h-6 rounded-lg bg-neutral-100 flex items-center justify-center text-neutral-800 shrink-0">
            <Users className="w-3.5 h-3.5" />
          </div>
          <span className="text-xs font-semibold text-neutral-600">
            Jami mijozlar:
          </span>
          <span className="text-sm font-bold font-display text-neutral-900 tracking-tight tabular-nums">
            {stats.totalClients} ta
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">

      {/* 2. Joriy Qarzdorlik (Faqat ko'z bosilsa ko'rinadi) */}
      <div className="bg-rose-50/70 rounded-2xl p-4 sm:p-5 border border-rose-200/90 shadow-xs transition hover:border-rose-300">
        <div className="flex items-center justify-between gap-2 mb-2">
          <span className="text-xs font-bold text-rose-900 truncate">
            Joriy qarzdorlik
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setShowDebt((prev) => !prev)}
              className="w-8 h-8 rounded-xl bg-white hover:bg-rose-100 border border-rose-200 flex items-center justify-center text-rose-800 transition cursor-pointer"
              title={showDebt ? "Jami qarzdorlikni yashirish" : "Jami qarzdorlikni ko'rish"}
            >
              {showDebt ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
            <div className="w-8 h-8 rounded-xl bg-rose-100 flex items-center justify-center text-rose-800">
              <TrendingDown className="w-4 h-4" />
            </div>
          </div>
        </div>
        <div className="text-xl sm:text-2xl font-bold font-display text-neutral-900 tracking-tight tabular-nums truncate">
          {showDebt ? (
            formatMoney(stats.totalDebt)
          ) : (
            <button
              type="button"
              onClick={() => setShowDebt(true)}
              className="inline-flex items-center gap-1.5 text-sm font-bold text-rose-800 hover:text-rose-950 cursor-pointer"
            >
              <span className="font-mono tracking-widest">••••••</span>
              <span className="text-xs underline font-sans">Ko&apos;rish</span>
            </button>
          )}
        </div>
        <div className="mt-1 text-[11px] font-medium text-rose-700 truncate">
          {stats.debtorsCount} ta mijoz qarzda
        </div>
      </div>

      {/* 3. Joriy Haqdorlik (Faqat ko'z bosilsa ko'rinadi) */}
      <div className="bg-emerald-50/70 rounded-2xl p-4 sm:p-5 border border-emerald-200/80 shadow-xs transition hover:border-emerald-300">
        <div className="flex items-center justify-between gap-2 mb-2">
          <span className="text-xs font-bold text-emerald-900 truncate">
            Joriy haqdorlik
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setShowAdvance((prev) => !prev)}
              className="w-8 h-8 rounded-xl bg-white hover:bg-emerald-100 border border-emerald-200 flex items-center justify-center text-emerald-800 transition cursor-pointer"
              title={showAdvance ? "Jami haqdorlikni yashirish" : "Jami haqdorlikni ko'rish"}
            >
              {showAdvance ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
            <div className="w-8 h-8 rounded-xl bg-emerald-100 flex items-center justify-center text-emerald-800">
              <TrendingUp className="w-4 h-4" />
            </div>
          </div>
        </div>
        <div className="text-xl sm:text-2xl font-bold font-display text-neutral-900 tracking-tight tabular-nums truncate">
          {showAdvance ? (
            formatMoney(stats.totalAdvance)
          ) : (
            <button
              type="button"
              onClick={() => setShowAdvance(true)}
              className="inline-flex items-center gap-1.5 text-sm font-bold text-emerald-800 hover:text-emerald-950 cursor-pointer"
            >
              <span className="font-mono tracking-widest">••••••</span>
              <span className="text-xs underline font-sans">Ko&apos;rish</span>
            </button>
          )}
        </div>
        <div className="mt-1 text-[11px] font-medium text-emerald-700 truncate">
          {stats.creditorsCount} ta mijoz avans bergan
        </div>
      </div>
      </div>
    </div>
  );
};
