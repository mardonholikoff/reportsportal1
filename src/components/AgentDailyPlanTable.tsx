import React, { useState, useMemo, useEffect } from 'react';
import { Client, DailyPlanItem } from '../types';
import { formatMoney, formatDateDMY, getAgentDisplayName } from '../utils/format';
import {
  storageService,
  isClosedPlanExpired7Days,
  getPlanSoldProductsData,
  getPlanFinancialActionData,
  getPlanDateKey,
  getClosedDateKey,
} from '../services/storage';
import {
  buildClientLastOperationsMap,
  EMPTY_CLIENT_LAST_OPERATIONS,
} from '../utils/clientActivityDates';
import {
  CalendarCheck,
  Calendar,
  Plus,
  CheckCircle2,
  Phone,
  MapPin,
  Edit3,
  Check,
  X,
  Lock,
  Unlock,
  AlertTriangle,
  Package,
  RotateCcw,
  Target,
  Printer,
  Clock,
  Trash2,
  User,
  FileSpreadsheet,
  ChevronDown,
  Eye,
} from 'lucide-react';
import { RejaPrintModal } from './RejaPrintModal';
import { StickyTableWrapper } from './StickyTableWrapper';
import {
  exportPlansDetailedToExcel,
  exportAgentActivePlanToExcel,
} from '../utils/exportPlansDetailedExcel';
import { requestExportVariant } from '../utils/exportVariantPrompt';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { OFFLINE_READ_ONLY_MESSAGE, guardOfflineMutation } from '../utils/offlineGuard';

interface Props {
  plans: DailyPlanItem[];
  clients?: Client[];
  onOpenCreatePlan: () => void;
  onOpenMonthlyPlan?: () => void;
  onOpenExecuteModal: (
    item: DailyPlanItem,
    editSoldProducts?: boolean,
    editFinancialAction?: boolean
  ) => void;
  onMarkPlannedActionDone?: (item: DailyPlanItem) => void;
  onUpdatePlanNote?: (planItemId: string, note: string) => void;
  onClosePlanItem?: (
    planItemId: string,
    closeReason?: string,
    closedWithoutActionOverride?: boolean,
    closeDate?: string
  ) => void;
  onReopenPlanItems?: (planItemIds: string[], reopenReason: string) => void;
  onRemovePlanItems?: (planItemIds: string[], reason: string) => void;
  navigationTarget?: {
    clientId: string;
    clientName: string;
    planId?: string;
    planDate: string;
    timestamp: number;
  } | null;
}

const PRESET_CLOSE_REASONS = [
  "Hisob-kitob va amallar to'liq yakunlandi",
  "To'lov qabul qilindi, qarz to'liq yopildi",
  "Tovarlar muvaffaqiyatli topshirildi",
  "Do'kon yopiq / Mijoz joyida yo'q",
  "Keyingi kunga qoldirildi",
];

const PRESET_REOPEN_REASONS = [
  "Qo'shimcha to'lov qabul qilish uchun",
  "Yangi mahsulot topshirish uchun",
  "Hisob-kitobga tuzatish kiritish uchun",
  "Mijoz qayta aloqaga chiqdi",
];

const PRESET_REMOVE_REASONS = [
  "Mijoz buyurtmani bekor qildi",
  "Reja xato kiritilgan",
  "Mijoz vaqtincha faoliyatini to'xtatgan",
  "Reja boshqa kunga ko'chirildi",
  "Mijoz bilan aloqa o'rnatib bo'lmadi",
];

// Calculate paid and debt amounts for a plan item (including historical actions)
const calcPlanFinancials = (item: DailyPlanItem) => {
  let paidAmount = 0;
  let debtAmount = 0;

  if (item.actionsHistory && item.actionsHistory.length > 0) {
    item.actionsHistory.forEach((act) => {
      if (act.financialAction?.amount) {
        paidAmount += act.financialAction.amount;
      }
      if (act.deliveryPayment) {
        if (act.deliveryPayment.paidAmount) {
          paidAmount += act.deliveryPayment.paidAmount;
        }
        if (act.deliveryPayment.debtAmount) {
          debtAmount += act.deliveryPayment.debtAmount;
        }
      }
    });
  } else {
    if (item.financialAction?.amount) {
      paidAmount += item.financialAction.amount;
    }
    if (item.deliveryPayment) {
      if (item.deliveryPayment.paidAmount) {
        paidAmount += item.deliveryPayment.paidAmount;
      }
      if (item.deliveryPayment.debtAmount) {
        debtAmount += item.deliveryPayment.debtAmount;
      }
    }
  }

  return { paidAmount, debtAmount };
};

const isPlanClosedWithoutAction = (item: DailyPlanItem): boolean => {
  if (item.closedWithoutAction !== undefined) return item.closedWithoutAction;
  const hasAnyAction =
    Boolean(item.actionDone) || Boolean(item.actionsHistory && item.actionsHistory.length > 0);
  return !hasAnyAction;
};

export const AgentDailyPlanTable: React.FC<Props> = ({
  plans,
  clients,
  onOpenCreatePlan,
  onOpenMonthlyPlan,
  onOpenExecuteModal,
  onMarkPlannedActionDone,
  onUpdatePlanNote,
  onClosePlanItem,
  onReopenPlanItems,
  onRemovePlanItems,
  navigationTarget,
}) => {
  const isOnline = useOnlineStatus();
  // State for editing plan note inline
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [tempNote, setTempNote] = useState('');
  const [highlightedPlanId, setHighlightedPlanId] = useState<string | null>(null);

  // Date filter state: 'today_active' (default: faqat bugungi faol rejalar) | 'all_open' (hamma ochiq rejalar) | 'all' | 'today' | 'yesterday' | 'custom'
  const [dateFilter, setDateFilter] = useState<
    'today_active' | 'all_open' | 'all' | 'today' | 'yesterday' | 'custom'
  >('today_active');
  const [customDate, setCustomDate] = useState<string>('');

  // Closure type sub-filter: 'all' | 'done_closed' (Bajarib yopilgan) | 'undone_closed' (Bajarilmasdan yopilgan)
  const [closureTypeFilter, setClosureTypeFilter] = useState<'all' | 'done_closed' | 'undone_closed'>('all');

  // Payment filter & sort: 'all' | 'paid_only' | 'last_paid' | 'most_paid'
  const [paymentFilter, setPaymentFilter] = useState<'all' | 'paid_only' | 'last_paid' | 'most_paid'>('all');

  // Dedicated small popup modal state for Date, Closure, and Payment filters
  const [activeFilterModal, setActiveFilterModal] = useState<'date' | 'closure' | 'payment' | null>(
    null
  );

  // Lock background scroll while a filter picker modal is open
  useEffect(() => {
    if (!activeFilterModal) return;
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
  }, [activeFilterModal]);

  // State for confirming closing of plan item (Oxirgi marta yopish)
  const [confirmCloseItem, setConfirmCloseItem] = useState<DailyPlanItem | null>(null);
  const [closeReason, setCloseReason] = useState<string>('');
  const [selectedPresetReason, setSelectedPresetReason] = useState<string>('');
  const [closeWithoutActionFlag, setCloseWithoutActionFlag] = useState<boolean>(false);

  const formatLocalDateKey = (d: Date): string => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };
  const getTodayDateStr = (): string => formatLocalDateKey(new Date());
  const getYesterdayDateStr = (): string => formatLocalDateKey(new Date(Date.now() - 86400000));
  const getDayBeforeYesterdayDateStr = (): string =>
    formatLocalDateKey(new Date(Date.now() - 172800000));
  const [confirmCloseDate, setConfirmCloseDate] = useState<string>(() => getTodayDateStr());

  // General selection of plan items (can be active or closed)
  const [selectedPlanIds, setSelectedPlanIds] = useState<string[]>([]);

  // Reopen modal state
  const [reopenModalTargetIds, setReopenModalTargetIds] = useState<string[] | null>(null);
  const [reopenReason, setReopenReason] = useState<string>('');

  // Removal from plan modal state (Aniqmi + mandatory reason)
  const [removeModalTargetIds, setRemoveModalTargetIds] = useState<string[] | null>(null);
  const [removeReason, setRemoveReason] = useState<string>('');
  const [selectedRemovePreset, setSelectedRemovePreset] = useState<string>('');

  const [isPlanPdfModalOpen, setIsPlanPdfModalOpen] = useState<boolean>(false);

  const resolvedClients = useMemo(
    () => (clients && clients.length > 0 ? clients : storageService.getClients()),
    [clients]
  );
  const allSystemPlans = useMemo(() => {
    const stored = storageService.getDailyPlans();
    return stored.length >= plans.length ? stored : plans;
  }, [plans]);

  const lastOpsByClientId = useMemo(
    () => buildClientLastOperationsMap(resolvedClients, allSystemPlans),
    [resolvedClients, allSystemPlans]
  );

  useEffect(() => {
    if (!navigationTarget) return;
    const targetDate = navigationTarget.planDate;
    const todayStr = getTodayDateStr();
    const yesterdayStr = getYesterdayDateStr();

    if (targetDate === todayStr) {
      setDateFilter('today');
    } else if (targetDate === yesterdayStr) {
      setDateFilter('yesterday');
    } else if (targetDate) {
      setDateFilter('custom');
      setCustomDate(targetDate);
    } else {
      setDateFilter('all');
    }

    setClosureTypeFilter('all');
    setPaymentFilter('all');

    const stored = storageService.getDailyPlans();
    const matchedPlan =
      (navigationTarget.planId
        ? stored.find((p) => p.id === navigationTarget.planId)
        : undefined) ||
      stored.find((p) => {
        if (p.clientId !== navigationTarget.clientId) return false;
        const effectiveDate =
          getClosedDateKey(p) ||
          (p as any).lastClosedDateKey ||
          getPlanDateKey(p);
        return effectiveDate === targetDate || getPlanDateKey(p) === targetDate;
      });

    if (matchedPlan) {
      setHighlightedPlanId(matchedPlan.id);
      setTimeout(() => {
        const el =
          document.getElementById(`agent-plan-row-${matchedPlan.id}`) ||
          document.getElementById(`agent-plan-card-${matchedPlan.id}`);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, 150);
    } else {
      setHighlightedPlanId(null);
    }
  }, [navigationTarget?.timestamp]);

  const formatPlannedActionLabel = (action?: string) => {
    if (action === 'telefon qilindi') return 'Telefon qilish';
    if (action === 'joyiga borildi') return 'Joyiga borish';
    if (action === 'telefon qilindi + joyiga borildi') return 'Telefon qilish va joyiga borish';
    return action || '';
  };

  // Yopilgan rejalar 7 kundan keyin avtomatik tozalanadi va barchada ko'rinmaydi
  const validPlans = useMemo(
    () => plans.filter((p) => p && !isClosedPlanExpired7Days(p)),
    [plans]
  );

  const allOpenPlansCount = useMemo(
    () => validPlans.filter((p) => !p.isClosed && p.status !== 'yopildi').length,
    [validPlans]
  );

  // Date & open-status filtering applied first
  const dateFilteredPlans = useMemo(() => {
    if (dateFilter === 'all') return validPlans;
    if (dateFilter === 'all_open') {
      return validPlans.filter((p) => !p.isClosed && p.status !== 'yopildi');
    }
    const todayStr = getTodayDateStr();
    const yesterdayStr = getYesterdayDateStr();

    return validPlans.filter((p) => {
      const isOpen = !p.isClosed && p.status !== 'yopildi';
      const pDate = getPlanDateKey(p);
      const pClosedDate = getClosedDateKey(p);
      const effectiveDate = pClosedDate || pDate || (p.planDate || p.createdAt || '').slice(0, 10);
      const matchesTarget = (target: string) =>
        effectiveDate === target || pDate === target || pClosedDate === target;

      if (dateFilter === 'today_active') return isOpen && matchesTarget(todayStr);
      if (dateFilter === 'today') return matchesTarget(todayStr);
      if (dateFilter === 'yesterday') return matchesTarget(yesterdayStr);
      if (dateFilter === 'custom' && customDate) return matchesTarget(customDate);
      return true;
    });
  }, [validPlans, dateFilter, customDate]);

  const activePlans = useMemo(
    () => dateFilteredPlans.filter((p) => !p.isClosed && p.status !== 'yopildi'),
    [dateFilteredPlans]
  );
  const closedPlans = useMemo(
    () => dateFilteredPlans.filter((p) => p.isClosed || p.status === 'yopildi'),
    [dateFilteredPlans]
  );
  const displayedPlans = useMemo(() => {
    const afterClosureFilter = dateFilteredPlans.filter((p) => {
      if (closureTypeFilter === 'all') return true;
      const isClosed = Boolean(p.isClosed || p.status === 'yopildi');
      if (!isClosed) return false;
      const withoutAction = isPlanClosedWithoutAction(p);
      if (closureTypeFilter === 'done_closed') return !withoutAction;
      if (closureTypeFilter === 'undone_closed') return withoutAction;
      return true;
    });

    const afterPaymentFilter = afterClosureFilter.filter((p) => {
      if (paymentFilter === 'all') return true;
      const { paidAmount } = calcPlanFinancials(p);
      const lastOps = lastOpsByClientId.get(p.clientId) || EMPTY_CLIENT_LAST_OPERATIONS;
      const hasAnyPayment =
        paidAmount > 0 || Boolean(lastOps.lastPaymentAmount && lastOps.lastPaymentAmount > 0);
      if (paymentFilter === 'paid_only' || paymentFilter === 'last_paid' || paymentFilter === 'most_paid') {
        return hasAnyPayment;
      }
      return true;
    });

    if (paymentFilter === 'last_paid') {
      return [...afterPaymentFilter].sort((a, b) => {
        const opsA = lastOpsByClientId.get(a.clientId) || EMPTY_CLIENT_LAST_OPERATIONS;
        const opsB = lastOpsByClientId.get(b.clientId) || EMPTY_CLIENT_LAST_OPERATIONS;
        const tA = opsA.lastPaymentTimestamp ? new Date(opsA.lastPaymentTimestamp).getTime() : 0;
        const tB = opsB.lastPaymentTimestamp ? new Date(opsB.lastPaymentTimestamp).getTime() : 0;
        return tB - tA;
      });
    }

    if (paymentFilter === 'most_paid') {
      return [...afterPaymentFilter].sort((a, b) => {
        const paidA = calcPlanFinancials(a).paidAmount;
        const paidB = calcPlanFinancials(b).paidAmount;
        const opsA = lastOpsByClientId.get(a.clientId) || EMPTY_CLIENT_LAST_OPERATIONS;
        const opsB = lastOpsByClientId.get(b.clientId) || EMPTY_CLIENT_LAST_OPERATIONS;
        const valA = paidA > 0 ? paidA : opsA.lastPaymentAmount || 0;
        const valB = paidB > 0 ? paidB : opsB.lastPaymentAmount || 0;
        return valB - valA;
      });
    }

    return afterPaymentFilter;
  }, [
    dateFilteredPlans,
    closureTypeFilter,
    paymentFilter,
    lastOpsByClientId,
  ]);

  const displayedClosedPlans = useMemo(
    () => displayedPlans.filter((p) => p.isClosed || p.status === 'yopildi'),
    [displayedPlans]
  );

  // Toggle selection for any plan item
  const toggleSelectPlanItem = (id: string, e?: React.MouseEvent | React.ChangeEvent) => {
    if (e) e.stopPropagation();
    setSelectedPlanIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const toggleSelectAllDisplayed = () => {
    const allIds = displayedPlans.map((p) => p.id);
    const allSelected = allIds.length > 0 && allIds.every((id) => selectedPlanIds.includes(id));
    if (allSelected) {
      setSelectedPlanIds((prev) => prev.filter((id) => !allIds.includes(id)));
    } else {
      setSelectedPlanIds((prev) => Array.from(new Set([...prev, ...allIds])));
    }
  };

  // Reopen single / bulk handlers
  const handleOpenReopenSingle = (item: DailyPlanItem, e: React.MouseEvent) => {
    e.stopPropagation();
    if (guardOfflineMutation('Rejani qayta ochish')) return;
    setReopenModalTargetIds([item.id]);
    setReopenReason('');
  };

  const handleOpenReopenBulk = () => {
    if (guardOfflineMutation('Rejani qayta ochish')) return;
    const validClosedSelected = selectedPlanIds.filter((id) =>
      closedPlans.some((p) => p.id === id)
    );
    if (validClosedSelected.length === 0) return;
    setReopenModalTargetIds(validClosedSelected);
    setReopenReason('');
  };

  const handleExecuteReopen = () => {
    if (guardOfflineMutation('Rejani qayta ochish')) return;
    if (!reopenModalTargetIds || reopenModalTargetIds.length === 0) return;
    const trimmed = reopenReason.trim();
    if (!trimmed) return;
    const firstReopenedTarget = validPlans.find((p) => reopenModalTargetIds.includes(p.id));
    const reopenedTargetDate = firstReopenedTarget
      ? getClosedDateKey(firstReopenedTarget) ||
        (firstReopenedTarget as any).lastClosedDateKey ||
        getPlanDateKey(firstReopenedTarget)
      : '';
    if (onReopenPlanItems) {
      onReopenPlanItems(reopenModalTargetIds, trimmed);
    }
    if (reopenedTargetDate && /^\d{4}-\d{2}-\d{2}$/.test(reopenedTargetDate) && dateFilter !== 'all') {
      const todayStr = getTodayDateStr();
      const yesterdayStr = getYesterdayDateStr();
      if (reopenedTargetDate === todayStr) {
        setDateFilter('today');
      } else if (reopenedTargetDate === yesterdayStr) {
        setDateFilter('yesterday');
      } else {
        setDateFilter('custom');
        setCustomDate(reopenedTargetDate);
      }
    }
    setSelectedPlanIds((prev) => prev.filter((id) => !reopenModalTargetIds.includes(id)));
    setReopenModalTargetIds(null);
    setReopenReason('');
    setClosureTypeFilter('all');
  };

  // Remove plan items single / bulk handlers (mandatory reason)
  const handleOpenRemoveSingle = (item: DailyPlanItem, e: React.MouseEvent) => {
    e.stopPropagation();
    if (guardOfflineMutation('Rejadan olib tashlash')) return;
    setRemoveModalTargetIds([item.id]);
    setRemoveReason('');
    setSelectedRemovePreset('');
  };

  const handleOpenRemoveBulk = () => {
    if (guardOfflineMutation('Rejadan olib tashlash')) return;
    const validSelected = selectedPlanIds.filter((id) =>
      displayedPlans.some((p) => p.id === id)
    );
    if (validSelected.length === 0) return;
    setRemoveModalTargetIds(validSelected);
    setRemoveReason('');
    setSelectedRemovePreset('');
  };

  const handleExecuteRemove = () => {
    if (guardOfflineMutation('Rejadan olib tashlash')) return;
    if (!removeModalTargetIds || removeModalTargetIds.length === 0) return;
    const finalReason = (removeReason.trim() || selectedRemovePreset).trim();
    if (!finalReason) return;
    if (onRemovePlanItems) {
      onRemovePlanItems(removeModalTargetIds, finalReason);
    }
    setSelectedPlanIds((prev) => prev.filter((id) => !removeModalTargetIds.includes(id)));
    setRemoveModalTargetIds(null);
    setRemoveReason('');
    setSelectedRemovePreset('');
  };

  const handleStartEditNote = (item: DailyPlanItem, e: React.MouseEvent) => {
    e.stopPropagation();
    if (guardOfflineMutation('Izohni tahrirlash')) return;
    setEditingNoteId(item.id);
    setTempNote(item.planNote || '');
  };

  const handleSaveNote = (itemId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (guardOfflineMutation('Izohni saqlash')) return;
    if (onUpdatePlanNote) {
      onUpdatePlanNote(itemId, tempNote);
    }
    setEditingNoteId(null);
  };

  const handleCancelEditNote = (e: React.MouseEvent) => {
    e.stopPropagation();
    setEditingNoteId(null);
    setTempNote('');
  };

  const handleOpenConfirmClose = (item: DailyPlanItem) => {
    if (guardOfflineMutation('Rejani yopish')) return;
    setConfirmCloseItem(item);
    setConfirmCloseDate(
      getClosedDateKey(item) ||
        (item as any).lastClosedDateKey ||
        getPlanDateKey(item) ||
        getTodayDateStr()
    );
    const hasActions =
      Boolean(item.actionDone) || Boolean(item.actionsHistory && item.actionsHistory.length > 0);
    setCloseWithoutActionFlag(!hasActions);
    const defaultReason = hasActions
      ? "Hisob-kitob va amallar to'liq yakunlandi"
      : "Do'kon yopiq / Mijoz joyida yo'q";
    setCloseReason(defaultReason);
    setSelectedPresetReason(defaultReason);
  };

  const handleExecuteClose = () => {
    if (guardOfflineMutation('Rejani yopish')) return;
    if (confirmCloseItem && onClosePlanItem) {
      const finalReason =
        closeReason.trim() ||
        selectedPresetReason ||
        (closeWithoutActionFlag ? 'Bajarilmasdan yopildi' : 'Amallar yakunlandi');
      onClosePlanItem(confirmCloseItem.id, finalReason, closeWithoutActionFlag, confirmCloseDate);
      setConfirmCloseItem(null);
      setCloseReason('');
      setSelectedPresetReason('');
      setCloseWithoutActionFlag(false);
    }
  };

  const reopenModalClients = useMemo(() => {
    if (!reopenModalTargetIds) return [];
    return validPlans.filter((p) => reopenModalTargetIds.includes(p.id));
  }, [reopenModalTargetIds, validPlans]);

  return (
    <div className="bg-white rounded-3xl border border-rose-100 shadow-xs overflow-hidden">
      {/* Header */}
      <div className="p-3.5 sm:p-5 bg-gradient-to-r from-rose-50/70 via-white to-rose-50/40 border-b border-rose-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3">
        <div className="flex items-center gap-3">
          <div className="hidden sm:flex w-10 h-10 rounded-2xl bg-rose-700 text-white items-center justify-center shadow-xs shrink-0">
            <CalendarCheck className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base sm:text-lg font-bold font-display text-neutral-900 tracking-tight">
                Reja
              </h2>
            </div>
          </div>
        </div>

        {/* Export & Create Plan Buttons */}
        <div className="grid grid-cols-2 gap-1.5 w-full sm:w-auto sm:flex sm:items-center sm:gap-2">
          {(displayedPlans.length > 0 || validPlans.length > 0) && (
            <>
              <button
                type="button"
                onClick={async () => {
                  const variant = await requestExportVariant({ actionLabel: 'Agent faol rejasi (Excel)' });
                  if (!variant) return;
                  const todayStr = getTodayDateStr();
                  const todayActive = validPlans.filter((p) => {
                    const isOpen = !p.isClosed && p.status !== 'yopildi';
                    if (!isOpen) return false;
                    const pDate = getPlanDateKey(p);
                    const eff = pDate || (p.planDate || p.createdAt || '').slice(0, 10);
                    return eff === todayStr;
                  });
                  const targetPlans =
                    todayActive.length > 0
                      ? todayActive
                      : activePlans.length > 0
                      ? activePlans
                      : displayedPlans.length > 0
                      ? displayedPlans
                      : validPlans;
                  await exportAgentActivePlanToExcel(
                    targetPlans,
                    resolvedClients,
                    allSystemPlans,
                    `Sana: ${formatDateDMY(todayStr)}`,
                    'Agent_Bugungi_Faol_Reja',
                    variant
                  );
                }}
                className="flex items-center justify-center gap-1.5 bg-indigo-700 hover:bg-indigo-800 active:bg-indigo-900 text-white px-2.5 py-1.5 rounded-xl text-[11.5px] sm:text-xs font-bold shadow-xs transition min-h-[36px] sm:min-h-[34px] cursor-pointer whitespace-nowrap"
                title="Bugungi faol rejani qora chegarali alohida Excel (.xlsx) formatda yuklab olish"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 shrink-0" />
                <span>Excel agent</span>
              </button>

              <button
                type="button"
                onClick={async () => {
                  const variant = await requestExportVariant({ actionLabel: 'Rejalar (Excel)' });
                  if (!variant) return;
                  await exportPlansDetailedToExcel(
                    displayedPlans.length > 0 ? displayedPlans : validPlans,
                    resolvedClients,
                    allSystemPlans,
                    "Kunlik Reja va Bajarilgan Amallar Jadvali (Batafsil)",
                    `Ko'rinish: ${
                      closureTypeFilter === 'done_closed'
                        ? 'Bajarib yopilgan rejalar'
                        : closureTypeFilter === 'undone_closed'
                        ? 'Bajarilmasdan yopilgan rejalar'
                        : 'Barcha rejalar'
                    }`,
                    'Agent_Reja_va_Amallar',
                    variant
                  );
                }}
                className="flex items-center justify-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white px-2.5 py-1.5 rounded-xl text-[11.5px] sm:text-xs font-bold shadow-xs transition min-h-[36px] sm:min-h-[34px] cursor-pointer whitespace-nowrap"
                title="Yopilgan va yopilmagan amallar jadvalini to'liq va batafsil Excel (.xlsx) formatda yuklab olish"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 shrink-0" />
                <span>Excel</span>
              </button>

              <button
                type="button"
                onClick={() => setIsPlanPdfModalOpen(true)}
                className="flex items-center justify-center gap-1.5 bg-neutral-900 hover:bg-black text-white px-2.5 py-1.5 rounded-xl text-[11.5px] sm:text-xs font-bold shadow-xs transition min-h-[36px] sm:min-h-[34px] cursor-pointer whitespace-nowrap"
                title="Yopilgan va yopilmagan amallar jadvalini batafsil PDF / Print / Excel formatda yuklab olish"
              >
                <Printer className="w-3.5 h-3.5 shrink-0" />
                <span>PDF / Print</span>
              </button>
            </>
          )}

          <button
            onClick={() => {
              if (guardOfflineMutation('Kunlik reja tuzish')) return;
              onOpenCreatePlan();
            }}
            disabled={!isOnline}
            title={!isOnline ? OFFLINE_READ_ONLY_MESSAGE : 'Reja tuzish'}
            className={`flex items-center justify-center gap-1.5 bg-rose-700 hover:bg-rose-800 active:bg-rose-900 text-white px-3 py-1.5 rounded-xl text-[11.5px] sm:text-sm font-bold shadow-xs transition min-h-[36px] sm:min-h-[38px] cursor-pointer whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed ${
              displayedPlans.length === 0 && validPlans.length === 0 ? 'col-span-2 sm:col-span-1' : ''
            }`}
          >
            <Plus className="w-3.5 h-3.5 sm:w-4 sm:h-4 stroke-[2.5] shrink-0" />
            <span>Reja tuzish</span>
          </button>
        </div>
      </div>

      {/* Collapsible Filter Toggles Strip */}
      <div className="px-3 sm:px-4 py-2 sm:py-2.5 bg-rose-50/30 border-b border-rose-100 space-y-2 text-xs">
        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-2">
          <div className="grid grid-cols-2 gap-1.5 w-full sm:w-auto sm:flex sm:items-center sm:flex-wrap">
            {/* Bugungi faol rejalar (Default) */}
            <button
              type="button"
              onClick={() => {
                setDateFilter('today_active');
                setClosureTypeFilter('all');
              }}
              className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-xl sm:rounded-lg text-[11px] sm:text-xs font-bold border transition cursor-pointer min-h-[36px] sm:min-h-[32px] leading-tight text-center ${
                dateFilter === 'today_active'
                  ? 'bg-rose-700 text-white border-rose-700 shadow-2xs'
                  : 'bg-white text-neutral-700 border-neutral-200 hover:bg-neutral-50'
              }`}
            >
              <Clock className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Bugungi faol rejalar</span>
            </button>

            {/* Hamma ochiq rejalar (aniq sanaga oid emas, barcha yopilmagan rejalar) */}
            <button
              type="button"
              onClick={() => {
                setDateFilter('all_open');
                setClosureTypeFilter('all');
              }}
              className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-xl sm:rounded-lg text-[11px] sm:text-xs font-bold border transition cursor-pointer min-h-[36px] sm:min-h-[32px] leading-tight text-center ${
                dateFilter === 'all_open'
                  ? 'bg-amber-600 text-white border-amber-600 shadow-2xs'
                  : 'bg-white text-amber-900 border-amber-200 hover:bg-amber-50'
              }`}
            >
              <Unlock className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Hamma ochiq ({allOpenPlansCount})</span>
            </button>

            {/* Sana bo'yicha filtr popup tugmasi */}
            <button
              type="button"
              onClick={() => setActiveFilterModal('date')}
              className={`inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-xl sm:rounded-lg text-[11px] sm:text-xs font-bold border transition cursor-pointer min-h-[36px] sm:min-h-[32px] leading-tight text-center ${
                activeFilterModal === 'date' ||
                (dateFilter !== 'today_active' && dateFilter !== 'all_open')
                  ? 'bg-rose-700 text-white border-rose-700 shadow-2xs'
                  : 'bg-white text-neutral-700 border-neutral-200 hover:bg-neutral-50'
              }`}
            >
              <Calendar className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">
                {dateFilter === 'today_active'
                  ? 'Sana: Bugun (faol)'
                  : dateFilter === 'all_open'
                  ? 'Sana: Hamma ochiq'
                  : dateFilter === 'all'
                  ? 'Sana: Barchasi'
                  : dateFilter === 'today'
                  ? 'Sana: Bugun'
                  : dateFilter === 'yesterday'
                  ? 'Sana: Kecha'
                  : dateFilter === 'custom' && customDate
                  ? `Sana: ${formatDateDMY(customDate)}`
                  : 'Sana: Maxsus'}
              </span>
              <ChevronDown className="w-3.5 h-3.5 shrink-0" />
            </button>

            {/* Yopilish holati popup tugmasi */}
            <button
              type="button"
              onClick={() => setActiveFilterModal('closure')}
              className={`inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-xl sm:rounded-lg text-[11px] sm:text-xs font-bold border transition cursor-pointer min-h-[36px] sm:min-h-[32px] leading-tight text-center ${
                activeFilterModal === 'closure' || closureTypeFilter !== 'all'
                  ? 'bg-neutral-800 text-white border-neutral-800 shadow-2xs'
                  : 'bg-white text-neutral-700 border-neutral-200 hover:bg-neutral-50'
              }`}
            >
              <span className="truncate">
                {closureTypeFilter === 'done_closed'
                  ? 'Yopilish: Bajarildi'
                  : closureTypeFilter === 'undone_closed'
                  ? 'Yopilish: Bajarilmadi'
                  : 'Yopilish: Barchasi'}
              </span>
              <ChevronDown className="w-3.5 h-3.5 shrink-0" />
            </button>

            {/* To'lov bo'yicha popup tugmasi */}
            <button
              type="button"
              onClick={() => setActiveFilterModal('payment')}
              className={`inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-xl sm:rounded-lg text-[11px] sm:text-xs font-bold border transition cursor-pointer min-h-[36px] sm:min-h-[32px] leading-tight text-center ${
                activeFilterModal === 'payment' || paymentFilter !== 'all'
                  ? 'bg-emerald-700 text-white border-emerald-700 shadow-2xs'
                  : 'bg-white text-neutral-700 border-neutral-200 hover:bg-neutral-50'
              }`}
            >
              <span className="truncate">
                {paymentFilter === 'paid_only'
                  ? "To'lov: Pul bergan"
                  : paymentFilter === 'last_paid'
                  ? "To'lov: Oxirgi to'lov"
                  : paymentFilter === 'most_paid'
                  ? "To'lov: Ko'p to'lov"
                  : "To'lov: Barchasi"}
              </span>
              <ChevronDown className="w-3.5 h-3.5 shrink-0" />
            </button>

            {/* Mobile compact count badge inside 2nd column beside To'lov bo'yicha */}
            <div className="sm:hidden inline-flex items-center justify-center px-2.5 py-1.5 rounded-xl bg-white border border-rose-100 text-[11px] font-medium text-neutral-600 min-h-[36px] truncate">
              Ko&apos;rsatilmoqda: <strong className="text-neutral-900 ml-1">{displayedPlans.length} ta</strong>
            </div>
          </div>

          <div className="hidden sm:block text-[11px] font-medium text-neutral-500">
            Ko'rsatilmoqda: <strong className="text-neutral-800">{displayedPlans.length} ta</strong> rejadagi mijoz
          </div>
        </div>
      </div>

      {/* Multi-Selection & Bulk Actions Bar */}
      {displayedPlans.length > 0 && (
        <div className="px-4 py-2.5 bg-neutral-50 border-b border-neutral-200 flex flex-wrap items-center justify-between gap-2 text-xs">
          <label className="inline-flex items-center gap-2 font-bold text-neutral-800 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={
                displayedPlans.length > 0 &&
                displayedPlans.every((p) => selectedPlanIds.includes(p.id))
              }
              onChange={toggleSelectAllDisplayed}
              className="w-4 h-4 rounded border-neutral-300 text-rose-700 focus:ring-rose-500 cursor-pointer"
            />
            <span>
              Mijozlarni tanlash ({selectedPlanIds.filter((id) => displayedPlans.some((p) => p.id === id)).length} / {displayedPlans.length} ta tanlandi)
            </span>
          </label>

          <div className="flex items-center gap-2 flex-wrap">
            {/* Reopen button if any closed items are selected */}
            {selectedPlanIds.some((id) => closedPlans.some((p) => p.id === id)) && (
              <button
                type="button"
                onClick={handleOpenReopenBulk}
                disabled={!isOnline}
                title={!isOnline ? OFFLINE_READ_ONLY_MESSAGE : undefined}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold shadow-xs transition cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
              >
                <Unlock className="w-3.5 h-3.5" />
                <span>
                  Yopilganlarni qayta ochish ({selectedPlanIds.filter((id) => closedPlans.some((p) => p.id === id)).length} ta)
                </span>
              </button>
            )}

            {/* Remove from plan button if any items are selected */}
            {selectedPlanIds.filter((id) => displayedPlans.some((p) => p.id === id)).length > 0 && (
              <button
                type="button"
                onClick={handleOpenRemoveBulk}
                disabled={!isOnline}
                title={!isOnline ? OFFLINE_READ_ONLY_MESSAGE : undefined}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-700 hover:bg-rose-800 text-white text-xs font-bold shadow-xs transition cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>
                  Rejadan olib tashlash ({selectedPlanIds.filter((id) => displayedPlans.some((p) => p.id === id)).length} ta)
                </span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Plan List */}
      <div className="p-3 sm:p-4">
        {displayedPlans.length === 0 ? (
          <div className="p-8 text-center rounded-2xl bg-neutral-50 border border-neutral-200 space-y-3">
            <CalendarCheck className="w-8 h-8 text-neutral-400 mx-auto" />
            <h3 className="text-sm font-bold text-neutral-800">
              {closureTypeFilter === 'done_closed'
                ? "Bajarib yopilgan mijozlar mavjud emas"
                : closureTypeFilter === 'undone_closed'
                ? "Bajarilmasdan yopilgan mijozlar mavjud emas"
                : dateFilter === 'today_active'
                ? "Bugungi faol rejalar mavjud emas"
                : dateFilter === 'all_open'
                ? "Ochiq rejalar mavjud emas"
                : "Rejalashtirilgan mijozlar yo'q"}
            </h3>
            <div className="flex flex-wrap items-center justify-center gap-2">
              {dateFilter === 'today_active' && allOpenPlansCount > 0 && (
                <button
                  type="button"
                  onClick={() => setDateFilter('all_open')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold transition shadow-xs cursor-pointer"
                >
                  <Unlock className="w-4 h-4" />
                  <span>Hamma ochiq rejalarni ko'rish ({allOpenPlansCount} ta)</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  if (guardOfflineMutation('Kunlik reja tuzish')) return;
                  onOpenCreatePlan();
                }}
                disabled={!isOnline}
                title={!isOnline ? OFFLINE_READ_ONLY_MESSAGE : 'Mijozlarni tanlash'}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-700 hover:bg-rose-800 text-white text-xs font-bold transition shadow-xs cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
              >
                <Plus className="w-4 h-4" />
                <span>Mijozlarni tanlash</span>
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Desktop / Tablet Compact Table with Sticky Swipe Controls & Sticky Headers */}
            <div className="hidden md:block rounded-2xl border border-rose-100 overflow-hidden bg-white">
              <StickyTableWrapper>
                <table className="w-full min-w-[1280px] text-left text-xs border-collapse">
                  <thead className="bg-rose-50 border-b border-black text-neutral-800 font-bold uppercase text-[11px] sticky top-0 z-20">
                    <tr>
                    <th className="py-2.5 px-2 w-[56px] min-w-[56px] max-w-[56px] text-center bg-rose-50 border-r border-rose-200 border-b border-black sticky left-0 z-30">
                      <div className="flex items-center justify-center gap-1">
                        <input
                          type="checkbox"
                          checked={
                            displayedPlans.length > 0 &&
                            displayedPlans.every((p) => selectedPlanIds.includes(p.id))
                          }
                          onChange={toggleSelectAllDisplayed}
                          className="w-3.5 h-3.5 rounded border-neutral-300 text-rose-700 focus:ring-rose-500 cursor-pointer"
                          title="Barchasini tanlash"
                        />
                      </div>
                    </th>
                    <th className="py-2.5 px-2.5 w-[225px] min-w-[225px] max-w-[225px] bg-rose-50 border-r-2 border-rose-300 border-b border-black sticky left-[56px] z-30 shadow-[3px_0_6px_-2px_rgba(0,0,0,0.08)]">
                      Mijoz va Manzil
                    </th>
                    <th className="py-2.5 px-2 min-w-[130px] border-b border-black">Joriy qarz / Haqdorlik</th>
                    <th className="py-2.5 px-2 min-w-[190px] border-b border-black">Oxirgi pul bergan va mahsulot sanasi</th>
                    <th className="py-2.5 px-2 min-w-[130px] border-b border-black">Reja izohi</th>
                    <th className="py-2.5 px-2 min-w-[125px] border-b border-black">Holati</th>
                    <th className="py-2.5 px-2 min-w-[195px] border-b border-black">Qilingan amal va Mahsulot</th>
                    <th className="py-2.5 px-2 min-w-[115px] text-right border-b border-black">To'lov / Qarz</th>
                    <th className="py-2.5 px-2 min-w-[125px] text-center border-b border-black">Amallar</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black">
                  {displayedPlans.map((item, idx) => {
                    const isClosed = item.isClosed || item.status === 'yopildi';
                    const isDone = item.status === 'bajarildi';
                    const isEditingThisNote = editingNoteId === item.id;
                    const isSelected = selectedPlanIds.includes(item.id);
                    const { paidAmount, debtAmount } = calcPlanFinancials(item);
                    const lastOps =
                      lastOpsByClientId.get(item.clientId) || EMPTY_CLIENT_LAST_OPERATIONS;

                    const isHighlighted =
                      highlightedPlanId === item.id ||
                      (navigationTarget?.clientId === item.clientId &&
                        !highlightedPlanId);
                    const stickyRowBg = isHighlighted
                      ? 'bg-indigo-50'
                      : isSelected
                      ? 'bg-rose-50'
                      : isClosed
                      ? 'bg-neutral-100'
                      : idx % 2 === 1
                      ? 'bg-neutral-50'
                      : 'bg-white';

                    return (
                      <tr
                        id={`agent-plan-row-${item.id}`}
                        key={item.id}
                        onClick={() => {
                          onOpenExecuteModal(item);
                        }}
                        className={`transition-colors cursor-pointer border-b border-black ${
                          isHighlighted
                            ? 'bg-indigo-50/90 ring-2 ring-inset ring-indigo-500'
                            : isSelected
                            ? 'bg-rose-50/60'
                            : isClosed
                            ? 'bg-neutral-50/70 hover:bg-neutral-100/80 opacity-90'
                            : idx % 2 === 1
                            ? 'bg-neutral-50/50 hover:bg-rose-50/30'
                            : 'bg-white hover:bg-rose-50/30'
                        }`}
                      >
                        {/* 1. Index + Selection Checkbox */}
                        <td
                          className={`py-2.5 px-2 w-[56px] min-w-[56px] max-w-[56px] text-center font-mono text-neutral-400 text-[11px] border-r border-neutral-200 border-b border-black sticky left-0 z-10 ${stickyRowBg}`}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="flex items-center justify-center gap-1">
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={(e) => toggleSelectPlanItem(item.id, e)}
                              className="w-3.5 h-3.5 rounded border-neutral-300 text-rose-700 focus:ring-rose-500 cursor-pointer"
                              title="Tanlash"
                            />
                            <span>{idx + 1}</span>
                          </div>
                        </td>

                        {/* 2. Client & Address + Creator badge */}
                        <td className={`py-2.5 px-2.5 w-[225px] min-w-[225px] max-w-[225px] border-r-2 border-rose-200 border-b border-black sticky left-[56px] z-10 overflow-hidden shadow-[3px_0_6px_-2px_rgba(0,0,0,0.08)] ${stickyRowBg}`}>
                          <div className="font-bold text-neutral-900 flex items-center gap-1.5 leading-tight truncate">
                            <span className="truncate">{item.clientName}</span>
                            {isClosed && (
                              <span className="inline-flex items-center gap-0.5 px-1 py-0.2 rounded text-[9px] font-bold bg-neutral-200 text-neutral-700 shrink-0">
                                <Lock className="w-2.5 h-2.5" />
                                <span>Yopiq</span>
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1 text-neutral-500 text-[11px] font-mono mt-0.5">
                            <Phone className="w-3 h-3 text-neutral-400 shrink-0" />
                            <span>{item.clientPhone}</span>
                          </div>
                          <div className="flex items-center gap-1 text-neutral-600 text-[10px] mt-0.5 truncate">
                            <MapPin className="w-2.5 h-2.5 text-rose-600 shrink-0" />
                            <span className="truncate" title={item.clientAddress}>
                              {[item.clientRegion, item.clientDistrict].filter(Boolean).join(', ') || item.clientAddress || "Manzil yo'q"}
                              {item.clientLandmark ? ` (${item.clientLandmark})` : ''}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                            <span className="flex items-center gap-1 text-neutral-500 text-[10px] font-mono">
                              <Calendar className="w-2.5 h-2.5 text-neutral-400 shrink-0" />
                              <span>{formatDateDMY(item.planDate || item.createdAt)}</span>
                            </span>
                            <span className="inline-flex items-center gap-0.5 text-[9.5px] font-bold px-1.5 py-0.2 rounded bg-indigo-50 text-indigo-700 border border-indigo-200">
                              <User className="w-2.5 h-2.5 text-indigo-600" />
                              <span>Reja tuzdi: {getAgentDisplayName(item.agentUsername)}</span>
                            </span>
                            {(() => {
                              const executor =
                                item.lastExecutedBy ||
                                (item.actionsHistory && item.actionsHistory.length > 0
                                  ? item.actionsHistory[0].author
                                  : undefined);
                              if (!executor) return null;
                              return (
                                <span className="inline-flex items-center gap-0.5 text-[9.5px] font-bold px-1.5 py-0.2 rounded bg-emerald-50 text-emerald-800 border border-emerald-200">
                                  <CheckCircle2 className="w-2.5 h-2.5 text-emerald-600" />
                                  <span>Amal bajardi: {getAgentDisplayName(executor)}</span>
                                </span>
                              );
                            })()}
                            {isClosed && item.closedBy && (
                              <span className="inline-flex items-center gap-0.5 text-[9.5px] font-bold px-1.5 py-0.2 rounded bg-neutral-100 text-neutral-700 border border-neutral-300">
                                <Lock className="w-2.5 h-2.5 text-neutral-600" />
                                <span>Yopdi: {getAgentDisplayName(item.closedBy)}</span>
                              </span>
                            )}
                          </div>
                        </td>

                        {/* 2.2. Joriy qarz / Haqdorlik (Alohida ustun) */}
                        <td className="py-2.5 px-2 border-b border-black">
                          <div className="space-y-1 text-[10.5px]">
                            {lastOps.currentDebt > 0 && (
                              <div className="bg-rose-50 border border-rose-200 rounded-lg px-2 py-1">
                                <div className="text-[9.5px] font-bold uppercase text-rose-800">
                                  Qarzdorlik:
                                </div>
                                <div className="font-mono font-extrabold text-rose-700">
                                  {formatMoney(lastOps.currentDebt)}
                                </div>
                              </div>
                            )}
                            {lastOps.currentAdvance > 0 && (
                              <div className="bg-emerald-50 border border-emerald-200 rounded-lg px-2 py-1">
                                <div className="text-[9.5px] font-bold uppercase text-emerald-800">
                                  Haqdorlik:
                                </div>
                                <div className="font-mono font-extrabold text-emerald-700">
                                  {formatMoney(lastOps.currentAdvance)}
                                </div>
                              </div>
                            )}
                            {lastOps.currentDebt <= 0 && lastOps.currentAdvance <= 0 && (
                              <span className="inline-block px-2 py-0.5 rounded-md bg-neutral-100 text-neutral-500 font-mono text-[10px] border border-neutral-200">
                                0 USD
                              </span>
                            )}
                          </div>
                        </td>

                        {/* 2.5. Last Payment & Product Operation Dates (d/m/y without hours) */}
                        <td className="py-2.5 px-2 border-b border-black">
                          <div className="space-y-1.5 text-[10.5px]">
                            <div className="bg-emerald-50/70 border border-emerald-200/80 rounded-lg px-2 py-1">
                              <div className="font-bold text-emerald-950 flex items-center gap-1">
                                <Clock className="w-2.5 h-2.5 text-emerald-700 shrink-0" />
                                <span>Oxirgi pul bergan:</span>
                              </div>
                              {lastOps.lastPaymentFormatted ? (
                                <div className="font-mono font-semibold text-emerald-900 mt-0.5">
                                  {lastOps.lastPaymentFormatted}
                                </div>
                              ) : (
                                <div className="text-neutral-400 italic mt-0.5">To'lov yo'q</div>
                              )}
                            </div>

                            <div className="bg-amber-50/70 border border-amber-200/80 rounded-lg px-2 py-1">
                              <div className="font-bold text-amber-950 flex items-center gap-1">
                                <Package className="w-2.5 h-2.5 text-amber-700 shrink-0" />
                                <span>
                                  {lastOps.lastProductType === 'qaytarilgan'
                                    ? 'Mahsulot qaytarilgan:'
                                    : lastOps.lastProductType === 'berilgan'
                                    ? 'Mahsulot berilgan:'
                                    : 'Oxirgi mahsulot:'}
                                </span>
                              </div>
                              {lastOps.lastProductFormatted ? (
                                <div className="font-mono font-semibold text-amber-900 mt-0.5">
                                  {lastOps.lastProductFormatted}
                                </div>
                              ) : (
                                <div className="text-neutral-400 italic mt-0.5">Amaliyot yo'q</div>
                              )}
                            </div>
                          </div>
                        </td>

                        {/* 3. Plan Note */}
                        <td
                          className="py-2.5 px-2 border-b border-black"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {isEditingThisNote && !isClosed && isOnline ? (
                            <div className="flex items-center gap-1">
                              <input
                                type="text"
                                value={tempNote}
                                onChange={(e) => setTempNote(e.target.value)}
                                placeholder="Izoh..."
                                className="px-2 py-1 text-[11px] border border-rose-300 rounded-lg outline-none bg-white w-full"
                                autoFocus
                              />
                              <button
                                onClick={(e) => handleSaveNote(item.id, e)}
                                disabled={!isOnline}
                                className="p-1 rounded bg-rose-700 text-white hover:bg-rose-800 shrink-0 disabled:opacity-45 disabled:cursor-not-allowed"
                                title={!isOnline ? OFFLINE_READ_ONLY_MESSAGE : 'Saqlash'}
                              >
                                <Check className="w-3 h-3" />
                              </button>
                              <button
                                onClick={handleCancelEditNote}
                                className="p-1 rounded bg-neutral-200 text-neutral-700 hover:bg-neutral-300 shrink-0"
                                title="Bekor qilish"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </div>
                          ) : (
                            <div className="flex items-center justify-between gap-1 group">
                              <span
                                className="text-[11px] text-neutral-700 truncate"
                                title={item.planNote || "Izoh qo'shish"}
                              >
                                {item.planNote ? (
                                  <span className="font-medium text-neutral-900">{item.planNote}</span>
                                ) : (
                                  <span className="text-neutral-400 italic">Izoh yo'q</span>
                                )}
                              </span>
                              {!isClosed && (
                                <button
                                  onClick={(e) => handleStartEditNote(item, e)}
                                  disabled={!isOnline}
                                  className="opacity-50 hover:opacity-100 p-1 rounded hover:bg-rose-50 text-rose-700 transition shrink-0 disabled:opacity-30 disabled:cursor-not-allowed"
                                  title={!isOnline ? OFFLINE_READ_ONLY_MESSAGE : 'Izohni tahrirlash'}
                                >
                                  <Edit3 className="w-3 h-3" />
                                </button>
                              )}
                            </div>
                          )}
                        </td>

                        {/* 4. Status (NOTE: reopenReason is NEVER shown to agents, only to admins!) */}
                        <td className="py-2.5 px-2.5 border-b border-black">
                          {isClosed ? (
                            <div className="space-y-0.5">
                              {isPlanClosedWithoutAction(item) ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-300">
                                  <Lock className="w-2.5 h-2.5 text-amber-700" />
                                  <span>Bajarilmasdan yopilgan</span>
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-100 text-emerald-900 border border-emerald-300">
                                  <CheckCircle2 className="w-2.5 h-2.5 text-emerald-700" />
                                  <span>Bajarib yopilgan</span>
                                </span>
                              )}
                              {item.closeReason && (
                                <div
                                  className="text-[10px] font-bold text-rose-900 bg-rose-50 border border-rose-200 rounded px-1.5 py-0.5 max-w-[150px] truncate"
                                  title={`Yopilish sababi: ${item.closeReason}`}
                                >
                                  Sabab: {item.closeReason}
                                </div>
                              )}
                            </div>
                          ) : isDone ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                              <CheckCircle2 className="w-2.5 h-2.5 text-emerald-700" />
                              <span>
                                Bajarildi {item.actionsCount && item.actionsCount > 1 ? `(${item.actionsCount})` : ''}
                              </span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
                              <span>Jarayonda</span>
                            </span>
                          )}
                        </td>

                        {/* 5. Action done & Planned Action / Planned Amount & Products */}
                        <td className="py-2.5 px-2.5 border-b border-black">
                          <div className="space-y-1">
                            {/* Tanlangan reja amali va undirish summasi */}
                            {(item.plannedAction || (item.plannedAmount && item.plannedAmount > 0)) && (
                              <div className="flex flex-wrap items-center gap-1">
                                {item.plannedAction && (
                                  <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-50 text-amber-900 border border-amber-200">
                                    Reja: {formatPlannedActionLabel(item.plannedAction)}
                                  </span>
                                )}
                                {item.plannedAmount !== undefined && item.plannedAmount > 0 && (
                                  <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-emerald-50 text-emerald-900 border border-emerald-200">
                                    Undirish: {formatMoney(item.plannedAmount)}
                                  </span>
                                )}
                              </div>
                            )}

                            {item.actionDone ? (
                              <div className="space-y-1">
                                {/* Visit / Call badge */}
                                <div className="flex flex-wrap items-center gap-1">
                                  <span
                                    className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                      item.actionDone === 'joyiga borildi'
                                        ? 'bg-rose-100 text-rose-900 border border-rose-200'
                                        : item.actionDone === 'telefon qilindi'
                                        ? 'bg-blue-100 text-blue-900 border border-blue-200'
                                        : 'bg-neutral-100 text-neutral-800 border border-neutral-200'
                                    }`}
                                  >
                                    Bajardi:{' '}
                                    {item.actionDone === 'joyiga borildi'
                                      ? 'Joyiga borildi'
                                      : item.actionDone === 'telefon qilindi'
                                      ? 'Telefon qilindi'
                                      : item.actionDone === 'telefon qilindi + joyiga borildi'
                                      ? 'Telefon + Joyiga borildi'
                                      : item.actionDone}
                                  </span>

                                  {/* Payment / Credit type badge */}
                                  {item.deliveryPayment && (
                                    <span
                                      className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                        item.deliveryPayment.paymentType === 'qarzga'
                                          ? 'bg-rose-100 text-rose-800 border border-rose-300'
                                          : 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                                      }`}
                                    >
                                      {item.deliveryPayment.paymentType === 'qarzga'
                                        ? 'Qarzga (Nasiya)'
                                        : `${item.deliveryPayment.paymentLabel || item.deliveryPayment.paymentType}`}
                                    </span>
                                  )}
                                </div>

                                {/* Delivered Products info */}
                                {(() => {
                                  const soldData = getPlanSoldProductsData(item);
                                  if (soldData.productsDelivered.length === 0) return null;
                                  return (
                                    <div className="space-y-1">
                                      <div className="space-y-0.5">
                                        {soldData.productsDelivered.map((p, pIdx) => (
                                          <div
                                            key={p.id || pIdx}
                                            className="text-[11px] text-neutral-800 font-medium leading-snug whitespace-normal break-words flex items-start gap-1"
                                          >
                                            <Package className="w-3 h-3 text-rose-700 shrink-0 mt-0.5" />
                                            <span className="min-w-0">
                                              <strong className="font-mono text-rose-900">{p.quantity} {p.unit}</strong>{' '}
                                              {p.name}
                                            </span>
                                          </div>
                                        ))}
                                      </div>
                                      {!isClosed && (
                                        <button
                                          type="button"
                                          disabled={!isOnline}
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            if (guardOfflineMutation('Sotilgan mahsulotlarni tahrirlash')) return;
                                            onOpenExecuteModal(item, true);
                                          }}
                                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-700 hover:bg-rose-800 text-white text-[10px] font-bold transition cursor-pointer shadow-2xs disabled:opacity-45 disabled:cursor-not-allowed"
                                          title={
                                            !isOnline
                                              ? OFFLINE_READ_ONLY_MESSAGE
                                              : "Sotilgan mahsulotlarga va to'lov turiga o'zgartirish kiritish yoki bekor qilish"
                                          }
                                        >
                                          <Edit3 className="w-2.5 h-2.5" />
                                          <span>Mahsulotga o'zgartirish kiritish</span>
                                        </button>
                                      )}
                                    </div>
                                  );
                                })()}

                                {/* Returned Products info */}
                                {item.productsReturned && item.productsReturned.length > 0 && (
                                  <div className="space-y-0.5">
                                    {item.productsReturned.map((p, rIdx) => (
                                      <div
                                        key={p.productId || rIdx}
                                        className="text-[10.5px] text-amber-800 font-medium leading-snug whitespace-normal break-words flex items-start gap-1"
                                      >
                                        <RotateCcw className="w-2.5 h-2.5 text-amber-700 shrink-0 mt-0.5" />
                                        <span className="min-w-0">
                                          Qaytdi: <strong className="font-mono">{p.quantity} {p.unit}</strong> {p.name}
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                )}

                                {/* Who executed actions on this plan */}
                                {(() => {
                                  const authors = Array.from(
                                    new Set(
                                      (item.actionsHistory || [])
                                        .map((a) => a.author)
                                        .filter(Boolean)
                                    )
                                  );
                                  const primaryExec = item.lastExecutedBy || authors[0];
                                  if (!primaryExec) return null;
                                  return (
                                    <div className="text-[9.5px] font-bold text-indigo-900 bg-indigo-50/80 border border-indigo-200/80 rounded px-1.5 py-0.5 inline-flex items-center gap-1 flex-wrap">
                                      <User className="w-2.5 h-2.5 text-indigo-700 shrink-0" />
                                      <span>
                                        Bajargan:{' '}
                                        {authors.length > 1
                                          ? authors.map((a) => getAgentDisplayName(a)).join(', ')
                                          : getAgentDisplayName(primaryExec)}
                                      </span>
                                    </div>
                                  );
                                })()}
                              </div>
                            ) : (
                              <span className="text-neutral-400 italic text-[11px] block">
                                Bajarilishi kutilmoqda
                              </span>
                            )}
                          </div>
                        </td>

                        {/* 6. Financial: To'lov / Qarz alohida */}
                        <td className="py-2.5 px-2.5 text-right border-b border-black">
                          <div className="space-y-1 flex flex-col items-end">
                            {paidAmount > 0 && debtAmount > 0 ? (
                              <div className="space-y-0.5 text-right">
                                <div
                                  className="font-mono font-bold text-emerald-700 text-[11px] leading-tight"
                                  title="To'lov summasi"
                                >
                                  To'lov: +{formatMoney(paidAmount)}
                                </div>
                                <div
                                  className="font-mono font-bold text-rose-700 text-[11px] leading-tight"
                                  title="Qarzga yozilgan summa"
                                >
                                  Qarz: +{formatMoney(debtAmount)}
                                </div>
                              </div>
                            ) : paidAmount > 0 ? (
                              <div
                                className="font-mono font-bold text-emerald-700 text-[11px]"
                                title="To'lov summasi"
                              >
                                To'lov: +{formatMoney(paidAmount)}
                              </div>
                            ) : debtAmount > 0 ? (
                              <div
                                className="font-mono font-bold text-rose-700 text-[11px]"
                                title="Qarzga yozilgan summa"
                              >
                                Qarz: +{formatMoney(debtAmount)}
                              </div>
                            ) : item.plannedAmount && item.plannedAmount > 0 ? (
                              <div
                                className="font-mono font-semibold text-neutral-600 text-[10px]"
                                title="Rejadagi undirish summasi"
                              >
                                Reja: {formatMoney(item.plannedAmount)}
                              </div>
                            ) : (
                              <span className="text-neutral-400 text-xs">-</span>
                            )}
                            {!isClosed &&
                              (getPlanFinancialActionData(item).totalFinancialAmount > 0 ||
                                paidAmount > 0) && (
                                <button
                                  type="button"
                                  disabled={!isOnline}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    if (guardOfflineMutation("To'lovni o'zgartirish")) return;
                                    onOpenExecuteModal(item, false, true);
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-700 hover:bg-emerald-800 text-white text-[10px] font-bold transition cursor-pointer shadow-2xs disabled:opacity-45 disabled:cursor-not-allowed"
                                  title={
                                    !isOnline
                                      ? OFFLINE_READ_ONLY_MESSAGE
                                      : "Moliyaviy amaliyotga (to'lovga) o'zgartirish kiritish yoki bekor qilish"
                                  }
                                >
                                  <Edit3 className="w-2.5 h-2.5" />
                                  <span>To&apos;lovni o&apos;zgartirish</span>
                                </button>
                              )}
                          </div>
                        </td>

                        {/* 7. Actions & Close / Reopen */}
                        <td
                          className="py-2.5 px-2 text-center border-b border-black"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {(() => {
                            if (isClosed) {
                              return (
                                <div className="flex flex-col items-center justify-center gap-1">
                                  <div className="flex items-center justify-center gap-1 flex-wrap">
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        onOpenExecuteModal(item);
                                      }}
                                      className="px-2 py-1 rounded-lg bg-neutral-700 hover:bg-neutral-800 text-white text-[10px] font-bold transition flex items-center gap-1 cursor-pointer shadow-2xs"
                                      title="Yopilgan rejani ko'rish (tahrirlash uchun avval qayta oching)"
                                    >
                                      <Eye className="w-3 h-3" />
                                      <span>Ko&apos;rish</span>
                                    </button>
                                    <button
                                      type="button"
                                      disabled={!isOnline}
                                      onClick={(e) => handleOpenReopenSingle(item, e)}
                                      className="px-2 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[10px] font-bold transition flex items-center gap-1 cursor-pointer shadow-2xs disabled:opacity-45 disabled:cursor-not-allowed"
                                      title={
                                        !isOnline
                                          ? OFFLINE_READ_ONLY_MESSAGE
                                          : 'Yopilgan mijozni izoh bilan qayta ochish'
                                      }
                                    >
                                      <Unlock className="w-3 h-3" />
                                      <span>Qayta ochish</span>
                                    </button>
                                    <button
                                      type="button"
                                      disabled={!isOnline}
                                      onClick={(e) => handleOpenRemoveSingle(item, e)}
                                      className="px-1.5 py-1 rounded-lg border border-neutral-300 hover:border-rose-300 hover:bg-rose-50 text-neutral-600 hover:text-rose-700 text-[10px] font-bold transition flex items-center gap-0.5 cursor-pointer shadow-2xs disabled:opacity-45 disabled:cursor-not-allowed"
                                      title={!isOnline ? OFFLINE_READ_ONLY_MESSAGE : 'Rejadan olib tashlash'}
                                    >
                                      <Trash2 className="w-3 h-3 text-rose-600" />
                                      <span>Olib tashlash</span>
                                    </button>
                                  </div>
                                </div>
                              );
                            }

                            return (
                              <div className="flex items-center justify-center gap-1 flex-wrap">
                                <button
                                  type="button"
                                  disabled={!isOnline}
                                  onClick={() => handleOpenConfirmClose(item)}
                                  className="px-2.5 py-1 rounded-lg border border-rose-300 hover:bg-rose-50 text-rose-800 text-[11px] font-bold transition flex items-center justify-center gap-1 cursor-pointer shadow-2xs disabled:opacity-45 disabled:cursor-not-allowed"
                                  title={!isOnline ? OFFLINE_READ_ONLY_MESSAGE : 'Oxirgi marta yopish'}
                                >
                                  <Lock className="w-3 h-3 text-rose-700" />
                                  <span>Yopish</span>
                                </button>
                              </div>
                            );
                          })()}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                </table>
              </StickyTableWrapper>
            </div>

            {/* Mobile Compact Cards View: Shows ONLY client name, plan date & note */}
            <div className="block md:hidden space-y-2">
              {displayedPlans.map((item, idx) => {
                const isClosed = item.isClosed || item.status === 'yopildi';
                const isSelected = selectedPlanIds.includes(item.id);
                const isHighlighted =
                  highlightedPlanId === item.id ||
                  (navigationTarget?.clientId === item.clientId &&
                    !highlightedPlanId);

                return (
                  <div
                    id={`agent-plan-card-${item.id}`}
                    key={item.id}
                    onClick={() => {
                      onOpenExecuteModal(item);
                    }}
                    className={`p-3 rounded-2xl border transition-colors cursor-pointer ${
                      isHighlighted
                        ? 'bg-indigo-50/90 border-indigo-500 ring-2 ring-indigo-400 shadow-sm'
                        : isSelected
                        ? 'bg-rose-50/70 border-rose-300 shadow-xs'
                        : isClosed
                        ? 'bg-neutral-50 border-neutral-200 hover:border-rose-200 opacity-90'
                        : 'bg-white border-rose-100 hover:border-rose-300 shadow-xs'
                    }`}
                  >
                    {/* Top Row: Checkbox, #, Client Name & Action */}
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => toggleSelectPlanItem(item.id, e)}
                          className="w-4 h-4 rounded border-neutral-300 text-rose-700 focus:ring-rose-500 cursor-pointer shrink-0"
                          title="Tanlash"
                        />
                        <span className="font-mono text-[11px] text-neutral-400 font-bold shrink-0">
                          #{idx + 1}
                        </span>
                        <span className="font-bold text-neutral-900 text-sm truncate">
                          {item.clientName}
                        </span>
                        {isClosed && (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded text-[9px] font-bold bg-neutral-200 text-neutral-700 shrink-0">
                            <Lock className="w-2.5 h-2.5" />
                            <span>Yopiq</span>
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                        {!isClosed ? (
                          <button
                            type="button"
                            disabled={!isOnline}
                            title={!isOnline ? OFFLINE_READ_ONLY_MESSAGE : 'Yopish'}
                            onClick={() => handleOpenConfirmClose(item)}
                            className="px-2.5 py-1 rounded-lg border border-rose-300 text-rose-800 text-[11px] font-bold cursor-pointer hover:bg-rose-50 flex items-center gap-1 shadow-2xs disabled:opacity-45 disabled:cursor-not-allowed"
                          >
                            <Lock className="w-3 h-3 text-rose-700" />
                            <span>Yopish</span>
                          </button>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onOpenExecuteModal(item);
                              }}
                              className="px-2 py-1 rounded-lg bg-neutral-700 hover:bg-neutral-800 text-white text-[10px] font-bold cursor-pointer flex items-center gap-1"
                              title="Ko'rish"
                            >
                              <Eye className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              disabled={!isOnline}
                              onClick={(e) => handleOpenReopenSingle(item, e)}
                              className="px-2 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[10px] font-bold cursor-pointer flex items-center gap-1 disabled:opacity-45 disabled:cursor-not-allowed"
                              title={!isOnline ? OFFLINE_READ_ONLY_MESSAGE : 'Qayta ochish'}
                            >
                              <Unlock className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              disabled={!isOnline}
                              onClick={(e) => handleOpenRemoveSingle(item, e)}
                              className="px-2 py-1 rounded-lg border border-neutral-300 hover:border-rose-300 text-neutral-600 hover:text-rose-700 hover:bg-rose-50 text-[10px] font-bold cursor-pointer flex items-center gap-1 disabled:opacity-45 disabled:cursor-not-allowed"
                              title={!isOnline ? OFFLINE_READ_ONLY_MESSAGE : 'Rejadan olib tashlash'}
                            >
                              <Trash2 className="w-3 h-3 text-rose-600" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    {/* Plan Date */}
                    <div className="mt-1.5 flex items-center gap-1 text-[11px] text-neutral-500 font-mono">
                      <Calendar className="w-3 h-3 text-neutral-400 shrink-0" />
                      <span>Reja sanasi: {formatDateDMY(item.planDate || item.createdAt)}</span>
                    </div>

                    {/* Plan Note */}
                    <div className="mt-1.5 text-[11px] text-neutral-700 bg-rose-50/50 px-2.5 py-1.5 rounded-lg border border-rose-100/80">
                      <span className="font-semibold text-rose-950">Izoh: </span>
                      <span className={item.planNote ? 'text-neutral-800' : 'text-neutral-400 italic'}>
                        {item.planNote || "Izoh yo'q"}
                      </span>
                    </div>

                    {/* Sold Products on Mobile (Compact, full product names) */}
                    {!isClosed && (() => {
                      const soldData = getPlanSoldProductsData(item);
                      if (soldData.productsDelivered.length === 0) return null;
                      return (
                        <div className="mt-1.5 px-2.5 py-1.5 rounded-lg bg-indigo-50/60 border border-indigo-100 space-y-1">
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="text-[10px] font-bold text-indigo-900 flex items-center gap-1">
                              <Package className="w-3 h-3 text-indigo-700 shrink-0" />
                              <span>Sotilgan ({soldData.productsDelivered.length} ta):</span>
                            </span>
                            {!isClosed && (
                              <button
                                type="button"
                                disabled={!isOnline}
                                title={!isOnline ? OFFLINE_READ_ONLY_MESSAGE : "O'zgartirish"}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (guardOfflineMutation('Sotilgan mahsulotlarni tahrirlash')) return;
                                  onOpenExecuteModal(item, true);
                                }}
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-700 hover:bg-rose-800 text-white text-[9.5px] font-bold cursor-pointer shrink-0 disabled:opacity-45 disabled:cursor-not-allowed"
                              >
                                <Edit3 className="w-2.5 h-2.5" />
                                <span>O&apos;zgartirish</span>
                              </button>
                            )}
                          </div>
                          <div className="space-y-0.5">
                            {soldData.productsDelivered.map((p, pIdx) => (
                              <div
                                key={p.id || pIdx}
                                className="text-[11px] leading-snug text-neutral-900 whitespace-normal break-words flex items-start justify-between gap-2 bg-white/85 px-2 py-1 rounded border border-indigo-100/80"
                              >
                                <span className="font-medium flex-1 min-w-0 break-words">
                                  {p.name}
                                </span>
                                <span className="font-mono font-bold text-rose-900 shrink-0 whitespace-nowrap text-[10.5px]">
                                  {p.quantity} {p.unit}
                                  {p.totalPrice > 0 ? ` · ${formatMoney(p.totalPrice)}` : ''}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      );
                    })()}

                    {/* Returned Products on Mobile (Compact, full product names) */}
                    {item.productsReturned && item.productsReturned.length > 0 && (
                      <div className="mt-1.5 px-2.5 py-1.5 rounded-lg bg-amber-50/70 border border-amber-200/80 space-y-0.5">
                        <div className="text-[10px] font-bold text-amber-900 flex items-center gap-1">
                          <RotateCcw className="w-2.5 h-2.5 text-amber-700 shrink-0" />
                          <span>Qaytarilgan ({item.productsReturned.length} ta):</span>
                        </div>
                        {item.productsReturned.map((p, rIdx) => (
                          <div
                            key={p.productId || rIdx}
                            className="text-[10.5px] leading-snug text-amber-950 whitespace-normal break-words flex items-start justify-between gap-2"
                          >
                            <span className="flex-1 min-w-0 break-words">{p.name}</span>
                            <span className="font-mono font-bold shrink-0 whitespace-nowrap">
                              {p.quantity} {p.unit}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>

      {/* Reopen Modal: Yopilgan rejadagi mijozlarni qayta ochish (Bittalab yoki Ko'plab) */}
      {reopenModalTargetIds && reopenModalTargetIds.length > 0 && isOnline && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-2.5 sm:p-4 animate-in fade-in duration-150"
        >
          <div className="bg-white rounded-2xl sm:rounded-3xl max-w-lg w-full max-h-[86dvh] flex flex-col overflow-hidden shadow-2xl border border-emerald-100">
            <div className="px-4 py-3 border-b border-emerald-100 bg-emerald-50/40 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2.5 text-emerald-700 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-emerald-100 flex items-center justify-center shrink-0">
                  <Unlock className="w-4 h-4 text-emerald-700" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm sm:text-base font-bold font-display text-neutral-900 truncate">
                    Yopilganlarni qayta ochish ({reopenModalTargetIds.length} ta)
                  </h3>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setReopenModalTargetIds(null);
                  setReopenReason('');
                }}
                className="p-1.5 rounded-lg text-neutral-400 hover:text-neutral-700 hover:bg-neutral-100 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3.5 sm:p-4 overflow-y-auto flex-1 space-y-3">
              <div className="p-2.5 rounded-xl bg-emerald-50/70 border border-emerald-200 text-xs text-emerald-950 space-y-1">
                <div className="font-bold">Tanlangan mijozlar:</div>
                <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                  {reopenModalClients.map((c) => (
                    <span
                      key={c.id}
                      className="px-2 py-0.5 rounded-lg bg-white border border-emerald-200 font-semibold text-neutral-800 text-[11px]"
                    >
                      {c.clientName}
                    </span>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-neutral-700">
                  Qayta ochish izohi (majburiy): <span className="text-rose-600">*</span>
                </label>

                <div className="flex flex-wrap gap-1">
                  {PRESET_REOPEN_REASONS.map((preset) => {
                    const isSelected = reopenReason === preset;
                    return (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setReopenReason(preset)}
                        className={`text-[11px] px-2 py-1 rounded-lg border transition-all text-left font-medium cursor-pointer ${
                          isSelected
                            ? 'bg-emerald-700 border-emerald-700 text-white shadow-xs font-semibold'
                            : 'bg-neutral-50 border-neutral-200 text-neutral-700 hover:bg-neutral-100'
                        }`}
                      >
                        {preset}
                      </button>
                    );
                  })}
                </div>

                <textarea
                  rows={2}
                  value={reopenReason}
                  onChange={(e) => setReopenReason(e.target.value)}
                  placeholder="Nima sababdan qayta ochilayotganini yozing..."
                  className="w-full px-3 py-2 rounded-xl border border-neutral-200 text-xs text-neutral-900 placeholder:text-neutral-400 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
                />
              </div>
            </div>

            <div className="px-4 py-2.5 border-t border-neutral-100 bg-neutral-50/80 flex items-center justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setReopenModalTargetIds(null);
                  setReopenReason('');
                }}
                className="px-3.5 py-2 rounded-xl border border-neutral-200 bg-white text-xs font-semibold text-neutral-700 hover:bg-neutral-50 min-h-[36px] cursor-pointer"
              >
                Bekor qilish
              </button>
              <button
                type="button"
                disabled={!reopenReason.trim()}
                onClick={handleExecuteReopen}
                className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-bold shadow-xs min-h-[36px] flex items-center gap-1.5 cursor-pointer"
              >
                <Unlock className="w-3.5 h-3.5" />
                <span>Qayta ochish ({reopenModalTargetIds.length} ta)</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Remove Confirmation Modal: Rejadagi mijozlarni olib tashlash (Aniqmi + Izoh majburiy) */}
      {removeModalTargetIds && removeModalTargetIds.length > 0 && isOnline && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-2.5 sm:p-4 animate-in fade-in duration-150"
        >
          <div className="bg-white rounded-2xl sm:rounded-3xl max-w-lg w-full max-h-[86dvh] flex flex-col overflow-hidden shadow-2xl border border-rose-100">
            <div className="px-4 py-3 border-b border-rose-100 bg-rose-50/40 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2.5 text-rose-700 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-rose-100 flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-4 h-4 text-rose-700" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm sm:text-base font-bold font-display text-neutral-900 truncate">
                    Aniqmi? Rejadan olib tashlash ({removeModalTargetIds.length} ta)
                  </h3>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setRemoveModalTargetIds(null);
                  setRemoveReason('');
                  setSelectedRemovePreset('');
                }}
                className="p-1.5 rounded-lg text-neutral-400 hover:text-neutral-700 hover:bg-neutral-100 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3.5 sm:p-4 overflow-y-auto flex-1 space-y-3">
              <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 font-semibold">
                Aniqmi? Ushbu tanlangan mijoz(lar)ni rejadan olib tashlashni tasdiqlaysizmi?
              </div>

              <div className="p-2.5 rounded-xl bg-rose-50/70 border border-rose-200 text-xs text-rose-950 space-y-1">
                <div className="font-bold">Olib tashlanayotgan mijozlar:</div>
                <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                  {validPlans
                    .filter((p) => removeModalTargetIds.includes(p.id))
                    .map((c) => (
                      <span
                        key={c.id}
                        className="px-2 py-0.5 rounded-lg bg-white border border-rose-200 font-semibold text-neutral-800 text-[11px]"
                      >
                        {c.clientName}
                      </span>
                    ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-neutral-700">
                  Olib tashlash sababi (majburiy): <span className="text-rose-600">*</span>
                </label>

                <div className="flex flex-wrap gap-1">
                  {PRESET_REMOVE_REASONS.map((preset) => {
                    const isSelected = selectedRemovePreset === preset;
                    return (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => {
                          setSelectedRemovePreset(preset);
                          setRemoveReason(preset);
                        }}
                        className={`text-[11px] px-2 py-1 rounded-lg border transition-all text-left font-medium cursor-pointer ${
                          isSelected
                            ? 'bg-rose-700 border-rose-700 text-white shadow-xs font-semibold'
                            : 'bg-neutral-50 border-neutral-200 text-neutral-700 hover:bg-neutral-100'
                        }`}
                      >
                        {preset}
                      </button>
                    );
                  })}
                </div>

                <textarea
                  rows={2}
                  value={removeReason}
                  onChange={(e) => {
                    setRemoveReason(e.target.value);
                    setSelectedRemovePreset(e.target.value);
                  }}
                  placeholder="Nima sababdan rejadan olib tashlanayotganini yozing..."
                  className="w-full px-3 py-2 rounded-xl border border-neutral-200 text-xs text-neutral-900 placeholder:text-neutral-400 focus:outline-none focus:ring-2 focus:ring-rose-500 focus:border-rose-500"
                />
              </div>
            </div>

            <div className="px-4 py-2.5 border-t border-neutral-100 bg-neutral-50/80 flex items-center justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setRemoveModalTargetIds(null);
                  setRemoveReason('');
                  setSelectedRemovePreset('');
                }}
                className="px-3.5 py-2 rounded-xl border border-neutral-200 bg-white text-xs font-semibold text-neutral-700 hover:bg-neutral-50 min-h-[36px] cursor-pointer"
              >
                Bekor qilish
              </button>
              <button
                type="button"
                disabled={!removeReason.trim() && !selectedRemovePreset.trim()}
                onClick={handleExecuteRemove}
                className="px-4 py-2 rounded-xl bg-rose-700 hover:bg-rose-800 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-bold shadow-xs min-h-[36px] flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Ha, aniq — olib tashlash ({removeModalTargetIds.length} ta)</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Modal: Oxirgi marta yopish & Sabab kiritish (Compact, mobile-safe with sticky footer) */}
      {confirmCloseItem && isOnline && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-2.5 sm:p-4 animate-in fade-in duration-150"
        >
          <div className="bg-white rounded-2xl sm:rounded-3xl max-w-md w-full max-h-[86dvh] flex flex-col overflow-hidden shadow-2xl border border-rose-100">
            {/* Compact Header */}
            <div className="px-4 py-3 border-b border-rose-100 bg-rose-50/40 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2.5 text-rose-700 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-rose-100 flex items-center justify-center shrink-0">
                  <Lock className="w-4 h-4 text-rose-700" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm sm:text-base font-bold font-display text-neutral-900 truncate">
                    Rejani yopish
                  </h3>
                  <p className="text-[11px] text-neutral-500 truncate">
                    {confirmCloseItem.clientName}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setConfirmCloseItem(null)}
                className="p-1.5 rounded-lg text-neutral-400 hover:text-neutral-700 hover:bg-neutral-100 cursor-pointer shrink-0"
                aria-label="Yopish"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Scrollable Compact Body */}
            <div className="p-3.5 sm:p-4 overflow-y-auto flex-1 space-y-2.5 text-xs">
              {/* Client & Plan Date compact summary */}
              <div className="p-2.5 rounded-xl bg-rose-50/70 border border-rose-200 flex items-center justify-between flex-wrap gap-1.5 text-[11px]">
                <span className="font-semibold text-rose-950 truncate">
                  Mijoz: <strong className="font-bold">{confirmCloseItem.clientName}</strong>
                </span>
                <span className="inline-flex items-center gap-1 text-neutral-700 bg-white px-2 py-0.5 rounded-md border border-neutral-200 font-mono">
                  <Calendar className="w-3 h-3 text-rose-700 shrink-0" />
                  <span>{formatDateDMY(confirmCloseItem.planDate || confirmCloseItem.createdAt)}</span>
                </span>
              </div>

              {/* Compact Closure Date Picker */}
              <div className="p-2.5 rounded-xl border bg-white border-neutral-200 space-y-1.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="font-bold text-neutral-800 flex items-center gap-1 text-[11px]">
                    <Calendar className="w-3.5 h-3.5 text-rose-700" />
                    <span>Yopish sanasi:</span>
                  </span>
                  <span className="text-[11px] text-neutral-500 font-mono font-semibold">
                    {formatDateDMY(confirmCloseDate)}
                  </span>
                </div>

                <div className="flex items-center gap-1 flex-wrap">
                  <button
                    type="button"
                    onClick={() => setConfirmCloseDate(getTodayDateStr())}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                      confirmCloseDate === getTodayDateStr()
                        ? 'bg-rose-700 text-white shadow-2xs'
                        : 'bg-neutral-50 text-neutral-700 border border-neutral-200 hover:bg-neutral-100'
                    }`}
                  >
                    Bugun
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmCloseDate(getYesterdayDateStr())}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                      confirmCloseDate === getYesterdayDateStr()
                        ? 'bg-rose-700 text-white shadow-2xs'
                        : 'bg-neutral-50 text-neutral-700 border border-neutral-200 hover:bg-neutral-100'
                    }`}
                  >
                    Kecha
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmCloseDate(getDayBeforeYesterdayDateStr())}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                      confirmCloseDate === getDayBeforeYesterdayDateStr()
                        ? 'bg-rose-700 text-white shadow-2xs'
                        : 'bg-neutral-50 text-neutral-700 border border-neutral-200 hover:bg-neutral-100'
                    }`}
                  >
                    Kechadan oldin
                  </button>
                  <input
                    type="date"
                    value={confirmCloseDate}
                    onChange={(e) => {
                      if (e.target.value) setConfirmCloseDate(e.target.value);
                    }}
                    className="px-2 py-0.5 rounded-lg border border-neutral-200 bg-neutral-50 text-[11px] font-bold font-mono text-neutral-900 focus:outline-none cursor-pointer"
                  />
                </div>
              </div>

              {/* Status badge */}
              <div className="px-2.5 py-1.5 rounded-xl border bg-neutral-50 border-neutral-200 flex items-center justify-between gap-2 text-[11px]">
                <span className="font-bold text-neutral-700">Yopilish holati:</span>
                {closeWithoutActionFlag ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-100 text-amber-900 border border-amber-300 font-bold">
                    <Lock className="w-3 h-3 text-amber-700" />
                    <span>Bajarilmasdan yopildi</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-900 border border-emerald-300 font-bold">
                    <CheckCircle2 className="w-3 h-3 text-emerald-700" />
                    <span>Bajarib yopilgan</span>
                  </span>
                )}
              </div>

              {/* Reason selector & input */}
              <div className="space-y-1.5">
                <label className="block text-[11px] font-bold text-neutral-700">
                  Yopilish sababi: <span className="text-rose-600">*</span>
                </label>

                <div className="flex flex-wrap gap-1">
                  {PRESET_CLOSE_REASONS.map((reason) => {
                    const isSelected = selectedPresetReason === reason && closeReason === reason;
                    return (
                      <button
                        key={reason}
                        type="button"
                        onClick={() => {
                          setSelectedPresetReason(reason);
                          setCloseReason(reason);
                        }}
                        className={`text-[11px] px-2 py-1 rounded-lg border transition-all text-left font-medium cursor-pointer ${
                          isSelected
                            ? 'bg-rose-700 border-rose-700 text-white shadow-2xs font-semibold'
                            : 'bg-neutral-50 border-neutral-200 text-neutral-700 hover:bg-neutral-100'
                        }`}
                      >
                        {reason}
                      </button>
                    );
                  })}
                </div>

                <input
                  type="text"
                  value={closeReason}
                  onChange={(e) => {
                    setCloseReason(e.target.value);
                    setSelectedPresetReason(e.target.value);
                  }}
                  placeholder="Yopilish sababini kiriting..."
                  className="w-full px-3 py-2 rounded-xl border border-neutral-200 text-xs text-neutral-900 placeholder:text-neutral-400 focus:outline-none focus:ring-2 focus:ring-rose-500 focus:border-rose-500"
                />
              </div>
            </div>

            {/* Sticky Footer always visible on mobile */}
            <div className="px-4 py-2.5 border-t border-neutral-100 bg-neutral-50/80 flex items-center justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setConfirmCloseItem(null)}
                className="px-3.5 py-2 rounded-xl border border-neutral-200 bg-white text-xs font-semibold text-neutral-700 hover:bg-neutral-50 min-h-[36px] cursor-pointer"
              >
                Bekor qilish
              </button>
              <button
                type="button"
                disabled={!closeReason.trim()}
                onClick={handleExecuteClose}
                className="px-4 py-2 rounded-xl bg-rose-700 hover:bg-rose-800 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-bold shadow-xs min-h-[36px] flex items-center gap-1.5 cursor-pointer"
              >
                <Lock className="w-3.5 h-3.5" />
                <span>Yopish</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Dedicated Small Popup Modals for Date, Closure Status & Payment Filters */}
      {activeFilterModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs overflow-hidden overscroll-contain touch-none"
          onClick={() => setActiveFilterModal(null)}
        >
          <div
            className="w-full max-w-xs bg-white rounded-2xl shadow-2xl border border-rose-100 overflow-hidden animate-in fade-in zoom-in-95 duration-150 touch-auto"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="px-4 py-3 bg-gradient-to-r from-rose-50 via-white to-rose-50/60 border-b border-rose-100 flex items-center justify-between">
              <h3 className="text-sm font-bold text-neutral-900 flex items-center gap-1.5">
                {activeFilterModal === 'date' && <Calendar className="w-4 h-4 text-rose-700" />}
                <span>
                  {activeFilterModal === 'date'
                    ? "Sana bo'yicha filtr"
                    : activeFilterModal === 'closure'
                    ? 'Yopilish holati'
                    : "To'lov bo'yicha filtr"}
                </span>
              </h3>
              <button
                type="button"
                onClick={() => setActiveFilterModal(null)}
                className="w-8 h-8 rounded-xl bg-white hover:bg-rose-50 border border-neutral-200 flex items-center justify-center text-neutral-600 cursor-pointer"
                aria-label="Yopish"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Options */}
            <div className="p-3 space-y-1.5">
              {activeFilterModal === 'date' && (
                <>
                  {[
                    { key: 'today_active' as const, label: 'Bugungi faol' },
                    { key: 'all_open' as const, label: `Hamma ochiq rejalar (${allOpenPlansCount})` },
                    { key: 'all' as const, label: 'Barcha sanalar' },
                    { key: 'today' as const, label: 'Bugun' },
                    { key: 'yesterday' as const, label: 'Kecha' },
                  ].map((opt) => {
                    const isSelected = dateFilter === opt.key;
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => {
                          setDateFilter(opt.key);
                          setActiveFilterModal(null);
                        }}
                        className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                          isSelected
                            ? opt.key === 'all_open'
                              ? 'bg-amber-600 text-white border-amber-600 shadow-xs'
                              : 'bg-rose-700 text-white border-rose-700 shadow-xs'
                            : 'bg-white text-neutral-800 border-neutral-200 hover:bg-neutral-50'
                        }`}
                      >
                        <span>{opt.label}</span>
                        {isSelected && <Check className="w-4 h-4 shrink-0" />}
                      </button>
                    );
                  })}

                  <div className="pt-1.5 mt-1 border-t border-neutral-100 space-y-2">
                    <label className="block text-[11px] font-bold text-neutral-700 px-1">
                      Maxsus sana tanlash
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="date"
                        value={customDate}
                        onChange={(e) => {
                          const val = e.target.value;
                          setCustomDate(val);
                          if (val) setDateFilter('custom');
                        }}
                        className="flex-1 px-2.5 py-2 rounded-xl border border-neutral-300 text-xs font-mono font-bold text-neutral-900 outline-none focus:border-rose-500 bg-white"
                      />
                      <button
                        type="button"
                        disabled={!customDate}
                        onClick={() => {
                          setDateFilter('custom');
                          setActiveFilterModal(null);
                        }}
                        className="px-3 py-2 rounded-xl bg-rose-700 disabled:opacity-40 text-white text-xs font-bold cursor-pointer shrink-0"
                      >
                        Tanlash
                      </button>
                    </div>
                  </div>
                </>
              )}

              {activeFilterModal === 'closure' && (
                <>
                  {[
                    {
                      key: 'all' as const,
                      label: `Barchasi (${dateFilteredPlans.length})`,
                      activeClass: 'bg-neutral-800 text-white border-neutral-800 shadow-xs',
                    },
                    {
                      key: 'done_closed' as const,
                      label: `Bajarib yopilgan (${closedPlans.filter((p) => !isPlanClosedWithoutAction(p)).length})`,
                      activeClass: 'bg-emerald-700 text-white border-emerald-700 shadow-xs',
                    },
                    {
                      key: 'undone_closed' as const,
                      label: `Bajarilmasdan yopilgan (${closedPlans.filter((p) => isPlanClosedWithoutAction(p)).length})`,
                      activeClass: 'bg-amber-600 text-white border-amber-600 shadow-xs',
                    },
                  ].map((opt) => {
                    const isSelected = closureTypeFilter === opt.key;
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => {
                          setClosureTypeFilter(opt.key);
                          setActiveFilterModal(null);
                        }}
                        className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                          isSelected
                            ? opt.activeClass
                            : 'bg-white text-neutral-800 border-neutral-200 hover:bg-neutral-50'
                        }`}
                      >
                        <span>{opt.label}</span>
                        {isSelected && <Check className="w-4 h-4 shrink-0" />}
                      </button>
                    );
                  })}
                </>
              )}

              {activeFilterModal === 'payment' && (
                <>
                  {[
                    {
                      key: 'all' as const,
                      label: 'Barchasi',
                      activeClass: 'bg-rose-700 text-white border-rose-700 shadow-xs',
                    },
                    {
                      key: 'paid_only' as const,
                      label: 'Pul berganlar',
                      activeClass: 'bg-emerald-700 text-white border-emerald-700 shadow-xs',
                    },
                    {
                      key: 'last_paid' as const,
                      label: 'Oxirgi pul bergani asosida',
                      activeClass: 'bg-indigo-700 text-white border-indigo-700 shadow-xs',
                    },
                    {
                      key: 'most_paid' as const,
                      label: "Ko'p pul bergan asosida",
                      activeClass: 'bg-purple-700 text-white border-purple-700 shadow-xs',
                    },
                  ].map((opt) => {
                    const isSelected = paymentFilter === opt.key;
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => {
                          setPaymentFilter(opt.key);
                          setActiveFilterModal(null);
                        }}
                        className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                          isSelected
                            ? opt.activeClass
                            : 'bg-white text-neutral-800 border-neutral-200 hover:bg-neutral-50'
                        }`}
                      >
                        <span>{opt.label}</span>
                        {isSelected && <Check className="w-4 h-4 shrink-0" />}
                      </button>
                    );
                  })}
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Black-Bordered Printable PDF Modal for Selected Clients in Reja */}
      <RejaPrintModal
        isOpen={isPlanPdfModalOpen}
        onClose={() => setIsPlanPdfModalOpen(false)}
        title="REJADAGI MIJOZLAR RO'YXATI"
        plans={displayedPlans}
        clients={resolvedClients}
        allSystemPlans={allSystemPlans}
      />
    </div>
  );
};

