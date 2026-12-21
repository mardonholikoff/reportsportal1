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
  AlertTriangle,
  Eye,
  EyeOff,
  History,
  FileSpreadsheet,
  PackageCheck,
  Languages,
} from 'lucide-react';
import { WarehouseProduct } from '../types';
import { storageService } from '../services/storage';
import { formatWarehouseStock, calculateProfitMargin } from '../utils/format';
import { buildWarehouseChronologyMap, ProductChronologyResult } from '../utils/warehouseChronology';
import { exportWarehouseInventoryToXLSX } from '../utils/excelExport';
import { ProductDeliveryHistoryModal } from './ProductDeliveryHistoryModal';
import { WarehouseSecondaryNamesModal } from './WarehouseSecondaryNamesModal';
import { StickyTableWrapper } from './StickyTableWrapper';
import { matchesWarehouseProductSearch } from '../utils/searchMatch';
import { requestExportVariant } from '../utils/exportVariantPrompt';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { OFFLINE_READ_ONLY_MESSAGE, guardOfflineMutation } from '../utils/offlineGuard';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  products: WarehouseProduct[];
  onEditProduct: (product: WarehouseProduct) => void;
  onDeleteProduct: (id: string) => void;
  onOpenIntakeModal: () => void;
  onOpenInflowsModal?: () => void;
}

export const WarehouseInventoryModal: React.FC<Props> = ({
  isOpen,
  onClose,
  products,
  onEditProduct,
  onDeleteProduct,
  onOpenIntakeModal,
  onOpenInflowsModal,
}) => {
  const isOnline = useOnlineStatus();
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedBrand, setSelectedBrand] = useState('all');
  const [snapshotDate, setSnapshotDate] = useState<string>('');
  const [confirmDeleteProduct, setConfirmDeleteProduct] = useState<WarehouseProduct | null>(null);
  const [selectedProductForHistory, setSelectedProductForHistory] = useState<WarehouseProduct | null>(null);
  const [isSecondaryNamesOpen, setIsSecondaryNamesOpen] = useState(false);
  const [showAllPrices, setShowAllPrices] = useState(false);
  const [revealedPriceIds, setRevealedPriceIds] = useState<Record<string, boolean>>({});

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
      const matchesSearch = matchesWarehouseProductSearch(p, searchQuery);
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

  const handleExportWarehouseExcel = async () => {
    if (isExportingExcel || filteredProducts.length === 0) return;
    const variant = await requestExportVariant({ actionLabel: "Ombor zaxirasi (Excel)" });
    if (!variant) return;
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
        nameVariant: variant,
      });
    } finally {
      setIsExportingExcel(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-0 sm:p-2.5 overflow-hidden overscroll-contain bg-neutral-900/65 backdrop-blur-xs animate-in fade-in duration-150">
      <div
        className="relative w-full h-[100dvh] sm:h-full max-w-full sm:max-w-[98vw] sm:max-h-[97dvh] bg-white rounded-none sm:rounded-3xl shadow-2xl border-0 sm:border sm:border-rose-100 overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-3 sm:px-6 py-2.5 sm:py-4 bg-gradient-to-r from-neutral-900 to-neutral-800 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-3 shrink-0">
          <div className="flex items-center justify-between gap-2 min-w-0">
            <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
              <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-xl sm:rounded-2xl bg-white/10 flex items-center justify-center text-white border border-white/20 shadow-xs shrink-0">
                <Warehouse className="w-4 h-4 sm:w-5 sm:h-5 stroke-[2.2]" />
              </div>
              <div className="min-w-0">
                <h2 className="text-sm sm:text-lg font-bold font-display tracking-tight text-white flex items-center gap-1.5 sm:gap-2 truncate">
                  <span className="truncate">Ombordagi mahsulotlar zaxirasi</span>
                  <span className="text-[10px] sm:text-xs bg-white/20 text-white px-1.5 sm:px-2 py-0.5 rounded-full font-mono shrink-0">
                    {products.length} ta
                  </span>
                </h2>
                <p className="hidden sm:block text-xs text-neutral-300">
                  Omborga kiritilgan barcha mahsulotlar va sana bo'yicha zaxira tahlili
                </p>
              </div>
            </div>
            <button
              onClick={onClose}
              type="button"
              className="sm:hidden w-8 h-8 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition cursor-pointer shrink-0"
              aria-label="Yopish"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap justify-start sm:justify-end">
            <button
              type="button"
              disabled={!isOnline}
              onClick={() => {
                if (guardOfflineMutation('Ikkilamchi nomlarni tahrirlash')) return;
                setIsSecondaryNamesOpen(true);
              }}
              className="flex items-center gap-1 bg-white/10 hover:bg-white/20 text-white px-2.5 sm:px-3 py-1.5 rounded-xl text-[11px] sm:text-xs font-bold transition border border-white/20 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              title={
                !isOnline
                  ? OFFLINE_READ_ONLY_MESSAGE
                  : 'Barcha ombor mahsulotlari uchun 2-variant ikkilamchi nomlarni tahrirlash va saqlash'
              }
            >
              <Languages className="w-3.5 h-3.5 text-amber-300" />
              <span>Ikkilamchi nomlar</span>
            </button>
            {onOpenInflowsModal && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenInflowsModal();
                }}
                className="flex items-center gap-1 bg-white/10 hover:bg-white/20 text-white px-2.5 sm:px-3 py-1.5 rounded-xl text-[11px] sm:text-xs font-bold transition border border-white/20 cursor-pointer"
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
              className="flex items-center gap-1 bg-teal-600 hover:bg-teal-700 disabled:opacity-50 text-white px-2.5 sm:px-3 py-1.5 rounded-xl text-[11px] sm:text-xs font-bold transition shadow-xs cursor-pointer"
              title="Barcha ko'rinayotgan mahsulotlarni qoldig'i bilan Excel (.xlsx) faylga yuklab olish"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>{isExportingExcel ? 'Yuklanmoqda...' : 'Excel (.xlsx)'}</span>
            </button>
            <button
              disabled={!isOnline}
              title={!isOnline ? OFFLINE_READ_ONLY_MESSAGE : 'Yangi kirim'}
              onClick={() => {
                if (guardOfflineMutation('Omborga yangi mahsulot kiritish')) return;
                onClose();
                onOpenIntakeModal();
              }}
              className="flex items-center gap-1 bg-emerald-600 hover:bg-emerald-700 text-white px-2.5 sm:px-3 py-1.5 rounded-xl text-[11px] sm:text-xs font-bold transition shadow-xs cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <PackagePlus className="w-3.5 h-3.5" />
              <span>Yangi kirim</span>
            </button>
            <button
              onClick={onClose}
              type="button"
              className="hidden sm:flex w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 text-white items-center justify-center transition cursor-pointer"
              aria-label="Yopish"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Unified Scrollable Body (Filter bar + Table scroll smoothly together on mobile/tablet) */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain flex flex-col bg-neutral-50/40">
        {/* Filter and KPI bar */}
        <div className="p-2.5 sm:p-4 bg-neutral-50 border-b border-neutral-200 space-y-2 sm:space-y-3 shrink-0">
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

        {/* Content Table */}
        <div className="p-2.5 sm:p-5 sm:flex-1 sm:min-h-0 sm:overflow-y-auto sm:overscroll-contain">
          {filteredProducts.length === 0 ? (
            <div className="text-center py-12 text-neutral-500 space-y-3 bg-white rounded-2xl border border-neutral-200">
              <Package className="w-12 h-12 text-neutral-300 mx-auto" />
              <div className="text-sm font-semibold">Mahsulot topilmadi</div>
              <p className="text-xs text-neutral-400 max-w-sm mx-auto">
                Omborga yangi mahsulot kiritish uchun &quot;Yangi kirim&quot; tugmasini bosing.
              </p>
            </div>
          ) : (
            <div className="rounded-2xl border border-black bg-white overflow-hidden shadow-xs">
              <StickyTableWrapper maxHeightClassName="max-h-[68dvh] sm:max-h-[65vh]">
                <table className="w-full min-w-[1080px] text-left text-xs border-collapse">
                  <thead className="bg-rose-50 text-neutral-900 text-[11px] font-bold uppercase tracking-wide sticky top-0 z-20">
                    <tr>
                      <th className="py-3 px-2.5 w-11 text-center border-b-2 border-r border-black bg-rose-50">
                        №
                      </th>
                      <th className="py-3 px-3 w-32 border-b-2 border-r border-black bg-rose-50">
                        Mahsulot brendi
                      </th>
                      <th className="sticky left-0 z-30 bg-rose-50 shadow-[2px_0_5px_-2px_rgba(0,0,0,0.22)] py-3 px-3 min-w-[170px] sm:min-w-[210px] border-b-2 border-r border-black">
                        Nomi
                      </th>
                      <th className="py-3 px-3 min-w-[130px] border-b-2 border-r border-black bg-rose-50">
                        Marka
                      </th>
                      <th className="py-3 px-3 text-right min-w-[155px] border-b-2 border-r border-black">
                        {snapshotDate ? `${snapshotDate} dagi qoldiq` : 'Hozirgi qoldiq'}
                      </th>
                      <th className="py-3 px-3 text-right min-w-[165px] border-b-2 border-r border-black">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <span>Sotib olish</span>
                          <button
                            type="button"
                            onClick={() => setShowAllPrices((prev) => !prev)}
                            className="p-0.5 rounded text-indigo-700 hover:bg-rose-100 transition cursor-pointer"
                            title={showAllPrices ? 'Barcha narxlarni yashirish' : "Barcha narxlarni ko'rish"}
                          >
                            {showAllPrices ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                          </button>
                        </div>
                      </th>
                      <th className="py-3 px-3 text-right min-w-[155px] border-b-2 border-r border-black">
                        Kirim narx
                      </th>
                      <th className="py-3 px-3 text-center w-[210px] border-b-2 border-r border-black">
                        Tarix va harakat
                      </th>
                      <th className="py-3 px-2.5 text-center w-20 border-b-2 border-black">
                        O&apos;chirish
                      </th>
                    </tr>
                  </thead>
                  <tbody className="bg-white divide-y divide-black">
                    {filteredProducts.map((p, idx) => {
                      const chron = chronologyMap.get(p.id);
                      const snap = snapshotDate && chron ? chron.getStockAtDate(snapshotDate) : null;
                      const stockInfo = snap
                        ? { primary: snap.primaryFormatted, secondary: snap.secondaryFormatted }
                        : chron
                        ? chron.currentFormatted
                        : formatWarehouseStock(p);
                      const pieces = snap ? snap.pieces : chron ? chron.currentPieces : p.totalPieces || 0;
                      const costPerPiece =
                        p.pricingUnitType === 'package' && (p.piecesPerPackage || 1) > 1
                          ? (p.price || 0) / (p.piecesPerPackage || 1)
                          : p.price || 0;
                      const rowStockValue = Math.round(pieces * costPerPiece * 100) / 100;
                      const marginInfo = calculateProfitMargin(p);
                      const isPriceVisible = showAllPrices || Boolean(revealedPriceIds[p.id]);
                      const minSellingVal =
                        p.minSellingPrice !== undefined ? p.minSellingPrice : p.price || 0;

                      return (
                        <tr
                          key={p.id}
                          onClick={() => setSelectedProductForHistory(p)}
                          className="border-b border-black even:bg-neutral-50/70 hover:bg-rose-50/50 transition cursor-pointer"
                          title="Mahsulot sotuvlari va harakat xronologiyasini ko'rish uchun bosing"
                        >
                          {/* 1. Tartib raqam */}
                          <td className="py-2.5 px-2.5 text-center font-mono text-neutral-500 border-b border-r border-black align-top">
                            {idx + 1}
                          </td>

                          {/* 2. Mahsulot brendi */}
                          <td className="py-2.5 px-3 border-b border-r border-black align-top">
                            <span className="inline-block text-[11px] font-bold text-rose-800 bg-rose-50 px-2 py-0.5 rounded-md border border-rose-200 uppercase tracking-wider">
                              {p.brand || 'Umumiy'}
                            </span>
                          </td>

                          {/* 3. Mahsulot nomi */}
                          <td
                            className={`sticky left-0 z-10 shadow-[2px_0_5px_-2px_rgba(0,0,0,0.16)] py-2.5 px-3 border-b border-r border-black align-top ${
                              idx % 2 === 1 ? 'bg-neutral-50' : 'bg-white'
                            }`}
                          >
                            <div className="font-bold text-neutral-900 text-xs sm:text-[13px] flex items-center gap-1.5 group">
                              <span className="group-hover:text-rose-700 transition">{p.name}</span>
                              <History className="w-3.5 h-3.5 text-rose-600 opacity-60 shrink-0" />
                            </div>
                            {p.notes && (
                              <div className="mt-0.5 text-[10.5px] text-neutral-500 italic leading-snug">
                                Izoh: {p.notes}
                              </div>
                            )}
                          </td>

                          {/* 4. Marka */}
                          <td className="py-2.5 px-3 border-b border-r border-black align-top">
                            <div className="flex flex-wrap gap-1 text-[11px] text-neutral-800">
                              {p.mark1 ? (
                                <span className="font-medium bg-neutral-100 border border-neutral-200 px-1.5 py-0.5 rounded font-mono">
                                  {p.mark1}
                                </span>
                              ) : (
                                <span className="text-neutral-400">—</span>
                              )}
                              {p.mark2 && (
                                <span className="font-medium bg-neutral-100 border border-neutral-200 px-1.5 py-0.5 rounded font-mono">
                                  {p.mark2}
                                </span>
                              )}
                              {p.extraMarks &&
                                p.extraMarks.map((em, emIdx) => (
                                  <span
                                    key={emIdx}
                                    className="font-medium bg-neutral-100 border border-neutral-200 px-1.5 py-0.5 rounded font-mono"
                                  >
                                    {em}
                                  </span>
                                ))}
                            </div>
                          </td>

                          {/* 5. Hozirgi qoldiq */}
                          <td className="py-2.5 px-3 text-right border-b border-r border-black align-top">
                            <span
                              className={`font-extrabold text-xs sm:text-sm font-mono tabular-nums block ${
                                snapshotDate ? 'text-teal-900' : 'text-emerald-800'
                              }`}
                            >
                              {stockInfo.primary}
                            </span>
                            {stockInfo.secondary && (
                              <span className="text-[10.5px] text-neutral-500 font-medium block">
                                {stockInfo.secondary}
                              </span>
                            )}
                            {snap && (
                              <span className="text-[10px] text-teal-800 font-semibold block mt-0.5 font-mono">
                                Sotilgan: {snap.soldUpToDatePieces} dona
                              </span>
                            )}
                          </td>

                          {/* 6. Sotib olish (birlik narxi + eng kam sotilish) */}
                          <td
                            className="py-2.5 px-3 text-right border-b border-r border-black align-top"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {isPriceVisible ? (
                              <div className="space-y-1">
                                {p.price > 0 ? (
                                  <div>
                                    <span className="font-bold font-mono text-neutral-900 tabular-nums">
                                      {p.price.toLocaleString()} USD
                                    </span>
                                    <span className="text-[10px] text-neutral-500 block">
                                      / 1{' '}
                                      {p.pricingUnitType === 'package' && p.packageUnitName
                                        ? p.packageUnitName
                                        : p.pieceUnitName || 'dona'}
                                    </span>
                                  </div>
                                ) : (
                                  <span className="text-[10px] font-medium text-amber-800 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200 inline-block">
                                    Narxsiz
                                  </span>
                                )}
                                <div className="pt-0.5 border-t border-neutral-200/70 text-[10.5px]">
                                  <span className="text-indigo-700 font-semibold">Min sotilish: </span>
                                  <span className="font-bold font-mono text-indigo-900 tabular-nums">
                                    {minSellingVal.toLocaleString()} USD
                                  </span>
                                  {marginInfo.hasCost && (
                                    <span
                                      className={`ml-1 inline-flex items-center px-1 py-0.2 rounded font-mono font-bold text-[9.5px] border ${
                                        marginInfo.marginPercent >= 0
                                          ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                          : 'bg-rose-50 text-rose-800 border-rose-200'
                                      }`}
                                    >
                                      {marginInfo.marginPercent >= 0 ? '+' : ''}
                                      {marginInfo.marginPercent.toFixed(1)}%
                                    </span>
                                  )}
                                </div>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => toggleProductPriceVisibility(p.id)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-neutral-100 hover:bg-neutral-200 text-neutral-700 font-semibold text-[11px] border border-neutral-200 cursor-pointer"
                              >
                                <Eye className="w-3 h-3 text-neutral-600" />
                                <span>Ko&apos;rish</span>
                              </button>
                            )}
                          </td>

                          {/* 7. Kirim narx (jami kirim va qoldiq qiymati) */}
                          <td
                            className="py-2.5 px-3 text-right border-b border-r border-black align-top"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {isPriceVisible ? (
                              p.price > 0 ? (
                                <div className="space-y-0.5">
                                  <div className="font-extrabold font-mono text-neutral-900 tabular-nums">
                                    {p.totalSum.toLocaleString()} USD
                                  </div>
                                  <div className="text-[10px] text-emerald-700 font-mono font-semibold">
                                    Qoldiq: {rowStockValue.toLocaleString()} USD
                                  </div>
                                </div>
                              ) : (
                                <span className="text-[10.5px] text-amber-800 font-medium">
                                  Narx belgilanmagan
                                </span>
                              )
                            ) : (
                              <span className="text-xs text-neutral-400 font-mono">•••</span>
                            )}
                          </td>

                          {/* 8. Tarix va harakat */}
                          <td
                            className="py-2.5 px-2.5 text-center border-b border-r border-black align-top"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="flex items-center justify-center gap-1 flex-wrap">
                              <button
                                type="button"
                                onClick={() => toggleProductPriceVisibility(p.id)}
                                className={`p-1.5 rounded-lg border transition cursor-pointer ${
                                  isPriceVisible
                                    ? 'bg-neutral-800 text-white border-neutral-800'
                                    : 'bg-amber-50 hover:bg-amber-100 text-amber-900 border-amber-200'
                                }`}
                                title="Narxni ko'rish / yashirish"
                              >
                                {isPriceVisible ? (
                                  <EyeOff className="w-3.5 h-3.5" />
                                ) : (
                                  <Eye className="w-3.5 h-3.5" />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => setSelectedProductForHistory(p)}
                                className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-bold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg transition cursor-pointer"
                                title="Mahsulot topshirilish va harakat tarixini ko'rish"
                              >
                                <History className="w-3.5 h-3.5" />
                                <span>Tarix</span>
                              </button>
                              <button
                                type="button"
                                disabled={!isOnline}
                                onClick={() => {
                                  if (guardOfflineMutation('Mahsulotni tahrirlash')) return;
                                  onEditProduct(p);
                                }}
                                className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-bold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                                title={!isOnline ? OFFLINE_READ_ONLY_MESSAGE : 'Mahsulotni tahrirlash'}
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                                <span>Tahrir</span>
                              </button>
                            </div>
                          </td>

                          {/* 9. O'chirish */}
                          <td
                            className="py-2.5 px-2.5 text-center border-b border-black align-top"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              disabled={!isOnline}
                              onClick={() => {
                                if (guardOfflineMutation("Mahsulotni o'chirish")) return;
                                setConfirmDeleteProduct(p);
                              }}
                              className="p-1.5 text-neutral-500 hover:text-rose-700 hover:bg-rose-50 border border-transparent hover:border-rose-200 rounded-lg transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                              title={!isOnline ? OFFLINE_READ_ONLY_MESSAGE : "Ombordan o'chirish"}
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot className="bg-neutral-100 border-t-2 border-black font-bold text-xs">
                    <tr>
                      <td
                        colSpan={4}
                        className="py-2.5 px-3 text-right text-neutral-800 uppercase border-r border-black"
                      >
                        JAMI ({filteredProducts.length} xil mahsulot):
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-extrabold text-emerald-900 border-r border-black whitespace-nowrap">
                        {totalInventoryPieces.toLocaleString()} dona
                      </td>
                      <td className="py-2.5 px-3 text-right text-neutral-500 border-r border-black">
                        —
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-extrabold text-neutral-900 border-r border-black whitespace-nowrap">
                        {showAllPrices ? `${totalInventorySum.toLocaleString()} USD` : '•••'}
                      </td>
                      <td colSpan={2} className="py-2.5 px-3"></td>
                    </tr>
                  </tfoot>
                </table>
              </StickyTableWrapper>
            </div>
          )}
        </div>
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
        {confirmDeleteProduct && isOnline && (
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

        {/* Ikkilamchi nomlar modali */}
        <WarehouseSecondaryNamesModal
          isOpen={isSecondaryNamesOpen && isOnline}
          onClose={() => setIsSecondaryNamesOpen(false)}
          products={products}
        />
      </div>
    </div>
  );
};
