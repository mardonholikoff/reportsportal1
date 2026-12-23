import React, { useMemo, useState } from 'react';
import {
  Client,
  FinancialMethodType,
  ProductItem,
  WarehouseProduct,
} from '../types';
import { ExtraReturnItem } from './ExecutePlanModal';
import { formatMoney, formatNumber } from '../utils/format';
import { matchesWarehouseProductSearch } from '../utils/searchMatch';
import { convertQuantityToPieces } from '../utils/warehouseChronology';
import {
  ArrowLeft,
  Banknote,
  Building2,
  CreditCard,
  Lock,
  Minus,
  Package,
  PackageMinus,
  PackagePlus,
  Pencil,
  Plus,
  QrCode,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';

export const FIVE_PAYMENT_METHODS: {
  id: FinancialMethodType;
  label: string;
  shortLabel: string;
  isUsd: boolean;
}[] = [
  { id: 'naqd_valyuta', label: 'Naqd pul $', shortLabel: 'Naqd $', isUsd: true },
  { id: 'naqd_som', label: "Naqd pul so'm", shortLabel: "Naqd so'm", isUsd: false },
  { id: 'qr_otkazma', label: 'QR', shortLabel: 'QR', isUsd: false },
  { id: 'bank_otkazma', label: "Bank o'tkazmasi", shortLabel: 'Bank', isUsd: false },
  { id: 'karta_otkazma', label: "Kartaga o'tkazma", shortLabel: 'Karta', isUsd: false },
];

export const isUsdPaymentMethod = (mId: FinancialMethodType): boolean =>
  mId === 'naqd_valyuta';

export const getPaymentMethodLabel = (mId: FinancialMethodType): string =>
  FIVE_PAYMENT_METHODS.find((m) => m.id === mId)?.label || "To'lov";

export const normalizeLegacyMethod = (
  method: FinancialMethodType | string | undefined,
  hasUzs: boolean
): FinancialMethodType => {
  if (method === 'naqd_valyuta') return 'naqd_valyuta';
  if (method === 'naqd_som') return 'naqd_som';
  if (method === 'bank_otkazma') return 'bank_otkazma';
  if (method === 'karta_otkazma') return 'karta_otkazma';
  if (method === 'qr_otkazma') return 'qr_otkazma';
  return hasUzs ? 'naqd_som' : 'naqd_valyuta';
};

const renderMethodIcon = (id: FinancialMethodType, className = 'w-4 h-4') => {
  switch (id) {
    case 'naqd_valyuta':
    case 'naqd_som':
      return <Banknote className={className} />;
    case 'qr_otkazma':
      return <QrCode className={className} />;
    case 'bank_otkazma':
      return <Building2 className={className} />;
    case 'karta_otkazma':
    default:
      return <CreditCard className={className} />;
  }
};

export interface PaymentMethodsBlockProps {
  title: string;
  selectedMethods: FinancialMethodType[];
  amountsUsd: Partial<Record<FinancialMethodType, number | ''>>;
  amountsUzs: Partial<Record<FinancialMethodType, number | ''>>;
  exchangeRateStr: string;
  numExchangeRate: number;
  disabled?: boolean;
  onToggleMethod: (mId: FinancialMethodType) => void;
  onUsdChange: (mId: FinancialMethodType, val: string) => void;
  onUzsChange: (mId: FinancialMethodType, val: string, overrideRate?: number) => void;
  onExchangeRateChange: (val: string) => void;
  isMethodRateLocked?: (mId: FinancialMethodType) => boolean;
  rateLockedLabel?: string;
  onLockExchangeRate?: (mId: FinancialMethodType) => void;
  totalUsd: number;
  targetUsd?: number;
  remainingUsd?: number;
  headerRight?: React.ReactNode;
  onRequestConfirmDelete?: (opts: {
    title: string;
    description: string;
    confirmLabel: string;
    onConfirm: () => void;
  }) => void;
}

export interface PaymentMethodEntryModalProps {
  title: string;
  methodId: FinancialMethodType;
  mode: 'add' | 'edit';
  selectedMethods: FinancialMethodType[];
  amountsUsd: Partial<Record<FinancialMethodType, number | ''>>;
  amountsUzs: Partial<Record<FinancialMethodType, number | ''>>;
  exchangeRateStr: string;
  numExchangeRate: number;
  isRateLocked?: boolean;
  rateLockedLabel?: string;
  remainingUsd?: number;
  onToggleMethod: (mId: FinancialMethodType) => void;
  onUsdChange: (mId: FinancialMethodType, val: string) => void;
  onUzsChange: (mId: FinancialMethodType, val: string, overrideRate?: number) => void;
  onExchangeRateChange: (val: string) => void;
  onLockExchangeRate?: () => void;
  onRequestConfirmDelete?: (opts: {
    title: string;
    description: string;
    confirmLabel: string;
    onConfirm: () => void;
  }) => void;
  onClose: () => void;
}

export const PaymentMethodEntryModal: React.FC<PaymentMethodEntryModalProps> = ({
  title,
  methodId,
  mode,
  selectedMethods,
  amountsUsd,
  amountsUzs,
  exchangeRateStr,
  numExchangeRate,
  isRateLocked = false,
  rateLockedLabel,
  remainingUsd,
  onToggleMethod,
  onUsdChange,
  onUzsChange,
  onExchangeRateChange,
  onLockExchangeRate,
  onRequestConfirmDelete,
  onClose,
}) => {
  const isUsd = isUsdPaymentMethod(methodId);
  const curUsd = amountsUsd[methodId];
  const curUzs = amountsUzs[methodId];
  const [draftUsd, setDraftUsd] = useState(
    mode === 'edit' && typeof curUsd === 'number' && curUsd > 0 ? String(curUsd) : ''
  );
  const [draftUzs, setDraftUzs] = useState(
    mode === 'edit' && typeof curUzs === 'number' && curUzs > 0 ? String(curUzs) : ''
  );
  const [draftRate, setDraftRate] = useState(exchangeRateStr);
  const [lastEditedSide, setLastEditedSide] = useState<'uzs' | 'usd'>(isUsd ? 'usd' : 'uzs');

  React.useEffect(() => {
    if (exchangeRateStr && exchangeRateStr !== draftRate) {
      setDraftRate(exchangeRateStr);
    }
  }, [methodId, exchangeRateStr]);

  const effectiveDraftRate = (() => {
    const r = parseFloat(draftRate);
    return r >= 1 ? r : numExchangeRate;
  })();

  const draftConvertedUsd = (() => {
    const u = parseFloat(draftUzs);
    if (u > 0 && effectiveDraftRate >= 1) {
      return Math.round((u / effectiveDraftRate) * 100) / 100;
    }
    return 0;
  })();

  const commitAndClose = () => {
    if (isUsd) {
      const numVal = parseFloat(draftUsd);
      const existingVal = Number(amountsUsd[methodId] || 0);
      if (mode === 'add') {
        if (numVal > 0) {
          const nextVal = Math.round((existingVal + numVal) * 100) / 100;
          if (!selectedMethods.includes(methodId)) onToggleMethod(methodId);
          onUsdChange(methodId, String(nextVal));
        }
      } else {
        if (numVal > 0) {
          if (!selectedMethods.includes(methodId)) onToggleMethod(methodId);
          onUsdChange(methodId, String(Math.round(numVal * 100) / 100));
        } else {
          onUsdChange(methodId, '');
          if (selectedMethods.includes(methodId)) onToggleMethod(methodId);
        }
      }
    } else {
      const parsedRate = parseFloat(draftRate);
      const rateToUse = !isRateLocked && parsedRate >= 1 ? parsedRate : numExchangeRate;
      if (!isRateLocked && parsedRate >= 1) {
        if (draftRate !== exchangeRateStr) {
          onExchangeRateChange(draftRate);
        }
      }
      const numUzs = parseFloat(draftUzs);
      const existingUzs = Number(amountsUzs[methodId] || 0);
      if (mode === 'add') {
        if (numUzs > 0) {
          const nextUzs = Math.round(existingUzs + numUzs);
          if (!selectedMethods.includes(methodId)) onToggleMethod(methodId);
          onUzsChange(methodId, String(nextUzs), rateToUse);
          if (!isRateLocked) onLockExchangeRate?.();
        }
      } else {
        if (numUzs > 0) {
          if (!selectedMethods.includes(methodId)) onToggleMethod(methodId);
          onUzsChange(methodId, String(Math.round(numUzs)), rateToUse);
          if (!isRateLocked) onLockExchangeRate?.();
        } else {
          onUzsChange(methodId, '', rateToUse);
          if (selectedMethods.includes(methodId)) onToggleMethod(methodId);
        }
      }
    }
    onClose();
  };

  const handleRemove = () => {
    const label = getPaymentMethodLabel(methodId);
    const run = () => {
      if (isUsd) onUsdChange(methodId, '');
      else onUzsChange(methodId, '');
      if (selectedMethods.includes(methodId)) onToggleMethod(methodId);
      onClose();
    };
    if (onRequestConfirmDelete) {
      onRequestConfirmDelete({
        title: "To'lovni olib tashlash",
        description: `Rostdan ham "${label}" to'lovini olib tashlamoqchimisiz?`,
        confirmLabel: "Olib tashlash",
        onConfirm: run,
      });
    } else {
      run();
    }
  };

  const label = getPaymentMethodLabel(methodId);
  const hadExisting = isUsd
    ? Number(amountsUsd[methodId] || 0) > 0
    : Number(amountsUzs[methodId] || 0) > 0;

  return (
    <div
      className="fixed inset-0 z-[80] bg-black/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={commitAndClose}
    >
      <div
        className="w-full sm:max-w-sm bg-white rounded-t-3xl sm:rounded-3xl p-5 space-y-4 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                isUsd ? 'bg-emerald-100 text-emerald-700' : 'bg-sky-100 text-sky-700'
              }`}
            >
              {renderMethodIcon(methodId, 'w-5 h-5')}
            </span>
            <div className="min-w-0">
              <div className="text-[10px] font-bold uppercase tracking-wide text-neutral-400">
                {title}
              </div>
              <h4 className="text-base font-extrabold text-neutral-900 truncate">
                {label}
              </h4>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl bg-neutral-100 hover:bg-neutral-200 text-neutral-600 cursor-pointer"
            aria-label="Bekor qilish"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {isUsd ? (
          <div>
            <label className="block text-xs font-bold text-emerald-800 mb-1.5">
              Summa ($)
            </label>
            <div className="relative">
              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-base font-extrabold text-emerald-700">
                $
              </span>
              <input
                type="number"
                inputMode="decimal"
                step="any"
                min="0"
                autoFocus
                placeholder="0.00"
                value={draftUsd}
                onChange={(e) => setDraftUsd(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitAndClose();
                  }
                }}
                className="w-full h-12 pl-9 pr-3 rounded-xl bg-white border border-emerald-300 focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100 font-mono text-lg font-extrabold text-neutral-900 outline-none"
              />
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div>
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label className="text-xs font-bold text-sky-900">
                  Kurs $1 (so&apos;m)
                </label>
                {isRateLocked && (
                  <span className="inline-flex items-center gap-1 text-[10px] font-bold text-neutral-500 bg-neutral-100 border border-neutral-200 px-1.5 py-0.5 rounded-md">
                    <Lock className="w-2.5 h-2.5 shrink-0" />
                    <span>
                      {rateLockedLabel ? `${rateLockedLabel}da belgilangan` : "Belgilangan"}
                    </span>
                  </span>
                )}
              </div>
              <input
                type="number"
                inputMode="decimal"
                step="any"
                min="1"
                placeholder="12800"
                value={draftRate}
                disabled={isRateLocked}
                readOnly={isRateLocked}
                onChange={(e) => {
                  if (isRateLocked) return;
                  const val = e.target.value;
                  setDraftRate(val);
                  const r = parseFloat(val);
                  if (!(r >= 1)) return;
                  onExchangeRateChange(val);
                  onLockExchangeRate?.();
                  if (lastEditedSide === 'usd') {
                    const u = parseFloat(draftUsd);
                    if (u > 0) setDraftUzs(String(Math.round(u * r)));
                  } else {
                    const s = parseFloat(draftUzs);
                    if (s > 0) setDraftUsd(String(Math.round((s / r) * 100) / 100));
                  }
                }}
                className={`w-full h-12 px-3 rounded-xl font-mono text-lg font-extrabold outline-none border ${
                  isRateLocked
                    ? 'bg-neutral-100 text-neutral-500 border-neutral-200 cursor-not-allowed'
                    : 'bg-white border-sky-300 focus:border-sky-600 focus:ring-2 focus:ring-sky-100 text-neutral-900'
                }`}
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-bold text-emerald-800 mb-1.5">
                  Summa ($)
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm font-extrabold text-emerald-700">
                    $
                  </span>
                  <input
                    type="number"
                    inputMode="decimal"
                    step="any"
                    min="0"
                    placeholder="0.00"
                    value={draftUsd}
                    onChange={(e) => {
                      const val = e.target.value;
                      setLastEditedSide('usd');
                      setDraftUsd(val);
                      const num = parseFloat(val);
                      if (val === '' || !(num > 0)) {
                        setDraftUzs('');
                      } else if (effectiveDraftRate >= 1) {
                        setDraftUzs(String(Math.round(num * effectiveDraftRate)));
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        commitAndClose();
                      }
                    }}
                    className="w-full h-12 pl-7 pr-3 rounded-xl bg-white border border-emerald-300 focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100 font-mono text-base font-extrabold text-neutral-900 outline-none"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-bold text-sky-900 mb-1.5">
                  Summa (so&apos;m)
                </label>
                <input
                  type="number"
                  inputMode="decimal"
                  step="any"
                  min="0"
                  autoFocus
                  placeholder="0"
                  value={draftUzs}
                  onChange={(e) => {
                    const val = e.target.value;
                    setLastEditedSide('uzs');
                    setDraftUzs(val);
                    const num = parseFloat(val);
                    if (val === '' || !(num > 0)) {
                      setDraftUsd('');
                    } else if (effectiveDraftRate >= 1) {
                      setDraftUsd(String(Math.round((num / effectiveDraftRate) * 100) / 100));
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      commitAndClose();
                    }
                  }}
                  className="w-full h-12 px-3 rounded-xl bg-white border border-sky-300 focus:border-sky-600 focus:ring-2 focus:ring-sky-100 font-mono text-base font-extrabold text-neutral-900 outline-none"
                />
              </div>
            </div>
            <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-sky-50 border border-sky-200 text-xs">
              <span className="text-sky-900 font-medium">
                {parseFloat(draftUzs) > 0
                  ? `${formatNumber(parseFloat(draftUzs))} so'm ÷ ${formatNumber(effectiveDraftRate)}`
                  : "Dollar yoki so'm kiriting — avtomatik o'tkaziladi"}
              </span>
              <span className="font-mono font-extrabold text-base text-sky-800">
                = {formatMoney(draftConvertedUsd)}
              </span>
            </div>
          </div>
        )}

        <div className="flex items-center gap-2 pt-1">
          {mode === 'edit' && hadExisting && (
            <button
              type="button"
              onClick={handleRemove}
              className="h-12 px-4 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 cursor-pointer"
              title="O'chirish"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
          {mode === 'add' && remainingUsd !== undefined && remainingUsd > 0 && (
            <button
              type="button"
              onClick={() => {
                if (isUsd) {
                  setDraftUsd(String(Math.round(remainingUsd * 100) / 100));
                } else {
                  const r = effectiveDraftRate >= 1 ? effectiveDraftRate : numExchangeRate;
                  const uzsFill = Math.round(remainingUsd * r);
                  setDraftUzs(String(uzsFill));
                  setDraftUsd(String(Math.round((uzsFill / r) * 100) / 100));
                  setLastEditedSide('usd');
                }
              }}
              className="h-12 px-3 rounded-xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-extrabold cursor-pointer whitespace-nowrap"
            >
              Qolgan: {formatMoney(remainingUsd)}
            </button>
          )}
          <button
            type="button"
            onClick={commitAndClose}
            className="flex-1 h-12 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-extrabold shadow-sm cursor-pointer"
          >
            {mode === 'add' ? "Qo'shish" : 'Saqlash'}
          </button>
        </div>
      </div>
    </div>
  );
};

export const PaymentMethodsBlock: React.FC<PaymentMethodsBlockProps> = ({
  title,
  selectedMethods,
  amountsUsd,
  amountsUzs,
  exchangeRateStr,
  numExchangeRate,
  disabled = false,
  onToggleMethod,
  onUsdChange,
  onUzsChange,
  onExchangeRateChange,
  isMethodRateLocked,
  rateLockedLabel,
  onLockExchangeRate,
  totalUsd,
  targetUsd,
  remainingUsd,
  onRequestConfirmDelete,
}) => {
  const [activeModalMethod, setActiveModalMethod] = useState<FinancialMethodType | null>(null);
  const [modalMode, setModalMode] = useState<'add' | 'edit'>('add');

  const openMethodAddModal = (mId: FinancialMethodType) => {
    if (disabled) return;
    setModalMode('add');
    setActiveModalMethod(mId);
  };

  const openMethodEditModal = (mId: FinancialMethodType) => {
    if (disabled) return;
    setModalMode('edit');
    setActiveModalMethod(mId);
  };

  const clearMethodById = (mId: FinancialMethodType) => {
    if (isUsdPaymentMethod(mId)) {
      onUsdChange(mId, '');
    } else {
      onUzsChange(mId, '');
    }
    if (selectedMethods.includes(mId)) onToggleMethod(mId);
  };

  const requestRemoveMethod = (mId: FinancialMethodType, afterRemove?: () => void) => {
    const label = getPaymentMethodLabel(mId);
    const run = () => {
      clearMethodById(mId);
      if (afterRemove) afterRemove();
    };
    if (onRequestConfirmDelete) {
      onRequestConfirmDelete({
        title: "To'lovni olib tashlash",
        description: `Rostdan ham "${label}" to'lovini olib tashlamoqchimisiz?`,
        confirmLabel: "Olib tashlash",
        onConfirm: run,
      });
    } else {
      run();
    }
  };

  const hasNonUsdEntered = selectedMethods.some(
    (m) => !isUsdPaymentMethod(m) && Number(amountsUzs[m] || 0) > 0
  );

  return (
    <div className="space-y-3">
      {/* 5 payment method buttons — clean action buttons (never stay selected/checked), tapping adds a payment */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
        {FIVE_PAYMENT_METHODS.map((m) => (
          <button
            key={m.id}
            type="button"
            disabled={disabled}
            onClick={() => openMethodAddModal(m.id)}
            className={`relative flex flex-col justify-between gap-1.5 px-3 py-2.5 rounded-xl border text-left transition cursor-pointer min-h-[64px] bg-white text-neutral-800 border-neutral-200 hover:border-emerald-400 hover:bg-emerald-50/40 active:scale-[0.98] ${
              disabled ? 'opacity-60 cursor-not-allowed' : ''
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0 bg-neutral-100 text-neutral-700">
                {renderMethodIcon(m.id, 'w-4 h-4')}
              </span>
              <span className="text-xs font-extrabold leading-tight">{m.label}</span>
            </div>
            <div className="text-[10px] font-semibold text-neutral-400">
              Qo&apos;shish uchun bosing
            </div>
          </button>
        ))}
      </div>

      {/* Entered payments list with Edit / Remove */}
      {(() => {
        const enteredList = FIVE_PAYMENT_METHODS.filter((m) => {
          const usdVal = Number(amountsUsd[m.id] || 0);
          const uzsVal = Number(amountsUzs[m.id] || 0);
          return m.isUsd ? usdVal > 0 : uzsVal > 0 || usdVal > 0;
        });
        if (enteredList.length === 0) return null;
        return (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 divide-y divide-emerald-100">
            {enteredList.map((m) => {
              const usdVal = Number(amountsUsd[m.id] || 0);
              const uzsVal = Number(amountsUzs[m.id] || 0);
              const displayUsd = m.isUsd
                ? usdVal
                : usdVal > 0
                ? usdVal
                : uzsVal > 0 && numExchangeRate >= 1
                ? Math.round((uzsVal / numExchangeRate) * 100) / 100
                : 0;
              return (
                <div
                  key={m.id}
                  className="px-3 py-2.5 flex items-center justify-between gap-2 flex-wrap"
                >
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    <span className="w-7 h-7 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                      {renderMethodIcon(m.id, 'w-3.5 h-3.5')}
                    </span>
                    <div className="min-w-0">
                      <div className="text-xs font-extrabold text-neutral-900 truncate">
                        {m.label}
                      </div>
                      <div className="text-[11px] font-mono font-bold text-emerald-700">
                        {m.isUsd
                          ? formatMoney(displayUsd)
                          : `${formatNumber(uzsVal)} so'm • ${formatMoney(displayUsd)}`}
                      </div>
                    </div>
                  </div>
                  {!disabled && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => openMethodEditModal(m.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-neutral-200 hover:border-emerald-400 text-[11px] font-bold text-neutral-700 hover:text-emerald-700 cursor-pointer min-h-[32px]"
                      >
                        <Pencil className="w-3 h-3" />
                        <span>Tahrirlash</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => requestRemoveMethod(m.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-rose-200 hover:bg-rose-50 text-[11px] font-bold text-rose-700 cursor-pointer min-h-[32px]"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Olib tashlash</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        );
      })()}

      {/* Compact summary bar */}
      {(totalUsd > 0 || (targetUsd !== undefined && remainingUsd !== undefined)) && (
        <div className="flex items-center justify-between flex-wrap gap-2 px-3 py-2.5 rounded-xl bg-neutral-900 text-white text-xs">
          <span className="font-semibold text-neutral-300">
            {hasNonUsdEntered ? "Jami to'lov ($ ekvivalent)" : "Jami to'lov"}
          </span>
          <span className="font-mono font-extrabold text-base text-emerald-300">
            {formatMoney(totalUsd)}
          </span>
          {targetUsd !== undefined && remainingUsd !== undefined && (
            <div className="w-full flex items-center justify-between pt-1.5 border-t border-white/15 text-[11px]">
              <span className="text-neutral-300">
                Mahsulot jami: <strong className="font-mono text-white">{formatMoney(targetUsd)}</strong>
              </span>
              <span className={remainingUsd > 0 ? 'text-amber-300 font-bold font-mono' : 'text-emerald-300 font-bold font-mono'}>
                {remainingUsd > 0 ? `Nasiya: ${formatMoney(remainingUsd)}` : "To'liq qoplandi"}
              </span>
            </div>
          )}
        </div>
      )}

      {/* Popup Modal for Entering / Editing Amount */}
      {activeModalMethod && (
        <PaymentMethodEntryModal
          title={title}
          methodId={activeModalMethod}
          mode={modalMode}
          selectedMethods={selectedMethods}
          amountsUsd={amountsUsd}
          amountsUzs={amountsUzs}
          exchangeRateStr={exchangeRateStr}
          numExchangeRate={numExchangeRate}
          isRateLocked={isMethodRateLocked ? isMethodRateLocked(activeModalMethod) : false}
          rateLockedLabel={rateLockedLabel}
          remainingUsd={remainingUsd}
          onToggleMethod={onToggleMethod}
          onUsdChange={onUsdChange}
          onUzsChange={onUzsChange}
          onExchangeRateChange={onExchangeRateChange}
          onLockExchangeRate={
            onLockExchangeRate ? () => onLockExchangeRate(activeModalMethod) : undefined
          }
          onRequestConfirmDelete={onRequestConfirmDelete}
          onClose={() => setActiveModalMethod(null)}
        />
      )}
    </div>
  );
};

export type MahsulotSubView =
  | 'menu'
  | 'deliver'
  | 'return_menu'
  | 'return_delivered'
  | 'return_pre_db';

interface DeliverEditSheetState {
  wh: WarehouseProduct | null;
  fallbackName?: string;
  unit: string;
  qty: string;
  unitPrice: string;
  availPieces: number;
  existingIndex: number;
}

interface ReturnDeliveredSheetState {
  product: NonNullable<Client['products']>[number];
  qty: string;
}

interface ReturnPreDbSheetState {
  wh: WarehouseProduct | null;
  fallbackName?: string;
  unit: string;
  qty: string;
  unitPrice: string;
  existingId: string | null;
}

export interface MahsulotTabViewProps {
  subView: MahsulotSubView;
  onChangeSubView: (v: MahsulotSubView) => void;
  disabled: boolean;
  warehouseProducts: WarehouseProduct[];
  clientProducts: NonNullable<Client['products']>;
  selectedProducts: ProductItem[];
  returnsMap: Record<string, number | ''>;
  extraReturns: ExtraReturnItem[];
  getAvailablePiecesForWh: (whId: string) => number;
  getMaxQtyInUnit: (wh: WarehouseProduct, availPieces: number, unit: string) => number;
  getSellingPriceForUnit: (wh: WarehouseProduct, unit: string) => number;
  onSaveDeliveredItem: (item: {
    wh: WarehouseProduct;
    unit: string;
    qty: number;
    unitPrice: number;
    existingIndex: number;
  }) => void;
  onUpdateDeliveredDirect?: (index: number, qty: number, unitPrice: number, unit: string) => void;
  onRemoveDeliveredItem: (index: number) => void;
  onSaveDeliveredReturn: (productId: string, qty: number) => void;
  onSavePreDbReturn: (item: {
    wh: WarehouseProduct;
    unit: string;
    qty: number;
    unitPrice: number;
    existingId: string | null;
  }) => void;
  onUpdatePreDbDirect?: (id: string, qty: number, unitPrice: number, unit: string) => void;
  onRemovePreDbReturn: (id: string) => void;
  onRequestConfirmDelete?: (opts: {
    title: string;
    description: string;
    confirmLabel: string;
    onConfirm: () => void;
  }) => void;
  totalDeliveredSum: number;
  totalReturnValue: number;
  totalReturnCount: number;
}

export const MahsulotTabView: React.FC<MahsulotTabViewProps> = ({
  subView,
  onChangeSubView,
  disabled,
  warehouseProducts,
  clientProducts,
  selectedProducts,
  returnsMap,
  extraReturns,
  getAvailablePiecesForWh,
  getMaxQtyInUnit,
  getSellingPriceForUnit,
  onSaveDeliveredItem,
  onUpdateDeliveredDirect,
  onRemoveDeliveredItem,
  onSaveDeliveredReturn,
  onSavePreDbReturn,
  onUpdatePreDbDirect,
  onRemovePreDbReturn,
  onRequestConfirmDelete,
  totalDeliveredSum,
  totalReturnValue,
  totalReturnCount,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [deliverSheet, setDeliverSheet] = useState<DeliverEditSheetState | null>(null);
  const [returnDeliveredSheet, setReturnDeliveredSheet] = useState<ReturnDeliveredSheetState | null>(null);
  const [returnPreDbSheet, setReturnPreDbSheet] = useState<ReturnPreDbSheetState | null>(null);
  const [sheetError, setSheetError] = useState<string | null>(null);

  const validSelectedProducts = useMemo(
    () => selectedProducts.filter((p) => p.name.trim() !== '' && (p.quantity || 0) > 0),
    [selectedProducts]
  );

  // Map warehouseId -> { totalQty, unit, index }
  const selectedByWhId = useMemo(() => {
    const map = new Map<string, { item: ProductItem; index: number }>();
    selectedProducts.forEach((p, idx) => {
      if (p.warehouseId && p.name.trim() !== '' && (p.quantity || 0) > 0) {
        map.set(p.warehouseId, { item: p, index: idx });
      }
    });
    return map;
  }, [selectedProducts]);

  const extraReturnByWhId = useMemo(() => {
    const map = new Map<string, ExtraReturnItem>();
    extraReturns.forEach((r) => {
      if (r.warehouseId && (typeof r.quantity === 'number' ? r.quantity > 0 : Number(r.quantity) > 0)) {
        map.set(r.warehouseId, r);
      }
    });
    return map;
  }, [extraReturns]);

  const getDraftPiecesForWh = (whId: string, excludeIndex: number = -1): number => {
    const wh = warehouseProducts.find((w) => w.id === whId);
    if (!wh) return 0;
    return selectedProducts.reduce((sum, p, idx) => {
      if (idx === excludeIndex) return sum;
      if (p.warehouseId !== whId || !p.name.trim() || !(p.quantity > 0)) return sum;
      return sum + convertQuantityToPieces(wh, Number(p.quantity) || 0, p.unit);
    }, 0);
  };

  const getRemainingPiecesForWh = (whId: string, excludeIndex: number = -1): number => {
    const base = getAvailablePiecesForWh(whId);
    const used = getDraftPiecesForWh(whId, excludeIndex);
    return Math.max(0, Math.round((base - used) * 100) / 100);
  };

  const filteredDeliverWarehouse = useMemo(() => {
    const q = searchQuery.trim();
    const list = !q
      ? [...warehouseProducts]
      : warehouseProducts.filter((wh) => matchesWarehouseProductSearch(wh, q));

    list.sort((a, b) => {
      const aStock = getRemainingPiecesForWh(a.id) > 0 ? 1 : 0;
      const bStock = getRemainingPiecesForWh(b.id) > 0 ? 1 : 0;
      if (aStock !== bStock) return bStock - aStock;
      return `${a.brand} ${a.name}`.localeCompare(`${b.brand} ${b.name}`);
    });
    return list;
  }, [warehouseProducts, searchQuery, selectedProducts, getAvailablePiecesForWh]);

  const filteredPreDbWarehouse = useMemo(() => {
    const q = searchQuery.trim();
    const list = !q
      ? [...warehouseProducts]
      : warehouseProducts.filter((wh) => matchesWarehouseProductSearch(wh, q));

    list.sort((a, b) => {
      const aSelected = extraReturnByWhId.has(a.id) ? 1 : 0;
      const bSelected = extraReturnByWhId.has(b.id) ? 1 : 0;
      if (aSelected !== bSelected) return bSelected - aSelected;
      return `${a.brand} ${a.name}`.localeCompare(`${b.brand} ${b.name}`);
    });
    return list;
  }, [warehouseProducts, searchQuery, extraReturnByWhId]);

  const filteredClientProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = !q
      ? [...clientProducts]
      : clientProducts.filter((p) => (p.name || '').toLowerCase().includes(q));
    list.sort((a, b) => {
      const aRet = Number(returnsMap[a.id] || 0) > 0 ? 1 : 0;
      const bRet = Number(returnsMap[b.id] || 0) > 0 ? 1 : 0;
      return bRet - aRet;
    });
    return list;
  }, [clientProducts, searchQuery, returnsMap]);

  const openDeliverCard = (wh: WarehouseProduct) => {
    if (disabled) return;
    setSheetError(null);
    const availPieces = getRemainingPiecesForWh(wh.id);
    if (availPieces <= 0) return;

    const piecesPerPkg = wh.piecesPerPackage && wh.piecesPerPackage > 1 ? wh.piecesPerPackage : 1;
    const defaultUnit =
      wh.packageUnitName && piecesPerPkg > 1 && availPieces >= piecesPerPkg
        ? wh.packageUnitName
        : wh.pieceUnitName || 'dona';
    const defaultPrice = getSellingPriceForUnit(wh, defaultUnit);

    setDeliverSheet({
      wh,
      unit: defaultUnit,
      qty: '1',
      unitPrice: String(defaultPrice),
      availPieces,
      existingIndex: -1,
    });
  };

  const openDeliveredEditRow = (prod: ProductItem, index: number) => {
    if (disabled) return;
    setSheetError(null);
    const matchedWh = prod.warehouseId
      ? warehouseProducts.find((w) => w.id === prod.warehouseId) || null
      : null;
    const availPieces = matchedWh ? getRemainingPiecesForWh(matchedWh.id, index) : 1_000_000;
    setDeliverSheet({
      wh: matchedWh,
      fallbackName: prod.name,
      unit: prod.unit || 'dona',
      qty: String(prod.quantity || 1),
      unitPrice: String(prod.originalUnitPrice ?? prod.unitPrice ?? 0),
      availPieces,
      existingIndex: index,
    });
  };

  const confirmRemoveDelivered = (index: number, name: string, after?: () => void) => {
    const run = () => {
      onRemoveDeliveredItem(index);
      if (after) after();
    };
    if (onRequestConfirmDelete) {
      onRequestConfirmDelete({
        title: "Sotilgan mahsulotni olib tashlash",
        description: `Rostdan ham "${name}" mahsulotini olib tashlamoqchimisiz? Saqlangach u omborga qaytariladi.`,
        confirmLabel: "Olib tashlash",
        onConfirm: run,
      });
    } else {
      run();
    }
  };

  const confirmRemoveDeliveredReturn = (productId: string, name: string, after?: () => void) => {
    const run = () => {
      onSaveDeliveredReturn(productId, 0);
      if (after) after();
    };
    if (onRequestConfirmDelete) {
      onRequestConfirmDelete({
        title: "Qaytarilgan mahsulotni olib tashlash",
        description: `Rostdan ham "${name}" qaytarishini olib tashlamoqchimisiz? Saqlangach u yana mijozga qaytib, ombordan kamayadi.`,
        confirmLabel: "Olib tashlash",
        onConfirm: run,
      });
    } else {
      run();
    }
  };

  const confirmRemovePreDbReturn = (id: string, name: string, after?: () => void) => {
    const run = () => {
      onRemovePreDbReturn(id);
      if (after) after();
    };
    if (onRequestConfirmDelete) {
      onRequestConfirmDelete({
        title: "Qaytarilgan mahsulotni olib tashlash",
        description: `Rostdan ham "${name}" qaytarishini olib tashlamoqchimisiz? Saqlangach u yana mijozga qaytib, ombordan kamayadi.`,
        confirmLabel: "Olib tashlash",
        onConfirm: run,
      });
    } else {
      run();
    }
  };

  const commitDeliverSheet = () => {
    if (!deliverSheet) return;
    const qtyNum = parseFloat(deliverSheet.qty);
    const priceNum = parseFloat(deliverSheet.unitPrice);
    if (!(qtyNum > 0)) {
      if (deliverSheet.existingIndex >= 0) {
        onRemoveDeliveredItem(deliverSheet.existingIndex);
      }
      setDeliverSheet(null);
      setSheetError(null);
      return;
    }
    if (deliverSheet.wh) {
      const maxQty = getMaxQtyInUnit(deliverSheet.wh, deliverSheet.availPieces, deliverSheet.unit);
      if (qtyNum > maxQty + 0.0001) {
        setSheetError(`Omborda ko'pi bilan ${maxQty} ${deliverSheet.unit} mavjud`);
        return;
      }
    }
    const cleanPrice = Number.isFinite(priceNum) && priceNum >= 0 ? priceNum : 0;
    const roundedQty = Math.round(qtyNum * 1000) / 1000;
    const roundedPrice = Math.round(cleanPrice * 100) / 100;
    if (deliverSheet.wh) {
      onSaveDeliveredItem({
        wh: deliverSheet.wh,
        unit: deliverSheet.unit,
        qty: roundedQty,
        unitPrice: roundedPrice,
        existingIndex: deliverSheet.existingIndex,
      });
    } else if (deliverSheet.existingIndex >= 0 && onUpdateDeliveredDirect) {
      onUpdateDeliveredDirect(deliverSheet.existingIndex, roundedQty, roundedPrice, deliverSheet.unit);
    }
    setDeliverSheet(null);
    setSheetError(null);
  };

  const openReturnDeliveredCard = (prod: NonNullable<Client['products']>[number]) => {
    if (disabled) return;
    setSheetError(null);
    const cur = returnsMap[prod.id];
    setReturnDeliveredSheet({
      product: prod,
      qty: typeof cur === 'number' && cur > 0 ? String(cur) : '1',
    });
  };

  const commitReturnDeliveredSheet = () => {
    if (!returnDeliveredSheet) return;
    const qtyNum = parseFloat(returnDeliveredSheet.qty);
    const maxQty = returnDeliveredSheet.product.quantity || 0;
    if (!(qtyNum > 0)) {
      onSaveDeliveredReturn(returnDeliveredSheet.product.id, 0);
      setReturnDeliveredSheet(null);
      setSheetError(null);
      return;
    }
    if (qtyNum > maxQty + 0.0001) {
      setSheetError(`Ko'pi bilan ${maxQty} ${returnDeliveredSheet.product.unit || 'dona'} qaytarish mumkin`);
      return;
    }
    onSaveDeliveredReturn(
      returnDeliveredSheet.product.id,
      Math.round(qtyNum * 1000) / 1000
    );
    setReturnDeliveredSheet(null);
    setSheetError(null);
  };

  const openReturnPreDbCard = (wh: WarehouseProduct) => {
    if (disabled) return;
    setSheetError(null);
    const existing = extraReturnByWhId.get(wh.id);
    if (existing) {
      setReturnPreDbSheet({
        wh,
        unit: existing.unit,
        qty: String(existing.quantity || 1),
        unitPrice: String(existing.unitPrice || 0),
        existingId: existing.id,
      });
      return;
    }
    const defaultUnit = wh.packageUnitName || wh.pieceUnitName || wh.baseUnit || 'dona';
    const defaultPrice = getSellingPriceForUnit(wh, defaultUnit);
    setReturnPreDbSheet({
      wh,
      unit: defaultUnit,
      qty: '1',
      unitPrice: String(defaultPrice),
      existingId: null,
    });
  };

  const openExtraReturnEditRow = (ret: ExtraReturnItem) => {
    if (disabled) return;
    setSheetError(null);
    const matchedWh = ret.warehouseId
      ? warehouseProducts.find((w) => w.id === ret.warehouseId) || null
      : null;
    setReturnPreDbSheet({
      wh: matchedWh,
      fallbackName: ret.name,
      unit: ret.unit || 'dona',
      qty: String(ret.quantity || 1),
      unitPrice: String(ret.unitPrice || 0),
      existingId: ret.id,
    });
  };

  const commitReturnPreDbSheet = () => {
    if (!returnPreDbSheet) return;
    const qtyNum = parseFloat(returnPreDbSheet.qty);
    const priceNum = parseFloat(returnPreDbSheet.unitPrice);
    if (!(qtyNum > 0)) {
      if (returnPreDbSheet.existingId) {
        onRemovePreDbReturn(returnPreDbSheet.existingId);
      }
      setReturnPreDbSheet(null);
      setSheetError(null);
      return;
    }
    const cleanPrice = Number.isFinite(priceNum) && priceNum >= 0 ? priceNum : 0;
    const roundedQty = Math.round(qtyNum * 1000) / 1000;
    const roundedPrice = Math.round(cleanPrice * 100) / 100;
    if (returnPreDbSheet.wh) {
      onSavePreDbReturn({
        wh: returnPreDbSheet.wh,
        unit: returnPreDbSheet.unit,
        qty: roundedQty,
        unitPrice: roundedPrice,
        existingId: returnPreDbSheet.existingId,
      });
    } else if (returnPreDbSheet.existingId && onUpdatePreDbDirect) {
      onUpdatePreDbDirect(returnPreDbSheet.existingId, roundedQty, roundedPrice, returnPreDbSheet.unit);
    }
    setReturnPreDbSheet(null);
    setSheetError(null);
  };

  const navigateTo = (next: MahsulotSubView) => {
    setSearchQuery('');
    setSheetError(null);
    onChangeSubView(next);
  };

  // Shared edit popup sheets (available from 'menu' AND marketplace sub-views)
  const renderEditSheets = () => (
    <>
      {deliverSheet && (
        <div
          className="fixed inset-0 z-[70] bg-black/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={commitDeliverSheet}
        >
          <div
            className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-3xl p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                {deliverSheet.wh?.brand && (
                  <div className="text-[11px] font-black uppercase text-rose-700">
                    {deliverSheet.wh.brand}
                  </div>
                )}
                <h3 className="text-base font-extrabold text-neutral-900 leading-snug">
                  {deliverSheet.wh
                    ? `${deliverSheet.wh.name} ${deliverSheet.wh.mark1 ? `(${deliverSheet.wh.mark1})` : ''}`
                    : deliverSheet.fallbackName || 'Mahsulot'}
                </h3>
                {deliverSheet.wh && (
                  <div className="text-xs text-neutral-500 mt-0.5 font-mono">
                    Omborda mavjud:{' '}
                    <strong className="text-emerald-700">
                      {formatNumber(
                        getMaxQtyInUnit(deliverSheet.wh, deliverSheet.availPieces, deliverSheet.unit)
                      )}{' '}
                      {deliverSheet.unit}
                    </strong>
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setDeliverSheet(null);
                  setSheetError(null);
                }}
                className="p-2 rounded-xl bg-neutral-100 text-neutral-600 cursor-pointer"
                aria-label="Bekor qilish"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {deliverSheet.wh?.packageUnitName && (deliverSheet.wh.piecesPerPackage || 1) > 1 && (
              <div className="grid grid-cols-2 gap-2">
                {[deliverSheet.wh.packageUnitName, deliverSheet.wh.pieceUnitName || 'dona'].map(
                  (u) => {
                    const active = deliverSheet.unit === u;
                    return (
                      <button
                        key={u}
                        type="button"
                        onClick={() => {
                          if (!deliverSheet.wh) return;
                          const newPrice = getSellingPriceForUnit(deliverSheet.wh, u);
                          const maxQ = getMaxQtyInUnit(deliverSheet.wh, deliverSheet.availPieces, u);
                          const curQ = parseFloat(deliverSheet.qty) || 1;
                          setDeliverSheet({
                            ...deliverSheet,
                            unit: u,
                            unitPrice: String(newPrice),
                            qty: String(Math.min(curQ, Math.max(0, maxQ))),
                          });
                          setSheetError(null);
                        }}
                        className={`py-2 rounded-xl border text-xs font-bold cursor-pointer ${
                          active
                            ? 'bg-rose-600 text-white border-rose-700'
                            : 'bg-neutral-50 text-neutral-700 border-neutral-200'
                        }`}
                      >
                        {u}
                      </button>
                    );
                  }
                )}
              </div>
            )}

            <div>
              <label className="block text-xs font-bold text-neutral-700 mb-1.5">
                Soni ({deliverSheet.unit})
              </label>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const cur = parseFloat(deliverSheet.qty) || 0;
                    const next = Math.max(0, Math.round((cur - 1) * 1000) / 1000);
                    setDeliverSheet({ ...deliverSheet, qty: String(next) });
                    setSheetError(null);
                  }}
                  className="w-12 h-12 rounded-xl bg-neutral-100 hover:bg-neutral-200 flex items-center justify-center text-neutral-800 cursor-pointer shrink-0"
                >
                  <Minus className="w-5 h-5" />
                </button>
                <input
                  type="number"
                  inputMode="decimal"
                  step="any"
                  min="0"
                  value={deliverSheet.qty}
                  onChange={(e) => {
                    setDeliverSheet({ ...deliverSheet, qty: e.target.value });
                    setSheetError(null);
                  }}
                  className="flex-1 h-12 rounded-xl border border-neutral-300 focus:border-rose-500 text-center font-mono text-lg font-extrabold outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    const maxQ = deliverSheet.wh
                      ? getMaxQtyInUnit(deliverSheet.wh, deliverSheet.availPieces, deliverSheet.unit)
                      : 1_000_000;
                    const cur = parseFloat(deliverSheet.qty) || 0;
                    const next = Math.min(maxQ, Math.round((cur + 1) * 1000) / 1000);
                    setDeliverSheet({ ...deliverSheet, qty: String(next) });
                    setSheetError(null);
                  }}
                  className="w-12 h-12 rounded-xl bg-rose-100 hover:bg-rose-200 flex items-center justify-center text-rose-800 cursor-pointer shrink-0"
                >
                  <Plus className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-neutral-700 mb-1.5">
                Narxi ($ / 1 {deliverSheet.unit})
              </label>
              <input
                type="number"
                inputMode="decimal"
                step="any"
                min="0"
                value={deliverSheet.unitPrice}
                onChange={(e) =>
                  setDeliverSheet({ ...deliverSheet, unitPrice: e.target.value })
                }
                className="w-full h-12 px-3 rounded-xl border border-neutral-300 focus:border-rose-500 font-mono text-lg font-extrabold outline-none"
              />
            </div>

            {sheetError && (
              <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-700">
                {sheetError}
              </div>
            )}

            <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-neutral-50 border border-neutral-200 text-sm">
              <span className="text-neutral-600 font-semibold">Jami summa:</span>
              <span className="font-mono font-extrabold text-neutral-900">
                {formatMoney(
                  Math.max(0, (parseFloat(deliverSheet.qty) || 0) * (parseFloat(deliverSheet.unitPrice) || 0))
                )}
              </span>
            </div>

            <div className="flex items-center gap-2 pt-1">
              {deliverSheet.existingIndex >= 0 && (
                <button
                  type="button"
                  onClick={() => {
                    const name = deliverSheet.wh
                      ? `${deliverSheet.wh.brand} - ${deliverSheet.wh.name}`
                      : deliverSheet.fallbackName || 'Mahsulot';
                    confirmRemoveDelivered(deliverSheet.existingIndex, name, () => {
                      setDeliverSheet(null);
                      setSheetError(null);
                    });
                  }}
                  className="h-12 px-4 rounded-xl border border-rose-200 bg-rose-50 text-rose-700 text-sm font-bold cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={commitDeliverSheet}
                className="flex-1 h-12 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-extrabold shadow-sm cursor-pointer"
              >
                Saqlash / Yopish
              </button>
            </div>
          </div>
        </div>
      )}

      {returnDeliveredSheet && (
        <div
          className="fixed inset-0 z-[70] bg-black/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={commitReturnDeliveredSheet}
        >
          <div
            className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-3xl p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-base font-extrabold text-neutral-900">
                  {returnDeliveredSheet.product.name}
                </h3>
                <div className="text-xs text-neutral-500 mt-0.5 font-mono">
                  Oldin berilgan: {returnDeliveredSheet.product.quantity}{' '}
                  {returnDeliveredSheet.product.unit || 'dona'} •{' '}
                  {formatMoney(returnDeliveredSheet.product.unitPrice || 0)}
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setReturnDeliveredSheet(null);
                  setSheetError(null);
                }}
                className="p-2 rounded-xl bg-neutral-100 text-neutral-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-bold text-neutral-700">
                  Qaytariladigan soni
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setReturnDeliveredSheet({
                      ...returnDeliveredSheet,
                      qty: String(returnDeliveredSheet.product.quantity || 0),
                    });
                    setSheetError(null);
                  }}
                  className="text-xs font-bold text-amber-700 hover:underline cursor-pointer"
                >
                  Barchasi ({returnDeliveredSheet.product.quantity})
                </button>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const cur = parseFloat(returnDeliveredSheet.qty) || 0;
                    setReturnDeliveredSheet({
                      ...returnDeliveredSheet,
                      qty: String(Math.max(0, Math.round((cur - 1) * 1000) / 1000)),
                    });
                    setSheetError(null);
                  }}
                  className="w-12 h-12 rounded-xl bg-neutral-100 flex items-center justify-center cursor-pointer shrink-0"
                >
                  <Minus className="w-5 h-5" />
                </button>
                <input
                  type="number"
                  inputMode="decimal"
                  step="any"
                  min="0"
                  value={returnDeliveredSheet.qty}
                  onChange={(e) => {
                    setReturnDeliveredSheet({ ...returnDeliveredSheet, qty: e.target.value });
                    setSheetError(null);
                  }}
                  className="flex-1 h-12 rounded-xl border border-neutral-300 focus:border-amber-500 text-center font-mono text-lg font-extrabold outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    const maxQ = returnDeliveredSheet.product.quantity || 0;
                    const cur = parseFloat(returnDeliveredSheet.qty) || 0;
                    setReturnDeliveredSheet({
                      ...returnDeliveredSheet,
                      qty: String(Math.min(maxQ, Math.round((cur + 1) * 1000) / 1000)),
                    });
                    setSheetError(null);
                  }}
                  className="w-12 h-12 rounded-xl bg-amber-100 flex items-center justify-center text-amber-800 cursor-pointer shrink-0"
                >
                  <Plus className="w-5 h-5" />
                </button>
              </div>
            </div>

            {sheetError && (
              <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-700">
                {sheetError}
              </div>
            )}

            <div className="flex items-center gap-2">
              {Number(returnsMap[returnDeliveredSheet.product.id] || 0) > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    confirmRemoveDeliveredReturn(
                      returnDeliveredSheet.product.id,
                      returnDeliveredSheet.product.name,
                      () => {
                        setReturnDeliveredSheet(null);
                        setSheetError(null);
                      }
                    )
                  }
                  className="h-12 px-4 rounded-xl border border-rose-200 bg-rose-50 text-rose-700 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={commitReturnDeliveredSheet}
                className="flex-1 h-12 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-sm font-extrabold shadow-sm cursor-pointer"
              >
                Saqlash / Yopish
              </button>
            </div>
          </div>
        </div>
      )}

      {returnPreDbSheet && (
        <div
          className="fixed inset-0 z-[70] bg-black/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={commitReturnPreDbSheet}
        >
          <div
            className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-3xl p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                {returnPreDbSheet.wh?.brand && (
                  <div className="text-[11px] font-black uppercase text-orange-700">
                    {returnPreDbSheet.wh.brand}
                  </div>
                )}
                <h3 className="text-base font-extrabold text-neutral-900">
                  {returnPreDbSheet.wh?.name || returnPreDbSheet.fallbackName || 'Mahsulot'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setReturnPreDbSheet(null)}
                className="p-2 rounded-xl bg-neutral-100 text-neutral-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {returnPreDbSheet.wh?.packageUnitName && (returnPreDbSheet.wh.piecesPerPackage || 1) > 1 && (
              <div className="grid grid-cols-2 gap-2">
                {[returnPreDbSheet.wh.packageUnitName, returnPreDbSheet.wh.pieceUnitName || 'dona'].map(
                  (u) => (
                    <button
                      key={u}
                      type="button"
                      onClick={() => {
                        if (!returnPreDbSheet.wh) return;
                        setReturnPreDbSheet({
                          ...returnPreDbSheet,
                          unit: u,
                          unitPrice: String(getSellingPriceForUnit(returnPreDbSheet.wh, u)),
                        });
                      }}
                      className={`py-2 rounded-xl border text-xs font-bold cursor-pointer ${
                        returnPreDbSheet.unit === u
                          ? 'bg-orange-600 text-white border-orange-700'
                          : 'bg-neutral-50 text-neutral-700 border-neutral-200'
                      }`}
                    >
                      {u}
                    </button>
                  )
                )}
              </div>
            )}

            <div>
              <label className="block text-xs font-bold text-neutral-700 mb-1.5">
                Qaytariladigan soni ({returnPreDbSheet.unit})
              </label>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const cur = parseFloat(returnPreDbSheet.qty) || 0;
                    setReturnPreDbSheet({
                      ...returnPreDbSheet,
                      qty: String(Math.max(0, Math.round((cur - 1) * 1000) / 1000)),
                    });
                  }}
                  className="w-12 h-12 rounded-xl bg-neutral-100 flex items-center justify-center cursor-pointer shrink-0"
                >
                  <Minus className="w-5 h-5" />
                </button>
                <input
                  type="number"
                  inputMode="decimal"
                  step="any"
                  min="0"
                  value={returnPreDbSheet.qty}
                  onChange={(e) =>
                    setReturnPreDbSheet({ ...returnPreDbSheet, qty: e.target.value })
                  }
                  className="flex-1 h-12 rounded-xl border border-neutral-300 focus:border-orange-500 text-center font-mono text-lg font-extrabold outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    const cur = parseFloat(returnPreDbSheet.qty) || 0;
                    setReturnPreDbSheet({
                      ...returnPreDbSheet,
                      qty: String(Math.round((cur + 1) * 1000) / 1000),
                    });
                  }}
                  className="w-12 h-12 rounded-xl bg-orange-100 flex items-center justify-center text-orange-800 cursor-pointer shrink-0"
                >
                  <Plus className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-neutral-700 mb-1.5">
                Narxi ($ / 1 {returnPreDbSheet.unit})
              </label>
              <input
                type="number"
                inputMode="decimal"
                step="any"
                min="0"
                value={returnPreDbSheet.unitPrice}
                onChange={(e) =>
                  setReturnPreDbSheet({ ...returnPreDbSheet, unitPrice: e.target.value })
                }
                className="w-full h-12 px-3 rounded-xl border border-neutral-300 focus:border-orange-500 font-mono text-lg font-extrabold outline-none"
              />
            </div>

            <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-neutral-50 border border-neutral-200 text-sm">
              <span className="text-neutral-600 font-semibold">Jami summa:</span>
              <span className="font-mono font-extrabold text-neutral-900">
                {formatMoney(
                  Math.max(0, (parseFloat(returnPreDbSheet.qty) || 0) * (parseFloat(returnPreDbSheet.unitPrice) || 0))
                )}
              </span>
            </div>

            <div className="flex items-center gap-2">
              {returnPreDbSheet.existingId && (
                <button
                  type="button"
                  onClick={() =>
                    confirmRemovePreDbReturn(
                      returnPreDbSheet.existingId!,
                      returnPreDbSheet.wh?.name || returnPreDbSheet.fallbackName || 'Mahsulot',
                      () => setReturnPreDbSheet(null)
                    )
                  }
                  className="h-12 px-4 rounded-xl border border-rose-200 bg-rose-50 text-rose-700 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={commitReturnPreDbSheet}
                className="flex-1 h-12 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-sm font-extrabold shadow-sm cursor-pointer"
              >
                Saqlash / Yopish
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );

  // --- SUB-VIEW 1: MAIN 2 BUTTONS + LISTS ---
  if (subView === 'menu') {
    const directReturnRows = Object.entries(returnsMap)
      .filter(([, q]) => (typeof q === 'number' ? q > 0 : Number(q) > 0))
      .map(([productId, qty]) => {
        const prod = clientProducts.find((p) => p.id === productId);
        const numQty = typeof qty === 'number' ? qty : Number(qty);
        const unitPrice = prod?.unitPrice || 0;
        return {
          kind: 'direct' as const,
          key: `dir_${productId}`,
          productId,
          prod,
          name: prod?.name || 'Mahsulot',
          qty: numQty,
          unit: prod?.unit || 'dona',
          total: Math.round(numQty * unitPrice * 100) / 100,
        };
      });

    const extraReturnRows = extraReturns
      .filter((r) => r.name.trim() !== '' && (typeof r.quantity === 'number' ? r.quantity > 0 : Number(r.quantity) > 0))
      .map((r) => {
        const numQty = typeof r.quantity === 'number' ? r.quantity : Number(r.quantity);
        const unitPrice = typeof r.unitPrice === 'number' ? r.unitPrice : Number(r.unitPrice) || 0;
        return {
          kind: 'extra' as const,
          key: `ext_${r.id}`,
          item: r,
          name: r.name,
          qty: numQty,
          unit: r.unit || 'dona',
          total: Math.round(numQty * unitPrice * 100) / 100,
        };
      });

    const allReturnRows = [...directReturnRows, ...extraReturnRows];

    return (
      <div className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <button
            type="button"
            onClick={() => navigateTo('deliver')}
            className="group relative flex flex-col items-start justify-between gap-4 p-5 rounded-2xl bg-gradient-to-br from-rose-600 to-rose-700 hover:from-rose-700 hover:to-rose-800 text-white shadow-md transition active:scale-[0.99] cursor-pointer text-left min-h-[140px]"
          >
            <div className="w-12 h-12 rounded-2xl bg-white/15 flex items-center justify-center">
              <PackagePlus className="w-6 h-6 text-white" />
            </div>
            <div>
              <div className="text-lg font-extrabold font-display leading-snug">
                Mahsulot berish
              </div>
              <div className="text-xs text-rose-100 mt-1">
                {validSelectedProducts.length > 0
                  ? `${validSelectedProducts.length} ta tanlangan • ${formatMoney(totalDeliveredSum)}`
                  : "Ombordagi mahsulotlardan tanlash"}
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => navigateTo('return_menu')}
            className="group relative flex flex-col items-start justify-between gap-4 p-5 rounded-2xl bg-gradient-to-br from-amber-500 to-orange-600 hover:from-amber-600 hover:to-orange-700 text-white shadow-md transition active:scale-[0.99] cursor-pointer text-left min-h-[140px]"
          >
            <div className="w-12 h-12 rounded-2xl bg-white/15 flex items-center justify-center">
              <RotateCcw className="w-6 h-6 text-white" />
            </div>
            <div>
              <div className="text-lg font-extrabold font-display leading-snug">
                Mahsulot qaytarish
              </div>
              <div className="text-xs text-amber-50 mt-1">
                {totalReturnCount > 0
                  ? `${totalReturnCount} birlik • ${formatMoney(totalReturnValue)}`
                  : "Oldingi yoki bazadan oldingi mahsulotlar"}
              </div>
            </div>
          </button>
        </div>

        {/* Berilgan mahsulotlar list with Tahrirlash & Olib tashlash */}
        {validSelectedProducts.length > 0 && (
          <div className="rounded-2xl border border-rose-200 bg-rose-50/40 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-extrabold text-rose-900">
                Berilgan mahsulotlar ({validSelectedProducts.length})
              </span>
              <span className="font-mono font-extrabold text-rose-700">
                {formatMoney(totalDeliveredSum)}
              </span>
            </div>
            <div className="divide-y divide-rose-100">
              {selectedProducts.map((p, idx) => {
                if (!p.name.trim() || !(p.quantity > 0)) return null;
                return (
                  <div
                    key={p.id || idx}
                    className="py-2.5 flex items-center justify-between gap-2 flex-wrap text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-bold text-neutral-900 break-words leading-snug">
                        {p.name}
                      </div>
                      <div className="text-[11px] font-mono text-neutral-600 mt-0.5">
                        {p.quantity} {p.unit} •{' '}
                        <strong className="text-rose-700">
                          {formatMoney(p.totalPrice ?? p.quantity * p.unitPrice)}
                        </strong>
                      </div>
                    </div>
                    {!disabled && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => openDeliveredEditRow(p, idx)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-neutral-200 hover:border-rose-400 text-[11px] font-bold text-neutral-700 hover:text-rose-700 cursor-pointer min-h-[32px]"
                        >
                          <Pencil className="w-3 h-3" />
                          <span>Tahrirlash</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => confirmRemoveDelivered(idx, p.name)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-rose-200 hover:bg-rose-100 text-[11px] font-bold text-rose-700 cursor-pointer min-h-[32px]"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>Olib tashlash</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Qaytarilgan mahsulotlar list with Tahrirlash & Olib tashlash */}
        {allReturnRows.length > 0 && (
          <div className="rounded-2xl border border-amber-200 bg-amber-50/50 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-extrabold text-amber-900">
                Qaytarilgan mahsulotlar ({allReturnRows.length})
              </span>
              <span className="font-mono font-extrabold text-amber-800">
                -{formatMoney(totalReturnValue)}
              </span>
            </div>
            <div className="divide-y divide-amber-200/70">
              {allReturnRows.map((row) => (
                <div
                  key={row.key}
                  className="py-2.5 flex items-center justify-between gap-2 flex-wrap text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="font-bold text-neutral-900 break-words leading-snug">
                      {row.name}
                    </div>
                    <div className="text-[11px] font-mono text-neutral-600 mt-0.5">
                      {row.qty} {row.unit} •{' '}
                      <strong className="text-amber-800">-{formatMoney(row.total)}</strong>
                    </div>
                  </div>
                  {!disabled && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          if (row.kind === 'direct' && row.prod) {
                            openReturnDeliveredCard(row.prod);
                          } else if (row.kind === 'extra') {
                            openExtraReturnEditRow(row.item);
                          }
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-neutral-200 hover:border-amber-400 text-[11px] font-bold text-neutral-700 hover:text-amber-800 cursor-pointer min-h-[32px]"
                      >
                        <Pencil className="w-3 h-3" />
                        <span>Tahrirlash</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (row.kind === 'direct') {
                            confirmRemoveDeliveredReturn(row.productId, row.name);
                          } else {
                            confirmRemovePreDbReturn(row.item.id, row.name);
                          }
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-rose-200 hover:bg-rose-100 text-[11px] font-bold text-rose-700 cursor-pointer min-h-[32px]"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Olib tashlash</span>
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {renderEditSheets()}
      </div>
    );
  }

  // --- SUB-VIEW 2: RETURN MENU (2 BUTTONS) ---
  if (subView === 'return_menu') {
    const directCount = Object.values(returnsMap).reduce<number>(
      (s, v) => s + (typeof v === 'number' && v > 0 ? v : 0),
      0
    );
    const preDbCount = extraReturns.reduce<number>(
      (s, r) => s + (typeof r.quantity === 'number' && r.quantity > 0 ? r.quantity : 0),
      0
    );
    return (
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => navigateTo('menu')}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-neutral-100 hover:bg-neutral-200 text-neutral-800 text-xs font-bold cursor-pointer min-h-[40px]"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Ortga</span>
          </button>
          <span className="text-sm font-extrabold text-neutral-900">Mahsulot qaytarish</span>
        </div>

        <div className="grid grid-cols-1 gap-3">
          <button
            type="button"
            onClick={() => navigateTo('return_delivered')}
            className="flex items-center gap-4 p-4 rounded-2xl border border-amber-200 bg-amber-50/60 hover:bg-amber-100/70 text-left transition cursor-pointer min-h-[84px]"
          >
            <div className="w-11 h-11 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0">
              <PackageMinus className="w-5 h-5" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-extrabold text-neutral-900 leading-snug">
                Oldin berilgan mahsulotlardan qaytarib olish
              </div>
              <div className="text-xs text-neutral-600 mt-0.5">
                {directCount > 0
                  ? `${directCount} birlik tanlangan`
                  : `${clientProducts.length} ta mahsulot mavjud`}
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => navigateTo('return_pre_db')}
            className="flex items-center gap-4 p-4 rounded-2xl border border-orange-200 bg-orange-50/60 hover:bg-orange-100/70 text-left transition cursor-pointer min-h-[84px]"
          >
            <div className="w-11 h-11 rounded-xl bg-orange-500 text-white flex items-center justify-center shrink-0">
              <Package className="w-5 h-5" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-extrabold text-neutral-900 leading-snug">
                Baza ochilishidan oldingi berilgan mahsulotlardan tanlab olish
              </div>
              <div className="text-xs text-neutral-600 mt-0.5">
                {preDbCount > 0
                  ? `${preDbCount} birlik tanlangan`
                  : `${warehouseProducts.length} ta mahsulotdan tanlash`}
              </div>
            </div>
          </button>
        </div>
      </div>
    );
  }

  // --- SUB-VIEW 3: DELIVER MARKETPLACE GRID ---
  if (subView === 'deliver') {
    return (
      <div className="space-y-3">
        <div className="sticky -top-4 sm:-top-5 z-20 -mx-4 sm:-mx-5 px-4 sm:px-5 pt-4 sm:pt-5 pb-3 bg-neutral-50/95 backdrop-blur-xs border-b border-neutral-200/80 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => navigateTo('menu')}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-neutral-100 hover:bg-neutral-200 text-neutral-800 text-xs font-bold cursor-pointer min-h-[40px] shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Ortga</span>
          </button>
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              placeholder="Mahsulot qidirish..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-8 py-2 rounded-xl bg-neutral-50 border border-neutral-200 focus:bg-white focus:border-rose-500 text-sm outline-none min-h-[40px]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
          {filteredDeliverWarehouse.length === 0 ? (
            <div className="col-span-full py-10 text-center text-sm text-neutral-500">
              Mahsulot topilmadi
            </div>
          ) : (
            filteredDeliverWarehouse.map((wh) => {
              const availPieces = getRemainingPiecesForWh(wh.id);
              const isOutOfStock = availPieces <= 0;
              const piecesPerPkg = wh.piecesPerPackage && wh.piecesPerPackage > 1 ? wh.piecesPerPackage : 1;
              const pkgCount = piecesPerPkg > 1 ? Math.floor(availPieces / piecesPerPkg) : 0;

              return (
                <button
                  key={wh.id}
                  type="button"
                  disabled={isOutOfStock || disabled}
                  onClick={() => openDeliverCard(wh)}
                  className={`relative flex flex-col justify-between p-3 rounded-2xl border text-left transition cursor-pointer min-h-[124px] ${
                    isOutOfStock
                      ? 'bg-neutral-50 border-neutral-200 opacity-50 cursor-not-allowed'
                      : 'bg-white border-neutral-200 hover:border-rose-300 hover:shadow-xs active:scale-[0.98]'
                  }`}
                >
                  <div className="w-full h-12 rounded-xl bg-gradient-to-br from-neutral-100 to-rose-50/70 flex items-center justify-center mb-2 relative overflow-hidden">
                    <Package className="w-6 h-6 text-neutral-400" />
                    {wh.brand && (
                      <span className="absolute bottom-1 left-1.5 text-[9px] font-black uppercase tracking-wide text-rose-700 bg-white/85 px-1.5 py-0.5 rounded max-w-[90%] truncate">
                        {wh.brand}
                      </span>
                    )}
                  </div>

                  <div className="space-y-1 flex-1 flex flex-col justify-between">
                    <div className="text-xs font-extrabold text-neutral-900 leading-snug line-clamp-2">
                      {wh.name} {wh.mark1 ? `(${wh.mark1})` : ''}
                    </div>
                    <div className="text-[11px] font-mono text-neutral-600 pt-1">
                      Mavjud:{' '}
                      <strong className={availPieces > 0 ? 'text-emerald-700' : 'text-rose-600'}>
                        {formatNumber(availPieces)}
                      </strong>{' '}
                      {wh.pieceUnitName || 'dona'}
                      {wh.packageUnitName && pkgCount > 0 ? ` (${pkgCount} ${wh.packageUnitName})` : ''}
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>

        {renderEditSheets()}
      </div>
    );
  }

  // --- SUB-VIEW 4: RETURN FROM PREVIOUSLY DELIVERED PRODUCTS ---
  if (subView === 'return_delivered') {
    return (
      <div className="space-y-3">
        <div className="sticky -top-4 sm:-top-5 z-20 -mx-4 sm:-mx-5 px-4 sm:px-5 pt-4 sm:pt-5 pb-3 bg-neutral-50/95 backdrop-blur-xs border-b border-neutral-200/80 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => navigateTo('return_menu')}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-neutral-100 hover:bg-neutral-200 text-neutral-800 text-xs font-bold cursor-pointer min-h-[40px] shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Ortga</span>
          </button>
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              placeholder="Berilgan mahsulot qidirish..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-8 py-2 rounded-xl bg-white border border-neutral-200 focus:border-amber-500 text-sm outline-none min-h-[40px]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
          {filteredClientProducts.length === 0 ? (
            <div className="col-span-full py-10 text-center text-sm text-neutral-500">
              Oldin berilgan mahsulotlar topilmadi
            </div>
          ) : (
            filteredClientProducts.map((prod) => {
              const retQty = Number(returnsMap[prod.id] || 0);
              const isSelected = retQty > 0;
              return (
                <button
                  key={prod.id}
                  type="button"
                  disabled={disabled}
                  onClick={() => openReturnDeliveredCard(prod)}
                  className={`relative flex flex-col justify-between p-3 rounded-2xl border text-left transition cursor-pointer min-h-[120px] ${
                    isSelected
                      ? 'bg-amber-50/80 border-amber-500 ring-2 ring-amber-100 shadow-xs'
                      : 'bg-white border-neutral-200 hover:border-amber-300'
                  }`}
                >
                  {isSelected && (
                    <span className="absolute -top-2 -right-2 min-w-[28px] h-7 px-2 rounded-full bg-amber-600 text-white text-xs font-extrabold font-mono flex items-center justify-center shadow-md border-2 border-white">
                      {retQty}
                    </span>
                  )}
                  <div className="w-full h-11 rounded-xl bg-amber-50 flex items-center justify-center mb-2">
                    <PackageMinus className={`w-5 h-5 ${isSelected ? 'text-amber-700' : 'text-amber-400'}`} />
                  </div>
                  <div className="space-y-1 flex-1 flex flex-col justify-between">
                    <div className="text-xs font-extrabold text-neutral-900 leading-snug line-clamp-2">
                      {prod.name}
                    </div>
                    <div className="text-[11px] font-mono text-neutral-600">
                      Berilgan: <strong>{prod.quantity}</strong> {prod.unit || 'dona'}
                      <div className="text-amber-700 font-bold">{formatMoney(prod.unitPrice || 0)}</div>
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>

        {renderEditSheets()}
      </div>
    );
  }

  // --- SUB-VIEW 5: RETURN PRE-DB PRODUCTS (WAREHOUSE LIST) ---
  return (
    <div className="space-y-3">
      <div className="sticky -top-4 sm:-top-5 z-20 -mx-4 sm:-mx-5 px-4 sm:px-5 pt-4 sm:pt-5 pb-3 bg-neutral-50/95 backdrop-blur-xs border-b border-neutral-200/80 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => navigateTo('return_menu')}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-neutral-100 hover:bg-neutral-200 text-neutral-800 text-xs font-bold cursor-pointer min-h-[40px] shrink-0"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Ortga</span>
        </button>
        <div className="relative flex-1 min-w-0">
          <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            placeholder="Mahsulot qidirish..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-9 pr-8 py-2 rounded-xl bg-white border border-neutral-200 focus:border-orange-500 text-sm outline-none min-h-[40px]"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-700 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
        {filteredPreDbWarehouse.length === 0 ? (
          <div className="col-span-full py-10 text-center text-sm text-neutral-500">
            Mahsulot topilmadi
          </div>
        ) : (
          filteredPreDbWarehouse.map((wh) => {
            const existing = extraReturnByWhId.get(wh.id);
            const qty = existing && typeof existing.quantity === 'number' ? existing.quantity : 0;
            return (
              <button
                key={wh.id}
                type="button"
                disabled={disabled}
                onClick={() => openReturnPreDbCard(wh)}
                className={`relative flex flex-col justify-between p-3 rounded-2xl border text-left transition cursor-pointer min-h-[120px] ${
                  existing
                    ? 'bg-orange-50/80 border-orange-500 ring-2 ring-orange-100 shadow-xs'
                    : 'bg-white border-neutral-200 hover:border-orange-300'
                }`}
              >
                {existing && qty > 0 && (
                  <span className="absolute -top-2 -right-2 min-w-[28px] h-7 px-2 rounded-full bg-orange-600 text-white text-xs font-extrabold font-mono flex items-center justify-center shadow-md border-2 border-white">
                    {qty}
                  </span>
                )}
                <div className="w-full h-11 rounded-xl bg-orange-50 flex items-center justify-center mb-2 relative">
                  <Package className={`w-5 h-5 ${existing ? 'text-orange-700' : 'text-orange-400'}`} />
                  {wh.brand && (
                    <span className="absolute bottom-1 left-1.5 text-[9px] font-black uppercase text-orange-700 bg-white/85 px-1.5 py-0.5 rounded max-w-[90%] truncate">
                      {wh.brand}
                    </span>
                  )}
                </div>
                <div className="space-y-1 flex-1 flex flex-col justify-between">
                  <div className="text-xs font-extrabold text-neutral-900 leading-snug line-clamp-2">
                    {wh.name} {wh.mark1 ? `(${wh.mark1})` : ''}
                  </div>
                  <div className="text-[11px] font-mono text-neutral-600">
                    Zaxira: <strong>{formatNumber(getAvailablePiecesForWh(wh.id))}</strong>{' '}
                    {wh.pieceUnitName || 'dona'}
                  </div>
                </div>
              </button>
            );
          })
        )}
      </div>

      {renderEditSheets()}
    </div>
  );
};
