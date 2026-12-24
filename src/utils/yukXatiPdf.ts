import { jsPDF } from 'jspdf';
import {
  Client,
  DailyPlanItem,
  DeliveryPaymentInfo,
  ProductItem,
  WarehouseProduct,
} from '../types';
import { formatDateDMY, formatMoney, formatNumber } from './format';

export function formatYukXatiMoney(amount: number | undefined | null): string {
  return formatMoney(amount).replace(/\s*USD$/i, '$');
}
import {
  resolveProductStandardDisplayName,
  resolveProductSecondaryDisplayName,
} from './yukXatiCatalog';
import { getPlanBalanceSnapshot } from './planBalanceSnapshot';

export type YukXatiVariant = 'standard' | 'secondary';

export interface YukXatiProductRow {
  index: number;
  standardName: string;
  name: string;
  quantity: number;
  unit: string;
  qtyDisplay: string;
  unitPrice: number;
  baseTotal: number;
  discountAmount: number;
  discountedTotal: number;
}

export interface YukXatiReturnedProductRow {
  index: number;
  standardName: string;
  name: string;
  quantity: number;
  unit: string;
  qtyDisplay: string;
  unitPrice: number;
  totalPrice: number;
}

export interface YukXatiPaymentRow {
  index: number;
  typeLabel: string;
  amount: number;
  amountUzs?: number;
}

export interface YukXatiData {
  docNumber: string;
  clientId: string;
  clientName: string;
  dateKey: string;
  dateFormatted: string;
  products: YukXatiProductRow[];
  totalBasePrice: number;
  totalDiscountAmount: number;
  totalDiscountedPrice: number;
  returnedProducts: YukXatiReturnedProductRow[];
  totalReturnedPrice: number;
  payments: YukXatiPaymentRow[];
  totalPayments: number;
  currentDebt: number;
  currentAdvance: number;
  debtBeforeSale: number;
  exchangeRate?: number;
}

export interface GeneratedYukXatiAssets {
  file: File;
  blob: Blob;
  blobUrl: string;
  pngFile: File;
  pngBlob: Blob;
  pngBlobUrl: string;
  summaryText: string;
}

export interface DualYukXatiAssets {
  variant1: GeneratedYukXatiAssets; // 1-variant — ombordagi asosiy mahsulot nomi bilan
  variant2: GeneratedYukXatiAssets; // 2-variant — admin kiritgan ikkilamchi nom bilan
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

const issuedDocNumbers = new Set<string>();

export function generateUniqueYukXatiNumber(): string {
  for (let attempt = 0; attempt < 25; attempt++) {
    let rawNum = 0;
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
      const buf = new Uint32Array(1);
      crypto.getRandomValues(buf);
      rawNum = 100000 + (buf[0] % 900000);
    } else {
      rawNum = 100000 + Math.floor(Math.random() * 900000);
    }
    const candidate = String(rawNum);
    if (!issuedDocNumbers.has(candidate)) {
      issuedDocNumbers.add(candidate);
      return candidate;
    }
  }
  const fallback = String(100000 + (Date.now() % 900000));
  issuedDocNumbers.add(fallback);
  return fallback;
}

function getStableYukXatiNumberFromKey(seed: string): string {
  const s = seed || 'default';
  let hash = 2166136261;
  for (let i = 0; i < s.length; i++) {
    hash ^= s.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const num = 100000 + (Math.abs(hash) % 900000);
  return String(num);
}

export function extractYukXatiData(
  plans: DailyPlanItem[],
  client: Client | undefined,
  dateKey: string,
  warehouseProducts?: WarehouseProduct[]
): YukXatiData {
  const firstPlan = plans[0];
  const clientName = client?.name || firstPlan?.clientName || "Noma'lum mijoz";
  const clientId = client?.id || firstPlan?.clientId || '';
  const persistedDocNumber = plans
    .map((p) => (typeof p?.yukXatiNumber === 'string' ? p.yukXatiNumber.trim() : ''))
    .find(Boolean);
  const docNumber =
    persistedDocNumber ||
    getStableYukXatiNumberFromKey(firstPlan?.id || `${clientId}_${dateKey}`);

  const rawProducts: ProductItem[] = [];
  const rawReturnedProducts: Array<{
    productId: string;
    name: string;
    unit: string;
    quantity: number;
    unitPrice?: number;
    warehouseId?: string;
  }> = [];
  const rawPayments: Array<{ typeLabel: string; amount: number; amountUzs?: number }> = [];

  plans.forEach((plan) => {
    const history = plan.actionsHistory || [];
    const hasHistProducts = history.some(
      (a) => a.productsDelivered && a.productsDelivered.length > 0
    );
    if (hasHistProducts) {
      history.forEach((a) => {
        if (a.productsDelivered && a.productsDelivered.length > 0) {
          rawProducts.push(...a.productsDelivered);
        }
      });
    } else if (plan.productsDelivered && plan.productsDelivered.length > 0) {
      rawProducts.push(...plan.productsDelivered);
    }

    const hasHistReturns = history.some(
      (a) => a.productsReturned && a.productsReturned.length > 0
    );
    if (hasHistReturns) {
      history.forEach((a) => {
        if (a.productsReturned && a.productsReturned.length > 0) {
          rawReturnedProducts.push(...a.productsReturned);
        }
      });
    } else if (plan.productsReturned && plan.productsReturned.length > 0) {
      rawReturnedProducts.push(...plan.productsReturned);
    }

    let localRate: number | undefined;
    const captureRate = (r?: number) => {
      if (!localRate && typeof r === 'number' && r >= 1) localRate = r;
    };

    const pushFinancial = (
      fa?: {
        method?: string;
        methodLabel: string;
        amount: number;
        amountUzs?: number;
        exchangeRate?: number;
        splits?: Array<{ methodLabel: string; amount: number; amountUzs?: number; exchangeRate?: number }>;
      }
    ) => {
      if (!fa || !fa.amount || fa.amount <= 0) return;
      captureRate(fa.exchangeRate);
      if (fa.splits && fa.splits.length > 0) {
        fa.splits.forEach((sp) => {
          captureRate(sp.exchangeRate);
          if (sp.amount > 0) {
            rawPayments.push({
              typeLabel: sp.methodLabel || "To'lov",
              amount: round2(sp.amount),
              amountUzs: sp.amountUzs,
            });
          }
        });
      } else {
        rawPayments.push({
          typeLabel: fa.methodLabel || "To'lov",
          amount: round2(fa.amount),
          amountUzs: fa.amountUzs,
        });
      }
    };

    const pushDeliveryPayment = (dp?: DeliveryPaymentInfo) => {
      if (!dp || !dp.paidAmount || dp.paidAmount <= 0) return;
      captureRate(dp.exchangeRate);
      if (dp.splits && dp.splits.length > 0) {
        dp.splits.forEach((sp) => {
          captureRate(sp.exchangeRate);
          if (sp.amount > 0) {
            rawPayments.push({
              typeLabel: `Mahsulot to'lovi (${sp.methodLabel})`,
              amount: round2(sp.amount),
              amountUzs: sp.amountUzs,
            });
          }
        });
      } else {
        rawPayments.push({
          typeLabel: dp.paymentLabel
            ? `Mahsulot to'lovi (${dp.paymentLabel})`
            : "Mahsulot to'lovi",
          amount: round2(dp.paidAmount),
          amountUzs: dp.paidAmountUzs,
        });
      }
    };

    const hasHistFinancial = history.some(
      (a) => a.financialAction && a.financialAction.amount > 0
    );
    if (hasHistFinancial) {
      history.forEach((a) => pushFinancial(a.financialAction));
    } else {
      pushFinancial(plan.financialAction);
    }

    const hasHistDeliveryPay = history.some(
      (a) => a.deliveryPayment && a.deliveryPayment.paidAmount > 0
    );
    if (hasHistDeliveryPay) {
      history.forEach((a) => pushDeliveryPayment(a.deliveryPayment));
    } else {
      pushDeliveryPayment(plan.deliveryPayment);
    }
    if (localRate) {
      (rawPayments as any)._exchangeRate = (rawPayments as any)._exchangeRate || localRate;
    }
  });

  let totalBasePrice = 0;
  let totalDiscountAmount = 0;
  let totalDiscountedPrice = 0;

  const products: YukXatiProductRow[] = rawProducts.map((p, idx) => {
    const qty = Number(p.quantity) || 0;
    const unit = p.unit || 'dona';
    const baseUnitPrice = Number(p.originalUnitPrice ?? p.unitPrice ?? 0);
    const baseTotal = round2(qty * baseUnitPrice);
    const discountedTotal =
      p.totalPrice !== undefined
        ? round2(Number(p.totalPrice))
        : Math.max(
            0,
            round2(qty * Number(p.unitPrice ?? baseUnitPrice) - Number(p.discountAmount || 0))
          );
    const computedDiff = Math.max(0, round2(baseTotal - discountedTotal));
    const discountAmount = round2(Math.max(Number(p.discountAmount || 0), computedDiff));

    totalBasePrice = round2(totalBasePrice + baseTotal);
    totalDiscountAmount = round2(totalDiscountAmount + discountAmount);
    totalDiscountedPrice = round2(totalDiscountedPrice + discountedTotal);

    const standardName = resolveProductStandardDisplayName(p, warehouseProducts);
    const secondaryDisplayName = resolveProductSecondaryDisplayName(p, warehouseProducts);

    return {
      index: idx + 1,
      standardName,
      name: secondaryDisplayName,
      quantity: qty,
      unit,
      qtyDisplay: `${formatNumber(qty)} ${unit}`,
      unitPrice: baseUnitPrice,
      baseTotal,
      discountAmount,
      discountedTotal,
    };
  });

  let totalReturnedPrice = 0;
  const returnedProducts: YukXatiReturnedProductRow[] = rawReturnedProducts
    .filter((r) => (Number(r.quantity) || 0) > 0)
    .map((r, idx) => {
      const qty = Number(r.quantity) || 0;
      const unit = r.unit || 'dona';
      const unitPrice = round2(Number(r.unitPrice || 0));
      const totalPrice = round2(qty * unitPrice);
      totalReturnedPrice = round2(totalReturnedPrice + totalPrice);

      const itemLike: ProductItem = {
        id: r.productId || `ret-${idx}`,
        name: r.name || 'Mahsulot',
        unit,
        quantity: qty,
        unitPrice,
        totalPrice,
        warehouseId: r.warehouseId,
      };
      const standardName = resolveProductStandardDisplayName(itemLike, warehouseProducts);
      const secondaryDisplayName = resolveProductSecondaryDisplayName(itemLike, warehouseProducts);

      return {
        index: idx + 1,
        standardName,
        name: secondaryDisplayName,
        quantity: qty,
        unit,
        qtyDisplay: `${formatNumber(qty)} ${unit}`,
        unitPrice,
        totalPrice,
      };
    });

  let totalPayments = 0;
  const payments: YukXatiPaymentRow[] = rawPayments.map((pay, idx) => {
    totalPayments = round2(totalPayments + pay.amount);
    return {
      index: idx + 1,
      typeLabel: pay.typeLabel,
      amount: pay.amount,
      amountUzs: pay.amountUzs,
    };
  });

  let curDebt = round2(client?.currentDebt || 0);
  let curAdvance = round2(client?.currentAdvance || 0);

  const closedPlans = plans.filter((p) => Boolean(p && (p.isClosed || p.status === 'yopildi')));
  if (plans.length > 0 && closedPlans.length === plans.length) {
    const latestClosed = [...closedPlans].sort((a, b) => {
      const tA = new Date(
        (a as any).closedUpdatedAt || (a as any).closedDisplayDate || a.closedAt || a.createdAt || 0
      ).getTime();
      const tB = new Date(
        (b as any).closedUpdatedAt || (b as any).closedDisplayDate || b.closedAt || b.createdAt || 0
      ).getTime();
      return (Number.isFinite(tB) ? tB : 0) - (Number.isFinite(tA) ? tA : 0);
    })[0];
    if (latestClosed) {
      const snap = getPlanBalanceSnapshot(latestClosed, client);
      curDebt = round2(snap.debt);
      curAdvance = round2(snap.advance);
    }
  }

  const netDebtAfter = round2(curDebt - curAdvance);
  const netDebtBefore = round2(netDebtAfter - totalDiscountedPrice + totalReturnedPrice + totalPayments);
  const debtBeforeSale = netDebtBefore > 0 ? netDebtBefore : 0;

  return {
    docNumber,
    clientId,
    clientName,
    dateKey,
    dateFormatted: formatDateDMY(dateKey),
    products,
    totalBasePrice,
    totalDiscountAmount,
    totalDiscountedPrice,
    returnedProducts,
    totalReturnedPrice,
    payments,
    totalPayments,
    currentDebt: curDebt,
    currentAdvance: curAdvance,
    debtBeforeSale,
    exchangeRate: (rawPayments as any)._exchangeRate,
  };
}

function sanitizeFilename(name: string): string {
  const cleaned = name
    .trim()
    .replace(/[^\w\s-]/g, '')
    .replace(/\s+/g, '_');
  return cleaned || 'Mijoz';
}

export function getYukXatiDebtText(data: YukXatiData): string {
  return data.currentDebt > 0
    ? `Qoldiq: ${formatYukXatiMoney(data.currentDebt)}`
    : 'Qoldiq: 0$';
}

export function buildYukXatiSummaryText(
  data: YukXatiData,
  variant: YukXatiVariant = 'standard'
): string {
  const debtLabelText = getYukXatiDebtText(data);
  const hasDiscount = data.totalDiscountAmount > 0;
  const lines: string[] = [
    `YUK XATI № ${data.docNumber}`,
    `Sana: ${data.dateFormatted}   |   Mijoz: ${data.clientName}`,
    '',
    '1. Mahsulotlar',
  ];

  if (data.products.length > 0) {
    data.products.forEach((p) => {
      const displayName = variant === 'standard' ? p.standardName : p.name;
      lines.push(
        `${p.index}. ${displayName} | Dona: ${p.qtyDisplay} | Dona narxi: ${formatYukXatiMoney(
          p.unitPrice
        )} | Umumiy narx: ${formatYukXatiMoney(p.baseTotal)}`
      );
    });
    if (hasDiscount) {
      lines.push(`JAMI: ${formatYukXatiMoney(data.totalBasePrice)}`);
      lines.push(`Chegirma: -${formatYukXatiMoney(data.totalDiscountAmount)}`);
      lines.push(`YAKUNIY SUMMA: ${formatYukXatiMoney(data.totalDiscountedPrice)}`);
    } else {
      lines.push(`JAMI: ${formatYukXatiMoney(data.totalBasePrice)}`);
    }
  } else {
    lines.push('Ushbu kunda mahsulot berilmagan');
  }

  const hasReturns = data.returnedProducts.length > 0;
  if (hasReturns) {
    lines.push('', '2. Qaytgan mahsulotlar');
    data.returnedProducts.forEach((r) => {
      const displayName = variant === 'standard' ? r.standardName : r.name;
      lines.push(
        `${r.index}. ${displayName} | Soni: ${r.qtyDisplay} | Har biri narxi: ${formatYukXatiMoney(
          r.unitPrice
        )} | Umumiy narxi: ${formatYukXatiMoney(r.totalPrice)}`
      );
    });
    lines.push(`JAMI QAYTGAN: ${formatYukXatiMoney(data.totalReturnedPrice)}`);
  }

  lines.push('', `${hasReturns ? '3' : '2'}. To'lovlar`);
  if (data.payments.length > 0) {
    data.payments.forEach((pay) => {
      const payStr =
        pay.amountUzs && pay.amountUzs > 0
          ? `${formatYukXatiMoney(pay.amount)} (${formatNumber(pay.amountUzs)} so'm)`
          : formatYukXatiMoney(pay.amount);
      lines.push(`${pay.index}. ${pay.typeLabel} | To'lov summasi: ${payStr}`);
    });
    lines.push(`JAMI TO'LOV: ${formatYukXatiMoney(data.totalPayments)}`);
  } else {
    lines.push("Ushbu kunda to'lov qilinmagan — 0$");
  }

  lines.push('', debtLabelText);
  return lines.join('\n');
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const safeMax = Math.max(24, maxWidth);
  const rawParagraphs = (text || '').split('\n');
  const lines: string[] = [];

  rawParagraphs.forEach((paragraph) => {
    const words = paragraph.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push('');
      return;
    }
    let current = '';
    words.forEach((word) => {
      const candidate = current ? `${current} ${word}` : word;
      if (ctx.measureText(candidate).width <= safeMax) {
        current = candidate;
      } else {
        if (current) lines.push(current);
        if (ctx.measureText(word).width <= safeMax) {
          current = word;
        } else {
          let chunk = '';
          for (const ch of word) {
            if (ctx.measureText(chunk + ch).width > safeMax && chunk) {
              lines.push(chunk);
              chunk = ch;
            } else {
              chunk += ch;
            }
          }
          current = chunk;
        }
      }
    });
    if (current) lines.push(current);
  });

  return lines.length > 0 ? lines : [''];
}

function renderYukXatiCanvases(
  data: YukXatiData,
  variant: YukXatiVariant,
  mode: 'pdf' | 'png' = 'pdf'
): {
  pages: HTMLCanvasElement[];
  stitchedPngCanvas: HTMLCanvasElement;
} {
  const isPng = mode === 'png';
  // PDF: compact half-A4 (A5 portrait) dimensions for clean 2-up A4 landscape printing
  // PNG: narrower full-frame vertical receipt proportion rendered at 2x for crisp sharing
  const SCALE = isPng ? 2 : 1;
  const PAGE_W = isPng ? 580 : 840;
  const PAGE_H = isPng ? 2600 : 1188;
  const MARGIN_X = isPng ? 16 : 32;
  const MARGIN_Y = isPng ? 18 : 28;
  const CONTENT_W = PAGE_W - MARGIN_X * 2; // 548 (PNG) | 776 (PDF)
  const BOTTOM_LIMIT = PAGE_H - (isPng ? 22 : 30);
  const FONT_FAMILY = 'Arial, "Segoe UI", Roboto, "Helvetica Neue", sans-serif';

  // Light-blue invoice palette
  const BLUE_BORDER = '#4A9FD8';
  const BLUE_TITLE = '#1E6FA8';
  const BLUE_HEADER_BG = '#E3F2FD';
  const BLUE_SUB_BG = '#F4FAFF';
  const BLUE_SECTION_BG = '#EBF5FF';
  const BLUE_RET_ROW_BG = '#FAFDFF';
  const TEXT_DARK = '#0F2942';
  const DISCOUNT_RED = '#000000';

  // 5 columns dynamically fitted to content width (with modest breathing margin), summing exactly to CONTENT_W
  const COL_HEADERS = ['№', 'Наименование', 'Шт', 'Цена', 'Сумма'];
  const measureCtx = document.createElement('canvas').getContext('2d')!;
  const mFont = isPng ? 10.5 : 11.5;
  const colPad = isPng ? 12 : 16;
  const measureColMax = (colIdx: number, values: string[], minW: number): number => {
    measureCtx.font = `bold ${mFont}px ${FONT_FAMILY}`;
    let maxW = measureCtx.measureText(COL_HEADERS[colIdx]).width;
    measureCtx.font = `${mFont}px ${FONT_FAMILY}`;
    for (const v of values) {
      const w = measureCtx.measureText(v).width;
      if (w > maxW) maxW = w;
    }
    return Math.max(minW, Math.ceil(maxW + colPad));
  };
  const allRowsForWidth = [
    ...data.products.map((p, i) => ({
      idx: String(i + 1),
      qty: formatNumber(p.quantity),
      price: formatYukXatiMoney(p.unitPrice),
      sum: formatYukXatiMoney(p.baseTotal),
    })),
    ...data.returnedProducts.map((r) => ({
      idx: String(r.index),
      qty: formatNumber(r.quantity),
      price: formatYukXatiMoney(r.unitPrice),
      sum: formatYukXatiMoney(r.totalPrice),
    })),
  ];
  const sumTexts = [
    ...allRowsForWidth.map((r) => r.sum),
    ...data.payments.map((pay) => formatYukXatiMoney(pay.amount)),
    formatYukXatiMoney(data.totalBasePrice),
    formatYukXatiMoney(data.totalReturnedPrice),
    formatYukXatiMoney(data.totalPayments),
    formatYukXatiMoney(data.totalDiscountedPrice),
    `-${formatYukXatiMoney(data.totalDiscountAmount)}`,
    data.currentDebt > 0 ? formatYukXatiMoney(data.currentDebt) : '0$',
  ];
  const w0 = measureColMax(0, allRowsForWidth.map((r) => r.idx), isPng ? 26 : 32);
  const w2 = measureColMax(2, allRowsForWidth.map((r) => r.qty), isPng ? 32 : 40);
  const w3 = measureColMax(3, allRowsForWidth.map((r) => r.price), isPng ? 56 : 68);
  const w4 = measureColMax(4, sumTexts, isPng ? 66 : 80);
  const w1 = Math.max(isPng ? 160 : 240, CONTENT_W - (w0 + w2 + w3 + w4));
  const COL_WIDTHS = [w0, w1, w2, w3, w4];
  const MERGED_LABEL_W = COL_WIDTHS[0] + COL_WIDTHS[1];
  const MERGED_MID_W = COL_WIDTHS[2] + COL_WIDTHS[3];

  const colX = (index: number): number => {
    let x = MARGIN_X;
    for (let i = 0; i < index; i++) x += COL_WIDTHS[i];
    return x;
  };

  const pages: HTMLCanvasElement[] = [];

  const createPage = (): {
    canvas: HTMLCanvasElement;
    ctx: CanvasRenderingContext2D;
    y: number;
  } => {
    const canvas = document.createElement('canvas');
    canvas.width = PAGE_W * SCALE;
    canvas.height = PAGE_H * SCALE;
    const ctx = canvas.getContext('2d')!;
    if (SCALE !== 1) ctx.scale(SCALE, SCALE);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, PAGE_W, PAGE_H);
    pages.push(canvas);
    return { canvas, ctx, y: MARGIN_Y };
  };

  let { ctx, y } = createPage();

  const ensureSpace = (neededH: number, onNewPage?: () => void) => {
    if (y + neededH > BOTTOM_LIMIT) {
      const next = createPage();
      ctx = next.ctx;
      y = next.y;
      if (onNewPage) onNewPage();
    }
  };

  const drawTableHeader = () => {
    const headerH = isPng ? 30 : 34;
    ctx.fillStyle = BLUE_HEADER_BG;
    ctx.fillRect(MARGIN_X, y, CONTENT_W, headerH);
    ctx.strokeStyle = BLUE_BORDER;
    ctx.lineWidth = 1.6;
    ctx.strokeRect(MARGIN_X, y, CONTENT_W, headerH);

    ctx.fillStyle = TEXT_DARK;
    ctx.font = `bold ${isPng ? 10.5 : 12}px ${FONT_FAMILY}`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';

    let x = MARGIN_X;
    COL_HEADERS.forEach((label, idx) => {
      if (idx > 0) {
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x, y + headerH);
        ctx.strokeStyle = BLUE_BORDER;
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }
      ctx.fillText(label, x + COL_WIDTHS[idx] / 2, y + headerH / 2);
      x += COL_WIDTHS[idx];
    });
    y += headerH;
  };

  const drawGridRow = (
    cells: string[],
    opts?: {
      minH?: number;
      bg?: string;
      boldLast?: boolean;
      firstColColor?: string;
      aligns?: Array<'left' | 'center' | 'right'>;
    }
  ) => {
    const aligns: Array<'left' | 'center' | 'right'> = opts?.aligns ?? [
      'center',
      'left',
      'center',
      'right',
      'right',
    ];
    const bodyFont = isPng ? 10.5 : 11.5;
    const cellPadX = isPng ? 4 : 6;
    ctx.font = `${bodyFont}px ${FONT_FAMILY}`;
    const cellLines = cells.map((text, idx) =>
      text ? wrapTextLines(ctx, text, COL_WIDTHS[idx] - cellPadX * 2) : ['']
    );
    const maxLines = Math.max(1, ...cellLines.map((l) => l.length));
    const lineH = isPng ? 14 : 15;
    const rowH = Math.max(opts?.minH ?? (isPng ? 26 : 28), maxLines * lineH + (isPng ? 8 : 10));

    ensureSpace(rowH, () => {
      drawTableHeader();
    });

    ctx.fillStyle = opts?.bg ?? '#FFFFFF';
    ctx.fillRect(MARGIN_X, y, CONTENT_W, rowH);
    ctx.strokeStyle = BLUE_BORDER;
    ctx.lineWidth = 1.2;
    ctx.strokeRect(MARGIN_X, y, CONTENT_W, rowH);

    let x = MARGIN_X;
    ctx.textBaseline = 'top';
    cellLines.forEach((lines, idx) => {
      if (idx > 0) {
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x, y + rowH);
        ctx.strokeStyle = BLUE_BORDER;
        ctx.lineWidth = 1.1;
        ctx.stroke();
      }
      const isEmpty = !cells[idx];
      if (!isEmpty) {
        if (idx === 0) {
          ctx.fillStyle = opts?.firstColColor ?? BLUE_TITLE;
          ctx.font = `600 ${bodyFont}px ${FONT_FAMILY}`;
        } else if (idx === 4 && opts?.boldLast !== false) {
          ctx.fillStyle = TEXT_DARK;
          ctx.font = `bold ${bodyFont}px ${FONT_FAMILY}`;
        } else {
          ctx.fillStyle = TEXT_DARK;
          ctx.font = `${bodyFont}px ${FONT_FAMILY}`;
        }
        const align = aligns[idx];
        ctx.textAlign = align;
        const textX =
          align === 'center'
            ? x + COL_WIDTHS[idx] / 2
            : align === 'right'
            ? x + COL_WIDTHS[idx] - cellPadX
            : x + cellPadX;
        const startY = y + Math.max(4, (rowH - lines.length * lineH) / 2);
        lines.forEach((ln, lIdx) => {
          ctx.fillText(ln, textX, startY + lIdx * lineH);
        });
      }
      x += COL_WIDTHS[idx];
    });

    y += rowH;
  };

  const drawMergedSummaryRow = (
    label: string,
    amountText: string,
    opts?: {
      bg?: string;
      amountColor?: string;
      minH?: number;
      fontSize?: number;
      keepEmptyGrid?: boolean;
      middleText?: string;
    }
  ) => {
    const fontSize = isPng ? Math.max(10.5, (opts?.fontSize ?? 12) - 1) : (opts?.fontSize ?? 12);
    const lineH = fontSize + 4;
    ctx.font = `bold ${fontSize}px ${FONT_FAMILY}`;
    const labelLines = wrapTextLines(ctx, label, MERGED_LABEL_W - 14);
    ctx.font = `${isPng ? 10.5 : 11.5}px ${FONT_FAMILY}`;
    const midLines = opts?.middleText
      ? wrapTextLines(ctx, opts.middleText, MERGED_MID_W - 12)
      : [];
    ctx.font = `bold ${fontSize}px ${FONT_FAMILY}`;
    const amtLines = wrapTextLines(ctx, amountText, COL_WIDTHS[4] - (isPng ? 8 : 12));
    const maxLines = Math.max(1, labelLines.length, midLines.length, amtLines.length);
    const rowH = Math.max(opts?.minH ?? (isPng ? 28 : 30), maxLines * lineH + (isPng ? 8 : 10));

    ensureSpace(rowH, () => {
      drawTableHeader();
    });

    ctx.fillStyle = opts?.bg ?? BLUE_HEADER_BG;
    ctx.fillRect(MARGIN_X, y, CONTENT_W, rowH);
    ctx.strokeStyle = BLUE_BORDER;
    ctx.lineWidth = 1.2;
    ctx.strokeRect(MARGIN_X, y, CONTENT_W, rowH);

    // Divider after merged col1+col2
    const divAfterLabel = MARGIN_X + MERGED_LABEL_W;
    ctx.beginPath();
    ctx.moveTo(divAfterLabel, y);
    ctx.lineTo(divAfterLabel, y + rowH);
    ctx.strokeStyle = BLUE_BORDER;
    ctx.lineWidth = 1.1;
    ctx.stroke();

    if (opts?.middleText !== undefined) {
      const divBeforeSum = colX(4);
      ctx.beginPath();
      ctx.moveTo(divBeforeSum, y);
      ctx.lineTo(divBeforeSum, y + rowH);
      ctx.strokeStyle = BLUE_BORDER;
      ctx.lineWidth = 1.1;
      ctx.stroke();
    } else if (opts?.keepEmptyGrid !== false) {
      for (let c = 3; c <= 4; c++) {
        const cx = colX(c);
        ctx.beginPath();
        ctx.moveTo(cx, y);
        ctx.lineTo(cx, y + rowH);
        ctx.strokeStyle = BLUE_BORDER;
        ctx.lineWidth = 1.1;
        ctx.stroke();
      }
    }

    // Label text
    ctx.fillStyle = TEXT_DARK;
    ctx.font = `bold ${fontSize}px ${FONT_FAMILY}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    const labelStartY = y + Math.max(4, (rowH - labelLines.length * lineH) / 2);
    labelLines.forEach((ln, idx) => {
      ctx.fillText(ln, MARGIN_X + (isPng ? 6 : 8), labelStartY + idx * lineH);
    });

    // Optional middle cell text (for To'lov payment type)
    if (opts?.middleText && midLines.length > 0) {
      ctx.fillStyle = TEXT_DARK;
      ctx.font = `500 ${isPng ? 10 : 11}px ${FONT_FAMILY}`;
      ctx.textAlign = 'left';
      const midLineH = isPng ? 14 : 15;
      const midStartY = y + Math.max(4, (rowH - midLines.length * midLineH) / 2);
      midLines.forEach((ln, idx) => {
        ctx.fillText(ln, divAfterLabel + (isPng ? 6 : 8), midStartY + idx * midLineH);
      });
    }

    // Amount text in Сумма column
    ctx.fillStyle = opts?.amountColor ?? TEXT_DARK;
    ctx.font = `bold ${fontSize}px ${FONT_FAMILY}`;
    ctx.textAlign = 'right';
    const amtStartY = y + Math.max(4, (rowH - amtLines.length * lineH) / 2);
    amtLines.forEach((ln, idx) => {
      ctx.fillText(ln, MARGIN_X + CONTENT_W - (isPng ? 4 : 6), amtStartY + idx * lineH);
    });

    y += rowH;
  };

  const drawFullSpanRow = (title: string, bg: string) => {
    const rowH = 26;
    ensureSpace(rowH, () => {
      drawTableHeader();
    });
    ctx.fillStyle = bg;
    ctx.fillRect(MARGIN_X, y, CONTENT_W, rowH);
    ctx.strokeStyle = BLUE_BORDER;
    ctx.lineWidth = 1.2;
    ctx.strokeRect(MARGIN_X, y, CONTENT_W, rowH);

    ctx.fillStyle = BLUE_TITLE;
    ctx.font = `bold 11.5px ${FONT_FAMILY}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(title, PAGE_W / 2, y + rowH / 2);
    y += rowH;
  };

  // --- HEADER: Centered Накладная ---
  ctx.fillStyle = BLUE_TITLE;
  ctx.font = `bold ${isPng ? 24 : 28}px ${FONT_FAMILY}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText('Накладная', PAGE_W / 2, y);
  y += isPng ? 36 : 42;

  // --- ROW: Left "№ <random>" underlined | Right "<date>" underlined ---
  const lineY = y + (isPng ? 20 : 22);
  ctx.font = `bold ${isPng ? 13 : 15}px ${FONT_FAMILY}`;
  ctx.textBaseline = 'bottom';
  ctx.textAlign = 'left';
  ctx.fillStyle = BLUE_TITLE;
  const noPrefix = '№';
  ctx.fillText(noPrefix, MARGIN_X, lineY - 3);
  const noPrefixW = ctx.measureText(noPrefix).width;

  const docStartX = MARGIN_X + noPrefixW + 6;
  const docLineW = isPng ? 130 : 165;
  ctx.fillStyle = TEXT_DARK;
  ctx.fillText(data.docNumber, docStartX + 6, lineY - 3);
  ctx.beginPath();
  ctx.moveTo(docStartX, lineY);
  ctx.lineTo(docStartX + docLineW, lineY);
  ctx.strokeStyle = BLUE_BORDER;
  ctx.lineWidth = 1.6;
  ctx.stroke();

  const dateLineW = isPng ? 130 : 165;
  const dateStartX = MARGIN_X + CONTENT_W - dateLineW;
  ctx.textAlign = 'center';
  ctx.fillStyle = TEXT_DARK;
  ctx.fillText(data.dateFormatted, dateStartX + dateLineW / 2, lineY - 3);
  ctx.beginPath();
  ctx.moveTo(dateStartX, lineY);
  ctx.lineTo(dateStartX + dateLineW, lineY);
  ctx.strokeStyle = BLUE_BORDER;
  ctx.lineWidth = 1.6;
  ctx.stroke();

  y = lineY + (isPng ? 8 : 10);

  // --- Exchange rate under date (right-aligned) if payment used a kurs ---
  if (data.exchangeRate && data.exchangeRate >= 1) {
    ctx.font = `bold ${isPng ? 11 : 12.5}px ${FONT_FAMILY}`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'top';
    ctx.fillStyle = BLUE_TITLE;
    ctx.fillText(`$1 = ${formatNumber(data.exchangeRate)} so'm`, MARGIN_X + CONTENT_W, y);
    y += isPng ? 18 : 20;
  }

  // --- ROW: Консигнант Daewoo (ABOVE Покупатель) ---
  ctx.font = `bold ${isPng ? 12 : 14}px ${FONT_FAMILY}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  const consignorLabel = 'Консигнант';
  ctx.fillStyle = BLUE_TITLE;
  ctx.fillText(consignorLabel, MARGIN_X, y);
  const consignorLabelW = ctx.measureText(consignorLabel).width;
  ctx.fillStyle = TEXT_DARK;
  ctx.fillText('Daewoo', MARGIN_X + consignorLabelW + 8, y);
  y += isPng ? 20 : 22;

  // --- ROW: Покупатель + client name underlined (ABOVE Долг до продажи) ---
  ctx.font = `bold ${isPng ? 12.5 : 14.5}px ${FONT_FAMILY}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  const buyerLabel = 'Покупатель';
  const buyerLabelW = ctx.measureText(buyerLabel).width;
  const nameStartX = MARGIN_X + buyerLabelW + 10;
  const nameMaxW = MARGIN_X + CONTENT_W - nameStartX;

  ctx.fillStyle = BLUE_TITLE;
  ctx.fillText(buyerLabel, MARGIN_X, y);

  ctx.fillStyle = TEXT_DARK;
  const clientLines = wrapTextLines(ctx, data.clientName, nameMaxW - 10);
  clientLines.forEach((ln, idx) => {
    const ly = y + idx * 20;
    ctx.fillText(ln, nameStartX + 4, ly);
    ctx.beginPath();
    ctx.moveTo(nameStartX, ly + 19);
    ctx.lineTo(MARGIN_X + CONTENT_W, ly + 19);
    ctx.strokeStyle = BLUE_BORDER;
    ctx.lineWidth = 1.6;
    ctx.stroke();
  });
  y += clientLines.length * 20 + (isPng ? 8 : 10);

  // --- ROW: Долг до продажи directly under Покупатель ---
  ctx.font = `bold ${isPng ? 11.5 : 13}px ${FONT_FAMILY}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  const prevDebtLabel = 'Долг до продажи:';
  ctx.fillStyle = BLUE_TITLE;
  ctx.fillText(prevDebtLabel, MARGIN_X, y);
  const prevDebtLabelW = ctx.measureText(prevDebtLabel).width;
  ctx.fillStyle = TEXT_DARK;
  const prevDebtVal = data.debtBeforeSale > 0 ? formatYukXatiMoney(data.debtBeforeSale) : '0$';
  ctx.fillText(prevDebtVal, MARGIN_X + prevDebtLabelW + 6, y);
  y += isPng ? 22 : 24;

  // --- MAIN COMPACT 5-COLUMN TABLE ---
  drawTableHeader();

  // 1. Sold products
  data.products.forEach((p, idx) => {
    drawGridRow(
      [
        String(idx + 1),
        variant === 'standard' ? p.standardName : p.name,
        formatNumber(p.quantity),
        formatYukXatiMoney(p.unitPrice),
        formatYukXatiMoney(p.baseTotal),
      ],
      { minH: 27 }
    );
  });

  // 2. Mahsulot qaytarish ABOVE Итого (centered header)
  const hasReturns = data.returnedProducts.length > 0;
  if (hasReturns) {
    drawFullSpanRow('Mahsulot qaytarish', BLUE_SECTION_BG);
    data.returnedProducts.forEach((r) => {
      drawGridRow(
        [
          String(r.index),
          variant === 'standard' ? r.standardName : r.name,
          formatNumber(r.quantity),
          formatYukXatiMoney(r.unitPrice),
          formatYukXatiMoney(r.totalPrice),
        ],
        { minH: 27, bg: BLUE_RET_ROW_BG }
      );
    });
    drawMergedSummaryRow('Jami qaytgan', formatYukXatiMoney(data.totalReturnedPrice), {
      bg: BLUE_SUB_BG,
      minH: 28,
      fontSize: 11.5,
    });
  }

  // 3. To'lov ABOVE Итого (centered header)
  const hasPayments = data.payments.length > 0;
  if (hasPayments) {
    drawFullSpanRow("To'lov", BLUE_SECTION_BG);
    data.payments.forEach((pay) => {
      const midText =
        pay.amountUzs && pay.amountUzs > 0
          ? `${pay.typeLabel} (${formatNumber(pay.amountUzs)} so'm)`
          : pay.typeLabel;
      drawMergedSummaryRow("To'lov", formatYukXatiMoney(pay.amount), {
        bg: '#FFFFFF',
        middleText: midText,
        minH: 28,
        fontSize: 11.5,
      });
    });
    drawMergedSummaryRow("Jami to'lov", formatYukXatiMoney(data.totalPayments), {
      bg: BLUE_SUB_BG,
      minH: 28,
      fontSize: 11.5,
    });
  }

  // 5. Merged row: Итого
  drawMergedSummaryRow('Итого', formatYukXatiMoney(data.totalBasePrice), {
    bg: BLUE_HEADER_BG,
    minH: 30,
    fontSize: 12,
  });

  // 6. Optional discount rows (no label text, plain black numbers)
  if (data.totalDiscountAmount > 0) {
    drawMergedSummaryRow('', `-${formatYukXatiMoney(data.totalDiscountAmount)}`, {
      bg: BLUE_SUB_BG,
      amountColor: DISCOUNT_RED,
      minH: 28,
      fontSize: 11.5,
    });
    drawMergedSummaryRow(
      '',
      formatYukXatiMoney(data.totalDiscountedPrice),
      {
        bg: BLUE_HEADER_BG,
        amountColor: DISCOUNT_RED,
        minH: 30,
        fontSize: 12,
      }
    );
  }

  // 7. Final row: Текущий остаток
  const debtValueText = data.currentDebt > 0 ? formatYukXatiMoney(data.currentDebt) : '0$';
  drawMergedSummaryRow('Текущий остаток', debtValueText, {
    bg: BLUE_HEADER_BG,
    minH: 34,
    fontSize: 13,
  });

  // --- SIGNATURES ROW: Left Покупатель(подпись) | Right Продавец(подпись) ---
  const sigBlockH = isPng ? 48 : 56;
  ensureSpace(sigBlockH);
  y += isPng ? 26 : 32;

  const sigBaselineY = y + 14;
  ctx.font = `bold ${isPng ? 11.5 : 13}px ${FONT_FAMILY}`;
  ctx.textBaseline = 'bottom';
  ctx.textAlign = 'left';

  const leftLabel = 'Покупатель(подпись)';
  ctx.fillStyle = BLUE_TITLE;
  ctx.fillText(leftLabel, MARGIN_X, sigBaselineY);
  const leftLabelW = ctx.measureText(leftLabel).width;
  const leftLineStart = MARGIN_X + leftLabelW + (isPng ? 6 : 8);
  const leftLineEnd = MARGIN_X + CONTENT_W / 2 - (isPng ? 10 : 22);
  ctx.beginPath();
  ctx.moveTo(leftLineStart, sigBaselineY);
  ctx.lineTo(Math.max(leftLineStart + (isPng ? 35 : 65), leftLineEnd), sigBaselineY);
  ctx.strokeStyle = BLUE_BORDER;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  const rightLabel = 'Продавец(подпись)';
  const rightAreaStart = MARGIN_X + CONTENT_W / 2 + (isPng ? 6 : 12);
  ctx.fillStyle = BLUE_TITLE;
  ctx.fillText(rightLabel, rightAreaStart, sigBaselineY);
  const rightLabelW = ctx.measureText(rightLabel).width;
  const rightLineStart = rightAreaStart + rightLabelW + (isPng ? 6 : 8);
  const rightLineEnd = MARGIN_X + CONTENT_W;
  ctx.beginPath();
  ctx.moveTo(rightLineStart, sigBaselineY);
  ctx.lineTo(Math.max(rightLineStart + (isPng ? 35 : 65), rightLineEnd), sigBaselineY);
  ctx.strokeStyle = BLUE_BORDER;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  y = sigBaselineY + 8;

  // Tightly-cropped full-frame canvas (narrower & crisp 2x when mode === 'png')
  const lastPageHeight = Math.min(PAGE_H, Math.max(220, y + MARGIN_Y));
  const sliceHeights = pages.map((_, idx) =>
    idx < pages.length - 1 ? BOTTOM_LIMIT : lastPageHeight
  );
  const totalPngHeight = sliceHeights.reduce((acc, h) => acc + h, 0);

  const stitchedPngCanvas = document.createElement('canvas');
  stitchedPngCanvas.width = PAGE_W * SCALE;
  stitchedPngCanvas.height = Math.round(totalPngHeight * SCALE);
  const pngCtx = stitchedPngCanvas.getContext('2d')!;
  pngCtx.fillStyle = '#FFFFFF';
  pngCtx.fillRect(0, 0, stitchedPngCanvas.width, stitchedPngCanvas.height);

  let destYPx = 0;
  pages.forEach((pageCanvas, idx) => {
    const shPx = Math.round(sliceHeights[idx] * SCALE);
    pngCtx.drawImage(pageCanvas, 0, 0, PAGE_W * SCALE, shPx, 0, destYPx, PAGE_W * SCALE, shPx);
    destYPx += shPx;
  });

  return { pages, stitchedPngCanvas };
}

function composeTwoUpLandscapeCanvas(halfCanvas: HTMLCanvasElement): HTMLCanvasElement {
  const LAND_W = 1754; // A4 landscape @ 150 DPI
  const LAND_H = 1240;
  const HALF_W = LAND_W / 2; // 877
  const PAD = 18;

  const land = document.createElement('canvas');
  land.width = LAND_W;
  land.height = LAND_H;
  const ctx = land.getContext('2d')!;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, LAND_W, LAND_H);

  // Fit halfCanvas cleanly inside each half while keeping aspect ratio
  const maxW = HALF_W - PAD * 2;
  const maxH = LAND_H - PAD * 2;
  const scale = Math.min(maxW / halfCanvas.width, maxH / halfCanvas.height);
  const drawW = halfCanvas.width * scale;
  const drawH = halfCanvas.height * scale;
  const offsetX = (HALF_W - drawW) / 2;
  const offsetY = PAD;

  // Left half copy
  ctx.drawImage(halfCanvas, offsetX, offsetY, drawW, drawH);
  // Right half copy
  ctx.drawImage(halfCanvas, HALF_W + offsetX, offsetY, drawW, drawH);

  // Subtle dashed light-blue cut line in the middle
  ctx.save();
  ctx.setLineDash([8, 6]);
  ctx.strokeStyle = '#93C5FD';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(HALF_W, 12);
  ctx.lineTo(HALF_W, LAND_H - 12);
  ctx.stroke();
  ctx.restore();

  return land;
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) {
        resolve(blob);
      } else {
        reject(new Error('PNG fayl yaratishda xatolik'));
      }
    }, 'image/png');
  });
}

export async function generateYukXatiVariantAssets(
  data: YukXatiData,
  variant: YukXatiVariant
): Promise<GeneratedYukXatiAssets> {
  const { pages } = renderYukXatiCanvases(data, variant, 'pdf');
  const { stitchedPngCanvas } = renderYukXatiCanvases(data, variant, 'png');

  // A4 landscape PDF with 2 compact Накладная copies side-by-side (left half + right half)
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  pages.forEach((halfCanvas, idx) => {
    if (idx > 0) doc.addPage();
    const twoUpCanvas = composeTwoUpLandscapeCanvas(halfCanvas);
    const imgData = twoUpCanvas.toDataURL('image/png');
    doc.addImage(imgData, 'PNG', 0, 0, 297, 210, undefined, 'FAST');
  });

  const variantTag = variant === 'standard' ? '1' : '2';
  const safeBaseName = `Yuk_xati_${variantTag}_${data.docNumber}_${sanitizeFilename(
    data.clientName
  )}_${data.dateKey}`;
  const blob = doc.output('blob');
  const file = new File([blob], `${safeBaseName}.pdf`, { type: 'application/pdf' });
  const blobUrl = URL.createObjectURL(blob);

  const pngBlob = await canvasToPngBlob(stitchedPngCanvas);
  const pngFile = new File([pngBlob], `${safeBaseName}.png`, { type: 'image/png' });
  const pngBlobUrl = URL.createObjectURL(pngBlob);

  const summaryText = buildYukXatiSummaryText(data, variant);

  return {
    file,
    blob,
    blobUrl,
    pngFile,
    pngBlob,
    pngBlobUrl,
    summaryText,
  };
}

export async function generateAllYukXatiAssets(
  data: YukXatiData
): Promise<DualYukXatiAssets> {
  const [variant1, variant2] = await Promise.all([
    generateYukXatiVariantAssets(data, 'standard'),
    generateYukXatiVariantAssets(data, 'secondary'),
  ]);
  return { variant1, variant2 };
}

export async function shareYukXatiFile(
  file: File
): Promise<{ status: 'shared' | 'cancelled' | 'downloaded'; message: string }> {
  const isPng = file.type.includes('png') || file.name.toLowerCase().endsWith('.png');
  const formatLabel = isPng ? 'PNG' : 'PDF';

  // Share ONLY the file (no caption text below PNG/PDF in Telegram)
  try {
    const nav = navigator as Navigator & {
      canShare?: (data?: ShareData) => boolean;
      share?: (data?: ShareData) => Promise<void>;
    };
    if (nav.share && (!nav.canShare || nav.canShare({ files: [file] }))) {
      await nav.share({
        files: [file],
      });
      return {
        status: 'shared',
        message: `Yuk xati (${formatLabel}) muvaffaqiyatli ulashildi.`,
      };
    }
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      return { status: 'cancelled', message: '' };
    }
  }

  // Fallback: download file cleanly
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);

  return {
    status: 'downloaded',
    message: `Brauzerda to'g'ridan-to'g'ri fayl ulashish cheklanganligi sababli ${formatLabel} yuklab olindi.`,
  };
}
