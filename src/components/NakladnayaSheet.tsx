import React from 'react';
import { formatMoney, formatNumber } from '../utils/format';
import { YukXatiData, YukXatiVariant } from '../utils/yukXatiPdf';

interface NakladnayaSheetProps {
  data: YukXatiData;
  variant: YukXatiVariant;
}

export const NakladnayaSheet: React.FC<NakladnayaSheetProps> = ({ data, variant }) => {
  const hasDiscount = data.totalDiscountAmount > 0;
  const hasReturns = data.returnedProducts.length > 0;
  const hasPayments = data.payments.length > 0;

  return (
    <div className="mx-auto w-full max-w-[640px] bg-white text-[#0F2942] border border-[#4A9FD8] rounded-sm px-2 py-2.5 sm:px-5 sm:py-5 shadow-sm">
      {/* Top centered title */}
      <div className="text-center mb-1.5 sm:mb-2.5">
        <h1 className="text-base sm:text-xl font-bold tracking-wide text-[#1E6FA8]">
          Накладная
        </h1>
      </div>

      {/* Doc number (left) & Date (right) with light-blue underlines */}
      <div className="flex items-end justify-between gap-1.5 sm:gap-3 mb-1.5 sm:mb-2 text-[9.5px] sm:text-xs">
        <div className="flex items-baseline gap-1 min-w-0">
          <span className="font-semibold text-[#1E6FA8] shrink-0">№</span>
          <span className="inline-block min-w-[68px] sm:min-w-[125px] border-b-[1.5px] border-[#4A9FD8] px-0.5 sm:px-1 pb-0.5 font-mono font-bold text-[#0F2942] break-all">
            {data.docNumber}
          </span>
        </div>
        <div className="flex items-baseline gap-1 min-w-0">
          <span className="inline-block min-w-[68px] sm:min-w-[125px] border-b-[1.5px] border-[#4A9FD8] px-0.5 sm:px-1 pb-0.5 font-mono font-bold text-center text-[#0F2942]">
            {data.dateFormatted}
          </span>
        </div>
      </div>

      {/* Optional exchange rate directly under the right-aligned date */}
      {data.exchangeRate && data.exchangeRate >= 1 && (
        <div className="flex justify-end mb-1.5 sm:mb-2 text-[9.5px] sm:text-xs">
          <span className="font-mono font-bold text-[#1E6FA8]">
            $1 = {formatNumber(data.exchangeRate)} so&apos;m
          </span>
        </div>
      )}

      {/* Buyer row (above Долг до продажи) */}
      <div className="flex items-baseline gap-1 sm:gap-1.5 mb-1.5 sm:mb-2 text-[9.5px] sm:text-xs">
        <span className="font-semibold text-[#1E6FA8] shrink-0">Покупатель</span>
        <span className="flex-1 min-w-0 border-b-[1.5px] border-[#4A9FD8] px-0.5 sm:px-1 pb-0.5 font-bold text-[#0F2942] break-words">
          {data.clientName}
        </span>
      </div>

      {/* Долг до продажи directly under Покупатель */}
      <div className="flex items-baseline gap-1.5 mb-2 sm:mb-2.5 text-[9.5px] sm:text-xs">
        <span className="font-semibold text-[#1E6FA8] shrink-0">Долг до продажи:</span>
        <span className="font-mono font-bold text-[#0F2942]">
          {data.debtBeforeSale > 0 ? formatMoney(data.debtBeforeSale) : '0 USD'}
        </span>
      </div>

      {/* Compact content-fitted 6-column bordered light-blue table */}
      <div className="w-full overflow-x-auto">
        <table className="w-full table-auto border-collapse border-[1.5px] border-[#4A9FD8] text-[9px] sm:text-[11px] leading-tight text-[#0F2942]">
          <thead>
            <tr className="bg-[#E3F2FD] text-[#0F2942]">
              <th className="w-px whitespace-nowrap border border-[#4A9FD8] py-1 sm:py-1.5 px-1.5 sm:px-2 text-center font-bold">
                №
              </th>
              <th className="border border-[#4A9FD8] py-1 sm:py-1.5 px-1.5 sm:px-2.5 text-center font-bold break-words">
                Наименование
              </th>
              <th className="w-px whitespace-nowrap border border-[#4A9FD8] py-1 sm:py-1.5 px-1.5 sm:px-2 text-center font-bold">
                Кол-во
              </th>
              <th className="w-px whitespace-nowrap border border-[#4A9FD8] py-1 sm:py-1.5 px-1.5 sm:px-2 text-center font-bold">
                Шт
              </th>
              <th className="w-px whitespace-nowrap border border-[#4A9FD8] py-1 sm:py-1.5 px-1.5 sm:px-2.5 text-center font-bold">
                Цена
              </th>
              <th className="w-px whitespace-nowrap border border-[#4A9FD8] py-1 sm:py-1.5 px-1.5 sm:px-2.5 text-center font-bold">
                Сумма
              </th>
            </tr>
          </thead>
          <tbody>
            {/* Sold product rows */}
            {data.products.map((p, idx) => (
              <tr key={`prod-${idx}`}>
                <td className="w-px whitespace-nowrap border border-[#4A9FD8] py-1 px-1.5 sm:px-2 text-center font-mono font-medium text-[#1E6FA8]">
                  {idx + 1}
                </td>
                <td className="border border-[#4A9FD8] py-1 px-1.5 sm:px-2.5 text-left font-medium leading-snug break-words">
                  {variant === 'standard' ? p.standardName : p.name}
                </td>
                <td className="w-px whitespace-nowrap border border-[#4A9FD8] py-1 px-1.5 sm:px-2 text-center font-mono tabular-nums">
                  {formatNumber(p.quantity)}
                </td>
                <td className="w-px whitespace-nowrap border border-[#4A9FD8] py-1 px-1.5 sm:px-2 text-center font-mono tabular-nums">
                  {formatNumber(p.quantity)}
                </td>
                <td className="w-px whitespace-nowrap border border-[#4A9FD8] py-1 px-1.5 sm:px-2.5 text-right font-mono tabular-nums">
                  {formatMoney(p.unitPrice)}
                </td>
                <td className="w-px whitespace-nowrap border border-[#4A9FD8] py-1 px-1.5 sm:px-2.5 text-right font-mono font-semibold tabular-nums">
                  {formatMoney(p.baseTotal)}
                </td>
              </tr>
            ))}

            {/* Returned Products Section (centered header) */}
            {hasReturns && (
              <>
                <tr className="bg-[#EBF5FF]">
                  <td
                    colSpan={6}
                    className="border border-[#4A9FD8] py-1 px-2 text-center font-extrabold text-[#1E6FA8] tracking-wide"
                  >
                    Mahsulot qaytarish
                  </td>
                </tr>
                {data.returnedProducts.map((r) => (
                  <tr key={`ret-${r.index}`} className="bg-[#FAFDFF]">
                    <td className="w-px whitespace-nowrap border border-[#4A9FD8] py-1 px-1.5 sm:px-2 text-center font-mono text-[#1E6FA8]">
                      {r.index}
                    </td>
                    <td className="border border-[#4A9FD8] py-1 px-1.5 sm:px-2.5 text-left font-medium leading-snug break-words">
                      {variant === 'standard' ? r.standardName : r.name}
                    </td>
                    <td className="w-px whitespace-nowrap border border-[#4A9FD8] py-1 px-1.5 sm:px-2 text-center font-mono tabular-nums">
                      {formatNumber(r.quantity)}
                    </td>
                    <td className="w-px whitespace-nowrap border border-[#4A9FD8] py-1 px-1.5 sm:px-2 text-center font-mono tabular-nums">
                      {formatNumber(r.quantity)}
                    </td>
                    <td className="w-px whitespace-nowrap border border-[#4A9FD8] py-1 px-1.5 sm:px-2.5 text-right font-mono tabular-nums">
                      {formatMoney(r.unitPrice)}
                    </td>
                    <td className="w-px whitespace-nowrap border border-[#4A9FD8] py-1 px-1.5 sm:px-2.5 text-right font-mono font-semibold tabular-nums">
                      {formatMoney(r.totalPrice)}
                    </td>
                  </tr>
                ))}
                <tr className="bg-[#F4FAFF] font-bold">
                  <td colSpan={5} className="border border-[#4A9FD8] py-1 px-2 text-left">
                    Jami qaytgan
                  </td>
                  <td className="w-px whitespace-nowrap border border-[#4A9FD8] py-1 px-1.5 sm:px-2.5 text-right font-mono font-bold tabular-nums">
                    {formatMoney(data.totalReturnedPrice)}
                  </td>
                </tr>
              </>
            )}

            {/* Payments Section (centered header) */}
            {hasPayments && (
              <>
                <tr className="bg-[#EBF5FF]">
                  <td
                    colSpan={6}
                    className="border border-[#4A9FD8] py-1 px-2 text-center font-extrabold text-[#1E6FA8] tracking-wide"
                  >
                    To&apos;lov
                  </td>
                </tr>
                {data.payments.map((pay) => (
                  <tr key={`pay-${pay.index}`} className="bg-white">
                    <td className="w-px whitespace-nowrap border border-[#4A9FD8] py-1 px-1.5 sm:px-2 text-center font-mono text-[#1E6FA8]">
                      {pay.index}
                    </td>
                    <td
                      colSpan={4}
                      className="border border-[#4A9FD8] py-1 px-1.5 sm:px-2.5 text-left font-medium text-[#0F2942] break-words"
                    >
                      {pay.typeLabel}
                      {pay.amountUzs && pay.amountUzs > 0
                        ? ` (${formatNumber(pay.amountUzs)} so'm)`
                        : ''}
                    </td>
                    <td className="w-px whitespace-nowrap border border-[#4A9FD8] py-1 px-1.5 sm:px-2.5 text-right font-mono font-semibold tabular-nums">
                      {formatMoney(pay.amount)}
                    </td>
                  </tr>
                ))}
                <tr className="bg-[#F4FAFF] font-bold">
                  <td colSpan={5} className="border border-[#4A9FD8] py-1 px-2 text-left">
                    Jami to&apos;lov
                  </td>
                  <td className="w-px whitespace-nowrap border border-[#4A9FD8] py-1 px-1.5 sm:px-2.5 text-right font-mono font-bold tabular-nums">
                    {formatMoney(data.totalPayments)}
                  </td>
                </tr>
              </>
            )}

            {/* Merged row: Итого */}
            <tr className="bg-[#E3F2FD] font-bold">
              <td
                colSpan={5}
                className="border border-[#4A9FD8] py-1 px-2 text-left font-bold text-[#0F2942]"
              >
                Итого
              </td>
              <td className="w-px whitespace-nowrap border border-[#4A9FD8] py-1 px-1.5 sm:px-2.5 text-right font-mono font-bold tabular-nums">
                {formatMoney(data.totalBasePrice)}
              </td>
            </tr>

            {/* Optional Discount rows (numbers only, no labels) */}
            {hasDiscount && (
              <>
                <tr className="bg-[#F4FAFF]">
                  <td colSpan={5} className="border border-[#4A9FD8] py-1 px-2 text-left" />
                  <td className="w-px whitespace-nowrap border border-[#4A9FD8] py-1 px-1.5 sm:px-2.5 text-right font-mono font-normal text-black tabular-nums">
                    -{formatMoney(data.totalDiscountAmount)}
                  </td>
                </tr>
                <tr className="bg-[#E3F2FD]">
                  <td colSpan={5} className="border border-[#4A9FD8] py-1 px-2 text-left" />
                  <td className="w-px whitespace-nowrap border border-[#4A9FD8] py-1 px-1.5 sm:px-2.5 text-right font-mono font-semibold text-black tabular-nums">
                    {formatMoney(data.totalDiscountedPrice)}
                  </td>
                </tr>
              </>
            )}

            {/* Final row: Hozirgi qoldiq */}
            <tr className="bg-[#E3F2FD] font-extrabold text-[9.5px] sm:text-[11.5px]">
              <td colSpan={5} className="border border-[#4A9FD8] py-1.5 px-2 text-left text-[#0F2942]">
                Hozirgi qoldiq
              </td>
              <td className="w-px whitespace-nowrap border border-[#4A9FD8] py-1.5 px-1.5 sm:px-2.5 text-right font-mono font-extrabold text-[#0F2942] tabular-nums">
                {data.currentDebt > 0 ? formatMoney(data.currentDebt) : '0 USD'}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* Signatures row */}
      <div className="mt-3.5 sm:mt-5 flex items-end justify-between gap-2 sm:gap-4 text-[8.5px] sm:text-xs text-[#0F2942]">
        <div className="flex items-end gap-1 sm:gap-1.5 flex-1 min-w-0">
          <span className="font-semibold text-[#1E6FA8] shrink-0 whitespace-nowrap">Покупатель(подпись)</span>
          <span className="flex-1 min-w-[16px] sm:min-w-[55px] border-b-[1.5px] border-[#4A9FD8] mb-0.5" />
        </div>
        <div className="flex items-end gap-1 sm:gap-1.5 flex-1 min-w-0">
          <span className="font-semibold text-[#1E6FA8] shrink-0 whitespace-nowrap">Продавец(подпись)</span>
          <span className="flex-1 min-w-[16px] sm:min-w-[55px] border-b-[1.5px] border-[#4A9FD8] mb-0.5" />
        </div>
      </div>
    </div>
  );
};
