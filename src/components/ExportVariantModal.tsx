import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Layers, ListFilter, X } from 'lucide-react';
import {
  settleExportVariantRequest,
  subscribeExportVariantRequests,
} from '../utils/exportVariantPrompt';

export const ExportVariantModal: React.FC = () => {
  const [request, setRequest] = useState<{
    id: number;
    actionLabel?: string;
  } | null>(null);

  useEffect(() => {
    return subscribeExportVariantRequests((req) => {
      if (!req) {
        setRequest(null);
      } else {
        setRequest({
          id: req.id,
          actionLabel: req.options.actionLabel,
        });
      }
    });
  }, []);

  useEffect(() => {
    if (!request) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        settleExportVariantRequest(request.id, null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [request]);

  if (!request || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[10050] bg-neutral-950/70 backdrop-blur-[2px] flex items-center justify-center p-4 animate-in fade-in duration-150"
      onClick={() => settleExportVariantRequest(request.id, null)}
    >
      <div
        className="w-full max-w-md bg-white rounded-2xl border border-black shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="export-variant-title"
      >
        <div className="px-5 py-3.5 bg-neutral-900 text-white flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <Layers className="w-4 h-4 text-emerald-400 shrink-0" />
            <h3 id="export-variant-title" className="text-sm font-bold truncate">
              {request.actionLabel
                ? `${request.actionLabel} — variantni tanlang`
                : 'Qaysi variantda chiqarilsin?'}
            </h3>
          </div>
          <button
            type="button"
            onClick={() => settleExportVariantRequest(request.id, null)}
            className="p-1.5 rounded-lg hover:bg-neutral-700 text-neutral-300 hover:text-white transition cursor-pointer shrink-0"
            title="Bekor qilish"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3 bg-white">
          <p className="text-xs text-neutral-600 leading-relaxed">
            Hujjat yoki jadvaldagi mahsulot nomlari qaysi variantda shakllantirilishini tanlang:
          </p>

          <div className="grid grid-cols-1 gap-2.5">
            <button
              type="button"
              onClick={() => settleExportVariantRequest(request.id, 'primary')}
              className="w-full text-left px-4 py-3.5 rounded-xl border-2 border-neutral-900 bg-neutral-900 hover:bg-neutral-800 text-white transition cursor-pointer flex items-center justify-between gap-3"
            >
              <div>
                <div className="text-sm font-extrabold">1-variant</div>
                <div className="text-[11px] text-neutral-300 mt-0.5">
                  Ombordagi asosiy mahsulot nomi bilan
                </div>
              </div>
              <ListFilter className="w-4 h-4 text-emerald-400 shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => settleExportVariantRequest(request.id, 'secondary')}
              className="w-full text-left px-4 py-3.5 rounded-xl border-2 border-emerald-700 bg-emerald-50 hover:bg-emerald-100 text-neutral-950 transition cursor-pointer flex items-center justify-between gap-3"
            >
              <div>
                <div className="text-sm font-extrabold text-emerald-950">2-variant</div>
                <div className="text-[11px] text-emerald-800 mt-0.5">
                  Ikkilamchi nom bilan (kiritilmagan bo&apos;lsa asosiy nom chiqadi)
                </div>
              </div>
              <Layers className="w-4 h-4 text-emerald-700 shrink-0" />
            </button>
          </div>

          <div className="pt-1 flex justify-end">
            <button
              type="button"
              onClick={() => settleExportVariantRequest(request.id, null)}
              className="px-4 py-2 rounded-xl border border-neutral-300 text-xs font-bold text-neutral-700 hover:bg-neutral-100 transition cursor-pointer"
            >
              Bekor qilish
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};
