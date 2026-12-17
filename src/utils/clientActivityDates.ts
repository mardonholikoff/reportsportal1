import { Client, DailyPlanItem } from '../types';
import { formatDateDMY, formatMoney } from './format';

export interface ClientLastOperationsInfo {
  lastFinancialTimestamp: string | null;
  lastFinancialFormatted: string | null;
  lastFinancialLabel: string | null;
  lastPaymentTimestamp: string | null;
  lastPaymentDateFormatted: string | null;
  lastPaymentAmount: number | null;
  lastPaymentMethod: string | null;
  lastPaymentFormatted: string | null;
  lastProductTimestamp: string | null;
  lastProductFormatted: string | null;
  lastProductType: 'berilgan' | 'qaytarilgan' | null;
  lastProductLabel: string | null;
  currentDebt: number;
  currentAdvance: number;
}

export const EMPTY_CLIENT_LAST_OPERATIONS: ClientLastOperationsInfo = {
  lastFinancialTimestamp: null,
  lastFinancialFormatted: null,
  lastFinancialLabel: null,
  lastPaymentTimestamp: null,
  lastPaymentDateFormatted: null,
  lastPaymentAmount: null,
  lastPaymentMethod: null,
  lastPaymentFormatted: null,
  lastProductTimestamp: null,
  lastProductFormatted: null,
  lastProductType: null,
  lastProductLabel: null,
  currentDebt: 0,
  currentAdvance: 0,
};

function toTimeMs(iso?: string | null): number {
  if (!iso) return 0;
  const t = new Date(iso).getTime();
  return Number.isFinite(t) ? t : 0;
}

function extractPaymentMethodFromText(text: string): string {
  const lower = (text || '').toLowerCase();
  if (lower.includes('karta')) return "Karta o'tkazma";
  if (lower.includes('bank') || lower.includes('hisob raqam')) return "Bank o'tkazma";
  if (lower.includes('qr')) return "QR to'lov";
  if (lower.includes('naqd')) return 'Naqd pul';
  return "To'lov";
}

interface ClientOpsAccumulator {
  latestFinTime: number;
  latestFinIso: string | null;
  latestFinLabel: string | null;
  latestFinAmount: number | null;
  latestFinMethod: string | null;

  latestPayTime: number;
  latestPayIso: string | null;
  latestPayAmount: number | null;
  latestPayMethod: string | null;

  latestProdTime: number;
  latestProdIso: string | null;
  latestProdType: 'berilgan' | 'qaytarilgan' | null;
  latestProdLabel: string | null;
}

function createOpsAccumulator(): ClientOpsAccumulator {
  return {
    latestFinTime: 0,
    latestFinIso: null,
    latestFinLabel: null,
    latestFinAmount: null,
    latestFinMethod: null,
    latestPayTime: 0,
    latestPayIso: null,
    latestPayAmount: null,
    latestPayMethod: null,
    latestProdTime: 0,
    latestProdIso: null,
    latestProdType: null,
    latestProdLabel: null,
  };
}

function updateFinRaw(
  acc: ClientOpsAccumulator,
  iso: string | undefined | null,
  label: string | null,
  amount?: number | null,
  method?: string | null
): void {
  if (!iso) return;
  const ms = toTimeMs(iso);
  if (ms > acc.latestFinTime) {
    acc.latestFinTime = ms;
    acc.latestFinIso = iso;
    acc.latestFinLabel = label;
    acc.latestFinAmount = amount ?? null;
    acc.latestFinMethod = method ?? null;
  }
}

function updatePaymentRaw(
  acc: ClientOpsAccumulator,
  iso: string | undefined | null,
  amount: number,
  methodLabel: string
): void {
  if (!amount || amount <= 0 || !iso) return;
  const ms = toTimeMs(iso);
  if (ms >= acc.latestPayTime) {
    acc.latestPayTime = ms;
    acc.latestPayIso = iso;
    acc.latestPayAmount = amount;
    acc.latestPayMethod = methodLabel || "To'lov";
  }
}

function updateProdRaw(
  acc: ClientOpsAccumulator,
  iso: string | undefined | null,
  type: 'berilgan' | 'qaytarilgan',
  label: string
): void {
  if (!iso) return;
  const ms = toTimeMs(iso);
  if (ms > acc.latestProdTime) {
    acc.latestProdTime = ms;
    acc.latestProdIso = iso;
    acc.latestProdType = type;
    acc.latestProdLabel = label;
  }
}

function applyPlanToAccumulator(acc: ClientOpsAccumulator, plan: DailyPlanItem): void {
  if (Array.isArray(plan.actionsHistory) && plan.actionsHistory.length > 0) {
    for (let i = 0; i < plan.actionsHistory.length; i++) {
      const act = plan.actionsHistory[i];
      const ts = act.timestamp || plan.completedAt || plan.createdAt;
      if (act.financialAction && act.financialAction.amount > 0) {
        const method = act.financialAction.methodLabel || 'Naqd pul';
        updateFinRaw(acc, ts, null, act.financialAction.amount, method);
        updatePaymentRaw(acc, ts, act.financialAction.amount, method);
      }
      if (act.deliveryPayment && act.deliveryPayment.paidAmount > 0) {
        const method = act.deliveryPayment.paymentLabel || 'Naqd pul';
        updateFinRaw(acc, ts, null, act.deliveryPayment.paidAmount, method);
        updatePaymentRaw(acc, ts, act.deliveryPayment.paidAmount, method);
      } else if (act.deliveryPayment && act.deliveryPayment.debtAmount > 0) {
        updateFinRaw(acc, ts, 'Qarzga yozildi');
      }

      if (Array.isArray(act.productsDelivered) && act.productsDelivered.length > 0) {
        updateProdRaw(acc, ts, 'berilgan', 'Mahsulot berilgan');
      }
      if (Array.isArray(act.productsReturned) && act.productsReturned.length > 0) {
        updateProdRaw(acc, ts, 'qaytarilgan', 'Mahsulot qaytarilgan');
      }
    }
  }

  const topTs = plan.completedAt || plan.createdAt;
  if (plan.financialAction && plan.financialAction.amount > 0) {
    const method = plan.financialAction.methodLabel || 'Naqd pul';
    updateFinRaw(acc, topTs, null, plan.financialAction.amount, method);
    updatePaymentRaw(acc, topTs, plan.financialAction.amount, method);
  }
  if (plan.deliveryPayment && plan.deliveryPayment.paidAmount > 0) {
    const method = plan.deliveryPayment.paymentLabel || 'Naqd pul';
    updateFinRaw(acc, topTs, null, plan.deliveryPayment.paidAmount, method);
    updatePaymentRaw(acc, topTs, plan.deliveryPayment.paidAmount, method);
  } else if (plan.deliveryPayment && plan.deliveryPayment.debtAmount > 0) {
    updateFinRaw(acc, topTs, 'Qarzga yozildi');
  }

  if (Array.isArray(plan.productsDelivered) && plan.productsDelivered.length > 0) {
    updateProdRaw(acc, topTs, 'berilgan', 'Mahsulot berilgan');
  }
  if (Array.isArray(plan.productsReturned) && plan.productsReturned.length > 0) {
    updateProdRaw(acc, topTs, 'qaytarilgan', 'Mahsulot qaytarilgan');
  }
}

function applyClientToAccumulator(acc: ClientOpsAccumulator, client: Client): void {
  if (Array.isArray(client.logs)) {
    for (let i = 0; i < client.logs.length; i++) {
      const log = client.logs[i];
      const ts = log.timestamp;
      const titleLower = (log.title || '').toLowerCase();
      const detailsLower = (log.details || '').toLowerCase();

      if (
        log.type === 'payment' ||
        titleLower.includes("to'lov") ||
        titleLower.includes('tolov') ||
        titleLower.includes('tushum') ||
        detailsLower.includes("to'lov qabul")
      ) {
        let amt = typeof log.amountChanged === 'number' && log.amountChanged > 0 ? log.amountChanged : 0;
        if (!amt) {
          const match = (log.details || '').match(/(\d+(?:[.,]\d+)?)\s*USD/i);
          if (match) {
            amt = parseFloat(match[1].replace(',', '.')) || 0;
          }
        }
        const method = extractPaymentMethodFromText(`${log.title || ''} ${log.details || ''}`);
        if (amt > 0) {
          updatePaymentRaw(acc, ts, amt, method);
          updateFinRaw(acc, ts, null, amt, method);
        } else {
          updateFinRaw(acc, ts, log.title || "To'lov");
        }
      } else if (titleLower.includes('qarz')) {
        updateFinRaw(acc, ts, log.title || 'Moliyaviy amaliyot');
      }

      if (
        titleLower.includes('qaytaril') ||
        detailsLower.includes('qaytaril') ||
        titleLower.includes('qaytish')
      ) {
        updateProdRaw(acc, ts, 'qaytarilgan', 'Mahsulot qaytarilgan');
      } else if (
        log.type === 'product_added' ||
        titleLower.includes('mahsulot') ||
        detailsLower.includes('mahsulot berildi') ||
        detailsLower.includes('topshirildi')
      ) {
        updateProdRaw(acc, ts, 'berilgan', 'Mahsulot berilgan');
      }
    }
  }

  if (!acc.latestProdIso && Array.isArray(client.products) && client.products.length > 0) {
    updateProdRaw(acc, client.createdAt, 'berilgan', 'Mahsulot berilgan');
  }
  if (!acc.latestFinIso && (client.currentDebt > 0 || client.currentAdvance > 0)) {
    updateFinRaw(acc, client.updatedAt || client.createdAt, 'Hisob qayd etilgan');
  }
}

function finalizeOpsAccumulator(
  acc: ClientOpsAccumulator,
  client: Client | undefined
): ClientLastOperationsInfo {
  const lastPaymentDateFormatted = acc.latestPayIso ? formatDateDMY(acc.latestPayIso) : null;
  const lastPaymentFormatted =
    acc.latestPayIso && acc.latestPayAmount && acc.latestPayAmount > 0
      ? `${lastPaymentDateFormatted} — ${formatMoney(acc.latestPayAmount)} (${acc.latestPayMethod || "To'lov"})`
      : null;

  const resolvedFinLabel =
    acc.latestPayIso && acc.latestPayAmount
      ? `${formatMoney(acc.latestPayAmount)} (${acc.latestPayMethod || "To'lov"})`
      : acc.latestFinAmount !== null
      ? `${formatMoney(acc.latestFinAmount)} (${acc.latestFinMethod || 'Naqd pul'})`
      : acc.latestFinLabel;

  return {
    lastFinancialTimestamp: acc.latestPayIso || acc.latestFinIso,
    lastFinancialFormatted: acc.latestPayIso
      ? lastPaymentDateFormatted
      : acc.latestFinIso
      ? formatDateDMY(acc.latestFinIso)
      : null,
    lastFinancialLabel: resolvedFinLabel,
    lastPaymentTimestamp: acc.latestPayIso,
    lastPaymentDateFormatted,
    lastPaymentAmount: acc.latestPayAmount,
    lastPaymentMethod: acc.latestPayMethod,
    lastPaymentFormatted,
    lastProductTimestamp: acc.latestProdIso,
    lastProductFormatted: acc.latestProdIso ? formatDateDMY(acc.latestProdIso) : null,
    lastProductType: acc.latestProdType,
    lastProductLabel: acc.latestProdLabel,
    currentDebt: client?.currentDebt || 0,
    currentAdvance: client?.currentAdvance || 0,
  };
}

export function buildClientLastOperationsMap(
  clients: Client[],
  allPlans: DailyPlanItem[]
): Map<string, ClientLastOperationsInfo> {
  const accByClientId = new Map<string, ClientOpsAccumulator>();
  const clientById = new Map<string, Client>();

  for (let i = 0; i < clients.length; i++) {
    const c = clients[i];
    if (c && c.id && !clientById.has(c.id)) {
      clientById.set(c.id, c);
    }
  }

  for (let i = 0; i < allPlans.length; i++) {
    const plan = allPlans[i];
    if (!plan || !plan.clientId) continue;
    let acc = accByClientId.get(plan.clientId);
    if (!acc) {
      acc = createOpsAccumulator();
      accByClientId.set(plan.clientId, acc);
    }
    applyPlanToAccumulator(acc, plan);
  }

  clientById.forEach((client, clientId) => {
    let acc = accByClientId.get(clientId);
    if (!acc) {
      acc = createOpsAccumulator();
      accByClientId.set(clientId, acc);
    }
    applyClientToAccumulator(acc, client);
  });

  const result = new Map<string, ClientLastOperationsInfo>();
  accByClientId.forEach((acc, clientId) => {
    result.set(clientId, finalizeOpsAccumulator(acc, clientById.get(clientId)));
  });
  return result;
}

export function getClientLastOperations(
  clientId: string,
  clients: Client[],
  allPlans: DailyPlanItem[]
): ClientLastOperationsInfo {
  const acc = createOpsAccumulator();
  for (let i = 0; i < allPlans.length; i++) {
    const plan = allPlans[i];
    if (plan && plan.clientId === clientId) {
      applyPlanToAccumulator(acc, plan);
    }
  }
  const client = clients.find((c) => c.id === clientId);
  if (client) {
    applyClientToAccumulator(acc, client);
  }
  return finalizeOpsAccumulator(acc, client);
}

/**
 * Prints an HTML element cleanly across a full A4 page using an isolated hidden iframe,
 * completely avoiding modal scroll container clipping or half-page cutoffs.
 */
export function printFullSheetElement(elementId: string, docTitle: string): void {
  const sourceEl = document.getElementById(elementId);
  if (!sourceEl) {
    window.print();
    return;
  }

  // Remove any previous print iframe
  const existingIframe = document.getElementById('__reja_print_iframe__') as HTMLIFrameElement | null;
  if (existingIframe && existingIframe.parentNode) {
    existingIframe.parentNode.removeChild(existingIframe);
  }

  const iframe = document.createElement('iframe');
  iframe.id = '__reja_print_iframe__';
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.style.visibility = 'hidden';
  document.body.appendChild(iframe);

  const iframeDoc = iframe.contentWindow?.document || iframe.contentDocument;
  if (!iframeDoc || !iframe.contentWindow) {
    window.print();
    return;
  }

  const htmlContent = `<!DOCTYPE html>
<html lang="uz">
<head>
  <meta charset="UTF-8" />
  <title>${docTitle}</title>
  <style>
    @page {
      size: A4 landscape;
      margin: 8mm 10mm;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    html, body {
      margin: 0 !important;
      padding: 0 !important;
      width: 100% !important;
      height: auto !important;
      overflow: visible !important;
      background: #ffffff !important;
      color: #000000 !important;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
      font-size: 11px;
      line-height: 1.35;
    }
    .print-sheet-wrapper {
      width: 100% !important;
      max-width: 100% !important;
      margin: 0 !important;
      padding: 0 !important;
    }
    .print-header {
      border-bottom: 2px solid #000000;
      padding-bottom: 8px;
      margin-bottom: 10px;
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      gap: 12px;
    }
    .print-title {
      font-size: 16px;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: -0.02em;
      margin: 0;
      color: #000;
    }
    .print-subtitle {
      font-size: 11px;
      font-weight: 600;
      color: #222;
      margin: 3px 0 0 0;
    }
    .print-meta {
      text-align: right;
      font-size: 11px;
      color: #111;
    }
    table {
      width: 100% !important;
      border-collapse: collapse !important;
      table-layout: fixed !important;
      border: 1.5px solid #000000 !important;
      font-size: 10.5px !important;
    }
    thead {
      display: table-header-group;
    }
    tfoot {
      display: table-footer-group;
    }
    tr {
      page-break-inside: avoid !important;
      break-inside: avoid !important;
    }
    th, td {
      border: 1px solid #000000 !important;
      padding: 5px 6px !important;
      vertical-align: top !important;
      word-wrap: break-word !important;
      overflow-wrap: break-word !important;
      color: #000000 !important;
    }
    th {
      background-color: #f3f4f6 !important;
      font-weight: 800 !important;
      text-transform: uppercase;
      font-size: 9.5px !important;
      letter-spacing: 0.02em;
      text-align: left;
    }
    .text-center { text-align: center !important; }
    .text-right { text-align: right !important; }
    .font-bold { font-weight: 700 !important; }
    .font-extrabold { font-weight: 800 !important; }
    .font-mono { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace !important; }
    .sub-line {
      font-size: 9.5px;
      color: #222;
      margin-top: 2px;
    }
    .badge-box {
      display: inline-block;
      border: 1px solid #000;
      padding: 1px 4px;
      border-radius: 3px;
      font-weight: 700;
      font-size: 9.5px;
      margin-bottom: 2px;
    }
    .print-signatures {
      margin-top: 16px;
      padding-top: 10px;
      display: flex;
      justify-content: space-between;
      font-size: 11px;
      font-weight: 700;
      page-break-inside: avoid;
    }
  </style>
</head>
<body>
  <div class="print-sheet-wrapper">
    ${sourceEl.innerHTML}
  </div>
</body>
</html>`;

  iframeDoc.open();
  iframeDoc.write(htmlContent);
  iframeDoc.close();

  setTimeout(() => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } catch {
      window.print();
    }
  }, 200);
}
