import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  Calendar,
  Save,
  Package,
  AlertCircle,
  CheckCircle2,
  Edit3,
  History,
  User,
  Clock,
  Lock,
  Users,
  Search,
  CheckSquare,
  Square,
  Percent,
  Plus,
  Trash2,
  Tag,
  Info,
  AlertTriangle,
  FileSpreadsheet,
} from 'lucide-react';
import { StickyTableWrapper } from './StickyTableWrapper';
import { exportMonthlyProductPlanToExcel } from '../utils/exportMonthlyPlanExcel';
import {
  MonthlyPlan,
  MonthlyPlanTarget,
  MonthlyPlanDecadeTargets,
  MonthlyProductPlanClientItem,
  PlannedProductDeliveryItem,
  Client,
  WarehouseProduct,
} from '../types';
import { storageService } from '../services/storage';

interface CreateMonthlyProductPlanModalProps {
  isOpen: boolean;
  onClose: () => void;
  existingPlan?: MonthlyPlan | null;
  clients?: Client[];
  warehouseProducts: WarehouseProduct[];
  currentUsername?: string;
  onSave?: (
    targets: MonthlyPlanTarget[],
    decadeTargets: MonthlyPlanDecadeTargets,
    productClientPlans: MonthlyProductPlanClientItem[],
    startDate: string,
    endDate: string,
    notes?: string,
    editReason?: string
  ) => void;
  onSavePlan?: (
    targets: MonthlyPlanTarget[],
    decadeTargets: MonthlyPlanDecadeTargets,
    productClientPlans: MonthlyProductPlanClientItem[],
    startDate: string,
    endDate: string,
    notes?: string,
    editReason?: string
  ) => void;
}

type DecadeNumber = 1 | 2 | 3;

interface ClientProductRowDraft {
  selected: boolean;
  decade1Products: PlannedProductDeliveryItem[];
  decade2Products: PlannedProductDeliveryItem[];
  decade3Products: PlannedProductDeliveryItem[];
}

const EMPTY_CLIENT_DRAFT: ClientProductRowDraft = {
  selected: false,
  decade1Products: [],
  decade2Products: [],
  decade3Products: [],
};

const getDecadeKey = (
  decade: DecadeNumber
): 'decade1Products' | 'decade2Products' | 'decade3Products' => {
  if (decade === 1) return 'decade1Products';
  if (decade === 2) return 'decade2Products';
  return 'decade3Products';
};

const getDecadeLabel = (decade: DecadeNumber): string => {
  if (decade === 1) return '1-chi 10 kunlik';
  if (decade === 2) return '2-chi 10 kunlik';
  return '3-chi 10 kunlik';
};

const sumProducts = (items: PlannedProductDeliveryItem[]): number =>
  Math.round(items.reduce((s, p) => s + (p.totalPrice || 0), 0) * 100) / 100;

const sumProductsQty = (items: PlannedProductDeliveryItem[]): number =>
  Math.round(items.reduce((s, p) => s + (Number(p.quantity) || 0), 0) * 100) / 100;

export const CreateMonthlyProductPlanModal: React.FC<CreateMonthlyProductPlanModalProps> = ({
  isOpen,
  onClose,
  existingPlan,
  clients: clientsProp,
  warehouseProducts,
  onSave,
  onSavePlan,
}) => {
  const clients = useMemo(
    () => (Array.isArray(clientsProp) ? clientsProp : storageService.getClients()),
    [clientsProp, isOpen]
  );
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [editReason, setEditReason] = useState<string>('');
  const [error, setError] = useState<string>('');
  const [isExportingExcel, setIsExportingExcel] = useState<boolean>(false);

  // Multi-client state
  const [clientDrafts, setClientDrafts] = useState<Record<string, ClientProductRowDraft>>({});
  const [clientSearch, setClientSearch] = useState<string>('');
  const [showOnlySelected, setShowOnlySelected] = useState<boolean>(false);

  // Active client & decade being edited in the warehouse product picker overlay
  const [activePickerTarget, setActivePickerTarget] = useState<{
    clientId: string;
    decade: DecadeNumber;
  } | null>(null);
  const [warehouseSearch, setWarehouseSearch] = useState<string>('');
  const [selectedWarehouseId, setSelectedWarehouseId] = useState<string>('');
  const [pickerQuantity, setPickerQuantity] = useState<string>('1');
  const [pickerError, setPickerError] = useState<string>('');

  const [confirmDeleteProduct, setConfirmDeleteProduct] = useState<{
    clientId: string;
    clientName: string;
    decade: DecadeNumber;
    prodId: string;
    prodName: string;
  } | null>(null);

  const isEditMode = useMemo(() => {
    if (!existingPlan) return false;
    const endMs = new Date(`${existingPlan.endDate}T23:59:59`).getTime();
    return existingPlan.status === 'active' && endMs >= Date.now();
  }, [existingPlan]);

  useEffect(() => {
    if (!isOpen) return;

    const initialDrafts: Record<string, ClientProductRowDraft> = {};
    clients.forEach((c) => {
      initialDrafts[c.id] = {
        selected: false,
        decade1Products: [],
        decade2Products: [],
        decade3Products: [],
      };
    });

    if (existingPlan && isEditMode) {
      setStartDate(existingPlan.startDate);
      setEndDate(existingPlan.endDate);
      setNotes(existingPlan.notes || '');
      setEditReason('');

      if (
        Array.isArray(existingPlan.productClientPlans) &&
        existingPlan.productClientPlans.length > 0
      ) {
        existingPlan.productClientPlans.forEach((cp) => {
          const hasDecadeProducts =
            (Array.isArray(cp.decade1Products) && cp.decade1Products.length > 0) ||
            (Array.isArray(cp.decade2Products) && cp.decade2Products.length > 0) ||
            (Array.isArray(cp.decade3Products) && cp.decade3Products.length > 0);

          if (hasDecadeProducts) {
            initialDrafts[cp.clientId] = {
              selected: true,
              decade1Products: Array.isArray(cp.decade1Products) ? [...cp.decade1Products] : [],
              decade2Products: Array.isArray(cp.decade2Products) ? [...cp.decade2Products] : [],
              decade3Products: Array.isArray(cp.decade3Products) ? [...cp.decade3Products] : [],
            };
          } else {
            // Backwards compatibility for legacy plans that only stored plannedProducts
            initialDrafts[cp.clientId] = {
              selected: true,
              decade1Products: Array.isArray(cp.plannedProducts) ? [...cp.plannedProducts] : [],
              decade2Products: [],
              decade3Products: [],
            };
          }
        });
      }
    } else {
      const today = new Date();
      const after30Days = new Date(today.getTime() + 30 * 24 * 3600 * 1000);
      setStartDate(today.toISOString().slice(0, 10));
      setEndDate(after30Days.toISOString().slice(0, 10));
      setNotes('');
      setEditReason('');
    }

    setClientDrafts(initialDrafts);
    setClientSearch('');
    setShowOnlySelected(false);
    setActivePickerTarget(null);
    setWarehouseSearch('');
    setError('');
    setPickerError('');
  }, [isOpen, existingPlan, isEditMode, clients]);

  const handleStartDateChange = (newStart: string) => {
    setStartDate(newStart);
    setError('');
    if (!newStart) return;
    const sMs = new Date(`${newStart}T00:00:00`).getTime();
    if (!Number.isFinite(sMs)) return;
    const minEndMs = sMs + 30 * 24 * 3600 * 1000;
    const curEndMs = endDate ? new Date(`${endDate}T00:00:00`).getTime() : 0;
    if (!Number.isFinite(curEndMs) || curEndMs < minEndMs) {
      setEndDate(new Date(minEndMs).toISOString().slice(0, 10));
    }
  };

  const selectedDaysCount = useMemo(() => {
    if (!startDate || !endDate) return 0;
    const s = new Date(`${startDate}T00:00:00`).getTime();
    const e = new Date(`${endDate}T23:59:59`).getTime();
    return Math.round((e - s) / (24 * 3600 * 1000));
  }, [startDate, endDate]);

  // 3x 10-day windows derived from startDate..endDate (matching storageService logic)
  const decadeDateRanges = useMemo(() => {
    if (!startDate || !endDate) {
      return [
        { decade: 1 as DecadeNumber, label: '1-chi 10 kunlik', startStr: '', endStr: '', startMs: 0, endMs: 0 },
        { decade: 2 as DecadeNumber, label: '2-chi 10 kunlik', startStr: '', endStr: '', startMs: 0, endMs: 0 },
        { decade: 3 as DecadeNumber, label: '3-chi 10 kunlik', startStr: '', endStr: '', startMs: 0, endMs: 0 },
      ];
    }

    const startObj = new Date(`${startDate}T00:00:00`);
    const endObj = new Date(`${endDate}T23:59:59`);
    const dayMs = 24 * 3600 * 1000;

    const d1Start = new Date(startObj.getTime());
    const d1End = new Date(Math.min(endObj.getTime(), d1Start.getTime() + 10 * dayMs - 1));
    const d2Start = new Date(Math.min(endObj.getTime(), d1Start.getTime() + 10 * dayMs));
    const d2End = new Date(Math.min(endObj.getTime(), d1Start.getTime() + 20 * dayMs - 1));
    const d3Start = new Date(Math.min(endObj.getTime(), d1Start.getTime() + 20 * dayMs));
    const d3End = new Date(endObj.getTime());

    const fmt = (d: Date) => (isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10));

    return [
      {
        decade: 1 as DecadeNumber,
        label: '1-chi 10 kunlik',
        startStr: fmt(d1Start),
        endStr: fmt(d1End),
        startMs: d1Start.getTime(),
        endMs: d1End.getTime(),
      },
      {
        decade: 2 as DecadeNumber,
        label: '2-chi 10 kunlik',
        startStr: fmt(d2Start),
        endStr: fmt(d2End),
        startMs: d2Start.getTime(),
        endMs: d2End.getTime(),
      },
      {
        decade: 3 as DecadeNumber,
        label: '3-chi 10 kunlik',
        startStr: fmt(d3Start),
        endStr: fmt(d3End),
        startMs: d3Start.getTime(),
        endMs: d3End.getTime(),
      },
    ];
  }, [startDate, endDate]);

  // Live delivered product amounts (USD) and quantities (soni) per client overall and per decade
  const liveDeliveredByClientMap = useMemo(() => {
    const map = new Map<
      string,
      {
        total: number;
        totalQty: number;
        byDecade: [number, number, number];
        byDecadeQty: [number, number, number];
      }
    >();
    if (!startDate || !endDate) return map;
    const startObj = new Date(`${startDate}T00:00:00`);
    const endObj = new Date(`${endDate}T23:59:59`);
    if (isNaN(startObj.getTime()) || isNaN(endObj.getTime())) return map;

    const addDelivery = (clientId: string, val: number, qty: number, ts: Date) => {
      if ((val <= 0 && qty <= 0) || isNaN(ts.getTime())) return;
      const ms = ts.getTime();
      if (ms < startObj.getTime() || ms > endObj.getTime()) return;
      const safeVal = Math.max(0, val);
      const safeQty = Math.max(0, qty);
      const cur = map.get(clientId) || {
        total: 0,
        totalQty: 0,
        byDecade: [0, 0, 0] as [number, number, number],
        byDecadeQty: [0, 0, 0] as [number, number, number],
      };
      cur.total = Math.round((cur.total + safeVal) * 100) / 100;
      cur.totalQty = Math.round((cur.totalQty + safeQty) * 100) / 100;
      decadeDateRanges.forEach((dr, idx) => {
        if (ms >= dr.startMs && ms <= dr.endMs) {
          cur.byDecade[idx] = Math.round((cur.byDecade[idx] + safeVal) * 100) / 100;
          cur.byDecadeQty[idx] = Math.round((cur.byDecadeQty[idx] + safeQty) * 100) / 100;
        }
      });
      map.set(clientId, cur);
    };

    const dailyPlans = storageService.getDailyPlans();
    dailyPlans.forEach((dp) => {
      if (!dp.clientId) return;
      if (dp.actionsHistory && dp.actionsHistory.length > 0) {
        dp.actionsHistory.forEach((act) => {
          const actTime = new Date(act.timestamp || dp.completedAt || dp.createdAt);
          if (act.productsDelivered && act.productsDelivered.length > 0) {
            const delivVal = act.productsDelivered.reduce(
              (s, p) => s + (p.totalPrice || (p.quantity || 0) * (p.unitPrice || 0)),
              0
            );
            const delivQty = act.productsDelivered.reduce(
              (s, p) => s + (Number(p.quantity) || 0),
              0
            );
            addDelivery(dp.clientId, delivVal, delivQty, actTime);
          }
        });
      } else if (dp.completedAt && dp.productsDelivered && dp.productsDelivered.length > 0) {
        const compTime = new Date(dp.completedAt);
        const delivVal = dp.productsDelivered.reduce(
          (s, p) => s + (p.totalPrice || (p.quantity || 0) * (p.unitPrice || 0)),
          0
        );
        const delivQty = dp.productsDelivered.reduce((s, p) => s + (Number(p.quantity) || 0), 0);
        addDelivery(dp.clientId, delivVal, delivQty, compTime);
      }
    });

    clients.forEach((client) => {
      if (!client.id || !Array.isArray(client.logs)) return;
      client.logs.forEach((log) => {
        if (log.type === 'product_added' && !String(log.id || '').endsWith('_prod')) {
          const logTime = new Date(log.timestamp);
          const qtyMatch = String(log.details || '').match(
            /(\d+(?:\.\d+)?)\s*(?:dona|ta|sht|qop|kg|litr|metr|upakovka|karobka|kanistr|bochka|korobka)/i
          );
          const parsedQty = qtyMatch ? Number(qtyMatch[1]) || 0 : 0;
          addDelivery(client.id, Number(log.amountChanged) || 0, parsedQty, logTime);
        }
      });
    });

    return map;
  }, [startDate, endDate, clients, decadeDateRanges]);

  const toggleSelectClient = (clientId: string) => {
    setError('');
    setClientDrafts((prev) => {
      const cur = prev[clientId] || { ...EMPTY_CLIENT_DRAFT };
      return {
        ...prev,
        [clientId]: { ...cur, selected: !cur.selected },
      };
    });
  };

  // Filtered warehouse products for picker modal
  const filteredWarehouseProducts = useMemo(() => {
    const q = warehouseSearch.trim().toLowerCase();
    if (!q) return warehouseProducts;
    return warehouseProducts.filter(
      (wp) =>
        wp.name.toLowerCase().includes(q) ||
        (wp.brand || '').toLowerCase().includes(q)
    );
  }, [warehouseProducts, warehouseSearch]);

  const activeWarehouseProduct = useMemo(() => {
    return warehouseProducts.find((w) => w.id === selectedWarehouseId) || null;
  }, [warehouseProducts, selectedWarehouseId]);

  const baseWarehousePrice = useMemo(() => {
    if (!activeWarehouseProduct) return 0;
    return activeWarehouseProduct.price || activeWarehouseProduct.minSellingPrice || 0;
  }, [activeWarehouseProduct]);

  const handleSelectWarehouseProduct = (wId: string) => {
    setSelectedWarehouseId(wId);
    setPickerQuantity('1');
    setPickerError('');
  };

  const pickerCalculatedTotal = useMemo(() => {
    const qty = Math.max(0, Number(pickerQuantity) || 0);
    return Math.round(qty * baseWarehousePrice * 100) / 100;
  }, [pickerQuantity, baseWarehousePrice]);

  const openProductPicker = (clientId: string, decade: DecadeNumber) => {
    setActivePickerTarget({ clientId, decade });
    setWarehouseSearch('');
    setPickerError('');
    if (warehouseProducts.length > 0 && !selectedWarehouseId) {
      handleSelectWarehouseProduct(warehouseProducts[0].id);
    }
  };

  const handleAddPlannedProductToClient = () => {
    if (!activePickerTarget || !activeWarehouseProduct) return;
    const qty = Number(pickerQuantity) || 0;
    const unitPrice = Math.round(baseWarehousePrice * 100) / 100;

    if (qty <= 0) {
      setPickerError('Mahsulot miqdorini 0 dan katta kiriting!');
      return;
    }

    const newItem: PlannedProductDeliveryItem = {
      id: `pp_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      warehouseId: activeWarehouseProduct.id,
      productName: `${activeWarehouseProduct.brand} - ${activeWarehouseProduct.name}`,
      brand: activeWarehouseProduct.brand,
      unit: activeWarehouseProduct.pieceUnitName || activeWarehouseProduct.baseUnit || 'dona',
      quantity: qty,
      originalUnitPrice: unitPrice,
      discountPercent: 0,
      discountAmount: 0,
      unitPrice,
      totalPrice: Math.round(qty * unitPrice * 100) / 100,
    };

    const decKey = getDecadeKey(activePickerTarget.decade);
    setClientDrafts((prev) => {
      const cur = prev[activePickerTarget.clientId] || { ...EMPTY_CLIENT_DRAFT };
      return {
        ...prev,
        [activePickerTarget.clientId]: {
          ...cur,
          selected: true,
          [decKey]: [...cur[decKey], newItem],
        },
      };
    });

    setPickerQuantity('1');
    setPickerError('');
    setError('');
  };

  const handleRemovePlannedProduct = (clientId: string, decade: DecadeNumber, itemId: string) => {
    const decKey = getDecadeKey(decade);
    setClientDrafts((prev) => {
      const cur = prev[clientId];
      if (!cur) return prev;
      return {
        ...prev,
        [clientId]: {
          ...cur,
          [decKey]: cur[decKey].filter((p) => p.id !== itemId),
        },
      };
    });
  };

  const getClientRowStats = (clientId: string) => {
    const draft = clientDrafts[clientId] || EMPTY_CLIENT_DRAFT;
    const d1Sum = sumProducts(draft.decade1Products);
    const d2Sum = sumProducts(draft.decade2Products);
    const d3Sum = sumProducts(draft.decade3Products);
    const totalSum = Math.round((d1Sum + d2Sum + d3Sum) * 100) / 100;

    const d1Qty = sumProductsQty(draft.decade1Products);
    const d2Qty = sumProductsQty(draft.decade2Products);
    const d3Qty = sumProductsQty(draft.decade3Products);
    const totalQty = Math.round((d1Qty + d2Qty + d3Qty) * 100) / 100;

    const live = liveDeliveredByClientMap.get(clientId) || {
      total: 0,
      totalQty: 0,
      byDecade: [0, 0, 0] as [number, number, number],
      byDecadeQty: [0, 0, 0] as [number, number, number],
    };
    const calcPct = (deliv: number, tar: number) =>
      tar > 0 ? Math.min(100, Math.round((deliv / tar) * 1000) / 10) : 0;

    const totalProductsCount =
      draft.decade1Products.length + draft.decade2Products.length + draft.decade3Products.length;

    return {
      totalSum,
      deliveredTotal: live.total,
      totalQty,
      deliveredQtyTotal: live.totalQty,
      pctTotal:
        totalQty > 0 && totalSum <= 0
          ? calcPct(live.totalQty, totalQty)
          : calcPct(live.total, totalSum),
      totalProductsCount,
      d1: {
        target: d1Sum,
        delivered: live.byDecade[0],
        targetQty: d1Qty,
        deliveredQty: live.byDecadeQty[0],
        pct:
          d1Qty > 0 && d1Sum <= 0
            ? calcPct(live.byDecadeQty[0], d1Qty)
            : calcPct(live.byDecade[0], d1Sum),
        products: draft.decade1Products,
      },
      d2: {
        target: d2Sum,
        delivered: live.byDecade[1],
        targetQty: d2Qty,
        deliveredQty: live.byDecadeQty[1],
        pct:
          d2Qty > 0 && d2Sum <= 0
            ? calcPct(live.byDecadeQty[1], d2Qty)
            : calcPct(live.byDecade[1], d2Sum),
        products: draft.decade2Products,
      },
      d3: {
        target: d3Sum,
        delivered: live.byDecade[2],
        targetQty: d3Qty,
        deliveredQty: live.byDecadeQty[2],
        pct:
          d3Qty > 0 && d3Sum <= 0
            ? calcPct(live.byDecadeQty[2], d3Qty)
            : calcPct(live.byDecade[2], d3Sum),
        products: draft.decade3Products,
      },
    };
  };

  const filteredClients = useMemo(() => {
    const q = clientSearch.trim().toLowerCase();
    return clients.filter((c) => {
      const draft = clientDrafts[c.id];
      if (showOnlySelected && !draft?.selected) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        (c.phone || '').toLowerCase().includes(q) ||
        (c.region || '').toLowerCase().includes(q) ||
        (c.address || '').toLowerCase().includes(q)
      );
    });
  }, [clients, clientSearch, showOnlySelected, clientDrafts]);

  // Automatic 30-day & 3x 10-day totals (both USD and Soni/Dona) calculated strictly from clients below
  const clientAggregates = useMemo(() => {
    let selectedCount = 0;
    let total30DayTarget = 0;
    let total30DayDelivered = 0;
    let total30DayTargetQty = 0;
    let total30DayDeliveredQty = 0;
    let d1Target = 0;
    let d1Delivered = 0;
    let d1TargetQty = 0;
    let d1DeliveredQty = 0;
    let d2Target = 0;
    let d2Delivered = 0;
    let d2TargetQty = 0;
    let d2DeliveredQty = 0;
    let d3Target = 0;
    let d3Delivered = 0;
    let d3TargetQty = 0;
    let d3DeliveredQty = 0;
    let totalProductsItemsCount = 0;

    Object.entries(clientDrafts).forEach(([cId, draft]) => {
      if (!draft.selected) return;
      const st = getClientRowStats(cId);
      if (st.totalSum > 0 || st.totalQty > 0) {
        selectedCount++;
        total30DayTarget += st.totalSum;
        total30DayDelivered += st.deliveredTotal;
        total30DayTargetQty += st.totalQty;
        total30DayDeliveredQty += st.deliveredQtyTotal;
        d1Target += st.d1.target;
        d1Delivered += st.d1.delivered;
        d1TargetQty += st.d1.targetQty;
        d1DeliveredQty += st.d1.deliveredQty;
        d2Target += st.d2.target;
        d2Delivered += st.d2.delivered;
        d2TargetQty += st.d2.targetQty;
        d2DeliveredQty += st.d2.deliveredQty;
        d3Target += st.d3.target;
        d3Delivered += st.d3.delivered;
        d3TargetQty += st.d3.targetQty;
        d3DeliveredQty += st.d3.deliveredQty;
        totalProductsItemsCount += st.totalProductsCount;
      }
    });

    const round2 = (n: number) => Math.round(n * 100) / 100;
    const calcPct = (deliv: number, tar: number) =>
      tar > 0 ? Math.min(100, Math.round((deliv / tar) * 1000) / 10) : 0;

    const r30T = round2(total30DayTarget);
    const r30D = round2(total30DayDelivered);
    const r30TQty = round2(total30DayTargetQty);
    const r30DQty = round2(total30DayDeliveredQty);

    const rD1T = round2(d1Target);
    const rD1D = round2(d1Delivered);
    const rD1TQty = round2(d1TargetQty);
    const rD1DQty = round2(d1DeliveredQty);

    const rD2T = round2(d2Target);
    const rD2D = round2(d2Delivered);
    const rD2TQty = round2(d2TargetQty);
    const rD2DQty = round2(d2DeliveredQty);

    const rD3T = round2(d3Target);
    const rD3D = round2(d3Delivered);
    const rD3TQty = round2(d3TargetQty);
    const rD3DQty = round2(d3DeliveredQty);

    return {
      selectedCount,
      totalProductsItemsCount,
      total30DayTarget: r30T,
      total30DayDelivered: r30D,
      total30DayTargetQty: r30TQty,
      total30DayDeliveredQty: r30DQty,
      overallPercentage: r30T > 0 ? calcPct(r30D, r30T) : calcPct(r30DQty, r30TQty),
      d1Target: rD1T,
      d1Delivered: rD1D,
      d1TargetQty: rD1TQty,
      d1DeliveredQty: rD1DQty,
      d1Percentage: rD1T > 0 ? calcPct(rD1D, rD1T) : calcPct(rD1DQty, rD1TQty),
      d2Target: rD2T,
      d2Delivered: rD2D,
      d2TargetQty: rD2TQty,
      d2DeliveredQty: rD2DQty,
      d2Percentage: rD2T > 0 ? calcPct(rD2D, rD2T) : calcPct(rD2DQty, rD2TQty),
      d3Target: rD3T,
      d3Delivered: rD3D,
      d3TargetQty: rD3TQty,
      d3DeliveredQty: rD3DQty,
      d3Percentage: rD3T > 0 ? calcPct(rD3D, rD3T) : calcPct(rD3DQty, rD3TQty),
    };
  }, [clientDrafts, liveDeliveredByClientMap]);

  if (!isOpen) return null;

  const handleExportExcel = async () => {
    setIsExportingExcel(true);
    try {
      const selectedRows = clients.filter((c) => clientDrafts[c.id]?.selected);
      const sourceClients = selectedRows.length > 0 ? selectedRows : filteredClients;
      const clientRows = sourceClients.map((c) => {
        const st = getClientRowStats(c.id);
        return {
          clientName: c.name,
          plannedProducts: [...st.d1.products, ...st.d2.products, ...st.d3.products],
          targetAmount: st.totalSum,
          deliveredAmount: st.deliveredTotal,
          remainingAmount: Math.max(0, Math.round((st.totalSum - st.deliveredTotal) * 100) / 100),
          targetQuantity: st.totalQty,
          deliveredQuantity: st.deliveredQtyTotal,
          remainingQuantity: Math.max(
            0,
            Math.round((st.totalQty - st.deliveredQtyTotal) * 100) / 100
          ),
          percentage: st.pctTotal,
          decade1: {
            products: st.d1.products,
            target: st.d1.target,
            delivered: st.d1.delivered,
            targetQuantity: st.d1.targetQty,
            deliveredQuantity: st.d1.deliveredQty,
            percentage: st.d1.pct,
          },
          decade2: {
            products: st.d2.products,
            target: st.d2.target,
            delivered: st.d2.delivered,
            targetQuantity: st.d2.targetQty,
            deliveredQuantity: st.d2.deliveredQty,
            percentage: st.d2.pct,
          },
          decade3: {
            products: st.d3.products,
            target: st.d3.target,
            delivered: st.d3.delivered,
            targetQuantity: st.d3.targetQty,
            deliveredQuantity: st.d3.deliveredQty,
            percentage: st.d3.pct,
          },
        };
      });

      const decadesSummary = [
        {
          label: '1-chi 10 kunlik',
          dateRange: `${decadeDateRanges[0].startStr} — ${decadeDateRanges[0].endStr}`,
          target: clientAggregates.d1Target,
          delivered: clientAggregates.d1Delivered,
          remaining: Math.max(
            0,
            Math.round((clientAggregates.d1Target - clientAggregates.d1Delivered) * 100) / 100
          ),
          targetQuantity: clientAggregates.d1TargetQty,
          deliveredQuantity: clientAggregates.d1DeliveredQty,
          remainingQuantity: Math.max(
            0,
            Math.round((clientAggregates.d1TargetQty - clientAggregates.d1DeliveredQty) * 100) / 100
          ),
          percentage: clientAggregates.d1Percentage,
        },
        {
          label: '2-chi 10 kunlik',
          dateRange: `${decadeDateRanges[1].startStr} — ${decadeDateRanges[1].endStr}`,
          target: clientAggregates.d2Target,
          delivered: clientAggregates.d2Delivered,
          remaining: Math.max(
            0,
            Math.round((clientAggregates.d2Target - clientAggregates.d2Delivered) * 100) / 100
          ),
          targetQuantity: clientAggregates.d2TargetQty,
          deliveredQuantity: clientAggregates.d2DeliveredQty,
          remainingQuantity: Math.max(
            0,
            Math.round((clientAggregates.d2TargetQty - clientAggregates.d2DeliveredQty) * 100) / 100
          ),
          percentage: clientAggregates.d2Percentage,
        },
        {
          label: '3-chi 10 kunlik',
          dateRange: `${decadeDateRanges[2].startStr} — ${decadeDateRanges[2].endStr}`,
          target: clientAggregates.d3Target,
          delivered: clientAggregates.d3Delivered,
          remaining: Math.max(
            0,
            Math.round((clientAggregates.d3Target - clientAggregates.d3Delivered) * 100) / 100
          ),
          targetQuantity: clientAggregates.d3TargetQty,
          deliveredQuantity: clientAggregates.d3DeliveredQty,
          remainingQuantity: Math.max(
            0,
            Math.round((clientAggregates.d3TargetQty - clientAggregates.d3DeliveredQty) * 100) / 100
          ),
          percentage: clientAggregates.d3Percentage,
        },
      ];

      await exportMonthlyProductPlanToExcel({
        startDate,
        endDate,
        totalDays: Math.max(30, selectedDaysCount),
        notes: notes.trim() || undefined,
        overallTarget: clientAggregates.total30DayTarget,
        overallDelivered: clientAggregates.total30DayDelivered,
        overallRemaining: Math.max(
          0,
          Math.round((clientAggregates.total30DayTarget - clientAggregates.total30DayDelivered) * 100) /
            100
        ),
        overallTargetQuantity: clientAggregates.total30DayTargetQty,
        overallDeliveredQuantity: clientAggregates.total30DayDeliveredQty,
        overallRemainingQuantity: Math.max(
          0,
          Math.round(
            (clientAggregates.total30DayTargetQty - clientAggregates.total30DayDeliveredQty) * 100
          ) / 100
        ),
        overallPercentage: clientAggregates.overallPercentage,
        decades: decadesSummary,
        clients: clientRows,
      });
    } finally {
      setIsExportingExcel(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!startDate || !endDate) {
      setError('Boshlanish va tugash sanalarini kiriting!');
      return;
    }

    const sMs = new Date(`${startDate}T00:00:00`).getTime();
    const eMs = new Date(`${endDate}T23:59:59`).getTime();
    const diffDays = Math.round((eMs - sMs) / (24 * 3600 * 1000));

    if (diffDays < 30) {
      setError(
        `30 kunlik mahsulot rejasi uchun muddat eng kamida 30 kun bo'lishi shart! (Hozir tanlangan: ${diffDays} kun)`
      );
      return;
    }

    const builtProductClientPlans: MonthlyProductPlanClientItem[] = [];
    clients.forEach((c) => {
      const draft = clientDrafts[c.id];
      if (!draft || !draft.selected) return;
      const st = getClientRowStats(c.id);
      if (st.totalSum <= 0 && st.totalQty <= 0) return;

      builtProductClientPlans.push({
        clientId: c.id,
        clientName: c.name,
        clientCode: c.region || '',
        clientPhone: c.phone,
        targetAmount: st.totalSum,
        decade1: st.d1.target,
        decade2: st.d2.target,
        decade3: st.d3.target,
        decade1Products: st.d1.products,
        decade2Products: st.d2.products,
        decade3Products: st.d3.products,
        plannedProducts: [...st.d1.products, ...st.d2.products, ...st.d3.products],
      });
    });

    if (
      builtProductClientPlans.length === 0 ||
      (clientAggregates.total30DayTarget <= 0 && clientAggregates.total30DayTargetQty <= 0)
    ) {
      setError(
        "Kamida bitta mijozni tanlab, 1-chi, 2-chi yoki 3-chi 10 kunlik ostida ombordan mahsulot biriktiring! (30 kunlik summa va soni avtomatik hisoblanadi)"
      );
      return;
    }

    if (isEditMode && !editReason.trim()) {
      setError(
        'Mavjud 30 kunlik mahsulot rejasini tahrirlash uchun tahrir izohini (sababini) yozish majburiy!'
      );
      return;
    }

    const autoTargetAmount = clientAggregates.total30DayTarget;
    const validTargets: MonthlyPlanTarget[] = [
      { currency: 'USD', targetAmount: autoTargetAmount },
    ];
    const decadeTargetsPayload: MonthlyPlanDecadeTargets = {
      decade1: clientAggregates.d1Target,
      decade2: clientAggregates.d2Target,
      decade3: clientAggregates.d3Target,
    };

    const saveHandler = onSavePlan || onSave;
    if (saveHandler) {
      saveHandler(
        validTargets,
        decadeTargetsPayload,
        builtProductClientPlans,
        startDate,
        endDate,
        notes.trim() || undefined,
        isEditMode ? editReason.trim() : undefined
      );
    }
    onClose();
  };

  const activeClientObj = activePickerTarget
    ? clients.find((c) => c.id === activePickerTarget.clientId) || null
    : null;
  const activeDecadeProducts =
    activePickerTarget && clientDrafts[activePickerTarget.clientId]
      ? clientDrafts[activePickerTarget.clientId][getDecadeKey(activePickerTarget.decade)]
      : [];

  const renderDecadeCell = (
    client: Client,
    decade: DecadeNumber,
    decData: {
      target: number;
      delivered: number;
      targetQty: number;
      deliveredQty: number;
      pct: number;
      products: PlannedProductDeliveryItem[];
    },
    accentClasses: {
      cellBg: string;
      btnActive: string;
      btnIdle: string;
      sumText: string;
      badgeBg: string;
    }
  ) => {
    const isTargetOpen =
      activePickerTarget?.clientId === client.id && activePickerTarget?.decade === decade;

    return (
      <td className={`py-2.5 px-2.5 align-top border-l border-slate-200/80 ${accentClasses.cellBg}`}>
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={() => openProductPicker(client.id, decade)}
              className={`px-2 py-1 rounded-lg text-[11px] font-extrabold border flex items-center gap-1 transition-colors cursor-pointer ${
                isTargetOpen ? accentClasses.btnActive : accentClasses.btnIdle
              }`}
            >
              <Plus className="w-3.5 h-3.5" />
              Mahsulot tanlash
            </button>
            <div className="text-right leading-tight">
              <div className={`text-[11px] font-black ${accentClasses.sumText}`}>
                {decData.targetQty.toLocaleString('uz-UZ')} dona
              </div>
              <div className="text-[10px] font-bold text-slate-500">
                {decData.target.toLocaleString('uz-UZ')} USD
              </div>
            </div>
          </div>

          {decData.products.length > 0 ? (
            <div className="space-y-1.5">
              {decData.products.map((prod) => (
                <div
                  key={prod.id}
                  className="p-1.5 rounded-lg bg-white border border-slate-200 flex items-start justify-between gap-1 text-[11px] shadow-2xs"
                >
                  <div className="min-w-0">
                    <div className="font-bold text-slate-800 leading-snug break-words">
                      {prod.productName}
                    </div>
                    <div className="text-[10px] text-slate-600 font-semibold mt-0.5">
                      <span className="font-black text-indigo-800">
                        {prod.quantity} {prod.unit}
                      </span>{' '}
                      • {prod.totalPrice.toLocaleString('uz-UZ')} USD
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setConfirmDeleteProduct({
                        clientId: client.id,
                        clientName: client.name,
                        decade,
                        prodId: prod.id,
                        prodName: prod.productName || 'Mahsulot',
                      })
                    }
                    className="p-1 text-rose-500 hover:bg-rose-50 rounded shrink-0 cursor-pointer"
                    title="O'chirish"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <div className="text-[10px] text-slate-400 italic font-medium py-1">
              Mahsulot tanlanmagan (0)
            </div>
          )}

          {(decData.target > 0 || decData.targetQty > 0) && (
            <div className="flex items-center justify-between text-[10px] pt-1 border-t border-slate-200/70 gap-1">
              <span className="font-semibold text-emerald-700">
                Berildi: {decData.deliveredQty.toLocaleString('uz-UZ')} dona /{' '}
                {decData.delivered.toLocaleString('uz-UZ')} $
              </span>
              <span className={`px-1.5 py-0.5 rounded-full font-black shrink-0 ${accentClasses.badgeBg}`}>
                {decData.pct}%
              </span>
            </div>
          )}
        </div>
      </td>
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-1 sm:p-2.5 bg-slate-900/75 backdrop-blur-sm animate-fadeIn">
      <div className="bg-white rounded-2xl shadow-2xl border border-indigo-200 w-[98vw] max-w-[98vw] h-[95vh] max-h-[96vh] overflow-hidden flex flex-col">
        {/* Header */}
        <div
          className={`px-6 py-4 flex items-center justify-between text-white shrink-0 ${
            isEditMode
              ? 'bg-gradient-to-r from-indigo-700 via-violet-700 to-purple-800'
              : 'bg-gradient-to-r from-indigo-600 via-blue-600 to-violet-700'
          }`}
        >
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-white/20 backdrop-blur flex items-center justify-center">
              {isEditMode ? <Edit3 className="w-5 h-5" /> : <Package className="w-5 h-5" />}
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-lg font-extrabold tracking-tight">
                  {isEditMode
                    ? 'Mavjud 1 Oylik (30 Kunlik) Mahsulot Rejasini Tahrirlash'
                    : 'Yangi 1 Oylik (30 Kunlik) Mahsulot Berish Rejasi'}
                </h2>
                {isEditMode && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-300 text-amber-950">
                    <Lock className="w-3 h-3" />
                    Faqat tahrirlash rejimi
                  </span>
                )}
              </div>
              <p className="text-xs text-indigo-100 font-medium">
                {isEditMode
                  ? "Muddat yakunlanmaguncha yangi mahsulot rejasi ochilmaydi — o'zgarishlar izoh bilan xronologiyaga yoziladi"
                  : "1-chi, 2-chi va 3-chi 10 kunlik ustunlarida ombordan mahsulot tanlang — 30 kunlik reja va umumiy ko'rsatkichlar avtomatik shakllanadi"}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleExportExcel}
              disabled={isExportingExcel}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow-xs transition-colors cursor-pointer disabled:opacity-60"
              title="Rejani chiroyli borderli Excel (.xlsx) formatida yuklab olish"
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span className="hidden sm:inline">
                {isExportingExcel ? 'Yuklanmoqda...' : 'Excel (.xlsx)'}
              </span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <form onSubmit={handleSubmit} className="p-4 sm:p-5 space-y-4 overflow-y-auto flex-1">
          {error && (
            <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 flex items-start gap-2.5 text-rose-700 text-xs font-bold">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* Reminder */}
          <div className="p-3 rounded-xl bg-indigo-50/90 border border-indigo-200 flex items-start gap-2.5 text-xs text-indigo-950">
            <Info className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
            <div>
              <span className="font-extrabold">Eslatma:</span> Reja uchun tanlangan mahsulotlar{' '}
              <span className="font-extrabold underline decoration-indigo-400">
                ombordan ketmaydi (zaxiradan kamaymaydi)
              </span>
              . 1-chi, 2-chi va 3-chi 10 kunlik ustunlarida mahsulotlarni tanlang —{' '}
              <span className="font-extrabold">30 kunlik reja</span> va tepadagi jami ko&apos;rsatkichlar
              avtomatik hisoblanadi.
            </div>
          </div>

          {isEditMode && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2.5">
              <Lock className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-extrabold text-amber-950">
                  Faol 30 kunlik mahsulot rejasi mavjud ({existingPlan?.startDate} —{' '}
                  {existingPlan?.endDate})
                </p>
                <p className="mt-0.5 text-amber-800">
                  Muddat tugamaguncha yangi reja tuzilmaydi. Mavjud rejani tahrirlashingiz mumkin va
                  har bir tahrir izohi xronologiyada saqlanadi.
                </p>
              </div>
            </div>
          )}

          {/* Step 1 & Step 2: Date Range + Grey Read-Only Automatic 30-day & 3x 10-day Summary */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
            {/* Step 1: Date Range */}
            <div className="xl:col-span-4 bg-slate-50 p-4 rounded-xl border border-slate-200 space-y-3">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div className="flex items-center gap-2 text-xs font-extrabold text-slate-700 uppercase tracking-wider">
                  <Calendar className="w-4 h-4 text-indigo-600" />
                  1. Reja muddati (kamida 30 kun)
                </div>
                <span
                  className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-extrabold ${
                    selectedDaysCount >= 30
                      ? 'bg-indigo-100 text-indigo-800 border border-indigo-300'
                      : 'bg-rose-100 text-rose-800 border border-rose-300'
                  }`}
                >
                  <Clock className="w-3.5 h-3.5" />
                  {selectedDaysCount} kun {selectedDaysCount >= 30 ? '✓' : '(Min 30)'}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">
                    Boshlanish sanasi *
                  </label>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => handleStartDateChange(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-semibold rounded-lg border border-slate-300 focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none bg-white"
                    required
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">
                    Tugash sanasi *
                  </label>
                  <input
                    type="date"
                    value={endDate}
                    onChange={(e) => {
                      setEndDate(e.target.value);
                      setError('');
                    }}
                    min={(() => {
                      if (!startDate) return undefined;
                      const sMs = new Date(`${startDate}T00:00:00`).getTime();
                      if (!Number.isFinite(sMs)) return undefined;
                      return new Date(sMs + 30 * 24 * 3600 * 1000).toISOString().slice(0, 10);
                    })()}
                    className="w-full px-3 py-2 text-sm font-semibold rounded-lg border border-slate-300 focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none bg-white"
                    required
                  />
                </div>
              </div>
            </div>

            {/* Step 2: Grey Read-Only Automatic 30-day & 3x 10-day Summary */}
            <div className="xl:col-span-8 bg-slate-100/90 p-4 rounded-xl border border-slate-300 flex flex-col justify-between gap-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2 text-xs font-extrabold text-slate-700 uppercase tracking-wider">
                  <Lock className="w-3.5 h-3.5 text-slate-500" />
                  2. Umumiy 30 kunlik va 3 ta 10 kunlik reja (Pastdan avtomatik to&apos;ldiriladi)
                </div>
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-indigo-600 text-white shadow-xs">
                  <Percent className="w-3 h-3" />
                  Umumiy: {clientAggregates.overallPercentage}% ({clientAggregates.selectedCount} mijoz,{' '}
                  {clientAggregates.totalProductsItemsCount} mahsulot)
                </span>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">
                <div className="bg-slate-200/80 rounded-lg p-2.5 border border-slate-300 select-none cursor-not-allowed">
                  <div className="text-[10px] font-extrabold text-slate-600 uppercase">
                    30 kunlik reja (Jami)
                  </div>
                  <div className="text-sm sm:text-base font-black text-slate-900 mt-0.5">
                    {clientAggregates.total30DayTargetQty.toLocaleString('uz-UZ')} dona
                  </div>
                  <div className="text-xs font-bold text-slate-700">
                    {clientAggregates.total30DayTarget.toLocaleString('uz-UZ')} USD
                  </div>
                  <div className="text-[10px] font-bold text-emerald-700 mt-0.5">
                    Berildi: {clientAggregates.total30DayDeliveredQty.toLocaleString('uz-UZ')} dona /{' '}
                    {clientAggregates.total30DayDelivered.toLocaleString('uz-UZ')} $ (
                    {clientAggregates.overallPercentage}%)
                  </div>
                </div>

                <div className="bg-slate-200/70 rounded-lg p-2.5 border border-slate-300 select-none cursor-not-allowed">
                  <div className="text-[10px] font-extrabold text-slate-600 uppercase">
                    1-chi 10 kunlik
                  </div>
                  <div className="text-sm sm:text-base font-black text-slate-900 mt-0.5">
                    {clientAggregates.d1TargetQty.toLocaleString('uz-UZ')} dona
                  </div>
                  <div className="text-xs font-bold text-slate-700">
                    {clientAggregates.d1Target.toLocaleString('uz-UZ')} USD
                  </div>
                  <div className="text-[10px] font-semibold text-slate-500 mt-0.5">
                    {decadeDateRanges[0].startStr} — {decadeDateRanges[0].endStr}
                  </div>
                </div>

                <div className="bg-slate-200/70 rounded-lg p-2.5 border border-slate-300 select-none cursor-not-allowed">
                  <div className="text-[10px] font-extrabold text-slate-600 uppercase">
                    2-chi 10 kunlik
                  </div>
                  <div className="text-sm sm:text-base font-black text-slate-900 mt-0.5">
                    {clientAggregates.d2TargetQty.toLocaleString('uz-UZ')} dona
                  </div>
                  <div className="text-xs font-bold text-slate-700">
                    {clientAggregates.d2Target.toLocaleString('uz-UZ')} USD
                  </div>
                  <div className="text-[10px] font-semibold text-slate-500 mt-0.5">
                    {decadeDateRanges[1].startStr} — {decadeDateRanges[1].endStr}
                  </div>
                </div>

                <div className="bg-slate-200/70 rounded-lg p-2.5 border border-slate-300 select-none cursor-not-allowed">
                  <div className="text-[10px] font-extrabold text-slate-600 uppercase">
                    3-chi 10 kunlik
                  </div>
                  <div className="text-sm sm:text-base font-black text-slate-900 mt-0.5">
                    {clientAggregates.d3TargetQty.toLocaleString('uz-UZ')} dona
                  </div>
                  <div className="text-xs font-bold text-slate-700">
                    {clientAggregates.d3Target.toLocaleString('uz-UZ')} USD
                  </div>
                  <div className="text-[10px] font-semibold text-slate-500 mt-0.5">
                    {decadeDateRanges[2].startStr} — {decadeDateRanges[2].endStr}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Step 3: Multi-client 30-day + 3x 10-day product planning table */}
          <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 space-y-3">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-2 text-xs font-extrabold text-slate-800 uppercase tracking-wider">
                <Users className="w-4 h-4 text-indigo-600" />
                3. Mijozlar ro&apos;yxati va 3 ta 10 kunlik mahsulot rejasi
              </div>
              <div className="flex items-center gap-2 flex-wrap text-xs">
                <span className="px-2.5 py-1 rounded-full bg-indigo-100 text-indigo-800 font-extrabold">
                  Tanlangan mijozlar: {clientAggregates.selectedCount} ta
                </span>
                <span className="px-2.5 py-1 rounded-full border font-extrabold bg-emerald-100 text-emerald-800 border-emerald-300">
                  Jami 30 kunlik reja: {clientAggregates.total30DayTargetQty.toLocaleString('uz-UZ')} dona /{' '}
                  {clientAggregates.total30DayTarget.toLocaleString('uz-UZ')} USD (
                  {clientAggregates.overallPercentage}%)
                </span>
              </div>
            </div>

            {/* Search & Filter */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={clientSearch}
                  onChange={(e) => setClientSearch(e.target.value)}
                  placeholder="Mijoz ismi, kodi, telefoni bo'yicha qidirish..."
                  className="w-full pl-9 pr-3 py-2 text-xs font-semibold rounded-lg border border-slate-300 bg-white focus:ring-2 focus:ring-indigo-500 outline-none"
                />
              </div>
              <button
                type="button"
                onClick={() => setShowOnlySelected((prev) => !prev)}
                className={`px-3 py-2 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                  showOnlySelected
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                }`}
              >
                {showOnlySelected
                  ? `Faqat tanlanganlar (${clientAggregates.selectedCount})`
                  : "Faqat tanlanganlarni ko'rsatish"}
              </button>
            </div>

            {/* Clients Table: Tanlash | Mijozlar ro'yxati | 30 kunlik reja (auto) | 1-chi 10 kunlik | 2-chi 10 kunlik | 3-chi 10 kunlik */}
            <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
              <StickyTableWrapper maxHeightClassName="max-h-[52vh]">
                <table className="w-full text-left border-collapse min-w-[1180px]">
                  <thead className="bg-slate-100 sticky top-0 z-20 border-b border-slate-300 text-[11px] font-extrabold text-slate-700 uppercase">
                    <tr>
                      <th className="py-2.5 px-2.5 w-12 text-center">Tanlash</th>
                      <th className="py-2.5 px-3 w-52">Mijozlar ro&apos;yxati</th>
                      <th className="py-2.5 px-3 w-44 bg-slate-200/80 text-slate-800 border-l border-slate-300">
                        <div>30 kunlik reja</div>
                        <div className="text-[9px] font-bold text-slate-500 normal-case">
                          Avtomatik shakllanadi
                        </div>
                      </th>
                      <th className="py-2.5 px-3 min-w-[235px] bg-indigo-50 text-indigo-900 border-l border-slate-300">
                        <div>1-chi 10 kunlik</div>
                        <div className="text-[9px] font-semibold text-indigo-600 normal-case">
                          {decadeDateRanges[0].startStr} — {decadeDateRanges[0].endStr} • Mahsulot
                          tanlanadi
                        </div>
                      </th>
                      <th className="py-2.5 px-3 min-w-[235px] bg-blue-50 text-blue-900 border-l border-slate-300">
                        <div>2-chi 10 kunlik</div>
                        <div className="text-[9px] font-semibold text-blue-600 normal-case">
                          {decadeDateRanges[1].startStr} — {decadeDateRanges[1].endStr} • Mahsulot
                          tanlanadi
                        </div>
                      </th>
                      <th className="py-2.5 px-3 min-w-[235px] bg-teal-50 text-teal-900 border-l border-slate-300">
                        <div>3-chi 10 kunlik</div>
                        <div className="text-[9px] font-semibold text-teal-600 normal-case">
                          {decadeDateRanges[2].startStr} — {decadeDateRanges[2].endStr} • Mahsulot
                          tanlanadi
                        </div>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 text-xs">
                    {filteredClients.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-10 text-center text-slate-400 font-semibold">
                          Mijozlar topilmadi
                        </td>
                      </tr>
                    ) : (
                      filteredClients.map((client) => {
                        const draft = clientDrafts[client.id] || EMPTY_CLIENT_DRAFT;
                        const st = getClientRowStats(client.id);

                        return (
                          <tr
                            key={client.id}
                            className={`transition-colors align-top ${
                              draft.selected ? 'bg-indigo-50/15' : 'hover:bg-slate-50'
                            }`}
                          >
                            <td className="py-2.5 px-2.5 text-center">
                              <button
                                type="button"
                                onClick={() => toggleSelectClient(client.id)}
                                className="text-indigo-600 hover:text-indigo-700 focus:outline-none mt-1 cursor-pointer"
                              >
                                {draft.selected ? (
                                  <CheckSquare className="w-4 h-4 text-indigo-600" />
                                ) : (
                                  <Square className="w-4 h-4 text-slate-400" />
                                )}
                              </button>
                            </td>

                            <td
                              className="py-2.5 px-3 cursor-pointer"
                              onClick={() => !draft.selected && toggleSelectClient(client.id)}
                            >
                              <div className="font-bold text-slate-800">{client.name}</div>
                              <div className="text-[11px] text-slate-500 flex items-center gap-1.5 flex-wrap mt-0.5">
                                {client.region && <span>Kod: {client.region}</span>}
                                {client.phone && <span>• {client.phone}</span>}
                              </div>
                              <div className="mt-1">
                                {(client.currentDebt || 0) > 0 ? (
                                  <span className="inline-block px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 font-extrabold text-[10px]">
                                    Qarz: {(client.currentDebt || 0).toLocaleString('uz-UZ')}
                                  </span>
                                ) : (client.currentAdvance || 0) > 0 ? (
                                  <span className="inline-block px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 font-extrabold text-[10px]">
                                    Haqdor: {(client.currentAdvance || 0).toLocaleString('uz-UZ')}
                                  </span>
                                ) : (
                                  <span className="text-slate-400 text-[10px] font-semibold">
                                    Balans: 0
                                  </span>
                                )}
                              </div>
                            </td>

                            {/* 30 kunlik reja (grey / auto-calculated: Soni & USD) */}
                            <td className="py-2.5 px-3 bg-slate-100/90 border-l border-slate-200 select-none">
                              <div className="rounded-lg bg-slate-200/75 border border-slate-300 px-2.5 py-2 space-y-1">
                                <div className="flex items-center justify-between gap-1">
                                  <span className="text-[10px] font-bold text-slate-500 uppercase">
                                    Avto-reja
                                  </span>
                                  <Lock className="w-3 h-3 text-slate-400" />
                                </div>
                                <div className="font-black text-slate-900 text-sm">
                                  {st.totalQty.toLocaleString('uz-UZ')} dona
                                </div>
                                <div className="text-[11px] font-bold text-slate-700">
                                  {st.totalSum.toLocaleString('uz-UZ')} USD ({st.totalProductsCount} xil)
                                </div>
                                <div className="flex items-center justify-between pt-1 border-t border-slate-300/70 gap-1">
                                  <span className="text-[10px] font-bold text-emerald-700">
                                    Berildi: {st.deliveredQtyTotal.toLocaleString('uz-UZ')} dona /{' '}
                                    {st.deliveredTotal.toLocaleString('uz-UZ')} $
                                  </span>
                                  <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-indigo-100 text-indigo-900 font-black text-[10px] shrink-0">
                                    {st.pctTotal}%
                                  </span>
                                </div>
                                {(st.totalSum > 0 || st.totalQty > 0) && (
                                  <div className="w-full h-1.5 bg-slate-300 rounded-full overflow-hidden">
                                    <div
                                      className="h-full bg-emerald-500 rounded-full transition-all"
                                      style={{ width: `${Math.min(100, st.pctTotal)}%` }}
                                    />
                                  </div>
                                )}
                              </div>
                            </td>

                            {/* 1-chi 10 kunlik */}
                            {renderDecadeCell(client, 1, st.d1, {
                              cellBg: 'bg-indigo-50/25',
                              btnActive: 'bg-indigo-600 text-white border-indigo-600 shadow-xs',
                              btnIdle:
                                'bg-white text-indigo-700 border-indigo-300 hover:bg-indigo-50',
                              sumText: 'text-indigo-900',
                              badgeBg: 'bg-indigo-100 text-indigo-800',
                            })}

                            {/* 2-chi 10 kunlik */}
                            {renderDecadeCell(client, 2, st.d2, {
                              cellBg: 'bg-blue-50/25',
                              btnActive: 'bg-blue-600 text-white border-blue-600 shadow-xs',
                              btnIdle: 'bg-white text-blue-700 border-blue-300 hover:bg-blue-50',
                              sumText: 'text-blue-900',
                              badgeBg: 'bg-blue-100 text-blue-800',
                            })}

                            {/* 3-chi 10 kunlik */}
                            {renderDecadeCell(client, 3, st.d3, {
                              cellBg: 'bg-teal-50/25',
                              btnActive: 'bg-teal-600 text-white border-teal-600 shadow-xs',
                              btnIdle: 'bg-white text-teal-700 border-teal-300 hover:bg-teal-50',
                              sumText: 'text-teal-900',
                              badgeBg: 'bg-teal-100 text-teal-800',
                            })}
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </StickyTableWrapper>
            </div>
          </div>

          {/* Mandatory Edit Reason when modifying an active plan */}
          {isEditMode && (
            <div className="bg-amber-50/90 p-4 rounded-xl border-2 border-amber-300 space-y-2">
              <label className="flex items-center gap-1.5 text-xs font-extrabold text-amber-950 uppercase tracking-wider">
                <Edit3 className="w-4 h-4 text-amber-700" />
                Tahrirlash sababi / Izohi (Majburiy) *
              </label>
              <textarea
                rows={2}
                value={editReason}
                onChange={(e) => {
                  setEditReason(e.target.value);
                  setError('');
                }}
                placeholder="30 kunlik mahsulot rejasiga nima uchun o'zgartirish kiritilayotganini yozing..."
                className="w-full px-3.5 py-2.5 text-sm font-medium rounded-xl border border-amber-300 focus:ring-2 focus:ring-amber-500 outline-none resize-none bg-white"
                required
              />
            </div>
          )}

          {/* General Note */}
          <div>
            <label className="block text-xs font-extrabold text-slate-700 uppercase tracking-wider mb-1.5">
              Qo&apos;shimcha umumiy eslatma (ixtiyoriy)
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="30 kunlik mahsulot berish rejasi bo'yicha umumiy eslatma..."
              className="w-full px-3.5 py-2 text-sm rounded-xl border border-slate-300 focus:ring-2 focus:ring-indigo-500 outline-none resize-none"
            />
          </div>

          {/* Edit History Log */}
          {existingPlan?.editHistory && existingPlan.editHistory.length > 0 && (
            <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-extrabold text-slate-700 uppercase tracking-wider">
                <History className="w-4 h-4 text-indigo-600" />
                Tahrirlar xronologiyasi ({existingPlan.editHistory.length} marta tahrirlangan)
              </div>
              <div className="max-h-36 overflow-y-auto space-y-2 pr-1">
                {existingPlan.editHistory.map((log) => (
                  <div
                    key={log.id}
                    className="p-2.5 rounded-lg bg-white border border-slate-200 text-xs space-y-1 shadow-2xs"
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="inline-flex items-center gap-1 font-extrabold text-indigo-700">
                        <User className="w-3.5 h-3.5" />@{log.editedBy}
                      </span>
                      <span className="text-[11px] font-semibold text-slate-500">
                        {new Date(log.editedAt).toLocaleString('uz-UZ')}
                      </span>
                    </div>
                    <p className="font-bold text-slate-800">Izoh: &quot;{log.reason}&quot;</p>
                    {log.changesSummary && (
                      <p className="text-[11px] text-slate-500">{log.changesSummary}</p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Actions */}
          <div className="pt-2 flex items-center justify-end gap-3 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 rounded-xl border border-slate-300 text-slate-700 text-sm font-bold hover:bg-slate-50 transition-colors cursor-pointer"
            >
              Bekor qilish
            </button>
            <button
              type="submit"
              className="px-5 py-2.5 rounded-xl text-white text-sm font-bold flex items-center gap-2 shadow-md transition-all bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-700 hover:to-violet-700 cursor-pointer"
            >
              {isEditMode ? (
                <>
                  <CheckCircle2 className="w-4 h-4" />
                  Tahrirni Saqlash
                </>
              ) : (
                <>
                  <Save className="w-4 h-4" />
                  30 Kunlik Mahsulot Rejasini Saqlash
                </>
              )}
            </button>
          </div>
        </form>
      </div>

      {/* Overlay Modal: Warehouse Product Picker for Selected Client & 10-day Decade */}
      {activePickerTarget && activeClientObj && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-60 bg-slate-900/65 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 animate-fadeIn"
        >
          <div className="bg-white rounded-2xl shadow-2xl border border-indigo-200 w-full max-w-3xl overflow-hidden flex flex-col max-h-[90vh]">
            {/* Picker Header */}
            <div className="px-5 py-3.5 bg-gradient-to-r from-indigo-600 to-violet-700 text-white flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-white/20 flex items-center justify-center shrink-0">
                  <Tag className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm sm:text-base font-extrabold truncate">
                    Ombordan mahsulot tanlash: {activeClientObj.name}
                  </h3>
                  <p className="text-[11px] text-indigo-100 font-medium">
                    {getDecadeLabel(activePickerTarget.decade)} (
                    {decadeDateRanges[activePickerTarget.decade - 1].startStr} —{' '}
                    {decadeDateRanges[activePickerTarget.decade - 1].endStr}) • Zaxira kamaymaydi
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActivePickerTarget(null)}
                className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 sm:p-5 space-y-4 overflow-y-auto">
              {/* Quick Decade Switcher Tabs */}
              <div className="grid grid-cols-3 gap-2">
                {([1, 2, 3] as DecadeNumber[]).map((dec) => {
                  const isAct = activePickerTarget.decade === dec;
                  const decProds =
                    clientDrafts[activePickerTarget.clientId]?.[getDecadeKey(dec)] || [];
                  return (
                    <button
                      key={dec}
                      type="button"
                      onClick={() =>
                        setActivePickerTarget({
                          clientId: activePickerTarget.clientId,
                          decade: dec,
                        })
                      }
                      className={`px-3 py-2 rounded-xl border text-xs font-extrabold transition-all cursor-pointer text-center ${
                        isAct
                          ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      <div>{getDecadeLabel(dec)}</div>
                      <div
                        className={`text-[10px] font-semibold ${
                          isAct ? 'text-indigo-100' : 'text-slate-500'
                        }`}
                      >
                        {decProds.length} xil • {sumProducts(decProds).toLocaleString('uz-UZ')}
                      </div>
                    </button>
                  );
                })}
              </div>

              {pickerError && (
                <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-700 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{pickerError}</span>
                </div>
              )}

              {warehouseProducts.length === 0 ? (
                <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs font-bold text-amber-800">
                  Omborda hozircha mahsulotlar mavjud emas. Avval omborga mahsulot kiriting.
                </div>
              ) : (
                <div className="p-4 rounded-xl bg-indigo-50/60 border border-indigo-200 space-y-3">
                  {/* Search inside warehouse */}
                  <div className="relative">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={warehouseSearch}
                      onChange={(e) => {
                        const val = e.target.value;
                        setWarehouseSearch(val);
                        const matches = warehouseProducts.filter(
                          (wp) =>
                            wp.name.toLowerCase().includes(val.trim().toLowerCase()) ||
                            (wp.brand || '').toLowerCase().includes(val.trim().toLowerCase())
                        );
                        if (matches.length > 0 && !matches.some((m) => m.id === selectedWarehouseId)) {
                          handleSelectWarehouseProduct(matches[0].id);
                        }
                      }}
                      placeholder="Ombordagi mahsulot nomi yoki brendi bo'yicha qidirish..."
                      className="w-full pl-9 pr-3 py-2 text-xs font-semibold rounded-lg border border-indigo-200 bg-white focus:ring-2 focus:ring-indigo-500 outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-indigo-950 mb-1">
                      Ombordagi mahsulotni tanlang ({filteredWarehouseProducts.length} ta)
                    </label>
                    <select
                      value={selectedWarehouseId}
                      onChange={(e) => handleSelectWarehouseProduct(e.target.value)}
                      className="w-full px-3 py-2 text-xs font-bold rounded-lg border border-indigo-300 bg-white focus:ring-2 focus:ring-indigo-500 outline-none"
                    >
                      {filteredWarehouseProducts.map((wp) => (
                        <option key={wp.id} value={wp.id}>
                          {wp.brand} - {wp.name} (Ombor narxi:{' '}
                          {(wp.price || wp.minSellingPrice || 0).toLocaleString('uz-UZ')} | Qoldiq:{' '}
                          {wp.totalPieces} {wp.pieceUnitName || 'dona'})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                    <div>
                      <label className="block text-[11px] font-bold text-indigo-950 mb-1">
                        Miqdori ({activeWarehouseProduct?.pieceUnitName || 'dona'}) *
                      </label>
                      <input
                        type="number"
                        min="0.01"
                        step="any"
                        value={pickerQuantity}
                        onChange={(e) => setPickerQuantity(e.target.value)}
                        className="w-full px-3 py-2 text-sm font-extrabold rounded-lg border border-indigo-300 bg-white focus:ring-2 focus:ring-indigo-500 outline-none"
                      />
                    </div>

                    <div className="flex items-center justify-between gap-3 bg-white/80 rounded-xl border border-indigo-200 px-3 py-2">
                      <div>
                        <div className="text-[10px] font-bold text-slate-500 uppercase">
                          Reja qiymati (Avto):
                        </div>
                        <div className="text-sm font-black text-indigo-900">
                          {Number(pickerQuantity) || 0} {activeWarehouseProduct?.pieceUnitName || 'dona'} •{' '}
                          {pickerCalculatedTotal.toLocaleString('uz-UZ')} USD
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={handleAddPlannedProductToClient}
                        className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold flex items-center gap-1.5 shadow-sm transition-colors cursor-pointer shrink-0"
                      >
                        <Plus className="w-4 h-4" />
                        Qo&apos;shish
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Already selected products for this client & decade */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs font-extrabold text-slate-700">
                  <span>
                    {getDecadeLabel(activePickerTarget.decade)} uchun tanlangan mahsulotlar (
                    {activeDecadeProducts.length} xil)
                  </span>
                  <span className="text-indigo-800">
                    Jami: {sumProductsQty(activeDecadeProducts).toLocaleString('uz-UZ')} dona /{' '}
                    {sumProducts(activeDecadeProducts).toLocaleString('uz-UZ')} USD
                  </span>
                </div>
                {activeDecadeProducts.length === 0 ? (
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-500 text-center">
                    Hali ushbu 10 kunlikka mahsulot qo&apos;shilmagan
                  </div>
                ) : (
                  <div className="max-h-48 overflow-y-auto space-y-1.5 pr-1">
                    {activeDecadeProducts.map((prod) => (
                      <div
                        key={prod.id}
                        className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-bold text-slate-800">{prod.productName}</div>
                          <div className="text-[11px] text-slate-600 font-semibold">
                            <strong className="text-indigo-800">
                              {prod.quantity} {prod.unit}
                            </strong>{' '}
                            • {prod.totalPrice.toLocaleString('uz-UZ')} USD
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            handleRemovePlannedProduct(
                              activePickerTarget.clientId,
                              activePickerTarget.decade,
                              prod.id
                            )
                          }
                          className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-lg shrink-0 cursor-pointer"
                          title="O'chirish"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex justify-end pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setActivePickerTarget(null)}
                  className="px-5 py-2 rounded-xl bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold cursor-pointer"
                >
                  Tayyor (Yopish)
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Mahsulotni rejadan o'chirish tasdiqlash modali */}
      {confirmDeleteProduct && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-70 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150"
        >
          <div className="bg-white rounded-3xl max-w-md w-full p-5 sm:p-6 shadow-2xl border border-rose-100 space-y-4">
            <div className="flex items-center gap-3 text-rose-700">
              <div className="w-11 h-11 rounded-2xl bg-rose-50 flex items-center justify-center border border-rose-200 shrink-0">
                <AlertTriangle className="w-5 h-5 text-rose-700" />
              </div>
              <div>
                <h3 className="text-base font-bold font-display text-neutral-900">
                  Rostanmi? Mahsulotni o&apos;chirish
                </h3>
                <p className="text-xs text-neutral-500">
                  Haqiqatan ham ushbu rejadagi mahsulotni o&apos;chirmoqchimisiz?
                </p>
              </div>
            </div>

            <div className="p-3 rounded-2xl bg-rose-50/70 border border-rose-200 text-xs text-rose-950 space-y-1">
              <div className="font-bold text-neutral-900">
                Mijoz: {confirmDeleteProduct.clientName} ({getDecadeLabel(confirmDeleteProduct.decade)})
              </div>
              <div className="text-neutral-700">
                Mahsulot: <strong>{confirmDeleteProduct.prodName}</strong>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setConfirmDeleteProduct(null)}
                className="px-4 py-2 rounded-xl border border-neutral-200 text-xs font-semibold text-neutral-700 hover:bg-neutral-50 min-h-[40px] cursor-pointer"
              >
                Bekor qilish
              </button>
              <button
                type="button"
                onClick={() => {
                  handleRemovePlannedProduct(
                    confirmDeleteProduct.clientId,
                    confirmDeleteProduct.decade,
                    confirmDeleteProduct.prodId
                  );
                  setConfirmDeleteProduct(null);
                }}
                className="px-4 py-2 rounded-xl bg-rose-700 hover:bg-rose-800 text-white text-xs font-bold shadow-xs min-h-[40px] flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Ha, o&apos;chirish</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
