import { DailyPlanItem } from '../types';

export function getClosedDateKey(p: DailyPlanItem | null | undefined): string {
  if (!p) return '';
  const rawStr = (
    (p as any).closedDisplayDate ||
    (p as any).lastClosedDateKey ||
    p.closedAt ||
    ''
  ).trim();
  if (!rawStr) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(rawStr)) {
    return rawStr;
  }
  const d = new Date(rawStr);
  if (!isNaN(d.getTime())) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }
  return rawStr.slice(0, 10);
}

export function getPlanDateKey(p: DailyPlanItem | null | undefined): string {
  if (!p) return '';
  if (p.isClosed || p.status === 'yopildi') {
    const closedKey = getClosedDateKey(p);
    if (closedKey) return closedKey;
  }
  const lastClosed = String((p as any).lastClosedDateKey || '').trim();
  if (lastClosed && /^\d{4}-\d{2}-\d{2}/.test(lastClosed)) {
    return lastClosed.slice(0, 10);
  }
  if (p.planDate && /^\d{4}-\d{2}-\d{2}/.test(p.planDate.trim())) {
    return p.planDate.trim().slice(0, 10);
  }
  if (p.createdAt) {
    const d = new Date(p.createdAt);
    if (!isNaN(d.getTime())) {
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return `${y}-${m}-${day}`;
    }
    return p.createdAt.slice(0, 10);
  }
  return '';
}
