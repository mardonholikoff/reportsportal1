import ExcelJS from 'exceljs';

export interface ActionExportItem {
  id: string;
  timestamp: string;
  agentUsername: string;
  agents?: string[];
  clientName: string;
  clientPhone: string;
  clientLocation: string;
  actionDone: string;
  receiptNaqd: number;
  receiptKarta: number;
  receiptBank: number;
  receiptQr: number;
  totalReceipt: number;
  deliveredProductsDesc: string;
  deliveredCreditSum: number;
  deliveredPaidSum: number;
  totalDeliveredSum: number;
  returnedProductsDesc: string;
  returnedCount: number;
  note: string;
  actionCount?: number;
  actionTypeCounts?: {
    total: number;
    visit: number;
    call: number;
    both: number;
  };
  rawItems?: ActionExportItem[];
}

export async function exportAgentActionsToExcel(
  items: ActionExportItem[],
  dateRangeTitle: string,
  filterTitle = "Barcha amallar",
  isConsolidated = false
): Promise<void> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Savdo Boshqaruv Tizimi';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet(isConsolidated ? 'Mijozlar Amallari' : 'Agentlar Amallari', {
    views: [{ showGridLines: true, state: 'frozen', xSplit: 2, ySplit: 3 }],
    properties: {
      outlineProperties: {
        summaryBelow: false,
        summaryRight: false,
      },
    },
  });

  const blackBorder: Partial<ExcelJS.Borders> = {
    top: { style: 'thin', color: { argb: 'FF000000' } },
    left: { style: 'thin', color: { argb: 'FF000000' } },
    bottom: { style: 'thin', color: { argb: 'FF000000' } },
    right: { style: 'thin', color: { argb: 'FF000000' } },
  };

  // Telefon, Viloyat/Tuman va So'nggi amal vaqti ustunlari olib tashlandi -> 12 ta ustun
  const totalCols = 12;

  // 1. Header Title Row (Row 1)
  sheet.mergeCells(1, 1, 1, totalCols);
  const titleCell = sheet.getCell(1, 1);
  titleCell.value = isConsolidated
    ? `MIJOZLAR KESIMIDA JAMLANGAN AMALLAR, TUSHUMLAR VA MAHSULOTLAR HARAKATI HISOBOTI`
    : `AGENTLAR AMALIYOTLARI, TUSHUMLAR VA MAHSULOTLAR HARAKATI HISOBOTI`;
  titleCell.font = { name: 'Arial', size: 13, bold: true, color: { argb: 'FFFFFFFF' } };
  titleCell.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF1E293B' },
  };
  titleCell.alignment = { horizontal: 'center', vertical: 'middle' };
  titleCell.border = blackBorder;
  sheet.getRow(1).height = 30;

  // 2. Subtitle / Filter Row (Row 2) - umumiy amallar soni ko'rsatilmaydi (faqat mijoz yonida)
  sheet.mergeCells(2, 1, 2, totalCols);
  const subCell = sheet.getCell(2, 1);
  const countSummary = isConsolidated
    ? `Mijozlar: ${items.length} ta (Batafsil sanalar uchun "+" tugmasini bosing)`
    : `Tafsilot hisoboti`;
  subCell.value = `Muddat: ${dateRangeTitle} | Amal filtri: ${filterTitle} | ${countSummary} | Sana: ${new Date().toLocaleDateString('uz-UZ')}`;
  subCell.font = { name: 'Arial', size: 10, italic: true, color: { argb: 'FF334155' } };
  subCell.alignment = { horizontal: 'center', vertical: 'middle' };
  subCell.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FFF1F5F9' },
  };
  subCell.border = blackBorder;
  sheet.getRow(2).height = 20;

  // 3. Column Widths (Mijoz oldiga amallar soni va turlari ustuni qo'yildi)
  const headers = [
    { header: '№', width: 7 },
    { header: 'Mijoz nomi', width: 28 },
    { header: isConsolidated ? 'Amallar soni va turlari' : 'Sana & Amal turi', width: 40 },
    { header: isConsolidated ? 'Agent(lar)' : 'Agent', width: 20 },
    { header: 'Tushum: Naqd', width: 15 },
    { header: 'Tushum: Karta / Bank / QR', width: 18 },
    { header: 'Jami Tushum', width: 16 },
    { header: 'Berilgan mahsulotlar', width: 28 },
    { header: 'Berildi: Qarzga', width: 16 },
    { header: 'Berildi: To‘langan', width: 16 },
    { header: 'Qaytgan mahsulotlar', width: 22 },
    { header: 'Izoh', width: 24 },
  ];

  sheet.getRow(3).values = headers.map((h) => h.header);
  sheet.getRow(3).height = 28;

  for (let col = 1; col <= totalCols; col++) {
    sheet.getColumn(col).width = headers[col - 1].width;
    const cell = sheet.getRow(3).getCell(col);
    cell.font = { name: 'Arial', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF9F1239' }, // Rose-800
    };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.border = blackBorder;
  }

  // 4. Data Rows (+ expandable child rows in consolidated mode)
  let grandNaqd = 0;
  let grandNonCash = 0;
  let grandTotalReceipt = 0;
  let grandCreditDeliv = 0;
  let grandPaidDeliv = 0;
  let currentRow = 4;

  const formatActionLabel = (act: string) => {
    if (!act) return '-';
    return act.charAt(0).toUpperCase() + act.slice(1);
  };

  const formatConsolidatedActionSummary = (it: ActionExportItem): string => {
    if (it.actionTypeCounts) {
      const { total, visit, call, both } = it.actionTypeCounts;
      const parts: string[] = [];
      if (visit > 0) parts.push(`${visit} ta Joyiga borildi`);
      if (call > 0) parts.push(`${call} ta Telefon qilindi`);
      if (both > 0) parts.push(`${both} ta Tel + Joyiga borildi`);
      const accounted = visit + call + both;
      if (total > accounted) {
        parts.push(`${total - accounted} ta Boshqa`);
      }
      return parts.length > 0
        ? `${total} ta amal (${parts.join(', ')})`
        : `${total} ta amal`;
    }
    return it.actionCount && it.actionCount > 1 && !it.actionDone.includes('marta')
      ? `${it.actionDone} (${it.actionCount} marta)`
      : it.actionDone;
  };

  items.forEach((item, index) => {
    const rowNumber = currentRow++;
    grandNaqd += item.receiptNaqd;
    const nonCash = item.receiptKarta + item.receiptBank + item.receiptQr;
    grandNonCash += nonCash;
    grandTotalReceipt += item.totalReceipt;
    grandCreditDeliv += item.deliveredCreditSum;
    grandPaidDeliv += item.deliveredPaidSum;

    const formattedTs = item.timestamp ? item.timestamp.replace('T', ' ').slice(0, 16) : '-';
    const actionColValue = isConsolidated
      ? formatConsolidatedActionSummary(item)
      : `${formattedTs} — ${formatActionLabel(item.actionDone)}`;

    const row = sheet.getRow(rowNumber);
    row.values = [
      index + 1,
      item.clientName,
      actionColValue,
      item.agentUsername || '-',
      item.receiptNaqd > 0 ? item.receiptNaqd : 0,
      nonCash > 0 ? nonCash : 0,
      item.totalReceipt > 0 ? item.totalReceipt : 0,
      item.deliveredProductsDesc || '-',
      item.deliveredCreditSum > 0 ? item.deliveredCreditSum : 0,
      item.deliveredPaidSum > 0 ? item.deliveredPaidSum : 0,
      item.returnedProductsDesc || '-',
      item.note || '-',
    ];

    row.height = Math.max(24, Math.ceil(actionColValue.length / 36) * 14 + 8);

    for (let col = 1; col <= totalCols; col++) {
      const cell = row.getCell(col);
      cell.border = blackBorder;
      cell.font = { name: 'Arial', size: 9, bold: col === 2 || col === 3 };

      if (index % 2 === 1) {
        cell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: 'FFF9FAFB' },
        };
      }

      if (col === 1 || col === 4) {
        cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      } else if (col === 5 || col === 6 || col === 7 || col === 9 || col === 10) {
        cell.alignment = { horizontal: 'right', vertical: 'middle' };
        cell.numFmt = '#,##0.##';
        if (col === 7 && item.totalReceipt > 0) {
          cell.font = { name: 'Arial', size: 9, bold: true, color: { argb: 'FF16A34A' } };
        } else if (col === 9 && item.deliveredCreditSum > 0) {
          cell.font = { name: 'Arial', size: 9, bold: true, color: { argb: 'FFDC2626' } };
        }
      } else {
        cell.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
      }
    }

    // Kengaytiriladigan ichki amallar qatorlari (qachon va qaysi amal qilinganini ko'rsatadi)
    if (isConsolidated && item.rawItems && item.rawItems.length > 0) {
      const sortedRaw = [...item.rawItems].sort((a, b) =>
        (b.timestamp || '').localeCompare(a.timestamp || '')
      );

      sortedRaw.forEach((child, cIdx) => {
        const childRowNum = currentRow++;
        const childTs = child.timestamp ? child.timestamp.replace('T', ' ').slice(0, 16) : '-';
        const childNonCash =
          (child.receiptKarta || 0) + (child.receiptBank || 0) + (child.receiptQr || 0);
        const childAgents =
          child.agents && child.agents.length > 0
            ? child.agents.join(', ')
            : child.agentUsername || '-';

        const childRow = sheet.getRow(childRowNum);
        childRow.values = [
          `${index + 1}.${cIdx + 1}`,
          `↳ ${childTs}`,
          `${childTs} — ${formatActionLabel(child.actionDone)}`,
          childAgents,
          child.receiptNaqd > 0 ? child.receiptNaqd : 0,
          childNonCash > 0 ? childNonCash : 0,
          child.totalReceipt > 0 ? child.totalReceipt : 0,
          child.deliveredProductsDesc || '-',
          child.deliveredCreditSum > 0 ? child.deliveredCreditSum : 0,
          child.deliveredPaidSum > 0 ? child.deliveredPaidSum : 0,
          child.returnedProductsDesc || '-',
          child.note || '-',
        ];

        childRow.height = 21;
        childRow.outlineLevel = 1;
        childRow.hidden = true;

        for (let col = 1; col <= totalCols; col++) {
          const cCell = childRow.getCell(col);
          cCell.border = blackBorder;
          cCell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: 'FFEFF6FF' }, // Light blue-50 to distinguish expanded detail rows
          };
          cCell.font = {
            name: 'Arial',
            size: 8.5,
            italic: col === 2,
            color: { argb: 'FF1E293B' },
          };

          if (col === 1 || col === 4) {
            cCell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
          } else if (col === 5 || col === 6 || col === 7 || col === 9 || col === 10) {
            cCell.alignment = { horizontal: 'right', vertical: 'middle' };
            cCell.numFmt = '#,##0.##';
            if (col === 7 && child.totalReceipt > 0) {
              cCell.font = { name: 'Arial', size: 8.5, bold: true, color: { argb: 'FF15803D' } };
            } else if (col === 9 && child.deliveredCreditSum > 0) {
              cCell.font = { name: 'Arial', size: 8.5, bold: true, color: { argb: 'FFB91C1C' } };
            }
          } else {
            cCell.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
          }
        }
      });
    }
  });

  // 5. Total Row
  const totalRowNumber = currentRow;
  const totalRow = sheet.getRow(totalRowNumber);
  const totalCountLabel = isConsolidated ? `${items.length} ta mijoz` : '';

  totalRow.values = [
    '',
    'JAMI:',
    totalCountLabel,
    '',
    grandNaqd,
    grandNonCash,
    grandTotalReceipt,
    '',
    grandCreditDeliv,
    grandPaidDeliv,
    '',
    '',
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

    if (col === 1 || col === 4) {
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
    } else if (col === 5 || col === 6 || col === 7 || col === 9 || col === 10) {
      cell.alignment = { horizontal: 'right', vertical: 'middle' };
      cell.numFmt = '#,##0.##';
    } else {
      cell.alignment = { horizontal: 'left', vertical: 'middle' };
    }
  }

  // 6. Write and trigger download
  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = window.URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = isConsolidated
    ? `Mijozlar_Amallari_Hisoboti_${new Date().toISOString().slice(0, 10)}.xlsx`
    : `Agentlar_Amallari_Hisoboti_${new Date().toISOString().slice(0, 10)}.xlsx`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.URL.revokeObjectURL(url);
}
