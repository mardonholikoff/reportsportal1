import React, { useState, useEffect, useMemo } from 'react';
import { Client, ProductItem, WarehouseProduct } from '../types';
import {
  formatMoney,
  getInitialDebtForClient,
  getInitialAdvanceForClient,
  hasClientCreationLog,
  getClientSubsequentOpsBreakdown,
  computeExpectedBalanceFromInitial,
  getAssignableAgents,
  getClientAssignedAgent,
  getAgentDisplayName,
} from '../utils/format';
import { UZBEKISTAN_REGIONS, formatAddress, parseLegacyAddress } from '../utils/location';
import {
  sanitizePhoneInput,
  sanitizeIntegerInputStr,
  sanitizeNonNegativeNumber,
  sanitizeFiniteNumber,
  sanitizeTextSafe,
} from '../utils/inputSanitizers';
import { storageService } from '../services/storage';
import { guardOfflineMutation } from '../utils/offlineGuard';
import {
  convertQuantityToPieces,
  buildWarehouseChronologyMap,
  resolveWarehouseProductIntakeDate,
  isMatchingWarehouseProduct,
} from '../utils/warehouseChronology';
import { UsdConverterPanel } from './UsdConverterPanel';
import { NakladnoyModal, NakladnoyData } from './NakladnoyModal';
import { ExcelClientImporter, ImportedClientPayload } from './ExcelClientImporter';
import { WarehouseProductSearchSelect } from './ExecutePlanModal';
import {
  X,
  Plus,
  Trash2,
  Package,
  AlertCircle,
  Check,
  CreditCard,
  Phone,
  Printer,
  Percent,
  DollarSign,
  FileSpreadsheet,
  UserPlus,
  AlertTriangle,
} from 'lucide-react';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onSave: (clientData: Omit<Client, 'id' | 'createdAt' | 'updatedAt' | 'syncStatus'>) => void;
  onBulkImport?: (clientsData: ImportedClientPayload[]) => void;
  editingClient?: Client | null;
  currentUserUsername?: string;
  userRole?: 'admin' | 'agent';
  initialMode?: 'single' | 'excel';
}

const emptyProduct = (): ProductItem => ({
  id: 'prod_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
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

export const ClientFormModal: React.FC<Props> = ({
  isOpen,
  onClose,
  onSave,
  onBulkImport,
  editingClient,
  currentUserUsername = 'adminc',
  userRole,
  initialMode = 'single',
}) => {
  const isAdminUser =
    userRole === 'admin' ||
    currentUserUsername === 'adminc' ||
    currentUserUsername === 'adminc1';

  const [entryMode, setEntryMode] = useState<'single' | 'excel'>('single');
  const [clientCode, setClientCode] = useState('');
  const [name, setName] = useState('');
  const [contactName, setContactName] = useState('');
  const [assignedAgent, setAssignedAgent] = useState<string>('');
  const BUSINESS_TYPE_OPTIONS = ["Do'kon", 'Servis', 'Moy almashtirish'] as const;
  type BusinessTypeOption = (typeof BUSINESS_TYPE_OPTIONS)[number];
  const parseBusinessTypes = (raw?: string | null): BusinessTypeOption[] => {
    if (!raw) return [];
    const parts = raw
      .split(/[,/+]+/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    return BUSINESS_TYPE_OPTIONS.filter((opt) =>
      parts.some((p) => p === opt.toLowerCase() || raw.toLowerCase().includes(opt.toLowerCase()))
    );
  };
  const [businessTypes, setBusinessTypes] = useState<BusinessTypeOption[]>([]);
  const [employeesCount, setEmployeesCount] = useState('');
  const [apprenticesInfo, setApprenticesInfo] = useState('');
  const [mainOils, setMainOils] = useState('');
  const [sparePartsInfo, setSparePartsInfo] = useState('');
  const [workStartDate, setWorkStartDate] = useState('');
  const [dayOff, setDayOff] = useState('');
  const [phones, setPhones] = useState<string[]>(['']);
  // 3 ta joylashuv formasi: Viloyat/shahar, Tuman, Mo'ljal
  const [region, setRegion] = useState('');
  const [district, setDistrict] = useState('');
  const [landmark, setLandmark] = useState('');

  const [products, setProducts] = useState<ProductItem[]>([]);

  // Order-level bidirectional discount (optional convenience alongside per-product discount)
  const [orderDiscountPercent, setOrderDiscountPercent] = useState<number | ''>('');
  const [orderDiscountAmount, setOrderDiscountAmount] = useState<number | ''>('');

  // Mahsulotlar qarzga (nasiya) yoki naqdga berilganini belgilash
  const [initialDebtAmount, setInitialDebtAmount] = useState<number | ''>('');
  const [initialDebtDate, setInitialDebtDate] = useState<string>('');
  const [currentDebtAmount, setCurrentDebtAmount] = useState<number | ''>('');
  const [hasManuallyEditedCurrentBalance, setHasManuallyEditedCurrentBalance] = useState<boolean>(false);
  const [isGivenOnCredit, setIsGivenOnCredit] = useState<boolean>(true);
  const [creditDebtAmount, setCreditDebtAmount] = useState<number | ''>('');
  const [hasManuallyEditedDebt, setHasManuallyEditedDebt] = useState<boolean>(false);

  const [currentAdvance, setCurrentAdvance] = useState<number | ''>('');
  const [notes, setNotes] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const [rowStockNotices, setRowStockNotices] = useState<Record<number, string>>({});
  const [storageTick, setStorageTick] = useState(0);

  // Nakladnoy preview modal state
  const [nakladnoyData, setNakladnoyData] = useState<NakladnoyData | null>(null);
  const [confirmDeleteModal, setConfirmDeleteModal] = useState<{
    title: string;
    description: string;
    onConfirm: () => void;
  } | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    return storageService.subscribe(() => {
      setStorageTick((t) => t + 1);
    });
  }, [isOpen]);

  // Load warehouse products enriched with live chronological stock (matches warehouse tables)
  const warehouseProducts = useMemo<WarehouseProduct[]>(() => {
    if (!isOpen) return [];
    const rawProducts = storageService.getWarehouseProducts();
    if (rawProducts.length === 0) return [];
    const chronMap = buildWarehouseChronologyMap(
      rawProducts,
      storageService.getDailyPlans(),
      storageService.getClients()
    );
    return rawProducts.map((wh) => {
      const chron = chronMap.get(wh.id);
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
  }, [isOpen, storageTick]);

  const oldPiecesByWhId = useMemo(() => {
    const map = new Map<string, number>();
    if (!editingClient) return map;
    (editingClient.products || []).forEach((op) => {
      const wh = op.warehouseId
        ? warehouseProducts.find((w) => w.id === op.warehouseId)
        : warehouseProducts.find((w) => isMatchingWarehouseProduct(w, op, warehouseProducts));
      if (!wh) return;
      const pcs = convertQuantityToPieces(wh, Number(op.quantity) || 0, op.unit);
      if (pcs > 0) {
        map.set(wh.id, (map.get(wh.id) || 0) + pcs);
      }
    });
    return map;
  }, [editingClient, warehouseProducts]);

  const getBaseAvailablePiecesForWh = (whId: string): number => {
    const wh = warehouseProducts.find((w) => w.id === whId);
    if (!wh) return 0;
    const oldPcs = oldPiecesByWhId.get(whId) || 0;
    return Math.max(0, Math.round(((wh.totalPieces || 0) + oldPcs) * 100) / 100);
  };

  const getRowAvailablePieces = (
    rowIdx: number,
    whId: string,
    rowsList: ProductItem[] = products
  ): number => {
    const wh = warehouseProducts.find((w) => w.id === whId);
    if (!wh) return 0;
    const baseAvail = getBaseAvailablePiecesForWh(whId);
    const otherRowsPieces = rowsList.reduce((sum, other, oIdx) => {
      if (oIdx === rowIdx) return sum;
      const matchesWh =
        other.warehouseId === whId ||
        (!other.warehouseId &&
          other.name &&
          isMatchingWarehouseProduct(wh, other, warehouseProducts));
      if (!matchesWh) return sum;
      const qty = Number(other.quantity) || 0;
      if (qty <= 0) return sum;
      return sum + convertQuantityToPieces(wh, qty, other.unit);
    }, 0);
    return Math.max(0, Math.round((baseAvail - otherRowsPieces) * 100) / 100);
  };

  const getMaxQtyInUnit = (
    wh: WarehouseProduct,
    availPieces: number,
    targetUnit?: string
  ): number => {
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

  // Aktual jami (chegirmalardan oldin)
  const rawProductsBaseSum = useMemo(() => {
    return products.reduce((sum, p) => {
      const baseP = p.originalUnitPrice ?? p.unitPrice ?? 0;
      return sum + (p.quantity || 0) * baseP;
    }, 0);
  }, [products]);

  // Qatorlardagi chegirmalardan keyingi summa
  const rowDiscountedSum = useMemo(() => {
    return products.reduce((sum, p) => {
      const rowTotal =
        p.totalPrice !== undefined ? p.totalPrice : (p.quantity || 0) * (p.unitPrice || 0);
      return sum + rowTotal;
    }, 0);
  }, [products]);

  // Oxirgi yakuniy mahsulotlar summasi (USD)
  const totalProductsSum = useMemo(() => {
    const extraDisc = typeof orderDiscountAmount === 'number' ? orderDiscountAmount : 0;
    return Math.max(0, Math.round((rowDiscountedSum - extraDisc) * 100) / 100);
  }, [rowDiscountedSum, orderDiscountAmount]);

  const isFullProductsDiscount = useMemo(() => {
    return (
      (rawProductsBaseSum > 0 && totalProductsSum <= 0) ||
      (typeof orderDiscountPercent === 'number' && orderDiscountPercent >= 100)
    );
  }, [rawProductsBaseSum, totalProductsSum, orderDiscountPercent]);

  useEffect(() => {
    if (editingClient) {
      setClientCode(editingClient.clientCode || '');
      setName(editingClient.name);
      setContactName(editingClient.contactName || '');
      setAssignedAgent(getClientAssignedAgent(editingClient));
      setBusinessTypes(parseBusinessTypes(editingClient.businessType));
      setEmployeesCount(editingClient.employeesCount || '');
      setApprenticesInfo(editingClient.apprenticesInfo || '');
      setMainOils(editingClient.mainOils || '');
      setSparePartsInfo(editingClient.sparePartsInfo || '');
      setWorkStartDate(editingClient.workStartDate || '');
      setDayOff(editingClient.dayOff || '');
      const existingPhones =
        editingClient.phones && editingClient.phones.length > 0
          ? editingClient.phones
          : editingClient.phone
          ? editingClient.phone
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
          : [''];
      setPhones(existingPhones.length > 0 ? existingPhones : ['']);

      if (editingClient.region || editingClient.district || editingClient.landmark) {
        setRegion(editingClient.region || '');
        setDistrict(editingClient.district || '');
        setLandmark(editingClient.landmark || '');
      } else {
        const parsed = parseLegacyAddress(editingClient.address);
        setRegion(parsed.region);
        setDistrict(parsed.district);
        setLandmark(parsed.landmark);
      }

      setProducts(
        editingClient.products.length > 0
          ? editingClient.products.map((p) => ({
              ...p,
              originalUnitPrice: p.originalUnitPrice ?? p.unitPrice,
              discountPercent: p.discountPercent ?? 0,
              discountAmount: p.discountAmount ?? 0,
            }))
          : [emptyProduct()]
      );
      setOrderDiscountPercent('');
      setOrderDiscountAmount('');

      const initDebt = getInitialDebtForClient(editingClient);
      setInitialDebtAmount(initDebt);

      const rawCreatedDate = editingClient.createdAt || (editingClient.logs && editingClient.logs[0]?.timestamp) || new Date().toISOString();
      setInitialDebtDate(rawCreatedDate.slice(0, 10));

      setCurrentDebtAmount(editingClient.currentDebt !== undefined ? editingClient.currentDebt : initDebt);
      setHasManuallyEditedCurrentBalance(false);

      const hasDebt = editingClient.currentDebt > 0;
      setIsGivenOnCredit(hasDebt);
      const productDebtDelta = Math.max(0, (editingClient.currentDebt || 0) - initDebt);
      setCreditDebtAmount(productDebtDelta);
      setHasManuallyEditedDebt(true);

      setCurrentAdvance(editingClient.currentAdvance || '');
      setNotes(editingClient.notes || '');
    } else {
      setClientCode('');
      setName('');
      setContactName('');
      setAssignedAgent('');
      setBusinessTypes([]);
      setEmployeesCount('');
      setApprenticesInfo('');
      setMainOils('');
      setSparePartsInfo('');
      setWorkStartDate('');
      setDayOff('');
      setPhones(['']);
      setRegion('');
      setDistrict('');
      setLandmark('');
      setProducts([]);
      setOrderDiscountPercent('');
      setOrderDiscountAmount('');
      setInitialDebtAmount('');
      setInitialDebtDate(new Date().toISOString().slice(0, 10));
      setCurrentDebtAmount('');
      setHasManuallyEditedCurrentBalance(false);
      setIsGivenOnCredit(false);
      setCreditDebtAmount('');
      setHasManuallyEditedDebt(false);
      setCurrentAdvance('');
      setNotes('');
      setEntryMode(isAdminUser && initialMode === 'excel' ? 'excel' : 'single');
    }
    if (editingClient) {
      setEntryMode('single');
    }
    setValidationError(null);
    setRowStockNotices({});
  }, [editingClient, isOpen, isAdminUser, initialMode]);

  // Keep creditDebtAmount synced with totalProductsSum when user hasn't manually overridden it
  useEffect(() => {
    if (isFullProductsDiscount) {
      setIsGivenOnCredit(false);
      setCreditDebtAmount(0);
      return;
    }
    if (!editingClient && isGivenOnCredit && !hasManuallyEditedDebt) {
      setCreditDebtAmount(totalProductsSum > 0 ? totalProductsSum : '');
    }
  }, [totalProductsSum, isGivenOnCredit, hasManuallyEditedDebt, editingClient, isFullProductsDiscount]);

  // Multiple phone handlers
  const handleAddPhone = () => {
    setPhones((prev) => [...prev, '']);
  };

  const handlePhoneChange = (idx: number, val: string) => {
    setPhones((prev) => {
      const copy = [...prev];
      copy[idx] = sanitizePhoneInput(val);
      return copy;
    });
  };

  const handleRemovePhone = (idx: number) => {
    setPhones((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== idx) : prev));
  };

  const handleAddProduct = () => {
    setProducts((prev) => [emptyProduct(), ...prev]);
  };

  const handleRemoveProduct = (index: number) => {
    setProducts((prev) => prev.filter((_, i) => i !== index));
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

  // Select warehouse product and auto-populate name, units, and 5-blok eng kam sotilish narxi (USD)
  const handleSelectWarehouseProduct = (index: number, warehouseId: string) => {
    const wh = warehouseProducts.find((w) => w.id === warehouseId);
    if (!wh) {
      setProducts((prev) => {
        const updated = [...prev];
        updated[index] = {
          ...updated[index],
          warehouseId: '',
          name: '',
          unitPrice: 0,
          originalUnitPrice: 0,
          discountPercent: 0,
          discountAmount: 0,
          totalPrice: 0,
        };
        return updated;
      });
      setRowStockNotices((prev) => {
        const next = { ...prev };
        delete next[index];
        return next;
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
      const updated = [...prev];
      updated[index] = {
        ...updated[index],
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
      return updated;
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

  // Handle unit change for a selected warehouse product (uses 5-blok minSellingPrice & enforces stock)
  const handleUnitChange = (index: number, newUnit: string) => {
    const item = products[index];
    const wh = item.warehouseId
      ? warehouseProducts.find((w) => w.id === item.warehouseId)
      : item.name
        ? warehouseProducts.find((w) => isMatchingWarehouseProduct(w, item, warehouseProducts))
        : undefined;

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
      const updated = [...prev];
      updated[index] = {
        ...updated[index],
        unit: newUnit,
        quantity: qty,
        unitPrice,
        originalUnitPrice: unitPrice,
        discountAmount: discAmt,
        totalPrice: finalTotal,
      };
      return updated;
    });
    if (clampedMsg) {
      setRowStockNotices((prev) => ({ ...prev, [index]: clampedMsg! }));
    } else {
      setRowStockNotices((prev) => {
        const next = { ...prev };
        delete next[index];
        return next;
      });
    }
  };

  const handleProductChange = (
    index: number,
    field: keyof ProductItem,
    value: string | number
  ) => {
    let clampedNotice: string | null = null;
    setProducts((prev) => {
      const updated = [...prev];
      const sanitizedVal =
        field === 'quantity'
          ? sanitizeNonNegativeNumber(value, 0, { max: 1_000_000, decimals: 3 })
          : field === 'unitPrice'
            ? sanitizeNonNegativeNumber(value, 0, { max: 1_000_000_000, decimals: 2 })
            : value;
      const item = { ...updated[index], [field]: sanitizedVal };

      if (field === 'quantity') {
        const wh = item.warehouseId
          ? warehouseProducts.find((w) => w.id === item.warehouseId)
          : item.name
            ? warehouseProducts.find((w) => isMatchingWarehouseProduct(w, item, warehouseProducts))
            : undefined;
        if (wh) {
          const availPieces = getRowAvailablePieces(index, wh.id, prev);
          const maxQtyInUnit = getMaxQtyInUnit(wh, availPieces, item.unit);
          if ((Number(item.quantity) || 0) > maxQtyInUnit) {
            item.quantity = maxQtyInUnit;
            clampedNotice = `Omborda faqat ${maxQtyInUnit} ${item.unit} (${availPieces} ${wh.pieceUnitName || 'dona'}) mavjud — undan ortiq sotib bo'lmaydi!`;
          }
        }
      }

      const qty = sanitizeNonNegativeNumber(item.quantity, 0, { max: 1_000_000, decimals: 3 });
      const uPrice = sanitizeNonNegativeNumber(item.unitPrice, 0, { max: 1_000_000_000, decimals: 2 });
      item.originalUnitPrice = uPrice;

      const baseTotal = qty * uPrice;
      const pct = sanitizeFiniteNumber(item.discountPercent, 0, { min: 0, max: 100, decimals: 2 });
      const discAmt = Math.round(((baseTotal * pct) / 100) * 100) / 100;
      item.discountAmount = discAmt;
      item.totalPrice = Math.max(0, Math.round((baseTotal - discAmt) * 100) / 100);

      updated[index] = item;
      return updated;
    });
    if (field === 'quantity') {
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
    }
  };

  // Bidirectional Discount Handler per product row: Foiz (%) -> Summa (USD)
  const handleRowDiscountPercentChange = (index: number, pctVal: string) => {
    setProducts((prev) => {
      const updated = [...prev];
      const item = { ...updated[index] };
      const qty = Number(item.quantity) || 0;
      const uPrice = Number(item.originalUnitPrice ?? item.unitPrice) || 0;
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

      updated[index] = item;
      return updated;
    });
  };

  // Bidirectional Discount Handler per product row: Summa (USD) -> Foiz (%)
  const handleRowDiscountAmountChange = (index: number, amtVal: string) => {
    setProducts((prev) => {
      const updated = [...prev];
      const item = { ...updated[index] };
      const qty = Number(item.quantity) || 0;
      const uPrice = Number(item.originalUnitPrice ?? item.unitPrice) || 0;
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

      updated[index] = item;
      return updated;
    });
  };

  // Order-level bidirectional discount handlers
  const handleOrderDiscountPercentChange = (val: string) => {
    if (val === '') {
      setOrderDiscountPercent('');
      setOrderDiscountAmount('');
      return;
    }
    const pct = sanitizeFiniteNumber(val, 0, { min: 0, max: 100, decimals: 2 });
    const amt = Math.round(((rowDiscountedSum * pct) / 100) * 100) / 100;
    setOrderDiscountPercent(pct);
    setOrderDiscountAmount(amt);
  };

  const handleOrderDiscountAmountChange = (val: string) => {
    if (val === '') {
      setOrderDiscountAmount('');
      setOrderDiscountPercent('');
      return;
    }
    const amt = sanitizeFiniteNumber(val, 0, { min: 0, max: rowDiscountedSum, decimals: 2 });
    const pct = rowDiscountedSum > 0 ? Math.round(((amt / rowDiscountedSum) * 100) * 100) / 100 : 0;
    setOrderDiscountAmount(amt);
    setOrderDiscountPercent(pct);
  };

  const originalInitDebt = useMemo(() => {
    return editingClient ? getInitialDebtForClient(editingClient) : 0;
  }, [editingClient]);

  const initialAdvanceFromLog = useMemo(() => {
    return editingClient ? getInitialAdvanceForClient(editingClient) : 0;
  }, [editingClient]);

  const clientHasCreationLog = useMemo(() => {
    return editingClient ? hasClientCreationLog(editingClient) : false;
  }, [editingClient]);

  // Detailed breakdown of all subsequent financial & product operations recorded in client.logs
  const opsBreakdown = useMemo(() => {
    return getClientSubsequentOpsBreakdown(editingClient);
  }, [editingClient]);

  const subsequentLogsNetDelta = opsBreakdown.netDelta;

  // Effective Initial Debt & Product Debt
  const effectiveInitialDebt = useMemo(() => {
    return typeof initialDebtAmount === 'number' ? Math.max(0, initialDebtAmount) : 0;
  }, [initialDebtAmount]);

  const effectiveInitialAdvance = useMemo(() => {
    return effectiveInitialDebt > 0 ? 0 : initialAdvanceFromLog;
  }, [effectiveInitialDebt, initialAdvanceFromLog]);

  const effectiveProductDebt = useMemo(() => {
    if (!isGivenOnCredit) return 0;
    if (creditDebtAmount === '') return totalProductsSum;
    return Math.max(0, Number(creditDebtAmount) || 0);
  }, [isGivenOnCredit, creditDebtAmount, totalProductsSum]);

  const effectiveDebt = useMemo(() => {
    if (typeof currentDebtAmount === 'number') {
      return Math.max(0, currentDebtAmount);
    }
    if (editingClient) {
      return Math.max(0, editingClient.currentDebt || 0);
    }
    return Math.round((effectiveInitialDebt + effectiveProductDebt) * 100) / 100;
  }, [currentDebtAmount, editingClient, effectiveInitialDebt, effectiveProductDebt]);

  const handleInitialDebtAmountChange = (rawVal: string) => {
    const nextVal =
      rawVal === ''
        ? ''
        : sanitizeNonNegativeNumber(rawVal, 0, { max: 1_000_000_000, decimals: 2 });
    const nextInit = typeof nextVal === 'number' ? nextVal : 0;
    const prevInit = typeof initialDebtAmount === 'number' ? initialDebtAmount : 0;
    setInitialDebtAmount(nextVal);

    if (editingClient) {
      let newNet: number;
      if (clientHasCreationLog) {
        // Authoritative formula directly from the NEW initialDebt:
        // (newInitialDebt - initialAdvanceIfZeroDebt) + subsequentLogsNetDelta
        setHasManuallyEditedCurrentBalance(false);
        const effInitAdv = nextInit > 0 ? 0 : initialAdvanceFromLog;
        newNet = Math.round((nextInit - effInitAdv + subsequentLogsNetDelta) * 100) / 100;
      } else if (!hasManuallyEditedCurrentBalance) {
        const origNet =
          (Number(editingClient.currentDebt) || 0) - (Number(editingClient.currentAdvance) || 0);
        newNet = Math.round((origNet + (nextInit - originalInitDebt)) * 100) / 100;
      } else {
        const currD = typeof currentDebtAmount === 'number' ? currentDebtAmount : 0;
        const currA = typeof currentAdvance === 'number' ? currentAdvance : 0;
        newNet = Math.round((currD - currA + (nextInit - prevInit)) * 100) / 100;
      }
      if (newNet >= 0) {
        setCurrentDebtAmount(newNet);
        setCurrentAdvance('');
      } else {
        setCurrentDebtAmount(0);
        setCurrentAdvance(Math.round(Math.abs(newNet) * 100) / 100);
      }
    } else if (!hasManuallyEditedCurrentBalance) {
      setCurrentDebtAmount(nextVal);
    }
  };

  const expectedNetFromLogs = useMemo(() => {
    return Math.round((effectiveInitialDebt - effectiveInitialAdvance + subsequentLogsNetDelta) * 100) / 100;
  }, [effectiveInitialDebt, effectiveInitialAdvance, subsequentLogsNetDelta]);

  const hasLogSyncMismatch = useMemo(() => {
    if (!editingClient || !clientHasCreationLog) {
      return false;
    }
    const currD = typeof currentDebtAmount === 'number' ? currentDebtAmount : 0;
    const currA = typeof currentAdvance === 'number' ? currentAdvance : 0;
    const currentNet = Math.round((currD - currA) * 100) / 100;
    return Math.abs(currentNet - expectedNetFromLogs) > 0.05;
  }, [editingClient, clientHasCreationLog, currentDebtAmount, currentAdvance, expectedNetFromLogs]);

  // Build Nakladnoy data for preview/PDF print
  const handleOpenNakladnoy = () => {
    const cleanPhones = phones.map((p) => p.trim()).filter(Boolean);
    const fullAddress = formatAddress(region, district, landmark);
    const validProducts = products.filter((p) => p.name.trim() !== '');
    const paidPortion = Math.max(0, Math.round((totalProductsSum - effectiveProductDebt) * 100) / 100);

    setNakladnoyData({
      clientName: name.trim() || 'Yangi mijoz',
      clientPhones: cleanPhones,
      clientAddress: fullAddress,
      authorUsername: currentUserUsername,
      operationTitle: editingClient
        ? "Mijoz ma'lumotlari va topshirilgan mahsulotlar yuk xati"
        : 'Yangi mijozga mahsulot topshirish yuk xati (Nakladnoy)',
      productsDelivered: validProducts,
      paymentInfo: {
        paymentLabel: isFullProductsDiscount
          ? '100% chegirma (0 USD)'
          : isGivenOnCredit
          ? paidPortion > 0
            ? 'Qisman naqd + Nasiya (Qarzga)'
            : 'Nasiya (Qarzga)'
          : "To'liq to'landi (Naqd / O'tkazma)",
        paidAmount: isFullProductsDiscount ? 0 : paidPortion,
        debtAmount: isFullProductsDiscount ? 0 : effectiveProductDebt,
        totalClientDebt: effectiveDebt,
      },
      note: notes.trim() || undefined,
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (guardOfflineMutation(editingClient ? 'Mijozni tahrirlash' : 'Yangi mijoz qo‘shish')) return;
    const resolvedName = name.trim() || contactName.trim() || clientCode.trim();
    if (!resolvedName) {
      setValidationError("Kamida Mijoz ismi/Tashkilot nomi, Ismi yoki Klient kodini kiriting!");
      return;
    }

    if (!editingClient && !assignedAgent) {
      setValidationError("Yangi mijoz qo'shishda biriktirilgan agentni tanlash majburiy!");
      return;
    }

    const validProducts = products.filter((p) => p.name.trim() !== '');
    const cleanPhones = phones.map((p) => p.trim()).filter(Boolean);
    const primaryPhoneStr = cleanPhones.join(', ');
    const fullAddress = formatAddress(region, district, landmark);

    const todayStr = new Date().toISOString().slice(0, 10);
    if (initialDebtDate && initialDebtDate > todayStr) {
      setValidationError(
        `Kelajakdagi sanani (${initialDebtDate}) bazaga kiritilgan sana sifatida belgilab bo'lmaydi!`
      );
      return;
    }

    const existingCreatedYMD = editingClient?.createdAt ? editingClient.createdAt.slice(0, 10) : '';
    const effectiveCreatedYmd = initialDebtDate || existingCreatedYMD || todayStr;

    const oldPiecesByWhId = new Map<string, number>();
    if (editingClient) {
      (editingClient.products || []).forEach((op) => {
        const wh = op.warehouseId
          ? warehouseProducts.find((w) => w.id === op.warehouseId)
          : op.name
            ? warehouseProducts.find((w) => isMatchingWarehouseProduct(w, op, warehouseProducts))
            : undefined;
        if (!wh) return;
        const pcs = convertQuantityToPieces(wh, Number(op.quantity) || 0, op.unit);
        oldPiecesByWhId.set(wh.id, (oldPiecesByWhId.get(wh.id) || 0) + pcs);
      });
    }

    const newPiecesByWhId = new Map<string, number>();
    for (const vp of validProducts) {
      const wh = vp.warehouseId
        ? warehouseProducts.find((w) => w.id === vp.warehouseId)
        : warehouseProducts.find((w) => isMatchingWarehouseProduct(w, vp, warehouseProducts));
      if (!wh) continue;
      if ((Number(vp.quantity) || 0) <= 0) {
        setValidationError(
          `"${wh.brand} - ${wh.name}" uchun 0 dan katta miqdor kiriting!`
        );
        return;
      }
      const intakeYmd = resolveWarehouseProductIntakeDate(wh);
      if (effectiveCreatedYmd && intakeYmd && effectiveCreatedYmd < intakeYmd) {
        setValidationError(
          `"${wh.brand} - ${wh.name}" omborga ${intakeYmd} sanasida kiritilgan — undan oldingi sanaga (${effectiveCreatedYmd}) mijozga biriktirib bo'lmaydi!`
        );
        return;
      }
      const pcs = convertQuantityToPieces(wh, Number(vp.quantity) || 0, vp.unit);
      newPiecesByWhId.set(wh.id, (newPiecesByWhId.get(wh.id) || 0) + pcs);
    }

    for (const [whId, reqPcs] of newPiecesByWhId.entries()) {
      const wh = warehouseProducts.find((w) => w.id === whId);
      if (!wh) continue;
      const oldPcs = oldPiecesByWhId.get(whId) || 0;
      const avail = Math.round(((wh.totalPieces || 0) + oldPcs) * 100) / 100;
      if (reqPcs > avail + 0.01) {
        setValidationError(
          `"${wh.brand} - ${wh.name}" uchun omborda qoldiq yetarli emas (Talab: ${reqPcs} ${wh.pieceUnitName || 'dona'}, Mavjud: ${avail} ${wh.pieceUnitName || 'dona'})!`
        );
        return;
      }
    }

    // Deduct or restore warehouse stock using piece delta
    if (!editingClient) {
      newPiecesByWhId.forEach((reqPcs, whId) => {
        const wh = warehouseProducts.find((w) => w.id === whId);
        if (wh && reqPcs > 0) {
          storageService.deductProductFromWarehouse(whId, reqPcs, wh.pieceUnitName || 'dona');
        }
      });
    } else {
      const allWhIds = new Set<string>([
        ...Array.from(oldPiecesByWhId.keys()),
        ...Array.from(newPiecesByWhId.keys()),
      ]);
      allWhIds.forEach((whId) => {
        const wh = warehouseProducts.find((w) => w.id === whId);
        if (!wh) return;
        const delta =
          Math.round(((newPiecesByWhId.get(whId) || 0) - (oldPiecesByWhId.get(whId) || 0)) * 100) /
          100;
        if (delta > 0.01) {
          storageService.deductProductFromWarehouse(whId, delta, wh.pieceUnitName || 'dona');
        } else if (delta < -0.01) {
          storageService.restoreProductToWarehouseStockOnly(
            whId,
            Math.abs(delta),
            wh.pieceUnitName || 'dona'
          );
        }
      });
    }

    const createdIsoDate = initialDebtDate
      ? editingClient && initialDebtDate === existingCreatedYMD
        ? editingClient.createdAt
        : new Date(initialDebtDate + 'T12:00:00.000Z').toISOString()
      : editingClient
      ? editingClient.createdAt
      : new Date().toISOString();

    const finalInitialDebt =
      !editingClient && initialDebtAmount === '' && effectiveDebt > 0
        ? effectiveDebt
        : effectiveInitialDebt;

    let finalCurrentDebt = effectiveDebt;
    let finalCurrentAdvance = Number(currentAdvance) || 0;
    let finalManualOverride: boolean | undefined = editingClient?.manualBalanceOverride;

    if (editingClient) {
      if (hasManuallyEditedCurrentBalance) {
        finalManualOverride = true;
      } else if (
        clientHasCreationLog &&
        (!editingClient.manualBalanceOverride || Math.abs(finalInitialDebt - originalInitDebt) > 0.001)
      ) {
        const expected = computeExpectedBalanceFromInitial(editingClient, finalInitialDebt);
        finalCurrentDebt = expected.currentDebt;
        finalCurrentAdvance = expected.currentAdvance;
        finalManualOverride = false;
      }
    }

    const netFinalBalance = Math.round((finalCurrentDebt - finalCurrentAdvance) * 100) / 100;
    finalCurrentDebt = netFinalBalance >= 0 ? netFinalBalance : 0;
    finalCurrentAdvance = netFinalBalance < 0 ? Math.abs(netFinalBalance) : 0;

    onSave({
      name: sanitizeTextSafe(resolvedName, 300),
      clientCode: sanitizeTextSafe(clientCode.trim(), 64) || undefined,
      contactName: sanitizeTextSafe(contactName.trim(), 200) || undefined,
      businessType: businessTypes.length > 0 ? businessTypes.join(', ') : undefined,
      employeesCount: employeesCount.trim() || undefined,
      apprenticesInfo: sanitizeTextSafe(apprenticesInfo.trim(), 400) || undefined,
      mainOils: sanitizeTextSafe(mainOils.trim(), 400) || undefined,
      sparePartsInfo: sanitizeTextSafe(sparePartsInfo.trim(), 400) || undefined,
      workStartDate: workStartDate || undefined,
      dayOff: sanitizeTextSafe(dayOff.trim(), 120) || undefined,
      phone: primaryPhoneStr,
      phones: cleanPhones,
      region: sanitizeTextSafe(region.trim(), 120),
      district: sanitizeTextSafe(district.trim(), 120),
      landmark: sanitizeTextSafe(landmark.trim(), 300),
      address: sanitizeTextSafe(fullAddress, 400),
      products: validProducts,
      initialDebt: finalInitialDebt,
      currentDebt: finalCurrentDebt,
      currentAdvance: finalCurrentAdvance,
      manualBalanceOverride: finalManualOverride,
      notes: sanitizeTextSafe(notes.trim(), 2000),
      createdBy: editingClient ? editingClient.createdBy : currentUserUsername,
      createdAt: createdIsoDate,
      assignedAgent: assignedAgent || (editingClient ? getClientAssignedAgent(editingClient) : 'agentc1'),
      updatedBy: currentUserUsername,
    } as any);
  };

  if (!isOpen) return null;

  const totalDiscountAll = Math.max(
    0,
    Math.round((rawProductsBaseSum - totalProductsSum) * 100) / 100
  );

  const hasStockOverLimit = Boolean(
    editingClient &&
      products.some((prod, idx) => {
        const wh = prod.warehouseId
          ? warehouseProducts.find((w) => w.id === prod.warehouseId)
          : prod.name
            ? warehouseProducts.find((w) =>
                isMatchingWarehouseProduct(w, prod, warehouseProducts)
              )
            : undefined;
        if (!wh) return false;
        const qty = Number(prod.quantity) || 0;
        if (qty <= 0) return false;
        const availPcs = getRowAvailablePieces(idx, wh.id);
        const reqPcs = convertQuantityToPieces(wh, qty, prod.unit);
        return reqPcs > availPcs + 0.01;
      })
  );

  return (
    <>
      <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-xs overflow-y-auto">
        <div
          className={`relative w-full ${
            isAdminUser && !editingClient && entryMode === 'excel' ? 'max-w-4xl' : 'max-w-2xl'
          } bg-white rounded-3xl shadow-2xl border border-rose-100 my-8 overflow-hidden animate-in fade-in zoom-in-95 duration-150 transition-all`}
        >
          {/* Header */}
          <div className="px-5 sm:px-6 py-4 bg-gradient-to-r from-rose-50/80 via-white to-rose-50/40 border-b border-rose-100 flex items-center justify-between gap-3">
            <div>
              <h2 className="text-lg sm:text-xl font-bold font-display text-neutral-900">
                {editingClient
                  ? "Mijoz ma'lumotlarini tahrirlash"
                  : entryMode === 'excel'
                  ? "Excel (.xlsx) fayldan mijozlarni yuklash"
                  : "Yangi mijoz qo'shish"}
              </h2>
              <p className="text-xs text-neutral-600 mt-0.5">
                {entryMode === 'excel'
                  ? "Faqat adminlar uchun: .xlsx fayldan qator/ustunlarni maydonlarga biriktirib mijozlarni ommaviy qo'shish"
                  : editingClient
                  ? "Mijoz rekvizitlari, telefon raqamlari, mahsulotlar (USD) va hisob-kitob"
                  : "Faqat adminlar uchun: mijoz rekvizitlari, telefon raqamlari va qarz / haqdorlik hisob-kitobi"}
              </p>
            </div>
            <button
              onClick={onClose}
              className="w-9 h-9 rounded-xl bg-white hover:bg-rose-50 text-neutral-600 hover:text-neutral-900 border border-neutral-200 flex items-center justify-center transition-colors min-h-[44px] min-w-[44px] cursor-pointer shrink-0"
              aria-label="Yopish"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Admin Mode Switcher: Single Client Form vs Excel (.xlsx) Bulk Import */}
          {isAdminUser && !editingClient && (
            <div className="px-5 sm:px-6 pt-4 pb-1 bg-white">
              <div className="p-1 rounded-2xl bg-neutral-100 border border-neutral-200/80 grid grid-cols-1 sm:grid-cols-2 gap-1">
                <button
                  type="button"
                  onClick={() => setEntryMode('single')}
                  className={`py-2 px-3 rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-2 transition cursor-pointer ${
                    entryMode === 'single'
                      ? 'bg-rose-700 text-white shadow-xs'
                      : 'text-neutral-700 hover:bg-white/60'
                  }`}
                >
                  <UserPlus className="w-4 h-4 shrink-0" />
                  <span>Bitta mijoz kiritish (Forma)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setEntryMode('excel')}
                  className={`py-2 px-3 rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-2 transition cursor-pointer ${
                    entryMode === 'excel'
                      ? 'bg-emerald-600 text-white shadow-xs'
                      : 'text-emerald-900 hover:bg-emerald-50/80'
                  }`}
                >
                  <FileSpreadsheet className="w-4 h-4 shrink-0" />
                  <span>Excel (.xlsx) fayldan yuklash (Admin)</span>
                </button>
              </div>
            </div>
          )}

          {isAdminUser && !editingClient && entryMode === 'excel' ? (
            <div className="p-5 sm:p-6 max-h-[82vh] overflow-y-auto">
              <ExcelClientImporter
                currentUserUsername={currentUserUsername}
                onCancel={onClose}
                onImportClients={(importedList) => {
                  if (onBulkImport) {
                    onBulkImport(importedList);
                  } else {
                    importedList.forEach((item) => onSave(item));
                  }
                }}
              />
            </div>
          ) : (
            /* Form Body */
            <form onSubmit={handleSubmit} className="p-5 sm:p-6 space-y-5 max-h-[82vh] overflow-y-auto">
              {validationError && (
                <div className="flex items-center gap-2 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-medium">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{validationError}</span>
                </div>
              )}

            {/* ========================================================= */}
            {/* Section 1: Mijoz ma'lumotlari va bir nechta telefon raqamlar */}
            {/* ========================================================= */}
            <div className="space-y-3">
              <h3 className="text-xs font-bold text-neutral-800 tracking-wide uppercase">
                1. Mijoz shaxsiy ma&apos;lumotlari va joylashuvi
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-neutral-800 mb-1">
                    Klient kodi <span className="text-neutral-400 font-normal">(ixtiyoriy)</span>
                  </label>
                  <input
                    type="text"
                    placeholder="Masalan: K-105"
                    value={clientCode}
                    onChange={(e) => setClientCode(sanitizeTextSafe(e.target.value, 64))}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-200 focus:border-rose-500 focus:ring-2 focus:ring-rose-200 text-sm text-neutral-900 placeholder:text-neutral-400 outline-none transition font-mono"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-neutral-800 mb-1">
                    Mijoz ismi / Tashkilot nomi <span className="text-neutral-400 font-normal">(ixtiyoriy)</span>
                  </label>
                  <input
                    type="text"
                    placeholder="Masalan: Avto Servis Baraka"
                    value={name}
                    onChange={(e) => setName(sanitizeTextSafe(e.target.value, 300))}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-200 focus:border-rose-500 focus:ring-2 focus:ring-rose-200 text-sm text-neutral-900 placeholder:text-neutral-400 outline-none transition"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-neutral-800 mb-1">
                    Ismi <span className="text-neutral-400 font-normal">(ixtiyoriy)</span>
                  </label>
                  <input
                    type="text"
                    placeholder="Masalan: Sardor"
                    value={contactName}
                    onChange={(e) => setContactName(sanitizeTextSafe(e.target.value, 200))}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-200 focus:border-rose-500 focus:ring-2 focus:ring-rose-200 text-sm text-neutral-900 placeholder:text-neutral-400 outline-none transition"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-neutral-800 mb-1">
                    Turi: Do&apos;kon / Servis / Moy almashtirish{' '}
                    <span className="text-neutral-400 font-normal">(bir nechta tanlash mumkin)</span>
                  </label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {BUSINESS_TYPE_OPTIONS.map((opt) => {
                      const active = businessTypes.includes(opt);
                      return (
                        <button
                          key={opt}
                          type="button"
                          onClick={() =>
                            setBusinessTypes((prev) =>
                              prev.includes(opt)
                                ? prev.filter((item) => item !== opt)
                                : [...prev, opt]
                            )
                          }
                          aria-pressed={active}
                          className={`px-2 py-2 rounded-xl text-[11px] font-bold border transition cursor-pointer text-center leading-tight min-h-[42px] flex items-center justify-center gap-1 ${
                            active
                              ? 'bg-rose-700 text-white border-rose-700 shadow-xs'
                              : 'bg-white text-neutral-700 border-neutral-200 hover:bg-rose-50'
                          }`}
                        >
                          {active && <span className="text-[10px]">✓</span>}
                          <span>{opt}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Biriktirilgan agent */}
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-neutral-800 mb-1">
                    Biriktirilgan agent{' '}
                    {!editingClient ? (
                      <span className="text-rose-600 font-bold">* (majburiy)</span>
                    ) : (
                      <span className="text-neutral-500 font-normal">(admin o&apos;zgartirishi mumkin)</span>
                    )}
                  </label>
                  <select
                    value={assignedAgent}
                    onChange={(e) => {
                      setAssignedAgent(e.target.value);
                      if (validationError && e.target.value) setValidationError(null);
                    }}
                    disabled={Boolean(editingClient && !isAdminUser)}
                    required={!editingClient}
                    className={`w-full px-3.5 py-2.5 rounded-xl border text-sm font-semibold outline-none transition cursor-pointer ${
                      !editingClient && !assignedAgent
                        ? 'border-rose-300 bg-rose-50/40 text-neutral-700 focus:border-rose-500 focus:ring-2 focus:ring-rose-200'
                        : 'border-neutral-200 bg-white text-neutral-900 focus:border-rose-500 focus:ring-2 focus:ring-rose-200'
                    }`}
                  >
                    {!editingClient && (
                      <option value="">— Agentni tanlang (Mirsaid / Eldorbek) —</option>
                    )}
                    {getAssignableAgents().map((ag) => (
                      <option key={ag.username} value={ag.username}>
                        {ag.name} (@{ag.username})
                      </option>
                    ))}
                  </select>
                  {editingClient && assignedAgent && assignedAgent !== getClientAssignedAgent(editingClient) && (
                    <p className="mt-1.5 text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                      Eslatma: Biriktirilgan agent{' '}
                      <strong>{getAgentDisplayName(getClientAssignedAgent(editingClient))}</strong> dan{' '}
                      <strong>{getAgentDisplayName(assignedAgent)}</strong> ga o&apos;zgartirilmoqda.
                      O&apos;zgartirishdan oldingi davrdagi barcha amallar, to&apos;lovlar va filtrlar eski
                      agent hisobida saqlanib qoladi.
                    </p>
                  )}
                </div>
              </div>

              {/* Multiple Phone Numbers */}
              <div className="space-y-2 pt-1">
                <div className="flex items-center justify-between">
                  <label className="block text-xs font-semibold text-neutral-800">
                    Telefon raqamlari
                  </label>
                  <button
                    type="button"
                    onClick={handleAddPhone}
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-rose-700 hover:text-rose-900 bg-rose-50 hover:bg-rose-100 px-2 py-0.5 rounded-lg border border-rose-200 transition cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    <span>+ Raqam qo&apos;shish</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {phones.map((ph, idx) => (
                    <div key={idx} className="flex items-center gap-1.5">
                      <div className="relative flex-1">
                        <Phone className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="tel"
                          placeholder={`+998 90 123 45 67 ${phones.length > 1 ? `(#${idx + 1})` : ''}`}
                          value={ph}
                          onChange={(e) => handlePhoneChange(idx, e.target.value)}
                          className="w-full pl-8 pr-3 py-2 rounded-xl border border-neutral-200 focus:border-rose-500 focus:ring-2 focus:ring-rose-200 text-xs sm:text-sm text-neutral-900 placeholder:text-neutral-400 outline-none transition font-mono tabular-nums"
                        />
                      </div>
                      {phones.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmDeleteModal({
                              title: "Rostanmi? Telefon raqamini o'chirish",
                              description: `${ph || `#${idx + 1} raqam`} o'chirilsinmi?`,
                              onConfirm: () => handleRemovePhone(idx),
                            })
                          }
                          className="p-2 rounded-xl text-neutral-400 hover:text-rose-600 hover:bg-rose-50 border border-neutral-200 transition cursor-pointer"
                          title="Raqamni o'chirish"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* Joylashuv 3 ta forma: Viloyat yoki shahar, Tuman, Mo'ljal */}
              <div className="pt-1 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-neutral-800 mb-1">
                      Viloyat yoki shahar
                    </label>
                    <input
                      type="text"
                      list="uzb_regions_list_client"
                      placeholder="Masalan: Toshkent shahri"
                      value={region}
                      onChange={(e) => setRegion(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-200 focus:border-rose-500 focus:ring-2 focus:ring-rose-200 text-sm text-neutral-900 placeholder:text-neutral-400 outline-none transition"
                    />
                    <datalist id="uzb_regions_list_client">
                      {UZBEKISTAN_REGIONS.map((r) => (
                        <option key={r} value={r} />
                      ))}
                    </datalist>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-neutral-800 mb-1">
                      Tuman
                    </label>
                    <input
                      type="text"
                      placeholder="Masalan: Chilonzor tumani"
                      value={district}
                      onChange={(e) => setDistrict(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-200 focus:border-rose-500 focus:ring-2 focus:ring-rose-200 text-sm text-neutral-900 placeholder:text-neutral-400 outline-none transition"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-neutral-800 mb-1">
                    Mo&apos;ljal
                  </label>
                  <input
                    type="text"
                    placeholder="Masalan: 19-mavze, Korzinka ro'parasi, 45-uy"
                    value={landmark}
                    onChange={(e) => setLandmark(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-200 focus:border-rose-500 focus:ring-2 focus:ring-rose-200 text-sm text-neutral-900 placeholder:text-neutral-400 outline-none transition"
                  />
                </div>
              </div>

              {/* Qo'shimcha faoliyat ma'lumotlari (ixtiyoriy) */}
              <div className="pt-2 border-t border-rose-100/80 space-y-3">
                <h4 className="text-[11px] font-bold text-neutral-700 uppercase tracking-wide">
                  Qo&apos;shimcha ma&apos;lumotlar (ixtiyoriy)
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-neutral-800 mb-1">
                      Ishchilar soni <span className="text-neutral-400 font-normal">(ixtiyoriy)</span>
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      placeholder="Masalan: 4"
                      value={employeesCount}
                      onChange={(e) =>
                        setEmployeesCount(sanitizeIntegerInputStr(e.target.value, { max: 100_000 }))
                      }
                      className="w-full px-3.5 py-2 rounded-xl border border-neutral-200 focus:border-rose-500 focus:ring-2 focus:ring-rose-200 text-xs sm:text-sm text-neutral-900 placeholder:text-neutral-400 outline-none transition font-mono"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-neutral-800 mb-1">
                      Biz bilan ish boshlagan sanasi <span className="text-neutral-400 font-normal">(ixtiyoriy)</span>
                    </label>
                    <input
                      type="date"
                      value={workStartDate}
                      onChange={(e) => setWorkStartDate(e.target.value)}
                      className="w-full px-3.5 py-2 rounded-xl border border-neutral-200 focus:border-rose-500 focus:ring-2 focus:ring-rose-200 text-xs sm:text-sm text-neutral-900 font-mono outline-none transition"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-neutral-800 mb-1">
                      Dam olish kuni <span className="text-neutral-400 font-normal">(ixtiyoriy)</span>
                    </label>
                    <input
                      type="text"
                      list="client_dayoff_options"
                      placeholder="Masalan: Yakshanba"
                      value={dayOff}
                      onChange={(e) => setDayOff(e.target.value)}
                      className="w-full px-3.5 py-2 rounded-xl border border-neutral-200 focus:border-rose-500 focus:ring-2 focus:ring-rose-200 text-xs sm:text-sm text-neutral-900 placeholder:text-neutral-400 outline-none transition"
                    />
                    <datalist id="client_dayoff_options">
                      <option value="Yakshanba" />
                      <option value="Dushanba" />
                      <option value="Seshanba" />
                      <option value="Chorshanba" />
                      <option value="Payshanba" />
                      <option value="Juma" />
                      <option value="Shanba" />
                      <option value="Dam olish kunisiz" />
                    </datalist>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-neutral-800 mb-1">
                    Asosiy sotadigan moylari <span className="text-neutral-400 font-normal">(ixtiyoriy)</span>
                  </label>
                  <input
                    type="text"
                    placeholder="Masalan: 10w40 SL, 5w30 SP, Lukoil, Mannol..."
                    value={mainOils}
                    onChange={(e) => setMainOils(e.target.value)}
                    className="w-full px-3.5 py-2 rounded-xl border border-neutral-200 focus:border-rose-500 focus:ring-2 focus:ring-rose-200 text-xs sm:text-sm text-neutral-900 placeholder:text-neutral-400 outline-none transition"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-neutral-800 mb-1">
                      Shogirtlar va hamkasblar haqida ma&apos;lumot <span className="text-neutral-400 font-normal">(ixtiyoriy)</span>
                    </label>
                    <textarea
                      rows={2}
                      placeholder="Shogirtlar, ustalar yoki hamkasblari haqida..."
                      value={apprenticesInfo}
                      onChange={(e) => setApprenticesInfo(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-neutral-200 focus:border-rose-500 focus:ring-2 focus:ring-rose-200 text-xs sm:text-sm text-neutral-900 placeholder:text-neutral-400 outline-none transition"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-neutral-800 mb-1">
                      Zapchast to&apos;g&apos;risida ma&apos;lumot <span className="text-neutral-400 font-normal">(ixtiyoriy)</span>
                    </label>
                    <textarea
                      rows={2}
                      placeholder="Filtrlar, zapchastlar bilan ishlashi haqida..."
                      value={sparePartsInfo}
                      onChange={(e) => setSparePartsInfo(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-neutral-200 focus:border-rose-500 focus:ring-2 focus:ring-rose-200 text-xs sm:text-sm text-neutral-900 placeholder:text-neutral-400 outline-none transition"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* ========================================================= */}
            {/* Section 2: Ombordagi mahsulotlardan tanlab berish + Chegirma (% / USD) — faqat mavjud mijoz tahririda */}
            {/* ========================================================= */}
            {Boolean(editingClient) && (
            <div className="space-y-3 pt-2 border-t border-rose-100">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div>
                  <h3 className="text-xs font-bold text-neutral-800 tracking-wide uppercase flex items-center gap-1.5">
                    <Package className="w-3.5 h-3.5 text-rose-700" />
                    <span>2. Ombordagi mahsulotlardan tanlab berish (USD)</span>
                  </h3>
                  <p className="text-[11px] text-neutral-500">
                    Aktual narxga foiz (%) yoki summa (USD) orqali chegirma qo'shish mumkin
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleOpenNakladnoy}
                    className="flex items-center gap-1 text-xs font-bold text-neutral-800 bg-neutral-100 hover:bg-neutral-200 px-2.5 py-1.5 rounded-lg transition-colors border border-neutral-300 min-h-[36px] cursor-pointer"
                    title="Tayyor nakladnoyni qora borderlar bilan PDF ko'rinishida ekranga chiqarish"
                  >
                    <Printer className="w-3.5 h-3.5 text-neutral-700" />
                    <span>Print / Nakladnoy (PDF)</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleAddProduct}
                    className="flex items-center gap-1 text-xs font-semibold text-rose-700 hover:text-rose-800 bg-rose-50 hover:bg-rose-100/80 px-2.5 py-1.5 rounded-lg transition-colors border border-rose-200 min-h-[36px] cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Qator qo'shish</span>
                  </button>
                </div>
              </div>

              {warehouseProducts.length === 0 && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-amber-700 shrink-0" />
                  <span>
                    Omborda hozircha mahsulotlar yo'q. Avval 'Omborga mahsulotlar kiritish' orqali mahsulot qo'shing.
                  </span>
                </div>
              )}

              {/* Products rows */}
              <div className="space-y-3">
                {products.map((prod, idx) => {
                  const selectedWh = prod.warehouseId
                    ? warehouseProducts.find((w) => w.id === prod.warehouseId)
                    : prod.name
                      ? warehouseProducts.find((w) =>
                          isMatchingWarehouseProduct(w, prod, warehouseProducts)
                        )
                      : undefined;
                  const baseRowTotal =
                    (prod.quantity || 0) * (prod.originalUnitPrice ?? prod.unitPrice ?? 0);
                  const rowAvailMap: Record<string, number> = {};
                  warehouseProducts.forEach((w) => {
                    rowAvailMap[w.id] = getRowAvailablePieces(idx, w.id);
                  });
                  const rowAvailPieces = selectedWh ? rowAvailMap[selectedWh.id] ?? 0 : 0;
                  const maxQtyInUnit = selectedWh
                    ? getMaxQtyInUnit(selectedWh, rowAvailPieces, prod.unit)
                    : 1_000_000;
                  const reqRowPieces = selectedWh
                    ? convertQuantityToPieces(selectedWh, Number(prod.quantity) || 0, prod.unit)
                    : 0;
                  const isOverStock = Boolean(selectedWh && reqRowPieces > rowAvailPieces + 0.01);
                  const rowNotice = rowStockNotices[idx];

                  return (
                    <div
                      key={prod.id || idx}
                      className="p-3 sm:p-4 rounded-2xl bg-rose-50/40 border border-rose-100 space-y-3 relative transition hover:border-rose-200"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-neutral-800">
                          Mahsulot #{idx + 1}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmDeleteModal({
                              title: "Rostanmi? Mahsulot qatorini o'chirish",
                              description: `${prod.name ? `"${prod.name}"` : `Mahsulot #${idx + 1}`} qatorini o'chirmoqchimisiz?`,
                              onConfirm: () => handleRemoveProduct(idx),
                            })
                          }
                          className="p-1 rounded-md text-neutral-400 hover:text-rose-600 hover:bg-rose-100 transition-colors cursor-pointer"
                          title="Qatorni o'chirish"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>

                      {/* 1. Ombordagi mahsulotni tanlash (Qidiruv va ro'yxat orqali) */}
                      <div>
                        <label className="block text-[11px] font-semibold text-neutral-700 mb-1">
                          Ombordagi mahsulot (qidirish yoki ro'yxatdan tanlash) <span className="text-rose-600">*</span>
                        </label>
                        <WarehouseProductSearchSelect
                          products={warehouseProducts}
                          selectedId={prod.warehouseId || ''}
                          disallowOutOfStock={true}
                          availablePiecesMap={rowAvailMap}
                          onSelect={(whId) => handleSelectWarehouseProduct(idx, whId)}
                          placeholder="Ombordagi mahsulotni qidiring (brend, nom, marka) yoki ro'yxatdan tanlang..."
                          allowClearManual={true}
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
                            <span className="text-indigo-900 font-bold font-mono">
                              Eng kam sotilish narxi: {getWarehouseSellingPriceForUnit(selectedWh, prod.unit)} USD (1 {prod.unit})
                            </span>
                          </div>
                        )}
                        {(rowNotice || isOverStock || (selectedWh && rowAvailPieces <= 0)) && (
                          <div className="mt-1.5 px-2.5 py-1.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-[11px] font-semibold flex items-center gap-1.5">
                            <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                            <span>
                              {rowNotice ||
                                (isOverStock
                                  ? `So'ralgan miqdor mavjud qoldiqdan oshib ketdi! Ko'pi bilan ${maxQtyInUnit} ${prod.unit} (${rowAvailPieces} ${selectedWh?.pieceUnitName || 'dona'}) sotish mumkin.`
                                  : `Ushbu mahsulotdan omborda mavjud qoldiq qolmagan (0 ${selectedWh?.pieceUnitName || 'dona'}).`)}
                            </span>
                          </div>
                        )}
                        {prod.name && !prod.warehouseId && (
                          <div className="mt-1 text-[11px] text-neutral-500 italic">
                            Avval kiritilgan: {prod.name}
                          </div>
                        )}
                      </div>

                      {/* 2. O'lchov birligi, Soni, Aktual narx (USD), Aktual jami */}
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                        <div>
                          <label className="block text-[11px] font-semibold text-neutral-700 mb-1">
                            O'lchov birligi
                          </label>
                          {selectedWh ? (
                            <select
                              value={prod.unit}
                              onChange={(e) => handleUnitChange(idx, e.target.value)}
                              className="w-full px-3 py-2 bg-white rounded-xl border border-neutral-200 focus:border-rose-500 text-xs font-medium text-neutral-900 outline-none h-[38px]"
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
                              placeholder="dona, kg..."
                              value={prod.unit}
                              onChange={(e) => handleProductChange(idx, 'unit', e.target.value)}
                              className="w-full px-3 py-2 bg-white rounded-xl border border-neutral-200 focus:border-rose-500 text-xs text-neutral-900 outline-none h-[38px]"
                            />
                          )}
                        </div>

                        <div>
                          <label className="block text-[11px] font-semibold text-neutral-700 mb-1">
                            Miqdori / Soni
                          </label>
                          <input
                            type="number"
                            min="0"
                            max={selectedWh ? maxQtyInUnit : 1_000_000}
                            step="any"
                            placeholder="1"
                            value={prod.quantity || ''}
                            onChange={(e) =>
                              handleProductChange(
                                idx,
                                'quantity',
                                sanitizeNonNegativeNumber(e.target.value, 0, {
                                  max: 1_000_000,
                                  decimals: 3,
                                })
                              )
                            }
                            className={`w-full px-3 py-2 bg-white rounded-xl border text-xs sm:text-sm text-neutral-900 font-mono tabular-nums outline-none h-[38px] font-semibold ${
                              isOverStock
                                ? 'border-rose-400 focus:border-rose-600'
                                : 'border-neutral-200 focus:border-rose-500'
                            }`}
                          />
                        </div>

                        <div>
                          <label className="block text-[11px] font-semibold text-neutral-700 mb-1">
                            Aktual birlik narxi (USD)
                          </label>
                          <input
                            type="number"
                            min="0"
                            step="any"
                            placeholder="0"
                            value={prod.unitPrice || ''}
                            onChange={(e) =>
                              handleProductChange(
                                idx,
                                'unitPrice',
                                sanitizeNonNegativeNumber(e.target.value, 0, {
                                  max: 1_000_000_000,
                                  decimals: 2,
                                })
                              )
                            }
                            className="w-full px-3 py-2 bg-white rounded-xl border border-neutral-200 focus:border-rose-500 text-xs sm:text-sm text-neutral-900 font-mono tabular-nums outline-none h-[38px]"
                          />
                        </div>

                        <div>
                          <label className="block text-[11px] font-semibold text-neutral-700 mb-1">
                            Aktual summa (USD)
                          </label>
                          <div className="px-3 py-2 bg-neutral-100 rounded-xl text-xs font-bold text-neutral-700 font-mono tabular-nums truncate flex items-center h-[38px]">
                            {formatMoney(baseRowTotal)}
                          </div>
                        </div>
                      </div>

                      {/* 3. Bidirectional Chegirma: Foiz (%) yoki Summa (USD) -> Oxirgi summa */}
                      <div className="p-2.5 rounded-xl bg-white border border-rose-200/80 grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <div>
                          <label className="block text-[10px] font-bold text-rose-800 mb-1 flex items-center gap-1">
                            <Percent className="w-3 h-3 text-rose-600" />
                            <span>Foiz chegirma (%)</span>
                          </label>
                          <input
                            type="number"
                            min="0"
                            max="100"
                            step="any"
                            placeholder="0%"
                            value={prod.discountPercent ? prod.discountPercent : ''}
                            onChange={(e) => handleRowDiscountPercentChange(idx, e.target.value)}
                            className="w-full px-2.5 py-1.5 rounded-lg border border-neutral-200 focus:border-rose-500 text-xs font-mono font-bold text-neutral-900 outline-none"
                          />
                        </div>

                        <div>
                          <label className="block text-[10px] font-bold text-rose-800 mb-1 flex items-center gap-1">
                            <DollarSign className="w-3 h-3 text-rose-600" />
                            <span>Summa chegirma (USD)</span>
                          </label>
                          <input
                            type="number"
                            min="0"
                            step="any"
                            placeholder="0 USD"
                            value={prod.discountAmount ? prod.discountAmount : ''}
                            onChange={(e) => handleRowDiscountAmountChange(idx, e.target.value)}
                            className="w-full px-2.5 py-1.5 rounded-lg border border-neutral-200 focus:border-rose-500 text-xs font-mono font-bold text-neutral-900 outline-none"
                          />
                        </div>

                        <div>
                          <label className="block text-[10px] font-bold text-emerald-800 mb-1">
                            Oxirgi summa (USD)
                          </label>
                          <div className="px-2.5 py-1.5 bg-emerald-50 border border-emerald-200 rounded-lg text-xs sm:text-sm font-extrabold text-emerald-900 font-mono tabular-nums flex items-center h-[32px]">
                            {formatMoney(prod.totalPrice)}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* 2-blok oxirida: Oxirgi summa, Konvertatsiya va Nasiya/Naqd */}
              <div className="p-4 rounded-2xl bg-white border border-rose-200/90 shadow-2xs space-y-3.5">
                <div className="flex items-center justify-between pb-2.5 border-b border-neutral-100">
                  <div>
                    <span className="text-xs font-bold text-neutral-800 block">
                      Topshirilgan mahsulotlar oxirgi summasi (USD):
                    </span>
                    {totalDiscountAll > 0 && (
                      <span className="text-[11px] text-neutral-500 font-mono">
                        Narx: {formatMoney(rawProductsBaseSum)} | Chegirma: -{formatMoney(totalDiscountAll)}
                      </span>
                    )}
                  </div>
                  <span className="text-base sm:text-lg font-extrabold font-mono text-rose-900 tabular-nums">
                    {formatMoney(totalProductsSum)}
                  </span>
                </div>

                {/* Qarzga (Nasiyaga) yoki Naqdga berish (100% chegirma bo'lsa avtomatik yopiladi) */}
                {isFullProductsDiscount ? (
                  <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex items-start gap-2">
                    <Check className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    <div>
                      <strong className="block text-emerald-950">
                        100% chegirma qo&apos;llanildi (0 USD)
                      </strong>
                      <span className="text-emerald-800">
                        Yakuniy summa 0 USD bo&apos;lgani sababli to&apos;lov va nasiyaga (qarzga) berish bo&apos;limlari avtomatik yopildi.
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-3">
                      <label
                        htmlFor="credit_toggle"
                        className="flex items-center gap-2 cursor-pointer select-none"
                      >
                        <input
                          id="credit_toggle"
                          type="checkbox"
                          checked={isGivenOnCredit}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setIsGivenOnCredit(checked);
                            if (!checked) {
                              setCreditDebtAmount(0);
                            } else {
                              setCreditDebtAmount(totalProductsSum);
                            }
                          }}
                          className="w-4 h-4 text-rose-600 rounded-md border-neutral-300 focus:ring-rose-500 cursor-pointer"
                        />
                        <span className="text-xs font-bold text-neutral-900 flex items-center gap-1.5">
                          <CreditCard className="w-3.5 h-3.5 text-rose-600" />
                          <span>Mahsulotlar qarzga berildi (Nasiya)</span>
                        </span>
                      </label>

                      {isGivenOnCredit && (
                        <button
                          type="button"
                          onClick={() => {
                            setCreditDebtAmount(totalProductsSum);
                            setHasManuallyEditedDebt(false);
                          }}
                          className="text-[11px] font-semibold text-rose-700 hover:text-rose-900 underline cursor-pointer"
                        >
                          To'liq qarzga (100%)
                        </button>
                      )}
                    </div>

                    {/* So'mdan USDga konvertatsiya (Nasiyaga yoki Naqdga berishda) */}
                    <UsdConverterPanel
                      label="Nasiya yoki naqd to'lovni so'mdan (UZS) USDga konvertatsiya qilish"
                      onApplyUsd={(usdVal, convNote) => {
                        if (isGivenOnCredit) {
                          setHasManuallyEditedDebt(true);
                          setCreditDebtAmount(usdVal);
                        }
                        setNotes((prev) => (prev ? `${prev} | ${convNote}` : convNote));
                      }}
                    />

                    {/* Mahsulot qiymatidan qanchasi qarz ekanligini kiritish */}
                    {isGivenOnCredit && (
                      <div className="p-3 rounded-xl bg-rose-50/60 border border-rose-200 space-y-2 animate-in fade-in">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <label className="text-xs font-bold text-rose-900">
                            Mahsulot qiymatidan qanchasi qarz (USD):
                          </label>
                          <span className="text-[11px] text-neutral-500">
                            Oxirgi summadan qarz miqdorini belgilang
                          </span>
                        </div>

                        <div className="relative">
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={creditDebtAmount === '' ? '' : creditDebtAmount}
                            onChange={(e) => {
                              setHasManuallyEditedDebt(true);
                              setCreditDebtAmount(
                                e.target.value === ''
                                  ? ''
                                  : sanitizeNonNegativeNumber(e.target.value, 0, {
                                      max: 1_000_000_000,
                                      decimals: 2,
                                    })
                              );
                            }}
                            placeholder={totalProductsSum.toString()}
                            className="w-full px-3.5 py-2.5 bg-white rounded-xl border border-rose-300 focus:border-rose-600 focus:ring-1 focus:ring-rose-300 text-sm font-bold text-neutral-900 font-mono tabular-nums outline-none"
                          />
                        </div>

                        <div className="flex items-center justify-between text-[11px] font-mono text-rose-800">
                          <span>Belgilangan qarz: {formatMoney(effectiveDebt)}</span>
                          {totalProductsSum > effectiveDebt && (
                            <span className="text-emerald-700 font-sans font-semibold">
                              (Naqd to'langan qismi: {formatMoney(totalProductsSum - effectiveDebt)})
                            </span>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
            )}

            {/* ========================================================= */}
            {/* Qarz va haqdorlik hisob-kitobi (USD) */}
            {/* ========================================================= */}
            <div className="space-y-3 pt-2 border-t border-rose-100">
              <h3 className="text-xs font-bold text-neutral-800 tracking-wide uppercase">
                {editingClient ? '3.' : '2.'} Qarz va haqdorlik hisob-kitobi (USD)
              </h3>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {/* Dastlabki (boshlang'ich) qarzdorlik */}
                <div className="p-3.5 rounded-2xl bg-amber-50/80 border border-amber-200/90 shadow-2xs space-y-1">
                  <label className="block text-xs font-bold text-amber-900">
                    Dastlabki (boshlang'ich) qarz (USD)
                  </label>
                  <div className="relative">
                    <input
                      type="number"
                      min="0"
                      step="any"
                      placeholder="0"
                      value={initialDebtAmount === '' ? '' : initialDebtAmount}
                      onChange={(e) => handleInitialDebtAmountChange(e.target.value)}
                      className="w-full px-3 py-2 bg-white rounded-xl border border-amber-300 focus:border-amber-600 focus:ring-1 focus:ring-amber-300 text-sm font-extrabold text-neutral-900 font-mono tabular-nums outline-none"
                    />
                  </div>
                  <p className="text-[10px] text-amber-800">
                    Bazaga kiritilgandagi qarz summasi
                  </p>
                </div>

                {/* Dastlabki bazaga kiritilgan sana */}
                <div className="p-3.5 rounded-2xl bg-amber-50/80 border border-amber-200/90 shadow-2xs space-y-1">
                  <label className="block text-xs font-bold text-amber-900">
                    Bazaga kiritilgan sana
                  </label>
                  <div className="relative">
                    <input
                      type="date"
                      value={initialDebtDate}
                      max={new Date().toISOString().slice(0, 10)}
                      onChange={(e) => setInitialDebtDate(e.target.value)}
                      className="w-full px-3 py-2 bg-white rounded-xl border border-amber-300 focus:border-amber-600 focus:ring-1 focus:ring-amber-300 text-xs font-bold text-neutral-900 font-mono outline-none"
                    />
                  </div>
                  <p className="text-[10px] text-amber-800">
                    Dastlabki kiritilgan sana (loglar bilan sinxron)
                  </p>
                </div>

                {/* Joriy (Hozirgi) qarzdorlik */}
                <div className="p-3.5 rounded-2xl bg-rose-50/90 border border-rose-200/90 shadow-2xs space-y-1">
                  <label className="block text-xs font-bold text-rose-900">
                    Joriy (Hozirgi) qarzdorlik (USD)
                  </label>
                  <div className="relative">
                    <input
                      type="number"
                      min="0"
                      step="any"
                      placeholder="0"
                      value={currentDebtAmount === '' ? '' : currentDebtAmount}
                      onChange={(e) => {
                        setHasManuallyEditedCurrentBalance(true);
                        setCurrentDebtAmount(
                          e.target.value === ''
                            ? ''
                            : sanitizeNonNegativeNumber(e.target.value, 0, {
                                max: 1_000_000_000,
                                decimals: 2,
                              })
                        );
                      }}
                      className="w-full px-3 py-2 bg-white rounded-xl border border-rose-300 focus:border-rose-600 focus:ring-1 focus:ring-rose-300 text-sm font-extrabold text-neutral-900 font-mono tabular-nums outline-none"
                    />
                  </div>
                  <p className="text-[10px] text-rose-800">
                    Mijozning amaldagi joriy qarz balansi
                  </p>
                </div>

                {/* Joriy haqdorlik / Avans */}
                <div className="p-3.5 rounded-2xl bg-emerald-50/70 border border-emerald-200/80 shadow-2xs space-y-1">
                  <label className="block text-xs font-bold text-emerald-900">
                    Joriy haqdorlik / Avans (USD)
                  </label>
                  <div className="relative">
                    <input
                      type="number"
                      min="0"
                      step="any"
                      placeholder="0"
                      value={currentAdvance === '' ? '' : currentAdvance}
                      onChange={(e) => {
                        setHasManuallyEditedCurrentBalance(true);
                        setCurrentAdvance(
                          e.target.value === ''
                            ? ''
                            : sanitizeNonNegativeNumber(e.target.value, 0, {
                                max: 1_000_000_000,
                                decimals: 2,
                              })
                        );
                      }}
                      className="w-full px-3 py-2 bg-white rounded-xl border border-emerald-200 focus:border-emerald-500 text-sm font-extrabold text-neutral-900 font-mono tabular-nums outline-none"
                    />
                  </div>
                  <div className="text-[11px] text-emerald-700 font-mono">
                    {formatMoney(typeof currentAdvance === 'number' ? currentAdvance : 0)}
                  </div>
                </div>
              </div>

              {/* Jami Joriy (Hozirgi) qarzdorlik umumiy hisobi */}
              <div className="p-3.5 rounded-2xl bg-rose-50/90 border border-rose-200/90 shadow-2xs space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-rose-900 uppercase tracking-wide">
                    {effectiveDebt === 0 && Number(currentAdvance) > 0
                      ? 'Joriy haqdorlik (Avans) summasi (USD):'
                      : 'Joriy (Hozirgi) qarzdorlik summasi (USD):'}
                  </span>
                  <span
                    className={`text-base sm:text-lg font-extrabold font-mono tabular-nums ${
                      effectiveDebt === 0 && Number(currentAdvance) > 0
                        ? 'text-emerald-800'
                        : 'text-rose-950'
                    }`}
                  >
                    {effectiveDebt === 0 && Number(currentAdvance) > 0
                      ? formatMoney(Number(currentAdvance) || 0)
                      : formatMoney(effectiveDebt)}
                  </span>
                </div>

                {editingClient && clientHasCreationLog ? (
                  <div className="p-2.5 rounded-xl bg-white/90 border border-rose-200/80 text-[11px] font-mono text-neutral-800 flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="font-sans font-bold text-neutral-600">Hisob-kitob:</span>
                    <span className="px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-950 font-bold">
                      Dastlabki qarz: {formatMoney(effectiveInitialDebt)}
                    </span>
                    {effectiveInitialAdvance > 0 && (
                      <span className="px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-900 font-bold">
                        − Dastlabki avans: {formatMoney(effectiveInitialAdvance)}
                      </span>
                    )}
                    {opsBreakdown.totalPayments > 0 && (
                      <span className="px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-900 font-bold">
                        − To&apos;lovlar: {formatMoney(opsBreakdown.totalPayments)}
                      </span>
                    )}
                    {opsBreakdown.totalProductDebts > 0 && (
                      <span className="px-1.5 py-0.5 rounded bg-rose-50 border border-rose-200 text-rose-900 font-bold">
                        + Nasiya mahsulot: {formatMoney(opsBreakdown.totalProductDebts)}
                      </span>
                    )}
                    {opsBreakdown.totalExtraDebts > 0 && (
                      <span className="px-1.5 py-0.5 rounded bg-rose-50 border border-rose-200 text-rose-900 font-bold">
                        + Qo&apos;shimcha qarz: {formatMoney(opsBreakdown.totalExtraDebts)}
                      </span>
                    )}
                    {opsBreakdown.totalReturns > 0 && (
                      <span className="px-1.5 py-0.5 rounded bg-sky-50 border border-sky-200 text-sky-900 font-bold">
                        − Qaytarilgan: {formatMoney(opsBreakdown.totalReturns)}
                      </span>
                    )}
                    <span className="font-bold text-neutral-950">
                      ={' '}
                      {expectedNetFromLogs >= 0
                        ? `Joriy qarz ${formatMoney(expectedNetFromLogs)}`
                        : `Joriy avans ${formatMoney(Math.abs(expectedNetFromLogs))}`}
                    </span>
                  </div>
                ) : (
                  <div className="text-[11px] text-rose-800 font-mono flex items-center gap-2 flex-wrap pt-0.5">
                    <span>
                      Dastlabki (boshlang&apos;ich) qarz:{' '}
                      <strong>{formatMoney(effectiveInitialDebt)}</strong>
                    </span>
                    {initialDebtDate && (
                      <span className="text-neutral-600">({initialDebtDate})</span>
                    )}
                  </div>
                )}

                {hasLogSyncMismatch && (
                  <div className="mt-1.5 pt-2 border-t border-rose-200/70 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="text-amber-900 font-semibold">
                      Loglardagi amaliyotlar (farq: {subsequentLogsNetDelta >= 0 ? '+' : ''}
                      {formatMoney(subsequentLogsNetDelta)}) bo&apos;yicha kutilayotgan balans:{' '}
                      <strong className="font-mono">
                        {expectedNetFromLogs >= 0
                          ? `Qarz ${formatMoney(expectedNetFromLogs)}`
                          : `Avans ${formatMoney(Math.abs(expectedNetFromLogs))}`}
                      </strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setHasManuallyEditedCurrentBalance(false);
                        if (expectedNetFromLogs >= 0) {
                          setCurrentDebtAmount(expectedNetFromLogs);
                          setCurrentAdvance('');
                        } else {
                          setCurrentDebtAmount(0);
                          setCurrentAdvance(Math.round(Math.abs(expectedNetFromLogs) * 100) / 100);
                        }
                      }}
                      className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold text-[10.5px] transition cursor-pointer shadow-2xs"
                    >
                      Amaliyotlarni dastlabki qarzga moslash
                    </button>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-neutral-800 mb-1">
                  Qo'shimcha izoh yoki kelishuv shartlari
                </label>
                <textarea
                  rows={2}
                  placeholder="To'lov muddati, konvertatsiya kursi yoki boshqa eslatmalar..."
                  value={notes}
                  onChange={(e) => setNotes(sanitizeTextSafe(e.target.value, 2000))}
                  className="w-full px-3 py-2 rounded-xl border border-neutral-200 focus:border-rose-500 text-sm text-neutral-900 outline-none"
                />
              </div>
            </div>

              {/* Form Actions */}
              {hasStockOverLimit && (
                <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                  <span>Ombordagi mavjud qoldiqdan ortiq miqdor kiritilgan. Saqlash uchun miqdorni mavjud qoldiqqa moslang.</span>
                </div>
              )}
              <div className={`pt-3 border-t border-rose-100 flex flex-wrap items-center gap-3 ${editingClient ? 'justify-between' : 'justify-end'}`}>
                {editingClient && (
                  <button
                    type="button"
                    onClick={handleOpenNakladnoy}
                    className="px-4 py-2.5 rounded-xl bg-neutral-900 hover:bg-black text-white text-xs sm:text-sm font-bold transition min-h-[44px] flex items-center gap-1.5 cursor-pointer shadow-xs"
                  >
                    <Printer className="w-4 h-4" />
                    <span>Print / Yuk xati (PDF)</span>
                  </button>
                )}

                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={onClose}
                    className="px-4 py-2.5 rounded-xl border border-neutral-200 text-xs sm:text-sm font-medium text-neutral-700 hover:bg-neutral-50 transition min-h-[44px] cursor-pointer"
                  >
                    Bekor qilish
                  </button>
                  <button
                    type="submit"
                    disabled={hasStockOverLimit}
                    className="px-5 py-2.5 rounded-xl bg-rose-700 hover:bg-rose-800 active:bg-rose-900 disabled:bg-neutral-300 disabled:text-neutral-500 disabled:cursor-not-allowed text-white text-xs sm:text-sm font-bold shadow-sm transition min-h-[44px] flex items-center gap-1.5 cursor-pointer"
                  >
                    <Check className="w-4 h-4 stroke-[2.5]" />
                    <span>{editingClient ? 'Saqlash' : "Mijozni qo'shish"}</span>
                  </button>
                </div>
              </div>
            </form>
          )}
        </div>
      </div>

      {/* Black-bordered Printable / PDF Nakladnoy Modal */}
      <NakladnoyModal
        isOpen={!!nakladnoyData}
        onClose={() => setNakladnoyData(null)}
        data={nakladnoyData}
      />

      {/* O'chirish tasdiqlash modali */}
      {confirmDeleteModal && (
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
                  {confirmDeleteModal.title}
                </h3>
                <p className="text-xs text-neutral-600 mt-0.5">
                  {confirmDeleteModal.description}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setConfirmDeleteModal(null)}
                className="px-4 py-2 rounded-xl border border-neutral-200 text-xs font-semibold text-neutral-700 hover:bg-neutral-50 min-h-[40px] cursor-pointer"
              >
                Bekor qilish
              </button>
              <button
                type="button"
                onClick={() => {
                  confirmDeleteModal.onConfirm();
                  setConfirmDeleteModal(null);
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
    </>
  );
};
