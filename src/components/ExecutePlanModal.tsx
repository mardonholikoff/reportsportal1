import React, { useState, useMemo, useEffect } from 'react';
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
import { formatMoney, formatNumber, formatDateDMY, getAgentDisplayName } from '../utils/format';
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
  MapPin,
  CheckCircle,
  CreditCard,
  Package,
  Plus,
  Trash2,
  FileCheck,
  DollarSign,
  Lock,
  Undo2,
  Check,
  AlertCircle,
  Coins,
  Percent,
  Search,
  RotateCcw,
  ChevronDown,
  ChevronUp,
  Calculator,
  BellRing,
  Calendar,
  Edit3,
  AlertTriangle,
  FileText,
} from 'lucide-react';
import { YukXatiData, extractYukXatiData } from '../utils/yukXatiPdf';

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
      reportNote?: string;
    },
    closeAfterSave?: boolean,
    closeDate?: string
  ) => void;
  onCloseWithoutAction?: (planItemId: string, reason: string, closeDate?: string) => void;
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

const ACTION_OPTIONS: { id: PlanActionType; label: string }[] = [
  { id: 'telefon qilindi', label: 'Telefon qilindi' },
  { id: 'joyiga borildi', label: 'Joyiga borildi' },
  { id: 'telefon qilindi + joyiga borildi', label: 'Telefon qilindi + joyiga borildi' },
];

const FINANCIAL_PAYMENT_METHODS: { id: FinancialMethodType; label: string }[] = [
  { id: 'naqd', label: 'Naqd pul' },
  { id: 'bank_otkazma', label: "Bank o'tkazmasi" },
  { id: 'karta_otkazma', label: "Karta o'tkazmasi" },
  { id: 'qr_otkazma', label: "QR to'lov" },
];

const DELIVERY_PAYMENT_OPTIONS: { id: DeliveryPaymentType; label: string }[] = [
  { id: 'naqd', label: 'Naqd pul' },
  { id: 'bank', label: "Bank o'tkazmasi" },
  { id: 'karta', label: "Karta o'tkazmasi" },
  { id: 'qr', label: "QR to'lov" },
  { id: 'qarzga', label: 'Qarzga (Nasiya)' },
];

const createEmptyProductRow = (): ProductItem => ({
  id: 'prod_' + Math.random().toString(36).substring(2, 6),
  name: '',
  unit: 'dona',
  quantity: 1,
  unitPrice: 0,
  originalUnitPrice: 0,
  discountPercent: 0,
  discountAmount: 0,
  totalPrice: 0,
  warehouseId: '',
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

  // So'z yozib 3 ta so'z orqali qidirish imkoniyati (multi-word search)
  const filteredProducts = useMemo(() => {
    const trimmedQuery = query.trim();
    const matches = !trimmedQuery
      ? [...products]
      : products.filter((wh) => matchesWarehouseProductSearch(wh, trimmedQuery));

    if (disallowOutOfStock) {
      matches.sort((a, b) => {
        const aStock = availablePiecesMap && availablePiecesMap[a.id] !== undefined
          ? availablePiecesMap[a.id]
          : a.totalPieces || 0;
        const bStock = availablePiecesMap && availablePiecesMap[b.id] !== undefined
          ? availablePiecesMap[b.id]
          : b.totalPieces || 0;
        const aAvail = aStock > 0 ? 1 : 0;
        const bAvail = bStock > 0 ? 1 : 0;
        return bAvail - aAvail;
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
              Zaxira: <strong className="text-neutral-900">{getEffectiveStock(selectedProduct)}</strong> {selectedProduct.pieceUnitName || 'dona'}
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
                O'zgartirish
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
              <span>-- Boshqa (Qo'lda yozish) --</span>
              <span className="text-xs sm:text-[10px] text-neutral-400">Tanlovsiz</span>
            </button>
          )}
          {filteredProducts.length === 0 ? (
            <div className="p-4 sm:p-3 text-center text-neutral-500 text-sm sm:text-xs">
              "{query}" bo'yicha mahsulot topilmadi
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
  onSaveReminder,
  onUpdateSoldProducts,
  initialEditSoldProducts = false,
  onUpdateFinancialAction,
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

  // Load warehouse products enriched with live chronological stock (matches warehouse tables)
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

  // Collapsible accordion states (all start closed when modal opens)
  const [isCloseDateOpen, setIsCloseDateOpen] = useState<boolean>(false);
  const [isSection1Open, setIsSection1Open] = useState<boolean>(false);
  const [isSection2Open, setIsSection2Open] = useState<boolean>(false);
  const [isSection3Open, setIsSection3Open] = useState<boolean>(false);
  const [isSection4Open, setIsSection4Open] = useState<boolean>(false);
  const [isSection5Open, setIsSection5Open] = useState<boolean>(false);
  const [isSection6Open, setIsSection6Open] = useState<boolean>(false);

  // Section 1: Action done (initialized from plannedAction if set, but not marked confirmed until agent clicks or saves)
  const [actionDone, setActionDone] = useState<PlanActionType>('joyiga borildi');
  const [isPlannedActionConfirmed, setIsPlannedActionConfirmed] = useState<boolean>(false);
  const [showExtraActionSelector, setShowExtraActionSelector] = useState<boolean>(false);

  // Section 2: Financial payment (Supports single or multiple payment methods with optional UZS -> USD conversion + extra direct USD)
  const [hasPayment, setHasPayment] = useState(false);
  const [isEditingFinancialAction, setIsEditingFinancialAction] = useState(false);
  const [isPaymentUzsMode, setIsPaymentUzsMode] = useState(false);
  const [selectedPaymentMethods, setSelectedPaymentMethods] = useState<FinancialMethodType[]>(['naqd']);
  const [methodAmountsUsd, setMethodAmountsUsd] = useState<Partial<Record<FinancialMethodType, number | ''>>>({
    naqd: '',
    bank_otkazma: '',
    karta_otkazma: '',
    qr_otkazma: '',
  });
  const [methodAmountsUzs, setMethodAmountsUzs] = useState<Partial<Record<FinancialMethodType, number | ''>>>({
    naqd: '',
    bank_otkazma: '',
    karta_otkazma: '',
    qr_otkazma: '',
  });
  const [hasExtraDirectUsd, setHasExtraDirectUsd] = useState(false);
  const [extraDirectUsdAmount, setExtraDirectUsdAmount] = useState<number | ''>('');
  const [extraDirectUsdMethod, setExtraDirectUsdMethod] = useState<FinancialMethodType>('naqd');
  const [splitExchangeRate, setSplitExchangeRate] = useState<string>(() => {
    try {
      return localStorage.getItem('savdo_usd_uzs_rate_v1') || '12800';
    } catch {
      return '12800';
    }
  });
  const [paymentNote, setPaymentNote] = useState('');

  // Section 3: Products delivered (with bidirectional discount % / USD + multi-method / partial credit + optional UZS -> USD conversion + extra direct USD)
  const [hasProducts, setHasProducts] = useState(false);
  const [isEditingSoldProducts, setIsEditingSoldProducts] = useState(false);
  const [products, setProducts] = useState<ProductItem[]>([createEmptyProductRow()]);
  const [rowStockNotices, setRowStockNotices] = useState<Record<number, string>>({});
  const [revealedRowMinPrices, setRevealedRowMinPrices] = useState<Record<string, boolean>>({});
  const [orderDiscountPercent, setOrderDiscountPercent] = useState<number | ''>('');
  const [orderDiscountAmount, setOrderDiscountAmount] = useState<number | ''>('');
  const [deliveryPayMode, setDeliveryPayMode] = useState<'full' | 'partial' | 'qarzga'>('full');
  const [selectedDeliveryMethods, setSelectedDeliveryMethods] = useState<FinancialMethodType[]>(['naqd']);
  const [deliveryAmountsUsd, setDeliveryAmountsUsd] = useState<Partial<Record<FinancialMethodType, number | ''>>>({
    naqd: '',
    bank_otkazma: '',
    karta_otkazma: '',
    qr_otkazma: '',
  });
  const [deliveryAmountsUzs, setDeliveryAmountsUzs] = useState<Partial<Record<FinancialMethodType, number | ''>>>({
    naqd: '',
    bank_otkazma: '',
    karta_otkazma: '',
    qr_otkazma: '',
  });
  const [isDeliveryUzsMode, setIsDeliveryUzsMode] = useState(false);
  const [hasExtraDeliveryDirectUsd, setHasExtraDeliveryDirectUsd] = useState(false);
  const [extraDeliveryDirectUsdAmount, setExtraDeliveryDirectUsdAmount] = useState<number | ''>('');
  const [extraDeliveryDirectUsdMethod, setExtraDeliveryDirectUsdMethod] = useState<FinancialMethodType>('naqd');

  const existingSoldData = useMemo(
    () => getPlanSoldProductsData(planItem),
    [planItem, isOpen]
  );
  const hasExistingSoldProducts = existingSoldData.productsDelivered.length > 0;

  const existingFinancialData = useMemo(
    () => getPlanFinancialActionData(planItem),
    [planItem, isOpen]
  );
  const hasExistingFinancialAction = Boolean(
    existingFinancialData.financialAction && existingFinancialData.totalFinancialAmount > 0
  );

  const loadFinancialActionIntoForm = (finData: ReturnType<typeof getPlanFinancialActionData>) => {
    const fa = finData?.financialAction;
    if (!fa || fa.amount <= 0) return;
    setIsEditingFinancialAction(true);
    setHasPayment(true);
    setIsPlannedActionConfirmed(true);
    setHasExtraDirectUsd(false);
    setExtraDirectUsdAmount('');
    setExtraDirectUsdMethod('naqd');

    if (fa.exchangeRate && fa.exchangeRate > 0) {
      setSplitExchangeRate(String(fa.exchangeRate));
    }

    const hasUzs =
      Boolean(fa.amountUzs && fa.amountUzs > 0) ||
      Boolean(fa.splits && fa.splits.some((s) => s.amountUzs && s.amountUzs > 0));
    setIsPaymentUzsMode(hasUzs);

    if (fa.splits && fa.splits.length > 0) {
      const methods: FinancialMethodType[] = [];
      const nextUsd: Partial<Record<FinancialMethodType, number | ''>> = {
        naqd: '',
        bank_otkazma: '',
        karta_otkazma: '',
        qr_otkazma: '',
      };
      const nextUzs: Partial<Record<FinancialMethodType, number | ''>> = {
        naqd: '',
        bank_otkazma: '',
        karta_otkazma: '',
        qr_otkazma: '',
      };
      let foundExtraDirectUsd = 0;
      let foundExtraDirectMethod: FinancialMethodType = 'naqd';

      fa.splits.forEach((sp) => {
        const mId = sp.method || 'naqd';
        if (hasUzs && (!sp.amountUzs || sp.amountUzs <= 0)) {
          foundExtraDirectUsd += sp.amount || 0;
          foundExtraDirectMethod = mId;
        } else {
          if (!methods.includes(mId)) methods.push(mId);
          nextUsd[mId] = sp.amount;
          if (sp.amountUzs && sp.amountUzs > 0) {
            nextUzs[mId] = sp.amountUzs;
          }
        }
      });

      if (hasUzs && foundExtraDirectUsd > 0) {
        setHasExtraDirectUsd(true);
        setExtraDirectUsdAmount(Math.round(foundExtraDirectUsd * 100) / 100);
        setExtraDirectUsdMethod(foundExtraDirectMethod);
      }

      setSelectedPaymentMethods(methods.length > 0 ? methods : ['naqd']);
      setMethodAmountsUsd(nextUsd);
      setMethodAmountsUzs(nextUzs);
    } else {
      const mId: FinancialMethodType = fa.method || 'naqd';
      setSelectedPaymentMethods([mId]);
      setMethodAmountsUsd({
        naqd: '',
        bank_otkazma: '',
        karta_otkazma: '',
        qr_otkazma: '',
        [mId]: finData.totalFinancialAmount || fa.amount || '',
      });
      setMethodAmountsUzs({
        naqd: '',
        bank_otkazma: '',
        karta_otkazma: '',
        qr_otkazma: '',
        [mId]:
          fa.amountUzs && fa.amountUzs > 0
            ? fa.amountUzs
            : hasUzs && fa.amount
            ? Math.round(fa.amount * (fa.exchangeRate || 12800))
            : '',
      });
    }

    // Extract custom note if separated by ' | '
    if (fa.note) {
      const parts = fa.note.split(' | ');
      setPaymentNote(parts.length > 1 ? parts.slice(1).join(' | ') : '');
    } else {
      setPaymentNote('');
    }
  };

  const loadSoldProductsIntoForm = (soldData: ReturnType<typeof getPlanSoldProductsData>) => {
    if (!soldData || soldData.productsDelivered.length === 0) return;
    setIsEditingSoldProducts(true);
    setHasProducts(true);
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
    setHasExtraDeliveryDirectUsd(false);
    setExtraDeliveryDirectUsdAmount('');
    setExtraDeliveryDirectUsdMethod('naqd');

    const dp = soldData.deliveryPayment;
    if (!dp || dp.paymentType === 'qarzga' || (dp.paidAmount || 0) <= 0) {
      const isZeroFullDiscount =
        !!dp &&
        (dp.totalAmount || 0) <= 0 &&
        dp.paymentType !== 'qarzga';
      setDeliveryPayMode(isZeroFullDiscount ? 'full' : 'qarzga');
      setIsDeliveryUzsMode(false);
      setSelectedDeliveryMethods(['naqd']);
      setDeliveryAmountsUsd({ naqd: '', bank_otkazma: '', karta_otkazma: '', qr_otkazma: '' });
      setDeliveryAmountsUzs({ naqd: '', bank_otkazma: '', karta_otkazma: '', qr_otkazma: '' });
      return;
    }

    const isPartial =
      Boolean(dp.isPartialCredit) ||
      ((dp.debtAmount || 0) > 0 && (dp.paidAmount || 0) > 0) ||
      Boolean(dp.splits && dp.splits.length > 1);

    setDeliveryPayMode(isPartial ? 'partial' : 'full');

    if (dp.exchangeRate && dp.exchangeRate > 0) {
      setSplitExchangeRate(String(dp.exchangeRate));
    }

    const hasUzs =
      Boolean(dp.paidAmountUzs && dp.paidAmountUzs > 0) ||
      Boolean(dp.splits && dp.splits.some((s) => s.amountUzs && s.amountUzs > 0));
    setIsDeliveryUzsMode(hasUzs);

    if (dp.splits && dp.splits.length > 0) {
      const methods: FinancialMethodType[] = [];
      const nextUsd: Partial<Record<FinancialMethodType, number | ''>> = {
        naqd: '',
        bank_otkazma: '',
        karta_otkazma: '',
        qr_otkazma: '',
      };
      const nextUzs: Partial<Record<FinancialMethodType, number | ''>> = {
        naqd: '',
        bank_otkazma: '',
        karta_otkazma: '',
        qr_otkazma: '',
      };
      let foundExtraDirectUsd = 0;
      let foundExtraDirectMethod: FinancialMethodType = 'naqd';

      dp.splits.forEach((sp) => {
        const mId = sp.method || 'naqd';
        if (hasUzs && (!sp.amountUzs || sp.amountUzs <= 0)) {
          foundExtraDirectUsd += sp.amount || 0;
          foundExtraDirectMethod = mId;
        } else {
          if (!methods.includes(mId)) methods.push(mId);
          nextUsd[mId] = sp.amount;
          if (sp.amountUzs && sp.amountUzs > 0) {
            nextUzs[mId] = sp.amountUzs;
          }
        }
      });

      if (hasUzs && foundExtraDirectUsd > 0) {
        setHasExtraDeliveryDirectUsd(true);
        setExtraDeliveryDirectUsdAmount(Math.round(foundExtraDirectUsd * 100) / 100);
        setExtraDeliveryDirectUsdMethod(foundExtraDirectMethod);
      }

      setSelectedDeliveryMethods(methods.length > 0 ? methods : ['naqd']);
      setDeliveryAmountsUsd(nextUsd);
      setDeliveryAmountsUzs(nextUzs);
    } else {
      const mappedMethod: FinancialMethodType =
        dp.paymentType === 'bank'
          ? 'bank_otkazma'
          : dp.paymentType === 'karta'
          ? 'karta_otkazma'
          : dp.paymentType === 'qr'
          ? 'qr_otkazma'
          : 'naqd';
      setSelectedDeliveryMethods([mappedMethod]);
      setDeliveryAmountsUsd({
        naqd: '',
        bank_otkazma: '',
        karta_otkazma: '',
        qr_otkazma: '',
        [mappedMethod]: dp.paidAmount || '',
      });
      setDeliveryAmountsUzs({
        naqd: '',
        bank_otkazma: '',
        karta_otkazma: '',
        qr_otkazma: '',
        [mappedMethod]:
          dp.paidAmountUzs && dp.paidAmountUzs > 0
            ? dp.paidAmountUzs
            : hasUzs && dp.paidAmount
            ? Math.round(dp.paidAmount * (dp.exchangeRate || 12800))
            : '',
      });
    }
  };

  // Section 4: Products returned state: checkbox + { [productId]: returnedQuantity }
  const [hasReturns, setHasReturns] = useState(false);
  const [returnsMap, setReturnsMap] = useState<Record<string, number | ''>>({});

  // Section 4.2: Berilmagan mahsulot qaytarish (Ombordagi tovarlardan qaytarish)
  const [hasExtraReturns, setHasExtraReturns] = useState(false);
  const [extraReturns, setExtraReturns] = useState<ExtraReturnItem[]>([]);

  // Helper: 2, 3 yoki 4-bloklardan biri yoki bir nechtasi belgilanganda avtomatik Bajarildi bo'ladi,
  // belgi (tick) olinib qaytarib olinganda (hech biri belgilanmagan holga qaytganda) avtomatik Bajarilmadi bo'ladi
  const syncConfirmationWithBlocks = (
    nextPayment: boolean,
    nextProducts: boolean,
    nextReturns: boolean
  ) => {
    const anyChecked = Boolean(nextPayment || nextProducts || nextReturns);
    if (anyChecked) {
      setIsPlannedActionConfirmed(true);
      if (planItem?.plannedAction) {
        setActionDone(planItem.plannedAction);
      }
    } else {
      setIsPlannedActionConfirmed(false);
    }
  };

  // Section 5: General report note
  const [reportNote, setReportNote] = useState('');

  // Section 6: Reminder (Eslatma qo'yish — yopilmagan mijozlar uchun)
  const getDefaultReminderDate = (daysAhead: number = 1): string => {
    const dt = new Date();
    dt.setDate(dt.getDate() + daysAhead);
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const d = String(dt.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  };
  const [hasReminder, setHasReminder] = useState(false);
  const [reminderDate, setReminderDate] = useState<string>(() => getDefaultReminderDate(1));
  const [reminderNote, setReminderNote] = useState('');
  const [reminderError, setReminderError] = useState<string | null>(null);
  const [reminderSuccessMsg, setReminderSuccessMsg] = useState<string | null>(null);

  // Close Date State (Default: Bugun / Today, with quick buttons Kecha, Kechadan oldin, custom date input)
  const formatLocalYmd = (dt: Date): string =>
    `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  const getTodayDateStr = (): string => formatLocalYmd(new Date());
  const getYesterdayDateStr = (): string => {
    const dt = new Date();
    dt.setDate(dt.getDate() - 1);
    return formatLocalYmd(dt);
  };
  const getDayBeforeYesterdayDateStr = (): string => {
    const dt = new Date();
    dt.setDate(dt.getDate() - 2);
    return formatLocalYmd(dt);
  };
  const [closeDate, setCloseDate] = useState<string>(() => getTodayDateStr());
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [nakladnoyPreview, setNakladnoyPreview] = useState<YukXatiData | null>(null);
  const originalPlanDate = useMemo(
    () => (planItem ? getClosedDateKey(planItem) || getPlanDateKey(planItem) || '' : ''),
    [planItem]
  );

  useEffect(() => {
    setSubmitError(null);
    setRowStockNotices({});
  }, [isOpen, closeDate, products, hasProducts, extraReturns, hasReturns, reportNote]);

  useEffect(() => {
    if (!isOpen) {
      setNakladnoyPreview(null);
    }
  }, [isOpen]);

  const oldPiecesByWhId = useMemo(() => {
    const map = new Map<string, number>();
    (existingSoldData?.productsDelivered || []).forEach((op) => {
      const wh = op.warehouseId
        ? actualWarehouseProducts.find((w) => w.id === op.warehouseId)
        : actualWarehouseProducts.find((w) => isMatchingWarehouseProduct(w, op, actualWarehouseProducts));
      if (!wh) return;
      const pcs = convertQuantityToPieces(wh, Number(op.quantity) || 0, op.unit);
      if (pcs > 0) {
        map.set(wh.id, (map.get(wh.id) || 0) + pcs);
      }
    });
    return map;
  }, [existingSoldData, actualWarehouseProducts]);

  const oldEffDate = useMemo(
    () => (planItem ? getClosedDateKey(planItem) || getPlanDateKey(planItem) || getTodayDateStr() : getTodayDateStr()),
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
      return Math.max(0, Math.min(availNow, Math.round((snap.pieces + oldOnOrBefore) * 100) / 100));
    }
    return availNow;
  };

  const getRowAvailablePieces = (rowIdx: number, whId: string, rowsList: ProductItem[] = products): number => {
    const wh = actualWarehouseProducts.find((w) => w.id === whId);
    if (!wh) return 0;
    const baseAvail = getBaseAvailablePiecesForWh(whId);
    const otherRowsPieces = rowsList.reduce((sum, other, oIdx) => {
      if (oIdx === rowIdx || !other.warehouseId || other.warehouseId !== whId) return sum;
      const qty = Number(other.quantity) || 0;
      if (qty <= 0) return sum;
      return sum + convertQuantityToPieces(wh, qty, other.unit);
    }, 0);
    return Math.max(0, Math.round((baseAvail - otherRowsPieces) * 100) / 100);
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

  const [confirmDeleteAction, setConfirmDeleteAction] = useState<{
    title: string;
    description: string;
    confirmLabel: string;
    onConfirm: () => void;
  } | null>(null);

  // Reset form when modal opens for a planItem
  useEffect(() => {
    if (isOpen && planItem) {
      // Barcha bo'limlar boshida yopiq holatda ochiladi
      setIsCloseDateOpen(false);
      setIsSection1Open(false);
      setIsSection2Open(false);
      setIsSection3Open(false);
      setIsSection4Open(false);
      setIsSection5Open(false);
      setIsSection6Open(false);
      // Oyna ochilganda avtomatik "Bajarildi" bo'lib qolmaydi — faqat 2, 3 yoki 4-blok belgilanganda (yoki tasdiqlanganda) "Bajarildi"ga o'tadi
      setActionDone(planItem.actionDone || planItem.plannedAction || 'joyiga borildi');
      setIsPlannedActionConfirmed(false);
      setShowExtraActionSelector(false);
      setCloseDate(getClosedDateKey(planItem) || getPlanDateKey(planItem) || getTodayDateStr());
      setHasPayment(false);
      setIsEditingFinancialAction(false);
      setIsPaymentUzsMode(false);
      setSelectedPaymentMethods(['naqd']);
      setMethodAmountsUsd({
        naqd: planItem.plannedAmount && planItem.plannedAmount > 0 ? planItem.plannedAmount : '',
        bank_otkazma: '',
        karta_otkazma: '',
        qr_otkazma: '',
      });
      setMethodAmountsUzs({
        naqd: '',
        bank_otkazma: '',
        karta_otkazma: '',
        qr_otkazma: '',
      });
      setHasExtraDirectUsd(false);
      setExtraDirectUsdAmount('');
      setExtraDirectUsdMethod('naqd');
      setPaymentNote('');
      setHasProducts(false);
      setIsEditingSoldProducts(false);
      setProducts([createEmptyProductRow()]);
      setOrderDiscountPercent('');
      setOrderDiscountAmount('');
      setDeliveryPayMode('full');
      setSelectedDeliveryMethods(['naqd']);
      setDeliveryAmountsUsd({
        naqd: '',
        bank_otkazma: '',
        karta_otkazma: '',
        qr_otkazma: '',
      });
      setDeliveryAmountsUzs({
        naqd: '',
        bank_otkazma: '',
        karta_otkazma: '',
        qr_otkazma: '',
      });
      setIsDeliveryUzsMode(false);
      setHasExtraDeliveryDirectUsd(false);
      setExtraDeliveryDirectUsdAmount('');
      setExtraDeliveryDirectUsdMethod('naqd');
      setHasReturns(false);
      setReturnsMap({});
      setHasExtraReturns(false);
      setExtraReturns([]);
      setReportNote('');
      setHasReminder(false);
      setReminderDate(getDefaultReminderDate(1));
      setReminderNote('');
      setReminderError(null);
      setReminderSuccessMsg(null);

      const reopenedNow = Boolean(planItem.reopenedAt && !planItem.closedAt);
      const closedForAgent =
        userRole !== 'admin' &&
        !reopenedNow &&
        Boolean(planItem.isClosed || planItem.status === 'yopildi');

      const soldSnapshot = getPlanSoldProductsData(planItem);
      const finSnapshot = getPlanFinancialActionData(planItem);

      if (closedForAgent) {
        setIsEditingSoldProducts(false);
        setHasProducts(false);
        setIsEditingFinancialAction(false);
        setHasPayment(false);
        if (soldSnapshot.productsDelivered.length > 0) setIsSection3Open(true);
        if (finSnapshot.financialAction && finSnapshot.totalFinancialAmount > 0) {
          setIsSection2Open(true);
        }
      } else {
        if (soldSnapshot.productsDelivered.length > 0) {
          loadSoldProductsIntoForm(soldSnapshot);
        } else if (initialEditSoldProducts) {
          setIsEditingSoldProducts(true);
          setHasProducts(true);
          setIsPlannedActionConfirmed(true);
        }

        if (
          finSnapshot.financialAction &&
          finSnapshot.totalFinancialAmount > 0
        ) {
          loadFinancialActionIntoForm(finSnapshot);
        } else if (initialEditFinancialAction) {
          setIsEditingFinancialAction(true);
          setHasPayment(true);
          setIsPlannedActionConfirmed(true);
        }
      }
    }
  }, [isOpen, planItem?.id, initialEditSoldProducts, initialEditFinancialAction, userRole]);

  const numExchangeRate = useMemo(() => {
    const r = parseFloat(splitExchangeRate);
    return r > 0 ? r : 12800;
  }, [splitExchangeRate]);

  const handleTogglePaymentMethod = (methodId: FinancialMethodType) => {
    setSelectedPaymentMethods((prev) => {
      if (prev.includes(methodId)) {
        if (prev.length <= 1) return prev;
        return prev.filter((id) => id !== methodId);
      }
      return [...prev, methodId];
    });
  };

  const handleMethodUzsChange = (methodId: FinancialMethodType, rawVal: string) => {
    const uzsVal =
      rawVal === ''
        ? ''
        : sanitizeNonNegativeNumber(rawVal, 0, { max: 1_000_000_000_000, decimals: 2 });
    setMethodAmountsUzs((prev) => ({ ...prev, [methodId]: uzsVal }));
    if (uzsVal === '' || uzsVal <= 0) {
      setMethodAmountsUsd((prev) => ({ ...prev, [methodId]: '' }));
    } else if (numExchangeRate >= 1) {
      const calcUsd = Math.round((uzsVal / numExchangeRate) * 100) / 100;
      setMethodAmountsUsd((prev) => ({ ...prev, [methodId]: calcUsd }));
    }
  };

  const handleMethodUsdChange = (methodId: FinancialMethodType, rawVal: string) => {
    const usdVal =
      rawVal === ''
        ? ''
        : sanitizeNonNegativeNumber(rawVal, 0, { max: 1_000_000_000, decimals: 2 });
    setMethodAmountsUsd((prev) => ({ ...prev, [methodId]: usdVal }));
    if (usdVal === '' || usdVal <= 0) {
      setMethodAmountsUzs((prev) => ({ ...prev, [methodId]: '' }));
    } else if (numExchangeRate >= 1) {
      setMethodAmountsUzs((prev) => ({
        ...prev,
        [methodId]: Math.round(usdVal * numExchangeRate),
      }));
    }
  };

  const handleExchangeRateChange = (newRateStr: string) => {
    const cleanRateStr = sanitizeDecimalInputStr(newRateStr, { max: 1_000_000, maxDecimals: 2 });
    setSplitExchangeRate(cleanRateStr);
    const parsedRate = sanitizeNonNegativeNumber(cleanRateStr, 0, { max: 1_000_000, decimals: 2 });
    if (parsedRate >= 1) {
      try {
        localStorage.setItem('savdo_usd_uzs_rate_v1', String(parsedRate));
      } catch {
        // ignore storage error
      }
      setMethodAmountsUsd((prevUsd) => {
        const nextUsd = { ...prevUsd };
        selectedPaymentMethods.forEach((mId) => {
          const uzsVal = methodAmountsUzs[mId];
          if (typeof uzsVal === 'number' && uzsVal > 0) {
            nextUsd[mId] = Math.round((uzsVal / parsedRate) * 100) / 100;
          }
        });
        return nextUsd;
      });
      if (isDeliveryUzsMode) {
        setDeliveryAmountsUsd((prevUsd) => {
          const nextUsd = { ...prevUsd };
          selectedDeliveryMethods.forEach((mId) => {
            const uzsVal = deliveryAmountsUzs[mId];
            if (typeof uzsVal === 'number' && uzsVal > 0) {
              nextUsd[mId] = Math.round((uzsVal / parsedRate) * 100) / 100;
            }
          });
          return nextUsd;
        });
      }
    }
  };

  const numExtraDirectUsd = useMemo(() => {
    if (!isPaymentUzsMode || !hasExtraDirectUsd) return 0;
    const v = typeof extraDirectUsdAmount === 'number' ? extraDirectUsdAmount : Number(extraDirectUsdAmount) || 0;
    return v > 0 ? Math.round(v * 100) / 100 : 0;
  }, [isPaymentUzsMode, hasExtraDirectUsd, extraDirectUsdAmount]);

  const numExtraDeliveryDirectUsd = useMemo(() => {
    if (!isDeliveryUzsMode || !hasExtraDeliveryDirectUsd || deliveryPayMode === 'qarzga') return 0;
    const v =
      typeof extraDeliveryDirectUsdAmount === 'number'
        ? extraDeliveryDirectUsdAmount
        : Number(extraDeliveryDirectUsdAmount) || 0;
    return v > 0 ? Math.round(v * 100) / 100 : 0;
  }, [isDeliveryUzsMode, hasExtraDeliveryDirectUsd, extraDeliveryDirectUsdAmount, deliveryPayMode]);

  // Active splits with amounts > 0
  const activePaymentSplits = useMemo<FinancialPaymentSplit[]>(() => {
    const baseSplits = selectedPaymentMethods
      .map((mId) => {
        const meta = FINANCIAL_PAYMENT_METHODS.find((m) => m.id === mId);
        const usdAmt =
          typeof methodAmountsUsd[mId] === 'number'
            ? (methodAmountsUsd[mId] as number)
            : Number(methodAmountsUsd[mId]) || 0;
        const rawUzsAmt =
          typeof methodAmountsUzs[mId] === 'number'
            ? (methodAmountsUzs[mId] as number)
            : Number(methodAmountsUzs[mId]) || 0;
        const effectiveUzs =
          isPaymentUzsMode
            ? rawUzsAmt > 0
              ? Math.round(rawUzsAmt)
              : usdAmt > 0
              ? Math.round(usdAmt * numExchangeRate)
              : 0
            : 0;
        return {
          method: mId,
          methodLabel: meta?.label || "To'lov",
          amount: Math.round(usdAmt * 100) / 100,
          amountUzs: isPaymentUzsMode && effectiveUzs > 0 ? effectiveUzs : undefined,
          exchangeRate: isPaymentUzsMode && effectiveUzs > 0 && numExchangeRate > 0 ? numExchangeRate : undefined,
        };
      })
      .filter((s) => s.amount > 0);

    if (isPaymentUzsMode && hasExtraDirectUsd && numExtraDirectUsd > 0) {
      const extraMeta = FINANCIAL_PAYMENT_METHODS.find((m) => m.id === extraDirectUsdMethod);
      baseSplits.push({
        method: extraDirectUsdMethod,
        methodLabel: `${extraMeta?.label || 'Naqd pul'} (Qo'shimcha $)`,
        amount: numExtraDirectUsd,
        amountUzs: undefined,
        exchangeRate: undefined,
      });
    }

    return baseSplits;
  }, [
    selectedPaymentMethods,
    methodAmountsUsd,
    methodAmountsUzs,
    numExchangeRate,
    isPaymentUzsMode,
    hasExtraDirectUsd,
    numExtraDirectUsd,
    extraDirectUsdMethod,
  ]);

  const totalPaymentUsd = useMemo(() => {
    const sum = activePaymentSplits.reduce((acc, s) => acc + s.amount, 0);
    return Math.round(sum * 100) / 100;
  }, [activePaymentSplits]);

  const totalPaymentUzs = useMemo(() => {
    if (!isPaymentUzsMode) return 0;
    return activePaymentSplits.reduce(
      (acc, s) => acc + (s.amountUzs !== undefined && s.amountUzs > 0 ? s.amountUzs : 0),
      0
    );
  }, [activePaymentSplits, isPaymentUzsMode]);

  const combinedPaymentSummary = useMemo(() => {
    if (activePaymentSplits.length === 0) {
      const firstMethod =
        FINANCIAL_PAYMENT_METHODS.find((m) => m.id === selectedPaymentMethods[0])?.label || 'Naqd pul';
      return {
        primaryMethod: selectedPaymentMethods[0] || ('naqd' as FinancialMethodType),
        methodLabel: `${firstMethod} (USD)`,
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
        methodLabel: `${sp.methodLabel} (USD)`,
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

    const breakdownText = isPaymentUzsMode && totalPaymentUzs > 0
      ? `${labelParts.join(' + ')} = Umumiy: ${new Intl.NumberFormat('uz-UZ').format(totalPaymentUzs)} so'm${numExtraDirectUsd > 0 ? ` + ${formatMoney(numExtraDirectUsd)} ($)` : ''} (kurs: 1$ = ${new Intl.NumberFormat('uz-UZ').format(numExchangeRate)} so'm | Jami: ${formatMoney(totalPaymentUsd)})`
      : `${labelParts.join(' + ')} = Umumiy: ${formatMoney(totalPaymentUsd)}`;

    return {
      primaryMethod: activePaymentSplits[0].method,
      methodLabel: shortLabelParts.join(' + '),
      autoBreakdownNote: breakdownText,
    };
  }, [activePaymentSplits, selectedPaymentMethods, totalPaymentUzs, totalPaymentUsd, isPaymentUzsMode, numExchangeRate, numExtraDirectUsd]);

  // 2, 3 yoki 4-bloklardan biri yoki bir nechtasi belgilanganmi?
  const isAnyBlock234Checked = Boolean(hasPayment || hasProducts || hasReturns);
  const isActionConfirmed = Boolean(isPlannedActionConfirmed || isAnyBlock234Checked);

  const resolvedClient = useMemo(
    () => client || (planItem ? storageService.getClientById(planItem.clientId) : null),
    [client, planItem?.clientId, isOpen]
  );
  const clientProducts = resolvedClient?.products || [];

  // Calculate base sum (before discounts)
  const rawBaseDeliveredSum = useMemo(() => {
    return products
      .filter((p) => p.name.trim() !== '')
      .reduce((sum, p) => {
        const baseP = p.originalUnitPrice ?? p.unitPrice ?? 0;
        return sum + (p.quantity || 0) * baseP;
      }, 0);
  }, [products]);

  // Sum after row-level discounts
  const rowDiscountedDeliveredSum = useMemo(() => {
    return products
      .filter((p) => p.name.trim() !== '')
      .reduce(
        (sum, p) => sum + (p.totalPrice !== undefined ? p.totalPrice : (p.quantity || 0) * (p.unitPrice || 0)),
        0
      );
  }, [products]);

  // Keep orderDiscountAmount synced if orderDiscountPercent is set when rowDiscountedDeliveredSum changes
  useEffect(() => {
    if (typeof orderDiscountPercent === 'number' && orderDiscountPercent > 0) {
      const recalculatedAmt =
        Math.round(((rowDiscountedDeliveredSum * orderDiscountPercent) / 100) * 100) / 100;
      setOrderDiscountAmount(recalculatedAmt);
    } else if (
      typeof orderDiscountAmount === 'number' &&
      orderDiscountAmount > rowDiscountedDeliveredSum &&
      rowDiscountedDeliveredSum > 0
    ) {
      setOrderDiscountAmount(rowDiscountedDeliveredSum);
    }
  }, [rowDiscountedDeliveredSum]);

  // Final total delivery value (USD)
  const totalDeliveredSum = useMemo(() => {
    const extraDisc = typeof orderDiscountAmount === 'number' ? orderDiscountAmount : 0;
    return Math.max(0, Math.round((rowDiscountedDeliveredSum - extraDisc) * 100) / 100);
  }, [rowDiscountedDeliveredSum, orderDiscountAmount]);

  // Umumiy summadan (yoki barcha qatorlardan) 100% chegirma berilganda to'lov/nasiya bo'limlari yopiladi
  const isFullDeliveryDiscount = useMemo(() => {
    return (
      (rawBaseDeliveredSum > 0 && totalDeliveredSum <= 0) ||
      (typeof orderDiscountPercent === 'number' && orderDiscountPercent >= 100)
    );
  }, [rawBaseDeliveredSum, totalDeliveredSum, orderDiscountPercent]);

  // Sync delivery paid amount when total delivery price changes in 'full' mode (with 1 selected method)
  useEffect(() => {
    if (isFullDeliveryDiscount || deliveryPayMode === 'qarzga') {
      setDeliveryAmountsUsd({ naqd: '', bank_otkazma: '', karta_otkazma: '', qr_otkazma: '' });
      setDeliveryAmountsUzs({ naqd: '', bank_otkazma: '', karta_otkazma: '', qr_otkazma: '' });
      if (isFullDeliveryDiscount) {
        setIsDeliveryUzsMode(false);
        setHasExtraDeliveryDirectUsd(false);
        setExtraDeliveryDirectUsdAmount('');
      }
    } else if (deliveryPayMode === 'full' && selectedDeliveryMethods.length === 1 && !hasExtraDeliveryDirectUsd) {
      const mId = selectedDeliveryMethods[0];
      setDeliveryAmountsUsd({
        naqd: '',
        bank_otkazma: '',
        karta_otkazma: '',
        qr_otkazma: '',
        [mId]: totalDeliveredSum > 0 ? totalDeliveredSum : '',
      });
      if (isDeliveryUzsMode && numExchangeRate > 0) {
        setDeliveryAmountsUzs({
          naqd: '',
          bank_otkazma: '',
          karta_otkazma: '',
          qr_otkazma: '',
          [mId]: totalDeliveredSum > 0 ? Math.round(totalDeliveredSum * numExchangeRate) : '',
        });
      }
    }
  }, [totalDeliveredSum, deliveryPayMode, selectedDeliveryMethods.length, hasExtraDeliveryDirectUsd, isFullDeliveryDiscount]);

  const handleToggleDeliveryMethod = (methodId: FinancialMethodType) => {
    setSelectedDeliveryMethods((prev) => {
      if (prev.includes(methodId)) {
        if (prev.length <= 1) return prev;
        const next = prev.filter((id) => id !== methodId);
        setDeliveryAmountsUsd((old) => ({ ...old, [methodId]: '' }));
        setDeliveryAmountsUzs((old) => ({ ...old, [methodId]: '' }));
        return next;
      }
      // Adding a 2nd or 3rd method switches to partial/multi split mode so user can enter amounts per method
      if (prev.length >= 1 && deliveryPayMode === 'full') {
        setDeliveryPayMode('partial');
      }
      return [...prev, methodId];
    });
  };

  const handleDeliveryMethodUzsChange = (methodId: FinancialMethodType, rawVal: string) => {
    const uzsVal =
      rawVal === ''
        ? ''
        : sanitizeNonNegativeNumber(rawVal, 0, { max: 1_000_000_000_000, decimals: 2 });
    setDeliveryAmountsUzs((prev) => ({ ...prev, [methodId]: uzsVal }));
    if (uzsVal === '' || uzsVal <= 0) {
      setDeliveryAmountsUsd((prev) => ({ ...prev, [methodId]: '' }));
    } else if (numExchangeRate >= 1) {
      const calcUsd = Math.round((uzsVal / numExchangeRate) * 100) / 100;
      setDeliveryAmountsUsd((prev) => ({ ...prev, [methodId]: calcUsd }));
      if (deliveryPayMode === 'full' && calcUsd + numExtraDeliveryDirectUsd < totalDeliveredSum) {
        setDeliveryPayMode('partial');
      }
    }
  };

  const handleDeliveryMethodUsdChange = (methodId: FinancialMethodType, rawVal: string) => {
    const usdVal =
      rawVal === ''
        ? ''
        : sanitizeNonNegativeNumber(rawVal, 0, { max: 1_000_000_000, decimals: 2 });
    setDeliveryAmountsUsd((prev) => ({ ...prev, [methodId]: usdVal }));
    if (usdVal === '' || usdVal <= 0) {
      setDeliveryAmountsUzs((prev) => ({ ...prev, [methodId]: '' }));
    } else {
      if (numExchangeRate >= 1) {
        setDeliveryAmountsUzs((prev) => ({
          ...prev,
          [methodId]: Math.round(usdVal * numExchangeRate),
        }));
      }
      if (deliveryPayMode === 'full' && usdVal + numExtraDeliveryDirectUsd < totalDeliveredSum) {
        setDeliveryPayMode('partial');
      }
    }
  };

  const activeDeliverySplits = useMemo<FinancialPaymentSplit[]>(() => {
    if (isFullDeliveryDiscount || deliveryPayMode === 'qarzga') return [];
    const baseSplits = selectedDeliveryMethods
      .map((mId) => {
        const meta = FINANCIAL_PAYMENT_METHODS.find((m) => m.id === mId);
        const usdAmt =
          typeof deliveryAmountsUsd[mId] === 'number'
            ? (deliveryAmountsUsd[mId] as number)
            : Number(deliveryAmountsUsd[mId]) || 0;
        const rawUzsAmt =
          typeof deliveryAmountsUzs[mId] === 'number'
            ? (deliveryAmountsUzs[mId] as number)
            : Number(deliveryAmountsUzs[mId]) || 0;
        const effectiveUzs =
          isDeliveryUzsMode
            ? rawUzsAmt > 0
              ? Math.round(rawUzsAmt)
              : usdAmt > 0
              ? Math.round(usdAmt * numExchangeRate)
              : 0
            : 0;
        return {
          method: mId,
          methodLabel: meta?.label || "To'lov",
          amount: Math.round(usdAmt * 100) / 100,
          amountUzs: isDeliveryUzsMode && effectiveUzs > 0 ? effectiveUzs : undefined,
          exchangeRate: isDeliveryUzsMode && effectiveUzs > 0 && numExchangeRate > 0 ? numExchangeRate : undefined,
        };
      })
      .filter((s) => s.amount > 0);

    if (isDeliveryUzsMode && hasExtraDeliveryDirectUsd && numExtraDeliveryDirectUsd > 0) {
      const extraMeta = FINANCIAL_PAYMENT_METHODS.find((m) => m.id === extraDeliveryDirectUsdMethod);
      baseSplits.push({
        method: extraDeliveryDirectUsdMethod,
        methodLabel: `${extraMeta?.label || 'Naqd pul'} (Qo'shimcha $)`,
        amount: numExtraDeliveryDirectUsd,
        amountUzs: undefined,
        exchangeRate: undefined,
      });
    }

    return baseSplits;
  }, [
    isFullDeliveryDiscount,
    deliveryPayMode,
    selectedDeliveryMethods,
    deliveryAmountsUsd,
    deliveryAmountsUzs,
    isDeliveryUzsMode,
    numExchangeRate,
    hasExtraDeliveryDirectUsd,
    numExtraDeliveryDirectUsd,
    extraDeliveryDirectUsdMethod,
  ]);

  const totalDeliveryPaidUsd = useMemo(() => {
    if (isFullDeliveryDiscount || deliveryPayMode === 'qarzga') return 0;
    const sum = activeDeliverySplits.reduce((acc, s) => acc + s.amount, 0);
    return Math.round(sum * 100) / 100;
  }, [isFullDeliveryDiscount, deliveryPayMode, activeDeliverySplits]);

  const totalDeliveryPaidUzs = useMemo(() => {
    if (isFullDeliveryDiscount || deliveryPayMode === 'qarzga' || !isDeliveryUzsMode) return 0;
    return activeDeliverySplits.reduce(
      (acc, s) => acc + (s.amountUzs !== undefined && s.amountUzs > 0 ? s.amountUzs : 0),
      0
    );
  }, [isFullDeliveryDiscount, deliveryPayMode, isDeliveryUzsMode, activeDeliverySplits]);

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

    const firstMethod = activeDeliverySplits[0]?.method || selectedDeliveryMethods[0] || 'naqd';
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
  }, [isFullDeliveryDiscount, deliveryPayMode, totalDeliveryPaidUsd, activeDeliverySplits, selectedDeliveryMethods, remainingDeliveryDebtUsd]);

  // Section 3: Add / remove product row (Yangi mahsulot tepada paydo bo'ladi, eskisi pastga suriladi)
  const handleAddProductRow = () => {
    setProducts((prev) => [createEmptyProductRow(), ...prev]);
  };

  const handleRemoveProductRow = (index: number) => {
    setProducts((prev) => {
      const next = prev.filter((_, i) => i !== index);
      if (next.length === 0) {
        if (hasExistingSoldProducts || isEditingSoldProducts) {
          setHasProducts(false);
          setIsEditingSoldProducts(true);
        }
        return [createEmptyProductRow()];
      }
      return next;
    });
  };

  // Helper: 5-blokdagi eng kam sotilish narxini tanlangan birlik (korobka yoki dona) bo'yicha hisoblash
  const getWarehouseSellingPriceForUnit = (wh: WarehouseProduct, targetUnit: string): number => {
    const baseMinPrice =
      wh.minSellingPrice !== undefined ? wh.minSellingPrice : wh.price || 0;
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

  // Select warehouse product for row (uses 5-blok minSellingPrice & enforces available stock)
  const handleSelectWarehouseProduct = (index: number, warehouseId: string) => {
    const wh = actualWarehouseProducts.find((w) => w.id === warehouseId);
    if (!wh) {
      setProducts((prev) => {
        const copy = [...prev];
        copy[index] = {
          ...copy[index],
          warehouseId: '',
          name: '',
          unit: 'dona',
          unitPrice: 0,
          originalUnitPrice: 0,
          discountPercent: 0,
          discountAmount: 0,
          totalPrice: 0,
        };
        return copy;
      });
      return;
    }

    const availPieces = getRowAvailablePieces(index, wh.id);
    if (availPieces <= 0) {
      setRowStockNotices((prev) => ({
        ...prev,
        [index]: `"${wh.brand} - ${wh.name}" omborda qoldiq qolmagan (0 ${wh.pieceUnitName || 'dona'})!`,
      }));
      return;
    }

    const piecesPerPkg = wh.piecesPerPackage && wh.piecesPerPackage > 1 ? wh.piecesPerPackage : 1;
    const defaultUnit =
      wh.packageUnitName && piecesPerPkg > 1 && availPieces >= piecesPerPkg
        ? wh.packageUnitName
        : wh.pieceUnitName || 'dona';
    const unitPrice = getWarehouseSellingPriceForUnit(wh, defaultUnit);
    const maxQtyInUnit = getMaxQtyInUnit(wh, availPieces, defaultUnit);

    const requestedQty = products[index]?.quantity || 1;
    const currentQty = Math.min(requestedQty, maxQtyInUnit);
    const fullName = `${wh.brand} - ${wh.name} ${wh.mark1 ? `[${wh.mark1}]` : ''}`.trim();
    const baseTotal = Math.round(currentQty * unitPrice * 100) / 100;

    setProducts((prev) => {
      const copy = [...prev];
      copy[index] = {
        ...copy[index],
        warehouseId: wh.id,
        name: fullName,
        unit: defaultUnit,
        unitPrice,
        originalUnitPrice: unitPrice,
        discountPercent: 0,
        discountAmount: 0,
        quantity: currentQty,
        totalPrice: baseTotal,
      };
      return copy;
    });
    if (requestedQty > maxQtyInUnit) {
      setRowStockNotices((prev) => ({
        ...prev,
        [index]: `Omborda mavjud qoldiq: ${maxQtyInUnit} ${defaultUnit} — miqdor mavjud qoldiqqa moslandi.`,
      }));
    } else {
      setRowStockNotices((prev) => {
        const next = { ...prev };
        delete next[index];
        return next;
      });
    }
  };

  // Change unit for warehouse product in row (uses 5-blok minSellingPrice & enforces available stock)
  const handleUnitChange = (index: number, newUnit: string) => {
    const item = products[index];
    const wh = actualWarehouseProducts.find((w) => w.id === item.warehouseId);
    let unitPrice = item.originalUnitPrice ?? item.unitPrice;
    let qty = item.quantity || 1;
    let clampedMsg: string | null = null;
    if (wh) {
      unitPrice = getWarehouseSellingPriceForUnit(wh, newUnit);
      const availPieces = getRowAvailablePieces(index, wh.id);
      const maxQtyInNewUnit = getMaxQtyInUnit(wh, availPieces, newUnit);
      if (qty > maxQtyInNewUnit) {
        qty = maxQtyInNewUnit;
        clampedMsg = `Omborda ushbu birlikda ko'pi bilan ${maxQtyInNewUnit} ${newUnit} mavjud (${availPieces} ${wh.pieceUnitName || 'dona'})!`;
      }
    }

    const baseTotal = qty * unitPrice;
    const discPct = item.discountPercent || 0;
    const discAmt = Math.round(((baseTotal * discPct) / 100) * 100) / 100;
    const finalTotal = Math.max(0, Math.round((baseTotal - discAmt) * 100) / 100);

    setProducts((prev) => {
      const copy = [...prev];
      copy[index] = {
        ...copy[index],
        unit: newUnit,
        quantity: qty,
        unitPrice,
        originalUnitPrice: unitPrice,
        discountAmount: discAmt,
        totalPrice: finalTotal,
      };
      return copy;
    });
    if (clampedMsg) {
      setRowStockNotices((prev) => ({ ...prev, [index]: clampedMsg! }));
    }
  };

  // Change quantity or unitPrice in row (clamps to available warehouse stock)
  const handleProductQuantityChange = (index: number, qtyVal: number) => {
    let clampedNotice: string | null = null;
    setProducts((prev) => {
      const copy = [...prev];
      const item = { ...copy[index] };
      let cleanQty = sanitizeNonNegativeNumber(qtyVal, 0, { max: 1_000_000, decimals: 3 });

      const wh = item.warehouseId
        ? actualWarehouseProducts.find((w) => w.id === item.warehouseId)
        : undefined;
      if (wh) {
        const availPieces = getRowAvailablePieces(index, wh.id, prev);
        const maxQtyInUnit = getMaxQtyInUnit(wh, availPieces, item.unit);
        if (cleanQty > maxQtyInUnit) {
          cleanQty = maxQtyInUnit;
          clampedNotice = `Omborda faqat ${maxQtyInUnit} ${item.unit} (${availPieces} ${wh.pieceUnitName || 'dona'}) mavjud — undan ortiq sotib bo'lmaydi!`;
        }
      }

      item.quantity = cleanQty;
      const uPrice = sanitizeNonNegativeNumber(item.originalUnitPrice ?? item.unitPrice, 0, {
        max: 1_000_000_000,
        decimals: 2,
      });
      const baseTotal = item.quantity * uPrice;
      const pct = sanitizeFiniteNumber(item.discountPercent, 0, { min: 0, max: 100, decimals: 2 });
      const discAmt = Math.round(((baseTotal * pct) / 100) * 100) / 100;
      item.discountAmount = discAmt;
      item.totalPrice = Math.max(0, Math.round((baseTotal - discAmt) * 100) / 100);
      copy[index] = item;
      return copy;
    });

    if (clampedNotice) {
      setRowStockNotices((prev) => ({ ...prev, [index]: clampedNotice! }));
    } else {
      setRowStockNotices((prev) => {
        if (!prev[index]) return prev;
        const next = { ...prev };
        delete next[index];
        return next;
      });
    }
  };

  const handleProductPriceChange = (index: number, priceVal: number) => {
    setProducts((prev) => {
      const copy = [...prev];
      const item = { ...copy[index] };
      const cleanPrice = sanitizeNonNegativeNumber(priceVal, 0, {
        max: 1_000_000_000,
        decimals: 2,
      });
      item.unitPrice = cleanPrice;
      item.originalUnitPrice = cleanPrice;
      const baseTotal = (item.quantity || 0) * cleanPrice;
      const pct = sanitizeFiniteNumber(item.discountPercent, 0, { min: 0, max: 100, decimals: 2 });
      const discAmt = Math.round(((baseTotal * pct) / 100) * 100) / 100;
      item.discountAmount = discAmt;
      item.totalPrice = Math.max(0, Math.round((baseTotal - discAmt) * 100) / 100);
      copy[index] = item;
      return copy;
    });
  };

  // Bidirectional Discount per product row: Foiz (%) -> Summa (USD)
  const handleRowDiscountPercentChange = (index: number, pctVal: string) => {
    setProducts((prev) => {
      const copy = [...prev];
      const item = { ...copy[index] };
      const qty = item.quantity || 0;
      const uPrice = item.originalUnitPrice ?? item.unitPrice ?? 0;
      const baseTotal = qty * uPrice;

      if (pctVal === '') {
        item.discountPercent = 0;
        item.discountAmount = 0;
        item.totalPrice = Math.round(baseTotal * 100) / 100;
      } else {
        const pct = sanitizeFiniteNumber(pctVal, 0, { min: 0, max: 100, decimals: 2 });
        const discAmt = Math.round(((baseTotal * pct) / 100) * 100) / 100;
        item.discountPercent = pct;
        item.discountAmount = discAmt;
        item.totalPrice = Math.max(0, Math.round((baseTotal - discAmt) * 100) / 100);
      }
      copy[index] = item;
      return copy;
    });
  };

  // Bidirectional Discount per product row: Summa (USD) -> Foiz (%)
  const handleRowDiscountAmountChange = (index: number, amtVal: string) => {
    setProducts((prev) => {
      const copy = [...prev];
      const item = { ...copy[index] };
      const qty = item.quantity || 0;
      const uPrice = item.originalUnitPrice ?? item.unitPrice ?? 0;
      const baseTotal = qty * uPrice;

      if (amtVal === '') {
        item.discountAmount = 0;
        item.discountPercent = 0;
        item.totalPrice = Math.round(baseTotal * 100) / 100;
      } else {
        const amt = sanitizeFiniteNumber(amtVal, 0, { min: 0, max: baseTotal, decimals: 2 });
        const pct = baseTotal > 0 ? Math.round(((amt / baseTotal) * 100) * 100) / 100 : 0;
        item.discountAmount = amt;
        item.discountPercent = pct;
        item.totalPrice = Math.max(0, Math.round((baseTotal - amt) * 100) / 100);
      }
      copy[index] = item;
      return copy;
    });
  };

  // Order-level discount handlers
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
        ? Math.round(((amt / rowDiscountedDeliveredSum) * 100) * 100) / 100
        : 0;
    setOrderDiscountAmount(amt);
    setOrderDiscountPercent(pct);
  };

  // Returns handling
  const handleReturnQtyChange = (prodId: string, val: string, maxQty: number) => {
    if (val === '') {
      setReturnsMap((prev) => ({ ...prev, [prodId]: '' }));
      return;
    }
    const num = sanitizeFiniteNumber(val, 0, { min: 0, max: Math.max(0, maxQty), decimals: 3 });
    setReturnsMap((prev) => ({ ...prev, [prodId]: num }));
  };

  const handleReturnAll = (prodId: string, maxQty: number) => {
    setReturnsMap((prev) => ({ ...prev, [prodId]: maxQty }));
  };

  // Section 4.2: Berilmagan mahsulot qaytarish handlers (Yangi qator tepada paydo bo'ladi)
  const handleAddExtraReturnRow = () => {
    setExtraReturns((prev) => [
      {
        id: `ext_ret_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        warehouseId: '',
        name: '',
        unit: 'dona',
        quantity: 1,
        unitPrice: 0,
        totalPrice: 0,
      },
      ...prev,
    ]);
  };

  const handleRemoveExtraReturnRow = (id: string) => {
    setExtraReturns((prev) => prev.filter((r) => r.id !== id));
  };

  const handleSelectExtraReturnProduct = (id: string, warehouseId: string) => {
    const wh = actualWarehouseProducts.find((w) => w.id === warehouseId);
    setExtraReturns((prev) =>
      prev.map((r) => {
        if (r.id !== id) return r;
        if (!wh) {
          return { ...r, warehouseId: '', name: '', unit: 'dona', unitPrice: 0, totalPrice: 0 };
        }
        const defaultUnit = wh.packageUnitName || wh.pieceUnitName || wh.baseUnit || 'dona';
        const uPrice = getWarehouseSellingPriceForUnit(wh, defaultUnit);
        const qty = typeof r.quantity === 'number' ? r.quantity : 1;
        return {
          ...r,
          warehouseId: wh.id,
          name: `${wh.brand} - ${wh.name} ${wh.mark1 ? `[${wh.mark1}]` : ''}`.trim(),
          unit: defaultUnit,
          quantity: qty,
          unitPrice: uPrice,
          totalPrice: Math.round(qty * uPrice * 100) / 100,
        };
      })
    );
  };

  const handleExtraReturnUnitChange = (id: string, newUnit: string) => {
    setExtraReturns((prev) =>
      prev.map((r) => {
        if (r.id !== id) return r;
        const wh = actualWarehouseProducts.find((w) => w.id === r.warehouseId);
        const uPrice = wh
          ? getWarehouseSellingPriceForUnit(wh, newUnit)
          : typeof r.unitPrice === 'number'
          ? r.unitPrice
          : 0;
        const qty = typeof r.quantity === 'number' ? r.quantity : 0;
        return {
          ...r,
          unit: newUnit,
          unitPrice: uPrice,
          totalPrice: Math.round(qty * uPrice * 100) / 100,
        };
      })
    );
  };

  const handleExtraReturnQtyChange = (id: string, qtyVal: number | '') => {
    setExtraReturns((prev) =>
      prev.map((r) => {
        if (r.id !== id) return r;
        const numQty =
          qtyVal === '' ? '' : sanitizeNonNegativeNumber(qtyVal, 0, { max: 1_000_000, decimals: 3 });
        const uPrice = typeof r.unitPrice === 'number' ? r.unitPrice : 0;
        const tPrice = numQty === '' ? 0 : Math.round(numQty * uPrice * 100) / 100;
        return { ...r, quantity: numQty, totalPrice: tPrice };
      })
    );
  };

  const handleExtraReturnPriceChange = (id: string, priceVal: number | '') => {
    setExtraReturns((prev) =>
      prev.map((r) => {
        if (r.id !== id) return r;
        const numPrice =
          priceVal === ''
            ? ''
            : sanitizeNonNegativeNumber(priceVal, 0, { max: 1_000_000_000, decimals: 2 });
        const qty = typeof r.quantity === 'number' ? r.quantity : 0;
        const tPrice = numPrice === '' ? 0 : Math.round(qty * numPrice * 100) / 100;
        return { ...r, unitPrice: numPrice, totalPrice: tPrice };
      })
    );
  };

  const totalDirectReturnValue = Object.entries(returnsMap).reduce((sum, [pId, qty]) => {
    const numQty = typeof qty === 'number' ? qty : Number(qty) || 0;
    if (numQty <= 0) return sum;
    const prod = clientProducts.find((p) => p.id === pId);
    return sum + numQty * (prod?.unitPrice || 0);
  }, 0);

  const totalExtraReturnValue = hasExtraReturns
    ? extraReturns.reduce((sum, r) => sum + (r.totalPrice || 0), 0)
    : 0;

  const totalReturnValue = Math.round((totalDirectReturnValue + totalExtraReturnValue) * 100) / 100;

  const totalDirectReturnCount = Object.entries(returnsMap).reduce((sum, [_, qty]) => {
    const numQty = typeof qty === 'number' ? qty : Number(qty) || 0;
    return sum + (numQty > 0 ? numQty : 0);
  }, 0);

  const totalExtraReturnCount = hasExtraReturns
    ? extraReturns.reduce((sum, r) => {
        const q = typeof r.quantity === 'number' ? r.quantity : 0;
        return sum + (q > 0 ? q : 0);
      }, 0)
    : 0;

  const totalReturnCount = totalDirectReturnCount + totalExtraReturnCount;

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

    // Previously saved values on this plan (already reflected in resolvedClient balance)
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

    // Current form values
    const newFinAmt =
      hasPayment && totalPaymentUsd > 0 ? Math.max(0, Math.round(totalPaymentUsd * 100) / 100) : 0;
    const finDebtDelta = Math.round((oldFinAmt - newFinAmt) * 100) / 100;

    const validFormProducts = hasProducts ? products.filter((p) => p.name.trim() !== '') : [];
    const hasFormDeliveredProducts = validFormProducts.length > 0;
    const newProdTotalValue = hasFormDeliveredProducts
      ? Math.max(0, Math.round(totalDeliveredSum * 100) / 100)
      : 0;
    const newProdPaidAmt = hasFormDeliveredProducts
      ? Math.max(0, Math.round(totalDeliveryPaidUsd * 100) / 100)
      : 0;
    const newProdNetDebtEffect = hasFormDeliveredProducts
      ? Math.round((newProdTotalValue - newProdPaidAmt) * 100) / 100
      : 0;
    const prodDebtDelta = Math.round((newProdNetDebtEffect - oldProdNetDebtEffect) * 100) / 100;

    const returnVal =
      hasReturns && totalReturnValue > 0 ? Math.round(totalReturnValue * 100) / 100 : 0;
    const returnDebtDelta = returnVal > 0 ? -returnVal : 0;

    const totalNetDebtDelta =
      Math.round((finDebtDelta + prodDebtDelta + returnDebtDelta) * 100) / 100;
    const projectedNetDebt = Math.round((currentNetDebt + totalNetDebtDelta) * 100) / 100;
    const projectedDebt = projectedNetDebt >= 0 ? projectedNetDebt : 0;
    const projectedAdvance =
      projectedNetDebt < 0 ? Math.round(Math.abs(projectedNetDebt) * 100) / 100 : 0;

    const hasAnyPreviewActivity = Boolean(
      newFinAmt > 0 ||
        oldFinAmt > 0 ||
        hasFormDeliveredProducts ||
        oldProducts.length > 0 ||
        returnVal > 0 ||
        totalNetDebtDelta !== 0
    );

    return {
      currentNetDebt,
      oldFinAmt,
      newFinAmt,
      finDebtDelta,
      hasSavedProducts: oldProducts.length > 0,
      hasFormDeliveredProducts,
      newProdTotalValue,
      newProdPaidAmt,
      newProdNetDebtEffect,
      oldProdNetDebtEffect,
      prodDebtDelta,
      returnVal,
      returnDebtDelta,
      totalNetDebtDelta,
      projectedNetDebt,
      projectedDebt,
      projectedAdvance,
      hasAnyPreviewActivity,
    };
  }, [
    currentClientDebt,
    currentClientAdvance,
    existingFinancialData,
    existingSoldData,
    hasPayment,
    totalPaymentUsd,
    hasProducts,
    products,
    totalDeliveredSum,
    totalDeliveryPaidUsd,
    hasReturns,
    totalReturnValue,
  ]);

  const deliveryValidation = useMemo(() => {
    const errors: string[] = [];
    const warnings: string[] = [];
    if (!planItem) return { errors, warnings };

    const todayKey = getTodayDateStr();
    const isReopened = Boolean(planItem.reopenedAt && !planItem.closedAt);
    const planIsClosed = !isReopened && Boolean(planItem.isClosed || planItem.status === 'yopildi');
    const effectiveDate = closeDate || getClosedDateKey(planItem) || getPlanDateKey(planItem) || todayKey;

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
        errors.push(
          `${closeDate} sanasida ushbu mijoz bo'yicha allaqachon yopilgan hisobot mavjud (bir mijozga bitta sanada faqat 1 ta yopilgan reja bo'lishi mumkin)!`
        );
      }
    }

    const validFormProds = hasProducts ? products.filter((p) => p.name.trim() !== '') : [];
    if (validFormProds.length > 0) {
      const allPlansList = storageService.getDailyPlans();
      const allClientsList = storageService.getClients();

      const reqPiecesByWhId = new Map<string, number>();
      validFormProds.forEach((p) => {
        const wh = p.warehouseId
          ? actualWarehouseProducts.find((w) => w.id === p.warehouseId)
          : actualWarehouseProducts.find((w) => isMatchingWarehouseProduct(w, p, actualWarehouseProducts));
        if (!wh) return;
        const qty = Number(p.quantity) || 0;
        if (qty <= 0) {
          errors.push(`"${wh.brand} - ${wh.name}" uchun sotiladigan miqdorni kiriting (0 dan katta)!`);
          return;
        }
        const pcs = convertQuantityToPieces(wh, qty, p.unit);
        reqPiecesByWhId.set(wh.id, (reqPiecesByWhId.get(wh.id) || 0) + pcs);
      });

      reqPiecesByWhId.forEach((reqPieces, whId) => {
        const wh = actualWarehouseProducts.find((w) => w.id === whId);
        if (!wh) return;

        const intakeYmd = resolveWarehouseProductIntakeDate(wh);
        if (effectiveDate && intakeYmd && effectiveDate < intakeYmd) {
          errors.push(
            `"${wh.brand} - ${wh.name}" omborga ${intakeYmd} sanasida kiritilgan — undan oldingi sanaga (${effectiveDate}) sotib bo'lmaydi!`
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
            `"${wh.brand} - ${wh.name}" uchun omborda qoldiq yetarli emas (Talab: ${reqPieces} dona, Mavjud: ${availNow} dona)!`
          );
          return;
        }

        if (effectiveDate && chron) {
          const snap = chron.getStockAtDate(effectiveDate);
          const oldOnOrBeforeDate = oldEffDate && oldEffDate <= effectiveDate ? oldPcs : 0;
          const availAtDate = Math.min(availNow, Math.round((snap.pieces + oldOnOrBeforeDate) * 100) / 100);
          if (reqPieces > availAtDate + 0.01) {
            errors.push(
              `"${wh.brand} - ${wh.name}" ${effectiveDate} sanasida omborda yetarli emas (Talab: ${reqPieces} dona, ${effectiveDate} qoldig'i: ${Math.max(0, availAtDate)} dona)!`
            );
          }
        }
      });

      const extraOrderDisc = typeof orderDiscountAmount === 'number' ? orderDiscountAmount : 0;
      let remDisc = extraOrderDisc;
      validFormProds.forEach((p, idx, arr) => {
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
          const msg = `"${wh.brand} - ${wh.name}" uchun yakuniy sotish narxi (${effUnitPrice.toFixed(2)} USD) eng kam sotish narxidan (${minPrice} USD / ${p.unit}) past!`;
          if (userRole !== 'admin') {
            warnings.push(`${msg} (Eng kam narxdan past narxda sotilmoqda)`);
          } else {
            warnings.push(`${msg} (Admin ruxsati bilan hisobot izohi talab etiladi)`);
            if (!reportNote.trim()) {
              errors.push(`Eng kam narxdan past sotish uchun "Umumiy hisobot izohi"ga sabab yozing.`);
            }
          }
        }
      });
    }

    if (hasReturns && hasExtraReturns) {
      const invalidRet = extraReturns.some(
        (r) => !r.name.trim() || !(Number(r.quantity) > 0)
      );
      if (invalidRet) {
        errors.push(
          `Qaytarilayotgan qo'shimcha mahsulot qatorlarida tovar nomi va miqdorini to'liq kiriting (yoki bo'sh qatorni o'chiring)!`
        );
      }
    }

    return { errors, warnings };
  }, [
    planItem,
    closeDate,
    originalPlanDate,
    hasProducts,
    products,
    actualWarehouseProducts,
    warehouseChronologyMap,
    existingSoldData,
    orderDiscountAmount,
    rowDiscountedDeliveredSum,
    userRole,
    reportNote,
    hasReturns,
    hasExtraReturns,
    extraReturns,
  ]);

  const handleCancelFinancialOperationImmediate = () => {
    if (!planItem) return;
    const extraOrderDisc = typeof orderDiscountAmount === 'number' ? orderDiscountAmount : 0;
    const rawValidProducts = hasProducts
      ? products.filter((p) => p.name.trim() !== '')
      : [];
    let remainingDiscToDistribute = extraOrderDisc;
    const validProducts = rawValidProducts.map((p, idx, arr) => {
      if (extraOrderDisc <= 0 || rowDiscountedDeliveredSum <= 0) return p;
      const rowVal = p.totalPrice !== undefined ? p.totalPrice : (p.quantity || 0) * (p.unitPrice || 0);
      const share =
        idx === arr.length - 1
          ? remainingDiscToDistribute
          : Math.min(rowVal, Math.round((extraOrderDisc * (rowVal / rowDiscountedDeliveredSum)) * 100) / 100);
      remainingDiscToDistribute = Math.max(0, Math.round((remainingDiscToDistribute - share) * 100) / 100);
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
    const effectivePaid = totalDeliveryPaidUsd;
    const effectiveDeliveryUzs =
      isDeliveryUzsMode && deliveryPayMode !== 'qarzga' && effectivePaid > 0 && totalDeliveryPaidUzs > 0
        ? Math.round(totalDeliveryPaidUzs)
        : undefined;
    const deliveryPayData: DeliveryPaymentInfo | undefined =
      hasProducts && validProducts.length > 0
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

    onSaveReport(
      planItem.id,
      {
        actionDone,
        financialAction: undefined,
        productsDelivered: validProducts.length > 0 ? validProducts : undefined,
        deliveryPayment: validProducts.length > 0 ? deliveryPayData : undefined,
        reportNote: reportNote.trim() || "Moliyaviy amaliyot (to'lov) bekor qilindi",
      },
      false,
      closeDate
    );
    onClose();
  };

  const handleCancelProductOperationImmediate = () => {
    if (!planItem) return;
    const numPaymentAmount = totalPaymentUsd;
    const finNoteCombined = [combinedPaymentSummary.autoBreakdownNote, paymentNote.trim()]
      .filter(Boolean)
      .join(' | ');
    const financialData =
      hasPayment && numPaymentAmount > 0
        ? {
            method: combinedPaymentSummary.primaryMethod,
            methodLabel: combinedPaymentSummary.methodLabel,
            amount: numPaymentAmount,
            amountUzs: isPaymentUzsMode && totalPaymentUzs > 0 ? totalPaymentUzs : undefined,
            exchangeRate: isPaymentUzsMode && totalPaymentUzs > 0 ? numExchangeRate : undefined,
            currency: 'USD',
            note: finNoteCombined,
            splits: activePaymentSplits,
          }
        : undefined;

    onSaveReport(
      planItem.id,
      {
        actionDone,
        financialAction: financialData,
        productsDelivered: undefined,
        deliveryPayment: undefined,
        reportNote: reportNote.trim() || "Sotilgan mahsulotlar bekor qilinib omborga qaytarildi",
      },
      false,
      closeDate
    );
    onClose();
  };

  const handleCancelDeliveryPaymentOnlyImmediate = () => {
    if (!planItem) return;
    const numPaymentAmount = totalPaymentUsd;
    const finNoteCombined = [combinedPaymentSummary.autoBreakdownNote, paymentNote.trim()]
      .filter(Boolean)
      .join(' | ');
    const financialData =
      hasPayment && numPaymentAmount > 0
        ? {
            method: combinedPaymentSummary.primaryMethod,
            methodLabel: combinedPaymentSummary.methodLabel,
            amount: numPaymentAmount,
            amountUzs: isPaymentUzsMode && totalPaymentUzs > 0 ? totalPaymentUzs : undefined,
            exchangeRate: isPaymentUzsMode && totalPaymentUzs > 0 ? numExchangeRate : undefined,
            currency: 'USD',
            note: finNoteCombined,
            splits: activePaymentSplits,
          }
        : undefined;

    const validProds = existingSoldData.productsDelivered;
    const totalVal = validProds.reduce(
      (sum, p) => sum + (p.totalPrice !== undefined ? p.totalPrice : (p.quantity || 0) * (p.unitPrice || 0)),
      0
    );

    onSaveReport(
      planItem.id,
      {
        actionDone,
        financialAction: financialData,
        productsDelivered: validProds,
        deliveryPayment: {
          paymentType: 'qarzga',
          paymentLabel: 'Qarzga (Nasiya)',
          currency: 'USD',
          paidAmount: 0,
          totalAmount: totalVal,
          debtAmount: totalVal,
        },
        reportNote: reportNote.trim() || "Mahsulot to'lovi bekor qilinib nasiyaga o'tkazildi",
      },
      false,
      closeDate
    );
    onClose();
  };

  const handleCancelAllOperationsImmediate = () => {
    if (!planItem) return;
    onSaveReport(
      planItem.id,
      {
        actionDone,
        financialAction: undefined,
        productsDelivered: undefined,
        deliveryPayment: undefined,
        reportNote:
          reportNote.trim() || "Ushbu rejadagi barcha moliyaviy va mahsulot amaliyotlari bekor qilindi",
      },
      false,
      closeDate
    );
    onClose();
  };

  const buildFormProductsAndReturns = () => {
    const extraOrderDisc = typeof orderDiscountAmount === 'number' ? orderDiscountAmount : 0;
    const rawValidProducts = hasProducts
      ? products.filter((p) => p.name.trim() !== '')
      : [];

    let remainingDiscToDistribute = extraOrderDisc;
    const validProducts = rawValidProducts.map((p, idx, arr) => {
      if (extraOrderDisc <= 0 || rowDiscountedDeliveredSum <= 0) return p;
      const rowVal = p.totalPrice !== undefined ? p.totalPrice : (p.quantity || 0) * (p.unitPrice || 0);
      const share =
        idx === arr.length - 1
          ? remainingDiscToDistribute
          : Math.min(rowVal, Math.round((extraOrderDisc * (rowVal / rowDiscountedDeliveredSum)) * 100) / 100);
      remainingDiscToDistribute = Math.max(0, Math.round((remainingDiscToDistribute - share) * 100) / 100);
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

    const directReturned =
      hasReturns
        ? Object.entries(returnsMap)
            .filter(([_, qty]) => (typeof qty === 'number' ? qty > 0 : Number(qty) > 0))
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
            })
        : [];

    const extraReturnedList =
      hasReturns && hasExtraReturns
        ? extraReturns
            .filter(
              (r) =>
                r.name.trim() !== '' &&
                (typeof r.quantity === 'number' ? r.quantity > 0 : false)
            )
            .map((r) => ({
              productId: r.id,
              name: r.name,
              unit: r.unit,
              quantity: typeof r.quantity === 'number' ? r.quantity : 0,
              unitPrice: typeof r.unitPrice === 'number' ? r.unitPrice : 0,
              warehouseId: r.warehouseId || undefined,
            }))
        : [];

    const productsReturned = [...directReturned, ...extraReturnedList];
    return { validProducts, productsReturned };
  };

  const handleOpenNakladnoy = () => {
    if (!planItem) return;
    const { validProducts, productsReturned } = buildFormProductsAndReturns();
    const numPaymentAmount = totalPaymentUsd;
    const finNoteCombined = [combinedPaymentSummary.autoBreakdownNote, paymentNote.trim()]
      .filter(Boolean)
      .join(' | ');

    const financialData =
      hasPayment && numPaymentAmount > 0
        ? {
            method: combinedPaymentSummary.primaryMethod,
            methodLabel: combinedPaymentSummary.methodLabel,
            amount: numPaymentAmount,
            amountUzs: isPaymentUzsMode && totalPaymentUzs > 0 ? totalPaymentUzs : undefined,
            exchangeRate: isPaymentUzsMode && totalPaymentUzs > 0 ? numExchangeRate : undefined,
            currency: 'USD',
            note: finNoteCombined,
            splits: activePaymentSplits,
          }
        : undefined;

    const effectivePaid = totalDeliveryPaidUsd;
    const effectiveDeliveryUzs =
      isDeliveryUzsMode && deliveryPayMode !== 'qarzga' && effectivePaid > 0 && totalDeliveryPaidUzs > 0
        ? Math.round(totalDeliveryPaidUzs)
        : undefined;

    const deliveryPayData: DeliveryPaymentInfo | undefined =
      hasProducts && validProducts.length > 0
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

    const effectiveDateKey =
      closeDate || getClosedDateKey(planItem) || getPlanDateKey(planItem) || getTodayDateStr();

    const draftPlan: DailyPlanItem = {
      ...planItem,
      actionsHistory: [],
      financialAction: financialData,
      productsDelivered: validProducts.length > 0 ? validProducts : undefined,
      deliveryPayment: validProducts.length > 0 ? deliveryPayData : undefined,
      productsReturned: productsReturned.length > 0 ? productsReturned : undefined,
    };

    const draftClient: Client | undefined = resolvedClient
      ? {
          ...resolvedClient,
          currentDebt: balanceImpactSummary.projectedDebt,
          currentAdvance: balanceImpactSummary.projectedAdvance,
        }
      : undefined;

    const previewData = extractYukXatiData(
      [draftPlan],
      draftClient,
      effectiveDateKey,
      actualWarehouseProducts
    );
    setNakladnoyPreview(previewData);
  };

  const executeSaveReport = (closeAfterSave: boolean) => {
    if (!planItem) return;
    if (guardOfflineMutation('Hisobot topshirish')) return;
    if (deliveryValidation.errors.length > 0) {
      setSubmitError(deliveryValidation.errors[0]);
      return;
    }
    setSubmitError(null);
    const isReopenedActive = Boolean(planItem.reopenedAt && !planItem.closedAt);
    const isClosed = !isReopenedActive && Boolean(planItem.isClosed || planItem.status === 'yopildi');
    if (isClosed && userRole !== 'admin') {
      setSubmitError(
        "Yopilgan rejani tahrirlash uchun avval uni 'Faol rejalarga qayta ochish' tugmasi orqali oching."
      );
      return;
    }

    // 1. Financial data (Section 2 - supports single or multiple payment methods)
    const numPaymentAmount = totalPaymentUsd;
    const finNoteCombined = [combinedPaymentSummary.autoBreakdownNote, paymentNote.trim()]
      .filter(Boolean)
      .join(' | ');

    const financialData =
      hasPayment && numPaymentAmount > 0
        ? {
            method: combinedPaymentSummary.primaryMethod,
            methodLabel: combinedPaymentSummary.methodLabel,
            amount: numPaymentAmount,
            amountUzs: isPaymentUzsMode && totalPaymentUzs > 0 ? totalPaymentUzs : undefined,
            exchangeRate: isPaymentUzsMode && totalPaymentUzs > 0 ? numExchangeRate : undefined,
            currency: 'USD',
            note: finNoteCombined,
            splits: activePaymentSplits,
          }
        : undefined;

    // 2. Delivered products & delivery payment + 3. Products returned
    const { validProducts, productsReturned } = buildFormProductsAndReturns();

    const effectivePaid = totalDeliveryPaidUsd;
    const effectiveDeliveryUzs =
      isDeliveryUzsMode && deliveryPayMode !== 'qarzga' && effectivePaid > 0 && totalDeliveryPaidUzs > 0
        ? Math.round(totalDeliveryPaidUzs)
        : undefined;

    const deliveryPayData: DeliveryPaymentInfo | undefined =
      hasProducts && validProducts.length > 0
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

    const hasFinancialOrProducts =
      Boolean(financialData) ||
      validProducts.length > 0 ||
      productsReturned.length > 0;

    // 2, 3 yoki 4-bloklardan biri yoki bir nechtasi belgilanganda yoki amaliyot kiritilganda Bajarildi bo'ladi
    const effectiveActionConfirmed =
      hasFinancialOrProducts || isAnyBlock234Checked ? true : isPlannedActionConfirmed;

    const isClearingExistingOps =
      (hasExistingFinancialAction && !financialData) ||
      (hasExistingSoldProducts && validProducts.length === 0);

    const hasAnyActionOrData =
      effectiveActionConfirmed ||
      Boolean(financialData) ||
      validProducts.length > 0 ||
      productsReturned.length > 0 ||
      isClearingExistingOps ||
      isEditingFinancialAction ||
      isEditingSoldProducts;

    // Agar eslatma belgilangan bo'lsa, avval uni tekshiramiz va saqlaymiz
    if (hasReminder && !isClosed) {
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
      // Agar agent faqat eslatma belgilab "Hisobotni saqlash" bosgan bo'lsa (va yopishni bosmagan bo'lsa),
      // rejani bajarilmasdan yopib yubormasdan, eslatmani saqlab oynani yopamiz
      if (!hasAnyActionOrData && !closeAfterSave) {
        onClose();
        return;
      }
    }

    // Agar amal bajarildi bosilmagan bo'lsa va 2/3/4 bloklarda amaliyot bo'lmasa va eski amaliyot bekor qilinmayotgan bo'lsa:
    if (!hasAnyActionOrData) {
      if (closeAfterSave && onCloseWithoutAction) {
        const reason =
          reportNote.trim() ||
          (hasReminder && reminderNote.trim()
            ? `Eslatma (${reminderDate}): ${reminderNote.trim()}`
            : 'Bajarilmasdan yopildi');
        onCloseWithoutAction(planItem.id, reason, closeDate);
        onClose();
        return;
      }
      onClose();
      return;
    }

    // Yagona markazlashgan saqlash funksiyasi (yangi qo'shish, mavjudini tahrirlash va bekor qilishni delta asosida bajaradi)
    onSaveReport(
      planItem.id,
      {
        actionDone,
        financialAction: financialData,
        productsDelivered: validProducts.length > 0 ? validProducts : undefined,
        deliveryPayment: validProducts.length > 0 ? deliveryPayData : undefined,
        productsReturned: productsReturned.length > 0 ? productsReturned : undefined,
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
      setReminderSuccessMsg(`Eslatma ${reminderDate} sanasiga muvaffaqiyatli saqlandi!`);
      setTimeout(() => setReminderSuccessMsg(null), 3500);
    }
  };

  // Submit Handler
  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    executeSaveReport(false);
  };

  if (!isOpen || !planItem) return null;

  const isReopenedActive = Boolean(planItem.reopenedAt && !planItem.closedAt);
  const isClosed = !isReopenedActive && Boolean(planItem.isClosed || planItem.status === 'yopildi');
  const isAgentClosedReadOnly = isClosed && userRole !== 'admin';
  const isProductSectionLocked = isAgentClosedReadOnly;
  const isFinancialSectionLocked = isAgentClosedReadOnly;
  const totalDiscountAll = Math.max(
    0,
    Math.round((rawBaseDeliveredSum - totalDeliveredSum) * 100) / 100
  );

  return (
    <>
      <div className="fixed inset-0 z-50 flex items-stretch sm:items-center justify-center p-0 sm:p-4 bg-black/60 backdrop-blur-xs overflow-hidden sm:overflow-y-auto">
        <div className="relative w-full h-[100dvh] sm:h-auto sm:max-h-[92dvh] sm:max-w-2xl bg-white rounded-none sm:rounded-3xl shadow-2xl border-0 sm:border sm:border-rose-100 flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150">
          {/* Header */}
          <div className="shrink-0 px-4 sm:px-6 py-3.5 sm:py-4 bg-gradient-to-r from-rose-50/90 via-white to-rose-50/50 border-b border-rose-200 flex items-start sm:items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-xl sm:text-xl font-extrabold font-display text-neutral-900 break-words leading-snug">
                  {planItem.clientName}
                </h2>
              </div>
              <div className="text-sm sm:text-xs text-neutral-700 mt-1.5 sm:mt-1 flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <span className="hidden sm:inline font-mono font-bold text-neutral-900">{planItem.clientPhone}</span>
                {(planItem.clientAddress ||
                  [planItem.clientRegion, planItem.clientDistrict].filter(Boolean).join(', ')) && (
                  <span className="hidden sm:flex items-center gap-1 text-neutral-600">
                    <MapPin className="w-3.5 h-3.5 sm:w-3 sm:h-3 text-rose-600 shrink-0" />
                    <span className="truncate max-w-[260px]">
                      {[planItem.clientRegion, planItem.clientDistrict].filter(Boolean).join(', ') ||
                        planItem.clientAddress}
                      {planItem.clientLandmark ? ` (${planItem.clientLandmark})` : ''}
                    </span>
                  </span>
                )}
                <span
                  className={`inline-flex items-center gap-1 px-2.5 py-1 sm:px-2 sm:py-0.5 rounded-lg text-sm sm:text-[11px] font-extrabold font-mono border ${
                    currentClientDebt > 0
                      ? 'bg-rose-100/90 text-rose-800 border-rose-300'
                      : currentClientAdvance > 0
                      ? 'bg-emerald-100/90 text-emerald-800 border-emerald-300'
                      : 'bg-neutral-100 text-neutral-700 border-neutral-200'
                  }`}
                >
                  {currentClientDebt > 0 ? (
                    <>Hozirgi qarzdorlik: {formatMoney(currentClientDebt)}</>
                  ) : currentClientAdvance > 0 ? (
                    <>Hozirgi haqdorlik (avans): {formatMoney(currentClientAdvance)}</>
                  ) : (
                    <>Hozirgi qarzdorlik: 0 $</>
                  )}
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-11 h-11 sm:w-10 sm:h-10 rounded-xl bg-white hover:bg-rose-50 text-neutral-700 hover:text-neutral-900 border border-neutral-300 sm:border-neutral-200 flex items-center justify-center transition-colors shrink-0 cursor-pointer shadow-2xs"
              aria-label="Yopish"
            >
              <X className="w-6 h-6 sm:w-5 sm:h-5" />
            </button>
          </div>

          {/* Modal Form */}
          <form id="execute-plan-form" onSubmit={handleSubmit} className="flex-1 overflow-y-auto overscroll-contain p-4 sm:p-6 space-y-5 sm:space-y-4">
            {/* Reja tuzilgan sana & Rejani yopish sanasi (Yopilmagan mijoz uchun tanlash imkoni) */}
            <div className="p-4 sm:p-3.5 rounded-2xl bg-rose-50/70 border border-rose-200/80 space-y-3 sm:space-y-2.5">
              <div className="flex items-center justify-between flex-wrap gap-2 pb-2.5 sm:pb-2 border-b border-rose-100">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 sm:w-8 sm:h-8 rounded-xl bg-white border border-rose-200 flex items-center justify-center text-rose-700 shadow-2xs shrink-0">
                    <Calendar className="w-5 h-5 sm:w-4 sm:h-4" />
                  </div>
                  <div>
                    <span className="text-xs sm:text-[10px] uppercase tracking-wider font-extrabold text-neutral-500 block leading-tight">
                      Amaliyot uchun reja tuzilgan sana:
                    </span>
                    <span className="text-base sm:text-sm font-extrabold font-mono text-neutral-900">
                      {formatDateDMY(planItem.planDate || planItem.createdAt)}
                    </span>
                  </div>
                </div>
                {(planItem.createdBy || planItem.agentUsername) && (
                  <span className="text-xs sm:text-[11px] font-bold text-neutral-700 bg-white px-2.5 py-1 rounded-lg border border-neutral-200 shadow-2xs">
                    Tuzuvchi:{' '}
                    <strong className="text-rose-800">
                      {getAgentDisplayName(planItem.createdBy || planItem.agentUsername)}
                    </strong>
                  </span>
                )}
              </div>

              {!isClosed && (
                <div className="pt-0.5 space-y-2 sm:space-y-1.5">
                  <button
                    type="button"
                    onClick={() => setIsCloseDateOpen((prev) => !prev)}
                    className="w-full flex items-center justify-between gap-2 py-1.5 px-1 rounded-xl hover:bg-white/60 transition cursor-pointer text-left"
                  >
                    <span className="text-sm sm:text-xs font-bold text-neutral-800 flex items-center gap-1.5">
                      <Lock className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-rose-700 shrink-0" />
                      <span>Rejani yopish sanasi:</span>
                    </span>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="px-2.5 py-0.5 rounded-lg bg-white border border-neutral-200 text-xs sm:text-[11px] font-bold font-mono text-rose-800">
                        {closeDate === getTodayDateStr()
                          ? 'Bugun'
                          : closeDate === getYesterdayDateStr()
                          ? 'Kecha'
                          : formatDateDMY(closeDate)}
                      </span>
                      {isCloseDateOpen ? (
                        <ChevronUp className="w-5 h-5 sm:w-4 sm:h-4 text-neutral-500" />
                      ) : (
                        <ChevronDown className="w-5 h-5 sm:w-4 sm:h-4 text-neutral-500" />
                      )}
                    </div>
                  </button>

                  {isCloseDateOpen && (
                    <div className="space-y-2 sm:space-y-1.5 pt-1 animate-in fade-in duration-100">
                      <span className="text-xs sm:text-[11px] text-neutral-600 font-medium block">
                        Tanlangan sana bilan bazada yopiladi
                      </span>
                      <div className="flex items-center gap-2 sm:gap-1.5 flex-wrap">
                        <button
                          type="button"
                          onClick={() => setCloseDate(getTodayDateStr())}
                          className={`px-3.5 py-2 sm:px-3 sm:py-1.5 rounded-xl text-sm sm:text-xs font-bold transition cursor-pointer min-h-[42px] sm:min-h-0 ${
                            closeDate === getTodayDateStr()
                              ? 'bg-rose-700 text-white shadow-xs'
                              : 'bg-white text-neutral-700 border border-neutral-300 sm:border-neutral-200 hover:bg-neutral-50'
                          }`}
                        >
                          Bugun
                        </button>
                        <button
                          type="button"
                          onClick={() => setCloseDate(getYesterdayDateStr())}
                          className={`px-3.5 py-2 sm:px-3 sm:py-1.5 rounded-xl text-sm sm:text-xs font-bold transition cursor-pointer min-h-[42px] sm:min-h-0 ${
                            closeDate === getYesterdayDateStr()
                              ? 'bg-rose-700 text-white shadow-xs'
                              : 'bg-white text-neutral-700 border border-neutral-300 sm:border-neutral-200 hover:bg-neutral-50'
                          }`}
                        >
                          Kecha
                        </button>
                        <button
                          type="button"
                          onClick={() => setCloseDate(getDayBeforeYesterdayDateStr())}
                          className={`px-3.5 py-2 sm:px-3 sm:py-1.5 rounded-xl text-sm sm:text-xs font-bold transition cursor-pointer min-h-[42px] sm:min-h-0 ${
                            closeDate === getDayBeforeYesterdayDateStr()
                              ? 'bg-rose-700 text-white shadow-xs'
                              : 'bg-white text-neutral-700 border border-neutral-300 sm:border-neutral-200 hover:bg-neutral-50'
                          }`}
                        >
                          Kechadan oldin
                        </button>

                        <div className="flex items-center gap-1.5 bg-white px-3 py-2 sm:px-2 sm:py-1 rounded-xl border border-neutral-300 sm:border-neutral-200 shadow-2xs min-h-[42px] sm:min-h-0">
                          <span className="text-xs sm:text-[11px] font-semibold text-neutral-500">Sana tanlash:</span>
                          <input
                            type="date"
                            value={closeDate}
                            max={getTodayDateStr()}
                            onChange={(e) => {
                              if (e.target.value) setCloseDate(e.target.value);
                            }}
                            className="text-sm sm:text-xs font-bold font-mono text-neutral-900 bg-transparent focus:outline-none cursor-pointer"
                          />
                        </div>
                      </div>
                      {originalPlanDate && closeDate && closeDate !== originalPlanDate && (
                        <div className="flex items-center justify-between gap-2 flex-wrap px-3 py-2 sm:px-2.5 sm:py-1.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 text-xs sm:text-[11px]">
                          <span className="font-semibold">
                            Diqqat: Reja asl sanasi ({originalPlanDate.split('-').reverse().join('.')}) dan{' '}
                            <strong className="font-mono">{closeDate.split('-').reverse().join('.')}</strong>{' '}
                            sanasiga ko&apos;chirilmoqda.
                          </span>
                          <button
                            type="button"
                            onClick={() => setCloseDate(originalPlanDate)}
                            className="px-2.5 py-1 sm:px-2 sm:py-0.5 rounded-lg bg-amber-200/80 hover:bg-amber-300 text-amber-950 font-bold transition cursor-pointer"
                          >
                            Asl sanaga qaytarish
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            {(hasExistingFinancialAction || hasExistingSoldProducts) && (
              <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-300 space-y-2.5">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div>
                    <span className="text-xs font-extrabold text-rose-950 block">
                      Ushbu rejadagi mavjud amaliyotlarni bekor qilish (Tiklash):
                    </span>
                    <span className="text-[11px] text-rose-800 block">
                      Amaliyot bekor qilinganda mijozning qarzdorlik/avans holati oldingi holatiga qaytadi va mahsulotlar omborga qaytariladi.
                    </span>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {hasExistingFinancialAction && (
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmDeleteAction({
                          title: "Rostanmi? Moliyaviy amaliyotni bekor qilish",
                          description: `Ushbu rejadagi ${formatMoney(existingFinancialData.totalFinancialAmount)} moliyaviy amaliyotni (to'lovni) butunlay o'chirmoqchimisiz? Mijoz balansi oldingi holatiga qaytariladi.`,
                          confirmLabel: "Ha, bekor qilish",
                          onConfirm: handleCancelFinancialOperationImmediate,
                        })
                      }
                      className="px-3 py-1.5 rounded-xl bg-rose-700 hover:bg-rose-800 text-white text-xs font-bold transition cursor-pointer flex items-center gap-1.5 shadow-2xs"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>
                        Moliyaviy amaliyotni ({formatMoney(existingFinancialData.totalFinancialAmount)}) butunlay bekor qilish
                      </span>
                    </button>
                  )}
                  {hasExistingSoldProducts && (
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmDeleteAction({
                          title: "Rostanmi? Mahsulot amaliyotini bekor qilish",
                          description: `Ushbu rejadagi ${existingSoldData.productsDelivered.length} ta sotilgan mahsulotni butunlay o'chirib, omborga qaytarmoqchimisiz?`,
                          confirmLabel: "Ha, bekor qilish",
                          onConfirm: handleCancelProductOperationImmediate,
                        })
                      }
                      className="px-3 py-1.5 rounded-xl bg-rose-700 hover:bg-rose-800 text-white text-xs font-bold transition cursor-pointer flex items-center gap-1.5 shadow-2xs"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>
                        Mahsulot amaliyotini ({existingSoldData.productsDelivered.length} ta tovar) butunlay bekor qilish
                      </span>
                    </button>
                  )}
                  {hasExistingSoldProducts &&
                    existingSoldData.deliveryPayment &&
                    (existingSoldData.deliveryPayment.paidAmount || 0) > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmDeleteAction({
                            title: "Rostanmi? Tovar to'lovini bekor qilish",
                            description: `Faqat tovar to'lovini (${formatMoney(existingSoldData.deliveryPayment?.paidAmount || 0)}) o'chirib, nasiyaga (qarzga) o'tkazmoqchimisiz?`,
                            confirmLabel: "Ha, bekor qilish",
                            onConfirm: handleCancelDeliveryPaymentOnlyImmediate,
                          })
                        }
                        className="px-3 py-1.5 rounded-xl bg-amber-700 hover:bg-amber-800 text-white text-xs font-bold transition cursor-pointer flex items-center gap-1.5 shadow-2xs"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>
                          Faqat tovar to&apos;lovini ({formatMoney(existingSoldData.deliveryPayment.paidAmount || 0)}) bekor qilish (Nasiyaga)
                        </span>
                      </button>
                    )}
                  {hasExistingFinancialAction && hasExistingSoldProducts && (
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmDeleteAction({
                          title: "Rostanmi? Barcha amaliyotlarni bekor qilish",
                          description:
                            "Ushbu rejadagi barcha moliyaviy va mahsulot amaliyotlarini butunlay o'chirmoqchimisiz? Mijoz balansi va ombor oldingi holatiga qaytariladi.",
                          confirmLabel: "Ha, barchasini bekor qilish",
                          onConfirm: handleCancelAllOperationsImmediate,
                        })
                      }
                      className="px-3 py-1.5 rounded-xl bg-neutral-900 hover:bg-black text-white text-xs font-bold transition cursor-pointer flex items-center gap-1.5 shadow-2xs"
                    >
                      <Trash2 className="w-3.5 h-3.5 text-rose-400" />
                      <span>Barcha (moliyaviy + mahsulot) amaliyotlarni bekor qilish</span>
                    </button>
                  )}
                </div>
              </div>
            )}

            {isClosed && (
              <div className="p-3.5 rounded-2xl bg-neutral-100 border border-neutral-300 flex items-center justify-between flex-wrap gap-2.5 text-neutral-800">
                <div className="flex items-center gap-2.5">
                  <Lock className="w-5 h-5 text-neutral-600 shrink-0" />
                  <div className="text-xs">
                    <span className="font-bold block text-neutral-900">
                      {isAgentClosedReadOnly
                        ? "Ushbu mijoz bo'yicha reja yakunlangan va yopilgan (faqat ko'rish rejimi)."
                        : "Ushbu mijoz bo'yicha reja yakunlangan va yopilgan!"}
                    </span>
                    <span className="text-neutral-500">
                      {isAgentClosedReadOnly
                        ? "Tahrirlash yoki o'zgartirish kiritish uchun avval rejani qayta oching."
                        : "Quyida moliyaviy va mahsulot amaliyotlarini tahrirlashingiz, yangi qo'shishingiz yoki butunlay bekor qilishingiz mumkin."}
                    </span>
                  </div>
                </div>
                {onQuickReopen && (
                  <button
                    type="button"
                    onClick={() => onQuickReopen(planItem.id)}
                    className="px-3 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold transition cursor-pointer shadow-2xs shrink-0"
                  >
                    Faol rejalarga qayta ochish
                  </button>
                )}
              </div>
            )}

            {planItem.planNote && (
              <div className="p-4 sm:p-3.5 rounded-2xl bg-amber-50/90 border border-amber-200 flex items-start gap-2.5">
                <FileCheck className="w-5 h-5 sm:w-4 sm:h-4 text-amber-700 mt-0.5 shrink-0" />
                <div>
                  <span className="text-xs sm:text-[10px] font-bold text-amber-900 uppercase tracking-wide block">
                    Reja tuzishdagi izoh / vazifa:
                  </span>
                  <span className="text-sm sm:text-xs text-amber-950 font-semibold leading-snug">{planItem.planNote}</span>
                </div>
              </div>
            )}

            {/* Rejadagi undirish summasi haqida eslatma */}
            {planItem.plannedAmount !== undefined && planItem.plannedAmount > 0 && (
              <div className="p-4 sm:p-3.5 rounded-2xl bg-emerald-50/90 border border-emerald-200 flex items-center justify-between gap-2.5 flex-wrap">
                <div className="flex items-center gap-2.5">
                  <Coins className="w-5 h-5 sm:w-4 sm:h-4 text-emerald-700 shrink-0" />
                  <div>
                    <span className="text-xs sm:text-[10px] font-bold text-emerald-900 uppercase tracking-wide block">
                      Rejadagi qarz undirish summasi:
                    </span>
                    <span className="text-base sm:text-sm font-extrabold font-mono text-emerald-950">
                      {formatMoney(planItem.plannedAmount)}
                    </span>
                  </div>
                </div>
              </div>
            )}

            {/* SECTION 1: Qilingan Amal (Tanlangan amalni bajardi qilish yoki qo'shimcha amal qo'shish) */}
            <div className="p-4 sm:p-3.5 rounded-2xl bg-rose-50/40 border border-rose-200 sm:border-rose-100">
              <div
                role="button"
                tabIndex={0}
                onClick={() => setIsSection1Open((prev) => !prev)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setIsSection1Open((prev) => !prev);
                  }
                }}
                className="flex items-center justify-between gap-2 cursor-pointer select-none"
              >
                <span className="text-sm sm:text-xs font-extrabold text-neutral-900 uppercase tracking-wide">
                  1. Qilingan amal turi <span className="text-rose-600">*</span>
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <span
                    className={`px-2 py-0.5 rounded-md text-xs sm:text-[10px] font-bold border ${
                      isActionConfirmed
                        ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                        : 'bg-amber-100 text-amber-800 border-amber-200'
                    }`}
                  >
                    {isActionConfirmed ? 'Bajarildi' : 'Bajarilmadi'}
                  </span>
                  {isSection1Open ? (
                    <ChevronUp className="w-5 h-5 sm:w-4 sm:h-4 text-neutral-500" />
                  ) : (
                    <ChevronDown className="w-5 h-5 sm:w-4 sm:h-4 text-neutral-500" />
                  )}
                </div>
              </div>

              {isSection1Open && (
                <div className="space-y-3 sm:space-y-2.5 pt-3 mt-3 border-t border-rose-200/70 animate-in fade-in duration-100">
                  {!isClosed && (
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => setShowExtraActionSelector((prev) => !prev)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 sm:px-2.5 sm:py-1 rounded-xl sm:rounded-lg bg-white hover:bg-rose-50 text-rose-700 border border-rose-200 text-xs sm:text-[11px] font-bold transition cursor-pointer shadow-2xs min-h-[38px] sm:min-h-0"
                      >
                        <Plus className="w-3.5 h-3.5 sm:w-3 sm:h-3" />
                        <span>
                          {showExtraActionSelector ? "Qo'shimcha amallarni yashirish" : "Qo'shimcha amal qo'shish"}
                        </span>
                      </button>
                    </div>
                  )}

                  <div className="p-3.5 sm:p-3 rounded-xl bg-white border border-rose-200 flex items-center justify-between gap-3 flex-wrap">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs sm:text-[10px] font-bold text-neutral-500 uppercase">
                          Reja tuzishda tanlangan amal:
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded text-xs sm:text-[10px] font-bold ${
                            isActionConfirmed
                              ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                              : 'bg-amber-100 text-amber-800 border border-amber-200'
                          }`}
                        >
                          {isActionConfirmed ? 'Holati: Bajarildi' : 'Holati: Bajarilmadi'}
                        </span>
                      </div>
                      <span className="text-base sm:text-sm font-extrabold text-neutral-900 mt-1 sm:mt-0.5 block">
                        {ACTION_OPTIONS.find((o) => o.id === (planItem.plannedAction || actionDone))?.label ||
                          planItem.plannedAction ||
                          actionDone}
                      </span>
                      {isAnyBlock234Checked && (
                        <span className="text-xs sm:text-[10px] font-semibold text-emerald-700 mt-1 block">
                          2, 3 yoki 4-blok belgilangani uchun avtomatik &quot;Bajarildi&quot; holatida (belgi olinsa &quot;Bajarilmadi&quot;ga qaytadi)
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      disabled={isClosed}
                      onClick={() => {
                        if (planItem.plannedAction) {
                          setActionDone(planItem.plannedAction);
                        }
                        if (isAnyBlock234Checked) {
                          setIsPlannedActionConfirmed(true);
                        } else {
                          setIsPlannedActionConfirmed((prev) => !prev);
                        }
                      }}
                      className={`w-full sm:w-auto px-4 py-2.5 sm:px-3 sm:py-1.5 rounded-xl text-sm sm:text-xs font-bold flex items-center justify-center gap-2 transition cursor-pointer min-h-[46px] sm:min-h-0 ${
                        isActionConfirmed
                          ? 'bg-emerald-600 text-white shadow-xs'
                          : 'bg-amber-500 hover:bg-emerald-600 text-white shadow-xs'
                      }`}
                    >
                      <Check className="w-4 h-4 sm:w-3.5 sm:h-3.5 stroke-[2.5]" />
                      <span>
                        {isActionConfirmed ? 'Bajarildi (Belgilandi)' : 'Bajarildi deb belgilash'}
                      </span>
                    </button>
                  </div>

                  {showExtraActionSelector && (
                    <div className="space-y-2 sm:space-y-1.5 pt-1">
                      <span className="text-xs sm:text-[11px] font-semibold text-neutral-600 block">
                        Yoki boshqa / qo&apos;shimcha amal turini tanlang:
                      </span>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        {ACTION_OPTIONS.map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            disabled={isClosed}
                            onClick={() => {
                              setActionDone(opt.id);
                            }}
                            className={`p-3.5 sm:p-3 rounded-xl border text-sm sm:text-xs font-bold sm:font-semibold text-center transition min-h-[48px] sm:min-h-[44px] cursor-pointer ${
                              actionDone === opt.id
                                ? 'bg-rose-700 text-white border-rose-700 shadow-xs'
                                : 'bg-white border-neutral-300 sm:border-neutral-200 text-neutral-800 hover:border-rose-300 hover:bg-rose-50/40'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* ========================================================= */}
            {/* SECTION 2: MOLIYAVIY AMALIYOT (USD + AVTOMATIK KONVERTATSIYA) */}
            {/* ========================================================= */}
            <div className="space-y-3.5 sm:space-y-3 pt-4 sm:pt-3 border-t border-rose-200 sm:border-rose-100">
              <div
                role="button"
                tabIndex={0}
                onClick={() => setIsSection2Open((prev) => !prev)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setIsSection2Open((prev) => !prev);
                  }
                }}
                className="flex items-center justify-between flex-wrap gap-2 cursor-pointer select-none py-1 rounded-xl hover:bg-rose-50/40 transition"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <CreditCard className="w-5 h-5 sm:w-4 sm:h-4 text-rose-700 shrink-0" />
                  <span className="text-sm sm:text-xs font-extrabold text-neutral-900 uppercase tracking-wide">
                    {isEditingFinancialAction
                      ? "2. Moliyaviy amaliyotni (to'lovni) tahrirlash"
                      : "2. Moliyaviy amaliyot (To'lov qabul qilindimi?)"}
                  </span>
                </div>
                <div className="flex items-center gap-2 flex-wrap shrink-0">
                  {(hasPayment && totalPaymentUsd > 0) || hasExistingFinancialAction ? (
                    <span className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs sm:text-[10px] font-bold font-mono">
                      +{formatMoney(hasPayment ? totalPaymentUsd : existingFinancialData.totalFinancialAmount)}
                    </span>
                  ) : null}
                  {hasExistingFinancialAction && !isEditingFinancialAction && !isFinancialSectionLocked && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setIsSection2Open(true);
                        loadFinancialActionIntoForm(existingFinancialData);
                      }}
                      className="px-3.5 py-2 sm:px-3 sm:py-1 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs sm:text-[11px] font-bold transition cursor-pointer flex items-center gap-1.5 shadow-2xs min-h-[40px] sm:min-h-0"
                    >
                      <Edit3 className="w-3.5 h-3.5 sm:w-3 sm:h-3" />
                      <span>Tahrirlash</span>
                    </button>
                  )}
                  {hasExistingFinancialAction && !isFinancialSectionLocked && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setIsSection2Open(true);
                        setConfirmDeleteAction({
                          title: "Rostanmi? To'lovni olib tashlash",
                          description: `Ushbu rejadagi ${formatMoney(existingFinancialData.totalFinancialAmount)} to'lovni olib tashlamoqchimisiz?`,
                          confirmLabel: "Ha, olib tashlash",
                          onConfirm: () => {
                            setIsEditingFinancialAction(true);
                            setHasPayment(false);
                            setMethodAmountsUsd({
                              naqd: '',
                              bank_otkazma: '',
                              karta_otkazma: '',
                              qr_otkazma: '',
                            });
                            setMethodAmountsUzs({
                              naqd: '',
                              bank_otkazma: '',
                              karta_otkazma: '',
                              qr_otkazma: '',
                            });
                            setHasExtraDirectUsd(false);
                            setExtraDirectUsdAmount('');
                            syncConfirmationWithBlocks(false, hasProducts, hasReturns);
                          },
                        });
                      }}
                      className="px-3 py-1.5 sm:px-2.5 sm:py-1 rounded-xl sm:rounded-lg bg-rose-100 hover:bg-rose-200 text-rose-800 border border-rose-300 text-xs sm:text-[11px] font-bold transition cursor-pointer flex items-center gap-1 min-h-[40px] sm:min-h-0"
                      title="Moliyaviy amaliyotni butunlay olib tashlash va mijoz balansini oldingi holatiga qaytarish"
                    >
                      <Trash2 className="w-3.5 h-3.5 sm:w-3 sm:h-3" />
                      <span>Olib tashlash</span>
                    </button>
                  )}
                  <input
                    type="checkbox"
                    id="hasPaymentCheck"
                    disabled={isFinancialSectionLocked}
                    checked={hasPayment}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setHasPayment(checked);
                      if (checked) {
                        setIsSection2Open(true);
                      }
                      if (checked && hasExistingFinancialAction) {
                        loadFinancialActionIntoForm(existingFinancialData);
                      } else if (!checked && hasExistingFinancialAction) {
                        setIsEditingFinancialAction(true);
                        setMethodAmountsUsd({
                          naqd: '',
                          bank_otkazma: '',
                          karta_otkazma: '',
                          qr_otkazma: '',
                        });
                        setMethodAmountsUzs({
                          naqd: '',
                          bank_otkazma: '',
                          karta_otkazma: '',
                          qr_otkazma: '',
                        });
                        setHasExtraDirectUsd(false);
                        setExtraDirectUsdAmount('');
                      } else if (!checked && isEditingFinancialAction) {
                        setIsEditingFinancialAction(false);
                      }
                      syncConfirmationWithBlocks(checked, hasProducts, hasReturns);
                    }}
                    className="w-6 h-6 sm:w-4 sm:h-4 text-rose-600 rounded cursor-pointer shrink-0"
                  />
                  {isSection2Open ? (
                    <ChevronUp className="w-5 h-5 sm:w-4 sm:h-4 text-neutral-500" />
                  ) : (
                    <ChevronDown className="w-5 h-5 sm:w-4 sm:h-4 text-neutral-500" />
                  )}
                </div>
              </div>

              {isSection2Open && (
                <div className="space-y-3.5 sm:space-y-3 animate-in fade-in duration-100">
                  {!hasExistingFinancialAction && !hasPayment && !isFinancialSectionLocked && (
                    <div className="p-3.5 rounded-2xl bg-emerald-50/70 border border-emerald-200 flex items-center justify-between flex-wrap gap-2">
                      <span className="text-sm sm:text-xs font-semibold text-emerald-950">
                        Mijozdan to&apos;lov qabul qilingan bo&apos;lsa, kiriting:
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setIsEditingFinancialAction(true);
                          setHasPayment(true);
                          setIsPlannedActionConfirmed(true);
                          syncConfirmationWithBlocks(true, hasProducts, hasReturns);
                        }}
                        className="px-4 py-2.5 sm:px-3 sm:py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-sm sm:text-xs font-bold transition cursor-pointer flex items-center gap-1.5 shadow-2xs min-h-[44px] sm:min-h-0"
                      >
                        <Plus className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                        <span>Moliyaviy amaliyot (to&apos;lov) qo&apos;shish</span>
                      </button>
                    </div>
                  )}

                  {isEditingFinancialAction && isClosed && !isFinancialSectionLocked && (
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => {
                          setIsEditingFinancialAction(false);
                          setHasPayment(false);
                          setMethodAmountsUsd({
                            naqd: '',
                            bank_otkazma: '',
                            karta_otkazma: '',
                            qr_otkazma: '',
                          });
                          setMethodAmountsUzs({
                            naqd: '',
                            bank_otkazma: '',
                            karta_otkazma: '',
                            qr_otkazma: '',
                          });
                          syncConfirmationWithBlocks(false, hasProducts, hasReturns);
                        }}
                        className="px-3 py-1.5 sm:px-2.5 sm:py-1 rounded-xl sm:rounded-lg bg-white hover:bg-neutral-100 text-neutral-700 border border-neutral-300 text-xs sm:text-[11px] font-bold transition cursor-pointer min-h-[40px] sm:min-h-0"
                      >
                        Tahrirlashni bekor qilish ✕
                      </button>
                    </div>
                  )}

                  {hasExistingFinancialAction && (!hasPayment || totalPaymentUsd <= 0) && isEditingFinancialAction && (
                    <div className="p-3 rounded-2xl bg-rose-50 border border-rose-300 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                      <div className="text-xs text-rose-950">
                        <span className="font-bold block">
                          Moliyaviy amaliyot ({formatMoney(existingFinancialData.totalFinancialAmount)}) olib tashlanmoqda!
                        </span>
                        <span className="text-[11px] text-rose-800">
                          Saqlash tugmasi bosilganda ushbu to&apos;lov bazadan o&apos;chiriladi va mijozning qarzdorlik/avans holati to&apos;lovdan oldingi holatiga qaytadi.
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => loadFinancialActionIntoForm(existingFinancialData)}
                        className="px-3 py-1.5 rounded-xl bg-white hover:bg-emerald-50 text-emerald-800 border border-emerald-300 text-xs font-bold transition cursor-pointer shrink-0"
                      >
                        To&apos;lovni qayta tiklash
                      </button>
                    </div>
                  )}

                  {hasExistingFinancialAction && !hasPayment && !isEditingFinancialAction && (
                    <div className="p-3 rounded-2xl bg-emerald-50/80 border border-emerald-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                      <div className="text-xs text-emerald-950">
                        <span className="font-bold block">
                          Ushbu rejada qabul qilingan moliyaviy amaliyot (to&apos;lov) mavjud:
                        </span>
                        <span className="text-[11px] text-emerald-800 font-mono font-bold">
                          +{formatMoney(existingFinancialData.totalFinancialAmount)} (
                          {existingFinancialData.financialAction?.methodLabel || "To'lov"})
                          {existingFinancialData.financialAction?.note
                            ? ` — ${existingFinancialData.financialAction.note}`
                            : ''}
                        </span>
                      </div>
                      {!isFinancialSectionLocked && (
                        <div className="flex items-center gap-2 shrink-0 flex-wrap">
                          <button
                            type="button"
                            onClick={() => loadFinancialActionIntoForm(existingFinancialData)}
                            className="px-3 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold transition cursor-pointer flex items-center gap-1.5 shadow-2xs"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            <span>To&apos;lovni tahrirlash</span>
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {hasPayment && (
                    <div className="p-4 rounded-2xl bg-rose-50/50 border border-rose-200/80 space-y-3.5 animate-in fade-in duration-100">
                      {isEditingFinancialAction && existingFinancialData.financialAction && (
                        <div className="p-2.5 rounded-xl bg-emerald-100/80 border border-emerald-300 text-xs text-emerald-950 flex items-center justify-between flex-wrap gap-2">
                          <div>
                            <span className="font-bold">Tahrirlanayotgan joriy to&apos;lov: </span>
                            <span className="font-mono font-extrabold">
                              {formatMoney(existingFinancialData.totalFinancialAmount)} (
                              {existingFinancialData.financialAction.methodLabel})
                            </span>
                          </div>
                          <span className="text-[11px] font-semibold text-emerald-800">
                            Yangi summani kiriting yoki o&apos;chirib saqlang — mijoz balansi avtomatik qayta hisoblanadi
                          </span>
                        </div>
                      )}
                  {/* To'lov usuli tanlash (Bir nechta tanlash mumkin): Naqd pul, Bank, Karta, QR */}
                  <div className="space-y-2.5">

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {FINANCIAL_PAYMENT_METHODS.map((m) => {
                        const isSelected = selectedPaymentMethods.includes(m.id);
                        return (
                          <button
                            key={m.id}
                            type="button"
                            disabled={isFinancialSectionLocked}
                            onClick={() => handleTogglePaymentMethod(m.id)}
                            className={`px-3 py-2.5 sm:py-2 rounded-xl text-sm sm:text-xs font-bold border transition cursor-pointer flex items-center justify-center gap-2 min-h-[46px] sm:min-h-0 ${
                              isSelected
                                ? 'bg-rose-700 text-white border-rose-700 shadow-xs'
                                : 'bg-white text-neutral-800 border-neutral-300 sm:border-neutral-200 hover:bg-rose-50/50'
                            }`}
                          >
                            <span
                              className={`w-4 h-4 sm:w-3.5 sm:h-3.5 rounded flex items-center justify-center border text-xs sm:text-[10px] ${
                                isSelected
                                  ? 'bg-white text-rose-700 border-white font-black'
                                  : 'border-neutral-300 bg-neutral-50 text-transparent'
                              }`}
                            >
                              ✓
                            </span>
                            <span>{m.label}</span>
                          </button>
                        );
                      })}
                    </div>

                    {/* So'mda (UZS) kurs kiritib dollarga ($) o'tkazish opsiyasi (Tanlanmasa avtomatik dollarda kiritiladi) */}
                    <div
                      className={`p-3.5 sm:p-3 rounded-xl border transition-all ${
                        isPaymentUzsMode
                          ? 'bg-amber-50/90 border-amber-300 shadow-2xs'
                          : 'bg-white border-neutral-300 sm:border-neutral-200'
                      }`}
                    >
                      <div className="flex items-center justify-between flex-wrap gap-2.5">
                        <label
                          htmlFor="isPaymentUzsModeCheck"
                          className="flex items-center gap-3 sm:gap-2.5 cursor-pointer select-none"
                        >
                          <input
                            id="isPaymentUzsModeCheck"
                            type="checkbox"
                            disabled={isFinancialSectionLocked}
                            checked={isPaymentUzsMode}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setIsPaymentUzsMode(checked);
                              if (!checked) {
                                setHasExtraDirectUsd(false);
                                setExtraDirectUsdAmount('');
                              } else if (numExchangeRate > 0) {
                                // Sync UZS from existing USD if UZS was empty
                                setMethodAmountsUzs((prevUzs) => {
                                  const nextUzs = { ...prevUzs };
                                  selectedPaymentMethods.forEach((mId) => {
                                    const usdVal = methodAmountsUsd[mId];
                                    const curUzs = prevUzs[mId];
                                    if (
                                      (curUzs === '' || curUzs === undefined || curUzs === 0) &&
                                      typeof usdVal === 'number' &&
                                      usdVal > 0
                                    ) {
                                      nextUzs[mId] = Math.round(usdVal * numExchangeRate);
                                    }
                                  });
                                  return nextUzs;
                                });
                              }
                            }}
                            className="w-6 h-6 sm:w-4 sm:h-4 text-amber-600 rounded border-neutral-300 cursor-pointer shrink-0"
                          />
                          <div>
                            <span className="text-sm sm:text-xs font-extrabold text-neutral-900 flex items-center gap-1.5">
                              <Calculator className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-amber-700 shrink-0" />
                              <span>To'lov so'mda (UZS) bo'lsa, kursni kiritib dollarga ($) o'tkazish</span>
                            </span>
                            <span className="block text-xs sm:text-[10px] text-neutral-600 mt-0.5">
                              {isPaymentUzsMode
                                ? "So'mda summa va kursni kiriting — tizim avtomatik dollarga ($) o'giradi"
                                : "Tanlanmagan: to'lov avtomatik ravishda to'g'ridan-to'g'ri dollarda ($) kiritiladi"}
                            </span>
                          </div>
                        </label>

                        {isPaymentUzsMode && (
                          <div className="flex items-center gap-2 bg-white border border-amber-300 px-3 py-1.5 sm:px-2.5 sm:py-1 rounded-xl shadow-2xs w-full sm:w-auto justify-between">
                            <span className="text-xs sm:text-[11px] font-extrabold text-amber-900">1$ kursi (so'm):</span>
                            <input
                              type="number"
                              disabled={isFinancialSectionLocked}
                              min="1"
                              step="any"
                              value={splitExchangeRate}
                              onChange={(e) => handleExchangeRateChange(e.target.value)}
                              className="w-28 sm:w-24 px-2.5 py-1 sm:px-2 sm:py-0.5 rounded-lg border border-amber-300 bg-amber-50/40 focus:bg-white font-mono font-bold text-base sm:text-xs text-neutral-900 outline-none focus:border-amber-600 min-h-[40px] sm:min-h-0"
                            />
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Har bir tanlangan to'lov turi uchun alohida kiritish qatorlari */}
                  <div className="space-y-3 sm:space-y-2.5">
                    {selectedPaymentMethods.map((methodId, idx) => {
                      const methodMeta = FINANCIAL_PAYMENT_METHODS.find((m) => m.id === methodId);
                      const uzsVal = methodAmountsUzs[methodId];
                      const usdVal = methodAmountsUsd[methodId];
                      return (
                        <div
                          key={methodId}
                          className="p-3.5 sm:p-3 rounded-xl bg-white border border-rose-200/90 shadow-2xs space-y-2.5 sm:space-y-2"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm sm:text-xs font-extrabold text-rose-900 flex items-center gap-2">
                              <span className="w-6 h-6 sm:w-5 sm:h-5 rounded-md bg-rose-100 text-rose-800 flex items-center justify-center text-xs sm:text-[11px] font-mono">
                                {idx + 1}
                              </span>
                              <span>{methodMeta?.label || "To'lov"}</span>
                            </span>
                            {selectedPaymentMethods.length > 1 && !isFinancialSectionLocked && (
                              <button
                                type="button"
                                onClick={() => handleTogglePaymentMethod(methodId)}
                                className="text-xs sm:text-[11px] font-semibold text-neutral-500 hover:text-rose-600 px-2 py-1 rounded cursor-pointer"
                                title="Ushbu to'lov turini olib tashlash"
                              >
                                Olib tashlash ✕
                              </button>
                            )}
                          </div>

                          {isPaymentUzsMode ? (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-2.5">
                              <div>
                                <label className="block text-xs sm:text-[10px] font-bold text-amber-900 mb-1">
                                  {methodMeta?.label} — So'mda (UZS) kiritish <span className="text-rose-600">*</span>
                                </label>
                                <input
                                  type="number"
                                  disabled={isFinancialSectionLocked}
                                  min="0"
                                  step="any"
                                  placeholder="Masalan: 1280000"
                                  value={uzsVal}
                                  onChange={(e) => handleMethodUzsChange(methodId, e.target.value)}
                                  className="w-full px-3.5 py-2.5 sm:px-3 sm:py-2 rounded-xl border border-amber-300 bg-amber-50/40 focus:bg-white font-mono font-bold text-base sm:text-sm text-neutral-900 outline-none focus:border-amber-600 min-h-[48px] sm:min-h-[38px]"
                                />
                                {typeof uzsVal === 'number' && uzsVal > 0 && (
                                  <div className="text-xs sm:text-[10px] font-mono text-amber-800 mt-1">
                                    {new Intl.NumberFormat('uz-UZ').format(uzsVal)} so'm (kurs: 1$ ={' '}
                                    {new Intl.NumberFormat('uz-UZ').format(numExchangeRate)} so'm)
                                  </div>
                                )}
                              </div>

                              <div>
                                <label className="block text-xs sm:text-[10px] font-bold text-emerald-900 mb-1">
                                  {methodMeta?.label} — Dollarda ($) hisoblangan summa <span className="text-rose-600">*</span>
                                </label>
                                <input
                                  type="number"
                                  disabled={isFinancialSectionLocked}
                                  required={
                                    hasPayment &&
                                    !hasExistingFinancialAction &&
                                    !isEditingFinancialAction &&
                                    idx === 0 &&
                                    totalPaymentUsd <= 0
                                  }
                                  min="0"
                                  step="any"
                                  placeholder="Avtomatik ($)"
                                  value={usdVal}
                                  onChange={(e) => handleMethodUsdChange(methodId, e.target.value)}
                                  className="w-full px-3.5 py-2.5 sm:px-3 sm:py-2 rounded-xl border border-emerald-300 bg-emerald-50/30 focus:bg-white font-mono font-bold text-base sm:text-sm text-neutral-900 outline-none focus:border-emerald-600 min-h-[48px] sm:min-h-[38px]"
                                />
                                {typeof usdVal === 'number' && usdVal > 0 && (
                                  <div className="text-xs sm:text-[10px] font-mono text-emerald-800 mt-1">
                                    Hisobda (USD): {formatMoney(usdVal)}
                                  </div>
                                )}
                              </div>
                            </div>
                          ) : (
                            <div>
                              <label className="block text-xs sm:text-[10px] font-bold text-emerald-900 mb-1">
                                {methodMeta?.label} — Dollarda (USD $) summa <span className="text-rose-600">*</span>
                              </label>
                              <input
                                type="number"
                                disabled={isFinancialSectionLocked}
                                required={
                                  hasPayment &&
                                  !hasExistingFinancialAction &&
                                  !isEditingFinancialAction &&
                                  idx === 0 &&
                                  totalPaymentUsd <= 0
                                }
                                min="0"
                                step="any"
                                placeholder="Masalan: 100"
                                value={usdVal}
                                onChange={(e) => handleMethodUsdChange(methodId, e.target.value)}
                                className="w-full px-3.5 py-2.5 sm:px-3 sm:py-2 rounded-xl border border-emerald-300 bg-emerald-50/30 focus:bg-white font-mono font-bold text-base sm:text-sm text-neutral-900 outline-none focus:border-emerald-600 min-h-[48px] sm:min-h-[38px]"
                              />
                              {typeof usdVal === 'number' && usdVal > 0 && (
                                <div className="text-xs sm:text-[10px] font-mono text-emerald-800 mt-1">
                                  Hisobda (USD): {formatMoney(usdVal)}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* So'mda (UZS) konvertatsiya yoqilganda pastda Dollarni ($) o'zini ham qo'shimcha kiritish imkoniyati */}
                  {isPaymentUzsMode && (
                    <div className="space-y-2.5">
                      <button
                        type="button"
                        disabled={isFinancialSectionLocked}
                        onClick={() => {
                          setHasExtraDirectUsd((prev) => {
                            const next = !prev;
                            if (!next) setExtraDirectUsdAmount('');
                            return next;
                          });
                        }}
                        className={`w-full px-3.5 py-2.5 rounded-xl border text-xs font-extrabold transition cursor-pointer flex items-center justify-between gap-2 ${
                          hasExtraDirectUsd
                            ? 'bg-emerald-700 text-white border-emerald-700 shadow-xs'
                            : 'bg-white hover:bg-emerald-50 text-emerald-900 border-emerald-300 shadow-2xs'
                        }`}
                      >
                        <span className="flex items-center gap-2">
                          <DollarSign className="w-4 h-4 shrink-0" />
                          <span>So&apos;mdan tashqari dollarni ($) o&apos;zini ham qo&apos;shimcha kiritish</span>
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                            hasExtraDirectUsd
                              ? 'bg-white/20 text-white'
                              : 'bg-emerald-100 text-emerald-800'
                          }`}
                        >
                          {hasExtraDirectUsd ? 'Faol ✓' : "+ Dollar ($) qo'shish"}
                        </span>
                      </button>

                      {hasExtraDirectUsd && (
                        <div className="p-3.5 rounded-xl bg-emerald-50/70 border border-emerald-300 space-y-2.5 animate-in fade-in duration-100">
                          <div className="flex items-center justify-between flex-wrap gap-2">
                            <span className="text-xs font-extrabold text-emerald-950 flex items-center gap-1.5">
                              <DollarSign className="w-3.5 h-3.5 text-emerald-700" />
                              <span>So&apos;mga qo&apos;shimcha to&apos;g&apos;ridan-to&apos;g&apos;ri Dollar ($) kiritish</span>
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                setHasExtraDirectUsd(false);
                                setExtraDirectUsdAmount('');
                              }}
                              className="text-[11px] font-semibold text-neutral-500 hover:text-rose-600 cursor-pointer"
                            >
                              Yopish ✕
                            </button>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            <div>
                              <label className="block text-[10px] font-bold text-emerald-900 mb-1">
                                Qo&apos;shimcha Dollar (USD $) summasi
                              </label>
                              <input
                                type="number"
                                disabled={isFinancialSectionLocked}
                                min="0"
                                step="any"
                                placeholder="Masalan: 50"
                                value={extraDirectUsdAmount}
                                onChange={(e) =>
                                  setExtraDirectUsdAmount(
                                    e.target.value === ''
                                      ? ''
                                      : sanitizeNonNegativeNumber(e.target.value, 0, {
                                          max: 1_000_000_000,
                                          decimals: 2,
                                        })
                                  )
                                }
                                className="w-full px-3 py-2 rounded-xl border border-emerald-300 bg-white font-mono font-bold text-xs sm:text-sm text-neutral-900 outline-none focus:border-emerald-600"
                              />
                            </div>

                            <div>
                              <label className="block text-[10px] font-bold text-emerald-900 mb-1">
                                Qo&apos;shimcha Dollar ($) to&apos;lov turi
                              </label>
                              <select
                                disabled={isFinancialSectionLocked}
                                value={extraDirectUsdMethod}
                                onChange={(e) =>
                                  setExtraDirectUsdMethod(e.target.value as FinancialMethodType)
                                }
                                className="w-full px-3 py-2 rounded-xl border border-emerald-300 bg-white font-bold text-xs sm:text-sm text-neutral-900 outline-none focus:border-emerald-600 h-[38px]"
                              >
                                {FINANCIAL_PAYMENT_METHODS.map((m) => (
                                  <option key={m.id} value={m.id}>
                                    {m.label} (Dollar $)
                                  </option>
                                ))}
                              </select>
                            </div>
                          </div>

                          {numExtraDirectUsd > 0 && (
                            <div className="text-[11px] font-mono font-bold text-emerald-900 bg-white px-2.5 py-1.5 rounded-lg border border-emerald-200 flex items-center justify-between flex-wrap gap-2">
                              <span>
                                So&apos;mdan: {formatMoney(Math.max(0, Math.round((totalPaymentUsd - numExtraDirectUsd) * 100) / 100))} + Dollar o&apos;zi: {formatMoney(numExtraDirectUsd)}
                              </span>
                              <span className="text-emerald-800 font-black">
                                Jami: {formatMoney(totalPaymentUsd)}
                              </span>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Umumiy jami to'lov (Barcha tanlangan to'lov turlari yig'indisi) */}
                  {activePaymentSplits.length > 0 && (
                    <div className="p-3 rounded-xl bg-emerald-50/90 border border-emerald-300 space-y-1.5">
                      <div className="text-[11px] font-bold text-emerald-950 flex flex-wrap items-center gap-x-2 gap-y-1">
                        {activePaymentSplits.map((sp, i) => (
                          <React.Fragment key={`${sp.method}_${i}`}>
                            {i > 0 && <span className="text-emerald-700 font-black">+</span>}
                            <span className="bg-white px-2 py-0.5 rounded-lg border border-emerald-200 font-mono text-[11px]">
                              <strong>{sp.methodLabel}:</strong>{' '}
                              {sp.amountUzs && sp.amountUzs > 0
                                ? `${new Intl.NumberFormat('uz-UZ').format(sp.amountUzs)} so'm (${formatMoney(sp.amount)})`
                                : formatMoney(sp.amount)}
                            </span>
                          </React.Fragment>
                        ))}
                      </div>
                      <div className="pt-1 border-t border-emerald-200/80 flex items-center justify-between flex-wrap gap-2">
                        <span className="text-xs font-extrabold text-emerald-900 uppercase">
                          Umumiy jami to'lov:
                        </span>
                        <div className="text-right font-mono">
                          {isPaymentUzsMode && totalPaymentUzs > 0 && (
                            <span className="text-xs sm:text-sm font-black text-amber-900 mr-2">
                              {new Intl.NumberFormat('uz-UZ').format(totalPaymentUzs)} so'm
                            </span>
                          )}
                          <span className="text-xs sm:text-sm font-black text-emerald-800 bg-white px-2.5 py-0.5 rounded-lg border border-emerald-300">
                            {formatMoney(totalPaymentUsd)}
                          </span>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* To'lov bo'yicha izoh */}
                  <div>
                    <label className="block text-xs sm:text-[11px] font-semibold text-neutral-700 mb-1">
                      To'lov bo'yicha qo'shimcha izoh
                    </label>
                    <input
                      type="text"
                      disabled={isFinancialSectionLocked}
                      placeholder="Chek raqami yoki qo'shimcha eslatma"
                      value={paymentNote}
                      onChange={(e) => setPaymentNote(e.target.value)}
                      className="w-full px-3.5 py-2.5 sm:px-3 sm:py-2 rounded-xl border border-neutral-300 sm:border-neutral-200 bg-white text-base sm:text-xs text-neutral-900 outline-none focus:border-rose-500 min-h-[46px] sm:min-h-0"
                    />
                  </div>
                </div>
                  )}
                </div>
              )}
            </div>

            {/* ========================================================= */}
            {/* SECTION 3: YANGI MAHSULOT TOPSHIRILDIMI? (CHEGIRMA + KONVERTATSIYA) */}
            {/* ========================================================= */}
            <div className="space-y-3.5 sm:space-y-3 pt-4 sm:pt-3 border-t border-rose-200 sm:border-rose-100">
              <div
                role="button"
                tabIndex={0}
                onClick={() => setIsSection3Open((prev) => !prev)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setIsSection3Open((prev) => !prev);
                  }
                }}
                className="flex items-center justify-between flex-wrap gap-2 cursor-pointer select-none py-1 rounded-xl hover:bg-rose-50/40 transition"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Package className="w-5 h-5 sm:w-4 sm:h-4 text-rose-700 shrink-0" />
                  <span className="text-sm sm:text-xs font-extrabold text-neutral-900 uppercase tracking-wide">
                    {isEditingSoldProducts
                      ? "3. Sotilgan mahsulotlar va to'lov turini tahrirlash"
                      : '3. Yangi mahsulot topshirildimi?'}
                  </span>
                </div>
                <div className="flex items-center gap-2 flex-wrap shrink-0">
                  {hasProducts && products.some((p) => p.name.trim()) ? (
                    <span className="px-2 py-0.5 rounded-md bg-indigo-100 text-indigo-800 border border-indigo-200 text-xs sm:text-[10px] font-bold font-mono">
                      {products.filter((p) => p.name.trim()).length} ta tovar
                    </span>
                  ) : hasExistingSoldProducts ? (
                    <span className="px-2 py-0.5 rounded-md bg-indigo-100 text-indigo-800 border border-indigo-200 text-xs sm:text-[10px] font-bold font-mono">
                      {existingSoldData.productsDelivered.length} ta tovar
                    </span>
                  ) : null}
                  {hasExistingSoldProducts && !isEditingSoldProducts && !isProductSectionLocked && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setIsSection3Open(true);
                        loadSoldProductsIntoForm(existingSoldData);
                      }}
                      className="px-3.5 py-2 sm:px-3 sm:py-1 rounded-xl bg-indigo-700 hover:bg-indigo-800 text-white text-xs sm:text-[11px] font-bold transition cursor-pointer flex items-center gap-1.5 shadow-2xs min-h-[40px] sm:min-h-0"
                    >
                      <Edit3 className="w-3.5 h-3.5 sm:w-3 sm:h-3" />
                      <span>Tahrirlash</span>
                    </button>
                  )}
                  {hasExistingSoldProducts && !isProductSectionLocked && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setIsSection3Open(true);
                        setConfirmDeleteAction({
                          title: "Rostanmi? Mahsulotlarni olib tashlash",
                          description: `Sotilgan ${existingSoldData.productsDelivered.length} turdagi mahsulotni olib tashlamoqchimisiz?`,
                          confirmLabel: "Ha, olib tashlash",
                          onConfirm: () => {
                            setIsEditingSoldProducts(true);
                            setHasProducts(false);
                            setProducts([createEmptyProductRow()]);
                            syncConfirmationWithBlocks(hasPayment, false, hasReturns);
                          },
                        });
                      }}
                      className="px-3 py-1.5 sm:px-2.5 sm:py-1 rounded-xl sm:rounded-lg bg-rose-100 hover:bg-rose-200 text-rose-800 border border-rose-300 text-xs sm:text-[11px] font-bold transition cursor-pointer flex items-center gap-1 min-h-[40px] sm:min-h-0"
                      title="Sotilgan mahsulotlarni butunlay olib tashlash, omborga qaytarish va mijoz balansini oldingi holatiga qaytarish"
                    >
                      <Trash2 className="w-3.5 h-3.5 sm:w-3 sm:h-3" />
                      <span>Olib tashlash</span>
                    </button>
                  )}
                  <input
                    type="checkbox"
                    id="hasProductsCheck"
                    disabled={isProductSectionLocked}
                    checked={hasProducts}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setHasProducts(checked);
                      if (checked) {
                        setIsSection3Open(true);
                      }
                      if (checked && hasExistingSoldProducts) {
                        loadSoldProductsIntoForm(existingSoldData);
                      } else if (checked && isClosed) {
                        setIsEditingSoldProducts(true);
                        setIsPlannedActionConfirmed(true);
                      } else if (!checked && hasExistingSoldProducts) {
                        setIsEditingSoldProducts(true);
                        setProducts([createEmptyProductRow()]);
                      } else if (!checked && isEditingSoldProducts) {
                        setIsEditingSoldProducts(false);
                      }
                      syncConfirmationWithBlocks(hasPayment, checked, hasReturns);
                    }}
                    className="w-6 h-6 sm:w-4 sm:h-4 text-rose-600 rounded cursor-pointer shrink-0"
                  />
                  {isSection3Open ? (
                    <ChevronUp className="w-5 h-5 sm:w-4 sm:h-4 text-neutral-500" />
                  ) : (
                    <ChevronDown className="w-5 h-5 sm:w-4 sm:h-4 text-neutral-500" />
                  )}
                </div>
              </div>

              {isSection3Open && (
                <div className="space-y-3.5 sm:space-y-3 animate-in fade-in duration-100">
                  {!hasProducts && !hasExistingSoldProducts && !isEditingSoldProducts && !isProductSectionLocked && (
                    <div className="p-3.5 rounded-2xl bg-indigo-50/60 border border-indigo-200 flex items-center justify-between flex-wrap gap-2">
                      <span className="text-sm sm:text-xs font-semibold text-indigo-950">
                        Mijozga yangi mahsulot topshirilgan bo&apos;lsa, kiriting:
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          if (isClosed) {
                            setIsEditingSoldProducts(true);
                          }
                          setHasProducts(true);
                          setIsPlannedActionConfirmed(true);
                          syncConfirmationWithBlocks(hasPayment, true, hasReturns);
                        }}
                        className="px-4 py-2.5 sm:px-3 sm:py-1.5 rounded-xl bg-indigo-700 hover:bg-indigo-800 text-white text-sm sm:text-xs font-bold transition cursor-pointer flex items-center gap-1.5 shadow-2xs min-h-[44px] sm:min-h-0"
                      >
                        <Plus className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                        <span>Mahsulot qo&apos;shishni boshlash</span>
                      </button>
                    </div>
                  )}

                  {isEditingSoldProducts && isClosed && !isProductSectionLocked && (
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => {
                          setIsEditingSoldProducts(false);
                          setHasProducts(false);
                          setProducts([createEmptyProductRow()]);
                          syncConfirmationWithBlocks(hasPayment, false, hasReturns);
                        }}
                        className="px-3 py-1.5 sm:px-2.5 sm:py-1 rounded-xl sm:rounded-lg bg-white hover:bg-neutral-100 text-neutral-700 border border-neutral-300 text-xs sm:text-[11px] font-bold transition cursor-pointer min-h-[40px] sm:min-h-0"
                      >
                        Tahrirlashni bekor qilish ✕
                      </button>
                    </div>
                  )}

                  {hasExistingSoldProducts &&
                    (!hasProducts || products.every((p) => !p.name.trim())) &&
                    isEditingSoldProducts && (
                      <div className="p-3 rounded-2xl bg-rose-50 border border-rose-300 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                        <div className="text-xs text-rose-950">
                          <span className="font-bold block">
                            Sotilgan mahsulotlar ({existingSoldData.productsDelivered.length} turdagi tovar) olib tashlanmoqda!
                          </span>
                          <span className="text-[11px] text-rose-800">
                            Saqlash tugmasi bosilganda ushbu mahsulotlar ombor zaxirasiga qaytariladi va mijozning moliyaviy balansi mahsulot sotilishidan oldingi holatiga qaytadi.
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => loadSoldProductsIntoForm(existingSoldData)}
                          className="px-3 py-1.5 rounded-xl bg-white hover:bg-indigo-50 text-indigo-800 border border-indigo-300 text-xs font-bold transition cursor-pointer shrink-0"
                        >
                          Mahsulotlarni qayta tiklash
                        </button>
                      </div>
                    )}

                  {hasExistingSoldProducts && !hasProducts && !isEditingSoldProducts && (
                    <div className="p-2.5 sm:p-3 rounded-2xl bg-indigo-50/80 border border-indigo-200 flex flex-col gap-2">
                      <div className="text-xs text-indigo-950 space-y-1.5">
                        <span className="font-bold block">
                          Ushbu rejada oldin topshirilgan mahsulotlar ({existingSoldData.productsDelivered.length} turdagi):
                        </span>
                        <div className="space-y-1">
                          {existingSoldData.productsDelivered.map((p, idx) => (
                            <div
                              key={p.id || idx}
                              className="px-2 py-1 rounded-lg bg-white/90 border border-indigo-100 text-[11px] text-indigo-950 leading-snug whitespace-normal break-words flex items-start justify-between gap-2"
                            >
                              <span className="font-semibold flex-1 min-w-0 break-words">
                                {p.name}
                              </span>
                              <span className="font-mono font-bold text-indigo-800 shrink-0 whitespace-nowrap">
                                {p.quantity} {p.unit}
                                {p.totalPrice > 0 ? ` · ${formatMoney(p.totalPrice)}` : ''}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                      {!isProductSectionLocked && (
                        <div className="flex items-center gap-2 shrink-0 flex-wrap">
                          <button
                            type="button"
                            onClick={() => loadSoldProductsIntoForm(existingSoldData)}
                            className="px-3 py-1.5 rounded-xl bg-indigo-700 hover:bg-indigo-800 text-white text-xs font-bold transition cursor-pointer flex items-center gap-1.5 shadow-2xs"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            <span>Berilgan mahsulotlarni tahrirlash</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              loadSoldProductsIntoForm(existingSoldData);
                              setProducts((prev) => [createEmptyProductRow(), ...prev]);
                            }}
                            className="px-3 py-1.5 rounded-xl bg-white hover:bg-rose-50 text-rose-800 border border-rose-200 text-xs font-bold transition cursor-pointer flex items-center gap-1"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>Qo&apos;shimcha yangi mahsulot qo&apos;shish</span>
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {hasProducts && (
                    <div className="p-2.5 sm:p-4 rounded-2xl bg-neutral-50 border border-neutral-200 space-y-3 animate-in fade-in duration-100">
                      <div className="flex items-center justify-between flex-wrap gap-2">
                        <div>
                          <span className="text-xs font-bold text-neutral-800 block">
                            {isEditingSoldProducts
                              ? "Sotilgan mahsulotlarni va to'lov turini o'zgartirish (USD)"
                              : 'Topshiriladigan mahsulotlar (USD)'}
                          </span>
                          <span className="text-[10px] text-neutral-500">
                            {isEditingSoldProducts
                              ? "Mahsulot miqdori, narxi, chegirmasi yoki to'lov turini o'zgartirib saqlang — ombor va mijoz balansi avtomatik qayta hisoblanadi"
                              : "Aktual narxga foiz (%) yoki summa (USD) chegirma qo'llash mumkin"}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 flex-wrap">
                          {!isClosed && hasExistingSoldProducts && !isEditingSoldProducts && (
                            <button
                              type="button"
                              onClick={() => loadSoldProductsIntoForm(existingSoldData)}
                              className="flex items-center gap-1 text-xs font-bold text-indigo-800 bg-indigo-50 px-2.5 py-1.5 rounded-lg border border-indigo-200 hover:bg-indigo-100 cursor-pointer shadow-2xs"
                            >
                              <Edit3 className="w-3.5 h-3.5 text-indigo-700" />
                              <span>Oldin berilgan mahsulotlarni tahrirlash</span>
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={isProductSectionLocked}
                            onClick={handleAddProductRow}
                            className="flex items-center gap-1.5 text-sm sm:text-xs font-bold text-rose-700 bg-white px-3.5 py-2 sm:px-3 sm:py-1.5 rounded-xl sm:rounded-lg border border-rose-200 hover:bg-rose-50 cursor-pointer shadow-2xs min-h-[42px] sm:min-h-0"
                          >
                            <Plus className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                            <span>Mahsulot qo'shish</span>
                          </button>
                        </div>
                      </div>

                  {actualWarehouseProducts.length === 0 ? (
                    <div className="p-3 bg-amber-50 rounded-xl border border-amber-200 text-xs text-amber-900 flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 text-amber-700 shrink-0" />
                      <span>
                        Omborda hozircha hech qanday mahsulot mavjud emas. Mahsulot topshirish uchun avval omborga tovar kiritilishi lozim.
                      </span>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {products.map((p, idx) => {
                        const selectedWh = actualWarehouseProducts.find(
                          (w) => w.id === p.warehouseId
                        );
                        const baseRowTotal =
                          (p.quantity || 0) * (p.originalUnitPrice ?? p.unitPrice ?? 0);
                        const rowAvailMap: Record<string, number> = {};
                        actualWarehouseProducts.forEach((w) => {
                          rowAvailMap[w.id] = getRowAvailablePieces(idx, w.id);
                        });
                        const rowAvailPieces = selectedWh ? rowAvailMap[selectedWh.id] ?? 0 : 0;
                        const maxQtyInUnit = selectedWh
                          ? getMaxQtyInUnit(selectedWh, rowAvailPieces, p.unit)
                          : 1_000_000;
                        const reqRowPieces = selectedWh
                          ? convertQuantityToPieces(selectedWh, Number(p.quantity) || 0, p.unit)
                          : 0;
                        const isOverStock = Boolean(selectedWh && reqRowPieces > rowAvailPieces + 0.01);
                        const rowNotice = rowStockNotices[idx];

                        return (
                          <div
                            key={p.id || idx}
                            className="p-2.5 sm:p-3.5 bg-white rounded-xl border border-neutral-200 space-y-2.5 shadow-2xs transition hover:border-rose-200"
                          >
                            <div className="flex items-center justify-between">
                              <span className="text-xs font-bold text-neutral-700 flex items-center gap-1.5">
                                <span>Mahsulot #{products.length - idx}</span>
                                {idx === 0 && products.length > 1 && (
                                  <span className="text-[10px] font-bold bg-rose-100 text-rose-800 px-1.5 py-0.5 rounded-md">
                                    Yangi qo'shilgan
                                  </span>
                                )}
                              </span>
                              {(products.length > 1 || p.name.trim() !== '' || hasExistingSoldProducts) && (
                                <button
                                  type="button"
                                  disabled={isProductSectionLocked}
                                  onClick={() =>
                                    setConfirmDeleteAction({
                                      title: "Rostanmi? Mahsulot qatorini o'chirish",
                                      description: `${p.name ? `"${p.name}"` : `Mahsulot #${products.length - idx}`} qatorini o'chirmoqchimisiz?`,
                                      confirmLabel: "Ha, o'chirish",
                                      onConfirm: () => handleRemoveProductRow(idx),
                                    })
                                  }
                                  className="p-1 text-neutral-400 hover:text-rose-600 cursor-pointer transition-colors"
                                  title="Qatorni o'chirish"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              )}
                            </div>

                            {/* Ombordagi mahsulotni tanlash (3 ta so'z orqali qidirish) */}
                            <div>
                              <label className="block text-[11px] font-semibold text-neutral-700 mb-1">
                                Ombordagi mahsulot <span className="text-rose-600">*</span>
                              </label>
                              <WarehouseProductSearchSelect
                                products={actualWarehouseProducts}
                                selectedId={p.warehouseId || ''}
                                disabled={isProductSectionLocked}
                                disallowOutOfStock={true}
                                availablePiecesMap={rowAvailMap}
                                onSelect={(whId) => handleSelectWarehouseProduct(idx, whId)}
                              />
                              {selectedWh && (
                                <div className="mt-1.5 p-2 rounded-lg bg-indigo-50/70 border border-indigo-200/80 flex flex-wrap items-center justify-between gap-2 text-[11px] font-medium">
                                  <span className="text-neutral-700">
                                    Mavjud zaxira:{' '}
                                    <strong className={rowAvailPieces <= 0 ? 'text-rose-700' : 'text-neutral-900'}>
                                      {rowAvailPieces} {selectedWh.pieceUnitName || 'dona'}
                                    </strong>
                                    {selectedWh.packageUnitName
                                      ? ` (${Math.floor(rowAvailPieces / (selectedWh.piecesPerPackage || 1))} ${selectedWh.packageUnitName})`
                                      : ''}
                                  </span>
                                  <span className="text-indigo-900 font-bold font-mono flex items-center gap-1.5">
                                    <span>Eng kam sotilish narxi:</span>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const rKey = p.id || String(idx);
                                        setRevealedRowMinPrices((prev) => ({
                                          ...prev,
                                          [rKey]: !prev[rKey],
                                        }));
                                      }}
                                      title="Ko'rish uchun ustiga bosing"
                                      className={`px-2 py-0.5 rounded-md bg-white border border-indigo-200 text-indigo-950 font-extrabold transition cursor-pointer ${
                                        revealedRowMinPrices[p.id || String(idx)]
                                          ? 'blur-none'
                                          : 'blur-xs select-none'
                                      }`}
                                    >
                                      {getWarehouseSellingPriceForUnit(selectedWh, p.unit)} USD (1 {p.unit})
                                    </button>
                                  </span>
                                </div>
                              )}
                              {(rowNotice || isOverStock || (selectedWh && rowAvailPieces <= 0)) && (
                                <div className="mt-1.5 px-2.5 py-1.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-[11px] font-semibold flex items-center gap-1.5">
                                  <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                                  <span>
                                    {rowNotice ||
                                      (isOverStock
                                        ? `So'ralgan miqdor mavjud qoldiqdan oshib ketdi! Ko'pi bilan ${maxQtyInUnit} ${p.unit} (${rowAvailPieces} ${selectedWh?.pieceUnitName || 'dona'}) sotish mumkin.`
                                        : `Ushbu mahsulotdan omborda mavjud qoldiq qolmagan (0 ${selectedWh?.pieceUnitName || 'dona'}).`)}
                                  </span>
                                </div>
                              )}
                            </div>

                            {/* O'lchov birligi, Miqdori, Aktual narxi (USD), Aktual summa */}
                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-2.5">
                              <div>
                                <label className="block text-xs sm:text-[10px] font-semibold text-neutral-700 sm:text-neutral-600 mb-1">
                                  O'lchov birligi
                                </label>
                                {selectedWh ? (
                                  <select
                                    value={p.unit}
                                    disabled={isProductSectionLocked}
                                    onChange={(e) => handleUnitChange(idx, e.target.value)}
                                    className="w-full px-3 py-2 sm:px-2.5 sm:py-1.5 rounded-xl sm:rounded-lg border border-neutral-300 sm:border-neutral-200 bg-white text-base sm:text-xs font-medium text-neutral-900 outline-none h-[46px] sm:h-[36px]"
                                  >
                                    {selectedWh.packageUnitName && (
                                      <option value={selectedWh.packageUnitName}>
                                        {selectedWh.packageUnitName} ({selectedWh.piecesPerPackage} dona)
                                      </option>
                                    )}
                                    <option value={selectedWh.pieceUnitName}>
                                      {selectedWh.pieceUnitName}
                                    </option>
                                    {selectedWh.baseUnit &&
                                      selectedWh.baseUnit !== selectedWh.packageUnitName &&
                                      selectedWh.baseUnit !== selectedWh.pieceUnitName && (
                                        <option value={selectedWh.baseUnit}>
                                          {selectedWh.baseUnit}
                                        </option>
                                      )}
                                  </select>
                                ) : (
                                  <input
                                    type="text"
                                    disabled
                                    placeholder="dona"
                                    value={p.unit}
                                    className="w-full px-3 py-2 sm:px-2.5 sm:py-1.5 rounded-xl sm:rounded-lg border border-neutral-200 bg-neutral-100 text-base sm:text-xs text-neutral-600 h-[46px] sm:h-[36px]"
                                  />
                                )}
                              </div>

                              <div>
                                <label className="block text-xs sm:text-[10px] font-semibold text-neutral-700 sm:text-neutral-600 mb-1">
                                  Miqdori {selectedWh ? `(maks: ${maxQtyInUnit})` : ''}
                                </label>
                                <input
                                  type="number"
                                  disabled={isProductSectionLocked}
                                  min="0.01"
                                  max={selectedWh ? maxQtyInUnit : undefined}
                                  step="any"
                                  placeholder="1"
                                  value={p.quantity || ''}
                                  onChange={(e) =>
                                    handleProductQuantityChange(
                                      idx,
                                      sanitizeNonNegativeNumber(e.target.value, 0, {
                                        max: 1_000_000,
                                        decimals: 3,
                                      })
                                    )
                                  }
                                  className={`w-full px-3 py-2 sm:px-2.5 sm:py-1.5 rounded-xl sm:rounded-lg border bg-white text-base sm:text-xs font-mono font-bold text-neutral-900 outline-none h-[46px] sm:h-[36px] ${
                                    isOverStock
                                      ? 'border-rose-500 focus:border-rose-600 bg-rose-50/40'
                                      : 'border-neutral-300 sm:border-neutral-200 focus:border-rose-500'
                                  }`}
                                />
                              </div>

                              <div>
                                <label className="block text-xs sm:text-[10px] font-semibold text-neutral-700 sm:text-neutral-600 mb-1">
                                  Aktual narx (USD)
                                </label>
                                <input
                                  type="number"
                                  disabled={isProductSectionLocked}
                                  min="0"
                                  step="any"
                                  placeholder="0"
                                  value={p.unitPrice || ''}
                                  onChange={(e) =>
                                    handleProductPriceChange(
                                      idx,
                                      sanitizeNonNegativeNumber(e.target.value, 0, {
                                        max: 1_000_000_000,
                                        decimals: 2,
                                      })
                                    )
                                  }
                                  className="w-full px-3 py-2 sm:px-2.5 sm:py-1.5 rounded-xl sm:rounded-lg border border-neutral-300 sm:border-neutral-200 bg-white text-base sm:text-xs font-mono text-neutral-900 outline-none focus:border-rose-500 h-[46px] sm:h-[36px]"
                                />
                              </div>

                              <div>
                                <label className="block text-xs sm:text-[10px] font-semibold text-neutral-700 sm:text-neutral-600 mb-1">
                                  Aktual jami (USD)
                                </label>
                                <div className="px-3 py-2 sm:px-2.5 sm:py-1.5 bg-neutral-100 rounded-xl sm:rounded-lg text-base sm:text-xs font-mono font-bold text-neutral-800 flex items-center h-[46px] sm:h-[36px] truncate">
                                  {formatMoney(baseRowTotal)}
                                </div>
                              </div>
                            </div>

                            {/* Bidirectional Discount row: Foiz (%) <-> Summa (USD) -> Oxirgi summa */}
                            <div className="p-3 sm:p-2.5 rounded-xl bg-rose-50/40 border border-rose-100 grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-2.5">
                              <div>
                                <label className="block text-xs sm:text-[10px] font-bold text-rose-800 mb-1 flex items-center gap-1">
                                  <Percent className="w-3.5 h-3.5 sm:w-3 sm:h-3 text-rose-600" />
                                  <span>Foiz chegirma (%)</span>
                                </label>
                                <input
                                  type="number"
                                  disabled={isProductSectionLocked}
                                  min="0"
                                  max="100"
                                  step="any"
                                  placeholder="0%"
                                  value={p.discountPercent ? p.discountPercent : ''}
                                  onChange={(e) => handleRowDiscountPercentChange(idx, e.target.value)}
                                  className="w-full px-3 py-2 sm:px-2.5 sm:py-1.5 bg-white rounded-xl sm:rounded-lg border border-neutral-300 sm:border-neutral-200 focus:border-rose-500 text-base sm:text-xs font-mono font-bold text-neutral-900 outline-none min-h-[46px] sm:min-h-0"
                                />
                              </div>

                              <div>
                                <label className="block text-xs sm:text-[10px] font-bold text-rose-800 mb-1 flex items-center gap-1">
                                  <DollarSign className="w-3.5 h-3.5 sm:w-3 sm:h-3 text-rose-600" />
                                  <span>Summa chegirma (USD)</span>
                                </label>
                                <input
                                  type="number"
                                  disabled={isProductSectionLocked}
                                  min="0"
                                  step="any"
                                  placeholder="0 USD"
                                  value={p.discountAmount ? p.discountAmount : ''}
                                  onChange={(e) => handleRowDiscountAmountChange(idx, e.target.value)}
                                  className="w-full px-3 py-2 sm:px-2.5 sm:py-1.5 bg-white rounded-xl sm:rounded-lg border border-neutral-300 sm:border-neutral-200 focus:border-rose-500 text-base sm:text-xs font-mono font-bold text-neutral-900 outline-none min-h-[46px] sm:min-h-0"
                                />
                              </div>

                              <div>
                                <label className="block text-xs sm:text-[10px] font-bold text-emerald-800 mb-1">
                                  Oxirgi summa (USD)
                                </label>
                                <div className="px-3 py-2 sm:px-2.5 sm:py-1.5 bg-emerald-50 border border-emerald-200 rounded-xl sm:rounded-lg text-base sm:text-xs font-mono font-extrabold text-emerald-900 flex items-center h-[46px] sm:h-[32px]">
                                  {formatMoney(p.totalPrice)}
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* 3-BLOK OXIRIDA: UMUMIY SUMMAGA CHEGIRMA, OXIRGI SUMMA, QISMAN TO'LOV / NASIYA VA KO'P USULLI TO'LOV */}
                  {(totalDeliveredSum > 0 || rawBaseDeliveredSum > 0) && (
                    <div className="p-4 rounded-2xl bg-white border border-rose-200 shadow-xs space-y-4">
                      {/* 1. UMUMIY SUMMAGA FOIZLI (%) VA RAQAMLI (USD) CHEGIRMA BLOKI */}
                      <div className="p-3.5 sm:p-3 rounded-xl bg-rose-50/50 border border-rose-200/80 space-y-3 sm:space-y-2.5">
                        <div className="flex items-center justify-between flex-wrap gap-2">
                          <span className="text-sm sm:text-xs font-extrabold text-rose-950 flex items-center gap-1.5">
                            <Percent className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-rose-700" />
                            <span>Umumiy summaga qo'shimcha chegirma (Foiz % yoki Raqamli USD)</span>
                          </span>
                          <span className="text-xs sm:text-[11px] font-mono font-bold text-neutral-700">
                            Qatorlar jami: {formatMoney(rowDiscountedDeliveredSum)}
                          </span>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-2.5">
                          <div>
                            <label className="block text-xs sm:text-[10px] font-bold text-rose-800 mb-1 flex items-center gap-1">
                              <Percent className="w-3.5 h-3.5 sm:w-3 sm:h-3 text-rose-600" />
                              <span>Umumiy foiz chegirma (%)</span>
                            </label>
                            <input
                              type="number"
                              disabled={isProductSectionLocked}
                              min="0"
                              max="100"
                              step="any"
                              placeholder="0%"
                              value={orderDiscountPercent}
                              onChange={(e) => handleOrderDiscountPercentChange(e.target.value)}
                              className="w-full px-3 py-2 sm:px-2.5 sm:py-1.5 bg-white rounded-xl sm:rounded-lg border border-rose-300 sm:border-rose-200 focus:border-rose-500 text-base sm:text-xs font-mono font-bold text-neutral-900 outline-none min-h-[46px] sm:min-h-0"
                            />
                          </div>

                          <div>
                            <label className="block text-xs sm:text-[10px] font-bold text-rose-800 mb-1 flex items-center gap-1">
                              <DollarSign className="w-3.5 h-3.5 sm:w-3 sm:h-3 text-rose-600" />
                              <span>Umumiy raqamli chegirma (USD)</span>
                            </label>
                            <input
                              type="number"
                              disabled={isProductSectionLocked}
                              min="0"
                              max={rowDiscountedDeliveredSum}
                              step="any"
                              placeholder="0 USD"
                              value={orderDiscountAmount}
                              onChange={(e) => handleOrderDiscountAmountChange(e.target.value)}
                              className="w-full px-3 py-2 sm:px-2.5 sm:py-1.5 bg-white rounded-xl sm:rounded-lg border border-rose-300 sm:border-rose-200 focus:border-rose-500 text-base sm:text-xs font-mono font-bold text-neutral-900 outline-none min-h-[46px] sm:min-h-0"
                            />
                          </div>

                          <div>
                            <label className="block text-xs sm:text-[10px] font-bold text-emerald-900 mb-1">
                              Chegirmadan keyingi umumiy summa
                            </label>
                            <div className="px-3 py-2 sm:px-2.5 sm:py-1.5 bg-emerald-50 border border-emerald-300 rounded-xl sm:rounded-lg text-base sm:text-xs font-mono font-extrabold text-emerald-950 flex items-center justify-between h-[46px] sm:h-[32px]">
                              <span>Jami:</span>
                              <span>{formatMoney(totalDeliveredSum)}</span>
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* Oxirgi umumiy summa sarlavhasi */}
                      <div className="flex items-center justify-between pb-2.5 border-b border-neutral-100">
                        <div>
                          <span className="text-xs font-bold text-neutral-800 block">
                            Topshirilgan mahsulotlar yakuniy summasi:
                          </span>
                          {totalDiscountAll > 0 && (
                            <span className="text-[11px] text-neutral-500 font-mono">
                              Boshlang'ich narx: {formatMoney(rawBaseDeliveredSum)} | Jami chegirma: -{formatMoney(totalDiscountAll)}
                            </span>
                          )}
                        </div>
                        <span className="text-base font-extrabold font-mono text-rose-800">
                          {formatMoney(totalDeliveredSum)}
                        </span>
                      </div>

                      {/* 2. MAHSULOT UCHUN HISOB-KITOB REJIMI: 100% CHEGIRMA BO'LSA AVTOMATIK YOPILADI */}
                      {isFullDeliveryDiscount ? (
                        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex items-start gap-2.5 animate-in fade-in duration-150">
                          <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                          <div>
                            <strong className="block text-emerald-950">
                              100% chegirma qo&apos;llanildi (0 USD)
                            </strong>
                            <span className="text-emerald-800">
                              Umumiy summadan 100% chegirma berilgani sababli to&apos;lov va nasiyaga (qarzga) berish bo&apos;limlari avtomatik yopildi. Mijozga qo&apos;shimcha to&apos;lov yoki qarz yozilmaydi.
                            </span>
                          </div>
                        </div>
                      ) : (
                        <>
                      <div className="space-y-2.5">
                        <label className="block text-sm sm:text-xs font-extrabold text-neutral-900 uppercase tracking-wide">
                          Mahsulot uchun to'lov va nasiya holati <span className="text-rose-600">*</span>
                        </label>

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          <button
                            type="button"
                            disabled={isProductSectionLocked}
                            onClick={() => {
                              setDeliveryPayMode('full');
                              const firstMethod = selectedDeliveryMethods[0] || 'naqd';
                              setSelectedDeliveryMethods([firstMethod]);
                              setDeliveryAmountsUsd({
                                naqd: '',
                                bank_otkazma: '',
                                karta_otkazma: '',
                                qr_otkazma: '',
                                [firstMethod]: totalDeliveredSum,
                              });
                              if (isDeliveryUzsMode && numExchangeRate > 0) {
                                setDeliveryAmountsUzs({
                                  naqd: '',
                                  bank_otkazma: '',
                                  karta_otkazma: '',
                                  qr_otkazma: '',
                                  [firstMethod]: Math.round(totalDeliveredSum * numExchangeRate),
                                });
                              }
                            }}
                            className={`p-3 sm:p-2.5 rounded-xl text-sm sm:text-xs font-bold border text-center transition cursor-pointer min-h-[48px] sm:min-h-[42px] flex items-center justify-center gap-1.5 ${
                              deliveryPayMode === 'full'
                                ? 'bg-emerald-700 text-white border-emerald-700 shadow-xs'
                                : 'bg-neutral-50 text-neutral-800 border-neutral-300 sm:border-neutral-200 hover:bg-emerald-50/50'
                            }`}
                          >
                            <CheckCircle className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
                            <span>To'liq to'lov</span>
                          </button>

                          <button
                            type="button"
                            disabled={isProductSectionLocked}
                            onClick={() => {
                              setDeliveryPayMode('partial');
                            }}
                            className={`p-3 sm:p-2.5 rounded-xl text-sm sm:text-xs font-bold border text-center transition cursor-pointer min-h-[48px] sm:min-h-[42px] flex items-center justify-center gap-1.5 ${
                              deliveryPayMode === 'partial'
                                ? 'bg-rose-700 text-white border-rose-700 shadow-xs'
                                : 'bg-neutral-50 text-neutral-800 border-neutral-300 sm:border-neutral-200 hover:bg-rose-50/50'
                            }`}
                          >
                            <Coins className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
                            <span>Qisman to'lov + Qisman qarz (Nasiya)</span>
                          </button>

                          <button
                            type="button"
                            disabled={isProductSectionLocked}
                            onClick={() => {
                              setDeliveryPayMode('qarzga');
                              setIsDeliveryUzsMode(false);
                              setDeliveryAmountsUsd({
                                naqd: '',
                                bank_otkazma: '',
                                karta_otkazma: '',
                                qr_otkazma: '',
                              });
                              setDeliveryAmountsUzs({
                                naqd: '',
                                bank_otkazma: '',
                                karta_otkazma: '',
                                qr_otkazma: '',
                              });
                            }}
                            className={`p-3 sm:p-2.5 rounded-xl text-sm sm:text-xs font-bold border text-center transition cursor-pointer min-h-[48px] sm:min-h-[42px] flex items-center justify-center gap-1.5 ${
                              deliveryPayMode === 'qarzga'
                                ? 'bg-neutral-900 text-white border-neutral-900 shadow-xs'
                                : 'bg-neutral-50 text-neutral-800 border-neutral-300 sm:border-neutral-200 hover:bg-neutral-100'
                            }`}
                          >
                            <AlertCircle className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
                            <span>To'liq nasiyaga (Qarzga)</span>
                          </button>
                        </div>

                        {/* Qisman to'lov va qisman qarz qilish belgilash qutisi (Checkbox) */}
                        {deliveryPayMode !== 'qarzga' && (
                          <div
                            className={`p-3.5 sm:p-3 rounded-xl border transition-all ${
                              deliveryPayMode === 'partial'
                                ? 'bg-rose-50/90 border-rose-300 shadow-2xs'
                                : 'bg-neutral-50/70 border-neutral-300 sm:border-neutral-200'
                            }`}
                          >
                            <label
                              htmlFor="isPartialDeliveryPayCheck"
                              className="flex items-center gap-3 sm:gap-2.5 cursor-pointer select-none"
                            >
                              <input
                                id="isPartialDeliveryPayCheck"
                                type="checkbox"
                                disabled={isProductSectionLocked}
                                checked={deliveryPayMode === 'partial'}
                                onChange={(e) => {
                                  if (e.target.checked) {
                                    setDeliveryPayMode('partial');
                                  } else {
                                    setDeliveryPayMode('full');
                                    const firstMethod = selectedDeliveryMethods[0] || 'naqd';
                                    setSelectedDeliveryMethods([firstMethod]);
                                    setDeliveryAmountsUsd({
                                      naqd: '',
                                      bank_otkazma: '',
                                      karta_otkazma: '',
                                      qr_otkazma: '',
                                      [firstMethod]: totalDeliveredSum,
                                    });
                                    if (isDeliveryUzsMode && numExchangeRate > 0) {
                                      setDeliveryAmountsUzs({
                                        naqd: '',
                                        bank_otkazma: '',
                                        karta_otkazma: '',
                                        qr_otkazma: '',
                                        [firstMethod]: Math.round(totalDeliveredSum * numExchangeRate),
                                      });
                                    }
                                  }
                                }}
                                className="w-6 h-6 sm:w-4 sm:h-4 text-rose-600 rounded border-neutral-300 cursor-pointer shrink-0"
                              />
                              <div>
                                <span className="text-sm sm:text-xs font-extrabold text-neutral-900 block">
                                  Mahsulot uchun qisman pul berildi va qolgani qarz (nasiya) bo'lsin
                                </span>
                                <span className="block text-xs sm:text-[10px] text-neutral-600 mt-0.5">
                                  Belgilansa, kiritilgan to'lov(lar)dan ortib qolgan summa avtomatik ravishda mijozning qarziga (nasiyaga) qo'shiladi
                                </span>
                              </div>
                            </label>
                          </div>
                        )}
                      </div>

                      {/* 3. TO'LOV TURLARINI TANLASH (BIR XIL, IKKITA YOKI UCHTASINI TANLASH + SO'MDA KURS BILAN YOKI DOLLARDA) */}
                      {deliveryPayMode !== 'qarzga' && (
                        <div className="space-y-3 pt-1">
                          <div>
                            <label className="block text-xs sm:text-[11px] font-semibold text-neutral-700 mb-1.5">
                              To'lov turlarini tanlang (bir, ikki yoki bir nechtasini bosib faollashtirish mumkin):
                            </label>
                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                              {FINANCIAL_PAYMENT_METHODS.map((m) => {
                                const isSelected = selectedDeliveryMethods.includes(m.id);
                                return (
                                  <button
                                    key={m.id}
                                    type="button"
                                    disabled={isProductSectionLocked}
                                    onClick={() => handleToggleDeliveryMethod(m.id)}
                                    className={`px-3 py-2.5 sm:py-2 rounded-xl text-sm sm:text-xs font-bold border transition cursor-pointer flex items-center justify-center gap-2 min-h-[46px] sm:min-h-0 ${
                                      isSelected
                                        ? 'bg-rose-700 text-white border-rose-700 shadow-xs'
                                        : 'bg-white text-neutral-800 border-neutral-300 sm:border-neutral-200 hover:bg-rose-50/50'
                                    }`}
                                  >
                                    <span
                                      className={`w-4 h-4 sm:w-3.5 sm:h-3.5 rounded flex items-center justify-center border text-xs sm:text-[10px] ${
                                        isSelected
                                          ? 'bg-white text-rose-700 border-white font-black'
                                          : 'border-neutral-300 bg-neutral-50 text-transparent'
                                      }`}
                                    >
                                      ✓
                                    </span>
                                    <span>{m.label}</span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>

                          {/* Mahsulot uchun to'lovni so'mda (UZS) kurs bilan kiritib dollarga ($) o'tkazish opsiyasi */}
                          <div
                            className={`p-3.5 sm:p-3 rounded-xl border transition-all ${
                              isDeliveryUzsMode
                                ? 'bg-amber-50/90 border-amber-300 shadow-2xs'
                                : 'bg-neutral-50/70 border-neutral-300 sm:border-neutral-200'
                            }`}
                          >
                            <div className="flex items-center justify-between flex-wrap gap-2.5">
                              <label
                                htmlFor="isDeliveryUzsModeCheck"
                                className="flex items-center gap-3 sm:gap-2.5 cursor-pointer select-none"
                              >
                                <input
                                  id="isDeliveryUzsModeCheck"
                                  type="checkbox"
                                  disabled={isProductSectionLocked}
                                  checked={isDeliveryUzsMode}
                                  onChange={(e) => {
                                    const checked = e.target.checked;
                                    setIsDeliveryUzsMode(checked);
                                    if (!checked) {
                                      setHasExtraDeliveryDirectUsd(false);
                                      setExtraDeliveryDirectUsdAmount('');
                                    } else if (numExchangeRate > 0) {
                                      setDeliveryAmountsUzs((prevUzs) => {
                                        const nextUzs = { ...prevUzs };
                                        selectedDeliveryMethods.forEach((mId) => {
                                          const usdVal = deliveryAmountsUsd[mId];
                                          const curUzs = prevUzs[mId];
                                          if (
                                            (curUzs === '' || curUzs === undefined || curUzs === 0) &&
                                            typeof usdVal === 'number' &&
                                            usdVal > 0
                                          ) {
                                            nextUzs[mId] = Math.round(usdVal * numExchangeRate);
                                          }
                                        });
                                        return nextUzs;
                                      });
                                    }
                                  }}
                                  className="w-6 h-6 sm:w-4 sm:h-4 text-amber-600 rounded border-neutral-300 cursor-pointer shrink-0"
                                />
                                <div>
                                  <span className="text-sm sm:text-xs font-extrabold text-neutral-900 flex items-center gap-1.5">
                                    <Calculator className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-amber-700 shrink-0" />
                                    <span>
                                      Mahsulot to'lovi so'mda (UZS) bo'lsa, kursni kiritib dollarga ($) o'tkazish
                                    </span>
                                  </span>
                                  <span className="block text-xs sm:text-[10px] text-neutral-600 mt-0.5">
                                    {isDeliveryUzsMode
                                      ? "So'mda to'langan summa va kursni kiriting — avtomatik dollarga ($) o'tkaziladi"
                                      : "Tanlanmagan: mahsulot to'lovi avtomatik ravishda dollarda ($) kiritiladi"}
                                  </span>
                                </div>
                              </label>

                              {isDeliveryUzsMode && (
                                <div className="flex items-center gap-2 bg-white border border-amber-300 px-3 py-1.5 sm:px-2.5 sm:py-1 rounded-xl shadow-2xs w-full sm:w-auto justify-between">
                                  <span className="text-xs sm:text-[11px] font-extrabold text-amber-900">1$ kursi (so'm):</span>
                                  <input
                                    type="number"
                                    disabled={isProductSectionLocked}
                                    min="1"
                                    step="any"
                                    value={splitExchangeRate}
                                    onChange={(e) => handleExchangeRateChange(e.target.value)}
                                    className="w-28 sm:w-24 px-2.5 py-1 sm:px-2 sm:py-0.5 rounded-lg border border-amber-300 bg-amber-50/40 focus:bg-white font-mono font-bold text-base sm:text-xs text-neutral-900 outline-none focus:border-amber-600 min-h-[40px] sm:min-h-0"
                                  />
                                </div>
                              )}
                            </div>
                          </div>

                          {/* Har bir tanlangan mahsulot to'lov turi uchun kiritish qatorlari */}
                          <div className="space-y-3 sm:space-y-2.5">
                            {selectedDeliveryMethods.map((methodId, idx) => {
                              const methodMeta = FINANCIAL_PAYMENT_METHODS.find((m) => m.id === methodId);
                              const uzsVal = deliveryAmountsUzs[methodId];
                              const usdVal = deliveryAmountsUsd[methodId];
                              const otherMethodsUsdSum = selectedDeliveryMethods
                                .filter((id) => id !== methodId)
                                .reduce((acc, id) => acc + (Number(deliveryAmountsUsd[id]) || 0), 0);
                              const remainingForThisMethodUsd = Math.max(
                                0,
                                Math.round((totalDeliveredSum - otherMethodsUsdSum) * 100) / 100
                              );

                              return (
                                <div
                                  key={methodId}
                                  className="p-3.5 sm:p-3 rounded-xl bg-neutral-50 border border-rose-200/90 shadow-2xs space-y-2.5 sm:space-y-2"
                                >
                                  <div className="flex items-center justify-between gap-2 flex-wrap">
                                    <span className="text-sm sm:text-xs font-extrabold text-rose-900 flex items-center gap-2">
                                      <span className="w-6 h-6 sm:w-5 sm:h-5 rounded-md bg-rose-100 text-rose-800 flex items-center justify-center text-xs sm:text-[11px] font-mono">
                                        {idx + 1}
                                      </span>
                                      <span>{methodMeta?.label || "To'lov"}</span>
                                    </span>

                                    <div className="flex items-center gap-2">
                                      {remainingForThisMethodUsd > 0 && !isProductSectionLocked && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setDeliveryAmountsUsd((prev) => ({
                                              ...prev,
                                              [methodId]: remainingForThisMethodUsd,
                                            }));
                                            if (isDeliveryUzsMode && numExchangeRate > 0) {
                                              setDeliveryAmountsUzs((prev) => ({
                                                ...prev,
                                                [methodId]: Math.round(remainingForThisMethodUsd * numExchangeRate),
                                              }));
                                            }
                                          }}
                                          className="text-xs sm:text-[10px] font-bold text-emerald-800 bg-emerald-100 hover:bg-emerald-200 px-2.5 py-1.5 sm:px-2 sm:py-0.5 rounded-lg sm:rounded-md border border-emerald-300 cursor-pointer min-h-[36px] sm:min-h-0"
                                        >
                                          {selectedDeliveryMethods.length === 1
                                            ? `To'liq (${formatMoney(remainingForThisMethodUsd)})`
                                            : `Qolganini yozish (${formatMoney(remainingForThisMethodUsd)})`}
                                        </button>
                                      )}
                                      {selectedDeliveryMethods.length > 1 && !isProductSectionLocked && (
                                        <button
                                          type="button"
                                          onClick={() => handleToggleDeliveryMethod(methodId)}
                                          className="text-xs sm:text-[11px] font-semibold text-neutral-500 hover:text-rose-600 px-2 py-1 rounded cursor-pointer"
                                          title="Ushbu to'lov turini olib tashlash"
                                        >
                                          Olib tashlash ✕
                                        </button>
                                      )}
                                    </div>
                                  </div>

                                  {isDeliveryUzsMode ? (
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-2.5">
                                      <div>
                                        <label className="block text-xs sm:text-[10px] font-bold text-amber-900 mb-1">
                                          {methodMeta?.label} — So'mda (UZS) kiritish
                                        </label>
                                        <input
                                          type="number"
                                          disabled={isProductSectionLocked}
                                          min="0"
                                          step="any"
                                          placeholder="Masalan: 300000"
                                          value={uzsVal}
                                          onChange={(e) => handleDeliveryMethodUzsChange(methodId, e.target.value)}
                                          className="w-full px-3.5 py-2.5 sm:px-3 sm:py-2 rounded-xl border border-amber-300 bg-white font-mono font-bold text-base sm:text-sm text-neutral-900 outline-none focus:border-amber-600 min-h-[48px] sm:min-h-[38px]"
                                        />
                                        {typeof uzsVal === 'number' && uzsVal > 0 && (
                                          <div className="text-xs sm:text-[10px] font-mono text-amber-800 mt-1">
                                            {new Intl.NumberFormat('uz-UZ').format(uzsVal)} so'm ÷{' '}
                                            {new Intl.NumberFormat('uz-UZ').format(numExchangeRate)} ={' '}
                                            {formatMoney(typeof usdVal === 'number' ? usdVal : 0)}
                                          </div>
                                        )}
                                      </div>

                                      <div>
                                        <label className="block text-xs sm:text-[10px] font-bold text-emerald-900 mb-1">
                                          {methodMeta?.label} — Dollarda ($) hisoblangan summa
                                        </label>
                                        <input
                                          type="number"
                                          disabled={isProductSectionLocked}
                                          min="0"
                                          step="any"
                                          placeholder="Avtomatik ($)"
                                          value={usdVal}
                                          onChange={(e) => handleDeliveryMethodUsdChange(methodId, e.target.value)}
                                          className="w-full px-3.5 py-2.5 sm:px-3 sm:py-2 rounded-xl border border-emerald-300 bg-white font-mono font-bold text-base sm:text-sm text-neutral-900 outline-none focus:border-emerald-600 min-h-[48px] sm:min-h-[38px]"
                                        />
                                        {typeof usdVal === 'number' && usdVal > 0 && (
                                          <div className="text-xs sm:text-[10px] font-mono text-emerald-800 mt-1">
                                            Hisobda (USD): {formatMoney(usdVal)}
                                          </div>
                                        )}
                                      </div>
                                    </div>
                                  ) : (
                                    <div>
                                      <label className="block text-xs sm:text-[10px] font-bold text-emerald-900 mb-1">
                                        {methodMeta?.label} — Dollarda (USD $) summa
                                      </label>
                                      <input
                                        type="number"
                                        disabled={isProductSectionLocked}
                                        min="0"
                                        step="any"
                                        placeholder="Masalan: 50"
                                        value={usdVal}
                                        onChange={(e) => handleDeliveryMethodUsdChange(methodId, e.target.value)}
                                        className="w-full px-3.5 py-2.5 sm:px-3 sm:py-2 rounded-xl border border-emerald-300 bg-white font-mono font-bold text-base sm:text-sm text-neutral-900 outline-none focus:border-emerald-600 min-h-[48px] sm:min-h-[38px]"
                                      />
                                      {typeof usdVal === 'number' && usdVal > 0 && (
                                        <div className="text-xs sm:text-[10px] font-mono text-emerald-800 mt-1">
                                          Hisobda (USD): {formatMoney(usdVal)}
                                        </div>
                                      )}
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>

                          {/* So'mda (UZS) konvertatsiya yoqilganda pastda Dollarni ($) o'zini ham qo'shimcha kiritish imkoniyati (3-blok uchun) */}
                          {isDeliveryUzsMode && (
                            <div className="space-y-2.5">
                              <button
                                type="button"
                                disabled={isProductSectionLocked}
                                onClick={() => {
                                  setHasExtraDeliveryDirectUsd((prev) => {
                                    const next = !prev;
                                    if (!next) {
                                      setExtraDeliveryDirectUsdAmount('');
                                    } else if (deliveryPayMode === 'full') {
                                      setDeliveryPayMode('partial');
                                    }
                                    return next;
                                  });
                                }}
                                className={`w-full px-3.5 py-2.5 rounded-xl border text-xs font-extrabold transition cursor-pointer flex items-center justify-between gap-2 ${
                                  hasExtraDeliveryDirectUsd
                                    ? 'bg-emerald-700 text-white border-emerald-700 shadow-xs'
                                    : 'bg-white hover:bg-emerald-50 text-emerald-900 border-emerald-300 shadow-2xs'
                                }`}
                              >
                                <span className="flex items-center gap-2">
                                  <DollarSign className="w-4 h-4 shrink-0" />
                                  <span>So&apos;mdan tashqari dollarni ($) o&apos;zini ham qo&apos;shimcha kiritish</span>
                                </span>
                                <span
                                  className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                                    hasExtraDeliveryDirectUsd
                                      ? 'bg-white/20 text-white'
                                      : 'bg-emerald-100 text-emerald-800'
                                  }`}
                                >
                                  {hasExtraDeliveryDirectUsd ? 'Faol ✓' : "+ Dollar ($) qo'shish"}
                                </span>
                              </button>

                              {hasExtraDeliveryDirectUsd && (
                                <div className="p-3.5 rounded-xl bg-emerald-50/70 border border-emerald-300 space-y-2.5 animate-in fade-in duration-100">
                                  <div className="flex items-center justify-between flex-wrap gap-2">
                                    <span className="text-xs font-extrabold text-emerald-950 flex items-center gap-1.5">
                                      <DollarSign className="w-3.5 h-3.5 text-emerald-700" />
                                      <span>So&apos;mga qo&apos;shimcha to&apos;g&apos;ridan-to&apos;g&apos;ri Dollar ($) kiritish</span>
                                    </span>
                                    <button
                                      type="button"
                                      disabled={isProductSectionLocked}
                                      onClick={() => {
                                        setHasExtraDeliveryDirectUsd(false);
                                        setExtraDeliveryDirectUsdAmount('');
                                      }}
                                      className="text-[11px] font-semibold text-neutral-500 hover:text-rose-600 cursor-pointer"
                                    >
                                      Yopish ✕
                                    </button>
                                  </div>

                                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                    <div>
                                      <label className="block text-[10px] font-bold text-emerald-900 mb-1">
                                        Qo&apos;shimcha Dollar (USD $) summasi
                                      </label>
                                      <input
                                        type="number"
                                        disabled={isProductSectionLocked}
                                        min="0"
                                        step="any"
                                        placeholder="Masalan: 50"
                                        value={extraDeliveryDirectUsdAmount}
                                        onChange={(e) => {
                                          const val =
                                            e.target.value === ''
                                              ? ''
                                              : sanitizeNonNegativeNumber(e.target.value, 0, {
                                                  max: 1_000_000_000,
                                                  decimals: 2,
                                                });
                                          setExtraDeliveryDirectUsdAmount(val);
                                        }}
                                        className="w-full px-3 py-2 rounded-xl border border-emerald-300 bg-white font-mono font-bold text-xs sm:text-sm text-neutral-900 outline-none focus:border-emerald-600"
                                      />
                                    </div>

                                    <div>
                                      <label className="block text-[10px] font-bold text-emerald-900 mb-1">
                                        Qo&apos;shimcha Dollar ($) to&apos;lov turi
                                      </label>
                                      <select
                                        disabled={isProductSectionLocked}
                                        value={extraDeliveryDirectUsdMethod}
                                        onChange={(e) =>
                                          setExtraDeliveryDirectUsdMethod(e.target.value as FinancialMethodType)
                                        }
                                        className="w-full px-3 py-2 rounded-xl border border-emerald-300 bg-white font-bold text-xs sm:text-sm text-neutral-900 outline-none focus:border-emerald-600 h-[38px]"
                                      >
                                        {FINANCIAL_PAYMENT_METHODS.map((m) => (
                                          <option key={m.id} value={m.id}>
                                            {m.label} (Dollar $)
                                          </option>
                                        ))}
                                      </select>
                                    </div>
                                  </div>

                                  {numExtraDeliveryDirectUsd > 0 && (
                                    <div className="text-[11px] font-mono font-bold text-emerald-900 bg-white px-2.5 py-1.5 rounded-lg border border-emerald-200 flex items-center justify-between flex-wrap gap-2">
                                      <span>
                                        So&apos;mdan: {formatMoney(Math.max(0, Math.round((totalDeliveryPaidUsd - numExtraDeliveryDirectUsd) * 100) / 100))} + Dollar o&apos;zi: {formatMoney(numExtraDeliveryDirectUsd)}
                                      </span>
                                      <span className="text-emerald-800 font-black">
                                        Jami to&apos;lov: {formatMoney(totalDeliveryPaidUsd)}
                                      </span>
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          )}

                          {/* Umumiy to'langan va Qolgan nasiya (qarz) xulosasi */}
                          <div className="p-3.5 rounded-xl bg-emerald-50/90 border border-emerald-300 space-y-2">
                            {activeDeliverySplits.length > 0 && (
                              <div className="text-[11px] font-bold text-emerald-950 flex flex-wrap items-center gap-x-2 gap-y-1">
                                {activeDeliverySplits.map((sp, i) => (
                                  <React.Fragment key={`${sp.method}_${i}`}>
                                    {i > 0 && <span className="text-emerald-700 font-black">+</span>}
                                    <span className="bg-white px-2 py-0.5 rounded-lg border border-emerald-200 font-mono text-[11px]">
                                      <strong>{sp.methodLabel}:</strong>{' '}
                                      {sp.amountUzs && sp.amountUzs > 0
                                        ? `${new Intl.NumberFormat('uz-UZ').format(sp.amountUzs)} so'm (${formatMoney(sp.amount)})`
                                        : formatMoney(sp.amount)}
                                    </span>
                                  </React.Fragment>
                                ))}
                              </div>
                            )}

                            <div className="pt-1.5 border-t border-emerald-200/80 flex items-center justify-between flex-wrap gap-2">
                              <span className="text-xs font-extrabold text-emerald-900 uppercase">
                                Hozir to'langan jami:
                              </span>
                              <div className="text-right font-mono">
                                {isDeliveryUzsMode && totalDeliveryPaidUzs > 0 && (
                                  <span className="text-xs sm:text-sm font-black text-amber-900 mr-2">
                                    {new Intl.NumberFormat('uz-UZ').format(totalDeliveryPaidUzs)} so'm
                                  </span>
                                )}
                                <span className="text-xs sm:text-sm font-black text-emerald-800 bg-white px-2.5 py-0.5 rounded-lg border border-emerald-300">
                                  {formatMoney(totalDeliveryPaidUsd)}
                                </span>
                              </div>
                            </div>

                            <div className="pt-1.5 border-t border-emerald-200/80 text-xs font-medium">
                              {totalDeliveryPaidUsd === totalDeliveredSum && (
                                <span className="text-emerald-800 font-bold flex items-center gap-1.5">
                                  <Check className="w-4 h-4 text-emerald-700 shrink-0" />
                                  <span>Mahsulot qiymati to'liq to'landi (Mijozga yangi qarz qo'shilmaydi).</span>
                                </span>
                              )}
                              {totalDeliveryPaidUsd < totalDeliveredSum && (
                                <div className="p-2.5 rounded-lg bg-rose-100/90 border border-rose-300 text-rose-950 flex items-center justify-between flex-wrap gap-2">
                                  <span className="font-bold flex items-center gap-1.5">
                                    <AlertCircle className="w-4 h-4 text-rose-700 shrink-0" />
                                    <span>Qolgan qarzga (nasiyaga) qo'shiladigan summa:</span>
                                  </span>
                                  <span className="font-mono font-black text-sm text-rose-800 bg-white px-2.5 py-0.5 rounded-lg border border-rose-300">
                                    +{formatMoney(remainingDeliveryDebtUsd)}
                                  </span>
                                </div>
                              )}
                              {totalDeliveryPaidUsd > totalDeliveredSum && (
                                <span className="text-blue-800 font-bold flex items-center gap-1.5">
                                  <Coins className="w-4 h-4 text-blue-700 shrink-0" />
                                  <span>
                                    Ortiqcha to'lov (+{formatMoney(totalDeliveryPaidUsd - totalDeliveredSum)}) mijozning eski qarzini yopadi yoki avansiga o'tadi.
                                  </span>
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      )}

                      {deliveryPayMode === 'qarzga' && (
                        <div className="p-3 bg-rose-50 rounded-xl border border-rose-200 text-xs text-rose-900 flex items-center gap-2">
                          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                          <div>
                            <strong>To'liq nasiyaga berildi:</strong> Barcha{' '}
                            <strong className="font-mono">{formatMoney(totalDeliveredSum)}</strong>{' '}
                            mijozning joriy qarzdorligiga qo'shiladi.
                          </div>
                        </div>
                      )}
                        </>
                      )}
                    </div>
                  )}
                  </div>
                  )}
                </div>
              )}
            </div>

            {/* ========================================================= */}
            {/* SECTION 4: MAHSULOTLARNI OMBORGA QAYTARISH (4.1 va 4.2) */}
            {/* ========================================================= */}
            <div className="space-y-3.5 sm:space-y-3 pt-4 sm:pt-3 border-t border-rose-200 sm:border-rose-100">
              <div
                role="button"
                tabIndex={0}
                onClick={() => setIsSection4Open((prev) => !prev)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setIsSection4Open((prev) => !prev);
                  }
                }}
                className="flex items-center justify-between gap-2 flex-wrap cursor-pointer select-none py-1 rounded-xl hover:bg-rose-50/40 transition"
              >
                <div className="flex items-center gap-2.5 sm:gap-2 min-w-0">
                  <div className="w-7 h-7 sm:w-6 sm:h-6 rounded-lg bg-rose-100 text-rose-700 flex items-center justify-center shrink-0">
                    <Undo2 className="w-4 h-4 sm:w-3.5 sm:h-3.5 stroke-[2.5]" />
                  </div>
                  <div className="min-w-0">
                    <span className="text-sm sm:text-xs font-extrabold text-neutral-900 uppercase tracking-wide block">
                      4. Mahsulotlarni omborga qaytarish (4.1 va 4.2)
                    </span>
                    <span className="text-xs sm:text-[10px] text-neutral-600 block">
                      Mijoz qaytargan tovarlarni ombor zaxirasiga qo&apos;shish
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {hasReturns && totalReturnCount > 0 && (
                    <span className="text-xs sm:text-[11px] font-bold text-rose-800 bg-rose-50 px-2.5 py-1 sm:px-2 sm:py-0.5 rounded-md border border-rose-200 font-mono">
                      {totalReturnCount} ta tovar
                    </span>
                  )}
                  <input
                    type="checkbox"
                    id="hasReturnsCheck"
                    disabled={isClosed}
                    checked={hasReturns}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setHasReturns(checked);
                      if (checked) {
                        setIsSection4Open(true);
                      } else {
                        setReturnsMap({});
                        setHasExtraReturns(false);
                      }
                      syncConfirmationWithBlocks(hasPayment, hasProducts, checked);
                    }}
                    className="w-6 h-6 sm:w-4 sm:h-4 text-rose-600 rounded cursor-pointer shrink-0"
                  />
                  {isSection4Open ? (
                    <ChevronUp className="w-5 h-5 sm:w-4 sm:h-4 text-neutral-500" />
                  ) : (
                    <ChevronDown className="w-5 h-5 sm:w-4 sm:h-4 text-neutral-500" />
                  )}
                </div>
              </div>

              {isSection4Open && (
                <div className="space-y-3.5 sm:space-y-3 animate-in fade-in duration-100">
                  {!hasReturns && !isClosed && (
                    <div className="p-3.5 rounded-2xl bg-rose-50/60 border border-rose-200 flex items-center justify-between flex-wrap gap-2">
                      <span className="text-sm sm:text-xs font-semibold text-rose-950">
                        Mijoz mahsulot qaytargan bo&apos;lsa, qaytarishni yoqing:
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setHasReturns(true);
                          syncConfirmationWithBlocks(hasPayment, hasProducts, true);
                        }}
                        className="px-4 py-2.5 sm:px-3 sm:py-1.5 rounded-xl bg-rose-700 hover:bg-rose-800 text-white text-sm sm:text-xs font-bold transition cursor-pointer flex items-center gap-1.5 shadow-2xs min-h-[44px] sm:min-h-0"
                      >
                        <Undo2 className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                        <span>Qaytarishni kiritishni boshlash</span>
                      </button>
                    </div>
                  )}

                  {hasReturns && (
                    <div className="space-y-3.5 sm:space-y-3 animate-in fade-in duration-150">

                {/* 4.1: Berilgan mahsulotlarni omborga qaytarish */}
                <div className="p-4 sm:p-3.5 bg-rose-50/30 rounded-2xl border border-rose-200/80 space-y-3 sm:space-y-2.5">
                  <div className="flex items-center justify-between flex-wrap gap-1.5">
                    <span className="text-sm sm:text-xs font-bold text-neutral-900">
                      4.1. Berilgan mahsulotlarni qaytarish
                    </span>
                    <span className="text-xs sm:text-[10px] text-neutral-600">
                      Mijozdagi mavjud tovarlar ro'yxatidan
                    </span>
                  </div>

                  {clientProducts.length === 0 ? (
                    <div className="p-3 sm:p-2.5 bg-neutral-50 rounded-xl border border-neutral-200 text-neutral-600 text-sm sm:text-xs flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-neutral-400 shrink-0" />
                      <span>Ushbu mijozda hozircha oldin berilgan mahsulotlar mavjud emas.</span>
                    </div>
                  ) : (
                    <div className="space-y-2.5 sm:space-y-2">
                      {clientProducts.map((p) => {
                        const curVal = returnsMap[p.id];
                        return (
                          <div
                            key={p.id}
                            className="p-3 sm:p-2.5 bg-white rounded-xl border border-neutral-200 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-2"
                          >
                            <div className="flex-1 min-w-0">
                              <div className="font-bold text-sm sm:text-xs text-neutral-900 leading-snug whitespace-normal break-words">{p.name}</div>
                              <div className="text-xs sm:text-[10px] text-neutral-600 mt-1 sm:mt-0.5 flex items-center gap-2">
                                <span>
                                  Mijozda: <strong className="text-neutral-900 font-mono">{p.quantity} {p.unit}</strong>
                                </span>
                                {p.unitPrice > 0 && (
                                  <span>• Narx: {formatMoney(p.unitPrice)}</span>
                                )}
                              </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0 flex-wrap">
                              <div className="flex items-center gap-2 sm:gap-1.5">
                                <label className="text-xs sm:text-[10px] font-semibold text-neutral-700">
                                  Qaytarish:
                                </label>
                                <input
                                  type="number"
                                  disabled={isClosed}
                                  min="0"
                                  max={p.quantity}
                                  step="any"
                                  placeholder="0"
                                  value={curVal === '' ? '' : curVal ?? ''}
                                  onChange={(e) =>
                                    handleReturnQtyChange(p.id, e.target.value, p.quantity)
                                  }
                                  className="w-24 sm:w-20 px-2.5 py-2 sm:px-2 sm:py-1 bg-neutral-50 border border-neutral-300 rounded-xl sm:rounded-lg text-base sm:text-xs font-mono font-bold text-neutral-900 text-center outline-none focus:bg-white focus:border-rose-500 min-h-[44px] sm:min-h-0"
                                />
                                <span className="text-xs sm:text-[10px] text-neutral-600 font-medium">
                                  {p.unit}
                                </span>
                              </div>

                              <button
                                type="button"
                                disabled={isClosed}
                                onClick={() => handleReturnAll(p.id, p.quantity)}
                                className="text-xs sm:text-[10px] font-bold sm:font-semibold text-rose-700 hover:text-rose-900 hover:bg-rose-50 px-3 py-2 sm:px-2 sm:py-1 rounded-xl sm:rounded border border-rose-200 transition cursor-pointer min-h-[44px] sm:min-h-0"
                              >
                                Barchasi
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* 4.2: Berilmagan mahsulot qaytarish (Ombordagi tovarlardan qaytarish) */}
                <div className="p-4 sm:p-3.5 bg-indigo-50/40 rounded-2xl border border-indigo-200/80 space-y-3">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2.5 sm:gap-2">
                      <input
                        type="checkbox"
                        id="hasExtraReturnsCheck"
                        disabled={isClosed}
                        checked={hasExtraReturns}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setHasExtraReturns(checked);
                          if (checked && extraReturns.length === 0) {
                            handleAddExtraReturnRow();
                          }
                        }}
                        className="w-6 h-6 sm:w-4 sm:h-4 text-indigo-600 rounded cursor-pointer shrink-0"
                      />
                      <label
                        htmlFor="hasExtraReturnsCheck"
                        className="text-sm sm:text-xs font-extrabold text-indigo-950 uppercase tracking-wide cursor-pointer flex items-center gap-1.5"
                      >
                        <RotateCcw className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-indigo-700 shrink-0" />
                        <span>4.2. Berilmagan mahsulot qaytarish</span>
                      </label>
                    </div>

                    {hasExtraReturns && (
                      <button
                        type="button"
                        disabled={isClosed}
                        onClick={handleAddExtraReturnRow}
                        className="flex items-center gap-1.5 text-xs sm:text-[11px] font-bold text-indigo-700 bg-white px-3 py-2 sm:px-2.5 sm:py-1 rounded-xl sm:rounded-lg border border-indigo-200 hover:bg-indigo-50 cursor-pointer shadow-2xs min-h-[40px] sm:min-h-0"
                      >
                        <Plus className="w-3.5 h-3.5 sm:w-3 sm:h-3" />
                        <span>Tovar qo'shish</span>
                      </button>
                    )}
                  </div>

                  <p className="text-xs sm:text-[10px] text-neutral-600">
                    Mijoz oldin o'ziga berilmagan boshqa mahsulotni qaytarganda ombordagi tovar nomlari bo'yicha qidirib kiritiladi va unga mos o'lcham turi (litr, dona, kanistr, korobka) belgilanadi.
                  </p>

                  {hasExtraReturns && (
                    <div className="space-y-3 pt-1">
                      {extraReturns.map((retItem, rIdx) => {
                        const whObj = actualWarehouseProducts.find((w) => w.id === retItem.warehouseId);
                        const availableUnits = Array.from(
                          new Set(
                            [
                              whObj?.packageUnitName,
                              whObj?.pieceUnitName,
                              whObj?.baseUnit,
                              'litr',
                              'dona',
                              'kanistr',
                              'korobka',
                              'kg',
                            ].filter(Boolean) as string[]
                          )
                        );

                        return (
                          <div
                            key={retItem.id}
                            className="p-3.5 sm:p-3 bg-white rounded-xl border border-neutral-200 shadow-2xs space-y-3 sm:space-y-2.5"
                          >
                            <div className="flex items-center justify-between">
                              <span className="text-xs sm:text-[11px] font-bold text-neutral-700">
                                Berilmagan qaytarish #{rIdx + 1}
                              </span>
                              <button
                                type="button"
                                disabled={isClosed}
                                onClick={() =>
                                  setConfirmDeleteAction({
                                    title: "Rostanmi? Qaytarish qatorini o'chirish",
                                    description: `${retItem.name ? `"${retItem.name}"` : `Berilmagan qaytarish #${rIdx + 1}`} qatorini o'chirmoqchimisiz?`,
                                    confirmLabel: "Ha, o'chirish",
                                    onConfirm: () => handleRemoveExtraReturnRow(retItem.id),
                                  })
                                }
                                className="p-2 sm:p-1 text-neutral-500 hover:text-rose-600 cursor-pointer"
                                title="O'chirish"
                              >
                                <Trash2 className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                              </button>
                            </div>

                            {/* Ombordagi mahsulot qidirish va tanlash (multi-word search) */}
                            <div>
                              <label className="block text-xs sm:text-[10px] font-semibold text-neutral-700 sm:text-neutral-600 mb-1">
                                Ombordagi mahsulot turi <span className="text-rose-600">*</span>
                              </label>
                              <WarehouseProductSearchSelect
                                products={actualWarehouseProducts}
                                selectedId={retItem.warehouseId}
                                disabled={isClosed}
                                placeholder="Ombordagi tovar nomini qidiring (3 ta so'z orqali)..."
                                onSelect={(whId) => handleSelectExtraReturnProduct(retItem.id, whId)}
                              />
                            </div>

                            {/* O'lcham turi (litr, dona, kanistr, korobka), Miqdor, Birlik narx, Jami */}
                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-2">
                              <div>
                                <label className="block text-xs sm:text-[10px] font-semibold text-neutral-700 sm:text-neutral-600 mb-1">
                                  O'lcham turi <span className="text-rose-600">*</span>
                                </label>
                                <select
                                  disabled={isClosed}
                                  value={retItem.unit}
                                  onChange={(e) => handleExtraReturnUnitChange(retItem.id, e.target.value)}
                                  className="w-full px-3 py-2 sm:px-2 sm:py-1.5 rounded-xl sm:rounded-lg border border-neutral-300 sm:border-neutral-200 bg-white text-base sm:text-xs font-medium text-neutral-900 outline-none h-[46px] sm:h-[34px]"
                                >
                                  {availableUnits.map((u) => (
                                    <option key={u} value={u}>
                                      {u}
                                    </option>
                                  ))}
                                </select>
                              </div>

                              <div>
                                <label className="block text-xs sm:text-[10px] font-semibold text-neutral-700 sm:text-neutral-600 mb-1">
                                  Qaytarish miqdori <span className="text-rose-600">*</span>
                                </label>
                                <input
                                  type="number"
                                  disabled={isClosed}
                                  min="0.01"
                                  step="any"
                                  placeholder="1"
                                  value={retItem.quantity}
                                  onChange={(e) =>
                                    handleExtraReturnQtyChange(
                                      retItem.id,
                                      e.target.value === ''
                                        ? ''
                                        : sanitizeNonNegativeNumber(e.target.value, 0, {
                                            max: 1_000_000,
                                            decimals: 3,
                                          })
                                    )
                                  }
                                  className="w-full px-3 py-2 sm:px-2 sm:py-1.5 rounded-xl sm:rounded-lg border border-neutral-300 sm:border-neutral-200 bg-white text-base sm:text-xs font-mono font-bold text-neutral-900 outline-none focus:border-indigo-500 h-[46px] sm:h-[34px]"
                                />
                              </div>

                              <div>
                                <label className="block text-xs sm:text-[10px] font-semibold text-neutral-700 sm:text-neutral-600 mb-1">
                                  Birlik narxi (USD)
                                </label>
                                <input
                                  type="number"
                                  disabled={isClosed}
                                  min="0"
                                  step="any"
                                  placeholder="0"
                                  value={retItem.unitPrice}
                                  onChange={(e) =>
                                    handleExtraReturnPriceChange(
                                      retItem.id,
                                      e.target.value === ''
                                        ? ''
                                        : sanitizeNonNegativeNumber(e.target.value, 0, {
                                            max: 1_000_000_000,
                                            decimals: 2,
                                          })
                                    )
                                  }
                                  className="w-full px-3 py-2 sm:px-2 sm:py-1.5 rounded-xl sm:rounded-lg border border-neutral-300 sm:border-neutral-200 bg-white text-base sm:text-xs font-mono text-neutral-900 outline-none focus:border-indigo-500 h-[46px] sm:h-[34px]"
                                />
                              </div>

                              <div>
                                <label className="block text-xs sm:text-[10px] font-semibold text-neutral-700 sm:text-neutral-600 mb-1">
                                  Qaytarish summasi
                                </label>
                                <div className="px-3 py-2 sm:px-2 sm:py-1.5 bg-neutral-100 rounded-xl sm:rounded-lg text-base sm:text-xs font-mono font-bold text-neutral-800 flex items-center h-[46px] sm:h-[34px] truncate">
                                  {formatMoney(retItem.totalPrice || 0)}
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Jami qaytarish xabarnomasi */}
                {totalReturnCount > 0 && (
                  <div className="p-3 bg-emerald-50 rounded-xl border border-emerald-200 text-xs text-emerald-900 flex items-center justify-between flex-wrap gap-2 animate-in fade-in">
                    <div className="flex items-center gap-1.5">
                      <Check className="w-4 h-4 text-emerald-700 shrink-0" />
                      <span>
                        Jami <strong>{totalReturnCount} ta</strong> tovar (4.1 va 4.2 bo'yicha) to'g'ridan-to'g'ri ombor zaxirasiga qo'shiladi.
                      </span>
                    </div>
                    {totalReturnValue > 0 && (
                      <div className="font-bold text-emerald-950 font-mono">
                        Mijoz qarzi {formatMoney(totalReturnValue)} ga kamaytiriladi
                      </div>
                    )}
                  </div>
                )}
                </div>
              )}
                </div>
              )}
            </div>

            {/* SECTION 5: Hisobot Izohi */}
            <div className="space-y-2.5 sm:space-y-2 pt-4 sm:pt-3 border-t border-rose-200 sm:border-rose-100">
              <div
                role="button"
                tabIndex={0}
                onClick={() => setIsSection5Open((prev) => !prev)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setIsSection5Open((prev) => !prev);
                  }
                }}
                className="flex items-center justify-between gap-2 cursor-pointer select-none py-1 rounded-xl hover:bg-rose-50/40 transition"
              >
                <span className="text-sm sm:text-xs font-extrabold text-neutral-900 uppercase tracking-wide">
                  5. Umumiy hisobot izohi
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  {reportNote.trim() && (
                    <span className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs sm:text-[10px] font-bold">
                      Izoh kiritilgan
                    </span>
                  )}
                  {isSection5Open ? (
                    <ChevronUp className="w-5 h-5 sm:w-4 sm:h-4 text-neutral-500" />
                  ) : (
                    <ChevronDown className="w-5 h-5 sm:w-4 sm:h-4 text-neutral-500" />
                  )}
                </div>
              </div>

              {isSection5Open && (
                <textarea
                  rows={3}
                  disabled={isProductSectionLocked && isFinancialSectionLocked}
                  placeholder="Mijoz bilan suhbat natijasi, konvertatsiya kursi, qaytarilgan tovarlar yoki keyingi qadamlar..."
                  value={reportNote}
                  onChange={(e) => setReportNote(e.target.value)}
                  className="w-full px-3.5 py-2.5 sm:px-3 sm:py-2 rounded-xl border border-neutral-300 sm:border-neutral-200 text-base sm:text-xs text-neutral-900 outline-none focus:border-rose-500 animate-in fade-in duration-100"
                />
              )}
            </div>

            {/* SECTION 6: Eslatma qo'yish (Yopilmagan mijoz bilan amaliyot bajarishda) */}
            {!isClosed && (
              <div className="space-y-3 pt-4 sm:pt-3 border-t border-amber-200">
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => setIsSection6Open((prev) => !prev)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setIsSection6Open((prev) => !prev);
                    }
                  }}
                  className="flex items-center justify-between gap-2 flex-wrap cursor-pointer select-none py-1 rounded-xl hover:bg-amber-50/40 transition"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <BellRing className="w-5 h-5 sm:w-4 sm:h-4 text-amber-600 shrink-0" />
                    <span className="text-sm sm:text-xs font-extrabold text-amber-900 uppercase tracking-wide">
                      6. Eslatma qo&apos;yish (Tanlangan sanaga eslatma)
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {hasReminder && (
                      <span className="text-xs sm:text-[11px] font-bold text-amber-800 bg-amber-100 px-2.5 py-0.5 rounded-lg border border-amber-200 font-mono">
                        {formatDateDMY(reminderDate)}
                      </span>
                    )}
                    <input
                      type="checkbox"
                      checked={hasReminder}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setHasReminder(checked);
                        if (checked) {
                          setIsSection6Open(true);
                        }
                        setReminderError(null);
                      }}
                      className="w-6 h-6 sm:w-4 sm:h-4 rounded text-amber-600 focus:ring-amber-500 cursor-pointer shrink-0"
                    />
                    {isSection6Open ? (
                      <ChevronUp className="w-5 h-5 sm:w-4 sm:h-4 text-neutral-500" />
                    ) : (
                      <ChevronDown className="w-5 h-5 sm:w-4 sm:h-4 text-neutral-500" />
                    )}
                  </div>
                </div>

                {isSection6Open && (
                  <div className="space-y-3 animate-in fade-in duration-100">
                    {!hasReminder ? (
                      <div className="p-3.5 rounded-2xl bg-amber-50/70 border border-amber-200 flex items-center justify-between flex-wrap gap-2">
                        <span className="text-sm sm:text-xs font-semibold text-amber-950">
                          Kalendar va eslatmalar jadvaliga eslatma qo&apos;shish:
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setHasReminder(true);
                            setReminderError(null);
                          }}
                          className="px-4 py-2.5 sm:px-3 sm:py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-sm sm:text-xs font-bold transition cursor-pointer flex items-center gap-1.5 shadow-2xs min-h-[44px] sm:min-h-0"
                        >
                          <BellRing className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                          <span>Eslatma qo&apos;shishni yoqish</span>
                        </button>
                      </div>
                    ) : (
                      <div className="p-4 sm:p-3.5 rounded-2xl bg-amber-50/70 border border-amber-200 space-y-3 animate-in fade-in">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs sm:text-[11px] font-bold text-amber-950 mb-1">
                          Eslatma sanasi <span className="text-rose-600">*</span>
                        </label>
                        <div className="relative">
                          <Calendar className="w-4 h-4 text-amber-600 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            type="date"
                            value={reminderDate}
                            onChange={(e) => {
                              setReminderDate(e.target.value);
                              setReminderError(null);
                            }}
                            className="w-full pl-9 pr-3 py-2.5 sm:py-2 rounded-xl border border-amber-300 bg-white text-base sm:text-xs font-mono font-bold text-neutral-900 outline-none focus:border-amber-600 min-h-[46px] sm:min-h-0"
                          />
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 mt-2">
                          {[
                            { label: 'Bugun', days: 0 },
                            { label: 'Ertaga', days: 1 },
                            { label: '3 kundan keyin', days: 3 },
                            { label: '1 haftadan keyin', days: 7 },
                          ].map((preset) => {
                            const targetYmd = getDefaultReminderDate(preset.days);
                            return (
                              <button
                                key={preset.label}
                                type="button"
                                onClick={() => setReminderDate(targetYmd)}
                                className={`px-3 py-1.5 sm:px-2 sm:py-1 rounded-lg text-xs sm:text-[10px] font-bold transition cursor-pointer min-h-[36px] sm:min-h-0 ${
                                  reminderDate === targetYmd
                                    ? 'bg-amber-600 text-white'
                                    : 'bg-white border border-amber-200 text-amber-900 hover:bg-amber-100'
                                }`}
                              >
                                {preset.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs sm:text-[11px] font-bold text-amber-950 mb-1">
                          Eslatma izohi <span className="text-rose-600">*</span>
                        </label>
                        <textarea
                          rows={2}
                          placeholder="Masalan: Shu sanada to'lov qiladi yoki mahsulot bo'yicha qayta bog'lanish kerak..."
                          value={reminderNote}
                          onChange={(e) => {
                            setReminderNote(e.target.value);
                            setReminderError(null);
                          }}
                          className="w-full px-3.5 py-2.5 sm:px-3 sm:py-2 rounded-xl border border-amber-300 bg-white text-base sm:text-xs text-neutral-900 outline-none focus:border-amber-600"
                        />
                        <div className="flex flex-wrap items-center gap-1.5 mt-2 sm:mt-1.5">
                          {[
                            "To'lov qilishga va'da berdi",
                            "Qayta qo'ng'iroq qilish kerak",
                            'Yangi mahsulot buyurtma beradi',
                            'Hisob-kitobni tekshirish',
                          ].map((chip) => (
                            <button
                              key={chip}
                              type="button"
                              onClick={() =>
                                setReminderNote((prev) =>
                                  prev ? `${prev}, ${chip.toLowerCase()}` : chip
                                )
                              }
                              className="px-2.5 py-1.5 sm:px-2 sm:py-0.5 rounded-lg sm:rounded-md bg-white border border-amber-200 text-xs sm:text-[10px] font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer"
                            >
                              + {chip}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    {reminderError && (
                      <div className="p-2.5 sm:p-2 rounded-xl bg-rose-100 border border-rose-200 text-rose-800 text-sm sm:text-xs font-bold flex items-center gap-1.5">
                        <AlertCircle className="w-4 h-4 shrink-0" />
                        <span>{reminderError}</span>
                      </div>
                    )}

                    {reminderSuccessMsg && (
                      <div className="p-2.5 sm:p-2 rounded-xl bg-emerald-100 border border-emerald-200 text-emerald-800 text-sm sm:text-xs font-bold flex items-center gap-1.5">
                        <CheckCircle className="w-4 h-4 shrink-0" />
                        <span>{reminderSuccessMsg}</span>
                      </div>
                    )}

                    <div className="flex items-center justify-between flex-wrap gap-2 pt-1">
                      <span className="text-xs sm:text-[11px] text-amber-900">
                        * &quot;Hisobotni saqlash&quot; bosilganda ham ushbu eslatma avtomatik saqlanadi.
                      </span>
                      <button
                        type="button"
                        onClick={handleSaveReminderOnly}
                        className="px-3.5 py-2 sm:px-3 sm:py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-sm sm:text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shadow-2xs min-h-[42px] sm:min-h-0"
                      >
                        <BellRing className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                        <span>Eslatmani hoziroq saqlash</span>
                      </button>
                    </div>
                  </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Balance Impact Summary (Eski qarzga ta'siri va yangi holati — 6. Eslatma qo'yish pastida) */}
            {balanceImpactSummary.hasAnyPreviewActivity && (
              <div className="p-4 rounded-2xl border border-indigo-200 bg-gradient-to-br from-indigo-50/80 via-white to-emerald-50/40 space-y-3 sm:space-y-2.5 shadow-2xs">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 sm:w-7 sm:h-7 rounded-lg bg-indigo-100 text-indigo-700 flex items-center justify-center shrink-0">
                      <Calculator className="w-4 h-4" />
                    </div>
                    <span className="text-sm sm:text-sm font-extrabold text-neutral-900">
                      Mijoz qarziga ta&apos;siri va yangi holat
                    </span>
                  </div>
                  <span
                    className={`px-2.5 py-1 sm:px-2 sm:py-0.5 rounded-md text-xs sm:text-[11px] font-bold font-mono border ${
                      balanceImpactSummary.totalNetDebtDelta > 0
                        ? 'bg-rose-100 text-rose-800 border-rose-200'
                        : balanceImpactSummary.totalNetDebtDelta < 0
                        ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                        : 'bg-neutral-100 text-neutral-700 border-neutral-200'
                    }`}
                  >
                    Jami o&apos;zgarish:{' '}
                    {balanceImpactSummary.totalNetDebtDelta > 0
                      ? `+${formatMoney(balanceImpactSummary.totalNetDebtDelta)}`
                      : balanceImpactSummary.totalNetDebtDelta < 0
                      ? `-${formatMoney(Math.abs(balanceImpactSummary.totalNetDebtDelta))}`
                      : '0 $'}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {/* Eski (Hozirgi) holat */}
                  <div className="p-3 sm:p-2.5 rounded-xl bg-white border border-neutral-200 flex items-center justify-between gap-2">
                    <span className="text-xs sm:text-[11px] font-semibold text-neutral-600">
                      Hozirgi (eski) holat:
                    </span>
                    <span
                      className={`text-sm sm:text-sm font-extrabold font-mono ${
                        currentClientDebt > 0
                          ? 'text-rose-700'
                          : currentClientAdvance > 0
                          ? 'text-emerald-700'
                          : 'text-neutral-700'
                      }`}
                    >
                      {currentClientDebt > 0
                        ? `${formatMoney(currentClientDebt)} (Qarz)`
                        : currentClientAdvance > 0
                        ? `${formatMoney(currentClientAdvance)} (Avans)`
                        : '0 $'}
                    </span>
                  </div>

                  {/* Yangi holat (saqlangandan keyin) */}
                  <div
                    className={`p-3 sm:p-2.5 rounded-xl border flex items-center justify-between gap-2 ${
                      balanceImpactSummary.projectedDebt > 0
                        ? 'bg-rose-50/70 border-rose-200'
                        : 'bg-emerald-50/80 border-emerald-200'
                    }`}
                  >
                    <span className="text-xs sm:text-[11px] font-bold text-neutral-800">
                      Yangi holat (saqlangandan keyin):
                    </span>
                    <span
                      className={`text-sm sm:text-sm font-extrabold font-mono ${
                        balanceImpactSummary.projectedDebt > 0
                          ? 'text-rose-800'
                          : 'text-emerald-800'
                      }`}
                    >
                      {balanceImpactSummary.projectedDebt > 0
                        ? `${formatMoney(balanceImpactSummary.projectedDebt)} (Qarzdorlik)`
                        : balanceImpactSummary.projectedAdvance > 0
                        ? `${formatMoney(balanceImpactSummary.projectedAdvance)} (Haqdorlik / Avans)`
                        : "0 $ (Qarz to'liq yopildi)"}
                    </span>
                  </div>
                </div>

                {/* Tafsilotlar */}
                <div className="p-3 sm:p-2.5 rounded-xl bg-white/90 border border-indigo-100 space-y-1.5 sm:space-y-1 text-xs sm:text-[11px]">
                  {(balanceImpactSummary.newFinAmt > 0 || balanceImpactSummary.oldFinAmt > 0) && (
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="text-neutral-600 font-medium">
                        Moliyaviy amaliyot (qarz to&apos;lovi):
                        {balanceImpactSummary.oldFinAmt > 0 && (
                          <span className="text-neutral-400 font-mono ml-1">
                            (avval saqlangan: {formatMoney(balanceImpactSummary.oldFinAmt)})
                          </span>
                        )}
                      </span>
                      <span
                        className={`font-mono font-bold ${
                          balanceImpactSummary.finDebtDelta < 0
                            ? 'text-emerald-700'
                            : balanceImpactSummary.finDebtDelta > 0
                            ? 'text-rose-700'
                            : 'text-neutral-600'
                        }`}
                      >
                        {balanceImpactSummary.oldFinAmt > 0
                          ? balanceImpactSummary.finDebtDelta === 0
                            ? `${formatMoney(balanceImpactSummary.newFinAmt)} (o'zgarishsiz)`
                            : `${formatMoney(balanceImpactSummary.newFinAmt)} (${balanceImpactSummary.finDebtDelta > 0 ? `+${formatMoney(balanceImpactSummary.finDebtDelta)}` : `-${formatMoney(Math.abs(balanceImpactSummary.finDebtDelta))}`} qarzga ta'sir)`
                          : `-${formatMoney(balanceImpactSummary.newFinAmt)}`}
                      </span>
                    </div>
                  )}

                  {(balanceImpactSummary.hasFormDeliveredProducts ||
                    balanceImpactSummary.hasSavedProducts) && (
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="text-neutral-600 font-medium">
                        Berilgan mahsulot ({formatMoney(balanceImpactSummary.newProdTotalValue)}
                        {balanceImpactSummary.newProdPaidAmt > 0
                          ? `, to'landi: ${formatMoney(balanceImpactSummary.newProdPaidAmt)}`
                          : ''}
                        ):
                        {balanceImpactSummary.hasSavedProducts && (
                          <span className="text-neutral-400 font-mono ml-1">
                            (avvalgi qarz ta&apos;siri:{' '}
                            {balanceImpactSummary.oldProdNetDebtEffect >= 0
                              ? `+${formatMoney(balanceImpactSummary.oldProdNetDebtEffect)}`
                              : `-${formatMoney(Math.abs(balanceImpactSummary.oldProdNetDebtEffect))}`}
                            )
                          </span>
                        )}
                      </span>
                      <span
                        className={`font-mono font-bold ${
                          balanceImpactSummary.prodDebtDelta > 0
                            ? 'text-rose-700'
                            : balanceImpactSummary.prodDebtDelta < 0
                            ? 'text-emerald-700'
                            : 'text-neutral-600'
                        }`}
                      >
                        {balanceImpactSummary.hasSavedProducts
                          ? balanceImpactSummary.prodDebtDelta === 0
                            ? "0 $ (o'zgarishsiz)"
                            : balanceImpactSummary.prodDebtDelta > 0
                            ? `+${formatMoney(balanceImpactSummary.prodDebtDelta)}`
                            : `-${formatMoney(Math.abs(balanceImpactSummary.prodDebtDelta))}`
                          : balanceImpactSummary.newProdNetDebtEffect > 0
                          ? `+${formatMoney(balanceImpactSummary.newProdNetDebtEffect)}`
                          : balanceImpactSummary.newProdNetDebtEffect < 0
                          ? `-${formatMoney(Math.abs(balanceImpactSummary.newProdNetDebtEffect))}`
                          : "0 $ (to'liq to'landi)"}
                      </span>
                    </div>
                  )}

                  {balanceImpactSummary.returnVal > 0 && (
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="text-neutral-600 font-medium">Qaytarilgan mahsulot:</span>
                      <span className="font-mono font-bold text-emerald-700">
                        -{formatMoney(balanceImpactSummary.returnVal)}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            )}
          </form>

          {/* Sticky Footer with Validation Errors & Large Action Buttons */}
          <div className="shrink-0 px-4 py-3 sm:px-6 sm:py-3.5 bg-white border-t-2 sm:border-t border-rose-200 shadow-[0_-6px_20px_rgba(0,0,0,0.08)] space-y-2.5">
            {/* Validation errors & warnings */}
            {(deliveryValidation.errors.length > 0 || deliveryValidation.warnings.length > 0 || submitError) && (
              <div className="space-y-1.5 max-h-28 overflow-y-auto">
                {deliveryValidation.warnings.map((w, idx) => (
                  <div
                    key={`warn_${idx}`}
                    className="p-2.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs font-semibold flex items-start gap-2"
                  >
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <span>{w}</span>
                  </div>
                ))}
                {(submitError ? [submitError] : []).concat(
                  deliveryValidation.errors.filter((e) => e !== submitError)
                ).map((err, idx) => (
                  <div
                    key={`err_${idx}`}
                    className="p-2.5 rounded-xl bg-rose-50 border border-rose-300 text-rose-800 text-xs font-bold flex items-start gap-2"
                  >
                    <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                    <span>{err}</span>
                  </div>
                ))}
              </div>
            )}

            {/* Modal Actions */}
            <div className="flex flex-col sm:flex-row sm:items-end sm:justify-end gap-2">
              <div className="grid grid-cols-2 sm:flex sm:items-end gap-2 w-full sm:w-auto">
                <div
                  className={`flex flex-col gap-1.5 ${
                    isClosed
                      ? isAgentClosedReadOnly && !onQuickReopen
                        ? 'col-span-2 sm:col-span-1'
                        : 'col-span-2 sm:col-span-1 order-2 sm:order-1'
                      : 'col-span-2 sm:col-span-1 order-3 sm:order-1'
                  }`}
                >
                  <button
                    type="button"
                    onClick={handleOpenNakladnoy}
                    className="w-full px-3.5 py-2.5 sm:py-1.5 rounded-xl border border-neutral-800 bg-neutral-900 hover:bg-black active:bg-neutral-950 text-white text-sm sm:text-xs font-bold shadow-2xs transition cursor-pointer min-h-[44px] sm:min-h-[34px] flex items-center justify-center gap-1.5"
                    title="Yopishdan oldin amallarni nakladnoy (yuk xati) holatida ko'rish"
                  >
                    <FileText className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
                    <span className="truncate">Nakladnoy holatida ko&apos;rish</span>
                  </button>
                  <button
                    type="button"
                    onClick={onClose}
                    className="w-full px-3.5 py-2.5 sm:py-1.5 rounded-xl border border-neutral-300 sm:border-neutral-200 text-sm sm:text-xs font-bold sm:font-semibold text-neutral-700 hover:bg-neutral-50 cursor-pointer min-h-[46px] sm:min-h-[34px]"
                  >
                    {isAgentClosedReadOnly ? 'Yopish' : 'Bekor qilish'}
                  </button>
                </div>

                {isAgentClosedReadOnly ? (
                  onQuickReopen ? (
                    <button
                      type="button"
                      onClick={() => onQuickReopen(planItem.id)}
                      className="px-4 py-2.5 sm:py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 active:bg-emerald-900 text-white text-sm sm:text-xs font-extrabold shadow-xs transition cursor-pointer min-h-[48px] sm:min-h-[40px] flex items-center justify-center gap-1.5"
                    >
                      <Lock className="w-4 h-4 shrink-0" />
                      <span>Qayta ochish</span>
                    </button>
                  ) : null
                ) : isClosed ? (
                  <button
                    type="submit"
                    form="execute-plan-form"
                    disabled={deliveryValidation.errors.length > 0}
                    className="px-4 py-2.5 sm:py-2 rounded-xl bg-indigo-700 hover:bg-indigo-800 active:bg-indigo-900 disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm sm:text-xs font-extrabold shadow-xs transition cursor-pointer min-h-[48px] sm:min-h-[40px] flex items-center justify-center gap-1.5"
                  >
                    <CheckCircle className="w-4 h-4 shrink-0" />
                    <span>O&apos;zgarishlarni bazaga saqlash</span>
                  </button>
                ) : (
                  <>
                    <button
                      type="submit"
                      form="execute-plan-form"
                      disabled={deliveryValidation.errors.length > 0}
                      className="px-3 sm:px-4 py-2.5 sm:py-2 rounded-xl bg-rose-700 hover:bg-rose-800 active:bg-rose-900 disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm sm:text-xs font-extrabold shadow-xs transition cursor-pointer min-h-[48px] sm:min-h-[40px] flex items-center justify-center gap-1.5 order-1 sm:order-2"
                    >
                      <CheckCircle className="w-4 h-4 shrink-0" />
                      <span className="truncate">
                        {isEditingSoldProducts || isEditingFinancialAction || hasExistingFinancialAction || hasExistingSoldProducts
                          ? "O'zgarishlarni saqlash"
                          : 'Hisobotni saqlash'}
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={deliveryValidation.errors.length > 0}
                      onClick={() => executeSaveReport(true)}
                      className="px-3 sm:px-4 py-2.5 sm:py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 active:bg-emerald-900 disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm sm:text-xs font-extrabold shadow-xs transition cursor-pointer min-h-[48px] sm:min-h-[40px] flex items-center justify-center gap-1.5 order-2 sm:order-3"
                      title="Hisobotni saqlash va ushbu mijoz rejasini bir vaqtda yakunlab yopish (agar amal bajarildi belgilanmagan bo'lsa, bajarilmasdan yopiladi)"
                    >
                      <Lock className="w-4 h-4 shrink-0" />
                      <span className="truncate">
                        {isEditingSoldProducts || isEditingFinancialAction || hasExistingFinancialAction || hasExistingSoldProducts
                          ? 'Saqlash va yopish'
                          : 'Saqlash va yopish'}
                      </span>
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* O'chirish / Bekor qilish tasdiqlash modali */}
      {confirmDeleteAction && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-60 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150"
        >
          <div className="bg-white rounded-3xl max-w-md w-full p-5 sm:p-6 shadow-2xl border border-rose-100 space-y-4">
            <div className="flex items-center gap-3 text-rose-700">
              <div className="w-11 h-11 rounded-2xl bg-rose-50 flex items-center justify-center border border-rose-200 shrink-0">
                <AlertTriangle className="w-5 h-5 text-rose-700" />
              </div>
              <div>
                <h3 className="text-base font-bold font-display text-neutral-900">
                  {confirmDeleteAction.title}
                </h3>
                <p className="text-xs text-neutral-600 mt-0.5 leading-relaxed">
                  {confirmDeleteAction.description}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setConfirmDeleteAction(null)}
                className="px-4 py-2 rounded-xl border border-neutral-200 text-xs font-semibold text-neutral-700 hover:bg-neutral-50 min-h-[40px] cursor-pointer"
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
                className="px-4 py-2 rounded-xl bg-rose-700 hover:bg-rose-800 text-white text-xs font-bold shadow-xs min-h-[40px] flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{confirmDeleteAction.confirmLabel}</span>
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Minimal Yuk xati / Nakladnoy Preview Modal (matching RejaYukXatiSection format) */}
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
              {/* Minimal Header: Doc number + X only */}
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

              {/* Document Body: Exact RejaYukXatiSection format */}
              <div className="flex-1 min-h-0 p-4 sm:p-6 overflow-y-auto overscroll-contain space-y-5 bg-white text-neutral-950">
                {/* Top: Doc number + Sana + Mijoz nomi */}
                <div className="border-2 border-black bg-neutral-50 px-4 py-3 rounded-lg space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-300 pb-1.5">
                    <span className="text-sm sm:text-base font-extrabold tracking-wide text-black">
                      YUK XATI № <span className="font-mono">{nakladnoyPreview.docNumber}</span>
                    </span>
                    <span className="text-xs sm:text-sm font-bold text-black">
                      Sana: <span className="font-mono">{nakladnoyPreview.dateFormatted}</span>
                    </span>
                  </div>
                  <div className="text-sm sm:text-base font-extrabold text-black">
                    Mijoz: {nakladnoyPreview.clientName}
                  </div>
                </div>

                {/* Table 1: Products */}
                <div className="space-y-1.5">
                  <h3 className="text-xs sm:text-sm font-extrabold uppercase tracking-wide text-black">
                    1. Mahsulotlar
                  </h3>
                  <div className="overflow-x-auto border border-black rounded-lg">
                    <table className="w-full text-left text-xs border-collapse min-w-[540px]">
                      <thead className="bg-neutral-900 text-white border-b border-black">
                        <tr>
                          <th className="py-2 px-2.5 text-center border-r border-black w-10">№</th>
                          <th className="py-2 px-2.5 border-r border-black">Mahsulot nomi</th>
                          <th className="py-2 px-2.5 text-center border-r border-black">Dona</th>
                          <th className="py-2 px-2.5 text-right border-r border-black">Dona narxi</th>
                          <th className="py-2 px-2.5 text-right">Umumiy narx</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-black">
                        {nakladnoyPreview.products.length > 0 ? (
                          nakladnoyPreview.products.map((p) => (
                            <tr key={p.index} className="hover:bg-neutral-50">
                              <td className="py-2 px-2.5 text-center font-mono font-bold border-r border-black">
                                {p.index}
                              </td>
                              <td className="py-2 px-2.5 font-medium border-r border-black leading-snug">
                                {p.standardName}
                              </td>
                              <td className="py-2 px-2.5 text-center font-mono border-r border-black whitespace-nowrap">
                                {p.qtyDisplay}
                              </td>
                              <td className="py-2 px-2.5 text-right font-mono border-r border-black whitespace-nowrap">
                                {formatMoney(p.unitPrice)}
                              </td>
                              <td className="py-2 px-2.5 text-right font-mono font-bold whitespace-nowrap">
                                {formatMoney(p.baseTotal)}
                              </td>
                            </tr>
                          ))
                        ) : (
                          <tr>
                            <td
                              colSpan={5}
                              className="py-4 px-3 text-center text-neutral-500 italic"
                            >
                              Ushbu kunda mahsulot berilmagan
                            </td>
                          </tr>
                        )}
                      </tbody>
                      {nakladnoyPreview.products.length > 0 && (
                        <tfoot className="bg-neutral-200 border-t-2 border-black font-extrabold text-black">
                          <tr>
                            <td className="py-2 px-2.5 border-r border-black" />
                            <td className="py-2 px-2.5 border-r border-black">JAMI:</td>
                            <td className="py-2 px-2.5 border-r border-black" />
                            <td className="py-2 px-2.5 border-r border-black" />
                            <td className="py-2 px-2.5 text-right font-mono whitespace-nowrap">
                              {formatMoney(nakladnoyPreview.totalBasePrice)}
                            </td>
                          </tr>
                          {nakladnoyPreview.totalDiscountAmount > 0 && (
                            <>
                              <tr className="bg-neutral-100 border-t border-black">
                                <td className="py-2 px-2.5 border-r border-black" />
                                <td className="py-2 px-2.5 border-r border-black">Chegirma:</td>
                                <td className="py-2 px-2.5 border-r border-black" />
                                <td className="py-2 px-2.5 border-r border-black" />
                                <td className="py-2 px-2.5 text-right font-mono text-rose-700 whitespace-nowrap">
                                  -{formatMoney(nakladnoyPreview.totalDiscountAmount)}
                                </td>
                              </tr>
                              <tr className="bg-neutral-100 border-t border-black">
                                <td className="py-2 px-2.5 border-r border-black" />
                                <td className="py-2 px-2.5 border-r border-black">
                                  YAKUNIY SUMMA:
                                </td>
                                <td className="py-2 px-2.5 border-r border-black" />
                                <td className="py-2 px-2.5 border-r border-black" />
                                <td className="py-2 px-2.5 text-right font-mono whitespace-nowrap">
                                  {formatMoney(nakladnoyPreview.totalDiscountedPrice)}
                                </td>
                              </tr>
                            </>
                          )}
                        </tfoot>
                      )}
                    </table>
                  </div>
                </div>

                {/* Table 2 (optional): Returned Products */}
                {nakladnoyPreview.returnedProducts.length > 0 && (
                  <div className="space-y-1.5">
                    <h3 className="text-xs sm:text-sm font-extrabold uppercase tracking-wide text-black">
                      2. Qaytgan mahsulotlar
                    </h3>
                    <div className="overflow-x-auto border border-black rounded-lg">
                      <table className="w-full text-left text-xs border-collapse min-w-[540px]">
                        <thead className="bg-neutral-900 text-white border-b border-black">
                          <tr>
                            <th className="py-2 px-2.5 text-center border-r border-black w-10">№</th>
                            <th className="py-2 px-2.5 border-r border-black">Mahsulot nomi</th>
                            <th className="py-2 px-2.5 text-center border-r border-black">Soni</th>
                            <th className="py-2 px-2.5 text-right border-r border-black">Har biri narxi</th>
                            <th className="py-2 px-2.5 text-right">Umumiy narxi</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-black">
                          {nakladnoyPreview.returnedProducts.map((r) => (
                            <tr key={r.index} className="hover:bg-neutral-50">
                              <td className="py-2 px-2.5 text-center font-mono font-bold border-r border-black">
                                {r.index}
                              </td>
                              <td className="py-2 px-2.5 font-medium border-r border-black leading-snug">
                                {r.standardName}
                              </td>
                              <td className="py-2 px-2.5 text-center font-mono border-r border-black whitespace-nowrap">
                                {r.qtyDisplay}
                              </td>
                              <td className="py-2 px-2.5 text-right font-mono border-r border-black whitespace-nowrap">
                                {formatMoney(r.unitPrice)}
                              </td>
                              <td className="py-2 px-2.5 text-right font-mono font-bold whitespace-nowrap">
                                {formatMoney(r.totalPrice)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                        <tfoot className="bg-neutral-200 border-t-2 border-black font-extrabold text-black">
                          <tr>
                            <td className="py-2 px-2.5 border-r border-black" />
                            <td className="py-2 px-2.5 border-r border-black">JAMI QAYTGAN:</td>
                            <td className="py-2 px-2.5 border-r border-black" />
                            <td className="py-2 px-2.5 border-r border-black" />
                            <td className="py-2 px-2.5 text-right font-mono whitespace-nowrap">
                              {formatMoney(nakladnoyPreview.totalReturnedPrice)}
                            </td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  </div>
                )}

                {/* Table 2/3: Payments */}
                <div className="space-y-1.5">
                  <h3 className="text-xs sm:text-sm font-extrabold uppercase tracking-wide text-black">
                    {nakladnoyPreview.returnedProducts.length > 0 ? '3' : '2'}. To&apos;lovlar
                  </h3>
                  <div className="overflow-x-auto border border-black rounded-lg">
                    <table className="w-full text-left text-xs border-collapse min-w-[420px]">
                      <thead className="bg-neutral-900 text-white border-b border-black">
                        <tr>
                          <th className="py-2 px-2.5 text-center border-r border-black w-10">№</th>
                          <th className="py-2 px-2.5 border-r border-black">To&apos;lov turi</th>
                          <th className="py-2 px-2.5 text-right">To&apos;lov summasi</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-black">
                        {nakladnoyPreview.payments.length > 0 ? (
                          nakladnoyPreview.payments.map((pay) => (
                            <tr key={pay.index} className="hover:bg-neutral-50">
                              <td className="py-2 px-2.5 text-center font-mono font-bold border-r border-black">
                                {pay.index}
                              </td>
                              <td className="py-2 px-2.5 font-medium border-r border-black">
                                {pay.typeLabel}
                              </td>
                              <td className="py-2 px-2.5 text-right font-mono font-bold whitespace-nowrap">
                                {pay.amountUzs && pay.amountUzs > 0
                                  ? `${formatMoney(pay.amount)} (${formatNumber(pay.amountUzs)} so'm)`
                                  : formatMoney(pay.amount)}
                              </td>
                            </tr>
                          ))
                        ) : (
                          <tr>
                            <td
                              colSpan={3}
                              className="py-4 px-3 text-center text-neutral-500 italic"
                            >
                              Ushbu kunda to&apos;lov qilinmagan
                            </td>
                          </tr>
                        )}
                      </tbody>
                      {nakladnoyPreview.payments.length > 0 && (
                        <tfoot className="bg-neutral-200 border-t-2 border-black font-extrabold text-black">
                          <tr>
                            <td className="py-2 px-2.5 border-r border-black" />
                            <td className="py-2 px-2.5 border-r border-black">JAMI TO&apos;LOV:</td>
                            <td className="py-2 px-2.5 text-right font-mono whitespace-nowrap">
                              {formatMoney(nakladnoyPreview.totalPayments)}
                            </td>
                          </tr>
                        </tfoot>
                      )}
                    </table>
                  </div>
                </div>

                {/* Bottom: Qoldiq */}
                <div
                  className={`border-2 border-black rounded-lg px-4 py-3 flex items-center justify-between gap-2 ${
                    nakladnoyPreview.currentDebt > 0 ? 'bg-rose-50' : 'bg-emerald-50'
                  }`}
                >
                  <span className="text-sm sm:text-base font-extrabold text-black">Qoldiq:</span>
                  <span className="text-sm sm:text-base font-mono font-extrabold text-black">
                    {nakladnoyPreview.currentDebt > 0
                      ? formatMoney(nakladnoyPreview.currentDebt)
                      : '0 USD'}
                  </span>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
};
