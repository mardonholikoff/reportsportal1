import React, { useState, useMemo, useEffect } from 'react';
import { Client, DailyPlanItem, PlanActionType } from '../types';
import { formatMoney, formatDateDMY } from '../utils/format';
import { guardOfflineMutation } from '../utils/offlineGuard';
import { parseLegacyAddress } from '../utils/location';
import { sanitizeNonNegativeNumber, sanitizeTextSafe } from '../utils/inputSanitizers';
import {
  X,
  Search,
  Check,
  Calendar,
  CheckSquare,
  Square,
  MapPin,
  CreditCard,
  Package,
  FileText,
  RotateCcw,
  SlidersHorizontal,
  Clock,
  Phone,
  DollarSign,
} from 'lucide-react';

export interface PlanSelectionItem {
  clientId: string;
  plannedAction?: PlanActionType;
  plannedAmount?: number;
  planNote?: string;
}

interface SelectedClientDraft {
  plannedAction: PlanActionType;
  plannedAmount: number | '';
  planNote: string;
}

const PLANNED_ACTION_OPTIONS: { id: PlanActionType; label: string }[] = [
  { id: 'telefon qilindi', label: 'Telefon qilish' },
  { id: 'joyiga borildi', label: 'Joyiga borish' },
  { id: 'telefon qilindi + joyiga borildi', label: 'Telefon qilish va joyiga borish' },
];

interface Props {
  isOpen: boolean;
  onClose: () => void;
  clients: Client[];
  existingPlans?: DailyPlanItem[];
  onConfirmPlan: (selections: PlanSelectionItem[], planDate?: string) => void;
}

type DebtFilterType = 'all' | 'debtors' | 'no_debt';
type AdvanceFilterType = 'all' | 'creditors' | 'no_advance';

const getTodayDateStr = () => {
  const d = new Date();
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const getYesterdayDateStr = () => {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const getTomorrowDateStr = () => {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

export const CreateDailyPlanModal: React.FC<Props> = ({
  isOpen,
  onClose,
  clients,
  existingPlans = [],
  onConfirmPlan,
}) => {
  // Plan Date State (Bugun yoki boshqa kunda tuzilgan reja sanasi)
  const [planDate, setPlanDate] = useState<string>(getTodayDateStr);

  useEffect(() => {
    if (!isOpen) return;
    setPlanDate(getTodayDateStr());

    const scrollY = window.scrollY;
    const prevBodyOverflow = document.body.style.overflow;
    const prevBodyPosition = document.body.style.position;
    const prevBodyTop = document.body.style.top;
    const prevBodyWidth = document.body.style.width;
    const prevHtmlOverflow = document.documentElement.style.overflow;

    document.documentElement.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';
    document.body.style.position = 'fixed';
    document.body.style.top = `-${scrollY}px`;
    document.body.style.width = '100%';

    return () => {
      document.documentElement.style.overflow = prevHtmlOverflow;
      document.body.style.overflow = prevBodyOverflow;
      document.body.style.position = prevBodyPosition;
      document.body.style.top = prevBodyTop;
      document.body.style.width = prevBodyWidth;
      window.scrollTo(0, scrollY);
    };
  }, [isOpen]);

  // Search & Filter States
  const [search, setSearch] = useState('');
  const [selectedRegion, setSelectedRegion] = useState<string>('all');
  const [selectedDistrict, setSelectedDistrict] = useState<string>('all');
  const [debtFilter, setDebtFilter] = useState<DebtFilterType>('all');
  const [advanceFilter, setAdvanceFilter] = useState<AdvanceFilterType>('all');
  const [selectedProduct, setSelectedProduct] = useState<string>('all');
  const [showFiltersPanel, setShowFiltersPanel] = useState<boolean>(false);

  // Selected Clients and their respective plannedAction, plannedAmount, and planNote
  const [selectedClientsMap, setSelectedClientsMap] = useState<Record<string, SelectedClientDraft>>(
    {}
  );
  const [editingClientId, setEditingClientId] = useState<string | null>(null);
  const [modalDraft, setModalDraft] = useState<SelectedClientDraft>({
    plannedAction: 'joyiga borildi',
    plannedAmount: '',
    planNote: '',
  });

  // Extract unique regions
  const uniqueRegions = useMemo(() => {
    const set = new Set<string>();
    clients.forEach((c) => {
      const reg = c.region?.trim() || parseLegacyAddress(c.address).region;
      if (reg) set.add(reg);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'uz'));
  }, [clients]);

  // Extract unique districts (if region selected, only for that region)
  const uniqueDistricts = useMemo(() => {
    const set = new Set<string>();
    clients.forEach((c) => {
      const reg = c.region?.trim() || parseLegacyAddress(c.address).region;
      const dist = c.district?.trim() || parseLegacyAddress(c.address).district;
      if (dist) {
        if (selectedRegion === 'all' || reg.toLowerCase() === selectedRegion.toLowerCase()) {
          set.add(dist);
        }
      }
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'uz'));
  }, [clients, selectedRegion]);

  // Extract unique product names
  const uniqueProducts = useMemo(() => {
    const set = new Set<string>();
    clients.forEach((c) => {
      c.products.forEach((p) => {
        const pName = p.name?.trim();
        if (pName) set.add(pName);
      });
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'uz'));
  }, [clients]);

  // Filter clients based on search, region, district, debt, advance, products
  const filteredClients = useMemo(() => {
    return clients.filter((c) => {
      // 1. Text search
      if (search.trim()) {
        const q = search.toLowerCase().trim();
        const matchesName = c.name.toLowerCase().includes(q);
        const matchesContactName = (c.contactName || '').toLowerCase().includes(q);
        const matchesPhone = c.phone.toLowerCase().includes(q);
        const matchesAddress = (c.address || '').toLowerCase().includes(q);
        const matchesRegion = (c.region || '').toLowerCase().includes(q);
        const matchesDistrict = (c.district || '').toLowerCase().includes(q);
        const matchesLandmark = (c.landmark || '').toLowerCase().includes(q);
        const matchesProduct = c.products.some((p) => p.name.toLowerCase().includes(q));
        if (
          !matchesName &&
          !matchesContactName &&
          !matchesPhone &&
          !matchesAddress &&
          !matchesRegion &&
          !matchesDistrict &&
          !matchesLandmark &&
          !matchesProduct
        ) {
          return false;
        }
      }

      // 2. Viloyat yoki shahar bo'yicha filtr
      if (selectedRegion !== 'all') {
        const targetReg = selectedRegion.toLowerCase();
        const clientReg = (c.region || parseLegacyAddress(c.address).region).toLowerCase();
        if (clientReg !== targetReg && !(c.address || '').toLowerCase().includes(targetReg)) {
          return false;
        }
      }

      // 3. Tuman bo'yicha filtr
      if (selectedDistrict !== 'all') {
        const targetDist = selectedDistrict.toLowerCase();
        const clientDist = (c.district || parseLegacyAddress(c.address).district).toLowerCase();
        if (clientDist !== targetDist && !(c.address || '').toLowerCase().includes(targetDist)) {
          return false;
        }
      }

      // 4. Qarzdorlik (Debt) filter
      if (debtFilter === 'debtors' && c.currentDebt <= 0) return false;
      if (debtFilter === 'no_debt' && c.currentDebt > 0) return false;

      // 5. Haqdorlik (Advance) filter
      if (advanceFilter === 'creditors' && c.currentAdvance <= 0) return false;
      if (advanceFilter === 'no_advance' && c.currentAdvance > 0) return false;

      // 6. Mahsulotlar (Product) filter
      if (selectedProduct !== 'all') {
        const hasProd = c.products.some(
          (p) => p.name.toLowerCase() === selectedProduct.toLowerCase()
        );
        if (!hasProd) return false;
      }

      return true;
    });
  }, [clients, search, selectedRegion, selectedDistrict, debtFilter, advanceFilter, selectedProduct]);

  // Active filters counter hook - MUST be called unconditionally before any early returns
  const activeFiltersCount = useMemo(() => {
    let count = 0;
    if (selectedRegion !== 'all') count++;
    if (selectedDistrict !== 'all') count++;
    if (debtFilter !== 'all') count++;
    if (advanceFilter !== 'all') count++;
    if (selectedProduct !== 'all') count++;
    return count;
  }, [selectedRegion, selectedDistrict, debtFilter, advanceFilter, selectedProduct]);

  // Allaqachon tanlangan sanadagi (planDate) rejada bor bo'lgan mijozlar ID lari va kim tuzgani (bir kun uchun 1 marta tanlash mumkin)
  const { alreadyPlannedClientIds, alreadyPlannedInfoByClient } = useMemo(() => {
    const ids = new Set<string>();
    const infoMap = new Map<string, { agentUsername?: string; isClosed: boolean }>();
    existingPlans.forEach((p) => {
      if (!p || !p.clientId) return;
      const pDate = p.planDate || (p.createdAt ? p.createdAt.slice(0, 10) : '');
      if (pDate === planDate) {
        ids.add(p.clientId);
        const existingInfo = infoMap.get(p.clientId);
        const isClosed = Boolean(p.isClosed || p.status === 'yopildi');
        if (!existingInfo || (!existingInfo.isClosed && isClosed)) {
          infoMap.set(p.clientId, {
            agentUsername: p.agentUsername || p.createdBy,
            isClosed,
          });
        }
      }
    });
    return { alreadyPlannedClientIds: ids, alreadyPlannedInfoByClient: infoMap };
  }, [existingPlans, planDate]);

  // Sana o'zgarganda, yangi sanada allaqachon rejada bor bo'lgan mijozlarni tanlanganlar ro'yxatidan chiqaramiz
  useEffect(() => {
    setSelectedClientsMap((prev) => {
      let changed = false;
      const next = { ...prev };
      Object.keys(next).forEach((cId) => {
        if (alreadyPlannedClientIds.has(cId)) {
          delete next[cId];
          changed = true;
        }
      });
      return changed ? next : prev;
    });
  }, [alreadyPlannedClientIds]);

  // Safe early exit AFTER all hooks have executed
  if (!isOpen) return null;

  const isFilterActive = search.trim() !== '' || activeFiltersCount > 0;

  const resetAllFilters = () => {
    setSearch('');
    setSelectedRegion('all');
    setSelectedDistrict('all');
    setDebtFilter('all');
    setAdvanceFilter('all');
    setSelectedProduct('all');
  };

  const selectedCount = Object.keys(selectedClientsMap).length;

  const openClientActionModal = (id: string) => {
    if (alreadyPlannedClientIds.has(id)) return;
    const clientObj = clients.find((c) => c.id === id);
    const existing = selectedClientsMap[id];
    setModalDraft(
      existing
        ? { ...existing }
        : {
            plannedAction: 'joyiga borildi',
            plannedAmount: clientObj && clientObj.currentDebt > 0 ? clientObj.currentDebt : '',
            planNote: '',
          }
    );
    setEditingClientId(id);
  };

  const handleSaveClientActionModal = () => {
    if (!editingClientId) return;
    setSelectedClientsMap((prev) => ({
      ...prev,
      [editingClientId]: { ...modalDraft },
    }));
    setEditingClientId(null);
  };

  const handleCancelClientActionModal = () => {
    setEditingClientId(null);
  };

  const toggleSelect = (id: string) => {
    if (alreadyPlannedClientIds.has(id)) return;
    setSelectedClientsMap((prev) => {
      const copy = { ...prev };
      if (id in copy) {
        delete copy[id];
        return copy;
      }
      return copy;
    });
    if (!(id in selectedClientsMap)) {
      openClientActionModal(id);
    }
  };

  const selectAllFiltered = () => {
    setSelectedClientsMap((prev) => {
      const copy = { ...prev };
      filteredClients.forEach((c) => {
        if (!alreadyPlannedClientIds.has(c.id) && !(c.id in copy)) {
          copy[c.id] = {
            plannedAction: 'joyiga borildi',
            plannedAmount: c.currentDebt > 0 ? c.currentDebt : '',
            planNote: '',
          };
        }
      });
      return copy;
    });
  };

  const clearAllSelected = () => {
    setSelectedClientsMap({});
  };

  const handleUpdateAction = (id: string, plannedAction: PlanActionType) => {
    setSelectedClientsMap((prev) => ({
      ...prev,
      [id]: {
        ...(prev[id] || { plannedAction: 'joyiga borildi', plannedAmount: '', planNote: '' }),
        plannedAction,
      },
    }));
  };

  const handleUpdateAmount = (id: string, val: string) => {
    const parsed =
      val === '' ? '' : sanitizeNonNegativeNumber(val, 0, { max: 1_000_000_000, decimals: 2 });
    setSelectedClientsMap((prev) => ({
      ...prev,
      [id]: {
        ...(prev[id] || { plannedAction: 'joyiga borildi', plannedAmount: '', planNote: '' }),
        plannedAmount: parsed,
      },
    }));
  };

  const handleUpdateNote = (id: string, note: string) => {
    const cleanNote = sanitizeTextSafe(note, 1000);
    setSelectedClientsMap((prev) => ({
      ...prev,
      [id]: {
        ...(prev[id] || { plannedAction: 'joyiga borildi', plannedAmount: '', planNote: '' }),
        planNote: cleanNote,
      },
    }));
  };

  const handleConfirm = () => {
    if (guardOfflineMutation('Kunlik reja tuzish')) return;
    const entries = Object.entries(selectedClientsMap);
    if (entries.length === 0) return;

    const payload: PlanSelectionItem[] = entries.map(([clientId, draft]) => ({
      clientId,
      plannedAction: draft.plannedAction,
      plannedAmount:
        typeof draft.plannedAmount === 'number' && draft.plannedAmount > 0
          ? draft.plannedAmount
          : undefined,
      planNote: draft.planNote.trim() || undefined,
    }));

    onConfirmPlan(payload, planDate);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/60 backdrop-blur-xs overflow-hidden overscroll-contain touch-none">
      <div className="relative w-full max-w-3xl bg-white rounded-3xl shadow-2xl border border-rose-100 my-1 sm:my-4 overflow-hidden animate-in fade-in zoom-in-95 duration-150 flex flex-col max-h-[94dvh] sm:max-h-[92vh] touch-auto">
        {/* Header */}
        <div className="px-5 sm:px-6 py-4 bg-gradient-to-r from-rose-50/80 via-white to-rose-50/50 border-b border-rose-100 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-rose-700 text-white flex items-center justify-center shadow-xs shrink-0">
              <Calendar className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold font-display text-neutral-900 leading-tight">
                Reja tuzish
              </h2>
              <div className="flex items-center gap-1.5 text-xs text-neutral-500 mt-0.5">
                <span>Reja sanasi:</span>
                <span className="font-mono font-bold text-rose-800">
                  {formatDateDMY(planDate)}
                </span>
                {planDate !== getTodayDateStr() && (
                  <span className="px-1.5 py-0.2 rounded text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-200">
                    Boshqa kunda tuzilgan
                  </span>
                )}
              </div>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-9 h-9 rounded-xl bg-white hover:bg-rose-50 text-neutral-600 hover:text-neutral-900 border border-neutral-200 flex items-center justify-center transition-colors min-h-[44px] min-w-[44px] cursor-pointer"
            aria-label="Yopish"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Sana tanlash bloki (Bugun yoki boshqa kunda tuzilgan sana) */}
        <div className="px-4 sm:px-6 py-2.5 bg-gradient-to-r from-rose-50/70 via-white to-rose-50/40 border-b border-rose-100 shrink-0">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-neutral-800 flex items-center gap-1">
                <Clock className="w-3.5 h-3.5 text-rose-700" />
                <span>Reja sanasini belgilash:</span>
              </span>
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              <div className="flex items-center bg-white border border-neutral-300 rounded-xl px-2.5 py-1 shadow-2xs focus-within:border-rose-600 focus-within:ring-1 focus-within:ring-rose-200">
                <input
                  id="planDateInput"
                  type="date"
                  value={planDate}
                  onChange={(e) => {
                    if (e.target.value) setPlanDate(e.target.value);
                  }}
                  className="text-xs font-mono font-bold text-neutral-800 outline-none bg-transparent cursor-pointer"
                />
              </div>

              {/* Tezkor sana tugmalari */}
              <button
                type="button"
                onClick={() => setPlanDate(getTodayDateStr())}
                className={`px-2.5 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                  planDate === getTodayDateStr()
                    ? 'bg-rose-700 text-white shadow-xs'
                    : 'bg-white hover:bg-neutral-100 text-neutral-700 border border-neutral-200'
                }`}
              >
                Bugun
              </button>
              <button
                type="button"
                onClick={() => setPlanDate(getYesterdayDateStr())}
                className={`px-2.5 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                  planDate === getYesterdayDateStr()
                    ? 'bg-rose-700 text-white shadow-xs'
                    : 'bg-white hover:bg-neutral-100 text-neutral-700 border border-neutral-200'
                }`}
              >
                Kecha
              </button>
              <button
                type="button"
                onClick={() => setPlanDate(getTomorrowDateStr())}
                className={`px-2.5 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                  planDate === getTomorrowDateStr()
                    ? 'bg-rose-700 text-white shadow-xs'
                    : 'bg-white hover:bg-neutral-100 text-neutral-700 border border-neutral-200'
                }`}
              >
                Ertaga
              </button>
            </div>
          </div>
        </div>

        {/* Filters Toolbar */}
        <div className="p-3 sm:p-4 border-b border-neutral-100 space-y-2.5 bg-neutral-50/80 shrink-0">
          {/* Main Search Input & Filter Toggle */}
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-neutral-400">
                <Search className="w-4 h-4" />
              </div>
              <input
                type="text"
                placeholder=""
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full pl-9 pr-4 py-2 bg-white rounded-xl border border-neutral-200 focus:border-rose-500 focus:ring-1 focus:ring-rose-200 text-xs sm:text-sm text-neutral-900 outline-none"
              />
              {search && (
                <button
                  onClick={() => setSearch('')}
                  className="absolute inset-y-0 right-0 pr-3 flex items-center text-xs text-neutral-400 hover:text-neutral-700 cursor-pointer"
                >
                  ✕
                </button>
              )}
            </div>

            {/* Filter Toggle Button: Always visible with text & active badge */}
            <button
              type="button"
              onClick={() => setShowFiltersPanel(!showFiltersPanel)}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-bold transition min-h-[40px] cursor-pointer shrink-0 shadow-xs ${
                showFiltersPanel
                  ? 'bg-rose-700 border-rose-700 text-white'
                  : activeFiltersCount > 0
                  ? 'bg-rose-50 border-rose-300 text-rose-800'
                  : 'bg-white border-neutral-200 text-neutral-700 hover:bg-neutral-100'
              }`}
            >
              <SlidersHorizontal className={`w-3.5 h-3.5 ${showFiltersPanel ? 'text-white' : 'text-rose-700'}`} />
              <span>Filtrlar</span>
              {activeFiltersCount > 0 && (
                <span
                  className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold ${
                    showFiltersPanel ? 'bg-white text-rose-800' : 'bg-rose-700 text-white'
                  }`}
                >
                  {activeFiltersCount}
                </span>
              )}
            </button>
          </div>

          {/* Quick Active Filter Chips: lets user see/remove applied filters without opening the panel */}
          {activeFiltersCount > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[11px]">
              <span className="text-neutral-500 font-medium mr-0.5">Filtrlar:</span>

              {selectedRegion !== 'all' && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-rose-100 text-rose-900 border border-rose-200 font-medium">
                  <span>Viloyat: {selectedRegion}</span>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedRegion('all');
                      setSelectedDistrict('all');
                    }}
                    className="hover:text-rose-950 font-bold ml-0.5 cursor-pointer"
                    title="Olib tashlash"
                  >
                    ✕
                  </button>
                </span>
              )}

              {selectedDistrict !== 'all' && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-rose-100 text-rose-900 border border-rose-200 font-medium">
                  <span>Tuman: {selectedDistrict}</span>
                  <button
                    type="button"
                    onClick={() => setSelectedDistrict('all')}
                    className="hover:text-rose-950 font-bold ml-0.5 cursor-pointer"
                    title="Olib tashlash"
                  >
                    ✕
                  </button>
                </span>
              )}

              {debtFilter !== 'all' && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-rose-100 text-rose-900 border border-rose-200 font-medium">
                  <span>{debtFilter === 'debtors' ? 'Qarzdorlar' : "Qarzi yo'qlar"}</span>
                  <button
                    type="button"
                    onClick={() => setDebtFilter('all')}
                    className="hover:text-rose-950 font-bold ml-0.5 cursor-pointer"
                    title="Olib tashlash"
                  >
                    ✕
                  </button>
                </span>
              )}

              {advanceFilter !== 'all' && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-100 text-emerald-900 border border-emerald-200 font-medium">
                  <span>{advanceFilter === 'creditors' ? 'Haqdorlar' : "Haqdorligi yo'qlar"}</span>
                  <button
                    type="button"
                    onClick={() => setAdvanceFilter('all')}
                    className="hover:text-emerald-950 font-bold ml-0.5 cursor-pointer"
                    title="Olib tashlash"
                  >
                    ✕
                  </button>
                </span>
              )}

              {selectedProduct !== 'all' && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-rose-100 text-rose-900 border border-rose-200 font-medium">
                  <span>Tovar: {selectedProduct}</span>
                  <button
                    type="button"
                    onClick={() => setSelectedProduct('all')}
                    className="hover:text-rose-950 font-bold ml-0.5 cursor-pointer"
                    title="Olib tashlash"
                  >
                    ✕
                  </button>
                </span>
              )}

              <button
                type="button"
                onClick={resetAllFilters}
                className="text-neutral-500 hover:text-rose-700 underline text-[10px] ml-1 font-semibold cursor-pointer"
              >
                Barchasini tozalash
              </button>
            </div>
          )}

          {/* Collapsible Filter Panel: Compact layout with no internal scroll needed on mobile */}
          {showFiltersPanel && (
            <div className="p-2 sm:p-2.5 bg-white rounded-2xl border border-rose-200 shadow-sm space-y-1.5 text-xs animate-in fade-in duration-150">
              <div className="flex items-center justify-between pb-1 border-b border-neutral-100">
                <span className="font-bold text-neutral-900 text-[11px] flex items-center gap-1">
                  <SlidersHorizontal className="w-3 h-3 text-rose-700" />
                  <span>Filtrlar</span>
                </span>
                <div className="flex items-center gap-2">
                  {isFilterActive && (
                    <button
                      type="button"
                      onClick={resetAllFilters}
                      className="flex items-center gap-0.5 text-rose-700 hover:text-rose-900 font-bold transition cursor-pointer text-[10px]"
                    >
                      <RotateCcw className="w-2.5 h-2.5" />
                      <span>Tozalash</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowFiltersPanel(false)}
                    className="px-2 py-0.5 rounded-lg bg-rose-700 text-white text-[10.5px] font-bold transition flex items-center gap-1 cursor-pointer"
                  >
                    <Check className="w-3 h-3" />
                    <span>Tayyor ({filteredClients.length})</span>
                  </button>
                </div>
              </div>

              {/* Compact responsive grid: all 5 fields visible without scrolling */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-1.5">
                {/* 1. Viloyat yoki shahar */}
                <div>
                  <label className="block text-[9.5px] font-bold text-neutral-700 mb-0.5 flex items-center gap-0.5 leading-none">
                    <MapPin className="w-2.5 h-2.5 text-rose-600 shrink-0" />
                    <span className="truncate">Viloyat / Shahar</span>
                  </label>
                  <select
                    value={selectedRegion}
                    onChange={(e) => {
                      setSelectedRegion(e.target.value);
                      setSelectedDistrict('all');
                    }}
                    className="w-full px-1.5 py-1 rounded-lg border border-neutral-200 bg-neutral-50 text-neutral-900 text-[11px] font-medium outline-none focus:border-rose-400"
                  >
                    <option value="all">Barchasi</option>
                    {uniqueRegions.map((reg) => (
                      <option key={reg} value={reg}>
                        {reg}
                      </option>
                    ))}
                  </select>
                </div>

                {/* 2. Tuman */}
                <div>
                  <label className="block text-[9.5px] font-bold text-neutral-700 mb-0.5 flex items-center gap-0.5 leading-none">
                    <MapPin className="w-2.5 h-2.5 text-neutral-500 shrink-0" />
                    <span className="truncate">Tuman</span>
                  </label>
                  <select
                    value={selectedDistrict}
                    onChange={(e) => setSelectedDistrict(e.target.value)}
                    className="w-full px-1.5 py-1 rounded-lg border border-neutral-200 bg-neutral-50 text-neutral-900 text-[11px] font-medium outline-none focus:border-rose-400"
                  >
                    <option value="all">Barchasi</option>
                    {uniqueDistricts.map((dist) => (
                      <option key={dist} value={dist}>
                        {dist}
                      </option>
                    ))}
                  </select>
                </div>

                {/* 3. Qarzdorlik (Debt) */}
                <div>
                  <label className="block text-[9.5px] font-bold text-neutral-700 mb-0.5 flex items-center gap-0.5 leading-none">
                    <CreditCard className="w-2.5 h-2.5 text-rose-600 shrink-0" />
                    <span className="truncate">Qarzdorlik</span>
                  </label>
                  <select
                    value={debtFilter}
                    onChange={(e) => setDebtFilter(e.target.value as DebtFilterType)}
                    className="w-full px-1.5 py-1 rounded-lg border border-neutral-200 bg-neutral-50 text-neutral-900 text-[11px] font-medium outline-none focus:border-rose-400"
                  >
                    <option value="all">Barchasi</option>
                    <option value="debtors">Faqat qarzdorlar</option>
                    <option value="no_debt">Qarzi yo'qlar</option>
                  </select>
                </div>

                {/* 4. Haqdorlik (Advance) */}
                <div>
                  <label className="block text-[9.5px] font-bold text-neutral-700 mb-0.5 flex items-center gap-0.5 leading-none">
                    <CreditCard className="w-2.5 h-2.5 text-emerald-600 shrink-0" />
                    <span className="truncate">Haqdorlik</span>
                  </label>
                  <select
                    value={advanceFilter}
                    onChange={(e) => setAdvanceFilter(e.target.value as AdvanceFilterType)}
                    className="w-full px-1.5 py-1 rounded-lg border border-neutral-200 bg-neutral-50 text-neutral-900 text-[11px] font-medium outline-none focus:border-rose-400"
                  >
                    <option value="all">Barchasi</option>
                    <option value="creditors">Faqat haqdorlar</option>
                    <option value="no_advance">Haqdorligi yo'qlar</option>
                  </select>
                </div>

                {/* 5. Mahsulotlar (Product) */}
                <div className="col-span-2 sm:col-span-1">
                  <label className="block text-[9.5px] font-bold text-neutral-700 mb-0.5 flex items-center gap-0.5 leading-none">
                    <Package className="w-2.5 h-2.5 text-rose-600 shrink-0" />
                    <span className="truncate">Mahsulot turi</span>
                  </label>
                  <select
                    value={selectedProduct}
                    onChange={(e) => setSelectedProduct(e.target.value)}
                    className="w-full px-1.5 py-1 rounded-lg border border-neutral-200 bg-neutral-50 text-neutral-900 text-[11px] font-medium outline-none focus:border-rose-400"
                  >
                    <option value="all">Barcha mahsulotlar</option>
                    {uniqueProducts.map((pName) => (
                      <option key={pName} value={pName}>
                        {pName}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
          )}

          {/* Bulk Selection and Counter Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs pt-0.5">
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={selectAllFiltered}
                disabled={filteredClients.length === 0}
                className="px-2.5 py-1.5 rounded-xl bg-white border border-neutral-200 hover:bg-neutral-100 text-neutral-700 text-xs font-semibold disabled:opacity-40 cursor-pointer shadow-2xs"
              >
                Topilganlarni belgilash ({filteredClients.length})
              </button>
              {selectedCount > 0 && (
                <button
                  type="button"
                  onClick={clearAllSelected}
                  className="px-2.5 py-1.5 rounded-xl bg-white border border-neutral-200 hover:bg-neutral-100 text-neutral-600 text-xs cursor-pointer shadow-2xs"
                >
                  Bekor qilish
                </button>
              )}
            </div>

            <div className="font-bold text-rose-900 bg-rose-50 px-2.5 py-1 rounded-xl border border-rose-200 text-xs shrink-0">
              Tanlandi: {selectedCount} ta mijoz
            </div>
          </div>
        </div>

        {/* Client Selection List */}
        <div className="p-3 sm:p-5 overflow-y-auto overscroll-contain space-y-2.5 flex-1">
          {filteredClients.length === 0 ? (
            <div className="p-10 text-center rounded-2xl bg-neutral-50 border border-neutral-200 space-y-2">
              <Package className="w-8 h-8 text-neutral-400 mx-auto" />
              <div className="text-xs font-bold text-neutral-800">
                Tanlangan filtrlar bo'yicha mijozlar topilmadi
              </div>
              <p className="text-[11px] text-neutral-500 max-w-sm mx-auto">
                Joylashuv, qarzdorlik yoki mahsulot filtrlarini o'zgartirib ko'ring yoki tozalang.
              </p>
              {isFilterActive && (
                <button
                  type="button"
                  onClick={resetAllFilters}
                  className="px-3 py-1.5 rounded-lg bg-rose-50 text-rose-800 border border-rose-200 text-xs font-bold cursor-pointer"
                >
                  Filtrlarni tozalash
                </button>
              )}
            </div>
          ) : (
            filteredClients.map((client) => {
              const isAlreadyInPlan = alreadyPlannedClientIds.has(client.id);
              const isSelected = !isAlreadyInPlan && client.id in selectedClientsMap;
              const currentDraft = selectedClientsMap[client.id] || {
                plannedAction: 'joyiga borildi' as PlanActionType,
                plannedAmount: '',
                planNote: '',
              };

              const hasDistinctContactName =
                Boolean(client.contactName?.trim()) &&
                client.contactName!.trim().toLowerCase() !== client.name.trim().toLowerCase();

              return (
                <div
                  key={client.id}
                  className={`px-3 py-2.5 rounded-2xl border transition-all ${
                    isAlreadyInPlan
                      ? 'bg-neutral-50 border-neutral-200 opacity-80'
                      : isSelected
                      ? 'bg-rose-50/70 border-rose-300 shadow-xs ring-1 ring-rose-200'
                      : 'bg-white border-neutral-200 hover:border-rose-200'
                  }`}
                >
                  <div
                    onClick={() => {
                      if (!isAlreadyInPlan) openClientActionModal(client.id);
                    }}
                    className={`flex items-center justify-between gap-2.5 ${
                      isAlreadyInPlan ? 'cursor-not-allowed' : 'cursor-pointer'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      <button
                        type="button"
                        disabled={isAlreadyInPlan}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (!isAlreadyInPlan) toggleSelect(client.id);
                        }}
                        className="text-rose-700 shrink-0 cursor-pointer disabled:cursor-not-allowed"
                        aria-label={isSelected ? 'Tanlovni bekor qilish' : 'Tanlash'}
                      >
                        {isAlreadyInPlan ? (
                          <span className="inline-flex items-center justify-center w-5 h-5 rounded bg-emerald-100 text-emerald-700 border border-emerald-300">
                            <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                          </span>
                        ) : isSelected ? (
                          <CheckSquare className="w-5 h-5 fill-rose-100" />
                        ) : (
                          <Square className="w-5 h-5 text-neutral-400" />
                        )}
                      </button>
                      <div className="min-w-0 flex-1">
                        <div className="font-bold text-xs sm:text-sm text-neutral-900 leading-snug break-words flex items-center gap-2 flex-wrap">
                          <span>{client.name}</span>
                          {isAlreadyInPlan && (() => {
                            const pInfo = alreadyPlannedInfoByClient.get(client.id);
                            return (
                              <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                                Shu sanada rejada bor ({formatDateDMY(planDate)}
                                {pInfo?.agentUsername ? ` • @${pInfo.agentUsername}` : ''}
                                {pInfo ? (pInfo.isClosed ? ' • Yopilgan' : ' • Ochiq') : ''})
                              </span>
                            );
                          })()}
                        </div>
                        {hasDistinctContactName && (
                          <div className="text-[11px] text-neutral-600 font-medium leading-snug break-words mt-0.5">
                            {client.contactName}
                          </div>
                        )}
                        {isSelected && (
                          <div className="flex flex-wrap items-center gap-1.5 mt-1">
                            <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-rose-100 text-rose-900 border border-rose-200">
                              {PLANNED_ACTION_OPTIONS.find((o) => o.id === currentDraft.plannedAction)?.label || currentDraft.plannedAction}
                            </span>
                            {typeof currentDraft.plannedAmount === 'number' && currentDraft.plannedAmount > 0 && (
                              <span className="px-2 py-0.5 rounded-md text-[10px] font-mono font-bold bg-emerald-50 text-emerald-900 border border-emerald-200">
                                Undirish: {formatMoney(currentDraft.plannedAmount)}
                              </span>
                            )}
                            {currentDraft.planNote.trim() && (
                              <span className="px-2 py-0.5 rounded-md text-[10px] font-medium bg-neutral-100 text-neutral-800 border border-neutral-200 truncate max-w-[200px]">
                                {currentDraft.planNote}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Alohida oyna: Tanlangan mijoz uchun amal, summa va izoh */}
        {editingClientId && (() => {
          const modalClient = clients.find((c) => c.id === editingClientId);
          if (!modalClient) return null;
          return (
            <div
              className="fixed inset-0 z-[70] flex items-center justify-center p-3 sm:p-4 bg-black/65 backdrop-blur-xs animate-in fade-in duration-150"
              onClick={(e) => {
                e.stopPropagation();
                handleCancelClientActionModal();
              }}
            >
              <div
                className="w-full max-w-lg bg-white rounded-3xl shadow-2xl border border-rose-100 overflow-hidden"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="px-5 py-3.5 bg-gradient-to-r from-rose-50 via-white to-rose-50/40 border-b border-rose-100 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[11px] font-bold text-rose-700">Reja amallarini belgilash</div>
                    <h3 className="text-base font-extrabold text-neutral-900 truncate">
                      {modalClient.name}
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={handleCancelClientActionModal}
                    className="w-8 h-8 rounded-xl bg-white hover:bg-rose-50 border border-neutral-200 flex items-center justify-center text-neutral-600 cursor-pointer shrink-0"
                    aria-label="Yopish"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="p-5 space-y-4">
                  {/* 1. Amal turi */}
                  <div>
                    <label className="block text-xs font-bold text-rose-950 mb-2 flex items-center gap-1.5">
                      <Phone className="w-3.5 h-3.5 text-rose-700" />
                      <span>1. Rejadagi amal turini tanlang: *</span>
                    </label>
                    <div className="grid grid-cols-1 gap-2">
                      {PLANNED_ACTION_OPTIONS.map((opt) => {
                        const active = modalDraft.plannedAction === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() =>
                              setModalDraft((prev) => ({ ...prev, plannedAction: opt.id }))
                            }
                            className={`px-3.5 py-2.5 rounded-xl border text-xs sm:text-sm font-bold transition cursor-pointer flex items-center justify-between ${
                              active
                                ? 'bg-rose-700 text-white border-rose-700 shadow-xs'
                                : 'bg-white text-neutral-800 border-rose-200 hover:bg-rose-50'
                            }`}
                          >
                            <span>{opt.label}</span>
                            {active && <Check className="w-4 h-4 stroke-[2.5]" />}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* 2. Undirish rejadagi summa */}
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="text-xs font-bold text-rose-950 flex items-center gap-1">
                        <DollarSign className="w-3.5 h-3.5 text-rose-700" />
                        <span>2. Undirish rejadagi summa (USD):</span>
                      </label>
                      {modalClient.currentDebt > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            setModalDraft((prev) => ({
                              ...prev,
                              plannedAmount: modalClient.currentDebt,
                            }))
                          }
                          className="text-[11px] font-bold text-rose-700 hover:text-rose-900 underline cursor-pointer"
                        >
                          Joriy qarz ({formatMoney(modalClient.currentDebt)})
                        </button>
                      )}
                    </div>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      placeholder="Masalan: 500 USD"
                      value={modalDraft.plannedAmount}
                      onChange={(e) => {
                        const val = e.target.value;
                        const parsed =
                          val === ''
                            ? ''
                            : sanitizeNonNegativeNumber(val, 0, {
                                max: 1_000_000_000,
                                decimals: 2,
                              });
                        setModalDraft((prev) => ({ ...prev, plannedAmount: parsed }));
                      }}
                      className="w-full px-3.5 py-2 bg-white rounded-xl border border-rose-200 text-sm font-mono font-bold text-neutral-900 placeholder:text-neutral-400 outline-none focus:border-rose-500"
                    />
                  </div>

                  {/* 3. Reja izohi */}
                  <div>
                    <label className="block text-xs font-bold text-rose-950 mb-1.5 flex items-center gap-1">
                      <FileText className="w-3.5 h-3.5 text-rose-700" />
                      <span>3. Reja izohi (ixtiyoriy):</span>
                    </label>
                    <input
                      type="text"
                      placeholder="Ushbu mijoz bo'yicha izoh..."
                      value={modalDraft.planNote}
                      onChange={(e) =>
                        setModalDraft((prev) => ({
                          ...prev,
                          planNote: sanitizeTextSafe(e.target.value, 1000),
                        }))
                      }
                      className="w-full px-3.5 py-2 bg-white rounded-xl border border-rose-200 text-sm text-neutral-900 placeholder:text-neutral-400 outline-none focus:border-rose-500 font-medium"
                    />
                  </div>
                </div>

                <div className="px-5 py-3.5 bg-neutral-50 border-t border-neutral-200 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={handleCancelClientActionModal}
                    className="px-4 py-2.5 rounded-xl border border-neutral-300 bg-white hover:bg-neutral-100 text-xs sm:text-sm font-bold text-neutral-700 cursor-pointer"
                  >
                    Bekor qilish
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveClientActionModal}
                    className="px-5 py-2.5 rounded-xl bg-rose-700 hover:bg-rose-800 text-white text-xs sm:text-sm font-bold shadow-xs cursor-pointer flex items-center gap-1.5"
                  >
                    <Check className="w-4 h-4 stroke-[2.5]" />
                    <span>Tayyor</span>
                  </button>
                </div>
              </div>
            </div>
          );
        })()}

        {/* Footer Actions */}
        <div className="px-5 sm:px-6 py-4 bg-neutral-50 border-t border-neutral-200 flex flex-col sm:flex-row items-center justify-between gap-3 shrink-0">
          <div className="text-xs text-neutral-600 text-center sm:text-left">
            {planDate === getTodayDateStr() ? (
              <span>Tanlangan mijozlar bugungi kunlik reja ro'yxatiga kiritiladi.</span>
            ) : (
              <span className="font-medium text-rose-950">
                Tanlangan mijozlar{' '}
                <span className="font-mono font-bold underline text-rose-700">
                  {formatDateDMY(planDate)}
                </span>{' '}
                sanasidagi reja ro'yxatiga kiritiladi.
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 rounded-xl border border-neutral-200 text-xs font-semibold text-neutral-700 hover:bg-white transition min-h-[44px] cursor-pointer"
            >
              Bekor qilish
            </button>
            <button
              type="button"
              onClick={handleConfirm}
              disabled={selectedCount === 0}
              className="px-6 py-2.5 rounded-xl bg-rose-700 hover:bg-rose-800 active:bg-rose-900 text-white text-xs font-bold shadow-xs transition disabled:opacity-50 min-h-[44px] flex items-center justify-center gap-1.5 flex-1 sm:flex-none cursor-pointer"
            >
              <Check className="w-4 h-4 stroke-[2.5]" />
              <span>Tayyor ({selectedCount} ta mijoz)</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
