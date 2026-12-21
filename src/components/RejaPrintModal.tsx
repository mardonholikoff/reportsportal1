import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { Client, DailyPlanItem, WarehouseProduct } from '../types';
import {
  formatDateDMY,
  formatMoney,
  getAgentDisplayName,
  getClientLogNetDelta,
} from '../utils/format';
import { storageService } from '../services/storage';
import { requestExportVariant } from '../utils/exportVariantPrompt';
import {
  ProductNameVariant,
  resolveProductItemDisplayName,
  resolveRawProductNameByVariant,
} from '../utils/productNameVariant';
import {
  buildClientLastOperationsMap,
  ClientLastOperationsInfo,
  EMPTY_CLIENT_LAST_OPERATIONS,
} from '../utils/clientActivityDates';
import {
  computePlanTotals,
  exportPlansDetailedToExcel,
} from '../utils/exportPlansDetailedExcel';
import {
  Printer,
  X,
  Download,
  CheckCircle2,
  Image as ImageIcon,
  Share2,
  FileSpreadsheet,
  Filter,
  ChevronDown,
} from 'lucide-react';

interface RejaPrintModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  plans: DailyPlanItem[];
  clients: Client[];
  allSystemPlans: DailyPlanItem[];
  warehouseProducts?: WarehouseProduct[];
}

type ExportScopeType = 'current' | 'all' | 'open' | 'closed' | 'done';

const REJA_UZS_FMT = new Intl.NumberFormat('en-US');

const formatPlannedActionLabel = (action?: string) => {
  if (!action || !action.trim()) return '—';
  const norm = action.toLowerCase().trim();
  const hasTel = norm.includes('telefon') || norm.includes('ikkisi');
  const hasVisit = norm.includes('joyiga') || norm.includes('ikkisi');
  if (hasTel && hasVisit) return 'Telefon + Joyiga borish';
  if (hasTel) return 'Telefon qilish';
  if (hasVisit) return 'Joyiga borish';
  return action;
};

const isPlanClosedWithoutAction = (item: DailyPlanItem): boolean => {
  if (item.closedWithoutAction !== undefined) return item.closedWithoutAction;
  const hasAnyAction =
    Boolean(item.actionDone) || Boolean(item.actionsHistory && item.actionsHistory.length > 0);
  return !hasAnyAction;
};

const getPlanStatusLabel = (item: DailyPlanItem): string => {
  const isClosed = Boolean(item.isClosed || item.status === 'yopildi');
  if (isClosed) {
    return isPlanClosedWithoutAction(item) ? 'Bajarilmasdan yopilgan' : 'Bajarib yopilgan';
  }
  if (item.status === 'bajarildi' || item.actionDone) return 'Bajarildi (Ochiq)';
  return 'Rejada (Ochiq)';
};

function sanitizePdfText(input: string | undefined | null): string {
  if (!input) return '';
  return String(input)
    .replace(/[\u2018\u2019\u02BB\u02BC\u0060\u00B4]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2116/g, '#')
    .replace(/[^\n\x20-\x7E\xA0-\xFF]/g, ' ');
}

function buildExecutedActionSummary(
  item: DailyPlanItem,
  nameVariant: ProductNameVariant = 'primary',
  warehouseProducts?: WarehouseProduct[]
): string {
  const lines: string[] = [];
  if (item.actionDone) {
    lines.push(`Bajarilgan: ${formatPlannedActionLabel(item.actionDone)}`);
  }

  let historyList =
    item.actionsHistory && item.actionsHistory.length > 0
      ? [...item.actionsHistory]
      : item.actionDone ||
        (item.productsDelivered && item.productsDelivered.length > 0) ||
        (item.financialAction && item.financialAction.amount > 0) ||
        (item.productsReturned && item.productsReturned.length > 0)
      ? [
          {
            timestamp: item.completedAt || item.createdAt,
            author: item.lastExecutedBy || item.agentUsername,
            actionDone: item.actionDone || 'joyiga borildi',
            financialAction: item.financialAction,
            productsDelivered: item.productsDelivered,
            deliveryPayment: item.deliveryPayment,
            productsReturned: item.productsReturned,
            reportNote: item.reportNote,
          },
        ]
      : [];

  // Fallback: if closed/legacy plan has root financialAction or productsDelivered not duplicated inside actionsHistory
  if (item.actionsHistory && item.actionsHistory.length > 0) {
    const hasHistoryFin = item.actionsHistory.some(
      (act) => act.financialAction && act.financialAction.amount > 0
    );
    const hasHistoryProd = item.actionsHistory.some(
      (act) => act.productsDelivered && act.productsDelivered.length > 0
    );
    const hasHistoryRet = item.actionsHistory.some(
      (act) => act.productsReturned && act.productsReturned.length > 0
    );
    const needRootFin = Boolean(!hasHistoryFin && item.financialAction && item.financialAction.amount > 0);
    const needRootProd = Boolean(!hasHistoryProd && item.productsDelivered && item.productsDelivered.length > 0);
    const needRootRet = Boolean(!hasHistoryRet && item.productsReturned && item.productsReturned.length > 0);

    if (needRootFin || needRootProd || needRootRet) {
      historyList.push({
        timestamp: item.completedAt || item.createdAt,
        author: item.lastExecutedBy || item.agentUsername,
        actionDone: item.actionDone || 'joyiga borildi',
        financialAction: needRootFin ? item.financialAction : undefined,
        productsDelivered: needRootProd ? item.productsDelivered : undefined,
        deliveryPayment: needRootProd ? item.deliveryPayment : undefined,
        productsReturned: needRootRet ? item.productsReturned : undefined,
      });
    }
  }

  historyList.forEach((act, idx) => {
    const prefix = historyList.length > 1 ? `[#${idx + 1}] ` : '';
    if (act.financialAction && act.financialAction.amount > 0) {
      const fa = act.financialAction;
      const isNaqdMethod = (fa.methodLabel || fa.method || '').toLowerCase().includes('naqd');
      const statusLabel = isNaqdMethod ? 'Naqd' : `Naqd (${fa.methodLabel || "To'lov"})`;

      const paymentRows =
        fa.splits && fa.splits.length > 0
          ? fa.splits.filter((s) => (s.amount || 0) > 0)
          : [
              {
                method: fa.method || 'naqd',
                methodLabel: fa.methodLabel || "To'lov",
                amount: fa.amount,
                amountUzs: fa.amountUzs,
                exchangeRate: fa.exchangeRate,
              },
            ];

      lines.push(`${prefix}To'lovlar:`);
      paymentRows.forEach((sp, sIdx) => {
        let rowLine = `${sIdx + 1}. ${sp.methodLabel || "To'lov"} — ${formatMoney(sp.amount)}`;
        if (sp.amountUzs && sp.exchangeRate) {
          rowLine += ` (${REJA_UZS_FMT.format(sp.amountUzs)} so'm @ ${REJA_UZS_FMT.format(sp.exchangeRate)})`;
        }
        lines.push(rowLine);
      });
      lines.push(`Umumiy to'lov: ${formatMoney(fa.amount)} | Holat: ${statusLabel}`);
    }

    if (act.productsDelivered && act.productsDelivered.length > 0) {
      const dp = act.deliveryPayment || (historyList.length === 1 ? item.deliveryPayment : undefined);
      const productsTotal =
        Math.round(
          act.productsDelivered.reduce(
            (sum, p) => sum + (p.totalPrice || p.quantity * p.unitPrice),
            0
          ) * 100
        ) / 100;
      const effectiveTotal = dp?.totalAmount && dp.totalAmount > 0 ? dp.totalAmount : productsTotal;
      const paidAmt = Math.round((dp?.paidAmount || 0) * 100) / 100;
      const debtAmt = Math.round((dp?.debtAmount || 0) * 100) / 100;
      const payType = dp?.paymentType || 'qarzga';

      const isPureCredit = !dp || payType === 'qarzga' || (paidAmt <= 0 && debtAmt > 0);
      const isPartialCredit = !isPureCredit && debtAmt > 0 && paidAmt > 0;

      const frontModeTag = isPureCredit
        ? 'Qarzga'
        : isPartialCredit
        ? payType === 'naqd'
          ? 'Naqdga / Qarzga'
          : `${dp?.paymentLabel || 'Naqdga'} / Qarzga`
        : payType === 'naqd'
        ? 'Naqdga'
        : `Naqdga (${dp?.paymentLabel || payType})`;

      lines.push(`${prefix}${frontModeTag} berilgan mahsulotlar:`);
      act.productsDelivered.forEach((p, pIdx) => {
        const lineSum = p.totalPrice || p.quantity * p.unitPrice;
        const pName = resolveProductItemDisplayName(p, nameVariant, warehouseProducts, false);
        lines.push(`${pIdx + 1}. ${pName} — ${p.quantity} ${p.unit} (${formatMoney(lineSum)})`);
      });

      if (paidAmt > 0) {
        const delivSplits =
          dp?.splits && dp.splits.length > 0
            ? dp.splits.filter((s) => (s.amount || 0) > 0)
            : [
                {
                  methodLabel:
                    dp?.paymentLabel || (payType === 'naqd' ? 'Naqd pul' : payType),
                  amount: paidAmt,
                  amountUzs: dp?.paidAmountUzs,
                  exchangeRate: dp?.exchangeRate,
                },
              ];
        lines.push(`To'lovlar:`);
        delivSplits.forEach((sp, sIdx) => {
          let spLine = `${sIdx + 1}. ${sp.methodLabel || "To'lov"} — ${formatMoney(sp.amount)}`;
          if (sp.amountUzs && sp.exchangeRate) {
            spLine += ` (${REJA_UZS_FMT.format(sp.amountUzs)} so'm @ ${REJA_UZS_FMT.format(sp.exchangeRate)})`;
          }
          lines.push(spLine);
        });
      }

      let statusText = 'Qarz';
      if (isPureCredit) {
        statusText = 'Qarz';
      } else if (isPartialCredit) {
        statusText = `Qarz / Naqd (To'lov: ${formatMoney(paidAmt)}, Qarz: ${formatMoney(debtAmt)})`;
      } else {
        const paidDisplay = paidAmt > 0 ? paidAmt : effectiveTotal;
        const methodPart =
          payType === 'naqd'
            ? 'Naqd'
            : `${dp?.paymentLabel || payType} (Naqd)`;
        statusText =
          paidDisplay > 0
            ? `${methodPart} — To'lov: ${formatMoney(paidDisplay)}`
            : methodPart;
      }

      lines.push(`Umumiy summa: ${formatMoney(effectiveTotal)} | Holat: ${statusText}`);
    }

    if (act.productsReturned && act.productsReturned.length > 0) {
      const rList = act.productsReturned
        .map((r, rIdx) => {
          const rName = resolveRawProductNameByVariant(
            r.name,
            nameVariant,
            warehouseProducts,
            (r as any).warehouseId || r.productId
          );
          return `${rIdx + 1}. ${rName} — ${r.quantity} ${r.unit}`;
        })
        .join(', ');
      lines.push(`${prefix}Qaytarildi: ${rList}`);
    }
  });

  if (lines.length === 0) {
    return "Hali amal bajarilmagan";
  }
  return lines.join('\n');
}

function getPlanBalanceAtDisplay(
  item: DailyPlanItem,
  client: Client | undefined,
  lastOps: ClientLastOperationsInfo
): { isClosed: boolean; debt: number; advance: number } {
  const isClosed = Boolean(item.isClosed || item.status === 'yopildi');
  if (!isClosed) {
    return {
      isClosed: false,
      debt: lastOps.currentDebt,
      advance: lastOps.currentAdvance,
    };
  }

  if (item.closedClientDebt !== undefined || item.closedClientAdvance !== undefined) {
    return {
      isClosed: true,
      debt: Math.round(Math.max(0, Number(item.closedClientDebt) || 0) * 100) / 100,
      advance: Math.round(Math.max(0, Number(item.closedClientAdvance) || 0) * 100) / 100,
    };
  }

  if (!client) {
    return {
      isClosed: true,
      debt: lastOps.currentDebt,
      advance: lastOps.currentAdvance,
    };
  }

  const closeRaw =
    (item as any).closedDisplayDate ||
    item.closedAt ||
    (item.planDate ? `${item.planDate}T23:59:59.999` : item.createdAt);
  const closeDateKey =
    (item as any).lastClosedDateKey ||
    (item.closedAt ? String(item.closedAt).slice(0, 10) : '') ||
    (item.planDate ? String(item.planDate).slice(0, 10) : '');
  const closeMs = closeRaw ? new Date(closeRaw).getTime() : NaN;

  if (!Number.isFinite(closeMs) || !Array.isArray(client.logs) || client.logs.length === 0) {
    return {
      isClosed: true,
      debt: lastOps.currentDebt,
      advance: lastOps.currentAdvance,
    };
  }

  let laterDelta = 0;
  for (const log of client.logs) {
    if (!log) continue;
    if ((log as any).planId && (log as any).planId === item.id) continue;
    const logMs = log.timestamp ? new Date(log.timestamp).getTime() : NaN;
    if (!Number.isFinite(logMs)) continue;
    const logDateKey = String(log.timestamp).slice(0, 10);
    const isStrictlyLaterDay = Boolean(closeDateKey && logDateKey && logDateKey > closeDateKey);
    const isLaterOnDiffPlan =
      Boolean((log as any).planId && (log as any).planId !== item.id) && logMs > closeMs;
    if (isStrictlyLaterDay || isLaterOnDiffPlan || (!closeDateKey && logMs > closeMs)) {
      laterDelta += getClientLogNetDelta(log);
    }
  }

  const currentNet = Math.round(((client.currentDebt || 0) - (client.currentAdvance || 0)) * 100) / 100;
  const netAtClose = Math.round((currentNet - laterDelta) * 100) / 100;
  return {
    isClosed: true,
    debt: netAtClose > 0 ? netAtClose : 0,
    advance: netAtClose < 0 ? Math.round(Math.abs(netAtClose) * 100) / 100 : 0,
  };
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const paragraphs = (text || '').split('\n');
  const lines: string[] = [];

  for (const para of paragraphs) {
    const words = para.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push('');
      continue;
    }
    let currentLine = words[0];
    for (let i = 1; i < words.length; i++) {
      const word = words[i];
      const testLine = `${currentLine} ${word}`;
      if (ctx.measureText(testLine).width <= maxWidth) {
        currentLine = testLine;
      } else {
        lines.push(currentLine);
        currentLine = word;
      }
    }
    lines.push(currentLine);
  }
  return lines;
}

export const RejaPrintModal: React.FC<RejaPrintModalProps> = ({
  isOpen,
  onClose,
  title,
  subtitle,
  plans,
  clients,
  allSystemPlans,
  warehouseProducts,
}) => {
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);
  const [isGeneratingImage, setIsGeneratingImage] = useState(false);
  const [isGeneratingExcel, setIsGeneratingExcel] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [scope, setScope] = useState<ExportScopeType>('current');
  const [isScopeOpen, setIsScopeOpen] = useState(false);
  const [activeVariant, setActiveVariant] = useState<ProductNameVariant>('primary');

  const resolvedWarehouseProducts = useMemo(() => {
    if (Array.isArray(warehouseProducts) && warehouseProducts.length > 0) {
      return warehouseProducts;
    }
    return isOpen ? storageService.getWarehouseProducts() : [];
  }, [warehouseProducts, isOpen]);

  useEffect(() => {
    if (!isOpen) {
      document.body.classList.remove('reja-print-active');
      setStatusMessage(null);
      return;
    }

    document.body.classList.add('reja-print-active');
    setScope('current');
    setIsScopeOpen(false);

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
      document.body.classList.remove('reja-print-active');
      document.documentElement.style.overflow = prevHtmlOverflow;
      document.body.style.overflow = prevBodyOverflow;
      document.body.style.position = prevBodyPosition;
      document.body.style.top = prevBodyTop;
      document.body.style.width = prevBodyWidth;
      window.scrollTo(0, scrollY);
    };
  }, [isOpen]);

  const effectivePlans = useMemo(() => {
    const basePool = allSystemPlans && allSystemPlans.length > 0 ? allSystemPlans : plans;
    if (scope === 'current') return plans;
    if (scope === 'all') return basePool;
    if (scope === 'open') {
      return basePool.filter((p) => !p.isClosed && p.status !== 'yopildi');
    }
    if (scope === 'closed') {
      return basePool.filter((p) => Boolean(p.isClosed || p.status === 'yopildi'));
    }
    if (scope === 'done') {
      return basePool.filter((p) => Boolean(p.status === 'bajarildi' || p.actionDone));
    }
    return plans;
  }, [scope, plans, allSystemPlans]);

  const clientsById = useMemo(() => {
    const map = new Map<string, Client>();
    for (let i = 0; i < clients.length; i++) {
      const c = clients[i];
      if (c && c.id) map.set(c.id, c);
    }
    return map;
  }, [clients]);

  const lastOpsByClientId = useMemo(() => {
    if (!isOpen) return new Map<string, ClientLastOperationsInfo>();
    return buildClientLastOperationsMap(clients, allSystemPlans);
  }, [isOpen, clients, allSystemPlans]);

  if (!isOpen) return null;

  const totalPlannedAmount = effectivePlans.reduce((acc, p) => acc + (p.plannedAmount || 0), 0);
  const totalExecutedPayments = effectivePlans.reduce(
    (acc, p) => acc + computePlanTotals(p).totalPaymentAmount,
    0
  );
  const totalExecutedProducts = effectivePlans.reduce(
    (acc, p) => acc + computePlanTotals(p).totalProductsValue,
    0
  );
  const printedAtStr = formatDateDMY(new Date().toISOString());

  const closedPlansCount = effectivePlans.filter((p) =>
    Boolean(p.isClosed || p.status === 'yopildi')
  ).length;
  const balanceColumnTitle =
    effectivePlans.length > 0 && closedPlansCount === effectivePlans.length
      ? 'Yopilgan holatdagi qarzdorlik / Haqdorlik'
      : closedPlansCount > 0
      ? 'Qarzdorlik / Haqdorlik (Yopilgan va Joriy)'
      : 'Joriy qarz / Haqdorlik';

  const showTempMessage = (msg: string) => {
    setStatusMessage(msg);
    setTimeout(() => setStatusMessage(null), 4000);
  };

  const buildRowsData = (nameVariant: ProductNameVariant = activeVariant) => {
    return effectivePlans.map((item, index) => {
      const plannedLabel = formatPlannedActionLabel(item.plannedAction || item.actionDone);
      const clientObj = clientsById.get(item.clientId);
      const lastOps = lastOpsByClientId.get(item.clientId) || EMPTY_CLIENT_LAST_OPERATIONS;
      const balSnap = getPlanBalanceAtDisplay(item, clientObj, lastOps);

      const agentName = getAgentDisplayName(item.agentUsername);
      const executor =
        item.lastExecutedBy ||
        (item.actionsHistory && item.actionsHistory.length > 0
          ? item.actionsHistory[0].author
          : undefined);
      const agentCell = executor
        ? `Tuzdi: ${agentName}\nBajardi: ${getAgentDisplayName(executor)}\nSana: ${formatDateDMY(item.planDate || item.createdAt)}`
        : `Tuzdi: ${agentName}\nSana: ${formatDateDMY(item.planDate || item.createdAt)}`;
      const clientCell = item.clientName || '-';
      const phoneCell = item.clientPhone || '-';
      const addressCell =
        [item.clientRegion, item.clientDistrict].filter(Boolean).join(', ') ||
        item.clientAddress ||
        '-';
      const fullAddress = item.clientLandmark
        ? `${addressCell} (${item.clientLandmark})`
        : addressCell;

      const debtLines: string[] = [];
      if (balSnap.isClosed) {
        if (balSnap.debt > 0) {
          debtLines.push(`Yopilgandagi qarzdorlik: ${formatMoney(balSnap.debt)}`);
        }
        if (balSnap.advance > 0) {
          debtLines.push(`Yopilgandagi haqdorlik: ${formatMoney(balSnap.advance)}`);
        }
      } else {
        if (balSnap.debt > 0) {
          debtLines.push(`Qarzdorlik: ${formatMoney(balSnap.debt)}`);
        }
        if (balSnap.advance > 0) {
          debtLines.push(`Haqdorlik: ${formatMoney(balSnap.advance)}`);
        }
      }
      const debtAdvanceCell =
        debtLines.length > 0
          ? debtLines.join('\n')
          : balSnap.isClosed
          ? 'Yopilganda: 0 USD'
          : '0 USD';

      const payDetail =
        lastOps.lastPaymentDateFormatted && lastOps.lastPaymentAmount && lastOps.lastPaymentAmount > 0
          ? `${lastOps.lastPaymentDateFormatted} — ${formatMoney(lastOps.lastPaymentAmount)} (${lastOps.lastPaymentMethod || "To'lov"})`
          : "To'lov yo'q";
      const finLine = `Oxirgi pul bergan: ${payDetail}`;
      const prodPrefix =
        lastOps.lastProductType === 'qaytarilgan'
          ? 'Mahsulot qaytarilgan'
          : 'Mahsulot berilgan';
      const prodLine = `${prodPrefix}: ${lastOps.lastProductFormatted || "Amaliyot yo'q"}`;
      const opsCell = `${finLine}\n${prodLine}`;

      const actionAndAmount = [
        `Reja: ${plannedLabel || '-'}`,
        item.plannedAmount && item.plannedAmount > 0
          ? `Undirish: ${formatMoney(item.plannedAmount)}`
          : '',
        buildExecutedActionSummary(item, nameVariant, resolvedWarehouseProducts),
      ]
        .filter(Boolean)
        .join('\n');

      const statusStr = getPlanStatusLabel(item);
      const noteParts: string[] = [];
      if (item.closeReason) noteParts.push(`Sabab: ${item.closeReason}`);
      if (item.reportNote && item.reportNote !== item.closeReason)
        noteParts.push(`Hisobot: ${item.reportNote}`);
      if (item.planNote) noteParts.push(`Izoh: ${item.planNote}`);
      const statusCell = noteParts.length > 0 ? `${statusStr}\n${noteParts.join('\n')}` : statusStr;

      return [
        String(index + 1),
        agentCell,
        clientCell,
        phoneCell,
        fullAddress,
        debtAdvanceCell,
        opsCell,
        actionAndAmount,
        statusCell,
      ];
    });
  };

  const handleDownloadExcel = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const variant = await requestExportVariant({ actionLabel: 'Reja va amallar (Excel)' });
    if (!variant) return;
    setActiveVariant(variant);
    setIsGeneratingExcel(true);
    try {
      await exportPlansDetailedToExcel(
        effectivePlans,
        clients,
        allSystemPlans,
        title,
        subtitle,
        'Reja_va_Amallar_Batafsil',
        variant,
        resolvedWarehouseProducts
      );
      showTempMessage('Batafsil Excel (.xlsx) fayl yuklab olindi!');
    } catch (err) {
      console.error('Excel export error:', err);
    } finally {
      setIsGeneratingExcel(false);
    }
  };

  // Generates a super-crisp 3x Retina PNG Canvas of the entire plan table
  const generateHighResImageCanvas = (
    nameVariant: ProductNameVariant = activeVariant
  ): HTMLCanvasElement => {
    const scale = 3;
    const logicalWidth = 1520;
    const padX = 24;
    const padY = 24;
    const innerWidth = logicalWidth - padX * 2;

    const colRatios = [0.035, 0.11, 0.12, 0.09, 0.125, 0.105, 0.155, 0.16, 0.1];
    const colWidths = colRatios.map((r) => Math.floor(innerWidth * r));
    const usedWidth = colWidths.slice(0, -1).reduce((a, b) => a + b, 0);
    colWidths[colWidths.length - 1] = innerWidth - usedWidth;

    const headers = [
      '№',
      "Qaysi agent orqali qo'shilgan",
      'Mijoz F.I.Sh',
      'Telefon',
      'Manzil',
      balanceColumnTitle,
      'Oxirgi marta pul bergan va mahsulot amaliyoti',
      "Rejadagi va Bajarilgan amallar (To'lov / Mahsulot)",
      'Holati / Sabab / Izoh',
    ];

    const rawRows = buildRowsData(nameVariant);

    const measureCanvas = document.createElement('canvas');
    const mCtx = measureCanvas.getContext('2d')!;
    const fontFamily = 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';

    const cellPadX = 8;
    const cellPadY = 8;
    const lineHeight = 16;

    mCtx.font = `800 12px ${fontFamily}`;
    const wrappedHeaders = headers.map((h, cIdx) =>
      wrapCanvasText(mCtx, h, colWidths[cIdx] - cellPadX * 2)
    );
    const maxHeaderLines = Math.max(...wrappedHeaders.map((lines) => lines.length), 1);
    const headerRowHeight = maxHeaderLines * lineHeight + cellPadY * 2;

    mCtx.font = `600 11.5px ${fontFamily}`;
    const wrappedBodyRows = rawRows.map((row) =>
      row.map((cellText, cIdx) =>
        wrapCanvasText(mCtx, cellText, colWidths[cIdx] - cellPadX * 2)
      )
    );
    const rowHeights = wrappedBodyRows.map((rowLines) => {
      const maxLines = Math.max(...rowLines.map((l) => l.length), 1);
      return maxLines * lineHeight + cellPadY * 2;
    });

    const topHeaderBoxHeight = 68;
    const gapBetweenHeaderAndTable = 14;
    const totalTableHeight =
      headerRowHeight + rowHeights.reduce((acc, h) => acc + h, 0);
    const logicalHeight =
      padY * 2 + topHeaderBoxHeight + gapBetweenHeaderAndTable + totalTableHeight + 16;

    const canvas = document.createElement('canvas');
    canvas.width = logicalWidth * scale;
    canvas.height = logicalHeight * scale;
    const ctx = canvas.getContext('2d')!;
    ctx.scale(scale, scale);

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, logicalWidth, logicalHeight);

    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 2.5;
    ctx.strokeRect(10, 10, logicalWidth - 20, logicalHeight - 20);

    const headerBottomY = padY + topHeaderBoxHeight;
    ctx.beginPath();
    ctx.moveTo(padX, headerBottomY);
    ctx.lineTo(logicalWidth - padX, headerBottomY);
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = '#000000';
    ctx.font = `800 20px ${fontFamily}`;
    ctx.textBaseline = 'top';
    ctx.fillText(title.toUpperCase(), padX, padY + 6);

    ctx.font = `600 13px ${fontFamily}`;
    const subText = `Chop etilgan sana: ${printedAtStr} | Jami mijozlar: ${effectivePlans.length} ta${
      subtitle ? ` | ${subtitle}` : ''
    }`;
    ctx.fillText(subText, padX, padY + 36);

    const totalStr = `Reja: ${formatMoney(totalPlannedAmount)} | To'lov: ${formatMoney(totalExecutedPayments)} | Mahsulot: ${formatMoney(totalExecutedProducts)}`;
    ctx.font = `800 12.5px monospace`;
    const totalBoxW = ctx.measureText(totalStr).width + 24;
    const totalBoxH = 34;
    const totalBoxX = logicalWidth - padX - totalBoxW;
    const totalBoxY = padY + 10;
    ctx.lineWidth = 1.8;
    ctx.strokeRect(totalBoxX, totalBoxY, totalBoxW, totalBoxH);
    ctx.fillText(totalStr, totalBoxX + 12, totalBoxY + 9);

    let curY = headerBottomY + gapBetweenHeaderAndTable;
    ctx.fillStyle = '#f3f4f6';
    ctx.fillRect(padX, curY, innerWidth, headerRowHeight);

    let curX = padX;
    for (let cIdx = 0; cIdx < headers.length; cIdx++) {
      const colW = colWidths[cIdx];
      ctx.strokeStyle = '#000000';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(curX, curY, colW, headerRowHeight);

      ctx.fillStyle = '#000000';
      ctx.font = `800 12px ${fontFamily}`;
      const lines = wrappedHeaders[cIdx];
      lines.forEach((line, lIdx) => {
        if (cIdx === 0) {
          const tw = ctx.measureText(line).width;
          ctx.fillText(line, curX + (colW - tw) / 2, curY + cellPadY + lIdx * lineHeight);
        } else {
          ctx.fillText(line, curX + cellPadX, curY + cellPadY + lIdx * lineHeight);
        }
      });
      curX += colW;
    }

    curY += headerRowHeight;

    for (let rIdx = 0; rIdx < wrappedBodyRows.length; rIdx++) {
      const rowH = rowHeights[rIdx];
      const rowLines = wrappedBodyRows[rIdx];

      ctx.fillStyle = rIdx % 2 === 1 ? '#fafafa' : '#ffffff';
      ctx.fillRect(padX, curY, innerWidth, rowH);

      let cellX = padX;
      for (let cIdx = 0; cIdx < rowLines.length; cIdx++) {
        const colW = colWidths[cIdx];
        ctx.strokeStyle = '#000000';
        ctx.lineWidth = 1;
        ctx.strokeRect(cellX, curY, colW, rowH);

        ctx.fillStyle = '#000000';
        const isBoldCol = cIdx === 0 || cIdx === 2 || cIdx === 5 || cIdx === 8;
        ctx.font = `${isBoldCol ? '700' : '600'} 11.5px ${fontFamily}`;

        const lines = rowLines[cIdx];
        lines.forEach((line, lIdx) => {
          if (cIdx === 0) {
            const tw = ctx.measureText(line).width;
            ctx.fillText(line, cellX + (colW - tw) / 2, curY + cellPadY + lIdx * lineHeight);
          } else {
            ctx.fillText(line, cellX + cellPadX, curY + cellPadY + lIdx * lineHeight);
          }
        });

        cellX += colW;
      }

      curY += rowH;
    }

    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 2;
    ctx.strokeRect(
      padX,
      headerBottomY + gapBetweenHeaderAndTable,
      innerWidth,
      totalTableHeight
    );

    return canvas;
  };

  const handleDownloadImage = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const variant = await requestExportVariant({ actionLabel: 'Reja va amallar (PNG rasm)' });
    if (!variant) return;
    setActiveVariant(variant);
    setIsGeneratingImage(true);
    try {
      const canvas = generateHighResImageCanvas(variant);
      canvas.toBlob(
        (blob) => {
          setIsGeneratingImage(false);
          if (!blob) return;
          const fileDate = new Date().toISOString().slice(0, 10);
          const url = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.href = url;
          link.download = `Rejadagi_mijozlar_${fileDate}.png`;
          document.body.appendChild(link);
          link.click();
          document.body.removeChild(link);
          URL.revokeObjectURL(url);
          showTempMessage('Tiniq PNG rasm yuklab olindi!');
        },
        'image/png',
        1.0
      );
    } catch (err) {
      console.error('Image generation error:', err);
      setIsGeneratingImage(false);
    }
  };

  const canvasToBlobAsync = (canvas: HTMLCanvasElement): Promise<Blob | null> =>
    new Promise((resolve) => {
      canvas.toBlob((blob) => resolve(blob), 'image/png', 1.0);
    });

  const handleShareImage = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsGeneratingImage(true);
    try {
      const [blobPrimary, blobSecondary] = await Promise.all([
        canvasToBlobAsync(generateHighResImageCanvas('primary')),
        canvasToBlobAsync(generateHighResImageCanvas('secondary')),
      ]);
      setIsGeneratingImage(false);

      const fileDate = new Date().toISOString().slice(0, 10);
      const fileName = `Rejadagi_mijozlar_${fileDate}.png`;

      let shareOutcome: Promise<'shared' | 'aborted' | 'fallback'> | null = null;
      let chosenBlob: Blob | null = null;

      const picked = await requestExportVariant({
        actionLabel: 'Reja va amallar (Rasm ulashish)',
        onSelectImmediate: (variant) => {
          setActiveVariant(variant);
          chosenBlob = variant === 'primary' ? blobPrimary : blobSecondary;
          if (!chosenBlob) return;
          const file = new File([chosenBlob], fileName, { type: 'image/png' });
          if (
            typeof navigator !== 'undefined' &&
            navigator.share &&
            (!navigator.canShare || navigator.canShare({ files: [file] }))
          ) {
            shareOutcome = navigator
              .share({
                title: `${title} (${fileDate})`,
                text: `${title} — Jami: ${effectivePlans.length} ta mijoz`,
                files: [file],
              })
              .then(() => 'shared' as const)
              .catch((shareErr: any) =>
                shareErr && shareErr.name === 'AbortError'
                  ? ('aborted' as const)
                  : ('fallback' as const)
              );
          }
        },
      });
      if (!picked || !chosenBlob) return;

      if (shareOutcome) {
        const res = await shareOutcome;
        if (res === 'shared') {
          showTempMessage('Rasm ulashildi!');
          return;
        }
        if (res === 'aborted') {
          return;
        }
      }

      let copiedToClipboard = false;
      if (
        typeof navigator !== 'undefined' &&
        navigator.clipboard &&
        typeof ClipboardItem !== 'undefined'
      ) {
        try {
          await navigator.clipboard.write([
            new ClipboardItem({ 'image/png': chosenBlob }),
          ]);
          copiedToClipboard = true;
        } catch {
          // ignore
        }
      }

      const url = URL.createObjectURL(chosenBlob);
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);

      showTempMessage(
        copiedToClipboard
          ? 'Rasm nusxalandi (Ctrl+V orqali Telegramga yuborishingiz mumkin) va yuklab olindi!'
          : 'Tiniq PNG rasm yuklab olindi!'
      );
    } catch (err) {
      console.error('Image share error:', err);
      setIsGeneratingImage(false);
    }
  };

  const handleDownloadAndPrintPdf = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const variant = await requestExportVariant({ actionLabel: 'Reja va amallar (PDF / Print)' });
    if (!variant) return;
    setActiveVariant(variant);
    setIsGeneratingPdf(true);

    try {
      const doc = new jsPDF({
        orientation: 'landscape',
        unit: 'mm',
        format: 'a4',
      });

      const pageWidth = doc.internal.pageSize.getWidth(); // 297mm
      const marginX = 8;

      doc.setDrawColor(0, 0, 0);
      doc.setLineWidth(0.5);
      doc.rect(marginX, 8, pageWidth - marginX * 2, 18);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(12);
      doc.setTextColor(0, 0, 0);
      doc.text(sanitizePdfText(title), marginX + 4, 15);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      const subHeader = `Sana: ${sanitizePdfText(printedAtStr)} | Jami: ${effectivePlans.length} ta${
        subtitle ? ` | ${sanitizePdfText(subtitle)}` : ''
      }`;
      doc.text(subHeader, marginX + 4, 22);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9);
      const totalStr = `Reja: ${sanitizePdfText(formatMoney(totalPlannedAmount))} | To'lov: ${sanitizePdfText(formatMoney(totalExecutedPayments))} | Mahsulot: ${sanitizePdfText(formatMoney(totalExecutedProducts))}`;
      doc.text(totalStr, pageWidth - marginX - 4, 18, { align: 'right' });

      const tableRows = buildRowsData(variant).map((row) =>
        row.map((cell) => sanitizePdfText(cell))
      );

      autoTable(doc, {
        startY: 29,
        margin: { left: marginX, right: marginX, bottom: 10 },
        tableWidth: pageWidth - marginX * 2,
        head: [
          [
            '#',
            "Qaysi agent orqali qo'shilgan",
            'Mijoz F.I.Sh',
            'Telefon',
            'Manzil',
            balanceColumnTitle,
            "Oxirgi marta pul bergan va mahsulot amaliyoti",
            "Rejadagi va Bajarilgan amallar (To'lov / Mahsulot)",
            'Holati / Sabab / Izoh',
          ],
        ],
        body: tableRows,
        theme: 'grid',
        styles: {
          font: 'helvetica',
          fontSize: 7.5,
          cellPadding: 2,
          textColor: [0, 0, 0],
          lineColor: [0, 0, 0],
          lineWidth: 0.3,
          valign: 'top',
          overflow: 'linebreak',
        },
        headStyles: {
          fillColor: [235, 235, 235],
          textColor: [0, 0, 0],
          fontStyle: 'bold',
          fontSize: 7.5,
          lineColor: [0, 0, 0],
          lineWidth: 0.4,
        },
        columnStyles: {
          0: { cellWidth: 8, halign: 'center', fontStyle: 'bold' },
          1: { cellWidth: 28 },
          2: { cellWidth: 32, fontStyle: 'bold' },
          3: { cellWidth: 24 },
          4: { cellWidth: 34 },
          5: { cellWidth: 29, fontStyle: 'bold' },
          6: { cellWidth: 44 },
          7: { cellWidth: 52 },
          8: { cellWidth: 30 },
        },
        didDrawPage: (data) => {
          const pageCount = doc.getNumberOfPages();
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(8);
          doc.setTextColor(60, 60, 60);
          doc.text(
            `Sahifa ${data.pageNumber} / ${pageCount}`,
            pageWidth - marginX,
            doc.internal.pageSize.getHeight() - 4,
            { align: 'right' }
          );
        },
      });

      const fileDate = new Date().toISOString().slice(0, 10);
      doc.save(`Reja_va_Amallar_Batafsil_${fileDate}.pdf`);

      showTempMessage('Batafsil PDF yuklab olindi!');
    } catch (err) {
      console.error('PDF generation error:', err);
      document.body.classList.add('reja-print-active');
      window.print();
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  const renderSheetContent = (isScreenPreview = false) => (
    <div
      className={`bg-white text-black border-2 border-black p-3 sm:p-4 box-border font-sans ${
        isScreenPreview ? 'min-w-[820px] sm:min-w-0 w-full' : 'w-full'
      }`}
    >
      {/* Header */}
      <div className="border-b-2 border-black pb-2.5 mb-3 flex flex-wrap justify-between items-start gap-4">
        <div>
          <h1 className="text-lg font-extrabold uppercase m-0 text-black tracking-wide">
            {title}
          </h1>
          <p className="text-xs font-semibold mt-1 mb-0 text-black">
            Chop etilgan sana: {printedAtStr} | Jami qatorlar: {effectivePlans.length} ta
            {subtitle ? ` | ${subtitle}` : ''}
          </p>
        </div>

        <div className="border-2 border-black px-3 py-1.5 text-xs font-extrabold font-mono text-right text-black whitespace-nowrap">
          Reja: {formatMoney(totalPlannedAmount)} | To&apos;lov: {formatMoney(totalExecutedPayments)} | Mahsulot: {formatMoney(totalExecutedProducts)}
        </div>
      </div>

      {/* Full-width Black-Bordered Table */}
      <table className="w-full border-collapse table-fixed border-2 border-black text-[10.5px] text-black">
        <thead>
          <tr className="bg-neutral-100">
            <th className="border border-black px-1 py-1.5 text-center font-extrabold w-[3.5%]">
              №
            </th>
            <th className="border border-black px-1.5 py-1.5 text-left font-extrabold w-[10.5%]">
              Qaysi agent orqali qo&apos;shilgan
            </th>
            <th className="border border-black px-1.5 py-1.5 text-left font-extrabold w-[11.5%]">
              Mijoz F.I.Sh
            </th>
            <th className="border border-black px-1.5 py-1.5 text-left font-extrabold w-[9%]">
              Telefon
            </th>
            <th className="border border-black px-1.5 py-1.5 text-left font-extrabold w-[12%]">
              Manzil
            </th>
            <th className="border border-black px-1.5 py-1.5 text-left font-extrabold w-[10.5%]">
              {balanceColumnTitle}
            </th>
            <th className="border border-black px-1.5 py-1.5 text-left font-extrabold w-[16%]">
              Oxirgi marta pul bergan va mahsulot amaliyoti
            </th>
            <th className="border border-black px-1.5 py-1.5 text-left font-extrabold w-[17%]">
              Rejadagi va Bajarilgan amallar (To&apos;lov / Mahsulot)
            </th>
            <th className="border border-black px-1.5 py-1.5 text-left font-extrabold w-[10%]">
              Holati / Sabab / Izoh
            </th>
          </tr>
        </thead>
        <tbody>
          {effectivePlans.map((item, index) => {
            const plannedLabel = formatPlannedActionLabel(
              item.plannedAction || item.actionDone
            );
            const clientObj = clientsById.get(item.clientId);
            const lastOps = lastOpsByClientId.get(item.clientId) || EMPTY_CLIENT_LAST_OPERATIONS;
            const balSnap = getPlanBalanceAtDisplay(item, clientObj, lastOps);
            const payDetail =
              lastOps.lastPaymentDateFormatted && lastOps.lastPaymentAmount && lastOps.lastPaymentAmount > 0
                ? `${lastOps.lastPaymentDateFormatted} — ${formatMoney(lastOps.lastPaymentAmount)} (${lastOps.lastPaymentMethod || "To'lov"})`
                : "To'lov yo'q";
            const executor =
              item.lastExecutedBy ||
              (item.actionsHistory && item.actionsHistory.length > 0
                ? item.actionsHistory[0].author
                : undefined);
            const executedSummary = buildExecutedActionSummary(
              item,
              activeVariant,
              resolvedWarehouseProducts
            );

            return (
              <tr key={item.id} className="break-inside-avoid">
                <td className="border border-black px-1 py-1.5 text-center font-mono font-bold align-top">
                  {index + 1}
                </td>
                <td className="border border-black px-1.5 py-1.5 align-top break-words">
                  <div className="font-extrabold">
                    Tuzdi: {getAgentDisplayName(item.agentUsername)}
                  </div>
                  {executor && (
                    <div className="font-bold text-[9.5px] mt-0.5">
                      Bajardi: {getAgentDisplayName(executor)}
                    </div>
                  )}
                  <div className="text-[9px] mt-0.5 font-mono">
                    {formatDateDMY(item.planDate || item.createdAt)}
                  </div>
                </td>
                <td className="border border-black px-1.5 py-1.5 font-bold align-top break-words">
                  {item.clientName}
                </td>
                <td className="border border-black px-1.5 py-1.5 font-mono align-top break-words">
                  {item.clientPhone}
                </td>
                <td className="border border-black px-1.5 py-1.5 align-top break-words">
                  {[item.clientRegion, item.clientDistrict].filter(Boolean).join(', ') ||
                    item.clientAddress ||
                    '-'}
                  {item.clientLandmark ? ` (${item.clientLandmark})` : ''}
                </td>
                <td className="border border-black px-1.5 py-1.5 align-top font-mono text-[10px] break-words">
                  {balSnap.debt > 0 && (
                    <div className="font-extrabold">
                      {balSnap.isClosed ? 'Yopilgandagi qarzdorlik: ' : 'Qarzdorlik: '}
                      {formatMoney(balSnap.debt)}
                    </div>
                  )}
                  {balSnap.advance > 0 && (
                    <div className={`font-extrabold ${balSnap.debt > 0 ? 'mt-0.5' : ''}`}>
                      {balSnap.isClosed ? 'Yopilgandagi haqdorlik: ' : 'Haqdorlik: '}
                      {formatMoney(balSnap.advance)}
                    </div>
                  )}
                  {balSnap.debt <= 0 && balSnap.advance <= 0 && (
                    <span>{balSnap.isClosed ? 'Yopilganda: 0 USD' : '0 USD'}</span>
                  )}
                </td>
                <td className="border border-black px-1.5 py-1.5 align-top text-[10px] break-words">
                  <div>
                    <strong>Oxirgi pul bergan: </strong>
                    <span className="font-mono font-bold">{payDetail}</span>
                  </div>
                  <div className="mt-1">
                    <strong>
                      {lastOps.lastProductType === 'qaytarilgan'
                        ? 'Mahsulot qaytarilgan: '
                        : 'Mahsulot berilgan: '}
                    </strong>
                    <span className="font-mono">
                      {lastOps.lastProductFormatted || "Amaliyot yo'q"}
                    </span>
                  </div>
                </td>
                <td className="border border-black px-1.5 py-1.5 align-top break-words">
                  <div className="font-bold">Reja: {plannedLabel || '-'}</div>
                  {item.plannedAmount && item.plannedAmount > 0 ? (
                    <div className="font-mono font-bold text-[9.5px] mt-0.5">
                      Undirish: {formatMoney(item.plannedAmount)}
                    </div>
                  ) : null}
                  <div className="mt-1 pt-1 border-t border-neutral-300 text-[9.5px] whitespace-pre-line">
                    {executedSummary}
                  </div>
                </td>
                <td className="border border-black px-1.5 py-1.5 align-top break-words">
                  <div className="font-bold">{getPlanStatusLabel(item)}</div>
                  {(item.closeReason || item.reportNote || item.planNote) && (
                    <div className="text-[9.5px] mt-0.5 whitespace-pre-line">
                      {item.closeReason
                        ? `Sabab: ${item.closeReason}`
                        : item.reportNote
                        ? `Hisobot: ${item.reportNote}`
                        : `Izoh: ${item.planNote}`}
                    </div>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );

  const scopeOptions: ReadonlyArray<{ id: ExportScopeType; label: string }> = [
    { id: 'current', label: `Ko'rsatilayotgan ro'yxat (${plans.length})` },
    {
      id: 'all',
      label: `Barchasi: Yopilgan va Yopilmagan (${
        allSystemPlans && allSystemPlans.length > 0 ? allSystemPlans.length : plans.length
      })`,
    },
    {
      id: 'open',
      label: `Faqat yopilmaganlar (${
        (allSystemPlans && allSystemPlans.length > 0 ? allSystemPlans : plans).filter(
          (p) => !p.isClosed && p.status !== 'yopildi'
        ).length
      })`,
    },
    {
      id: 'closed',
      label: `Faqat yopilganlar (${
        (allSystemPlans && allSystemPlans.length > 0 ? allSystemPlans : plans).filter((p) =>
          Boolean(p.isClosed || p.status === 'yopildi')
        ).length
      })`,
    },
    {
      id: 'done',
      label: `Amal bajarilganlar (${
        (allSystemPlans && allSystemPlans.length > 0 ? allSystemPlans : plans).filter((p) =>
          Boolean(p.status === 'bajarildi' || p.actionDone)
        ).length
      })`,
    },
  ];
  const activeScopeOption = scopeOptions.find((o) => o.id === scope) || scopeOptions[0];

  const screenModalNode = (
    <div className="no-print fixed inset-0 z-[70] flex items-stretch sm:items-center justify-center p-0 sm:p-4 bg-black/70 backdrop-blur-xs overflow-hidden">
      <div className="relative w-full h-[100dvh] sm:h-auto sm:max-h-[92dvh] sm:max-w-6xl bg-white rounded-none sm:rounded-2xl shadow-2xl border-0 sm:border sm:border-neutral-300 overflow-hidden flex flex-col">
        {/* Top Controls */}
        <div className="px-3.5 sm:px-5 py-2.5 sm:py-3.5 bg-neutral-900 text-white flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-2 sm:gap-3 shrink-0">
          <div className="flex items-start justify-between gap-2 min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <Printer className="w-4 h-4 sm:w-5 sm:h-5 text-rose-400 shrink-0" />
              <div className="min-w-0">
                <h3 className="text-xs sm:text-base font-bold leading-tight truncate">
                  {title}
                </h3>
                <p className="text-[10.5px] sm:text-[11px] text-neutral-300 truncate">
                  {effectivePlans.length} ta qator — Excel, PDF yoki PNG
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="sm:hidden p-1.5 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-neutral-200 hover:text-white cursor-pointer shrink-0"
              aria-label="Yopish"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
          <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
            {statusMessage && (
              <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-600/20 border border-emerald-400/40 text-emerald-300 text-[11px] font-bold">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span>{statusMessage}</span>
              </span>
            )}
            <button
              type="button"
              disabled={isGeneratingExcel}
              onClick={handleDownloadExcel}
              className="px-2.5 sm:px-3.5 py-1.5 sm:py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 disabled:opacity-60 text-white text-[11px] sm:text-sm font-bold flex items-center gap-1.5 cursor-pointer shadow-xs"
              title="To'liq va batafsil Excel (.xlsx) formatda yuklab olish"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              <span>{isGeneratingExcel ? 'Yuklanmoqda...' : 'Excel (.xlsx)'}</span>
            </button>
            <button
              type="button"
              disabled={isGeneratingPdf}
              onClick={handleDownloadAndPrintPdf}
              className="px-2.5 sm:px-3.5 py-1.5 sm:py-2 rounded-xl bg-rose-600 hover:bg-rose-700 active:bg-rose-800 disabled:opacity-60 text-white text-[11px] sm:text-sm font-bold flex items-center gap-1.5 cursor-pointer shadow-xs"
            >
              <Download className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              <span>{isGeneratingPdf ? 'Tayyorlanmoqda...' : 'PDF / Print'}</span>
            </button>
            <button
              type="button"
              disabled={isGeneratingImage}
              onClick={handleDownloadImage}
              className="px-2.5 sm:px-3.5 py-1.5 sm:py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 active:bg-indigo-800 disabled:opacity-60 text-white text-[11px] sm:text-sm font-bold flex items-center gap-1.5 cursor-pointer shadow-xs"
              title="Jadvalni yuqori aniqlikdagi tiniq PNG rasm formatida yuklab olish"
            >
              <ImageIcon className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              <span>{isGeneratingImage ? 'Tayyorlanmoqda...' : 'PNG'}</span>
            </button>
            <button
              type="button"
              disabled={isGeneratingImage}
              onClick={handleShareImage}
              className="px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-xl bg-neutral-700 hover:bg-neutral-600 disabled:opacity-60 text-white text-[11px] sm:text-sm font-bold flex items-center gap-1.5 cursor-pointer shadow-xs"
              title="Rasmni Telegram, WhatsApp yoki boshqa ilovalarga ulashish (Share)"
            >
              <Share2 className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              <span>Share</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="hidden sm:flex p-2 rounded-xl bg-neutral-800 hover:bg-neutral-700 text-neutral-300 hover:text-white cursor-pointer"
              aria-label="Yopish"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Collapsible Scope Filter Bar (opens on click) */}
        <div className="px-3.5 sm:px-5 py-2 bg-neutral-50 border-b border-neutral-200 shrink-0">
          <button
            type="button"
            onClick={() => setIsScopeOpen((prev) => !prev)}
            className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white border border-neutral-300 hover:border-neutral-400 text-left text-xs font-bold text-neutral-800 transition cursor-pointer"
            aria-expanded={isScopeOpen}
          >
            <span className="flex items-center gap-1.5 min-w-0">
              <Filter className="w-3.5 h-3.5 text-neutral-500 shrink-0" />
              <span className="shrink-0 text-neutral-600">Yuklab olish qamrovi:</span>
              <span className="truncate text-neutral-900">{activeScopeOption.label}</span>
            </span>
            <ChevronDown
              className={`w-4 h-4 text-neutral-500 shrink-0 transition-transform ${
                isScopeOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          {isScopeOpen && (
            <div className="mt-2 flex flex-col sm:flex-row sm:flex-wrap gap-1.5 animate-in fade-in duration-150">
              {scopeOptions.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setScope(tab.id);
                    setIsScopeOpen(false);
                  }}
                  className={`px-3 py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer text-left sm:text-center ${
                    scope === tab.id
                      ? 'bg-neutral-900 text-white shadow-xs'
                      : 'bg-white border border-neutral-300 text-neutral-700 hover:bg-neutral-100'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Screen Preview Body (scrolls smoothly inside modal without dragging background) */}
        <div className="p-2.5 sm:p-6 flex-1 min-h-0 overflow-y-auto overflow-x-auto overscroll-contain bg-neutral-100">
          {renderSheetContent(true)}
        </div>

        {/* Bottom Controls */}
        <div className="hidden sm:flex px-5 py-3 bg-white border-t border-neutral-200 flex-wrap items-center justify-between gap-3 shrink-0">
          <span className="text-xs text-neutral-600">
            * Yopilgan va yopilmagan har qanday amallarni to&apos;liq va batafsil holatda <strong>Excel (.xlsx)</strong>, <strong>PDF</strong> yoki <strong>PNG rasm</strong> formatida yuklab olishingiz mumkin.
          </span>
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              disabled={isGeneratingExcel}
              onClick={handleDownloadExcel}
              className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Excel (.xlsx) yuklash</span>
            </button>
            <button
              type="button"
              disabled={isGeneratingPdf}
              onClick={handleDownloadAndPrintPdf}
              className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{isGeneratingPdf ? 'Tayyorlanmoqda...' : 'PDF / Print saqlash'}</span>
            </button>
            <button
              type="button"
              disabled={isGeneratingImage}
              onClick={handleDownloadImage}
              className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <ImageIcon className="w-3.5 h-3.5" />
              <span>Rasm (PNG) yuklash</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-neutral-300 text-neutral-700 hover:bg-neutral-100 text-xs font-bold cursor-pointer"
            >
              Yopish
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <>
      {/* 1. Screen Modal UI portaled directly to document.body */}
      {typeof document !== 'undefined' ? createPortal(screenModalNode, document.body) : screenModalNode}

      {/* 2. Top-level Print Portal directly inside document.body (for Ctrl+P / browser print) */}
      {typeof document !== 'undefined' &&
        createPortal(
          <div id="reja-print-portal-root" aria-hidden="true">
            {renderSheetContent(false)}
          </div>,
          document.body
        )}
    </>
  );
};
