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
  getYukXatiDebtText,
  shareYukXatiFile,
} from '../utils/yukXatiPdf';
import { requestExportVariant } from '../utils/exportVariantPrompt';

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
        const hasReturnedProducts = entry.plans.some(
          (p) =>
            (Array.isArray(p.productsReturned) && p.productsReturned.length > 0) ||
            (Array.isArray(p.actionsHistory) &&
              p.actionsHistory.some(
                (a) => Array.isArray(a.productsReturned) && a.productsReturned.length > 0
              ))
        );
        const isEmptyClosed =
          data.products.length === 0 && data.payments.length === 0 && !hasReturnedProducts;
        return {
          ...entry,
          isEmptyClosed,
        };
      })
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
    const prodRowsHtml =
      d.products.length > 0
        ? d.products
            .map(
              (p) => `
          <tr>
            <td class="yx-center">${p.index}</td>
            <td>${escapeHtml(variant === 'standard' ? p.standardName : p.name)}</td>
            <td class="yx-center">${escapeHtml(p.qtyDisplay)}</td>
            <td class="yx-right">${escapeHtml(formatMoney(p.unitPrice))}</td>
            <td class="yx-right"><strong>${escapeHtml(formatMoney(p.baseTotal))}</strong></td>
          </tr>`
            )
            .join('')
        : `<tr><td colspan="5" class="yx-center">Ushbu kunda mahsulot berilmagan</td></tr>`;

    const prodFootHtml =
      d.products.length > 0
        ? hasDiscount
          ? `<tfoot>
              <tr>
                <td></td>
                <td>JAMI:</td>
                <td></td>
                <td></td>
                <td class="yx-right">${escapeHtml(formatMoney(d.totalBasePrice))}</td>
              </tr>
              <tr>
                <td></td>
                <td>Chegirma:</td>
                <td></td>
                <td></td>
                <td class="yx-right">-${escapeHtml(formatMoney(d.totalDiscountAmount))}</td>
              </tr>
              <tr>
                <td></td>
                <td>YAKUNIY SUMMA:</td>
                <td></td>
                <td></td>
                <td class="yx-right">${escapeHtml(formatMoney(d.totalDiscountedPrice))}</td>
              </tr>
            </tfoot>`
          : `<tfoot>
              <tr>
                <td></td>
                <td>JAMI:</td>
                <td></td>
                <td></td>
                <td class="yx-right">${escapeHtml(formatMoney(d.totalBasePrice))}</td>
              </tr>
            </tfoot>`
        : '';

    const hasReturns = d.returnedProducts.length > 0;
    const retSectionHtml = hasReturns
      ? `
      <div class="yx-sec-title">2. Qaytgan mahsulotlar</div>
      <table>
        <thead>
          <tr>
            <th class="yx-center">№</th>
            <th>Mahsulot nomi</th>
            <th class="yx-center">Soni</th>
            <th class="yx-right">Har biri narxi</th>
            <th class="yx-right">Umumiy narxi</th>
          </tr>
        </thead>
        <tbody>
          ${d.returnedProducts
            .map(
              (r) => `
          <tr>
            <td class="yx-center">${r.index}</td>
            <td>${escapeHtml(variant === 'standard' ? r.standardName : r.name)}</td>
            <td class="yx-center">${escapeHtml(r.qtyDisplay)}</td>
            <td class="yx-right">${escapeHtml(formatMoney(r.unitPrice))}</td>
            <td class="yx-right"><strong>${escapeHtml(formatMoney(r.totalPrice))}</strong></td>
          </tr>`
            )
            .join('')}
        </tbody>
        <tfoot>
          <tr>
            <td></td>
            <td>JAMI QAYTGAN:</td>
            <td></td>
            <td></td>
            <td class="yx-right">${escapeHtml(formatMoney(d.totalReturnedPrice))}</td>
          </tr>
        </tfoot>
      </table>`
      : '';

    const payRowsHtml =
      d.payments.length > 0
        ? d.payments
            .map(
              (pay) => `
          <tr>
            <td class="yx-center">${pay.index}</td>
            <td>${escapeHtml(pay.typeLabel)}</td>
            <td class="yx-right"><strong>${escapeHtml(
              pay.amountUzs && pay.amountUzs > 0
                ? `${formatMoney(pay.amount)} (${formatNumber(pay.amountUzs)} so'm)`
                : formatMoney(pay.amount)
            )}</strong></td>
          </tr>`
            )
            .join('')
        : `<tr><td colspan="3" class="yx-center">Ushbu kunda to'lov qilinmagan</td></tr>`;

    const payFootHtml =
      d.payments.length > 0
        ? `<tfoot>
            <tr>
              <td></td>
              <td>JAMI TO'LOV:</td>
              <td class="yx-right">${escapeHtml(formatMoney(d.totalPayments))}</td>
            </tr>
          </tfoot>`
        : '';

    const debtText = getYukXatiDebtText(d);

    return `
      <div class="yx-title">YUK XATI № ${escapeHtml(d.docNumber)}</div>
      <div class="yx-meta">Sana: ${escapeHtml(d.dateFormatted)} &nbsp;|&nbsp; Mijoz: ${escapeHtml(
      d.clientName
    )}</div>
      <div class="yx-sec-title">1. Mahsulotlar</div>
      <table>
        <thead>
          <tr>
            <th class="yx-center">№</th>
            <th>Mahsulot nomi</th>
            <th class="yx-center">Dona</th>
            <th class="yx-right">Dona narxi</th>
            <th class="yx-right">Umumiy narx</th>
          </tr>
        </thead>
        <tbody>${prodRowsHtml}</tbody>
        ${prodFootHtml}
      </table>
      ${retSectionHtml}
      <div class="yx-sec-title">${hasReturns ? '3' : '2'}. To'lovlar</div>
      <table>
        <thead>
          <tr>
            <th class="yx-center">№</th>
            <th>To'lov turi</th>
            <th class="yx-right">To'lov summasi</th>
          </tr>
        </thead>
        <tbody>${payRowsHtml}</tbody>
        ${payFootHtml}
      </table>
      <div class="yx-debt">${escapeHtml(debtText)}</div>
    `;
  };

  const handlePrintPdf = async () => {
    if (!activeYukXati) return;
    const picked = await requestExportVariant({ actionLabel: 'Yuk xati (Chop etish)' });
    if (!picked) return;
    const yxVar: YukXatiVariant = picked === 'primary' ? 'standard' : 'secondary';
    setActiveVariant(yxVar);
    const htmlContent = buildPrintHtmlForVariant(activeYukXati, yxVar);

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
          <title>Yuk xati № ${escapeHtml(activeYukXati.docNumber)} — ${escapeHtml(
            activeYukXati.clientName
          )}</title>
          <style>
            @page { size: A4 portrait; margin: 0; }
            html, body {
              margin: 0;
              padding: 0;
              background: #fff;
              color: #000;
              -webkit-print-color-adjust: exact;
              print-color-adjust: exact;
            }
            body {
              font-family: Arial, "Segoe UI", Roboto, sans-serif;
              padding: 14mm;
              box-sizing: border-box;
            }
            .yx-title { font-size: 20px; font-weight: 800; margin-bottom: 10px; }
            .yx-meta { border: 1.5px solid #000; background: #f8fafc; padding: 10px 12px; font-size: 13px; font-weight: 700; margin-bottom: 16px; }
            .yx-sec-title { font-size: 13px; font-weight: 700; margin: 12px 0 6px; }
            table { width: 100%; border-collapse: collapse; margin-bottom: 14px; font-size: 11.5px; }
            thead { display: table-header-group; }
            tr { break-inside: avoid; }
            th, td { border: 1px solid #000; padding: 6px 8px; }
            th { background: #1e293b; color: #fff; font-weight: 700; }
            tfoot td { background: #e2e8f0; font-weight: 800; }
            .yx-center { text-align: center; }
            .yx-right { text-align: right; }
            .yx-debt { border: 2px solid #000; padding: 10px 14px; font-size: 14px; font-weight: 800; margin-top: 8px; background: #fff1f2; }
          </style>
        </head>
        <body>
          ${htmlContent}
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

  const hasDiscount = Boolean(activeYukXati && activeYukXati.totalDiscountAmount > 0);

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

              {/* Modal Document Body */}
              <div
                id="yuk-xati-printable-area"
                data-print-html={printHtmlPayload}
                className="p-4 sm:p-6 overflow-y-auto space-y-5 bg-white text-neutral-950"
              >
                {/* Top: Doc number + Sana + Mijoz nomi */}
                <div className="border-2 border-black bg-neutral-50 px-4 py-3 rounded-lg space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-300 pb-1.5">
                    <span className="text-sm sm:text-base font-extrabold tracking-wide text-black">
                      YUK XATI № <span className="font-mono">{activeYukXati.docNumber}</span>
                    </span>
                    <span className="text-xs sm:text-sm font-bold text-black">
                      Sana: <span className="font-mono">{activeYukXati.dateFormatted}</span>
                    </span>
                  </div>
                  <div className="text-sm sm:text-base font-extrabold text-black">
                    Mijoz: {activeYukXati.clientName}
                  </div>
                </div>

                {/* Table 1: Products (Always 5 columns — NO Chegirma column) */}
                <div className="space-y-1.5">
                  <h3 className="text-xs sm:text-sm font-extrabold uppercase tracking-wide text-black">
                    1. Mahsulotlar
                  </h3>
                  <div className="overflow-x-auto border border-black rounded-lg">
                    <table className="w-full text-left text-xs border-collapse min-w-[540px]">
                      <thead className="bg-neutral-900 text-white border-b border-black">
                        <tr>
                          <th className="py-2 px-2.5 text-center border-r border-black w-10">№</th>
                          <th className="py-2 px-2.5 border-r border-black">Mahsulot nomi</th>
                          <th className="py-2 px-2.5 text-center border-r border-black">Dona</th>
                          <th className="py-2 px-2.5 text-right border-r border-black">Dona narxi</th>
                          <th className="py-2 px-2.5 text-right">Umumiy narx</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-black">
                        {activeYukXati.products.length > 0 ? (
                          activeYukXati.products.map((p) => (
                            <tr key={p.index} className="hover:bg-neutral-50">
                              <td className="py-2 px-2.5 text-center font-mono font-bold border-r border-black">
                                {p.index}
                              </td>
                              <td className="py-2 px-2.5 font-medium border-r border-black leading-snug">
                                {activeVariant === 'standard' ? p.standardName : p.name}
                              </td>
                              <td className="py-2 px-2.5 text-center font-mono border-r border-black whitespace-nowrap">
                                {p.qtyDisplay}
                              </td>
                              <td className="py-2 px-2.5 text-right font-mono border-r border-black whitespace-nowrap">
                                {formatMoney(p.unitPrice)}
                              </td>
                              <td className="py-2 px-2.5 text-right font-mono font-bold whitespace-nowrap">
                                {formatMoney(p.baseTotal)}
                              </td>
                            </tr>
                          ))
                        ) : (
                          <tr>
                            <td
                              colSpan={5}
                              className="py-4 px-3 text-center text-neutral-500 italic"
                            >
                              Ushbu kunda mahsulot berilmagan
                            </td>
                          </tr>
                        )}
                      </tbody>
                      {activeYukXati.products.length > 0 && (
                        <tfoot className="bg-neutral-200 border-t-2 border-black font-extrabold text-black">
                          <tr>
                            <td className="py-2 px-2.5 border-r border-black" />
                            <td className="py-2 px-2.5 border-r border-black">JAMI:</td>
                            <td className="py-2 px-2.5 border-r border-black" />
                            <td className="py-2 px-2.5 border-r border-black" />
                            <td className="py-2 px-2.5 text-right font-mono whitespace-nowrap">
                              {formatMoney(activeYukXati.totalBasePrice)}
                            </td>
                          </tr>
                          {hasDiscount && (
                            <>
                              <tr className="bg-neutral-100 border-t border-black">
                                <td className="py-2 px-2.5 border-r border-black" />
                                <td className="py-2 px-2.5 border-r border-black">Chegirma:</td>
                                <td className="py-2 px-2.5 border-r border-black" />
                                <td className="py-2 px-2.5 border-r border-black" />
                                <td className="py-2 px-2.5 text-right font-mono text-rose-700 whitespace-nowrap">
                                  -{formatMoney(activeYukXati.totalDiscountAmount)}
                                </td>
                              </tr>
                              <tr className="bg-neutral-100 border-t border-black">
                                <td className="py-2 px-2.5 border-r border-black" />
                                <td className="py-2 px-2.5 border-r border-black">
                                  YAKUNIY SUMMA:
                                </td>
                                <td className="py-2 px-2.5 border-r border-black" />
                                <td className="py-2 px-2.5 border-r border-black" />
                                <td className="py-2 px-2.5 text-right font-mono whitespace-nowrap">
                                  {formatMoney(activeYukXati.totalDiscountedPrice)}
                                </td>
                              </tr>
                            </>
                          )}
                        </tfoot>
                      )}
                    </table>
                  </div>
                </div>

                {/* Table 2 (optional): Returned Products */}
                {activeYukXati.returnedProducts.length > 0 && (
                  <div className="space-y-1.5">
                    <h3 className="text-xs sm:text-sm font-extrabold uppercase tracking-wide text-black">
                      2. Qaytgan mahsulotlar
                    </h3>
                    <div className="overflow-x-auto border border-black rounded-lg">
                      <table className="w-full text-left text-xs border-collapse min-w-[540px]">
                        <thead className="bg-neutral-900 text-white border-b border-black">
                          <tr>
                            <th className="py-2 px-2.5 text-center border-r border-black w-10">№</th>
                            <th className="py-2 px-2.5 border-r border-black">Mahsulot nomi</th>
                            <th className="py-2 px-2.5 text-center border-r border-black">Soni</th>
                            <th className="py-2 px-2.5 text-right border-r border-black">Har biri narxi</th>
                            <th className="py-2 px-2.5 text-right">Umumiy narxi</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-black">
                          {activeYukXati.returnedProducts.map((r) => (
                            <tr key={r.index} className="hover:bg-neutral-50">
                              <td className="py-2 px-2.5 text-center font-mono font-bold border-r border-black">
                                {r.index}
                              </td>
                              <td className="py-2 px-2.5 font-medium border-r border-black leading-snug">
                                {activeVariant === 'standard' ? r.standardName : r.name}
                              </td>
                              <td className="py-2 px-2.5 text-center font-mono border-r border-black whitespace-nowrap">
                                {r.qtyDisplay}
                              </td>
                              <td className="py-2 px-2.5 text-right font-mono border-r border-black whitespace-nowrap">
                                {formatMoney(r.unitPrice)}
                              </td>
                              <td className="py-2 px-2.5 text-right font-mono font-bold whitespace-nowrap">
                                {formatMoney(r.totalPrice)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                        <tfoot className="bg-neutral-200 border-t-2 border-black font-extrabold text-black">
                          <tr>
                            <td className="py-2 px-2.5 border-r border-black" />
                            <td className="py-2 px-2.5 border-r border-black">JAMI QAYTGAN:</td>
                            <td className="py-2 px-2.5 border-r border-black" />
                            <td className="py-2 px-2.5 border-r border-black" />
                            <td className="py-2 px-2.5 text-right font-mono whitespace-nowrap">
                              {formatMoney(activeYukXati.totalReturnedPrice)}
                            </td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  </div>
                )}

                {/* Table 2/3: Payments */}
                <div className="space-y-1.5">
                  <h3 className="text-xs sm:text-sm font-extrabold uppercase tracking-wide text-black">
                    {activeYukXati.returnedProducts.length > 0 ? '3' : '2'}. To&apos;lovlar
                  </h3>
                  <div className="overflow-x-auto border border-black rounded-lg">
                    <table className="w-full text-left text-xs border-collapse min-w-[420px]">
                      <thead className="bg-neutral-900 text-white border-b border-black">
                        <tr>
                          <th className="py-2 px-2.5 text-center border-r border-black w-10">№</th>
                          <th className="py-2 px-2.5 border-r border-black">To&apos;lov turi</th>
                          <th className="py-2 px-2.5 text-right">To&apos;lov summasi</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-black">
                        {activeYukXati.payments.length > 0 ? (
                          activeYukXati.payments.map((pay) => (
                            <tr key={pay.index} className="hover:bg-neutral-50">
                              <td className="py-2 px-2.5 text-center font-mono font-bold border-r border-black">
                                {pay.index}
                              </td>
                              <td className="py-2 px-2.5 font-medium border-r border-black">
                                {pay.typeLabel}
                              </td>
                              <td className="py-2 px-2.5 text-right font-mono font-bold whitespace-nowrap">
                                {pay.amountUzs && pay.amountUzs > 0
                                  ? `${formatMoney(pay.amount)} (${formatNumber(pay.amountUzs)} so'm)`
                                  : formatMoney(pay.amount)}
                              </td>
                            </tr>
                          ))
                        ) : (
                          <tr>
                            <td
                              colSpan={3}
                              className="py-4 px-3 text-center text-neutral-500 italic"
                            >
                              Ushbu kunda to&apos;lov qilinmagan
                            </td>
                          </tr>
                        )}
                      </tbody>
                      {activeYukXati.payments.length > 0 && (
                        <tfoot className="bg-neutral-200 border-t-2 border-black font-extrabold text-black">
                          <tr>
                            <td className="py-2 px-2.5 border-r border-black" />
                            <td className="py-2 px-2.5 border-r border-black">JAMI TO&apos;LOV:</td>
                            <td className="py-2 px-2.5 text-right font-mono whitespace-nowrap">
                              {formatMoney(activeYukXati.totalPayments)}
                            </td>
                          </tr>
                        </tfoot>
                      )}
                    </table>
                  </div>
                </div>

                {/* Bottom: QOLDIQ */}
                <div
                  className={`border-2 border-black rounded-lg px-4 py-3 flex items-center justify-between gap-2 ${
                    activeYukXati.currentDebt > 0 ? 'bg-rose-50' : 'bg-emerald-50'
                  }`}
                >
                  <span className="text-sm sm:text-base font-extrabold text-black">Qoldiq:</span>
                  <span className="text-sm sm:text-base font-mono font-extrabold text-black">
                    {activeYukXati.currentDebt > 0
                      ? formatMoney(activeYukXati.currentDebt)
                      : '0 USD'}
                  </span>
                </div>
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
                  {entry.isEmptyClosed && (
                    <span
                      className="w-2.5 h-2.5 rounded-full bg-red-600 shrink-0"
                      title="Moliyaviy va mahsulot amaliyotisiz yopilgan"
                    />
                  )}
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
