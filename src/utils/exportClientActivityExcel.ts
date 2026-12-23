import ExcelJS from 'exceljs';
import { formatDateDMY, formatMoney } from './format';

export interface ClientActivityExportRow {
  clientName: string;
  location?: string;
  currentDebt: number;
  currentAdvance: number;
  lastPaymentDateYmd: string | null;
  daysSinceLastPayment: number | null;
  recipientDisplay: string;
  lastPaymentAmountUsd: number | null;
  lastProductDateYmd?: string | null;
  daysSinceLastProduct?: number | null;
  lastProductAmountUsd?: number | null;
  lastProductQty?: number | null;
}

export async function exportClientActivityToExcel(
  rows: ClientActivityExportRow[],
  filterTitle = 'Barcha mijozlar'
): Promise<void> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Savdo Boshqaruv Tizimi';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet('Mijozlar Faolligi', {
    views: [{ showGridLines: true }],
  });

  const blackBorder: Partial<ExcelJS.Borders> = {
    top: { style: 'thin', color: { argb: 'FF000000' } },
    left: { style: 'thin', color: { argb: 'FF000000' } },
    bottom: { style: 'thin', color: { argb: 'FF000000' } },
    right: { style: 'thin', color: { argb: 'FF000000' } },
  };

  const headers = [
    { header: '№', width: 8 },
    { header: 'Mijoz nomi', width: 38 },
    { header: 'Qarzdorlik / Haqdorlik', width: 26 },
    { header: "Oxirgi to'lov (sanasi, kimga va summasi)", width: 44 },
    { header: 'Oxirgi mahsulot olish (sanasi va summasi)', width: 40 },
  ];

  // 1. Title Row (Row 1)
  sheet.mergeCells('A1:E1');
  const titleCell = sheet.getCell('A1');
  titleCell.value = `9-BLOK: MIJOZLAR FAOLLIGI (${new Date().toLocaleDateString('uz-UZ')})`;
  titleCell.font = { name: 'Arial', size: 13, bold: true, color: { argb: 'FFFFFFFF' } };
  titleCell.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF0F172A' },
  };
  titleCell.alignment = { horizontal: 'center', vertical: 'middle' };
  titleCell.border = blackBorder;
  sheet.getRow(1).height = 28;

  // 2. Subtitle / Filter Row (Row 2)
  sheet.mergeCells('A2:E2');
  const subCell = sheet.getCell('A2');
  subCell.value = `Filtr: ${filterTitle} | Jami mijozlar: ${rows.length} ta`;
  subCell.font = { name: 'Arial', size: 10, italic: true, color: { argb: 'FF334155' } };
  subCell.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FFF1F5F9' },
  };
  subCell.alignment = { horizontal: 'center', vertical: 'middle' };
  subCell.border = blackBorder;
  sheet.getRow(2).height = 20;

  // 3. Headers Row (Row 3)
  sheet.getRow(3).values = headers.map((h) => h.header);
  sheet.getRow(3).height = 26;

  for (let col = 1; col <= headers.length; col++) {
    const cell = sheet.getRow(3).getCell(col);
    cell.font = { name: 'Arial', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF92400E' },
    };
    cell.alignment = {
      horizontal: col === 1 ? 'center' : col === 3 ? 'right' : 'left',
      vertical: 'middle',
      wrapText: true,
    };
    cell.border = blackBorder;
    sheet.getColumn(col).width = headers[col - 1].width;
  }

  // 4. Data Rows
  let totalDebt = 0;
  let totalAdvance = 0;
  let neverPaidCount = 0;
  let neverBoughtCount = 0;

  rows.forEach((item, index) => {
    const rowNumber = 4 + index;
    const debt = Number(item.currentDebt || 0);
    const adv = Number(item.currentAdvance || 0);
    totalDebt += debt;
    totalAdvance += adv;

    const clientText = item.location
      ? `${item.clientName}\n${item.location}`
      : item.clientName;

    const balanceText =
      debt > 0
        ? `Qarzdor: ${formatMoney(debt)}`
        : adv > 0
        ? `Haqdor: ${formatMoney(adv)}`
        : '0 USD';

    let lastPayText = "To'lov qilmagan";
    if (item.lastPaymentDateYmd && item.lastPaymentAmountUsd !== null) {
      const daysLabel =
        item.daysSinceLastPayment === 0
          ? 'Bugun'
          : item.daysSinceLastPayment !== null
          ? `${item.daysSinceLastPayment} kun oldin`
          : '';
      const dateLine = daysLabel
        ? `${formatDateDMY(item.lastPaymentDateYmd)} (${daysLabel})`
        : formatDateDMY(item.lastPaymentDateYmd);
      const recipientLine = `Kimga: ${item.recipientDisplay || "Noma'lum"} | Summa: ${formatMoney(item.lastPaymentAmountUsd)}`;
      lastPayText = `${dateLine}\n${recipientLine}`;
    } else {
      neverPaidCount += 1;
    }

    let lastProdText = 'Mahsulot olmagan';
    const hasProd = Boolean(
      item.lastProductDateYmd &&
        ((item.lastProductAmountUsd !== null && item.lastProductAmountUsd !== undefined) ||
          (item.lastProductQty !== null && item.lastProductQty !== undefined))
    );
    if (hasProd && item.lastProductDateYmd) {
      const pDaysLabel =
        item.daysSinceLastProduct === 0
          ? 'Bugun'
          : item.daysSinceLastProduct !== null && item.daysSinceLastProduct !== undefined
          ? `${item.daysSinceLastProduct} kun oldin`
          : '';
      const pDateLine = pDaysLabel
        ? `${formatDateDMY(item.lastProductDateYmd)} (${pDaysLabel})`
        : formatDateDMY(item.lastProductDateYmd);
      const qtyPart =
        item.lastProductQty && item.lastProductQty > 0 ? `Miqdor: ${item.lastProductQty} ta | ` : '';
      const amtPart = `Summa: ${formatMoney(item.lastProductAmountUsd || 0)}`;
      lastProdText = `${pDateLine}\n${qtyPart}${amtPart}`;
    } else {
      neverBoughtCount += 1;
    }

    const row = sheet.getRow(rowNumber);
    row.values = [index + 1, clientText, balanceText, lastPayText, lastProdText];
    row.height = item.location || item.lastPaymentDateYmd || hasProd ? 32 : 22;

    for (let col = 1; col <= headers.length; col++) {
      const cell = row.getCell(col);
      cell.border = blackBorder;

      if (index % 2 === 1) {
        cell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: 'FFF8FAFC' },
        };
      }

      if (col === 1) {
        cell.font = { name: 'Arial', size: 10, bold: true };
        cell.alignment = { horizontal: 'center', vertical: 'middle' };
      } else if (col === 2) {
        cell.font = { name: 'Arial', size: 10, bold: true, color: { argb: 'FF0F172A' } };
        cell.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
      } else if (col === 3) {
        const balanceColor =
          debt > 0 ? 'FF9F1239' : adv > 0 ? 'FF065F46' : 'FF475569';
        cell.font = { name: 'Arial', size: 10, bold: true, color: { argb: balanceColor } };
        cell.alignment = { horizontal: 'right', vertical: 'middle', wrapText: true };
      } else if (col === 4) {
        const hasPay = Boolean(item.lastPaymentDateYmd && item.lastPaymentAmountUsd !== null);
        cell.font = {
          name: 'Arial',
          size: 10,
          bold: !hasPay,
          color: { argb: hasPay ? 'FF0F172A' : 'FF9F1239' },
        };
        cell.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
      } else {
        cell.font = {
          name: 'Arial',
          size: 10,
          bold: !hasProd,
          color: { argb: hasProd ? 'FF0C4A6E' : 'FF475569' },
        };
        cell.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
      }
    }
  });

  // 5. Summary Row
  const summaryRowNum = 4 + rows.length;
  const summaryRow = sheet.getRow(summaryRowNum);
  const summaryBalance =
    totalDebt > 0 || totalAdvance > 0
      ? `Qarz: ${formatMoney(totalDebt)}${totalAdvance > 0 ? `\nHaq: ${formatMoney(totalAdvance)}` : ''}`
      : '0 USD';
  summaryRow.values = [
    '',
    `JAMI (${rows.length} ta mijoz)`,
    summaryBalance,
    `To'lov qilmagan: ${neverPaidCount} ta`,
    `Mahsulot olmagan: ${neverBoughtCount} ta`,
  ];
  summaryRow.height = totalDebt > 0 && totalAdvance > 0 ? 32 : 24;

  for (let col = 1; col <= headers.length; col++) {
    const cell = summaryRow.getCell(col);
    cell.border = blackBorder;
    cell.font = { name: 'Arial', size: 11, bold: true, color: { argb: 'FF78350F' } };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFFEF3C7' },
    };
    cell.alignment = {
      horizontal: col === 3 ? 'right' : col === 1 ? 'center' : 'left',
      vertical: 'middle',
      wrapText: true,
    };
  }

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Mijozlar_faolligi_9Blok_${new Date().toISOString().slice(0, 10)}.xlsx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
