export const OFFLINE_READ_ONLY_EVENT = 'savdo:offline-blocked';

export const OFFLINE_READ_ONLY_MESSAGE =
  "Oflayn rejim: hozir faqat ko'rish mumkin. O'zgarish kiritish uchun internetga ulaning.";

export interface OfflineBlockedEventDetail {
  message: string;
  actionLabel?: string;
  at: number;
}

let lastNotifyAt = 0;
const NOTIFY_THROTTLE_MS = 450;

export function isOfflineNow(): boolean {
  if (typeof navigator === 'undefined') return false;
  return !navigator.onLine;
}

export function notifyOfflineReadOnly(actionLabel?: string): void {
  if (typeof window === 'undefined') return;
  const now = Date.now();
  if (now - lastNotifyAt < NOTIFY_THROTTLE_MS) return;
  lastNotifyAt = now;

  const trimmed = actionLabel?.trim();
  const message = trimmed
    ? `Oflayn rejim: "${trimmed}" amali bloklandi. Hozir faqat ko'rish mumkin.`
    : OFFLINE_READ_ONLY_MESSAGE;

  const detail: OfflineBlockedEventDetail = {
    message,
    actionLabel: trimmed,
    at: now,
  };

  window.dispatchEvent(new CustomEvent<OfflineBlockedEventDetail>(OFFLINE_READ_ONLY_EVENT, { detail }));
}

export function guardOfflineMutation(actionLabel?: string): boolean {
  if (!isOfflineNow()) return false;
  notifyOfflineReadOnly(actionLabel);
  return true;
}
