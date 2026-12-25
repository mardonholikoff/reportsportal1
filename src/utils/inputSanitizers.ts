import {
  Client,
  ClientAuditLog,
  DailyPlanItem,
  DeliveryPaymentInfo,
  FinancialPaymentSplit,
  MonthlyPlan,
  MonthlyPlanClientItem,
  MonthlyProductPlanClientItem,
  PlannedProductDeliveryItem,
  ProductItem,
  WarehouseProduct,
  WarehouseStockChangeLog,
} from '../types';

export const SAFE_NUMBER_MAX = 1_000_000_000_000; // 1 trillion cap to avoid Infinity / precision corruption
export const SAFE_DECIMAL_MAX = 1_000_000_000;

/**
 * Strips ASCII control characters (preserving tabs & newlines) and caps text length
 * so malformed pastes cannot corrupt JSON/Firestore documents.
 */
export function sanitizeTextSafe(raw: unknown, maxLength = 2000): string {
  if (raw === null || raw === undefined) return '';
  const str = typeof raw === 'string' ? raw : String(raw);
  const cleaned = str.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');
  return cleaned.length > maxLength ? cleaned.slice(0, maxLength) : cleaned;
}

/**
 * Sanitizes phone number strings: permits only digits, +, spaces, dashes, and parentheses.
 * Prevents letters or arbitrary symbols from entering phone fields.
 */
export function sanitizePhoneInput(raw: unknown, maxLength = 32): string {
  const str = sanitizeTextSafe(raw, 128);
  let result = '';
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (/[0-9\s\-()]/.test(ch)) {
      result += ch;
    } else if (ch === '+' && result.length === 0) {
      result += ch;
    }
    if (result.length >= maxLength) break;
  }
  return result;
}

/**
 * Strictly parses a finite number from unknown input, rejecting NaN, Infinity,
 * and mixed-letter strings such as "12abc".
 */
export function parseStrictFiniteNumber(val: unknown): number | null {
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : null;
  }
  if (typeof val === 'string') {
    const trimmed = val.trim().replace(/\s+/g, '').replace(/,/g, '.');
    if (!trimmed) return null;
    if (!/^[+-]?(\d+(\.\d+)?|\.\d+)$/.test(trimmed)) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/**
 * Coerces a value to a finite number clamped within [min, max], returning fallback if invalid.
 */
export function sanitizeFiniteNumber(
  val: unknown,
  fallback = 0,
  opts?: { min?: number; max?: number; decimals?: number }
): number {
  const min = opts?.min ?? -SAFE_NUMBER_MAX;
  const max = opts?.max ?? SAFE_NUMBER_MAX;
  const parsed = parseStrictFiniteNumber(val);
  if (parsed === null) {
    return Number.isFinite(fallback) ? Math.min(max, Math.max(min, fallback)) : 0;
  }
  let clamped = Math.min(max, Math.max(min, parsed));
  if (typeof opts?.decimals === 'number' && opts.decimals >= 0) {
    const factor = Math.pow(10, opts.decimals);
    clamped = Math.round(clamped * factor) / factor;
  }
  return Object.is(clamped, -0) ? 0 : clamped;
}

/**
 * Coerces a value to a finite non-negative number clamped within [0, max].
 */
export function sanitizeNonNegativeNumber(
  val: unknown,
  fallback = 0,
  opts?: { max?: number; decimals?: number }
): number {
  return sanitizeFiniteNumber(val, Math.max(0, fallback), {
    min: 0,
    max: opts?.max ?? SAFE_NUMBER_MAX,
    decimals: opts?.decimals,
  });
}

/**
 * Sanitizes live user typing in decimal numeric inputs.
 * Strips letters/symbols/e/E/+, limits to one decimal point, caps decimals and upper bound.
 */
export function sanitizeDecimalInputStr(
  raw: string,
  opts?: { allowNegative?: boolean; max?: number; maxDecimals?: number }
): string {
  if (!raw) return '';
  const allowNegative = Boolean(opts?.allowNegative);
  const max = opts?.max ?? SAFE_NUMBER_MAX;
  const maxDecimals = opts?.maxDecimals ?? 4;

  let s = raw.replace(/\s+/g, '').replace(/,/g, '.');
  let sign = '';
  if (allowNegative && s.startsWith('-')) {
    sign = '-';
    s = s.slice(1);
  }
  s = s.replace(/[^0-9.]/g, '');

  const dotIdx = s.indexOf('.');
  if (dotIdx !== -1) {
    const intPart = s.slice(0, dotIdx);
    const decPart = s
      .slice(dotIdx + 1)
      .replace(/\./g, '')
      .slice(0, maxDecimals);
    s = `${intPart}.${decPart}`;
  }

  if (!s) return sign;
  if (s === '.') return `${sign}0.`;

  const checkNum = Number(`${sign}${s}`);
  if (!Number.isFinite(checkNum)) {
    return String(max);
  }
  if (checkNum > max) {
    return String(max);
  }
  if (allowNegative && checkNum < -max) {
    return String(-max);
  }
  return `${sign}${s}`;
}

/**
 * Sanitizes live user typing in integer-only numeric inputs.
 */
export function sanitizeIntegerInputStr(
  raw: string,
  opts?: { max?: number }
): string {
  if (!raw) return '';
  const max = opts?.max ?? 1_000_000_000;
  const digits = raw.replace(/[^0-9]/g, '');
  if (!digits) return '';
  const num = Number(digits);
  if (!Number.isFinite(num)) return String(max);
  if (num > max) return String(max);
  return String(Math.floor(num));
}

/**
 * Strict Excel cell / string numeric parser.
 * Accepts numbers or cleanly formatted numeric strings (optional currency/unit labels like "$", "USD", "so'm", "dona", "kg").
 * Rejects phone numbers (+998...), dates (2026-11-14), and mixed-letter garbage ("12abc34").
 */
export function parseStrictExcelNumeric(
  rawInput: unknown,
  opts?: { allowNegative?: boolean; max?: number; decimals?: number }
): number | null {
  const allowNegative = Boolean(opts?.allowNegative);
  const max = opts?.max ?? SAFE_NUMBER_MAX;
  const decimals = opts?.decimals ?? 2;

  if (typeof rawInput === 'number') {
    if (!Number.isFinite(rawInput)) return null;
    if (!allowNegative && rawInput < 0) return 0;
    const clamped = Math.min(max, allowNegative ? Math.max(-max, rawInput) : Math.max(0, rawInput));
    const factor = Math.pow(10, decimals);
    const rounded = Math.round(clamped * factor) / factor;
    return Object.is(rounded, -0) ? 0 : rounded;
  }

  if (typeof rawInput !== 'string') return null;
  const trimmed = rawInput.replace(/[\u00A0\u202F]/g, ' ').trim();
  if (!trimmed) return null;

  // Reject obvious date strings (YYYY-MM-DD, DD.MM.YYYY, DD/MM/YYYY) or ranges (100-200)
  if (/^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}/.test(trimmed)) return null;
  if (/^\d{1,2}[./]\d{1,2}[./]\d{2,4}$/.test(trimmed)) return null;
  if (/^\+?\d[\d\s\-()]{8,}$/.test(trimmed) && (trimmed.startsWith('+') || /^998/.test(trimmed.replace(/\D/g, '')))) {
    return null;
  }

  // Strip known currency/unit tokens ONLY at edges
  const strippedUnits = trimmed
    .replace(/^(\$|usd|usdt)\s*/i, '')
    .replace(/\s*(\$|usd|usdt|uzs|so'm|som|sum|сум|долл|dona|ta|kg|gr|g|l|litr|m|metr|sht|шт|korobka|kor|qop|idish|blok|yashik|%)+\.?$/i, '')
    .trim();

  if (!strippedUnits) return null;
  // Must not contain any remaining alphabetic letters
  if (/[a-zA-Zа-яА-ЯёЁўқғҳЎҚҒҲ]/.test(strippedUnits)) return null;
  // Reject multiple hyphens or range patterns like "100-200"
  if (/\d\s*-\s*\d/.test(strippedUnits)) return null;

  // Normalize thousands separators cleanly:
  // Examples: "1 250.50", "1,250.50", "1.250,50", "1250,5", "1 250"
  let compact = strippedUnits.replace(/\s+/g, '');
  if (!/^[+-]?[\d.,]+$/.test(compact)) return null;

  const lastDot = compact.lastIndexOf('.');
  const lastComma = compact.lastIndexOf(',');
  if (lastDot !== -1 && lastComma !== -1) {
    // Whichever appears last is the decimal separator
    if (lastComma > lastDot) {
      compact = compact.replace(/\./g, '').replace(',', '.');
    } else {
      compact = compact.replace(/,/g, '');
    }
  } else if (lastComma !== -1) {
    const parts = compact.split(',');
    if (parts.length > 2) {
      // e.g. 1,250,000 -> thousands commas
      compact = parts.join('');
    } else if (parts.length === 2 && parts[1].length === 3 && parts[0].replace(/^[+-]/, '').length >= 1 && Number(parts[0].replace(/^[+-]/, '')) > 0) {
      // Ambiguous "1,250" could be thousands; keep decimal if <= 2 digits or leading 0, else treat as decimal for small counts unless comma appears like standard EN thousands?
      // Better: in Uzbek/Russian Excel, "1,5" is 1.5 while "1,250" is usually 1.25 or 1250; keep comma as decimal point consistently as existing importer did unless multiple commas.
      compact = compact.replace(',', '.');
    } else {
      compact = compact.replace(',', '.');
    }
  } else if (lastDot !== -1) {
    const parts = compact.split('.');
    if (parts.length > 2) {
      compact = parts.join('');
    }
  }

  if (!/^[+-]?(\d+(\.\d+)?|\.\d+)$/.test(compact)) return null;
  const num = Number(compact);
  if (!Number.isFinite(num)) return null;
  if (!allowNegative && num < 0) return 0;

  const clamped = Math.min(max, allowNegative ? Math.max(-max, num) : Math.max(0, num));
  const factor = Math.pow(10, decimals);
  const rounded = Math.round(clamped * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * Recursively sanitizes data before saving to Firestore or JSON storage:
 * strips undefined, converts NaN/Infinity/-Infinity to 0 (instead of null),
 * and cleans control characters from strings.
 */
export function sanitizeJsonSafe<T>(data: T, depth = 0): T {
  if (depth > 30) return data;
  if (data === null || data === undefined) return data;
  if (typeof data === 'number') {
    if (!Number.isFinite(data)) return 0 as unknown as T;
    const clamped = Math.min(SAFE_NUMBER_MAX, Math.max(-SAFE_NUMBER_MAX, data));
    return (Object.is(clamped, -0) ? 0 : clamped) as unknown as T;
  }
  if (typeof data === 'string') {
    return sanitizeTextSafe(data, 10000) as unknown as T;
  }
  if (typeof data === 'boolean') return data;
  if (Array.isArray(data)) {
    return data
      .filter((item) => item !== undefined && typeof item !== 'function' && typeof item !== 'symbol')
      .map((item) => sanitizeJsonSafe(item, depth + 1)) as unknown as T;
  }
  if (typeof data === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(data as Record<string, unknown>)) {
      if (val === undefined || typeof val === 'function' || typeof val === 'symbol') continue;
      out[key] = sanitizeJsonSafe(val, depth + 1);
    }
    return out as T;
  }
  return data;
}

export function sanitizeProductItem(p: ProductItem): ProductItem {
  const quantity = sanitizeNonNegativeNumber(p.quantity, 0, { decimals: 3 });
  const unitPrice = sanitizeNonNegativeNumber(p.unitPrice, 0, { decimals: 2 });
  const originalUnitPrice =
    p.originalUnitPrice !== undefined
      ? sanitizeNonNegativeNumber(p.originalUnitPrice, unitPrice, { decimals: 2 })
      : undefined;
  const discountPercent =
    p.discountPercent !== undefined
      ? sanitizeFiniteNumber(p.discountPercent, 0, { min: 0, max: 100, decimals: 2 })
      : undefined;
  const discountAmount =
    p.discountAmount !== undefined
      ? sanitizeNonNegativeNumber(p.discountAmount, 0, { decimals: 2 })
      : undefined;
  const totalPrice = sanitizeNonNegativeNumber(
    p.totalPrice,
    Math.round(quantity * unitPrice * 100) / 100,
    { decimals: 2 }
  );

  return {
    ...p,
    id: sanitizeTextSafe(p.id, 128),
    name: sanitizeTextSafe(p.name, 400),
    unit: sanitizeTextSafe(p.unit || 'dona', 64),
    quantity,
    unitPrice,
    ...(originalUnitPrice !== undefined ? { originalUnitPrice } : {}),
    ...(discountPercent !== undefined ? { discountPercent } : {}),
    ...(discountAmount !== undefined ? { discountAmount } : {}),
    totalPrice,
    ...(p.warehouseId !== undefined ? { warehouseId: sanitizeTextSafe(p.warehouseId, 128) } : {}),
  };
}

function sanitizeFinancialSplit(sp: FinancialPaymentSplit): FinancialPaymentSplit {
  return {
    ...sp,
    methodLabel: sanitizeTextSafe(sp.methodLabel, 120),
    amount: sanitizeNonNegativeNumber(sp.amount, 0, { decimals: 2 }),
    ...(sp.amountUzs !== undefined
      ? { amountUzs: sanitizeNonNegativeNumber(sp.amountUzs, 0, { decimals: 0 }) }
      : {}),
    ...(sp.exchangeRate !== undefined
      ? { exchangeRate: sanitizeFiniteNumber(sp.exchangeRate, 12800, { min: 1, max: 1_000_000, decimals: 2 }) }
      : {}),
  };
}

function sanitizeDeliveryPaymentInfo(dp: DeliveryPaymentInfo): DeliveryPaymentInfo {
  return {
    ...dp,
    paymentLabel: sanitizeTextSafe(dp.paymentLabel, 160),
    paidAmount: sanitizeNonNegativeNumber(dp.paidAmount, 0, { decimals: 2 }),
    totalAmount: sanitizeNonNegativeNumber(dp.totalAmount, 0, { decimals: 2 }),
    debtAmount: sanitizeNonNegativeNumber(dp.debtAmount, 0, { decimals: 2 }),
    ...(dp.paidAmountUzs !== undefined
      ? { paidAmountUzs: sanitizeNonNegativeNumber(dp.paidAmountUzs, 0, { decimals: 0 }) }
      : {}),
    ...(dp.exchangeRate !== undefined
      ? { exchangeRate: sanitizeFiniteNumber(dp.exchangeRate, 12800, { min: 1, max: 1_000_000, decimals: 2 }) }
      : {}),
    ...(Array.isArray(dp.splits)
      ? { splits: dp.splits.map(sanitizeFinancialSplit) }
      : {}),
  };
}

function sanitizeClientAuditLog(log: ClientAuditLog): ClientAuditLog {
  return {
    ...log,
    id: sanitizeTextSafe(log.id, 128),
    clientId: sanitizeTextSafe(log.clientId, 128),
    author: sanitizeTextSafe(log.author, 64),
    title: sanitizeTextSafe(log.title, 300),
    details: sanitizeTextSafe(log.details, 2000),
    ...(log.amountChanged !== undefined
      ? { amountChanged: sanitizeFiniteNumber(log.amountChanged, 0, { decimals: 2 }) }
      : {}),
    ...(log.amountUzs !== undefined
      ? { amountUzs: sanitizeNonNegativeNumber(log.amountUzs, 0, { decimals: 0 }) }
      : {}),
    ...(log.exchangeRate !== undefined
      ? { exchangeRate: sanitizeFiniteNumber(log.exchangeRate, 12800, { min: 1, max: 1_000_000, decimals: 2 }) }
      : {}),
  };
}

export function sanitizeClientRecord(client: Client): Client {
  const cleanPhones = Array.isArray(client.phones)
    ? client.phones.map((ph) => sanitizePhoneInput(ph)).filter(Boolean)
    : [];
  const cleanPhone = sanitizeTextSafe(client.phone, 128);
  const currentDebt = sanitizeNonNegativeNumber(client.currentDebt, 0, { decimals: 2 });
  const currentAdvance = sanitizeNonNegativeNumber(client.currentAdvance, 0, { decimals: 2 });
  const initialDebt =
    client.initialDebt !== undefined
      ? sanitizeNonNegativeNumber(client.initialDebt, 0, { decimals: 2 })
      : undefined;

  return {
    ...client,
    id: sanitizeTextSafe(client.id, 128),
    name: sanitizeTextSafe(client.name, 300),
    ...(client.clientCode !== undefined ? { clientCode: sanitizeTextSafe(client.clientCode, 64) } : {}),
    ...(client.contactName !== undefined ? { contactName: sanitizeTextSafe(client.contactName, 200) } : {}),
    ...(client.businessType !== undefined ? { businessType: sanitizeTextSafe(client.businessType, 200) } : {}),
    ...(client.employeesCount !== undefined
      ? { employeesCount: sanitizeTextSafe(client.employeesCount, 32) }
      : {}),
    phone: cleanPhone || cleanPhones.join(', '),
    phones: cleanPhones,
    address: sanitizeTextSafe(client.address, 400),
    ...(client.region !== undefined ? { region: sanitizeTextSafe(client.region, 120) } : {}),
    ...(client.district !== undefined ? { district: sanitizeTextSafe(client.district, 120) } : {}),
    ...(client.landmark !== undefined ? { landmark: sanitizeTextSafe(client.landmark, 300) } : {}),
    ...(client.notes !== undefined ? { notes: sanitizeTextSafe(client.notes, 2000) } : {}),
    products: Array.isArray(client.products) ? client.products.map(sanitizeProductItem) : [],
    ...(initialDebt !== undefined ? { initialDebt } : {}),
    currentDebt,
    currentAdvance,
    ...(Array.isArray(client.logs) ? { logs: client.logs.map(sanitizeClientAuditLog) } : {}),
  };
}

function sanitizeWarehouseStockLog(log: WarehouseStockChangeLog): WarehouseStockChangeLog {
  return {
    ...log,
    id: sanitizeTextSafe(log.id, 128),
    author: sanitizeTextSafe(log.author, 64),
    previousPieces: sanitizeNonNegativeNumber(log.previousPieces, 0, { decimals: 2 }),
    newPieces: sanitizeNonNegativeNumber(log.newPieces, 0, { decimals: 2 }),
    deltaPieces: sanitizeFiniteNumber(log.deltaPieces, 0, { decimals: 2 }),
    ...(log.previousInitialPieces !== undefined
      ? { previousInitialPieces: sanitizeNonNegativeNumber(log.previousInitialPieces, 0, { decimals: 2 }) }
      : {}),
    ...(log.newInitialPieces !== undefined
      ? { newInitialPieces: sanitizeNonNegativeNumber(log.newInitialPieces, 0, { decimals: 2 }) }
      : {}),
    ...(log.quantityInUnit !== undefined
      ? { quantityInUnit: sanitizeNonNegativeNumber(log.quantityInUnit, 0, { decimals: 2 }) }
      : {}),
    ...(log.note !== undefined ? { note: sanitizeTextSafe(log.note, 500) } : {}),
  };
}

export function sanitizeWarehouseProductRecord(product: WarehouseProduct): WarehouseProduct {
  const volumePerPiece = sanitizeFiniteNumber(product.volumePerPiece, 1, {
    min: 0.001,
    max: SAFE_NUMBER_MAX,
    decimals: 3,
  });
  const piecesPerPackage = Math.max(
    1,
    Math.round(sanitizeFiniteNumber(product.piecesPerPackage, 1, { min: 1, max: 1_000_000 }))
  );
  const price = sanitizeNonNegativeNumber(product.price, 0, { decimals: 2 });
  const intakeQuantity = sanitizeNonNegativeNumber(product.intakeQuantity, 0, { decimals: 2 });
  const totalPieces = sanitizeNonNegativeNumber(product.totalPieces, 0, { decimals: 2 });
  const totalSum = sanitizeNonNegativeNumber(product.totalSum, 0, { decimals: 2 });
  const totalVolume = sanitizeNonNegativeNumber(product.totalVolume, totalPieces * volumePerPiece, {
    decimals: 3,
  });

  const {
    yukXatiName: _legacyYukXatiName,
    secondaryName: rawSecondaryName,
    productGroup: rawProductGroup,
    ...cleanProductRest
  } = product as WarehouseProduct & { yukXatiName?: unknown };
  const cleanSecondaryName =
    rawSecondaryName !== undefined ? sanitizeTextSafe(String(rawSecondaryName), 250) : '';
  const cleanProductGroup =
    rawProductGroup !== undefined ? sanitizeTextSafe(String(rawProductGroup), 160).trim() : '';

  return {
    ...cleanProductRest,
    id: sanitizeTextSafe(product.id, 128),
    brand: sanitizeTextSafe(product.brand, 160),
    name: sanitizeTextSafe(product.name, 300),
    ...(cleanProductGroup ? { productGroup: cleanProductGroup } : {}),
    mark1: sanitizeTextSafe(product.mark1 || '', 120),
    mark2: sanitizeTextSafe(product.mark2 || '', 120),
    extraMarks: Array.isArray(product.extraMarks)
      ? product.extraMarks.map((m) => sanitizeTextSafe(m, 120)).filter(Boolean)
      : undefined,
    baseUnit: sanitizeTextSafe(product.baseUnit || 'dona', 64),
    pieceUnitName: sanitizeTextSafe(product.pieceUnitName || '1 dona', 64),
    packageUnitName: sanitizeTextSafe(product.packageUnitName || '', 64),
    volumePerPiece,
    piecesPerPackage,
    price,
    intakeQuantity,
    totalSum,
    totalPieces,
    totalVolume,
    ...(product.initialIntakeQuantity !== undefined
      ? {
          initialIntakeQuantity: sanitizeNonNegativeNumber(product.initialIntakeQuantity, 0, {
            decimals: 2,
          }),
        }
      : {}),
    ...(product.initialTotalPieces !== undefined
      ? {
          initialTotalPieces: sanitizeNonNegativeNumber(product.initialTotalPieces, 0, {
            decimals: 2,
          }),
        }
      : {}),
    ...(product.initialTotalVolume !== undefined
      ? {
          initialTotalVolume: sanitizeNonNegativeNumber(product.initialTotalVolume, 0, {
            decimals: 3,
          }),
        }
      : {}),
    ...(product.minSellingPrice !== undefined
      ? { minSellingPrice: sanitizeNonNegativeNumber(product.minSellingPrice, 0, { decimals: 2 }) }
      : {}),
    ...(product.notes !== undefined ? { notes: sanitizeTextSafe(product.notes, 1000) } : {}),
    ...(cleanSecondaryName ? { secondaryName: cleanSecondaryName } : {}),
    ...(Array.isArray(product.stockHistory)
      ? { stockHistory: product.stockHistory.map(sanitizeWarehouseStockLog) }
      : {}),
  };
}

export function sanitizeDailyPlanRecord(plan: DailyPlanItem): DailyPlanItem {
  return {
    ...plan,
    id: sanitizeTextSafe(plan.id, 128),
    clientName: sanitizeTextSafe(plan.clientName, 300),
    clientPhone: sanitizeTextSafe(plan.clientPhone, 128),
    clientAddress: sanitizeTextSafe(plan.clientAddress, 400),
    ...(plan.plannedAmount !== undefined
      ? { plannedAmount: sanitizeNonNegativeNumber(plan.plannedAmount, 0, { decimals: 2 }) }
      : {}),
    ...(plan.closedClientDebt !== undefined
      ? { closedClientDebt: sanitizeNonNegativeNumber(plan.closedClientDebt, 0, { decimals: 2 }) }
      : {}),
    ...(plan.closedClientAdvance !== undefined
      ? { closedClientAdvance: sanitizeNonNegativeNumber(plan.closedClientAdvance, 0, { decimals: 2 }) }
      : {}),
    ...(typeof plan.yukXatiNumber === 'string' && plan.yukXatiNumber.trim()
      ? { yukXatiNumber: sanitizeTextSafe(plan.yukXatiNumber.trim(), 32) }
      : {}),
    ...(plan.financialAction
      ? {
          financialAction: {
            ...plan.financialAction,
            methodLabel: sanitizeTextSafe(plan.financialAction.methodLabel, 120),
            amount: sanitizeNonNegativeNumber(plan.financialAction.amount, 0, { decimals: 2 }),
            ...(plan.financialAction.amountUzs !== undefined
              ? {
                  amountUzs: sanitizeNonNegativeNumber(plan.financialAction.amountUzs, 0, {
                    decimals: 0,
                  }),
                }
              : {}),
            ...(plan.financialAction.exchangeRate !== undefined
              ? {
                  exchangeRate: sanitizeFiniteNumber(plan.financialAction.exchangeRate, 12800, {
                    min: 1,
                    max: 1_000_000,
                    decimals: 2,
                  }),
                }
              : {}),
            ...(Array.isArray(plan.financialAction.splits)
              ? { splits: plan.financialAction.splits.map(sanitizeFinancialSplit) }
              : {}),
          },
        }
      : {}),
    ...(Array.isArray(plan.productsDelivered)
      ? { productsDelivered: plan.productsDelivered.map(sanitizeProductItem) }
      : {}),
    ...(plan.deliveryPayment
      ? { deliveryPayment: sanitizeDeliveryPaymentInfo(plan.deliveryPayment) }
      : {}),
    ...(Array.isArray(plan.productsReturned)
      ? {
          productsReturned: plan.productsReturned.map((r) => ({
            ...r,
            name: sanitizeTextSafe(r.name, 400),
            unit: sanitizeTextSafe(r.unit || 'dona', 64),
            quantity: sanitizeNonNegativeNumber(r.quantity, 0, { decimals: 3 }),
            ...(r.unitPrice !== undefined
              ? { unitPrice: sanitizeNonNegativeNumber(r.unitPrice, 0, { decimals: 2 }) }
              : {}),
          })),
        }
      : {}),
    ...(Array.isArray(plan.actionsHistory)
      ? {
          actionsHistory: plan.actionsHistory.map((ah) => ({
            ...ah,
            ...(ah.financialAction
              ? {
                  financialAction: {
                    ...ah.financialAction,
                    methodLabel: sanitizeTextSafe(ah.financialAction.methodLabel, 120),
                    amount: sanitizeNonNegativeNumber(ah.financialAction.amount, 0, { decimals: 2 }),
                    ...(ah.financialAction.amountUzs !== undefined
                      ? {
                          amountUzs: sanitizeNonNegativeNumber(ah.financialAction.amountUzs, 0, {
                            decimals: 0,
                          }),
                        }
                      : {}),
                    ...(ah.financialAction.exchangeRate !== undefined
                      ? {
                          exchangeRate: sanitizeFiniteNumber(ah.financialAction.exchangeRate, 12800, {
                            min: 1,
                            max: 1_000_000,
                            decimals: 2,
                          }),
                        }
                      : {}),
                    ...(Array.isArray(ah.financialAction.splits)
                      ? { splits: ah.financialAction.splits.map(sanitizeFinancialSplit) }
                      : {}),
                  },
                }
              : {}),
            ...(Array.isArray(ah.productsDelivered)
              ? { productsDelivered: ah.productsDelivered.map(sanitizeProductItem) }
              : {}),
            ...(ah.deliveryPayment
              ? { deliveryPayment: sanitizeDeliveryPaymentInfo(ah.deliveryPayment) }
              : {}),
            ...(Array.isArray(ah.productsReturned)
              ? {
                  productsReturned: ah.productsReturned.map((r) => ({
                    ...r,
                    name: sanitizeTextSafe(r.name, 400),
                    unit: sanitizeTextSafe(r.unit || 'dona', 64),
                    quantity: sanitizeNonNegativeNumber(r.quantity, 0, { decimals: 3 }),
                    ...(r.unitPrice !== undefined
                      ? { unitPrice: sanitizeNonNegativeNumber(r.unitPrice, 0, { decimals: 2 }) }
                      : {}),
                  })),
                }
              : {}),
          })),
        }
      : {}),
    ...(plan.reportNote !== undefined ? { reportNote: sanitizeTextSafe(plan.reportNote, 2000) } : {}),
    ...(plan.planNote !== undefined ? { planNote: sanitizeTextSafe(plan.planNote, 1000) } : {}),
  };
}

function sanitizePlannedProductItem(p: PlannedProductDeliveryItem): PlannedProductDeliveryItem {
  const quantity = sanitizeNonNegativeNumber(p.quantity, 0, { decimals: 3 });
  const originalUnitPrice = sanitizeNonNegativeNumber(p.originalUnitPrice, 0, { decimals: 2 });
  const discountPercent = sanitizeFiniteNumber(p.discountPercent, 0, { min: 0, max: 100, decimals: 2 });
  const unitPrice = sanitizeNonNegativeNumber(p.unitPrice, originalUnitPrice, { decimals: 2 });
  const totalPrice = sanitizeNonNegativeNumber(
    p.totalPrice,
    Math.round(quantity * unitPrice * 100) / 100,
    { decimals: 2 }
  );
  return {
    ...p,
    productName: sanitizeTextSafe(p.productName, 300),
    unit: sanitizeTextSafe(p.unit || 'dona', 64),
    quantity,
    originalUnitPrice,
    discountPercent,
    ...(p.discountAmount !== undefined
      ? { discountAmount: sanitizeNonNegativeNumber(p.discountAmount, 0, { decimals: 2 }) }
      : {}),
    unitPrice,
    totalPrice,
  };
}

export function sanitizeMonthlyPlanRecord(plan: MonthlyPlan): MonthlyPlan {
  const sanitizedInitialDebts = plan.initialClientDebts
    ? Object.fromEntries(
        Object.entries(plan.initialClientDebts).map(([k, v]) => [
          k,
          sanitizeNonNegativeNumber(v, 0, { decimals: 2 }),
        ])
      )
    : undefined;

  return {
    ...plan,
    id: sanitizeTextSafe(plan.id, 128),
    targets: Array.isArray(plan.targets)
      ? plan.targets.map((t) => ({
          ...t,
          targetAmount: sanitizeNonNegativeNumber(t.targetAmount, 0, { decimals: 2 }),
        }))
      : [],
    ...(plan.decadeTargets
      ? {
          decadeTargets: {
            decade1: sanitizeNonNegativeNumber(plan.decadeTargets.decade1, 0, { decimals: 2 }),
            decade2: sanitizeNonNegativeNumber(plan.decadeTargets.decade2, 0, { decimals: 2 }),
            decade3: sanitizeNonNegativeNumber(plan.decadeTargets.decade3, 0, { decimals: 2 }),
          },
        }
      : {}),
    ...(Array.isArray(plan.clientPlans)
      ? {
          clientPlans: plan.clientPlans.map(
            (cp): MonthlyPlanClientItem => ({
              ...cp,
              clientName: sanitizeTextSafe(cp.clientName, 300),
              initialDebt: sanitizeNonNegativeNumber(cp.initialDebt, 0, { decimals: 2 }),
              targetAmount: sanitizeNonNegativeNumber(cp.targetAmount, 0, { decimals: 2 }),
              decade1: sanitizeNonNegativeNumber(cp.decade1, 0, { decimals: 2 }),
              decade2: sanitizeNonNegativeNumber(cp.decade2, 0, { decimals: 2 }),
              decade3: sanitizeNonNegativeNumber(cp.decade3, 0, { decimals: 2 }),
            })
          ),
        }
      : {}),
    ...(Array.isArray(plan.productClientPlans)
      ? {
          productClientPlans: plan.productClientPlans.map(
            (pp): MonthlyProductPlanClientItem => ({
              ...pp,
              clientName: sanitizeTextSafe(pp.clientName, 300),
              targetAmount: sanitizeNonNegativeNumber(pp.targetAmount, 0, { decimals: 2 }),
              plannedProducts: Array.isArray(pp.plannedProducts)
                ? pp.plannedProducts.map(sanitizePlannedProductItem)
                : [],
            })
          ),
        }
      : {}),
    ...(sanitizedInitialDebts ? { initialClientDebts: sanitizedInitialDebts } : {}),
    ...(plan.initialTotalDebt !== undefined
      ? { initialTotalDebt: sanitizeNonNegativeNumber(plan.initialTotalDebt, 0, { decimals: 2 }) }
      : {}),
    ...(plan.notes !== undefined ? { notes: sanitizeTextSafe(plan.notes, 2000) } : {}),
  };
}

let globalGuardsInstalled = false;

/**
 * Installs document-level input guards so ALL `<input type="number">` and `<input type="tel">`
 * fields across the app reject invalid characters (`e`, `E`, `+`, `-` in non-negative numbers,
 * letters, corrupt pastes, and accidental mousewheel scroll changes).
 */
export function installGlobalNumericInputGuards(): void {
  if (typeof document === 'undefined' || globalGuardsInstalled) return;
  globalGuardsInstalled = true;

  const CONTROL_KEYS = new Set([
    'Backspace',
    'Delete',
    'Tab',
    'Escape',
    'Enter',
    'ArrowLeft',
    'ArrowRight',
    'ArrowUp',
    'ArrowDown',
    'Home',
    'End',
    'Clear',
  ]);

  document.addEventListener(
    'keydown',
    (e: KeyboardEvent) => {
      const target = e.target;
      if (!(target instanceof HTMLInputElement)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (CONTROL_KEYS.has(e.key) || e.key.length > 1) return;

      if (target.type === 'number') {
        const minAttr = target.getAttribute('min');
        const allowNegative = minAttr !== null && minAttr !== '' && Number(minAttr) < 0;
        const stepAttr = target.getAttribute('step');
        const isIntegerOnly =
          stepAttr === '1' || target.inputMode === 'numeric';

        if (e.key === 'e' || e.key === 'E' || e.key === '+') {
          e.preventDefault();
          return;
        }
        if (e.key === '-') {
          if (!allowNegative) {
            e.preventDefault();
          }
          return;
        }
        if (e.key === '.' || e.key === ',') {
          if (isIntegerOnly) {
            e.preventDefault();
            return;
          }
          if (target.value.includes('.') || target.value.includes(',')) {
            e.preventDefault();
          }
          return;
        }
        if (!/^[0-9]$/.test(e.key)) {
          e.preventDefault();
        }
        return;
      }

      if (target.type === 'tel') {
        if (!/^[0-9+\-\s()]$/.test(e.key)) {
          e.preventDefault();
        }
      }
    },
    true
  );

  document.addEventListener(
    'paste',
    (e: ClipboardEvent) => {
      const target = e.target;
      if (!(target instanceof HTMLInputElement)) return;

      const text = e.clipboardData?.getData('text') ?? '';
      if (!text) return;

      if (target.type === 'number') {
        const minAttr = target.getAttribute('min');
        const allowNegative = minAttr !== null && minAttr !== '' && Number(minAttr) < 0;
        const stepAttr = target.getAttribute('step');
        const isIntegerOnly =
          stepAttr === '1' || target.inputMode === 'numeric';

        const normalized = text.trim().replace(/\s+/g, '').replace(/,/g, '.');
        const pattern = allowNegative ? /^-?\d+(\.\d+)?$/ : /^\d+(\.\d+)?$/;
        if (!pattern.test(normalized)) {
          e.preventDefault();
          return;
        }
        if (isIntegerOnly && normalized.includes('.')) {
          e.preventDefault();
          return;
        }
        const parsed = Number(normalized);
        if (!Number.isFinite(parsed) || Math.abs(parsed) > SAFE_NUMBER_MAX) {
          e.preventDefault();
        }
        return;
      }

      if (target.type === 'tel') {
        // Reject clipboard pastes containing alphabetic letters into phone fields
        if (/[a-zA-Zа-яА-ЯёЁўқғҳЎҚҒҲ]/.test(text) || !/\d/.test(text)) {
          e.preventDefault();
        }
      }
    },
    true
  );

  document.addEventListener(
    'wheel',
    (e: WheelEvent) => {
      const target = e.target;
      if (
        target instanceof HTMLInputElement &&
        target.type === 'number' &&
        document.activeElement === target
      ) {
        target.blur();
      }
    },
    { passive: true, capture: true }
  );
}
