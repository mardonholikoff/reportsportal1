import { Client, DailyPlanItem } from '../types';
import { getClientLogNetDelta } from './format';

const round2 = (n: number): number => Math.round(n * 100) / 100;

const toLocalDateKey = (raw?: string | null): string => {
  if (!raw) return '';
  const str = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  const d = new Date(str);
  if (Number.isNaN(d.getTime())) {
    return /^\d{4}-\d{2}-\d{2}/.test(str) ? str.slice(0, 10) : '';
  }
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
};

export interface PlanBalanceSnapshot {
  isClosed: boolean;
  debt: number;
  advance: number;
}

/**
 * Returns the frozen debt/advance snapshot for a closed plan so that printing,
 * exporting PDF/Excel/PNG, or viewing an old closed date NEVER fluctuates when
 * the client later makes new payments or purchases.
 */
export function getPlanBalanceSnapshot(
  plan: DailyPlanItem,
  client: Client | undefined,
  fallbackDebt = 0,
  fallbackAdvance = 0
): PlanBalanceSnapshot {
  const isClosed = Boolean(plan.isClosed || plan.status === 'yopildi');
  const liveDebt = round2(Math.max(0, Number(client?.currentDebt ?? fallbackDebt) || 0));
  const liveAdvance = round2(Math.max(0, Number(client?.currentAdvance ?? fallbackAdvance) || 0));

  if (!isClosed) {
    return {
      isClosed: false,
      debt: liveDebt,
      advance: liveAdvance,
    };
  }

  // 1. Primary source: explicitly persisted frozen snapshot at close time.
  // Strict typeof === 'number' guard avoids treating Firestore null as 0.
  const hasSavedDebt =
    typeof plan.closedClientDebt === 'number' && Number.isFinite(plan.closedClientDebt);
  const hasSavedAdvance =
    typeof plan.closedClientAdvance === 'number' && Number.isFinite(plan.closedClientAdvance);

  if (hasSavedDebt || hasSavedAdvance) {
    return {
      isClosed: true,
      debt: hasSavedDebt ? round2(Math.max(0, plan.closedClientDebt!)) : 0,
      advance: hasSavedAdvance ? round2(Math.max(0, plan.closedClientAdvance!)) : 0,
    };
  }

  // 2. Legacy fallback: reconstruct exact balance at close moment from client logs.
  if (!client || !Array.isArray(client.logs) || client.logs.length === 0) {
    return {
      isClosed: true,
      debt: liveDebt,
      advance: liveAdvance,
    };
  }

  const closeRaw =
    (plan as any).closedDisplayDate ||
    plan.closedAt ||
    (plan.planDate ? `${plan.planDate}T23:59:59.999` : plan.createdAt);
  const closeDateKey =
    toLocalDateKey((plan as any).lastClosedDateKey) ||
    toLocalDateKey((plan as any).closedDisplayDate) ||
    toLocalDateKey(plan.closedAt) ||
    toLocalDateKey(plan.planDate);

  const closeWallRaw = (plan as any).closedUpdatedAt || plan.closedAt || (plan as any).closedDisplayDate || closeRaw;
  const closeMs = closeRaw ? new Date(closeRaw).getTime() : NaN;
  const closeWallMs = closeWallRaw ? new Date(closeWallRaw).getTime() : closeMs;

  if (!Number.isFinite(closeMs) && !closeDateKey) {
    return {
      isClosed: true,
      debt: liveDebt,
      advance: liveAdvance,
    };
  }

  let laterDelta = 0;
  for (const log of client.logs) {
    if (!log) continue;
    if ((log as any).planId && (log as any).planId === plan.id) continue;

    const logDateKey = toLocalDateKey(log.timestamp);
    const logMs = log.timestamp ? new Date(log.timestamp).getTime() : NaN;

    const isStrictlyLaterDay = Boolean(closeDateKey && logDateKey && logDateKey > closeDateKey);
    const isStrictlyLaterTime =
      Number.isFinite(logMs) &&
      Number.isFinite(closeWallMs) &&
      logMs > closeWallMs + 1000 &&
      (!closeDateKey || !logDateKey || logDateKey >= closeDateKey);

    if (isStrictlyLaterDay || isStrictlyLaterTime) {
      laterDelta += getClientLogNetDelta(log);
    }
  }

  const currentNet = round2(liveDebt - liveAdvance);
  const netAtClose = round2(currentNet - laterDelta);
  return {
    isClosed: true,
    debt: netAtClose > 0 ? netAtClose : 0,
    advance: netAtClose < 0 ? round2(Math.abs(netAtClose)) : 0,
  };
}
