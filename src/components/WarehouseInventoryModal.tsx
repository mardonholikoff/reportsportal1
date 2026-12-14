import React, { useState, useMemo } from 'react';
import {
  X,
  Warehouse,
  Search,
  Package,
  Calendar,
  Trash2,
  PackagePlus,
  Edit3,
  TrendingUp,
  AlertTriangle,
  Eye,
  EyeOff,
  History,
  FileSpreadsheet,
  PackageCheck,
  Check,
  DollarSign,
  Save,
} from 'lucide-react';
import { WarehouseProduct } from '../types';
import { storageService } from '../services/storage';
import { formatWarehouseStock, calculateProfitMargin } from '../utils/format';
import { sanitizeDecimalInputStr } from '../utils/inputSanitizers';
import { buildWarehouseChronologyMap, ProductChronologyResult } from '../utils/warehouseChronology';
import { exportWarehouseInventoryToXLSX } from '../utils/excelExport';
import { ProductDeliveryHistoryModal } from './ProductDeliveryHistoryModal';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  products: WarehouseProduct[];
  onEditProduct: (product: WarehouseProduct) => void;
  onDeleteProduct: (id: string) => void;
  onUpdateMinSellingPrice?: (
    id: string,
    minSellingPrice: number,
    minSellingPricingUnitType?: 'piece' | 'package'
  ) => void;
  onBulkUpdateMinSellingPrices?: (
    updates: Array<{
      id: string;
      minSellingPrice: number;
      minSellingPricingUnitType?: 'piece' | 'package';
    }>
  ) => Promise<void> | void;
  onOpenIntakeModal: () => void;
  onOpenInflowsModal?: () => void;
}

export const WarehouseInventoryModal: React.FC<Props> = ({
  isOpen,
  onClose,
  products,
  onEditProduct,
  onDeleteProduct,
  onUpdateMinSellingPrice,
  onBulkUpdateMinSellingPrices,
  onOpenIntakeModal,
  onOpenInflowsModal,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedBrand, setSelectedBrand] = useState('all');
  const [snapshotDate, setSnapshotDate] = useState<string>('');
  const [confirmDeleteProduct, setConfirmDeleteProduct] = useState<WarehouseProduct | null>(null);
  const [selectedProductForHistory, setSelectedProductForHistory] = useState<WarehouseProduct | null>(null);
  const [showAllPrices, setShowAllPrices] = useState(false);
  const [revealedPriceIds, setRevealedPriceIds] = useState<Record<string, boolean>>({});
  const [editingMinPriceId, setEditingMinPriceId] = useState<string | null>(null);
  const [editingMinPriceStr, setEditingMinPriceStr] = useState<string>('');
  const [editingMinPriceUnit, setEditingMinPriceUnit] = useState<'piece' | 'package'>('piece');
  const [isBulkPriceMode, setIsBulkPriceMode] = useState(false);
  const [bulkDrafts, setBulkDrafts] = useState<
    Record<string, { priceStr: string; unitType: 'piece' | 'package' }>
  >({});
  const [batchOpType, setBatchOpType] = useState<'add_usd' | 'sub_usd' | 'add_pct' | 'sub_pct' | 'set_usd'>('add_usd');
  const [batchOpValue, setBatchOpValue] = useState<string>('');
  const [isSavingBulkPrices, setIsSavingBulkPrices] = useState(false);

  const formatYMD = (d: Date): string => {
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  };

  const todayYmd = useMemo(() => formatYMD(new Date()), []);
  const yesterdayYmd = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    return formatYMD(d);
  }, []);
  const firstDayOfMonthYmd = useMemo(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
  }, []);

  const toggleProductPriceVisibility = (id: string) => {
    setRevealedPriceIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const chronologyMap = useMemo(() => {
    if (!isOpen) return new Map<string, ProductChronologyResult>();
    const plans = storageService.getDailyPlans() || [];
    const clients = storageService.getClients() || [];
    return buildWarehouseChronologyMap(products, plans, clients);
  }, [isOpen, products]);

  const uniqueBrands = useMemo(() => {
    const set = new Set<string>();
    products.forEach((p) => {
      if (p.brand) set.add(p.brand);
    });
    return Array.from(set);
  }, [products]);

  const filteredProducts = useMemo(() => {
    return products.filter((p) => {
      const q = searchQuery.toLowerCase().trim();
      const matchesSearch =
        !q ||
        p.name.toLowerCase().includes(q) ||
        p.brand.toLowerCase().includes(q) ||
        p.mark1.toLowerCase().includes(q) ||
        (p.mark2 && p.mark2.toLowerCase().includes(q));

      const matchesBrand = selectedBrand === 'all' || p.brand === selectedBrand;
      return matchesSearch && matchesBrand;
    });
  }, [products, searchQuery, selectedBrand]);

  const totalInventorySum = useMemo(() => {
    return filteredProducts.reduce((acc, p) => {
      const chron = chronologyMap.get(p.id);
      const snap = snapshotDate && chron ? chron.getStockAtDate(snapshotDate) : null;
      const pieces = snap ? snap.pieces : chron ? chron.currentPieces : p.totalPieces || 0;
      const costPerPiece =
        p.pricingUnitType === 'package' && (p.piecesPerPackage || 1) > 1
          ? (p.price || 0) / (p.piecesPerPackage || 1)
          : p.price || 0;
      return acc + Math.round(pieces * costPerPiece * 100) / 100;
    }, 0);
  }, [filteredProducts, snapshotDate, chronologyMap]);

  const totalInventoryPieces = useMemo(() => {
    return filteredProducts.reduce((acc, p) => {
      const chron = chronologyMap.get(p.id);
      const snap = snapshotDate && chron ? chron.getStockAtDate(snapshotDate) : null;
      return acc + (snap ? snap.pieces : chron ? chron.currentPieces : p.totalPieces || 0);
    }, 0);
  }, [filteredProducts, snapshotDate, chronologyMap]);

  const [isExportingExcel, setIsExportingExcel] = useState(false);

  const getProductCurrentMinPrice = (p: WarehouseProduct): number =>
    p.minSellingPrice !== undefined ? p.minSellingPrice : p.price || 0;

  const getProductCurrentMinUnit = (p: WarehouseProduct): 'piece' | 'package' => {
    const hasPkg = Boolean(p.packageUnitName && p.packageUnitName.trim());
    const u = p.minSellingPricingUnitType || p.pricingUnitType || 'piece';
    return u === 'package' && hasPkg ? 'package' : 'piece';
  };

  const startSingleMinPriceEdit = (p: WarehouseProduct) => {
    setEditingMinPriceId(p.id);
    setEditingMinPriceStr(String(getProductCurrentMinPrice(p)));
    setEditingMinPriceUnit(getProductCurrentMinUnit(p));
    setRevealedPriceIds((prev) => ({ ...prev, [p.id]: true }));
  };

  const saveSingleMinPriceEdit = (p: WarehouseProduct) => {
    if (!onUpdateMinSellingPrice) return;
    const val = parseFloat(editingMinPriceStr);
    const cleanVal = !isNaN(val) && val >= 0 ? Math.round(val * 100) / 100 : 0;
    onUpdateMinSellingPrice(p.id, cleanVal, editingMinPriceUnit);
    setEditingMinPriceId(null);
  };

  const enterBulkPriceMode = () => {
    const initialDrafts: Record<string, { priceStr: string; unitType: 'piece' | 'package' }> = {};
    products.forEach((p) => {
      initialDrafts[p.id] = {
        priceStr: String(getProductCurrentMinPrice(p)),
        unitType: getProductCurrentMinUnit(p),
      };
    });
    setBulkDrafts(initialDrafts);
    setEditingMinPriceId(null);
    setShowAllPrices(true);
    setIsBulkPriceMode(true);
  };

  const exitBulkPriceMode = () => {
    setIsBulkPriceMode(false);
    setBulkDrafts({});
    setBatchOpValue('');
  };

  const applyBatchAdjustmentToFiltered = () => {
    const num = parseFloat(batchOpValue);
    if (isNaN(num) || num < 0) return;

    setBulkDrafts((prev) => {
      const next = { ...prev };
      filteredProducts.forEach((p) => {
        const curDraft = next[p.id] || {
          priceStr: String(getProductCurrentMinPrice(p)),
          unitType: getProductCurrentMinUnit(p),
        };
        const base = Math.max(0, parseFloat(curDraft.priceStr) || 0);
        let updated = base;
        if (batchOpType === 'add_usd') updated = base + num;
        else if (batchOpType === 'sub_usd') updated = Math.max(0, base - num);
        else if (batchOpType === 'add_pct') updated = base * (1 + num / 100);
        else if (batchOpType === 'sub_pct') updated = Math.max(0, base * (1 - num / 100));
        else if (batchOpType === 'set_usd') updated = num;
        next[p.id] = {
          ...curDraft,
          priceStr: String(Math.round(updated * 100) / 100),
        };
      });
      return next;
    });
  };

  const changedBulkUpdates = useMemo(() => {
    if (!isBulkPriceMode) return [];
    const list: Array<{
      id: string;
      minSellingPrice: number;
      minSellingPricingUnitType: 'piece' | 'package';
    }> = [];
    products.forEach((p) => {
      const d = bulkDrafts[p.id];
      if (!d) return;
      const parsed = parseFloat(d.priceStr);
      if (d.priceStr.trim() === '' || isNaN(parsed) || parsed < 0) return;
      const clean = Math.round(parsed * 100) / 100;
      const curPrice = getProductCurrentMinPrice(p);
      const curUnit = getProductCurrentMinUnit(p);
      if (clean !== curPrice || d.unitType !== curUnit) {
        list.push({
          id: p.id,
          minSellingPrice: clean,
          minSellingPricingUnitType: d.unitType,
        });
      }
    });
    return list;
  }, [isBulkPriceMode, bulkDrafts, products]);

  const handleSaveBulkPrices = async () => {
    if (!onBulkUpdateMinSellingPrices || changedBulkUpdates.length === 0 || isSavingBulkPrices) {
      return;
    }
    setIsSavingBulkPrices(true);
    try {
      await onBulkUpdateMinSellingPrices(changedBulkUpdates);
      exitBulkPriceMode();
    } finally {
      setIsSavingBulkPrices(false);
    }
  };

  const handleExportWarehouseExcel = async () => {
    if (isExportingExcel || filteredProducts.length === 0) return;
    setIsExportingExcel(true);
    try {
      const filterParts: string[] = [];
      if (selectedBrand !== 'all') filterParts.push(`Brend: ${selectedBrand}`);
      if (searchQuery.trim()) filterParts.push(`Qidiruv: "${searchQuery.trim()}"`);
      await exportWarehouseInventoryToXLSX({
        products: filteredProducts,
        chronologyMap,
        snapshotDate,
        includeCostPrices: true,
        includeMinSellingPrice: true,
        filterSummary: filterParts.join(', '),
        compactExport: true,
      });
    } finally {
      setIsExportingExcel(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-1 sm:p-2.5 overflow-hidden bg-neutral-900/65 backdrop-blur-xs animate-in fade-in duration-150">
      <div
        className="relative w-full h-full max-w-[98vw] max-h-[97vh] bg-white rounded-2xl sm:rounded-3xl shadow-2xl border border-rose-100 overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-4 bg-gradient-to-r from-neutral-900 to-neutral-800 text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-white/10 flex items-center justify-center text-white border border-white/20 shadow-xs">
              <Warehouse className="w-5 h-5 stroke-[2.2]" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold font-display tracking-tight text-white flex items-center gap-2">
                <span>Ombordagi mahsulotlar zaxirasi</span>
                <span className="text-xs bg-white/20 text-white px-2 py-0.5 rounded-full font-mono">
                  {products.length} ta
                </span>
              </h2>
              <p className="text-xs text-neutral-300">
                Omborga kiritilgan barcha mahsulotlar va sana bo'yicha zaxira tahlili
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap justify-end">
            {onOpenInflowsModal && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenInflowsModal();
                }}
                className="flex items-center gap-1.5 bg-white/10 hover:bg-white/20 text-white px-3 py-1.5 rounded-xl text-xs font-bold transition border border-white/20 cursor-pointer"
                title="Omborga kirimlar: dastlabki kiritilganlar, keyingi kirimlar va qaytishlar"
              >
                <PackageCheck className="w-3.5 h-3.5 text-emerald-300" />
                <span>Omborga kirimlar</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleExportWarehouseExcel}
              disabled={isExportingExcel || filteredProducts.length === 0}
              className="flex items-center gap-1.5 bg-teal-600 hover:bg-teal-700 disabled:opacity-50 text-white px-3 py-1.5 rounded-xl text-xs font-bold transition shadow-xs cursor-pointer"
              title="Barcha ko'rinayotgan mahsulotlarni qoldig'i bilan Excel (.xlsx) faylga yuklab olish"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>{isExportingExcel ? 'Yuklanmoqda...' : 'Excelga yuklash (.xlsx)'}</span>
            </button>
            <button
              onClick={() => {
                onClose();
                onOpenIntakeModal();
              }}
              className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 rounded-xl text-xs font-bold transition shadow-xs cursor-pointer"
            >
              <PackagePlus className="w-3.5 h-3.5" />
              <span>Yangi kirim</span>
            </button>
            <button
              onClick={onClose}
              type="button"
              className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Filter and KPI bar */}
        <div className="p-4 bg-neutral-50 border-b border-neutral-200 space-y-3 shrink-0">
          <div className="flex flex-col sm:flex-row gap-3 items-center justify-between">
            <div className="flex flex-1 items-center gap-2 w-full sm:w-auto">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Mahsulot nomi yoki brend bo'yicha qidirish..."
                  className="w-full pl-9 pr-3 py-2 bg-white rounded-xl border border-neutral-300 text-xs sm:text-sm focus:outline-neutral-800"
                />
              </div>

              {uniqueBrands.length > 0 && (
                <select
                  value={selectedBrand}
                  onChange={(e) => setSelectedBrand(e.target.value)}
                  className="px-3 py-2 bg-white rounded-xl border border-neutral-300 text-xs font-medium focus:outline-neutral-800"
                >
                  <option value="all">Barcha brendlar ({uniqueBrands.length})</option>
                  {uniqueBrands.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="flex items-center gap-2 flex-wrap shrink-0 text-xs font-semibold">
              {onBulkUpdateMinSellingPrices && products.length > 0 && (
                <button
                  type="button"
                  onClick={() => (isBulkPriceMode ? exitBulkPriceMode() : enterBulkPriceMode())}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl border font-bold transition cursor-pointer shadow-2xs ${
                    isBulkPriceMode
                      ? 'bg-emerald-700 text-white border-emerald-700'
                      : 'bg-indigo-50 hover:bg-indigo-100 text-indigo-900 border-indigo-200'
                  }`}
                  title="Bazadagi barcha mahsulotlarning eng kam sotilish narxlarini cheklovsiz ommaviy o'zgartirish"
                >
                  <DollarSign className="w-3.5 h-3.5" />
                  <span>
                    {isBulkPriceMode
                      ? 'Ommaviy narxlashdan chiqish'
                      : "Sotilish narxlarini o'zgartirish"}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setShowAllPrices((prev) => !prev)}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl border font-bold transition cursor-pointer shadow-2xs ${
                  showAllPrices
                    ? 'bg-indigo-700 text-white border-indigo-700'
                    : 'bg-white hover:bg-indigo-50 text-indigo-900 border-indigo-200'
                }`}
                title={
                  showAllPrices
                    ? 'Kirim va minimal sotilish narxlarini yashirish'
                    : "Kirim va minimal sotilish narxlarini ko'rsatish"
                }
              >
                {showAllPrices ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                <span>{showAllPrices ? 'Narxlarni yashirish' : "Narxlarni ko'rish"}</span>
              </button>

              <div className="px-3 py-1.5 rounded-xl bg-white border border-neutral-200 shadow-2xs">
                <span className="text-neutral-500 mr-1.5">
                  {snapshotDate ? `${snapshotDate} dagi qoldiq:` : 'Joriy qoldiq:'}
                </span>
                <span className="text-emerald-900 font-bold font-mono">{totalInventoryPieces.toLocaleString()} dona</span>
              </div>
              {showAllPrices && (
                <div className="px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 shadow-2xs">
                  <span className="text-emerald-700 mr-1.5">Jami qiymat:</span>
                  <span className="font-bold font-mono">{totalInventorySum.toLocaleString()} USD</span>
                </div>
              )}
            </div>
          </div>

          {isBulkPriceMode && onBulkUpdateMinSellingPrices && (
            <div className="p-3 rounded-2xl bg-indigo-50/90 border border-indigo-300 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs">
              <div className="space-y-1">
                <div className="font-extrabold text-indigo-950 flex items-center gap-1.5">
                  <DollarSign className="w-4 h-4 text-indigo-700" />
                  <span>
                    Barcha mahsulotlarning eng kam sotilish narxlarini tahrirlash (cheklovsiz)
                  </span>
                </div>
                <p className="text-[11px] text-indigo-800">
                  Har bir mahsulot narxini alohida yozing yoki filtrdagi {filteredProducts.length} ta mahsulotga birdaniga qo&apos;llang.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={batchOpType}
                  onChange={(e) => setBatchOpType(e.target.value as any)}
                  className="px-2.5 py-1.5 rounded-xl border border-indigo-300 bg-white text-indigo-950 font-bold outline-none"
                >
                  <option value="add_usd">+ Qo&apos;shish (USD)</option>
                  <option value="sub_usd">- Kamaytirish (USD)</option>
                  <option value="add_pct">+ Oshirish (%)</option>
                  <option value="sub_pct">- Kamaytirish (%)</option>
                  <option value="set_usd">= Aniq narx (USD)</option>
                </select>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={batchOpValue}
                  onChange={(e) =>
                    setBatchOpValue(
                      sanitizeDecimalInputStr(e.target.value, { max: 1_000_000_000, maxDecimals: 2 })
                    )
                  }
                  placeholder="Qiymat..."
                  className="w-24 px-2.5 py-1.5 rounded-xl border border-indigo-300 bg-white font-mono font-bold text-neutral-900 outline-none focus:border-indigo-600"
                />
                <button
                  type="button"
                  disabled={!batchOpValue.trim() || filteredProducts.length === 0}
                  onClick={applyBatchAdjustmentToFiltered}
                  className="px-3 py-1.5 rounded-xl bg-white hover:bg-indigo-100 disabled:opacity-50 text-indigo-900 border border-indigo-300 font-bold transition cursor-pointer"
                >
                  {filteredProducts.length} tasiga qo&apos;llash
                </button>
                <button
                  type="button"
                  disabled={changedBulkUpdates.length === 0 || isSavingBulkPrices}
                  onClick={handleSaveBulkPrices}
                  className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:bg-neutral-300 disabled:cursor-not-allowed text-white font-bold shadow-xs transition cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>
                    {isSavingBulkPrices
                      ? 'Saqlanmoqda...'
                      : `Barchasini saqlash (${changedBulkUpdates.length} ta)`}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={exitBulkPriceMode}
                  className="px-3 py-1.5 rounded-xl bg-white hover:bg-neutral-100 text-neutral-700 border border-neutral-300 font-semibold cursor-pointer"
                >
                  Bekor qilish
                </button>
              </div>
            </div>
          )}

          {/* Sana bo'yicha ombor qoldig'ini ko'rish paneli */}
          <div className="p-2.5 rounded-2xl bg-teal-50/70 border border-teal-200 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-bold text-teal-950 flex items-center gap-1.5">
                <Calendar className="w-4 h-4 text-teal-700" />
                <span>Ma'lum bir sanadagi ombor qoldig'ini ko'rish:</span>
              </span>
              <input
                type="date"
                value={snapshotDate}
                onChange={(e) => setSnapshotDate(e.target.value)}
                className="px-2.5 py-1 rounded-xl border border-teal-300 bg-white font-mono font-bold text-teal-950 outline-none focus:border-teal-600"
              />
              <button
                type="button"
                onClick={() => setSnapshotDate('')}
                className={`px-2.5 py-1 rounded-lg font-bold transition cursor-pointer ${
                  !snapshotDate
                    ? 'bg-teal-800 text-white shadow-2xs'
                    : 'bg-white text-teal-900 border border-teal-200 hover:bg-teal-100'
                }`}
              >
                Hozirgi (Joriy)
              </button>
              <button
                type="button"
                onClick={() => setSnapshotDate(yesterdayYmd)}
                className={`px-2.5 py-1 rounded-lg font-bold transition cursor-pointer ${
                  snapshotDate === yesterdayYmd
                    ? 'bg-teal-800 text-white shadow-2xs'
                    : 'bg-white text-teal-900 border border-teal-200 hover:bg-teal-100'
                }`}
              >
                Kecha
              </button>
              <button
                type="button"
                onClick={() => setSnapshotDate(firstDayOfMonthYmd)}
                className={`px-2.5 py-1 rounded-lg font-bold transition cursor-pointer ${
                  snapshotDate === firstDayOfMonthYmd
                    ? 'bg-teal-800 text-white shadow-2xs'
                    : 'bg-white text-teal-900 border border-teal-200 hover:bg-teal-100'
                }`}
              >
                Oy boshi ({firstDayOfMonthYmd})
              </button>
            </div>
            {snapshotDate && (
              <div className="text-[11px] font-bold text-teal-900 bg-white px-2.5 py-1 rounded-xl border border-teal-200">
                Tanlangan sana: <span className="font-mono text-teal-800">{snapshotDate}</span> yakunidagi qoldiq ko'rsatilmoqda
              </div>
            )}
          </div>
        </div>

        {/* Content Table / Cards */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6">
          {filteredProducts.length === 0 ? (
            <div className="text-center py-12 text-neutral-500 space-y-3">
              <Package className="w-12 h-12 text-neutral-300 mx-auto" />
              <div className="text-sm font-semibold">Mahsulot topilmadi</div>
              <p className="text-xs text-neutral-400 max-w-sm mx-auto">
                Omborga yangi mahsulot kiritish uchun "Yangi kirim" tugmasini bosing.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredProducts.map((p) => (
                <div
                  key={p.id}
                  onClick={() => setSelectedProductForHistory(p)}
                  className="bg-white rounded-2xl border border-neutral-200/90 p-4 shadow-2xs hover:border-rose-300 hover:shadow-xs transition cursor-pointer"
                  title="Mahsulotning bazaga kiritilgandagi sonini (Bosh qoldiqni) o'zgartirish va xronologiyasini ko'rish uchun bosing"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-neutral-100">
                    <div>
                      <div
                        className="flex items-center gap-2 flex-wrap cursor-pointer group"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedProductForHistory(p);
                        }}
                        title="Topshirish tarixini va bosh qoldiqni ko'rish / o'zgartirish uchun bosing"
                      >
                        <span className="text-xs font-bold text-rose-800 bg-rose-50 px-2 py-0.5 rounded-md border border-rose-200 uppercase tracking-wider">
                          {p.brand}
                        </span>
                        <h4 className="text-base font-bold text-neutral-900 font-display group-hover:text-rose-700 transition flex items-center gap-1.5">
                          <span>{p.name}</span>
                          <History className="w-4 h-4 text-rose-600 opacity-70 group-hover:opacity-100 transition shrink-0" />
                        </h4>
                      </div>
                      <div className="flex items-center gap-1.5 mt-1.5 flex-wrap text-xs text-neutral-600">
                        <span className="font-medium bg-neutral-100 px-2 py-0.5 rounded-md text-neutral-800">
                          Marka 1: {p.mark1}
                        </span>
                        {p.mark2 && (
                          <span className="font-medium bg-neutral-100 px-2 py-0.5 rounded-md text-neutral-800">
                            Marka 2: {p.mark2}
                          </span>
                        )}
                        {p.extraMarks &&
                          p.extraMarks.map((em, idx) => (
                            <span
                              key={idx}
                              className="font-medium bg-neutral-100 px-2 py-0.5 rounded-md text-neutral-800"
                            >
                              {em}
                            </span>
                          ))}
                      </div>
                    </div>

                    <div
                      className="flex items-center gap-2 self-end sm:self-auto flex-wrap"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {(() => {
                        const isPriceVisible = showAllPrices || Boolean(revealedPriceIds[p.id]);
                        return (
                          <>
                            <div className="text-right mr-1">
                              {isPriceVisible ? (
                                p.price > 0 ? (
                                  <div className="text-sm font-bold font-mono text-neutral-900">
                                    {p.totalSum.toLocaleString()} USD
                                  </div>
                                ) : (
                                  <div className="text-xs font-bold text-amber-800 bg-amber-50 px-2 py-0.5 rounded border border-amber-200">
                                    Narx belgilanmagan
                                  </div>
                                )
                              ) : null}
                              <div className="text-[11px] text-neutral-500 mt-0.5">
                                {p.intakeQuantity}{' '}
                                {p.intakeUnitType === 'package' ? p.packageUnitName : p.pieceUnitName}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => toggleProductPriceVisibility(p.id)}
                              className={`flex items-center gap-1 px-2.5 py-2 text-xs font-bold rounded-xl border transition cursor-pointer ${
                                isPriceVisible
                                  ? 'bg-neutral-800 text-white border-neutral-800'
                                  : 'bg-amber-50 hover:bg-amber-100 text-amber-900 border-amber-200'
                              }`}
                              title="Kirim va eng kam sotilish narxini ko'rish / yashirish"
                            >
                              {isPriceVisible ? (
                                <EyeOff className="w-3.5 h-3.5" />
                              ) : (
                                <Eye className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </>
                        );
                      })()}
                      <button
                        type="button"
                        onClick={() => setSelectedProductForHistory(p)}
                        className="flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-xl transition cursor-pointer"
                        title="Mahsulot topshirilish va dastlabki qoldiqni ko'rish / o'zgartirish"
                      >
                        <History className="w-3.5 h-3.5" />
                        <span>Bosh qoldiq va tarix</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onEditProduct(p)}
                        className="flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-xl transition cursor-pointer"
                        title="Mahsulotni tahrirlash"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>Tahrirlash</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteProduct(p)}
                        className="p-2 text-neutral-400 hover:text-rose-600 hover:bg-rose-50 rounded-xl transition cursor-pointer"
                        title="Ombordan o'chirish"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {/* Details grid with all dimensions, initial stock, date snapshot & profit margin */}
                  {(() => {
                    const chron = chronologyMap.get(p.id);
                    const snap = snapshotDate && chron ? chron.getStockAtDate(snapshotDate) : null;
                    const stockInfo = snap
                      ? { primary: snap.primaryFormatted, secondary: snap.secondaryFormatted }
                      : chron
                      ? chron.currentFormatted
                      : formatWarehouseStock(p);
                    const marginInfo = calculateProfitMargin(p);
                    const isPriceVisible = showAllPrices || Boolean(revealedPriceIds[p.id]);

                    return (
                      <div className="space-y-2.5 pt-3">
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                          {/* 1. Ombordagi qoldiq (Hozirgi yoki tanlangan sanadagi) */}
                          <div className="col-span-2 sm:col-span-1">
                            <span
                              className={`block text-[11px] font-bold ${
                                snapshotDate ? 'text-teal-800' : 'text-neutral-600'
                              }`}
                            >
                              {snapshotDate ? `${snapshotDate} dagi qoldiq:` : 'Hozirgi qoldiq:'}
                            </span>
                            <span
                              className={`font-extrabold text-xs sm:text-sm font-mono block ${
                                snapshotDate ? 'text-teal-900' : 'text-emerald-800'
                              }`}
                            >
                              {stockInfo.primary}
                            </span>
                            <span className="text-[10px] text-neutral-500 font-medium block">
                              {stockInfo.secondary}
                            </span>
                            {snap && (
                              <span className="text-[10px] text-teal-800 font-semibold block mt-0.5">
                                Shu sanagacha sotilgan: {snap.soldUpToDatePieces} dona
                              </span>
                            )}
                          </div>

                          {/* 4. Sotib olish (kirim) narxi */}
                          <div>
                            <div className="flex items-center gap-1">
                              <span className="text-neutral-500 block text-[11px]">
                                Sotib olish (kirim):
                              </span>
                              <button
                                type="button"
                                onClick={() => toggleProductPriceVisibility(p.id)}
                                className="text-neutral-400 hover:text-neutral-800 p-0.5 rounded cursor-pointer"
                                title="Ko'rish / Yashirish"
                              >
                                {isPriceVisible ? (
                                  <EyeOff className="w-3 h-3" />
                                ) : (
                                  <Eye className="w-3 h-3" />
                                )}
                              </button>
                            </div>
                            {isPriceVisible ? (
                              p.price > 0 ? (
                                <div>
                                  <span className="font-bold font-mono text-neutral-900">
                                    {p.price.toLocaleString()} USD
                                  </span>
                                  <span className="text-[10px] text-neutral-500 block">
                                    (1{' '}
                                    {p.pricingUnitType === 'package' && p.packageUnitName
                                      ? p.packageUnitName
                                      : p.pieceUnitName || 'dona'}
                                    )
                                  </span>
                                </div>
                              ) : (
                                <span className="text-[10px] font-medium text-amber-800 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200 inline-block">
                                  Narxsiz (o'tkazilgan)
                                </span>
                              )
                            ) : (
                              <button
                                type="button"
                                onClick={() => toggleProductPriceVisibility(p.id)}
                                className="mt-0.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-neutral-100 hover:bg-neutral-200 text-neutral-700 font-semibold text-[11px] border border-neutral-200 cursor-pointer"
                              >
                                <Eye className="w-3 h-3 text-neutral-600" />
                                <span>Ko'rish</span>
                              </button>
                            )}
                          </div>

                          {/* 5. Eng kam sotilish narxi */}
                          <div onClick={(e) => e.stopPropagation()}>
                            <div className="flex items-center gap-1">
                              <span className="text-indigo-700 font-semibold block text-[11px]">
                                Eng kam sotilish:
                              </span>
                              {!isBulkPriceMode && (
                                <button
                                  type="button"
                                  onClick={() => toggleProductPriceVisibility(p.id)}
                                  className="text-indigo-400 hover:text-indigo-800 p-0.5 rounded cursor-pointer"
                                  title="Ko'rish / Yashirish"
                                >
                                  {isPriceVisible ? (
                                    <EyeOff className="w-3 h-3" />
                                  ) : (
                                    <Eye className="w-3 h-3" />
                                  )}
                                </button>
                              )}
                              {onUpdateMinSellingPrice && !isBulkPriceMode && editingMinPriceId !== p.id && (
                                <button
                                  type="button"
                                  onClick={() => startSingleMinPriceEdit(p)}
                                  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-[10px] font-bold transition cursor-pointer"
                                  title="Eng kam sotilish narxini cheklovsiz o'zgartirish"
                                >
                                  <Edit3 className="w-2.5 h-2.5" />
                                  <span>O&apos;zgartirish</span>
                                </button>
                              )}
                            </div>

                            {isBulkPriceMode ? (() => {
                              const draft = bulkDrafts[p.id] || {
                                priceStr: String(getProductCurrentMinPrice(p)),
                                unitType: getProductCurrentMinUnit(p),
                              };
                              const hasPkg = Boolean(p.packageUnitName && p.packageUnitName.trim());
                              const parsedDraft = parseFloat(draft.priceStr);
                              const isModified =
                                !isNaN(parsedDraft) &&
                                (Math.round(parsedDraft * 100) / 100 !== getProductCurrentMinPrice(p) ||
                                  draft.unitType !== getProductCurrentMinUnit(p));
                              return (
                                <div className="mt-1 space-y-1">
                                  <div className="flex items-center gap-1">
                                    <input
                                      type="number"
                                      min="0"
                                      step="any"
                                      value={draft.priceStr}
                                      onChange={(e) => {
                                        const val = sanitizeDecimalInputStr(e.target.value, {
                                          max: 1_000_000_000,
                                          maxDecimals: 2,
                                        });
                                        setBulkDrafts((prev) => ({
                                          ...prev,
                                          [p.id]: { ...draft, priceStr: val },
                                        }));
                                      }}
                                      className={`w-24 px-2 py-1 rounded-lg border text-xs font-mono font-bold bg-white outline-none ${
                                        isModified
                                          ? 'border-emerald-500 ring-1 ring-emerald-300 text-emerald-950'
                                          : 'border-indigo-300 text-indigo-950 focus:border-indigo-600'
                                      }`}
                                    />
                                    <span className="text-[10px] font-mono font-bold text-indigo-900">USD</span>
                                  </div>
                                  {hasPkg ? (
                                    <select
                                      value={draft.unitType}
                                      onChange={(e) => {
                                        const u = e.target.value as 'piece' | 'package';
                                        setBulkDrafts((prev) => ({
                                          ...prev,
                                          [p.id]: { ...draft, unitType: u },
                                        }));
                                      }}
                                      className="w-full max-w-[140px] px-1.5 py-0.5 rounded-md border border-indigo-200 bg-white text-[10px] font-semibold text-neutral-800 outline-none"
                                    >
                                      <option value="piece">1 {p.pieceUnitName || 'dona'}</option>
                                      <option value="package">1 {p.packageUnitName}</option>
                                    </select>
                                  ) : (
                                    <span className="text-[10px] text-neutral-500 block">
                                      (1 {p.pieceUnitName || 'dona'})
                                    </span>
                                  )}
                                </div>
                              );
                            })() : editingMinPriceId === p.id ? (
                              <div className="mt-1 space-y-1.5">
                                <div className="flex items-center gap-1">
                                  <input
                                    type="number"
                                    min="0"
                                    step="any"
                                    autoFocus
                                    value={editingMinPriceStr}
                                    onChange={(e) =>
                                      setEditingMinPriceStr(
                                        sanitizeDecimalInputStr(e.target.value, {
                                          max: 1_000_000_000,
                                          maxDecimals: 2,
                                        })
                                      )
                                    }
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') {
                                        e.preventDefault();
                                        saveSingleMinPriceEdit(p);
                                      } else if (e.key === 'Escape') {
                                        setEditingMinPriceId(null);
                                      }
                                    }}
                                    className="w-24 px-2 py-1 rounded-lg border border-indigo-400 text-xs font-mono font-bold text-neutral-900 bg-white outline-none focus:border-indigo-600"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => saveSingleMinPriceEdit(p)}
                                    className="p-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer"
                                    title="Saqlash"
                                  >
                                    <Check className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingMinPriceId(null)}
                                    className="p-1.5 rounded-lg bg-neutral-100 hover:bg-neutral-200 text-neutral-700 cursor-pointer"
                                    title="Bekor qilish"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                                {p.packageUnitName && p.packageUnitName.trim() ? (
                                  <select
                                    value={editingMinPriceUnit}
                                    onChange={(e) =>
                                      setEditingMinPriceUnit(e.target.value as 'piece' | 'package')
                                    }
                                    className="w-full max-w-[140px] px-1.5 py-0.5 rounded-md border border-indigo-200 bg-white text-[10px] font-semibold text-neutral-800 outline-none"
                                  >
                                    <option value="piece">1 {p.pieceUnitName || 'dona'}</option>
                                    <option value="package">1 {p.packageUnitName}</option>
                                  </select>
                                ) : (
                                  <span className="text-[10px] text-neutral-500 block">
                                    (1 {p.pieceUnitName || 'dona'})
                                  </span>
                                )}
                              </div>
                            ) : isPriceVisible ? (
                              <>
                                <span className="font-bold font-mono text-indigo-900">
                                  {(p.minSellingPrice !== undefined
                                    ? p.minSellingPrice
                                    : p.price || 0
                                  ).toLocaleString()}{' '}
                                  USD
                                </span>
                                <span className="text-[10px] text-neutral-500 block">
                                  (1{' '}
                                  {(p.minSellingPricingUnitType || p.pricingUnitType) === 'package' &&
                                  p.packageUnitName
                                    ? p.packageUnitName
                                    : p.pieceUnitName || 'dona'}
                                  )
                                </span>
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => toggleProductPriceVisibility(p.id)}
                                className="mt-0.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-800 font-semibold text-[11px] border border-indigo-200 cursor-pointer"
                              >
                                <Eye className="w-3 h-3 text-indigo-700" />
                                <span>Ko&apos;rish</span>
                              </button>
                            )}
                          </div>

                          {/* 6. Foyda marjasi */}
                          <div>
                            <span className="text-neutral-500 block text-[11px]">Foyda marjasi:</span>
                            {isPriceVisible ? (
                              marginInfo.hasCost ? (
                                <div className="mt-0.5">
                                  <span
                                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-mono font-bold text-[10.5px] border ${
                                      marginInfo.marginPercent >= 0
                                        ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                                        : 'bg-rose-100 text-rose-800 border-rose-300'
                                    }`}
                                  >
                                    <TrendingUp className="w-3 h-3" />
                                    <span>
                                      {marginInfo.marginPercent >= 0 ? `+` : ``}
                                      {marginInfo.marginPercent.toFixed(1)}%
                                    </span>
                                  </span>
                                  <span className="text-[10px] font-mono text-emerald-800 block mt-0.5">
                                    {marginInfo.profitPerPiece >= 0 ? `+` : ``}
                                    {marginInfo.profitPerPiece.toFixed(2)} USD/dona
                                  </span>
                                </div>
                              ) : (
                                <span className="text-[10.5px] text-neutral-400 italic">
                                  Tannarxsiz
                                </span>
                              )
                            ) : (
                              <span className="text-[11px] text-neutral-400 font-mono">•••</span>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })()}

                  {p.notes && (
                    <div className="mt-2.5 pt-2 border-t border-neutral-100 text-[11px] text-neutral-500 italic">
                      Izoh: {p.notes}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="p-4 bg-neutral-50 border-t border-neutral-200 flex justify-end shrink-0">
          <button
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-neutral-800 hover:bg-neutral-900 text-white text-xs font-bold transition cursor-pointer"
          >
            Yopish
          </button>
        </div>

        {/* Tasdiqlash modali: Mahsulotni ombordan o'chirish */}
        {confirmDeleteProduct && (
          <div
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-60 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150"
          >
            <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-rose-100 space-y-4">
              <div className="flex items-center gap-3 text-rose-700">
                <div className="w-12 h-12 rounded-2xl bg-rose-50 flex items-center justify-center border border-rose-200 shrink-0">
                  <Trash2 className="w-6 h-6 text-rose-700" />
                </div>
                <div>
                  <h3 className="text-base font-bold font-display text-neutral-900">
                    Mahsulotni o'chirish
                  </h3>
                  <p className="text-xs text-neutral-500">
                    Ombor zaxirasi va butun tizimdan o'chirish
                  </p>
                </div>
              </div>

              <div className="p-3.5 rounded-2xl bg-rose-50/70 border border-rose-200 text-xs text-rose-950 space-y-2">
                <p className="font-semibold text-neutral-900 text-sm">
                  Ushbu mahsulotni ombordan o'chirib yuborishga ishonchingiz komilmi?
                </p>
                <div className="p-2.5 rounded-xl bg-white border border-rose-200/80 space-y-1">
                  <div className="font-bold text-neutral-900">
                    {confirmDeleteProduct.brand} — {confirmDeleteProduct.name}
                  </div>
                  <div className="text-neutral-600 flex items-center gap-2">
                    <span>Ombor qoldig'i:</span>
                    <strong className="text-emerald-800 font-mono">
                      {confirmDeleteProduct.totalPieces.toLocaleString()} dona
                    </strong>
                    {confirmDeleteProduct.packageUnitName && (confirmDeleteProduct.piecesPerPackage || 1) > 1 && (
                      <span className="text-neutral-500">
                        ({Math.floor(confirmDeleteProduct.totalPieces / (confirmDeleteProduct.piecesPerPackage || 1))} {confirmDeleteProduct.packageUnitName})
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 text-rose-800 font-bold pt-1">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>Ushbu amal qaytarilmaydi va mahsulot butun bazadan to'liq o'chiriladi.</span>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setConfirmDeleteProduct(null)}
                  className="px-4 py-2.5 rounded-xl border border-neutral-200 text-xs font-semibold text-neutral-700 hover:bg-neutral-50 min-h-[42px] cursor-pointer"
                >
                  Bekor qilish
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const id = confirmDeleteProduct.id;
                    setConfirmDeleteProduct(null);
                    onDeleteProduct(id);
                  }}
                  className="px-5 py-2.5 rounded-xl bg-rose-700 hover:bg-rose-800 text-white text-xs font-bold shadow-xs min-h-[42px] flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>Ha, o'chirilsin</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Topshirilish tarixi modali */}
        <ProductDeliveryHistoryModal
          isOpen={Boolean(selectedProductForHistory)}
          onClose={() => setSelectedProductForHistory(null)}
          product={selectedProductForHistory}
          userRole="admin"
        />
      </div>
    </div>
  );
};
