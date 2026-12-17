import { ProductItem, WarehouseProduct } from '../types';

function normalizeSpaces(str: string): string {
  return (str || '').replace(/\s+/g, ' ').trim();
}

function normalizeLookupKey(str: string): string {
  return normalizeSpaces(str)
    .toLowerCase()
    .replace(/['"`’ʻ]/g, '')
    .replace(/[^a-z0-9а-яёўқғҳ]+/gi, ' ')
    .trim();
}

export function findMatchingWarehouseProduct(
  item: ProductItem,
  warehouseProducts?: WarehouseProduct[]
): WarehouseProduct | undefined {
  const list = Array.isArray(warehouseProducts) ? warehouseProducts : [];
  if (item.warehouseId) {
    const byId = list.find((w) => w && w.id === item.warehouseId);
    if (byId) return byId;
  }
  const itemKey = normalizeLookupKey(item.name || '');
  if (!itemKey || list.length === 0) return undefined;
  return list.find((w) => {
    if (!w) return false;
    const wName = normalizeLookupKey(w.name || '');
    const wFull = normalizeLookupKey(`${w.brand || ''} - ${w.name || ''}`);
    const wSpace = normalizeLookupKey(`${w.brand || ''} ${w.name || ''}`);
    const wSec = normalizeLookupKey(w.secondaryName || '');
    return (
      wName === itemKey ||
      wFull === itemKey ||
      wSpace === itemKey ||
      (wSec !== '' && wSec === itemKey)
    );
  });
}

/**
 * 1-variant display name: original warehouse product name (no square brackets if any).
 */
export function resolveProductStandardDisplayName(
  item: ProductItem,
  warehouseProducts?: WarehouseProduct[]
): string {
  const matched = findMatchingWarehouseProduct(item, warehouseProducts);
  if (matched) {
    const brand = normalizeSpaces(matched.brand || '').replace(/[\[\]]+/g, ' ');
    const whName = normalizeSpaces(matched.name || '').replace(/[\[\]]+/g, ' ');
    if (
      brand &&
      brand.toLowerCase() !== 'umumiy' &&
      !whName.toLowerCase().includes(brand.toLowerCase())
    ) {
      return normalizeSpaces(`${brand} ${whName}`);
    }
    return normalizeSpaces(whName || item.name || 'Mahsulot').replace(/[\[\]]+/g, ' ');
  }
  return normalizeSpaces(item.name || 'Mahsulot').replace(/[\[\]]+/g, ' ');
}

/**
 * 2-variant display name: admin-entered secondaryName from warehouse database,
 * falling back cleanly to the primary display name if empty.
 */
export function resolveProductSecondaryDisplayName(
  item: ProductItem,
  warehouseProducts?: WarehouseProduct[]
): string {
  const matched = findMatchingWarehouseProduct(item, warehouseProducts);
  if (matched) {
    const sec = normalizeSpaces(matched.secondaryName || '').replace(/[\[\]]+/g, ' ');
    if (sec) return sec;
  }
  return resolveProductStandardDisplayName(item, warehouseProducts);
}
