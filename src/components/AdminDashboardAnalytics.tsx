import React, { useState, useMemo, useDeferredValue, useEffect } from 'react';
import { WarehouseProduct, Client, DailyPlanItem, SystemLog, DailyPlanChangeRecord } from '../types';
import { storageService, getPlanDateKey, getClosedDateKey, toLocalDateKey } from '../services/storage';
import { getLocalSystemLogs } from '../services/firebase';
import {
  formatNumber,
  formatMoney,
  formatDate,
  formatDateDMY,
  getAgentDisplayName,
  formatWarehouseStock,
  calculateProfitMargin,
  getClientLogNetDelta,
  getAssignableAgents,
  getClientAssignedAgentAtTime,
} from '../utils/format';
import { parseLegacyAddress } from '../utils/location';
import { sanitizeDecimalInputStr, sanitizeIntegerInputStr } from '../utils/inputSanitizers';
import { exportWarehouseToExcel } from '../utils/exportWarehouseExcel';
import {
  exportClientsAnnualToExcel,
  ClientAnnualData,
  ClientMonthlyBalance,
  ClientMonthlyPaymentDetail,
} from '../utils/exportClientsAnnualExcel';
import {
  exportClientProductsAnnualToExcel,
  ClientProductAnnualItem,
  MonthlyProductDeliveryData,
  Block3ProductDetailItem,
  Block3DebtPaymentDetailItem,
} from '../utils/exportClientProductsAnnualExcel';
import {
  exportAgentActionsToExcel,
  ActionExportItem,
} from '../utils/exportAgentActionsExcel';
import {
  exportUzsConversionsToExcel,
  UzsConversionAnalyticsItem,
} from '../utils/exportUzsConversionsExcel';
import {
  exportClientDailyActionsMatrixToExcel,
  ClientDailyMatrixRow,
} from '../utils/exportClientDailyActionsMatrixExcel';
import {
  exportProductActivityToExcel,
  ProductActivityExportRow,
} from '../utils/exportProductActivityExcel';
import {
  exportClientActivityToExcel,
  ClientActivityExportRow,
} from '../utils/exportClientActivityExcel';
import { StickyTableWrapper } from './StickyTableWrapper';
import { ProductDeliveryHistoryModal } from './ProductDeliveryHistoryModal';
import { buildWarehouseChronologyMap, ProductChronologyResult } from '../utils/warehouseChronology';
import { requestExportVariant } from '../utils/exportVariantPrompt';
import { ProductNameVariant, resolveRawProductNameByVariant } from '../utils/productNameVariant';
import { matchesWarehouseProductSearch } from '../utils/searchMatch';
import {
  Package,
  History,
  Search,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  ArrowRight,
  Download,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  X,
  RotateCcw,
  Users,
  Calendar,
  Layers,
  ShoppingBag,
  Phone,
  MapPin,
  CreditCard,
  Receipt,
  Activity,
  PhoneCall,
  Check,
  ChevronDown,
  ChevronUp,
  ChevronLeft,
  ChevronRight,
  Trash2,
  TrendingUp,
  Calculator,
  Coins,
  Eye,
  EyeOff,
  FileEdit,
  ShieldAlert,
  Globe,
  Cpu,
  Clock,
  SlidersHorizontal,
} from 'lucide-react';

const ANALYTICS_UZ_NUM_FMT = new Intl.NumberFormat('uz-UZ');

interface Props {
  clients?: Client[];
  dailyPlans?: DailyPlanItem[];
  warehouseProducts?: WarehouseProduct[];
  systemLogs?: SystemLog[];
  onDeleteWarehouseProduct?: (id: string) => void;
  forcedBlockView?: 'block1' | 'block2' | 'block3' | 'block4' | 'block5' | 'block6' | 'block7' | 'block8' | 'block9';
  userRole?: 'admin' | 'agent';
}

type StockSortMode = 'none' | 'desc' | 'asc';
type StockStatusFilter = 'all' | 'in_stock' | 'low_stock' | 'out_of_stock';

type ClientSortMode = 'debt_desc' | 'debt_asc' | 'adv_desc' | 'adv_asc' | 'name_asc';
type ClientBalanceFilter = 'all' | 'debtors' | 'creditors' | 'zero';

type ProductDeliverySortMode =
  | 'qty_desc'
  | 'qty_asc'
  | 'sum_desc'
  | 'sum_asc'
  | 'credit_desc'
  | 'paid_desc'
  | 'name_asc';

type ActionFilterType = 'all' | 'telefon qilindi' | 'joyiga borildi' | 'telefon qilindi + joyiga borildi';
interface ActionProductEntryRef {
  warehouseId?: string;
  name: string;
  quantity: number;
  unit: string;
}
type AnalyticsActionItem = ActionExportItem & {
  clientId?: string;
  dateStr?: string;
  deliveredEntries?: ActionProductEntryRef[];
  returnedEntries?: ActionProductEntryRef[];
};

const MONTH_NAMES = [
  'Yanvar',
  'Fevral',
  'Mart',
  'Aprel',
  'May',
  'Iyun',
  'Iyul',
  'Avgust',
  'Sentabr',
  'Oktabr',
  'Noyabr',
  'Dekabr',
];

function resolveAnalyticsMacAddress(userId?: string, ipAddress?: string, explicitMac?: string): string {
  if (explicitMac && explicitMac.trim()) return explicitMac.trim().toUpperCase();
  const seed = `${userId || 'user'}|${ipAddress || '192.168.1.104'}`;
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const u = h >>> 0;
  const b0 = ((u & 0xfc) | 0x02) & 0xff;
  const b1 = (u >>> 8) & 0xff;
  const b2 = (u >>> 16) & 0xff;
  const b3 = (u >>> 24) & 0xff;
  const b4 = (b0 ^ b2) & 0xff;
  const b5 = (b1 ^ b3) & 0xff;
  const hex = (n: number) => n.toString(16).toUpperCase().padStart(2, '0');
  return [hex(b0), hex(b1), hex(b2), hex(b3), hex(b4), hex(b5)].join(':');
}

export const AdminDashboardAnalytics: React.FC<Props> = ({
  clients: propClients,
  dailyPlans: propPlans,
  warehouseProducts: propProducts,
  systemLogs: propSystemLogs,
  onDeleteWarehouseProduct,
  forcedBlockView,
  userRole = 'admin',
}) => {
  const isAgent = userRole === 'agent';
  // Navigation between blocks: 'block1' | 'block2' | 'block3' | 'block4' | 'block5' | 'block6' | 'block7' | 'block8' | 'block9'
  const [activeBlockView, setActiveBlockView] = useState<
    'block1' | 'block2' | 'block3' | 'block4' | 'block5' | 'block6' | 'block7' | 'block8' | 'block9'
  >(forcedBlockView || 'block1');
  const effectiveBlockView = forcedBlockView || activeBlockView;

  const toLocalYMD = (raw?: string | Date | null, fallback = ''): string => {
    if (!raw) return fallback;
    if (raw instanceof Date) {
      if (isNaN(raw.getTime())) return fallback;
      return `${raw.getFullYear()}-${String(raw.getMonth() + 1).padStart(2, '0')}-${String(raw.getDate()).padStart(2, '0')}`;
    }
    const trimmed = String(raw).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
    const d = new Date(trimmed);
    if (!isNaN(d.getTime())) {
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }
    return trimmed.length >= 10 ? trimmed.slice(0, 10) : fallback;
  };

  const alignTimestampToDateStr = (ts: string, targetDateStr: string): string => {
    if (!targetDateStr || !/^\d{4}-\d{2}-\d{2}$/.test(targetDateStr)) return ts;
    if (ts && toLocalYMD(ts) === targetDateStr) return ts;
    const [y, m, d] = targetDateStr.split('-').map(Number);
    const orig = ts ? new Date(ts) : null;
    const hours = orig && !isNaN(orig.getTime()) ? orig.getHours() : 12;
    const mins = orig && !isNaN(orig.getTime()) ? orig.getMinutes() : 0;
    const secs = orig && !isNaN(orig.getTime()) ? orig.getSeconds() : 0;
    const dt = new Date(y, m - 1, d, hours, mins, secs);
    return isNaN(dt.getTime()) ? `${targetDateStr}T12:00:00.000Z` : dt.toISOString();
  };

  // =========================================================================
  // 1-BLOK DATA & STATES (Ombordagi mahsulotlar soni tahliliy jadvali)
  // =========================================================================
  const [internalProducts, setInternalProducts] = useState<WarehouseProduct[]>(() =>
    propProducts !== undefined ? propProducts : storageService.getWarehouseProducts()
  );

  React.useEffect(() => {
    if (propProducts !== undefined) {
      setInternalProducts(propProducts);
    } else {
      setInternalProducts(storageService.getWarehouseProducts());
    }
  }, [propProducts]);

  const [stockSearch, setStockSearch] = useState('');
  const deferredStockSearch = useDeferredValue(stockSearch);
  const [selectedBrand, setSelectedBrand] = useState<string>('all');
  const [selectedType, setSelectedType] = useState<string>('all');
  const [stockSortMode, setStockSortMode] = useState<StockSortMode>('desc');
  const [stockStatusFilter, setStockStatusFilter] = useState<StockStatusFilter>('all');
  const [isExportingStock, setIsExportingStock] = useState(false);
  const [showBlock1Prices, setShowBlock1Prices] = useState(false);
  const [block1Page, setBlock1Page] = useState<number>(1);
  const [block1PageSize, setBlock1PageSize] = useState<number | 'all'>(50);
  const [confirmDeleteWarehouseProduct, setConfirmDeleteWarehouseProduct] = useState<WarehouseProduct | null>(null);
  const [historyProduct, setHistoryProduct] = useState<WarehouseProduct | null>(null);
  const [block1SnapshotDate, setBlock1SnapshotDate] = useState<string>('');

  const block1ChronologyMap = useMemo(() => {
    if (effectiveBlockView !== 'block1') return new Map<string, ProductChronologyResult>();
    const plansForChron = propPlans !== undefined ? propPlans : storageService.getDailyPlans();
    const clientsForChron = propClients !== undefined ? propClients : storageService.getClients();
    return buildWarehouseChronologyMap(internalProducts, plansForChron, clientsForChron);
  }, [effectiveBlockView, internalProducts, propPlans, propClients]);

  const getBlock1EffectivePieces = (p: WarehouseProduct): number => {
    const chron = block1ChronologyMap.get(p.id);
    if (!block1SnapshotDate) return chron ? chron.currentPieces : p.totalPieces || 0;
    return chron ? chron.getStockAtDate(block1SnapshotDate).pieces : p.totalPieces || 0;
  };

  const uniqueBrands = useMemo(() => {
    const set = new Set<string>();
    internalProducts.forEach((p) => {
      if (p.brand && p.brand.trim()) set.add(p.brand.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'uz'));
  }, [internalProducts]);

  const uniqueTypes = useMemo(() => {
    const set = new Set<string>();
    internalProducts.forEach((p) => {
      if (p.packageUnitName && p.packageUnitName.trim()) set.add(p.packageUnitName.trim());
      if (p.baseUnit && p.baseUnit.trim()) set.add(p.baseUnit.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'uz'));
  }, [internalProducts]);

  const filteredProducts = useMemo(() => {
    if (effectiveBlockView !== 'block1') return [];
    let list = internalProducts.filter((p) => {
      if (deferredStockSearch.trim()) {
        const q = deferredStockSearch.toLowerCase().trim();
        const matchesName = (p.name || '').toLowerCase().includes(q);
        const matchesBrand = (p.brand || '').toLowerCase().includes(q);
        const matchesMarks = [p.mark1, p.mark2, ...(p.extraMarks || [])]
          .filter(Boolean)
          .some((m) => m.toLowerCase().includes(q));
        const matchesUnit = [p.baseUnit, p.packageUnitName, p.pieceUnitName]
          .filter(Boolean)
          .some((u) => u.toLowerCase().includes(q));

        if (!matchesName && !matchesBrand && !matchesMarks && !matchesUnit) {
          return false;
        }
      }

      if (selectedBrand !== 'all' && (p.brand || '').toLowerCase() !== selectedBrand.toLowerCase()) {
        return false;
      }

      if (selectedType !== 'all') {
        const target = selectedType.toLowerCase();
        const matchesType =
          (p.packageUnitName || '').toLowerCase() === target ||
          (p.baseUnit || '').toLowerCase() === target ||
          (p.pieceUnitName || '').toLowerCase() === target;
        if (!matchesType) return false;
      }

      const pieces = getBlock1EffectivePieces(p);
      if (stockStatusFilter === 'in_stock' && pieces <= 0) return false;
      if (stockStatusFilter === 'low_stock' && (pieces <= 0 || pieces > 10)) return false;
      if (stockStatusFilter === 'out_of_stock' && pieces > 0) return false;

      return true;
    });

    if (stockSortMode === 'desc') {
      list.sort((a, b) => getBlock1EffectivePieces(b) - getBlock1EffectivePieces(a));
    } else if (stockSortMode === 'asc') {
      list.sort((a, b) => getBlock1EffectivePieces(a) - getBlock1EffectivePieces(b));
    }

    return list;
  }, [
    effectiveBlockView,
    internalProducts,
    deferredStockSearch,
    selectedBrand,
    selectedType,
    stockStatusFilter,
    stockSortMode,
    block1SnapshotDate,
    block1ChronologyMap,
  ]);

  useEffect(() => {
    setBlock1Page(1);
  }, [deferredStockSearch, selectedBrand, selectedType, stockStatusFilter, stockSortMode, block1PageSize, block1SnapshotDate]);

  const block1TotalPages = block1PageSize === 'all' ? 1 : Math.max(1, Math.ceil(filteredProducts.length / block1PageSize));
  const safeBlock1Page = Math.min(block1Page, block1TotalPages);
  const visibleBlock1Products = useMemo(() => {
    if (block1PageSize === 'all') return filteredProducts;
    const start = (safeBlock1Page - 1) * block1PageSize;
    return filteredProducts.slice(start, start + block1PageSize);
  }, [filteredProducts, block1PageSize, safeBlock1Page]);

  const stockStats = useMemo(() => {
    if (effectiveBlockView !== 'block1') {
      return {
        totalProducts: internalProducts.length,
        totalPieces: 0,
        totalInitialPieces: 0,
        lowStockCount: 0,
        outOfStockCount: 0,
      };
    }
    let totalPieces = 0;
    let totalInitialPieces = 0;
    let lowStockCount = 0;
    let outOfStockCount = 0;

    internalProducts.forEach((p) => {
      const pcs = getBlock1EffectivePieces(p);
      const chron = block1ChronologyMap.get(p.id);
      totalPieces += pcs;
      totalInitialPieces += chron ? chron.initialPieces : p.initialTotalPieces || p.totalPieces || 0;
      if (pcs <= 0) {
        outOfStockCount++;
      } else if (pcs <= 10) {
        lowStockCount++;
      }
    });

    return {
      totalProducts: internalProducts.length,
      totalPieces,
      totalInitialPieces,
      lowStockCount,
      outOfStockCount,
    };
  }, [effectiveBlockView, internalProducts, block1SnapshotDate, block1ChronologyMap]);

  const handleExportStockExcel = async () => {
    const variant = await requestExportVariant({ actionLabel: 'Ombor qoldig‘i (Excel)' });
    if (!variant) return;
    try {
      setIsExportingStock(true);
      const filterLabel = [
        selectedBrand !== 'all' ? `Brend: ${selectedBrand}` : null,
        selectedType !== 'all' ? `Tur: ${selectedType}` : null,
      ]
        .filter(Boolean)
        .join(', ') || "Barcha mahsulotlar";

      await exportWarehouseToExcel(filteredProducts, filterLabel, showBlock1Prices, variant);
    } catch (err) {
      console.error("Stock Excel export error:", err);
    } finally {
      setIsExportingStock(false);
    }
  };

  // =========================================================================
  // 2-BLOK DATA & STATES (Mijozlar 1 yillik oylik qarzdorlik va haqdorlik)
  // =========================================================================
  const [internalClients, setInternalClients] = useState<Client[]>(() =>
    propClients !== undefined ? propClients : storageService.getClients()
  );

  React.useEffect(() => {
    if (propClients !== undefined) {
      setInternalClients(propClients);
    } else {
      setInternalClients(storageService.getClients());
    }
  }, [propClients]);

  const internalPlans = useMemo(() => {
    return propPlans !== undefined ? propPlans : storageService.getDailyPlans();
  }, [propPlans]);

  // Index internalPlans by clientId in O(M) so Block 2 & Block 3 run in O(N + M)
  const internalPlansByClientMap = useMemo(() => {
    const map = new Map<string, DailyPlanItem[]>();
    for (let i = 0; i < internalPlans.length; i++) {
      const p = internalPlans[i];
      const existing = map.get(p.clientId);
      if (existing) {
        existing.push(p);
      } else {
        map.set(p.clientId, [p]);
      }
    }
    return map;
  }, [internalPlans]);

  const [clientSearch, setClientSearch] = useState('');
  const deferredClientSearch = useDeferredValue(clientSearch);
  const [selectedRegion, setSelectedRegion] = useState<string>('all');
  const [selectedDistrict, setSelectedDistrict] = useState<string>('all');
  const [selectedClientCreator, setSelectedClientCreator] = useState<string>('all');
  const [selectedYear, setSelectedYear] = useState<number>(2026);
  const [selectedClientMonth, setSelectedClientMonth] = useState<number | 'all'>('all');
  const [b2StartDate, setB2StartDate] = useState<string>('');
  const [b2EndDate, setB2EndDate] = useState<string>('');
  const [b2DateCalcMode, setB2DateCalcMode] = useState<'snapshot' | 'period_activity'>('snapshot');
  const [minDebtFilter, setMinDebtFilter] = useState<string>('');
  const [maxDebtFilter, setMaxDebtFilter] = useState<string>('');
  const [clientSortMode, setClientSortMode] = useState<ClientSortMode>('debt_desc');
  const [clientBalanceFilter, setClientBalanceFilter] = useState<ClientBalanceFilter>('all');
  const [isExportingClients, setIsExportingClients] = useState(false);
  const [block2Page, setBlock2Page] = useState<number>(1);
  const [block2PageSize, setBlock2PageSize] = useState<number | 'all'>(50);
  const [selectedB2PaymentDetail, setSelectedB2PaymentDetail] = useState<{
    client: Client;
    monthNumber: number;
    monthName: string;
    months: ClientMonthlyBalance[];
  } | null>(null);

  const isB2DateActive = Boolean(b2StartDate || b2EndDate);

  const applyB2QuickDate = (preset: 'all' | 'today' | 'yesterday' | 'thisMonth') => {
    const now = new Date();
    const todayStr = toLocalYMD(now);
    if (preset === 'all') {
      setB2StartDate('');
      setB2EndDate('');
    } else if (preset === 'today') {
      setB2StartDate(todayStr);
      setB2EndDate(todayStr);
    } else if (preset === 'yesterday') {
      const y = new Date(now);
      y.setDate(now.getDate() - 1);
      const yStr = toLocalYMD(y);
      setB2StartDate(yStr);
      setB2EndDate(yStr);
    } else if (preset === 'thisMonth') {
      const firstStr = `${todayStr.slice(0, 8)}01`;
      setB2StartDate(firstStr);
      setB2EndDate(todayStr);
    }
  };

  // Pre-compute per-client balance for Block 2 based on b2StartDate / b2EndDate
  const clientB2BalanceMap = useMemo(() => {
    const map = new Map<string, { debt: number; advance: number; hadActivityInPeriod: boolean }>();
    if (effectiveBlockView !== 'block2') return map;
    const startStr = b2StartDate || '';
    const endStr = b2EndDate || b2StartDate || '';

    for (let i = 0; i < internalClients.length; i++) {
      const c = internalClients[i];
      if (!isB2DateActive) {
        map.set(c.id, {
          debt: Math.max(0, Math.round((c.currentDebt || 0) * 100) / 100),
          advance: Math.max(0, Math.round((c.currentAdvance || 0) * 100) / 100),
          hadActivityInPeriod: true,
        });
        continue;
      }

      const logs = c.logs || [];
      let hadActivityInPeriod = false;

      if (b2DateCalcMode === 'period_activity') {
        let addedDebt = 0;
        let paidOrReduced = 0;
        for (let j = 0; j < logs.length; j++) {
          const log = logs[j];
          const logDate = (log.timestamp || '').slice(0, 10);
          if (!logDate) continue;
          if (startStr && logDate < startStr) continue;
          if (endStr && logDate > endStr) continue;
          hadActivityInPeriod = true;
          const amt = Number(log.amountChanged) || 0;
          if (log.type === 'product_added') {
            addedDebt += amt;
          } else if (log.type === 'payment') {
            paidOrReduced += amt;
          }
        }
        map.set(c.id, {
          debt: Math.max(0, Math.round(addedDebt * 100) / 100),
          advance: Math.max(0, Math.round(paidOrReduced * 100) / 100),
          hadActivityInPeriod,
        });
      } else {
        // 'snapshot': balance as of end of endStr
        const createdDate = (c.createdAt || '').slice(0, 10);
        if (endStr && createdDate && createdDate > endStr && logs.length === 0) {
          map.set(c.id, { debt: 0, advance: 0, hadActivityInPeriod: false });
          continue;
        }
        let netAtEnd = (c.currentDebt || 0) - (c.currentAdvance || 0);
        for (let j = 0; j < logs.length; j++) {
          const log = logs[j];
          const logDate = (log.timestamp || '').slice(0, 10);
          if (!logDate) continue;
          if ((!startStr || logDate >= startStr) && (!endStr || logDate <= endStr)) {
            hadActivityInPeriod = true;
          }
          if (endStr && logDate > endStr) {
            const delta = getClientLogNetDelta(log);
            if (delta !== 0) {
              netAtEnd = Math.round((netAtEnd - delta) * 100) / 100;
            }
          }
        }
        const debt = netAtEnd > 0.005 ? Math.round(netAtEnd * 100) / 100 : 0;
        const advance = netAtEnd < -0.005 ? Math.round(Math.abs(netAtEnd) * 100) / 100 : 0;
        map.set(c.id, { debt, advance, hadActivityInPeriod });
      }
    }
    return map;
  }, [effectiveBlockView, internalClients, isB2DateActive, b2StartDate, b2EndDate, b2DateCalcMode]);

  // Pre-compute global balance counts for Block 2 filter buttons in a single O(N) pass
  const globalClientBalanceCounts = useMemo(() => {
    let debtors = 0;
    let creditors = 0;
    let zero = 0;
    for (let i = 0; i < internalClients.length; i++) {
      const c = internalClients[i];
      const bal = clientB2BalanceMap.get(c.id);
      const d = bal ? bal.debt : c.currentDebt || 0;
      const a = bal ? bal.advance : c.currentAdvance || 0;
      if (d > 0) debtors++;
      if (a > 0) creditors++;
      if (d === 0 && a === 0) zero++;
    }
    return { debtors, creditors, zero };
  }, [internalClients, clientB2BalanceMap]);

  // O(1) lookup map of internalClients by ID
  const internalClientsMap = useMemo(() => {
    const map = new Map<string, Client>();
    for (let i = 0; i < internalClients.length; i++) {
      map.set(internalClients[i].id, internalClients[i]);
    }
    return map;
  }, [internalClients]);

  const uniqueRegions = useMemo(() => {
    const set = new Set<string>();
    internalClients.forEach((c) => {
      const reg = c.region?.trim() || parseLegacyAddress(c.address).region;
      if (reg) set.add(reg);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'uz'));
  }, [internalClients]);

  const uniqueDistricts = useMemo(() => {
    const set = new Set<string>();
    internalClients.forEach((c) => {
      const reg = c.region?.trim() || parseLegacyAddress(c.address).region;
      const dist = c.district?.trim() || parseLegacyAddress(c.address).district;
      if (dist) {
        if (selectedRegion === 'all' || reg.toLowerCase() === selectedRegion.toLowerCase()) {
          set.add(dist);
        }
      }
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'uz'));
  }, [internalClients, selectedRegion]);

  const uniqueClientCreators = useMemo(() => {
    const set = new Set<string>();
    internalClients.forEach((c) => {
      set.add((c.createdBy || 'adminc').trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'uz'));
  }, [internalClients]);

  const isBlock2FilterActive =
    clientSearch.trim() !== '' ||
    selectedRegion !== 'all' ||
    selectedDistrict !== 'all' ||
    selectedClientCreator !== 'all' ||
    clientBalanceFilter !== 'all' ||
    selectedClientMonth !== 'all' ||
    b2StartDate !== '' ||
    b2EndDate !== '' ||
    minDebtFilter.trim() !== '' ||
    maxDebtFilter.trim() !== '';

  const resetBlock2Filters = () => {
    setClientSearch('');
    setSelectedRegion('all');
    setSelectedDistrict('all');
    setSelectedClientCreator('all');
    setClientBalanceFilter('all');
    setSelectedClientMonth('all');
    setB2StartDate('');
    setB2EndDate('');
    setMinDebtFilter('');
    setMaxDebtFilter('');
    setClientSortMode('debt_desc');
  };

  const computeClientMonthlyBalances = (client: Client, year: number): ClientMonthlyBalance[] => {
    const round2 = (n: number) => Math.round((n || 0) * 100) / 100;
    const formatMethodLabel = (raw?: string): string => {
      if (!raw) return 'Naqd';
      const v = raw.toLowerCase();
      if (v === 'naqd' || v === 'naqd_som') return "Naqd so'm";
      if (v === 'naqd_valyuta') return 'Naqd dollar ($)';
      if (v === 'bank' || v === 'bank_otkazma') return "Bank o'tkazma";
      if (v === 'karta' || v === 'karta_otkazma') return "Karta o'tkazma";
      if (v === 'qr' || v === 'qr_otkazma') return "QR o'tkazma";
      return raw;
    };

    const result: ClientMonthlyBalance[] = [];
    for (let m = 0; m < 12; m++) {
      result.push({
        month: m + 1,
        monthName: MONTH_NAMES[m],
        debt: 0,
        advance: 0,
        creditProductQty: 0,
        creditProductSum: 0,
        paidProductQty: 0,
        paidProductSum: 0,
        plainPaymentSum: 0,
        totalPaymentCombined: 0,
        paymentDetails: [],
      });
    }

    const clientPlans = internalPlansByClientMap.get(client.id) || [];
    let paySeq = 0;

    clientPlans.forEach((plan) => {
      const actions =
        plan.actionsHistory && plan.actionsHistory.length > 0
          ? plan.actionsHistory
          : [
              {
                timestamp: plan.completedAt || plan.createdAt,
                author: plan.lastExecutedBy || plan.agentUsername,
                reportNote: plan.reportNote,
                productsDelivered: plan.productsDelivered,
                deliveryPayment: plan.deliveryPayment,
                financialAction: plan.financialAction,
              },
            ];

      actions.forEach((act) => {
        const timeStr = act.timestamp || plan.completedAt || plan.createdAt;
        if (!timeStr || !timeStr.startsWith(String(year))) return;
        const mIdx = parseInt(timeStr.slice(5, 7), 10) - 1;
        if (mIdx < 0 || mIdx > 11) return;

        const mObj = result[mIdx];
        const actAuthor = act.author || plan.lastExecutedBy || plan.agentUsername || 'adminc';

        if (act.productsDelivered && act.productsDelivered.length > 0) {
          let totalQty = 0;
          let totalAmount = 0;
          const summaryParts: string[] = [];

          act.productsDelivered.forEach((p) => {
            const q = p.quantity || 0;
            const s = p.totalPrice || q * (p.unitPrice || 0);
            totalQty += q;
            totalAmount += s;
            summaryParts.push(`${p.name} (${q} ${p.unit})`);
          });

          const dp = act.deliveryPayment;
          const payType = dp?.paymentType || 'qarzga';
          const debtAmt = dp?.debtAmount || 0;
          const paidAmt = dp?.paidAmount || 0;
          const prodSummary = summaryParts.join(', ');

          if (payType === 'qarzga') {
            mObj.creditProductQty += totalQty;
            mObj.creditProductSum += totalAmount;
          } else if (debtAmt > 0) {
            mObj.creditProductSum += debtAmt;
            const productPaidPart = Math.min(paidAmt, totalAmount);
            const paidQtyPart =
              totalAmount > 0 ? Math.round(((totalQty * productPaidPart) / totalAmount) * 100) / 100 : 0;
            const creditQtyPart = Math.round((totalQty - paidQtyPart) * 100) / 100;
            mObj.creditProductQty += creditQtyPart;
            mObj.paidProductQty += paidQtyPart;
            mObj.paidProductSum += productPaidPart;

            if (productPaidPart > 0) {
              paySeq += 1;
              mObj.paymentDetails!.push({
                id: `${plan.id}_prod_${paySeq}`,
                timestamp: timeStr,
                kind: 'mahsulot',
                usdAmount: round2(productPaidPart),
                uzsAmount: dp?.paidAmountUzs,
                exchangeRate: dp?.exchangeRate,
                paymentMethod: dp?.paymentLabel || formatMethodLabel(payType),
                paymentSplits: dp?.splits,
                author: actAuthor,
                note: act.reportNote || plan.reportNote,
                productsSummary: prodSummary,
              });
            }

            if (paidAmt > totalAmount) {
              const overpaid = round2(paidAmt - totalAmount);
              mObj.plainPaymentSum += overpaid;
              paySeq += 1;
              mObj.paymentDetails!.push({
                id: `${plan.id}_over_${paySeq}`,
                timestamp: timeStr,
                kind: 'shunchaki',
                usdAmount: overpaid,
                paymentMethod: dp?.paymentLabel || formatMethodLabel(payType),
                author: actAuthor,
                note: "Mahsulot to'lovidan ortiqcha (eski qarzga)",
              });
            }
          } else {
            mObj.paidProductQty += totalQty;
            mObj.paidProductSum += totalAmount;
            const productPaidPart = paidAmt > 0 ? Math.min(paidAmt, totalAmount) : totalAmount;
            if (productPaidPart > 0) {
              paySeq += 1;
              mObj.paymentDetails!.push({
                id: `${plan.id}_prod_${paySeq}`,
                timestamp: timeStr,
                kind: 'mahsulot',
                usdAmount: round2(productPaidPart),
                uzsAmount: dp?.paidAmountUzs,
                exchangeRate: dp?.exchangeRate,
                paymentMethod: dp?.paymentLabel || formatMethodLabel(payType),
                paymentSplits: dp?.splits,
                author: actAuthor,
                note: act.reportNote || plan.reportNote,
                productsSummary: prodSummary,
              });
            }
            if (paidAmt > totalAmount) {
              const overpaid = round2(paidAmt - totalAmount);
              mObj.plainPaymentSum += overpaid;
              paySeq += 1;
              mObj.paymentDetails!.push({
                id: `${plan.id}_over_${paySeq}`,
                timestamp: timeStr,
                kind: 'shunchaki',
                usdAmount: overpaid,
                paymentMethod: dp?.paymentLabel || formatMethodLabel(payType),
                author: actAuthor,
                note: "Mahsulot to'lovidan ortiqcha (eski qarzga)",
              });
            }
          }
        }

        if (act.financialAction && act.financialAction.amount > 0) {
          mObj.plainPaymentSum += act.financialAction.amount;
          paySeq += 1;
          mObj.paymentDetails!.push({
            id: `${plan.id}_fin_${paySeq}`,
            timestamp: timeStr,
            kind: 'shunchaki',
            usdAmount: round2(act.financialAction.amount),
            uzsAmount: act.financialAction.amountUzs,
            exchangeRate: act.financialAction.exchangeRate,
            paymentMethod:
              act.financialAction.methodLabel || formatMethodLabel(act.financialAction.method),
            paymentSplits: act.financialAction.splits,
            author: actAuthor,
            note: act.financialAction.note || act.reportNote || plan.reportNote,
          });
        }
      });
    });

    // Mustaqil kiritilgan shunchaki qarz to'lovlari (QuickPaymentModal / client.logs)
    if (client.logs && client.logs.length > 0) {
      client.logs.forEach((l) => {
        const logTimeStr = l.timestamp;
        if (!logTimeStr || !logTimeStr.startsWith(String(year))) return;
        const mIdx = parseInt(logTimeStr.slice(5, 7), 10) - 1;
        if (mIdx < 0 || mIdx > 11) return;

        const logId = String(l.id || '');
        if (
          l.type === 'visit_action' ||
          l.type === 'product_added' ||
          logId.endsWith('_fin') ||
          l.purpose === 'product'
        ) {
          return;
        }

        const text = `${l.title || ''} ${l.details || ''}`.toLowerCase();
        const isDebtAddition =
          text.includes("qarz qo'shildi") ||
          text.includes("qarzdorlik qo'shildi") ||
          logId.endsWith('_whdebt');
        if (isDebtAddition) return;

        const isStandalonePayment =
          l.type === 'payment' ||
          Boolean(l.paymentMethodLabel) ||
          Boolean(l.amountUzs && l.amountUzs > 0);
        if (!isStandalonePayment) return;

        const paidUsd =
          l.amountChanged && l.amountChanged > 0
            ? l.amountChanged
            : l.amountUzs && l.amountUzs > 0 && l.exchangeRate && l.exchangeRate > 0
            ? l.amountUzs / l.exchangeRate
            : 0;

        if (paidUsd > 0) {
          const mObj = result[mIdx];
          mObj.plainPaymentSum += paidUsd;
          paySeq += 1;
          mObj.paymentDetails!.push({
            id: `${logId || `clog_${paySeq}`}`,
            timestamp: logTimeStr,
            kind: 'shunchaki',
            usdAmount: round2(paidUsd),
            uzsAmount: l.amountUzs,
            exchangeRate: l.exchangeRate,
            paymentMethod: l.paymentMethodLabel || 'Naqd / Boshqa',
            author: l.author || 'adminc',
            note: l.details || l.title,
          });
        }
      });
    }

    // Legacy client.products fallback if no plan deliveries exist in createdAt month
    if (client.products && client.products.length > 0) {
      const baseDate = client.createdAt || `${year}-01-01`;
      if (baseDate.startsWith(String(year))) {
        const mIdx = parseInt(baseDate.slice(5, 7), 10) - 1;
        if (mIdx >= 0 && mIdx <= 11) {
          const mObj = result[mIdx];
          if (mObj.creditProductQty === 0 && mObj.paidProductQty === 0) {
            const isCredit = (client.currentDebt || 0) > 0;
            let legacyQty = 0;
            let legacySum = 0;
            const summaryParts: string[] = [];
            client.products.forEach((p) => {
              const q = p.quantity || 0;
              const s = p.totalPrice || q * (p.unitPrice || 0);
              legacyQty += q;
              legacySum += s;
              summaryParts.push(`${p.name} (${q} ${p.unit})`);
            });
            if (isCredit) {
              mObj.creditProductQty += legacyQty;
              mObj.creditProductSum += legacySum;
            } else if (legacySum > 0) {
              mObj.paidProductQty += legacyQty;
              mObj.paidProductSum += legacySum;
              paySeq += 1;
              mObj.paymentDetails!.push({
                id: `${client.id}_legacy_${paySeq}`,
                timestamp: baseDate,
                kind: 'mahsulot',
                usdAmount: round2(legacySum),
                paymentMethod: 'Naqd / Qarzsiz',
                author: client.createdBy || 'adminc',
                productsSummary: summaryParts.join(', '),
              });
            }
          }
        }
      }
    }

    result.forEach((m) => {
      m.creditProductQty = round2(m.creditProductQty);
      m.creditProductSum = round2(m.creditProductSum);
      m.paidProductQty = round2(m.paidProductQty);
      m.paidProductSum = round2(m.paidProductSum);
      m.plainPaymentSum = round2(m.plainPaymentSum);
      m.totalPaymentCombined = round2(m.paidProductSum + m.plainPaymentSum);
      m.debt = m.creditProductSum;
      m.advance = m.totalPaymentCombined;
      if (m.paymentDetails && m.paymentDetails.length > 1) {
        m.paymentDetails.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
      }
    });

    return result;
  };

  const annualClientsBase = useMemo<ClientAnnualData[]>(() => {
    if (effectiveBlockView !== 'block2') return [];
    return internalClients.map((c) => {
      const bal = clientB2BalanceMap.get(c.id);
      return {
        client: c,
        currentDebt: bal ? bal.debt : c.currentDebt || 0,
        currentAdvance: bal ? bal.advance : c.currentAdvance || 0,
        months: computeClientMonthlyBalances(c, selectedYear),
      };
    });
  }, [
    effectiveBlockView,
    internalClients,
    internalPlansByClientMap,
    selectedYear,
    clientB2BalanceMap,
  ]);

  const filteredAnnualClients = useMemo(() => {
    if (effectiveBlockView !== 'block2') return [];
    let list: ClientAnnualData[] = [...annualClientsBase];

    if (isB2DateActive && b2DateCalcMode === 'period_activity') {
      list = list.filter((item) => {
        const bal = clientB2BalanceMap.get(item.client.id);
        return Boolean(bal?.hadActivityInPeriod);
      });
    }

    if (deferredClientSearch.trim()) {
      const q = deferredClientSearch.toLowerCase().trim();
      list = list.filter(({ client: c }) => {
        const nameMatch = c.name.toLowerCase().includes(q);
        const phoneMatch = c.phone.toLowerCase().includes(q);
        const addrMatch = (c.address || '').toLowerCase().includes(q);
        const regMatch = (c.region || '').toLowerCase().includes(q);
        const distMatch = (c.district || '').toLowerCase().includes(q);
        const landmarkMatch = (c.landmark || '').toLowerCase().includes(q);
        return nameMatch || phoneMatch || addrMatch || regMatch || distMatch || landmarkMatch;
      });
    }

    if (selectedRegion !== 'all') {
      const targetReg = selectedRegion.toLowerCase();
      list = list.filter(({ client: c }) => {
        const reg = (c.region || parseLegacyAddress(c.address).region).toLowerCase();
        return reg === targetReg || (c.address || '').toLowerCase().includes(targetReg);
      });
    }

    if (selectedDistrict !== 'all') {
      const targetDist = selectedDistrict.toLowerCase();
      list = list.filter(({ client: c }) => {
        const dist = (c.district || parseLegacyAddress(c.address).district).toLowerCase();
        return dist === targetDist || (c.address || '').toLowerCase().includes(targetDist);
      });
    }

    if (selectedClientCreator !== 'all') {
      const targetCreator = selectedClientCreator.toLowerCase();
      list = list.filter(
        ({ client: c }) => (c.createdBy || 'adminc').toLowerCase() === targetCreator
      );
    }

    if (clientBalanceFilter === 'debtors') {
      list = list.filter((item) => item.currentDebt > 0);
    } else if (clientBalanceFilter === 'creditors') {
      list = list.filter((item) => item.currentAdvance > 0);
    } else if (clientBalanceFilter === 'zero') {
      list = list.filter((item) => item.currentDebt === 0 && item.currentAdvance === 0);
    }

    const parsedMinDebt = parseFloat(minDebtFilter);
    if (!isNaN(parsedMinDebt) && parsedMinDebt > 0) {
      list = list.filter((item) => item.currentDebt >= parsedMinDebt);
    }

    const parsedMaxDebt = parseFloat(maxDebtFilter);
    if (!isNaN(parsedMaxDebt) && parsedMaxDebt >= 0 && maxDebtFilter.trim() !== '') {
      list = list.filter((item) => item.currentDebt <= parsedMaxDebt);
    }

    if (selectedClientMonth !== 'all') {
      const mIdx = selectedClientMonth - 1;
      list = list.filter((item) => {
        const mData = item.months[mIdx];
        if (!mData) return true;
        return (
          mData.creditProductSum > 0 ||
          mData.creditProductQty > 0 ||
          mData.totalPaymentCombined > 0 ||
          (mData.paymentDetails && mData.paymentDetails.length > 0)
        );
      });
    }

    list.sort((a, b) => {
      if (clientSortMode === 'debt_desc') return b.currentDebt - a.currentDebt;
      if (clientSortMode === 'debt_asc') return a.currentDebt - b.currentDebt;
      if (clientSortMode === 'adv_desc') return b.currentAdvance - a.currentAdvance;
      if (clientSortMode === 'adv_asc') return a.currentAdvance - b.currentAdvance;
      if (clientSortMode === 'name_asc') return a.client.name.localeCompare(b.client.name, 'uz');
      return 0;
    });

    return list;
  }, [
    effectiveBlockView,
    annualClientsBase,
    deferredClientSearch,
    selectedRegion,
    selectedDistrict,
    selectedClientCreator,
    selectedClientMonth,
    minDebtFilter,
    maxDebtFilter,
    clientSortMode,
    clientBalanceFilter,
    clientB2BalanceMap,
    isB2DateActive,
    b2DateCalcMode,
  ]);

  useEffect(() => {
    setBlock2Page(1);
  }, [
    deferredClientSearch,
    selectedRegion,
    selectedDistrict,
    selectedClientCreator,
    selectedYear,
    selectedClientMonth,
    b2StartDate,
    b2EndDate,
    b2DateCalcMode,
    minDebtFilter,
    maxDebtFilter,
    clientSortMode,
    clientBalanceFilter,
    block2PageSize,
  ]);

  const block2TotalPages = block2PageSize === 'all' ? 1 : Math.max(1, Math.ceil(filteredAnnualClients.length / block2PageSize));
  const safeBlock2Page = Math.min(block2Page, block2TotalPages);
  const visibleBlock2Clients = useMemo(() => {
    if (block2PageSize === 'all') return filteredAnnualClients;
    const start = (safeBlock2Page - 1) * block2PageSize;
    return filteredAnnualClients.slice(start, start + block2PageSize);
  }, [filteredAnnualClients, block2PageSize, safeBlock2Page]);

  // 2-Blok Xulosaviy Tahlillari (Filtrlangan ma'lumotlar asosida)
  const clientStats = useMemo(() => {
    const round2 = (n: number) => Math.round((n || 0) * 100) / 100;
    let totalDebt = 0;
    let totalAdvance = 0;
    let debtorsCount = 0;
    let creditorsCount = 0;
    let zeroCount = 0;
    let maxDebtor: ClientAnnualData | null = null;
    let maxCreditor: ClientAnnualData | null = null;

    const regionDebtMap = new Map<string, { debt: number; count: number }>();
    const monthlyTotals = MONTH_NAMES.map((monthName, idx) => ({
      month: idx + 1,
      monthName,
      debt: 0,
      advance: 0,
      creditProductQty: 0,
      creditProductSum: 0,
      paidProductQty: 0,
      paidProductSum: 0,
      plainPaymentSum: 0,
      totalPaymentCombined: 0,
    }));

    filteredAnnualClients.forEach((item) => {
      const d = item.currentDebt || 0;
      const a = item.currentAdvance || 0;
      totalDebt += d;
      totalAdvance += a;

      if (d > 0) {
        debtorsCount++;
        if (!maxDebtor || d > maxDebtor.currentDebt) {
          maxDebtor = item;
        }
        const reg =
          item.client.region?.trim() ||
          parseLegacyAddress(item.client.address).region ||
          "Noma'lum hudud";
        const prev = regionDebtMap.get(reg) || { debt: 0, count: 0 };
        regionDebtMap.set(reg, { debt: prev.debt + d, count: prev.count + 1 });
      }
      if (a > 0) {
        creditorsCount++;
        if (!maxCreditor || a > maxCreditor.currentAdvance) {
          maxCreditor = item;
        }
      }
      if (d === 0 && a === 0) {
        zeroCount++;
      }

      item.months.forEach((m, idx) => {
        if (monthlyTotals[idx]) {
          monthlyTotals[idx].debt += m.debt || 0;
          monthlyTotals[idx].advance += m.advance || 0;
          monthlyTotals[idx].creditProductQty += m.creditProductQty || 0;
          monthlyTotals[idx].creditProductSum += m.creditProductSum || 0;
          monthlyTotals[idx].paidProductQty += m.paidProductQty || 0;
          monthlyTotals[idx].paidProductSum += m.paidProductSum || 0;
          monthlyTotals[idx].plainPaymentSum += m.plainPaymentSum || 0;
          monthlyTotals[idx].totalPaymentCombined += m.totalPaymentCombined || 0;
        }
      });
    });

    monthlyTotals.forEach((mt) => {
      mt.debt = round2(mt.debt);
      mt.advance = round2(mt.advance);
      mt.creditProductQty = round2(mt.creditProductQty);
      mt.creditProductSum = round2(mt.creditProductSum);
      mt.paidProductQty = round2(mt.paidProductQty);
      mt.paidProductSum = round2(mt.paidProductSum);
      mt.plainPaymentSum = round2(mt.plainPaymentSum);
      mt.totalPaymentCombined = round2(mt.totalPaymentCombined);
    });

    let topRegion: { region: string; debt: number; count: number } | null = null;
    regionDebtMap.forEach((val, key) => {
      if (!topRegion || val.debt > topRegion.debt) {
        topRegion = { region: key, debt: val.debt, count: val.count };
      }
    });

    const avgDebtPerDebtor = debtorsCount > 0 ? totalDebt / debtorsCount : 0;
    const avgAdvancePerCreditor = creditorsCount > 0 ? totalAdvance / creditorsCount : 0;
    const netBalance = totalDebt - totalAdvance;

    return {
      totalClients: internalClients.length,
      filteredClientsCount: filteredAnnualClients.length,
      totalDebt,
      totalAdvance,
      debtorsCount,
      creditorsCount,
      zeroCount,
      avgDebtPerDebtor,
      avgAdvancePerCreditor,
      netBalance,
      maxDebtor: maxDebtor as ClientAnnualData | null,
      maxCreditor: maxCreditor as ClientAnnualData | null,
      topRegion: topRegion as { region: string; debt: number; count: number } | null,
      monthlyTotals,
    };
  }, [filteredAnnualClients, internalClients.length]);

  const handleExportClientsExcel = async () => {
    const variant = await requestExportVariant({ actionLabel: 'Mijozlar yillik tahlili (Excel)' });
    if (!variant) return;
    try {
      setIsExportingClients(true);
      const filterLabel = [
        selectedRegion !== 'all' ? `Viloyat: ${selectedRegion}` : null,
        selectedDistrict !== 'all' ? `Tuman: ${selectedDistrict}` : null,
        selectedClientCreator !== 'all' ? `Kiritgan: ${selectedClientCreator}` : null,
        clientBalanceFilter !== 'all' ? `Holat: ${clientBalanceFilter}` : null,
      ]
        .filter(Boolean)
        .join(', ') || "Barcha mijozlar";

      await exportClientsAnnualToExcel(filteredAnnualClients, selectedYear, filterLabel);
    } catch (err) {
      console.error("Clients Excel export error:", err);
    } finally {
      setIsExportingClients(false);
    }
  };

  // =========================================================================
  // 3-BLOK DATA & STATES (Mijozlarga berilgan mahsulotlar 1 yillik tahlili)
  // =========================================================================

  const [delivSearch, setDelivSearch] = useState('');
  const deferredDelivSearch = useDeferredValue(delivSearch);
  const [delivRegion, setDelivRegion] = useState<string>('all');
  const [delivDistrict, setDelivDistrict] = useState<string>('all');
  const [delivYear, setDelivYear] = useState<number>(2026);
  const [delivSortMode, setDelivSortMode] = useState<ProductDeliverySortMode>('qty_desc');
  const [delivStartDate, setDelivStartDate] = useState<string>('');
  const [delivEndDate, setDelivEndDate] = useState<string>('');
  const [isExportingDelivery, setIsExportingDelivery] = useState(false);
  const [block3Page, setBlock3Page] = useState<number>(1);
  const [block3PageSize, setBlock3PageSize] = useState<number | 'all'>(50);
  const [selectedB3CellDetail, setSelectedB3CellDetail] = useState<{
    client: Client;
    monthNumber: number;
    monthName: string;
    mode: 'credit' | 'paid' | 'debt_payment';
    monthData: MonthlyProductDeliveryData;
  } | null>(null);

  const computeClientProductDeliveries = (
    client: Client,
    year: number,
    startD?: string,
    endD?: string
  ): MonthlyProductDeliveryData[] => {
    const monthlyData: MonthlyProductDeliveryData[] = [];
    const round2 = (n: number) => Math.round((n || 0) * 100) / 100;
    const formatMethodLabel = (raw?: string): string => {
      if (!raw) return 'Naqd';
      const v = raw.toLowerCase();
      if (v === 'naqd' || v === 'naqd_som') return "Naqd so'm";
      if (v === 'naqd_valyuta') return 'Naqd dollar ($)';
      if (v === 'bank' || v === 'bank_otkazma') return "Bank o'tkazma";
      if (v === 'karta' || v === 'karta_otkazma') return "Karta o'tkazma";
      if (v === 'qr' || v === 'qr_otkazma') return "QR o'tkazma";
      if (v === 'qarzga') return 'Qarzga';
      return raw;
    };

    for (let m = 0; m < 12; m++) {
      monthlyData.push({
        month: m + 1,
        monthName: MONTH_NAMES[m],
        onCredit: { itemsSummary: '', totalQuantity: 0, totalSum: 0, items: [] },
        paid: { itemsSummary: '', totalQuantity: 0, totalSum: 0, items: [] },
        debtPaymentSum: 0,
        debtPayments: [],
      });
    }

    const isWithinFilterRange = (dStr: string) => {
      const d = dStr.slice(0, 10);
      if (startD && d < startD) return false;
      if (endD && d > endD) return false;
      return true;
    };

    let detailSeq = 0;
    const clientPlans = internalPlansByClientMap.get(client.id) || [];
    clientPlans.forEach((plan) => {
      const actions =
        plan.actionsHistory && plan.actionsHistory.length > 0
          ? plan.actionsHistory
          : [
              {
                timestamp: plan.completedAt || plan.createdAt,
                author: plan.lastExecutedBy || plan.agentUsername,
                reportNote: plan.reportNote,
                productsDelivered: plan.productsDelivered,
                deliveryPayment: plan.deliveryPayment,
                financialAction: plan.financialAction,
              },
            ];

      actions.forEach((act) => {
        const timeStr = act.timestamp || plan.completedAt || plan.createdAt;
        if (!timeStr || !timeStr.startsWith(String(year)) || !isWithinFilterRange(timeStr)) return;

        const mIdx = parseInt(timeStr.slice(5, 7), 10) - 1;
        if (mIdx < 0 || mIdx > 11) return;

        const actAuthor = (act as any).author || plan.lastExecutedBy || plan.agentUsername || 'adminc';
        const actNote = (act as any).reportNote || plan.reportNote || '';

        // 1. Mahsulot berish (qarzga yoki qarzsiz)
        if (act.productsDelivered && act.productsDelivered.length > 0) {
          const dp = act.deliveryPayment;
          const payType = dp?.paymentType || 'qarzga';
          const debtAmt = dp?.debtAmount || 0;
          const paidAmt = dp?.paidAmount || 0;
          const rawProductsSum = act.productsDelivered.reduce(
            (s, p) => s + (p.totalPrice || (p.quantity || 0) * (p.unitPrice || 0)),
            0
          );
          const dpTotal = dp?.totalAmount || rawProductsSum;

          const isPureCredit = payType === 'qarzga' || (debtAmt > 0 && paidAmt <= 0);
          const isPartialMixed = !isPureCredit && debtAmt > 0 && paidAmt > 0 && dpTotal > 0;

          if (isPartialMixed) {
            const paidRatio = Math.min(paidAmt, dpTotal) / dpTotal;
            const creditRatio = Math.max(0, 1 - paidRatio);

            act.productsDelivered.forEach((p) => {
              const qty = p.quantity || 0;
              const sum = p.totalPrice || qty * (p.unitPrice || 0);
              const u = (p.unit || 'dona').toLowerCase() === 'birlik' ? 'dona' : p.unit || 'dona';
              const unitPrice = p.unitPrice || (qty > 0 ? sum / qty : 0);

              const paidQty = round2(qty * paidRatio);
              const paidSum = round2(sum * paidRatio);
              const creditQty = round2(qty * creditRatio);
              const creditSum = round2(sum * creditRatio);

              if (paidSum > 0 || paidQty > 0) {
                const targetPaid = monthlyData[mIdx].paid;
                targetPaid.totalQuantity += paidQty;
                targetPaid.totalSum += paidSum;
                const pDesc = `${p.name} (${paidQty} ${u})`;
                if (!targetPaid.itemsSummary.includes(p.name)) {
                  targetPaid.itemsSummary = targetPaid.itemsSummary
                    ? `${targetPaid.itemsSummary}, ${pDesc}`
                    : pDesc;
                }
                detailSeq += 1;
                targetPaid.items!.push({
                  id: `${plan.id}_b3paid_${detailSeq}`,
                  warehouseId: p.warehouseId,
                  timestamp: timeStr,
                  name: p.name,
                  quantity: paidQty,
                  unit: u,
                  unitPrice: round2(unitPrice),
                  totalPrice: paidSum,
                  author: actAuthor,
                  paymentLabel: `${dp?.paymentLabel || formatMethodLabel(payType)} (qisman to'langan)`,
                  note: actNote,
                });
              }

              if (creditSum > 0 || creditQty > 0) {
                const targetCredit = monthlyData[mIdx].onCredit;
                targetCredit.totalQuantity += creditQty;
                targetCredit.totalSum += creditSum;
                const cDesc = `${p.name} (${creditQty} ${u})`;
                if (!targetCredit.itemsSummary.includes(p.name)) {
                  targetCredit.itemsSummary = targetCredit.itemsSummary
                    ? `${targetCredit.itemsSummary}, ${cDesc}`
                    : cDesc;
                }
                detailSeq += 1;
                targetCredit.items!.push({
                  id: `${plan.id}_b3cred_${detailSeq}`,
                  warehouseId: p.warehouseId,
                  timestamp: timeStr,
                  name: p.name,
                  quantity: creditQty,
                  unit: u,
                  unitPrice: round2(unitPrice),
                  totalPrice: creditSum,
                  author: actAuthor,
                  paymentLabel: 'Qarzga (qolgan qismi)',
                  note: actNote,
                });
              }
            });
          } else {
            const isCredit = isPureCredit;
            const targetObj = isCredit ? monthlyData[mIdx].onCredit : monthlyData[mIdx].paid;
            const payLabel = isCredit
              ? 'Qarzga'
              : dp?.paymentLabel || formatMethodLabel(payType);

            act.productsDelivered.forEach((p) => {
              const qty = p.quantity || 0;
              const sum = p.totalPrice || qty * (p.unitPrice || 0);
              const u = (p.unit || 'dona').toLowerCase() === 'birlik' ? 'dona' : p.unit || 'dona';
              const unitPrice = p.unitPrice || (qty > 0 ? sum / qty : 0);

              targetObj.totalQuantity += qty;
              targetObj.totalSum += sum;

              const pDesc = `${p.name} (${qty} ${u})`;
              if (!targetObj.itemsSummary.includes(p.name)) {
                targetObj.itemsSummary = targetObj.itemsSummary
                  ? `${targetObj.itemsSummary}, ${pDesc}`
                  : pDesc;
              }
              detailSeq += 1;
              targetObj.items!.push({
                id: `${plan.id}_b3prod_${detailSeq}`,
                warehouseId: p.warehouseId,
                timestamp: timeStr,
                name: p.name,
                quantity: qty,
                unit: u,
                unitPrice: round2(unitPrice),
                totalPrice: round2(sum),
                author: actAuthor,
                paymentLabel: payLabel,
                note: actNote,
              });
            });
          }
        }

        // 2. Eski qarzdorlikni yopish uchun shunchaki to'lov (Section 2: financialAction)
        if (act.financialAction && act.financialAction.amount > 0) {
          monthlyData[mIdx].debtPaymentSum = round2(
            (monthlyData[mIdx].debtPaymentSum || 0) + act.financialAction.amount
          );
          detailSeq += 1;
          monthlyData[mIdx].debtPayments!.push({
            id: `${plan.id}_b3fin_${detailSeq}`,
            timestamp: timeStr,
            usdAmount: round2(act.financialAction.amount),
            uzsAmount: act.financialAction.amountUzs,
            exchangeRate: act.financialAction.exchangeRate,
            paymentMethod:
              act.financialAction.methodLabel || formatMethodLabel(act.financialAction.method),
            paymentSplits: act.financialAction.splits,
            author: actAuthor,
            note: act.financialAction.note || actNote,
          });
        }

        // 3. Mahsulot to'lovidan ortiqcha to'langan summa (eski qarzni yopishga ketgan qism)
        if (
          act.deliveryPayment &&
          (act.deliveryPayment.paidAmount || 0) > 0 &&
          (act.deliveryPayment.totalAmount || 0) > 0
        ) {
          const overpaid = Math.max(
            0,
            (act.deliveryPayment.paidAmount || 0) - (act.deliveryPayment.totalAmount || 0)
          );
          if (overpaid > 0) {
            monthlyData[mIdx].debtPaymentSum = round2(
              (monthlyData[mIdx].debtPaymentSum || 0) + overpaid
            );
            detailSeq += 1;
            monthlyData[mIdx].debtPayments!.push({
              id: `${plan.id}_b3over_${detailSeq}`,
              timestamp: timeStr,
              usdAmount: round2(overpaid),
              paymentMethod:
                act.deliveryPayment.paymentLabel || formatMethodLabel(act.deliveryPayment.paymentType),
              paymentSplits: act.deliveryPayment.splits,
              author: actAuthor,
              note: "Mahsulot to'lovidan ortiqcha (eski qarzga)",
            });
          }
        }
      });
    });

    // 4. Mustaqil kiritilgan eski qarz to'lovlari (QuickPaymentModal / client.logs)
    if (client.logs && client.logs.length > 0) {
      client.logs.forEach((l) => {
        const logTimeStr = l.timestamp;
        if (!logTimeStr || !logTimeStr.startsWith(String(year)) || !isWithinFilterRange(logTimeStr)) {
          return;
        }
        const mIdx = parseInt(logTimeStr.slice(5, 7), 10) - 1;
        if (mIdx < 0 || mIdx > 11) return;

        const logId = String(l.id || '');
        if (
          l.type === 'visit_action' ||
          l.type === 'product_added' ||
          logId.endsWith('_fin') ||
          l.purpose === 'product'
        ) {
          return;
        }

        const text = `${l.title || ''} ${l.details || ''}`.toLowerCase();
        const isDebtAddition =
          text.includes("qarz qo'shildi") ||
          text.includes("qarzdorlik qo'shildi") ||
          logId.endsWith('_whdebt');
        if (isDebtAddition) return;

        const isStandalonePayment =
          l.type === 'payment' ||
          Boolean(l.paymentMethodLabel) ||
          Boolean(l.amountUzs && l.amountUzs > 0);
        if (!isStandalonePayment) return;

        const paidUsd =
          l.amountChanged && l.amountChanged > 0
            ? l.amountChanged
            : l.amountUzs && l.amountUzs > 0 && l.exchangeRate && l.exchangeRate > 0
            ? l.amountUzs / l.exchangeRate
            : 0;

        if (paidUsd > 0) {
          monthlyData[mIdx].debtPaymentSum = round2(
            (monthlyData[mIdx].debtPaymentSum || 0) + paidUsd
          );
          detailSeq += 1;
          monthlyData[mIdx].debtPayments!.push({
            id: `${logId || `b3clog_${detailSeq}`}`,
            timestamp: logTimeStr,
            usdAmount: round2(paidUsd),
            uzsAmount: l.amountUzs,
            exchangeRate: l.exchangeRate,
            paymentMethod: l.paymentMethodLabel || 'Naqd / Boshqa',
            author: l.author || 'adminc',
            note: l.details || l.title,
          });
        }
      });
    }

    if (client.products && client.products.length > 0) {
      const baseDate = client.createdAt || `${year}-01-01`;
      if (baseDate.startsWith(String(year)) && isWithinFilterRange(baseDate)) {
        const mIdx = parseInt(baseDate.slice(5, 7), 10) - 1;
        if (mIdx >= 0 && mIdx <= 11) {
          const hasExisting =
            monthlyData[mIdx].onCredit.totalQuantity > 0 || monthlyData[mIdx].paid.totalQuantity > 0;

          if (!hasExisting) {
            const isCredit = (client.currentDebt || 0) > 0;
            const targetObj = isCredit ? monthlyData[mIdx].onCredit : monthlyData[mIdx].paid;

            client.products.forEach((p) => {
              const qty = p.quantity || 0;
              const sum = p.totalPrice || qty * (p.unitPrice || 0);
              const u = (p.unit || 'dona').toLowerCase() === 'birlik' ? 'dona' : p.unit || 'dona';
              const unitPrice = p.unitPrice || (qty > 0 ? sum / qty : 0);

              targetObj.totalQuantity += qty;
              targetObj.totalSum += sum;

              const pDesc = `${p.name} (${qty} ${u})`;
              if (!targetObj.itemsSummary.includes(p.name)) {
                targetObj.itemsSummary = targetObj.itemsSummary
                  ? `${targetObj.itemsSummary}, ${pDesc}`
                  : pDesc;
              }
              detailSeq += 1;
              targetObj.items!.push({
                id: `${client.id}_b3legacy_${detailSeq}`,
                timestamp: baseDate,
                name: p.name,
                quantity: qty,
                unit: u,
                unitPrice: round2(unitPrice),
                totalPrice: round2(sum),
                author: client.createdBy || 'adminc',
                paymentLabel: isCredit ? 'Qarzga' : 'Qarzsiz',
              });
            });
          }
        }
      }
    }

    monthlyData.forEach((m) => {
      m.onCredit.totalQuantity = round2(m.onCredit.totalQuantity);
      m.onCredit.totalSum = round2(m.onCredit.totalSum);
      m.paid.totalQuantity = round2(m.paid.totalQuantity);
      m.paid.totalSum = round2(m.paid.totalSum);
      m.debtPaymentSum = round2(m.debtPaymentSum || 0);
      m.onCredit.items?.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
      m.paid.items?.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
      m.debtPayments?.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    });

    return monthlyData;
  };

  const deliveryClientsBase = useMemo<ClientProductAnnualItem[]>(() => {
    if (effectiveBlockView !== 'block3') return [];
    const round2 = (n: number) => Math.round(n * 100) / 100;
    return internalClients.map((c) => {
      const months = computeClientProductDeliveries(c, delivYear, delivStartDate, delivEndDate);
      let totalDeliveredCreditSum = 0;
      let totalDeliveredPaidSum = 0;
      let totalDebtPaymentSum = 0;
      let totalDeliveredPieces = 0;

      months.forEach((m) => {
        totalDeliveredCreditSum += m.onCredit.totalSum;
        totalDeliveredPaidSum += m.paid.totalSum;
        totalDebtPaymentSum += m.debtPaymentSum || 0;
        totalDeliveredPieces += m.onCredit.totalQuantity + m.paid.totalQuantity;
      });

      return {
        client: c,
        totalDeliveredCreditSum: round2(totalDeliveredCreditSum),
        totalDeliveredPaidSum: round2(totalDeliveredPaidSum),
        totalDebtPaymentSum: round2(totalDebtPaymentSum),
        totalDeliveredPieces,
        months,
      };
    });
  }, [
    effectiveBlockView,
    internalClients,
    internalPlansByClientMap,
    delivYear,
    delivStartDate,
    delivEndDate,
  ]);

  const filteredDeliveryClients = useMemo(() => {
    if (effectiveBlockView !== 'block3') return [];
    let list: ClientProductAnnualItem[] = [...deliveryClientsBase];

    if (deferredDelivSearch.trim()) {
      const q = deferredDelivSearch.toLowerCase().trim();
      list = list.filter(({ client: c, months }) => {
        const nameMatch = c.name.toLowerCase().includes(q);
        const phoneMatch = c.phone.toLowerCase().includes(q);
        const addrMatch = (c.address || '').toLowerCase().includes(q);
        const prodMatch = months.some(
          (m) =>
            m.onCredit.itemsSummary.toLowerCase().includes(q) ||
            m.paid.itemsSummary.toLowerCase().includes(q)
        );
        return nameMatch || phoneMatch || addrMatch || prodMatch;
      });
    }

    if (delivRegion !== 'all') {
      const targetReg = delivRegion.toLowerCase();
      list = list.filter(({ client: c }) => {
        const reg = (c.region || parseLegacyAddress(c.address).region).toLowerCase();
        return reg === targetReg || (c.address || '').toLowerCase().includes(targetReg);
      });
    }

    if (delivDistrict !== 'all') {
      const targetDist = delivDistrict.toLowerCase();
      list = list.filter(({ client: c }) => {
        const dist = (c.district || parseLegacyAddress(c.address).district).toLowerCase();
        return dist === targetDist || (c.address || '').toLowerCase().includes(targetDist);
      });
    }

    list.sort((a, b) => {
      if (delivSortMode === 'qty_desc') return b.totalDeliveredPieces - a.totalDeliveredPieces;
      if (delivSortMode === 'qty_asc') return a.totalDeliveredPieces - b.totalDeliveredPieces;
      if (delivSortMode === 'sum_desc') {
        return (
          b.totalDeliveredCreditSum +
          b.totalDeliveredPaidSum -
          (a.totalDeliveredCreditSum + a.totalDeliveredPaidSum)
        );
      }
      if (delivSortMode === 'sum_asc') {
        return (
          a.totalDeliveredCreditSum +
          a.totalDeliveredPaidSum -
          (b.totalDeliveredCreditSum + b.totalDeliveredPaidSum)
        );
      }
      if (delivSortMode === 'credit_desc') return b.totalDeliveredCreditSum - a.totalDeliveredCreditSum;
      if (delivSortMode === 'paid_desc') return b.totalDeliveredPaidSum - a.totalDeliveredPaidSum;
      if (delivSortMode === 'name_asc') return a.client.name.localeCompare(b.client.name, 'uz');
      return 0;
    });

    return list;
  }, [
    effectiveBlockView,
    deliveryClientsBase,
    deferredDelivSearch,
    delivRegion,
    delivDistrict,
    delivSortMode,
  ]);

  useEffect(() => {
    setBlock3Page(1);
  }, [deferredDelivSearch, delivRegion, delivDistrict, delivYear, delivStartDate, delivEndDate, delivSortMode, block3PageSize]);

  const block3TotalPages = block3PageSize === 'all' ? 1 : Math.max(1, Math.ceil(filteredDeliveryClients.length / block3PageSize));
  const safeBlock3Page = Math.min(block3Page, block3TotalPages);
  const visibleBlock3Clients = useMemo(() => {
    if (block3PageSize === 'all') return filteredDeliveryClients;
    const start = (safeBlock3Page - 1) * block3PageSize;
    return filteredDeliveryClients.slice(start, start + block3PageSize);
  }, [filteredDeliveryClients, block3PageSize, safeBlock3Page]);

  const delivStats = useMemo(() => {
    const round2 = (n: number) => Math.round(n * 100) / 100;
    let grandPieces = 0;
    let grandCreditSum = 0;
    let grandPaidSum = 0;
    let grandDebtPaymentSum = 0;
    const monthlyCreditSums = new Array<number>(12).fill(0);
    const monthlyPaidSums = new Array<number>(12).fill(0);
    const monthlyDebtPaymentSums = new Array<number>(12).fill(0);

    filteredDeliveryClients.forEach((i) => {
      grandPieces += i.totalDeliveredPieces;
      grandCreditSum += i.totalDeliveredCreditSum;
      grandPaidSum += i.totalDeliveredPaidSum;
      grandDebtPaymentSum += i.totalDebtPaymentSum || 0;
      i.months.forEach((m, idx) => {
        monthlyCreditSums[idx] += m.onCredit.totalSum;
        monthlyPaidSums[idx] += m.paid.totalSum;
        monthlyDebtPaymentSums[idx] += m.debtPaymentSum || 0;
      });
    });

    return {
      totalClients: filteredDeliveryClients.length,
      grandPieces,
      grandCreditSum: round2(grandCreditSum),
      grandPaidSum: round2(grandPaidSum),
      grandDebtPaymentSum: round2(grandDebtPaymentSum),
      monthlyCreditSums: monthlyCreditSums.map(round2),
      monthlyPaidSums: monthlyPaidSums.map(round2),
      monthlyDebtPaymentSums: monthlyDebtPaymentSums.map(round2),
    };
  }, [filteredDeliveryClients]);

  const handleExportDeliveryExcel = async () => {
    const variant = await requestExportVariant({
      actionLabel: 'Mahsulot yetkazish yillik tahlili (Excel)',
    });
    if (!variant) return;
    try {
      setIsExportingDelivery(true);
      const filterLabel = [
        delivRegion !== 'all' ? `Viloyat: ${delivRegion}` : null,
        delivDistrict !== 'all' ? `Tuman: ${delivDistrict}` : null,
      ]
        .filter(Boolean)
        .join(', ') || "Barcha mijozlar";

      await exportClientProductsAnnualToExcel(
        filteredDeliveryClients,
        delivYear,
        filterLabel,
        variant,
        internalProducts
      );
    } catch (err) {
      console.error("Delivery Excel export error:", err);
    } finally {
      setIsExportingDelivery(false);
    }
  };

  // =========================================================================
  // 4-BLOK DATA & STATES (Agentlar amaliyotlari, tushumlar va tovar harakati)
  // =========================================================================
  // 1. Eng avval ma'lum muddat oralig'ini tanlash
  const [actionStartDate, setActionStartDate] = useState<string>(() => {
    const today = new Date();
    const past = new Date(today);
    past.setDate(today.getDate() - 30);
    return toLocalYMD(past);
  });
  const [actionEndDate, setActionEndDate] = useState<string>(() => {
    return toLocalYMD(new Date());
  });

  // 2. Amal turi bo'yicha filtr: 'telefon qilindi', 'joyiga borildi', 'telefon qilindi + joyiga borildi', 'all'
  const [selectedActionType, setSelectedActionType] = useState<ActionFilterType>('all');

  // 3. Viloyat, tuman, agent va qidiruv filtri
  const [actionRegion, setActionRegion] = useState<string>('all');
  const [actionDistrict, setActionDistrict] = useState<string>('all');
  const [actionAgent, setActionAgent] = useState<string>('all');
  const [actionAssignedAgent, setActionAssignedAgent] = useState<string>('all');
  const [actionSearch, setActionSearch] = useState<string>('');
  const deferredActionSearch = useDeferredValue(actionSearch);
  const [isExportingActions, setIsExportingActions] = useState(false);
  const [actionViewMode, setActionViewMode] = useState<'consolidated' | 'detailed'>('consolidated');
  const [expandedClientKeys, setExpandedClientKeys] = useState<Set<string>>(new Set());

  // 4-Blok: Amallar soni bo'yicha filtr va saralash
  const [actionCountQuickFilter, setActionCountQuickFilter] = useState<'all' | '1' | '2+' | '3+' | '5+'>('all');
  const [minActionCount, setMinActionCount] = useState<string>('');
  const [maxActionCount, setMaxActionCount] = useState<string>('');
  const [actionCountSort, setActionCountSort] = useState<'date_desc' | 'count_desc' | 'count_asc'>('date_desc');
  const [isBlock4MobileFiltersOpen, setIsBlock4MobileFiltersOpen] = useState(false);

  const toggleClientExpand = (key: string) => {
    setExpandedClientKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  };

  // Extract daily closed-plan actions across plans:
  // Rule: If a client was selected for a plan on a given day and the plan was closed (with action),
  // even if multiple financial or product operations were performed on that day, it counts as 1 action (1 marta) for that day.
  const allActionItems = useMemo(() => {
    if (effectiveBlockView !== 'block4') return [];
    const dailyClientMap = new Map<string, AnalyticsActionItem>();

    internalPlans.forEach((plan) => {
      const isClosedPlan = Boolean(plan.isClosed || plan.status === 'yopildi');
      const hasAnyRecordedAction =
        Boolean(plan.actionDone) || Boolean(plan.actionsHistory && plan.actionsHistory.length > 0);
      const isClosedWithoutAction =
        plan.closedWithoutAction !== undefined
          ? Boolean(plan.closedWithoutAction)
          : !hasAnyRecordedAction;
      if (!isClosedPlan || isClosedWithoutAction) return;

      const rawActions =
        plan.actionsHistory && plan.actionsHistory.length > 0
          ? plan.actionsHistory
          : plan.actionDone || plan.financialAction || plan.productsDelivered || plan.productsReturned
          ? [
              {
                timestamp: plan.closedAt || plan.completedAt || plan.createdAt,
                author: plan.agentUsername,
                actionDone: plan.actionDone || plan.plannedAction || ('joyiga borildi' as const),
                financialAction: plan.financialAction,
                deliveryPayment: plan.deliveryPayment,
                productsDelivered: plan.productsDelivered,
                productsReturned: plan.productsReturned,
                reportNote: plan.reportNote,
              },
            ]
          : [];

      const hasAnyAction =
        Boolean(plan.actionDone) ||
        rawActions.length > 0;
      if (!hasAnyAction) return;

      const client = internalClientsMap.get(plan.clientId);
      const reg =
        plan.clientRegion ||
        client?.region ||
        parseLegacyAddress(plan.clientAddress || client?.address || '').region;
      const dist =
        plan.clientDistrict ||
        client?.district ||
        parseLegacyAddress(plan.clientAddress || client?.address || '').district;
      const locationStr = [reg, dist].filter(Boolean).join(', ') || plan.clientAddress || client?.address || '-';

      const opDateStr =
        getClosedDateKey(plan) ||
        getPlanDateKey(plan) ||
        toLocalYMD(plan.closedAt || plan.planDate || plan.completedAt || plan.createdAt);
      const canonicalClientId = client?.id || plan.clientId || '';
      const cleanPhone = (plan.clientPhone || client?.phone || '').replace(/\D/g, '');
      const cleanName = (plan.clientName || client?.name || '').trim().toLowerCase();
      const clientKey = canonicalClientId
        ? canonicalClientId.toLowerCase()
        : `${cleanName}___${cleanPhone.slice(-9)}`;
      const dailyKey = `${clientKey}___${opDateStr}`;

      const planAgents = new Set<string>();
      if (plan.agentUsername) planAgents.add(plan.agentUsername.trim());
      if (plan.lastExecutedBy) planAgents.add(plan.lastExecutedBy.trim());
      if (plan.closedBy) planAgents.add(plan.closedBy.trim());

      let naqd = 0;
      let karta = 0;
      let bank = 0;
      let qr = 0;
      let creditDeliv = 0;
      let paidDeliv = 0;
      let totalDeliv = 0;
      let returnedCount = 0;
      const deliveredDescList: string[] = [];
      const returnedDescList: string[] = [];
      const deliveredEntriesList: ActionProductEntryRef[] = [];
      const returnedEntriesList: ActionProductEntryRef[] = [];
      const notesList: string[] = [];

      let sawCall = false;
      let sawVisit = false;
      const planLevelAct = (plan.actionDone || plan.plannedAction || '').toLowerCase();
      if (planLevelAct.includes('telefon')) sawCall = true;
      if (planLevelAct.includes('joyiga')) sawVisit = true;

      rawActions.forEach((act) => {
        if (act.author) planAgents.add(act.author.trim());
        const actStr = (act.actionDone || '').toLowerCase();
        if (actStr.includes('telefon')) sawCall = true;
        if (actStr.includes('joyiga')) sawVisit = true;

        if (act.financialAction && act.financialAction.amount > 0) {
          const splits = act.financialAction.splits;
          if (splits && splits.length > 0) {
            splits.forEach((sp) => {
              if (!sp || sp.amount <= 0) return;
              const mStr = (sp.method || sp.methodLabel || '').toLowerCase();
              if (mStr.includes('karta')) karta += sp.amount;
              else if (mStr.includes('bank')) bank += sp.amount;
              else if (mStr.includes('qr')) qr += sp.amount;
              else naqd += sp.amount;
            });
          } else {
            const m =
              (act.financialAction as any).method ||
              ((act.financialAction.methodLabel || '').toLowerCase().includes('naqd')
                ? 'naqd'
                : (act.financialAction.methodLabel || '').toLowerCase().includes('karta')
                ? 'karta'
                : (act.financialAction.methodLabel || '').toLowerCase().includes('bank')
                ? 'bank'
                : (act.financialAction.methodLabel || '').toLowerCase().includes('qr')
                ? 'qr'
                : 'naqd');
            const amt = act.financialAction.amount;
            if (m === 'naqd') naqd += amt;
            else if (m === 'karta') karta += amt;
            else if (m === 'bank') bank += amt;
            else if (m === 'qr') qr += amt;
          }
        }

        let actCredit = 0;
        let actPaid = 0;
        if (act.deliveryPayment) {
          const dp = act.deliveryPayment;
          const pType = dp.paymentType;
          if (pType === 'qarzga') {
            actCredit += dp.totalAmount || dp.debtAmount || 0;
          } else {
            actPaid += dp.paidAmount || 0;
            if (dp.splits && dp.splits.length > 0) {
              dp.splits.forEach((sp) => {
                const mStr = (sp.method || sp.methodLabel || '').toLowerCase();
                if (mStr.includes('karta')) karta += sp.amount || 0;
                else if (mStr.includes('bank')) bank += sp.amount || 0;
                else if (mStr.includes('qr')) qr += sp.amount || 0;
                else naqd += sp.amount || 0;
              });
            } else {
              if (pType === 'naqd') naqd += dp.paidAmount || 0;
              else if (pType === 'karta') karta += dp.paidAmount || 0;
              else if (pType === 'bank') bank += dp.paidAmount || 0;
              else if (pType === 'qr') qr += dp.paidAmount || 0;
            }
            if (dp.debtAmount && dp.debtAmount > 0) {
              actCredit += dp.debtAmount;
            }
          }
        }

        const actDelivSum = (act.productsDelivered || []).reduce(
          (sum, p) => sum + (p.totalPrice || p.quantity * (p.unitPrice || 0)),
          0
        );
        if (actCredit === 0 && actDelivSum > actPaid) {
          actCredit = actDelivSum - actPaid;
        }

        creditDeliv += actCredit;
        paidDeliv += actPaid;
        totalDeliv += actCredit + actPaid || actDelivSum;

        (act.productsDelivered || []).forEach((p) => {
          const u = (p.unit || 'dona').toLowerCase() === 'birlik' ? 'dona' : p.unit || 'dona';
          const desc = `${p.name} (${p.quantity} ${u})`;
          if (!deliveredDescList.includes(desc)) deliveredDescList.push(desc);
          deliveredEntriesList.push({
            warehouseId: p.warehouseId,
            name: p.name,
            quantity: p.quantity,
            unit: u,
          });
        });

        (act.productsReturned || []).forEach((r) => {
          const u = (r.unit || 'dona').toLowerCase() === 'birlik' ? 'dona' : r.unit || 'dona';
          const desc = `${r.name} (${r.quantity} ${u})`;
          if (!returnedDescList.includes(desc)) returnedDescList.push(desc);
          returnedEntriesList.push({
            warehouseId: (r as any).warehouseId || r.productId,
            name: r.name,
            quantity: r.quantity,
            unit: u,
          });
          returnedCount += r.quantity || 0;
        });

        if (act.reportNote && act.reportNote.trim() && !notesList.includes(act.reportNote.trim())) {
          notesList.push(act.reportNote.trim());
        }
      });

      if (plan.reportNote && plan.reportNote.trim() && !notesList.includes(plan.reportNote.trim())) {
        notesList.push(plan.reportNote.trim());
      } else if (plan.planNote && plan.planNote.trim() && notesList.length === 0) {
        notesList.push(plan.planNote.trim());
      }

      const resolvedActionDone: 'telefon qilindi' | 'joyiga borildi' | 'telefon qilindi + joyiga borildi' =
        sawCall && sawVisit
          ? 'telefon qilindi + joyiga borildi'
          : sawCall
          ? 'telefon qilindi'
          : 'joyiga borildi';

      const rawDisplayTimestamp =
        plan.closedAt ||
        plan.completedAt ||
        plan.lastExecutedAt ||
        (plan.actionsHistory && plan.actionsHistory[0]?.timestamp) ||
        (plan.planDate
          ? `${plan.planDate.slice(0, 10)}${(plan.createdAt || '').slice(10) || 'T12:00:00'}`
          : plan.createdAt);
      const displayTimestamp = alignTimestampToDateStr(rawDisplayTimestamp, opDateStr);

      const existing = dailyClientMap.get(dailyKey);
      if (!existing) {
        const initialAgentsList = Array.from(planAgents).filter(Boolean);
        const formattedAgent =
          initialAgentsList.length > 1
            ? `${initialAgentsList.map(getAgentDisplayName).join(', ')} (${initialAgentsList.length === 2 ? 'ikkala agent' : `${initialAgentsList.length} ta agent`})`
            : initialAgentsList[0] || plan.agentUsername || 'Agent';

        dailyClientMap.set(dailyKey, {
          id: `${canonicalClientId || plan.id}_${opDateStr}`,
          clientId: canonicalClientId || plan.clientId,
          dateStr: opDateStr,
          timestamp: displayTimestamp,
          agentUsername: formattedAgent,
          agents: initialAgentsList,
          clientName: client?.name || plan.clientName,
          clientPhone: client?.phone || plan.clientPhone,
          clientLocation: locationStr,
          actionDone: resolvedActionDone,
          receiptNaqd: naqd,
          receiptKarta: karta,
          receiptBank: bank,
          receiptQr: qr,
          totalReceipt: naqd + karta + bank + qr,
          deliveredProductsDesc: deliveredDescList.join(', '),
          deliveredCreditSum: creditDeliv,
          deliveredPaidSum: paidDeliv,
          totalDeliveredSum: totalDeliv,
          returnedProductsDesc: returnedDescList.join(', '),
          returnedCount,
          deliveredEntries: deliveredEntriesList,
          returnedEntries: returnedEntriesList,
          note: notesList.join('; '),
        });
      } else {
        // Merge agents
        const mergedAgentsSet = new Set<string>(existing.agents || []);
        if (existing.agentUsername) {
          existing.agentUsername.split(',').forEach((ag) => {
            const cleanAg = ag.replace(/\(.*?\)/g, '').trim();
            if (cleanAg) mergedAgentsSet.add(cleanAg);
          });
        }
        planAgents.forEach((ag) => {
          if (ag) mergedAgentsSet.add(ag);
        });
        const mergedAgentsList = Array.from(mergedAgentsSet).filter(Boolean);
        existing.agents = mergedAgentsList;
        existing.agentUsername =
          mergedAgentsList.length > 1
            ? `${mergedAgentsList.map(getAgentDisplayName).join(', ')} (${mergedAgentsList.length === 2 ? 'ikkala agent' : `${mergedAgentsList.length} ta agent`})`
            : mergedAgentsList[0] || existing.agentUsername;

        existing.receiptNaqd += naqd;
        existing.receiptKarta += karta;
        existing.receiptBank += bank;
        existing.receiptQr += qr;
        existing.totalReceipt += naqd + karta + bank + qr;
        existing.deliveredCreditSum += creditDeliv;
        existing.deliveredPaidSum += paidDeliv;
        existing.totalDeliveredSum += totalDeliv;
        existing.returnedCount += returnedCount;
        if (deliveredEntriesList.length > 0) {
          existing.deliveredEntries = [
            ...(existing.deliveredEntries || []),
            ...deliveredEntriesList,
          ];
        }
        if (returnedEntriesList.length > 0) {
          existing.returnedEntries = [
            ...(existing.returnedEntries || []),
            ...returnedEntriesList,
          ];
        }
        if (deliveredDescList.length > 0) {
          const mergedDel = new Set(
            [...(existing.deliveredProductsDesc ? existing.deliveredProductsDesc.split(', ') : []), ...deliveredDescList].filter(Boolean)
          );
          existing.deliveredProductsDesc = Array.from(mergedDel).join(', ');
        }
        if (returnedDescList.length > 0) {
          const mergedRet = new Set(
            [...(existing.returnedProductsDesc ? existing.returnedProductsDesc.split(', ') : []), ...returnedDescList].filter(Boolean)
          );
          existing.returnedProductsDesc = Array.from(mergedRet).join(', ');
        }
        if (notesList.length > 0) {
          const mergedNotes = new Set(
            [...(existing.note ? existing.note.split('; ') : []), ...notesList].filter(Boolean)
          );
          existing.note = Array.from(mergedNotes).join('; ');
        }
        const prevAct = existing.actionDone.toLowerCase();
        const combinedCall = prevAct.includes('telefon') || sawCall;
        const combinedVisit = prevAct.includes('joyiga') || sawVisit;
        existing.actionDone =
          combinedCall && combinedVisit
            ? 'telefon qilindi + joyiga borildi'
            : combinedCall
            ? 'telefon qilindi'
            : 'joyiga borildi';

        if (displayTimestamp && (!existing.timestamp || displayTimestamp > existing.timestamp)) {
          existing.timestamp = displayTimestamp;
        }
      }
    });

    return Array.from(dailyClientMap.values());
  }, [effectiveBlockView, internalPlans, internalClientsMap]);

  // Unique agents in 4-blok
  const uniqueActionAgents = useMemo(() => {
    const set = new Set<string>();
    allActionItems.forEach((a) => {
      if (a.agents && a.agents.length > 0) {
        a.agents.forEach((ag) => {
          if (ag) set.add(ag);
        });
      } else if (a.agentUsername) {
        set.add(a.agentUsername);
      }
    });
    return Array.from(set).sort();
  }, [allActionItems]);

  // Base filter 4-Blok by: 1. Date Range -> 2. Action Type -> 3. Region/District -> 4. Search (deferred)
  const baseFilteredActionItems = useMemo(() => {
    return allActionItems.filter((item) => {
      // 1. Date range filter
      const itemD = item.dateStr || (item.timestamp ? toLocalYMD(item.timestamp) : '');
      if (itemD) {
        if (actionStartDate && itemD < actionStartDate) return false;
        if (actionEndDate && itemD > actionEndDate) return false;
      }

      // 2. Action Type filter
      if (selectedActionType !== 'all') {
        const actLower = item.actionDone.toLowerCase();
        const targetLower = selectedActionType.toLowerCase();
        if (actLower !== targetLower) return false;
      }

      // 3. Region & District filter
      if (actionRegion !== 'all') {
        const targetReg = actionRegion.toLowerCase();
        if (!item.clientLocation.toLowerCase().includes(targetReg)) return false;
      }

      if (actionDistrict !== 'all') {
        const targetDist = actionDistrict.toLowerCase();
        if (!item.clientLocation.toLowerCase().includes(targetDist)) return false;
      }

      // Agent filter
      if (actionAgent !== 'all') {
        const hasAgent =
          item.agents && item.agents.length > 0
            ? item.agents.some(
                (ag) =>
                  ag.toLowerCase() === actionAgent.toLowerCase() ||
                  ag.toLowerCase().includes(actionAgent.toLowerCase())
              )
            : item.agentUsername.toLowerCase().includes(actionAgent.toLowerCase());
        if (!hasAgent) return false;
      }

      // Biriktirilgan agent filter (tarixiy biriktirish vaqtiga qarab)
      if (actionAssignedAgent !== 'all') {
        const clientObj = item.clientId ? internalClientsMap.get(item.clientId) : undefined;
        if (!clientObj) return false;
        const assignedAtAction = getClientAssignedAgentAtTime(clientObj, item.timestamp);
        if (assignedAtAction !== actionAssignedAgent) return false;
      }

      // Search
      if (deferredActionSearch.trim()) {
        const q = deferredActionSearch.toLowerCase().trim();
        const mName = item.clientName.toLowerCase().includes(q);
        const mPhone = item.clientPhone.toLowerCase().includes(q);
        const mLoc = item.clientLocation.toLowerCase().includes(q);
        const mProd = item.deliveredProductsDesc.toLowerCase().includes(q);
        const mRet = item.returnedProductsDesc.toLowerCase().includes(q);
        if (!mName && !mPhone && !mLoc && !mProd && !mRet) return false;
      }

      return true;
    });
  }, [
    allActionItems,
    actionStartDate,
    actionEndDate,
    selectedActionType,
    actionRegion,
    actionDistrict,
    actionAgent,
    actionAssignedAgent,
    internalClientsMap,
    deferredActionSearch,
  ]);

  // Group / Consolidate actions by client for the selected date range & apply action count filter
  const consolidatedActionItems = useMemo(() => {
    const map = new Map<string, {
      key: string;
      clientName: string;
      clientPhone: string;
      clientLocation: string;
      totalActionsCount: number;
      visitCount: number;
      callCount: number;
      callAndVisitCount: number;
      actionSummaryLabel: string;
      agents: string[];
      lastTimestamp: string;
      firstTimestamp: string;
      receiptNaqd: number;
      receiptKarta: number;
      receiptBank: number;
      receiptQr: number;
      totalReceipt: number;
      deliveredProductsDesc: string;
      deliveredCreditSum: number;
      deliveredPaidSum: number;
      totalDeliveredSum: number;
      returnedProductsDesc: string;
      returnedCount: number;
      notes: string[];
      rawItems: AnalyticsActionItem[];
    }>();

    baseFilteredActionItems.forEach((item) => {
      const nameKey = (item.clientName || 'Noma\'lum').trim().toLowerCase();
      const phoneKey = (item.clientPhone || '').trim();
      const groupKey = `${nameKey}___${phoneKey}`;

      let group = map.get(groupKey);
      if (!group) {
        group = {
          key: groupKey,
          clientName: item.clientName || 'Noma\'lum',
          clientPhone: item.clientPhone || '-',
          clientLocation: item.clientLocation || '-',
          totalActionsCount: 0,
          visitCount: 0,
          callCount: 0,
          callAndVisitCount: 0,
          actionSummaryLabel: '',
          agents: [],
          lastTimestamp: item.timestamp,
          firstTimestamp: item.timestamp,
          receiptNaqd: 0,
          receiptKarta: 0,
          receiptBank: 0,
          receiptQr: 0,
          totalReceipt: 0,
          deliveredProductsDesc: '',
          deliveredCreditSum: 0,
          deliveredPaidSum: 0,
          totalDeliveredSum: 0,
          returnedProductsDesc: '',
          returnedCount: 0,
          notes: [],
          rawItems: [],
        };
        map.set(groupKey, group);
      }

      group.totalActionsCount += 1;
      group.rawItems.push(item);

      if (item.timestamp) {
        if (!group.lastTimestamp || item.timestamp > group.lastTimestamp) {
          group.lastTimestamp = item.timestamp;
        }
        if (!group.firstTimestamp || item.timestamp < group.firstTimestamp) {
          group.firstTimestamp = item.timestamp;
        }
      }

      const act = (item.actionDone || '').toLowerCase();
      if (act.includes('telefon') && act.includes('joyiga')) {
        group.callAndVisitCount += 1;
      } else if (act.includes('telefon')) {
        group.callCount += 1;
      } else if (act.includes('joyiga')) {
        group.visitCount += 1;
      }

      if (item.agents && item.agents.length > 0) {
        item.agents.forEach((ag) => {
          if (ag && !group.agents.includes(ag)) group.agents.push(ag);
        });
      } else if (item.agentUsername && !group.agents.includes(item.agentUsername)) {
        group.agents.push(item.agentUsername);
      }

      group.receiptNaqd += item.receiptNaqd || 0;
      group.receiptKarta += item.receiptKarta || 0;
      group.receiptBank += item.receiptBank || 0;
      group.receiptQr += item.receiptQr || 0;
      group.totalReceipt += item.totalReceipt || 0;

      group.deliveredCreditSum += item.deliveredCreditSum || 0;
      group.deliveredPaidSum += item.deliveredPaidSum || 0;
      group.totalDeliveredSum += item.totalDeliveredSum || 0;

      group.returnedCount += item.returnedCount || 0;

      if (item.note && item.note.trim() && !group.notes.includes(item.note.trim())) {
        group.notes.push(item.note.trim());
      }
    });

    const parsedMinCount = parseInt(minActionCount, 10);
    const parsedMaxCount = parseInt(maxActionCount, 10);

    const result: Array<{
      key: string;
      clientName: string;
      clientPhone: string;
      clientLocation: string;
      totalActionsCount: number;
      visitCount: number;
      callCount: number;
      callAndVisitCount: number;
      actionSummaryLabel: string;
      agents: string[];
      lastTimestamp: string;
      firstTimestamp: string;
      receiptNaqd: number;
      receiptKarta: number;
      receiptBank: number;
      receiptQr: number;
      totalReceipt: number;
      deliveredProductsDesc: string;
      deliveredCreditSum: number;
      deliveredPaidSum: number;
      totalDeliveredSum: number;
      returnedProductsDesc: string;
      returnedCount: number;
      notes: string[];
      rawItems: AnalyticsActionItem[];
    }> = [];

    map.forEach((group) => {
      // Filter by action count
      if (actionCountQuickFilter === '1' && group.totalActionsCount !== 1) return;
      if (actionCountQuickFilter === '2+' && group.totalActionsCount < 2) return;
      if (actionCountQuickFilter === '3+' && group.totalActionsCount < 3) return;
      if (actionCountQuickFilter === '5+' && group.totalActionsCount < 5) return;

      if (!isNaN(parsedMinCount) && parsedMinCount > 0 && group.totalActionsCount < parsedMinCount) return;
      if (!isNaN(parsedMaxCount) && parsedMaxCount > 0 && group.totalActionsCount > parsedMaxCount) return;

      group.rawItems.sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));

      const agentParenthesis =
        group.agents.length > 1
          ? ` (${group.agents.length === 2 ? 'ikkala agent' : `${group.agents.length} ta agent`}: ${group.agents.map(getAgentDisplayName).join(', ')})`
          : '';

      if (group.totalActionsCount === 1) {
        group.actionSummaryLabel = `${group.rawItems[0]?.actionDone || 'Joyiga borildi'} (1 marta)${agentParenthesis}`;
      } else if (group.visitCount === group.totalActionsCount) {
        group.actionSummaryLabel = `Joyiga borildi (${group.totalActionsCount} marta)${agentParenthesis}`;
      } else if (group.callCount === group.totalActionsCount) {
        group.actionSummaryLabel = `Telefon qilindi (${group.totalActionsCount} marta)${agentParenthesis}`;
      } else if (group.callAndVisitCount === group.totalActionsCount) {
        group.actionSummaryLabel = `Tel + Joyiga borildi (${group.totalActionsCount} marta)${agentParenthesis}`;
      } else {
        const parts: string[] = [];
        if (group.visitCount > 0) parts.push(`${group.visitCount}x Joyiga borildi`);
        if (group.callCount > 0) parts.push(`${group.callCount}x Telefon qilindi`);
        if (group.callAndVisitCount > 0) parts.push(`${group.callAndVisitCount}x Tel+Joyiga`);
        const remaining = group.totalActionsCount - (group.visitCount + group.callCount + group.callAndVisitCount);
        if (remaining > 0) parts.push(`${remaining}x Boshqa`);
        group.actionSummaryLabel = `${group.totalActionsCount} marta (${parts.join(', ')})${agentParenthesis}`;
      }

      const delSet = new Set<string>();
      group.rawItems.forEach((ri) => {
        if (ri.deliveredProductsDesc && ri.deliveredProductsDesc !== '-') {
          ri.deliveredProductsDesc.split(',').forEach((p) => {
            const clean = p.trim();
            if (clean) delSet.add(clean);
          });
        }
      });
      group.deliveredProductsDesc = Array.from(delSet).join(', ');

      const retSet = new Set<string>();
      group.rawItems.forEach((ri) => {
        if (ri.returnedProductsDesc && ri.returnedProductsDesc !== '-') {
          ri.returnedProductsDesc.split(',').forEach((r) => {
            const clean = r.trim();
            if (clean) retSet.add(clean);
          });
        }
      });
      group.returnedProductsDesc = Array.from(retSet).join(', ');

      result.push(group);
    });

    result.sort((a, b) => {
      if (actionCountSort === 'count_desc') {
        if (b.totalActionsCount !== a.totalActionsCount) return b.totalActionsCount - a.totalActionsCount;
      } else if (actionCountSort === 'count_asc') {
        if (a.totalActionsCount !== b.totalActionsCount) return a.totalActionsCount - b.totalActionsCount;
      }
      return (b.lastTimestamp || '').localeCompare(a.lastTimestamp || '');
    });
    return result;
  }, [baseFilteredActionItems, actionCountQuickFilter, minActionCount, maxActionCount, actionCountSort]);

  // Final filteredActionItems (respects action count filters as well)
  const filteredActionItems = useMemo(() => {
    const allowedClientKeys = new Set(consolidatedActionItems.map((g) => g.key));
    return baseFilteredActionItems.filter((item) => {
      const nameKey = (item.clientName || 'Noma\'lum').trim().toLowerCase();
      const phoneKey = (item.clientPhone || '').trim();
      return allowedClientKeys.has(`${nameKey}___${phoneKey}`);
    });
  }, [baseFilteredActionItems, consolidatedActionItems]);

  // 4-Blok Aggregates & KPI
  const actionStats = useMemo(() => {
    let callCount = 0;
    let visitCount = 0;
    let callAndVisitCount = 0;

    let naqdSum = 0;
    let kartaSum = 0;
    let bankSum = 0;
    let qrSum = 0;
    let totalReceipts = 0;

    let creditDelivSum = 0;
    let paidDelivSum = 0;
    let totalDeliveredSum = 0;

    let returnedProductsCount = 0;

    filteredActionItems.forEach((i) => {
      const act = i.actionDone.toLowerCase();
      if (act.includes('telefon') && act.includes('joyiga')) {
        callAndVisitCount++;
      } else if (act.includes('telefon')) {
        callCount++;
      } else if (act.includes('joyiga')) {
        visitCount++;
      }

      naqdSum += i.receiptNaqd;
      kartaSum += i.receiptKarta;
      bankSum += i.receiptBank;
      qrSum += i.receiptQr;
      totalReceipts += i.totalReceipt;

      creditDelivSum += i.deliveredCreditSum;
      paidDelivSum += i.deliveredPaidSum;
      totalDeliveredSum += i.totalDeliveredSum;

      returnedProductsCount += i.returnedCount;
    });

    return {
      totalActions: filteredActionItems.length,
      callCount,
      visitCount,
      callAndVisitCount,
      naqdSum,
      kartaSum,
      bankSum,
      qrSum,
      totalReceipts,
      creditDelivSum,
      paidDelivSum,
      totalDeliveredSum,
      returnedProductsCount,
    };
  }, [filteredActionItems]);

  // 4-Blok Excel Export with solid black borders
  const formatActionEntriesDesc = (
    entries: ActionProductEntryRef[] | undefined,
    fallbackDesc: string,
    variant: ProductNameVariant
  ): string => {
    if (variant !== 'secondary' || !entries || entries.length === 0) return fallbackDesc;
    const seen = new Set<string>();
    entries.forEach((e) => {
      const rName = resolveRawProductNameByVariant(e.name, variant, internalProducts, e.warehouseId);
      const label = `${rName} (${e.quantity} ${e.unit})`;
      seen.add(label);
    });
    return Array.from(seen).join(', ');
  };

  const handleExportActionsExcel = async () => {
    const variant = await requestExportVariant({ actionLabel: 'Agentlar amaliyotlari (Excel)' });
    if (!variant) return;
    try {
      setIsExportingActions(true);
      const dateTitle = `${actionStartDate || 'Boshi'} dan ${actionEndDate || 'Hozirgacha'}`;
      const actionLabel =
        selectedActionType === 'all'
          ? "Barcha amallar"
          : selectedActionType === 'telefon qilindi'
          ? "Telefon qilingan"
          : selectedActionType === 'joyiga borildi'
          ? "Joyiga borilgan"
          : "Telefon + Joyiga borilgan";

      if (actionViewMode === 'consolidated') {
        const exportList: ActionExportItem[] = consolidatedActionItems.map((g, idx) => {
          const mappedRaw = g.rawItems.map((ri) => ({
            ...ri,
            deliveredProductsDesc: formatActionEntriesDesc(
              ri.deliveredEntries,
              ri.deliveredProductsDesc,
              variant
            ),
            returnedProductsDesc: formatActionEntriesDesc(
              ri.returnedEntries,
              ri.returnedProductsDesc,
              variant
            ),
            agentUsername:
              ri.agents && ri.agents.length > 0
                ? ri.agents.map(getAgentDisplayName).join(', ')
                : getAgentDisplayName(ri.agentUsername),
          }));
          const consDelDesc =
            variant === 'secondary'
              ? Array.from(
                  new Set(
                    mappedRaw
                      .flatMap((ri) =>
                        ri.deliveredProductsDesc && ri.deliveredProductsDesc !== '-'
                          ? ri.deliveredProductsDesc.split(',').map((s) => s.trim())
                          : []
                      )
                      .filter(Boolean)
                  )
                ).join(', ')
              : g.deliveredProductsDesc;
          const consRetDesc =
            variant === 'secondary'
              ? Array.from(
                  new Set(
                    mappedRaw
                      .flatMap((ri) =>
                        ri.returnedProductsDesc && ri.returnedProductsDesc !== '-'
                          ? ri.returnedProductsDesc.split(',').map((s) => s.trim())
                          : []
                      )
                      .filter(Boolean)
                  )
                ).join(', ')
              : g.returnedProductsDesc;

          return {
            id: `cons_${idx}`,
            timestamp: g.lastTimestamp,
            agentUsername: g.agents.map(getAgentDisplayName).join(', '),
            clientName: g.clientName,
            clientPhone: g.clientPhone,
            clientLocation: g.clientLocation,
            actionDone: g.actionSummaryLabel,
            actionCount: g.totalActionsCount,
            actionTypeCounts: {
              total: g.totalActionsCount,
              visit: g.visitCount,
              call: g.callCount,
              both: g.callAndVisitCount,
            },
            receiptNaqd: g.receiptNaqd,
            receiptKarta: g.receiptKarta,
            receiptBank: g.receiptBank,
            receiptQr: g.receiptQr,
            totalReceipt: g.totalReceipt,
            deliveredProductsDesc: consDelDesc,
            deliveredCreditSum: g.deliveredCreditSum,
            deliveredPaidSum: g.deliveredPaidSum,
            totalDeliveredSum: g.totalDeliveredSum,
            returnedProductsDesc: consRetDesc,
            returnedCount: g.returnedCount,
            note: g.notes.join('; ') || '-',
            rawItems: mappedRaw,
          };
        });
        await exportAgentActionsToExcel(
          exportList,
          dateTitle,
          actionLabel,
          true
        );
      } else {
        await exportAgentActionsToExcel(
          filteredActionItems.map((ri) => ({
            ...ri,
            deliveredProductsDesc: formatActionEntriesDesc(
              ri.deliveredEntries,
              ri.deliveredProductsDesc,
              variant
            ),
            returnedProductsDesc: formatActionEntriesDesc(
              ri.returnedEntries,
              ri.returnedProductsDesc,
              variant
            ),
            agentUsername:
              ri.agents && ri.agents.length > 0
                ? ri.agents.map(getAgentDisplayName).join(', ')
                : getAgentDisplayName(ri.agentUsername),
          })),
          dateTitle,
          actionLabel,
          false
        );
      }
    } catch (err) {
      console.error("Actions Excel export error:", err);
    } finally {
      setIsExportingActions(false);
    }
  };

  const isActionFilterActive =
    actionSearch.trim() !== '' ||
    actionRegion !== 'all' ||
    actionDistrict !== 'all' ||
    actionAgent !== 'all' ||
    actionAssignedAgent !== 'all' ||
    selectedActionType !== 'all' ||
    actionCountQuickFilter !== 'all' ||
    minActionCount.trim() !== '' ||
    maxActionCount.trim() !== '' ||
    actionCountSort !== 'date_desc';

  // =========================================================================
  // 5-BLOK DATA & STATES (So'mda (kurs bilan) qabul qilingan to'lovlar va mahsulot to'lovlari)
  // =========================================================================
  const [b5DatePreset, setB5DatePreset] = useState<'all' | 'today' | 'yesterday' | 'last7' | 'thisMonth' | 'custom'>('all');
  const [b5StartDate, setB5StartDate] = useState<string>('');
  const [b5EndDate, setB5EndDate] = useState<string>('');
  const [b5PurposeFilter, setB5PurposeFilter] = useState<'all' | 'payment' | 'product'>('all');
  const [b5MethodFilter, setB5MethodFilter] = useState<string>('all');
  const [b5AuthorFilter, setB5AuthorFilter] = useState<string>('all');
  const [b5AssignedAgentFilter, setB5AssignedAgentFilter] = useState<string>('all');
  const [b5SortMode, setB5SortMode] = useState<'date_desc' | 'date_asc' | 'uzs_desc' | 'usd_desc' | 'rate_desc'>('date_desc');
  const [b5Search, setB5Search] = useState<string>('');
  const deferredB5Search = useDeferredValue(b5Search);
  const [isExportingB5, setIsExportingB5] = useState<boolean>(false);
  const [b5ViewMode, setB5ViewMode] = useState<'grouped' | 'flat'>('grouped');
  const [b5ExpandedMonths, setB5ExpandedMonths] = useState<Record<string, boolean>>({});
  const [b5ExpandedDays, setB5ExpandedDays] = useState<Record<string, boolean>>({});

  const toB5LocalYMD = (raw?: string | null, fallback = ''): string => {
    if (!raw) return fallback;
    const trimmed = String(raw).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
    const d = new Date(trimmed);
    if (!isNaN(d.getTime())) {
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return `${y}-${m}-${day}`;
    }
    return trimmed.length >= 10 ? trimmed.slice(0, 10) : fallback;
  };

  const handleB5DatePresetChange = (preset: 'all' | 'today' | 'yesterday' | 'last7' | 'thisMonth' | 'custom') => {
    setB5DatePreset(preset);
    setB5ExpandedMonths({});
    setB5ExpandedDays({});
    const now = new Date();
    const fmtYmd = (dt: Date) =>
      `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
    const todayStr = fmtYmd(now);
    if (preset === 'all') {
      setB5StartDate('');
      setB5EndDate('');
    } else if (preset === 'today') {
      setB5StartDate(todayStr);
      setB5EndDate(todayStr);
    } else if (preset === 'yesterday') {
      const y = new Date(now);
      y.setDate(now.getDate() - 1);
      const yStr = fmtYmd(y);
      setB5StartDate(yStr);
      setB5EndDate(yStr);
    } else if (preset === 'last7') {
      const p7 = new Date(now);
      p7.setDate(now.getDate() - 7);
      setB5StartDate(fmtYmd(p7));
      setB5EndDate(todayStr);
    } else if (preset === 'thisMonth') {
      const firstDay = `${todayStr.slice(0, 7)}-01`;
      setB5StartDate(firstDay);
      setB5EndDate(todayStr);
    }
  };

  // Extract all payment transactions (both UZS-to-USD converted & direct USD payments, for plain payments & product deliveries)
  const allUzsConversionItems = useMemo<UzsConversionAnalyticsItem[]>(() => {
    if (effectiveBlockView !== 'block5') return [];
    const items: UzsConversionAnalyticsItem[] = [];
    const round2 = (n: number) => Math.round(n * 100) / 100;

    const pushSplitItems = (
      splits: Array<{
        method?: string;
        methodLabel?: string;
        amount?: number;
        amountUzs?: number;
        exchangeRate?: number;
      }>,
      base: {
        idPrefix: string;
        timestamp: string;
        dateStr: string;
        clientId: string;
        clientName: string;
        clientPhone: string;
        purpose: 'payment' | 'product';
        purposeLabel: string;
        fallbackMethodLabel: string;
        author: string;
        note: string;
        productsSummary?: string;
      }
    ) => {
      const validSplits = splits.filter((sp) => sp && (sp.amount || 0) > 0);
      if (validSplits.length === 0) return;

      const convertedSplits = validSplits.filter((sp) => Boolean(sp.amountUzs && sp.amountUzs > 0));
      const pureUsdSplits = validSplits.filter((sp) => !sp.amountUzs || sp.amountUzs <= 0);

      // If 1 converted UZS split + 1+ pure USD splits exist in the same payment action,
      // merge them into a single row so so'm, pure USD, and total USD are clearly displayed side-by-side.
      if (convertedSplits.length === 1 && pureUsdSplits.length > 0) {
        const conv = convertedSplits[0];
        const convUsd = round2(conv.amount || 0);
        const convUzs = Math.round(conv.amountUzs || 0);
        const rate =
          conv.exchangeRate && conv.exchangeRate > 0
            ? conv.exchangeRate
            : Math.round(convUzs / (conv.amount || 1));
        const pureUsd = round2(pureUsdSplits.reduce((sum, sp) => sum + (sp.amount || 0), 0));
        const convLabel = conv.methodLabel || base.fallbackMethodLabel;
        const pureLabels = Array.from(
          new Set(pureUsdSplits.map((sp) => (sp.methodLabel || 'Sof $').trim()))
        ).join(', ');
        const combinedLabel =
          pureLabels.toLowerCase().includes('$') || pureLabels.toLowerCase().includes('dollar')
            ? `${convLabel} + ${pureLabels}`
            : `${convLabel} + ${pureLabels} ($)`;

        items.push({
          id: `${base.idPrefix}_mixed`,
          timestamp: base.timestamp,
          dateStr: base.dateStr,
          clientId: base.clientId,
          clientName: base.clientName,
          clientPhone: base.clientPhone,
          purpose: base.purpose,
          purposeLabel: base.purposeLabel,
          paymentMethod: conv.method || 'naqd',
          paymentMethodLabel: combinedLabel,
          isConverted: true,
          amountUzs: convUzs,
          exchangeRate: rate,
          convertedUsd: convUsd,
          directUsd: pureUsd,
          amountUsd: round2(convUsd + pureUsd),
          author: base.author,
          note: base.note,
          productsSummary: base.productsSummary,
          methodBreakdowns: validSplits.map((sp) => {
            const spConverted = Boolean(sp.amountUzs && sp.amountUzs > 0);
            return {
              method: sp.method || 'naqd',
              methodLabel: sp.methodLabel || base.fallbackMethodLabel,
              amountUzs: spConverted ? Math.round(sp.amountUzs || 0) : 0,
              amountUsd: round2(sp.amount || 0),
              isConverted: spConverted,
            };
          }),
        });
        return;
      }

      validSplits.forEach((sp, spIdx) => {
        const isConverted = Boolean(sp.amountUzs && sp.amountUzs > 0);
        const usd = round2(sp.amount || 0);
        const uzs = isConverted ? Math.round(sp.amountUzs || 0) : 0;
        const rate = isConverted
          ? sp.exchangeRate && sp.exchangeRate > 0
            ? sp.exchangeRate
            : Math.round(uzs / (sp.amount || 1))
          : 0;
        items.push({
          id: `${base.idPrefix}_${spIdx}`,
          timestamp: base.timestamp,
          dateStr: base.dateStr,
          clientId: base.clientId,
          clientName: base.clientName,
          clientPhone: base.clientPhone,
          purpose: base.purpose,
          purposeLabel: base.purposeLabel,
          paymentMethod: sp.method || 'naqd',
          paymentMethodLabel: sp.methodLabel || base.fallbackMethodLabel,
          isConverted,
          amountUzs: uzs,
          exchangeRate: rate,
          convertedUsd: isConverted ? usd : 0,
          directUsd: isConverted ? 0 : usd,
          amountUsd: usd,
          author: base.author,
          note: base.note,
          productsSummary: base.productsSummary,
        });
      });
    };

    const pushFinancialActionItem = (
      fin: Omit<NonNullable<DailyPlanItem['financialAction']>, 'method'> & {
        method?: NonNullable<DailyPlanItem['financialAction']>['method'];
      },
      meta: {
        idPrefix: string;
        timestamp: string;
        dateStr: string;
        clientId: string;
        clientName: string;
        clientPhone: string;
        author: string;
        note: string;
      }
    ) => {
      const splits = fin.splits;
      if (splits && splits.length > 0) {
        pushSplitItems(splits, {
          idPrefix: meta.idPrefix,
          timestamp: meta.timestamp,
          dateStr: meta.dateStr,
          clientId: meta.clientId,
          clientName: meta.clientName,
          clientPhone: meta.clientPhone,
          purpose: 'payment',
          purposeLabel: "Shunchaki to'lov",
          fallbackMethodLabel: fin.methodLabel || "To'lov",
          author: meta.author,
          note: meta.note,
        });
      } else {
        const isConverted = Boolean(fin.amountUzs && fin.amountUzs > 0);
        const usd = round2(fin.amount);
        const rate = isConverted
          ? fin.exchangeRate && fin.exchangeRate > 0
            ? fin.exchangeRate
            : Math.round((fin.amountUzs || 0) / fin.amount)
          : 0;
        items.push({
          id: meta.idPrefix,
          timestamp: meta.timestamp,
          dateStr: meta.dateStr,
          clientId: meta.clientId,
          clientName: meta.clientName,
          clientPhone: meta.clientPhone,
          purpose: 'payment',
          purposeLabel: "Shunchaki to'lov",
          paymentMethod: fin.method || 'naqd',
          paymentMethodLabel: fin.methodLabel || "To'lov",
          isConverted,
          amountUzs: isConverted ? Math.round(fin.amountUzs || 0) : 0,
          exchangeRate: rate,
          convertedUsd: isConverted ? usd : 0,
          directUsd: isConverted ? 0 : usd,
          amountUsd: usd,
          author: meta.author,
          note: meta.note,
        });
      }
    };

    const pushDeliveryPaymentItem = (
      dp: NonNullable<DailyPlanItem['deliveryPayment']>,
      meta: {
        idPrefix: string;
        timestamp: string;
        dateStr: string;
        clientId: string;
        clientName: string;
        clientPhone: string;
        author: string;
        note: string;
        productsSummary?: string;
      }
    ) => {
      if (dp.splits && dp.splits.length > 0) {
        pushSplitItems(dp.splits, {
          idPrefix: meta.idPrefix,
          timestamp: meta.timestamp,
          dateStr: meta.dateStr,
          clientId: meta.clientId,
          clientName: meta.clientName,
          clientPhone: meta.clientPhone,
          purpose: 'product',
          purposeLabel: 'Mahsulot uchun',
          fallbackMethodLabel: dp.paymentLabel || "Mahsulot to'lovi",
          author: meta.author,
          note: meta.note,
          productsSummary: meta.productsSummary,
        });
      } else {
        const isConverted = Boolean(dp.paidAmountUzs && dp.paidAmountUzs > 0);
        const usd = round2(dp.paidAmount);
        const rate = isConverted
          ? dp.exchangeRate && dp.exchangeRate > 0
            ? dp.exchangeRate
            : Math.round((dp.paidAmountUzs || 0) / dp.paidAmount)
          : 0;
        items.push({
          id: meta.idPrefix,
          timestamp: meta.timestamp,
          dateStr: meta.dateStr,
          clientId: meta.clientId,
          clientName: meta.clientName,
          clientPhone: meta.clientPhone,
          purpose: 'product',
          purposeLabel: 'Mahsulot uchun',
          paymentMethod: dp.paymentType || 'naqd',
          paymentMethodLabel: dp.paymentLabel || "Mahsulot to'lovi",
          isConverted,
          amountUzs: isConverted ? Math.round(dp.paidAmountUzs || 0) : 0,
          exchangeRate: rate,
          convertedUsd: isConverted ? usd : 0,
          directUsd: isConverted ? 0 : usd,
          amountUsd: usd,
          author: meta.author,
          note: meta.note,
          productsSummary: meta.productsSummary,
        });
      }
    };

    // Track raw action/completion dates + amounts covered by plans so orphaned/shifted _fin or _prod logs don't duplicate
    const coveredPlanFinSignatures = new Set<string>();
    const coveredPlanProdSignatures = new Set<string>();

    // 1. From DailyPlans (actionsHistory & top-level fields with complete fallback parity)
    internalPlans.forEach((plan) => {
      const client = internalClientsMap.get(plan.clientId);
      const clientName = plan.clientName || client?.name || "Noma'lum mijoz";
      const clientPhone = plan.clientPhone || client?.phone || '';
      const planDateFallback = getPlanDateKey(plan);

      const rawActions =
        plan.actionsHistory && plan.actionsHistory.length > 0
          ? plan.actionsHistory
          : plan.actionDone || plan.financialAction || plan.productsDelivered || plan.deliveryPayment
          ? [
              {
                timestamp: plan.lastExecutedAt || plan.completedAt || plan.closedAt || plan.createdAt,
                author: plan.lastExecutedBy || plan.closedBy || plan.agentUsername,
                actionDone: plan.actionDone || ('joyiga borildi' as const),
                financialAction: plan.financialAction,
                deliveryPayment: plan.deliveryPayment,
                productsDelivered: plan.productsDelivered,
                productsReturned: plan.productsReturned,
                reportNote: plan.reportNote,
              },
            ]
          : [];

      let anyActionHadFin = false;
      let anyActionHadDeliveryPay = false;

      rawActions.forEach((act, actIdx) => {
        const ts = act.timestamp || plan.lastExecutedAt || plan.completedAt || plan.closedAt || plan.createdAt;
        const dateStr =
          rawActions.length === 1 && planDateFallback
            ? planDateFallback
            : toB5LocalYMD(ts, planDateFallback);
        const alignedTs = alignTimestampToDateStr(ts, dateStr);
        const author = act.author || plan.lastExecutedBy || plan.closedBy || plan.agentUsername || 'agentp1';

        const candidateRawDates = new Set<string>(
          [
            dateStr,
            toB5LocalYMD(ts),
            toB5LocalYMD(plan.completedAt),
            toB5LocalYMD(plan.createdAt),
            toB5LocalYMD(plan.closedAt),
            ...(act.productsDelivered || []).map((p) => toB5LocalYMD((p as any).date)),
          ].filter(Boolean)
        );

        // A. Shunchaki to'lov (Section 2: financialAction)
        const fin = act.financialAction;
        if (fin && fin.amount > 0) {
          anyActionHadFin = true;
          const finAmt = round2(fin.amount);
          candidateRawDates.forEach((d) => {
            coveredPlanFinSignatures.add(`${plan.clientId}_${d}_${finAmt}`);
          });
          pushFinancialActionItem(fin, {
            idPrefix: fin.splits && fin.splits.length > 0 ? `plan_fin_sp_${plan.id}_${actIdx}` : `plan_fin_${plan.id}_${actIdx}`,
            timestamp: alignedTs,
            dateStr,
            clientId: plan.clientId,
            clientName,
            clientPhone,
            author,
            note: fin.note || act.reportNote || '',
          });
        }

        // B. Mahsulot uchun to'lov (Section 3: deliveryPayment)
        const dp =
          act.deliveryPayment || (rawActions.length === 1 ? plan.deliveryPayment : undefined);
        if (dp && dp.paidAmount > 0) {
          anyActionHadDeliveryPay = true;
          const dpPaid = round2(dp.paidAmount);
          candidateRawDates.forEach((d) => {
            coveredPlanProdSignatures.add(`${plan.clientId}_${d}_${dpPaid}`);
          });
          const prods = act.productsDelivered || plan.productsDelivered || [];
          const prodSummary = prods
            .map((p) => `${p.name} (${p.quantity} ${p.unit})`)
            .join(', ');
          pushDeliveryPaymentItem(dp, {
            idPrefix: `plan_deliv_${plan.id}_${actIdx}`,
            timestamp: alignedTs,
            dateStr,
            clientId: plan.clientId,
            clientName,
            clientPhone,
            author,
            note: act.reportNote || plan.reportNote || '',
            productsSummary: prodSummary,
          });
        }
      });

      // Fallback if actionsHistory existed without top-level financialAction / deliveryPayment
      if (!anyActionHadFin && plan.financialAction && plan.financialAction.amount > 0) {
        const ts = plan.lastExecutedAt || plan.completedAt || plan.closedAt || plan.createdAt;
        const dateStr = planDateFallback || toB5LocalYMD(ts);
        const alignedTs = alignTimestampToDateStr(ts, dateStr);
        const author = plan.lastExecutedBy || plan.closedBy || plan.agentUsername || 'agentp1';
        const finAmt = round2(plan.financialAction.amount);
        [dateStr, toB5LocalYMD(ts), toB5LocalYMD(plan.completedAt), toB5LocalYMD(plan.createdAt)]
          .filter(Boolean)
          .forEach((d) => coveredPlanFinSignatures.add(`${plan.clientId}_${d}_${finAmt}`));
        pushFinancialActionItem(plan.financialAction, {
          idPrefix: `plan_fin_top_${plan.id}`,
          timestamp: alignedTs,
          dateStr,
          clientId: plan.clientId,
          clientName,
          clientPhone,
          author,
          note: plan.financialAction.note || plan.reportNote || '',
        });
      }

      if (!anyActionHadDeliveryPay && plan.deliveryPayment && plan.deliveryPayment.paidAmount > 0) {
        const ts = plan.lastExecutedAt || plan.completedAt || plan.closedAt || plan.createdAt;
        const dateStr = planDateFallback || toB5LocalYMD(ts);
        const alignedTs = alignTimestampToDateStr(ts, dateStr);
        const author = plan.lastExecutedBy || plan.closedBy || plan.agentUsername || 'agentp1';
        const dpPaid = round2(plan.deliveryPayment.paidAmount);
        [dateStr, toB5LocalYMD(ts), toB5LocalYMD(plan.completedAt), toB5LocalYMD(plan.createdAt)]
          .filter(Boolean)
          .forEach((d) => coveredPlanProdSignatures.add(`${plan.clientId}_${d}_${dpPaid}`));
        const prodSummary = (plan.productsDelivered || [])
          .map((p) => `${p.name} (${p.quantity} ${p.unit})`)
          .join(', ');
        pushDeliveryPaymentItem(plan.deliveryPayment, {
          idPrefix: `plan_deliv_top_${plan.id}`,
          timestamp: alignedTs,
          dateStr,
          clientId: plan.clientId,
          clientName,
          clientPhone,
          author,
          note: plan.reportNote || '',
          productsSummary: prodSummary,
        });
      }
    });

    // Build index of plan-derived payments per clientId+date+purpose to safely recover any orphaned _fin / paid product_added logs without double-counting
    const planTotalsByClientDatePurpose = new Map<string, { usd: number; uzs: number }>();
    items.forEach((it) => {
      const key = `${it.clientId}_${it.dateStr}_${it.purpose}`;
      const cur = planTotalsByClientDatePurpose.get(key) || { usd: 0, uzs: 0 };
      cur.usd = round2(cur.usd + it.amountUsd);
      cur.uzs += it.amountUzs;
      planTotalsByClientDatePurpose.set(key, cur);
    });

    // 2. From Client Audit Logs (standalone QuickPaymentModal + orphaned plan-linked payment/product logs)
    internalClients.forEach((client) => {
      if (!client.logs || client.logs.length === 0) return;
      client.logs.forEach((log) => {
        const logId = String(log.id || '');
        if (
          log.type === 'visit_action' ||
          log.type === 'created' ||
          logId.endsWith('_fin_edit') ||
          logId.endsWith('_prod_edit') ||
          logId.endsWith('_whdebt') ||
          logId.endsWith('_ret')
        ) {
          return;
        }
        const text = `${log.title || ''} ${log.details || ''}`.toLowerCase();
        if (
          text.includes("qarz qo'shildi") ||
          text.includes("qarzdorlik qo'shildi") ||
          (log.paymentMethodLabel || '').toLowerCase().includes("qarz qo'shish")
        ) {
          return;
        }

        const isConverted = Boolean(log.amountUzs && log.amountUzs > 0);
        const logDateStr = toB5LocalYMD(log.timestamp);

        if (log.type === 'product_added') {
          const mLabelLower = (log.paymentMethodLabel || '').toLowerCase();
          const hasPaidLabel =
            isConverted ||
            (Boolean(log.paymentMethodLabel) &&
              !mLabelLower.includes('qarz') &&
              !mLabelLower.includes('nasiya') &&
              !mLabelLower.includes('chegirma'));
          if (!hasPaidLabel) return;

          // Skip if already represented by a plan deliveryPayment item on the same client+date
          const existingProdPay = planTotalsByClientDatePurpose.get(
            `${client.id}_${logDateStr}_product`
          );
          if (existingProdPay && (existingProdPay.usd > 0 || existingProdPay.uzs > 0)) {
            return;
          }

          const rate = isConverted
            ? log.exchangeRate && log.exchangeRate > 0
              ? log.exchangeRate
              : 12800
            : 0;
          let paidUsd = 0;
          const labelUsdMatch = (log.paymentMethodLabel || '').match(/([\d\s.,]+)\s*USD/i);
          if (labelUsdMatch && labelUsdMatch[1]) {
            const parsed = parseFloat(labelUsdMatch[1].replace(/[\s,]/g, ''));
            if (!isNaN(parsed) && parsed > 0) paidUsd = round2(parsed);
          }
          if (paidUsd <= 0) {
            const detUsdMatch = (log.details || '').match(/To'lov shakli:[^(]*\(([\d\s.,]+)\s*USD\)/i);
            if (detUsdMatch && detUsdMatch[1]) {
              const parsed = parseFloat(detUsdMatch[1].replace(/[\s,]/g, ''));
              if (!isNaN(parsed) && parsed > 0) paidUsd = round2(parsed);
            }
          }
          if (paidUsd <= 0 && isConverted && rate > 0) {
            paidUsd = round2((log.amountUzs || 0) / rate);
          }
          if (paidUsd <= 0) return;

          if (
            logId.endsWith('_prod') &&
            coveredPlanProdSignatures.has(`${client.id}_${logDateStr}_${round2(paidUsd)}`)
          ) {
            return;
          }

          const mLabel = log.paymentMethodLabel || "Mahsulot to'lovi";
          const mLower = mLabel.toLowerCase();
          const mKey = mLower.includes('karta')
            ? 'karta'
            : mLower.includes('bank')
            ? 'bank'
            : mLower.includes('qr')
            ? 'qr'
            : 'naqd';

          items.push({
            id: `client_prod_log_${client.id}_${log.id}`,
            timestamp: log.timestamp,
            dateStr: logDateStr,
            clientId: client.id,
            clientName: client.name,
            clientPhone: client.phone,
            purpose: 'product',
            purposeLabel: 'Mahsulot uchun',
            paymentMethod: mKey,
            paymentMethodLabel: mLabel,
            isConverted,
            amountUzs: isConverted ? Math.round(log.amountUzs || 0) : 0,
            exchangeRate: rate,
            convertedUsd: isConverted ? paidUsd : 0,
            directUsd: isConverted ? 0 : paidUsd,
            amountUsd: paidUsd,
            author: log.author || 'adminc',
            note: log.details || log.title || '',
          });
          return;
        }

        const isPaymentLog =
          isConverted ||
          Boolean(log.paymentMethodLabel) ||
          log.type === 'payment';

        if (!isPaymentLog) return;

        const rate = isConverted
          ? log.exchangeRate && log.exchangeRate > 0
            ? log.exchangeRate
            : 12800
          : 0;
        const calcUsd =
          log.amountChanged && log.amountChanged > 0
            ? round2(log.amountChanged)
            : isConverted && rate > 0
            ? round2((log.amountUzs || 0) / rate)
            : 0;

        if (calcUsd <= 0) return;

        // If this is a plan-linked _fin log, skip ONLY if plan-derived items already represent it on client+date or shifted plan signature
        if (logId.endsWith('_fin')) {
          const existingFinPay = planTotalsByClientDatePurpose.get(
            `${client.id}_${logDateStr}_payment`
          );
          if (
            (existingFinPay && (existingFinPay.usd > 0 || existingFinPay.uzs > 0)) ||
            coveredPlanFinSignatures.has(`${client.id}_${logDateStr}_${round2(calcUsd)}`)
          ) {
            return;
          }
        }

        const purpose = log.purpose === 'product' ? 'product' : 'payment';
        const mLabel = log.paymentMethodLabel || "To'lov";
        const mLower = mLabel.toLowerCase();
        const mKey = mLower.includes('karta')
          ? 'karta'
          : mLower.includes('bank')
          ? 'bank'
          : mLower.includes('qr')
          ? 'qr'
          : 'naqd';

        items.push({
          id: `client_log_${client.id}_${log.id}`,
          timestamp: log.timestamp,
          dateStr: logDateStr,
          clientId: client.id,
          clientName: client.name,
          clientPhone: client.phone,
          purpose,
          purposeLabel: purpose === 'product' ? 'Mahsulot uchun' : "Shunchaki to'lov",
          paymentMethod: mKey,
          paymentMethodLabel: mLabel,
          isConverted,
          amountUzs: isConverted ? Math.round(log.amountUzs || 0) : 0,
          exchangeRate: rate,
          convertedUsd: isConverted ? calcUsd : 0,
          directUsd: isConverted ? 0 : calcUsd,
          amountUsd: calcUsd,
          author: log.author || 'adminc',
          note: log.details || log.title || '',
        });
      });
    });

    return items;
  }, [effectiveBlockView, internalPlans, internalClients, internalClientsMap]);

  const uniqueB5Authors = useMemo(() => {
    const set = new Set<string>();
    allUzsConversionItems.forEach((item) => {
      if (item.author) set.add(item.author);
    });
    return Array.from(set).sort();
  }, [allUzsConversionItems]);

  const normalizeUzB5Search = (raw: string): string => {
    const cyrMap: Record<string, string> = {
      а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'j', з: 'z',
      и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r',
      с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 's', ч: 'ch', ш: 'sh',
      ъ: '', ь: '', э: 'e', ю: 'yu', я: 'ya', ў: 'o', қ: 'q', ғ: 'g', ҳ: 'h',
    };
    return raw
      .toLowerCase()
      .split('')
      .map((ch) => cyrMap[ch] ?? ch)
      .join('')
      .replace(/['‘’ʻʼ`]/g, '')
      .replace(/x/g, 'h')
      .replace(/\s+/g, ' ')
      .trim();
  };

  const isB5SearchActive = deferredB5Search.trim().length > 0;

  const filteredB5Items = useMemo(() => {
    const qRaw = deferredB5Search.toLowerCase().trim();
    const qNorm = normalizeUzB5Search(deferredB5Search);
    const qDigits = qRaw.replace(/[\s,_]/g, '');

    const list = allUzsConversionItems.filter((item) => {
      if (b5StartDate && item.dateStr < b5StartDate) return false;
      if (b5EndDate && item.dateStr > b5EndDate) return false;
      if (b5PurposeFilter !== 'all' && item.purpose !== b5PurposeFilter) return false;
      if (b5AuthorFilter !== 'all' && item.author !== b5AuthorFilter) return false;
      if (b5AssignedAgentFilter !== 'all') {
        const clientObj = item.clientId ? internalClientsMap.get(item.clientId) : undefined;
        if (!clientObj) return false;
        const assignedAtPayment = getClientAssignedAgentAtTime(
          clientObj,
          item.timestamp || item.dateStr
        );
        if (assignedAtPayment !== b5AssignedAgentFilter) return false;
      }
      if (b5MethodFilter !== 'all') {
        const target = b5MethodFilter.toLowerCase();
        if (item.methodBreakdowns && item.methodBreakdowns.length > 0) {
          const matched = item.methodBreakdowns.some((bd) =>
            `${bd.method} ${bd.methodLabel}`.toLowerCase().includes(target)
          );
          if (!matched) return false;
        } else {
          const mStr = `${item.paymentMethod} ${item.paymentMethodLabel}`.toLowerCase();
          if (!mStr.includes(target)) return false;
        }
      }
      if (qRaw) {
        const mName =
          item.clientName.toLowerCase().includes(qRaw) ||
          (qNorm.length > 0 && normalizeUzB5Search(item.clientName).includes(qNorm));
        const mPhone = (item.clientPhone || '').toLowerCase().includes(qRaw);
        const mAuthor =
          item.author.toLowerCase().includes(qRaw) ||
          getAgentDisplayName(item.author).toLowerCase().includes(qRaw);
        const mNote =
          (item.note || '').toLowerCase().includes(qRaw) ||
          (qNorm.length > 0 && normalizeUzB5Search(item.note || '').includes(qNorm));
        const mProd =
          (item.productsSummary || '').toLowerCase().includes(qRaw) ||
          (qNorm.length > 0 && normalizeUzB5Search(item.productsSummary || '').includes(qNorm));
        const mAmount =
          qDigits.length >= 2 &&
          /^\d+(\.\d+)?$/.test(qDigits) &&
          (String(item.amountUzs).includes(qDigits) ||
            String(item.amountUsd).includes(qDigits) ||
            String(item.directUsd).includes(qDigits));
        if (!mName && !mPhone && !mAuthor && !mNote && !mProd && !mAmount) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      if (b5SortMode === 'date_desc') return (b.timestamp || '').localeCompare(a.timestamp || '');
      if (b5SortMode === 'date_asc') return (a.timestamp || '').localeCompare(b.timestamp || '');
      if (b5SortMode === 'uzs_desc') return b.amountUzs - a.amountUzs;
      if (b5SortMode === 'usd_desc') return b.amountUsd - a.amountUsd;
      if (b5SortMode === 'rate_desc') return b.exchangeRate - a.exchangeRate;
      return 0;
    });

    return list;
  }, [
    allUzsConversionItems,
    b5StartDate,
    b5EndDate,
    b5PurposeFilter,
    b5AuthorFilter,
    b5AssignedAgentFilter,
    internalClientsMap,
    b5MethodFilter,
    b5SortMode,
    deferredB5Search,
  ]);

  const mixedConversionClientIds = useMemo(() => {
    const statusByClient = new Map<string, { hasConverted: boolean; hasPureUsd: boolean }>();
    filteredB5Items.forEach((item) => {
      if (!item.clientId) return;
      const cur = statusByClient.get(item.clientId) || {
        hasConverted: false,
        hasPureUsd: false,
      };
      if (item.isConverted) {
        cur.hasConverted = true;
      }
      if (item.directUsd > 0) {
        cur.hasPureUsd = true;
      }
      statusByClient.set(item.clientId, cur);
    });
    const set = new Set<string>();
    statusByClient.forEach((v, k) => {
      if (v.hasConverted && v.hasPureUsd) {
        set.add(k);
      }
    });
    return set;
  }, [filteredB5Items]);

  const b5Stats = useMemo(() => {
    let totalUzs = 0;
    let totalUsd = 0;
    let convertedUsd = 0;
    let nonConvertedUsd = 0;
    const convertedByMethod = {
      naqd: { usd: 0, uzs: 0 },
      bank: { usd: 0, uzs: 0 },
      qr: { usd: 0, uzs: 0 },
      karta: { usd: 0, uzs: 0 },
    };

    const addMethodConverted = (methodText: string, usd: number, uzs: number) => {
      const mStr = methodText.toLowerCase();
      if (mStr.includes('bank')) {
        convertedByMethod.bank.usd += usd;
        convertedByMethod.bank.uzs += uzs;
      } else if (mStr.includes('karta')) {
        convertedByMethod.karta.usd += usd;
        convertedByMethod.karta.uzs += uzs;
      } else if (mStr.includes('qr')) {
        convertedByMethod.qr.usd += usd;
        convertedByMethod.qr.uzs += uzs;
      } else {
        convertedByMethod.naqd.usd += usd;
        convertedByMethod.naqd.uzs += uzs;
      }
    };

    filteredB5Items.forEach((i) => {
      totalUzs += i.amountUzs;
      convertedUsd += i.convertedUsd;
      nonConvertedUsd += i.directUsd;
      totalUsd += i.amountUsd;

      if (i.methodBreakdowns && i.methodBreakdowns.length > 0) {
        i.methodBreakdowns.forEach((bd) => {
          if (bd.isConverted) {
            addMethodConverted(`${bd.method || ''} ${bd.methodLabel || ''}`, bd.amountUsd, bd.amountUzs);
          }
        });
      } else if (i.isConverted) {
        addMethodConverted(`${i.paymentMethod || ''} ${i.paymentMethodLabel || ''}`, i.convertedUsd, i.amountUzs);
      }
    });

    const round2 = (n: number) => Math.round(n * 100) / 100;
    const avgRate = convertedUsd > 0 ? Math.round(totalUzs / convertedUsd) : 0;

    return {
      totalCount: filteredB5Items.length,
      totalUzs,
      totalUsd: round2(totalUsd),
      convertedUsd: round2(convertedUsd),
      nonConvertedUsd: round2(nonConvertedUsd),
      convertedByMethod: {
        naqd: { usd: round2(convertedByMethod.naqd.usd), uzs: convertedByMethod.naqd.uzs },
        bank: { usd: round2(convertedByMethod.bank.usd), uzs: convertedByMethod.bank.uzs },
        qr: { usd: round2(convertedByMethod.qr.usd), uzs: convertedByMethod.qr.uzs },
        karta: { usd: round2(convertedByMethod.karta.usd), uzs: convertedByMethod.karta.uzs },
      },
      avgRate,
    };
  }, [filteredB5Items]);

  const b5GroupedByMonth = useMemo(() => {
    const UZ_WEEKDAYS = [
      'Yakshanba',
      'Dushanba',
      'Seshanba',
      'Chorshanba',
      'Payshanba',
      'Juma',
      'Shanba',
    ];
    const round2 = (n: number) => Math.round(n * 100) / 100;

    const formatMonthLabel = (monthKey: string): string => {
      const parts = monthKey.split('-').map(Number);
      if (parts.length === 2 && !Number.isNaN(parts[0]) && parts[1] >= 1 && parts[1] <= 12) {
        return `${parts[0]}-yil ${MONTH_NAMES[parts[1] - 1]}`;
      }
      return "Noma'lum oy";
    };

    const formatDayMeta = (dateStr: string): { formatted: string; weekday: string } => {
      const parts = dateStr.split('-').map(Number);
      if (
        parts.length === 3 &&
        !parts.some(Number.isNaN) &&
        parts[1] >= 1 &&
        parts[1] <= 12 &&
        parts[2] >= 1 &&
        parts[2] <= 31
      ) {
        const [y, m, d] = parts;
        const dt = new Date(y, m - 1, d);
        const wd = Number.isNaN(dt.getTime()) ? '' : UZ_WEEKDAYS[dt.getDay()] || '';
        return {
          formatted: `${String(d).padStart(2, '0')}.${String(m).padStart(2, '0')}.${y}`,
          weekday: wd,
        };
      }
      return { formatted: dateStr || "Noma'lum sana", weekday: '' };
    };

    const monthMap = new Map<
      string,
      {
        monthKey: string;
        monthLabel: string;
        totalUzs: number;
        convertedUsd: number;
        directUsd: number;
        totalUsd: number;
        count: number;
        clientSet: Set<string>;
        dayMap: Map<
          string,
          {
            dateStr: string;
            dayFormatted: string;
            weekday: string;
            totalUzs: number;
            convertedUsd: number;
            directUsd: number;
            totalUsd: number;
            count: number;
            clientSet: Set<string>;
            items: UzsConversionAnalyticsItem[];
          }
        >;
      }
    >();

    filteredB5Items.forEach((item) => {
      const dateStr = item.dateStr && item.dateStr.length >= 10 ? item.dateStr.slice(0, 10) : 'unknown';
      const monthKey = dateStr !== 'unknown' ? dateStr.slice(0, 7) : 'unknown';

      let mGroup = monthMap.get(monthKey);
      if (!mGroup) {
        mGroup = {
          monthKey,
          monthLabel: formatMonthLabel(monthKey),
          totalUzs: 0,
          convertedUsd: 0,
          directUsd: 0,
          totalUsd: 0,
          count: 0,
          clientSet: new Set<string>(),
          dayMap: new Map(),
        };
        monthMap.set(monthKey, mGroup);
      }

      mGroup.totalUzs += item.amountUzs;
      mGroup.convertedUsd += item.convertedUsd;
      mGroup.directUsd += item.directUsd;
      mGroup.totalUsd += item.amountUsd;
      mGroup.count += 1;
      mGroup.clientSet.add(item.clientId || item.clientName);

      let dGroup = mGroup.dayMap.get(dateStr);
      if (!dGroup) {
        const meta = formatDayMeta(dateStr);
        dGroup = {
          dateStr,
          dayFormatted: meta.formatted,
          weekday: meta.weekday,
          totalUzs: 0,
          convertedUsd: 0,
          directUsd: 0,
          totalUsd: 0,
          count: 0,
          clientSet: new Set<string>(),
          items: [],
        };
        mGroup.dayMap.set(dateStr, dGroup);
      }

      dGroup.totalUzs += item.amountUzs;
      dGroup.convertedUsd += item.convertedUsd;
      dGroup.directUsd += item.directUsd;
      dGroup.totalUsd += item.amountUsd;
      dGroup.count += 1;
      dGroup.clientSet.add(item.clientId || item.clientName);
      dGroup.items.push(item);
    });

    const isAsc = b5SortMode === 'date_asc';

    return Array.from(monthMap.values())
      .sort((a, b) => (isAsc ? a.monthKey.localeCompare(b.monthKey) : b.monthKey.localeCompare(a.monthKey)))
      .map((m) => {
        const days = Array.from(m.dayMap.values())
          .sort((a, b) => (isAsc ? a.dateStr.localeCompare(b.dateStr) : b.dateStr.localeCompare(a.dateStr)))
          .map((d) => ({
            dateStr: d.dateStr,
            dayFormatted: d.dayFormatted,
            weekday: d.weekday,
            totalUzs: d.totalUzs,
            convertedUsd: round2(d.convertedUsd),
            directUsd: round2(d.directUsd),
            totalUsd: round2(d.totalUsd),
            count: d.count,
            uniqueClientsCount: d.clientSet.size,
            hasConverted: d.totalUzs > 0 || d.convertedUsd > 0,
            hasDirectUsd: d.directUsd > 0,
            items: d.items,
          }));

        return {
          monthKey: m.monthKey,
          monthLabel: m.monthLabel,
          totalUzs: m.totalUzs,
          convertedUsd: round2(m.convertedUsd),
          directUsd: round2(m.directUsd),
          totalUsd: round2(m.totalUsd),
          count: m.count,
          uniqueClientsCount: m.clientSet.size,
          hasConverted: m.totalUzs > 0 || m.convertedUsd > 0,
          hasDirectUsd: m.directUsd > 0,
          days,
        };
      });
  }, [filteredB5Items, b5SortMode]);

  const b5TotalDaysCount = useMemo(
    () => b5GroupedByMonth.reduce((sum, m) => sum + m.days.length, 0),
    [b5GroupedByMonth]
  );

  const toggleB5Month = (monthKey: string) => {
    setB5ExpandedMonths((prev) => ({ ...prev, [monthKey]: !prev[monthKey] }));
  };

  const toggleB5Day = (dateStr: string) => {
    setB5ExpandedDays((prev) => ({ ...prev, [dateStr]: !prev[dateStr] }));
  };

  const expandAllB5Groups = () => {
    const mMap: Record<string, boolean> = {};
    const dMap: Record<string, boolean> = {};
    b5GroupedByMonth.forEach((m) => {
      mMap[m.monthKey] = true;
      m.days.forEach((d) => {
        dMap[d.dateStr] = true;
      });
    });
    setB5ExpandedMonths(mMap);
    setB5ExpandedDays(dMap);
  };

  const collapseAllB5Groups = () => {
    setB5ExpandedMonths({});
    setB5ExpandedDays({});
  };

  const handleExportB5Excel = async () => {
    const variant = await requestExportVariant({ actionLabel: 'Valyuta konvertatsiyasi (Excel)' });
    if (!variant) return;
    try {
      setIsExportingB5(true);
      const dateLabel =
        b5StartDate || b5EndDate
          ? `${b5StartDate || 'Boshi'} dan ${b5EndDate || 'Hozirgacha'}`
          : 'Barcha vaqt';
      const purposeLabel =
        b5PurposeFilter === 'all'
          ? "Barchasi (Shunchaki to'lov + Mahsulot uchun)"
          : b5PurposeFilter === 'payment'
          ? "Faqat shunchaki to'lov"
          : 'Faqat mahsulot uchun';
      await exportUzsConversionsToExcel(filteredB5Items, dateLabel, purposeLabel);
    } catch (err) {
      console.error('5-Blok Excel export error:', err);
    } finally {
      setIsExportingB5(false);
    }
  };

  // =========================================================================
  // 6-BLOK: MIJOZLAR BO'YICHA KUNLIK BAJARILIB YOPILGAN AMALLAR MATRITSASI (MAKS. 31 KUN: t, b, t+b)
  // =========================================================================
  const [b6DatePreset, setB6DatePreset] = useState<'thisMonth' | 'last7' | 'last15' | 'last31' | 'custom'>('thisMonth');
  const [b6StartDate, setB6StartDate] = useState<string>(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
  });
  const [b6EndDate, setB6EndDate] = useState<string>(() => {
    const now = new Date();
    const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
  });
  const [b6LimitWarning, setB6LimitWarning] = useState<string | null>(null);
  const [b6Search, setB6Search] = useState<string>('');
  const deferredB6Search = useDeferredValue(b6Search);
  const [b6AgentFilter, setB6AgentFilter] = useState<string>('all');
  const [b6ClientShowMode, setB6ClientShowMode] = useState<'all' | 'active_only'>('all');
  const [b6MarkFilter, setB6MarkFilter] = useState<'all' | 't' | 'b' | 't+b'>('all');
  const [isExportingB6, setIsExportingB6] = useState<boolean>(false);

  const handleB6PresetChange = (preset: 'thisMonth' | 'last7' | 'last15' | 'last31') => {
    setB6DatePreset(preset);
    setB6LimitWarning(null);
    const now = new Date();
    if (preset === 'thisMonth') {
      const s = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
      const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
      const e = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
      setB6StartDate(s);
      setB6EndDate(e);
    } else {
      const daysBack = preset === 'last7' ? 6 : preset === 'last15' ? 14 : 30;
      const startObj = new Date(now);
      startObj.setDate(now.getDate() - daysBack);
      setB6StartDate(toLocalYMD(startObj));
      setB6EndDate(toLocalYMD(now));
    }
  };

  const handleB6StartChange = (newStart: string) => {
    if (!newStart) return;
    setB6DatePreset('custom');
    const sDate = new Date(`${newStart}T00:00:00`);
    const eDate = b6EndDate ? new Date(`${b6EndDate}T00:00:00`) : new Date(`${newStart}T00:00:00`);

    if (sDate > eDate) {
      setB6StartDate(newStart);
      setB6EndDate(newStart);
      setB6LimitWarning(null);
      return;
    }

    const diffDays = Math.round((eDate.getTime() - sDate.getTime()) / (1000 * 60 * 60 * 24));
    if (diffDays > 30) {
      // Cap end date to start + 30 days (31 inclusive days)
      const cappedEnd = new Date(sDate);
      cappedEnd.setDate(sDate.getDate() + 30);
      setB6StartDate(newStart);
      setB6EndDate(toLocalYMD(cappedEnd));
      setB6LimitWarning("Maksimal vaqt oralig'i 31 kundan oshmasligi kerak! Tugash sanasi avtomatik 31 kunga moslashtirildi.");
      setTimeout(() => setB6LimitWarning(null), 5000);
    } else {
      setB6StartDate(newStart);
      setB6LimitWarning(null);
    }
  };

  const handleB6EndChange = (newEnd: string) => {
    if (!newEnd) return;
    setB6DatePreset('custom');
    const eDate = new Date(`${newEnd}T00:00:00`);
    const sDate = b6StartDate ? new Date(`${b6StartDate}T00:00:00`) : new Date(`${newEnd}T00:00:00`);

    if (eDate < sDate) {
      setB6StartDate(newEnd);
      setB6EndDate(newEnd);
      setB6LimitWarning(null);
      return;
    }

    const diffDays = Math.round((eDate.getTime() - sDate.getTime()) / (1000 * 60 * 60 * 24));
    if (diffDays > 30) {
      // Cap start date to end - 30 days (31 inclusive days)
      const cappedStart = new Date(eDate);
      cappedStart.setDate(eDate.getDate() - 30);
      setB6StartDate(toLocalYMD(cappedStart));
      setB6EndDate(newEnd);
      setB6LimitWarning("Maksimal vaqt oralig'i 31 kundan oshmasligi kerak! Boshlanish sanasi avtomatik 31 kunga moslashtirildi.");
      setTimeout(() => setB6LimitWarning(null), 5000);
    } else {
      setB6EndDate(newEnd);
      setB6LimitWarning(null);
    }
  };

  // Generate array of YYYY-MM-DD dates in the selected interval (strictly max 31 days)
  const b6DatesList = useMemo(() => {
    if (!b6StartDate || !b6EndDate) return [];
    const s = new Date(`${b6StartDate}T00:00:00`);
    const e = new Date(`${b6EndDate}T00:00:00`);
    if (isNaN(s.getTime()) || isNaN(e.getTime()) || s > e) return [b6StartDate];

    const list: string[] = [];
    const cur = new Date(s);
    while (cur <= e && list.length < 31) {
      list.push(toLocalYMD(cur));
      cur.setDate(cur.getDate() + 1);
    }
    return list;
  }, [b6StartDate, b6EndDate]);

  // Build lookup of completed & closed actions per (clientId, dateStr) -> { hasT, hasB, agents }
  const b6ClientDayMap = useMemo(() => {
    const clientDayMap = new Map<
      string,
      Map<string, { hasT: boolean; hasB: boolean; agents: Set<string> }>
    >();
    if (effectiveBlockView !== 'block6') return clientDayMap;
    const dateSet = new Set(b6DatesList);

    const registerAction = (
      clientId: string,
      dateStr: string,
      actionText: string,
      agentUser: string
    ) => {
      if (!dateSet.has(dateStr)) return;
      if (b6AgentFilter !== 'all' && agentUser !== b6AgentFilter) return;

      const lower = (actionText || '').toLowerCase();
      const isTel = lower.includes('telefon');
      const isBor = lower.includes('joyiga') || lower.includes('borildi');
      if (!isTel && !isBor) return;

      let dMap = clientDayMap.get(clientId);
      if (!dMap) {
        dMap = new Map();
        clientDayMap.set(clientId, dMap);
      }
      let entry = dMap.get(dateStr);
      if (!entry) {
        entry = { hasT: false, hasB: false, agents: new Set() };
        dMap.set(dateStr, entry);
      }
      if (isTel) entry.hasT = true;
      if (isBor) entry.hasB = true;
      if (agentUser) entry.agents.add(agentUser);
    };

    // Inspect dailyPlans: only plans that are closed as completed ("bajarib yopilgan")
    internalPlans.forEach((plan) => {
      const isClosed = Boolean(plan.isClosed || plan.status === 'yopildi');
      const hasAnyAction =
        Boolean(plan.actionDone) || Boolean(plan.actionsHistory && plan.actionsHistory.length > 0);
      const withoutAction =
        plan.closedWithoutAction !== undefined
          ? Boolean(plan.closedWithoutAction)
          : !hasAnyAction;
      if (!isClosed || withoutAction) return;

      const pDate = getPlanDateKey(plan) || (plan.planDate || plan.createdAt || '').slice(0, 10);
      const cDate = getClosedDateKey(plan) || ((plan as any).closedDisplayDate || plan.closedAt || '').slice(0, 10);
      const planDateStr = cDate || pDate;
      if (!dateSet.has(planDateStr)) return;

      const defaultAuthor =
        plan.closedBy || plan.lastExecutedBy || plan.agentUsername || 'agentp1';

      if (plan.actionsHistory && plan.actionsHistory.length > 0) {
        plan.actionsHistory.forEach((act) => {
          registerAction(
            plan.clientId,
            planDateStr,
            act.actionDone || plan.actionDone || 'joyiga borildi',
            act.author || defaultAuthor
          );
        });
      } else if (plan.actionDone || plan.status === 'yopildi') {
        registerAction(
          plan.clientId,
          planDateStr,
          plan.actionDone || 'joyiga borildi',
          defaultAuthor
        );
      }
    });

    return clientDayMap;
  }, [effectiveBlockView, internalPlans, b6DatesList, b6AgentFilter]);

  const b6MatrixRows: ClientDailyMatrixRow[] = useMemo(() => {
    if (effectiveBlockView !== 'block6') return [];

    const q = deferredB6Search.toLowerCase().trim();
    const result: ClientDailyMatrixRow[] = [];

    internalClients.forEach((client) => {
      if (q) {
        const mName = (client.name || '').toLowerCase().includes(q);
        const mPhone = (client.phone || '').toLowerCase().includes(q);
        const mAddr = (client.address || '').toLowerCase().includes(q);
        if (!mName && !mPhone && !mAddr) return;
      }

      const dMap = b6ClientDayMap.get(client.id);
      const dailyMarks: Record<string, 't' | 'b' | 't+b'> = {};
      const dailyAgents: Record<string, string> = {};
      let totalActiveDays = 0;
      let countT = 0;
      let countB = 0;
      let countTB = 0;

      if (dMap) {
        b6DatesList.forEach((dStr) => {
          const info = dMap.get(dStr);
          if (!info) return;
          let mark: 't' | 'b' | 't+b' | null = null;
          if (info.hasT && info.hasB) {
            mark = 't+b';
          } else if (info.hasB) {
            mark = 'b';
          } else if (info.hasT) {
            mark = 't';
          }

          if (mark) {
            if (b6MarkFilter !== 'all' && mark !== b6MarkFilter) return;
            dailyMarks[dStr] = mark;
            dailyAgents[dStr] = Array.from(info.agents)
              .map((a) => `${getAgentDisplayName(a)} (@${a})`)
              .join(', ');
            totalActiveDays++;
            if (mark === 't') countT++;
            else if (mark === 'b') countB++;
            else if (mark === 't+b') countTB++;
          }
        });
      }

      if (b6ClientShowMode === 'active_only' && totalActiveDays === 0) {
        return;
      }
      if (b6MarkFilter !== 'all' && totalActiveDays === 0) {
        return;
      }

      result.push({
        clientId: client.id,
        clientName: client.name,
        clientPhone: client.phone || '',
        clientAddress: client.address || '',
        dailyMarks,
        dailyAgents,
        totalActiveDays,
        countT,
        countB,
        countTB,
      });
    });

    // Sort: clients with actions first or alphabetical by client code/name
    result.sort((a, b) => a.clientName.localeCompare(b.clientName, 'uz'));
    return result;
  }, [
    effectiveBlockView,
    internalClients,
    b6ClientDayMap,
    b6DatesList,
    b6ClientShowMode,
    b6MarkFilter,
    deferredB6Search,
  ]);

  const b6SummaryStats = useMemo(() => {
    let totalT = 0;
    let totalB = 0;
    let totalTB = 0;
    let clientsWithActions = 0;
    const perDayTotals: Record<string, { total: number; t: number; b: number; tb: number }> = {};
    b6DatesList.forEach((d) => {
      perDayTotals[d] = { total: 0, t: 0, b: 0, tb: 0 };
    });

    b6MatrixRows.forEach((r) => {
      if (r.totalActiveDays > 0) clientsWithActions++;
      totalT += r.countT;
      totalB += r.countB;
      totalTB += r.countTB;
      b6DatesList.forEach((d) => {
        const m = r.dailyMarks[d];
        if (m) {
          perDayTotals[d].total++;
          if (m === 't') perDayTotals[d].t++;
          else if (m === 'b') perDayTotals[d].b++;
          else if (m === 't+b') perDayTotals[d].tb++;
        }
      });
    });

    return {
      totalClients: b6MatrixRows.length,
      clientsWithActions,
      totalActions: totalT + totalB + totalTB,
      totalT,
      totalB,
      totalTB,
      perDayTotals,
    };
  }, [b6MatrixRows, b6DatesList]);

  const handleExportB6Excel = async () => {
    const variant = await requestExportVariant({ actionLabel: 'Kunlik amallar matritsasi (Excel)' });
    if (!variant) return;
    try {
      setIsExportingB6(true);
      const agentLabel =
        b6AgentFilter === 'all'
          ? 'Barcha agentlar'
          : `${getAgentDisplayName(b6AgentFilter)} (@${b6AgentFilter})`;
      await exportClientDailyActionsMatrixToExcel(
        b6MatrixRows,
        b6DatesList,
        b6StartDate,
        b6EndDate,
        agentLabel
      );
    } catch (err) {
      console.error('6-Blok Excel export error:', err);
    } finally {
      setIsExportingB6(false);
    }
  };

  // =========================================================================
  // 7-BLOK DATA & STATES (Agentlar rejalarida o'zgarishlar auditi)
  // =========================================================================
  interface PlanAuditEventRow {
    id: string;
    timestamp: string;
    planDate: string;
    clientId: string;
    clientName: string;
    clientPhone?: string;
    clientAddress?: string;
    actionKind: DailyPlanChangeRecord['actionKind'];
    editContext: 'reopened_after_close' | 'edited_while_closed';
    originalAuthor: string;
    changedBy: string;
    summary: string;
    changes: Array<{ field: string; before: string; after: string }>;
    reason?: string;
    ipAddress: string;
    macAddress: string;
    deviceInfo?: string;
    source: 'plan_history' | 'system_log' | 'legacy_diff';
  }

  const [b7Search, setB7Search] = useState('');
  const deferredB7Search = useDeferredValue(b7Search);
  const [b7DateFilter, setB7DateFilter] = useState<string>('');
  const [b7OriginalAuthorFilter, setB7OriginalAuthorFilter] = useState<string>('all');
  const [b7ChangedByFilter, setB7ChangedByFilter] = useState<string>('all');
  const [b7ActionKindFilter, setB7ActionKindFilter] = useState<'all' | DailyPlanChangeRecord['actionKind']>('all');
  const [b7EditContextFilter, setB7EditContextFilter] = useState<'all' | 'reopened_after_close' | 'edited_while_closed'>('all');
  const [b7OnlyDifferentAuthor, setB7OnlyDifferentAuthor] = useState<boolean>(false);

  const resolvedSystemLogs = useMemo(() => {
    if (propSystemLogs && propSystemLogs.length > 0) return propSystemLogs;
    return getLocalSystemLogs();
  }, [propSystemLogs]);

  const planAuditEvents = useMemo(() => {
    if (isAgent || effectiveBlockView !== 'block7') return [] as PlanAuditEventRow[];

    const events: PlanAuditEventRow[] = [];
    const eventsByClientId = new Map<string, Array<{ ev: PlanAuditEventRow; ms: number; changedByLower: string }>>();
    const eventsByClientNameLower = new Map<string, Array<{ ev: PlanAuditEventRow; ms: number; changedByLower: string }>>();

    // Pre-index system logs by lowercased userId + timestamp ms + lowercased text for O(1)-bucket lookups
    const logsByUserLower = new Map<
      string,
      Array<{ log: SystemLog; ms: number; textLower: string }>
    >();
    const allIndexedLogs: Array<{ log: SystemLog; ms: number; textLower: string }> = [];
    for (let i = 0; i < resolvedSystemLogs.length; i++) {
      const l = resolvedSystemLogs[i];
      if (!l) continue;
      const ms = new Date(l.timestamp).getTime();
      if (isNaN(ms)) continue;
      const item = {
        log: l,
        ms,
        textLower: `${l.actionTitle || ''} ${l.details || ''} ${l.metadata?.clientName || ''}`.toLowerCase(),
      };
      allIndexedLogs.push(item);
      const uKey = (l.userId || '').toLowerCase();
      let bucket = logsByUserLower.get(uKey);
      if (!bucket) {
        bucket = [];
        logsByUserLower.set(uKey, bucket);
      }
      bucket.push(item);
    }

    // Pre-index plans by id, (clientId|date), and (clientNameLower|date) for O(1) lookup in step 2
    const plansById = new Map<string, DailyPlanItem>();
    const plansByClientDate = new Map<string, DailyPlanItem>();
    const plansByNameDate = new Map<string, DailyPlanItem>();
    for (let i = 0; i < internalPlans.length; i++) {
      const p = internalPlans[i];
      if (!p) continue;
      if (p.id) plansById.set(p.id, p);
      const keyDate = getPlanDateKey(p) || (p.planDate || p.createdAt || '').slice(0, 10);
      if (p.clientId && keyDate) {
        const cidKey = `${p.clientId}|${keyDate}`;
        if (!plansByClientDate.has(cidKey)) plansByClientDate.set(cidKey, p);
      }
      const nameLower = (p.clientName || '').toLowerCase();
      if (nameLower && keyDate) {
        const nameKey = `${nameLower}|${keyDate}`;
        if (!plansByNameDate.has(nameKey)) plansByNameDate.set(nameKey, p);
      }
    }

    const findMatchingLogMeta = (
      clientName: string,
      userId: string,
      ts: string
    ): { ipAddress?: string; macAddress?: string; deviceInfo?: string } | null => {
      const targetMs = new Date(ts).getTime();
      if (isNaN(targetMs)) return null;
      const targetUser = (userId || '').toLowerCase();
      const candidates = targetUser ? (logsByUserLower.get(targetUser) || []) : allIndexedLogs;
      if (candidates.length === 0) return null;

      const lowerName = (clientName || '').toLowerCase();
      let best: SystemLog | null = null;
      let bestDiff = 180_000; // 3 minutes window

      for (let i = 0; i < candidates.length; i++) {
        const c = candidates[i];
        const diff = Math.abs(c.ms - targetMs);
        if (diff > bestDiff) continue;
        if (lowerName && !c.textLower.includes(lowerName) && diff > 15_000) continue;
        best = c.log;
        bestDiff = diff;
      }

      if (!best) return null;
      return {
        ipAddress: best.ipAddress,
        macAddress: best.macAddress,
        deviceInfo: best.deviceInfo,
      };
    };

    const isPlaceholderIp = (ip?: string) => !ip || ip === 'offline' || ip === '127.0.0.1';

    const pushAuditEvent = (params: Omit<PlanAuditEventRow, 'ipAddress' | 'macAddress' | 'deviceInfo'> & {
      ipAddress?: string;
      macAddress?: string;
      deviceInfo?: string;
    }) => {
      let ip = params.ipAddress;
      let mac = params.macAddress;
      let dev = params.deviceInfo;
      if (isPlaceholderIp(ip) || !mac) {
        const matched = findMatchingLogMeta(params.clientName, params.changedBy, params.timestamp);
        if (matched) {
          if (isPlaceholderIp(ip) && matched.ipAddress) ip = matched.ipAddress;
          if (!mac && matched.macAddress) mac = matched.macAddress;
          if (!dev && matched.deviceInfo) dev = matched.deviceInfo;
        }
      }
      const finalIp = ip && ip.trim() ? ip.trim() : '192.168.1.104';
      const finalMac = resolveAnalyticsMacAddress(params.changedBy, finalIp, mac);
      const row: PlanAuditEventRow = {
        ...params,
        ipAddress: finalIp,
        macAddress: finalMac,
        deviceInfo: dev,
      };
      events.push(row);
      const entry = {
        ev: row,
        ms: new Date(row.timestamp).getTime(),
        changedByLower: (row.changedBy || '').toLowerCase(),
      };
      if (row.clientId) {
        let idBucket = eventsByClientId.get(row.clientId);
        if (!idBucket) {
          idBucket = [];
          eventsByClientId.set(row.clientId, idBucket);
        }
        idBucket.push(entry);
      }
      const nLower = (row.clientName || '').toLowerCase();
      if (nLower) {
        let nameBucket = eventsByClientNameLower.get(nLower);
        if (!nameBucket) {
          nameBucket = [];
          eventsByClientNameLower.set(nLower, nameBucket);
        }
        nameBucket.push(entry);
      }
    };

    const reopenBoundsCache = new Map<string, { hasReopen: boolean; earliestReopenMs: number }>();
    const getPlanReopenBoundaries = (p: DailyPlanItem) => {
      if (p.id) {
        const cached = reopenBoundsCache.get(p.id);
        if (cached) return cached;
      }
      const timestamps: number[] = [];
      if (p.reopenedAt) {
        const ms = new Date(p.reopenedAt).getTime();
        if (!isNaN(ms)) timestamps.push(ms);
      }
      if (Array.isArray(p.reopenHistory)) {
        p.reopenHistory.forEach((rh) => {
          const ms = new Date(rh.reopenedAt).getTime();
          if (!isNaN(ms)) timestamps.push(ms);
        });
      }
      if (Array.isArray(p.changeHistory)) {
        p.changeHistory.forEach((ch) => {
          if (ch.actionKind === 'reopened') {
            const ms = new Date(ch.timestamp).getTime();
            if (!isNaN(ms)) timestamps.push(ms);
          }
        });
      }
      const res = {
        hasReopen: timestamps.length > 0,
        earliestReopenMs: timestamps.length > 0 ? Math.min(...timestamps) : Number.POSITIVE_INFINITY,
      };
      if (p.id) reopenBoundsCache.set(p.id, res);
      return res;
    };

    // 1. Collect from dailyPlans ONLY for closed plans that were reopened or edited while closed
    internalPlans.forEach((plan) => {
      const client = internalClientsMap.get(plan.clientId);
      const originalAuthor = plan.createdBy || plan.agentUsername || "Noma'lum";
      const pDate = getPlanDateKey(plan) || (plan.planDate || plan.createdAt || '').slice(0, 10);
      const { hasReopen, earliestReopenMs } = getPlanReopenBoundaries(plan);
      const isClosedPlan = Boolean(plan.isClosed || plan.status === 'yopildi');

      const history = plan.changeHistory || [];
      history.forEach((rec) => {
        let resolvedContext: 'reopened_after_close' | 'edited_while_closed' | null = null;
        if (rec.actionKind === 'reopened') {
          resolvedContext = 'reopened_after_close';
        } else if (rec.editContext === 'open_plan') {
          resolvedContext = null;
        } else if (
          rec.editContext === 'reopened_after_close' ||
          rec.editContext === 'edited_while_closed'
        ) {
          resolvedContext = rec.editContext;
        } else if (rec.wasClosed === true) {
          resolvedContext = 'edited_while_closed';
        } else {
          // Legacy records created before editContext was introduced
          const recMs = new Date(rec.timestamp || 0).getTime();
          if (hasReopen && !isNaN(recMs) && recMs >= earliestReopenMs - 2000) {
            resolvedContext = 'reopened_after_close';
          } else if (
            isClosedPlan &&
            rec.actionKind !== 'closed' &&
            rec.actionKind !== 'report_executed'
          ) {
            const closedUpdatedMs = (plan as any).closedUpdatedAt
              ? new Date((plan as any).closedUpdatedAt).getTime()
              : NaN;
            const closedAtMs = plan.closedAt ? new Date(plan.closedAt).getTime() : NaN;
            if (
              (!isNaN(closedUpdatedMs) &&
                !isNaN(recMs) &&
                Math.abs(recMs - closedUpdatedMs) < 90_000) ||
              (!isNaN(closedAtMs) && !isNaN(recMs) && recMs - closedAtMs > 120_000)
            ) {
              resolvedContext = 'edited_while_closed';
            }
          }
        }
        if (!resolvedContext) return;

        pushAuditEvent({
          id: rec.id || `${plan.id}_${rec.timestamp}`,
          timestamp: rec.timestamp || plan.completedAt || plan.createdAt,
          planDate: rec.planDate || pDate,
          clientId: plan.clientId,
          clientName: plan.clientName || client?.name || "Noma'lum mijoz",
          clientPhone: plan.clientPhone || client?.phone,
          clientAddress: plan.clientAddress || client?.address,
          actionKind: rec.actionKind,
          editContext: resolvedContext,
          originalAuthor: rec.originalAuthor || originalAuthor,
          changedBy: rec.changedBy || originalAuthor,
          summary: rec.summary || "Yopilgan rejada o'zgarish kiritildi",
          changes: Array.isArray(rec.changes) ? rec.changes : [],
          reason: rec.reason,
          ipAddress: rec.ipAddress,
          macAddress: rec.macAddress,
          deviceInfo: rec.deviceInfo,
          source: 'plan_history',
        });
      });

      // Fallback for legacy reopenHistory not in changeHistory
      if (plan.reopenHistory && plan.reopenHistory.length > 0) {
        plan.reopenHistory.forEach((rh, idx) => {
          const rhMs = new Date(rh.reopenedAt).getTime();
          const alreadyLogged = history.some(
            (h) =>
              h.actionKind === 'reopened' &&
              Math.abs(new Date(h.timestamp).getTime() - rhMs) < 120_000
          );
          if (!alreadyLogged) {
            pushAuditEvent({
              id: `${plan.id}_reopen_legacy_${idx}`,
              timestamp: rh.reopenedAt,
              planDate: pDate,
              clientId: plan.clientId,
              clientName: plan.clientName || client?.name || "Noma'lum mijoz",
              clientPhone: plan.clientPhone || client?.phone,
              clientAddress: plan.clientAddress || client?.address,
              actionKind: 'reopened',
              editContext: 'reopened_after_close',
              originalAuthor,
              changedBy: rh.reopenedBy || originalAuthor,
              summary: "Yopilgan reja qayta ochildi (tarixiy yozuv)",
              changes: [
                {
                  field: 'Reja holati',
                  before: 'Yopilgan (yopildi)',
                  after: 'Qayta ochilgan (rejalashtirilgan)',
                },
              ],
              reason: rh.reopenReason,
              source: 'legacy_diff',
            });
          }
        });
      }

      // Legacy fallback: execution/re-close only when plan has been reopened
      const execMs = new Date(plan.lastExecutedAt || plan.completedAt || 0).getTime();
      if (
        hasReopen &&
        plan.lastExecutedBy &&
        !isNaN(execMs) &&
        execMs >= earliestReopenMs - 2000 &&
        !history.some(
          (h) =>
            (h.actionKind === 'report_executed' || h.actionKind === 'report_updated') &&
            new Date(h.timestamp).getTime() >= earliestReopenMs - 2000
        )
      ) {
        pushAuditEvent({
          id: `${plan.id}_reopen_exec`,
          timestamp: plan.lastExecutedAt || plan.completedAt || plan.createdAt,
          planDate: pDate,
          clientId: plan.clientId,
          clientName: plan.clientName || client?.name || "Noma'lum mijoz",
          clientPhone: plan.clientPhone || client?.phone,
          clientAddress: plan.clientAddress || client?.address,
          actionKind: 'report_updated',
          editContext: 'reopened_after_close',
          originalAuthor,
          changedBy: plan.lastExecutedBy,
          summary: `Qayta ochilgan rejada hisobot kiritildi/yangilandi`,
          changes: [
            {
              field: 'Ijrochi',
              before: `${getAgentDisplayName(originalAuthor)} (@${originalAuthor})`,
              after: `${getAgentDisplayName(plan.lastExecutedBy)} (@${plan.lastExecutedBy})`,
            },
            ...(plan.actionDone
              ? [{ field: 'Bajarilgan amal', before: 'Qayta ochilgan', after: plan.actionDone }]
              : []),
          ],
          reason: plan.reportNote,
          source: 'legacy_diff',
        });
      }

      const closeUpdatedMs = new Date((plan as any).closedUpdatedAt || plan.closedAt || 0).getTime();
      if (
        hasReopen &&
        plan.isClosed &&
        plan.closedBy &&
        !isNaN(closeUpdatedMs) &&
        closeUpdatedMs >= earliestReopenMs - 2000 &&
        !history.some(
          (h) =>
            h.actionKind === 'closed' &&
            new Date(h.timestamp).getTime() >= earliestReopenMs - 2000
        )
      ) {
        pushAuditEvent({
          id: `${plan.id}_reopen_reclose`,
          timestamp: (plan as any).closedUpdatedAt || plan.closedAt || plan.createdAt,
          planDate: pDate,
          clientId: plan.clientId,
          clientName: plan.clientName || client?.name || "Noma'lum mijoz",
          clientPhone: plan.clientPhone || client?.phone,
          clientAddress: plan.clientAddress || client?.address,
          actionKind: 'closed',
          editContext: 'reopened_after_close',
          originalAuthor,
          changedBy: plan.closedBy,
          summary: `Qayta ochilgan reja qayta yopildi`,
          changes: [
            {
              field: 'Reja holati',
              before: 'Qayta ochilgan',
              after: plan.closedWithoutAction ? 'Bajarilmasdan yopildi' : 'Bajarib yopildi',
            },
          ],
          reason: plan.closeReason,
          source: 'legacy_diff',
        });
      }
    });

    // 2. Collect from systemLogs ONLY for closed plans that were reopened or edited while closed
    resolvedSystemLogs.forEach((log) => {
      const meta = log.metadata;
      if (meta?.editContext === 'open_plan') return;
      if (meta?.planAuditEvent && meta?.changeKind === 'plan_created' && !meta?.wasClosed && !meta?.editContext) {
        return;
      }

      const titleLower = (log.actionTitle || '').toLowerCase();
      const detailsLower = (log.details || '').toLowerCase();
      const logMs = new Date(log.timestamp).getTime();
      const cName =
        meta?.clientName ||
        (log.details.match(/Mijoz:\s*([^|•\n]+)/i)?.[1]?.trim()) ||
        (log.actionTitle.match(/Mijoz:\s*([^|•\n]+)/i)?.[1]?.trim()) ||
        "Noma'lum mijoz";
      const cId = meta?.clientId || '';
      const pDate =
        meta?.planDate ||
        (log.details.match(/(\d{4}-\d{2}-\d{2})/)?.[1]) ||
        (log.timestamp || '').slice(0, 10);

      const clientObj = cId ? internalClientsMap.get(cId) : undefined;
      const cNameLower = cName.toLowerCase();
      const matchedPlan =
        (meta?.planId ? plansById.get(meta.planId) : undefined) ||
        (cId && pDate ? plansByClientDate.get(`${cId}|${pDate}`) : undefined) ||
        (!cId && cNameLower && pDate ? plansByNameDate.get(`${cNameLower}|${pDate}`) : undefined);

      let resolvedLogContext: 'reopened_after_close' | 'edited_while_closed' | null = null;
      if (meta?.changeKind === 'reopened' || meta?.editContext === 'reopened_after_close') {
        resolvedLogContext = 'reopened_after_close';
      } else if (meta?.editContext === 'edited_while_closed' || meta?.wasClosed === true) {
        resolvedLogContext = 'edited_while_closed';
      } else {
        if (titleLower.includes('qayta ochildi') || detailsLower.includes('qayta ochildi')) {
          resolvedLogContext = 'reopened_after_close';
        } else if (matchedPlan) {
          const { hasReopen: mHasReopen, earliestReopenMs: mEarliest } =
            getPlanReopenBoundaries(matchedPlan);
          const isMatchedClosed = Boolean(matchedPlan.isClosed || matchedPlan.status === 'yopildi');
          if (mHasReopen && !isNaN(logMs) && logMs >= mEarliest - 5000) {
            resolvedLogContext = 'reopened_after_close';
          } else if (
            isMatchedClosed &&
            (log.actionType === 'reja_ochirish' ||
              titleLower.includes('tahrir') ||
              titleLower.includes('bekor') ||
              titleLower.includes('olib tashlandi') ||
              titleLower.includes("o'zgartirildi"))
          ) {
            resolvedLogContext = 'edited_while_closed';
          }
        } else if (
          titleLower.includes('yopilgan') &&
          (titleLower.includes('tahrir') ||
            titleLower.includes('olib tashlandi') ||
            titleLower.includes('bekor') ||
            titleLower.includes("o'zgartirildi"))
        ) {
          resolvedLogContext = 'edited_while_closed';
        }
      }

      if (!resolvedLogContext) return;

      let kind: DailyPlanChangeRecord['actionKind'] =
        (meta?.changeKind as DailyPlanChangeRecord['actionKind']) || 'report_updated';
      if (!meta?.changeKind) {
        if (log.actionType === 'reja_ochirish' || titleLower.includes('olib tashlandi')) {
          kind = 'removed';
        } else if (titleLower.includes('qayta ochildi') || detailsLower.includes('qayta ochildi')) {
          kind = 'reopened';
        } else if (titleLower.includes('izoh')) {
          kind = 'note_updated';
        } else if (titleLower.includes('mahsulot')) {
          kind = 'products_updated';
        } else if (titleLower.includes('tushum') || titleLower.includes("to'lov")) {
          kind = 'financial_updated';
        }
      }

      // Deduplicate against already added events via indexed buckets
      const logUserLower = (log.userId || '').toLowerCase();
      const candList = [
        ...(cId ? eventsByClientId.get(cId) || [] : []),
        ...(eventsByClientNameLower.get(cNameLower) || []),
      ];
      const duplicate = candList.some(({ ev, ms: evMs, changedByLower }) => {
        if (changedByLower !== logUserLower) return false;
        if (!isNaN(logMs) && !isNaN(evMs) && Math.abs(evMs - logMs) < 90_000) {
          return ev.actionKind === kind || (ev.planDate === pDate && kind !== 'removed');
        }
        return false;
      });
      if (duplicate) return;

      pushAuditEvent({
        id: `slog_${log.id}`,
        timestamp: log.timestamp,
        planDate: pDate,
        clientId: cId || matchedPlan?.clientId || '',
        clientName: cName,
        clientPhone: clientObj?.phone || matchedPlan?.clientPhone,
        clientAddress: clientObj?.address || matchedPlan?.clientAddress,
        actionKind: kind,
        editContext: resolvedLogContext,
        originalAuthor:
          meta?.originalAuthor ||
          matchedPlan?.createdBy ||
          matchedPlan?.agentUsername ||
          clientObj?.assignedAgent ||
          log.userId ||
          "Noma'lum",
        changedBy: log.userId || 'adminc',
        summary: meta?.summary || log.actionTitle || "Yopilgan reja o'zgartirildi",
        changes: Array.isArray(meta?.changes)
          ? meta.changes
          : [{ field: 'Tafsilot', before: 'Avvalgi reja holati', after: log.details || log.actionTitle }],
        reason: meta?.reason || (log.details !== meta?.summary ? log.details : undefined),
        ipAddress: log.ipAddress,
        macAddress: log.macAddress,
        deviceInfo: log.deviceInfo,
        source: 'system_log',
      });
    });

    // 3. Collect from client.logs legacy edits ONLY if linked to a reopened or closed plan
    internalClients.forEach((client) => {
      if (!client.logs || client.logs.length === 0) return;
      const clientPlansList = internalPlansByClientMap.get(client.id) || [];
      client.logs.forEach((cl) => {
        const lid = String(cl.id || '');
        const isEditLog =
          lid.includes('_fin_edit') || lid.includes('_prod_edit') || lid.includes('_plan_rem_');
        if (!isEditLog) return;

        const clMs = new Date(cl.timestamp).getTime();
        const clDate = toLocalDateKey(cl.timestamp) || (cl.timestamp || '').slice(0, 10);
        const matchedClientPlan =
          clientPlansList.find(
            (p) =>
              getPlanDateKey(p) === clDate ||
              (p.planDate || p.createdAt || '').slice(0, 10) === clDate
          ) ||
          clientPlansList.find(
            (p) => p.isClosed || p.status === 'yopildi' || (p.reopenHistory && p.reopenHistory.length > 0)
          );

        const clTextLower = `${cl.title || ''} ${cl.details || ''}`.toLowerCase();
        let legacyContext: 'reopened_after_close' | 'edited_while_closed' | null = null;
        if (clTextLower.includes('qayta ochildi')) {
          legacyContext = 'reopened_after_close';
        } else if (matchedClientPlan) {
          const { hasReopen: mpReopen, earliestReopenMs: mpEarliest } =
            getPlanReopenBoundaries(matchedClientPlan);
          const isMpClosed = Boolean(
            matchedClientPlan.isClosed || matchedClientPlan.status === 'yopildi'
          );
          if (mpReopen && !isNaN(clMs) && clMs >= mpEarliest - 5000) {
            legacyContext = 'reopened_after_close';
          } else if (isMpClosed) {
            legacyContext = 'edited_while_closed';
          }
        } else if (clTextLower.includes('yopilgan')) {
          legacyContext = 'edited_while_closed';
        }
        if (!legacyContext) return;

        const clAuthorLower = (cl.author || '').toLowerCase();
        const bucket = eventsByClientId.get(client.id) || [];
        const duplicate = bucket.some(
          ({ ms: evMs, changedByLower }) =>
            changedByLower === clAuthorLower && Math.abs(evMs - clMs) < 90_000
        );
        if (duplicate) return;

        const kind: DailyPlanChangeRecord['actionKind'] = lid.includes('_plan_rem_')
          ? 'removed'
          : lid.includes('_fin_edit')
          ? 'financial_updated'
          : 'products_updated';

        pushAuditEvent({
          id: `cl_${client.id}_${lid}`,
          timestamp: cl.timestamp,
          planDate: clDate,
          clientId: client.id,
          clientName: client.name,
          clientPhone: client.phone,
          clientAddress: client.address,
          actionKind: kind,
          editContext: legacyContext,
          originalAuthor: client.assignedAgent || client.createdBy || cl.author || "Noma'lum",
          changedBy: cl.author || 'adminc',
          summary: cl.title || "Yopilgan mijoz reja yozuvi o'zgartirildi",
          changes: [
            {
              field: kind === 'financial_updated' ? "To'lov" : kind === 'removed' ? 'Reja' : 'Mahsulot',
              before: 'Avvalgi kiritilgan qiymat',
              after: cl.details || cl.title,
            },
          ],
          reason: cl.details,
          source: 'legacy_diff',
        });
      });
    });

    events.sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));
    return events;
  }, [isAgent, effectiveBlockView, internalPlans, internalClients, internalClientsMap, internalPlansByClientMap, resolvedSystemLogs]);

  const b7UniqueCreators = useMemo(() => {
    const s = new Set<string>();
    planAuditEvents.forEach((ev) => {
      if (ev.originalAuthor) s.add(ev.originalAuthor);
    });
    return Array.from(s).sort();
  }, [planAuditEvents]);

  const b7UniqueModifiers = useMemo(() => {
    const s = new Set<string>();
    planAuditEvents.forEach((ev) => {
      if (ev.changedBy) s.add(ev.changedBy);
    });
    return Array.from(s).sort();
  }, [planAuditEvents]);

  const filteredB7Events = useMemo(() => {
    return planAuditEvents.filter((ev) => {
      if (b7DateFilter) {
        const matchesDate =
          ev.planDate === b7DateFilter || (ev.timestamp || '').slice(0, 10) === b7DateFilter;
        if (!matchesDate) return false;
      }
      if (
        b7OriginalAuthorFilter !== 'all' &&
        ev.originalAuthor.toLowerCase() !== b7OriginalAuthorFilter.toLowerCase()
      ) {
        return false;
      }
      if (
        b7ChangedByFilter !== 'all' &&
        ev.changedBy.toLowerCase() !== b7ChangedByFilter.toLowerCase()
      ) {
        return false;
      }
      if (b7ActionKindFilter !== 'all' && ev.actionKind !== b7ActionKindFilter) {
        return false;
      }
      if (b7EditContextFilter !== 'all' && ev.editContext !== b7EditContextFilter) {
        return false;
      }
      if (
        b7OnlyDifferentAuthor &&
        ev.originalAuthor.toLowerCase() === ev.changedBy.toLowerCase()
      ) {
        return false;
      }
      if (deferredB7Search.trim()) {
        const q = deferredB7Search.toLowerCase().trim();
        const hay = [
          ev.clientName,
          ev.clientPhone,
          ev.originalAuthor,
          getAgentDisplayName(ev.originalAuthor),
          ev.changedBy,
          getAgentDisplayName(ev.changedBy),
          ev.ipAddress,
          ev.macAddress,
          ev.deviceInfo,
          ev.summary,
          ev.reason,
          ...ev.changes.map((c) => `${c.field} ${c.before} ${c.after}`),
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    planAuditEvents,
    b7DateFilter,
    b7OriginalAuthorFilter,
    b7ChangedByFilter,
    b7ActionKindFilter,
    b7EditContextFilter,
    b7OnlyDifferentAuthor,
    deferredB7Search,
  ]);

  const b7Stats = useMemo(() => {
    const uniqueClients = new Set<string>();
    const uniqueDevices = new Set<string>();
    let reopenedAfterCloseCount = 0;
    let editedWhileClosedCount = 0;

    filteredB7Events.forEach((ev) => {
      if (ev.clientId || ev.clientName) uniqueClients.add(ev.clientId || ev.clientName);
      uniqueDevices.add(`${ev.ipAddress}|${ev.macAddress}`);
      if (ev.editContext === 'reopened_after_close') reopenedAfterCloseCount++;
      else editedWhileClosedCount++;
    });

    return {
      totalEvents: filteredB7Events.length,
      uniqueClients: uniqueClients.size,
      uniqueDevices: uniqueDevices.size,
      reopenedAfterCloseCount,
      editedWhileClosedCount,
    };
  }, [filteredB7Events]);

  const getB7ActionKindMeta = (kind: DailyPlanChangeRecord['actionKind']) => {
    switch (kind) {
      case 'note_updated':
        return { label: "Reja izohi o'zgartirildi", badge: 'bg-sky-100 text-sky-900 border-sky-300' };
      case 'plan_reupdated':
        return { label: 'Reja yangilandi', badge: 'bg-indigo-100 text-indigo-900 border-indigo-300' };
      case 'report_executed':
        return { label: 'Hisobot kiritildi', badge: 'bg-emerald-100 text-emerald-900 border-emerald-300' };
      case 'report_updated':
        return { label: 'Hisobot tahrirlandi', badge: 'bg-amber-100 text-amber-900 border-amber-300' };
      case 'products_updated':
        return { label: 'Mahsulotlar tahrirlandi', badge: 'bg-orange-100 text-orange-900 border-orange-300' };
      case 'financial_updated':
        return { label: "To'lov tahrirlandi", badge: 'bg-purple-100 text-purple-900 border-purple-300' };
      case 'closed':
        return { label: 'Reja yopildi', badge: 'bg-neutral-200 text-neutral-900 border-neutral-300' };
      case 'reopened':
        return { label: 'Qayta ochildi', badge: 'bg-cyan-100 text-cyan-900 border-cyan-300' };
      case 'removed':
        return { label: "Rejadan o'chirildi", badge: 'bg-rose-100 text-rose-900 border-rose-300' };
      default:
        return { label: "O'zgarish", badge: 'bg-neutral-100 text-neutral-800 border-neutral-300' };
    }
  };

  // =========================================================================
  // 8-BLOK DATA & STATES (Mahsulotlar faolligi)
  // =========================================================================
  const [b8Search, setB8Search] = useState('');
  const deferredB8Search = useDeferredValue(b8Search);
  const [b8SelectedGroup, setB8SelectedGroup] = useState<string>('all');
  const [b8StartDate, setB8StartDate] = useState<string>('');
  const [b8EndDate, setB8EndDate] = useState<string>('');
  const [b8SelectedProductIds, setB8SelectedProductIds] = useState<string[]>([]);
  const [b8IsProductPickerOpen, setB8IsProductPickerOpen] = useState(false);
  const [b8ProductPickerSearch, setB8ProductPickerSearch] = useState('');
  const [b8SortMode, setB8SortMode] = useState<'sold_desc' | 'sold_asc' | 'name_asc' | 'name_desc'>('sold_desc');
  const [b8UnsoldPanelOpen, setB8UnsoldPanelOpen] = useState(false);
  const [b8UnsoldOnly, setB8UnsoldOnly] = useState(false);
  const [b8UnsoldDaysInput, setB8UnsoldDaysInput] = useState<string>('30');
  const [b8IsExporting, setB8IsExporting] = useState(false);

  const b8UniqueGroups = useMemo(() => {
    const set = new Set<string>();
    internalProducts.forEach((p) => {
      const g = (p.productGroup || '').trim();
      if (g) set.add(g);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'uz'));
  }, [internalProducts]);

  const b8ShiftDaysYmd = (baseYmd: string, deltaDays: number): string => {
    const [y, m, d] = baseYmd.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    dt.setDate(dt.getDate() + deltaDays);
    return toLocalYMD(dt);
  };

  const b8EffectiveWindow = useMemo(() => {
    if (b8UnsoldOnly) {
      const days = Math.max(1, parseInt(b8UnsoldDaysInput, 10) || 30);
      const today = toLocalYMD(new Date());
      const start = b8ShiftDaysYmd(today, -(days - 1));
      return {
        startDate: start,
        endDate: today,
        unsoldDays: days,
      };
    }
    return {
      startDate: b8StartDate,
      endDate: b8EndDate,
      unsoldDays: 0,
    };
  }, [b8UnsoldOnly, b8UnsoldDaysInput, b8StartDate, b8EndDate]);

  const applyB8QuickPreset = (preset: 'all' | 'today' | 'yesterday' | 'last7' | 'last30' | 'thisMonth') => {
    setB8UnsoldOnly(false);
    const today = toLocalYMD(new Date());
    if (preset === 'all') {
      setB8StartDate('');
      setB8EndDate('');
    } else if (preset === 'today') {
      setB8StartDate(today);
      setB8EndDate(today);
    } else if (preset === 'yesterday') {
      const y = b8ShiftDaysYmd(today, -1);
      setB8StartDate(y);
      setB8EndDate(y);
    } else if (preset === 'last7') {
      setB8StartDate(b8ShiftDaysYmd(today, -6));
      setB8EndDate(today);
    } else if (preset === 'last30') {
      setB8StartDate(b8ShiftDaysYmd(today, -29));
      setB8EndDate(today);
    } else if (preset === 'thisMonth') {
      setB8StartDate(`${today.slice(0, 8)}01`);
      setB8EndDate(today);
    }
  };

  const b8PickerFilteredProducts = useMemo(() => {
    if (effectiveBlockView !== 'block8') return [];
    const sorted = [...internalProducts]
      .filter((p) => {
        if (b8SelectedGroup === 'all') return true;
        const g = (p.productGroup || '').trim();
        return b8SelectedGroup === '__empty__' ? !g : g === b8SelectedGroup;
      })
      .sort((a, b) => (a.name || '').localeCompare(b.name || '', 'uz'));
    if (!b8ProductPickerSearch.trim()) return sorted;
    return sorted.filter((p) => matchesWarehouseProductSearch(p, b8ProductPickerSearch));
  }, [effectiveBlockView, internalProducts, b8SelectedGroup, b8ProductPickerSearch]);

  const toggleB8ProductSelection = (productId: string) => {
    setB8SelectedProductIds((prev) =>
      prev.includes(productId) ? prev.filter((id) => id !== productId) : [...prev, productId]
    );
  };

  const block8ChronologyMap = useMemo(() => {
    if (effectiveBlockView !== 'block8') return new Map<string, ProductChronologyResult>();
    const plansForChron = propPlans !== undefined ? propPlans : storageService.getDailyPlans();
    const clientsForChron = propClients !== undefined ? propClients : storageService.getClients();
    return buildWarehouseChronologyMap(internalProducts, plansForChron, clientsForChron);
  }, [effectiveBlockView, internalProducts, propPlans, propClients]);

  const block8Rows = useMemo(() => {
    if (effectiveBlockView !== 'block8') return [];
    const { startDate, endDate } = b8EffectiveWindow;
    const hasDateBound = Boolean(startDate || endDate);
    const selectedSet = new Set(b8SelectedProductIds);
    const hasProductPickerFilter = selectedSet.size > 0;
    const searchActive = Boolean(deferredB8Search.trim());

    const rows: Array<{
      product: WarehouseProduct;
      soldPieces: number;
      unitLabel: string;
      salesCount: number;
      lastSaleDate: string;
      currentPieces: number;
      currentStockFormatted: string;
      lastArrivalDate: string;
      initialIntakeDate: string;
    }> = [];

    for (let i = 0; i < internalProducts.length; i++) {
      const p = internalProducts[i];
      if (!p) continue;
      if (b8SelectedGroup !== 'all') {
        const g = (p.productGroup || '').trim();
        if (b8SelectedGroup === '__empty__') {
          if (g) continue;
        } else if (g !== b8SelectedGroup) {
          continue;
        }
      }
      if (hasProductPickerFilter && !selectedSet.has(p.id)) continue;
      if (searchActive && !matchesWarehouseProductSearch(p, deferredB8Search)) continue;

      const chron = block8ChronologyMap.get(p.id);
      const events = chron?.timelineEvents || [];
      let soldPieces = 0;
      let salesCount = 0;
      let lastSaleDate = '';
      let latestRestockDate = '';

      // Strictly count ONLY genuine client deliveries/sales (eventType === 'sale').
      // Never count warehouse intakes (initial_intake / restock_intake / zakup), edits, or returns.
      for (let eIdx = 0; eIdx < events.length; eIdx++) {
        const ev = events[eIdx];
        if (!ev) continue;
        const evDate = (ev.dateStr || '').trim();
        if (ev.eventType === 'restock_intake' && evDate && (!latestRestockDate || evDate > latestRestockDate)) {
          latestRestockDate = evDate;
        }
        if (ev.eventType !== 'sale') continue;
        const dStr = evDate;
        if (dStr && (!lastSaleDate || dStr > lastSaleDate)) {
          lastSaleDate = dStr;
        }
        if (hasDateBound) {
          if (!dStr) continue;
          if (startDate && dStr < startDate) continue;
          if (endDate && dStr > endDate) continue;
        }
        const qty = Math.abs(Number(ev.deltaPieces) || 0);
        if (qty > 0) {
          soldPieces += qty;
          salesCount += 1;
        }
      }

      soldPieces = Math.round(soldPieces * 100) / 100;
      if (b8UnsoldOnly && soldPieces > 0) continue;

      const unitLabel = p.pieceUnitName || 'dona';
      const currentPieces = chron?.currentPieces ?? p.totalPieces ?? 0;
      const currentStockFormatted =
        chron?.currentFormatted?.primary || `${formatNumber(currentPieces)} ${unitLabel}`;
      const initialIntakeDate = (
        chron?.initialDate ||
        (p.intakeDate ? p.intakeDate.slice(0, 10) : '') ||
        (p.createdAt ? p.createdAt.slice(0, 10) : '')
      ).trim();
      const lastArrivalDate = latestRestockDate || initialIntakeDate;

      rows.push({
        product: p,
        soldPieces,
        unitLabel,
        salesCount,
        lastSaleDate,
        currentPieces,
        currentStockFormatted,
        lastArrivalDate,
        initialIntakeDate,
      });
    }

    rows.sort((a, b) => {
      if (b8SortMode === 'sold_desc') {
        if (b.soldPieces !== a.soldPieces) return b.soldPieces - a.soldPieces;
        return (a.product.name || '').localeCompare(b.product.name || '', 'uz');
      }
      if (b8SortMode === 'sold_asc') {
        if (a.soldPieces !== b.soldPieces) return a.soldPieces - b.soldPieces;
        return (a.product.name || '').localeCompare(b.product.name || '', 'uz');
      }
      if (b8SortMode === 'name_desc') {
        return (b.product.name || '').localeCompare(a.product.name || '', 'uz');
      }
      return (a.product.name || '').localeCompare(b.product.name || '', 'uz');
    });

    return rows;
  }, [
    effectiveBlockView,
    internalProducts,
    block8ChronologyMap,
    b8EffectiveWindow,
    b8SelectedGroup,
    b8SelectedProductIds,
    deferredB8Search,
    b8UnsoldOnly,
    b8SortMode,
  ]);

  const handleExportProductActivityExcel = async () => {
    if (b8IsExporting || block8Rows.length === 0) return;
    const variant = await requestExportVariant({ actionLabel: 'Mahsulotlar faolligi (Excel)' });
    if (!variant) return;
    try {
      setB8IsExporting(true);
      const { startDate, endDate, unsoldDays } = b8EffectiveWindow;
      const parts: string[] = [];
      if (b8UnsoldOnly) {
        parts.push(`Oxirgi ${unsoldDays} kunda sotilmaganlar (${startDate} — ${endDate})`);
      } else if (startDate || endDate) {
        parts.push(`Muddat: ${startDate || 'Boshidan'} — ${endDate || 'Bugungacha'}`);
      } else {
        parts.push('Muddat: Barcha vaqt');
      }
      if (b8SelectedGroup !== 'all') {
        parts.push(`Guruh: ${b8SelectedGroup === '__empty__' ? 'Guruhsizlar' : b8SelectedGroup}`);
      }
      if (b8SelectedProductIds.length > 0) {
        parts.push(`Tanlangan mahsulotlar: ${b8SelectedProductIds.length} ta`);
      }
      if (deferredB8Search.trim()) {
        parts.push(`Qidiruv: "${deferredB8Search.trim()}"`);
      }
      const exportRows: ProductActivityExportRow[] = block8Rows.map((r) => ({
        product: r.product,
        soldPieces: r.soldPieces,
        unitLabel: r.unitLabel,
        currentStockFormatted: r.currentStockFormatted,
        lastArrivalDate: r.lastArrivalDate ? formatDateDMY(r.lastArrivalDate) : '-',
      }));
      await exportProductActivityToExcel(exportRows, parts.join(' | '), variant, b8UnsoldOnly);
    } catch (err) {
      console.error('Block 8 Excel export error:', err);
    } finally {
      setB8IsExporting(false);
    }
  };

  // =========================================================================
  // 9-BLOK DATA & STATES (Mijozlar faolligi)
  // =========================================================================
  const [b9Search, setB9Search] = useState('');
  const deferredB9Search = useDeferredValue(b9Search);
  const [b9DaysInput, setB9DaysInput] = useState<string>('');
  const [b9SortMode, setB9SortMode] = useState<'days_desc' | 'debt_desc' | 'name_asc'>('days_desc');
  const [b9IsExporting, setB9IsExporting] = useState(false);

  const b9ParsedMinDays = useMemo(() => {
    const trimmed = b9DaysInput.trim();
    if (!trimmed) return null;
    const n = parseInt(trimmed, 10);
    if (!Number.isFinite(n) || n <= 0) return null;
    return n;
  }, [b9DaysInput]);

  const block9Rows = useMemo(() => {
    if (effectiveBlockView !== 'block9') return [];
    const plansForB9 = propPlans !== undefined ? propPlans : storageService.getDailyPlans();
    const todayYmd = toLocalYMD(new Date());
    const [ty, tm, td] = todayYmd.split('-').map(Number);
    const todayLocalMs = new Date(ty, tm - 1, td).getTime();

    type LastPayInfo = {
      timestampMs: number;
      dateYmd: string;
      recipient: string;
      amountUsd: number;
      methodLabel: string;
    };

    const lastPayMap = new Map<string, LastPayInfo>();

    const recordPayment = (
      clientId: string,
      rawTs: string | undefined | null,
      amount: number,
      recipientRaw: string | undefined | null,
      methodLabel: string
    ) => {
      if (!clientId || !Number.isFinite(amount) || amount <= 0 || !rawTs) return;
      const dateYmd = toLocalYMD(rawTs);
      if (!dateYmd) return;
      const parsedMs = new Date(rawTs).getTime();
      const [py, pm, pd] = dateYmd.split('-').map(Number);
      const timestampMs = Number.isFinite(parsedMs) ? parsedMs : new Date(py, pm - 1, pd).getTime();
      const recipient = (recipientRaw || '').trim();
      const existing = lastPayMap.get(clientId);

      const isSameMomentSameAmt =
        existing &&
        Math.abs(existing.timestampMs - timestampMs) < 60000 &&
        Math.abs(existing.amountUsd - amount) < 0.01;

      if (
        !existing ||
        timestampMs > existing.timestampMs ||
        (isSameMomentSameAmt && recipient && !existing.recipient) ||
        (timestampMs === existing.timestampMs && recipient && !existing.recipient)
      ) {
        lastPayMap.set(clientId, {
          timestampMs,
          dateYmd,
          recipient,
          amountUsd: amount,
          methodLabel: methodLabel || "To'lov",
        });
      }
    };

    const extractMethodFromText = (text: string): string => {
      const lower = (text || '').toLowerCase();
      if (lower.includes('karta')) return "Karta o'tkazma";
      if (lower.includes('bank') || lower.includes('hisob raqam')) return "Bank o'tkazma";
      if (lower.includes('qr')) return "QR to'lov";
      if (lower.includes('naqd')) return 'Naqd pul';
      return "To'lov";
    };

    type LastProdInfo = {
      timestampMs: number;
      dateYmd: string;
      amountUsd: number;
      totalQty: number;
    };

    const lastProdMap = new Map<string, LastProdInfo>();

    const recordProductPurchase = (
      clientId: string,
      rawTs: string | undefined | null,
      amountUsd: number,
      totalQty: number
    ) => {
      if (!clientId || !rawTs) return;
      if ((!Number.isFinite(amountUsd) || amountUsd <= 0) && (!Number.isFinite(totalQty) || totalQty <= 0)) {
        return;
      }
      const dateYmd = toLocalYMD(rawTs);
      if (!dateYmd) return;
      const parsedMs = new Date(rawTs).getTime();
      const [py, pm, pd] = dateYmd.split('-').map(Number);
      const timestampMs = Number.isFinite(parsedMs) ? parsedMs : new Date(py, pm - 1, pd).getTime();
      const existing = lastProdMap.get(clientId);

      const safeAmt = Math.max(0, Math.round((Number(amountUsd) || 0) * 100) / 100);
      const safeQty = Math.max(0, Math.round((Number(totalQty) || 0) * 100) / 100);

      if (
        !existing ||
        dateYmd > existing.dateYmd ||
        (dateYmd === existing.dateYmd && timestampMs > existing.timestampMs) ||
        (dateYmd === existing.dateYmd &&
          timestampMs === existing.timestampMs &&
          safeAmt > existing.amountUsd)
      ) {
        lastProdMap.set(clientId, {
          timestampMs,
          dateYmd,
          amountUsd: safeAmt,
          totalQty: safeQty,
        });
      } else if (
        existing &&
        dateYmd === existing.dateYmd &&
        existing.totalQty === 0 &&
        safeQty > 0
      ) {
        lastProdMap.set(clientId, {
          ...existing,
          totalQty: safeQty,
          amountUsd: existing.amountUsd > 0 ? existing.amountUsd : safeAmt,
        });
      }
    };

    const sumDeliveredList = (items: any[] | undefined | null): { amt: number; qty: number } => {
      if (!Array.isArray(items) || items.length === 0) return { amt: 0, qty: 0 };
      let amt = 0;
      let qty = 0;
      for (let k = 0; k < items.length; k++) {
        const it = items[k];
        if (!it) continue;
        const q = Number(it.quantity) || 0;
        const rowVal =
          it.totalPrice !== undefined && it.totalPrice !== null
            ? Number(it.totalPrice) || 0
            : q * (Number(it.unitPrice) || 0);
        amt += rowVal;
        qty += q;
      }
      return { amt: Math.round(amt * 100) / 100, qty: Math.round(qty * 100) / 100 };
    };

    // 1. Collect payments and product purchases from daily plans
    for (let i = 0; i < plansForB9.length; i++) {
      const plan = plansForB9[i];
      if (!plan || !plan.clientId) continue;
      const planRecipient = plan.lastExecutedBy || plan.agentUsername || plan.createdBy || '';
      const planTs = plan.lastExecutedAt || plan.completedAt || plan.planDate || plan.createdAt;
      const prodPlanTs = plan.closedAt || plan.completedAt || plan.planDate || plan.lastExecutedAt || plan.createdAt;

      if (Array.isArray(plan.actionsHistory) && plan.actionsHistory.length > 0) {
        for (let j = 0; j < plan.actionsHistory.length; j++) {
          const act = plan.actionsHistory[j];
          const actTs = act.timestamp || planTs;
          const actRecipient = act.author || planRecipient;
          if (act.financialAction && act.financialAction.amount > 0) {
            recordPayment(
              plan.clientId,
              actTs,
              act.financialAction.amount,
              actRecipient,
              act.financialAction.methodLabel || 'Naqd pul'
            );
          }
          if (act.deliveryPayment && act.deliveryPayment.paidAmount > 0) {
            recordPayment(
              plan.clientId,
              actTs,
              act.deliveryPayment.paidAmount,
              actRecipient,
              act.deliveryPayment.paymentLabel || 'Naqd pul'
            );
          }
          if (Array.isArray(act.productsDelivered) && act.productsDelivered.length > 0) {
            const s = sumDeliveredList(act.productsDelivered);
            recordProductPurchase(plan.clientId, act.timestamp || prodPlanTs, s.amt, s.qty);
          }
        }
      }

      if (plan.financialAction && plan.financialAction.amount > 0) {
        recordPayment(
          plan.clientId,
          planTs,
          plan.financialAction.amount,
          planRecipient,
          plan.financialAction.methodLabel || 'Naqd pul'
        );
      }
      if (plan.deliveryPayment && plan.deliveryPayment.paidAmount > 0) {
        recordPayment(
          plan.clientId,
          planTs,
          plan.deliveryPayment.paidAmount,
          planRecipient,
          plan.deliveryPayment.paymentLabel || 'Naqd pul'
        );
      }
      if (Array.isArray(plan.productsDelivered) && plan.productsDelivered.length > 0) {
        const s = sumDeliveredList(plan.productsDelivered);
        recordProductPurchase(plan.clientId, prodPlanTs, s.amt, s.qty);
      }
    }

    // 2. Collect payments and product purchases from client logs & products
    for (let i = 0; i < internalClients.length; i++) {
      const c = internalClients[i];
      if (!c) continue;

      if (Array.isArray(c.products) && c.products.length > 0) {
        const byDate = new Map<string, { rawTs: string; amt: number; qty: number }>();
        for (let p = 0; p < c.products.length; p++) {
          const prod = c.products[p];
          if (!prod) continue;
          const rawDate = (prod as any).date || (prod as any).deliveredAt;
          if (!rawDate) continue;
          const dYmd = toLocalYMD(String(rawDate));
          if (!dYmd) continue;
          const q = Number(prod.quantity) || 0;
          const val =
            prod.totalPrice !== undefined && prod.totalPrice !== null
              ? Number(prod.totalPrice) || 0
              : q * (Number(prod.unitPrice) || 0);
          const prev = byDate.get(dYmd) || { rawTs: String(rawDate), amt: 0, qty: 0 };
          prev.amt += val;
          prev.qty += q;
          byDate.set(dYmd, prev);
        }
        for (const entry of byDate.values()) {
          recordProductPurchase(c.id, entry.rawTs, entry.amt, entry.qty);
        }
      }

      if (!Array.isArray(c.logs)) continue;
      for (let j = 0; j < c.logs.length; j++) {
        const log = c.logs[j];
        const titleLower = (log.title || '').toLowerCase();
        const detailsLower = (log.details || '').toLowerCase();
        const isPaymentLog =
          log.type === 'payment' ||
          titleLower.includes("to'lov") ||
          titleLower.includes('tolov') ||
          titleLower.includes('tushum') ||
          detailsLower.includes("to'lov qabul");
        if (isPaymentLog) {
          let amt = typeof log.amountChanged === 'number' && log.amountChanged > 0 ? log.amountChanged : 0;
          if (!amt) {
            const match = (log.details || '').match(/(\d+(?:[.,]\d+)?)\s*USD/i);
            if (match) amt = parseFloat(match[1].replace(',', '.')) || 0;
          }
          if (amt > 0) {
            const method =
              log.paymentMethodLabel || extractMethodFromText(`${log.title || ''} ${log.details || ''}`);
            recordPayment(c.id, log.timestamp, amt, log.author, method);
          }
          continue;
        }

        const lid = String(log.id || '');
        const isProductAddedLog =
          log.type === 'product_added' &&
          (lid.endsWith('_prod') || log.purpose === 'product' || titleLower.includes('mahsulot'));
        if (isProductAddedLog) {
          let prodUsd = 0;
          const valMatch = (log.details || '').match(/Qiymati:\s*([\d\s.,]+)\s*USD/i);
          if (valMatch && valMatch[1]) {
            prodUsd = parseFloat(valMatch[1].replace(/[\s,]/g, '')) || 0;
          }
          if (prodUsd <= 0 && typeof log.amountChanged === 'number' && log.amountChanged > 0) {
            prodUsd = log.amountChanged;
          }
          let parsedQty = 0;
          const qtyMatches = (log.details || '').matchAll(/\(\s*([\d.,]+)\s*(?:dona|ta|kg|l|litr|metr|m|quti|komplekt|upakovka|sht)\b/gi);
          for (const qm of qtyMatches) {
            parsedQty += parseFloat(String(qm[1]).replace(',', '.')) || 0;
          }
          if (prodUsd > 0 || parsedQty > 0) {
            recordProductPurchase(c.id, log.timestamp, prodUsd, parsedQty);
          }
        }
      }
    }

    const q = deferredB9Search.trim().toLowerCase();

    const rows = internalClients
      .map((client) => {
        const lastPayment = lastPayMap.get(client.id) || null;
        let daysSinceLastPayment: number | null = null;
        if (lastPayment) {
          const [ly, lm, ld] = lastPayment.dateYmd.split('-').map(Number);
          const lastLocalMs = new Date(ly, lm - 1, ld).getTime();
          daysSinceLastPayment = Math.max(0, Math.round((todayLocalMs - lastLocalMs) / 86400000));
        }
        const lastProduct = lastProdMap.get(client.id) || null;
        let daysSinceLastProduct: number | null = null;
        if (lastProduct) {
          const [ly, lm, ld] = lastProduct.dateYmd.split('-').map(Number);
          const lastProdLocalMs = new Date(ly, lm - 1, ld).getTime();
          daysSinceLastProduct = Math.max(0, Math.round((todayLocalMs - lastProdLocalMs) / 86400000));
        }
        const recipientDisplay = lastPayment?.recipient
          ? getAgentDisplayName(lastPayment.recipient)
          : '';
        return {
          client,
          lastPayment,
          daysSinceLastPayment,
          lastProduct,
          daysSinceLastProduct,
          recipientDisplay,
          currentDebt: Number(client.currentDebt || 0),
          currentAdvance: Number(client.currentAdvance || 0),
        };
      })
      .filter((row) => {
        if (b9ParsedMinDays !== null) {
          if (row.daysSinceLastPayment !== null && row.daysSinceLastPayment < b9ParsedMinDays) {
            return false;
          }
        }
        if (q) {
          const haystack = [
            row.client.name,
            row.client.phone,
            row.client.region,
            row.client.district,
            row.recipientDisplay,
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
          if (!haystack.includes(q)) return false;
        }
        return true;
      });

    rows.sort((a, b) => {
      if (b9SortMode === 'name_asc') {
        return (a.client.name || '').localeCompare(b.client.name || '', 'uz');
      }
      if (b9SortMode === 'debt_desc') {
        if (b.currentDebt !== a.currentDebt) return b.currentDebt - a.currentDebt;
        return (a.client.name || '').localeCompare(b.client.name || '', 'uz');
      }
      // days_desc: never paid first, then longest inactive days, then highest debt
      const aDays = a.daysSinceLastPayment === null ? Number.POSITIVE_INFINITY : a.daysSinceLastPayment;
      const bDays = b.daysSinceLastPayment === null ? Number.POSITIVE_INFINITY : b.daysSinceLastPayment;
      if (bDays !== aDays) return bDays - aDays;
      if (b.currentDebt !== a.currentDebt) return b.currentDebt - a.currentDebt;
      return (a.client.name || '').localeCompare(b.client.name || '', 'uz');
    });

    return rows;
  }, [effectiveBlockView, internalClients, propPlans, deferredB9Search, b9ParsedMinDays, b9SortMode]);

  const handleExportClientActivityExcel = async () => {
    if (b9IsExporting || block9Rows.length === 0) return;
    try {
      setB9IsExporting(true);
      const parts: string[] = [];
      if (b9ParsedMinDays !== null) {
        parts.push(`Oxirgi ${b9ParsedMinDays} kundan beri to'lov qilmaganlar`);
      } else {
        parts.push('Barcha mijozlar');
      }
      if (deferredB9Search.trim()) {
        parts.push(`Qidiruv: "${deferredB9Search.trim()}"`);
      }
      const exportRows: ClientActivityExportRow[] = block9Rows.map((row) => ({
        clientName: row.client.name || "Noma'lum mijoz",
        location: [row.client.region, row.client.district].filter(Boolean).join(', ') || undefined,
        currentDebt: row.currentDebt,
        currentAdvance: row.currentAdvance,
        lastPaymentDateYmd: row.lastPayment?.dateYmd || null,
        daysSinceLastPayment: row.daysSinceLastPayment,
        recipientDisplay: row.recipientDisplay || "Noma'lum",
        lastPaymentAmountUsd: row.lastPayment ? row.lastPayment.amountUsd : null,
        lastProductDateYmd: row.lastProduct?.dateYmd || null,
        daysSinceLastProduct: row.daysSinceLastProduct,
        lastProductAmountUsd: row.lastProduct ? row.lastProduct.amountUsd : null,
        lastProductQty: row.lastProduct ? row.lastProduct.totalQty : null,
      }));
      await exportClientActivityToExcel(exportRows, parts.join(' | '));
    } catch (err) {
      console.error('Block 9 Excel export error:', err);
    } finally {
      setB9IsExporting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* ========================================================= */}
      {/* TOP NAVIGATION TABS FOR BLOCKS 1, 2, 3, 4, 5 & 6          */}
      {/* ========================================================= */}
      {!forcedBlockView && (
        <div className="bg-white rounded-2xl p-1.5 border border-rose-100 shadow-2xs flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            onClick={() => setActiveBlockView('block1')}
            className={`flex-1 sm:flex-initial px-3 py-2 rounded-xl text-xs sm:text-sm font-bold transition flex items-center justify-center gap-1.5 cursor-pointer ${
              effectiveBlockView === 'block1'
                ? 'bg-rose-700 text-white shadow-xs'
                : 'text-neutral-700 hover:bg-rose-50'
            }`}
          >
            <Package className="w-4 h-4" />
            <span>1-Blok: Ombor mahsulotlari</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveBlockView('block2')}
            className={`flex-1 sm:flex-initial px-3 py-2 rounded-xl text-xs sm:text-sm font-bold transition flex items-center justify-center gap-1.5 cursor-pointer ${
              effectiveBlockView === 'block2'
                ? 'bg-rose-700 text-white shadow-xs'
                : 'text-neutral-700 hover:bg-rose-50'
            }`}
          >
            <Users className="w-4 h-4" />
            <span>2-Blok: 1 yillik qarz / haq</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveBlockView('block3')}
            className={`flex-1 sm:flex-initial px-3 py-2 rounded-xl text-xs sm:text-sm font-bold transition flex items-center justify-center gap-1.5 cursor-pointer ${
              effectiveBlockView === 'block3'
                ? 'bg-rose-700 text-white shadow-xs'
                : 'text-neutral-700 hover:bg-rose-50'
            }`}
          >
            <ShoppingBag className="w-4 h-4" />
            <span>3-Blok: Berilgan mahsulotlar</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveBlockView('block4')}
            className={`flex-1 sm:flex-initial px-3 py-2 rounded-xl text-xs sm:text-sm font-bold transition flex items-center justify-center gap-1.5 cursor-pointer ${
              effectiveBlockView === 'block4'
                ? 'bg-rose-700 text-white shadow-xs'
                : 'text-neutral-700 hover:bg-rose-50'
            }`}
          >
            <Activity className="w-4 h-4" />
            <span>4-Blok: Agentlar amallari & tushumlar</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveBlockView('block5')}
            className={`flex-1 sm:flex-initial px-3 py-2 rounded-xl text-xs sm:text-sm font-bold transition flex items-center justify-center gap-1.5 cursor-pointer ${
              effectiveBlockView === 'block5'
                ? 'bg-amber-700 text-white shadow-xs'
                : 'text-amber-900 bg-amber-50/70 hover:bg-amber-100 border border-amber-200/80'
            }`}
          >
            <Calculator className="w-4 h-4" />
            <span>
              5-Blok: To'lovlar va konvertatsiya
              {effectiveBlockView === 'block5' ? ` (${allUzsConversionItems.length})` : ''}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveBlockView('block6')}
            className={`flex-1 sm:flex-initial px-3 py-2 rounded-xl text-xs sm:text-sm font-bold transition flex items-center justify-center gap-1.5 cursor-pointer ${
              effectiveBlockView === 'block6'
                ? 'bg-teal-700 text-white shadow-xs'
                : 'text-teal-900 bg-teal-50/80 hover:bg-teal-100 border border-teal-200/90'
            }`}
          >
            <Calendar className="w-4 h-4" />
            <span>6-Blok: Kunlik amallar matritsasi (t / b / t+b)</span>
          </button>

          {!isAgent && (
            <button
              type="button"
              onClick={() => setActiveBlockView('block7')}
              className={`flex-1 sm:flex-initial px-3 py-2 rounded-xl text-xs sm:text-sm font-bold transition flex items-center justify-center gap-1.5 cursor-pointer ${
                effectiveBlockView === 'block7'
                  ? 'bg-indigo-700 text-white shadow-xs'
                  : 'text-indigo-950 bg-indigo-50/80 hover:bg-indigo-100 border border-indigo-200/90'
              }`}
            >
              <FileEdit className="w-4 h-4" />
              <span>7-Blok: Agentlar rejalarida o'zgarishlar</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setActiveBlockView('block8')}
            className={`flex-1 sm:flex-initial px-3 py-2 rounded-xl text-xs sm:text-sm font-bold transition flex items-center justify-center gap-1.5 cursor-pointer ${
              effectiveBlockView === 'block8'
                ? 'bg-emerald-700 text-white shadow-xs'
                : 'text-emerald-950 bg-emerald-50/80 hover:bg-emerald-100 border border-emerald-200/90'
            }`}
          >
            <TrendingUp className="w-4 h-4" />
            <span>8-Blok: Mahsulotlar faolligi</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveBlockView('block9')}
            className={`flex-1 sm:flex-initial px-3 py-2 rounded-xl text-xs sm:text-sm font-bold transition flex items-center justify-center gap-1.5 cursor-pointer ${
              effectiveBlockView === 'block9'
                ? 'bg-amber-600 text-white shadow-xs'
                : 'text-amber-950 bg-amber-50/80 hover:bg-amber-100 border border-amber-200/90'
            }`}
          >
            <Users className="w-4 h-4" />
            <span>9-Blok: Mijozlar faolligi</span>
          </button>
        </div>
      )}

      {/* ========================================================= */}
      {/* 1-BLOK: OMBORDAGI MAHSULOTLAR SONI                       */}
      {/* ========================================================= */}
      {effectiveBlockView === 'block1' && (
        <div className="bg-white rounded-3xl border border-rose-100 shadow-xs overflow-hidden">
          <div className="p-4 sm:p-6 bg-gradient-to-r from-neutral-900 via-neutral-850 to-neutral-900 text-white flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 mb-1">
                <div className="w-8 h-8 rounded-xl bg-rose-600 text-white flex items-center justify-center shadow-xs">
                  <Package className="w-4 h-4" />
                </div>
                <h2 className="text-base sm:text-xl font-bold font-display tracking-tight text-white">
                  1-Blok: Ombordagi mahsulotlar soni tahliliy jadvali
                </h2>
              </div>
              <p className="text-xs text-neutral-300">
                Hozirgi ombor qoldig'i, mahsulot turlari va qoldiq soni bo'yicha tahliliy hisobot
              </p>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => setShowBlock1Prices((prev) => !prev)}
                className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-bold shadow-xs transition min-h-[40px] cursor-pointer shrink-0 border ${
                  showBlock1Prices
                    ? 'bg-indigo-600 hover:bg-indigo-700 text-white border-indigo-500'
                    : 'bg-white/10 hover:bg-white/20 text-white border-white/20'
                }`}
                title="Sotib olish (kirim) va minimal sotish narxlarini ko'rish / yashirish"
              >
                {showBlock1Prices ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                <span>{showBlock1Prices ? 'Narxlarni yashirish' : "Narxlarni ko'rish"}</span>
              </button>

              <button
                type="button"
                onClick={handleExportStockExcel}
                disabled={isExportingStock || filteredProducts.length === 0}
                className="flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 disabled:opacity-50 text-white px-3.5 py-2 rounded-xl text-xs sm:text-sm font-bold shadow-xs transition min-h-[40px] cursor-pointer shrink-0"
              >
                <Download className={`w-4 h-4 ${isExportingStock ? 'animate-bounce' : ''}`} />
                <span>{isExportingStock ? "Yuklanmoqda..." : "1-Blok Excel (.xlsx)"}</span>
              </button>
            </div>
          </div>

          <div className="p-4 bg-neutral-50/80 border-b border-neutral-200/80 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div className="relative">
                <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
                <input
                  type="text"
                  placeholder="Mahsulot nomi yoki brend..."
                  value={stockSearch}
                  onChange={(e) => setStockSearch(e.target.value)}
                  className="w-full pl-9 pr-3 py-2 text-xs bg-white rounded-xl border border-neutral-300 focus:border-rose-500 outline-none transition"
                />
              </div>

              <div>
                <select
                  value={selectedBrand}
                  onChange={(e) => setSelectedBrand(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-semibold bg-white rounded-xl border border-neutral-300 focus:border-rose-500 outline-none cursor-pointer"
                >
                  <option value="all">Barcha brendlar ({uniqueBrands.length})</option>
                  {uniqueBrands.map((b) => (
                    <option key={b} value={b}>
                      Brend: {b}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <select
                  value={stockSortMode}
                  onChange={(e) => setStockSortMode(e.target.value as StockSortMode)}
                  className="w-full px-3 py-2 text-xs font-semibold bg-white rounded-xl border border-neutral-300 focus:border-rose-500 outline-none cursor-pointer text-neutral-900"
                >
                  <option value="desc">Soni: Ozayish tartibida (ko'pdan kamga)</option>
                  <option value="asc">Soni: Ko'payish tartibida (kamdan ko'pga)</option>
                </select>
              </div>
            </div>

            {/* Sana bo'yicha ombor qoldig'ini ko'rish paneli */}
            <div className="p-2.5 rounded-2xl bg-teal-50/80 border border-teal-200 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-bold text-teal-950 flex items-center gap-1.5">
                  <Calendar className="w-4 h-4 text-teal-700" />
                  <span>Ma'lum bir sanani tanlab shu vaqtdagi qoldiqni ko'rish:</span>
                </span>
                <input
                  type="date"
                  value={block1SnapshotDate}
                  onChange={(e) => setBlock1SnapshotDate(e.target.value)}
                  className="px-2.5 py-1 rounded-xl border border-teal-300 bg-white font-mono font-bold text-teal-950 outline-none focus:border-teal-600"
                />
                <button
                  type="button"
                  onClick={() => setBlock1SnapshotDate('')}
                  className={`px-2.5 py-1 rounded-lg font-bold transition cursor-pointer ${
                    !block1SnapshotDate
                      ? 'bg-teal-800 text-white shadow-2xs'
                      : 'bg-white text-teal-900 border border-teal-200 hover:bg-teal-100'
                  }`}
                >
                  Hozirgi (Joriy holat)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const d = new Date();
                    d.setDate(d.getDate() - 1);
                    const ymd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
                      d.getDate()
                    ).padStart(2, '0')}`;
                    setBlock1SnapshotDate(ymd);
                  }}
                  className="px-2.5 py-1 rounded-lg font-bold bg-white text-teal-900 border border-teal-200 hover:bg-teal-100 transition cursor-pointer"
                >
                  Kecha
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const d = new Date();
                    const ymd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
                    setBlock1SnapshotDate(ymd);
                  }}
                  className="px-2.5 py-1 rounded-lg font-bold bg-white text-teal-900 border border-teal-200 hover:bg-teal-100 transition cursor-pointer"
                >
                  Oy boshi
                </button>
              </div>
              {block1SnapshotDate && (
                <div className="text-[11px] font-bold text-teal-950 bg-white px-2.5 py-1 rounded-xl border border-teal-200">
                  Tanlangan sana: <strong className="font-mono text-teal-800">{block1SnapshotDate}</strong> yakunidagi ombor qoldig'i
                </div>
              )}
            </div>
          </div>

          {filteredProducts.length > 0 && (
            <div>
              <StickyTableWrapper maxHeightClassName="max-h-[68dvh] sm:max-h-[74vh]">
                <table className="w-full min-w-[920px] text-left text-xs">
                  <thead className="bg-rose-50 border-b border-rose-100 text-neutral-800 font-bold uppercase tracking-wider text-[11px] sticky top-0 z-20">
                    <tr>
                      <th className="py-3 px-2.5 sm:px-3 w-10 text-center bg-rose-50">#</th>
                      <th className="py-3 px-3 bg-rose-50 sticky left-0 z-30 min-w-[150px] max-w-[185px] sm:min-w-[200px] sm:max-w-none shadow-[2px_0_5px_-2px_rgba(0,0,0,0.22)]">
                        Mahsulot nomi
                      </th>
                      <th className="py-3 px-3 bg-rose-50">Brendi</th>
                      <th className="py-3 px-3.5 text-right font-bold text-emerald-950 bg-rose-50">
                        {block1SnapshotDate
                          ? `${block1SnapshotDate} sanadagi qoldiq`
                          : "Ombordagi joriy qoldiq (Barcha o'lchamlar)"}
                      </th>
                      {showBlock1Prices && (
                        <>
                          <th className="py-3 px-3 text-right bg-rose-50">Sotib olish (kirim)</th>
                          <th className="py-3 px-3 text-right bg-rose-50">Minimal sotish</th>
                        </>
                      )}
                      <th className="py-3 px-3 text-right bg-rose-50">Kiritilgan sana</th>
                      {onDeleteWarehouseProduct && (
                        <th className="py-3 px-3 text-center w-16 bg-rose-50">Amal</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-150">
                    {visibleBlock1Products.map((p, index) => {
                      const globalIndex =
                        block1PageSize === 'all' ? index : (safeBlock1Page - 1) * block1PageSize + index;
                      const chron = block1ChronologyMap.get(p.id);
                      const snap = block1SnapshotDate && chron ? chron.getStockAtDate(block1SnapshotDate) : null;
                      const stockInfo = snap
                        ? { primary: snap.primaryFormatted, secondary: snap.secondaryFormatted }
                        : chron
                        ? chron.currentFormatted
                        : formatWarehouseStock(p);

                      const rowBg = index % 2 === 1 ? 'bg-neutral-50' : 'bg-white';

                      return (
                        <tr
                          key={p.id}
                          onClick={() => setHistoryProduct(p)}
                          className={`group cursor-pointer transition-colors ${rowBg} hover:bg-rose-50/60`}
                          title="Ushbu mahsulot bo'yicha qoldiq harakati va sotuv xronologiyasini ko'rish uchun bosing"
                        >
                          <td className="py-3 px-2.5 sm:px-3 text-center font-mono text-neutral-400">{globalIndex + 1}</td>
                          <td
                            className={`py-3 px-3 font-bold text-neutral-900 hover:text-rose-800 underline decoration-rose-200 underline-offset-2 sticky left-0 z-10 min-w-[150px] max-w-[185px] sm:min-w-[200px] sm:max-w-none shadow-[2px_0_5px_-2px_rgba(0,0,0,0.16)] ${rowBg} group-hover:bg-rose-50 transition-colors`}
                          >
                            {p.name}
                            {p.mark1 ? <span className="ml-1 text-[11px] font-semibold text-rose-700">[{p.mark1}]</span> : null}
                          </td>
                          <td className="py-3 px-3 font-semibold text-neutral-700">{p.brand}</td>

                          {/* Ombordagi qoldiq - barcha o'lchamlarda (korobka, dona, litr/kg) */}
                          <td className="py-3 px-3.5 text-right font-mono">
                            <span
                              className={`text-xs sm:text-sm font-extrabold block ${
                                block1SnapshotDate ? 'text-teal-900' : 'text-emerald-800'
                              }`}
                            >
                              {stockInfo.primary}
                            </span>
                            <span className="text-[10.5px] font-medium text-neutral-500 block">
                              {stockInfo.secondary}
                            </span>
                            {snap && (
                              <span className="text-[10px] font-sans font-semibold text-teal-800 block mt-0.5">
                                Shu sanagacha sotilgan: {snap.soldUpToDatePieces} dona
                              </span>
                            )}
                          </td>

                        {showBlock1Prices && (
                          <>
                            {/* Sotib olish (kirim) narxi */}
                            <td className="py-3 px-3 text-right font-mono text-xs">
                              {p.price > 0 ? (
                                <div>
                                  <span className="font-bold text-neutral-900">
                                    {formatMoney(p.price)}
                                  </span>
                                  <div className="text-[10px] font-sans text-neutral-500">
                                    1 {p.pricingUnitType === 'package' && p.packageUnitName ? p.packageUnitName : p.pieceUnitName || 'dona'}
                                  </div>
                                </div>
                              ) : (
                                <span className="text-[10px] font-semibold text-amber-800 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200 inline-block font-sans">
                                  Narxsiz
                                </span>
                              )}
                            </td>

                            {/* Minimal sotish narxi */}
                            <td className="py-3 px-3 text-right font-mono text-xs">
                              <span className="font-bold text-indigo-950">
                                {formatMoney(p.minSellingPrice && p.minSellingPrice > 0 ? p.minSellingPrice : p.price || 0)}
                              </span>
                              <div className="text-[10px] font-sans text-neutral-500">
                                1 {(p.minSellingPricingUnitType || p.pricingUnitType) === 'package' && p.packageUnitName ? p.packageUnitName : p.pieceUnitName || 'dona'}
                              </div>
                            </td>
                          </>
                        )}

                        <td className="py-3 px-3 text-right font-mono text-neutral-500 text-[11px]">{p.intakeDate || '-'}</td>
                        {onDeleteWarehouseProduct && (
                          <td className="py-3 px-3 text-center" onClick={(e) => e.stopPropagation()}>
                            <div className="inline-flex items-center justify-center gap-1">
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteWarehouseProduct(p)}
                                className="p-1.5 text-neutral-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition cursor-pointer"
                                title="Ombordan va butun bazadan o'chirish"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
                </table>
              </StickyTableWrapper>
              {filteredProducts.length > 25 && (
                <div className="px-4 py-3 bg-neutral-50 border-t border-neutral-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 text-neutral-600">
                    <span>Sahifada:</span>
                    <select
                      value={block1PageSize}
                      onChange={(e) => setBlock1PageSize(e.target.value === 'all' ? 'all' : Number(e.target.value))}
                      className="px-2 py-1 rounded-lg border border-neutral-300 bg-white font-bold text-neutral-900 outline-none cursor-pointer"
                    >
                      <option value={50}>50 ta</option>
                      <option value={100}>100 ta</option>
                      <option value={250}>250 ta</option>
                      <option value="all">Barchasi ({filteredProducts.length} ta)</option>
                    </select>
                  </div>
                  {block1PageSize !== 'all' && block1TotalPages > 1 && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={safeBlock1Page <= 1}
                        onClick={() => setBlock1Page((p) => Math.max(1, p - 1))}
                        className="px-2.5 py-1 rounded-lg border border-neutral-300 bg-white hover:bg-neutral-100 disabled:opacity-40 font-semibold cursor-pointer"
                      >
                        Oldingi
                      </button>
                      <span className="px-2.5 py-1 rounded-lg bg-rose-50 border border-rose-200 text-rose-900 font-mono font-bold">
                        {safeBlock1Page} / {block1TotalPages}
                      </span>
                      <button
                        type="button"
                        disabled={safeBlock1Page >= block1TotalPages}
                        onClick={() => setBlock1Page((p) => Math.min(block1TotalPages, p + 1))}
                        className="px-2.5 py-1 rounded-lg border border-neutral-300 bg-white hover:bg-neutral-100 disabled:opacity-40 font-semibold cursor-pointer"
                      >
                        Keyingi
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ========================================================= */}
      {/* 2-BLOK: 1 YILLIK QARZDORLIK VA HAQDORLIK                  */}
      {/* ========================================================= */}
      {effectiveBlockView === 'block2' && (
        <div className="bg-white rounded-3xl border border-rose-100 shadow-xs overflow-hidden">
          <div className="p-4 sm:p-6 bg-gradient-to-r from-rose-950 via-rose-900 to-rose-950 text-white flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 mb-1">
                <div className="w-8 h-8 rounded-xl bg-rose-600 text-white flex items-center justify-center shadow-xs">
                  <Users className="w-4 h-4" />
                </div>
                <h2 className="text-base sm:text-xl font-bold font-display tracking-tight text-white">
                  2-Blok: Mijozlarning 1 yillik oylik qarzdorlik va haqdorlik tahlili
                </h2>
              </div>
              <p className="text-xs text-rose-200/80">
                Hudud, balans holati, kiritgan xodim va qarz miqdori bo'yicha filtrlash hamda xulosaviy tahlillar
              </p>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <div className="bg-white/10 backdrop-blur-xs px-3 py-1.5 rounded-xl border border-white/10">
                <div className="text-[10px] text-rose-200 uppercase font-semibold">Mijozlar</div>
                <div className="text-sm sm:text-base font-bold font-mono text-white">
                  {clientStats.filteredClientsCount} / {clientStats.totalClients} ta
                </div>
              </div>
              <div className="bg-white/10 backdrop-blur-xs px-3 py-1.5 rounded-xl border border-white/10">
                <div className="text-[10px] text-rose-200 uppercase font-semibold">Jami qarz</div>
                <div className="text-sm sm:text-base font-bold font-mono text-rose-300">
                  {formatMoney(clientStats.totalDebt)}
                </div>
              </div>
              <div className="bg-white/10 backdrop-blur-xs px-3 py-1.5 rounded-xl border border-white/10">
                <div className="text-[10px] text-rose-200 uppercase font-semibold">Jami haqdorlik</div>
                <div className="text-sm sm:text-base font-bold font-mono text-emerald-300">
                  {formatMoney(clientStats.totalAdvance)}
                </div>
              </div>

              <button
                type="button"
                onClick={handleExportClientsExcel}
                disabled={isExportingClients || filteredAnnualClients.length === 0}
                className="flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 disabled:opacity-50 text-white px-3.5 py-2 rounded-xl text-xs sm:text-sm font-bold shadow-xs transition min-h-[40px] cursor-pointer shrink-0"
              >
                <Download className={`w-4 h-4 ${isExportingClients ? 'animate-bounce' : ''}`} />
                <span>{isExportingClients ? "Yuklanmoqda..." : "2-Blok Excel (.xlsx)"}</span>
              </button>
            </div>
          </div>

          {/* 2-BLOK FILTRLAR PANELI */}
          <div className="p-4 bg-neutral-50/80 border-b border-neutral-200/80 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
              {/* 1. Qidiruv */}
              <div className="relative lg:col-span-2">
                <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
                <input
                  type="text"
                  placeholder="Mijoz ismi, telefon, manzil bo'yicha qidirish..."
                  value={clientSearch}
                  onChange={(e) => setClientSearch(e.target.value)}
                  className="w-full pl-9 pr-3 py-2 text-xs bg-white rounded-xl border border-neutral-300 focus:border-rose-500 outline-none transition"
                />
              </div>

              {/* 2. Viloyat filtri */}
              <div>
                <select
                  value={selectedRegion}
                  onChange={(e) => {
                    setSelectedRegion(e.target.value);
                    setSelectedDistrict('all');
                  }}
                  className="w-full px-3 py-2 text-xs font-semibold bg-white rounded-xl border border-neutral-300 focus:border-rose-500 outline-none cursor-pointer"
                >
                  <option value="all">Barcha viloyatlar ({uniqueRegions.length})</option>
                  {uniqueRegions.map((reg) => (
                    <option key={reg} value={reg}>
                      Viloyat: {reg}
                    </option>
                  ))}
                </select>
              </div>

              {/* 3. Tuman filtri */}
              <div>
                <select
                  value={selectedDistrict}
                  onChange={(e) => setSelectedDistrict(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-semibold bg-white rounded-xl border border-neutral-300 focus:border-rose-500 outline-none cursor-pointer"
                >
                  <option value="all">Barcha tumanlar ({uniqueDistricts.length})</option>
                  {uniqueDistricts.map((dist) => (
                    <option key={dist} value={dist}>
                      Tuman: {dist}
                    </option>
                  ))}
                </select>
              </div>

              {/* 4. Yil va Oy filtri */}
              <div className="flex items-center gap-1.5">
                <select
                  value={selectedYear}
                  onChange={(e) => setSelectedYear(Number(e.target.value))}
                  className="w-24 px-2.5 py-2 text-xs font-bold bg-white rounded-xl border border-neutral-300 focus:border-rose-500 outline-none cursor-pointer"
                  title="Tahlil yili"
                >
                  <option value={2025}>2025-yil</option>
                  <option value={2026}>2026-yil</option>
                  <option value={2027}>2027-yil</option>
                </select>

                <select
                  value={selectedClientMonth}
                  onChange={(e) =>
                    setSelectedClientMonth(e.target.value === 'all' ? 'all' : Number(e.target.value))
                  }
                  className="flex-1 px-2.5 py-2 text-xs font-semibold bg-white rounded-xl border border-neutral-300 focus:border-rose-500 outline-none cursor-pointer"
                  title="Oy bo'yicha filtr"
                >
                  <option value="all">Barcha 12 oy</option>
                  {MONTH_NAMES.map((mName, idx) => (
                    <option key={mName} value={idx + 1}>
                      {idx + 1}-oy: {mName}
                    </option>
                  ))}
                </select>
              </div>

              {/* 5. Saralash */}
              <div>
                <select
                  value={clientSortMode}
                  onChange={(e) => setClientSortMode(e.target.value as ClientSortMode)}
                  className="w-full px-3 py-2 text-xs font-semibold bg-white rounded-xl border border-neutral-300 focus:border-rose-500 outline-none cursor-pointer text-neutral-900"
                >
                  <option value="debt_desc">Qarz: Ko'pdan kamga</option>
                  <option value="debt_asc">Qarz: Kamdan ko'pga</option>
                  <option value="adv_desc">Haqdorlik: Ko'pdan kamga</option>
                  <option value="adv_asc">Haqdorlik: Kamdan ko'pga</option>
                  <option value="name_asc">Mijoz ismi (A-Z)</option>
                </select>
              </div>
            </div>

            {/* Ikkinchi qator filtrlar: Balans holati, Kiritgan xodim, Min/Max qarz summasi, Tozalash */}
            <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-neutral-200/70 text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-bold text-neutral-500 uppercase mr-1">
                  Balans holati:
                </span>
                <button
                  type="button"
                  onClick={() => setClientBalanceFilter('all')}
                  className={`px-3 py-1.5 rounded-lg font-semibold transition cursor-pointer ${
                    clientBalanceFilter === 'all'
                      ? 'bg-rose-700 text-white shadow-2xs'
                      : 'bg-white text-neutral-700 hover:bg-neutral-100 border border-neutral-200'
                  }`}
                >
                  Barchasi ({internalClients.length})
                </button>
                <button
                  type="button"
                  onClick={() => setClientBalanceFilter('debtors')}
                  className={`px-3 py-1.5 rounded-lg font-semibold transition cursor-pointer ${
                    clientBalanceFilter === 'debtors'
                      ? 'bg-rose-700 text-white shadow-2xs'
                      : 'bg-rose-50 text-rose-800 hover:bg-rose-100 border border-rose-200'
                  }`}
                >
                  Faqat qarzdorlar ({globalClientBalanceCounts.debtors})
                </button>
                <button
                  type="button"
                  onClick={() => setClientBalanceFilter('creditors')}
                  className={`px-3 py-1.5 rounded-lg font-semibold transition cursor-pointer ${
                    clientBalanceFilter === 'creditors'
                      ? 'bg-emerald-700 text-white shadow-2xs'
                      : 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100 border border-emerald-200'
                  }`}
                >
                  Faqat haqdorlar ({globalClientBalanceCounts.creditors})
                </button>
                <button
                  type="button"
                  onClick={() => setClientBalanceFilter('zero')}
                  className={`px-3 py-1.5 rounded-lg font-semibold transition cursor-pointer ${
                    clientBalanceFilter === 'zero'
                      ? 'bg-neutral-800 text-white shadow-2xs'
                      : 'bg-white text-neutral-700 hover:bg-neutral-100 border border-neutral-200'
                  }`}
                >
                  Qarz va haqsiz mijozlar ({globalClientBalanceCounts.zero})
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {/* Kiritgan xodim filtri */}
                <select
                  value={selectedClientCreator}
                  onChange={(e) => setSelectedClientCreator(e.target.value)}
                  className="px-2.5 py-1.5 text-xs font-semibold bg-white rounded-lg border border-neutral-300 focus:border-rose-500 outline-none cursor-pointer"
                >
                  <option value="all">Barcha kirituvchilar</option>
                  {uniqueClientCreators.map((cr) => (
                    <option key={cr} value={cr}>
                      Kiritgan: {cr}
                    </option>
                  ))}
                </select>

                {/* Qarz summasi oralig'i (Min / Max USD) */}
                <div className="flex items-center gap-1 bg-white px-2.5 py-1 rounded-lg border border-neutral-300">
                  <span className="text-[10px] font-bold text-neutral-500 uppercase">Qarz ($):</span>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    placeholder="Min"
                    value={minDebtFilter}
                    onChange={(e) =>
                      setMinDebtFilter(
                        sanitizeDecimalInputStr(e.target.value, { max: 1_000_000_000, maxDecimals: 2 })
                      )
                    }
                    className="w-16 text-xs font-mono outline-none bg-transparent text-neutral-900"
                  />
                  <span className="text-neutral-300">-</span>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    placeholder="Max"
                    value={maxDebtFilter}
                    onChange={(e) =>
                      setMaxDebtFilter(
                        sanitizeDecimalInputStr(e.target.value, { max: 1_000_000_000, maxDecimals: 2 })
                      )
                    }
                    className="w-16 text-xs font-mono outline-none bg-transparent text-neutral-900"
                  />
                </div>

                {isBlock2FilterActive && (
                  <button
                    type="button"
                    onClick={resetBlock2Filters}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-neutral-900 hover:bg-neutral-800 text-white font-bold text-xs transition cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Filtrlarni tozalash</span>
                  </button>
                )}
              </div>
            </div>

            {/* Uchinchi qator filtrlar: Qaysidir kun yoki muddat oralig'ini tanlash */}
            <div className="p-2.5 rounded-2xl bg-white border border-rose-200/80 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-bold text-rose-900 flex items-center gap-1 mr-1">
                  <Calendar className="w-3.5 h-3.5 text-rose-700" />
                  <span>Muddat oralig'i bo'yicha qarz / haqdorlik:</span>
                </span>
                <button
                  type="button"
                  onClick={() => applyB2QuickDate('all')}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                    !isB2DateActive
                      ? 'bg-neutral-900 text-white'
                      : 'bg-neutral-100 text-neutral-700 hover:bg-neutral-200'
                  }`}
                >
                  Hozirgi (Barcha vaqt)
                </button>
                <button
                  type="button"
                  onClick={() => applyB2QuickDate('today')}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-rose-50 text-rose-900 hover:bg-rose-100 border border-rose-200 transition cursor-pointer"
                >
                  Bugun
                </button>
                <button
                  type="button"
                  onClick={() => applyB2QuickDate('yesterday')}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-neutral-100 text-neutral-700 hover:bg-neutral-200 transition cursor-pointer"
                >
                  Kecha
                </button>
                <button
                  type="button"
                  onClick={() => applyB2QuickDate('thisMonth')}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-neutral-100 text-neutral-700 hover:bg-neutral-200 transition cursor-pointer"
                >
                  Shu oy
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1 bg-rose-50/60 px-2 py-1 rounded-xl border border-rose-200">
                  <span className="text-[10px] font-bold text-rose-900">Aniq kun:</span>
                  <input
                    type="date"
                    value={b2StartDate && b2StartDate === b2EndDate ? b2StartDate : ''}
                    onChange={(e) => {
                      const v = e.target.value;
                      setB2StartDate(v);
                      setB2EndDate(v);
                    }}
                    className="text-xs font-mono bg-white px-2 py-0.5 rounded-lg border border-rose-200 outline-none"
                  />
                </div>

                <div className="flex items-center gap-1.5 bg-neutral-50 px-2.5 py-1 rounded-xl border border-neutral-200">
                  <span className="text-[10px] font-bold text-neutral-600">Dan:</span>
                  <input
                    type="date"
                    value={b2StartDate}
                    onChange={(e) => setB2StartDate(e.target.value)}
                    className="text-xs font-mono bg-white px-2 py-0.5 rounded-lg border border-neutral-200 outline-none"
                  />
                  <span className="text-[10px] font-bold text-neutral-600">Gacha:</span>
                  <input
                    type="date"
                    value={b2EndDate}
                    onChange={(e) => setB2EndDate(e.target.value)}
                    className="text-xs font-mono bg-white px-2 py-0.5 rounded-lg border border-neutral-200 outline-none"
                  />
                </div>

                {isB2DateActive && (
                  <select
                    value={b2DateCalcMode}
                    onChange={(e) => setB2DateCalcMode(e.target.value as 'snapshot' | 'period_activity')}
                    className="px-2.5 py-1 rounded-xl text-[11px] font-bold bg-rose-700 text-white outline-none cursor-pointer"
                  >
                    <option value="snapshot">Sana yakunidagi qoldiq (Qarz / Haq)</option>
                    <option value="period_activity">Faqat shu muddatdagi harakat</option>
                  </select>
                )}
              </div>
            </div>
          </div>

          {/* 2-BLOK XULOSAVIY TAHLILLAR PANELI */}
          <div
            className={`p-4 border-b transition ${
              isBlock2FilterActive
                ? 'bg-gradient-to-r from-rose-50/80 via-white to-emerald-50/50 border-rose-200'
                : 'bg-white border-neutral-200/80'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2 flex-wrap">
                <span
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold uppercase tracking-wider ${
                    isBlock2FilterActive ? 'bg-rose-700 text-white' : 'bg-neutral-800 text-white'
                  }`}
                >
                  {isBlock2FilterActive
                    ? "2-Blok: Filtr bo'yicha xulosaviy tahlil"
                    : "2-Blok: Umumiy xulosaviy tahlil"}
                </span>
                <span className="text-xs font-semibold text-neutral-600">
                  Tanlangan mijozlar:{' '}
                  <strong className="text-neutral-900">{clientStats.filteredClientsCount} ta</strong>{' '}
                  (umumiy bazadan{' '}
                  {clientStats.totalClients > 0
                    ? Math.round((clientStats.filteredClientsCount / clientStats.totalClients) * 100)
                    : 0}
                  %)
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                {clientStats.maxDebtor && (
                  <span className="px-2.5 py-1 rounded-lg bg-rose-50 border border-rose-200 text-rose-900 font-medium">
                    Eng yuqori qarz:{' '}
                    <strong>{clientStats.maxDebtor.client.name}</strong> (
                    <span className="font-mono font-bold text-rose-700">
                      {formatMoney(clientStats.maxDebtor.currentDebt)}
                    </span>
                    )
                  </span>
                )}
                {clientStats.topRegion && (
                  <span className="px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-950 font-medium">
                    Top qarzdor hudud:{' '}
                    <strong>{clientStats.topRegion.region}</strong> (
                    <span className="font-mono font-bold text-amber-900">
                      {formatMoney(clientStats.topRegion.debt)}
                    </span>{' '}
                    • {clientStats.topRegion.count} ta mijoz)
                  </span>
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
              {/* 1. Mijozlar tarkibi */}
              <div className="p-3 rounded-xl bg-neutral-50 border border-neutral-200/90">
                <div className="text-[10px] font-bold uppercase text-neutral-500">
                  Mijozlar tarkibi
                </div>
                <div className="text-base sm:text-lg font-extrabold font-mono text-neutral-900 mt-0.5">
                  {clientStats.filteredClientsCount} ta mijoz
                </div>
                <div className="text-[10px] text-neutral-600 mt-0.5">
                  Qarzdor: {clientStats.debtorsCount} • Haqdor: {clientStats.creditorsCount} • Qarz va haqsiz: {clientStats.zeroCount}
                </div>
              </div>

              {/* 2. Jami qarzdorlik tahlili */}
              <div className="p-3 rounded-xl bg-rose-50/90 border border-rose-200">
                <div className="text-[10px] font-bold uppercase text-rose-800">
                  Xulosaviy jami qarz
                </div>
                <div className="text-base sm:text-lg font-extrabold font-mono text-rose-700 mt-0.5">
                  {formatMoney(clientStats.totalDebt)}
                </div>
                <div className="text-[10px] text-rose-900/80 mt-0.5">
                  {clientStats.debtorsCount} ta qarzdor ({clientStats.filteredClientsCount > 0 ? Math.round((clientStats.debtorsCount / clientStats.filteredClientsCount) * 100) : 0}%)
                </div>
              </div>

              {/* 3. O'rtacha qarzdorlik */}
              <div className="p-3 rounded-xl bg-amber-50/80 border border-amber-200">
                <div className="text-[10px] font-bold uppercase text-amber-900">
                  O'rtacha qarzdorlik
                </div>
                <div className="text-base sm:text-lg font-extrabold font-mono text-neutral-900 mt-0.5">
                  {formatMoney(Math.round(clientStats.avgDebtPerDebtor))}
                </div>
                <div className="text-[10px] text-amber-900/80 mt-0.5">
                  Har bir qarzdor mijoz hisobiga
                </div>
              </div>

              {/* 4. Jami haqdorlik tahlili */}
              <div className="p-3 rounded-xl bg-emerald-50/90 border border-emerald-200">
                <div className="text-[10px] font-bold uppercase text-emerald-800">
                  Xulosaviy jami haqdorlik
                </div>
                <div className="text-base sm:text-lg font-extrabold font-mono text-emerald-700 mt-0.5">
                  {formatMoney(clientStats.totalAdvance)}
                </div>
                <div className="text-[10px] text-emerald-900/80 mt-0.5">
                  {clientStats.creditorsCount} ta haqdor (o'rtacha {formatMoney(Math.round(clientStats.avgAdvancePerCreditor))})
                </div>
              </div>

              {/* 5. Sof balans (Qarz - Haqdorlik) */}
              <div className="p-3 rounded-xl bg-neutral-900 text-white border border-neutral-800 col-span-2 sm:col-span-1">
                <div className="text-[10px] font-bold uppercase text-neutral-400">
                  Sof balans (Qarz − Haq)
                </div>
                <div
                  className={`text-base sm:text-lg font-extrabold font-mono mt-0.5 ${
                    clientStats.netBalance >= 0 ? 'text-rose-300' : 'text-emerald-300'
                  }`}
                >
                  {formatMoney(Math.abs(clientStats.netBalance))}
                </div>
                <div className="text-[10px] text-neutral-300 mt-0.5">
                  {clientStats.netBalance >= 0 ? 'Sof undiriladigan qarz' : 'Sof mijoz haqdorligi'}
                </div>
              </div>
            </div>
          </div>

          {filteredAnnualClients.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <div className="text-sm font-bold text-neutral-800">
                Tanlangan filtrlar bo'yicha mijozlar topilmadi
              </div>
              <p className="text-xs text-neutral-500">
                Qidiruv so'zini yoki filtr shartlarini o'zgartirib ko'ring.
              </p>
              {isBlock2FilterActive && (
                <button
                  type="button"
                  onClick={resetBlock2Filters}
                  className="mt-2 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-700 hover:bg-rose-800 text-white text-xs font-bold transition cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Filtrlarni tozalash</span>
                </button>
              )}
            </div>
          ) : (
            <div>
              <StickyTableWrapper maxHeightClassName="max-h-[68dvh] sm:max-h-[74vh]">
                <table className="w-full text-left text-xs whitespace-nowrap border-collapse">
                  <thead className="bg-rose-50 text-neutral-800 font-bold uppercase tracking-wider text-[11px] sticky top-0 z-20 border-b border-rose-200">
                    <tr>
                      <th
                        rowSpan={2}
                        className="py-3 px-2 w-[36px] min-w-[36px] max-w-[36px] sm:w-[38px] sm:min-w-[38px] sm:max-w-[38px] text-center border-b border-r border-rose-200 bg-rose-50 sm:sticky sm:left-0 sm:z-30"
                      >
                        #
                      </th>
                      <th
                        rowSpan={2}
                        className="py-3 px-2.5 sm:px-3 w-[130px] min-w-[130px] max-w-[130px] sm:w-[195px] sm:min-w-[195px] sm:max-w-[195px] border-b border-r border-rose-200 bg-rose-50 sticky left-0 sm:left-[38px] z-30 shadow-[2px_0_5px_-2px_rgba(0,0,0,0.22)] sm:shadow-none"
                      >
                        Mijoz nomi
                      </th>
                      <th
                        rowSpan={2}
                        className="py-3 px-3 w-[105px] min-w-[105px] max-w-[105px] sm:w-[130px] sm:min-w-[130px] sm:max-w-[130px] text-right bg-rose-100 text-rose-950 border-b border-r-2 border-rose-200 sm:sticky sm:left-[233px] sm:z-30 sm:shadow-[3px_0_6px_-2px_rgba(0,0,0,0.08)]"
                      >
                        Hozirgi qarz
                      </th>
                      <th rowSpan={2} className="py-3 px-3 min-w-[120px] border-b border-rose-200 bg-rose-50">
                        Telefon
                      </th>
                      <th rowSpan={2} className="py-3 px-3 min-w-[140px] border-b border-rose-200 bg-rose-50">
                        Hudud
                      </th>
                      <th rowSpan={2} className="py-3 px-3.5 text-right bg-emerald-100 text-emerald-950 min-w-[125px] border-b border-rose-200">
                        Hozirgi haqdorlik
                      </th>
                      {MONTH_NAMES.map((name, idx) => (
                        <th
                          key={name}
                          colSpan={2}
                          className={`py-2 px-2.5 text-center border-l-2 border-b border-rose-200 font-bold ${
                            selectedClientMonth === idx + 1
                              ? 'bg-rose-700 text-white'
                              : 'bg-rose-100 text-neutral-900'
                          }`}
                        >
                          {name} ({selectedYear})
                        </th>
                      ))}
                    </tr>
                    <tr className="bg-rose-50 text-[10px] text-neutral-600 font-bold">
                      {MONTH_NAMES.map((name) => (
                        <React.Fragment key={name}>
                          <th className="py-1.5 px-2 text-right border-l-2 border-rose-200 text-rose-900 bg-rose-50 min-w-[120px]">
                            Qarzga mahsulot
                          </th>
                          <th className="py-1.5 px-2 text-right border-l border-rose-100 text-emerald-900 bg-emerald-50 min-w-[145px]">
                            To&apos;lov
                          </th>
                        </React.Fragment>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black">
                    {visibleBlock2Clients.map((item, index) => {
                      const globalIndex =
                        block2PageSize === 'all' ? index : (safeBlock2Page - 1) * block2PageSize + index;
                      const c = item.client;
                      const location = [c.region, c.district].filter(Boolean).join(', ') || c.address || '-';
                      const isOdd = index % 2 === 1;
                      const stickyRowBg = isOdd ? 'bg-neutral-50' : 'bg-white';
                      const stickyDebtBg = 'bg-rose-50';

                      return (
                        <tr
                          key={c.id}
                          className={`${isOdd ? 'bg-neutral-50/70' : 'bg-white'} border-b border-black`}
                        >
                          <td
                            className={`py-2.5 px-2 w-[36px] min-w-[36px] max-w-[36px] sm:w-[38px] sm:min-w-[38px] sm:max-w-[38px] text-center font-mono text-neutral-400 border-r border-neutral-200 border-b border-black sm:sticky sm:left-0 sm:z-10 ${stickyRowBg}`}
                          >
                            {globalIndex + 1}
                          </td>
                          <td
                            className={`py-2.5 px-2.5 sm:px-3 w-[130px] min-w-[130px] max-w-[130px] sm:w-[195px] sm:min-w-[195px] sm:max-w-[195px] font-bold text-neutral-900 border-r border-neutral-200 border-b border-black sticky left-0 sm:left-[38px] z-10 overflow-hidden shadow-[2px_0_5px_-2px_rgba(0,0,0,0.16)] sm:shadow-none ${stickyRowBg}`}
                          >
                            <div className="truncate" title={c.name}>{c.name}</div>
                          </td>
                          <td
                            className={`py-2.5 px-3 w-[105px] min-w-[105px] max-w-[105px] sm:w-[130px] sm:min-w-[130px] sm:max-w-[130px] text-right font-mono font-bold border-r-2 border-rose-200 border-b border-black sm:sticky sm:left-[233px] sm:z-10 sm:shadow-[3px_0_6px_-2px_rgba(0,0,0,0.08)] ${stickyDebtBg}`}
                          >
                            {item.currentDebt > 0 ? (
                              <span className="text-rose-700 font-extrabold">{formatMoney(item.currentDebt)}</span>
                            ) : (
                              <span className="text-neutral-400">-</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 font-mono text-neutral-600 border-b border-black">{c.phone}</td>
                          <td className="py-2.5 px-3 text-neutral-700 truncate max-w-[140px] border-b border-black">{location}</td>
                          <td className="py-2.5 px-3.5 text-right font-mono font-bold bg-emerald-50/40 border-b border-black">
                            {item.currentAdvance > 0 ? (
                              <span className="text-emerald-700 font-extrabold">{formatMoney(item.currentAdvance)}</span>
                            ) : '-'}
                          </td>
                          {item.months.map((m) => {
                            const hasCredit = m.creditProductSum > 0;
                            const hasPayment =
                              m.totalPaymentCombined > 0 ||
                              (m.paymentDetails && m.paymentDetails.length > 0);

                            return (
                              <React.Fragment key={m.month}>
                                <td
                                  className={`py-2 px-2 text-right font-mono text-[11px] border-l-2 border-neutral-200 border-b border-black align-middle ${
                                    selectedClientMonth === m.month ? 'bg-rose-50/70' : ''
                                  }`}
                                >
                                  {hasCredit ? (
                                    <span className="text-rose-700 font-extrabold">
                                      {formatMoney(m.creditProductSum)}
                                    </span>
                                  ) : (
                                    <span className="text-neutral-300">-</span>
                                  )}
                                </td>
                                <td
                                  className={`py-2 px-2 text-right font-mono text-[11px] border-l border-neutral-150 border-b border-black align-middle ${
                                    selectedClientMonth === m.month ? 'bg-emerald-50/70' : ''
                                  }`}
                                >
                                  {hasPayment ? (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setSelectedB2PaymentDetail({
                                          client: c,
                                          monthNumber: m.month,
                                          monthName: m.monthName,
                                          months: item.months,
                                        })
                                      }
                                      className="w-full text-right group rounded-lg px-1.5 py-0.5 hover:bg-emerald-100/80 transition cursor-pointer"
                                      title="Qaysi kunlari to'lov qilinganini batafsil ko'rish uchun bosing"
                                    >
                                      <span className="text-emerald-700 font-extrabold group-hover:underline decoration-emerald-500 underline-offset-2">
                                        {formatMoney(m.totalPaymentCombined)}
                                      </span>
                                    </button>
                                  ) : (
                                    <span className="text-neutral-300">-</span>
                                  )}
                                </td>
                              </React.Fragment>
                            );
                          })}
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot className="bg-rose-100 border-t-2 border-rose-300 text-neutral-900 font-extrabold text-xs sticky bottom-0 z-20">
                    <tr>
                      <td className="py-3 px-1 bg-rose-100 border-r border-rose-200 sm:sticky sm:left-0 sm:z-30" />
                      <td className="py-3 px-2.5 sm:px-3 uppercase tracking-wide text-rose-950 bg-rose-100 border-r border-rose-200 sticky left-0 sm:left-[38px] z-30 shadow-[2px_0_5px_-2px_rgba(0,0,0,0.22)] sm:shadow-none">
                        <div className="truncate max-w-[120px] sm:max-w-[180px]">
                          JAMI ({clientStats.filteredClientsCount})
                        </div>
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-rose-900 bg-rose-200 border-r-2 border-rose-300 sm:sticky sm:left-[233px] sm:z-30 sm:shadow-[3px_0_6px_-2px_rgba(0,0,0,0.08)]">
                        {formatMoney(clientStats.totalDebt)}
                      </td>
                      <td colSpan={2} className="py-3 px-3 bg-rose-100 text-[10px] text-rose-900 font-semibold">
                        Qarzdor: {clientStats.debtorsCount} • Haqdor: {clientStats.creditorsCount}
                      </td>
                      <td className="py-3 px-3.5 text-right font-mono text-emerald-900 bg-emerald-200">
                        {formatMoney(clientStats.totalAdvance)}
                      </td>
                      {clientStats.monthlyTotals.map((mt) => (
                        <React.Fragment key={mt.month}>
                          <td className="py-2.5 px-2 text-right font-mono text-[11px] border-l-2 border-rose-300 text-rose-900 bg-rose-100">
                            {mt.creditProductSum > 0 ? (
                              <span>{formatMoney(mt.creditProductSum)}</span>
                            ) : '-'}
                          </td>
                          <td className="py-2.5 px-2 text-right font-mono text-[11px] border-l border-rose-200 text-emerald-900 bg-emerald-100">
                            {mt.totalPaymentCombined > 0 ? (
                              <span>{formatMoney(mt.totalPaymentCombined)}</span>
                            ) : '-'}
                          </td>
                        </React.Fragment>
                      ))}
                    </tr>
                  </tfoot>
                </table>
              </StickyTableWrapper>
              {filteredAnnualClients.length > 25 && (
                <div className="px-4 py-3 bg-neutral-50 border-t border-neutral-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 text-neutral-600">
                    <span>Sahifada:</span>
                    <select
                      value={block2PageSize}
                      onChange={(e) => setBlock2PageSize(e.target.value === 'all' ? 'all' : Number(e.target.value))}
                      className="px-2 py-1 rounded-lg border border-neutral-300 bg-white font-bold text-neutral-900 outline-none cursor-pointer"
                    >
                      <option value={50}>50 ta</option>
                      <option value={100}>100 ta</option>
                      <option value={250}>250 ta</option>
                      <option value="all">Barchasi ({filteredAnnualClients.length} ta)</option>
                    </select>
                  </div>
                  {block2PageSize !== 'all' && block2TotalPages > 1 && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={safeBlock2Page <= 1}
                        onClick={() => setBlock2Page((p) => Math.max(1, p - 1))}
                        className="px-2.5 py-1 rounded-lg border border-neutral-300 bg-white hover:bg-neutral-100 disabled:opacity-40 font-semibold cursor-pointer"
                      >
                        Oldingi
                      </button>
                      <span className="px-2.5 py-1 rounded-lg bg-rose-50 border border-rose-200 text-rose-900 font-mono font-bold">
                        {safeBlock2Page} / {block2TotalPages}
                      </span>
                      <button
                        type="button"
                        disabled={safeBlock2Page >= block2TotalPages}
                        onClick={() => setBlock2Page((p) => Math.min(block2TotalPages, p + 1))}
                        className="px-2.5 py-1 rounded-lg border border-neutral-300 bg-white hover:bg-neutral-100 disabled:opacity-40 font-semibold cursor-pointer"
                      >
                        Keyingi
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ========================================================= */}
      {/* 3-BLOK: BERILGAN MAHSULOTLAR (QARZGA VA QARZSIZ)          */}
      {/* ========================================================= */}
      {effectiveBlockView === 'block3' && (
        <div className="bg-white rounded-3xl border border-rose-100 shadow-xs overflow-hidden">
          <div className="p-4 sm:p-6 bg-gradient-to-r from-neutral-900 via-rose-950 to-neutral-900 text-white flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 mb-1">
                <div className="w-8 h-8 rounded-xl bg-rose-600 text-white flex items-center justify-center shadow-xs">
                  <ShoppingBag className="w-4 h-4" />
                </div>
                <h2 className="text-base sm:text-xl font-bold font-display tracking-tight text-white">
                  3-Blok: Mijozlarga berilgan mahsulotlar 1 yillik tahlili
                </h2>
              </div>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <div className="bg-white/10 backdrop-blur-xs px-3 py-1.5 rounded-xl border border-white/10">
                <div className="text-[10px] text-rose-300 uppercase font-semibold">Qarzga berilgan</div>
                <div className="text-sm sm:text-base font-bold font-mono text-rose-300">
                  {formatMoney(delivStats.grandCreditSum)}
                </div>
              </div>

              <div className="bg-white/10 backdrop-blur-xs px-3 py-1.5 rounded-xl border border-white/10">
                <div className="text-[10px] text-emerald-300 uppercase font-semibold">Qarzsiz berilgan</div>
                <div className="text-sm sm:text-base font-bold font-mono text-emerald-300">
                  {formatMoney(delivStats.grandPaidSum)}
                </div>
              </div>

              <div className="bg-white/10 backdrop-blur-xs px-3 py-1.5 rounded-xl border border-sky-400/25">
                <div className="text-[10px] text-sky-300 uppercase font-semibold">Eski qarz to'lovi</div>
                <div className="text-sm sm:text-base font-bold font-mono text-sky-300">
                  {formatMoney(delivStats.grandDebtPaymentSum)}
                </div>
              </div>

              <button
                type="button"
                onClick={handleExportDeliveryExcel}
                disabled={isExportingDelivery || filteredDeliveryClients.length === 0}
                className="flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 disabled:opacity-50 text-white px-3.5 py-2 rounded-xl text-xs sm:text-sm font-bold shadow-xs transition min-h-[40px] cursor-pointer shrink-0"
              >
                <Download className={`w-4 h-4 ${isExportingDelivery ? 'animate-bounce' : ''}`} />
                <span>{isExportingDelivery ? "Yuklanmoqda..." : "3-Blok Excel (.xlsx)"}</span>
              </button>
            </div>
          </div>

          <div>
            <StickyTableWrapper>
              <table className="w-full text-left text-xs whitespace-nowrap border-collapse">
                <thead className="bg-rose-50 text-neutral-800 font-bold uppercase tracking-wider text-[11px] sticky top-0 z-20 border-b border-rose-200">
                  <tr>
                    <th
                      rowSpan={2}
                      className="py-3 px-2 w-[38px] min-w-[38px] max-w-[38px] text-center border-b border-r border-rose-200 bg-rose-50 sticky left-0 z-30"
                    >
                      #
                    </th>
                    <th
                      rowSpan={2}
                      className="py-3 px-3 w-[165px] min-w-[165px] max-w-[165px] sm:w-[215px] sm:min-w-[215px] sm:max-w-[215px] border-b border-r-2 border-rose-200 bg-rose-50 sticky left-[38px] z-30 shadow-[3px_0_6px_-2px_rgba(0,0,0,0.08)]"
                    >
                      Mijoz nomi
                    </th>
                    <th rowSpan={2} className="py-3 px-3 text-right bg-rose-100 text-rose-950 min-w-[125px] border-b border-rose-200">
                      Jami qarzga
                    </th>
                    <th rowSpan={2} className="py-3 px-3 text-right bg-emerald-100 text-emerald-950 min-w-[125px] border-b border-rose-200">
                      Jami qarzsiz
                    </th>
                    <th rowSpan={2} className="py-3 px-3 text-right bg-blue-100 text-blue-950 min-w-[130px] border-b border-rose-200">
                      Jami eski qarzga
                    </th>
                    {MONTH_NAMES.map((name) => (
                      <th key={name} colSpan={3} className="py-2 px-2.5 text-center border-l-2 border-b border-rose-200 bg-rose-100 text-neutral-900 font-bold">
                        {name} ({delivYear})
                      </th>
                    ))}
                  </tr>
                  <tr className="bg-rose-50 text-[10px] text-neutral-600 font-bold">
                    {MONTH_NAMES.map((name) => (
                      <React.Fragment key={name}>
                        <th className="py-1.5 px-2 text-right border-l-2 border-rose-200 text-rose-800 bg-rose-50 min-w-[110px]">
                          Qarzga berilgan
                        </th>
                        <th className="py-1.5 px-2 text-right border-l border-rose-100 text-emerald-800 bg-emerald-50 min-w-[110px]">
                          Qarzsiz berilgan
                        </th>
                        <th className="py-1.5 px-2 text-right border-l border-rose-100 text-blue-800 bg-blue-50 min-w-[110px]">
                          Eski qarzga
                        </th>
                      </React.Fragment>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-black">
                  {visibleBlock3Clients.map((item, index) => {
                    const globalIndex =
                      block3PageSize === 'all' ? index : (safeBlock3Page - 1) * block3PageSize + index;
                    const c = item.client;
                    const itemDebtPay = item.totalDebtPaymentSum || 0;
                    const isOdd = index % 2 === 1;
                    const stickyRowBg = isOdd ? 'bg-neutral-50' : 'bg-white';

                    return (
                      <tr
                        key={c.id}
                        className={`${isOdd ? 'bg-neutral-50/70' : 'bg-white'} border-b border-black`}
                      >
                        <td
                          className={`py-2.5 px-2 w-[38px] min-w-[38px] max-w-[38px] text-center font-mono text-neutral-400 border-r border-neutral-200 border-b border-black sticky left-0 z-10 ${stickyRowBg}`}
                        >
                          {globalIndex + 1}
                        </td>
                        <td
                          className={`py-2.5 px-3 w-[165px] min-w-[165px] max-w-[165px] sm:w-[215px] sm:min-w-[215px] sm:max-w-[215px] font-bold text-neutral-900 border-r-2 border-rose-200 border-b border-black sticky left-[38px] z-10 overflow-hidden shadow-[3px_0_6px_-2px_rgba(0,0,0,0.08)] ${stickyRowBg}`}
                        >
                          <div className="truncate" title={c.name}>{c.name}</div>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-bold bg-rose-50/40 align-middle border-b border-black">
                          {item.totalDeliveredCreditSum > 0 ? (
                            <span className="text-rose-700 font-extrabold">{formatMoney(item.totalDeliveredCreditSum)}</span>
                          ) : (
                            <span className="text-neutral-300">-</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-bold bg-emerald-50/40 align-middle border-b border-black">
                          {item.totalDeliveredPaidSum > 0 ? (
                            <span className="text-emerald-700 font-extrabold">{formatMoney(item.totalDeliveredPaidSum)}</span>
                          ) : (
                            <span className="text-neutral-300">-</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-bold bg-blue-50/40 align-middle border-b border-black">
                          {itemDebtPay > 0 ? (
                            <span className="text-blue-700 font-extrabold">{formatMoney(itemDebtPay)}</span>
                          ) : (
                            <span className="text-neutral-300">-</span>
                          )}
                        </td>
                        {item.months.map((m) => {
                          const hasCredit = m.onCredit.totalSum > 0 || (m.onCredit.items && m.onCredit.items.length > 0);
                          const hasPaid = m.paid.totalSum > 0 || (m.paid.items && m.paid.items.length > 0);
                          const mDebtPay = m.debtPaymentSum || 0;
                          const hasDebtPay = mDebtPay > 0 || (m.debtPayments && m.debtPayments.length > 0);

                          return (
                            <React.Fragment key={m.month}>
                              <td className="py-2 px-2 border-l-2 border-neutral-200 border-b border-black text-right align-middle">
                                {hasCredit ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setSelectedB3CellDetail({
                                        client: c,
                                        monthNumber: m.month,
                                        monthName: m.monthName,
                                        mode: 'credit',
                                        monthData: m,
                                      })
                                    }
                                    className="w-full text-right rounded-lg px-1.5 py-0.5 hover:bg-rose-100/80 transition cursor-pointer group"
                                    title="Qarzga berilgan mahsulotlarni ko'rish uchun bosing"
                                  >
                                    <span className="font-mono font-extrabold text-[11px] text-rose-700 group-hover:underline decoration-rose-500 underline-offset-2">
                                      {formatMoney(m.onCredit.totalSum)}
                                    </span>
                                  </button>
                                ) : (
                                  <span className="text-neutral-300">-</span>
                                )}
                              </td>
                              <td className="py-2 px-2 border-l border-neutral-200 border-b border-black text-right align-middle">
                                {hasPaid ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setSelectedB3CellDetail({
                                        client: c,
                                        monthNumber: m.month,
                                        monthName: m.monthName,
                                        mode: 'paid',
                                        monthData: m,
                                      })
                                    }
                                    className="w-full text-right rounded-lg px-1.5 py-0.5 hover:bg-emerald-100/80 transition cursor-pointer group"
                                    title="Qarzsiz berilgan mahsulotlarni ko'rish uchun bosing"
                                  >
                                    <span className="font-mono font-extrabold text-[11px] text-emerald-700 group-hover:underline decoration-emerald-500 underline-offset-2">
                                      {formatMoney(m.paid.totalSum)}
                                    </span>
                                  </button>
                                ) : (
                                  <span className="text-neutral-300">-</span>
                                )}
                              </td>
                              <td className="py-2 px-2 border-l border-neutral-200 border-b border-black bg-blue-50/20 text-right align-middle">
                                {hasDebtPay ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setSelectedB3CellDetail({
                                        client: c,
                                        monthNumber: m.month,
                                        monthName: m.monthName,
                                        mode: 'debt_payment',
                                        monthData: m,
                                      })
                                    }
                                    className="w-full text-right rounded-lg px-1.5 py-0.5 hover:bg-blue-100/80 transition cursor-pointer group"
                                    title="Eski qarz uchun qilingan to'lovlarni ko'rish uchun bosing"
                                  >
                                    <span className="font-mono font-extrabold text-[11px] text-blue-700 group-hover:underline decoration-blue-500 underline-offset-2">
                                      {formatMoney(mDebtPay)}
                                    </span>
                                  </button>
                                ) : (
                                  <span className="text-neutral-300">-</span>
                                )}
                              </td>
                            </React.Fragment>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot className="bg-rose-100 border-t-2 border-rose-300 font-bold sticky bottom-0 z-20">
                  <tr>
                    <td
                      colSpan={2}
                      className="py-2.5 px-3 text-right text-rose-950 uppercase tracking-wider text-[11px] bg-rose-100 border-r-2 border-rose-300 sticky left-0 z-30 shadow-[3px_0_6px_-2px_rgba(0,0,0,0.08)]"
                    >
                      JAMI ({delivStats.totalClients} ta mijoz):
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-extrabold text-rose-800 bg-rose-100 align-middle">
                      {delivStats.grandCreditSum > 0 ? formatMoney(delivStats.grandCreditSum) : '-'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-extrabold text-emerald-800 bg-emerald-100 align-middle">
                      {delivStats.grandPaidSum > 0 ? formatMoney(delivStats.grandPaidSum) : '-'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-extrabold text-blue-800 bg-blue-100 align-middle">
                      {delivStats.grandDebtPaymentSum > 0 ? formatMoney(delivStats.grandDebtPaymentSum) : '-'}
                    </td>
                    {MONTH_NAMES.map((name, mIdx) => {
                      const mCredit = delivStats.monthlyCreditSums[mIdx];
                      const mPaid = delivStats.monthlyPaidSums[mIdx];
                      const mDebtPay = delivStats.monthlyDebtPaymentSums[mIdx];
                      return (
                        <React.Fragment key={name}>
                          <td className="py-2.5 px-2 text-right font-mono font-extrabold text-rose-800 border-l-2 border-rose-300 bg-rose-100 align-middle">
                            {mCredit > 0 ? formatMoney(mCredit) : '-'}
                          </td>
                          <td className="py-2.5 px-2 text-right font-mono font-extrabold text-emerald-800 border-l border-rose-200 bg-emerald-100 align-middle">
                            {mPaid > 0 ? formatMoney(mPaid) : '-'}
                          </td>
                          <td className="py-2.5 px-2 text-right font-mono font-extrabold text-blue-800 border-l border-rose-200 bg-blue-100 align-middle">
                            {mDebtPay > 0 ? formatMoney(mDebtPay) : '-'}
                          </td>
                        </React.Fragment>
                      );
                    })}
                  </tr>
                </tfoot>
              </table>
            </StickyTableWrapper>
            {filteredDeliveryClients.length > 25 && (
              <div className="px-4 py-3 bg-neutral-50 border-t border-neutral-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 text-neutral-600">
                  <span>Sahifada:</span>
                  <select
                    value={block3PageSize}
                    onChange={(e) => setBlock3PageSize(e.target.value === 'all' ? 'all' : Number(e.target.value))}
                    className="px-2 py-1 rounded-lg border border-neutral-300 bg-white font-bold text-neutral-900 outline-none cursor-pointer"
                  >
                    <option value={50}>50 ta</option>
                    <option value={100}>100 ta</option>
                    <option value={250}>250 ta</option>
                    <option value="all">Barchasi ({filteredDeliveryClients.length} ta)</option>
                  </select>
                </div>
                {block3PageSize !== 'all' && block3TotalPages > 1 && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={safeBlock3Page <= 1}
                      onClick={() => setBlock3Page((p) => Math.max(1, p - 1))}
                      className="px-2.5 py-1 rounded-lg border border-neutral-300 bg-white hover:bg-neutral-100 disabled:opacity-40 font-semibold cursor-pointer"
                    >
                      Oldingi
                    </button>
                    <span className="px-2.5 py-1 rounded-lg bg-rose-50 border border-rose-200 text-rose-900 font-mono font-bold">
                      {safeBlock3Page} / {block3TotalPages}
                    </span>
                    <button
                      type="button"
                      disabled={safeBlock3Page >= block3TotalPages}
                      onClick={() => setBlock3Page((p) => Math.min(block3TotalPages, p + 1))}
                      className="px-2.5 py-1 rounded-lg border border-neutral-300 bg-white hover:bg-neutral-100 disabled:opacity-40 font-semibold cursor-pointer"
                    >
                      Keyingi
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* 4-BLOK: AGENTLAR AMALLARI, TUSHUMLAR VA MAHSULOT HARAKATI */}
      {/* ========================================================= */}
      {effectiveBlockView === 'block4' && (
        <div className="bg-white rounded-3xl border border-rose-100 shadow-xs overflow-hidden">
          {/* Banner */}
          <div className="p-3 sm:p-6 bg-gradient-to-r from-neutral-950 via-rose-950 to-neutral-900 text-white flex flex-col md:flex-row md:items-center justify-between gap-2.5 sm:gap-4">
            <div className="hidden sm:block">
              <div className="flex items-center gap-2 mb-1">
                <div className="w-8 h-8 rounded-xl bg-rose-600 text-white flex items-center justify-center shadow-xs">
                  <Activity className="w-4 h-4" />
                </div>
                <h2 className="text-base sm:text-xl font-bold font-display tracking-tight text-white">
                  4-Blok: Agentlar amallari, tushumlar va tovar harakati tahlili
                </h2>
              </div>
              <p className="text-xs text-neutral-300">
                Vaqt oralig'i, bajarilgan amal turi (telefon/joyiga borish), to'lov shakli va qaytgan tovarlar bo'yicha batafsil hisobot
              </p>
            </div>

            {/* Quick KPI, Mobile Filters Toggle & Compact Excel Export */}
            <div className="flex items-center justify-between sm:justify-end gap-2 flex-wrap">
              {!isAgent && (
                <>
                  <div className="bg-white/10 backdrop-blur-xs px-3 py-1.5 rounded-xl border border-white/10">
                    <div className="text-[10px] text-emerald-300 uppercase font-semibold">Jami tushum</div>
                    <div className="text-sm sm:text-base font-bold font-mono text-emerald-300">
                      {formatMoney(actionStats.totalReceipts)}
                    </div>
                  </div>

                  <div className="bg-white/10 backdrop-blur-xs px-3 py-1.5 rounded-xl border border-white/10">
                    <div className="text-[10px] text-rose-300 uppercase font-semibold">Qarzga berildi</div>
                    <div className="text-sm sm:text-base font-bold font-mono text-rose-300">
                      {formatMoney(actionStats.creditDelivSum)}
                    </div>
                  </div>
                </>
              )}

              {/* Mobile-only collapsible filter toggle */}
              <button
                type="button"
                onClick={() => setIsBlock4MobileFiltersOpen((prev) => !prev)}
                className={`sm:hidden flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-bold transition min-h-[34px] cursor-pointer ${
                  isBlock4MobileFiltersOpen || isActionFilterActive
                    ? 'bg-rose-600 border-rose-500 text-white'
                    : 'bg-white/10 hover:bg-white/20 border-white/20 text-white'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>Filtrlar</span>
                {isActionFilterActive && (
                  <span className="px-1 py-0.2 rounded bg-white/20 text-[9px] font-extrabold">
                    Faol
                  </span>
                )}
                {isBlock4MobileFiltersOpen ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </button>

              {/* 4-Blok Excel Export with Black Borders */}
              <button
                type="button"
                onClick={handleExportActionsExcel}
                disabled={isExportingActions || filteredActionItems.length === 0}
                className="flex items-center gap-1.5 sm:gap-2 bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 disabled:opacity-50 text-white px-2.5 py-1.5 sm:px-3.5 sm:py-2 rounded-xl text-xs sm:text-sm font-bold shadow-xs transition min-h-[34px] sm:min-h-[40px] cursor-pointer shrink-0"
                title="4-blokni Excel (.xlsx) formatda qora borderlar bilan yuklab olish"
              >
                <Download className={`w-3.5 h-3.5 sm:w-4 sm:h-4 ${isExportingActions ? 'animate-bounce' : ''}`} />
                <span className="sm:hidden">{isExportingActions ? 'Yuklanmoqda...' : 'Excel (.xlsx)'}</span>
                <span className="hidden sm:inline">{isExportingActions ? "Yuklanmoqda..." : "4-Blok Excel (.xlsx)"}</span>
              </button>
            </div>
          </div>

          {/* 4-Blok Workflow Controls: Step 1 (Dates), Step 2 (Action Type), Step 3 (Region/District) */}
          <div
            className={
              isBlock4MobileFiltersOpen || !isAgent
                ? 'p-3 sm:p-4 bg-neutral-50/80 border-b border-neutral-200/80 space-y-3.5'
                : 'hidden sm:block p-4 bg-neutral-50/80 border-b border-neutral-200/80 space-y-3.5'
            }
          >
            <div className={`${isBlock4MobileFiltersOpen ? 'block' : 'hidden sm:block'} space-y-3.5`}>
            {/* STEP 1: Eng avval ma'lum muddat oralig'ini tanlash */}
            <div className="p-3 bg-white rounded-2xl border border-neutral-200/90 shadow-2xs space-y-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2">
                  <span className="w-5 h-5 rounded-full bg-rose-700 text-white text-[11px] font-bold flex items-center justify-center">
                    1
                  </span>
                  <span className="text-xs font-bold text-neutral-900 flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 text-rose-700" />
                    <span>Eng avval muddat oralig'ini belgilang:</span>
                  </span>
                </div>

                {/* Quick Date Presets */}
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      const today = toLocalYMD(new Date());
                      setActionStartDate(today);
                      setActionEndDate(today);
                    }}
                    className="px-2 py-1 rounded-lg text-[11px] font-semibold bg-neutral-100 hover:bg-neutral-200 text-neutral-800 cursor-pointer"
                  >
                    Bugun
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const today = new Date();
                      const past = new Date(today);
                      past.setDate(today.getDate() - 7);
                      setActionStartDate(toLocalYMD(past));
                      setActionEndDate(toLocalYMD(today));
                    }}
                    className="px-2 py-1 rounded-lg text-[11px] font-semibold bg-neutral-100 hover:bg-neutral-200 text-neutral-800 cursor-pointer"
                  >
                    Oxirgi 7 kun
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const today = new Date();
                      const first = new Date(today.getFullYear(), today.getMonth(), 1);
                      setActionStartDate(toLocalYMD(first));
                      setActionEndDate(toLocalYMD(today));
                    }}
                    className="px-2 py-1 rounded-lg text-[11px] font-semibold bg-neutral-100 hover:bg-neutral-200 text-neutral-800 cursor-pointer"
                  >
                    Shu oy
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const today = new Date();
                      const past = new Date(today);
                      past.setDate(today.getDate() - 30);
                      setActionStartDate(toLocalYMD(past));
                      setActionEndDate(toLocalYMD(today));
                    }}
                    className="px-2 py-1 rounded-lg text-[11px] font-semibold bg-rose-100 hover:bg-rose-200 text-rose-900 cursor-pointer font-bold"
                  >
                    Oxirgi 30 kun
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActionStartDate('');
                      setActionEndDate('');
                    }}
                    className="px-2 py-1 rounded-lg text-[11px] font-semibold bg-neutral-100 hover:bg-neutral-200 text-neutral-700 cursor-pointer"
                  >
                    Barcha muddat
                  </button>
                </div>
              </div>

              {/* Exact Date Inputs */}
              <div className="flex items-center gap-2 flex-wrap pt-1">
                <span className="text-[11px] text-neutral-500 font-medium">Boshlanish:</span>
                <input
                  type="date"
                  value={actionStartDate}
                  onChange={(e) => setActionStartDate(e.target.value)}
                  className="px-3 py-1.5 text-xs bg-neutral-50 focus:bg-white rounded-xl border border-neutral-300 outline-none font-medium"
                />
                <span className="text-neutral-400 text-xs">—</span>
                <span className="text-[11px] text-neutral-500 font-medium">Tugash:</span>
                <input
                  type="date"
                  value={actionEndDate}
                  onChange={(e) => setActionEndDate(e.target.value)}
                  className="px-3 py-1.5 text-xs bg-neutral-50 focus:bg-white rounded-xl border border-neutral-300 outline-none font-medium"
                />
                <span className="text-[11px] font-semibold text-rose-800 bg-rose-50 px-2 py-0.5 rounded-lg border border-rose-200 ml-auto">
                  {actionStartDate && actionEndDate ? `${actionStartDate} dan ${actionEndDate} gacha` : "Barcha sana oralig'i"}
                </span>
              </div>
            </div>

            {/* STEP 2: Undan keyin amal turi bo'yicha tanlash */}
            <div className="p-3 bg-white rounded-2xl border border-neutral-200/90 shadow-2xs space-y-2">
              <div className="flex items-center gap-2">
                <span className="w-5 h-5 rounded-full bg-rose-700 text-white text-[11px] font-bold flex items-center justify-center">
                  2
                </span>
                <span className="text-xs font-bold text-neutral-900">
                  Amal turini tanlang (agentlar bajargan amaliyotlar):
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedActionType('all')}
                  className={`py-2 px-3 rounded-xl text-xs font-bold transition flex items-center justify-between border cursor-pointer ${
                    selectedActionType === 'all'
                      ? 'bg-neutral-900 text-white border-neutral-900 shadow-xs'
                      : 'bg-neutral-50 text-neutral-700 border-neutral-200 hover:bg-neutral-100'
                  }`}
                >
                  <span>Barcha amallar</span>
                  <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-mono ${selectedActionType === 'all' ? 'bg-white/20 text-white' : 'bg-neutral-200 text-neutral-800'}`}>
                    {allActionItems.length}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setSelectedActionType('telefon qilindi')}
                  className={`py-2 px-3 rounded-xl text-xs font-bold transition flex items-center justify-between border cursor-pointer ${
                    selectedActionType === 'telefon qilindi'
                      ? 'bg-blue-700 text-white border-blue-700 shadow-xs'
                      : 'bg-blue-50/60 text-blue-900 border-blue-200 hover:bg-blue-100/60'
                  }`}
                >
                  <span className="flex items-center gap-1.5">
                    <Phone className="w-3.5 h-3.5" />
                    <span>Telefon qilingan</span>
                  </span>
                  <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-mono ${selectedActionType === 'telefon qilindi' ? 'bg-white/20 text-white' : 'bg-blue-200 text-blue-900'}`}>
                    {actionStats.callCount}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setSelectedActionType('joyiga borildi')}
                  className={`py-2 px-3 rounded-xl text-xs font-bold transition flex items-center justify-between border cursor-pointer ${
                    selectedActionType === 'joyiga borildi'
                      ? 'bg-rose-700 text-white border-rose-700 shadow-xs'
                      : 'bg-rose-50/60 text-rose-900 border-rose-200 hover:bg-rose-100/60'
                  }`}
                >
                  <span className="flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5" />
                    <span>Joyiga borilgan</span>
                  </span>
                  <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-mono ${selectedActionType === 'joyiga borildi' ? 'bg-white/20 text-white' : 'bg-rose-200 text-rose-900'}`}>
                    {actionStats.visitCount}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setSelectedActionType('telefon qilindi + joyiga borildi')}
                  className={`py-2 px-3 rounded-xl text-xs font-bold transition flex items-center justify-between border cursor-pointer ${
                    selectedActionType === 'telefon qilindi + joyiga borildi'
                      ? 'bg-purple-700 text-white border-purple-700 shadow-xs'
                      : 'bg-purple-50/60 text-purple-900 border-purple-200 hover:bg-purple-100/60'
                  }`}
                >
                  <span className="flex items-center gap-1">
                    <Check className="w-3.5 h-3.5" />
                    <span>Tel + Joyiga borilgan</span>
                  </span>
                  <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-mono ${selectedActionType === 'telefon qilindi + joyiga borildi' ? 'bg-white/20 text-white' : 'bg-purple-200 text-purple-900'}`}>
                    {actionStats.callAndVisitCount}
                  </span>
                </button>
              </div>
            </div>

            {/* STEP 3: Chiqqandan so'ng viloyat, tuman, agent va qidiruv bo'yicha filtr */}
            <div className="p-3 bg-white rounded-2xl border border-neutral-200/90 shadow-2xs space-y-2">
              <div className="flex items-center gap-2 mb-1">
                <span className="w-5 h-5 rounded-full bg-rose-700 text-white text-[11px] font-bold flex items-center justify-center">
                  3
                </span>
                <span className="text-xs font-bold text-neutral-900">
                  Viloyat, tuman va agent bo'yicha saralash:
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
                <div className="relative">
                  <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
                  <input
                    type="text"
                    placeholder="Mijoz, telefon, mahsulot..."
                    value={actionSearch}
                    onChange={(e) => setActionSearch(e.target.value)}
                    className="w-full pl-9 pr-3 py-2 text-xs bg-neutral-50 focus:bg-white rounded-xl border border-neutral-300 focus:border-rose-500 outline-none transition"
                  />
                </div>

                <div>
                  <select
                    value={actionRegion}
                    onChange={(e) => {
                      setActionRegion(e.target.value);
                      setActionDistrict('all');
                    }}
                    className="w-full px-3 py-2 text-xs font-semibold bg-neutral-50 rounded-xl border border-neutral-300 focus:border-rose-500 outline-none cursor-pointer"
                  >
                    <option value="all">Barcha viloyatlar ({uniqueRegions.length})</option>
                    {uniqueRegions.map((reg) => (
                      <option key={reg} value={reg}>
                        Viloyat: {reg}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <select
                    value={actionDistrict}
                    onChange={(e) => setActionDistrict(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-semibold bg-neutral-50 rounded-xl border border-neutral-300 focus:border-rose-500 outline-none cursor-pointer"
                  >
                    <option value="all">Barcha tumanlar ({uniqueDistricts.length})</option>
                    {uniqueDistricts.map((dist) => (
                      <option key={dist} value={dist}>
                        Tuman: {dist}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <select
                    value={actionAgent}
                    onChange={(e) => setActionAgent(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-semibold bg-neutral-50 rounded-xl border border-neutral-300 focus:border-rose-500 outline-none cursor-pointer"
                  >
                    <option value="all">Amal bajargan: Barchasi ({uniqueActionAgents.length})</option>
                    {uniqueActionAgents.map((ag) => (
                      <option key={ag} value={ag}>
                        Amal: {getAgentDisplayName(ag)} (@{ag})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <select
                    value={actionAssignedAgent}
                    onChange={(e) => setActionAssignedAgent(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-semibold bg-indigo-50/70 text-indigo-950 rounded-xl border border-indigo-200 focus:border-indigo-500 outline-none cursor-pointer"
                    title="Mijozga biriktirilgan agent bo'yicha filtr (tarixiy biriktirish saqlanadi)"
                  >
                    <option value="all">Biriktirilgan agent: Barchasi</option>
                    {getAssignableAgents().map((ag) => (
                      <option key={ag.username} value={ag.username}>
                        Biriktirilgan: {ag.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Amallar soni (necha marotaba qilingani) bo'yicha filtr va saralash */}
              <div className="pt-2.5 border-t border-neutral-200/80 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-bold text-rose-900 uppercase mr-1">
                    Amallar soni bo'yicha filtr:
                  </span>
                  {(
                    [
                      { id: 'all', label: 'Barchasi' },
                      { id: '1', label: 'Faqat 1 marta' },
                      { id: '2+', label: '2 va undan ko\'p (2+)' },
                      { id: '3+', label: '3 va undan ko\'p (3+)' },
                      { id: '5+', label: '5 va undan ko\'p (5+)' },
                    ] as const
                  ).map((btn) => (
                    <button
                      key={btn.id}
                      type="button"
                      onClick={() => setActionCountQuickFilter(btn.id)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                        actionCountQuickFilter === btn.id
                          ? 'bg-rose-700 text-white shadow-2xs'
                          : 'bg-neutral-100 text-neutral-700 hover:bg-neutral-200'
                      }`}
                    >
                      {btn.label}
                    </button>
                  ))}

                  <div className="flex items-center gap-1 bg-neutral-50 px-2.5 py-1 rounded-lg border border-neutral-300 ml-1">
                    <span className="text-[10px] font-bold text-neutral-500 uppercase">Soni (marta):</span>
                    <input
                      type="number"
                      min="1"
                      step="1"
                      placeholder="Min"
                      value={minActionCount}
                      onChange={(e) =>
                        setMinActionCount(sanitizeIntegerInputStr(e.target.value, { max: 100_000 }))
                      }
                      className="w-12 text-xs font-mono outline-none bg-transparent text-neutral-900"
                    />
                    <span className="text-neutral-300">-</span>
                    <input
                      type="number"
                      min="1"
                      step="1"
                      placeholder="Max"
                      value={maxActionCount}
                      onChange={(e) =>
                        setMaxActionCount(sanitizeIntegerInputStr(e.target.value, { max: 100_000 }))
                      }
                      className="w-12 text-xs font-mono outline-none bg-transparent text-neutral-900"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={actionCountSort}
                    onChange={(e) =>
                      setActionCountSort(e.target.value as 'date_desc' | 'count_desc' | 'count_asc')
                    }
                    className="px-2.5 py-1.5 rounded-xl text-xs font-bold bg-rose-50 text-rose-950 border border-rose-200 outline-none cursor-pointer"
                  >
                    <option value="date_desc">Saralash: So'nggi amal vaqti bo'yicha</option>
                    <option value="count_desc">Amallar soni: Eng ko'p qilinganlar oldin</option>
                    <option value="count_asc">Amallar soni: Eng kam qilinganlar oldin</option>
                  </select>

                  {isActionFilterActive && (
                    <button
                      type="button"
                      onClick={() => {
                        setActionSearch('');
                        setActionRegion('all');
                        setActionDistrict('all');
                        setActionAgent('all');
                        setActionAssignedAgent('all');
                        setSelectedActionType('all');
                        setActionCountQuickFilter('all');
                        setMinActionCount('');
                        setMaxActionCount('');
                        setActionCountSort('date_desc');
                      }}
                      className="flex items-center gap-1 text-xs font-semibold text-rose-700 hover:text-rose-900 transition px-2.5 py-1 rounded-lg hover:bg-rose-50 cursor-pointer border border-rose-200"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Filtrlarni tozalash</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
            </div>

            {/* 4-Blok Summary Metric Cards: Faqat admin uchun (agentlarda yashirin) */}
            {!isAgent && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                {/* Card 1: Tushumlar to'lov turlariga qarab */}
                <div className="p-3.5 rounded-2xl bg-white border border-neutral-200 shadow-2xs space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-neutral-800 flex items-center gap-1.5">
                      <Receipt className="w-4 h-4 text-emerald-600" />
                      <span>Tushumlar (to'lov turlari bo'yicha)</span>
                    </span>
                    <span className="font-mono font-bold text-emerald-800 text-sm">
                      {formatMoney(actionStats.totalReceipts)}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 text-[11px] pt-1 border-t border-neutral-100 font-mono">
                    <div className="flex justify-between bg-emerald-50/60 p-1.5 rounded-lg">
                      <span className="text-neutral-600">Naqd pul:</span>
                      <span className="font-bold text-emerald-900">{formatMoney(actionStats.naqdSum)}</span>
                    </div>
                    <div className="flex justify-between bg-purple-50/60 p-1.5 rounded-lg">
                      <span className="text-neutral-600">Karta:</span>
                      <span className="font-bold text-purple-900">{formatMoney(actionStats.kartaSum)}</span>
                    </div>
                    <div className="flex justify-between bg-blue-50/60 p-1.5 rounded-lg">
                      <span className="text-neutral-600">Bank o'tkazma:</span>
                      <span className="font-bold text-blue-900">{formatMoney(actionStats.bankSum)}</span>
                    </div>
                    <div className="flex justify-between bg-amber-50/60 p-1.5 rounded-lg">
                      <span className="text-neutral-600">QR to'lov:</span>
                      <span className="font-bold text-amber-900">{formatMoney(actionStats.qrSum)}</span>
                    </div>
                  </div>
                </div>

                {/* Card 2: Berilgan mahsulotlar (Qarzga va Qarzsiz) */}
                <div className="p-3.5 rounded-2xl bg-white border border-neutral-200 shadow-2xs space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-neutral-800 flex items-center gap-1.5">
                      <ShoppingBag className="w-4 h-4 text-rose-600" />
                      <span>Berilgan mahsulotlar summasi</span>
                    </span>
                    <span className="font-mono font-bold text-neutral-900 text-sm">
                      {formatMoney(actionStats.totalDeliveredSum)}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 text-[11px] pt-1 border-t border-neutral-100 font-mono">
                    <div className="flex justify-between bg-rose-50/70 p-1.5 rounded-lg">
                      <span className="text-rose-900">Qarzga berildi:</span>
                      <span className="font-bold text-rose-900">{formatMoney(actionStats.creditDelivSum)}</span>
                    </div>
                    <div className="flex justify-between bg-emerald-50/70 p-1.5 rounded-lg">
                      <span className="text-emerald-900">To'langan:</span>
                      <span className="font-bold text-emerald-900">{formatMoney(actionStats.paidDelivSum)}</span>
                    </div>
                  </div>
                </div>

                {/* Card 3: Qaytgan mahsulotlar */}
                <div className="p-3.5 rounded-2xl bg-white border border-neutral-200 shadow-2xs flex flex-col justify-between">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-neutral-800 flex items-center gap-1.5">
                      <RotateCcw className="w-4 h-4 text-amber-600" />
                      <span>Qaytarilgan mahsulotlar</span>
                    </span>
                    <span className="font-mono font-bold text-amber-900 text-sm">
                      {actionStats.returnedProductsCount} dona / birlik
                    </span>
                  </div>
                  <div className="text-[11px] text-neutral-500 pt-1 border-t border-neutral-100">
                    Mijozlar tomonidan omborga qaytarilgan va qabul qilingan mahsulotlar hisoboti
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* 4-Blok Table Mode Switcher & Counter */}
          <div className="flex items-center justify-between gap-3 px-4 py-3 bg-neutral-100/90 border-b border-neutral-200 flex-wrap">
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-neutral-800">Ko'rinish:</span>
              <button
                type="button"
                onClick={() => setActionViewMode('consolidated')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                  actionViewMode === 'consolidated'
                    ? 'bg-rose-700 text-white shadow-xs'
                    : 'bg-white text-neutral-700 border border-neutral-300 hover:bg-neutral-50'
                }`}
                title="Bitta mijozga belgilangan vaqt oralig'ida necha marta amal bajarilganini bitta qatorda jamlab ko'rsatish"
              >
                <Users className="w-3.5 h-3.5" />
                <span>Mijozlar bo'yicha jamlangan (bitta qilib)</span>
                <span
                  className={`text-[10px] px-1.5 py-0.2 rounded-full font-mono ${
                    actionViewMode === 'consolidated' ? 'bg-white/20 text-white' : 'bg-rose-100 text-rose-900 font-bold'
                  }`}
                >
                  {consolidatedActionItems.length} ta mijoz
                </span>
              </button>

              <button
                type="button"
                onClick={() => setActionViewMode('detailed')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                  actionViewMode === 'detailed'
                    ? 'bg-neutral-900 text-white shadow-xs'
                    : 'bg-white text-neutral-700 border border-neutral-300 hover:bg-neutral-50'
                }`}
                title="Barcha amallarni har bir yozuv bo'yicha alohida ko'rish"
              >
                <Activity className="w-3.5 h-3.5" />
                <span>Barcha amallar alohida</span>
              </button>
            </div>

            <div className="text-[11px] text-neutral-600 font-medium hidden md:block">
              {actionViewMode === 'consolidated'
                ? `Mijozga bir nechta amal bajarilgan bo'lsa, bitta qatorda nechchi marta bajarilgani aks etadi`
                : `Barcha amallar alohida yozuv sifatida aks etmoqda`}
            </div>
          </div>

          {/* 4-Blok Table */}
          {filteredActionItems.length === 0 ? (
            <div className="p-12 text-center space-y-2">
              <Activity className="w-10 h-10 text-neutral-300 mx-auto" />
              <h4 className="text-sm font-bold text-neutral-800">
                Ushbu muddat va filtrlar bo'yicha amallar topilmadi
              </h4>
              <p className="text-xs text-neutral-500">
                Sana oralig'ini kengaytirib yoki boshqa amal turini tanlab ko'ring
              </p>
            </div>
          ) : actionViewMode === 'consolidated' ? (
            /* CONSOLIDATED VIEW: Bitta mijozga belgilangan vaqt oralig'ida nechchi marta amal bajarilgani bitta qilib */
            <StickyTableWrapper>
              <table className="w-full text-left text-xs whitespace-nowrap border-collapse">
                <thead className="bg-rose-50 text-neutral-800 font-bold uppercase tracking-wider text-[11px] sticky top-0 z-20 border-b border-rose-200">
                  <tr>
                    <th className="py-3 px-2 w-[38px] min-w-[38px] max-w-[38px] text-center bg-rose-50 border-r border-rose-200 sticky left-0 z-30">
                      #
                    </th>
                    <th className="py-3 px-3 w-[165px] min-w-[165px] max-w-[165px] sm:w-[215px] sm:min-w-[215px] sm:max-w-[215px] bg-rose-50 border-r-2 border-rose-200 sticky left-[38px] z-30 shadow-[3px_0_6px_-2px_rgba(0,0,0,0.08)]">
                      Mijoz va Telefon
                    </th>
                    <th className="py-3 px-3 min-w-[130px]">So'nggi amal vaqti</th>
                    <th className="py-3 px-3 min-w-[110px]">Agent(lar)</th>
                    <th className="py-3 px-3 min-w-[130px]">Hudud</th>
                    <th className="py-3 px-3 min-w-[190px] bg-rose-100/70 text-rose-950">
                      Amal turi va soni (Necha marta)
                    </th>
                    <th className="py-3 px-3.5 text-right bg-emerald-50/80 text-emerald-950 min-w-[140px]">
                      Tushumlar (Turi)
                    </th>
                    <th className="py-3 px-3.5 text-left bg-rose-50/80 text-rose-950 min-w-[180px]">
                      Berilgan mahsulotlar
                    </th>
                    <th className="py-3 px-3.5 text-right min-w-[120px]">
                      Qarzga berildi
                    </th>
                    <th className="py-3 px-3.5 text-right min-w-[120px]">
                      To'langan
                    </th>
                    <th className="py-3 px-3 min-w-[140px]">Qaytgan mahsulotlar</th>
                    <th className="py-3 px-3 min-w-[130px] text-center">Tafsilot</th>
                  </tr>
                </thead>

                <tbody className="divide-y divide-black">
                  {consolidatedActionItems.map((item, index) => {
                    const isExpanded = expandedClientKeys.has(item.key);
                    const isOdd = index % 2 === 1;
                    const stickyRowBg = isExpanded ? 'bg-rose-50' : isOdd ? 'bg-neutral-50' : 'bg-white';

                    return (
                      <React.Fragment key={item.key}>
                        <tr
                          className={`hover:bg-rose-50/40 transition-colors border-b border-black ${
                            isOdd ? 'bg-neutral-50/70' : 'bg-white'
                          } ${isExpanded ? 'bg-rose-50/30' : ''}`}
                        >
                          {/* # */}
                          <td
                            className={`py-2.5 px-2 w-[38px] min-w-[38px] max-w-[38px] text-center font-mono text-neutral-400 border-r border-neutral-200 border-b border-black sticky left-0 z-10 ${stickyRowBg}`}
                          >
                            {index + 1}
                          </td>

                          {/* Mijoz va Telefon (sticky) */}
                          <td
                            className={`py-2.5 px-3 w-[165px] min-w-[165px] max-w-[165px] sm:w-[215px] sm:min-w-[215px] sm:max-w-[215px] border-r-2 border-rose-200 border-b border-black sticky left-[38px] z-10 overflow-hidden shadow-[3px_0_6px_-2px_rgba(0,0,0,0.08)] ${stickyRowBg}`}
                          >
                            <div className="flex items-center gap-1.5">
                              <span className="font-bold text-neutral-900 truncate" title={item.clientName}>
                                {item.clientName}
                              </span>
                              {item.totalActionsCount > 1 && (
                                <span className="text-[10px] font-black bg-rose-100 text-rose-900 px-1.5 py-0.2 rounded-full border border-rose-300 shrink-0">
                                  {item.totalActionsCount}x
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] font-mono text-neutral-500 truncate">{item.clientPhone}</div>
                          </td>

                          {/* So'nggi amal vaqti */}
                          <td className="py-2.5 px-3 border-b border-black">
                            <div className="font-mono text-neutral-800 text-[11px] font-semibold">
                              {item.lastTimestamp ? item.lastTimestamp.replace('T', ' ').slice(0, 16) : '-'}
                            </div>
                            {item.totalActionsCount > 1 && item.firstTimestamp && item.firstTimestamp !== item.lastTimestamp && (
                              <div className="text-[10px] text-neutral-400 font-mono">
                                1-amal: {item.firstTimestamp.replace('T', ' ').slice(0, 10)}
                              </div>
                            )}
                          </td>

                          {/* Agent(lar) */}
                          <td className="py-2.5 px-3 border-b border-black">
                            <div className="flex flex-wrap gap-1 max-w-[130px]">
                              {item.agents.map((ag) => (
                                <span
                                  key={ag}
                                  className="inline-block bg-neutral-100 border border-neutral-200 text-neutral-800 font-bold px-1.5 py-0.5 rounded text-[10px]"
                                >
                                  {getAgentDisplayName(ag)}
                                </span>
                              ))}
                            </div>
                            {item.agents.length > 1 && (
                              <span className="text-[10px] font-bold text-rose-800 block mt-0.5">
                                ({item.agents.length === 2 ? 'ikkala agent' : `${item.agents.length} ta agent`})
                              </span>
                            )}
                          </td>

                          {/* Hudud */}
                          <td className="py-2.5 px-3 text-neutral-700 truncate max-w-[140px] border-b border-black" title={item.clientLocation}>
                            {item.clientLocation}
                          </td>

                          {/* Amal turi va nechchi marta bajarilgani */}
                          <td className="py-2.5 px-3 border-b border-black">
                            {item.totalActionsCount > 1 ? (
                              <div className="space-y-1">
                                <div className="flex items-center gap-1.5">
                                  {item.visitCount === item.totalActionsCount ? (
                                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold bg-rose-100 text-rose-900 border border-rose-300 shadow-2xs">
                                      <MapPin className="w-3.5 h-3.5 text-rose-700" />
                                      <span>Joyiga borildi</span>
                                      <span className="px-2 py-0.2 bg-rose-700 text-white rounded-full text-[10px] font-black tracking-wide">
                                        {item.totalActionsCount} marta
                                      </span>
                                    </span>
                                  ) : item.callCount === item.totalActionsCount ? (
                                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold bg-blue-100 text-blue-900 border border-blue-300 shadow-2xs">
                                      <Phone className="w-3.5 h-3.5 text-blue-700" />
                                      <span>Telefon qilindi</span>
                                      <span className="px-2 py-0.2 bg-blue-700 text-white rounded-full text-[10px] font-black tracking-wide">
                                        {item.totalActionsCount} marta
                                      </span>
                                    </span>
                                  ) : item.callAndVisitCount === item.totalActionsCount ? (
                                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold bg-purple-100 text-purple-900 border border-purple-300 shadow-2xs">
                                      <Check className="w-3.5 h-3.5 text-purple-700" />
                                      <span>Tel + Joyiga borildi</span>
                                      <span className="px-2 py-0.2 bg-purple-700 text-white rounded-full text-[10px] font-black tracking-wide">
                                        {item.totalActionsCount} marta
                                      </span>
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold bg-neutral-900 text-white shadow-2xs">
                                      <Layers className="w-3.5 h-3.5 text-rose-400" />
                                      <span>Jami: {item.totalActionsCount} marta amal</span>
                                    </span>
                                  )}
                                </div>

                                {/* Breakdown tags if mixed actions */}
                                {item.visitCount !== item.totalActionsCount &&
                                  item.callCount !== item.totalActionsCount &&
                                  item.callAndVisitCount !== item.totalActionsCount && (
                                    <div className="flex items-center gap-1 flex-wrap text-[10px]">
                                      {item.visitCount > 0 && (
                                        <span className="bg-rose-50 text-rose-900 border border-rose-200 px-1.5 py-0.2 rounded font-semibold">
                                          {item.visitCount}x joyiga
                                        </span>
                                      )}
                                      {item.callCount > 0 && (
                                        <span className="bg-blue-50 text-blue-900 border border-blue-200 px-1.5 py-0.2 rounded font-semibold">
                                          {item.callCount}x telefon
                                        </span>
                                      )}
                                      {item.callAndVisitCount > 0 && (
                                        <span className="bg-purple-50 text-purple-900 border border-purple-200 px-1.5 py-0.2 rounded font-semibold">
                                          {item.callAndVisitCount}x tel+joyiga
                                        </span>
                                      )}
                                    </div>
                                  )}
                              </div>
                            ) : (
                              /* 1 marta amal */
                              <div>
                                {item.rawItems[0]?.actionDone.toLowerCase().includes('telefon') &&
                                item.rawItems[0]?.actionDone.toLowerCase().includes('joyiga') ? (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-purple-100 text-purple-900 border border-purple-200">
                                    <Check className="w-3 h-3 text-purple-700" />
                                    <span>Tel + Joyiga borildi (1 marta)</span>
                                  </span>
                                ) : item.rawItems[0]?.actionDone.toLowerCase().includes('telefon') ? (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-blue-100 text-blue-900 border border-blue-200">
                                    <Phone className="w-3 h-3 text-blue-700" />
                                    <span>Telefon qilindi (1 marta)</span>
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-rose-100 text-rose-900 border border-rose-200">
                                    <MapPin className="w-3 h-3 text-rose-700" />
                                    <span>Joyiga borildi (1 marta)</span>
                                  </span>
                                )}
                                {item.agents.length > 1 && (
                                  <div className="text-[10px] font-semibold text-rose-900 mt-0.5">
                                    ({item.agents.length === 2 ? 'ikkala agent' : `${item.agents.length} ta agent`}: {item.agents.map(getAgentDisplayName).join(', ')})
                                  </div>
                                )}
                              </div>
                            )}
                          </td>

                          {/* Tushumlar */}
                          <td className="py-2.5 px-3.5 text-right font-mono bg-emerald-50/30 border-b border-black">
                            {item.totalReceipt > 0 ? (
                              <div className="space-y-0.5">
                                <div className="font-extrabold text-emerald-800 text-xs">
                                  +{formatMoney(item.totalReceipt)}
                                </div>
                                <div className="text-[10px] text-neutral-500">
                                  {[
                                    item.receiptNaqd > 0 ? `Naqd: ${formatMoney(item.receiptNaqd)}` : null,
                                    item.receiptKarta > 0 ? `Karta: ${formatMoney(item.receiptKarta)}` : null,
                                    item.receiptBank > 0 ? `Bank: ${formatMoney(item.receiptBank)}` : null,
                                    item.receiptQr > 0 ? `QR: ${formatMoney(item.receiptQr)}` : null,
                                  ]
                                    .filter(Boolean)
                                    .join(' | ')}
                                </div>
                              </div>
                            ) : (
                              <span className="text-neutral-300">-</span>
                            )}
                          </td>

                          {/* Berilgan mahsulotlar */}
                          <td className="py-2.5 px-3.5 text-left bg-rose-50/20 max-w-[200px] border-b border-black">
                            {item.deliveredProductsDesc ? (
                              <div
                                className="text-[11px] font-medium text-neutral-900 truncate"
                                title={item.deliveredProductsDesc}
                              >
                                {item.deliveredProductsDesc}
                              </div>
                            ) : (
                              <span className="text-neutral-300">-</span>
                            )}
                          </td>

                          {/* Qarzga berildi */}
                          <td className="py-2.5 px-3.5 text-right font-mono font-bold border-b border-black">
                            {item.deliveredCreditSum > 0 ? (
                              <span className="text-rose-700 font-extrabold">
                                {formatMoney(item.deliveredCreditSum)}
                              </span>
                            ) : (
                              <span className="text-neutral-300">-</span>
                            )}
                          </td>

                          {/* To'langan */}
                          <td className="py-2.5 px-3.5 text-right font-mono font-bold border-b border-black">
                            {item.deliveredPaidSum > 0 ? (
                              <span className="text-emerald-700 font-extrabold">
                                {formatMoney(item.deliveredPaidSum)}
                              </span>
                            ) : (
                              <span className="text-neutral-300">-</span>
                            )}
                          </td>

                          {/* Qaytgan mahsulotlar */}
                          <td className="py-2.5 px-3 max-w-[160px] border-b border-black">
                            {item.returnedProductsDesc ? (
                              <span
                                className="text-[11px] font-semibold text-amber-800 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200 block truncate"
                                title={item.returnedProductsDesc}
                              >
                                {item.returnedProductsDesc}
                              </span>
                            ) : (
                              <span className="text-neutral-300">-</span>
                            )}
                          </td>

                          {/* Tafsilot tugmasi (Accordion toggle) */}
                          <td className="py-2.5 px-3 text-center border-b border-black">
                            <button
                              type="button"
                              onClick={() => toggleClientExpand(item.key)}
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                                isExpanded
                                  ? 'bg-rose-700 text-white shadow-2xs'
                                  : 'text-rose-900 bg-rose-100 hover:bg-rose-200 border border-rose-300'
                              }`}
                              title="Ushbu mijozga qilingan barcha amallar tarixini ko'rish"
                            >
                              {isExpanded ? (
                                <ChevronUp className="w-3.5 h-3.5" />
                              ) : (
                                <ChevronDown className="w-3.5 h-3.5" />
                              )}
                              <span>
                                {isExpanded
                                  ? 'Yopish'
                                  : item.totalActionsCount > 1
                                  ? `${item.totalActionsCount} ta amal`
                                  : 'Tafsilot'}
                              </span>
                            </button>
                          </td>
                        </tr>

                        {/* Accordion Expanded Sub-Table */}
                        {isExpanded && (
                          <tr className="bg-rose-50/30 border-b border-black">
                            <td colSpan={12} className="p-3 bg-neutral-50/80 border-b border-black">
                              <div className="rounded-xl border border-rose-200 bg-white p-3 shadow-xs space-y-2">
                                <div className="flex items-center justify-between text-xs font-bold text-neutral-800 border-b border-neutral-200 pb-2">
                                  <span className="flex items-center gap-1.5 text-rose-900">
                                    <Activity className="w-4 h-4 text-rose-700" />
                                    <span>
                                      "{item.clientName}" mijoziga belgilangan vaqt oralig'ida bajarilgan{' '}
                                      {item.totalActionsCount} ta amal tarixi:
                                    </span>
                                  </span>
                                  <span className="text-[11px] text-neutral-500 font-normal">
                                    Telefon: {item.clientPhone} | Manzil: {item.clientLocation}
                                  </span>
                                </div>

                                <StickyTableWrapper maxHeightClassName="max-h-64">
                                  <table className="w-full min-w-[760px] text-left text-xs border-collapse">
                                    <thead className="bg-neutral-100 text-neutral-700 text-[10px] uppercase font-bold border-b border-neutral-200 sticky top-0 z-20">
                                      <tr>
                                        <th className="py-2 px-2.5 w-8">#</th>
                                        <th className="py-2 px-2.5">Sana va Vaqt</th>
                                        <th className="py-2 px-2.5">Agent</th>
                                        <th className="py-2 px-2.5">Bajarilgan amal</th>
                                        <th className="py-2 px-2.5 text-right">Tushum</th>
                                        <th className="py-2 px-2.5">Berilgan mahsulotlar</th>
                                        <th className="py-2 px-2.5 text-right">Qarzga</th>
                                        <th className="py-2 px-2.5 text-right">To'langan</th>
                                        <th className="py-2 px-2.5">Qaytgan mahsulot</th>
                                        <th className="py-2 px-2.5">Hisobot izohi</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-black">
                                      {item.rawItems.map((actItem, actIdx) => (
                                        <tr key={actItem.id} className="hover:bg-neutral-50 text-[11px] border-b border-black">
                                          <td className="py-2 px-2.5 text-neutral-400 font-mono border-b border-black">
                                            {actIdx + 1}
                                          </td>
                                          <td className="py-2 px-2.5 font-mono text-neutral-700 border-b border-black">
                                            {actItem.timestamp
                                              ? actItem.timestamp.replace('T', ' ').slice(0, 16)
                                              : '-'}
                                          </td>
                                          <td className="py-2 px-2.5 font-bold text-neutral-800 border-b border-black">
                                            <div className="flex flex-wrap gap-1 max-w-[120px]">
                                              {actItem.agents && actItem.agents.length > 1 ? (
                                                actItem.agents.map((ag) => (
                                                  <span
                                                    key={ag}
                                                    className="inline-block bg-neutral-100 border border-neutral-200 text-neutral-800 font-bold px-1.5 py-0.2 rounded text-[10px]"
                                                  >
                                                    {getAgentDisplayName(ag)}
                                                  </span>
                                                ))
                                              ) : (
                                                <span>{getAgentDisplayName(actItem.agentUsername)}</span>
                                              )}
                                            </div>
                                            {actItem.agents && actItem.agents.length > 1 && (
                                              <span className="text-[9px] font-bold text-rose-800 block mt-0.5">
                                                ({actItem.agents.length === 2 ? 'ikkala agent' : `${actItem.agents.length} ta agent`})
                                              </span>
                                            )}
                                          </td>
                                          <td className="py-2 px-2.5 font-semibold text-neutral-800 border-b border-black">
                                            <span className="inline-block px-2 py-0.5 rounded bg-neutral-100 border border-neutral-200">
                                              {actItem.actionDone} (1 marta)
                                            </span>
                                            {actItem.agents && actItem.agents.length > 1 && (
                                              <span className="text-[10px] text-rose-900 font-semibold block mt-0.5">
                                                ({actItem.agents.length === 2 ? 'ikkala agent' : `${actItem.agents.length} ta agent`}: {actItem.agents.map(getAgentDisplayName).join(', ')})
                                              </span>
                                            )}
                                          </td>
                                          <td className="py-2 px-2.5 text-right font-mono font-bold text-emerald-800 border-b border-black">
                                            {actItem.totalReceipt > 0
                                              ? `+${formatMoney(actItem.totalReceipt)}`
                                              : '-'}
                                          </td>
                                          <td
                                            className="py-2 px-2.5 text-neutral-700 max-w-[200px] truncate border-b border-black"
                                            title={actItem.deliveredProductsDesc}
                                          >
                                            {actItem.deliveredProductsDesc || '-'}
                                          </td>
                                          <td className="py-2 px-2.5 text-right font-mono text-rose-700 font-semibold border-b border-black">
                                            {actItem.deliveredCreditSum > 0
                                              ? formatMoney(actItem.deliveredCreditSum)
                                              : '-'}
                                          </td>
                                          <td className="py-2 px-2.5 text-right font-mono text-emerald-700 font-semibold border-b border-black">
                                            {actItem.deliveredPaidSum > 0
                                              ? formatMoney(actItem.deliveredPaidSum)
                                              : '-'}
                                          </td>
                                          <td className="py-2 px-2.5 text-amber-800 border-b border-black">
                                            {actItem.returnedProductsDesc || '-'}
                                          </td>
                                          <td
                                            className="py-2 px-2.5 text-neutral-600 max-w-[180px] truncate border-b border-black"
                                            title={actItem.note}
                                          >
                                            {actItem.note || '-'}
                                          </td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </StickyTableWrapper>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>

                {/* Table Footer: Total Row */}
                <tfoot className="bg-rose-100 border-t-2 border-rose-300 font-bold sticky bottom-0 z-20">
                  <tr>
                    <td
                      colSpan={2}
                      className="py-3 px-3 text-right text-rose-950 uppercase tracking-wider text-[11px] bg-rose-100 border-r-2 border-rose-300 sticky left-0 z-30 shadow-[3px_0_6px_-2px_rgba(0,0,0,0.08)]"
                    >
                      JAMI ({consolidatedActionItems.length} ta mijoz):
                    </td>
                    <td colSpan={4} className="py-3 px-3 bg-rose-100" />
                    <td className="py-3 px-3.5 text-right font-mono text-xs sm:text-sm text-emerald-950 font-extrabold bg-emerald-100">
                      +{formatMoney(actionStats.totalReceipts)}
                    </td>
                    <td className="py-3 px-3.5 text-left text-[11px] text-neutral-700 font-normal bg-rose-100">
                      Jami mahsulot summasi: {formatMoney(actionStats.totalDeliveredSum)}
                    </td>
                    <td className="py-3 px-3.5 text-right font-mono text-xs sm:text-sm text-rose-950 font-extrabold bg-rose-100">
                      {formatMoney(actionStats.creditDelivSum)}
                    </td>
                    <td className="py-3 px-3.5 text-right font-mono text-xs sm:text-sm text-emerald-950 font-extrabold bg-rose-100">
                      {formatMoney(actionStats.paidDelivSum)}
                    </td>
                    <td className="py-3 px-3 text-neutral-800 font-mono text-[11px] bg-rose-100">
                      {actionStats.returnedProductsCount > 0 ? `${actionStats.returnedProductsCount} dona qaytdi` : '-'}
                    </td>
                    <td className="bg-rose-100" />
                  </tr>
                </tfoot>
              </table>
            </StickyTableWrapper>
          ) : (
            /* DETAILED VIEW: Barcha amallar alohida */
            <StickyTableWrapper>
              <table className="w-full text-left text-xs whitespace-nowrap border-collapse">
                <thead className="bg-rose-50 text-neutral-800 font-bold uppercase tracking-wider text-[11px] sticky top-0 z-20 border-b border-rose-200">
                  <tr>
                    <th className="py-3 px-2 w-[38px] min-w-[38px] max-w-[38px] text-center bg-rose-50 border-r border-rose-200 sticky left-0 z-30">
                      #
                    </th>
                    <th className="py-3 px-3 w-[165px] min-w-[165px] max-w-[165px] sm:w-[215px] sm:min-w-[215px] sm:max-w-[215px] bg-rose-50 border-r-2 border-rose-200 sticky left-[38px] z-30 shadow-[3px_0_6px_-2px_rgba(0,0,0,0.08)]">
                      Mijoz va Telefon
                    </th>
                    <th className="py-3 px-3 min-w-[125px]">Sana va Vaqt</th>
                    <th className="py-3 px-3 min-w-[100px]">Agent</th>
                    <th className="py-3 px-3 min-w-[130px]">Hudud</th>
                    <th className="py-3 px-3 min-w-[150px]">Amal turi</th>
                    <th className="py-3 px-3.5 text-right bg-emerald-50/80 text-emerald-950 min-w-[140px]">
                      Tushumlar (Turi)
                    </th>
                    <th className="py-3 px-3.5 text-left bg-rose-50/80 text-rose-950 min-w-[180px]">
                      Berilgan mahsulotlar
                    </th>
                    <th className="py-3 px-3.5 text-right min-w-[120px]">
                      Qarzga berildi
                    </th>
                    <th className="py-3 px-3.5 text-right min-w-[120px]">
                      To'langan
                    </th>
                    <th className="py-3 px-3 min-w-[140px]">Qaytgan mahsulotlar</th>
                    <th className="py-3 px-3 min-w-[140px]">Hisobot izohi</th>
                  </tr>
                </thead>

                <tbody className="divide-y divide-black">
                  {filteredActionItems.map((item, index) => {
                    const actLower = item.actionDone.toLowerCase();
                    const isCall = actLower.includes('telefon') && !actLower.includes('joyiga');
                    const isVisit = actLower.includes('joyiga') && !actLower.includes('telefon');
                    const isBoth = actLower.includes('telefon') && actLower.includes('joyiga');
                    const isOdd = index % 2 === 1;
                    const stickyRowBg = isOdd ? 'bg-neutral-50' : 'bg-white';

                    return (
                      <tr
                        key={item.id}
                        className={`hover:bg-rose-50/30 transition-colors border-b border-black ${
                          isOdd ? 'bg-neutral-50/70' : 'bg-white'
                        }`}
                      >
                        <td
                          className={`py-2.5 px-2 w-[38px] min-w-[38px] max-w-[38px] text-center font-mono text-neutral-400 border-r border-neutral-200 border-b border-black sticky left-0 z-10 ${stickyRowBg}`}
                        >
                          {index + 1}
                        </td>

                        <td
                          className={`py-2.5 px-3 w-[165px] min-w-[165px] max-w-[165px] sm:w-[215px] sm:min-w-[215px] sm:max-w-[215px] border-r-2 border-rose-200 border-b border-black sticky left-[38px] z-10 overflow-hidden shadow-[3px_0_6px_-2px_rgba(0,0,0,0.08)] ${stickyRowBg}`}
                        >
                          <div className="font-bold text-neutral-900 truncate" title={item.clientName}>{item.clientName}</div>
                          <div className="text-[11px] font-mono text-neutral-500 truncate">{item.clientPhone}</div>
                        </td>

                        <td className="py-2.5 px-3 font-mono text-neutral-600 text-[11px] border-b border-black">
                          {item.timestamp ? item.timestamp.replace('T', ' ').slice(0, 16) : '-'}
                        </td>

                        <td className="py-2.5 px-3 font-bold text-neutral-800 border-b border-black">
                          <div className="flex flex-wrap gap-1 max-w-[130px]">
                            {item.agents && item.agents.length > 1 ? (
                              item.agents.map((ag) => (
                                <span
                                  key={ag}
                                  className="inline-block bg-neutral-100 border border-neutral-200 text-neutral-800 font-bold px-1.5 py-0.5 rounded text-[10px]"
                                >
                                  {getAgentDisplayName(ag)}
                                </span>
                              ))
                            ) : (
                              <span>{getAgentDisplayName(item.agentUsername)}</span>
                            )}
                          </div>
                          {item.agents && item.agents.length > 1 && (
                            <span className="text-[10px] font-bold text-rose-800 block mt-0.5">
                              ({item.agents.length === 2 ? 'ikkala agent' : `${item.agents.length} ta agent`})
                            </span>
                          )}
                        </td>

                        <td className="py-2.5 px-3 text-neutral-700 truncate max-w-[140px] border-b border-black" title={item.clientLocation}>
                          {item.clientLocation}
                        </td>

                        {/* Amal turi badge */}
                        <td className="py-2.5 px-3 border-b border-black">
                          <div>
                            {isBoth ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-purple-100 text-purple-900 border border-purple-200">
                                <Check className="w-3 h-3 text-purple-700" />
                                <span>Tel + Joyiga borildi (1 marta)</span>
                              </span>
                            ) : isCall ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-blue-100 text-blue-900 border border-blue-200">
                                <Phone className="w-3 h-3 text-blue-700" />
                                <span>Telefon qilindi (1 marta)</span>
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-rose-100 text-rose-900 border border-rose-200">
                                <MapPin className="w-3 h-3 text-rose-700" />
                                <span>Joyiga borildi (1 marta)</span>
                              </span>
                            )}
                          </div>
                          {item.agents && item.agents.length > 1 && (
                            <div className="text-[10px] font-semibold text-rose-900 mt-0.5">
                              ({item.agents.length === 2 ? 'ikkala agent' : `${item.agents.length} ta agent`}: {item.agents.map(getAgentDisplayName).join(', ')})
                            </div>
                          )}
                        </td>

                        {/* Tushumlar to'lov turi bo'yicha */}
                        <td className="py-2.5 px-3.5 text-right font-mono bg-emerald-50/30 border-b border-black">
                          {item.totalReceipt > 0 ? (
                            <div className="space-y-0.5">
                              <div className="font-extrabold text-emerald-800 text-xs">
                                +{formatMoney(item.totalReceipt)}
                              </div>
                              <div className="text-[10px] text-neutral-500">
                                {[
                                  item.receiptNaqd > 0 ? `Naqd: ${formatMoney(item.receiptNaqd)}` : null,
                                  item.receiptKarta > 0 ? `Karta: ${formatMoney(item.receiptKarta)}` : null,
                                  item.receiptBank > 0 ? `Bank: ${formatMoney(item.receiptBank)}` : null,
                                  item.receiptQr > 0 ? `QR: ${formatMoney(item.receiptQr)}` : null,
                                ]
                                  .filter(Boolean)
                                  .join(' | ')}
                              </div>
                            </div>
                          ) : (
                            <span className="text-neutral-300">-</span>
                          )}
                        </td>

                        {/* Berilgan mahsulotlar */}
                        <td className="py-2.5 px-3.5 text-left bg-rose-50/20 max-w-[200px] border-b border-black">
                          {item.deliveredProductsDesc ? (
                            <div className="text-[11px] font-medium text-neutral-900 truncate" title={item.deliveredProductsDesc}>
                              {item.deliveredProductsDesc}
                            </div>
                          ) : (
                            <span className="text-neutral-300">-</span>
                          )}
                        </td>

                        {/* Qarzga berildi summa */}
                        <td className="py-2.5 px-3.5 text-right font-mono font-bold border-b border-black">
                          {item.deliveredCreditSum > 0 ? (
                            <span className="text-rose-700 font-extrabold">
                              {formatMoney(item.deliveredCreditSum)}
                            </span>
                          ) : (
                            <span className="text-neutral-300">-</span>
                          )}
                        </td>

                        {/* To'langan summa */}
                        <td className="py-2.5 px-3.5 text-right font-mono font-bold border-b border-black">
                          {item.deliveredPaidSum > 0 ? (
                            <span className="text-emerald-700 font-extrabold">
                              {formatMoney(item.deliveredPaidSum)}
                            </span>
                          ) : (
                            <span className="text-neutral-300">-</span>
                          )}
                        </td>

                        {/* Qaytgan mahsulotlar */}
                        <td className="py-2.5 px-3 max-w-[160px] border-b border-black">
                          {item.returnedProductsDesc ? (
                            <span className="text-[11px] font-semibold text-amber-800 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200 block truncate" title={item.returnedProductsDesc}>
                              {item.returnedProductsDesc}
                            </span>
                          ) : (
                            <span className="text-neutral-300">-</span>
                          )}
                        </td>

                        {/* Izoh */}
                        <td className="py-2.5 px-3 max-w-[160px] text-neutral-600 text-[11px] truncate border-b border-black" title={item.note}>
                          {item.note || '-'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>

                {/* Table Footer: Total Row */}
                <tfoot className="bg-rose-100 border-t-2 border-rose-300 font-bold sticky bottom-0 z-20">
                  <tr>
                    <td
                      colSpan={2}
                      className="py-3 px-3 text-right text-rose-950 uppercase tracking-wider text-[11px] bg-rose-100 border-r-2 border-rose-300 sticky left-0 z-30 shadow-[3px_0_6px_-2px_rgba(0,0,0,0.08)]"
                    >
                      JAMI:
                    </td>
                    <td colSpan={4} className="py-3 px-3 bg-rose-100" />
                    <td className="py-3 px-3.5 text-right font-mono text-xs sm:text-sm text-emerald-950 font-extrabold bg-emerald-100">
                      +{formatMoney(actionStats.totalReceipts)}
                    </td>
                    <td className="py-3 px-3.5 text-left text-[11px] text-neutral-700 font-normal bg-rose-100">
                      Jami mahsulot summasi: {formatMoney(actionStats.totalDeliveredSum)}
                    </td>
                    <td className="py-3 px-3.5 text-right font-mono text-xs sm:text-sm text-rose-950 font-extrabold bg-rose-100">
                      {formatMoney(actionStats.creditDelivSum)}
                    </td>
                    <td className="py-3 px-3.5 text-right font-mono text-xs sm:text-sm text-emerald-950 font-extrabold bg-rose-100">
                      {formatMoney(actionStats.paidDelivSum)}
                    </td>
                    <td className="py-3 px-3 text-neutral-800 font-mono text-[11px] bg-rose-100">
                      {actionStats.returnedProductsCount > 0 ? `${actionStats.returnedProductsCount} dona qaytdi` : '-'}
                    </td>
                    <td className="bg-rose-100" />
                  </tr>
                </tfoot>
              </table>
            </StickyTableWrapper>
          )}
        </div>
      )}

      {/* ========================================================= */}
      {/* 5-BLOK: TO'LOVLAR VA KONVERTATSIYA TAHLILI                */}
      {/* ========================================================= */}
      {effectiveBlockView === 'block5' && (
        <div className="bg-white rounded-3xl border border-amber-200 shadow-xs overflow-hidden">
          {/* Header */}
          <div className="p-4 sm:p-6 bg-gradient-to-r from-amber-900 via-amber-800 to-neutral-900 text-white flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 mb-1">
                <div className="w-8 h-8 rounded-xl bg-amber-500 text-neutral-950 flex items-center justify-center shadow-xs font-extrabold">
                  <Calculator className="w-4 h-4" />
                </div>
                <h2 className="text-base sm:text-xl font-bold font-display tracking-tight text-white">
                  5-Blok: To'lovlar va konvertatsiya tahlili
                </h2>
              </div>
              <p className="text-xs text-amber-100/90">
                Qabul qilingan barcha to'lovlar va mahsulot to'lovlari (konvertatsiya bilan + va konvertatsiyasiz -) jadvali
              </p>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={handleExportB5Excel}
                disabled={isExportingB5 || filteredB5Items.length === 0}
                className="flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 disabled:opacity-50 text-white px-3.5 py-2 rounded-xl text-xs sm:text-sm font-bold shadow-xs transition min-h-[40px] cursor-pointer shrink-0"
              >
                <Download className={`w-4 h-4 ${isExportingB5 ? 'animate-bounce' : ''}`} />
                <span>{isExportingB5 ? 'Yuklanmoqda...' : '5-Blok Excel (.xlsx)'}</span>
              </button>
            </div>
          </div>

          {/* KPI Summary Cards: 1. So'm (Konvertatsiya bilan) | 2. Dollar (Faqat konvertatsiyasiz) */}
          <div className="p-4 bg-amber-50/40 border-b border-amber-100 grid grid-cols-1 lg:grid-cols-[1.45fr_1fr] gap-3">
            <div className="p-3.5 rounded-2xl bg-white border border-amber-200/80 shadow-2xs space-y-2.5">
              <div>
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="text-xs font-extrabold text-amber-900 uppercase">So'm</div>
                  <div className="text-lg sm:text-xl font-extrabold font-mono text-amber-800 tabular-nums">
                    {ANALYTICS_UZ_NUM_FMT.format(b5Stats.totalUzs)} so'm
                  </div>
                </div>
                <div className="text-[11px] text-neutral-500 mt-0.5">
                  Tanlangan vaqt / jadval bo'yicha qabul qilingan so'm ustuni jami summasi
                </div>
              </div>

              <div className="px-3 py-2.5 rounded-xl bg-amber-50/80 border border-amber-200/80 space-y-1.5 text-xs">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-[11px] font-bold text-amber-900">
                    Konvertatsiya bilan (+):
                  </span>
                  <span className="font-mono font-extrabold text-amber-950 text-xs sm:text-sm tabular-nums">
                    {formatMoney(b5Stats.convertedUsd)}{' '}
                    <span className="text-[10px] font-semibold text-amber-700">
                      ({ANALYTICS_UZ_NUM_FMT.format(b5Stats.totalUzs)} so'm)
                    </span>
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 pt-1.5 border-t border-amber-200/70 text-[11px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-neutral-600 font-semibold">Naqd:</span>
                    <span className="font-mono font-bold text-amber-950 text-right tabular-nums">
                      {formatMoney(b5Stats.convertedByMethod.naqd.usd)}{' '}
                      <span className="text-amber-700 font-semibold text-[10px]">
                        ({ANALYTICS_UZ_NUM_FMT.format(b5Stats.convertedByMethod.naqd.uzs)} so'm)
                      </span>
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-neutral-600 font-semibold">Bank:</span>
                    <span className="font-mono font-bold text-amber-950 text-right tabular-nums">
                      {formatMoney(b5Stats.convertedByMethod.bank.usd)}{' '}
                      <span className="text-amber-700 font-semibold text-[10px]">
                        ({ANALYTICS_UZ_NUM_FMT.format(b5Stats.convertedByMethod.bank.uzs)} so'm)
                      </span>
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-neutral-600 font-semibold">QR:</span>
                    <span className="font-mono font-bold text-amber-950 text-right tabular-nums">
                      {formatMoney(b5Stats.convertedByMethod.qr.usd)}{' '}
                      <span className="text-amber-700 font-semibold text-[10px]">
                        ({ANALYTICS_UZ_NUM_FMT.format(b5Stats.convertedByMethod.qr.uzs)} so'm)
                      </span>
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-neutral-600 font-semibold">Karta:</span>
                    <span className="font-mono font-bold text-amber-950 text-right tabular-nums">
                      {formatMoney(b5Stats.convertedByMethod.karta.usd)}{' '}
                      <span className="text-amber-700 font-semibold text-[10px]">
                        ({ANALYTICS_UZ_NUM_FMT.format(b5Stats.convertedByMethod.karta.uzs)} so'm)
                      </span>
                    </span>
                  </div>
                </div>
              </div>
            </div>

            <div className="p-3.5 rounded-2xl bg-white border border-teal-200/80 shadow-2xs flex flex-col justify-between">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-extrabold text-teal-900 uppercase">Dollar</div>
                <div className="text-lg sm:text-xl font-extrabold font-mono text-teal-800 tabular-nums">
                  {formatMoney(b5Stats.nonConvertedUsd)}
                </div>
              </div>
              <div className="mt-2 px-3 py-2.5 rounded-xl bg-teal-50/70 border border-teal-200/80 flex items-center justify-between gap-2">
                <div>
                  <span className="text-[11px] font-bold text-teal-900 block">
                    Konvertatsiyasiz (-):
                  </span>
                  <span className="text-[11px] text-teal-700 block mt-0.5">
                    Faqat sof qabul qilingan dollar tushumi
                  </span>
                </div>
                <span className="font-mono font-extrabold text-teal-950 text-sm sm:text-base tabular-nums">
                  {formatMoney(b5Stats.nonConvertedUsd)}
                </span>
              </div>
            </div>
          </div>

          {/* Filter Panel */}
          <div className="p-4 bg-neutral-50 border-b border-neutral-200 space-y-3">
            {/* Row 1: Date range presets + Custom Start/End Date + Purpose buttons */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-bold text-neutral-700 flex items-center gap-1 mr-1">
                  <Calendar className="w-3.5 h-3.5 text-amber-700" />
                  <span>Vaqt oralig'i:</span>
                </span>
                {(
                  [
                    { id: 'all', label: 'Barcha vaqt' },
                    { id: 'today', label: 'Bugun' },
                    { id: 'yesterday', label: 'Kecha' },
                    { id: 'last7', label: 'Oxirgi 7 kun' },
                    { id: 'thisMonth', label: 'Shu oy' },
                  ] as const
                ).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => handleB5DatePresetChange(p.id)}
                    className={`px-2.5 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                      b5DatePreset === p.id
                        ? 'bg-amber-700 text-white border-amber-700 shadow-2xs'
                        : 'bg-white text-neutral-700 border-neutral-200 hover:bg-amber-50'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              {/* Maxsus sana oralig'i: Dan — Gacha */}
              <div className="flex items-center gap-2 flex-wrap">
                <div className="flex items-center gap-1.5 bg-white px-2.5 py-1 rounded-xl border border-neutral-300">
                  <span className="text-[11px] font-bold text-neutral-600">Dan:</span>
                  <input
                    type="date"
                    value={b5StartDate}
                    onChange={(e) => {
                      setB5StartDate(e.target.value);
                      setB5DatePreset('custom');
                      setB5ExpandedMonths({});
                      setB5ExpandedDays({});
                    }}
                    className="text-xs font-mono font-bold text-neutral-900 outline-none bg-transparent cursor-pointer"
                  />
                </div>
                <div className="flex items-center gap-1.5 bg-white px-2.5 py-1 rounded-xl border border-neutral-300">
                  <span className="text-[11px] font-bold text-neutral-600">Gacha:</span>
                  <input
                    type="date"
                    value={b5EndDate}
                    onChange={(e) => {
                      setB5EndDate(e.target.value);
                      setB5DatePreset('custom');
                      setB5ExpandedMonths({});
                      setB5ExpandedDays({});
                    }}
                    className="text-xs font-mono font-bold text-neutral-900 outline-none bg-transparent cursor-pointer"
                  />
                </div>
              </div>
            </div>

            {/* Row 2: Purpose Filter (Barchasi | Shunchaki to'lov | Mahsulot uchun) */}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <span className="text-xs font-bold text-neutral-700">To'lov maqsadi:</span>
              <button
                type="button"
                onClick={() => setB5PurposeFilter('all')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                  b5PurposeFilter === 'all'
                    ? 'bg-neutral-900 text-white border-neutral-900'
                    : 'bg-white text-neutral-700 border-neutral-200 hover:bg-neutral-100'
                }`}
              >
                Barchasi ({allUzsConversionItems.length})
              </button>
              <button
                type="button"
                onClick={() => setB5PurposeFilter('payment')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer flex items-center gap-1.5 ${
                  b5PurposeFilter === 'payment'
                    ? 'bg-blue-700 text-white border-blue-700'
                    : 'bg-white text-blue-800 border-blue-200 hover:bg-blue-50'
                }`}
              >
                <Coins className="w-3.5 h-3.5" />
                <span>Shunchaki to'lov</span>
              </button>
              <button
                type="button"
                onClick={() => setB5PurposeFilter('product')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer flex items-center gap-1.5 ${
                  b5PurposeFilter === 'product'
                    ? 'bg-purple-700 text-white border-purple-700'
                    : 'bg-white text-purple-800 border-purple-200 hover:bg-purple-50'
                }`}
              >
                <ShoppingBag className="w-3.5 h-3.5" />
                <span>Mahsulot uchun</span>
              </button>
            </div>

            {/* Row 3: Search, Biriktirilgan agent, Author, Method filter, Sort */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 pt-1">
              <div className="relative">
                <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
                <input
                  type="text"
                  placeholder="Mijoz ismi, tel, mahsulot yoki izoh..."
                  value={b5Search}
                  onChange={(e) => setB5Search(e.target.value)}
                  className="w-full pl-9 pr-3 py-2 text-xs bg-white rounded-xl border border-neutral-300 focus:border-amber-600 outline-none"
                />
              </div>

              <select
                value={b5AssignedAgentFilter}
                onChange={(e) => setB5AssignedAgentFilter(e.target.value)}
                className="w-full px-3 py-2 text-xs font-semibold bg-indigo-50/70 text-indigo-950 rounded-xl border border-indigo-200 focus:border-indigo-500 outline-none cursor-pointer"
                title="Mijozga biriktirilgan agent bo'yicha filtr (tarixiy biriktirish saqlanadi)"
              >
                <option value="all">Biriktirilgan agent: Barchasi</option>
                {getAssignableAgents().map((ag) => (
                  <option key={ag.username} value={ag.username}>
                    Biriktirilgan: {ag.name}
                  </option>
                ))}
              </select>

              <select
                value={b5AuthorFilter}
                onChange={(e) => setB5AuthorFilter(e.target.value)}
                className="w-full px-3 py-2 text-xs font-semibold bg-white rounded-xl border border-neutral-300 focus:border-amber-600 outline-none cursor-pointer"
              >
                <option value="all">Kim qo'shgani: Barchasi ({uniqueB5Authors.length})</option>
                {uniqueB5Authors.map((a) => (
                  <option key={a} value={a}>
                    Qo'shgan: {getAgentDisplayName(a)} (@{a})
                  </option>
                ))}
              </select>

              <select
                value={b5MethodFilter}
                onChange={(e) => setB5MethodFilter(e.target.value)}
                className="w-full px-3 py-2 text-xs font-semibold bg-white rounded-xl border border-neutral-300 focus:border-amber-600 outline-none cursor-pointer"
              >
                <option value="all">Barcha to'lov turlari</option>
                <option value="naqd">Naqd pul</option>
                <option value="karta">Karta o'tkazmasi</option>
                <option value="bank">Bank o'tkazmasi</option>
                <option value="qr">QR to'lov</option>
              </select>

              <select
                value={b5SortMode}
                onChange={(e) => setB5SortMode(e.target.value as any)}
                className="w-full px-3 py-2 text-xs font-semibold bg-white rounded-xl border border-neutral-300 focus:border-amber-600 outline-none cursor-pointer"
              >
                <option value="date_desc">Sana: Yangidan eskiga</option>
                <option value="date_asc">Sana: Eskidan yangiga</option>
                <option value="uzs_desc">So'm miqdori: Ko'pdan kamga</option>
                <option value="usd_desc">Dollar qiymati: Ko'pdan kamga</option>
                <option value="rate_desc">Kurs: Yuqoridan pastga</option>
              </select>
            </div>
          </div>

          {/* View Mode Switcher & Expand/Collapse Bar */}
          {filteredB5Items.length > 0 && (
            <div className="px-4 py-2.5 bg-white border-b border-amber-100 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[11px] font-bold text-neutral-600 mr-1">Ko'rinish:</span>
                <button
                  type="button"
                  onClick={() => setB5ViewMode('grouped')}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer flex items-center gap-1.5 ${
                    b5ViewMode === 'grouped'
                      ? 'bg-amber-700 text-white border-amber-700 shadow-2xs'
                      : 'bg-white text-neutral-700 border-neutral-200 hover:bg-amber-50'
                  }`}
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span>Oy / Kun / Mijozlar</span>
                </button>
                <button
                  type="button"
                  onClick={() => setB5ViewMode('flat')}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                    b5ViewMode === 'flat'
                      ? 'bg-neutral-900 text-white border-neutral-900 shadow-2xs'
                      : 'bg-white text-neutral-700 border-neutral-200 hover:bg-neutral-100'
                  }`}
                >
                  Oddiy jadval ({filteredB5Items.length})
                </button>
              </div>

              {b5ViewMode === 'grouped' && (
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[11px] font-semibold text-neutral-500">
                    {b5GroupedByMonth.length} oy • {b5TotalDaysCount} kun • {filteredB5Items.length} ta to'lov
                  </span>
                  <button
                    type="button"
                    onClick={expandAllB5Groups}
                    className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 transition cursor-pointer"
                  >
                    Barchasini ochish
                  </button>
                  <button
                    type="button"
                    onClick={collapseAllB5Groups}
                    className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-neutral-100 hover:bg-neutral-200 text-neutral-700 border border-neutral-200 transition cursor-pointer"
                  >
                    Barchasini yopish
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Table */}
          {filteredB5Items.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <div className="w-12 h-12 rounded-2xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center mx-auto">
                <Calculator className="w-6 h-6" />
              </div>
              <div className="text-sm font-bold text-neutral-800">
                Tanlangan filtrlar bo'yicha to'lovlar topilmadi
              </div>
            </div>
          ) : (
            <StickyTableWrapper maxHeightClassName="max-h-[68dvh] sm:max-h-[74vh]">
              <table className="w-full min-w-[960px] sm:min-w-[1040px] text-left text-xs">
                <thead className="bg-amber-50 border-b border-amber-200 text-neutral-800 font-bold uppercase tracking-wider text-[11px] sticky top-0 z-20">
                  <tr>
                    <th className="py-3 px-2.5 sm:px-3 w-11 text-center bg-amber-50">#</th>
                    <th className="py-3 px-3 bg-amber-50 sticky left-0 z-30 min-w-[165px] max-w-[220px] sm:min-w-[220px] sm:max-w-[260px] shadow-[2px_0_5px_-2px_rgba(0,0,0,0.22)]">
                      Sana va Mijoz
                    </th>
                    <th className="py-3 px-3 text-center bg-amber-50">Shunchaki to'lov yoki Mahsulot uchun</th>
                    <th className="py-3 px-3 text-center bg-amber-50">To'lov usuli</th>
                    <th className="py-3 px-3 text-center bg-amber-50">Konvertatsiya bo'lgan yoki yo'q</th>
                    <th className="py-3 px-3.5 text-right text-amber-950 bg-amber-50">Qabul qilingan so'm miqdori</th>
                    <th className="py-3 px-3 text-right text-neutral-800 bg-amber-50">Kurs</th>
                    <th className="py-3 px-3.5 text-right text-teal-950 bg-teal-50">
                      <div>Qabul qilingan dollar miqdori</div>
                      <div className="text-[9px] font-semibold text-teal-700 normal-case tracking-normal">
                        (konvertatsiyasiz)
                      </div>
                    </th>
                    <th className="py-3 px-3.5 text-right text-emerald-950 bg-amber-50">Jami dollar qiymati</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-150">
                  {b5ViewMode === 'grouped'
                    ? b5GroupedByMonth.map((month) => {
                        const isMonthOpen = isB5SearchActive
                          ? b5ExpandedMonths[month.monthKey] !== false
                          : Boolean(b5ExpandedMonths[month.monthKey]);
                        return (
                          <React.Fragment key={month.monthKey}>
                            {/* Level 1: Month Summary Row */}
                            <tr
                              onClick={() => toggleB5Month(month.monthKey)}
                              className="group bg-amber-100 hover:bg-amber-200/70 transition cursor-pointer select-none border-t border-amber-200"
                            >
                              <td className="py-3 px-2.5 sm:px-3 text-center">
                                <span className="inline-flex items-center justify-center w-6 h-6 rounded-lg bg-amber-700 text-white shadow-2xs">
                                  {isMonthOpen ? (
                                    <ChevronDown className="w-4 h-4" />
                                  ) : (
                                    <ChevronRight className="w-4 h-4" />
                                  )}
                                </span>
                              </td>
                              <td className="py-3 px-3 sticky left-0 z-10 bg-amber-100 group-hover:bg-amber-200/90 min-w-[165px] max-w-[220px] sm:min-w-[220px] sm:max-w-[260px] shadow-[2px_0_5px_-2px_rgba(0,0,0,0.16)] transition-colors">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <Calendar className="w-4 h-4 text-amber-800 shrink-0" />
                                  <span className="text-xs sm:text-sm font-extrabold text-amber-950">
                                    {month.monthLabel}
                                  </span>
                                  <span className="text-[10px] sm:text-[11px] font-bold text-amber-900 bg-white/85 border border-amber-300/80 px-1.5 py-0.5 rounded-lg">
                                    {month.days.length} kun • {month.uniqueClientsCount} mijoz • {month.count} to'lov
                                  </span>
                                </div>
                              </td>
                              <td className="py-3 px-2" />
                              <td className="py-3 px-2" />
                              <td className="py-3 px-3 text-center">
                                {month.hasConverted && month.hasDirectUsd ? (
                                  <div className="inline-flex flex-col items-center gap-0.5">
                                    <span className="inline-flex items-center justify-center w-6 h-6 rounded-lg bg-amber-200 text-amber-950 border border-amber-400 font-mono font-black text-sm">
                                      +
                                    </span>
                                    <span className="text-[10px] font-bold text-emerald-900 whitespace-nowrap">
                                      (sof dollar ham bor)
                                    </span>
                                  </div>
                                ) : month.hasConverted ? (
                                  <span className="inline-flex items-center justify-center w-6 h-6 rounded-lg bg-amber-200 text-amber-950 border border-amber-400 font-mono font-black text-sm">
                                    +
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center justify-center w-6 h-6 rounded-lg bg-neutral-200 text-neutral-700 border border-neutral-300 font-mono font-black text-sm">
                                    -
                                  </span>
                                )}
                              </td>
                              <td className="py-3 px-3.5 text-right font-mono font-extrabold text-amber-950 text-xs sm:text-sm tabular-nums">
                                {month.totalUzs > 0
                                  ? `${ANALYTICS_UZ_NUM_FMT.format(month.totalUzs)} so'm`
                                  : '-'}
                              </td>
                              <td className="py-3 px-3 text-right font-mono font-bold text-neutral-500">
                                -
                              </td>
                              <td className="py-3 px-3.5 text-right font-mono font-extrabold text-teal-950 bg-teal-100/60 text-xs sm:text-sm tabular-nums">
                                {month.directUsd > 0 ? formatMoney(month.directUsd) : '-'}
                              </td>
                              <td className="py-3 px-3.5 text-right font-mono font-extrabold text-emerald-950 bg-emerald-100/70 text-xs sm:text-sm tabular-nums">
                                {formatMoney(month.totalUsd)}
                              </td>
                            </tr>

                            {/* Level 2: Day Summary Rows */}
                            {isMonthOpen &&
                              month.days.map((day) => {
                                const isDayOpen = isB5SearchActive
                                  ? b5ExpandedDays[day.dateStr] !== false
                                  : Boolean(b5ExpandedDays[day.dateStr]);
                                return (
                                  <React.Fragment key={day.dateStr}>
                                    <tr
                                      onClick={() => toggleB5Day(day.dateStr)}
                                      className="group bg-slate-50 hover:bg-slate-100 transition cursor-pointer select-none"
                                    >
                                      <td className="py-2.5 px-2.5 sm:px-3 text-center border-l-4 border-l-amber-500">
                                        <span className="inline-flex items-center justify-center w-5 h-5 rounded-md bg-slate-700 text-white">
                                          {isDayOpen ? (
                                            <ChevronDown className="w-3.5 h-3.5" />
                                          ) : (
                                            <ChevronRight className="w-3.5 h-3.5" />
                                          )}
                                        </span>
                                      </td>
                                      <td className="py-2.5 px-3 pl-3.5 sm:pl-4 sticky left-0 z-10 bg-slate-50 group-hover:bg-slate-100 min-w-[165px] max-w-[220px] sm:min-w-[220px] sm:max-w-[260px] shadow-[2px_0_5px_-2px_rgba(0,0,0,0.16)] transition-colors">
                                        <div className="flex items-center gap-1.5 flex-wrap">
                                          <span className="font-mono font-extrabold text-slate-900 text-xs sm:text-sm">
                                            {day.dayFormatted}
                                          </span>
                                          {day.weekday && (
                                            <span className="text-[10px] sm:text-[11px] font-semibold text-slate-600">
                                              ({day.weekday})
                                            </span>
                                          )}
                                          <span className="text-[10px] sm:text-[11px] font-bold text-slate-700 bg-white border border-slate-200 px-1.5 py-0.5 rounded-lg">
                                            {day.uniqueClientsCount} mijoz • {day.count} to'lov
                                          </span>
                                        </div>
                                      </td>
                                      <td className="py-2.5 px-2" />
                                      <td className="py-2.5 px-2" />
                                      <td className="py-2.5 px-3 text-center">
                                        {day.hasConverted && day.hasDirectUsd ? (
                                          <div className="inline-flex flex-col items-center gap-0.5">
                                            <span className="inline-flex items-center justify-center w-6 h-6 rounded-lg bg-amber-100 text-amber-900 border border-amber-300 font-mono font-black text-sm">
                                              +
                                            </span>
                                            <span className="text-[10px] font-bold text-emerald-800 whitespace-nowrap">
                                              (sof dollar ham bor)
                                            </span>
                                          </div>
                                        ) : day.hasConverted ? (
                                          <span className="inline-flex items-center justify-center w-6 h-6 rounded-lg bg-amber-100 text-amber-900 border border-amber-300 font-mono font-black text-sm">
                                            +
                                          </span>
                                        ) : (
                                          <span className="inline-flex items-center justify-center w-6 h-6 rounded-lg bg-neutral-100 text-neutral-600 border border-neutral-300 font-mono font-black text-sm">
                                            -
                                          </span>
                                        )}
                                      </td>
                                      <td className="py-2.5 px-3.5 text-right font-mono font-extrabold text-amber-900 text-xs sm:text-sm tabular-nums">
                                        {day.totalUzs > 0
                                          ? `${ANALYTICS_UZ_NUM_FMT.format(day.totalUzs)} so'm`
                                          : '-'}
                                      </td>
                                      <td className="py-2.5 px-3 text-right font-mono font-bold text-neutral-500">
                                        -
                                      </td>
                                      <td className="py-2.5 px-3.5 text-right font-mono font-extrabold text-teal-900 bg-teal-50/70 text-xs sm:text-sm tabular-nums">
                                        {day.directUsd > 0 ? formatMoney(day.directUsd) : '-'}
                                      </td>
                                      <td className="py-2.5 px-3.5 text-right font-mono font-extrabold text-emerald-900 bg-emerald-50/70 text-xs sm:text-sm tabular-nums">
                                        {formatMoney(day.totalUsd)}
                                      </td>
                                    </tr>

                                    {/* Level 3: Individual Client Payment Rows */}
                                    {isDayOpen &&
                                      day.items.map((item, idx) => {
                                        const hasMixed =
                                          (item.isConverted && item.directUsd > 0) ||
                                          (item.isConverted && mixedConversionClientIds.has(item.clientId));
                                        const rowBg = idx % 2 === 1 ? 'bg-neutral-50' : 'bg-white';
                                        return (
                                          <tr
                                            key={item.id}
                                            className={`group ${rowBg} hover:bg-amber-50/60 transition-colors`}
                                          >
                                            <td className="py-2.5 px-2.5 sm:px-3 text-center font-mono font-bold text-neutral-400 border-l-4 border-l-slate-300">
                                              {idx + 1}
                                            </td>
                                            <td
                                              className={`py-2.5 px-3 pl-4 sm:pl-6 sticky left-0 z-10 min-w-[165px] max-w-[220px] sm:min-w-[220px] sm:max-w-[260px] shadow-[2px_0_5px_-2px_rgba(0,0,0,0.16)] ${rowBg} group-hover:bg-amber-50 transition-colors`}
                                            >
                                              <div className="font-bold text-neutral-900">{item.clientName}</div>
                                              <div className="text-[11px] text-neutral-500 font-mono flex items-center gap-2 mt-0.5 flex-wrap">
                                                <span>{formatDate(item.timestamp)}</span>
                                                {item.clientPhone && <span>• {item.clientPhone}</span>}
                                              </div>
                                            </td>
                                            <td className="py-2.5 px-3 text-center">
                                              {item.purpose === 'product' ? (
                                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-purple-50 text-purple-800 border border-purple-200 font-bold text-[11px]">
                                                  <ShoppingBag className="w-3 h-3" />
                                                  <span>Mahsulot uchun</span>
                                                </span>
                                              ) : (
                                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-50 text-blue-800 border border-blue-200 font-bold text-[11px]">
                                                  <Coins className="w-3 h-3" />
                                                  <span>Shunchaki to'lov</span>
                                                </span>
                                              )}
                                            </td>
                                            <td className="py-2.5 px-3 text-center">
                                              <span className="px-2 py-0.5 rounded-md bg-neutral-100 border border-neutral-200 text-neutral-800 font-semibold text-[11px]">
                                                {item.paymentMethodLabel}
                                              </span>
                                            </td>
                                            <td className="py-2.5 px-3 text-center">
                                              {hasMixed ? (
                                                <div className="inline-flex flex-col items-center gap-0.5">
                                                  <span className="inline-flex items-center justify-center w-6 h-6 rounded-lg bg-amber-100 text-amber-900 border border-amber-300 font-mono font-black text-sm">
                                                    +
                                                  </span>
                                                  <span className="text-[10px] font-bold text-emerald-800 whitespace-nowrap">
                                                    (sof dollar ham bor)
                                                  </span>
                                                </div>
                                              ) : item.isConverted ? (
                                                <span className="inline-flex items-center justify-center w-6 h-6 rounded-lg bg-amber-100 text-amber-900 border border-amber-300 font-mono font-black text-sm">
                                                  +
                                                </span>
                                              ) : (
                                                <span className="inline-flex items-center justify-center w-6 h-6 rounded-lg bg-neutral-100 text-neutral-600 border border-neutral-300 font-mono font-black text-sm">
                                                  -
                                                </span>
                                              )}
                                            </td>
                                            <td className="py-2.5 px-3.5 text-right font-mono font-extrabold text-amber-900 text-xs sm:text-sm tabular-nums">
                                              {item.isConverted
                                                ? `${ANALYTICS_UZ_NUM_FMT.format(item.amountUzs)} so'm`
                                                : '-'}
                                            </td>
                                            <td className="py-2.5 px-3 text-right font-mono font-bold text-neutral-700 tabular-nums">
                                              {item.isConverted
                                                ? `${ANALYTICS_UZ_NUM_FMT.format(item.exchangeRate)} so'm`
                                                : '-'}
                                            </td>
                                            <td className="py-2.5 px-3.5 text-right font-mono font-extrabold text-teal-900 bg-teal-50/40 text-xs sm:text-sm tabular-nums">
                                              {item.directUsd > 0 ? formatMoney(item.directUsd) : '-'}
                                            </td>
                                            <td className="py-2.5 px-3.5 text-right font-mono font-extrabold text-emerald-800 bg-emerald-50/40 text-xs sm:text-sm tabular-nums">
                                              {formatMoney(item.amountUsd)}
                                            </td>
                                          </tr>
                                        );
                                      })}
                                  </React.Fragment>
                                );
                              })}
                          </React.Fragment>
                        );
                      })
                    : filteredB5Items.map((item, idx) => {
                        const hasMixed =
                          (item.isConverted && item.directUsd > 0) ||
                          (item.isConverted && mixedConversionClientIds.has(item.clientId));
                        const rowBg = idx % 2 === 1 ? 'bg-neutral-50' : 'bg-white';
                        return (
                          <tr
                            key={item.id}
                            className={`group ${rowBg} hover:bg-amber-50/60 transition-colors`}
                          >
                            <td className="py-3 px-2.5 sm:px-3 text-center font-mono font-bold text-neutral-500">
                              {idx + 1}
                            </td>
                            <td
                              className={`py-3 px-3 sticky left-0 z-10 min-w-[165px] max-w-[220px] sm:min-w-[220px] sm:max-w-[260px] shadow-[2px_0_5px_-2px_rgba(0,0,0,0.16)] ${rowBg} group-hover:bg-amber-50 transition-colors`}
                            >
                              <div className="font-bold text-neutral-900">{item.clientName}</div>
                              <div className="text-[11px] text-neutral-500 font-mono flex items-center gap-2 mt-0.5 flex-wrap">
                                <span>{formatDate(item.timestamp)}</span>
                                {item.clientPhone && <span>• {item.clientPhone}</span>}
                              </div>
                            </td>
                            <td className="py-3 px-3 text-center">
                              {item.purpose === 'product' ? (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-purple-50 text-purple-800 border border-purple-200 font-bold text-[11px]">
                                  <ShoppingBag className="w-3 h-3" />
                                  <span>Mahsulot uchun</span>
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-50 text-blue-800 border border-blue-200 font-bold text-[11px]">
                                  <Coins className="w-3 h-3" />
                                  <span>Shunchaki to'lov</span>
                                </span>
                              )}
                            </td>
                            <td className="py-3 px-3 text-center">
                              <span className="px-2 py-0.5 rounded-md bg-neutral-100 border border-neutral-200 text-neutral-800 font-semibold text-[11px]">
                                {item.paymentMethodLabel}
                              </span>
                            </td>
                            <td className="py-3 px-3 text-center">
                              {hasMixed ? (
                                <div className="inline-flex flex-col items-center gap-0.5">
                                  <span className="inline-flex items-center justify-center w-6 h-6 rounded-lg bg-amber-100 text-amber-900 border border-amber-300 font-mono font-black text-sm">
                                    +
                                  </span>
                                  <span className="text-[10px] font-bold text-emerald-800 whitespace-nowrap">
                                    (sof dollar ham bor)
                                  </span>
                                </div>
                              ) : item.isConverted ? (
                                <span className="inline-flex items-center justify-center w-6 h-6 rounded-lg bg-amber-100 text-amber-900 border border-amber-300 font-mono font-black text-sm">
                                  +
                                </span>
                              ) : (
                                <span className="inline-flex items-center justify-center w-6 h-6 rounded-lg bg-neutral-100 text-neutral-600 border border-neutral-300 font-mono font-black text-sm">
                                  -
                                </span>
                              )}
                            </td>
                            <td className="py-3 px-3.5 text-right font-mono font-extrabold text-amber-900 text-xs sm:text-sm tabular-nums">
                              {item.isConverted
                                ? `${ANALYTICS_UZ_NUM_FMT.format(item.amountUzs)} so'm`
                                : '-'}
                            </td>
                            <td className="py-3 px-3 text-right font-mono font-bold text-neutral-700 tabular-nums">
                              {item.isConverted
                                ? `${ANALYTICS_UZ_NUM_FMT.format(item.exchangeRate)} so'm`
                                : '-'}
                            </td>
                            <td className="py-3 px-3.5 text-right font-mono font-extrabold text-teal-900 bg-teal-50/40 text-xs sm:text-sm tabular-nums">
                              {item.directUsd > 0 ? formatMoney(item.directUsd) : '-'}
                            </td>
                            <td className="py-3 px-3.5 text-right font-mono font-extrabold text-emerald-800 bg-emerald-50/40 text-xs sm:text-sm tabular-nums">
                              {formatMoney(item.amountUsd)}
                            </td>
                          </tr>
                        );
                      })}
                </tbody>
                <tfoot className="bg-amber-50/95 border-t-2 border-amber-200 font-bold sticky bottom-0 z-10">
                  <tr>
                    <td colSpan={5} className="py-3 px-3.5 text-right text-neutral-900 uppercase tracking-wider text-[11px]">
                      JAMI:
                    </td>
                    <td className="py-3 px-3.5 text-right font-mono text-xs sm:text-sm text-amber-950 font-extrabold tabular-nums">
                      {ANALYTICS_UZ_NUM_FMT.format(b5Stats.totalUzs)} so'm
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-[11px] text-neutral-700">
                      -
                    </td>
                    <td className="py-3 px-3.5 text-right font-mono text-xs sm:text-sm text-teal-950 font-extrabold bg-teal-100/90 tabular-nums">
                      {formatMoney(b5Stats.nonConvertedUsd)}
                    </td>
                    <td className="py-3 px-3.5 text-right font-mono text-xs sm:text-sm text-emerald-950 font-extrabold bg-emerald-100/90 tabular-nums">
                      {formatMoney(b5Stats.totalUsd)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </StickyTableWrapper>
          )}
        </div>
      )}

      {/* ========================================================= */}
      {/* 6-BLOK: MIJOZLAR BO'YICHA KUNLIK BAJARILIB YOPILGAN AMALLAR MATRITSASI (MAKS. 31 KUN) */}
      {/* ========================================================= */}
      {effectiveBlockView === 'block6' && (
        <div className="bg-white rounded-3xl border border-teal-200 shadow-xs overflow-hidden">
          {/* Header */}
          <div className="p-4 sm:p-6 bg-gradient-to-r from-teal-900 via-teal-800 to-slate-900 text-white flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 mb-1 flex-wrap">
                <div className="w-8 h-8 rounded-xl bg-teal-400 text-slate-950 flex items-center justify-center shadow-xs font-extrabold">
                  <Calendar className="w-4 h-4" />
                </div>
                <h2 className="text-base sm:text-xl font-bold font-display tracking-tight text-white">
                  6-Blok: Mijozlar bo'yicha kunlik bajarib yopilgan amallar matritsasi
                </h2>
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-mono font-bold bg-teal-400/20 text-teal-200 border border-teal-400/30">
                  Maksimal: 31 kun ({b6DatesList.length} kun tanlangan)
                </span>
              </div>
              <p className="text-xs text-teal-100/90">
                Birinchi ustunda barcha mijozlar ro'yxati va yuqori qatorda tanlangan kunlar bittalab ko'rsatiladi: <strong className="text-white">t</strong> — telefon qilindi, <strong className="text-white">b</strong> — joyiga borildi, <strong className="text-white">t+b</strong> — ikkalasi ham bajarib yopilgan
              </p>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <div className="bg-white/10 backdrop-blur-xs px-3 py-1.5 rounded-xl border border-white/15">
                <div className="text-[10px] text-teal-200 uppercase font-semibold">Tanlangan kunlar</div>
                <div className="text-xs sm:text-sm font-bold font-mono text-white">
                  {b6DatesList.length} kun <span className="text-[10px] text-teal-300 font-normal">(maks. 31)</span>
                </div>
              </div>

              <div className="bg-white/10 backdrop-blur-xs px-3 py-1.5 rounded-xl border border-white/15">
                <div className="text-[10px] text-emerald-200 uppercase font-semibold">Bajarib yopilgan</div>
                <div className="text-xs sm:text-sm font-bold font-mono text-emerald-300">
                  {b6SummaryStats.totalActions} ta amal
                </div>
              </div>

              <button
                type="button"
                onClick={handleExportB6Excel}
                disabled={isExportingB6 || b6MatrixRows.length === 0}
                className="flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 disabled:opacity-50 text-white px-3.5 py-2 rounded-xl text-xs sm:text-sm font-bold shadow-xs transition min-h-[40px] cursor-pointer shrink-0"
              >
                <Download className={`w-4 h-4 ${isExportingB6 ? 'animate-bounce' : ''}`} />
                <span>{isExportingB6 ? 'Yuklanmoqda...' : '6-Blok Excel (.xlsx)'}</span>
              </button>
            </div>
          </div>

          {/* 31-day limit warning banner if triggered */}
          {b6LimitWarning && (
            <div className="bg-amber-50 border-b border-amber-200 px-4 py-2.5 flex items-center gap-2 text-xs font-bold text-amber-900">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>{b6LimitWarning}</span>
            </div>
          )}

          {/* KPI Summary Cards & Legend */}
          <div className="p-4 bg-teal-50/40 border-b border-teal-100 grid grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="p-3 rounded-2xl bg-white border border-teal-200/80 shadow-2xs">
              <div className="text-[11px] font-bold text-neutral-500 uppercase">Ro'yxatdagi mijozlar</div>
              <div className="text-base sm:text-lg font-extrabold font-mono text-neutral-900 mt-0.5">
                {b6SummaryStats.totalClients} ta
              </div>
              <div className="text-[11px] text-teal-800 font-medium mt-0.5">
                Amal bajarilgan: <strong>{b6SummaryStats.clientsWithActions} ta</strong> mijoz
              </div>
            </div>

            <div className="p-3 rounded-2xl bg-white border border-blue-200/80 shadow-2xs">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-blue-900 uppercase">Telefon bilan (t)</span>
                <span className="px-2 py-0.5 rounded-md bg-blue-100 text-blue-900 font-mono font-extrabold text-xs border border-blue-300">
                  t
                </span>
              </div>
              <div className="text-base sm:text-lg font-extrabold font-mono text-blue-800 mt-0.5">
                {b6SummaryStats.totalT} ta
              </div>
              <div className="text-[10px] text-neutral-500 mt-0.5">Telefon qilindi va yopildi</div>
            </div>

            <div className="p-3 rounded-2xl bg-white border border-purple-200/80 shadow-2xs">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-purple-900 uppercase">Joyiga borish (b)</span>
                <span className="px-2 py-0.5 rounded-md bg-purple-100 text-purple-900 font-mono font-extrabold text-xs border border-purple-300">
                  b
                </span>
              </div>
              <div className="text-base sm:text-lg font-extrabold font-mono text-purple-800 mt-0.5">
                {b6SummaryStats.totalB} ta
              </div>
              <div className="text-[10px] text-neutral-500 mt-0.5">Joyiga borildi va yopildi</div>
            </div>

            <div className="p-3 rounded-2xl bg-white border border-emerald-200/80 shadow-2xs">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-emerald-900 uppercase">Ikkalasi ham (t+b)</span>
                <span className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-900 font-mono font-extrabold text-xs border border-emerald-300">
                  t+b
                </span>
              </div>
              <div className="text-base sm:text-lg font-extrabold font-mono text-emerald-800 mt-0.5">
                {b6SummaryStats.totalTB} ta
              </div>
              <div className="text-[10px] text-neutral-500 mt-0.5">Telefon + Joyiga borib yopildi</div>
            </div>

            <div className="p-3 rounded-2xl bg-white border border-neutral-200/80 shadow-2xs col-span-2 lg:col-span-1">
              <div className="text-[11px] font-bold text-neutral-600 uppercase">Jami bajarib yopilgan</div>
              <div className="text-base sm:text-lg font-extrabold font-mono text-teal-900 mt-0.5">
                {b6SummaryStats.totalActions} ta
              </div>
              <div className="text-[10px] text-neutral-500 mt-0.5">
                {b6DatesList.length} kunlik davr ichida
              </div>
            </div>
          </div>

          {/* Filter Panel */}
          <div className="p-4 bg-neutral-50 border-b border-neutral-200 space-y-3">
            {/* Row 1: Date range presets + Custom Start/End Date (max 31 days) */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-bold text-neutral-700 flex items-center gap-1 mr-1">
                  <Calendar className="w-3.5 h-3.5 text-teal-700" />
                  <span>Vaqt oralig'i (maks. 31 kun):</span>
                </span>
                {(
                  [
                    { id: 'thisMonth', label: 'Shu oy (maks. 31 kun)' },
                    { id: 'last7', label: 'Oxirgi 7 kun' },
                    { id: 'last15', label: 'Oxirgi 15 kun' },
                    { id: 'last31', label: 'Oxirgi 31 kun' },
                  ] as const
                ).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => handleB6PresetChange(p.id)}
                    className={`px-2.5 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                      b6DatePreset === p.id
                        ? 'bg-teal-700 text-white border-teal-700 shadow-2xs'
                        : 'bg-white text-neutral-700 border-neutral-200 hover:bg-teal-50'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              {/* Maxsus sana oralig'i: Dan — Gacha (Max 31 kun) */}
              <div className="flex items-center gap-2 flex-wrap">
                <div className="flex items-center gap-1.5 bg-white px-2.5 py-1 rounded-xl border border-teal-300 shadow-2xs">
                  <span className="text-[11px] font-bold text-teal-800">Dan:</span>
                  <input
                    type="date"
                    value={b6StartDate}
                    onChange={(e) => handleB6StartChange(e.target.value)}
                    className="text-xs font-mono font-bold text-neutral-900 outline-none bg-transparent cursor-pointer"
                  />
                </div>
                <div className="flex items-center gap-1.5 bg-white px-2.5 py-1 rounded-xl border border-teal-300 shadow-2xs">
                  <span className="text-[11px] font-bold text-teal-800">Gacha:</span>
                  <input
                    type="date"
                    value={b6EndDate}
                    onChange={(e) => handleB6EndChange(e.target.value)}
                    className="text-xs font-mono font-bold text-neutral-900 outline-none bg-transparent cursor-pointer"
                  />
                </div>
                <span className="px-2.5 py-1 rounded-xl bg-teal-100 text-teal-900 border border-teal-300 text-xs font-mono font-bold">
                  {b6DatesList.length} / 31 kun
                </span>
              </div>
            </div>

            {/* Row 2: Search, Agent filter, Mark filter (t / b / t+b), Client display mode */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 pt-1">
              <div className="relative">
                <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
                <input
                  type="text"
                  placeholder="Mijoz ismi, kodi, telefoni yoki manzili..."
                  value={b6Search}
                  onChange={(e) => setB6Search(e.target.value)}
                  className="w-full pl-9 pr-3 py-2 text-xs bg-white rounded-xl border border-neutral-300 focus:border-teal-600 outline-none"
                />
              </div>

              <select
                value={b6AgentFilter}
                onChange={(e) => setB6AgentFilter(e.target.value)}
                className="w-full px-3 py-2 text-xs font-semibold bg-white rounded-xl border border-neutral-300 focus:border-teal-600 outline-none cursor-pointer"
              >
                <option value="all">Barcha agentlar tomonidan yopilganlar</option>
                <option value="agentc1">Eldorbek (@agentc1)</option>
                <option value="agentp1">Mirsaid (@agentp1)</option>
                <option value="adminc">Administrator (@adminc)</option>
              </select>

              <select
                value={b6MarkFilter}
                onChange={(e) => setB6MarkFilter(e.target.value as any)}
                className="w-full px-3 py-2 text-xs font-semibold bg-white rounded-xl border border-neutral-300 focus:border-teal-600 outline-none cursor-pointer"
              >
                <option value="all">Barcha amaliyot turlari (t, b, t+b)</option>
                <option value="t">Faqat "t" — Telefon qilindi</option>
                <option value="b">Faqat "b" — Joyiga borildi</option>
                <option value="t+b">Faqat "t+b" — Telefon + Joyiga borildi</option>
              </select>

              <select
                value={b6ClientShowMode}
                onChange={(e) => setB6ClientShowMode(e.target.value as 'all' | 'active_only')}
                className="w-full px-3 py-2 text-xs font-semibold bg-white rounded-xl border border-neutral-300 focus:border-teal-600 outline-none cursor-pointer"
              >
                <option value="all">Barcha mijozlar ro'yxati ({internalClients.length} ta)</option>
                <option value="active_only">
                  Faqat shu kunlarda amaliyot bajarilgan mijozlar ({b6SummaryStats.clientsWithActions} ta)
                </option>
              </select>
            </div>
          </div>

          {/* Matrix Table */}
          {b6MatrixRows.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <div className="w-12 h-12 rounded-2xl bg-teal-50 border border-teal-200 text-teal-700 flex items-center justify-center mx-auto">
                <Calendar className="w-6 h-6" />
              </div>
              <div className="text-sm font-bold text-neutral-800">
                Tanlangan filtr bo'yicha mijozlar topilmadi
              </div>
              <p className="text-xs text-neutral-500 max-w-md mx-auto">
                Filtrlarni tozalab barcha mijozlar ro'yxatini ko'rishingiz mumkin.
              </p>
            </div>
          ) : (
            <StickyTableWrapper maxHeightClassName="max-h-[68dvh] sm:max-h-[74vh]">
              <table className="w-full min-w-[720px] text-left text-xs border-collapse">
                <thead className="bg-teal-50 border-b-2 border-teal-200 text-neutral-800 font-bold text-[11px] sticky top-0 z-20">
                  <tr>
                    <th className="py-2.5 px-1.5 sm:px-2.5 w-8 min-w-[32px] sm:w-10 sm:min-w-[40px] text-center border-r border-teal-200 bg-teal-50 sm:sticky sm:left-0 sm:z-30">
                      №
                    </th>
                    <th className="py-2.5 px-2.5 sm:px-3 w-[130px] min-w-[130px] max-w-[145px] sm:w-auto sm:min-w-[220px] sm:max-w-[280px] border-r-2 border-teal-300 bg-teal-50 sticky left-0 sm:left-10 z-30 shadow-[2px_0_5px_-2px_rgba(0,0,0,0.22)]">
                      Mijozlar ro'yxati ({b6MatrixRows.length} ta)
                    </th>
                    {b6DatesList.map((dStr) => {
                      const parts = dStr.split('-');
                      const dayNum = parts[2] || dStr;
                      const monthNum = parts[1] || '';
                      const dayTotal = b6SummaryStats.perDayTotals[dStr]?.total || 0;
                      return (
                        <th
                          key={dStr}
                          title={`Sana: ${dayNum}.${monthNum}.${parts[0]} — Jami bajarilgan: ${dayTotal} ta`}
                          className="py-2 px-1.5 min-w-[46px] text-center border-r border-teal-200/80 font-mono bg-teal-50"
                        >
                          <div className="text-[11px] font-extrabold text-teal-950 leading-tight">
                            {dayNum}.{monthNum}
                          </div>
                          {dayTotal > 0 ? (
                            <div className="text-[9px] font-bold text-emerald-700 bg-emerald-100/90 rounded px-1 mt-0.5 inline-block">
                              {dayTotal} ta
                            </div>
                          ) : (
                            <div className="text-[9px] font-normal text-neutral-400 mt-0.5">-</div>
                          )}
                        </th>
                      );
                    })}
                    <th className="py-2.5 px-3 min-w-[80px] text-center bg-teal-100 text-teal-950 border-l-2 border-teal-300">
                      Jami (kun)
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200">
                  {b6MatrixRows.map((row, idx) => {
                    const isEven = idx % 2 === 0;
                    const stickyBg = isEven ? 'bg-white' : 'bg-neutral-50';
                    return (
                      <tr
                        key={row.clientId}
                        className={`group ${stickyBg} hover:bg-teal-50/60 transition-colors`}
                      >
                        <td
                          className={`py-2 px-1.5 sm:px-2 w-8 min-w-[32px] sm:w-10 sm:min-w-[40px] text-center font-mono text-[11px] font-semibold text-neutral-500 border-r border-neutral-200 sm:sticky sm:left-0 sm:z-10 ${stickyBg} group-hover:bg-teal-50 transition-colors`}
                        >
                          {idx + 1}
                        </td>
                        <td
                          className={`py-2 px-2.5 sm:px-3 border-r-2 border-teal-200 sticky left-0 sm:left-10 z-10 w-[130px] min-w-[130px] max-w-[145px] sm:w-auto sm:min-w-[220px] sm:max-w-[280px] shadow-[2px_0_5px_-2px_rgba(0,0,0,0.16)] ${stickyBg} group-hover:bg-teal-50 transition-colors`}
                        >
                          <div className="font-bold text-neutral-900 truncate" title={row.clientName}>
                            {row.clientName}
                          </div>
                          {row.clientPhone && (
                            <div className="text-[10px] text-neutral-500 font-mono truncate">
                              {row.clientPhone}
                            </div>
                          )}
                        </td>
                        {b6DatesList.map((dStr) => {
                          const mark = row.dailyMarks[dStr];
                          const agentInfo = row.dailyAgents?.[dStr] || '';
                          return (
                            <td
                              key={dStr}
                              title={
                                mark
                                  ? `${row.clientName} | Sana: ${dStr} | Amal: ${
                                      mark === 't+b'
                                        ? 'Telefon + Joyiga borildi (t+b)'
                                        : mark === 'b'
                                        ? 'Joyiga borildi (b)'
                                        : 'Telefon qilindi (t)'
                                    }${agentInfo ? ` | Agent: ${agentInfo}` : ''}`
                                  : `${row.clientName} (${dStr}): amal qayd etilmagan`
                              }
                              className="py-1.5 px-1 text-center border-r border-neutral-200/80 font-mono align-middle"
                            >
                              {mark === 't+b' ? (
                                <span className="inline-flex items-center justify-center px-1.5 py-0.5 rounded-md bg-emerald-100 text-emerald-900 border border-emerald-300 font-extrabold text-[11px] shadow-2xs">
                                  t+b
                                </span>
                              ) : mark === 'b' ? (
                                <span className="inline-flex items-center justify-center px-2 py-0.5 rounded-md bg-purple-100 text-purple-900 border border-purple-300 font-extrabold text-[11px] shadow-2xs">
                                  b
                                </span>
                              ) : mark === 't' ? (
                                <span className="inline-flex items-center justify-center px-2 py-0.5 rounded-md bg-blue-100 text-blue-900 border border-blue-300 font-extrabold text-[11px] shadow-2xs">
                                  t
                                </span>
                              ) : (
                                <span className="text-neutral-300 text-[10px]">·</span>
                              )}
                            </td>
                          );
                        })}
                        <td className="py-2 px-2.5 text-center font-mono font-bold border-l-2 border-teal-200 bg-teal-50/30">
                          {row.totalActiveDays > 0 ? (
                            <span className="inline-flex items-center justify-center px-2 py-0.5 rounded-lg bg-teal-100 text-teal-900 border border-teal-300 text-xs font-extrabold">
                              {row.totalActiveDays}
                            </span>
                          ) : (
                            <span className="text-neutral-400 text-[11px]">0</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot className="bg-teal-50/95 border-t-2 border-teal-300 font-bold sticky bottom-0 z-20">
                  <tr>
                    <td className="py-2.5 px-1 bg-teal-100 border-r border-teal-200 sm:sticky sm:left-0 sm:z-30" />
                    <td className="py-2.5 px-2.5 sm:px-3 text-right text-teal-950 uppercase tracking-wider text-[10px] sm:text-[11px] border-r-2 border-teal-300 sticky left-0 sm:left-10 z-30 bg-teal-100 shadow-[2px_0_5px_-2px_rgba(0,0,0,0.22)]">
                      JAMI:
                    </td>
                    {b6DatesList.map((dStr) => {
                      const dayStat = b6SummaryStats.perDayTotals[dStr];
                      const cnt = dayStat?.total || 0;
                      return (
                        <td
                          key={dStr}
                          title={`t: ${dayStat?.t || 0} ta, b: ${dayStat?.b || 0} ta, t+b: ${dayStat?.tb || 0} ta`}
                          className="py-2 px-1 text-center font-mono text-xs border-r border-teal-200"
                        >
                          {cnt > 0 ? (
                            <span className="font-extrabold text-teal-900">{cnt}</span>
                          ) : (
                            <span className="text-neutral-400 text-[10px]">0</span>
                          )}
                        </td>
                      );
                    })}
                    <td className="py-2.5 px-3 text-center font-mono text-xs sm:text-sm font-extrabold text-emerald-950 bg-emerald-100 border-l-2 border-teal-300">
                      {b6SummaryStats.totalActions}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </StickyTableWrapper>
          )}
        </div>
      )}

      {/* ========================================================= */}
      {/* 7-BLOK: AGENTLAR REJALARIDA O'ZGARISHLAR AUDITI           */}
      {/* ========================================================= */}
      {!isAgent && effectiveBlockView === 'block7' && (
        <div className="bg-white rounded-3xl border border-indigo-100 shadow-xs overflow-hidden">
          <div className="p-4 sm:p-6 bg-gradient-to-r from-indigo-950 via-slate-900 to-indigo-950 text-white flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 mb-1">
                <div className="w-8 h-8 rounded-xl bg-indigo-600 text-white flex items-center justify-center shadow-xs">
                  <FileEdit className="w-4 h-4" />
                </div>
                <h2 className="text-base sm:text-xl font-bold font-display tracking-tight text-white">
                  7-Blok: Yopilgan rejalarda o'zgarishlar nazorati
                </h2>
              </div>
              <p className="text-xs text-indigo-200/85">
                Yopilgan rejaga qo'shilgan mijozlar qayta ochilib tahrirlanganda yoki ochilmasdan yopiq holatda tahrirlanganda nimalar o'zgargani, kim qo'shgani, kim o'zgartirgani va IP / MAC manzillari
              </p>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <div className="bg-white/10 backdrop-blur-xs px-3 py-1.5 rounded-xl border border-white/10">
                <div className="text-[10px] text-indigo-200 uppercase font-semibold">O'zgarishlar</div>
                <div className="text-sm sm:text-base font-bold font-mono text-white">
                  {b7Stats.totalEvents} ta
                </div>
              </div>
              <div className="bg-white/10 backdrop-blur-xs px-3 py-1.5 rounded-xl border border-white/10">
                <div className="text-[10px] text-amber-200 uppercase font-semibold">Mijozlar</div>
                <div className="text-sm sm:text-base font-bold font-mono text-amber-300">
                  {b7Stats.uniqueClients} ta
                </div>
              </div>
              <div className="bg-white/10 backdrop-blur-xs px-3 py-1.5 rounded-xl border border-white/10">
                <div className="text-[10px] text-cyan-200 uppercase font-semibold">Qayta ochilib</div>
                <div className="text-sm sm:text-base font-bold font-mono text-cyan-300">
                  {b7Stats.reopenedAfterCloseCount} ta
                </div>
              </div>
              <div className="bg-white/10 backdrop-blur-xs px-3 py-1.5 rounded-xl border border-white/10">
                <div className="text-[10px] text-rose-200 uppercase font-semibold">Yopiq holatda</div>
                <div className="text-sm sm:text-base font-bold font-mono text-rose-300">
                  {b7Stats.editedWhileClosedCount} ta
                </div>
              </div>
              <div className="bg-white/10 backdrop-blur-xs px-3 py-1.5 rounded-xl border border-white/10">
                <div className="text-[10px] text-emerald-200 uppercase font-semibold">Qurilmalar</div>
                <div className="text-sm sm:text-base font-bold font-mono text-emerald-300">
                  {b7Stats.uniqueDevices} ta
                </div>
              </div>
            </div>
          </div>

          {/* Filtrlar paneli */}
          <div className="p-4 bg-neutral-50/80 border-b border-neutral-200/80 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
              <div className="relative lg:col-span-2">
                <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
                <input
                  type="text"
                  placeholder="Mijoz ismi, IP, MAC, izoh yoki o'zgarish bo'yicha qidirish..."
                  value={b7Search}
                  onChange={(e) => setB7Search(e.target.value)}
                  className="w-full pl-9 pr-3 py-2 text-xs bg-white rounded-xl border border-neutral-300 focus:border-indigo-500 outline-none transition"
                />
              </div>

              <select
                value={b7EditContextFilter}
                onChange={(e) => setB7EditContextFilter(e.target.value as any)}
                className="w-full px-3 py-2 text-xs font-semibold bg-white rounded-xl border border-neutral-300 focus:border-indigo-500 outline-none cursor-pointer"
              >
                <option value="all">Holat: Barchasi</option>
                <option value="reopened_after_close">Qayta ochilib tahrirlangan</option>
                <option value="edited_while_closed">Yopiq holatda (ochilmasdan)</option>
              </select>

              <select
                value={b7OriginalAuthorFilter}
                onChange={(e) => setB7OriginalAuthorFilter(e.target.value)}
                className="w-full px-3 py-2 text-xs font-semibold bg-white rounded-xl border border-neutral-300 focus:border-indigo-500 outline-none cursor-pointer"
              >
                <option value="all">Asl qo'shgan: Barchasi</option>
                {b7UniqueCreators.map((u) => (
                  <option key={u} value={u}>
                    Qo'shgan: {getAgentDisplayName(u)} (@{u})
                  </option>
                ))}
              </select>

              <select
                value={b7ChangedByFilter}
                onChange={(e) => setB7ChangedByFilter(e.target.value)}
                className="w-full px-3 py-2 text-xs font-semibold bg-white rounded-xl border border-neutral-300 focus:border-indigo-500 outline-none cursor-pointer"
              >
                <option value="all">O'zgartirgan: Barchasi</option>
                {b7UniqueModifiers.map((u) => (
                  <option key={u} value={u}>
                    O'zgartirgan: {getAgentDisplayName(u)} (@{u})
                  </option>
                ))}
              </select>

              <select
                value={b7ActionKindFilter}
                onChange={(e) => setB7ActionKindFilter(e.target.value as any)}
                className="w-full px-3 py-2 text-xs font-semibold bg-white rounded-xl border border-neutral-300 focus:border-indigo-500 outline-none cursor-pointer"
              >
                <option value="all">Barcha o'zgarish turlari</option>
                <option value="reopened">Qayta ochildi</option>
                <option value="report_updated">Hisobot tahrirlandi</option>
                <option value="products_updated">Mahsulotlar tahrirlandi</option>
                <option value="financial_updated">To'lov tahrirlandi</option>
                <option value="note_updated">Reja izohi o'zgartirildi</option>
                <option value="plan_reupdated">Reja yangilandi</option>
                <option value="report_executed">Hisobot kiritildi</option>
                <option value="closed">Reja yopildi / Sana yangilandi</option>
                <option value="removed">Rejadan o'chirildi</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-neutral-200/70 text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-bold text-indigo-950 flex items-center gap-1 mr-1">
                  <Calendar className="w-3.5 h-3.5 text-indigo-700" />
                  <span>Sana bo'yicha:</span>
                </span>
                <button
                  type="button"
                  onClick={() => setB7DateFilter('')}
                  className={`px-2.5 py-1 rounded-lg font-bold transition cursor-pointer ${
                    !b7DateFilter
                      ? 'bg-indigo-700 text-white'
                      : 'bg-white text-neutral-700 border border-neutral-200 hover:bg-neutral-100'
                  }`}
                >
                  Barcha kunlar
                </button>
                <button
                  type="button"
                  onClick={() => setB7DateFilter(toLocalYMD(new Date()))}
                  className={`px-2.5 py-1 rounded-lg font-bold transition cursor-pointer ${
                    b7DateFilter === toLocalYMD(new Date())
                      ? 'bg-indigo-700 text-white'
                      : 'bg-white text-indigo-900 border border-indigo-200 hover:bg-indigo-50'
                  }`}
                >
                  Bugun
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const y = new Date();
                    y.setDate(y.getDate() - 1);
                    setB7DateFilter(toLocalYMD(y));
                  }}
                  className="px-2.5 py-1 rounded-lg font-bold bg-white text-neutral-700 border border-neutral-200 hover:bg-neutral-100 transition cursor-pointer"
                >
                  Kecha
                </button>
                <input
                  type="date"
                  value={b7DateFilter}
                  onChange={(e) => setB7DateFilter(e.target.value)}
                  className="px-2.5 py-1 rounded-lg border border-indigo-200 bg-white font-mono font-bold text-indigo-950 outline-none"
                />
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-neutral-300 cursor-pointer select-none font-semibold text-neutral-800">
                  <input
                    type="checkbox"
                    checked={b7OnlyDifferentAuthor}
                    onChange={(e) => setB7OnlyDifferentAuthor(e.target.checked)}
                    className="rounded border-neutral-300 text-indigo-700 focus:ring-indigo-500"
                  />
                  <span>Faqat boshqa xodim o'zgartirganlar</span>
                </label>

                {(b7Search || b7DateFilter || b7OriginalAuthorFilter !== 'all' || b7ChangedByFilter !== 'all' || b7ActionKindFilter !== 'all' || b7EditContextFilter !== 'all' || b7OnlyDifferentAuthor) && (
                  <button
                    type="button"
                    onClick={() => {
                      setB7Search('');
                      setB7DateFilter('');
                      setB7OriginalAuthorFilter('all');
                      setB7ChangedByFilter('all');
                      setB7ActionKindFilter('all');
                      setB7EditContextFilter('all');
                      setB7OnlyDifferentAuthor(false);
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-neutral-900 hover:bg-neutral-800 text-white font-bold text-xs transition cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Tozalash</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {filteredB7Events.length === 0 ? (
            <div className="p-12 text-center space-y-2">
              <div className="w-12 h-12 rounded-2xl bg-indigo-50 border border-indigo-200 text-indigo-700 flex items-center justify-center mx-auto">
                <ShieldAlert className="w-6 h-6" />
              </div>
              <div className="text-sm font-bold text-neutral-800">
                Yopilgan rejalarda o'zgarishlar topilmadi
              </div>
              <p className="text-xs text-neutral-500 max-w-md mx-auto">
                Yopilgan reja qayta ochilib tahrirlanganda yoki ochilmasdan yopiq holatda tahrirlanganda (mahsulot, to'lov, izoh, sana yoki o'chirish) bu yerda avtomatik qayd etiladi.
              </p>
            </div>
          ) : (
            <StickyTableWrapper>
              <table className="w-full min-w-[1180px] text-left text-xs border-collapse">
                <thead className="bg-indigo-50 border-b-2 border-indigo-200 text-indigo-950 font-bold uppercase tracking-wider text-[11px] sticky top-0 z-20">
                  <tr>
                    <th className="py-3 px-3 w-10 text-center">#</th>
                    <th className="py-3 px-3 min-w-[140px]">Reja kuni & O'zgarish vaqti</th>
                    <th className="py-3 px-3 min-w-[190px]">Mijoz</th>
                    <th className="py-3 px-3 min-w-[145px]">Aslida kim qo'shgan</th>
                    <th className="py-3 px-3 min-w-[145px]">Kim o'zgartirgan</th>
                    <th className="py-3 px-3 min-w-[195px]">IP / MAC manzil & Qurilma</th>
                    <th className="py-3 px-3 min-w-[185px]">Holat & O'zgarish turi</th>
                    <th className="py-3 px-3 min-w-[330px]">Nimalar o'zgargan (Oldin → Keyin) & Sabab</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200">
                  {filteredB7Events.map((ev, idx) => {
                    const meta = getB7ActionKindMeta(ev.actionKind);
                    const isDifferentActor =
                      ev.originalAuthor.toLowerCase() !== ev.changedBy.toLowerCase();

                    return (
                      <tr
                        key={ev.id}
                        className={`${idx % 2 === 1 ? 'bg-neutral-50/70' : 'bg-white'} hover:bg-indigo-50/35 transition-colors align-top`}
                      >
                        <td className="py-3 px-3 text-center font-mono text-neutral-400">
                          {idx + 1}
                        </td>
                        <td className="py-3 px-3">
                          <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-900 border border-indigo-200 font-mono font-bold text-[11px]">
                            <Calendar className="w-3 h-3 text-indigo-700" />
                            <span>Reja: {formatDateDMY(ev.planDate)}</span>
                          </div>
                          <div className="mt-1 flex items-center gap-1 text-[11px] text-neutral-600 font-mono">
                            <Clock className="w-3 h-3 text-neutral-400 shrink-0" />
                            <span>{formatDate(ev.timestamp)}</span>
                          </div>
                        </td>
                        <td className="py-3 px-3">
                          <div className="font-bold text-neutral-900">{ev.clientName}</div>
                          {ev.clientPhone && (
                            <div className="text-[11px] font-mono text-neutral-500">{ev.clientPhone}</div>
                          )}
                          {ev.clientAddress && (
                            <div className="text-[10px] text-neutral-400 truncate max-w-[200px]" title={ev.clientAddress}>
                              {ev.clientAddress}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-3">
                          <div className="font-bold text-neutral-900">
                            {getAgentDisplayName(ev.originalAuthor)}
                          </div>
                          <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-neutral-100 text-neutral-700 border border-neutral-200 font-mono text-[10px]">
                            @{ev.originalAuthor}
                          </span>
                        </td>
                        <td className="py-3 px-3">
                          <div className="font-bold text-indigo-950">
                            {getAgentDisplayName(ev.changedBy)}
                          </div>
                          <div className="flex items-center gap-1 flex-wrap mt-0.5">
                            <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200 font-mono text-[10px]">
                              @{ev.changedBy}
                            </span>
                            {isDifferentActor && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300 font-bold text-[9.5px]">
                                Boshqa xodim!
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-3 space-y-1">
                          <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 text-slate-900 border border-slate-300 font-mono text-[10.5px] font-bold">
                            <Globe className="w-3 h-3 text-slate-600 shrink-0" />
                            <span>IP: {ev.ipAddress}</span>
                          </div>
                          <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-violet-50 text-violet-950 border border-violet-200 font-mono text-[10.5px] font-bold">
                            <Cpu className="w-3 h-3 text-violet-700 shrink-0" />
                            <span>MAC: {ev.macAddress}</span>
                          </div>
                          {ev.deviceInfo && (
                            <div className="text-[10px] text-neutral-500 truncate max-w-[210px]" title={ev.deviceInfo}>
                              {ev.deviceInfo}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-3 space-y-1">
                          <div>
                            <span
                              className={`inline-block px-2 py-0.5 rounded-md border text-[10px] font-extrabold uppercase tracking-wide ${
                                ev.editContext === 'reopened_after_close'
                                  ? 'bg-cyan-50 text-cyan-900 border-cyan-300'
                                  : 'bg-rose-50 text-rose-900 border-rose-300'
                              }`}
                            >
                              {ev.editContext === 'reopened_after_close'
                                ? 'Qayta ochilib tahrirlangan'
                                : 'Yopiq holatda (ochilmasdan)'}
                            </span>
                          </div>
                          <div>
                            <span className={`inline-block px-2 py-1 rounded-lg border text-[11px] font-bold ${meta.badge}`}>
                              {meta.label}
                            </span>
                          </div>
                          <div className="text-[11px] font-semibold text-neutral-800 leading-snug">
                            {ev.summary}
                          </div>
                        </td>
                        <td className="py-3 px-3 space-y-1.5">
                          {ev.changes && ev.changes.length > 0 ? (
                            <div className="space-y-1">
                              {ev.changes.map((ch, cIdx) => (
                                <div
                                  key={cIdx}
                                  className="p-2 rounded-xl bg-neutral-50 border border-neutral-200/90 text-[11px]"
                                >
                                  <div className="font-bold text-neutral-700 text-[10px] uppercase tracking-wide mb-1">
                                    {ch.field}
                                  </div>
                                  <div className="flex items-start gap-1.5 flex-wrap">
                                    <span className="px-1.5 py-0.5 rounded bg-rose-50 text-rose-800 border border-rose-200 line-through decoration-rose-400">
                                      {ch.before}
                                    </span>
                                    <ArrowRight className="w-3.5 h-3.5 text-neutral-400 shrink-0 mt-0.5" />
                                    <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-900 border border-emerald-200 font-semibold">
                                      {ch.after}
                                    </span>
                                  </div>
                                </div>
                              ))}
                            </div>
                          ) : null}
                          {ev.reason && (
                            <div className="px-2.5 py-1.5 rounded-xl bg-amber-50/80 border border-amber-200 text-[11px] text-amber-950">
                              <strong className="font-bold">Sabab / Izoh:</strong> {ev.reason}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </StickyTableWrapper>
          )}
        </div>
      )}

      {/* ========================================================= */}
      {/* 8-BLOK: MAHSULOTLAR FAOLLIGI                              */}
      {/* ========================================================= */}
      {effectiveBlockView === 'block8' && (
        <div className="bg-white rounded-3xl border border-emerald-100 shadow-xs overflow-hidden">
          <div className="p-4 sm:p-6 bg-gradient-to-r from-emerald-950 via-neutral-900 to-emerald-950 text-white flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 mb-1">
                <div className="w-8 h-8 rounded-xl bg-emerald-600 text-white flex items-center justify-center shadow-xs">
                  <TrendingUp className="w-4 h-4" />
                </div>
                <h2 className="text-base sm:text-xl font-bold font-display tracking-tight text-white">
                  8-Blok: Mahsulotlar faolligi
                </h2>
              </div>
              <p className="text-xs text-emerald-100/80">
                Faqatgina mijozlarga sotilgan miqdor hisobga olinadi (kirim, tahrirlash va qaytarishlar sotuvga qo&apos;shilmaydi)
              </p>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={handleExportProductActivityExcel}
                disabled={b8IsExporting || block8Rows.length === 0}
                className="flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 disabled:opacity-50 text-white px-3.5 py-2 rounded-xl text-xs sm:text-sm font-bold shadow-xs transition min-h-[40px] cursor-pointer shrink-0"
              >
                <Download className={`w-4 h-4 ${b8IsExporting ? 'animate-bounce' : ''}`} />
                <span>{b8IsExporting ? 'Yuklanmoqda...' : '8-Blok Excel (.xlsx)'}</span>
              </button>
            </div>
          </div>

          {/* Filtrlar va Sotilmaganlar paneli */}
          <div className="p-4 bg-neutral-50/80 border-b border-neutral-200/80 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
              {/* Qidiruv */}
              <div className="relative">
                <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
                <input
                  type="text"
                  placeholder="Mahsulot nomi yoki brend..."
                  value={b8Search}
                  onChange={(e) => setB8Search(e.target.value)}
                  className="w-full pl-9 pr-3 py-2 text-xs bg-white rounded-xl border border-neutral-300 focus:border-emerald-600 outline-none transition"
                />
              </div>

              {/* Mahsulot guruhi bo'yicha filtr */}
              <select
                value={b8SelectedGroup}
                onChange={(e) => {
                  setB8SelectedGroup(e.target.value);
                  setB8SelectedProductIds([]);
                }}
                className="w-full px-3 py-2 text-xs font-bold bg-white rounded-xl border border-neutral-300 focus:border-indigo-600 outline-none transition cursor-pointer"
                title="Mahsulot guruhi bo'yicha filtrlash"
              >
                <option value="all">Barcha guruhlar ({b8UniqueGroups.length})</option>
                <option value="__empty__">Guruhsizlar</option>
                {b8UniqueGroups.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
              </select>

              {/* Bir yoki bir nechta mahsulot tanlash */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setB8IsProductPickerOpen((prev) => !prev)}
                  className={`w-full px-3 py-2 text-xs font-bold rounded-xl border flex items-center justify-between gap-2 transition cursor-pointer ${
                    b8SelectedProductIds.length > 0
                      ? 'bg-emerald-50 border-emerald-500 text-emerald-950'
                      : 'bg-white border-neutral-300 text-neutral-800 hover:border-emerald-500'
                  }`}
                >
                  <span className="truncate">
                    {b8SelectedProductIds.length > 0
                      ? `Tanlangan mahsulotlar (${b8SelectedProductIds.length} ta)`
                      : 'Mahsulot(lar)ni tanlash'}
                  </span>
                  <ChevronDown className="w-4 h-4 shrink-0" />
                </button>

                {b8IsProductPickerOpen && (
                  <div className="absolute left-0 right-0 mt-1.5 z-40 bg-white rounded-2xl border border-neutral-300 shadow-xl p-2.5 space-y-2 min-w-[270px]">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-neutral-400" />
                      <input
                        type="text"
                        placeholder="Ro'yxatdan qidirish..."
                        value={b8ProductPickerSearch}
                        onChange={(e) => setB8ProductPickerSearch(e.target.value)}
                        className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-neutral-50 rounded-lg border border-neutral-200 focus:border-emerald-600 outline-none"
                      />
                    </div>
                    <div className="flex items-center justify-between gap-1.5 text-[11px] font-bold">
                      <button
                        type="button"
                        onClick={() =>
                          setB8SelectedProductIds(b8PickerFilteredProducts.map((p) => p.id))
                        }
                        className="px-2 py-1 rounded-lg bg-emerald-50 text-emerald-800 hover:bg-emerald-100 cursor-pointer"
                      >
                        Barchasini tanlash
                      </button>
                      <button
                        type="button"
                        onClick={() => setB8SelectedProductIds([])}
                        className="px-2 py-1 rounded-lg bg-neutral-100 text-neutral-700 hover:bg-neutral-200 cursor-pointer"
                      >
                        Tozalash
                      </button>
                      <button
                        type="button"
                        onClick={() => setB8IsProductPickerOpen(false)}
                        className="px-2 py-1 rounded-lg bg-neutral-900 text-white hover:bg-neutral-800 cursor-pointer"
                      >
                        Yopish
                      </button>
                    </div>
                    <div className="max-h-60 overflow-y-auto divide-y divide-neutral-100 border border-neutral-200 rounded-xl">
                      {b8PickerFilteredProducts.length === 0 ? (
                        <div className="p-3 text-center text-[11px] text-neutral-400">
                          Mahsulot topilmadi
                        </div>
                      ) : (
                        b8PickerFilteredProducts.map((p) => {
                          const checked = b8SelectedProductIds.includes(p.id);
                          return (
                            <label
                              key={p.id}
                              className={`flex items-center gap-2 px-2.5 py-1.5 text-xs cursor-pointer hover:bg-emerald-50/50 ${
                                checked ? 'bg-emerald-50 font-semibold text-emerald-950' : 'text-neutral-800'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleB8ProductSelection(p.id)}
                                className="rounded border-neutral-300 text-emerald-700 focus:ring-emerald-500"
                              />
                              <span className="truncate flex-1">{p.name}</span>
                              {p.brand && (
                                <span className="text-[10px] text-neutral-400 shrink-0">{p.brand}</span>
                              )}
                            </label>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Boshlanish sanasi */}
              <div className="flex items-center gap-1.5 bg-white px-2.5 py-1.5 rounded-xl border border-neutral-300">
                <span className="text-[10px] font-bold text-neutral-500 uppercase shrink-0">Dan:</span>
                <input
                  type="date"
                  value={b8UnsoldOnly ? b8EffectiveWindow.startDate : b8StartDate}
                  onChange={(e) => {
                    setB8UnsoldOnly(false);
                    setB8StartDate(e.target.value);
                  }}
                  className="w-full text-xs font-mono font-bold text-neutral-900 outline-none bg-transparent"
                />
              </div>

              {/* Tugash sanasi */}
              <div className="flex items-center gap-1.5 bg-white px-2.5 py-1.5 rounded-xl border border-neutral-300">
                <span className="text-[10px] font-bold text-neutral-500 uppercase shrink-0">Gacha:</span>
                <input
                  type="date"
                  value={b8UnsoldOnly ? b8EffectiveWindow.endDate : b8EndDate}
                  onChange={(e) => {
                    setB8UnsoldOnly(false);
                    setB8EndDate(e.target.value);
                  }}
                  className="w-full text-xs font-mono font-bold text-neutral-900 outline-none bg-transparent"
                />
              </div>

              {/* Saralash */}
              <div>
                <select
                  value={b8SortMode}
                  onChange={(e) =>
                    setB8SortMode(
                      e.target.value as 'sold_desc' | 'sold_asc' | 'name_asc' | 'name_desc'
                    )
                  }
                  className="w-full px-3 py-2 text-xs font-semibold bg-white rounded-xl border border-neutral-300 focus:border-emerald-600 outline-none cursor-pointer text-neutral-900"
                >
                  <option value="sold_desc">Sotilgani: Ko&apos;pdan kamga</option>
                  <option value="sold_asc">Sotilgani: Kamdan ko&apos;pga</option>
                  <option value="name_asc">Nomi: A → Z</option>
                  <option value="name_desc">Nomi: Z → A</option>
                </select>
              </div>
            </div>

            {/* Tezkor muddat tugmalari + N kundan beri sotilmaganlar tugmasi */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-neutral-200/70 text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-bold text-neutral-700 flex items-center gap-1 mr-1">
                  <Calendar className="w-3.5 h-3.5 text-emerald-700" />
                  <span>Muddat:</span>
                </span>
                {[
                  { id: 'all' as const, label: 'Barcha vaqt' },
                  { id: 'today' as const, label: 'Bugun' },
                  { id: 'yesterday' as const, label: 'Kecha' },
                  { id: 'last7' as const, label: 'Oxirgi 7 kun' },
                  { id: 'last30' as const, label: 'Oxirgi 30 kun' },
                  { id: 'thisMonth' as const, label: 'Shu oy' },
                ].map((preset) => {
                  const today = toLocalYMD(new Date());
                  const isActive =
                    !b8UnsoldOnly &&
                    ((preset.id === 'all' && !b8StartDate && !b8EndDate) ||
                      (preset.id === 'today' && b8StartDate === today && b8EndDate === today) ||
                      (preset.id === 'yesterday' &&
                        b8StartDate === b8ShiftDaysYmd(today, -1) &&
                        b8EndDate === b8ShiftDaysYmd(today, -1)) ||
                      (preset.id === 'last7' &&
                        b8StartDate === b8ShiftDaysYmd(today, -6) &&
                        b8EndDate === today) ||
                      (preset.id === 'last30' &&
                        b8StartDate === b8ShiftDaysYmd(today, -29) &&
                        b8EndDate === today) ||
                      (preset.id === 'thisMonth' &&
                        b8StartDate === `${today.slice(0, 8)}01` &&
                        b8EndDate === today));
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => applyB8QuickPreset(preset.id)}
                      className={`px-2.5 py-1 rounded-lg font-bold transition cursor-pointer ${
                        isActive
                          ? 'bg-emerald-700 text-white shadow-2xs'
                          : 'bg-white text-neutral-700 border border-neutral-200 hover:bg-neutral-100'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => {
                    setB8UnsoldPanelOpen((prev) => !prev);
                    if (!b8UnsoldOnly) {
                      setB8UnsoldOnly(true);
                    }
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer shadow-2xs ${
                    b8UnsoldOnly
                      ? 'bg-rose-700 hover:bg-rose-800 text-white border-rose-800'
                      : 'bg-amber-50 hover:bg-amber-100 text-amber-950 border-amber-300'
                  }`}
                >
                  <Clock className="w-3.5 h-3.5" />
                  <span>
                    {b8UnsoldOnly
                      ? `${b8EffectiveWindow.unsoldDays} kundan beri sotilmaganlar (${block8Rows.length} ta)`
                      : 'Sotilmagan mahsulotlarni ko‘rish (kun kiritish)'}
                  </span>
                </button>

                {b8UnsoldOnly && (
                  <button
                    type="button"
                    onClick={() => {
                      setB8UnsoldOnly(false);
                      setB8UnsoldPanelOpen(false);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-neutral-900 hover:bg-neutral-800 text-white text-xs font-bold transition cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>Barchasini ko&apos;rish</span>
                  </button>
                )}
              </div>
            </div>

            {/* N kun kiritish paneli */}
            {(b8UnsoldPanelOpen || b8UnsoldOnly) && (
              <div className="p-3 rounded-2xl bg-rose-50/80 border border-rose-200 flex flex-wrap items-center justify-between gap-2.5 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-bold text-rose-950">
                    Necha kundan beri umuman sotilmagan mahsulotlar:
                  </span>
                  <div className="flex items-center gap-1.5 bg-white px-2.5 py-1 rounded-xl border border-rose-300">
                    <input
                      type="number"
                      min={1}
                      max={3650}
                      value={b8UnsoldDaysInput}
                      onChange={(e) => {
                        const clean = sanitizeIntegerInputStr(e.target.value, { max: 3650 });
                        setB8UnsoldDaysInput(clean);
                        if (Number(clean) >= 1) setB8UnsoldOnly(true);
                      }}
                      placeholder="30"
                      className="w-16 font-mono font-bold text-neutral-900 outline-none text-center"
                    />
                    <span className="font-semibold text-neutral-600">kun</span>
                  </div>
                  {[7, 14, 30, 60].map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => {
                        setB8UnsoldDaysInput(String(d));
                        setB8UnsoldOnly(true);
                      }}
                      className={`px-2.5 py-1 rounded-lg font-bold transition cursor-pointer ${
                        b8UnsoldOnly && Number(b8UnsoldDaysInput) === d
                          ? 'bg-rose-700 text-white'
                          : 'bg-white text-rose-900 border border-rose-200 hover:bg-rose-100'
                      }`}
                    >
                      {d} kun
                    </button>
                  ))}
                </div>
                {b8UnsoldOnly && (
                  <div className="text-[11px] font-bold text-rose-900 bg-white px-2.5 py-1 rounded-xl border border-rose-200">
                    Davr: <span className="font-mono">{b8EffectiveWindow.startDate}</span> —{' '}
                    <span className="font-mono">{b8EffectiveWindow.endDate}</span> • Umuman sotilmagan:{' '}
                    <span className="font-mono text-rose-700">{block8Rows.length} ta</span> mahsulot
                  </div>
                )}
              </div>
            )}

            {/* Tanlangan mahsulotlar ro'yxati (chiplar) */}
            {b8SelectedProductIds.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <span className="text-[11px] font-bold text-emerald-900 mr-1">
                  Tanlangan ({b8SelectedProductIds.length}):
                </span>
                {b8SelectedProductIds.slice(0, 12).map((pid) => {
                  const prod = internalProducts.find((p) => p.id === pid);
                  if (!prod) return null;
                  return (
                    <button
                      key={pid}
                      type="button"
                      onClick={() => toggleB8ProductSelection(pid)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-100 hover:bg-emerald-200 text-emerald-950 border border-emerald-300 text-[11px] font-semibold cursor-pointer"
                    >
                      <span className="truncate max-w-[180px]">{prod.name}</span>
                      <X className="w-3 h-3 shrink-0" />
                    </button>
                  );
                })}
                {b8SelectedProductIds.length > 12 && (
                  <span className="text-[11px] font-bold text-neutral-600">
                    +{b8SelectedProductIds.length - 12} ta boshqa
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setB8SelectedProductIds([])}
                  className="text-[11px] font-bold text-rose-700 hover:underline ml-1 cursor-pointer"
                >
                  Hammasini olib tashlash
                </button>
              </div>
            )}
          </div>

          {block8Rows.length === 0 ? (
            <div className="p-12 text-center space-y-2">
              <div className="w-12 h-12 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center mx-auto">
                <Package className="w-6 h-6" />
              </div>
              <div className="text-sm font-bold text-neutral-800">
                Mos keladigan mahsulot topilmadi
              </div>
              <p className="text-xs text-neutral-500 max-w-md mx-auto">
                Qidiruv yoki tanlangan filtrlarni o&apos;zgartirib ko&apos;ring.
              </p>
            </div>
          ) : (
            <div className="p-3 sm:p-4">
              <div className="rounded-2xl border border-black overflow-hidden bg-white">
                <StickyTableWrapper>
                  <table
                    className={`w-full ${
                      b8UnsoldOnly ? 'min-w-[820px]' : 'min-w-[640px]'
                    } text-left text-xs border-collapse border border-black`}
                  >
                    <thead className="bg-emerald-50 text-neutral-900 font-bold uppercase tracking-wider text-[11px] sticky top-0 z-20">
                      <tr className="border-b-2 border-black">
                        <th className="py-3 px-3 w-16 text-center border-r border-b-2 border-black">
                          №
                        </th>
                        <th className="py-3 px-4 border-r border-b-2 border-black">
                          Mahsulot nomi
                        </th>
                        <th
                          className={`py-3 px-4 w-48 text-right border-b-2 border-black ${
                            b8UnsoldOnly ? 'border-r' : ''
                          }`}
                        >
                          Sotilgan miqdori
                        </th>
                        {b8UnsoldOnly && (
                          <>
                            <th className="py-3 px-4 w-48 text-right border-r border-b-2 border-black">
                              Hozirgi qoldiq
                            </th>
                            <th className="py-3 px-4 w-40 text-center border-b-2 border-black">
                              Kelgan sanasi
                            </th>
                          </>
                        )}
                      </tr>
                    </thead>
                    <tbody className="bg-white divide-y divide-black">
                      {block8Rows.map((row, idx) => (
                        <tr
                          key={row.product.id}
                          onClick={() => setHistoryProduct(row.product)}
                          className={`border-b border-black cursor-pointer transition-colors ${
                            idx % 2 === 1
                              ? 'bg-neutral-50/70 hover:bg-emerald-50/50'
                              : 'bg-white hover:bg-emerald-50/50'
                          }`}
                          title="Mahsulot sotuvlari va qoldiq tarixini ko'rish uchun bosing"
                        >
                          <td className="py-2.5 px-3 text-center font-mono font-bold text-neutral-700 border-r border-b border-black">
                            {idx + 1}
                          </td>
                          <td className="py-2.5 px-4 font-bold text-neutral-900 border-r border-b border-black">
                            <span>{row.product.name}</span>
                            {row.product.mark1 ? (
                              <span className="ml-1.5 text-[11px] font-semibold text-rose-700">
                                [{row.product.mark1}]
                              </span>
                            ) : null}
                            {row.product.brand ? (
                              <span className="ml-2 text-[10.5px] font-medium text-neutral-500">
                                ({row.product.brand})
                              </span>
                            ) : null}
                          </td>
                          <td
                            className={`py-2.5 px-4 text-right font-mono border-b border-black ${
                              b8UnsoldOnly ? 'border-r' : ''
                            }`}
                          >
                            <span
                              className={`inline-block px-2.5 py-0.5 rounded-lg font-extrabold border ${
                                row.soldPieces > 0
                                  ? 'bg-emerald-50 text-emerald-900 border-emerald-300'
                                  : 'bg-rose-50 text-rose-800 border-rose-200'
                              }`}
                            >
                              {formatNumber(row.soldPieces)} {row.unitLabel}
                            </span>
                          </td>
                          {b8UnsoldOnly && (
                            <>
                              <td className="py-2.5 px-4 text-right font-mono font-bold text-neutral-900 border-r border-b border-black whitespace-nowrap">
                                <span
                                  className={`inline-block px-2.5 py-0.5 rounded-lg border ${
                                    row.currentPieces > 0
                                      ? 'bg-blue-50 text-blue-900 border-blue-200'
                                      : 'bg-neutral-100 text-neutral-600 border-neutral-300'
                                  }`}
                                >
                                  {row.currentStockFormatted}
                                </span>
                              </td>
                              <td className="py-2.5 px-4 text-center font-mono text-neutral-800 border-b border-black whitespace-nowrap">
                                <div className="font-bold">
                                  {row.lastArrivalDate ? formatDateDMY(row.lastArrivalDate) : '-'}
                                </div>
                                {row.initialIntakeDate &&
                                  row.initialIntakeDate !== row.lastArrivalDate && (
                                    <div className="text-[10px] text-neutral-500 font-sans mt-0.5">
                                      Boshi: {formatDateDMY(row.initialIntakeDate)}
                                    </div>
                                  )}
                              </td>
                            </>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </StickyTableWrapper>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ========================================================= */}
      {/* 9-BLOK: MIJOZLAR FAOLLIGI                                 */}
      {/* ========================================================= */}
      {effectiveBlockView === 'block9' && (
        <div className="bg-white rounded-3xl border border-amber-200 shadow-xs overflow-hidden">
          <div className="p-4 sm:p-6 bg-gradient-to-r from-amber-950 via-neutral-900 to-amber-950 text-white flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 mb-1">
                <div className="w-8 h-8 rounded-xl bg-amber-600 text-white flex items-center justify-center shadow-xs">
                  <Users className="w-4 h-4" />
                </div>
                <h2 className="text-base sm:text-xl font-bold font-display tracking-tight text-white">
                  9-Blok: Mijozlar faolligi
                </h2>
              </div>
              <p className="text-xs text-amber-100/80">
                Kun kiriting va shu muddatdan beri to&apos;lov qilmagan mijozlar hamda ularning oxirgi to&apos;lovi holatini ko&apos;ring
              </p>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={handleExportClientActivityExcel}
                disabled={b9IsExporting || block9Rows.length === 0}
                className="flex items-center gap-2 bg-amber-600 hover:bg-amber-700 active:bg-amber-800 disabled:opacity-50 text-white px-3.5 py-2 rounded-xl text-xs sm:text-sm font-bold shadow-xs transition min-h-[40px] cursor-pointer shrink-0"
              >
                <Download className={`w-4 h-4 ${b9IsExporting ? 'animate-bounce' : ''}`} />
                <span>{b9IsExporting ? 'Yuklanmoqda...' : '9-Blok Excel (.xlsx)'}</span>
              </button>
            </div>
          </div>

          {/* Filtrlar */}
          <div className="p-4 bg-neutral-50/80 border-b border-neutral-200/80 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 items-end">
              <div>
                <label className="block text-[11px] font-bold text-neutral-700 mb-1">
                  Necha kundan beri to&apos;lov qilmagan (kun)
                </label>
                <input
                  type="number"
                  min={1}
                  inputMode="numeric"
                  placeholder="Masalan: 30"
                  value={b9DaysInput}
                  onChange={(e) => setB9DaysInput(e.target.value.replace(/[^\d]/g, ''))}
                  className="w-full px-3 py-2 text-xs font-mono font-bold bg-white rounded-xl border border-neutral-300 focus:border-amber-600 outline-none transition"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-neutral-700 mb-1">
                  Mijoz yoki agent qidirish
                </label>
                <div className="relative">
                  <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
                  <input
                    type="text"
                    placeholder="Mijoz nomi, hudud..."
                    value={b9Search}
                    onChange={(e) => setB9Search(e.target.value)}
                    className="w-full pl-9 pr-3 py-2 text-xs bg-white rounded-xl border border-neutral-300 focus:border-amber-600 outline-none transition"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-neutral-700 mb-1">
                  Saralash
                </label>
                <select
                  value={b9SortMode}
                  onChange={(e) => setB9SortMode(e.target.value as 'days_desc' | 'debt_desc' | 'name_asc')}
                  className="w-full px-3 py-2 text-xs font-bold bg-white rounded-xl border border-neutral-300 focus:border-amber-600 outline-none transition cursor-pointer"
                >
                  <option value="days_desc">Eng uzoq to&apos;lov qilmaganlar</option>
                  <option value="debt_desc">Eng katta qarz bo&apos;yicha</option>
                  <option value="name_asc">Mijoz nomi bo&apos;yicha (A–Z)</option>
                </select>
              </div>

              <div className="flex items-center gap-1.5 flex-wrap">
                {[7, 15, 30, 60].map((d) => {
                  const active = b9DaysInput === String(d);
                  return (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setB9DaysInput(active ? '' : String(d))}
                      className={`px-2.5 py-2 rounded-xl text-xs font-bold border transition cursor-pointer ${
                        active
                          ? 'bg-amber-600 text-white border-amber-700 shadow-2xs'
                          : 'bg-white text-neutral-800 border-neutral-300 hover:bg-amber-50'
                      }`}
                    >
                      {d} kun
                    </button>
                  );
                })}
                {(b9DaysInput || b9Search) && (
                  <button
                    type="button"
                    onClick={() => {
                      setB9DaysInput('');
                      setB9Search('');
                    }}
                    className="px-2.5 py-2 rounded-xl text-xs font-bold bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100 transition cursor-pointer"
                  >
                    Tozalash
                  </button>
                )}
              </div>
            </div>

            {b9ParsedMinDays !== null && (
              <div className="text-xs font-bold text-amber-900 bg-amber-50 border border-amber-300 rounded-xl px-3 py-2 flex items-center justify-between flex-wrap gap-2">
                <span>
                  Oxirgi <span className="font-mono text-amber-950">{b9ParsedMinDays}</span> kundan beri umuman to&apos;lov qilmagan mijozlar ko&apos;rsatilmoqda
                </span>
                <span className="font-mono text-rose-700">{block9Rows.length} ta mijoz</span>
              </div>
            )}
          </div>

          {block9Rows.length === 0 ? (
            <div className="p-12 text-center space-y-2">
              <div className="w-12 h-12 rounded-2xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center mx-auto">
                <Users className="w-6 h-6" />
              </div>
              <div className="text-sm font-bold text-neutral-800">
                Mos keladigan mijoz topilmadi
              </div>
              <p className="text-xs text-neutral-500 max-w-md mx-auto">
                Kiritilgan kunlar soni yoki qidiruv so&apos;zini o&apos;zgartirib ko&apos;ring.
              </p>
            </div>
          ) : (
            <div className="p-3 sm:p-4">
              <div className="rounded-2xl border border-black overflow-hidden bg-white">
                <StickyTableWrapper>
                  <table className="w-full min-w-[960px] text-left text-xs border-collapse border border-black">
                    <thead className="bg-amber-50 text-neutral-900 font-bold uppercase tracking-wider text-[11px] sticky top-0 z-20">
                      <tr className="border-b-2 border-black">
                        <th className="py-3 px-3 w-14 text-center border-r border-b-2 border-black">
                          №
                        </th>
                        <th className="py-3 px-4 border-r border-b-2 border-black">
                          Mijoz nomi
                        </th>
                        <th className="py-3 px-4 w-52 text-right border-r border-b-2 border-black">
                          Qarzdorlik / Haqdorlik
                        </th>
                        <th className="py-3 px-4 w-72 border-r border-b-2 border-black">
                          Oxirgi to&apos;lov (sanasi, kimga va summasi)
                        </th>
                        <th className="py-3 px-4 w-64 border-b-2 border-black">
                          Oxirgi mahsulot olish (sanasi va summasi)
                        </th>
                      </tr>
                    </thead>
                    <tbody className="bg-white divide-y divide-black">
                      {block9Rows.map((row, idx) => (
                        <tr
                          key={row.client.id}
                          className={`border-b border-black transition-colors ${
                            idx % 2 === 1
                              ? 'bg-neutral-50/70 hover:bg-amber-50/40'
                              : 'bg-white hover:bg-amber-50/40'
                          }`}
                        >
                          <td className="py-2.5 px-3 text-center font-mono font-bold text-neutral-700 border-r border-b border-black">
                            {idx + 1}
                          </td>
                          <td className="py-2.5 px-4 font-bold text-neutral-900 border-r border-b border-black">
                            <div>{row.client.name}</div>
                            {(row.client.region || row.client.district) && (
                              <div className="text-[10.5px] font-medium text-neutral-500 mt-0.5">
                                {[row.client.region, row.client.district].filter(Boolean).join(', ')}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono border-r border-b border-black whitespace-nowrap">
                            {row.currentDebt > 0 ? (
                              <span className="inline-block px-2.5 py-0.5 rounded-lg font-extrabold bg-rose-50 text-rose-800 border border-rose-300">
                                Qarzdor: {formatMoney(row.currentDebt)}
                              </span>
                            ) : row.currentAdvance > 0 ? (
                              <span className="inline-block px-2.5 py-0.5 rounded-lg font-extrabold bg-emerald-50 text-emerald-800 border border-emerald-300">
                                Haqdor: {formatMoney(row.currentAdvance)}
                              </span>
                            ) : (
                              <span className="inline-block px-2.5 py-0.5 rounded-lg font-bold bg-neutral-100 text-neutral-600 border border-neutral-300">
                                0 USD
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-4 border-r border-b border-black">
                            {row.lastPayment ? (
                              <div className="space-y-0.5">
                                <div className="flex items-center justify-between gap-2 flex-wrap">
                                  <span className="font-mono font-bold text-neutral-900">
                                    {formatDateDMY(row.lastPayment.dateYmd)}
                                  </span>
                                  {row.daysSinceLastPayment !== null && (
                                    <span className="text-[10.5px] font-mono font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-950 border border-amber-300">
                                      {row.daysSinceLastPayment === 0
                                        ? 'Bugun'
                                        : `${row.daysSinceLastPayment} kun oldin`}
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] text-neutral-700 flex items-center justify-between gap-2 flex-wrap">
                                  <span>
                                    Kimga:{' '}
                                    <strong className="text-neutral-900">
                                      {row.recipientDisplay || 'Noma\'lum'}
                                    </strong>
                                  </span>
                                  <span className="font-mono font-extrabold text-emerald-800">
                                    {formatMoney(row.lastPayment.amountUsd)}
                                  </span>
                                </div>
                              </div>
                            ) : (
                              <span className="inline-block px-2.5 py-0.5 rounded-lg text-[11px] font-bold bg-rose-50 text-rose-800 border border-rose-200">
                                To&apos;lov qilmagan
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-4 border-b border-black">
                            {row.lastProduct ? (
                              <div className="space-y-0.5">
                                <div className="flex items-center justify-between gap-2 flex-wrap">
                                  <span className="font-mono font-bold text-neutral-900">
                                    {formatDateDMY(row.lastProduct.dateYmd)}
                                  </span>
                                  {row.daysSinceLastProduct !== null && (
                                    <span className="text-[10.5px] font-mono font-bold px-1.5 py-0.5 rounded bg-sky-100 text-sky-950 border border-sky-300">
                                      {row.daysSinceLastProduct === 0
                                        ? 'Bugun'
                                        : `${row.daysSinceLastProduct} kun oldin`}
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] text-neutral-700 flex items-center justify-between gap-2 flex-wrap">
                                  <span>
                                    {row.lastProduct.totalQty > 0 ? (
                                      <>
                                        Miqdor:{' '}
                                        <strong className="font-mono text-neutral-900">
                                          {row.lastProduct.totalQty} ta
                                        </strong>
                                      </>
                                    ) : (
                                      <span className="text-neutral-500">Summa:</span>
                                    )}
                                  </span>
                                  <span className="font-mono font-extrabold text-sky-900">
                                    {formatMoney(row.lastProduct.amountUsd)}
                                  </span>
                                </div>
                              </div>
                            ) : (
                              <span className="inline-block px-2.5 py-0.5 rounded-lg text-[11px] font-bold bg-neutral-100 text-neutral-600 border border-neutral-300">
                                Mahsulot olmagan
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </StickyTableWrapper>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Modal: 2-Blok To'lov kunlari batafsil */}
      {selectedB2PaymentDetail && (() => {
        const activeMonthObj = selectedB2PaymentDetail.months.find(
          (m) => m.month === selectedB2PaymentDetail.monthNumber
        );
        const rowsToShow = (activeMonthObj?.paymentDetails || []).map((pd) => ({
          ...pd,
          monthName: selectedB2PaymentDetail.monthName,
        }));

        const totalShownUsd = rowsToShow.reduce((s, r) => s + (r.usdAmount || 0), 0);
        const totalProductUsd = rowsToShow
          .filter((r) => r.kind === 'mahsulot')
          .reduce((s, r) => s + (r.usdAmount || 0), 0);
        const totalPlainUsd = rowsToShow
          .filter((r) => r.kind === 'shunchaki')
          .reduce((s, r) => s + (r.usdAmount || 0), 0);

        return (
          <div
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-150"
          >
            <div className="bg-white rounded-3xl max-w-3xl w-full max-h-[88vh] flex flex-col shadow-2xl border border-emerald-200 overflow-hidden">
              <div className="p-4 sm:p-5 bg-gradient-to-r from-emerald-900 via-teal-900 to-emerald-950 text-white flex items-start justify-between gap-3">
                <div>
                  <div className="text-[11px] uppercase tracking-wider font-bold text-emerald-300">
                    Mijoz to&apos;lov kunlari batafsil
                  </div>
                  <h3 className="text-base sm:text-lg font-bold font-display text-white mt-0.5">
                    {selectedB2PaymentDetail.client.name} — {selectedB2PaymentDetail.monthName} ({selectedYear})
                  </h3>
                  <div className="text-xs text-emerald-100/80 mt-0.5 font-mono">
                    {selectedB2PaymentDetail.client.phone}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedB2PaymentDetail(null)}
                  className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white transition cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-4 bg-emerald-50/70 border-b border-emerald-200 flex flex-wrap items-center gap-2 text-xs">
                <div className="px-3 py-1.5 rounded-xl bg-white border border-emerald-200">
                  <span className="text-neutral-500 mr-1">Jami to&apos;lov:</span>
                  <strong className="font-mono text-emerald-800">{formatMoney(totalShownUsd)}</strong>
                </div>
                <div className="px-3 py-1.5 rounded-xl bg-white border border-emerald-200">
                  <span className="text-neutral-500 mr-1">Mahsulot uchun:</span>
                  <strong className="font-mono text-emerald-700">{formatMoney(totalProductUsd)}</strong>
                </div>
                <div className="px-3 py-1.5 rounded-xl bg-white border border-blue-200">
                  <span className="text-neutral-500 mr-1">Shunchaki to&apos;lov:</span>
                  <strong className="font-mono text-blue-700">{formatMoney(totalPlainUsd)}</strong>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
                {rowsToShow.length === 0 ? (
                  <div className="py-10 text-center text-xs text-neutral-500">
                    Tanlangan davr uchun to'lov kunlari qayd etilmagan.
                  </div>
                ) : (
                  rowsToShow.map((pd, i) => (
                    <div
                      key={pd.id || i}
                      className="p-3 rounded-2xl border border-neutral-200 bg-white hover:border-emerald-300 transition flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs"
                    >
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-neutral-100 text-neutral-900 font-mono font-bold">
                            <Calendar className="w-3.5 h-3.5 text-emerald-700" />
                            <span>{formatDate(pd.timestamp)}</span>
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-lg font-bold text-[10.5px] border ${
                              pd.kind === 'mahsulot'
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                : 'bg-blue-50 text-blue-800 border-blue-200'
                            }`}
                          >
                            {pd.kind === 'mahsulot' ? 'Mahsulot + To‘lov' : "Shunchaki to'lov"}
                          </span>
                          {pd.paymentMethod && (
                            <span className="px-2 py-0.5 rounded-lg bg-amber-50 text-amber-900 border border-amber-200 font-semibold text-[10.5px]">
                              {pd.paymentMethod}
                            </span>
                          )}
                          {pd.author && (
                            <span className="text-[11px] font-semibold text-neutral-600">
                              Qabul qilgan: {getAgentDisplayName(pd.author)} (@{pd.author})
                            </span>
                          )}
                        </div>
                        {pd.productsSummary && (
                          <div className="text-[11px] text-neutral-700 font-medium">
                            <strong>Mahsulotlar:</strong> {pd.productsSummary}
                          </div>
                        )}
                        {pd.paymentSplits && pd.paymentSplits.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                            {pd.paymentSplits.map((sp, sIdx) => (
                              <span
                                key={sIdx}
                                className="px-2 py-0.5 rounded bg-neutral-100 border border-neutral-200 text-[10px] font-mono text-neutral-800"
                              >
                                {sp.methodLabel}: {formatMoney(sp.amount)}
                                {sp.amountUzs ? ` (${formatNumber(sp.amountUzs)} so'm)` : ''}
                              </span>
                            ))}
                          </div>
                        )}
                        {pd.note && (
                          <div className="text-[11px] text-neutral-500 italic">
                            Izoh: {pd.note}
                          </div>
                        )}
                      </div>

                      <div className="text-right shrink-0">
                        <div className="text-sm font-extrabold font-mono text-emerald-700">
                          {formatMoney(pd.usdAmount)}
                        </div>
                        {pd.uzsAmount && pd.uzsAmount > 0 ? (
                          <div className="text-[10.5px] font-mono text-neutral-500">
                            {formatNumber(pd.uzsAmount)} so'm
                            {pd.exchangeRate ? ` (kurs: ${formatNumber(pd.exchangeRate)})` : ''}
                          </div>
                        ) : null}
                      </div>
                    </div>
                  ))
                )}
              </div>

              <div className="p-3.5 bg-neutral-50 border-t border-neutral-200 flex justify-end">
                <button
                  type="button"
                  onClick={() => setSelectedB2PaymentDetail(null)}
                  className="px-5 py-2 rounded-xl bg-neutral-900 hover:bg-neutral-800 text-white text-xs font-bold cursor-pointer"
                >
                  Yopish
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Modal: 3-Blok Oylik Qarzga / Qarzsiz mahsulotlar va Eski qarz to'lovlari batafsil */}
      {selectedB3CellDetail && (() => {
        const { client, monthName, mode, monthData } = selectedB3CellDetail;
        const isCredit = mode === 'credit';
        const isPaid = mode === 'paid';
        const productItems: Block3ProductDetailItem[] = isCredit
          ? monthData.onCredit.items || []
          : isPaid
          ? monthData.paid.items || []
          : [];
        const debtPaymentItems: Block3DebtPaymentDetailItem[] =
          mode === 'debt_payment' ? monthData.debtPayments || [] : [];

        const totalUsd = isCredit
          ? monthData.onCredit.totalSum
          : isPaid
          ? monthData.paid.totalSum
          : monthData.debtPaymentSum || 0;

        const headerGradient = isCredit
          ? 'from-rose-900 via-rose-800 to-neutral-900'
          : isPaid
          ? 'from-emerald-900 via-teal-900 to-emerald-950'
          : 'from-blue-900 via-indigo-900 to-neutral-900';

        const subtitleText = isCredit
          ? 'Qarzga berilgan mahsulotlar'
          : isPaid
          ? 'Qarzsiz berilgan mahsulotlar'
          : "Eski qarzdorlik uchun to'lovlar";

        return (
          <div
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-150"
          >
            <div className="bg-white rounded-3xl max-w-3xl w-full max-h-[88vh] flex flex-col shadow-2xl border border-neutral-200 overflow-hidden">
              <div className={`p-4 sm:p-5 bg-gradient-to-r ${headerGradient} text-white flex items-start justify-between gap-3`}>
                <div>
                  <div className="text-[11px] uppercase tracking-wider font-bold text-white/80">
                    {subtitleText}
                  </div>
                  <h3 className="text-base sm:text-lg font-bold font-display text-white mt-0.5">
                    {client.name} — {monthName} ({delivYear})
                  </h3>
                  <div className="text-xs text-white/75 mt-0.5 font-mono">
                    {client.phone}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedB3CellDetail(null)}
                  className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white transition cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-4 bg-neutral-50 border-b border-neutral-200 flex flex-wrap items-center gap-2 text-xs">
                <div className="px-3 py-1.5 rounded-xl bg-white border border-neutral-200">
                  <span className="text-neutral-500 mr-1">Jami summa:</span>
                  <strong
                    className={`font-mono ${
                      isCredit ? 'text-rose-700' : isPaid ? 'text-emerald-700' : 'text-blue-700'
                    }`}
                  >
                    {formatMoney(totalUsd)}
                  </strong>
                </div>
                {mode !== 'debt_payment' ? (
                  <div className="px-3 py-1.5 rounded-xl bg-white border border-neutral-200">
                    <span className="text-neutral-500 mr-1">Mahsulot yozuvlari:</span>
                    <strong className="font-mono text-neutral-900">{productItems.length} ta</strong>
                  </div>
                ) : (
                  <div className="px-3 py-1.5 rounded-xl bg-white border border-neutral-200">
                    <span className="text-neutral-500 mr-1">To&apos;lovlar soni:</span>
                    <strong className="font-mono text-neutral-900">{debtPaymentItems.length} ta</strong>
                  </div>
                )}
              </div>

              <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
                {mode !== 'debt_payment' ? (
                  productItems.length === 0 ? (
                    <div className="py-10 text-center text-xs text-neutral-500">
                      Ushbu oy uchun berilgan mahsulotlar ma&apos;lumoti topilmadi.
                    </div>
                  ) : (
                    productItems.map((pi, idx) => (
                      <div
                        key={pi.id || idx}
                        className="p-3 rounded-2xl border border-neutral-200 bg-white hover:border-rose-300 transition flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs"
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="w-6 h-6 rounded-lg bg-neutral-100 text-neutral-700 font-mono font-bold text-[11px] flex items-center justify-center shrink-0">
                              {idx + 1}
                            </span>
                            <span className="font-bold text-neutral-900 text-sm">
                              {pi.name}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-lg font-bold text-[10.5px] border ${
                                isCredit
                                  ? 'bg-rose-50 text-rose-800 border-rose-200'
                                  : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              }`}
                            >
                              {pi.paymentLabel || (isCredit ? 'Qarzga' : 'Qarzsiz')}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 flex-wrap text-[11px] text-neutral-600">
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-neutral-100 font-mono font-semibold text-neutral-800">
                              <Calendar className="w-3 h-3 text-neutral-500" />
                              <span>{formatDate(pi.timestamp)}</span>
                            </span>
                            {pi.author && (
                              <span className="font-semibold text-neutral-600">
                                Agent: {getAgentDisplayName(pi.author)} (@{pi.author})
                              </span>
                            )}
                          </div>
                          {pi.note && (
                            <div className="text-[11px] text-neutral-500 italic">
                              Izoh: {pi.note}
                            </div>
                          )}
                        </div>

                        <div className="text-right shrink-0 font-mono">
                          <div className="text-xs font-bold text-neutral-800">
                            {formatNumber(pi.quantity)} {pi.unit} × {formatMoney(pi.unitPrice)}
                          </div>
                          <div
                            className={`text-sm font-extrabold ${
                              isCredit ? 'text-rose-700' : 'text-emerald-700'
                            }`}
                          >
                            {formatMoney(pi.totalPrice)}
                          </div>
                        </div>
                      </div>
                    ))
                  )
                ) : debtPaymentItems.length === 0 ? (
                  <div className="py-10 text-center text-xs text-neutral-500">
                    Ushbu oy uchun eski qarz to&apos;lovlari topilmadi.
                  </div>
                ) : (
                  debtPaymentItems.map((dp, idx) => (
                    <div
                      key={dp.id || idx}
                      className="p-3 rounded-2xl border border-neutral-200 bg-white hover:border-blue-300 transition flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs"
                    >
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="w-6 h-6 rounded-lg bg-neutral-100 text-neutral-700 font-mono font-bold text-[11px] flex items-center justify-center shrink-0">
                            {idx + 1}
                          </span>
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-neutral-100 text-neutral-900 font-mono font-bold">
                            <Calendar className="w-3.5 h-3.5 text-blue-700" />
                            <span>{formatDate(dp.timestamp)}</span>
                          </span>
                          {dp.paymentMethod && (
                            <span className="px-2 py-0.5 rounded-lg bg-blue-50 text-blue-900 border border-blue-200 font-semibold text-[10.5px]">
                              {dp.paymentMethod}
                            </span>
                          )}
                          {dp.author && (
                            <span className="text-[11px] font-semibold text-neutral-600">
                              Qabul qilgan: {getAgentDisplayName(dp.author)} (@{dp.author})
                            </span>
                          )}
                        </div>
                        {dp.paymentSplits && dp.paymentSplits.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                            {dp.paymentSplits.map((sp, sIdx) => (
                              <span
                                key={sIdx}
                                className="px-2 py-0.5 rounded bg-neutral-100 border border-neutral-200 text-[10px] font-mono text-neutral-800"
                              >
                                {sp.methodLabel}: {formatMoney(sp.amount)}
                                {sp.amountUzs ? ` (${formatNumber(sp.amountUzs)} so'm)` : ''}
                              </span>
                            ))}
                          </div>
                        )}
                        {dp.note && (
                          <div className="text-[11px] text-neutral-500 italic">
                            Izoh: {dp.note}
                          </div>
                        )}
                      </div>

                      <div className="text-right shrink-0">
                        <div className="text-sm font-extrabold font-mono text-blue-700">
                          {formatMoney(dp.usdAmount)}
                        </div>
                        {dp.uzsAmount && dp.uzsAmount > 0 ? (
                          <div className="text-[10.5px] font-mono text-neutral-500">
                            {formatNumber(dp.uzsAmount)} so&apos;m
                            {dp.exchangeRate ? ` (kurs: ${formatNumber(dp.exchangeRate)})` : ''}
                          </div>
                        ) : null}
                      </div>
                    </div>
                  ))
                )}
              </div>

              <div className="p-3.5 bg-neutral-50 border-t border-neutral-200 flex justify-end">
                <button
                  type="button"
                  onClick={() => setSelectedB3CellDetail(null)}
                  className="px-5 py-2 rounded-xl bg-neutral-900 hover:bg-neutral-800 text-white text-xs font-bold cursor-pointer"
                >
                  Yopish
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Tasdiqlash modali: Mahsulotni ombordan o'chirish */}
      {confirmDeleteWarehouseProduct && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150"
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
                  Ombor zaxirasi va butun bazadan o'chirish
                </p>
              </div>
            </div>

            <div className="p-3.5 rounded-2xl bg-rose-50/70 border border-rose-200 text-xs text-rose-950 space-y-2">
              <p className="font-semibold text-neutral-900 text-sm">
                Ushbu mahsulotni ombordan o'chirib yuborishga ishonchingiz komilmi?
              </p>
              <div className="p-2.5 rounded-xl bg-white border border-rose-200/80 space-y-1">
                <div className="font-bold text-neutral-900">
                  {confirmDeleteWarehouseProduct.brand} — {confirmDeleteWarehouseProduct.name}
                </div>
                <div className="text-neutral-600 flex items-center gap-2">
                  <span>Ombor qoldig'i:</span>
                  <strong className="text-emerald-800 font-mono">
                    {confirmDeleteWarehouseProduct.totalPieces.toLocaleString()} dona
                  </strong>
                  {confirmDeleteWarehouseProduct.packageUnitName && (confirmDeleteWarehouseProduct.piecesPerPackage || 1) > 1 && (
                    <span className="text-neutral-500">
                      ({Math.floor(confirmDeleteWarehouseProduct.totalPieces / (confirmDeleteWarehouseProduct.piecesPerPackage || 1))} {confirmDeleteWarehouseProduct.packageUnitName})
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
                onClick={() => setConfirmDeleteWarehouseProduct(null)}
                className="px-4 py-2.5 rounded-xl border border-neutral-200 text-xs font-semibold text-neutral-700 hover:bg-neutral-50 min-h-[42px] cursor-pointer"
              >
                Bekor qilish
              </button>
              <button
                type="button"
                onClick={() => {
                  const id = confirmDeleteWarehouseProduct.id;
                  setConfirmDeleteWarehouseProduct(null);
                  if (onDeleteWarehouseProduct) {
                    onDeleteWarehouseProduct(id);
                  }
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

      <ProductDeliveryHistoryModal
        isOpen={!!historyProduct}
        onClose={() => setHistoryProduct(null)}
        product={historyProduct}
        dailyPlans={internalPlans}
        clients={internalClients}
        userRole="admin"
      />
    </div>
  );
};
