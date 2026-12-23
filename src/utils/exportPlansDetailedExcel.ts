import ExcelJS from 'exceljs';
import { Client, DailyPlanItem, WarehouseProduct } from '../types';
import {
  buildClientLastOperationsMap,
  EMPTY_CLIENT_LAST_OPERATIONS,
} from './clientActivityDates';
import { getPlanSoldProductsData, storageService } from '../services/storage';
import { getAgentDisplayName } from './format';
import { ProductNameVariant, resolveProductItemDisplayName } from './productNameVariant';
import { getPlanBalanceSnapshot } from './planBalanceSnapshot';

export function formatPhoneList(phones?: string[]): string {
  if (!phones || phones.length === 0) return '—';
  return phones.filter(Boolean).join(', ');
}

export function computePlanTotals(plan: DailyPlanItem): {
  totalPaymentAmount: number;
  totalProductsValue: number;
} {
  let totalPaymentAmount = 0;
  let totalProductsValue = 0;

  if (plan.actionsHistory && plan.actionsHistory.length > 0) {
    plan.actionsHistory.forEach((act) => {
      if (act.financialAction?.amount) {
        totalPaymentAmount += act.financialAction.amount;
      }
      if (act.deliveryPayment?.paidAmount) {
        totalPaymentAmount += act.deliveryPayment.paidAmount;
      }
      if (act.productsDelivered && act.productsDelivered.length > 0) {
        act.productsDelivered.forEach((p) => {
          totalProductsValue += p.totalPrice || p.quantity * p.unitPrice;
        });
      }
    });
  } else {
    if (plan.financialAction?.amount) {
      totalPaymentAmount += plan.financialAction.amount;
    }
    if (plan.deliveryPayment?.paidAmount) {
      totalPaymentAmount += plan.deliveryPayment.paidAmount;
    }
    if (plan.productsDelivered && plan.productsDelivered.length > 0) {
      plan.productsDelivered.forEach((p) => {
        totalProductsValue += p.totalPrice || p.quantity * p.unitPrice;
      });
    }
  }

  return {
    totalPaymentAmount: Math.round(totalPaymentAmount * 100) / 100,
    totalProductsValue: Math.round(totalProductsValue * 100) / 100,
  };
}

const PLAN_MONEY_FMT = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

function formatMoney(amount: number): string {
  return PLAN_MONEY_FMT.format(amount);
}

function getActionLabel(action?: string, mode: 'planned' | 'executed' = 'executed'): string {
  if (!action || !action.trim()) return '—';
  const norm = action.toLowerCase().trim();
  const hasTel = norm.includes('telefon') || norm.includes('ikkisi');
  const hasVisit = norm.includes('joyiga') || norm.includes('ikkisi');

  if (hasTel && hasVisit) {
    return mode === 'planned' ? 'Telefon qilish va joyiga borish' : 'Telefon qilindi + Joyiga borildi';
  }
  if (hasTel) {
    return mode === 'planned' ? 'Telefon qilish' : 'Telefon qilindi';
  }
  if (hasVisit) {
    return mode === 'planned' ? 'Joyiga borish' : 'Joyiga borildi';
  }
  return action;
}

function formatDateTimeUz(isoStr?: string): string {
  if (!isoStr) return '—';
  try {
    return new Date(isoStr).toLocaleString('uz-UZ', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return isoStr;
  }
}

export async function exportPlansDetailedToExcel(
  plans: DailyPlanItem[],
  clients: Client[],
  allSystemPlans?: DailyPlanItem[],
  title: string = 'Kunlik Rejalar va Amallar Hisoboti (Batafsil)',
  subtitle?: string,
  filePrefix: string = 'Reja_va_Amallar_Batafsil',
  nameVariant: ProductNameVariant = 'primary',
  warehouseProducts?: WarehouseProduct[]
): Promise<void> {
  const whList = warehouseProducts || storageService.getWarehouseProducts();
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Savdo Boshqaruv Tizimi';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet('Reja va Amallar', {
    views: [{ state: 'frozen', ySplit: 3 }],
  });

  const clientsMap = new Map<string, Client>();
  clients.forEach((c) => clientsMap.set(c.id, c));

  const getFirstPlanInfo = (clientId: string) => {
    const source = allSystemPlans && allSystemPlans.length > 0 ? allSystemPlans : plans;
    const clientPlans = source.filter((p) => p.clientId === clientId);
    if (clientPlans.length === 0) return null;
    const sorted = [...clientPlans].sort(
      (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
    );
    return sorted[0];
  };

  // Title Row 1
  sheet.mergeCells('A1:T1');
  const titleCell = sheet.getCell('A1');
  titleCell.value = title;
  titleCell.font = { name: 'Calibri', size: 14, bold: true, color: { argb: 'FFFFFFFF' } };
  titleCell.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF0F172A' },
  };
  titleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  sheet.getRow(1).height = 28;

  // Subtitle Row 2
  sheet.mergeCells('A2:T2');
  const subCell = sheet.getCell('A2');
  const closedCount = plans.filter((p) => p.isClosed || p.status === 'yopildi').length;
  const openCount = plans.length - closedCount;
  const doneCount = plans.filter((p) => p.status === 'bajarildi' || p.actionDone).length;
  subCell.value =
    subtitle ||
    `Jami qatorlar: ${plans.length} ta | Ochiq (Yopilmagan): ${openCount} ta | Yopilgan: ${closedCount} ta | Amal bajarilgan: ${doneCount} ta | Yuklangan vaqt: ${new Date().toLocaleString('uz-UZ')}`;
  subCell.font = { name: 'Calibri', size: 10, italic: true, color: { argb: 'FF334155' } };
  subCell.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FFF1F5F9' },
  };
  subCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  sheet.getRow(2).height = 22;

  const headers = [
    '№',
    'Reja sanasi / Vaqti',
    'Mijoz F.I.Sh',
    'Telefon raqami',
    'Manzil (Viloyat / Tuman / Mo\'ljal)',
    'Joriy Qarz ($)',
    'Joriy Haqdorlik ($)',
    'Rejaga kiritgan (Agent)',
    'Rejadagi amal turi',
    'Rejadagi undirish summasi ($)',
    'Reja izohi',
    'Holati (Ochiq / Yopilgan / Bajarilgan)',
    'Bajarilgan amal turi',
    'Oxirgi bajargan / Yopgan agent va vaqt',
    'Qabul qilingan to\'lov ($ USD)',
    'To\'lov tafsilotlari (Usul, So\'m, Kurs, Split)',
    'Berilgan mahsulotlar ($ USD)',
    'Berilgan mahsulotlar ro\'yxati va Nasiya/To\'lov',
    'Qaytarib olingan mahsulotlar',
    'Hisobot / Yopilish sababi va Barcha amallar tarixi',
  ];

  const headerRow = sheet.getRow(3);
  headers.forEach((h, idx) => {
    const cell = headerRow.getCell(idx + 1);
    cell.value = h;
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF1E293B' },
    };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    };
  });
  headerRow.height = 30;

  let totalCurrentDebt = 0;
  let totalCurrentAdvance = 0;
  let totalPlannedAmt = 0;
  let totalPaidUsd = 0;
  let totalDeliveredUsd = 0;

  plans.forEach((plan, index) => {
    const client = clientsMap.get(plan.clientId);
    const phones =
      client?.phones && client.phones.length > 0
        ? client.phones
        : [client?.phone || plan.clientPhone];

    const region = client?.region || plan.clientRegion || '';
    const district = client?.district || plan.clientDistrict || '';
    const landmark = client?.landmark || plan.clientLandmark || '';
    const addressStr =
      region || district || landmark
        ? [region, district, landmark].filter(Boolean).join(', ')
        : client?.address || plan.clientAddress || '—';

    const balSnap = getPlanBalanceSnapshot(plan, client);
    const currentDebt = balSnap.debt;
    const currentAdvance = balSnap.advance;
    const plannedAmt = plan.plannedAmount && plan.plannedAmount > 0 ? plan.plannedAmount : 0;

    totalCurrentDebt += currentDebt;
    totalCurrentAdvance += currentAdvance;
    totalPlannedAmt += plannedAmt;

    const firstPlan = getFirstPlanInfo(plan.clientId) || plan;
    const isClosed = Boolean(plan.isClosed || plan.status === 'yopildi');
    const isDone = Boolean(plan.status === 'bajarildi' || plan.actionDone);
    const isClosedWithoutAction = Boolean(
      isClosed && (plan.closedWithoutAction || (!isDone && !plan.actionDone))
    );

    let statusText = 'Ochiq (Jarayonda)';
    if (isClosedWithoutAction) {
      statusText = 'Yopilgan (Bajarilmasdan)';
    } else if (isClosed && isDone) {
      statusText = 'Yopilgan (Bajarildi)';
    } else if (isClosed) {
      statusText = 'Yopilgan';
    } else if (isDone) {
      statusText = 'Bajarildi (Ochiq)';
    }

    const totals = computePlanTotals(plan);
    totalPaidUsd += totals.totalPaymentAmount;
    totalDeliveredUsd += totals.totalProductsValue;

    // Build detailed payment breakdown string
    const historyList =
      plan.actionsHistory && plan.actionsHistory.length > 0
        ? plan.actionsHistory
        : plan.actionDone
        ? [
            {
              timestamp: plan.completedAt || plan.createdAt,
              author: plan.lastExecutedBy || plan.agentUsername,
              actionDone: plan.actionDone,
              financialAction: plan.financialAction,
              productsDelivered: plan.productsDelivered,
              deliveryPayment: plan.deliveryPayment,
              productsReturned: plan.productsReturned,
              reportNote: plan.reportNote,
            },
          ]
        : [];

    const paymentDetailsParts: string[] = [];
    const productDetailsParts: string[] = [];
    const returnedDetailsParts: string[] = [];
    const historySummaryParts: string[] = [];

    historyList.forEach((act, hIdx) => {
      const prefix = historyList.length > 1 ? `[#${hIdx + 1} ${act.author} ${formatDateTimeUz(act.timestamp)}] ` : '';

      if (act.financialAction && act.financialAction.amount > 0) {
        const fa = act.financialAction;
        let payLine = `${prefix}${fa.methodLabel}: ${formatMoney(fa.amount)} USD`;
        if (fa.amountUzs && fa.exchangeRate) {
          payLine += ` (${formatMoney(fa.amountUzs)} so'm / kurs: ${formatMoney(fa.exchangeRate)})`;
        }
        if (fa.splits && fa.splits.length > 0) {
          const spStr = fa.splits
            .map(
              (s) =>
                `${s.methodLabel}: ${formatMoney(s.amount)} USD${
                  s.amountUzs && s.exchangeRate
                    ? ` (${formatMoney(s.amountUzs)} so'm @ ${formatMoney(s.exchangeRate)})`
                    : ''
                }`
            )
            .join(' + ');
          payLine += ` [${spStr}]`;
        }
        if (fa.note) {
          payLine += ` (Izoh: ${fa.note})`;
        }
        paymentDetailsParts.push(payLine);
      }

      if (act.productsDelivered && act.productsDelivered.length > 0) {
        const pList = act.productsDelivered
          .map(
            (p) =>
              `${resolveProductItemDisplayName(p, nameVariant, whList)}: ${p.quantity} ${p.unit} x ${formatMoney(p.unitPrice)}$ = ${formatMoney(
                p.totalPrice || p.quantity * p.unitPrice
              )}$`
          )
          .join('; ');
        let dpStr = '';
        if (act.deliveryPayment) {
          const dp = act.deliveryPayment;
          dpStr = ` | To'lov holati: ${dp.paymentLabel}`;
          if (dp.paidAmount !== undefined && dp.paidAmount > 0) {
            dpStr += ` (To'landi: ${formatMoney(dp.paidAmount)}$`;
            if (dp.paidAmountUzs && dp.exchangeRate) {
              dpStr += `, ${formatMoney(dp.paidAmountUzs)} so'm @ ${formatMoney(dp.exchangeRate)}`;
            }
            if (dp.debtAmount && dp.debtAmount > 0) {
              dpStr += `, Nasiya qarzga: +${formatMoney(dp.debtAmount)}$`;
            }
            dpStr += `)`;
          } else if (dp.debtAmount && dp.debtAmount > 0) {
            dpStr += ` (Nasiya qarzga: +${formatMoney(dp.debtAmount)}$)`;
          }
        }
        productDetailsParts.push(`${prefix}${pList}${dpStr}`);
      }

      if (act.productsReturned && act.productsReturned.length > 0) {
        const rList = act.productsReturned
          .map((r) => `${resolveProductItemDisplayName(r, nameVariant, whList)} (${r.quantity} ${r.unit})`)
          .join('; ');
        returnedDetailsParts.push(`${prefix}Qaytarildi: ${rList}`);
      }

      const notePart = act.reportNote ? ` — Izoh: ${act.reportNote}` : '';
      historySummaryParts.push(
        `${act.author} (${formatDateTimeUz(act.timestamp)}): ${getActionLabel(act.actionDone, 'executed')}${notePart}`
      );
    });

    if (plan.closeReason) {
      historySummaryParts.unshift(`Yopilish izohi/sababi: ${plan.closeReason}`);
    } else if (plan.reportNote && historyList.length === 0) {
      historySummaryParts.push(`Izoh: ${plan.reportNote}`);
    }

    const lastActorStr = plan.isClosed
      ? `Yopdi: ${plan.closedBy || plan.lastExecutedBy || plan.agentUsername} (${formatDateTimeUz(
          plan.closedAt || plan.completedAt
        )})`
      : plan.lastExecutedBy
      ? `Bajardi: ${plan.lastExecutedBy} (${formatDateTimeUz(plan.lastExecutedAt || plan.completedAt)})`
      : '—';

    const planDateStr = plan.planDate
      ? `${plan.planDate} (${formatDateTimeUz(plan.createdAt)})`
      : formatDateTimeUz(plan.createdAt);

    let executedActionText = '—';
    if (plan.actionDone) {
      executedActionText = getActionLabel(plan.actionDone, 'executed');
    } else if (historyList.length > 0) {
      const hasTel = historyList.some((h) => (h.actionDone || '').toLowerCase().includes('telefon'));
      const hasVis = historyList.some((h) => (h.actionDone || '').toLowerCase().includes('joyiga'));
      if (hasTel && hasVis) executedActionText = 'Telefon qilindi + Joyiga borildi';
      else if (hasTel) executedActionText = 'Telefon qilindi';
      else if (hasVis) executedActionText = 'Joyiga borildi';
      else executedActionText = getActionLabel(historyList[historyList.length - 1].actionDone, 'executed');
    } else if (isClosedWithoutAction) {
      executedActionText = 'Bajarilmasdan yopilgan';
    }

    const row = sheet.addRow([
      index + 1,
      planDateStr,
      client?.name || plan.clientName,
      formatPhoneList(phones),
      addressStr,
      currentDebt,
      currentAdvance,
      firstPlan.agentUsername,
      plan.plannedAction ? getActionLabel(plan.plannedAction, 'planned') : '—',
      plannedAmt,
      plan.planNote || '—',
      statusText,
      executedActionText,
      lastActorStr,
      totals.totalPaymentAmount,
      paymentDetailsParts.length > 0 ? paymentDetailsParts.join('\n') : '—',
      totals.totalProductsValue,
      productDetailsParts.length > 0 ? productDetailsParts.join('\n') : '—',
      returnedDetailsParts.length > 0 ? returnedDetailsParts.join('\n') : '—',
      historySummaryParts.length > 0 ? historySummaryParts.join('\n') : '—',
    ]);

    const bgArgb = isClosedWithoutAction
      ? 'FFFFF1F2'
      : isDone
      ? 'FFF0FDF4'
      : isClosed
      ? 'FFF8FAFC'
      : 'FFFFFFFF';

    row.eachCell((cell, colNumber) => {
      cell.font = {
        name: 'Calibri',
        size: 10,
        bold: colNumber === 3 || colNumber === 6 || colNumber === 12 || colNumber === 15 || colNumber === 17,
        color: {
          argb:
            colNumber === 6 && currentDebt > 0
              ? 'FFDC2626'
              : colNumber === 7 && currentAdvance > 0
              ? 'FF059669'
              : colNumber === 12 && isClosedWithoutAction
              ? 'FFBE123C'
              : colNumber === 12 && isDone
              ? 'FF047857'
              : 'FF0F172A',
        },
      };
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: bgArgb },
      };
      cell.alignment = {
        vertical: 'middle',
        horizontal:
          colNumber === 1 || colNumber === 8 || colNumber === 12
            ? 'center'
            : [6, 7, 10, 15, 17].includes(colNumber)
            ? 'right'
            : 'left',
        wrapText: true,
      };
      if ([6, 7, 10, 15, 17].includes(colNumber)) {
        cell.numFmt = '#,##0.00';
      }
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
      };
    });
  });

  // Summary / Jami Row
  const totalRow = sheet.addRow([
    '',
    'JAMI KO\'RSATKICHLAR:',
    `${plans.length} ta reja / amal`,
    '',
    '',
    totalCurrentDebt,
    totalCurrentAdvance,
    '',
    '',
    totalPlannedAmt,
    '',
    '',
    '',
    '',
    totalPaidUsd,
    '',
    totalDeliveredUsd,
    '',
    '',
    '',
  ]);
  totalRow.height = 26;
  totalRow.eachCell((cell, colNumber) => {
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFE2E8F0' },
    };
    if ([6, 7, 10, 15, 17].includes(colNumber)) {
      cell.numFmt = '#,##0.00';
      cell.alignment = { vertical: 'middle', horizontal: 'right' };
    } else {
      cell.alignment = { vertical: 'middle', horizontal: 'left' };
    }
    cell.border = {
      top: { style: 'medium', color: { argb: 'FF94A3B8' } },
      left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      bottom: { style: 'medium', color: { argb: 'FF94A3B8' } },
      right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    };
  });

  const colWidths = [
    6,  // №
    20, // Reja sanasi
    28, // Mijoz F.I.Sh
    20, // Telefon
    28, // Manzil
    15, // Joriy Qarz
    15, // Joriy Haqdorlik
    14, // Rejaga kiritgan
    22, // Rejadagi amal
    16, // Rejadagi summa
    24, // Reja izohi
    22, // Holati
    22, // Bajarilgan amal
    26, // Oxirgi bajargan / Yopgan
    16, // To'lov USD
    38, // To'lov tafsilotlari
    16, // Mahsulot USD
    42, // Mahsulotlar ro'yxati
    26, // Qaytarilgan mahsulotlar
    42, // Hisobot / Yopilish sababi va tarix
  ];
  colWidths.forEach((w, i) => {
    sheet.getColumn(i + 1).width = w;
  });

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const dateStr = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = `${filePrefix}_${dateStr}.xlsx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export async function exportAgentActivePlanToExcel(
  plans: DailyPlanItem[],
  clients: Client[],
  allSystemPlans: DailyPlanItem[],
  subtitle?: string,
  filePrefix: string = 'Agent_Bugungi_Faol_Reja',
  nameVariant: ProductNameVariant = 'primary',
  warehouseProducts?: WarehouseProduct[]
): Promise<void> {
  const whList = warehouseProducts || storageService.getWarehouseProducts();
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Savdo Boshqaruv Tizimi';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet('Bugungi Faol Reja', {
    views: [{ state: 'frozen', ySplit: 3 }],
    pageSetup: {
      paperSize: 9,
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
    },
  });

  const clientsMap = new Map<string, Client>();
  clients.forEach((c) => clientsMap.set(c.id, c));

  const blackThin: ExcelJS.Border = { style: 'thin', color: { argb: 'FF000000' } };
  const blackMedium: ExcelJS.Border = { style: 'medium', color: { argb: 'FF000000' } };

  // Title Row 1
  sheet.mergeCells('A1:F1');
  const titleCell = sheet.getCell('A1');
  titleCell.value = 'BUGUNGI FAOL REJA (AGENT UCHUN)';
  titleCell.font = { name: 'Calibri', size: 14, bold: true, color: { argb: 'FFFFFFFF' } };
  titleCell.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF881337' },
  };
  titleCell.alignment = { vertical: 'middle', horizontal: 'center' };
  titleCell.border = { top: blackMedium, left: blackMedium, bottom: blackThin, right: blackMedium };
  sheet.getRow(1).height = 28;

  // Subtitle Row 2
  sheet.mergeCells('A2:F2');
  const subCell = sheet.getCell('A2');
  const nowStr = new Date().toLocaleString('uz-UZ', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  subCell.value = `${subtitle ? `${subtitle}  |  ` : ''}Jami faol rejalar: ${plans.length} ta  |  Yuklab olingan: ${nowStr}`;
  subCell.font = { name: 'Calibri', size: 10, italic: true, color: { argb: 'FF0F172A' } };
  subCell.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FFFFF1F2' },
  };
  subCell.alignment = { vertical: 'middle', horizontal: 'center' };
  subCell.border = { top: blackThin, left: blackMedium, bottom: blackMedium, right: blackMedium };
  sheet.getRow(2).height = 22;

  const headers = [
    '№',
    'Mijoz va Manzil',
    'Joriy qarzdorlik',
    'Oxirgi pul bergan sana va mahsulot sanasi',
    'Reja izohi',
    'Amaliyot',
  ];

  const headerRow = sheet.addRow(headers);
  headerRow.height = 30;
  headerRow.eachCell((cell) => {
    cell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF1E293B' },
    };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = {
      top: blackMedium,
      left: blackThin,
      bottom: blackMedium,
      right: blackThin,
    };
  });

  const colWidths = [6, 36, 22, 34, 28, 44];
  colWidths.forEach((w, i) => {
    sheet.getColumn(i + 1).width = w;
  });

  let totalPlannedAmountSum = 0;

  const estimateWrappedLines = (text: string, colWidth: number): number => {
    if (!text) return 1;
    const paragraphs = text.split('\n');
    let lines = 0;
    const safeWidth = Math.max(10, colWidth - 2);
    paragraphs.forEach((p) => {
      lines += Math.max(1, Math.ceil(p.length / safeWidth));
    });
    return lines;
  };

  const lastOpsByClientId = buildClientLastOperationsMap(clients, allSystemPlans);

  plans.forEach((plan, index) => {
    const client = clientsMap.get(plan.clientId);
    const phones =
      client?.phones && client.phones.length > 0
        ? client.phones.filter(Boolean)
        : [client?.phone || plan.clientPhone].filter(Boolean);

    const region = client?.region || plan.clientRegion || '';
    const district = client?.district || plan.clientDistrict || '';
    const landmark = client?.landmark || plan.clientLandmark || '';
    const addressStr =
      region || district || landmark
        ? [region, district, landmark ? `(${landmark})` : ''].filter(Boolean).join(', ')
        : client?.address || plan.clientAddress || "Manzil yo'q";

    const clientAndAddress = [
      client?.name || plan.clientName || "Noma'lum mijoz",
      phones.length > 0 ? `Tel: ${phones.join(', ')}` : '',
      `Manzil: ${addressStr}`,
    ]
      .filter(Boolean)
      .join('\n');

    const lastOps = lastOpsByClientId.get(plan.clientId) || EMPTY_CLIENT_LAST_OPERATIONS;
    const balSnap = getPlanBalanceSnapshot(plan, client, lastOps.currentDebt, lastOps.currentAdvance);

    const debtLines: string[] = [];
    if (balSnap.debt > 0) {
      debtLines.push(formatMoney(balSnap.debt));
    }
    if (balSnap.advance > 0) {
      debtLines.push(`Haqdorlik: ${formatMoney(balSnap.advance)}`);
    }
    if (debtLines.length === 0) {
      debtLines.push('0');
    }
    const debtText = debtLines.join('\n');

    const prodDateLabel =
      lastOps.lastProductType === 'qaytarilgan'
        ? 'Mahsulot qaytarilgan'
        : lastOps.lastProductType === 'berilgan'
        ? 'Mahsulot berilgan'
        : 'Oxirgi mahsulot';

    const lastOpsText = [
      `Oxirgi pul bergan: ${lastOps.lastPaymentFormatted || "To'lov yo'q"}`,
      `${prodDateLabel}: ${lastOps.lastProductFormatted || "Amaliyot yo'q"}`,
    ].join('\n');

    const creatorUsername = plan.createdBy || plan.agentUsername;
    const creatorDisplayName = creatorUsername ? getAgentDisplayName(creatorUsername) : '';
    const creatorInitial =
      creatorDisplayName && creatorDisplayName !== "Noma'lum"
        ? creatorDisplayName.trim().charAt(0).toUpperCase()
        : '';
    const rawPlanNote = plan.planNote && plan.planNote.trim() ? plan.planNote.trim() : '';
    const noteText = creatorInitial
      ? rawPlanNote
        ? `${creatorInitial} — ${rawPlanNote}`
        : creatorInitial
      : rawPlanNote || '—';

    const amaliyotParts: string[] = [];
    if (plan.plannedAction || (plan.plannedAmount && plan.plannedAmount > 0)) {
      const planBits: string[] = [];
      if (plan.plannedAction) {
        planBits.push(`Reja: ${getActionLabel(plan.plannedAction, 'planned')}`);
      }
      if (plan.plannedAmount && plan.plannedAmount > 0) {
        totalPlannedAmountSum += plan.plannedAmount;
        planBits.push(`Undirish: ${formatMoney(plan.plannedAmount)}`);
      }
      amaliyotParts.push(planBits.join(' | '));
    }

    if (plan.actionDone) {
      amaliyotParts.push(`Bajardi: ${getActionLabel(plan.actionDone, 'executed')}`);
    }

    const soldData = getPlanSoldProductsData(plan);
    const allDelivered =
      plan.actionsHistory &&
      plan.actionsHistory.some((a) => a.productsDelivered && a.productsDelivered.length > 0)
        ? plan.actionsHistory.flatMap((a) => a.productsDelivered || [])
        : soldData.productsDelivered;

    if (allDelivered.length > 0) {
      allDelivered.forEach((p) => {
        const linePrice = p.totalPrice ?? p.quantity * p.unitPrice;
        const pName = resolveProductItemDisplayName(p, nameVariant, whList);
        amaliyotParts.push(`• ${p.quantity} ${p.unit} ${pName} (${formatMoney(linePrice)})`);
      });
    }

    if (plan.productsReturned && plan.productsReturned.length > 0) {
      plan.productsReturned.forEach((r) => {
        const rName = resolveProductItemDisplayName(r, nameVariant, whList);
        amaliyotParts.push(`• Qaytdi: ${r.quantity} ${r.unit} ${rName}`);
      });
    }

    if (amaliyotParts.length === 0) {
      amaliyotParts.push('Bajarilishi kutilmoqda');
    }

    const amaliyotText = amaliyotParts.join('\n');

    const rowValues = [
      index + 1,
      clientAndAddress,
      debtText,
      lastOpsText,
      noteText,
      amaliyotText,
    ];

    const row = sheet.addRow(rowValues);
    const maxLines = Math.max(
      estimateWrappedLines(clientAndAddress, colWidths[1]),
      estimateWrappedLines(debtText, colWidths[2]),
      estimateWrappedLines(lastOpsText, colWidths[3]),
      estimateWrappedLines(noteText, colWidths[4]),
      estimateWrappedLines(amaliyotText, colWidths[5])
    );
    row.height = Math.max(26, maxLines * 15 + 8);

    const rowBg = index % 2 === 1 ? 'FFF8FAFC' : 'FFFFFFFF';
    row.eachCell((cell, colNumber) => {
      cell.font = {
        name: 'Calibri',
        size: 10,
        bold: colNumber === 1 || colNumber === 3,
        color: { argb: 'FF0F172A' },
      };
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: rowBg },
      };
      cell.alignment = {
        vertical: 'middle',
        horizontal: colNumber === 1 ? 'center' : 'left',
        wrapText: true,
      };
      cell.border = {
        top: blackThin,
        left: colNumber === 1 ? blackMedium : blackThin,
        bottom: blackThin,
        right: colNumber === 6 ? blackMedium : blackThin,
      };
    });
  });

  const footerRow = sheet.addRow([
    '',
    `JAMI: ${plans.length} ta mijoz`,
    '',
    '',
    '',
    `Jami: ${formatMoney(totalPlannedAmountSum)}`,
  ]);
  footerRow.height = 24;
  footerRow.eachCell((cell, colNumber) => {
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFE2E8F0' },
    };
    cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
    cell.border = {
      top: blackMedium,
      left: colNumber === 1 ? blackMedium : blackThin,
      bottom: blackMedium,
      right: colNumber === 6 ? blackMedium : blackThin,
    };
  });

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const dateStr = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = `${filePrefix}_${dateStr}.xlsx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
