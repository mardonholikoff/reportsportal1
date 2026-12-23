import React, { useState, useEffect, useRef } from 'react';
import { AuthUser } from '../types';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { storageService } from '../services/storage';
import { getAgentDisplayName } from '../utils/format';
import { OFFLINE_READ_ONLY_MESSAGE } from '../utils/offlineGuard';
import {
  LogOut,
  Plus,
  RefreshCw,
  Wifi,
  WifiOff,
  PackagePlus,
  PackageCheck,
  Warehouse,
  Smartphone,
} from 'lucide-react';

interface Props {
  user: AuthUser;
  onLogout: () => void;
  onOpenAddModal: () => void;
  onOpenFirebaseModal: () => void;
  onTriggerSync: () => void;
  isSyncing: boolean;
  pendingSyncCount: number;
  onOpenWarehouseModal?: () => void;
  onOpenWarehouseInventoryModal?: () => void;
  onOpenWarehouseInflowsModal?: () => void;
  onOpenDevicesModal?: () => void;
  onlineDevicesCount?: number;
  warehouseCount?: number;
}

const formatLastSyncClock = (iso: string | null): string => {
  if (!iso) return '--:--:--';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--:--:--';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
};

export const Navbar: React.FC<Props> = ({
  user,
  onLogout,
  onOpenAddModal,
  onTriggerSync,
  isSyncing,
  pendingSyncCount,
  onOpenWarehouseModal,
  onOpenWarehouseInventoryModal,
  onOpenWarehouseInflowsModal,
  onOpenDevicesModal,
  onlineDevicesCount = 1,
  warehouseCount = 0,
}) => {
  const isOnline = useOnlineStatus();
  const [showUserMenu, setShowUserMenu] = useState(false);
  const userMenuRef = useRef<HTMLDivElement>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(() =>
    storageService.getLastSyncedTime()
  );
  const displayName = getAgentDisplayName(user.username);

  useEffect(() => {
    if (!showUserMenu) return;
    const handleOutside = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node | null;
      if (userMenuRef.current && target && !userMenuRef.current.contains(target)) {
        setShowUserMenu(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setShowUserMenu(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [showUserMenu]);

  useEffect(() => {
    const refreshSyncTime = (ev?: Event) => {
      const customEv = ev as CustomEvent<string> | undefined;
      if (customEv?.detail && typeof customEv.detail === 'string') {
        setLastSyncedAt(customEv.detail);
      } else {
        setLastSyncedAt(storageService.getLastSyncedTime());
      }
    };

    const handleStorage = (e: StorageEvent) => {
      if (e.key === 'savdo_last_synced_at') {
        setLastSyncedAt(e.newValue);
      }
    };

    window.addEventListener('savdo-sync-updated', refreshSyncTime);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener('savdo-sync-updated', refreshSyncTime);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  useEffect(() => {
    if (!isSyncing) {
      const latest = storageService.getLastSyncedTime();
      if (latest) {
        setLastSyncedAt(latest);
      }
    }
  }, [isSyncing]);

  const formattedSyncTime = formatLastSyncClock(lastSyncedAt);

  return (
    <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-md border-b border-rose-100 w-full">
      <div className="max-w-7xl mx-auto px-3 sm:px-4 lg:px-8 h-14 sm:h-16 flex items-center justify-between gap-1.5 sm:gap-2 lg:gap-4 w-full min-w-0">
        {/* Zone 1: Left area - Online status, last sync timestamp & sync trigger */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 min-w-0">
          {/* Online / Offline status badge */}
          <div
            className={`flex items-center gap-1 sm:gap-1.5 px-2 sm:px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors ${
              isOnline
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                : 'bg-rose-50 text-rose-800 border-rose-200 animate-pulse'
            }`}
            title={
              isOnline
                ? "Baza bilan aloqa faol"
                : "Oflayn rejim"
            }
          >
            {isOnline ? (
              <span className="relative flex h-2 w-2 shrink-0">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-600"></span>
              </span>
            ) : (
              <WifiOff className="w-3.5 h-3.5 text-rose-600 shrink-0" />
            )}
            <Wifi className={`w-3.5 h-3.5 shrink-0 ${isOnline ? 'text-emerald-600' : 'hidden'}`} />
            <span className="hidden sm:inline">
              {isOnline ? "Onlayn" : "Oflayn"}
            </span>
            {pendingSyncCount > 0 && (
              <span className="ml-0.5 text-[10px] font-bold bg-rose-200 text-rose-900 px-1 rounded-full">
                {pendingSyncCount}
              </span>
            )}
          </div>

          {/* Last Sync Timestamp right before Sync button */}
          <span
            className="inline-flex items-center gap-1 px-1.5 sm:px-2 py-1 rounded-lg bg-neutral-100/90 border border-neutral-200/80 text-[10px] sm:text-[11px] font-mono font-semibold text-neutral-700 shrink-0"
            title={
              lastSyncedAt
                ? `Oxirgi sinxronlash vaqti: ${new Date(lastSyncedAt).toLocaleString('uz-UZ')}`
                : "Hali sinxronlanmagan"
            }
          >
            <span className="hidden xl:inline text-neutral-500 font-sans font-medium">Oxirgi:</span>
            <span>{formattedSyncTime}</span>
          </span>

          {/* Sync trigger button */}
          <button
            onClick={onTriggerSync}
            disabled={isSyncing || !isOnline}
            className="flex items-center gap-1 p-1.5 sm:px-2 sm:py-1.5 lg:px-2.5 rounded-lg text-xs font-medium text-neutral-700 hover:text-neutral-900 hover:bg-neutral-100 disabled:opacity-45 disabled:cursor-not-allowed disabled:pointer-events-none transition-colors border border-transparent hover:border-neutral-200 min-h-[34px] sm:min-h-[36px] cursor-pointer shrink-0"
            title={!isOnline ? OFFLINE_READ_ONLY_MESSAGE : "Bulut bilan sinxronlash"}
          >
            <RefreshCw
              className={`w-3.5 h-3.5 text-neutral-600 shrink-0 ${isSyncing ? 'animate-spin text-rose-600' : ''}`}
            />
            <span className="hidden lg:inline">Sinxronlash</span>
          </button>
        </div>

        {/* Zone 2: Primary Action & User Profile */}
        <div className="flex items-center gap-1.5 sm:gap-2 lg:gap-2.5 shrink-0">
          {/* Admin only: Omborga mahsulotlar kiritish button */}
          {user.role === 'admin' && onOpenWarehouseModal && (
            <button
              onClick={onOpenWarehouseModal}
              disabled={!isOnline}
              className="hidden sm:flex items-center gap-1.5 bg-neutral-900 hover:bg-neutral-800 active:bg-black disabled:opacity-45 disabled:cursor-not-allowed disabled:pointer-events-none text-white px-2.5 sm:px-3 lg:px-3.5 py-1.5 sm:py-2 rounded-xl text-xs sm:text-sm font-semibold shadow-xs transition-all min-h-[38px] sm:min-h-[42px] lg:min-h-[44px] justify-center cursor-pointer border border-neutral-800 shrink-0"
              title={!isOnline ? OFFLINE_READ_ONLY_MESSAGE : "Omborga mahsulotlar kiritish"}
            >
              <PackagePlus className="w-4 h-4 stroke-[2.2] text-rose-400 shrink-0" />
              <span className="whitespace-nowrap hidden lg:inline">Omborga mahsulotlar kiritish</span>
              <span className="whitespace-nowrap lg:hidden">Ombor</span>
            </button>
          )}

          {/* Admin only: Main "Yangi mijoz" button */}
          {user.role === 'admin' && (
            <button
              onClick={onOpenAddModal}
              disabled={!isOnline}
              className="flex items-center gap-1 bg-rose-700 hover:bg-rose-800 active:bg-rose-900 disabled:opacity-45 disabled:cursor-not-allowed disabled:pointer-events-none text-white px-2.5 sm:px-3 lg:px-4 py-1.5 sm:py-2 rounded-xl text-xs sm:text-sm font-semibold shadow-xs transition-all min-h-[38px] sm:min-h-[42px] lg:min-h-[44px] justify-center cursor-pointer shrink-0"
              title={!isOnline ? OFFLINE_READ_ONLY_MESSAGE : "Yangi mijoz qo'shish"}
            >
              <Plus className="w-3.5 h-3.5 sm:w-4 sm:h-4 stroke-[2.5] shrink-0" />
              <span className="whitespace-nowrap hidden sm:inline">Yangi mijoz</span>
              <span className="whitespace-nowrap sm:hidden text-xs font-bold">Mijoz</span>
            </button>
          )}

          {/* Direct Mobile Logout Button for immediate 1-tap exit */}
          <button
            type="button"
            onClick={onLogout}
            className="flex sm:hidden items-center justify-center p-2 rounded-xl bg-rose-50 text-rose-700 border border-rose-200/80 hover:bg-rose-100 transition min-h-[38px] min-w-[38px] cursor-pointer"
            title="Tizimdan chiqish"
            aria-label="Tizimdan chiqish"
          >
            <LogOut className="w-4 h-4 text-rose-600" />
          </button>

          {/* User profile / Logout dropdown */}
          <div className="relative" ref={userMenuRef}>
            <button
              onClick={() => setShowUserMenu(!showUserMenu)}
              className="flex items-center gap-1.5 p-1 sm:px-1.5 lg:px-2.5 sm:py-1.5 rounded-xl border border-neutral-200 hover:border-rose-200 hover:bg-rose-50/50 transition-colors text-neutral-800 text-xs font-medium min-h-[38px] sm:min-h-[42px] lg:min-h-[44px] justify-center cursor-pointer shrink-0"
              aria-label="Foydalanuvchi menyusi"
              title={displayName}
            >
              <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-rose-100 text-rose-900 border border-rose-200 flex items-center justify-center font-bold text-xs shrink-0 uppercase shadow-2xs">
                {displayName.slice(0, 2).toUpperCase()}
              </div>
              <span className="hidden lg:inline font-semibold text-neutral-900 whitespace-nowrap">
                {displayName}
              </span>
            </button>

            {showUserMenu && (
              <>
                {/* Dropdown Menu: Fixed on mobile, absolute on desktop */}
                <div className="fixed sm:absolute top-14 sm:top-full right-2 sm:right-0 mt-1.5 w-64 rounded-2xl bg-white shadow-2xl border border-rose-100 p-3 z-50 animate-in fade-in zoom-in-95 duration-100 space-y-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setShowUserMenu(false);
                      onOpenDevicesModal?.();
                    }}
                    className="w-full text-left p-2.5 rounded-xl bg-neutral-50 hover:bg-rose-50/60 border border-neutral-200/70 transition cursor-pointer"
                    title="Profil qurilmalarini ko'rish"
                  >
                    <div className="flex items-center justify-between gap-1 mb-1">
                      <span className="text-xs font-bold text-neutral-900 truncate">
                        {displayName}
                      </span>
                      <span className="px-1.5 py-0.2 rounded text-[10px] font-bold bg-rose-100 text-rose-900 border border-rose-200 uppercase">
                        {user.role === 'admin' ? 'Admin' : 'Agent'}
                      </span>
                    </div>
                    <div className="text-[11px] text-neutral-500 font-mono">
                      Login: @{user.username}
                    </div>
                  </button>

                  {onOpenDevicesModal && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowUserMenu(false);
                        onOpenDevicesModal();
                      }}
                      className="w-full flex items-center justify-between px-3 py-2 text-xs font-semibold text-neutral-800 hover:bg-emerald-50 hover:text-emerald-900 rounded-xl transition-colors text-left cursor-pointer border border-neutral-200/70"
                    >
                      <div className="flex items-center gap-2">
                        <Smartphone className="w-4 h-4 text-emerald-600" />
                        <span>Qurilmalar</span>
                      </div>
                      <span className="inline-flex items-center gap-1 text-[10px] font-bold bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-md border border-emerald-200">
                        <span className="h-1.5 w-1.5 rounded-full bg-emerald-600" />
                        {onlineDevicesCount} onlayn
                      </span>
                    </button>
                  )}

                  {user.role === 'admin' && onOpenWarehouseInventoryModal && (
                    <button
                      onClick={() => {
                        setShowUserMenu(false);
                        onOpenWarehouseInventoryModal();
                      }}
                      className="w-full flex items-center justify-between px-3 py-2 text-xs font-medium text-neutral-700 hover:bg-neutral-100 rounded-xl transition-colors text-left cursor-pointer"
                    >
                      <div className="flex items-center gap-2">
                        <Warehouse className="w-4 h-4 text-neutral-600" />
                        <span>Ombor zaxirasi</span>
                      </div>
                      {warehouseCount > 0 && (
                        <span className="text-[10px] font-bold bg-neutral-200 text-neutral-800 px-1.5 py-0.5 rounded-full">
                          {warehouseCount}
                        </span>
                      )}
                    </button>
                  )}

                  {user.role === 'admin' && onOpenWarehouseInflowsModal && (
                    <button
                      onClick={() => {
                        setShowUserMenu(false);
                        onOpenWarehouseInflowsModal();
                      }}
                      className="w-full flex items-center justify-between px-3 py-2 text-xs font-medium text-neutral-700 hover:bg-emerald-50 hover:text-emerald-900 rounded-xl transition-colors text-left cursor-pointer"
                    >
                      <div className="flex items-center gap-2">
                        <PackageCheck className="w-4 h-4 text-emerald-600" />
                        <span>Omborga kirimlar</span>
                      </div>
                    </button>
                  )}

                  {/* Prominent Red Logout Button */}
                  <button
                    onClick={() => {
                      setShowUserMenu(false);
                      onLogout();
                    }}
                    className="w-full flex items-center justify-center gap-2 px-3 py-2.5 text-xs font-bold text-rose-700 bg-rose-50 hover:bg-rose-100 rounded-xl transition-colors border border-rose-200 text-left cursor-pointer min-h-[40px] shadow-2xs"
                  >
                    <LogOut className="w-4 h-4 text-rose-600" />
                    <span>Tizimdan chiqish</span>
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </header>
  );
};
