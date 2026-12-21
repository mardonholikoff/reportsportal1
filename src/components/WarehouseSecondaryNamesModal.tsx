import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Languages, Save, Search, X } from 'lucide-react';
import { WarehouseProduct } from '../types';
import { storageService } from '../services/storage';
import { addSystemLog, syncWarehouseProductsBulkToFirestore } from '../services/firebase';
import { matchesWarehouseProductSearch } from '../utils/searchMatch';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { OFFLINE_READ_ONLY_MESSAGE, guardOfflineMutation } from '../utils/offlineGuard';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  products: WarehouseProduct[];
  currentUsername?: string;
}

export const WarehouseSecondaryNamesModal: React.FC<Props> = ({
  isOpen,
  onClose,
  products,
  currentUsername,
}) => {
  const isOnline = useOnlineStatus();
  const [searchQuery, setSearchQuery] = useState('');
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [isSaving, setIsSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const initial: Record<string, string> = {};
    products.forEach((p) => {
      initial[p.id] = p.secondaryName || '';
    });
    setDrafts(initial);
    setSaveMessage(null);
  }, [isOpen, products]);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim();
    if (!q) return products;
    return products.filter((p) => matchesWarehouseProductSearch(p, q));
  }, [products, searchQuery]);

  const dirtyCount = useMemo(() => {
    let count = 0;
    products.forEach((p) => {
      const currentVal = (drafts[p.id] ?? p.secondaryName ?? '').replace(/\s+/g, ' ').trim();
      const origVal = (p.secondaryName || '').replace(/\s+/g, ' ').trim();
      if (currentVal !== origVal) {
        count += 1;
      }
    });
    return count;
  }, [products, drafts]);

  const filledCount = useMemo(() => {
    let count = 0;
    products.forEach((p) => {
      const val = (drafts[p.id] ?? p.secondaryName ?? '').trim();
      if (val) count += 1;
    });
    return count;
  }, [products, drafts]);

  const handleSave = async () => {
    if (isSaving) return;
    if (guardOfflineMutation('Ikkilamchi nomlarni saqlash')) return;
    setIsSaving(true);
    setSaveMessage(null);
    try {
      const updates = products.map((p) => ({
        id: p.id,
        secondaryName: (drafts[p.id] ?? p.secondaryName ?? '').replace(/\s+/g, ' ').trim(),
      }));

      const changedProducts = storageService.updateWarehouseSecondaryNames(updates);
      if (changedProducts.length > 0) {
        await syncWarehouseProductsBulkToFirestore(changedProducts);
        addSystemLog({
          userId: currentUsername || 'adminc',
          userRole: 'admin',
          actionType: 'ombor_kirimi',
          actionTitle: `Ikkilamchi mahsulot nomlari yangilandi (${changedProducts.length} ta)`,
          details: `${changedProducts.length} ta ombor mahsulotining ikkilamchi nomi saqlandi.`,
          metadata: {
            updatedCount: changedProducts.length,
          },
        });
        setSaveMessage(`${changedProducts.length} ta mahsulotning ikkilamchi nomi saqlandi.`);
      } else {
        setSaveMessage("O'zgarishlar aniqlanmadi.");
      }
    } finally {
      setIsSaving(false);
    }
  };

  if (!isOpen || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[9995] bg-neutral-900/70 backdrop-blur-xs flex items-center justify-center p-1.5 sm:p-4 animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        className="w-full max-w-5xl max-h-[94vh] bg-white rounded-2xl sm:rounded-3xl border border-black shadow-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-3.5 bg-neutral-900 text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-white/10 border border-white/20 flex items-center justify-center shrink-0">
              <Languages className="w-4 h-4 text-emerald-400" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-bold truncate">
                Ikkilamchi nomlar ({products.length} ta mahsulot)
              </h2>
              <p className="text-[11px] text-neutral-300 truncate">
                2-variant print, PDF, PNG, Excel va ulashishda chiqadigan ikkilamchi nomlar
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleSave}
              disabled={!isOnline || isSaving || dirtyCount === 0}
              title={!isOnline ? OFFLINE_READ_ONLY_MESSAGE : undefined}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-bold transition cursor-pointer shadow-xs"
            >
              <Save className="w-3.5 h-3.5" />
              <span>
                {isSaving
                  ? 'Saqlanmoqda...'
                  : dirtyCount > 0
                  ? `Saqlash (${dirtyCount})`
                  : 'Saqlash'}
              </span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition cursor-pointer"
              title="Yopish"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Search & Info Bar */}
        <div className="px-4 py-3 bg-neutral-50 border-b border-neutral-300 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Mahsulot nomi, brendi, markasi yoki ikkilamchi nomi bo'yicha qidirish..."
              className="w-full pl-9 pr-3 py-2 bg-white rounded-xl border border-neutral-300 text-xs sm:text-sm focus:outline-neutral-900"
            />
          </div>
          <div className="flex items-center gap-2 text-xs font-semibold text-neutral-700">
            <span className="px-2.5 py-1.5 rounded-lg bg-white border border-neutral-300 font-mono">
              Kiritilgan: {filledCount} / {products.length}
            </span>
            {dirtyCount > 0 && (
              <span className="px-2.5 py-1.5 rounded-lg bg-amber-100 border border-amber-400 text-amber-950 font-bold">
                Saqlanmagan: {dirtyCount} ta
              </span>
            )}
          </div>
        </div>

        {saveMessage && (
          <div className="px-4 py-2 bg-emerald-50 border-b border-emerald-300 text-emerald-900 text-xs font-bold flex items-center gap-2 shrink-0">
            <Check className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>{saveMessage}</span>
          </div>
        )}

        {/* Table */}
        <div className="flex-1 overflow-y-auto p-3 sm:p-4 bg-white">
          <div className="overflow-x-auto border border-black rounded-xl">
            <table className="w-full text-left border-collapse text-xs min-w-[600px]">
              <thead className="bg-neutral-900 text-white sticky top-0 z-10 border-b border-black">
                <tr>
                  <th className="py-2.5 px-3 text-center border-r border-black w-14">№</th>
                  <th className="py-2.5 px-3 border-r border-black w-[42%]">Mahsulot nomi</th>
                  <th className="py-2.5 px-3">Ikkilamchi nomi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black">
                {filteredProducts.length > 0 ? (
                  filteredProducts.map((p, idx) => {
                    const currentVal = drafts[p.id] ?? p.secondaryName ?? '';
                    const origVal = (p.secondaryName || '').replace(/\s+/g, ' ').trim();
                    const isModified = currentVal.replace(/\s+/g, ' ').trim() !== origVal;
                    const marks = [p.mark1, p.mark2, ...(p.extraMarks || [])]
                      .filter(Boolean)
                      .join(', ');
                    return (
                      <tr
                        key={p.id}
                        className={isModified ? 'bg-amber-50/60' : 'hover:bg-neutral-50'}
                      >
                        <td className="py-2 px-3 text-center font-mono font-bold text-neutral-800 border-r border-black align-middle">
                          {idx + 1}
                        </td>
                        <td className="py-2 px-3 border-r border-black align-middle">
                          <div className="font-bold text-neutral-950 leading-snug">
                            {p.name}
                          </div>
                          {(p.brand || marks) && (
                            <div className="text-[11px] text-neutral-500 mt-0.5">
                              {[p.brand, marks].filter(Boolean).join(' • ')}
                            </div>
                          )}
                        </td>
                        <td className="py-1.5 px-2.5 align-middle">
                          <input
                            type="text"
                            maxLength={250}
                            disabled={!isOnline}
                            title={!isOnline ? OFFLINE_READ_ONLY_MESSAGE : undefined}
                            value={currentVal}
                            onChange={(e) => {
                              const val = e.target.value;
                              setSaveMessage(null);
                              setDrafts((prev) => ({
                                ...prev,
                                [p.id]: val,
                              }));
                            }}
                            placeholder="Ikkilamchi nomini kiriting..."
                            className={`w-full px-3 py-2 rounded-lg border text-xs font-medium text-neutral-950 focus:outline-none focus:ring-2 disabled:bg-neutral-100 disabled:cursor-not-allowed ${
                              isModified
                                ? 'border-amber-500 bg-white focus:ring-amber-500/30'
                                : 'border-neutral-300 bg-white focus:border-neutral-900 focus:ring-neutral-900/15'
                            }`}
                          />
                        </td>
                      </tr>
                    );
                  })
                ) : (
                  <tr>
                    <td
                      colSpan={3}
                      className="py-8 text-center text-neutral-500 font-medium"
                    >
                      Qidiruv bo&apos;yicha mahsulot topilmadi
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Bottom Save Footer */}
        <div className="px-5 py-3 bg-neutral-50 border-t border-neutral-300 flex items-center justify-between gap-3 shrink-0">
          <span className="text-[11px] text-neutral-600">
            Ikkilamchi nom bo&apos;sh qoldirilsa, 2-variantda asosiy mahsulot nomi chiqadi.
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-neutral-300 bg-white hover:bg-neutral-100 text-xs font-bold text-neutral-700 transition cursor-pointer"
            >
              Yopish
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={!isOnline || isSaving || dirtyCount === 0}
              title={!isOnline ? OFFLINE_READ_ONLY_MESSAGE : undefined}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-bold transition cursor-pointer shadow-xs"
            >
              <Save className="w-3.5 h-3.5" />
              <span>
                {isSaving
                  ? 'Saqlanmoqda...'
                  : dirtyCount > 0
                  ? `Saqlash (${dirtyCount})`
                  : 'Saqlash'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};
