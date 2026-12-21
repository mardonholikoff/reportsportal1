import React, { useState, useEffect, useMemo, useRef } from 'react';
import { guardOfflineMutation } from '../utils/offlineGuard';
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
  Percent,
  Plus,
  Trash2,
  Info,
  AlertTriangle,
  FileSpreadsheet,
  Columns,
} from 'lucide-react';
import { StickyTableWrapper } from './StickyTableWrapper';
import { sanitizeNonNegativeNumber } from '../utils/inputSanitizers';
import { exportMonthlyProductPlanToExcel } from '../utils/exportMonthlyPlanExcel';
import { requestExportVariant } from '../utils/exportVariantPrompt';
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

interface ProductColumnDef {
  colId: string;
  warehouseId: string; // '' when empty/unselected
  fallbackItem?: {
    productName: string;
    brand?: string;
    unit: string;
    unitPrice: number;
  };
}

interface ResolvedColumnProduct {
  warehouseId: string;
  productName: string;
  brand?: string;
  unit: string;
  unitPrice: number;
  stockPieces?: number;
}

const DEFAULT_INITIAL_COLUMNS = 3;

const round2 = (n: number): number => Math.round(n * 100) / 100;

const createEmptyColumn = (seq: number): ProductColumnDef => ({
  colId: `col_${Date.now()}_${seq}_${Math.random().toString(36).slice(2, 6)}`,
  warehouseId: '',
});

const getWarehouseDisplayName = (wp: WarehouseProduct): string =>
  wp.brand ? `${wp.brand} - ${wp.name}` : wp.name;

const getWarehouseUnitPrice = (wp: WarehouseProduct): number => {
  const hasPkg = Boolean(
    wp.packageUnitName && wp.packageUnitName.trim() && (wp.piecesPerPackage || 1) > 1
  );
  const pkgCount = hasPkg ? Math.max(1, wp.piecesPerPackage || 1) : 1;
  const useMin = wp.minSellingPrice !== undefined && wp.minSellingPrice > 0;
  const rawPrice = useMin ? Number(wp.minSellingPrice) : Number(wp.price || 0);
  const unitType = useMin
    ? wp.minSellingPricingUnitType || wp.pricingUnitType
    : wp.pricingUnitType;
  const perPiece = unitType === 'package' && hasPkg ? rawPrice / pkgCount : rawPrice;
  return round2(perPiece);
};

const getWarehouseUnit = (wp: WarehouseProduct): string =>
  wp.pieceUnitName || wp.baseUnit || 'dona';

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

  const warehouseMap = useMemo(() => {
    const map = new Map<string, WarehouseProduct>();
    warehouseProducts.forEach((wp) => map.set(wp.id, wp));
    return map;
  }, [warehouseProducts]);

  const sortedWarehouseProducts = useMemo(() => {
    return [...warehouseProducts].sort((a, b) =>
      getWarehouseDisplayName(a).localeCompare(getWarehouseDisplayName(b), 'uz')
    );
  }, [warehouseProducts]);

  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [editReason, setEditReason] = useState<string>('');
  const [error, setError] = useState<string>('');
  const [isExportingExcel, setIsExportingExcel] = useState<boolean>(false);

  // Dynamic product columns & per-client quantity matrix: clientId -> { colId -> number | '' }
  const [productColumns, setProductColumns] = useState<ProductColumnDef[]>([]);
  const [cellQuantities, setCellQuantities] = useState<
    Record<string, Record<string, number | ''>>
  >({});

  const [clientSearch, setClientSearch] = useState<string>('');
  const [showOnlyPlanned, setShowOnlyPlanned] = useState<boolean>(false);
  const [confirmDeleteColumn, setConfirmDeleteColumn] = useState<{
    colId: string;
    colLabel: string;
    nonZeroCount: number;
    totalQty: number;
  } | null>(null);

  const colSeqRef = useRef<number>(1);
  const initializedOpenSessionRef = useRef<boolean>(false);

  const isEditMode = useMemo(() => {
    if (!existingPlan) return false;
    const endMs = new Date(`${existingPlan.endDate}T23:59:59`).getTime();
    return existingPlan.status === 'active' && endMs >= Date.now();
  }, [existingPlan]);

  // Initialize modal state whenever opened
  useEffect(() => {
    if (!isOpen) {
      initializedOpenSessionRef.current = false;
      return;
    }
    if (initializedOpenSessionRef.current) return;
    initializedOpenSessionRef.current = true;

    const initCols: ProductColumnDef[] = [];
    const initMatrix: Record<string, Record<string, number | ''>> = {};

    if (existingPlan && isEditMode) {
      setStartDate(existingPlan.startDate);
      setEndDate(existingPlan.endDate);
      setNotes(existingPlan.notes || '');
      setEditReason('');

      const prodKeyToColId = new Map<string, string>();
      const getProdKey = (pp: PlannedProductDeliveryItem) => {
        const wId = (pp.warehouseId || '').trim();
        if (wId) return `wh:${wId}`;
        return `name:${String(pp.productName || '').trim().toLowerCase()}`;
      };

      const clientPlans = Array.isArray(existingPlan.productClientPlans)
        ? existingPlan.productClientPlans
        : [];

      clientPlans.forEach((cp) => {
        const hasLegacyDecades =
          (Array.isArray(cp.decade1Products) && cp.decade1Products.length > 0) ||
          (Array.isArray(cp.decade2Products) && cp.decade2Products.length > 0) ||
          (Array.isArray(cp.decade3Products) && cp.decade3Products.length > 0);

        const items: PlannedProductDeliveryItem[] = hasLegacyDecades
          ? [
              ...(cp.decade1Products || []),
              ...(cp.decade2Products || []),
              ...(cp.decade3Products || []),
            ]
          : Array.isArray(cp.plannedProducts)
            ? cp.plannedProducts
            : [];

        items.forEach((pp) => {
          const qty = Math.max(0, Number(pp.quantity) || 0);
          if (qty <= 0) return;

          const pKey = getProdKey(pp);
          let colId = prodKeyToColId.get(pKey);
          if (!colId) {
            // Try matching warehouse product by ID or display name
            let matchedWhId = (pp.warehouseId || '').trim();
            if (matchedWhId && !warehouseMap.has(matchedWhId)) {
              const byName = warehouseProducts.find(
                (wp) =>
                  getWarehouseDisplayName(wp).toLowerCase() ===
                    String(pp.productName || '').trim().toLowerCase() ||
                  wp.name.toLowerCase() === String(pp.productName || '').trim().toLowerCase()
              );
              if (byName) matchedWhId = byName.id;
            } else if (!matchedWhId) {
              const byName = warehouseProducts.find(
                (wp) =>
                  getWarehouseDisplayName(wp).toLowerCase() ===
                    String(pp.productName || '').trim().toLowerCase() ||
                  wp.name.toLowerCase() === String(pp.productName || '').trim().toLowerCase()
              );
              if (byName) matchedWhId = byName.id;
            }

            colId = `col_init_${colSeqRef.current++}`;
            prodKeyToColId.set(pKey, colId);
            initCols.push({
              colId,
              warehouseId: matchedWhId || `__legacy_${colId}`,
              fallbackItem: {
                productName: pp.productName,
                brand: pp.brand,
                unit: pp.unit || 'dona',
                unitPrice: round2(Number(pp.unitPrice || pp.originalUnitPrice || 0)),
              },
            });
          }

          if (!initMatrix[cp.clientId]) initMatrix[cp.clientId] = {};
          const prevQty = Number(initMatrix[cp.clientId][colId]) || 0;
          initMatrix[cp.clientId][colId] = round2(prevQty + qty);
        });
      });
    } else {
      const today = new Date();
      const after30Days = new Date(today.getTime() + 30 * 24 * 3600 * 1000);
      setStartDate(today.toISOString().slice(0, 10));
      setEndDate(after30Days.toISOString().slice(0, 10));
      setNotes('');
      setEditReason('');
    }

    // Ensure at least 3 columns are shown by default
    while (initCols.length < DEFAULT_INITIAL_COLUMNS) {
      initCols.push(createEmptyColumn(colSeqRef.current++));
    }

    setProductColumns(initCols);
    setCellQuantities(initMatrix);
    setClientSearch('');
    setShowOnlyPlanned(false);
    setConfirmDeleteColumn(null);
    setError('');
  }, [isOpen, existingPlan, isEditMode, warehouseProducts, warehouseMap]);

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
    if (!Number.isFinite(s) || !Number.isFinite(e)) return 0;
    return Math.round((e - s) / (24 * 3600 * 1000));
  }, [startDate, endDate]);

  // Resolve each column's product details (warehouse lookup with fallback for legacy items)
  const resolvedColumnProducts = useMemo(() => {
    const map = new Map<string, ResolvedColumnProduct | null>();
    productColumns.forEach((col) => {
      if (!col.warehouseId) {
        map.set(col.colId, null);
        return;
      }
      const wp = warehouseMap.get(col.warehouseId);
      if (wp) {
        map.set(col.colId, {
          warehouseId: wp.id,
          productName: getWarehouseDisplayName(wp),
          brand: wp.brand,
          unit: getWarehouseUnit(wp),
          unitPrice: getWarehouseUnitPrice(wp),
          stockPieces: wp.totalPieces,
        });
      } else if (col.fallbackItem) {
        map.set(col.colId, {
          warehouseId: col.warehouseId.startsWith('__legacy_') ? '' : col.warehouseId,
          productName: col.fallbackItem.productName,
          brand: col.fallbackItem.brand,
          unit: col.fallbackItem.unit || 'dona',
          unitPrice: col.fallbackItem.unitPrice || 0,
        });
      } else {
        map.set(col.colId, null);
      }
    });
    return map;
  }, [productColumns, warehouseMap]);

  // Track which warehouse IDs are already selected in other columns
  const usedWarehouseIds = useMemo(() => {
    const set = new Set<string>();
    productColumns.forEach((col) => {
      if (col.warehouseId) set.add(col.warehouseId);
    });
    return set;
  }, [productColumns]);

  // Live delivered product amounts (USD) and quantities (soni) per client during selected period
  const liveDeliveredByClientMap = useMemo(() => {
    const map = new Map<string, { total: number; totalQty: number }>();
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
      const cur = map.get(clientId) || { total: 0, totalQty: 0 };
      cur.total = round2(cur.total + safeVal);
      cur.totalQty = round2(cur.totalQty + safeQty);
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
  }, [startDate, endDate, clients]);

  // Column operations
  const handleAddColumn = () => {
    setError('');
    setProductColumns((prev) => [...prev, createEmptyColumn(colSeqRef.current++)]);
  };

  const handleSelectColumnProduct = (colId: string, newWarehouseId: string) => {
    setError('');
    setProductColumns((prev) =>
      prev.map((col) =>
        col.colId === colId
          ? {
              ...col,
              warehouseId: newWarehouseId,
              fallbackItem: newWarehouseId ? undefined : undefined,
            }
          : col
      )
    );
  };

  const executeRemoveColumn = (colId: string) => {
    setProductColumns((prev) => {
      if (prev.length <= 1) return prev;
      return prev.filter((c) => c.colId !== colId);
    });
    setCellQuantities((prev) => {
      const next: Record<string, Record<string, number | ''>> = {};
      Object.entries(prev).forEach(([cId, rowMap]) => {
        if (colId in rowMap) {
          const copy = { ...rowMap };
          delete copy[colId];
          next[cId] = copy;
        } else {
          next[cId] = rowMap;
        }
      });
      return next;
    });
  };

  const handleRequestRemoveColumn = (col: ProductColumnDef, colIdx: number) => {
    if (productColumns.length <= 1) return;
    let nonZeroCount = 0;
    let totalQty = 0;
    Object.values(cellQuantities).forEach((rowMap) => {
      const v = Number(rowMap[col.colId]) || 0;
      if (v > 0) {
        nonZeroCount++;
        totalQty = round2(totalQty + v);
      }
    });

    if (nonZeroCount > 0) {
      const resolved = resolvedColumnProducts.get(col.colId);
      setConfirmDeleteColumn({
        colId: col.colId,
        colLabel: resolved?.productName || `${colIdx + 1}-ustun`,
        nonZeroCount,
        totalQty,
      });
    } else {
      executeRemoveColumn(col.colId);
    }
  };

  const handleCellQuantityChange = (clientId: string, colId: string, rawVal: string) => {
    setError('');
    const parsed: number | '' =
      rawVal === ''
        ? ''
        : sanitizeNonNegativeNumber(rawVal, 0, { max: 1_000_000, decimals: 2 });
    setCellQuantities((prev) => ({
      ...prev,
      [clientId]: {
        ...(prev[clientId] || {}),
        [colId]: parsed,
      },
    }));
  };

  // Compute per-client row stats, per-column totals, and overall aggregates
  const { clientStatsMap, columnTotalsMap, aggregates } = useMemo(() => {
    const cStats = new Map<
      string,
      {
        totalQty: number;
        totalUsd: number;
        productsCount: number;
        deliveredQty: number;
        deliveredUsd: number;
        pct: number;
        plannedItems: PlannedProductDeliveryItem[];
      }
    >();

    const colTots = new Map<string, { totalQty: number; totalUsd: number; clientsCount: number }>();
    productColumns.forEach((col) => {
      colTots.set(col.colId, { totalQty: 0, totalUsd: 0, clientsCount: 0 });
    });

    const calcPct = (deliv: number, tar: number) =>
      tar > 0 ? Math.min(100, Math.round((deliv / tar) * 1000) / 10) : 0;

    let plannedClientsCount = 0;
    let total30DayQty = 0;
    let total30DayUsd = 0;
    let total30DayDeliveredQty = 0;
    let total30DayDeliveredUsd = 0;

    clients.forEach((client) => {
      const rowCells = cellQuantities[client.id] || {};
      let rowQty = 0;
      let rowUsd = 0;
      const plannedItems: PlannedProductDeliveryItem[] = [];

      productColumns.forEach((col) => {
        const prod = resolvedColumnProducts.get(col.colId);
        if (!prod) return;
        const qty = Math.max(0, Number(rowCells[col.colId]) || 0);
        if (qty <= 0) return;

        const itemTotal = round2(qty * prod.unitPrice);
        rowQty = round2(rowQty + qty);
        rowUsd = round2(rowUsd + itemTotal);

        plannedItems.push({
          id: `pp_${col.colId}_${client.id}`,
          warehouseId: prod.warehouseId,
          productName: prod.productName,
          brand: prod.brand,
          unit: prod.unit,
          quantity: qty,
          originalUnitPrice: prod.unitPrice,
          discountPercent: 0,
          discountAmount: 0,
          unitPrice: prod.unitPrice,
          totalPrice: itemTotal,
        });

        const ct = colTots.get(col.colId);
        if (ct) {
          ct.totalQty = round2(ct.totalQty + qty);
          ct.totalUsd = round2(ct.totalUsd + itemTotal);
          ct.clientsCount += 1;
        }
      });

      const live = liveDeliveredByClientMap.get(client.id) || { total: 0, totalQty: 0 };
      const pct =
        rowQty > 0 && rowUsd <= 0
          ? calcPct(live.totalQty, rowQty)
          : calcPct(live.total, rowUsd);

      cStats.set(client.id, {
        totalQty: rowQty,
        totalUsd: rowUsd,
        productsCount: plannedItems.length,
        deliveredQty: live.totalQty,
        deliveredUsd: live.total,
        pct,
        plannedItems,
      });

      if (rowQty > 0) {
        plannedClientsCount++;
        total30DayQty = round2(total30DayQty + rowQty);
        total30DayUsd = round2(total30DayUsd + rowUsd);
        total30DayDeliveredQty = round2(total30DayDeliveredQty + live.totalQty);
        total30DayDeliveredUsd = round2(total30DayDeliveredUsd + live.total);
      }
    });

    const selectedProductColumns = productColumns
      .map((col) => {
        const prod = resolvedColumnProducts.get(col.colId);
        const tot = colTots.get(col.colId) || { totalQty: 0, totalUsd: 0, clientsCount: 0 };
        if (!prod) return null;
        return {
          colId: col.colId,
          warehouseId: prod.warehouseId,
          productName: prod.productName,
          unit: prod.unit,
          unitPrice: prod.unitPrice,
          totalQty: tot.totalQty,
          totalUsd: tot.totalUsd,
          clientsCount: tot.clientsCount,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    const overallPercentage =
      total30DayUsd > 0
        ? calcPct(total30DayDeliveredUsd, total30DayUsd)
        : calcPct(total30DayDeliveredQty, total30DayQty);

    return {
      clientStatsMap: cStats,
      columnTotalsMap: colTots,
      aggregates: {
        plannedClientsCount,
        selectedProductsCount: selectedProductColumns.length,
        activeProductsCount: selectedProductColumns.filter((p) => p.totalQty > 0).length,
        selectedProductColumns,
        total30DayQty,
        total30DayUsd,
        total30DayDeliveredQty,
        total30DayDeliveredUsd,
        overallPercentage,
      },
    };
  }, [clients, productColumns, cellQuantities, resolvedColumnProducts, liveDeliveredByClientMap]);

  const filteredClients = useMemo(() => {
    const q = clientSearch.trim().toLowerCase();
    return clients.filter((c) => {
      const st = clientStatsMap.get(c.id);
      if (showOnlyPlanned && (!st || st.totalQty <= 0)) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        (c.clientCode || '').toLowerCase().includes(q) ||
        (c.phone || '').toLowerCase().includes(q) ||
        (c.region || '').toLowerCase().includes(q) ||
        (c.address || '').toLowerCase().includes(q)
      );
    });
  }, [clients, clientSearch, showOnlyPlanned, clientStatsMap]);

  if (!isOpen) return null;

  const handleExportExcel = async () => {
    const variant = await requestExportVariant({ actionLabel: '1 oylik mahsulot rejasi (Excel)' });
    if (!variant) return;
    setIsExportingExcel(true);
    try {
      const plannedClients = clients.filter((c) => (clientStatsMap.get(c.id)?.totalQty || 0) > 0);
      const sourceClients = plannedClients.length > 0 ? plannedClients : filteredClients;

      const exportCols = productColumns
        .map((col) => {
          const prod = resolvedColumnProducts.get(col.colId);
          if (!prod) return null;
          return {
            key: prod.warehouseId
              ? `wh:${prod.warehouseId}`
              : `name:${prod.productName.trim().toLowerCase()}`,
            warehouseId: prod.warehouseId,
            productName: prod.productName,
            unit: prod.unit,
            unitPrice: prod.unitPrice,
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

      const clientRows = sourceClients.map((c) => {
        const st = clientStatsMap.get(c.id) || {
          totalQty: 0,
          totalUsd: 0,
          productsCount: 0,
          deliveredQty: 0,
          deliveredUsd: 0,
          pct: 0,
          plannedItems: [],
        };
        return {
          clientName: c.name,
          plannedProducts: st.plannedItems,
          targetAmount: st.totalUsd,
          deliveredAmount: st.deliveredUsd,
          remainingAmount: Math.max(0, round2(st.totalUsd - st.deliveredUsd)),
          targetQuantity: st.totalQty,
          deliveredQuantity: st.deliveredQty,
          remainingQuantity: Math.max(0, round2(st.totalQty - st.deliveredQty)),
          percentage: st.pct,
        };
      });

      await exportMonthlyProductPlanToExcel({
        startDate,
        endDate,
        totalDays: Math.max(30, selectedDaysCount),
        notes: notes.trim() || undefined,
        overallTarget: aggregates.total30DayUsd,
        overallDelivered: aggregates.total30DayDeliveredUsd,
        overallRemaining: Math.max(
          0,
          round2(aggregates.total30DayUsd - aggregates.total30DayDeliveredUsd)
        ),
        overallTargetQuantity: aggregates.total30DayQty,
        overallDeliveredQuantity: aggregates.total30DayDeliveredQty,
        overallRemainingQuantity: Math.max(
          0,
          round2(aggregates.total30DayQty - aggregates.total30DayDeliveredQty)
        ),
        overallPercentage: aggregates.overallPercentage,
        productColumns: exportCols,
        nameVariant: variant,
        warehouseProducts,
        clients: clientRows,
      });
    } finally {
      setIsExportingExcel(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (guardOfflineMutation('1 oylik mahsulot rejasini saqlash')) return;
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
        `1 oylik mahsulot rejasi uchun muddat eng kamida 30 kun bo'lishi shart! (Hozir tanlangan: ${diffDays} kun)`
      );
      return;
    }

    if (aggregates.selectedProductsCount === 0) {
      setError(
        "Avval jadval ustunlarining tepasidan kamida bitta ombordagi mahsulotni tanlang!"
      );
      return;
    }

    const builtProductClientPlans: MonthlyProductPlanClientItem[] = [];
    clients.forEach((c) => {
      const st = clientStatsMap.get(c.id);
      if (!st || st.totalQty <= 0 || st.plannedItems.length === 0) return;

      builtProductClientPlans.push({
        clientId: c.id,
        clientName: c.name,
        clientCode: c.clientCode || c.region || '',
        clientPhone: c.phone,
        targetAmount: st.totalUsd,
        plannedProducts: st.plannedItems,
      });
    });

    if (builtProductClientPlans.length === 0 || aggregates.total30DayQty <= 0) {
      setError(
        "Kamida bitta mijoz to'g'risida tanlangan mahsulot ustuniga 0 dan katta son (miqdor) kiriting!"
      );
      return;
    }

    if (isEditMode && !editReason.trim()) {
      setError(
        'Mavjud 1 oylik mahsulot rejasini tahrirlash uchun tahrir izohini (sababini) yozish majburiy!'
      );
      return;
    }

    const validTargets: MonthlyPlanTarget[] = [
      { currency: 'USD', targetAmount: aggregates.total30DayUsd },
    ];
    const emptyDecadesPayload: MonthlyPlanDecadeTargets = {
      decade1: 0,
      decade2: 0,
      decade3: 0,
    };

    const saveHandler = onSavePlan || onSave;
    if (saveHandler) {
      saveHandler(
        validTargets,
        emptyDecadesPayload,
        builtProductClientPlans,
        startDate,
        endDate,
        notes.trim() || undefined,
        isEditMode ? editReason.trim() : undefined
      );
    }
    onClose();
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
                    ? 'Mavjud 1 Oylik Mahsulot Rejasini Tahrirlash'
                    : 'Yangi 1 Oylik Mahsulot Berish Rejasi'}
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
                  ? "Ustunlardan mahsulotlarni tanlab, har bir mijoz to'g'risida sonini kiriting — o'zgarishlar izoh bilan saqlanadi"
                  : "Ustun nomini ombordagi mahsulotlardan tanlang va pastda har bir mijoz to'g'risida donalab sonini kiriting"}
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

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-4 sm:p-5 space-y-4 overflow-y-auto flex-1">
          {error && (
            <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 flex items-start gap-2.5 text-rose-700 text-xs font-bold">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* Indicator-only Reminder */}
          <div className="p-3 rounded-xl bg-indigo-50/90 border border-indigo-200 flex items-start gap-2.5 text-xs text-indigo-950">
            <Info className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
            <div>
              <span className="font-extrabold">Eslatma:</span> Bu reja faqat indikator — tanlangan
              mahsulotlar{' '}
              <span className="font-extrabold underline decoration-indigo-400">
                ombordan ketmaydi (zaxiradan kamaymaydi)
              </span>
              . Bo&apos;sh ustunlar tepasidan ombordagi mahsulot nomini tanlang (kerak bo&apos;lsa{' '}
              <span className="font-extrabold">+ Yangi ustun qo&apos;shish</span> bosing) va har bir
              mijoz to&apos;g&apos;risida donalab sonini kiriting.
            </div>
          </div>

          {isEditMode && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2.5">
              <Lock className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-extrabold text-amber-950">
                  Faol 1 oylik mahsulot rejasi mavjud ({existingPlan?.startDate} —{' '}
                  {existingPlan?.endDate})
                </p>
                <p className="mt-0.5 text-amber-800">
                  Muddat tugamaguncha yangi reja tuzilmaydi. Mavjud rejani tahrirlashingiz mumkin va
                  har bir tahrir izohi xronologiyada saqlanadi.
                </p>
              </div>
            </div>
          )}

          {/* Step 1: Date Range + Step 2: Automatic 30-day Overall Summary (NO 10-day decades) */}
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

            {/* Step 2: Grey Read-Only Automatic 30-day Summary */}
            <div className="xl:col-span-8 bg-slate-100/90 p-4 rounded-xl border border-slate-300 flex flex-col justify-between gap-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2 text-xs font-extrabold text-slate-700 uppercase tracking-wider">
                  <Lock className="w-3.5 h-3.5 text-slate-500" />
                  2. Umumiy 1 oylik mahsulot rejasi (Pastdan avtomatik shakllanadi)
                </div>
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-indigo-600 text-white shadow-xs">
                  <Percent className="w-3 h-3" />
                  Bajarilish: {aggregates.overallPercentage}%
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="bg-slate-200/80 rounded-lg p-2.5 border border-slate-300 select-none">
                  <div className="text-[10px] font-extrabold text-slate-600 uppercase">
                    Jami reja (soni)
                  </div>
                  <div className="text-base font-black text-slate-900 mt-0.5 font-mono">
                    {aggregates.total30DayQty.toLocaleString('uz-UZ')} dona
                  </div>
                  <div className="text-[10px] font-bold text-emerald-700 mt-0.5">
                    Berildi: {aggregates.total30DayDeliveredQty.toLocaleString('uz-UZ')} dona
                  </div>
                </div>

                <div className="bg-slate-200/80 rounded-lg p-2.5 border border-slate-300 select-none">
                  <div className="text-[10px] font-extrabold text-slate-600 uppercase">
                    Jami reja (USD)
                  </div>
                  <div className="text-base font-black text-slate-900 mt-0.5 font-mono">
                    {aggregates.total30DayUsd.toLocaleString('uz-UZ')} $
                  </div>
                  <div className="text-[10px] font-bold text-emerald-700 mt-0.5">
                    Berildi: {aggregates.total30DayDeliveredUsd.toLocaleString('uz-UZ')} $
                  </div>
                </div>

                <div className="bg-slate-200/70 rounded-lg p-2.5 border border-slate-300 select-none">
                  <div className="text-[10px] font-extrabold text-slate-600 uppercase">
                    Rejadagi mijozlar
                  </div>
                  <div className="text-base font-black text-indigo-900 mt-0.5 font-mono">
                    {aggregates.plannedClientsCount} ta
                  </div>
                  <div className="text-[10px] font-semibold text-slate-500 mt-0.5">
                    Jami ro&apos;yxat: {clients.length} ta
                  </div>
                </div>

                <div className="bg-slate-200/70 rounded-lg p-2.5 border border-slate-300 select-none">
                  <div className="text-[10px] font-extrabold text-slate-600 uppercase">
                    Tanlangan mahsulotlar
                  </div>
                  <div className="text-base font-black text-indigo-900 mt-0.5 font-mono">
                    {aggregates.selectedProductsCount} xil
                  </div>
                  <div className="text-[10px] font-semibold text-slate-500 mt-0.5">
                    Ustunlar soni: {productColumns.length} ta
                  </div>
                </div>
              </div>

              {aggregates.selectedProductColumns.length > 0 && (
                <div className="flex items-center gap-1.5 flex-wrap pt-1 border-t border-slate-300/70">
                  {aggregates.selectedProductColumns.map((pc) => (
                    <span
                      key={pc.colId}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-indigo-200 text-[11px] font-bold text-slate-800"
                    >
                      <span className="truncate max-w-[180px]" title={pc.productName}>
                        {pc.productName}
                      </span>
                      <span className="font-mono font-black text-indigo-700">
                        {pc.totalQty.toLocaleString('uz-UZ')} {pc.unit}
                      </span>
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Step 3: Dynamic Product-Column Matrix Table */}
          <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 space-y-3">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-2 text-xs font-extrabold text-slate-800 uppercase tracking-wider">
                <Users className="w-4 h-4 text-indigo-600" />
                3. Mijozlar va mahsulot ustunlari bo&apos;yicha reja jadvali
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={handleAddColumn}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold shadow-xs transition-colors cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  Yangi ustun qo&apos;shish
                </button>
              </div>
            </div>

            {warehouseProducts.length === 0 && (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs font-bold text-amber-800 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                <span>
                  Omborda hozircha mahsulotlar mavjud emas. Avval omborga mahsulot kiriting.
                </span>
              </div>
            )}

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
                onClick={() => setShowOnlyPlanned((prev) => !prev)}
                className={`px-3 py-2 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                  showOnlyPlanned
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                }`}
              >
                {showOnlyPlanned
                  ? `Faqat qiymat kiritilganlar (${aggregates.plannedClientsCount})`
                  : `Faqat qiymat kiritilganlarni ko'rsatish (${aggregates.plannedClientsCount})`}
              </button>
            </div>

            {/* Matrix Table: № | Mijozlar ro'yxati | 30 kunlik jami | [Product Col 1] | [Product Col 2] | ... | [+ Ustun] */}
            <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
              <StickyTableWrapper maxHeightClassName="max-h-[52vh]">
                <table className="w-full text-left border-collapse">
                  <thead className="bg-slate-100 sticky top-0 z-20 border-b-2 border-slate-300 text-[11px] font-extrabold text-slate-700">
                    <tr>
                      <th className="py-2.5 px-2.5 w-10 text-center uppercase bg-slate-100">№</th>
                      <th className="py-2.5 px-3 min-w-[210px] w-56 uppercase bg-slate-100 border-l border-slate-200">
                        Mijozlar ro&apos;yxati
                      </th>
                      <th className="py-2.5 px-3 min-w-[155px] w-40 bg-slate-200/90 text-slate-800 border-l border-slate-300">
                        <div className="uppercase">Jami reja</div>
                        <div className="text-[9.5px] font-bold text-slate-500 mt-0.5">
                          Avtomatik hisoblanadi
                        </div>
                      </th>

                      {productColumns.map((col, colIdx) => {
                        const resolved = resolvedColumnProducts.get(col.colId);
                        const colTot = columnTotalsMap.get(col.colId) || {
                          totalQty: 0,
                          totalUsd: 0,
                          clientsCount: 0,
                        };
                        const isLegacyOnly =
                          Boolean(col.warehouseId) && !warehouseMap.has(col.warehouseId) && Boolean(col.fallbackItem);

                        return (
                          <th
                            key={col.colId}
                            className={`py-2 px-2.5 min-w-[215px] w-[220px] align-top border-l border-slate-300 ${
                              resolved ? 'bg-indigo-50/95 text-indigo-950' : 'bg-amber-50/60 text-slate-700'
                            }`}
                          >
                            <div className="space-y-1.5">
                              <div className="flex items-center justify-between gap-1">
                                <span className="inline-flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wide text-slate-500">
                                  <Columns className="w-3 h-3 text-indigo-500" />
                                  {colIdx + 1}-ustun
                                </span>
                                {productColumns.length > 1 && (
                                  <button
                                    type="button"
                                    onClick={() => handleRequestRemoveColumn(col, colIdx)}
                                    className="p-1 rounded hover:bg-rose-100 text-slate-400 hover:text-rose-600 transition-colors cursor-pointer"
                                    title="Ustunni o'chirish"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>

                              <select
                                value={col.warehouseId}
                                onChange={(e) => handleSelectColumnProduct(col.colId, e.target.value)}
                                className={`w-full px-2 py-1.5 rounded-lg border text-[11px] font-bold outline-none focus:ring-2 focus:ring-indigo-500 cursor-pointer ${
                                  resolved
                                    ? 'bg-white border-indigo-300 text-indigo-950'
                                    : 'bg-white border-amber-300 text-slate-600'
                                }`}
                              >
                                <option value="">-- Ombordan mahsulot tanlang --</option>
                                {isLegacyOnly && col.fallbackItem && (
                                  <option value={col.warehouseId}>
                                    {col.fallbackItem.productName} (saqlangan)
                                  </option>
                                )}
                                {sortedWarehouseProducts.map((wp) => {
                                  const alreadyUsedElsewhere =
                                    usedWarehouseIds.has(wp.id) && col.warehouseId !== wp.id;
                                  return (
                                    <option
                                      key={wp.id}
                                      value={wp.id}
                                      disabled={alreadyUsedElsewhere}
                                    >
                                      {getWarehouseDisplayName(wp)} ({getWarehouseUnitPrice(wp)} $ |{' '}
                                      {wp.totalPieces} {getWarehouseUnit(wp)})
                                      {alreadyUsedElsewhere ? ' [tanlangan]' : ''}
                                    </option>
                                  );
                                })}
                              </select>

                              {resolved ? (
                                <div className="flex items-center justify-between gap-1 text-[10px] font-bold pt-0.5">
                                  <span className="text-slate-600">
                                    1 {resolved.unit} ={' '}
                                    <strong className="font-mono text-slate-800">
                                      {resolved.unitPrice} $
                                    </strong>
                                  </span>
                                  <span className="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-900 font-mono font-black">
                                    {colTot.totalQty.toLocaleString('uz-UZ')} {resolved.unit}
                                  </span>
                                </div>
                              ) : (
                                <div className="text-[10px] text-amber-700 font-semibold">
                                  Mahsulot tanlangach pastga son kiritiladi
                                </div>
                              )}
                            </div>
                          </th>
                        );
                      })}

                      {/* Quick "+ Add Column" header cell */}
                      <th className="py-2 px-2 w-24 text-center align-middle bg-slate-100 border-l border-slate-300">
                        <button
                          type="button"
                          onClick={handleAddColumn}
                          className="w-full py-2 px-2 rounded-lg border-2 border-dashed border-indigo-300 bg-white hover:bg-indigo-50 text-indigo-700 text-[11px] font-extrabold flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer"
                          title="Yangi bo'sh mahsulot ustuni qo'shish"
                        >
                          <Plus className="w-4 h-4" />
                          <span>Ustun</span>
                        </button>
                      </th>
                    </tr>
                  </thead>

                  <tbody className="divide-y divide-slate-200 text-xs">
                    {filteredClients.length === 0 ? (
                      <tr>
                        <td
                          colSpan={4 + productColumns.length}
                          className="py-10 text-center text-slate-400 font-semibold"
                        >
                          Mijozlar topilmadi
                        </td>
                      </tr>
                    ) : (
                      filteredClients.map((client, rowIdx) => {
                        const st = clientStatsMap.get(client.id) || {
                          totalQty: 0,
                          totalUsd: 0,
                          productsCount: 0,
                          deliveredQty: 0,
                          deliveredUsd: 0,
                          pct: 0,
                          plannedItems: [],
                        };
                        const hasPlan = st.totalQty > 0;
                        const rowCells = cellQuantities[client.id] || {};

                        return (
                          <tr
                            key={client.id}
                            className={`transition-colors ${
                              hasPlan ? 'bg-indigo-50/20' : 'hover:bg-slate-50/90'
                            }`}
                          >
                            <td className="py-2 px-2 text-center font-mono text-[11px] font-bold text-slate-500">
                              {rowIdx + 1}
                            </td>

                            <td className="py-2 px-3 border-l border-slate-200">
                              <div className="font-bold text-slate-800 leading-snug">
                                {client.name}
                              </div>
                              <div className="text-[10.5px] text-slate-500 flex items-center gap-1.5 flex-wrap mt-0.5">
                                {(client.clientCode || client.region) && (
                                  <span>Kod: {client.clientCode || client.region}</span>
                                )}
                                {client.phone && <span>• {client.phone}</span>}
                              </div>
                            </td>

                            {/* Auto-calculated 30-day client total */}
                            <td className="py-2 px-2.5 bg-slate-100/85 border-l border-slate-200 select-none">
                              <div className="rounded-lg bg-slate-200/70 border border-slate-300/90 px-2 py-1.5 space-y-0.5">
                                <div className="flex items-center justify-between gap-1">
                                  <span className="font-mono font-black text-slate-900 text-xs">
                                    {st.totalQty.toLocaleString('uz-UZ')} dona
                                  </span>
                                  {hasPlan && (
                                    <span className="px-1.5 py-0.2 rounded-full bg-indigo-100 text-indigo-800 font-black text-[10px]">
                                      {st.pct}%
                                    </span>
                                  )}
                                </div>
                                <div className="text-[10.5px] font-mono font-bold text-slate-600">
                                  {st.totalUsd.toLocaleString('uz-UZ')} USD
                                  {st.productsCount > 0 ? ` (${st.productsCount} xil)` : ''}
                                </div>
                              </div>
                            </td>

                            {/* Dynamic Product Quantity Cells */}
                            {productColumns.map((col) => {
                              const resolved = resolvedColumnProducts.get(col.colId);
                              const cellVal = rowCells[col.colId];
                              const numVal = Number(cellVal) || 0;
                              const isPositive = numVal > 0;
                              const cellUsd = resolved ? round2(numVal * resolved.unitPrice) : 0;

                              return (
                                <td
                                  key={col.colId}
                                  className={`py-2 px-2.5 border-l border-slate-200 align-middle ${
                                    !resolved
                                      ? 'bg-slate-50/70'
                                      : isPositive
                                        ? 'bg-indigo-50/50'
                                        : 'bg-white'
                                  }`}
                                >
                                  {resolved ? (
                                    <div className="space-y-1">
                                      <div className="relative">
                                        <input
                                          type="number"
                                          min="0"
                                          step="any"
                                          value={cellVal === undefined ? '' : cellVal}
                                          onChange={(e) =>
                                            handleCellQuantityChange(
                                              client.id,
                                              col.colId,
                                              e.target.value
                                            )
                                          }
                                          placeholder="0"
                                          className={`w-full pl-2.5 pr-12 py-1.5 rounded-lg border text-right font-mono text-xs sm:text-sm outline-none transition-colors focus:ring-2 focus:ring-indigo-500 ${
                                            isPositive
                                              ? 'border-indigo-400 bg-white text-indigo-950 font-black shadow-2xs'
                                              : 'border-slate-300 bg-white text-slate-700 font-semibold'
                                          }`}
                                        />
                                        <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] font-bold text-slate-400 pointer-events-none">
                                          {resolved.unit}
                                        </span>
                                      </div>
                                      {isPositive && (
                                        <div className="text-[10px] font-mono font-bold text-indigo-700 text-right pr-0.5">
                                          = {cellUsd.toLocaleString('uz-UZ')} $
                                        </div>
                                      )}
                                    </div>
                                  ) : (
                                    <div className="py-1.5 px-2 rounded-lg border border-dashed border-slate-200 bg-slate-100/60 text-center text-[10.5px] font-semibold text-slate-400 select-none">
                                      Avval mahsulot tanlang
                                    </div>
                                  )}
                                </td>
                              );
                            })}

                            {/* Spacer cell under "+ Ustun" */}
                            <td className="py-2 px-2 border-l border-slate-200 bg-slate-50/40" />
                          </tr>
                        );
                      })
                    )}
                  </tbody>

                  {/* Sticky/Bottom Grand Total Footer Row */}
                  <tfoot className="bg-indigo-50 border-t-2 border-indigo-200 text-xs font-extrabold">
                    <tr>
                      <td colSpan={2} className="py-2.5 px-3 text-indigo-950">
                        JAMI ({aggregates.plannedClientsCount} ta rejadagi mijoz)
                      </td>
                      <td className="py-2.5 px-2.5 border-l border-indigo-200 text-indigo-950 font-mono">
                        <div>{aggregates.total30DayQty.toLocaleString('uz-UZ')} dona</div>
                        <div className="text-[10.5px] text-indigo-700">
                          {aggregates.total30DayUsd.toLocaleString('uz-UZ')} USD
                        </div>
                      </td>
                      {productColumns.map((col) => {
                        const resolved = resolvedColumnProducts.get(col.colId);
                        const colTot = columnTotalsMap.get(col.colId) || {
                          totalQty: 0,
                          totalUsd: 0,
                          clientsCount: 0,
                        };
                        return (
                          <td
                            key={col.colId}
                            className="py-2.5 px-2.5 border-l border-indigo-200 text-right font-mono"
                          >
                            {resolved ? (
                              <>
                                <div className="text-indigo-950">
                                  {colTot.totalQty.toLocaleString('uz-UZ')} {resolved.unit}
                                </div>
                                <div className="text-[10.5px] text-indigo-700">
                                  {colTot.totalUsd.toLocaleString('uz-UZ')} $ ({colTot.clientsCount} ta)
                                </div>
                              </>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                        );
                      })}
                      <td className="py-2.5 px-2 border-l border-indigo-200" />
                    </tr>
                  </tfoot>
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
                placeholder="1 oylik mahsulot rejasiga nima uchun o'zgartirish kiritilayotganini yozing..."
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
              placeholder="1 oylik mahsulot berish rejasi bo'yicha umumiy eslatma..."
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
                  1 Oylik Mahsulot Rejasini Saqlash
                </>
              )}
            </button>
          </div>
        </form>
      </div>

      {/* In-app Confirmation Modal for Deleting a Non-Empty Product Column */}
      {confirmDeleteColumn && (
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
                  Ustunni o&apos;chirishni tasdiqlang
                </h3>
                <p className="text-xs text-neutral-500">
                  Ushbu ustunda kiritilgan reja miqdorlari bor
                </p>
              </div>
            </div>

            <div className="p-3 rounded-2xl bg-rose-50/70 border border-rose-200 text-xs text-rose-950 space-y-1">
              <div className="font-bold text-neutral-900">
                Mahsulot: {confirmDeleteColumn.colLabel}
              </div>
              <div className="text-neutral-700">
                {confirmDeleteColumn.nonZeroCount} ta mijozda jami{' '}
                <strong>{confirmDeleteColumn.totalQty.toLocaleString('uz-UZ')}</strong> birlik
                kiritilgan. Ustun o&apos;chirilsa bu qiymatlar ham olib tashlanadi.
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setConfirmDeleteColumn(null)}
                className="px-4 py-2 rounded-xl border border-neutral-200 text-xs font-semibold text-neutral-700 hover:bg-neutral-50 min-h-[40px] cursor-pointer"
              >
                Bekor qilish
              </button>
              <button
                type="button"
                onClick={() => {
                  executeRemoveColumn(confirmDeleteColumn.colId);
                  setConfirmDeleteColumn(null);
                }}
                className="px-4 py-2 rounded-xl bg-rose-700 hover:bg-rose-800 text-white text-xs font-bold shadow-xs min-h-[40px] flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Ha, ustunni o&apos;chirish</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
