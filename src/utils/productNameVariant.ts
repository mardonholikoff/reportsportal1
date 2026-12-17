import { ProductItem, WarehouseProduct } from '../types';

export type ProductNameVariant = 'primary' | 'secondary';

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

/**
 * Formats primary display name for a WarehouseProduct record.
 */
export function formatWarehousePrimaryName(
  product: Pick<WarehouseProduct, 'brand' | 'name'>,
  includeBrandIfMissing = true
): string {
  const name = normalizeSpaces(product.name || '').replace(/[\[\]]+/g, ' ');
  if (!includeBrandIfMissing) return name || 'Mahsulot';
  const brand = normalizeSpaces(product.brand || '').replace(/[\[\]]+/g, ' ');
  if (
    brand &&
    brand.toLowerCase() !== 'umumiy' &&
    !name.toLowerCase().includes(brand.toLowerCase())
  ) {
    return normalizeSpaces(`${brand} ${name}`);
  }
  return name || brand || 'Mahsulot';
}

/**
 * Resolves a WarehouseProduct name according to the selected variant.
 * If variant === 'secondary' and product.secondaryName is non-empty, returns secondaryName;
 * otherwise falls back cleanly to primary name.
 */
export function resolveWarehouseProductName(
  product: Pick<WarehouseProduct, 'brand' | 'name' | 'secondaryName'> | undefined | null,
  variant: ProductNameVariant = 'primary',
  includeBrandInPrimary = false
): string {
  if (!product) return 'Mahsulot';
  if (variant === 'secondary') {
    const sec = normalizeSpaces(product.secondaryName || '').replace(/[\[\]]+/g, ' ');
    if (sec) return sec;
  }
  return includeBrandInPrimary
    ? formatWarehousePrimaryName(product, true)
    : normalizeSpaces(product.name || '').replace(/[\[\]]+/g, ' ') ||
        normalizeSpaces(product.brand || '') ||
        'Mahsulot';
}

export function findWarehouseProductByIdOrName(
  warehouseProducts: WarehouseProduct[] | undefined,
  warehouseId?: string,
  productName?: string
): WarehouseProduct | undefined {
  const list = Array.isArray(warehouseProducts) ? warehouseProducts : [];
  if (list.length === 0) return undefined;
  if (warehouseId) {
    const byId = list.find((w) => w && w.id === warehouseId);
    if (byId) return byId;
  }
  const itemKey = normalizeLookupKey(productName || '');
  if (!itemKey) return undefined;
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
 * Resolves a ProductItem's name using its warehouse match when variant === 'secondary'.
 */
export function resolveProductItemDisplayName(
  item: Pick<ProductItem, 'name' | 'warehouseId'>,
  variant: ProductNameVariant = 'primary',
  warehouseProducts?: WarehouseProduct[],
  includeBrandInPrimary = false
): string {
  if (variant === 'secondary') {
    const matched = findWarehouseProductByIdOrName(
      warehouseProducts,
      item.warehouseId,
      item.name
    );
    if (matched) {
      const sec = normalizeSpaces(matched.secondaryName || '').replace(/[\[\]]+/g, ' ');
      if (sec) return sec;
      if (includeBrandInPrimary) return formatWarehousePrimaryName(matched, true);
    }
  } else if (includeBrandInPrimary) {
    const matched = findWarehouseProductByIdOrName(
      warehouseProducts,
      item.warehouseId,
      item.name
    );
    if (matched) {
      return formatWarehousePrimaryName(matched, true);
    }
  }
  return normalizeSpaces(item.name || 'Mahsulot').replace(/[\[\]]+/g, ' ');
}

/**
 * Resolves a product name string (optionally with warehouseProductId) for the chosen variant.
 */
export function resolveRawProductNameByVariant(
  productName: string,
  variant: ProductNameVariant = 'primary',
  warehouseProducts?: WarehouseProduct[],
  warehouseProductId?: string
): string {
  if (variant !== 'secondary') return normalizeSpaces(productName || 'Mahsulot');
  const matched = findWarehouseProductByIdOrName(
    warehouseProducts,
    warehouseProductId,
    productName
  );
  if (matched) {
    const sec = normalizeSpaces(matched.secondaryName || '').replace(/[\[\]]+/g, ' ');
    if (sec) return sec;
  }
  return normalizeSpaces(productName || 'Mahsulot');
}

/**
 * Formats delivered or returned product items summary string according to the chosen variant.
 */
export function formatProductItemsListByVariant(
  items: ProductItem[] | undefined,
  variant: ProductNameVariant = 'primary',
  warehouseProducts?: WarehouseProduct[]
): string {
  if (!Array.isArray(items) || items.length === 0) return '';
  return items
    .map((p) => {
      const name = resolveProductItemDisplayName(p, variant, warehouseProducts, false);
      return `${name} (${p.quantity} ${p.unit || 'dona'})`;
    })
    .join(', ');
}
