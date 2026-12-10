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

  const round2 = (n: number) => Math.round(n * 100) / 100;

  const extractChannelAmounts = (item: UzsConversionAnalyticsItem) => {
    let qrUzs = 0;
    let naqdUzs = 0;
    let naqdUsd = 0;
    let bankUzs = 0;

    if (item.methodBreakdowns && item.methodBreakdowns.length > 0) {
      item.methodBreakdowns.forEach((sp) => {
        const m = (sp.method || '').toLowerCase();
        const lbl = (sp.methodLabel || '').toLowerCase();
        const isQr = m.includes('qr') || lbl.includes('qr');
        const isBank = m.includes('bank') || lbl.includes('bank');
        const uzsAmt = sp.isConverted && sp.amountUzs > 0 ? Math.round(sp.amountUzs) : 0;
        const usdAmt = round2(sp.amountUsd || 0);

        if (uzsAmt > 0) {
          if (isQr) qrUzs += uzsAmt;
          else if (isBank) bankUzs += uzsAmt;
          else naqdUzs += uzsAmt;
        } else if (!sp.isConverted && usdAmt > 0) {
          naqdUsd = round2(naqdUsd + usdAmt);
        }
      });
    } else {
      const m = (item.paymentMethod || '').toLowerCase();
      const lbl = (item.paymentMethodLabel || '').toLowerCase();
      const isQr = m.includes('qr') || lbl.includes('qr');
      const isBank = m.includes('bank') || lbl.includes('bank');
      const uzsAmt = item.isConverted && item.amountUzs > 0 ? Math.round(item.amountUzs) : 0;
      const pureUsd = getDirectUsd(item);

      if (uzsAmt > 0) {
        if (isQr) qrUzs += uzsAmt;
        else if (isBank) bankUzs += uzsAmt;
        else naqdUzs += uzsAmt;
      }
      if (pureUsd > 0) {
        naqdUsd = round2(naqdUsd + pureUsd);
      }
    }

    return { qrUzs, naqdUzs, naqdUsd, bankUzs };
  };

  const rowChannels = items.map(extractChannelAmounts);
  const totalQrUzs = rowChannels.reduce((s, c) => s + c.qrUzs, 0);
  const totalNaqdUzs = rowChannels.reduce((s, c) => s + c.naqdUzs, 0);
  const totalNaqdUsd = round2(rowChannels.reduce((s, c) => s + c.naqdUsd, 0));
  const totalBankUzs = rowChannels.reduce((s, c) => s + c.bankUzs, 0);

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
  const totalUsd = round2(items.reduce((s, i) => s + i.amountUsd, 0));
  const convertedUsd = round2(items.reduce((s, i) => s + getConvertedUsd(i), 0));
  const nonConvertedUsd = round2(items.reduce((s, i) => s + getDirectUsd(i), 0));
  const fmtInt = (n: number) => new Intl.NumberFormat('uz-UZ').format(Math.round(n));
  subCell.value = `Davr: ${dateRangeLabel} | Yo'nalish: ${purposeFilterLabel} | QR: ${fmtInt(totalQrUzs)} so'm | Naqd pul so'm: ${fmtInt(totalNaqdUzs)} so'm | Bank: ${fmtInt(totalBankUzs)} so'm | Naqd pul dollar: ${totalNaqdUsd.toLocaleString('uz-UZ')} USD | Jami: ${totalUsd.toLocaleString('uz-UZ')} USD`;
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
    'QR',
    "Naqd pul so'm",
    'Bank',
    'Naqd pul dollar',
    'Kurs',
    'Jami dollar qiymati',
    "Kim qo'shgan va Izoh",
  ];

  const headerRow = sheet.getRow(4);
  headers.forEach((h, idx) => {
    const cell = headerRow.getCell(idx + 1);
    cell.value = h;
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF111827' } };
    let bgColor = 'FFFDE68A'; // Amber-200 default
    if (idx === 5) bgColor = 'FFE0E7FF'; // Indigo-100 for QR
    else if (idx === 6) bgColor = 'FFFEF3C7'; // Amber-100 for Naqd pul so'm
    else if (idx === 7) bgColor = 'FFDBEAFE'; // Blue-100 for Bank
    else if (idx === 8) bgColor = 'FFCCFBF1'; // Teal-100 for Naqd pul dollar
    else if (idx === 10) bgColor = 'FFD1FAE5'; // Emerald-100 for Jami USD
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: bgColor },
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
    { key: 'qr', width: 18 },
    { key: 'naqdUzs', width: 20 },
    { key: 'bank', width: 18 },
    { key: 'naqdUsd', width: 20 },
    { key: 'rate', width: 14 },
    { key: 'usd', width: 18 },
    { key: 'authorNote', width: 38 },
  ];

  items.forEach((item, index) => {
    const ch = rowChannels[index];
    const hasUzs = ch.qrUzs > 0 || ch.naqdUzs > 0 || ch.bankUzs > 0;

    const row = sheet.addRow([
      index + 1,
      formatDate(item.timestamp),
      item.clientName,
      item.clientPhone || '-',
      item.purpose === 'product' ? 'Mahsulot uchun' : "Shunchaki to'lov",
      ch.qrUzs > 0 ? ch.qrUzs : '-',
      ch.naqdUzs > 0 ? ch.naqdUzs : '-',
      ch.bankUzs > 0 ? ch.bankUzs : '-',
      ch.naqdUsd > 0 ? ch.naqdUsd : '-',
      hasUzs && item.exchangeRate > 0 ? item.exchangeRate : '-',
      item.amountUsd,
      `@${item.author}${item.productsSummary ? ` | Mahsulot: ${item.productsSummary}` : ''}${item.note ? ` | Izoh: ${item.note}` : ''}`,
    ]);

    row.height = 22;
    row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
      cell.border = thinBorder;
      cell.font = { name: 'Calibri', size: 10, color: { argb: 'FF111827' } };
      if (colNumber === 1 || colNumber === 2 || colNumber === 4 || colNumber === 5) {
        cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      } else if (colNumber === 6) {
        if (ch.qrUzs > 0) {
          cell.alignment = { vertical: 'middle', horizontal: 'right' };
          cell.numFmt = '#,##0';
          cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF3730A3' } };
        } else {
          cell.alignment = { vertical: 'middle', horizontal: 'center' };
          cell.font = { name: 'Calibri', size: 10, color: { argb: 'FF9CA3AF' } };
        }
      } else if (colNumber === 7) {
        if (ch.naqdUzs > 0) {
          cell.alignment = { vertical: 'middle', horizontal: 'right' };
          cell.numFmt = '#,##0';
          cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF92400E' } };
        } else {
          cell.alignment = { vertical: 'middle', horizontal: 'center' };
          cell.font = { name: 'Calibri', size: 10, color: { argb: 'FF9CA3AF' } };
        }
      } else if (colNumber === 8) {
        if (ch.bankUzs > 0) {
          cell.alignment = { vertical: 'middle', horizontal: 'right' };
          cell.numFmt = '#,##0';
          cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF1D4ED8' } };
        } else {
          cell.alignment = { vertical: 'middle', horizontal: 'center' };
          cell.font = { name: 'Calibri', size: 10, color: { argb: 'FF9CA3AF' } };
        }
      } else if (colNumber === 9) {
        if (ch.naqdUsd > 0) {
          cell.alignment = { vertical: 'middle', horizontal: 'right' };
          cell.numFmt = '#,##0.00';
          cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F766E' } };
        } else {
          cell.alignment = { vertical: 'middle', horizontal: 'center' };
          cell.font = { name: 'Calibri', size: 10, color: { argb: 'FF9CA3AF' } };
        }
      } else if (colNumber === 10) {
        if (hasUzs && item.exchangeRate > 0) {
          cell.alignment = { vertical: 'middle', horizontal: 'right' };
          cell.numFmt = '#,##0';
          cell.font = { name: 'Calibri', size: 10, color: { argb: 'FF374151' } };
        } else {
          cell.alignment = { vertical: 'middle', horizontal: 'center' };
          cell.font = { name: 'Calibri', size: 10, color: { argb: 'FF9CA3AF' } };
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
    totalQrUzs,
    totalNaqdUzs,
    totalBankUzs,
    totalNaqdUsd,
    '-',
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
    if (colNumber === 6 || colNumber === 7 || colNumber === 8) {
      cell.alignment = { vertical: 'middle', horizontal: 'right' };
      cell.numFmt = '#,##0';
    } else if (colNumber === 9 || colNumber === 11) {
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
