import React, { useState, useEffect, useMemo, useRef } from 'react';
import { guardOfflineMutation } from '../utils/offlineGuard';
import {
  WarehouseProduct,
  MonthlyPlanTarget,
  MonthlyPlan,
  MonthlyPlanDecadeTargets,
  MonthlyPlanClientItem,
  Client,
} from '../types';
import { formatMoney, formatDate } from '../utils/format';
import { sanitizeNonNegativeNumber } from '../utils/inputSanitizers';
import { storageService } from '../services/storage';
import { StickyTableWrapper } from './StickyTableWrapper';
import {
  exportMonthlyDebtPlanToExcel,
  exportMonthlyDebtPlanTemplateToExcel,
  parseMonthlyDebtPlanExcel,
} from '../utils/exportMonthlyPlanExcel';
import { requestExportVariant } from '../utils/exportVariantPrompt';
import {
  X,
  Calendar,
  Target,
  CheckCircle2,
  AlertCircle,
  Edit3,
  History,
  Lock,
  Sparkles,
  User,
  Clock,
  Users,
  Search,
  CheckSquare,
  Square,
  FileSpreadsheet,
  Download,
  Upload,
} from 'lucide-react';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  warehouseProducts: WarehouseProduct[];
  currentUsername: string;
  existingPlan?: MonthlyPlan | null;
  onSavePlan: (
    targets: MonthlyPlanTarget[],
    decadeTargets: MonthlyPlanDecadeTargets,
    clientPlans: MonthlyPlanClientItem[],
    startDate: string,
    endDate: string,
    notes?: string,
    editReason?: string
  ) => void;
}

interface ClientDraftRow {
  selected: boolean;
  targetAmount: number | '';
  decade1: number | '';
  decade2: number | '';
  decade3: number | '';
}

export const CreateMonthlyPlanModal: React.FC<Props> = ({
  isOpen,
  onClose,
  existingPlan,
  onSavePlan,
}) => {
  const formatLocalYmd = (d: Date): string => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };

  const todayYmd = useMemo(() => formatLocalYmd(new Date()), []);

  // Default start date (today) and end date (30 inclusive days)
  const defaultDates = useMemo(() => {
    const now = new Date();
    const start = formatLocalYmd(now);
    const nextMonth = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 29);
    const end = formatLocalYmd(nextMonth);
    return { start, end };
  }, []);

  // Determine if an active 1-month plan already exists (including past date ranges so they can be edited)
  const isEditingExisting = useMemo(() => {
    return Boolean(existingPlan && existingPlan.status === 'active');
  }, [existingPlan]);

  // All clients from storage
  const allClients = useMemo<Client[]>(() => {
    if (!isOpen) return [];
    return storageService.getClients();
  }, [isOpen]);

  // Calculate existing clients' current total debt at this moment
  const currentExistingTotalDebt = useMemo(() => {
    const total = allClients.reduce((sum, c) => sum + (c.currentDebt > 0 ? c.currentDebt : 0), 0);
    return Math.round(total * 100) / 100;
  }, [allClients]);

  // Existing progress map per client (so we can show live execution % for each client inside modal too)
  const existingClientProgressMap = useMemo(() => {
    const map = new Map<
      string,
      {
        collectedAmount: number;
        decade1Collected: number;
        decade2Collected: number;
        decade3Collected: number;
      }
    >();
    if (!isOpen || !existingPlan) return map;
    const prog = storageService.calculateMonthlyPlanProgress(existingPlan);
    prog.clientPlanResults.forEach((cp) => {
      map.set(cp.clientId, {
        collectedAmount: cp.collectedAmount,
        decade1Collected: cp.decade1.collected,
        decade2Collected: cp.decade2.collected,
        decade3Collected: cp.decade3.collected,
      });
    });
    return map;
  }, [isOpen, existingPlan]);

  const [startDate, setStartDate] = useState<string>(defaultDates.start);
  const [endDate, setEndDate] = useState<string>(defaultDates.end);
  const [notes, setNotes] = useState<string>('');
  const [editReason, setEditReason] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [debtLimitWarning, setDebtLimitWarning] = useState<string | null>(null);
  const [isExportingExcel, setIsExportingExcel] = useState<boolean>(false);
  const [isDownloadingTemplate, setIsDownloadingTemplate] = useState<boolean>(false);
  const [isImportingExcel, setIsImportingExcel] = useState<boolean>(false);
  const [excelImportSuccess, setExcelImportSuccess] = useState<string | null>(null);
  const [excelImportErrors, setExcelImportErrors] = useState<string[]>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const initializedOpenSessionRef = useRef<boolean>(false);

  // Per-client draft map (clientId -> ClientDraftRow)
  const [clientDrafts, setClientDrafts] = useState<Record<string, ClientDraftRow>>({});
  const [clientSearch, setClientSearch] = useState<string>('');
  const [clientFilter, setClientFilter] = useState<'debtors' | 'selected' | 'all'>('debtors');

  useEffect(() => {
    if (!isOpen) {
      initializedOpenSessionRef.current = false;
      return;
    }
    if (initializedOpenSessionRef.current) return;
    initializedOpenSessionRef.current = true;

    setErrorMsg(null);
    setDebtLimitWarning(null);
    setExcelImportSuccess(null);
    setExcelImportErrors([]);
    setEditReason('');
    setClientSearch('');

    // Initialize client drafts: saved clients keep their saved values, all others start with 0 in all 3 decades
    const initDrafts: Record<string, ClientDraftRow> = {};
    const existingClientPlanMap = new Map<string, MonthlyPlanClientItem>();
    if (existingPlan?.clientPlans && Array.isArray(existingPlan.clientPlans)) {
      existingPlan.clientPlans.forEach((cp) => {
        existingClientPlanMap.set(cp.clientId, cp);
      });
    }

    allClients.forEach((c) => {
      const savedCp = existingClientPlanMap.get(c.id);
      if (savedCp) {
        const d1 = Math.round((Number(savedCp.decade1) || 0) * 100) / 100;
        const d2 = Math.round((Number(savedCp.decade2) || 0) * 100) / 100;
        const d3 = Math.round((Number(savedCp.decade3) || 0) * 100) / 100;
        const rowSum = Math.round((d1 + d2 + d3) * 100) / 100;
        initDrafts[c.id] = {
          selected: true,
          targetAmount: rowSum,
          decade1: d1,
          decade2: d2,
          decade3: d3,
        };
      } else {
        // Har bir klientning 3 ta 10 kunlik qiymati 0 dan boshlanadi
        initDrafts[c.id] = {
          selected: false,
          targetAmount: 0,
          decade1: 0,
          decade2: 0,
          decade3: 0,
        };
      }
    });
    setClientDrafts(initDrafts);
    setClientFilter('debtors');

    if (existingPlan) {
      const initStart = existingPlan.startDate || defaultDates.start;
      let initEnd = existingPlan.endDate || defaultDates.end;
      const sMs = new Date(`${initStart}T00:00:00`).getTime();
      const eMs = new Date(`${initEnd}T00:00:00`).getTime();
      if (Number.isFinite(sMs) && (!Number.isFinite(eMs) || eMs < sMs)) {
        initEnd = initStart;
      }
      setStartDate(initStart);
      setEndDate(initEnd);
      setNotes(existingPlan.notes || '');
    } else {
      setStartDate(defaultDates.start);
      setEndDate(defaultDates.end);
      setNotes('');
    }
  }, [isOpen, existingPlan, defaultDates, allClients]);

  const isPastStartDate = useMemo(() => {
    return Boolean(startDate && startDate < todayYmd);
  }, [startDate, todayYmd]);

  // Effective maximum debt per client:
  // - For today/future plans: strictly currentDebt.
  // - For past start dates: currentDebt + debt payments collected since startDate (and saved initialDebt when editing),
  //   so clients who already paid off during that past period can still be planned/edited.
  const clientMaxDebtMap = useMemo<Record<string, number>>(() => {
    const map: Record<string, number> = {};
    const savedMap = new Map<string, MonthlyPlanClientItem>();
    if (existingPlan?.clientPlans && Array.isArray(existingPlan.clientPlans)) {
      existingPlan.clientPlans.forEach((cp) => savedMap.set(cp.clientId, cp));
    }

    if (!isPastStartDate) {
      allClients.forEach((c) => {
        map[c.id] = Math.round(Math.max(0, c.currentDebt || 0) * 100) / 100;
      });
      return map;
    }

    const startMs = new Date(`${startDate}T00:00:00`).getTime();
    const paidSinceStartByClient: Record<string, number> = {};

    if (Number.isFinite(startMs)) {
      const dailyPlans = storageService.getDailyPlans();
      dailyPlans.forEach((dp) => {
        const cid = dp.clientId;
        if (!cid) return;

        if (dp.actionsHistory && dp.actionsHistory.length > 0) {
          dp.actionsHistory.forEach((act) => {
            const actTime = act.timestamp ? new Date(act.timestamp).getTime() : NaN;
            if (!Number.isFinite(actTime) || actTime < startMs) return;

            if (act.financialAction && act.financialAction.amount > 0) {
              paidSinceStartByClient[cid] =
                (paidSinceStartByClient[cid] || 0) + act.financialAction.amount;
            }
            if (act.deliveryPayment) {
              const overpayment = Math.max(
                0,
                (act.deliveryPayment.paidAmount || 0) - (act.deliveryPayment.totalAmount || 0)
              );
              if (overpayment > 0) {
                paidSinceStartByClient[cid] = (paidSinceStartByClient[cid] || 0) + overpayment;
              }
            }
            if (act.productsReturned && act.productsReturned.length > 0) {
              const retSum = act.productsReturned.reduce(
                (s, r) => s + (r.quantity || 0) * (r.unitPrice || 0),
                0
              );
              if (retSum > 0) {
                paidSinceStartByClient[cid] = (paidSinceStartByClient[cid] || 0) + retSum;
              }
            }
          });
        } else if (dp.completedAt) {
          const actTime = new Date(dp.completedAt).getTime();
          if (Number.isFinite(actTime) && actTime >= startMs) {
            if (dp.financialAction && dp.financialAction.amount > 0) {
              paidSinceStartByClient[cid] =
                (paidSinceStartByClient[cid] || 0) + dp.financialAction.amount;
            }
            if (dp.deliveryPayment) {
              const overpayment = Math.max(
                0,
                (dp.deliveryPayment.paidAmount || 0) - (dp.deliveryPayment.totalAmount || 0)
              );
              if (overpayment > 0) {
                paidSinceStartByClient[cid] = (paidSinceStartByClient[cid] || 0) + overpayment;
              }
            }
            if (dp.productsReturned && dp.productsReturned.length > 0) {
              const retSum = dp.productsReturned.reduce(
                (s, r) => s + (r.quantity || 0) * (r.unitPrice || 0),
                0
              );
              if (retSum > 0) {
                paidSinceStartByClient[cid] = (paidSinceStartByClient[cid] || 0) + retSum;
              }
            }
          }
        }
      });

      allClients.forEach((c) => {
        if (!c.logs || !Array.isArray(c.logs)) return;
        c.logs.forEach((l) => {
          const text = `${l.title || ''} ${l.details || ''}`.toLowerCase();
          const isDebtAddition =
            text.includes("qarz qo'shildi") ||
            text.includes("qarzdorlik qo'shildi") ||
            (l.id && l.id.endsWith('_whdebt'));
          if (
            l.type === 'payment' &&
            l.purpose !== 'product' &&
            l.amountChanged &&
            l.amountChanged > 0 &&
            !(l.id && l.id.endsWith('_fin')) &&
            !isDebtAddition
          ) {
            const lTime = l.timestamp ? new Date(l.timestamp).getTime() : NaN;
            if (Number.isFinite(lTime) && lTime >= startMs) {
              paidSinceStartByClient[c.id] =
                (paidSinceStartByClient[c.id] || 0) + l.amountChanged;
            }
          }
        });
      });
    }

    allClients.forEach((c) => {
      const paid = paidSinceStartByClient[c.id] || 0;
      const savedCp = savedMap.get(c.id);
      const savedFloor = savedCp
        ? Math.max(Number(savedCp.initialDebt) || 0, Number(savedCp.targetAmount) || 0)
        : 0;
      const estimated = Math.max(0, (c.currentDebt || 0) + paid, savedFloor);
      map[c.id] = Math.round(estimated * 100) / 100;
    });

    return map;
  }, [allClients, isPastStartDate, startDate, existingPlan]);

  const getClientMaxDebt = (c: Client): number => {
    return clientMaxDebtMap[c.id] ?? Math.round(Math.max(0, c.currentDebt || 0) * 100) / 100;
  };

  // Selected duration in inclusive days (e.g. Nov 1 to Nov 30 = 30 days)
  const selectedDurationDays = useMemo(() => {
    if (!startDate || !endDate) return 0;
    const sMs = new Date(`${startDate}T00:00:00`).getTime();
    const eMs = new Date(`${endDate}T00:00:00`).getTime();
    if (isNaN(sMs) || isNaN(eMs) || eMs < sMs) return 0;
    return Math.round((eMs - sMs) / (24 * 3600 * 1000)) + 1;
  }, [startDate, endDate]);

  // Compute 3 decade date labels safely for any duration
  const decadeDateRanges = useMemo(() => {
    const DAY_MS = 24 * 3600 * 1000;
    const rawStartMs = startDate ? new Date(`${startDate}T00:00:00`).getTime() : Date.now();
    const sMs = Number.isFinite(rawStartMs) ? rawStartMs : Date.now();
    const rawEndMs = endDate ? new Date(`${endDate}T00:00:00`).getTime() : sMs + 29 * DAY_MS;
    const eMs = Number.isFinite(rawEndMs) && rawEndMs >= sMs ? rawEndMs : sMs + 29 * DAY_MS;
    const totalDays = Math.max(1, Math.round((eMs - sMs) / DAY_MS) + 1);

    const d1Days = totalDays >= 21 ? 10 : Math.max(1, Math.ceil(totalDays / 3));
    const d2Days = totalDays >= 21 ? 10 : Math.max(1, Math.ceil((totalDays - d1Days) / 2));

    const d1EndMs = Math.min(eMs, sMs + (d1Days - 1) * DAY_MS);
    const d2StartMs = Math.min(eMs, d1EndMs + DAY_MS);
    const d2EndMs = Math.min(eMs, d2StartMs + (d2Days - 1) * DAY_MS);
    const d3StartMs = Math.min(eMs, d2EndMs + DAY_MS);

    return {
      d1Range: `${formatLocalYmd(new Date(sMs))} — ${formatLocalYmd(new Date(d1EndMs))}`,
      d2Range: `${formatLocalYmd(new Date(d2StartMs))} — ${formatLocalYmd(new Date(d2EndMs))}`,
      d3Range: `${formatLocalYmd(new Date(d3StartMs))} — ${formatLocalYmd(new Date(eMs))}`,
    };
  }, [startDate, endDate]);

  // Filtered clients for the table
  const filteredClients = useMemo(() => {
    const q = clientSearch.trim().toLowerCase();
    return allClients.filter((c) => {
      const draft = clientDrafts[c.id];
      const effDebt = clientMaxDebtMap[c.id] ?? Math.max(0, c.currentDebt || 0);
      if (clientFilter === 'debtors' && effDebt <= 0 && !draft?.selected) {
        return false;
      }
      if (clientFilter === 'selected' && !draft?.selected) {
        return false;
      }
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        (c.region && c.region.toLowerCase().includes(q)) ||
        (c.address && c.address.toLowerCase().includes(q)) ||
        (c.phone && c.phone.toLowerCase().includes(q))
      );
    });
  }, [allClients, clientDrafts, clientSearch, clientFilter, clientMaxDebtMap]);

  // Summary of selected clients at the bottom (strictly drives top read-only Umumiy & 3x 10-day totals)
  const selectedClientsSummary = useMemo(() => {
    let count = 0;
    let totalTarget = 0;
    let totalD1 = 0;
    let totalD2 = 0;
    let totalD3 = 0;

    Object.values(clientDrafts).forEach((d) => {
      if (d.selected) {
        const d1 = Number(d.decade1) || 0;
        const d2 = Number(d.decade2) || 0;
        const d3 = Number(d.decade3) || 0;
        const rowTot = Math.round((d1 + d2 + d3) * 100) / 100;
        count++;
        totalTarget += rowTot;
        totalD1 += d1;
        totalD2 += d2;
        totalD3 += d3;
      }
    });

    return {
      count,
      totalTarget: Math.round(totalTarget * 100) / 100,
      totalD1: Math.round(totalD1 * 100) / 100,
      totalD2: Math.round(totalD2 * 100) / 100,
      totalD3: Math.round(totalD3 * 100) / 100,
    };
  }, [clientDrafts]);

  // Top overall and 3 decade values are ALWAYS auto-calculated from clients below
  const autoTargetAmount = selectedClientsSummary.totalTarget;
  const autoDecade1 = selectedClientsSummary.totalD1;
  const autoDecade2 = selectedClientsSummary.totalD2;
  const autoDecade3 = selectedClientsSummary.totalD3;

  if (!isOpen) return null;

  const handleStartDateChange = (newStart: string) => {
    setStartDate(newStart);
    if (newStart) {
      const sMs = new Date(`${newStart}T00:00:00`).getTime();
      const eMs = endDate ? new Date(`${endDate}T00:00:00`).getTime() : NaN;
      if (!Number.isFinite(sMs)) return;
      // Only adjust endDate automatically if endDate is missing or before newStart
      if (!Number.isFinite(eMs) || eMs < sMs) {
        const autoEnd = new Date(sMs + 29 * 24 * 3600 * 1000);
        setEndDate(formatLocalYmd(autoEnd));
      }
    }
  };

  const setPresetDuration = (days: number) => {
    const validDays = Math.max(1, days);
    const rawMs = startDate ? new Date(`${startDate}T00:00:00`).getTime() : Date.now();
    const baseMs = Number.isFinite(rawMs) ? rawMs : Date.now();
    const endObj = new Date(baseMs + (validDays - 1) * 24 * 3600 * 1000);
    setEndDate(formatLocalYmd(endObj));
  };

  const setPresetPreviousMonth = () => {
    const now = new Date();
    const first = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const last = new Date(now.getFullYear(), now.getMonth(), 0);
    setStartDate(formatLocalYmd(first));
    setEndDate(formatLocalYmd(last));
  };

  const setPresetCurrentMonth = () => {
    const now = new Date();
    const first = new Date(now.getFullYear(), now.getMonth(), 1);
    const last = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    setStartDate(formatLocalYmd(first));
    setEndDate(formatLocalYmd(last));
  };

  // Per-client row handlers (all 3 decades start at 0, never auto-prefilled with debt)
  const toggleClientSelected = (client: Client) => {
    setClientDrafts((prev) => {
      const existing = prev[client.id];
      const nextSelected = !existing?.selected;
      const d1 = existing?.decade1 ?? 0;
      const d2 = existing?.decade2 ?? 0;
      const d3 = existing?.decade3 ?? 0;
      const rowSum = Math.round(((Number(d1) || 0) + (Number(d2) || 0) + (Number(d3) || 0)) * 100) / 100;

      return {
        ...prev,
        [client.id]: {
          selected: nextSelected,
          targetAmount: rowSum,
          decade1: d1,
          decade2: d2,
          decade3: d3,
        },
      };
    });
  };

  const handleClientDecadeChange = (client: Client, which: 1 | 2 | 3, valStr: string) => {
    const maxDebt = getClientMaxDebt(client);

    if (maxDebt <= 0) {
      setDebtLimitWarning(
        isPastStartDate
          ? `"${client.name}" mijozining tanlangan davr boshidagi qarzi 0 USD — qarz undirish summasi kiritib bo'lmaydi!`
          : `"${client.name}" mijozining hozirgi qarzi 0 USD — qarz undirish summasi kiritib bo'lmaydi!`
      );
      return;
    }

    const rawParsed: number | '' =
      valStr === ''
        ? ''
        : sanitizeNonNegativeNumber(valStr, 0, { max: 1_000_000_000, decimals: 2 });

    const cur: ClientDraftRow = clientDrafts[client.id] || {
      selected: false,
      targetAmount: 0,
      decade1: 0,
      decade2: 0,
      decade3: 0,
    };

    const otherSum =
      (which === 1 ? 0 : Number(cur.decade1) || 0) +
      (which === 2 ? 0 : Number(cur.decade2) || 0) +
      (which === 3 ? 0 : Number(cur.decade3) || 0);
    const maxAllowed = Math.max(0, Math.round((maxDebt - otherSum) * 100) / 100);

    let finalVal: number | '' = rawParsed;
    if (rawParsed !== '' && rawParsed > maxAllowed) {
      finalVal = maxAllowed;
      setDebtLimitWarning(
        `"${client.name}" mijozining 10 kunliklar yig'indisi hozirgi qarzidan (${formatMoney(maxDebt)}) oshib ketishi mumkin emas! Ushbu katak uchun maksimal ruxsat etilgan summa: ${maxAllowed} USD.`
      );
    } else {
      setDebtLimitWarning(null);
    }

    setClientDrafts((prev) => {
      const prevCur: ClientDraftRow = prev[client.id] || {
        selected: false,
        targetAmount: 0,
        decade1: 0,
        decade2: 0,
        decade3: 0,
      };
      const n1 = which === 1 ? (finalVal === '' ? 0 : finalVal) : Number(prevCur.decade1) || 0;
      const n2 = which === 2 ? (finalVal === '' ? 0 : finalVal) : Number(prevCur.decade2) || 0;
      const n3 = which === 3 ? (finalVal === '' ? 0 : finalVal) : Number(prevCur.decade3) || 0;
      const rowSum = Math.round((n1 + n2 + n3) * 100) / 100;

      return {
        ...prev,
        [client.id]: {
          selected: rowSum > 0 ? true : prevCur.selected,
          targetAmount: rowSum,
          decade1: which === 1 ? finalVal : prevCur.decade1,
          decade2: which === 2 ? finalVal : prevCur.decade2,
          decade3: which === 3 ? finalVal : prevCur.decade3,
        },
      };
    });
  };

  const handleClientDecadeBlur = (client: Client, which: 1 | 2 | 3) => {
    setClientDrafts((prev) => {
      const cur = prev[client.id];
      if (!cur) return prev;
      const key = which === 1 ? 'decade1' : which === 2 ? 'decade2' : 'decade3';
      if (cur[key] !== '') return prev;
      return {
        ...prev,
        [client.id]: {
          ...cur,
          [key]: 0,
        },
      };
    });
  };

  const handleSelectAllDebtorsOneClick = () => {
    setClientDrafts((prev) => {
      const nextDrafts: Record<string, ClientDraftRow> = { ...prev };
      allClients.forEach((c) => {
        if (getClientMaxDebt(c) > 0) {
          const existing = nextDrafts[c.id];
          const d1 = existing?.decade1 ?? 0;
          const d2 = existing?.decade2 ?? 0;
          const d3 = existing?.decade3 ?? 0;
          const rowSum = Math.round(((Number(d1) || 0) + (Number(d2) || 0) + (Number(d3) || 0)) * 100) / 100;
          nextDrafts[c.id] = {
            selected: true,
            targetAmount: rowSum,
            decade1: d1,
            decade2: d2,
            decade3: d3,
          };
        }
      });
      return nextDrafts;
    });
  };

  const handleClearSelectedClients = () => {
    setClientDrafts((prev) => {
      const nextDrafts: Record<string, ClientDraftRow> = {};
      Object.entries(prev).forEach(([cId, row]) => {
        nextDrafts[cId] = {
          selected: false,
          targetAmount: 0,
          decade1: 0,
          decade2: 0,
          decade3: 0,
        };
      });
      return nextDrafts;
    });
  };

  const handleExportExcel = async () => {
    const variant = await requestExportVariant({ actionLabel: '1 oylik qarz rejasi (Excel)' });
    if (!variant) return;
    setIsExportingExcel(true);
    try {
      const selectedForExport = allClients.filter((c) => {
        const r = clientDrafts[c.id];
        return r && r.selected;
      });
      const exportClientsSource =
        selectedForExport.length > 0 ? selectedForExport : filteredClients;

      let totalCol = 0;
      let d1Col = 0;
      let d2Col = 0;
      let d3Col = 0;

      const calcPct = (col: number, tar: number) =>
        tar > 0 ? Math.min(100, Math.round((col / tar) * 1000) / 10) : 0;

      const clientRows = exportClientsSource.map((c) => {
        const row = clientDrafts[c.id];
        const cD1 = Math.round((Number(row?.decade1) || 0) * 100) / 100;
        const cD2 = Math.round((Number(row?.decade2) || 0) * 100) / 100;
        const cD3 = Math.round((Number(row?.decade3) || 0) * 100) / 100;
        const cTot = Math.round((cD1 + cD2 + cD3) * 100) / 100;
        const prog = existingClientProgressMap.get(c.id) || {
          collectedAmount: 0,
          decade1Collected: 0,
          decade2Collected: 0,
          decade3Collected: 0,
        };
        totalCol += prog.collectedAmount;
        d1Col += prog.decade1Collected;
        d2Col += prog.decade2Collected;
        d3Col += prog.decade3Collected;

        return {
          clientName: c.name,
          clientCode: c.region || '',
          clientPhone: c.phone || '',
          currentDebt: Math.max(0, c.currentDebt || 0),
          targetAmount: cTot,
          collectedAmount: prog.collectedAmount,
          percentage: calcPct(prog.collectedAmount, cTot),
          decade1: {
            target: cD1,
            collected: prog.decade1Collected,
            percentage: calcPct(prog.decade1Collected, cD1),
          },
          decade2: {
            target: cD2,
            collected: prog.decade2Collected,
            percentage: calcPct(prog.decade2Collected, cD2),
          },
          decade3: {
            target: cD3,
            collected: prog.decade3Collected,
            percentage: calcPct(prog.decade3Collected, cD3),
          },
        };
      });

      await exportMonthlyDebtPlanToExcel({
        startDate,
        endDate,
        totalDays: Math.max(1, selectedDurationDays),
        notes: notes.trim() || undefined,
        overallTarget: autoTargetAmount,
        overallCollected: Math.round(totalCol * 100) / 100,
        overallRemaining: Math.max(0, Math.round((autoTargetAmount - totalCol) * 100) / 100),
        overallPercentage: calcPct(totalCol, autoTargetAmount),
        decades: [
          {
            label: '1-chi 10 kunlik',
            dateRange: decadeDateRanges.d1Range,
            target: autoDecade1,
            collected: Math.round(d1Col * 100) / 100,
            remaining: Math.max(0, Math.round((autoDecade1 - d1Col) * 100) / 100),
            percentage: calcPct(d1Col, autoDecade1),
          },
          {
            label: '2-chi 10 kunlik',
            dateRange: decadeDateRanges.d2Range,
            target: autoDecade2,
            collected: Math.round(d2Col * 100) / 100,
            remaining: Math.max(0, Math.round((autoDecade2 - d2Col) * 100) / 100),
            percentage: calcPct(d2Col, autoDecade2),
          },
          {
            label: '3-chi 10 kunlik',
            dateRange: decadeDateRanges.d3Range,
            target: autoDecade3,
            collected: Math.round(d3Col * 100) / 100,
            remaining: Math.max(0, Math.round((autoDecade3 - d3Col) * 100) / 100),
            percentage: calcPct(d3Col, autoDecade3),
          },
        ],
        clients: clientRows,
      });
    } finally {
      setIsExportingExcel(false);
    }
  };

  const handleDownloadExcelTemplate = async () => {
    setErrorMsg(null);
    setExcelImportErrors([]);
    if (!startDate || !endDate || selectedDurationDays < 1) {
      setErrorMsg(
        "Excel shablonini yuklab olish uchun avval to'g'ri sana oralig'ini tanlang!"
      );
      return;
    }

    const variant = await requestExportVariant({ actionLabel: '1 oylik reja shabloni (Excel)' });
    if (!variant) return;
    setIsDownloadingTemplate(true);
    try {
      // Include all debtor clients for the chosen period (plus any already selected), sorted by debt desc
      const templateClients = [...allClients]
        .filter((c) => getClientMaxDebt(c) > 0 || clientDrafts[c.id]?.selected)
        .sort((a, b) => getClientMaxDebt(b) - getClientMaxDebt(a))
        .map((c) => {
          const row = clientDrafts[c.id];
          return {
            clientName: c.name,
            currentDebt: getClientMaxDebt(c),
            decade1: row?.selected ? Number(row.decade1) || 0 : 0,
            decade2: row?.selected ? Number(row.decade2) || 0 : 0,
            decade3: row?.selected ? Number(row.decade3) || 0 : 0,
          };
        });

      await exportMonthlyDebtPlanTemplateToExcel({
        startDate,
        endDate,
        totalDays: Math.max(1, selectedDurationDays),
        d1Range: decadeDateRanges.d1Range,
        d2Range: decadeDateRanges.d2Range,
        d3Range: decadeDateRanges.d3Range,
        clients: templateClients,
      });
    } finally {
      setIsDownloadingTemplate(false);
    }
  };

  const handleUploadExcelFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setErrorMsg(null);
    setDebtLimitWarning(null);
    setExcelImportSuccess(null);
    setExcelImportErrors([]);

    if (!startDate || !endDate || selectedDurationDays < 1) {
      setErrorMsg(
        "Excel faylni yuklashdan oldin to'g'ri sana oralig'ini (boshlanish va tugash sanasi) tanlang!"
      );
      return;
    }

    setIsImportingExcel(true);
    try {
      const result = await parseMonthlyDebtPlanExcel(file, allClients, clientMaxDebtMap);
      if (result.errors.length > 0) {
        setExcelImportErrors(result.errors);
        return;
      }

      const nextDrafts: Record<string, ClientDraftRow> = {};
      allClients.forEach((c) => {
        nextDrafts[c.id] = {
          selected: false,
          targetAmount: 0,
          decade1: 0,
          decade2: 0,
          decade3: 0,
        };
      });

      result.validRows.forEach((vr) => {
        nextDrafts[vr.clientId] = {
          selected: true,
          targetAmount: vr.targetAmount,
          decade1: vr.decade1,
          decade2: vr.decade2,
          decade3: vr.decade3,
        };
      });

      setClientDrafts(nextDrafts);
      setClientFilter('selected');
      setExcelImportSuccess(
        `Excel fayldan ${result.validRows.length} ta mijoz muvaffaqiyatli yuklandi (${result.skippedEmptyCount} ta bo'sh mijoz avtomatik o'tkazib yuborildi). Ma'lumotlarni tekshirib, "Rejani saqlash" tugmasini bosing.`
      );
    } finally {
      setIsImportingExcel(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (guardOfflineMutation('1 oylik qarz rejasini saqlash')) return;
    setErrorMsg(null);

    if (!startDate || !endDate) {
      setErrorMsg('Reja amal qilish muddatini (boshlanish va tugash sanasini) tanlang!');
      return;
    }

    if (selectedDurationDays < 1) {
      setErrorMsg(
        "Tugash sanasi boshlanish sanasidan oldin bo'lishi mumkin emas! Iltimos, to'g'ri sana oralig'ini tanlang."
      );
      return;
    }

    // Build clientPlans list from selected rows with total > 0, strictly enforcing <= effective debt
    const clientPlans: MonthlyPlanClientItem[] = [];
    for (const c of allClients) {
      const row = clientDrafts[c.id];
      if (!row || !row.selected) continue;
      const cD1 = Math.round((Number(row.decade1) || 0) * 100) / 100;
      const cD2 = Math.round((Number(row.decade2) || 0) * 100) / 100;
      const cD3 = Math.round((Number(row.decade3) || 0) * 100) / 100;
      const cTot = Math.round((cD1 + cD2 + cD3) * 100) / 100;

      if (cTot <= 0) continue;

      const maxDebt = getClientMaxDebt(c);
      if (cTot > maxDebt + 0.01) {
        setErrorMsg(
          isPastStartDate
            ? `"${c.name}" mijozining jami reja summasi (${cTot} USD) tanlangan davrdagi maksimal qarzidan (${maxDebt} USD) oshib ketgan!`
            : `"${c.name}" mijozining jami reja summasi (${cTot} USD) hozirgi qarzidan (${maxDebt} USD) oshib ketgan! Iltimos, hozirgi qarzdan oshirmay kiriting.`
        );
        return;
      }

      clientPlans.push({
        clientId: c.id,
        clientName: c.name,
        clientCode: c.region || '',
        clientPhone: c.phone,
        initialDebt: maxDebt,
        targetAmount: cTot,
        decade1: cD1,
        decade2: cD2,
        decade3: cD3,
      });
    }

    if (clientPlans.length === 0 || autoTargetAmount <= 0) {
      setErrorMsg(
        "Iltimos, pastdagi jadvaldan kamida bitta mijoz uchun 10 kunlik undiruv summasini 0 dan katta qiymatda kiriting!"
      );
      return;
    }

    if (isEditingExisting && !editReason.trim()) {
      setErrorMsg(
        "Mavjud 1 oylik rejani tahrirlayotganda tahrirlash sababi / izohini yozish majburiy!"
      );
      return;
    }

    onSavePlan(
      [{ currency: 'USD', targetAmount: autoTargetAmount }],
      {
        decade1: autoDecade1,
        decade2: autoDecade2,
        decade3: autoDecade3,
      },
      clientPlans,
      startDate,
      endDate,
      notes.trim() || undefined,
      isEditingExisting ? editReason.trim() : undefined
    );
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-1.5 sm:p-3 bg-black/60 backdrop-blur-xs animate-in fade-in duration-150">
      <div className="relative w-[98vw] max-w-[98vw] h-[95vh] max-h-[96vh] bg-white rounded-2xl sm:rounded-3xl shadow-2xl border border-rose-200 overflow-hidden flex flex-col">
        {/* Header */}
        <div className="px-5 py-4 bg-gradient-to-r from-rose-800 via-rose-700 to-rose-900 text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-white/15 flex items-center justify-center text-white border border-white/20">
              {isEditingExisting ? <Edit3 className="w-5 h-5" /> : <Target className="w-5 h-5" />}
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold font-display leading-tight">
                {isEditingExisting
                  ? 'Mavjud 1 oylik rejani tahrirlash'
                  : '1 oylik qarz undirish rejasini tuzish'}
              </h2>
              <p className="text-[11px] text-rose-100/90 mt-0.5">
                {isEditingExisting
                  ? `Faol muddat: ${existingPlan?.startDate} — ${existingPlan?.endDate} (Yangi reja ochish bloklangan, faqat tahrirlash mumkin)`
                  : 'Umumiy va 3 ta 10 kunlik summalar pastdagi mijozlar kiritilganda avtomatik hisoblanadi'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleExportExcel}
              disabled={isExportingExcel}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow-xs transition cursor-pointer min-h-[36px] disabled:opacity-60"
              title="Rejani Excel (.xlsx) formatida yuklab olish"
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span className="hidden sm:inline">
                {isExportingExcel ? 'Yuklanmoqda...' : 'Excel (.xlsx)'}
              </span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition cursor-pointer min-h-[36px] min-w-[36px]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-4 sm:p-6 overflow-y-auto space-y-5">
          {/* Active Plan Lock Banner */}
          {isEditingExisting && existingPlan && (
            <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs space-y-1">
              <div className="flex items-center gap-2 font-bold text-amber-900">
                <Lock className="w-4 h-4 text-amber-700 shrink-0" />
                <span>
                  Faol reja mavjud ({existingPlan.startDate} dan {existingPlan.endDate} gacha)
                </span>
              </div>
              <p className="text-[11px] text-amber-800 leading-relaxed">
                1 oylik reja tuzilganda shu muddat oralig'ida yana boshqa yangi reja tuzish mumkin
                emas. Siz faqat ushbu mavjud rejani tahrirlashingiz mumkin va har bir tahrir uchun
                izoh yozish majburiy.
              </p>
            </div>
          )}

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* ========================================================= */}
          {/* 1-QISM (ENG AVVALGI): REJA MUDDATI VA REJAGA UNDIRISH SUMMASI */}
          {/* ========================================================= */}
          <div className="p-4 rounded-2xl bg-neutral-50 border border-neutral-200 space-y-4">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-2">
                <Calendar className="w-4 h-4 text-rose-700" />
                <h3 className="text-xs sm:text-sm font-bold text-neutral-900 uppercase tracking-wide">
                  1. Reja muddati (Eski, joriy yoki kelgusi sana oralig&apos;i)
                </h3>
                <span
                  className={`px-2 py-0.5 rounded-md text-[11px] font-bold font-mono ${
                    selectedDurationDays >= 1
                      ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                      : 'bg-rose-100 text-rose-800 border border-rose-300'
                  }`}
                >
                  {selectedDurationDays} kun
                </span>
              </div>

              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  onClick={setPresetPreviousMonth}
                  className="px-2.5 py-1 rounded-lg border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-[11px] font-bold cursor-pointer transition"
                >
                  O&apos;tgan oy
                </button>
                <button
                  type="button"
                  onClick={setPresetCurrentMonth}
                  className="px-2.5 py-1 rounded-lg border border-indigo-200 bg-white hover:bg-indigo-50 text-indigo-700 text-[11px] font-semibold cursor-pointer transition"
                >
                  Shu oy
                </button>
                <button
                  type="button"
                  onClick={() => setPresetDuration(30)}
                  className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold cursor-pointer transition ${
                    selectedDurationDays === 30
                      ? 'bg-rose-700 text-white border-rose-700'
                      : 'bg-rose-100 border-rose-300 text-rose-900 hover:bg-rose-200'
                  }`}
                >
                  30 kun (1 oy)
                </button>
                <button
                  type="button"
                  onClick={() => setPresetDuration(45)}
                  className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer transition ${
                    selectedDurationDays === 45
                      ? 'bg-rose-700 text-white border-rose-700'
                      : 'bg-white border-neutral-200 hover:border-rose-300 text-neutral-700'
                  }`}
                >
                  45 kun
                </button>
                <button
                  type="button"
                  onClick={() => setPresetDuration(60)}
                  className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer transition ${
                    selectedDurationDays === 60
                      ? 'bg-rose-700 text-white border-rose-700'
                      : 'bg-white border-neutral-200 hover:border-rose-300 text-neutral-700'
                  }`}
                >
                  60 kun (2 oy)
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-neutral-700 mb-1">
                  Boshlanish sanasi <span className="text-rose-600">*</span>
                </label>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => handleStartDateChange(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl border border-neutral-300 text-xs sm:text-sm font-mono font-semibold text-neutral-900 bg-white focus:outline-rose-600"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-neutral-700 mb-1">
                  Tugash sanasi <span className="text-rose-600">*</span>
                </label>
                <input
                  type="date"
                  value={endDate}
                  min={startDate || undefined}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl border border-neutral-300 text-xs sm:text-sm font-mono font-semibold text-neutral-900 bg-white focus:outline-rose-600"
                  required
                />
              </div>
            </div>

            {isPastStartDate && (
              <div className="p-2.5 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-900 text-[11px] font-medium flex items-center gap-2">
                <Calendar className="w-4 h-4 text-indigo-600 shrink-0" />
                <span>
                  Eski sana oralig&apos;i tanlandi ({startDate} — {endDate}). Ushbu davr ichidagi barcha
                  qarz to&apos;lovlari indikatorda avtomatik hisobga olinadi.
                </span>
              </div>
            )}

            {/* EXCEL ORQALI TAYYOR YUKLASH PANELI (Sana tanlangach avtomatik 1, 2 va 3-chi 10 kunliklar bilan tayyor) */}
            <div className="p-3.5 rounded-2xl bg-emerald-50/70 border border-emerald-200 space-y-2.5">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-1.5 text-xs font-extrabold text-emerald-950">
                    <FileSpreadsheet className="w-4 h-4 text-emerald-700 shrink-0" />
                    <span>Excel (.xlsx) orqali 1 oylik rejani tayyor yuklash</span>
                  </div>
                  <p className="text-[11px] text-emerald-800/90 leading-relaxed">
                    Avval tepadagi sana oralig&apos;ini tanlang, so&apos;ng tizim chiqarib beradigan Excel shablonini
                    (1, 2 va 3-chi 10 kunlik sanalari bilan tayyor) yuklab olib, faqat kerakli mijozlarning{' '}
                    <strong>Reja (USD)</strong> kataklarini to&apos;ldirib qayta yuklang. Mijoz kodi (masalan,{' '}
                    <strong>K111</strong>) to&apos;g&apos;ri kelsa yoki nomi 90% o&apos;xshash bo&apos;lsa bazadagi mijozga
                    avtomatik biriktiriladi; bo&apos;sh mijozlar rejaga kirmaydi.
                  </p>
                </div>

                <div className="flex items-center gap-2 flex-wrap shrink-0">
                  <button
                    type="button"
                    onClick={handleDownloadExcelTemplate}
                    disabled={isDownloadingTemplate || selectedDurationDays < 1}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white hover:bg-emerald-100 text-emerald-800 border border-emerald-300 text-xs font-bold shadow-2xs transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                    title="Tanlangan sana oralig'i va 3 ta 10 kunlik bilan tayyor Excel shablonini yuklab olish"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>
                      {isDownloadingTemplate
                        ? 'Tayyorlanmoqda...'
                        : '1. Excel shablonni yuklab olish'}
                    </span>
                  </button>

                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                    onChange={handleUploadExcelFile}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={isImportingExcel || selectedDurationDays < 1}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold shadow-xs transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                    title="To'ldirilgan Excel (.xlsx) faylni tekshirib rejaga yuklash"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>
                      {isImportingExcel ? 'Tekshirilmoqda...' : '2. Exceldan yuklash (.xlsx)'}
                    </span>
                  </button>
                </div>
              </div>

              {excelImportSuccess && (
                <div className="p-2.5 rounded-xl bg-emerald-100 border border-emerald-300 text-emerald-950 text-xs font-bold flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                  <span>{excelImportSuccess}</span>
                </div>
              )}

              {excelImportErrors.length > 0 && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-300 text-rose-900 text-xs space-y-1">
                  <div className="flex items-center gap-1.5 font-extrabold text-rose-800">
                    <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                    <span>
                      Excel faylda quyidagi xatoliklar aniqlandi ({excelImportErrors.length} ta) —
                      tuzatib qayta yuklang:
                    </span>
                  </div>
                  <ul className="list-disc pl-5 space-y-0.5 text-[11px] font-semibold max-h-36 overflow-y-auto">
                    {excelImportErrors.map((err, idx) => (
                      <li key={idx}>{err}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            {/* 2-QISM (AVTOMATIK TO'LDIRILADIGAN KULRANG MAYDONLAR — O'ZGARTIRILMAYDI) */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 pt-2 border-t border-neutral-200">
              {/* Umumiy 30 kunlik reja (Kulrang, faqat o'qish, pastdan avtomatik) */}
              <div className="lg:col-span-5 p-4 rounded-2xl bg-neutral-100/90 border border-neutral-300 space-y-2.5">
                <div className="flex items-center justify-between text-xs flex-wrap gap-1">
                  <span className="font-bold text-neutral-700 flex items-center gap-1.5">
                    <Lock className="w-3.5 h-3.5 text-neutral-500" />
                    2. Umumiy 30 kunlik reja (Avtomatik)
                  </span>
                  <span className="text-[10.5px] font-semibold text-neutral-500 bg-neutral-200/80 px-2 py-0.5 rounded-md">
                    O&apos;zgartirilmaydi
                  </span>
                </div>

                <div>
                  <div className="relative">
                    <input
                      type="number"
                      value={autoTargetAmount}
                      readOnly
                      disabled
                      className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-300 bg-neutral-200/80 text-neutral-700 text-sm sm:text-base font-bold font-mono tabular-nums pr-16 cursor-not-allowed select-none"
                    />
                    <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-bold font-mono text-neutral-600 bg-neutral-300/80 px-2 py-0.5 rounded-md">
                      USD
                    </span>
                  </div>
                  <p className="text-[11px] text-neutral-500 mt-1.5 leading-relaxed">
                    Pastdagi mijozlarning 3 ta 10 kunlik summalari yig&apos;indisidan avtomatik to&apos;ldiriladi (Jami qarzdorlik: <strong className="font-mono text-neutral-700">{formatMoney(currentExistingTotalDebt)}</strong>).
                  </p>
                </div>
              </div>

              {/* 1-chi, 2-chi va 3-chi 10 kunliklar (Kulrang, faqat o'qish, pastdan avtomatik) */}
              <div className="lg:col-span-7 p-4 rounded-2xl bg-neutral-100/90 border border-neutral-300 space-y-2.5">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div className="flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-neutral-500" />
                    <h3 className="text-xs sm:text-sm font-bold text-neutral-700 uppercase tracking-wide">
                      3 ta 10 kunlik reja (Pastdan avtomatik)
                    </h3>
                  </div>
                  <span className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-neutral-500 bg-neutral-200/80 px-2 py-0.5 rounded-md">
                    <Lock className="w-3 h-3" />
                    Avtomatik hisoblanadi
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {/* 1-chi 10 kunlik */}
                  <div className="p-2.5 rounded-xl bg-neutral-200/60 border border-neutral-300 space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-extrabold text-neutral-700">
                        1-chi 10 kunlik
                      </span>
                    </div>
                    <p className="text-[10px] font-mono text-neutral-500 truncate">
                      {decadeDateRanges.d1Range}
                    </p>
                    <div className="relative">
                      <input
                        type="number"
                        value={autoDecade1}
                        readOnly
                        disabled
                        className="w-full px-2.5 py-1.5 rounded-lg border border-neutral-300 bg-neutral-200/90 text-neutral-700 text-xs sm:text-sm font-bold font-mono pr-10 cursor-not-allowed select-none"
                      />
                      <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] font-bold font-mono text-neutral-500">
                        USD
                      </span>
                    </div>
                  </div>

                  {/* 2-chi 10 kunlik */}
                  <div className="p-2.5 rounded-xl bg-neutral-200/60 border border-neutral-300 space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-extrabold text-neutral-700">
                        2-chi 10 kunlik
                      </span>
                    </div>
                    <p className="text-[10px] font-mono text-neutral-500 truncate">
                      {decadeDateRanges.d2Range}
                    </p>
                    <div className="relative">
                      <input
                        type="number"
                        value={autoDecade2}
                        readOnly
                        disabled
                        className="w-full px-2.5 py-1.5 rounded-lg border border-neutral-300 bg-neutral-200/90 text-neutral-700 text-xs sm:text-sm font-bold font-mono pr-10 cursor-not-allowed select-none"
                      />
                      <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] font-bold font-mono text-neutral-500">
                        USD
                      </span>
                    </div>
                  </div>

                  {/* 3-chi 10 kunlik */}
                  <div className="p-2.5 rounded-xl bg-neutral-200/60 border border-neutral-300 space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-extrabold text-neutral-700">
                        3-chi 10 kunlik
                      </span>
                    </div>
                    <p className="text-[10px] font-mono text-neutral-500 truncate">
                      {decadeDateRanges.d3Range}
                    </p>
                    <div className="relative">
                      <input
                        type="number"
                        value={autoDecade3}
                        readOnly
                        disabled
                        className="w-full px-2.5 py-1.5 rounded-lg border border-neutral-300 bg-neutral-200/90 text-neutral-700 text-xs sm:text-sm font-bold font-mono pr-10 cursor-not-allowed select-none"
                      />
                      <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] font-bold font-mono text-neutral-500">
                        USD
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* ========================================================= */}
          {/* 3-QISM (PASTDA): MIJOZLAR KESIMIDA BITTADA TANLAB YOZISH VA HAR BIRI UCHUN 4 TA FOIZ */}
          {/* ========================================================= */}
          <div className="p-4 rounded-2xl bg-emerald-50/40 border border-emerald-200/90 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2 flex-wrap">
                <Users className="w-4 h-4 text-emerald-700" />
                <h3 className="text-xs sm:text-sm font-bold text-neutral-900 uppercase tracking-wide">
                  3. Pastda mijozlar kesimida undiruv rejasi va har bir mijoz uchun 4 ta foiz ko'rsatkichi
                </h3>
                <span className="px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-900 font-bold text-[11px] border border-emerald-300 font-mono">
                  Tanlangan: {selectedClientsSummary.count} ta mijoz | Yig'indi:{' '}
                  {formatMoney(selectedClientsSummary.totalTarget)}
                </span>
              </div>

              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  onClick={handleSelectAllDebtorsOneClick}
                  className="px-2.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-bold cursor-pointer transition shadow-2xs"
                >
                  Qarzdor mijozlarni bittada tanlash
                </button>
                {selectedClientsSummary.count > 0 && (
                  <button
                    type="button"
                    onClick={handleClearSelectedClients}
                    className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-rose-50 text-rose-700 border border-rose-200 text-[11px] font-semibold cursor-pointer transition"
                  >
                    Tanlovni tozalash
                  </button>
                )}
              </div>
            </div>

            {/* Search & Filter Bar */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={clientSearch}
                  onChange={(e) => setClientSearch(e.target.value)}
                  placeholder="Mijoz F.I.Sh., hududi yoki telefoni bo'yicha qidirish..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl border border-neutral-300 text-xs text-neutral-900 bg-white focus:outline-emerald-600"
                />
              </div>

              <div className="flex items-center gap-1 bg-white p-1 rounded-xl border border-neutral-200 shrink-0">
                <button
                  type="button"
                  onClick={() => setClientFilter('debtors')}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition ${
                    clientFilter === 'debtors'
                      ? 'bg-emerald-700 text-white'
                      : 'text-neutral-600 hover:bg-neutral-100'
                  }`}
                >
                  Qarzdorlar ({allClients.filter((c) => getClientMaxDebt(c) > 0).length})
                </button>
                <button
                  type="button"
                  onClick={() => setClientFilter('selected')}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition ${
                    clientFilter === 'selected'
                      ? 'bg-emerald-700 text-white'
                      : 'text-neutral-600 hover:bg-neutral-100'
                  }`}
                >
                  Tanlanganlar ({selectedClientsSummary.count})
                </button>
                <button
                  type="button"
                  onClick={() => setClientFilter('all')}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition ${
                    clientFilter === 'all'
                      ? 'bg-emerald-700 text-white'
                      : 'text-neutral-600 hover:bg-neutral-100'
                  }`}
                >
                  Barchasi ({allClients.length})
                </button>
              </div>
            </div>

            {debtLimitWarning && (
              <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 text-xs font-bold flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <span>{debtLimitWarning}</span>
              </div>
            )}

            {/* One-Pass Interactive Clients Table with 4 Percentages per Client */}
            <div className="bg-white rounded-2xl border border-neutral-200 overflow-hidden shadow-2xs">
              <StickyTableWrapper maxHeightClassName="max-h-[52vh]">
                <table className="w-full text-left border-collapse min-w-[880px]">
                  <thead className="bg-neutral-100 text-neutral-700 text-[11px] font-bold uppercase sticky top-0 z-20 border-b border-neutral-200">
                    <tr>
                      <th className="py-2.5 px-3 w-10 text-center">Tanlash</th>
                      <th className="py-2.5 px-3">Mijoz F.I.Sh. / Telefon</th>
                      <th className="py-2.5 px-3 text-right">
                        {isPastStartDate ? 'Davrdagi qarzi' : 'Hozirgi qarzi'}
                      </th>
                      <th className="py-2.5 px-3 w-44 bg-rose-50/70">
                        Umumiy reja (USD) va Foizi (%)
                      </th>
                      <th className="py-2.5 px-3 w-44 bg-indigo-50/60">
                        1-chi 10 kunlik (USD) va Foizi (%)
                      </th>
                      <th className="py-2.5 px-3 w-44 bg-indigo-50/60">
                        2-chi 10 kunlik (USD) va Foizi (%)
                      </th>
                      <th className="py-2.5 px-3 w-44 bg-indigo-50/60">
                        3-chi 10 kunlik (USD) va Foizi (%)
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100 text-xs">
                    {filteredClients.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-6 text-center text-neutral-500 italic">
                          Mijozlar topilmadi.
                        </td>
                      </tr>
                    ) : (
                      filteredClients.map((client) => {
                        const row = clientDrafts[client.id] || {
                          selected: false,
                          targetAmount: 0,
                          decade1: 0,
                          decade2: 0,
                          decade3: 0,
                        };

                        const rowD1 = Number(row.decade1) || 0;
                        const rowD2 = Number(row.decade2) || 0;
                        const rowD3 = Number(row.decade3) || 0;
                        const rowTot = Math.round((rowD1 + rowD2 + rowD3) * 100) / 100;

                        const existingProg = existingClientProgressMap.get(client.id) || {
                          collectedAmount: 0,
                          decade1Collected: 0,
                          decade2Collected: 0,
                          decade3Collected: 0,
                        };

                        // Calculate the 4 percentages for this client
                        const overallExecPct =
                          rowTot > 0
                            ? Math.min(
                                100,
                                Math.round(((existingProg.collectedAmount / rowTot) * 100) * 10) /
                                  10
                              )
                            : 0;
                        const d1ExecPct =
                          rowD1 > 0
                            ? Math.min(
                                100,
                                Math.round(((existingProg.decade1Collected / rowD1) * 100) * 10) /
                                  10
                              )
                            : 0;
                        const d2ExecPct =
                          rowD2 > 0
                            ? Math.min(
                                100,
                                Math.round(((existingProg.decade2Collected / rowD2) * 100) * 10) /
                                  10
                              )
                            : 0;
                        const d3ExecPct =
                          rowD3 > 0
                            ? Math.min(
                                100,
                                Math.round(((existingProg.decade3Collected / rowD3) * 100) * 10) /
                                  10
                              )
                            : 0;

                        const maxDebt = getClientMaxDebt(client);
                        const debtCoveragePct =
                          maxDebt > 0 && rowTot > 0
                            ? Math.min(
                                100,
                                Math.round(((rowTot / maxDebt) * 100) * 10) / 10
                              )
                            : 0;

                        return (
                          <tr
                            key={client.id}
                            className={`transition ${
                              row.selected
                                ? 'bg-emerald-50/70 hover:bg-emerald-50'
                                : 'hover:bg-neutral-50'
                            }`}
                          >
                            <td className="py-2 px-3 text-center">
                              <button
                                type="button"
                                onClick={() => toggleClientSelected(client)}
                                className="inline-flex items-center justify-center text-emerald-700 hover:text-emerald-900 cursor-pointer"
                              >
                                {row.selected ? (
                                  <CheckSquare className="w-4 h-4 text-emerald-700" />
                                ) : (
                                  <Square className="w-4 h-4 text-neutral-400" />
                                )}
                              </button>
                            </td>
                            <td
                              onClick={() => toggleClientSelected(client)}
                              className="py-2 px-3 cursor-pointer"
                            >
                              <div className="font-bold text-neutral-900">{client.name}</div>
                              <div className="text-[10px] text-neutral-500 font-mono">
                                {client.region ? `${client.region} • ` : ''}
                                {client.phone}
                              </div>
                            </td>
                            <td className="py-2 px-3 text-right font-mono font-bold text-rose-800">
                              <div>{maxDebt > 0 ? formatMoney(maxDebt) : '0 $'}</div>
                              {isPastStartDate && Math.abs(maxDebt - (client.currentDebt || 0)) > 0.01 && (
                                <div className="text-[10px] font-normal text-neutral-500">
                                  Hozir: {client.currentDebt > 0 ? formatMoney(client.currentDebt) : '0 $'}
                                </div>
                              )}
                            </td>

                            {/* 1) Umumiy reja (3 ta 10 kunlik yig'indisidan avtomatik, kulrang) */}
                            <td className="py-2 px-2.5 bg-neutral-100/70">
                              <div className="relative">
                                <input
                                  type="number"
                                  value={rowTot}
                                  readOnly
                                  disabled
                                  className="w-full px-2.5 py-1.5 pr-10 rounded-lg border border-neutral-300 bg-neutral-200/80 text-neutral-700 text-xs font-mono font-bold cursor-not-allowed select-none"
                                />
                                <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] font-bold font-mono text-neutral-500">
                                  USD
                                </span>
                              </div>
                              {row.selected && (
                                <div className="flex items-center justify-between text-[10px] font-mono mt-1 px-0.5">
                                  <span className="text-rose-800 font-bold">
                                    Foiz: {overallExecPct}%
                                  </span>
                                  <span className="text-neutral-500">
                                    (Qarzdan: {debtCoveragePct}%)
                                  </span>
                                </div>
                              )}
                            </td>

                            {/* 2) 1-chi 10 kunlik va foizi (0 dan boshlanadi, faqat USD, qarzdan oshmaydi) */}
                            {(() => {
                              const maxD1 = Math.max(0, Math.round((maxDebt - rowD2 - rowD3) * 100) / 100);
                              const maxD2 = Math.max(0, Math.round((maxDebt - rowD1 - rowD3) * 100) / 100);
                              const maxD3 = Math.max(0, Math.round((maxDebt - rowD1 - rowD2) * 100) / 100);
                              const isZeroDebt = maxDebt <= 0;

                              return (
                                <>
                                  <td className="py-2 px-2.5 bg-indigo-50/15">
                                    <div className="relative">
                                      <input
                                        type="number"
                                        min="0"
                                        max={maxD1}
                                        step="any"
                                        disabled={isZeroDebt}
                                        value={row.decade1}
                                        onFocus={(e) => e.currentTarget.select()}
                                        onBlur={() => handleClientDecadeBlur(client, 1)}
                                        onChange={(e) =>
                                          handleClientDecadeChange(client, 1, e.target.value)
                                        }
                                        placeholder="0"
                                        title={
                                          isZeroDebt
                                            ? "Hozirgi qarzi 0 USD"
                                            : `Maksimal: ${maxD1} USD`
                                        }
                                        className={`w-full px-2.5 py-1.5 pr-10 rounded-lg border text-xs font-mono font-semibold focus:outline-indigo-600 ${
                                          isZeroDebt
                                            ? 'border-neutral-200 bg-neutral-100 text-neutral-400 cursor-not-allowed'
                                            : row.selected
                                              ? 'border-indigo-300 bg-white text-indigo-950'
                                              : 'border-neutral-200 bg-white text-neutral-700'
                                        }`}
                                      />
                                      <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] font-bold font-mono text-neutral-400 pointer-events-none">
                                        USD
                                      </span>
                                    </div>
                                    {row.selected && (
                                      <div className="flex items-center justify-between text-[10px] font-mono mt-1 px-0.5">
                                        <span className="text-indigo-800 font-bold">
                                          1-o&apos;n kunlik: {d1ExecPct}%
                                        </span>
                                      </div>
                                    )}
                                  </td>

                                  <td className="py-2 px-2.5 bg-indigo-50/15">
                                    <div className="relative">
                                      <input
                                        type="number"
                                        min="0"
                                        max={maxD2}
                                        step="any"
                                        disabled={isZeroDebt}
                                        value={row.decade2}
                                        onFocus={(e) => e.currentTarget.select()}
                                        onBlur={() => handleClientDecadeBlur(client, 2)}
                                        onChange={(e) =>
                                          handleClientDecadeChange(client, 2, e.target.value)
                                        }
                                        placeholder="0"
                                        title={
                                          isZeroDebt
                                            ? "Hozirgi qarzi 0 USD"
                                            : `Maksimal: ${maxD2} USD`
                                        }
                                        className={`w-full px-2.5 py-1.5 pr-10 rounded-lg border text-xs font-mono font-semibold focus:outline-indigo-600 ${
                                          isZeroDebt
                                            ? 'border-neutral-200 bg-neutral-100 text-neutral-400 cursor-not-allowed'
                                            : row.selected
                                              ? 'border-indigo-300 bg-white text-indigo-950'
                                              : 'border-neutral-200 bg-white text-neutral-700'
                                        }`}
                                      />
                                      <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] font-bold font-mono text-neutral-400 pointer-events-none">
                                        USD
                                      </span>
                                    </div>
                                    {row.selected && (
                                      <div className="flex items-center justify-between text-[10px] font-mono mt-1 px-0.5">
                                        <span className="text-indigo-800 font-bold">
                                          2-o&apos;n kunlik: {d2ExecPct}%
                                        </span>
                                      </div>
                                    )}
                                  </td>

                                  <td className="py-2 px-2.5 bg-indigo-50/15">
                                    <div className="relative">
                                      <input
                                        type="number"
                                        min="0"
                                        max={maxD3}
                                        step="any"
                                        disabled={isZeroDebt}
                                        value={row.decade3}
                                        onFocus={(e) => e.currentTarget.select()}
                                        onBlur={() => handleClientDecadeBlur(client, 3)}
                                        onChange={(e) =>
                                          handleClientDecadeChange(client, 3, e.target.value)
                                        }
                                        placeholder="0"
                                        title={
                                          isZeroDebt
                                            ? "Hozirgi qarzi 0 USD"
                                            : `Maksimal: ${maxD3} USD`
                                        }
                                        className={`w-full px-2.5 py-1.5 pr-10 rounded-lg border text-xs font-mono font-semibold focus:outline-indigo-600 ${
                                          isZeroDebt
                                            ? 'border-neutral-200 bg-neutral-100 text-neutral-400 cursor-not-allowed'
                                            : row.selected
                                              ? 'border-indigo-300 bg-white text-indigo-950'
                                              : 'border-neutral-200 bg-white text-neutral-700'
                                        }`}
                                      />
                                      <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] font-bold font-mono text-neutral-400 pointer-events-none">
                                        USD
                                      </span>
                                    </div>
                                    {row.selected && (
                                      <div className="flex items-center justify-between text-[10px] font-mono mt-1 px-0.5">
                                        <span className="text-indigo-800 font-bold">
                                          3-o&apos;n kunlik: {d3ExecPct}%
                                        </span>
                                      </div>
                                    )}
                                  </td>
                                </>
                              );
                            })()}
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </StickyTableWrapper>

              {/* Table Footer Totals */}
              {selectedClientsSummary.count > 0 && (
                <div className="px-3.5 py-2.5 bg-emerald-100/70 border-t border-emerald-200 flex items-center justify-between flex-wrap gap-2 text-xs font-mono">
                  <span className="font-sans font-bold text-emerald-950">
                    Pastda mijozlarda yig'ilgan jami ({selectedClientsSummary.count} ta mijoz):
                  </span>
                  <div className="flex items-center gap-3 flex-wrap">
                    <span className="text-neutral-800">
                      Umumiy yig'indi:{' '}
                      <strong className="text-emerald-900">
                        {formatMoney(selectedClientsSummary.totalTarget)}
                      </strong>
                    </span>
                    <span className="text-indigo-900">
                      1-chi 10 kunlik: <strong>{formatMoney(selectedClientsSummary.totalD1)}</strong>
                    </span>
                    <span className="text-indigo-900">
                      2-chi 10 kunlik: <strong>{formatMoney(selectedClientsSummary.totalD2)}</strong>
                    </span>
                    <span className="text-indigo-900">
                      3-chi 10 kunlik: <strong>{formatMoney(selectedClientsSummary.totalD3)}</strong>
                    </span>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* 4-QISM: Tahrirlash izohi (Agar mavjud reja tahrirlanayotgan bo'lsa MAJBURIY) */}
          {isEditingExisting && (
            <div className="p-4 rounded-2xl bg-amber-50/70 border border-amber-300 space-y-2">
              <label className="block text-xs font-extrabold text-amber-950">
                Tahrirlash sababi / izohi (Majburiy) <span className="text-rose-600">*</span>
              </label>
              <textarea
                rows={2}
                value={editReason}
                onChange={(e) => setEditReason(e.target.value)}
                placeholder="Rejani nima sababdan tahrirlayotganingizni yozing (xronologiyada kim, qachon va nima izoh bilan o'zgartirgani saqlanadi)..."
                className="w-full px-3.5 py-2.5 rounded-xl border border-amber-300 text-xs text-neutral-900 bg-white focus:outline-amber-600 resize-none font-medium"
                required
              />
            </div>
          )}

          {/* Qo'shimcha umumiy izoh */}
          <div>
            <label className="block text-xs font-bold text-neutral-700 mb-1">
              Reja bo'yicha umumiy eslatma (Ixtiyoriy)
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Masalan: Oylik qarz undirish maqsadi..."
              className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-300 text-xs text-neutral-900 bg-white focus:outline-rose-600"
            />
          </div>

          {/* Mavjud tahrirlar xronologiyasi (Agar bo'lsa) */}
          {existingPlan?.editHistory && existingPlan.editHistory.length > 0 && (
            <div className="p-3.5 rounded-2xl bg-neutral-50 border border-neutral-200 space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-neutral-800">
                <History className="w-4 h-4 text-rose-700" />
                <span>Oldingi tahrirlar xronologiyasi ({existingPlan.editHistory.length} ta)</span>
              </div>
              <div className="max-h-36 overflow-y-auto space-y-2 pr-1">
                {existingPlan.editHistory.map((log) => (
                  <div
                    key={log.id}
                    className="p-2.5 rounded-xl bg-white border border-neutral-200 text-[11px] space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="inline-flex items-center gap-1 font-bold text-rose-800">
                        <User className="w-3 h-3" />@{log.editedBy}
                      </span>
                      <span className="inline-flex items-center gap-1 font-mono text-neutral-500">
                        <Clock className="w-3 h-3" />
                        {formatDate(log.editedAt)}
                      </span>
                    </div>
                    <p className="text-neutral-800 font-semibold">Izoh: "{log.reason}"</p>
                    {log.changesSummary && (
                      <p className="text-[10px] font-mono text-neutral-500">{log.changesSummary}</p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Footer Buttons */}
          <div className="pt-2 flex items-center justify-end gap-2.5 border-t border-neutral-100">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 rounded-xl border border-neutral-300 text-neutral-700 text-xs sm:text-sm font-semibold hover:bg-neutral-100 transition cursor-pointer min-h-[42px]"
            >
              Bekor qilish
            </button>
            <button
              type="submit"
              className="px-6 py-2.5 rounded-xl bg-rose-700 hover:bg-rose-800 active:bg-rose-900 text-white text-xs sm:text-sm font-bold shadow-xs transition cursor-pointer min-h-[42px] flex items-center gap-1.5"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>{isEditingExisting ? 'Tahrirni saqlash' : 'Rejani saqlash'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};



