import { DailyPlanItem, PlanActionType } from '../types';

export type PlanActionPart = 'telefon' | 'joy';

export function getPlannedActionParts(action?: PlanActionType | string): PlanActionPart[] {
  const s = (action || '').toLowerCase();
  if (!s) return [];
  const parts: PlanActionPart[] = [];
  if (s.includes('telefon')) parts.push('telefon');
  if (s.includes('joy')) parts.push('joy');
  return parts;
}

export function getPlanActionPartLabel(part: PlanActionPart): string {
  return part === 'telefon' ? 'Telefon qilish' : 'Joyiga borish';
}

export function getPlanActionPartDoneLabel(part: PlanActionPart): string {
  return part === 'telefon' ? 'Telefon qilindi' : 'Joyiga borildi';
}

export function combinePlanActionParts(parts: PlanActionPart[]): PlanActionType | undefined {
  const hasTel = parts.includes('telefon');
  const hasJoy = parts.includes('joy');
  if (hasTel && hasJoy) return 'telefon qilindi + joyiga borildi';
  if (hasTel) return 'telefon qilindi';
  if (hasJoy) return 'joyiga borildi';
  return undefined;
}

export function formatPlannedActionText(action?: PlanActionType | string): string {
  const parts = getPlannedActionParts(action);
  if (parts.length > 0) return parts.map(getPlanActionPartLabel).join(' + ');
  return action || '';
}

export function formatDoneActionText(action?: PlanActionType | string): string {
  const parts = getPlannedActionParts(action);
  if (parts.length > 0) return parts.map(getPlanActionPartDoneLabel).join(' + ');
  return action || '';
}

export function isPlaceholderCloseNote(note?: string): boolean {
  const clean = (note || '').trim().toLowerCase();
  if (!clean) return true;
  return (
    clean === 'bajarilmasdan yopildi' ||
    clean === 'amallar yakunlandi' ||
    clean === 'hech qanday amal bajarilmasdan yopildi' ||
    clean === 'amal bajarilmasdan yopildi'
  );
}

export function getPlanDoneParts(item: DailyPlanItem): PlanActionPart[] {
  const set = new Set<PlanActionPart>();
  getPlannedActionParts(item.actionDone).forEach((p) => set.add(p));
  if (Array.isArray(item.actionsHistory)) {
    item.actionsHistory.forEach((h) => {
      getPlannedActionParts(h?.actionDone).forEach((p) => set.add(p));
    });
  }
  const order: PlanActionPart[] = ['telefon', 'joy'];
  return order.filter((p) => set.has(p));
}

export function getPlanRealNote(item: DailyPlanItem): string {
  if (item.closeReason && !isPlaceholderCloseNote(item.closeReason)) {
    return item.closeReason.trim();
  }
  if (item.reportNote && !isPlaceholderCloseNote(item.reportNote)) {
    return item.reportNote.trim();
  }
  const histNote = (item.actionsHistory || [])
    .map((h) => (h?.reportNote || '').trim())
    .find((n) => n && !isPlaceholderCloseNote(n));
  return histNote || '';
}

export function hasRealFinancialOrProductActions(item: DailyPlanItem): boolean {
  if (item.productsDelivered && item.productsDelivered.length > 0) return true;
  if (item.productsReturned && item.productsReturned.length > 0) return true;
  if (item.financialAction && item.financialAction.amount > 0) return true;
  if (
    item.actionsHistory &&
    item.actionsHistory.some(
      (h) =>
        (h.productsDelivered && h.productsDelivered.length > 0) ||
        (h.productsReturned && h.productsReturned.length > 0) ||
        Boolean(h.financialAction && h.financialAction.amount > 0)
    )
  ) {
    return true;
  }
  return false;
}
