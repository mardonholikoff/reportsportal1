import React, { useEffect, useState } from 'react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { Lock, WifiOff, X } from 'lucide-react';
import {
  OFFLINE_READ_ONLY_EVENT,
  OfflineBlockedEventDetail,
} from '../utils/offlineGuard';

interface Props {
  pendingCount?: number;
}

export const OfflineIndicator: React.FC<Props> = () => {
  const isOnline = useOnlineStatus();
  const [toast, setToast] = useState<OfflineBlockedEventDetail | null>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;

    const handleBlocked = (event: Event) => {
      const custom = event as CustomEvent<OfflineBlockedEventDetail>;
      const detail = custom.detail;
      if (!detail?.message) return;

      setToast(detail);
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        setToast(null);
      }, 3600);
    };

    window.addEventListener(OFFLINE_READ_ONLY_EVENT, handleBlocked);
    return () => {
      window.removeEventListener(OFFLINE_READ_ONLY_EVENT, handleBlocked);
      if (timer) clearTimeout(timer);
    };
  }, []);

  if (isOnline && !toast) return null;

  return (
    <>
      {toast && (
        <div
          role="alert"
          aria-live="assertive"
          className="fixed top-4 left-1/2 -translate-x-1/2 z-[10050] w-[calc(100%-2rem)] max-w-md flex items-start gap-3 rounded-xl bg-amber-950/95 text-amber-50 px-4 py-3 shadow-2xl border border-amber-400/50 backdrop-blur-md"
        >
          <div className="w-8 h-8 rounded-lg bg-amber-500/20 flex items-center justify-center shrink-0 text-amber-300 mt-0.5">
            <Lock className="w-4 h-4" />
          </div>
          <div className="text-xs flex-1 leading-snug">
            <div className="font-bold text-amber-200 mb-0.5">Oflayn — Faqat ko'rish rejimi</div>
            <div className="text-amber-50/95">{toast.message}</div>
          </div>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Yopish"
            className="p-1 rounded-lg text-amber-200/80 hover:text-white hover:bg-white/10 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {!isOnline && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-4 left-4 right-4 sm:right-auto sm:max-w-md z-50 flex items-center gap-3 rounded-xl bg-neutral-900/95 text-white px-4 py-2.5 shadow-xl border border-amber-500/40 backdrop-blur-md"
        >
          <div className="w-8 h-8 rounded-lg bg-amber-950 flex items-center justify-center shrink-0 text-amber-400">
            <WifiOff className="w-4 h-4" />
          </div>
          <div className="text-xs flex-1">
            <div className="font-semibold text-white flex items-center gap-1.5">
              <span>Oflayn rejim — Faqat ko'rish</span>
              <Lock className="w-3 h-3 text-amber-400" />
            </div>
            <div className="text-neutral-300 text-[11px] leading-tight">
              Internet uzilgan. Ma'lumotlarni ko'rish va qidirish mumkin, lekin o'zgarish kiritish bloklangan.
            </div>
          </div>
        </div>
      )}
    </>
  );
};
