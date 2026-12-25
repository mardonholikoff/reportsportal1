import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Layers, Save, Search, X } from 'lucide-react';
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
  onSaved?: (changed: WarehouseProduct[]) => void;
}

export const BulkEditWarehouseProductsModal: React.FC<Props> = ({
  isOpen,
  onClose,
  products,
  currentUsername,
  onSaved,
}) => {
  const isOnline = useOnlineStatus();
  const [searchQuery, setSearchQuery] = useState('');
  const [filterGroup, setFilterGroup] = useState<string>('all');
  const [filterBrand, setFilterBrand] = useState<string>('all');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const [applyGroup, setApplyGroup] = useState(false);
  const [groupValue, setGroupValue] = useState('');

  const [applyBrand, setApplyBrand] = useState(false);
  const [brandValue, setBrandValue] = useState('');

  const [isSaving, setIsSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setSearchQuery('');
    setFilterGroup('all');
    setFilterBrand('all');
    setSelectedIds(new Set());
    setApplyGroup(false);
    setGroupValue('');
    setApplyBrand(false);
    setBrandValue('');
    setSaveMessage(null);
    setErrorMessage(null);
  }, [isOpen]);

  const uniqueGroups = useMemo(() => {
    const set = new Set<string>();
    products.forEach((p) => {
      const g = (p.productGroup || '').trim();
      if (g) set.add(g);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'uz'));
  }, [products]);

  const uniqueBrands = useMemo(() => {
    const set = new Set<string>();
    products.forEach((p) => {
      const b = (p.brand || '').trim();
      if (b) set.add(b);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'uz'));
  }, [products]);

  const filteredProducts = useMemo(() => {
    return products.filter((p) => {
      const matchesSearch = !searchQuery.trim() || matchesWarehouseProductSearch(p, searchQuery);
      const pGroup = (p.productGroup || '').trim();
      const matchesGroup =
        filterGroup === 'all' ||
        (filterGroup === '__empty__' ? !pGroup : pGroup === filterGroup);
      const matchesBrand = filterBrand === 'all' || (p.brand || '').trim() === filterBrand;
      return matchesSearch && matchesGroup && matchesBrand;
    });
  }, [products, searchQuery, filterGroup, filterBrand]);

  const allFilteredSelected =
    filteredProducts.length > 0 && filteredProducts.every((p) => selectedIds.has(p.id));

  const toggleSelectOne = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAllFiltered = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allFilteredSelected) {
        filteredProducts.forEach((p) => next.delete(p.id));
      } else {
        filteredProducts.forEach((p) => next.add(p.id));
      }
      return next;
    });
  };

  const handleSave = async () => {
    if (isSaving) return;
    if (guardOfflineMutation('Mahsulotlarni guruhlab tahrirlash')) return;
    setErrorMessage(null);
    setSaveMessage(null);

    if (selectedIds.size === 0) {
      setErrorMessage('Kamida bitta mahsulot tanlang.');
      return;
    }
    if (!applyGroup && !applyBrand) {
      setErrorMessage("O'zgartirish uchun Mahsulot guruhi yoki Brend bandidan birini belgilang.");
      return;
    }
    if (applyBrand && !brandValue.trim()) {
      setErrorMessage("Yangi brend nomini kiriting yoki Brend bandini o'chirib qo'ying.");
      return;
    }

    setIsSaving(true);
    try {
      const patch: { productGroup?: string; brand?: string } = {};
      if (applyGroup) patch.productGroup = groupValue.trim();
      if (applyBrand) patch.brand = brandValue.trim();

      const changedProducts = storageService.bulkUpdateWarehouseProducts(
        Array.from(selectedIds),
        patch
      );

      if (changedProducts.length > 0) {
        await syncWarehouseProductsBulkToFirestore(changedProducts);
        const parts: string[] = [];
        if (applyGroup) {
          parts.push(`Guruh: "${groupValue.trim() || "bo'sh"}"`);
        }
        if (applyBrand) {
          parts.push(`Brend: "${brandValue.trim()}"`);
        }
        addSystemLog({
          userId: currentUsername || 'adminc',
          userRole: 'admin',
          actionType: 'ombor_kirimi',
          actionTitle: `Mahsulotlar guruhlab tahrirlandi (${changedProducts.length} ta)`,
          details: parts.join(', '),
        }).catch(() => {});
        onSaved?.(changedProducts);
        setSaveMessage(`${changedProducts.length} ta mahsulot muvaffaqiyatli yangilandi.`);
      } else {
        setSaveMessage("Tanlangan mahsulotlarda o'zgarish bo'lmadi.");
      }
    } catch (err) {
      console.error('Bulk update warehouse products failed:', err);
      setErrorMessage("Saqlashda xatolik yuz berdi. Qayta urinib ko'ring.");
    } finally {
      setIsSaving(false);
    }
  };

  if (!isOpen) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-0 sm:p-4 bg-neutral-900/70 backdrop-blur-xs animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        className="relative w-full h-[100dvh] sm:h-[90dvh] sm:max-w-5xl bg-white rounded-none sm:rounded-3xl shadow-2xl border-0 sm:border sm:border-neutral-200 flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 sm:px-6 py-3.5 bg-gradient-to-r from-neutral-900 to-neutral-800 text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-white/10 border border-white/20 flex items-center justify-center shrink-0">
              <Layers className="w-4 h-4 text-emerald-300" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-bold truncate">
                Mahsulotlarni guruhlab tahrirlash
              </h3>
              <p className="text-[11px] text-neutral-300 truncate">
                Bir nechta mahsulotni tanlab, guruhini yoki brendini bir vaqtda o&apos;zgartiring
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer shrink-0"
            aria-label="Yopish"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Patch controls */}
        <div className="p-3 sm:p-4 bg-indigo-50/60 border-b border-indigo-200/80 shrink-0 space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {/* Mahsulot guruhi */}
            <div
              className={`rounded-2xl border p-3 transition ${
                applyGroup ? 'bg-white border-indigo-400 shadow-xs' : 'bg-white/70 border-neutral-200'
              }`}
            >
              <label className="flex items-center gap-2 text-xs font-bold text-neutral-900 cursor-pointer mb-2">
                <input
                  type="checkbox"
                  checked={applyGroup}
                  onChange={(e) => setApplyGroup(e.target.checked)}
                  className="w-4 h-4 rounded accent-indigo-700"
                />
                <span>Mahsulot guruhini o&apos;zgartirish</span>
              </label>
              <div className={`space-y-1.5 ${applyGroup ? '' : 'opacity-50 pointer-events-none'}`}>
                <select
                  value={uniqueGroups.includes(groupValue) ? groupValue : ''}
                  onChange={(e) => setGroupValue(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-xl border border-neutral-300 bg-neutral-50 text-xs focus:outline-indigo-600"
                >
                  <option value="">Eski guruhdan tanlash (yoki pastga yozing)...</option>
                  {uniqueGroups.map((g) => (
                    <option key={g} value={g}>
                      {g}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={groupValue}
                  onChange={(e) => setGroupValue(e.target.value)}
                  placeholder="Yangi guruh nomi (bo'sh qoldirsangiz tozalanadi)"
                  className="w-full px-3 py-1.5 rounded-xl border border-neutral-300 bg-white text-xs focus:outline-indigo-600"
                />
              </div>
            </div>

            {/* Brend */}
            <div
              className={`rounded-2xl border p-3 transition ${
                applyBrand ? 'bg-white border-rose-400 shadow-xs' : 'bg-white/70 border-neutral-200'
              }`}
            >
              <label className="flex items-center gap-2 text-xs font-bold text-neutral-900 cursor-pointer mb-2">
                <input
                  type="checkbox"
                  checked={applyBrand}
                  onChange={(e) => setApplyBrand(e.target.checked)}
                  className="w-4 h-4 rounded accent-rose-700"
                />
                <span>Brendini o&apos;zgartirish</span>
              </label>
              <div className={`space-y-1.5 ${applyBrand ? '' : 'opacity-50 pointer-events-none'}`}>
                <select
                  value={uniqueBrands.includes(brandValue) ? brandValue : ''}
                  onChange={(e) => setBrandValue(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-xl border border-neutral-300 bg-neutral-50 text-xs focus:outline-rose-600"
                >
                  <option value="">Eski brenddan tanlash (yoki pastga yozing)...</option>
                  {uniqueBrands.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={brandValue}
                  onChange={(e) => setBrandValue(e.target.value)}
                  placeholder="Yangi brend nomi"
                  className="w-full px-3 py-1.5 rounded-xl border border-neutral-300 bg-white text-xs focus:outline-rose-600"
                />
              </div>
            </div>
          </div>

          {(errorMessage || saveMessage) && (
            <div
              className={`px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 ${
                errorMessage
                  ? 'bg-rose-50 border border-rose-200 text-rose-800'
                  : 'bg-emerald-50 border border-emerald-200 text-emerald-800'
              }`}
            >
              {!errorMessage && <Check className="w-4 h-4 text-emerald-600 shrink-0" />}
              <span>{errorMessage || saveMessage}</span>
            </div>
          )}
        </div>

        {/* Search & filters */}
        <div className="px-3 sm:px-4 py-2.5 bg-neutral-50 border-b border-neutral-200 flex flex-wrap items-center gap-2 shrink-0">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Mahsulot nomi, brend yoki guruh bo'yicha qidirish..."
              className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-neutral-300 bg-white text-xs focus:outline-neutral-800"
            />
          </div>
          <select
            value={filterGroup}
            onChange={(e) => setFilterGroup(e.target.value)}
            className="px-2.5 py-1.5 rounded-xl border border-neutral-300 bg-white text-xs font-medium"
          >
            <option value="all">Barcha guruhlar</option>
            <option value="__empty__">Guruhsizlar</option>
            {uniqueGroups.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </select>
          <select
            value={filterBrand}
            onChange={(e) => setFilterBrand(e.target.value)}
            className="px-2.5 py-1.5 rounded-xl border border-neutral-300 bg-white text-xs font-medium"
          >
            <option value="all">Barcha brendlar</option>
            {uniqueBrands.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>
          <span className="text-[11px] font-bold text-indigo-900 bg-indigo-50 border border-indigo-200 px-2.5 py-1 rounded-xl">
            Tanlangan: {selectedIds.size} / {products.length}
          </span>
        </div>

        {/* Product List */}
        <div className="flex-1 min-h-0 overflow-y-auto bg-white">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-neutral-100 sticky top-0 z-10 border-b border-neutral-300 text-[11px] font-bold text-neutral-700 uppercase">
              <tr>
                <th className="py-2.5 px-3 w-11 text-center">
                  <input
                    type="checkbox"
                    checked={allFilteredSelected}
                    onChange={toggleSelectAllFiltered}
                    className="w-4 h-4 rounded accent-indigo-700 cursor-pointer"
                    aria-label="Barchasini tanlash"
                  />
                </th>
                <th className="py-2.5 px-3">Mahsulot nomi</th>
                <th className="py-2.5 px-3 w-40">Mahsulot guruhi</th>
                <th className="py-2.5 px-3 w-36">Brend</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200">
              {filteredProducts.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-10 text-center text-neutral-400">
                    Mahsulot topilmadi
                  </td>
                </tr>
              ) : (
                filteredProducts.map((p) => {
                  const isChecked = selectedIds.has(p.id);
                  return (
                    <tr
                      key={p.id}
                      onClick={() => toggleSelectOne(p.id)}
                      className={`cursor-pointer transition ${
                        isChecked ? 'bg-indigo-50/70 hover:bg-indigo-50' : 'hover:bg-neutral-50'
                      }`}
                    >
                      <td className="py-2.5 px-3 text-center" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleSelectOne(p.id)}
                          className="w-4 h-4 rounded accent-indigo-700 cursor-pointer"
                        />
                      </td>
                      <td className="py-2.5 px-3 font-semibold text-neutral-900">
                        <div>{p.name}</div>
                        {(p.mark1 || p.mark2) && (
                          <div className="text-[10.5px] text-neutral-500 font-normal">
                            {[p.mark1, p.mark2].filter(Boolean).join(' • ')}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3">
                        {p.productGroup ? (
                          <span className="inline-block px-2 py-0.5 rounded-md bg-indigo-50 border border-indigo-200 text-indigo-900 text-[11px] font-semibold">
                            {p.productGroup}
                          </span>
                        ) : (
                          <span className="text-neutral-400">—</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3">
                        <span className="inline-block px-2 py-0.5 rounded-md bg-rose-50 border border-rose-200 text-rose-800 text-[11px] font-bold uppercase">
                          {p.brand || '—'}
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-6 py-3 bg-neutral-50 border-t border-neutral-200 flex items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-neutral-300 bg-white hover:bg-neutral-100 text-xs font-bold text-neutral-700 cursor-pointer"
          >
            Yopish
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={isSaving || !isOnline}
            title={!isOnline ? OFFLINE_READ_ONLY_MESSAGE : "Tanlangan mahsulotlarni yangilash"}
            className="flex items-center gap-1.5 px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold shadow-xs cursor-pointer"
          >
            <Save className="w-4 h-4" />
            <span>
              {isSaving
                ? 'Saqlanmoqda...'
                : `Tanlanganlarga qo'llash (${selectedIds.size})`}
            </span>
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
