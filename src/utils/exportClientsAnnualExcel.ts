import ExcelJS from 'exceljs';
import { Client, FinancialPaymentSplit } from '../types';

export interface ClientMonthlyPaymentDetail {
  id: string;
  timestamp: string;
  kind: 'mahsulot' | 'shunchaki';
  usdAmount: number;
  uzsAmount?: number;
  exchangeRate?: number;
  paymentMethod?: string;
  paymentSplits?: FinancialPaymentSplit[];
  author?: string;
  note?: string;
  productsSummary?: string;
}

export interface ClientMonthlyBalance {
  month: number; // 1 - 12
  monthName: string;
  debt: number;
  advance: number;
  creditProductQty: number;
  creditProductSum: number;
  paidProductQty: number;
  paidProductSum: number;
  plainPaymentSum: number;
  totalPaymentCombined: number;
  paymentDetails?: ClientMonthlyPaymentDetail[];
}

export interface ClientAnnualData {
  client: Client;
  currentDebt: number;
  currentAdvance: number;
  months: ClientMonthlyBalance[];
}

export async function exportClientsAnnualToExcel(
  items: ClientAnnualData[],
  year: number,
  filterTitle = "Barcha mijozlar"
): Promise<void> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Savdo Boshqaruv Tizimi';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet(`Mijozlar Yillik ${year}`, {
    views: [{ showGridLines: true, state: 'frozen', xSplit: 3, ySplit: 4 }],
  });

  const blackBorder: Partial<ExcelJS.Borders> = {
    top: { style: 'thin', color: { argb: 'FF000000' } },
    left: { style: 'thin', color: { argb: 'FF000000' } },
    bottom: { style: 'thin', color: { argb: 'FF000000' } },
    right: { style: 'thin', color: { argb: 'FF000000' } },
  };

  const monthNames = [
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

  // 6 base columns + 12 months * 2 sub-columns (Qarzga mahsulot, Mahsulot + To'lov) = 30 columns
  const totalCols = 6 + 12 * 2;

  // 1. Header Title Row (Row 1)
  sheet.mergeCells(1, 1, 1, totalCols);
  const titleCell = sheet.getCell(1, 1);
  titleCell.value = `MIJOZLARNING ${year}-YIL OYLIK QARZGA MAHSULOT VA UMUMIY TO'LOVLAR TAHLILI HISOBOTI`;
  titleCell.font = { name: 'Arial', size: 13, bold: true, color: { argb: 'FFFFFFFF' } };
  titleCell.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF1E293B' },
  };
  titleCell.alignment = { horizontal: 'center', vertical: 'middle' };
  titleCell.border = blackBorder;
  sheet.getRow(1).height = 30;

  // 2. Subtitle / Filter Row (Row 2)
  sheet.mergeCells(2, 1, 2, totalCols);
  const subCell = sheet.getCell(2, 1);
  subCell.value = `Filtr: ${filterTitle} | Jami mijozlar: ${items.length} ta | Sana: ${new Date().toLocaleDateString('uz-UZ')}`;
  subCell.font = { name: 'Arial', size: 10, italic: true, color: { argb: 'FF334155' } };
  subCell.alignment = { horizontal: 'center', vertical: 'middle' };
  subCell.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FFF1F5F9' },
  };
  subCell.border = blackBorder;
  sheet.getRow(2).height = 20;

  // 3. Set Column Widths (Col 1-3 frozen: №, Mijoz nomi, Hozirgi qarzdorlik)
  sheet.getColumn(1).width = 6; // №
  sheet.getColumn(2).width = 28; // Mijoz nomi
  sheet.getColumn(3).width = 18; // Hozirgi qarzdorlik
  sheet.getColumn(4).width = 16; // Telefon
  sheet.getColumn(5).width = 22; // Viloyat / Tuman
  sheet.getColumn(6).width = 18; // Hozirgi haqdorlik

  for (let m = 0; m < 12; m++) {
    const creditCol = 7 + m * 2;
    const payCol = 8 + m * 2;
    sheet.getColumn(creditCol).width = 17;
    sheet.getColumn(payCol).width = 19;
  }

  // 4. Two-Level Grouped Table Headers (Rows 3 & 4)
  const baseHeaders = [
    { title: '№', col: 1 },
    { title: 'Mijoz nomi', col: 2 },
    { title: 'Hozirgi qarzdorlik', col: 3 },
    { title: 'Telefon', col: 4 },
    { title: 'Viloyat / Tuman', col: 5 },
    { title: 'Hozirgi haqdorlik', col: 6 },
  ];

  baseHeaders.forEach((bh) => {
    sheet.mergeCells(3, bh.col, 4, bh.col);
    const cell = sheet.getCell(3, bh.col);
    cell.value = bh.title;
    cell.font = { name: 'Arial', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF9F1239' },
    };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.border = blackBorder;
    sheet.getCell(4, bh.col).border = blackBorder;
  });

  monthNames.forEach((mName, mIdx) => {
    const startCol = 7 + mIdx * 2;
    const endCol = startCol + 1;

    sheet.mergeCells(3, startCol, 3, endCol);
    const mCell = sheet.getCell(3, startCol);
    mCell.value = `${mName} (${year})`;
    mCell.font = { name: 'Arial', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
    mCell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF881337' },
    };
    mCell.alignment = { horizontal: 'center', vertical: 'middle' };
    mCell.border = blackBorder;
    sheet.getCell(3, endCol).border = blackBorder;

    const creditHeaderCell = sheet.getCell(4, startCol);
    creditHeaderCell.value = 'Qarzga mahsulot ($)';
    creditHeaderCell.font = { name: 'Arial', size: 9, bold: true, color: { argb: 'FF991B1B' } };
    creditHeaderCell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFFEE2E2' },
    };
    creditHeaderCell.alignment = { horizontal: 'center', vertical: 'middle' };
    creditHeaderCell.border = blackBorder;

    const payHeaderCell = sheet.getCell(4, endCol);
    payHeaderCell.value = "Mahsulot + To'lov ($)";
    payHeaderCell.font = { name: 'Arial', size: 9, bold: true, color: { argb: 'FF166534' } };
    payHeaderCell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFDCFCE7' },
    };
    payHeaderCell.alignment = { horizontal: 'center', vertical: 'middle' };
    payHeaderCell.border = blackBorder;
  });

  sheet.getRow(3).height = 24;
  sheet.getRow(4).height = 22;

  // 5. Populate Data Rows (Row 5+)
  let grandTotalCurrentDebt = 0;
  let grandTotalCurrentAdvance = 0;
  const grandMonthlyCredit = new Array(12).fill(0);
  const grandMonthlyPayment = new Array(12).fill(0);

  items.forEach((item, index) => {
    const rowNumber = 5 + index;
    const c = item.client;
    grandTotalCurrentDebt += item.currentDebt;
    grandTotalCurrentAdvance += item.currentAdvance;

    const locationStr = [c.region, c.district].filter(Boolean).join(', ') || c.address || '-';

    const monthPairs: number[] = [];
    item.months.forEach((m, mIdx) => {
      const cSum = m.creditProductSum ?? m.debt ?? 0;
      const pSum = m.totalPaymentCombined ?? m.advance ?? 0;
      grandMonthlyCredit[mIdx] += cSum;
      grandMonthlyPayment[mIdx] += pSum;
      monthPairs.push(cSum > 0 ? Math.round(cSum * 100) / 100 : 0);
      monthPairs.push(pSum > 0 ? Math.round(pSum * 100) / 100 : 0);
    });

    const row = sheet.getRow(rowNumber);
    row.values = [
      index + 1,
      c.name,
      item.currentDebt,
      c.phone,
      locationStr,
      item.currentAdvance,
      ...monthPairs,
    ];

    row.height = 22;

    for (let col = 1; col <= totalCols; col++) {
      const cell = row.getCell(col);
      cell.border = blackBorder;
      cell.font = { name: 'Arial', size: 9 };

      if (index % 2 === 1) {
        cell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: 'FFF9FAFB' },
        };
      }

      if (col === 1 || col === 4) {
        cell.alignment = { horizontal: 'center', vertical: 'middle' };
      } else if (col === 3) {
        cell.alignment = { horizontal: 'right', vertical: 'middle' };
        cell.numFmt = '#,##0.##';
        if (item.currentDebt > 0) {
          cell.font = { name: 'Arial', size: 9, bold: true, color: { argb: 'FFDC2626' } };
        }
      } else if (col === 6) {
        cell.alignment = { horizontal: 'right', vertical: 'middle' };
        cell.numFmt = '#,##0.##';
        if (item.currentAdvance > 0) {
          cell.font = { name: 'Arial', size: 9, bold: true, color: { argb: 'FF16A34A' } };
        }
      } else if (col >= 7) {
        cell.alignment = { horizontal: 'right', vertical: 'middle' };
        cell.numFmt = '#,##0.##';
        const isCreditSubCol = (col - 7) % 2 === 0;
        const val = typeof cell.value === 'number' ? cell.value : 0;
        if (isCreditSubCol && val > 0) {
          cell.font = { name: 'Arial', size: 9, bold: true, color: { argb: 'FFDC2626' } };
        } else if (!isCreditSubCol && val > 0) {
          cell.font = { name: 'Arial', size: 9, bold: true, color: { argb: 'FF16A34A' } };
        } else {
          cell.font = { name: 'Arial', size: 9, color: { argb: 'FF94A3B8' } };
        }
      } else {
        cell.alignment = { horizontal: 'left', vertical: 'middle' };
      }
    }
  });

  // 6. Summary / Total Row
  const totalRowNumber = 5 + items.length;
  const totalRow = sheet.getRow(totalRowNumber);

  const monthlyTotals: number[] = [];
  for (let m = 0; m < 12; m++) {
    monthlyTotals.push(Math.round(grandMonthlyCredit[m] * 100) / 100);
    monthlyTotals.push(Math.round(grandMonthlyPayment[m] * 100) / 100);
  }

  totalRow.values = [
    '',
    'JAMI YILLIK HISOBOT:',
    Math.round(grandTotalCurrentDebt * 100) / 100,
    '',
    '',
    Math.round(grandTotalCurrentAdvance * 100) / 100,
    ...monthlyTotals,
  ];
  totalRow.height = 26;

  sheet.mergeCells(totalRowNumber, 1, totalRowNumber, 2);

  for (let col = 1; col <= totalCols; col++) {
    const cell = totalRow.getCell(col);
    cell.border = blackBorder;
    cell.font = { name: 'Arial', size: 10, bold: true, color: { argb: 'FF000000' } };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFFEE2E2' },
    };

    if (col <= 2) {
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
    } else if (col === 3) {
      cell.alignment = { horizontal: 'right', vertical: 'middle' };
      cell.numFmt = '#,##0.##';
      cell.font = { name: 'Arial', size: 10, bold: true, color: { argb: 'FF991B1B' } };
    } else if (col === 6) {
      cell.alignment = { horizontal: 'right', vertical: 'middle' };
      cell.numFmt = '#,##0.##';
      cell.font = { name: 'Arial', size: 10, bold: true, color: { argb: 'FF166534' } };
    } else if (col >= 7) {
      cell.alignment = { horizontal: 'right', vertical: 'middle' };
      cell.numFmt = '#,##0.##';
    } else {
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
    }
  }

  // 7. Write to buffer and download
  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = window.URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `Mijozlar_Yillik_Tahlil_${year}_${new Date().toISOString().slice(0, 10)}.xlsx`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.URL.revokeObjectURL(url);
}
