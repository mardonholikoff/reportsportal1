import ExcelJS from 'exceljs';
import { Client, PlannedProductDeliveryItem, WarehouseProduct } from '../types';
import { normalizeClientCodeKey, extractNormalizedClientCodes } from './format';
import { ProductNameVariant, resolveRawProductNameByVariant } from './productNameVariant';
import { storageService } from '../services/storage';

const BLACK_THIN: ExcelJS.Border = { style: 'thin', color: { argb: 'FF1E293B' } };
const BLACK_MEDIUM: ExcelJS.Border = { style: 'medium', color: { argb: 'FF0F172A' } };

const ALL_THIN_BORDERS: Partial<ExcelJS.Borders> = {
  top: BLACK_THIN,
  left: BLACK_THIN,
  bottom: BLACK_THIN,
  right: BLACK_THIN,
};

const TOTAL_ROW_BORDERS: Partial<ExcelJS.Borders> = {
  top: BLACK_MEDIUM,
  left: BLACK_THIN,
  bottom: BLACK_MEDIUM,
  right: BLACK_THIN,
};

export interface MonthlyDebtPlanExportDecade {
  label: string;
  dateRange: string;
  target: number;
  collected: number;
  remaining: number;
  percentage: number;
}

export interface MonthlyDebtPlanExportClientRow {
  clientName: string;
  clientCode?: string;
  clientPhone?: string;
  currentDebt: number;
  targetAmount: number;
  collectedAmount: number;
  percentage: number;
  decade1: { target: number; collected: number; percentage: number };
  decade2: { target: number; collected: number; percentage: number };
  decade3: { target: number; collected: number; percentage: number };
}

export interface MonthlyDebtPlanExportParams {
  startDate: string;
  endDate: string;
  totalDays: number;
  agentLabel?: string;
  notes?: string;
  overallTarget: number;
  overallCollected: number;
  overallRemaining: number;
  overallPercentage: number;
  decades: MonthlyDebtPlanExportDecade[];
  clients: MonthlyDebtPlanExportClientRow[];
}

export interface MonthlyDebtPlanTemplateParams {
  startDate: string;
  endDate: string;
  totalDays: number;
  d1Range: string;
  d2Range: string;
  d3Range: string;
  clients: Array<{
    clientName: string;
    currentDebt: number;
    decade1?: number;
    decade2?: number;
    decade3?: number;
  }>;
}

export interface ParsedDebtPlanRow {
  clientId: string;
  clientName: string;
  currentDebt: number;
  targetAmount: number;
  decade1: number;
  decade2: number;
  decade3: number;
}

export interface ParseDebtPlanExcelResult {
  validRows: ParsedDebtPlanRow[];
  skippedEmptyCount: number;
  errors: string[];
}

export interface MonthlyProductPlanExportDecade {
  label: string;
  dateRange: string;
  target: number;
  delivered: number;
  remaining: number;
  targetQuantity?: number;
  deliveredQuantity?: number;
  remainingQuantity?: number;
  percentage: number;
}

export interface MonthlyProductPlanExportClientDecade {
  products: PlannedProductDeliveryItem[];
  target: number;
  delivered: number;
  targetQuantity?: number;
  deliveredQuantity?: number;
  percentage: number;
}

export interface MonthlyProductPlanExportClientRow {
  clientName: string;
  clientCode?: string;
  clientPhone?: string;
  plannedProducts: PlannedProductDeliveryItem[];
  targetAmount: number;
  deliveredAmount: number;
  remainingAmount: number;
  targetQuantity?: number;
  deliveredQuantity?: number;
  remainingQuantity?: number;
  percentage: number;
  decade1?: MonthlyProductPlanExportClientDecade;
  decade2?: MonthlyProductPlanExportClientDecade;
  decade3?: MonthlyProductPlanExportClientDecade;
}

export interface MonthlyProductPlanExportColumn {
  key: string;
  warehouseId?: string;
  productName: string;
  unit?: string;
  unitPrice?: number;
}

export interface MonthlyProductPlanExportParams {
  startDate: string;
  endDate: string;
  totalDays: number;
  agentLabel?: string;
  notes?: string;
  overallTarget: number;
  overallDelivered: number;
  overallRemaining: number;
  overallTargetQuantity?: number;
  overallDeliveredQuantity?: number;
  overallRemainingQuantity?: number;
  overallPercentage: number;
  decades?: MonthlyProductPlanExportDecade[];
  productColumns?: MonthlyProductPlanExportColumn[];
  clients: MonthlyProductPlanExportClientRow[];
  nameVariant?: ProductNameVariant;
  warehouseProducts?: WarehouseProduct[];
}

async function downloadWorkbook(workbook: ExcelJS.Workbook, fileName: string): Promise<void> {
  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = window.URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.URL.revokeObjectURL(url);
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

const sumItemsQty = (items?: PlannedProductDeliveryItem[]): number =>
  round2((items || []).reduce((s, p) => s + (Number(p.quantity) || 0), 0));

/**
 * 1 oylik qarz undirish rejasini chiroyli dizayn va aniq borderlar bilan .xlsx formatida eksport qilish
 * (Hudud / Kod va Telefon ustunlarisiz)
 */
export async function exportMonthlyDebtPlanToExcel(
  params: MonthlyDebtPlanExportParams
): Promise<void> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Savdo Boshqaruv Tizimi';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet('1 Oylik Qarz Rejasi', {
    views: [{ showGridLines: true, state: 'frozen', ySplit: 0 }],
    pageSetup: {
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      paperSize: 9, // A4
    },
  });

  const totalCols = 15;
  const lastCol = 'O';

  // Column widths (Hudud/Kod va Telefon olib tashlangan)
  const colWidths = [
    5,  // A: №
    30, // B: Mijoz nomi
    16, // C: Hozirgi qarzi (USD)
    15, // D: Umumiy reja (USD)
    15, // E: Umumiy tushgan (USD)
    11, // F: Umumiy %
    14, // G: 1-dek Reja (USD)
    14, // H: 1-dek Tushgan (USD)
    10, // I: 1-dek %
    14, // J: 2-dek Reja (USD)
    14, // K: 2-dek Tushgan (USD)
    10, // L: 2-dek %
    14, // M: 3-dek Reja (USD)
    14, // N: 3-dek Tushgan (USD)
    10, // O: 3-dek %
  ];
  colWidths.forEach((w, idx) => {
    sheet.getColumn(idx + 1).width = w;
  });

  // 1. Title Banner (Row 1)
  sheet.mergeCells(`A1:${lastCol}1`);
  const titleCell = sheet.getCell('A1');
  titleCell.value = `1 OYLIK QARZ UNDIRISH REJASI VA 10 KUNLIKLAR HISOBOTI (${params.startDate} — ${params.endDate})`;
  titleCell.font = { name: 'Arial', size: 13, bold: true, color: { argb: 'FFFFFFFF' } };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF881337' } };
  titleCell.alignment = { horizontal: 'center', vertical: 'middle' };
  for (let c = 1; c <= totalCols; c++) {
    sheet.getRow(1).getCell(c).border = ALL_THIN_BORDERS;
  }
  sheet.getRow(1).height = 32;

  // 2. Subtitle / Meta Row (Row 2)
  sheet.mergeCells(`A2:${lastCol}2`);
  const subCell = sheet.getCell('A2');
  const exportDateStr = new Date().toLocaleDateString('uz-UZ');
  const metaParts = [
    `Muddat: ${params.startDate} — ${params.endDate} (${params.totalDays} kun)`,
    `Tanlangan mijozlar: ${params.clients.length} ta`,
    params.agentLabel ? `Mas'ul: ${params.agentLabel}` : '',
    `Eksport sanasi: ${exportDateStr}`,
  ].filter(Boolean);
  subCell.value = metaParts.join('  |  ');
  subCell.font = { name: 'Arial', size: 10, italic: true, color: { argb: 'FF334155' } };
  subCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
  subCell.alignment = { horizontal: 'center', vertical: 'middle' };
  for (let c = 1; c <= totalCols; c++) {
    sheet.getRow(2).getCell(c).border = ALL_THIN_BORDERS;
  }
  sheet.getRow(2).height = 22;

  // Spacer Row 3
  sheet.getRow(3).height = 8;

  // 3. Summary KPI Section (Rows 4..9)
  sheet.mergeCells('A4:H4');
  const kpiBanner = sheet.getCell('A4');
  kpiBanner.value = "UMUMIY 30 KUNLIK VA 3 TA 10 KUNLIK REJA KO'RSATKICHLARI (USD)";
  kpiBanner.font = { name: 'Arial', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
  kpiBanner.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
  kpiBanner.alignment = { horizontal: 'left', vertical: 'middle', indent: 1 };
  for (let c = 1; c <= 8; c++) {
    sheet.getRow(4).getCell(c).border = ALL_THIN_BORDERS;
  }
  sheet.getRow(4).height = 24;

  // Summary Header Row (Row 5)
  sheet.mergeCells('A5:B5');
  sheet.mergeCells('C5:D5');
  sheet.getCell('A5').value = "Davr / Ko'rsatkich";
  sheet.getCell('C5').value = 'Sana oralig‘i';
  sheet.getCell('E5').value = 'Reja (USD)';
  sheet.getCell('F5').value = 'Undirilgan (USD)';
  sheet.getCell('G5').value = 'Qoldiq (USD)';
  sheet.getCell('H5').value = 'Bajarilish (%)';
  sheet.getRow(5).height = 24;
  for (let c = 1; c <= 8; c++) {
    const cell = sheet.getRow(5).getCell(c);
    cell.font = { name: 'Arial', size: 10, bold: true, color: { argb: 'FF0F172A' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.border = ALL_THIN_BORDERS;
  }

  const summaryRows = [
    {
      label: 'Umumiy 30 kunlik reja',
      range: `${params.startDate} — ${params.endDate}`,
      target: params.overallTarget,
      collected: params.overallCollected,
      remaining: params.overallRemaining,
      pct: params.overallPercentage,
      isMain: true,
    },
    ...params.decades.map((d) => ({
      label: d.label,
      range: d.dateRange,
      target: d.target,
      collected: d.collected,
      remaining: d.remaining,
      pct: d.percentage,
      isMain: false,
    })),
  ];

  summaryRows.forEach((sr, idx) => {
    const rNum = 6 + idx;
    sheet.mergeCells(`A${rNum}:B${rNum}`);
    sheet.mergeCells(`C${rNum}:D${rNum}`);
    const row = sheet.getRow(rNum);
    row.getCell(1).value = sr.label;
    row.getCell(3).value = sr.range;
    row.getCell(5).value = sr.target;
    row.getCell(6).value = sr.collected;
    row.getCell(7).value = sr.remaining;
    row.getCell(8).value = sr.pct;
    row.height = 22;

    const bgColor = sr.isMain ? 'FFFFF1F2' : idx % 2 === 1 ? 'FFFFFFFF' : 'FFF8FAFC';
    for (let c = 1; c <= 8; c++) {
      const cell = row.getCell(c);
      cell.border = sr.isMain ? TOTAL_ROW_BORDERS : ALL_THIN_BORDERS;
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bgColor } };
      cell.font = {
        name: 'Arial',
        size: 10,
        bold: sr.isMain || c === 1 || c === 8,
        color: {
          argb:
            c === 6
              ? 'FF047857'
              : c === 7
                ? 'FF9F1239'
                : c === 8 && sr.pct >= 100
                  ? 'FF047857'
                  : 'FF0F172A',
        },
      };
      if (c === 1) {
        cell.alignment = { horizontal: 'left', vertical: 'middle', indent: 1 };
      } else if (c === 3) {
        cell.alignment = { horizontal: 'center', vertical: 'middle' };
      } else if (c === 8) {
        cell.alignment = { horizontal: 'center', vertical: 'middle' };
        cell.numFmt = '0.0"%"';
      } else {
        cell.alignment = { horizontal: 'right', vertical: 'middle' };
        cell.numFmt = '#,##0.00';
      }
    }
  });

  // Notes box on right side of summary if notes exist
  if (params.notes) {
    sheet.mergeCells('J4:O4');
    const noteHeader = sheet.getCell('J4');
    noteHeader.value = "REJA BO'YICHA ESLATMA";
    noteHeader.font = { name: 'Arial', size: 10, bold: true, color: { argb: 'FF78350F' } };
    noteHeader.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } };
    noteHeader.alignment = { horizontal: 'left', vertical: 'middle', indent: 1 };
    for (let c = 10; c <= totalCols; c++) {
      sheet.getRow(4).getCell(c).border = ALL_THIN_BORDERS;
    }

    sheet.mergeCells('J5:O9');
    const noteBody = sheet.getCell('J5');
    noteBody.value = params.notes;
    noteBody.font = { name: 'Arial', size: 10, italic: true, color: { argb: 'FF1E293B' } };
    noteBody.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFBEB' } };
    noteBody.alignment = { horizontal: 'left', vertical: 'top', wrapText: true };
    for (let r = 5; r <= 9; r++) {
      for (let c = 10; c <= totalCols; c++) {
        sheet.getRow(r).getCell(c).border = ALL_THIN_BORDERS;
      }
    }
  }

  // Spacer row
  const tableStartRow = 11;
  sheet.getRow(10).height = 10;

  // 4. Client Breakdown Section Title
  sheet.mergeCells(`A${tableStartRow}:${lastCol}${tableStartRow}`);
  const secBanner = sheet.getCell(`A${tableStartRow}`);
  secBanner.value = `MIJOZLAR KESIMIDA 1 OYLIK VA 3 TA 10 KUNLIK QARZ UNDIRISH REJASI (${params.clients.length} TA MIJOZ)`;
  secBanner.font = { name: 'Arial', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
  secBanner.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF065F46' } };
  secBanner.alignment = { horizontal: 'left', vertical: 'middle', indent: 1 };
  for (let c = 1; c <= totalCols; c++) {
    sheet.getRow(tableStartRow).getCell(c).border = ALL_THIN_BORDERS;
  }
  sheet.getRow(tableStartRow).height = 26;

  // 5. Two-Row Grouped Table Headers
  const groupHeaderRowNum = tableStartRow + 1;
  const subHeaderRowNum = tableStartRow + 2;

  // Vertical merges for static left columns (A, B, C)
  ['A', 'B', 'C'].forEach((col) => {
    sheet.mergeCells(`${col}${groupHeaderRowNum}:${col}${subHeaderRowNum}`);
  });
  // Horizontal merges for period groups
  sheet.mergeCells(`D${groupHeaderRowNum}:F${groupHeaderRowNum}`);
  sheet.mergeCells(`G${groupHeaderRowNum}:I${groupHeaderRowNum}`);
  sheet.mergeCells(`J${groupHeaderRowNum}:L${groupHeaderRowNum}`);
  sheet.mergeCells(`M${groupHeaderRowNum}:O${groupHeaderRowNum}`);

  const d1Range = params.decades[0]?.dateRange ? `\n(${params.decades[0].dateRange})` : '';
  const d2Range = params.decades[1]?.dateRange ? `\n(${params.decades[1].dateRange})` : '';
  const d3Range = params.decades[2]?.dateRange ? `\n(${params.decades[2].dateRange})` : '';

  const groupRow = sheet.getRow(groupHeaderRowNum);
  groupRow.getCell(1).value = '№';
  groupRow.getCell(2).value = 'Mijoz nomi';
  groupRow.getCell(3).value = 'Hozirgi qarzi\n(USD)';
  groupRow.getCell(4).value = 'Umumiy 30 kunlik reja';
  groupRow.getCell(7).value = `1-chi 10 kunlik${d1Range}`;
  groupRow.getCell(10).value = `2-chi 10 kunlik${d2Range}`;
  groupRow.getCell(13).value = `3-chi 10 kunlik${d3Range}`;
  groupRow.height = 28;

  const subRow = sheet.getRow(subHeaderRowNum);
  const subHeaders = [
    '', '', '',
    'Reja (USD)', 'Tushgan (USD)', 'Foiz (%)',
    'Reja (USD)', 'Tushgan (USD)', 'Foiz (%)',
    'Reja (USD)', 'Tushgan (USD)', 'Foiz (%)',
    'Reja (USD)', 'Tushgan (USD)', 'Foiz (%)',
  ];
  for (let c = 4; c <= totalCols; c++) {
    subRow.getCell(c).value = subHeaders[c - 1];
  }
  subRow.height = 24;

  // Style Group & Sub Header cells
  for (let c = 1; c <= totalCols; c++) {
    const gCell = groupRow.getCell(c);
    const sCell = subRow.getCell(c);

    let gFill = 'FF1E293B'; // dark slate
    let sFill = 'FF334155';
    if (c >= 4 && c <= 6) {
      gFill = 'FF9F1239'; // rose
      sFill = 'FFBE123C';
    } else if (c >= 7 && c <= 9) {
      gFill = 'FF3730A3'; // indigo
      sFill = 'FF4338CA';
    } else if (c >= 10 && c <= 12) {
      gFill = 'FF1D4ED8'; // blue
      sFill = 'FF2563EB';
    } else if (c >= 13 && c <= 15) {
      gFill = 'FF0F766E'; // teal
      sFill = 'FF0D9488';
    }

    gCell.font = { name: 'Arial', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
    gCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: gFill } };
    gCell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    gCell.border = ALL_THIN_BORDERS;

    sCell.font = { name: 'Arial', size: 9.5, bold: true, color: { argb: 'FFFFFFFF' } };
    sCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: sFill } };
    sCell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    sCell.border = ALL_THIN_BORDERS;
  }

  // 6. Populate Client Data Rows
  let sumDebt = 0;
  let sumTarget = 0;
  let sumCollected = 0;
  let sumD1T = 0;
  let sumD1C = 0;
  let sumD2T = 0;
  let sumD2C = 0;
  let sumD3T = 0;
  let sumD3C = 0;

  const firstDataRowNum = subHeaderRowNum + 1;

  params.clients.forEach((cl, idx) => {
    const rNum = firstDataRowNum + idx;
    const row = sheet.getRow(rNum);

    sumDebt += cl.currentDebt || 0;
    sumTarget += cl.targetAmount || 0;
    sumCollected += cl.collectedAmount || 0;
    sumD1T += cl.decade1.target || 0;
    sumD1C += cl.decade1.collected || 0;
    sumD2T += cl.decade2.target || 0;
    sumD2C += cl.decade2.collected || 0;
    sumD3T += cl.decade3.target || 0;
    sumD3C += cl.decade3.collected || 0;

    row.values = [
      idx + 1,
      cl.clientName,
      cl.currentDebt || 0,
      cl.targetAmount || 0,
      cl.collectedAmount || 0,
      cl.percentage || 0,
      cl.decade1.target || 0,
      cl.decade1.collected || 0,
      cl.decade1.percentage || 0,
      cl.decade2.target || 0,
      cl.decade2.collected || 0,
      cl.decade2.percentage || 0,
      cl.decade3.target || 0,
      cl.decade3.collected || 0,
      cl.decade3.percentage || 0,
    ];
    row.height = 22;

    const isOdd = idx % 2 === 1;
    for (let c = 1; c <= totalCols; c++) {
      const cell = row.getCell(c);
      cell.border = ALL_THIN_BORDERS;

      let fillHex = isOdd ? 'FFF8FAFC' : 'FFFFFFFF';
      if (c >= 4 && c <= 6) fillHex = isOdd ? 'FFFFF1F2' : 'FFFFF7F8';
      else if (c >= 7 && c <= 9) fillHex = isOdd ? 'FFEEF2FF' : 'FFF5F7FF';
      else if (c >= 10 && c <= 12) fillHex = isOdd ? 'FFEFF6FF' : 'FFF5F9FF';
      else if (c >= 13 && c <= 15) fillHex = isOdd ? 'FFF0FDFA' : 'FFF6FEFC';

      const isPctCol = c === 6 || c === 9 || c === 12 || c === 15;
      const isCollectedCol = c === 5 || c === 8 || c === 11 || c === 14;
      const isTargetCol = c === 4 || c === 7 || c === 10 || c === 13;
      const valNum = Number(cell.value) || 0;

      if (isPctCol && valNum >= 100) {
        fillHex = 'FFDCFCE7';
      }

      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fillHex } };
      cell.font = {
        name: 'Arial',
        size: 10,
        bold: c === 2 || c === 4 || isPctCol,
        color: {
          argb:
            c === 3
              ? 'FF9F1239'
              : isCollectedCol
                ? 'FF047857'
                : isPctCol && valNum >= 100
                  ? 'FF065F46'
                  : 'FF0F172A',
        },
      };

      if (c === 1) {
        cell.alignment = { horizontal: 'center', vertical: 'middle' };
      } else if (c === 2) {
        cell.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
      } else if (isPctCol) {
        cell.alignment = { horizontal: 'center', vertical: 'middle' };
        cell.numFmt = '0.0"%"';
      } else if (c === 3 || isTargetCol || isCollectedCol) {
        cell.alignment = { horizontal: 'right', vertical: 'middle' };
        cell.numFmt = '#,##0.00';
      }
    }
  });

  // 7. Grand Total Row
  const totalRowNum = firstDataRowNum + params.clients.length;
  const calcPct = (col: number, tar: number) =>
    tar > 0 ? Math.min(100, Math.round((col / tar) * 1000) / 10) : 0;

  const totalRow = sheet.getRow(totalRowNum);
  totalRow.values = [
    '',
    `JAMI (${params.clients.length} ta mijoz)`,
    round2(sumDebt),
    round2(sumTarget),
    round2(sumCollected),
    calcPct(sumCollected, sumTarget),
    round2(sumD1T),
    round2(sumD1C),
    calcPct(sumD1C, sumD1T),
    round2(sumD2T),
    round2(sumD2C),
    calcPct(sumD2C, sumD2T),
    round2(sumD3T),
    round2(sumD3C),
    calcPct(sumD3C, sumD3T),
  ];
  sheet.mergeCells(`A${totalRowNum}:B${totalRowNum}`);
  totalRow.getCell(1).value = `JAMI (${params.clients.length} ta mijoz)`;
  totalRow.height = 28;

  for (let c = 1; c <= totalCols; c++) {
    const cell = totalRow.getCell(c);
    cell.border = TOTAL_ROW_BORDERS;
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCFCE7' } };
    cell.font = {
      name: 'Arial',
      size: 10.5,
      bold: true,
      color: { argb: c === 3 ? 'FF9F1239' : 'FF064E3B' },
    };
    const isPctCol = c === 6 || c === 9 || c === 12 || c === 15;
    if (c <= 2) {
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
    } else if (isPctCol) {
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
      cell.numFmt = '0.0"%"';
    } else {
      cell.alignment = { horizontal: 'right', vertical: 'middle' };
      cell.numFmt = '#,##0.00';
    }
  }

  const safeStart = (params.startDate || new Date().toISOString().slice(0, 10)).replace(/[^0-9-]/g, '');
  const safeEnd = (params.endDate || '').replace(/[^0-9-]/g, '');
  await downloadWorkbook(
    workbook,
    `1_Oylik_Qarz_Rejasi_${safeStart}${safeEnd ? `_${safeEnd}` : ''}.xlsx`
  );
}

/**
 * 1 oylik qarz undirish rejasini Excelda to'ldirib qayta yuklash uchun tayyor shablon faylini generatsiya qilish
 * (Avval tanlangan sana oralig'i va 1, 2, 3-chi 10 kunliklar bilan; Hudud/Kod va Telefon ustunlarisiz)
 */
export async function exportMonthlyDebtPlanTemplateToExcel(
  params: MonthlyDebtPlanTemplateParams
): Promise<void> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Savdo Boshqaruv Tizimi';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet('1 Oylik Qarz Shablon', {
    views: [{ showGridLines: true, state: 'frozen', ySplit: 6 }],
    pageSetup: {
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      paperSize: 9,
    },
  });

  const totalCols = 15;
  const lastCol = 'O';

  const colWidths = [
    5,  // A: №
    32, // B: Mijoz nomi
    17, // C: Hozirgi qarzi (USD)
    16, // D: Umumiy 30 kunlik Reja (USD)
    14, // E: Umumiy Tushgan (USD)
    10, // F: Umumiy Foiz (%)
    16, // G: 1-chi 10 kunlik Reja (USD)
    13, // H: 1-chi Tushgan (USD)
    10, // I: 1-chi Foiz (%)
    16, // J: 2-chi 10 kunlik Reja (USD)
    13, // K: 2-chi Tushgan (USD)
    10, // L: 2-chi Foiz (%)
    16, // M: 3-chi 10 kunlik Reja (USD)
    13, // N: 3-chi Tushgan (USD)
    10, // O: 3-chi Foiz (%)
  ];
  colWidths.forEach((w, idx) => {
    sheet.getColumn(idx + 1).width = w;
  });

  // Row 1: Title Banner
  sheet.mergeCells(`A1:${lastCol}1`);
  const titleCell = sheet.getCell('A1');
  titleCell.value = `1 OYLIK QARZ UNDIRISH REJASI — EXCEL SHABLONI (${params.startDate} — ${params.endDate})`;
  titleCell.font = { name: 'Arial', size: 13, bold: true, color: { argb: 'FFFFFFFF' } };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF881337' } };
  titleCell.alignment = { horizontal: 'center', vertical: 'middle' };
  for (let c = 1; c <= totalCols; c++) {
    sheet.getRow(1).getCell(c).border = ALL_THIN_BORDERS;
  }
  sheet.getRow(1).height = 30;

  // Row 2: Selected Dates Meta Row
  sheet.mergeCells(`A2:${lastCol}2`);
  const metaCell = sheet.getCell('A2');
  metaCell.value = `Muddat: ${params.startDate} — ${params.endDate} (${params.totalDays} kun)  |  1-chi 10 kunlik: ${params.d1Range}  |  2-chi 10 kunlik: ${params.d2Range}  |  3-chi 10 kunlik: ${params.d3Range}`;
  metaCell.font = { name: 'Arial', size: 10, bold: true, color: { argb: 'FF1E293B' } };
  metaCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
  metaCell.alignment = { horizontal: 'center', vertical: 'middle' };
  for (let c = 1; c <= totalCols; c++) {
    sheet.getRow(2).getCell(c).border = ALL_THIN_BORDERS;
  }
  sheet.getRow(2).height = 22;

  // Row 3: Clear Instructions
  sheet.mergeCells(`A3:${lastCol}3`);
  const instrCell = sheet.getCell('A3');
  instrCell.value =
    "YO'RIQNOMA: Faqat sariq kataklarga (1-chi, 2-chi va 3-chi 10 kunlik Reja USD) musbat raqam (USD) kiriting — Umumiy 30 kunlik Reja (USD) avtomatik hisoblanadi. Har bir mijozning jami rejasi hozirgi qarzidan oshmasligi shart! Bo'sh qoldirilgan mijozlar avtomatik rejaga kirmaydi.";
  instrCell.font = { name: 'Arial', size: 9.5, italic: true, bold: true, color: { argb: 'FF78350F' } };
  instrCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } };
  instrCell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  for (let c = 1; c <= totalCols; c++) {
    sheet.getRow(3).getCell(c).border = ALL_THIN_BORDERS;
  }
  sheet.getRow(3).height = 28;

  // Row 4: Spacer
  sheet.getRow(4).height = 8;

  // Rows 5-6: Grouped Headers
  const groupRowNum = 5;
  const subRowNum = 6;

  ['A', 'B', 'C'].forEach((col) => {
    sheet.mergeCells(`${col}${groupRowNum}:${col}${subRowNum}`);
  });
  sheet.mergeCells(`D${groupRowNum}:F${groupRowNum}`);
  sheet.mergeCells(`G${groupRowNum}:I${groupRowNum}`);
  sheet.mergeCells(`J${groupRowNum}:L${groupRowNum}`);
  sheet.mergeCells(`M${groupRowNum}:O${groupRowNum}`);

  const groupRow = sheet.getRow(groupRowNum);
  groupRow.getCell(1).value = '№';
  groupRow.getCell(2).value = 'Mijoz nomi';
  groupRow.getCell(3).value = 'Hozirgi qarzi\n(USD)';
  groupRow.getCell(4).value = 'Umumiy 30 kunlik reja';
  groupRow.getCell(7).value = `1-chi 10 kunlik\n(${params.d1Range})`;
  groupRow.getCell(10).value = `2-chi 10 kunlik\n(${params.d2Range})`;
  groupRow.getCell(13).value = `3-chi 10 kunlik\n(${params.d3Range})`;
  groupRow.height = 28;

  const subRow = sheet.getRow(subRowNum);
  const subHeaders = [
    '', '', '',
    'Reja (USD)', 'Tushgan (USD)', 'Foiz (%)',
    'Reja (USD)', 'Tushgan (USD)', 'Foiz (%)',
    'Reja (USD)', 'Tushgan (USD)', 'Foiz (%)',
    'Reja (USD)', 'Tushgan (USD)', 'Foiz (%)',
  ];
  for (let c = 4; c <= totalCols; c++) {
    subRow.getCell(c).value = subHeaders[c - 1];
  }
  subRow.height = 24;

  for (let c = 1; c <= totalCols; c++) {
    const gCell = groupRow.getCell(c);
    const sCell = subRow.getCell(c);

    let gFill = 'FF1E293B';
    let sFill = 'FF334155';
    if (c >= 4 && c <= 6) {
      gFill = 'FF9F1239';
      sFill = 'FFBE123C';
    } else if (c >= 7 && c <= 9) {
      gFill = 'FF3730A3';
      sFill = 'FF4338CA';
    } else if (c >= 10 && c <= 12) {
      gFill = 'FF1D4ED8';
      sFill = 'FF2563EB';
    } else if (c >= 13 && c <= 15) {
      gFill = 'FF0F766E';
      sFill = 'FF0D9488';
    }

    gCell.font = { name: 'Arial', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
    gCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: gFill } };
    gCell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    gCell.border = ALL_THIN_BORDERS;

    sCell.font = { name: 'Arial', size: 9.5, bold: true, color: { argb: 'FFFFFFFF' } };
    sCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: sFill } };
    sCell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    sCell.border = ALL_THIN_BORDERS;
  }

  // Client Rows (starting at row 7)
  const firstDataRowNum = 7;
  params.clients.forEach((cl, idx) => {
    const rNum = firstDataRowNum + idx;
    const row = sheet.getRow(rNum);

    const d1Val = cl.decade1 && cl.decade1 > 0 ? round2(cl.decade1) : null;
    const d2Val = cl.decade2 && cl.decade2 > 0 ? round2(cl.decade2) : null;
    const d3Val = cl.decade3 && cl.decade3 > 0 ? round2(cl.decade3) : null;
    const initTotal = round2((d1Val || 0) + (d2Val || 0) + (d3Val || 0));

    row.getCell(1).value = idx + 1;
    row.getCell(2).value = cl.clientName;
    row.getCell(3).value = round2(Math.max(0, cl.currentDebt || 0));
    // Live formula so Umumiy 30 kunlik Reja (USD) updates automatically in Excel
    row.getCell(4).value = {
      formula: `G${rNum}+J${rNum}+M${rNum}`,
      result: initTotal > 0 ? initTotal : 0,
    };
    row.getCell(5).value = null;
    row.getCell(6).value = null;
    row.getCell(7).value = d1Val;
    row.getCell(8).value = null;
    row.getCell(9).value = null;
    row.getCell(10).value = d2Val;
    row.getCell(11).value = null;
    row.getCell(12).value = null;
    row.getCell(13).value = d3Val;
    row.getCell(14).value = null;
    row.getCell(15).value = null;
    row.height = 22;

    const isOdd = idx % 2 === 1;
    for (let c = 1; c <= totalCols; c++) {
      const cell = row.getCell(c);
      cell.border = ALL_THIN_BORDERS;

      const isEditableTargetCol = c === 7 || c === 10 || c === 13;
      const isTotalTargetCol = c === 4;
      const isMutedCol = c === 5 || c === 6 || c === 8 || c === 9 || c === 11 || c === 12 || c === 14 || c === 15;

      let fillHex = isOdd ? 'FFF8FAFC' : 'FFFFFFFF';
      if (isEditableTargetCol) fillHex = 'FFFEF9C3'; // Soft yellow editable cell
      else if (isTotalTargetCol) fillHex = 'FFFFF1F2'; // Soft rose auto-sum cell
      else if (isMutedCol) fillHex = 'FFF1F5F9';

      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fillHex } };
      cell.font = {
        name: 'Arial',
        size: 10,
        bold: c === 2 || isTotalTargetCol || isEditableTargetCol,
        color: {
          argb: c === 3 ? 'FF9F1239' : isMutedCol ? 'FF94A3B8' : 'FF0F172A',
        },
      };

      if (c === 1) {
        cell.alignment = { horizontal: 'center', vertical: 'middle' };
      } else if (c === 2) {
        cell.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
      } else if (c === 3 || isTotalTargetCol || isEditableTargetCol) {
        cell.alignment = { horizontal: 'right', vertical: 'middle' };
        cell.numFmt = '#,##0.00';
      } else {
        cell.alignment = { horizontal: 'center', vertical: 'middle' };
      }
    }
  });

  // Grand Total Row with SUM formulas
  const totalRowNum = firstDataRowNum + params.clients.length;
  const lastDataRowNum = Math.max(firstDataRowNum, totalRowNum - 1);
  const totalRow = sheet.getRow(totalRowNum);
  sheet.mergeCells(`A${totalRowNum}:B${totalRowNum}`);
  totalRow.getCell(1).value = `JAMI (${params.clients.length} ta mijoz)`;
  if (params.clients.length > 0) {
    totalRow.getCell(3).value = { formula: `SUM(C${firstDataRowNum}:C${lastDataRowNum})` };
    totalRow.getCell(4).value = { formula: `SUM(D${firstDataRowNum}:D${lastDataRowNum})` };
    totalRow.getCell(7).value = { formula: `SUM(G${firstDataRowNum}:G${lastDataRowNum})` };
    totalRow.getCell(10).value = { formula: `SUM(J${firstDataRowNum}:J${lastDataRowNum})` };
    totalRow.getCell(13).value = { formula: `SUM(M${firstDataRowNum}:M${lastDataRowNum})` };
  }
  totalRow.height = 26;

  for (let c = 1; c <= totalCols; c++) {
    const cell = totalRow.getCell(c);
    cell.border = TOTAL_ROW_BORDERS;
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCFCE7' } };
    cell.font = {
      name: 'Arial',
      size: 10.5,
      bold: true,
      color: { argb: c === 3 ? 'FF9F1239' : 'FF064E3B' },
    };
    if (c <= 2) {
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
    } else if (c === 3 || c === 4 || c === 7 || c === 10 || c === 13) {
      cell.alignment = { horizontal: 'right', vertical: 'middle' };
      cell.numFmt = '#,##0.00';
    } else {
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
    }
  }

  const safeStart = (params.startDate || new Date().toISOString().slice(0, 10)).replace(/[^0-9-]/g, '');
  const safeEnd = (params.endDate || '').replace(/[^0-9-]/g, '');
  await downloadWorkbook(
    workbook,
    `1_Oylik_Qarz_Rejasi_SHABLON_${safeStart}${safeEnd ? `_${safeEnd}` : ''}.xlsx`
  );
}

/**
 * ExcelJS katak qiymatini xavfsiz o'qish (formula, richText, primitive)
 */
function extractCellValue(cell: ExcelJS.Cell): {
  raw: unknown;
  isFormula: boolean;
} {
  const val = cell.value;
  if (val === null || val === undefined) {
    return { raw: null, isFormula: false };
  }
  if (typeof val === 'object') {
    if ('formula' in val || 'sharedFormula' in val) {
      const fVal = val as ExcelJS.CellFormulaValue;
      return { raw: fVal.result ?? null, isFormula: true };
    }
    if ('richText' in val && Array.isArray((val as ExcelJS.CellRichTextValue).richText)) {
      const text = (val as ExcelJS.CellRichTextValue).richText.map((rt) => rt.text).join('');
      return { raw: text, isFormula: false };
    }
    if ('text' in val && typeof (val as { text: unknown }).text === 'string') {
      return { raw: (val as { text: string }).text, isFormula: false };
    }
    if ('error' in val) {
      return { raw: '__EXCEL_ERROR__', isFormula: true };
    }
  }
  return { raw: val, isFormula: false };
}

function parseUsdNumericCell(raw: unknown): {
  empty: boolean;
  valid: boolean;
  value: number;
} {
  if (raw === null || raw === undefined) {
    return { empty: true, valid: true, value: 0 };
  }
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < 0) {
      return { empty: false, valid: false, value: 0 };
    }
    return { empty: false, valid: true, value: round2(raw) };
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed === '' || trimmed === '-') {
      return { empty: true, valid: true, value: 0 };
    }
    if (trimmed === '__EXCEL_ERROR__') {
      return { empty: false, valid: false, value: 0 };
    }
    // Remove whitespace thousands separators and optional USD / $ symbols
    let cleaned = trimmed.replace(/\s+/g, '').replace(/(?:\$|usd)$/i, '').replace(/^\$/, '');
    // Handle comma as decimal separator if there is no dot and single comma with 1-2 decimals
    if (!cleaned.includes('.') && /^[\d]+,\d{1,2}$/.test(cleaned)) {
      cleaned = cleaned.replace(',', '.');
    } else {
      // Remove thousands commas like 1,250.50
      cleaned = cleaned.replace(/,/g, '');
    }
    if (!/^\d+(?:\.\d+)?$/.test(cleaned)) {
      return { empty: false, valid: false, value: 0 };
    }
    const num = Number(cleaned);
    if (!Number.isFinite(num) || num < 0) {
      return { empty: false, valid: false, value: 0 };
    }
    return { empty: false, valid: true, value: round2(num) };
  }
  return { empty: false, valid: false, value: 0 };
}

const normalizeName = (s: string): string =>
  s
    .trim()
    .toLowerCase()
    .replace(/[`'’‘ʻʼ]/g, "'")
    .replace(/[^\p{L}\p{N}'\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const CODE_TOKEN_REGEX =
  /(?:^|[\s(\[.,;:/_–—-])([KkКк]\s*-?\s*\d{1,6})(?=$|[\s)\],.;:/_–—-])/g;

const extractAllCodeTokens = (s?: string | null): string[] => {
  if (!s) return [];
  const codes = new Set<string>();
  const regex = new RegExp(CODE_TOKEN_REGEX.source, 'g');
  let m: RegExpExecArray | null;
  while ((m = regex.exec(s)) !== null) {
    if (m[1]) {
      const norm = normalizeClientCodeKey(m[1]);
      if (norm) codes.add(norm);
    }
  }
  return Array.from(codes);
};

const extractCodeToken = (s: string): string => {
  const tokens = extractAllCodeTokens(s);
  return tokens[0] || '';
};

const getClientNormalizedCodes = (c: Client): string[] => {
  const codes = new Set<string>(extractNormalizedClientCodes(c));
  extractAllCodeTokens(c.clientCode).forEach((code) => codes.add(code));
  extractAllCodeTokens(c.name).forEach((code) => codes.add(code));
  extractAllCodeTokens(c.region).forEach((code) => codes.add(code));
  return Array.from(codes);
};

const levenshteinDistance = (a: string, b: string): number => {
  if (a === b) return 0;
  const la = a.length;
  const lb = b.length;
  if (la === 0) return lb;
  if (lb === 0) return la;
  const prev = new Array<number>(lb + 1);
  const curr = new Array<number>(lb + 1);
  for (let j = 0; j <= lb; j++) prev[j] = j;
  for (let i = 1; i <= la; i++) {
    curr[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= lb; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= lb; j++) prev[j] = curr[j];
  }
  return prev[lb];
};

const stringSimilarity = (a: string, b: string): number => {
  if (!a && !b) return 1;
  if (!a || !b) return 0;
  if (a === b) return 1;
  const maxLen = Math.max(a.length, b.length);
  return 1 - levenshteinDistance(a, b) / maxLen;
};

/**
 * Word-order-agnostic similarity between two client names (returns 0..1).
 * Handles reordered words ("Olimov Anvar" vs "Anvar Olimov") and typos up to 90%+ threshold.
 */
const computeClientNameSimilarity = (
  rawExcel: string,
  rawDb: string,
  dbCodesOverride?: string[]
): number => {
  // Never cross-match two clients that explicitly have different K-codes (e.g. K013 vs K014)
  const excelCodes = extractAllCodeTokens(rawExcel);
  const dbCodes = dbCodesOverride ?? extractAllCodeTokens(rawDb);
  if (
    excelCodes.length > 0 &&
    dbCodes.length > 0 &&
    !excelCodes.some((ec) => dbCodes.includes(ec))
  ) {
    return 0;
  }

  const a = normalizeName(rawExcel);
  const b = normalizeName(rawDb);
  if (!a || !b) return 0;
  if (a === b) return 1;

  // 1. Direct character similarity
  let best = stringSimilarity(a, b);

  // 2. Sorted-tokens similarity (handles any permutation of words)
  const tokensA = a.split(' ').filter(Boolean);
  const tokensB = b.split(' ').filter(Boolean);
  const sortedA = [...tokensA].sort().join(' ');
  const sortedB = [...tokensB].sort().join(' ');
  best = Math.max(best, stringSimilarity(sortedA, sortedB));

  // 3. Optimal greedy 1-to-1 token pairing (handles BOTH reordered words AND minor typos in tokens)
  if (tokensA.length > 0 && tokensB.length > 0) {
    const usedB = new Set<number>();
    let matchedWeight = 0;
    const totalCharsA = tokensA.reduce((s, t) => s + t.length, 0);
    const totalCharsB = tokensB.reduce((s, t) => s + t.length, 0);
    const denom = Math.max(totalCharsA, totalCharsB, 1);

    // Pair longest tokens first for greedy accuracy
    const indexedA = tokensA
      .map((t, idx) => ({ t, idx }))
      .sort((x, y) => y.t.length - x.t.length);

    for (const { t: tokA } of indexedA) {
      let bestIdx = -1;
      let bestTokSim = 0;
      for (let j = 0; j < tokensB.length; j++) {
        if (usedB.has(j)) continue;
        const sim = stringSimilarity(tokA, tokensB[j]);
        if (sim > bestTokSim) {
          bestTokSim = sim;
          bestIdx = j;
        }
      }
      if (bestIdx !== -1 && bestTokSim > 0) {
        usedB.add(bestIdx);
        const avgLen = (tokA.length + tokensB[bestIdx].length) / 2;
        matchedWeight += bestTokSim * avgLen;
      }
    }
    const tokenPairSim = Math.min(1, matchedWeight / denom);
    best = Math.max(best, tokenPairSim);
  }

  return best;
};

/**
 * To'ldirilgan 1 oylik qarz rejasi Excel (.xlsx) faylini o'qish,
 * raqamligi, qiymat borligi va hozirgi qarz chegarasini tekshirib,
 * bo'sh qatorlarni avtomatik o'tkazib yuborish
 * (Mijoz nomlari 90%+ o'xshash bo'lsa, so'zlar tartibi o'zgargan bo'lsa ham moslashtiriladi)
 */
export async function parseMonthlyDebtPlanExcel(
  file: File,
  allClients: Client[],
  clientMaxDebts?: Record<string, number>
): Promise<ParseDebtPlanExcelResult> {
  const errors: string[] = [];
  const validRows: ParsedDebtPlanRow[] = [];
  let skippedEmptyCount = 0;

  try {
    const workbook = new ExcelJS.Workbook();
    const arrayBuffer = await file.arrayBuffer();
    await workbook.xlsx.load(arrayBuffer);

    const sheet = workbook.worksheets[0];
    if (!sheet) {
      return {
        validRows: [],
        skippedEmptyCount: 0,
        errors: ["Excel faylda ishchi varaq (sheet) topilmadi."],
      };
    }

    // Locate header row containing "Mijoz nomi" (and optionally a separate "Kod" column)
    let headerRowNum = -1;
    let nameCol = -1;
    let codeCol = -1;
    for (let r = 1; r <= Math.min(30, sheet.rowCount); r++) {
      const row = sheet.getRow(r);
      let foundNameCol = -1;
      let foundCodeCol = -1;
      for (let c = 1; c <= Math.min(12, sheet.columnCount); c++) {
        const text = String(extractCellValue(row.getCell(c)).raw ?? '')
          .trim()
          .toLowerCase();
        if (foundNameCol === -1 && (text === 'mijoz nomi' || text.includes('mijoz nomi'))) {
          foundNameCol = c;
        }
        if (
          foundCodeCol === -1 &&
          (text === 'kod' ||
            text === 'kodi' ||
            text.includes('klient kodi') ||
            text.includes('mijoz kodi') ||
            text.includes('hudud / kod'))
        ) {
          foundCodeCol = c;
        }
      }
      if (foundNameCol !== -1) {
        headerRowNum = r;
        nameCol = foundNameCol;
        codeCol = foundCodeCol;
        break;
      }
      if (headerRowNum === -1 && foundCodeCol !== -1) {
        headerRowNum = r;
        codeCol = foundCodeCol;
      }
    }

    if (headerRowNum === -1) {
      return {
        validRows: [],
        skippedEmptyCount: 0,
        errors: [
          "Fayl formati noto'g'ri: 'Mijoz nomi' yoki 'Kod' ustuni topilmadi. Iltimos, tizimdan yuklab olingan Excel shablonidan foydalaning.",
        ],
      };
    }

    // Check sub-header row right beneath headerRowNum to dynamically locate all 4 "Reja (USD)" columns
    const subHeaderRowNum = headerRowNum + 1;
    const subRow = sheet.getRow(subHeaderRowNum);
    const rejaCols: number[] = [];
    const scanStartCol = Math.max(nameCol, codeCol, 1) + 1;
    for (let c = scanStartCol; c <= Math.min(25, sheet.columnCount + 2); c++) {
      const text = String(extractCellValue(subRow.getCell(c)).raw ?? '')
        .trim()
        .toLowerCase();
      if (text.includes('reja') && text.includes('usd')) {
        rejaCols.push(c);
      }
    }

    // Fallback to standard 15-col layout if sub-headers matched < 4
    const totalCol = rejaCols[0] ?? 4;
    const d1Col = rejaCols[1] ?? 7;
    const d2Col = rejaCols[2] ?? 10;
    const d3Col = rejaCols[3] ?? 13;

    const firstDataRowNum = subHeaderRowNum + 1;

    // Index clients by normalized code, exact normalized name, and sorted tokens
    const clientsByCode = new Map<string, Client[]>();
    const clientCodesMap = new Map<string, string[]>();
    const clientByNormName = new Map<string, Client>();
    const clientBySortedTokens = new Map<string, Client>();

    const registerCode = (code: string, client: Client) => {
      if (!code) return;
      const list = clientsByCode.get(code);
      if (list) {
        if (!list.some((existing) => existing.id === client.id)) {
          list.push(client);
        }
      } else {
        clientsByCode.set(code, [client]);
      }
    };

    allClients.forEach((c) => {
      const codes = getClientNormalizedCodes(c);
      clientCodesMap.set(c.id, codes);
      codes.forEach((code) => registerCode(code, c));

      if (c.clientCode) {
        const exactCodeKey = normalizeClientCodeKey(c.clientCode);
        if (exactCodeKey) registerCode(exactCodeKey, c);
      }

      const norm = normalizeName(c.name);
      if (norm) {
        clientByNormName.set(norm, c);
        const sortedKey = norm.split(' ').filter(Boolean).sort().join(' ');
        if (sortedKey && !clientBySortedTokens.has(sortedKey)) {
          clientBySortedTokens.set(sortedKey, c);
        }
      }
    });

    const pickBestCodeCandidate = (candidates: Client[], excelName: string): Client => {
      if (candidates.length === 1) return candidates[0];
      let best = candidates[0];
      let bestScore = -1;
      for (const candidate of candidates) {
        const sim = excelName ? computeClientNameSimilarity(excelName, candidate.name, []) : 0;
        const debtBonus = (candidate.currentDebt || 0) > 0 ? 0.01 : 0;
        const totalScore = sim + debtBonus;
        if (totalScore > bestScore) {
          bestScore = totalScore;
          best = candidate;
        }
      }
      return best;
    };

    const findBestMatchingClient = (
      excelName: string,
      excelCodeCell?: string,
      firstColRaw?: string
    ): Client | undefined => {
      // 0. Direct client code match (e.g. k111 / K111 / K-111 / К111) — works regardless of name similarity
      const candidateCodes: string[] = [];
      const pushCode = (code: string) => {
        if (code && !candidateCodes.includes(code)) candidateCodes.push(code);
      };

      if (excelCodeCell) {
        extractAllCodeTokens(excelCodeCell).forEach(pushCode);
        pushCode(normalizeClientCodeKey(excelCodeCell));
      }
      if (excelName) {
        extractAllCodeTokens(excelName).forEach(pushCode);
        // Also support standalone exact clientCode values (even non-K codes like "M05")
        if (!/\s/.test(excelName.trim())) {
          pushCode(normalizeClientCodeKey(excelName));
        }
      }
      if (firstColRaw) {
        extractAllCodeTokens(firstColRaw).forEach(pushCode);
      }

      for (const code of candidateCodes) {
        const matchedByCode = clientsByCode.get(code);
        if (matchedByCode && matchedByCode.length > 0) {
          return pickBestCodeCandidate(matchedByCode, excelName);
        }
      }

      const norm = normalizeName(excelName);
      if (!norm) return undefined;

      const excelKCode = extractCodeToken(excelName);

      // 1. Exact normalized match
      const exact = clientByNormName.get(norm);
      if (exact) return exact;

      // 2. Exact word-order-independent match (100% same words in any order)
      const sortedKey = norm.split(' ').filter(Boolean).sort().join(' ');
      const sortedExact = clientBySortedTokens.get(sortedKey);
      if (sortedExact) {
        const dbCodes = clientCodesMap.get(sortedExact.id) || [];
        if (!excelKCode || dbCodes.length === 0 || dbCodes.includes(excelKCode)) {
          return sortedExact;
        }
      }

      // 3. Fuzzy >= 90% similarity (including word-order changes & minor typos)
      let bestClient: Client | undefined;
      let bestScore = 0;
      for (let i = 0; i < allClients.length; i++) {
        const candidate = allClients[i];
        const dbCodes = clientCodesMap.get(candidate.id) || [];
        const score = computeClientNameSimilarity(excelName, candidate.name, dbCodes);
        if (score >= 0.9 && score > bestScore) {
          bestScore = score;
          bestClient = candidate;
        }
      }
      return bestClient;
    };

    const seenClientIds = new Set<string>();

    for (let r = firstDataRowNum; r <= sheet.rowCount; r++) {
      const row = sheet.getRow(r);
      const rawName =
        nameCol > 0 ? String(extractCellValue(row.getCell(nameCol)).raw ?? '').trim() : '';
      const rawCode =
        codeCol > 0 ? String(extractCellValue(row.getCell(codeCol)).raw ?? '').trim() : '';
      const firstColRaw = String(extractCellValue(row.getCell(1)).raw ?? '').trim();
      const firstColText = firstColRaw.toLowerCase();
      const rowLabel = rawName || rawCode;

      // Stop at JAMI total row
      if (
        firstColText.startsWith('jami') ||
        rawName.toLowerCase().startsWith('jami') ||
        rawCode.toLowerCase().startsWith('jami')
      ) {
        break;
      }

      if (!rowLabel) {
        continue;
      }

      const totExtract = extractCellValue(row.getCell(totalCol));
      const d1Extract = extractCellValue(row.getCell(d1Col));
      const d2Extract = extractCellValue(row.getCell(d2Col));
      const d3Extract = extractCellValue(row.getCell(d3Col));

      const totParsed = parseUsdNumericCell(totExtract.raw);
      const d1Parsed = parseUsdNumericCell(d1Extract.raw);
      const d2Parsed = parseUsdNumericCell(d2Extract.raw);
      const d3Parsed = parseUsdNumericCell(d3Extract.raw);

      // Check if all 3 decades are empty/0 AND total is empty/0 (or formula returning 0/null)
      const allDecadesZeroOrEmpty =
        (d1Parsed.empty || (d1Parsed.valid && d1Parsed.value === 0)) &&
        (d2Parsed.empty || (d2Parsed.valid && d2Parsed.value === 0)) &&
        (d3Parsed.empty || (d3Parsed.valid && d3Parsed.value === 0));
      const totalZeroOrEmpty =
        totParsed.empty || (totParsed.valid && totParsed.value === 0);

      if (allDecadesZeroOrEmpty && totalZeroOrEmpty) {
        skippedEmptyCount++;
        continue;
      }

      // Validate numeric correctness for every non-empty target cell
      const rowErrors: string[] = [];
      if (!d1Parsed.valid) {
        rowErrors.push(`1-chi 10 kunlik Reja (USD) katagi raqam emas ("${String(d1Extract.raw)}")`);
      }
      if (!d2Parsed.valid) {
        rowErrors.push(`2-chi 10 kunlik Reja (USD) katagi raqam emas ("${String(d2Extract.raw)}")`);
      }
      if (!d3Parsed.valid) {
        rowErrors.push(`3-chi 10 kunlik Reja (USD) katagi raqam emas ("${String(d3Extract.raw)}")`);
      }
      if (!totExtract.isFormula && !totParsed.valid) {
        rowErrors.push(
          `Umumiy 30 kunlik Reja (USD) katagi raqam emas ("${String(totExtract.raw)}")`
        );
      }

      if (rowErrors.length > 0) {
        errors.push(`${r}-qator (${rowLabel}): ${rowErrors.join('; ')}`);
        continue;
      }

      const matchedClient = findBestMatchingClient(rawName, rawCode, firstColRaw);
      if (!matchedClient) {
        errors.push(
          `${r}-qator: "${rowLabel}" mijoz tizim ro'yxatida topilmadi (mijoz kodi va 90% nom o'xshashligi bo'yicha ham).`
        );
        continue;
      }

      if (seenClientIds.has(matchedClient.id)) {
        errors.push(`${r}-qator (${matchedClient.name}): ushbu mijoz faylda takror kiritilgan.`);
        continue;
      }

      let d1 = d1Parsed.value;
      let d2 = d2Parsed.value;
      let d3 = d3Parsed.value;
      const sumDecades = round2(d1 + d2 + d3);

      let rowTotal = sumDecades;
      if (sumDecades > 0) {
        // If user also manually typed a non-formula static number in Umumiy 30 kunlik that mismatches
        if (
          !totExtract.isFormula &&
          !totParsed.empty &&
          totParsed.value > 0 &&
          Math.abs(totParsed.value - sumDecades) > 0.05
        ) {
          errors.push(
            `${r}-qator (${matchedClient.name}): Umumiy 30 kunlik reja (${totParsed.value} USD) 3 ta 10 kunlik yig'indisiga (${sumDecades} USD) teng emas!`
          );
          continue;
        }
        rowTotal = sumDecades;
      } else if (totParsed.value > 0) {
        // User filled only Umumiy 30 kunlik Reja (USD) without filling the 3 decade columns
        rowTotal = totParsed.value;
        d1 = round2(rowTotal / 3);
        d2 = round2(rowTotal / 3);
        d3 = round2(rowTotal - d1 - d2);
      } else {
        skippedEmptyCount++;
        continue;
      }

      // Enforce cap against effective debt (supports historical debt for past date ranges)
      const rawMaxDebt =
        clientMaxDebts && clientMaxDebts[matchedClient.id] !== undefined
          ? clientMaxDebts[matchedClient.id]
          : matchedClient.currentDebt || 0;
      const maxDebt = round2(Math.max(0, rawMaxDebt));
      if (maxDebt <= 0) {
        errors.push(
          `${r}-qator (${matchedClient.name}): mijozning qarzi 0 USD — qarz undirish rejasiga summa kiritib bo'lmaydi!`
        );
        continue;
      }
      if (rowTotal > maxDebt + 0.01) {
        errors.push(
          `${r}-qator (${matchedClient.name}): jami reja (${rowTotal} USD) qarz chegarasidan (${maxDebt} USD) oshib ketgan!`
        );
        continue;
      }

      seenClientIds.add(matchedClient.id);
      validRows.push({
        clientId: matchedClient.id,
        clientName: matchedClient.name,
        currentDebt: maxDebt,
        targetAmount: round2(d1 + d2 + d3),
        decade1: d1,
        decade2: d2,
        decade3: d3,
      });
    }

    if (errors.length === 0 && validRows.length === 0) {
      errors.push(
        "Excel faylda birorta ham mijoz uchun 0 dan katta raqamli reja topilmadi (barcha qatorlar bo'sh)."
      );
    }

    return {
      validRows,
      skippedEmptyCount,
      errors,
    };
  } catch {
    return {
      validRows: [],
      skippedEmptyCount: 0,
      errors: [
        "Excel (.xlsx) faylni o'qishda xatolik yuz berdi. Fayl buzilmagan va haqiqiy .xlsx formatda ekanligini tekshiring.",
      ],
    };
  }
}

function colNumberToLetter(colNum: number): string {
  let n = colNum;
  let letters = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters || 'A';
}

/**
 * 1 oylik mahsulot berish rejasini mahsulot ustunlari matritsasi ko'rinishida
 * chiroyli dizayn va aniq borderlar bilan .xlsx formatida eksport qilish
 * (10 kunliklarsiz, Hudud/Kod va Telefon ustunlarisiz; Reja va Berildi ham SONIDA ham USD da)
 */
export async function exportMonthlyProductPlanToExcel(
  params: MonthlyProductPlanExportParams
): Promise<void> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Savdo Boshqaruv Tizimi';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet('1 Oylik Mahsulot Rejasi', {
    views: [{ showGridLines: true }],
    pageSetup: {
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      paperSize: 9,
    },
  });

  // Derive distinct product columns (from params.productColumns or from clients' plannedProducts)
  const productCols: MonthlyProductPlanExportColumn[] = [];
  const seenProdKeys = new Set<string>();
  const getProdKey = (wId?: string, name?: string) =>
    wId && wId.trim() ? `wh:${wId.trim()}` : `name:${String(name || '').trim().toLowerCase()}`;

  if (Array.isArray(params.productColumns) && params.productColumns.length > 0) {
    params.productColumns.forEach((pc) => {
      const k = pc.key || getProdKey(pc.warehouseId, pc.productName);
      if (!seenProdKeys.has(k)) {
        seenProdKeys.add(k);
        productCols.push({ ...pc, key: k });
      }
    });
  } else {
    params.clients.forEach((cl) => {
      (cl.plannedProducts || []).forEach((pp) => {
        const k = getProdKey(pp.warehouseId, pp.productName);
        if (!seenProdKeys.has(k)) {
          seenProdKeys.add(k);
          productCols.push({
            key: k,
            warehouseId: pp.warehouseId,
            productName: pp.productName,
            unit: pp.unit || 'dona',
            unitPrice: pp.unitPrice,
          });
        }
      });
    });
  }

  // Static left columns (A..G = 7 cols):
  // A: №, B: Mijozlar ro'yxati, C: Reja (soni), D: Berildi (soni), E: Reja (USD), F: Berildi (USD), G: Foiz (%)
  // Dynamic right columns (8..7+productCols.length): 1 column per product showing planned quantity (dona)
  const staticColsCount = 7;
  const totalCols = Math.max(staticColsCount + productCols.length, 9);
  const lastCol = colNumberToLetter(totalCols);

  const baseWidths = [5, 28, 13, 13, 14, 14, 10];
  baseWidths.forEach((w, idx) => {
    sheet.getColumn(idx + 1).width = w;
  });
  for (let i = 0; i < Math.max(productCols.length, totalCols - staticColsCount); i++) {
    sheet.getColumn(staticColsCount + 1 + i).width = 18;
  }

  const overallTargetQty =
    params.overallTargetQuantity !== undefined
      ? round2(params.overallTargetQuantity)
      : round2(
          params.clients.reduce(
            (s, c) => s + (c.targetQuantity ?? sumItemsQty(c.plannedProducts)),
            0
          )
        );
  const overallDeliveredQty =
    params.overallDeliveredQuantity !== undefined
      ? round2(params.overallDeliveredQuantity)
      : round2(params.clients.reduce((s, c) => s + (c.deliveredQuantity ?? 0), 0));
  const overallRemainingQty =
    params.overallRemainingQuantity !== undefined
      ? round2(params.overallRemainingQuantity)
      : round2(Math.max(0, overallTargetQty - overallDeliveredQty));

  // 1. Title Banner
  sheet.mergeCells(`A1:${lastCol}1`);
  const titleCell = sheet.getCell('A1');
  titleCell.value = `1 OYLIK MAHSULOT BERISH REJASI (${params.startDate} — ${params.endDate})`;
  titleCell.font = { name: 'Arial', size: 13, bold: true, color: { argb: 'FFFFFFFF' } };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF3730A3' } };
  titleCell.alignment = { horizontal: 'center', vertical: 'middle' };
  for (let c = 1; c <= totalCols; c++) {
    sheet.getRow(1).getCell(c).border = ALL_THIN_BORDERS;
  }
  sheet.getRow(1).height = 32;

  // 2. Meta Row
  sheet.mergeCells(`A2:${lastCol}2`);
  const subCell = sheet.getCell('A2');
  const metaParts = [
    `Muddat: ${params.startDate} — ${params.endDate} (${params.totalDays} kun)`,
    `Mijozlar: ${params.clients.length} ta`,
    `Mahsulot turlari: ${productCols.length} xil`,
    `Jami reja: ${overallTargetQty} dona / ${round2(params.overallTarget)} USD`,
    `Berildi: ${overallDeliveredQty} dona / ${round2(params.overallDelivered)} USD (${params.overallPercentage}%)`,
    params.agentLabel ? `Mas'ul: ${params.agentLabel}` : '',
    `Eksport sanasi: ${new Date().toLocaleDateString('uz-UZ')}`,
  ].filter(Boolean);
  subCell.value = metaParts.join('  |  ');
  subCell.font = { name: 'Arial', size: 10, italic: true, color: { argb: 'FF334155' } };
  subCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
  subCell.alignment = { horizontal: 'center', vertical: 'middle' };
  for (let c = 1; c <= totalCols; c++) {
    sheet.getRow(2).getCell(c).border = ALL_THIN_BORDERS;
  }
  sheet.getRow(2).height = 22;

  sheet.getRow(3).height = 8;

  // 3. Summary KPI Section (Rows 4..6, cols A..I)
  sheet.mergeCells('A4:I4');
  const kpiBanner = sheet.getCell('A4');
  kpiBanner.value = "UMUMIY 30 KUNLIK MAHSULOT REJASI KO'RSATKICHLARI (SONI VA USD)";
  kpiBanner.font = { name: 'Arial', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
  kpiBanner.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
  kpiBanner.alignment = { horizontal: 'left', vertical: 'middle', indent: 1 };
  for (let c = 1; c <= 9; c++) {
    sheet.getRow(4).getCell(c).border = ALL_THIN_BORDERS;
  }
  sheet.getRow(4).height = 24;

  sheet.mergeCells('A5:B5');
  sheet.getCell('A5').value = 'Davr';
  sheet.getCell('C5').value = 'Reja (soni)';
  sheet.getCell('D5').value = 'Berildi (soni)';
  sheet.getCell('E5').value = 'Qoldiq (soni)';
  sheet.getCell('F5').value = 'Reja (USD)';
  sheet.getCell('G5').value = 'Berildi (USD)';
  sheet.getCell('H5').value = 'Qoldiq (USD)';
  sheet.getCell('I5').value = 'Bajarilish (%)';
  sheet.getRow(5).height = 24;
  for (let c = 1; c <= 9; c++) {
    const cell = sheet.getRow(5).getCell(c);
    cell.font = { name: 'Arial', size: 9.5, bold: true, color: { argb: 'FF0F172A' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.border = ALL_THIN_BORDERS;
  }

  sheet.mergeCells('A6:B6');
  const kpiRow = sheet.getRow(6);
  kpiRow.getCell(1).value = `30 kunlik reja (${params.startDate} — ${params.endDate})`;
  kpiRow.getCell(3).value = overallTargetQty;
  kpiRow.getCell(4).value = overallDeliveredQty;
  kpiRow.getCell(5).value = overallRemainingQty;
  kpiRow.getCell(6).value = round2(params.overallTarget);
  kpiRow.getCell(7).value = round2(params.overallDelivered);
  kpiRow.getCell(8).value = round2(params.overallRemaining);
  kpiRow.getCell(9).value = params.overallPercentage;
  kpiRow.height = 24;

  for (let c = 1; c <= 9; c++) {
    const cell = kpiRow.getCell(c);
    cell.border = TOTAL_ROW_BORDERS;
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEEF2FF' } };
    cell.font = {
      name: 'Arial',
      size: 10,
      bold: true,
      color: {
        argb:
          c === 4 || c === 7
            ? 'FF047857'
            : c === 5 || c === 8
              ? 'FF4338CA'
              : c === 9 && params.overallPercentage >= 100
                ? 'FF047857'
                : 'FF0F172A',
      },
    };
    if (c === 1) {
      cell.alignment = { horizontal: 'left', vertical: 'middle', indent: 1 };
    } else if (c === 9) {
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
      cell.numFmt = '0.0"%"';
    } else if (c >= 3 && c <= 5) {
      cell.alignment = { horizontal: 'right', vertical: 'middle' };
      cell.numFmt = '#,##0.##';
    } else {
      cell.alignment = { horizontal: 'right', vertical: 'middle' };
      cell.numFmt = '#,##0.00';
    }
  }

  let tableStartRow = 8;
  if (params.notes) {
    sheet.mergeCells(`A8:${lastCol}8`);
    const noteCell = sheet.getCell('A8');
    noteCell.value = `ESLATMA: ${params.notes}`;
    noteCell.font = { name: 'Arial', size: 10, italic: true, color: { argb: 'FF78350F' } };
    noteCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFBEB' } };
    noteCell.alignment = { horizontal: 'left', vertical: 'middle', indent: 1, wrapText: true };
    for (let c = 1; c <= totalCols; c++) {
      sheet.getRow(8).getCell(c).border = ALL_THIN_BORDERS;
    }
    sheet.getRow(8).height = 24;
    tableStartRow = 10;
  }

  // 4. Client Matrix Section Title
  const matrixColsCount = staticColsCount + productCols.length;
  const matrixLastCol = colNumberToLetter(matrixColsCount);

  sheet.mergeCells(`A${tableStartRow}:${matrixLastCol}${tableStartRow}`);
  const secBanner = sheet.getCell(`A${tableStartRow}`);
  secBanner.value = `MIJOZLAR VA MAHSULOTLAR KESIMIDA 1 OYLIK REJA (${params.clients.length} TA MIJOZ, ${productCols.length} XIL MAHSULOT)`;
  secBanner.font = { name: 'Arial', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
  secBanner.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF065F46' } };
  secBanner.alignment = { horizontal: 'left', vertical: 'middle', indent: 1 };
  for (let c = 1; c <= matrixColsCount; c++) {
    sheet.getRow(tableStartRow).getCell(c).border = ALL_THIN_BORDERS;
  }
  sheet.getRow(tableStartRow).height = 26;

  // 5. Two-Row Grouped Table Headers
  const groupRowNum = tableStartRow + 1;
  const subRowNum = tableStartRow + 2;

  sheet.mergeCells(`A${groupRowNum}:A${subRowNum}`);
  sheet.mergeCells(`B${groupRowNum}:B${subRowNum}`);
  sheet.mergeCells(`C${groupRowNum}:G${groupRowNum}`);
  if (productCols.length > 0) {
    const firstProdLetter = colNumberToLetter(staticColsCount + 1);
    const lastProdLetter = colNumberToLetter(matrixColsCount);
    if (productCols.length > 1) {
      sheet.mergeCells(`${firstProdLetter}${groupRowNum}:${lastProdLetter}${groupRowNum}`);
    }
  }

  const groupRow = sheet.getRow(groupRowNum);
  groupRow.getCell(1).value = '№';
  groupRow.getCell(2).value = 'Mijozlar ro‘yxati';
  groupRow.getCell(3).value = '30 kunlik jami reja (Avtomatik)';
  if (productCols.length > 0) {
    groupRow.getCell(staticColsCount + 1).value =
      'Tanlangan mahsulotlar kesimida reja (dona / birlik)';
  }
  groupRow.height = 26;

  const subRow = sheet.getRow(subRowNum);
  subRow.getCell(3).value = 'Reja (soni)';
  subRow.getCell(4).value = 'Berildi (soni)';
  subRow.getCell(5).value = 'Reja (USD)';
  subRow.getCell(6).value = 'Berildi (USD)';
  subRow.getCell(7).value = 'Foiz (%)';
  const whList = params.warehouseProducts || storageService.getWarehouseProducts();
  const variant: ProductNameVariant = params.nameVariant || 'primary';
  productCols.forEach((pc, idx) => {
    const unitTag = pc.unit ? `\n(${pc.unit})` : '';
    const displayProdName = resolveRawProductNameByVariant(
      pc.productName,
      variant,
      whList,
      pc.warehouseId
    );
    subRow.getCell(staticColsCount + 1 + idx).value = `${displayProdName}${unitTag}`;
  });
  subRow.height = 36;

  for (let c = 1; c <= matrixColsCount; c++) {
    const gCell = groupRow.getCell(c);
    const sCell = subRow.getCell(c);

    let gFill = 'FF1E293B';
    let sFill = 'FF334155';
    if (c >= 3 && c <= 7) {
      gFill = 'FF475569';
      sFill = 'FF64748B';
    } else if (c > 7) {
      gFill = 'FF3730A3';
      sFill = 'FF4338CA';
    }

    gCell.font = { name: 'Arial', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
    gCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: gFill } };
    gCell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    gCell.border = ALL_THIN_BORDERS;

    sCell.font = { name: 'Arial', size: 9, bold: true, color: { argb: 'FFFFFFFF' } };
    sCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: sFill } };
    sCell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    sCell.border = ALL_THIN_BORDERS;
  }

  // 6. Client Data Rows
  let sum30TargetQty = 0;
  let sum30DelivQty = 0;
  let sum30Target = 0;
  let sum30Deliv = 0;
  const prodColSums = productCols.map(() => 0);

  const firstDataRowNum = subRowNum + 1;

  params.clients.forEach((cl, idx) => {
    const rNum = firstDataRowNum + idx;
    const row = sheet.getRow(rNum);

    const c30TQty = cl.targetQuantity ?? sumItemsQty(cl.plannedProducts);
    const c30DQty = cl.deliveredQuantity ?? 0;

    sum30TargetQty += c30TQty;
    sum30DelivQty += c30DQty;
    sum30Target += cl.targetAmount || 0;
    sum30Deliv += cl.deliveredAmount || 0;

    // Aggregate client's quantities per product key
    const qtyByProdKey = new Map<string, number>();
    (cl.plannedProducts || []).forEach((pp) => {
      const k = getProdKey(pp.warehouseId, pp.productName);
      qtyByProdKey.set(k, round2((qtyByProdKey.get(k) || 0) + (Number(pp.quantity) || 0)));
    });

    const prodValues = productCols.map((pc, pIdx) => {
      const q = round2(qtyByProdKey.get(pc.key) || 0);
      prodColSums[pIdx] = round2(prodColSums[pIdx] + q);
      return q;
    });

    row.values = [
      idx + 1,
      cl.clientName,
      round2(c30TQty),
      round2(c30DQty),
      round2(cl.targetAmount || 0),
      round2(cl.deliveredAmount || 0),
      cl.percentage || 0,
      ...prodValues,
    ];
    row.height = 22;

    const isOdd = idx % 2 === 1;
    for (let c = 1; c <= matrixColsCount; c++) {
      const cell = row.getCell(c);
      cell.border = ALL_THIN_BORDERS;

      let fillHex = isOdd ? 'FFF8FAFC' : 'FFFFFFFF';
      if (c >= 3 && c <= 7) fillHex = isOdd ? 'FFF1F5F9' : 'FFF8FAFC';
      else if (c > 7) {
        const val = Number(cell.value) || 0;
        fillHex = val > 0 ? 'FFEEF2FF' : isOdd ? 'FFF8FAFC' : 'FFFFFFFF';
      }

      const valNum = Number(cell.value) || 0;
      if (c === 7 && valNum >= 100) fillHex = 'FFDCFCE7';

      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fillHex } };
      cell.font = {
        name: 'Arial',
        size: 10,
        bold: c === 2 || c === 3 || c === 5 || c === 7 || (c > 7 && valNum > 0),
        color: {
          argb:
            c === 4 || c === 6
              ? 'FF047857'
              : c === 7 && valNum >= 100
                ? 'FF065F46'
                : c > 7 && valNum === 0
                  ? 'FF94A3B8'
                  : 'FF0F172A',
        },
      };

      if (c === 1) {
        cell.alignment = { horizontal: 'center', vertical: 'middle' };
      } else if (c === 2) {
        cell.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
      } else if (c === 7) {
        cell.alignment = { horizontal: 'center', vertical: 'middle' };
        cell.numFmt = '0.0"%"';
      } else if (c === 3 || c === 4 || c > 7) {
        cell.alignment = { horizontal: 'right', vertical: 'middle' };
        cell.numFmt = '#,##0.##';
      } else {
        cell.alignment = { horizontal: 'right', vertical: 'middle' };
        cell.numFmt = '#,##0.00';
      }
    }
  });

  // 7. Grand Total Row
  const totalRowNum = firstDataRowNum + params.clients.length;
  const calcPct = (deliv: number, tar: number) =>
    tar > 0 ? Math.min(100, Math.round((deliv / tar) * 1000) / 10) : 0;

  const totalRow = sheet.getRow(totalRowNum);
  totalRow.values = [
    '',
    `JAMI (${params.clients.length} ta mijoz)`,
    round2(sum30TargetQty),
    round2(sum30DelivQty),
    round2(sum30Target),
    round2(sum30Deliv),
    sum30Target > 0 ? calcPct(sum30Deliv, sum30Target) : calcPct(sum30DelivQty, sum30TargetQty),
    ...prodColSums.map((s) => round2(s)),
  ];
  sheet.mergeCells(`A${totalRowNum}:B${totalRowNum}`);
  totalRow.getCell(1).value = `JAMI (${params.clients.length} ta mijoz)`;
  totalRow.height = 28;

  for (let c = 1; c <= matrixColsCount; c++) {
    const cell = totalRow.getCell(c);
    cell.border = TOTAL_ROW_BORDERS;
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE0E7FF' } };
    cell.font = { name: 'Arial', size: 10.5, bold: true, color: { argb: 'FF1E1B4B' } };
    if (c <= 2) {
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
    } else if (c === 7) {
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
      cell.numFmt = '0.0"%"';
    } else if (c === 3 || c === 4 || c > 7) {
      cell.alignment = { horizontal: 'right', vertical: 'middle' };
      cell.numFmt = '#,##0.##';
    } else {
      cell.alignment = { horizontal: 'right', vertical: 'middle' };
      cell.numFmt = '#,##0.00';
    }
  }

  const safeStart = (params.startDate || new Date().toISOString().slice(0, 10)).replace(/[^0-9-]/g, '');
  const safeEnd = (params.endDate || '').replace(/[^0-9-]/g, '');
  await downloadWorkbook(
    workbook,
    `1_Oylik_Mahsulot_Rejasi_${safeStart}${safeEnd ? `_${safeEnd}` : ''}.xlsx`
  );
}
