import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Calendar,
  Download,
  FileText,
  Image as ImageIcon,
  Printer,
  Share2,
  X,
} from 'lucide-react';
import { Client, DailyPlanItem, WarehouseProduct } from '../types';
import { getClosedDateKey, getPlanDateKey, storageService } from '../services/storage';
import { formatDateDMY, formatMoney, formatNumber } from '../utils/format';
import {
  DualYukXatiAssets,
  YukXatiData,
  YukXatiVariant,
  extractYukXatiData,
  generateAllYukXatiAssets,
  shareYukXatiFile,
} from '../utils/yukXatiPdf';
import { requestExportVariant } from '../utils/exportVariantPrompt';
import { NakladnayaSheet } from './NakladnayaSheet';

interface Props {
  plans: DailyPlanItem[];
  clients: Client[];
  warehouseProducts?: WarehouseProduct[];
}

function formatLocalYmd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

interface ClosedClientEntry {
  clientId: string;
  clientName: string;
  plans: DailyPlanItem[];
  isEmptyClosed: boolean;
}

function revokeDualAssets(assets: DualYukXatiAssets | null) {
  if (!assets) return;
  if (assets.variant1.blobUrl) URL.revokeObjectURL(assets.variant1.blobUrl);
  if (assets.variant1.pngBlobUrl) URL.revokeObjectURL(assets.variant1.pngBlobUrl);
  if (assets.variant2.blobUrl) URL.revokeObjectURL(assets.variant2.blobUrl);
  if (assets.variant2.pngBlobUrl) URL.revokeObjectURL(assets.variant2.pngBlobUrl);
}

export const RejaYukXatiSection: React.FC<Props> = ({ plans, clients, warehouseProducts }) => {
  const todayYmd = formatLocalYmd(new Date());
  const yesterdayYmd = formatLocalYmd(new Date(Date.now() - 86400000));

  const [selectedDate, setSelectedDate] = useState<string>(todayYmd);
  const [activeYukXati, setActiveYukXati] = useState<YukXatiData | null>(null);
  const [activeVariant, setActiveVariant] = useState<YukXatiVariant>('standard');
  const [dualAssets, setDualAssets] = useState<DualYukXatiAssets | null>(null);
  const [isGeneratingAssets, setIsGeneratingAssets] = useState<boolean>(false);
  const [shareFeedback, setShareFeedback] = useState<string | null>(null);

  const resolvedWarehouseProducts = useMemo(
    () =>
      Array.isArray(warehouseProducts) && warehouseProducts.length > 0
        ? warehouseProducts
        : storageService.getWarehouseProducts(),
    [warehouseProducts]
  );

  const clientsMap = useMemo(() => {
    const map = new Map<string, Client>();
    clients.forEach((c) => map.set(c.id, c));
    return map;
  }, [clients]);

  const closedClientsForDate = useMemo<ClosedClientEntry[]>(() => {
    const grouped = new Map<string, ClosedClientEntry>();

    plans.forEach((p) => {
      if (!p) return;
      const isClosed = Boolean(p.isClosed || p.status === 'yopildi');
      if (!isClosed) return;

      const closedKey =
        getClosedDateKey(p) ||
        (p.closedAt ? formatLocalYmd(new Date(p.closedAt)) : '') ||
        getPlanDateKey(p);

      if (closedKey !== selectedDate) return;

      const clientObj = clientsMap.get(p.clientId);
      const displayName = clientObj?.name || p.clientName || "Noma'lum mijoz";
      const existing = grouped.get(p.clientId);
      if (existing) {
        existing.plans.push(p);
      } else {
        grouped.set(p.clientId, {
          clientId: p.clientId,
          clientName: displayName,
          plans: [p],
          isEmptyClosed: false,
        });
      }
    });

    return Array.from(grouped.values())
      .map((entry) => {
        const clientObj = clientsMap.get(entry.clientId);
        const data = extractYukXatiData(
          entry.plans,
          clientObj,
          selectedDate,
          resolvedWarehouseProducts
        );
        const isEmptyClosed =
          data.products.length === 0 &&
          data.payments.length === 0 &&
          data.returnedProducts.length === 0;
        return {
          ...entry,
          isEmptyClosed,
        };
      })
      .filter((entry) => !entry.isEmptyClosed)
      .sort((a, b) => a.clientName.localeCompare(b.clientName, 'uz'));
  }, [plans, selectedDate, clientsMap, resolvedWarehouseProducts]);

  useEffect(() => {
    return () => {
      revokeDualAssets(dualAssets);
    };
  }, [dualAssets]);

  // Prevent background scrolling / table glitch bleed-through while modal is open
  useEffect(() => {
    if (!activeYukXati) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [activeYukXati]);

  const ensureDualAssets = async (data: YukXatiData): Promise<DualYukXatiAssets> => {
    if (dualAssets) return dualAssets;
    setIsGeneratingAssets(true);
    try {
      const res = await generateAllYukXatiAssets(data);
      setDualAssets((prev) => {
        revokeDualAssets(prev);
        return res;
      });
      return res;
    } finally {
      setIsGeneratingAssets(false);
    }
  };

  const handleSelectClient = async (entry: ClosedClientEntry) => {
    setShareFeedback(null);
    const clientObj = clientsMap.get(entry.clientId);
    const data = extractYukXatiData(
      entry.plans,
      clientObj,
      selectedDate,
      resolvedWarehouseProducts
    );
    setActiveYukXati(data);
    setDualAssets((prev) => {
      revokeDualAssets(prev);
      return null;
    });
    setIsGeneratingAssets(true);

    try {
      const res = await generateAllYukXatiAssets(data);
      setDualAssets(res);
    } finally {
      setIsGeneratingAssets(false);
    }
  };

  const handleCloseModal = () => {
    setActiveYukXati(null);
    setShareFeedback(null);
    setDualAssets((prev) => {
      revokeDualAssets(prev);
      return null;
    });
  };

  const triggerFileDownload = (targetFile: File) => {
    const url = URL.createObjectURL(targetFile);
    const a = document.createElement('a');
    a.href = url;
    a.download = targetFile.name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleShareRequested = async (format: 'png' | 'pdf') => {
    if (!activeYukXati) return;
    const assets = dualAssets ?? (await ensureDualAssets(activeYukXati));
    const shareHolder: { promise: Promise<{ status: string; message: string }> | null } = {
      promise: null,
    };
    const picked = await requestExportVariant({
      actionLabel: format === 'png' ? 'Yuk xati (PNG ulashish)' : 'Yuk xati (PDF ulashish)',
      onSelectImmediate: (variant) => {
        const yxVar: YukXatiVariant = variant === 'primary' ? 'standard' : 'secondary';
        setActiveVariant(yxVar);
        const selected = yxVar === 'standard' ? assets.variant1 : assets.variant2;
        const targetFile = format === 'png' ? selected.pngFile : selected.file;
        shareHolder.promise = shareYukXatiFile(targetFile);
      },
    });
    if (!picked) return;
    if (shareHolder.promise) {
      const res = await shareHolder.promise;
      if (res.message) {
        setShareFeedback(res.message);
      }
    }
  };

  const handleDownloadRequested = async (format: 'png' | 'pdf') => {
    if (!activeYukXati) return;
    const picked = await requestExportVariant({
      actionLabel: format === 'png' ? 'Yuk xati (PNG yuklab olish)' : 'Yuk xati (PDF yuklab olish)',
    });
    if (!picked) return;
    const yxVar: YukXatiVariant = picked === 'primary' ? 'standard' : 'secondary';
    setActiveVariant(yxVar);
    const assets = await ensureDualAssets(activeYukXati);
    const selected = yxVar === 'standard' ? assets.variant1 : assets.variant2;
    triggerFileDownload(format === 'png' ? selected.pngFile : selected.file);
  };

  const buildPrintHtmlForVariant = (d: YukXatiData, variant: YukXatiVariant): string => {
    const hasDiscount = d.totalDiscountAmount > 0;
    const hasReturns = d.returnedProducts.length > 0;
    const hasPayments = d.payments.length > 0;

    const productRowsHtml = d.products
      .map(
        (p, idx) => `
        <tr class="nx-row">
          <td class="nx-center nx-num">${idx + 1}</td>
          <td class="nx-name">${escapeHtml(variant === 'standard' ? p.standardName : p.name)}</td>
          <td class="nx-center nx-mono">${escapeHtml(formatNumber(p.quantity))}</td>
          <td class="nx-center nx-mono">${escapeHtml(formatNumber(p.quantity))}</td>
          <td class="nx-right nx-mono">${escapeHtml(formatMoney(p.unitPrice))}</td>
          <td class="nx-right nx-mono nx-bold">${escapeHtml(formatMoney(p.baseTotal))}</td>
        </tr>`
      )
      .join('');

    const returnsRowsHtml = hasReturns
      ? `
        <tr class="nx-section">
          <td colspan="6" class="nx-section-cell">Mahsulot qaytdi</td>
        </tr>
        ${d.returnedProducts
          .map(
            (r) => `
          <tr class="nx-row nx-ret-row">
            <td class="nx-center nx-num">${r.index}</td>
            <td class="nx-name">${escapeHtml(variant === 'standard' ? r.standardName : r.name)}</td>
            <td class="nx-center nx-mono">${escapeHtml(formatNumber(r.quantity))}</td>
            <td class="nx-center nx-mono">${escapeHtml(formatNumber(r.quantity))}</td>
            <td class="nx-right nx-mono">${escapeHtml(formatMoney(r.unitPrice))}</td>
            <td class="nx-right nx-mono nx-bold">${escapeHtml(formatMoney(r.totalPrice))}</td>
          </tr>`
          )
          .join('')}
        <tr class="nx-sub">
          <td colspan="2" class="nx-label">Jami qaytgan</td>
          <td></td>
          <td></td>
          <td></td>
          <td class="nx-right nx-mono nx-bold">${escapeHtml(formatMoney(d.totalReturnedPrice))}</td>
        </tr>`
      : '';

    const paymentRowsHtml = hasPayments
      ? `
        ${d.payments
          .map((pay) => {
            const detail =
              pay.amountUzs && pay.amountUzs > 0
                ? `${pay.typeLabel} (${formatNumber(pay.amountUzs)} so'm)`
                : pay.typeLabel;
            return `
          <tr class="nx-row">
            <td colspan="2" class="nx-label">To'lov</td>
            <td colspan="3" class="nx-pay-detail">${escapeHtml(detail)}</td>
            <td class="nx-right nx-mono nx-bold">${escapeHtml(formatMoney(pay.amount))}</td>
          </tr>`;
          })
          .join('')}
        <tr class="nx-sub">
          <td colspan="2" class="nx-label">Jami to'lov</td>
          <td></td>
          <td></td>
          <td></td>
          <td class="nx-right nx-mono nx-bold">${escapeHtml(formatMoney(d.totalPayments))}</td>
        </tr>`
      : '';

    const usedRows =
      d.products.length +
      (hasReturns ? d.returnedProducts.length + 2 : 0) +
      (hasPayments ? d.payments.length + 1 : 0);
    const fillerCount = Math.max(0, 18 - usedRows);
    const fillerRowsHtml = Array.from(
      { length: fillerCount },
      (_, idx) => `
        <tr class="nx-row">
          <td class="nx-center nx-num">${usedRows + idx + 1}</td>
          <td></td>
          <td></td>
          <td></td>
          <td></td>
          <td></td>
        </tr>`
    ).join('');

    const discountRowsHtml = hasDiscount
      ? `
        <tr class="nx-sub">
          <td colspan="2" class="nx-label">Chegirma</td>
          <td></td>
          <td></td>
          <td></td>
          <td class="nx-right nx-mono nx-discount">-${escapeHtml(formatMoney(d.totalDiscountAmount))}</td>
        </tr>
        <tr class="nx-total">
          <td colspan="2" class="nx-label">Chegirmadan keyingi summa</td>
          <td></td>
          <td></td>
          <td></td>
          <td class="nx-right nx-mono nx-bold">${escapeHtml(formatMoney(d.totalDiscountedPrice))}</td>
        </tr>`
      : '';

    const debtText = d.currentDebt > 0 ? formatMoney(d.currentDebt) : '0 USD';

    return `
      <div class="nx-sheet">
        <div class="nx-title">Накладная</div>
        <div class="nx-meta-row">
          <div class="nx-meta-left">
            <span class="nx-accent">№</span>
            <span class="nx-line nx-mono">${escapeHtml(d.docNumber)}</span>
          </div>
          <div class="nx-meta-right">
            <span class="nx-line nx-mono nx-center">${escapeHtml(d.dateFormatted)}</span>
          </div>
        </div>
        <div class="nx-buyer-row">
          <span class="nx-accent">Покупатель</span>
          <span class="nx-buyer-line">${escapeHtml(d.clientName)}</span>
        </div>
        <table class="nx-table">
          <colgroup>
            <col style="width: 5.2%;" />
            <col style="width: 46.2%;" />
            <col style="width: 10.8%;" />
            <col style="width: 8.1%;" />
            <col style="width: 14%;" />
            <col style="width: 15.7%;" />
          </colgroup>
          <thead>
            <tr>
              <th class="nx-center">№</th>
              <th class="nx-center">Наименование</th>
              <th class="nx-center">Количество</th>
              <th class="nx-center">Шт</th>
              <th class="nx-center">Цена</th>
              <th class="nx-center">Сумма</th>
            </tr>
          </thead>
          <tbody>
            ${productRowsHtml}
            ${returnsRowsHtml}
            ${paymentRowsHtml}
            ${fillerRowsHtml}
            <tr class="nx-total">
              <td colspan="2" class="nx-label">Итого</td>
              <td></td>
              <td></td>
              <td></td>
              <td class="nx-right nx-mono nx-bold">${escapeHtml(formatMoney(d.totalBasePrice))}</td>
            </tr>
            ${discountRowsHtml}
            <tr class="nx-debt">
              <td colspan="2" class="nx-label">Hozirgi qoldiq</td>
              <td></td>
              <td></td>
              <td></td>
              <td class="nx-right nx-mono nx-bold">${escapeHtml(debtText)}</td>
            </tr>
          </tbody>
        </table>
        <div class="nx-signatures">
          <div class="nx-sig-item">
            <span class="nx-accent">Покупатель(подпись)</span>
            <span class="nx-sig-line"></span>
          </div>
          <div class="nx-sig-item">
            <span class="nx-accent">Продавец(подпись)</span>
            <span class="nx-sig-line"></span>
          </div>
        </div>
      </div>
    `;
  };

  const openTwoUpLandscapePrint = (title: string, pairs: Array<[string, string]>) => {
    const pagesHtml = pairs
      .map(
        ([leftHtml, rightHtml], idx) => `
        <div class="nx-page${idx < pairs.length - 1 ? ' nx-page-break' : ''}">
          <div class="nx-half nx-half-left">${leftHtml}</div>
          <div class="nx-half nx-half-right">${rightHtml}</div>
        </div>`
      )
      .join('');

    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    document.body.appendChild(iframe);

    const doc = iframe.contentWindow?.document;
    if (!doc) {
      document.body.removeChild(iframe);
      return;
    }

    doc.open();
    doc.write(`
      <!DOCTYPE html>
      <html>
        <head>
          <meta charset="utf-8" />
          <title>${escapeHtml(title)}</title>
          <style>
            @page { size: A4 landscape; margin: 0; }
            html, body {
              margin: 0;
              padding: 0;
              background: #fff;
              color: #0F2942;
              -webkit-print-color-adjust: exact;
              print-color-adjust: exact;
              font-family: Arial, "Segoe UI", Roboto, sans-serif;
            }
            .nx-page {
              width: 297mm;
              height: 209mm;
              display: flex;
              flex-direction: row;
              box-sizing: border-box;
              overflow: hidden;
            }
            .nx-page-break {
              page-break-after: always;
              break-after: page;
            }
            .nx-half {
              width: 50%;
              height: 100%;
              box-sizing: border-box;
              padding: 6mm 7mm;
              overflow: hidden;
            }
            .nx-half-left {
              border-right: 0.4mm dashed #93C5FD;
            }
            .nx-sheet {
              width: 100%;
              box-sizing: border-box;
              color: #0F2942;
            }
            .nx-title {
              text-align: center;
              font-size: 16px;
              font-weight: 700;
              color: #1E6FA8;
              letter-spacing: 0.4px;
              margin: 0 0 6px;
            }
            .nx-meta-row {
              display: flex;
              justify-content: space-between;
              align-items: flex-end;
              gap: 12px;
              margin-bottom: 5px;
              font-size: 10px;
            }
            .nx-meta-left, .nx-meta-right {
              display: flex;
              align-items: baseline;
              gap: 4px;
            }
            .nx-accent {
              color: #1E6FA8;
              font-weight: 700;
              white-space: nowrap;
            }
            .nx-line {
              display: inline-block;
              min-width: 86px;
              border-bottom: 1.2px solid #4A9FD8;
              padding: 0 4px 1px;
              font-weight: 700;
              color: #0F2942;
            }
            .nx-buyer-row {
              display: flex;
              align-items: baseline;
              gap: 5px;
              margin-bottom: 7px;
              font-size: 10px;
            }
            .nx-buyer-line {
              flex: 1;
              border-bottom: 1.2px solid #4A9FD8;
              padding: 0 4px 1px;
              font-weight: 700;
              color: #0F2942;
              word-wrap: break-word;
            }
            .nx-table {
              width: 100%;
              table-layout: fixed;
              border-collapse: collapse;
              border: 1.3px solid #4A9FD8;
              font-size: 8.8px;
              color: #0F2942;
            }
            .nx-table thead { display: table-header-group; }
            .nx-table tr { break-inside: avoid; }
            .nx-table th, .nx-table td {
              border: 0.9px solid #4A9FD8;
              padding: 2.3px 4px;
              word-wrap: break-word;
              overflow-wrap: break-word;
              vertical-align: middle;
              line-height: 1.18;
            }
            .nx-table th {
              background: #E3F2FD;
              color: #0F2942;
              font-weight: 700;
              padding: 3.5px 2px;
              font-size: 8.4px;
            }
            .nx-row { height: 18px; }
            .nx-ret-row td { background: #FAFDFF; }
            .nx-num { color: #1E6FA8; font-weight: 600; font-family: monospace; }
            .nx-name { text-align: left; font-weight: 500; }
            .nx-center { text-align: center; }
            .nx-right { text-align: right; }
            .nx-mono { font-family: "Courier New", Consolas, monospace; }
            .nx-bold { font-weight: 700; }
            .nx-label { text-align: left; font-weight: 700; }
            .nx-total td { background: #E3F2FD; font-weight: 700; }
            .nx-sub td { background: #F4FAFF; font-weight: 700; }
            .nx-section td {
              background: #EBF5FF;
              color: #1E6FA8;
              font-weight: 700;
              text-align: left;
              padding: 2.5px 4px;
            }
            .nx-discount { color: #B42318; font-weight: 700; }
            .nx-pay-detail { text-align: left; font-weight: 500; }
            .nx-debt td { background: #E3F2FD; font-weight: 800; font-size: 9.6px; padding: 3.5px 4px; }
            .nx-signatures {
              display: flex;
              justify-content: space-between;
              align-items: flex-end;
              gap: 16px;
              margin-top: 16px;
              font-size: 9.2px;
              break-inside: avoid;
            }
            .nx-sig-item {
              display: flex;
              align-items: flex-end;
              gap: 5px;
              flex: 1;
            }
            .nx-sig-line {
              flex: 1;
              border-bottom: 1.2px solid #4A9FD8;
              height: 10px;
            }
          </style>
        </head>
        <body>
          ${pagesHtml}
        </body>
      </html>
    `);
    doc.close();

    iframe.contentWindow?.focus();
    setTimeout(() => {
      iframe.contentWindow?.print();
      setTimeout(() => {
        if (document.body.contains(iframe)) {
          document.body.removeChild(iframe);
        }
      }, 800);
    }, 150);
  };

  const handlePrintPdf = async () => {
    if (!activeYukXati) return;
    const picked = await requestExportVariant({ actionLabel: 'Yuk xati (Chop etish)' });
    if (!picked) return;
    const yxVar: YukXatiVariant = picked === 'primary' ? 'standard' : 'secondary';
    setActiveVariant(yxVar);
    const singleHtml = buildPrintHtmlForVariant(activeYukXati, yxVar);
    // Print 2 identical copies side-by-side on A4 landscape (left half + right half)
    openTwoUpLandscapePrint(
      `Yuk xati № ${activeYukXati.docNumber} — ${activeYukXati.clientName}`,
      [[singleHtml, singleHtml]]
    );
  };

  const escapeHtml = (str: string) =>
    str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const printHtmlPayload = useMemo(() => {
    if (!activeYukXati) return '';
    return buildPrintHtmlForVariant(activeYukXati, activeVariant);
  }, [activeYukXati, activeVariant]);

  const modalNode =
    activeYukXati && typeof document !== 'undefined'
      ? createPortal(
          <div
            className="fixed inset-0 z-[9999] bg-black/70 flex items-center justify-center p-2.5 sm:p-5"
            onClick={handleCloseModal}
          >
            <div
              className="bg-white w-full max-w-4xl max-h-[92vh] rounded-2xl border border-black shadow-2xl flex flex-col overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Modal Header */}
              <div className="px-4 py-3 bg-neutral-900 text-white flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <FileText className="w-4 h-4 text-rose-400 shrink-0" />
                    <span className="font-bold text-sm truncate">
                      Yuk xati № {activeYukXati.docNumber} — {activeYukXati.clientName}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handleCloseModal}
                    className="p-1.5 rounded-lg hover:bg-neutral-700 text-neutral-300 hover:text-white transition cursor-pointer shrink-0"
                    title="Yopish"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* Action Toolbar: PNG, PDF Share + Download + Print */}
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <button
                      type="button"
                      onClick={() => handleShareRequested('png')}
                      disabled={isGeneratingAssets}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold transition cursor-pointer"
                      title="PNG ulashish"
                    >
                      <ImageIcon className="w-3.5 h-3.5" />
                      <span>{isGeneratingAssets ? 'Tayyorlanmoqda...' : 'PNG ulashish'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleShareRequested('pdf')}
                      disabled={isGeneratingAssets}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-700 disabled:opacity-50 text-white text-xs font-bold transition cursor-pointer"
                      title="PDF ulashish"
                    >
                      <Share2 className="w-3.5 h-3.5" />
                      <span>{isGeneratingAssets ? 'Tayyorlanmoqda...' : 'PDF ulashish'}</span>
                    </button>
                  </div>

                  <div className="flex items-center gap-1.5 flex-wrap">
                    <button
                      type="button"
                      onClick={() => handleDownloadRequested('png')}
                      disabled={isGeneratingAssets}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-bold transition cursor-pointer"
                      title="PNG yuklab olish"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>PNG</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDownloadRequested('pdf')}
                      disabled={isGeneratingAssets}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-neutral-700 hover:bg-neutral-600 disabled:opacity-50 text-white text-xs font-bold transition cursor-pointer"
                      title="PDF yuklab olish"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>PDF</span>
                    </button>
                    <button
                      type="button"
                      onClick={handlePrintPdf}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-neutral-700 hover:bg-neutral-600 text-white text-xs font-bold transition cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">Chop etish</span>
                    </button>
                  </div>
                </div>
              </div>

              {shareFeedback && (
                <div className="px-4 py-2 bg-emerald-50 border-b border-emerald-200 text-emerald-900 text-xs font-semibold">
                  {shareFeedback}
                </div>
              )}

              {/* Modal Document Body: Vertical light-blue 6-column Накладная form */}
              <div
                id="yuk-xati-printable-area"
                data-print-html={printHtmlPayload}
                className="p-3 sm:p-6 overflow-y-auto bg-[#F4FAFF]"
              >
                <NakladnayaSheet data={activeYukXati} variant={activeVariant} />
              </div>
            </div>
          </div>,
          document.body
        )
      : null;

  return (
    <div className="bg-white rounded-3xl border border-rose-100 shadow-xs overflow-hidden">
      {/* Header */}
      <div className="p-3.5 sm:p-4 bg-gradient-to-r from-neutral-50 via-white to-rose-50/40 border-b border-rose-100 flex flex-col gap-2.5">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-2xl bg-neutral-900 text-white flex items-center justify-center shadow-xs shrink-0">
            <FileText className="w-4 h-4" />
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-base sm:text-lg font-bold font-display text-neutral-900 tracking-tight">
              Yuk xati
            </h2>
            <span className="text-[11px] font-bold text-neutral-800 bg-neutral-100 px-2 py-0.5 rounded-md border border-neutral-300">
              {closedClientsForDate.length} ta mijoz
            </span>
          </div>
        </div>

        {/* Date Filter (Default Bugun + Kecha + Date Input) */}
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            onClick={() => setSelectedDate(todayYmd)}
            className={`px-2.5 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
              selectedDate === todayYmd
                ? 'bg-rose-700 text-white border-rose-700 shadow-xs'
                : 'bg-white text-neutral-700 border-neutral-200 hover:bg-neutral-50'
            }`}
          >
            Bugun
          </button>
          <button
            type="button"
            onClick={() => setSelectedDate(yesterdayYmd)}
            className={`px-2.5 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
              selectedDate === yesterdayYmd
                ? 'bg-rose-700 text-white border-rose-700 shadow-xs'
                : 'bg-white text-neutral-700 border-neutral-200 hover:bg-neutral-50'
            }`}
          >
            Kecha
          </button>
          <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl border border-neutral-300 bg-white text-xs font-semibold text-neutral-800">
            <Calendar className="w-3.5 h-3.5 text-rose-700 shrink-0" />
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => {
                if (e.target.value) setSelectedDate(e.target.value);
              }}
              className="bg-transparent outline-none text-xs font-semibold text-neutral-900 cursor-pointer"
            />
          </label>
        </div>
      </div>

      {/* Closed Plan Client Names List (ONLY Client Name shown) */}
      <div className="p-3.5 sm:p-4">
        {closedClientsForDate.length === 0 ? (
          <div className="py-8 text-center text-xs sm:text-sm text-neutral-500 border border-dashed border-neutral-300 rounded-2xl bg-neutral-50/50">
            {formatDateDMY(selectedDate)} sanasida yopilgan rejalar topilmadi.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-2 max-h-[68vh] overflow-y-auto pr-0.5">
            {closedClientsForDate.map((entry) => (
              <button
                key={entry.clientId}
                type="button"
                onClick={() => handleSelectClient(entry)}
                className="w-full text-left px-3.5 py-2.5 rounded-xl border border-black bg-white hover:bg-rose-50/60 active:bg-rose-100/70 transition flex items-center justify-between gap-2 shadow-2xs cursor-pointer group"
              >
                <span className="flex items-center gap-2 min-w-0">
                  <span className="font-bold text-xs sm:text-sm text-neutral-900 truncate">
                    {entry.clientName}
                  </span>
                </span>
                <FileText className="w-4 h-4 text-neutral-400 group-hover:text-rose-700 shrink-0 transition" />
              </button>
            ))}
          </div>
        )}
      </div>

      {modalNode}
    </div>
  );
};
