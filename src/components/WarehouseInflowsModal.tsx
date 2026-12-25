import React, { useState, useMemo, useDeferredValue, useRef } from 'react';
import {
  X,
  PackageCheck,
  PackagePlus,
  RotateCcw,
  Search,
  Calendar,
  Warehouse,
  CheckCircle2,
  AlertTriangle,
  Layers,
  User,
  Filter,
  FileSpreadsheet,
  ShoppingBag,
  Trash2,
  Edit3,
  Save,
  Truck,
  ChevronDown,
  Check,
} from 'lucide-react';
import {
  WarehouseProduct,
  DailyPlanItem,
  Client,
  ProductItem,
  WarehouseZakupIntake,
} from '../types';
import { getPlanDateKey, getClosedDateKey } from '../services/storage';
import { formatDateDMY, formatMoney, formatNumber } from '../utils/format';
import {
  buildWarehouseChronologyMap,
  convertQuantityToPieces,
  formatPiecesForWarehouseProduct,
  isMatchingWarehouseProduct,
  ProductChronologyResult,
} from '../utils/warehouseChronology';
import { matchesMultiWordSearch } from '../utils/searchMatch';
import { sanitizeDecimalInputStr, sanitizeTextSafe } from '../utils/inputSanitizers';
import { exportWarehouseInflowsToExcel } from '../utils/exportWarehouseInflowsExcel';
import { StickyTableWrapper } from './StickyTableWrapper';
import { ProductDeliveryHistoryModal } from './ProductDeliveryHistoryModal';
import { requestExportVariant } from '../utils/exportVariantPrompt';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { OFFLINE_READ_ONLY_MESSAGE, guardOfflineMutation } from '../utils/offlineGuard';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  products: WarehouseProduct[];
  dailyPlans: DailyPlanItem[];
  clients: Client[];
  zakupIntakes?: WarehouseZakupIntake[];
  onUpdateZakupIntake?: (
    id: string,
    params: {
      quantity: number;
      unitType: 'package' | 'piece';
      purchasePrice: number;
      intakeDate: string;
      supplierName?: string;
      note?: string;
    }
  ) => void;
  onDeleteZakupIntake?: (id: string) => void;
  onOpenWarehouseInventory?: () => void;
  onOpenIntakeModal?: () => void;
}

type InflowCategory =
  | 'initial'
  | 'restock'
  | 'return_in_warehouse'
  | 'return_not_in_warehouse';

type ActiveTab = 'all' | 'initial' | 'restock' | 'returns' | 'zakup';
type ReturnSplitFilter = 'both' | 'in_warehouse' | 'not_in_warehouse';

interface InflowRecord {
  id: string;
  category: InflowCategory;
  dateStr: string;
  timestamp: string;
  productName: string;
  brand: string;
  mark: string;
  pieces: number;
  quantityDisplay: string;
  secondaryDisplay?: string;
  beforePieces?: number;
  afterPieces?: number;
  clientName?: string;
  author: string;
  unitPrice?: number;
  totalValue?: number;
  note?: string;
  returnSource?: 'given' | 'unlisted';
  warehouseProductId?: string;
  supplierName?: string;
  matchedWarehouseProduct?: WarehouseProduct;
}

const isAutoReturnedEntry = (w: WarehouseProduct): boolean => {
  const b = (w.brand || '').toLowerCase().trim();
  const m = (w.mark1 || '').toLowerCase().trim();
  return b === 'mijozdan qaytgan' || m === 'qaytarilgan';
};

const formatYmdLocal = (d: Date): string => {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

export const WarehouseInflowsModal: React.FC<Props> = ({
  isOpen,
  onClose,
  products,
  dailyPlans,
  clients,
  zakupIntakes = [],
  onUpdateZakupIntake,
  onDeleteZakupIntake,
  onOpenWarehouseInventory,
  onOpenIntakeModal,
}) => {
  const isOnline = useOnlineStatus();
  const [activeTab, setActiveTab] = useState<ActiveTab>('all');
  const [returnSplitFilter, setReturnSplitFilter] = useState<ReturnSplitFilter>('both');
  const [searchQuery, setSearchQuery] = useState('');
  const deferredSearch = useDeferredValue(searchQuery);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [selectedSupplier, setSelectedSupplier] = useState<string>('all');
  const [selectedGroup, setSelectedGroup] = useState<string>('all');
  const [selectedProductKey, setSelectedProductKey] = useState<string>('all');
  const [allTabPageSize, setAllTabPageSize] = useState<number | 'all'>(100);
  const [selectedProductForHistory, setSelectedProductForHistory] =
    useState<WarehouseProduct | null>(null);
  const [isExportingExcel, setIsExportingExcel] = useState(false);
  const [confirmDeleteZakupId, setConfirmDeleteZakupId] = useState<string | null>(null);

  // Zakup tahrirlash modali holatlari
  const [editingZakup, setEditingZakup] = useState<WarehouseZakupIntake | null>(null);
  const [editZakupUnitType, setEditZakupUnitType] = useState<'package' | 'piece'>('piece');
  const [editZakupQtyStr, setEditZakupQtyStr] = useState('');
  const [editZakupPriceStr, setEditZakupPriceStr] = useState('');
  const [editZakupSupplier, setEditZakupSupplier] = useState('');
  const [showEditZakupSupplierList, setShowEditZakupSupplierList] = useState(false);
  const [editZakupDate, setEditZakupDate] = useState('');
  const [editZakupNote, setEditZakupNote] = useState('');
  const [editZakupError, setEditZakupError] = useState('');
  const outerBackdropMouseDownRef = useRef(false);
  const editZakupBackdropMouseDownRef = useRef(false);

  const todayYmd = useMemo(() => formatYmdLocal(new Date()), []);
  const yesterdayYmd = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    return formatYmdLocal(d);
  }, []);
  const last7DaysYmd = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() - 6);
    return formatYmdLocal(d);
  }, []);
  const firstDayOfMonthYmd = useMemo(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
  }, []);

  // Build chronology map once when modal is open
  const chronologyMap = useMemo<Map<string, ProductChronologyResult>>(() => {
    if (!isOpen) return new Map();
    return buildWarehouseChronologyMap(products, dailyPlans, clients);
  }, [isOpen, products, dailyPlans, clients]);

  // Extract all 4 inflow datasets
  const {
    initialItems,
    restockItems,
    returnsInWarehouse,
    returnsNotInWarehouse,
  } = useMemo(() => {
    if (!isOpen) {
      return {
        initialItems: [] as InflowRecord[],
        restockItems: [] as InflowRecord[],
        returnsInWarehouse: [] as InflowRecord[],
        returnsNotInWarehouse: [] as InflowRecord[],
      };
    }

    const nowYmd = formatYmdLocal(new Date());
    const realProducts = products.filter((p) => !isAutoReturnedEntry(p));
    const autoReturnedProducts = products.filter((p) => isAutoReturnedEntry(p));
    const realWhById = new Map<string, WarehouseProduct>();
    realProducts.forEach((p) => realWhById.set(p.id, p));

    const clientsById = new Map<string, Client>();
    clients.forEach((c) => {
      if (c && c.id) clientsById.set(c.id, c);
    });

    // Map zakup intakes by restockLogId and warehouseProductId so supplier filtering works in Omborga kirimlar too
    const zakupByRestockLogId = new Map<string, WarehouseZakupIntake>();
    const zakupsByProductId = new Map<string, WarehouseZakupIntake[]>();
    for (const z of zakupIntakes || []) {
      if (!z) continue;
      if (z.restockLogId) {
        zakupByRestockLogId.set(z.restockLogId, z);
      }
      if (z.warehouseProductId) {
        const list = zakupsByProductId.get(z.warehouseProductId) || [];
        list.push(z);
        zakupsByProductId.set(z.warehouseProductId, list);
      }
    }

    // 1. Initial stock entered into warehouse (Birinchi kiritilgan mahsulotlar soni)
    const initialList: InflowRecord[] = [];
    // 2. Subsequent restocks (Keyingi kirimlar)
    const restockList: InflowRecord[] = [];

    for (const p of realProducts) {
      const chron = chronologyMap.get(p.id);
      const initPieces = chron
        ? chron.initialPieces
        : Math.max(0, Number(p.initialTotalPieces ?? p.totalPieces) || 0);
      const initDate =
        chron?.initialDate ||
        p.initialIntakeDate ||
        p.intakeDate ||
        (p.createdAt ? p.createdAt.slice(0, 10) : nowYmd);
      const initFmt = formatPiecesForWarehouseProduct(p, initPieces);
      const costPerPiece =
        p.pricingUnitType === 'package' && (p.piecesPerPackage || 1) > 1
          ? (p.price || 0) / (p.piecesPerPackage || 1)
          : p.price || 0;

      initialList.push({
        id: `init_${p.id}`,
        category: 'initial',
        dateStr: initDate,
        timestamp: p.createdAt || `${initDate}T08:00:00.000Z`,
        productName: p.name,
        brand: p.brand || 'Umumiy',
        mark: p.mark1 || '',
        pieces: initPieces,
        quantityDisplay: initFmt.primary,
        secondaryDisplay: initFmt.secondary,
        author: p.createdBy || 'adminc',
        unitPrice: Math.round(costPerPiece * 100) / 100,
        totalValue: Math.round(initPieces * costPerPiece * 100) / 100,
        note: p.notes || "Omborga dastlabki kiritilgan qoldiq",
        warehouseProductId: p.id,
        matchedWarehouseProduct: p,
      });

      const history = Array.isArray(p.stockHistory) ? p.stockHistory : [];
      for (const h of history) {
        if (!h || h.changeType !== 'restock_intake') continue;
        const delta = Math.round((Number(h.deltaPieces) || 0) * 100) / 100;
        if (delta <= 0) continue;
        const rDate = h.dateStr || (h.timestamp ? h.timestamp.slice(0, 10) : nowYmd);
        const unitDisp =
          h.quantityInUnit !== undefined && h.unit
            ? `${formatNumber(h.quantityInUnit)} ${h.unit}`
            : formatPiecesForWarehouseProduct(p, delta).primary;
        let linkedZakup = h.id ? zakupByRestockLogId.get(h.id) : undefined;
        if (!linkedZakup) {
          const candidates = zakupsByProductId.get(p.id) || [];
          linkedZakup = candidates.find(
            (z) =>
              (z.intakeDate || '') === rDate &&
              Math.abs((Number(z.totalPieces) || 0) - delta) < 0.01
          );
        }
        const supplierName = linkedZakup?.supplierName?.trim() || undefined;
        restockList.push({
          id: h.id || `restock_${p.id}_${rDate}_${delta}`,
          category: 'restock',
          dateStr: rDate,
          timestamp: h.timestamp || `${rDate}T12:00:00.000Z`,
          productName: p.name,
          brand: p.brand || 'Umumiy',
          mark: p.mark1 || '',
          pieces: delta,
          quantityDisplay: `+${unitDisp}`,
          secondaryDisplay: `+${formatNumber(delta)} ${p.pieceUnitName || 'dona'}`,
          beforePieces: h.previousPieces,
          afterPieces: h.newPieces,
          author: h.author || 'adminc',
          unitPrice: Math.round(costPerPiece * 100) / 100,
          totalValue: Math.round(delta * costPerPiece * 100) / 100,
          note: h.note || 'Omborga yangi keldi (kirim)',
          warehouseProductId: p.id,
          supplierName,
          matchedWarehouseProduct: p,
        });
      }
    }

    // 3. Product returns — split into:
    //    (a) Omborda bor mahsulotlar qaytishi
    //    (b) Omborda yo'q mahsulotlar qaytishi
    const inWhReturns: InflowRecord[] = [];
    const notInWhReturns: InflowRecord[] = [];
    const matchedAutoReturnNames = new Set<string>();

    for (const dp of dailyPlans) {
      if (!dp) continue;
      const clientObj = clientsById.get(dp.clientId);
      const clientName = dp.clientName || clientObj?.name || 'Mijoz';
      const seenReturnKeys = new Set<string>();

      const processReturnList = (
        list:
          | Array<{
              productId: string;
              name: string;
              unit: string;
              quantity: number;
              unitPrice?: number;
              warehouseId?: string;
              returnedAt?: string;
              author?: string;
            }>
          | undefined,
        sourcePrefix: string,
        fallbackAuthor: string,
        fallbackTs?: string,
        fallbackNote?: string
      ) => {
        if (!Array.isArray(list) || list.length === 0) return;
        list.forEach((ret, rIdx) => {
          const qty = Number(ret.quantity) || 0;
          if (qty <= 0) return;
          const dedupKey = `${ret.productId || rIdx}_${(ret.name || '').toLowerCase().trim()}_${qty}`;
          if (seenReturnKeys.has(dedupKey)) return;
          seenReturnKeys.add(dedupKey);

          const retAsProd: ProductItem = {
            id: ret.productId || '',
            name: ret.name || 'Mahsulot',
            unit: ret.unit || 'dona',
            quantity: qty,
            unitPrice: ret.unitPrice || 0,
            totalPrice: 0,
            warehouseId: ret.warehouseId,
          };

          // Check whether returned product exists in real warehouse inventory
          let matchedWh: WarehouseProduct | undefined =
            ret.warehouseId ? realWhById.get(ret.warehouseId) : undefined;
          if (!matchedWh) {
            matchedWh = realProducts.find((w) =>
              isMatchingWarehouseProduct(w, retAsProd, realProducts)
            );
          }

          const rawTs =
            ret.returnedAt ||
            fallbackTs ||
            dp.completedAt ||
            dp.closedAt ||
            dp.createdAt ||
            `${nowYmd}T12:00:00.000Z`;
          const planDate = getClosedDateKey(dp) || getPlanDateKey(dp);
          const dateStr =
            (ret.returnedAt && ret.returnedAt.length >= 10
              ? ret.returnedAt.slice(0, 10)
              : '') ||
            planDate ||
            rawTs.slice(0, 10) ||
            nowYmd;

          const author = ret.author || fallbackAuthor || 'agentp1';
          const unitPrice = Number(ret.unitPrice) || (matchedWh?.minSellingPrice ?? matchedWh?.price ?? 0);
          const isUnlistedReturn = String(ret.productId || '').startsWith('ext_ret_');

          if (matchedWh) {
            const pieces = convertQuantityToPieces(matchedWh, qty, ret.unit);
            const totalVal = Math.round(qty * unitPrice * 100) / 100;
            inWhReturns.push({
              id: `ret_in_${sourcePrefix}_${dp.id}_${rIdx}`,
              category: 'return_in_warehouse',
              dateStr,
              timestamp: rawTs,
              productName: matchedWh.name,
              brand: matchedWh.brand || 'Umumiy',
              mark: matchedWh.mark1 || '',
              pieces,
              quantityDisplay: `+${formatNumber(qty)} ${ret.unit || matchedWh.pieceUnitName || 'dona'}`,
              secondaryDisplay:
                pieces !== qty
                  ? `+${formatNumber(pieces)} ${matchedWh.pieceUnitName || 'dona'}`
                  : undefined,
              clientName,
              author,
              unitPrice,
              totalValue: totalVal,
              note: fallbackNote || (ret.name !== matchedWh.name ? `Qaytish nomi: ${ret.name}` : undefined),
              returnSource: isUnlistedReturn ? 'unlisted' : 'given',
              warehouseProductId: matchedWh.id,
              matchedWarehouseProduct: matchedWh,
            });
          } else {
            const pieces = Math.round(qty * 100) / 100;
            const totalVal = Math.round(qty * unitPrice * 100) / 100;
            matchedAutoReturnNames.add((ret.name || '').toLowerCase().trim());
            notInWhReturns.push({
              id: `ret_out_${sourcePrefix}_${dp.id}_${rIdx}`,
              category: 'return_not_in_warehouse',
              dateStr,
              timestamp: rawTs,
              productName: ret.name || 'Nomsiz mahsulot',
              brand: "Omborda yo'q",
              mark: '',
              pieces,
              quantityDisplay: `+${formatNumber(qty)} ${ret.unit || 'dona'}`,
              clientName,
              author,
              unitPrice,
              totalValue: totalVal,
              note: fallbackNote || "Omborda mavjud bo'lmagan mahsulot qaytishi",
              returnSource: isUnlistedReturn ? 'unlisted' : 'given',
            });
          }
        });
      };

      if (Array.isArray(dp.actionsHistory) && dp.actionsHistory.length > 0) {
        dp.actionsHistory.forEach((act, actIdx) => {
          if (!act) return;
          processReturnList(
            act.productsReturned,
            `act_${actIdx}`,
            act.author || dp.lastExecutedBy || dp.agentUsername || 'agentp1',
            act.timestamp,
            act.reportNote || dp.reportNote
          );
        });
      }

      processReturnList(
        dp.productsReturned,
        'plan',
        dp.lastExecutedBy || dp.agentUsername || 'agentp1',
        dp.completedAt || dp.closedAt || dp.createdAt,
        dp.reportNote
      );
    }

    // Also include any standalone auto-created "Mijozdan qaytgan" warehouse entries
    // not already represented in plan returns
    for (const aw of autoReturnedProducts) {
      const normName = (aw.name || '').toLowerCase().trim();
      if (matchedAutoReturnNames.has(normName)) continue;
      const pieces = Math.max(0, Number(aw.totalPieces) || Number(aw.intakeQuantity) || 0);
      const dateStr =
        aw.intakeDate || (aw.createdAt ? aw.createdAt.slice(0, 10) : nowYmd);
      notInWhReturns.push({
        id: `ret_out_wh_${aw.id}`,
        category: 'return_not_in_warehouse',
        dateStr,
        timestamp: aw.createdAt || `${dateStr}T12:00:00.000Z`,
        productName: aw.name,
        brand: aw.brand || 'Mijozdan qaytgan',
        mark: aw.mark1 || '',
        pieces,
        quantityDisplay: `+${formatNumber(pieces)} ${aw.pieceUnitName || 'dona'}`,
        author: aw.createdBy || 'agentp1',
        unitPrice: aw.price || 0,
        totalValue: Math.round(pieces * (aw.price || 0) * 100) / 100,
        note: aw.notes || "Omborda bo'lmagan holda mijozdan qaytgan mahsulot",
      });
    }

    // Sort each category newest first
    const byNewest = (a: InflowRecord, b: InflowRecord) => {
      if (b.dateStr !== a.dateStr) return b.dateStr.localeCompare(a.dateStr);
      return new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime();
    };
    initialList.sort((a, b) => {
      if (b.dateStr !== a.dateStr) return b.dateStr.localeCompare(a.dateStr);
      return a.productName.localeCompare(b.productName);
    });
    restockList.sort(byNewest);
    inWhReturns.sort(byNewest);
    notInWhReturns.sort(byNewest);

    return {
      initialItems: initialList,
      restockItems: restockList,
      returnsInWarehouse: inWhReturns,
      returnsNotInWarehouse: notInWhReturns,
    };
  }, [isOpen, products, dailyPlans, clients, chronologyMap, zakupIntakes]);

  const uniqueProductGroups = useMemo(() => {
    const set = new Set<string>();
    (products || []).forEach((p) => {
      const g = (p.productGroup || '').trim();
      if (g) set.add(g);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'uz'));
  }, [products]);

  const productGroupById = useMemo(() => {
    const m = new Map<string, string>();
    (products || []).forEach((p) => {
      m.set(p.id, (p.productGroup || '').trim());
    });
    return m;
  }, [products]);

  // Unified filter predicate (date range + product + group + supplier + search)
  const applyFilters = (items: InflowRecord[]): InflowRecord[] => {
    return items.filter((item) => {
      if (startDate && item.dateStr < startDate) return false;
      if (endDate && item.dateStr > endDate) return false;
      if (selectedGroup !== 'all') {
        const whId = item.warehouseProductId || item.matchedWarehouseProduct?.id;
        const g = (
          item.matchedWarehouseProduct?.productGroup ||
          (whId ? productGroupById.get(whId) : '') ||
          ''
        ).trim();
        if (selectedGroup === '__empty__') {
          if (g) return false;
        } else if (g !== selectedGroup) {
          return false;
        }
      }
      if (selectedProductKey !== 'all') {
        if (selectedProductKey.startsWith('id:')) {
          const targetId = selectedProductKey.slice(3);
          const itemWhId = item.warehouseProductId || item.matchedWarehouseProduct?.id;
          if (itemWhId !== targetId) return false;
        } else if (selectedProductKey.startsWith('name:')) {
          const targetName = selectedProductKey.slice(5);
          if ((item.productName || '').toLowerCase().trim() !== targetName) return false;
        }
      }
      if (selectedSupplier !== 'all') {
        const sup = (item.supplierName || '').trim();
        if (selectedSupplier === '__none__') {
          if (sup) return false;
        } else if (sup.toLowerCase() !== selectedSupplier.toLowerCase()) {
          return false;
        }
      }
      if (deferredSearch.trim()) {
        const wh = item.matchedWarehouseProduct;
        const hay = [
          item.brand,
          item.productName,
          item.mark,
          wh?.mark2 || '',
          ...(wh?.extraMarks || []),
          wh?.secondaryName || '',
          item.clientName || '',
          item.supplierName || '',
          item.author || '',
          item.note || '',
        ].join(' ');
        if (!matchesMultiWordSearch(hay, deferredSearch)) return false;
      }
      return true;
    });
  };

  const filteredInitial = useMemo(
    () => applyFilters(initialItems),
    [initialItems, startDate, endDate, selectedGroup, selectedProductKey, selectedSupplier, deferredSearch, productGroupById]
  );
  const filteredRestocks = useMemo(
    () => applyFilters(restockItems),
    [restockItems, startDate, endDate, selectedGroup, selectedProductKey, selectedSupplier, deferredSearch, productGroupById]
  );
  const filteredReturnsInWh = useMemo(
    () => applyFilters(returnsInWarehouse),
    [returnsInWarehouse, startDate, endDate, selectedGroup, selectedProductKey, selectedSupplier, deferredSearch, productGroupById]
  );
  const filteredReturnsNotInWh = useMemo(
    () => applyFilters(returnsNotInWarehouse),
    [returnsNotInWarehouse, startDate, endDate, selectedGroup, selectedProductKey, selectedSupplier, deferredSearch, productGroupById]
  );

  const filteredAll = useMemo(() => {
    const combined = [
      ...filteredRestocks,
      ...filteredReturnsInWh,
      ...filteredReturnsNotInWh,
      ...filteredInitial,
    ];
    combined.sort((a, b) => {
      if (b.dateStr !== a.dateStr) return b.dateStr.localeCompare(a.dateStr);
      return new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime();
    });
    return combined;
  }, [filteredInitial, filteredRestocks, filteredReturnsInWh, filteredReturnsNotInWh]);

  const filteredZakup = useMemo(() => {
    const filtered = (zakupIntakes || []).filter((z) => {
      if (!z) return false;
      const d = z.intakeDate || '';
      if (startDate && d < startDate) return false;
      if (endDate && d > endDate) return false;
      if (selectedGroup !== 'all') {
        const g = (z.warehouseProductId ? productGroupById.get(z.warehouseProductId) : '') || '';
        if (selectedGroup === '__empty__') {
          if (g) return false;
        } else if (g !== selectedGroup) {
          return false;
        }
      }
      if (selectedProductKey !== 'all') {
        if (selectedProductKey.startsWith('id:')) {
          if (z.warehouseProductId !== selectedProductKey.slice(3)) return false;
        } else if (selectedProductKey.startsWith('name:')) {
          if ((z.productName || '').toLowerCase().trim() !== selectedProductKey.slice(5)) {
            return false;
          }
        }
      }
      if (selectedSupplier !== 'all') {
        const sup = (z.supplierName || '').trim();
        if (selectedSupplier === '__none__') {
          if (sup) return false;
        } else if (sup.toLowerCase() !== selectedSupplier.toLowerCase()) {
          return false;
        }
      }
      if (deferredSearch.trim()) {
        const wh = products.find((p) => p.id === z.warehouseProductId);
        const hay = [
          z.brand || '',
          z.productName || '',
          z.mark1 || '',
          wh?.mark2 || '',
          ...(wh?.extraMarks || []),
          wh?.secondaryName || '',
          z.unitLabel || '',
          z.supplierName || '',
          z.createdBy || '',
          z.note || '',
        ].join(' ');
        if (!matchesMultiWordSearch(hay, deferredSearch)) return false;
      }
      return true;
    });
    return [...filtered].sort((a, b) => {
      if (b.intakeDate !== a.intakeDate) {
        return (b.intakeDate || '').localeCompare(a.intakeDate || '');
      }
      return (
        new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
      );
    });
  }, [zakupIntakes, products, startDate, endDate, selectedProductKey, selectedSupplier, deferredSearch]);

  const existingSuppliers = useMemo(() => {
    const map = new Map<string, string>();
    (zakupIntakes || []).forEach((z) => {
      const s = (z?.supplierName || '').trim();
      if (s && !map.has(s.toLowerCase())) {
        map.set(s.toLowerCase(), s);
      }
    });
    restockItems.forEach((r) => {
      const s = (r?.supplierName || '').trim();
      if (s && !map.has(s.toLowerCase())) {
        map.set(s.toLowerCase(), s);
      }
    });
    return Array.from(map.values()).sort((a, b) => a.localeCompare(b));
  }, [zakupIntakes, restockItems]);

  const productFilterOptions = useMemo(() => {
    const realMap = new Map<string, { key: string; label: string }>();
    const extraNameMap = new Map<string, { key: string; label: string }>();

    products
      .filter((p) => p && !isAutoReturnedEntry(p))
      .forEach((p) => {
        const key = `id:${p.id}`;
        const brandPrefix = p.brand && p.brand !== 'Umumiy' ? `${p.brand} — ` : '';
        const markSuffix = p.mark1 ? ` (${p.mark1})` : '';
        realMap.set(key, {
          key,
          label: `${brandPrefix}${p.name}${markSuffix}`,
        });
      });

    returnsNotInWarehouse.forEach((item) => {
      const norm = (item.productName || '').toLowerCase().trim();
      if (!norm) return;
      const key = `name:${norm}`;
      if (!extraNameMap.has(key)) {
        extraNameMap.set(key, {
          key,
          label: `${item.productName} (Omborda yo'q)`,
        });
      }
    });

    (zakupIntakes || []).forEach((z) => {
      if (!z) return;
      if (z.warehouseProductId && realMap.has(`id:${z.warehouseProductId}`)) return;
      const norm = (z.productName || '').toLowerCase().trim();
      if (!norm) return;
      const key = z.warehouseProductId ? `id:${z.warehouseProductId}` : `name:${norm}`;
      if (!realMap.has(key) && !extraNameMap.has(key)) {
        const brandPrefix = z.brand && z.brand !== 'Umumiy' ? `${z.brand} — ` : '';
        extraNameMap.set(key, {
          key,
          label: `${brandPrefix}${z.productName}`,
        });
      }
    });

    return [...realMap.values(), ...extraNameMap.values()].sort((a, b) =>
      a.label.localeCompare(b.label)
    );
  }, [products, returnsNotInWarehouse, zakupIntakes]);

  const openZakupEditor = (z: WarehouseZakupIntake) => {
    if (guardOfflineMutation('Zakup yozuvini tahrirlash')) return;
    setConfirmDeleteZakupId(null);
    setEditingZakup(z);
    setEditZakupUnitType(z.unitType === 'package' ? 'package' : 'piece');
    setEditZakupQtyStr(String(z.quantity ?? ''));
    setEditZakupPriceStr(String(z.purchasePrice ?? ''));
    setEditZakupSupplier(z.supplierName || '');
    setShowEditZakupSupplierList(false);
    setEditZakupDate(z.intakeDate || todayYmd);
    setEditZakupNote(z.note || '');
    setEditZakupError('');
  };

  const editZakupContext = useMemo(() => {
    if (!editingZakup) return null;
    const matchedWh = products.find((p) => p.id === editingZakup.warehouseProductId);
    const piecesPerPkg: number =
      matchedWh?.piecesPerPackage && matchedWh.piecesPerPackage > 1
        ? matchedWh.piecesPerPackage
        : editingZakup.piecesPerPackage && editingZakup.piecesPerPackage > 1
          ? editingZakup.piecesPerPackage
          : 1;
    const pkgName = (
      matchedWh?.packageUnitName ||
      (editingZakup.unitType === 'package' ? editingZakup.unitLabel : '') ||
      ''
    ).trim();
    const pieceName = (matchedWh?.pieceUnitName || editingZakup.pieceUnitName || 'dona').trim();
    const hasPackage = Boolean(pkgName && piecesPerPkg > 1);
    const effectiveUnitType: 'package' | 'piece' =
      hasPackage && editZakupUnitType === 'package' ? 'package' : 'piece';

    const parsedQty = parseFloat(editZakupQtyStr.replace(/\s+/g, '').replace(',', '.'));
    const validQty = Number.isFinite(parsedQty) && parsedQty > 0 ? parsedQty : 0;
    const parsedPrice = parseFloat(editZakupPriceStr.replace(/\s+/g, '').replace(',', '.'));
    const validPrice = Number.isFinite(parsedPrice) && parsedPrice >= 0 ? parsedPrice : 0;

    const newTotalPieces =
      effectiveUnitType === 'package'
        ? Math.round(validQty * piecesPerPkg * 100) / 100
        : Math.round(validQty * 100) / 100;
    const newTotalSum = Math.round(validQty * validPrice * 100) / 100;

    const oldTotalPieces = Number(editingZakup.totalPieces) || 0;
    const oldTotalSum = Number(editingZakup.totalSum) || 0;
    const currentWhPieces = matchedWh ? Number(matchedWh.totalPieces) || 0 : null;
    const previewWhPieces =
      currentWhPieces !== null
        ? Math.max(0, Math.round((currentWhPieces + (newTotalPieces - oldTotalPieces)) * 100) / 100)
        : null;

    // Eng oxirgi kirim narxi (zakup tarixi yoki ombor narxi)
    let latestPrice = 0;
    let latestSourceLabel = '';
    const sameProductZakups = (zakupIntakes || [])
      .filter((z) => z && z.warehouseProductId === editingZakup.warehouseProductId && Number(z.purchasePrice) > 0)
      .sort((a, b) => {
        if ((b.intakeDate || '') !== (a.intakeDate || '')) {
          return (b.intakeDate || '').localeCompare(a.intakeDate || '');
        }
        return new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
      });

    if (sameProductZakups.length > 0) {
      const latestZ = sameProductZakups[0];
      const latestPiecesPerPkg: number =
        latestZ.piecesPerPackage && latestZ.piecesPerPackage > 1
          ? latestZ.piecesPerPackage
          : piecesPerPkg;
      const pricePerPiece =
        latestZ.unitType === 'package' ? Number(latestZ.purchasePrice) / latestPiecesPerPkg : Number(latestZ.purchasePrice);
      latestPrice =
        effectiveUnitType === 'package'
          ? Math.round(pricePerPiece * piecesPerPkg * 100) / 100
          : Math.round(pricePerPiece * 100) / 100;
      latestSourceLabel = `Oxirgi zakup (${formatDateDMY(latestZ.intakeDate)})`;
    } else if (matchedWh && Number(matchedWh.price) > 0) {
      const whPpp = matchedWh.piecesPerPackage > 1 ? matchedWh.piecesPerPackage : 1;
      const pricePerPiece =
        matchedWh.pricingUnitType === 'package' ? Number(matchedWh.price) / whPpp : Number(matchedWh.price);
      latestPrice =
        effectiveUnitType === 'package'
          ? Math.round(pricePerPiece * piecesPerPkg * 100) / 100
          : Math.round(pricePerPiece * 100) / 100;
      latestSourceLabel = 'Ombordagi joriy kirim narxi';
    }

    return {
      matchedWh,
      piecesPerPkg,
      pkgName: pkgName || 'qadoq',
      pieceName,
      hasPackage,
      effectiveUnitType,
      selectedUnitLabel: effectiveUnitType === 'package' ? pkgName || 'qadoq' : pieceName,
      validQty,
      validPrice,
      newTotalPieces,
      newTotalSum,
      oldTotalPieces,
      oldTotalSum,
      currentWhPieces,
      previewWhPieces,
      latestPrice,
      latestSourceLabel,
    };
  }, [editingZakup, products, zakupIntakes, editZakupUnitType, editZakupQtyStr, editZakupPriceStr]);

  const handleSaveZakupEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (guardOfflineMutation('Zakup yozuvini saqlash')) return;
    if (!editingZakup || !onUpdateZakupIntake || !editZakupContext) return;
    if (editZakupContext.validQty <= 0) {
      setEditZakupError("Kirim miqdori 0 dan katta bo'lishi kerak!");
      return;
    }
    const parsedPrice = parseFloat(editZakupPriceStr.replace(/\s+/g, '').replace(',', '.'));
    if (editZakupPriceStr.trim() === '' || !Number.isFinite(parsedPrice) || parsedPrice < 0) {
      setEditZakupError("To'g'ri kirim narxini kiriting (0 yoki undan katta)!");
      return;
    }
    if (!editZakupDate || editZakupDate > todayYmd) {
      setEditZakupError("Kirim sanasi noto'g'ri yoki kelajak sana bo'lmasligi kerak!");
      return;
    }
    onUpdateZakupIntake(editingZakup.id, {
      quantity: editZakupContext.validQty,
      unitType: editZakupContext.effectiveUnitType,
      purchasePrice: Math.round(parsedPrice * 100) / 100,
      intakeDate: editZakupDate,
      supplierName: sanitizeTextSafe(editZakupSupplier, 160).trim() || undefined,
      note: sanitizeTextSafe(editZakupNote, 500).trim() || undefined,
    });
    setEditingZakup(null);
  };

  const stats = useMemo(() => {
    const sumPieces = (arr: InflowRecord[]) =>
      Math.round(arr.reduce((acc, r) => acc + (r.pieces || 0), 0) * 100) / 100;
    const sumValue = (arr: InflowRecord[]) =>
      Math.round(arr.reduce((acc, r) => acc + (r.totalValue || 0), 0) * 100) / 100;

    const initPieces = sumPieces(filteredInitial);
    const restockPieces = sumPieces(filteredRestocks);
    const retInPieces = sumPieces(filteredReturnsInWh);
    const retOutPieces = sumPieces(filteredReturnsNotInWh);
    const zakupTotalPieces =
      Math.round(filteredZakup.reduce((acc, z) => acc + (Number(z.totalPieces) || 0), 0) * 100) /
      100;
    const zakupTotalSum =
      Math.round(filteredZakup.reduce((acc, z) => acc + (Number(z.totalSum) || 0), 0) * 100) / 100;

    return {
      initCount: filteredInitial.length,
      initPieces,
      restockCount: filteredRestocks.length,
      restockPieces,
      retInCount: filteredReturnsInWh.length,
      retInPieces,
      retInValue: sumValue(filteredReturnsInWh),
      retOutCount: filteredReturnsNotInWh.length,
      retOutPieces,
      retOutValue: sumValue(filteredReturnsNotInWh),
      zakupCount: filteredZakup.length,
      zakupTotalPieces,
      zakupTotalSum,
      totalPieces: Math.round((initPieces + restockPieces + retInPieces + retOutPieces) * 100) / 100,
      totalRecords:
        filteredInitial.length +
        filteredRestocks.length +
        filteredReturnsInWh.length +
        filteredReturnsNotInWh.length,
    };
  }, [filteredInitial, filteredRestocks, filteredReturnsInWh, filteredReturnsNotInWh, filteredZakup]);

  const hasActiveFilters = Boolean(
    searchQuery.trim() ||
      startDate ||
      endDate ||
      selectedSupplier !== 'all' ||
      selectedGroup !== 'all' ||
      selectedProductKey !== 'all'
  );

  const selectedProductFilterLabel = useMemo(() => {
    if (selectedProductKey === 'all') return '';
    return productFilterOptions.find((o) => o.key === selectedProductKey)?.label || '';
  }, [selectedProductKey, productFilterOptions]);

  const displayedAll = useMemo(() => {
    if (allTabPageSize === 'all') return filteredAll;
    return filteredAll.slice(0, allTabPageSize);
  }, [filteredAll, allTabPageSize]);

  const handleExportInflowsExcel = async () => {
    if (isExportingExcel) return;
    const variant = await requestExportVariant({ actionLabel: 'Omborga kirimlar (Excel)' });
    if (!variant) return;
    setIsExportingExcel(true);
    try {
      await exportWarehouseInflowsToExcel({
        activeTab,
        returnSplitFilter,
        allItems: filteredAll,
        initialItems: filteredInitial,
        restockItems: filteredRestocks,
        returnsInWhItems: filteredReturnsInWh,
        returnsNotInWhItems: filteredReturnsNotInWh,
        zakupItems: filteredZakup,
        startDate,
        endDate,
        searchQuery,
        supplierFilter: selectedSupplier,
        productFilterLabel: selectedProductFilterLabel,
        nameVariant: variant,
        warehouseProducts: products,
      });
    } finally {
      setIsExportingExcel(false);
    }
  };

  if (!isOpen) return null;

  const renderCategoryBadge = (cat: InflowCategory) => {
    switch (cat) {
      case 'initial':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-indigo-50 text-indigo-800 border border-indigo-200 whitespace-nowrap">
            <Layers className="w-3 h-3" />
            Birinchi kirim
          </span>
        );
      case 'restock':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200 whitespace-nowrap">
            <PackagePlus className="w-3 h-3" />
            Keyingi kirim
          </span>
        );
      case 'return_in_warehouse':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-teal-50 text-teal-800 border border-teal-200 whitespace-nowrap">
            <CheckCircle2 className="w-3 h-3" />
            Qaytish (Omborda bor)
          </span>
        );
      case 'return_not_in_warehouse':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-50 text-amber-900 border border-amber-300 whitespace-nowrap">
            <AlertTriangle className="w-3 h-3" />
            Qaytish (Omborda yo&apos;q)
          </span>
        );
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-0 sm:p-2.5 overflow-hidden overscroll-contain bg-neutral-900/65 backdrop-blur-xs animate-in fade-in duration-150"
      onMouseDown={(e) => {
        outerBackdropMouseDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (outerBackdropMouseDownRef.current && e.target === e.currentTarget) {
          onClose();
        }
        outerBackdropMouseDownRef.current = false;
      }}
    >
      <div
        className="relative w-full h-[100dvh] sm:h-full max-w-full sm:max-w-[98vw] sm:max-h-[97dvh] bg-white rounded-none sm:rounded-3xl shadow-2xl border-0 sm:border sm:border-rose-100 overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-3.5 sm:px-6 py-2.5 sm:py-4 bg-gradient-to-r from-neutral-900 via-neutral-850 to-neutral-900 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-3 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 sm:gap-3">
              <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-xl sm:rounded-2xl bg-emerald-500/20 flex items-center justify-center text-emerald-300 border border-emerald-400/30 shadow-xs shrink-0">
                <PackageCheck className="w-4 h-4 sm:w-5 sm:h-5 stroke-[2.2]" />
              </div>
              <div>
                <h2 className="text-sm sm:text-lg font-bold font-display tracking-tight text-white">
                  Omborga kirimlar
                </h2>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="sm:hidden w-8 h-8 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition cursor-pointer shrink-0"
              aria-label="Yopish"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap justify-start sm:justify-end">
            <button
              type="button"
              onClick={handleExportInflowsExcel}
              disabled={
                isExportingExcel ||
                (activeTab === 'zakup' ? filteredZakup.length === 0 : stats.totalRecords === 0)
              }
              className="flex items-center gap-1 bg-teal-600 hover:bg-teal-700 disabled:opacity-50 text-white px-2.5 sm:px-3 py-1.5 rounded-xl text-[11px] sm:text-xs font-bold transition shadow-xs cursor-pointer"
              title="Jadvalni qora chegarali Excel (.xlsx) faylga yuklab olish"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>{isExportingExcel ? 'Yuklanmoqda...' : 'Excel (.xlsx)'}</span>
            </button>
            {onOpenWarehouseInventory && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenWarehouseInventory();
                }}
                className="flex items-center gap-1 bg-white/10 hover:bg-white/20 text-white px-2.5 sm:px-3 py-1.5 rounded-xl text-[11px] sm:text-xs font-bold transition border border-white/15 cursor-pointer"
              >
                <Warehouse className="w-3.5 h-3.5" />
                <span>Ombor zaxirasi</span>
              </button>
            )}
            {onOpenIntakeModal && (
              <button
                type="button"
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
            )}
            <button
              type="button"
              onClick={onClose}
              className="hidden sm:flex w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 text-white items-center justify-center transition cursor-pointer"
              aria-label="Yopish"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Single Unified Scrollable Body (Summary cards + Filters + Tables scroll smoothly on mobile/tablet/desktop) */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain flex flex-col bg-white">
        {/* Return & Zakup Summary Cards + Filters */}
        <div className="px-3 sm:px-5 pt-3 sm:pt-4 pb-3 bg-neutral-50/90 border-b border-neutral-200 shrink-0 space-y-2.5 sm:space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {/* 1. Qaytish: Omborda bor */}
            <button
              type="button"
              onClick={() => {
                setActiveTab('returns');
                setReturnSplitFilter('in_warehouse');
              }}
              className={`p-3 rounded-2xl border text-left transition cursor-pointer ${
                activeTab === 'returns' && returnSplitFilter === 'in_warehouse'
                  ? 'bg-teal-50 border-teal-400 ring-2 ring-teal-200 shadow-xs'
                  : 'bg-white border-neutral-200 hover:border-teal-300'
              }`}
            >
              <div className="flex items-center justify-between gap-1 mb-1">
                <span className="text-[11px] font-bold text-teal-800 uppercase tracking-wide">
                  1. Qaytish (Omborda bor)
                </span>
                <CheckCircle2 className="w-4 h-4 text-teal-600 shrink-0" />
              </div>
              <div className="text-base sm:text-lg font-extrabold font-mono text-teal-950 tabular-nums">
                +{formatNumber(stats.retInPieces)} <span className="text-xs font-sans font-semibold text-teal-700">dona</span>
              </div>
              <div className="text-[11px] text-neutral-500 mt-0.5">
                {stats.retInCount} ta qaytish • {formatMoney(stats.retInValue)}
              </div>
            </button>

            {/* 2. Qaytish: Omborda yo'q */}
            <button
              type="button"
              onClick={() => {
                setActiveTab('returns');
                setReturnSplitFilter('not_in_warehouse');
              }}
              className={`p-3 rounded-2xl border text-left transition cursor-pointer ${
                activeTab === 'returns' && returnSplitFilter === 'not_in_warehouse'
                  ? 'bg-amber-50 border-amber-400 ring-2 ring-amber-200 shadow-xs'
                  : 'bg-white border-neutral-200 hover:border-amber-300'
              }`}
            >
              <div className="flex items-center justify-between gap-1 mb-1">
                <span className="text-[11px] font-bold text-amber-900 uppercase tracking-wide">
                  2. Qaytish (Omborda yo&apos;q)
                </span>
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              </div>
              <div className="text-base sm:text-lg font-extrabold font-mono text-amber-950 tabular-nums">
                +{formatNumber(stats.retOutPieces)} <span className="text-xs font-sans font-semibold text-amber-800">dona</span>
              </div>
              <div className="text-[11px] text-neutral-500 mt-0.5">
                {stats.retOutCount} ta qaytish • {formatMoney(stats.retOutValue)}
              </div>
            </button>

            {/* 3. Zakup (Alohida baza) */}
            <button
              type="button"
              onClick={() => setActiveTab('zakup')}
              className={`p-3 rounded-2xl border text-left transition cursor-pointer ${
                activeTab === 'zakup'
                  ? 'bg-violet-50 border-violet-400 ring-2 ring-violet-200 shadow-xs'
                  : 'bg-white border-neutral-200 hover:border-violet-300'
              }`}
            >
              <div className="flex items-center justify-between gap-1 mb-1">
                <span className="text-[11px] font-bold text-violet-900 uppercase tracking-wide">
                  3. Zakup (Alohida baza)
                </span>
                <ShoppingBag className="w-4 h-4 text-violet-600 shrink-0" />
              </div>
              <div className="text-base sm:text-lg font-extrabold font-mono text-violet-950 tabular-nums">
                {formatMoney(stats.zakupTotalSum)}
              </div>
              <div className="text-[11px] text-neutral-500 mt-0.5">
                {stats.zakupCount} ta zakup • {formatNumber(stats.zakupTotalPieces)} dona
              </div>
            </button>
          </div>

          {/* Filters Row: Search + Product + Supplier + Date range + Quick Date Presets */}
          <div className="p-3 rounded-2xl bg-white border border-neutral-200/90 space-y-2.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5 items-end">
              {/* Text search */}
              <div className="lg:col-span-3">
                <label className="block text-[11px] font-bold text-neutral-700 mb-1">
                  Qidiruv (nom, brend, marka, mijoz...)
                </label>
                <div className="relative">
                  <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Mahsulot nomi, brend, marka, yetkazib beruvchi..."
                    className="w-full pl-9 pr-8 py-2 bg-neutral-50 focus:bg-white rounded-xl border border-neutral-300 focus:border-rose-500 text-xs sm:text-sm text-neutral-900 outline-none transition"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-700 cursor-pointer"
                      aria-label="Qidiruvni tozalash"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Product group dropdown filter */}
              <div className="lg:col-span-3">
                <label className="block text-[11px] font-bold text-neutral-700 mb-1">
                  Mahsulot guruhi bo&apos;yicha filtrlash
                </label>
                <select
                  value={selectedGroup}
                  onChange={(e) => setSelectedGroup(e.target.value)}
                  className="w-full px-3 py-2 bg-neutral-50 focus:bg-white rounded-xl border border-neutral-300 focus:border-indigo-500 text-xs font-semibold text-neutral-900 outline-none transition"
                >
                  <option value="all">
                    Barcha guruhlar ({uniqueProductGroups.length})
                  </option>
                  <option value="__empty__">Guruhsizlar</option>
                  {uniqueProductGroups.map((g) => (
                    <option key={g} value={g}>
                      {g}
                    </option>
                  ))}
                </select>
              </div>

              {/* Product dropdown filter */}
              <div className="lg:col-span-3">
                <label className="block text-[11px] font-bold text-neutral-700 mb-1">
                  Mahsulot bo&apos;yicha filtrlash
                </label>
                <select
                  value={selectedProductKey}
                  onChange={(e) => setSelectedProductKey(e.target.value)}
                  className="w-full px-3 py-2 bg-neutral-50 focus:bg-white rounded-xl border border-neutral-300 focus:border-rose-500 text-xs font-semibold text-neutral-900 outline-none transition"
                >
                  <option value="all">
                    Barcha mahsulotlar ({productFilterOptions.length})
                  </option>
                  {productFilterOptions.map((opt) => (
                    <option key={opt.key} value={opt.key}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              {/* Supplier dropdown filter */}
              <div className="lg:col-span-3">
                <label className="block text-[11px] font-bold text-neutral-700 mb-1 flex items-center gap-1">
                  <Truck className="w-3.5 h-3.5 text-violet-600" />
                  <span>Yetkazib beruvchi bo&apos;yicha filtrlash</span>
                </label>
                <select
                  value={selectedSupplier}
                  onChange={(e) => setSelectedSupplier(e.target.value)}
                  className="w-full px-3 py-2 bg-neutral-50 focus:bg-white rounded-xl border border-neutral-300 focus:border-violet-500 text-xs font-semibold text-neutral-900 outline-none transition"
                >
                  <option value="all">
                    Barcha yetkazib beruvchilar ({existingSuppliers.length})
                  </option>
                  <option value="__none__">Yetkazib beruvchisiz yozuvlar</option>
                  {existingSuppliers.map((sup) => (
                    <option key={sup} value={sup}>
                      {sup}
                    </option>
                  ))}
                </select>
              </div>

              {/* Start Date */}
              <div className="lg:col-span-5">
                <label className="block text-[11px] font-bold text-neutral-700 mb-1 flex items-center gap-1">
                  <Calendar className="w-3.5 h-3.5 text-rose-600" />
                  <span>Sanadan (boshlanish)</span>
                </label>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full px-3 py-2 bg-neutral-50 focus:bg-white rounded-xl border border-neutral-300 focus:border-rose-500 text-xs font-mono font-semibold text-neutral-900 outline-none transition"
                />
              </div>

              {/* End Date */}
              <div className="lg:col-span-5">
                <label className="block text-[11px] font-bold text-neutral-700 mb-1 flex items-center gap-1">
                  <Calendar className="w-3.5 h-3.5 text-rose-600" />
                  <span>Sanagacha (tugash)</span>
                </label>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="w-full px-3 py-2 bg-neutral-50 focus:bg-white rounded-xl border border-neutral-300 focus:border-rose-500 text-xs font-mono font-semibold text-neutral-900 outline-none transition"
                />
              </div>

              {/* Reset Button */}
              <div className="lg:col-span-2 flex justify-end">
                <button
                  type="button"
                  disabled={!hasActiveFilters}
                  onClick={() => {
                    setSearchQuery('');
                    setStartDate('');
                    setEndDate('');
                    setSelectedSupplier('all');
                    setSelectedGroup('all');
                    setSelectedProductKey('all');
                  }}
                  className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-xs font-bold text-neutral-700 hover:bg-rose-50 hover:text-rose-700 hover:border-rose-300 disabled:opacity-40 transition cursor-pointer"
                  title="Barcha filtrlarni tozalash"
                >
                  Tozalash
                </button>
              </div>
            </div>

            {/* Quick Date Presets + Section Tabs */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-neutral-100">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[11px] font-bold text-neutral-500 flex items-center gap-1 mr-0.5">
                  <Filter className="w-3 h-3" />
                  Tezkor sana:
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setStartDate('');
                    setEndDate('');
                  }}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                    !startDate && !endDate
                      ? 'bg-neutral-900 text-white border-neutral-900'
                      : 'bg-neutral-50 text-neutral-700 border-neutral-200 hover:bg-neutral-100'
                  }`}
                >
                  Barcha sanalar
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStartDate(todayYmd);
                    setEndDate(todayYmd);
                  }}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                    startDate === todayYmd && endDate === todayYmd
                      ? 'bg-rose-700 text-white border-rose-700'
                      : 'bg-neutral-50 text-neutral-700 border-neutral-200 hover:bg-rose-50'
                  }`}
                >
                  Bugun
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStartDate(yesterdayYmd);
                    setEndDate(yesterdayYmd);
                  }}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                    startDate === yesterdayYmd && endDate === yesterdayYmd
                      ? 'bg-rose-700 text-white border-rose-700'
                      : 'bg-neutral-50 text-neutral-700 border-neutral-200 hover:bg-rose-50'
                  }`}
                >
                  Kecha
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStartDate(last7DaysYmd);
                    setEndDate(todayYmd);
                  }}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                    startDate === last7DaysYmd && endDate === todayYmd
                      ? 'bg-rose-700 text-white border-rose-700'
                      : 'bg-neutral-50 text-neutral-700 border-neutral-200 hover:bg-rose-50'
                  }`}
                >
                  Oxirgi 7 kun
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStartDate(firstDayOfMonthYmd);
                    setEndDate(todayYmd);
                  }}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                    startDate === firstDayOfMonthYmd && endDate === todayYmd
                      ? 'bg-rose-700 text-white border-rose-700'
                      : 'bg-neutral-50 text-neutral-700 border-neutral-200 hover:bg-rose-50'
                  }`}
                >
                  Shu oy
                </button>
              </div>

              {/* View Tabs */}
              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  onClick={() => setActiveTab('all')}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                    activeTab === 'all'
                      ? 'bg-rose-700 text-white shadow-xs'
                      : 'bg-neutral-100 text-neutral-700 hover:bg-neutral-200'
                  }`}
                >
                  Barchasi ({stats.totalRecords})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('initial')}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                    activeTab === 'initial'
                      ? 'bg-indigo-700 text-white shadow-xs'
                      : 'bg-indigo-50 text-indigo-800 hover:bg-indigo-100'
                  }`}
                >
                  Birinchi kirim ({stats.initCount})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('restock')}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                    activeTab === 'restock'
                      ? 'bg-emerald-700 text-white shadow-xs'
                      : 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                  }`}
                >
                  Keyingi kirimlar ({stats.restockCount})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('returns');
                    setReturnSplitFilter('both');
                  }}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer flex items-center gap-1 ${
                    activeTab === 'returns'
                      ? 'bg-teal-700 text-white shadow-xs'
                      : 'bg-teal-50 text-teal-800 hover:bg-teal-100'
                  }`}
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>
                    Mahsulot qaytishlari ({stats.retInCount + stats.retOutCount})
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('zakup')}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer flex items-center gap-1.5 ${
                    activeTab === 'zakup'
                      ? 'bg-violet-700 text-white shadow-xs'
                      : 'bg-violet-50 text-violet-900 hover:bg-violet-100'
                  }`}
                >
                  <ShoppingBag className="w-3.5 h-3.5" />
                  <span>Zakup ({stats.zakupCount})</span>
                  {stats.zakupTotalSum > 0 && (
                    <span
                      className={`px-1.5 py-0.5 rounded-md font-mono text-[10px] ${
                        activeTab === 'zakup'
                          ? 'bg-white/20 text-white'
                          : 'bg-violet-200/70 text-violet-950'
                      }`}
                    >
                      {formatMoney(stats.zakupTotalSum)}
                    </span>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Scrollable Content Body */}
        <div className="p-3 sm:p-5 space-y-5 bg-white">
          {/* ========================================================= */}
          {/* TAB 1: BARCHA KIRIMLAR (UNIFIED VIEW)                     */}
          {/* ========================================================= */}
          {activeTab === 'all' && (
            <div className="rounded-2xl border border-black bg-white overflow-hidden shadow-xs">
              <StickyTableWrapper maxHeightClassName="max-h-[68dvh] sm:max-h-[60vh]">
                <table className="w-full min-w-[900px] text-left text-xs border-collapse">
                  <thead className="bg-rose-50 text-neutral-900 text-[11px] font-bold uppercase tracking-wide sticky top-0 z-20">
                    <tr>
                      <th className="py-3 px-2.5 w-11 text-center border-b-2 border-r border-black bg-rose-50">№</th>
                      <th className="py-3 px-3 w-28 border-b-2 border-r border-black bg-rose-50">Sana</th>
                      <th className="py-3 px-3 w-44 border-b-2 border-r border-black bg-rose-50">Kirim turi</th>
                      <th className="sticky left-0 z-30 bg-rose-50 shadow-[2px_0_5px_-2px_rgba(0,0,0,0.22)] py-3 px-3 min-w-[170px] border-b-2 border-r border-black">Mahsulot nomi</th>
                      <th className="py-3 px-3 text-right border-b-2 border-r border-black">Miqdor (dona)</th>
                      <th className="py-3 px-3 border-b-2 border-r border-black">Mijoz / Yetkazib beruvchi</th>
                      <th className="py-3 px-3 border-b-2 border-black">Izoh</th>
                    </tr>
                  </thead>
                  <tbody className="bg-white divide-y divide-black">
                    {displayedAll.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-10 text-center text-neutral-500 text-xs border-b border-black">
                          Tanlangan filtr va sana bo&apos;yicha omborga kirimlar topilmadi.
                        </td>
                      </tr>
                    ) : (
                      displayedAll.map((item, idx) => (
                        <tr
                          key={item.id}
                          onClick={() => {
                            if (item.matchedWarehouseProduct) {
                              setSelectedProductForHistory(item.matchedWarehouseProduct);
                            }
                          }}
                          className={`border-b border-black even:bg-neutral-50/70 hover:bg-rose-50/50 transition ${
                            item.matchedWarehouseProduct ? 'cursor-pointer' : ''
                          }`}
                        >
                          <td className="py-2.5 px-2.5 text-center font-mono text-neutral-500 border-b border-r border-black">
                            {idx + 1}
                          </td>
                          <td className="py-2.5 px-3 font-mono font-semibold text-neutral-800 whitespace-nowrap border-b border-r border-black">
                            {item.dateStr || '-'}
                          </td>
                          <td className="py-2.5 px-3 border-b border-r border-black">{renderCategoryBadge(item.category)}</td>
                          <td
                            className={`sticky left-0 z-10 shadow-[2px_0_5px_-2px_rgba(0,0,0,0.16)] py-2.5 px-3 border-b border-r border-black ${
                              idx % 2 === 1 ? 'bg-neutral-50' : 'bg-white'
                            }`}
                          >
                            <div className="font-bold text-neutral-900">
                              {item.brand && item.brand !== 'Umumiy' && item.brand !== "Omborda yo'q"
                                ? `${item.brand} — `
                                : ''}
                              {item.productName}
                            </div>
                            {item.mark && (
                              <div className="text-[10px] text-neutral-500 font-mono">
                                Marka: {item.mark}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono border-b border-r border-black">
                            <span className="font-extrabold text-emerald-700">
                              +{formatNumber(item.pieces)} dona
                            </span>
                            {item.quantityDisplay && (
                              <div className="text-[10px] text-neutral-500">
                                {item.quantityDisplay}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 border-b border-r border-black">
                            {item.supplierName && (
                              <div className="font-semibold text-violet-900 text-[11px] flex items-center gap-1">
                                <Truck className="w-3 h-3 text-violet-600 shrink-0" />
                                <span>{item.supplierName}</span>
                              </div>
                            )}
                            {item.clientName && (
                              <div className="font-semibold text-neutral-800 text-[11px]">
                                {item.clientName}
                              </div>
                            )}
                            <div className="text-[10px] text-neutral-500 flex items-center gap-1">
                              <User className="w-3 h-3" />
                              <span>@{item.author}</span>
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-[11px] text-neutral-600 max-w-[240px] truncate border-b border-black" title={item.note}>
                            {item.note || '-'}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </StickyTableWrapper>

              {filteredAll.length > 100 && (
                <div className="px-4 py-2.5 bg-neutral-50 border-t border-black flex items-center justify-between text-xs">
                  <span className="text-neutral-600">
                    Ko&apos;rsatilmoqda: <strong>{displayedAll.length}</strong> /{' '}
                    <strong>{filteredAll.length}</strong> ta yozuv
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setAllTabPageSize((prev) => (prev === 'all' ? 100 : 'all'))
                    }
                    className="px-3 py-1 rounded-lg bg-white border border-neutral-300 hover:bg-neutral-100 font-bold text-neutral-800 cursor-pointer"
                  >
                    {allTabPageSize === 'all'
                      ? 'Dastlabki 100 tasini ko\'rsatish'
                      : `Barchasini ko'rsatish (${filteredAll.length} ta)`}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* ========================================================= */}
          {/* TAB 2: BIRINCHI KIRITILGAN MAHSULOTLAR SONI               */}
          {/* ========================================================= */}
          {activeTab === 'initial' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div>
                  <h3 className="text-sm font-bold text-indigo-950 flex items-center gap-1.5">
                    <Layers className="w-4 h-4 text-indigo-600" />
                    <span>Omborga birinchi kiritilgan mahsulotlar soni (Dastlabki qoldiq)</span>
                  </h3>
                  <p className="text-[11px] text-neutral-500">
                    Har bir mahsulot bazaga ilk bor kiritilgan sana va dastlabki qoldiq soni
                  </p>
                </div>
                <span className="px-3 py-1 rounded-xl bg-indigo-50 border border-indigo-200 text-xs font-mono font-extrabold text-indigo-900">
                  Jami: +{formatNumber(stats.initPieces)} dona ({stats.initCount} xil)
                </span>
              </div>

              <div className="rounded-2xl border border-black bg-white overflow-hidden shadow-xs">
                <StickyTableWrapper maxHeightClassName="max-h-[68dvh] sm:max-h-[60vh]">
                  <table className="w-full min-w-[780px] text-left text-xs border-collapse">
                    <thead className="bg-rose-50 text-neutral-900 text-[11px] font-bold uppercase tracking-wide sticky top-0 z-20">
                      <tr>
                        <th className="py-3 px-2.5 w-11 text-center border-b-2 border-r border-black bg-rose-50">№</th>
                        <th className="py-3 px-3 w-28 border-b-2 border-r border-black bg-rose-50">Kiritilgan sana</th>
                        <th className="sticky left-0 z-30 bg-rose-50 shadow-[2px_0_5px_-2px_rgba(0,0,0,0.22)] py-3 px-3 min-w-[170px] border-b-2 border-r border-black">Brend / Mahsulot nomi</th>
                        <th className="py-3 px-3 text-right border-b-2 border-r border-black">Dastlabki soni (dona)</th>
                        <th className="py-3 px-3 text-right border-b-2 border-r border-black">Qadoq / Birlik</th>
                        <th className="py-3 px-3 border-b-2 border-black">Kiritdi</th>
                      </tr>
                    </thead>
                    <tbody className="bg-white divide-y divide-black">
                      {filteredInitial.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-10 text-center text-neutral-500 text-xs border-b border-black">
                            Tanlangan filtr bo&apos;yicha dastlabki kiritilgan mahsulot topilmadi.
                          </td>
                        </tr>
                      ) : (
                        filteredInitial.map((item, idx) => (
                          <tr
                            key={item.id}
                            onClick={() => {
                              if (item.matchedWarehouseProduct) {
                                setSelectedProductForHistory(item.matchedWarehouseProduct);
                              }
                            }}
                            className="border-b border-black even:bg-neutral-50/70 hover:bg-indigo-50/50 transition cursor-pointer"
                          >
                            <td className="py-2.5 px-2.5 text-center font-mono text-neutral-500 border-b border-r border-black">
                              {idx + 1}
                            </td>
                            <td className="py-2.5 px-3 font-mono font-semibold text-neutral-800 whitespace-nowrap border-b border-r border-black">
                              {item.dateStr || '-'}
                            </td>
                            <td
                              className={`sticky left-0 z-10 shadow-[2px_0_5px_-2px_rgba(0,0,0,0.16)] py-2.5 px-3 border-b border-r border-black ${
                                idx % 2 === 1 ? 'bg-neutral-50' : 'bg-white'
                              }`}
                            >
                              <div className="font-bold text-neutral-900">
                                <span className="text-indigo-800">{item.brand}</span> — {item.productName}
                              </div>
                              {item.mark && (
                                <div className="text-[10px] text-neutral-500 font-mono">
                                  Marka: {item.mark}
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono font-extrabold text-indigo-900 border-b border-r border-black">
                              {formatNumber(item.pieces)} dona
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono text-neutral-700 border-b border-r border-black">
                              <div>{item.quantityDisplay}</div>
                              {item.secondaryDisplay && (
                                <div className="text-[10px] text-neutral-500">
                                  {item.secondaryDisplay}
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-[11px] text-neutral-600 font-mono border-b border-black">
                              @{item.author}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </StickyTableWrapper>
              </div>
            </div>
          )}

          {/* ========================================================= */}
          {/* TAB 3: KEYINGI KIRIMLAR (YANGI KELGAN MAHSULOTLAR)        */}
          {/* ========================================================= */}
          {activeTab === 'restock' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div>
                  <h3 className="text-sm font-bold text-emerald-950 flex items-center gap-1.5">
                    <PackagePlus className="w-4 h-4 text-emerald-600" />
                    <span>Keyingi kirimlar (Omborga qo&apos;shimcha kelgan mahsulotlar)</span>
                  </h3>
                  <p className="text-[11px] text-neutral-500">
                    Admin tomonidan &quot;Yangi keldi&quot; orqali qo&apos;shilgan barcha keyingi kirimlar ro&apos;yxati
                  </p>
                </div>
                <span className="px-3 py-1 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-mono font-extrabold text-emerald-900">
                  Jami: +{formatNumber(stats.restockPieces)} dona ({stats.restockCount} ta kirim)
                </span>
              </div>

              <div className="rounded-2xl border border-black bg-white overflow-hidden shadow-xs">
                <StickyTableWrapper maxHeightClassName="max-h-[68dvh] sm:max-h-[60vh]">
                  <table className="w-full min-w-[900px] text-left text-xs border-collapse">
                    <thead className="bg-rose-50 text-neutral-900 text-[11px] font-bold uppercase tracking-wide sticky top-0 z-20">
                      <tr>
                        <th className="py-3 px-2.5 w-11 text-center border-b-2 border-r border-black bg-rose-50">№</th>
                        <th className="py-3 px-3 w-28 border-b-2 border-r border-black bg-rose-50">Kirim sanasi</th>
                        <th className="sticky left-0 z-30 bg-rose-50 shadow-[2px_0_5px_-2px_rgba(0,0,0,0.22)] py-3 px-3 min-w-[170px] border-b-2 border-r border-black">Brend / Mahsulot nomi</th>
                        <th className="py-3 px-3 text-right border-b-2 border-r border-black">Qo&apos;shilgan soni</th>
                        <th className="py-3 px-3 text-right border-b-2 border-r border-black">Oldin → Keyin</th>
                        <th className="py-3 px-3 border-b-2 border-r border-black">Yetkazib beruvchi</th>
                        <th className="py-3 px-3 border-b-2 border-r border-black">Kim kiritdi</th>
                        <th className="py-3 px-3 border-b-2 border-black">Izoh</th>
                      </tr>
                    </thead>
                    <tbody className="bg-white divide-y divide-black">
                      {filteredRestocks.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="py-10 text-center text-neutral-500 text-xs border-b border-black">
                            Tanlangan filtr va sana bo&apos;yicha keyingi kirimlar topilmadi.
                          </td>
                        </tr>
                      ) : (
                        filteredRestocks.map((item, idx) => (
                          <tr
                            key={item.id}
                            onClick={() => {
                              if (item.matchedWarehouseProduct) {
                                setSelectedProductForHistory(item.matchedWarehouseProduct);
                              }
                            }}
                            className="border-b border-black even:bg-neutral-50/70 hover:bg-emerald-50/50 transition cursor-pointer"
                          >
                            <td className="py-2.5 px-2.5 text-center font-mono text-neutral-500 border-b border-r border-black">
                              {idx + 1}
                            </td>
                            <td className="py-2.5 px-3 font-mono font-semibold text-neutral-800 whitespace-nowrap border-b border-r border-black">
                              {item.dateStr || '-'}
                            </td>
                            <td
                              className={`sticky left-0 z-10 shadow-[2px_0_5px_-2px_rgba(0,0,0,0.16)] py-2.5 px-3 border-b border-r border-black ${
                                idx % 2 === 1 ? 'bg-neutral-50' : 'bg-white'
                              }`}
                            >
                              <div className="font-bold text-neutral-900">
                                <span className="text-emerald-800">{item.brand}</span> — {item.productName}
                              </div>
                              {item.mark && (
                                <div className="text-[10px] text-neutral-500 font-mono">
                                  Marka: {item.mark}
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono font-extrabold text-emerald-700 border-b border-r border-black">
                              +{formatNumber(item.pieces)} dona
                              <div className="text-[10px] font-normal text-neutral-500">
                                {item.quantityDisplay}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono text-[11px] text-neutral-700 whitespace-nowrap border-b border-r border-black">
                              {item.beforePieces !== undefined && item.afterPieces !== undefined
                                ? `${formatNumber(item.beforePieces)} → ${formatNumber(item.afterPieces)} dona`
                                : '-'}
                            </td>
                            <td className="py-2.5 px-3 text-xs font-semibold text-violet-900 border-b border-r border-black">
                              {item.supplierName || <span className="text-neutral-400 font-normal">-</span>}
                            </td>
                            <td className="py-2.5 px-3 font-mono text-[11px] text-neutral-700 border-b border-r border-black">
                              @{item.author}
                            </td>
                            <td className="py-2.5 px-3 text-[11px] text-neutral-600 max-w-[260px] truncate border-b border-black" title={item.note}>
                              {item.note || '-'}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </StickyTableWrapper>
              </div>
            </div>
          )}

          {/* ========================================================= */}
          {/* TAB 4: MAHSULOT QAYTISHLARI — IKKIGA AJRATILGAN HOLDA     */}
          {/* (1. Omborda bor mahsulotlar | 2. Omborda yo'q mahsulotlar)*/}
          {/* ========================================================= */}
          {activeTab === 'returns' && (
            <div className="space-y-5">
              {/* Sub-filter switcher for Returns */}
              <div className="flex items-center justify-between flex-wrap gap-2 bg-neutral-50 p-3 rounded-2xl border border-neutral-200">
                <div className="text-xs font-bold text-neutral-800 flex items-center gap-1.5">
                  <RotateCcw className="w-4 h-4 text-teal-700" />
                  <span>Mahsulot qaytishlari (ikkiga ajratilgan ko&apos;rinish)</span>
                </div>
                <div className="flex items-center gap-1.5 flex-wrap">
                  <button
                    type="button"
                    onClick={() => setReturnSplitFilter('both')}
                    className={`px-3 py-1 rounded-lg text-xs font-bold border transition cursor-pointer ${
                      returnSplitFilter === 'both'
                        ? 'bg-neutral-900 text-white border-neutral-900'
                        : 'bg-white text-neutral-700 border-neutral-300 hover:bg-neutral-100'
                    }`}
                  >
                    Ikkalasi ham ({stats.retInCount + stats.retOutCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setReturnSplitFilter('in_warehouse')}
                    className={`px-3 py-1 rounded-lg text-xs font-bold border transition cursor-pointer ${
                      returnSplitFilter === 'in_warehouse'
                        ? 'bg-teal-700 text-white border-teal-700'
                        : 'bg-teal-50 text-teal-900 border-teal-200 hover:bg-teal-100'
                    }`}
                  >
                    Omborda bor ({stats.retInCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setReturnSplitFilter('not_in_warehouse')}
                    className={`px-3 py-1 rounded-lg text-xs font-bold border transition cursor-pointer ${
                      returnSplitFilter === 'not_in_warehouse'
                        ? 'bg-amber-600 text-white border-amber-600'
                        : 'bg-amber-50 text-amber-900 border-amber-300 hover:bg-amber-100'
                    }`}
                  >
                    Omborda yo&apos;q ({stats.retOutCount})
                  </button>
                </div>
              </div>

              {/* 4A. OMBORDA BOR MAHSULOTLAR QAYTISHI */}
              {(returnSplitFilter === 'both' || returnSplitFilter === 'in_warehouse') && (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <div className="flex items-center gap-2">
                      <div className="w-7 h-7 rounded-xl bg-teal-100 text-teal-800 flex items-center justify-center">
                        <CheckCircle2 className="w-4 h-4" />
                      </div>
                      <div>
                        <h3 className="text-sm font-bold text-teal-950">
                          1. Omborda bor mahsulotlar qaytishi
                        </h3>
                        <p className="text-[11px] text-neutral-500">
                          Ombor ro&apos;yxatida mavjud bo&apos;lgan va qoldig&apos;iga qayta qo&apos;shilgan mahsulotlar
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="px-3 py-1 rounded-xl bg-teal-50 border border-teal-200 text-xs font-mono font-extrabold text-teal-900">
                        +{formatNumber(stats.retInPieces)} dona ({stats.retInCount} ta)
                      </span>
                      {stats.retInValue > 0 && (
                        <span className="px-2.5 py-1 rounded-xl bg-neutral-100 border border-neutral-200 text-xs font-mono font-bold text-neutral-800">
                          {formatMoney(stats.retInValue)}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="rounded-2xl border border-black bg-white overflow-hidden shadow-xs">
                    <StickyTableWrapper maxHeightClassName="max-h-[62dvh] sm:max-h-[50vh]">
                      <table className="w-full min-w-[780px] text-left text-xs border-collapse">
                        <thead className="bg-rose-50 text-neutral-900 text-[11px] font-bold uppercase tracking-wide sticky top-0 z-20">
                          <tr>
                            <th className="py-3 px-2.5 w-11 text-center border-b-2 border-r border-black bg-rose-50">№</th>
                            <th className="py-3 px-3 w-28 border-b-2 border-r border-black bg-rose-50">Sana</th>
                            <th className="sticky left-0 z-30 bg-rose-50 shadow-[2px_0_5px_-2px_rgba(0,0,0,0.22)] py-3 px-3 min-w-[170px] border-b-2 border-r border-black">Ombordagi mahsulot</th>
                            <th className="py-3 px-3 border-b-2 border-r border-black">Qaytargan mijoz</th>
                            <th className="py-3 px-3 text-right border-b-2 border-r border-black">Qaytgan miqdor</th>
                            <th className="py-3 px-3 text-right border-b-2 border-r border-black">Qiymati</th>
                            <th className="py-3 px-3 border-b-2 border-black">Agent</th>
                          </tr>
                        </thead>
                        <tbody className="bg-white divide-y divide-black">
                          {filteredReturnsInWh.length === 0 ? (
                            <tr>
                              <td colSpan={7} className="py-8 text-center text-neutral-500 text-xs border-b border-black">
                                Omborda bor mahsulotlar qaytishi topilmadi.
                              </td>
                            </tr>
                          ) : (
                            filteredReturnsInWh.map((item, idx) => (
                              <tr
                                key={item.id}
                                onClick={() => {
                                  if (item.matchedWarehouseProduct) {
                                    setSelectedProductForHistory(item.matchedWarehouseProduct);
                                  }
                                }}
                                className="border-b border-black even:bg-neutral-50/70 hover:bg-teal-50/50 transition cursor-pointer"
                              >
                                <td className="py-2.5 px-2.5 text-center font-mono text-neutral-500 border-b border-r border-black">
                                  {idx + 1}
                                </td>
                                <td className="py-2.5 px-3 font-mono font-semibold text-neutral-800 whitespace-nowrap border-b border-r border-black">
                                  {item.dateStr}
                                </td>
                                <td
                                  className={`sticky left-0 z-10 shadow-[2px_0_5px_-2px_rgba(0,0,0,0.16)] py-2.5 px-3 border-b border-r border-black ${
                                    idx % 2 === 1 ? 'bg-neutral-50' : 'bg-white'
                                  }`}
                                >
                                  <div className="font-bold text-neutral-900">
                                    <span className="text-teal-800">{item.brand}</span> — {item.productName}
                                  </div>
                                  {item.returnSource && (
                                    <div className="text-[10px] text-neutral-500">
                                      {item.returnSource === 'given'
                                        ? 'Mijozga berilganidan qaytdi'
                                        : 'Berilmagan mahsulot sifatida qaytdi'}
                                    </div>
                                  )}
                                </td>
                                <td className="py-2.5 px-3 font-medium text-neutral-800 border-b border-r border-black">
                                  {item.clientName || '-'}
                                </td>
                                <td className="py-2.5 px-3 text-right font-mono font-extrabold text-teal-700 border-b border-r border-black">
                                  +{formatNumber(item.pieces)} dona
                                  {item.secondaryDisplay && (
                                    <div className="text-[10px] font-normal text-neutral-500">
                                      ({item.quantityDisplay})
                                    </div>
                                  )}
                                </td>
                                <td className="py-2.5 px-3 text-right font-mono font-semibold text-neutral-800 border-b border-r border-black">
                                  {item.totalValue ? formatMoney(item.totalValue) : '-'}
                                </td>
                                <td className="py-2.5 px-3 font-mono text-[11px] text-neutral-600 border-b border-black">
                                  @{item.author}
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </StickyTableWrapper>
                  </div>
                </div>
              )}

              {/* 4B. OMBORDA YO'Q MAHSULOTLAR QAYTISHI */}
              {(returnSplitFilter === 'both' || returnSplitFilter === 'not_in_warehouse') && (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <div className="flex items-center gap-2">
                      <div className="w-7 h-7 rounded-xl bg-amber-100 text-amber-800 flex items-center justify-center">
                        <AlertTriangle className="w-4 h-4" />
                      </div>
                      <div>
                        <h3 className="text-sm font-bold text-amber-950">
                          2. Omborda yo&apos;q mahsulotlar qaytishi
                        </h3>
                        <p className="text-[11px] text-neutral-500">
                          Asosiy ombor ro&apos;yxatida mavjud bo&apos;lmagan (bazada topilmagan yoki alohida qaytgan) mahsulotlar
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="px-3 py-1 rounded-xl bg-amber-50 border border-amber-300 text-xs font-mono font-extrabold text-amber-900">
                        +{formatNumber(stats.retOutPieces)} dona ({stats.retOutCount} ta)
                      </span>
                      {stats.retOutValue > 0 && (
                        <span className="px-2.5 py-1 rounded-xl bg-neutral-100 border border-neutral-200 text-xs font-mono font-bold text-neutral-800">
                          {formatMoney(stats.retOutValue)}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="rounded-2xl border border-black bg-white overflow-hidden shadow-xs">
                    <StickyTableWrapper maxHeightClassName="max-h-[62dvh] sm:max-h-[50vh]">
                      <table className="w-full min-w-[780px] text-left text-xs border-collapse">
                        <thead className="bg-rose-50 text-neutral-900 text-[11px] font-bold uppercase tracking-wide sticky top-0 z-20">
                          <tr>
                            <th className="py-3 px-2.5 w-11 text-center border-b-2 border-r border-black bg-rose-50">№</th>
                            <th className="py-3 px-3 w-28 border-b-2 border-r border-black bg-rose-50">Sana</th>
                            <th className="sticky left-0 z-30 bg-rose-50 shadow-[2px_0_5px_-2px_rgba(0,0,0,0.22)] py-3 px-3 min-w-[170px] border-b-2 border-r border-black">Qaytgan mahsulot nomi</th>
                            <th className="py-3 px-3 border-b-2 border-r border-black">Qaytargan mijoz</th>
                            <th className="py-3 px-3 text-right border-b-2 border-r border-black">Qaytgan miqdor</th>
                            <th className="py-3 px-3 text-right border-b-2 border-r border-black">Qiymati</th>
                            <th className="py-3 px-3 border-b-2 border-black">Agent / Holat</th>
                          </tr>
                        </thead>
                        <tbody className="bg-white divide-y divide-black">
                          {filteredReturnsNotInWh.length === 0 ? (
                            <tr>
                              <td colSpan={7} className="py-8 text-center text-neutral-500 text-xs border-b border-black">
                                Omborda mavjud bo&apos;lmagan mahsulot qaytishi hozircha mavjud emas.
                              </td>
                            </tr>
                          ) : (
                            filteredReturnsNotInWh.map((item, idx) => (
                              <tr key={item.id} className="border-b border-black even:bg-neutral-50/70 hover:bg-amber-50/50 transition">
                                <td className="py-2.5 px-2.5 text-center font-mono text-neutral-500 border-b border-r border-black">
                                  {idx + 1}
                                </td>
                                <td className="py-2.5 px-3 font-mono font-semibold text-neutral-800 whitespace-nowrap border-b border-r border-black">
                                  {item.dateStr}
                                </td>
                                <td
                                  className={`sticky left-0 z-10 shadow-[2px_0_5px_-2px_rgba(0,0,0,0.16)] py-2.5 px-3 border-b border-r border-black ${
                                    idx % 2 === 1 ? 'bg-neutral-50' : 'bg-white'
                                  }`}
                                >
                                  <div className="font-bold text-neutral-900">{item.productName}</div>
                                  <span className="inline-block mt-0.5 text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300">
                                    Omborda mavjud emas
                                  </span>
                                </td>
                                <td className="py-2.5 px-3 font-medium text-neutral-800 border-b border-r border-black">
                                  {item.clientName || '-'}
                                </td>
                                <td className="py-2.5 px-3 text-right font-mono font-extrabold text-amber-800 border-b border-r border-black">
                                  {item.quantityDisplay}
                                </td>
                                <td className="py-2.5 px-3 text-right font-mono font-semibold text-neutral-800 border-b border-r border-black">
                                  {item.totalValue ? formatMoney(item.totalValue) : '-'}
                                </td>
                                <td className="py-2.5 px-3 font-mono text-[11px] text-neutral-600 border-b border-black">
                                  @{item.author}
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </StickyTableWrapper>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ========================================================= */}
          {/* TAB 5: ZAKUP KIRIMLARI (ALOHIDA BAZA + UMUMIY SUMMALAR)    */}
          {/* ========================================================= */}
          {activeTab === 'zakup' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div>
                  <h3 className="text-sm font-bold text-violet-950 flex items-center gap-1.5">
                    <ShoppingBag className="w-4 h-4 text-violet-600" />
                    <span>Zakup kirimlari (Alohida baza)</span>
                  </h3>
                  <p className="text-[11px] text-neutral-500">
                    &quot;Yangi keldi&quot; oynasida Zakup sifatida kiritilgan barcha kirimlar yozuvi. Mahsulot soni omborga ham qo&apos;shiladi, lekin ombordagi mavjud kirim narxiga ta&apos;sir qilmaydi.
                  </p>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="px-3 py-1 rounded-xl bg-violet-50 border border-violet-200 text-xs font-mono font-bold text-violet-900">
                    {stats.zakupCount} ta zakup • {formatNumber(stats.zakupTotalPieces)} dona
                  </span>
                  <span className="px-3 py-1 rounded-xl bg-violet-700 text-white text-xs font-mono font-extrabold shadow-xs">
                    Umumiy summa: {formatMoney(stats.zakupTotalSum)}
                  </span>
                </div>
              </div>

              <div className="rounded-2xl border border-black bg-white overflow-hidden shadow-xs">
                <StickyTableWrapper maxHeightClassName="max-h-[68dvh] sm:max-h-[60vh]">
                  <table className="w-full min-w-[960px] text-left text-xs border-collapse">
                    <thead className="bg-rose-50 text-neutral-900 text-[11px] font-bold uppercase tracking-wide sticky top-0 z-20">
                      <tr>
                        <th className="py-3 px-2.5 w-11 text-center border-b-2 border-r border-black bg-rose-50">№</th>
                        <th className="py-3 px-3 w-28 border-b-2 border-r border-black bg-rose-50">Kirim sanasi</th>
                        <th className="sticky left-0 z-30 bg-rose-50 shadow-[2px_0_5px_-2px_rgba(0,0,0,0.22)] py-3 px-3 min-w-[170px] border-b-2 border-r border-black">Brend / Mahsulot nomi</th>
                        <th className="py-3 px-3 text-right border-b-2 border-r border-black">Miqdor</th>
                        <th className="py-3 px-3 text-right border-b-2 border-r border-black">Kirim narxi</th>
                        <th className="py-3 px-3 border-b-2 border-r border-black">Yetkazib beruvchi</th>
                        <th className="py-3 px-3 text-right border-b-2 border-r border-black">Jami summa</th>
                        <th className="py-3 px-3 border-b-2 border-r border-black">Kim kiritdi</th>
                        <th className="py-3 px-3 border-b-2 border-r border-black last:border-r-0">Izoh</th>
                        {(onUpdateZakupIntake || onDeleteZakupIntake) && (
                          <th className="py-3 px-3 w-28 text-center border-b-2 border-black">Amal</th>
                        )}
                      </tr>
                    </thead>
                    <tbody className="bg-white divide-y divide-black">
                      {filteredZakup.length === 0 ? (
                        <tr>
                          <td
                            colSpan={onUpdateZakupIntake || onDeleteZakupIntake ? 10 : 9}
                            className="py-10 text-center text-neutral-500 text-xs border-b border-black"
                          >
                            Tanlangan filtr va sana bo&apos;yicha zakup kirimlari topilmadi.
                          </td>
                        </tr>
                      ) : (
                        filteredZakup.map((z, idx) => {
                          const matchedWh = products.find((p) => p.id === z.warehouseProductId);
                          const isConfirming = confirmDeleteZakupId === z.id;
                          return (
                            <tr
                              key={z.id}
                              onClick={() => {
                                if (matchedWh) {
                                  setSelectedProductForHistory(matchedWh);
                                }
                              }}
                              className={`border-b border-black even:bg-neutral-50/70 hover:bg-violet-50/50 transition ${
                                matchedWh ? 'cursor-pointer' : ''
                              }`}
                            >
                              <td className="py-2.5 px-2.5 text-center font-mono text-neutral-500 border-b border-r border-black">
                                {idx + 1}
                              </td>
                              <td className="py-2.5 px-3 font-mono font-semibold text-neutral-800 whitespace-nowrap border-b border-r border-black">
                                {z.intakeDate || '-'}
                              </td>
                              <td
                                className={`sticky left-0 z-10 shadow-[2px_0_5px_-2px_rgba(0,0,0,0.16)] py-2.5 px-3 border-b border-r border-black ${
                                  idx % 2 === 1 ? 'bg-neutral-50' : 'bg-white'
                                }`}
                              >
                                <div className="font-bold text-neutral-900">
                                  {z.brand && z.brand !== 'Umumiy' ? (
                                    <span className="text-violet-800">{z.brand} — </span>
                                  ) : null}
                                  {z.productName}
                                </div>
                                {z.mark1 && (
                                  <div className="text-[10px] text-neutral-500 font-mono">
                                    Marka: {z.mark1}
                                  </div>
                                )}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono border-b border-r border-black">
                                <span className="font-extrabold text-violet-900">
                                  {formatNumber(z.quantity)} {z.unitLabel || 'dona'}
                                </span>
                                {z.totalPieces !== z.quantity && (
                                  <div className="text-[10px] text-neutral-500">
                                    ({formatNumber(z.totalPieces)} {z.pieceUnitName || 'dona'})
                                  </div>
                                )}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono font-semibold text-neutral-800 whitespace-nowrap border-b border-r border-black">
                                {formatMoney(z.purchasePrice)}
                                <span className="text-[10px] text-neutral-500 font-sans">
                                  {' '}
                                  / {z.unitLabel || 'dona'}
                                </span>
                              </td>
                              <td className="py-2.5 px-3 text-xs font-semibold text-violet-900 border-b border-r border-black">
                                {z.supplierName || <span className="text-neutral-400 font-normal">-</span>}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono font-extrabold text-violet-950 whitespace-nowrap border-b border-r border-black">
                                {formatMoney(z.totalSum)}
                              </td>
                              <td className="py-2.5 px-3 font-mono text-[11px] text-neutral-700 border-b border-r border-black">
                                @{z.createdBy || 'admin'}
                              </td>
                              <td
                                className={`py-2.5 px-3 text-[11px] text-neutral-600 max-w-[220px] truncate border-b border-black ${
                                  onUpdateZakupIntake || onDeleteZakupIntake ? 'border-r' : ''
                                }`}
                                title={z.note}
                              >
                                {z.note || '-'}
                              </td>
                              {(onUpdateZakupIntake || onDeleteZakupIntake) && (
                                <td
                                  className="py-2.5 px-2.5 text-center border-b border-black"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  {isConfirming && onDeleteZakupIntake ? (
                                    <div className="inline-flex items-center gap-1">
                                      <button
                                        type="button"
                                        disabled={!isOnline}
                                        title={!isOnline ? OFFLINE_READ_ONLY_MESSAGE : undefined}
                                        onClick={() => {
                                          if (guardOfflineMutation("Zakup yozuvini o'chirish")) return;
                                          onDeleteZakupIntake(z.id);
                                          setConfirmDeleteZakupId(null);
                                        }}
                                        className="px-2 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[10px] font-bold cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                                      >
                                        O&apos;chirish
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteZakupId(null)}
                                        className="px-2 py-1 rounded-lg bg-neutral-200 hover:bg-neutral-300 text-neutral-800 text-[10px] font-bold cursor-pointer"
                                      >
                                        Yo&apos;q
                                      </button>
                                    </div>
                                  ) : (
                                    <div className="inline-flex items-center justify-center gap-1">
                                      {onUpdateZakupIntake && (
                                        <button
                                          type="button"
                                          disabled={!isOnline}
                                          onClick={() => openZakupEditor(z)}
                                          className="p-1.5 rounded-lg text-violet-600 hover:text-violet-800 hover:bg-violet-50 transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                                          title={!isOnline ? OFFLINE_READ_ONLY_MESSAGE : 'Zakup yozuvini tahrirlash'}
                                        >
                                          <Edit3 className="w-3.5 h-3.5" />
                                        </button>
                                      )}
                                      {onDeleteZakupIntake && (
                                        <button
                                          type="button"
                                          disabled={!isOnline}
                                          onClick={() => {
                                            if (guardOfflineMutation("Zakup yozuvini o'chirish")) return;
                                            setConfirmDeleteZakupId(z.id);
                                          }}
                                          className="p-1.5 rounded-lg text-neutral-400 hover:text-rose-600 hover:bg-rose-50 transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                                          title={!isOnline ? OFFLINE_READ_ONLY_MESSAGE : "Zakup yozuvini o'chirish"}
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                        </button>
                                      )}
                                    </div>
                                  )}
                                </td>
                              )}
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                    {filteredZakup.length > 0 && (
                      <tfoot className="bg-violet-50 border-t-2 border-black font-bold text-xs">
                        <tr>
                          <td colSpan={3} className="py-3 px-3 text-right text-violet-950 uppercase border-r border-black">
                            UMUMIY JAMI ({filteredZakup.length} ta zakup):
                          </td>
                          <td className="py-3 px-3 text-right font-mono font-extrabold text-violet-950 whitespace-nowrap border-r border-black">
                            {formatNumber(stats.zakupTotalPieces)} dona
                          </td>
                          <td className="py-3 px-3 text-right text-neutral-500 border-r border-black">—</td>
                          <td className="py-3 px-3 text-neutral-500 border-r border-black">—</td>
                          <td className="py-3 px-3 text-right font-mono font-extrabold text-violet-950 text-sm whitespace-nowrap border-r border-black">
                            {formatMoney(stats.zakupTotalSum)}
                          </td>
                          <td colSpan={onUpdateZakupIntake || onDeleteZakupIntake ? 3 : 2}></td>
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </StickyTableWrapper>
              </div>
            </div>
          )}
        </div>
        </div>
      </div>

      {/* Zakup yozuvini barcha maydonlari bilan tahrirlash modali */}
      {editingZakup && editZakupContext && isOnline && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-150"
          onMouseDown={(e) => {
            editZakupBackdropMouseDownRef.current = e.target === e.currentTarget;
          }}
          onClick={(e) => {
            if (editZakupBackdropMouseDownRef.current && e.target === e.currentTarget) {
              setEditingZakup(null);
            }
            editZakupBackdropMouseDownRef.current = false;
          }}
        >
          <div
            className="w-full max-w-lg max-h-[92vh] bg-white rounded-3xl shadow-2xl border border-violet-200 overflow-hidden flex flex-col"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 bg-gradient-to-r from-violet-950 via-violet-900 to-indigo-950 text-white flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <h3 className="text-sm sm:text-base font-bold flex items-center gap-2">
                  <ShoppingBag className="w-4 h-4 text-violet-300 shrink-0" />
                  <span className="truncate">Zakup kirimini tahrirlash</span>
                </h3>
                <p className="text-[11px] text-violet-200 truncate mt-0.5">
                  {editingZakup.brand && editingZakup.brand !== 'Umumiy'
                    ? `${editingZakup.brand} — `
                    : ''}
                  {editingZakup.productName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingZakup(null)}
                className="w-8 h-8 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition cursor-pointer shrink-0"
                aria-label="Yopish"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveZakupEdit} className="p-5 space-y-4 overflow-y-auto flex-1">
              {editZakupError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                  <span>{editZakupError}</span>
                </div>
              )}

              {/* O'lchov birligi tanlash */}
              {editZakupContext.hasPackage && (
                <div>
                  <label className="block text-[11px] font-bold text-neutral-700 uppercase tracking-wide mb-1.5">
                    O&apos;lchov birligi
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setEditZakupUnitType('package');
                        setEditZakupError('');
                      }}
                      className={`px-3 py-2 rounded-xl text-xs font-bold border transition cursor-pointer ${
                        editZakupContext.effectiveUnitType === 'package'
                          ? 'bg-violet-700 text-white border-violet-700 shadow-xs'
                          : 'bg-white text-neutral-700 border-neutral-300 hover:bg-violet-50'
                      }`}
                    >
                      {editZakupContext.pkgName} ({editZakupContext.piecesPerPkg} {editZakupContext.pieceName})
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditZakupUnitType('piece');
                        setEditZakupError('');
                      }}
                      className={`px-3 py-2 rounded-xl text-xs font-bold border transition cursor-pointer ${
                        editZakupContext.effectiveUnitType === 'piece'
                          ? 'bg-violet-700 text-white border-violet-700 shadow-xs'
                          : 'bg-white text-neutral-700 border-neutral-300 hover:bg-violet-50'
                      }`}
                    >
                      {editZakupContext.pieceName}
                    </button>
                  </div>
                </div>
              )}

              {/* Miqdor va Kirim narxi */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-neutral-700 uppercase tracking-wide mb-1">
                    Miqdor ({editZakupContext.selectedUnitLabel})
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={editZakupQtyStr}
                    onChange={(e) => {
                      setEditZakupQtyStr(sanitizeDecimalInputStr(e.target.value, { maxDecimals: 2 }));
                      setEditZakupError('');
                    }}
                    placeholder="Masalan: 10"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-violet-300 bg-white text-sm font-mono font-bold text-neutral-900 focus:outline-none focus:ring-2 focus:ring-violet-500/25 focus:border-violet-600"
                    autoFocus
                  />
                  {editZakupContext.effectiveUnitType === 'package' && editZakupContext.validQty > 0 && (
                    <div className="text-[11px] text-violet-700 font-semibold mt-1 font-mono">
                      = {formatNumber(editZakupContext.newTotalPieces)} {editZakupContext.pieceName}
                    </div>
                  )}
                </div>

                <div>
                  <div className="flex items-center justify-between gap-1 mb-1">
                    <label className="block text-[11px] font-bold text-neutral-700 uppercase tracking-wide">
                      Kirim narxi (1 {editZakupContext.selectedUnitLabel})
                    </label>
                    {editZakupContext.latestPrice > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditZakupPriceStr(String(editZakupContext.latestPrice));
                          setEditZakupError('');
                        }}
                        className="text-[10px] font-bold text-violet-700 hover:text-violet-900 underline cursor-pointer whitespace-nowrap"
                      >
                        Oxirgi: {formatMoney(editZakupContext.latestPrice)}
                      </button>
                    )}
                  </div>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={editZakupPriceStr}
                    onChange={(e) => {
                      setEditZakupPriceStr(sanitizeDecimalInputStr(e.target.value, { maxDecimals: 2 }));
                      setEditZakupError('');
                    }}
                    placeholder={
                      editZakupContext.latestPrice > 0
                        ? `Oxirgi: ${editZakupContext.latestPrice}`
                        : 'Masalan: 12.5'
                    }
                    className="w-full px-3.5 py-2.5 rounded-xl border border-violet-300 bg-white text-sm font-mono font-bold text-neutral-900 focus:outline-none focus:ring-2 focus:ring-violet-500/25 focus:border-violet-600"
                  />
                  {editZakupContext.latestPrice > 0 && (
                    <div className="text-[10px] text-neutral-500 mt-1">
                      Eng oxirgi kirim narxi: <span className="font-mono font-bold text-violet-800">{formatMoney(editZakupContext.latestPrice)}</span> / {editZakupContext.selectedUnitLabel}
                    </div>
                  )}
                </div>
              </div>

              {/* Yetkazib beruvchi (oldingilaridan tanlash yoki yangi yozish) */}
              <div className="relative">
                <label className="block text-[11px] font-bold text-neutral-700 uppercase tracking-wide mb-1">
                  Yetkazib beruvchi
                </label>
                <div className="flex items-center gap-1.5">
                  <div className="relative flex-1">
                    <Truck className="w-4 h-4 text-violet-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={editZakupSupplier}
                      onFocus={() => {
                        if (existingSuppliers.length > 0) setShowEditZakupSupplierList(true);
                      }}
                      onChange={(e) => {
                        setEditZakupSupplier(sanitizeTextSafe(e.target.value, 160));
                        setEditZakupError('');
                      }}
                      placeholder="Yetkazib beruvchi nomi..."
                      className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-violet-300 bg-white text-xs sm:text-sm font-semibold text-neutral-900 focus:outline-none focus:ring-2 focus:ring-violet-500/25 focus:border-violet-600"
                    />
                  </div>
                  {existingSuppliers.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowEditZakupSupplierList((prev) => !prev)}
                      className="px-2.5 py-2.5 rounded-xl border border-violet-300 bg-violet-50 hover:bg-violet-100 text-violet-800 transition cursor-pointer shrink-0"
                      title="Oldingi yetkazib beruvchilardan tanlash"
                    >
                      <ChevronDown className="w-4 h-4" />
                    </button>
                  )}
                </div>
                {showEditZakupSupplierList && existingSuppliers.length > 0 && (
                  <div className="mt-1.5 max-h-36 overflow-y-auto rounded-xl border border-violet-200 bg-white shadow-lg divide-y divide-neutral-100">
                    {existingSuppliers.map((sup) => {
                      const isSel = sup.toLowerCase() === editZakupSupplier.trim().toLowerCase();
                      return (
                        <button
                          key={sup}
                          type="button"
                          onClick={() => {
                            setEditZakupSupplier(sup);
                            setShowEditZakupSupplierList(false);
                          }}
                          className={`w-full px-3 py-2 text-left text-xs font-semibold flex items-center justify-between hover:bg-violet-50 transition cursor-pointer ${
                            isSel ? 'bg-violet-50 text-violet-900' : 'text-neutral-800'
                          }`}
                        >
                          <span>{sup}</span>
                          {isSel && <Check className="w-3.5 h-3.5 text-violet-700" />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Kirim sanasi va Izoh */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-neutral-700 uppercase tracking-wide mb-1">
                    Kirim sanasi
                  </label>
                  <input
                    type="date"
                    value={editZakupDate}
                    max={todayYmd}
                    onChange={(e) => {
                      setEditZakupDate(e.target.value);
                      setEditZakupError('');
                    }}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-violet-300 bg-white text-xs sm:text-sm font-mono font-semibold text-neutral-900 focus:outline-none focus:ring-2 focus:ring-violet-500/25 focus:border-violet-600"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-neutral-700 uppercase tracking-wide mb-1">
                    Izoh (ixtiyoriy)
                  </label>
                  <input
                    type="text"
                    value={editZakupNote}
                    onChange={(e) => setEditZakupNote(sanitizeTextSafe(e.target.value, 500))}
                    placeholder="Kirim izohi..."
                    className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-300 bg-white text-xs sm:text-sm text-neutral-900 focus:outline-none focus:ring-2 focus:ring-violet-500/25 focus:border-violet-600"
                  />
                </div>
              </div>

              {/* Jonli hisob-kitob va Ombor qoldig'i o'zgarishi */}
              <div className="rounded-2xl bg-violet-50/80 border border-violet-200 p-3.5 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-neutral-600 font-medium">Jami zakup summasi:</span>
                  <div className="font-mono font-bold text-violet-950 text-right tabular-nums">
                    <span className="text-neutral-400 line-through mr-1.5 text-[11px]">
                      {formatMoney(editZakupContext.oldTotalSum)}
                    </span>
                    <span className="text-sm">{formatMoney(editZakupContext.newTotalSum)}</span>
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-neutral-600 font-medium">Kirim miqdori (dona):</span>
                  <div className="font-mono font-bold text-neutral-900 tabular-nums">
                    <span className="text-neutral-400 line-through mr-1.5 text-[11px]">
                      {formatNumber(editZakupContext.oldTotalPieces)}
                    </span>
                    <span>
                      {formatNumber(editZakupContext.newTotalPieces)} {editZakupContext.pieceName}
                    </span>
                  </div>
                </div>
                {editZakupContext.previewWhPieces !== null && editZakupContext.currentWhPieces !== null && (
                  <div className="pt-1.5 border-t border-violet-200/80 flex items-center justify-between gap-2">
                    <span className="text-neutral-700 font-semibold">Ombordagi qoldiq:</span>
                    <div className="font-mono font-extrabold text-emerald-700 tabular-nums">
                      <span className="text-neutral-400 font-normal mr-1.5">
                        {formatNumber(editZakupContext.currentWhPieces)} →
                      </span>
                      <span>
                        {formatNumber(editZakupContext.previewWhPieces)} {editZakupContext.pieceName}
                      </span>
                    </div>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setEditingZakup(null)}
                  className="px-4 py-2.5 rounded-xl bg-neutral-100 hover:bg-neutral-200 text-neutral-700 text-xs font-bold transition cursor-pointer"
                >
                  Bekor qilish
                </button>
                <button
                  type="submit"
                  className="flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-xs font-bold shadow-sm transition cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>Saqlash</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Product Detail / Chronology Modal on row click */}
      {selectedProductForHistory && (
        <ProductDeliveryHistoryModal
          isOpen={!!selectedProductForHistory}
          onClose={() => setSelectedProductForHistory(null)}
          product={selectedProductForHistory}
          dailyPlans={dailyPlans}
          clients={clients}
          userRole="admin"
        />
      )}
    </div>
  );
};
