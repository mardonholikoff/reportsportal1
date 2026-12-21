import { jsPDF } from 'jspdf';
import {
  Client,
  DailyPlanItem,
  DeliveryPaymentInfo,
  ProductItem,
  WarehouseProduct,
} from '../types';
import { formatDateDMY, formatMoney, formatNumber } from './format';
import {
  resolveProductStandardDisplayName,
  resolveProductSecondaryDisplayName,
} from './yukXatiCatalog';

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

export function extractYukXatiData(
  plans: DailyPlanItem[],
  client: Client | undefined,
  dateKey: string,
  warehouseProducts?: WarehouseProduct[]
): YukXatiData {
  const firstPlan = plans[0];
  const clientName = client?.name || firstPlan?.clientName || "Noma'lum mijoz";
  const clientId = client?.id || firstPlan?.clientId || '';
  const docNumber = generateUniqueYukXatiNumber();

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

    const pushFinancial = (
      fa?: {
        method?: string;
        methodLabel: string;
        amount: number;
        amountUzs?: number;
        splits?: Array<{ methodLabel: string; amount: number; amountUzs?: number }>;
      }
    ) => {
      if (!fa || !fa.amount || fa.amount <= 0) return;
      if (fa.splits && fa.splits.length > 0) {
        fa.splits.forEach((sp) => {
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
      if (dp.splits && dp.splits.length > 0) {
        dp.splits.forEach((sp) => {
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
    currentDebt: round2(client?.currentDebt || 0),
    currentAdvance: round2(client?.currentAdvance || 0),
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
    ? `Qoldiq: ${formatMoney(data.currentDebt)}`
    : 'Qoldiq: 0 USD';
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
        `${p.index}. ${displayName} | Dona: ${p.qtyDisplay} | Dona narxi: ${formatMoney(
          p.unitPrice
        )} | Umumiy narx: ${formatMoney(p.baseTotal)}`
      );
    });
    if (hasDiscount) {
      lines.push(`JAMI: ${formatMoney(data.totalBasePrice)}`);
      lines.push(`Chegirma: -${formatMoney(data.totalDiscountAmount)}`);
      lines.push(`YAKUNIY SUMMA: ${formatMoney(data.totalDiscountedPrice)}`);
    } else {
      lines.push(`JAMI: ${formatMoney(data.totalBasePrice)}`);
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
        `${r.index}. ${displayName} | Soni: ${r.qtyDisplay} | Har biri narxi: ${formatMoney(
          r.unitPrice
        )} | Umumiy narxi: ${formatMoney(r.totalPrice)}`
      );
    });
    lines.push(`JAMI QAYTGAN: ${formatMoney(data.totalReturnedPrice)}`);
  }

  lines.push('', `${hasReturns ? '3' : '2'}. To'lovlar`);
  if (data.payments.length > 0) {
    data.payments.forEach((pay) => {
      const payStr =
        pay.amountUzs && pay.amountUzs > 0
          ? `${formatMoney(pay.amount)} (${formatNumber(pay.amountUzs)} so'm)`
          : formatMoney(pay.amount);
      lines.push(`${pay.index}. ${pay.typeLabel} | To'lov summasi: ${payStr}`);
    });
    lines.push(`JAMI TO'LOV: ${formatMoney(data.totalPayments)}`);
  } else {
    lines.push("Ushbu kunda to'lov qilinmagan — 0 USD");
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
  variant: YukXatiVariant
): {
  pages: HTMLCanvasElement[];
  stitchedPngCanvas: HTMLCanvasElement;
} {
  const PAGE_W = 1240;
  const PAGE_H = 1754; // A4 @ 150 DPI
  const MARGIN = 64;
  const CONTENT_W = PAGE_W - MARGIN * 2; // 1112
  const BOTTOM_LIMIT = PAGE_H - 72;
  const FONT_FAMILY = 'Arial, "Segoe UI", Roboto, "Helvetica Neue", sans-serif';

  const pages: HTMLCanvasElement[] = [];

  const createPage = (): {
    canvas: HTMLCanvasElement;
    ctx: CanvasRenderingContext2D;
    y: number;
  } => {
    const canvas = document.createElement('canvas');
    canvas.width = PAGE_W;
    canvas.height = PAGE_H;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, PAGE_W, PAGE_H);
    pages.push(canvas);
    return { canvas, ctx, y: MARGIN };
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

  // --- TOP HEADER: YUK XATI № <random> + Sana + Mijoz nomi ---
  ctx.fillStyle = '#0F172A';
  ctx.font = `bold 32px ${FONT_FAMILY}`;
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  ctx.fillText(`YUK XATI № ${data.docNumber}`, MARGIN, y);

  ctx.font = `bold 20px ${FONT_FAMILY}`;
  ctx.fillStyle = '#334155';
  const topMetaText = `Sana: ${data.dateFormatted}   |   Mijoz: ${data.clientName}`;
  const metaLines = wrapTextLines(ctx, topMetaText, CONTENT_W - 24);
  y += 46;

  // Header info box
  const metaBoxH = metaLines.length * 28 + 20;
  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(MARGIN, y, CONTENT_W, metaBoxH);
  ctx.strokeStyle = '#000000';
  ctx.lineWidth = 2;
  ctx.strokeRect(MARGIN, y, CONTENT_W, metaBoxH);

  ctx.fillStyle = '#000000';
  ctx.font = `bold 20px ${FONT_FAMILY}`;
  metaLines.forEach((line, i) => {
    ctx.fillText(line, MARGIN + 14, y + 12 + i * 28);
  });
  y += metaBoxH + 26;

  // Helper to draw a bordered table
  const drawTable = (
    sectionTitle: string,
    cols: Array<{ header: string; width: number; align: 'left' | 'center' | 'right' }>,
    rows: string[][],
    footerRows?: string[][]
  ) => {
    const drawTitleAndHeader = () => {
      ctx.fillStyle = '#000000';
      ctx.font = `bold 19px ${FONT_FAMILY}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(sectionTitle, MARGIN, y);
      y += 28;

      const headerH = 44;
      ctx.fillStyle = '#1E293B';
      ctx.fillRect(MARGIN, y, CONTENT_W, headerH);
      ctx.strokeStyle = '#000000';
      ctx.lineWidth = 2;
      ctx.strokeRect(MARGIN, y, CONTENT_W, headerH);

      let x = MARGIN;
      ctx.fillStyle = '#FFFFFF';
      ctx.font = `bold 16px ${FONT_FAMILY}`;
      ctx.textBaseline = 'middle';
      cols.forEach((col, cIdx) => {
        if (cIdx > 0) {
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x, y + headerH);
          ctx.strokeStyle = '#000000';
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
        ctx.textAlign = col.align;
        const textX =
          col.align === 'center'
            ? x + col.width / 2
            : col.align === 'right'
            ? x + col.width - 10
            : x + 10;
        ctx.fillText(col.header, textX, y + headerH / 2);
        x += col.width;
      });
      y += headerH;
    };

    ensureSpace(88);
    drawTitleAndHeader();

    rows.forEach((rowCells, rIdx) => {
      ctx.font = `15px ${FONT_FAMILY}`;
      const cellLines = rowCells.map((val, cIdx) =>
        wrapTextLines(ctx, val, cols[cIdx].width - 20)
      );
      const maxLines = Math.max(...cellLines.map((l) => l.length));
      const rowH = Math.max(38, maxLines * 21 + 16);

      ensureSpace(rowH, () => {
        drawTitleAndHeader();
      });

      ctx.fillStyle = rIdx % 2 === 1 ? '#F8FAFC' : '#FFFFFF';
      ctx.fillRect(MARGIN, y, CONTENT_W, rowH);
      ctx.strokeStyle = '#000000';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(MARGIN, y, CONTENT_W, rowH);

      let x = MARGIN;
      ctx.fillStyle = '#000000';
      ctx.textBaseline = 'top';
      cellLines.forEach((lines, cIdx) => {
        const col = cols[cIdx];
        if (cIdx > 0) {
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x, y + rowH);
          ctx.strokeStyle = '#000000';
          ctx.lineWidth = 1.2;
          ctx.stroke();
        }
        ctx.font =
          cIdx === 0 || cIdx === cols.length - 1
            ? `bold 15px ${FONT_FAMILY}`
            : `15px ${FONT_FAMILY}`;
        ctx.textAlign = col.align;
        const textX =
          col.align === 'center'
            ? x + col.width / 2
            : col.align === 'right'
            ? x + col.width - 10
            : x + 10;
        const startY = y + Math.max(8, (rowH - lines.length * 21) / 2);
        lines.forEach((ln, lIdx) => {
          ctx.fillText(ln, textX, startY + lIdx * 21);
        });
        x += col.width;
      });

      y += rowH;
    });

    if (footerRows && footerRows.length > 0) {
      footerRows.forEach((footerRow, fIdx) => {
        const footH = 42;
        ensureSpace(footH, () => {
          drawTitleAndHeader();
        });
        ctx.fillStyle = fIdx === 0 ? '#E2E8F0' : '#F1F5F9';
        ctx.fillRect(MARGIN, y, CONTENT_W, footH);
        ctx.strokeStyle = '#000000';
        ctx.lineWidth = 2;
        ctx.strokeRect(MARGIN, y, CONTENT_W, footH);

        let x = MARGIN;
        ctx.fillStyle = '#000000';
        ctx.font = `bold 16px ${FONT_FAMILY}`;
        ctx.textBaseline = 'middle';
        footerRow.forEach((val, cIdx) => {
          const col = cols[cIdx];
          if (cIdx > 0) {
            ctx.beginPath();
            ctx.moveTo(x, y);
            ctx.lineTo(x, y + footH);
            ctx.strokeStyle = '#000000';
            ctx.lineWidth = 1.5;
            ctx.stroke();
          }
          if (val) {
            ctx.textAlign = col.align;
            const textX =
              col.align === 'center'
                ? x + col.width / 2
                : col.align === 'right'
                ? x + col.width - 10
                : x + 10;
            ctx.fillText(val, textX, y + footH / 2);
          }
          x += col.width;
        });
        y += footH;
      });
    }

    y += 28;
  };

  // --- TABLE 1: PRODUCTS (Always 5 columns: NO "Chegirma" column) ---
  const prodCols: Array<{ header: string; width: number; align: 'left' | 'center' | 'right' }> = [
    { header: '№', width: 58, align: 'center' },
    { header: 'Mahsulot nomi', width: 589, align: 'left' },
    { header: 'Dona', width: 135, align: 'center' },
    { header: 'Dona narxi', width: 155, align: 'right' },
    { header: 'Umumiy narx', width: 175, align: 'right' },
  ];

  const prodRows =
    data.products.length > 0
      ? data.products.map((p) => [
          String(p.index),
          variant === 'standard' ? p.standardName : p.name,
          p.qtyDisplay,
          formatMoney(p.unitPrice),
          formatMoney(p.baseTotal),
        ])
      : [['—', 'Ushbu kunda mahsulot berilmagan', '—', '—', '—']];

  const hasDiscount = data.totalDiscountAmount > 0;
  const prodFooterRows =
    data.products.length > 0
      ? hasDiscount
        ? [
            ['', 'JAMI:', '', '', formatMoney(data.totalBasePrice)],
            ['', 'Chegirma:', '', '', `-${formatMoney(data.totalDiscountAmount)}`],
            ['', 'YAKUNIY SUMMA:', '', '', formatMoney(data.totalDiscountedPrice)],
          ]
        : [['', 'JAMI:', '', '', formatMoney(data.totalBasePrice)]]
      : undefined;

  drawTable('1. Mahsulotlar', prodCols, prodRows, prodFooterRows);

  // --- TABLE 2 (OPTIONAL): RETURNED PRODUCTS ---
  const hasReturns = data.returnedProducts.length > 0;
  if (hasReturns) {
    const retCols: Array<{ header: string; width: number; align: 'left' | 'center' | 'right' }> = [
      { header: '№', width: 58, align: 'center' },
      { header: 'Mahsulot nomi', width: 589, align: 'left' },
      { header: 'Soni', width: 135, align: 'center' },
      { header: 'Har biri narxi', width: 155, align: 'right' },
      { header: 'Umumiy narxi', width: 175, align: 'right' },
    ];
    const retRows = data.returnedProducts.map((r) => [
      String(r.index),
      variant === 'standard' ? r.standardName : r.name,
      r.qtyDisplay,
      formatMoney(r.unitPrice),
      formatMoney(r.totalPrice),
    ]);
    const retFooterRows = [['', 'JAMI QAYTGAN:', '', '', formatMoney(data.totalReturnedPrice)]];
    drawTable('2. Qaytgan mahsulotlar', retCols, retRows, retFooterRows);
  }

  // --- TABLE 2/3: PAYMENTS ---
  const payCols: Array<{ header: string; width: number; align: 'left' | 'center' | 'right' }> = [
    { header: '№', width: 70, align: 'center' },
    { header: "To'lov turi", width: 692, align: 'left' },
    { header: "To'lov summasi", width: 350, align: 'right' },
  ];

  const payRows =
    data.payments.length > 0
      ? data.payments.map((pay) => [
          String(pay.index),
          pay.typeLabel,
          pay.amountUzs && pay.amountUzs > 0
            ? `${formatMoney(pay.amount)} (${formatNumber(pay.amountUzs)} so'm)`
            : formatMoney(pay.amount),
        ])
      : [['—', "Ushbu kunda to'lov qilinmagan", '0 USD']];

  const payFooterRows =
    data.payments.length > 0
      ? [['', "JAMI TO'LOV:", formatMoney(data.totalPayments)]]
      : undefined;

  drawTable(`${hasReturns ? '3' : '2'}. To'lovlar`, payCols, payRows, payFooterRows);

  // --- BOTTOM: QOLDIQ ---
  const debtLabelText = getYukXatiDebtText(data);
  const debtBoxH = 56;
  ensureSpace(debtBoxH + 10);
  ctx.fillStyle = data.currentDebt > 0 ? '#FFF1F2' : '#ECFDF5';
  ctx.fillRect(MARGIN, y, CONTENT_W, debtBoxH);
  ctx.strokeStyle = '#000000';
  ctx.lineWidth = 2.5;
  ctx.strokeRect(MARGIN, y, CONTENT_W, debtBoxH);

  ctx.fillStyle = '#000000';
  ctx.font = `bold 22px ${FONT_FAMILY}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(debtLabelText, MARGIN + 18, y + debtBoxH / 2);
  y += debtBoxH;

  // Build tightly-cropped stitched single PNG canvas for crisp Telegram / PNG sharing
  const lastPageHeight = Math.min(PAGE_H, Math.max(260, y + MARGIN));
  const sliceHeights = pages.map((_, idx) =>
    idx < pages.length - 1 ? BOTTOM_LIMIT : lastPageHeight
  );
  const totalPngHeight = sliceHeights.reduce((acc, h) => acc + h, 0);

  const stitchedPngCanvas = document.createElement('canvas');
  stitchedPngCanvas.width = PAGE_W;
  stitchedPngCanvas.height = totalPngHeight;
  const pngCtx = stitchedPngCanvas.getContext('2d')!;
  pngCtx.fillStyle = '#FFFFFF';
  pngCtx.fillRect(0, 0, PAGE_W, totalPngHeight);

  let destY = 0;
  pages.forEach((pageCanvas, idx) => {
    const sh = sliceHeights[idx];
    pngCtx.drawImage(pageCanvas, 0, 0, PAGE_W, sh, 0, destY, PAGE_W, sh);
    destY += sh;
  });

  return { pages, stitchedPngCanvas };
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
  const { pages, stitchedPngCanvas } = renderYukXatiCanvases(data, variant);

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  pages.forEach((canvas, idx) => {
    if (idx > 0) doc.addPage();
    const imgData = canvas.toDataURL('image/png');
    doc.addImage(imgData, 'PNG', 0, 0, 210, 297, undefined, 'FAST');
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
