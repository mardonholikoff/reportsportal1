import ExcelJS from 'exceljs';
import { formatDate } from './format';

export interface UzsConversionMethodBreakdown {
  method: string;
  methodLabel: string;
  amountUzs: number;
  amountUsd: number;
  isConverted: boolean;
}

export interface UzsConversionAnalyticsItem {
  id: string;
  timestamp: string;
  dateStr: string; // YYYY-MM-DD
  clientId: string;
  clientName: string;
  clientPhone: string;
  purpose: 'payment' | 'product'; // 'payment' = Shunchaki to'lov, 'product' = Mahsulot uchun
  purposeLabel: string;
  paymentMethod: string;
  paymentMethodLabel: string;
  isConverted: boolean;
  amountUzs: number;
  exchangeRate: number;
  directUsd: number; // Konvertatsiyasiz (sof) qabul qilingan dollar miqdori
  convertedUsd: number; // So'mdan konvertatsiya qilingan dollar miqdori
  amountUsd: number; // Jami dollar qiymati (convertedUsd + directUsd)
  author: string;
  note: string;
  productsSummary?: string;
  methodBreakdowns?: UzsConversionMethodBreakdown[];
}

export const exportUzsConversionsToExcel = async (
  items: UzsConversionAnalyticsItem[],
  dateRangeLabel: string,
  purposeFilterLabel: string
): Promise<void> => {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Savdo Boshqaruv Tizimi';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet("5-Blok To'lovlar Tahlili", {
    views: [{ state: 'frozen', ySplit: 4 }],
  });

  const thinBorder: Partial<ExcelJS.Borders> = {
    top: { style: 'thin', color: { argb: 'FF000000' } },
    left: { style: 'thin', color: { argb: 'FF000000' } },
    bottom: { style: 'thin', color: { argb: 'FF000000' } },
    right: { style: 'thin', color: { argb: 'FF000000' } },
  };

  const getDirectUsd = (i: UzsConversionAnalyticsItem) =>
    typeof i.directUsd === 'number' ? i.directUsd : !i.isConverted ? i.amountUsd : 0;
  const getConvertedUsd = (i: UzsConversionAnalyticsItem) =>
    typeof i.convertedUsd === 'number' ? i.convertedUsd : i.isConverted ? i.amountUsd : 0;

  // Title Row
  sheet.mergeCells('A1:L1');
  const titleCell = sheet.getCell('A1');
  titleCell.value = "5-BLOK: TO'LOVLAR VA KONVERTATSIYA TAHLILI HISOBOTI";
  titleCell.font = { name: 'Calibri', size: 13, bold: true, color: { argb: 'FFFFFFFF' } };
  titleCell.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF78350F' }, // Amber-900
  };
  titleCell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
  sheet.getRow(1).height = 28;

  // Subtitle Row
  sheet.mergeCells('A2:L2');
  const subCell = sheet.getCell('A2');
  const totalUzs = items.reduce((s, i) => s + (i.isConverted ? i.amountUzs : 0), 0);
  const totalUsd = Math.round(items.reduce((s, i) => s + i.amountUsd, 0) * 100) / 100;
  const convertedUsd =
    Math.round(items.reduce((s, i) => s + getConvertedUsd(i), 0) * 100) / 100;
  const nonConvertedUsd =
    Math.round(items.reduce((s, i) => s + getDirectUsd(i), 0) * 100) / 100;
  subCell.value = `Davr: ${dateRangeLabel} | Yo'nalish: ${purposeFilterLabel} | So'm: ${new Intl.NumberFormat('uz-UZ').format(totalUzs)} so'm (Konvertatsiya bilan: ${convertedUsd.toLocaleString('uz-UZ')} USD) | Dollar (konvertatsiyasiz): ${nonConvertedUsd.toLocaleString('uz-UZ')} USD | Jami: ${totalUsd.toLocaleString('uz-UZ')} USD`;
  subCell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF1F2937' } };
  subCell.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FFFEF3C7' }, // Amber-100
  };
  subCell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
  sheet.getRow(2).height = 24;

  sheet.getRow(3).height = 8;

  // Headers Row (Row 4)
  const headers = [
    '№',
    'Sana va vaqt',
    'Mijoz F.I.Sh.',
    'Telefon',
    "Shunchaki to'lov yoki Mahsulot uchun",
    "To'lov usuli",
    "Konvertatsiya bo'lgan yoki yo'q",
    "Qabul qilingan so'm miqdori",
    'Kurs',
    'Qabul qilingan dollar miqdori (konvertatsiyasiz)',
    'Jami dollar qiymati',
    "Kim qo'shgan va Izoh",
  ];

  const headerRow = sheet.getRow(4);
  headers.forEach((h, idx) => {
    const cell = headerRow.getCell(idx + 1);
    cell.value = h;
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF111827' } };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: idx === 9 ? 'FFCCFBF1' : 'FFFDE68A' }, // Teal-100 for pure USD, Amber-200 for others
    };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = thinBorder;
  });
  headerRow.height = 30;

  // Column widths
  sheet.columns = [
    { key: 'idx', width: 6 },
    { key: 'date', width: 18 },
    { key: 'clientName', width: 28 },
    { key: 'clientPhone', width: 16 },
    { key: 'purpose', width: 22 },
    { key: 'method', width: 22 },
    { key: 'isConverted', width: 22 },
    { key: 'uzs', width: 22 },
    { key: 'rate', width: 15 },
    { key: 'directUsd', width: 22 },
    { key: 'usd', width: 18 },
    { key: 'authorNote', width: 38 },
  ];

  const mixedClientIds = new Set<string>();
  const clientStatus = new Map<string, { conv: boolean; pure: boolean }>();
  items.forEach((it) => {
    if (!it.clientId) return;
    const st = clientStatus.get(it.clientId) || { conv: false, pure: false };
    if (it.isConverted) st.conv = true;
    if (getDirectUsd(it) > 0) st.pure = true;
    clientStatus.set(it.clientId, st);
  });
  clientStatus.forEach((st, cid) => {
    if (st.conv && st.pure) mixedClientIds.add(cid);
  });

  items.forEach((item, index) => {
    const directUsd = getDirectUsd(item);
    const hasMixed =
      (item.isConverted && directUsd > 0) ||
      (item.isConverted && mixedClientIds.has(item.clientId));
    const convText = hasMixed
      ? '+ (sof dollar ham bor)'
      : item.isConverted
      ? '+'
      : '-';

    const row = sheet.addRow([
      index + 1,
      formatDate(item.timestamp),
      item.clientName,
      item.clientPhone || '-',
      item.purpose === 'product' ? 'Mahsulot uchun' : "Shunchaki to'lov",
      item.paymentMethodLabel,
      convText,
      item.isConverted ? item.amountUzs : '-',
      item.isConverted ? item.exchangeRate : '-',
      directUsd > 0 ? directUsd : '-',
      item.amountUsd,
      `@${item.author}${item.productsSummary ? ` | Mahsulot: ${item.productsSummary}` : ''}${item.note ? ` | Izoh: ${item.note}` : ''}`,
    ]);

    row.height = 22;
    row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
      cell.border = thinBorder;
      cell.font = { name: 'Calibri', size: 10, color: { argb: 'FF111827' } };
      if (
        colNumber === 1 ||
        colNumber === 2 ||
        colNumber === 4 ||
        colNumber === 5 ||
        colNumber === 6 ||
        colNumber === 7
      ) {
        cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
        if (colNumber === 7) {
          cell.font = {
            name: 'Calibri',
            size: 11,
            bold: true,
            color: { argb: item.isConverted || hasMixed ? 'FF065F46' : 'FF6B7280' },
          };
        }
      } else if (colNumber === 8 || colNumber === 9) {
        if (item.isConverted) {
          cell.alignment = { vertical: 'middle', horizontal: 'right' };
          cell.numFmt = '#,##0';
          cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF92400E' } };
        } else {
          cell.alignment = { vertical: 'middle', horizontal: 'center' };
          cell.font = { name: 'Calibri', size: 10, color: { argb: 'FF6B7280' } };
        }
      } else if (colNumber === 10) {
        if (directUsd > 0) {
          cell.alignment = { vertical: 'middle', horizontal: 'right' };
          cell.numFmt = '#,##0.00';
          cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F766E' } };
        } else {
          cell.alignment = { vertical: 'middle', horizontal: 'center' };
          cell.font = { name: 'Calibri', size: 10, color: { argb: 'FF6B7280' } };
        }
      } else if (colNumber === 11) {
        cell.alignment = { vertical: 'middle', horizontal: 'right' };
        cell.numFmt = '#,##0.00';
        cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF065F46' } };
      } else {
        cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
      }
    });
  });

  // Totals Footer Row
  const totalRow = sheet.addRow([
    '',
    'JAMI:',
    '',
    '',
    '',
    '',
    '',
    totalUzs,
    '-',
    nonConvertedUsd,
    totalUsd,
    `Konvertatsiya bilan: ${convertedUsd} USD | Konvertatsiyasiz: ${nonConvertedUsd} USD`,
  ]);
  totalRow.height = 25;
  totalRow.eachCell({ includeEmpty: true }, (cell, colNumber) => {
    cell.border = thinBorder;
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFFEF3C7' },
    };
    cell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FF111827' } };
    if (colNumber === 8) {
      cell.alignment = { vertical: 'middle', horizontal: 'right' };
      cell.numFmt = '#,##0';
    } else if (colNumber === 10 || colNumber === 11) {
      cell.alignment = { vertical: 'middle', horizontal: 'right' };
      cell.numFmt = '#,##0.00';
    } else {
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
    }
  });

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const todayStr = new Date().toISOString().slice(0, 10);
  link.href = url;
  link.download = `5-Blok_Tolovlar_${todayStr}.xlsx`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
};
