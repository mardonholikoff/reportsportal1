import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Save, Search, Users, X } from 'lucide-react';
import { Client } from '../types';
import { storageService } from '../services/storage';
import { addSystemLog, syncClientsBulkToFirestore } from '../services/firebase';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { OFFLINE_READ_ONLY_MESSAGE, guardOfflineMutation } from '../utils/offlineGuard';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  clients: Client[];
  currentUsername?: string;
  onSaved?: (changed: Client[]) => void;
}

export const BulkEditClientsModal: React.FC<Props> = ({
  isOpen,
  onClose,
  clients,
  currentUsername,
  onSaved,
}) => {
  const isOnline = useOnlineStatus();
  const [searchQuery, setSearchQuery] = useState('');
  const [filterAgent, setFilterAgent] = useState('all');
  const [filterRegion, setFilterRegion] = useState('all');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const [applyAgent, setApplyAgent] = useState(false);
  const [agentValue, setAgentValue] = useState('');

  const [applyType, setApplyType] = useState(false);
  const [typeValue, setTypeValue] = useState('');

  const [applyRegion, setApplyRegion] = useState(false);
  const [regionValue, setRegionValue] = useState('');

  const [applyDistrict, setApplyDistrict] = useState(false);
  const [districtValue, setDistrictValue] = useState('');

  const [isSaving, setIsSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setSearchQuery('');
    setFilterAgent('all');
    setFilterRegion('all');
    setSelectedIds(new Set());
    setApplyAgent(false);
    setAgentValue('');
    setApplyType(false);
    setTypeValue('');
    setApplyRegion(false);
    setRegionValue('');
    setApplyDistrict(false);
    setDistrictValue('');
    setSaveMessage(null);
    setErrorMessage(null);
  }, [isOpen]);

  const agentOptions = useMemo(() => {
    const map = new Map<string, string>();
    const profiles = storageService.getManagedProfiles() || [];
    profiles.forEach((pr) => {
      if (pr.role === 'agent' && pr.status !== 'deleted' && !pr.deletedAt && pr.username) {
        map.set(pr.username, pr.name || pr.username);
      }
    });
    clients.forEach((c) => {
      const a = (c.assignedAgent || '').trim();
      if (a && !map.has(a)) map.set(a, a);
    });
    return Array.from(map.entries())
      .map(([username, label]) => ({ username, label }))
      .sort((a, b) => a.username.localeCompare(b.username, 'uz'));
  }, [clients]);

  const agentLabelMap = useMemo(() => {
    const m = new Map<string, string>();
    agentOptions.forEach((o) => m.set(o.username, o.label));
    return m;
  }, [agentOptions]);

  const uniqueTypes = useMemo(() => {
    const set = new Set<string>();
    clients.forEach((c) => {
      const t = (c.businessType || '').trim();
      if (t) set.add(t);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'uz'));
  }, [clients]);

  const uniqueRegions = useMemo(() => {
    const set = new Set<string>();
    clients.forEach((c) => {
      const r = (c.region || '').trim();
      if (r) set.add(r);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'uz'));
  }, [clients]);

  const uniqueDistricts = useMemo(() => {
    const set = new Set<string>();
    clients.forEach((c) => {
      const d = (c.district || '').trim();
      if (d) set.add(d);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'uz'));
  }, [clients]);

  const filteredClients = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return clients.filter((c) => {
      const matchesAgent =
        filterAgent === 'all' ||
        (filterAgent === '__empty__' ? !(c.assignedAgent || '').trim() : (c.assignedAgent || '').trim() === filterAgent);
      const matchesRegion =
        filterRegion === 'all' ||
        (filterRegion === '__empty__' ? !(c.region || '').trim() : (c.region || '').trim() === filterRegion);
      const matchesSearch =
        !q ||
        (c.name || '').toLowerCase().includes(q) ||
        (c.phone || '').toLowerCase().includes(q) ||
        (c.assignedAgent || '').toLowerCase().includes(q) ||
        (c.businessType || '').toLowerCase().includes(q) ||
        (c.region || '').toLowerCase().includes(q) ||
        (c.district || '').toLowerCase().includes(q);
      return matchesAgent && matchesRegion && matchesSearch;
    });
  }, [clients, searchQuery, filterAgent, filterRegion]);

  const allFilteredSelected =
    filteredClients.length > 0 && filteredClients.every((c) => selectedIds.has(c.id));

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
        filteredClients.forEach((c) => next.delete(c.id));
      } else {
        filteredClients.forEach((c) => next.add(c.id));
      }
      return next;
    });
  };

  const handleSave = async () => {
    if (isSaving) return;
    if (guardOfflineMutation('Mijozlarni guruhlab tahrirlash')) return;
    setErrorMessage(null);
    setSaveMessage(null);

    if (selectedIds.size === 0) {
      setErrorMessage('Kamida bitta mijoz tanlang.');
      return;
    }
    if (!applyAgent && !applyType && !applyRegion && !applyDistrict) {
      setErrorMessage("Kamida bitta o'zgartiriladigan maydonni belgilang.");
      return;
    }
    if (applyAgent && !agentValue.trim()) {
      setErrorMessage("Biriktirilgan agent loginini kiriting yoki tanlang.");
      return;
    }

    setIsSaving(true);
    try {
      const patch: {
        assignedAgent?: string;
        businessType?: string;
        region?: string;
        district?: string;
      } = {};
      if (applyAgent) patch.assignedAgent = agentValue.trim();
      if (applyType) patch.businessType = typeValue.trim();
      if (applyRegion) patch.region = regionValue.trim();
      if (applyDistrict) patch.district = districtValue.trim();

      const changedClients = storageService.bulkUpdateClients(
        Array.from(selectedIds),
        patch,
        currentUsername || 'adminc'
      );

      if (changedClients.length > 0) {
        await syncClientsBulkToFirestore(changedClients);
        const parts: string[] = [];
        if (applyAgent) parts.push(`Agent: "${agentValue.trim()}"`);
        if (applyType) parts.push(`Turi: "${typeValue.trim() || "bo'sh"}"`);
        if (applyRegion) parts.push(`Viloyat/Shahar: "${regionValue.trim() || "bo'sh"}"`);
        if (applyDistrict) parts.push(`Tuman: "${districtValue.trim() || "bo'sh"}"`);
        addSystemLog({
          userId: currentUsername || 'adminc',
          userRole: 'admin',
          actionType: 'mijoz_tahrirlandi',
          actionTitle: `Mijozlar guruhlab tahrirlandi (${changedClients.length} ta)`,
          details: parts.join(', '),
        }).catch(() => {});
        onSaved?.(changedClients);
        setSaveMessage(`${changedClients.length} ta mijoz muvaffaqiyatli yangilandi.`);
      } else {
        setSaveMessage("Tanlangan mijozlarda o'zgarish bo'lmadi.");
      }
    } catch (err) {
      console.error('Bulk update clients failed:', err);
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
        className="relative w-full h-[100dvh] sm:h-[92dvh] sm:max-w-6xl bg-white rounded-none sm:rounded-3xl shadow-2xl border-0 sm:border sm:border-neutral-200 flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 sm:px-6 py-3.5 bg-gradient-to-r from-neutral-900 to-neutral-800 text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-white/10 border border-white/20 flex items-center justify-center shrink-0">
              <Users className="w-4 h-4 text-amber-300" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-bold truncate">
                Mijozlarni guruhlab tahrirlash
              </h3>
              <p className="text-[11px] text-neutral-300 truncate">
                Bir nechta mijozning agenti, turi, viloyat/shahri va tumanini bir vaqtda o&apos;zgartiring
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

        {/* Patch Controls */}
        <div className="p-3 sm:p-4 bg-indigo-50/60 border-b border-indigo-200/80 shrink-0 space-y-2.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            {/* Agent */}
            <div
              className={`rounded-2xl border p-2.5 transition ${
                applyAgent ? 'bg-white border-indigo-400 shadow-xs' : 'bg-white/70 border-neutral-200'
              }`}
            >
              <label className="flex items-center gap-2 text-[11.5px] font-bold text-neutral-900 cursor-pointer mb-1.5">
                <input
                  type="checkbox"
                  checked={applyAgent}
                  onChange={(e) => setApplyAgent(e.target.checked)}
                  className="w-3.5 h-3.5 rounded accent-indigo-700"
                />
                <span>Biriktirilgan agent</span>
              </label>
              <div className={`space-y-1.5 ${applyAgent ? '' : 'opacity-50 pointer-events-none'}`}>
                <select
                  value={agentOptions.some((o) => o.username === agentValue) ? agentValue : ''}
                  onChange={(e) => setAgentValue(e.target.value)}
                  className="w-full px-2 py-1.5 rounded-lg border border-neutral-300 bg-neutral-50 text-[11.5px]"
                >
                  <option value="">Eski agentdan tanlash...</option>
                  {agentOptions.map((o) => (
                    <option key={o.username} value={o.username}>
                      {o.label !== o.username ? `${o.label} (@${o.username})` : o.username}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={agentValue}
                  onChange={(e) => setAgentValue(e.target.value)}
                  placeholder="Yoki yangi login yozing"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-neutral-300 bg-white text-[11.5px]"
                />
              </div>
            </div>

            {/* Turi */}
            <div
              className={`rounded-2xl border p-2.5 transition ${
                applyType ? 'bg-white border-emerald-400 shadow-xs' : 'bg-white/70 border-neutral-200'
              }`}
            >
              <label className="flex items-center gap-2 text-[11.5px] font-bold text-neutral-900 cursor-pointer mb-1.5">
                <input
                  type="checkbox"
                  checked={applyType}
                  onChange={(e) => setApplyType(e.target.checked)}
                  className="w-3.5 h-3.5 rounded accent-emerald-700"
                />
                <span>Turi</span>
              </label>
              <div className={`space-y-1.5 ${applyType ? '' : 'opacity-50 pointer-events-none'}`}>
                <select
                  value={uniqueTypes.includes(typeValue) ? typeValue : ''}
                  onChange={(e) => setTypeValue(e.target.value)}
                  className="w-full px-2 py-1.5 rounded-lg border border-neutral-300 bg-neutral-50 text-[11.5px]"
                >
                  <option value="">Eski turdan tanlash...</option>
                  {uniqueTypes.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={typeValue}
                  onChange={(e) => setTypeValue(e.target.value)}
                  placeholder="Yangi tur nomi"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-neutral-300 bg-white text-[11.5px]"
                />
              </div>
            </div>

            {/* Viloyat / Shahar */}
            <div
              className={`rounded-2xl border p-2.5 transition ${
                applyRegion ? 'bg-white border-amber-400 shadow-xs' : 'bg-white/70 border-neutral-200'
              }`}
            >
              <label className="flex items-center gap-2 text-[11.5px] font-bold text-neutral-900 cursor-pointer mb-1.5">
                <input
                  type="checkbox"
                  checked={applyRegion}
                  onChange={(e) => setApplyRegion(e.target.checked)}
                  className="w-3.5 h-3.5 rounded accent-amber-700"
                />
                <span>Viloyat / shahar</span>
              </label>
              <div className={`space-y-1.5 ${applyRegion ? '' : 'opacity-50 pointer-events-none'}`}>
                <select
                  value={uniqueRegions.includes(regionValue) ? regionValue : ''}
                  onChange={(e) => setRegionValue(e.target.value)}
                  className="w-full px-2 py-1.5 rounded-lg border border-neutral-300 bg-neutral-50 text-[11.5px]"
                >
                  <option value="">Eski qiymatdan tanlash...</option>
                  {uniqueRegions.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={regionValue}
                  onChange={(e) => setRegionValue(e.target.value)}
                  placeholder="Yangi viloyat/shahar"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-neutral-300 bg-white text-[11.5px]"
                />
              </div>
            </div>

            {/* Tuman */}
            <div
              className={`rounded-2xl border p-2.5 transition ${
                applyDistrict ? 'bg-white border-rose-400 shadow-xs' : 'bg-white/70 border-neutral-200'
              }`}
            >
              <label className="flex items-center gap-2 text-[11.5px] font-bold text-neutral-900 cursor-pointer mb-1.5">
                <input
                  type="checkbox"
                  checked={applyDistrict}
                  onChange={(e) => setApplyDistrict(e.target.checked)}
                  className="w-3.5 h-3.5 rounded accent-rose-700"
                />
                <span>Tuman</span>
              </label>
              <div className={`space-y-1.5 ${applyDistrict ? '' : 'opacity-50 pointer-events-none'}`}>
                <select
                  value={uniqueDistricts.includes(districtValue) ? districtValue : ''}
                  onChange={(e) => setDistrictValue(e.target.value)}
                  className="w-full px-2 py-1.5 rounded-lg border border-neutral-300 bg-neutral-50 text-[11.5px]"
                >
                  <option value="">Eski tumandan tanlash...</option>
                  {uniqueDistricts.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={districtValue}
                  onChange={(e) => setDistrictValue(e.target.value)}
                  placeholder="Yangi tuman nomi"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-neutral-300 bg-white text-[11.5px]"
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
              placeholder="Mijoz nomi, telefon, agent yoki hudud bo'yicha qidirish..."
              className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-neutral-300 bg-white text-xs"
            />
          </div>
          <select
            value={filterAgent}
            onChange={(e) => setFilterAgent(e.target.value)}
            className="px-2.5 py-1.5 rounded-xl border border-neutral-300 bg-white text-xs font-medium"
          >
            <option value="all">Barcha agentlar</option>
            <option value="__empty__">Agentsiz</option>
            {agentOptions.map((o) => (
              <option key={o.username} value={o.username}>
                {o.label !== o.username ? `${o.label} (@${o.username})` : o.username}
              </option>
            ))}
          </select>
          <select
            value={filterRegion}
            onChange={(e) => setFilterRegion(e.target.value)}
            className="px-2.5 py-1.5 rounded-xl border border-neutral-300 bg-white text-xs font-medium"
          >
            <option value="all">Barcha hududlar</option>
            <option value="__empty__">Hududsiz</option>
            {uniqueRegions.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
          <span className="text-[11px] font-bold text-indigo-900 bg-indigo-50 border border-indigo-200 px-2.5 py-1 rounded-xl">
            Tanlangan: {selectedIds.size} / {clients.length}
          </span>
        </div>

        {/* Client List */}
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
                <th className="py-2.5 px-3">Mijoz</th>
                <th className="py-2.5 px-3 w-36">Agent</th>
                <th className="py-2.5 px-3 w-32">Turi</th>
                <th className="py-2.5 px-3 w-36">Viloyat / shahar</th>
                <th className="py-2.5 px-3 w-32">Tuman</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200">
              {filteredClients.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-neutral-400">
                    Mijoz topilmadi
                  </td>
                </tr>
              ) : (
                filteredClients.map((c) => {
                  const isChecked = selectedIds.has(c.id);
                  const agentLabel = c.assignedAgent
                    ? agentLabelMap.get(c.assignedAgent) || c.assignedAgent
                    : '';
                  return (
                    <tr
                      key={c.id}
                      onClick={() => toggleSelectOne(c.id)}
                      className={`cursor-pointer transition ${
                        isChecked ? 'bg-indigo-50/70 hover:bg-indigo-50' : 'hover:bg-neutral-50'
                      }`}
                    >
                      <td className="py-2.5 px-3 text-center" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleSelectOne(c.id)}
                          className="w-4 h-4 rounded accent-indigo-700 cursor-pointer"
                        />
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-semibold text-neutral-900">{c.name}</div>
                        {c.phone && (
                          <div className="text-[10.5px] text-neutral-500 font-mono">{c.phone}</div>
                        )}
                      </td>
                      <td className="py-2.5 px-3">
                        {c.assignedAgent ? (
                          <span className="inline-block px-2 py-0.5 rounded-md bg-indigo-50 border border-indigo-200 text-indigo-900 text-[11px] font-semibold">
                            {agentLabel}
                          </span>
                        ) : (
                          <span className="text-neutral-400">—</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-neutral-700">
                        {c.businessType || <span className="text-neutral-400">—</span>}
                      </td>
                      <td className="py-2.5 px-3 text-neutral-700">
                        {c.region || <span className="text-neutral-400">—</span>}
                      </td>
                      <td className="py-2.5 px-3 text-neutral-700">
                        {c.district || <span className="text-neutral-400">—</span>}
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
            title={!isOnline ? OFFLINE_READ_ONLY_MESSAGE : "Tanlangan mijozlarni yangilash"}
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
