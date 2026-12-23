import React from 'react';
import { formatMoney, formatNumber } from '../utils/format';
import { YukXatiData, YukXatiVariant } from '../utils/yukXatiPdf';

interface NakladnayaSheetProps {
  data: YukXatiData;
  variant: YukXatiVariant;
}

const DEFAULT_ROW_COUNT = 18;

export const NakladnayaSheet: React.FC<NakladnayaSheetProps> = ({ data, variant }) => {
  const hasDiscount = data.totalDiscountAmount > 0;
  const hasReturns = data.returnedProducts.length > 0;
  const hasPayments = data.payments.length > 0;

  const usedRows =
    data.products.length +
    (hasReturns ? data.returnedProducts.length + 2 : 0) +
    (hasPayments ? data.payments.length + 1 : 0);
  const fillerCount = Math.max(0, DEFAULT_ROW_COUNT - usedRows);

  return (
    <div className="mx-auto w-full max-w-[590px] bg-white text-[#0F2942] border border-[#4A9FD8] rounded-sm px-3.5 py-4 sm:px-5 sm:py-5 shadow-sm">
      {/* Top centered title */}
      <div className="text-center mb-2.5">
        <h1 className="text-lg sm:text-xl font-bold tracking-wide text-[#1E6FA8]">
          Накладная
        </h1>
      </div>

      {/* Doc number (left) & Date (right) with light-blue underlines */}
      <div className="flex items-end justify-between gap-3 mb-2 text-[11px] sm:text-xs">
        <div className="flex items-baseline gap-1 min-w-0">
          <span className="font-semibold text-[#1E6FA8] shrink-0">№</span>
          <span className="inline-block min-w-[95px] sm:min-w-[125px] border-b-[1.5px] border-[#4A9FD8] px-1 pb-0.5 font-mono font-bold text-[#0F2942] break-all">
            {data.docNumber}
          </span>
        </div>
        <div className="flex items-baseline gap-1 min-w-0">
          <span className="inline-block min-w-[95px] sm:min-w-[125px] border-b-[1.5px] border-[#4A9FD8] px-1 pb-0.5 font-mono font-bold text-center text-[#0F2942]">
            {data.dateFormatted}
          </span>
        </div>
      </div>

      {/* Buyer row */}
      <div className="flex items-baseline gap-1.5 mb-2.5 text-[11px] sm:text-xs">
        <span className="font-semibold text-[#1E6FA8] shrink-0">Покупатель</span>
        <span className="flex-1 min-w-0 border-b-[1.5px] border-[#4A9FD8] px-1 pb-0.5 font-bold text-[#0F2942] break-words">
          {data.clientName}
        </span>
      </div>

      {/* Compact 6-column bordered light-blue table */}
      <div className="w-full overflow-x-auto">
        <table className="w-full min-w-[440px] table-fixed border-collapse border-[1.5px] border-[#4A9FD8] text-[10px] sm:text-[11px] text-[#0F2942]">
          <colgroup>
            <col className="w-[5.2%]" />
            <col className="w-[46.2%]" />
            <col className="w-[10.8%]" />
            <col className="w-[8.1%]" />
            <col className="w-[14%]" />
            <col className="w-[15.7%]" />
          </colgroup>
          <thead>
            <tr className="bg-[#E3F2FD] text-[#0F2942]">
              <th className="border border-[#4A9FD8] py-1.5 px-0.5 text-center font-bold">№</th>
              <th className="border border-[#4A9FD8] py-1.5 px-1.5 text-center font-bold">
                Наименование
              </th>
              <th className="border border-[#4A9FD8] py-1.5 px-0.5 text-center font-bold leading-tight">
                Количество
              </th>
              <th className="border border-[#4A9FD8] py-1.5 px-0.5 text-center font-bold">Шт</th>
              <th className="border border-[#4A9FD8] py-1.5 px-1 text-center font-bold">Цена</th>
              <th className="border border-[#4A9FD8] py-1.5 px-1 text-center font-bold">Сумма</th>
            </tr>
          </thead>
          <tbody>
            {/* Sold product rows */}
            {data.products.map((p, idx) => (
              <tr key={`prod-${idx}`} className="h-[22px]">
                <td className="border border-[#4A9FD8] py-0.5 px-0.5 text-center font-mono font-medium text-[#1E6FA8]">
                  {idx + 1}
                </td>
                <td className="border border-[#4A9FD8] py-0.5 px-1.5 text-left font-medium leading-snug break-words">
                  {variant === 'standard' ? p.standardName : p.name}
                </td>
                <td className="border border-[#4A9FD8] py-0.5 px-0.5 text-center font-mono break-words">
                  {formatNumber(p.quantity)}
                </td>
                <td className="border border-[#4A9FD8] py-0.5 px-0.5 text-center font-mono break-words">
                  {formatNumber(p.quantity)}
                </td>
                <td className="border border-[#4A9FD8] py-0.5 px-1 text-right font-mono break-words">
                  {formatMoney(p.unitPrice)}
                </td>
                <td className="border border-[#4A9FD8] py-0.5 px-1 text-right font-mono font-semibold break-words">
                  {formatMoney(p.baseTotal)}
                </td>
              </tr>
            ))}

            {/* Returned Products ABOVE Итого */}
            {hasReturns && (
              <>
                <tr className="bg-[#EBF5FF]">
                  <td
                    colSpan={6}
                    className="border border-[#4A9FD8] py-1 px-1.5 text-left font-bold text-[#1E6FA8]"
                  >
                    Mahsulot qaytdi
                  </td>
                </tr>
                {data.returnedProducts.map((r) => (
                  <tr key={`ret-${r.index}`} className="h-[22px] bg-[#FAFDFF]">
                    <td className="border border-[#4A9FD8] py-0.5 px-0.5 text-center font-mono text-[#1E6FA8]">
                      {r.index}
                    </td>
                    <td className="border border-[#4A9FD8] py-0.5 px-1.5 text-left font-medium leading-snug break-words">
                      {variant === 'standard' ? r.standardName : r.name}
                    </td>
                    <td className="border border-[#4A9FD8] py-0.5 px-0.5 text-center font-mono break-words">
                      {formatNumber(r.quantity)}
                    </td>
                    <td className="border border-[#4A9FD8] py-0.5 px-0.5 text-center font-mono break-words">
                      {formatNumber(r.quantity)}
                    </td>
                    <td className="border border-[#4A9FD8] py-0.5 px-1 text-right font-mono break-words">
                      {formatMoney(r.unitPrice)}
                    </td>
                    <td className="border border-[#4A9FD8] py-0.5 px-1 text-right font-mono font-semibold break-words">
                      {formatMoney(r.totalPrice)}
                    </td>
                  </tr>
                ))}
                <tr className="bg-[#F4FAFF] font-bold">
                  <td colSpan={2} className="border border-[#4A9FD8] py-1 px-1.5 text-left">
                    Jami qaytgan
                  </td>
                  <td className="border border-[#4A9FD8] py-1 px-0.5" />
                  <td className="border border-[#4A9FD8] py-1 px-0.5" />
                  <td className="border border-[#4A9FD8] py-1 px-1" />
                  <td className="border border-[#4A9FD8] py-1 px-1 text-right font-mono font-bold break-words">
                    {formatMoney(data.totalReturnedPrice)}
                  </td>
                </tr>
              </>
            )}

            {/* Payments ABOVE Итого */}
            {hasPayments && (
              <>
                {data.payments.map((pay) => (
                  <tr key={`pay-${pay.index}`} className="h-[22px] bg-white">
                    <td
                      colSpan={2}
                      className="border border-[#4A9FD8] py-0.5 px-1.5 text-left font-semibold text-[#0F2942]"
                    >
                      To&apos;lov
                    </td>
                    <td
                      colSpan={3}
                      className="border border-[#4A9FD8] py-0.5 px-1.5 text-left font-medium text-[#0F2942] break-words"
                    >
                      {pay.typeLabel}
                      {pay.amountUzs && pay.amountUzs > 0
                        ? ` (${formatNumber(pay.amountUzs)} so'm)`
                        : ''}
                    </td>
                    <td className="border border-[#4A9FD8] py-0.5 px-1 text-right font-mono font-semibold break-words">
                      {formatMoney(pay.amount)}
                    </td>
                  </tr>
                ))}
                <tr className="bg-[#F4FAFF] font-bold">
                  <td colSpan={2} className="border border-[#4A9FD8] py-1 px-1.5 text-left">
                    Jami to&apos;lov
                  </td>
                  <td className="border border-[#4A9FD8] py-1 px-0.5" />
                  <td className="border border-[#4A9FD8] py-1 px-0.5" />
                  <td className="border border-[#4A9FD8] py-1 px-1" />
                  <td className="border border-[#4A9FD8] py-1 px-1 text-right font-mono font-bold break-words">
                    {formatMoney(data.totalPayments)}
                  </td>
                </tr>
              </>
            )}

            {/* Compact blank filler rows to complete the 18-row invoice pad */}
            {Array.from({ length: fillerCount }, (_, idx) => (
              <tr key={`blank-${idx}`} className="h-[21px]">
                <td className="border border-[#4A9FD8] py-0.5 px-0.5 text-center font-mono text-[#1E6FA8]">
                  {usedRows + idx + 1}
                </td>
                <td className="border border-[#4A9FD8] py-0.5 px-1.5" />
                <td className="border border-[#4A9FD8] py-0.5 px-0.5" />
                <td className="border border-[#4A9FD8] py-0.5 px-0.5" />
                <td className="border border-[#4A9FD8] py-0.5 px-1" />
                <td className="border border-[#4A9FD8] py-0.5 px-1" />
              </tr>
            ))}

            {/* Merged row: Итого (№ + Наименование merged via colSpan=2) */}
            <tr className="bg-[#E3F2FD] font-bold">
              <td
                colSpan={2}
                className="border border-[#4A9FD8] py-1 px-1.5 text-left font-bold text-[#0F2942]"
              >
                Итого
              </td>
              <td className="border border-[#4A9FD8] py-1 px-0.5" />
              <td className="border border-[#4A9FD8] py-1 px-0.5" />
              <td className="border border-[#4A9FD8] py-1 px-1" />
              <td className="border border-[#4A9FD8] py-1 px-1 text-right font-mono font-bold break-words">
                {formatMoney(data.totalBasePrice)}
              </td>
            </tr>

            {/* Optional Discount rows */}
            {hasDiscount && (
              <>
                <tr className="bg-[#F4FAFF] font-semibold">
                  <td colSpan={2} className="border border-[#4A9FD8] py-1 px-1.5 text-left">
                    Chegirma
                  </td>
                  <td className="border border-[#4A9FD8] py-1 px-0.5" />
                  <td className="border border-[#4A9FD8] py-1 px-0.5" />
                  <td className="border border-[#4A9FD8] py-1 px-1" />
                  <td className="border border-[#4A9FD8] py-1 px-1 text-right font-mono font-bold text-[#B42318] break-words">
                    -{formatMoney(data.totalDiscountAmount)}
                  </td>
                </tr>
                <tr className="bg-[#E3F2FD] font-bold">
                  <td colSpan={2} className="border border-[#4A9FD8] py-1 px-1.5 text-left">
                    Chegirmadan keyingi summa
                  </td>
                  <td className="border border-[#4A9FD8] py-1 px-0.5" />
                  <td className="border border-[#4A9FD8] py-1 px-0.5" />
                  <td className="border border-[#4A9FD8] py-1 px-1" />
                  <td className="border border-[#4A9FD8] py-1 px-1 text-right font-mono font-bold break-words">
                    {formatMoney(data.totalDiscountedPrice)}
                  </td>
                </tr>
              </>
            )}

            {/* Final row: Hozirgi qoldiq */}
            <tr className="bg-[#E3F2FD] font-extrabold text-[10.5px] sm:text-[11.5px]">
              <td colSpan={2} className="border border-[#4A9FD8] py-1.5 px-1.5 text-left text-[#0F2942]">
                Hozirgi qoldiq
              </td>
              <td className="border border-[#4A9FD8] py-1.5 px-0.5" />
              <td className="border border-[#4A9FD8] py-1.5 px-0.5" />
              <td className="border border-[#4A9FD8] py-1.5 px-1" />
              <td className="border border-[#4A9FD8] py-1.5 px-1 text-right font-mono font-extrabold text-[#0F2942] break-words">
                {data.currentDebt > 0 ? formatMoney(data.currentDebt) : '0 USD'}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* Signatures row */}
      <div className="mt-5 flex flex-wrap items-end justify-between gap-4 text-[10.5px] sm:text-xs text-[#0F2942]">
        <div className="flex items-end gap-1.5 flex-1 min-w-[165px]">
          <span className="font-semibold text-[#1E6FA8] shrink-0">Покупатель(подпись)</span>
          <span className="flex-1 min-w-[55px] border-b-[1.5px] border-[#4A9FD8] mb-0.5" />
        </div>
        <div className="flex items-end gap-1.5 flex-1 min-w-[165px]">
          <span className="font-semibold text-[#1E6FA8] shrink-0">Продавец(подпись)</span>
          <span className="flex-1 min-w-[55px] border-b-[1.5px] border-[#4A9FD8] mb-0.5" />
        </div>
      </div>
    </div>
  );
};
