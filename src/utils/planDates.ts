import { DailyPlanItem } from '../types';

const _localYmdCache = new Map<string, string>();
const MAX_YMD_CACHE = 4096;

export function parseIsoToLocalYmdCached(rawStr: string): string {
  const trimmed = rawStr.trim();
  if (!trimmed) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return trimmed;
  }
  const hit = _localYmdCache.get(trimmed);
  if (hit !== undefined) return hit;

  let res: string;
  const d = new Date(trimmed);
  if (!isNaN(d.getTime())) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    res = `${y}-${m}-${day}`;
  } else {
    res = trimmed.slice(0, 10);
  }
  if (_localYmdCache.size >= MAX_YMD_CACHE) {
    _localYmdCache.clear();
  }
  _localYmdCache.set(trimmed, res);
  return res;
}

export function getClosedDateKey(p: DailyPlanItem | null | undefined): string {
  if (!p) return '';
  const rawStr = (
    (p as any).closedDisplayDate ||
    (p as any).lastClosedDateKey ||
    p.closedAt ||
    ''
  ).trim();
  if (!rawStr) return '';
  return parseIsoToLocalYmdCached(rawStr);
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
    return parseIsoToLocalYmdCached(p.createdAt);
  }
  return '';
}

