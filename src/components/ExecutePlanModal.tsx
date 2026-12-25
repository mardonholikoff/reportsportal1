import React, { useState, useMemo, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { guardOfflineMutation } from '../utils/offlineGuard';
import {
  DailyPlanItem,
  PlanActionType,
  FinancialMethodType,
  FinancialPaymentSplit,
  ProductItem,
  Client,
  WarehouseProduct,
  DeliveryPaymentInfo,
  DeliveryPaymentType,
} from '../types';
import { formatMoney, formatDateDMY, formatNumber } from '../utils/format';
import { NakladnayaSheet } from './NakladnayaSheet';
import {
  storageService,
  getPlanSoldProductsData,
  getPlanFinancialActionData,
  getPlanDateKey,
  getClosedDateKey,
} from '../services/storage';
import {
  convertQuantityToPieces,
  buildWarehouseProductChronology,
  buildWarehouseChronologyMap,
  resolveWarehouseProductIntakeDate,
  isMatchingWarehouseProduct,
} from '../utils/warehouseChronology';
import {
  sanitizeDecimalInputStr,
  sanitizeNonNegativeNumber,
  sanitizeFiniteNumber,
} from '../utils/inputSanitizers';
import { matchesWarehouseProductSearch } from '../utils/searchMatch';
import {
  X,
  ArrowLeft,
  CreditCard,
  Package,
  Pencil,
  Trash2,
  FileCheck,
  Lock,
  Search,
  RotateCcw,
  ChevronDown,
  BellRing,
  Calendar,
  AlertTriangle,
  FileText,
  Wallet,
  Percent,
  DollarSign,
  CheckCircle2,
  Save,
  Phone,
  Check,
  XCircle,
} from 'lucide-react';
import {
  PlanActionPart,
  combinePlanActionParts,
  formatPlannedActionText,
  getPlanActionPartDoneLabel,
  getPlanActionPartLabel,
  getPlanDoneParts,
  getPlanRealNote,
  getPlannedActionParts,
} from '../utils/planActionHelpers';
import { YukXatiData, extractYukXatiData } from '../utils/yukXatiPdf';
import {
  FIVE_PAYMENT_METHODS,
  MahsulotSubView,
  MahsulotTabView,
  PaymentMethodEntryModal,
  PaymentMethodsBlock,
  getPaymentMethodLabel,
  isUsdPaymentMethod,
  normalizeLegacyMethod,
} from './ExecutePlanPosViews';

interface Props {
  planItem: DailyPlanItem | null;
  isOpen: boolean;
  onClose: () => void;
  onSaveReport: (
    planItemId: string,
    report: {
      actionDone: PlanActionType;
      financialAction?: {
        method: FinancialMethodType;
        methodLabel: string;
        amount: number;
        amountUzs?: number;
        exchangeRate?: number;
        currency?: string;
        note?: string;
        splits?: FinancialPaymentSplit[];
      };
      productsDelivered?: ProductItem[];
      deliveryPayment?: DeliveryPaymentInfo;
      productsReturned?: Array<{
        productId: string;
        name: string;
        unit: string;
        quantity: number;
        unitPrice?: number;
        warehouseId?: string;
      }>;
      replaceReturnedProducts?: boolean;
      reportNote?: string;
    },
    closeAfterSave?: boolean,
    closeDate?: string
  ) => void;
  onCloseWithoutAction?: (
    planItemId: string,
    reason: string,
    closeDate?: string,
    actionDoneOverride?: PlanActionType | null
  ) => void;
  onUpdatePlannedDetails?: (
    planItemId: string,
    updates: {
      plannedAction: PlanActionType;
      plannedAmount?: number;
      planNote?: string;
    }
  ) => void;
  onSaveReminder?: (data: {
    clientId: string;
    planId?: string;
    reminderDate: string;
    note: string;
  }) => void;
  onUpdateSoldProducts?: (
    planItemId: string,
    data: {
      productsDelivered: ProductItem[];
      deliveryPayment: DeliveryPaymentInfo;
      reportNote?: string;
    },
    closeAfterSave?: boolean,
    closeDate?: string
  ) => void;
  initialEditSoldProducts?: boolean;
  onUpdateFinancialAction?: (
    planItemId: string,
    data: {
      financialAction: NonNullable<DailyPlanItem['financialAction']>;
      reportNote?: string;
    },
    closeAfterSave?: boolean,
    closeDate?: string
  ) => void;
  initialEditFinancialAction?: boolean;
  onQuickReopen?: (planItemId: string) => void;
  client?: Client | null;
  warehouseProducts?: WarehouseProduct[];
  userRole?: 'admin' | 'agent';
}

type PosTab = 'mahsulot' | 'tolov' | 'nakladnoy';

const createEmptyMethodAmounts = (): Partial<Record<FinancialMethodType, number | ''>> => ({
  naqd_valyuta: '',
  naqd_som: '',
  qr_otkazma: '',
  bank_otkazma: '',
  karta_otkazma: '',
});

export interface ExtraReturnItem {
  id: string;
  warehouseId: string;
  name: string;
  unit: string;
  quantity: number | '';
  unitPrice: number | '';
  totalPrice: number;
}

export interface WarehouseProductSearchSelectProps {
  products: WarehouseProduct[];
  selectedId: string;
  onSelect: (warehouseId: string) => void;
  disabled?: boolean;
  placeholder?: string;
  allowClearManual?: boolean;
  disallowOutOfStock?: boolean;
  availablePiecesMap?: Record<string, number>;
}

export const WarehouseProductSearchSelect: React.FC<WarehouseProductSearchSelectProps> = ({
  products,
  selectedId,
  onSelect,
  disabled,
  placeholder = "Ombordagi mahsulotni qidiring (3 ta so'z orqali: brend, nom, marka)...",
  allowClearManual = false,
  disallowOutOfStock = false,
  availablePiecesMap,
}) => {
  const [query, setQuery] = useState('');
  const [isOpen, setIsOpen] = useState(false);
  const [isSelectedPriceRevealed, setIsSelectedPriceRevealed] = useState(false);
  const [revealedDropdownPrices, setRevealedDropdownPrices] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setIsSelectedPriceRevealed(false);
  }, [selectedId]);

  const selectedProduct = useMemo(
    () => products.find((p) => p.id === selectedId),
    [products, selectedId]
  );

  const getEffectiveStock = (wh: WarehouseProduct): number => {
    if (availablePiecesMap && availablePiecesMap[wh.id] !== undefined) {
      return Math.max(0, availablePiecesMap[wh.id]);
    }
    return Math.max(0, wh.totalPieces || 0);
  };

  const filteredProducts = useMemo(() => {
    const trimmedQuery = query.trim();
    const matches = !trimmedQuery
      ? [...products]
      : products.filter((wh) => matchesWarehouseProductSearch(wh, trimmedQuery));

    if (disallowOutOfStock) {
      matches.sort((a, b) => {
        const aStock =
          availablePiecesMap && availablePiecesMap[a.id] !== undefined
            ? availablePiecesMap[a.id]
            : a.totalPieces || 0;
        const bStock =
          availablePiecesMap && availablePiecesMap[b.id] !== undefined
            ? availablePiecesMap[b.id]
            : b.totalPieces || 0;
        return (bStock > 0 ? 1 : 0) - (aStock > 0 ? 1 : 0);
      });
    }

    return !trimmedQuery ? matches.slice(0, 60) : matches;
  }, [products, query, disallowOutOfStock, availablePiecesMap]);

  if (selectedProduct && !isOpen) {
    const minSellPrice =
      selectedProduct.minSellingPrice !== undefined
        ? selectedProduct.minSellingPrice
        : selectedProduct.price || 0;
    const minUnitLabel =
      (selectedProduct.minSellingPricingUnitType || selectedProduct.pricingUnitType) === 'package' &&
      selectedProduct.packageUnitName
        ? selectedProduct.packageUnitName
        : selectedProduct.pieceUnitName || 'dona';

    return (
      <div className="p-3 sm:p-2.5 rounded-xl border border-rose-200 bg-rose-50/50 space-y-2 sm:space-y-1.5">
        <div className="font-bold text-sm sm:text-xs text-neutral-900 leading-snug whitespace-normal break-words">
          <span className="text-rose-700 uppercase font-black mr-1">[{selectedProduct.brand}]</span>
          {selectedProduct.name} {selectedProduct.mark1 ? `(${selectedProduct.mark1})` : ''}
        </div>
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="text-xs sm:text-[10px] text-neutral-600 flex items-center flex-wrap gap-x-2 gap-y-1 font-mono leading-tight">
            <span>
              Zaxira: <strong className="text-neutral-900">{getEffectiveStock(selectedProduct)}</strong>{' '}
              {selectedProduct.pieceUnitName || 'dona'}
            </span>
            <span>•</span>
            <span>
              Min:{' '}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setIsSelectedPriceRevealed((prev) => !prev);
                }}
                title="Ko'rish uchun ustiga bosing"
                className={`inline-flex items-center px-2 py-1 sm:px-1.5 sm:py-0.5 rounded bg-emerald-100/70 font-bold text-emerald-800 transition cursor-pointer ${
                  isSelectedPriceRevealed ? 'blur-none' : 'blur-xs select-none'
                }`}
              >
                {minSellPrice} USD / 1 {minUnitLabel}
              </button>
            </span>
          </div>
          {!disabled && (
            <div className="flex items-center gap-1.5 shrink-0 ml-auto">
              <button
                type="button"
                onClick={() => {
                  setIsOpen(true);
                  setQuery('');
                }}
                className="px-3 py-1.5 sm:px-2.5 sm:py-1 text-xs sm:text-[11px] font-bold text-rose-700 bg-white hover:bg-rose-100 rounded-lg border border-rose-200 transition cursor-pointer shadow-2xs min-h-[38px] sm:min-h-0"
              >
                O&apos;zgartirish
              </button>
              {allowClearManual && (
                <button
                  type="button"
                  onClick={() => {
                    onSelect('');
                    setIsOpen(false);
                    setQuery('');
                  }}
                  title="Tanlovni bekor qilish (Qo'lda yozish)"
                  className="px-3 py-1.5 sm:px-2 sm:py-1 text-xs sm:text-[11px] font-bold text-neutral-600 bg-white hover:bg-neutral-100 rounded-lg border border-neutral-200 transition cursor-pointer min-h-[38px] sm:min-h-0"
                >
                  ✕
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="relative space-y-1">
      <div className="relative flex items-center">
        <Search className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          disabled={disabled}
          placeholder={placeholder}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setIsOpen(true);
          }}
          onFocus={() => setIsOpen(true)}
          className="w-full pl-9 pr-16 py-2.5 sm:py-2 bg-neutral-50 focus:bg-white rounded-xl border border-neutral-300 sm:border-neutral-200 focus:border-rose-500 text-base sm:text-xs text-neutral-900 outline-none transition min-h-[46px] sm:min-h-[36px]"
        />
        <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="text-neutral-500 hover:text-neutral-800 text-sm sm:text-xs px-2 py-1 cursor-pointer"
            >
              ✕
            </button>
          )}
          <button
            type="button"
            disabled={disabled}
            onClick={() => setIsOpen((prev) => !prev)}
            className="text-neutral-500 hover:text-neutral-800 p-1.5 sm:p-0.5 rounded cursor-pointer"
            title="Ro'yxatni ochish / yopish"
          >
            <ChevronDown className={`w-4 h-4 sm:w-3.5 sm:h-3.5 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
          </button>
        </div>
      </div>

      {isOpen && (
        <div className="absolute z-30 left-0 right-0 mt-1 max-h-72 sm:max-h-60 overflow-y-auto bg-white rounded-xl border border-neutral-300 sm:border-neutral-200 shadow-xl divide-y divide-neutral-100 text-sm sm:text-xs">
          {allowClearManual && (
            <button
              type="button"
              onClick={() => {
                onSelect('');
                setIsOpen(false);
                setQuery('');
              }}
              className="w-full text-left px-3 py-3 sm:py-2 text-sm sm:text-[11px] font-semibold text-neutral-600 hover:bg-neutral-50 flex items-center justify-between cursor-pointer"
            >
              <span>-- Boshqa (Qo&apos;lda yozish) --</span>
              <span className="text-xs sm:text-[10px] text-neutral-400">Tanlovsiz</span>
            </button>
          )}
          {filteredProducts.length === 0 ? (
            <div className="p-4 sm:p-3 text-center text-neutral-500 text-sm sm:text-xs">
              &quot;{query}&quot; bo&apos;yicha mahsulot topilmadi
            </div>
          ) : (
            filteredProducts.map((wh) => {
              const effStock = getEffectiveStock(wh);
              const isOutOfStock = Boolean(disallowOutOfStock && effStock <= 0 && wh.id !== selectedId);
              const minSellPrice =
                wh.minSellingPrice !== undefined ? wh.minSellingPrice : wh.price || 0;
              const minUnitLabel =
                (wh.minSellingPricingUnitType || wh.pricingUnitType) === 'package' && wh.packageUnitName
                  ? wh.packageUnitName
                  : wh.pieceUnitName || 'dona';

              return (
                <button
                  type="button"
                  key={wh.id}
                  disabled={isOutOfStock}
                  onClick={() => {
                    if (isOutOfStock) return;
                    onSelect(wh.id);
                    setIsOpen(false);
                    setQuery('');
                  }}
                  className={`w-full text-left px-3 py-3 sm:px-2.5 sm:py-2 transition flex flex-col gap-1.5 sm:gap-1 ${
                    isOutOfStock
                      ? 'bg-neutral-50/80 opacity-55 cursor-not-allowed'
                      : 'hover:bg-rose-50/70 cursor-pointer'
                  } ${wh.id === selectedId ? 'bg-rose-50 font-semibold' : ''}`}
                >
                  <div className="font-bold text-sm sm:text-xs text-neutral-900 leading-snug whitespace-normal break-words flex items-center justify-between gap-1.5">
                    <span>
                      <span className="text-rose-700 font-extrabold mr-1">[{wh.brand}]</span>
                      {wh.name} {wh.mark1 ? `[${wh.mark1}]` : ''}
                    </span>
                    {isOutOfStock && (
                      <span className="shrink-0 text-xs sm:text-[9.5px] font-bold px-2 py-0.5 rounded bg-rose-100 text-rose-800 border border-rose-200">
                        Zaxirada yo&apos;q
                      </span>
                    )}
                  </div>
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="text-xs sm:text-[10px] text-neutral-600 font-mono leading-tight whitespace-normal">
                      Zaxira:{' '}
                      <strong className={effStock <= 0 ? 'text-rose-700' : 'text-neutral-800'}>
                        {effStock}
                      </strong>{' '}
                      {wh.pieceUnitName || 'dona'}
                      {wh.packageUnitName
                        ? ` (${Math.floor(effStock / (wh.piecesPerPackage || 1))} ${wh.packageUnitName})`
                        : ''}
                    </div>
                    <div
                      onClick={(e) => {
                        e.stopPropagation();
                        setRevealedDropdownPrices((prev) => ({
                          ...prev,
                          [wh.id]: !prev[wh.id],
                        }));
                      }}
                      title="Eng kam sotilish narxini ko'rish uchun ustiga bosing"
                      className={`inline-flex items-center gap-1 shrink-0 px-2 py-1 sm:px-1.5 sm:py-0.5 rounded-md bg-indigo-50/80 border border-indigo-100 transition cursor-pointer ${
                        revealedDropdownPrices[wh.id] ? 'blur-none' : 'blur-xs select-none'
                      }`}
                    >
                      <span className="font-mono font-bold text-indigo-950 text-xs sm:text-[10.5px]">
                        {minSellPrice} USD
                      </span>
                      <span className="text-[11px] sm:text-[9px] text-neutral-500">/ 1 {minUnitLabel}</span>
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
};

export const ExecutePlanModal: React.FC<Props> = ({
  planItem,
  isOpen,
  onClose,
  onSaveReport,
  onCloseWithoutAction,
  onUpdatePlannedDetails,
  onSaveReminder,
  initialEditSoldProducts = false,
  initialEditFinancialAction = false,
  onQuickReopen,
  client,
  warehouseProducts,
  userRole = 'agent',
}) => {
  const [storageTick, setStorageTick] = useState(0);

  useEffect(() => {
    if (!isOpen) return;
    setStorageTick((t) => t + 1);
    return storageService.subscribe(() => {
      setStorageTick((t) => t + 1);
    });
  }, [isOpen]);

  // POS Navigation State
  const [activeTab, setActiveTab] = useState<PosTab>('mahsulot');
  const [mahsulotSubView, setMahsulotSubView] = useState<MahsulotSubView>('menu');
  const [tolovSection, setTolovSection] = useState<'menu' | 'general' | 'delivery'>('menu');
  const [directPaymentEdit, setDirectPaymentEdit] = useState<{
    section: 'general' | 'delivery';
    methodId: FinancialMethodType;
  } | null>(null);
  const initStateRef = useRef<{
    wasOpen: boolean;
    clientId: string | null;
    wasClosed: boolean;
  }>({ wasOpen: false, clientId: null, wasClosed: false });
  const [discountInputMode, setDiscountInputMode] = useState<'percent' | 'amount'>('percent');
  const [showDatePicker, setShowDatePicker] = useState(false);

  // Live warehouse stock chronology
  const rawWarehouseProducts = useMemo(() => {
    const fresh = storageService.getWarehouseProducts();
    if (fresh && fresh.length > 0) return fresh;
    return warehouseProducts || [];
  }, [warehouseProducts, isOpen, storageTick]);

  const allPlansForChron = useMemo(
    () => (isOpen ? storageService.getDailyPlans() : []),
    [isOpen, planItem?.id, storageTick]
  );

  const allClientsForChron = useMemo(
    () => (isOpen ? storageService.getClients() : []),
    [isOpen, client?.id, storageTick]
  );

  const warehouseChronologyMap = useMemo(() => {
    if (!isOpen || rawWarehouseProducts.length === 0) {
      return new Map<string, ReturnType<typeof buildWarehouseProductChronology>>();
    }
    return buildWarehouseChronologyMap(rawWarehouseProducts, allPlansForChron, allClientsForChron);
  }, [isOpen, rawWarehouseProducts, allPlansForChron, allClientsForChron]);

  const actualWarehouseProducts = useMemo(() => {
    if (!isOpen) return rawWarehouseProducts;
    return rawWarehouseProducts.map((wh) => {
      const chron = warehouseChronologyMap.get(wh.id);
      if (!chron) return wh;
      const livePieces = chron.currentPieces;
      const liveVolume = Math.round(livePieces * (wh.volumePerPiece || 1) * 100) / 100;
      if (Math.abs((wh.totalPieces || 0) - livePieces) <= 0.01) return wh;
      return {
        ...wh,
        totalPieces: livePieces,
        totalVolume: liveVolume,
      };
    });
  }, [isOpen, rawWarehouseProducts, warehouseChronologyMap]);

  // Action Done
  const [actionDone, setActionDone] = useState<PlanActionType>('joyiga borildi');
  const [isPlannedActionConfirmed, setIsPlannedActionConfirmed] = useState<boolean>(false);

  // Block 1: Shunchaki to'lov (5 explicit methods, multi-select)
  const [isEditingFinancialAction, setIsEditingFinancialAction] = useState(false);
  const [selectedPaymentMethods, setSelectedPaymentMethods] = useState<FinancialMethodType[]>([]);
  const [methodAmountsUsd, setMethodAmountsUsd] = useState<Partial<Record<FinancialMethodType, number | ''>>>(
    () => createEmptyMethodAmounts()
  );
  const [methodAmountsUzs, setMethodAmountsUzs] = useState<Partial<Record<FinancialMethodType, number | ''>>>(
    () => createEmptyMethodAmounts()
  );
  const [splitExchangeRate, setSplitExchangeRate] = useState<string>(() => {
    try {
      return localStorage.getItem('savdo_usd_uzs_rate_v1') || '12800';
    } catch {
      return '12800';
    }
  });
  const [exchangeRateLockedBy, setExchangeRateLockedBy] = useState<{
    section: 'general' | 'delivery';
    methodId: FinancialMethodType;
  } | null>(null);
  const [paymentNote, setPaymentNote] = useState('');

  // Block 2: Products delivered & Mahsulot uchun to'lov
  const [isEditingSoldProducts, setIsEditingSoldProducts] = useState(false);
  const [products, setProducts] = useState<ProductItem[]>([]);
  const [orderDiscountPercent, setOrderDiscountPercent] = useState<number | ''>('');
  const [orderDiscountAmount, setOrderDiscountAmount] = useState<number | ''>('');
  const [deliveryPayMode, setDeliveryPayMode] = useState<'full' | 'partial' | 'qarzga'>('full');
  const [selectedDeliveryMethods, setSelectedDeliveryMethods] = useState<FinancialMethodType[]>([]);
  const [deliveryAmountsUsd, setDeliveryAmountsUsd] = useState<Partial<Record<FinancialMethodType, number | ''>>>(
    () => createEmptyMethodAmounts()
  );
  const [deliveryAmountsUzs, setDeliveryAmountsUzs] = useState<Partial<Record<FinancialMethodType, number | ''>>>(
    () => createEmptyMethodAmounts()
  );

  // Returns (previously delivered & pre-database)
  const [returnsMap, setReturnsMap] = useState<Record<string, number | ''>>({});
  const [extraReturns, setExtraReturns] = useState<ExtraReturnItem[]>([]);

  // Notes & Reminders
  const [reportNote, setReportNote] = useState('');
  const getDefaultReminderDate = (daysAhead: number = 1): string => {
    const dt = new Date();
    dt.setDate(dt.getDate() + daysAhead);
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  };
  const [hasReminder, setHasReminder] = useState(false);
  const [reminderDate, setReminderDate] = useState<string>(() => getDefaultReminderDate(1));
  const [reminderNote, setReminderNote] = useState('');
  const [reminderError, setReminderError] = useState<string | null>(null);
  const [reminderSuccessMsg, setReminderSuccessMsg] = useState<string | null>(null);

  // Close Date
  const formatLocalYmd = (dt: Date): string =>
    `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  const getTodayDateStr = (): string => formatLocalYmd(new Date());
  const [closeDate, setCloseDate] = useState<string>(() => getTodayDateStr());
  const [submitError, setSubmitError] = useState<string | null>(null);

  // Edit planned action modal (opened from Nakladnoy tab above "Hozirgi qarz holati")
  const [isEditPlannedModalOpen, setIsEditPlannedModalOpen] = useState(false);
  const [draftPlannedAction, setDraftPlannedAction] = useState<PlanActionType>('joyiga borildi');
  const [draftPlannedAmount, setDraftPlannedAmount] = useState<string>('');
  const [draftPlanNote, setDraftPlanNote] = useState<string>('');

  // Close without financial/product action modal (pick done planned actions + mandatory note)
  const [isCloseWithoutActionModalOpen, setIsCloseWithoutActionModalOpen] = useState(false);
  const [closeSelectedParts, setCloseSelectedParts] = useState<PlanActionPart[]>([]);
  const [closeNoteDraft, setCloseNoteDraft] = useState<string>('');
  const [closeModalError, setCloseModalError] = useState<string | null>(null);
  const [nakladnoyPreview, setNakladnoyPreview] = useState<YukXatiData | null>(null);
  const [confirmDeleteAction, setConfirmDeleteAction] = useState<{
    title: string;
    description: string;
    confirmLabel: string;
    onConfirm: () => void;
  } | null>(null);

  const originalPlanDate = useMemo(
    () => (planItem ? getClosedDateKey(planItem) || getPlanDateKey(planItem) || '' : ''),
    [planItem]
  );

  const existingSoldData = useMemo(() => getPlanSoldProductsData(planItem), [planItem, isOpen]);
  const hasExistingSoldProducts = existingSoldData.productsDelivered.length > 0;

  const existingFinancialData = useMemo(() => getPlanFinancialActionData(planItem), [planItem, isOpen]);
  const hasExistingFinancialAction = Boolean(
    existingFinancialData.financialAction && existingFinancialData.totalFinancialAmount > 0
  );

  const numExchangeRate = useMemo(() => {
    const r = parseFloat(splitExchangeRate);
    return r >= 1 ? r : 12800;
  }, [splitExchangeRate]);

  const loadFinancialActionIntoForm = (
    finData: ReturnType<typeof getPlanFinancialActionData>,
    fallbackRate: number
  ) => {
    const fa = finData?.financialAction;
    if (!fa || fa.amount <= 0) return;
    setIsEditingFinancialAction(true);
    setIsPlannedActionConfirmed(true);

    const rate = fa.exchangeRate && fa.exchangeRate >= 1 ? fa.exchangeRate : fallbackRate;
    if (fa.exchangeRate && fa.exchangeRate >= 1) {
      setSplitExchangeRate(String(fa.exchangeRate));
    }

    const nextUsd = createEmptyMethodAmounts();
    const nextUzs = createEmptyMethodAmounts();
    const methods: FinancialMethodType[] = [];

    if (fa.splits && fa.splits.length > 0) {
      fa.splits.forEach((sp) => {
        const spHasUzs = Boolean(sp.amountUzs && sp.amountUzs > 0);
        const mId = normalizeLegacyMethod(sp.method, spHasUzs);
        if (!methods.includes(mId)) methods.push(mId);

        if (isUsdPaymentMethod(mId)) {
          const prev = typeof nextUsd[mId] === 'number' ? (nextUsd[mId] as number) : 0;
          nextUsd[mId] = Math.round((prev + (sp.amount || 0)) * 100) / 100;
        } else {
          const spUzs = spHasUzs
            ? Math.round(sp.amountUzs!)
            : Math.round((sp.amount || 0) * (sp.exchangeRate || rate));
          const prevUzs = typeof nextUzs[mId] === 'number' ? (nextUzs[mId] as number) : 0;
          const totalUzs = prevUzs + spUzs;
          nextUzs[mId] = totalUzs;
          nextUsd[mId] = Math.round((totalUzs / rate) * 100) / 100;
        }
      });
    } else {
      const hasUzs = Boolean(fa.amountUzs && fa.amountUzs > 0);
      const mId = normalizeLegacyMethod(fa.method, hasUzs);
      methods.push(mId);
      const amtUsd = finData.totalFinancialAmount || fa.amount || 0;
      if (isUsdPaymentMethod(mId)) {
        nextUsd[mId] = Math.round(amtUsd * 100) / 100;
      } else {
        const amtUzs = hasUzs ? Math.round(fa.amountUzs!) : Math.round(amtUsd * rate);
        nextUzs[mId] = amtUzs;
        nextUsd[mId] = Math.round((amtUzs / rate) * 100) / 100;
      }
    }

    setSelectedPaymentMethods(methods);
    setMethodAmountsUsd(nextUsd);
    setMethodAmountsUzs(nextUzs);
    const firstNonUsd = methods.find(
      (m) => !isUsdPaymentMethod(m) && Number(nextUzs[m] || 0) > 0
    );
    if (firstNonUsd) {
      setExchangeRateLockedBy((prev) => prev || { section: 'general', methodId: firstNonUsd });
    }

    if (fa.note) {
      const parts = fa.note.split(' | ');
      setPaymentNote(parts.length > 1 ? parts.slice(1).join(' | ') : '');
    } else {
      setPaymentNote('');
    }
  };

  const loadSoldProductsIntoForm = (
    soldData: ReturnType<typeof getPlanSoldProductsData>,
    fallbackRate: number
  ) => {
    if (!soldData || soldData.productsDelivered.length === 0) return;
    setIsEditingSoldProducts(true);
    setIsPlannedActionConfirmed(true);
    setProducts(
      soldData.productsDelivered.map((p) => ({
        ...p,
        id: p.id || 'prod_' + Math.random().toString(36).substring(2, 6),
        originalUnitPrice: p.originalUnitPrice ?? p.unitPrice ?? 0,
        discountPercent: p.discountPercent || 0,
        discountAmount: p.discountAmount || 0,
        totalPrice:
          p.totalPrice !== undefined
            ? p.totalPrice
            : Math.max(0, (p.quantity || 0) * (p.unitPrice || 0) - (p.discountAmount || 0)),
      }))
    );
    setOrderDiscountPercent('');
    setOrderDiscountAmount('');

    const dp = soldData.deliveryPayment;
    if (!dp || dp.paymentType === 'qarzga' || (dp.paidAmount || 0) <= 0) {
      const isZeroFullDiscount =
        !!dp && (dp.totalAmount || 0) <= 0 && dp.paymentType !== 'qarzga';
      setDeliveryPayMode(isZeroFullDiscount ? 'full' : 'qarzga');
      setSelectedDeliveryMethods(['naqd_valyuta']);
      setDeliveryAmountsUsd(createEmptyMethodAmounts());
      setDeliveryAmountsUzs(createEmptyMethodAmounts());
      return;
    }

    const isPartial =
      Boolean(dp.isPartialCredit) ||
      ((dp.debtAmount || 0) > 0 && (dp.paidAmount || 0) > 0);
    setDeliveryPayMode(isPartial ? 'partial' : 'full');

    const rate = dp.exchangeRate && dp.exchangeRate >= 1 ? dp.exchangeRate : fallbackRate;
    if (dp.exchangeRate && dp.exchangeRate >= 1) {
      setSplitExchangeRate(String(dp.exchangeRate));
    }

    const nextUsd = createEmptyMethodAmounts();
    const nextUzs = createEmptyMethodAmounts();
    const methods: FinancialMethodType[] = [];

    if (dp.splits && dp.splits.length > 0) {
      dp.splits.forEach((sp) => {
        const spHasUzs = Boolean(sp.amountUzs && sp.amountUzs > 0);
        const mId = normalizeLegacyMethod(sp.method, spHasUzs);
        if (!methods.includes(mId)) methods.push(mId);

        if (isUsdPaymentMethod(mId)) {
          const prev = typeof nextUsd[mId] === 'number' ? (nextUsd[mId] as number) : 0;
          nextUsd[mId] = Math.round((prev + (sp.amount || 0)) * 100) / 100;
        } else {
          const spUzs = spHasUzs
            ? Math.round(sp.amountUzs!)
            : Math.round((sp.amount || 0) * (sp.exchangeRate || rate));
          const prevUzs = typeof nextUzs[mId] === 'number' ? (nextUzs[mId] as number) : 0;
          const totalUzs = prevUzs + spUzs;
          nextUzs[mId] = totalUzs;
          nextUsd[mId] = Math.round((totalUzs / rate) * 100) / 100;
        }
      });
    } else {
      const hasUzs = Boolean(dp.paidAmountUzs && dp.paidAmountUzs > 0);
      const rawMethod: FinancialMethodType =
        dp.paymentType === 'bank'
          ? 'bank_otkazma'
          : dp.paymentType === 'karta'
          ? 'karta_otkazma'
          : dp.paymentType === 'qr'
          ? 'qr_otkazma'
          : hasUzs
          ? 'naqd_som'
          : 'naqd_valyuta';
      methods.push(rawMethod);
      const amtUsd = dp.paidAmount || 0;
      if (isUsdPaymentMethod(rawMethod)) {
        nextUsd[rawMethod] = Math.round(amtUsd * 100) / 100;
      } else {
        const amtUzs = hasUzs ? Math.round(dp.paidAmountUzs!) : Math.round(amtUsd * rate);
        nextUzs[rawMethod] = amtUzs;
        nextUsd[rawMethod] = Math.round((amtUzs / rate) * 100) / 100;
      }
    }

    setSelectedDeliveryMethods(methods.length > 0 ? methods : ['naqd_valyuta']);
    setDeliveryAmountsUsd(nextUsd);
    setDeliveryAmountsUzs(nextUzs);
    const firstNonUsd = methods.find(
      (m) => !isUsdPaymentMethod(m) && Number(nextUzs[m] || 0) > 0
    );
    if (firstNonUsd) {
      setExchangeRateLockedBy((prev) => prev || { section: 'delivery', methodId: firstNonUsd });
    }
  };

  // Reset form ONLY when modal opens, switches client, or transitions from closed -> reopened
  // (never on background Firestore sync ticks while already editing!)
  useEffect(() => {
    if (!isOpen || !planItem) {
      initStateRef.current = { wasOpen: false, clientId: null, wasClosed: false };
      return;
    }

    const reopenedNow = Boolean(planItem.reopenedAt && !planItem.closedAt);
    const isClosedNow = !reopenedNow && Boolean(planItem.isClosed || planItem.status === 'yopildi');
    const prev = initStateRef.current;

    const shouldReset =
      !prev.wasOpen ||
      prev.clientId !== planItem.clientId ||
      (prev.wasClosed && !isClosedNow);

    if (!shouldReset) {
      return;
    }

    initStateRef.current = {
      wasOpen: true,
      clientId: planItem.clientId,
      wasClosed: isClosedNow,
    };

    if (isOpen && planItem) {
      let savedRate = 12800;
      try {
        const s = parseFloat(localStorage.getItem('savdo_usd_uzs_rate_v1') || '12800');
        if (s >= 1) savedRate = s;
      } catch {
        // ignore
      }

      setActiveTab(initialEditFinancialAction && !initialEditSoldProducts ? 'tolov' : 'mahsulot');
      setMahsulotSubView('menu');
      setTolovSection('menu');
      setDirectPaymentEdit(null);
      setShowDatePicker(false);
      setDiscountInputMode('percent');
      setActionDone(planItem.actionDone || planItem.plannedAction || 'joyiga borildi');
      setIsPlannedActionConfirmed(false);
      setCloseDate(getClosedDateKey(planItem) || getPlanDateKey(planItem) || getTodayDateStr());

      setIsEditingFinancialAction(false);
      setSelectedPaymentMethods([]);
      setMethodAmountsUsd(createEmptyMethodAmounts());
      setMethodAmountsUzs(createEmptyMethodAmounts());
      setExchangeRateLockedBy(null);
      setPaymentNote('');

      setIsEditingSoldProducts(false);
      setProducts([]);
      setOrderDiscountPercent('');
      setOrderDiscountAmount('');
      setDeliveryPayMode('full');
      setSelectedDeliveryMethods([]);
      setDeliveryAmountsUsd(createEmptyMethodAmounts());
      setDeliveryAmountsUzs(createEmptyMethodAmounts());

      setReturnsMap({});
      setExtraReturns([]);
      setReportNote(planItem.reportNote || '');
      setHasReminder(false);
      setReminderDate(getDefaultReminderDate(1));
      setReminderNote('');
      setReminderError(null);
      setReminderSuccessMsg(null);
      setSubmitError(null);
      setNakladnoyPreview(null);

      const reopenedNow = Boolean(planItem.reopenedAt && !planItem.closedAt);
      const closedForAgent =
        userRole !== 'admin' &&
        !reopenedNow &&
        Boolean(planItem.isClosed || planItem.status === 'yopildi');

      const soldSnapshot = getPlanSoldProductsData(planItem);
      const finSnapshot = getPlanFinancialActionData(planItem);

      if (!closedForAgent) {
        if (soldSnapshot.productsDelivered.length > 0) {
          loadSoldProductsIntoForm(soldSnapshot, savedRate);
        } else if (initialEditSoldProducts) {
          setIsEditingSoldProducts(true);
          setIsPlannedActionConfirmed(true);
          setMahsulotSubView('deliver');
        }

        if (finSnapshot.financialAction && finSnapshot.totalFinancialAmount > 0) {
          loadFinancialActionIntoForm(finSnapshot, savedRate);
        } else if (initialEditFinancialAction) {
          setIsEditingFinancialAction(true);
          setIsPlannedActionConfirmed(true);
          setActiveTab('tolov');
        }

        if (Array.isArray(planItem.productsReturned) && planItem.productsReturned.length > 0) {
          const loadedReturns: ExtraReturnItem[] = planItem.productsReturned
            .filter((r) => (r.quantity || 0) > 0)
            .map((r, rIdx) => {
              const qty = Number(r.quantity) || 0;
              const unitPrice = Number(r.unitPrice) || 0;
              return {
                id: r.productId || `saved_ret_${rIdx}_${Date.now()}`,
                warehouseId: r.warehouseId || '',
                name: r.name || 'Mahsulot',
                unit: r.unit || 'dona',
                quantity: qty,
                unitPrice,
                totalPrice: Math.round(qty * unitPrice * 100) / 100,
              };
            });
          setExtraReturns(loadedReturns);
          if (loadedReturns.length > 0) setIsPlannedActionConfirmed(true);
        }
      }
    }
  }, [
    isOpen,
    planItem?.id,
    planItem?.isClosed,
    planItem?.reopenedAt,
    initialEditSoldProducts,
    initialEditFinancialAction,
    userRole,
  ]);

  useEffect(() => {
    setSubmitError(null);
  }, [isOpen, closeDate, products, returnsMap, extraReturns, reportNote]);

  // Exchange rate & payment handlers
  const handleExchangeRateChange = (newRateStr: string) => {
    const cleanRateStr = sanitizeDecimalInputStr(newRateStr, { max: 1_000_000, maxDecimals: 2 });
    setSplitExchangeRate(cleanRateStr);
    const parsedRate = sanitizeNonNegativeNumber(cleanRateStr, 0, { max: 1_000_000, decimals: 2 });
    if (parsedRate >= 1) {
      try {
        localStorage.setItem('savdo_usd_uzs_rate_v1', String(parsedRate));
      } catch {
        // ignore
      }
      setMethodAmountsUsd((prevUsd) => {
        const nextUsd = { ...prevUsd };
        selectedPaymentMethods.forEach((mId) => {
          if (isUsdPaymentMethod(mId)) return;
          const uzsVal = methodAmountsUzs[mId];
          if (typeof uzsVal === 'number' && uzsVal > 0) {
            nextUsd[mId] = Math.round((uzsVal / parsedRate) * 100) / 100;
          }
        });
        return nextUsd;
      });
      setDeliveryAmountsUsd((prevUsd) => {
        const nextUsd = { ...prevUsd };
        selectedDeliveryMethods.forEach((mId) => {
          if (isUsdPaymentMethod(mId)) return;
          const uzsVal = deliveryAmountsUzs[mId];
          if (typeof uzsVal === 'number' && uzsVal > 0) {
            nextUsd[mId] = Math.round((uzsVal / parsedRate) * 100) / 100;
          }
        });
        return nextUsd;
      });
    }
  };

  const lockExchangeRateOwner = (
    section: 'general' | 'delivery',
    methodId: FinancialMethodType
  ) => {
    setExchangeRateLockedBy((prev) => prev || { section, methodId });
  };

  const isMethodRateLocked = (
    section: 'general' | 'delivery',
    methodId: FinancialMethodType
  ): boolean => {
    if (!exchangeRateLockedBy) return false;
    return (
      exchangeRateLockedBy.section !== section ||
      exchangeRateLockedBy.methodId !== methodId
    );
  };

  const exchangeRateLockedLabel = exchangeRateLockedBy
    ? getPaymentMethodLabel(exchangeRateLockedBy.methodId)
    : undefined;

  const releaseRateLockIfOwner = (
    section: 'general' | 'delivery',
    removedMethodId: FinancialMethodType | null,
    nextGeneralMethods: FinancialMethodType[],
    nextDeliveryMethods: FinancialMethodType[]
  ) => {
    setExchangeRateLockedBy((prev) => {
      if (!prev) return null;
      const isOwnerRemoved =
        prev.section === section &&
        (removedMethodId === null || prev.methodId === removedMethodId);
      if (!isOwnerRemoved) return prev;
      const nextGenUzs = nextGeneralMethods.find(
        (m) => !isUsdPaymentMethod(m) && Number(methodAmountsUzs[m] || 0) > 0
      );
      if (nextGenUzs) return { section: 'general', methodId: nextGenUzs };
      const nextDelUzs = nextDeliveryMethods.find(
        (m) => !isUsdPaymentMethod(m) && Number(deliveryAmountsUzs[m] || 0) > 0
      );
      if (nextDelUzs) return { section: 'delivery', methodId: nextDelUzs };
      return null;
    });
  };

  // Block 1 handlers
  const handleTogglePaymentMethod = (methodId: FinancialMethodType) => {
    setSelectedPaymentMethods((prev) => {
      if (prev.includes(methodId)) {
        const nextGen = prev.filter((id) => id !== methodId);
        setMethodAmountsUsd((old) => ({ ...old, [methodId]: '' }));
        setMethodAmountsUzs((old) => ({ ...old, [methodId]: '' }));
        releaseRateLockIfOwner('general', methodId, nextGen, selectedDeliveryMethods);
        return nextGen;
      }
      return [...prev, methodId];
    });
  };

  const handleMethodUsdChange = (methodId: FinancialMethodType, rawVal: string) => {
    const usdVal =
      rawVal === ''
        ? ''
        : sanitizeNonNegativeNumber(rawVal, 0, { max: 1_000_000_000, decimals: 2 });
    setMethodAmountsUsd((prev) => ({ ...prev, [methodId]: usdVal }));
  };

  const handleMethodUzsChange = (
    methodId: FinancialMethodType,
    rawVal: string,
    overrideRate?: number
  ) => {
    const rate = overrideRate && overrideRate >= 1 ? overrideRate : numExchangeRate;
    const uzsVal =
      rawVal === ''
        ? ''
        : sanitizeNonNegativeNumber(rawVal, 0, { max: 1_000_000_000_000, decimals: 2 });
    setMethodAmountsUzs((prev) => ({ ...prev, [methodId]: uzsVal }));
    if (uzsVal === '' || uzsVal <= 0) {
      setMethodAmountsUsd((prev) => ({ ...prev, [methodId]: '' }));
    } else if (rate >= 1) {
      setMethodAmountsUsd((prev) => ({
        ...prev,
        [methodId]: Math.round((uzsVal / rate) * 100) / 100,
      }));
    }
  };

  // Active Block 1 splits
  const activePaymentSplits = useMemo<FinancialPaymentSplit[]>(() => {
    return selectedPaymentMethods
      .map((mId) => {
        const label = getPaymentMethodLabel(mId);
        if (isUsdPaymentMethod(mId)) {
          const usdAmt =
            typeof methodAmountsUsd[mId] === 'number'
              ? (methodAmountsUsd[mId] as number)
              : Number(methodAmountsUsd[mId]) || 0;
          return {
            method: mId,
            methodLabel: label,
            amount: Math.round(usdAmt * 100) / 100,
            amountUzs: undefined,
            exchangeRate: undefined,
          };
        }
        const uzsAmt =
          typeof methodAmountsUzs[mId] === 'number'
            ? (methodAmountsUzs[mId] as number)
            : Number(methodAmountsUzs[mId]) || 0;
        const calcUsd =
          uzsAmt > 0 && numExchangeRate >= 1
            ? Math.round((uzsAmt / numExchangeRate) * 100) / 100
            : 0;
        return {
          method: mId,
          methodLabel: label,
          amount: calcUsd,
          amountUzs: uzsAmt > 0 ? Math.round(uzsAmt) : undefined,
          exchangeRate: uzsAmt > 0 ? numExchangeRate : undefined,
        };
      })
      .filter((s) => s.amount > 0);
  }, [selectedPaymentMethods, methodAmountsUsd, methodAmountsUzs, numExchangeRate]);

  const totalPaymentUsd = useMemo(
    () => Math.round(activePaymentSplits.reduce((acc, s) => acc + s.amount, 0) * 100) / 100,
    [activePaymentSplits]
  );

  const totalPaymentUzs = useMemo(
    () =>
      activePaymentSplits.reduce(
        (acc, s) => acc + (s.amountUzs && s.amountUzs > 0 ? s.amountUzs : 0),
        0
      ),
    [activePaymentSplits]
  );

  const combinedPaymentSummary = useMemo(() => {
    if (activePaymentSplits.length === 0) {
      return {
        primaryMethod: 'naqd_valyuta' as FinancialMethodType,
        methodLabel: 'Naqd pul $',
        autoBreakdownNote: '',
      };
    }

    if (activePaymentSplits.length === 1) {
      const sp = activePaymentSplits[0];
      const uzsText =
        sp.amountUzs && sp.amountUzs > 0
          ? `${new Intl.NumberFormat('uz-UZ').format(sp.amountUzs)} so'm (kurs: 1$ = ${new Intl.NumberFormat('uz-UZ').format(sp.exchangeRate || numExchangeRate)} so'm) = ${formatMoney(sp.amount)}`
          : '';
      return {
        primaryMethod: sp.method,
        methodLabel: sp.methodLabel,
        autoBreakdownNote: uzsText,
      };
    }

    const labelParts = activePaymentSplits.map((sp) => {
      if (sp.amountUzs && sp.amountUzs > 0) {
        return `${sp.methodLabel}: ${new Intl.NumberFormat('uz-UZ').format(sp.amountUzs)} so'm (${formatMoney(sp.amount)})`;
      }
      return `${sp.methodLabel}: ${formatMoney(sp.amount)}`;
    });

    const shortLabelParts = activePaymentSplits.map(
      (sp) => `${sp.methodLabel} (${formatMoney(sp.amount)})`
    );

    return {
      primaryMethod: activePaymentSplits[0].method,
      methodLabel: shortLabelParts.join(' + '),
      autoBreakdownNote: `${labelParts.join(' + ')} = Umumiy: ${formatMoney(totalPaymentUsd)}`,
    };
  }, [activePaymentSplits, totalPaymentUsd, numExchangeRate]);

  // Derived flags
  const resolvedClient = useMemo(
    () => client || (planItem ? storageService.getClientById(planItem.clientId) : null),
    [client, planItem?.clientId, isOpen]
  );
  const clientProducts = resolvedClient?.products || [];

  const validProductsList = useMemo(
    () => products.filter((p) => p.name.trim() !== '' && (p.quantity || 0) > 0),
    [products]
  );
  const hasProducts = validProductsList.length > 0;
  const hasPayment = totalPaymentUsd > 0;

  // Sums & Discounts
  const rawBaseDeliveredSum = useMemo(
    () =>
      validProductsList.reduce((sum, p) => {
        const baseP = p.originalUnitPrice ?? p.unitPrice ?? 0;
        return sum + (p.quantity || 0) * baseP;
      }, 0),
    [validProductsList]
  );

  const rowDiscountedDeliveredSum = useMemo(
    () =>
      validProductsList.reduce(
        (sum, p) =>
          sum +
          (p.totalPrice !== undefined ? p.totalPrice : (p.quantity || 0) * (p.unitPrice || 0)),
        0
      ),
    [validProductsList]
  );

  useEffect(() => {
    if (typeof orderDiscountPercent === 'number' && orderDiscountPercent > 0) {
      const recalculatedAmt =
        Math.round(((rowDiscountedDeliveredSum * orderDiscountPercent) / 100) * 100) / 100;
      setOrderDiscountAmount(recalculatedAmt);
    } else if (
      typeof orderDiscountAmount === 'number' &&
      orderDiscountAmount > rowDiscountedDeliveredSum
    ) {
      setOrderDiscountAmount(rowDiscountedDeliveredSum > 0 ? rowDiscountedDeliveredSum : '');
      if (rowDiscountedDeliveredSum <= 0) setOrderDiscountPercent('');
    }
  }, [rowDiscountedDeliveredSum]);

  const totalDeliveredSum = useMemo(() => {
    const extraDisc = typeof orderDiscountAmount === 'number' ? orderDiscountAmount : 0;
    return Math.max(0, Math.round((rowDiscountedDeliveredSum - extraDisc) * 100) / 100);
  }, [rowDiscountedDeliveredSum, orderDiscountAmount]);

  const isFullDeliveryDiscount = useMemo(
    () =>
      (rawBaseDeliveredSum > 0 && totalDeliveredSum <= 0) ||
      (typeof orderDiscountPercent === 'number' && orderDiscountPercent >= 100),
    [rawBaseDeliveredSum, totalDeliveredSum, orderDiscountPercent]
  );

  // Clear delivery payment entries when full discount or full credit (qarzga) mode is active
  // (never silently overwrite amounts entered by the agent)
  useEffect(() => {
    if (isFullDeliveryDiscount || deliveryPayMode === 'qarzga') {
      setDeliveryAmountsUsd(createEmptyMethodAmounts());
      setDeliveryAmountsUzs(createEmptyMethodAmounts());
      setSelectedDeliveryMethods([]);
      releaseRateLockIfOwner('delivery', null, selectedPaymentMethods, []);
    }
  }, [isFullDeliveryDiscount, deliveryPayMode]);

  // Block 2 payment handlers
  const handleToggleDeliveryMethod = (methodId: FinancialMethodType) => {
    setSelectedDeliveryMethods((prev) => {
      if (prev.includes(methodId)) {
        const nextDel = prev.filter((id) => id !== methodId);
        setDeliveryAmountsUsd((old) => ({ ...old, [methodId]: '' }));
        setDeliveryAmountsUzs((old) => ({ ...old, [methodId]: '' }));
        releaseRateLockIfOwner('delivery', methodId, selectedPaymentMethods, nextDel);
        return nextDel;
      }
      if (prev.length >= 1 && deliveryPayMode === 'full') {
        setDeliveryPayMode('partial');
      }
      return [...prev, methodId];
    });
  };

  const handleDeliveryMethodUsdChange = (methodId: FinancialMethodType, rawVal: string) => {
    const usdVal =
      rawVal === ''
        ? ''
        : sanitizeNonNegativeNumber(rawVal, 0, { max: 1_000_000_000, decimals: 2 });
    setDeliveryAmountsUsd((prev) => ({ ...prev, [methodId]: usdVal }));
    if (
      deliveryPayMode === 'full' &&
      typeof usdVal === 'number' &&
      usdVal < totalDeliveredSum
    ) {
      setDeliveryPayMode('partial');
    }
  };

  const handleDeliveryMethodUzsChange = (
    methodId: FinancialMethodType,
    rawVal: string,
    overrideRate?: number
  ) => {
    const rate = overrideRate && overrideRate >= 1 ? overrideRate : numExchangeRate;
    const uzsVal =
      rawVal === ''
        ? ''
        : sanitizeNonNegativeNumber(rawVal, 0, { max: 1_000_000_000_000, decimals: 2 });
    setDeliveryAmountsUzs((prev) => ({ ...prev, [methodId]: uzsVal }));
    if (uzsVal === '' || uzsVal <= 0) {
      setDeliveryAmountsUsd((prev) => ({ ...prev, [methodId]: '' }));
    } else if (rate >= 1) {
      const calcUsd = Math.round((uzsVal / rate) * 100) / 100;
      setDeliveryAmountsUsd((prev) => ({ ...prev, [methodId]: calcUsd }));
      if (deliveryPayMode === 'full' && calcUsd < totalDeliveredSum) {
        setDeliveryPayMode('partial');
      }
    }
  };

  const activeDeliverySplits = useMemo<FinancialPaymentSplit[]>(() => {
    if (isFullDeliveryDiscount || deliveryPayMode === 'qarzga') return [];
    return selectedDeliveryMethods
      .map((mId) => {
        const label = getPaymentMethodLabel(mId);
        if (isUsdPaymentMethod(mId)) {
          const usdAmt =
            typeof deliveryAmountsUsd[mId] === 'number'
              ? (deliveryAmountsUsd[mId] as number)
              : Number(deliveryAmountsUsd[mId]) || 0;
          return {
            method: mId,
            methodLabel: label,
            amount: Math.round(usdAmt * 100) / 100,
            amountUzs: undefined,
            exchangeRate: undefined,
          };
        }
        const uzsAmt =
          typeof deliveryAmountsUzs[mId] === 'number'
            ? (deliveryAmountsUzs[mId] as number)
            : Number(deliveryAmountsUzs[mId]) || 0;
        const calcUsd =
          uzsAmt > 0 && numExchangeRate >= 1
            ? Math.round((uzsAmt / numExchangeRate) * 100) / 100
            : 0;
        return {
          method: mId,
          methodLabel: label,
          amount: calcUsd,
          amountUzs: uzsAmt > 0 ? Math.round(uzsAmt) : undefined,
          exchangeRate: uzsAmt > 0 ? numExchangeRate : undefined,
        };
      })
      .filter((s) => s.amount > 0);
  }, [
    isFullDeliveryDiscount,
    deliveryPayMode,
    selectedDeliveryMethods,
    deliveryAmountsUsd,
    deliveryAmountsUzs,
    numExchangeRate,
  ]);

  const totalDeliveryPaidUsd = useMemo(() => {
    if (isFullDeliveryDiscount || deliveryPayMode === 'qarzga') return 0;
    return Math.round(activeDeliverySplits.reduce((acc, s) => acc + s.amount, 0) * 100) / 100;
  }, [isFullDeliveryDiscount, deliveryPayMode, activeDeliverySplits]);

  const totalDeliveryPaidUzs = useMemo(() => {
    if (isFullDeliveryDiscount || deliveryPayMode === 'qarzga') return 0;
    return activeDeliverySplits.reduce(
      (acc, s) => acc + (s.amountUzs && s.amountUzs > 0 ? s.amountUzs : 0),
      0
    );
  }, [isFullDeliveryDiscount, deliveryPayMode, activeDeliverySplits]);

  const remainingDeliveryDebtUsd = useMemo(() => {
    if (isFullDeliveryDiscount) return 0;
    if (deliveryPayMode === 'qarzga') return totalDeliveredSum;
    return Math.max(0, Math.round((totalDeliveredSum - totalDeliveryPaidUsd) * 100) / 100);
  }, [isFullDeliveryDiscount, deliveryPayMode, totalDeliveredSum, totalDeliveryPaidUsd]);

  const deliveryPaymentSummary = useMemo(() => {
    if (isFullDeliveryDiscount) {
      return {
        paymentType: 'naqd' as DeliveryPaymentType,
        paymentLabel: '100% chegirma (0 USD)',
      };
    }

    if (deliveryPayMode === 'qarzga' || totalDeliveryPaidUsd <= 0) {
      return {
        paymentType: 'qarzga' as DeliveryPaymentType,
        paymentLabel: 'Nasiyaga (Qarzga)',
      };
    }

    const firstMethod = activeDeliverySplits[0]?.method || selectedDeliveryMethods[0] || 'naqd_valyuta';
    const mappedType: DeliveryPaymentType =
      firstMethod === 'bank_otkazma'
        ? 'bank'
        : firstMethod === 'karta_otkazma'
        ? 'karta'
        : firstMethod === 'qr_otkazma'
        ? 'qr'
        : 'naqd';

    const splitLabels = activeDeliverySplits.map((sp) => {
      if (sp.amountUzs && sp.amountUzs > 0) {
        return `${sp.methodLabel}: ${new Intl.NumberFormat('uz-UZ').format(sp.amountUzs)} so'm (${formatMoney(sp.amount)})`;
      }
      return activeDeliverySplits.length === 1 && remainingDeliveryDebtUsd === 0
        ? sp.methodLabel
        : `${sp.methodLabel}: ${formatMoney(sp.amount)}`;
    });

    const baseLabel = splitLabels.join(' + ');
    const finalLabel =
      remainingDeliveryDebtUsd > 0
        ? `Qisman to'lov (${baseLabel}) + Nasiya (${formatMoney(remainingDeliveryDebtUsd)})`
        : baseLabel;

    return {
      paymentType: mappedType,
      paymentLabel: finalLabel,
    };
  }, [
    isFullDeliveryDiscount,
    deliveryPayMode,
    totalDeliveryPaidUsd,
    activeDeliverySplits,
    selectedDeliveryMethods,
    remainingDeliveryDebtUsd,
  ]);

  // Discount handlers
  const handleOrderDiscountPercentChange = (val: string) => {
    if (val === '') {
      setOrderDiscountPercent('');
      setOrderDiscountAmount('');
      return;
    }
    const pct = sanitizeFiniteNumber(val, 0, { min: 0, max: 100, decimals: 2 });
    const amt = Math.round(((rowDiscountedDeliveredSum * pct) / 100) * 100) / 100;
    setOrderDiscountPercent(pct);
    setOrderDiscountAmount(amt);
  };

  const handleOrderDiscountAmountChange = (val: string) => {
    if (val === '') {
      setOrderDiscountAmount('');
      setOrderDiscountPercent('');
      return;
    }
    const amt = sanitizeFiniteNumber(val, 0, {
      min: 0,
      max: rowDiscountedDeliveredSum,
      decimals: 2,
    });
    const pct =
      rowDiscountedDeliveredSum > 0
        ? Math.round((amt / rowDiscountedDeliveredSum) * 100 * 100) / 100
        : 0;
    setOrderDiscountAmount(amt);
    setOrderDiscountPercent(pct);
  };

  // Warehouse stock & price helpers
  const oldPiecesByWhId = useMemo(() => {
    const map = new Map<string, number>();
    (existingSoldData?.productsDelivered || []).forEach((op) => {
      const wh = op.warehouseId
        ? actualWarehouseProducts.find((w) => w.id === op.warehouseId)
        : actualWarehouseProducts.find((w) =>
            isMatchingWarehouseProduct(w, op, actualWarehouseProducts)
          );
      if (!wh) return;
      const pcs = convertQuantityToPieces(wh, Number(op.quantity) || 0, op.unit);
      if (pcs > 0) map.set(wh.id, (map.get(wh.id) || 0) + pcs);
    });
    return map;
  }, [existingSoldData, actualWarehouseProducts]);

  const oldEffDate = useMemo(
    () =>
      planItem
        ? getClosedDateKey(planItem) || getPlanDateKey(planItem) || getTodayDateStr()
        : getTodayDateStr(),
    [planItem]
  );

  const getBaseAvailablePiecesForWh = (whId: string): number => {
    const wh = actualWarehouseProducts.find((w) => w.id === whId);
    if (!wh) return 0;
    const chron = warehouseChronologyMap.get(whId);
    const livePieces = chron ? chron.currentPieces : wh.totalPieces || 0;
    const oldPcs = oldPiecesByWhId.get(whId) || 0;
    const availNow = Math.max(0, Math.round((livePieces + oldPcs) * 100) / 100);
    const effDate = closeDate || oldEffDate || getTodayDateStr();
    if (effDate && chron) {
      const intakeYmd = resolveWarehouseProductIntakeDate(wh);
      if (intakeYmd && effDate < intakeYmd) return 0;
      const snap = chron.getStockAtDate(effDate);
      const oldOnOrBefore = oldEffDate && oldEffDate <= effDate ? oldPcs : 0;
      return Math.max(
        0,
        Math.min(availNow, Math.round((snap.pieces + oldOnOrBefore) * 100) / 100)
      );
    }
    return availNow;
  };

  const getMaxQtyInUnit = (wh: WarehouseProduct, availPieces: number, targetUnit?: string): number => {
    const safeAvail = Math.max(0, availPieces);
    const u = (targetUnit || '').toLowerCase().trim();
    const pkgName = (wh.packageUnitName || '').toLowerCase().trim();
    const baseUnit = (wh.baseUnit || '').toLowerCase().trim();
    const piecesPerPkg = wh.piecesPerPackage && wh.piecesPerPackage > 1 ? wh.piecesPerPackage : 1;
    const volPerPiece = wh.volumePerPiece && wh.volumePerPiece > 0 ? wh.volumePerPiece : 1;

    if (pkgName && piecesPerPkg > 1 && u === pkgName) {
      return Math.max(0, Math.floor((safeAvail / piecesPerPkg) * 100) / 100);
    }
    if (
      baseUnit &&
      volPerPiece > 1 &&
      u === baseUnit &&
      u !== (wh.pieceUnitName || '').toLowerCase().trim()
    ) {
      return Math.max(0, Math.floor(safeAvail * volPerPiece * 100) / 100);
    }
    return Math.max(0, Math.floor(safeAvail * 100) / 100);
  };

  const getWarehouseSellingPriceForUnit = (wh: WarehouseProduct, targetUnit: string): number => {
    const baseMinPrice = wh.minSellingPrice !== undefined ? wh.minSellingPrice : wh.price || 0;
    const minUnitType = wh.minSellingPricingUnitType || wh.pricingUnitType || 'piece';
    const pkgCount = Math.max(1, wh.piecesPerPackage || 1);

    if (wh.packageUnitName && targetUnit === wh.packageUnitName) {
      return minUnitType === 'package'
        ? baseMinPrice
        : Math.round(baseMinPrice * pkgCount * 100) / 100;
    }
    if (targetUnit === wh.pieceUnitName || !wh.packageUnitName) {
      return minUnitType === 'piece'
        ? baseMinPrice
        : Math.round((baseMinPrice / pkgCount) * 100) / 100;
    }
    return baseMinPrice;
  };

  // Marketplace save/remove handlers
  const handleSaveDeliveredItem = (item: {
    wh: WarehouseProduct;
    unit: string;
    qty: number;
    unitPrice: number;
    existingIndex: number;
  }) => {
    const fullName = `${item.wh.brand} - ${item.wh.name} ${item.wh.mark1 ? `[${item.wh.mark1}]` : ''}`.trim();
    const total = Math.round(item.qty * item.unitPrice * 100) / 100;
    const built: ProductItem = {
      id:
        item.existingIndex >= 0 && products[item.existingIndex]?.id
          ? products[item.existingIndex].id
          : 'prod_' + Math.random().toString(36).substring(2, 7),
      warehouseId: item.wh.id,
      name: fullName,
      unit: item.unit,
      quantity: item.qty,
      unitPrice: item.unitPrice,
      originalUnitPrice: item.unitPrice,
      discountPercent: 0,
      discountAmount: 0,
      totalPrice: total,
    };

    setIsPlannedActionConfirmed(true);
    setProducts((prev) => {
      if (item.existingIndex >= 0 && item.existingIndex < prev.length) {
        const copy = [...prev];
        copy[item.existingIndex] = built;
        return copy;
      }
      // Add mode: accumulate quantity if same product + unit + unitPrice already exists, else prepend new row
      const matchIdx = prev.findIndex(
        (p) =>
          p.warehouseId === item.wh.id &&
          p.unit === item.unit &&
          Math.abs((p.originalUnitPrice ?? p.unitPrice ?? 0) - item.unitPrice) < 0.001
      );
      if (matchIdx !== -1) {
        const existing = prev[matchIdx];
        const nextQty = Math.round(((existing.quantity || 0) + item.qty) * 1000) / 1000;
        const copy = [...prev];
        copy[matchIdx] = {
          ...existing,
          quantity: nextQty,
          unitPrice: item.unitPrice,
          originalUnitPrice: item.unitPrice,
          discountPercent: 0,
          discountAmount: 0,
          totalPrice: Math.round(nextQty * item.unitPrice * 100) / 100,
        };
        return copy;
      }
      return [built, ...prev];
    });
  };

  const handleRemoveDeliveredItem = (index: number) => {
    setProducts((prev) => prev.filter((_, i) => i !== index));
  };

  const handleUpdateDeliveredDirect = (
    index: number,
    qty: number,
    unitPrice: number,
    unit: string
  ) => {
    setIsPlannedActionConfirmed(true);
    setProducts((prev) =>
      prev.map((p, i) => {
        if (i !== index) return p;
        const total = Math.round(qty * unitPrice * 100) / 100;
        return {
          ...p,
          unit,
          quantity: qty,
          unitPrice,
          originalUnitPrice: unitPrice,
          discountPercent: 0,
          discountAmount: 0,
          totalPrice: total,
        };
      })
    );
  };

  const handleSaveDeliveredReturn = (productId: string, qty: number) => {
    setReturnsMap((prev) => {
      if (qty <= 0) {
        const next = { ...prev };
        delete next[productId];
        return next;
      }
      return { ...prev, [productId]: qty };
    });
    if (qty > 0) setIsPlannedActionConfirmed(true);
  };

  const handleSavePreDbReturn = (item: {
    wh: WarehouseProduct;
    unit: string;
    qty: number;
    unitPrice: number;
    existingId: string | null;
  }) => {
    const built: ExtraReturnItem = {
      id: item.existingId || `ext_ret_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      warehouseId: item.wh.id,
      name: `${item.wh.brand} - ${item.wh.name} ${item.wh.mark1 ? `[${item.wh.mark1}]` : ''}`.trim(),
      unit: item.unit,
      quantity: item.qty,
      unitPrice: item.unitPrice,
      totalPrice: Math.round(item.qty * item.unitPrice * 100) / 100,
    };
    setExtraReturns((prev) => {
      if (item.existingId) {
        return prev.map((r) => (r.id === item.existingId ? built : r));
      }
      return [built, ...prev];
    });
    setIsPlannedActionConfirmed(true);
  };

  const handleUpdatePreDbDirect = (
    id: string,
    qty: number,
    unitPrice: number,
    unit: string
  ) => {
    setIsPlannedActionConfirmed(true);
    setExtraReturns((prev) =>
      prev.map((r) =>
        r.id === id
          ? {
              ...r,
              unit,
              quantity: qty,
              unitPrice,
              totalPrice: Math.round(qty * unitPrice * 100) / 100,
            }
          : r
      )
    );
  };

  const handleRemovePreDbReturn = (id: string) => {
    setExtraReturns((prev) => prev.filter((r) => r.id !== id));
  };

  // Return totals
  const totalDirectReturnValue = Object.entries(returnsMap).reduce((sum, [pId, qty]) => {
    const numQty = typeof qty === 'number' ? qty : Number(qty) || 0;
    if (numQty <= 0) return sum;
    const prod = clientProducts.find((p) => p.id === pId);
    return sum + numQty * (prod?.unitPrice || 0);
  }, 0);
  const totalExtraReturnValue = extraReturns.reduce((sum, r) => sum + (r.totalPrice || 0), 0);
  const totalReturnValue = Math.round((totalDirectReturnValue + totalExtraReturnValue) * 100) / 100;

  const totalDirectReturnCount = Object.values(returnsMap).reduce<number>((sum, qty) => {
    const numQty = typeof qty === 'number' ? qty : Number(qty) || 0;
    return sum + (numQty > 0 ? numQty : 0);
  }, 0);
  const totalExtraReturnCount = extraReturns.reduce((sum, r) => {
    const q = typeof r.quantity === 'number' ? r.quantity : 0;
    return sum + (q > 0 ? q : 0);
  }, 0);
  const totalReturnCount = totalDirectReturnCount + totalExtraReturnCount;
  const hasReturns = totalReturnCount > 0;

  // Debt & balance impact preview
  const currentClientDebt = useMemo(
    () => Math.max(0, Math.round((resolvedClient?.currentDebt || 0) * 100) / 100),
    [resolvedClient]
  );
  const currentClientAdvance = useMemo(
    () => Math.max(0, Math.round((resolvedClient?.currentAdvance || 0) * 100) / 100),
    [resolvedClient]
  );

  const balanceImpactSummary = useMemo(() => {
    const currentNetDebt = Math.round((currentClientDebt - currentClientAdvance) * 100) / 100;

    const oldFinAmt = Math.max(
      0,
      Math.round((existingFinancialData.totalFinancialAmount || 0) * 100) / 100
    );
    const oldProducts = existingSoldData.productsDelivered || [];
    const oldDeliveryPayment = existingSoldData.deliveryPayment;
    const oldProdTotalValue = oldProducts.reduce(
      (sum, p) =>
        sum + (p.totalPrice !== undefined ? p.totalPrice : (p.quantity || 0) * (p.unitPrice || 0)),
      0
    );
    const oldPayType = oldDeliveryPayment?.paymentType || 'qarzga';
    const oldProdPaidAmt =
      oldProducts.length === 0
        ? 0
        : oldDeliveryPayment?.paidAmount !== undefined
        ? oldDeliveryPayment.paidAmount
        : oldPayType === 'qarzga'
        ? 0
        : oldProdTotalValue;
    const oldProdNetDebtEffect =
      oldProducts.length > 0 ? Math.round((oldProdTotalValue - oldProdPaidAmt) * 100) / 100 : 0;

    const newFinAmt = hasPayment ? Math.max(0, Math.round(totalPaymentUsd * 100) / 100) : 0;
    const finDebtDelta = Math.round((oldFinAmt - newFinAmt) * 100) / 100;

    const newProdTotalValue = hasProducts
      ? Math.max(0, Math.round(totalDeliveredSum * 100) / 100)
      : 0;
    const newProdPaidAmt = hasProducts
      ? Math.max(0, Math.round(totalDeliveryPaidUsd * 100) / 100)
      : 0;
    const newProdNetDebtEffect = hasProducts
      ? Math.round((newProdTotalValue - newProdPaidAmt) * 100) / 100
      : 0;
    const prodDebtDelta = Math.round((newProdNetDebtEffect - oldProdNetDebtEffect) * 100) / 100;

    const oldReturnVal = (planItem?.productsReturned || []).reduce(
      (sum, r) => sum + Math.max(0, (Number(r.quantity) || 0) * (Number(r.unitPrice) || 0)),
      0
    );
    const returnVal = hasReturns && totalReturnValue > 0 ? Math.round(totalReturnValue * 100) / 100 : 0;
    const returnDebtDelta = Math.round((oldReturnVal - returnVal) * 100) / 100;

    const totalNetDebtDelta =
      Math.round((finDebtDelta + prodDebtDelta + returnDebtDelta) * 100) / 100;
    const projectedNetDebt = Math.round((currentNetDebt + totalNetDebtDelta) * 100) / 100;
    const projectedDebt = projectedNetDebt >= 0 ? projectedNetDebt : 0;
    const projectedAdvance =
      projectedNetDebt < 0 ? Math.round(Math.abs(projectedNetDebt) * 100) / 100 : 0;

    return {
      currentNetDebt,
      newFinAmt,
      newProdTotalValue,
      newProdPaidAmt,
      returnVal,
      totalNetDebtDelta,
      projectedNetDebt,
      projectedDebt,
      projectedAdvance,
    };
  }, [
    planItem?.productsReturned,
    currentClientDebt,
    currentClientAdvance,
    existingFinancialData,
    existingSoldData,
    hasPayment,
    totalPaymentUsd,
    hasProducts,
    totalDeliveredSum,
    totalDeliveryPaidUsd,
    hasReturns,
    totalReturnValue,
  ]);

  // Validation
  const deliveryValidation = useMemo(() => {
    const errors: string[] = [];
    const warnings: string[] = [];
    if (!planItem) return { errors, warnings };

    const todayKey = getTodayDateStr();
    const isReopened = Boolean(planItem.reopenedAt && !planItem.closedAt);
    const planIsClosed = !isReopened && Boolean(planItem.isClosed || planItem.status === 'yopildi');
    const effectiveDate =
      closeDate || getClosedDateKey(planItem) || getPlanDateKey(planItem) || todayKey;

    if (!planIsClosed && closeDate && closeDate > todayKey) {
      errors.push(`Kelajakdagi sanaga (${closeDate}) hisobot saqlab bo'lmaydi!`);
    }

    if (!planIsClosed && closeDate && originalPlanDate && closeDate !== originalPlanDate) {
      const allPlansList = storageService.getDailyPlans();
      const conflict = allPlansList.find(
        (p) =>
          p.id !== planItem.id &&
          p.clientId === planItem.clientId &&
          (p.isClosed || p.status === 'yopildi') &&
          (getClosedDateKey(p) || getPlanDateKey(p)) === closeDate
      );
      if (conflict) {
        errors.push(`${closeDate} sanasida ushbu mijoz bo'yicha allaqachon yopilgan hisobot mavjud!`);
      }
    }

    if (validProductsList.length > 0) {
      const allPlansList = storageService.getDailyPlans();
      const allClientsList = storageService.getClients();
      const reqPiecesByWhId = new Map<string, number>();

      validProductsList.forEach((p) => {
        const wh = p.warehouseId
          ? actualWarehouseProducts.find((w) => w.id === p.warehouseId)
          : actualWarehouseProducts.find((w) =>
              isMatchingWarehouseProduct(w, p, actualWarehouseProducts)
            );
        if (!wh) return;
        const pcs = convertQuantityToPieces(wh, Number(p.quantity) || 0, p.unit);
        reqPiecesByWhId.set(wh.id, (reqPiecesByWhId.get(wh.id) || 0) + pcs);
      });

      reqPiecesByWhId.forEach((reqPieces, whId) => {
        const wh = actualWarehouseProducts.find((w) => w.id === whId);
        if (!wh) return;

        const intakeYmd = resolveWarehouseProductIntakeDate(wh);
        if (effectiveDate && intakeYmd && effectiveDate < intakeYmd) {
          errors.push(
            `"${wh.brand} - ${wh.name}" omborga ${intakeYmd} sanasida kiritilgan — oldingi sanaga (${effectiveDate}) sotib bo'lmaydi!`
          );
          return;
        }

        const chron =
          warehouseChronologyMap.get(whId) ||
          buildWarehouseProductChronology(
            wh,
            allPlansList,
            allClientsList,
            undefined,
            actualWarehouseProducts
          );
        const livePieces = chron ? chron.currentPieces : wh.totalPieces || 0;
        const oldPcs = oldPiecesByWhId.get(whId) || 0;
        const availNow = Math.round((livePieces + oldPcs) * 100) / 100;
        if (reqPieces > availNow + 0.01) {
          errors.push(
            `"${wh.brand} - ${wh.name}" uchun qoldiq yetarli emas (Talab: ${reqPieces}, Mavjud: ${availNow})!`
          );
        }
      });

      const extraOrderDisc = typeof orderDiscountAmount === 'number' ? orderDiscountAmount : 0;
      let remDisc = extraOrderDisc;
      validProductsList.forEach((p, idx, arr) => {
        if (!p.warehouseId || !(Number(p.quantity) > 0)) return;
        const wh = actualWarehouseProducts.find((w) => w.id === p.warehouseId);
        if (!wh) return;
        const minPrice = getWarehouseSellingPriceForUnit(wh, p.unit);
        if (!(minPrice > 0)) return;
        const rowVal =
          p.totalPrice !== undefined ? p.totalPrice : (p.quantity || 0) * (p.unitPrice || 0);
        let adjustedTotal = rowVal;
        if (extraOrderDisc > 0 && rowDiscountedDeliveredSum > 0) {
          const share =
            idx === arr.length - 1
              ? remDisc
              : Math.min(
                  rowVal,
                  Math.round(extraOrderDisc * (rowVal / rowDiscountedDeliveredSum) * 100) / 100
                );
          remDisc = Math.max(0, Math.round((remDisc - share) * 100) / 100);
          adjustedTotal = Math.max(0, Math.round((rowVal - share) * 100) / 100);
        }
        const effUnitPrice = adjustedTotal / (Number(p.quantity) || 1);
        if (effUnitPrice < minPrice - 0.01) {
          const msg = `"${wh.brand} - ${wh.name}" sotish narxi (${effUnitPrice.toFixed(2)} $) eng kam narxdan (${minPrice} $) past!`;
          warnings.push(msg);
          if (userRole === 'admin' && !reportNote.trim()) {
            errors.push('Eng kam narxdan past sotish uchun izohga sabab yozing.');
          }
        }
      });
    }

    return { errors, warnings };
  }, [
    planItem,
    closeDate,
    originalPlanDate,
    validProductsList,
    actualWarehouseProducts,
    warehouseChronologyMap,
    oldPiecesByWhId,
    orderDiscountAmount,
    rowDiscountedDeliveredSum,
    userRole,
    reportNote,
  ]);

  const buildFormProductsAndReturns = () => {
    const extraOrderDisc = typeof orderDiscountAmount === 'number' ? orderDiscountAmount : 0;
    let remainingDiscToDistribute = extraOrderDisc;

    const validProducts = validProductsList.map((p, idx, arr) => {
      if (extraOrderDisc <= 0 || rowDiscountedDeliveredSum <= 0) return p;
      const rowVal =
        p.totalPrice !== undefined ? p.totalPrice : (p.quantity || 0) * (p.unitPrice || 0);
      const share =
        idx === arr.length - 1
          ? remainingDiscToDistribute
          : Math.min(
              rowVal,
              Math.round(extraOrderDisc * (rowVal / rowDiscountedDeliveredSum) * 100) / 100
            );
      remainingDiscToDistribute = Math.max(
        0,
        Math.round((remainingDiscToDistribute - share) * 100) / 100
      );
      const adjustedTotal = Math.max(0, Math.round((rowVal - share) * 100) / 100);
      const baseRowVal = (p.quantity || 0) * (p.originalUnitPrice ?? p.unitPrice ?? 0);
      const newDiscountAmount = Math.round(((p.discountAmount || 0) + share) * 100) / 100;
      const newDiscountPercent =
        adjustedTotal <= 0 && baseRowVal > 0
          ? 100
          : baseRowVal > 0
          ? Math.min(100, Math.round((newDiscountAmount / baseRowVal) * 100 * 100) / 100)
          : p.discountPercent || 0;
      return {
        ...p,
        discountPercent: newDiscountPercent,
        discountAmount: newDiscountAmount,
        totalPrice: adjustedTotal,
      };
    });

    const directReturned = Object.entries(returnsMap)
      .filter(([, qty]) => (typeof qty === 'number' ? qty > 0 : Number(qty) > 0))
      .map(([prodId, qty]) => {
        const numQty = typeof qty === 'number' ? qty : Number(qty);
        const original = clientProducts.find((p) => p.id === prodId);
        return {
          productId: prodId,
          name: original?.name || 'Mahsulot',
          unit: original?.unit || 'dona',
          quantity: numQty,
          unitPrice: original?.unitPrice || 0,
          warehouseId: original?.warehouseId,
        };
      });

    const extraReturnedList = extraReturns
      .filter((r) => r.name.trim() !== '' && typeof r.quantity === 'number' && r.quantity > 0)
      .map((r) => ({
        productId: r.id,
        name: r.name,
        unit: r.unit,
        quantity: typeof r.quantity === 'number' ? r.quantity : 0,
        unitPrice: typeof r.unitPrice === 'number' ? r.unitPrice : 0,
        warehouseId: r.warehouseId || undefined,
      }));

    return { validProducts, productsReturned: [...directReturned, ...extraReturnedList] };
  };

  const buildFinancialAndDeliveryPay = (validProducts: ProductItem[]) => {
    const finNoteCombined = [combinedPaymentSummary.autoBreakdownNote, paymentNote.trim()]
      .filter(Boolean)
      .join(' | ');

    const financialData =
      hasPayment && totalPaymentUsd > 0
        ? {
            method: combinedPaymentSummary.primaryMethod,
            methodLabel: combinedPaymentSummary.methodLabel,
            amount: totalPaymentUsd,
            amountUzs: totalPaymentUzs > 0 ? totalPaymentUzs : undefined,
            exchangeRate: totalPaymentUzs > 0 ? numExchangeRate : undefined,
            currency: 'USD',
            note: finNoteCombined,
            splits: activePaymentSplits,
          }
        : undefined;

    const effectivePaid = totalDeliveryPaidUsd;
    const effectiveDeliveryUzs =
      deliveryPayMode !== 'qarzga' && effectivePaid > 0 && totalDeliveryPaidUzs > 0
        ? Math.round(totalDeliveryPaidUzs)
        : undefined;

    const deliveryPayData: DeliveryPaymentInfo | undefined =
      validProducts.length > 0
        ? {
            paymentType: deliveryPaymentSummary.paymentType,
            paymentLabel: deliveryPaymentSummary.paymentLabel,
            currency: 'USD',
            paidAmount: effectivePaid,
            paidAmountUzs: effectiveDeliveryUzs,
            exchangeRate: effectiveDeliveryUzs ? numExchangeRate : undefined,
            totalAmount: totalDeliveredSum,
            debtAmount: remainingDeliveryDebtUsd,
            splits: activeDeliverySplits.length > 0 ? activeDeliverySplits : undefined,
            isPartialCredit: remainingDeliveryDebtUsd > 0 && effectivePaid > 0,
          }
        : undefined;

    return { financialData, deliveryPayData };
  };

  const hasSavedPlanActions = Boolean(
    hasExistingSoldProducts ||
      hasExistingFinancialAction ||
      (planItem?.productsReturned && planItem.productsReturned.length > 0) ||
      (planItem?.actionsHistory &&
        planItem.actionsHistory.some(
          (h) =>
            (h.productsDelivered && h.productsDelivered.length > 0) ||
            (h.productsReturned && h.productsReturned.length > 0) ||
            Boolean(h.financialAction && h.financialAction.amount > 0)
        ))
  );
  const canPreviewNakladnoy = Boolean(
    hasProducts ||
      hasReturns ||
      hasPayment ||
      (planItem?.productsReturned && planItem.productsReturned.length > 0) ||
      (planItem && !(Boolean(planItem.reopenedAt && !planItem.closedAt)) && Boolean(planItem.isClosed || planItem.status === 'yopildi') && hasSavedPlanActions)
  );

  const handleOpenNakladnoy = () => {
    if (!planItem || !canPreviewNakladnoy) return;
    const { validProducts, productsReturned } = buildFormProductsAndReturns();
    const { financialData, deliveryPayData } = buildFinancialAndDeliveryPay(validProducts);

    const hasDraftPayment = Boolean(financialData);
    const hasDraftProducts = validProducts.length > 0;
    const hasDraftReturns = productsReturned.length > 0;

    let previewPlan: DailyPlanItem = planItem;
    const hasSavedReturns = Boolean(planItem.productsReturned && planItem.productsReturned.length > 0);
    if (hasDraftPayment || hasDraftProducts || hasDraftReturns || hasSavedReturns) {
      const mergedHistory = (planItem.actionsHistory || []).map((entry) => ({
        ...entry,
        financialAction: hasDraftPayment ? undefined : entry.financialAction,
        productsDelivered: hasDraftProducts ? undefined : entry.productsDelivered,
        deliveryPayment: hasDraftProducts ? undefined : entry.deliveryPayment,
        productsReturned: undefined,
      }));
      previewPlan = {
        ...planItem,
        actionsHistory: mergedHistory,
        financialAction: hasDraftPayment ? financialData : planItem.financialAction,
        productsDelivered: hasDraftProducts ? validProducts : planItem.productsDelivered,
        deliveryPayment: hasDraftProducts ? deliveryPayData : planItem.deliveryPayment,
        productsReturned: productsReturned.length > 0 ? productsReturned : undefined,
      };
    }

    const effectiveDateKey =
      closeDate || getClosedDateKey(planItem) || getPlanDateKey(planItem) || getTodayDateStr();

    const draftClient: Client | undefined = resolvedClient
      ? {
          ...resolvedClient,
          currentDebt: balanceImpactSummary.projectedDebt,
          currentAdvance: balanceImpactSummary.projectedAdvance,
        }
      : undefined;

    setNakladnoyPreview(
      extractYukXatiData([previewPlan], draftClient, effectiveDateKey, actualWarehouseProducts)
    );
  };

  const executeSaveReport = (closeAfterSave: boolean) => {
    if (!planItem) return;
    if (guardOfflineMutation('Hisobot topshirish')) return;
    if (deliveryValidation.errors.length > 0) {
      setSubmitError(deliveryValidation.errors[0]);
      setActiveTab('nakladnoy');
      return;
    }
    setSubmitError(null);

    const isReopened = Boolean(planItem.reopenedAt && !planItem.closedAt);
    const isClosedNow = !isReopened && Boolean(planItem.isClosed || planItem.status === 'yopildi');
    if (isClosedNow && userRole !== 'admin') {
      setSubmitError(
        "Yopilgan rejani tahrirlash uchun avval uni 'Faol rejalarga qayta ochish' tugmasi orqali oching."
      );
      return;
    }

    const { validProducts, productsReturned } = buildFormProductsAndReturns();
    const { financialData, deliveryPayData } = buildFinancialAndDeliveryPay(validProducts);

    const hasExistingReturns = Boolean(
      planItem.productsReturned && planItem.productsReturned.length > 0
    );
    const hasFinancialOrProducts =
      Boolean(financialData) || validProducts.length > 0 || productsReturned.length > 0;
    const isClearingExistingOps =
      (hasExistingFinancialAction && !financialData) ||
      (hasExistingSoldProducts && validProducts.length === 0) ||
      (hasExistingReturns && productsReturned.length === 0);

    const hasAnyActionOrData =
      isPlannedActionConfirmed ||
      hasFinancialOrProducts ||
      isClearingExistingOps ||
      isEditingFinancialAction ||
      isEditingSoldProducts;

    if (hasReminder && !isClosedNow) {
      const effectiveRemNote = reminderNote.trim() || reportNote.trim();
      if (!reminderDate) {
        setReminderError('Eslatma uchun sanani tanlang!');
        return;
      }
      if (!effectiveRemNote) {
        setReminderError('Eslatma izohini kiriting!');
        return;
      }
      setReminderError(null);
      if (onSaveReminder) {
        onSaveReminder({
          clientId: planItem.clientId,
          planId: planItem.id,
          reminderDate,
          note: effectiveRemNote,
        });
      }
      if (!hasAnyActionOrData && !closeAfterSave) {
        onClose();
        return;
      }
    }

    if (!hasFinancialOrProducts && !isClearingExistingOps && closeAfterSave && onCloseWithoutAction) {
      setCloseSelectedParts([]);
      setCloseNoteDraft(
        reportNote.trim() ||
          (hasReminder && reminderNote.trim()
            ? `Eslatma (${reminderDate}): ${reminderNote.trim()}`
            : '')
      );
      setCloseModalError(null);
      setIsCloseWithoutActionModalOpen(true);
      return;
    }

    if (!hasAnyActionOrData) {
      onClose();
      return;
    }

    onSaveReport(
      planItem.id,
      {
        actionDone,
        financialAction: financialData,
        productsDelivered: validProducts.length > 0 ? validProducts : undefined,
        deliveryPayment: validProducts.length > 0 ? deliveryPayData : undefined,
        productsReturned,
        replaceReturnedProducts: true,
        reportNote: reportNote.trim(),
      },
      closeAfterSave,
      closeDate
    );
    onClose();
  };

  const handleSaveReminderOnly = () => {
    if (!planItem) return;
    if (guardOfflineMutation("Eslatma qo'shish")) return;
    const effectiveRemNote = reminderNote.trim() || reportNote.trim();
    if (!reminderDate) {
      setReminderError('Eslatma uchun sanani tanlang!');
      return;
    }
    if (!effectiveRemNote) {
      setReminderError('Eslatma izohini kiriting!');
      return;
    }
    setReminderError(null);
    if (onSaveReminder) {
      onSaveReminder({
        clientId: planItem.clientId,
        planId: planItem.id,
        reminderDate,
        note: effectiveRemNote,
      });
      setReminderSuccessMsg(`Eslatma ${reminderDate} sanasiga saqlandi!`);
      setTimeout(() => setReminderSuccessMsg(null), 3500);
    }
  };

  if (!isOpen || !planItem) return null;

  const isReopenedActive = Boolean(planItem.reopenedAt && !planItem.closedAt);
  const isClosed = !isReopenedActive && Boolean(planItem.isClosed || planItem.status === 'yopildi');
  const isAgentClosedReadOnly = isClosed && userRole !== 'admin';
  const mahsulotBadgeCount = validProductsList.length + totalReturnCount;

  // Closed plan clicked -> show Yuk xati directly with Qayta ochish button at the bottom
  if (isClosed) {
    const effectiveClosedDateKey =
      getClosedDateKey(planItem) || getPlanDateKey(planItem) || getTodayDateStr();
    const closedYukXatiData = extractYukXatiData(
      [planItem],
      resolvedClient || undefined,
      effectiveClosedDateKey,
      actualWarehouseProducts
    );
    return (
      <div className="fixed inset-0 z-50 flex items-stretch sm:items-center justify-center p-0 sm:p-4 bg-black/65 backdrop-blur-xs overflow-hidden">
        <div className="relative w-full h-[100dvh] sm:h-[90dvh] sm:max-h-[860px] sm:max-w-4xl bg-white rounded-none sm:rounded-3xl shadow-2xl border-0 sm:border sm:border-neutral-200 flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150">
          <div className="shrink-0 px-4 py-3 bg-neutral-900 text-white flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <FileText className="w-4 h-4 text-rose-400 shrink-0" />
              <span className="font-bold text-sm sm:text-base truncate">
                {hasSavedPlanActions
                  ? `Yuk xati № ${closedYukXatiData.docNumber}`
                  : planItem.clientName}
              </span>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-9 h-9 rounded-xl hover:bg-neutral-700 text-neutral-300 hover:text-white flex items-center justify-center transition cursor-pointer shrink-0"
              aria-label="Yopish"
              title="Yopish"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-3 sm:p-6 bg-[#F4FAFF]">
            {hasSavedPlanActions ? (
              <NakladnayaSheet data={closedYukXatiData} variant="standard" />
            ) : (() => {
              const plannedParts = getPlannedActionParts(planItem.plannedAction);
              const doneParts = getPlanDoneParts(planItem);
              const realNote = getPlanRealNote(planItem);
              const allRelevantParts: PlanActionPart[] = Array.from(
                new Set<PlanActionPart>([...plannedParts, ...doneParts])
              );

              return (
                <div className="max-w-lg mx-auto my-4 sm:my-8 bg-white rounded-3xl border border-neutral-200 shadow-sm p-5 sm:p-6 space-y-4">
                  <div className="flex items-center gap-3 pb-3 border-b border-neutral-100">
                    <div className="w-11 h-11 rounded-2xl bg-amber-50 border border-amber-200 flex items-center justify-center shrink-0">
                      <Lock className="w-5 h-5 text-amber-700" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-base font-extrabold text-neutral-900 truncate">
                        {planItem.clientName}
                      </div>
                      <div className="text-xs font-semibold text-amber-800">
                        Moliyaviy va mahsulot amalisiz yopilgan
                      </div>
                    </div>
                  </div>

                  {/* Planned actions done / not done status */}
                  <div className="space-y-2">
                    <div className="text-xs font-bold text-neutral-700 uppercase tracking-wide">
                      Rejadagi amallar holati
                    </div>
                    {allRelevantParts.length > 0 ? (
                      <div className="space-y-2">
                        {allRelevantParts.map((part) => {
                          const wasDone = doneParts.includes(part);
                          return (
                            <div
                              key={part}
                              className={`px-3.5 py-2.5 rounded-xl border flex items-center justify-between gap-2 text-xs sm:text-sm font-bold ${
                                wasDone
                                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                                  : 'bg-rose-50 border-rose-200 text-rose-900'
                              }`}
                            >
                              <div className="flex items-center gap-2">
                                {wasDone ? (
                                  <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                                ) : (
                                  <XCircle className="w-4 h-4 text-rose-700 shrink-0" />
                                )}
                                <span>
                                  {wasDone
                                    ? getPlanActionPartDoneLabel(part)
                                    : getPlanActionPartLabel(part)}
                                </span>
                              </div>
                              <span
                                className={`text-[11px] font-bold px-2 py-0.5 rounded-md ${
                                  wasDone
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : 'bg-rose-100 text-rose-800'
                                }`}
                              >
                                {wasDone ? 'Bajarildi' : 'Bajarilmadi'}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="px-3.5 py-2.5 rounded-xl bg-neutral-50 border border-neutral-200 text-xs text-neutral-600">
                        Rejada amal belgilanmagan.
                      </div>
                    )}
                  </div>

                  {/* Note / Close reason */}
                  <div className="space-y-1.5">
                    <div className="text-xs font-bold text-neutral-700 uppercase tracking-wide">
                      Izoh
                    </div>
                    <div className="p-3.5 rounded-xl bg-neutral-50 border border-neutral-200 text-sm font-semibold text-neutral-900 leading-relaxed whitespace-pre-wrap break-words">
                      {realNote || 'Izoh kiritilmagan'}
                    </div>
                  </div>
                </div>
              );
            })()}
          </div>

          {onQuickReopen && (
            <div className="shrink-0 px-4 py-3 bg-white border-t border-neutral-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  if (guardOfflineMutation('Rejani qayta ochish')) return;
                  onQuickReopen(planItem.id);
                }}
                className="w-full sm:w-auto px-5 py-3 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-sm font-extrabold flex items-center justify-center gap-2 shadow-sm transition cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Qayta ochish</span>
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="fixed inset-0 z-50 flex items-stretch sm:items-center justify-center p-0 sm:p-4 bg-black/60 backdrop-blur-xs overflow-hidden">
        <div className="relative w-full h-[100dvh] sm:h-[88dvh] sm:max-h-[820px] sm:max-w-2xl bg-neutral-50 rounded-none sm:rounded-3xl shadow-2xl border-0 sm:border sm:border-neutral-200 flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150">
          {/* TOP HEADER: Client Name + Current Debt + Corner X Button */}
          <div className="shrink-0 px-4 sm:px-5 py-3.5 bg-white border-b border-neutral-200 flex items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <h2 className="text-lg sm:text-xl font-extrabold font-display text-neutral-900 truncate leading-snug">
                {planItem.clientName}
              </h2>
              <div className="mt-1 flex items-center gap-2 flex-wrap">
                <span
                  className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg text-xs font-extrabold font-mono border ${
                    currentClientDebt > 0
                      ? 'bg-rose-50 text-rose-700 border-rose-200'
                      : currentClientAdvance > 0
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-neutral-100 text-neutral-700 border-neutral-200'
                  }`}
                >
                  {currentClientDebt > 0
                    ? `Hozirgi qarz: ${formatMoney(currentClientDebt)}`
                    : currentClientAdvance > 0
                    ? `Avans (haqdor): ${formatMoney(currentClientAdvance)}`
                    : 'Hozirgi qarz: 0 $'}
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-10 h-10 rounded-xl bg-neutral-100 hover:bg-neutral-200 text-neutral-700 hover:text-neutral-900 flex items-center justify-center transition shrink-0 cursor-pointer"
              aria-label="Yopish"
              title="Yopish"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Read-only banner if closed for agent */}
          {isAgentClosedReadOnly && (
            <div className="shrink-0 px-4 py-2.5 bg-amber-50 border-b border-amber-200 flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2 text-xs font-bold text-amber-900">
                <Lock className="w-4 h-4 text-amber-600 shrink-0" />
                <span>Ushbu reja yopilgan (faqat ko&apos;rish rejimi).</span>
              </div>
              {onQuickReopen && (
                <button
                  type="button"
                  onClick={() => onQuickReopen(planItem.id)}
                  className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer inline-flex items-center gap-1"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Qayta ochish</span>
                </button>
              )}
            </div>
          )}

          {/* MAIN SCROLLABLE CONTENT */}
          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-5 space-y-4">
            {/* TAB 1: MAHSULOT (Default) */}
            {activeTab === 'mahsulot' && (
              <MahsulotTabView
                subView={mahsulotSubView}
                onChangeSubView={setMahsulotSubView}
                disabled={isAgentClosedReadOnly}
                warehouseProducts={actualWarehouseProducts}
                clientProducts={clientProducts}
                selectedProducts={products}
                returnsMap={returnsMap}
                extraReturns={extraReturns}
                getAvailablePiecesForWh={getBaseAvailablePiecesForWh}
                getMaxQtyInUnit={getMaxQtyInUnit}
                getSellingPriceForUnit={getWarehouseSellingPriceForUnit}
                onSaveDeliveredItem={handleSaveDeliveredItem}
                onUpdateDeliveredDirect={handleUpdateDeliveredDirect}
                onRemoveDeliveredItem={handleRemoveDeliveredItem}
                onSaveDeliveredReturn={handleSaveDeliveredReturn}
                onSavePreDbReturn={handleSavePreDbReturn}
                onUpdatePreDbDirect={handleUpdatePreDbDirect}
                onRemovePreDbReturn={handleRemovePreDbReturn}
                onRequestConfirmDelete={(opts) => setConfirmDeleteAction(opts)}
                totalDeliveredSum={totalDeliveredSum}
                totalReturnValue={totalReturnValue}
                totalReturnCount={totalReturnCount}
              />
            )}

            {/* TAB 2: TO'LOV */}
            {activeTab === 'tolov' && (() => {
              const generalEntries = FIVE_PAYMENT_METHODS.filter((m) => {
                const usdVal = Number(methodAmountsUsd[m.id] || 0);
                const uzsVal = Number(methodAmountsUzs[m.id] || 0);
                return m.isUsd ? usdVal > 0 : uzsVal > 0 || usdVal > 0;
              });
              const deliveryEntries =
                hasProducts && deliveryPayMode !== 'qarzga'
                  ? FIVE_PAYMENT_METHODS.filter((m) => {
                      const usdVal = Number(deliveryAmountsUsd[m.id] || 0);
                      const uzsVal = Number(deliveryAmountsUzs[m.id] || 0);
                      return m.isUsd ? usdVal > 0 : uzsVal > 0 || usdVal > 0;
                    })
                  : [];

              if (tolovSection === 'menu') {
                return (
                  <div className="space-y-4">
                    {/* 2 clean collapsible/closed main buttons (never stay selected) */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <button
                        type="button"
                        onClick={() => setTolovSection('general')}
                        className="group relative flex flex-col items-start justify-between gap-4 p-5 rounded-2xl bg-gradient-to-br from-emerald-600 to-emerald-700 hover:from-emerald-700 hover:to-emerald-800 text-white shadow-md transition active:scale-[0.99] cursor-pointer text-left min-h-[130px]"
                      >
                        <div className="w-12 h-12 rounded-2xl bg-white/15 flex items-center justify-center">
                          <Wallet className="w-6 h-6 text-white" />
                        </div>
                        <div>
                          <div className="text-lg font-extrabold font-display leading-snug">
                            Shunchaki to&apos;lov
                          </div>
                          <div className="text-xs text-emerald-100 mt-1">
                            {generalEntries.length > 0
                              ? `${generalEntries.length} ta to'lov • ${formatMoney(totalPaymentUsd)}`
                              : "Qarz yoki avans uchun to'lov qo'shish"}
                          </div>
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => setTolovSection('delivery')}
                        className="group relative flex flex-col items-start justify-between gap-4 p-5 rounded-2xl bg-gradient-to-br from-sky-600 to-blue-700 hover:from-sky-700 hover:to-blue-800 text-white shadow-md transition active:scale-[0.99] cursor-pointer text-left min-h-[130px]"
                      >
                        <div className="w-12 h-12 rounded-2xl bg-white/15 flex items-center justify-center">
                          <CreditCard className="w-6 h-6 text-white" />
                        </div>
                        <div>
                          <div className="text-lg font-extrabold font-display leading-snug">
                            Mahsulot uchun to&apos;lov
                          </div>
                          <div className="text-xs text-sky-100 mt-1">
                            {!hasProducts
                              ? "Avval Mahsulot bo'limidan mahsulot tanlang"
                              : deliveryPayMode === 'qarzga'
                              ? `To'liq nasiya • ${formatMoney(totalDeliveredSum)}`
                              : deliveryEntries.length > 0
                              ? `${deliveryEntries.length} ta to'lov • ${formatMoney(totalDeliveryPaidUsd)}`
                              : `${formatMoney(totalDeliveredSum)} uchun to'lov`}
                          </div>
                        </div>
                      </button>
                    </div>

                    {/* Compact list: Shunchaki to'lovlar (matching Mahsulot tab lists) */}
                    {generalEntries.length > 0 && (
                      <div className="rounded-2xl border border-emerald-200 bg-emerald-50/40 p-3.5 space-y-2.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-extrabold text-emerald-900">
                            Shunchaki to&apos;lovlar ({generalEntries.length})
                          </span>
                          <span className="font-mono font-extrabold text-emerald-700">
                            {formatMoney(totalPaymentUsd)}
                          </span>
                        </div>
                        <div className="divide-y divide-emerald-100">
                          {generalEntries.map((m) => {
                            const usdVal = Number(methodAmountsUsd[m.id] || 0);
                            const uzsVal = Number(methodAmountsUzs[m.id] || 0);
                            const dispUsd = m.isUsd
                              ? usdVal
                              : usdVal > 0
                              ? usdVal
                              : uzsVal > 0 && numExchangeRate >= 1
                              ? Math.round((uzsVal / numExchangeRate) * 100) / 100
                              : 0;
                            return (
                              <div
                                key={m.id}
                                className="py-2.5 flex items-center justify-between gap-2 flex-wrap text-xs"
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="font-bold text-neutral-900 truncate">
                                    {m.label}
                                  </div>
                                  <div className="text-[11px] font-mono text-emerald-700 font-bold mt-0.5">
                                    {m.isUsd
                                      ? formatMoney(dispUsd)
                                      : `${formatNumber(uzsVal)} so'm • ${formatMoney(dispUsd)}`}
                                  </div>
                                </div>
                                {!isAgentClosedReadOnly && (
                                  <div className="flex items-center gap-1.5 shrink-0">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setDirectPaymentEdit({
                                          section: 'general',
                                          methodId: m.id,
                                        })
                                      }
                                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-neutral-200 hover:border-emerald-400 text-[11px] font-bold text-neutral-700 hover:text-emerald-700 cursor-pointer min-h-[32px]"
                                    >
                                      <Pencil className="w-3 h-3" />
                                      <span>Tahrirlash</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setConfirmDeleteAction({
                                          title: "To'lovni olib tashlash",
                                          description: `Rostdan ham "${m.label}" to'lovini olib tashlamoqchimisiz?`,
                                          confirmLabel: "Olib tashlash",
                                          onConfirm: () => {
                                            if (m.isUsd) handleMethodUsdChange(m.id, '');
                                            else handleMethodUzsChange(m.id, '');
                                            if (selectedPaymentMethods.includes(m.id)) {
                                              handleTogglePaymentMethod(m.id);
                                            }
                                          },
                                        })
                                      }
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

                    {/* Compact list: Mahsulot uchun to'lovlar (matching Mahsulot tab lists) */}
                    {hasProducts && (deliveryPayMode === 'qarzga' || deliveryEntries.length > 0) && (
                      <div className="rounded-2xl border border-sky-200 bg-sky-50/40 p-3.5 space-y-2.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-extrabold text-sky-900">
                            Mahsulot uchun to&apos;lov
                            {deliveryEntries.length > 0 ? ` (${deliveryEntries.length})` : ''}
                          </span>
                          <span className="font-mono font-extrabold text-sky-800">
                            {deliveryPayMode === 'qarzga'
                              ? `Nasiya: ${formatMoney(totalDeliveredSum)}`
                              : formatMoney(totalDeliveryPaidUsd)}
                          </span>
                        </div>
                        {deliveryPayMode === 'qarzga' ? (
                          <div className="py-1 flex items-center justify-between gap-2 text-xs">
                            <span className="font-bold text-rose-700">
                              To&apos;liq nasiya (qarzga yozilgan)
                            </span>
                            {!isAgentClosedReadOnly && (
                              <button
                                type="button"
                                onClick={() => setTolovSection('delivery')}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-neutral-200 hover:border-sky-400 text-[11px] font-bold text-neutral-700 hover:text-sky-700 cursor-pointer min-h-[32px]"
                              >
                                <Pencil className="w-3 h-3" />
                                <span>Tahrirlash</span>
                              </button>
                            )}
                          </div>
                        ) : (
                          <div className="divide-y divide-sky-100">
                            {deliveryEntries.map((m) => {
                              const usdVal = Number(deliveryAmountsUsd[m.id] || 0);
                              const uzsVal = Number(deliveryAmountsUzs[m.id] || 0);
                              const dispUsd = m.isUsd
                                ? usdVal
                                : usdVal > 0
                                ? usdVal
                                : uzsVal > 0 && numExchangeRate >= 1
                                ? Math.round((uzsVal / numExchangeRate) * 100) / 100
                                : 0;
                              return (
                                <div
                                  key={m.id}
                                  className="py-2.5 flex items-center justify-between gap-2 flex-wrap text-xs"
                                >
                                  <div className="min-w-0 flex-1">
                                    <div className="font-bold text-neutral-900 truncate">
                                      {m.label}
                                    </div>
                                    <div className="text-[11px] font-mono text-sky-800 font-bold mt-0.5">
                                      {m.isUsd
                                        ? formatMoney(dispUsd)
                                        : `${formatNumber(uzsVal)} so'm • ${formatMoney(dispUsd)}`}
                                    </div>
                                  </div>
                                  {!isAgentClosedReadOnly && (
                                    <div className="flex items-center gap-1.5 shrink-0">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setDirectPaymentEdit({
                                            section: 'delivery',
                                            methodId: m.id,
                                          })
                                        }
                                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-neutral-200 hover:border-sky-400 text-[11px] font-bold text-neutral-700 hover:text-sky-700 cursor-pointer min-h-[32px]"
                                      >
                                        <Pencil className="w-3 h-3" />
                                        <span>Tahrirlash</span>
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setConfirmDeleteAction({
                                            title: "To'lovni olib tashlash",
                                            description: `Rostdan ham "${m.label}" to'lovini olib tashlamoqchimisiz?`,
                                            confirmLabel: "Olib tashlash",
                                            onConfirm: () => {
                                              if (m.isUsd) handleDeliveryMethodUsdChange(m.id, '');
                                              else handleDeliveryMethodUzsChange(m.id, '');
                                              if (selectedDeliveryMethods.includes(m.id)) {
                                                handleToggleDeliveryMethod(m.id);
                                              }
                                            },
                                          })
                                        }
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
                            {remainingDeliveryDebtUsd > 0 && (
                              <div className="pt-2 flex items-center justify-between text-[11px] font-bold text-amber-800">
                                <span>Nasiya qoldig&apos;i:</span>
                                <span className="font-mono">{formatMoney(remainingDeliveryDebtUsd)}</span>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {directPaymentEdit && (
                      <PaymentMethodEntryModal
                        title={
                          directPaymentEdit.section === 'general'
                            ? "Shunchaki to'lov"
                            : "Mahsulot uchun to'lov"
                        }
                        methodId={directPaymentEdit.methodId}
                        mode="edit"
                        selectedMethods={
                          directPaymentEdit.section === 'general'
                            ? selectedPaymentMethods
                            : selectedDeliveryMethods
                        }
                        amountsUsd={
                          directPaymentEdit.section === 'general'
                            ? methodAmountsUsd
                            : deliveryAmountsUsd
                        }
                        amountsUzs={
                          directPaymentEdit.section === 'general'
                            ? methodAmountsUzs
                            : deliveryAmountsUzs
                        }
                        exchangeRateStr={splitExchangeRate}
                        numExchangeRate={numExchangeRate}
                        isRateLocked={isMethodRateLocked(
                          directPaymentEdit.section,
                          directPaymentEdit.methodId
                        )}
                        rateLockedLabel={exchangeRateLockedLabel}
                        remainingUsd={
                          directPaymentEdit.section === 'delivery'
                            ? remainingDeliveryDebtUsd
                            : undefined
                        }
                        onToggleMethod={
                          directPaymentEdit.section === 'general'
                            ? handleTogglePaymentMethod
                            : handleToggleDeliveryMethod
                        }
                        onUsdChange={
                          directPaymentEdit.section === 'general'
                            ? handleMethodUsdChange
                            : handleDeliveryMethodUsdChange
                        }
                        onUzsChange={
                          directPaymentEdit.section === 'general'
                            ? handleMethodUzsChange
                            : handleDeliveryMethodUzsChange
                        }
                        onExchangeRateChange={handleExchangeRateChange}
                        onLockExchangeRate={() =>
                          lockExchangeRateOwner(
                            directPaymentEdit.section,
                            directPaymentEdit.methodId
                          )
                        }
                        onRequestConfirmDelete={(opts) => setConfirmDeleteAction(opts)}
                        onClose={() => setDirectPaymentEdit(null)}
                      />
                    )}
                  </div>
                );
              }

              if (tolovSection === 'general') {
                return (
                  <div className="space-y-3">
                    <div className="sticky -top-4 sm:-top-5 z-20 -mx-4 sm:-mx-5 px-4 sm:px-5 pt-4 sm:pt-5 pb-3 bg-neutral-50/95 backdrop-blur-xs border-b border-neutral-200/80 flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setTolovSection('menu')}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-neutral-100 hover:bg-neutral-200 text-neutral-800 text-xs font-bold cursor-pointer min-h-[40px]"
                      >
                        <ArrowLeft className="w-4 h-4" />
                        <span>Ortga</span>
                      </button>
                      <span className="text-sm font-extrabold text-neutral-900">
                        Shunchaki to&apos;lov
                      </span>
                    </div>

                    <div className="rounded-2xl bg-white border border-neutral-200 p-4 space-y-3 shadow-2xs">
                      <PaymentMethodsBlock
                        title="Shunchaki to'lov"
                        selectedMethods={selectedPaymentMethods}
                        amountsUsd={methodAmountsUsd}
                        amountsUzs={methodAmountsUzs}
                        exchangeRateStr={splitExchangeRate}
                        numExchangeRate={numExchangeRate}
                        disabled={isAgentClosedReadOnly}
                        onToggleMethod={handleTogglePaymentMethod}
                        onUsdChange={handleMethodUsdChange}
                        onUzsChange={handleMethodUzsChange}
                        onExchangeRateChange={handleExchangeRateChange}
                        isMethodRateLocked={(mId) => isMethodRateLocked('general', mId)}
                        rateLockedLabel={exchangeRateLockedLabel}
                        onLockExchangeRate={(mId) => lockExchangeRateOwner('general', mId)}
                        totalUsd={totalPaymentUsd}
                        onRequestConfirmDelete={(opts) => setConfirmDeleteAction(opts)}
                      />
                    </div>
                  </div>
                );
              }

              // tolovSection === 'delivery'
              return (
                <div className="space-y-3">
                  <div className="sticky -top-4 sm:-top-5 z-20 -mx-4 sm:-mx-5 px-4 sm:px-5 pt-4 sm:pt-5 pb-3 bg-neutral-50/95 backdrop-blur-xs border-b border-neutral-200/80 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setTolovSection('menu')}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-neutral-100 hover:bg-neutral-200 text-neutral-800 text-xs font-bold cursor-pointer min-h-[40px]"
                    >
                      <ArrowLeft className="w-4 h-4" />
                      <span>Ortga</span>
                    </button>
                    <span className="text-sm font-extrabold text-neutral-900">
                      Mahsulot uchun to&apos;lov
                    </span>
                  </div>

                  <div className="rounded-2xl bg-white border border-neutral-200 p-4 space-y-3.5 shadow-2xs">
                    {!hasProducts ? (
                      <button
                        type="button"
                        onClick={() => {
                          setActiveTab('mahsulot');
                          setMahsulotSubView('deliver');
                        }}
                        className="w-full py-3 rounded-xl border border-dashed border-rose-300 bg-rose-50/40 text-xs font-bold text-rose-700 hover:bg-rose-50 cursor-pointer"
                      >
                        Mahsulot berish bo&apos;limiga o&apos;tish
                      </button>
                    ) : (
                      <>
                        {/* 3 mode buttons: To'liq to'lov, Qisman to'lov, To'liq nasiya */}
                        <div className="grid grid-cols-3 gap-2">
                          {(
                            [
                              { id: 'full', label: "To'liq to'lov" },
                              { id: 'partial', label: "Qisman to'lov" },
                              { id: 'qarzga', label: "To'liq nasiya" },
                            ] as const
                          ).map((opt) => {
                            const active = deliveryPayMode === opt.id;
                            return (
                              <button
                                key={opt.id}
                                type="button"
                                disabled={isAgentClosedReadOnly}
                                onClick={() => setDeliveryPayMode(opt.id)}
                                className={`py-2.5 px-2 rounded-xl border text-xs font-extrabold transition cursor-pointer min-h-[44px] leading-tight ${
                                  active
                                    ? opt.id === 'qarzga'
                                      ? 'bg-rose-600 text-white border-rose-700 shadow-xs'
                                      : opt.id === 'partial'
                                      ? 'bg-amber-500 text-white border-amber-600 shadow-xs'
                                      : 'bg-emerald-600 text-white border-emerald-700 shadow-xs'
                                    : 'bg-neutral-50 text-neutral-700 border-neutral-200 hover:bg-neutral-100'
                                }`}
                              >
                                {opt.label}
                              </button>
                            );
                          })}
                        </div>

                        {deliveryPayMode !== 'qarzga' ? (
                          <div className="space-y-3">
                            {/* Total value + inline discount (% or $) */}
                            <div className="p-3 rounded-xl bg-neutral-50 border border-neutral-200 space-y-2.5">
                              <div className="flex items-center justify-between gap-2 flex-wrap">
                                <div>
                                  <div className="text-[11px] font-bold text-neutral-500">
                                    Mahsulotlar umumiy qiymati
                                  </div>
                                  <div className="flex items-baseline gap-2">
                                    <span className="font-mono text-lg font-extrabold text-neutral-900">
                                      {formatMoney(totalDeliveredSum)}
                                    </span>
                                    {totalDeliveredSum < rowDiscountedDeliveredSum && (
                                      <span className="font-mono text-xs text-neutral-400 line-through">
                                        {formatMoney(rowDiscountedDeliveredSum)}
                                      </span>
                                    )}
                                  </div>
                                </div>

                                <div className="flex items-center gap-1.5">
                                  <div className="inline-flex rounded-lg border border-neutral-200 bg-white overflow-hidden">
                                    <button
                                      type="button"
                                      disabled={isAgentClosedReadOnly}
                                      onClick={() => setDiscountInputMode('percent')}
                                      className={`px-2 py-1.5 text-xs font-bold cursor-pointer flex items-center gap-0.5 ${
                                        discountInputMode === 'percent'
                                          ? 'bg-neutral-900 text-white'
                                          : 'text-neutral-600'
                                      }`}
                                      title="Foizda chegirma"
                                    >
                                      <Percent className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={isAgentClosedReadOnly}
                                      onClick={() => setDiscountInputMode('amount')}
                                      className={`px-2 py-1.5 text-xs font-bold cursor-pointer flex items-center gap-0.5 ${
                                        discountInputMode === 'amount'
                                          ? 'bg-neutral-900 text-white'
                                          : 'text-neutral-600'
                                      }`}
                                      title="Summada chegirma ($)"
                                    >
                                      <DollarSign className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                  <input
                                    type="number"
                                    inputMode="decimal"
                                    step="any"
                                    min="0"
                                    disabled={isAgentClosedReadOnly}
                                    placeholder={discountInputMode === 'percent' ? 'Chegirma %' : 'Chegirma $'}
                                    value={
                                      discountInputMode === 'percent'
                                        ? orderDiscountPercent === ''
                                          ? ''
                                          : orderDiscountPercent
                                        : orderDiscountAmount === ''
                                        ? ''
                                        : orderDiscountAmount
                                    }
                                    onChange={(e) =>
                                      discountInputMode === 'percent'
                                        ? handleOrderDiscountPercentChange(e.target.value)
                                        : handleOrderDiscountAmountChange(e.target.value)
                                    }
                                    className="w-28 px-2.5 py-1.5 rounded-lg bg-white border border-neutral-300 focus:border-rose-500 font-mono text-sm font-bold outline-none"
                                  />
                                </div>
                              </div>
                            </div>

                            {isFullDeliveryDiscount ? (
                              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800 flex items-center gap-2">
                                <CheckCircle2 className="w-4 h-4 shrink-0" />
                                <span>100% chegirma berildi — to&apos;lanadigan summa 0 $.</span>
                              </div>
                            ) : (
                              <PaymentMethodsBlock
                                title="Mahsulot uchun to'lov"
                                selectedMethods={selectedDeliveryMethods}
                                amountsUsd={deliveryAmountsUsd}
                                amountsUzs={deliveryAmountsUzs}
                                exchangeRateStr={splitExchangeRate}
                                numExchangeRate={numExchangeRate}
                                disabled={isAgentClosedReadOnly}
                                onToggleMethod={handleToggleDeliveryMethod}
                                onUsdChange={handleDeliveryMethodUsdChange}
                                onUzsChange={handleDeliveryMethodUzsChange}
                                onExchangeRateChange={handleExchangeRateChange}
                                isMethodRateLocked={(mId) => isMethodRateLocked('delivery', mId)}
                                rateLockedLabel={exchangeRateLockedLabel}
                                onLockExchangeRate={(mId) => lockExchangeRateOwner('delivery', mId)}
                                totalUsd={totalDeliveryPaidUsd}
                                targetUsd={totalDeliveredSum}
                                remainingUsd={remainingDeliveryDebtUsd}
                                onRequestConfirmDelete={(opts) => setConfirmDeleteAction(opts)}
                              />
                            )}
                          </div>
                        ) : (
                          <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 flex items-center justify-between gap-2 text-sm">
                            <span className="font-bold text-rose-800">
                              To&apos;liq nasiya (qarzga yoziladi):
                            </span>
                            <span className="font-mono font-extrabold text-rose-700 text-base">
                              {formatMoney(totalDeliveredSum)}
                            </span>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                </div>
              );
            })()}

            {/* TAB 3: NAKLADNOY */}
            {activeTab === 'nakladnoy' && (
              <div className="space-y-4">
                {/* Planned Action Card (above Hozirgi qarz holati) with Edit button */}
                <div className="rounded-2xl bg-amber-50/70 border border-amber-200 p-3.5 flex items-start justify-between gap-2.5 shadow-2xs">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-1.5 text-[11px] font-bold text-amber-900 uppercase tracking-wide">
                      <Phone className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                      <span>Rejadagi amal</span>
                    </div>
                    <div className="text-sm font-extrabold text-neutral-900">
                      {planItem.plannedAction
                        ? formatPlannedActionText(planItem.plannedAction)
                        : 'Belgilanmagan'}
                    </div>
                    {((planItem.plannedAmount && planItem.plannedAmount > 0) || planItem.planNote) && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[11px]">
                        {planItem.plannedAmount !== undefined && planItem.plannedAmount > 0 && (
                          <span className="font-mono font-bold text-emerald-900 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md">
                            Undirish: {formatMoney(planItem.plannedAmount)}
                          </span>
                        )}
                        {planItem.planNote && (
                          <span className="font-medium text-neutral-800 bg-white border border-amber-200/80 px-2 py-0.5 rounded-md break-words">
                            {planItem.planNote}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                  {!isAgentClosedReadOnly && (
                    <button
                      type="button"
                      onClick={() => {
                        setDraftPlannedAction(planItem.plannedAction || 'joyiga borildi');
                        setDraftPlannedAmount(
                          planItem.plannedAmount && planItem.plannedAmount > 0
                            ? String(planItem.plannedAmount)
                            : ''
                        );
                        setDraftPlanNote(planItem.planNote || '');
                        setIsEditPlannedModalOpen(true);
                      }}
                      className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white hover:bg-amber-100 border border-amber-300 text-xs font-bold text-amber-900 transition cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      <span>Tahrirlash</span>
                    </button>
                  )}
                </div>

                {/* Current Debt State Card */}
                <div className="rounded-2xl bg-white border border-neutral-200 p-4 space-y-3 shadow-2xs">
                  <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-neutral-100">
                    <span className="text-xs font-bold text-neutral-500 uppercase tracking-wide">
                      Hozirgi qarz holati
                    </span>
                    <span
                      className={`font-mono text-base font-extrabold ${
                        currentClientDebt > 0
                          ? 'text-rose-700'
                          : currentClientAdvance > 0
                          ? 'text-emerald-700'
                          : 'text-neutral-800'
                      }`}
                    >
                      {currentClientDebt > 0
                        ? formatMoney(currentClientDebt)
                        : currentClientAdvance > 0
                        ? `+${formatMoney(currentClientAdvance)} (avans)`
                        : '0 $'}
                    </span>
                  </div>

                  <div className="space-y-1.5 text-xs">
                    {hasProducts && (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-neutral-600">
                            Berilayotgan mahsulotlar ({validProductsList.length})
                          </span>
                          <div className="flex items-baseline gap-1.5">
                            {typeof orderDiscountAmount === 'number' && orderDiscountAmount > 0 && (
                              <span className="font-mono text-[11px] text-neutral-400 line-through">
                                {formatMoney(rowDiscountedDeliveredSum)}
                              </span>
                            )}
                            <span className="font-mono font-bold text-neutral-900">
                              {formatMoney(totalDeliveredSum)}
                            </span>
                          </div>
                        </div>

                        {rowDiscountedDeliveredSum > 0 && !isAgentClosedReadOnly && (
                          <div className="p-2.5 rounded-xl bg-neutral-50 border border-neutral-200 flex items-center justify-between gap-2 flex-wrap">
                            <span className="text-[11px] font-bold text-neutral-600">
                              Chegirma <span className="font-medium text-neutral-400">(ixtiyoriy)</span>
                            </span>
                            <div className="flex items-center gap-1.5">
                              <div className="inline-flex rounded-lg border border-neutral-200 bg-white overflow-hidden">
                                <button
                                  type="button"
                                  onClick={() => setDiscountInputMode('percent')}
                                  className={`px-2 py-1.5 text-xs font-bold cursor-pointer flex items-center gap-0.5 ${
                                    discountInputMode === 'percent'
                                      ? 'bg-neutral-900 text-white'
                                      : 'text-neutral-600'
                                  }`}
                                  title="Foizda chegirma"
                                >
                                  <Percent className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDiscountInputMode('amount')}
                                  className={`px-2 py-1.5 text-xs font-bold cursor-pointer flex items-center gap-0.5 ${
                                    discountInputMode === 'amount'
                                      ? 'bg-neutral-900 text-white'
                                      : 'text-neutral-600'
                                  }`}
                                  title="Summada chegirma ($)"
                                >
                                  <DollarSign className="w-3.5 h-3.5" />
                                </button>
                              </div>
                              <input
                                type="number"
                                inputMode="decimal"
                                step="any"
                                min="0"
                                placeholder={discountInputMode === 'percent' ? '%' : '$'}
                                value={
                                  discountInputMode === 'percent'
                                    ? orderDiscountPercent === ''
                                      ? ''
                                      : orderDiscountPercent
                                    : orderDiscountAmount === ''
                                    ? ''
                                    : orderDiscountAmount
                                }
                                onChange={(e) =>
                                  discountInputMode === 'percent'
                                    ? handleOrderDiscountPercentChange(e.target.value)
                                    : handleOrderDiscountAmountChange(e.target.value)
                                }
                                className="w-24 px-2.5 py-1.5 rounded-lg bg-white border border-neutral-300 focus:border-rose-500 font-mono text-xs font-bold outline-none"
                              />
                              {typeof orderDiscountAmount === 'number' && orderDiscountAmount > 0 && (
                                <button
                                  type="button"
                                  onClick={() => handleOrderDiscountPercentChange('')}
                                  className="p-1.5 rounded-lg text-neutral-400 hover:text-rose-600 hover:bg-rose-50 transition cursor-pointer"
                                  title="Chegirmani olib tashlash"
                                  aria-label="Chegirmani olib tashlash"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                        )}

                        {typeof orderDiscountAmount === 'number' && orderDiscountAmount > 0 && (
                          <div className="flex items-center justify-between">
                            <span className="text-neutral-600">
                              Chegirma
                              {typeof orderDiscountPercent === 'number' && orderDiscountPercent > 0
                                ? ` (${orderDiscountPercent}%)`
                                : ''}
                            </span>
                            <span className="font-mono font-bold text-neutral-900">
                              -{formatMoney(orderDiscountAmount)}
                            </span>
                          </div>
                        )}
                      </div>
                    )}
                    {hasProducts && totalDeliveryPaidUsd > 0 && (
                      <div className="flex items-center justify-between">
                        <span className="text-neutral-600">Mahsulot uchun to&apos;lov</span>
                        <span className="font-mono font-bold text-emerald-700">
                          -{formatMoney(totalDeliveryPaidUsd)}
                        </span>
                      </div>
                    )}
                    {hasProducts && remainingDeliveryDebtUsd > 0 && (
                      <div className="flex items-center justify-between">
                        <span className="text-neutral-600">Mahsulotdan nasiya</span>
                        <span className="font-mono font-bold text-rose-700">
                          +{formatMoney(remainingDeliveryDebtUsd)}
                        </span>
                      </div>
                    )}
                    {hasReturns && (
                      <div className="flex items-center justify-between">
                        <span className="text-neutral-600">
                          Qaytarilayotgan mahsulotlar ({totalReturnCount})
                        </span>
                        <span className="font-mono font-bold text-amber-700">
                          -{formatMoney(totalReturnValue)}
                        </span>
                      </div>
                    )}
                    {hasPayment && (
                      <div className="flex items-center justify-between">
                        <span className="text-neutral-600">Shunchaki to&apos;lov</span>
                        <span className="font-mono font-bold text-emerald-700">
                          -{formatMoney(totalPaymentUsd)}
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="pt-2.5 border-t border-neutral-100 flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold text-neutral-800">
                      Yakuniy kutilayotgan holat:
                    </span>
                    <span
                      className={`font-mono text-base font-extrabold ${
                        balanceImpactSummary.projectedDebt > 0
                          ? 'text-rose-700'
                          : balanceImpactSummary.projectedAdvance > 0
                          ? 'text-emerald-700'
                          : 'text-neutral-800'
                      }`}
                    >
                      {balanceImpactSummary.projectedDebt > 0
                        ? `Qarz: ${formatMoney(balanceImpactSummary.projectedDebt)}`
                        : balanceImpactSummary.projectedAdvance > 0
                        ? `Avans: ${formatMoney(balanceImpactSummary.projectedAdvance)}`
                        : '0 $'}
                    </span>
                  </div>

                  {/* Compact close date row */}
                  <div className="pt-2 border-t border-neutral-100 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs text-neutral-600">
                      <Calendar className="w-3.5 h-3.5 text-rose-600" />
                      <span>Sana:</span>
                      <strong className="font-mono text-neutral-900">
                        {formatDateDMY(closeDate)}
                      </strong>
                    </div>
                    {!isAgentClosedReadOnly && (
                      <button
                        type="button"
                        onClick={() => setShowDatePicker((p) => !p)}
                        className="text-xs font-bold text-rose-700 hover:underline cursor-pointer"
                      >
                        {showDatePicker ? 'Yopish' : "O'zgartirish"}
                      </button>
                    )}
                  </div>
                  {showDatePicker && !isAgentClosedReadOnly && (
                    <input
                      type="date"
                      max={getTodayDateStr()}
                      value={closeDate}
                      onChange={(e) => setCloseDate(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-neutral-300 font-mono text-sm outline-none focus:border-rose-500"
                    />
                  )}
                </div>

                {/* Validation errors / warnings */}
                {(submitError || deliveryValidation.errors.length > 0) && (
                  <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-800 flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                    <span>{submitError || deliveryValidation.errors[0]}</span>
                  </div>
                )}
                {deliveryValidation.warnings.length > 0 && (
                  <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs font-semibold text-amber-900 space-y-1">
                    {deliveryValidation.warnings.map((w, i) => (
                      <div key={i}>{w}</div>
                    ))}
                  </div>
                )}

                {/* Izoh */}
                <div className="rounded-2xl bg-white border border-neutral-200 p-4 space-y-2 shadow-2xs">
                  <label className="block text-xs font-extrabold text-neutral-800">
                    Izoh
                  </label>
                  <textarea
                    rows={3}
                    disabled={isAgentClosedReadOnly}
                    placeholder="Hisobot bo'yicha qo'shimcha izoh yozing..."
                    value={reportNote}
                    onChange={(e) => setReportNote(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl bg-neutral-50 focus:bg-white border border-neutral-200 focus:border-rose-500 text-sm outline-none resize-none"
                  />
                </div>

                {/* Eslatma */}
                <div className="rounded-2xl bg-white border border-neutral-200 p-4 space-y-3 shadow-2xs">
                  <label className="flex items-center justify-between gap-2 cursor-pointer">
                    <span className="flex items-center gap-2 text-xs font-extrabold text-neutral-800">
                      <BellRing className="w-4 h-4 text-indigo-600" />
                      <span>Eslatma qo&apos;shish</span>
                    </span>
                    <input
                      type="checkbox"
                      disabled={isAgentClosedReadOnly}
                      checked={hasReminder}
                      onChange={(e) => {
                        setHasReminder(e.target.checked);
                        setReminderError(null);
                      }}
                      className="w-4 h-4 accent-indigo-600 rounded cursor-pointer"
                    />
                  </label>

                  {hasReminder && (
                    <div className="space-y-2.5 pt-1">
                      <input
                        type="date"
                        disabled={isAgentClosedReadOnly}
                        value={reminderDate}
                        onChange={(e) => setReminderDate(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl border border-neutral-300 font-mono text-sm outline-none focus:border-indigo-500"
                      />
                      <textarea
                        rows={2}
                        disabled={isAgentClosedReadOnly}
                        placeholder="Eslatma matni..."
                        value={reminderNote}
                        onChange={(e) => setReminderNote(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl bg-neutral-50 focus:bg-white border border-neutral-200 focus:border-indigo-500 text-sm outline-none resize-none"
                      />
                      {reminderError && (
                        <div className="text-xs font-bold text-rose-600">{reminderError}</div>
                      )}
                      {reminderSuccessMsg && (
                        <div className="text-xs font-bold text-emerald-700">{reminderSuccessMsg}</div>
                      )}
                      {onSaveReminder && !isAgentClosedReadOnly && (
                        <button
                          type="button"
                          onClick={handleSaveReminderOnly}
                          className="w-full py-2.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-xs font-bold cursor-pointer"
                        >
                          Eslatmani saqlash
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {/* Action buttons: Nakladnoy ko'rish, Hisobotni saqlash, Saqlash va yopish */}
                <div className="space-y-2.5 pt-1">
                  <button
                    type="button"
                    disabled={!canPreviewNakladnoy}
                    onClick={handleOpenNakladnoy}
                    title={
                      !canPreviewNakladnoy
                        ? "Nakladnoyni ko'rish uchun avval mahsulot yoki to'lov kiriting"
                        : "Nakladnoy holatida ko'rish"
                    }
                    className={`w-full min-h-[48px] px-4 py-3 rounded-2xl border text-sm font-extrabold flex items-center justify-center gap-2 transition ${
                      canPreviewNakladnoy
                        ? 'bg-sky-50 hover:bg-sky-100 text-sky-800 border-sky-200 cursor-pointer'
                        : 'bg-neutral-100 text-neutral-400 border-neutral-200 cursor-not-allowed opacity-70'
                    }`}
                  >
                    <FileText className="w-4 h-4" />
                    <span>Nakladnoy holatida ko&apos;rish</span>
                  </button>

                  {!isAgentClosedReadOnly && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        onClick={() => executeSaveReport(false)}
                        className="min-h-[48px] px-4 py-3 rounded-2xl bg-white hover:bg-neutral-50 text-neutral-900 border border-neutral-300 text-sm font-extrabold flex items-center justify-center gap-2 transition cursor-pointer"
                      >
                        <Save className="w-4 h-4" />
                        <span>Hisobotni saqlash</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => executeSaveReport(true)}
                        className="min-h-[48px] px-4 py-3 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white shadow-sm text-sm font-extrabold flex items-center justify-center gap-2 transition cursor-pointer"
                      >
                        <FileCheck className="w-4 h-4" />
                        <span>Saqlash va yopish</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* BOTTOM TAB BAR: Mahsulot | To'lov | Nakladnoy */}
          <div className="shrink-0 bg-white border-t border-neutral-200 grid grid-cols-3 px-2 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
            <button
              type="button"
              onClick={() => setActiveTab('mahsulot')}
              className={`relative flex flex-col items-center justify-center gap-1 py-2 rounded-xl transition cursor-pointer ${
                activeTab === 'mahsulot'
                  ? 'text-rose-700 bg-rose-50'
                  : 'text-neutral-500 hover:text-neutral-800'
              }`}
            >
              <Package className="w-5 h-5" />
              <span className="text-xs font-extrabold">Mahsulot</span>
              {mahsulotBadgeCount > 0 && (
                <span className="absolute top-1 right-4 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-extrabold font-mono flex items-center justify-center">
                  {mahsulotBadgeCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('tolov')}
              className={`relative flex flex-col items-center justify-center gap-1 py-2 rounded-xl transition cursor-pointer ${
                activeTab === 'tolov'
                  ? 'text-emerald-700 bg-emerald-50'
                  : 'text-neutral-500 hover:text-neutral-800'
              }`}
            >
              <Wallet className="w-5 h-5" />
              <span className="text-xs font-extrabold">To&apos;lov</span>
              {(totalPaymentUsd > 0 || totalDeliveryPaidUsd > 0) && (
                <span className="absolute top-1.5 right-5 w-2 h-2 rounded-full bg-emerald-600" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('nakladnoy')}
              className={`relative flex flex-col items-center justify-center gap-1 py-2 rounded-xl transition cursor-pointer ${
                activeTab === 'nakladnoy'
                  ? 'text-sky-700 bg-sky-50'
                  : 'text-neutral-500 hover:text-neutral-800'
              }`}
            >
              <CreditCard className="w-5 h-5 hidden" />
              <FileText className="w-5 h-5" />
              <span className="text-xs font-extrabold">Nakladnoy</span>
            </button>
          </div>
        </div>
      </div>

      {/* Confirm Delete Modal */}
      {confirmDeleteAction && (
        <div className="fixed inset-0 z-[9998] bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-white rounded-2xl p-5 space-y-4 shadow-2xl">
            <div>
              <h3 className="text-base font-extrabold text-neutral-900">
                {confirmDeleteAction.title}
              </h3>
              <p className="text-xs text-neutral-600 mt-1">{confirmDeleteAction.description}</p>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteAction(null)}
                className="px-4 py-2 rounded-xl border border-neutral-200 text-xs font-semibold text-neutral-700 cursor-pointer"
              >
                Bekor qilish
              </button>
              <button
                type="button"
                onClick={() => {
                  const fn = confirmDeleteAction.onConfirm;
                  setConfirmDeleteAction(null);
                  fn();
                }}
                className="px-4 py-2 rounded-xl bg-rose-700 hover:bg-rose-800 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{confirmDeleteAction.confirmLabel}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Nakladnoy Preview Modal (Minimal Header: Doc number + X only) */}
      {nakladnoyPreview &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-[9999] bg-black/70 flex items-center justify-center p-2.5 sm:p-5"
            onClick={() => setNakladnoyPreview(null)}
          >
            <div
              className="bg-white w-full max-w-4xl max-h-[92dvh] rounded-2xl border border-black shadow-2xl flex flex-col overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-4 py-3 bg-neutral-900 text-white flex items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                  <FileText className="w-4 h-4 text-rose-400 shrink-0" />
                  <span className="font-bold text-sm truncate">
                    Yuk xati № {nakladnoyPreview.docNumber}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setNakladnoyPreview(null)}
                  className="p-1.5 rounded-lg hover:bg-neutral-700 text-neutral-300 hover:text-white transition cursor-pointer shrink-0"
                  title="Yopish"
                  aria-label="Yopish"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex-1 min-h-0 p-1.5 sm:p-6 overflow-y-auto overscroll-contain bg-[#F4FAFF]">
                <NakladnayaSheet data={nakladnoyPreview} variant="standard" />
              </div>
            </div>
          </div>,
          document.body
        )}
      {/* Edit Planned Action Modal */}
      {isEditPlannedModalOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-[9999] bg-black/65 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
            onClick={() => setIsEditPlannedModalOpen(false)}
          >
            <div
              className="w-full max-w-md bg-white rounded-3xl shadow-2xl border border-amber-100 overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-5 py-3.5 bg-amber-50 border-b border-amber-200 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[11px] font-bold text-amber-800">Rejadagi amalni tahrirlash</div>
                  <div className="text-sm font-extrabold text-neutral-900 truncate">
                    {planItem.clientName}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsEditPlannedModalOpen(false)}
                  className="w-8 h-8 rounded-xl bg-white hover:bg-amber-100 border border-amber-200 flex items-center justify-center text-neutral-600 cursor-pointer shrink-0"
                  aria-label="Yopish"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 space-y-4">
                <div className="space-y-2">
                  <label className="block text-xs font-bold text-neutral-800">
                    Rejadagi amal turi:
                  </label>
                  {(
                    [
                      { id: 'joyiga borildi', label: 'Joyiga borish' },
                      { id: 'telefon qilindi', label: 'Telefon qilish' },
                      {
                        id: 'telefon qilindi + joyiga borildi',
                        label: 'Telefon qilish + Joyiga borish',
                      },
                    ] as Array<{ id: PlanActionType; label: string }>
                  ).map((opt) => {
                    const active = draftPlannedAction === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setDraftPlannedAction(opt.id)}
                        className={`w-full px-3.5 py-2.5 rounded-xl border text-xs sm:text-sm font-bold flex items-center justify-between cursor-pointer transition ${
                          active
                            ? 'bg-amber-600 text-white border-amber-600'
                            : 'bg-white text-neutral-800 border-neutral-200 hover:bg-amber-50'
                        }`}
                      >
                        <span>{opt.label}</span>
                        {active && <Check className="w-4 h-4 stroke-[2.5]" />}
                      </button>
                    );
                  })}
                </div>

                <div>
                  <label className="block text-xs font-bold text-neutral-800 mb-1">
                    Undirish rejadagi summa (USD):
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={draftPlannedAmount}
                    onChange={(e) => setDraftPlannedAmount(e.target.value)}
                    placeholder="Masalan: 500"
                    className="w-full px-3.5 py-2 rounded-xl border border-neutral-300 text-sm font-mono font-bold outline-none focus:border-amber-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-neutral-800 mb-1">
                    Reja izohi:
                  </label>
                  <input
                    type="text"
                    value={draftPlanNote}
                    onChange={(e) => setDraftPlanNote(e.target.value)}
                    placeholder="Ixtiyoriy izoh..."
                    className="w-full px-3.5 py-2 rounded-xl border border-neutral-300 text-sm outline-none focus:border-amber-500"
                  />
                </div>
              </div>

              <div className="px-5 py-3.5 bg-neutral-50 border-t border-neutral-200 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsEditPlannedModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-neutral-300 bg-white text-xs font-bold text-neutral-700 cursor-pointer"
                >
                  Bekor qilish
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const numAmt = Number(draftPlannedAmount);
                    const updates = {
                      plannedAction: draftPlannedAction,
                      plannedAmount:
                        draftPlannedAmount.trim() && Number.isFinite(numAmt) && numAmt > 0
                          ? numAmt
                          : undefined,
                      planNote: draftPlanNote.trim() || undefined,
                    };
                    if (onUpdatePlannedDetails) {
                      onUpdatePlannedDetails(planItem.id, updates);
                    } else {
                      storageService.updateDailyPlanDetails(planItem.id, updates);
                    }
                    setActionDone(draftPlannedAction);
                    setIsEditPlannedModalOpen(false);
                  }}
                  className="px-5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <Check className="w-4 h-4 stroke-[2.5]" />
                  <span>Tayyor</span>
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Close Without Financial/Product Action Modal */}
      {isCloseWithoutActionModalOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-[9999] bg-black/65 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
            onClick={() => setIsCloseWithoutActionModalOpen(false)}
          >
            <div
              className="w-full max-w-md bg-white rounded-3xl shadow-2xl border border-rose-100 overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-5 py-3.5 bg-rose-50 border-b border-rose-200 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[11px] font-bold text-rose-800">
                    Rejani yopish (amalsiz)
                  </div>
                  <div className="text-sm font-extrabold text-neutral-900 truncate">
                    {planItem.clientName}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsCloseWithoutActionModalOpen(false)}
                  className="w-8 h-8 rounded-xl bg-white hover:bg-rose-100 border border-rose-200 flex items-center justify-center text-neutral-600 cursor-pointer shrink-0"
                  aria-label="Yopish"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 space-y-4">
                <p className="text-xs text-neutral-600 leading-relaxed">
                  Hech qanday moliyaviy yoki mahsulot amaliyoti bajarilmadi. Rejadagi qaysi amal(lar) bajarilganini tanlang va majburiy izoh yozing.
                </p>

                {(() => {
                  const plannedParts = getPlannedActionParts(planItem.plannedAction);
                  const options: PlanActionPart[] =
                    plannedParts.length > 0 ? plannedParts : ['telefon', 'joy'];
                  return (
                    <div className="space-y-2">
                      <label className="block text-xs font-bold text-neutral-800">
                        Qaysi amal bajarildi?
                      </label>
                      {options.map((part) => {
                        const checked = closeSelectedParts.includes(part);
                        return (
                          <button
                            key={part}
                            type="button"
                            role="checkbox"
                            aria-checked={checked}
                            onClick={() =>
                              setCloseSelectedParts((prev) =>
                                prev.includes(part)
                                  ? prev.filter((p) => p !== part)
                                  : [...prev, part]
                              )
                            }
                            className={`w-full px-3.5 py-2.5 rounded-xl border text-xs sm:text-sm font-bold flex items-center justify-between gap-3 cursor-pointer transition ${
                              checked
                                ? 'bg-emerald-50 text-emerald-950 border-emerald-500 ring-1 ring-emerald-500/30'
                                : 'bg-white text-neutral-800 border-neutral-300 hover:bg-neutral-50'
                            }`}
                          >
                            <span className="flex items-center gap-2.5 min-w-0">
                              <span
                                className={`w-5 h-5 rounded-md border-2 flex items-center justify-center shrink-0 transition ${
                                  checked
                                    ? 'bg-emerald-600 border-emerald-600 text-white'
                                    : 'bg-white border-neutral-300 text-transparent'
                                }`}
                              >
                                <Check className="w-3.5 h-3.5 stroke-[3]" />
                              </span>
                              <span className="truncate">{getPlanActionPartLabel(part)}</span>
                            </span>
                            <span
                              className={`text-[11px] font-bold px-2 py-0.5 rounded-md shrink-0 ${
                                checked
                                  ? 'bg-emerald-600 text-white'
                                  : 'bg-neutral-100 text-neutral-500'
                              }`}
                            >
                              {checked ? 'Bajarildi' : 'Bajarilmadi'}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  );
                })()}

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-neutral-800">
                    Izoh <span className="text-rose-600">* (majburiy)</span>
                  </label>
                  <textarea
                    rows={3}
                    value={closeNoteDraft}
                    onChange={(e) => {
                      setCloseNoteDraft(e.target.value);
                      if (closeModalError) setCloseModalError(null);
                    }}
                    placeholder="Masalan: Mijoz keyingi hafta to'lashini aytdi / Do'konda yo'q edi..."
                    className={`w-full px-3.5 py-2.5 rounded-xl border text-sm outline-none resize-none ${
                      closeModalError
                        ? 'border-rose-500 bg-rose-50/40'
                        : 'border-neutral-300 focus:border-rose-500'
                    }`}
                  />
                  {closeModalError && (
                    <div className="text-xs font-bold text-rose-600">{closeModalError}</div>
                  )}
                </div>
              </div>

              <div className="px-5 py-3.5 bg-neutral-50 border-t border-neutral-200 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsCloseWithoutActionModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-neutral-300 bg-white text-xs font-bold text-neutral-700 cursor-pointer"
                >
                  Bekor qilish
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const cleanNote = closeNoteDraft.trim();
                    if (!cleanNote) {
                      setCloseModalError('Iltimos, izoh yozing — bu maydon majburiy!');
                      return;
                    }
                    const doneOverride: PlanActionType | null =
                      combinePlanActionParts(closeSelectedParts) || null;
                    setIsCloseWithoutActionModalOpen(false);
                    onCloseWithoutAction?.(planItem.id, cleanNote, closeDate, doneOverride);
                    onClose();
                  }}
                  className="px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <FileCheck className="w-4 h-4" />
                  <span>Saqlash va yopish</span>
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
};
