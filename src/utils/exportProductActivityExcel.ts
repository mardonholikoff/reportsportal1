import ExcelJS from 'exceljs';
import { WarehouseProduct } from '../types';
import { ProductNameVariant, resolveWarehouseProductName } from './productNameVariant';

export interface ProductActivityExportRow {
  product: WarehouseProduct;
  soldPieces: number;
  unitLabel: string;
  currentStockFormatted?: string;
  lastArrivalDate?: string;
}

export async function exportProductActivityToExcel(
  rows: ProductActivityExportRow[],
  filterTitle = 'Barcha vaqt',
  nameVariant: ProductNameVariant = 'primary',
  showUnsoldColumns = false
): Promise<void> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Savdo Boshqaruv Tizimi';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet('Mahsulotlar Faolligi', {
    views: [{ showGridLines: true }],
  });

  const blackBorder: Partial<ExcelJS.Borders> = {
    top: { style: 'thin', color: { argb: 'FF000000' } },
    left: { style: 'thin', color: { argb: 'FF000000' } },
    bottom: { style: 'thin', color: { argb: 'FF000000' } },
    right: { style: 'thin', color: { argb: 'FF000000' } },
  };

  const headers = showUnsoldColumns
    ? [
        { header: '№', width: 8 },
        { header: 'Mahsulot nomi', width: 44 },
        { header: 'Sotilgan miqdori', width: 20 },
        { header: 'Hozirgi qoldiq', width: 24 },
        { header: 'Kelgan sanasi', width: 20 },
      ]
    : [
        { header: '№', width: 8 },
        { header: 'Mahsulot nomi', width: 48 },
        { header: 'Sotilgan miqdori', width: 24 },
      ];

  const lastColLetter = showUnsoldColumns ? 'E' : 'C';
  const totalCols = headers.length;

  // 1. Title Row (Row 1)
  sheet.mergeCells(`A1:${lastColLetter}1`);
  const titleCell = sheet.getCell('A1');
  titleCell.value = `8-BLOK: MAHSULOTLAR FAOLLIGI (${new Date().toLocaleDateString('uz-UZ')})`;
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
  sheet.mergeCells(`A2:${lastColLetter}2`);
  const subCell = sheet.getCell('A2');
  subCell.value = `Filtr: ${filterTitle} | Jami mahsulotlar: ${rows.length} ta`;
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

  for (let col = 1; col <= totalCols; col++) {
    const cell = sheet.getRow(3).getCell(col);
    cell.font = { name: 'Arial', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF065F46' },
    };
    cell.alignment = {
      horizontal: col === 1 || col === 5 ? 'center' : col === 3 || col === 4 ? 'right' : 'left',
      vertical: 'middle',
      wrapText: true,
    };
    cell.border = blackBorder;
    sheet.getColumn(col).width = headers[col - 1].width;
  }

  // 4. Data Rows
  let totalSoldPieces = 0;

  rows.forEach((item, index) => {
    const rowNumber = 4 + index;
    const displayName = resolveWarehouseProductName(item.product, nameVariant, true);
    const sold = Math.round((item.soldPieces || 0) * 100) / 100;
    totalSoldPieces += sold;

    const row = sheet.getRow(rowNumber);
    row.values = showUnsoldColumns
      ? [
          index + 1,
          displayName,
          `${sold} ${item.unitLabel}`,
          item.currentStockFormatted || '-',
          item.lastArrivalDate || '-',
        ]
      : [index + 1, displayName, `${sold} ${item.unitLabel}`];
    row.height = 22;

    for (let col = 1; col <= totalCols; col++) {
      const cell = row.getCell(col);
      cell.border = blackBorder;
      cell.font = {
        name: 'Arial',
        size: 10,
        bold: col === 3 || col === 4,
      };
      if (index % 2 === 1) {
        cell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: 'FFF8FAFC' },
        };
      }
      if (col === 1 || col === 5) {
        cell.alignment = { horizontal: 'center', vertical: 'middle' };
      } else if (col === 3 || col === 4) {
        cell.alignment = { horizontal: 'right', vertical: 'middle' };
      } else {
        cell.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
      }
    }
  });

  // 5. Summary Row
  const summaryRowNum = 4 + rows.length;
  const summaryRow = sheet.getRow(summaryRowNum);
  summaryRow.values = showUnsoldColumns
    ? [
        '',
        `JAMI (${rows.length} ta mahsulot)`,
        `${Math.round(totalSoldPieces * 100) / 100} dona`,
        '',
        '',
      ]
    : [
        '',
        `JAMI (${rows.length} ta mahsulot)`,
        `${Math.round(totalSoldPieces * 100) / 100} dona`,
      ];
  summaryRow.height = 24;

  for (let col = 1; col <= totalCols; col++) {
    const cell = summaryRow.getCell(col);
    cell.border = blackBorder;
    cell.font = { name: 'Arial', size: 11, bold: true, color: { argb: 'FF064E3B' } };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFD1FAE5' },
    };
    cell.alignment = {
      horizontal: col === 3 || col === 4 ? 'right' : col === 5 ? 'center' : 'left',
      vertical: 'middle',
    };
  }

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Mahsulotlar_faolligi_8Blok_${new Date().toISOString().slice(0, 10)}.xlsx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
