import ExcelJS from 'exceljs';
import { WarehouseProduct, WarehouseZakupIntake } from '../types';
import { formatMoney, formatNumber } from './format';
import { ProductNameVariant, resolveRawProductNameByVariant } from './productNameVariant';
import { storageService } from '../services/storage';

export type InflowExportCategory =
  | 'initial'
  | 'restock'
  | 'return_in_warehouse'
  | 'return_not_in_warehouse';

export type InflowExportTab = 'all' | 'initial' | 'restock' | 'returns' | 'zakup';
export type InflowReturnSplitFilter = 'both' | 'in_warehouse' | 'not_in_warehouse';

export interface WarehouseInflowExportItem {
  id: string;
  category: InflowExportCategory;
  dateStr: string;
  productName: string;
  brand: string;
  mark: string;
  pieces: number;
  quantityDisplay: string;
  secondaryDisplay?: string;
  beforePieces?: number;
  afterPieces?: number;
  clientName?: string;
  author: string;
  totalValue?: number;
  note?: string;
  returnSource?: 'given' | 'unlisted';
  supplierName?: string;
  warehouseProductId?: string;
}

export interface ExportWarehouseInflowsOptions {
  activeTab: InflowExportTab;
  returnSplitFilter?: InflowReturnSplitFilter;
  allItems: WarehouseInflowExportItem[];
  initialItems: WarehouseInflowExportItem[];
  restockItems: WarehouseInflowExportItem[];
  returnsInWhItems: WarehouseInflowExportItem[];
  returnsNotInWhItems: WarehouseInflowExportItem[];
  zakupItems?: WarehouseZakupIntake[];
  startDate?: string;
  endDate?: string;
  searchQuery?: string;
  supplierFilter?: string;
  productFilterLabel?: string;
  nameVariant?: ProductNameVariant;
  warehouseProducts?: WarehouseProduct[];
}

const getCategoryLabel = (cat: InflowExportCategory): string => {
  switch (cat) {
    case 'initial':
      return 'Birinchi kirim';
    case 'restock':
      return 'Keyingi kirim';
    case 'return_in_warehouse':
      return 'Qaytish (Omborda bor)';
    case 'return_not_in_warehouse':
      return "Qaytish (Omborda yo'q)";
  }
};

const blackThinBorder: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FF000000' } },
  left: { style: 'thin', color: { argb: 'FF000000' } },
  bottom: { style: 'thin', color: { argb: 'FF000000' } },
  right: { style: 'thin', color: { argb: 'FF000000' } },
};

const blackHeaderBorder: Partial<ExcelJS.Borders> = {
  top: { style: 'medium', color: { argb: 'FF000000' } },
  left: { style: 'thin', color: { argb: 'FF000000' } },
  bottom: { style: 'medium', color: { argb: 'FF000000' } },
  right: { style: 'thin', color: { argb: 'FF000000' } },
};

const blackTotalBorder: Partial<ExcelJS.Borders> = {
  top: { style: 'medium', color: { argb: 'FF000000' } },
  left: { style: 'thin', color: { argb: 'FF000000' } },
  bottom: { style: 'double', color: { argb: 'FF000000' } },
  right: { style: 'thin', color: { argb: 'FF000000' } },
};

interface ColumnSpec {
  key: string;
  header: string;
  width: number;
  align: 'left' | 'center' | 'right';
  numFmt?: string;
}

function addStyledSheet(
  workbook: ExcelJS.Workbook,
  sheetName: string,
  title: string,
  subtitle: string,
  columns: ColumnSpec[],
  rowsData: Array<Record<string, string | number>>,
  totalsData: Record<string, string | number>,
  accentHeaderBg = 'FF1E293B',
  accentTotalBg = 'FFF1F5F9'
): void {
  const worksheet = workbook.addWorksheet(sheetName.slice(0, 31), {
    views: [{ state: 'frozen', ySplit: 4, showGridLines: true }],
  });

  worksheet.columns = columns.map((c) => ({ key: c.key, width: c.width }));
  const lastColLetter = worksheet.getColumn(columns.length).letter;

  // Row 1: Title
  const titleRow = worksheet.addRow([title]);
  worksheet.mergeCells(`A1:${lastColLetter}1`);
  titleRow.height = 30;
  const titleCell = worksheet.getCell('A1');
  titleCell.font = { name: 'Arial', size: 13, bold: true, color: { argb: 'FFFFFFFF' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'center' };
  titleCell.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: accentHeaderBg },
  };
  titleCell.border = blackHeaderBorder;

  // Row 2: Subtitle
  const subRow = worksheet.addRow([subtitle]);
  worksheet.mergeCells(`A2:${lastColLetter}2`);
  subRow.height = 20;
  const subCell = worksheet.getCell('A2');
  subCell.font = { name: 'Arial', size: 9.5, italic: true, color: { argb: 'FF000000' } };
  subCell.alignment = { vertical: 'middle', horizontal: 'center' };
  subCell.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FFF8FAFC' },
  };
  subCell.border = blackThinBorder;

  // Row 3: Spacer
  const spacer = worksheet.addRow([]);
  spacer.height = 8;

  // Row 4: Headers
  const headerRow = worksheet.addRow(columns.map((c) => c.header));
  headerRow.height = 28;
  headerRow.eachCell({ includeEmpty: true }, (cell) => {
    cell.font = { name: 'Arial', size: 10, bold: true, color: { argb: 'FF000000' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFFFE4E6' },
    };
    cell.border = blackHeaderBorder;
  });

  // Data Rows
  rowsData.forEach((rowObj, idx) => {
    const excelRow = worksheet.addRow(columns.map((c) => rowObj[c.key] ?? ''));
    const textValues = columns.map((c) => String(rowObj[c.key] ?? ''));
    const maxLines = textValues.reduce(
      (max, txt) => Math.max(max, txt.split('\n').length),
      1
    );
    excelRow.height = Math.max(24, maxLines * 16 + 6);

    const zebraBg = idx % 2 === 1 ? 'FFFAFAFA' : 'FFFFFFFF';
    excelRow.eachCell({ includeEmpty: true }, (cell, colNumber) => {
      const col = columns[colNumber - 1];
      cell.border = blackThinBorder;
      cell.font = {
        name: 'Arial',
        size: 9.5,
        bold: col.key === 'pieces' || col.key === 'product',
        color: { argb: 'FF000000' },
      };
      cell.alignment = {
        vertical: 'middle',
        horizontal: col.align,
        wrapText: true,
      };
      if (col.numFmt && typeof cell.value === 'number') {
        cell.numFmt = col.numFmt;
      }
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: zebraBg },
      };
    });
  });

  // Totals Row
  const totalRow = worksheet.addRow(columns.map((c) => totalsData[c.key] ?? ''));
  totalRow.height = 28;
  totalRow.eachCell({ includeEmpty: true }, (cell, colNumber) => {
    const col = columns[colNumber - 1];
    cell.border = blackTotalBorder;
    cell.font = { name: 'Arial', size: 10.5, bold: true, color: { argb: 'FF000000' } };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: accentTotalBg },
    };
    cell.alignment = {
      vertical: 'middle',
      horizontal: col.key === 'product' ? 'right' : col.align,
      wrapText: true,
    };
    if (col.numFmt && typeof cell.value === 'number') {
      cell.numFmt = col.numFmt;
    }
  });
}

export async function exportWarehouseInflowsToExcel(
  options: ExportWarehouseInflowsOptions
): Promise<void> {
  const {
    activeTab,
    returnSplitFilter = 'both',
    allItems,
    initialItems,
    restockItems,
    returnsInWhItems,
    returnsNotInWhItems,
    zakupItems = [],
    startDate,
    endDate,
    searchQuery,
    supplierFilter,
    productFilterLabel,
    nameVariant = 'primary',
    warehouseProducts,
  } = options;
  const whList = warehouseProducts || storageService.getWarehouseProducts();

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'dwsystem';
  workbook.created = new Date();

  const nowStr = new Intl.DateTimeFormat('uz-UZ', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date());

  const dateFilterLabel =
    startDate && endDate
      ? `${startDate} — ${endDate}`
      : startDate
      ? `${startDate} dan`
      : endDate
      ? `${endDate} gacha`
      : 'Barcha sanalar';

  const baseMetaParts = [
    `Yuklab olingan: ${nowStr}`,
    `Sana: ${dateFilterLabel}`,
    productFilterLabel ? `Mahsulot: ${productFilterLabel}` : '',
    supplierFilter && supplierFilter !== 'all'
      ? `Yetkazib beruvchi: ${supplierFilter === '__none__' ? 'Kiritilmagan' : supplierFilter}`
      : '',
    searchQuery?.trim() ? `Qidiruv: "${searchQuery.trim()}"` : '',
  ].filter(Boolean);

  const buildProductLabel = (item: WarehouseInflowExportItem): string => {
    const prefix =
      item.brand && item.brand !== 'Umumiy' && item.brand !== "Omborda yo'q"
        ? `${item.brand} — `
        : '';
    const markSuffix = item.mark ? `\nMarka: ${item.mark}` : '';
    const resolvedName = resolveRawProductNameByVariant(
      item.productName,
      nameVariant,
      whList,
      item.warehouseProductId
    );
    return `${prefix}${resolvedName}${markSuffix}`;
  };

  if (activeTab === 'all') {
    const columns: ColumnSpec[] = [
      { key: 'idx', header: '№', width: 6, align: 'center' },
      { key: 'date', header: 'Sana', width: 14, align: 'center' },
      { key: 'category', header: 'Kirim turi', width: 24, align: 'center' },
      { key: 'product', header: 'Mahsulot nomi', width: 38, align: 'left' },
      { key: 'pieces', header: 'Miqdor (dona)', width: 16, align: 'right', numFmt: '#,##0.##' },
      { key: 'actor', header: 'Mijoz / Kim kiritdi', width: 26, align: 'left' },
      { key: 'note', header: 'Izoh', width: 32, align: 'left' },
    ];

    let totalPieces = 0;
    const rows = allItems.map((item, idx) => {
      totalPieces += Number(item.pieces) || 0;
      const actorLines = [
        item.clientName ? item.clientName : '',
        `@${item.author || 'admin'}`,
      ]
        .filter(Boolean)
        .join('\n');

      return {
        idx: idx + 1,
        date: item.dateStr || '-',
        category: getCategoryLabel(item.category),
        product: buildProductLabel(item),
        pieces: Math.round((Number(item.pieces) || 0) * 100) / 100,
        actor: actorLines,
        note: item.note || '-',
      };
    });

    addStyledSheet(
      workbook,
      'Omborga kirimlar',
      'OMBOGA KIRIMLAR RO\'YXATI (BARCHASI)',
      [...baseMetaParts, `Yozuvlar soni: ${allItems.length} ta`].join('   |   '),
      columns,
      rows,
      {
        idx: '',
        date: '',
        category: '',
        product: `JAMI (${allItems.length} ta yozuv):`,
        pieces: Math.round(totalPieces * 100) / 100,
        actor: '',
        note: '',
      },
      'FF0F172A',
      'FFFFE4E6'
    );
  } else if (activeTab === 'initial') {
    const columns: ColumnSpec[] = [
      { key: 'idx', header: '№', width: 6, align: 'center' },
      { key: 'date', header: 'Kiritilgan sana', width: 15, align: 'center' },
      { key: 'product', header: 'Brend / Mahsulot nomi', width: 42, align: 'left' },
      { key: 'pieces', header: 'Dastlabki soni (dona)', width: 20, align: 'right', numFmt: '#,##0.##' },
      { key: 'author', header: 'Kiritdi', width: 18, align: 'center' },
    ];

    let totalPieces = 0;
    const rows = initialItems.map((item, idx) => {
      totalPieces += Number(item.pieces) || 0;
      return {
        idx: idx + 1,
        date: item.dateStr || '-',
        product: buildProductLabel(item),
        pieces: Math.round((Number(item.pieces) || 0) * 100) / 100,
        author: `@${item.author || 'admin'}`,
      };
    });

    addStyledSheet(
      workbook,
      'Birinchi kirim',
      'OMBOGA BIRINCHI KIRITILGAN MAHSULOTLAR',
      [...baseMetaParts, `Mahsulotlar soni: ${initialItems.length} ta`].join('   |   '),
      columns,
      rows,
      {
        idx: '',
        date: '',
        product: `JAMI (${initialItems.length} ta mahsulot):`,
        pieces: Math.round(totalPieces * 100) / 100,
        author: '',
      },
      'FF312E81',
      'FFE0E7FF'
    );
  } else if (activeTab === 'restock') {
    const columns: ColumnSpec[] = [
      { key: 'idx', header: '№', width: 6, align: 'center' },
      { key: 'date', header: 'Kirim sanasi', width: 15, align: 'center' },
      { key: 'product', header: 'Brend / Mahsulot nomi', width: 40, align: 'left' },
      { key: 'pieces', header: "Qo'shilgan soni (dona)", width: 20, align: 'right', numFmt: '#,##0.##' },
      { key: 'beforeAfter', header: 'Oldin → Keyin', width: 22, align: 'center' },
      { key: 'author', header: 'Kim kiritdi', width: 16, align: 'center' },
      { key: 'note', header: 'Izoh', width: 30, align: 'left' },
    ];

    let totalPieces = 0;
    const rows = restockItems.map((item, idx) => {
      totalPieces += Number(item.pieces) || 0;
      return {
        idx: idx + 1,
        date: item.dateStr || '-',
        product: buildProductLabel(item),
        pieces: Math.round((Number(item.pieces) || 0) * 100) / 100,
        beforeAfter:
          item.beforePieces !== undefined && item.afterPieces !== undefined
            ? `${formatNumber(item.beforePieces)} → ${formatNumber(item.afterPieces)} dona`
            : '-',
        author: `@${item.author || 'admin'}`,
        note: item.note || '-',
      };
    });

    addStyledSheet(
      workbook,
      'Keyingi kirimlar',
      "OMBOGA KEYINGI KIRIMLAR RO'YXATI",
      [...baseMetaParts, `Kirimlar soni: ${restockItems.length} ta`].join('   |   '),
      columns,
      rows,
      {
        idx: '',
        date: '',
        product: `JAMI (${restockItems.length} ta kirim):`,
        pieces: Math.round(totalPieces * 100) / 100,
        beforeAfter: '',
        author: '',
        note: '',
      },
      'FF065F46',
      'FFD1FAE5'
    );
  } else if (activeTab === 'zakup') {
    const columns: ColumnSpec[] = [
      { key: 'idx', header: '№', width: 6, align: 'center' },
      { key: 'date', header: 'Kirim sanasi', width: 15, align: 'center' },
      { key: 'product', header: 'Brend / Mahsulot nomi', width: 38, align: 'left' },
      { key: 'unitDisplay', header: 'Miqdor', width: 18, align: 'right' },
      { key: 'pieces', header: 'Dona ekvivalenti', width: 18, align: 'right', numFmt: '#,##0.##' },
      { key: 'purchasePrice', header: 'Kirim narxi (USD)', width: 18, align: 'right', numFmt: '#,##0.00' },
      { key: 'supplier', header: 'Yetkazib beruvchi', width: 24, align: 'left' },
      { key: 'totalSum', header: 'Jami summa (USD)', width: 20, align: 'right', numFmt: '#,##0.00' },
      { key: 'author', header: 'Kim kiritdi', width: 16, align: 'center' },
      { key: 'note', header: 'Izoh', width: 28, align: 'left' },
    ];

    let totalPieces = 0;
    let grandTotalSum = 0;
    const rows = zakupItems.map((z, idx) => {
      totalPieces += Number(z.totalPieces) || 0;
      grandTotalSum += Number(z.totalSum) || 0;
      const prefix =
        z.brand && z.brand !== 'Umumiy' ? `${z.brand} — ` : '';
      const markSuffix = z.mark1 ? `\nMarka: ${z.mark1}` : '';
      const resolvedZakupName = resolveRawProductNameByVariant(
        z.productName,
        nameVariant,
        whList,
        z.warehouseProductId
      );
      return {
        idx: idx + 1,
        date: z.intakeDate || '-',
        product: `${prefix}${resolvedZakupName}${markSuffix}`,
        unitDisplay: `${formatNumber(z.quantity)} ${z.unitLabel || 'dona'}`,
        pieces: Math.round((Number(z.totalPieces) || 0) * 100) / 100,
        purchasePrice: Math.round((Number(z.purchasePrice) || 0) * 100) / 100,
        supplier: z.supplierName || '-',
        totalSum: Math.round((Number(z.totalSum) || 0) * 100) / 100,
        author: `@${z.createdBy || 'admin'}`,
        note: z.note || '-',
      };
    });

    addStyledSheet(
      workbook,
      'Zakup kirimlari',
      'ZAKUP KIRIMLARI (ALOHIDA BAZA)',
      [
        ...baseMetaParts,
        `Zakup yozuvlari: ${zakupItems.length} ta | Umumiy summa: ${formatMoney(grandTotalSum)}`,
      ].join('   |   '),
      columns,
      rows,
      {
        idx: '',
        date: '',
        product: `UMUMIY JAMI (${zakupItems.length} ta zakup):`,
        unitDisplay: '',
        pieces: Math.round(totalPieces * 100) / 100,
        purchasePrice: '',
        supplier: '',
        totalSum: Math.round(grandTotalSum * 100) / 100,
        author: '',
        note: '',
      },
      'FF5B21B6',
      'FFEDE9FE'
    );
  } else {
    const buildReturnSheet = (
      sheetName: string,
      title: string,
      items: WarehouseInflowExportItem[],
      headerBg: string,
      totalBg: string
    ) => {
      const columns: ColumnSpec[] = [
        { key: 'idx', header: '№', width: 6, align: 'center' },
        { key: 'date', header: 'Sana', width: 14, align: 'center' },
        { key: 'product', header: 'Mahsulot nomi', width: 38, align: 'left' },
        { key: 'client', header: 'Qaytargan mijoz', width: 26, align: 'left' },
        { key: 'pieces', header: 'Qaytgan miqdor (dona)', width: 19, align: 'right', numFmt: '#,##0.##' },
        { key: 'value', header: 'Qiymati (USD)', width: 17, align: 'right', numFmt: '#,##0.00' },
        { key: 'author', header: 'Agent', width: 16, align: 'center' },
      ];

      let totalPieces = 0;
      let totalVal = 0;
      const rows = items.map((item, idx) => {
        totalPieces += Number(item.pieces) || 0;
        totalVal += Number(item.totalValue) || 0;
        return {
          idx: idx + 1,
          date: item.dateStr || '-',
          product: buildProductLabel(item),
          client: item.clientName || '-',
          pieces: Math.round((Number(item.pieces) || 0) * 100) / 100,
          value: Math.round((Number(item.totalValue) || 0) * 100) / 100,
          author: `@${item.author || 'agent'}`,
        };
      });

      addStyledSheet(
        workbook,
        sheetName,
        title,
        [...baseMetaParts, `Yozuvlar soni: ${items.length} ta | Jami qiymat: ${formatMoney(totalVal)}`].join('   |   '),
        columns,
        rows,
        {
          idx: '',
          date: '',
          product: `JAMI (${items.length} ta qaytish):`,
          client: '',
          pieces: Math.round(totalPieces * 100) / 100,
          value: Math.round(totalVal * 100) / 100,
          author: '',
        },
        headerBg,
        totalBg
      );
    };

    if (returnSplitFilter === 'both' || returnSplitFilter === 'in_warehouse') {
      buildReturnSheet(
        'Qaytish (Omborda bor)',
        'OMBORDA BOR MAHSULOTLAR QAYTISHI',
        returnsInWhItems,
        'FF115E59',
        'FFCCFBF1'
      );
    }
    if (returnSplitFilter === 'both' || returnSplitFilter === 'not_in_warehouse') {
      buildReturnSheet(
        "Qaytish (Omborda yo'q)",
        "OMBORDA YO'Q MAHSULOTLAR QAYTISHI",
        returnsNotInWhItems,
        'FF92400E',
        'FFFEF3C7'
      );
    }
  }

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const dateSuffix = new Date().toISOString().slice(0, 10);
  a.download = `Omborga_kirimlar_${activeTab}_${dateSuffix}.xlsx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
